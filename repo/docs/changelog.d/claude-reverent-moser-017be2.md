### Changed

- **A compaction no longer rotates any thread:** long-lived non-gate workers (integrators, review runners, record keepers) rotate after a milestone, and Claude Projects standing threads at 15 PRs, records or review rounds or a day old; a summarised or compacted context, or a share of the context window, is no longer a trigger. The Projects scheduled home thread is rebuilt only when a step could not finish for lack of context or when it reaches its age limit.
- **Guard test:** a test now fails when any rule or contract, the controller's own rules included, asks a chat to rotate, rebuild, hand off or start a successor because it compacted.
