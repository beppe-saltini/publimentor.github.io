/**
 * The assisted checks: what the browser may ask Claude through the server, the
 * prompt for each task, and how each answer becomes findings. The browser sends
 * excerpts only (one figure image, column summaries, sampled sentences, the
 * reference list), never whole files.
 */
import { z } from "zod";
import type { AskOptions, ClientTool, ContentBlock } from "./assist";
import { mannWhitney, oneWayAnova, pairedTTest, round4, tTest } from "./stats";
import type { Finding } from "./types";

const text = (max: number) => z.string().max(max);

const seriesSummary = z.object({
  id: text(12),
  file: text(200),
  sheet: text(120),
  cells: text(40),
  header: text(200),
  n: z.number(),
  mean: z.number().nullable(),
  sd: z.number().nullable(),
  sem: z.number().nullable(),
  median: z.number().nullable(),
  min: z.number().nullable(),
  max: z.number().nullable(),
});
export type SeriesSummary = z.infer<typeof seriesSummary>;

export const assistRequestSchema = z.discriminatedUnion("task", [
  z.object({
    task: z.literal("figure"),
    reportId: text(40),
    label: text(200),
    /** JPEG as base64, without the data URL prefix. */
    image: z.string().min(100).max(2_800_000).regex(/^[A-Za-z0-9+/=]+$/),
    summaries: z.array(seriesSummary).max(150),
    values: z.record(text(12), z.array(z.number()).max(200)),
    sentences: text(8000),
  }),
  z.object({ task: z.literal("ai-style"), reportId: text(40), document: text(200), excerpts: z.array(text(2000)).min(1).max(5) }),
  z.object({ task: z.literal("web-copy"), reportId: text(40), document: text(200), sentences: z.array(text(600)).min(1).max(6) }),
  z.object({
    task: z.literal("refs-web"),
    reportId: text(40),
    references: z.array(z.object({ n: z.number().int(), raw: text(1200) })).min(1).max(8),
  }),
  z.object({
    task: z.literal("refs-appropriate"),
    reportId: text(40),
    authors: text(300),
    items: z
      .array(z.object({ n: z.number().int(), raw: text(300), registry: text(400).optional(), cited: z.array(text(300)).max(2) }))
      .min(1)
      .max(80),
  }),
  z.object({ task: z.literal("prior-papers"), reportId: text(40), authors: text(300), title: text(400) }),
]);
export type AssistRequest = z.infer<typeof assistRequestSchema>;

const panelsSchema = z.object({
  panels: z.array(
    z.object({
      panel: z.string(),
      status: z.enum(["consistent", "mismatch", "cannot tell"]),
      detail: z.string(),
      series: z.array(z.string()),
    }),
  ),
});
const styleSchema = z.object({
  level: z.enum(["no signal", "some signals", "strong signals"]),
  summary: z.string(),
  passages: z.array(z.object({ quote: z.string(), why: z.string() })),
});
const webCopySchema = z.object({
  results: z.array(
    z.object({
      n: z.number(),
      match: z.enum(["verbatim", "close paraphrase", "none found"]),
      url: z.string().optional(),
      source: z.string().optional(),
    }),
  ),
});
const refsWebSchema = z.object({
  results: z.array(
    z.object({
      n: z.number(),
      exists: z.enum(["yes", "no", "partly", "unsure"]),
      problem: z.string().optional(),
      url: z.string().optional(),
    }),
  ),
});
const appropriateSchema = z.object({
  flags: z.array(z.object({ n: z.number(), issue: z.string(), detail: z.string() })),
  pattern: z.string(),
});
const priorSchema = z.object({
  papers: z.array(z.object({ title: z.string(), journal: z.string().optional(), year: z.number().optional(), url: z.string().optional() })),
});

export type AssistResult =
  | { task: "figure"; findings: Finding[] }
  | { task: "ai-style"; findings: Finding[] }
  | { task: "web-copy"; findings: Finding[] }
  | { task: "refs-web"; results: z.infer<typeof refsWebSchema>["results"] }
  | { task: "refs-appropriate"; flags: z.infer<typeof appropriateSchema>["flags"]; pattern: string }
  | { task: "prior-papers"; papers: z.infer<typeof priorSchema>["papers"] };

export type Ask = <T>(schema: z.ZodType<T>, options: AskOptions) => Promise<T>;

const httpUrl = (url: string | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined);

/** Statistics Claude can run on the uploaded columns instead of estimating them. */
export function statTools(values: Record<string, number[]>): ClientTool[] {
  const byId = (id: unknown): number[] => {
    const v = typeof id === "string" ? values[id] : undefined;
    if (!v) throw new Error(`No series ${String(id)}`);
    return v;
  };
  const pair = { type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, required: ["a", "b"], additionalProperties: false };
  return [
    {
      name: "t_test",
      description:
        "Two-sample t-test between two series by id. welch=true for Welch, false for Student; paired=true for a paired test (equal lengths).",
      input_schema: { ...pair, properties: { ...pair.properties, welch: { type: "boolean" }, paired: { type: "boolean" } } },
      execute: (i) => {
        const a = byId(i.a);
        const b = byId(i.b);
        if (i.paired && a.length !== b.length) throw new Error("A paired test needs series of equal length");
        const r = i.paired ? pairedTTest(a, b) : tTest(a, b, !!i.welch);
        return { t: round4(r.t), df: round4(r.df), p: r.p };
      },
    },
    {
      name: "mann_whitney",
      description: "Mann-Whitney U test between two series by id (normal approximation).",
      input_schema: pair,
      execute: (i) => mannWhitney(byId(i.a), byId(i.b)),
    },
    {
      name: "one_way_anova",
      description: "One-way ANOVA across two or more series by id.",
      input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"], additionalProperties: false },
      execute: (i) => {
        const ids = Array.isArray(i.ids) ? i.ids : [];
        if (ids.length < 2) throw new Error("Give at least two series");
        const r = oneWayAnova(ids.map(byId));
        return { F: round4(r.f), df1: r.df1, df2: r.df2, p: r.p };
      },
    },
    {
      name: "values",
      description: "The values of one series by id (first 200).",
      input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      execute: (i) => byId(i.id),
    },
  ];
}

async function figure(req: Extract<AssistRequest, { task: "figure" }>, ask: Ask): Promise<Finding[]> {
  const lines: string[] = [];
  let length = 0;
  for (const s of req.summaries) {
    const line = JSON.stringify(s);
    if (length + line.length > 22_000) break;
    lines.push(line);
    length += line.length;
  }
  const prompt =
    `You are checking a scientific figure against its source data. The image is ${JSON.stringify(req.label)}. ` +
    "Below are summaries of numeric columns from the source data files (id, file, sheet, cells, header, n, mean, sd, sem, median, min, max), and sentences from the text that refer to this figure.\n" +
    "For each panel you can read (bar or dot plots, box plots, tables, numbers printed on the figure), find the matching source data columns and compare: the plotted means or medians, the error bars (say whether SD or SEM fits), the number of points or the stated n, and any P values or significance stars. Use the tools to recompute a test from the data when a P value or star is shown. Report only what you can actually read; answer \"cannot tell\" where a panel cannot be read or has no matching data.\n" +
    'Answer with JSON: {"panels":[{"panel":"e.g. 3c","status":"consistent|mismatch|cannot tell","detail":"one or two sentences with the numbers you compared","series":["ids used"]}]}\n\n' +
    `SOURCE DATA SUMMARIES:\n${lines.join("\n")}` +
    (req.summaries.length > lines.length ? `\n(${req.summaries.length - lines.length} more columns not shown)` : "") +
    `\n\nTEXT ABOUT THIS FIGURE:\n${req.sentences || "(none found)"}`;
  const content: ContentBlock[] = [
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: req.image } },
    { type: "text", text: prompt },
  ];
  const answer = await ask(panelsSchema, { content, tools: statTools(req.values), label: "figure" });
  return answer.panels.slice(0, 40).map((p) => ({
    severity: p.status === "mismatch" ? "flag" : p.status === "consistent" ? "ok" : "look",
    kind: "figdata",
    title: `${req.label}${p.panel ? `, panel ${p.panel}` : ""}: ${p.status}`,
    where: req.label,
    detail: p.detail + (p.series.length ? ` Columns used: ${p.series.join(", ")}.` : ""),
    assisted: true,
  }));
}

async function aiStyle(req: Extract<AssistRequest, { task: "ai-style" }>, ask: Ask): Promise<Finding[]> {
  const prompt =
    "Assess whether these excerpts from a scientific manuscript read as generated or heavily rewritten by a large language model. Be cautious: detectors are unreliable, non-native writers and editing services trip them, and you must not overstate. Look for concrete signals only: generic filler that says nothing specific, lists of three abstract benefits, hedged summary sentences, chatbot phrasing, inconsistent terminology, claims without numbers. Quote short passages as evidence.\n" +
    'Answer with JSON: {"level":"no signal|some signals|strong signals","summary":"two sentences","passages":[{"quote":"under 30 words","why":"short reason"}]}\n\n' +
    `EXCERPTS:\n${req.excerpts.map((e, i) => `[${i + 1}] ${e}`).join("\n\n")}`;
  const v = await ask(styleSchema, { content: prompt, label: "ai-style" });
  return [
    {
      severity: v.level === "strong signals" ? "flag" : v.level === "some signals" ? "look" : "ok",
      kind: "aistyle",
      title: `Claude’s reading for AI-style text: ${v.level}`,
      where: req.document,
      detail: `${v.summary} This is a judgement, not a detector score; use it to decide what to ask the authors, not as evidence on its own.`,
      list: v.passages.slice(0, 5).map((p) => `“${p.quote}”: ${p.why}`),
      assisted: true,
    },
  ];
}

async function webCopy(req: Extract<AssistRequest, { task: "web-copy" }>, ask: Ask): Promise<Finding[]> {
  const n = req.sentences.length;
  const prompt =
    "For each numbered sentence from a manuscript, search the web for it, in quotes if useful, and say whether the same sentence or a close paraphrase is already published elsewhere. Report only real matches you found, with the URL.\n" +
    'Answer with JSON only: {"results":[{"n":1,"match":"verbatim|close paraphrase|none found","url":"https://...","source":"title of the page"}]}\n\n' +
    `SENTENCES:\n${req.sentences.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
  const v = await ask(webCopySchema, { content: prompt, webSearches: n + 2, label: "web-copy" });
  const hits = v.results.filter((r) => r.match !== "none found" && req.sentences[r.n - 1]);
  const limit =
    "A spot check is not a similarity report; journals run iThenticate (Crossref Similarity Check) on the whole text.";
  if (!hits.length) {
    return [
      {
        severity: "ok",
        kind: "web",
        title: `Web spot check: none of ${n} sampled sentences found elsewhere`,
        where: req.document,
        detail: `Claude searched the web for ${n} sentences spread through the text. ${limit}`,
        assisted: true,
      },
    ];
  }
  return [
    {
      severity: "flag",
      kind: "web",
      title: `Web spot check: ${hits.length} of ${n} sampled sentences found elsewhere`,
      where: req.document,
      detail: `Claude found these sentences already published. Check whether the source is cited. ${limit}`,
      links: hits.map((r) => ({
        text: `${req.sentences[r.n - 1].slice(0, 140)}… (${r.match}${r.source ? `: ${r.source}` : ""})`,
        url: httpUrl(r.url),
      })),
      assisted: true,
    },
  ];
}

export async function runAssistTask(req: AssistRequest, ask: Ask): Promise<AssistResult> {
  switch (req.task) {
    case "figure":
      return { task: req.task, findings: await figure(req, ask) };
    case "ai-style":
      return { task: req.task, findings: await aiStyle(req, ask) };
    case "web-copy":
      return { task: req.task, findings: await webCopy(req, ask) };
    case "refs-web": {
      const prompt =
        "Check whether each numbered reference exists as cited. Search for it. For each, say whether a publication with this title, these authors, journal and year exists; whether the DOI (if given) leads to it; and whether it has been retracted. Do not guess: answer \"no\" only when your searches found nothing that fits, and \"unsure\" when you could not search for it properly.\n" +
        'Answer with JSON only: {"results":[{"n":1,"exists":"yes|no|partly|unsure","problem":"empty, or what does not match (wrong year, wrong journal, DOI points elsewhere, retracted)","url":"https://..."}]}\n\n' +
        `REFERENCES:\n${req.references.map((r) => `${r.n}. ${r.raw}`).join("\n")}`;
      const v = await ask(refsWebSchema, { content: prompt, webSearches: req.references.length * 2, label: "refs-web" });
      const asked = new Set(req.references.map((r) => r.n));
      return { task: req.task, results: v.results.filter((r) => asked.has(r.n)).map((r) => ({ ...r, url: httpUrl(r.url) })) };
    }
    case "refs-appropriate": {
      const items = req.items.map(
        (r) => `${r.n}. ${r.raw}${r.registry ? ` [Crossref: ${r.registry}]` : ""}\n   Cited in: ${r.cited.length ? r.cited.join(" | ") : "(not found in text)"}`,
      );
      const prompt =
        `You are reviewing the reference list of a scientific manuscript. Authors of the manuscript: ${JSON.stringify(req.authors || "not given")}.\n` +
        "For each reference, judge from the citing sentence whether it is appropriate. Flag only clear problems: cited for a claim it does not support or is unrelated to; a retracted paper cited without saying so; a predatory or questionable venue; a preprint or non-peer-reviewed source used for a key claim; groups of off-topic references that look like citation padding or a citation ring; the authors’ own work cited where unrelated. Say nothing about references that are fine.\n" +
        'Answer with JSON: {"flags":[{"n":1,"issue":"short label","detail":"one sentence"}],"pattern":"one sentence on any pattern across the list, or empty"}\n\n' +
        `REFERENCES:\n${items.join("\n")}`;
      const v = await ask(appropriateSchema, { content: prompt, label: "refs-appropriate" });
      const asked = new Set(req.items.map((r) => r.n));
      return { task: req.task, flags: v.flags.filter((f) => asked.has(f.n)), pattern: v.pattern };
    }
    case "prior-papers": {
      const prompt =
        "List up to 8 earlier publications by the authors below that are closest in topic to the paper below. These are candidates whose figures may have been reused, for an editor to compare by eye. Search the web and list only papers you found.\n" +
        'Answer with JSON only: {"papers":[{"title":"","journal":"","year":2020,"url":"https://..."}]}\n\n' +
        `AUTHORS:\n${req.authors}\n\nPAPER:\n${req.title}`;
      const v = await ask(priorSchema, { content: prompt, webSearches: 5, label: "prior-papers" });
      return { task: req.task, papers: v.papers.slice(0, 8).map((p) => ({ ...p, url: httpUrl(p.url) })) };
    }
  }
}
