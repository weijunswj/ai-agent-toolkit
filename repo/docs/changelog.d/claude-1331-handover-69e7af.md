### Changed

- The programme parent's handover file is now current: every complete `refresh` pass rewrites it inside the state commit it already makes, and a pass that changes nothing writes nothing. It lists every open pull request with its task (or `no task`), CI and next step, the same rows the parent page shows, plus gates in flight and accepted G0 plans with no build yet. It used to say "OPEN PRS: None" whatever was open, and was only rewritten when someone ran `handover` by hand.
- A sweep rewrite keeps the plan, evidence and note a gate end recorded in the file, and a PR title or finding text shaped like a secret or holding a path on a computer is withheld on its own line instead of blocking the file. The file is never written to a public state branch.
- `refresh` reports `Parent handover file: WRITTEN`, `NOOP`, `SKIPPED (<why>)` or `REFUSED`.
