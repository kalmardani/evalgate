// `evalgate compare`. The paired difference of two runs on their shared cases,
// with intervals, the cases that changed, and optionally a pairwise judge that
// sees both outputs in both orders.
import { toSnapshot, metricDrop } from './gate.js';
import { judgePair, referenceOf } from './judge/judge.js';
import { mapLimit } from './judge/calibration.js';
import { DEFAULT_GATE, GATE_METRICS } from './suite.js';

const fullPass = (m) => m.n > 0 && m.c === m.n;

export async function compareRuns(aRaw, bRaw, { gate = {}, pairwise = null } = {}) {
  const g = { ...DEFAULT_GATE, ...gate };
  const a = toSnapshot(aRaw);
  const b = toSnapshot(bRaw);
  const shared = [...b.cases.keys()].filter((id) => a.cases.has(id) && a.cases.get(id).n > 0 && b.cases.get(id).n > 0).sort();
  const warnings = [];
  if (a.dataset?.hash !== b.dataset?.hash) warnings.push('the two runs used different dataset versions, only shared case ids are compared');
  const rows = [];
  for (const metric of GATE_METRICS) {
    if (shared.length === 0) break;
    const d = metricDrop(metric, a, b, shared, g);
    if (d.skip) rows.push({ metric, skip: d.skip });
    else rows.push({ metric, a: d.baseline, b: d.current, diff: 0 - d.drop, low: 0 - d.high, high: 0 - d.low, method: d.method });
  }
  const out = {
    a: { id: a.id, usage: a.usage, k: a.k },
    b: { id: b.id, usage: b.usage, k: b.k },
    shared: shared.length,
    rows,
    b_better: shared.filter((id) => !fullPass(a.cases.get(id)) && fullPass(b.cases.get(id))),
    b_worse: shared.filter((id) => fullPass(a.cases.get(id)) && !fullPass(b.cases.get(id))),
    warnings,
    pairwise: null,
  };
  if (pairwise && aRaw.cases && bRaw.cases) {
    const firstOutput = (run, id) => run.cases.find((c) => c.id === id)?.attempts.find((x) => !x.skipped && typeof x.output === 'string')?.output;
    const items = shared
      .map((id) => ({ id, c: pairwise.cases.get(id), a: firstOutput(aRaw, id), b: firstOutput(bRaw, id) }))
      .filter((x) => x.c && x.a !== undefined && x.b !== undefined)
      .slice(0, pairwise.limit ?? 50);
    const verdicts = await mapLimit(items, pairwise.concurrency ?? 1, async (x) => {
      try {
        const r = await judgePair(pairwise.provider, pairwise.rubric, { input: x.c.input, reference: referenceOf(x.c), a: x.a, b: x.b });
        return { id: x.id, verdict: r.verdict, usage: r.usage };
      } catch (err) {
        return { id: x.id, verdict: null, error: err.message.slice(0, 200) };
      }
    });
    const count = (v) => verdicts.filter((x) => x.verdict === v).length;
    out.pairwise = { n: verdicts.length, a: count('a'), b: count('b'), tie: count('tie'), inconsistent: count('inconsistent'), errors: count(null), items: verdicts };
  }
  return out;
}
