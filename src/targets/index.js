// Target factory. A suite names one target: a command, an http endpoint or a
// built in reference agent. Every target has call(request) and close().
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCommandTarget } from './command.js';
import { createHttpTarget } from './http.js';
import { TargetError } from './protocol.js';
import { loadCorpus } from '../agents/retrieve.js';
import { createRagAgent, createSelfCheckAgent, ANSWER_PROMPT, VERIFY_PROMPT } from '../agents/rag.js';

export const BUILTIN_AGENTS = ['rag', 'selfcheck'];
export const DEFAULT_CORPUS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples', 'corpus');
const TARGET_KEYS = {
  command: ['type', 'command', 'timeout_ms', 'cwd'],
  http: ['type', 'url', 'headers_env', 'timeout_ms'],
  builtin: ['type', 'agent', 'corpus'],
};

export function validateTargetSpec(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return ['target must be an object'];
  if (!(t.type in TARGET_KEYS)) return [`target.type must be one of ${Object.keys(TARGET_KEYS).join(', ')}`];
  const out = [];
  for (const k of Object.keys(t)) if (!TARGET_KEYS[t.type].includes(k)) out.push(`target (${t.type}) has an unknown key "${k.slice(0, 40)}"`);
  if ('timeout_ms' in t && !(Number.isInteger(t.timeout_ms) && t.timeout_ms >= 100 && t.timeout_ms <= 3_600_000)) out.push('target.timeout_ms must be an integer from 100 to 3600000');
  if (t.type === 'command' && !(Array.isArray(t.command) && t.command.length > 0 && t.command.every((a) => typeof a === 'string' && a))) {
    out.push('target.command must be a list of strings, the program and its arguments');
  }
  if (t.type === 'http' && typeof t.url !== 'string') out.push('target.url must be a string');
  if (t.type === 'http' && 'headers_env' in t && (typeof t.headers_env !== 'object' || Array.isArray(t.headers_env))) out.push('target.headers_env must map header names to env names');
  if (t.type === 'builtin' && !BUILTIN_AGENTS.includes(t.agent)) out.push(`target.agent must be one of ${BUILTIN_AGENTS.join(', ')}`);
  if (t.type === 'builtin' && 'corpus' in t && typeof t.corpus !== 'string') out.push('target.corpus must be a folder path');
  return out;
}

/** Public description of the target and, for built in agents, their prompt versions. */
export function describeTarget(t, baseDir) {
  if (t.type === 'builtin') {
    return { type: 'builtin', agent: t.agent, corpus: path.relative(baseDir, path.resolve(baseDir, t.corpus ?? DEFAULT_CORPUS)) || '.', prompts: t.agent === 'rag' ? [ANSWER_PROMPT] : [ANSWER_PROMPT, VERIFY_PROMPT] };
  }
  if (t.type === 'command') return { type: 'command', command: t.command };
  return { type: 'http', url: t.url };
}

/**
 * @param {object} t target spec
 * @param {{baseDir: string, agentProvider?: object, env?: object, concurrency?: number, fetch?: Function, spawnImpl?: Function}} deps
 */
export function createTarget(t, deps) {
  const problems = validateTargetSpec(t);
  if (problems.length) throw new TargetError(problems.join('; '));
  if (t.type === 'command') {
    return createCommandTarget({
      command: t.command,
      cwd: path.resolve(deps.baseDir, t.cwd ?? '.'),
      env: deps.env,
      timeoutMs: t.timeout_ms,
      concurrency: deps.concurrency,
      spawnImpl: deps.spawnImpl,
    });
  }
  if (t.type === 'http') return createHttpTarget({ url: t.url, headersEnv: t.headers_env ?? {}, env: deps.env, timeoutMs: t.timeout_ms, fetch: deps.fetch });
  if (!deps.agentProvider) throw new TargetError('the built in agents need a model. Pass --provider (and --model) or set EVALGATE_PROVIDER');
  const index = loadCorpus(path.resolve(deps.baseDir, t.corpus ?? DEFAULT_CORPUS));
  const agent = t.agent === 'rag' ? createRagAgent({ provider: deps.agentProvider, index }) : createSelfCheckAgent({ provider: deps.agentProvider, index });
  return {
    kind: 'builtin',
    describe: () => describeTarget(t, deps.baseDir),
    async call(req) {
      return agent.answer(req.input);
    },
    close() {},
  };
}
