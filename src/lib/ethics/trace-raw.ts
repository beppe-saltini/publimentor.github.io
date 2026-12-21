/**
 * Traces every published column (source data, supplementary tables) back to
 * the raw files handed over in an investigation.
 */
import { decimals } from "./series";
import type { Finding, Series, TraceRow } from "./types";

export interface TraceResult {
  rows: TraceRow[];
  findings: Finding[];
  publishedColumns: number;
  rawColumns: number;
}

export function traceRaw(series: Series[]): TraceResult | null {
  const published = series.filter((s) => s.role !== "raw");
  const raw = series.filter((s) => s.role === "raw");
  if (!raw.length || !published.length) return null;

  const rawValues = new Map<string, Series>();
  for (const s of raw) for (const v of s.values) if (!rawValues.has(String(v))) rawValues.set(String(v), s);
  const roundedCache = new Map<number, Set<string>>();
  const rawRoundedTo = (dp: number) => {
    let set = roundedCache.get(dp);
    if (!set) {
      set = new Set<string>();
      for (const s of raw) for (const v of s.values) set.add(v.toFixed(dp));
      roundedCache.set(dp, set);
    }
    return set;
  };

  const rows: TraceRow[] = [];
  const findings: Finding[] = [];
  for (const s of published) {
    const n = s.values.length;
    const dp = Math.min(12, Math.max(...s.text.map(decimals)));
    const sources = new Map<Series, number>();
    let found = 0;
    let rounded = 0;
    for (const v of s.values) {
      const source = rawValues.get(String(v));
      if (source) {
        found++;
        sources.set(source, (sources.get(source) ?? 0) + 1);
      } else if (dp >= 0 && rawRoundedTo(dp).has(v.toFixed(dp))) {
        rounded++;
      }
    }
    const best = [...sources.entries()].sort((x, y) => y[1] - x[1])[0];
    const got = found + rounded;
    const status: TraceRow["status"] = got === n ? "traced" : got >= n * 0.5 ? "partly" : "not found";
    rows.push({ header: s.header, where: s.where, n, found, rounded, bestRawMatch: best ? best[0].where : "", status });
    if (status !== "traced") {
      findings.push({
        severity: status === "partly" ? "look" : "flag",
        kind: "trace",
        title:
          status === "partly"
            ? `${got} of ${n} published values found in the raw data`
            : `Published values not found in the raw data (${got} of ${n})`,
        where: `${s.header} (${s.where})`,
        detail:
          status === "partly"
            ? "Some values in this column are in the raw files and some are not. Ask which raw records the missing values come from, and whether any were excluded, normalised or re-measured."
            : "Nothing in the raw files matches this column, also after rounding. Either the raw data for this panel was not provided, or the published values were transformed (normalised, averaged); ask for the calculation.",
      });
    }
  }
  return { rows, findings, publishedColumns: published.length, rawColumns: raw.length };
}
