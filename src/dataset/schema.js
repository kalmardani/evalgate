// Dataset format, version 1. JSONL, the first line a header, every other line
// one case. CRLF is accepted. Blank lines and lines starting with // are
// skipped. Every object is closed: unknown keys are errors, so a typo cannot
// silently switch a check off.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateScorerSpec } from '../scorers/index.js';

export const DATASET_SCHEMA = 'evalgate.dataset/1';
export const LIMITS = { lineBytes: 1024 * 1024, cases: 10_000, inputChars: 20_000 };
const ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;
const TAG_RE = /^[A-Za-z0-9._-]{1,40}$/;
const SPLIT_RE = /^[A-Za-z0-9_-]{1,20}$/;
const CASE_KEYS = ['id', 'input', 'context', 'expected', 'facts', 'tags', 'split', 'scorers', 'pass', 'notes'];
const HEADER_KEYS = ['schema', 'name', 'description', 'default_scorers'];

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputError';
  }
}

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** Hash of file text with line endings normalised, so Windows and Unix agree. */
export function textHash(text) {
  return sha256(String(text).replace(/\r\n?/g, '\n'));
}

const strList = (v, max, each) => Array.isArray(v) && v.length <= max && v.every(each);

function checkCase(c, line, defaults) {
  const where = `line ${line}`;
  const errors = [];
  if (!c || typeof c !== 'object' || Array.isArray(c)) return [`${where} is not a JSON object`];
  for (const k of Object.keys(c)) if (!CASE_KEYS.includes(k)) errors.push(`${where} has an unknown key "${k.slice(0, 40)}"`);
  if (typeof c.id !== 'string' || !ID_RE.test(c.id)) errors.push(`${where} needs an "id" of 1 to 80 letters, digits or . _ : -`);
  const inputOk =
    (typeof c.input === 'string' && c.input.trim().length > 0 && c.input.length <= LIMITS.inputChars) ||
    (c.input && typeof c.input === 'object' && !Array.isArray(c.input));
  if (!inputOk) errors.push(`${where} needs an "input", a non empty string up to ${LIMITS.inputChars} characters or an object`);
  if ('context' in c && !(typeof c.context === 'string' || strList(c.context, 50, (s) => typeof s === 'string'))) {
    errors.push(`${where} "context" must be a string or a list of strings`);
  }
  if ('expected' in c && !(typeof c.expected === 'string' && c.expected.length <= LIMITS.inputChars)) errors.push(`${where} "expected" must be a string`);
  if ('facts' in c && !strList(c.facts, 50, (s) => typeof s === 'string' && s.length > 0 && s.length <= 500)) {
    errors.push(`${where} "facts" must be a list of 1 to 50 short strings`);
  }
  if ('tags' in c && !strList(c.tags, 20, (s) => typeof s === 'string' && TAG_RE.test(s))) errors.push(`${where} "tags" must be up to 20 tags of letters, digits or . _ -`);
  if ('split' in c && !(typeof c.split === 'string' && SPLIT_RE.test(c.split))) errors.push(`${where} "split" must be a short name`);
  if ('pass' in c && !['all', 'any'].includes(c.pass)) errors.push(`${where} "pass" must be all or any`);
  if ('notes' in c && typeof c.notes !== 'string') errors.push(`${where} "notes" must be a string`);
  const scorers = c.scorers ?? defaults;
  if (!Array.isArray(scorers) || scorers.length === 0 || scorers.length > 10) {
    errors.push(`${where} needs "scorers", a list of 1 to 10 scorer specs (or default_scorers in the header)`);
  } else if (errors.length === 0) {
    scorers.forEach((s, i) => errors.push(...validateScorerSpec(s, c, `${where} scorers[${i}]`)));
  }
  return errors;
}

/**
 * Parse dataset text. Never throws for content problems; returns them.
 * @returns {{header: object|null, cases: object[], errors: string[], lines: number[]}}
 */
export function parseDataset(text) {
  const errors = [];
  const cases = [];
  const lines = [];
  let header = null;
  const raw = String(text).replace(/^﻿/, '').split(/\r?\n/);
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i].trim();
    if (!s || s.startsWith('//')) continue;
    const lineNo = i + 1;
    if (Buffer.byteLength(s) > LIMITS.lineBytes) {
      errors.push(`line ${lineNo} is longer than 1 MB`);
      continue;
    }
    let obj;
    try {
      obj = JSON.parse(s);
    } catch (err) {
      errors.push(`line ${lineNo} is not valid JSON (${err.message.slice(0, 80)})`);
      continue;
    }
    if (header === null && cases.length === 0 && obj && typeof obj === 'object' && 'schema' in obj && !('id' in obj)) {
      header = obj;
      if (obj.schema !== DATASET_SCHEMA) errors.push(`line ${lineNo} header schema must be "${DATASET_SCHEMA}"`);
      for (const k of Object.keys(obj)) if (!HEADER_KEYS.includes(k)) errors.push(`line ${lineNo} header has an unknown key "${k.slice(0, 40)}"`);
      if (typeof obj.name !== 'string' || obj.name.length === 0 || obj.name.length > 80) errors.push(`line ${lineNo} header needs a "name" of 1 to 80 characters`);
      continue;
    }
    if (header === null && cases.length === 0) errors.push(`line ${lineNo} comes before the header; the first line must be {"schema":"${DATASET_SCHEMA}","name":"..."}`);
    const problems = checkCase(obj, lineNo, header?.default_scorers);
    errors.push(...problems);
    if (problems.length === 0) {
      cases.push({ ...obj, scorers: obj.scorers ?? header?.default_scorers, split: obj.split ?? 'test', tags: obj.tags ?? [] });
      lines.push(lineNo);
    }
    if (cases.length > LIMITS.cases) {
      errors.push(`more than ${LIMITS.cases} cases`);
      break;
    }
  }
  if (header === null) errors.push(`missing header line {"schema":"${DATASET_SCHEMA}","name":"..."}`);
  const seen = new Map();
  cases.forEach((c, i) => {
    if (seen.has(c.id)) errors.push(`line ${lines[i]} repeats the id "${c.id}" from line ${seen.get(c.id)}`);
    else seen.set(c.id, lines[i]);
  });
  return { header, cases, errors, lines };
}

/** Load a dataset file and fail on any problem. */
export function loadDataset(file) {
  const abs = path.resolve(file);
  let text;
  try {
    text = fs.readFileSync(abs, 'utf8');
  } catch {
    throw new InputError(`dataset not found: ${file}`);
  }
  const parsed = parseDataset(text);
  if (parsed.errors.length) {
    const more = parsed.errors.length > 5 ? ` and ${parsed.errors.length - 5} more, run evalgate lint` : '';
    throw new InputError(`dataset ${path.basename(abs)} is invalid: ${parsed.errors.slice(0, 5).join('; ')}${more}`);
  }
  return { file: abs, name: parsed.header.name, header: parsed.header, cases: parsed.cases, lines: parsed.lines, hash: textHash(text) };
}

/** Select cases by split and tags (a case matches when it has any of the tags). */
export function selectCases(cases, { split, tags, ids, limit } = {}) {
  let out = cases;
  if (split) out = out.filter((c) => c.split === split);
  if (tags?.length) out = out.filter((c) => c.tags.some((t) => tags.includes(t)));
  if (ids?.length) out = out.filter((c) => ids.includes(c.id));
  if (limit) out = out.slice(0, limit);
  return out;
}
