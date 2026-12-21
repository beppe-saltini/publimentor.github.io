import { describe, expect, it } from "vitest";
import { assistRequestSchema, runAssistTask, statTools, type Ask } from "../assist-tasks";
import type { AskOptions } from "../assist";
import { ethicsReportSchema, finishRunSchema, fitReport, startRunSchema } from "../report-schema";
import type { EthicsReport, Finding } from "../types";

/** An `ask` that returns a fixed answer (checked against the task's schema) and keeps the request. */
function fakeAsk(answer: unknown): { ask: Ask; seen: AskOptions[] } {
  const seen: AskOptions[] = [];
  const ask: Ask = async (schema, options) => {
    seen.push(options);
    return schema.parse(answer);
  };
  return { ask, seen };
}

const tool = (values: Record<string, number[]>, name: string) => {
  const found = statTools(values).find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};

describe("statTools", () => {
  const values = { s1: [5.1, 4.9, 5.3, 5.0, 5.2], s2: [6.9, 7.2, 7.0, 7.4, 7.1], s3: [1, 2, 3] };

  it("recomputes a t-test from the uploaded columns", () => {
    const r = tool(values, "t_test").execute({ a: "s1", b: "s2", welch: true }) as { t: number; p: number };
    expect(r.t).toBeLessThan(-10);
    expect(r.p).toBeLessThan(0.001);
  });

  it("refuses an unknown series and an unequal paired test", () => {
    expect(() => tool(values, "values").execute({ id: "nope" })).toThrow(/No series/);
    expect(() => tool(values, "t_test").execute({ a: "s1", b: "s3", paired: true })).toThrow(/equal length/);
    expect(() => tool(values, "one_way_anova").execute({ ids: ["s1"] })).toThrow(/two series/);
  });
});

describe("runAssistTask", () => {
  it("turns a figure reading into findings and sends the image with the statistics tools", async () => {
    const { ask, seen } = fakeAsk({
      panels: [
        { panel: "1a", status: "mismatch", detail: "Bar shows 7.9, data mean is 5.1.", series: ["s1"] },
        { panel: "1b", status: "consistent", detail: "Means agree.", series: [] },
        { panel: "1c", status: "cannot tell", detail: "Not readable.", series: [] },
      ],
    });
    const result = await runAssistTask(
      { task: "figure", reportId: "r1", label: "Figure 1", image: "A".repeat(200), summaries: [], values: { s1: [1, 2] }, sentences: "" },
      ask,
    );
    expect(result.task).toBe("figure");
    if (result.task !== "figure") return;
    expect(result.findings.map((f) => f.severity)).toEqual(["flag", "ok", "look"]);
    expect(result.findings[0].detail).toContain("Columns used: s1");
    expect(result.findings.every((f) => f.assisted)).toBe(true);
    expect(seen[0].tools?.map((t) => t.name)).toContain("t_test");
    expect(Array.isArray(seen[0].content) && seen[0].content[0].type).toBe("image");
  });

  it("keeps the AI-style reading a judgement, never a detector score", async () => {
    const { ask } = fakeAsk({ level: "some signals", summary: "Generic filler.", passages: [{ quote: "plays a pivotal role", why: "filler" }] });
    const result = await runAssistTask({ task: "ai-style", reportId: "r1", document: "ms.docx", excerpts: ["text"] }, ask);
    if (result.task !== "ai-style") throw new Error("wrong task");
    expect(result.findings[0].severity).toBe("look");
    expect(result.findings[0].detail).toMatch(/not a detector score/);
  });

  it("reports web matches with safe links only, and says what a spot check is not", async () => {
    const { ask, seen } = fakeAsk({
      results: [
        { n: 1, match: "verbatim", url: "javascript:alert(1)", source: "Somewhere" },
        { n: 2, match: "none found" },
        { n: 9, match: "verbatim", url: "https://example.org/x" },
      ],
    });
    const result = await runAssistTask({ task: "web-copy", reportId: "r1", document: "ms.docx", sentences: ["One sentence.", "Another."] }, ask);
    if (result.task !== "web-copy") throw new Error("wrong task");
    const [finding] = result.findings;
    expect(finding.severity).toBe("flag");
    expect(finding.title).toContain("1 of 2");
    expect(finding.links).toHaveLength(1);
    expect(finding.links?.[0].url).toBeUndefined();
    expect(finding.detail).toMatch(/iThenticate/);
    expect(seen[0].webSearches).toBe(4);

    const none = await runAssistTask(
      { task: "web-copy", reportId: "r1", document: "ms.docx", sentences: ["One sentence."] },
      fakeAsk({ results: [{ n: 1, match: "none found" }] }).ask,
    );
    if (none.task !== "web-copy") throw new Error("wrong task");
    expect(none.findings[0].severity).toBe("ok");
  });

  it("drops answers about references that were not asked", async () => {
    const web = await runAssistTask(
      { task: "refs-web", reportId: "r1", references: [{ n: 3, raw: "Ref three" }] },
      fakeAsk({ results: [{ n: 3, exists: "no", url: "ftp://x" }, { n: 4, exists: "yes" }] }).ask,
    );
    if (web.task !== "refs-web") throw new Error("wrong task");
    expect(web.results).toEqual([{ n: 3, exists: "no", url: undefined }]);

    const fit = await runAssistTask(
      { task: "refs-appropriate", reportId: "r1", authors: "", items: [{ n: 1, raw: "Ref one", cited: [] }] },
      fakeAsk({ flags: [{ n: 1, issue: "unrelated", detail: "d" }, { n: 7, issue: "x", detail: "d" }], pattern: "" }).ask,
    );
    if (fit.task !== "refs-appropriate") throw new Error("wrong task");
    expect(fit.flags.map((f) => f.n)).toEqual([1]);
  });

  it("lists at most eight earlier papers", async () => {
    const papers = Array.from({ length: 12 }, (_, i) => ({ title: `Paper ${i}`, url: i === 0 ? "data:text/html,x" : "https://example.org" }));
    const result = await runAssistTask({ task: "prior-papers", reportId: "r1", authors: "A. Author", title: "T" }, fakeAsk({ papers }).ask);
    if (result.task !== "prior-papers") throw new Error("wrong task");
    expect(result.papers).toHaveLength(8);
    expect(result.papers[0].url).toBeUndefined();
  });

  it("rejects a model answer that does not fit the schema", async () => {
    await expect(
      runAssistTask({ task: "ai-style", reportId: "r1", document: "d", excerpts: ["t"] }, fakeAsk({ level: "certain" }).ask),
    ).rejects.toThrow();
  });
});

describe("assistRequestSchema", () => {
  it("accepts only the known tasks and bounded input", () => {
    expect(assistRequestSchema.safeParse({ task: "ai-style", reportId: "r1", document: "d", excerpts: ["t"] }).success).toBe(true);
    expect(assistRequestSchema.safeParse({ task: "anything", reportId: "r1" }).success).toBe(false);
    expect(assistRequestSchema.safeParse({ task: "ai-style", reportId: "r1", document: "d", excerpts: Array(6).fill("t") }).success).toBe(false);
    expect(
      assistRequestSchema.safeParse({ task: "figure", reportId: "r1", label: "F", image: "<svg onload=x>".repeat(20), summaries: [], values: {}, sentences: "" }).success,
    ).toBe(false);
  });
});

const picture = { label: "match", dataUrl: `data:image/jpeg;base64,${"A".repeat(4000)}` };
const finding = (title: string, pictures = true): Finding => ({ severity: "flag", kind: "dup", title, ...(pictures ? { pictures: [picture] } : {}) });

function report(items: Finding[]): EthicsReport {
  return {
    engineVersion: "1.0.0",
    mode: "pre",
    startedAt: "2026-12-01T10:00:00.000Z",
    finishedAt: "2026-12-01T10:00:06.000Z",
    files: [{ name: "ms.docx", size: 1000, role: "ms" }],
    counts: { documents: 1, images: 2, series: 0 },
    options: { assisted: false, webSearch: false, authors: "" },
    sections: { images: { items } },
    notes: [],
  };
}

describe("report schema", () => {
  it("accepts a report made by the engine", () => {
    expect(ethicsReportSchema.safeParse(report([finding("a")])).success).toBe(true);
  });

  it("refuses pictures that are not image data and links that are not http", () => {
    const script = report([{ ...finding("a", false), pictures: [{ label: "x", dataUrl: "data:text/html;base64,AAAA" }] }]);
    expect(ethicsReportSchema.safeParse(script).success).toBe(false);
    const link = report([{ ...finding("a", false), links: [{ text: "x", url: "javascript:alert(1)" }] }]);
    expect(ethicsReportSchema.safeParse(link).success).toBe(false);
  });

  it("validates the start and the end of a run", () => {
    expect(startRunSchema.safeParse({ mode: "inv", title: " Case 12 ", files: [], engineVersion: "1.0.0" }).success).toBe(true);
    expect(startRunSchema.safeParse({ mode: "inv", title: "  ", files: [], engineVersion: "1.0.0" }).success).toBe(false);
    expect(startRunSchema.safeParse({ mode: "pre", title: "t", files: [], engineVersion: "1", journalSlug: "../x" }).success).toBe(false);
    expect(finishRunSchema.safeParse({}).success).toBe(false);
    expect(finishRunSchema.safeParse({ title: "New title" }).success).toBe(true);
  });
});

describe("fitReport", () => {
  it("returns a small report unchanged", () => {
    const r = report([finding("a")]);
    expect(fitReport(r)).toBe(r);
  });

  it("drops evidence pictures from the last findings first and says so", () => {
    const r = report([finding("first"), finding("second"), finding("third")]);
    const size = JSON.stringify(r).length;
    const fitted = fitReport(r, size - 5000);
    const items = fitted.sections.images?.items ?? [];
    expect(items[0].pictures).toHaveLength(1);
    expect(items[2].pictures).toBeUndefined();
    expect(fitted.notes.join(" ")).toMatch(/pictures were left out/);
    expect(r.sections.images?.items[2].pictures).toHaveLength(1);
    expect(JSON.stringify(fitted).length).toBeLessThan(size);
  });
});
