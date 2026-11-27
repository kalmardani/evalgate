// Structured model calls. Untrusted text goes inside fences that carry a random
// nonce, the reply must be one JSON object that a hand written check accepts,
// an invalid reply gets exactly one repair round with the validation error, and
// after that the call fails closed.
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';

export class StructuredOutputError extends Error {
  constructor(message, calls) {
    super(message);
    this.name = 'StructuredOutputError';
    this.calls = calls;
  }
}

const promptCache = new Map();

/** Read a versioned prompt file from src/prompts. */
export function loadPrompt(name) {
  if (!promptCache.has(name)) {
    const file = new URL(`../prompts/${name}.md`, import.meta.url);
    promptCache.set(name, fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
  }
  return promptCache.get(name);
}

/** A nonce that does not occur in any of the given texts. */
export function makeNonce(texts, fixed) {
  if (fixed) return fixed;
  for (;;) {
    const n = randomBytes(8).toString('hex');
    if (!texts.some((t) => String(t).includes(n))) return n;
  }
}

export function fence(label, nonce, body) {
  return `<<<${label} ${nonce}>>>\n${body}\n<<<END ${label} ${nonce}>>>`;
}

/** Pull one JSON object out of model text: plain, fenced, or with prose around it. */
export function extractJson(text) {
  const s = String(text ?? '').trim();
  const tryParse = (t) => {
    try {
      const value = JSON.parse(t);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'not a JSON object' };
      return { ok: true, value };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };
  let r = tryParse(s);
  if (r.ok) return r;
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(s);
  if (fenced) {
    r = tryParse(fenced[1]);
    if (r.ok) return r;
  }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a !== -1 && b > a) {
    r = tryParse(s.slice(a, b + 1));
    if (r.ok) return r;
  }
  return { ok: false, error: `response is not a JSON object (${r.error})` };
}

/**
 * Call the provider and validate the reply.
 * @param {object} provider adapter with complete({system,user})
 * @param {{system: string, user: string}} req
 * @param {(value: object) => string[]} validate returns problems, empty when valid
 * @returns {Promise<{value: object, calls: object[], repaired: boolean}>}
 */
export async function callStructured(provider, req, validate) {
  const calls = [];
  let user = req.user;
  for (let round = 0; round < 2; round++) {
    const started = Date.now();
    const res = await provider.complete({ system: req.system, user });
    calls.push({ model: res.model, usage: res.usage ?? {}, ms: Date.now() - started, truncated: Boolean(res.truncated) });
    const parsed = extractJson(res.text);
    const problems = parsed.ok ? validate(parsed.value) : [parsed.error];
    if (problems.length === 0) return { value: parsed.value, calls, repaired: round > 0 };
    if (round === 1) throw new StructuredOutputError(`model reply failed validation after one repair round: ${problems.slice(0, 3).join('; ')}`, calls);
    user = `${req.user}\n\nYour previous reply was rejected: ${problems.slice(0, 5).join('; ')}. Reply again with one JSON object only, exactly in the required shape.`;
  }
  throw new StructuredOutputError('unreachable', calls);
}

/** Sum usage of several calls. Fields stay null when no call reported them. */
export function sumUsage(calls) {
  const out = { inputTokens: null, outputTokens: null, costUsd: null, calls: 0 };
  for (const c of calls) {
    out.calls += 1;
    for (const k of ['inputTokens', 'outputTokens', 'costUsd']) {
      const v = c.usage?.[k];
      if (typeof v === 'number') out[k] = (out[k] ?? 0) + v;
    }
  }
  return out;
}

/** Closed object check helper used by the hand written validators. */
export function checkKeys(obj, allowed, where) {
  return Object.keys(obj)
    .filter((k) => !allowed.includes(k))
    .map((k) => `${where} has an unknown key "${String(k).slice(0, 40)}"`);
}
