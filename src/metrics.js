// Aggregation. Per case: attempts n, passes c, pass rate, mean score, pass@k
// and pass^k. Per suite and per tag: the mean over cases with an interval.
// Cases are the unit of resampling, because attempts of one case are not
// independent of each other.
import { bootstrapMean, mean, passAtK, passHatK, percentile, spearman, wilson } from './stats.js';

/** Per case numbers from its attempts. Skipped attempts do not count. */
export function caseMetrics(attempts, k) {
  const done = attempts.filter((a) => !a.skipped);
  const n = done.length;
  const c = done.filter((a) => a.pass).length;
  return {
    n,
    c,
    errors: done.filter((a) => a.error).length,
    skipped: attempts.length - n,
    pass_rate: n ? c / n : null,
    mean_score: n ? mean(done.map((a) => a.score)) : null,
    pass_at_k: n >= k ? passAtK(n, c, k) : null,
    pass_hat_k: n >= k ? passHatK(n, c, k) : null,
  };
}

function interval(values, method, opts) {
  if (values.length === 0) return { value: null, low: null, high: null, method };
  if (method === 'wilson') {
    const s = values.reduce((a, b) => a + b, 0);
    const w = wilson(s, values.length);
    return { value: w.value, low: w.low, high: w.high, method };
  }
  const b = bootstrapMean(values, opts);
  return { ...b, method };
}

/** Summary over a set of case records. */
export function summarize(records, { k, iterations = 2000, seed = 20261127 }) {
  const done = records.filter((r) => r.metrics.n > 0);
  const binary = done.every((r) => r.metrics.n === 1);
  const method = binary ? 'wilson' : 'bootstrap';
  const opts = { iterations, seed };
  const col = (key) => done.map((r) => r.metrics[key]).filter((v) => v !== null);
  return {
    cases: records.length,
    cases_run: done.length,
    attempts: done.reduce((s, r) => s + r.metrics.n, 0),
    errors: done.reduce((s, r) => s + r.metrics.errors, 0),
    skipped: records.reduce((s, r) => s + r.metrics.skipped, 0),
    passed_cases: done.filter((r) => r.metrics.c === r.metrics.n).length,
    k,
    interval_method: method,
    pass_rate: interval(col('pass_rate'), method, opts),
    mean_score: interval(col('mean_score'), 'bootstrap', opts),
    pass_at_k: interval(col('pass_at_k'), binary ? 'wilson' : 'bootstrap', opts),
    pass_hat_k: interval(col('pass_hat_k'), binary ? 'wilson' : 'bootstrap', opts),
  };
}

export function tagSummaries(records, opts) {
  const tags = [...new Set(records.flatMap((r) => r.tags))].sort();
  const out = {};
  for (const t of tags) out[t] = summarize(records.filter((r) => r.tags.includes(t)), opts);
  return out;
}

function addUsage(acc, u) {
  if (!u) return;
  acc.calls += u.calls ?? 1;
  let reported = false;
  for (const [k, name] of [
    ['inputTokens', 'input_tokens'],
    ['outputTokens', 'output_tokens'],
    ['costUsd', 'cost_usd'],
  ]) {
    if (typeof u[k] === 'number') {
      acc[name] = (acc[name] ?? 0) + u[k];
      reported = true;
    }
  }
  if (reported) acc.reported += 1;
}

/** Token, cost and latency totals. Fields stay null when nothing reported them. */
export function usageSummary(records) {
  const target = { calls: 0, reported: 0, input_tokens: null, output_tokens: null, cost_usd: null };
  const judge = { calls: 0, reported: 0, input_tokens: null, output_tokens: null, cost_usd: null };
  const latencies = [];
  for (const r of records) {
    for (const a of r.attempts) {
      if (a.skipped) continue;
      if (typeof a.latency_ms === 'number') latencies.push(a.latency_ms);
      if (a.usage) addUsage(target, { ...a.usage, calls: 1 });
      for (const s of a.scorers ?? []) if (s.usage) addUsage(judge, s.usage);
    }
  }
  const total = (key) => (target[key] === null && judge[key] === null ? null : (target[key] ?? 0) + (judge[key] ?? 0));
  return {
    target,
    judge,
    total: { input_tokens: total('input_tokens'), output_tokens: total('output_tokens'), cost_usd: total('cost_usd') },
    latency_ms: {
      n: latencies.length,
      mean: latencies.length ? Math.round(mean(latencies)) : null,
      p50: percentile(latencies, 0.5),
      p95: percentile(latencies, 0.95),
      max: latencies.length ? Math.max(...latencies) : null,
    },
  };
}

/** Correlation between judge score and output length, per rubric. */
export function judgeLengthBias(records) {
  const by = new Map();
  for (const r of records) {
    for (const a of r.attempts) {
      for (const s of a.scorers ?? []) {
        if (!s.judge) continue;
        if (!by.has(s.judge.rubric)) by.set(s.judge.rubric, { scores: [], lengths: [] });
        by.get(s.judge.rubric).scores.push(s.judge.score);
        by.get(s.judge.rubric).lengths.push(String(a.output ?? '').length);
      }
    }
  }
  const out = {};
  for (const [rubric, v] of by) out[rubric] = { n: v.scores.length, spearman: spearman(v.scores, v.lengths) };
  return out;
}
