// The target protocol, shared by the command and http adapters. evalgate sends
// one request object, the system under test answers with one response object.
//
// request   {"id": "<case id>", "run": <attempt index>, "input": <string or object>, "context": <optional>}
// response  {"id": "<case id>", "output": "<text>", "citations"?: [string],
//            "usage"?: {"input_tokens"?: n, "output_tokens"?: n, "cost_usd"?: n}, "meta"?: object}
//       or  {"id": "<case id>", "error": "<message>"}

export const MAX_OUTPUT = 1024 * 1024;
const KEYS = ['id', 'output', 'citations', 'usage', 'meta', 'error'];
const USAGE_KEYS = ['input_tokens', 'output_tokens', 'cost_usd'];

export class TargetError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TargetError';
  }
}

export function makeRequest(c, run) {
  const req = { id: c.id, run, input: c.input };
  if (c.context !== undefined) req.context = c.context;
  return req;
}

/** Validate a response object and convert it to the internal shape. Throws TargetError. */
export function parseResponse(obj, expectId) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new TargetError('response is not a JSON object');
  const unknown = Object.keys(obj).filter((k) => !KEYS.includes(k));
  if (unknown.length) throw new TargetError(`response has unknown key "${unknown[0].slice(0, 40)}" (allowed: ${KEYS.join(', ')})`);
  if (expectId !== undefined && obj.id !== expectId) throw new TargetError(`response id "${String(obj.id).slice(0, 80)}" does not match request id "${expectId}"`);
  if (typeof obj.error === 'string') throw new TargetError(`target reported an error: ${obj.error.slice(0, 300)}`);
  if (typeof obj.output !== 'string') throw new TargetError('response needs "output", a string');
  if (obj.output.length > MAX_OUTPUT) throw new TargetError('output is larger than 1 MB');
  const out = { output: obj.output, citations: null, usage: { inputTokens: null, outputTokens: null, costUsd: null }, meta: null };
  if ('citations' in obj) {
    if (!Array.isArray(obj.citations) || obj.citations.length > 200 || !obj.citations.every((c) => typeof c === 'string' && c.length <= 200)) {
      throw new TargetError('"citations" must be a list of strings');
    }
    out.citations = obj.citations;
  }
  if ('usage' in obj) {
    const u = obj.usage;
    if (!u || typeof u !== 'object' || Array.isArray(u)) throw new TargetError('"usage" must be an object');
    for (const k of Object.keys(u)) if (!USAGE_KEYS.includes(k)) throw new TargetError(`"usage" has unknown key "${k.slice(0, 40)}"`);
    for (const k of USAGE_KEYS) if (k in u && !(typeof u[k] === 'number' && u[k] >= 0)) throw new TargetError(`usage.${k} must be a non negative number`);
    out.usage = { inputTokens: u.input_tokens ?? null, outputTokens: u.output_tokens ?? null, costUsd: u.cost_usd ?? null };
  }
  if ('meta' in obj) {
    if (!obj.meta || typeof obj.meta !== 'object' || Array.isArray(obj.meta)) throw new TargetError('"meta" must be an object');
    const s = JSON.stringify(obj.meta);
    out.meta = s.length > 4096 ? { truncated: true } : obj.meta;
  }
  return out;
}
