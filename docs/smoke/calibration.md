### evalgate calibration passed for grounded\-answer 1

Judge claude\-cli `claude-sonnet-5-5`, prompt `judge-v1`, rubric hash `4e958f4ecf27`.
Set calibration.jsonl with 17 labelled answer(s), 0 labelled pair(s) and 3 derived pair(s).

| Measure | Value | Threshold |
|---|---|---|
| Items judged | 17 | at least 10 |
| Exact agreement | 0.82 | |
| Pass and fail agreement | 1.00 | |
| Cohen's kappa, pass and fail | 1.00 | at least 0.6 |
| Weighted kappa, full scale | 0.95 | |
| Position consistency (3 pairs) | 1.00 | at least 0.8 |
| Agreement with human preference, consistent pairs | 1.00 | |
| Score and length correlation, judge | 0.19 | at most human plus 0.3 |
| Score and length correlation, human | 0.12 | |
| Failed judge calls | 0 | 0 |

Confusion matrix, rows are human labels, columns are judge scores.

| | 1 | 2 | 3 | 4 |
|---|---|---|---|---|
| 1 | 6 | 0 | 0 | 0 |
| 2 | 1 | 1 | 0 | 0 |
| 3 | 0 | 0 | 2 | 0 |
| 4 | 0 | 0 | 2 | 5 |

Judge usage: 23 call(s), 45,803 input and 1,644 output tokens, 0.1996 USD.
