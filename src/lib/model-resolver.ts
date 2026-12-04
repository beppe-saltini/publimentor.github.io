/**
 * Automatic Claude model upgrades.
 *
 * Every Claude call asks liveModel()/withLiveModel() which model to use instead of
 * sending the configured id blindly. The Anthropic models list carries each model's
 * line (haiku / sonnet / opus / …) and its announced deprecated_at / retires_at dates,
 * so a model is replaced as soon as its deprecation is announced, weeks before it is
 * retired (Sonnet 4.5's retirement on 2026-11-30 broke reviewer search for days).
 *
 * Replacement order: the newest non-deprecated model in the same line; if that line
 * has none left, the newest one in the next line up (haiku → sonnet → opus). A model
 * that is not deprecated is never changed, so a deliberate choice stays in place.
 * If a call still answers 404 "model not found", the list is re-read and the request
 * is retried once on the replacement.
 *
 * ANTHROPIC_MODEL_AUTO_UPGRADE=off turns all of this off (the configured ids are sent
 * as they are). The daily "Anthropic model check" workflow still reports upcoming
 * retirements so the defaults in anthropic-models.ts can be updated by hand.
 */
import { isModelNotFoundResponse } from "@/lib/anthropic-models";
import { logger } from "@/lib/logger";

const MODELS_URL = "https://api.anthropic.com/v1/models?limit=1000";
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const TIERS = ["haiku", "sonnet", "opus"];

export interface CatalogModel {
  id: string;
  line?: string | null;
  created_at?: string | null;
  deprecated_at?: string | null;
  retires_at?: string | null;
}

let catalog: { at: number; models: CatalogModel[] } | null = null;
const reported = new Set<string>();

export function autoUpgradeEnabled(): boolean {
  return (process.env.ANTHROPIC_MODEL_AUTO_UPGRADE || "on").trim().toLowerCase() !== "off";
}

/** For tests: forget the cached models list and the switches already logged. */
export function resetModelCatalog(): void {
  catalog = null;
  reported.clear();
}

async function loadCatalog(apiKey: string, force = false): Promise<CatalogModel[] | null> {
  if (!force && catalog && Date.now() - catalog.at < CATALOG_TTL_MS) return catalog.models;
  try {
    const res = await fetch(MODELS_URL, {
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return catalog?.models ?? null;
    const data = (await res.json()) as { data?: CatalogModel[] };
    const models = Array.isArray(data?.data) ? data.data.filter((m) => m && typeof m.id === "string") : [];
    if (!models.length) return catalog?.models ?? null;
    catalog = { at: Date.now(), models };
    return models;
  } catch {
    return catalog?.models ?? null;
  }
}

function lineOf(model: CatalogModel | undefined, id: string): string {
  return (model?.line || id.split("-")[1] || "").toLowerCase();
}

function isDeprecated(model: CatalogModel, now: number): boolean {
  return !!model.deprecated_at && Date.parse(model.deprecated_at) <= now;
}

/** The catalog entry for a configured id: exact, or the dated snapshot of an undated alias. */
function findEntry(id: string, models: CatalogModel[]): CatalogModel | undefined {
  return models.find((m) => m.id === id) ?? models.find((m) => m.id.startsWith(`${id}-`));
}

/**
 * The model to send instead of `configured`, given the models list. Returns
 * `configured` unchanged when it is live and not deprecated, or when nothing better exists.
 */
export function pickModel(configured: string, models: CatalogModel[], now = Date.now(), unavailable: string[] = []): string {
  const gone = new Set(unavailable);
  const entry = findEntry(configured, models);
  if (entry && !gone.has(configured) && !gone.has(entry.id) && !isDeprecated(entry, now)) return configured;

  const line = lineOf(entry, configured);
  const start = TIERS.indexOf(line);
  const lines = start >= 0 ? TIERS.slice(start) : [line];
  for (const l of lines) {
    const best = models
      .filter((m) => lineOf(m, m.id) === l && !isDeprecated(m, now) && !gone.has(m.id))
      .sort((a, b) => Date.parse(b.created_at || "0") - Date.parse(a.created_at || "0"))[0];
    if (best) return best.id;
  }
  return configured;
}

function report(from: string, to: string, why: string): void {
  const key = `${from}>${to}`;
  if (reported.has(key)) return;
  reported.add(key);
  logger.warn(`[Models] ${from} ${why}; using ${to} instead`);
}

/** The model to call for `configured` right now (see the module comment). */
export async function liveModel(configured: string, apiKey: string | undefined): Promise<string> {
  if (!autoUpgradeEnabled() || !apiKey || !configured) return configured;
  const models = await loadCatalog(apiKey);
  if (!models) return configured;
  const picked = pickModel(configured, models);
  if (picked !== configured) report(configured, picked, findEntry(configured, models) ? "is deprecated" : "is not offered");
  return picked;
}

/**
 * Send a Messages request through `send(model)` with the live model for `configured`.
 * A 404 "model not found" re-reads the models list and retries once on its replacement.
 */
export async function withLiveModel(
  configured: string,
  apiKey: string | undefined,
  send: (model: string) => Promise<Response>
): Promise<{ response: Response; model: string }> {
  let model = await liveModel(configured, apiKey);
  let response = await send(model);
  if (!autoUpgradeEnabled() || !apiKey || response.status !== 404 || typeof response.clone !== "function") {
    return { response, model };
  }
  const body = await response.clone().text().catch(() => "");
  if (!isModelNotFoundResponse(response.status, body)) return { response, model };
  const models = await loadCatalog(apiKey, true);
  const replacement = models ? pickModel(model, models, Date.now(), [model]) : model;
  if (replacement !== model) {
    report(model, replacement, "was not found");
    model = replacement;
    response = await send(model);
  }
  return { response, model };
}
