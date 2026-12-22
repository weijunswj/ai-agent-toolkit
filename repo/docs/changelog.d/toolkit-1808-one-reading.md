### Fixed

- **Owner questions are read in one place:** the turn-end check and the prompt hook now use one reading of what a reply asks, so a bare "A" from the owner is held whenever another open question could take it. Choices in a line with the question mark after them or on the next line, a line that recaps an earlier choice and asks again, and lettered choices with no question mark no longer send the letter to the wrong question.
- **Unkept questions are told, plain steps are not:** a lettered question with its question mark after the choices is now said to be not kept, and steps such as "open tab A. Then open tab B." are no longer sent back. A question whose number stands inside the bold (`**1. Which one?**`) is kept like any other.
- **Changed choices are noticed:** when a listed question is shown again with really different choices, the agent is told once to close it and ask again, and the owner's letter is held until then.
- **The Needs you list names its own questions:** a question named only elsewhere in the reply counts as left out, and a pick mark inside a choice no longer makes a question look incomplete at every turn end.
