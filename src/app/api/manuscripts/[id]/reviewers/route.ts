import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { findAccessibleManuscript } from "@/lib/manuscript-access";
import { isSamePerson, mergeAffiliations } from "@/lib/reviewers/reviewer-consolidation";

export const dynamic = "force-dynamic";

/**
 * GET /api/manuscripts/:id/reviewers
 * Fetch persisted reviewers for a manuscript.
 * By default excludes REJECTED; pass ?includeRejected=true to include them.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const url = new URL(request.url);
    const includeRejected = url.searchParams.get("includeRejected") === "true";

    const manuscript = await findAccessibleManuscript(session.user.id, id);
    if (!manuscript) {
      return NextResponse.json({ error: "Manuscript not found" }, { status: 404 });
    }

    const statusFilter = includeRejected
      ? undefined
      : { not: "REJECTED" as const };

    const reviewers = await prisma.manuscriptReviewer.findMany({
      where: {
        manuscriptId: id,
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      orderBy: [
        { status: "asc" }, // SHORTLISTED first, then SUGGESTED
        { createdAt: "desc" },
      ],
    });

    return NextResponse.json({
      reviewers,
      counts: {
        total: reviewers.length,
        shortlisted: reviewers.filter(r => r.status === "SHORTLISTED").length,
        suggested: reviewers.filter(r => r.status === "SUGGESTED").length,
      },
    });
  } catch (error) {
    console.error("[API] Error fetching manuscript reviewers:", error);
    return NextResponse.json(
      { error: "Failed to fetch reviewers" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/manuscripts/:id/reviewers
 * Bulk-save found reviewers. Upserts by [manuscriptId, name] to avoid duplicates.
 * Expects: { reviewers: Array<{ name, firstName?, lastName?, affiliation?, country?, hIndex?, ... }> }
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const body = await request.json();
    const { reviewers } = body;

    if (!Array.isArray(reviewers) || reviewers.length === 0) {
      return NextResponse.json(
        { error: "reviewers array is required" },
        { status: 400 }
      );
    }

    const manuscript = await findAccessibleManuscript(session.user.id, id);
    if (!manuscript) {
      return NextResponse.json({ error: "Manuscript not found" }, { status: 404 });
    }

    // Rows already saved, so a person saved earlier under a slightly different name
    // ("Sadiya S Khan" vs "Sadiya S. Khan", or the same e-mail) is folded into this row
    const existing = await prisma.manuscriptReviewer.findMany({
      where: { manuscriptId: id },
      select: { id: true, name: true, email: true, affiliation: true, status: true, assignedExpertise: true },
    });

    const results = [];
    const errors: { name: string; error: string }[] = [];
    for (const reviewer of reviewers) {
      if (!reviewer.name) {
        errors.push({ name: "(empty)", error: "No name provided" });
        continue;
      }

      try {
        const twins = existing.filter((e) => e.name !== reviewer.name && isSamePerson(e, reviewer));
        const self = existing.find((e) => e.name === reviewer.name);
        const affiliation = twins.length
          ? mergeAffiliations(reviewer.affiliation || self?.affiliation, ...twins.map((t) => t.affiliation))
          : reviewer.affiliation;
        // An editor's decision on either row carries over: rejected wins, then shortlisted
        const statuses = [self?.status, ...twins.map((t) => t.status)];
        const keptStatus = statuses.includes("REJECTED") ? "REJECTED" : statuses.includes("SHORTLISTED") ? "SHORTLISTED" : null;
        const expertise = Array.from(new Set(
          [self, ...twins].flatMap((r) => (Array.isArray(r?.assignedExpertise) ? (r.assignedExpertise as string[]) : []))
        ));
        const fold = twins.length > 0;

        const upserted = await prisma.manuscriptReviewer.upsert({
          where: {
            manuscriptId_name: {
              manuscriptId: id,
              name: reviewer.name,
            },
          },
          update: {
            firstName: reviewer.firstName || undefined,
            lastName: reviewer.lastName || undefined,
            email: reviewer.email || undefined,
            affiliation: affiliation || undefined,
            country: reviewer.country || undefined,
            hIndex: typeof reviewer.hIndex === "number" ? reviewer.hIndex : undefined,
            citationCount: typeof reviewer.citationCount === "number" ? reviewer.citationCount : undefined,
            publicationCount: typeof reviewer.publicationCount === "number" ? reviewer.publicationCount : undefined,
            firstAuthorCount: typeof reviewer.firstAuthorCount === "number" ? reviewer.firstAuthorCount : undefined,
            lastAuthorCount: typeof reviewer.lastAuthorCount === "number" ? reviewer.lastAuthorCount : undefined,
            seniorAuthorCount: typeof reviewer.seniorAuthorCount === "number" ? reviewer.seniorAuthorCount : undefined,
            inferredGender: reviewer.inferredGender || undefined,
            sources: reviewer.sources ?? undefined,
            recentArticles: reviewer.recentArticles ?? undefined,
            verificationUrls: reviewer.verificationUrls ?? undefined,
            llmAnalysis: reviewer.llmAnalysis ?? undefined,
            coiSummary: reviewer.coiSummary ?? undefined,
            reputationSummary: reviewer.reputationSummary ?? undefined,
            // Preserve SHORTLISTED / REJECTED when re-saving search results
            ...(fold && keptStatus ? { status: keptStatus } : {}),
            ...(fold && expertise.length ? { assignedExpertise: expertise } : {}),
          },
          create: {
            manuscriptId: id,
            name: reviewer.name,
            firstName: reviewer.firstName || null,
            lastName: reviewer.lastName || null,
            email: reviewer.email || null,
            affiliation: affiliation || null,
            country: reviewer.country || null,
            hIndex: typeof reviewer.hIndex === "number" ? reviewer.hIndex : null,
            citationCount: typeof reviewer.citationCount === "number" ? reviewer.citationCount : null,
            publicationCount: typeof reviewer.publicationCount === "number" ? reviewer.publicationCount : null,
            firstAuthorCount: typeof reviewer.firstAuthorCount === "number" ? reviewer.firstAuthorCount : null,
            lastAuthorCount: typeof reviewer.lastAuthorCount === "number" ? reviewer.lastAuthorCount : null,
            seniorAuthorCount: typeof reviewer.seniorAuthorCount === "number" ? reviewer.seniorAuthorCount : null,
            inferredGender: reviewer.inferredGender || null,
            sources: reviewer.sources ?? null,
            recentArticles: reviewer.recentArticles ?? null,
            verificationUrls: reviewer.verificationUrls ?? null,
            llmAnalysis: reviewer.llmAnalysis ?? null,
            coiSummary: reviewer.coiSummary ?? null,
            reputationSummary: reviewer.reputationSummary ?? null,
            status: (fold && keptStatus) || "SUGGESTED",
            ...(fold && expertise.length ? { assignedExpertise: expertise } : {}),
          },
        });
        if (fold) {
          await prisma.manuscriptReviewer.deleteMany({
            where: { manuscriptId: id, id: { in: twins.map((t) => t.id) } },
          });
        }
        for (let i = existing.length - 1; i >= 0; i--) {
          if (existing[i].name === reviewer.name || twins.includes(existing[i])) existing.splice(i, 1);
        }
        existing.push({
          id: upserted.id,
          name: upserted.name,
          email: upserted.email,
          affiliation: upserted.affiliation,
          status: upserted.status,
          assignedExpertise: upserted.assignedExpertise,
        });
        results.push(upserted);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[API] Error upserting reviewer ${reviewer.name}:`, msg);
        errors.push({ name: reviewer.name, error: msg });
      }
    }

    if (results.length > 0) {
      await prisma.manuscript.update({
        where: { id },
        data: { workflowStatus: "FINDING_REVIEWERS" },
      }).catch(() => {});
    }

    return NextResponse.json({
      saved: results.length,
      skipped: reviewers.length - results.length,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error) {
    console.error("[API] Error saving manuscript reviewers:", error);
    return NextResponse.json(
      { error: "Failed to save reviewers" },
      { status: 500 }
    );
  }
}
