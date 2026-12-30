#!/usr/bin/env node
'use strict';

// Claude Code's governance hook: one script for five events, named by --event.
//   UserPromptSubmit  in an undecided repository, attaches the governance question once per session
//                     (toolkit-governance-gate.cjs) and lets the message through. It also
//                     keeps each "merge N" the user types, for the merge hold, adds one line for a
//                     typed Toolkit command, read by intent (toolkit-commands.cjs), gives the chat
//                     its governed rules with the first message after it starts or resumes, since the
//                     desktop app sends that message without waiting for a slow session start
//                     (firstRules below), and gives the new rules and stale-copy notes once when
//                     Toolkit moved since then (rulesRefresh below). When the owner's own message
//                     opens a turn in a governed repository (read from the transcript row the app
//                     wrote for it, #2069 S1), it first lists the session starts the app refused
//                     earlier, to start before any other tool call
//                     (toolkit-claude-waiting-launches.cjs promptContext, #1467 S1). While a controller
//                     has questions open with the owner, it says which one a reply answers, or that a
//                     bare letter names none (toolkit-claude-owner-questions.cjs promptContext, #1808).
//   PreToolUse        refuses an agent's own answer to that question, everywhere; and in every
//                     folder refuses a merge the user has not typed "merge N" for (toolkit-merge-hold.cjs),
//                     and a gate session off its pinned route or a wrong route stamp (toolkit-gate-route.cjs),
//                     or a gate chat's verdict, branch or plan for another job (toolkit-gate-chats.cjs);
//                     points an agent's own merge question (AskUserQuestion) at the merge card; and
//                     tells Claude Code "allow" for the one exact merge command (head pinned, merge
//                     commit, nothing else) the merge hold has checked in full, so auto mode does not
//                     refuse a merge already approved (the host's own deny and ask rules still apply).
//                     A landing step auto mode refused just before and now tried again gets its answer
//                     instead: the merge card, or the exact allowed land command (toolkit-refused-landing.cjs).
//   PermissionDenied  notes a landing step (a merge, a train land, a refresh land) auto mode refused
//                     and tells the agent it may try it again, so that answer reaches it.
//   PostToolUse       records the answer tapped on the governance card or on the merge card
//                     (AskUserQuestion).
//   SessionStart      runs as a reader of the Toolkit checkout (toolkit-update-marker.cjs): it
//                     waits (up to 15 s) for a move the bridge hook is making, and no move starts
//                     until it is done. It adds context stating the effective
//                     governance state (with the governed rules only after a compaction), after a line from the local default-branch catch-up
//                     (toolkit-repo-catchup.cjs) when it moved or could not move, exports the session's
//                     id to its shell commands (CLAUDE_ENV_FILE), so a session an agent starts from
//                     one of them is known not to be the user typing, and records the run's session
//                     mark, so a later process that resumes the session cannot answer. When the
//                     check crashes, it still blocks nothing but gives one line inside a repository
//                     naming the governed rules file (toolkit-governance-unavailable.cjs). After a
//                     compaction (source compact), in every chat, cloud ones included, it adds the facts
//                     this computer's records keep for the chat, or one line saying they hold none, after
//                     the governance text and within the same limit (toolkit-keep-this.cjs). In the
//                     desktop app it ends with ASKING_LINE, in any folder, and in a chat a scheduled
//                     task started with the tool that messages another chat (closingLines).
// The gate module loads inside the guarded path, so a missing or broken module still holds a
// state-changing tool in a repository instead of crashing, except a plain git read (plainRead below);
// hooks.json also sets onFailure: "block" for the state-changing tools (STATE_CHANGING_TOOLS below).
// A prompt check that fails or times out lets the owner's message through (owner, INT-TK421-1625):
// the prompt entry has no onFailure, and the hook's own failure path passes it with a note and records
// nothing more from it, so a merge still needs an approval Toolkit recorded and the tool-call hooks
// still hold on their own failure.
//
// Cloud sessions (CLAUDE_CODE_REMOTE=true) run the merge hold too, but are not asked the governance
// question. Their session start reads the start folder's repository or, outside one, each repository
// cloned directly under it (a Claude Projects thread), and gives the governed rules for ENABLED ones. Proven unsafe issue closures are refused everywhere; an unknown closure check is advisory in
// the cloud. Governance still comes from
// the repository default branch.

const fs = require('node:fs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const EVENTS = Object.freeze(['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'SessionStart', 'PermissionDenied']);

function readInput(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

const CLOUD_LINE = "Toolkit governance (cloud session): the merge hold runs as on a computer; the governance question is not asked (a cloud session cannot keep the owner's answer). The programme file on origin's default branch decides governance here too. Task auto-merge is the repository's merged switch (task_prs.auto_merge); in a Claude Projects thread, a project line `- Task auto-merge: Off` in the session context that opens its transcript forces it Off; a merge card tap at that head counts as the owner's approval. Issue closures the cloud check cannot prove unsafe are advisory. Required CI checks remain the backstop.";

// How to ask the owner in the Claude desktop app. The failure it prevents: the app shows only a turn's
// closing message in full and cuts text written earlier in the turn to one line, so a question whose
// context came earlier in the turn reaches the owner without it (25 November 2026, twice). How the
// question then shows (a card, the end-of-turn box or plain text) is the app's own choice (owner decision,
// 27 November 2026): Toolkit no longer steers it. It is a note to the agent: nothing is refused. The
// terminal and the IDE extensions show a turn's text as it is written, so only the desktop app's own entry
// points get it; the host names the entry point in CLAUDE_CODE_ENTRYPOINT. Cloud sessions and SSH sessions
// are left out until they are checked live (an accepted gap). A merge is the exception to item 1: an agent
// that asked its own "merge now?" and waited for the next turn made the owner approve twice, once in
// words and again on Toolkit's merge card (27 November 2026), so the merge runs in the same turn and the
// card is the only ask. Checks still running are no reason to ask either: an agent that found the turn-on
// pull request's checks running asked its own merge question instead (28 November 2026), so it waits for
// them in one background wait and then runs the merge.
const ASKING_LINE = 'Asking the owner (the Claude desktop app; this stands over your own notes and memories): 1. Put the full context, options and your pick in your closing message and end the turn. 2. Leave how the question shows (a card, the end-of-turn box or plain text) to the app. 3. A merge is the exception: post its summary and run the merge in the same turn; Toolkit\'s merge card, in its exact text, is the only ask, never a merge question of your own first. If its checks are still running, wait for them in one background wait, then run the merge; ask only if a check fails or the merge is refused for a reason other than the card.';
const DESKTOP_APP = /^claude-desktop(?:-3p)?$/;
const asksHere = environment => DESKTOP_APP.test(String(environment.CLAUDE_CODE_ENTRYPOINT || ''));
// The host's limit on one hook's session-start text (gate.SESSION_TEXT_LIMIT), spelled out because the
// gate module may be what failed to load. Text over it is lost, so the governance text goes first.
const HOST_TEXT_LIMIT = 10000;

// The lines a session start ends with in the desktop app: how to ask the owner and, in a chat a scheduled
// task started, the tool that messages another chat (toolkit-claude-desktop-chat.cjs scheduledChatLine).
// Called for a computer's session start only, never for a cloud session's.
function closingLines(input, environment, options) {
  let scheduled = '';
  try { scheduled = require('./toolkit-claude-desktop-chat.cjs').scheduledChatLine(input && input.session_id, environment, { localAppData: options.localAppData }); } catch { /* advice only */ }
  return [asksHere(environment) && ASKING_LINE, scheduled].filter(Boolean);
}

// The output with each closing line that still fits after it.
function withClosingLines(output, lines) {
  return lines.reduce((sent, line) => {
    const text = [sent.hookSpecificOutput?.additionalContext, line].filter(Boolean).join('\n\n');
    return Buffer.byteLength(text) > HOST_TEXT_LIMIT ? sent : { ...sent, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } };
  }, output);
}

function cloudSession(environment) { return Boolean(environment) && environment.CLAUDE_CODE_REMOTE === 'true'; }

// The slow-CI line for this computer's session start, not yet marked shown: { text, markShown }, or
// null. Only in a chat the owner started (toolkit-owed-check-hook.cjs ownerStartedChat): a launched
// session reads nothing, and a side session leaves a waiting line for the owner's chat, since only the
// session that started it sees its first reply. Never when the record cannot be read. Called for a
// computer's session start only, never for a cloud session's.
function slowCiLine(input, options) {
  try {
    const environment = options.environment || process.env;
    const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');
    if (LAUNCHER_MARKERS.some(name => String(environment[name] || '').trim()) || typeof input.cwd !== 'string' || !input.cwd) return null;
    const { ownerStartedChat } = require('./toolkit-owed-check-hook.cjs');
    const slowCi = require('./toolkit-slow-ci.cjs');
    const record = options.slowCi || new slowCi.SlowCiRecord({ registryOptions: options.registryOptions || {}, environment });
    const pending = record.peek(input.cwd);
    if (!pending) return null;
    // A result with no finding is saved as shown with no line.
    if (!pending.note) { pending.markShown(); return null; }
    if (!ownerStartedChat(environment, options.desktop || {})) return null;
    return { text: slowCi.sessionStartLine(pending.note), markShown: pending.markShown };
  } catch { return null; }
}

// The takeovers this chat claimed, from the newest part of its own transcript, so a long one never holds the session start: a
// claim older than that part is still named at the turn end, which reads more.
const CLAIM_WINDOW_BYTES = 16 * 1024 * 1024;
function claimsOf({ transcript_path: file, session_id: id }) {
  if (typeof file !== 'string' || !file || typeof id !== 'string' || !id) return [];
  try { return require('./toolkit-owed-check-hook.cjs').scanTranscript(file, id, Date.now(), { windowBytes: CLAIM_WINDOW_BYTES }).claims; } catch { return []; }
}

// The "kept through compaction" block (toolkit-keep-this.cjs) for a session start that follows a
// compaction (source `compact`), in at most `room` bytes, or ''. Claude Code's side: this chat's desktop
// app session id (CLAUDE_CODE_HOST_SESSION_ID) finds its gate record, and the controller part goes only
// to a chat the owner started (toolkit-owed-check-hook.cjs ownerStartedChat, asked only when needed).
// A chat the records hold nothing for, a cloud session's included, gets the module's one line saying so.
// It reads local files only; a failure to load the module adds nothing.
const DESKTOP_SESSION = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function keptThroughCompaction(input, options, room) {
  if (!input || input.source !== 'compact' || !(room > 0)) return '';
  try {
    const environment = options.environment || process.env;
    const registryOptions = options.registryOptions || {};
    const keep = options.keepThis || require('./toolkit-keep-this.cjs').KeepThis.local({ registryOptions, home: registryOptions.testOnly === true ? registryOptions.userHome : undefined,
      liveLanes: query => require('./toolkit-controller-settings.cjs').liveLanes(query) });
    const self = String(environment.CLAUDE_CODE_HOST_SESSION_ID || '');
    return keep.text({ cwd: input.cwd, hostSession: DESKTOP_SESSION.test(self) ? self : null, limit: room, claims: () => claimsOf(input),
      ownerStarted: () => require('./toolkit-owed-check-hook.cjs').ownerStartedChat(environment, options.desktop || {}) });
  } catch { return ''; }
}

// Appends `export TOOLKIT_HOST_SESSION=<id>` to the file Claude Code runs before each shell command of
// this session (the last line wins after /clear). Optional: any failure is ignored.
function exportHostSession(input, environment, gate) {
  const file = environment && environment.CLAUDE_ENV_FILE;
  const id = input && input.session_id;
  if (typeof file !== 'string' || file === '' || typeof id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(id)) return false;
  if (!gate || typeof gate.HOST_SESSION_VARIABLE !== 'string') return false;
  try { fs.appendFileSync(file, `export ${gate.HOST_SESSION_VARIABLE}=${id}\n`); return true; } catch { return false; }
}

// The hook's answer for one event, with what is recorded as told once it is out. Never throws.
function respond(event, input, options = {}) {
  const afterAnswer = [];
  const output = answer(event, input, { ...options, afterAnswer });
  settle(afterAnswer);
  return output;
}
function settle(afterAnswer) {
  for (const step of afterAnswer) { try { step(); } catch { /* unrecorded: told again at the next message */ } }
}

function answer(event, input, options) {
  options = { ...options, deadline: options.deadline ?? require('node:perf_hooks').performance.now() + eventDeadlineMs(event) };

  // Cloud sessions run the merge hold as local ones do (local Toolkit is the base). Differences: a
  // Claude Projects thread's task auto-merge switch is read at merge time from the host's session
  // context, the opening record of its session transcript (toolkit-projects-cloud.cjs); an issue
  // closure the cloud check cannot prove unsafe is advisory, since gh there may not be signed in;
  // and the governance question is not asked, since a cloud container cannot keep the owner's
  // answer (a Projects override).
  const cloud = cloudSession(options.environment || process.env);
  if (cloud) options = { ...options, cloud: true };
  if (event === 'PermissionDenied') return permissionDenied(input, options);
  // The merge hold runs first and on its own, so an error in the governance check never skips it.
  if (event === 'PreToolUse') {
    // scopeProofs: one merge scope (a refresh's copy proof included) per call, shared by both passes
    // under the one invocation deadline.
    options = { ...options, evidenceResponses: new Map(), scopeProofs: options.scopeProofs || new Map() };
    const merge = mergeDecision(input, { ...options, consume: false });
    if (merge) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: cardLater(merge.deny, input, options) } };
    // A gate session off its stack-registry pin, a verdict or G1 body with the wrong route stamp, or a
    // gate chat's effect for another job (one gate chat per job; its fail-open notes ride on the answer).
    const notes = [];
    const route = gateRouteDecision(input, { ...options, gateNotes: notes });
    if (route) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: route } };
    if (notes.length) return withNotes(event, respondSteady(event, input, options), notes);
  }
  // The bridge hook may be fast-forwarding the Toolkit checkout this hook runs from at this same
  // session start: the whole session-start read runs as a reader, so no move runs during it.
  if (event === 'SessionStart' && !cloud) {
    const environment = options.environment || process.env;
    // The rules record loads before the guard, like this script and the marker module, so a start
    // that gives up waiting forgets it without loading files from a tree that is still moving.
    let rules = null;
    try { rules = sessionRules(options); } catch { rules = null; }
    // The rules come with the next message, which may be sent before this start is done: what an earlier
    // run was given is forgotten now, never after that message. A compaction's start gives them itself.
    const gives = givesRules(input);
    if (!gives && rules) { try { rules.forget(input && input.session_id); } catch { /* at worst given later */ } }
    // Worked out inside the read, so no file loads from a tree that is still moving: a start that gives up
    // waiting has the asking line alone.
    let closing = asksHere(environment) ? [ASKING_LINE] : [];
    const read = whileReading(environment, () => {
      closing = closingLines(input, environment, options);
      return respondSteady(event, input, { ...options, closing, ...(rules ? { sessionRules: rules } : {}) });
    });
    // A compaction's start that could not read gave no rules: forgotten, so the next message gives them.
    if (!read.steady && gives && rules) { try { rules.forget(input && input.session_id); } catch { /* the record only decides a later refresh */ } }
    return withClosingLines(read.steady ? read.value : { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: TREE_MOVING } }, closing);
  }
  return respondSteady(event, input, options);
}

// The typed command's line is advice only: if it cannot be read, the message passes without it.
function commandLine(prompt) {
  try { return require('./toolkit-commands.cjs').promptContext(prompt); } catch { return ''; }
}

// The session starts the app refused earlier and the gates nobody started yet, for the top of a turn the app allows
// starts in: advice only, so the message passes without it if it cannot be read. Who opened the turn is that
// module's to say (openedBy). Without `room` for its full read it says what the last turn end saved.
function waitingStarts(input, options, room) {
  try {
    return require('./toolkit-claude-waiting-launches.cjs').promptContext(input, { environment: options.environment || process.env,
      ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}), localAppData: options.localAppData, home: options.home, governanceState: options.governanceState, room, until: options.deadline });
  } catch { return ''; }
}

// The merges whose card waits for the owner to be here (toolkit-claude-held-merges.cjs, #1808 row 267). A module that
// cannot load leaves the card and every refusal as the merge hold gave them, and says nothing at the prompt.
const holdOf = options => () => options.mergeHold || mergeHold();
const heldMerges = (name, otherwise, ...args) => { try { return require('./toolkit-claude-held-merges.cjs')[name](...args); } catch { return otherwise; } };
const cardLater = (reason, input, options) => lostToo(heldMerges('refusalNow', reason, reason, input, options, holdOf(options)), input, options);
// The refusal, saying an approval the owner gave was lost to time where it was (toolkit-claude-lost-approval.cjs, #1808 row 319).
const lostToo = (reason, input, options) => { try { return require('./toolkit-claude-lost-approval.cjs').withLost(reason, input, options); } catch { return reason; } };

// Which open owner question this message answers (toolkit-claude-owner-questions.cjs promptContext): advice only.
// `governance` says a question of the governance gate may be open too (it read the message first, and what it showed still
// asks something), `room` whether there is time left to read the list.
// It reads the words after the app's reminder; the app's own notice or another session's message answers nothing.
function openQuestions(input, sent, options, { governance, room }) {
  if (sent.author === 'other') return '';
  try {
    return require('./toolkit-claude-owner-questions.cjs').promptContext({ ...input, prompt: sent.words ?? sent.prompt }, { governance, room, owedCheck: () => require('./toolkit-owed-check-hook.cjs'),
      ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}), home: options.home });
  } catch { return ''; }
}

// The hook's text, the owner's own words in it and the pointer by which who sent it is checked later
// (toolkit-claude-owner-prompt.cjs). Local chats only: a cloud thread's messages carry their own envelope.
function ownerPromptOf(input, cloud, now) {
  const given = { prompt: input.prompt, author: null, sender: null };
  if (cloud) return given;
  try { return require('./toolkit-claude-owner-prompt.cjs').ownerPrompt(input, now ? { nowMs: now().getTime() } : {}); } catch { return given; }
}

// A Toolkit command behind the app's reminder, which nothing shows the owner sent yet: how to check it, or why
// it was not started. Advice only, like commandLine.
function unprovenCommand(sent) {
  try { return require('./toolkit-claude-owner-prompt.cjs').unprovenCommand(sent.words ?? sent.prompt, sent.sender); } catch { return ''; }
}

// What is said of the merge lines a message held: the ones noted, with who sent them still to be checked behind
// the app's reminder, or the note the hold gave instead.
function mergeNote(sent, { count, note, listNote = '' }) {
  if (sent.author === 'unsure') return require('./toolkit-claude-owner-prompt.cjs').unprovenMerge(sent.words);
  if (!count) return note || listNote;
  return (sent.author === 'claimed' ? `Toolkit noted a merge line in this message (${count}), after the note the app put in front of it. It counts only if the app's record shows the user sent the message, which Toolkit checks when the merge runs.` : `Toolkit recorded ${count} explicit merge approval(s).`) + (listNote && `\n${listNote}`);
}

// Room the prompt check keeps before its slower, optional reads: the host stops the hook at its time limit, and
// an answer it already took would be lost with it.
const OPTIONAL_READ_MS = 3000;

function respondSteady(event, input, options) {
  const cloud = options.cloud === true;
  let gate;
  // What the merge hold recorded from this prompt, kept for the failure note if a later step fails.
  let approvalNote = '';
  try {
    gate = options.gate || require('./toolkit-governance-gate.cjs');
    if (event === 'UserPromptSubmit') {
      // Recording explicit merge authority is independent of answering governance. Only this live
      // prompt is ingested, never context Toolkit attaches to it.
      // The host is this entry point's own (Claude Code), never a payload field.
      const sent = ownerPromptOf(input, cloud, options.now);
      if (sent.author !== 'other') try {
        approvalNote = mergeNote(sent, (options.mergeHold || mergeHold()).recordPromptNote({ ...input, prompt: sent.prompt }, { environment: options.environment || process.env, registryOptions: options.registryOptions, now: options.now, host: 'claude', continuation: continuationOf(options), sender: sent.sender, shown: require('./toolkit-claude-owner-prompt.cjs').shownIn(input) }));
      } catch { approvalNote = 'Toolkit could not record merge approvals from this message. A later merge still needs an unused recorded approval.'; }
      // Cloud override (Projects base-overrides list): the governance question is not asked in
      // cloud sessions, which cannot keep the owner's answer; nothing is held either way.
      // The repository state the question check reads, kept for the rules step, so it costs no second read.
      const states = stateMemo(options);
      const decision = cloud ? { action: 'pass' } : new gate.PromptHold({ ...options, stateReader: states.read }).decide({ cwd: input.cwd, prompt: sent.prompt, sessionId: gate.sessionIdOf(input), author: sent.author, sender: sent.sender });
      if (decision.action === 'block') return { decision: 'block', reason: [decision.reason, approvalNote].filter(Boolean).join('\n') };
      // A typed Toolkit command, read by intent, gets its one line (toolkit-commands.cjs), unless the
      // gate read this message itself (the governance question, a reply to it): the gate comes first.
      // Session starts the app refused lead, since they go before any other tool call (#1467 S1).
      const typed = decision.context || sent.author === 'other' ? '' : sent.author ? unprovenCommand(sent) : commandLine(sent.prompt);
      const room = () => options.deadline === undefined || options.deadline - require('node:perf_hooks').performance.now() >= OPTIONAL_READ_MS;
      const said = [cloud ? '' : waitingStarts(input, options, room()), heldMerges('promptContext', '', input, options), decision.context, approvalNote, typed,
        cloud ? '' : openQuestions(input, sent, options, { governance: Boolean(decision.context) && decision.over !== true, room: room() })].filter(Boolean).join('\n');
      // The chat's governed rules: whole with its first message, or the new ones once Toolkit moved.
      const refresh = cloud ? null : messageRules(input, gate, options, HOST_TEXT_LIMIT - (said ? Buffer.byteLength(`${said}\n\n`, 'utf8') : 0), states);
      const text = [said, refresh].filter(Boolean).join('\n\n');
      return text ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } } : {};
    }
    if (event === 'PreToolUse') {
      const decision = cloud ? null : new gate.ToolGate(options).decide(input);
      if (decision) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.deny } };
      if (input.tool_name === 'AskUserQuestion') {
        const cardOptions = { environment: options.environment || process.env, registryOptions: options.registryOptions, now: options.now, host: 'claude', continuation: continuationOf(options), startedBySession: startedBySessionOf(options) };
        // An agent's own merge question is pointed at the merge card; a reader failure shows it.
        let redirect = null;
        try { redirect = (options.mergeHold || mergeHold()).cardRedirect(input, cardOptions); } catch { /* shown: at worst a second tap */ }
        if (redirect) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: redirect.deny } };
        // Toolkit's own card waits while the owner is not here: an open one holds the whole turn.
        const waits = heldMerges('cardWaits', null, input, options, holdOf(options));
        if (waits?.deny) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: waits.deny } };
        // Notes an exact merge card so its answer can count; it refuses nothing.
        try { (options.mergeHold || mergeHold()).cardAsked(input, cardOptions); } catch { /* an unnoted card records nothing */ }
        if (waits?.note) return { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: waits.note } };
      }
      const closure = closureDecision(input, options);
      if (closure.hookSpecificOutput?.permissionDecision) return closure;
      // The final pass: one exact merge the hold has checked in full gets Claude Code's allow.
      const merge = mergeDecision(input, { ...options, checked: true });
      if (merge?.deny) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: cardLater(merge.deny, input, options) } };
      const allow = cloud ? null : hostAllow(input, merge);
      if (allow) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: allow } };
      // A landing step auto mode refused just before, tried again: its answer (the merge card, or the
      // exact allowed land command), never auto mode's same refusal (toolkit-refused-landing.cjs).
      if (!allow) {
        const refused = refusedLanding(input, options);
        if (refused) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: cardLater(refused.deny, input, options) } };
      }
      // A cloud closure advisory (a note for the agent) is given only when nothing refuses the call.
      return closure;
    }
    if (event === 'PostToolUse') {
      if (input.tool_name !== 'AskUserQuestion') return {};
      // Toolkit's own merge card first: its tap is a merge approval and never a governance reply.
      const card = (options.mergeHold || mergeHold()).cardAnswered(input, { environment: options.environment || process.env, registryOptions: options.registryOptions, now: options.now, host: 'claude', continuation: continuationOf(options) });
      if (card) {
        heldMerges('answered', null, input, options, holdOf(options), card.context);
        return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: card.context } };
      }
      // Any other card the app chose to show: the owner's taps answer Toolkit's governance questions
      // where they wait in this run, the way a typed reply would.
      const reply = cloud ? null : new gate.PromptHold(options).carded({ cwd: input.cwd, sessionId: gate.sessionIdOf(input), toolResponse: input.tool_response });
      return reply ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: reply.context } } : {};
    }
    exportHostSession(input, options.environment || process.env, gate);
    let fresh = null;
    gate.startSession(input, { ...options, host: 'claude-code', continuation: continuationOf(options), shellUnproven: shellUnprovenOf(options), startedBySession: startedBySessionOf(options), onRefresh: read => { fresh = read; } });
    let text;
    // The bytes kept free after the text for the desktop app's closing lines.
    let reserved = 0;
    if (cloud) {
      // The start folder's repository, or each repository cloned directly under it (a Projects
      // thread starts in /home/user); the governed rules come once for the ENABLED ones.
      // The whole text, this cloud line included, stays within the host's session-start limit.
      const limit = gate.SESSION_TEXT_LIMIT - Buffer.byteLength(`${CLOUD_LINE}\n\n`, 'utf8');
      const repositories = gate.cloudSessionText(input.cwd, { registryOptions: options.registryOptions, refreshBinding: options.refreshBinding, limit, refresh: fresh });
      text = repositories ? `${CLOUD_LINE}\n\n${repositories}` : '';
    } else {
      // The catch-up moves the checkout first, so the governance line reads the moved tree.
      // Its line leads the governance text, or joins the held block when the setup is not complete.
      const caughtUp = catchUpLine(fresh, options);
      const beside = (options.closing || []).map(line => `\n\n${line}`).join('');
      reserved = Buffer.byteLength(beside, 'utf8');
      // The daily slow-CI line (toolkit-slow-ci.cjs) goes after the governance text, with room kept
      // for it; it counts as shown only once that text is built, so a failure there never loses it.
      const slow = slowCiLine(input, options);
      const limit = gate.SESSION_TEXT_LIMIT - Buffer.byteLength(beside, 'utf8') - (slow ? Buffer.byteLength(`\n\n${slow.text}`, 'utf8') : 0);
      // Claude Code's turn-end owed check shows the owner the out-of-date permissions line directly
      // (toolkit-owed-check-hook.cjs permissionsNote), so the session start leaves it out.
      const governance = gate.sessionLine(input.cwd, { ...options, sessionId: gate.sessionIdOf(input), refresh: fresh, host: 'claude', limit, localCopy: caughtUp, rulesAtStart: givesRules(input), permissionsAtStart: false });
      if (givesRules(input)) noteRulesGiven(input, governance, gate, options);
      text = [governance, slow && slow.markShown() ? slow.text : null].filter(Boolean).join('\n\n');
    }
    // After a compaction, the owner's reply to a question Toolkit showed is still waited for.
    const waits = !cloud && input.source === 'compact' && typeof gate.waitingQuestionLine === 'function' ? gate.waitingQuestionLine(input, options) : '';
    if (waits && Buffer.byteLength([text, waits].filter(Boolean).join('\n\n'), 'utf8') <= gate.SESSION_TEXT_LIMIT - reserved) text = [text, waits].filter(Boolean).join('\n\n');
    // After a compaction, in every chat, the facts this computer's records keep for it, in the room left.
    const kept = keptThroughCompaction(input, options, gate.SESSION_TEXT_LIMIT - reserved - (text ? Buffer.byteLength(`${text}\n\n`, 'utf8') : 0));
    if (kept) text = [text, kept].filter(Boolean).join('\n\n');
    return text ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } } : {};
  } catch (error) {
    // A failed governance check outside a repository may still allow a merge there. Consume its
    // approval only if that failure path actually allows the call.
    const failure = failed(event, input, gate, error, { ...options, approvalNote });
    if (event === 'PreToolUse' && !failure.hookSpecificOutput) {
      const merge = mergeDecision(input, options);
      if (merge) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: merge.deny } };
    }
    return failure;
  }
}

const mergeHold = () => require('./toolkit-merge-hold.cjs');

// PermissionDenied (Claude Code auto mode refused a tool call before it ran): a refused landing step is
// noted and the agent is told it may try it again, so the PreToolUse answer below reaches it; any other
// refusal gets nothing. Fail open: a failure only loses that answer.
function permissionDenied(input, options) {
  try {
    const noted = (options.refusedLandings || new (require('./toolkit-refused-landing.cjs').RefusedLandings)({ registryOptions: options.registryOptions, now: options.now })).note(input);
    return noted ? { hookSpecificOutput: { hookEventName: 'PermissionDenied', retry: true } } : {};
  } catch { return {}; }
}

// The answer to a landing step auto mode refused earlier in this session, tried again, or null.
function refusedLanding(input, options) {
  try {
    return require('./toolkit-refused-landing.cjs').refusedAnswer(input, { registryOptions: options.registryOptions || {}, now: options.now, environment: options.environment || process.env,
      continuation: continuationOf(options), mergeHold: options.mergeHold, host: 'claude' });
  } catch { return null; }
}

// The Claude desktop app's own proof that this session continues an earlier session of the same chat
// (its Rewind moves a chat to a new session id and runs no session start), for the session mark
// (toolkit-claude-desktop-chat.cjs; toolkit-governance-gate.cjs SessionEpochs). A cloud session has
// no desktop record. A reader that cannot load proves nothing, so the mark rules stand as before.
function continuationOf(options) {
  if (options.continuation !== undefined) return options.continuation;
  if (options.cloud === true) return null;
  try { return require('./toolkit-claude-desktop-chat.cjs').continuation(options.environment || process.env, { localAppData: options.localAppData }); } catch { return null; }
}

// The session start's `shellUnproven` input: the desktop app's record shows this chat was rewound, so
// its shell never got the host-session variable and a start or resume here may be an agent's run
// (toolkit-claude-desktop-chat.cjs movedChat). Local sessions only; a reader that cannot load gives
// no fact, so the start keeps the rules it had before.
function shellUnprovenOf(options) {
  if (options.shellUnproven !== undefined) return options.shellUnproven;
  if (options.cloud === true) return null;
  const environment = options.environment || process.env;
  return () => require('./toolkit-claude-desktop-chat.cjs').movedChat(environment, { localAppData: options.localAppData });
}

// The desktop app's own record of who started this chat, for the session mark and the merge hold's
// standing task auto-merge (toolkit-claude-desktop-chat.cjs startedBySession): 'spawned' in a side
// session another session started. Local sessions only. A reader that cannot load answers
// 'unreadable', so standing waits for the owner's typed line or card rather than passing unread.
function startedBySessionOf(options) {
  if (options.startedBySession !== undefined) return options.startedBySession;
  if (options.cloud === true) return null;
  const environment = options.environment || process.env;
  return () => require('./toolkit-claude-desktop-chat.cjs').startedBySession(environment, { localAppData: options.localAppData });
}

// The session-start catch-up's one line (toolkit-repo-catchup.cjs), from this start's fresh read of
// origin's default branch. Local sessions only: a cloud container starts from a fresh clone. Any
// failure drops only this line.
function catchUpLine(fresh, options) {
  try { return (options.repoCatchUp || require('./toolkit-repo-catchup.cjs')).catchUp(fresh, { environment: options.environment || process.env }); } catch { return null; }
}

// Runs fn as a reader of the Toolkit checkout (toolkit-update-marker.cjs): no move starts while it
// reads, and it waits (bounded) for a move already running. A broken marker module never stops the
// session start. This script file and the marker module load before the guard.
function whileReading(environment, fn, readOptions = {}) {
  let marker;
  try { marker = require('./toolkit-update-marker.cjs'); } catch { return { steady: true, value: fn() }; }
  return marker.whileReading(marker.defaultControlRoot(environment), fn, readOptions);
}

// ---- governed rules in a chat (toolkit-session-rules.cjs) ---------------------------------------
// A chat in an ENABLED repository gets the governed rules with the first message after it starts or
// resumes (firstRules). The failure this prevents: the Claude desktop app sends that message about
// 5 seconds after the session-start hooks begin and holds later start text back until the next message,
// so chats whose start was still reading GitHub worked their first turn, often their only one, without
// the rules. The message hook is waited for and reads local files only. A compaction removes the rules in
// the middle of a turn and its start is waited for, so that start gives them itself (givesRules).
//
// Stale-copy notes come at the session start, from the Toolkit copy its hooks run. When that copy moves on during the chat (in place, as the Claude Code CLI runs the managed
// checkout: this chat's own start, or another chat's start mid-conversation), the next message gets
// the new rules and notes once. Local sessions only. Accepted gaps: a start that found the tree moving
// gave no governance state or notes, and the next message brings only the rules; other session-start lines
// whose wording changed (the held block, permissions, checkpoints) stay as given; a desktop app chat's
// hooks run the account copy, which no start moves, so it never refreshes here; Codex is not covered.
// Any failure adds nothing and never holds the message.

// The prompt refresh runs only with at least this much of the hook's deadline left.
const REFRESH_MIN_MS = 3000;
// The stale-copy read's hard timeout, within what is left of the deadline.
const NOTES_MAX_MS = 4000;
// Kept free of a wait for a moving tree, so the message's answer still comes out in time.
const ANSWER_MS = 1500;

const givesRules = input => Boolean(input) && input.source === 'compact';

// The default state read, or the caller's, keeping the last answer.
function stateMemo(options) {
  const read = options.stateReader || (cwd => require('./toolkit-governance-state.cjs').governanceState(cwd, options.registryOptions || {}));
  const memo = { last: null, read: cwd => { memo.last = read(cwd); return memo.last; } };
  return memo;
}

// The governed rules this message carries, or null: all of them for a chat with none on record, the new
// ones after a Toolkit move.
function messageRules(input, gate, options, room, states) {
  try {
    const sessionId = gate.sessionIdOf(input);
    if (!sessionId || typeof gate.governedRulesCopy !== 'function') return null;
    return sessionRules(options).given(sessionId) ? rulesRefresh(input, gate, options, room) : firstRules(input, gate, options, room, states);
  } catch { return null; }
}

// The rules for a chat that has none on record, in an ENABLED repository. When they cannot come with this
// message (Toolkit's files are being updated, reading them failed, or no room is left), one line says what to
// do instead (stepWithoutRules), and the next message tries again. The record is saved once the answer is printed
// (options.afterAnswer): an answer the host cut off was never given.
function firstRules(input, gate, options, room, states) {
  const state = states.last || states.read(input.cwd);
  if (state?.state !== 'ENABLED') return null;
  const { performance } = require('node:perf_hooks');
  let read;
  try { read = whileReading(options.environment || process.env, () => gate.governedRulesCopy(), { timeoutMs: Math.max(0, options.deadline - performance.now() - ANSWER_MS) }); } catch { read = { failed: true }; }
  // The read gives null, and throws nothing, for rules this copy cannot read.
  if (read.steady && !read.value) read = { failed: true };
  const text = read.steady ? gate.rulesText(state, read.value) : '';
  if (read.steady && Buffer.byteLength(text, 'utf8') <= room) {
    options.afterAnswer.push(() => sessionRules(options).record(gate.sessionIdOf(input), read.value.key));
    return text;
  }
  const why = read.failed ? 'reading them failed' : read.steady ? 'there was no room for them in this message' : "an update was still writing Toolkit's files";
  const line = `Toolkit governance: ENABLED for this repository, but the Toolkit-governed rules could not be added here (${why}). ${gate.stepWithoutRules(Boolean(read.failed))}`;
  return Buffer.byteLength(line, 'utf8') <= room ? line : null;
}

function sessionRules(options) {
  if (options.sessionRules) return options.sessionRules;
  const { SessionRules } = require('./toolkit-session-rules.cjs');
  return new SessionRules({ directory: require('./toolkit-user-state.cjs').userStateDirectory(options.registryOptions || {}), now: options.now });
}

// At a local session start: notes the rules key when the start's text gave this copy's rules whole,
// else forgets the session's record. Best effort: the record only decides a later refresh.
function noteRulesGiven(input, governance, gate, options) {
  try {
    const sessionId = gate.sessionIdOf(input);
    if (!sessionId) return;
    const copy = gate.governedRulesCopy();
    if (copy && typeof governance === 'string' && governance.includes(copy.text)) sessionRules(options).record(sessionId, copy.key);
    else sessionRules(options).forget(sessionId);
  } catch { /* no refresh for this chat */ }
}

function forgetRules(input, options) {
  try { sessionRules(options).forget(input && input.session_id); } catch { /* no record to act on */ }
}

// The refresh text for this message, or null. The fast path (no record, or the same rules) reads at
// most three small files and runs no git. Otherwise it reads as a reader of the Toolkit checkout
// without waiting: a move still running leaves the record for the next message.
function rulesRefresh(input, gate, options, room) {
  try {
    const sessionId = gate.sessionIdOf(input);
    if (!sessionId || typeof gate.governedRulesCopy !== 'function') return null;
    const store = sessionRules(options);
    const given = store.given(sessionId);
    if (!given || gate.governedRulesCopy()?.key === given) return null;
    const { performance } = require('node:perf_hooks');
    if (options.deadline - performance.now() < REFRESH_MIN_MS) return null;
    const environment = options.environment || process.env;
    const read = whileReading(environment, () => {
      const copy = gate.governedRulesCopy();
      if (!copy || copy.key === given) return null;
      const registryOptions = options.registryOptions || {};
      const state = (options.stateReader || (cwd => require('./toolkit-governance-state.cjs').governanceState(cwd, registryOptions)))(input.cwd);
      // A state that could not be checked keeps the record for a later message.
      if (state.state === 'UNAVAILABLE') return null;
      if (state.state !== 'ENABLED') { store.forget(sessionId); return null; }
      const { refreshText, staleNotes } = require('./toolkit-session-rules.cjs');
      // As at the session start (toolkit-governance-gate.cjs verdictLine), stale-copy notes come only
      // where programme records bind: while governed effects hold (a binding read over a day old or
      // unchecked) the start gives the rules alone, and so does this refresh.
      let notes = false;
      if (state.programme_records_bind === true) {
        try { notes = (options.staleNotes || staleNotes)(state, registryOptions, Math.min(NOTES_MAX_MS, options.deadline - performance.now() - 500)); } catch { notes = null; }
      }
      const text = refreshText({ given, copy, notes, room, unset: unsetSettings(options) });
      if (text) store.record(sessionId, copy.key);
      return text;
    }, { timeoutMs: 0 });
    return read.steady ? read.value : null;
  } catch { return null; }
}
// The bridge's count of setup rows a newer release added with no value on this computer
// (setup_rows_unset in the Toolkit hub's state.json, per app), read only when a refresh is due; none on any failure.
function unsetSettings(options) {
  try {
    const home = options.userHome || require('node:os').homedir();
    const state = JSON.parse(require('node:fs').readFileSync(require('node:path').join(home, '.ai-agent-toolkit', 'current', 'state.json'), 'utf8'));
    return state.setup_rows_seen && typeof state.setup_rows_seen === 'object' && state.setup_rows_unset && typeof state.setup_rows_unset === 'object' ? state.setup_rows_unset : {};
  } catch { return {}; }
}
const TREE_MOVING = "Toolkit: an update was still writing Toolkit's files after 15 seconds, so this session start could not read the governance state safely. Continue with the global rules; no governance effects or standing task auto-merge until the next session start.";

// The gate route check (toolkit-gate-route.cjs). It refuses only in a gate session or on a verdict
// or G1 body write; when the module cannot load, only a launcher-marked gate session is refused.
function gateRouteDecision(input, options) {
  const environment = options.environment || process.env;
  try { return (options.gateRoute || require('./toolkit-gate-route.cjs')).preToolUse(input, { environment, registry: options.stackRegistry, notes: options.gateNotes, gateChats: options.gateChats }); } catch {
    return ['G0', 'G1', 'G2'].includes(environment.TOOLKIT_GATE_ROLE) && STATE_CHANGING_TOOLS.test(String(input && input.tool_name || ''))
      ? 'Toolkit gate route check: the check is unavailable, so this gate session\'s tools are refused. Run setup toolkit to repair the plugin.' : null;
  }
}

// An answer already decided, with notes for the agent that made the call (toolkit-claude-hook-route.cjs). A
// note that cannot be added, its module missing included, leaves the answer as it is.
function withNotes(event, output, notes) {
  try { return require('./toolkit-claude-hook-route.cjs').addNotes(event, output, notes); } catch { return output || {}; }
}

const CLOUD_CLOSURE_STEP = 'Required CI must verify closure safety: check yourself that each issue this closes has no open sub-issue and no owed test, and reopen one that does.';
function closureDecision(input, options) {
  let closure;
  try { closure = require('./toolkit-issue-closure.cjs').issueClosureDecision(input, options); }
  catch {
    try { if (require('./toolkit-shell-call.cjs').closureWriteCandidate(input)) closure = { status: 'unknown', deny: 'Toolkit: the issue closure check is unavailable, so this GitHub write is refused. Run setup toolkit to repair the plugin, then retry.' }; }
    catch { closure = { status: 'unknown', deny: 'Toolkit: executable command reader is unavailable. Run setup toolkit to repair the plugin.' }; }
  }
  if (options.cloud && closure?.status !== 'refused') return closure ? withNotes('PreToolUse', {}, [{ text: `Toolkit advisory: ${closure.deny.replace(/^Toolkit: /, '')}`, step: CLOUD_CLOSURE_STEP }]) : {};
  return closure ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: closure.deny } } : {};
}

// The merge hold's decision (toolkit-merge-hold.cjs), failing closed for a call that may merge
// when the module cannot run. When it cannot even load, a call plainRead proves a plain git read
// neither merges nor pushes, so its words or folder (`git log -- merge-notes.md`) do not hold it.
function mergeDecision(input, options = {}) {
  try { return (options.mergeHold || mergeHold()).decide(input, { registryOptions: options.registryOptions, now: options.now, environment: options.environment || process.env, host: 'claude', continuation: continuationOf(options), startedBySession: startedBySessionOf(options), consume: options.consume !== false, checked: options.checked === true, readEvidenceGitHub: options.readEvidenceGitHub, evidenceResponses: options.evidenceResponses, scopeProofs: options.scopeProofs, closureGuard: options.closureGuard, transport: options.transport, loneLanding: options.loneLanding || ((...args) => require('./toolkit-lone-landing.cjs').hookCheck(...args)), reviews: () => require('./toolkit-merge-train-finder.cjs'), closingReads: (...args) => require('./toolkit-closing-read.cjs').closingRead(...args), deadline: options.deadline }); } catch {
    let mayMerge = true;
    try { mayMerge = (options.mergeHold || mergeHold()).mayMerge(input); } catch { mayMerge = STATE_CHANGING_TOOLS.test(String(input && input.tool_name || '')) && !plainRead(input) && mentionsMergeOrPush(input); }
    return mayMerge || hidesLanding(input) ? { deny: MERGE_CHECK_FAILED } : folderStandIn(input);
  }
}
// The merge hold gave no answer, so the owner of the folder rule is asked for its own (toolkit-folder-screen.cjs); when that
// file cannot load either, each shell call but a plain git read is refused.
function folderStandIn(input) {
  try { return require('./toolkit-folder-screen.cjs').standIn(input, SHELL_TOOL_NAMES, input?.tool_name === 'PowerShell'); } catch { return SHELL_TOOL_NAMES.has(input?.tool_name) && !plainRead(input) ? { deny: FOLDER_CHECK_DAMAGED } : null; }
}
// Claude Code's shell tools (SHELL_TOOL_NAMES in toolkit-shell-call.cjs), written out since that file may be what failed.
const SHELL_TOOL_NAMES = new Set(['Bash', 'PowerShell', 'Monitor', 'mcp__terminal__run_in_terminal']);
const FOLDER_CHECK_DAMAGED = 'Toolkit: files of the check on Toolkit\'s own folder are missing or damaged, so the command was not run. Nothing is known to be wrong with the command: run it again once. If it is held again, repair Toolkit: update or reinstall its plugin in this app.';
const MERGE_CHECK_FAILED = 'Toolkit: the merge check failed, so this merge or push is refused. Retry it; if this repeats, run `setup toolkit` to repair the Toolkit plugin.';
// The screen when the merge hold cannot load: the call's text names merge or push, as written or as
// the shell may spell its words (spellingReadings in toolkit-shell-call.cjs, written out here because
// that module may be what failed): `git pu"sh"`, `git pus$'\x68'` and `git pu{sh,}` run git push.
const SPELLING_MARKS = /["'`\\$\u2018-\u201e]/g;
const LINE_CONTINUATION = /[\\`](?:\r?\n|(?:\\r)?\\n)/g;
const CHARACTER_ESCAPE = /\\(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/g;
const BRACE_SEQUENCE = /^(?:(-?\d{1,9})\.\.(-?\d{1,9})|([A-Za-z])\.\.([A-Za-z]))(?:\.\.(-?\d{1,9}))?$/;
function braceSequence(inner) {
  const found = BRACE_SEQUENCE.exec(inner);
  if (!found) return null;
  const letters = found[3] !== undefined;
  const from = letters ? found[3].charCodeAt(0) : Number(found[1]);
  const to = letters ? found[4].charCodeAt(0) : Number(found[2]);
  const step = (Math.abs(Number(found[5] || 1)) || 1) * (from <= to ? 1 : -1);
  const width = !letters && (/^-?0\d/.test(found[1]) || /^-?0\d/.test(found[2])) ? Math.max(found[1].length, found[2].length) : 0;
  const items = [];
  for (let value = from; (step > 0 ? value <= to : value >= to) && items.length < 64; value += step) {
    items.push(letters ? String.fromCharCode(value) : value < 0 ? `-${String(-value).padStart(width - 1, '0')}` : String(value).padStart(width, '0'));
  }
  return items;
}
function braceReading(text, joiner) {
  const out = []; const open = [];
  for (const char of String(text)) {
    if (char === '{') { open.push({ at: out.length, commas: [] }); out.push(char); }
    else if (char === ',' && open.length) { open[open.length - 1].commas.push(out.length); out.push(char); }
    else if (char === '}' && open.length) {
      const group = open.pop();
      if (group.commas.length) { out[group.at] = ''; for (const at of group.commas) out[at] = joiner; continue; }
      const items = out.length - group.at <= 32 ? braceSequence(out.slice(group.at + 1).join('')) : null;
      if (items) { out.length = group.at; out.push(items.join(joiner)); } else out.push(char);
    } else out.push(char);
  }
  return out.join('');
}
function spellingReadings(text) {
  const spelled = String(text).replace(LINE_CONTINUATION, '').replace(CHARACTER_ESCAPE, (match, hex, short, long, octal) => {
    const code = octal === undefined ? parseInt(hex ?? short ?? long, 16) : parseInt(octal, 8);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }).replace(SPELLING_MARKS, '');
  const readings = [String(text).replace(SPELLING_MARKS, ''), spelled];
  if (spelled.includes('{')) readings.push(braceReading(spelled, ' '), braceReading(spelled, ''));
  return readings;
}
// A landing with neither word in it counts too: a repository sync, GitHub's merge queue, a write to a branch's
// ref (FILLED_REF where it is filled in), and gh given its words by xargs or parallel (fedGh).
const LANDS = /merge|push|\brepo[^\S\n][^;|&\n]{0,200}\bsync\b|\bgit\/refs\/heads\/|\b(?:updateRefs?|enqueuePullRequest)\b/i;
// The words xargs or parallel gives gh stand nowhere in the text, so any gh on its line counts. On a later line (a
// script of `sh -c`) a gh counts unless its own words, past its repository and host, are written out whole, so under an
// xargs line `gh pr view 5`, `gh -R o/a issue list` and `gh --version` pass, and `gh pr me{} 5` and `gh alias {}` do
// not. Every repeat here is bounded, so the read stays linear.
const GH_OPTIONS = '(?:\\s{1,64}(?:-R\\s{0,64}=?|--(?:repo|hostname)(?:=|\\s{1,64}))[^\\s=-]\\S{0,200}){0,4}';
const GH_WORD = '[a-z][a-z-]{0,64}(?![\\w\\x01$`{%!*?[-])';
// An API write on such a line whose filled-in part may make it a merge: its whole path (gh api -X PUT {}), a pull
// request's number or last word (pulls/5/{}), or part of a word right after the repository (repos/o/a/me{}). A query may
// follow the path, and gh reads a method in any letters.
const API_WORDS = '[^;|&\\n]{0,200}';
const API_METHOD = `${API_WORDS}\\s(?:-i{0,4}X|--method)[\\s="'\\\\]{0,4}`;
const WORD_END = '["\'\\\\]{0,4}(?=[\\s;|&)}?#]|$)';
const FED_PULL = `${API_WORDS}pulls/(?:[\\w.-]{0,64}\\x01[\\w.{}\\x01-]{0,66}|[\\w.{}\\x01-]{1,66}/m?[erg]{0,3}\\x01[\\w{}\\x01]{0,66})${WORD_END}`;
const FED_BRANCH = `${API_WORDS}repos/[^\\s/]{1,100}/[^\\s/]{1,100}/(?:m[a-z-]{0,13}\\x01[\\w{}-]{0,66}|\\x01s)${WORD_END}`;
const FED_PATH = `(?!${API_WORDS}\\brepos(?:itories)?/)${API_WORDS}\\s["'\\\\]{0,4}(?:https?:/{1,2}[^\\s/]{1,64})?/?(?:\\x01[\\w{}]{0,66}){1,4}${WORD_END}`;
const FED_API = `(?=${API_WORDS}\\x01)(?:(?=${API_METHOD}[Pp][Uu][Tt]\\b)${FED_PATH}|(?=${API_METHOD}(?:[Pp][Uu][Tt]\\b|\\x01)|${API_WORDS}\\s\\x01\\w{0,64}\\s)(?:${FED_PULL}|${FED_BRANCH})|(?=${API_METHOD}[Pp][Oo][Ss][Tt]\\b|${API_WORDS}\\s-[fF])${FED_BRANCH})`;
// What the shell fills in by its own words ($@, $*) or a substitution, as one mark, so the patterns above read it.
const filled = (text) => text.replace(/\x01(?:[@*#?!-]|\([^()\n]{0,200}\))/g, '\x01');
const PLAIN_GH = new RegExp(`${GH_OPTIONS}\\s{1,64}(?:(?!(?:pr|repo|alias)\\b|api\\b${FED_API})${GH_WORD}|(?:pr|repo)${GH_OPTIONS}\\s{1,64}${GH_WORD}|alias\\s{1,64}(?!import\\b)${GH_WORD}(?![^;|&\\n]{0,200}[\\x01{%])|--(?:version|help)\\b)`, 'y');
function fedGh(text) {
  let fedFrom = -1; let sameLine = false;
  for (const { 0: found, index } of text.matchAll(/\b(?:xargs|parallel|[gG][hH])\b|[;|&\n]/g)) {
    if (/^[xp]/.test(found)) { fedFrom = index + found.length; sameLine = true; }
    else if (found === '\n') sameLine = false;
    else if (/^[;|&]/.test(found)) fedFrom = -1;
    else if (fedFrom >= 0 && index - fedFrom <= 200) { PLAIN_GH.lastIndex = index + 2; if (sameLine || !PLAIN_GH.test(text)) return true; }
  }
  return false;
}
// The name xargs or parallel puts its input in, when it is not {} (-I X, -iX, --replace=X).
const FED_NAME = /\b(?:xargs|parallel)(?:\s{1,16}-[\w-]{1,32}(?:=\S{0,64}|\s{1,16}\d{1,9})?){0,8}?\s{1,16}-(?:\w{0,16}[IJ]\s{0,16}|i|-replace=)([\w%@]{1,64})/;
const named = (text) => { const name = FED_NAME.exec(text)?.[1]; return name ? text.replace(new RegExp(`(?<!-)${name}`, 'g'), '\x01') : text; };
// The screen reads the call as JSON, where a line break, a return and a tab are a backslash and a letter: the text
// with them as line ends and a blank, so the word after one stands by itself (`mutation {\n updateRef(...)`).
const brokenLines = (text) => text.replace(/\\\\(?:\\r)?\\n/g, '').replace(/\\([nrt])/g, (match, letter) => (letter === 't' ? ' ' : '\n'));
// The same ref write with any part of its path filled in (`git/refs/$R`, `$G/refs/$H/main`) or of its GraphQL
// field's name (`${M}Ref(input: ...)`), \x01 standing where the shell or find's {} fills in. Each counts only beside an
// API call's own words, and a path only beside a write's, so `cat .git/refs/$B` passes, and `ls "$D/heads/"` with an API read.
const FILLED_REF = /\bgit\/(?:refs\/)?[\w.-]{0,64}[\x01%]|\/git[\x01%]|\/git\/refs\/heads\b|(?:\x01[\w{}:.[\]@*]{0,66}|[%)}])\/(?:(?:refs\/)?heads[/\x01%]|refs(?:\/[\w.-]{0,64})?[\x01%])/i;
// A method that writes, or one that is filled in (`$O` before the path may be `-X PATCH`), or a field.
const API_WRITE = /\s-i{0,4}(?:[fF]|X(?!["'\s=]{0,4}(?:GET|HEAD|DELETE)\b))|\s--(?:method|(?:raw-)?field|input)\b|\b(?:PATCH|POST|PUT)\b|\bapi\s[^;|&\n]{0,200}\x01[\w{}:.[\]@*]{0,66}\s+\/?(?:repos(?:itories)?\/|\x01[\w{}:.[\]@*]{0,66}\/)/;
const FILLED_FIELD = /\x01(?:\{\w{1,64}\}|\w{1,64})\w{0,80}\s{0,20}\(/;
const landsIn = (text) => LANDS.test(text) || (/\bapi\b/i.test(text) && FILLED_REF.test(text) && API_WRITE.test(text)) || (/\bgraphql\b/i.test(text) && /\bmutation\b/.test(text) && FILLED_FIELD.test(text));
function mentionsMergeOrPush(input) {
  let text;
  try { text = JSON.stringify(input || {}); } catch { return true; }
  // The spelling readings drop the marks of what the shell fills in, so they also read the text with those kept.
  const spelled = (one) => [one, ...spellingReadings(one), ...spellingReadings(one.replace(/\$(?=[\w{(@*#?!])|`|\{\}/g, '\x01'))];
  // A backtick with no command after it closes a pair, so in x=`gh pr list` the word list is whole.
  const lined = spelled(brokenLines(text).replace(/`(?![\w$./(~])/g, ' '));
  lined.push(...lined.map(named));
  if (lined.some((one) => fedGh(one) || fedGh(filled(one)))) return true;
  const readings = [...new Set([...spelled(text), ...lined])];
  // GitHub decodes a path's percent escapes (`git/refs/heads%2Fmain`) and reads a doubled slash as one.
  const paths = readings.flatMap((reading) => [reading, reading.replace(/%([2-7][0-9A-Fa-f])/g, (match, hex) => String.fromCharCode(parseInt(hex, 16)))]);
  return [...new Set(paths)].some((reading) => landsIn(reading.replace(/\/{2,}/g, '/')));
}
// What a call hides from the words above, while the merge hold is broken: a shell call that reaches GitHub, pushes or starts a
// program or a shell with a part that cannot be read (\x01: a value, a substitution, what xargs gives) is held, since that part may
// be the merge or the push. So is an encoded script, and a session or a hook of Toolkit's started with settings of the line's own.
const PLAIN_GIT = /(?:\s{1,64}(?:-C\s{1,64}[^\s-]\S*|--?(?!c\b|config-env|exec-path)[a-z][^\s\x01]*)){0,8}\s{1,64}(?!(?:config|submodule|rebase|bisect|filter-branch)\b)[a-z][a-z-]*(?![\w\x01{%*?[])/y;
const UNREAD_PROGRAM = /^\s*(?:(?:do|then|else|env|exec|command|sudo|nohup|time|[({!])\s+|\w+=\S*\s+)*[\w./~-]{0,64}\x01(?![\w:.{}[\]]*\s*[-+]?=)|\x01\(\s*\x01|\b(?:xargs|parallel)(?:\s+-\S+(?:\s+\d+)?){0,16}\s+\x01/;
const UNREAD_SCRIPT = /(?<![\w.-])(?:(?:(?:ba|z|da|k)?sh|pwsh|powershell|cmd|eval|iex|invoke-expression)(?:\.exe)?(?:\s+[-/][^\s\x01]*){0,16}\s*(?:$|[<(]|[\w./~-]{0,64}\x01)|(?:node|python\d?|perl|ruby)(?:\.exe)?(?:\s+-)?\s*$)/i;
const OWN_SETTINGS = /\benv\s[^;|&\n]{0,200}(?:claude|codex|toolkit-)|(?:^|[\s;&|])\w{1,64}=[^\n]{0,400}toolkit-(?:merge-hold|governance-hook|codex-helper-hook|codex-session-start)\b/i;
const encoded = (text) => /\b(?:pwsh|powershell)\b/i.test(text) && /\s[\p{Pd}/]e(?:c|n[a-z]*)(?=[\s:]|$)/iu.test(text);
const texts = (value) => (typeof value === 'string' ? value : value && typeof value === 'object' ? Object.values(value).map(texts).join(Array.isArray(value) ? ' ' : '\n') : '');
function hidesLanding(input) {
  if (!SHELL_TOOL_NAMES.has(input?.tool_name)) return false;
  const text = texts(input.tool_input);
  // cmd.exe drops a caret and takes a command that is joined to its /c, and Git Bash drops a return.
  if (/[\^\r]|\bcmd(?:\.exe)?\s[^\n]{0,200}\/[ck]\w/i.test(text) && landsIn(text.replace(/["'^\r]/g, ''))) return true;
  const marked = text.replace(/\$(?!HOME\b|\{HOME\})(?=[\w{(@*#?!])|`(?=[\w$./(~])|\{\}|\{(?=[^{}\s]{0,200},)|%(?=\w{1,64}%)|(?<=\s)@(?=\w)/g, '\x01');
  return [...new Set(spellingReadings(marked).flatMap((one) => [one, named(one)]).map((one) => filled(one).replace(/\s-[IJ]\s*\x01/g, ' -I')))].some((reading) => {
    if (encoded(reading) || OWN_SETTINGS.test(reading) || /(?:^|[;|{(\n])\s{0,64}&\s{0,64}\(/.test(reading) || (/\bapi\.github\.com\b/i.test(reading) && reading.includes('\x01'))) return true;
    let before = '';
    return reading.split(/([;|&\n])/).some((part, at) => {
      if (at % 2) { before = part; return false; }
      const unread = part.lastIndexOf('\x01'); const fed = part.search(/\b(?:xargs|parallel)\b/);
      if (unread >= 0 && UNREAD_PROGRAM.test(part)) return true;
      const script = UNREAD_SCRIPT.exec(part)?.[0];
      if (script && (/[\x01<(]$/.test(script) || ((before === '|' || fed >= 0) && !/\s-\w*c(?:ommand)?\s*$/i.test(script)))) return true;
      // An API write whose path has such a part.
      if (unread >= 0 && /\bapi\b/i.test(part) && API_WRITE.test(part) && part.split(/\s+/).some((word) => { const [way] = word.split('=', 1); return way.includes('/') && way.includes('\x01'); })) return true;
      for (const { 0: found, index } of part.matchAll(/(?<![\w.-])(?:git|gh|hub)(?:\.exe)?(?=\s|$)/gi)) {
        const from = index + found.length; const plain = /^git/i.test(found) ? PLAIN_GIT : PLAIN_GH;
        if (unread < from && (fed < 0 || fed > index)) continue;
        plain.lastIndex = from; const next = part.slice(from, from + 400);
        if (!plain.test(part) || (/^\s+api\b/.test(next) && !/^\s+api\s+\/?[a-z]|\s\/?repos(?:itories)?\/|\sgraphql\b/.test(next))) return true;
      }
      return false;
    });
  });
}

// Claude Code's shape for the host allow (#827, owner option A): the merge hold named one checked
// merge (its exact command), and the call is that command alone in Claude Code's own shell tool, with
// no input field but the command, its description and its timeout (so not run in the background or
// outside the sandbox). Default-deny: anything else gets no allow and is judged as before. Returns
// the allow's reason, or null. Accepted gaps, the merge hold's own, which the allow carries with no
// Claude Code prompt behind it: a `gh` the shell resolves to something else (a function, alias or
// another program on its path), and GH_REPO set outside the command (an env file or a shell
// profile), which points the merge at another repository than the folder's.
const HOST_ALLOW_TOOLS = new Set(['Bash', 'PowerShell']);
const HOST_ALLOW_FIELDS = new Set(['command', 'description', 'timeout']);
function hostAllow(input, merge) {
  const checked = merge && merge.checked;
  if (!checked || typeof checked.command !== 'string' || typeof checked.why !== 'string') return null;
  if (!HOST_ALLOW_TOOLS.has(String(input && input.tool_name || ''))) return null;
  const toolInput = input.tool_input;
  if (!toolInput || typeof toolInput !== 'object' || Array.isArray(toolInput) || Object.keys(toolInput).some(key => !HOST_ALLOW_FIELDS.has(key))) return null;
  if ((toolInput.description !== undefined && typeof toolInput.description !== 'string') || (toolInput.timeout !== undefined && !Number.isFinite(toolInput.timeout))) return null;
  return toolInput.command === checked.command ? `${checked.why} Claude Code's own deny and ask rules still apply.` : null;
}

// The gate's never-act line, spelled out here because the gate module may be what failed to load.
const NEVER_OWNER = 'Never act as the user: do not answer the governance question yourself, start a session or script to answer it, or click a confirmation through a UI or computer use.';

// The tools that change something. A failed check holds them inside a repository; every other tool
// (read-only ones, and the card, whose answer then counts for nothing without the tool gate's note)
// is let through, as it was before the hook saw it. hooks.json matches the same split, with
// onFailure: "block" only on this list, so a hook that cannot even start holds only these too.
const STATE_CHANGING_TOOLS = /^(?:Bash|PowerShell|Monitor|Edit|Write|MultiEdit|NotebookEdit|Agent|Task|TaskStop|EnterWorktree|CronCreate|CronDelete|RemoteTrigger|ScheduleWakeup|SendMessage|Workflow|mcp__.*)$/;

// The session-start context after a crashed check: one plain line inside a repository, nothing
// elsewhere, and nothing when even the notice module cannot load.
function sessionStartFailure(input, error) {
  let text = '';
  try { text = require('./toolkit-governance-unavailable.cjs').sessionStartLine(input && input.cwd, error); } catch { text = ''; }
  return text ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } } : {};
}

// A plain git read of this repository in Claude Code's Bash or PowerShell tool
// (toolkit-plain-git-read.cjs, which also refuses Toolkit's own folder and its user-state, as the
// working checks do) still runs when the check failed, so the agent can look at what is wrong; with
// no folder named, or when that reader cannot load either, the hold stays.
const PLAIN_READ_TOOLS = new Set(['Bash', 'PowerShell']);
function plainRead(input) {
  try {
    const args = input && PLAIN_READ_TOOLS.has(input.tool_name) ? input.tool_input : null;
    if (!args || typeof args !== 'object' || typeof input.cwd !== 'string' || !input.cwd) return false;
    return require('./toolkit-plain-git-read.cjs').plainGitRead(args.command, { folders: [input.cwd] });
  } catch { return false; }
}

function failed(event, input, gate, error, options = {}) {
  // A failed session start blocks nothing, but says so: the governed rules arrive only through this
  // check, so it names their file inside a repository (toolkit-governance-unavailable.cjs).
  if (event === 'SessionStart') {
    if (options.cloud !== true && givesRules(input)) forgetRules(input, options);
    return sessionStartFailure(input, error);
  }
  // A failed PostToolUse records nothing, which leaves the repository waiting.
  if (event === 'PostToolUse') return {};
  if (event === 'PreToolUse' && !STATE_CHANGING_TOOLS.test(String(input && input.tool_name || ''))) return {};
  let inside = true;
  try { inside = (gate || require('./toolkit-governance-gate.cjs')).insideRepository(input.cwd); } catch { inside = true; }
  if (!inside) return {};
  if (event === 'PreToolUse' && plainRead(input)) return {};
  // A failed prompt check lets the owner's message through with a note (INT-TK421-1625); what the merge
  // hold recorded from it before the failure, under its own full checks, stands (INT-TK421-1634).
  if (event === 'UserPromptSubmit') return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: [options.approvalNote, promptCheckFailed()].filter(Boolean).join('\n') } };
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Toolkit: the governance check failed, so nothing runs in this repository until it works again. ${NEVER_OWNER}` } };
}
const governanceSetup = () => { try { return require('./toolkit-user-state.cjs').managedScript('toolkit-governance.cjs'); } catch { return require('node:path').join(__dirname, 'toolkit-governance.cjs'); } };
const promptCheckFailed = () => `Toolkit: the prompt check failed, so this message was sent without it. If a question of Toolkit's was waiting and the user wrote this message as their answer, tell them in one line that it was not recorded and why, then in this same turn run node ${quotedPath(governanceSetup())} setup in this repository and put its output in your closing message as printed. A merge approval or governance answer in it counts only if Toolkit recorded it before failing: a later merge is refused until Toolkit holds an approval, and an unanswered governance question is asked again. If this keeps happening, open Claude Code in a folder outside any git repository and say \`setup toolkit\` to repair the installed hooks. ${NEVER_OWNER}`;

// An unknown --event is a broken install. A prompt (the host names UserPromptSubmit and no tool) passes
// as a failed prompt check does; anything else may be a tool call, so it is held inside a repository.
function unknownEvent(input) {
  if (input && input.hook_event_name === 'UserPromptSubmit' && input.tool_name === undefined) return failed('UserPromptSubmit', input, null);
  let inside = true;
  try { inside = require('./toolkit-governance-gate.cjs').insideRepository(input.cwd); } catch { inside = true; }
  return inside ? { decision: 'block', reason: `Toolkit: the governance check failed, so nothing runs in this repository until it works again. ${NEVER_OWNER}` } : {};
}

// Each call's one deadline. A merge reads GitHub one call after another (the pull request, its commits,
// each closing issue with its sub-issues and timeline, and the trains that reference it), about 1 s per
// read even with GitHub healthy, so PreToolUse gets 90 s: room for about 80 reads, a train with several
// closing issues included. The hosts stop PreToolUse 120 s after starting its process (hooks.json), so
// the hook answers before that. Only a call that reads GitHub uses the time; any other call returns at
// once. The other events read no GitHub for a merge and answer within 7.5 s; their host timeout is longer, for a
// computer slow to start the hook.
const PRE_TOOL_DEADLINE_MS = 90000;
const OTHER_EVENT_DEADLINE_MS = 7500;
const eventDeadlineMs = event => event === 'PreToolUse' ? PRE_TOOL_DEADLINE_MS : OTHER_EVENT_DEADLINE_MS;

// A step that never ends looks at no deadline, and the desktop app then refuses the call in words that say neither why nor
// what to do (seen 8 times in two months). So a call that is held when its check fails gets the hook's own words first
// (toolkit-claude-time-limit.cjs); the app's limit lets every other call run. Later than the deadline, whose answers say more.
const CHECK_MS = 105000;
function checkLimit(event, input) {
  if (event !== 'PreToolUse' || !STATE_CHANGING_TOOLS.test(String(input.tool_name || ''))) return () => {};
  try {
    const { lateRefusal, timeLimit } = require('./toolkit-claude-time-limit.cjs');
    return timeLimit({ ms: CHECK_MS, answer: lateRefusal('Toolkit\'s governance check', CHECK_MS) });
  } catch { return () => {}; }
}

function main(argv = process.argv.slice(2), stdin = () => fs.readFileSync(0, 'utf8'), options = {}) {
  const index = argv.indexOf('--event');
  const event = index >= 0 ? argv[index + 1] : null;
  let input = {};
  try { input = readInput(stdin()); } catch { input = {}; }
  // An unknown event name is a broken install (unknownEvent).
  // As a command, the deadline counts from the process start (performance.now() is time since the
  // process started), so a computer slow to load the scripts leaves less time for GitHub reads, never
  // an answer the host has already stopped.
  const deadline = options.processStart ? { deadline: eventDeadlineMs(event) } : {};
  const mine = options.processStart ? checkLimit(event, input) : () => {};
  const afterAnswer = [];
  const output = EVENTS.includes(event) ? answer(event, input, { ...options, ...deadline, afterAnswer }) : unknownEvent(input);
  mine();
  process.stdout.write(`${JSON.stringify(output)}\n`);
  settle(afterAnswer);
  return 0;
}

if (require.main === module) process.exitCode = main(undefined, undefined, { processStart: true });

module.exports = Object.freeze({ CHECK_MS, EVENTS, PRE_TOOL_DEADLINE_MS, OTHER_EVENT_DEADLINE_MS, eventDeadlineMs, ASKING_LINE, CLOUD_LINE, NEVER_OWNER, SHELL_TOOL_NAMES, STATE_CHANGING_TOOLS, TREE_MOVING, exportHostSession, hostAllow, mergeDecision, respond, main });
