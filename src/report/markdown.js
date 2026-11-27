// Markdown reports. The gate summary is meant for a PR comment and carries
// numbers and case ids only, never model text. The run report shows failing
// cases; every untrusted string there passes through mdText or mdFence.
import { mdText, mdFence, mdCode } from './sanitize.js';

export const num = (x, d = 3) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(d) : 'n/a');
const int = (x) => (typeof x === 'number' ? Math.round(x).toLocaleString('en-US') : 'n/a');
const usd = (x) => (typeof x === 'number' ? `${x.toFixed(4)} USD` : 'not reported');
const ci = (m) => (m && typeof m.low === 'number' ? `${num(m.low)} to ${num(m.high)}` : 'n/a');
const METRIC_LABEL = { pass_rate: 'pass rate', mean_score: 'mean score', pass_hat_k: 'pass^k' };

function idList(ids, max = 15) {
  if (ids.length === 0) return 'none';
  const shown = ids.slice(0, max).map(mdCode).join(', ');
  return ids.length > max ? `${shown} and ${ids.length - max} more` : shown;
}

export function usageLine(u) {
  if (!u) return 'Usage not recorded.';
  const part = (name, x) => `${name} ${int(x.input_tokens)} input and ${int(x.output_tokens)} output tokens, ${usd(x.cost_usd)}, ${x.calls} call(s)`;
  return `${part('Target', u.target)}.${u.judge.calls ? ` ${part('Judge', u.judge)}.` : ''} Latency p50 ${int(u.latency_ms.p50)} ms, p95 ${int(u.latency_ms.p95)} ms.`;
}

/** Short summary for a PR comment. */
export function renderGateMarkdown(g) {
  const head = { pass: 'passed', fail: 'FAILED', refused: 'REFUSED', error: 'ERROR' }[g.verdict];
  const out = [`### evalgate ${head}${g.suite ? ` for ${mdCode(g.suite)}` : ''}`, ''];
  if (g.rows.length) {
    out.push('| Metric | Baseline | Current | Drop | 95% interval of the drop | Verdict |', '|---|---|---|---|---|---|');
    for (const r of g.rows) {
      if (r.verdict === 'skipped') out.push(`| ${METRIC_LABEL[r.metric]} | | | | | skipped |`);
      else out.push(`| ${METRIC_LABEL[r.metric]} | ${num(r.baseline)} | ${num(r.current)} | ${num(r.drop)} | ${num(r.low)} to ${num(r.high)} | ${r.verdict} |`);
    }
    out.push('');
  }
  const method = g.rows.find((r) => r.method)?.method ?? g.gate.method;
  out.push(`${g.shared} shared case(s), k ${g.current.k}, ${method}, max drop ${g.gate.max_drop}. A metric fails only when the drop exceeds the max drop and its interval lies above zero.`);
  out.push('');
  for (const r of g.reasons) out.push(`- ${mdText(r)}`);
  if (g.reasons.length) out.push('');
  out.push(`Now failing: ${idList(g.now_failing)}. Now passing: ${idList(g.now_passing)}.`);
  if (g.must_pass_failures.length) out.push(`Must pass cases that failed: ${idList(g.must_pass_failures)}.`);
  if (g.only_baseline.length || g.only_current.length) out.push(`Only in the baseline: ${g.only_baseline.length}. Only in the current run: ${g.only_current.length}.`);
  const judge = g.current.rubrics?.length
    ? g.current.rubrics.map((r) => `${mdText(r.name)} ${r.status}${typeof r.kappa === 'number' ? ` (kappa ${num(r.kappa, 2)})` : ''}`).join(', ')
    : 'not used';
  out.push(`Judge: ${judge}.`);
  out.push(usageLine(g.current.usage));
  for (const w of g.warnings) out.push(`- ${mdText(w)}`);
  return `${out.join('\n')}\n`;
}

function summaryTable(rows) {
  const out = ['| Scope | Cases | Pass rate | 95% interval | Mean score | pass@k | pass^k |', '|---|---|---|---|---|---|---|'];
  for (const [name, s] of rows) {
    out.push(`| ${name} | ${s.cases_run} | ${num(s.pass_rate.value)} | ${ci(s.pass_rate)} | ${num(s.mean_score.value)} | ${num(s.pass_at_k.value)} | ${num(s.pass_hat_k.value)} |`);
  }
  return out;
}

/** Full run report. */
export function renderRunMarkdown(run, { maxFailures = 30 } = {}) {
  const p = run.protocol;
  const out = [`### evalgate run ${mdCode(run.id)}`, ''];
  const who = p.target.type === 'builtin' ? `built in agent ${mdCode(p.target.agent)}` : `${p.target.type} target`;
  out.push(`Suite ${mdCode(run.suite.name)}, dataset ${mdCode(run.dataset.name)} (${run.dataset.selected} of ${run.dataset.cases_total} cases), ${who}, k ${p.k}.`);
  if (p.agent) out.push(`Agent model ${mdText(p.agent.provider)} ${mdCode(p.agent.model ?? 'cli default')}.`);
  if (p.judge) out.push(`Judge model ${mdText(p.judge.provider)} ${mdCode(p.judge.model ?? 'cli default')}, status ${run.judge_status}${run.judge_forced ? ' (forced)' : ''}.`);
  out.push('');
  out.push(...summaryTable([['all', run.summary], ...Object.entries(run.tags).map(([t, s]) => [mdCode(t), s])]));
  out.push('');
  out.push(`pass@k and pass^k use k ${p.k}. The interval of the pass rate is ${run.summary.interval_method === 'wilson' ? 'a Wilson interval' : 'a bootstrap over cases'}. ${run.summary.errors} attempt(s) failed with an error${run.summary.skipped ? `, ${run.summary.skipped} were skipped at the cost limit` : ''}.`);
  out.push('');
  out.push(usageLine(run.usage));
  for (const [rubric, b] of Object.entries(run.judge_length_bias ?? {})) {
    out.push(`Judge ${mdText(rubric)}: correlation of score and answer length ${num(b.spearman, 2)} over ${b.n} judged answer(s).`);
  }
  if (run.warnings.length) {
    out.push('');
    for (const w of run.warnings) out.push(`- ${mdText(w)}`);
  }
  const failing = run.cases.filter((c) => c.metrics.n > 0 && c.metrics.c < c.metrics.n);
  out.push('', `#### Failing cases (${failing.length})`, '');
  for (const c of failing.slice(0, maxFailures)) {
    const a = c.attempts.find((x) => !x.pass && !x.skipped);
    out.push(`- ${mdCode(c.id)} passed ${c.metrics.c} of ${c.metrics.n}${c.tags.length ? `, tags ${c.tags.map(mdCode).join(' ')}` : ''}`);
    if (a?.error && !a.scorers?.length) out.push(`  - error: ${mdText(a.error.slice(0, 300))}`);
    for (const s of a?.scorers ?? []) if (!s.pass) out.push(`  - ${s.type}: ${mdText(String(s.detail).slice(0, 300))}`);
    if (a?.output) {
      out.push('');
      out.push(
        mdFence(a.output.slice(0, 600))
          .split('\n')
          .map((l) => `  ${l}`)
          .join('\n'),
      );
      out.push('');
    }
  }
  if (failing.length > maxFailures) out.push(`And ${failing.length - maxFailures} more, see the JSON or HTML report.`);
  return `${out.join('\n')}\n`;
}

/** Comparison of two runs, with the optional pairwise judge result. */
export function renderCompareMarkdown(cmp) {
  const out = [`### evalgate compare ${mdCode(cmp.a.id)} and ${mdCode(cmp.b.id)}`, ''];
  out.push('| Metric | A | B | B minus A | 95% interval | Method |', '|---|---|---|---|---|---|');
  for (const r of cmp.rows) {
    if (r.skip) out.push(`| ${METRIC_LABEL[r.metric]} | | | | | ${mdText(r.skip)} |`);
    else out.push(`| ${METRIC_LABEL[r.metric]} | ${num(r.a)} | ${num(r.b)} | ${num(r.diff)} | ${num(r.low)} to ${num(r.high)} | ${r.method} |`);
  }
  out.push('', `${cmp.shared} shared case(s). Better in B: ${idList(cmp.b_better)}. Worse in B: ${idList(cmp.b_worse)}.`);
  out.push(`Usage A: ${usageLine(cmp.a.usage)}`);
  out.push(`Usage B: ${usageLine(cmp.b.usage)}`);
  if (cmp.pairwise) {
    const pw = cmp.pairwise;
    out.push('', `Pairwise judge over ${pw.n} case(s), both orders. B wins ${pw.b}, A wins ${pw.a}, ties ${pw.tie}, inconsistent ${pw.inconsistent}, errors ${pw.errors}. Only verdicts that agree in both orders count.`);
  }
  for (const w of cmp.warnings ?? []) out.push(`- ${mdText(w)}`);
  return `${out.join('\n')}\n`;
}

/** Calibration result, readable in a terminal and as markdown. */
export function renderCalibrationMarkdown(rec) {
  const m = rec.metrics;
  const out = [`### evalgate calibration ${rec.status === 'passed' ? 'passed' : 'FAILED'} for ${mdText(rec.rubric.name)} ${mdText(rec.rubric.version)}`, ''];
  out.push(`Judge ${mdText(rec.judge.provider)} ${mdCode(rec.judge.model)}, prompt ${mdCode(rec.judge.prompt_version)}, rubric hash ${mdCode(rec.rubric.hash.slice(0, 12))}.`);
  out.push(`Set ${mdText(rec.set.file)} with ${rec.set.pointwise} labelled answer(s), ${rec.set.pairwise} labelled pair(s) and ${rec.set.derived_pairs} derived pair(s).`);
  out.push('');
  out.push('| Measure | Value | Threshold |', '|---|---|---|');
  out.push(`| Items judged | ${m.n} | at least 10 |`);
  out.push(`| Exact agreement | ${num(m.exact_agreement, 2)} | |`);
  out.push(`| Pass and fail agreement | ${num(m.pass_agreement, 2)} | |`);
  out.push(`| Cohen's kappa, pass and fail | ${num(m.kappa, 2)} | at least ${rec.thresholds.min_kappa} |`);
  out.push(`| Weighted kappa, full scale | ${num(m.weighted_kappa, 2)} | |`);
  out.push(`| Position consistency (${m.pairs} pairs) | ${num(m.position_consistency, 2)} | at least ${rec.thresholds.min_position_consistency} |`);
  out.push(`| Agreement with human preference, consistent pairs | ${num(m.pairwise_agreement, 2)} | |`);
  out.push(`| Score and length correlation, judge | ${num(m.length_corr_judge, 2)} | at most human plus ${rec.thresholds.max_length_bias} |`);
  out.push(`| Score and length correlation, human | ${num(m.length_corr_human, 2)} | |`);
  out.push(`| Failed judge calls | ${m.errors} | 0 |`);
  out.push('');
  out.push('Confusion matrix, rows are human labels, columns are judge scores.', '');
  out.push(`| | ${m.confusion.labels.join(' | ')} |`, `|---|${m.confusion.labels.map(() => '---').join('|')}|`);
  m.confusion.matrix.forEach((row, i) => out.push(`| ${m.confusion.labels[i]} | ${row.join(' | ')} |`));
  out.push('');
  for (const r of rec.reasons) out.push(`- ${mdText(r)}`);
  const u = rec.usage;
  out.push(`Judge usage: ${u.calls} call(s), ${int(u.inputTokens)} input and ${int(u.outputTokens)} output tokens, ${usd(u.costUsd)}.`);
  return `${out.join('\n')}\n`;
}
