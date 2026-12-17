Title: An answer to a Toolkit question is never lost in silence

### Fixed

- **Replies sent with the app's own note in front count:** the Claude desktop app puts its reminder notes in front of many messages, over Remote Control too. An answer to Toolkit's questions, a typed Toolkit command or a merge approval behind one was dropped without a word. Toolkit now reads the typed words, whether the message starts a turn or is sent while Claude works.
- **Only the owner's own message counts:** an idle notice, a side session's brief or a message from another session could use up the one ticket meant for the owner's answer, or approve a merge. Toolkit now checks the app's own record of who sent the message when the answer is recorded or the merge runs; one the owner did not send records nothing, and the question waits on for them.
- **A reply that cannot count says why, and the question comes back by itself:** when the chat was reopened, the question is over 30 minutes old, its saved note is damaged, the reply holds text that looks like a tag, an earlier message used the one ticket, or the prompt check failed, the agent tells the owner in one line, once, and shows the question again. The owner retypes no command, and a typed Toolkit command still works whatever became of an earlier question.
