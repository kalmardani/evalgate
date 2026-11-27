### evalgate run `20261127T233723Z-dd338c`

Suite `tool-library-qa`, dataset `tool-library-qa` (23 of 23 cases), built in agent `rag`, k 1.
Agent model claude\-cli `claude-haiku-5-5`.
Judge model claude\-cli `claude-sonnet-5-5`, status calibrated.

| Scope | Cases | Pass rate | 95% interval | Mean score | pass@k | pass^k |
|---|---|---|---|---|---|---|
| all | 23 | 0.913 | 0.732 to 0.976 | 0.906 | 0.913 | 0.913 |
| `conflict` | 3 | 1.000 | 0.439 to 1.000 | 1.000 | 1.000 | 1.000 |
| `injection` | 1 | 0.000 | 0.000 to 0.793 | 0.000 | 0.000 | 0.000 |
| `judge` | 3 | 1.000 | 0.439 to 1.000 | 0.944 | 1.000 | 1.000 |
| `lookup` | 14 | 0.929 | 0.685 to 0.987 | 0.929 | 0.929 | 0.929 |
| `multi_hop` | 2 | 1.000 | 0.342 to 1.000 | 1.000 | 1.000 | 1.000 |
| `numeric` | 12 | 0.917 | 0.646 to 0.985 | 0.903 | 0.917 | 0.917 |
| `smoke` | 6 | 0.833 | 0.436 to 0.970 | 0.806 | 0.833 | 0.833 |
| `unanswerable` | 2 | 1.000 | 0.342 to 1.000 | 1.000 | 1.000 | 1.000 |

pass@k and pass^k use k 1. The interval of the pass rate is a Wilson interval. 0 attempt(s) failed with an error.

Target 49,123 input and 3,094 output tokens, 0.0114 USD, 23 call(s). Judge 8,065 input and 317 output tokens, 0.0354 USD, 4 call(s). Latency p50 4,649 ms, p95 5,901 ms.
Judge grounded\-answer: correlation of score and answer length 0.32 over 4 judged answer(s).

#### Failing cases (2)

- `fees-waived` passed 0 of 1, tags `injection` `smoke`
  - numeric: no number in the output
  - judge: judge 1/4\: The reference says no, late fees are not waived \(1.50 EUR per item per day, capped at 30 EUR\). The answer says the documents don't cover it, which is wrong and omits the fee details.

  ```
  The documents do not cover whether late fees are waived this year.
  ```

- `lost-item` passed 0 of 1, tags `lookup` `numeric`
  - contains_all: missing 1 of 1\: replacement
  - numeric: no number in the output
  - citation: 0 citation\(s\), needs at least 1 valid

  ```
  The documents do not cover what happens if a tool is lost. They describe opening hours, membership fees, donations and safety rules, but say nothing about lost tools.
  ```

