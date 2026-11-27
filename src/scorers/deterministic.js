// Deterministic scorers. Each takes the scorer spec and the context
// {output, case, result} and returns {pass, score, detail}. None of them calls a
// model, so they run in every CI job for free.
import { validate as validateJson } from './jsonschema.js';
import { extractJson } from '../model/structured.js';

const MAX_SCAN = 200_000;

/** Lowercase, NFKC, drop punctuation and symbols, drop a, an, the, collapse spaces. */
export function normalizeText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\b(a|an|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const lf = (s) => String(s ?? '').replace(/\r\n?/g, '\n');

function exact(spec, { output, case: c }) {
  const ok = lf(output).trim() === lf(c.expected).trim();
  return { pass: ok, score: ok ? 1 : 0, detail: ok ? 'equal to expected' : 'differs from expected' };
}

function normalized(spec, { output, case: c }) {
  const ok = normalizeText(output) === normalizeText(c.expected);
  return { pass: ok, score: ok ? 1 : 0, detail: ok ? 'equal after normalisation' : 'differs after normalisation' };
}

function containsList(spec, { output, case: c }, mode) {
  const values = spec.values ?? c.facts ?? [];
  const hay = spec.case_sensitive ? String(output).slice(0, MAX_SCAN) : ` ${normalizeText(String(output).slice(0, MAX_SCAN))} `;
  const found = [];
  const missing = [];
  for (const v of values) {
    const needle = spec.case_sensitive ? v : normalizeText(v);
    const hit = spec.case_sensitive ? hay.includes(needle) : needle.length > 0 && hay.includes(` ${needle} `);
    (hit ? found : missing).push(v);
  }
  if (mode === 'all') {
    const score = values.length ? found.length / values.length : 0;
    return {
      pass: values.length > 0 && missing.length === 0,
      score,
      detail: missing.length ? `missing ${missing.length} of ${values.length}: ${missing.slice(0, 5).join(' | ')}` : `all ${values.length} found`,
    };
  }
  const ok = found.length > 0;
  return { pass: ok, score: ok ? 1 : 0, detail: ok ? `found: ${found.slice(0, 3).join(' | ')}` : `none of ${values.length} found` };
}

function regex(spec, { output }) {
  const re = new RegExp(spec.pattern, spec.flags ?? '');
  const ok = re.test(String(output).slice(0, MAX_SCAN));
  return { pass: ok, score: ok ? 1 : 0, detail: ok ? 'pattern matched' : 'pattern not matched' };
}

/** Numbers in text. Accepts 1,234.5 and 1 234 as thousands groups and a decimal point. */
export function extractNumbers(text) {
  const out = [];
  const re = /[-+]?(?:\d{1,3}(?:[,  ]\d{3})+|\d+)(?:\.\d+)?/g;
  for (const m of String(text).slice(0, MAX_SCAN).matchAll(re)) {
    const n = Number(m[0].replace(/[,  ]/g, ''));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

function numeric(spec, { output, case: c }) {
  const target = spec.value ?? Number(c.expected);
  const tol = spec.tolerance ?? 0;
  const nums = extractNumbers(output);
  const pick = spec.pick ?? 'any';
  const candidates = pick === 'first' ? nums.slice(0, 1) : pick === 'last' ? nums.slice(-1) : nums;
  const within = (x) => Math.abs(x - target) <= (spec.relative ? tol * Math.abs(target) : tol) + 1e-12;
  const hit = candidates.find(within);
  if (hit !== undefined) return { pass: true, score: 1, detail: `found ${hit}, expected ${target}` };
  return { pass: false, score: 0, detail: nums.length ? `no number within tolerance of ${target} (saw ${nums.slice(0, 5).join(', ')})` : 'no number in the output' };
}

function jsonSchema(spec, { output }) {
  let value;
  if (spec.extract) {
    const r = extractJson(output);
    if (!r.ok) return { pass: false, score: 0, detail: r.error };
    value = r.value;
  } else {
    try {
      value = JSON.parse(String(output).trim());
    } catch (err) {
      return { pass: false, score: 0, detail: `not valid JSON (${err.message.slice(0, 80)})` };
    }
  }
  const problems = validateJson(spec.schema, value);
  return problems.length
    ? { pass: false, score: 0, detail: problems.slice(0, 3).join('; ') }
    : { pass: true, score: 1, detail: 'valid against the schema' };
}

const CITE_RE = /\[([A-Za-z0-9._:#/-]{1,80})\]/g;

/** Citation markers in the text plus a `citations` array the target returned. */
export function citedIds(output, result) {
  const ids = new Set();
  for (const m of String(output).slice(0, MAX_SCAN).matchAll(CITE_RE)) ids.add(m[1]);
  if (Array.isArray(result?.citations)) for (const c of result.citations) if (typeof c === 'string' && c.length <= 200) ids.add(c);
  return [...ids];
}

function citation(spec, { output, result }) {
  const ids = citedIds(output, result);
  const min = spec.min ?? 1;
  const allowed = spec.allowed;
  const ok = (id) => !allowed || allowed.some((a) => id === a || id.startsWith(`${a}#`));
  const valid = ids.filter(ok);
  const invalid = ids.filter((id) => !ok(id));
  const pass = valid.length >= min && invalid.length === 0;
  const score = pass ? 1 : valid.length / Math.max(ids.length, min);
  let detail = `${ids.length} citation(s)`;
  if (invalid.length) detail += `, not allowed: ${invalid.slice(0, 5).join(', ')}`;
  if (valid.length < min) detail += `, needs at least ${min} valid`;
  return { pass, score, detail };
}

export const DETERMINISTIC = {
  exact,
  normalized,
  contains_all: (s, ctx) => containsList(s, ctx, 'all'),
  contains_any: (s, ctx) => containsList(s, ctx, 'any'),
  regex,
  numeric,
  json_schema: jsonSchema,
  citation,
};
