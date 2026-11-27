# Security

## Reporting a problem

Please report security problems privately through GitHub's private vulnerability reporting on
this repository, not in a public issue. Include the version, the command you ran and what
happened. You can expect an answer within a week.

## Threat model in short

evalgate reads your dataset, rubric and suite files, starts the program your suite names (the
`command` target) or calls your endpoint (`http`), sends cases and outputs to the model provider
you choose for the judge and the reference agents, and writes reports.

- Outputs of the system under test and corpus documents are untrusted. They reach a model only
  inside nonce fences labelled as data, the model has no tools, and every reply must match a
  closed schema or the case fails closed. The calibration set includes an answer that tries to
  instruct the judge, so a judge that obeys such text fails calibration.
- The HTML report escapes every string, has no script and ships a content security policy that
  forbids scripts and remote loads. The PR summary of `check` carries numbers and case ids only.
- A `command` target runs with your privileges. It is started from an argv array with the shell
  disabled. Only run suites you trust.
- Over MCP, suite and run paths must sit under the allowed roots, and `command` and `http`
  targets are refused unless the server owner sets `EVALGATE_MCP_ALLOW_TARGETS=1`.
- `http` targets and provider base URLs must use https unless they point at localhost. Header
  values come from env variables, never from the suite file.
- API keys come from env variables, OAuth tokens from a per user cache with mode 0600. Neither
  is printed or written to run files. evalgate never reads the tokens the `claude` and `codex`
  CLIs store; it only starts those CLIs.
- Runaway cost is bounded by a timeout per call, bounded retries, `max_tokens`, k at most 20, and
  `--max-cost-usd`.

What leaves your machine: the case inputs, references and outputs that the judge or the
reference agents need, sent to the provider you configured. Nothing else.
