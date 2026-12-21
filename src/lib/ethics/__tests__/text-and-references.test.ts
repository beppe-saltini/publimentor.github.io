import { describe, expect, it } from "vitest";
import { citations, referenceListChecks, referenceVerdicts, splitReferences, titleMatch } from "../reference-list";
import { mannWhitney, oneWayAnova, tTest, chiSquareUpperP, binomialUpperTail } from "../stats";
import { textChecks } from "../text-checks";
import { summarizeReport } from "../types";

const filler = (n: number) => Array.from({ length: n }, (_, i) => `Sample ${i} was measured twice on separate days.`).join(" ");

describe("textChecks", () => {
  it("finds tortured phrases and chatbot leftovers", () => {
    const text =
      "We trained a model using counterfeit consciousness and profound learning on the cohort described above. " +
      "Certainly, here is the revised version of the paragraph that was requested by the corresponding author.";
    const kinds = Object.fromEntries(textChecks({ name: "ms.docx", text }).map((f) => [f.kind, f]));
    expect(kinds.tortured.severity).toBe("flag");
    expect(kinds.tortured.table?.rows.map((r) => r[0])).toEqual(expect.arrayContaining(["counterfeit consciousness", "profound learning"]));
    expect(kinds.chatbot.severity).toBe("flag");
  });

  it("rates AI-typical vocabulary only on long texts", () => {
    expect(textChecks({ name: "short", text: "We delve into the intricate realm." })).toEqual([]);
    const plain = textChecks({ name: "plain", text: filler(200) }).find((f) => f.kind === "vocab");
    expect(plain?.severity).toBe("ok");
    const heavy = textChecks({ name: "heavy", text: `${filler(120)} ${"We delve into this pivotal and multifaceted realm. ".repeat(20)}` });
    expect(heavy.find((f) => f.kind === "vocab")?.severity).toBe("look");
  });

  it("reports passages shared with an earlier publication", () => {
    const shared =
      "Cells were lysed in buffer containing fifty millimolar Tris and one percent Triton before the lysates were cleared by centrifugation at four degrees for ten minutes and stored frozen.";
    const found = textChecks({ name: "new.pdf", text: `Our new result is described here in a few words. ${shared}` }, [
      { name: "old.pdf", text: `An unrelated opening sentence from another paper entirely. ${shared} And an ending.` },
    ]).find((f) => f.kind === "overlap");
    expect(found?.severity).toBe("flag");
    expect(found?.list?.[0]).toContain("cells were lysed in buffer");
  });
});

const manuscript = `Title of the paper

Earlier work showed the effect in mice [1,2]. It was later extended to several other species in the field [4-5].
The mechanism was proposed by Rossi in 2019 and has been confirmed many times since then by others [9].

References
1. Rossi A, Bianchi B. A long study of membrane transport in yeast cells under stress. J Cell Biol. 2019;12:1-10. doi:10.1000/jcb.2019.001
2. Verdi C, Neri D. Structural basis of ion channel gating revealed by cryo-electron microscopy. Nature. 2021;590:100-105.
3. Verdi C, Neri D. Structural basis of ion channel gating revealed by cryo-electron microscopy. Nature. 2021;590:100-105.
4. Gallo E. Future perspectives on synthetic chromosome engineering methods. Science. 2091;1:1-2. doi: not available
5. Rossi A. Another paper about membrane transport regulation in plants. Plant Cell. 2018;3:5-9.

Acknowledgements
We thank everyone.`;

describe("reference list", () => {
  const { references, body } = splitReferences(manuscript);

  it("splits the list and reads the metadata", () => {
    expect(references.map((r) => r.n)).toEqual([1, 2, 3, 4, 5]);
    expect(references[0]).toMatchObject({ doi: "10.1000/jcb.2019.001", year: 2019, firstAuthor: "Rossi" });
    expect(references[0].title).toContain("membrane transport in yeast");
    expect(body).not.toContain("Plant Cell");
    expect(splitReferences("No list here.").references).toEqual([]);
  });

  it("reads numbered citations with ranges", () => {
    expect([...citations(body, references).keys()].sort((a, b) => a - b)).toEqual([1, 2, 4, 5, 9]);
  });

  it("finds duplicates, bad years, bad DOIs, uncited and missing references, and self-citation", () => {
    const found = Object.fromEntries(
      referenceListChecks(references, body, { authors: ["Rossi"], currentYear: 2026 }).map((f) => [f.kind, f]),
    );
    expect(found.dupref.detail).toContain("2 and 3");
    expect(found.year.detail).toBe("4 (2091)");
    expect(found.doi.detail).toContain("References 4 ");
    expect(found.uncited.detail).toContain("Numbers: 3.");
    expect(found.overcite).toMatchObject({ severity: "flag" });
    expect(found.overcite.detail).toContain("9");
    expect(found.self.title).toBe("Self-citation: 2 of 5 references (40%)");
    expect(found.self.severity).toBe("look");
  });

  it("matches titles by their longer words", () => {
    expect(titleMatch("Structural basis of ion channel gating", references[1].raw)).toBe(1);
    expect(titleMatch("Quantum error correction below threshold", references[1].raw)).toBe(0);
  });

  it("summarises what the lookups found", () => {
    const refs = references.map((r) => ({ ...r }));
    refs[0].registry = { found: true };
    refs[1].registry = { found: true, retracted: true };
    refs[2].registry = { found: false, doiMismatch: true, title: "A different paper" };
    refs[3].registry = { found: false };
    refs[3].web = { exists: "no" };
    const verdict = referenceVerdicts(refs, { flags: [{ n: 1, issue: "Off topic", detail: "Does not support the claim." }] });
    expect(verdict.severity).toBe("flag");
    expect(verdict.title).toBe(
      "5 references: 1 confirmed, 1 not found, 1 with details that do not match, 1 retracted, 1 could not be confirmed",
    );
    expect(verdict.table?.rows.map((r) => r[2])).toEqual([
      "found in Crossref",
      "retracted",
      "DOI leads to a different paper",
      "not found",
      "not checked",
    ]);
    expect(verdict.assisted).toBe(true);
  });

  it("says so when nothing could be checked", () => {
    expect(referenceVerdicts(references).severity).toBe("error");
  });
});

describe("statistics", () => {
  it("agrees with reference values", () => {
    const a = [5.1, 4.9, 5.6, 5.8, 6.0, 5.2];
    const b = [6.9, 7.1, 6.5, 7.4, 6.8, 7.0];
    const welch = tTest(a, b, true);
    expect(welch.t).toBeCloseTo(-7.05, 2);
    expect(welch.p).toBeLessThan(0.001);
    expect(tTest(a, a).p).toBeCloseTo(1, 6);
    expect(oneWayAnova([a, b, [8, 8.2, 7.9, 8.4, 8.1, 8.3]]).p).toBeLessThan(1e-6);
    expect(mannWhitney(a, b).p).toBeLessThan(0.01);
    expect(chiSquareUpperP(16.92, 9)).toBeCloseTo(0.05, 3);
    expect(binomialUpperTail(10, 10, 0.5)).toBeCloseTo(1 / 1024, 8);
  });
});

describe("summarizeReport", () => {
  it("gives each section a status", () => {
    const s = summarizeReport({
      sections: {
        numbers: { items: [{ severity: "flag", kind: "offset", title: "x" }] },
        text: { items: [{ severity: "look", kind: "vocab", title: "y" }] },
        refs: { items: [], skip: "No reference list found." },
        images: { items: [] },
      },
    });
    expect(s.numbers).toEqual({ status: "flag", flags: 1, looks: 0 });
    expect(s.text.status).toBe("look");
    expect(s.refs.status).toBe("off");
    expect(s.images.status).toBe("ok");
    expect(s.consistency.status).toBe("off");
  });
});
