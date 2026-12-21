/** Calls from the browser engine to the Ethics routes. */
import type { AssistRequest, AssistResult } from "@/lib/ethics/assist-tasks";
import type { RegistryMatch } from "@/lib/ethics/reference-list";

export class EthicsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "EthicsApiError";
  }
}

export async function ethicsFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
  });
  const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
  const body = isJson ? await response.json().catch(() => null) : null;
  if (!response.ok) {
    const fallback = response.status === 413 ? "The request was too large." : `The server answered ${response.status}.`;
    throw new EthicsApiError(body?.error ?? fallback, response.status, body?.code);
  }
  return body as T;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type AssistBody = DistributiveOmit<AssistRequest, "reportId">;

export function assist<T extends AssistResult["task"]>(
  reportId: string,
  body: Extract<AssistBody, { task: T }>,
): Promise<Extract<AssistResult, { task: T }>> {
  return ethicsFetch("/api/ethics/assist", { method: "POST", body: JSON.stringify({ ...body, reportId }) });
}

export function lookupReferences(
  reportId: string,
  references: Array<{ n: number; raw: string; doi?: string }>,
): Promise<{ results: Array<{ n: number; registry: RegistryMatch }> }> {
  return ethicsFetch("/api/ethics/references", { method: "POST", body: JSON.stringify({ reportId, references }) });
}
