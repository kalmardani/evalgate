// Shared test helpers. No network anywhere in the test suite.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeAdapter } from '../src/model/fake.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXAMPLES = path.join(ROOT, 'examples');
export const DOCS_QA = path.join(EXAMPLES, 'docs-qa');

export function tmpDir(prefix = 'evalgate-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function writeJsonl(file, header, rows) {
  const lines = [];
  if (header) lines.push(JSON.stringify(header));
  for (const r of rows) lines.push(JSON.stringify(r));
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}

export const HEADER = { schema: 'evalgate.dataset/1', name: 'test-set' };

/** A fake adapter whose replies come from a function of the request. */
export function scriptedAdapter(fn, model = 'fake-1') {
  return createFakeAdapter({ responses: Array.from({ length: 10_000 }, () => fn), model });
}

/** Write a suite folder with a dataset, an optional rubric and a suite file. */
export function makeSuite(dir, { cases, target, rubric, gate, extra = {} }) {
  fs.mkdirSync(dir, { recursive: true });
  writeJsonl(path.join(dir, 'dataset.jsonl'), HEADER, cases);
  const suite = { schema: 'evalgate.suite/1', name: 'test-suite', dataset: 'dataset.jsonl', target, ...extra };
  if (rubric) {
    fs.writeFileSync(path.join(dir, 'rubric.json'), JSON.stringify(rubric, null, 2));
    suite.rubric = 'rubric.json';
  }
  if (gate) suite.gate = gate;
  fs.writeFileSync(path.join(dir, 'evalgate.json'), JSON.stringify(suite, null, 2));
  return path.join(dir, 'evalgate.json');
}

export const RUBRIC = {
  schema: 'evalgate.rubric/1',
  name: 'test-rubric',
  version: '1',
  task: 'Score the answer against the reference.',
  criteria: [{ id: 'correct', description: 'Same facts as the reference.' }],
  scale: { min: 1, max: 4, pass: 3, levels: { 1: 'wrong', 2: 'partly', 3: 'mostly', 4: 'fully' } },
};

export const KEYWORD_AGENT = path.join(EXAMPLES, 'agents', 'keyword-agent.js');

/** Capture io for main(). */
export function captureIo(extra = {}) {
  const out = [];
  const err = [];
  return {
    io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), ...extra },
    out: () => out.join(''),
    err: () => err.join(''),
  };
}
