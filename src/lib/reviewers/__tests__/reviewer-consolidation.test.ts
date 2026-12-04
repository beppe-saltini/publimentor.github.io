import { describe, expect, it } from "vitest";
import {
  AFFILIATION_SEPARATOR,
  cleanAffiliation,
  consolidateReviewers,
  hideWeakMatches,
  isSamePerson,
  mergeAffiliations,
  reviewerIdentityKey,
  type ConsolidatableReviewer,
} from "../reviewer-consolidation";
import { filterActiveReviewers, mergeReviewerLists } from "../reviewer-list-utils";

// The two saved rows that showed one person twice (production, 2026-12-04)
const khanPubmed: ConsolidatableReviewer = {
  id: "cmx8sc2dd000hug4gb53d0udo",
  name: "Sadiya S Khan",
  email: "s-khan-1@northwestern.edu",
  affiliation:
    "Department of Medicine, Division of Cardiovascular Medicine, Feinberg School of Medicine, Northwestern University, Chicago, IL, USA. Electronic address: s-khan-1@northwestern.edu.",
  publicationCount: 9,
  sources: ["PubMed"],
};
const khanVerified: ConsolidatableReviewer = {
  id: "cmx8takpg000to8c2yfsqxqtp",
  name: "Sadiya S. Khan",
  email: "s-khan-1@northwestern.edu",
  affiliation: "Northwestern University Feinberg School of Medicine, Chicago, USA",
  publicationCount: 50,
  sources: ["PubMed", "SemanticScholar"],
  llmAnalysis: { relevanceScore: 86, topicalMatch: "excellent" },
};

describe("same person", () => {
  it("ignores punctuation, accents, hyphens and case in names", () => {
    expect(reviewerIdentityKey("Sadiya S. Khan")).toBe(reviewerIdentityKey("sadiya s khan"));
    expect(reviewerIdentityKey("José-María Pérez")).toBe("jose maria perez");
  });

  it("matches on e-mail even when names differ", () => {
    expect(isSamePerson({ name: "S. Khan", email: "S-KHAN-1@northwestern.edu" }, khanVerified)).toBe(true);
  });

  it("does not match different people", () => {
    expect(isSamePerson({ name: "Sadiya Khan", email: null }, { name: "Saima Khan", email: null })).toBe(false);
    expect(isSamePerson({ name: "A B", email: "" }, { name: "C D", email: "" })).toBe(false);
  });
});

describe("affiliations", () => {
  it("drops PubMed's 'Electronic address' tail", () => {
    expect(cleanAffiliation(khanPubmed.affiliation!)).toBe(
      "Department of Medicine, Division of Cardiovascular Medicine, Feinberg School of Medicine, Northwestern University, Chicago, IL, USA"
    );
  });

  it("keeps distinct affiliations and drops repeats and 'Unknown'", () => {
    const merged = mergeAffiliations("Univ A, Boston", "univ a boston", "Unknown", "Institute B, Paris");
    expect(merged.split(AFFILIATION_SEPARATOR)).toEqual(["Univ A, Boston", "Institute B, Paris"]);
  });
});

describe("consolidateReviewers", () => {
  it("merges the two Sadiya Khan rows into one with both affiliations", () => {
    const [one, ...rest] = consolidateReviewers([khanPubmed, khanVerified]);
    expect(rest).toHaveLength(0);
    expect(one.name).toBe("Sadiya S. Khan");
    expect(one.id).toBe("cmx8takpg000to8c2yfsqxqtp");
    expect(one.publicationCount).toBe(50);
    expect(one.llmAnalysis?.relevanceScore).toBe(86);
    expect(one.sources).toEqual(["PubMed", "SemanticScholar"]);
    expect(one.affiliation!.split(AFFILIATION_SEPARATOR)).toEqual([
      "Northwestern University Feinberg School of Medicine, Chicago, USA",
      "Department of Medicine, Division of Cardiovascular Medicine, Feinberg School of Medicine, Northwestern University, Chicago, IL, USA",
    ]);
  });

  it("prefers a saved database id over a temporary search id", () => {
    const [one] = consolidateReviewers([
      { id: "llm_jane_doe", name: "Jane Doe", llmAnalysis: { relevanceScore: 90 } },
      { id: "cmdbrow123", name: "Jane Doe" },
    ]);
    expect(one.id).toBe("cmdbrow123");
  });

  it("is applied when merging a new search into the list on screen", () => {
    expect(mergeReviewerLists([khanPubmed], [khanVerified])).toHaveLength(1);
  });
});

describe("hideWeakMatches", () => {
  const strong = { id: "1", name: "A", llmAnalysis: { topicalMatch: "good" } };
  const weak = { id: "2", name: "B", llmAnalysis: { topicalMatch: "weak" } };
  const unrated = { id: "3", name: "C" };

  it("hides weak matches when a better one exists, keeping unrated ones", () => {
    expect(hideWeakMatches([strong, weak, unrated]).map((r) => r.id)).toEqual(["1", "3"]);
  });

  it("shows weak matches when they are all there is", () => {
    expect(hideWeakMatches([weak, unrated]).map((r) => r.id)).toEqual(["2", "3"]);
  });

  it("never hides a shortlisted reviewer", () => {
    const shown = filterActiveReviewers([strong, weak], { "2": "up" }, {});
    expect(shown.map((r) => r.id)).toEqual(["1", "2"]);
  });
});
