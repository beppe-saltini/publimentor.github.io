/**
 * Validation of what the browser sends to be stored: the start of a run and the
 * finished report. Sizes are bounded so one report stays a small database row
 * even with its evidence pictures.
 */
import { z } from "zod";
import { CHECK_IDS, type CheckId, type EthicsReport } from "./types";

const text = (max: number) => z.string().max(max);
const severity = z.enum(["flag", "look", "ok", "error"]);
const role = z.enum(["ms", "fig", "src", "sup", "raw", "prior"]);
const cell = z.union([text(600), z.number()]);
const httpUrl = z.string().max(600).regex(/^https?:\/\//i);

/** Evidence pictures: JPEG or PNG data URLs made by the engine (about 300 KB at most). */
const picture = z.object({
  label: text(200),
  dataUrl: z.string().max(420_000).regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/),
});

const finding = z.object({
  severity,
  kind: text(40),
  title: text(400),
  where: text(600).optional(),
  detail: text(3000).optional(),
  stats: text(600).optional(),
  list: z.array(text(1200)).max(12).optional(),
  links: z.array(z.object({ text: text(600), url: httpUrl.optional() })).max(12).optional(),
  table: z
    .object({
      head: z.array(text(80)).max(8),
      rows: z.array(z.array(cell).max(8)).max(160),
      more: z.number().int().min(0).optional(),
      rowSeverity: z.array(z.union([severity, z.literal("")])).max(160).optional(),
    })
    .optional(),
  pictures: z.array(picture).max(6).optional(),
  assisted: z.boolean().optional(),
});

const section = z.object({
  items: z.array(finding).max(120),
  skip: text(400).optional(),
  scanned: z.number().int().min(0).optional(),
  notes: z.array(text(600)).max(20).optional(),
  trace: z
    .object({
      rows: z
        .array(
          z.object({
            header: text(200),
            where: text(400),
            n: z.number().int(),
            found: z.number().int(),
            rounded: z.number().int(),
            bestRawMatch: text(400),
            status: z.enum(["traced", "partly", "not found"]),
          }),
        )
        .max(400),
      rawColumns: z.number().int(),
    })
    .optional(),
  suggestions: z
    .array(z.object({ title: text(400), journal: text(200).optional(), year: z.number().int().optional(), url: httpUrl.optional() }))
    .max(8)
    .optional(),
});

const fileList = z.array(z.object({ name: text(260), size: z.number().int().min(0), role })).max(200);
const sections = z.object(Object.fromEntries(CHECK_IDS.map((id) => [id, section.optional()])) as Record<CheckId, z.ZodOptional<typeof section>>);

export const ethicsReportSchema = z.object({
  engineVersion: text(20),
  mode: z.enum(["pre", "inv"]),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  files: fileList,
  counts: z.object({ documents: z.number().int(), images: z.number().int(), series: z.number().int() }),
  options: z.object({ assisted: z.boolean(), webSearch: z.boolean(), authors: text(300) }),
  sections,
  notes: z.array(text(600)).max(30),
});

/** POST /api/ethics/reports: a run starts (and is counted against the allowance). */
export const startRunSchema = z.object({
  mode: z.enum(["pre", "inv"]),
  title: text(200).trim().min(1),
  files: fileList,
  engineVersion: text(20),
  journalSlug: z.string().max(100).regex(/^[a-z0-9-]+$/).optional(),
});

/** PATCH /api/ethics/reports/[id]: the finished report, or a new title. */
export const finishRunSchema = z
  .object({ report: ethicsReportSchema.optional(), title: text(200).trim().min(1).optional() })
  .refine((v) => v.report || v.title, "Nothing to update");

/** Largest stored report (JSON characters); it also has to fit one request body. */
export const MAX_REPORT_CHARS = 3_500_000;

/** Drops evidence pictures, last finding first, until the report fits `maxChars`. */
export function fitReport(report: EthicsReport, maxChars = MAX_REPORT_CHARS): EthicsReport {
  let size = JSON.stringify(report).length;
  if (size <= maxChars) return report;
  const copy = structuredClone(report);
  const withPictures = Object.values(copy.sections)
    .flatMap((s) => s?.items ?? [])
    .filter((i) => i.pictures?.length);
  for (const item of withPictures.reverse()) {
    size -= JSON.stringify(item.pictures).length;
    delete item.pictures;
    if (size <= maxChars) break;
  }
  copy.notes = [...copy.notes, "Some evidence pictures were left out of the saved report to keep it small."].slice(0, 30);
  return copy;
}
