import { describe, expect, it } from "vitest";
import { nearDuplicate, numericChecks } from "../numeric-patterns";
import { extractSeries } from "../series";
import { traceRaw } from "../trace-raw";
import type { FileRole, Series } from "../types";

/** Deterministic pseudo-random numbers so the fixtures never change. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sheet(columns: Record<string, string[]>, role: FileRole = "src", file = "data.xlsx"): Series[] {
  const headers = Object.keys(columns);
  const length = Math.max(...headers.map((h) => columns[h].length));
  const rows = [headers];
  for (let i = 0; i < length; i++) rows.push(headers.map((h) => columns[h][i] ?? ""));
  const out: Series[] = [];
  extractSeries({ file, role, sheet: "Sheet1", rows }, out);
  return out;
}

function measured(seed: number, n: number, dp = 3): string[] {
  const r = rng(seed);
  return Array.from({ length: n }, () => (10 + r() * 40).toFixed(dp));
}

const kinds = (series: Series[]) => numericChecks(series).map((f) => f.kind);

describe("numericChecks", () => {
  it("reports nothing for independent columns", () => {
    const series = sheet({ Control: measured(1, 12), Treated: measured(2, 12), Rescue: measured(3, 12) });
    expect(series).toHaveLength(3);
    expect(numericChecks(series)).toEqual([]);
  });

  it("flags a column that is another plus a constant", () => {
    const control = measured(4, 12);
    const treated = control.map((v) => (Number(v) + 0.3).toFixed(3));
    const findings = numericChecks(sheet({ Control: control, Treated: treated, Other: measured(5, 12) }));
    const offset = findings.filter((f) => f.kind === "offset");
    expect(offset).toHaveLength(1);
    expect(offset[0].severity).toBe("flag");
    expect(offset[0].title).toContain("0.3 over 12 consecutive rows");
    expect(offset[0].table?.rows[0]).toHaveLength(5);
  });

  it("does not treat a regular dose series as copied data", () => {
    const doses = ["0.125", "0.250", "0.375", "0.500", "0.625", "0.750", "0.875", "1.000"];
    expect(kinds(sheet({ DoseA: doses, DoseB: doses.map((d) => (Number(d) + 1).toFixed(3)) }))).not.toContain("offset");
  });

  it("flags a block copied into another column", () => {
    const a = measured(6, 14);
    const b = measured(7, 14);
    for (let i = 3; i < 10; i++) b[i + 2] = a[i];
    const dup = numericChecks(sheet({ A: a, B: b })).filter((f) => f.kind === "dup");
    expect(dup).toHaveLength(1);
    expect(dup[0].title).toMatch(/^7 consecutive values repeat in two columns/);
  });

  it("reports two columns that differ in a few values once, as altered data", () => {
    const a = measured(8, 12).map((v) => (Number(v) / 20).toFixed(3));
    const b = a.slice();
    for (const i of [2, 7, 9]) b[i] = ((Number(a[i]) + 1) / 2).toFixed(3);
    const findings = numericChecks(sheet({ Before: a, After: b }));
    expect(findings.map((f) => f.kind)).toEqual(["near"]);
    expect(findings[0].title).toBe("9 of 12 values identical, 3 changed");
    expect(findings[0].detail).toContain("Every changed value in After is closer to 1");
  });

  it("flags values shared between groups in a different order", () => {
    const a = measured(9, 12);
    const b = a.slice(0, 9).reverse().concat(measured(10, 3));
    expect(kinds(sheet({ A: a, B: b }))).toContain("shared");
  });

  it("flags a decimal place stuck on one digit, but not when the range fixes it", () => {
    const r = rng(11);
    const stuck = Array.from({ length: 16 }, () => `${(5 + r() * 30).toFixed(1)}4`);
    expect(kinds(sheet({ Stuck: stuck }))).toContain("digit");
    const narrow = Array.from({ length: 16 }, () => (1.01 + r() * 0.08).toFixed(3));
    expect(kinds(sheet({ Narrow: narrow }))).not.toContain("digit");
  });

  it("notices a sorted column with one value out of order", () => {
    const sorted = measured(12, 10).map(Number).sort((x, y) => x - y);
    const text = sorted.map((v) => v.toFixed(3));
    text[5] = (sorted[3] - 0.001).toFixed(3);
    const found = numericChecks(sheet({ Ranked: text })).find((f) => f.kind === "sort");
    expect(found?.severity).toBe("look");
    expect(found?.where).toContain("A7");
  });

  it("tests last digits per sheet", () => {
    const r = rng(13);
    const columns: Record<string, string[]> = {};
    for (let c = 0; c < 4; c++) {
      columns[`G${c}`] = Array.from({ length: 20 }, () => `${(r() * 90).toFixed(1)}${r() < 0.8 ? "5" : "0"}`.replace(/0$/, "3"));
    }
    expect(kinds(sheet(columns))).toContain("terminal");
  });

  it("leaves a published column that sits in the raw data to the tracing step", () => {
    const values = measured(14, 10);
    const series = [...sheet({ Published: values }), ...sheet({ Export: values }, "raw", "raw.csv")];
    expect(numericChecks(series)).toEqual([]);
  });
});

describe("nearDuplicate", () => {
  it("needs equally long columns with most values equal", () => {
    const [a, b] = sheet({ A: measured(15, 10), B: measured(16, 10) });
    expect(nearDuplicate(a, b)).toBeNull();
    expect(nearDuplicate(a, a)).toBeNull();
  });
});

describe("traceRaw", () => {
  it("returns null without raw files", () => {
    expect(traceRaw(sheet({ A: measured(17, 6) }))).toBeNull();
  });

  it("traces exact and rounded values and flags columns that are missing", () => {
    const raw = measured(18, 10, 4);
    const exact = raw.slice(0, 8);
    const rounded = raw.map((v) => Number(v).toFixed(2));
    const invented = measured(19, 8);
    const half = raw.slice(0, 4).concat(measured(20, 4));
    const result = traceRaw([
      ...sheet({ Exact: exact, Rounded: rounded, Invented: invented, Half: half }),
      ...sheet({ Export: raw }, "raw", "instrument.csv"),
    ]);
    expect(result?.rawColumns).toBe(1);
    const status = Object.fromEntries(result!.rows.map((r) => [r.header, r.status]));
    expect(status).toEqual({ Exact: "traced", Rounded: "traced", Invented: "not found", Half: "partly" });
    expect(result!.rows.find((r) => r.header === "Rounded")?.rounded).toBe(10);
    expect(result!.findings.map((f) => f.severity).sort()).toEqual(["flag", "look"]);
  });
});
