/**
 * Small statistics toolkit for the Ethics checks: distribution tails and the
 * tests needed to recompute a P value from source data. No dependencies, so it
 * runs unchanged in the browser and on the server.
 */

export function mean(a: number[]): number {
  return a.reduce((x, y) => x + y, 0) / a.length;
}

export function sd(a: number[]): number {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / (a.length - 1));
}

export function median(a: number[]): number {
  const b = [...a].sort((x, y) => x - y);
  const mid = b.length >> 1;
  return b.length % 2 ? b[mid] : (b[mid - 1] + b[mid]) / 2;
}

export function round4(x: number): number {
  return Number.isFinite(x) && x !== 0 ? Number(x.toPrecision(4)) : x;
}

export function lgamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  let t = x + 5.5;
  t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015;
  for (let j = 0; j < 6; j++) s += c[j] / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}

function betacf(a: number, b: number, x: number): number {
  const tiny = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-12) break;
  }
  return h;
}

/** Regularised incomplete beta function I_x(a, b). */
export function ibeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Two-sided P value of a t statistic. */
export function tTwoSidedP(t: number, df: number): number {
  return ibeta(df / (df + t * t), df / 2, 0.5);
}

export function fUpperP(f: number, df1: number, df2: number): number {
  return ibeta(df2 / (df2 + df1 * f), df2 / 2, df1 / 2);
}

function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 0; n < 500; n++) {
      ap++;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-14) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
  }
  const tiny = 1e-30;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}

export function chiSquareUpperP(x: number, df: number): number {
  return 1 - gammaP(df / 2, x / 2);
}

/** P(X >= k) for X ~ Binomial(n, p). */
export function binomialUpperTail(n: number, k: number, p: number): number {
  let s = 0;
  for (let i = k; i <= n; i++) {
    s += Math.exp(lgamma(n + 1) - lgamma(i + 1) - lgamma(n - i + 1) + i * Math.log(p) + (n - i) * Math.log(1 - p));
  }
  return Math.min(1, s);
}

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

export interface TTestResult {
  t: number;
  df: number;
  p: number;
}

/** Two-sample t-test; Welch's when `welch` is true, Student's otherwise. */
export function tTest(a: number[], b: number[], welch = false): TTestResult {
  const va = sd(a) ** 2;
  const vb = sd(b) ** 2;
  const na = a.length;
  const nb = b.length;
  const diff = mean(a) - mean(b);
  if (welch) {
    const se2 = va / na + vb / nb;
    const df = se2 ** 2 / ((va / na) ** 2 / (na - 1) + (vb / nb) ** 2 / (nb - 1));
    const t = diff / Math.sqrt(se2);
    return { t, df, p: tTwoSidedP(Math.abs(t), df) };
  }
  const pooled = ((na - 1) * va + (nb - 1) * vb) / (na + nb - 2);
  const t = diff / Math.sqrt(pooled * (1 / na + 1 / nb));
  return { t, df: na + nb - 2, p: tTwoSidedP(Math.abs(t), na + nb - 2) };
}

export function pairedTTest(a: number[], b: number[]): TTestResult {
  if (a.length !== b.length) throw new Error("A paired test needs two series of the same length");
  const d = a.map((x, i) => x - b[i]);
  const t = mean(d) / (sd(d) / Math.sqrt(d.length));
  return { t, df: d.length - 1, p: tTwoSidedP(Math.abs(t), d.length - 1) };
}

export function oneWayAnova(groups: number[][]): { f: number; df1: number; df2: number; p: number } {
  const all = groups.flat();
  const grand = mean(all);
  let between = 0;
  let within = 0;
  for (const g of groups) {
    const m = mean(g);
    between += g.length * (m - grand) ** 2;
    for (const x of g) within += (x - m) ** 2;
  }
  const df1 = groups.length - 1;
  const df2 = all.length - groups.length;
  const f = between / df1 / (within / df2);
  return { f, df1, df2, p: fUpperP(f, df1, df2) };
}

/** Mann-Whitney U with the normal approximation and continuity correction. */
export function mannWhitney(a: number[], b: number[]): { u: number; p: number } {
  const all = [...a.map((x) => [x, 0] as const), ...b.map((x) => [x, 1] as const)].sort((x, y) => x[0] - y[0]);
  const ranks = new Array<number>(all.length);
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j + 1 < all.length && all[j + 1][0] === all[i][0]) j++;
    for (let k = i; k <= j; k++) ranks[k] = (i + j) / 2 + 1;
    i = j + 1;
  }
  let r1 = 0;
  all.forEach((x, i) => {
    if (x[1] === 0) r1 += ranks[i];
  });
  const n1 = a.length;
  const n2 = b.length;
  const u = r1 - (n1 * (n1 + 1)) / 2;
  const z = (Math.abs(u - (n1 * n2) / 2) - 0.5) / Math.sqrt((n1 * n2 * (n1 + n2 + 1)) / 12);
  return { u, p: Math.min(1, 2 * (1 - 0.5 * (1 + erf(z / Math.SQRT2)))) };
}

/** A P value in words short enough for a report line. */
export function formatP(p: number): string {
  if (!(p >= 0)) return "n/a";
  if (p < 1e-4) return `1e${Math.floor(Math.log10(Math.max(p, 1e-300)))} or less`;
  return p < 0.001 ? p.toExponential(1) : p.toFixed(p < 0.01 ? 4 : 3);
}
