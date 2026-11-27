import test from 'node:test';
import assert from 'node:assert/strict';
import { DETERMINISTIC, normalizeText, extractNumbers, citedIds } from '../src/scorers/deterministic.js';
import { scoreAttempt, validateScorerSpec } from '../src/scorers/index.js';
import { checkSchema, validate } from '../src/scorers/jsonschema.js';

const run = (type, spec, output, c = {}, result = {}) => DETERMINISTIC[type]({ type, ...spec }, { output, case: c, result });

test('exact and normalised match', () => {
  assert.equal(run('exact', {}, 'Paris\r\n', { expected: 'Paris' }).pass, true);
  assert.equal(run('exact', {}, 'paris', { expected: 'Paris' }).pass, false);
  assert.equal(run('normalized', {}, 'The  Paris!', { expected: 'paris' }).pass, true);
  assert.equal(normalizeText('Ｆｕｌｌ width, A test.'), 'full width test');
});

test('contains all and any, with facts as the default values', () => {
  const c = { facts: ['10 days', 'hand tools'] };
  const all = run('contains_all', {}, 'Hand tools: 10 days.', c);
  assert.equal(all.pass, true);
  const part = run('contains_all', {}, 'Hand tools are lent.', c);
  assert.equal(part.pass, false);
  assert.equal(part.score, 0.5);
  assert.match(part.detail, /missing 1 of 2/);
  assert.equal(run('contains_any', { values: ['parent', 'guardian'] }, 'A guardian signs.').pass, true);
  assert.equal(run('contains_any', { values: ['Lent'], case_sensitive: true }, 'lent').pass, false);
  assert.equal(run('contains_all', { values: ['cat'] }, 'concatenate').pass, false, 'word boundaries');
});

test('regex and numeric with tolerance, thousands groups and pick', () => {
  assert.equal(run('regex', { pattern: 'do(es)? not cover', flags: 'i' }, 'The documents DO NOT COVER it').pass, true);
  assert.deepEqual(extractNumbers('pay 1,234.50 EUR or 12 or -3 or 1 000'), [1234.5, 12, -3, 1000]);
  assert.equal(run('numeric', { value: 1.5 }, 'It is 1.50 EUR per day').pass, true);
  assert.equal(run('numeric', { value: 100, tolerance: 0.05, relative: true }, 'about 104').pass, true);
  assert.equal(run('numeric', { value: 100, tolerance: 0.05, relative: true }, 'about 106').pass, false);
  assert.equal(run('numeric', {}, 'answer 42', { expected: '42' }).pass, true);
  assert.equal(run('numeric', { value: 30, pick: 'first' }, '37.50 capped at 30').pass, false);
  assert.match(run('numeric', { value: 3 }, 'no digits').detail, /no number/);
});

test('JSON schema subset and the scorer', () => {
  const schema = { type: 'object', required: ['name', 'age'], additionalProperties: false, properties: { name: { type: 'string', minLength: 1 }, age: { type: 'integer', minimum: 0 }, tags: { type: 'array', items: { enum: ['a', 'b'] } } } };
  assert.deepEqual(checkSchema(schema), []);
  assert.match(checkSchema({ type: 'object', oneOf: [] })[0], /unsupported keyword "oneOf"/);
  assert.deepEqual(validate(schema, { name: 'x', age: 3, tags: ['a'] }), []);
  const bad = validate(schema, { name: '', age: 2.5, extra: 1, tags: ['c'] });
  assert.ok(bad.some((p) => /shorter than 1/.test(p)));
  assert.ok(bad.some((p) => /should be integer/.test(p)));
  assert.ok(bad.some((p) => /unexpected property "extra"/.test(p)));
  assert.ok(bad.some((p) => /\/tags\/0 is not one of/.test(p)));
  assert.equal(run('json_schema', { schema }, '{"name":"a","age":1}').pass, true);
  assert.equal(run('json_schema', { schema }, 'Sure! {"name":"a","age":1}').pass, false);
  assert.equal(run('json_schema', { schema, extract: true }, 'Sure!\n```json\n{"name":"a","age":1}\n```').pass, true);
});

test('citation scorer: markers and returned lists, allowed ids with chunk suffixes', () => {
  assert.deepEqual(citedIds('see [fees#1] and [hours]', { citations: ['loans'] }).sort(), ['fees#1', 'hours', 'loans']);
  assert.equal(run('citation', { allowed: ['fees'] }, 'x [fees#2]').pass, true);
  const bad = run('citation', { allowed: ['fees'] }, 'x [fees#2] [donations#1]');
  assert.equal(bad.pass, false);
  assert.match(bad.detail, /not allowed: donations#1/);
  assert.equal(run('citation', { min: 2 }, 'x [a]').pass, false);
  assert.equal(run('citation', {}, 'no markers').pass, false);
});

test('scorer specs are closed and checked against the case', () => {
  assert.deepEqual(validateScorerSpec({ type: 'numeric', value: 3 }, {}, 's'), []);
  assert.match(validateScorerSpec({ type: 'numerik' }, {}, 's')[0], /is not one of/);
  assert.match(validateScorerSpec({ type: 'exact', valeu: 1 }, { expected: 'x' }, 's')[0], /unknown key "valeu"/);
  assert.match(validateScorerSpec({ type: 'exact' }, {}, 's')[0], /needs the case field "expected"/);
  assert.match(validateScorerSpec({ type: 'contains_all' }, {}, 's')[0], /needs "values" or the case field "facts"/);
  assert.match(validateScorerSpec({ type: 'regex', pattern: '(' }, {}, 's')[0], /pattern is invalid/);
  assert.match(validateScorerSpec({ type: 'regex', pattern: 'a', flags: 'g' }, {}, 's')[0], /flags may only use/);
  assert.match(validateScorerSpec({ type: 'numeric' }, { expected: 'ten' }, 's')[0], /numeric "expected"/);
  assert.match(validateScorerSpec({ type: 'json_schema', schema: { allOf: [] } }, {}, 's')[0], /unsupported keyword/);
});

test('composition: all, any, weights and negate', async () => {
  const c = { id: 'x', expected: 'Paris', scorers: [{ type: 'exact', weight: 3 }, { type: 'regex', pattern: 'London', negate: true }] };
  const ok = await scoreAttempt(c, { output: 'Paris' });
  assert.equal(ok.pass, true);
  assert.equal(ok.score, 1);
  const wrong = await scoreAttempt(c, { output: 'Paris or London' });
  assert.equal(wrong.pass, false);
  assert.equal(wrong.score, 0);
  const anyCase = { ...c, pass: 'any' };
  const partial = await scoreAttempt(anyCase, { output: 'not Paris, London' });
  assert.equal(partial.pass, false);
  const judged = await scoreAttempt({ id: 'j', input: 'q', scorers: [{ type: 'judge' }] }, { output: 'a' });
  assert.equal(judged.pass, false);
  assert.match(judged.scorers[0].detail, /no judge configured/);
  const boom = await scoreAttempt({ id: 'j', input: 'q', scorers: [{ type: 'judge' }] }, { output: 'a' }, { judge: async () => { throw new Error('reply failed validation'); } });
  assert.equal(boom.pass, false);
  assert.equal(boom.scorers[0].error, 'judge failed');
});
