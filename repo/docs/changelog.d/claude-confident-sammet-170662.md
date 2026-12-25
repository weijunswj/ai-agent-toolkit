### Fixed

- **A landing notice is no longer sent back:** a line that says what landed, what it changes and how to undo it passes behind the **Needs you:** list, also with "no longer" or "instead" in it. An order, a code or a day in it is still named to the controller.
- **A step shown again in fewer words is named:** when the controller words a kept step shorter, the next stop gives all of the old words once, even when the turn that shortened it could not stop.
- **Two chats no longer undo each other's steps:** a step that another chat closed or reworded while a turn end was running stays as that chat left it.
- **A very long line is read at once:** some lines of 60,000 characters held the turn-end check for more than 40 seconds.
- **A pull request's title stands in quotes** on the merge item, so it never reads like something you are asked to do.
- **A failed check always shows on the merge item**, also when a passed one has the same name.
