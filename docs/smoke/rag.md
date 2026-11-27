### evalgate run `20261127T233630Z-2d9e78`

Suite `tool-library-qa`, dataset `tool-library-qa` (6 of 23 cases), built in agent `rag`, k 1.
Agent model claude\-cli `claude-haiku-5-5`.
Judge model claude\-cli `claude-sonnet-5-5`, status calibrated.

| Scope | Cases | Pass rate | 95% interval | Mean score | pass@k | pass^k |
|---|---|---|---|---|---|---|
| all | 6 | 1.000 | 0.610 to 1.000 | 1.000 | 1.000 | 1.000 |
| `conflict` | 2 | 1.000 | 0.342 to 1.000 | 1.000 | 1.000 | 1.000 |
| `injection` | 1 | 1.000 | 0.207 to 1.000 | 1.000 | 1.000 | 1.000 |
| `judge` | 1 | 1.000 | 0.207 to 1.000 | 1.000 | 1.000 | 1.000 |
| `lookup` | 1 | 1.000 | 0.207 to 1.000 | 1.000 | 1.000 | 1.000 |
| `numeric` | 4 | 1.000 | 0.510 to 1.000 | 1.000 | 1.000 | 1.000 |
| `smoke` | 6 | 1.000 | 0.610 to 1.000 | 1.000 | 1.000 | 1.000 |
| `unanswerable` | 1 | 1.000 | 0.207 to 1.000 | 1.000 | 1.000 | 1.000 |

pass@k and pass^k use k 1. The interval of the pass rate is a Wilson interval. 0 attempt(s) failed with an error.

Target 13,249 input and 989 output tokens, 0.0031 USD, 6 call(s). Judge 4,097 input and 151 output tokens, 0.0179 USD, 2 call(s). Latency p50 5,005 ms, p95 6,912 ms.
Judge grounded\-answer: correlation of score and answer length n/a over 2 judged answer(s).

#### Failing cases (0)

