/**
 * Guards of the Ethics routes. Every route needs a signed-in user who holds the
 * Ethics product (see src/lib/ethics/entitlement.ts); the checks are sold
 * separately, so a normal PubliMentor account is answered with 403 and the
 * code "ethics_not_enabled", which the page turns into its locked state.
 */
import { NextResponse } from "next/server";
import type { EthicsCheckReport } from "@prisma/client";
import { auth } from "@/lib/auth";
import { resolveEthicsAccess, type EthicsAccess } from "@/lib/ethics/entitlement";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, getRateLimitResponse } from "@/lib/security";
import { isSuperuser } from "@/lib/superuser";
import { jsonError, requireUser } from "../../format/_lib/guards";

export { jsonError };

export const ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
/** A run may call the assisted checks for this long after it started. */
export const RUN_WINDOW_MS = 3 * 60 * 60 * 1000;
/** Claude requests one run may make (figures, reference batches, text checks). */
export const MAX_ASSISTED_CALLS = 60;

const LIMITS = {
  start: { windowMs: 60_000, maxRequests: 6 },
  assist: { windowMs: 60_000, maxRequests: 30 },
  references: { windowMs: 60_000, maxRequests: 30 },
} as const;

export type EthicsGuard = { ok: true; userId: string; access: EthicsAccess } | { ok: false; response: NextResponse };

export function notEnabledResponse(access: EthicsAccess): NextResponse {
  return NextResponse.json(
    { error: "Ethics checks are not enabled for this account.", code: "ethics_not_enabled", reason: access.reason ?? "none" },
    { status: 403 },
  );
}

export async function requireEthicsAccess(limit?: keyof typeof LIMITS): Promise<EthicsGuard> {
  const user = await requireUser();
  if (!user.ok) return user;
  if (limit) {
    const result = await checkRateLimit(`ethics-${limit}:${user.userId}`, LIMITS[limit]);
    if (!result.allowed) return { ok: false, response: getRateLimitResponse(result.resetIn) };
  }
  const access = await resolveEthicsAccess(user.userId);
  if (!access.allowed) return { ok: false, response: notEnabledResponse(access) };
  return { ok: true, userId: user.userId, access };
}

export type SuperuserGuard = { ok: true; userId: string } | { ok: false; response: NextResponse };

/** Only the PubliMentor team grants and changes entitlements. */
export async function requireSuperuser(): Promise<SuperuserGuard> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, response: jsonError("Unauthorized", 401) };
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!isSuperuser(user?.email)) return { ok: false, response: jsonError("Access denied", 403) };
  return { ok: true, userId };
}

/** A report is visible to who ran it and to the editors and admins of its journal. */
export async function canSeeReport(userId: string, row: Pick<EthicsCheckReport, "checkedById" | "journalId">): Promise<boolean> {
  if (row.checkedById === userId) return true;
  if (!row.journalId) return false;
  const member = await prisma.journalMember.findUnique({
    where: { userId_journalId: { userId, journalId: row.journalId } },
    select: { role: true },
  });
  return member?.role === "ADMIN" || member?.role === "EDITOR";
}

export type LoadedReport = { ok: true; row: EthicsCheckReport } | { ok: false; response: NextResponse };

export async function loadReport(userId: string, id: string, options: { ownerOnly?: boolean } = {}): Promise<LoadedReport> {
  if (!ID_PATTERN.test(id)) return { ok: false, response: jsonError("Invalid report ID", 400) };
  const row = await prisma.ethicsCheckReport.findUnique({ where: { id } });
  if (!row || row.status === "deleted") return { ok: false, response: jsonError("Report not found", 404) };
  const allowed = options.ownerOnly ? row.checkedById === userId : await canSeeReport(userId, row);
  if (!allowed) return { ok: false, response: jsonError("Access denied", 403) };
  return { ok: true, row };
}

/** The run an assisted or lookup request belongs to: the caller's own, still running. */
export async function loadOpenRun(userId: string, id: string): Promise<LoadedReport> {
  const loaded = await loadReport(userId, id, { ownerOnly: true });
  if (!loaded.ok) return loaded;
  const expired = Date.now() - loaded.row.checkedAt.getTime() > RUN_WINDOW_MS;
  if (loaded.row.status !== "running" || expired) {
    return { ok: false, response: jsonError("This check has finished. Start a new check to run it again.", 409) };
  }
  return loaded;
}
