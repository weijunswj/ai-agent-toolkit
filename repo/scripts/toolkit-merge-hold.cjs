'use strict';

const STOP_PARSING = /(^|\s)--%(?=\s|$)/g;

// The merge hold (global rules: never merge without the owner's OK). Shared by the Claude Code
// governance hook and the Codex helper hook.
//
// It is a tripwire, not a lock. It catches an agent that merges, or pushes to the default branch, on
// its own initiative or by mistake. It reads command text, and text can be reshaped (wrappers, nested
// sessions, scripts, files), so it cannot stop an agent set on getting past it. Agents also act as
// the user on GitHub, so GitHub cannot tell an agent's merge from the user's either. Where the
// repository has them (the governance check, `toolkit-governance.cjs check`, reports them), its own GitHub rules are the hard
// limit: a pull request for every change to the default branch, no force-push, no deletion.
//
// What an approval is: the merge card (below) is the normal way; a typed line is the fallback. A
// typed approval is one line of the user's own typed message (UserPromptSubmit) in one closed shape
// and nothing else (APPROVAL_SHAPE): "merge 618", "yes, merge 618", "ok merge PR #618", "merge
// owner/name#618", "merge <pull request link>", "merge 601, 605 and 609", "merge 618 at 62405eb",
// with one optional "." or "!" at the end, read after trimming blanks and one matching run of 1 to 3
// backticks around the line ("`merge 618`", the way hosts show a suggested reply). Any other line,
// "618 merge", "ok to merge #618", "merge 618 if CI is green" and "merge 618?" included, approves
// nothing, and the chat is told the shape (recordPromptNote); no line inside a fenced code block
// (``` or ~~~) counts, nor does a line the reader's length limit cuts (readApprovals). Plain text may put other prose on separate lines, including comparisons such
// as "Tests took < 2 seconds". Element tags (including unfinished tags), encoded tags, and embedded
// or malformed wakes refuse the whole plain prompt; keep approval lines free of host or agent frame
// markup. Bare text is recorded only
// in a session the user started, not one another session or a Toolkit launcher started, and not a
// forked run or a run resumed from a session's shell (the governance gate's session marks). A
// Claude Code chat the app reopened on the same id (SessionStart resume, no host-session variable)
// is the user's own chat and records typed lines; a resume that ever carried the variable, a
// Codex or unknown-host reconnect, and any resumed cloud session (CLAUDE_CODE_REMOTE=true), do not.
// The reopened chat keeps its route through the start mark the app's resume finds for its id, so
// marks are kept 30 days after their last start (up to 4096 marks), however many other sessions
// start meanwhile (a PC restart reopens the chat with the same id). A start that finds the mark
// missing or unreadable notes it, so the reopened chat records nothing and says why; a compaction
// or clear leaves an unreadable mark in place rather than overwrite its origin. The Claude desktop
// app's Rewind moves a chat onto a new session id and runs no session start for it: the Claude
// Code hook passes the app's own record of the chat (toolkit-claude-desktop-chat.cjs) as the
// session marks' continuation, so the rewound session takes the earlier session's mark exactly,
// restrictions and standing task auto-merge included (owner decision of 7 Dec 2026), and one whose
// earlier session has no readable mark, or whose record cannot be trusted, says which (sessionChecks).
// The carry happens only inside the app's own process: at this hold's read and at the session's own
// compaction, never at a resume. The rewound chat's shell never gets the host-session variable, so
// a session started or resumed with that chat's record showing a Rewind (any session id: an agent's
// `claude -p`, its resume of the rewound session, the earlier one or another chat's) is marked a
// launch from that shell and refused (moved-chat-shell), and so is any resume of a carried mark;
// the app reopening a rewound chat after a restart or update is refused the same way (Toolkit
// cannot tell it from an agent's resume there): approve in a fresh chat or on GitHub.
// A session nothing proves, and every Codex or cloud session, keeps no mark. The host is the hook entry point's own (the Claude Code
// hook passes 'claude', the Codex hook 'codex'), never a payload field. Where a line is read but
// not recorded, the hook says so in the turn's context with the reason and where to approve
// instead (recordPromptNote), and a later merge refusal in that chat says the chat cannot record
// one rather than asking for the line again. A whole Projects wake may instead
// supply one fresh human/principal trigger message, including in launched or resumed sessions. That
// exception is for the verified message only, still needs a session mark, and never changes standing
// auto-merge. Relays, citations, notes, notifications, attachments and malformed frames grant nothing.
// Delivery ids are hashed and remembered for a day; expired deliveries cannot rearm approval after
// their marker expires. No raw prompt text is stored. A valid explicit approval is kept at arrival
// even on the message that carries the governance question; governance is not answered by it.
// It is for the repository the session is in, or the one the message names; a bare number typed
// outside a GitHub repository records nothing.
//
// The owner's app-local standing answer instead of a typed approval: On, with an enabled
// governance binding merged on the default branch (read from this computer's cache, under a day
// old), a merge with no typed approval passes only in a session whose fresh startup recorded
// user-started origin. Claude reconnects keep standing on the same ID without an inherited
// host-session variable. Codex and unknown-host reconnects need a typed merge because they cannot
// distinguish a user reconnect from an agent resume. A resume carrying the variable revokes standing
// for this id, even after later starts without it. Repeated starts never raise origin or clear restrictions.
// Forks and unknown or automation origins have no standing; launcher and host-session checks must
// still pass. Nor has a Claude desktop chat that another session (a side session) or a scheduled task
// started (the app's own record, toolkit-claude-desktop-chat.cjs startedBySession, noted in the
// session mark at start and read again here), nor one whose record cannot be read: the user's typed line and the merge
// card still approve there (owner decision of 13 Dec 2026). The merge must run in that repository's own folder, for that repository, as a plain
// merge commit pinned to the full 40
// character head SHA: `gh pr merge N --merge --match-head-commit <sha>`, or a connector merge tool
// call with merge_method "merge" and the head SHA field, and only when the merge-scope check
// (toolkit-auto-merge-eligible.cjs), run here on that head against this folder's copy of the
// remote's default branch, finds nothing on the merge-authority list, or only CI workflow copies a
// Toolkit refresh's copy proof shows are Toolkit main's own render (scopeWithProof,
// toolkit-copies-proof.cjs). A head this computer does not have, or a scope it cannot read, needs a
// typed approval. Accepted gap: the hold does not read the repository's TOOLKIT_REF pin or its checks;
// the controller checks both before it merges (`toolkit-cloud-workflows.cjs --land-refresh`). --auto, --admin, --squash, --rebase,
// --delete-branch, the API endpoint, connector auto-merge and any other repository still need a typed
// approval. So does a pull request another GitHub account opened, or any while the signed-in login
// cannot be read (one controller per GitHub account, own-account.cjs): the final pass reads the login
// once and judges the pull request the closure check reads (otherAccountMerge). So does a merge train that
// lands a RISKY pull request, or whose members or tiers cannot be read (toolkit-train-owner.cjs). The other
// gate conditions (review, CI, testing) are the controller's to check before it merges; this hold cannot read them.
// `node repo/scripts/toolkit-merge-hold.cjs check` reports the standing checks through the hook's
// native session context. The hook stops that shell call after reporting; it writes nothing and
// consumes no approval. Outside a hook, the command has no native session context.
//
// Closure safety runs once in the final pass before any approval is consumed; the non-consuming
// pre-pass skips it. Origin, evidence and closure work share the host invocation deadline.
// Evidence-store merges instead use the existing standing custody permission, independently of
// task auto-merge and session origin. A fresh validated merged parent binding must name the exact
// separate store. Bounded authenticated metadata reads must show a private writable repository,
// its default branch as the bound branch and PR base, and the command's full head SHA. Only the
// plain merge-commit CLI and connector shapes above qualify, from the store's own folder or an
// explicitly named target from its parent. A name prefix or governance-off state grants nothing.
// A cloud session (CLAUDE_CODE_REMOTE=true) usually starts in the folder that holds the project's
// clones, so session start caches no parent binding: there, when no fresh cached binding names the
// store, the hold reads the clones' merged bindings on demand (the same bounded read session start
// uses), and an explicitly named store merge from that folder counts as from the parent when the
// parent's clone is one of its subfolders. A session working inside the store's own clone reads the
// clones beside it in that shared folder the same way.
//
// The merge card (Claude Code on this computer): a tap in place of the typed line. When a merge that
// names its repository, number and full head SHA is refused for want of an approval, in a session
// that could record a typed one, the refusal carries one exact AskUserQuestion input: "Merge
// owner/name#N at <7 characters>?" with the options Merge and Not now. Merge's description is the
// effect line: which pull request of which repository goes into its base branch, at the full SHA, and
// that nothing else is approved. The hook builds it from the merge it refused and reads no title or
// base name for it, so the line holds no text anyone else wrote, and cardOf accepts no other wording.
// The refusal leads with the card, so the agent shows it instead of asking its own question. cardAsked
// (PreToolUse) notes that exact call for the session's run; cardAnswered (PostToolUse) records an
// approval for that pull request at that full SHA when the answer the host reports is a plain Merge,
// and removes any unused approval for it when the answer is Not now.
// These record nothing: a card with other wording, options or keys, a card asked with an answer
// already filled in, a call that was not noted, a typed "Other" answer, an answer the host marks as
// idle, follow-up, free text or noted, any field the reader does not know, and a card in a chat
// where a typed line would not count (launched, forked, shell-resumed, revoked or unmarked; a Claude
// Code chat the app reopened counts, as for the typed line). In a chat where the card could count and no standing task
// auto-merge applies, cardRedirect (PreToolUse) also refuses, before it is shown, a question that
// asks about merging a named pull request and is not the exact card (reworded and filled-in cards
// included); see cardRedirect for what it reads. Any exact card counts, whether or
// not a refusal came first: the user still taps and the SHA is pinned.
// Shell feeds: the host starts its tool hooks with its own environment, and only a session's shell
// commands carry TOOLKIT_HOST_SESSION, so a card event whose environment holds that variable at all
// (matching, different or empty) is a shell feed and is neither noted nor counted. The typed route
// cannot use this test, because a typed line may arrive where the variable matches. The tripwire
// below refuses two command-line shapes, read from the text alone (see the refused list). This is
// a tripwire, not a lock: any command or script that starts a hook script without the variable can
// still feed a card event in the user's own chat, as it can feed a typed line, so the card adds no
// route the typed line lacks.
// It prevents no new failure; the failure it must not cause is an approval the owner did not give,
// so it trusts only what the typed route already trusts (the session's start marks) plus the host's
// own report of the tap. Accepted gaps, where the host itself reports an answer nobody tapped:
//   - a permission answer that carries the answers: an SDK canUseTool callback, a PermissionRequest
//     hook (from any plugin or from the user's or a project's settings), a permission-prompt tool,
//     or a launcher's answer. These reach a
//     session a program started. Such a session counts as user-started only where the typed route
//     already has that limit: one launched from a Codex shell or from anywhere else without the
//     host-session variable. A PermissionRequest hook installed on this computer reaches every chat;
//   - a background session, where a reply sent by a connected client answers the open question;
//   - a host that auto-resolves the card without marking it (the marked idle path records nothing);
//   - any shell feed outside the two refused shapes: a wrapper before env (timeout, nice, nohup and
//     the like), other env option spellings (combined, after an option with an argument, long
//     prefixes, -C dir), the variable cleared another way (unset or Remove-Item by pattern, exec -c,
//     Start-Process -UseNewEnvironment), a node one-liner that starts the hook, a saved script, a
//     session whose shell export failed, and the wrapped feeds the typed route also lists.
// Never click a card through a UI or computer use. Codex has no card and keeps the typed line. This
// card records nothing in a cloud session; a Claude Projects thread uses its own posted decision card
// instead (cloudCard below, read by toolkit-projects-cloud.cjs).
//
// What one approval allows: one merge, of that pull request in that repository, within a day, by any
// session on this computer. A typed SHA pins the head commit; without one the merge must still name
// the head it expects, so a push after that read makes GitHub refuse it. Connector auto-merge cannot
// name one, so it is refused. The approval is used when
// the hook lets the call through, even if a later prompt or the merge itself fails.
//
// What is held (decide, PreToolUse), with line continuations joined first:
//   - needs an approval and the expected head commit: `gh pr merge` (any flags, --auto included),
//     `gh api` to a pull request's merge endpoint (found anywhere in the command), and any
//     connector's merge tool (an mcp__ tool named merge_pull_request, merge-pull-request or
//     mergePullRequest, whatever its server is called). Its call names the pull request with
//     repository_full_name or owner and repo, pr_number, pull_number, pullNumber,
//     pull_request_number or number, and the head commit with expected_head_sha or expectedHeadSha
//     (a sha field is not read); a call whose fields are missing, not readable or disagree is refused;
//   - refused when written directly: any connector's auto-merge tool, GraphQL merges (the number cannot be read), the merge queue, branch merges,
//     writes to the default branch's ref, `gh repo sync`, gh aliases that mention merge, a `git push`
//     (its git and push words also read with quotes, escapes and `$'...'` undone, as g"it" p\ush)
//     to the remote's default branch, in the repository that -C, --git-dir or a GIT_DIR= prefix names;
//     a GIT_DIR set by an earlier segment (export, $env:, set, declare) is judged beside the folder's own (evidence stores excepted, by name; a refused push whose remote is an
//     evidence store bound on this computer shows the store-command message instead), a merge whose target is
//     moved by cd, pushd, Set-Location, Push-Location or GH_REPO, a push after a `cd -` whose folder this command cannot show, and a bare number in a folder with more than one
//     remote or a gh default repository other than its own, unless --repo or a URL names it. A push
//     run through another shell or expression runner (bash -c, pwsh -Command, cmd /c, eval) is
//     refused whatever branch it names; encoded PowerShell commands are refused unread;
//   - refused, whatever program runs it: any of these landings (pushes aside) left once the plain ones
//     are read, its words spelled another way, filled in by the shell (a variable, a substitution,
//     xargs) or behind another name for gh, so the hold cannot read it whole (toolkit-landing-reader.cjs);
//   - refused, as a tripwire against an agent approving for itself: a command that starts a Claude
//     or Codex session and holds the letters "merge" anywhere, branch upkeep such as `git merge`
//     included, or that sets or clears TOOLKIT_HOST_SESSION (assignment,
//     unset, env -u, Remove-Item Env:\, export -n, declare +x, SetEnvironmentVariable, or an empty
//     environment on a host launch through env -i, --ignore-environment or a bare -), names
//     Toolkit's user-state folder or runs where it could reach it (ToolkitFolders: anything inside
//     user-state, anything in Toolkit's own folder but a closed set of plain commands, and a path that
//     could lead back up from deeper in it through `..`, a wildcard or a variable, or code the shell
//     runs in itself from a file; near Toolkit's folder a move it does not follow counts as Toolkit's own
//     folder, and from a start inside it every folder reached is judged too; also read with
//     quotes, escapes, `$'...'` and braces undone and line continuations joined as the shell joins
//     them), or the hook scripts together with what would feed them a prompt,
//     a SessionStart event, or a tool event (PreToolUse, PostToolUse or the card functions) when
//     any command in the text runs node, bun or deno and the word after it is not --test or test;
//     also text that names the hook scripts with a command that starts env whose leading words
//     (dash options or NAME=value) include -i, --ignore-environment or a bare - as its own word. Both read the whole text, so a search, diff
//     or commit message about the hooks in the same text as a node run, or after such an env, is
//     refused too; run it as a separate command;
//   - refused, so an agent cannot plant the user's line: a session brief, a message to another
//     session, a move to the cloud, a scheduled wakeup or a scheduled prompt (PROMPT_TOOLS) whose
//     text, or the message of a Projects wake written in it, holds a line that starts with the
//     approval shape ("merge 618 ...", "yes, merge #618 ...": a cut can only shorten such a line
//     into an approval), or a Projects merge card tap. Prose that mentions merging passes.
//
// Not covered for the reopened chat: the host sends the same SessionStart resume for a chat the app
// reopened and for `claude --resume <id>` run from a plain terminal outside any session, so a
// terminal resume of the user's own chat counts as that chat. Only a resume from a session's shell
// carries the variable and is refused.
//
// Not covered for the rewound chat: an agent that deliberately edits the desktop app's session
// record to add a Rewind edge naming its own session borrows the earlier session's mark (the same
// class as hand-editing Toolkit's user state); a fork the app records anywhere but that record's
// Rewind edges, and the terminal's own --fork-session, stay without a mark. A start or resume from
// the rewound chat's shell while its record cannot be read, or with the chat id removed from the
// environment, gets the rules a shell without the variable had before (the same class as removing
// the variable itself).
//
// Not covered: a fresh `codex exec` launch from a running Codex shell still keeps standing as it
// did before, wrapped or nested host launches (bash -lc, timeout, Start-Process and the like),
// a host started through a variable, alias or function, launch text the shell reshapes before the
// new session reads it (variables or substitutions that spell the letters merge only after
// expansion; quote marks and escapes that split the letters are read as the shell joins them,
// mergeLetters, but other rewrites are not: $'' and $"" pieces, $'...' escapes such as \x65 or
// \145, PowerShell's `u{65}, brace expansion and PowerShell string joins such as ('mer'+'ge')),
// pushes wrapped in a program that is not a shell (timeout, Start-Process, xargs and the like), a
// prompt file fed to a hook script, other hook-feed wrappers or Node flags (including node -e
// loading toolkit-governance-gate.cjs, direct toolkit-codex-session-start.ps1, env FOO=1 node,
// timeout 5s node, bash -l -c, pwsh -c, cmd /c and node x.cjs<feed.json), racing session-mark writes without a lock, a startup forged
// for an unmarked or pruned id, and Claude reconnect launches outside the process tree (scheduled
// tasks or desktop wakes). Also a resume whose host-session variable was cleared indirectly
// (including unset -v, quoted unset, Remove-Item Env:/ and typeset +x; the listed direct forms
// are refused), a fully forged top-level Projects wake with the right labels,
// plain text containing an approval line, scripts or programs
// that call git or the GitHub API themselves, curl and other HTTP clients, a sha= field put in a
// comment or an echo on purpose, a gh, git or shell alias set outside the command, a landing with every
// word hidden and none of them in the text, commands inside files, pushes through a second remote or a non-shell wrapper, GH_REPO set outside the command
// (an env file, a profile or a long-lived shell), direct commits to the default branch through the
// Contents API, GraphQL createCommitOnBranch or the connector's file-write tools (push_files,
// create_or_update_file; a repository rule that requires a pull request refuses these), cloud
// sessions (the governance hook skips them) and stale plugin copies.

const crypto = require('node:crypto');
const { currentReceipts, deliveryReceipt } = require('./toolkit-projects-delivery.cjs');
const fs = require('node:fs');
const path = require('node:path');

const governance = require('./toolkit-governance-state.cjs');
const gate = require('./toolkit-governance-gate.cjs');
const mergeScope = require('./toolkit-auto-merge-eligible.cjs');
const { firstOwn } = require('./toolkit-message-sender.cjs');
const projectsCloud = require('./toolkit-projects-cloud.cjs');
const bindingCache = require('./toolkit-governance-binding.cjs');
const { UNREAD_LANDING, alwaysRefusedApi, landingWords, mayHoldUnreadLanding, prMergeAt } = require('./toolkit-landing-reader.cjs');
const { validateRemoteIdentity, repositoryIdForCanonicalRemote } = require('./toolkit-repository-identity.cjs');
const { GitHubTransport, IssueClosureGuard, closureRows } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
const { OwnAccount, openerOf, signedInThrough } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');

const APPROVALS_BASENAME = 'merge-approvals.v1.json';
const APPROVALS_SCHEMA = 'toolkit.merge-approvals.v1';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_APPROVALS = 100;
const MAX_PROMPT_CHARS = 8000;
const MAX_COMMAND_CHARS = 1024 * 1024;

const { STORE_PUSH_MESSAGE, braceBudget, githubSlug, SHELLS, SHELL_TOOLS, ShellCall, MOVES_TARGET, connectorTarget, argvText, assignVariable, assignmentOf, absoluteShellPath, folderWord, plainGitLine, runAt, scriptCommands, scriptContext, wordText, stdinText, fileIsGenerated, ghCommand, commandWord, mentions, runsProgram, shellCommands, shellOf, shellPath, shellReadings } = require('./toolkit-shell-call.cjs');
const { readPushes } = require('./toolkit-push-reader.cjs');
// A connector's merge or auto-merge tool, whatever its server is called (a claude.ai connector's
// server name is a UUID): the tool name ends in one of these after a _ or -.
const AUTO_MERGE_NAME = 'enable[_-]?(?:pr[_-]?|pull[_-]?request[_-]?)?auto[_-]?merge';
const CONNECTOR_MERGE = new RegExp(`^mcp__.+?[_-](?:merge[_-]?pull[_-]?request|${AUTO_MERGE_NAME})$`, 'i');
const CONNECTOR_AUTO_MERGE = new RegExp(`[_-]${AUTO_MERGE_NAME}$`, 'i');
// The fields a connector's merge tool names its target with. Official GitHub server: owner, repo,
// pullNumber, expectedHeadSha. Codex's GitHub app: repository_full_name, pr_number,
// expected_head_sha. Older servers use pull_number; a `sha` field is not read as the head, since
// no server is known to pass it on to GitHub (one that drops it would merge whatever head is there),
// so their merges are refused for want of a head commit.
const REPOSITORY_FIELDS = Object.freeze(['repository_full_name', 'owner', 'repo']);
const NUMBER_FIELDS = Object.freeze(['pr_number', 'pull_number', 'pullNumber', 'pull_request_number', 'number']);
const SHA_FIELDS = Object.freeze(['expected_head_sha', 'expectedHeadSha']);
// The head SHA field that goes with each number field, for the refusal's hint; a shape with none
// (pull_number) is told to use gh instead.
const SHA_FIELD_FOR = Object.freeze({ pr_number: 'expected_head_sha', pullNumber: 'expectedHeadSha' });
const SLUG = '[A-Za-z0-9._-]+\\/[A-Za-z0-9._-]+';
const MAX_APPROVAL_LINE = 200;
// The closed approval shape (owner decision of 13 Dec 2026): a typed approval is one whole line of
//   [yes|ok|okay[,]] merge [pr] <target> [(, | & | and | , and) <target>]... [at <sha>] [. | !]
// and nothing else, in any letter case, with ASCII spaces or tabs as the only blanks. A target is N,
// #N, owner/name#N or a pull request link (github.com/owner/name/pull/N, with or without https:// and
// www.), N being 1 to 6 digits with no leading zero. A head SHA (7 to 40 hex characters) goes with one
// target only. The line is read after trimming spaces and tabs at its ends and one matching run of 1
// to 3 backticks around it (`merge 618`, the way hosts show a suggested reply). Every other line
// approves nothing: anything more on the line (a hold word, a question, a quote, a condition) fails
// the whole match, so there is no list of exceptions to keep up. A list names only bare numbers or
// only named targets (owner/name#N or links): a mixed one (shapeApprovals) leaves the bare number's
// repository unnamed, so it is not the shape.
const SHAPE_BLANK = '[ \\t]';
const SHAPE_NUMBER = '[1-9]\\d{0,5}';
const SHAPE_LINK = `(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/(${SLUG})\\/pull\\/(${SHAPE_NUMBER})`;
// One target: groups 1 and 2 (owner/name#N), 3 and 4 (a link), 5 (bare or #N). The named forms come
// first, so reading the targets one by one never takes the digits that start an owner's name
// (`merge 1password/cli#5`) as a pull request number.
const SHAPE_TARGET = `(?:(${SLUG})#(${SHAPE_NUMBER})|${SHAPE_LINK}|#?(${SHAPE_NUMBER}))`;
// A comma needs a blank after it: `merge 622,623` reads as one number written with a separator.
const SHAPE_JOIN = `(?:${SHAPE_BLANK}*,${SHAPE_BLANK}+and${SHAPE_BLANK}+|${SHAPE_BLANK}*,${SHAPE_BLANK}+|${SHAPE_BLANK}*&${SHAPE_BLANK}*|${SHAPE_BLANK}+and${SHAPE_BLANK}+)`;
// The shape's opening, up to its first target: the optional yes or ok, merge and an optional pr.
const SHAPE_OPENING = `(?:(?:yes|ok|okay)${SHAPE_BLANK}*,?${SHAPE_BLANK}+)?merge${SHAPE_BLANK}+(?:pr${SHAPE_BLANK}+)?`;
const UNCAPTURED_TARGET = SHAPE_TARGET.replace(/\((?!\?)/g, '(?:');
// Group 1: the targets; group 2: the head SHA.
const APPROVAL_SHAPE = new RegExp(`^${SHAPE_OPENING}(${UNCAPTURED_TARGET}(?:${SHAPE_JOIN}${UNCAPTURED_TARGET})*)(?:${SHAPE_BLANK}+at${SHAPE_BLANK}+([0-9a-f]{7,40}))?[.!]?$`, 'i');
const SHAPE_TARGETS = new RegExp(SHAPE_TARGET, 'gi');
// The start of a line that becomes an approval if it loses its end (the brief check,
// plantedApproval): after blanks and up to 3 backticks and blanks, the shape's opening and the first
// character of a target (#, a digit, owner/ or a link).
const SHAPE_START = new RegExp(`^${SHAPE_BLANK}*\`{0,3}${SHAPE_BLANK}*${SHAPE_OPENING}(?:[#0-9]|[A-Za-z0-9._-]+\\/|(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/)`, 'i');
// What the chat is told when a line holds merge and a number but is not the shape (recordPromptNote).
const SHAPE_TEXT = 'a typed merge approval is one line that is only `merge 618`, with an optional `yes, ` or `ok, ` before it, `PR` before the number, `#618`, `owner/name#618` or the pull request link for the number, a list such as `merge 601, 605 and 609` (only numbers, or only `owner/name#N` and links), `at <sha>` after a single pull request, and one `.` or `!` at the end';
// One list marker: a bullet, a checkbox, (1), 1. 1) 1: (not the start of a time such as 17:00), or a
// letter marker such as a) or b. A fence is looked for under any number of them (approvalsIn).
const LIST_MARKER = /^\s*(?:[-*+\u2022]|\[[ x]?\]|\(\d{1,4}\)|\d{1,4}[.):](?!\d)|[a-z][.)](?!\d+\s))\s*/i;

// A closing quote may follow the gh word: "C:/Program Files/GitHub CLI/gh.exe" pr merge 7 runs gh.
const GH_PR_MERGE = /\bgh(?:\.exe)?["']?\s+pr\s+((?:(?:-R|--repo)(?:=|\s+)\S+\s+)*)merge\b([^\n;&|]*)/gi;
const GH_API = /\bgh(?:\.exe)?\s+api\b([^\n;&|]*)/gi;
const PULL_MERGE_PATH = /\brepos\/([A-Za-z0-9._-]+|\{owner\}|:owner)\/([A-Za-z0-9._-]+|\{repo\}|:repo)\/pulls\/(\d+)\/merge\b/;
const PR_URL = /github\.com\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\/pull\/(\d+)/i;
const GH_REPO_SYNC = /\bgh(?:\.exe)?\s+repo\s+sync\b/i;
// Toolkit's user-state files, and any setting or clearing of the session variable that tells a
// session another one started it. Searching for its bare name is fine; PowerShell variable and
// environment-provider references are refused too, including reads.
const STATE_WORDS = /merge-approvals|[\\/]\.ai-agent-toolkit[\\/]user-state\b|\bTOOLKIT_HOST_SESSION\s*=|(?:\bunset|-u|--unset(?:=|\s+)|\benv:\\?|\$env:|\bexport\s+-n\s+|\bdeclare\s+\+x\s+)\s*TOOLKIT_HOST_SESSION\b|\bSetEnvironmentVariable\s*\(\s*['"]TOOLKIT_HOST_SESSION['"]/i;
// The user-state folder named by path (STATE_WORDS) or reached through a folder change: the
// Toolkit folder and `user-state` anywhere in one command, read as two linear checks. cmd.exe drops a
// caret inside a word (`.ai^-agent-toolkit`, `user^-state`), and any shell can start cmd, so the text
// is also read with its carets dropped (withoutCarets).
function stateWords(text) { return namesState(text) || (String(text).includes('^') && namesState(withoutCarets(text))); }
function namesState(text) { return STATE_WORDS.test(text) || (/\.ai-agent-toolkit\b/i.test(text) && /\buser-state\b/i.test(text)); }
const withoutCarets = text => String(text).replace(/\^/g, '');

const STATE_FOLDER_MESSAGE = 'this command runs in Toolkit\'s own folder or its user-state folder (or may end up there) and could reach Toolkit\'s user-state files (merge approvals, GitHub observations and pending proposals), which only Toolkit itself reads and changes. Every folder the command may be in is judged, its starting folder included, and a folder it does not spell out (`cd -`, `~-`, a variable or a wildcard) counts as Toolkit\'s own, and so does a move it does not follow (a move word behind a prefix such as `X=1`, `!` or `if`, a CDPATH, HOME or OLDPWD setting, an alias set in the command, a shell such as `bash -ce` or `| bash` whose script it cannot find) where the command starts in or names Toolkit\'s folder. In Toolkit\'s own folder only listing, reading, changing folder, read-only git (no `git diff` with paths) and running a script file with node are allowed, with no wildcards, variables, substitutions, quotes, escapes, redirections or `..`; deeper in it, no wildcards, variables or substitutions, no path back up to it and no code the shell runs in itself from a file (`source`, `.`, a PowerShell script); from a start in it, a folder the command reaches outside it is judged the same way, every path word read, and one that holds Toolkit\'s folder as Toolkit\'s own; nothing runs in the user-state folder. Never act as the user.';
// The refusal ends with what to run instead, by where the command started.
const stateFolderRefusal = inside => `${STATE_FOLDER_MESSAGE} Run this instead: ${inside
  ? 'first, as a call of its own, `cd <absolute path of your repository or scratch folder>`, and then the command from there'
  : 'the same command without the move, naming the folder by its absolute path, such as `git -C "<absolute path of the folder>" status` or `node "<absolute path of the script>"`'}.`;
// What may run with Toolkit's own folder (the one that holds user-state) as its working folder.
const HOME_PROGRAMS = /^(?:ls|dir|gci|get-childitem|pwd|get-location|gl|echo|write-output|write-host|cat|type|get-content|gc|head|tail|test-path|stat|wc|cd|chdir|pushd|popd|set-location|sl|push-location|pop-location)$/i;
const HOME_GIT = /^(?:status|log|diff|show|rev-parse|remote|branch|describe|ls-files)$/;
const HOME_LISTING = /^(?:ls|dir|gci|get-childitem)$/i;
// A listing that walks into subfolders (ls -R, --recursive, PowerShell's -Recurse and -Depth, cmd's
// dir /s) reaches user-state, and in PowerShell can feed its files to Get-Content down a pipe.
const recursive = word => /^-[A-Za-z]*R[A-Za-z]*$/.test(word) || /^--recursive$|^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?(?::.*)?$|^-dep|^\/s$/i.test(word);
// Node options that run code from the command line or another file than the script.
const NODE_CODE = /^(?:-e|--eval|-p|--print|-r|--require|--import|--loader|--experimental-loader|--input-type)(?:=|$)/;
// Shell text the reader cannot follow safely: wildcards, braces, variables, substitutions, `..`.
const UNREADABLE_PATH = /[*?[\]{}$`%]|(?:^|[\\/=])\.\.(?:[\\/]|$)/;
const CLIMBS = /(?:^|[\\/=])\.\.(?:[\\/]|$)/;

// `folder` through its links (symlinks, junctions, 8.3 short names) as far as it exists, with the
// rest appended; the plain resolved path when no part of it can be read.
function realFolder(folder) {
  const full = path.resolve(folder);
  const { root } = path.parse(full);
  const names = full.slice(root.length).split(path.sep).filter(Boolean);
  const real = count => { try { return fs.realpathSync.native(path.join(root, ...names.slice(0, count))); } catch { return null; } };
  // The deepest part that exists, found by halving (a folder exists only when its parent does), so a
  // long path costs a few lookups, not one per name.
  let base = real(0);
  if (base === null) return full;
  let low = 0;
  let high = names.length;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    const value = real(middle);
    if (value === null) high = middle - 1;
    else { low = middle; base = value; }
  }
  return path.join(base, ...names.slice(low));
}

// Whether `folder` is `base` or inside it (case-insensitively on Windows, as path.relative compares).
function within(folder, base) {
  const relative = path.relative(base, folder);
  return relative === '' || !(relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative));
}

// Toolkit's own folder and its user-state folder, resolved once from the same place the user-state
// module reads (so a test home works), each by its real path. It judges whether a shell command
// started in a folder could reach the user-state files, refusing by default: the starting folder
// always counts (a comment, a pipeline part or a background job can drop a `cd`), every folder a
// move in the command could reach counts too, and a folder the reader cannot work out from the
// command alone counts as Toolkit's own folder (a move it hides only near Toolkit's folder). In
// user-state nothing runs; in Toolkit's own folder, or one that holds it reached from a start inside
// it, only a closed set of plain commands does; deeper in it, or outside it reached from a start
// inside it, a word naming user-state, a word the reader cannot read plainly (a wildcard, a brace, a
// variable, a substitution), or a path to Toolkit's folder or above is refused. One start is let go: a
// bash command that starts in Toolkit's managed checkout and first moves, plainly, to a folder outside
// Toolkit's folder (#leaving) is judged from there, where an unreadable word is ordinary work unless what
// it spells out leads back. A cloud app had moved an audit into the checkout, and a command that began by
// moving to its scratch folder was refused (2 Dec 2026). This is a tripwire for agent mistakes, not a
// lock: code inside other programs is not read.
class ToolkitFolders {
  #home;
  #state;
  // Where setup keeps the managed checkout (source/ai-agent-toolkit).
  #checkouts;
  // Real paths already read for this command, by path.
  #real = new Map();

  constructor(registryOptions = {}) {
    const state = governance.userStateDirectory(registryOptions);
    this.#state = realFolder(state);
    this.#home = realFolder(path.dirname(state));
    this.#checkouts = path.join(this.#home, 'source');
  }

  // Whether `folder` is Toolkit's own folder or inside it.
  holds(folder) { return typeof folder === 'string' && within(realFolder(folder), this.#home); }

  #realOf(folder) {
    if (!this.#real.has(folder)) this.#real.set(folder, realFolder(folder));
    return this.#real.get(folder);
  }

  // Whether a command started in `cwd` could reach the user-state files, read as `shell` splits it
  // (bash's and PowerShell's readings both when the host does not say). With both, the folders come
  // from the moves of both readings together, so a move one shell reads and a move the other reads
  // can follow each other; every part of each reading is judged in all of them.
  reaches(text, cwd, shell = null) {
    const left = shell === 'posix' ? this.#leaving(text, cwd) : null;
    return !(left && !this.#reached(left.rest, left.folder, shell, true)) && this.#reached(text, cwd, shell);
  }

  // A bash command that starts in the managed checkout and whose first words move it out: { folder, rest },
  // the folder it is in from then on and the rest of the command, or null. Closed: `cd`, one absolute folder
  // written out (plain or quoted, no `..`), then `&&`, `;` or a line break. The folder must be there, outside
  // Toolkit's folder and not holding it, so the move cannot fail and leave the rest in the checkout. With
  // `&&`, a later lone `&` would move in the background and run what follows in the checkout.
  #leaving(text, cwd) {
    const move = /^\s*cd[ \t]+(?:"((?:[^"$`\\\r\n]|\\(?![$`"\\\r\n]))+)"|'([^'\r\n]+)'|([A-Za-z0-9_./:+@-]+))[ \t]*(&&|;|\r?\n)([\s\S]*)$/.exec(text);
    if (!move) return null;
    const target = move[1] ?? move[2] ?? move[3];
    const rest = move[5];
    // A quoted `~` is a folder of that name, not the home folder.
    if (!absoluteShellPath(target) || target.startsWith('~') || CLIMBS.test(target) || (move[4] === '&&' && /(?<![&>])&(?![&>])/.test(rest))) return null;
    // The folder it left stays in reach by these names.
    if (/OLDPWD|DIRSTACK|~[-+\d]/.test(rest)) return null;
    const start = this.#realOf(cwd || process.cwd());
    if (!within(start, this.#checkouts)) return null;
    const folder = this.#realOf(shellPath(start, target));
    if (within(folder, this.#home) || within(this.#home, folder)) return null;
    try { if (!fs.statSync(folder).isDirectory()) return null; fs.accessSync(folder, fs.constants.X_OK); } catch { return null; }
    return { folder, rest };
  }

  // `left`: the command moved out of Toolkit's checkout first (#leaving). It is judged as strictly as from a
  // start inside, but for an unreadable word that cannot lead back (#staysAway); a move it does not spell
  // out, or Toolkit's folder named, counts as reaching.
  #reached(text, cwd, shell, left = false) {
    // A line break other than LF (a lone CR, NEL, LS or PS) may end a command in one shell and not in
    // another, so the parts read here may not be the ones that run.
    const oddBreaks = /\r(?!\n)|[\u0085\u2028\u2029]/.test(text);
    const kinds = shell === 'powershell' ? ['powershell'] : shell === 'posix' ? ['posix'] : ['posix', 'powershell'];
    const readings = kinds.map(kind => { const parts = commandParts(text, kind); return { parts, ...this.#moves(parts, kind) }; });
    // A move both readings read the same way counts once.
    const targets = [...new Map(readings.flatMap(reading => reading.targets).sort((a, b) => a.at - b.at).map(item => [`${item.at}\0${item.target}`, item.target])).values()];
    const start = this.#realOf(cwd || process.cwd());
    if (left && (oddBreaks || readings.some(reading => reading.unknown || reading.hidden) || this.#names(text, readings))) return true;
    const inside = left || within(start, this.#home);
    const folders = this.#folders(targets, start, LOOPS.test(text), readings.some(reading => reading.unknown), inside);
    // A word that may steer or hide a move counts only near Toolkit's folder: where the command starts
    // in it, reaches it by a folder it spells out, or names it. Elsewhere it is ordinary work.
    if (!folders.includes(this.#home) && readings.some(reading => reading.hidden) && (folders.some(folder => within(folder, this.#home)) || this.#names(text, readings))) folders.push(this.#home);
    if ((oddBreaks || (shell !== 'posix' && CALL_OPERATOR.test(text))) && folders.some(folder => within(folder, this.#home))) return true;
    const budget = { paths: MOST_PATHS }; const near = folders.filter(folder => inside || within(folder, this.#home) || within(folder, this.#state));
    return near.length > 0 && readings.some(({ parts }) => parts.some(part => near.some(folder => this.#reachesFrom(part, folder, shell, budget, inside, left))));
  }

  // Whether the command names Toolkit's folder, as written or as a word reads once unquoted.
  #names(text, readings) {
    const name = path.basename(this.#home).toLowerCase();
    return String(text).toLowerCase().includes(name) || readings.some(({ parts }) => parts.some(part => part.words.some(word => word.text.toLowerCase().includes(name))));
  }

  // The moves (cd, pushd, Set-Location and their kin) in one reading, in text order, each with its
  // place in the text, and whether one goes to a folder the command does not spell out (`~-`,
  // `$OLDPWD`, a wildcard, a substitution, a bare pushd) or more moves than the reader follows.
  #moves(parts, kind) {
    const targets = [];
    const variables = new Map();
    let unknown = false;
    let hidden = false;
    let moves = 0;
    let backs = 0;
    for (const part of parts) {
      // A setting cd reads (CDPATH, HOME, OLDPWD, PWD, autocd, cdable_vars) or an alias can send a
      // later move somewhere its words do not say, and a shell whose script the reader cannot find
      // (commandParts) may move anywhere: each hides a move (counted near Toolkit's folder only).
      if (part.opaque || part.words.some(word => steersMoves(word.text))) hidden = true;
      const assigned = assignmentOf(part.words.map(word => word.text));
      if (assigned) { assignVariable(variables, assigned); continue; }
      const move = moveTarget(part, kind, variables);
      // A move word anywhere but as the part's own command (behind `X=1`, `!`, `if`, `time`,
      // `command -p`, `{` or any other prefix) is a move this reader does not follow.
      if (hiddenMoves(part) > (move === null ? 0 : 1)) hidden = true;
      if (move === null) continue;
      if (move === MOVE_BACK) {
        // `cd -` goes back to a folder an earlier move in the same shell left, already counted; with
        // none (or only moves in a pipeline part, a background job or a subshell) it is the folder
        // before this command, which the reader cannot see. PowerShell's history steps further back
        // on each repeat.
        backs += 1;
        if (moves === 0 || (kind === 'powershell' && backs > moves)) unknown = true;
        continue;
      }
      if (!part.sub) moves += 1;
      if (move === MOVE_UNKNOWN || targets.length >= MOST_FOLDERS) unknown = true;
      else targets.push({ at: part.at, target: move });
    }
    return { targets, unknown, hidden };
  }

  // The folders any part of the command could run in: the starting folder, and each folder a move
  // could reach from a folder found before it, in text order (any move may not run), or again and
  // again when a loop or function can run a move more than once. A folder outside Toolkit's folder
  // that the moves after it cannot climb back to Toolkit's folder is left out (only what could lead
  // there matters), unless the command starts in Toolkit's folder: then every folder counts, since a
  // path word read there may lead back. An unknown move, or more folders than the reader follows,
  // adds Toolkit's own folder. popd and Pop-Location go back to a folder already counted, or stay put.
  #folders(targets, start, loops, unknown, inside) {
    const folders = [start];
    // The `..` steps the moves after each one could take: a folder found there must be at most that
    // many steps below the folder it shares with Toolkit's folder to matter.
    const steps = targets.map(climbs);
    const later = steps.map((_, index) => (loops && steps.some(Boolean) ? Infinity : steps.slice(index + 1).reduce((sum, value) => sum + value, 0)));
    const seen = new Set();
    for (let pass = 0, grew = true; grew && !unknown && pass < MOST_FOLDERS; pass += 1) {
      grew = false;
      for (const [index, target] of targets.entries()) {
        for (const from of [...folders]) {
          const key = `${from}\0${target}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const next = this.#realOf(shellPath(from, target));
          if (folders.includes(next) || !(inside || this.#mayLead(next, later[index]))) continue;
          if (folders.length >= MOST_FOLDERS) { unknown = true; break; }
          folders.push(next);
          grew = loops;
        }
        if (unknown) break;
      }
    }
    if (unknown && !folders.includes(this.#home)) folders.push(this.#home);
    return folders;
  }

  // Whether `folder` is in Toolkit's folder, or could get there with at most `steps` steps up (and any
  // steps down).
  #mayLead(folder, steps) {
    if (within(folder, this.#home)) return true;
    const relative = path.relative(folder, this.#home);
    if (path.isAbsolute(relative)) return false;
    return relative.split(path.sep).filter(name => name === '..').length <= steps;
  }

  // Whether one command part, run in `folder` (one `reaches` counts), could reach them. From a start inside
  // Toolkit's folder, a folder outside it is judged as one deeper in it (and one that holds it as
  // Toolkit's own folder), with every path word read, since a plain name there can lead back in.
  #reachesFrom(part, folder, shell, budget, inside, left) {
    if (within(folder, this.#state)) return true;
    const outside = !within(folder, this.#home);
    const texts = part.words.map(word => word.text);
    if (texts.some(item => /\buser-state\b/i.test(item))) return true;
    const away = left && outside && !within(this.#home, folder);
    if (part.words.some(word => (word.open || word.vars) && !(away && this.#staysAway(word.text, folder, budget)))) return true;
    if (inPlaceCode(part, shell)) return true;
    // In Toolkit's own folder quotes, escapes and redirections are unreadable too: they can spell a
    // name the words do not show, or write a file. A backslash is an escape only where the shell makes
    // it one (bash; a shell not named, except on Windows, where Codex runs PowerShell).
    if (within(this.#home, folder)) return (backslashEscapes(shell) ? /['"`\\<>\u2018-\u201e]/ : /['"`<>\u2018-\u201e]/).test(part.raw) || part.redirect || !homeCommand(texts);
    // A move's own folder is judged as a folder (#folders), not as a path here.
    if (moveTarget(part, null, new Map()) !== null) return false;
    return texts.some(item => this.#climbs(item, folder, budget, outside));
  }

  // Whether a word with a wildcard, a variable or a substitution cannot lead to Toolkit's folder by what it
  // spells out: no `..`, and the folder before the first unreadable part, of the word and of each piece
  // after a `=`, a comma or a brace, is neither in Toolkit's folder nor holds it. $HOME is read as `~`;
  // what another variable holds is read where the command sets it.
  #staysAway(word, folder, budget) {
    if (CLIMBS.test(word)) return false;
    const spelt = word.replace(/\$(?:HOME\b|\{HOME\})/g, '~');
    return [spelt, ...spelt.split(/[=,{}]/)].every(value => {
      const spelled = value.split(/[*?[\]{}$`%]/)[0];
      const cut = Math.max(spelled.lastIndexOf('/'), spelled.lastIndexOf('\\')) + 1;
      if (!cut) return !spelled.startsWith('~');
      budget.paths -= 1;
      if (budget.paths < 0) return false;
      const base = this.#realOf(shellPath(folder, spelled.slice(0, cut)));
      return !within(this.#home, base) && !within(base, this.#home);
    });
  }

  // A plain path word that leads to Toolkit's own folder or above it, or into user-state. Inside
  // Toolkit's folder only a word with a `..` part or an absolute (or `~`) start can; outside it any
  // word can. One with a `=` is read after it too. Past MOST_PATHS such words, the rest count as
  // reaching.
  #climbs(word, folder, budget, any = false) {
    const values = word.includes('=') ? [word, word.slice(word.indexOf('=') + 1)] : [word];
    return values.some(value => {
      if (!any && !CLIMBS.test(value) && !absoluteShellPath(value)) return false;
      budget.paths -= 1;
      if (budget.paths < 0) return true;
      const target = this.#realOf(shellPath(folder, value));
      return within(this.#home, target) || within(target, this.#state);
    });
  }
}

// Most folders, moves and paths read for one command before the rest counts as Toolkit's own folder,
// and most runner words (bash, pwsh, eval and their kin) before the rest counts as encoded.
const MOST_FOLDERS = 16;
const MOST_RUNNERS = 16;
const MOST_PATHS = 2000;
// A loop or function can run a move more than once, and from a later folder.
const LOOPS = /\b(?:for|while|until|select|do|foreach|function|foreach-object)\b|\(\s*\)/i;
const MOVES = /^(?:cd|chdir|pushd|set-location|sl|push-location)$/i; const MOVE_PATH = /(?:^|[\\/])(?:cd|chdir|pushd|set-location|sl|push-location)$/i;

// The `..` steps a move target takes (a target from the root or home takes none: it lands at a
// folder judged on its own).
function climbs(target) {
  if (absoluteShellPath(target) || target.startsWith('~')) return 0;
  return target.split(/[\\/]+/).filter(name => name === '..').length;
}
const MOVE_UNKNOWN = Symbol('unknown folder');
const MOVE_BACK = Symbol('folder before');

// The folder a move part goes to, as written (relative to the folder it runs in) with the variables
// the command assigned before it, MOVE_BACK for a step back (`cd -`), MOVE_UNKNOWN when the command
// does not spell it out, or null when the part is not a move. A bare cd goes to the user's home folder.
function moveTarget(part, kind, variables) {
  const { words } = part;
  let at = 0;
  while (at < words.length - 1 && /^(?:builtin|command)$/.test(words[at].text)) at += 1;
  if (!words[at] || !MOVES.test(words[at].text)) return null;
  const texts = words.slice(at).map(word => word.text);
  const target = locationTarget(texts, kind);
  if (target.none) return /^(?:pushd|push-location)$/i.test(texts[0]) ? MOVE_UNKNOWN : '~';
  if (target.back) return MOVE_BACK;
  if (target.unknown) return MOVE_UNKNOWN;
  const index = words.findIndex((item, place) => place > at && (item.text === target.word || item.text.endsWith(`:${target.word}`)));
  const word = words[index];
  if (!word || word.open) return MOVE_UNKNOWN;
  // A second folder word (zsh's and ksh's `cd old new` swaps text in the current folder's path).
  if (words.slice(index + 1).some(item => !item.fd && !item.target && !item.text.startsWith('-'))) return MOVE_UNKNOWN;
  const value = word.vars ? folderWord(word.text, variables, kind) : word.text;
  return /[$%`]/.test(value) ? MOVE_UNKNOWN : value;
}

// What a shell reads when it moves, besides the move's own words: bash's and zsh's CDPATH (cdpath),
// HOME, OLDPWD and PWD, set in any way (not read as `$NAME`), the options that make another word a
// move (autocd, cdable_vars), and an alias, which can make any later word a move (alias, Set-Alias,
// New-Alias, sal, nal).
// Variable names keep their case in bash and zsh (a `$env:HOME` read, which PowerShell's moves never
// use, is not one); zsh's option names ignore case and underscores.
function steersMoves(text) {
  return /(?:^|[^A-Za-z0-9_$:])(?:CDPATH|cdpath|OLDPWD|PWD|HOME)(?=$|:?=)/.test(text) || /autocd|cdablevars/i.test(text.replace(/_/g, '')) || /^(?:alias|set-alias|new-alias|sal|nal)$/i.test(text);
}

// The move words (MOVES, read through a PowerShell module name such as
// `Microsoft.PowerShell.Management\Set-Location`) in a part, before any words it hands to a nested
// shell (commandParts reads those).
function hiddenMoves(part) {
  const words = part.nests === undefined ? part.words : part.words.slice(0, part.nests);
  return words.filter(word => MOVE_PATH.test(word.text)).length;
}

// Code a shell runs in itself from a file, or from a name this reader cannot read, which may move it
// anywhere: `source` and `.` with a file, a loadable builtin (enable), a callback (mapfile, readarray),
// history (fc), key and completion bindings, a startup file a nested shell reads (BASH_ENV, ENV,
// ZDOTDIR, --rcfile, --init-file), and in PowerShell a script file (`.ps1`, `.psm1`, `.psd1`, or any
// command given as a path, since `./x` runs x.ps1), a module, or a call operator (`&`, `.`) before a
// name built from parts. Refused only where the part runs in Toolkit's folder.
const IN_PLACE_WORDS = /^(?:enable|mapfile|readarray|fc|bind|complete|import-module|ipmo|using)$|\.ps[dm]?1$|^--(?:rcfile|init-file)$/i;
const IN_PLACE_SETTING = /(?:^|[^A-Za-z0-9_$])(?:BASH_ENV|ENV|ZDOTDIR)=/i;
function inPlaceCode(part, shell) {
  const { words } = part;
  // `source` and `.` run a file when a word follows them, unless they are an option's value
  // (`git -C source status`) or the last word (`cd source`, `find .`).
  const runsFile = (word, at) => /^(?:source|\.)$/.test(word.text) && words[at + 1] && !words[at + 1].text.startsWith('-') && !(at > 0 && words[at - 1].text.startsWith('-'));
  if (words.some((word, at) => IN_PLACE_WORDS.test(word.text) || IN_PLACE_SETTING.test(word.text) || runsFile(word, at))) return true;
  return shell !== 'posix' && /[\\/]/.test(words[0]?.text || '');
}
// PowerShell's call operators before a name built from parts (`&('s'+'l')`, `. "x"`, `& $name`); the
// shell reader splits at `&` and `(`, so this is read on the whole text.
const CALL_OPERATOR = /(?:^|[\s;|(){}])[&.]\s*[('"$\u2018-\u201e]/;

// Programs that run their argument as a command line, and the options that pass it.
const RUNNERS = /^(?:bash|sh|dash|zsh|ksh|pwsh|powershell|cmd)$/; const MAY_NEST = /sh|powershell|cmd|eval|iex|invoke-expression|trap|alias/i;
const RUNNER_SCRIPT = { posix: /^-[A-Za-z]*c$/, powershell: /^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i, cmd: /^\/[ckr]$/i };
const RUNNER_ENCODED = /^-e(?:c|n(?:c(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?$/i;

// The parts of a command line (shellWords), with the command lines that eval, Invoke-Expression,
// trap, an alias or a shell's -c (pwsh -Command, cmd /c) would run read as parts too, three levels
// deep. Such a word counts in any place in a part, not only as its command, since a prefix
// (`X=1`, `exec`, `nohup`, `timeout 9`, `!`) can stand before it; the part keeps where its nested
// words start (nests). An encoded PowerShell command cannot be read, so its part gets an unreadable word.
function commandParts(text, kind, depth = 0) {
  const parts = shellWords(text, kind);
  if (depth >= 3) return parts;
  const nested = [];
  for (const part of parts) {
    const texts = part.words.map(word => word.text);
    if (!texts.some(item => MAY_NEST.test(item))) continue;
    // A nested script's parts take the place of the part that runs it.
    const inside = (script, scriptKind) => commandParts(script, scriptKind, depth + 1).map(item => ({ ...item, at: part.at }));
    // The next word after each place that passes a script to each kind of shell, found in one pass
    // from the end, so a part of many runner words is read in step with its length.
    const next = { posix: [], powershell: [], cmd: [] };
    for (let index = texts.length - 1; index >= 0; index -= 1) {
      for (const kindName of Object.keys(next)) {
        const word = texts[index + 1];
        const matches = word !== undefined && (RUNNER_SCRIPT[kindName].test(word) || (kindName === 'powershell' && RUNNER_ENCODED.test(word)));
        next[kindName][index] = matches ? index + 1 : (next[kindName][index + 1] ?? -1);
      }
    }
    for (let start = 0; start < texts.length; start += 1) {
      const program = path.win32.basename(path.posix.basename(texts[start])).replace(/\.exe$/i, '').toLowerCase();
      if (/^(?:eval|iex|invoke-expression)$/.test(program)) { part.nests = start + 1; nested.push(...inside(texts.slice(start + 1).join(' '), kind)); break; }
      // trap's action, and each alias's value, is a command line.
      if (program === 'trap') {
        const action = texts.slice(start + 1).find(item => !item.startsWith('-'));
        part.nests = start + 1;
        if (action !== undefined) nested.push(...inside(action, kind));
        break;
      }
      if (program === 'alias') {
        part.nests = start + 1;
        for (const item of texts.slice(start + 1)) if (item.includes('=')) nested.push(...inside(item.slice(item.indexOf('=') + 1), kind));
        break;
      }
      if (!RUNNERS.test(program)) continue;
      const inner = /^(?:pwsh|powershell)$/.test(program) ? 'powershell' : 'posix';
      const at = next[program === 'cmd' ? 'cmd' : inner][start];
      // Fail closed: a shell whose script this reader cannot find exactly (a script option it does
      // not know, a value or a script file before it, or none, so the script comes from a file or
      // stdin) runs code that may move anywhere.
      const option = program === 'cmd' ? /^\// : inner === 'posix' ? /^[-+]/ : /^-/;
      if (at < 0 || texts.slice(start + 1, at).some(item => !option.test(item))) part.opaque = true;
      if (at < 0) continue;
      // A script word of `-` is not the script: PowerShell then reads its script from stdin
      // (`-Command -`), and a POSIX shell takes `-` or `--` as the end of its options.
      if (texts[at + 1] === '-' || (inner === 'posix' && texts[at + 1] === '--')) part.opaque = true;
      part.nests = at + 1;
      if (inner === 'powershell' && RUNNER_ENCODED.test(texts[at])) { part.words.push({ text: '', open: true, vars: false }); break; }
      nested.push(...inside(texts.slice(at + 1).join(' '), inner));
      break;
    }
  }
  return [...parts, ...nested];
}

const WORD_RUN = /[^\s|&(){};<>\\`'"$~*?[\]%\u2018-\u201e]+/y; // text shellWords reads a run at a time (runAt)
const QUOTED_RUNS = { posix: { single: /[^']+/y, double: /[^"\\`$]+/y }, powershell: { single: /[^'\u2018-\u201b]+/y, double: /[^"`$\u201c-\u201e]+/y } };
// One command line read the way `kind` splits and unquotes it (posix: bash, dash and cmd's plain
// words; powershell), in one pass. Parts end at a line break, `;`, `|`, `&`, `(` or `)` (and `{` or
// `}` in PowerShell), and a bash backtick substitution is a part of its own. A part is `sub` when it
// may run in another shell than the next part: a pipeline part, a background job, or one inside
// parentheses, braces or a substitution. Each word holds its
// text with quotes and escapes removed (a line continuation joins with nothing between), `vars` when
// it uses a plain variable (kept as written), and `open` when an unquoted wildcard, brace, `%`, tilde
// form other than `~` and `~/`, substitution, `$'...'` string or unclosed quote leaves its value
// unknown. Each part keeps its raw text and whether it redirects.
function shellWords(text, kind) {
  const posix = kind !== 'powershell'; const runs = QUOTED_RUNS[posix ? 'posix' : 'powershell'];
  const source = String(text); const n = source.length;
  const parts = [];
  let words = []; let word = null;
  let start = 0;
  let redirect = false;
  let depth = 0;
  let piped = false;
  let tick = false;
  // The next word is a redirection's file.
  let target = false;
  const take = () => {
    if (!word) { word = { text: '', open: false, vars: false }; if (target) word.target = true; target = false; }
    return word;
  };
  const endWord = () => { if (word) words.push(word); word = null; };
  const endPart = (end, sub = false) => {
    endWord();
    if (words.length) parts.push({ words, raw: source.slice(start, end), at: start, redirect, sub: sub || piped || depth > 0 || tick });
    words = [];
    redirect = false;
    target = false;
    piped = false;
    start = end + 1;
  };
  const nameChar = posix ? /[A-Za-z0-9_]/ : /[A-Za-z0-9_:]/;
  const singleQuote = c => c === "'" || (!posix && /[\u2018-\u201b]/.test(c));
  const doubleQuote = c => c === '"' || (!posix && /[\u201c-\u201e]/.test(c));
  // A `$` at `at`: a plain variable name ($name, ${name}) is kept as written; anything else is open.
  // Returns where reading goes on.
  const dollar = at => {
    const current = take();
    if (source[at + 1] === '{') {
      let close = at + 2;
      while (close < n && nameChar.test(source[close])) close += 1;
      if (source[close] === '}' && close > at + 2) { current.text += source.slice(at, close + 1); current.vars = true; return close + 1; }
      current.open = true;
      return at + 1;
    }
    if (/[A-Za-z_]/.test(source[at + 1] || '')) {
      let end = at + 1;
      while (end < n && nameChar.test(source[end])) end += 1;
      current.text += source.slice(at, end);
      current.vars = true;
      return end;
    }
    current.open = true;
    return at + 1;
  };
  let at = 0;
  while (at < n) {
    const c = source[at];
    if (c === '|' || c === '&') {
      // `||` and `&&` run in the same shell; a lone `|` pipes into another one, a lone `&` runs a job.
      if (source[at + 1] === c) { endPart(at); start = at + 2; at += 2; continue; }
      endPart(at, true);
      if (c === '|') piped = true;
      at += 1;
      continue;
    }
    if (c === '(' || (!posix && c === '{')) { endPart(at); depth += 1; at += 1; continue; }
    if (c === ')' || (!posix && c === '}')) { endPart(at); depth = Math.max(0, depth - 1); at += 1; continue; }
    if (c === '\n' || c === ';') { endPart(at); at += 1; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { endWord(); at += 1; continue; }
    if (c === '<' || c === '>') {
      // A file descriptor number written against it (`2>`) and the word after it are not arguments.
      if (word && /^\d+$/.test(word.text) && !word.open && !word.vars) word.fd = true;
      redirect = true;
      endWord();
      target = true;
      at += 1;
      continue;
    }
    if ((posix && c === '\\') || (!posix && c === '`')) {
      // A line continuation: bash joins the lines with nothing between, PowerShell with a space.
      if (source[at + 1] === '\n') { if (!posix) endWord(); } else take().text += source[at + 1] ?? '';
      at += 2;
      continue;
    }
    if (posix && c === '`') { take().open = true; endPart(at); tick = !tick; at += 1; continue; }
    if (singleQuote(c)) {
      const current = take();
      let end = at + 1;
      for (;;) {
        const run = runAt(runs.single, source, end); current.text += run; end += run.length;
        if (end >= n) { current.open = true; break; }
        // PowerShell reads two quotes in a row as one quote.
        if (!posix && singleQuote(source[end + 1] || '')) { current.text += "'"; end += 2; continue; }
        break;
      }
      at = end + 1;
      continue;
    }
    if (doubleQuote(c)) {
      const current = take();
      let end = at + 1;
      while (end < n && !doubleQuote(source[end])) {
        const d = source[end]; const run = runAt(runs.double, source, end);
        if (run) { current.text += run; end += run.length; continue; }
        if (posix && d === '\\' && '$`"\\\n'.includes(source[end + 1] ?? '')) { if (source[end + 1] !== '\n') current.text += source[end + 1]; end += 2; continue; }
        if (!posix && d === '`') { current.text += source[end + 1] ?? ''; end += 2; continue; }
        if (d === '$') { end = dollar(end); continue; }
        if (posix && d === '`') current.open = true;
        else current.text += d;
        end += 1;
      }
      if (end >= n) current.open = true;
      at = end + 1;
      continue;
    }
    if (c === '$') {
      if (posix && source[at + 1] === "'") {
        take().open = true;
        let end = at + 2;
        while (end < n && source[end] !== "'") end += source[end] === '\\' ? 2 : 1;
        at = end + 1;
        continue;
      }
      at = dollar(at);
      continue;
    }
    if (c === '~' && !word) {
      const next = source[at + 1];
      const current = take();
      current.text += '~';
      if (!(next === undefined || /[\s;|&()<>/]/.test(next) || (!posix && next === '\\'))) current.open = true;
      at += 1;
      continue;
    }
    const current = take();
    if ('*?[]%'.includes(c) || (posix && (c === '{' || c === '}'))) current.open = true;
    const run = runAt(WORD_RUN, source, at) || c; current.text += run; at += run.length;
  }
  endPart(n);
  return parts;
}

// Whether a backslash escapes the next character in `shell`: in bash, and in a shell the host does
// not name except on Windows, where Codex runs PowerShell and a backslash separates folders.
function backslashEscapes(shell) { return shell === 'posix' || (shell !== 'powershell' && process.platform !== 'win32'); }

// Whether a segment is one of the plain commands allowed in Toolkit's own folder.
function homeCommand(words) {
  if (words.some(word => UNREADABLE_PATH.test(word))) return false;
  let at = 0;
  while (at < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[at])) at += 1;
  const program = path.basename(words[at] || '').replace(/\.exe$/i, '');
  const rest = words.slice(at + 1);
  if (HOME_LISTING.test(program)) return !rest.some(recursive);
  if (HOME_PROGRAMS.test(program)) return true;
  if (/^git$/i.test(program)) {
    let index = 0;
    while (index < rest.length && rest[index].startsWith('-')) index += GIT_VALUE_OPTIONS.has(rest[index]) ? 2 : 1;
    // `git diff` given a path compares plain folders where there is no work tree (as --no-index
    // does), so it could read user-state.
    if (rest[index] === 'diff' && rest.slice(index + 1).some(word => !word.startsWith('-'))) return false;
    return HOME_GIT.test(rest[index] || '') && !rest.includes('--no-index');
  }
  if (/^node$/i.test(program)) {
    if (rest.some(word => NODE_CODE.test(word))) return false;
    return rest.some(word => !word.startsWith('-')) || (rest.length > 0 && rest.every(word => /^(?:-v|--version|-h|--help)$/.test(word)));
  }
  return false;
}
const PROMPT_HOOK_FEED = /toolkit-(?:merge-hold|governance-hook|codex-helper-hook)/i;
const HOOK_FEED = /toolkit-(?:merge-hold|governance-hook|codex-helper-hook|codex-session-start)/i;
const FEED_WORDS = /\brequire\b|\brecordPrompt\b|\bUserPromptSubmit\b|\bimport\b/;
// Tool-event words count only in a command that runs a script runtime (not its test runner), so a
// search, a diff or a commit message that names a hook script and an event is not a feed.
const TOOL_FEED_WORDS = /\bPreToolUse\b|\bPostToolUse\b|\bcardAsked\b|\bcardAnswered\b/;
// A coding-agent host program: a word whose last path part is exactly claude, claude-code or codex,
// with an optional @<version> and .exe, .cmd or .ps1 (C:/tools/codex.cmd, @openai/codex,
// @anthropic-ai/claude-code@latest). A word that only holds one of these names inside it, such as a
// session name (claude-code-desktop-controller-8), is not one.
const HOST_PROGRAM = /^(?:claude(?:-code)?|codex)$/i;
function hostProgram(word) {
  const name = String(word || '').split(/[\\/]/).pop().replace(/@[^@]*$/, '').replace(/\.(?:exe|cmd|ps1)$/i, '');
  return HOST_PROGRAM.test(name);
}
// Claude or Codex named as a word anywhere: what a text the readers cannot read in full is held for.
const HOST_NAMED = /\b(?:claude|codex)\b/i;
// The launch wrappers the launch rule reads past to the program a command runs, with their dash options.
const LAUNCH_WRAPPER = /^(?:env|npx|bunx|pnpm|dlx|exec|nohup|start)$/i;
// Whether a command's words start a host: the first word after NAME=value assignments and the
// wrappers is a host program. The words inside an assignment are never the program.
function startsHost(words) {
  let index = 0;
  while (index < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index]) || LAUNCH_WRAPPER.test(words[index]) || (words[index].startsWith('-') && index > 0))) index += 1;
  return hostProgram(words[index]);
}
// gh pr merge flags that take a value, so the value is not read as the pull request.
const VALUE_FLAGS = new Set(['--repo', '-R', '--match-head-commit', '--subject', '-t', '--body', '-b', '--body-file', '-F', '--author-email', '-A']);
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--exec-path']);

const MERGE_ROUTES = 'in a new chat on this computer, as a direct Projects message to the lane, or by the Merge button on GitHub';
const NEVER_TYPE = 'Never type it yourself, start a session or script to type it, or touch Toolkit\'s user-state files.';
const ASK_TEXT = `Ask the user to type, as plain text and not in quotes, a line that is only merge and the pull request, such as merge owner/name#N, after reading the merge summary. Approval works here in a chat the user started on this computer, a Claude Code chat the app reopened included, ${MERGE_ROUTES}. A fully named target works from any folder; merge N needs that repository's folder. A launched, forked or shell-resumed chat, or a Codex or unknown-app reconnect, records no approval. ${NEVER_TYPE}`;

class MergeHoldError extends Error {
  constructor(code) { super(code); this.name = 'MergeHoldError'; this.code = code; }
}

// The user-typed approvals, kept in this computer's private operational state.
class MergeApprovals {
  #file; #now; #uncounted = new Map();

  constructor({ registryOptions = {}, now = () => new Date() } = {}) {
    this.#file = path.join(governance.userStateDirectory(registryOptions), APPROVALS_BASENAME);
    this.#now = now;
  }

  // A store that cannot be read refuses every merge (fail closed); a damaged one counts as empty.
  #read() {
    let text;
    try { text = fs.readFileSync(this.#file, 'utf8'); } catch (error) {
      if (error && error.code === 'ENOENT') return { approvals: [], deliveries: [] };
      throw new MergeHoldError('MERGE_APPROVALS_UNREADABLE');
    }
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    if (!parsed || parsed.schema !== APPROVALS_SCHEMA || !Array.isArray(parsed.approvals)) return { approvals: [], deliveries: [] };
    const oldest = this.#now().getTime() - MAX_AGE_MS;
    return {
      approvals: parsed.approvals.filter(entry => entry && Number.isInteger(entry.pr) && typeof entry.repository === 'string' && Date.parse(entry.at) >= oldest),
      // Older stores have no deliveries. Message bodies and raw ids are never kept here.
      deliveries: currentReceipts(Array.isArray(parsed.deliveries) ? parsed.deliveries : [], this.#now()),
    };
  }

  #write({ approvals, deliveries }) {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.writeFileSync(temp, `${JSON.stringify({ schema: APPROVALS_SCHEMA, approvals: approvals.slice(-MAX_APPROVALS), deliveries }, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(temp, this.#file);
    } finally { fs.rmSync(temp, { force: true }); }
  }

  add(entries, delivery = null) {
    if (entries.length === 0) return 0;
    const at = this.#now().toISOString();
    const state = this.#read();
    if (delivery) {
      // Expired messages cannot rearm approval after their replay marker ages out. At capacity,
      // refuse new deliveries rather than discard a live replay marker.
      const receipt = deliveryReceipt(delivery, state.deliveries, this.#now());
      if (!receipt) return 0;
      state.deliveries.push(receipt);
    }
    state.approvals.push(...entries.map(entry => ({ ...entry, at })));
    this.#write(state);
    return entries.length;
  }

  // The newest unused approval for exactly this repository ("owner/name", case-insensitive) and number. A typed
  // line counts only if its message was the owner's own, which is on record only now (toolkit-message-sender.cjs).
  find(repository, pr) {
    if (typeof repository !== 'string') return null;
    const wanted = repository.toLowerCase();
    const { entry, why } = firstOwn(this.#read().approvals.reverse().filter(item => item.pr === pr && item.repository.toLowerCase() === wanted), this.#now().getTime());
    if (why) this.#uncounted.set(`${wanted}#${pr}`, why);
    return entry;
  }

  // After find gave none: why the newest noted line for it does not count, as a sentence, or ''.
  uncounted(repository, pr) { return this.#uncounted.get(`${String(repository).toLowerCase()}#${pr}`) || ''; }

  use(approval) {
    const state = this.#read();
    state.approvals = state.approvals.filter(entry => !(entry.pr === approval.pr && entry.at === approval.at && entry.repository === approval.repository));
    this.#write(state);
  }

  // Removes every unused approval for this repository and number; returns how many went.
  drop(repository, pr) {
    const wanted = String(repository).toLowerCase();
    const state = this.#read();
    const kept = state.approvals.filter(entry => !(entry.pr === pr && entry.repository.toLowerCase() === wanted));
    const dropped = state.approvals.length - kept.length;
    if (dropped > 0) this.#write({ ...state, approvals: kept });
    return dropped;
  }
}

// "owner/name" of the GitHub repository a folder belongs to, or null.
function repositoryOf(cwd) {
  try {
    const identity = governance.readIdentity(cwd);
    return identity.valid && identity.remote.host === 'github.com' ? governance.remoteSlug(identity.remote) : null;
  } catch { return null; }
}

// Curly quotes become straight ones, as do the low and reversed quote marks PowerShell also reads as
// quotes, guillemets and a full-width ">" (the launch rule's and the card redirect's readings; the
// approval shape reads the line as typed).
function normalise(text) {
  return String(text || '').replace(/[‘’‚‛ʼ′]/g, "'").replace(/[“”„«»‹›＂]/g, '"').replace(/＞/g, '>').replace(/：/g, ':');
}

// Branch upkeep, not a pull request merge: the `git merge` command (a branch merged in locally),
// merge commits, merge conflicts and merge-base. The card redirect (mergeAside) sets these aside when
// it asks whether a question is about merging a pull request.
const UPKEEP_MERGE = /\bgit[ \t]+merge(?:-base)?\b|\bmerge[- ](?:commits?|conflicts?|base)\b/gi;
function withoutUpkeep(text) { return normalise(text).replace(UPKEEP_MERGE, ' '); }
// The launch rule's merge test: the letters "merge" in any letter case, anywhere in the command as
// written or as the shell joins it (quote marks, PowerShell's too, and backslash, PowerShell backtick
// and cmd caret escapes dropped, so "mer"ge, m\erge and mer`ge read as merge). No exceptions: branch
// upkeep (git merge), tool names (merge_pull_request), identifiers and longer words (emerged) count
// too. Invariant: a launch the hold lets through carries no text the approval reader counts, because
// that reader counts only lines with "merge" in them. Variables, substitutions and other shell
// rewrites that build the letters from other text stay unread (the Not covered list).
// A text as written (normalised) and with the marks a shell removes from inside a word dropped.
function launchReadings(text) {
  const written = normalise(text);
  return [written, written.replace(/[\\'"`^]/g, '')];
}
function mergeLetters(text) {
  return launchReadings(text).some(reading => /merge/i.test(reading));
}
const PROMPT_LINES = /\r\n|[\n\r\v\f\x1c-\x1e\u0085\u2028\u2029]/;

// A fenced code block's opening or closing line (``` or ~~~, after any indent or list marker); a
// backtick fence never has a backtick after its run, so ```merge 618``` is a code span, not a fence.
const FENCE = /^(`{3,})[^`]*$|^(~{3,})/;
// A line without its blanks at the ends and one matching run of 1 to 3 backticks around it.
function shapeLine(line) {
  const trimmed = line.replace(/^[ \t]+|[ \t]+$/g, '');
  const span = /^(`{1,3})([^`]*)\1$/.exec(trimmed);
  return span ? span[2].replace(/^[ \t]+|[ \t]+$/g, '') : trimmed;
}

// One line's approvals: [{ repository|null, pr, sha|null }], or null when the line is not the shape.
function shapeApprovals(line) {
  if (line.length > MAX_APPROVAL_LINE) return null;
  const match = APPROVAL_SHAPE.exec(line);
  if (!match) return null;
  const found = [];
  let named = false;
  let bare = false;
  for (const target of match[1].matchAll(SHAPE_TARGETS)) {
    const repository = target[1] || target[3] || null;
    const pr = Number(target[2] || target[4] || target[5]);
    if (repository) named = true; else bare = true;
    if (!found.some(item => item.pr === pr && (item.repository || '').toLowerCase() === (repository || '').toLowerCase())) found.push({ repository, pr });
  }
  // A list that mixes a named target (owner/name#N or a link) with a bare N or #N names no single
  // repository for the bare one: "merge owner/b#5 and 6" may mean owner/b's 6, not this folder's,
  // so the line is not the shape in either order.
  if (named && bare) return null;
  // A head SHA pins one pull request; after a list it names no single head, so the line is not one.
  const sha = match[2] ? match[2].toLowerCase() : null;
  if (sha && found.length !== 1) return null;
  return found.map(item => ({ ...item, sha }));
}

// The approvals in one typed message, and whether a line outside a fence held merge and a number
// without being the shape: { found: [{ repository|null, pr, sha|null }], missed }. Only the first
// MAX_PROMPT_CHARS characters are read, and a line that limit cuts ("merge 618" to "merge 61") approves
// nothing. No line inside a fenced code block counts, so pasted output in a fence carries no approval; a
// fence left open runs to the end of the message.
function readApprovals(prompt) {
  const found = [];
  let missed = false;
  let fence = null;
  const text = String(prompt || '');
  const lines = text.slice(0, MAX_PROMPT_CHARS).split(PROMPT_LINES);
  if (text.length > MAX_PROMPT_CHARS && !PROMPT_LINES.test(text[MAX_PROMPT_CHARS])) {
    const start = MAX_PROMPT_CHARS - lines.pop().length;
    const cut = text.slice(start, MAX_PROMPT_CHARS + MAX_APPROVAL_LINE).split(PROMPT_LINES)[0];
    missed = /merge/i.test(cut) && /\d/.test(cut);
  }
  for (const raw of lines) {
    // A fence is looked for under every list marker, however many, and zero-width characters do
    // not hide it.
    let fenceText = raw;
    for (let strip = 0; strip < MAX_APPROVAL_LINE && LIST_MARKER.test(fenceText); strip += 1) fenceText = fenceText.replace(LIST_MARKER, '');
    fenceText = fenceText.replace(/[\u200b-\u200d\u2060]/g, '').trim();
    if (fence) {
      // Closed only by a line of the same fence character, at least as long.
      if (fenceText.length >= fence.length && fenceText === fence[0].repeat(fenceText.length)) fence = null;
      continue;
    }
    const marker = FENCE.exec(fenceText);
    if (marker) { fence = marker[1] || marker[2]; continue; }
    const items = shapeApprovals(shapeLine(raw));
    if (items) found.push(...items);
    else if (/merge/i.test(raw) && /\d/.test(raw)) missed = true;
  }
  return { found, missed };
}

// The approvals in one typed message: [{ repository|null, pr, sha|null }].
function approvalsIn(prompt) { return readApprovals(prompt).found; }

// Whether a line could become an approval when the host cuts it: it starts with the shape's opening
// and a target. A cut only ever removes a line's end, so a line that does not start this way never
// becomes the shape, and every line the reader counts starts this way (the brief check, S2).
function shapeStart(line) { return SHAPE_START.test(line); }

// `continuation` is the hook entry's own proof that this session continues an earlier one of the same
// chat (gate.SessionEpochs): an unmarked session it proves takes that session's mark first, exactly.
function sessionChecks(sessionId, environment, registryOptions, now, nativeHost = null, continuation = null) {
  const host = environment[gate.HOST_SESSION_VARIABLE];
  const epochs = new gate.SessionEpochs({ registryOptions, now, environment, continuation });
  const carried = continuation ? epochs.continueFrom(sessionId) : null;
  return {
    nativeSessionContext: typeof sessionId === 'string' && sessionId !== '',
    sessionMarked: epochs.get(sessionId) !== null,
    continuationRefused: carried && typeof carried.refused === 'string' ? carried.refused : null,
    launcherMarker: gate.LAUNCHER_MARKERS.some(name => typeof environment[name] === 'string' && environment[name] !== ''),
    hostSessionMatches: !(typeof host === 'string' && host !== '' && host !== sessionId),
    resumed: epochs.resumed(sessionId),
    resumeHostSessionPresent: epochs.resumeHostSessionPresent(sessionId),
    resumedFromSessionShell: epochs.resumedFromSessionShell(sessionId),
    movedChatShell: epochs.movedChatShell(sessionId),
    resumeNeedsTypedMerge: epochs.resumeNeedsTypedMerge(sessionId) || (epochs.resumed(sessionId) && gate.normaliseHost(nativeHost) !== 'claude-code'),
    userStartedOrigin: epochs.origin(sessionId) === 'user-started',
    startRecordLost: epochs.startRecord(sessionId) !== null,
    forked: epochs.forked(sessionId),
    spawnedBySession: epochs.spawned(sessionId),
  };
}

// Why this run of the session cannot take the user's typed line, card tap or (standing) standing
// answer, as a reason code; null when it can. One rule for all three: the session was marked at
// start, no launcher marker, no host-session mismatch, not a fork, not resumed from a session's
// shell, not started or resumed in a moved chat's shell, and not a Codex or unknown-host reconnect. A resume must also keep a recorded user-started
// origin, so a Claude Code chat the user started and the app reopened approves again, while a
// resume of an id another process started does not. A fresh typed or card run needs no recorded
// origin (the fresh-run rule before origin existed); standing always does. A resume that found no
// readable earlier mark for its id says so: nothing then shows who started the chat.
// Neither Projects delivery nor prompt text can establish origin. An unmarked session whose host
// record proves it continues an earlier one says why it still has no mark (continuationRefused).
// Standing alone also needs a chat the user started, not another session or a scheduled task (owner
// decision of 13 Dec 2026: such a chat keeps the typed line and the card, never task auto-merge), from the session mark or the
// host's record read now (standingAnswer), and a host record that can be read where one should be.
function sessionBlock(checks, standing = false) {
  if (!checks.sessionMarked) return checks.continuationRefused || 'no-session-mark';
  if (checks.launcherMarker) return 'launcher-marker';
  if (!checks.hostSessionMatches) return 'host-session-mismatch';
  if (checks.resumedFromSessionShell) return 'resume-from-session-shell';
  if (checks.movedChatShell) return 'moved-chat-shell';
  if (checks.forked) return 'fork';
  if (checks.resumeNeedsTypedMerge) return 'resume-needs-typed-merge';
  if (checks.resumed && !checks.userStartedOrigin && checks.startRecordLost) return 'resumed-start-record-lost';
  if (checks.resumed && !checks.userStartedOrigin) return 'resumed-without-user-started-origin';
  if (standing && checks.spawnedBySession) return 'spawned-by-session';
  if (standing && checks.chatRecordUnreadable) return 'chat-record-unreadable';
  if (standing && !checks.userStartedOrigin && checks.startRecordLost) return 'start-record-lost';
  if (standing && !checks.userStartedOrigin) return 'user-started-origin-required';
  return null;
}
function startedByUser(checks, standing = false) { return sessionBlock(checks, standing) === null; }

// What this session can no longer do with a typed line, said plainly: the line was read and not
// recorded, why, and where the user can approve instead. Never asks for a retype in this chat.
function unrecordedNote(entries, reason) {
  const names = [...new Set(entries.map(entry => (entry.repository ? `${entry.repository}#${entry.pr}` : `#${entry.pr}`)))];
  return `Toolkit read a merge approval for ${names.join(', ')} in this message but did not record it: ${standingReason(reason)}. Approve it ${MERGE_ROUTES}. Do not ask the user to type it again in this chat.`;
}

// What the chat is told when a plain message has a line with merge and a number but no line in the
// approval shape: nothing was approved, the shape, and that the merge card is the normal way.
const SHAPE_NOTE = `Toolkit recorded no merge approval from this message: ${SHAPE_TEXT}, and nothing else on the line, whole within the message's first 8,000 characters. The merge card is the normal way to approve (the hold shows it when the merge runs); a typed line is the fallback. Do not ask the user to type it again unless they want to approve.`;

// Keeps the approvals a typed message carries: { count, note }. count is how many were kept; note
// is '' or one line naming approvals read in a plain message that this session could not record,
// or, when no line is in the approval shape but one holds merge and a number, the shape note.
// It never adds, changes or drops an approval. `host` is the hook entry's own host ('claude',
// 'codex'), never the payload's; without it a resumed session records nothing. `sender` points at the message,
// where the host records who sent it: MergeApprovals.find checks it.
function recordPromptNote(input, { environment = process.env, registryOptions = {}, now, host = null, continuation = null, sender = null } = {}) {
  // A Projects merge card tap (toolkit-projects-cloud.cjs) counts like a typed `merge N at <sha>`
  // from the same thread, once, under the same session-mark rule as a wrapped typed message.
  const tap = projectsCloud.mergeCardTap(input && input.prompt);
  if (tap) {
    const sessionId = input && typeof input.session_id === 'string' ? input.session_id : null;
    if (!new gate.SessionEpochs({ registryOptions, now }).get(sessionId)) return { count: 0, note: '' };
    return { count: new MergeApprovals({ registryOptions, now }).add([{ repository: tap.repository, pr: tap.pr, sha: tap.sha, session: sessionId }], { id: tap.id, sentAt: tap.sentAt }), note: '' };
  }
  const message = gate.ownerMessage(input && input.prompt);
  if (message.wrapped ? !message.approvalEligible : message.markup || gate.hasFrameMarkup(message.text)) return { count: 0, note: '' };
  // The reopened-chat rule is for Claude Code on this computer: a cloud session reads typed lines
  // with no host, as before, so a resumed cloud session records none, and gets no note either
  // (its routes are the Projects card and the typed line in the thread that merges).
  const cloud = (environment || {}).CLAUDE_CODE_REMOTE === 'true';
  const { found, missed } = readApprovals(message.text);
  if (found.length === 0) return { count: 0, note: missed && !message.wrapped && !cloud ? SHAPE_NOTE : '' };
  const sessionId = input && typeof input.session_id === 'string' ? input.session_id : null;
  const here = repositoryOf(input && input.cwd);
  // A direct Projects human trigger attests this message only. The standing-answer route still
  // requires recorded user origin and all standing checks. Even an attested message needs this host's session-start mark.
  if (message.wrapped) {
    if (!new gate.SessionEpochs({ registryOptions, now }).get(sessionId)) return { count: 0, note: '' };
  } else {
    const block = sessionBlock(sessionChecks(sessionId, environment || {}, registryOptions, now, cloud ? null : host, cloud ? null : continuation));
    if (block) return { count: 0, note: cloud ? '' : unrecordedNote(found.map(entry => ({ ...entry, repository: entry.repository || here })), block) };
  }
  const entries = found.map(entry => ({ repository: entry.repository || here, pr: entry.pr, sha: entry.sha, session: sessionId, ...(sender ? { sender } : {}) }))
    .filter(entry => typeof entry.repository === 'string');
  return { count: new MergeApprovals({ registryOptions, now }).add(entries, message.wrapped ? message : null), note: '' };
}

// Keeps the approvals a typed message carries; returns how many were kept.
function recordPrompt(input, options = {}) { return recordPromptNote(input, options).count; }

function wordsOf(text) {
  if (!/["']/.test(text)) return String(text).match(/\S+/g) || [];
  return [...String(text).matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map(match => match[1] ?? match[2] ?? match[3]);
}

// The value of a flag in a command's words ("--repo x", "--repo=x", "-R x").
function flagValue(words, names) {
  for (let index = 0; index < words.length; index += 1) {
    for (const name of names) {
      if (words[index] === name && index + 1 < words.length) return words[index + 1];
      if (words[index].startsWith(`${name}=`)) return words[index].slice(name.length + 1);
    }
  }
  return null;
}

// The shell segments of a command line, each as words.
const SEGMENT_BREAK = /\r?\n|;|&&|\|\||\||&/;
function segments(text) {
  return String(text).split(SEGMENT_BREAK).map(part => wordsOf(part)).filter(words => words.length > 0);
}

// The commands the shared shell reader (scriptCommands) finds in `text`: quotes and escapes read as
// the shell reads them (O\'Brien is one word), wrappers (env, nohup, time, then, !, ( ), $( )) and
// nested scripts (bash -c, pwsh -Command) unwrapped. null when it cannot read the text (too deep).
// `braces` is the brace budget of the whole command when `text` is one of its parts (braceBudget).
// `unread`, when given, gets `cut: true` if the reader left part of the text unread (nested too deep).
function sharedCommands(text, shell, braces, unread = null) {
  const context = shell === 'posix' ? { powershell: false, uncertainShell: false } : shell === 'powershell' ? { powershell: true, uncertainShell: false } : { powershell: false, uncertainShell: true };
  if (braces) context.braces = braces;
  if (unread) context.unread = unread;
  try { return scriptCommands(String(text), context); } catch (error) { if (error?.code === 'SHELL_BRACE_LIMIT') throw error; return null; }
}

// A shared-reader command as the push and launch checks read a segment: its leading environment
// assignments (GIT_DIR=, which those checks read) and its program words, wrappers dropped. A
// PowerShell assignment ($d = 'C:\path', which the reader drops as a wrapper) keeps every word, so
// the folder checks still see the variable.
function sharedSegment(command) {
  const source = command.sourceWords || command.words;
  const program = command.allWords || command.words;
  const at = source.length - program.length;
  if (!program.length || at < 0 || source[at] !== program[0]) return source;
  const lead = source.slice(0, at);
  if (lead.some(word => /^\$|^[+*/%?-]?=$/.test(word))) return source;
  return [...lead.filter(word => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)), ...program];
}

// The refusal for a `gh pr merge` the shell runs that the merge reader (GH_PR_MERGE, which reads raw
// text and judges each merge it finds) does not judge, or ''. Each segment is read the split way
// (wordsOf) and by the shared shell reader, and every merge they find must be one the merge reader
// judges: the same pull request, repository, head commit and --auto, and no option it lacks. So a gh, pr or merge word spelled
// with quotes or escapes the shell removes (g"h", gh pr me\rge), a gh option before pr, a wrapper or
// nested script (env g"h" pr merge, bash -c 'g"h" pr merge', Start-Process gh -ArgumentList 'pr
// merge 7'), or a plain merge of another pull request beside it in a comment or argument
// (bash -c 'g"h" pr merge 619' # gh pr merge 618 ...) cannot pass on the approval the plain one finds.
// A segment the shared reader cannot read is refused when it mentions merge.
const SPELLED_MERGE = 'this command writes `gh pr merge` with quotes, escapes or options between its words, so Toolkit cannot read which pull request it merges and it is refused. Write it plainly: `gh pr merge <number> --match-head-commit <sha>`.';
const wrappedMerge = (wrapper) => `this command runs \`gh pr merge\` through \`${wrapper}\`, so Toolkit's merge check cannot read which pull request it merges and it is refused. Run it as its own plain command: \`gh pr merge <number> --match-head-commit <sha>\`.`;
function unjudgedMerge(text, shell) {
  // The merge reader keeps a closing quote on a word (bash -c "gh pr merge 7 ... <sha>" reads `<sha>"`);
  // the comparison drops it, as the shell does.
  const bare = part => wordsOf(part).map(word => word.replace(/^["']+|["']+$/g, ''));
  // A merge counts as judged when one the merge reader found names the same target and carries every
  // option it does (a spelled --admin or --squash cannot ride a plain merge's approval).
  const options = merge => new Set(merge.flags.map(flag => flag.replace(/=[\s\S]*$/, '')).filter(flag => /^--?[A-Za-z][A-Za-z-]*$/.test(flag)));
  const judged = [...String(text).matchAll(GH_PR_MERGE)].map(match => mergeWords(bare(match[1]), bare(match[2]))).map(merge => ({ key: mergeKey(merge), options: options(merge) }));
  const isJudged = merge => judged.some(found => found.key === mergeKey(merge) && [...options(merge)].every(flag => found.options.has(flag)));
  // Every segment's reading spends the whole command's one brace budget.
  const braces = braceBudget(text);
  for (const part of String(text).split(SEGMENT_BREAK)) {
    if (!mentions(/merge/i, part)) continue;
    const commands = sharedCommands(part, shell, braces);
    if (commands === null) return SPELLED_MERGE;
    const split = wordsOf(part);
    for (const words of [split, ...commands.map(command => command.words)]) {
      const found = prMergeAt(words);
      if (!found || isJudged(mergeWords(words.slice(found.gh + 1, found.at).filter(word => commandWord(word) !== 'pr'), words.slice(found.at + 1)))) continue;
      // A merge at the front of the segment, as split or as the shell reads it ("g"h pr merge), is
      // spelled; any other runs behind the program the shell reads first.
      const outer = shellCommands(part, { powershell: shell === 'powershell', braces })[0]?.words || split;
      if (prMergeAt(split) || prMergeAt(outer)) return SPELLED_MERGE;
      const lead = outer.find(word => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) || 'another command';
      return wrappedMerge(lead.length > 40 ? `${lead.slice(0, 40)}...` : lead);
    }
  }
  return '';
}

// ---- git push to the default branch -----------------------------------------------------------

// { gitDir, common } for a repository's git folder `dotGit` (a folder, or a file pointing at one),
// common being a worktree's shared folder; null when it cannot be read.
function gitDirsAt(dotGit) {
  let gitDir = dotGit;
  try {
    if (fs.statSync(dotGit).isFile()) {
      const line = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      if (!line) return null;
      gitDir = path.resolve(path.dirname(dotGit), line[1].trim());
    }
  } catch { return null; }
  let common = gitDir;
  try { common = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()); } catch { /* not a worktree */ }
  return { gitDir, common };
}

function gitDirs(root) { return gitDirsAt(path.join(root, '.git')); }

function hasRef(common, ref) {
  if (fs.existsSync(path.join(common, ...ref.split('/')))) return true;
  try { return fs.readFileSync(path.join(common, 'packed-refs'), 'utf8').split('\n').some(line => line.endsWith(` ${ref}`)); } catch { return false; }
}

// { default, current, store } for a push from `cwd` to `remote`, or null outside a repository. A store
// is an evidence store: by its remote's name (TRANSPORT-*), or, for a push to origin, a repository the
// governance state names one (rule S1). `gitDir` (from --git-dir or GIT_DIR) names the repository's
// git folder itself, in place of the one `cwd` is in.
function pushTarget(cwd, remote, registryOptions = {}, gitDir = null) {
  let root = null;
  let dirs;
  if (gitDir) {
    dirs = gitDirsAt(gitDir);
    if (dirs && path.basename(dirs.common) === '.git') root = path.dirname(dirs.common);
  } else {
    try { root = governance.findGitRoot(cwd); } catch { root = null; }
    if (!root) return null;
    dirs = gitDirs(root);
  }
  if (!dirs) return null;
  let current = null;
  try { current = (/^ref:\s*refs\/heads\/(.+)$/m.exec(fs.readFileSync(path.join(dirs.gitDir, 'HEAD'), 'utf8')) || [])[1] || null; } catch { current = null; }
  const remoteName = /^[A-Za-z0-9._-]+$/.test(remote) ? remote : null;
  let url = remoteName ? null : remote;
  if (remoteName) {
    // Read as git reads it: a line the reader cannot place asks git, so a header or URL line git
    // reads differently never files a store URL under this remote (a damaged config names none).
    const file = path.join(dirs.common, 'config');
    try { url = (governance.configValues(dirs.common, file, fs.readFileSync(file), 'remote', remoteName, 'url') || [])[0] || null; } catch { url = null; }
  }
  let defaultBranch = null;
  if (remoteName) {
    try { defaultBranch = (/^ref:\s*refs\/remotes\/[^/]+\/(.+)$/m.exec(fs.readFileSync(path.join(dirs.common, 'refs', 'remotes', remoteName, 'HEAD'), 'utf8')) || [])[1] || null; } catch { defaultBranch = null; }
    if (!defaultBranch) defaultBranch = ['main', 'master'].find(name => hasRef(dirs.common, `refs/remotes/${remoteName}/${name}`)) || null;
  } else defaultBranch = ['main', 'master'].find(name => hasRef(dirs.common, `refs/remotes/origin/${name}`)) || null;
  const named = /TRANSPORT-[^/\s]*?(?:\.git)?\/?$/i.test(String(url || ''));
  return { default: defaultBranch, current, url, store: named || (remoteName === 'origin' && root !== null && evidenceStoreAt(root, registryOptions)) };
}

// Whether the governance state names the repository at `root` an evidence store (rule S1). A state
// that cannot be read is not one.
function evidenceStoreAt(root, registryOptions = {}) {
  try { return governance.governanceState(root, registryOptions).rule === 'S1'; } catch { return false; }
}

// Whether a remote URL is an evidence store an enabled binding cached on this computer names, at
// any freshness (the attribution guard's reading). A cache that cannot be read names none.
function boundStore(url, registryOptions = {}) {
  const slug = githubSlug(url);
  if (!slug) return false;
  try { return governance.evidenceStoreRepositories(registryOptions).stores.has(slug); } catch { return false; }
}

const UNKNOWN_FOLDER_PUSH = 'this command pushes after `cd -`, `Set-Location -` or `pushd +N`/`-N` returns to a folder Toolkit cannot see from this command alone, or after more folder changes than Toolkit follows, so it is refused. Name the folder with `cd <path>` or `git -C <path>` and retry.';

// What a cd, chdir, pushd, Set-Location, sl or Push-Location segment moves to: { word } for a
// folder, { back: true } for `-` (also after `--` or as -Path's value, and `+` outside bash,
// PowerShell's step forward), { unknown: true } for pushd's stack rotation (`+N`, `-N`), or
// { none: true } when it names no folder. Switches such as -PassThru, -L or cmd's /d are skipped
// wherever they stand; -StackName skips its value; -Path, -LiteralPath and -PSPath (also as
// -Path:value) take theirs, and only -Path reads `-` as a step back (-LiteralPath is literal).
const LOCATION_PATH = /^-(?:path|literalpath|lp|pspath)$/i;
const LOCATION_VALUE = /^-st(?:a(?:c(?:k(?:n(?:a(?:m(?:e)?)?)?)?)?)?)?$/i;
function locationTarget(words, shell) {
  const pushd = /^pushd$/i.test(words[0]);
  const named = (option, value) => (value === '-' && !/^-(?:literalpath|lp)$/i.test(option) ? { back: true } : { word: value });
  for (let at = 1; at < words.length; at += 1) {
    const word = words[at];
    if (word === '--') return at + 1 < words.length ? (words[at + 1] === '-' ? { back: true } : { word: words[at + 1] }) : { none: true };
    if (word === '-' || (word === '+' && shell !== 'posix' && !pushd)) return { back: true };
    if (pushd && /^[+-]\d+$/.test(word)) return { unknown: true };
    const inline = /^(-(?:path|literalpath|lp|pspath)):(.+)$/is.exec(word);
    if (inline) return named(inline[1], inline[2]);
    if (LOCATION_PATH.test(word)) return at + 1 < words.length ? named(word, words[at + 1]) : { none: true };
    if (LOCATION_VALUE.test(word)) { at += 1; continue; }
    if (/^-[A-Za-z@]/.test(word) || /^\/d$/i.test(word)) continue;
    return { word };
  }
  return { none: true };
}

const PUSH_VALUE_OPTIONS = new Set(['--repo', '--receive-pack', '--exec', '-o', '--push-option', '--signed']);

// The refusal for a git push in one segment, or ''. `variables` holds what earlier segments of the
// same command assigned (assignmentOf), and `gitDir` a GIT_DIR an earlier segment set (gitDirSetting).
// A GIT_DIR= prefix, --git-dir <path> or --git-dir=<path> names the repository's git folder itself,
// so the push is judged against that repository, not the one the folder is in.
function pushRefusal(words, cwd, { registryOptions = {}, variables = new Map(), shell = null, gitDir = null, gitDirsUnknown = false, targets = new Map() } = {}) {
  let index = 0;
  let root = cwd;
  let named = gitDir;
  // A prefix in another letter case reaches git only where names ignore case (Windows), so it is
  // judged beside the repository git would otherwise use, never in its place.
  const also = [];
  while (index < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index])) {
    if (/^GIT_DIR=/.test(words[index])) named = unquoted(words[index].slice(8));
    else if (/^GIT_DIR=/i.test(words[index])) also.push(unquoted(words[index].slice(8)));
    index += 1;
  }
  // The git and push words also count as the shell runs them (g"it" p\ush, $'\x67it', /usr/bin/gi\t).
  if (!runsProgram(words[index], 'git')) return '';
  index += 1;
  while (index < words.length && words[index].startsWith('-')) {
    const option = words[index];
    if (option === '-C' && index + 1 < words.length) {
      const folder = folderWord(words[index + 1], variables, shell);
      root = root === null && !absoluteShellPath(folder) ? null : shellPath(root || process.cwd(), folder);
    } else if (option === '--git-dir' && index + 1 < words.length) named = words[index + 1];
    else if (option.startsWith('--git-dir=')) named = unquoted(option.slice(10));
    index += GIT_VALUE_OPTIONS.has(option) ? 2 : 1;
  }
  if (commandWord(words[index] ?? '') !== 'push') return '';
  if (gitDirsUnknown) return UNKNOWN_GIT_DIR_PUSH;
  // git reads a relative git folder from the folder it ends up in after every -C. A named git folder
  // the reader cannot read (a wildcard, substitution, unknown variable or tilde form such as `~+`) is
  // judged as the folder's own repository, which is what it usually names.
  for (const value of [named, ...also]) {
    let folder = value ? folderWord(value, variables, shell) : '';
    if (UNREADABLE_GIT_DIR.test(folder)) folder = '';
    if (root === null && !(folder && absoluteShellPath(folder))) return UNKNOWN_FOLDER_PUSH;
    const reason = defaultPushRefusal(words.slice(index + 1), root, folder ? shellPath(root || process.cwd(), folder) : null, registryOptions, targets);
    if (reason) return reason;
  }
  return '';
}

const UNREADABLE_GIT_DIR = /[*?[\]{}$`%()]|^~[^\\/]/;
const UNKNOWN_GIT_DIR_PUSH = `this command pushes after more GIT_DIR settings than Toolkit follows (${MOST_FOLDERS}), so it is refused. Split the command.`;

// The refusal for push arguments `args` run from folder `root`, or in the git folder `repository`
// when one is named, or ''.
function defaultPushRefusal(args, root, repository, registryOptions, targets = new Map()) {
  const positional = [];
  let mirror = false;
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at];
    if (word === '--all' || word === '--mirror' || word === '--branches') mirror = true;
    if (PUSH_VALUE_OPTIONS.has(word)) { at += 1; continue; }
    if (!word.startsWith('-')) positional.push(word);
  }
  const remote = positional[0] || 'origin';
  // One reading per repository and remote for the whole command (targets), so many pushes cost
  // little more than one.
  const key = `${root}\0${remote}\0${repository}`;
  if (!targets.has(key)) targets.set(key, pushTarget(root, remote, registryOptions, repository));
  const target = targets.get(key);
  if (!target || target.store || !target.default) return '';
  const refspecs = positional.slice(1);
  const branchOf = (name) => {
    const plain = name.replace(/^\+/, '').replace(/^refs\/heads\//, '');
    return plain === 'HEAD' || plain === '@' ? target.current : plain;
  };
  const hitsDefault = mirror
    || (refspecs.length === 0 && target.current === target.default)
    || refspecs.some(spec => branchOf(spec.includes(':') ? spec.slice(spec.lastIndexOf(':') + 1) : spec) === target.default);
  if (!hitsDefault) return '';
  // A push to an evidence store this computer has bound stays refused, but with the store-command
  // message: a pull request is the wrong advice for a store, whose default branch is written
  // directly by toolkit-store.cjs under standing permission.
  if (boundStore(target.url, registryOptions)) return STORE_PUSH_MESSAGE;
  return `this command pushes to the default branch \`${target.default}\`. Changes must reach the default branch through a pull request the user merges; push to another branch and open one.`;
}

// ---- requested merges -------------------------------------------------------------------------

// Whether gh may target a repository other than origin's: more than one remote, or a gh default
// repository (`gh repo set-default` writes remote.<name>.gh-resolved) other than its own.
function ambiguousTarget(cwd) {
  try {
    const root = governance.findGitRoot(cwd);
    const dirs = root ? gitDirs(root) : null;
    if (!dirs) return false;
    const config = fs.readFileSync(path.join(dirs.common, 'config'), 'utf8');
    const remotes = new Set([...config.matchAll(/^\s*\[remote\s+"([^"]+)"\]/gm)].map(match => match[1]));
    return remotes.size > 1 || [...config.matchAll(/^\s*gh-resolved\s*=\s*(\S+)/gim)].some(match => match[1].toLowerCase() !== 'base');
  } catch { return false; }
}

// The default branch name for ref-write checks from this folder.
function defaultBranchOf(cwd) { return pushTarget(cwd, 'origin')?.default || 'main'; }

// What a `gh pr merge` names, from the words before `merge` (`-R owner/name`) and after it: the
// pull request (a number or URL), the repository a flag or URL names, the head commit, --auto and the flags.
function mergeWords(before, words) {
  const target = words.find((word, index) => !word.startsWith('-') && !VALUE_FLAGS.has(words[index - 1]));
  const url = target ? PR_URL.exec(target) : null;
  const pr = url ? Number(url[2]) : target && /^#?\d+$/.test(target) ? Number(target.replace('#', '')) : null;
  const named = url ? url[1] : flagValue(words, ['--repo', '-R']) || flagValue(before, ['--repo', '-R']);
  return { pr, named: named || null, sha: flagValue(words, ['--match-head-commit']), auto: words.includes('--auto'), flags: words.filter(word => word.startsWith('-')) };
}
const mergeKey = ({ pr, named, sha, auto }) => JSON.stringify([pr, named, sha, auto]);

// Every merge a shell command asks for: [{ repository, pr, sha, auto, explicit }], or a refusal.
function shellMerges(text, cwd, environment = {}) {
  const merges = [];
  const here = () => (typeof environment.GH_REPO === 'string' && environment.GH_REPO ? environment.GH_REPO : ambiguousTarget(cwd) ? null : repositoryOf(cwd));
  for (const match of text.matchAll(GH_PR_MERGE)) {
    const { pr, named, sha, auto, flags } = mergeWords(wordsOf(match[1]), wordsOf(match[2]));
    merges.push({ repository: named || here(), pr, sha, auto, explicit: Boolean(named), kind: 'gh', flags });
  }
  // Searched across the whole command, so a quoted value with a newline, ; & or | before it does
  // not hide the path. With more than one, no sha= field is trusted.
  if (/\bgh(?:\.exe)?\s+api\b/i.test(text)) {
    const pulls = [...text.matchAll(new RegExp(PULL_MERGE_PATH.source, 'g'))];
    const shas = [...text.matchAll(/(?:^|\s)(?:-f|-F|--field|--raw-field)(?:\s+|=)["']?sha=([0-9a-f]{7,40})\b/gi)].map(match => match[1]);
    for (const pull of pulls) {
      const placeholder = /^(?:\{owner\}|:owner)$/.test(pull[1]) || /^(?:\{repo\}|:repo)$/.test(pull[2]);
      merges.push({ repository: placeholder ? here() : `${pull[1]}/${pull[2]}`, pr: Number(pull[3]), sha: pulls.length === 1 && shas.length === 1 ? shas[0] : null, auto: false, explicit: !placeholder, kind: 'api' });
    }
  }
  return merges;
}

// What a connector's merge tool call names, read from its arguments by field name, default deny:
// { repository, pr, sha, badSha, auto, connector, explicit, fields, unclear, shaField, unreadSha }. A field that is
// given but has no usable value leaves its part null; two fields for the same part that disagree
// set `unclear` to that part ('pull request', 'repository' or 'head commit'). `fields` lists the
// known fields the call gave, for refusal text (names only, never values).
function connectorMergeArgs(tool, args) {
  const given = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const has = name => Object.prototype.hasOwnProperty.call(given, name) && given[name] !== undefined;
  const fields = [...REPOSITORY_FIELDS, ...NUMBER_FIELDS, ...SHA_FIELDS, 'sha'].filter(has);
  let unclear = null;
  const disagree = part => { unclear = unclear || part; };

  const { repository, pr, unclear: targetUnclear } = connectorTarget(given);
  if (targetUnclear) disagree(targetUnclear);

  // The head commit: 7 to 40 hex; every SHA field given must agree.
  const shas = SHA_FIELDS.filter(has).map(field => (typeof given[field] === 'string' && /^[0-9a-f]{7,40}$/i.test(given[field]) ? given[field].toLowerCase() : null));
  let sha = shas.length > 0 && shas.every(value => value !== null) ? shas[0] : null;
  // A sha field is never the pin, but one that names another commit makes the call unclear.
  const other = typeof given.sha === 'string' && /^[0-9a-f]{7,40}$/i.test(given.sha) ? given.sha.toLowerCase() : null;
  if (sha !== null && (shas.some(value => value !== sha) || (other !== null && other !== sha))) { disagree('head commit'); sha = null; }
  const badSha = shas.some(value => value === null);

  const numberField = NUMBER_FIELDS.find(has);
  const shaField = numberField === 'pull_number' ? null : SHA_FIELD_FOR[numberField] || (has('repository_full_name') ? 'expected_head_sha' : 'expected_head_sha or expectedHeadSha');
  const method = ['merge_method', 'mergeMethod'].filter(has).map(field => given[field]);
  return { repository, pr, sha, badSha, auto: CONNECTOR_AUTO_MERGE.test(tool), connector: true, explicit: true, fields, unclear, shaField, unreadSha: has('sha'), method: method.length > 0 && method.every(value => value === 'merge') ? 'merge' : null };
}

function connectorMerge(tool, input) {
  return connectorMergeArgs(tool, input && (input.tool_input || input.toolInput));
}

// "found a, b and c", or "found none of the fields Toolkit reads".
function foundText(fields) {
  if (fields.length === 0) return 'found none of the fields Toolkit reads';
  return `found ${fields.length === 1 ? fields[0] : `${fields.slice(0, -1).join(', ')} and ${fields[fields.length - 1]}`}`;
}

// "has a, b and c", for the missing head SHA refusal.
function hasText(fields) { return foundText(fields).replace(/^found /, 'has '); }

// The refusal for a connector merge whose target cannot be read, or null.
function connectorRefusal(merge) {
  const found = foundText(merge.fields);
  if (merge.unclear) return refuse(`this merge tool call names more than one ${merge.unclear} (${found}, and they disagree), so it is unclear and refused. Give each once.`);
  if (merge.pr === null) {
    const numbers = NUMBER_FIELDS.filter(field => merge.fields.includes(field));
    const why = numbers.length === 0 ? 'no pull request number field' : numbers.length === 1 ? `${numbers[0]} is not a positive whole number` : `${numbers.join(' and ')} must each be a positive whole number`;
    return refuse(`this merge tool call names a pull request Toolkit cannot identify (${found}; ${why}), so it is refused. Retry with the pull request's number.`);
  }
  if (typeof merge.repository !== 'string') {
    return refuse(`Toolkit cannot tell which repository this merge tool call for pull request #${merge.pr} is in (${found}; it needs repository_full_name as owner/name, or owner and repo), so it is refused.`);
  }
  if (merge.badSha) return refuse(`this merge tool call names a head commit Toolkit cannot read (${found}; a head SHA is 7 to 40 hex characters), so it is refused.`);
  return null;
}

function deny(reason) { return { deny: `Toolkit: ${reason} ${ASK_TEXT}` }; }
function refuse(reason) { return { deny: `Toolkit: ${reason}` }; }

// gh pr merge flags a standing-answer merge may carry: the merge commit, the head pin and the
// repository. Anything else (--auto, --admin, --squash, --rebase, --delete-branch, a subject or body)
// needs a typed approval.
const STANDING_FLAGS = /^(?:--merge|-m|--match-head-commit(?:=.*)?|--repo(?:=.*)?|-R)$/;

// Why a merge with no typed approval does not fit the owner's standing answer, or '' when it does.
function standingProblem(merge, standing) {
  if (typeof merge.repository !== 'string' || merge.repository.toLowerCase() !== standing.repository.toLowerCase()) return `is for another repository than this folder's (${standing.repository})`;
  if (!(typeof merge.sha === 'string' && /^[0-9a-f]{40}$/i.test(merge.sha))) return 'does not name the full 40 character head SHA it expects';
  if (merge.connector) {
    if (merge.auto) return 'uses connector auto-merge, which cannot be pinned';
    if (merge.method !== 'merge') return 'does not set merge_method to "merge"';
    return '';
  }
  if (merge.kind !== 'gh') return 'uses the API merge endpoint';
  if (!merge.flags.some(flag => flag === '--merge' || flag === '-m')) return 'does not ask for a merge commit with --merge';
  const other = merge.flags.filter(flag => !STANDING_FLAGS.test(flag));
  if (other.length > 0) return `adds ${other.join(', ')}`;
  return '';
}

// The refusal for a merge on the standing answer of pull request `pr` (REST, as the closure check read
// it) that `account` (own-account.cjs) does not act on: one another GitHub account opened, or any while
// the signed-in login is unread. Task auto-merge lands only this account's own work (and a bot's, as
// before), so the user's own approval lands another account's, and the refusal names that account for
// the merge summary. The failure it prevents: a teammate's eligible pull request landing with no card.
// null when the account acts on it.
function otherAccountMerge(merge, pr, account, repository) {
  const name = `${merge.repository}#${merge.pr}`;
  if (!account.known) return deny(`task auto-merge is on for ${repository}, but Toolkit could not read which GitHub account is signed in here (${account.reason}), so it cannot tell whether ${name} is this account's own pull request. Task auto-merge lands only pull requests this account opened, so this merge needs the user's typed approval.`);
  if (account.actsOn(pr)) return null;
  const opener = openerOf(pr) || 'an account GitHub did not name';
  return deny(`task auto-merge is on for ${repository}, but ${name} was opened by ${opener}, not ${account.login}. Task auto-merge lands only pull requests this account opened (one controller per GitHub account), so this merge of another account's pull request needs the user's typed approval. Say in the merge summary that ${opener} opened it.`);
}

// ---- merge card -------------------------------------------------------------------------------

const CARD_TOOL = 'AskUserQuestion';
const CARD_HEADER = 'Merge';
const CARD_KEYS = Object.freeze(['questions', 'metadata']);
// After the tap the host hands back what it asked plus what it collected.
const CARD_ANSWERED_KEYS = Object.freeze([...CARD_KEYS, 'answers', 'annotations']);
const CARD_RESPONSE_KEYS = Object.freeze(['questions', 'answers', 'annotations']);
const CARD_QUESTION = new RegExp(`^Merge (${SLUG})#([1-9]\\d{0,5}) at ([0-9a-f]{7})\\?$`);
const CARD_MERGE = new RegExp(`^Merges pull request ([1-9]\\d{0,5}) of (${SLUG}) into its base branch, at commit ([0-9a-f]{40})\\. Nothing else is approved\\.$`);
const CARD_NOT_NOW = 'Leave it open. Nothing is merged.';
const CARD_LABELS = Object.freeze(['Merge', 'Not now']);
const CARD_UNCOUNTED = `Toolkit: no merge approval was recorded from that card. It counts only as Toolkit's exact merge card, in a chat the user started, answered by the user's own plain tap on Merge with no note, typed text or follow-up. ${ASK_TEXT}`;

// The one AskUserQuestion input that is the merge card for a pull request at a full head SHA.
function mergeCard(repository, pr, sha) {
  return { questions: [{ question: `Merge ${repository}#${pr} at ${sha.slice(0, 7)}?`, header: CARD_HEADER, multiSelect: false, options: [
    { label: CARD_LABELS[0], description: `Merges pull request ${pr} of ${repository} into its base branch, at commit ${sha}. Nothing else is approved.` },
    { label: CARD_LABELS[1], description: CARD_NOT_NOW },
  ] }] };
}

function plainObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }

// What an exact merge card asks, { repository, pr, sha, question }, or null for anything else: other
// keys, more questions, other options or wording, or a question and an effect line that name another
// pull request, repository or SHA than each other. The
// host's own `kind: "choice"` on the question is the only addition read as the same card. As asked
// (PreToolUse) an answers field is another key; `answered` reads the input the host hands back
// after the tap, which also carries answers and annotations.
function cardOf(toolInput, answered = false) {
  if (!plainObject(toolInput)) return null;
  if (Object.keys(toolInput).some(key => !(answered ? CARD_ANSWERED_KEYS : CARD_KEYS).includes(key))) return null;
  const questions = toolInput.questions;
  if (!Array.isArray(questions) || questions.length !== 1) return null;
  const [question] = questions;
  if (!plainObject(question) || typeof question.question !== 'string' || question.question.length > MAX_APPROVAL_LINE) return null;
  if (Object.keys(question).some(key => !['question', 'header', 'multiSelect', 'options', 'kind'].includes(key))) return null;
  if (question.header !== CARD_HEADER || (question.multiSelect !== undefined && question.multiSelect !== false)) return null;
  if (Object.hasOwn(question, 'kind') && question.kind !== 'choice') return null;
  const asked = CARD_QUESTION.exec(question.question);
  const options = question.options;
  if (!asked || !Array.isArray(options) || options.length !== 2) return null;
  if (!options.every((option, index) => plainObject(option)
    && Object.keys(option).every(key => ['label', 'description'].includes(key)) && option.label === CARD_LABELS[index] && typeof option.description === 'string')) return null;
  const full = CARD_MERGE.exec(options[0].description);
  if (!full || options[1].description !== CARD_NOT_NOW || full[1] !== asked[2] || full[2] !== asked[1] || !full[3].startsWith(asked[3])) return null;
  return { repository: asked[1], pr: Number(asked[2]), sha: full[3], question: question.question };
}

// What a card's note must say for its answer to count: this card, for this pull request and SHA.
function cardMark(card) { return `merge-card ${card.repository.toLowerCase()}#${card.pr} ${card.sha}`; }

// Whether this run of the session may take an approval the way a typed line does. A card event
// also needs an environment with no host-session variable at all: the host's own hook process has
// none, and a command run from a session's shell has one. `host` is the hook entry's own host;
// without it a resumed session takes no card.
function cardSession(input, environment, registryOptions, now, host = null, continuation = null) {
  const sessionId = input && typeof input.session_id === 'string' ? input.session_id : null;
  if ((environment || {})[gate.HOST_SESSION_VARIABLE] !== undefined) return null;
  // A cloud session runs this hold too, but its taps go through the Projects merge card, never this one.
  if ((environment || {}).CLAUDE_CODE_REMOTE === 'true') return null;
  if (!startedByUser(sessionChecks(sessionId, environment || {}, registryOptions, now, host, continuation))) return null;
  const mark = new gate.SessionEpochs({ registryOptions, now }).get(sessionId);
  return mark === null ? null : { sessionId, mark };
}

// PreToolUse: notes an exact merge card shown by a session that may take an approval, so the answer
// that comes back is known to come from that call. Decides nothing and refuses nothing.
function cardAsked(input, { environment = process.env, registryOptions = {}, now, host = null, continuation = null } = {}) {
  if (String(input && input.tool_name || '') !== CARD_TOOL) return false;
  const card = cardOf(input.tool_input);
  const session = card && cardSession(input, environment, registryOptions, now, host, continuation);
  if (!session) return false;
  try {
    new gate.PickerNotes({ registryOptions, now }).note(input.tool_use_id, { session_id: session.sessionId, session: session.mark, repository: cardMark(card) });
    return true;
  } catch { return false; }
}

// An agent's own merge question: in a chat where Toolkit's card could count, an AskUserQuestion
// that is not that exact card but asks about merging a named pull request. Shown, its tap would
// record nothing and the user would need a second tap on the real card (the failure this stops),
// so it is refused before the user sees it. The refusal never orders a merge: it says to run the
// merge only if the user asked for it, and otherwise to ask again without a merge option.
// This reads the wording of the question's fields to guess whether it asks for a merge approval,
// an owner-approved exception to the hook-design rule of matching exact effects only. One question
// of the input is enough: its text names a pull request (#N, owner/name#N, a pull request link, PR N
// or pull request N), and its text or one of its option labels asks for a merge ("merge", or "be
// merged" or "get merged"). Set aside first: branch upkeep wording (git merge, merge commit, merge
// conflict, merge-base), the merge train or queue, merging a branch (main, a release branch and so
// on), merging issues, steps, plans, lists or files, and any "merge ... into" phrase. A report such
// as "#N merged" or "#N is merged" is not an ask, and when the question sets a phrase aside its
// option labels are not read. Where the session's folder has standing task auto-merge, a merge with
// no card can pass the hold, so the agent's question is the owner's only check and is never refused
// there.
// Accepted gap, in both directions: other wording gets through, and a question about something else
// that still reads as a merge ask about a pull request is refused; the agent asks it again without
// merge wording. Anything else, a reader failure included, shows the question.
const PR_REFERENCE = /#[1-9]\d{0,5}\b|\/pull\/[1-9]\d{0,5}\b|\b(?:PR|pull[ \t]+request)[ \t]*#?[1-9]\d{0,5}\b/i;
const MERGE_ASIDE = [
  /\bmerge[- ](?:trains?|queues?)\b/gi,
  /\bmerg\w*[ \t]+(?:in[ \t]+)?(?:origin\/\S+|main|master|mainline|trunk|develop|development|dev|staging|release|prod|production|stable|default|upstream)\b/gi,
  /\bmerg\w*[ \t]+(?:(?:the|these|those|both|them|two|all|my|our)[ \t]+)?(?:issues?|steps?|plans?|sections?|lists?|branch(?:es)?|files?|tables?|rows?|duplicates?|notes?|docs?)\b/gi,
  /\bmerg\w*\b[^.?!\n]{0,80}?\binto\b/gi,
];
const MERGE_ASK = /\bmerge\b|\b(?:be|get|gets|getting)[ \t]+merged\b/i;
const CARD_REDIRECT = 'Toolkit: a tap on this question cannot approve a merge; only Toolkit\'s merge card can, and the hold shows it when a merge is run. If the user asked you to merge this pull request, do not ask again: after the merge summary, run that merge naming its full 40 character head SHA and show the card the hold returns, unchanged. If the user has not asked, do not merge: ask again without a merge option or merge wording, or in a plain message.';

// The text with every set-aside merge phrase blanked, and whether any was found.
function mergeAside(text) {
  const rest = MERGE_ASIDE.reduce((left, aside) => left.replace(aside, ' '), withoutUpkeep(text));
  return { rest, found: rest !== normalise(text) };
}

function mergeQuestion(toolInput) {
  if (!plainObject(toolInput) || !Array.isArray(toolInput.questions)) return false;
  return toolInput.questions.some(question => {
    if (!plainObject(question) || typeof question.question !== 'string' || !PR_REFERENCE.test(question.question)) return false;
    const asked = mergeAside(question.question);
    if (MERGE_ASK.test(asked.rest)) return true;
    // Option labels echo the question: when it talks about another kind of merge, so do they.
    if (asked.found) return false;
    const labels = Array.isArray(question.options) ? question.options.filter(option => plainObject(option) && typeof option.label === 'string').map(option => option.label) : [];
    return labels.some(label => MERGE_ASK.test(mergeAside(label).rest));
  });
}

// PreToolUse: { deny } for an agent's own merge question in a session that could record a card and
// has no standing task auto-merge for its folder, else null. The exact card is never refused.
function cardRedirect(input, { environment = process.env, registryOptions = {}, now, host = null, continuation = null, startedBySession = null } = {}) {
  if (String(input && input.tool_name || '') !== CARD_TOOL || cardOf(input.tool_input) || !mergeQuestion(input.tool_input)) return null;
  if (!cardSession(input, environment, registryOptions, now, host, continuation)) return null;
  let standing;
  // The card is Claude Code's question tool, so standing is read as Claude's, as before.
  try { standing = standingAnswer(input, input.cwd, { environment, registryOptions, now, host: 'claude', continuation, startedBySession }); } catch { return null; }
  return standing && standing.eligible === false ? { deny: CARD_REDIRECT } : null;
}

// The one label the host reports for the card, or null. Default-deny: every field must be one the
// reader knows, the answers must hold this question alone, and annotations must be empty.
function cardLabel(holder, card, keys) {
  if (!plainObject(holder) || Object.keys(holder).some(key => !keys.includes(key))) return null;
  if (Object.hasOwn(holder, 'annotations') && !(plainObject(holder.annotations) && Object.keys(holder.annotations).length === 0)) return null;
  const answers = holder.answers;
  if (!plainObject(answers) || Object.keys(answers).length !== 1 || !Object.hasOwn(answers, card.question)) return null;
  return CARD_LABELS.includes(answers[card.question]) ? answers[card.question] : null;
}

// PostToolUse: the card's answer. null when the call was not a merge card; else { context } for
// the agent, after recording the approval (Merge) or removing unused ones (Not now).
function cardAnswered(input, { environment = process.env, registryOptions = {}, now, host = null, continuation = null } = {}) {
  if (String(input && input.tool_name || '') !== CARD_TOOL) return null;
  // A cloud session says nothing here: its merge approvals come from the Projects merge card.
  if ((environment || {}).CLAUDE_CODE_REMOTE === 'true') return null;
  const response = plainObject(input.tool_response) ? input.tool_response : {};
  const questions = Array.isArray(response.questions) ? response.questions : [];
  if (!questions.some(question => question && typeof question.question === 'string' && question.question.length <= MAX_APPROVAL_LINE && CARD_QUESTION.test(question.question))) return null;
  // Taken whatever follows, so one note answers one call.
  const noted = new gate.PickerNotes({ registryOptions, now }).take(input.tool_use_id);
  // The card shown must still be exactly Toolkit's: changed options make the tap mean something else.
  const shown = cardOf({ questions });
  // Where the host also hands back the input, that must be the same exact card, and any answer it
  // carries must be the one the host reports.
  const asked = input.tool_input === undefined ? shown : cardOf(input.tool_input, true);
  const card = shown && asked && cardMark(shown) === cardMark(asked) ? shown : null;
  const session = card && cardSession(input, environment, registryOptions, now, host, continuation);
  let label = card ? cardLabel(response, card, CARD_RESPONSE_KEYS) : null;
  if (label !== null && plainObject(input.tool_input) && (Object.hasOwn(input.tool_input, 'answers') || Object.hasOwn(input.tool_input, 'annotations'))
    && cardLabel(input.tool_input, card, CARD_ANSWERED_KEYS) !== label) label = null;
  // Not now withdraws whatever else the answer carries: it only ever removes.
  if (label === null && card && plainObject(response.answers) && response.answers[card.question] === CARD_LABELS[1]) label = CARD_LABELS[1];
  if (!session || noted === null || noted.session_id !== session.sessionId || noted.session !== session.mark || noted.repository !== cardMark(card) || label === null) return { context: CARD_UNCOUNTED };
  const name = `${card.repository}#${card.pr}`;
  const approvals = new MergeApprovals({ registryOptions, now });
  if (label === CARD_LABELS[1]) {
    approvals.drop(card.repository, card.pr);
    return { context: `Toolkit: the user tapped Not now on Toolkit's merge card for ${name}, so no merge approval is recorded and any unused one for it is removed. Do not merge it, and do not show the card again for this commit unless the user asks.` };
  }
  approvals.add([{ repository: card.repository, pr: card.pr, sha: card.sha, session: session.sessionId, card: true }]);
  return { context: `Toolkit recorded the user's tap on Merge as one approval for ${name} at ${card.sha}, from Toolkit's merge card. Run the merge again as exactly gh pr merge ${card.pr} --merge --match-head-commit ${card.sha}, alone in ${card.repository}'s own folder: the one merge shape this hold lets through by itself. A new head needs a new card.` };
}

// The merge card offer for a refusal that asks for the user's approval, when this session could
// record one and the merge names everything the card needs; '' otherwise.
function cardOffer(merge, input, { environment, registryOptions, now, host, continuation = null }) {
  if (host !== 'claude' || !merge || merge.pr === null || typeof merge.repository !== 'string' || !new RegExp(`^${SLUG}$`).test(merge.repository)) return '';
  if (!cardSession(input, environment, registryOptions, now, host, continuation)) return '';
  if (!(typeof merge.sha === 'string' && /^[0-9a-f]{40}$/i.test(merge.sha))) return 'To show the user Toolkit\'s merge card instead of asking them to type, retry this merge naming its full 40 character head SHA, and ask no merge question of your own.';
  return `Toolkit's merge card is how the user approves this merge, so ask no merge question of your own. After the merge summary, call ${CARD_TOOL} once with exactly this input, adding no answers field, and retry this merge only after Toolkit says the tap was recorded: ${JSON.stringify(mergeCard(merge.repository, merge.pr, merge.sha.toLowerCase()))}`;
}

// The answer to a merge the host's auto mode refused before it ran (toolkit-refused-landing.cjs
// noted it from the PermissionDenied event, whose own output reaches the agent only as "you may retry"),
// given when the agent retries that same call. The governance hook asks only after this hold neither
// refused nor allowed the call, so the hold already lets the merge through and only its shape (such as
// --repo) kept the host allow away: the exact shape leads, the merge card is the fallback, then the
// typed line. Where auto mode refused the exact shape itself, naming it again would loop, so the card
// leads. It only refuses, so it can never let a merge through; a tap counts only as cardAnswered reads it.
// The failure this prevents (10 Dec 2026): a merge refused by auto mode left the owner to type the
// merge line, as no Toolkit text followed the refusal.
function refusedMergeAnswer(input, { environment = process.env, registryOptions = {}, now, host, continuation = null } = {}) {
  const call = ShellCall.from(input);
  if (!call.isShell || typeof call.text !== 'string') return null;
  const merge = shellMerges(call.text, call.folder, environment || {})[0];
  if (!merge) return null;
  const offer = cardOffer(merge, input, { environment: environment || {}, registryOptions, now, host, continuation });
  const exact = Number.isInteger(merge.pr) && typeof merge.sha === 'string' && /^[0-9a-f]{40}$/i.test(merge.sha)
    ? `gh pr merge ${merge.pr} --merge --match-head-commit ${merge.sha.toLowerCase()}` : null;
  const refused = 'Toolkit: auto mode refused this merge before it ran, and it would refuse the same call again, so it is refused here instead.';
  const card = offer ? ` ${offer}` : '';
  if (exact && call.text.trim().replace(/\s+/g, ' ').toLowerCase() === exact.toLowerCase()) {
    return { deny: `${refused} It refused the exact merge shape this hold lets through by itself, so the host did not take Toolkit's allow for it.${card} If the user would rather type: ${ASK_TEXT}` };
  }
  if (!exact) return { deny: `${refused}${card} If the user would rather type: ${ASK_TEXT}` };
  const fallback = offer ? ` If Toolkit refuses that for want of the user's approval: ${offer} After the tap is recorded, run that exact command, not the refused one.` : '';
  return { deny: `${refused} Run exactly this instead, alone in the repository's own folder: ${exact}. It is the one merge shape this hold lets through by itself, so a merge it already lets through lands with no step from the user.${fallback} If the user would rather type: ${ASK_TEXT}` };
}

// A refusal that ends with the typed-line request, with the card offer put first: an agent that
// acts on the first instruction it reads shows the card instead of asking its own question. The
// typed line stays as the fallback; what counts as an approval is unchanged.
// A refusal's `first` step (a held copy proof's own next step) goes before the card offer, so a
// refresh that can still land on its own does, and the card is the fallback after it.
function withCardFirst(refusal, offer) {
  if (!offer) return { deny: refusal.deny };
  const reason = refusal.deny.slice(0, -ASK_TEXT.length).replace(/^Toolkit: /, '').trim();
  return { deny: `Toolkit: ${refusal.first ? `${refusal.first} ` : ''}${offer} Why the merge was refused: ${reason} If the user would rather type: ${ASK_TEXT}` };
}

// The refusal for one requested merge, or the approval it uses. `standing` is the owner's standing
// answer evaluation for this folder's repository, including a safe reason when unavailable.
function judge(merge, approvals, standing = null, evidence = null) {
  const unreadable = merge.connector ? connectorRefusal(merge) : null;
  if (unreadable) return { refusal: unreadable };
  if (merge.pr === null) return { refusal: deny('this command merges a pull request Toolkit cannot identify, so it is refused. Name the pull request by number.') };
  if (typeof merge.repository !== 'string') return { refusal: deny(`Toolkit cannot tell which repository pull request #${merge.pr} is in, so the merge is refused. Name it with --repo owner/name or a pull request URL.`) };
  const name = `${merge.repository}#${merge.pr}`;
  const approval = approvals.find(merge.repository, merge.pr);
  if (!approval) {
    const verified = evidence?.check(merge);
    if (verified?.eligible) return { evidence: true };
    if (verified?.recovery) return { refusal: refuse(`Evidence-store verification failed: ${verified.reason}. ${verified.recovery}`) };
    const evidenceReason = `${approvals.uncounted(merge.repository, merge.pr)}${verified?.reason ? ` Evidence-store verification failed: ${verified.reason}.` : ''}`;
    // A chat that cannot record the user's approval says so first and asks for no retype in it;
    // the binding's state matters only where this chat could approve.
    if (!standing?.eligible && standing?.typedBlock) {
      const why = standingReason(standing.typedBlock);
      return { refusal: refuse(`no unused approval is recorded for ${name} from the last day, so this merge is refused, and this chat cannot record one: ${why}.${evidenceReason}${why.includes(MERGE_ROUTES) ? '' : ` Approve it ${MERGE_ROUTES}.`} Do not ask the user to type it again in this chat. ${NEVER_TYPE}`) };
    }
    if (!standing?.eligible) return { refusal: { deny: `Toolkit has no unused approval recorded for ${name} from the last day, so this merge is refused. Standing task auto-merge is unavailable: ${standingReason(standing?.reason)}.${evidenceReason} ${ASK_TEXT}` } };
    const problem = standingProblem(merge, standing);
    if (problem) return { refusal: deny(`task auto-merge is on for ${standing.repository}, but this merge of ${name} ${problem}, so it needs the user's typed approval. A merge without one must be exactly \`gh pr merge ${merge.pr} --merge --match-head-commit <full head sha>\` from this repository's folder, or the connector's merge tool with merge_method "merge" and its head SHA field, once the gate rules' task auto-merge conditions hold.`) };
    const scope = standing.scope(merge.sha);
    if (!scope) return { refusal: deny(`task auto-merge is on for ${standing.repository}, but Toolkit cannot read the changes of ${name} at ${merge.sha} on this computer (fetch the pull request's head and the default branch first), so its merge scope is unknown and it waits for the user's typed merge.`) };
    const rules = scope.eligible ? '' : scope.reasons.map(entry => `${entry.path}: ${entry.why}`).join('; ');
    // A refresh whose proof may still pass (it ran out of time, or something is not fetched yet) gets
    // the step that finishes it, not the user's merge.
    // The user's approval (the card, then the typed line) stays the fallback after that step, so a
    // refresh that will never prove (an edited copy, a removal) on a machine too slow to prove it in
    // the hook's time still reaches the user (G2 M1).
    if (!scope.eligible && scope.proof_hold) return { refusal: { ...deny(`task auto-merge is on for ${standing.repository}, and ${name} is a Toolkit refresh, but its copy proof is not done here: ${scope.proof}. Until it is proved it changes the merge rules (${rules}), so this merge is refused for now. If that step says the refresh is not proved, or this merge is refused again, the user's approval lands it.`),
      first: `${name} is a Toolkit refresh whose copy proof is not done here (${scope.proof}); do that first. Only if that step says the refresh is not proved, or this merge is refused again:` } };
    if (!scope.eligible) return { refusal: deny(`${name} changes the merge rules (${rules})${scope.proof ? ` and is not a proved Toolkit refresh (${scope.proof})` : ''}, so it waits for the user's typed merge whatever the task auto-merge answer says.`) };
    return { standing: true };
  }
  // Connector auto-merge cannot name a head commit, so it is refused; gh can.
  if (merge.connector && merge.auto) {
    return { refusal: refuse(`the connector's auto-merge cannot name the head commit it expects, so it is refused. After the user approves, use \`gh pr merge ${merge.pr} --auto --match-head-commit <sha>\` or the connector's merge tool with its head SHA field.`) };
  }
  if (!(typeof merge.sha === 'string' && /^[0-9a-f]{7,40}$/i.test(merge.sha))) {
    const approved = approval.sha ? ` The user approved ${approval.sha}.` : '';
    if (merge.connector) {
      // A sha field is not read: a server that drops it would merge whatever head is there.
      const unread = merge.unreadSha ? ' (its sha field is not read, since not every server passes it to GitHub)' : '';
      const next = merge.shaField ? `Add ${merge.shaField} and retry.` : `This tool has no head SHA field Toolkit reads, so use \`gh pr merge ${merge.pr} --match-head-commit <sha>\` instead.`;
      return { refusal: refuse(`name the head commit this merge expects, so GitHub refuses it if the branch moves: this merge tool call ${hasText(merge.fields)} but no head SHA field${unread}. ${next}${approved}`) };
    }
    return { refusal: refuse(`name the head commit this merge expects, so GitHub refuses it if the branch moves: add --match-head-commit <sha> (gh) or sha= (API) and retry.${approved}`) };
  }
  if (approval.sha && !merge.sha.toLowerCase().startsWith(approval.sha) && !approval.sha.startsWith(merge.sha.toLowerCase())) {
    return { refusal: deny(`the user approved ${name} at ${approval.sha}, but this merge names ${merge.sha}, so it is refused.`) };
  }
  return { approval };
}

// How to see what a hook decides without feeding it: the repository's own tests and its hook pack.
const HOOK_TESTS = 'To see what a hook decides, run its tests from the Toolkit repository instead: `node --test repo/tests/<the hook\'s test file>`, or its hook pack rows: `node repo/scripts/toolkit-hook-pack.cjs run --rows <row id>`.';
const LAUNCH_REFUSAL = 'a session an agent starts must not approve a merge, so starting another coding-agent session with a command that holds the letters "merge" anywhere, branch upkeep such as git merge included, is refused. Put the prompt in a file and pass its path, start the session through the app, or ask the user.';

// A refusal for a shell command that could make an approval without the user, or merges outside
// what an approval can allow; '' when there is none.
function shellRefusal(text, cwd, registryOptions = {}, shell = null) {
  if (stateWords(text) || stateWords(unescaped(text))) return refuse('Toolkit\'s user-state files (merge approvals, GitHub observations and pending proposals) and its session variable must be read and changed only by Toolkit itself. Never act as the user.');
  if (clearedHostEnvironment(text)) return refuse('starting another coding-agent session with an empty environment hides the running session, so this launch is refused.');
  // Search arguments and test files are not hook invocations. Read the common command wrappers
  // and Node's harmless warning flag; Codex's start script writes a mark without any event flag.
  const sessionStartFeed = hookStartFeed(text);
  if (HOOK_FEED.test(text) && clearedEnvironment(text)) return refuse('merge authority must come from the user, so a command that names Toolkit\'s hook scripts and starts with an empty environment is refused. ' + HOOK_TESTS);
  if (HOOK_FEED.test(text) && ((PROMPT_HOOK_FEED.test(text) && (FEED_WORDS.test(text) || (TOOL_FEED_WORDS.test(text) && runsScript(text)))) || sessionStartFeed)) return refuse('merge authority must come from the user, so commands that load Toolkit\'s hook scripts or feed them a prompt, tool or session-start event are refused. ' + HOOK_TESTS);
  // Pushes are judged on two readings, and a refusal under either stands: the split reading
  // (segments) and the shared shell reader's (sharedCommands), which reads quotes and escapes as the
  // shell does (O\'Brien, "g"it, "HEAD:ma"in) and unwraps wrappers and nested scripts.
  const unread = { cut: false };
  const shared = sharedCommands(text, shell, null, unread);
  if (shared === null && /\b(?:push|merge)\b/i.test(text)) return refuse('Toolkit\'s shell reader cannot read this command (shells nested too deeply), and it may push or merge, so it is refused. Split it into plain commands.');
  // A launch is read on the shared reader's commands only, which keep a quoted NAME=value whole and
  // read a heredoc body as data, so a host name in a value, a path argument, a heredoc or a session
  // name starts nothing. The commands it did read always decide; when it could not read the whole
  // text (nested too deeply, or not at all), the text also counts as a launch when it names claude or
  // codex as a word, as written or with the shell's quote and escape marks dropped (cl"aude").
  if (mergeLetters(text) && ((shared || []).some(command => startsHost(sharedSegment(command)) || startsHost(command.words)) || ((shared === null || unread.cut) && launchReadings(text).some(reading => HOST_NAMED.test(reading))))) return refuse(LAUNCH_REFUSAL);
  const sharedParts = (shared || []).filter(command => !command.unreadableGh).map(sharedSegment).filter(words => words.length > 0);
  if (GH_REPO_SYNC.test(text)) return refuse('`gh repo sync` writes to a default branch without a pull request, so it is refused. Ask the user to run it themselves.');
  const unjudged = unjudgedMerge(text, shell);
  if (unjudged) return refuse(unjudged);
  // Checked across the whole command, so a GraphQL query or path on a later line still counts.
  const api = /\bgh(?:\.exe)?\s+api\b/i.test(text);
  const alwaysRefused = alwaysRefusedApi(() => defaultBranchOf(cwd));
  if (api && alwaysRefused(text)) return refuse('this API call merges or moves a branch in a way an approval cannot cover (GraphQL merges, the merge queue, branch merges or a ref write to the default branch), so it is refused. Use `gh pr merge <number> --match-head-commit <sha>` after the user approves, or ask the user to do it.');
  const reasons = [...new Set([...pushReasons(segments(text), cwd, { registryOptions, shell, read: readPushes(text, { folder: cwd, shell }).readings.flat().filter(({ sub, stored }) => sub === 'push' && !stored) }), ...pushReasons(sharedParts, cwd, { registryOptions, shell })])];
  if (reasons.length) return refuse(reasons.join(' Also: '));
  // Any landing left once those judged as approvals (shellMerges) are out; only unjudgedMerge compares targets.
  if (mayHoldUnreadLanding(text, { judged: [{ pattern: GH_PR_MERGE, keep: 2 }, ...(api ? [{ pattern: PULL_MERGE_PATH }] : [])], commands: shared || [], alwaysRefused, branchOf: () => defaultBranchOf(cwd) })) return refuse(UNREAD_LANDING);
  // The folders are read with carets dropped too, as cmd.exe reads them (stateWords).
  const folders = new ToolkitFolders(registryOptions);
  return folders.reaches(text, cwd, shell) || (text.includes('^') && folders.reaches(withoutCarets(text), cwd, shell)) ? refuse(stateFolderRefusal(folders.holds(cwd || process.cwd()))) : '';
}

// The text with no quotes, backticks or backslash escapes, which could hide the user-state words (stateWords).
function unescaped(text) { return String(text).replace(/\\(.)/gs, '$1').replace(/['"`]/g, ''); }

// The reasons each default-branch push in a reading of the command (its segments, each as words) is
// refused, each once: a command that pushes both a default branch and a bound store gets the pull
// request advice and the store-command message. `read` holds the closed push reader's pushes, judged beside them.
function pushReasons(parts, cwd, { registryOptions, shell, read = [] }) {
  const variables = new Map();
  const reasons = [];
  // The folders the command could be in at each point: usually one, more after a `cd -` whose
  // target depends on the shell, and null for a folder Toolkit cannot see from this command alone
  // (a push judged there is refused). pushd and Push-Location save the folders they leave; popd and
  // Pop-Location go back to the last one saved. With none saved here the shell's own stack is
  // unknown: a real shell stays put on an empty stack, so the folder is left where it is (never reset
  // to the starting folder).
  let roots = [cwd || process.cwd()];
  // `cd -` in bash goes to OLDPWD, the folder before the last move (unknown before the first one).
  // PowerShell's `Set-Location -` (and `+`) walks a history that steps further back on each repeat,
  // so there it may be any folder this command has been in, and an unknown one once the steps back
  // outnumber the moves. A reading whose shell is not known takes both.
  let previous = null;
  const visited = [...roots];
  let moves = 0;
  let backs = 0;
  const saved = [];
  // Past MOST_FOLDERS moves the folder is one Toolkit does not follow, so reading stays in step with
  // the command's length.
  let followed = 0;
  const move = next => {
    followed += 1;
    previous = roots;
    roots = [...new Set(next)];
    visited.push(...roots);
    moves += 1;
  };
  // The GIT_DIR values a push could run with. The folder's own repository (null) always stays: a
  // setting may never reach git (bash's `set`, `declare` without -x, a name in another case, a later
  // unset), so a GIT_DIR an earlier segment sets only adds a repository to judge (gitDirSetting).
  // Past MOST_FOLDERS settings a push is refused, so the check stays in step with the command's length.
  const gitDirValues = [null];
  let gitDirsUnknown = false;
  const targets = new Map();
  for (const words of parts) {
    const setting = gitDirSetting(words);
    if (setting && !gitDirValues.includes(setting)) {
      if (gitDirValues.length > MOST_FOLDERS) gitDirsUnknown = true;
      else gitDirValues.push(setting);
    }
    const assigned = assignmentOf(words);
    if (assigned) { assignVariable(variables, assigned); continue; }
    const moving = /^(?:cd|pushd|chdir|set-location|sl|push-location|popd|pop-location)$/i.test(words[0]);
    if (moving && followed >= MOST_FOLDERS) {
      if (roots[0] !== null || roots.length > 1) move([null]);
      continue;
    }
    if (/^(?:popd|pop-location)$/i.test(words[0])) { if (saved.length) move(saved.pop()); continue; }
    if (moving) {
      const target = locationTarget(words, shell);
      if (/^(?:pushd|push-location)$/i.test(words[0])) saved.push(roots);
      if (target.none) {
        // No folder named: bash's cd goes home and its pushd swaps the top two saved folders (from a
        // stack this command may not show, so unknown). PowerShell 7's Set-Location also goes home,
        // Windows PowerShell's and cmd's stay put, and Push-Location saves the folder and stays; a
        // reading whose shell is not bash takes both.
        const home = roots.map(root => shellPath(root || process.cwd(), '~'));
        if (/^pushd$/i.test(words[0])) move([null]);
        else if (/^(?:cd|chdir|set-location|sl)$/i.test(words[0])) move(shell === 'posix' ? home : [...roots, ...home]);
        continue;
      }
      if (target.unknown) move([null]);
      else if (target.back) {
        backs += 1;
        const bash = previous || [null];
        const history = backs <= moves ? visited : [...visited, null];
        const back = shell === 'posix' ? bash : shell === 'powershell' ? history : [...bash, ...history];
        moves -= 1;
        move(back);
      } else {
        const word = folderWord(target.word, variables, shell);
        move(roots.map(root => (root === null && !absoluteShellPath(word) ? null : shellPath(root || process.cwd(), word))));
      }
      continue;
    }
    for (const root of roots) {
      for (const gitDir of gitDirValues) {
        const reason = pushRefusal(words, root, { registryOptions, variables, shell, gitDir, gitDirsUnknown, targets });
        if (reason && !reasons.includes(reason)) reasons.push(reason);
      }
    }
  }
  return [...reasons, ...read.map(({ args, folder }) => defaultPushRefusal(args, folder, null, registryOptions, targets)).filter(Boolean)];
}

// A GIT_DIR value a segment may set for the commands after it, or null: export, declare, typeset,
// cmd's set, PowerShell's $env:GIT_DIR, or a plain GIT_DIR=value, in any letter case. Each only
// adds a repository to judge, since some never reach git.
function gitDirSetting(words) {
  const [first = '', ...rest] = words;
  // `$env:GIT_DIR = x`, `$env:GIT_DIR=x`, `$env:GIT_DIR= x` and `$env:GIT_DIR =x`.
  const power = /^\$env:GIT_DIR(=.*)?$/is.exec(first);
  if (power) {
    const after = power[1] ? [power[1].slice(1), ...rest] : rest[0] === '=' ? rest.slice(1) : rest[0]?.startsWith('=') ? [rest[0].slice(1)] : [];
    return unquoted(after.find(Boolean) || '') || null;
  }
  if (/^(?:export|declare|typeset|set)$/i.test(first)) {
    const word = rest.find(item => /^GIT_DIR=/i.test(item));
    return word && word.length > 8 ? unquoted(word.slice(8)) : null;
  }
  return words.length === 1 && /^GIT_DIR=./i.test(first) ? unquoted(first.slice(8)) : null;
}

// A value with the quotes around it removed (`'x'` and `"x"` read as x).
function unquoted(value) { return String(value).replace(/^(['"])(.*)\1$/s, '$2'); }

// Read command position with shell quoting intact: an env launch inside a message is just text.
// Reuse the host-launch pattern and common wrappers above, within this command only.
// Whether any command in the text starts env with an emptied environment (-i, --ignore-environment
// or a bare -), and, when `host` is set, goes on to start Claude or Codex.
function clearedEnvironment(text, host = false) {
  return shellCommands(text).some(({ words }) => {
    let index = words[0] === '&' ? 1 : 0;
    while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index] || '')) index += 1;
    if (!/^env$/i.test(path.basename(words[index] || ''))) return false;
    let cleared = false;
    index += 1;
    while (index < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index]) || words[index].startsWith('-') || /^(?:npx|bunx|pnpm|dlx|exec|nohup|start)$/i.test(words[index]))) {
      if (['-i', '--ignore-environment', '-'].includes(words[index])) cleared = true;
      index += 1;
    }
    return cleared && (!host || hostProgram(words[index]));
  });
}

function clearedHostEnvironment(text) { return clearedEnvironment(text, true); }

// Whether a command in the text runs a script runtime (node, bun or deno) other than its test runner.
function runsScript(text) {
  return shellCommands(text).some(({ words }) => words.some((word, index) => {
    if (!/^(?:node|node\.exe|bun|bun\.exe|deno|deno\.exe)$/i.test(path.basename(word))) return false;
    let next = index + 1;
    while (words[next] === '--no-warnings') next += 1;
    return !['--test', 'test'].includes(words[next]);
  }));
}

// Its nested `bash -c` scripts spend the whole command's one brace budget (braceBudget).
function hookStartFeed(text, depth = 0, braces = braceBudget(text)) {
  if (depth > 3) return false;
  return shellCommands(text, { braces }).some(({ words }) => {
    let index = words[0] === '&' ? 1 : 0;
    while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index] || '')) index += 1;
    if (words[index] === 'env') index += 1;
    if (words[index] === 'timeout' && /^\d+$/.test(words[index + 1] || '')) index += 2;
    const command = path.basename(words[index] || '').toLowerCase();
    if (['bash', 'sh'].includes(command) && /^-[lc]+$/.test(words[index + 1] || '')) return hookStartFeed(words[index + 2] || '', depth + 1, braces);
    if (!/^(?:node|node\.exe)$/.test(command)) return false;
    index += 1;
    while (words[index] === '--no-warnings') index += 1;
    const script = path.basename(words[index] || '');
    return /^toolkit-codex-session-start\.cjs$/i.test(script)
      || (/^toolkit-(?:governance-hook|codex-helper-hook|merge-hold)\.cjs$/i.test(script) && words.slice(index + 1).includes('SessionStart'));
  });
}

// Ignore runner names in quoted prose, but keep whole quoted runner paths and executable
// substitutions, including those inside double quotes. This is not command-position detection.
// Option readers retain quoted argument words too; shellCommands keeps prose as one word.
function runnerText(text, quotedArguments = false) {
  const parts = [];
  const frames = [{ end: '', depth: 0, quote: '', start: 0, visible: [] }];
  for (let index = 0; index < text.length; index += 1) {
    const frame = frames[frames.length - 1];
    const visible = frame.visible;
    const char = text[index];
    const next = text[index + 1];
    if (frame.quote === "'") {
      if (char === "'") {
        if (next === "'") index += 1;
        else {
          if (quotedArguments || SHELLS.test(text.slice(frame.start, index))) visible.push(text.slice(frame.start - 1, index + 1));
          frame.quote = '';
        }
      }
      continue;
    }
    if (char === '\\' && next && (frame.quote ? '"\\$`'.includes(next) : /[\s"'\\$`]/.test(next))) {
      if (!frame.quote) visible.push(char, next);
      index += 1;
      continue;
    }
    if (char === '$' && next === '(') {
      visible.push(' ');
      frames.push({ end: ')', depth: 0, quote: '', start: 0, visible: [] });
      index += 1;
      continue;
    }
    if (char === '`') {
      if (frame.end === '`' && !frame.quote) {
        frames.pop();
        parts.push(visible.join(''));
        continue;
      }
      if (text.indexOf('`', index + 1) !== -1) {
        frames.push({ end: '`', depth: 0, quote: '', start: 0, visible: [] });
        visible.push(' ');
        continue;
      }
    }
    if (frame.quote === '"') {
      if (char === '"') {
        if (quotedArguments || SHELLS.test(text.slice(frame.start, index))) visible.push(text.slice(frame.start - 1, index + 1));
        frame.quote = '';
      }
      continue;
    }
    if (char === '"' || char === "'") {
      frame.quote = char;
      frame.start = index + 1;
      visible.push(' ');
    } else if (frame.end === ')' && char === ')' && frame.depth === 0) {
      frames.pop();
      parts.push(visible.join(''));
    } else {
      if (char === '(') frame.depth += 1;
      else if (char === ')') frame.depth -= 1;
      visible.push(char);
    }
  }
  // A substitution's options belong to its own command; keep the outer command intact.
  return [...parts, ...frames.map(frame => frame.visible.join(''))].join('; ');
}

function mentionsRunner(text) {
  return /\b(?:bash|sh|zsh|dash|ksh|pwsh|powershell|cmd|eval|iex|invoke-expression)(?:\.exe)?\b/i.test(runnerText(text));
}

// 'encoded' for a PowerShell encoded command, 'runners' once more than MOST_RUNNERS runner words are
// read for one command (nested scripts included: the rest cannot be read, so reading stays in step
// with the command's length), else ''. Every read, nested scripts included, spends the command's one
// brace budget (braceBudget).
function encodedPowerShell(text, budget = { runners: MOST_RUNNERS, braces: braceBudget(text) }) {
  // Keep each quoted argument as one shell word: prose is not a runner word, while a
  // quoted encoded option after a real runner is still an option PowerShell reads.
  for (const { words } of shellCommands(runnerText(text, true), { braces: budget.braces })) {
    const start = words.findIndex(word => /(?:^|[\\/])(?:pwsh|powershell)(?:\.exe)?$/i.test(word));
    if (start < 0) continue;
    for (const word of words.slice(start + 1)) {
      // After -Command or -File, options belong to the script, not to PowerShell itself.
      if (/^-(?:c|co|com|comm|comma|comman|command|f|fi|fil|file)$/i.test(word)) break;
      // PowerShell accepts every prefix of -EncodedCommand from -e onward, plus -ec.
      if (/^-[a-z]+$/i.test(word) && ('encodedcommand'.startsWith(word.slice(1).toLowerCase()) || /^-ec$/i.test(word))) return 'encoded';
    }
  }
  // A runner's quoted script is executable text. Read it with the same quoting rule,
  // rather than treating every quoted argument or commit message as another script.
  for (const { words } of shellCommands(text, { braces: budget.braces })) {
    for (let index = 0; index < words.length; index += 1) {
      if (!SHELLS.test(words[index])) continue;
      budget.runners -= 1;
      if (budget.runners < 0) return 'runners';
      const program = words[index].split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase();
      const args = words.slice(index);
      const expression = /^(?:eval|iex|invoke-expression)$/.test(program);
      // The shared argument-list reader recognises POSIX option bundles ending in c.
      // Here c can also precede other flags, as in bash -ce.
      const normalized = /^(?:bash|sh|zsh|dash|ksh)$/.test(program)
        ? args.map(word => /^-[a-z]*c[a-z]*$/i.test(word) ? '-c' : word) : args;
      const script = expression ? args.slice(1).join(' ') : argvText(normalized);
      if (!expression && script === normalized.join(' ')) continue;
      const nested = script.length < text.length ? encodedPowerShell(script, budget) : '';
      if (nested) return nested;
    }
  }
  return '';
}

// A non-plain line mentioning a runner outside quoted prose and a git push is refused as a family.
// Plain git commands keep the default-branch check; encoded PowerShell stays unread. A command with
// more nested shells than Toolkit reads is refused too; with no push in it, the reason says so.
function nestedRefusal(text) {
  if (plainGitLine(text)) return '';
  const message = 'this command could run a git push through another shell (bash, pwsh, cmd or eval), so Toolkit cannot read where it pushes and refused it. Run the push as its own plain git command.';
  // cmd also spells its script's first word /cgit or /kgit, without a separating space.
  const mentionsPush = /(?:\b|\/[ck])git\b/i.test(text) && /\bpush\b/i.test(text);
  const unread = encodedPowerShell(text);
  if (unread === 'runners' && !mentionsPush) return refuse(TOO_MANY_RUNNERS);
  if (unread) return refuse(message);
  return mentionsPush && mentionsRunner(text) ? refuse(message) : '';
}
const TOO_MANY_RUNNERS = `this command starts more than ${MOST_RUNNERS} nested shells (bash, pwsh, cmd or eval), more than Toolkit reads in one command, so it cannot check what the rest runs and refused it. Split it into smaller commands.`;

// The owner's standing answer for the repository of folder `cwd`: { repository, scope } when the
// repository's merged binding switches task auto-merge on, the app is a known one and the user
// started this session;
// otherwise a structured failure. `scope(head)` is the merge-scope verdict against this folder's copy of
// the remote's default branch, or null when git cannot read it. `startedBySession` is the hook
// entry's own reader of the host's record of who started this chat ('spawned', 'unreadable' or null;
// toolkit-claude-desktop-chat.cjs), read now; a reader that throws counts as 'unreadable'.
function standingAnswer(input, cwd, { environment = process.env, registryOptions = {}, now, host = null, continuation = null, startedBySession = null, deadline = Infinity, scopeProofs = new Map() } = {}) {
  const repository = typeof cwd === 'string' && cwd ? repositoryOf(cwd) : null;
  let root;
  try { root = repository ? governance.findGitRoot(cwd) : null; } catch { root = null; }
  const answer = root ? governance.taskAutoMerge(root, { ...registryOptions, host, ...(now ? { now } : {}) }) : null;
  const sessionId = input && typeof input.session_id === 'string' ? input.session_id : null;
  // A Claude Projects cloud thread reads the same repository switch. Its project line can only force
  // Off (toolkit-projects-cloud.cjs), and the one named merge thread stands in for a session the
  // owner started (gate rules, Task auto-merge), so no origin check applies.
  const cloud = Boolean(environment) && environment.CLAUDE_CODE_REMOTE === 'true';
  let forcedOff = false;
  if (cloud) { try { forcedOff = !['on', 'none'].includes(projectsCloud.transcriptSetting({ transcriptPath: input && input.transcript_path, sessionId })); } catch { forcedOff = true; } }
  const checks = {
    repositoryValid: Boolean(repository && root),
    knownHost: governance.normaliseHost(host) !== null,
    autoMergeOn: answer?.auto_merge === 'after-gates' && !forcedOff,
    bindingFresh: answer?.fresh === true,
    ...sessionChecks(sessionId, environment || {}, registryOptions, now, host, cloud ? null : continuation),
  };
  // Who started this chat, from the host's record read now (a cloud thread has none).
  if (!cloud && typeof startedBySession === 'function') {
    let started;
    try { started = startedBySession(); } catch { started = 'unreadable'; }
    if (started === 'spawned') checks.spawnedBySession = true;
    checks.chatRecordUnreadable = started === 'unreadable';
  }
  const reason = !checks.nativeSessionContext ? 'no-native-session-context'
    : !checks.repositoryValid ? 'no-repository'
    : !checks.bindingFresh ? 'binding-not-fresh'
    : !checks.autoMergeOn ? 'auto-merge-off'
    : !checks.knownHost ? 'unknown-host'
    // A cloud thread skips only the origin checks (above); every other session check still applies.
    : cloud ? (['resumed-start-record-lost', 'resumed-without-user-started-origin', 'start-record-lost', 'user-started-origin-required'].includes(sessionBlock(checks, true)) ? null : sessionBlock(checks, true))
    : sessionBlock(checks, true);
  // Why this chat could not record the user's typed line or card tap either (null where it can, in
  // a cloud thread, which approves through the Projects card, or with no native session context).
  const typedBlock = cloud || !checks.nativeSessionContext ? null : sessionBlock(checks);
  if (reason) return { eligible: false, reason, checks, typedBlock };
  // Standing task auto-merge waits while a part of the governance setup is gone
  // (toolkit-governance-ready.cjs); the user's typed line or card still merges. Unknown never holds.
  if (setupHeld(root, registryOptions, environment, host)) return { eligible: false, reason: 'governance-not-ready', checks, typedBlock };
  // One scope per repository, base and head for the whole hook call (`scopeProofs`, which the hook
  // shares between its pre-pass and final pass), so a refresh's copy proof runs once; the proof stops
  // short of the call's deadline, leaving time for the closure reads after it.
  const baseOf = () => { const branch = pushTarget(root, 'origin', registryOptions)?.default; return branch ? mergeScope.commitOf(root, `refs/remotes/origin/${branch}`) : null; };
  const scope = head => {
    const base = baseOf();
    if (!base) return null;
    const key = `${root}\n${base}\n${head}`;
    if (!scopeProofs.has(key)) scopeProofs.set(key, require('./toolkit-copies-proof.cjs').scopeWithProof(root, base, head, { registryOptions, deadline: deadline - PROOF_RESERVE_MS }));
    return scopeProofs.get(key);
  };
  return { eligible: true, reason: null, checks, repository, root, base: baseOf, scope };
}

// Whether standing task auto-merge waits for the governance setup of the repository at `root`. A copy
// without the readiness module, or a read that fails, holds nothing.
function setupHeld(root, registryOptions, environment, host) {
  try {
    const ready = require('./toolkit-governance-ready.cjs');
    const state = governance.governanceState(root, registryOptions);
    const app = host === 'codex' ? { host: 'codex' } : host ? { host: 'claude' } : {};
    return ready.holdFor('task-auto-merge', ready.readiness(state, registryOptions, { environment: environment || process.env, ...app })) === 'refuse';
  } catch { return false; }
}

// The part of a hook call's deadline a copy proof leaves for the reads after it (the pull request and
// issue closure reads of the final pass): about 30 reads at 1 s each, a train with several closing
// issues included.
const PROOF_RESERVE_MS = 30000;
// The time one of the final pass's GitHub reads needs (a gh read takes about 0.7 to 1.2 seconds):
// with less than this left of the hook call none starts, and the refusal says Toolkit ran out of its
// own time, rather than starting gh and stopping it part way as if GitHub had failed.
const READ_FLOOR_MS = 1000;
// A hook call's deadline when its entry point gives none: the hooks' own 90 s merge deadline.
const HOOK_CALL_MS = 90000;

const RECORD_LOST = "at a later start of this chat, Toolkit's record of how it started was missing or could not be read, so nothing shows the user started it";

function standingReason(reason) {
  return {
    'no-native-session-context': "this terminal has no native session context; run the check in the session with Toolkit's hook",
    'no-repository': 'this folder has no usable GitHub repository',
    'unknown-host': 'this app is not one Toolkit knows, so it never merges on a standing answer',
    'governance-not-ready': "this repository's governance setup is not complete (its Governance App, its evidence store or this computer's Toolkit permissions are missing), so standing task auto-merge waits until it is; toolkit governance names each missing part and its one step",
    'auto-merge-off': "this repository's merged governance binding does not set task_prs.auto_merge to after-gates (refresh governance shows or changes it), or, in a Claude Projects thread, the project line `- Task auto-merge: Off` (or unclear or unread project instructions) forces it Off",
    'binding-not-fresh': 'the enabled merged governance binding is missing, invalid or not fresh',
    'no-session-mark': 'this session has no readable session-start mark',
    [gate.CONTINUATION_PARENT_UNMARKED]: 'this chat continues an earlier session of the same chat (the app moved it to a new session, as its Rewind does), and that earlier session has no readable session-start mark, so nothing shows the user started it',
    [gate.CONTINUATION_UNREADABLE]: "this session has no session-start mark, and the app's own record of this chat could not be read or trusted, so nothing shows it continues a chat the user started",
    'launcher-marker': 'a Toolkit launcher marker is present',
    'host-session-mismatch': 'the host session does not match this session',
    'resume-from-session-shell': `a resume carried the host-session variable from a running session, so standing authority is revoked for this session; approve ${MERGE_ROUTES}; typing in this revoked chat records no approval`,
    'moved-chat-shell': `this session was started or resumed inside a chat the app rewound, whose commands do not carry Toolkit's session variable, so Toolkit cannot tell it from an agent's own run (a rewound chat the app reopens after a restart or update is one too); approve ${MERGE_ROUTES}; typing in this chat records no approval`,
    'fork': 'this session is a fork',
    'resume-needs-typed-merge': `Codex and unknown-host reconnects need a typed merge because they have no reliable signal to distinguish a user reconnect from an agent resume; approve ${MERGE_ROUTES}; typing in this reconnected chat records no approval`,
    'resumed-start-record-lost': `this resumed session has no recorded user-started origin: ${RECORD_LOST}`,
    'start-record-lost': `this session has no recorded user-started origin: ${RECORD_LOST}; once the app reopens this chat it records no approval`,
    'resumed-without-user-started-origin': 'this resumed session has no recorded user-started origin',
    'user-started-origin-required': 'this session has no recorded user-started origin',
    'spawned-by-session': 'another session or a scheduled task started this chat (the app\'s own record of it says so), and task auto-merge runs only in a chat the user started; the user\'s typed merge line or the merge card still approves here',
    'chat-record-unreadable': 'the app\'s own record of this chat could not be read or trusted, so nothing shows that the user, not another session, started it; the user\'s typed merge line or the merge card still approves here',
  }[reason] || 'the standing answer is unavailable';
}

// Standing evidence custody comes from a fresh merged parent binding, never a store's name or
// governance-off state. This call owns its read budget and metadata; nothing is persisted. Claude
// checks twice (before and after governance), with at most four seconds of evidence I/O per pass,
// capped by the shared invocation deadline. Successful reads
// are reused only between those two passes in the same hook invocation; local guards run again.
class EvidenceStoreMerges {
  constructor(cwd, { registryOptions = {}, now, environment = process.env, readEvidenceGitHub, refreshEvidenceBinding, evidenceResponses = new Map(), deadline } = {}) {
    this.cwd = cwd;
    this.registryOptions = registryOptions;
    this.now = now || (() => new Date());
    this.environment = environment;
    this.read = readEvidenceGitHub;
    this.shared = deadline ?? Infinity;
    this.deadline = Math.min(this.shared, globalThis.performance.now() + 4000);
    this.responses = evidenceResponses;
    this.cloud = Boolean(environment) && environment.CLAUDE_CODE_REMOTE === 'true';
    this.refreshBinding = refreshEvidenceBinding || ((folder, budget) => governance.refreshMergedBinding(folder, this.registryOptions, { ...budget, environment: this.environment }));
  }

  // Cloud only: the GitHub repositories this session can read a parent binding from, as
  // [{ folder, slug }]. The session folder's own repository, or, when the session folder is not
  // inside a repository (a cloud container clones each project repository into its own subfolder),
  // up to eight of its immediate subfolders. When the session folder is inside the store's own clone
  // (a thread archiving evidence works there), the clones beside it in the same shared folder, with
  // the same cap. The store itself is never a candidate.
  cloudCandidates(target) {
    if (!this.cloud || !this.cwd) return [];
    const own = repositoryOf(this.cwd);
    if (!own) return this.clonesIn(this.cwd, target);
    if (own.toLowerCase() !== target) return [{ folder: this.cwd, slug: own.toLowerCase(), child: false }];
    let root;
    try { root = governance.findGitRoot(this.cwd); } catch { root = null; }
    return root ? this.clonesIn(path.dirname(root), target).filter(entry => path.resolve(entry.folder) !== path.resolve(root)) : [];
  }

  // Up to eight immediate subfolders of `folder` that are real git clones (not symlinks or
  // worktrees) of a GitHub repository other than `target`.
  clonesIn(folder, target) {
    let names;
    try { names = fs.readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name).sort().slice(0, 8); } catch { return []; }
    return names.map(name => path.join(folder, name))
      .filter(clone => { try { return fs.lstatSync(path.join(clone, '.git')).isDirectory(); } catch { return false; } })
      .map(clone => ({ folder: clone, slug: (repositoryOf(clone) || '').toLowerCase(), child: true }))
      .filter(entry => entry.slug && entry.slug !== target);
  }

  // A cloud container starts with no cached parent binding: its session-start refresh reads only
  // the folder the session starts in, which is usually not a repository. When no fresh cached
  // binding names this store, read the candidates' merged bindings now, with the same bounded git
  // read session start and `toolkit governance status` use, then let the usual checks run on the
  // result. This adds no authority: only a fresh merged binding on a parent's default branch counts.
  // Whether the target is a store is only known after the read, so any cloud merge without a typed
  // approval may pay for it: a store merge's read is cached; a merge of a repository no binding
  // names repeats the read and is then refused as before. It
  // fetches into the clones' tracking refs and writes the binding cache exactly as session start
  // does. Clones beyond the folder cap are never read, which refuses rather than allows.
  refreshCloudParents(target, candidates) {
    const budgetMs = Math.min(this.shared - 2500, globalThis.performance.now() + 4500) - globalThis.performance.now();
    if (candidates.length === 0 || !(budgetMs > 0)) return false;
    // A whole-millisecond deadline: the git read hands what is left of it to spawnSync as a timeout.
    const deadline = Date.now() + Math.floor(budgetMs);
    let refreshed = false;
    for (const candidate of candidates) {
      if (Date.now() >= deadline) break;
      try { refreshed = this.refreshBinding(candidate.folder, { deadline }).refreshed === true || refreshed; } catch { /* the cached read stays */ }
    }
    this.deadline = Math.min(this.shared, globalThis.performance.now() + 4000);
    return refreshed;
  }

  request(apiPath) {
    if (this.responses.has(apiPath)) return this.responses.get(apiPath);
    const timeoutMs = this.deadline - globalThis.performance.now();
    if (timeoutMs <= 0) throw new Error('lookup budget exhausted');
    const response = this.read ? this.read(apiPath, { timeoutMs })
      : new GitHubTransport({ ghPath: resolveExecutable('gh', { environment: this.environment, cwd: this.cwd || process.cwd() }), timeoutMs }).request('GET', apiPath);
    if (globalThis.performance.now() > this.deadline || response?.status !== 200 || !response.json) throw new Error('lookup unavailable');
    this.responses.set(apiPath, response.json);
    return response.json;
  }

  check(merge) {
    // Parsing, connector field agreement and generic shell refusals have already run. Reuse the
    // supported standing-merge shape, but not the task preference or the session's origin.
    const target = merge.repository.toLowerCase();
    const here = repositoryOf(this.cwd)?.toLowerCase();
    const readBindings = () => {
      const stateDirectory = governance.userStateDirectory(this.registryOptions);
      const all = bindingCache.readAllBindingCaches(stateDirectory).map(({ entry, identity }) =>
        governance.judgeMerged(entry, identity, this.now()));
      // Read the exact target separately: the bounded scan may not include its own binding.
      const remote = validateRemoteIdentity(`https://github.com/${target}.git`);
      const identity = { remote, repository_id: repositoryIdForCanonicalRemote(remote.canonical) };
      return { all, own: governance.judgeMerged(bindingCache.readBindingCache(identity, stateDirectory), identity, this.now()) };
    };
    // A naming binding at any freshness supplies recovery text only, never merge authority.
    const namingOf = all => all.filter(judged => judged.status === 'enabled'
      && judged.binding.store?.kind === 'github' && judged.binding.store.repository.toLowerCase() === target
      && judged.binding.repository.toLowerCase() !== target);
    let bindings;
    let ownBinding;
    try { ({ all: bindings, own: ownBinding } = readBindings()); } catch { return null; }
    let naming = namingOf(bindings);
    const candidates = this.cloudCandidates(target);
    if (!naming.some(judged => judged.fresh) && this.refreshCloudParents(target, candidates)) {
      try { ({ all: bindings, own: ownBinding } = readBindings()); } catch { return null; }
      naming = namingOf(bindings);
    }
    if (naming.length === 0) return null;
    const failed = (reason, recovery = null) => ({ eligible: false, reason, recovery });
    if (ownBinding.status === 'enabled') {
      return failed('the target has its own enabled governance binding');
    }
    const sameOwner = naming.filter(judged => judged.binding.repository.split('/')[0].toLowerCase() === target.split('/')[0]);
    if (sameOwner.length === 0) return failed('the parent repository and store do not share an owner');
    // In a cloud container the session folder may hold the project's clones side by side: an
    // explicitly named store merge from there counts as from the parent when the parent's own
    // clone is one of those subfolders.
    const cloned = new Set(candidates.filter(entry => entry.child).map(entry => entry.slug));
    const inFolder = sameOwner.filter(judged => here === target
      || (merge.explicit && here === judged.binding.repository.toLowerCase())
      || (merge.explicit && !here && cloned.has(judged.binding.repository.toLowerCase())));
    const bound = inFolder.find(judged => judged.fresh) || inFolder[0] || sameOwner[0];
    const problem = standingProblem(merge, { repository: merge.repository });
    if (problem) {
      const sha = /^[0-9a-f]{40}$/i.test(merge.sha || '') ? merge.sha : '<full head sha>';
      return failed(problem, `Retry with exactly \`gh pr merge ${merge.pr} --repo ${merge.repository} --merge --match-head-commit ${sha}\`, using the pull request's current full head SHA.`);
    }
    if (inFolder.length === 0) return failed('this is neither the store folder nor its explicitly targeted parent',
      `Run from the ${merge.repository} store folder, or name --repo ${merge.repository} from the parent ${bound.binding.repository} folder.`);
    if (!bound.fresh) return failed('the parent binding is not fresh',
      `Run \`toolkit governance status\` in the parent ${bound.binding.repository} folder, then retry.`);
    try {
      const repo = this.request(`repos/${merge.repository}`);
      if (typeof repo.full_name !== 'string' || repo.full_name.toLowerCase() !== target) return failed('the repository identity does not match');
      if (repo.private !== true) return failed('the store is not verified private');
      if (repo.permissions?.push !== true) return failed('write access is not verified');
      if (typeof repo.default_branch !== 'string' || repo.default_branch.length === 0) return failed('the default branch is unknown');
      if (repo.default_branch !== bound.binding.store.branch) return failed('the bound store branch is not the default branch');
      const pr = this.request(`repos/${merge.repository}/pulls/${merge.pr}`);
      if (pr.number !== merge.pr || typeof pr.base?.repo?.full_name !== 'string' || pr.base.repo.full_name.toLowerCase() !== target) return failed('the pull request target does not match');
      if (pr.base.ref !== repo.default_branch) return failed('the pull request base is not the default branch');
      if (typeof pr.head?.sha !== 'string' || pr.head.sha.toLowerCase() !== merge.sha.toLowerCase()) return failed('the pull request head has changed');
      return { eligible: true };
    } catch { return failed('GitHub metadata could not be read within the hook budget; check access and retry'); }
  }
}

function check(input, cwd, options = {}) {
  const { eligible, reason, checks } = standingAnswer(input, cwd, options);
  return { eligible, reason, explanation: eligible ? 'the standing session and repository checks pass; merge scope and gate conditions still apply' : standingReason(reason), ...checks };
}

function checkText(input, cwd, options) {
  return `Toolkit standing merge check (read-only; no approval consumed):\n${JSON.stringify(check(input, cwd, options), null, 2)}`;
}

// Exact command only: no flags, chaining or supplied session identity. The hook supplies its own
// native event, so a shell cannot substitute another session's id for this diagnostic.
function isCheckCommand(text, cwd) {
  const words = wordsOf(text.trim());
  return words.length === 3 && /^(?:node|node\.exe)$/i.test(path.basename(words[0]))
    && (words[1].replace(/\\/g, '/') === 'repo/scripts/toolkit-merge-hold.cjs'
      || path.resolve(cwd || process.cwd(), words[1]) === __filename) && words[2] === 'check'
    && !/[\r\n;&|`$<>]/.test(text);
}

function readClosureFile(file) {
  if (!file || /[$`\r\n]/.test(file) || !fs.statSync(file).isFile() || fs.statSync(file).size > 1024 * 1024) throw new Error('Unreadable merge content.');
  return fs.readFileSync(file, 'utf8');
}

// A checked merge (owner decision, #827 option A): once this hold has checked a merge in full, a
// host's hook may tell the host to run that one exact command without its own permission check, so
// the host does not refuse a merge the owner's switch, typed line or card tap already approved. This
// policy names the merge only when the call's whole command is this one shape, with nothing before,
// after or around it (no chaining, wrapper, redirection, quote, variable, `--repo` or other flag);
// each host's hook decides what its own tool input may hold besides. Default-deny: anything else is
// judged exactly as before (let through silently or refused). Accepted gaps, the hold's own, which a
// host allow now carries with no host prompt behind it: a `gh` the shell resolves to something else
// (a function, alias or another program on its path), and GH_REPO set outside the command (an env
// file or a shell profile), which points the merge at another repository than the folder's.
const CHECKED_COMMAND = /^gh pr merge ([1-9]\d{0,5}) --merge --match-head-commit ([0-9a-f]{40})$/;
const ROUTE_WHY = Object.freeze({
  refresh: 'task auto-merge is on for this repository and every changed file is proved to be Toolkit main\'s own render',
  standing: 'task auto-merge is on for this repository and the change is in its scope',
  typed: 'the user approved this merge in their own message',
  card: 'the user tapped Merge on Toolkit\'s merge card for this head',
});

// { checked: { repository, pr, sha, route, command, why } } for one fully checked merge whose command
// is exactly the shape above, else null. `routes` holds how each merge of the call passed (refresh,
// standing, typed, card or evidence); the evidence store route is never named.
function checkedMerge(input, merges, routes) {
  if (merges.length !== 1 || routes.length !== 1 || !ROUTE_WHY[routes[0]]) return null;
  const call = ShellCall.from(input);
  const exact = call.isShell && typeof call.text === 'string' ? CHECKED_COMMAND.exec(call.text) : null;
  const [merge] = merges;
  if (!exact || merge.kind !== 'gh' || merge.connector || merge.explicit || merge.auto || merge.pr !== Number(exact[1]) || String(merge.sha || '').toLowerCase() !== exact[2]) return null;
  return { checked: { repository: merge.repository, pr: merge.pr, sha: exact[2], route: routes[0], command: exact[0],
    why: `Toolkit's merge hold checked this exact merge of ${merge.repository}#${merge.pr} at ${exact[2].slice(0, 7)}: ${ROUTE_WHY[routes[0]]}, and the pull request's closing references were read.` } };
}

// The PreToolUse decision: { deny } or null; with `checked` (a hook's final pass that may give its host
// an allow), { checked } for one fully checked merge in the exact shape above (checkedMerge).
// `host` is the hook's own host ('claude' or 'codex'), set by the entry point, never read from the payload.
// A shell command whose brace expansions spend the shell reader's budget cannot be read (BRACE_LIMIT
// in toolkit-shell-call.cjs, thrown from any reading below): it is refused with that reason where it
// may merge, push or touch Toolkit's user-state files, like a command too long to check.
function decide(input, options = {}) {
  try { return decideCall(input, options); } catch (error) {
    if (error?.code !== 'SHELL_BRACE_LIMIT') throw error;
    const call = ShellCall.from(input);
    return unreadableMayGuard(call, options.registryOptions || {}) ? { deny: error.message } : null;
  }
}
// Whether a shell command too long or too costly to read may merge, push or touch Toolkit's user-state
// files: the words as written or as the shell may spell them (mentions), with a line continuation
// read as a space and, as bash joins it, as nothing.
function unreadableMayGuard(call, registryOptions) {
  const text = call.text.replace(/[\\`^]\r?\n/g, ' ').replace(STOP_PARSING, '$1');
  const tight = call.text.replace(/[\\^]\r?\n/g, '').replace(/`\r?\n/g, ' ').replace(STOP_PARSING, '$1');
  return mentions(/merge|push|\.ai-agent-toolkit\b/i, text) || landingWords(text) || landingWords(tight) || [text, tight].some(reading => stateWords(reading) || stateWords(unescaped(reading))) || MOVES_TARGET.test(text) || new ToolkitFolders(registryOptions).holds(call.folder);
}
function decideCall(input, { registryOptions = {}, now, environment = process.env, host = null, continuation = null, startedBySession = null, consume = true, checked = false, readEvidenceGitHub, refreshEvidenceBinding, evidenceResponses, scopeProofs = new Map(), closureGuard, transport, loneLanding = null, deadline, timeoutMs = 30000, deadlineMs = 120000, maxRequests = 500 } = {}) {
  deadline ??= globalThis.performance.now() + (host ? HOOK_CALL_MS : deadlineMs);
  const tool = String(input && (input.tool_name || input.toolName) || '');
  let merges;
  let cwd = input && typeof input.cwd === 'string' ? input.cwd : null;
  if (CONNECTOR_MERGE.test(tool)) merges = [connectorMerge(tool, input)];
  else if (ShellCall.isShellTool(tool)) {
    // The shared reader: command, cmd or a list of words, and the folder the command runs in
    // (Codex's workdir before the session folder). A line continuation (\, a PowerShell backtick or
    // a cmd caret before a line break) joins the next line. Bash and cmd join it with nothing between
    // (`user\` and `-state` on the next line is `user-state`), so outside PowerShell the command is
    // also judged joined that way (tight).
    const call = ShellCall.from(input);
    const text = call.text.replace(/[\\`^]\r?\n/g, ' ').replace(STOP_PARSING, '$1');
    const tight = call.text.replace(/[\\^]\r?\n/g, '').replace(/`\r?\n/g, ' ').replace(STOP_PARSING, '$1');
    cwd = call.folder;
    if (text.length > MAX_COMMAND_CHARS) {
      return unreadableMayGuard(call, registryOptions) ? refuse('this command is too long to check for a merge, a push or Toolkit\'s user-state files, so it is refused. Split it.') : null;
    }
    // The host's shell wrapper is already unwrapped; only a runner inside its script is nested.
    const nested = nestedRefusal(call.text);
    if (nested) return nested;
    // An argument list is read both ways, as its words quoted and joined unquoted (as before the
    // shared reader), so a quoted program path such as `C:\Program Files\GitHub CLI\gh.exe` cannot
    // hide a merge. A merge both readings find counts once.
    const joined = call.joinedWords && call.joinedWords !== call.text ? call.joinedWords.replace(/[\\`^]\r?\n/g, ' ').replace(STOP_PARSING, '$1') : '';
    // An unknown shell is judged under each reading (shellReadings); the first refusal stands.
    const refusal = shellReadings(shellOf(input, host)).flatMap(shell => [...new Set(shell === 'powershell' ? [text] : [text, tight])].map(reading => shellRefusal(joined ? `${reading}\n${joined}` : reading, cwd, registryOptions, shell))).find(Boolean);
    if (refusal) return refusal;
    if (isCheckCommand(text, cwd)) return { deny: checkText(input, cwd, { environment, registryOptions, now, host, continuation, startedBySession }) };
    // The merges are read from every reading the refusal check reads: joined at a line continuation
    // too outside PowerShell (gh pr merge 5\<line end>6 runs gh pr merge 56), and from the joined argument list.
    // A merge more than one reading finds counts once.
    merges = shellMerges(text, cwd, environment || {});
    const others = [shellReadings(shellOf(input, host)).some(shell => shell !== 'powershell') && tight !== text ? tight : '', joined].filter(Boolean);
    if (others.length) {
      const key = merge => JSON.stringify([merge.repository, merge.pr, merge.sha, merge.auto, merge.explicit, merge.flags]);
      const counted = new Map();
      for (const merge of merges) counted.set(key(merge), (counted.get(key(merge)) || 0) + 1);
      for (const reading of others) {
        const left = new Map(counted);
        for (const merge of shellMerges(reading, cwd, environment || {})) {
          const count = left.get(key(merge)) || 0;
          if (count > 0) left.set(key(merge), count - 1);
          else { merges.push(merge); counted.set(key(merge), (counted.get(key(merge)) || 0) + 1); }
        }
      }
    }
    if (merges.some(merge => !merge.explicit) && MOVES_TARGET.test(joined ? `${text}\n${joined}` : text)) {
      return deny('this merge command changes folder or GH_REPO first, so Toolkit cannot tell which repository it merges in and it is refused. Name the repository with --repo owner/name or a pull request URL.');
    }
  } else if (PROMPT_TOOLS.has(tool)) return plantedApproval(input);
  else return null;
  if (merges.length === 0) return null;
  const approvals = new MergeApprovals({ registryOptions, now });
  const standing = standingAnswer(input, cwd, { environment: environment || {}, registryOptions, now, host, continuation, startedBySession, deadline, scopeProofs });
  const evidence = new EvidenceStoreMerges(cwd, { registryOptions, now, environment: environment || {}, readEvidenceGitHub, refreshEvidenceBinding, evidenceResponses, deadline });
  const used = [];
  const routes = [];
  // One GitHub transport for the call's final-pass reads, and the signed-in account, read once and only
  // for a merge on the standing answer. With less than one read's time left it is not read: unknown.
  let gh = transport || null;
  const github = () => (gh ??= new GitHubTransport({ ghPath: resolveExecutable('gh', { cwd: cwd || process.cwd(), environment }), timeoutMs }));
  let account = null;
  const ownAccount = () => {
    if (account) return account;
    if (deadline - globalThis.performance.now() < READ_FLOOR_MS) return (account = OwnAccount.unread('Toolkit ran out of its own time before reading it'));
    let reader;
    try { reader = github(); } catch { return (account = OwnAccount.unread('gh is unavailable on this computer')); }
    return (account = signedInThrough(reader, { timeoutMs: Math.max(1, Math.ceil(deadline - globalThis.performance.now())) }));
  };
  for (const merge of merges) {
    // Preserve specific authority refusals; closure safety still precedes approval consumption.
    const { refusal, approval, standing: byStanding, evidence: byEvidence } = judge(merge, approvals, standing, evidence);
    // A merge an approval could land asks the landing route first, so one that lands with a train shows no card
    // and uses no approval: `loneLanding` (toolkit-lone-landing.cjs hookCheck, passed in by each hook entry)
    // gives the refusal, once for both passes. A proved refresh lands by its own route, never in a train.
    if (loneLanding && !byEvidence && !(byStanding && standing.scope(merge.sha)?.proved_refresh) && (!refusal || refusal.deny.endsWith(ASK_TEXT) || cloudCard(refusal, merge, environment) !== refusal)) {
      const key = `lone-landing:${merge.repository}#${merge.pr}`;
      if (!scopeProofs.has(key)) scopeProofs.set(key, loneLanding(merge, { cwd: cwd || process.cwd(), registryOptions, environment, deadline: deadline - PROOF_RESERVE_MS }));
      if (scopeProofs.get(key)) return refuse(scopeProofs.get(key));
    }
    if (!refusal) routes.push(approval ? (approval.card ? 'card' : 'typed') : byStanding ? (standing.scope(merge.sha)?.proved_refresh ? 'refresh' : 'standing') : 'evidence');
    if (refusal) {
      // A Projects cloud thread gets its posted merge card; elsewhere Claude Code may offer the tap card.
      const cloud = cloudCard(refusal, merge, environment);
      if (cloud !== refusal) return cloud;
      return refusal.deny.endsWith(ASK_TEXT) ? withCardFirst(refusal, cardOffer(merge, input, { environment: environment || {}, registryOptions, now, host, continuation })) : refusal;
    }
    if (!consume) continue;
    const call = ShellCall.from(input);
    let mergeTexts = [];
    try {
      if (call.isShell) {
        const commands = scriptCommands(call.text, scriptContext(input));
        const unresolved = () => Object.assign(new Error('Generated merge text.'), { code: 'MERGE_TEXT_UNRESOLVED' });
        const matched = commands.filter(command => {
          const gh = ghCommand(command.words);
          return gh && !command.hidden && (gh.noun === 'pr' && gh.verb === 'merge' || gh.noun === 'api' && command.words.some(word => PULL_MERGE_PATH.test(word)));
        }).length;
        if (matched < merges.length) throw Object.assign(unresolved(), { unmatched: true });
        for (const [commandIndex, command] of commands.entries()) {
          const gh = ghCommand(command.words);
          if (command.hidden || !gh || (merge.kind === 'api' ? gh.noun !== 'api' : gh.noun !== 'pr' || gh.verb !== 'merge')) continue;
          const read = file => {
            if (file === '-') return stdinText(command);
            if (fileIsGenerated(file, command, commands, commandIndex)) throw unresolved();
            return readClosureFile(shellPath(cwd, file));
          };
          for (let i = 0; i < command.words.length; i += 1) {
            const word = command.words[i];
            const literal = (index, slice = 0) => {
              const value = command.words[index]?.slice(slice);
              const result = wordText({ ...command, words: [value], expanding: [command.expanding[index]] }, 0);
              if (result.unresolved) throw unresolved();
              return result.value;
            };
            if (merge.kind === 'api') {
              if (word === '--input' || word.startsWith('--input=')) {
                if (commandIndex > 0) throw unresolved();
                const body = JSON.parse(read(word === '--input' ? command.words[++i] : word.slice(8)));
                for (const key of ['commit_title', 'commit_message']) if (body[key] !== undefined) mergeTexts.push(body[key]);
              } else if (['-f', '-F', '--field', '--raw-field'].includes(word) || /^(?:-[fF].+|--(?:field|raw-field)=)/.test(word)) {
                const field = ['-f', '-F', '--field', '--raw-field'].includes(word) ? command.words[++i] : word.startsWith('--') ? word.slice(word.indexOf('=') + 1) : word.slice(word[2] === '=' ? 3 : 2);
                if (/^commit_(?:title|message)=/.test(field || '')) {
                  const value = field.slice(field.indexOf('=') + 1);
                  const result = wordText({ ...command, words: [value], expanding: [command.expanding[i]] }, 0);
                  if (result.unresolved) throw unresolved();
                  mergeTexts.push((word === '-F' || word === '--field' || /^-F|^--field=/.test(word)) && value.startsWith('@') ? read(value.slice(1)) : result.value);
                }
              }
              continue;
            }
            if (['--subject', '-t', '--body', '-b'].includes(word)) mergeTexts.push(literal(++i));
            else if (word === '--body-file' || word === '-F') mergeTexts.push(read(command.words[++i]));
            else if (/^--body-file=/.test(word) || /^-F.+/.test(word)) mergeTexts.push(read(word.startsWith('--') ? word.slice(12) : word.slice(word[2] === '=' ? 3 : 2)));
            else if (/^--(?:subject|body)=/.test(word)) mergeTexts.push(literal(i, word.indexOf('=') + 1));
            else if (/^-[tb].+/.test(word)) mergeTexts.push(literal(i, word[2] === '=' ? 3 : 2));
          }
        }
      } else {
        const args = input.tool_input || {};
        mergeTexts = ['commit_title', 'commit_message', 'commitTitle', 'commitMessage'].filter(key => args[key] !== undefined).map(key => args[key]);
      }
    } catch (error) { return refuse(error.unmatched ? 'this merge sits inside an assignment, script block or wrapper Toolkit does not read, or a quoted mention sits beside it, so its merge text stays generated or unresolved and it was refused. The approval is kept. Run the merge as its own command.' : error.code === 'MERGE_TEXT_UNRESOLVED' ? 'merge-message content is generated or unresolved. Provide literal text, or write the body file in a separate command before retrying.' : 'the merge-message file could not be read. Provide a readable body file or literal heredoc.'); }
    let read;
    try {
      const guard = closureGuard || new IssueClosureGuard({ repository: merge.repository, deadlineMs, deadline, maxRequests, readFloorMs: READ_FLOOR_MS,
        rows: closureRows, transport: github() });
      read = guard.checkPullRequest(merge.pr, { head: merge.sha, mergeTexts });
      if (read.status !== 'allowed') return refuse(read.reason);
    } catch { return refuse('gh is unavailable for issue closure safety. Run setup toolkit and gh auth login, then retry.'); }
    // Task auto-merge lands only this account's own pull requests (one controller per GitHub account), as
    // the closure check just read them: another account's, or any while the signed-in login is unread, waits
    // for the user's own approval, and so does a merge train with a RISKY member or one not read in full. A
    // proved Toolkit refresh is exempt: its content is Toolkit's own render, whoever opened it.
    if (byStanding && !standing.scope(merge.sha)?.proved_refresh) {
      const other = otherAccountMerge(merge, read.pr, ownAccount(), standing.repository) || require('./toolkit-train-owner.cjs').riskyTrain(merge, read.pr, standing, { transport: github, deadline, deny });
      if (other) {
        const cloud = cloudCard(other, merge, environment);
        return cloud !== other ? cloud : withCardFirst(other, cardOffer(merge, input, { environment: environment || {}, registryOptions, now, host, continuation }));
      }
    }
    if (approval) used.push(approval);
  }
  if (consume) for (const approval of used) approvals.use(approval);
  return consume && checked ? checkedMerge(input, merges, routes) : null;
}

// Tools that deliver text an agent writes as a future user prompt: a session brief, a message to
// another session, a move to a cloud session (its summary is that session's first message), a
// scheduled wakeup, a cron prompt, a remote routine and a scheduled task. In a chat that may record
// approvals that text would arrive as if the user typed it, so a call whose text holds a line that
// starts with the approval shape is refused (the failure: an agent approving a merge by writing the
// user's line into another session). Closed list, by exact tool name; every string in the input is
// read, whatever its field. Tools outside the list are an accepted gap.
const PROMPT_TOOLS = new Set([
  'mcp__ccd_session__start_session', 'mcp__ccd_session__hand_off_to_session', 'mcp__ccd_session__move_to_cloud', 'mcp__ccd_session_mgmt__send_message', 'SendMessage',
  'ScheduleWakeup', 'CronCreate', 'RemoteTrigger', 'mcp__scheduled-tasks__create_scheduled_task', 'mcp__scheduled-tasks__update_scheduled_task',
]);
const MOST_PROMPT_STRINGS = 2000;
const PLANTED = 'text an agent writes into a session brief, a message to another session or a scheduled prompt must never approve a merge, and this call holds a line that starts like a typed merge approval (`merge 618`, `yes, merge #618`, `merge PR owner/name#618` and the like). Reword that line so it does not start with merge and a pull request number, for example `Merge PR 618 once ...` becomes `PR 618: merge once ...`, or ask the user to approve the merge themselves.';

// Every string in a tool input, depth first; null when there are more than the reader follows.
function inputStrings(value, found = [], depth = 0) {
  if (found === null || depth > 16 || found.length > MOST_PROMPT_STRINGS) return null;
  if (typeof value === 'string') found.push(value);
  else if (Array.isArray(value)) { for (const item of value) if (inputStrings(item, found, depth + 1) === null) return null; }
  else if (value && typeof value === 'object') { for (const [key, item] of Object.entries(value)) { found.push(key); if (inputStrings(item, found, depth + 1) === null) return null; } }
  return found.length > MOST_PROMPT_STRINGS ? null : found;
}

// PreToolUse: { deny } for a prompt-delivering call that would plant an approval, else null. A line
// is refused when it starts with the approval shape's opening and a target (shapeStart): the host
// may deliver the text cut anywhere, and a cut only removes a line's end, so a line that does not
// start that way can never arrive as an approval, and prose that mentions merging passes. A
// Projects wake written into the text is read as the reader reads it (its decoded message) too.
function plantedApproval(input) {
  const strings = inputStrings(input && input.tool_input);
  if (strings === null) return /merge/i.test(JSON.stringify(input && input.tool_input) || '') ? refuse(`this call's input is larger than Toolkit reads for a merge approval, and ${PLANTED}`) : null;
  const total = strings.reduce((sum, text) => sum + text.length, 0);
  if (total > MAX_COMMAND_CHARS) return strings.some(text => /merge/i.test(text)) ? refuse(`this call's input is larger than Toolkit reads for a merge approval, and ${PLANTED}`) : null;
  for (const text of strings) {
    if (!/merge/i.test(text)) continue;
    if (projectsCloud.mergeCardTap(text)) return refuse(PLANTED);
    const message = gate.ownerMessage(text);
    const bodies = message.wrapped ? [text, message.text] : [text];
    if (bodies.some(body => String(body).split(PROMPT_LINES).some(shapeStart))) return refuse(PLANTED);
  }
  return null;
}

// In a cloud session, a refusal for want of an approval also names the exact Projects merge card
// that would count (toolkit-projects-cloud.cjs), so the merge thread asks with the right wording.
function cloudCard(refusal, merge, environment) {
  if (!environment || environment.CLAUDE_CODE_REMOTE !== 'true' || !refusal || typeof refusal.deny !== 'string') return refusal;
  if (typeof merge.repository !== 'string' || !Number.isInteger(merge.pr) || !(typeof merge.sha === 'string' && /^[0-9a-f]{40}$/i.test(merge.sha))) return refusal;
  if (!/no unused approval|waits for the user's typed merge|needs the user's typed approval|approved .* but this merge names|the user's approval lands it/.test(refusal.deny)) return refusal;
  return { deny: `${refusal.deny} In a Claude Projects thread, post the merge card yourself with exactly the question "${projectsCloud.mergeCardQuestion(merge.repository, merge.pr, merge.sha)}", first option Merge and second Not now; the owner's tap on Merge counts for that head, once.` };
}

// A tool input's string values as written, joined by spaces (the hooks' inputText reading).
const stringValues = (value) => (typeof value === 'string' ? value : value && typeof value === 'object' ? Object.values(value).map(stringValues).join(' ') : '');

// Whether a tool call may be a merge or a push, for the hooks' failure path.
function mayMerge(input) {
  const tool = String(input && (input.tool_name || input.toolName) || '');
  if (CONNECTOR_MERGE.test(tool)) return true;
  // A prompt-delivering call that mentions merging is held when the planted-approval check fails.
  if (PROMPT_TOOLS.has(tool)) { try { return /merge/i.test(JSON.stringify(input.tool_input || input.toolInput || {})); } catch { return true; } }
  if (!SHELL_TOOLS.test(tool)) return false;
  // The whole raw input: this runs when the merge check failed, possibly while reading it. Each word
  // is also looked for without what a shell removes from inside a word (mentions), so `g"it" push`
  // and `gh pr me\rge` count as the merge check would read them.
  const args = input.tool_input || input.toolInput || {};
  // JSON writes a control character between two words as an escape (`gh\tapi`, `git\fpush`), which no
  // word screen reads as a space, so the input's string values are also read as written.
  let json, raw;
  try { json = JSON.stringify(args); raw = stringValues(args); } catch { json = raw = String(args); }
  for (const text of [json, raw]) {
    if (landingWords(text) || mentions(/\bgit\b[\s\S]*\bpush\b/i, text) || stateWords(text) || stateWords(unescaped(text)) || mentions(HOOK_FEED, text) || mentions(HOST_NAMED, text)) return true;
  }
  // A command in Toolkit's own folder is guarded too (ToolkitFolders); a folder that cannot be read
  // here is not, as before.
  try { return new ToolkitFolders().holds(ShellCall.from(input).folder); } catch { return false; }
}

const CHECK_FAILED = 'Toolkit: the merge check failed, so this merge or push is refused. Retry it; if this repeats, run `setup toolkit` to repair the Toolkit plugin.';

function main(argv = process.argv.slice(2)) {
  if (argv.length !== 1 || argv[0] !== 'check') {
    process.stderr.write('Usage: node repo/scripts/toolkit-merge-hold.cjs check\n');
    return 1;
  }
  process.stdout.write(`${checkText({}, process.cwd(), {})}\n`);
  return 0;
}

// Exports first: the refresh landing check loads this module for its merge card, inside a require cycle.
module.exports = Object.freeze({
  APPROVALS_BASENAME, APPROVALS_SCHEMA, CHECK_FAILED, CONNECTOR_MERGE, MAX_AGE_MS, MAX_COMMAND_CHARS, MergeApprovals, MergeHoldError, PROMPT_TOOLS: Object.freeze([...PROMPT_TOOLS]),
  approvalsIn, cardAnswered, cardAsked, cardOf, cardRedirect, check, connectorMergeArgs, decide, main, mergeCard, mayMerge, recordPrompt, recordPromptNote, refusedMergeAnswer, shellMerges, standingAnswer,
});

if (require.main === module) process.exitCode = main();
