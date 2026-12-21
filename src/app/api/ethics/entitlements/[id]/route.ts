/**
 * Superusers only.
 * PATCH /api/ethics/entitlements/[id] { status?, expiresAt?, checksPerMonth?, plan?, externalRef?, note? } -> { entitlement }
 *
 * Suspending or cancelling takes effect on the holder's next request.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { auditLogger } from "@/lib/audit";
import { ENTITLEMENT_STATUSES, ETHICS_PRODUCT } from "@/lib/ethics/entitlement";
import { prisma } from "@/lib/prisma";
import { ID_PATTERN, jsonError, requireSuperuser } from "../../_lib/guards";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    status: z.enum(ENTITLEMENT_STATUSES),
    expiresAt: z.string().datetime().nullable(),
    checksPerMonth: z.number().int().min(1).max(100_000).nullable(),
    plan: z.string().trim().min(1).max(60),
    externalRef: z.string().trim().max(200).nullable(),
    note: z.string().trim().max(1000).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export async function PATCH(request: Request, { params }: Params) {
  try {
    const guard = await requireSuperuser();
    if (!guard.ok) return guard.response;
    const { id } = await params;
    if (!ID_PATTERN.test(id)) return jsonError("Invalid entitlement ID", 400);
    const parsed = patchSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid request", 400);
    const existing = await prisma.productEntitlement.findFirst({ where: { id, product: ETHICS_PRODUCT }, select: { id: true } });
    if (!existing) return jsonError("Entitlement not found", 404);

    const { expiresAt, ...rest } = parsed.data;
    const entitlement = await prisma.productEntitlement.update({
      where: { id },
      data: { ...rest, ...(expiresAt !== undefined ? { expiresAt: expiresAt ? new Date(expiresAt) : null } : {}) },
      select: { id: true, status: true, expiresAt: true, checksPerMonth: true, plan: true },
    });
    await auditLogger.log({
      action: "PUBLISHER_UPDATED",
      category: "PUBLISHER",
      actorType: "user",
      actorId: guard.userId,
      entityType: "ProductEntitlement",
      entityId: id,
      description: "Ethics checks entitlement changed",
      metadata: { kind: "product_entitlement", product: ETHICS_PRODUCT, changes: parsed.data },
    });
    return NextResponse.json({ entitlement });
  } catch (error) {
    console.error("[ethics/entitlements/:id] PATCH error:", error);
    return jsonError("Failed to change the entitlement", 500);
  }
}
