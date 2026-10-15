import { describe, it, expect, afterEach, vi } from "vitest";
import {
  describeUnreadableReply,
  discoveryTimeBudgetMs,
  jsonResultResponse,
  ndjsonResponse,
  readNdjson,
  readReviewerJson,
  splitNdjson,
  StreamInterruptedError,
  timeLimitNote,
  wantsNdjson,
  type DiscoveryEvent,
} from "../discovery-stream";

function bodyOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

async function collect(body: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const e of readNdjson(body)) out.push(e);
  return out;
}

describe("discovery-stream", () => {
  it("splits complete lines from a partial buffer", () => {
    expect(splitNdjson('{"a":1}\n{"b":2}\n{"c"')).toEqual({ lines: ['{"a":1}', '{"b":2}'], rest: '{"c"' });
    expect(splitNdjson("")).toEqual({ lines: [], rest: "" });
  });

  it("streams events in order and closes when the work finishes", async () => {
    const res = ndjsonResponse(async (emit) => {
      emit({ event: "progress", stage: "candidates", label: "Found", reviewers: [{ id: "1" }], summary: {} });
      await new Promise((r) => setTimeout(r, 5));
      emit({ event: "done", reviewers: [{ id: "1" }], summary: {}, disclaimer: "", selectionCriteria: {} });
    }, new AbortController().signal);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const events: DiscoveryEvent[] = [];
    for await (const e of readNdjson<DiscoveryEvent>(res.body!)) events.push(e);
    expect(events.map((e) => e.event)).toEqual(["progress", "done"]);
  });

  it("turns a thrown error into an error event instead of a broken stream", async () => {
    const res = ndjsonResponse(async () => {
      throw new Error("boom");
    }, new AbortController().signal);
    const events: DiscoveryEvent[] = [];
    for await (const e of readNdjson<DiscoveryEvent>(res.body!)) events.push(e);
    expect(events).toEqual([{ event: "error", message: "Failed to discover reviewers" }]);
  });

  it("ends the stream at the first done event even if the work keeps emitting", async () => {
    const res = ndjsonResponse(async (emit) => {
      emit({ event: "done", reviewers: [], summary: {}, disclaimer: "", selectionCriteria: {} });
      await new Promise((r) => setTimeout(r, 5));
      emit({ event: "progress", stage: "late", label: "", reviewers: [], summary: {} });
    }, new AbortController().signal);
    const events = (await collect(res.body!)) as DiscoveryEvent[];
    expect(events.map((e) => e.event)).toEqual(["done"]);
  });

  it("answers clients that did not ask for NDJSON with one JSON document", async () => {
    const ok = await jsonResultResponse(async (emit) => {
      emit({ event: "progress", stage: "candidates", label: "", reviewers: [{ id: "1" }], summary: {} });
      emit({ event: "done", reviewers: [{ id: "1" }], summary: { totalFound: 1 }, disclaimer: "d", selectionCriteria: {} });
    }, new AbortController().signal);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ reviewers: [{ id: "1" }], summary: { totalFound: 1 }, disclaimer: "d", selectionCriteria: {} });

    const failed = await jsonResultResponse(async (emit) => {
      emit({ event: "error", message: "No luck" });
    }, new AbortController().signal);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "No luck" });

    const accept = (value: string) => new Request("http://x/api", { headers: { Accept: value } });
    expect(wantsNdjson(accept("application/x-ndjson"))).toBe(true);
    expect(wantsNdjson(accept("*/*"))).toBe(false);
  });

  it("turns a platform error appended to the stream into a readable interruption", async () => {
    const progress = JSON.stringify({ event: "progress", stage: "candidates", label: "", reviewers: [], summary: {} });
    const body = bodyOf(progress + "\n", "An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT\n");
    const seen: unknown[] = [];
    await expect(async () => {
      for await (const e of readNdjson(body)) seen.push(e);
    }).rejects.toThrow(new StreamInterruptedError("The search took longer than the server allows (5 minutes) and was stopped."));
    expect(seen).toHaveLength(1);
  });

  it("reports a reply cut off mid-line or a dropped connection without the parser's message", async () => {
    await expect(collect(bodyOf('{"event":"progress","reviewers":[{"name":"A'))).rejects.toThrow(
      "The server's reply was cut off or unreadable."
    );
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new TypeError("network error"));
      },
    });
    await expect(collect(broken)).rejects.toBeInstanceOf(StreamInterruptedError);
  });

  it("reads reviewer JSON replies with readable errors", async () => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    await expect(readReviewerJson(json({ reviewers: [] }), "Failed")).resolves.toEqual({ reviewers: [] });
    await expect(readReviewerJson(json({ error: "Too many requests." }, 429), "Failed")).rejects.toThrow("Too many requests.");
    const timeout = new Response("An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT", { status: 504 });
    await expect(readReviewerJson(timeout, "Failed")).rejects.toThrow("longer than the server allows");
    // The editor's report: a stream read as one JSON document
    const ndjson = new Response('{"event":"progress"}\n{"event":"done"}\n', { status: 200 });
    await expect(readReviewerJson(ndjson, "Failed")).rejects.toThrow("The server's reply was cut off or unreadable.");
    expect(describeUnreadableReply("<html>", 502)).toBe("The server could not complete the search (error 502).");
  });

  describe("time budget", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("defaults below the 300 s function limit and can be configured", () => {
      expect(discoveryTimeBudgetMs()).toBe(270_000);
      vi.stubEnv("DISCOVER_TIME_BUDGET_MS", "120000\n");
      expect(discoveryTimeBudgetMs()).toBe(120_000);
      vi.stubEnv("DISCOVER_TIME_BUDGET_MS", "soon");
      expect(discoveryTimeBudgetMs()).toBe(270_000);
    });

    it("names the step that was running and the checks that did not finish", () => {
      expect(timeLimitNote("emails")).toBe(
        "The search reached its time limit while looking up e-mail addresses, so e-mail lookup, integrity and obituary screening and conflict-of-interest checks did not finish. These are the reviewers found by then."
      );
      expect(timeLimitNote("coi")).toContain("so conflict-of-interest checks did not finish");
      expect(timeLimitNote("verify")).toContain("while verifying Claude's suggestions, so relevance scoring, e-mail lookup");
    });
  });
});
