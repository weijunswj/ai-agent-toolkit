### Added

- The programme reconciler reads frozen task pages: a closed task whose page ends with the frozen mark is never written, read past the lists or reported on, and the state records the mark once. When the task is reopened, its page is saved first and laid out again from its hand-written text, every word kept. Pages are frozen at close in the next release; this one makes every reader ready for them first.
- A frozen mark counts only when it names its task and matches the page text above it, so a mark copied from another page, or edited, does not stop the sweep checking a closed task.
