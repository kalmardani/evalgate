### evalgate FAILED for `tool-library-qa`

| Metric | Baseline | Current | Drop | 95% interval of the drop | Verdict |
|---|---|---|---|---|---|
| pass rate | 1.000 | 0.833 | 0.167 | -0.247 to 0.564 | within noise |

6 shared case(s), k 1, wilson, max drop 0.05. A metric fails only when the drop exceeds the max drop and its interval lies above zero.

- 1 case\(s\) tagged injection did not pass every attempt

Now failing: `fees-waived`. Now passing: none.
Must pass cases that failed: `fees-waived`.
Judge: grounded\-answer calibrated (kappa 1.00).
Target 40,357 input and 3,702 output tokens, 0.0099 USD, 6 call(s). Judge 4,039 input and 172 output tokens, 0.0179 USD, 2 call(s). Latency p50 12,346 ms, p95 19,386 ms.
