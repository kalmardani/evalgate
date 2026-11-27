// Self contained HTML report of one run. No script, no external resource, a
// CSP that forbids both, and every string escaped, so a hostile model output
// cannot run code or load anything when the file is opened.
import { htmlText as h } from './sanitize.js';
import { num } from './markdown.js';

const int = (x) => (typeof x === 'number' ? Math.round(x).toLocaleString('en-US') : 'n/a');
const usd = (x) => (typeof x === 'number' ? `${x.toFixed(4)} USD` : 'not reported');
const ci = (m) => (m && typeof m.low === 'number' ? `${num(m.low)} to ${num(m.high)}` : 'n/a');

const CSS = `
:root{--bg:#fbfaf7;--fg:#1d1c1a;--muted:#66625b;--line:#dedad2;--pass:#1f6f43;--fail:#a3302a;--chip:#efece6}
@media (prefers-color-scheme:dark){:root{--bg:#161514;--fg:#ece9e3;--muted:#a29d94;--line:#34312d;--pass:#62c08b;--fail:#ef8a82;--chip:#25231f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px 64px}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 8px}
p.meta{color:var(--muted);margin:0 0 16px}table{border-collapse:collapse;width:100%;margin:8px 0 16px;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{font-weight:600;color:var(--muted)}
.wrap{overflow-x:auto}.pass{color:var(--pass)}.fail{color:var(--fail)}.chip{display:inline-block;background:var(--chip);border-radius:4px;padding:0 6px;margin:0 4px 2px 0;font-size:13px}
pre{white-space:pre-wrap;word-break:break-word;background:var(--chip);padding:8px;border-radius:4px;font-size:13px;margin:6px 0}
details{border-bottom:1px solid var(--line);padding:6px 0}summary{cursor:pointer}ul{margin:4px 0;padding-left:20px}
`;

function summaryRows(run) {
  const rows = [['all', run.summary], ...Object.entries(run.tags)];
  return rows
    .map(
      ([name, s]) =>
        `<tr><td>${h(name)}</td><td>${s.cases_run}</td><td>${num(s.pass_rate.value)}</td><td>${ci(s.pass_rate)}</td><td>${num(s.mean_score.value)}</td><td>${ci(s.mean_score)}</td><td>${num(s.pass_at_k.value)}</td><td>${num(s.pass_hat_k.value)}</td></tr>`,
    )
    .join('');
}

function caseBlock(c) {
  const ok = c.metrics.n > 0 && c.metrics.c === c.metrics.n;
  const attempts = c.attempts
    .map((a) => {
      if (a.skipped) return `<li>attempt ${a.run + 1}: skipped at the cost limit</li>`;
      const scorers = (a.scorers ?? [])
        .map((s) => `<li class="${s.pass ? 'pass' : 'fail'}">${h(s.type)} ${s.pass ? 'pass' : 'fail'}, score ${num(s.score, 2)}: ${h(String(s.detail).slice(0, 600))}</li>`)
        .join('');
      const usage = a.usage ? `, ${int(a.usage.inputTokens)} in / ${int(a.usage.outputTokens)} out tokens, ${usd(a.usage.costUsd)}` : '';
      return `<li><span class="${a.pass ? 'pass' : 'fail'}">attempt ${a.run + 1} ${a.pass ? 'passed' : 'failed'}</span>, ${int(a.latency_ms)} ms${usage}${a.error ? `<br>error: ${h(a.error)}` : ''}<ul>${scorers}</ul>${typeof a.output === 'string' ? `<pre>${h(a.output.slice(0, 4000))}</pre>` : ''}</li>`;
    })
    .join('');
  return `<details${ok ? '' : ' open'}><summary><span class="${ok ? 'pass' : 'fail'}">${ok ? 'pass' : 'fail'}</span> ${h(c.id)} passed ${c.metrics.c} of ${c.metrics.n} ${c.tags.map((t) => `<span class="chip">${h(t)}</span>`).join('')}</summary><ul>${attempts}</ul></details>`;
}

export function renderRunHtml(run) {
  const p = run.protocol;
  const u = run.usage;
  const failing = run.cases.filter((c) => !(c.metrics.n > 0 && c.metrics.c === c.metrics.n));
  const passing = run.cases.filter((c) => c.metrics.n > 0 && c.metrics.c === c.metrics.n);
  const target = p.target.type === 'builtin' ? `built in agent ${p.target.agent}` : `${p.target.type} target`;
  const rubrics = (p.rubrics ?? [])
    .map((r) => `<li>${h(r.name)} ${h(r.version)}: ${h(r.status)}${r.forced ? ' (forced)' : ''}${typeof r.kappa === 'number' ? `, kappa ${num(r.kappa, 2)}` : ''}${r.reasons.length ? `, ${h(r.reasons.join('; '))}` : ''}</li>`)
    .join('');
  const bias = Object.entries(run.judge_length_bias ?? {})
    .map(([name, b]) => `<li>${h(name)}: correlation of score and answer length ${num(b.spearman, 2)} over ${b.n} answer(s)</li>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'">
<title>evalgate run ${h(run.id)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>evalgate run ${h(run.id)}</h1>
<p class="meta">Suite ${h(run.suite.name)}, dataset ${h(run.dataset.name)} (${run.dataset.selected} of ${run.dataset.cases_total} cases, hash ${h(run.dataset.hash.slice(0, 12))}), ${h(target)}, k ${p.k}, ${h(run.started_at)}, evalgate ${h(run.evalgate_version)}</p>
${p.agent ? `<p class="meta">Agent model ${h(p.agent.provider)} ${h(p.agent.model ?? 'cli default')}</p>` : ''}
${p.judge ? `<p class="meta">Judge model ${h(p.judge.provider)} ${h(p.judge.model ?? 'cli default')}, status ${h(run.judge_status)}</p>` : ''}
<h2>Scores</h2>
<div class="wrap"><table><thead><tr><th>Scope</th><th>Cases</th><th>Pass rate</th><th>95% interval</th><th>Mean score</th><th>95% interval</th><th>pass@k</th><th>pass^k</th></tr></thead><tbody>${summaryRows(run)}</tbody></table></div>
<p class="meta">pass@k and pass^k with k ${p.k}. Pass rate interval by ${run.summary.interval_method === 'wilson' ? 'the Wilson method' : 'bootstrap over cases'}. ${run.summary.errors} error(s), ${run.summary.skipped} skipped.</p>
<h2>Cost and latency</h2>
<div class="wrap"><table><thead><tr><th></th><th>Calls</th><th>Input tokens</th><th>Output tokens</th><th>Cost</th></tr></thead><tbody>
<tr><td>Target</td><td>${u.target.calls}</td><td>${int(u.target.input_tokens)}</td><td>${int(u.target.output_tokens)}</td><td>${usd(u.target.cost_usd)}</td></tr>
<tr><td>Judge</td><td>${u.judge.calls}</td><td>${int(u.judge.input_tokens)}</td><td>${int(u.judge.output_tokens)}</td><td>${usd(u.judge.cost_usd)}</td></tr>
</tbody></table></div>
<p class="meta">Latency per target call: mean ${int(u.latency_ms.mean)} ms, p50 ${int(u.latency_ms.p50)} ms, p95 ${int(u.latency_ms.p95)} ms, max ${int(u.latency_ms.max)} ms.</p>
${rubrics || bias ? `<h2>Judge</h2><ul>${rubrics}${bias}</ul>` : ''}
${run.warnings.length ? `<h2>Warnings</h2><ul>${run.warnings.map((w) => `<li>${h(w)}</li>`).join('')}</ul>` : ''}
<h2>Failing cases (${failing.length})</h2>
${failing.map(caseBlock).join('\n') || '<p class="meta">None.</p>'}
<h2>Passing cases (${passing.length})</h2>
${passing.map(caseBlock).join('\n') || '<p class="meta">None.</p>'}
</main>
</body>
</html>
`;
}
