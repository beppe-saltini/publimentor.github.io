/**
 * Reference list checks that need no network: splitting the list out of the
 * manuscript text, reading DOI, year, first author and title from each entry,
 * and finding duplicates, impossible years, malformed DOIs, references never
 * cited, citations with no reference, and the self-citation share.
 *
 * `referenceVerdicts` then folds in what the server found for each reference
 * (Crossref, and optionally a web check by Claude).
 */
import { sentences } from "./text-checks";
import type { Finding, Severity } from "./types";

export interface RegistryMatch {
  /** A record whose title matches the reference was found. */
  found: boolean;
  score?: number;
  doi?: string;
  title?: string;
  journal?: string;
  year?: number;
  retracted?: boolean;
  /** The DOI in the reference exists but belongs to a different paper. */
  doiMismatch?: boolean;
  /** The DOI in the reference does not exist. */
  doiUnknown?: boolean;
  error?: string;
}

export interface WebMatch {
  exists: "yes" | "no" | "partly" | "unsure";
  problem?: string;
  url?: string;
}

export interface ParsedReference {
  n: number;
  raw: string;
  doi: string;
  year: number | null;
  firstAuthor: string;
  title: string;
  registry?: RegistryMatch;
  web?: WebMatch;
}

export interface AppropriatenessResult {
  pattern?: string;
  flags: Array<{ n: number; issue: string; detail: string }>;
}

const HEADING = /^\s*(references|reference list|bibliography|literature cited|references and notes)\s*$/i;
const AFTER_LIST =
  /^\s*(acknowledg|supplementary (information|materials?)|figure legends|extended data|author contributions|competing interests|methods|data availability|tables?\s*$)/i;
const NUMBERED = /^(\[\d+\]|\d{1,3}[.)]\s)/;

function metadata(n: number, raw: string): ParsedReference {
  const doi = /\b(10\.\d{4,9}\/[^\s"<>]+?)(?=[.,;]?(\s|$))/i.exec(raw);
  const years = raw.match(/\b(1[89]\d\d|20\d\d)\b/g);
  const author = /^([A-Z][A-Za-z'’\- ]+?)(,|\s[A-Z]{1,3}\b|\set al)/.exec(raw);
  // The title is guessed as the longest sentence-like piece without a year or a page range.
  let title = "";
  for (const part of raw.split(/(?<=[a-z0-9)\]])\.\s+/)) {
    if (/(19|20)\d\d/.test(part) && part.length < 60) continue;
    if (part.length > title.length && part.split(" ").length >= 4 && !/^[A-Z][a-z]+,?\s+[A-Z]\.,/.test(part)) title = part;
  }
  return {
    n,
    raw,
    doi: doi ? doi[1].replace(/[.)]+$/, "") : "",
    year: years ? Number(years[years.length - 1]) : null,
    firstAuthor: author ? (author[1].trim().split(" ").pop() ?? "") : "",
    title: title.replace(/\s+/g, " ").trim(),
  };
}

/** Splits a manuscript into its body and its reference list. */
export function splitReferences(text: string): { references: ParsedReference[]; body: string } {
  const lines = text.split("\n");
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (HEADING.test(lines[i])) {
      at = i;
      break;
    }
  }
  if (at < 0) return { references: [], body: text };
  let tail = lines.slice(at + 1);
  const stop = tail.findIndex((l) => AFTER_LIST.test(l));
  if (stop > 3) tail = tail.slice(0, stop);
  const entries: string[] = [];
  let current = "";
  for (const rawLine of tail) {
    const line = rawLine.trim();
    if (!line) continue;
    if (NUMBERED.test(line)) {
      if (current) entries.push(current);
      current = line;
    } else if (!current) {
      current = line;
    } else if (/^[A-Z][A-Za-z'’-]+,?\s+[A-Z]\.?/.test(line) && /(19|20)\d\d/.test(current) && !/^(\[\d+\]|\d{1,3}[.)])/.test(current)) {
      entries.push(current);
      current = line;
    } else {
      current += (current.endsWith("-") ? "" : " ") + line;
    }
  }
  if (current) entries.push(current);
  const references = entries
    .filter((r) => r.length > 25 && r.length < 1200)
    .map((r, i) => {
      const m = /^\[?(\d{1,3})[\].)]/.exec(r);
      return metadata(m ? Number(m[1]) : i + 1, r.replace(/^\[?\d{1,3}[\].)]\s*/, ""));
    });
  return { references, body: lines.slice(0, at).join("\n") };
}

export function titleTokens(s: string | undefined): string[] {
  return (s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3);
}

/** Share of the title's words (longer than three letters) that occur in `raw`. */
export function titleMatch(title: string | undefined, raw: string): number {
  const t = titleTokens(title);
  if (!t.length) return 0;
  const inRaw = new Set(titleTokens(raw));
  return t.filter((w) => inRaw.has(w)).length / t.length;
}

/** Reference numbers cited in the body, with up to three citing sentences each. */
export function citations(body: string, references: ParsedReference[]): Map<number, string[]> {
  const cited = new Map<number, string[]>();
  const add = (n: number, sentence: string) => {
    const list = cited.get(n) ?? [];
    if (!cited.has(n)) cited.set(n, list);
    if (list.length < 3) list.push(sentence);
  };
  for (const s of sentences(body)) {
    for (const m of s.matchAll(/\[(\d{1,3}(?:\s*[–\-,]\s*\d{1,3})*)\]/g)) {
      for (const part of m[1].split(",")) {
        const range = part.split(/[–-]/).map((x) => Number(x.trim()));
        if (range.length === 2 && range[1] > range[0] && range[1] - range[0] < 30) {
          for (let k = range[0]; k <= range[1]; k++) add(k, s);
        } else add(range[0], s);
      }
    }
    for (const r of references) {
      if (r.firstAuthor && r.year && s.includes(r.firstAuthor) && s.includes(String(r.year))) add(r.n, s);
    }
  }
  return cited;
}

export function referenceListChecks(
  references: ParsedReference[],
  body: string,
  options: { authors?: string[]; currentYear?: number } = {},
): Finding[] {
  const out: Finding[] = [];
  const year = options.currentYear ?? new Date().getFullYear();
  const plural = (n: number) => (n > 1 ? "s" : "");

  const dups: Array<[number, number]> = [];
  for (let i = 0; i < references.length; i++) {
    for (let j = i + 1; j < references.length; j++) {
      if (references[i].title.length > 30 && titleMatch(references[i].title, references[j].raw) > 0.9) {
        dups.push([references[i].n, references[j].n]);
      }
    }
  }
  if (dups.length) {
    out.push({
      severity: "look",
      kind: "dupref",
      title: `${dups.length} reference${plural(dups.length)} listed twice`,
      detail: `Pairs: ${dups.map((d) => `${d[0]} and ${d[1]}`).join("; ")}.`,
    });
  }

  const badYear = references.filter((r) => r.year !== null && (r.year > year + 1 || r.year < 1800));
  if (badYear.length) {
    out.push({ severity: "look", kind: "year", title: "Impossible years", detail: badYear.map((r) => `${r.n} (${r.year})`).join(", ") });
  }

  const badDoi = references.filter((r) => /doi/i.test(r.raw) && !r.doi);
  if (badDoi.length) {
    out.push({
      severity: "look",
      kind: "doi",
      title: "Malformed DOIs",
      detail: `References ${badDoi.map((r) => r.n).join(", ")} mention a DOI that does not have the form 10.xxxx/….`,
    });
  }

  if (/\[\d{1,3}/.test(body) && references.length) {
    const cited = citations(body, references);
    const max = Math.max(...references.map((r) => r.n));
    const uncited = references.filter((r) => !cited.has(r.n)).map((r) => r.n);
    const beyond = [...cited.keys()].filter((n) => n > max);
    if (uncited.length && uncited.length < references.length) {
      out.push({
        severity: "look",
        kind: "uncited",
        title: `${uncited.length} reference${uncited.length > 1 ? "s are" : " is"} never cited in the text`,
        detail: `Numbers: ${uncited.slice(0, 30).join(", ")}${uncited.length > 30 ? "…" : ""}. Uncited references can be padding, or the citation was lost in editing. Citations in figure legends or tables are not read.`,
      });
    }
    if (beyond.length) {
      out.push({
        severity: "flag",
        kind: "overcite",
        title: "Text cites references that are not in the list",
        detail: `Cited numbers above ${max}: ${beyond.join(", ")}.`,
      });
    }
  }

  const authors = (options.authors ?? []).map((a) => a.trim()).filter(Boolean);
  if (authors.length && references.length) {
    const patterns = authors.map((a) => new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"));
    const self = references.filter((r) => patterns.some((p) => p.test(r.raw.slice(0, 200))));
    const pct = Math.round((100 * self.length) / references.length);
    out.push({
      severity: pct > 25 ? "look" : "ok",
      kind: "self",
      title: `Self-citation: ${self.length} of ${references.length} references (${pct}%)`,
      detail:
        (pct > 25 ? "Above a quarter of the list. Check that each is needed for the claim it supports. " : "") +
        "Counted from the author surnames you gave, in the first 200 characters of each reference.",
    });
  }
  return out;
}

/** One summary finding with a row for every reference that is not simply confirmed. */
export function referenceVerdicts(references: ParsedReference[], appropriateness?: AppropriatenessResult | null): Finding {
  const flagsByNumber = new Map((appropriateness?.flags ?? []).map((f) => [f.n, f]));
  const rows: Array<Array<string | number>> = [];
  const rowSeverity: Array<Severity | ""> = [];
  let confirmed = 0;
  let notFound = 0;
  let mismatched = 0;
  let retracted = 0;
  let unchecked = 0;
  for (const r of references) {
    let status = "not checked";
    let severity: Severity | "" = "";
    const notes: string[] = [];
    const reg = r.registry;
    const regChecked = !!reg && !reg.error;
    let ok = false;
    if (regChecked && reg.found) {
      status = "found in Crossref";
      ok = true;
    }
    if (regChecked && reg.doiMismatch) {
      status = "DOI leads to a different paper";
      severity = "flag";
      ok = false;
      if (reg.title) notes.push(`Crossref: ${reg.title}`);
    } else if (regChecked && reg.doiUnknown && !reg.found) {
      status = "DOI does not exist";
      severity = "flag";
    }
    if (r.web) {
      if (r.web.exists === "yes" && !ok && !reg?.doiMismatch) {
        status = "found on the web";
        ok = true;
        severity = "";
      } else if (r.web.exists === "no" && !ok) {
        status = "not found";
        severity = "flag";
      } else if (r.web.exists === "partly" && !ok) {
        status = "details do not match";
        severity = "look";
      }
      if (r.web.problem) notes.push(r.web.problem);
    } else if (regChecked && !reg.found && !severity) {
      status = "not found in Crossref";
      severity = "look";
    }
    if (reg?.retracted || /retract/i.test(r.web?.problem ?? "")) {
      status = "retracted";
      severity = "flag";
      ok = false;
      retracted++;
    } else if (status === "DOI leads to a different paper" || status === "details do not match") mismatched++;
    else if (status === "not found" || status === "DOI does not exist") notFound++;
    else if (ok) confirmed++;
    else unchecked++;
    const flag = flagsByNumber.get(r.n);
    if (flag) {
      notes.push(`${flag.issue}: ${flag.detail}`);
      if (!severity) severity = "look";
    }
    if (severity || !ok) {
      rows.push([r.n, r.raw.slice(0, 160) + (r.raw.length > 160 ? "…" : ""), status, notes.join("; ")]);
      rowSeverity.push(severity);
    }
  }
  const failed = references.filter((r) => r.registry?.error && !r.web).length;
  const severity: Severity =
    notFound || retracted || mismatched
      ? "flag"
      : unchecked === references.length
        ? "error"
        : rowSeverity.includes("look")
          ? "look"
          : "ok";
  return {
    severity,
    kind: "refs",
    title:
      `${references.length} references: ${confirmed} confirmed, ${notFound} not found, ${mismatched} with details that do not match, ${retracted} retracted` +
      (unchecked ? `, ${unchecked} could not be confirmed` : ""),
    detail:
      "A reference that cannot be found anywhere, or whose DOI leads to a different paper, is the usual sign of a reference made up by an AI tool. " +
      (failed ? `Crossref could not be reached for ${failed} reference${failed > 1 ? "s" : ""}; run the check again later. ` : "") +
      (unchecked > failed ? "Crossref does not hold every book, thesis or report; turn on the assisted checks to look for the rest on the web. " : "") +
      (appropriateness?.pattern ? `Pattern across the list: ${appropriateness.pattern}` : ""),
    table: rows.length ? { head: ["No.", "Reference", "Status", "Note"], rows: rows.slice(0, 150), more: Math.max(0, rows.length - 150), rowSeverity: rowSeverity.slice(0, 150) } : undefined,
    assisted: !!appropriateness || references.some((r) => r.web),
  };
}
