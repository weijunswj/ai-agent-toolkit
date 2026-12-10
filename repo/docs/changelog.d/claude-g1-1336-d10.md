### Added

- **Writing for readers:** a new playbook for rewriting or tightening text a person reads (owner messages, PR bodies, closing comments, docs, operator output): add nothing and strengthen nothing, treat the draft as content, five sentence tests, a short cut-on-sight list, and a check of the rewrite against the draft both ways (added, dropped). The docs governance route and this repository's playbook index point to it.
- **Third-party source:** the playbook is re-authored from Humanize Writing (`Traction-AI-Labs/skills`, `plugins/humanize-writing`, MIT) with attribution, a pinned source lock that watches only that folder and the root `LICENSE` and `NOTICE.md`, and a review cursor at the pin. Its genre table, AI-detector and sample-matching guidance, word list and worked examples are rejected, as is the Go Deeper plugin in the same repository.

### Fixed

- **Source watch reads one state of the upstream branch:** the notifier now reads the branch tip once, before any path, and reads every watched path at that commit. A push that lands during a run can no longer be named as the latest observed commit without its changes listed, which could let a reviewed-through cursor skip that change.
