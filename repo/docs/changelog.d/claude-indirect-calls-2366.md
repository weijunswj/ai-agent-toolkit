### Fixed

- **Calls that reach a shell indirectly are read or held:** the merge hold's launch rule and the closing check now read every text that a shell in the same command may be given. A harmless text that is only printed or saved beside such a shell can be refused too; the refusal says to save it to a file or to give it a command of its own.
- **Long commands refuse in plain words:** a command that holds more text than can be read in one go is refused as out of time, with the way on, and is never read as harmless.
- **A merge names one repository:** a merge command that names its repository twice, or in a way Toolkit cannot read for sure, is refused and says how to name it once.
