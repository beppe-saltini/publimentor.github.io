/**
 * GET  /api/ethics/reports?journalSlug= -> { reports: [{ id, title, mode, status, checkedAt, summary, files, mine }] }
 * POST /api/ethics/reports { mode, title, files, engineVersion, journalSlug? } -> { id, remaining }
 *
 * POST opens a run. The run is counted against the monthly allowance here, at
 * the start, because the assisted checks cost money from the first request on.
 * The files themselves are read in the browser and never uploaded.
 */
import { NextResponse } from "next/server";
import { auditLogger } from "@/lib/audit";
import { remainingChecks } from "@/lib/ethics/entitlement";
import { startRunSchema } from "@/lib/ethics/report-schema";
import { prisma } from "@/lib/prisma";
import { jsonError, requireEthicsAccess } from "../_lib/guards";

export const dynamic = "force-dynamic";

const LIST_LIMIT = 50;

async function journalForUser(userId: string, slug: string | undefined, superuser: boolean): Promise<string | null> {
  if (!slug) return null;
  const journal = await prisma.journal.findUnique({ where: { slug }, select: { id: true } });
  if (!journal) return null;
  if (superuser) return journal.id;
  const member = await prisma.journalMember.findUnique({
    where: { userId_journalId: { userId, journalId: journal.id } },
    select: { role: true },
  });
  return member ? journal.id : null;
}

export async function GET(request: Request) {
  try {
    const guard = await requireEthicsAccess();
    if (!guard.ok) return guard.response;
    const slug = new URL(request.url).searchParams.get("journalSlug") || undefined;
    if (slug && !/^[a-z0-9-]{1,100}$/.test(slug)) return jsonError("Invalid journal", 400);

    const editorOf = await prisma.journalMember.findMany({
      where: { userId: guard.userId, role: { in: ["ADMIN", "EDITOR"] } },
      select: { journalId: true },
    });
    const journalId = await journalForUser(guard.userId, slug, guard.access.superuser);
    if (slug && !journalId) return NextResponse.json({ reports: [] });

    const rows = await prisma.ethicsCheckReport.findMany({
      where: {
        ...(journalId ? { journalId } : {}),
        status: { not: "deleted" },
        OR: [{ checkedById: guard.userId }, { journalId: { in: editorOf.map((m) => m.journalId) }, status: "complete" }],
      },
      orderBy: { checkedAt: "desc" },
      take: LIST_LIMIT,
      select: { id: true, title: true, mode: true, status: true, checkedAt: true, summary: true, files: true, checkedById: true },
    });
    return NextResponse.json({
      reports: rows.map(({ checkedById, checkedAt, ...row }) => ({
        ...row,
        checkedAt: checkedAt.toISOString(),
        mine: checkedById === guard.userId,
      })),
    });
  } catch (error) {
    console.error("[ethics/reports] GET error:", error);
    return jsonError("Failed to list Ethics reports", 500);
  }
}

export async function POST(request: Request) {
  try {
    const guard = await requireEthicsAccess("start");
    if (!guard.ok) return guard.response;
    const parsed = startRunSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid request", 400);
    const { access, userId } = guard;
    if (access.remaining !== null && access.remaining <= 0) {
      return NextResponse.json(
        { error: "This month's allowance of Ethics checks has been used.", code: "ethics_allowance_used" },
        { status: 402 },
      );
    }
    const { mode, title, files, engineVersion, journalSlug } = parsed.data;
    const row = await prisma.ethicsCheckReport.create({
      data: {
        mode,
        title,
        files,
        engineVersion,
        checkedById: userId,
        entitlementId: access.entitlement?.id ?? null,
        journalId: await journalForUser(userId, journalSlug, access.superuser),
      },
      select: { id: true },
    });
    await auditLogger.log({
      action: "INTEGRITY_CHECK_PERFORMED",
      category: "COMPLIANCE",
      actorType: "user",
      actorId: userId,
      entityType: "EthicsCheckReport",
      entityId: row.id,
      description: `Ethics check started (${mode === "inv" ? "investigation" : "before submission"}, ${files.length} files)`,
      metadata: { kind: "ethics_check", reportId: row.id, entitlementId: access.entitlement?.id ?? null, engineVersion },
    });
    const remaining =
      access.remaining === null ? null : remainingChecks(access.entitlement?.checksPerMonth ?? null, access.usedThisMonth + 1);
    return NextResponse.json({ id: row.id, remaining }, { status: 201 });
  } catch (error) {
    console.error("[ethics/reports] POST error:", error);
    return jsonError("Failed to start the Ethics check", 500);
  }
}
