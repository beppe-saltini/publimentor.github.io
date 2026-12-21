"use client";

/**
 * State of the Ethics checks page: whether the account holds the product, the
 * files and options of the next run, the running check and the saved reports.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { EthicsAccess } from "@/lib/ethics/entitlement";
import { fitReport } from "@/lib/ethics/report-schema";
import {
  CHECK_IDS,
  ETHICS_ENGINE_VERSION,
  type CheckId,
  type EthicsMode,
  type EthicsReport,
  type FileRole,
  type SectionSummary,
} from "@/lib/ethics/types";
import { EthicsApiError, ethicsFetch } from "./engine/api";
import { SLOTS } from "./slots";

export type AccessState = (EthicsAccess & { assisted: boolean }) | null;

export interface SavedReport {
  id: string;
  title: string;
  mode: EthicsMode;
  status: string;
  checkedAt: string;
  summary: Record<CheckId, SectionSummary> | null;
  mine: boolean;
}

export interface OpenReport {
  id: string | null;
  title: string;
  checkedAt: string;
  report: EthicsReport;
  saved: boolean;
  mine: boolean;
}

export interface RunOptions {
  assisted: boolean;
  webSearch: boolean;
  authors: string;
}

type FileMap = Record<FileRole, File[]>;

const emptyFiles = (): FileMap => ({ ms: [], fig: [], src: [], sup: [], raw: [], prior: [] });
const allChecks = () => Object.fromEntries(CHECK_IDS.map((id) => [id, true])) as Record<CheckId, boolean>;
const message = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong");

export function useEthicsCheck(journalSlug?: string) {
  const [access, setAccess] = useState<AccessState>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [mode, setMode] = useState<EthicsMode>("pre");
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<FileMap>(emptyFiles);
  const [checks, setChecks] = useState<Record<CheckId, boolean>>(allChecks);
  const [options, setOptions] = useState<RunOptions>({ assisted: true, webSearch: true, authors: "" });
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState({ text: "", fraction: 0 });
  const [log, setLog] = useState<string[]>([]);
  const [runError, setRunError] = useState<string | null>(null);
  const [current, setCurrent] = useState<OpenReport | null>(null);
  const [reports, setReports] = useState<SavedReport[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const runningRef = useRef(false);

  // A link from the Correction Desk opens the page in the matching mode (?mode=inv or ?mode=pre).
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("mode");
    // The link's query is only known in the browser, after the first render.
    if (asked === "inv" || asked === "pre") setMode(asked);
  }, []);

  const loadAccess = useCallback(async () => {
    try {
      setAccess(await ethicsFetch<NonNullable<AccessState>>("/api/ethics/access"));
      setAccessError(null);
    } catch (error) {
      setAccessError(message(error));
    }
  }, []);

  const loadReports = useCallback(async () => {
    setLoadingReports(true);
    try {
      const query = journalSlug ? `?journalSlug=${encodeURIComponent(journalSlug)}` : "";
      const data = await ethicsFetch<{ reports: SavedReport[] }>(`/api/ethics/reports${query}`);
      setReports(data.reports);
    } catch {
      setReports([]);
    } finally {
      setLoadingReports(false);
    }
  }, [journalSlug]);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  const allowed = access?.allowed === true;
  useEffect(() => {
    if (allowed) void loadReports();
  }, [allowed, loadReports]);

  const addFiles = useCallback((role: FileRole, added: File[]) => {
    setFiles((prev) => {
      const known = new Set(prev[role].map((f) => `${f.name}|${f.size}`));
      return { ...prev, [role]: [...prev[role], ...added.filter((f) => !known.has(`${f.name}|${f.size}`))] };
    });
  }, []);

  const removeFile = useCallback((role: FileRole, index: number) => {
    setFiles((prev) => ({ ...prev, [role]: prev[role].filter((_f, i) => i !== index) }));
  }, []);

  const fileCount = SLOTS.reduce((n, s) => n + files[s.id].length, 0);

  const run = useCallback(async () => {
    if (runningRef.current || fileCount === 0) return;
    runningRef.current = true;
    setRunning(true);
    setRunError(null);
    setLog([]);
    setCurrent(null);
    setStage({ text: "Starting", fraction: 0 });
    const firstFile = SLOTS.flatMap((s) => files[s.id])[0];
    const runTitle = (title.trim() || firstFile?.name || "Ethics check").slice(0, 200);
    try {
      const started = await ethicsFetch<{ id: string }>("/api/ethics/reports", {
        method: "POST",
        body: JSON.stringify({
          mode,
          title: runTitle,
          engineVersion: ETHICS_ENGINE_VERSION,
          files: SLOTS.flatMap((s) => files[s.id].map((f) => ({ name: f.name.slice(0, 260), size: f.size, role: s.id }))),
          ...(journalSlug ? { journalSlug } : {}),
        }),
      });
      // The engine and its libraries are loaded only when a check runs.
      const { runEthicsChecks } = await import("./engine/run");
      const report = fitReport(
        await runEthicsChecks({
          reportId: started.id,
          mode,
          files,
          checks,
          options: { ...options, assisted: options.assisted && !!access?.assisted },
          onStage: (text, fraction) => setStage({ text, fraction }),
          onLog: (line) => setLog((prev) => [...prev, line]),
        }),
      );
      let saved = true;
      try {
        await ethicsFetch(`/api/ethics/reports/${started.id}`, { method: "PATCH", body: JSON.stringify({ report }) });
      } catch (error) {
        saved = false;
        setRunError(`The report is shown below but could not be saved: ${message(error)}`);
      }
      setCurrent({ id: started.id, title: runTitle, checkedAt: report.finishedAt, report, saved, mine: true });
      void loadReports();
    } catch (error) {
      setRunError(message(error));
      if (error instanceof EthicsApiError && error.status === 403) void loadAccess();
    } finally {
      runningRef.current = false;
      setRunning(false);
      void loadAccess();
    }
  }, [access?.assisted, checks, fileCount, files, journalSlug, loadAccess, loadReports, mode, options, title]);

  const openReport = useCallback(async (id: string) => {
    const data = await ethicsFetch<{ id: string; title: string; checkedAt: string; report: EthicsReport | null; mine: boolean }>(
      `/api/ethics/reports/${id}`,
    );
    if (!data.report) throw new Error("This check did not finish, so it has no report.");
    setCurrent({ id: data.id, title: data.title, checkedAt: data.checkedAt, report: data.report, saved: true, mine: data.mine });
  }, []);

  const deleteReport = useCallback(
    async (id: string) => {
      await ethicsFetch(`/api/ethics/reports/${id}`, { method: "DELETE" });
      setCurrent((c) => (c?.id === id ? null : c));
      await loadReports();
    },
    [loadReports],
  );

  const reset = useCallback(() => {
    setFiles(emptyFiles());
    setTitle("");
    setCurrent(null);
    setRunError(null);
    setLog([]);
  }, []);

  return {
    access,
    accessError,
    mode,
    setMode,
    title,
    setTitle,
    files,
    addFiles,
    removeFile,
    fileCount,
    checks,
    setChecks,
    options,
    setOptions,
    running,
    stage,
    log,
    runError,
    run,
    current,
    reports,
    loadingReports,
    openReport,
    deleteReport,
    reset,
    reloadAccess: loadAccess,
  };
}

export type EthicsCheckState = ReturnType<typeof useEthicsCheck>;
