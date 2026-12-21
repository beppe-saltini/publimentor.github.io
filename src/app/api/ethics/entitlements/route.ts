/**
 * Superusers only: who holds the Ethics product.
 *
 * GET  /api/ethics/entitlements -> { entitlements: [...], publishers: [{ id, name }] }
 * POST /api/ethics/entitlements { email? | publisherId?, plan?, checksPerMonth?, expiresAt?, externalRef?, note? } -> { entitlement }
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { auditLogger } from "@/lib/audit";
import { entitlementState, ETHICS_PRODUCT, monthStart } from "@/lib/ethics/entitlement";
import { prisma } from "@/lib/prisma";
import { jsonError, requireSuperuser } from "../_lib/guards";

export const dynamic = "force-dynamic";

const grantSchema = z
  .object({
    email: z.string().email().max(200).optional(),
    publisherId: z.string().max(64).optional(),
    plan: z.string().trim().min(1).max(60).default("standard"),
    checksPerMonth: z.number().int().min(1).max(100_000).nullable().default(null),
    expiresAt: z.string().datetime().nullable().default(null),
    externalRef: z.string().trim().max(200).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((v) => !!v.email !== !!v.publisherId, "Give either an account email or a publisher");

export async function GET() {
  try {
    const guard = await requireSuperuser();
    if (!guard.ok) return guard.response;
    const now = new Date();
    const [rows, publishers] = await Promise.all([
      prisma.productEntitlement.findMany({ where: { product: ETHICS_PRODUCT }, orderBy: { createdAt: "desc" }, take: 200 }),
      prisma.publisher.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" }, take: 500 }),
    ]);
    const userIds = rows.flatMap((r) => (r.userId ? [r.userId] : []));
    const [users, usage] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, name: true } }),
      prisma.ethicsCheckReport.groupBy({
        by: ["entitlementId"],
        where: { entitlementId: { in: rows.map((r) => r.id) }, checkedAt: { gte: monthStart(now) } },
        _count: { _all: true },
      }),
    ]);
    const userById = new Map(users.map((u) => [u.id, u]));
    const publisherById = new Map(publishers.map((p) => [p.id, p]));
    const usedBy = new Map(usage.map((u) => [u.entitlementId, u._count._all]));
    return NextResponse.json({
      entitlements: rows.map((r) => ({
        id: r.id,
        holder: r.userId
          ? { type: "user", label: userById.get(r.userId)?.email ?? "deleted account" }
          : { type: "publisher", label: publisherById.get(r.publisherId ?? "")?.name ?? "deleted publisher" },
        plan: r.plan,
        status: r.status,
        state: entitlementState(r, now),
        startsAt: r.startsAt.toISOString(),
        expiresAt: r.expiresAt?.toISOString() ?? null,
        checksPerMonth: r.checksPerMonth,
        usedThisMonth: usedBy.get(r.id) ?? 0,
        externalRef: r.externalRef,
        note: r.note,
      })),
      publishers,
    });
  } catch (error) {
    console.error("[ethics/entitlements] GET error:", error);
    return jsonError("Failed to list entitlements", 500);
  }
}

export async function POST(request: Request) {
  try {
    const guard = await requireSuperuser();
    if (!guard.ok) return guard.response;
    const parsed = grantSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid request", 400);
    const { email, publisherId, plan, checksPerMonth, expiresAt, externalRef, note } = parsed.data;

    let userId: string | null = null;
    if (email) {
      const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true } });
      if (!user) return jsonError("No account with this email. The person has to sign up first.", 404);
      userId = user.id;
    } else if (!(await prisma.publisher.findUnique({ where: { id: publisherId }, select: { id: true } }))) {
      return jsonError("Publisher not found", 404);
    }

    const entitlement = await prisma.productEntitlement.create({
      data: {
        product: ETHICS_PRODUCT,
        userId,
        publisherId: userId ? null : publisherId,
        plan,
        checksPerMonth,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        externalRef: externalRef || null,
        note: note || null,
        grantedById: guard.userId,
      },
    });
    await auditLogger.log({
      action: "PUBLISHER_UPDATED",
      category: "PUBLISHER",
      actorType: "user",
      actorId: guard.userId,
      entityType: "ProductEntitlement",
      entityId: entitlement.id,
      description: `Ethics checks enabled for ${userId ? "an account" : "a publisher"} (${plan})`,
      metadata: { kind: "product_entitlement", product: ETHICS_PRODUCT, userId, publisherId: userId ? null : publisherId, checksPerMonth, expiresAt },
    });
    return NextResponse.json({ entitlement: { id: entitlement.id } }, { status: 201 });
  } catch (error) {
    console.error("[ethics/entitlements] POST error:", error);
    return jsonError("Failed to enable Ethics checks", 500);
  }
}
