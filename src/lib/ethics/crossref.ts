/**
 * Looks each reference up in Crossref: by DOI when it has one, otherwise by its
 * full text. Says whether a matching record exists, whether the DOI belongs to
 * another paper, and whether the record is marked retracted.
 */
import { titleMatch, type RegistryMatch } from "./reference-list";

const CROSSREF = "https://api.crossref.org/works";
const HEADERS = { "User-Agent": "PubliMentor/1.0 (mailto:support@publimentor.com)" };
const TIMEOUT_MS = 12_000;
const CONCURRENCY = 4;
/** Share of the record's title words that must occur in the reference. */
const MATCH = 0.6;
const DOI_MISMATCH = 0.35;

export interface ReferenceQuery {
  n: number;
  raw: string;
  doi?: string;
}

interface CrossrefWork {
  DOI?: string;
  title?: string[];
  type?: string;
  "container-title"?: string[];
  issued?: { "date-parts"?: number[][] };
  "update-to"?: Array<{ type?: string }>;
  "updated-by"?: Array<{ type?: string }>;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

function isRetracted(work: CrossrefWork): boolean {
  const title = work.title?.[0] ?? "";
  return (
    (work["updated-by"] ?? []).some((u) => /retract|withdraw/i.test(u.type ?? "")) ||
    work.type === "retracted-article" ||
    /^\s*(retracted( article)?\s*:|retraction( notice)?( to)?\s*:|withdrawn\s*:)/i.test(title)
  );
}

function describe(work: CrossrefWork, raw: string): RegistryMatch {
  const title = work.title?.[0];
  const score = titleMatch(title, raw);
  return {
    found: score >= MATCH,
    score: Math.round(score * 100) / 100,
    doi: work.DOI,
    title,
    journal: work["container-title"]?.[0],
    year: work.issued?.["date-parts"]?.[0]?.[0],
    retracted: isRetracted(work),
  };
}

async function getJson(url: string, fetcher: Fetcher): Promise<{ status: number; message?: unknown }> {
  const response = await fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) return { status: response.status };
  const data = (await response.json()) as { message?: unknown };
  return { status: response.status, message: data.message };
}

async function searchByText(raw: string, fetcher: Fetcher): Promise<RegistryMatch> {
  const query = encodeURIComponent(raw.slice(0, 400));
  const { status, message } = await getJson(`${CROSSREF}?query.bibliographic=${query}&rows=3`, fetcher);
  if (status !== 200) return { found: false, error: `Crossref answered ${status}` };
  const items = ((message as { items?: CrossrefWork[] } | undefined)?.items ?? []).map((w) => describe(w, raw));
  const best = items.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  if (!best || !best.found) return { found: false };
  return best;
}

/** True unless the DOI system itself says the DOI was never registered (with any agency). */
async function doiResolves(doi: string, fetcher: Fetcher): Promise<boolean> {
  try {
    const response = await fetcher(`https://doi.org/api/handles/${encodeURIComponent(doi)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status !== 404) return true;
    const data = (await response.json().catch(() => null)) as { responseCode?: number } | null;
    return data?.responseCode !== 100;
  } catch {
    return true;
  }
}

export async function lookupReference(ref: ReferenceQuery, fetcher: Fetcher = fetch): Promise<RegistryMatch> {
  try {
    if (ref.doi) {
      const { status, message } = await getJson(`${CROSSREF}/${encodeURIComponent(ref.doi)}`, fetcher);
      if (status === 200 && message) {
        const match = describe(message as CrossrefWork, ref.raw);
        if (match.found) return match;
        if ((match.score ?? 0) < DOI_MISMATCH && match.title) return { ...match, found: false, doiMismatch: true };
        // Abbreviated or translated titles land here: the DOI exists and is plausibly this paper.
        return { ...match, found: true };
      }
      if (status !== 404) return { found: false, error: `Crossref answered ${status}` };
      // Not every DOI is registered with Crossref (DataCite, mEDRA), so look for the paper itself.
      const byText = await searchByText(ref.raw, fetcher);
      if (byText.found || byText.error) return byText;
      return { ...byText, doiUnknown: !(await doiResolves(ref.doi, fetcher)) };
    }
    return await searchByText(ref.raw, fetcher);
  } catch (error) {
    return { found: false, error: error instanceof Error && error.name === "TimeoutError" ? "Crossref timed out" : "Crossref could not be reached" };
  }
}

export async function lookupReferences(
  refs: ReferenceQuery[],
  fetcher: Fetcher = fetch,
): Promise<Array<{ n: number; registry: RegistryMatch }>> {
  const out: Array<{ n: number; registry: RegistryMatch }> = new Array(refs.length);
  let next = 0;
  const worker = async () => {
    while (next < refs.length) {
      const i = next++;
      out[i] = { n: refs[i].n, registry: await lookupReference(refs[i], fetcher) };
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, refs.length) }, worker));
  return out;
}
