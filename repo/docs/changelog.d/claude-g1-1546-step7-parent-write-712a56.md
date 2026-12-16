Title: Governance setup step 7 writes the parent when CI tasks were filed

### Fixed

- **Governance setup finishes when it filed CI tasks:** step 7's task list left out each task's parent, so the programme refused the parent's first record and setup stopped in every repository where step 5 had filed a task. The list now comes from the programme's own entry shape and holds each task once. A repository that stopped there finishes the next time someone says `toolkit governance`.
- **Step 7 says why it stopped:** the Stopped line names the failing check or cause in plain words. It says to try again only for what can pass by itself, and it never shows the evidence store's name or a folder.
- **A page an earlier governance period drew is not taken for the new drawing:** setup notes what the parent page shows before it starts its own first sweep, and finishes when that sweep changes the page or ends well with the page up to date. Turning governance off and on again with nothing changed on the tasks finishes too.
