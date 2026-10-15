/**
 * Newline-delimited JSON streaming for the reviewer discovery search: the server
 * emits a snapshot after each stage, so the editor sees candidates while e-mail,
 * integrity, deceased and conflict checks are still running, and can cancel.
 *
 * The first "done" or "error" event ends the stream. A client that does not ask
 * for NDJSON (an editor's tab still running the page from before streaming) gets
 * the final result as one JSON document instead, so it never tries to parse a
 * stream as a single document ("Unexpected non-whitespace character after JSON").
 */

export interface DiscoveryProgressEvent<R = unknown, S = unknown> {
  event: "progress";
  stage: string;
  label: string;
  reviewers: R[];
  summary: S;
}

export interface DiscoveryDoneEvent<R = unknown, S = unknown> {
  event: "done";
  reviewers: R[];
  summary: S;
  disclaimer: string;
  selectionCriteria: Record<string, string | boolean>;
}

export interface DiscoveryErrorEvent {
  event: "error";
  message: string;
}

export type DiscoveryEvent<R = unknown, S = unknown> =
  | DiscoveryProgressEvent<R, S>
  | DiscoveryDoneEvent<R, S>
  | DiscoveryErrorEvent;

export const NDJSON_CONTENT_TYPE = "application/x-ndjson; charset=utf-8";

export type Emit = (event: Record<string, unknown>) => void;
export type DiscoveryWork = (emit: Emit, signal: AbortSignal) => Promise<void>;

const GENERIC_FAILURE = "Failed to discover reviewers";

/** Where the search is, for the note shown when the time budget cuts it short. */
export type DiscoveryStage = "suggest" | "verify" | "fallback" | "ranking" | "emails" | "screening" | "coi";

const STAGE_DOING: Record<DiscoveryStage, string> = {
  suggest: "asking Claude for suggestions",
  verify: "verifying Claude's suggestions",
  fallback: "searching OpenAlex and PubMed",
  ranking: "scoring relevance",
  emails: "looking up e-mail addresses",
  screening: "screening integrity records and obituaries",
  coi: "checking conflicts of interest",
};

const LATER_CHECKS: Array<[DiscoveryStage, string]> = [
  ["ranking", "relevance scoring"],
  ["emails", "e-mail lookup"],
  ["screening", "integrity and obituary screening"],
  ["coi", "conflict-of-interest checks"],
];

/**
 * Milliseconds the search may run before it answers with what it has. The route's
 * maxDuration is 300 s; past it the platform kills the function mid-stream.
 */
export function discoveryTimeBudgetMs(): number {
  const n = parseInt((process.env.DISCOVER_TIME_BUDGET_MS || "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 270_000;
}

/** Plain-language note for results returned early because the time budget ran out. */
export function timeLimitNote(stage: DiscoveryStage): string {
  const from = LATER_CHECKS.findIndex(([s]) => s === stage);
  const unfinished = (from >= 0 ? LATER_CHECKS.slice(from) : LATER_CHECKS).map(([, name]) => name);
  const list =
    unfinished.length > 1 ? `${unfinished.slice(0, -1).join(", ")} and ${unfinished[unfinished.length - 1]}` : unfinished[0];
  return `The search reached its time limit while ${STAGE_DOING[stage]}, so ${list} did not finish. These are the reviewers found by then.`;
}

function isTerminal(event: Record<string, unknown>): boolean {
  return event.event === "done" || event.event === "error";
}

/** True when the request asks for the NDJSON stream (the current reviewer page does). */
export function wantsNdjson(request: Request): boolean {
  return (request.headers.get("accept") || "").toLowerCase().includes("application/x-ndjson");
}

/**
 * Runs `work` while streaming the events it emits as NDJSON. `signal` aborts when
 * the client disconnects or cancels; `work` is expected to check it between stages.
 */
export function ndjsonResponse(work: DiscoveryWork, signal: AbortSignal): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed by the client */
        }
      };
      const emit: Emit = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          closed = true;
          return;
        }
        if (isTerminal(event)) close();
      };
      work(emit, signal)
        .catch((err) => {
          console.error("[Discover] Stream failed:", err);
          emit({ event: "error", message: GENERIC_FAILURE });
        })
        .finally(close);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": NDJSON_CONTENT_TYPE,
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

/**
 * Runs `work` to completion and answers with its final result as one JSON
 * document: the "done" event without its `event` field, or `{ error }` with 500.
 */
export async function jsonResultResponse(work: DiscoveryWork, signal: AbortSignal): Promise<Response> {
  // Answer at the first final event: after an early (time budget) answer the work may still be running
  const result = await new Promise<Record<string, unknown> | null>((resolve) => {
    const emit: Emit = (event) => {
      if (isTerminal(event)) resolve(event);
    };
    work(emit, signal)
      .catch((err) => console.error("[Discover] Search failed:", err))
      .finally(() => resolve(null));
  });
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-cache" };
  if (result?.event === "done") {
    const body = { ...result };
    delete body.event;
    return new Response(JSON.stringify(body), { status: 200, headers });
  }
  const message = typeof result?.message === "string" ? result.message : GENERIC_FAILURE;
  return new Response(JSON.stringify({ error: message }), { status: 500, headers });
}

/** The search stream stopped or turned unreadable before the final result arrived. */
export class StreamInterruptedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StreamInterruptedError";
  }
}

/** Plain-language explanation for a reply that is not the JSON the page expected. */
export function describeUnreadableReply(text: string, status?: number): string {
  if (/FUNCTION_INVOCATION_TIMEOUT|GATEWAY_TIMEOUT|timed? ?out/i.test(text) || status === 504) {
    return "The search took longer than the server allows (5 minutes) and was stopped.";
  }
  if (/FUNCTION_PAYLOAD_TOO_LARGE|too large/i.test(text) || status === 413) {
    return "The request was too large for the server.";
  }
  return status && status >= 400
    ? `The server could not complete the search (error ${status}).`
    : "The server's reply was cut off or unreadable.";
}

/** Splits buffered text into complete lines and the unfinished remainder. */
export function splitNdjson(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split("\n");
  const rest = parts.pop() ?? "";
  return { lines: parts.map((l) => l.trim()).filter(Boolean), rest };
}

const UNREADABLE = Symbol("unreadable");

function parseLine<T>(line: string): T | typeof UNREADABLE {
  try {
    return JSON.parse(line) as T;
  } catch {
    return UNREADABLE;
  }
}

/**
 * Yields each JSON object from an NDJSON response body as it arrives. A line
 * that is not JSON (a platform error appended to the stream, a reply cut off
 * mid-line) or a dropped connection throws `StreamInterruptedError` with a
 * readable message instead of the parser's.
 */
export async function* readNdjson<T = unknown>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  /** Explain from everything after the bad line: a platform error spans several lines. */
  const unreadable = async (text: string): Promise<never> => {
    let tail = text;
    try {
      while (tail.length < 4096) {
        const { value, done } = await reader.read();
        if (done) break;
        tail += decoder.decode(value, { stream: true });
      }
    } catch {
      /* describe what arrived */
    }
    throw new StreamInterruptedError(describeUnreadableReply(tail));
  };
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") throw err;
        throw new StreamInterruptedError("The connection to the server was lost before the search finished.");
      }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const { lines, rest } = splitNdjson(buffer);
      buffer = rest;
      for (let i = 0; i < lines.length; i++) {
        const event = parseLine<T>(lines[i]);
        if (event === UNREADABLE) await unreadable([...lines.slice(i), rest].join("\n"));
        else yield event;
      }
    }
    buffer += decoder.decode();
    const { lines } = splitNdjson(buffer + "\n");
    for (let i = 0; i < lines.length; i++) {
      const event = parseLine<T>(lines[i]);
      if (event === UNREADABLE) await unreadable(lines.slice(i).join("\n"));
      else yield event;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Reads a JSON reply from a reviewer-search endpoint. A non-JSON body (a
 * platform timeout page, a cut-off reply) becomes a readable error instead of
 * the browser's JSON parser message.
 */
export async function readReviewerJson<T>(response: Response, fallbackMessage: string): Promise<T> {
  const text = await response.text().catch(() => "");
  let data: (T & { error?: unknown }) | null = null;
  try {
    data = JSON.parse(text) as T & { error?: unknown };
  } catch {
    throw new Error(describeUnreadableReply(text, response.status));
  }
  if (!response.ok) {
    throw new Error(typeof data?.error === "string" && data.error ? data.error : fallbackMessage);
  }
  return data as T;
}
