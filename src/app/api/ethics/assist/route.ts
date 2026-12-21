/**
 * POST /api/ethics/assist { task, reportId, ... } -> AssistResult (src/lib/ethics/assist-tasks.ts)
 *
 * One Claude-assisted step of a running check: a figure read against its
 * source data, the AI-style reading, the web spot check for copied sentences,
 * references searched on the web, the appropriateness of the reference list,
 * or the authors' earlier papers. Runs on the app's Anthropic key; each run has
 * a ceiling of requests.
 */
import { NextResponse } from "next/server";
import { askClaude, EthicsAssistError, isAssistConfigured } from "@/lib/ethics/assist";
import { assistRequestSchema, runAssistTask } from "@/lib/ethics/assist-tasks";
import { prisma } from "@/lib/prisma";
import { jsonError, loadOpenRun, MAX_ASSISTED_CALLS, requireEthicsAccess } from "../_lib/guards";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const guard = await requireEthicsAccess("assist");
    if (!guard.ok) return guard.response;
    if (!isAssistConfigured()) return jsonError("The assisted checks are not configured on this server.", 503);
    const parsed = assistRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid request", 400);
    const run = await loadOpenRun(guard.userId, parsed.data.reportId);
    if (!run.ok) return run.response;

    // Counted before the call so that parallel requests cannot pass the ceiling together.
    const counted = await prisma.ethicsCheckReport.updateMany({
      where: { id: run.row.id, assistedCalls: { lt: MAX_ASSISTED_CALLS } },
      data: { assistedCalls: { increment: 1 } },
    });
    if (counted.count === 0) return jsonError("This check has used all of its assisted requests.", 429);

    return NextResponse.json(await runAssistTask(parsed.data, askClaude));
  } catch (error) {
    if (error instanceof EthicsAssistError) return jsonError(error.message, error.status);
    console.error("[ethics/assist] Error:", error);
    return jsonError("The assisted check failed", 500);
  }
}
