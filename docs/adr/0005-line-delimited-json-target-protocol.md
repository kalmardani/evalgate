# ADR 0005. Targets speak line delimited JSON on stdin and stdout

## Status
Accepted, 2026-11-27.

## Context
The system under test may be written in any language and may be expensive to start.

## Decision
A `command` target is a program started once per worker from an argv array with the shell off.
evalgate writes one request object per line and reads one response object per line. The
response schema is closed (`id`, `output`, `citations`, `usage`, `meta`, `error`), and the id
must match. A timeout kills the process and the next request starts a fresh one, at most three
restarts per run. The `http` target posts the same request object.

## Consequences
An agent needs about fifteen lines of glue in any language. Debug fields go in `meta`, not at
the top level, so a typo in a field name is caught.
