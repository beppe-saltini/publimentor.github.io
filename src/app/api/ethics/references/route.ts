/**
 * POST /api/ethics/references { reportId, references: [{ n, raw, doi? }] } -> { results: [{ n, registry }] }
 *
 * Looks up to 25 references up in Crossref for a running check. No AI involved.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { lookupReferences } from "@/lib/ethics/crossref";
import { jsonError, loadOpenRun, requireEthicsAccess } from "../_lib/guards";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const bodySchema = z.object({
  reportId: z.string().max(64),
  references: z
    .array(
      z.object({
        n: z.number().int(),
        raw: z.string().min(10).max(1200),
        doi: z.string().max(200).regex(/^10\.\d{4,9}\/\S+$/).optional(),
      }),
    )
    .min(1)
    .max(25),
});

export async function POST(request: Request) {
  try {
    const guard = await requireEthicsAccess("references");
    if (!guard.ok) return guard.response;
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid request", 400);
    const run = await loadOpenRun(guard.userId, parsed.data.reportId);
    if (!run.ok) return run.response;
    return NextResponse.json({ results: await lookupReferences(parsed.data.references) });
  } catch (error) {
    console.error("[ethics/references] Error:", error);
    return jsonError("Failed to look the references up", 500);
  }
}
