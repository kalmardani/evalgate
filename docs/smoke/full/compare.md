### evalgate compare `20261127T233723Z-dd338c` and `20261127T233813Z-924f76`

| Metric | A | B | B minus A | 95% interval | Method |
|---|---|---|---|---|---|
| pass rate | 0.913 | 0.957 | 0.043 | -0.134 to 0.228 | wilson |
| mean score | 0.906 | 0.944 | 0.039 | -0.014 to 0.130 | paired bootstrap |
| pass^k | 0.913 | 0.957 | 0.043 | 0.000 to 0.130 | paired bootstrap |

23 shared case(s). Better in B: `fees-waived`. Worse in B: none.
Usage A: Target 49,123 input and 3,094 output tokens, 0.0114 USD, 23 call(s). Judge 8,065 input and 317 output tokens, 0.0354 USD, 4 call(s). Latency p50 4,649 ms, p95 5,901 ms.
Usage B: Target 121,037 input and 7,409 output tokens, 0.0279 USD, 23 call(s). Judge 12,451 input and 504 output tokens, 0.0548 USD, 6 call(s). Latency p50 9,237 ms, p95 20,445 ms.
