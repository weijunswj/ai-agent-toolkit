### Fixed

- **A setup step that fails after the questions says so:** when `setup toolkit` or `refresh toolkit` runs through Toolkit's own folder and a step fails once the questions are done, setup now says that it may already have made changes, names the last step it started and shows the reason the step gave. It used to say that setup failed before its questions and that nothing was written. Keys, passwords and the home folder are left out of the reason, and a command in it still runs as shown.
- **Setup asks for answers only when it waits for one:** a helper setting that could not be applied, or a refresh that showed no questions, is no longer reported as missing answers. An answer that setup cannot take is asked for again, with what was wrong with it.
- **Git's own reason is shown** when setup cannot switch, update or clone Toolkit's folder, such as a lock file that another program left.
- **Setup is not stopped half-way by its own output:** much output, a long input or a mention of the question markers after the questions no longer stops a run or makes a good one look failed.
- **Warnings of a run that ends well are shown.** Other text on setup's error output is counted, not shown, as it can hold private details.
