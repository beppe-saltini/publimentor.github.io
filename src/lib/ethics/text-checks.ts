/**
 * Rule-based text checks: tortured phrases, text left over from a chatbot,
 * vocabulary typical of AI-assisted writing, sentences repeated inside the
 * paper, and passages shared with earlier publications the user uploaded.
 */
import { TORTURED_PHRASES } from "@/lib/tortured-phrases";
import type { Finding } from "./types";

export interface TextDocument {
  name: string;
  text: string;
}

const CHATBOT_LEFTOVERS: RegExp[] = [
  /as an ai language model/i,
  /as a large language model/i,
  /as of my (last )?knowledge (update|cutoff)/i,
  /regenerate response/i,
  /certainly[,!] here (is|are)/i,
  /here is (a|the) (revised|rewritten|improved) (version|text)/i,
  /i hope this helps/i,
  /\[insert [^\]]{2,40}\]/i,
  /i (cannot|can't) (fulfil|fulfill|provide|assist)/i,
  /my training data/i,
  /please note that as an ai/i,
];

const LLM_WORDS = new Set([
  "delve", "delves", "delving", "intricate", "meticulous", "meticulously", "showcasing", "showcases", "pivotal",
  "underscore", "underscores", "underscoring", "commendable", "realm", "tapestry", "multifaceted", "garnered",
  "unwavering", "invaluable", "nuanced", "navigating", "testament", "groundbreaking", "seamless", "seamlessly",
  "holistic", "foster", "fosters", "elucidate", "elucidates", "notably", "additionally", "furthermore", "crucial",
  "comprehensive", "enhance", "enhancing", "robust", "landscape",
]);

/** Rate of LLM_WORDS per 10,000 words at which the vocabulary is worth a look. */
export const LLM_VOCABULARY_THRESHOLD = 60;
const SHINGLE = 8;

export function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z(])/)
    .filter((s) => s.length > 30);
}

function contextOf(text: string, pattern: RegExp): string {
  const m = new RegExp(pattern.source, "i").exec(text);
  if (!m) return "";
  const a = Math.max(0, m.index - 70);
  const b = Math.min(text.length, m.index + m[0].length + 70);
  return (a ? "…" : "") + text.slice(a, b).replace(/\s+/g, " ") + (b < text.length ? "…" : "");
}

function phrasePattern(phrase: string): RegExp {
  const body = phrase
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/[-']/g, ".")
    .replace(/\s+/g, "\\s+");
  return new RegExp(`\\b${body}\\b`, "gi");
}

function shingles(text: string): { shingles: string[]; words: string[] } {
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + SHINGLE <= words.length; i++) out.push(words.slice(i, i + SHINGLE).join(" "));
  return { shingles: out, words };
}

function torturedFinding(doc: TextDocument): Finding | null {
  const rows: Array<Array<string | number>> = [];
  const seen = new Set<string>();
  for (const p of TORTURED_PHRASES) {
    if (seen.has(p.torturedPhrase)) continue;
    seen.add(p.torturedPhrase);
    const re = phrasePattern(p.torturedPhrase);
    const hits = doc.text.match(re);
    if (hits) rows.push([p.torturedPhrase, p.originalPhrase, hits.length, contextOf(doc.text, re)]);
  }
  if (!rows.length) return null;
  return {
    severity: rows.length >= 2 ? "flag" : "look",
    kind: "tortured",
    title: `${rows.length} tortured phrase${rows.length > 1 ? "s" : ""}`,
    where: doc.name,
    detail:
      "Tortured phrases are standard terms run through a paraphrasing tool to hide copied text, such as “counterfeit consciousness” for artificial intelligence. One can be a translation quirk; several in one paper are a recognised marker of paper-mill text (Cabanac and colleagues, 2021).",
    table: { head: ["Phrase", "Standard term", "Times", "Example"], rows: rows.slice(0, 40), more: Math.max(0, rows.length - 40) },
  };
}

function overlapFinding(doc: TextDocument, mine: ReturnType<typeof shingles>, mineSet: Set<string>, prior: TextDocument): Finding | null {
  const other = shingles(prior.text);
  const runs: Array<{ start: number; end: number }> = [];
  let current: { start: number; end: number } | null = null;
  other.shingles.forEach((s, i) => {
    if (!mineSet.has(s)) return;
    if (current && current.end === i - 1) current.end = i;
    else runs.push((current = { start: i, end: i }));
  });
  const long = runs.filter((r) => r.end - r.start >= 6).sort((a, b) => b.end - b.start - (a.end - a.start));
  if (!long.length) return null;
  const sharedWords = runs.reduce((a, r) => a + r.end - r.start + SHINGLE, 0);
  const pct = Math.min(100, Math.round((100 * sharedWords) / Math.max(1, mine.words.length)));
  return {
    severity: pct >= 10 ? "flag" : "look",
    kind: "overlap",
    title: `About ${pct}% of the text also appears in ${prior.name}`,
    where: `${doc.name} · ${prior.name}`,
    detail:
      "Passages of 14 or more words that are identical in both documents. Reused Methods text is usually acceptable with a citation; reused Results, Discussion or Introduction text is text recycling and needs disclosure.",
    list: long.slice(0, 5).map((r) => `“${other.words.slice(r.start, r.end + SHINGLE).join(" ")}”`),
  };
}

export function textChecks(doc: TextDocument, priorDocs: TextDocument[] = []): Finding[] {
  const out: Finding[] = [];
  const text = doc.text;

  const tortured = torturedFinding(doc);
  if (tortured) out.push(tortured);

  const leftovers: string[][] = [];
  for (const re of CHATBOT_LEFTOVERS) {
    const m = text.match(re);
    if (m) leftovers.push([m[0], contextOf(text, re)]);
  }
  if (leftovers.length) {
    out.push({
      severity: "flag",
      kind: "chatbot",
      title: "Text left over from a chatbot",
      where: doc.name,
      detail:
        "These phrases come from chatbot replies and should never appear in a paper. Undisclosed AI-generated text breaches most journals’ policies.",
      table: { head: ["Phrase", "Context"], rows: leftovers },
    });
  }

  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length > 800) {
    const tally = new Map<string, number>();
    for (const w of words) if (LLM_WORDS.has(w)) tally.set(w, (tally.get(w) ?? 0) + 1);
    const total = [...tally.values()].reduce((a, b) => a + b, 0);
    const rate = (total / words.length) * 10000;
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([w, n]) => `${w} (${n})`);
    const high = rate >= LLM_VOCABULARY_THRESHOLD;
    out.push({
      severity: high ? "look" : "ok",
      kind: "vocab",
      title: `Words typical of AI-assisted writing: ${rate.toFixed(0)} per 10,000 words`,
      where: doc.name,
      detail:
        (high ? "A high rate. " : "Within the usual range. ") +
        "Studies of the literature since 2023 found words such as “delve”, “intricate” and “showcasing” far more often in AI-assisted text. The rate is a hint, not proof: careful human writers use these words too." +
        (top.length ? ` Most frequent: ${top.join(", ")}.` : ""),
    });
  }

  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const s of sentences(text)) {
    const key = s.toLowerCase().replace(/[^a-z ]/g, "");
    if (key.split(" ").length < 14) continue;
    if (seen.has(key)) {
      if (!repeated.includes(s)) repeated.push(s);
    } else seen.add(key);
  }
  if (repeated.length) {
    out.push({
      severity: "look",
      kind: "internal",
      title: `${repeated.length} sentence${repeated.length > 1 ? "s" : ""} repeated within the paper`,
      where: doc.name,
      detail:
        "Long sentences that occur twice. Usually Methods text repeated on purpose; check that a Results sentence was not copied into a second context.",
      list: repeated.slice(0, 5),
    });
  }

  if (priorDocs.length) {
    const mine = shingles(text);
    const mineSet = new Set(mine.shingles);
    for (const prior of priorDocs) {
      const f = overlapFinding(doc, mine, mineSet, prior);
      if (f) out.push(f);
    }
  }
  return out;
}
