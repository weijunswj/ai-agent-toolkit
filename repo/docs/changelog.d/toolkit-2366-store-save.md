### Fixed

- **Saves to the evidence store land while many chats write to it:** a save gave up after four tries in about 14 seconds. It now keeps trying, with random waits, for up to 5 minutes. Each try is also much shorter: the merge no longer goes through the checkout, and files already scanned are not scanned again.
- **A save that runs out of time says so:** it gives the number of tries and why they failed, and says that the commit is kept and that the same command run again carries on. A refusal that trying again cannot fix, such as no permission or a rule on the store's branch, stops at once with its own reason.
- **Only what was checked is sent:** a commit made in the store checkout while a save ran could be pushed without the secret scan, and so could commits Git failed to list. A push now names the exact commit that was checked, and a list that cannot be read stops the save.
- **Two saves from one store checkout take turns:** at the same moment, one of them used to stop with a wrong reason. A save that was cut off half way goes on when it is run again, and one whose files are already in the store says so instead of failing.
