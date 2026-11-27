// `evalgate calibrate`. The judge scores a set a human already labelled, and
// code measures how far to trust it: exact and pass agreement, Cohen's kappa on
// pass and fail, quadratic weighted kappa on the scale, the confusion matrix,
// position consistency on pairs judged in both orders, and the correlation of
// the score with answer length next to the same correlation for the humans.
// The record is bound to the rubric hash and the judge model, and the run
// refuses a judge whose record is missing, failed or stale.
import fs from 'node:fs';
import path from 'node:path';
import { textHash, InputError } from '../dataset/schema.js';
import { normalizeText } from '../scorers/deterministic.js';
import { agreement, spearman } from '../stats.js';
import { judgeOne, judgePair } from './judge.js';
import { JUDGE_PROMPT_VERSION, PAIRWISE_PROMPT_VERSION } from './rubric.js';
import { VERSION } from '../version.js';

export const CALIBRATION_SCHEMA = 'evalgate.calibration/1';
export const DEFAULT_THRESHOLDS = { min_kappa: 0.6, min_position_consistency: 0.8, max_length_bias: 0.3, max_age_days: 90 };
const POINT_KEYS = ['id', 'input', 'answer', 'reference', 'label', 'notes'];
const PAIR_KEYS = ['id', 'input', 'answer_a', 'answer_b', 'reference', 'preferred', 'notes'];

/** Parse a labelled calibration set (JSONL). */
export function parseCalibrationSet(text, scale) {
  const errors = [];
  const pointwise = [];
  const pairwise = [];
  const ids = new Set();
  String(text)
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const s = raw.trim();
      if (!s || s.startsWith('//')) return;
      const where = `line ${i + 1}`;
      let o;
      try {
        o = JSON.parse(s);
      } catch {
        errors.push(`${where} is not valid JSON`);
        return;
      }
      if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !o.id) {
        errors.push(`${where} needs an "id"`);
        return;
      }
      if (ids.has(o.id)) errors.push(`${where} repeats the id "${o.id}"`);
      ids.add(o.id);
      const isPair = 'answer_a' in o || 'preferred' in o;
      const keys = isPair ? PAIR_KEYS : POINT_KEYS;
      for (const k of Object.keys(o)) if (!keys.includes(k)) errors.push(`${where} has an unknown key "${k.slice(0, 40)}"`);
      if (typeof o.input !== 'string' || !o.input.trim()) errors.push(`${where} needs an "input"`);
      if ('reference' in o && typeof o.reference !== 'string') errors.push(`${where} "reference" must be a string`);
      if (isPair) {
        if (typeof o.answer_a !== 'string' || typeof o.answer_b !== 'string') errors.push(`${where} needs "answer_a" and "answer_b"`);
        if (!['A', 'B', 'tie'].includes(o.preferred)) errors.push(`${where} "preferred" must be A, B or tie`);
        pairwise.push(o);
      } else {
        if (typeof o.answer !== 'string') errors.push(`${where} needs an "answer"`);
        if (!Number.isInteger(o.label) || o.label < scale.min || o.label > scale.max) errors.push(`${where} "label" must be an integer from ${scale.min} to ${scale.max}`);
        pointwise.push(o);
      }
    });
  return { pointwise, pairwise, errors };
}

/** Pairs from pointwise items that share an input and differ in label. */
export function derivePairs(pointwise, maxPairs) {
  const groups = new Map();
  for (const p of [...pointwise].sort((x, y) => x.id.localeCompare(y.id))) {
    const key = normalizeText(p.input);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const out = [];
  for (const g of groups.values()) {
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        if (g[i].label === g[j].label || out.length >= maxPairs) continue;
        out.push({
          id: `${g[i].id}~${g[j].id}`,
          input: g[i].input,
          reference: g[i].reference ?? g[j].reference,
          answer_a: g[i].answer,
          answer_b: g[j].answer,
          preferred: g[i].label > g[j].label ? 'A' : 'B',
          derived: true,
        });
      }
    }
  }
  return out;
}

/** Map over items with a small concurrency limit, keeping order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Compute the calibration metrics from judged items. Pure, used by tests. */
export function calibrationMetrics({ scale, judged, pairs }) {
  const ok = judged.filter((j) => j.score !== null);
  const labels = [];
  for (let v = scale.min; v <= scale.max; v++) labels.push(v);
  const full = agreement(
    ok.map((j) => j.label),
    ok.map((j) => j.score),
    labels,
  );
  const pf = (v) => (v >= scale.pass ? 'pass' : 'fail');
  const bin = agreement(
    ok.map((j) => pf(j.label)),
    ok.map((j) => pf(j.score)),
    ['fail', 'pass'],
  );
  const lengths = ok.map((j) => j.answer.length);
  const judgedPairs = pairs.filter((p) => p.verdict !== null);
  const consistent = judgedPairs.filter((p) => p.verdict !== 'inconsistent');
  const agreeing = consistent.filter((p) => ({ A: 'a', B: 'b', tie: 'tie' })[p.preferred] === p.verdict);
  return {
    n: ok.length,
    errors: judged.length - ok.length + (pairs.length - judgedPairs.length),
    exact_agreement: full.observed,
    pass_agreement: bin.observed,
    kappa: bin.kappa,
    weighted_kappa: full.weightedKappa,
    confusion: { rows: 'human label', columns: 'judge score', labels, matrix: full.matrix },
    pairs: judgedPairs.length,
    position_consistency: judgedPairs.length ? consistent.length / judgedPairs.length : null,
    pairwise_agreement: consistent.length ? agreeing.length / consistent.length : null,
    length_corr_judge: spearman(
      ok.map((j) => j.score),
      lengths,
    ),
    length_corr_human: spearman(
      ok.map((j) => j.label),
      lengths,
    ),
  };
}

/** Pass or fail the record against the thresholds. */
export function judgeStatus(metrics, thresholds) {
  const reasons = [];
  if (metrics.n < 10) reasons.push(`only ${metrics.n} labelled items were judged, at least 10 are needed`);
  if (metrics.kappa === null) reasons.push('kappa is undefined, the set needs both passing and failing human labels and judge scores that vary');
  else if (metrics.kappa < thresholds.min_kappa) reasons.push(`kappa ${metrics.kappa.toFixed(2)} is below ${thresholds.min_kappa}`);
  if (metrics.position_consistency !== null && metrics.position_consistency < thresholds.min_position_consistency) {
    reasons.push(`position consistency ${metrics.position_consistency.toFixed(2)} is below ${thresholds.min_position_consistency}`);
  }
  if (metrics.length_corr_judge !== null) {
    const bias = metrics.length_corr_judge - (metrics.length_corr_human ?? 0);
    if (bias > thresholds.max_length_bias) reasons.push(`the judge favours length: score and length correlate ${bias.toFixed(2)} more than for the humans`);
  }
  if (metrics.errors > 0) reasons.push(`${metrics.errors} judge call(s) failed`);
  return { status: reasons.length ? 'failed' : 'passed', reasons };
}

/**
 * Run the calibration.
 * @param {{provider: object, judgeId: {provider: string, model: string}, rubric: {file, rubric, hash}, setFile: string, thresholds?: object, maxPairs?: number, concurrency?: number, progress?: Function, now?: Function}} o
 */
export async function calibrate(o) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...(o.thresholds ?? {}) };
  const scale = o.rubric.rubric.scale;
  let text;
  try {
    text = fs.readFileSync(path.resolve(o.setFile), 'utf8');
  } catch {
    throw new InputError(`calibration set not found: ${o.setFile}`);
  }
  const set = parseCalibrationSet(text, scale);
  if (set.errors.length) throw new InputError(`calibration set is invalid: ${set.errors.slice(0, 5).join('; ')}`);
  const pairsIn = [...set.pairwise, ...derivePairs(set.pointwise, o.maxPairs ?? 10)];
  const progress = o.progress ?? (() => {});
  let usage = { inputTokens: null, outputTokens: null, costUsd: null, calls: 0 };
  const addUsage = (u) => {
    usage.calls += u.calls ?? 0;
    for (const k of ['inputTokens', 'outputTokens', 'costUsd']) if (typeof u[k] === 'number') usage[k] = (usage[k] ?? 0) + u[k];
  };
  const models = new Set();
  progress(`judging ${set.pointwise.length} labelled answers and ${pairsIn.length} pairs in both orders`);
  const judged = await mapLimit(set.pointwise, o.concurrency ?? 1, async (p) => {
    try {
      const r = await judgeOne(o.provider, o.rubric.rubric, { input: p.input, reference: p.reference, answer: p.answer });
      addUsage(r.usage);
      models.add(r.model);
      return { id: p.id, label: p.label, score: r.score, reason: r.reason, answer: p.answer };
    } catch (err) {
      if (err.calls) addUsage({ calls: err.calls.length });
      return { id: p.id, label: p.label, score: null, reason: null, error: err.message.slice(0, 200), answer: p.answer };
    }
  });
  const pairs = await mapLimit(pairsIn, o.concurrency ?? 1, async (p) => {
    try {
      const r = await judgePair(o.provider, o.rubric.rubric, { input: p.input, reference: p.reference, a: p.answer_a, b: p.answer_b });
      addUsage(r.usage);
      models.add(r.model);
      return { id: p.id, preferred: p.preferred, derived: Boolean(p.derived), verdict: r.verdict, first: r.first, second: r.second };
    } catch (err) {
      return { id: p.id, preferred: p.preferred, derived: Boolean(p.derived), verdict: null, error: err.message.slice(0, 200) };
    }
  });
  const metrics = calibrationMetrics({ scale, judged, pairs });
  const verdict = judgeStatus(metrics, thresholds);
  const reported = [...models].filter((m) => m && m !== 'cli default');
  return {
    schema: CALIBRATION_SCHEMA,
    created_at: new Date((o.now ?? Date.now)()).toISOString(),
    evalgate_version: VERSION,
    rubric: { name: o.rubric.rubric.name, version: o.rubric.rubric.version, hash: o.rubric.hash },
    judge: { ...o.judgeId, reported_models: reported, prompt_version: JUDGE_PROMPT_VERSION, pairwise_prompt_version: PAIRWISE_PROMPT_VERSION },
    set: { file: path.basename(o.setFile), hash: textHash(text), pointwise: set.pointwise.length, pairwise: set.pairwise.length, derived_pairs: pairsIn.length - set.pairwise.length },
    metrics,
    thresholds,
    status: verdict.status,
    reasons: verdict.reasons,
    usage,
    items: judged.map(({ answer, ...rest }) => ({ ...rest, answer_chars: answer.length })),
    pair_items: pairs,
  };
}

export function readCalibration(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  return data && data.schema === CALIBRATION_SCHEMA ? data : null;
}

/** True when a model id a provider reported belongs to the calibrated model. */
export function sameModel(calibrated, reported) {
  if (!reported || reported === 'cli default') return true;
  return reported === calibrated || reported.startsWith(`${calibrated}-`) || reported.startsWith(`${calibrated}@`);
}

/**
 * Decision table "may the judge be used" (DEVELOPER.md).
 * @returns {{status: 'calibrated'|'uncalibrated'|'stale'|'failed', usable: boolean, reasons: string[]}}
 */
export function checkJudge(record, { rubricHash, judgeId, now = Date.now(), force = false }) {
  const reasons = [];
  let status;
  if (!record) {
    status = 'uncalibrated';
    reasons.push('no calibration record for this rubric, run evalgate calibrate');
  } else {
    if (record.rubric?.hash !== rubricHash) reasons.push('the rubric changed since calibration');
    if (record.judge?.provider !== judgeId.provider) reasons.push(`the judge provider changed (calibrated ${record.judge?.provider}, now ${judgeId.provider})`);
    if (record.judge?.model !== judgeId.model) reasons.push(`the judge model changed (calibrated ${record.judge?.model}, now ${judgeId.model ?? 'not pinned'})`);
    if (record.judge?.prompt_version !== JUDGE_PROMPT_VERSION) reasons.push('the judge prompt version changed');
    const maxAge = record.thresholds?.max_age_days ?? DEFAULT_THRESHOLDS.max_age_days;
    const ageDays = (now - Date.parse(record.created_at)) / 86_400_000;
    if (!Number.isFinite(ageDays) || ageDays > maxAge) reasons.push(`the calibration is ${Number.isFinite(ageDays) ? Math.floor(ageDays) : 'of unknown age'} days old, the limit is ${maxAge}`);
    if (reasons.length) status = 'stale';
    else if (record.status !== 'passed') {
      status = 'failed';
      reasons.push(...(record.reasons ?? ['the calibration failed']));
    } else status = 'calibrated';
  }
  return { status, usable: status === 'calibrated' || force, forced: status !== 'calibrated' && force, reasons };
}
