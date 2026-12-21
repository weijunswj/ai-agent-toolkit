### Fixed

- A review start that the app's safety check denied, or that you said no to, stays refused until you say yes: when its builder returns, and at your next message, the controller is told to ask you instead of to start it.
- A start that the safety check could not judge waits for your next message instead of being listed nowhere.
- With a first review and its next round both parked, the one whose turn it is starts.
- A builder that hands over in plain words counts as returned, though an old background job of its is still open.
- The effort a review chat really runs at decides whether it is named as too low.
- A go-ahead that mentions another pull request no longer gives the parked review to that one, and another pull request's verdict no longer decides a builder's next round.
- A finished review still counts after its chat is archived, each of a builder's pull requests is judged by its own last review, and an old verdict edited later no longer decides a new round.
- The words "failed checks" or "the raise failed" in a review's closing text are no longer read as its verdict.
- The line that names the starts waiting for your message shows on a busy computer too. Once a start was tried in a turn whose end was not saved, it names none of what the last saved end listed.
- A denied start that names no task and no number no longer holds the reviews of every task at work: with two tasks at work it holds neither.
- After the app refused a start in a turn, that turn's end names every further start as waiting for your next message.
- Your own steps that speak of a start, such as a standing OK, a lane cap or an owner test, stay on your list. A plain ask to say "start" is still sent back, also when it only adds that a cap has room, a promise of the controller's own or that auto mode only lets it start on your words.
- A source-watch notice is told to be reviewed, never to be merged, and stays quiet while an open task row names it. Only a body that opens with the notice line is one.
