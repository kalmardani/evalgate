// The command target. Any program in any language that reads one JSON request
// per line on stdin and writes one JSON response per line on stdout. The
// program is started from an argv array with the shell disabled, once per
// worker, and kept running between cases. A request that times out kills the
// process; the next request starts a fresh one, at most three restarts in all.
import { spawn } from 'node:child_process';
import { parseResponse, TargetError, MAX_OUTPUT } from './protocol.js';

const STDERR_TAIL = 4096;

class Worker {
  constructor({ argv, cwd, env, timeoutMs, spawnImpl }) {
    Object.assign(this, { argv, cwd, env, timeoutMs, spawnImpl });
    this.child = null;
    this.buffer = '';
    this.stderr = '';
    this.pending = null;
  }

  start() {
    const child = (this.spawnImpl ?? spawn)(this.argv[0], this.argv.slice(1), {
      cwd: this.cwd,
      env: this.env,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    this.buffer = '';
    this.stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => this.onData(chunk));
    child.stderr.on('data', (chunk) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL);
    });
    child.stdin.on('error', () => {});
    child.on('error', (err) => {
      if (this.child !== child) return;
      this.fail(new TargetError(err.code === 'ENOENT' ? `cannot start ${this.argv[0]}: not found` : `cannot start ${this.argv[0]}: ${err.message}`), true);
    });
    child.on('close', (code, signal) => {
      // A process evalgate killed itself was already detached; its late close
      // event must not fail the request now running in the replacement.
      if (this.child !== child) return;
      this.child = null;
      const tail = this.stderr.trim().split('\n').slice(-3).join(' | ').slice(0, 300);
      this.fail(new TargetError(`target process exited (${signal ?? `code ${code}`})${tail ? `: ${tail}` : ''}`), false);
    });
  }

  onData(chunk) {
    this.buffer += chunk;
    for (;;) {
      const nl = this.buffer.indexOf('\n');
      if (nl === -1) break;
      const line = this.buffer.slice(0, nl).replace(/\r$/, '');
      this.buffer = this.buffer.slice(nl + 1);
      if (!line.trim()) continue;
      this.onLine(line);
    }
    if (this.buffer.length > MAX_OUTPUT) {
      this.fail(new TargetError('target wrote more than 1 MB without a newline'), true);
    }
  }

  onLine(line) {
    const p = this.pending;
    if (!p) return; // output between requests is ignored
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      this.fail(new TargetError(`target wrote a line that is not JSON: ${line.slice(0, 120)}`), true);
      return;
    }
    this.pending = null;
    clearTimeout(p.timer);
    try {
      p.resolve(parseResponse(obj, p.id));
    } catch (err) {
      p.reject(err);
    }
  }

  fail(err, kill) {
    const p = this.pending;
    this.pending = null;
    if (p) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    if (kill && this.child) {
      this.child.kill('SIGKILL');
      this.child = null;
    }
  }

  call(req) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new TargetError(`target did not answer within ${this.timeoutMs} ms`), true), this.timeoutMs);
      this.pending = { id: req.id, resolve, reject, timer };
      this.child.stdin.write(`${JSON.stringify(req)}\n`);
    });
  }

  close() {
    if (this.child) {
      const c = this.child;
      this.child = null;
      c.stdin.end();
      const t = setTimeout(() => c.kill('SIGKILL'), 2000);
      c.on('close', () => clearTimeout(t));
    }
  }
}

/**
 * @param {{command: string[], cwd: string, env?: object, timeoutMs?: number, concurrency?: number, spawnImpl?: Function}} o
 */
export function createCommandTarget(o) {
  if (!Array.isArray(o.command) || o.command.length === 0 || !o.command.every((a) => typeof a === 'string' && a.length > 0)) {
    throw new TargetError('the command target needs "command", a non empty list of strings (program and arguments)');
  }
  const size = Math.max(1, o.concurrency ?? 1);
  const workers = Array.from({ length: size }, () => new Worker({ argv: o.command, cwd: o.cwd, env: { ...(o.env ?? process.env), EVALGATE_TARGET: '1' }, timeoutMs: o.timeoutMs ?? 120_000, spawnImpl: o.spawnImpl }));
  const free = [...workers];
  const waiting = [];
  let restarts = 0;

  const acquire = () => (free.length ? Promise.resolve(free.pop()) : new Promise((r) => waiting.push(r)));
  const release = (w) => {
    const next = waiting.shift();
    if (next) next(w);
    else free.push(w);
  };

  return {
    kind: 'command',
    describe: () => ({ type: 'command', command: o.command }),
    async call(req) {
      const w = await acquire();
      try {
        if (!w.child) {
          if (w.started) {
            if (restarts >= 3) throw new TargetError('target process died more than three times, giving up');
            restarts++;
          }
          w.started = true;
          w.start();
        }
        return await w.call(req);
      } finally {
        release(w);
      }
    },
    close() {
      for (const w of workers) w.close();
    },
  };
}
