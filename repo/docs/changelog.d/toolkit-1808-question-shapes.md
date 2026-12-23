### Fixed

- **One "reply" for both letters is a question:** "Reply A for 8080, or B for 9090" now counts as an ask, so your "A" to it no longer answers another open question. So do choices written "A - ...", "A = ...", "[A] ..." and "A (my pick): ...".
- **An ask after a recap or a plain-words line is seen:** what follows "you picked A.", an ELI5 line or a kept question's last choice is read as an ask of its own.
- **Your letter gets through more often:** an ELI5 line below a question, a status line that only says the open question still waits, and two people's initials no longer make a bare "A" unclear. Where such a line could ask something else, your letter is still held.
- **A changed choice is noticed:** a step added or left out ("Merge now", then "Merge now and deploy"), or one word turned into its opposite late in a long choice, holds the letter until the question is asked again.
- **A Needs you list numbered inside the bold is accepted:** "**1. Restart the app:** ..." is no longer sent back as an empty list, and a question left out of such a list is named.
