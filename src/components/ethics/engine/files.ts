/**
 * Reads the uploaded files in the browser: images and PDF pages become
 * canvases, PDFs and Word files give their text, spreadsheets give their cells.
 * Nothing is uploaded.
 */
import { getPdfjs, getUtif, tick } from "./libs";

/** Longest side of the canvases the image comparison works on. */
export const MAX_PIXELS = 1400;
const MAX_PDF_PAGES_RENDERED = 40;
const MAX_ROWS = 20_000;
const MAX_COLS = 400;
const MAX_XML_CHARS = 80_000_000;

export const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff"]);
export const TABLE_EXTENSIONS = new Set(["xlsx", "csv", "tsv"]);

export function extension(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toLowerCase() : "";
}

export function canvasFrom(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const scale = Math.min(1, MAX_PIXELS / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function readImage(file: File): Promise<HTMLCanvasElement[]> {
  const ext = extension(file.name);
  if (ext === "tif" || ext === "tiff") {
    const UTIF = await getUtif();
    const buffer = await file.arrayBuffer();
    const out: HTMLCanvasElement[] = [];
    for (const ifd of UTIF.decode(buffer).slice(0, 8)) {
      UTIF.decodeImage(buffer, ifd);
      const { width, height } = ifd;
      if (!width || !height) continue;
      const rgba = UTIF.toRGBA8(ifd);
      const full = document.createElement("canvas");
      full.width = width;
      full.height = height;
      full.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
      out.push(canvasFrom(full, width, height));
    }
    return out;
  }
  const bitmap = await createImageBitmap(file);
  const canvas = canvasFrom(bitmap, bitmap.width, bitmap.height);
  bitmap.close();
  return [canvas];
}

export interface PdfPageImage {
  canvas: HTMLCanvasElement;
  page: number;
  /** Characters of text on the page; text-heavy pages are not figures. */
  chars: number;
  /** Share of the page that is not white. */
  ink: number;
}

function inkShare(canvas: HTMLCanvasElement): number {
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let inked = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 64) {
    total++;
    if (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235) inked++;
  }
  return total ? inked / total : 0;
}

export async function readPdf(file: File, renderPages: boolean): Promise<{ text: string; pages: PdfPageImage[] }> {
  const pdfjs = await getPdfjs();
  // isEvalSupported off: fonts in an untrusted PDF must never be compiled to code.
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const lines: string[] = [];
  const pages: PdfPageImage[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = content.items.filter((it) => it.str);
      const rows = new Map<number, typeof items>();
      for (const it of items) {
        const y = Math.round(it.transform[5]);
        let key = y;
        for (const k of rows.keys()) {
          if (Math.abs(k - y) < 3) {
            key = k;
            break;
          }
        }
        const row = rows.get(key);
        if (row) row.push(it);
        else rows.set(key, [it]);
      }
      for (const y of [...rows.keys()].sort((a, b) => b - a)) {
        const row = rows.get(y)!.sort((a, b) => a.transform[4] - b.transform[4]);
        lines.push(row.map((i) => i.str).join(" ").replace(/\s+/g, " ").trim());
      }
      lines.push("");
      if (renderPages && p <= MAX_PDF_PAGES_RENDERED) {
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(2.5, MAX_PIXELS / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        // Paint over the text so letters and labels do not count as repeated image content.
        let chars = 0;
        ctx.fillStyle = "#fff";
        for (const it of items) {
          if (!it.str!.trim()) continue;
          chars += it.str!.length;
          const t = pdfjs.Util.transform(viewport.transform, it.transform);
          const fontHeight = Math.hypot(t[2], t[3]);
          ctx.fillRect(t[4] - 1, t[5] - fontHeight - 1, it.width * scale + 2, fontHeight * 1.3 + 2);
        }
        pages.push({ canvas, page: p, chars, ink: inkShare(canvas) });
      }
      await tick();
    }
  } finally {
    void doc.destroy();
  }
  return { text: lines.join("\n"), pages };
}

type Zip = import("jszip");

async function openZip(file: File): Promise<Zip> {
  const JSZip = (await import("jszip")).default;
  return JSZip.loadAsync(await file.arrayBuffer());
}

async function xml(zip: Zip, path: string): Promise<Document | null> {
  const entry = zip.file(path);
  if (!entry) return null;
  const text = await entry.async("string");
  if (text.length > MAX_XML_CHARS) throw new Error("The file is too large to read in the browser");
  return new DOMParser().parseFromString(text, "application/xml");
}

/** Text and embedded pictures of a Word file. */
export async function readDocx(file: File): Promise<{ text: string; images: HTMLCanvasElement[] }> {
  const zip = await openZip(file);
  const doc = await xml(zip, "word/document.xml");
  if (!doc) throw new Error("Not a Word .docx file");
  const paragraphs: string[] = [];
  for (const p of Array.from(doc.getElementsByTagName("w:p"))) {
    let line = "";
    const walk = (node: Element) => {
      for (const child of Array.from(node.children)) {
        if (child.tagName === "w:t") line += child.textContent ?? "";
        else if (child.tagName === "w:tab") line += "\t";
        else if (child.tagName === "w:br" || child.tagName === "w:cr") line += "\n";
        else if (child.tagName !== "w:del" && child.tagName !== "w:p") walk(child);
      }
    };
    walk(p);
    paragraphs.push(line);
  }
  const images: HTMLCanvasElement[] = [];
  const media = zip.file(/^word\/media\/[^/]+\.(png|jpe?g|gif|bmp|webp)$/i).slice(0, 40);
  for (const entry of media) {
    try {
      const bitmap = await createImageBitmap(await entry.async("blob"));
      if (bitmap.width >= 200 && bitmap.height >= 150) images.push(canvasFrom(bitmap, bitmap.width, bitmap.height));
      bitmap.close();
    } catch {
      // A picture the browser cannot decode (EMF, WMF) is left out.
    }
  }
  return { text: paragraphs.join("\n"), images };
}

export interface Sheet {
  sheet: string;
  rows: string[][];
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const code = ch.charCodeAt(0);
    if (code < 65 || code > 90) break;
    n = n * 26 + (code - 64);
  }
  return n - 1;
}

/** Numbers as Excel shows them at full precision (15 significant digits), without float noise. */
function numberText(raw: string): string {
  const value = Number(raw);
  return Number.isFinite(value) ? String(Number(value.toPrecision(15))) : raw;
}

function richText(node: Element): string {
  let out = "";
  for (const t of Array.from(node.getElementsByTagName("t"))) {
    if (t.parentElement?.tagName !== "rPh") out += t.textContent ?? "";
  }
  return out;
}

/** The cells of every sheet of an .xlsx workbook, read straight from its XML. */
export async function readXlsx(file: File): Promise<Sheet[]> {
  const zip = await openZip(file);
  const workbook = await xml(zip, "xl/workbook.xml");
  if (!workbook) throw new Error("Not an Excel .xlsx file (older .xls files: save as .xlsx or CSV first)");
  const rels = await xml(zip, "xl/_rels/workbook.xml.rels");
  const targets = new Map<string, string>();
  for (const rel of Array.from(rels?.getElementsByTagName("Relationship") ?? [])) {
    const target = rel.getAttribute("Target") ?? "";
    targets.set(rel.getAttribute("Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const sharedDoc = await xml(zip, "xl/sharedStrings.xml");
  const shared = Array.from(sharedDoc?.getElementsByTagName("si") ?? []).map(richText);

  const sheets: Sheet[] = [];
  for (const sheet of Array.from(workbook.getElementsByTagName("sheet")).slice(0, 60)) {
    const name = sheet.getAttribute("name") ?? "";
    const path = targets.get(sheet.getAttribute("r:id") ?? "");
    const doc = path && /worksheets\//.test(path) ? await xml(zip, path) : null;
    const rows: string[][] = [];
    for (const row of Array.from(doc?.getElementsByTagName("row") ?? [])) {
      const r = Number(row.getAttribute("r") ?? rows.length + 1) - 1;
      if (r >= MAX_ROWS) break;
      while (rows.length <= r) rows.push([]);
      let next = 0;
      for (const c of Array.from(row.getElementsByTagName("c"))) {
        const ref = c.getAttribute("r");
        const col = ref ? columnIndex(ref) : next;
        next = col + 1;
        if (col < 0 || col >= MAX_COLS) continue;
        const type = c.getAttribute("t");
        const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
        let value = "";
        if (type === "s") value = shared[Number(v)] ?? "";
        else if (type === "inlineStr") value = richText(c);
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        else if (type === "str" || type === "e") value = v;
        else value = v === "" ? "" : numberText(v);
        const cells = rows[r];
        while (cells.length < col) cells.push("");
        cells[col] = value;
      }
    }
    sheets.push({ sheet: name, rows });
    await tick();
  }
  return sheets;
}
