/** Upload slots and the six checks, with the wording shown on the page. */
import type { CheckId, EthicsMode, FileRole } from "@/lib/ethics/types";

export interface Slot {
  id: FileRole;
  accept: string;
  kinds: string;
  label: Record<EthicsMode, string>;
  help: Record<EthicsMode, string>;
}

export const SLOTS: Slot[] = [
  {
    id: "ms",
    accept: ".pdf,.docx,.txt,.md",
    kinds: "PDF, Word or plain text",
    label: { pre: "Manuscript", inv: "Published article" },
    help: {
      pre: "The full text with references. A PDF also lets the figures inside it be checked.",
      inv: "The article as published, as a PDF with figures.",
    },
  },
  {
    id: "fig",
    accept: ".png,.jpg,.jpeg,.tif,.tiff,.gif,.webp,.bmp,.pdf",
    kinds: "Images or PDF",
    label: { pre: "Main figures", inv: "Published figures" },
    help: {
      pre: "One file per figure, at the highest resolution you have.",
      inv: "High-resolution figure files, if the journal holds them.",
    },
  },
  {
    id: "src",
    accept: ".xlsx,.csv,.tsv,.txt",
    kinds: "Excel (.xlsx) or CSV",
    label: { pre: "Source data", inv: "Published source data" },
    help: {
      pre: "The source data files for the main figures.",
      inv: "The source data files as published with the article.",
    },
  },
  {
    id: "sup",
    accept: ".xlsx,.csv,.tsv,.pdf,.png,.jpg,.jpeg,.tif,.tiff,.docx",
    kinds: "Data, images or PDF",
    label: { pre: "Supplementary data and figures", inv: "Published supplementary files" },
    help: {
      pre: "Extended Data, Supplementary Figures and their data.",
      inv: "Extended Data, Supplementary Figures and their data, as published.",
    },
  },
  {
    id: "raw",
    accept: ".xlsx,.csv,.tsv,.txt,.png,.jpg,.jpeg,.tif,.tiff,.pdf",
    kinds: "Data, images or PDF",
    label: { pre: "Raw data and original images (optional)", inv: "Raw data and original images supplied by the authors" },
    help: {
      pre: "Instrument exports, counts and unprocessed images. Each published value and panel is traced back to them.",
      inv: "What the authors sent during the investigation. Each published value and panel is traced back to it.",
    },
  },
  {
    id: "prior",
    accept: ".pdf,.png,.jpg,.jpeg,.tif,.tiff",
    kinds: "PDF or images",
    label: { pre: "Earlier publications to compare against", inv: "Earlier publications to compare against" },
    help: {
      pre: "PDFs of the group’s earlier papers, or papers a figure may come from. Figures and text are compared with them.",
      inv: "PDFs of the group’s earlier papers, or papers a figure may come from. Figures and text are compared with them.",
    },
  },
];

export const CHECKS: Array<{ id: CheckId; name: string; what: string }> = [
  {
    id: "consistency",
    name: "Source data against figures",
    what: "Compares the source data with the supplementary data and, with the assisted checks, with what each figure shows: bar heights, n, error bars and P values. With raw data it traces every published value back to it.",
  },
  {
    id: "images",
    name: "Figure integrity",
    what: "Looks for the same image content twice: duplicated or overlapping panels, regions reused within a panel, and copies that were rotated, mirrored or shown at another magnification. Shows each match as an overlay.",
  },
  {
    id: "reuse",
    name: "Reuse of published figures",
    what: "Compares every figure with the earlier publications you add. It cannot search the whole literature for images; with web search on, it lists the authors’ earlier papers to add.",
  },
  {
    id: "numbers",
    name: "Numerical patterns in the data",
    what: "Columns that differ by a constant, copied or re-sorted blocks, the same data with a few values changed, a decimal place stuck on one digit, and uneven last digits.",
  },
  {
    id: "text",
    name: "Text: AI traces, plagiarism, tortured phrases",
    what: "Tortured phrases and chatbot leftovers by fixed lists; recycled text against the earlier publications; with the assisted checks, AI-style passages and a web search for copied sentences.",
  },
  {
    id: "refs",
    name: "References",
    what: "Looks every reference up in Crossref: whether it exists, whether the DOI leads to the cited paper, whether it was retracted. With the assisted checks, a web search for the rest and whether each is cited appropriately.",
  },
];

export const MODE_LABEL: Record<EthicsMode, string> = {
  pre: "Before submission or a correction",
  inv: "An investigation: raw data against the published paper",
};

export function fileSize(bytes: number): string {
  return bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
