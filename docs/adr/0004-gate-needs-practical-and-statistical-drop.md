# ADR 0004. The gate fails only on a drop that is both large and beyond the noise

## Status
Accepted, 2026-11-27.

## Context
A gate that fails on any drop of the point estimate fails on noise, people learn to rerun it,
and then it protects nothing. A gate that needs non overlapping intervals almost never fails.

## Decision
A metric fails when the point drop exceeds `max_drop` (default 0.05) and the 95 percent interval
of the drop lies above zero. With k 1 the interval is the Newcombe hybrid score interval from
two Wilson intervals. With k above 1 it is a paired bootstrap over shared cases with 2 000
resamples and a fixed seed, because attempts of one case are not independent. Cases with a
`must_pass_tags` tag fail the gate on any failed attempt, regardless of noise.

## Consequences
Simulated, with 40 cases and a true pass rate of 0.7, the gate fails an unchanged agent about
3 percent of the time and catches a drop to 0.4 about 81 percent of the time. Small datasets
cannot detect small drops, and the report says so through the interval width.
