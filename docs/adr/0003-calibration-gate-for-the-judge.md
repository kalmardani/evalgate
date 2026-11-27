# ADR 0003. The judge is refused until a calibration record vouches for it

## Status
Accepted, 2026-11-27.

## Context
A language model judge has known biases (position, length, self preference) and can be talked
into a score by the output it judges. A run that silently uses such a judge produces a number
nobody should trust, and a gate built on it blocks or passes builds at random.

## Decision
`evalgate calibrate` scores a human labelled set and stores a record with the rubric hash, the
judge provider, the pinned judge model and the prompt version. A run refuses a judge scorer
unless a passed record matches all of them and is younger than 90 days. `--force-judge` runs
anyway, marks the run, and `check` and `baseline update` refuse that run unless forced again.
After the run, a reply from a different model id turns the status to stale.

## Consequences
Changing one word of the rubric or switching the judge model needs a new calibration, which
costs about 50 judge calls. That cost is the point.
