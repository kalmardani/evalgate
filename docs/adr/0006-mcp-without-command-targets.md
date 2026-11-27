# ADR 0006. The MCP server runs built in targets only, unless the owner allows more

## Status
Accepted, 2026-11-27.

## Context
An MCP client is an agent. If it could point `run_suite` at any suite file, a suite with a
`command` target would let it start any program, and an `http` target would let it send the
dataset anywhere.

## Decision
`run_suite` accepts suite files under the allowed roots only (the server working directory or
`EVALGATE_MCP_ROOTS`) and refuses `command` and `http` targets unless the server owner set
`EVALGATE_MCP_ALLOW_TARGETS=1`. The judge is never forced over MCP. `read_report` and
`compare_runs` call no model.

## Consequences
Agents can measure the reference agents and read and compare any run file, and the owner keeps
the decision about running other programs.
