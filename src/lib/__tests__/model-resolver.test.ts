import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickModel, liveModel, withLiveModel, resetModelCatalog, type CatalogModel } from "@/lib/model-resolver";

const NOW = Date.parse("2026-12-04T12:00:00Z");

// Shaped like GET /v1/models on 2026-12-04, plus a retired Sonnet 4.5 entry.
const CATALOG: CatalogModel[] = [
  { id: "claude-haiku-5-5", line: "haiku", created_at: "2026-10-07T18:00:00Z", deprecated_at: null },
  { id: "claude-sonnet-5-5", line: "sonnet", created_at: "2026-09-28T00:00:00Z", deprecated_at: null },
  { id: "claude-opus-5-5", line: "opus", created_at: "2026-09-21T16:24:00Z", deprecated_at: null },
  { id: "claude-sonnet-5", line: "sonnet", created_at: "2026-06-29T00:00:00Z", deprecated_at: null },
  { id: "claude-opus-4-5-20251101", line: "opus", created_at: "2025-11-24T00:00:00Z", deprecated_at: "2026-11-23T18:30:00Z", retires_at: "2027-01-22T20:00:00Z" },
  { id: "claude-haiku-4-5-20251001", line: "haiku", created_at: "2025-10-15T00:00:00Z", deprecated_at: null },
  { id: "claude-sonnet-4-5-20250929", line: "sonnet", created_at: "2025-09-29T00:00:00Z", deprecated_at: "2026-08-01T00:00:00Z" },
];

describe("pickModel", () => {
  it("keeps a live, non-deprecated model, including an undated alias of a snapshot", () => {
    expect(pickModel("claude-opus-5-5", CATALOG, NOW)).toBe("claude-opus-5-5");
    expect(pickModel("claude-haiku-4-5", CATALOG, NOW)).toBe("claude-haiku-4-5");
  });

  it("replaces a deprecated model with the newest live one in the same line", () => {
    expect(pickModel("claude-opus-4-5-20251101", CATALOG, NOW)).toBe("claude-opus-5-5");
    expect(pickModel("claude-sonnet-4-5", CATALOG, NOW)).toBe("claude-sonnet-5-5");
  });

  it("does not switch before the announced deprecation date", () => {
    expect(pickModel("claude-opus-4-5-20251101", CATALOG, Date.parse("2026-11-01T00:00:00Z"))).toBe("claude-opus-4-5-20251101");
  });

  it("replaces a model missing from the list, guessing its line from the id", () => {
    const withoutSonnet45 = CATALOG.filter((m) => !m.id.startsWith("claude-sonnet-4-5"));
    expect(pickModel("claude-sonnet-4-5", withoutSonnet45, NOW)).toBe("claude-sonnet-5-5");
  });

  it("moves one line up when the model's own line has nothing live left", () => {
    const noHaiku = CATALOG.filter((m) => m.line !== "haiku");
    expect(pickModel("claude-haiku-4-5", noHaiku, NOW)).toBe("claude-sonnet-5-5");
    const onlyOpus = CATALOG.filter((m) => m.line === "opus");
    expect(pickModel("claude-haiku-4-5", onlyOpus, NOW)).toBe("claude-opus-5-5");
  });

  it("treats ids reported unavailable as gone", () => {
    expect(pickModel("claude-sonnet-5-5", CATALOG, NOW, ["claude-sonnet-5-5"])).toBe("claude-sonnet-5");
  });

  it("keeps the configured id when nothing can replace it", () => {
    expect(pickModel("claude-opus-5-5", [], NOW, ["claude-opus-5-5"])).toBe("claude-opus-5-5");
  });
});

describe("liveModel / withLiveModel", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  beforeEach(() => {
    resetModelCatalog();
    vi.stubEnv("ANTHROPIC_MODEL_AUTO_UPGRADE", "on");
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("switches a deprecated model before calling it and reads the list only once", async () => {
    fetchMock.mockResolvedValue(json({ data: CATALOG }));
    await expect(liveModel("claude-sonnet-4-5", "key")).resolves.toBe("claude-sonnet-5-5");
    await expect(liveModel("claude-opus-5-5", "key")).resolves.toBe("claude-opus-5-5");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the configured id unchanged when switched off or when the list cannot be read", async () => {
    vi.stubEnv("ANTHROPIC_MODEL_AUTO_UPGRADE", "off");
    await expect(liveModel("claude-sonnet-4-5", "key")).resolves.toBe("claude-sonnet-4-5");
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv("ANTHROPIC_MODEL_AUTO_UPGRADE", "on");
    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(liveModel("claude-sonnet-4-5", "key")).resolves.toBe("claude-sonnet-4-5");
  });

  it("retries a 404 model-not-found once on the replacement", async () => {
    // The list still shows sonnet-5-5 as live, but the API says it is gone.
    fetchMock.mockResolvedValue(json({ data: CATALOG }));
    const send = vi
      .fn()
      .mockResolvedValueOnce(json({ type: "error", error: { type: "not_found_error", message: "model: claude-sonnet-5-5 was not found" } }, 404))
      .mockResolvedValueOnce(json({ content: [{ type: "text", text: "ok" }] }));

    const { response, model } = await withLiveModel("claude-sonnet-5-5", "key", send);
    expect(response.status).toBe(200);
    expect(model).toBe("claude-sonnet-5");
    expect(send.mock.calls.map(([m]) => m)).toEqual(["claude-sonnet-5-5", "claude-sonnet-5"]);
  });

  it("does not retry other errors", async () => {
    fetchMock.mockResolvedValue(json({ data: CATALOG }));
    const send = vi.fn().mockResolvedValue(json({ error: { message: "overloaded" } }, 529));
    const { response } = await withLiveModel("claude-opus-5-5", "key", send);
    expect(response.status).toBe(529);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
