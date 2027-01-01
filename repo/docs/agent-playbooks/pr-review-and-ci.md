# PR Review And CI Playbook

Use this for PR review, CI status, merge readiness, diff analysis, test failure verification, PR feedback, check runs, workflow logs, or release readiness.

## Review Standard

Do not review from metadata alone. Inspect the relevant diff, files, tests, and CI/check status when available.

Lead review responses with findings ordered by severity. If no issues are found, say so and mention residual risk or test gaps.

Follow the global Accuracy first and Tests first principles: check each claim, status and done verdict against its source, not a summary, and run each new or changed test against the old code. Flag a test that passes there unless it guards a real contract, or that relies on data shaped to the assertion, a test-only branch or a stubbed unit under test, duplicates another test or is a tautology.

## Managed PR Continuity

When a managed programme opens a prerequisite, replacement, superseding, or successor PR for an existing child, update the controlling child in the same transition window. The child must durably identify the new PR and its relationship to the previous PR or blocked work. A predecessor-PR comment may provide extra history, but it is never sufficient as the only cross-PR reference.

Keep PR presentation state separate from programme authority. `draft: false` does not by itself mean accepted, Ready-for-merge, complete, or Web-final. Preserve the programme's explicit role, `completes_child` value, gate/finality state, exact candidate identity, and merge authority independently of GitHub's Draft/Ready UI state.

If the available GitHub client or connector cannot reliably perform or verify Draft -> Ready, do not make that transition a required future control point. Unless a repository contract explicitly requires a Draft PR and a working transition capability is available, create the PR as non-draft from the outset and continue to enforce readiness/finality through the programme authority records and exact-head checks. Never weaken review, CI, Web finality, or merge authorization merely because the PR is non-draft.

## GitHub CLI

For already-authorised GitHub reads and writes, use only authenticated task-scoped escalated `gh` in a supported shell execution mode permitted by the actual host. Verify the intended authenticated account, repository and exact operation scope before execution. Before creating or updating PRs, verify the active account with:

```bash
gh auth status
gh api user --jq .login
```

If the active account is not the intended user, stop and report it. If that route is unavailable or not permitted, hold the affected operation. Authentication and escalation do not grant task authority or automatic approval; preserve current permissions, explicit denials and mandatory confirmations.

## CI Check-Up

When a change touches CI or adds a package, language or test folder, run the `secure-ci-cd` CI check-up (`skills/secure-ci-cd/scripts/ci-checkup.cjs --base <ref>`) and fix the real gaps it lists in the same PR.

## PR Body Pre-flight

The body goes to GitHub with `gh pr create --title "<title>" --body-file "<absolute path>"` or `gh pr edit <number> --body-file "<absolute path>"`, the file written in an earlier call. Text from a variable, a pipe, `--fill`, a path after a `cd` or a file the same call writes is refused, because the hook cannot read it first.

Before opening a pull request and before every body edit, the builder saves the body it means to write and runs:

```bash
node repo/scripts/toolkit-pr-body.cjs --body-file <draft body> --title "<PR title>" --out <clean body>
```

A G1 session runs `toolkit-gate-post.cjs body` with the same options instead (plus `--pr <number>` for an edit). It puts in the session's one route stamp, runs the check above and prints the `gh pr edit` line to run, or the `--body-file` part for `gh pr create`.

Under WHAT, a pull request that adds code has one bullet `- **Built on:** <the shared part>; <each new file, class or reminder kind>: <why that part could not hold it>`. One that adds more code lines than `repo/contracts/census-ratchets.json` allows (`growth.max_added_lines`, tests left out) also has `- **Over the size limit:** <the reason>`, and lands only once the verdict confirms it. The check asks for both, as CI does, and a PASS confirms both. A pull request that changes the limit itself (`growth` in that file) is still held to the old one and names the change in the second bullet. For a new pull request on another one's branch, run the check with `DIFF_BASE=$(git merge-base HEAD origin/<its branch>)`; for an open one it reads the branch itself. Nothing is asked in a repository whose contract sets no limit.

The check removes every line holding an AI footer, a claude.ai session or project-thread link or the Projects attribution marker (whatever added it: the agent, a platform instruction or the cloud route), then checks the cleaned body with the personal-data guard CI runs (with the repository's guard config, or a default with pull request text and AI attribution on where it has none), the UAT line rule and in a governed repository the 3,000-character pull request page budget the programme board checks, counting the PATH block the board adds for the tasks the body names. In the Toolkit repository it also prints a note, never a failure, when the branch adds no changelog fragment. Exit 0: write the cleaned file as the body. Exit 1: nothing was written, so fix the named lines by hand in the draft and run the same command again. Exit 2: the body or the guard could not be read. A body that fails CI's body checks costs a full CI run and often a review round, so never open or edit with a body that has not passed.

Then write the body by a route that adds no footer, and read it back (below). A computer's own `gh` adds none.

## Cloud Footer On GitHub Posts

In cloud sessions the GitHub route appends a "Generated by Claude Code" footer to posts after they leave the session. In a governed, guarded or evidence-store checkout, Claude Code's after-tool footer hook reads what GitHub sent back and says what to do; follow it.

| Post | Clean edit from the cloud |
|---|---|
| Issue or pull request comment | GitHub connector `update_issue_comment` |
| Pull request body | GitHub connector `update_pull_request` |
| Issue body | GitHub connector `issue_write` with method update |
| Review comment, review reply or review body | None: list it in the report; the cloud Programme Sweep cleans it |

Cloud `gh api` writes add the footer even on an edit, so they cannot clean anything. In a cloud session never write a pull request body with `gh pr create`, `gh pr edit` or `gh api`: open it with the GitHub connector's `create_pull_request` and at once write the pre-flight's clean file with `update_pull_request`, then read it back. The create still gets the footer (an edit does not), so the first run's personal-data job fails on it; the edit's run, which reuses that run's tests, clears it. The footer sweep script edits posts through a route that adds no footer: the governance GitHub App on a GitHub runner, or a computer's own `gh` sign-in. It reports posts ending with the footer and, with `--apply`, edits the signed-in account's posts to the same text minus the footer: it re-reads each post first and skips one changed since the scan, then reads the edit back and reports a mismatch as a failure:

```bash
node repo/scripts/toolkit-github-footer-sweep.cjs --repo <owner/name> --since <ISO time>
node repo/scripts/toolkit-github-footer-sweep.cjs --repo <owner/name> --since <ISO time> --apply
```

In a governed repository the hourly Programme Sweep workflow runs it first with `--apply` over the repository and its evidence store, limited to posts by the repository owner, so nobody needs to run it by hand; the run's summary gives the counts, and review bodies GitHub refuses to let the App edit are listed for a manual clean. Toolkit runs no footer sweep task on a computer. Without `--since` it scans the whole repository, which reads the reviews of every pull request. Exit codes: 0 no post with the footer, 3 posts with the footer found and none cleaned, 4 at least one cleaned and nothing failed, 1 a scan, edit or read-back failed, 2 bad arguments.

## Before Asking To Merge

Post a short summary of the merge's external effects (what changes on the user's machines, hooks, rules, setup defaults and other repositories) naming the pull request, before asking the owner to approve it. No hook checks the summary.

Finish every body edit before asking. Run `node <Toolkit>/repo/scripts/toolkit-auto-merge-eligible.cjs` at the head, from a clone of the repository, and fix the body lines it names (the UAT line first), then wait for the Validate run those edits start to go green. Where the owner taps a card in a governed repository, run `node <Toolkit>/repo/scripts/toolkit-merge-card-ready.cjs --repo <owner/name> --pr <n> --head <full SHA>` from a clone of that repository and ask only on exit 0; elsewhere it does not apply, so read `gh pr checks <n>` and ask once the checks pass. After the owner approves, change nothing on the pull request (body, title or branch) until it lands: each change starts a required check run, GitHub refuses the merge meanwhile, and the refused attempt uses up the approval. Before merging on a card tap, run the readiness check again with `--body-sha` set to the value it printed.

The merge hold waits for the owner's approval, in this order, only where it is known to run (safety-gates playbook, **Known to run**); anywhere else, ask the merge question yourself:

- **Task auto-merge:** with the switch On and an eligible pull request, the merge needs no approval, card or question; one short notice follows it (gate rules, task auto-merge). Run the check before telling the owner a card will open. A chat another session or a scheduled task started never merges this way; the card or a typed line still approves there. When it asks the owner follows one rule, the same for a pull request alone and in a train:
  - **With an always-ask list** (`task_prs.ask_owner` in the merged programme file: the owner's words, and the paths each covers), a reviewed pull request asks only when it touches an entry or an always-ask path of Toolkit's own (setup, hooks, CI and the like). Its tier does not matter, but a review must stand at the head that lands unless the change is LIGHT. The pull request that lands is asked about itself, and so is each one it carries: a branch another was merged into by hand needs its own review and theirs. A train needs none of its own for what its members' reviews cover, but a failed one asks, and so does a train that lands only part of a member. Version files Toolkit does not know, written by the repository's own bump command, count as the train's own work: call them `light` in `.github/toolkit-risk-tiers.json`.
  - **By a word:** a builder who sees that the change is about an entry its paths miss adds the line `Always ask: <the entry's words>` to the pull request body, and a reviewer gives `--always-ask "<the entry's words>"` to `toolkit-gate-post.cjs verdict`. `Always ask me:` and `Always ask the owner:` count too. A line only ever adds an ask, and one that names no entry asks too. Near misses ask as well: a line that holds "always ask" or "always please ask" and an entry's words (`Always ask - <the entry's words>`), also where those words run on into the next line; an entry under an "Always ask" heading, or right above a line that says only "always ask"; and "This touches an always-ask entry: <its words>". Naming "the always-ask list" in a sentence does not, nor does saying that the change touches that list or the code that reads it.
  - **By a teammate's failed review:** a FAIL from anybody who can write here asks, at any tier, for a pull request alone, a train or one of its members, also when your own review passed first. A later PASS from them or from your account answers it where it is of the head that lands, the commit that failed or a newer one; a FAIL of the head that lands needs a PASS of that head. Where merge trains are on, one of your own that somebody failed is not ready until that review is answered, with a list or without one: `find` leaves it out and names the review, and no other landing waits for a train with it. That holds only where git in this folder shows that none of its work lands with another open one (it stands beside them, or is built further on them). Where its work comes along, or its commits are not all here, it still counts as ready, so one train carries both and RISKY work among them asks the owner. Where GitHub does not say whether the one who failed it can write here, or which of two reviewed commits is newer, nobody can tell, so a landing beside it is refused: run it again, or have your own account pass that commit after the failed review, which answers it. A `min_toolkit` raise needs no review, but a failed one holds it.
  - **Built on another open pull request:** what the lower one's description and reviews say counts for the upper one too, since its work lands with it: also where the lower one was rebased or moved on since, and where a member of a train was built on it. One whose newest commit is not in this folder asks too, and the ask names the fetch that settles it. A rewritten lower one is recognised by its changes, file by file and commit by commit. One whose change is no longer the same (joined with another change in the same file, or its file moved by the default branch since) may not be, so its reviewer says so on the upper one. The lower one needs no review of its own there.
  - **Two kinds, landed apart:** with a list, work that asks the owner and work that asks nobody never share a merge train, so work you did not list never waits for a card. `find` writes a plan and a manifest for each kind, `build` and `join` refuse a mix, and a train that asks may start behind one that asks nobody, never the other way round. A member that changes kind after boarding is parted from the others by the rebuild `find` prints.
  - **The landing turn:** when the owner says yes to a train that asks and the default branch has moved meanwhile, that yes gives the train one turn of at most 60 minutes. `land` prints the comment to post on the train pull request; while it stands, every other merge waits, the train catches up, its checks run again and the owner is asked once more at the new head. The turn ends when the train lands, when a required check of it fails or when its time is up. Each yes gives one turn, also after a member is ejected or the train is rebuilt, however often. The yes itself never counts for the new commit.
  - **With no list,** there is one kind of train, a merge train with a RISKY member asks, and a RISKY pull request alone does not.
  - **What cannot be read asks:** the list, a member, its tier or its review. The refusal says which and what to do; the owner then approves at that head, whatever the body says.
  - **Changing the list** is a pull request that always asks, judged by the list on the default branch: `node <Toolkit>/repo/scripts/toolkit-governance-ask-list.cjs propose --file <list.json>`, once the owner has confirmed each entry's words. It counts once it is merged. `propose` refuses while Dependabot auto-merge is on and the default branch's workflow for it is not the current one, which is the one that knows a list, and it names each open pull request GitHub already merges by itself: put those in the summary, since no list holds them.
- **Merge card (Claude Code on this computer):** running the merge is the ask. When the owner names a pull request (and SHA) to merge, post the effects summary, then run the merge naming the full head SHA; never ask your own yes/no first. If its checks are still running, wait for them in one background wait, then run the merge; ask only if a check fails or the merge is refused for a reason other than the card. A "Do not merge" line in the body gets one line in the summary; where the hold shows the card, its Not now covers it, so ask no question of your own. The hold refuses the merge and its refusal leads with one exact card, "Merge owner/name#N at <short SHA>?" with Merge and Not now; Merge's description says which pull request goes into its base branch at the full SHA, and that nothing else is approved. Show that card unchanged. The owner's tap on Merge approves that pull request at that commit, once; run the merge again in the exact shape Toolkit names (`gh pr merge <n> --merge --match-head-commit <sha>`, alone in the repository's folder). A new head needs a new card. Not now approves nothing and withdraws an unused approval for that pull request, so do not show the card again for that commit unless the owner asks. Once the hold has checked a merge in full (the owner's tap or typed line, or task auto-merge on an in-scope or proved change), and the command is exactly `gh pr merge N --merge --match-head-commit <full SHA>` with nothing before, after or around it, the hook tells Claude Code "allow" for that one command, so auto mode does not refuse it; any other shape is judged as before with no allow. The allow carries the hold's own accepted gaps with no prompt behind them: a `gh` the shell resolves to something else, and `GH_REPO` set outside the command (an env file or a shell profile).
- **Typed "merge N":** where there is no card (Codex) or the tap was not recorded: one line that is only the approval, such as `merge 618`, `yes, merge #N` or `merge owner/name#N at <sha>` (Bridge page, "What counts as an approval"); any other wording records nothing. In answer to a numbered **Needs you:** list the item's number may stand before it (`1. merge 618`), and it counts only where that item is that merge and the message is nothing but short answers by number (`2. done`, `3. A`). A launched, forked or shell-resumed chat, or a Codex reconnect, records neither: the hold says so, so do not ask the owner to type it there; point them at a new chat, a direct Projects message or the Merge button on GitHub.

The card counts only in a chat the owner started, a Claude Code chat the app reopened included (after a PC restart too), shown exactly as the hold gave it; a reopened chat whose start record was missing or unreadable records nothing, and the hold says so. A card with other wording, a filled-in answer, or words typed into Other records nothing; in that chat, unless task auto-merge is on there, the hold refuses an agent-written question that asks to merge a named pull request before the owner sees it: run the merge only if the owner asked for it, else ask without merge wording. When a tap is recorded, report it as the merge card path. Never tap it for the owner through a UI or computer use. This card records nothing in a cloud session; there, the hold names the Claude Projects merge card the thread posts itself (Bridge page, "Cloud sessions").

**While the owner is away (a controller's chat, Claude Code):** an open card holds the whole turn, so it goes up only in a turn the owner's own message opened, or within five minutes of a message or a card tap of theirs. In any other turn the hold's refusal gives no card and the card itself is refused: put the merge on the **Needs you:** list as the item the refusal prints, with every blank filled in and one item for each merge (`repo/scripts/toolkit-needs-you-merge-print.cjs` prints it for any pull request; a merge the owner asks for in their own turn keeps the short summary above), go on with other work and end the turn. One that cannot land yet (a required check not green, or another head on GitHub) gets the reasons and no item: put them right, and keep it off the list until then. Toolkit keeps the pull request (never an approval) and names it at the top of the owner's next turn; check it then, and run its merge at the newest green head to get the card. A merge line the owner types counts at any time. Where Toolkit cannot tell who opened the turn, or this computer runs out of time to look (it then says so), the card goes up.

## Plain-Text Findings

The push check refuses only a credential in what a push or new pull request sends. Plain-text findings leak nothing, so CI's plain-text check is the gate for them: read its result on the pull request and fix what it lists.

## CI Honesty

Do not claim CI passed unless checked. If checks are pending, failed, or inaccessible, say so and provide the exact command or user action needed.