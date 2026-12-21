import { describe, expect, it } from "vitest";
import { checklistFor, standing, type StandAnswers } from "../author-guide";
import { buildLetter, wordingCheck } from "../letter";
import { EXAMPLE_STATE, exampleState, parseState } from "../state";
import { EMPTY_TRIAGE, ERROR_TYPES, triage, triageNote, type TriageInput } from "../triage";

const report = (over: Partial<TriageInput>): TriageInput => ({ ...EMPTY_TRIAGE, ...over });
const answers = (over: Partial<StandAnswers> = {}): StandAnswers => ({ who: "us", intent: "no", concl: "yes", records: "yes", extent: "yes", public: "no", ...over });

describe("triage", () => {
  it("gives no level until an error type is ticked", () => {
    expect(triage(EMPTY_TRIAGE)).toBeNull();
  });

  it("keeps twelve error types in four families", () => {
    expect(ERROR_TYPES).toHaveLength(12);
    expect(new Set(ERROR_TYPES.map((x) => x.fam)).size).toBe(4);
  });

  it("closes a text correction at level 1 with the associate", () => {
    const r = triage(report({ types: ["meta"], effect: "none", records: "all", account: "ok" }));
    expect(r?.level).toBe(1);
    expect(r?.expertise).toEqual(["Editorial associate"]);
    expect(r?.route).toBe("Corrigendum (author correction).");
  });

  it("sends a production error to an erratum", () => {
    expect(triage(report({ types: ["prod"] }))?.route).toBe("Erratum (publisher correction).");
  });

  it("handles the example: level 2, statistics checked, public post and machine report flagged", () => {
    const r = triage(EXAMPLE_STATE.triage);
    expect(r?.level).toBe(2);
    expect(r?.expertise).toEqual(["Data check", "Statistics check", "Original reviewer, at the editor’s discretion"]);
    expect(r?.route).toMatch(/^Corrigendum \(author correction\) after the statistics are checked/);
    expect(r?.flags).toHaveLength(2);
    expect(r?.ask[0]).toMatch(/^One list of all items/);
    expect(r?.checks.at(-1)).toMatch(/the account must be the same in all three/);
  });

  it("raises to level 3 when a main conclusion is affected or no records exist", () => {
    expect(triage(report({ types: ["meta"], effect: "main" }))?.level).toBe(3);
    const noRecords = triage(report({ types: ["sd"], records: "none" }));
    expect(noRecords?.level).toBe(3);
    expect(noRecords?.route).toMatch(/^No correction until every corrected value is documented/);
    expect(noRecords?.expertise).toContain("Research integrity specialist");
  });

  it("raises one level per aggravating answer, never above 3", () => {
    expect(triage(report({ types: ["meta"], records: "some" }))?.level).toBe(2);
    expect(triage(report({ types: ["meta"], records: "some", account: "gaps" }))?.level).toBe(3);
    expect(triage(report({ types: ["sd"], records: "some", account: "gaps", items: "6+", prior: true }))?.level).toBe(3);
  });

  it("treats a transformed reused image as level 3", () => {
    expect(triage(report({ types: ["dup"] }))?.level).toBe(2);
    expect(triage(report({ types: ["dup"], transformed: true }))?.level).toBe(3);
  });

  it("does not change the level for a public post or a machine-generated report", () => {
    const quiet = triage(report({ types: ["sd"] }));
    const loud = triage(report({ types: ["sd"], raised: "public", ai: true }));
    expect(loud?.level).toBe(quiet?.level);
    expect(loud?.flags).toHaveLength(2);
  });

  it("routes fabrication to a note or expression of concern first", () => {
    const r = triage(report({ types: ["fab", "sd"] }));
    expect(r?.level).toBe(3);
    expect(r?.route).toMatch(/^Editor’s Note or Expression of Concern/);
  });

  it("writes a note that carries the level, the answers and the lists", () => {
    const r = triage(EXAMPLE_STATE.triage);
    if (!r) throw new Error("no result");
    const note = triageNote(EXAMPLE_STATE.triage, r);
    expect(note).toContain("Level 2: Associate leads, specialist checks");
    expect(note).toContain("Raised by: A public post | Errors: Two to five | Location: Extended or supplementary figures");
    expect(note).toContain("Request from the authors\n- One list of all items");
    expect(triageNote(report({ types: ["meta"] }), triage(report({ types: ["meta"] }))!)).toContain("Raised by: not stated");
  });
});

describe("standing", () => {
  it("is an ordinary correction when the error is the authors', findings stand and records exist", () => {
    const s = standing(answers());
    expect(s).toMatchObject({ tone: 1, serious: false });
    expect(s.title).toMatch(/^Request a correction/);
  });

  it("needs more care when statistics change or records are partial", () => {
    expect(standing(answers({ concl: "stats" })).tone).toBe(2);
    expect(standing(answers({ records: "partly" })).now.join(" ")).toMatch(/weak point/);
  });

  it("is an erratum when the journal introduced the error", () => {
    expect(standing(answers({ who: "journal" })).title).toMatch(/erratum/);
  });

  it("is serious for invented data, unknown intent, fallen conclusions or missing records, in that order", () => {
    expect(standing(answers({ intent: "yes", concl: "no" })).title).toMatch(/^Report it now/);
    expect(standing(answers({ intent: "unknown" })).title).toMatch(/^Treat it as serious/);
    expect(standing(answers({ concl: "no", records: "no" })).title).toMatch(/retraction/);
    expect(standing(answers({ records: "no" }))).toMatchObject({ tone: 3, serious: true });
  });

  it("adds what to do when the paper is not fully checked or the problem is public", () => {
    const s = standing(answers({ extent: "no", public: "yes" }));
    expect(s.now.at(-2)).toMatch(/^Finish checking the whole paper/);
    expect(s.now.at(-1)).toMatch(/^Reply once on the public thread/);
  });
});

describe("checklist", () => {
  it("shows the groups for the kinds chosen and counts what is gathered", () => {
    const all = checklistFor(["numbers", "stats", "images", "text"], {});
    const few = checklistFor(["numbers"], { "c-0-0": true, "c-2-1": true, "c-4-0": true });
    expect(all.groups).toHaveLength(8);
    expect(few.groups.map((g) => g.h)).toEqual(["The paper", "For every error", "Numerical data", "Corrected article files", "Process"]);
    // The image tick (c-4-0) is kept but not counted while images are not involved.
    expect(few.gathered).toBe(2);
    expect(few.total).toBe(19);
    expect(few.percent).toBe(11);
  });
});

describe("letter", () => {
  const { letter } = EXAMPLE_STATE.author;

  it("drafts a correction request from the example", () => {
    const draft = buildLetter(letter, { type: "correction", conclusions: "stats" });
    expect(draft).toContain("Subject: Correction request: A membrane transporter sets salt tolerance in roots (10.0000/example.2026.0417)");
    expect(draft).toContain("to report 2 errors in the published article");
    expect(draft).toContain("1. Fig. 3c and Source Data Fig. 3");
    expect(draft).toContain("   How it arose: [which step, which file]");
    expect(draft).toContain("All co-authors have seen this letter and agree with the request.");
    expect(draft.endsWith("Prof. A. Example\nCorresponding author, on behalf of all authors")).toBe(true);
  });

  it("marks everything still missing with square brackets", () => {
    const empty = { ...letter, title: " ", editor: "", changes: "", coauthors: false, items: [] };
    const draft = buildLetter(empty, { type: "correction", conclusions: "yes" });
    expect(draft).toContain("Dear [handling editor],");
    expect(draft).toContain("to report [number] errors");
    expect(draft).toContain("No statistical outcome and no sentence of the main text changes.");
    expect(draft).toContain("[Add at least one error.]");
    expect(draft).toContain("[Obtain the agreement of all co-authors before sending.]");
  });

  it("drafts a report of a serious problem instead of a correction request", () => {
    const draft = buildLetter({ ...letter, inst: true, audit: "running" }, { type: "report", conclusions: "no" });
    expect(draft).toContain("Subject: Report of a problem with published data:");
    expect(draft).toContain("WHAT WE DO NOT YET KNOW\nWe are checking every remaining panel");
    expect(draft).toContain("Our institution’s research integrity office was informed on [date].");
    expect(draft).not.toContain("request a correction");
  });

  it("flags the wording editors distrust, and items without a cause or a record", () => {
    const hits = wordingCheck(letter, { type: "correction", conclusions: "stats" });
    expect(hits.map((h) => h.rule)).toEqual(["Size words", "“Copy-paste error”", "Reassurance inside an item", "Vague scope", "No cause given", "No record named"]);
    expect(hits.every((h) => h.where === "Error 2")).toBe(true);
    expect(hits[0].match).toBe("minor");
  });

  it("asks for the changed statistics when the author said some change", () => {
    const hits = wordingCheck({ ...letter, changes: "", items: [] }, { type: "correction", conclusions: "stats" });
    expect(hits).toEqual([expect.objectContaining({ rule: "Changed statistics not listed" })]);
    expect(wordingCheck({ ...letter, items: [letter.items[0]] }, { type: "correction", conclusions: "stats" })).toEqual([]);
  });

  it("accepts reassurance outside the items, where it belongs", () => {
    const hits = wordingCheck({ ...letter, changes: "This does not affect the conclusions.", items: [] }, { type: "correction", conclusions: "yes" });
    expect(hits).toEqual([]);
  });
});

describe("stored state", () => {
  it("opens on the example when nothing usable is stored", () => {
    expect(parseState(null)).toEqual(EXAMPLE_STATE);
    expect(parseState("not json")).toEqual(EXAMPLE_STATE);
    expect(parseState(JSON.stringify({ v: 1, triage: {} }))).toEqual(EXAMPLE_STATE);
    expect(parseState(JSON.stringify({ ...EXAMPLE_STATE, v: 2 }))).toEqual(EXAMPLE_STATE);
  });

  it("restores a stored case and never hands out the shared example object", () => {
    const mine = exampleState();
    mine.author.letter.journal = "My Journal";
    mine.triage.types = ["dup"];
    expect(parseState(JSON.stringify(mine))).toEqual(mine);
    expect(EXAMPLE_STATE.author.letter.journal).toBe("Journal of Example Biology");
    expect(exampleState()).not.toBe(EXAMPLE_STATE);
  });
});
