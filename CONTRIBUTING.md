# Contributing

Issues and pull requests are welcome.

- Keep the zero dependency rule. Only the Node.js standard library, Node 22.5 or newer.
- Run `node --test` before you open a pull request. Tests must not use the network or secrets;
  use the `fake` adapter or a local server started in the test.
- A change to a prompt in `src/prompts/` is a release. Say in the pull request which eval you
  ran before and after.
- A change to the dataset, rubric or suite format needs a new schema version or a backward
  compatible reader.
- Write plainly in docs, comments and CLI messages. No em or en dashes.
