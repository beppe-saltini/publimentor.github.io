/**
 * Correction Desk, author side: where an author stands after finding an error
 * in a published paper, what each notice means, the sequence to follow and
 * what to gather. Fixed, readable rules; no AI. The editor decides the outcome.
 */

export type StandKey = "who" | "intent" | "concl" | "records" | "extent" | "public";
export type StandAnswers = Record<StandKey, string>;

export interface StandQuestion {
  k: StandKey;
  q: string;
  opts: ReadonlyArray<readonly [string, string]>;
}

export const STAND_QUESTIONS: readonly StandQuestion[] = [
  { k: "who", q: "Who introduced the error?", opts: [["us", "We did"], ["journal", "The journal, in production"], ["unsure", "Not sure yet"]] },
  { k: "intent", q: "Was any value or image invented, altered or knowingly reused by anyone?", opts: [["no", "No"], ["yes", "Yes, or someone has admitted it"], ["unknown", "We do not know yet"]] },
  { k: "concl", q: "Once corrected, do the main conclusions stand?", opts: [["yes", "Yes, and no statistic changes"], ["stats", "Yes, but some statistics change"], ["no", "No, or we are not sure"]] },
  { k: "records", q: "Can you prove every corrected value or image from primary records?", opts: [["yes", "Yes, all"], ["partly", "Some"], ["no", "No"]] },
  { k: "extent", q: "Have you checked the whole paper, not only the part that was flagged?", opts: [["yes", "Yes"], ["no", "Not yet"]] },
  { k: "public", q: "Has the problem been raised in public?", opts: [["no", "No"], ["yes", "Yes"]] },
];

export interface Standing {
  /** 1 routine, 2 needs care, 3 serious. */
  tone: 1 | 2 | 3;
  title: string;
  body: string;
  now: string[];
  /** The letter becomes a report of a problem, and the institution is informed. */
  serious: boolean;
}

/** Which kind of notice the author is heading for, and what to do now. */
export function standing(q: StandAnswers): Standing {
  let o: Standing;
  if (q.intent === "yes") {
    o = {
      tone: 3, serious: true,
      title: "Report it now, to the journal and to your institution",
      body: "When data were invented or altered, the usual end point is retraction, unless the affected parts are separable and everything that remains is backed by primary records. The journal decides. While the extent is being established you can ask the editor to alert readers with an Editor’s Note or an Expression of Concern.",
      now: [
        "Write to the editor within days. Do not wait for your audit to finish.",
        "Inform your institution’s research integrity office. The journal is likely to contact it anyway.",
        "Secure all raw data and obtain a written statement from the person involved.",
        "Say exactly what was admitted. Use “fabricated” only if values were invented.",
        "Post nothing in public before the journal has your letter.",
      ],
    };
  } else if (q.intent === "unknown") {
    o = {
      tone: 3, serious: true,
      title: "Treat it as serious until the records say otherwise",
      body: "You cannot ask for a correction while you do not know whether the data are real. Tell the editor that a check is under way and when it will finish. If the records clear the question, you return to the ordinary correction route.",
      now: [
        "Secure the raw data today, as they are.",
        "Have someone who did not produce the data check each affected panel against primary records.",
        "Send the editor a short note now, with a completion date for the check.",
        "Be ready to inform your institution if the check does not clear the question.",
      ],
    };
  } else if (q.concl === "no") {
    o = {
      tone: 3, serious: true,
      title: "Expect the journal to consider retraction",
      body: "When an error leaves the main findings unreliable, a correction is not enough, even if the error was honest. Retraction corrects the record; it is not a penalty, and the notice can say that the authors asked for it and why. A few journals offer retraction with republication of a corrected article.",
      now: [
        "Tell the editor plainly which conclusion no longer holds.",
        "Send the corrected analysis with the primary records, and let the editor judge.",
        "Ask whether the journal offers republication of a corrected version.",
      ],
    };
  } else if (q.records === "no") {
    o = {
      tone: 3, serious: true,
      title: "A correction needs records you do not have",
      body: "An editor cannot replace published data with values nobody can document. Expect an Expression of Concern or retraction of the affected parts to be considered. Say what you have and what you lack; do not rebuild records after the fact.",
      now: [
        "List, item by item, which records exist and which do not.",
        "Consider whether the experiment can be repeated, and tell the editor if so.",
        "Write to the editor with that list rather than a correction request.",
      ],
    };
  } else if (q.who === "journal") {
    o = {
      tone: 1, serious: false,
      title: "Ask for an erratum (publisher correction)",
      body: "If your accepted files were right and the published version is wrong, the journal corrects it under its own name. You need to show that your files were right.",
      now: [
        "Find the files you sent at acceptance and the proof you approved.",
        "Write to the handling editor, not only to production, with both versions attached.",
        "If your own files turn out to hold the error, switch to an author correction and say so.",
      ],
    };
  } else {
    o = {
      tone: q.concl === "stats" || q.records === "partly" ? 2 : 1, serious: false,
      title: "Request a correction (corrigendum, or Author Correction)",
      body: "The error is yours, the findings stand and you can document the corrected version. That is what a correction is for. You draft the notice, the editor approves it and all authors must agree.",
      now: ["Follow the sequence in step 3."],
    };
    if (q.concl === "stats") o.now.push("Because statistics change, expect the editor to have the numbers checked, possibly by an original reviewer. Give old and new values for every affected comparison.");
    if (q.records === "partly") o.now.push("The items without a primary record are your weak point. Settle each before you write: find the record, or withdraw the item and say why.");
    if (q.who === "unsure") o.now.push("Compare your accepted files with the published version to see where the error entered. Errors from production go in a separate list.");
  }
  if (q.extent === "no") o.now.push("Finish checking the whole paper before the full letter. A second list sent later costs more trust than a longer first list. A short heads-up can go now.");
  if (q.public === "yes") o.now.push("Reply once on the public thread, after the journal has your letter: say that the journal has been contacted and that you will post the outcome.");
  return o;
}

/** Situation, Elsevier's name, Springer Nature's name, what it is. */
export const NOTICES: ReadonlyArray<readonly [string, string, string, string]> = [
  ["The journal made the error", "Erratum", "Publisher Correction", "The error entered during production. The science is untouched."],
  ["The authors made the error; findings stand", "Corrigendum", "Author Correction", "An error or omission that leaves results and conclusions intact. Authors draft it, the editor approves it, all authors must agree. The editor may send it for further review."],
  ["Readers need a caution", "Editor’s Note", "Editor’s Note", "A short alert attached to the article. Often used to tell readers that concerns are being looked into, or that an issue was resolved without changing the results."],
  ["Reliability in doubt, not yet resolved", "Expression of Concern", "Editorial Expression of Concern", "Evidence is inconclusive, or an investigation will take a long time. This is the editor’s instrument: authors can ask for one but cannot issue it. It is later replaced or followed by a correction, a retraction or a note that clears the article."],
  ["Findings unreliable", "Retraction", "Retraction", "Clear evidence that the findings cannot be relied on, through major error or through fabrication or falsification. Also used for plagiarism, redundant publication, unethical research and compromised peer review. The article stays online, marked as retracted."],
];

/** Step, what to do, when. */
export const SEQUENCE: ReadonlyArray<readonly [string, string, string]> = [
  ["Secure the records", "Copy raw files, notebooks and instrument exports as they are. Change nothing, rename nothing.", "Day 0"],
  ["Tell your co-authors and choose one voice", "One corresponding author writes to the journal. Nobody writes to production or to a second editor separately.", "Days 0–2"],
  ["Send the editor a short heads-up", "Three sentences: there is an error, you are checking the whole paper, full details follow by a stated date.", "Within days"],
  ["Check the whole paper", "Every panel, table and source data file against primary records, not only the part that was flagged.", "Week 1"],
  ["Build the package", "One list of items, the records behind each, corrected figures and files, old and new statistics. Step 4 has the checklist.", "Weeks 1–2"],
  ["Check the account", "How and when the errors were found must read the same in the letter, the list and the notice. Describe what happened and leave intent out.", "Before sending"],
  ["Send everything in one thread", "To the handling editor, with production copied only if the editor asks. Step 5 drafts the letter.", "About 2 weeks"],
  ["Answer the journal’s questions", "Expect queries from the editor or the research integrity team, and a check by an original reviewer if statistics change. Reply in the same thread.", "Journal’s pace"],
  ["Agree the notice", "You draft it, the editor approves it, every author signs off. It states what was wrong and what changed.", "After assessment"],
  ["Fix the cause", "For example, a second person checks data against raw records whenever a figure is exported.", "In parallel"],
];

export type CorrectionKind = "numbers" | "stats" | "images" | "text";

export const KINDS: ReadonlyArray<readonly [CorrectionKind, string]> = [
  ["numbers", "Numerical data"],
  ["stats", "Statistics"],
  ["images", "Images"],
  ["text", "Text or Methods"],
];

export interface ChecklistGroup {
  /** Shown only when the corrections involve this kind; always shown without it. */
  k?: CorrectionKind;
  h: string;
  items: string[];
}

export const CHECKLIST: readonly ChecklistGroup[] = [
  { h: "The paper", items: ["Title, journal, DOI and publication date", "Name of the handling editor", "One corresponding author named as the single contact"] },
  { h: "For every error", items: ["Location: figure, panel, table, file and cell range", "What exactly was wrong", "How it arose: which step, which file", "What changes: old and new values", "The primary record that proves the corrected version"] },
  { k: "numbers", h: "Numerical data", items: ["Published source data file, as downloaded from the journal", "Corrected source data in the same layout, changed cells highlighted", "Instrument exports or notebook scans behind each corrected value", "Calculation workbooks with formulas intact"] },
  { k: "stats", h: "Statistics", items: ["Test, software and settings for each affected comparison", "Old and new P value and n for each affected comparison", "Every legend, label and sentence that quotes an affected number"] },
  { k: "images", h: "Images", items: ["Original image files in the instrument’s format, with metadata", "A table: panel, original file name, date acquired, sample, who acquired it", "A plain account of any rotation, mirroring, crop or rescaling between the original and the published panel", "Scale bars re-derived from the original magnification", "Replacement panel with its original file"] },
  { k: "text", h: "Text and Methods", items: ["Each sentence to change, with current and corrected wording", "Main-text numbers that derive from corrected data, recomputed"] },
  { h: "Corrected article files", items: ["Complete corrected figures in the journal’s format, not single panels", "Complete corrected source data files, one per figure as published", "Draft correction notice in the journal’s style"] },
  { h: "Process", items: ["Dated account of how the errors were found, and by whom", "Statement of how the whole paper was re-checked", "Written agreement of all co-authors", "Steps the lab will take to prevent a repeat"] },
];

export interface ChecklistEntry {
  /** Stable id (group and position in CHECKLIST), so ticks survive a change of kinds. */
  id: string;
  text: string;
}

/** The checklist that applies to these kinds of correction, with progress. */
export function checklistFor(kinds: readonly string[], done: Readonly<Record<string, boolean>>) {
  const groups: Array<{ h: string; items: ChecklistEntry[] }> = [];
  let total = 0;
  let gathered = 0;
  CHECKLIST.forEach((g, gi) => {
    if (g.k && !kinds.includes(g.k)) return;
    const items = g.items.map((text, ii) => ({ id: `c-${gi}-${ii}`, text }));
    total += items.length;
    gathered += items.filter((i) => done[i.id]).length;
    groups.push({ h: g.h, items });
  });
  return { groups, total, gathered, percent: total ? Math.round((gathered / total) * 100) : 0 };
}
