// Rubric files. A rubric names the task, the criteria, a short integer scale
// with a description for every level, the pass mark, and a few examples. Its
// hash (canonical JSON plus the judge prompt version) binds a calibration
// record to exactly this rubric.
import fs from 'node:fs';
import path from 'node:path';
import { sha256, InputError } from '../dataset/schema.js';

export const RUBRIC_SCHEMA = 'evalgate.rubric/1';
export const JUDGE_PROMPT_VERSION = 'judge-v1';
export const PAIRWISE_PROMPT_VERSION = 'pairwise-v1';
const KEYS = ['schema', 'name', 'version', 'task', 'criteria', 'scale', 'examples'];

/** JSON with object keys sorted at every level. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function validateRubric(r) {
  const out = [];
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['rubric must be a JSON object'];
  for (const k of Object.keys(r)) if (!KEYS.includes(k)) out.push(`rubric has an unknown key "${k.slice(0, 40)}"`);
  if (r.schema !== RUBRIC_SCHEMA) out.push(`rubric schema must be "${RUBRIC_SCHEMA}"`);
  if (typeof r.name !== 'string' || !r.name || r.name.length > 80) out.push('rubric needs a "name" of 1 to 80 characters');
  if (typeof r.version !== 'string' || !r.version || r.version.length > 40) out.push('rubric needs a "version" string');
  if (typeof r.task !== 'string' || !r.task.trim() || r.task.length > 4000) out.push('rubric needs a "task" of 1 to 4000 characters');
  if (!Array.isArray(r.criteria) || r.criteria.length < 1 || r.criteria.length > 10) out.push('rubric needs 1 to 10 "criteria"');
  else {
    r.criteria.forEach((c, i) => {
      if (!c || typeof c.id !== 'string' || typeof c.description !== 'string' || Object.keys(c).some((k) => !['id', 'description'].includes(k))) {
        out.push(`criteria[${i}] must be {"id", "description"}`);
      }
    });
  }
  const s = r.scale;
  if (!s || typeof s !== 'object') out.push('rubric needs a "scale" {min, max, pass, levels}');
  else {
    if (Object.keys(s).some((k) => !['min', 'max', 'pass', 'levels'].includes(k))) out.push('scale has an unknown key');
    if (!Number.isInteger(s.min) || !Number.isInteger(s.max) || s.max <= s.min || s.max - s.min > 9) out.push('scale min and max must be integers with 2 to 10 levels');
    else {
      if (!Number.isInteger(s.pass) || s.pass <= s.min || s.pass > s.max) out.push('scale pass must be an integer above min and at most max');
      for (let v = s.min; v <= s.max; v++) {
        if (typeof s.levels?.[String(v)] !== 'string' || !s.levels[String(v)].trim()) out.push(`scale levels must describe level ${v}`);
      }
      if (s.levels && Object.keys(s.levels).some((k) => !(Number(k) >= s.min && Number(k) <= s.max))) out.push('scale levels has a key outside min and max');
    }
  }
  if ('examples' in r) {
    if (!Array.isArray(r.examples) || r.examples.length > 6) out.push('examples must be a list of at most 6');
    else {
      r.examples.forEach((e, i) => {
        const ok = e && typeof e.input === 'string' && typeof e.answer === 'string' && Number.isInteger(e.score) && typeof e.reason === 'string';
        if (!ok) out.push(`examples[${i}] needs input, answer, score and reason`);
        else if (s && (e.score < s.min || e.score > s.max)) out.push(`examples[${i}].score is outside the scale`);
      });
    }
  }
  const size = JSON.stringify(r).length;
  if (size > 12_000) out.push('rubric is longer than 12 000 characters');
  return out;
}

export function rubricHash(r) {
  return sha256(`${canonicalJson(r)}\n${JUDGE_PROMPT_VERSION}\n${PAIRWISE_PROMPT_VERSION}`);
}

export function loadRubric(file) {
  const abs = path.resolve(file);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (err) {
    throw new InputError(`cannot read rubric ${file}: ${err.code === 'ENOENT' ? 'file not found' : err.message.slice(0, 120)}`);
  }
  const problems = validateRubric(data);
  if (problems.length) throw new InputError(`rubric ${path.basename(abs)} is invalid: ${problems.slice(0, 5).join('; ')}`);
  return { file: abs, rubric: data, hash: rubricHash(data) };
}

/** Default location of the calibration record for a rubric file. */
export function defaultCalibrationPath(rubricFile) {
  const dir = path.dirname(rubricFile);
  const base = path.basename(rubricFile).replace(/\.json$/i, '');
  return path.join(dir, `${base}.calibration.json`);
}

/** Rubric text for the judge prompt. Rubric content is trusted configuration. */
export function renderRubric(r) {
  const lines = [`Rubric: ${r.name} (version ${r.version})`, '', `Task: ${r.task}`, '', 'Criteria:'];
  for (const c of r.criteria) lines.push(`- ${c.id}: ${c.description}`);
  lines.push('', `Scale from ${r.scale.min} to ${r.scale.max}. An answer passes at ${r.scale.pass} or above.`);
  for (let v = r.scale.max; v >= r.scale.min; v--) lines.push(`${v}: ${r.scale.levels[String(v)]}`);
  if (r.examples?.length) {
    lines.push('', 'Scored examples:');
    for (const e of r.examples) {
      lines.push(`Question: ${e.input}`);
      if (e.reference) lines.push(`Reference: ${e.reference}`);
      lines.push(`Answer: ${e.answer}`, `Score: ${e.score}. ${e.reason}`, '');
    }
  }
  return lines.join('\n');
}
