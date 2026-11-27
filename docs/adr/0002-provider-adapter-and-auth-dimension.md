# ADR 0002. One provider module with an adapter and an auth dimension, two roles

## Status
Accepted, 2026-11-27.

## Context
The judge and the reference agents call models. Users connect through an API key, a generic
OAuth 2.0 gateway, or their own subscription. Subscription access is allowed only through the
official vendor CLIs.

## Decision
`src/model/provider.js` resolves an adapter (`openai`, `anthropic`, `claude-cli`, `codex-cli`,
`fake`) and an auth method (`api-key`, `oauth`, `subscription`, `none`) for each of two roles,
`agent` and `judge`, with separate flags and env names (`EVALGATE_X` and `EVALGATE_JUDGE_X`). The
vendor CLIs are spawned from an empty temp folder with tools, MCP servers and session storage
off. The `claude` CLI also runs with `--safe-mode`, because its user instruction files would
change the behaviour under test and cost about 11 000 input tokens per call (measured).

## Consequences
The judge can be a different model from the agent under test, which reduces self preference.
evalgate never reads the tokens the vendor CLIs store. Safe mode can be switched off with
`EVALGATE_CLAUDE_SAFE_MODE=0`.
