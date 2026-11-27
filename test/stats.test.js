import test from 'node:test';
import assert from 'node:assert/strict';
import { wilson, newcombeDiff, bootstrapMean, pairedBootstrapDiff, passAtK, passHatK, agreement, spearman, pearson, ranks, seededRandom, percentile } from '../src/stats.js';

const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);

test('Wilson interval matches the textbook values', () => {
  const w = wilson(8, 10);
  close(w.low, 0.4902);
  close(w.high, 0.9433);
  const zero = wilson(0, 10);
  assert.equal(zero.low, 0);
  close(zero.high, 0.2775);
  assert.deepEqual(wilson(0, 0), { value: null, low: 0, high: 1 });
});

test('Newcombe hybrid interval for a difference of proportions (56/70 vs 48/80)', () => {
  const d = newcombeDiff(56, 70, 48, 80);
  close(d.value, 0.2);
  close(d.low, 0.0524);
  close(d.high, 0.3339);
});

test('bootstrap is deterministic for a seed and brackets the mean', () => {
  const v = [1, 0, 1, 1, 0, 1, 1, 1, 0, 1];
  const a = bootstrapMean(v, { seed: 7 });
  const b = bootstrapMean(v, { seed: 7 });
  assert.deepEqual(a, b);
  assert.ok(a.low <= a.value && a.value <= a.high);
  const p = pairedBootstrapDiff([1, 1, 1, 1], [1, 1, 1, 1]);
  assert.deepEqual([p.value, p.low, p.high], [0, 0, 0]);
  assert.throws(() => pairedBootstrapDiff([1], [1, 2]), /same length/);
  const r = seededRandom(1);
  assert.notEqual(r(), r());
});

test('pass@k and pass^k unbiased estimators', () => {
  close(passAtK(5, 1, 2), 0.4);
  assert.equal(passAtK(5, 4, 2), 1);
  assert.equal(passAtK(3, 0, 3), 0);
  close(passHatK(5, 3, 2), 0.3);
  assert.equal(passHatK(5, 1, 2), 0);
  assert.equal(passHatK(3, 3, 3), 1);
  assert.equal(passAtK(2, 1, 3), null);
  // Two agents with the same mean (0.5) differ in reliability, as in the canon's example.
  const steady = [passHatK(2, 1, 2), passHatK(2, 1, 2)];
  const spiky = [passHatK(2, 2, 2), passHatK(2, 0, 2)];
  assert.ok(steady[0] + steady[1] < spiky[0] + spiky[1]);
});

test('Cohen kappa, weighted kappa and the confusion matrix', () => {
  const a = [...Array(20).fill('y'), ...Array(5).fill('y'), ...Array(10).fill('n'), ...Array(15).fill('n')];
  const b = [...Array(20).fill('y'), ...Array(5).fill('n'), ...Array(10).fill('y'), ...Array(15).fill('n')];
  const r = agreement(a, b, ['y', 'n']);
  close(r.observed, 0.7);
  close(r.kappa, 0.4);
  assert.deepEqual(r.matrix, [[20, 5], [10, 15]]);
  const same = agreement([1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]);
  assert.equal(same.kappa, 1);
  assert.equal(same.weightedKappa, 1);
  const near = agreement([1, 2, 3, 4], [2, 2, 3, 4], [1, 2, 3, 4]);
  const far = agreement([1, 2, 3, 4], [4, 2, 3, 4], [1, 2, 3, 4]);
  assert.ok(near.weightedKappa > far.weightedKappa);
  assert.equal(agreement(['y', 'y'], ['y', 'y'], ['y', 'n']).kappa, null);
});

test('rank correlation handles ties and undefined cases', () => {
  assert.deepEqual(ranks([10, 20, 20, 30]), [1, 2.5, 2.5, 4]);
  close(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
  close(spearman([1, 2, 3, 4], [40, 30, 20, 10]), -1);
  assert.equal(pearson([1, 1, 1], [1, 2, 3]), null);
  assert.equal(spearman([1, 2], [1, 2]), null);
  assert.equal(percentile([5, 1, 3], 0.5), 3);
  assert.equal(percentile([], 0.5), null);
});
