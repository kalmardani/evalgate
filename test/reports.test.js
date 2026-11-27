import test from 'node:test';
import assert from 'node:assert/strict';
import { renderRunHtml } from '../src/report/html.js';
import { renderRunMarkdown, renderCalibrationMarkdown } from '../src/report/markdown.js';
import { mdText, htmlText, termText } from '../src/report/sanitize.js';
import { caseMetrics, summarize, usageSummary, judgeLengthBias } from '../src/metrics.js';

const HOSTILE = '<script>alert(1)</script> ![x](https://evil.example/leak?d=secret) <img src=x onerror=alert(2)> @maintainer ‮evil \x1b[31mred';

function hostileRun() {
  const attempts = [{ run: 0, pass: false, score: 0, output: HOSTILE, latency_ms: 12, usage: { inputTokens: 5, outputTokens: 2, costUsd: 0.001 }, scorers: [{ type: 'judge', pass: false, score: 0, detail: `judge 1/4: ${HOSTILE}`, judge: { score: 1, reason: HOSTILE, rubric: 'r' } }] }];
  const cases = [{ id: 'evil<case>', split: 'test', tags: ['x<y'], attempts, metrics: caseMetrics(attempts, 1) }];
  return {
    schema: 'evalgate.run/1', id: 'r1', evalgate_version: '0.1.0', started_at: '2026-11-27T00:00:00.000Z',
    suite: { name: 'suite</title><script>' }, dataset: { name: 'd', hash: 'abcdef0123456789', selected: 1, cases_total: 1 },
    protocol: { k: 1, target: { type: 'builtin', agent: 'rag' }, agent: { provider: 'fake', model: 'm' }, judge: { provider: 'fake', model: 'j' }, rubrics: [{ name: 'r', version: '1', status: 'calibrated', forced: false, reasons: [], kappa: 0.8 }] },
    judge_status: 'calibrated', judge_forced: false, warnings: [HOSTILE],
    summary: summarize(cases, { k: 1 }), tags: { 'x<y': summarize(cases, { k: 1 }) }, usage: usageSummary(cases), judge_length_bias: judgeLengthBias(cases), cases,
  };
}

test('HTML report: escaped, no script, CSP forbids scripts and remote loads', () => {
  const html = renderRunHtml(hostileRun());
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'"/);
  assert.doesNotMatch(html, /<script|<img|onerror=alert\(2\)>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.ok(!html.includes('‮') && !html.includes('\x1b'));
  assert.match(html, /prefers-color-scheme:dark/);
  assert.match(html, /<title>evalgate run r1<\/title>/);
});

test('markdown report: model text cannot create images, links, HTML or mentions', () => {
  const md = renderRunMarkdown(hostileRun());
  // Fenced blocks and code spans render as literal text, so only the rest may not carry markup.
  const live = md.replace(/(`{3,})[\s\S]*?\1/g, '').replace(/`[^`\n]*`/g, '');
  assert.match(md, /```\n  <script>/, 'the raw output is shown inside a fence');
  assert.doesNotMatch(live, /!\[x\]\(https/);
  assert.doesNotMatch(live, /(^|[^\\])<(script|img)/);
  assert.doesNotMatch(live, /@maintainer/);
  assert.match(mdText('[a](b)'), /\\\[a\\\]\\\(b\\\)/);
  assert.equal(htmlText(`"'&`), '&quot;&#39;&amp;');
  assert.equal(termText('a\x1b[2Jb'), 'a[2Jb');
});

test('calibration report lists every measure and the confusion matrix', () => {
  const rec = {
    status: 'failed', rubric: { name: 'r', version: '1', hash: 'abcdef0123456789' }, judge: { provider: 'fake', model: 'j', prompt_version: 'judge-v1' },
    set: { file: 'c.jsonl', pointwise: 12, pairwise: 0, derived_pairs: 4 },
    metrics: { n: 12, exact_agreement: 0.75, pass_agreement: 0.9, kappa: 0.8, weighted_kappa: 0.85, confusion: { labels: [1, 2, 3, 4], matrix: [[3, 0, 0, 0], [1, 2, 0, 0], [0, 0, 3, 0], [0, 0, 1, 2]] }, pairs: 4, position_consistency: 0.5, pairwise_agreement: 1, length_corr_judge: 0.2, length_corr_human: 0.1, errors: 0 },
    thresholds: { min_kappa: 0.6, min_position_consistency: 0.8, max_length_bias: 0.3 }, reasons: ['position consistency 0.50 is below 0.8'], usage: { calls: 20, inputTokens: 1000, outputTokens: 200, costUsd: 0.01 },
  };
  const md = renderCalibrationMarkdown(rec);
  assert.match(md, /calibration FAILED/);
  assert.match(md, /Cohen's kappa, pass and fail \| 0\.80 \| at least 0\.6/);
  assert.match(md, /\| 4 \| 0 \| 0 \| 1 \| 2 \|/);
  assert.match(md, /position consistency 0\.50 is below 0\.8/);
});
