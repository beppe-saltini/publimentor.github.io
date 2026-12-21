/**
 * Correction Desk, publisher side: sorts an incoming report about a published
 * paper into a handling level, names the expertise the case needs, and lists
 * what to request from the authors and what to check. Fixed, readable rules;
 * no AI. The editor decides the outcome.
 */

export type Level = 1 | 2 | 3;
export type FamilyId = "A" | "B" | "C" | "D";

export interface ErrorType {
  id: string;
  fam: FamilyId;
  base: Level;
  name: string;
  ex: string;
  exp: string[];
  ask: string[];
  chk: string[];
}

export const FAMILIES: ReadonlyArray<readonly [FamilyId, string]> = [
  ["A", "Text and production"],
  ["B", "Data and statistics"],
  ["C", "Images"],
  ["D", "Integrity"],
];

export const ERROR_TYPES: readonly ErrorType[] = [
  {
    id: "meta", fam: "A", base: 1, name: "Text and metadata",
    ex: "Author name or affiliation, funding line, typo in a label or legend, wrong reference.",
    exp: ["Editorial associate"],
    ask: ["Exact current text and exact replacement", "For author or affiliation changes: supporting document and agreement of all authors"],
    chk: ["Confirm the change touches no data, result or author order"],
  },
  {
    id: "prod", fam: "A", base: 1, name: "Introduced in production",
    ex: "Panel swapped, legend dropped or symbol altered at typesetting or proof stage.",
    exp: ["Editorial associate", "Production"],
    ask: ["The files the authors supplied at acceptance and at proof", "Proof correspondence showing where the change entered"],
    chk: ["Compare the accepted files with the published version", "If the authors’ own files already held the error, reclassify it as an author error"],
  },
  {
    id: "sd", fam: "B", base: 2, name: "Source data does not match the figure",
    ex: "Plotted values differ from the deposited file: wrong column pasted, replicate duplicated, block repeated, headers transposed.",
    exp: ["Data check"],
    ask: [
      "Published and corrected source data side by side, changed cells highlighted",
      "The primary record behind every changed value (instrument export, notebook page)",
      "For each item: what was copied or moved, from where, to where",
    ],
    chk: [
      "Compare published and corrected files cell by cell; confirm that only the declared cells changed",
      "Trace a sample of corrected values to the primary records",
      "Look for the same pattern in panels the authors did not list",
    ],
  },
  {
    id: "stat", fam: "B", base: 2, name: "Statistics do not reproduce",
    ex: "A P value, n or error bar cannot be regenerated from the source data with the stated test.",
    exp: ["Statistics check"],
    ask: [
      "Test, software and settings for each affected comparison",
      "Old and new P value and n for each affected comparison",
      "Corrected source data in the published layout",
    ],
    chk: [
      "Recompute each P value from the corrected data with the stated test",
      "List every comparison whose significance level changes, in either direction",
      "Count the rows in the source data against the n printed on the figure",
    ],
  },
  {
    id: "calc", fam: "B", base: 2, name: "Calculation, unit or normalisation error",
    ex: "Values not normalised as the Methods state, wrong denominator, unit mix-up, a ratio that cannot be rebuilt from its parts.",
    exp: ["Data check", "Subject expert"],
    ask: [
      "The calculation workbook with formulas intact",
      "The record that fixes each denominator or conversion factor",
      "Every figure and text passage that uses the derived values",
    ],
    chk: [
      "Rebuild the derived values from their parts",
      "Check that a record supports the correction, not only a formula",
      "Find main-text ranges or percentages that derive from the changed values",
    ],
  },
  {
    id: "methods", fam: "B", base: 2, name: "Methods do not match what was done",
    ex: "Stated design, sample size, dimensions or approvals conflict with the records.",
    exp: ["Subject expert"],
    ask: ["The record that shows what was done", "Corrected Methods text", "Whether any analysis depended on the misstated detail"],
    chk: ["Check whether statistics or normalisation depend on the corrected detail"],
  },
  {
    id: "label", fam: "C", base: 2, name: "Wrong sample, condition or panel shown",
    ex: "An image or data set filed under the wrong genotype, treatment or time point.",
    exp: ["Subject expert", "Image integrity analyst"],
    ask: [
      "Original files with acquisition metadata (date, instrument, sample ID)",
      "The naming or filing step that led to the mix-up",
      "Proposed replacement panel with its original file",
    ],
    chk: [
      "Check metadata dates and sample IDs against the claimed identity",
      "Establish which of the panels is the wrong one before accepting a replacement",
      "Confirm the replacement is not used elsewhere in the paper",
    ],
  },
  {
    id: "dup", fam: "C", base: 2, name: "Image reused across panels",
    ex: "The same micrograph, blot or photograph stands for two conditions, with or without rotation, mirroring or rescaling.",
    exp: ["Image integrity analyst"],
    ask: [
      "Unprocessed original files for both panels, with metadata",
      "An account of every transformation between the two panels (rotation, mirroring, crop, scale)",
      "Who assembled the figure, and from which folders",
    ],
    chk: [
      "Scan every panel of the paper for reuse, including rotated, mirrored and rescaled copies",
      "Overlay the two panels: same capture, or neighbouring fields of one sample?",
      "Check scale bars against the magnification of each capture",
    ],
  },
  {
    id: "manip", fam: "C", base: 3, name: "Image altered within a panel",
    ex: "Cloned region, splice without a dividing line, erased feature, duplicated band.",
    exp: ["Image integrity analyst", "Research integrity specialist"],
    ask: ["Unprocessed, uncropped originals of the full image", "Processing history and software", "Replicates of the same experiment"],
    chk: ["Forensic examination of the published image", "Compare against the unprocessed originals"],
  },
  {
    id: "origin", fam: "D", base: 3, name: "Published data with no traceable origin",
    ex: "Published values match no raw record; placeholder or template data reached the figure.",
    exp: ["Research integrity specialist", "Subject expert"],
    ask: [
      "Where the published values came from, with the file that holds them",
      "Primary records for the corrected values",
      "Who prepared the file, and when",
    ],
    chk: [
      "Search the paper’s other data files for the published values",
      "Test whether the corrected values agree with related measurements in the same file",
    ],
  },
  {
    id: "fab", fam: "D", base: 3, name: "Fabrication or falsification, admitted or alleged",
    ex: "Values invented, replicates not performed, data selectively altered.",
    exp: ["Research integrity specialist", "Institution liaison"],
    ask: [
      "A written statement of what is admitted or alleged, in exact terms",
      "Every panel the person contributed to",
      "Confirmation that raw data are secured and the institution informed",
    ],
    chk: ["Establish the extent before assessing the science", "Open the channel to the institution"],
  },
  {
    id: "pubeth", fam: "D", base: 3, name: "Publication ethics outside the data",
    ex: "Authorship dispute, duplicate publication, plagiarism, peer-review manipulation, references that do not exist.",
    exp: ["Research integrity specialist"],
    ask: ["Material required by the matching COPE flowchart"],
    chk: ["Outside the scope of the desk: follow the matching COPE flowchart"],
  },
];

export type ModifierKey = "raised" | "items" | "where" | "effect" | "records" | "account";

export interface Modifier {
  k: ModifierKey;
  label: string;
  opts: ReadonlyArray<readonly [string, string]>;
}

export const MODIFIERS: readonly Modifier[] = [
  { k: "raised", label: "Who raised it", opts: [["author", "The authors"], ["reader", "A reader, in private"], ["public", "A public post"], ["inst", "An institution"], ["internal", "Internal screening"]] },
  { k: "items", label: "How many separate errors", opts: [["1", "One"], ["2-5", "Two to five"], ["6+", "Six or more"]] },
  { k: "where", label: "Where they sit", opts: [["sd", "Source data or supplement only"], ["ed", "Extended or supplementary figures"], ["main", "Main figures or main text"]] },
  { k: "effect", label: "Effect on results", opts: [["none", "Nothing changes"], ["sig", "A significance level or n changes"], ["main", "A main conclusion is affected"], ["unknown", "Not yet known"]] },
  { k: "records", label: "Primary records for the corrected version", opts: [["all", "Supplied for every item"], ["some", "Supplied for some"], ["none", "None exist"], ["pending", "Not yet requested"]] },
  { k: "account", label: "The explanation given", opts: [["ok", "Matches what the files show"], ["gaps", "Leaves visible things unexplained"], ["nil", "None yet"]] },
];

export const LEVEL_NAMES: Record<Level, string> = {
  1: "Associate closes",
  2: "Associate leads, specialist checks",
  3: "Escalate to research integrity",
};

export const RULES: readonly string[] = [
  "A main conclusion is affected: level 3.",
  "No primary records exist for the corrected version: level 3.",
  "A reused image was rotated, mirrored or rescaled: level 3.",
  "A significance level or n changes, the effect is not yet known, or the error sits in a main figure: at least level 2.",
  "Records supplied for only some items: up one level.",
  "The explanation leaves visible things unexplained: up one level.",
  "Six or more separate errors in one paper: up one level.",
  "An earlier correction or integrity query on the same paper: up one level.",
  "A public post does not change the level. It sets a clock and a communication task.",
  "A machine-generated report does not change the level. Reproduce each claim before writing to the authors.",
];

export interface TriageInput extends Record<ModifierKey, string> {
  types: string[];
  /** A reused image was rotated, mirrored or rescaled. */
  transformed: boolean;
  /** Earlier correction or integrity query on this paper. */
  prior: boolean;
  /** The report looks machine-generated. */
  ai: boolean;
}

export interface TriageResult {
  level: Level;
  why: string[];
  expertise: string[];
  route: string;
  ask: string[];
  checks: string[];
  flags: string[];
  selected: ErrorType[];
}

export const EMPTY_TRIAGE: TriageInput = {
  types: [], raised: "", items: "", where: "", effect: "", records: "", account: "", transformed: false, prior: false, ai: false,
};

function typicalRoute(t: TriageInput, selected: ErrorType[]): string {
  const has = (id: string) => t.types.includes(id);
  if (has("fab")) return "Editor’s Note or Expression of Concern while the extent is established. Retraction is the usual end point when fabrication is confirmed.";
  if (has("pubeth") && selected.length === 1) return "Depends on the matching COPE flowchart.";
  if (t.effect === "main") return "Retraction, or correction after expert re-review if the editor judges that the main findings remain reliable.";
  if (has("origin") || t.records === "none") return "No correction until every corrected value is documented. An Expression of Concern is available while records are sought.";
  if (has("manip")) return "Hold any correction until the integrity assessment is complete.";
  if (selected.every((x) => x.id === "prod")) return "Erratum (publisher correction).";
  if (t.effect === "sig") return "Corrigendum (author correction) after the statistics are checked. Consider sending the corrected panels to an original reviewer.";
  if (t.effect === "unknown") return "Not yet assignable. Establish the effect on results first.";
  return "Corrigendum (author correction).";
}

/** The handling level and working list for a report; null until an error type is ticked. */
export function triage(t: TriageInput): TriageResult | null {
  const selected = ERROR_TYPES.filter((x) => t.types.includes(x.id));
  if (!selected.length) return null;
  let level = 1;
  let raises = 0;
  const why: string[] = [];
  for (const x of selected) {
    level = Math.max(level, x.base);
    why.push(`${x.name} starts at level ${x.base}.`);
  }
  const floor = (n: number, message: string) => {
    level = Math.max(level, n);
    why.push(message);
  };
  if (t.effect === "main") floor(3, "A main conclusion is affected.");
  if (t.effect === "sig") floor(2, "A significance level or n changes.");
  if (t.effect === "unknown") floor(2, "The effect on results is not yet known.");
  if (t.where === "main") floor(2, "The error sits in a main figure or the main text.");
  if (t.records === "none") floor(3, "No primary records exist for the corrected version.");
  if (t.transformed) floor(3, "A reused image was rotated, mirrored or rescaled.");
  const raise = (message: string) => {
    raises++;
    why.push(message);
  };
  if (t.records === "some") raise("Records were supplied for only some items: up one level.");
  if (t.account === "gaps") raise("The explanation leaves visible things unexplained: up one level.");
  if (t.items === "6+") raise("Six or more separate errors: up one level.");
  if (t.prior) raise("Earlier correction or query on this paper: up one level.");
  level = Math.min(3, level + raises);

  const expertise: string[] = [];
  const need = (e: string) => {
    if (!expertise.includes(e)) expertise.push(e);
  };
  selected.forEach((x) => x.exp.forEach(need));
  if (t.effect === "sig") {
    need("Statistics check");
    need("Original reviewer, at the editor’s discretion");
  }
  if (t.effect === "main") need("Original reviewer or independent subject expert");
  if (level === 3) need("Research integrity specialist");
  if (level > 1) {
    const i = expertise.indexOf("Editorial associate");
    if (i > -1) expertise.splice(i, 1);
  }

  const ask = [
    "One list of all items, one row per error: location, what was wrong, how it arose, what changes",
    "A dated account of how the errors were found and whether the whole paper has been re-checked",
  ];
  const checks: string[] = [];
  for (const x of selected) {
    for (const a of x.ask) if (!ask.includes(a)) ask.push(a);
    for (const c of x.chk) if (!checks.includes(c)) checks.push(c);
  }
  checks.push("Read the letter, the list of items and the draft notice against each other: the account must be the same in all three");

  const flags: string[] = [];
  if (t.raised === "public") flags.push("Public post. Acknowledge the reporter, contact the authors this week, and agree who replies on the public thread and when.");
  if (t.ai) flags.push("The report looks machine-generated. Reproduce each claim against the published files before writing to the authors; such reports contain false positives.");
  if (t.records === "pending") flags.push("Records not yet requested. Ask for them in the first message; the level may rise when they arrive.");
  if (t.account === "nil") flags.push("No explanation yet. Ask what happened at which step before judging the errors.");
  if (t.raised === "author" && t.items === "6+") flags.push("A long self-reported list usually means the authors re-checked everything. Ask what prompted the audit and how it was done.");

  return { level: level as Level, why, expertise, route: typicalRoute(t, selected), ask, checks, flags, selected };
}

/** The triage result as plain text, for the case file or an email. */
export function triageNote(t: TriageInput, r: TriageResult): string {
  const label = (k: ModifierKey) => MODIFIERS.find((m) => m.k === k)?.opts.find((o) => o[0] === t[k])?.[1] ?? "not stated";
  const lines = [
    "TRIAGE NOTE (PubliMentor Correction Desk)",
    "",
    `Level ${r.level}: ${LEVEL_NAMES[r.level]}`,
    `Reported: ${r.selected.map((x) => x.name).join("; ")}`,
    `Raised by: ${label("raised")} | Errors: ${label("items")} | Location: ${label("where")}`,
    `Effect on results: ${label("effect")} | Records: ${label("records")} | Explanation: ${label("account")}`,
    "",
    "Why this level",
    `- ${r.why.join("\n- ")}`,
    "",
    "Expertise needed",
    `- ${r.expertise.join("\n- ")}`,
    "",
    "Typical route (the editor decides)",
    r.route,
    "",
  ];
  if (r.flags.length) lines.push("Flags", `- ${r.flags.join("\n- ")}`, "");
  lines.push("Request from the authors", `- ${r.ask.join("\n- ")}`, "", "Checks before a decision", `- ${r.checks.join("\n- ")}`);
  return lines.join("\n");
}
