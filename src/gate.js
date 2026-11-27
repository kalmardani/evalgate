// The regression gate and baselines. The verdict follows the decision table in
// DEVELOPER.md: a metric fails only when its drop is larger than max_drop AND
// the interval of the drop lies above zero, so noise alone never fails a build.
import fs from 'node:fs';
import path from 'node:path';
import { newcombeDiff, pairedBootstrapDiff } from './stats.js';
import { RUN_SCHEMA } from './run.js';
import { InputError } from './dataset/schema.js';
import { DEFAULT_GATE } from './suite.js';
import { VERSION } from './version.js';

export const BASELINE_SCHEMA = 'evalgate.baseline/1';
export const GATE_EXIT = { pass: 0, fail: 1, refused: 2, error: 2 };

/** A uniform view of a run or a baseline file. */
export function toSnapshot(x) {
  if (!x || typeof x !== 'object') throw new InputError('not a run or baseline object');
  if (x.schema === RUN_SCHEMA) {
    return {
      kind: 'run',
      id: x.id,
      k: x.protocol.k,
      dataset: x.dataset,
      suite: x.suite,
      judge_status: x.judge_status,
      judge_forced: Boolean(x.judge_forced),
      usage: x.usage,
      summary: x.summary,
      rubrics: x.protocol.rubrics ?? [],
      cases: new Map(x.cases.map((c) => [c.id, { tags: c.tags, ...c.metrics }])),
    };
  }
  if (x.schema === BASELINE_SCHEMA) {
    return {
      kind: 'baseline',
      id: x.run_id,
      k: x.protocol.k,
      dataset: x.dataset,
      suite: x.suite,
      judge_status: x.judge_status,
      judge_forced: Boolean(x.judge_forced),
      usage: x.usage ?? null,
      summary: x.summary,
      rubrics: x.protocol.rubrics ?? [],
      cases: new Map(x.cases.map(({ id, ...rest }) => [id, rest])),
    };
  }
  throw new InputError(`unknown file schema "${String(x.schema).slice(0, 40)}", expected a run or a baseline`);
}

export function readJsonFile(file, what) {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (err) {
    throw new InputError(`cannot read ${what} ${file}: ${err.code === 'ENOENT' ? 'file not found' : err.message.slice(0, 120)}`);
  }
}

const fullPass = (m) => m.n > 0 && m.c === m.n;

/** Interval of the drop (baseline minus current) for one metric over shared cases. */
export function metricDrop(metric, base, cur, ids, gate) {
  const opts = { iterations: gate.iterations ?? DEFAULT_GATE.iterations, seed: gate.seed ?? DEFAULT_GATE.seed };
  const b = ids.map((id) => base.cases.get(id));
  const c = ids.map((id) => cur.cases.get(id));
  if (metric === 'pass_hat_k' && base.k !== cur.k) return { skip: `k differs (baseline ${base.k}, current ${cur.k}), pass^k is not comparable` };
  const pairs = ids
    .map((_, i) => [b[i][metric], c[i][metric]])
    .filter(([x, y]) => typeof x === 'number' && typeof y === 'number');
  if (pairs.length === 0) return { skip: 'no shared case has this metric' };
  const bv = pairs.map((p) => p[0]);
  const cv = pairs.map((p) => p[1]);
  const meanOf = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  const binary = b.every((m) => m.n === 1) && c.every((m) => m.n === 1);
  let method = gate.method ?? 'auto';
  if (metric !== 'pass_rate') method = 'bootstrap';
  else if (method === 'auto') method = binary ? 'wilson' : 'bootstrap';
  const note = [];
  if (method === 'wilson') {
    let s1;
    let n1;
    let s2;
    let n2;
    if (binary) {
      s1 = b.reduce((s, m) => s + m.c, 0);
      s2 = c.reduce((s, m) => s + m.c, 0);
      n1 = n2 = ids.length;
    } else {
      s1 = b.reduce((s, m) => s + m.c, 0);
      n1 = b.reduce((s, m) => s + m.n, 0);
      s2 = c.reduce((s, m) => s + m.c, 0);
      n2 = c.reduce((s, m) => s + m.n, 0);
      note.push('wilson over attempts treats the k attempts of a case as independent');
    }
    const d = newcombeDiff(s1, n1, s2, n2);
    return { method, baseline: s1 / n1, current: s2 / n2, drop: d.value, low: d.low, high: d.high, n: pairs.length, note };
  }
  const d = pairedBootstrapDiff(bv, cv, opts);
  return { method: 'paired bootstrap', baseline: meanOf(bv), current: meanOf(cv), drop: d.value, low: d.low, high: d.high, n: pairs.length, note };
}

/**
 * Compare a current run with a baseline.
 * @returns {object} verdict, exit code, rows and the case flips
 */
export function evaluateGate(baseRaw, curRaw, gateIn = {}, { forceJudge = false } = {}) {
  const gate = { ...DEFAULT_GATE, ...gateIn };
  const base = toSnapshot(baseRaw);
  const cur = toSnapshot(curRaw);
  const shared = [...cur.cases.keys()].filter((id) => base.cases.has(id) && base.cases.get(id).n > 0 && cur.cases.get(id).n > 0).sort();
  const warnings = [];
  const reasons = [];
  const result = {
    verdict: 'pass',
    baseline: { id: base.id, kind: base.kind, k: base.k, dataset_hash: base.dataset?.hash, judge_status: base.judge_status },
    current: { id: cur.id, kind: cur.kind, k: cur.k, dataset_hash: cur.dataset?.hash, judge_status: cur.judge_status, usage: cur.usage, summary: cur.summary, rubrics: cur.rubrics },
    suite: cur.suite?.name ?? base.suite?.name ?? null,
    gate,
    shared: shared.length,
    only_baseline: [...base.cases.keys()].filter((id) => !cur.cases.has(id)).sort(),
    only_current: [...cur.cases.keys()].filter((id) => !base.cases.has(id)).sort(),
    rows: [],
    must_pass_failures: [],
    now_failing: [],
    now_passing: [],
    warnings,
    reasons,
  };
  if (base.dataset?.hash !== cur.dataset?.hash) warnings.push('the dataset changed since the baseline, only shared case ids are compared');
  if (base.k !== cur.k) warnings.push(`k differs (baseline ${base.k}, current ${cur.k})`);
  if (shared.length === 0) {
    result.verdict = 'error';
    reasons.push('the baseline and the current run share no case');
    result.exit = GATE_EXIT.error;
    return result;
  }
  const judgeOk = cur.judge_status === 'none' || cur.judge_status === 'calibrated';
  if (!judgeOk && !forceJudge) {
    result.verdict = 'refused';
    reasons.push(`the current run used a judge that is ${cur.judge_status}. Calibrate it, or pass --force-judge to accept this run`);
    result.exit = GATE_EXIT.refused;
    return result;
  }
  if (!judgeOk) warnings.push(`the judge is ${cur.judge_status}, accepted with --force-judge`);
  if (base.judge_status !== 'none' && base.judge_status !== 'calibrated') warnings.push(`the baseline was made with a judge that was ${base.judge_status}`);

  for (const id of shared) {
    const b = base.cases.get(id);
    const c = cur.cases.get(id);
    if (fullPass(b) && !fullPass(c)) result.now_failing.push(id);
    if (!fullPass(b) && fullPass(c)) result.now_passing.push(id);
  }
  const mustTags = gate.must_pass_tags ?? [];
  if (mustTags.length) {
    for (const [id, m] of cur.cases) if (m.tags?.some((t) => mustTags.includes(t)) && !fullPass(m)) result.must_pass_failures.push(id);
    if (result.must_pass_failures.length) {
      result.verdict = 'fail';
      reasons.push(`${result.must_pass_failures.length} case(s) tagged ${mustTags.join(', ')} did not pass every attempt`);
    }
  }

  for (const metric of gate.metrics) {
    const d = metricDrop(metric, base, cur, shared, gate);
    if (d.skip) {
      result.rows.push({ metric, verdict: 'skipped', note: [d.skip] });
      warnings.push(`${metric} skipped: ${d.skip}`);
      continue;
    }
    const D = d.drop > gate.max_drop;
    const N = d.low > 0;
    let verdict = 'pass';
    if (D && N) verdict = 'fail';
    else if (D) verdict = 'within noise';
    result.rows.push({ metric, ...d, verdict });
    if (verdict === 'fail') {
      result.verdict = 'fail';
      reasons.push(`${metric} dropped by ${d.drop.toFixed(3)}, more than ${gate.max_drop} and beyond the noise (interval ${d.low.toFixed(3)} to ${d.high.toFixed(3)})`);
    }
  }
  result.exit = GATE_EXIT[result.verdict];
  return result;
}

/** Build a baseline object from a run. */
export function baselineFromRun(run, { note = '', now = Date.now() } = {}) {
  if (run.schema !== RUN_SCHEMA) throw new InputError('baseline update needs a run file');
  return {
    schema: BASELINE_SCHEMA,
    created_at: new Date(now).toISOString(),
    evalgate_version: VERSION,
    note: String(note).slice(0, 500),
    run_id: run.id,
    suite: run.suite,
    dataset: run.dataset,
    protocol: { k: run.protocol.k, target: run.protocol.target, agent: run.protocol.agent, judge: run.protocol.judge, rubrics: run.protocol.rubrics },
    judge_status: run.judge_status,
    judge_forced: run.judge_forced,
    summary: run.summary,
    tags: run.tags,
    usage: run.usage,
    cases: run.cases.map((c) => ({ id: c.id, tags: c.tags, ...c.metrics })),
  };
}
