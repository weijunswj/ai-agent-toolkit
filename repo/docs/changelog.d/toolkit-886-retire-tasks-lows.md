### Fixed

- **A secret pasted in as a key is no longer printed:** when the programme file, a state document, a rows list, a patch or a holder order has a key Toolkit does not know, the problem names a secret-shaped key only as "a secret-shaped key". Setup's not-ready line and the `Problem:` line of `toolkit governance status` repeat these problems, so they no longer show the key either.
- **The turn-on line names the right parent issue:** a turn-on from a version 1 programme file now says "parent issue #<n>" from the converted file instead of "parent issue #undefined".
- **Old task folder wording:** the old Task Scheduler folder was named after the repository in capitals unless the binding or the old task command named another; the Toolkit repository's binding named `\TOOLKIT\`, and every old Toolkit task's description holds `[toolkit-task v1`. The Bridge doc and the setup skill now say so, instead of giving `\TOOLKIT\` as the capitals rule's example.
