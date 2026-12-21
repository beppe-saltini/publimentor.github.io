/**
 * GET    /api/ethics/reports/[id] -> { id, title, mode, status, checkedAt, completedAt, files, summary, report, mine }
 * PATCH  /api/ethics/reports/[id] { report?, title? } -> { id, status, summary }
 * DELETE /api/ethics/reports/[id] -> { deleted: true }
 *
 * PATCH with a report closes the run: the summary is recomputed on the server
 * and the assisted routes stop accepting requests for it. Only the person who
 * ran a check can change or delete it.
 */
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { finishRunSchema, fitReport } from "@/lib/ethics/report-schema";
import { summarizeReport, type EthicsReport } from "@/lib/ethics/types";
import { prisma } from "@/lib/prisma";
import { jsonError, loadReport, requireEthicsAccess } from "../../_lib/guards";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const guard = await requireEthicsAccess();
    if (!guard.ok) return guard.response;
    const loaded = await loadReport(guard.userId, (await params).id);
    if (!loaded.ok) return loaded.response;
    const { row } = loaded;
    return NextResponse.json({
      id: row.id,
      title: row.title,
      mode: row.mode,
      status: row.status,
      checkedAt: row.checkedAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
      files: row.files,
      summary: row.summary,
      report: row.report,
      mine: row.checkedById === guard.userId,
    });
  } catch (error) {
    console.error("[ethics/reports/:id] GET error:", error);
    return jsonError("Failed to load the Ethics report", 500);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const guard = await requireEthicsAccess();
    if (!guard.ok) return guard.response;
    const loaded = await loadReport(guard.userId, (await params).id, { ownerOnly: true });
    if (!loaded.ok) return loaded.response;
    const parsed = finishRunSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid report", 400);
    const { report, title } = parsed.data;
    if (report && loaded.row.status !== "running") return jsonError("This check has already been saved.", 409);

    const stored = report ? fitReport(report as EthicsReport) : null;
    const summary = stored ? summarizeReport(stored) : null;
    const row = await prisma.ethicsCheckReport.update({
      where: { id: loaded.row.id },
      data: {
        ...(title ? { title } : {}),
        ...(stored && summary
          ? { report: stored as object, summary: summary as object, files: stored.files, status: "complete", completedAt: new Date() }
          : {}),
      },
      select: { id: true, status: true, summary: true },
    });
    return NextResponse.json(row);
  } catch (error) {
    console.error("[ethics/reports/:id] PATCH error:", error);
    return jsonError("Failed to save the Ethics report", 500);
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const guard = await requireEthicsAccess();
    if (!guard.ok) return guard.response;
    const loaded = await loadReport(guard.userId, (await params).id, { ownerOnly: true });
    if (!loaded.ok) return loaded.response;
    // The findings are removed; the row stays, empty, so the run still counts against the allowance.
    await prisma.ethicsCheckReport.update({
      where: { id: loaded.row.id },
      data: { report: Prisma.DbNull, summary: Prisma.DbNull, files: [], title: "Deleted check", status: "deleted", completedAt: new Date() },
    });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("[ethics/reports/:id] DELETE error:", error);
    return jsonError("Failed to delete the Ethics report", 500);
  }
}
