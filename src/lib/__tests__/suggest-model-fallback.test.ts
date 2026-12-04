import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Calls about real, named researchers go to ANTHROPIC_SUGGEST_MODEL (Opus by default);
// a refusal must be retried once on the fallback model instead of emptying the result.

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const refusal = { stop_reason: "refusal", content: [] };
const answer = (text: string) => ({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text }] });

describe("postToSuggestModel fallback", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("ANTHROPIC_SUGGEST_MODEL", "");
    vi.stubEnv("ANTHROPIC_SUGGEST_FALLBACK_MODEL", "");
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const modelsSent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string).model);

  it("uses Opus 5.5 and does not call the fallback when Opus answers", async () => {
    fetchMock.mockResolvedValueOnce(reply(answer("Dear Dr Smith, ...")));
    const { generateReviewerInvitation } = await import("@/lib/llm");

    await expect(generateReviewerInvitation("Jane Smith", "CRISPR screens", "iScience", ["CRISPR"])).resolves.toBe("Dear Dr Smith, ...");
    expect(modelsSent()).toEqual(["claude-opus-5-5"]);
  });

  it("retries a refusal once on Sonnet 5.5 and returns its answer", async () => {
    fetchMock.mockResolvedValueOnce(reply(refusal)).mockResolvedValueOnce(reply(answer("Dear Dr Smith, ...")));
    const { generateReviewerInvitation } = await import("@/lib/llm");

    await expect(generateReviewerInvitation("Jane Smith", "CRISPR screens", "iScience", ["CRISPR"])).resolves.toBe("Dear Dr Smith, ...");
    expect(modelsSent()).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
  });

  it("returns no result when the fallback refuses too", async () => {
    fetchMock.mockResolvedValueOnce(reply(refusal)).mockResolvedValueOnce(reply(refusal));
    const { generateReviewerInvitation } = await import("@/lib/llm");

    await expect(generateReviewerInvitation("Jane Smith", "CRISPR screens", "iScience", ["CRISPR"])).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
