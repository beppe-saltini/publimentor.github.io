import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EthicsAccess } from "@/lib/ethics/entitlement";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  resolveEthicsAccess: vi.fn(),
  runAssistTask: vi.fn(),
  isAssistConfigured: vi.fn(),
  auditLog: vi.fn(),
  prisma: {
    user: { findUnique: vi.fn() },
    journal: { findUnique: vi.fn() },
    journalMember: { findUnique: vi.fn(), findMany: vi.fn() },
    ethicsCheckReport: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    productEntitlement: { findMany: vi.fn(), create: vi.fn() },
  },
}));

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/audit", () => ({ auditLogger: { log: mocks.auditLog } }));
vi.mock("@/lib/security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security")>()),
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 5, resetIn: 0 })),
}));
vi.mock("@/lib/ethics/entitlement", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ethics/entitlement")>()),
  resolveEthicsAccess: mocks.resolveEthicsAccess,
}));
vi.mock("@/lib/ethics/assist", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ethics/assist")>()),
  isAssistConfigured: mocks.isAssistConfigured,
  askClaude: vi.fn(),
}));
vi.mock("@/lib/ethics/assist-tasks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ethics/assist-tasks")>()),
  runAssistTask: mocks.runAssistTask,
}));

import { POST as assist } from "../assist/route";
import { GET as listEntitlements } from "../entitlements/route";
import { POST as startRun } from "../reports/route";

const access = (over: Partial<EthicsAccess> = {}): EthicsAccess => ({
  allowed: true,
  superuser: false,
  entitlement: { id: "ent1", plan: "standard", holder: "user", expiresAt: null, checksPerMonth: 2 },
  usedThisMonth: 0,
  remaining: 2,
  ...over,
});
const denied = access({ allowed: false, reason: "none", entitlement: null, remaining: 0 });

const post = (path: string, body: unknown) =>
  new Request(`http://localhost/api/ethics/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const start = { mode: "pre", title: "Manuscript 12", files: [{ name: "ms.docx", size: 10, role: "ms" }], engineVersion: "1.0.0" };
const styleTask = { task: "ai-style", reportId: "rep1", document: "ms.docx", excerpts: ["Some text."] };
const running = (over: Record<string, unknown> = {}) => ({
  id: "rep1",
  checkedById: "u1",
  journalId: null,
  status: "running",
  checkedAt: new Date(),
  assistedCalls: 0,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "u1" } });
  mocks.resolveEthicsAccess.mockResolvedValue(access());
  mocks.isAssistConfigured.mockReturnValue(true);
  mocks.prisma.ethicsCheckReport.create.mockResolvedValue({ id: "rep1" });
  mocks.prisma.ethicsCheckReport.updateMany.mockResolvedValue({ count: 1 });
  mocks.runAssistTask.mockResolvedValue({ task: "ai-style", findings: [] });
});

describe("POST /api/ethics/reports", () => {
  it("needs a signed-in user", async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await startRun(post("reports", start))).status).toBe(401);
  });

  it("answers an account without the product with 403 and a code the page understands", async () => {
    mocks.resolveEthicsAccess.mockResolvedValue(denied);
    const response = await startRun(post("reports", start));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ethics_not_enabled", reason: "none" });
    expect(mocks.prisma.ethicsCheckReport.create).not.toHaveBeenCalled();
  });

  it("stops when the monthly allowance is used", async () => {
    mocks.resolveEthicsAccess.mockResolvedValue(access({ usedThisMonth: 2, remaining: 0 }));
    const response = await startRun(post("reports", start));
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ code: "ethics_allowance_used" });
    expect(mocks.prisma.ethicsCheckReport.create).not.toHaveBeenCalled();
  });

  it("opens a run against the entitlement and reports what is left", async () => {
    const response = await startRun(post("reports", start));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: "rep1", remaining: 1 });
    expect(mocks.prisma.ethicsCheckReport.create.mock.calls[0][0].data).toMatchObject({
      checkedById: "u1",
      entitlementId: "ent1",
      journalId: null,
      mode: "pre",
    });
    expect(mocks.auditLog).toHaveBeenCalledOnce();
  });

  it("does not meter an unlimited plan", async () => {
    mocks.resolveEthicsAccess.mockResolvedValue(access({ remaining: null, usedThisMonth: 40 }));
    const response = await startRun(post("reports", start));
    expect(await response.json()).toEqual({ id: "rep1", remaining: null });
  });

  it("rejects a malformed start", async () => {
    expect((await startRun(post("reports", { ...start, mode: "other" }))).status).toBe(400);
  });
});

describe("POST /api/ethics/assist", () => {
  it("is closed to an account without the product", async () => {
    mocks.resolveEthicsAccess.mockResolvedValue(denied);
    expect((await assist(post("assist", styleTask))).status).toBe(403);
    expect(mocks.runAssistTask).not.toHaveBeenCalled();
  });

  it("runs a task for the caller's own running check and counts it", async () => {
    mocks.prisma.ethicsCheckReport.findUnique.mockResolvedValue(running());
    const response = await assist(post("assist", styleTask));
    expect(response.status).toBe(200);
    expect(mocks.prisma.ethicsCheckReport.updateMany).toHaveBeenCalledWith({
      where: { id: "rep1", assistedCalls: { lt: 60 } },
      data: { assistedCalls: { increment: 1 } },
    });
    expect(mocks.runAssistTask).toHaveBeenCalledOnce();
  });

  it("refuses another user's check, a finished check and an old one", async () => {
    mocks.prisma.ethicsCheckReport.findUnique.mockResolvedValue(running({ checkedById: "someone-else" }));
    expect((await assist(post("assist", styleTask))).status).toBe(403);
    mocks.prisma.ethicsCheckReport.findUnique.mockResolvedValue(running({ status: "complete" }));
    expect((await assist(post("assist", styleTask))).status).toBe(409);
    mocks.prisma.ethicsCheckReport.findUnique.mockResolvedValue(running({ checkedAt: new Date(Date.now() - 4 * 3600_000) }));
    expect((await assist(post("assist", styleTask))).status).toBe(409);
    expect(mocks.runAssistTask).not.toHaveBeenCalled();
  });

  it("stops at the ceiling of assisted requests", async () => {
    mocks.prisma.ethicsCheckReport.findUnique.mockResolvedValue(running({ assistedCalls: 60 }));
    mocks.prisma.ethicsCheckReport.updateMany.mockResolvedValue({ count: 0 });
    expect((await assist(post("assist", styleTask))).status).toBe(429);
    expect(mocks.runAssistTask).not.toHaveBeenCalled();
  });

  it("says so when no Anthropic key is configured", async () => {
    mocks.isAssistConfigured.mockReturnValue(false);
    expect((await assist(post("assist", styleTask))).status).toBe(503);
  });
});

describe("GET /api/ethics/entitlements", () => {
  it("is for the PubliMentor team only", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({ email: "customer@example.test" });
    const response = await listEntitlements(new Request("http://localhost/api/ethics/entitlements"));
    expect(response.status).toBe(403);
    expect(mocks.prisma.productEntitlement.findMany).not.toHaveBeenCalled();
  });
});
