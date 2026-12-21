/**
 * Correction Desk, author side: the letter to the editor, built from what the
 * author filled in, and the wording check that flags phrases which make
 * editors uneasy. Square brackets mark what the author still has to supply.
 */

export interface LetterItem {
  loc: string;
  wrong: string;
  cause: string;
  change: string;
  files: string;
}

export interface LetterFields {
  journal: string;
  editor: string;
  title: string;
  doi: string;
  pub: string;
  name: string;
  found: string;
  /** "done": the whole paper was re-checked; "running": still checking. */
  audit: string;
  changes: string;
  coauthors: boolean;
  inst: boolean;
  items: LetterItem[];
}

export type LetterType = "correction" | "report";

export interface LetterContext {
  type: LetterType;
  /** The author's answer on whether the conclusions stand ("yes", "stats", "no"). */
  conclusions: string;
}

export const EMPTY_ITEM: LetterItem = { loc: "", wrong: "", cause: "", change: "", files: "" };

const filled = (v: string | undefined) => !!v && v.trim().length > 0;
const orBlank = (v: string | undefined, placeholder: string) => (filled(v) ? String(v).trim() : `[${placeholder}]`);

export function buildLetter(L: LetterFields, context: LetterContext): string {
  const n = L.items.length;
  const out: string[] = [];
  const head = `I am the corresponding author of “${orBlank(L.title, "article title")}” (${orBlank(L.journal, "journal")}, published ${orBlank(L.pub, "publication date")}, doi: ${orBlank(L.doi, "DOI")}).`;
  if (context.type === "correction") {
    out.push(
      `Subject: Correction request: ${orBlank(L.title, "article title")} (${orBlank(L.doi, "DOI")})`,
      "",
      `Dear ${orBlank(L.editor, "handling editor")},`,
      "",
      `${head} I am writing on behalf of all authors to report ${n === 1 ? "an error" : `${n || "[number]"} errors`} in the published article and to request a correction.`,
      "",
      "HOW THE ERRORS WERE FOUND",
      orBlank(L.found, "date, who noticed what, and where"),
      L.audit === "done"
        ? "We have since checked every figure panel, table and source data file against the original records. To our knowledge the list below is complete."
        : "We are still checking the remaining figures and files against the original records and will send the complete list by [date].",
      "",
      "WHAT CHANGES",
    );
    if (context.conclusions === "yes" && !filled(L.changes)) {
      out.push("No statistical outcome and no sentence of the main text changes. [Confirm this against the corrected files before sending.]");
    } else {
      out.push(orBlank(L.changes, "each result whose value, n or significance level changes, with old and new values"));
    }
    out.push("The conclusions of the article are unchanged.", "", "THE ERRORS");
    L.items.forEach((it, i) => {
      out.push(
        `${i + 1}. ${orBlank(it.loc, "figure, panel, file and cells")}`,
        `   What was wrong: ${orBlank(it.wrong, "exactly which values or image")}`,
        `   How it arose: ${orBlank(it.cause, "which step, which file")}`,
        `   Correction: ${orBlank(it.change, "old and new values")}`,
        `   Supporting files: ${orBlank(it.files, "file names as attached")}`,
        "",
      );
    });
    if (!n) out.push("[Add at least one error.]", "");
    out.push(
      "ENCLOSED",
      "- The list of errors as a table",
      "- Published and corrected source data, changed cells highlighted",
      "- The primary record for each item",
      "- Corrected figures and legends, complete",
      "- Statistical re-analysis with old and new values",
      "- Draft correction notice",
      "",
    );
    out.push(L.coauthors ? "All co-authors have seen this letter and agree with the request." : "[Obtain the agreement of all co-authors before sending.]");
    if (L.inst) out.push("Our institution’s research integrity office has been informed.");
    out.push("We apologise for these errors. Please keep all correspondence on this matter in this thread; I will answer any question promptly.");
  } else {
    out.push(
      `Subject: Report of a problem with published data: ${orBlank(L.title, "article title")} (${orBlank(L.doi, "DOI")})`,
      "",
      `Dear ${orBlank(L.editor, "handling editor")},`,
      "",
      `${head} I am writing to report a problem with data in this article and to ask how the journal wishes to proceed.`,
      "",
      "WHAT WE KNOW",
      orBlank(L.found, "date, who found what, and what has been admitted or established, in exact terms"),
      "",
      "AFFECTED PARTS IDENTIFIED SO FAR",
    );
    L.items.forEach((it, i) => out.push(`${i + 1}. ${orBlank(it.loc, "figure and panel")}: ${orBlank(it.wrong, "what is wrong")}`));
    if (!n) out.push("[List the affected panels.]");
    out.push(
      "",
      "WHAT WE DO NOT YET KNOW",
      L.audit === "done"
        ? "We have checked every remaining panel against primary records and found no further problem. [Attach the record of that check.]"
        : "We are checking every remaining panel against primary records. [Name of an independent checker] is doing this, and we expect to finish by [date].",
      "",
      "WHAT WE ASK",
      "Until the extent is established, we ask the journal to consider alerting readers with an Editor’s Note or an Expression of Concern. We understand that the choice between correction and retraction rests with the journal, and we will supply whatever is needed for that decision.",
      "",
      "STEPS TAKEN",
      `The raw data have been secured. ${L.inst ? "Our institution’s research integrity office was informed on [date]." : "[State whether and when your institution’s research integrity office was informed.]"} ${L.coauthors ? "All co-authors have been informed and support this letter." : "[State which co-authors have been informed and their position.]"}`,
    );
  }
  out.push("", "Yours sincerely,", orBlank(L.name, "name"), "Corresponding author, on behalf of all authors");
  return out.join("\n");
}

export interface WordingHit {
  rule: string;
  where: string;
  /** The words that triggered it; empty for a missing field. */
  match: string;
  advice: string;
}

interface WordingRule {
  pattern: RegExp;
  rule: string;
  advice: string;
  /** Applies only inside the description of one error. */
  itemsOnly?: boolean;
}

const WORDING_RULES: readonly WordingRule[] = [
  { pattern: /\b(cosmetic|minor|trivial|slight|slightly|small|negligible)\b/i, rule: "Size words", advice: "Let the editor judge the size. State what changed." },
  { pattern: /\b(inadvertent|inadvertently|unintentional|unintentionally|accidental|accidentally|careless|carelessly|honest (mistake|error))\b/i, rule: "Intent words", advice: "Describe what happened and show the record. Do not characterise intent." },
  { pattern: /\bcopy[\s-]?(and[\s-]?)?past(e|ed|ing)\b/i, rule: "“Copy-paste error”", advice: "Say what was copied, from where, and into which cells or panels." },
  { pattern: /(not|no|n’t|n't) (affect|impact|change|alter)[^.]*conclusion|conclusions? (remain|are|is|stay)s? (unchanged|unaffected|valid)/i, rule: "Reassurance inside an item", advice: "Say it once, under “What changes”, with old and new values. Repeated in each item it reads as reassurance, not evidence.", itemsOnly: true },
  { pattern: /\brounding\b/i, rule: "“Rounding”", advice: "Rounding rarely explains a changed value. If it does here, give the digits." },
  { pattern: /\b(some|several|a few|certain|various) (of the )?(values|data|panels|images|cells|numbers)\b/i, rule: "Vague scope", advice: "Name the panel, the group and the number of values." },
];

/** Reads the author's wording and flags what makes editors uneasy. */
export function wordingCheck(L: LetterFields, context: LetterContext): WordingHit[] {
  const hits: WordingHit[] = [];
  const scan = (text: string | undefined, where: string, inItem: boolean) => {
    if (!text) return;
    for (const r of WORDING_RULES) {
      if (r.itemsOnly && !inItem) continue;
      const m = text.match(r.pattern);
      if (m) hits.push({ rule: r.rule, where, match: m[0], advice: r.advice });
    }
  };
  scan(L.found, "How the error was found", false);
  scan(L.changes, "Which results change", false);
  L.items.forEach((it, i) => {
    const where = `Error ${i + 1}`;
    scan(it.wrong, where, true);
    scan(it.cause, where, true);
    scan(it.change, where, true);
    if (filled(it.wrong) && !filled(it.cause)) {
      hits.push({ rule: "No cause given", where, match: "", advice: "Say at which step and in which file the error arose. An item without a cause invites the question." });
    }
    if (filled(it.wrong) && !filled(it.files)) {
      hits.push({ rule: "No record named", where, match: "", advice: "Name the primary record that proves the corrected version." });
    }
  });
  if (context.type === "correction" && context.conclusions === "stats" && !filled(L.changes)) {
    hits.push({ rule: "Changed statistics not listed", where: "Which results change", match: "", advice: "You said some statistics change. List each with old and new values." });
  }
  return hits;
}
