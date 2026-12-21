/**
 * Shared types of the Ethics checks product (data-against-figure consistency,
 * image integrity, numerical patterns, text and reference checks).
 *
 * The rule-based checks are pure functions over these types and run in the
 * browser, so uploaded files never have to leave the user's machine; only the
 * finished report (and, when switched on, excerpts for the assisted checks) is
 * sent to the server.
 */

export const ETHICS_ENGINE_VERSION = "1.0.0";

export type Severity = "flag" | "look" | "ok" | "error";
export type EthicsMode = "pre" | "inv";
export type FileRole = "ms" | "fig" | "src" | "sup" | "raw" | "prior";
export type CheckId = "consistency" | "images" | "reuse" | "numbers" | "text" | "refs";

export const CHECK_IDS: readonly CheckId[] = ["consistency", "images", "reuse", "numbers", "text", "refs"];

export interface FindingTable {
  head: string[];
  rows: Array<Array<string | number>>;
  /** Rows left out of `rows` to keep the report small. */
  more?: number;
  rowSeverity?: Array<Severity | "">;
}

export interface FindingPicture {
  label: string;
  /** JPEG data URL, small enough to store with the report. */
  dataUrl: string;
}

export interface Finding {
  severity: Severity;
  /** Machine-readable kind, e.g. "offset", "dup", "tortured". */
  kind: string;
  title: string;
  where?: string;
  detail?: string;
  stats?: string;
  list?: string[];
  links?: Array<{ text: string; url?: string }>;
  table?: FindingTable;
  pictures?: FindingPicture[];
  /** True when Claude produced the judgement (as opposed to a fixed rule). */
  assisted?: boolean;
}

/** One run of three or more numbers in a spreadsheet column. */
export interface Series {
  id: string;
  file: string;
  role: FileRole;
  sheet: string;
  col: number;
  row0: number;
  values: number[];
  /** The values exactly as written in the file (digits matter). */
  text: string[];
  header: string;
  where: string;
}

export interface TraceRow {
  header: string;
  where: string;
  n: number;
  found: number;
  rounded: number;
  bestRawMatch: string;
  status: "traced" | "partly" | "not found";
}

export interface SectionResult {
  items: Finding[];
  /** Why the section had nothing to check, when that is the case. */
  skip?: string;
  scanned?: number;
  notes?: string[];
  trace?: { rows: TraceRow[]; rawColumns: number };
  suggestions?: Array<{ title: string; journal?: string; year?: number; url?: string }>;
}

export interface EthicsReport {
  engineVersion: string;
  mode: EthicsMode;
  startedAt: string;
  finishedAt: string;
  files: Array<{ name: string; size: number; role: FileRole }>;
  counts: { documents: number; images: number; series: number };
  options: { assisted: boolean; webSearch: boolean; authors: string };
  sections: Partial<Record<CheckId, SectionResult>>;
  notes: string[];
}

export interface SectionSummary {
  status: "flag" | "look" | "ok" | "off";
  flags: number;
  looks: number;
}

export function summarizeSection(section: SectionResult | undefined): SectionSummary {
  if (!section) return { status: "off", flags: 0, looks: 0 };
  const flags = section.items.filter((i) => i.severity === "flag").length;
  const looks = section.items.filter((i) => i.severity === "look").length;
  if (section.skip && section.items.length === 0 && !section.trace) return { status: "off", flags, looks };
  return { status: flags ? "flag" : looks ? "look" : "ok", flags, looks };
}

export function summarizeReport(report: Pick<EthicsReport, "sections">): Record<CheckId, SectionSummary> {
  return Object.fromEntries(CHECK_IDS.map((id) => [id, summarizeSection(report.sections[id])])) as Record<
    CheckId,
    SectionSummary
  >;
}
