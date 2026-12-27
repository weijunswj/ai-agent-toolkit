# Git Completion

Use this for requested repo edits that should be committed, pushed, opened as a PR, or checked in CI.

## Procedure

- Work on a non-main branch for task/product source changes.
- Run the smallest relevant local validation before committing.
- Do not push task/product source to `main`.
- Evidence custody follows the evidence-store line of the Toolkit-governed rules: the user-selected private store, separate from the task repository, is agent-managed once its identity and privacy are verified, with the secret scan, read-back, the sole-copy rule and all safety, privacy and native denial limits. A repository name or prefix alone grants no authority.
- Keep commits scoped to the requested change.
- Push and open or update the PR unless the user asked for local-only or no-push work.
- Check PR CI/status when accessible.
- Never claim tests, validation, or CI passed unless actually checked.
- If checks are pending, failed, or inaccessible, report the exact state and next useful command.

Keep the PR body aligned with the full branch diff when you can update it directly.

## Evidence Before Done

Before saying work is done, fixed, passing or ready. Adapted from Truthstone Practices ([third-party notes](LICENSE-THIRD-PARTY-NOTES.md)).

- **List what was asked:** every checkable item in the request and brief, including what must not change (files to leave alone, tests not to edit, no push). Taste goals such as "cleaner" stay judgement calls you report as such.
- **Proof after the last edit:** a run made before a later edit proves nothing, so run it again. Output that timed out, was cut off or went unread proves nothing either.
- **Proof that fits the change:** a fix gets a test that fails without it; a refactor keeps the old tests unchanged and green; a rename or removal gets a whole-repository search for the old name; a speed claim gets a before and after measurement; a "leave X alone" item gets `git status` or `git diff --stat` showing X untouched.
- **One status per item:** **verified** (quote the command and its result line, or `path:line`), **failed**, or **not verified** (what blocked the check and the command that would run it). Not verified is never reported as passed. The work is done only when every item is verified or the owner waived it.
- **Name what ran:** "ran `x.test.cjs`: 12 passed; full suite not run", never "all tests pass" unless every test ran. A failure blamed on the base needs the base run that shows it.

## Read Your Own Diff

Part of the builder's self-check before review, on what will ship rather than what you remember writing: `git status --porcelain`, the diff against the base and every new file. Adapted from Truthstone Practices ([third-party notes](LICENSE-THIRD-PARTY-NOTES.md)). Record `path:line` for each finding:

- **Old names left behind:** after a rename, move or removal, search code, tests, docs, config and scripts for the old name, string forms included (dynamic imports, route and field names, CLI help text).
- **Weakened tests:** a deleted test, a new skip, a looser assertion, an expected value edited to fit the new output, a longer timeout or fewer test inputs, unless the request asked for it.
- **Swallowed errors:** a new catch that hides a failure, a wider catch-all or removed validation.
- **Say what you checked:** "checked 6 files: no old references to `x`, no test changes". A bare "looks fine" is not a review.

Write the body with `gh pr create --title "<title>" --body-file "<absolute path>"` or `gh pr edit <number> --body-file "<absolute path>"`, the file written in an earlier call: text from a variable, a pipe or a file the same call writes is refused. Before either, run `node <Toolkit>/repo/scripts/toolkit-pr-body.cjs --body-file <draft> --title "<title>" --out <clean file>` from the repository's folder and write only a body it passed (exit 0). It removes AI footers, session links and attribution lines and checks the personal-data guard (a default config where the repository has none), the UAT line and, in a governed repository, the 3,000-character page budget, so a body it passed meets CI's body checks. A G1 session runs `toolkit-gate-post.cjs body` with the same options instead (plus `--pr <number>` for an edit): it puts in the session's one route stamp, then runs that same check. The check also notes, without failing, a Toolkit branch with no changelog fragment. In a cloud session write the body with the GitHub connector, never cloud `gh`, and read it back.

## UAT Line

Every pull request body carries exactly one line that says whether the owner has to test the change. It starts at the beginning of a line, with no bullet, bold or quote:

```text
UAT: NOT_REQUIRED (why the owner has nothing to try)
UAT: OWNER_TEST_NEEDED (the one thing the owner tries, in plain words)
UAT: PASSED (the owner's OK: a link or a date)
```

- **Who writes it:** the plan proposes the verdict, the builder writes the line when the pull request opens, and the reviewer confirms it against the change. A wrong verdict is a blocking review finding.
- **Owner tests:** use `OWNER_TEST_NEEDED` only for a step the owner runs on the finished product. It does not hold the merge: the pull request merges on its review and green CI, and the owner tests the installed build afterwards. At that merge the controller records UAT `PENDING` on every task the pull request links with `Refs` (in Toolkit, `programme.cjs update --issue <n> --patch <file>`, a controller-only write), so a later pull request's closing word for that task is refused until the owner passes it. A failed test gets a fix-forward or revert pull request. Only the owner's own answer passes it: the controller then posts, on every task the pull request links, a comment whose first line is `OWNER-UAT-RESULT: PR #<n> PASSED` (a record ID may go first) and whose second line is `---`, with the owner's OK below, and records UAT `PASSED` in that task's programme status. The merged pull request's body is never edited. A builder never writes `PASSED` or that record.
- **Agent UAT first:** with `OWNER_TEST_NEEDED`, add one line `Agent UAT: PASSED (<evidence>)` once every step a tool reaches passed; `toolkit-pr-body.cjs` refuses the body without it, and the merge train's `find` does not board the pull request until it has one.
- **Delivered means installed:** before asking the owner to test a merged fix, name the first Toolkit version that holds it and check the owner's copies with `node <Toolkit>/repo/scripts/toolkit-release-identity.cjs --commit <merge SHA>` on that computer (exit 0 only when every Toolkit copy found there holds it; unreadable copies count as unknown, never delivered). A UAT result names the version tested.
- **No closing words while UAT is owed:** a closing word (`Closes`, `Fixes` or `Resolves` in any form) closes its issue when the pull request merges. While the line is `OWNER_TEST_NEEDED` or invalid, link every issue with `Refs`. Toolkit's issue closure check refuses the write and fails CI when the title, body or a commit message uses a closing word. After the owner's OK, the controller posts that `OWNER-UAT-RESULT` record on the issue and then closes it: the check reads the newest record for the merged pull request on the issue being closed, from an account with write access and posted after the merge. An edited record never counts; to change one, post a new record. Post it through a route that adds no footer: a record whose footer is stripped afterwards has been edited, so it never counts. The same refusal applies to any pull request whose closing word names an open issue whose programme status records an owed UAT, and to closing the issue itself (`gh issue close`) while either holds. GitHub reads closing words inside quotes and quoted error text too, so write `Refs` there as well.
- **No closing words while rows are left:** the same check refuses a closing word for an open issue whose page keeps an unticked DONE WHEN row (for a task with rows set, a row its table shows not done, moved or dropped) that the pull request's own `Rows:` line does not settle whole. Link it with `Refs` until the last row's pull request, which names those rows in its `Rows:` line. A task closed as completed with rows left is reopened by the programme refresh, with one comment naming them, where the programme file's `min_toolkit` reads that; a row a merged pull request's `Rows:` line settled whole is not left, so the last row's `Closes` holds. A merge train carries its members' `Rows:` lines, one `Rows #<task>:` line per task, so the check reads the train as it reads each member.
- **Rows ticked when due:** in a governed repository, a pull request names, for each task it links with `Closes` or `Refs` (the programme parent aside), the DONE WHEN rows it settles in one line at the top level of the body: `Rows: 5, 6 (part)` when it names one task, `Rows #<task>: ...` per task when it names several, `Rows: none` when it settles none, and `5 (undo)` to take a row back. `toolkit-pr-body.cjs` refuses a body without it. A merged pull request with no line raises `ROWS_UNTICKED` on the sweep pass that sees the merge, until a record comment on the task that names the pull request (`PR #n`) and says `Rows #<task>: ...` settles it; so does one whose line settles a row whole that the task page still shows unticked, until the row is ticked. An id is the fixed number the page shows before the row (`**12.**`): a row keeps it for good and no other row ever gets it. A row with none there yet, added by hand, is named by no line until the next `row-write` numbers it. On a page where no row has a number, an id is the row's place when the pull request merged: once a row is added above it, the same kind of record, naming the rows as the page numbers them now, stands in for the line. A G2 verdict comment says which rows it agrees are delivered on its third line, `Rows: ...`, or in one `Rows #<task>: ...` line per task for a pull request that names several.
- **No line is not a verdict.** A missing or invalid line is never read as `NOT_REQUIRED`, and neither is a risk tier, a label or a green check. It goes back to whoever owns the pull request to add or correct, and it is never turned into a question for the owner.
- **The check:** before a merge, save the body as GitHub has it now and run `node <Toolkit>/repo/scripts/toolkit-auto-merge-eligible.cjs --base <base SHA or origin/<default branch>> --head <head SHA> --body-file <file>` from the repository's folder (`<Toolkit>` is the installed Toolkit copy; `-` reads the body from standard input). Exit 0 needs `NOT_REQUIRED`, `PASSED` or `OWNER_TEST_NEEDED`; for an owner test it also says the test comes after the merge and the issues stay open on `Refs`. A missing or invalid line exits 1 and names the reason: `Missing UAT verdict` or `UAT verdict invalid`. Exit 2 means the body or the commits could not be read, so there is no answer yet: do what it names, such as the exact fetch, and run the check again, never straight to the merge.
- **Saving the body on Windows:** pipe it straight in, `gh pr view <number> --json body --jq .body | node <Toolkit>/repo/scripts/toolkit-auto-merge-eligible.cjs --base <base SHA> --head <head SHA> --body-file -`, or save it as UTF-8. Windows PowerShell 5.1 saves `> file` as UTF-16 with a byte order mark; the check reads that too. A file in any other encoding exits 2 and is saved again; it is never treated as a missing line.
- **A yes counts only when it names the verdict:** the answer reads `Auto-merge: yes` and names the UAT verdict it read. A copy of the check from before this rule ignores `--body-file` and says yes on the merge scope alone; that answer proves nothing, so update the Toolkit copy and run it again.
- **Rebumps:** a version-only rebump never edits the body, so the line stays. A source change after the verdict gets the usual delta review, which confirms the line again.
- **What is not read:** lines inside code fences, quotes and HTML comments that start a line. Toolkit's generated status line (`- UAT: <state>; review: <state>`) inside a generated block is set aside too; only the hand-written line counts for the check.
- **What makes the line invalid:** anything else that looks like a UAT line counts as one, so a second one makes the verdict invalid. That covers a line dressed as a bullet, a numbered item, a heading, bold or italic, a line with invisible characters, unusual spaces or look-alike letters, and a line beside an HTML comment that starts in the middle of a line. Retype the line with plain characters on a line of its own.
- The line is evidence for the check. It grants no merge authority.
