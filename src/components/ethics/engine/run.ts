/**
 * One run of the Ethics checks in the browser: reads the files, runs the
 * rule-based checks locally, asks the server for the reference lookups and,
 * when switched on, the Claude-assisted checks, and returns the report.
 */
import type { SeriesSummary } from "@/lib/ethics/assist-tasks";
import { numericChecksWithPairs, withoutPair, type PairFinding } from "@/lib/ethics/numeric-patterns";
import {
  citations,
  referenceListChecks,
  referenceVerdicts,
  splitReferences,
  type AppropriatenessResult,
  type ParsedReference,
} from "@/lib/ethics/reference-list";
import { extractSeries, guessDelimiter, parseDelimited } from "@/lib/ethics/series";
import { mean, median, round4, sd } from "@/lib/ethics/stats";
import { sentences, textChecks, type TextDocument } from "@/lib/ethics/text-checks";
import { traceRaw } from "@/lib/ethics/trace-raw";
import {
  ETHICS_ENGINE_VERSION,
  type CheckId,
  type EthicsMode,
  type EthicsReport,
  type FileRole,
  type Finding,
  type SectionResult,
  type Series,
} from "@/lib/ethics/types";
import { assist, EthicsApiError, lookupReferences } from "./api";
import { extension, IMAGE_EXTENSIONS, readDocx, readImage, readPdf, readXlsx, TABLE_EXTENSIONS } from "./files";
import { imageChecks, toJpegDataUrl, type EngineImage, type ImageFinding } from "./images";
import { tick } from "./libs";

export interface RunInput {
  reportId: string;
  mode: EthicsMode;
  files: Record<FileRole, File[]>;
  checks: Record<CheckId, boolean>;
  options: { assisted: boolean; webSearch: boolean; authors: string };
  onStage: (text: string, fraction: number) => void;
  onLog: (text: string) => void;
}

const ROLES: FileRole[] = ["ms", "fig", "src", "sup", "raw", "prior"];
const MAX_IMAGES = 60;
const MAX_FIGURES_READ = 12;
const MAX_REFERENCES_ON_WEB = 48;

const shortName = (name: string) => name.replace(/\.[a-z0-9]+$/i, "").slice(0, 40);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function errorFinding(title: string, error: unknown, where?: string): Finding {
  return { severity: "error", kind: "error", title, where, detail: message(error) };
}

function summarise(s: Series): SeriesSummary {
  const num = (x: number) => (Number.isFinite(x) ? round4(x) : null);
  return {
    id: s.id,
    file: s.file.slice(0, 200),
    sheet: s.sheet.slice(0, 120),
    cells: (s.where.split(" › ").pop() ?? "").slice(0, 40),
    header: s.header.slice(0, 200),
    n: s.values.length,
    mean: num(mean(s.values)),
    sd: num(sd(s.values)),
    sem: num(sd(s.values) / Math.sqrt(s.values.length)),
    median: num(median(s.values)),
    min: num(Math.min(...s.values)),
    max: num(Math.max(...s.values)),
  };
}

/** "3", "S2" or "ED4" from a file name, sheet name or label that names a figure. */
export function figureNumber(text: string | undefined): string | null {
  const m = /(?:fig(?:ure)?\.?\s*|^)(S?\d{1,2})/i.exec(text ?? "");
  if (!m) return null;
  return (/extended|ED\b|supp/i.test(text ?? "") ? "ED" : "") + m[1].toUpperCase();
}

class Assisted {
  enabled: boolean;
  constructor(
    private readonly reportId: string,
    enabled: boolean,
    private readonly notes: string[],
  ) {
    this.enabled = enabled;
  }

  /** Runs one assisted step; a failure that will repeat (not configured, ceiling reached) switches the rest off. */
  async call<T>(run: (reportId: string) => Promise<T>): Promise<T> {
    try {
      return await run(this.reportId);
    } catch (error) {
      if (error instanceof EthicsApiError && [401, 403, 409, 503].includes(error.status)) {
        this.enabled = false;
        this.notes.push(`The assisted checks stopped: ${error.message}`);
      }
      throw error;
    }
  }
}

async function figureAgainstData(
  figures: EngineImage[],
  series: Series[],
  text: string,
  assisted: Assisted,
  onStage: RunInput["onStage"],
): Promise<Finding[]> {
  const out: Finding[] = [];
  const published = series.filter((s) => s.role !== "raw" && s.role !== "prior");
  const todo = figures.slice(0, MAX_FIGURES_READ);
  for (let i = 0; i < todo.length && assisted.enabled; i++) {
    const figure = todo[i];
    onStage(`Claude is reading ${figure.label} against the data`, 0.8 + 0.18 * (i / todo.length));
    const no = figureNumber(figure.label);
    let relevant = no ? published.filter((s) => [s.sheet, s.file, s.header].some((t) => figureNumber(t) === no)) : [];
    if (!relevant.length) relevant = published;
    relevant = relevant.slice(0, 150);
    const mentions = no
      ? sentences(text)
          .filter((s) => new RegExp(`Fig(ure)?\\.?\\s*${no.replace("ED", "")}\\b`, "i").test(s))
          .slice(0, 25)
          .join("\n")
          .slice(0, 8000)
      : "";
    try {
      const result = await assistFigure(assisted, {
        label: figure.label.slice(0, 200),
        image: toJpegDataUrl(figure.canvas, 1400, 0.85).split(",")[1],
        summaries: relevant.map(summarise),
        values: Object.fromEntries(relevant.map((s) => [s.id, s.values.slice(0, 200)])),
        sentences: mentions,
      });
      out.push(...result);
    } catch (error) {
      out.push(errorFinding(`Claude could not check ${figure.label}`, error, figure.label));
    }
  }
  if (figures.length > todo.length) {
    out.push({
      severity: "look",
      kind: "figdata",
      title: `${figures.length - todo.length} more figures were not read against the data`,
      detail: `One check reads up to ${MAX_FIGURES_READ} figures. Run the remaining figures as a second check.`,
    });
  }
  return out;
}

async function assistFigure(
  assisted: Assisted,
  body: { label: string; image: string; summaries: SeriesSummary[]; values: Record<string, number[]>; sentences: string },
): Promise<Finding[]> {
  return (await assisted.call((id) => assist(id, { task: "figure", ...body }))).findings;
}

function excerpts(text: string): string[] {
  const flat = text.replace(/\s+/g, " ");
  const n = Math.min(5, Math.ceil(flat.length / 8000));
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const start = n === 1 ? 0 : Math.floor((i * (flat.length - 1800)) / (n - 1));
    parts.push(flat.slice(Math.max(0, start), Math.max(0, start) + 1800));
  }
  return parts;
}

function sampleSentences(text: string): string[] {
  const candidates = sentences(text).filter((s) => {
    const words = s.split(" ").length;
    return words >= 18 && words <= 45 && s.length <= 600 && !/\d{3,}|et al|fig/i.test(s);
  });
  const step = Math.max(1, Math.floor(candidates.length / 6));
  const picked: string[] = [];
  for (let i = 0; i < candidates.length && picked.length < 6; i += step) picked.push(candidates[i]);
  return picked;
}

async function referenceSection(
  ms: TextDocument,
  input: RunInput,
  assisted: Assisted,
): Promise<SectionResult> {
  const { references, body } = splitReferences(ms.text);
  if (!references.length) {
    return { items: [], skip: "No reference list was found. The check looks for a heading “References” on a line of its own." };
  }
  const authors = input.options.authors.split(",").map((a) => a.trim()).filter(Boolean);
  const items = referenceListChecks(references, body, { authors });
  const byNumber = new Map<number, ParsedReference>(references.map((r) => [r.n, r]));

  try {
    for (let i = 0; i < references.length; i += 25) {
      input.onStage(`Looking up references ${i + 1}–${Math.min(references.length, i + 25)} in Crossref`, 0.64 + 0.06 * (i / references.length));
      const batch = references.slice(i, i + 25).map((r) => ({ n: r.n, raw: r.raw.slice(0, 1200), ...(r.doi ? { doi: r.doi.slice(0, 200) } : {}) }));
      const { results } = await lookupReferences(input.reportId, batch);
      for (const r of results) {
        const ref = byNumber.get(r.n);
        if (ref) ref.registry = r.registry;
      }
    }
  } catch (error) {
    items.push(errorFinding("The Crossref lookup stopped", error));
  }

  if (assisted.enabled && input.options.webSearch) {
    const open = references.filter((r) => !r.registry?.found).slice(0, MAX_REFERENCES_ON_WEB);
    for (let i = 0; i < open.length && assisted.enabled; i += 8) {
      input.onStage(`Claude is searching the web for references not in Crossref (${i + 1} of ${open.length})`, 0.7 + 0.05 * (i / open.length));
      try {
        const batch = open.slice(i, i + 8).map((r) => ({ n: r.n, raw: r.raw.slice(0, 1200) }));
        const { results } = await assisted.call((id) => assist(id, { task: "refs-web", references: batch }));
        for (const r of results) {
          const ref = byNumber.get(r.n);
          if (ref) ref.web = { exists: r.exists, problem: r.problem, url: r.url };
        }
      } catch (error) {
        items.push(errorFinding("The web check of references stopped", error));
        break;
      }
    }
  }

  let appropriateness: AppropriatenessResult | null = null;
  if (assisted.enabled) {
    input.onStage("Claude is reading how each reference is used", 0.76);
    try {
      const cited = citations(body, references);
      const list = references.slice(0, 80).map((r) => ({
        n: r.n,
        raw: r.raw.slice(0, 300),
        ...(r.registry?.found
          ? { registry: `${r.registry.title ?? ""}; ${r.registry.journal ?? ""} ${r.registry.year ?? ""}${r.registry.retracted ? "; RETRACTED" : ""}`.slice(0, 400) }
          : {}),
        cited: (cited.get(r.n) ?? []).slice(0, 2).map((s) => s.slice(0, 300)),
      }));
      const result = await assisted.call((id) => assist(id, { task: "refs-appropriate", authors: input.options.authors.slice(0, 300), items: list }));
      appropriateness = { flags: result.flags, pattern: result.pattern };
    } catch (error) {
      items.push(errorFinding("Claude could not review how the references are used", error));
    }
  }
  items.push(referenceVerdicts(references, appropriateness));
  return { items, scanned: references.length };
}

export async function runEthicsChecks(input: RunInput): Promise<EthicsReport> {
  const { checks, mode, onStage, onLog } = input;
  const startedAt = new Date().toISOString();
  const notes: string[] = [];
  const sections: EthicsReport["sections"] = {};
  const assisted = new Assisted(input.reportId, input.options.assisted, notes);
  const fileList = ROLES.flatMap((role) => input.files[role].map((f) => ({ name: f.name.slice(0, 260), size: f.size, role })));
  const counts = { documents: 0, images: 0, series: 0 };

  try {
    // 1. Read the files.
    const docs: Array<TextDocument & { role: FileRole }> = [];
    let images: EngineImage[] = [];
    const series: Series[] = [];
    const all = ROLES.flatMap((role) => input.files[role].map((file) => ({ role, file })));
    const wantImages = checks.images || checks.reuse || checks.consistency;
    for (let i = 0; i < all.length; i++) {
      const { role, file } = all[i];
      const ext = extension(file.name);
      const dataRole = role === "src" || role === "sup" || role === "raw";
      onStage(`Reading ${file.name}`, 0.2 * (i / all.length));
      try {
        if (ext === "xlsx") {
          const sheets = await readXlsx(file);
          for (const s of sheets) extractSeries({ file: file.name, role, sheet: s.sheet, rows: s.rows }, series);
          onLog(`${file.name}: ${sheets.length} sheet(s) read`);
        } else if (TABLE_EXTENSIONS.has(ext) || (ext === "txt" && dataRole)) {
          const text = await file.text();
          const delimiter = ext === "tsv" ? "\t" : guessDelimiter(text);
          extractSeries({ file: file.name, role, sheet: "", rows: parseDelimited(text, delimiter) }, series);
          onLog(`${file.name}: table read`);
        } else if (ext === "xls") {
          notes.push(`${file.name} is an old Excel format; save it as .xlsx or CSV to have it checked.`);
          onLog(`${file.name}: old .xls format, skipped`);
        } else if (ext === "pdf") {
          const pdf = await readPdf(file, wantImages);
          if (role === "ms" || role === "prior") docs.push({ name: file.name, role, text: pdf.text });
          for (const page of pdf.pages) {
            // Text pages of the manuscript are not figures.
            if (role === "ms" && (page.ink < 0.04 || page.chars > 2500)) continue;
            images.push({ canvas: page.canvas, label: `${shortName(file.name)} p.${page.page}`, role, file: file.name });
          }
          onLog(`${file.name}: ${pdf.pages.length || "text of all"} page(s) read`);
        } else if (ext === "docx") {
          const docx = await readDocx(file);
          if (role === "ms" || role === "prior") docs.push({ name: file.name, role, text: docx.text });
          docx.images.forEach((canvas, k) => images.push({ canvas, label: `${shortName(file.name)} image ${k + 1}`, role, file: file.name }));
          onLog(`${file.name}: text and ${docx.images.length} image(s) read`);
        } else if (IMAGE_EXTENSIONS.has(ext)) {
          const canvases = await readImage(file);
          canvases.forEach((canvas, k) =>
            images.push({ canvas, label: shortName(file.name) + (canvases.length > 1 ? ` #${k + 1}` : ""), role, file: file.name }),
          );
          onLog(`${file.name}: image read`);
        } else if (ext === "txt" || ext === "md") {
          docs.push({ name: file.name, role, text: await file.text() });
          onLog(`${file.name}: text read`);
        } else {
          notes.push(`${file.name}: this file type is not supported and was skipped.`);
          onLog(`${file.name}: file type not supported, skipped`);
        }
      } catch (error) {
        notes.push(`${file.name} could not be read (${message(error)}).`);
        onLog(`${file.name}: could not be read (${message(error)})`);
      }
      await tick();
    }
    if (images.length > MAX_IMAGES) {
      notes.push(`Only the first ${MAX_IMAGES} images and pages were compared.`);
      images = images.slice(0, MAX_IMAGES);
    }
    counts.documents = docs.length;
    counts.images = images.length;
    counts.series = series.length;
    const ms = docs.find((d) => d.role === "ms");
    const priorDocs = docs.filter((d) => d.role === "prior");
    const publishedImages = images.filter((m) => m.role !== "prior" && m.role !== "raw");
    const dataSeries = series.filter((s) => s.role !== "prior");

    // 2. Numerical patterns. Findings that tie two files together are shown under consistency.
    let numeric: PairFinding[] = [];
    if ((checks.numbers || checks.consistency) && dataSeries.length) {
      onStage("Looking for numerical patterns", 0.22);
      await tick();
      numeric = numericChecksWithPairs(dataSeries);
      onLog(`${dataSeries.length} data columns scanned for patterns`);
    }
    const acrossFiles = (f: PairFinding) =>
      !!f.pair && (f.kind === "near" || ((f.kind === "dup" || f.kind === "shared") && f.pair[0].file !== f.pair[1].file));
    if (checks.numbers) {
      sections.numbers = dataSeries.length
        ? { items: numeric.filter((f) => !checks.consistency || !acrossFiles(f)).map(withoutPair), scanned: dataSeries.length }
        : { items: [], skip: "No source data, supplementary or raw data file was uploaded." };
    }

    // 3. Images.
    let imageFindings: ImageFinding[] = [];
    if ((checks.images || checks.reuse) && images.length) {
      try {
        imageFindings = await imageChecks(images, (text, f) => onStage(text, 0.24 + 0.28 * f));
        onLog(`${images.length} images and pages compared`);
      } catch (error) {
        notes.push(`The image comparison could not run: ${message(error)}`);
        onLog(`Image comparison failed: ${message(error)}`);
      }
    }
    if (checks.images) {
      if (!images.length) sections.images = { items: [], skip: "No figure, supplementary image or PDF was uploaded." };
      else {
        const items: Finding[] = imageFindings.filter((f) => f.kind === "self" || f.kind === "dup" || f.kind === "same");
        const originals = images.filter((m) => m.role === "raw");
        if (originals.length) {
          const traced = imageFindings.filter((f) => f.kind === "traced");
          const tracedFigures = new Set(traced.map((f) => f.figure));
          const untraced = publishedImages.filter((m) => !tracedFigures.has(m.label));
          items.push(...traced);
          if (untraced.length) {
            items.push({
              severity: "look",
              kind: "untraced",
              title: `${untraced.length} published figure${untraced.length > 1 ? "s" : ""} with no supplied original found`,
              where: untraced.map((m) => m.label).join(", ").slice(0, 600),
              detail:
                "None of the supplied original images matched any part of these figures. Either the originals were not supplied, or the published panels differ from them. Ask for the originals panel by panel.",
            });
          }
        }
        sections.images = { items, scanned: publishedImages.length };
      }
    }
    if (checks.reuse) {
      const priorImages = images.filter((m) => m.role === "prior");
      const section: SectionResult = { items: imageFindings.filter((f) => f.kind === "reuse"), scanned: priorImages.length };
      if (!priorImages.length) section.skip = "No earlier publication was uploaded, so there was nothing to compare against.";
      if (assisted.enabled && input.options.webSearch && input.options.authors.trim()) {
        onStage("Asking Claude for the authors’ earlier papers", 0.53);
        try {
          const firstLine = ms ? (ms.text.split("\n").find((l) => l.trim().length > 20) ?? ms.name) : fileList[0]?.name ?? "";
          const { papers } = await assisted.call((id) =>
            assist(id, { task: "prior-papers", authors: input.options.authors.slice(0, 300), title: firstLine.trim().slice(0, 400) }),
          );
          section.suggestions = papers.map((p) => ({ ...p, title: p.title.slice(0, 400), journal: p.journal?.slice(0, 200) }));
        } catch (error) {
          section.items.push(errorFinding("Claude could not list the authors’ earlier papers", error));
        }
      }
      section.notes = [
        "Figures are compared with the earlier publications you upload. The check cannot search the whole literature for images.",
      ];
      sections.reuse = section;
    }

    // 4. Text.
    if (checks.text) {
      if (!ms) sections.text = { items: [], skip: "No manuscript was uploaded." };
      else {
        onStage("Reading the text", 0.55);
        await tick();
        const items = textChecks(ms, priorDocs);
        if (assisted.enabled && ms.text.replace(/\s+/g, " ").length >= 2000) {
          onStage("Claude is reading the text for AI-style passages", 0.58);
          try {
            const result = await assisted.call((id) => assist(id, { task: "ai-style", document: ms.name.slice(0, 200), excerpts: excerpts(ms.text) }));
            items.push(...result.findings);
          } catch (error) {
            items.push(errorFinding("Claude could not assess the text", error, ms.name));
          }
        }
        const sample = sampleSentences(ms.text);
        if (assisted.enabled && input.options.webSearch && sample.length) {
          onStage("Claude is searching the web for copied sentences", 0.61);
          try {
            const result = await assisted.call((id) => assist(id, { task: "web-copy", document: ms.name.slice(0, 200), sentences: sample }));
            items.push(...result.findings);
          } catch (error) {
            items.push(errorFinding("The web spot check did not run", error, ms.name));
          }
        }
        sections.text = { items, scanned: 1 };
      }
    }

    // 5. References.
    if (checks.refs) {
      sections.refs = ms ? await referenceSection(ms, input, assisted) : { items: [], skip: "No manuscript was uploaded." };
    }

    // 6. Consistency between files, tracing to raw data, figures against data.
    if (checks.consistency) {
      const items: Finding[] = numeric.filter(acrossFiles).map((f) => ({
        ...withoutPair(f),
        title: (f.kind === "near" ? "Same data, values changed: " : "Data shared between files: ") + f.title,
      }));
      const trace = traceRaw(series.filter((s) => s.role !== "prior"));
      if (trace) items.push(...trace.findings);
      const figures = publishedImages.filter((m) => m.role === "fig" || m.role === "sup" || m.role === "ms");
      const hasData = series.some((s) => s.role !== "raw" && s.role !== "prior");
      const section: SectionResult = { items };
      if (figures.length && hasData) {
        if (assisted.enabled) items.push(...(await figureAgainstData(figures, series, ms?.text ?? "", assisted, onStage)));
        else section.notes = ["The figures were not read against the data: that step needs the assisted checks."];
      }
      if (trace) section.trace = { rows: trace.rows.slice(0, 400), rawColumns: trace.rawColumns };
      if (!series.length && !items.length) section.skip = "No source data was uploaded.";
      else if (mode === "inv" && !trace) section.notes = [...(section.notes ?? []), "No raw data file was uploaded, so published values were not traced."];
      sections.consistency = section;
    }
    onStage("Done", 1);
  } catch (error) {
    notes.push(`The run stopped: ${message(error)}`);
  }

  return {
    engineVersion: ETHICS_ENGINE_VERSION,
    mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    files: fileList,
    counts,
    options: { assisted: input.options.assisted, webSearch: input.options.webSearch, authors: input.options.authors.slice(0, 300) },
    sections,
    notes: notes.map((n) => n.slice(0, 600)).slice(0, 30),
  };
}
