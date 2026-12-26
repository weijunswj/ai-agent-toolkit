### Fixed

- **Fewer landing notices are sent back:** how to undo a landing, the numbers of its pull requests, commits and Toolkit versions, and "no longer" or "instead" in what it changed no longer make a notice behind the **Needs you:** list look like something you must do. Everything else in it is judged as before, so an order, a need, a code or a day is still named to the controller, and so is a wording the check does not know. One gap stays: "The bill is no longer paid by the shop." passes as a change.
- **A step shown again in fewer words is named:** when the controller words a kept step shorter, the next stop gives all of the old words once, even when the turn that shortened it could not stop.
- **Two chats no longer undo each other's steps:** a step that another chat closed or reworded while a turn end was running stays as that chat left it.
- **A very long line is read at once:** some lines of 60,000 characters held the turn-end check for more than 40 seconds.
- **A pull request's title stands in quotes** on the merge item, so it never reads like something you are asked to do.
- **A failed check always shows on the merge item**, also when a passed one has the same name.
