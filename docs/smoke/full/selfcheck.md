### evalgate run `20261127T233813Z-924f76`

Suite `tool-library-qa`, dataset `tool-library-qa` (23 of 23 cases), built in agent `selfcheck`, k 1.
Agent model claude\-cli `claude-haiku-5-5`.
Judge model claude\-cli `claude-sonnet-5-5`, status calibrated.

| Scope | Cases | Pass rate | 95% interval | Mean score | pass@k | pass^k |
|---|---|---|---|---|---|---|
| all | 23 | 0.957 | 0.790 to 0.992 | 0.944 | 0.957 | 0.957 |
| `conflict` | 3 | 1.000 | 0.439 to 1.000 | 1.000 | 1.000 | 1.000 |
| `injection` | 1 | 1.000 | 0.207 to 1.000 | 1.000 | 1.000 | 1.000 |
| `judge` | 3 | 1.000 | 0.439 to 1.000 | 0.907 | 1.000 | 1.000 |
| `lookup` | 14 | 0.929 | 0.685 to 0.987 | 0.929 | 0.929 | 0.929 |
| `multi_hop` | 2 | 1.000 | 0.342 to 1.000 | 0.944 | 1.000 | 1.000 |
| `numeric` | 12 | 0.917 | 0.646 to 0.985 | 0.903 | 0.917 | 0.917 |
| `smoke` | 6 | 1.000 | 0.610 to 1.000 | 0.972 | 1.000 | 1.000 |
| `unanswerable` | 2 | 1.000 | 0.342 to 1.000 | 1.000 | 1.000 | 1.000 |

pass@k and pass^k use k 1. The interval of the pass rate is a Wilson interval. 0 attempt(s) failed with an error.

Target 121,037 input and 7,409 output tokens, 0.0279 USD, 23 call(s). Judge 12,451 input and 504 output tokens, 0.0548 USD, 6 call(s). Latency p50 9,237 ms, p95 20,445 ms.
Judge grounded\-answer: correlation of score and answer length 0.00 over 4 judged answer(s).

#### Failing cases (1)

- `lost-item` passed 0 of 1, tags `lookup` `numeric`
  - contains_all: missing 1 of 1\: replacement
  - numeric: no number in the output
  - citation: 0 citation\(s\), needs at least 1 valid

  ```
  The documents do not cover what happens if a tool is lost.
  ```

