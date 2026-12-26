---
name: secure-ci-cd
description: Use when planning security-first CI/CD setup, GitHub Actions workflows, pipelines, pipeline hardening, required checks, security checks, deployment automation, build/test automation, automated validation, secret scanning, local secret scans of a repository, branch protection, release automation, installer prompt/status templates, safe rollout planning, or a CI check-up (is CI still up to date with the code).
---


# Secure CI/CD

Use this skill as a safety-gated router for this skill's Secure CI/CD installer procedure.

## Canonical Procedure

When this skill is invoked, read and follow [`templates/cicd/secure-cicd-prompt.md`](templates/cicd/secure-cicd-prompt.md) as the source-of-truth execution procedure.

The prompt template is not optional background material. It defines the required phases, safety gates, status tracking, secret-handling rules, and approval policy.

## Approval Gate Precedence

When this skill applies, its approval gates override any repo-local default that would otherwise merge, deploy, push to the default branch or force-push.

Commits, pushes to a non-default branch and opening or updating its pull request are reversible, so do them without asking. Before merging, deploying, pushing to the default branch, force-pushing, deleting, or changing real keys or secrets, pause, explain the risk, name the exact target and action, and ask for explicit user approval for that exact action; for a merge where a merge guard is known to run, its own question is that ask.

## Required Execution Shape

- Inspect the target repo before editing.
- Verify repo access/state before changes.
- Scan for risky files and secrets before setup.
- Stop if secrets or risky credentials are found.
- Report risky file paths/status only; never print secret values.
- Prefer CI first; keep deployment disabled unless explicitly approved.
- Every live deploy goes to a test app first and needs owner UAT there at the same revision: follow [release UAT](../external-operation-preflight/references/release-uat.md), which also says how the owner gets the test app's link.
- Run security checks before lint, tests, build, package, or deploy.
- Use GitHub Secrets for private values.
- Never ask the user to paste secret values into chat.
- Create or update `docs/ci-cd/CURRENT_CICD_STATUS.md`.
- Define a metadata-only deployment and AI-module observability baseline before deployment, provider integrations, notification tests, or background AI features are enabled.
- Commit, push a non-default branch and open or update its PR without asking; ask a clear approval question before a merge (where a merge guard is known to run, its question is that ask), deployment, default-branch or force push, delete, or real-key change.

## Manual Secret Handling

- Give beginner-friendly GitHub Secret setup instructions using secret names only.
- Never request or display secret values in chat.
- Tell the user where to paste values directly in GitHub or the external platform.

## Source Module

- Canonical skill surface: [skills/secure-ci-cd/](./)
- Related contracts and policy: [repo/contracts/](../../repo/contracts/)

## Core Rules

- Run CI/CD commands only when they are part of the approved plan or a safe local validation step.
- Before installing packages, mutating deployment settings, or rotating credentials, pause, explain the risk, name the exact action and target, and ask for explicit current-turn approval. Never write secret values into repo files.
- Keep status tracking under `docs/ci-cd/` or another repo-documented docs folder, copy-ready and machine-readable when requested.
- Treat `.env*`, private keys, deployment tokens, and credential files as denied writes.
- Observability must stay privacy-safe: daily PASS/WARN/FAIL summaries, event allowlists, AI attempt ledger metadata, failure taxonomy, and output-shape diagnostics are allowed; raw prompts, uploads, model responses, customer content, secrets, auth headers, cookies, private connector data, provider calls, notification tests, production mutations, and auto-remediation require explicit approval or are forbidden as applicable.
- Keep [`templates/cicd/secure-cicd-prompt.md`](templates/cicd/secure-cicd-prompt.md) loaded as the full guide; this SKILL.md is only the trigger surface, mandatory router, and high-priority safety summary.

## Related Routing

- For mixed Secure CI/CD and n8n workflow requests, keep this skill focused on CI/CD safety and validation, then use `n8n-safety-router` for the n8n-specific procedure.

## Personal-Data Guard

- [`scripts/personal-data-guard.cjs`](scripts/personal-data-guard.cjs) is a zero-dependency scanner for email addresses, phone numbers and WhatsApp number links in file content (including Word, Excel, PowerPoint and PDF text), file names, commit and tag messages, branch names and pull request text. Pull request text is also checked for real home-folder paths and, unless the config sets `scope.pull_request_attribution` to `false`, AI attribution (session and project-thread links from AI chat apps, "Generated with" footers, the Projects attribution marker). It prints the place, class and rule only, never the value, and any error that stops a complete scan fails. With the settings a new install writes (`pass_unread`), images and fonts whose name and bytes agree pass unread and each is named for the reviewer to open; any other file it cannot read fails until its path is listed with a reason. Commit author, committer and tagger addresses are never scanned, with no setting for it, and neither are the address on an author line of a commit message (`Signed-off-by`, `Co-authored-by` and the like) and GitHub no-reply addresses. A co-author line naming an AI tool (the script's `PDG-AI-CO-AUTHOR` rule lists them) fails whatever its address: the no-reply exemption applies only after that rule. Its `sweep` mode is one report-only look at what is already there (every tracked file, commit message, pull request title and body, and issue, pull request and review comment, read with `gh`): it changes and posts nothing, and findings do not fail it.
- [`scripts/install-personal-data-guard.cjs`](scripts/install-personal-data-guard.cjs) installs it into a repository on the owner's opt-in: a copy under `.github/scripts/`, the config `.github/personal-data-guard.json`, git hooks in the folder git really uses, and with `--workflow` the CI job from [`templates/github-actions/personal-data-guard.yml`](templates/github-actions/personal-data-guard.yml) (pull requests and pushes to main), the scan of pushes to other branches and tags from [`templates/github-actions/personal-data-push.yml`](templates/github-actions/personal-data-push.yml) (its own job name, `personal-data-push`, which no rule requires) and the sweep, started by hand, from [`templates/github-actions/personal-data-sweep.yml`](templates/github-actions/personal-data-sweep.yml). `--check` reports drift. `--uninstall` removes this clone's guard hooks and puts back any hook they set aside; the committed files leave through a pull request. In the repository that ships these scripts, whose CI already runs the guard, it installs only the hooks: they run the guard source at `skills/secure-ci-cd/scripts/` (the hooks try `.github/scripts/` first and block when neither is there), and a rerun repairs an older hook. A leftover copy of the guard or the plain-text check under `.github/scripts/` there would run in place of the source, so the installer warns about it and `--check` reports it as drift. A repository counts as that repository only when it has both the guard source and the conformance script named in the repository notes.
- Hooks can be skipped with `--no-verify`; the CI job is the backstop. Follow the repository's privacy-safe checks playbook, if it has one, for fixtures, allow markers and the pushed-by-mistake steps.
- A repository that opts in to shared rules gets the workflows, script and config by default, without hooks; the repository notes name the list.

## Plain-Text Check

- [`scripts/plain-text-check.cjs`](scripts/plain-text-check.cjs) is a zero-dependency check that user-facing docs say what they mean: no GitHub issue, pull request, discussion, commit or compare links, no hash-number references or "PR" and "issue" number labels, and none of the repository's own shorthand codes listed as banned terms in `.github/plain-text.json` (each with a reason and the plain wording to use). Items already there sit in a baseline that only shrinks: a full run fails on an allowance for text that is gone until `--prune-baseline` lowers it. It points; it never rewrites text. `--files` checks only named files, `--explain` lists the rules, and `--migrate-baseline` replaces stored matched text with fingerprints while keeping allowances unchanged, even while the check is switched off. Migration does not clean git history: revoke any real token that was stored there.
- [`scripts/install-plain-text-check.cjs`](scripts/install-plain-text-check.cjs) installs it: a copy under `.github/scripts/`, the settings and starting baseline when missing (never overwritten; findings in file names holding `:`, `\` or control characters cannot be stored, so they are left out and stay findings), and with `--workflow` the CI job from [`templates/github-actions/plain-text.yml`](templates/github-actions/plain-text.yml) (pull requests and pushes to main). `--check` reports drift, including settings or a baseline it cannot read; both it and the install print a `NOTE:` line for an existing baseline in the old format. Repositories that opt in to shared rules get it with those materials; others get it on a yes.
- Before writing user-facing text in a repository that has `.github/plain-text.json`, read its banned terms and write the plain wording first, so the check rarely fires.
- Where the personal-data guard's hooks are installed too, its pre-push hook also runs the plain-text check (the copy under `.github/scripts/`, or, in the repository that ships these scripts, the source under `skills/secure-ci-cd/scripts/`) on the files the current branch changes, when the push sends the current commit and the working folder has no uncommitted changes (otherwise it says it skipped); a check that cannot run lets the push go on with a note.

## Check Before A Push

- Where a shell hook that checks pushes is installed, it refuses a `git push` or `gh pr create` when a commit being sent adds a credential (the formats in [`scripts/secret-patterns.cjs`](scripts/secret-patterns.cjs)). It names the file, line, commit and rule, never the matched text. Plain-text findings are left to the CI plain-text check. Take a credential out of the commits being sent and treat it as exposed if it was real; mark a reviewed false positive with `secret-scan: allow <reason>` on that line. If the check cannot run, the push goes ahead with a note, and the agent runs `scripts/local-security-scan.cjs` on that repository before it ends the turn.

## Local Security Scan

- [`scripts/local-security-scan.cjs`](scripts/local-security-scan.cjs) checks one repository on the owner's computer for committed credentials, read-only: every tracked or unignored file and every line ever added on any branch or tag (merges read against their first parent, every file read as text). Use it when the owner asks for a security check or a secret scan of a repository, or before a release. It needs only Node and git (taken from the first absolute PATH folder whose real path is outside the scanned repository), installs nothing and sends nothing off the computer. Vulnerable dependencies are left to Dependabot.
- The formats live in [`scripts/secret-patterns.cjs`](scripts/secret-patterns.cjs), one list for every secret check to reuse: each is a provider's published token shape (fixed prefix, exact length, fixed characters), with no entropy guessing, so hashes, IDs and prose never match. Obvious placeholders are skipped, and a reviewed exception is a same-line `secret-scan: allow <reason>` marker (the reason needs at least three letters or digits, and it covers only matches before it on that line). Its interface (`PATTERNS`, `scanText`, `scanLines`, `isPlaceholder`, `ALLOW_MARKER`) is stable. Tests build key-shaped samples at run time from pieces, never as literals in a file.
- The report (`--out <dir>`: JSON and Markdown) gives the scanned commit, whether the tree was dirty, what could not be scanned, and findings classed release blocker or likely false positive (a test, fixture, example or docs path) by place only: file, line, column, short commit and format. It never holds any part of a match, an author or a commit message, and `--out` may not be inside the scanned repository.
- After fixing, run it again with `--recheck <previous report>` to see which findings are fixed, still open or new. A credential found in history stays in every report while history holds it: rotate it at the provider straight away; removing it from history is the owner's call.
- Exit codes: 0 clean, 1 release blocker, 2 could not scan, 3 incomplete (a shallow clone's history, or a file over 5 MB or unreadable). The flags, exit codes and report schema are stable for other checks to call.

## Dependency Auto-Merge

- [`templates/github-actions/dependency-auto-merge.yml`](templates/github-actions/dependency-auto-merge.yml) turns on GitHub auto-merge, merge commit only, for Dependabot patch and minor updates, so GitHub merges only after every required check passes. It uses only the built-in token, never checks out the pull request's code, reads the policy from a settings file on the default branch (named in the repository notes; `dependency_updates.auto_merge: patch-minor` is the owner's standing permission) and refuses when no ruleset requires a check. A refusal (policy off, an unreadable settings file, no required check) leaves the same one comment naming why, so a pull request never waits silently. Majors, minor updates from 0.x, maintainer changes and, unless the settings file says `github_actions: auto-merge`, GitHub Actions updates get one comment for the owner, and so does any update of a package named in the settings file's `dependency_updates.hold` list, or one that changes a file on its always-ask list (`task_prs.ask_owner`), whatever the policy. Where that list or the update's files cannot be read, it is held too. It acts only on pull requests to the default branch whose every commit is Dependabot's, and pins auto-merge to the head it checked. A push or re-run by anyone but Dependabot, or a base branch change, turns auto-merge off again, and the job fails if that cannot be confirmed.
- Where the repository has the rules commands named in the repository notes, the check reports it with the other dependency and security settings, and a repository that opts in to shared rules gets it by default (it does nothing until the settings file allows auto-merge). Elsewhere, install it only on the owner's explicit approval, after required checks exist.

## Delivery Speed

- Aim for the shortest wait from push to a trusted green check, never by skipping a security gate or a test. Follow [`templates/cicd/ci-speed.md`](templates/cicd/ci-speed.md): measure queue and run time first, then fix the cheapest cause (edits that rerun the full suite, concurrency that keeps stale runs or cancels useful ones, more jobs than the account's concurrent job cap, required checks hidden by path filters), and add caching or shard changes only when the numbers show a gain. Prefer free fixes; a paid plan raising the cap is the owner's call.

## CI Check-Up

- [`scripts/ci-checkup.cjs`](scripts/ci-checkup.cjs) is a read-only, zero-dependency check that compares what a repository contains (packages, test files, scripts, Dockerfiles) with what its CI runs, plus job times, workflow hygiene and the CI status document. It lists `GAP` and `CHECK` items; the agent judges each and fixes the real ones. It never edits anything or fails a build. Its `speed.shards` and `speed.shards-lopsided` findings are the cue to arrange or rebalance shards in the repository's own CI (fast-tests-and-sharding playbook).
- Follow [`templates/cicd/ci-checkup.md`](templates/cicd/ci-checkup.md): run it at each release plan in a repository that opts in to shared rules, while planning a change that touches CI or adds a package, language or test folder (with `--base`), in final readiness audits, and on request.

## AI-Facing Surfaces

- Reference: [references/secure-ci-cd.md](references/secure-ci-cd.md)
- Repository notes (the rules commands, the auto-merge settings file, the shell hook setup for agent apps and the conformance script): [references/repository-notes.md](references/repository-notes.md)
- Templates: [templates/cicd/](templates/cicd/)
- Scripts: [scripts/](scripts/)
