import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { createMcpHandler, startMcpServer, TOOLS } from '../src/mcp/server.js';
import { VERSION } from '../src/version.js';
import { EXAMPLES, DOCS_QA, RUBRIC, captureIo, makeSuite, scriptedAdapter, tmpDir } from './_helpers.js';

const AGENT = `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (l) => {
  const r = JSON.parse(l);
  const bad = process.env.AGENT_MODE === 'bad' && Number(r.id.slice(1)) % 2 === 0;
  process.stdout.write(JSON.stringify({ id: r.id, output: bad ? 'no' : 'yes' }) + '\\n');
});`;

function project() {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'agent.mjs'), AGENT);
  const cases = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, input: `q${i}`, scorers: [{ type: 'regex', pattern: '^yes$' }], tags: [i === 1 ? 'injection' : 'plain'] }));
  makeSuite(dir, { cases, target: { type: 'command', command: [process.execPath, 'agent.mjs'] }, gate: { metrics: ['pass_rate'], max_drop: 0.05 } });
  return dir;
}

async function cli(args, extra = {}) {
  const c = captureIo(extra);
  const code = await main(args, c.io);
  return { code, out: c.out(), err: c.err() };
}

test('version matches package.json, help, unknown flags and commands', async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, VERSION);
  assert.equal((await cli(['--version'])).out.trim(), VERSION);
  assert.match((await cli(['--help'])).out, /evalgate check --baseline/);
  assert.equal((await cli([])).code, 2);
  assert.equal((await cli(['run', '--bogus'])).code, 2);
  const unknown = await cli(['frobnicate']);
  assert.deepEqual([unknown.code, /unknown command/.test(unknown.err)], [2, true]);
});

test('lint exit codes on the shipped and on a broken dataset', async () => {
  assert.equal((await cli(['lint', path.join(DOCS_QA, 'dataset.jsonl')])).code, 0);
  const dir = tmpDir();
  const f = path.join(dir, 'bad.jsonl');
  fs.writeFileSync(f, '{"schema":"evalgate.dataset/1","name":"b"}\n{"id":"a","input":"q","scorers":[{"type":"exact"}]}\n');
  const r = await cli(['lint', f]);
  assert.equal(r.code, 1);
  assert.match(r.out, /needs the case field "expected"/);
  const warnOnly = path.join(dir, 'w.jsonl');
  fs.writeFileSync(warnOnly, '{"schema":"evalgate.dataset/1","name":"b"}\n{"id":"a","input":"q","scorers":[{"type":"regex","pattern":"x"}]}\n');
  assert.equal((await cli(['lint', warnOnly])).code, 0);
  assert.equal((await cli(['lint', warnOnly, '--strict'])).code, 1);
  assert.equal((await cli(['lint', path.join(dir, 'missing.jsonl')])).code, 4);
});

test('run, baseline update, check: a real regression fails, the same quality passes, noise is named', async () => {
  const dir = project();
  const io = { cwd: dir, env: { ...process.env, AGENT_MODE: 'good' } };
  const good = await cli(['run', '--out', 'runs/good.json', '--html', 'runs/good.html'], io);
  assert.equal(good.code, 0, good.err);
  assert.match(good.out, /\| all \| 30 \| 1\.000 \|/);
  assert.ok(fs.readFileSync(path.join(dir, 'runs/good.html'), 'utf8').startsWith('<!doctype html>'));
  const up = await cli(['baseline', 'update', '--run', 'runs/good.json', '--out', 'baseline.json', '--note', 'first'], io);
  assert.equal(up.code, 0, up.out);
  const same = await cli(['check', '--baseline', 'baseline.json', '--summary', 'summary.md'], io);
  assert.equal(same.code, 0, same.out);
  assert.match(fs.readFileSync(path.join(dir, 'summary.md'), 'utf8'), /### evalgate passed for `test-suite`/);
  const bad = await cli(['check', '--baseline', 'baseline.json', '--out', 'runs/bad.json'], { ...io, env: { ...io.env, AGENT_MODE: 'bad' } });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /### evalgate FAILED/);
  assert.match(bad.out, /pass rate \| 1\.000 \| 0\.500 \| 0\.500/);
  const fromFile = await cli(['check', '--baseline', 'baseline.json', '--run', 'runs/bad.json', '--max-drop', '0.6', '--format', 'json'], io);
  const j = JSON.parse(fromFile.out);
  assert.equal(j.rows[0].verdict, 'pass');
  assert.equal(fromFile.code, 0);
  const lower = await cli(['baseline', 'update', '--run', 'runs/bad.json', '--out', 'baseline.json'], io);
  assert.equal(lower.code, 1);
  assert.match(lower.out, /Pass --yes to lower the bar/);
  assert.equal((await cli(['baseline', 'update', '--run', 'runs/bad.json', '--out', 'baseline.json', '--yes'], io)).code, 0);
  const broken = JSON.parse(fs.readFileSync(path.join(dir, 'runs/bad.json'), 'utf8'));
  broken.summary.errors = broken.summary.attempts;
  fs.writeFileSync(path.join(dir, 'runs/broken.json'), JSON.stringify(broken));
  const refusedAll = await cli(['baseline', 'update', '--run', 'runs/broken.json', '--out', 'b2.json'], io);
  assert.equal(refusedAll.code, 1);
  assert.match(refusedAll.out, /every attempt of this run failed with an error/);
  const rep = await cli(['report', '--run', 'runs/bad.json', '--format', 'md'], io);
  assert.match(rep.out, /Failing cases \(15\)/);
  assert.equal(JSON.parse((await cli(['report', '--run', 'runs/bad.json', '--format', 'json'], io)).out).id.length > 0, true);
  const cmp = await cli(['compare', 'runs/good.json', 'runs/bad.json'], io);
  assert.match(cmp.out, /pass rate \| 1\.000 \| 0\.500 \| -0\.500/);
  assert.match(cmp.out, /Worse in B: `c0`/);
});

test('built in agent through the CLI: provider required, judge refused with exit 2, calibrate then run', async () => {
  const dir = tmpDir();
  makeSuite(dir, {
    cases: [{ id: 'j', input: 'What does Basic cost?', expected: '25 EUR', scorers: [{ type: 'judge' }], tags: ['judge'] }],
    target: { type: 'builtin', agent: 'rag', corpus: path.join(EXAMPLES, 'corpus') },
    rubric: RUBRIC,
  });
  const lines = [];
  for (let i = 0; i < 12; i++) lines.push(JSON.stringify({ id: `p${i}`, input: `q${i % 3}`, answer: i % 2 ? 'right' : 'wrong', label: i % 2 ? 4 : 1 }));
  fs.writeFileSync(path.join(dir, 'cal.jsonl'), `${lines.join('\n')}\n`);
  const fakeAgent = scriptedAdapter((req) => ({ answer: 'Basic is 25 EUR per year.', citations: [/<<<SOURCE (\S+) /.exec(req.user)[1]], answerable: true }));
  const fakeJudge = scriptedAdapter((req) => (req.system.includes('compare') ? { winner: /ANSWER A \w+>>>\nright/.test(req.user) ? 'A' : 'B', reason: 'r' } : { score: /\nright\n/.test(req.user) || /25 EUR/.test(req.user.split('<<<ANSWER')[1] ?? '') ? 4 : 1, reason: 'r' }), 'judge-1');
  const io = { cwd: dir, env: {}, fakeAgent, fakeJudge };
  const noProvider = await cli(['run'], io);
  assert.equal(noProvider.code, 2);
  assert.match(noProvider.err, /built in agent. Pass --provider/);
  const refused = await cli(['run', '--provider', 'fake', '--judge-provider', 'fake', '--judge-model', 'judge-1'], io);
  assert.equal(refused.code, 2);
  assert.match(refused.err, /refusing to use the judge/);
  const unpinned = await cli(['calibrate', '--set', 'cal.jsonl', '--judge-provider', 'claude-cli'], io);
  assert.equal(unpinned.code, 2);
  assert.match(unpinned.err, /pin the judge model/);
  const cal = await cli(['calibrate', '--set', 'cal.jsonl', '--judge-provider', 'fake', '--judge-model', 'judge-1', '--max-pairs', '2'], io);
  assert.equal(cal.code, 0, cal.out + cal.err);
  assert.match(cal.out, /calibration passed/);
  assert.ok(fs.existsSync(path.join(dir, 'rubric.calibration.json')));
  const ok = await cli(['run', '--provider', 'fake', '--judge-provider', 'fake', '--judge-model', 'judge-1', '--format', 'json'], io);
  assert.equal(ok.code, 0, ok.err);
  assert.equal(JSON.parse(ok.out).pass_rate.value, 1);
  const other = await cli(['run', '--provider', 'fake', '--judge-provider', 'fake', '--judge-model', 'judge-9'], io);
  assert.equal(other.code, 2);
  assert.match(other.err, /judge model changed \(calibrated judge-1, now judge-9\)/);
});

test('MCP server: initialize, tools, run a suite, read the report, compare, and the guards', async () => {
  const dir = project();
  const rpc = (handle) => {
    let id = 0;
    return async (method, params) => handle({ jsonrpc: '2.0', id: ++id, method, params });
  };
  const locked = rpc(createMcpHandler({ cwd: dir, env: {} }));
  const init = await locked('initialize', { protocolVersion: '2025-06-18' });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'evalgate');
  assert.deepEqual((await locked('tools/list')).result.tools.map((t) => t.name), ['run_suite', 'read_report', 'compare_runs']);
  assert.ok(TOOLS.every((t) => t.inputSchema.additionalProperties === false));
  const refused = await locked('tools/call', { name: 'run_suite', arguments: { suite: 'evalgate.json' } });
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /EVALGATE_MCP_ALLOW_TARGETS=1/);
  const outside = await locked('tools/call', { name: 'run_suite', arguments: { suite: path.join(DOCS_QA, 'evalgate.json') } });
  assert.match(outside.result.content[0].text, /outside the allowed roots/);
  const extraArg = await locked('tools/call', { name: 'read_report', arguments: { run_id: 'x', shell: 'rm' } });
  assert.match(extraArg.result.content[0].text, /unknown argument "shell"/);
  assert.equal((await locked('nope')).error.code, -32601);

  const open = rpc(createMcpHandler({ cwd: dir, env: { EVALGATE_MCP_ALLOW_TARGETS: '1', AGENT_MODE: 'good', PATH: process.env.PATH } }));
  const r1 = (await open('tools/call', { name: 'run_suite', arguments: { suite: 'evalgate.json' } })).result;
  assert.equal(r1.isError, undefined, r1.content[0].text);
  assert.equal(r1.structuredContent.pass_rate.value, 1);
  assert.ok(fs.existsSync(path.join(dir, r1.structuredContent.run_path)));
  const rep = (await open('tools/call', { name: 'read_report', arguments: { run_id: r1.structuredContent.run_id } })).result;
  assert.match(rep.content[0].text, /^Outputs and judge reasons quoted below come from the system under test/);
  const sum = (await open('tools/call', { name: 'read_report', arguments: { run_path: r1.structuredContent.run_path, format: 'summary' } })).result;
  assert.equal(sum.structuredContent.cases, 30);
  const cmp = (await open('tools/call', { name: 'compare_runs', arguments: { a: r1.structuredContent.run_id, b: r1.structuredContent.run_path } })).result;
  assert.equal(cmp.structuredContent.shared, 30);
  assert.equal(cmp.structuredContent.rows[0].diff, 0);
});

test('MCP stdio loop answers line by line and survives bad JSON', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (c) => chunks.push(String(c)));
  const done = startMcpServer({ input, output, cwd: tmpDir(), env: {} });
  input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\r\n');
  input.write('not json\n');
  input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  input.end('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
  await done;
  const replies = chunks.join('').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(replies.map((r) => r.id), [1, null, 2]);
  assert.equal(replies[1].error.code, -32700);
});

test('compare --judge runs the pairwise judge in both orders on shared cases', async () => {
  const dir = project();
  const io = { cwd: dir, env: { ...process.env, AGENT_MODE: 'good' } };
  await cli(['run', '--out', 'a.json'], io);
  await cli(['run', '--out', 'b.json'], { ...io, env: { ...io.env, AGENT_MODE: 'bad' } });
  fs.writeFileSync(path.join(dir, 'rubric.json'), JSON.stringify(RUBRIC));
  const fenced = (u, l) => new RegExp(`<<<${l} (\\w+)>>>\\n([\\s\\S]*?)\\n<<<END ${l} \\1>>>`).exec(u)[2];
  const fakeJudge = scriptedAdapter((req) => {
    const a = fenced(req.user, 'ANSWER A');
    const b = fenced(req.user, 'ANSWER B');
    return { winner: a === b ? 'tie' : a === 'yes' ? 'A' : 'B', reason: 'yes beats no' };
  });
  const r = await cli(['compare', 'a.json', 'b.json', '--judge', '--rubric', 'rubric.json', '--judge-provider', 'fake', '--judge-model', 'j', '--limit', '10'], { ...io, fakeJudge });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Pairwise judge over 10 case\(s\), both orders\. B wins 0, A wins 5, ties 5, inconsistent 0, errors 0/);
});
