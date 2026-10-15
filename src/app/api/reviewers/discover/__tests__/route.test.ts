import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readNdjson } from "@/lib/reviewers/discovery-stream";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  checkRateLimit: vi.fn(),
  discoverReviewers: vi.fn(),
  rankReviewersWithLLM: vi.fn(),
  enrichReviewerEmailsBatch: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security")>()),
  checkRateLimit: mocks.checkRateLimit,
  auditLog: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/manuscript-access", () => ({ findAccessibleManuscript: vi.fn(async () => null) }));
vi.mock("@/lib/manuscript/author-identities", () => ({
  getResolvedManuscriptAuthors: vi.fn(async () => []),
  authorRole: vi.fn(() => "middle"),
}));
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  suggestReviewersWithLLM: vi.fn(async () => null),
  rankReviewersWithLLM: mocks.rankReviewersWithLLM,
}));
vi.mock("@/lib/openalex", () => ({
  openAlex: {
    discoverReviewers: mocks.discoverReviewers,
    findAuthorByName: vi.fn(async () => null),
    getInstitution: vi.fn(async () => null),
    inferGender: vi.fn(() => "unknown"),
  },
}));
vi.mock("@/lib/semantic-scholar", () => ({
  searchAuthor: vi.fn(async () => null),
  searchAuthorByOrcid: vi.fn(async () => null),
}));
vi.mock("@/lib/pubmed", () => ({
  searchPubMed: vi.fn(async () => []),
  fetchPubMedArticles: vi.fn(async () => []),
}));
vi.mock("@/lib/reviewers/email-enrichment", () => ({
  enrichReviewerEmailsBatch: mocks.enrichReviewerEmailsBatch,
  extractEmailFromAffiliation: vi.fn(() => null),
  resolveEmailFromPubMedArticles: vi.fn(() => null),
}));
vi.mock("@/lib/reviewers/reputation-check", () => ({ enrichReviewerReputationBatch: vi.fn(async () => undefined) }));
vi.mock("@/lib/reviewers/deceased-check", () => ({
  enrichReviewerDeceasedBatch: vi.fn(async () => []),
  isPossiblyDeceased: vi.fn(() => false),
}));
vi.mock("@/lib/coi-detector", () => ({ coiDetector: { batchCheckReviewerConflicts: vi.fn(async () => new Map()) } }));

import { POST } from "../route";

const AUTHOR = {
  id: "https://openalex.org/A1",
  display_name: "Ada Example",
  works_count: 40,
  summary_stats: { h_index: 20 },
  last_known_institutions: [],
  orcid: null,
};

function discoverRequest(accept?: string): Request {
  return new Request("http://localhost/api/reviewers/discover", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(accept ? { Accept: accept } : {}) },
    body: JSON.stringify({ primaryKeywords: ["migrasome"], useLLM: false, minPublications: 1, requireSeniorAuthor: false }),
  });
}

async function events(response: Response): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for await (const e of readNdjson<Record<string, unknown>>(response.body!)) out.push(e);
  return out;
}

const never = () => new Promise<never>(() => {});

describe("POST /api/reviewers/discover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 5, resetIn: 0 });
    mocks.discoverReviewers.mockResolvedValue({ authors: [AUTHOR], stats: new Map() });
    mocks.enrichReviewerEmailsBatch.mockResolvedValue({ emailsFound: 0, emailsMissing: 1, bySource: {} });
    mocks.rankReviewersWithLLM.mockResolvedValue({
      rankedReviewers: [
        {
          candidateNumber: 1,
          name: "Ada Example",
          relevanceScore: 80,
          reasoning: "On topic",
          topicalMatch: "good",
          seniorityAssessment: "Senior",
          recommendation: "recommended",
        },
      ],
      searchQuality: "fine",
      suggestions: [],
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("streams progress and the final result to the reviewer page", async () => {
    const res = await POST(discoverRequest("application/x-ndjson"));
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const all = await events(res);
    expect(all.map((e) => e.event)).toEqual(["progress", "progress", "progress", "progress", "done"]);
    expect((all.at(-1)!.reviewers as unknown[]).length).toBe(1);
  });

  it("answers a page that does not ask for a stream with one JSON document", async () => {
    const res = await POST(discoverRequest());
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = JSON.parse(await res.text());
    expect(body.event).toBeUndefined();
    expect(body.reviewers).toHaveLength(1);
    expect(body.summary.rankingStatus).toBe("scored");
  });

  it("returns what it found, with a note, when the time budget runs out", async () => {
    vi.stubEnv("DISCOVER_TIME_BUDGET_MS", "600");
    mocks.rankReviewersWithLLM.mockImplementation(never);
    const all = await events(await POST(discoverRequest("application/x-ndjson")));
    const done = all.at(-1)!;
    expect(done.event).toBe("done");
    expect(done.reviewers).toHaveLength(1);
    const summary = done.summary as { timeLimitNote?: string; rankingStatus?: string };
    expect(summary.timeLimitNote).toContain("while scoring relevance");
    expect(summary.rankingStatus).toContain("time limit");
    expect(mocks.enrichReviewerEmailsBatch).not.toHaveBeenCalled();
  });

  it("reports a plain error when nothing was found before the time budget ran out", async () => {
    vi.stubEnv("DISCOVER_TIME_BUDGET_MS", "100");
    mocks.discoverReviewers.mockImplementation(never);
    const all = await events(await POST(discoverRequest("application/x-ndjson")));
    expect(all).toEqual([
      {
        event: "error",
        message: "The search reached its time limit before any reviewers were found. Please try again, perhaps with fewer keywords.",
      },
    ]);

    const json = await POST(discoverRequest());
    expect(json.status).toBe(500);
    expect((await json.json()).error).toContain("time limit");
  });
});
