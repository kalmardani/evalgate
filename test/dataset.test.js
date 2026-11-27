import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseDataset, loadDataset, selectCases, textHash } from '../src/dataset/schema.js';
import { lintDataset, renderLint } from '../src/dataset/lint.js';
import { DOCS_QA, EXAMPLES, tmpDir } from './_helpers.js';

const H = JSON.stringify({ schema: 'evalgate.dataset/1', name: 'd' });
const row = (o) => JSON.stringify({ scorers: [{ type: 'regex', pattern: 'x' }], tags: ['t'], ...o });

test('header, CRLF, comments and defaults', () => {
  const text = [H, '// a comment', row({ id: 'a', input: 'q one' }), '', row({ id: 'b', input: { x: 1 }, split: 'dev' })].join('\r\n');
  const r = parseDataset(text);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.cases.map((c) => [c.id, c.split]), [['a', 'test'], ['b', 'dev']]);
  assert.equal(textHash('a\r\nb'), textHash('a\nb'));
  const withDefaults = parseDataset([JSON.stringify({ schema: 'evalgate.dataset/1', name: 'd', default_scorers: [{ type: 'regex', pattern: 'y' }] }), JSON.stringify({ id: 'c', input: 'q' })].join('\n'));
  assert.deepEqual(withDefaults.errors, []);
  assert.equal(withDefaults.cases[0].scorers[0].pattern, 'y');
});

test('invalid content is reported with line numbers, never silently dropped', () => {
  const text = [
    row({ id: 'early', input: 'q' }),
    H,
    '{not json',
    row({ id: 'bad id!', input: 'q' }),
    row({ id: 'nofield' }),
    row({ id: 'typo', input: 'q', expectd: 'x' }),
    row({ id: 'dup', input: 'q1' }),
    row({ id: 'dup', input: 'q2' }),
    JSON.stringify({ id: 'noscorer', input: 'q' }),
  ].join('\n');
  const { errors } = parseDataset(text);
  const all = errors.join('\n');
  assert.match(all, /line 1 comes before the header/);
  assert.match(all, /missing header line|header schema/);
  assert.match(all, /line 3 is not valid JSON/);
  assert.match(all, /line 4 needs an "id"/);
  assert.match(all, /line 5 needs an "input"/);
  assert.match(all, /line 6 has an unknown key "expectd"/);
  assert.match(all, /line 8 repeats the id "dup" from line 7/);
  assert.match(all, /line 9 needs "scorers"/);
  const dir = tmpDir();
  const f = path.join(dir, 'd.jsonl');
  fs.writeFileSync(f, text);
  assert.throws(() => loadDataset(f), /is invalid: .*and \d+ more, run evalgate lint/);
});

test('lint finds duplicates, leakage between splits and missing fields', () => {
  const text = [
    H,
    row({ id: 'a', input: 'How long is a loan?' }),
    row({ id: 'b', input: 'how long is a LOAN' }),
    row({ id: 'c', input: 'How long is a loan?', split: 'dev' }),
    row({ id: 'd', input: 'What does Basic membership cost for one year at the library?', split: 'dev' }),
    row({ id: 'e', input: 'What does Basic membership cost for one year at the library today?' }),
    row({ id: 'f', input: 'Tell me the opening hours', expected: 'Tuesday to Friday from three to seven', split: 'dev' }),
    row({ id: 'g', input: 'Is it true that the library opens Tuesday to Friday from three to seven?' }),
    JSON.stringify({ id: 'h', input: 'untagged', scorers: [{ type: 'judge' }] }),
  ].join('\n');
  const r = lintDataset(text);
  const codes = r.findings.map((f) => f.code);
  assert.ok(codes.includes('duplicate'), 'a and b');
  assert.ok(codes.includes('leakage'), 'a and c');
  assert.ok(codes.includes('near_leakage'), 'd and e');
  assert.ok(codes.includes('answer_leakage'), 'f and g');
  assert.ok(codes.includes('no_tags'));
  assert.ok(codes.includes('judge_without_reference'));
  assert.ok(codes.includes('small'));
  assert.match(renderLint(r, 'x.jsonl'), /\d+ error\(s\), \d+ warning\(s\)/);
});

test('the shipped datasets lint clean and select by split and tag', () => {
  for (const f of [path.join(DOCS_QA, 'dataset.jsonl'), path.join(EXAMPLES, 'command-agent', 'dataset.jsonl')]) {
    const r = lintDataset(fs.readFileSync(f, 'utf8'));
    assert.deepEqual(r.findings.filter((x) => x.level !== 'info'), [], f);
  }
  const d = loadDataset(path.join(DOCS_QA, 'dataset.jsonl'));
  assert.ok(d.cases.length >= 20);
  assert.equal(selectCases(d.cases, { tags: ['smoke'] }).length, 6);
  assert.ok(selectCases(d.cases, { split: 'dev' }).every((c) => c.split === 'dev'));
  assert.deepEqual(selectCases(d.cases, { ids: ['sunday'] }).map((c) => c.id), ['sunday']);
});
