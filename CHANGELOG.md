# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog
and the project uses semantic versioning.

## 0.1.0, 2026-11-28

### Added
- Dataset format version 1 (JSONL with a header), closed schema, `evalgate lint` for schema
  errors, duplicate ids and inputs, leakage between splits, answer leakage and missing fields.
- Deterministic scorers: exact, normalised, contains all, contains any, regex, numeric with
  tolerance, JSON schema subset, citation. Weights, negation, all or any per case.
- Judge scorer with a rubric file, a closed `{score, reason}` reply, one repair round, fail closed.
- Pairwise judging in both orders that counts only consistent verdicts (`compare --judge`).
- `evalgate calibrate` with agreement, Cohen's kappa, weighted kappa, confusion matrix, position
  consistency and length bias, stored with the rubric hash and the pinned judge model. Runs refuse
  an uncalibrated, failed or stale judge unless forced.
- Targets: `command` (line delimited JSON), `http`, and two built in reference agents (plain and
  self checking) over a shipped fictional corpus.
- Metrics per case and per tag, pass@k and pass^k, Wilson and seeded bootstrap intervals, token
  usage, cost where reported, latency, judge score and length correlation.
- `evalgate check` gate with a practical threshold and an interval test, must pass tags, a
  markdown summary for PR comments, and `evalgate baseline update`.
- JSON, markdown and self contained HTML reports, `evalgate compare`.
- MCP server with `run_suite`, `read_report` and `compare_runs`.
- Provider layer with `openai`, `anthropic`, `claude-cli`, `codex-cli` and `fake` adapters, and
  the auth dimension (`api-key`, generic OAuth with three grants, own subscription through the
  official CLIs). `evalgate auth login|status|logout`.
