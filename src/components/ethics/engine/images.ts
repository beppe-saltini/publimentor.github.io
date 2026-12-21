/**
 * Image checks: finds the same image content twice, inside one figure, between
 * figures, against supplied originals and against earlier publications, also
 * when the copy was rotated, mirrored or shown at another magnification.
 *
 * Method: ORB features, brute-force matching with a ratio test, a similarity
 * transform fitted by RANSAC, then the matched region is aligned and compared
 * pixel by pixel. Each finding carries the evidence pictures.
 */
import type { Finding, FindingPicture } from "@/lib/ethics/types";
import {
  marked,
  overlay,
  toJpegDataUrl,
  type Box,
  type EngineImage,
  type Features,
  type Overlay,
  type RegionMatch,
  type Similarity,
} from "./image-evidence";
import { getOpenCV, tick, type OpenCV } from "./libs";

export { toJpegDataUrl, type EngineImage };

/** [ax, ay, bx, by]: a point in image A and its match in image B. */
type Match = [number, number, number, number];

export interface ImageFinding extends Finding {
  kind: "self" | "dup" | "reuse" | "traced" | "same";
  /** Label of the published figure, for the tracing summary. */
  figure: string;
}

const MAX_FINDINGS_WITH_PICTURES = 24;

function detect(cv: OpenCV, orb: OpenCV, gray: OpenCV, mirrored: boolean): Features {
  const keypoints = new cv.KeyPointVector();
  const des = new cv.Mat();
  const mask = new cv.Mat();
  orb.detectAndCompute(gray, mask, keypoints, des);
  mask.delete();
  const n = keypoints.size();
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = keypoints.get(i);
    xs[i] = k.pt.x;
    ys[i] = k.pt.y;
  }
  keypoints.delete();
  return { xs, ys, des, n, mirrored };
}

async function computeFeatures(cv: OpenCV, images: EngineImage[], onStage: (text: string, fraction: number) => void): Promise<void> {
  const orb = new cv.ORB(2500);
  try {
    for (let i = 0; i < images.length; i++) {
      const im = images[i];
      onStage(`Finding features in ${im.label}`, i / images.length);
      const ctx = im.canvas.getContext("2d", { willReadFrequently: true })!;
      const src = cv.matFromImageData(ctx.getImageData(0, 0, im.canvas.width, im.canvas.height));
      const gray = new cv.Mat();
      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      src.delete();
      im.w = gray.cols;
      im.h = gray.rows;
      im.features = detect(cv, orb, gray, false);
      const flipped = new cv.Mat();
      cv.flip(gray, flipped, 1);
      im.mirroredFeatures = detect(cv, orb, flipped, true);
      flipped.delete();
      gray.delete();
      await tick();
    }
  } finally {
    orb.delete();
  }
}

function freeFeatures(images: EngineImage[]): void {
  for (const im of images) {
    im.features?.des.delete();
    im.mirroredFeatures?.des.delete();
    im.features = im.mirroredFeatures = undefined;
  }
}

function knn(cv: OpenCV, a: Features, b: Features, self: boolean): Match[] {
  const out: Match[] = [];
  if (a.n < 10 || b.n < 10) return out;
  const matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
  const result = new cv.DMatchVectorVector();
  matcher.knnMatch(a.des, b.des, result, self ? 3 : 2);
  for (let i = 0; i < result.size(); i++) {
    const row = result.get(i);
    const ms: Array<{ queryIdx: number; trainIdx: number; distance: number }> = [];
    for (let j = 0; j < row.size(); j++) {
      const m = row.get(j);
      if (self && m.trainIdx === m.queryIdx) continue;
      ms.push(m);
    }
    if (ms.length >= 2 && ms[0].distance <= 60 && ms[0].distance < 0.8 * ms[1].distance) {
      const ax = a.xs[ms[0].queryIdx];
      const ay = a.ys[ms[0].queryIdx];
      const bx = b.xs[ms[0].trainIdx];
      const by = b.ys[ms[0].trainIdx];
      if (!self || Math.hypot(ax - bx, ay - by) > 24) out.push([ax, ay, bx, by]);
    }
    row.delete();
  }
  result.delete();
  matcher.delete();
  return out;
}

function fitTwo(p: Match, q: Match): Similarity | null {
  const bx = q[2] - p[2];
  const by = q[3] - p[3];
  const ax = q[0] - p[0];
  const ay = q[1] - p[1];
  const d = bx * bx + by * by;
  if (d < 16) return null;
  const re = (ax * bx + ay * by) / d;
  const im = (ay * bx - ax * by) / d;
  return [re, im, p[0] - (re * p[2] - im * p[3]), p[1] - (im * p[2] + re * p[3])];
}

function apply(M: Similarity, x: number, y: number): [number, number] {
  return [M[0] * x - M[1] * y + M[2], M[1] * x + M[0] * y + M[3]];
}

function leastSquares(points: Match[]): Similarity | null {
  const n = points.length;
  let ux = 0;
  let uy = 0;
  let mx = 0;
  let my = 0;
  for (const p of points) {
    ux += p[0];
    uy += p[1];
    mx += p[2];
    my += p[3];
  }
  ux /= n;
  uy /= n;
  mx /= n;
  my /= n;
  let sxx = 0;
  let a = 0;
  let b = 0;
  for (const p of points) {
    const bx = p[2] - mx;
    const by = p[3] - my;
    const ax = p[0] - ux;
    const ay = p[1] - uy;
    sxx += bx * bx + by * by;
    a += ax * bx + ay * by;
    b += ay * bx - ax * by;
  }
  if (sxx < 1e-9) return null;
  const re = a / sxx;
  const im = b / sxx;
  return [re, im, ux - (re * mx - im * my), uy - (im * mx + re * my)];
}

/** Similarity transform fitted by RANSAC on two-point samples. */
function ransac(matches: Match[], iterations: number, tolerance: number): { M: Similarity; inliers: number[] } | null {
  let best: Similarity | null = null;
  let bestInliers: number[] = [];
  for (let it = 0; it < iterations; it++) {
    const i = Math.floor(Math.random() * matches.length);
    const j = Math.floor(Math.random() * matches.length);
    if (i === j) continue;
    const M = fitTwo(matches[i], matches[j]);
    if (!M) continue;
    const scale = Math.hypot(M[0], M[1]);
    if (scale < 0.25 || scale > 4) continue;
    const inliers: number[] = [];
    for (let k = 0; k < matches.length; k++) {
      const p = apply(M, matches[k][2], matches[k][3]);
      if (Math.hypot(p[0] - matches[k][0], p[1] - matches[k][1]) < tolerance) inliers.push(k);
    }
    if (inliers.length > bestInliers.length) {
      bestInliers = inliers;
      best = M;
    }
  }
  if (!best || bestInliers.length < 4) return null;
  return { M: leastSquares(bestInliers.map((k) => matches[k])) ?? best, inliers: bestInliers };
}

function boundingBox(points: Array<[number, number]>): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

function findMatches(cv: OpenCV, A: EngineImage, B: EngineImage): RegionMatch[] {
  const self = A === B;
  const found: RegionMatch[] = [];
  const width = A.w ?? A.canvas.width;
  const widthB = B.w ?? B.canvas.width;
  for (const target of [B.features, B.mirroredFeatures]) {
    if (!A.features || !target) continue;
    let matches = knn(cv, A.features, target, self && !target.mirrored);
    if (self && target.mirrored) {
      // A point matching its own mirror image is the same point, not a copy.
      matches = matches.filter((m) => Math.hypot(m[0] - (width - 1 - m[2]), m[1] - m[3]) > 24);
    }
    for (let round = 0; round < 4 && matches.length >= 12; round++) {
      const fit = ransac(matches, 600, Math.max(4, width / 300));
      if (!fit || fit.inliers.length < 12) break;
      const inliers = fit.inliers.map((k) => matches[k]);
      const used = new Set(fit.inliers);
      matches = matches.filter((_m, i) => !used.has(i));
      const M = fit.M;
      const scale = Math.hypot(M[0], M[1]);
      const angle = (Math.atan2(M[1], M[0]) * 180) / Math.PI;
      if (self && !target.mirrored && Math.abs(scale - 1) < 0.02 && Math.abs(angle) < 1 && Math.hypot(M[2], M[3]) < 20) continue;
      const boxA = boundingBox(inliers.map((p) => [p[0], p[1]]));
      let boxB = boundingBox(inliers.map((p) => [p[2], p[3]]));
      // Back to the coordinates of the image as uploaded.
      if (target.mirrored) boxB = [widthB - 1 - boxB[2], boxB[1], widthB - 1 - boxB[0], boxB[3]];
      if (boxA[2] - boxA[0] < 30 || boxA[3] - boxA[1] < 30 || boxB[2] - boxB[0] < 30 * scale || boxB[3] - boxB[1] < 30 * scale) continue;
      if (self) {
        // The same pair is found in both directions; keep one.
        if (boxA[0] + boxA[1] > boxB[0] + boxB[1]) continue;
        const overlap =
          Math.max(0, Math.min(boxA[2], boxB[2]) - Math.max(boxA[0], boxB[0])) *
          Math.max(0, Math.min(boxA[3], boxB[3]) - Math.max(boxA[1], boxB[1]));
        if (!target.mirrored && overlap > 0.5 * (boxA[2] - boxA[0]) * (boxA[3] - boxA[1])) continue;
      }
      found.push({ M, mirrored: target.mirrored, n: inliers.length, scale, angle, boxA, boxB });
    }
  }
  return found;
}

function describe(A: EngineImage, B: EngineImage, match: RegionMatch, ov: Overlay, withPictures: boolean): ImageFinding {
  const self = A === B;
  const how: string[] = [];
  if (match.mirrored) how.push("mirrored");
  if (Math.abs(match.angle) >= 2) {
    const angle = Math.round(((match.angle % 360) + 360) % 360);
    how.push(`rotated ${Math.min(angle, 360 - angle)}°`);
  }
  const scale = match.relativeScale ?? match.scale;
  if (Math.abs(scale - 1) >= 0.06) how.push(`scaled ${(scale >= 1 ? scale : 1 / scale).toFixed(2)}× (a different magnification or crop)`);
  const lineArt = ov.white > 0.6;
  const altered = how.length ? `, ${how.join(", ")}` : "";

  let kind: Exclude<ImageFinding["kind"], "same">;
  let severity: Finding["severity"] = lineArt ? "look" : "flag";
  let title: string;
  let detail: string;
  let figure = A.label;
  if (A.role === "prior" || B.role === "prior") {
    const prior = A.role === "prior" ? A : B;
    const current = prior === A ? B : A;
    kind = "reuse";
    figure = current.label;
    title = `${current.label} matches a figure in ${prior.label}`;
    detail =
      "The same image content appears in an earlier publication. Reuse needs a citation and, where the earlier journal holds copyright, permission; presented as a new experiment it is duplication.";
  } else if ((A.role === "raw") !== (B.role === "raw")) {
    const original = A.role === "raw" ? A : B;
    const published = original === A ? B : A;
    kind = "traced";
    severity = "ok";
    figure = published.label;
    title = `${published.label} traced to the original ${original.label}`;
    detail = `The published content matches a supplied original${how.length ? ` after it was ${how.join(", ")}` : ""}.`;
  } else if (self) {
    kind = "self";
    title = `Region repeated inside ${A.label}`;
    detail = `Two areas of the same figure show the same image content${altered}. Across two panels this is panel reuse; inside one panel it can be cloning. Check whether the panels are labelled as the same sample.`;
  } else {
    kind = "dup";
    title = `Same image content in ${A.label} and ${B.label}`;
    detail = `Two figures share image content${altered}. Partly overlapping fields of view count too. Check that the two panels are meant to show the same sample.`;
  }
  if (lineArt && severity !== "ok") {
    detail += " The matching area is mostly blank or line art, so it may be a repeated label, axis or plot element; look before acting on it.";
  }

  const pictures: FindingPicture[] = [];
  if (withPictures) {
    const add = (canvas: HTMLCanvasElement, label: string, max = 300) => pictures.push({ label, dataUrl: toJpegDataUrl(canvas, max) });
    add(marked(A, self ? [match.boxA, match.boxB] : [match.boxA]), A.label, 420);
    if (!self) add(marked(B, [match.boxB]), B.label, 420);
    add(ov.a, `Region in ${A.label}`);
    add(ov.b, `Matching region, aligned${how.length ? ` (${how.join(", ")})` : ""}`);
    add(ov.blend, "Overlay: grey where identical, coloured where they differ");
    add(ov.diff, "Difference: white where identical");
  }
  return {
    severity,
    kind,
    figure,
    title,
    where: A.label + (self ? "" : ` · ${B.label}`),
    detail,
    stats: `Matched features: ${match.n} · pixel correlation after alignment: ${ov.ncc.toFixed(2)}`,
    pictures: pictures.length ? pictures : undefined,
  };
}

interface Kept {
  A: EngineImage;
  B: EngineImage;
  match: RegionMatch;
  ov: Overlay;
}

const PUBLISHED_ROLES = new Set(["ms", "fig", "sup"]);
const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const inside = (inner: Box, outer: Box, slack = 12) =>
  inner[0] >= outer[0] - slack && inner[1] >= outer[1] - slack && inner[2] <= outer[2] + slack && inner[3] <= outer[3] + slack;

/**
 * A figure is often uploaded twice: as its own file and inside the manuscript.
 * The two copies match each other completely, and every finding in one shows
 * up again in the other. The copy that sits inside a larger image (or, between
 * two whole copies, the one from the manuscript) is set aside: the pair is
 * reported once as "the same picture" and findings that lie inside the copy
 * are kept only for the original.
 */
function withoutRepeats(kept: Kept[]): { findings: Kept[]; samePicture: Array<{ copy: EngineImage; original: EngineImage }> } {
  const copies = new Map<EngineImage, { original: EngineImage; region: Box }>();
  const aliasMatches = new Set<Kept>();
  for (const k of kept) {
    if (k.A === k.B || !PUBLISHED_ROLES.has(k.A.role) || !PUBLISHED_ROLES.has(k.B.role)) continue;
    const scale = k.match.relativeScale ?? k.match.scale;
    if (k.match.mirrored || Math.abs(k.match.angle) >= 2 || Math.abs(scale - 1) >= 0.06 || k.ov.ncc < 0.9) continue;
    const coverA = area(k.match.boxA) / (k.A.canvas.width * k.A.canvas.height);
    const coverB = area(k.match.boxB) / (k.B.canvas.width * k.B.canvas.height);
    if (coverA < 0.6 && coverB < 0.6) continue;
    // The image that is wholly covered is the original; the other one contains a copy of it.
    const aIsWhole = coverA >= 0.6 && (coverB < 0.6 || k.A.role === "fig" || k.B.role === "ms");
    const original = aIsWhole ? k.A : k.B;
    const copy = aIsWhole ? k.B : k.A;
    aliasMatches.add(k);
    if (!copies.has(copy) && !copies.has(original)) copies.set(copy, { original, region: aIsWhole ? k.match.boxB : k.match.boxA });
  }
  const findings = kept.filter((k) => {
    if (aliasMatches.has(k)) return false;
    const a = copies.get(k.A);
    const b = copies.get(k.B);
    if (k.A === k.B) return !(a && inside(k.match.boxA, a.region) && inside(k.match.boxB, a.region));
    if (a && inside(k.match.boxA, a.region)) return false;
    if (b && inside(k.match.boxB, b.region)) return false;
    return true;
  });
  return { findings, samePicture: [...copies.entries()].map(([copy, { original }]) => ({ copy, original })) };
}

export async function imageChecks(images: EngineImage[], onStage: (text: string, fraction: number) => void): Promise<ImageFinding[]> {
  onStage("Loading the image engine (about 10 MB, once)", 0);
  const { cv } = await getOpenCV();
  const kept: Kept[] = [];
  try {
    await computeFeatures(cv, images, (text, f) => onStage(text, 0.05 + 0.3 * f));
    const pairs: Array<[number, number]> = [];
    for (let i = 0; i < images.length; i++) {
      for (let j = i; j < images.length; j++) {
        // Earlier publications are compared with the submission, not with each other; the same goes for originals.
        if (images[i].role === "prior" && images[j].role === "prior") continue;
        if (images[i].role === "raw" && images[j].role === "raw" && i !== j) continue;
        pairs.push([i, j]);
      }
    }
    for (let p = 0; p < pairs.length; p++) {
      const A = images[pairs[p][0]];
      const B = images[pairs[p][1]];
      if (p % 4 === 0) {
        onStage(`Comparing ${A.label} with ${B.label}`, 0.35 + 0.65 * (p / pairs.length));
        await tick();
      }
      const here: typeof kept = [];
      for (const match of findMatches(cv, A, B)) {
        const ov = overlay(A, B, match);
        if (ov && ov.ncc >= 0.55 && ov.std >= 6) here.push({ A, B, match, ov });
      }
      if (A !== B && here.length) {
        // Between two files a scale difference is usually just resolution.
        const base = here.reduce((best, k) => (k.match.n > best.match.n ? k : best)).match.scale;
        for (const k of here) k.match.relativeScale = k.match.scale / base;
      }
      kept.push(...here);
    }
  } finally {
    freeFeatures(images);
  }
  const { findings: unique, samePicture } = withoutRepeats(kept);
  unique.sort((x, y) => y.match.n - x.match.n);
  let pictured = 0;
  const notes: ImageFinding[] = samePicture.map(({ copy, original }) => ({
    severity: "ok",
    kind: "same",
    figure: copy.label,
    title: `${copy.label} is the same picture as ${original.label}`,
    where: `${copy.label} · ${original.label}`,
    detail: "The same figure was uploaded twice (for example inside the manuscript and as a figure file), so it was checked once.",
  }));
  return notes.concat(unique.map((k) => {
    const traced = (k.A.role === "raw") !== (k.B.role === "raw") && k.A.role !== "prior" && k.B.role !== "prior";
    const withPictures = !traced && pictured < MAX_FINDINGS_WITH_PICTURES;
    if (withPictures) pictured++;
    return describe(k.A, k.B, k.match, k.ov, withPictures);
  }));
}
