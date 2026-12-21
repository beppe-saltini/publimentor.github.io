/**
 * Loads the large browser libraries of the Ethics checks on first use, from
 * /vendor/ethics (copied there by scripts/copy-ethics-vendor.js): pdf.js for
 * PDFs, UTIF for TIFF images and OpenCV for the image comparison.
 */

const BASE = "/vendor/ethics/";
const loading = new Map<string, Promise<void>>();

function loadScript(file: string, module = false): Promise<void> {
  let promise = loading.get(file);
  if (!promise) {
    promise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = BASE + file;
      if (module) script.type = "module";
      else script.async = false;
      script.onload = () => resolve();
      script.onerror = () => {
        loading.delete(file);
        reject(new Error(`Could not load ${file}`));
      };
      document.head.appendChild(script);
    });
    loading.set(file, promise);
  }
  return promise;
}

export interface PdfTextItem {
  str?: string;
  transform: number[];
  width: number;
}
export interface PdfViewport {
  width: number;
  height: number;
  transform: number[];
}
export interface PdfPage {
  getTextContent(): Promise<{ items: PdfTextItem[] }>;
  getViewport(options: { scale: number }): PdfViewport;
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }): { promise: Promise<void> };
}
export interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
  destroy(): Promise<void>;
}
export interface PdfJs {
  getDocument(source: { data: Uint8Array; isEvalSupported: boolean }): { promise: Promise<PdfDocument> };
  Util: { transform(a: number[], b: number[]): number[] };
}

export interface Utif {
  decode(buffer: ArrayBuffer): Array<{ width: number; height: number }>;
  decodeImage(buffer: ArrayBuffer, ifd: object): void;
  toRGBA8(ifd: object): Uint8Array;
}

/** OpenCV.js has no usable type definitions; its objects are used as-is. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OpenCV = any;

declare global {
  interface Window {
    __ethicsPdfjs?: PdfJs;
    UTIF?: Utif;
    cv?: OpenCV;
  }
}

export async function getPdfjs(): Promise<PdfJs> {
  await loadScript("pdf-loader.mjs", true);
  if (!window.__ethicsPdfjs) throw new Error("The PDF reader did not start");
  return window.__ethicsPdfjs;
}

export async function getUtif(): Promise<Utif> {
  await loadScript("pako_inflate.min.js");
  await loadScript("utif.js");
  if (!window.UTIF) throw new Error("The TIFF reader did not start");
  return window.UTIF;
}

let cvReady: Promise<{ cv: OpenCV }> | null = null;

/**
 * The OpenCV module is "thenable": resolving a promise with it never settles,
 * so it travels wrapped in an object.
 */
export function getOpenCV(): Promise<{ cv: OpenCV }> {
  if (!cvReady) {
    cvReady = loadScript("opencv.js").then(
      () =>
        new Promise<{ cv: OpenCV }>((resolve, reject) => {
          const started = Date.now();
          const wait = () => {
            const cv = window.cv;
            if (cv && cv.Mat && cv.ORB) return resolve({ cv });
            if (Date.now() - started > 90_000) return reject(new Error("The image engine did not start"));
            setTimeout(wait, 100);
          };
          wait();
        }),
    );
    cvReady.catch(() => {
      cvReady = null;
    });
  }
  return cvReady;
}

/** Lets the page repaint between long synchronous steps. */
export function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
