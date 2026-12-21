/**
 * Access to the Ethics checks, which are sold separately from the rest of the
 * app. An account may use them when it holds a live ProductEntitlement for
 * product "ethics", either directly or through a publisher it belongs to (as
 * publisher member or as member of one of the publisher's journals).
 * Superusers can always use them, so they can demonstrate and support the product.
 */
import { prisma } from "@/lib/prisma";
import { isSuperuser } from "@/lib/superuser";

export const ETHICS_PRODUCT = "ethics";
export const ENTITLEMENT_STATUSES = ["active", "suspended", "cancelled"] as const;
export type EntitlementStatus = (typeof ENTITLEMENT_STATUSES)[number];

export interface EntitlementRow {
  id: string;
  userId: string | null;
  publisherId: string | null;
  plan: string;
  status: string;
  startsAt: Date;
  expiresAt: Date | null;
  checksPerMonth: number | null;
}

export type DeniedReason = "none" | "not_started" | "expired" | "suspended" | "cancelled";

export interface EthicsAccess {
  allowed: boolean;
  superuser: boolean;
  /** Why access is denied; "none" means no entitlement exists at all. */
  reason?: DeniedReason;
  entitlement: {
    id: string;
    plan: string;
    holder: "user" | "publisher";
    expiresAt: string | null;
    checksPerMonth: number | null;
  } | null;
  usedThisMonth: number;
  /** Checks left this month; null when unlimited. */
  remaining: number | null;
}

export function entitlementState(row: EntitlementRow, now: Date): "live" | Exclude<DeniedReason, "none"> {
  if (row.status === "suspended") return "suspended";
  if (row.status !== "active") return "cancelled";
  if (row.startsAt.getTime() > now.getTime()) return "not_started";
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "live";
}

/**
 * The entitlement a run is counted against: a live one, the user's own before a
 * publisher's, unlimited before metered, then the one that lasts longest.
 */
export function pickEntitlement(rows: EntitlementRow[], now: Date): EntitlementRow | null {
  const live = rows.filter((r) => entitlementState(r, now) === "live");
  const rank = (r: EntitlementRow) => [
    r.userId ? 0 : 1,
    r.checksPerMonth === null ? 0 : 1,
    -(r.expiresAt ? r.expiresAt.getTime() : Number.MAX_SAFE_INTEGER),
  ];
  live.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
    return 0;
  });
  return live[0] ?? null;
}

/** Why nothing is live, taken from the most recently relevant row. */
export function deniedReason(rows: EntitlementRow[], now: Date): DeniedReason {
  if (!rows.length) return "none";
  const states = rows.map((r) => entitlementState(r, now));
  for (const reason of ["suspended", "expired", "not_started", "cancelled"] as const) {
    if (states.includes(reason)) return reason;
  }
  return "none";
}

/** First instant of the current calendar month (UTC); the allowance resets there. */
export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function remainingChecks(checksPerMonth: number | null, used: number): number | null {
  return checksPerMonth === null ? null : Math.max(0, checksPerMonth - used);
}

async function publisherIdsOf(userId: string): Promise<string[]> {
  const [direct, viaJournals] = await Promise.all([
    prisma.publisherMember.findMany({ where: { userId }, select: { publisherId: true } }),
    prisma.journalMember.findMany({ where: { userId }, select: { journal: { select: { publisherId: true } } } }),
  ]);
  const ids = new Set<string>(direct.map((m) => m.publisherId));
  for (const m of viaJournals) if (m.journal.publisherId) ids.add(m.journal.publisherId);
  return [...ids];
}

export async function resolveEthicsAccess(userId: string, now = new Date()): Promise<EthicsAccess> {
  const [user, publisherIds] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
    publisherIdsOf(userId),
  ]);
  const superuser = isSuperuser(user?.email);
  const rows: EntitlementRow[] = await prisma.productEntitlement.findMany({
    where: {
      product: ETHICS_PRODUCT,
      OR: [{ userId }, ...(publisherIds.length ? [{ publisherId: { in: publisherIds } }] : [])],
    },
    select: {
      id: true,
      userId: true,
      publisherId: true,
      plan: true,
      status: true,
      startsAt: true,
      expiresAt: true,
      checksPerMonth: true,
    },
  });
  const chosen = pickEntitlement(rows, now);
  if (!chosen) {
    return {
      allowed: superuser,
      superuser,
      reason: superuser ? undefined : deniedReason(rows, now),
      entitlement: null,
      usedThisMonth: 0,
      remaining: null,
    };
  }
  const usedThisMonth = await prisma.ethicsCheckReport.count({
    where: { entitlementId: chosen.id, checkedAt: { gte: monthStart(now) } },
  });
  return {
    allowed: true,
    superuser,
    entitlement: {
      id: chosen.id,
      plan: chosen.plan,
      holder: chosen.userId ? "user" : "publisher",
      expiresAt: chosen.expiresAt ? chosen.expiresAt.toISOString() : null,
      checksPerMonth: chosen.checksPerMonth,
    },
    usedThisMonth,
    // A superuser is never stopped by a customer's allowance.
    remaining: superuser ? null : remainingChecks(chosen.checksPerMonth, usedThisMonth),
  };
}
