### Changed

- **A gate start the app's safety check denied now waits like any refused start:** your next message tries it once more, with its same brief, and the safety check judges that try afresh. Nothing asks you for a yes first any more: a Needs you item that asks for one is sent back to the controller, and the review or build that start was for is not asked for again while it waits. A side-session event or another session's message never retries it, and one denied again waits for your next message after that.
- **A start you said No to stays held:** nothing starts it or asks for it until you bring it up.
- **A start that goes through for the same gate, task and pull request clears a waiting refusal under any title,** so the same review is not started twice.
- **The controller reads its own evidence:** `CONTROLLER.md` says the controller reads verdicts, builder reports, findings and record state itself, trimmed with grep, jq or head, and never acts on a helper's summary of them.
