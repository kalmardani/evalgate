# ADR 0001. The run and the reference agents are fixed workflows

## Status
Accepted, 2026-11-27.

## Context
evalgate runs a suite in steps that never change (load, check the judge, call the target, score,
aggregate) and ships two reference agents. Either could have been built as a loop in which a
model decides the next step.

## Decision
Code decides every step. The model proposes an answer, a verdict or a score inside a closed
schema; it never chooses an action. The self checking agent is a bounded workflow with at most
four steps per attempt (draft, verify, retry, verify), each with at most one repair round.

## Consequences
Runs are reproducible in structure and their cost has a known ceiling. The agents are less
capable than an open loop could be, which is acceptable because they exist to demonstrate a
before and after measurement, not to win it.
