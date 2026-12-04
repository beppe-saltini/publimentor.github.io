/**
 * One entry per person in a reviewer list.
 *
 * Discovery finds the same researcher through several routes (Claude's suggestion
 * verified on PubMed, a PubMed author record, OpenAlex), so the same person can
 * arrive under "Sadiya S Khan" and "Sadiya S. Khan" with two affiliations and the
 * same e-mail. Two entries are the same person when their e-mails match or their
 * names match once punctuation, accents and case are ignored. The merged entry keeps
 * the richer record and lists every distinct affiliation, joined by AFFILIATION_SEPARATOR
 * (the database stores a single affiliation string).
 *
 * Also: hideWeakMatches() drops candidates Claude rated a weak topical match, unless
 * nothing better was found.
 *
 * Pure functions with no server imports: used by the discover route, the reviewers
 * API and the reviewer search page.
 */

export const AFFILIATION_SEPARATOR = " | ";

export interface ConsolidatableReviewer {
  id: string;
  name: string;
  email?: string | null;
  affiliation?: string | null;
  hIndex?: number | null;
  citationCount?: number | null;
  publicationCount?: number | null;
  firstAuthorCount?: number | null;
  lastAuthorCount?: number | null;
  correspondingCount?: number | null;
  seniorAuthorCount?: number | null;
  sources?: string[] | null;
  recentArticles?: Array<{ title?: string; pmid?: string }> | null;
  verificationUrls?: object | null;
  llmAnalysis?: { relevanceScore?: number; topicalMatch?: string } | null;
  coiSummary?: { hasConflict?: boolean } | null;
  reputationSummary?: { hasConcerns?: boolean; deceased?: { possiblyDeceased?: boolean } } | null;
  isNewThisRun?: boolean;
}

/** Name compared without accents, punctuation, hyphens or case: "Sadiya S. Khan" = "sadiya s khan". */
export function reviewerIdentityKey(name: string): string {
  return (name || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[.,'’\-‐–]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function emailKey(email: string | null | undefined): string {
  return (email || "").trim().toLowerCase();
}

export function isSamePerson(a: { name: string; email?: string | null }, b: { name: string; email?: string | null }): boolean {
  const ea = emailKey(a.email);
  if (ea && ea === emailKey(b.email)) return true;
  const ka = reviewerIdentityKey(a.name);
  return !!ka && ka === reviewerIdentityKey(b.name);
}

/** An affiliation without the "Electronic address: …" tail PubMed appends. */
export function cleanAffiliation(affiliation: string): string {
  return affiliation
    .replace(/\s*Electronic address:\s*\S+@\S+?\.?$/i, "")
    .replace(/\s*\S+@\S+\.\w+\.?$/i, "")
    .replace(/[\s.;,]+$/, "")
    .trim();
}

function affiliationKey(affiliation: string): string {
  return reviewerIdentityKey(affiliation).replace(/[^a-z0-9 ]/g, "");
}

/** Every distinct affiliation of both values, first value's order first. */
export function mergeAffiliations(...values: Array<string | null | undefined>): string {
  const kept: string[] = [];
  for (const value of values) {
    for (const part of (value || "").split(AFFILIATION_SEPARATOR)) {
      const clean = cleanAffiliation(part);
      if (!clean || /^unknown$/i.test(clean)) continue;
      const key = affiliationKey(clean);
      // drop exact repeats, and a shorter string fully contained in a longer one
      const dup = kept.findIndex((k) => {
        const kk = affiliationKey(k);
        return kk === key || kk.includes(key) || key.includes(kk);
      });
      if (dup === -1) kept.push(clean);
      else if (clean.length > kept[dup].length) kept[dup] = clean;
    }
  }
  return kept.join(AFFILIATION_SEPARATOR);
}

function isTemporaryId(id: string): boolean {
  return /^(pubmed|openalex|semanticscholar|llm|fallback)_/i.test(id);
}

/** Higher = richer record; the richer one wins the merge. */
function richness(r: ConsolidatableReviewer): number {
  return (r.llmAnalysis?.relevanceScore ?? -1) * 1000 + (r.publicationCount || 0);
}

function maxOf(a?: number | null, b?: number | null): number | null {
  if (typeof a !== "number") return typeof b === "number" ? b : null;
  if (typeof b !== "number") return a;
  return Math.max(a, b);
}

/** Merge two records of the same person. */
export function mergePersonRecords<T extends ConsolidatableReviewer>(a: T, b: T): T {
  const [primary, secondary] = richness(b) > richness(a) ? [b, a] : [a, b];
  const articles = [...(primary.recentArticles || [])];
  const seen = new Set(articles.map((x) => (x.pmid || x.title || "").toLowerCase()));
  for (const art of secondary.recentArticles || []) {
    const k = (art.pmid || art.title || "").toLowerCase();
    if (k && !seen.has(k)) {
      seen.add(k);
      articles.push(art);
    }
  }
  const counts = {
    hIndex: maxOf(primary.hIndex, secondary.hIndex),
    citationCount: maxOf(primary.citationCount, secondary.citationCount),
    publicationCount: maxOf(primary.publicationCount, secondary.publicationCount) ?? 0,
    firstAuthorCount: maxOf(primary.firstAuthorCount, secondary.firstAuthorCount) ?? 0,
    lastAuthorCount: maxOf(primary.lastAuthorCount, secondary.lastAuthorCount) ?? 0,
    correspondingCount: maxOf(primary.correspondingCount, secondary.correspondingCount) ?? 0,
    seniorAuthorCount: maxOf(primary.seniorAuthorCount, secondary.seniorAuthorCount) ?? 0,
  };
  return {
    ...secondary,
    ...primary,
    ...counts,
    id: isTemporaryId(primary.id) && !isTemporaryId(secondary.id) ? secondary.id : primary.id,
    email: primary.email || secondary.email || null,
    affiliation: mergeAffiliations(primary.affiliation, secondary.affiliation),
    sources: Array.from(new Set([...(primary.sources || []), ...(secondary.sources || [])])),
    recentArticles: articles,
    verificationUrls: { ...(secondary.verificationUrls || {}), ...(primary.verificationUrls || {}) },
    llmAnalysis: primary.llmAnalysis ?? secondary.llmAnalysis,
    coiSummary: secondary.coiSummary?.hasConflict && !primary.coiSummary?.hasConflict
      ? secondary.coiSummary
      : primary.coiSummary ?? secondary.coiSummary,
    reputationSummary: secondary.reputationSummary?.hasConcerns && !primary.reputationSummary?.hasConcerns
      ? secondary.reputationSummary
      : primary.reputationSummary ?? secondary.reputationSummary,
    isNewThisRun: primary.isNewThisRun === false || secondary.isNewThisRun === false
      ? false
      : primary.isNewThisRun ?? secondary.isNewThisRun,
  } as T;
}

/** One entry per person, in the order each person first appears. */
export function consolidateReviewers<T extends ConsolidatableReviewer>(reviewers: T[]): T[] {
  const out: T[] = [];
  for (const r of reviewers) {
    const i = out.findIndex((o) => isSamePerson(o, r));
    if (i === -1) out.push(r);
    else out[i] = mergePersonRecords(out[i], r);
  }
  // a merge can bring in an e-mail that links two entries that did not match before
  return out.length < reviewers.length ? consolidateReviewers(out) : out;
}

/**
 * Drop candidates Claude rated a weak topical match when at least one candidate is
 * rated better. Candidates without a rating, and any `keep(r)` returns true for
 * (e.g. shortlisted ones), always stay.
 */
export function hideWeakMatches<T extends ConsolidatableReviewer>(reviewers: T[], keep: (r: T) => boolean = () => false): T[] {
  const isWeak = (r: T) => r.llmAnalysis?.topicalMatch === "weak";
  const hasBetter = reviewers.some((r) => r.llmAnalysis?.topicalMatch && !isWeak(r));
  return hasBetter ? reviewers.filter((r) => !isWeak(r) || keep(r)) : reviewers;
}
