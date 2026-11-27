// Suite files (evalgate.json). A suite ties a dataset to a target, an optional
// rubric, the run protocol (k, concurrency, budget) and the gate settings.
// Paths are relative to the folder of the suite file.
import fs from 'node:fs';
import path from 'node:path';
import { InputError } from './dataset/schema.js';
import { validateTargetSpec } from './targets/index.js';

export const SUITE_SCHEMA = 'evalgate.suite/1';
export const GATE_METRICS = ['pass_rate', 'mean_score', 'pass_hat_k'];
export const MAX_K = 20;
const KEYS = ['schema', 'name', 'dataset', 'target', 'rubric', 'calibration', 'k', 'concurrency', 'split', 'tags', 'max_cost_usd', 'gate'];
const GATE_KEYS = ['metrics', 'max_drop', 'method', 'must_pass_tags', 'iterations', 'seed'];
export const DEFAULT_GATE = { metrics: ['pass_rate'], max_drop: 0.05, method: 'auto', must_pass_tags: [], iterations: 2000, seed: 20261127 };

export function validateGate(g) {
  const out = [];
  if (!g || typeof g !== 'object' || Array.isArray(g)) return ['gate must be an object'];
  for (const k of Object.keys(g)) if (!GATE_KEYS.includes(k)) out.push(`gate has an unknown key "${k.slice(0, 40)}"`);
  if ('metrics' in g && !(Array.isArray(g.metrics) && g.metrics.length > 0 && g.metrics.every((m) => GATE_METRICS.includes(m)))) out.push(`gate.metrics must list some of ${GATE_METRICS.join(', ')}`);
  if ('max_drop' in g && !(typeof g.max_drop === 'number' && g.max_drop >= 0 && g.max_drop < 1)) out.push('gate.max_drop must be a number from 0 up to 1');
  if ('method' in g && !['auto', 'wilson', 'bootstrap'].includes(g.method)) out.push('gate.method must be auto, wilson or bootstrap');
  if ('must_pass_tags' in g && !(Array.isArray(g.must_pass_tags) && g.must_pass_tags.every((t) => typeof t === 'string'))) out.push('gate.must_pass_tags must be a list of tags');
  if ('iterations' in g && !(Number.isInteger(g.iterations) && g.iterations >= 200 && g.iterations <= 100_000)) out.push('gate.iterations must be an integer from 200 to 100000');
  if ('seed' in g && !Number.isInteger(g.seed)) out.push('gate.seed must be an integer');
  return out;
}

export function validateSuite(s) {
  const out = [];
  if (!s || typeof s !== 'object' || Array.isArray(s)) return ['suite must be a JSON object'];
  for (const k of Object.keys(s)) if (!KEYS.includes(k)) out.push(`suite has an unknown key "${k.slice(0, 40)}"`);
  if (s.schema !== SUITE_SCHEMA) out.push(`suite schema must be "${SUITE_SCHEMA}"`);
  if (typeof s.name !== 'string' || !s.name || s.name.length > 80) out.push('suite needs a "name" of 1 to 80 characters');
  if (typeof s.dataset !== 'string' || !s.dataset) out.push('suite needs "dataset", a path to the JSONL file');
  out.push(...validateTargetSpec(s.target).map((p) => `suite ${p}`));
  for (const k of ['rubric', 'calibration', 'split']) if (k in s && typeof s[k] !== 'string') out.push(`suite.${k} must be a string`);
  if ('k' in s && !(Number.isInteger(s.k) && s.k >= 1 && s.k <= MAX_K)) out.push(`suite.k must be an integer from 1 to ${MAX_K}`);
  if ('concurrency' in s && !(Number.isInteger(s.concurrency) && s.concurrency >= 1 && s.concurrency <= 16)) out.push('suite.concurrency must be an integer from 1 to 16');
  if ('tags' in s && !(Array.isArray(s.tags) && s.tags.every((t) => typeof t === 'string'))) out.push('suite.tags must be a list of tags');
  if ('max_cost_usd' in s && !(typeof s.max_cost_usd === 'number' && s.max_cost_usd > 0)) out.push('suite.max_cost_usd must be a positive number');
  if ('gate' in s) out.push(...validateGate(s.gate));
  return out;
}

export function loadSuite(file) {
  const abs = path.resolve(file);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (err) {
    throw new InputError(`cannot read suite ${file}: ${err.code === 'ENOENT' ? 'file not found' : err.message.slice(0, 120)}`);
  }
  const problems = validateSuite(data);
  if (problems.length) throw new InputError(`suite ${path.basename(abs)} is invalid: ${problems.slice(0, 5).join('; ')}`);
  return { file: abs, dir: path.dirname(abs), suite: data, gate: { ...DEFAULT_GATE, ...(data.gate ?? {}) } };
}
