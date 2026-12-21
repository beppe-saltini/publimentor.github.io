/**
 * Turns spreadsheet cells into the numeric series the pattern checks compare:
 * every run of three or more numbers down a column, with its header and cell range.
 */

import type { FileRole, Series } from "./types";

const NUMBER = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*%?\s*$/;

export function isNumeric(text: string): boolean {
  return text.trim() !== "" && NUMBER.test(text);
}

/** Spreadsheet column letters for a zero-based index (0 -> A, 26 -> AA). */
export function columnName(index: number): string {
  let s = "";
  let c = index + 1;
  while (c > 0) {
    const m = (c - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    c = Math.floor((c - 1) / 26);
  }
  return s;
}

/** Decimal places as written; -1 for scientific notation. */
export function decimals(text: string): number {
  const t = text.replace("%", "").trim();
  if (/e/i.test(t)) return -1;
  const dot = t.indexOf(".");
  return dot < 0 ? 0 : t.length - dot - 1;
}

export function significantDigits(text: string): number {
  const t = text.replace(/[-+%\s]/g, "");
  if (/e/i.test(t)) return 15;
  return t.replace(".", "").replace(/^0+/, "").length;
}

/** Values with three or more significant digits; fewer cannot tell copying from coincidence. */
export function isInformative(text: string): boolean {
  return significantDigits(text) >= 3;
}

export function cellRef(series: Series, index: number): string {
  return `${columnName(series.col)}${series.row0 + index + 1}`;
}

export function seriesLabel(series: Series): string {
  return `${series.header} (${series.where})`;
}

/** CSV/TSV parser with quoted fields. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function guessDelimiter(text: string): string {
  const sample = text.slice(0, 5000);
  return sample.split("\t").length > sample.split(",").length ? "\t" : ",";
}

interface SheetInput {
  file: string;
  role: FileRole;
  sheet: string;
  rows: string[][];
}

/** Appends the series found in one sheet to `out`; ids continue from out.length. */
export function extractSeries(input: SheetInput, out: Series[]): void {
  const { file, role, sheet, rows } = input;
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const at = (r: number, c: number): string => (rows[r]?.[c] == null ? "" : String(rows[r][c]));
  for (let c = 0; c < width; c++) {
    let r = 0;
    while (r < rows.length) {
      if (!isNumeric(at(r, c))) {
        r++;
        continue;
      }
      const start = r;
      const values: number[] = [];
      const text: string[] = [];
      while (r < rows.length && isNumeric(at(r, c))) {
        values.push(parseFloat(at(r, c)));
        text.push(at(r, c).trim());
        r++;
      }
      if (values.length < 3) continue;
      let header = "";
      for (let k = start - 1; k >= 0 && k >= start - 6 && !header; k--) {
        const v = at(k, c).trim();
        if (v && !isNumeric(v)) header = v;
      }
      for (let k = c - 1; k >= 0 && k >= c - 3 && !header; k--) {
        const v = at(start, k).trim();
        if (v && !isNumeric(v)) header = v;
      }
      const range = `${columnName(c)}${start + 1}:${columnName(c)}${start + values.length}`;
      out.push({
        id: `S${out.length + 1}`,
        file,
        role,
        sheet,
        col: c,
        row0: start,
        values,
        text,
        header: header || `column ${columnName(c)}`,
        where: [file, sheet, range].filter(Boolean).join(" › "),
      });
    }
  }
}
