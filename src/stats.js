// Statistics, all deterministic. Interval methods, pass@k and pass^k
// estimators, agreement measures and rank correlation. The bootstrap uses a
// seeded generator so the same run file gives the same verdict on every machine.

export const Z95 = 1.959963984540054;

/** Wilson score interval for a proportion. */
export function wilson(successes, n, z = Z95) {
  if (!Number.isFinite(n) || n <= 0) return { value: null, low: 0, high: 1 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { value: p, low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/**
 * Newcombe hybrid score interval for the difference p1 - p2 of two independent
 * proportions, built from their Wilson intervals.
 */
export function newcombeDiff(s1, n1, s2, n2, z = Z95) {
  const a = wilson(s1, n1, z);
  const b = wilson(s2, n2, z);
  if (a.value === null || b.value === null) return { value: null, low: -1, high: 1 };
  const d = a.value - b.value;
  const low = d - Math.sqrt((a.value - a.low) ** 2 + (b.high - b.value) ** 2);
  const high = d + Math.sqrt((a.high - a.value) ** 2 + (b.value - b.low) ** 2);
  return { value: d, low: Math.max(-1, low), high: Math.min(1, high) };
}

/** Small fast seeded PRNG (mulberry32). Returns a function giving [0, 1). */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Linear interpolation quantile of a sorted array. */
export function quantileSorted(sorted, q) {
  if (sorted.length === 0) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function mean(values) {
  if (values.length === 0) return null;
  let s = 0;
  for (const v of values) s += v;
  return s / values.length;
}

/** Percentile bootstrap interval of the mean. */
export function bootstrapMean(values, { iterations = 2000, seed = 20261127, level = 0.95 } = {}) {
  const n = values.length;
  if (n === 0) return { value: null, low: null, high: null };
  const rnd = seededRandom(seed);
  const means = new Float64Array(iterations);
  for (let i = 0; i < iterations; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += values[Math.floor(rnd() * n)];
    means[i] = s / n;
  }
  const sorted = Array.from(means).sort((x, y) => x - y);
  const tail = (1 - level) / 2;
  return { value: mean(values), low: quantileSorted(sorted, tail), high: quantileSorted(sorted, 1 - tail) };
}

/** Paired bootstrap of mean(a_i - b_i) over aligned arrays. */
export function pairedBootstrapDiff(a, b, opts = {}) {
  if (a.length !== b.length) throw new Error('paired arrays must have the same length');
  return bootstrapMean(
    a.map((x, i) => x - b[i]),
    opts,
  );
}

/**
 * Unbiased pass@k estimate for one case with n attempts and c successes:
 * the chance that at least one of k attempts drawn without replacement passes.
 */
export function passAtK(n, c, k) {
  if (k > n || k < 1) return null;
  if (n - c < k) return 1;
  let prod = 1;
  for (let i = n - c + 1; i <= n; i++) prod *= 1 - k / i;
  return 1 - prod;
}

/**
 * Unbiased pass^k estimate for one case: the chance that all of k attempts
 * drawn without replacement pass, C(c, k) / C(n, k).
 */
export function passHatK(n, c, k) {
  if (k > n || k < 1) return null;
  if (c < k) return 0;
  let prod = 1;
  for (let i = 0; i < k; i++) prod *= (c - i) / (n - i);
  return prod;
}

/** Pearson correlation, null when undefined. */
export function pearson(xs, ys) {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** Ranks with ties averaged, 1 based. */
export function ranks(values) {
  const idx = values.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
  const out = new Array(values.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let t = i; t <= j; t++) out[idx[t][1]] = r;
    i = j + 1;
  }
  return out;
}

/** Spearman rank correlation, null when undefined. */
export function spearman(xs, ys) {
  if (xs.length < 3) return null;
  return pearson(ranks(xs), ranks(ys));
}

/**
 * Confusion matrix and Cohen's kappa for two raters over the given labels.
 * matrix[i][j] counts items rater A put in labels[i] and rater B in labels[j].
 * Weighted kappa uses quadratic weights on the label order.
 */
export function agreement(aLabels, bLabels, labels) {
  const k = labels.length;
  const index = new Map(labels.map((l, i) => [String(l), i]));
  const matrix = Array.from({ length: k }, () => new Array(k).fill(0));
  let n = 0;
  for (let t = 0; t < aLabels.length; t++) {
    const i = index.get(String(aLabels[t]));
    const j = index.get(String(bLabels[t]));
    if (i === undefined || j === undefined) continue;
    matrix[i][j] += 1;
    n += 1;
  }
  if (n === 0) return { n, observed: null, kappa: null, weightedKappa: null, matrix, labels };
  const rows = matrix.map((r) => r.reduce((s, v) => s + v, 0));
  const cols = labels.map((_, j) => matrix.reduce((s, r) => s + r[j], 0));
  let po = 0;
  let pe = 0;
  for (let i = 0; i < k; i++) {
    po += matrix[i][i] / n;
    pe += (rows[i] * cols[i]) / (n * n);
  }
  const kappa = pe === 1 ? null : (po - pe) / (1 - pe);
  let wObs = 0;
  let wExp = 0;
  if (k > 1) {
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) {
        const w = (i - j) ** 2 / (k - 1) ** 2;
        wObs += (w * matrix[i][j]) / n;
        wExp += (w * rows[i] * cols[j]) / (n * n);
      }
    }
  }
  const weightedKappa = wExp === 0 ? null : 1 - wObs / wExp;
  return { n, observed: po, kappa, weightedKappa, matrix, labels };
}

/** Nearest rank percentile of unsorted numbers, null for an empty list. */
export function percentile(values, q) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(q * sorted.length));
  return sorted[rank - 1];
}
