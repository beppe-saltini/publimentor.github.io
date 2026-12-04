/**
 * Central Anthropic model configuration.
 *
 * Model IDs were previously hardcoded across the codebase; when Anthropic
 * retired claude-sonnet-4-20250514, every manuscript upload failed with
 * "Claude API error: 404" (July 2026). Three defences against a repeat:
 *
 * 1. All model IDs live here and can be overridden via env vars in the
 *    Vercel dashboard — no redeploy needed.
 * 2. Defaults use undated aliases, which track the latest snapshot and
 *    survive snapshot retirements.
 * 3. Every call goes through withLiveModel() (model-resolver.ts), which swaps a
 *    model for its live replacement as soon as Anthropic marks it deprecated, and
 *    retries a 404 "model not found" once on the replacement.
 *
 * A scheduled GitHub Action (anthropic-model-check.yml on the main branch)
 * additionally verifies these models daily and fails loudly if one is gone.
 */

function cleanEnv(value: string | undefined): string {
  // Vercel env vars occasionally carry a trailing literal "\n"
  return (value || "").replace(/(\\n|\s)+$/g, "").trim();
}

/**
 * Primary model: reviewer suggestions and ranking, invitations, journal suggestions,
 * metadata extraction. Claude Opus 5.5 always reasons before answering, so responses
 * start with a thinking block — read text with responseText(), never content[0].
 * ANTHROPIC_SONNET_MODEL is still honoured as an override for older Vercel settings.
 */
export const ANTHROPIC_PRIMARY_MODEL =
  cleanEnv(process.env.ANTHROPIC_PRIMARY_MODEL) || cleanEnv(process.env.ANTHROPIC_SONNET_MODEL) || "claude-opus-5-5";

/**
 * Calls about real, named researchers: suggesting reviewers, scoring their relevance
 * from their publication records, drafting an invitation to one. Claude Opus 5.5
 * refused these in production on 2026-10-07 (stop_reason "refusal"), so they ran on
 * Sonnet 4.5 until its retirement on 2026-11-30 and then briefly on Sonnet 5.5. Opus
 * answered the suggestion prompt normally when re-tested on 2026-12-04 and is the
 * default again; any refusal is retried once on ANTHROPIC_SUGGEST_FALLBACK_MODEL
 * (see postToSuggestModel in llm.ts), so a refusal can no longer empty a search.
 */
export const ANTHROPIC_SUGGEST_MODEL =
  cleanEnv(process.env.ANTHROPIC_SUGGEST_MODEL) || "claude-opus-5-5";

/** Answers the researcher calls when ANTHROPIC_SUGGEST_MODEL refuses them. */
export const ANTHROPIC_SUGGEST_FALLBACK_MODEL =
  cleanEnv(process.env.ANTHROPIC_SUGGEST_FALLBACK_MODEL) || "claude-sonnet-5-5";

/** Fast/cheap model: reference parsing, keyword suggestions. */
export const ANTHROPIC_HAIKU_MODEL =
  cleanEnv(process.env.ANTHROPIC_HAIKU_MODEL) || "claude-haiku-4-5";

/** Concatenated text of a Messages API response, skipping thinking and other non-text blocks. */
export function responseText(data: unknown): string {
  const blocks = (data as { content?: Array<{ type?: string; text?: string }> })?.content;
  if (!Array.isArray(blocks)) return "";
  return blocks
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("")
    .trim();
}

/** True when a response indicates the requested model no longer exists. */
export function isModelNotFoundResponse(status: number, body: string): boolean {
  return status === 404 && /model/i.test(body);
}

/** True when the API ended the response with a refusal (no usable text follows). */
export function isRefusal(data: unknown): boolean {
  return (data as { stop_reason?: string } | null)?.stop_reason === "refusal";
}
