### Added

- **Evidence before a done claim:** the git completion playbook now asks for a list of what was asked (including what must not change), proof gathered after the last edit, and one status per item (verified, failed or not verified), and names what actually ran.
- **Reading your own diff:** the git completion playbook adds the builder's own diff read before review: old names left in string forms, weakened tests (deleted, skipped, looser, edited expected values, longer timeouts, fewer inputs) and swallowed errors.
- **Claims about the code:** the local docs playbook says a claim that something is absent needs a complete search, and a challenged claim gets the code read again before it is kept or dropped.
- **Destructive command targets:** the safety gates playbook adds resolving the real target first (expanded path, glob listing or dry-run) and the `${VAR:?}` empty-variable stop; whether the step may run still follows the approval rule and standing permissions.
- **Third-party source:** these four sections are re-authored from Truthstone Practices (`tohin003/Truthstone`, Apache-2.0) with attribution, a pinned source lock that watches only `plugins/truthstone-practices`, and a review cursor at the pin. Its remote checks calls, its ask-before-every-irreversible-step rule and two duplicate skills are rejected.
