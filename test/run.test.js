import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { runSuite, JudgeRefusedError } from '../src/run.js';
import { loadSuite } from '../src/suite.js';
import { loadRubric } from '../src/judge/rubric.js';
import { EXAMPLES, RUBRIC, KEYWORD_AGENT, makeSuite, scriptedAdapter, tmpDir } from './_helpers.js';

const agentCfg = { role: 'agent', provider: 'fake', auth: 'none', model: 'agent-1' };
const judgeCfg = { role: 'judge', provider: 'fake', auth: 'none', model: 'judge-1' };
const sourceIds = (user) => [...user.matchAll(/<<<SOURCE (\S+) /g)].map((m) => m[1]);

function writeScript(dir, name, body) {
  const f = path.join(dir, name);
  fs.writeFileSync(f, body);
  return f;
}

test('command target: the example keyword agent over the line protocol', async () => {
  const suite = loadSuite(path.join(EXAMPLES, 'command-agent', 'evalgate.json'));
  const run = await runSuite({ suite });
  assert.equal(run.schema, 'evalgate.run/1');
  assert.equal(run.summary.cases_run, 5);
  assert.equal(run.summary.errors, 0);
  assert.equal(run.summary.pass_rate.value, 0.8);
  assert.equal(run.summary.interval_method, 'wilson');
  assert.ok(run.cases.find((c) => c.id === 'hand-tool-loan').metrics.c === 0);
  assert.equal(run.usage.target.cost_usd, 0);
  assert.ok(run.usage.latency_ms.p50 >= 0);
  assert.deepEqual(run.protocol.target, { type: 'command', command: ['node', '../agents/keyword-agent.js'] });
});

test('command target: crashes, bad lines, wrong ids and timeouts become attempt errors, not a crashed run', async () => {
  const dir = tmpDir();
  const agent = writeScript(
    dir,
    'agent.mjs',
    `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (l) => {
  const r = JSON.parse(l);
  if (r.id === 'crash') process.exit(3);
  if (r.id === 'garbage') return void process.stdout.write('not json\\n');
  if (r.id === 'wrongid') return void process.stdout.write(JSON.stringify({ id: 'other', output: 'x' }) + '\\n');
  if (r.id === 'extra') return void process.stdout.write(JSON.stringify({ id: r.id, output: 'x', debug: 1 }) + '\\n');
  if (r.id === 'reported') return void process.stdout.write(JSON.stringify({ id: r.id, error: 'model quota exhausted' }) + '\\n');
  if (r.id === 'hang') return;
  process.stdout.write(JSON.stringify({ id: r.id, output: 'ok ' + r.input }) + '\\r\\n');
});`,
  );
  const scorers = [{ type: 'regex', pattern: '^ok' }];
  const ids = ['good1', 'crash', 'good2', 'garbage', 'wrongid', 'extra', 'reported', 'hang', 'good3'];
  const file = makeSuite(dir, { cases: ids.map((id) => ({ id, input: id, scorers, tags: ['t'] })), target: { type: 'command', command: [process.execPath, agent], timeout_ms: 500 } });
  const run = await runSuite({ suite: loadSuite(file) });
  const err = (id) => run.cases.find((c) => c.id === id).attempts[0].error ?? '';
  assert.match(err('crash'), /exited \(code 3\)/);
  assert.match(err('garbage'), /not JSON/);
  assert.match(err('wrongid'), /does not match request id/);
  assert.match(err('extra'), /unknown key "debug"/);
  assert.match(err('reported'), /model quota exhausted/);
  assert.match(err('hang'), /did not answer within 500 ms/);
  assert.equal(run.cases.find((c) => c.id === 'good3').attempts[0].pass, true, 'a fresh process after the timeout');
  assert.equal(run.summary.errors, 6);
  const missing = makeSuite(path.join(dir, 'm'), { cases: [{ id: 'a', input: 'a', scorers }], target: { type: 'command', command: ['no-such-program-evalgate'] } });
  const r2 = await runSuite({ suite: loadSuite(missing) });
  assert.match(r2.cases[0].attempts[0].error, /not found|ENOENT|cannot start/);
});

test('http target: POST to a loopback server, header values from env names only', async () => {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen.push({ auth: req.headers.authorization, body: JSON.parse(body) });
    const r = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: r.id, output: `answer ${r.input}`, usage: { input_tokens: 10, output_tokens: 2, cost_usd: 0.001 } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const dir = tmpDir();
    const url = `http://127.0.0.1:${server.address().port}/eval`;
    const file = makeSuite(dir, { cases: [{ id: 'a', input: '42', context: ['c1'], scorers: [{ type: 'numeric', value: 42 }], tags: ['t'] }], target: { type: 'http', url, headers_env: { authorization: 'MY_TARGET_TOKEN' } } });
    const run = await runSuite({ suite: loadSuite(file), deps: { env: { MY_TARGET_TOKEN: 'Bearer t0k' } } });
    assert.equal(run.summary.pass_rate.value, 1);
    assert.equal(seen[0].auth, 'Bearer t0k');
    assert.deepEqual(seen[0].body, { id: 'a', run: 0, input: '42', context: ['c1'] });
    assert.deepEqual([run.usage.target.input_tokens, run.usage.target.cost_usd], [10, 0.001]);
    assert.ok(!JSON.stringify(run).includes('t0k'));
    await assert.rejects(runSuite({ suite: loadSuite(file), deps: { env: {} } }), /MY_TARGET_TOKEN is not set/);
    const remote = makeSuite(path.join(dir, 'r'), { cases: [{ id: 'a', input: 'x', scorers: [{ type: 'regex', pattern: 'x' }] }], target: { type: 'http', url: 'http://example.test/eval' } });
    await assert.rejects(runSuite({ suite: loadSuite(remote) }), /must use https unless it points at localhost/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

function agentSuite(dir, extra = {}) {
  const cases = [
    { id: 'late', input: 'How much is the late fee?', expected: '1.50 EUR per day', tags: ['numeric'], scorers: [{ type: 'numeric', value: 1.5 }, { type: 'citation', allowed: ['fees'] }] },
    { id: 'judged', input: 'What does Basic cost?', expected: '25 EUR', tags: ['judge'], scorers: [{ type: 'judge' }] },
  ];
  return makeSuite(dir, { cases, target: { type: 'builtin', agent: 'rag', corpus: path.join(EXAMPLES, 'corpus') }, rubric: RUBRIC, ...extra });
}

const ragFake = () =>
  scriptedAdapter((req) => {
    const ids = sourceIds(req.user);
    return /late fee/.test(req.user) ? { answer: 'Late fees are 1.50 EUR per item per day.', citations: [ids.find((i) => i.startsWith('fees'))], answerable: true } : { answer: 'Basic is 25 EUR per year.', citations: [ids[0]], answerable: true };
  }, 'agent-1');
const judgeFake = (model = 'judge-1') => scriptedAdapter(() => ({ score: 4, reason: 'matches the reference' }), model);

function writeCalibration(dir, overrides = {}) {
  const { hash } = loadRubric(path.join(dir, 'rubric.json'));
  const rec = { schema: 'evalgate.calibration/1', created_at: new Date().toISOString(), rubric: { name: RUBRIC.name, version: '1', hash }, judge: { provider: 'fake', model: 'judge-1', prompt_version: 'judge-v1' }, metrics: { kappa: 0.9 }, thresholds: { max_age_days: 90 }, status: 'passed', reasons: [], ...overrides };
  fs.writeFileSync(path.join(dir, 'rubric.calibration.json'), JSON.stringify(rec));
}

test('built in agent with a judge: refused without calibration, marked when forced, accepted when calibrated', async () => {
  const dir = tmpDir();
  const suite = loadSuite(agentSuite(dir));
  const deps = { fakeAgent: ragFake(), fakeJudge: judgeFake() };
  await assert.rejects(runSuite({ suite, agentCfg, judgeCfg, deps }), (err) => err instanceof JudgeRefusedError && /judge uncalibrated, no calibration record/.test(err.message));
  await assert.rejects(runSuite({ suite, agentCfg, judgeCfg: null, deps }), /--judge-provider/);
  const forced = await runSuite({ suite, agentCfg, judgeCfg, options: { forceJudge: true }, deps });
  assert.deepEqual([forced.judge_status, forced.judge_forced], ['uncalibrated', true]);
  assert.ok(forced.warnings.some((w) => /was forced/.test(w)));
  writeCalibration(dir);
  const ok = await runSuite({ suite, agentCfg, judgeCfg, deps: { fakeAgent: ragFake(), fakeJudge: judgeFake() } });
  assert.equal(ok.judge_status, 'calibrated');
  assert.equal(ok.summary.pass_rate.value, 1);
  const judged = ok.cases.find((c) => c.id === 'judged').attempts[0].scorers[0];
  assert.deepEqual([judged.judge.score, judged.pass, judged.score], [4, true, 1]);
  assert.equal(ok.usage.judge.calls, 1);
  assert.deepEqual(ok.protocol.agent, { provider: 'fake', auth: 'none', model: 'agent-1' });
  assert.equal(ok.protocol.rubrics[0].status, 'calibrated');
  const renamed = await runSuite({ suite, agentCfg, judgeCfg, deps: { fakeAgent: ragFake(), fakeJudge: judgeFake('judge-2') } });
  assert.equal(renamed.judge_status, 'stale', 'the provider answered with another model');
  writeCalibration(dir, { status: 'failed', reasons: ['kappa 0.31 is below 0.6'] });
  await assert.rejects(runSuite({ suite, agentCfg, judgeCfg, deps }), /judge failed, kappa 0\.31 is below 0\.6/);
  const same = await runSuite({ suite, agentCfg: { ...agentCfg, model: 'judge-1' }, judgeCfg, options: { forceJudge: true }, deps: { fakeAgent: ragFake(), fakeJudge: judgeFake() } });
  assert.ok(same.warnings.some((w) => /same model as the agent/.test(w)));
});

test('k attempts give pass@k and pass^k, the budget stops new work', async () => {
  const dir = tmpDir();
  const cases = [
    { id: 'steady', input: 'a', scorers: [{ type: 'regex', pattern: 'yes' }], tags: ['t'] },
    { id: 'flaky', input: 'b', scorers: [{ type: 'regex', pattern: 'yes' }], tags: ['t'] },
  ];
  const agent = writeScript(
    dir,
    'flaky.mjs',
    `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (l) => {
  const r = JSON.parse(l);
  const ok = r.id === 'steady' || r.run % 2 === 0;
  process.stdout.write(JSON.stringify({ id: r.id, output: ok ? 'yes' : 'no', usage: { cost_usd: 0.4 } }) + '\\n');
});`,
  );
  const file = makeSuite(dir, { cases, target: { type: 'command', command: [process.execPath, agent] } });
  const run = await runSuite({ suite: loadSuite(file), options: { k: 3 } });
  const flaky = run.cases.find((c) => c.id === 'flaky').metrics;
  assert.deepEqual([flaky.n, flaky.c], [3, 2]);
  assert.equal(flaky.pass_at_k, 1);
  assert.equal(flaky.pass_hat_k, 0);
  assert.equal(run.summary.pass_hat_k.value, 0.5);
  assert.equal(run.summary.interval_method, 'bootstrap');
  const capped = await runSuite({ suite: loadSuite(file), options: { k: 3, maxCostUsd: 1 } });
  assert.equal(capped.stopped, 'budget');
  assert.equal(capped.summary.attempts, 3);
  assert.equal(capped.summary.skipped, 3);
  assert.ok(capped.warnings.some((w) => /cost limit of 1 USD/.test(w)));
});
