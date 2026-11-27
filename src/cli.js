// Command line interface. Every feature is reachable from here: run, lint,
// calibrate, check, baseline, report, compare, auth and the MCP server.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { VERSION } from './version.js';
import { InputError, parseDataset } from './dataset/schema.js';
import { lintDataset, renderLint } from './dataset/lint.js';
import { loadSuite } from './suite.js';
import { runSuite, JudgeRefusedError, judgeIdentity } from './run.js';
import { evaluateGate, baselineFromRun, readJsonFile, toSnapshot, BASELINE_SCHEMA } from './gate.js';
import { compareRuns } from './compare.js';
import { calibrate } from './judge/calibration.js';
import { loadRubric, defaultCalibrationPath } from './judge/rubric.js';
import { renderRunMarkdown, renderGateMarkdown, renderCompareMarkdown, renderCalibrationMarkdown } from './report/markdown.js';
import { renderRunHtml } from './report/html.js';
import { termText } from './report/sanitize.js';
import { resolveProviderConfig, createProvider, ConfigError } from './model/provider.js';
import { TargetError } from './targets/protocol.js';
import { StructuredOutputError } from './model/structured.js';
import { authStatus, renderAuthStatus } from './auth/status.js';
import { loadOAuthConfig, validateOAuthConfig } from './auth/config.js';
import { createTokenCache, cacheKey } from './auth/token-cache.js';
import { login as oauthLogin, OAuthError } from './auth/oauth.js';
import { loginWithCli } from './auth/subscription.js';
import { openBrowser } from './auth/browser.js';
import { startMcpServer } from './mcp/server.js';

export const EXIT = { ok: 0, failed: 1, usage: 2, model: 3, input: 4 };

const HELP = `evalgate ${VERSION}, automated tests for AI output

Usage
  evalgate run [--suite evalgate.json] [options]       run the suite, write the run JSON
  evalgate check --baseline <file> [--run <file>]      gate a run (or a fresh one) against a baseline
  evalgate baseline update --run <file> [--out <file>] accept a run as the new baseline
  evalgate lint [<dataset.jsonl>] [--suite <file>]     duplicates, split leakage, missing fields
  evalgate calibrate --rubric <file> --set <file>      test the judge against human labels
  evalgate report --run <file> [--format md|html|json] render a run
  evalgate compare <a.json> <b.json> [--judge]         paired difference of two runs
  evalgate auth login [claude|chatgpt] | status | logout
  evalgate mcp                                         MCP server on stdio

Run options
  --suite <file>           suite file (default ./evalgate.json)
  --k <n>                  attempts per case (default from the suite, else 1)
  --concurrency <n>        parallel attempts (default 1)
  --split <name>           only cases of this split
  --tag <tag>              only cases with this tag (repeatable)
  --case <id>              only this case (repeatable)
  --limit <n>              only the first n selected cases
  --agent <rag|selfcheck>  override the built in agent of the suite
  --max-cost-usd <x>       stop scheduling new attempts once reported cost reaches x
  --out <file>             run JSON path (default .evalgate/runs/<id>.json)
  --html <file>            also write the HTML report
  --md <file>              also write the markdown report
  --format <md|json>       stdout format (default md)

Models
  --provider <name>        agent provider for the built in agents: openai, anthropic,
                           claude-cli, codex-cli, fake
  --auth <kind>            api-key, oauth, subscription, none (default fits the provider)
  --model <id>             agent model id
  --judge-provider <name>  judge provider, same choices
  --judge-auth <kind>      judge auth
  --judge-model <id>       judge model id (required for calibrate, pin it)
  --max-tokens <n>         output cap per agent call (default 2048)
  --oauth-config <file>    OAuth config JSON (default in the user config dir)
  --force-judge            use a judge that is uncalibrated, stale or failed (marked in the run)
  --calibration <file>     calibration record for the suite rubric

Check and baseline
  --baseline <file>        baseline JSON
  --run <file>             an existing run JSON instead of running the suite
  --max-drop <x>           tolerated drop before the noise test (default from the suite, 0.05)
  --method <m>             auto, wilson or bootstrap
  --summary <file>         write the markdown summary (for a PR comment)
  --note <text>            free text stored in the baseline
  --yes                    allow a baseline update that lowers the bar

Calibrate
  --rubric <file>          rubric JSON (default the suite rubric)
  --set <file>             human labelled calibration set, JSONL
  --max-pairs <n>          pairs derived from the set (default 10)

Exit codes  0 ok or gate passed, 1 gate failed or lint errors, 2 usage, config or refused
            judge, 3 model or target failed for every attempt, 4 input error
`;

const OPTIONS = {
  suite: { type: 'string' },
  k: { type: 'string' },
  concurrency: { type: 'string' },
  split: { type: 'string' },
  tag: { type: 'string', multiple: true },
  case: { type: 'string', multiple: true },
  limit: { type: 'string' },
  agent: { type: 'string' },
  'max-cost-usd': { type: 'string' },
  out: { type: 'string' },
  html: { type: 'string' },
  md: { type: 'string' },
  format: { type: 'string' },
  provider: { type: 'string' },
  auth: { type: 'string' },
  model: { type: 'string' },
  'judge-provider': { type: 'string' },
  'judge-auth': { type: 'string' },
  'judge-model': { type: 'string' },
  'max-tokens': { type: 'string' },
  'oauth-config': { type: 'string' },
  'force-judge': { type: 'boolean' },
  calibration: { type: 'string' },
  baseline: { type: 'string' },
  run: { type: 'string' },
  'max-drop': { type: 'string' },
  method: { type: 'string' },
  summary: { type: 'string' },
  note: { type: 'string' },
  yes: { type: 'boolean' },
  rubric: { type: 'string' },
  set: { type: 'string' },
  'max-pairs': { type: 'string' },
  judge: { type: 'boolean' },
  dataset: { type: 'string' },
  strict: { type: 'boolean' },
  json: { type: 'boolean' },
  grant: { type: 'string' },
  'no-browser': { type: 'boolean' },
  quiet: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

class UsageError extends Error {}

function intFlag(v, name, min, max) {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`--${name} must be an integer from ${min} to ${max}`);
  return n;
}

function numFlag(v, name, min, max) {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new UsageError(`--${name} must be a number from ${min} to ${max}`);
  return n;
}

function writeFile(file, text) {
  const abs = path.resolve(file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return abs;
}

export function providerConfigs(values, env, { needAgent, needJudge }) {
  const agentCfg = needAgent
    ? resolveProviderConfig({ provider: values.provider, auth: values.auth, model: values.model, maxTokens: values['max-tokens'], oauthConfig: values['oauth-config'] }, env, { role: 'agent', optional: true })
    : null;
  const judgeCfg = needJudge
    ? resolveProviderConfig({ provider: values['judge-provider'], auth: values['judge-auth'], model: values['judge-model'], oauthConfig: values['oauth-config'] }, env, { role: 'judge', optional: true })
    : null;
  return { agentCfg, judgeCfg };
}

function runOptions(values, suiteGate) {
  if (values.agent !== undefined && !['rag', 'selfcheck'].includes(values.agent)) throw new UsageError('--agent must be rag or selfcheck');
  return {
    k: intFlag(values.k, 'k', 1, 20),
    concurrency: intFlag(values.concurrency, 'concurrency', 1, 16),
    split: values.split,
    tags: values.tag ?? [],
    ids: values.case ?? [],
    limit: intFlag(values.limit, 'limit', 1, 100_000),
    agent: values.agent,
    maxCostUsd: numFlag(values['max-cost-usd'], 'max-cost-usd', 0.000001, 100_000),
    forceJudge: Boolean(values['force-judge']),
    calibrationFile: values.calibration ? path.resolve(values.calibration) : undefined,
    gate: suiteGate,
  };
}

async function executeRun(values, io) {
  const suite = loadSuite(values.suite ?? 'evalgate.json');
  const opts = runOptions(values, suite.gate);
  const needAgent = suite.suite.target.type === 'builtin';
  const { agentCfg, judgeCfg } = providerConfigs(values, io.env, { needAgent, needJudge: true });
  if (needAgent && !agentCfg) throw new ConfigError('the suite uses a built in agent. Pass --provider (and --model) or set EVALGATE_PROVIDER');
  const run = await runSuite({ suite, options: opts, agentCfg, judgeCfg, deps: { env: io.env, fetch: io.fetch, runner: io.runner, fakeAgent: io.fakeAgent, fakeJudge: io.fakeJudge, progress: io.progress, now: io.now, spawnImpl: io.spawnImpl } });
  const file = writeFile(values.out ?? path.join(io.cwd, '.evalgate', 'runs', `${run.id}.json`), `${JSON.stringify(run, null, 2)}\n`);
  io.progress(`run written to ${file}`);
  if (values.html) io.progress(`HTML report written to ${writeFile(values.html, renderRunHtml(run))}`);
  if (values.md) writeFile(values.md, renderRunMarkdown(run));
  return { run, file, suite };
}

async function cmdRun(values, io) {
  const { run } = await executeRun(values, io);
  io.stdout(values.format === 'json' ? `${JSON.stringify(run.summary, null, 2)}\n` : renderRunMarkdown(run));
  return run.summary.attempts > 0 && run.summary.errors === run.summary.attempts ? EXIT.model : EXIT.ok;
}

async function cmdCheck(values, io) {
  if (!values.baseline) throw new UsageError('check needs --baseline <file>');
  const baseline = readJsonFile(values.baseline, 'baseline');
  let run;
  let gate = {};
  if (values.run) {
    run = readJsonFile(values.run, 'run');
    if (values.suite || fs.existsSync(path.join(io.cwd, 'evalgate.json'))) gate = loadSuite(values.suite ?? path.join(io.cwd, 'evalgate.json')).gate;
  } else {
    const r = await executeRun(values, io);
    run = r.run;
    gate = r.suite.gate;
  }
  if (values['max-drop'] !== undefined) gate = { ...gate, max_drop: numFlag(values['max-drop'], 'max-drop', 0, 0.999) };
  if (values.method !== undefined) {
    if (!['auto', 'wilson', 'bootstrap'].includes(values.method)) throw new UsageError('--method must be auto, wilson or bootstrap');
    gate = { ...gate, method: values.method };
  }
  const result = evaluateGate(baseline, run, gate, { forceJudge: Boolean(values['force-judge']) });
  const md = renderGateMarkdown(result);
  if (values.summary) writeFile(values.summary, md);
  io.stdout(values.format === 'json' ? `${JSON.stringify(result, null, 2)}\n` : md);
  return result.exit;
}

async function cmdBaseline(positionals, values, io) {
  const [action] = positionals;
  if (action !== 'update') throw new UsageError('use "evalgate baseline update --run <file> [--out baseline.json]"');
  if (!values.run) throw new UsageError('baseline update needs --run <file>, the run to accept');
  const run = readJsonFile(values.run, 'run');
  if (run.judge_status !== 'none' && run.judge_status !== 'calibrated' && !values['force-judge']) {
    io.stdout(`not updated: the run used a judge that is ${run.judge_status}. Pass --force-judge to accept it anyway\n`);
    return EXIT.usage;
  }
  if (run.summary?.attempts > 0 && run.summary.errors === run.summary.attempts) {
    io.stdout('not updated: every attempt of this run failed with an error, so it measures nothing\n');
    return EXIT.failed;
  }
  if (run.summary?.errors > 0) io.stdout(`warning: ${run.summary.errors} attempt(s) of this run failed with an error and count as failures\n`);
  const out = path.resolve(values.out ?? 'baseline.json');
  const next = baselineFromRun(run, { note: values.note ?? '', now: (io.now ?? Date.now)() });
  if (fs.existsSync(out)) {
    let prev = null;
    try {
      prev = toSnapshot(JSON.parse(fs.readFileSync(out, 'utf8')));
    } catch {}
    const before = prev?.summary?.pass_rate?.value;
    const after = next.summary.pass_rate.value;
    io.stdout(`pass rate ${typeof before === 'number' ? before.toFixed(3) : 'n/a'} -> ${typeof after === 'number' ? after.toFixed(3) : 'n/a'}\n`);
    if (typeof before === 'number' && typeof after === 'number' && after < before && !values.yes) {
      io.stdout('not updated: the new baseline is worse than the current one. Pass --yes to lower the bar on purpose\n');
      return EXIT.failed;
    }
  }
  writeFile(out, `${JSON.stringify(next, null, 2)}\n`);
  io.stdout(`baseline written to ${out} (${BASELINE_SCHEMA}, run ${run.id})\n`);
  return EXIT.ok;
}

function cmdLint(positionals, values, io) {
  let file = positionals[0] ?? values.dataset;
  if (!file) {
    const suite = loadSuite(values.suite ?? 'evalgate.json');
    file = path.resolve(suite.dir, suite.suite.dataset);
  }
  let text;
  try {
    text = fs.readFileSync(path.resolve(file), 'utf8');
  } catch {
    throw new InputError(`dataset not found: ${file}`);
  }
  const result = lintDataset(text);
  io.stdout(values.format === 'json' || values.json ? `${JSON.stringify(result, null, 2)}\n` : renderLint(result, path.basename(file)));
  const errors = result.findings.filter((f) => f.level === 'error').length;
  const warnings = result.findings.filter((f) => f.level === 'warning').length;
  return errors || (values.strict && warnings) ? EXIT.failed : EXIT.ok;
}

async function cmdCalibrate(values, io) {
  let rubricFile = values.rubric;
  let calOut = values.out;
  if (!rubricFile) {
    const suite = loadSuite(values.suite ?? 'evalgate.json');
    if (!suite.suite.rubric) throw new UsageError('calibrate needs --rubric <file> or a suite with a rubric');
    rubricFile = path.resolve(suite.dir, suite.suite.rubric);
    if (!calOut && suite.suite.calibration) calOut = path.resolve(suite.dir, suite.suite.calibration);
  }
  if (!values.set) throw new UsageError('calibrate needs --set <file>, a human labelled JSONL set');
  const rubric = loadRubric(rubricFile);
  const { judgeCfg } = providerConfigs(values, io.env, { needAgent: false, needJudge: true });
  if (!judgeCfg) throw new ConfigError('calibrate needs a judge. Pass --judge-provider and --judge-model, or set EVALGATE_JUDGE_PROVIDER');
  const judgeId = judgeIdentity(judgeCfg);
  if (!judgeId.model) throw new ConfigError('pin the judge model with --judge-model, a calibration of an unnamed default model cannot be checked later');
  const provider = createProvider(judgeCfg, { env: io.env, fetch: io.fetch, runner: io.runner, fakeJudge: io.fakeJudge });
  const record = await calibrate({
    provider,
    judgeId,
    rubric,
    setFile: values.set,
    maxPairs: intFlag(values['max-pairs'], 'max-pairs', 0, 200) ?? 10,
    concurrency: intFlag(values.concurrency, 'concurrency', 1, 16) ?? 1,
    progress: io.progress,
    now: io.now,
  });
  const out = writeFile(calOut ?? defaultCalibrationPath(rubric.file), `${JSON.stringify(record, null, 2)}\n`);
  io.progress(`calibration written to ${out}`);
  io.stdout(values.format === 'json' ? `${JSON.stringify(record, null, 2)}\n` : renderCalibrationMarkdown(record));
  return record.status === 'passed' ? EXIT.ok : EXIT.failed;
}

function cmdReport(values, io) {
  if (!values.run) throw new UsageError('report needs --run <file>');
  const run = readJsonFile(values.run, 'run');
  toSnapshot(run);
  const format = values.format ?? 'md';
  let text;
  if (format === 'html') text = renderRunHtml(run);
  else if (format === 'json') text = `${JSON.stringify(run, null, 2)}\n`;
  else if (format === 'md') text = renderRunMarkdown(run);
  else throw new UsageError('--format must be md, html or json');
  if (values.out) io.progress(`report written to ${writeFile(values.out, text)}`);
  else io.stdout(text);
  return EXIT.ok;
}

async function cmdCompare(positionals, values, io) {
  if (positionals.length !== 2) throw new UsageError('compare needs two run files');
  const a = readJsonFile(positionals[0], 'run');
  const b = readJsonFile(positionals[1], 'run');
  let pairwise = null;
  if (values.judge) {
    const suite = loadSuite(values.suite ?? 'evalgate.json');
    const datasetFile = values.dataset ? path.resolve(values.dataset) : path.resolve(suite.dir, suite.suite.dataset);
    const parsed = parseDataset(fs.readFileSync(datasetFile, 'utf8'));
    const rubricFile = values.rubric ? path.resolve(values.rubric) : suite.suite.rubric ? path.resolve(suite.dir, suite.suite.rubric) : null;
    if (!rubricFile) throw new UsageError('compare --judge needs --rubric <file> or a suite with a rubric');
    const { judgeCfg } = providerConfigs(values, io.env, { needAgent: false, needJudge: true });
    if (!judgeCfg) throw new ConfigError('compare --judge needs --judge-provider and --judge-model');
    pairwise = {
      provider: createProvider(judgeCfg, { env: io.env, fetch: io.fetch, runner: io.runner, fakeJudge: io.fakeJudge }),
      rubric: loadRubric(rubricFile).rubric,
      cases: new Map(parsed.cases.map((c) => [c.id, c])),
      limit: intFlag(values.limit, 'limit', 1, 1000) ?? 50,
      concurrency: intFlag(values.concurrency, 'concurrency', 1, 16) ?? 1,
    };
    io.progress('pairwise judge in both orders, uncalibrated for pairs unless the calibration set held pairs');
  }
  const cmp = await compareRuns(a, b, { pairwise });
  io.stdout(values.format === 'json' ? `${JSON.stringify(cmp, null, 2)}\n` : renderCompareMarkdown(cmp));
  return EXIT.ok;
}

async function cmdAuth(positionals, values, io) {
  const [action, target] = positionals;
  if (action === 'status' || action === undefined) {
    const status = await authStatus({ env: io.env, runner: io.runner, oauthConfigFile: values['oauth-config'] });
    io.stdout(values.json ? `${JSON.stringify(status, null, 2)}\n` : renderAuthStatus(status));
    return EXIT.ok;
  }
  if (action === 'login' && (target === 'claude' || target === 'chatgpt')) {
    const r = await loginWithCli(target, { runner: io.runner, env: io.env, print: io.progressAlways });
    io.stdout(`${r.message}\n`);
    return r.ok ? EXIT.ok : EXIT.input;
  }
  if (action === 'login' || action === 'logout') {
    if (target) throw new UsageError(`unknown auth target "${target}", use claude, chatgpt, or nothing for OAuth`);
    const env = values.grant ? { ...io.env, EVALGATE_OAUTH_GRANT: values.grant } : io.env;
    const cfg = loadOAuthConfig({ file: values['oauth-config'], env });
    const cache = createTokenCache();
    if (action === 'logout') {
      const removed = cfg.tokenUrl && cfg.clientId ? cache.remove(cacheKey(cfg)) : false;
      io.stdout(removed ? 'removed the cached OAuth token\n' : 'no cached OAuth token for this configuration\n');
      io.stdout('Vendor CLIs keep their own sign in, use "claude auth logout" or "codex logout" for those.\n');
      return EXIT.ok;
    }
    const problems = validateOAuthConfig(cfg);
    if (problems.length) throw new ConfigError(`OAuth config incomplete: ${problems.join('; ')}`);
    const entry = await oauthLogin(cfg, cache, {
      fetch: io.fetch,
      print: io.progressAlways,
      openBrowser: values['no-browser'] ? undefined : (url) => openBrowser(url, { runner: io.runner }),
    });
    io.stdout(`signed in with the ${cfg.grant} grant${entry.expires_at ? `, token valid until ${new Date(entry.expires_at).toISOString()}` : ''}\n`);
    return EXIT.ok;
  }
  throw new UsageError(`unknown auth action "${action}"`);
}

/**
 * @param {string[]} argv arguments after the executable and script
 * @param {object} [ioOverrides] for tests
 */
export async function main(argv, ioOverrides = {}) {
  let quiet = false;
  const io = {
    env: process.env,
    cwd: process.cwd(),
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    fetch: undefined,
    runner: undefined,
    ...ioOverrides,
  };
  io.progress = (msg) => {
    if (!quiet) io.stderr(`evalgate: ${termText(msg)}\n`);
  };
  io.progressAlways = (msg) => io.stderr(`${termText(msg)}\n`);

  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (err) {
    io.stderr(`evalgate: ${err.message}\nRun "evalgate --help" for usage.\n`);
    return EXIT.usage;
  }
  const { values, positionals } = parsed;
  quiet = Boolean(values.quiet);
  if (values.version) {
    io.stdout(`${VERSION}\n`);
    return EXIT.ok;
  }
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    io.stdout(HELP);
    return values.help ? EXIT.ok : EXIT.usage;
  }
  const cwdBefore = process.cwd();
  try {
    if (io.cwd !== cwdBefore) process.chdir(io.cwd);
    switch (command) {
      case 'run':
        return await cmdRun(values, io);
      case 'check':
        return await cmdCheck(values, io);
      case 'baseline':
        return await cmdBaseline(rest, values, io);
      case 'lint':
        return cmdLint(rest, values, io);
      case 'calibrate':
        return await cmdCalibrate(values, io);
      case 'report':
        return cmdReport(values, io);
      case 'compare':
        return await cmdCompare(rest, values, io);
      case 'auth':
        return await cmdAuth(rest, values, io);
      case 'mcp':
        await startMcpServer({ env: io.env, cwd: io.cwd, runner: io.runner, fetch: io.fetch, fakeAgent: io.fakeAgent, fakeJudge: io.fakeJudge, input: io.mcpInput, output: io.mcpOutput, stderr: io.stderr });
        return EXIT.ok;
      default:
        throw new UsageError(`unknown command "${command}"`);
    }
  } catch (err) {
    const msg = termText(err.message);
    if (err instanceof UsageError || err instanceof ConfigError || err instanceof RangeError) {
      io.stderr(`evalgate: ${msg}\n`);
      return EXIT.usage;
    }
    if (err instanceof JudgeRefusedError) {
      io.stderr(`evalgate: ${msg}\n`);
      return EXIT.usage;
    }
    if (err instanceof InputError || err instanceof TargetError) {
      io.stderr(`evalgate: ${msg}\n`);
      return EXIT.input;
    }
    if (err instanceof OAuthError || err instanceof StructuredOutputError) {
      io.stderr(`evalgate: ${msg}\n`);
      return EXIT.model;
    }
    io.stderr(`evalgate: unexpected error: ${msg}\n`);
    return EXIT.failed;
  } finally {
    if (process.cwd() !== cwdBefore) process.chdir(cwdBefore);
  }
}
