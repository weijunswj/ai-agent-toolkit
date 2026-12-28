### Fixed

- **Saving a programme record takes far less time.** Each save asked GitHub 9 to 33 things one after another, and started the `gh` program for each. One start now answers many reads, and a read a command made twice is made once. A read the joined answer does not give is asked alone. Everything still goes through `gh`, writes keep their order, and a save, a page or a handover file is still said done only after it read back.
- **Starting a gate reads the whole board once** for the lane cap, the queue and the open pull request cap, not three times.
- **Closing a gate chat reads the other tasks with a failed turn record in one call,** and each task once.
