// Scorer registry, spec validation and per case composition. A case passes
// when all (or any, with "pass": "any") of its scorers pass; its score is the
// weighted mean of the scorer scores. Judge scorers are delegated to the judge
// function the run passes in, everything else runs in code.
import { DETERMINISTIC } from './deterministic.js';
import { checkSchema } from './jsonschema.js';

const COMMON = ['type', 'weight', 'negate'];
const KEYS = {
  exact: [],
  normalized: [],
  contains_all: ['values', 'case_sensitive'],
  contains_any: ['values', 'case_sensitive'],
  regex: ['pattern', 'flags'],
  numeric: ['value', 'tolerance', 'relative', 'pick'],
  json_schema: ['schema', 'extract'],
  citation: ['min', 'allowed'],
  judge: ['rubric', 'min_score'],
};
export const SCORER_TYPES = Object.keys(KEYS);

const isStrList = (v, max = 50) => Array.isArray(v) && v.length > 0 && v.length <= max && v.every((s) => typeof s === 'string' && s.length > 0 && s.length <= 500);

/** Problems with one scorer spec in the context of its case. */
export function validateScorerSpec(spec, c, where) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return [`${where} must be an object`];
  const t = spec.type;
  if (!SCORER_TYPES.includes(t)) return [`${where}.type "${String(t).slice(0, 30)}" is not one of ${SCORER_TYPES.join(', ')}`];
  const out = [];
  for (const k of Object.keys(spec)) if (!COMMON.includes(k) && !KEYS[t].includes(k)) out.push(`${where} (${t}) has an unknown key "${k.slice(0, 40)}"`);
  if ('weight' in spec && !(typeof spec.weight === 'number' && spec.weight > 0 && spec.weight <= 100)) out.push(`${where}.weight must be a number above 0`);
  if ('negate' in spec && typeof spec.negate !== 'boolean') out.push(`${where}.negate must be true or false`);
  const hasExpected = typeof c.expected === 'string' && c.expected.length > 0;
  switch (t) {
    case 'exact':
    case 'normalized':
      if (!hasExpected) out.push(`${where} (${t}) needs the case field "expected"`);
      break;
    case 'contains_all':
    case 'contains_any':
      if ('values' in spec && !isStrList(spec.values)) out.push(`${where}.values must be 1 to 50 non empty strings`);
      if (!('values' in spec) && !isStrList(c.facts)) out.push(`${where} (${t}) needs "values" or the case field "facts"`);
      if ('case_sensitive' in spec && typeof spec.case_sensitive !== 'boolean') out.push(`${where}.case_sensitive must be true or false`);
      break;
    case 'regex':
      if (typeof spec.pattern !== 'string' || spec.pattern.length === 0 || spec.pattern.length > 2000) out.push(`${where}.pattern must be a string of 1 to 2000 characters`);
      else if ('flags' in spec && !(typeof spec.flags === 'string' && /^[imsu]*$/.test(spec.flags))) out.push(`${where}.flags may only use i, m, s and u`);
      else {
        try {
          new RegExp(spec.pattern, spec.flags ?? '');
        } catch (err) {
          out.push(`${where}.pattern is invalid (${err.message.slice(0, 80)})`);
        }
      }
      break;
    case 'numeric':
      if ('value' in spec && !Number.isFinite(spec.value)) out.push(`${where}.value must be a number`);
      if (!('value' in spec) && !(hasExpected && Number.isFinite(Number(c.expected)))) out.push(`${where} (numeric) needs "value" or a numeric "expected"`);
      if ('tolerance' in spec && !(typeof spec.tolerance === 'number' && spec.tolerance >= 0)) out.push(`${where}.tolerance must be a number of at least 0`);
      if ('relative' in spec && typeof spec.relative !== 'boolean') out.push(`${where}.relative must be true or false`);
      if ('pick' in spec && !['any', 'first', 'last'].includes(spec.pick)) out.push(`${where}.pick must be any, first or last`);
      break;
    case 'json_schema':
      out.push(...checkSchema(spec.schema, `${where}.schema`));
      if ('extract' in spec && typeof spec.extract !== 'boolean') out.push(`${where}.extract must be true or false`);
      break;
    case 'citation':
      if ('min' in spec && !(Number.isInteger(spec.min) && spec.min >= 1 && spec.min <= 50)) out.push(`${where}.min must be an integer from 1 to 50`);
      if ('allowed' in spec && !isStrList(spec.allowed, 500)) out.push(`${where}.allowed must be a list of ids`);
      break;
    case 'judge':
      if ('rubric' in spec && (typeof spec.rubric !== 'string' || spec.rubric.length === 0)) out.push(`${where}.rubric must be a file path`);
      if ('min_score' in spec && !Number.isInteger(spec.min_score)) out.push(`${where}.min_score must be an integer`);
      break;
    default:
      break;
  }
  return out;
}

/** True when any case in the list needs a judge. */
export function needsJudge(cases) {
  return cases.some((c) => c.scorers.some((s) => s.type === 'judge'));
}

/**
 * Run every scorer of a case on one output.
 * @param {object} c the case
 * @param {{output: string, result: object}} attempt
 * @param {{judge?: (c, output, spec) => Promise<object>}} deps
 */
export async function scoreAttempt(c, attempt, deps = {}) {
  const ctx = { output: String(attempt.output ?? ''), case: c, result: attempt.result ?? {} };
  const results = [];
  for (const spec of c.scorers) {
    let r;
    if (spec.type === 'judge') {
      if (!deps.judge) r = { pass: false, score: 0, detail: 'no judge configured', error: 'no judge' };
      else {
        try {
          r = await deps.judge(c, ctx.output, spec);
        } catch (err) {
          r = { pass: false, score: 0, detail: `judge failed: ${err.message.slice(0, 200)}`, error: 'judge failed' };
        }
      }
    } else {
      try {
        r = DETERMINISTIC[spec.type](spec, ctx);
      } catch (err) {
        r = { pass: false, score: 0, detail: `scorer failed: ${err.message.slice(0, 200)}`, error: 'scorer failed' };
      }
    }
    if (spec.negate && !r.error) r = { ...r, pass: !r.pass, score: 1 - r.score, detail: `not (${r.detail})` };
    results.push({ type: spec.type, weight: spec.weight ?? 1, ...r });
  }
  const mode = c.pass ?? 'all';
  const pass = results.length > 0 && (mode === 'any' ? results.some((r) => r.pass) : results.every((r) => r.pass));
  const wsum = results.reduce((s, r) => s + r.weight, 0);
  const score = wsum ? results.reduce((s, r) => s + r.weight * r.score, 0) / wsum : 0;
  return { pass, score, scorers: results };
}
