"use client";

/** The report of one Ethics check: a status line per check, then every finding with its evidence. */
import { Copy, Printer, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { summarizeSection, type EthicsReport, type Finding, type SectionResult, type Severity } from "@/lib/ethics/types";
import { reportAsText, SEVERITY_LABEL } from "./report-text";
import { CHECKS, dateTime, MODE_LABEL } from "./slots";
import type { OpenReport } from "./use-ethics-check";

const SEVERITY_STYLE: Record<Severity, string> = {
  flag: "border-red-200 bg-red-50 text-red-800",
  look: "border-amber-200 bg-amber-50 text-amber-900",
  ok: "border-emerald-200 bg-emerald-50 text-emerald-800",
  error: "border-gray-300 bg-gray-100 text-gray-700",
};
const ROW_STYLE: Record<string, string> = { flag: "bg-red-50", look: "bg-amber-50" };
const ORDER: Severity[] = ["flag", "look", "error", "ok"];

function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <Badge variant="outline" className={cn("shrink-0", SEVERITY_STYLE[severity])}>
      {SEVERITY_LABEL[severity]}
    </Badge>
  );
}

function FindingCard({ finding }: { finding: Finding }) {
  return (
    <li className="rounded-md border bg-white p-4 space-y-2" data-severity={finding.severity}>
      <div className="flex flex-wrap items-start gap-2">
        <SeverityBadge severity={finding.severity} />
        <h4 className="min-w-0 flex-1 text-sm font-semibold text-gray-900">{finding.title}</h4>
        {finding.assisted && (
          <Badge variant="secondary" className="shrink-0 font-normal">
            <Sparkles aria-hidden="true" />
            Claude’s reading
          </Badge>
        )}
      </div>
      {finding.where && <p className="break-words text-xs text-gray-500">{finding.where}</p>}
      {finding.detail && <p className="text-sm text-gray-700">{finding.detail}</p>}
      {finding.stats && <p className="text-xs tabular-nums text-gray-500">{finding.stats}</p>}
      {finding.list && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
          {finding.list.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      {finding.links && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
          {finding.links.map((link, i) => (
            <li key={i}>
              {link.text}{" "}
              {link.url && (
                <a href={link.url} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline break-all">
                  {link.url}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {finding.table && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-gray-500">
                {finding.table.head.map((h, i) => (
                  <th key={i} scope="col" className="px-2 py-1 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {finding.table.rows.map((row, r) => (
                <tr key={r} className={cn("border-b last:border-0", ROW_STYLE[finding.table?.rowSeverity?.[r] ?? ""])}>
                  {row.map((cell, c) => (
                    <td key={c} className="px-2 py-1 align-top tabular-nums text-gray-800">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!!finding.table.more && <p className="mt-1 text-xs text-gray-500">… and {finding.table.more} more rows.</p>}
        </div>
      )}
      {finding.pictures && (
        <div className="flex flex-wrap gap-3">
          {finding.pictures.map((picture, i) => (
            <figure key={i} className="max-w-[220px]">
              {/* Evidence pictures are data URLs made in the browser; next/image has nothing to optimise. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={picture.dataUrl} alt={picture.label} className="max-h-56 rounded border" />
              <figcaption className="mt-1 text-xs text-gray-500">{picture.label}</figcaption>
            </figure>
          ))}
        </div>
      )}
    </li>
  );
}

function Section({ name, section }: { name: string; section: SectionResult | undefined }) {
  if (!section) return null;
  const summary = summarizeSection(section);
  const items = [...section.items].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
  const statusText =
    summary.status === "off"
      ? "Nothing to check"
      : summary.status === "ok"
        ? "Nothing found"
        : [summary.flags ? `${summary.flags} flagged` : "", summary.looks ? `${summary.looks} to look at` : ""].filter(Boolean).join(", ");
  return (
    <section aria-label={name} className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold text-gray-900">{name}</h3>
        <span className="text-sm text-gray-600">{statusText}</span>
        {section.scanned !== undefined && summary.status !== "off" && <span className="text-xs text-gray-400">{section.scanned} checked</span>}
      </div>
      {section.skip && <p className="text-sm text-gray-500">{section.skip}</p>}
      {section.notes?.map((note, i) => (
        <p key={i} className="text-sm text-gray-500">
          {note}
        </p>
      ))}
      {items.length > 0 && (
        <ul className="space-y-3">
          {items.map((finding, i) => (
            <FindingCard key={i} finding={finding} />
          ))}
        </ul>
      )}
      {section.trace && (
        <div className="overflow-x-auto rounded-md border bg-white p-4">
          <h4 className="mb-2 text-sm font-semibold text-gray-900">
            Published columns traced to the raw data ({section.trace.rawColumns} raw column{section.trace.rawColumns === 1 ? "" : "s"})
          </h4>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b text-gray-500">
                {["Column", "Where", "Values", "Found", "After rounding", "Best raw match", "Status"].map((h) => (
                  <th key={h} scope="col" className="px-2 py-1 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {section.trace.rows.map((row, i) => (
                <tr key={i} className={cn("border-b last:border-0", row.status === "not found" ? ROW_STYLE.flag : row.status === "partly" ? ROW_STYLE.look : "")}>
                  <td className="px-2 py-1">{row.header}</td>
                  <td className="px-2 py-1 text-gray-500">{row.where}</td>
                  <td className="px-2 py-1 tabular-nums">{row.n}</td>
                  <td className="px-2 py-1 tabular-nums">{row.found}</td>
                  <td className="px-2 py-1 tabular-nums">{row.rounded}</td>
                  <td className="px-2 py-1 text-gray-500">{row.bestRawMatch}</td>
                  <td className="px-2 py-1">{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {section.suggestions && section.suggestions.length > 0 && (
        <div className="rounded-md border bg-white p-4">
          <h4 className="mb-2 text-sm font-semibold text-gray-900">Earlier papers by these authors to add for comparison</h4>
          <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
            {section.suggestions.map((paper, i) => (
              <li key={i}>
                {paper.url ? (
                  <a href={paper.url} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">
                    {paper.title}
                  </a>
                ) : (
                  paper.title
                )}
                {paper.journal ? `, ${paper.journal}` : ""}
                {paper.year ? ` (${paper.year})` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function totals(report: EthicsReport) {
  const all = Object.values(report.sections).flatMap((s) => s?.items ?? []);
  return { flags: all.filter((i) => i.severity === "flag").length, looks: all.filter((i) => i.severity === "look").length };
}

export function EthicsReportView({ open }: { open: OpenReport }) {
  const { report } = open;
  const { flags, looks } = totals(report);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reportAsText(open.title, report));
      toast.success("Report copied as text");
    } catch {
      toast.error("Could not copy the report");
    }
  };
  return (
    <Card id="ethics-report" data-testid="ethics-report">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>{open.title}</CardTitle>
            <CardDescription>
              {MODE_LABEL[report.mode]} · {dateTime(open.checkedAt)} · {report.files.length} file{report.files.length === 1 ? "" : "s"},{" "}
              {report.counts.images} image{report.counts.images === 1 ? "" : "s"}, {report.counts.series} data column
              {report.counts.series === 1 ? "" : "s"}
              {open.saved ? "" : " · not saved"}
            </CardDescription>
          </div>
          <div className="flex gap-2 print:hidden">
            <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              Copy as text
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-8">
        <div className="rounded-md border bg-gray-50 p-4 text-sm text-gray-700">
          <p className="font-medium text-gray-900">
            {flags || looks
              ? `${flags} finding${flags === 1 ? "" : "s"} flagged and ${looks} to look at.`
              : "Nothing was flagged by the checks that ran."}
          </p>
          <p className="mt-1">
            A flag is a pattern that needs an explanation, not a conclusion about anyone’s conduct. Each one should be put to the authors
            with the evidence shown here before any decision is taken.
          </p>
          {report.notes.map((note, i) => (
            <p key={i} className="mt-1 text-gray-600">
              {note}
            </p>
          ))}
        </div>
        {CHECKS.map((check) => (
          <Section key={check.id} name={check.name} section={report.sections[check.id]} />
        ))}
      </CardContent>
    </Card>
  );
}
