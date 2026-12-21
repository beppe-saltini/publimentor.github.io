/**
 * Evidence for an image match: the matched region of one image aligned onto
 * the other, how well the pixels agree, and the pictures shown in the report.
 */
import type { FileRole } from "@/lib/ethics/types";

export interface Features {
  xs: Float32Array;
  ys: Float32Array;
  des: { delete(): void };
  n: number;
  mirrored: boolean;
}

export interface EngineImage {
  canvas: HTMLCanvasElement;
  label: string;
  role: FileRole;
  file: string;
  w?: number;
  h?: number;
  features?: Features;
  mirroredFeatures?: Features;
}

/** z_a = (m0 + i·m1)·z_b + (m2 + i·m3): rotation, scale and shift. */
export type Similarity = [number, number, number, number];
export type Box = [number, number, number, number];

export interface RegionMatch {
  M: Similarity;
  mirrored: boolean;
  n: number;
  scale: number;
  angle: number;
  boxA: Box;
  boxB: Box;
  /** Scale relative to the strongest match between two files (resolution differences cancel out). */
  relativeScale?: number;
}

export interface Overlay {
  ncc: number;
  white: number;
  std: number;
  a: HTMLCanvasElement;
  b: HTMLCanvasElement;
  diff: HTMLCanvasElement;
  blend: HTMLCanvasElement;
}

function newCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Draws B, transformed into A's frame, over the matched region of A and measures the agreement. */
export function overlay(A: EngineImage, B: EngineImage, match: RegionMatch): Overlay | null {
  const pad = 12;
  const x0 = Math.max(0, Math.floor(match.boxA[0] - pad));
  const y0 = Math.max(0, Math.floor(match.boxA[1] - pad));
  const x1 = Math.min(A.canvas.width, Math.ceil(match.boxA[2] + pad));
  const y1 = Math.min(A.canvas.height, Math.ceil(match.boxA[3] + pad));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 8 || h < 8) return null;
  let source = B.canvas;
  if (match.mirrored) {
    source = newCanvas(B.canvas.width, B.canvas.height);
    const fx = source.getContext("2d")!;
    fx.translate(source.width, 0);
    fx.scale(-1, 1);
    fx.drawImage(B.canvas, 0, 0);
  }
  const warped = newCanvas(w, h);
  const wx = warped.getContext("2d", { willReadFrequently: true })!;
  const M = match.M;
  wx.setTransform(M[0], M[1], -M[1], M[0], M[2] - x0, M[3] - y0);
  wx.drawImage(source, 0, 0);
  wx.setTransform(1, 0, 0, 1, 0, 0);
  const region = newCanvas(w, h);
  const rx = region.getContext("2d", { willReadFrequently: true })!;
  rx.drawImage(A.canvas, x0, y0, w, h, 0, 0, w, h);
  const da = rx.getImageData(0, 0, w, h).data;
  const db = wx.getImageData(0, 0, w, h).data;

  let n = 0;
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  let white = 0;
  for (let i = 0; i < da.length; i += 4) {
    if (db[i + 3] < 250) continue;
    const ga = (da[i] + da[i + 1] + da[i + 2]) / 3;
    const gb = (db[i] + db[i + 1] + db[i + 2]) / 3;
    n++;
    sa += ga;
    sb += gb;
    saa += ga * ga;
    sbb += gb * gb;
    sab += ga * gb;
    if (ga > 235) white++;
  }
  if (n < 64) return null;
  const va = saa / n - (sa / n) ** 2;
  const vb = sbb / n - (sb / n) ** 2;
  const ncc = (sab / n - (sa / n) * (sb / n)) / Math.sqrt(Math.max(1e-9, va * vb));

  // Difference: white where the two agree, dark where they differ.
  const diff = newCanvas(w, h);
  const dx = diff.getContext("2d")!;
  const dd = dx.createImageData(w, h);
  // Overlay: A in the red channel and B in the blue one, grey where identical.
  const blend = newCanvas(w, h);
  const bx = blend.getContext("2d")!;
  const bd = bx.createImageData(w, h);
  for (let i = 0; i < da.length; i += 4) {
    const covered = db[i + 3] >= 250;
    const ga = (da[i] + da[i + 1] + da[i + 2]) / 3;
    const gb = covered ? (db[i] + db[i + 1] + db[i + 2]) / 3 : 255;
    const v = 255 - Math.min(255, covered ? Math.abs(ga - gb) * 3 : 0);
    dd.data[i] = dd.data[i + 1] = dd.data[i + 2] = v;
    dd.data[i + 3] = 255;
    bd.data[i] = ga;
    bd.data[i + 1] = (ga + gb) / 2;
    bd.data[i + 2] = gb;
    bd.data[i + 3] = 255;
  }
  dx.putImageData(dd, 0, 0);
  bx.putImageData(bd, 0, 0);
  return { ncc, white: white / n, std: Math.sqrt(Math.max(0, va)), a: region, b: warped, diff, blend };
}

/** The whole image, small, with the matched regions outlined. */
export function marked(image: EngineImage, boxes: Box[]): HTMLCanvasElement {
  const scale = Math.min(1, 420 / Math.max(image.canvas.width, image.canvas.height));
  const canvas = newCanvas(Math.round(image.canvas.width * scale), Math.round(image.canvas.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image.canvas, 0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 3;
  boxes.forEach((b, i) => {
    ctx.strokeStyle = i ? "#d4380d" : "#1d5bb8";
    ctx.strokeRect(b[0] * scale, b[1] * scale, (b[2] - b[0]) * scale, (b[3] - b[1]) * scale);
  });
  return canvas;
}

/** A JPEG data URL no larger than `max` pixels on its longest side. */
export function toJpegDataUrl(canvas: HTMLCanvasElement, max = 360, quality = 0.8): string {
  const scale = Math.min(1, max / Math.max(canvas.width, canvas.height));
  const out = newCanvas(Math.max(1, Math.round(canvas.width * scale)), Math.max(1, Math.round(canvas.height * scale)));
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out.toDataURL("image/jpeg", quality);
}
