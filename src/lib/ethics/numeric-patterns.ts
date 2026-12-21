/**
 * Numerical patterns in source data that measured values do not produce:
 * columns that differ by a constant, copied or re-sorted blocks, columns that
 * are the same data with a few values changed, a decimal place stuck on one
 * digit, a sorted column with one value out of order, and uneven last digits.
 */
import { cellRef, decimals, isInformative, seriesLabel, significantDigits } from "./series";
import { binomialUpperTail, chiSquareUpperP, formatP, round4 } from "./stats";
import type { Finding, Series } from "./types";

const WINDOW = 4;
const BUCKET_CAP = 40;

/** A finding together with the two columns it compares, when it compares two. */
export interface PairFinding extends Finding {
  pair?: [Series, Series];
}

export function formatNumber(x: number): string {
  return String(Math.round(x * 1e8) / 1e8);
}

function isRaw(s: Series): boolean {
  return s.role === "raw";
}

/** Two equally long columns that are the same data with a few values altered. */
export function nearDuplicate(a: Series, b: Series): PairFinding | null {
  const n = a.values.length;
  if (n !== b.values.length || n < 8) return null;
  const diff: number[] = [];
  for (let i = 0; i < n; i++) if (a.values[i] !== b.values[i]) diff.push(i);
  const same = n - diff.length;
  if (same / n < 0.6 || diff.length === 0) return null;
  const closerToOne = (x: Series, y: Series) =>
    diff.every((i) => Math.abs(x.values[i] - 1) < Math.abs(y.values[i] - 1));
  const towardOne = closerToOne(b, a) ? b : closerToOne(a, b) ? a : null;
  const signOnly = diff.filter((i) => a.values[i] === -b.values[i]).length;
  return {
    severity: "flag",
    kind: "near",
    title: `${same} of ${n} values identical, ${diff.length} changed`,
    where: `${seriesLabel(a)} and ${seriesLabel(b)}`,
    detail:
      "The two columns are the same data with a few values altered." +
      (towardOne ? ` Every changed value in ${towardOne.header} is closer to 1.` : "") +
      (signOnly ? ` ${signOnly} value(s) differ only in sign.` : "") +
      " If one column is an earlier version, the authors should say which values were changed and why.",
    table: {
      head: ["Cell", "Value", "Cell", "Value"],
      rows: diff.slice(0, 12).map((i) => [cellRef(a, i), a.text[i], cellRef(b, i), b.text[i]]),
      more: Math.max(0, diff.length - 12),
    },
    pair: [a, b],
  };
}

interface Run {
  a: Series;
  b: Series;
  ia: number;
  ib: number;
  len: number;
  offset: number;
}

/** Runs that repeat between or within columns, identical or with a constant offset. */
function findRuns(series: Series[]): Run[] {
  const buckets = new Map<string, Array<[number, number]>>();
  series.forEach((s, si) => {
    if (s.values.length < WINDOW + 1) return;
    const d: number[] = [];
    for (let i = 0; i < s.values.length - 1; i++) d.push(Math.round((s.values[i + 1] - s.values[i]) * 1e8) / 1e8);
    for (let i = 0; i + WINDOW <= d.length; i++) {
      const w = d.slice(i, i + WINDOW);
      // A regular step (doses, time points) is design, not data.
      if (w.every((x) => x === w[0])) continue;
      if (w.filter((x) => x === 0).length > 1) continue;
      if (!s.text.slice(i, i + WINDOW + 1).some(isInformative)) continue;
      const key = w.join(",");
      let bucket = buckets.get(key);
      if (!bucket) buckets.set(key, (bucket = []));
      if (bucket.length < BUCKET_CAP) bucket.push([si, i]);
    }
  });
  const seen = new Set<string>();
  const runs: Run[] = [];
  buckets.forEach((bucket) => {
    for (let x = 0; x < bucket.length; x++) {
      for (let y = x + 1; y < bucket.length; y++) {
        const [ai, ap] = bucket[x];
        const [bi, bp] = bucket[y];
        if (ai === bi && Math.abs(ap - bp) <= WINDOW) continue;
        const sa = series[ai];
        const sb = series[bi];
        const shift = bp - ap;
        const offset = sb.values[bp] - sa.values[ap];
        const tol = 1e-7 * Math.max(1, Math.abs(offset));
        const holds = (i: number) => Math.abs(sb.values[i + shift] - sa.values[i] - offset) < tol;
        let start = ap;
        while (start > 0 && start + shift > 0 && holds(start - 1)) start--;
        let end = ap;
        while (end + 1 < sa.values.length && end + 1 + shift < sb.values.length && holds(end + 1)) end++;
        const key = `${ai}|${bi}|${shift}|${start}`;
        if (seen.has(key)) continue;
        seen.add(key);
        runs.push({ a: sa, b: sb, ia: start, ib: start + shift, len: end - start + 1, offset: Math.round(offset * 1e8) / 1e8 });
      }
    }
  });
  return runs.sort((p, q) => q.len - p.len);
}

function runFindings(series: Series[], out: PairFinding[]): void {
  const covered = new Set<string>();
  for (const r of findRuns(series)) {
    const same = r.a === r.b;
    const zero = Math.abs(r.offset) < 1e-9;
    const pairKey = `${[r.a.id, r.b.id].sort().join("|")}|${zero}`;
    if (covered.has(pairKey)) continue;
    covered.add(pairKey);
    const cross = r.a.role !== r.b.role || r.a.file !== r.b.file;
    const rawAgainstPublished = isRaw(r.a) !== isRaw(r.b);
    if (zero && !same && r.ia === r.ib && r.a.values.length === r.b.values.length && !rawAgainstPublished) {
      const near = nearDuplicate(r.a, r.b);
      if (near) {
        out.push(near);
        continue;
      }
    }
    // A published column found in the raw data is the expected result; tracing reports it.
    if (zero && rawAgainstPublished) continue;
    const rows: Array<Array<string | number>> = [];
    for (let i = 0; i < r.len && i < 12; i++) {
      const row: Array<string | number> = [cellRef(r.a, r.ia + i), r.a.text[r.ia + i], cellRef(r.b, r.ib + i), r.b.text[r.ib + i]];
      if (!zero) row.push(formatNumber(r.b.values[r.ib + i] - r.a.values[r.ia + i]));
      rows.push(row);
    }
    const head = ["Cell", "Value", "Cell", "Value"];
    if (!zero) head.push("Difference");
    out.push({
      severity: zero ? (r.len >= 6 || !same ? "flag" : "look") : "flag",
      kind: zero ? "dup" : "offset",
      title: zero
        ? `${r.len} consecutive values repeat ${same ? "within one column" : "in two columns"}`
        : `Values differ by exactly ${formatNumber(r.offset)} over ${r.len} consecutive rows`,
      where: seriesLabel(r.a) + (same ? "" : ` and ${seriesLabel(r.b)}`),
      detail: zero
        ? cross
          ? "The same run appears in two different files or sheets. If both columns show the same control, the duplication is expected and should be stated; otherwise two experiments share data."
          : "Independent measurements do not repeat in the same order. A copied block usually explains it."
        : "One column equals the other plus a fixed amount. That happens when one was computed from the other (a baseline or background subtraction); in independently measured groups it does not happen by chance.",
      table: { head, rows, more: r.len > 12 ? r.len - 12 : 0 },
      pair: [r.a, r.b],
    });
  }
}

function ratioFindings(series: Series[], out: PairFinding[]): void {
  const buckets = new Map<string, Array<[number, number]>>();
  series.forEach((s, si) => {
    if (s.values.length < WINDOW + 1 || s.values.some((v) => v <= 0)) return;
    for (let i = 0; i + WINDOW < s.values.length; i++) {
      const w: number[] = [];
      for (let j = i; j < i + WINDOW; j++) w.push(Math.round((s.values[j + 1] / s.values[j]) * 1e7) / 1e7);
      if (w.every((x) => x === w[0])) continue;
      if (w.filter((x) => x === 1).length > 1) continue;
      const key = w.join(",");
      let bucket = buckets.get(key);
      if (!bucket) buckets.set(key, (bucket = []));
      if (bucket.length < BUCKET_CAP) bucket.push([si, i]);
    }
  });
  const seen = new Set<string>();
  buckets.forEach((bucket) => {
    for (let x = 0; x < bucket.length; x++) {
      for (let y = x + 1; y < bucket.length; y++) {
        const [ai, ap] = bucket[x];
        const [bi, bp] = bucket[y];
        if (ai === bi) continue;
        const sa = series[ai];
        const sb = series[bi];
        const factor = sb.values[bp] / sa.values[ap];
        if (Math.abs(factor - 1) < 1e-9) continue;
        const key = `${sa.id}|${sb.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (isRaw(sa) !== isRaw(sb)) continue;
        let n = 0;
        while (ap + n < sa.values.length && bp + n < sb.values.length) {
          if (Math.abs(sb.values[bp + n] / sa.values[ap + n] - factor) >= 1e-6 * factor) break;
          n++;
        }
        if (n < 5) continue;
        out.push({
          severity: "look",
          kind: "ratio",
          title: `One column is the other multiplied by ${formatNumber(round4(factor))} over ${n} rows`,
          where: `${seriesLabel(sa)} and ${seriesLabel(sb)}`,
          detail:
            "Normal when one column is the other in different units or normalised to a control. Check that the two columns are meant to be the same measurement; if they are presented as separate experiments, this needs an explanation.",
          pair: [sa, sb],
        });
      }
    }
  });
}

/** Values shared between two groups regardless of their order. */
function sharedValueFindings(series: Series[], out: PairFinding[]): void {
  const counts = series.map((s) => {
    const c = new Map<string, number>();
    s.text.forEach((t, i) => {
      if (!isInformative(t) || Number.isInteger(s.values[i])) return;
      const key = String(s.values[i]);
      c.set(key, (c.get(key) ?? 0) + 1);
    });
    return c;
  });
  const informativeN = counts.map((c) => [...c.values()].reduce((a, b) => a + b, 0));
  const byValue = new Map<string, number[]>();
  counts.forEach((c, si) =>
    c.forEach((_n, key) => {
      const list = byValue.get(key);
      if (list) list.push(si);
      else byValue.set(key, [si]);
    }),
  );
  const shared = new Map<string, number>();
  byValue.forEach((list, value) => {
    if (list.length > 12) return;
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const key = `${list[x]}|${list[y]}`;
        const n = Math.min(counts[list[x]].get(value) ?? 0, counts[list[y]].get(value) ?? 0);
        shared.set(key, (shared.get(key) ?? 0) + n);
      }
    }
  });
  shared.forEach((n, key) => {
    const [ai, bi] = key.split("|").map(Number);
    const a = series[ai];
    const b = series[bi];
    const smaller = Math.min(informativeN[ai], informativeN[bi]);
    if (smaller < 8 || n < 5 || n < 0.5 * smaller) return;
    if (isRaw(a) !== isRaw(b)) return;
    const reported = out.some(
      (f) =>
        f.pair &&
        (f.kind === "dup" || f.kind === "near") &&
        ((f.pair[0] === a && f.pair[1] === b) || (f.pair[0] === b && f.pair[1] === a)),
    );
    if (reported) return;
    const near = nearDuplicate(a, b);
    if (near) {
      out.push(near);
      return;
    }
    out.push({
      severity: "flag",
      kind: "shared",
      title: `${n} identical values in two groups (${Math.round((100 * n) / smaller)}% of the smaller one)`,
      where: `${seriesLabel(a)} and ${seriesLabel(b)}`,
      detail:
        "The two columns share most of their values, in a different order. Separately measured groups do not share values with three or more significant digits at this rate. Re-sorting a copied column produces this pattern.",
      pair: [a, b],
    });
  });
}

function bareNumber(text: string): string {
  return text.replace("%", "").trim();
}

function columnFindings(s: Series, out: PairFinding[]): void {
  const informative = s.text.filter(isInformative);
  if (informative.length < 8) return;
  const where = seriesLabel(s);
  const span = Math.max(...s.values) - Math.min(...s.values);
  for (let k = 1; k <= 4; k++) {
    // When the values sit in a narrow range this digit is fixed by the range, not free to vary.
    if (span < Math.pow(10, 1 - k)) continue;
    const digits: string[] = [];
    for (const t of s.text) {
      const dp = decimals(t);
      if (dp < k || dp <= 0) continue;
      const ch = bareNumber(t).split(".")[1][k - 1];
      if (!(ch === "0" && dp === k)) digits.push(ch);
    }
    if (digits.length < 8) continue;
    const tally = new Map<string, number>();
    for (const d of digits) tally.set(d, (tally.get(d) ?? 0) + 1);
    const [top, n] = [...tally.entries()].sort((x, y) => y[1] - x[1])[0];
    if (n / digits.length < 0.6) continue;
    const p = binomialUpperTail(digits.length, n, 0.1) * 10;
    if (p < 1e-3) {
      out.push({
        severity: "flag",
        kind: "digit",
        title: `Decimal place ${k} is ${top} in ${n} of ${digits.length} values`,
        where,
        detail: `Each digit after the first decimal places should turn up about one time in ten. The chance of this by luck is about ${formatP(Math.min(1, p))}.`,
      });
      break;
    }
  }
  if (s.values.length >= 6) {
    let asc = 0;
    let des = 0;
    for (let i = 1; i < s.values.length; i++) {
      if (s.values[i] > s.values[i - 1]) asc++;
      else if (s.values[i] < s.values[i - 1]) des++;
    }
    const dir = asc > des ? 1 : -1;
    const breaks: number[] = [];
    for (let i = 1; i < s.values.length; i++) if ((s.values[i] - s.values[i - 1]) * dir < 0) breaks.push(i);
    if (breaks.length === 1 && Math.min(asc, des) === 1 && informative.length === s.text.length) {
      const at = breaks[0];
      out.push({
        severity: "look",
        kind: "sort",
        title: `Sorted ${dir > 0 ? "ascending" : "descending"} except one value`,
        where: `${where}, ${cellRef(s, at)}`,
        detail: `The column is in order apart from ${s.text[at]} at ${cellRef(s, at)}. A single changed value in a sorted column is how one altered number shows up; it can also be a value typed in late. Check it against the raw record, and recompute any P value that uses it.`,
      });
    }
  }
  const repeats = new Map<string, number>();
  for (const t of informative) {
    const key = String(parseFloat(t));
    repeats.set(key, (repeats.get(key) ?? 0) + 1);
  }
  let repeated = 0;
  const examples: string[] = [];
  repeats.forEach((n, v) => {
    if (n >= 2) repeated += n;
    if (n >= 3) examples.push(`${v} ×${n}`);
  });
  if (informative.length >= 10 && repeated / informative.length >= 0.4 && examples.length) {
    out.push({
      severity: "look",
      kind: "repeat",
      title: `${Math.round((100 * repeated) / informative.length)}% of values occur more than once`,
      where,
      detail: `Measurements with three or more significant digits rarely repeat inside one group. Repeated: ${examples.slice(0, 6).join(", ")}.`,
    });
  }
  if (/%|percent|ratio|rate|proportion/i.test(s.header) && s.text.length >= 20 && s.text.every((t) => decimals(t) === 1)) {
    out.push({
      severity: "look",
      kind: "dp",
      title: `All ${s.text.length} percentages have exactly one decimal`,
      where,
      detail:
        "Percentages computed from counts have many decimals unless they were rounded. If the file was rounded on export, say so; otherwise ask for the counts behind them.",
    });
  }
}

/** Last digits pooled per sheet, tested against an even spread. */
function terminalDigitFindings(series: Series[], out: PairFinding[]): void {
  const bySheet = new Map<string, { file: string; sheet: string; digits: string[] }>();
  for (const s of series) {
    const key = `${s.file}\u0000${s.sheet}`;
    let entry = bySheet.get(key);
    if (!entry) bySheet.set(key, (entry = { file: s.file, sheet: s.sheet, digits: [] }));
    for (const t of s.text) {
      if (significantDigits(t) < 3 || decimals(t) <= 0) continue;
      const d = bareNumber(t);
      entry.digits.push(d[d.length - 1]);
    }
  }
  bySheet.forEach(({ file, sheet, digits }) => {
    if (digits.length < 50) return;
    const tally = new Array<number>(10).fill(0);
    for (const d of digits) tally[Number(d)]++;
    const expected = digits.length / 10;
    const x2 = tally.reduce((a, o) => a + ((o - expected) * (o - expected)) / expected, 0);
    const p = chiSquareUpperP(x2, 9);
    if (p >= 1e-3) return;
    out.push({
      severity: "look",
      kind: "terminal",
      title: `Last digits are not evenly spread (χ² = ${x2.toFixed(1)}, p = ${formatP(p)})`,
      where: file + (sheet ? ` › ${sheet}` : ""),
      detail: `Final digits of measured values are close to random. Counts of 0–9 across ${digits.length} values: ${tally.join(", ")}. Rounding to a fixed number of decimals, or values typed by hand, both give this; it is a reason to compare with the raw exports, not evidence by itself.`,
    });
  });
}

/** As `numericChecks`, keeping the compared columns so a caller can group findings by file. */
export function numericChecksWithPairs(series: Series[]): PairFinding[] {
  const found: PairFinding[] = [];
  runFindings(series, found);
  ratioFindings(series, found);
  sharedValueFindings(series, found);
  for (const s of series) columnFindings(s, found);
  terminalDigitFindings(series, found);
  return found;
}

export function withoutPair(finding: PairFinding): Finding {
  const copy = { ...finding };
  delete copy.pair;
  return copy;
}

export function numericChecks(series: Series[]): Finding[] {
  return numericChecksWithPairs(series).map(withoutPair);
}
