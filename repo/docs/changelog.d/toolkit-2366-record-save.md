### Fixed

- **Saving a programme record takes seconds, not minutes.** Each save started the `gh` program 20 to 33 times, one after another, and on a busy computer one start alone can take several seconds. A command now asks `gh` once for the sign-in it uses, keeps it in memory only and calls GitHub itself, with the calls that do not wait for each other side by side. A call it cannot make that way still goes through `gh`. A write that may have reached GitHub is never sent twice, and a save, a page or a handover file is still said done only after it read back.
- **Starting a gate reads the whole board once** for the lane cap, the queue and the open pull request cap, not three times.
