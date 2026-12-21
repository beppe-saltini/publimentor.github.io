/**
 * What the Correction Desk keeps between visits. It is stored in the browser
 * only (localStorage): nothing typed into the desk is sent to the server.
 */
import { z } from "zod";
import type { StandAnswers } from "./author-guide";
import type { LetterFields, LetterType } from "./letter";
import type { TriageInput } from "./triage";

export const STORAGE_KEY = "publimentor-correction-desk-v1";

export interface DeskState {
  v: 1;
  triage: TriageInput;
  author: {
    answers: StandAnswers;
    kinds: string[];
    done: Record<string, boolean>;
    letterType: LetterType;
    letter: LetterFields;
  };
}

/** The invented example the desk opens on, so that every part shows something. */
export const EXAMPLE_STATE: DeskState = {
  v: 1,
  triage: { types: ["sd", "stat"], raised: "public", items: "2-5", where: "ed", effect: "sig", records: "all", account: "ok", transformed: false, prior: false, ai: true },
  author: {
    answers: { who: "us", intent: "no", concl: "stats", records: "yes", extent: "yes", public: "no" },
    kinds: ["numbers", "stats"],
    done: {},
    letterType: "correction",
    letter: {
      journal: "Journal of Example Biology",
      editor: "Dr Rivera",
      title: "A membrane transporter sets salt tolerance in roots",
      doi: "10.0000/example.2026.0417",
      pub: "3 September 2026",
      name: "Prof. A. Example",
      found: "On 2 November 2026, while preparing a follow-up study, a member of the laboratory noticed that the values plotted in Fig. 3c did not match the instrument export.",
      audit: "done",
      changes: "Fig. 3c, mutant versus wild type at 150 mM: P = 0.012 becomes P = 0.031 (n = 12 per group, unchanged). No other statistical outcome changes.",
      coauthors: true,
      inst: false,
      items: [
        {
          loc: "Fig. 3c and Source Data Fig. 3, sheet “3c”, cells D4–D15",
          wrong: "The column for the mutant at 150 mM held the values of the 100 mM treatment.",
          cause: "When the source data file was assembled, the 100 mM column was pasted twice.",
          change: "Mean root length 41.2 mm becomes 38.6 mm; P = 0.012 becomes P = 0.031.",
          files: "Instrument export 2025-03-14.csv; corrected Source Data Fig. 3",
        },
        { loc: "Extended Data Fig. 5b", wrong: "A minor copy-paste error affected some values. This does not affect the conclusions.", cause: "", change: "", files: "" },
      ],
    },
  },
};

const short = z.string().max(600);
const long = z.string().max(6000);

const stateSchema = z.object({
  v: z.literal(1),
  triage: z.object({
    types: z.array(short).max(20),
    raised: short, items: short, where: short, effect: short, records: short, account: short,
    transformed: z.boolean(), prior: z.boolean(), ai: z.boolean(),
  }),
  author: z.object({
    answers: z.object({ who: short, intent: short, concl: short, records: short, extent: short, public: short }),
    kinds: z.array(short).max(10),
    done: z.record(short, z.boolean()),
    letterType: z.enum(["correction", "report"]),
    letter: z.object({
      journal: short, editor: short, title: short, doi: short, pub: short, name: short,
      found: long, audit: short, changes: long,
      coauthors: z.boolean(), inst: z.boolean(),
      items: z.array(z.object({ loc: long, wrong: long, cause: long, change: long, files: long })).max(60),
    }),
  }),
});

export const exampleState = (): DeskState => structuredClone(EXAMPLE_STATE);

/** The stored state, or the example when nothing usable is stored. */
export function parseState(raw: string | null | undefined): DeskState {
  if (!raw) return exampleState();
  try {
    const parsed = stateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : exampleState();
  } catch {
    return exampleState();
  }
}
