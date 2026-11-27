// The http target. POSTs the request object as JSON and expects the response
// object as JSON. Plain http only to loopback, https elsewhere. Header values
// come from env variables the suite names, never from the suite file itself.
import { fetchWithRetry, readCapped, safeOrigin } from '../http.js';
import { parseResponse, TargetError, MAX_OUTPUT } from './protocol.js';
import { isLoopbackUrl } from '../model/provider.js';

const HEADER_RE = /^[A-Za-z0-9-]{1,64}$/;
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;

export function createHttpTarget({ url, headersEnv = {}, env = process.env, timeoutMs = 120_000, fetch, sleep }) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new TargetError('the http target needs a valid "url"');
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopbackUrl(url))) {
    throw new TargetError('the http target must use https unless it points at localhost');
  }
  const headers = { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'evalgate' };
  for (const [name, envName] of Object.entries(headersEnv)) {
    if (!HEADER_RE.test(name) || typeof envName !== 'string' || !ENV_RE.test(envName)) throw new TargetError('headers_env maps header names to env variable names');
    if (!env[envName]) throw new TargetError(`headers_env: ${envName} is not set`);
    headers[name.toLowerCase()] = env[envName];
  }
  return {
    kind: 'http',
    describe: () => ({ type: 'http', url: safeOrigin(url), headers: Object.keys(headersEnv) }),
    async call(req) {
      const res = await fetchWithRetry(url, { method: 'POST', headers, body: JSON.stringify(req) }, { fetch, timeoutMs, retries: 2, sleep });
      const { text, truncated } = await readCapped(res, MAX_OUTPUT + 64 * 1024);
      if (!res.ok) throw new TargetError(`http target returned HTTP ${res.status}`);
      if (truncated) throw new TargetError('http target response is larger than 1 MB');
      let obj;
      try {
        obj = JSON.parse(text);
      } catch {
        throw new TargetError('http target response is not JSON');
      }
      return parseResponse(obj, req.id);
    },
    close() {},
  };
}
