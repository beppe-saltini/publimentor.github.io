import { z } from "zod";

/**
 * Turns a Zod schema into the `output_config.format` value for Claude's structured
 * outputs. The API guarantees the response matches the schema, so JSON parsing can
 * no longer fail; constraints the API does not accept (lengths, numeric bounds,
 * item counts, patterns) are stripped here and stay enforced client-side by Zod.
 */

const UNSUPPORTED_KEYS = new Set([
  "minLength", "maxLength", "pattern",
  "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
  "minItems", "maxItems", "uniqueItems", "minContains", "maxContains",
  "minProperties", "maxProperties", "propertyNames",
]);
const SUPPORTED_FORMATS = new Set(["date-time", "time", "date", "duration", "email", "hostname", "uri", "ipv4", "ipv6", "uuid"]);

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (UNSUPPORTED_KEYS.has(key) || key === "$schema") continue;
    if (key === "format" && typeof value === "string" && !SUPPORTED_FORMATS.has(value)) continue;
    out[key] = key === "enum" || key === "required" ? value : clean(value);
  }
  if (out.type === "object" && out.properties) out.additionalProperties = false;
  return out;
}

export function toClaudeJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return clean(z.toJSONSchema(schema)) as Record<string, unknown>;
}

export function claudeJsonFormat(schema: z.ZodType): { type: "json_schema"; schema: Record<string, unknown> } {
  return { type: "json_schema", schema: toClaudeJsonSchema(schema) };
}

/** Claude's reply held no readable JSON; the message is safe to show to editors. */
export class ClaudeJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaudeJsonError";
  }
}

/** End index (exclusive) of the balanced JSON object or array starting at `start`, or -1. */
function balancedEnd(text: string, start: number): number {
  const stack: string[] = [];
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") {
      if (stack.pop() !== ch) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * The first complete JSON object or array in a Claude reply. Code fences, prose
 * before it and anything after it (a second object, a closing remark, citations
 * from web search) are ignored, so the parser never fails with "Unexpected
 * non-whitespace character after JSON". Throws `ClaudeJsonError` when there is none.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* look for the first complete value below */
  }
  // Objects first: a citation such as "[1]" in prose before the answer is valid JSON too
  for (const opener of ["{", "["]) {
    for (let i = trimmed.indexOf(opener); i >= 0; i = trimmed.indexOf(opener, i + 1)) {
      const end = balancedEnd(trimmed, i);
      if (end < 0) continue;
      try {
        return JSON.parse(trimmed.slice(i, end));
      } catch {
        /* balanced but not JSON (e.g. "{name}" in prose); keep looking */
      }
    }
  }
  throw new ClaudeJsonError(
    trimmed.length > 0 ? "Claude's reply was incomplete or not in the expected format" : "Claude's reply was empty"
  );
}
