// One suite run in a fixed order chosen by code: load and select cases, check
// the judge calibration (refuse before spending anything), call the target k
// times per case, score every attempt, aggregate. The run object is the full
// record of the protocol and every result, written as JSON.
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { loadDataset, selectCases } from './dataset/schema.js';
import { needsJudge, scoreAttempt } from './scorers/index.js';
import { createTarget } from './targets/index.js';
import { makeRequest } from './targets/protocol.js';
import { createProvider, describeProvider } from './model/provider.js';
import { loadRubric, defaultCalibrationPath, JUDGE_PROMPT_VERSION } from './judge/rubric.js';
import { readCalibration, checkJudge, sameModel, mapLimit } from './judge/calibration.js';
import { makeJudgeScorer } from './judge/judge.js';
import { caseMetrics, summarize, tagSummaries, usageSummary, judgeLengthBias } from './metrics.js';
import { MAX_K } from './suite.js';
import { VERSION } from './version.js';

export const RUN_SCHEMA = 'evalgate.run/1';
const STORE_OUTPUT = 20_000;
const STATUS_RANK = { calibrated: 0, stale: 1, failed: 2, uncalibrated: 3 };

export class JudgeRefusedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'JudgeRefusedError';
  }
}

export function judgeIdentity(cfg) {
  if (!cfg) return null;
  return { provider: cfg.provider, model: cfg.model ?? (cfg.provider === 'fake' ? 'fake-1' : null) };
}

export function newRunId(now = Date.now()) {
  const t = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${t}-${randomBytes(3).toString('hex')}`;
}

/** Load every rubric the cases need and check each against its calibration record. */
export function prepareJudge({ cases, suite, judgeCfg, forceJudge, now, calibrationFile }) {
  if (!needsJudge(cases)) return null;
  const paths = new Set();
  for (const c of cases) for (const s of c.scorers) if (s.type === 'judge') paths.add(s.rubric ?? suite.suite.rubric ?? null);
  if (paths.has(null)) throw new JudgeRefusedError('a case uses the judge scorer but neither the scorer nor the suite names a rubric');
  if (!judgeCfg) throw new JudgeRefusedError('the dataset uses the judge scorer. Pass --judge-provider and --judge-model, or set EVALGATE_JUDGE_PROVIDER');
  const id = judgeIdentity(judgeCfg);
  const rubrics = new Map();
  const checks = [];
  for (const rel of paths) {
    const loaded = loadRubric(path.resolve(suite.dir, rel));
    let calFile = defaultCalibrationPath(loaded.file);
    if (rel === suite.suite.rubric && calibrationFile) calFile = path.resolve(calibrationFile);
    else if (rel === suite.suite.rubric && suite.suite.calibration) calFile = path.resolve(suite.dir, suite.suite.calibration);
    const record = readCalibration(calFile);
    const check = checkJudge(record, { rubricHash: loaded.hash, judgeId: id, now, force: forceJudge });
    rubrics.set(rel, loaded);
    checks.push({ rubric: rel, name: loaded.rubric.name, version: loaded.rubric.version, hash: loaded.hash, calibration_file: path.basename(calFile), record, ...check });
  }
  const refused = checks.filter((c) => !c.usable);
  if (refused.length) {
    const msg = refused.map((c) => `${c.rubric}: judge ${c.status}, ${c.reasons.join('; ')}`).join(' | ');
    throw new JudgeRefusedError(`refusing to use the judge. ${msg}. Pass --force-judge to run anyway; the run is then marked and check refuses it unless forced too`);
  }
  return { id, rubrics, checks, defaultRubric: suite.suite.rubric ? rubrics.get(suite.suite.rubric) : null };
}

/**
 * @param {{suite: object, options?: object, agentCfg?: object|null, judgeCfg?: object|null, deps?: object}} o
 */
export async function runSuite({ suite, options = {}, agentCfg = null, judgeCfg = null, deps = {} }) {
  const env = deps.env ?? process.env;
  const nowFn = deps.now ?? Date.now;
  const progress = deps.progress ?? (() => {});
  const s = suite.suite;
  const k = options.k ?? s.k ?? 1;
  if (!(Number.isInteger(k) && k >= 1 && k <= MAX_K)) throw new RangeError(`k must be an integer from 1 to ${MAX_K}`);
  const concurrency = options.concurrency ?? s.concurrency ?? 1;
  const maxCost = options.maxCostUsd ?? s.max_cost_usd ?? null;
  const dataset = loadDataset(path.resolve(suite.dir, s.dataset));
  const cases = selectCases(dataset.cases, { split: options.split ?? s.split, tags: options.tags?.length ? options.tags : s.tags, ids: options.ids, limit: options.limit });
  if (cases.length === 0) throw new RangeError('no case matches the selection (split, tags, ids)');

  const judge = prepareJudge({ cases, suite, judgeCfg, forceJudge: Boolean(options.forceJudge), now: nowFn(), calibrationFile: options.calibrationFile });
  const targetSpec = options.agent && s.target.type === 'builtin' ? { ...s.target, agent: options.agent } : s.target;
  const agentProvider = targetSpec.type === 'builtin' && agentCfg ? createProvider(agentCfg, deps) : null;
  const judgeProvider = judge ? createProvider(judgeCfg, deps) : null;
  const warnings = [];
  if (judge && targetSpec.type === 'builtin' && agentCfg && agentCfg.provider === judgeCfg.provider && (agentCfg.model ?? null) === (judgeCfg.model ?? null)) {
    warnings.push('the judge is the same model as the agent under test, which favours its own style');
  }
  for (const c of judge?.checks ?? []) if (c.forced) warnings.push(`judge for ${c.rubric} is ${c.status} and was forced: ${c.reasons.join('; ')}`);

  const judgeModels = new Set();
  const judgeScorer = judge
    ? makeJudgeScorer({ provider: judgeProvider, rubrics: judge.rubrics, defaultRubric: judge.defaultRubric, onCall: (r) => judgeModels.add(r.model) })
    : null;
  const target = createTarget(targetSpec, { baseDir: suite.dir, agentProvider, env, concurrency, fetch: deps.fetch, spawnImpl: deps.spawnImpl });

  const id = newRunId(nowFn());
  const started = nowFn();
  let spent = 0;
  let stopped = null;
  const records = cases.map((c) => ({ id: c.id, split: c.split, tags: c.tags, attempts: [] }));
  const tasks = [];
  for (let r = 0; r < k; r++) cases.forEach((c, i) => tasks.push({ c, i, r }));
  progress(`running ${cases.length} case(s) x ${k} on ${targetSpec.type === 'builtin' ? `the ${targetSpec.agent} agent` : `the ${targetSpec.type} target`}`);
  let done = 0;
  try {
    const attempts = await mapLimit(tasks, concurrency, async ({ c, r }) => {
      if (maxCost !== null && spent >= maxCost) {
        stopped = 'budget';
        return { run: r, skipped: true, pass: false, score: 0 };
      }
      const t0 = nowFn();
      let res;
      try {
        res = await target.call(makeRequest(c, r));
      } catch (err) {
        done++;
        return { run: r, pass: false, score: 0, error: String(err.message).slice(0, 500), latency_ms: nowFn() - t0, scorers: [] };
      }
      const latency = nowFn() - t0;
      const scored = await scoreAttempt(c, { output: res.output, result: res }, { judge: judgeScorer });
      const cost = (res.usage?.costUsd ?? 0) + scored.scorers.reduce((sum, x) => sum + (x.usage?.costUsd ?? 0), 0);
      spent += cost;
      done++;
      if (done % 10 === 0) progress(`${done} of ${tasks.length} attempts done`);
      const out = String(res.output);
      return {
        run: r,
        pass: scored.pass,
        score: scored.score,
        output: out.length > STORE_OUTPUT ? out.slice(0, STORE_OUTPUT) : out,
        output_chars: out.length,
        citations: res.citations,
        latency_ms: latency,
        usage: res.usage,
        meta: res.meta,
        scorers: scored.scorers,
        error: scored.scorers.find((x) => x.error)?.error ?? null,
      };
    });
    tasks.forEach((t, j) => records[t.i].attempts.push(attempts[j]));
  } finally {
    target.close();
  }
  for (const rec of records) {
    rec.attempts.sort((a, b) => a.run - b.run);
    rec.metrics = caseMetrics(rec.attempts, k);
  }

  let judgeStatus = 'none';
  const rubricInfo = [];
  if (judge) {
    for (const c of judge.checks) {
      let status = c.status;
      const reasons = [...c.reasons];
      const calibratedModel = c.record?.judge?.model;
      const odd = calibratedModel ? [...judgeModels].filter((m) => !sameModel(calibratedModel, m)) : [];
      if (odd.length && status === 'calibrated') {
        status = 'stale';
        reasons.push(`the judge replied as ${odd.join(', ')}, not the calibrated ${calibratedModel}`);
        warnings.push(`judge model changed behind the name: ${odd.join(', ')}`);
      }
      rubricInfo.push({
        rubric: c.rubric,
        name: c.name,
        version: c.version,
        hash: c.hash,
        calibration_file: c.calibration_file,
        status,
        forced: status !== 'calibrated' && Boolean(options.forceJudge),
        reasons,
        kappa: c.record?.metrics?.kappa ?? null,
        calibrated_at: c.record?.created_at ?? null,
      });
      if (STATUS_RANK[status] > STATUS_RANK[judgeStatus] || judgeStatus === 'none') judgeStatus = status;
    }
  }
  if (stopped === 'budget') warnings.push(`the run stopped scheduling new attempts at the cost limit of ${maxCost} USD`);

  const opts = { k, iterations: suite.gate.iterations, seed: suite.gate.seed };
  return {
    schema: RUN_SCHEMA,
    id,
    evalgate_version: VERSION,
    started_at: new Date(started).toISOString(),
    finished_at: new Date(nowFn()).toISOString(),
    suite: { name: s.name, file: path.basename(suite.file) },
    dataset: { name: dataset.name, file: path.basename(dataset.file), hash: dataset.hash, cases_total: dataset.cases.length, selected: cases.length },
    protocol: {
      k,
      concurrency,
      split: options.split ?? s.split ?? null,
      tags: options.tags?.length ? options.tags : (s.tags ?? []),
      max_cost_usd: maxCost,
      target: target.describe(),
      agent: targetSpec.type === 'builtin' ? describeProvider(agentCfg) : null,
      judge: judge ? { ...describeProvider(judgeCfg), prompt_version: JUDGE_PROMPT_VERSION, models_reported: [...judgeModels] } : null,
      rubrics: rubricInfo,
    },
    judge_status: judgeStatus,
    judge_forced: rubricInfo.some((r) => r.forced),
    stopped,
    warnings,
    summary: summarize(records, opts),
    tags: tagSummaries(records, opts),
    usage: usageSummary(records),
    judge_length_bias: judgeLengthBias(records),
    cases: records,
  };
}
