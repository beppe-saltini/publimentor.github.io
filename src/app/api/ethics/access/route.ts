/**
 * GET /api/ethics/access -> { allowed, superuser, reason?, entitlement, usedThisMonth, remaining, assisted }
 *
 * What the page needs to decide between the upload screen and the locked
 * state. Always 200 for a signed-in user.
 */
import { NextResponse } from "next/server";
import { isAssistConfigured } from "@/lib/ethics/assist";
import { resolveEthicsAccess } from "@/lib/ethics/entitlement";
import { jsonError, requireUser } from "../../format/_lib/guards";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const guard = await requireUser();
    if (!guard.ok) return guard.response;
    const access = await resolveEthicsAccess(guard.userId);
    return NextResponse.json({ ...access, assisted: isAssistConfigured() });
  } catch (error) {
    console.error("[ethics/access] Error:", error);
    return jsonError("Failed to read Ethics access", 500);
  }
}
