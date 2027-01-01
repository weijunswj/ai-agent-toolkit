'use strict';

// The hook checks for per-repository governance, shared by the Claude Code and Codex hooks. Nothing
// is ever held for the governance question: an undecided repository counts as off, work carries on,
// and the user is asked once per run of a session until a decision is merged.
//
//   - GovernanceGate reads where a working directory stands: a plain folder, a decided repository,
//     an undecided one this run has or has not been asked about, a pending decision pull request,
//     or a state that could not be checked. The state lives only in the user-state files: nothing
//     is written into the repository or folder.
//   - PromptHold is the UserPromptSubmit core. The first own message of a run in an undecided
//     github.com repository is let through with the question attached once, as text for the agent to
//     put to the user; whether it shows as text or a card is the app's choice (INT-TK421-1389). The
//     run is noted as asked (AskedRuns) and is not asked again; the next session is. The user
//     answers by sending `toolkit governance enable` or `disable` as a whole message (`decline` is
//     the older word for disable), or in their own words or taps: their next own reply after the
//     question (a typed message, or a card tap through PostToolUse, carded) goes to the agent with a
//     one-use reply ticket (ReplyTickets, owner decision of 28 Oct), and the agent records what the user means with
//     toolkit-governance-answer.cjs, or, when unsure, has the user confirm one named answer, whose
//     reply can record only that answer. An answer counts only in the run that was asked
//     (SessionEpochs). A session another session or a Toolkit launcher started is never asked and
//     never answers. The only messages blocked are answers that cannot count.
//   - ToolGate is the PreToolUse core. It refuses no tool because a repository is undecided. In
//     every folder, exact checks stop an agent answering the question for the user: a command that
//     runs the governance CLI with a decision (or names a host next to the full answer phrase), an
//     edit to Toolkit's user-state files, and a prompt the agent schedules for itself while the
//     reply is awaited or that carries the full answer. It refuses no question card.
//     Reading free text for a host launch or a session resume or fork is not a hook: the written
//     rule (safety-gates playbook) covers it.
//   - sessionLine is the one SessionStart line that states the effective state.
//
// A failure of these checks is handled by the hook entry scripts, which keep their own fail-closed
// behaviour. Nothing here is printed to logs.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const governance = require('./toolkit-governance-state.cjs');
const bindingCache = require('./toolkit-governance-binding.cjs');
const { normaliseHost } = governance;
const { MAX_DELIVERIES, deliveryHash, currentReceipts, deliveryReceipt } = require('./toolkit-projects-delivery.cjs');
const { BEHIND_NOTE, BankTickets, REMOVE_QUESTION, REMOVE_TURN_OFF, UNHEARD_REPLY, bankTicketContext, bankTicketCommand, overNow, removeTicketCommand } = require('./toolkit-governance-bank.cjs');
const { NEVER_OWNER, UNHEARD, answersLike, refusedText, unreadReason } = require('./toolkit-governance-unheard.cjs');
const { KeptAnswers, OwnerWords } = require('./toolkit-governance-words.cjs');
const { AskedRuns, EPOCH, NOT_NOW_BASENAME } = require('./toolkit-governance-asked-runs.cjs');
const { notOwner, refusal, sayOnce, unrecorded } = require('./toolkit-message-sender.cjs');
const { managedScript, programmeCommand } = require('./toolkit-user-state.cjs');

// Earlier versions kept held messages in this file. Nothing is held now; the session-start hook
// removes the file, which is Toolkit's own, because its text is never delivered again.
const RETIRED_HELD_BASENAME = 'held-prompts.v1.json';
// A pending confirmation older than this is dropped: its session is long gone.
const MAX_CONFIRM_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SESSIONS_FOLDER = 'governance-sessions.v1';
const SESSION_SCHEMA = 'toolkit.governance-session.v1';
const MAX_SESSIONS = 256;
// Session and repository marks past the newest MAX_SESSIONS are kept while their last start is
// under SESSION_MARK_KEEP_MS old, up to MAX_SESSION_MARKS in all. A mark removed sooner made the
// owner's chat, reopened by the app after a PC restart, lose the record that the user started it,
// and with it the merge card.
const SESSION_MARK_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SESSION_MARKS = 4096;
const RESUMED_SOURCES = Object.freeze(['resume', 'fork']);
const LAUNCHER_MARKERS = Object.freeze(['TOOLKIT_GATE_ROLE', 'TOOLKIT_NATIVE_HELPER_BINDING', 'TOOLKIT_CLAUDE_TASK_PROFILE_SHA256']);
// Toolkit's Claude Code session-start hook exports the session's own id under this name for the shell
// commands that session runs. A host session an agent starts from one of those commands inherits it,
// sees an id that is not its own, and is treated as automation, not the user typing. A copy of
// toolkit-governed-repo.cjs HOST_SESSION_VARIABLE, kept like LAUNCHER_MARKERS (a test checks it).
const HOST_SESSION_VARIABLE = 'TOOLKIT_HOST_SESSION';

// The answer is the whole prompt, in any letter case, with surrounding spaces or one final full stop.
// `decline` is kept as the older word for `disable`.
const ANSWER = /^\s*toolkit governance (enable|disable|decline)\.?\s*$/i;
// It counts only in a run of the host session that was asked the question. A bare yes, no or later is
// not read here: without a hold it may answer something else, so the user's next own message after
// the question goes to the agent to read, with a reply ticket (ReplyTickets).
// The reply the answer above is read from. Claude Code and Codex hand the hook what the user typed,
// bare. A Claude Projects thread hands a Remote Control session each message the user sends there
// wrapped in one `<wake>` envelope; the user's own words are the one message in it marked as the
// trigger, from a human the session works for. Anything else in an envelope (a coordinator's relay
// of the user's words, a scheduled task, another person, extra text, a broken envelope) reads as
// no reply at all, so it never answers.
const WAKE = /^\s*<wake((?:\s+[\w-]+="[^"<>]*")*)\s*>([\s\S]*)<\/wake>\s*$/;
// The envelope's body is only `project` and `thread` tags and `message` elements whose text holds no
// markup but the host's `attachment` elements (a file or image the person sent); it is matched whole,
// as sent, so no other tag inside a message is ever read as part of the frame. The host may end the
// envelope with `system-note` elements of its own, after the frame and holding no markup: they are
// set aside first and never read as the reply.
const WAKE_ATTRIBUTES = '(?:\\s+[\\w-]+="[^"<>]*")*';
const WAKE_ATTACHMENT = `<attachment${WAKE_ATTRIBUTES}\\s*(?:\\/>|>\\s*<\\/attachment>)`;
const WAKE_INNER = `[^<]*(?:${WAKE_ATTACHMENT}[^<]*)*`;
const WAKE_NOTE = new RegExp(`^<system-note${WAKE_ATTRIBUTES}\\s*>[^<]*<\\/system-note>$`);
function withoutNotes(body) {
  let rest = body.trimEnd();
  while (rest.endsWith('</system-note>')) {
    const start = rest.lastIndexOf('<system-note');
    if (start < 0 || !WAKE_NOTE.test(rest.slice(start))) break;
    rest = rest.slice(0, start).trimEnd();
  }
  return rest;
}
const WAKE_MESSAGE = new RegExp(`<message(${WAKE_ATTRIBUTES})\\s*>(${WAKE_INNER})<\\/message>`, 'g');
function frameBody(body, name) {
  const text = body.trim();
  const open = new RegExp(`^<${name}${WAKE_ATTRIBUTES}\\s*>`).exec(text);
  const close = `</${name}>`;
  return open && text.endsWith(close) ? text.slice(open[0].length, -close.length).trim() : null;
}
// The reply with where it came from: { text, id, wrapped, markup, approvalEligible, sentAt }.
// approvalEligible is true only for a well-formed direct Projects mention with no decoded markup;
// sentAt lets the approval store reject old deliveries after their replay markers expire.
// id is the thread message's id, or
// null for bare text; wrapped says the text came from a Projects envelope, and markup that bare text
// carries tags (a relay, a reminder or another wrapped message), so it is not the user typing.
const ANY_TAG = /<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?\/?>/;
// Decode only to detect frame markup, never to create an approval. Repeated encoding must not
// hide a wrapper beside a valid approval line. Four passes bound the work on plain prompts.
function hasFrameMarkup(text) {
  let decoded = text;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = decoded.replace(/&(amp|lt|gt|#\d+|#x[0-9a-f]+);/gi, (entity, name) => {
      if (!name.startsWith('#')) return ({ amp: '&', lt: '<', gt: '>' })[name.toLowerCase()];
      const point = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
    });
    if (next === decoded) break;
    decoded = next;
  }
  return /<\/?(?:wake\b|[A-Za-z][\w-]*(?=[\s/>]|$))|&(?:lt|#0*60|#x0*3c);\/?[A-Za-z]/i.test(decoded);
}
// Whether a message is the user's own words that a reply ticket may be given for: the trigger
// message of a Projects envelope from the person the session works for, or bare text with no tags
// (a coordinator's relay, a reminder or a scheduled task is never one). `other` is the host entry's own proof
// that the app or another session sent it (PromptHold `author`), whatever its text.
function ownTyped(message) { return message.other !== true && message.text.trim() !== '' && (message.wrapped ? message.approvalEligible === true : !message.markup && !hasFrameMarkup(message.text)); }
// Whether that message is toolkit governance or another phrase for it. A command reader that cannot load, as in a
// half-finished update, says no: it never holds the message.
function guideTyped(message) {
  try { return ownTyped(message) && require('./toolkit-commands.cjs').typedCommand(message.text)?.action === 'guide'; } catch { return false; }
}
function ownerMessage(prompt) {
  const text = String(prompt || '');
  const wake = WAKE.exec(text);
  if (!wake) return { text, id: null, wrapped: false, markup: ANY_TAG.test(text), approvalEligible: false };
  const none = { text: '', id: null, wrapped: true, markup: false };
  if (text.length > 256 * 1024) return none;
  // Check every frame attribute too: conflicting wake, project or thread attributes are ambiguous.
  for (const tag of text.matchAll(/<[\w-]+((?:\s+[\w-]+="[^"<>]*")*)\s*\/?>/g)) {
    const names = [...tag[1].matchAll(/([\w-]+)="/g)].map(match => match[1]);
    if (new Set(names).size !== names.length) return none;
  }
  const body = withoutNotes(wake[2]);
  let frame = frameBody(body, 'project');
  if (frame === null) return none;
  if (frame.startsWith('<thread')) frame = frameBody(frame, 'thread');
  if (frame === null) return none;
  // Scan messages once and check the gaps. A repeated whole-frame regexp can backtrack over long
  // malformed whitespace; explicit frame boundaries keep that failure path bounded too.
  const matches = [...frame.matchAll(WAKE_MESSAGE)];
  let end = 0;
  for (const match of matches) {
    if (frame.slice(end, match.index).trim() !== '') return none;
    end = match.index + match[0].length;
  }
  if (!matches.length || frame.slice(end).trim() !== '') return none;
  const messages = matches.map(([, attributes, inner]) => ({
    attributes: [...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]),
    inner,
  }));
  // An attribute given twice could say two things; such a message is read as no reply.
  if (messages.some(message => new Set(message.attributes.map(([name]) => name)).size !== message.attributes.length)) return none;
  for (const message of messages) message.attributes = Object.fromEntries(message.attributes);
  const triggers = messages.filter(message => message.attributes.trigger === 'true');
  if (triggers.length !== 1 || triggers[0].attributes.from !== 'human' || triggers[0].attributes.trust !== 'principal') return none;
  // A message that carries a file or image is not a typed reply, whatever text is beside it.
  if (triggers[0].attributes['has-attachments'] !== undefined || triggers[0].inner.includes('<')) return none;
  const reply = triggers[0].inner.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (entity, name) => {
    if (!name.startsWith('#')) return ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[name] || entity;
    const point = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
  });
  const id = typeof triggers[0].attributes.id === 'string' && triggers[0].attributes.id !== '' ? triggers[0].attributes.id : null;
  // Merge and governance authority use only a fresh direct mention with a bounded message id.
  // Their independent state owners check time and replay; decoded markup grants neither.
  const wakeAttributes = Object.fromEntries([...wake[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
  const approvalEligible = wakeAttributes.reason === 'mention' && triggers[0].attributes.mention === 'true'
    && id !== null && /^[A-Za-z0-9_.:-]{1,256}$/.test(id)
    && !messages.some(message => message.attributes['has-attachments'] !== undefined)
    // Remaining non-tag entities are rejected per line by approvalsIn, preserving other lines.
    && !body.includes('<attachment') && !/[<>]/.test(reply) && !hasFrameMarkup(reply);
  return { text: reply, id, sentAt: triggers[0].attributes['sent-at'] || null, wrapped: true, markup: false, approvalEligible };
}
// An agent's command that would answer for the user: the governance CLI script with a decision, or a
// host name next to the full answer phrase. Both are exact matches. A command that only names Claude
// or Codex next to a bare yes, no or ok (a metadata save, a report, a commit message) is data and
// passes: what stops a nested session answering is the same-run rule above (it was never asked, so
// nothing it sends answers) together with the refusal of sessions another session started.
function answerCommand(text) {
  return decisionAfterScript(text)
    || (/\b(?:claude|codex)\b/i.test(text) && /toolkit governance (?:enable|disable|decline)\b/i.test(text));
}
// The governance CLI given a decision word anywhere after it in the same command, so options before
// the decision (`--json enable`, `--repo . disable`) count too. Read word by word, in linear time.
// `--answers` and `--ticket` answer the governance bank; only the exact ticketed command passes (ToolGate).
// A governance bank reply (`setup --answers`) on one line, exact or not.
const BANK_ANSWER_ATTEMPT = /toolkit-governance\.cjs\b[^\r\n]*?\s--answers\b/i;
const DECISION_WORDS = new Set(['enable', 'disable', 'decline', 'migrate', '--answers', '--ticket']);
function decisionAfterScript(text) {
  const pattern = /toolkit-governance\.cjs/gi;
  for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
    const rest = text.slice(found.index + found[0].length).split(/[;&|\r\n]/, 1)[0];
    if (rest.split(/\s+/).some(word => DECISION_WORDS.has(word.replace(/^["']+|["']+$/g, '').toLowerCase()))) return true;
  }
  return false;
}

// The proposal code run from the shell: a runtime with the module named (its tests excepted).
function proposalRun(text) {
  return /\b(?:node|bun|deno)(?:\.exe)?\b/i.test(text) && /toolkit-governance-proposal(?!\.test)\b/i.test(text);
}
const TICKET_ARGUMENTS =/\b(?:confirm-)?(?:yes|no|later)\s+[0-9a-f]{32}\b/i;
const USER_STATE_PATH = /[\\/]\.ai-agent-toolkit[\\/]user-state(?:[\\/]|$)/i;
const EDIT_TOOLS = /^(?:Edit|Write|MultiEdit|NotebookEdit|apply_patch)$/;
const { SHELL_TOOLS, ShellCall } = require('./toolkit-shell-call.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };
// Tools that schedule a prompt for the session itself.
const SCHEDULE_TOOLS = /^(?:CronCreate|ScheduleWakeup|RemoteTrigger)$/;

const askedRuns = ({ registryOptions, now }) => new AskedRuns({ folder: governance.userStateDirectory(registryOptions), now });

class GovernanceGateError extends Error {
  constructor(code) {
    super(code);
    this.name = 'GovernanceGateError';
    this.code = code;
  }
}

function codeOf(error) {
  return error && typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : 'UNEXPECTED';
}

// The command a person types in a terminal; there is no `toolkit` executable.
function terminalCommand(subcommand) {
  return `node ${quotedPath(path.join(__dirname, 'toolkit-governance.cjs'))} ${subcommand}`;
}

// ---- gate -------------------------------------------------------------------------------------

class GovernanceGate {
  #stateReader; #asked; #epochs; #proposals; #transport; #refreshBinding;

  constructor({ registryOptions = {}, stateReader = null, now = () => new Date(), environment = process.env, proposalTransport = null, refreshBinding = null } = {}) {
    const { GovernanceProposals, GitHubProposalTransport } = require('./toolkit-governance-proposal.cjs');
    this.#transport = proposalTransport || (registryOptions.testOnly || environment.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null : new GitHubProposalTransport());
    this.#proposals = new GovernanceProposals({ registryOptions, now, transport: this.#transport });
    this.#refreshBinding = refreshBinding || ((cwd, budget) => governance.refreshMergedBinding(cwd, registryOptions, budget));
    this.#stateReader = stateReader || (cwd => governance.governanceState(cwd, registryOptions));
    this.#asked = askedRuns({ registryOptions, now });
    this.#epochs = new SessionEpochs({ registryOptions, now });
  }

  // { open, reason, state } where reason is one of 'no-git' (a plain folder, DISABLED
  // automatically), 'decided', 'undecided' (the github.com question, not yet put to this run of the
  // session), 'asked' (this run was asked), 'pending' or 'unavailable'. `open` is true while the
  // question is open ('undecided' or 'asked'). Nothing is ever held for it: the repository counts as
  // off until a decision is merged. Identity and the state module decide; nothing is written into
  // the repository or folder. "Asked" lasts for the run of the session that was asked (its mark).
  evaluate(cwd, { sessionId = null, refreshPending = false } = {}) {
    let state = this.#stateReader(cwd);
    // Only a new prompt rechecks a known published proposal, never every tool call.
    if (refreshPending && this.#transport && state.state === 'UNDECIDED') {
      const deadline = Date.now() + require('./toolkit-governance-proposal.cjs').PROMPT_BUDGET_MS;
      try {
        const checked = this.#proposals.refreshPrompt(cwd, deadline);
        if (!checked.ok) return Object.freeze({ open: false, reason: 'unavailable', state });
        if (checked.closed) {
          const refreshed = this.#refreshBinding(cwd, { deadline });
          if (Date.now() >= deadline || refreshed?.refreshed === false) return Object.freeze({ open: false, reason: 'unavailable', state });
          state = this.#stateReader(cwd);
          this.#proposals.settle(cwd, state);
        }
      } catch { return Object.freeze({ open: false, reason: 'unavailable', state }); }
    }
    const verdict = (open, reason, pending = null) => Object.freeze({ open, reason, state, pending });
    if (state.state === 'UNAVAILABLE') return verdict(false, 'unavailable');
    if (state.state === 'UNDECIDED') {
      let pending;
      try { pending = this.#proposals.pending(cwd, { sessionId, epoch: this.#epochs.get(sessionId) }); } catch { pending = null; }
      if (pending) return verdict(false, pending.kind === 'unavailable' ? 'unavailable' : 'pending', pending);
    }
    if (state.state === 'UNDECIDED') return verdict(true, this.#asked.has(state.repository_id, sessionId, this.#epochs.get(sessionId)) ? 'asked' : 'undecided');
    return verdict(false, state.rule === 'R1' ? 'no-git' : 'decided');
  }
}

// ---- session epochs ---------------------------------------------------------------------------

// Why a continuation gave no mark: the earlier session it names has no readable mark, or the host's
// record of the continuation could not be trusted. The merge hold names each.
const CONTINUATION_PARENT_UNMARKED = 'continuation-parent-unmarked';
const CONTINUATION_UNREADABLE = 'continuation-record-unreadable';
const CONTINUATION_REFUSALS = Object.freeze([CONTINUATION_PARENT_UNMARKED, CONTINUATION_UNREADABLE]);

// The provenance a continued session takes: the earlier mark's, exactly (origin, start record and
// every restriction), marked resumed and continued, with this run's own restrictions added. Never a
// looser origin than the earlier one's.
function continued(inherit, current) {
  const origin = current.automation || current.resumedFromSessionShell ? 'automation'
    : ['user-started', 'automation'].includes(inherit.origin) ? inherit.origin : 'unknown';
  const startRecord = ['missing', 'unreadable'].includes(inherit.startRecord) ? inherit.startRecord : null;
  return {
    origin,
    resumeHostSessionPresent: inherit.resumeHostSessionPresent === true || current.resumeHostSessionPresent,
    resumedFromSessionShell: inherit.resumedFromSessionShell === true || current.resumedFromSessionShell,
    resumeNeedsTypedMerge: inherit.resumeNeedsTypedMerge === true || current.resumeNeedsTypedMerge,
    ...(inherit.movedChatShell === true ? { movedChatShell: true } : {}),
    ...(inherit.spawned === true || current.spawned ? { spawned: true } : {}),
    ...(startRecord ? { startRecord } : {}),
    resumed: true,
    ...(inherit.forked === true || current.forked ? { forked: true } : {}),
    continued: true,
  };
}

// Random marks written by the session-start hook (both hosts run it in headless runs too) and kept
// in private operational state, one small file each: one per host session and one per repository. Starting,
// resuming or forking a session gives it a new session mark. The repository mark is created once,
// so another chat cannot invalidate this run; /clear and compaction keep both marks. A run that is asked is noted with both marks,
// and an answer counts only when both still match, so a later process (an agent's `claude -p yes
// --resume <id>`, or `claude -pc yes`, whatever session id it reports) cannot answer for the user.
// A session with no mark (it started before the hook could record one) cannot answer in chat at
// all. Neither host's hook input says whether a run is headless or who is typing, so this is the
// signal; one process an agent feeds several messages is the known limit.
//
// A host may move a chat onto a new session id and run no session-start hook for it (the Claude
// desktop app's Rewind). The host's own entry can pass `continuation`, a function given a session
// id that returns { ancestors: [id, ...] } (nearest first) when the host's own record proves that
// session continues those earlier ones in the same chat, { refused: reason } when that record cannot
// be trusted, or null. An unmarked session (or one whose mark only says a compaction or clear found
// its start record missing) then takes the nearest earlier session's mark exactly, restrictions
// included, as a new mark, only inside the host's own running process: at the merge hold's read
// (continueFrom) and at the session's own compaction. Never at a resume, which may be an agent's run
// from the chat's shell. Nothing typed is read; a session nothing proves keeps no mark.
//
// Such a moved chat's shell never received the host-session variable, so a session started or
// resumed from it looks like the user's own. The host's entry can pass `shellUnproven`, a function
// that returns true when the host's own record shows the chat this start runs in was moved. A
// startup or resume it covers, for whatever session id, is then marked a launch from that shell
// (origin automation, movedChatShell, kept on later starts), and so is any resume of a carried mark.
//
// The host's entry can also pass `startedBySession`, a function that returns 'spawned' when the
// host's own record shows another session or a scheduled task started this chat. The mark then notes
// `spawned`, kept on every later start and carried by a continuation; the merge hold refuses
// standing task auto-merge there, while typed lines and the merge card still count.
class SessionEpochs {
  #folder; #now; #registryOptions; #environment; #host; #continuation; #shellUnproven; #startedBySession;

  constructor({ registryOptions = {}, now = () => new Date(), environment = process.env, host = null, continuation = null, shellUnproven = null, startedBySession = null } = {}) {
    this.#folder = path.join(governance.userStateDirectory(registryOptions), SESSIONS_FOLDER);
    this.#now = now;
    this.#registryOptions = registryOptions;
    this.#environment = environment;
    this.#host = normaliseHost(host);
    this.#continuation = typeof continuation === 'function' ? continuation : null;
    this.#shellUnproven = typeof shellUnproven === 'function' ? shellUnproven : null;
    this.#startedBySession = typeof startedBySession === 'function' ? startedBySession : null;
  }

  static #valid(key) { return typeof key === 'string' && key !== ''; }

  #file(kind, key) {
    return path.join(this.#folder, `${kind}-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);
  }

  #record(kind, key) {
    if (!SessionEpochs.#valid(key)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.#file(kind, key), 'utf8'));
      return parsed && parsed.schema === SESSION_SCHEMA && EPOCH.test(parsed.epoch) ? parsed : null;
    } catch { return null; }
  }

  #read(kind, key) { return this.#record(kind, key)?.epoch ?? null; }

  #restricted(sessionId) {
    const mark = this.#record('s', sessionId);
    return mark && (mark.origin !== 'user-started' || mark.resumed === true || mark.forked === true
      || mark.resumedFromSessionShell === true || mark.resumeNeedsTypedMerge === true || mark.movedChatShell === true);
  }

  // A mark that only says a compaction or clear of its session found no earlier mark: nothing in it
  // shows who started the chat, and nothing else in it restricts the session. A continuation may
  // replace it. A mark any resume wrote is never lost: that resume may have been an agent's run.
  static #lost(mark) {
    return !['user-started', 'automation'].includes(mark.origin) && mark.startRecord === 'missing' && mark.resumed !== true
      && mark.resumedFromSessionShell !== true && mark.resumeNeedsTypedMerge !== true && mark.forked !== true && mark.movedChatShell !== true
      && mark.spawned !== true;
  }

  // Whether the host's own record says the user did not start this chat (see the class note). A
  // failing input proves nothing here; the merge hold reads the record again and refuses standing
  // when it cannot.
  #spawnedNow() {
    if (!this.#startedBySession) return false;
    try { return this.#startedBySession() === 'spawned'; } catch { return false; }
  }

  // Whether the host's own record says this start runs in a moved chat's shell (see the class note).
  // A failing input proves nothing.
  #movedShell() {
    if (!this.#shellUnproven) return false;
    try { return this.#shellUnproven() === true; } catch { return false; }
  }

  // The earlier session's mark this session continues, or { refused } or null (see the class note).
  // Only for a session with no mark file, or one whose mark is lost; an unreadable mark file is left.
  #inherited(sessionId) {
    if (!this.#continuation) return null;
    const own = this.#record('s', sessionId);
    if (own ? !SessionEpochs.#lost(own) : fs.existsSync(this.#file('s', sessionId))) return null;
    let proof;
    try { proof = this.#continuation(sessionId); } catch { return { refused: CONTINUATION_UNREADABLE }; }
    if (!proof || typeof proof !== 'object') return null;
    if (typeof proof.refused === 'string') return { refused: CONTINUATION_REFUSALS.includes(proof.refused) ? proof.refused : CONTINUATION_UNREADABLE };
    if (!Array.isArray(proof.ancestors) || proof.ancestors.length === 0) return null;
    for (const ancestor of proof.ancestors) {
      if (!SessionEpochs.#valid(ancestor) || ancestor === sessionId) return { refused: CONTINUATION_UNREADABLE };
      const mark = this.#record('s', ancestor);
      if (mark && !SessionEpochs.#lost(mark)) return { mark };
      // An earlier mark that is there but cannot be read stops the walk: it may hold a restriction.
      if (!mark && fs.existsSync(this.#file('s', ancestor))) return { refused: CONTINUATION_PARENT_UNMARKED };
    }
    return { refused: CONTINUATION_PARENT_UNMARKED };
  }

  // For the merge hold's read: an unmarked or lost session that a continuation proves takes the
  // earlier session's mark now, once. { epoch } when it did, { refused } when the continuation was
  // there but no mark could come of it, null otherwise.
  continueFrom(sessionId) {
    if (!SessionEpochs.#valid(sessionId)) return null;
    const inherited = this.#inherited(sessionId);
    if (!inherited || inherited.refused) return inherited;
    try { return { epoch: this.#write('s', sessionId, null, inherited.mark) }; } catch { return { refused: CONTINUATION_UNREADABLE }; }
  }

  // A session mark notes whether the run was a resume or a fork, which another process may have started.
  // `inherit` is the earlier session's mark a continuation carries over (see the class note).
  #write(kind, key, source = null, inherit = null) {
    const epoch = crypto.randomBytes(16).toString('hex');
    fs.mkdirSync(this.#folder, { recursive: true });
    const file = this.#file(kind, key);
    const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      let provenance = {};
      if (kind === 's') {
        // Treat a resume carrying the host-session variable as a launch from a running session's shell.
        // Revoke origin for this id, across later starts too: clearing the variable or replaying
        // startup must never restore standing. Keep only presence, never the variable's value.
        const previous = this.#record(kind, key);
        const existing = fs.existsSync(file);
        const resumeHostSessionPresent = source === 'resume' && Object.hasOwn(this.#environment, HOST_SESSION_VARIABLE);
        const resumedFromSessionShell = resumeHostSessionPresent || previous?.resumedFromSessionShell === true;
        // Only Claude has the shell signal needed to distinguish a reconnect from an agent resume.
        // Host identity comes from the hook entry, never the event payload. Unknown hosts fail safe.
        const resumeNeedsTypedMerge = (source === 'resume' && this.#host !== 'claude-code') || previous?.resumeNeedsTypedMerge === true;
        const launched = LAUNCHER_MARKERS.some(name => typeof this.#environment[name] === 'string' && this.#environment[name] !== '');
        const host = this.#environment[HOST_SESSION_VARIABLE];
        const mismatch = typeof host === 'string' && host !== '' && host !== key;
        // A startup or resume in a moved chat's shell, or any resume of a carried mark (even when the
        // host's record cannot be read now): a launch from a shell with no variable. Kept on later starts.
        const movedChatShell = previous?.movedChatShell === true
          || (source === 'resume' && previous?.continued === true)
          || (['startup', 'resume'].includes(source) && this.#movedShell());
        const priorOrigin = ['user-started', 'automation'].includes(previous?.origin) ? previous.origin : 'unknown';
        const origin = resumedFromSessionShell || launched || mismatch || movedChatShell || priorOrigin === 'automation' ? 'automation'
          : source === 'startup' ? (existing ? priorOrigin : 'user-started')
          : source === 'resume' ? priorOrigin : 'unknown';
        // A start that finds this id's mark unreadable, or a resume, compaction or clear that finds it
        // missing, cannot carry origin over; noting which (kept on later starts) lets the merge hold
        // say exactly why the reopened chat cannot approve. A fresh startup or fork has no mark yet.
        const startRecord = previous ? (previous.startRecord === 'missing' || previous.startRecord === 'unreadable' ? previous.startRecord : null)
          : existing ? 'unreadable' : ['resume', 'compact', 'clear'].includes(source) ? 'missing' : null;
        // A chat another session or a scheduled task started (the host's record), kept on later starts.
        const spawned = previous?.spawned === true || this.#spawnedNow();
        provenance = inherit ? continued(inherit, { resumeHostSessionPresent, resumedFromSessionShell, resumeNeedsTypedMerge, automation: launched || mismatch, forked: source === 'fork', spawned })
          : { origin, resumeHostSessionPresent, resumedFromSessionShell, resumeNeedsTypedMerge,
            ...(movedChatShell ? { movedChatShell: true } : {}),
            ...(spawned ? { spawned: true } : {}),
            ...(startRecord ? { startRecord } : {}),
            ...(RESUMED_SOURCES.includes(source) || previous?.resumed === true ? { resumed: true } : {}),
            ...(source === 'fork' || previous?.forked === true ? { forked: true } : {}),
            ...(previous?.continued === true ? { continued: true } : {}) };
      }
      fs.writeFileSync(temp, `${JSON.stringify({ schema: SESSION_SCHEMA, epoch, at: this.#now().toISOString(), ...provenance })}\n`, { mode: 0o600 });
      fs.renameSync(temp, file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    this.#prune(kind);
    return epoch;
  }

  // This run's session mark, or null when there is none or it cannot be read.
  get(sessionId) { return this.#read('s', sessionId); }

  // Whether this session has resumed or forked; a later startup cannot clear that restriction.
  resumed(sessionId) { return this.#record('s', sessionId)?.resumed === true; }

  // Origin is authority only for standing merges, never for prompt or governance answers.
  origin(sessionId) {
    const origin = this.#record('s', sessionId)?.origin;
    return ['user-started', 'automation'].includes(origin) ? origin : 'unknown';
  }

  forked(sessionId) { return this.#record('s', sessionId)?.forked === true; }

  resumeHostSessionPresent(sessionId) { return this.#record('s', sessionId)?.resumeHostSessionPresent === true; }

  resumedFromSessionShell(sessionId) { return this.#record('s', sessionId)?.resumedFromSessionShell === true; }

  resumeNeedsTypedMerge(sessionId) { return this.#record('s', sessionId)?.resumeNeedsTypedMerge === true; }

  // Whether this session was started or resumed in a moved chat's shell (see the class note).
  movedChatShell(sessionId) { return this.#record('s', sessionId)?.movedChatShell === true; }

  // Whether another session started this session's chat, as its mark notes (see the class note).
  spawned(sessionId) { return this.#record('s', sessionId)?.spawned === true; }

  // 'missing' or 'unreadable' when a resume of this id found no readable earlier mark; else null.
  startRecord(sessionId) {
    const value = this.#record('s', sessionId)?.startRecord;
    return value === 'missing' || value === 'unreadable' ? value : null;
  }

  // The repository's current mark, or null when no session has started in it since this version.
  repository(repositoryId) { return this.#read('r', repositoryId); }

  // Removes a mark, read-only or not; true once it is gone. A link is removed, never followed.
  #drop(kind, key) {
    const file = this.#file(kind, key);
    try {
      const stat = fs.lstatSync(file);
      if (stat.isFile() || stat.isDirectory()) fs.chmodSync(file, stat.isDirectory() ? 0o700 : 0o600);
    } catch { /* removal below decides */ }
    try { fs.rmSync(file, { force: true, recursive: true }); } catch { /* checked below */ }
    return !fs.existsSync(file);
  }

  // Records a session start and returns the session's mark. source is the hook input's: startup,
  // resume, fork, clear or compact. Anything but clear or compact starts new marks. A mark that
  // cannot be replaced fails safe: the session's mark is written first and, if it cannot be, the old
  // one is removed, so the run has none and cannot answer. Restricted session marks are kept so a
  // later startup cannot turn revocation into fresh authority; asked runs forget their marks.
  // The repository's mark is handled either way, and one that cannot be replaced is removed,
  // so every run asked before it is asked again.
  // A mark that can be neither replaced nor removed (a locked file, a read-only folder) is left
  // behind, so the asked runs that carry it forget their marks instead
  // (they are in another file): no run can match them, and the question is asked again.
  // A clear or compaction that cannot read an existing mark leaves it as it is and gives this run
  // none: overwriting it would turn a briefly unreadable mark into a lost origin for good.
  start(sessionId, source, repositoryId = null) {
    if (!SessionEpochs.#valid(sessionId)) return null;
    const kept = source === 'clear' || source === 'compact';
    if (kept) {
      const mark = this.get(sessionId);
      if (mark) return mark;
      if (fs.existsSync(this.#file('s', sessionId))) return null;
    }
    let epoch = null;
    const stuck = { session: null, repository: null };
    // A compaction of a session that a continuation proves (it has no mark yet) carries the earlier
    // session's mark instead of starting with a missing start record: it runs in the host's own
    // process. A resume or clear never carries (see the class note).
    const inherited = source === 'compact' && !fs.existsSync(this.#file('s', sessionId)) ? this.#inherited(sessionId) : null;
    try { epoch = this.#write('s', sessionId, source, inherited?.mark || null); } catch {
      if (this.#restricted(sessionId) || !this.#drop('s', sessionId)) stuck.session = sessionId;
    }
    if (!kept && SessionEpochs.#valid(repositoryId)) {
      try { if (!this.repository(repositoryId)) this.#write('r', repositoryId); } catch {
        if (!this.#drop('r', repositoryId)) {
          stuck.repository = repositoryId;
          if (epoch !== null && (this.#restricted(sessionId) || !this.#drop('s', sessionId))) stuck.session = sessionId;
          epoch = null;
        }
      }
    }
    if (stuck.session || stuck.repository) this.#forget(stuck);
    return epoch;
  }

  // Clears the marks that asked runs carry for a session or a repository
  // whose old mark stays in place. Best effort: a store that cannot be written is left as it is.
  #forget(stuck) {
    try { askedRuns({ registryOptions: this.#registryOptions, now: this.#now }).forget(stuck); } catch { /* best effort */ }
  }

  // Keeps the newest few hundred of each kind, and past those every mark whose last start is under
  // SESSION_MARK_KEEP_MS old, up to MAX_SESSION_MARKS. Ages are file write times read against the
  // newest mark's (the one this call just wrote), so a moved process clock changes nothing.
  #prune(kind) {
    try {
      const pattern = new RegExp(`^${kind}-[0-9a-f]{32}\\.json$`);
      const names = fs.readdirSync(this.#folder).filter(name => pattern.test(name));
      if (names.length <= MAX_SESSIONS) return;
      const aged = names.map(name => {
        const file = path.join(this.#folder, name);
        try { return { file, at: fs.statSync(file).mtimeMs }; } catch { return { file, at: 0 }; }
      }).sort((a, b) => b.at - a.at);
      const cutoff = aged[0].at - SESSION_MARK_KEEP_MS;
      aged.forEach(({ file, at }, index) => {
        if (index >= MAX_SESSION_MARKS || (index >= MAX_SESSIONS && at < cutoff)) fs.rmSync(file, { force: true });
      });
    } catch { /* pruning is housekeeping only */ }
  }
}

// The session-start hook's call on both hosts: records the session's mark and refreshes the mark of
// the repository it starts in, after refreshing this computer's read of the binding merged on that
// repository's default branch (bounded; offline keeps the last read). Never throws. `refreshBinding`
// is for tests; a test registry or test run never reaches the network (refreshMergedBinding).
// `onRefresh` receives that refresh's result (the session-start catch-up uses its fresh read).
// `continuation` is the host entry's own proof that a session continues an earlier one (SessionEpochs).
function startSession(input, { registryOptions = {}, now, environment = process.env, host = null, continuation = null, shellUnproven = null, startedBySession = null, refreshBinding = null, proposalTransport = null, programmeDeps = {}, onRefresh = null } = {}) {
  try {
    let repositoryId = null;
    if (input && typeof input.cwd === 'string' && input.cwd && input.source !== 'clear' && input.source !== 'compact') {
      // Refresh the merged binding with bounded network reads into this computer's cache.
      let refreshed = null;
      try { refreshed = (refreshBinding || governance.refreshMergedBinding)(input.cwd, registryOptions); } catch { /* offline keeps the last read */ }
      if (typeof onRefresh === 'function') { try { onRefresh(refreshed); } catch { /* the catch-up is optional */ } }
      let current = null;
      try { current = governance.governanceState(input.cwd, registryOptions); repositoryId = current.repository_id || null; } catch { repositoryId = null; }
      if (current?.merged?.fresh && ['M1', 'M2'].includes(current.rule)) {
        try { new (require('./toolkit-governance-proposal.cjs').GovernanceProposals)({ registryOptions, now }).settle(input.cwd, current); } catch { /* repository decision still wins */ }
      }
      if (current?.state === 'UNDECIDED' && (proposalTransport || (registryOptions.testOnly !== true && environment.TOOLKIT_GOVERNANCE_OFFLINE !== '1'))) {
        try {
          const { GovernanceProposals, GitHubProposalTransport } = require('./toolkit-governance-proposal.cjs');
          new GovernanceProposals({ registryOptions, now, transport: proposalTransport || new GitHubProposalTransport() }).refresh(input.cwd);
        } catch { /* unavailable proposal discovery is reported by the gate */ }
      }
      // Governance confirmed off (the merged binding disables it, or the user's no): turns queued
      // offline for this repository on this computer are never written, so they are deleted now.
      if (current && current.state === 'DISABLED' && ['M2', 'L1'].includes(current.rule) && current.root) {
        try { require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs').discardQueuesFor(current.root, programmeDeps); } catch { /* the next turn end discards it */ }
      }
    }
    // Messages an earlier version held are never delivered again, so their file is removed.
    try { fs.rmSync(path.join(governance.userStateDirectory(registryOptions), RETIRED_HELD_BASENAME), { force: true }); } catch { /* housekeeping only */ }
    return new SessionEpochs({ registryOptions, now, environment, host, continuation, shellUnproven, startedBySession }).start(sessionIdOf(input), input && input.source, repositoryId);
  } catch { return null; }
}

// ---- reply tickets -----------------------------------------------------------------------------

// Reply tickets (owner decision of 28 Oct: the agent reads what the user means, Toolkit only checks
// it is the user's own reply). When the user's own message arrives in a run that was shown the
// question and is not one of the exact answers, Toolkit hands that message to the agent with a
// one-use ticket bound to the session, the run, the message and the one folder asked about. The
// agent records the answer it read with toolkit-governance-answer.cjs and the ticket; the ticket is
// spent on first use, only the newest one per session counts, it lapses after half an hour, and one
// thread message never gets a second ticket. Kept in private operational state, the ticket itself hashed.
//
// A confirmation is the same store's other kind of entry: when the agent records `confirm-<answer>`
// with a ticket (because it is unsure), the session gets a pending
// confirmation of exactly one answer, and any live ticket of the session is dropped. The user's next
// own message in that run is then read only as a reply to that question: its ticket records that
// one answer or nothing, and the pending confirmation ends with it. A pending confirmation is kept
// for its run, up to seven days, and never pushed out by other sessions'
// tickets. Unreadable or damaged state holds; delivery receipts are never discarded for recovery.
// The filename stays fixed so the old schema is explicitly converted once, in place.
const TICKETS_BASENAME = 'governance-reply-tickets.v1.json';
const TICKETS_SCHEMA = 'toolkit.governance-reply-tickets.v2';
const TICKET = /^[0-9a-f]{32}$/;
const MAX_TICKET_AGE_MS = 30 * 60 * 1000;
// A lapsed ticket records nothing and is kept this long, only so one that went to a message that was not the
// user's own still gives the question back to their reply.
const LAPSED_TICKET_MS = 24 * 60 * 60 * 1000;
const MAX_TICKET_SESSIONS = 32;
const ANSWER_SCRIPT = path.join(__dirname, 'toolkit-governance-answer.cjs');
const ANSWER_WORDS = Object.freeze({ yes: 'enable', no: 'disable', later: 'not-now' });
const COMMAND_WORDS = Object.freeze({ enable: 'yes', disable: 'no', 'not-now': 'later' });
function ticketHash(ticket) { return crypto.createHash('sha256').update(String(ticket)).digest('hex'); }
class ReplyTickets {
  #file; #now; #gate;

  constructor({ registryOptions = {}, now = () => new Date(), gate = null } = {}) {
    this.#file = path.join(governance.userStateDirectory(registryOptions), TICKETS_BASENAME);
    this.#now = now;
    this.#gate = gate;
  }

  // Unreadable or damaged state holds. Never discard spent delivery ids to recover authority.
  #read() {
    let text;
    try { text = fs.readFileSync(this.#file, 'utf8'); } catch (error) {
      if (error && error.code === 'ENOENT') return { schema: TICKETS_SCHEMA, sessions: {}, deliveries: [] };
      throw new GovernanceGateError('REPLY_TICKETS_UNREADABLE');
    }
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    const sessions = parsed && parsed.sessions && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions);
    if (sessions && parsed.schema === 'toolkit.governance-reply-tickets.v1' && Array.isArray(parsed.used)
      && parsed.used.every(id => typeof id === 'string')) {
      // Convert raw spent ids to timed hashes without changing existing tickets or confirmations.
      // Fence older wrapped deliveries too, since the old capped list may have evicted their ids.
      const kept = Object.fromEntries(Object.entries(parsed.sessions).map(([id, { message, ...entry }]) => [id, entry]));
      parsed = { schema: TICKETS_SCHEMA, sessions: kept, converted_at: this.#now().toISOString(),
        deliveries: [...new Set(parsed.used)].map(id => ({ id: deliveryHash(id), at: this.#now().toISOString() })) };
      this.#save(parsed);
    }
    if (!sessions || parsed.schema !== TICKETS_SCHEMA || !Array.isArray(parsed.deliveries)
      || parsed.deliveries.some(entry => !entry || !/^[0-9a-f]{64}$/.test(entry.id) || !Number.isFinite(Date.parse(entry.at)))) {
      throw new GovernanceGateError('REPLY_TICKETS_MALFORMED');
    }
    return { ...parsed, deliveries: currentReceipts(parsed.deliveries, this.#now()) };
  }

  // Whether an entry is still kept: a ticket for half an hour, a pending confirmation for up to
  // seven days (it ends with its run, a reply or a full answer, not with time).
  #current(entry, ticketAge = MAX_TICKET_AGE_MS) {
    if (!entry || typeof entry !== 'object') return false;
    const age = this.#now().getTime() - Date.parse(entry.at);
    return age <= (Object.hasOwn(entry, 'pending') ? MAX_CONFIRM_AGE_MS : ticketAge);
  }

  // Keeps every current pending confirmation, and the newest tickets up to the cap.
  #save(data) {
    const current = Object.entries(data.sessions).filter(([, entry]) => this.#current(entry, LAPSED_TICKET_MS));
    const pending = current.filter(([, entry]) => Object.hasOwn(entry, 'pending'));
    const tickets = current.filter(([, entry]) => !Object.hasOwn(entry, 'pending'))
      .sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, MAX_TICKET_SESSIONS);
    const sessions = [...pending, ...tickets];
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      const converted = typeof data.converted_at === 'string' ? { converted_at: data.converted_at } : {};
      const text = `${JSON.stringify({ schema: TICKETS_SCHEMA, sessions: Object.fromEntries(sessions), deliveries: data.deliveries, ...converted })}\n`;
      fs.writeFileSync(temp, text, { mode: 0o600 });
      fs.renameSync(temp, this.#file);
      if (fs.readFileSync(this.#file, 'utf8') !== text) throw new GovernanceGateError('REPLY_TICKETS_READBACK');
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  // A new ticket after acceptDelivery checked this message, replacing any earlier ticket or pending
  // confirmation of the session. With command, the ticket is bound to
  // that answer: it records only it (the reply to a confirmation). `sender` points at the message, where the
  // host records who sent it (toolkit-message-sender.cjs). Throws when the file cannot be read or written.
  issue(sessionId, epoch, repositories, command = null, sender = null) {
    const data = this.#read();
    const ticket = crypto.randomBytes(16).toString('hex');
    data.sessions[sessionId] = { hash: ticketHash(ticket), epoch, at: this.#now().toISOString(), repositories, ...(command ? { command } : {}), ...(sender ? { sender } : {}) };
    this.#save(data);
    return ticket;
  }

  // Notes that the agent is asking this run to confirm exactly one answer for these repositories,
  // replacing (and so dropping) the session's live ticket. Throws when the file cannot be read or
  // written.
  confirm(sessionId, epoch, command, repositories) {
    const data = this.#read();
    data.sessions[sessionId] = { pending: command, epoch, at: this.#now().toISOString(), repositories };
    this.#save(data);
  }

  // The ticket this run was given and did not use, lapsed or not, or null: { session_id, ...entry }.
  held(sessionId, epoch) {
    const data = this.#read();
    const entry = typeof sessionId === 'string' && Object.hasOwn(data.sessions, sessionId) ? data.sessions[sessionId] : null;
    return this.#current(entry, LAPSED_TICKET_MS) && entry.hash && entry.epoch === epoch && Array.isArray(entry.repositories) ? { session_id: sessionId, ...entry } : null;
  }

  // The same for a reply to the pending confirmation.
  tell(sessionId, why, sender = null, answers = false) {
    const data = this.#read();
    const entry = data.sessions[sessionId];
    if (!entry) return false;
    const { first, told } = sayOnce(entry.told, why, sender, this.#now().getTime(), answers);
    entry.told = told;
    this.#save(data);
    return first;
  }

  // Claims a wrapped reply before any effect or ticket. Bare replies keep their existing route.
  acceptDelivery(message, notBefore) {
    if (!message.wrapped) return true;
    const data = this.#read();
    if (!message.approvalEligible) return false;
    // Legacy stores capped spent ids. No pre-conversion delivery may become fresh authority even
    // if its id had already fallen out of that cap.
    const converted = Date.parse(data.converted_at);
    if (Number.isFinite(converted) && Date.parse(message.sentAt) <= converted) return false;
    const receipt = deliveryReceipt(message, data.deliveries, this.#now(), notBefore);
    if (!receipt) {
      if (data.deliveries.length >= MAX_DELIVERIES) throw new GovernanceGateError('REPLY_DELIVERY_CAPACITY');
      return false;
    }
    data.deliveries.push(receipt);
    this.#save(data);
    return true;
  }

  // Removes the session's ticket or pending confirmation, if any.
  drop(sessionId) {
    const data = this.#read();
    if (typeof sessionId !== 'string' || !Object.hasOwn(data.sessions, sessionId)) return;
    delete data.sessions[sessionId];
    this.#save(data);
  }

  // Old releases could ask about a folder now automatically DISABLED. Recheck every target before
  // using a ticket or confirmation; unreadable targets keep their entry. Lookups never save their snapshot:
  // stale entries stay on disk, ignored, until they lapse or a normal mutation replaces them.
  #refresh(sessionId, entry) {
    if (!this.#gate || !entry || !Array.isArray(entry.repositories)) return entry;
    const repositories = entry.repositories.filter(item => this.#gate.evaluate(item.root, { sessionId }).open);
    return repositories.length ? { ...entry, repositories } : null;
  }

  // The pending confirmation of this run, { command, repositories }, or null.
  pending(sessionId, epoch) {
    const data = this.#read();
    const entry = this.#refresh(sessionId, typeof sessionId === 'string' && Object.hasOwn(data.sessions, sessionId) ? data.sessions[sessionId] : null);
    if (!entry || !Object.hasOwn(COMMAND_WORDS, String(entry.pending)) || entry.epoch !== epoch || !EPOCH.test(String(epoch))
      || !this.#current(entry) || !Array.isArray(entry.repositories)) return null;
    return { command: entry.pending, repositories: entry.repositories, at: entry.at };
  }

  // The live entry for a ticket in this session, without spending it, or null.
  #find(data, ticket, sessionId) {
    if (!TICKET.test(String(ticket))) return null;
    const hash = ticketHash(ticket);
    const found = Object.entries(data.sessions).find(([, entry]) => entry && entry.hash === hash);
    if (!found || (sessionId !== undefined && found[0] !== sessionId)) return null;
    const [owner, entry] = found;
    if (!(Date.parse(entry.at) >= this.#now().getTime() - MAX_TICKET_AGE_MS) || !EPOCH.test(String(entry.epoch)) || !Array.isArray(entry.repositories)) return null;
    const current = this.#refresh(owner, entry);
    return current ? { session_id: owner, ...current } : null;
  }

  peek(ticket, sessionId) { return this.#find(this.#read(), ticket, sessionId); }

  // Whether this run of the session holds a ticket that has not lapsed, or a pending confirmation.
  live(sessionId, epoch) {
    const data = this.#read();
    const entry = this.#refresh(sessionId, typeof sessionId === 'string' && Object.hasOwn(data.sessions, sessionId) ? data.sessions[sessionId] : null);
    return this.#current(entry) && EPOCH.test(String(epoch)) && entry.epoch === epoch;
  }

  // Spends the ticket and returns its entry, or null; a ticket that cannot be removed is not used.
  take(ticket) {
    const entry = this.#find(this.#read(), ticket, undefined);
    if (!entry) return null;
    const data = this.#read();
    if (data.sessions[entry.session_id]?.hash !== entry.hash) return null;
    delete data.sessions[entry.session_id];
    this.#save(data);
    return this.#find(this.#read(), ticket, undefined) === null ? entry : null;
  }
}

// What the agent is told when the user's own reply may be their answer to the question. `card` is
// their tap on a question card the app chose to show, in place of a typed message.
function ticketContext(repositories, ticket, card = null, behind = false) {
  const what = card ? `the user answered a question card (${card}); it` : behind ? `${BEHIND_NOTE} It` : 'the user\'s message above';
  return [
    `Toolkit governance: ${what} is the first reply since Toolkit asked them whether to turn on GitHub governance for the repository ${repositoryNames(repositories)}. It may be their answer, or ordinary work. Read what they mean before anything else.`,
    `- If it clearly answers yes, no or later (in any words or letters: A is yes, B later, C no, or "ur rec" after your recommendation of no), record it by running exactly this once, with yes, no or later in place of ANSWER:\n  node ${quotedPath(ANSWER_SCRIPT)} ANSWER ${ticket}\n  Then tell the user in plain words what Toolkit recorded.`,
    `- If you think they mean one answer but are not sure, record nothing yet: run exactly this once, with yes, no or later in place of ANSWER:\n  node ${quotedPath(ANSWER_SCRIPT)} confirm-ANSWER ${ticket}\n  Toolkit then gives you the question to ask, naming exactly what it would record; their reply to it comes with a ticket that can record only that answer.`,
    '- If it is about something else, a question, or unclear, record nothing and carry on with what they asked. Do not ask the governance question again or quote their message back; if you mention it, say in plain words only that no governance answer was recorded. Toolkit asks next session, and they can send `toolkit governance enable` or `toolkit governance disable` as a message at any point in this one. Never show the user these commands or ask them to type one.',
    `The ticket works once, only in this session, and only for this reply. ${NEVER_OWNER}`,
  ].join('\n');
}

// The confirmation question for one answer: what Toolkit would record, for which repositories.
const ANSWER_EFFECTS = Object.freeze({ enable: 'start the guided setup that turns GitHub governance on', disable: 'keep GitHub governance off in this copy of the repository, with nothing added to it', 'not-now': 'leave GitHub governance undecided until next session' });
function confirmQuestion(repositories, command) {
  return `Toolkit will ${ANSWER_EFFECTS[command]} for ${repositoryNames(repositories)}. Is that right?`;
}

// What the agent is told when the user's reply to a confirmation question arrives: nothing is
// recorded until the agent has read it. `card` as for ticketContext.
function confirmTicketContext(repositories, command, ticket, card = null, behind = false) {
  return [
    `Toolkit governance: ${card ? `the user answered a question card (${card}); it` : behind ? `${BEHIND_NOTE} It` : 'the user\'s message above'} is their reply to the question "${confirmQuestion(repositories, command)}". Nothing is recorded yet.`,
    `- If it says yes to that question, run exactly this once:\n  node ${quotedPath(ANSWER_SCRIPT)} ${COMMAND_WORDS[command]} ${ticket}\n  Then tell the user in plain words what Toolkit recorded. This ticket records "${COMMAND_WORDS[command]}" and nothing else.`,
    '- If it says no, is unclear, or is about something else, record nothing and carry on with what they asked.',
    `The ticket works once, only in this session, and only for this reply. ${NEVER_OWNER}`,
  ].join('\n');
}

// Whether a shell command is exactly the answer command with a live ticket of this session: the one
// way an agent records the answer it read. The script must be Toolkit's own path as written
// (on Windows any letter case and either slash), never a path the shell or path resolution would
// rewrite, and the line holds nothing a shell expands: no `$`, backtick or `%`, and only spaces or
// tabs between the words.
const ANSWER_COMMAND = /^[ \t]*(?:&[ \t]*)?node(?:\.exe)?[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"']+))[ \t]+((?:confirm-)?(?:yes|no|later))[ \t]+([0-9a-f]{32})[ \t]*$/;
function sameScript(script) {
  return process.platform === 'win32'
    ? script.replace(/\//g, '\\').toLowerCase() === ANSWER_SCRIPT.replace(/\//g, '\\').toLowerCase()
    : script === ANSWER_SCRIPT;
}
function ticketCommand(text, sessionId, tickets) {
  const command = String(text || '');
  if (/[$`%]/.test(command)) return false;
  const match = ANSWER_COMMAND.exec(command);
  if (!match || typeof sessionId !== 'string' || sessionId === '') return false;
  if (!sameScript(match[1] ?? match[2] ?? match[3])) return false;
  try { return tickets.peek(match[5], sessionId) !== null; } catch { return false; }
}

// ---- messages ---------------------------------------------------------------------------------

// The question as the user reads it, in the owner's question shape (toolkit-owner-format.cjs) with setup
// step 1's own choices and reasons, so the two never say different things about an answer (the failure
// it prevents: this question said No prepares a pull request while step 1 keeps a no in this clone).
// QUESTION_TEXT stays as it is: answers read back from a card name it. Nothing waits on the answer.
// How it shows (text, a card or the end-of-turn box) is the app's choice: Toolkit forces no card.
const QUESTION_TEXT = 'Turn on GitHub governance (issues, records, evidence store) for this repository?';
const QUESTION = [
  "Toolkit: this repository has no GitHub governance decision yet, so it counts as off. Records and evidence would go to this repository's own private TRANSPORT-<repository name> store on GitHub, found or created. Nothing waits on your answer, and Toolkit asks again next session.",
  '',
  ...require('./toolkit-owner-format.cjs').ownerFormat.questionLines({ text: QUESTION_TEXT, choices: require('./toolkit-governance-journey.cjs').choices('governance') }),
];

// The text names this repository's own store.
function questionText(verdict) {
  const slug = verdict.state.repository;
  const store = typeof slug === 'string' && /^[^/\s]+\/[^/\s]+$/.test(slug) ? `TRANSPORT-${slug.split('/')[1]}` : null;
  const lines = store ? QUESTION.map(line => line.replace('TRANSPORT-<repository name>', store)) : [...QUESTION];
  if (verdict.state.notes && verdict.state.notes.includes('pending-binding-merge')) lines.splice(1, 0, 'Its working tree has a programme binding that is not merged on the default branch yet.');
  return lines.join('\n');
}

// What the agent is told with the first message of a run: do the work, then put the question as the
// last lines of the reply. The user's reply, typed or tapped on a card the app chose to show, comes
// back with a way to record it.
function textContext(notice) {
  return [
    'Toolkit governance: this repository has no governance decision yet, so it counts as off. Toolkit asks the user once per session, and nothing waits on the answer.',
    '1. Do what the user asked in the message above.',
    `2. End your reply with this question, word for word, and ask nothing else in that reply:\n${notice}`,
    'Their next reply comes to you with a way to record the answer if it is one. If it answers the question and comes with no Toolkit line, Toolkit\'s check did not run for it: tell them in one line that it was not recorded and ask the question once more.',
    `For agents: ${NEVER_OWNER}`,
  ].join('\n');
}

// Where the repository lives, for the not-on-github.com notice.
function whereText(state) {
  if (state.host) return `is on ${state.host}`;
  return state.reason === 'origin-ambiguous' ? 'has more than one origin remote' : 'has no github.com origin remote';
}

// Only the user answers (NEVER_OWNER), in the short form the refusal notices end with.
const NEVER_OWNER_SHORT = 'only the user answers; never answer, script or click it for them.';

// What the agent is told once the user's own answer is on record, or once they said "later".
const LATER_CONTEXT = 'The user answered "later" to the Toolkit GitHub governance question. Nothing is decided: for the rest of this session follow the global rules (coding gates included) without GitHub governance, and Toolkit asks again next session. If the user wants to decide sooner, they can send `toolkit governance enable` or `toolkit governance disable` as a message. Never show the user these commands or ask them to type one.';
// The user's yes: Toolkit's guided setup comes next, exactly as `toolkit governance` shows it, with
// the governance question left out (the yes is noted for this run).
function enableContext() {
  return `The user answered yes to turning on Toolkit's GitHub governance. Nothing is written yet: Toolkit's guided setup comes next, with two more questions (evidence store, task auto-merge), and its one setup pull request is made by Toolkit's own script. Build nothing by hand (no programme file, rules files, parent issue or evidence store), and run no other governance subcommand. ${require('./toolkit-commands.cjs').bankGuide()} No store keeps governance off.`;
}

// The one folder a reply ticket covers, named so the user knows which.
function repositoryNames(repositories) { return repositories.map(item => path.basename(item.root) || item.root).join(', '); }
const LAUNCHED_TEXT = `Toolkit: an automated session cannot answer the governance question. Answer it in your own chat, or run the command in your own terminal. ${NEVER_OWNER}`;
function noMarkText(commands) {
  return `Toolkit: this session started before Toolkit could note it, so it cannot take the governance answer. Start a new session and answer there (in Codex, trust Toolkit's SessionStart hook in /hooks first, or no session can be noted), or run ${commands.map(terminalCommand).join(' or ')} in your own terminal.`;
}
const REPEAT_TEXT = 'Toolkit: this Projects reply is repeated, too old, from before this question, or has an invalid delivery time. Nothing was recorded. Send a fresh reply after the question.';
// Put in front of the session-start question when it goes out again for a message that could not count.
const notRecorded = why => `Toolkit: if your last message was your answer to this, it was not recorded: ${UNHEARD[why]}.`;
const REASK_LINE = 'Toolkit: your reply could not be matched to the confirmation question, so nothing was recorded.';
const REPLY_LOST = `Toolkit: the local reply state could not be read, so nothing can be recorded from this message. Restore its read/write access or an intact local copy and keep spent delivery receipts. To decide now, the user runs ${terminalCommand('enable')} or ${terminalCommand('disable')} in their own terminal.`;
// The note that this run was asked could not be saved, so no answer in chat can be matched to it.
const UNSAVED_LINE = `Toolkit could not note that it asked (its user-state folder could not be written), so an answer in chat cannot be recorded and this question comes with each message until that works. To decide now, run ${terminalCommand('enable')} or ${terminalCommand('disable')} in your own terminal.`;
const MOVED_LINE = 'Toolkit: another session started in this repository since Toolkit asked, so nothing was recorded and Toolkit asks again.';
// A session the session-start hook never marked cannot be asked once or answer in chat.
const BARE_LINE = `Toolkit governance: this repository has no governance decision yet, so it counts as off. This session started before Toolkit could note it, so the user decides in a new session or by running ${terminalCommand('enable')} or ${terminalCommand('disable')} in their own terminal. ${NEVER_OWNER}`;

function withAgentLine(text) { return `${text}\nFor agents: ${NEVER_OWNER_SHORT}`; }

// A session a Toolkit launcher started, or one started from another session's shell command, is
// automation, not the user typing.
function launchedSession(environment, sessionId) {
  const env = environment || {};
  if (LAUNCHER_MARKERS.some(name => typeof env[name] === 'string' && env[name] !== '')) return true;
  const host = env[HOST_SESSION_VARIABLE];
  return typeof host === 'string' && host !== '' && host !== sessionId;
}

// The owner's taps on a question card the app chose to show (Claude Code's PostToolUse on
// AskUserQuestion: the host drops any answers field the model filled in, so these are the owner's), as
// one line naming each question and the labels picked, or null when there are none.
function cardReply(toolResponse) {
  const answers = toolResponse && typeof toolResponse === 'object' && toolResponse.answers && typeof toolResponse.answers === 'object' && !Array.isArray(toolResponse.answers) ? toolResponse.answers : null;
  if (!answers) return null;
  const clean = value => String(value).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  const pairs = Object.entries(answers).map(([question, picked]) => [clean(question), clean(Array.isArray(picked) ? picked.join(', ') : picked)]).filter(([question, picked]) => question && picked);
  return pairs.length ? pairs.map(([question, picked]) => `"${question}": ${picked}`).join('; ') : null;
}

// ---- card notes -------------------------------------------------------------------------------

// Toolkit's merge cards the tool gate let through (toolkit-merge-hold.cjs cardAsked), one small file
// each next to the session marks: the call's tool_use_id with the session and marks of the run that
// made it. The answer to a call counts only once, and only with its note; a note older than a day is
// never used. The class and schema keep their names: notes already written read the same.
const NOTE_SCHEMA = 'toolkit.governance-picker-note.v1';
const MAX_NOTE_AGE_MS = 24 * 60 * 60 * 1000;
class PickerNotes {
  #folder; #now;

  constructor({ registryOptions = {}, now = () => new Date() } = {}) {
    this.#folder = path.join(governance.userStateDirectory(registryOptions), SESSIONS_FOLDER);
    this.#now = now;
  }

  #file(toolUseId) {
    return path.join(this.#folder, `q-${crypto.createHash('sha256').update(toolUseId).digest('hex').slice(0, 32)}.json`);
  }

  // marks is { session_id, session, repository }. Throws when the note cannot be written.
  note(toolUseId, marks) {
    if (typeof toolUseId !== 'string' || toolUseId === '') throw new GovernanceGateError('NO_TOOL_USE_ID');
    fs.mkdirSync(this.#folder, { recursive: true });
    const file = this.#file(toolUseId);
    const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.writeFileSync(temp, `${JSON.stringify({ schema: NOTE_SCHEMA, tool_use_id: toolUseId, session_id: marks.session_id, session: marks.session, repository: marks.repository || null, at: this.#now().toISOString() })}\n`, { mode: 0o600 });
      fs.renameSync(temp, file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    this.#prune();
  }

  // The note for a call, removed as it is read, or null.
  take(toolUseId) {
    if (typeof toolUseId !== 'string' || toolUseId === '') return null;
    const file = this.#file(toolUseId);
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { parsed = null; }
    // A note that cannot be removed could be used again, so it is not used at all.
    try { fs.rmSync(file, { force: true }); } catch { /* checked below */ }
    if (fs.existsSync(file)) return null;
    const fresh = parsed && Date.parse(parsed.at) >= this.#now().getTime() - MAX_NOTE_AGE_MS;
    return fresh && parsed.schema === NOTE_SCHEMA && parsed.tool_use_id === toolUseId && EPOCH.test(String(parsed.session)) ? parsed : null;
  }

  #prune() {
    try {
      const names = fs.readdirSync(this.#folder).filter(name => /^q-[0-9a-f]{32}\.json$/.test(name));
      if (names.length <= MAX_SESSIONS) return;
      const aged = names.map(name => {
        const file = path.join(this.#folder, name);
        try { return { file, at: fs.statSync(file).mtimeMs }; } catch { return { file, at: 0 }; }
      }).sort((a, b) => b.at - a.at);
      for (const { file } of aged.slice(MAX_SESSIONS)) fs.rmSync(file, { force: true });
    } catch { /* pruning is housekeeping only */ }
  }
}

// The line for the session start after a compaction while a question of Toolkit's waits for the owner in this
// run, or ''. The compaction drops what the agent was told under the question, so it is said again.
function waitingQuestionLine(input, { registryOptions = {}, now } = {}) {
  try {
    const sessionId = sessionIdOf(input);
    const tickets = new BankTickets({ registryOptions, now });
    const epoch = new SessionEpochs({ registryOptions, now }).get(sessionId);
    tickets.settle(sessionId);
    const { state, entry } = tickets.standing(sessionId, epoch);
    return state === 'waits' && !overNow(entry, () => governance.governanceState(input.cwd, registryOptions)) ? UNHEARD_REPLY.waits(entry) : '';
  } catch { return ''; }
}

// ---- prompt decision --------------------------------------------------------------------------

// The host-neutral UserPromptSubmit decision: { action: 'pass' } | { action: 'pass', context } |
// { action: 'block', reason }.
class PromptHold {
  #gate; #asked; #epochs; #tickets; #bank; #words; #kept; #registryOptions; #environment; #now;

  // The UserPromptSubmit core. It never holds a message for the question: the first own message of
  // a run in an undecided repository is let through with the question attached once, as text for the
  // agent to put to the user, and the run is noted as asked. The class keeps its name; the only
  // messages it still blocks are answers that cannot count (an automated or unnoted session, a
  // repeated Projects delivery).
  constructor({ registryOptions = {}, environment = process.env, now = () => new Date(), stateReader = null, proposalTransport = null, refreshBinding = null } = {}) {
    this.#registryOptions = registryOptions;
    this.#gate = new GovernanceGate({ registryOptions, stateReader, now, environment, proposalTransport, refreshBinding });
    this.#asked = askedRuns({ registryOptions, now });
    this.#epochs = new SessionEpochs({ registryOptions, now });
    this.#tickets = new ReplyTickets({ registryOptions, now, gate: this.#gate });
    this.#bank = new BankTickets({ registryOptions, now });
    const folder = governance.userStateDirectory(registryOptions);
    this.#words = new OwnerWords({ folder, now });
    this.#kept = new KeptAnswers({ folder, now });
    this.#environment = environment || {};
    this.#now = now;
  }

  // sessionId is the host's session id; "asked" lasts for that session's run only. Whoever reads a
  // refusal, the user or an agent that started the run, is also told that only the user answers.
  decide(request) {
    const result = this.#decide(request);
    return result.action === 'block' && !result.reason.endsWith(NEVER_OWNER) ? { ...result, reason: withAgentLine(result.reason) } : result;
  }

  // The owner's tap on a question card the app chose to show, from Claude Code's PostToolUse on
  // AskUserQuestion: { context } for the agent, or null when it answers nothing of Toolkit's. Where
  // Toolkit's governance questions or the session-start question wait for the owner's reply in this
  // run, the tap is that reply, taken the way their typed message would be: it gets the same one-use
  // ticket, and the agent reads what they picked. The hook gives Toolkit's own merge card its answer
  // first, so a merge tap never reaches here.
  carded({ cwd, sessionId = null, toolResponse = null }) {
    const card = cardReply(toolResponse);
    if (!card || typeof sessionId !== 'string' || sessionId === '') return null;
    const result = this.#decide({ cwd, prompt: '', sessionId, card });
    return result.action === 'pass' && result.context ? { context: result.context } : null;
  }

  // The question, attached to a message that is let through, as text for the agent to put to the user.
  // lead is an extra first line for the user.
  #ask(verdict, lead = null) {
    const notice = [lead, questionText(verdict)].filter(Boolean).join('\n');
    return { action: 'pass', context: textContext(notice) };
  }

  // `card` is the owner's tap on a question card (carded): the reply in place of a typed message. It
  // is only ever read as a reply to a question that waits in this run; it never starts one.
  // `author` is the host entry's own reading of the message (toolkit-claude-owner-prompt.cjs): 'other' (the
  // app's or another session's, by its frame), 'claimed' (words behind the app's note: the ticket it gets is
  // checked when used), 'unsure' (the same with nothing to check) or null (the text alone decides). `sender`
  // points at the message for that check; a ticket carries it.
  #decide({ cwd, prompt, sessionId = null, card = null, author = null, sender = null }) {
    this.#hear(prompt, sessionId, { card, author, sender });
    // The owner's reply to Toolkit's governance questions shown in this run comes first, in any repository state.
    const banked = this.#bankReply(prompt, sessionId, card, author, sender, () => this.#gate.evaluate(cwd, { sessionId }).state);
    if (banked) return banked;
    const verdict = this.#gate.evaluate(cwd, { sessionId, refreshPending: !card });
    if (!verdict.open) {
      if (card) return { action: 'pass' };
      if (verdict.pending) return { action: 'pass', context: verdict.pending.text };
      return verdict.reason === 'unavailable' ? { action: 'pass', context: unavailableText(verdict.state?.state === 'UNAVAILABLE' ? causeOf(verdict.state) : PROPOSAL_CAUSE) } : { action: 'pass' };
    }
    // Answers are read from the user's own reply; every other message is ordinary work.
    const message = card ? { text: card, id: null, wrapped: false, markup: false, approvalEligible: false } : PromptHold.#sent(prompt, author);
    const full = !card && ownTyped(message) ? ANSWER.exec(message.text) : null;
    // Where who sent it shows only later, the full answer goes through a ticket too, so it is recorded only once
    // the host's record shows the owner sent it.
    const answer = sender ? null : full;
    // Refused at once where no answer can count, unless it came behind the app's note and may be nobody's.
    const refused = author === 'claimed' ? null : full;
    // A session another session or a launcher started is never asked and never answers.
    if (this.#launched(sessionId)) return refused ? { action: 'block', reason: LAUNCHED_TEXT } : { action: 'pass' };
    const marks = this.#marks(verdict, sessionId);
    // A session the session-start hook never marked cannot be noted as asked, so it is told each time.
    if (typeof sessionId !== 'string' || sessionId === '' || !EPOCH.test(String(marks.session))) {
      if (card) return { action: 'pass' };
      return refused ? { action: 'block', reason: noMarkText(['enable', 'disable']) } : { action: 'pass', context: BARE_LINE };
    }
    const id = verdict.state.repository_id;
    if (verdict.reason === 'undecided') {
      if (card) return { action: 'pass' };
      // The first message of the run: note the run as asked, open the reply window and let the
      // message through with the question. A first, pre-question Projects delivery stays spent, so
      // the host delivering it again cannot answer. A note that cannot be saved asks again next time.
      if (message.wrapped && ownTyped(message)) { try { this.#tickets.acceptDelivery(message, null); } catch { /* receipts are kept as they are */ } }
      // A first message that asks for the guided setup (toolkit governance and its other phrases) gets
      // it, and it asks whether to turn governance on, so the run is noted as asked with no reply
      // window and no question: one ask, never the question and then the setup.
      if (guideTyped(message)) {
        try { this.#asked.set(id, sessionId, marks); } catch { /* the next message is asked instead */ }
        return { action: 'pass' };
      }
      let noted = true;
      try { this.#asked.set(id, sessionId, marks, { window: true }); } catch { noted = false; }
      return this.#ask(verdict, noted ? null : UNSAVED_LINE);
    }
    // This run was asked. The full answer decides at any point in it.
    if (answer) {
      const claim = this.#claim(message, id, sessionId);
      if (claim) return claim;
      this.#dropTicket(sessionId);
      // The full answer is the reply: no later message is read as one.
      try { this.#asked.closeWindow(id, sessionId); } catch { /* the next message gets a ticket that can record nothing new */ }
      return this.#afterAsked(cwd, answer, verdict, sessionId, marks);
    }
    const unread = !card && !ownTyped(message) ? unreadReason(message, author) : null;
    if (unread === 'ignore') return { action: 'pass' };
    // After the agent asked the user to confirm one answer, their next own reply is read only as
    // the reply to that question. Otherwise the next own reply after the question may be the
    // answer in any words, a bare yes included (without a hold, "yes" may also answer something the
    // agent asked): it goes to the agent with a one-use reply ticket. Later messages are ordinary work.
    // A ticket an earlier message got and that was not the owner's own is put back first.
    const answers = !card && answersLike(message.text);
    let pending = null, lost = false, open = false, held = null;
    try {
      held = this.#tickets.held(sessionId, marks.session);
      if (held && notOwner(held.sender, this.#now().getTime())) this.#putBack(held);
      pending = this.#tickets.pending(sessionId, marks.session);
    } catch { lost = true; }
    try { open = this.#asked.window(id, sessionId); } catch { open = false; }
    if (full) { open = true; pending = null; }
    if (pending || open) this.#hear(prompt, sessionId, { card, author, sender }, [id]);
    if (!pending && !open) {
      // An answer sent together with another message that got the one ticket, whose sender shows only later and may
      // be the app: said once, and the question is put again, with a ticket for the next reply. After the user's
      // own message a later yes is ordinary work, since it may answer something the agent asked.
      if (!held || !answers || !unrecorded(held.sender) || !this.#tellAsked(id, sessionId, 'answered', sender, true)) return { action: 'pass' };
      try { this.#asked.openWindow(id, sessionId); } catch { return { action: 'pass' }; }
      return this.#ask(verdict, notRecorded('answered'));
    }
    // It may be the owner's reply and cannot be read as one: said so once, with the question again; both stay open.
    if (unread) {
      let first = true;
      try { first = pending ? this.#tickets.tell(sessionId, unread, sender, answers) : this.#tellAsked(id, sessionId, unread, sender, answers); } catch { /* said again on the next message */ }
      if (!first) return { action: 'pass' };
      if (pending) return PromptHold.#unclaimed({ reason: `Toolkit: ${UNHEARD[unread]}, so nothing was recorded. ${PromptHold.reask({ pending })}` });
      return this.#ask(verdict, notRecorded(unread));
    }
    // A session that started in the repository since the question may have been shown it instead,
    // so the reply is not read: the question goes out again with this message.
    if (open && this.#asked.repositoryMark(id, sessionId) !== marks.repository) {
      try { this.#asked.set(id, sessionId, marks, { window: true }); } catch { /* asked again on the next message */ }
      return this.#ask(verdict, MOVED_LINE);
    }
    if (open) { try { this.#asked.closeWindow(id, sessionId); } catch { return { action: 'pass' }; } }
    if (lost) return PromptHold.#unclaimed({ reason: REPLY_LOST });
    // A Projects delivery is claimed before any ticket is given.
    const spent = this.#claim(message, id, sessionId);
    if (spent) return PromptHold.#unclaimed(spent);
    if (pending) {
      const confirmed = this.#confirmReply(sessionId, marks.session, card, sender);
      if (confirmed) return confirmed.unmatched ? PromptHold.#unclaimed({ reason: PromptHold.reask(confirmed) }) : confirmed;
    }
    return this.#ticket(sessionId, marks.session, [{ id, root: verdict.state.root, mark: marks.repository || null }], card, sender) || { action: 'pass' };
  }

  // Whether the agent is still to be told why a reply to the session-start question did not count; said again on
  // the next message where that cannot be noted.
  #tellAsked(id, sessionId, why, sender, answers) {
    try { return this.#asked.tell(id, sessionId, why, sender, answers); } catch { return true; }
  }

  // Puts back what a ticket was given for, its message not being the owner's own: the confirmation it was the
  // reply to, or the reply window of the question.
  #putBack(entry) {
    if (entry.command) { this.#tickets.confirm(entry.session_id, entry.epoch, entry.command, entry.repositories); return; }
    for (const item of entry.repositories) this.#asked.openWindow(item.id, entry.session_id);
    this.#tickets.drop(entry.session_id);
  }

  // The first own reply after this run was shown Toolkit's governance questions or summary
  // (toolkit-governance.cjs setup) gets a one-use ticket; null when none waits in this run. A launched
  // session, a message that is not the user's own, a repeated Projects delivery or a reply after the
  // repository's session mark changed gets none, and they must be shown again. `card` is the owner's
  // tap on a question card in place of a typed message. A reply that cannot count never ends in silence: the
  // agent is told why, once per question and reason, and shows the question again (toolkit-governance-unheard.cjs).
  // A message the app or another session sent is no reply: it changes nothing, or the ticket it got is put back
  // (BankTickets.settle), and the question waits on. `over` in the answer: what was shown asks nothing now (overNow, `stateOf`).
  #bankReply(prompt, sessionId, card, author, sender, stateOf) {
    if (typeof sessionId !== 'string' || sessionId === '') return null;
    if (!card && author === 'other') return null;
    const epoch = this.#epochs.get(sessionId);
    const pass = (entry, context) => ({ action: 'pass', context, ...(overNow(entry, stateOf) ? { over: true } : {}) }), told = (why, entry) => pass(entry, UNHEARD_REPLY.told(why, entry));
    let answers = false;
    const once = (why, entry, as = why) => {
      let first = true;
      try { first = this.#bank.tell(sessionId, as, sender, answers); } catch { /* said again on the next message */ }
      return first ? told(why, entry) : null;
    };
    let standing = null;
    try {
      this.#bank.settle(sessionId);
      standing = this.#bank.standing(sessionId, epoch);
    } catch {
      try { this.#bank.clearDamaged(); } catch { /* left as it is; the next message says so again */ }
      return !card && require('./toolkit-commands.cjs').commandIntent(prompt) ? null : told('unreadable');
    }
    const shown = standing.entry;
    // A second tap is most often on a card of the agent's own, so nothing is said about it.
    if (card && (!shown || standing.state === 'answered')) return null;
    if (!shown) { this.#askedAfresh(PromptHold.#sent(prompt, author), sessionId, epoch); return null; }
    const message = card ? { text: card, wrapped: false, markup: false } : PromptHold.#sent(prompt, author);
    answers = !card && answersLike(message.text);
    const drop = () => { try { this.#bank.drop(sessionId); } catch { /* the note lapses by itself */ } };
    if (this.#launched(sessionId)) { drop(); return told('launched'); }
    const unread = !card && !ownTyped(message) ? unreadReason(message, author) : null;
    if (unread === 'ignore') return null;
    const moved = this.#epochs.repository(shown.repository_id) !== shown.repository_mark;
    if (!card && !unread) {
      const commands = require('./toolkit-commands.cjs');
      // Typing toolkit governance (or another phrase for it) again asks for it afresh, so it never
      // answers what was shown: the note is dropped and the toolkit-setup skill shows it. As a reply it
      // got a ticket and was told never to show the questions. Behind the app's note nothing shows yet that
      // the owner typed it, so the note stays.
      if (this.#askedAfresh(message, sessionId, epoch, { keep: author === 'claimed' })) return null;
      // Where no ticket can be given, a typed Toolkit command is that command, never a late answer.
      if ((standing.state !== 'waits' || moved) && commands.commandIntent(message.text)) return null;
    }
    // An answer to questions shown over half an hour ago (and within the day) still gets its ticket: the
    // answer is read against GitHub again and used only if nothing shown changed (#1546 row 160: SQAG's
    // owner answered "A", then "c", and both were refused for the time alone). Other late messages are
    // ordinary work. The remove toolkit list is still refused when late: it reads nothing again.
    const late = standing.state === 'late' && standing.noted && shown.repository_id !== REMOVE_QUESTION;
    if (late && !card && !answers) return null;
    if (standing.state !== 'waits' && !late) {
      // Said once for a question that can no longer be answered, with that reason before any in the words. Where an
      // earlier message was already taken as the reply, only one that reads like an answer is told; a ticket still
      // out stays for the message it was given with.
      if (standing.done && !answers) return null;
      return standing.state === 'answered' ? once('answered', shown) : once(standing.state, shown, 'gone');
    }
    if (unread) return once(unread, shown);
    if (moved) return once('moved', shown, 'gone');
    if (message.wrapped) {
      let accepted = false;
      try { accepted = this.#tickets.acceptDelivery(message, Date.parse(shown.at)); } catch { accepted = false; }
      if (!accepted) { drop(); return told('repeated', shown); }
    }
    let ticket = null;
    try { ticket = this.#bank.issue(sessionId, epoch, sender, { late }); } catch { ticket = null; }
    return ticket ? pass(shown, bankTicketContext(shown, ticket, card, author === 'claimed', late)) : told('lost', shown);
  }

  // Every message that is or may be the owner's own, before anything else is done with it: their newest words end an
  // earlier answer still to be used (toolkit-governance-words.cjs), whatever comes of this one. The app's and another
  // session's messages are not theirs, and toolkit governance typed only asks to see the table.
  #hear(prompt, sessionId, { card, author, sender }, answering = []) {
    const message = card ? { text: card } : PromptHold.#sent(prompt, author);
    if (!card && (message.other || (!message.wrapped && !ownTyped(message) && unreadReason(message, author) === 'ignore') || guideTyped(message))) return;
    try {
      const epoch = this.#epochs.get(sessionId);
      let shown = null, asked = false, to = answering.length ? 'session-start' : null;
      try { shown = this.#bank.standing(sessionId, epoch).entry; to = shown?.bank_reference ?? to; asked = this.#bank.askedFor(sessionId); } catch { asked = true; to = 'unread'; }
      this.#words.heard({ text: message.text, sender, sessionId, repositories: [...answering, ...(shown ? [shown.repository_id] : []), ...this.#kept.repositoriesFor(sessionId, epoch)], asked, to });
    } catch { try { this.#kept.endAll(); } catch { /* cannot be taken by setup either, so never used */ } }
  }

  // Whether the owner typed toolkit governance, noted so the next showing here is in full (BankTickets.ask).
  #askedAfresh(message, sessionId, epoch, { keep = false } = {}) {
    if (!guideTyped(message)) return false;
    try { this.#bank.ask(sessionId, epoch, { keep }); } catch { /* the note lapses by itself */ }
    return true;
  }

  // The message with the host entry's proof that the owner did not send it, when it has one.
  static #sent(prompt, author) {
    const message = ownerMessage(String(prompt || ''));
    return author === 'other' ? { ...message, other: true } : message;
  }

  // A Projects delivery that cannot count is still let through as ordinary work; the agent is told
  // why nothing can be recorded from it, in case it was meant as the answer.
  static #unclaimed(claim) {
    return { action: 'pass', context: `${claim.reason}\nIf the user's message above was their governance answer, tell them it was not recorded and why; otherwise carry on with what they asked. ${NEVER_OWNER}` };
  }

  // A wrapped delivery must be fresh, after the question, and unused across every run. Persist the
  // receipt before any decision or ticket; a failure records nothing and grants nothing.
  #claim(message, repositoryId, sessionId) {
    if (!message.wrapped) return null;
    try {
      let after = this.#asked.answeredAt(repositoryId, sessionId);
      const pending = this.#tickets.pending(sessionId, this.#epochs.get(sessionId));
      if (pending && pending.repositories.some(item => item.id === repositoryId)) {
        after = Math.max(after, Date.parse(pending.at));
      }
      if (!this.#tickets.acceptDelivery(message, after)) return { action: 'block', reason: REPEAT_TEXT };
    } catch (error) {
      if (codeOf(error) === 'REPLY_DELIVERY_CAPACITY') return { action: 'block', reason: 'Toolkit: the local Projects delivery-receipt store is full, so nothing was recorded. Keep its spent receipts; wait for receipts to expire within 24 hours and 2 minutes, then send a fresh reply.' };
      return { action: 'block', reason: `Toolkit: the reply could not be checked or kept (${codeOf(error)}), so nothing was recorded. Restore the local reply-ticket state, then reply again, or run ${terminalCommand('enable')} or ${terminalCommand('disable')} in your own terminal. Do not delete delivery receipts.` };
    }
    return null;
  }

  // The user's reply to a pending confirmation of this run: a ticket that records only the answer
  // that question named, which ends the confirmation. null when none is pending; { unmatched: true } when
  // one may be pending but no ticket can be given (the store cannot be read or written, or this
  // thread message already had a ticket), so the reply is never read another way.
  #confirmReply(sessionId, epoch, card = null, sender = null) {
    let pending = null;
    try {
      pending = this.#tickets.pending(sessionId, epoch);
    } catch { return { unmatched: true, lost: true }; }
    if (!pending) return null;
    let ticket = null;
    try { ticket = this.#tickets.issue(sessionId, epoch, pending.repositories, pending.command, sender); } catch { ticket = null; }
    return ticket ? { action: 'pass', context: confirmTicketContext(pending.repositories, pending.command, ticket, card, sender?.behind === true) } : { unmatched: true, pending };
  }

  // What is said when a reply cannot be matched to the confirmation: the same confirmation question
  // word for word while it is known, else that the reply state could not be read.
  static reask(hold) {
    return hold.pending
      ? `${REASK_LINE} The question is still: "${confirmQuestion(hold.pending.repositories, hold.pending.command)}"`
      : `${REASK_LINE} The reply state could not be read. Restore its read/write access or an intact local copy, keep spent delivery receipts, then answer again.`;
  }

  // An answer recorded another way ends any ticket or confirmation the session still holds.
  // Bare exact answers do not use receipts. Cleanup must not make them depend on ticket state.
  #dropTicket(sessionId) {
    try { this.#tickets.drop(sessionId); } catch { /* keep damaged receipts intact */ }
  }

  // A reply ticket for this message and these repositories, with what the agent is told; null when
  // this thread message already had one or no ticket can be kept.
  #ticket(sessionId, epoch, repositories, card = null, sender = null) {
    if (typeof sessionId !== 'string' || sessionId === '' || !EPOCH.test(String(epoch))) return null;
    let ticket;
    try { ticket = this.#tickets.issue(sessionId, epoch, repositories, null, sender); } catch { ticket = null; }
    return ticket ? { action: 'pass', context: ticketContext(repositories, ticket, card, sender?.behind === true) } : null;
  }

  // The answer the agent read from the user's reply, recorded with its ticket (toolkit-governance-
  // answer.cjs): { ok, text } where text is for the agent to act on and tell the user. The ticket
  // counts once, in the run it was given to, and only for the repositories it names.
  // `confirm-<answer>` records nothing: it spends the ticket on a confirmation question for exactly
  // that answer, whose reply comes with a ticket that records only it.
  answerTicket(ticket, word) {
    const asking = /^confirm-/.test(String(word));
    const bare = String(word).replace(/^confirm-/, '');
    const command = Object.hasOwn(ANSWER_WORDS, bare) ? ANSWER_WORDS[bare] : null;
    if (command === null) return { ok: false, text: 'Toolkit: the answer must be yes, no or later (or confirm-yes, confirm-no or confirm-later to ask first). Nothing was recorded.' };
    const unusable = { ok: false, text: `Toolkit: that reply ticket is used, lapsed, no longer needed or unknown. Nothing was recorded. ${NEVER_OWNER}` };
    let found = null;
    try { found = this.#tickets.peek(ticket, undefined); } catch { found = null; }
    if (!found) return unusable;
    // A ticket for the reply to a confirmation records only the answer that question named.
    if (found.command && (asking || found.command !== command)) {
      return { ok: false, text: `Toolkit: this ticket can record only "${COMMAND_WORDS[found.command]}", the answer the user was asked to confirm, so nothing was recorded. If they did not confirm it, record nothing.` };
    }
    // Checked before the ticket is spent, so a launched session or another run holding it cannot use
    // up the user's ticket.
    if (this.#launched(found.session_id) || this.#epochs.get(found.session_id) !== found.epoch) {
      return { ok: false, text: `Toolkit: that reply ticket belongs to another run of the session, so nothing was recorded. ${NEVER_OWNER}` };
    }
    // The message it came from must be the owner's own, by the host's record of who sent it.
    const why = refusal(found.sender, { nowMs: this.#now().getTime() });
    if (why) {
      try { this.#putBack(found); } catch { /* the ticket lapses; the next session asks again */ }
      return { ok: false, text: refusedText(why, `and ask them once more: "${found.command ? confirmQuestion(found.repositories, found.command) : 'Turn on Toolkit\'s GitHub governance for this repository: yes, no or later?'}"; their next reply answers it`) };
    }
    let entry = null;
    try { entry = this.#tickets.take(ticket); } catch { entry = null; }
    if (!entry || entry.session_id !== found.session_id || entry.epoch !== found.epoch) return unusable;
    if (asking) {
      try { this.#tickets.confirm(entry.session_id, entry.epoch, command, entry.repositories); } catch {
        return { ok: false, text: 'Toolkit: the confirmation could not be kept, so nothing was recorded. Ask the user the governance question again in plain words.' };
      }
      return { ok: true, text: `Toolkit recorded nothing yet. Ask the user this, word for word, and end your turn: "${confirmQuestion(entry.repositories, command)}" Their reply comes with a ticket that can record only "${bare}".` };
    }
    const result = this.#applyAll(command, entry.repositories, entry.session_id, entry.epoch);
    if (result.action !== 'pass') return { ok: false, text: result.reason };
    return result.recorded > 0
      ? { ok: true, text: `${result.context}\nTell the user in plain words what Toolkit recorded.` }
      : { ok: false, text: `${result.context}\nNothing was recorded. Tell the user so in plain words.` };
  }

  // The ticket answers only the repository identity and marks shown in this run.
  #applyAll(command, asked, sessionId, epoch) {
    const done = [], moved = [], failed = [];
    for (const item of asked) {
      let verdict;
      try { verdict = this.#gate.evaluate(item.root, { sessionId }); } catch { verdict = null; }
      if (!verdict || verdict.reason !== 'asked' || verdict.state.repository_id !== item.id) { moved.push(item); continue; }
      const marks = this.#marks(verdict, sessionId);
      if (marks.session !== epoch || (marks.repository || null) !== item.mark) { moved.push(item); continue; }
      const result = this.#answer(item.root, command, verdict, sessionId, marks);
      (result.action === 'pass' ? done : failed).push({ item, result });
    }
    if (failed.length > 0) {
      const recorded = done.length > 0 ? ` It was recorded for ${repositoryNames(done.map(({ item }) => item))}.` : '';
      return { action: 'block', reason: `${failed.map(({ item, result }) => `${repositoryNames([item])}: ${result.reason}`).join('\n')}${recorded}` };
    }
    const lines = [`The user's message is their answer (${command === 'not-now' ? 'later' : command === 'enable' ? 'yes' : 'no'}) to Toolkit's GitHub governance question for ${repositoryNames(asked)}; it is not a reply to anything else.`];
    for (const { item, result } of done) lines.push(`${repositoryNames([item])} (${item.root}): ${result.context}`);
    if (moved.length > 0) lines.push(`Nothing was recorded for ${repositoryNames(moved)}: it was decided elsewhere, its origin changed, or a session started there since the question.`);
    return { action: 'pass', context: lines.join('\n'), recorded: done.length };
  }

  // This run's marks: the session's own and the repository's, and whether the run was a resume or fork.
  #marks(verdict, sessionId) {
    return { session: this.#epochs.get(sessionId), repository: this.#epochs.repository(verdict.state.repository_id), resumed: this.#epochs.resumed(sessionId) };
  }

  // The full answer in an asked run: it counts while no session has started in the repository
  // since the question; otherwise nothing is recorded and Toolkit asks again.
  #afterAsked(cwd, answer, verdict, sessionId, marks) {
    const id = verdict.state.repository_id;
    if (this.#asked.repositoryMark(id, sessionId) === marks.repository) return this.#answer(cwd, answer[1].toLowerCase(), verdict, sessionId, marks);
    try { this.#asked.set(id, sessionId, marks, { window: true }); } catch { /* asked again on the next message */ }
    return this.#ask(verdict, MOVED_LINE);
  }

  // A session a Toolkit launcher started, or one started from another session's shell command, is
  // automation, not the user typing.
  #launched(sessionId) { return launchedSession(this.#environment, sessionId); }

  #answer(cwd, command, verdict, sessionId, marks) {
    if (this.#launched(sessionId)) return { action: 'block', reason: LAUNCHED_TEXT };
    // "Later" records nothing: the run is already noted as asked, and the next session asks again.
    if (command === 'not-now') return { action: 'pass', context: LATER_CONTEXT };
    // Yes records nothing either: it opens the guided setup, whose answer is the one setup pull request
    // Toolkit's own script makes. Nothing is built by hand. The yes is noted for this run, so the
    // guided setup leaves the governance question out; a note that cannot be saved only asks it again.
    if (command === 'enable') {
      try { this.#bank.agree(sessionId, { epoch: marks.session, repositoryMark: marks.repository ?? null, repositoryId: verdict.state.repository_id }); } catch { /* asked again in the guided setup */ }
      return { action: 'pass', context: enableContext() };
    }
    // No is asked only where nothing is decided (no programme file): it is kept in this clone's own git
    // folder (rule L1), with no proposal, no pull request and no file added to the repository.
    try { governance.writeLocalNo(cwd, { now: new Date(this.#now()) }); } catch (error) {
      return { action: 'block', reason: `Toolkit: your answer could not be recorded (${codeOf(error)}), so nothing changed. Send it again, or run ${terminalCommand(command)} in your own terminal.` };
    }
    return { action: 'pass', context: `Toolkit: the user answered no to the governance question. It is kept in this copy of the repository only: nothing was written to GitHub or added to the repository. Tell them in one line, as written: ${governance.LOCAL_NO_LINE}` };
  }
}

// ---- tool gate --------------------------------------------------------------------------------

// A shell call's text as every check reads it (toolkit-shell-call.cjs), with an apply_patch-style
// input or patch a host may send alongside it. An argument list is read both ways: quoted word for
// word, and its words joined unquoted, so a word that holds shell syntax is still screened as syntax.
function toolText(input) {
  const args = input && input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const call = ShellCall.from(input);
  // Read twice only when the two readings differ: a repeated command reads as two commands.
  const joined = call.joinedWords !== call.text ? call.joinedWords : '';
  return [call.text, joined, args.input, args.patch].filter(value => typeof value === 'string' && value).join('\n');
}

function editTargets(input) {
  const args = input && input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const targets = [args.file_path, args.path, args.notebook_path].filter(value => typeof value === 'string');
  // apply_patch carries its paths inside the patch text, which a host may pass as input, patch or command.
  const patch = [args.input, args.patch, args.command].filter(value => typeof value === 'string').join('\n');
  for (const match of patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)) targets.push(match[1].trim());
  return targets;
}

// An edit tool's target as an absolute path (a leading ~ is the home folder).
function resolveTarget(input, target) {
  const expanded = /^~(?=$|[\\/])/.test(target) ? path.join(os.homedir(), target.slice(1)) : target;
  return path.resolve(String(input && input.cwd || process.cwd()), expanded);
}

// The host's session id from hook input (Claude Code and Codex both send session_id).
function sessionIdOf(input) {
  return input && typeof input.session_id === 'string' && input.session_id ? input.session_id : null;
}

// The host-neutral PreToolUse decision: null (no decision) or { deny: reason }.
// The governance answer as text a scheduled prompt could carry.
const SCHEDULED_ANSWER = /toolkit\s+governance\s+(?:enable|disable|decline)/i;

class ToolGate {
  #gate; #epochs; #tickets; #asked; #bank;

  // The PreToolUse core. No tool is refused because a repository is undecided: it counts as off and
  // work carries on. What stays are the checks that stop an agent answering the question for the
  // user, in every folder: a command that runs the governance CLI with a decision, an edit to
  // Toolkit's user-state files, and a prompt the agent schedules for itself that could arrive as the
  // user's reply. A question card is the app's own: Toolkit refuses none and forces none.
  constructor({ registryOptions = {}, stateReader = null, now } = {}) {
    this.#gate = new GovernanceGate({ registryOptions, stateReader, now });
    this.#epochs = new SessionEpochs({ registryOptions, now });
    this.#tickets = new ReplyTickets({ registryOptions, now, gate: this.#gate });
    this.#asked = askedRuns({ registryOptions, now });
    this.#bank = new BankTickets({ registryOptions, now });
  }

  decide(input) {
    const tool = String(input && (input.tool_name || input.toolName) || '');
    const sessionId = sessionIdOf(input);
    if (SHELL_TOOLS.test(tool)) {
      const text = toolText(input);
      // Recording the answer the agent read from the user's own reply, with this session's live
      // ticket; the script checks the ticket again as it records.
      if (tool !== 'Monitor' && ticketCommand(text, sessionId, this.#tickets)) return null;
      // Sending the user's reply to Toolkit's governance questions, with this session's live ticket;
      // the command spends the ticket again as it runs. Any other answer is refused below.
      if (tool !== 'Monitor' && bankTicketCommand(text, sessionId, this.#bank)) return null;
      // remove toolkit's turn-off takes Toolkit's rulesets off a repository and opens its turn-off pull
      // request, so it runs only with the owner's own reply to its question and this session's live ticket.
      if (tool !== 'Monitor' && removeTicketCommand(text, sessionId, this.#bank)) return null;
      if (REMOVE_TURN_OFF.test(text)) {
        return { deny: `Toolkit: a remove toolkit turn-off runs only as the exact command Toolkit gave this session with the owner's own reply to Turn governance off first? and its live ticket, on its own with nothing added. Nothing was turned off. Ask the owner that question with the removal list; never answer it for them. ${NEVER_OWNER}` };
      }
      // Any other run of the answer script with an answer and a ticket (joined to another command,
      // from another session, through another script path) is refused, so a ticket is spent only
      // by the session it was given to, on its own.
      if (/toolkit-governance-answer/i.test(text) && TICKET_ARGUMENTS.test(text)) {
        return { deny: `Toolkit: the answer script runs only as the exact command Toolkit gave this session with the user's reply, on its own line and with nothing added. Nothing was recorded. ${NEVER_OWNER}` };
      }
      // A reply in any other form: say what makes it exact, so a stray character in the user's reply
      // is not read as a ban on sending it.
      if (tool !== 'Monitor' && BANK_ANSWER_ATTEMPT.test(text)) {
        return { deny: `Toolkit: a reply to Toolkit's governance questions runs only as the exact command Toolkit gave this session with the user's reply and its live ticket, on its own with nothing added, and the answer between its straight double quotes holds no curly quote, straight double quote, $, backtick or %. Nothing was sent. If the answer held one of those, run the same command again without it; if the ticket was not given to this session, tell the user in one line that it was not sent. ${NEVER_OWNER}` };
      }
      if (answerCommand(text)) {
        return { deny: `Toolkit: only the user answers the governance question, in their own reply or by sending \`toolkit governance enable\` or \`toolkit governance disable\` as their own message. Never show the user these commands or ask them to type one. If they asked you to decide it, tell them in plain words that only they can. ${NEVER_OWNER}` };
      }
      if (proposalRun(text)) {
        return { deny: `Toolkit: its governance proposals are made only by Toolkit itself, from the user's own answer. ${NEVER_OWNER}` };
      }
    }
    if (EDIT_TOOLS.test(tool) && editTargets(input).some(target => USER_STATE_PATH.test(resolveTarget(input, target)))) {
      return { deny: `Toolkit: its user-state files (cached observations, pending proposals and asked sessions) are changed only by Toolkit itself. ${NEVER_OWNER}` };
    }
    // A prompt the agent schedules for itself arrives as bare text and could read as the user's
    // reply. None is scheduled while this run has a reply ticket, a confirmation or the reply window
    // open; after that, only one that carries the full answer is refused, in a run that was asked.
    if (SCHEDULE_TOOLS.test(tool)) {
      const open = this.#questionOpen(sessionId);
      if (open === 'reply') {
        return { deny: `Toolkit: this session has Toolkit's governance question waiting for the user's reply, so no prompt is scheduled until their next message. ${NEVER_OWNER}` };
      }
      let carried = '';
      try { carried = JSON.stringify(input.tool_input ?? {}); } catch { carried = 'toolkit governance enable'; }
      if (open === 'asked' && SCHEDULED_ANSWER.test(carried)) {
        return { deny: `Toolkit: a scheduled prompt cannot carry the governance answer. ${NEVER_OWNER}` };
      }
    }
    return null;
  }

  // 'reply' while this run has a live reply ticket, a pending confirmation or an open reply window;
  // 'asked' when it was asked in any repository (the full answer still decides in it); else null.
  // When that cannot be read it counts as 'reply'.
  #questionOpen(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return null;
    try {
      const epoch = this.#epochs.get(sessionId);
      if (this.#tickets.live(sessionId, epoch) || this.#asked.windowFor(sessionId, epoch) || this.#bank.live(sessionId, epoch)) return 'reply';
      return this.#asked.anyFor(sessionId, epoch) ? 'asked' : null;
    } catch { return 'reply'; }
  }
}

// ---- session line -----------------------------------------------------------------------------

// `refresh` is this session start's own refresh result (startSession's onRefresh), so a "couldn't check
// governance" line names why that read failed.
// `localCopy` is this start's catch-up line (toolkit-repo-catchup.cjs), if any: it leads the text, or
// joins the held block when governance is held and the checkout could not move.
function sessionLine(cwd, { registryOptions = {}, stateReader = null, now, sessionId = null, programmeDeps = {}, refresh = null, host = null, limit = SESSION_TEXT_LIMIT, localCopy = null, permissionsAtStart = true, rulesAtStart = true } = {}) {
  const verdict = new GovernanceGate({ registryOptions, stateReader, now }).evaluate(cwd, { sessionId });
  // Toolkit runs no scheduled tasks on a computer any more (the cloud sweep does that work), so the
  // session line reads no task registry and names no computer task.
  return verdictLine(verdict, registryOptions, programmeDeps, refresh, host, limit, localCopy, permissionsAtStart, rulesAtStart);
}

// `host` is the app the calling entry point runs in, for the permissions line (permissionsLine);
// `limit` is the room the calling hook leaves for this text. `permissionsAtStart` false leaves the
// out-of-date permissions line out, for an entry point whose app shows it elsewhere. `rulesAtStart` false
// leaves the governed rules out, for one that gives them with the chat's next message (rulesText).
function verdictLine(verdict, registryOptions, programmeDeps, refresh = null, host = null, limit = SESSION_TEXT_LIMIT, localCopy = null, permissionsAtStart = true, rulesAtStart = true) {
  const state = verdict.state;
  const copy = typeof localCopy === 'string' && localCopy ? localCopy : null;
  const lead = text => (copy ? `${copy}\n${text}` : text);
  const room = copy ? limit - sizeOf(`${copy}\n`) : limit;
  if (verdict.pending) return lead(verdict.pending.text);
  if (verdict.reason === 'unavailable') return lead(unavailableText(causeOf(state, refresh)));
  if (verdict.open) {
    return lead(`Toolkit governance: not decided yet, so this repository counts as off. Follow the global rules (coding gates included) without GitHub governance. Toolkit asks the user once per session and work carries on; they can also send \`toolkit governance enable\` or \`toolkit governance disable\` as a message. Never show the user these commands or ask them to type one. ${NEVER_OWNER}`);
  }
  const bound = state.programme_records_bind === true;
  const { lines, checkpoints } = bound ? programmeLines(state, registryOptions, programmeDeps) : { lines: [], checkpoints: [] };
  // Whether the setup is complete here (toolkit-governance-ready.cjs): while a part is gone and the hold
  // applies, one block leads the text, every session, naming each part with its one step.
  const ready = bound ? readinessFor(state, registryOptions, programmeDeps, host) : null;
  const held = Boolean(ready && ready.applies && !ready.ready);
  // A bank turn-on that just merged gets its post-merge setup once (toolkit-governance-finish.cjs).
  const finish = bound ? require('./toolkit-governance-finish.cjs').sessionLines(state, registryOptions, programmeDeps) : [];
  // A missing Governance App or an evidence store that cannot be used, from the last check; while held
  // they are in the block instead.
  const parts = bound ? require('./toolkit-governance-parts.cjs').sessionLines(state, registryOptions, { ...programmeDeps, ...(held ? { partsInBlock: true } : {}) }) : [];
  const permissions = !permissionsAtStart || (held && ready.missing.some(item => item.part === 'permissions')) ? [] : permissionsLine(state, programmeDeps, host);
  const stuck = held && copy && STUCK_COPY.test(copy);
  const block = held ? `${heldBlock(ready, finish, stuck ? copy : null)}\n\n` : '';
  const unchecked = ready && ready.applies && ready.ready && ready.firstCheck ? [UNCHECKED_LINE] : [];
  // The last known decision is ENABLED (even when it could not be re-read): the installed Toolkit
  // delivers the governed rules, so a repository needs no copy of them.
  // Rules this copy cannot read are said at the start wherever they are given.
  const later = !rulesAtStart && governedRulesCopy() !== null;
  const rules = state.state === 'ENABLED' && !later ? `\n\n${governedRules()}` : '';
  const text = fitLines(checkpoints, (kept, leftOut) => {
    const more = leftOut ? [`Checkpoint: ${leftOut} more session${leftOut === 1 ? '' : 's'} here also failed their last turn's record (left out to keep this text within the host's session-start limit); they are listed once these are settled. ${FINDING_ACTIONS.checkpoint}`] : [];
    return `${block}${[decidedLine(state, refresh, later ? RULES_WITH_MESSAGE : RULES_BELOW), ...(held ? [] : finish), ...unchecked, ...parts, ...permissions, ...lines, ...kept, ...more].join(' ')}${rules}`;
  }, stuck ? limit : room);
  return stuck ? text : lead(text);
}

// A catch-up line for a default branch that is behind and could not move (toolkit-repo-catchup.cjs).
const STUCK_COPY = /^Toolkit: local \S+ is \d+ commits? behind origin\/\S+ and was not moved: /;
const UNCHECKED_LINE = 'Toolkit governance: this computer has not checked the Governance App and the evidence store here yet; a background check runs now and the next session start names anything missing.';

// The readiness of this repository (toolkit-governance-ready.cjs) with this session's app, plus
// `firstCheck` (no saved check of the App and store yet). Any failure reads as null (nothing held).
function readinessFor(state, registryOptions, deps = {}, host = null) {
  try {
    const ready = require('./toolkit-governance-ready.cjs');
    const result = ready.readiness(state, registryOptions, { ...(deps.permissions ? { permissions: deps.permissions } : {}), ...(deps.store !== undefined ? { store: deps.store } : {}), ...(deps.environment ? { environment: deps.environment } : {}), ...(host ? { host } : {}) });
    const saved = require('./toolkit-governance-parts.cjs').saved(registryOptions, state.repository_id);
    return { ...result, firstCheck: !saved };
  } catch { return null; }
}

// The block the agent passes on in full while the setup is not complete: what is held, each missing
// part with its one step, the checkout that could not move, and the finish's result (said once).
function heldBlock(ready, finish, stuck) {
  const readyModule = require('./toolkit-governance-ready.cjs');
  const items = [`Held: ${readyModule.HELD}`, ...readyModule.partLines(ready)];
  if (stuck) items.push(`Local copy: ${stuck.replace(/^Toolkit: local /, '')}`);
  for (const line of finish) items.push(/^First personal data sweep: /.test(line) ? line : `Setup: ${line.replace(/^Toolkit: /, '')}`);
  return `Toolkit governance: held until setup is complete. In your first reply, pass this block on to the user in full, one short line each, every session until it is done, and never present any of it as optional:\n${items.map(item => `- ${item}`).join('\n')}`;
}

// One line at session start, in a governed repository, while this computer's Toolkit permission lines
// for this app are out of date: the agent tells the owner once, in one line. Only the owner can add
// them. Lines never set up at all, where the readiness hold applies, are in the held block instead
// (toolkit-governance-ready.cjs); out-of-date lines hold nothing. It reads local files only, and any
// failure drops the line. Cloud sessions (Projects included) never get it: their text is
// cloudSessionText. An entry point whose app shows the same line at its first turn end passes
// permissionsAtStart false to sessionLine, so its start does not repeat it.
function permissionsLine(state, deps = {}, host = null) {
  if (state.state !== 'ENABLED' || !state.root) return [];
  try {
    const found = (deps.permissions || ((root, app) => require('./toolkit-permissions.cjs').permissionsState(root, app ? { host: app } : {})))(state.root, host);
    if (!found || found.checked !== true || !(found.missing > 0 || found.stale > 0)) return [];
    const what = [found.missing > 0 ? `${found.missing} missing` : '', found.stale > 0 ? `${found.stale} old` : ''].filter(Boolean).join(', ');
    const places = require('./toolkit-permissions.cjs').linesPlaces(found);
    return [`Toolkit permissions: ${found.app || 'this app'}'s Toolkit permission lines ${places} are out of date (${what}). In your first reply, tell the user once, in one line, that saying \`toolkit permissions\` gives the one command that brings them up to date; nothing waits on it.`];
  } catch { return []; }
}

// ---- session-start size ----------------------------------------------------------------------

// Claude Code keeps a hook's additionalContext only up to 10,000 characters: over that it saves the
// text to a file and shows a 2,000-character preview, so the governed rules (about 4,700 characters)
// would be lost. Session-start text stays within the limit, counted in UTF-8 bytes (never fewer than
// characters); Codex prints the same text.
const SESSION_TEXT_LIMIT = 10000;
const sizeOf = text => Buffer.byteLength(text, 'utf8');

// Keeps `lines` in order within `limit`. From the end, a line first gives way to its middle form when
// it has one ({ full, middle, short }), then, again from the end, to its short form ({ full, short }),
// then lines are left out from the end; render(kept, leftOut) words the text and counts what it left
// out. A plain string line has no short form.
function fitLines(lines, render, limit = SESSION_TEXT_LIMIT) {
  const forms = lines.map(line => (typeof line === 'string' ? { full: line, middle: null, short: null } : { middle: null, ...line }));
  const fits = kept => {
    const text = render(kept, forms.length - kept.length);
    return sizeOf(text) <= limit ? text : null;
  };
  // Each step keeps the first `count` lines at one form and the rest at the next shorter one.
  const steps = [[form => form.full, form => form.middle ?? form.short], ...(forms.some(form => form.middle !== null) ? [[form => form.middle ?? form.full, form => form.short]] : [])];
  for (const [kept, shorter] of steps) {
    for (let count = forms.length; count >= 0; count -= 1) {
      const rest = forms.slice(count);
      if (rest.some(form => shorter(form) === null)) break;
      const text = fits([...forms.slice(0, count).map(kept), ...rest.map(shorter)]);
      if (text !== null) return text;
    }
  }
  const shortest = forms.map(form => form.short ?? form.full);
  for (let count = forms.length - 1; count > 0; count -= 1) {
    const text = fits(shortest.slice(0, count));
    if (text !== null) return text;
  }
  return render([], forms.length);
}

// For an ENABLED repository: a stale-pin line for the cloud workflow copies and a Checkpoint line for
// each session here whose last turn-end record failed. Each line that reports a problem ends with who
// acts and when (FINDING_ACTIONS), so it is never left as a bare warning. Reads local files and runs
// local git for the stale-pin check (no gh or network call), and starts nothing. Due programme
// findings reach the controller at turn end (toolkit-owed-check-hook.cjs), never here. Any failure
// only drops these lines. Returns { lines, checkpoints }: the Checkpoint lines apart, since the session
// line fits them to the host's limit.
const FINDING_ACTIONS = Object.freeze({
  checkpoint: 'Controller: check that session\'s work this turn and record it by hand if the record is lost; the session tells the controller if it is the one reading this.',
});

function programmeLines(state, registryOptions = {}, deps = {}) {
  const lines = [];
  const checkpoints = [];
  // Stale copies: every row of the governance check that a refresh pull request changes (the sweep and
  // its gate; a retired copy it removes; the personal data guard and dependency auto-merge, copied as they
  // are; the vendored plain-text check), missing, edited or outdated. Rendered copies run Toolkit main,
  // but a layout change reaches the repository only through a refresh pull request, and a copied file
  // only ever changes that way. Local reads only: git on the Toolkit checkout and the repository (about
  // a dozen short processes), no gh or network call.
  lines.push(...staleCopyLines(state, registryOptions, deps));
  lines.push(...noControllerLines(state, deps));
  try {
    const { unsavedWhy } = require('./toolkit-owed-unread.cjs');
    for (const { name, hash, whose, byHand, code, why } of require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs').failedRecordsAt(state.root, deps)) {
      checkpoints.push(`Checkpoint: last turn's record failed for ${whose}: ${unsavedWhy({ code, why })} (${code}); see ${programmeCommand(`show --session ${hash}`, { userHome: deps.home })}. ${FINDING_ACTIONS.checkpoint} ${byHand} Once checked, this ends the line: ${programmeCommand(`dispose --finding ${name} --reason "<what you found>" --controller --session <your writer name>`, { userHome: deps.home })}.`);
    }
  } catch { /* no checkpoint line */ }
  return { lines, checkpoints };
}

// "No controller yet" until a takeover: only from this computer's attention cache (no network call) when
// it is fresh and its read of the parent document found setup's reserved holder. A real holder, no cache,
// an unreadable one or a stale one says nothing, so the line never leads the owner to take over a
// working controller's seat. It holds nothing.
const NO_CONTROLLER_LINE = 'No controller yet: type controller takeover in a new chat to keep this repository\'s programme.';
function noControllerLines(state, deps = {}) {
  try {
    const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
    const read = cache.readCache(state.repository, deps);
    const age = (deps.now ? Date.parse(deps.now()) : Date.now()) - Date.parse(read?.as_of || '');
    return read && read.parent_holder === 'setup' && age >= 0 && age < cache.STALE_MS ? [NO_CONTROLLER_LINE] : [];
  } catch { return []; }
}

// The stale-copy line for one repository, or none (also when the copies cannot be checked).
function staleCopyLines(state, registryOptions = {}, deps = {}) {
  try {
    const toolkitRoot = deps.toolkitRoot || path.join(__dirname, '..', '..');
    const check = deps.cloudWorkflowFindings || (target => require('./toolkit-governance-conformance.cjs').cloudWorkflowFindings(target, toolkitRoot, deps.toolkitRoot ? { ...registryOptions, toolkitRoot } : registryOptions));
    return stalePinLines(check(state).filter(entry => entry.file && 'refreshable' in entry), copiesCommand(state.root, '--refresh-pr', deps));
  } catch { return []; }
}

// The copies command for one repository, by absolute path: the session's own Toolkit clone (`toolkitRoot`), else the installed one.
function copiesCommand(root, flag, { toolkitRoot = null, home } = {}) {
  const slashes = value => String(value).replace(/\\/g, '/');
  const args = `--repo ${quotedPath(slashes(root))} ${flag}`;
  if (toolkitRoot) return `node ${quotedPath(`${slashes(toolkitRoot)}/repo/scripts/toolkit-cloud-workflows.cjs`)} ${args}`;
  return require('./toolkit-user-state.cjs').scriptCommand('toolkit-cloud-workflows.cjs', args, home ? { userHome: home } : {});
}

// How each row's state reads in the line.
const COPY_STATE_WORDS = Object.freeze({ missing: 'missing', edited: 'edited by hand', outdated: 'older copy', retired: 'retired, to remove' });

// The refresh command only when it moves every copy forward (each pinned copy's commit is already in
// this computer's Toolkit checkout, which is on main). Otherwise a refresh from here would roll a newer
// copy back, so the line asks for the checkout to be updated first and names no refresh. The
// controller acts this session without asking: the refresh only opens or updates a pull request,
// which lands under the task auto-merge switch once its copy proof and checks pass (--land-refresh).
function stalePinLines(rows, refresh) {
  if (!rows.length) return [];
  const list = entries => entries.map(entry => entry.file).join(', ');
  const verb = entries => (entries.length === 1 ? 'is' : 'are');
  const command = `\`${refresh}\`, alone`;
  if (rows.every(entry => entry.refreshable === true)) {
    const pinned = rows.filter(entry => entry.pinned);
    const named = rows.map(entry => `${entry.file}${COPY_STATE_WORDS[entry.state] ? ` (${COPY_STATE_WORDS[entry.state]})` : ''}`).join(', ');
    return [`⚠️ Stale Toolkit copies: a refresh would change ${named}${pinned.length ? `; ${list(pinned)} ${verb(pinned)} pinned to one older Toolkit commit, so this repository's cloud sweep and checks still run that older code and miss every fix since` : ''}. Controller: this session, without asking, update the Toolkit checkout to the latest main, then run ${command}; it opens or updates one pull request, which the controller lands once green where task auto-merge is on (\`--land-refresh\` says when and prints the bold line that ends the owner's message), else the owner merges it.`];
  }
  const head = rows.find(entry => entry.head)?.head;
  const at = head ? ` (${head.slice(0, 7)})` : '';
  // On main but shallow: fetching the rest of its history settles it, not updating the checkout.
  const shallow = rows.filter(entry => entry.refreshable === 'shallow');
  if (rows.every(entry => entry.refreshable === true || entry.refreshable === 'shallow')) return [`⚠️ Toolkit checkout shallow: ${list(shallow)} ${verb(shallow)} made by a Toolkit commit that this computer's Toolkit checkout${at} cannot reach, because it is a shallow clone whose history may stop before that commit. Controller: this session, without asking, run \`git fetch --unshallow origin\` in the Toolkit checkout, then run ${command}; it opens or updates one pull request, which the controller lands once green where task auto-merge is on (\`--land-refresh\` says when and prints the bold line that ends the owner's message), else the owner merges it, or says what else it needs.`];
  const behind = rows.filter(entry => entry.refreshable !== true && entry.refreshable !== 'shallow' && entry.pin);
  const why = behind.length ? `does not contain the Toolkit commit that made ${list(behind)}, or is not on main, so a refresh from it would roll ${behind.length === 1 ? 'that copy' : 'those copies'} back` : 'is not on main, so a refresh cannot run from it';
  return [`⚠️ Toolkit checkout behind: this computer's Toolkit checkout${at} ${why}. Controller: update the Toolkit checkout to the latest main before any refresh here; the next session start then says whether the copies are stale.`];
}

// Why governance could not be checked, as fixed words (toolkit-governance-binding.cjs refreshCause):
// a failure that holds governed effects (not a transient one), this start's own first, then the one
// this computer's cache recorded; else this start's own failed refresh, else the recorded failure, else
// the identity read's code. A passing failure of this start, or 'offline' (no read at all), never hides
// a recorded failure that holds. Nothing from git's output, the environment or a path is ever shown.
function causeOf(state, refresh = null) {
  const own = refresh && typeof refresh === 'object' && refresh.refreshed === false && refresh.error !== 'not-applicable' ? refresh.error : null;
  const recorded = state?.merged?.refresh_error || null;
  const holds = code => (code && !bindingCache.transientRefreshError(code) ? code : null);
  return bindingCache.refreshCause((own !== 'offline' && holds(own)) || holds(recorded) || own || recorded || state?.error_code || null);
}
const PROPOSAL_CAUSE = 'the open governance proposal on GitHub could not be checked';
function unavailableText(cause) {
  return `Toolkit: couldn't check governance (${cause}). Continue with the global rules; no governance effects or standing task auto-merge until it can be checked.`;
}

// Where the ENABLED line says the governed rules are: in the same text, or with the chat's message.
const RULES_BELOW = 'the Toolkit-governed rules below';
const RULES_WITH_MESSAGE = 'the Toolkit-governed rules, which Toolkit adds to the first message after a chat starts or resumes';
function decidedLine(state, refresh = null, rulesAre = RULES_BELOW) {
  if (state.notes?.includes('could-not-check-governance')) return `Toolkit: couldn't check governance (${causeOf(state, refresh)}). The last repository decision was ${state.state.toLowerCase()}. Ordinary work continues without governance effects or standing task auto-merge until it can be checked.`;
  if (state.rule === 'M2' && state.notes?.includes('merged-binding-stale')) return 'Toolkit: the last repository decision was disabled, read over 24 hours ago. Ordinary work continues without governance effects or standing task auto-merge until it can be checked.';
  if (state.rule === 'S1') return "Toolkit governance: DISABLED here: this repository is an evidence store (agent-managed, not governed). Follow the global rules and the evidence-store line of the Toolkit-governed rules (repo/contracts/agent-rules/toolkit-governed-rules.md in the installed Toolkit).";
  if (state.rule === 'R1s') return "Toolkit governance: DISABLED here: this repository is a scratch clone in another repository's ignored .tmp folder (not governed). Follow the global rules, coding gates included.";
  if (state.rule === 'R1') return 'Toolkit governance: DISABLED automatically (this folder is not a git repository, so there is no GitHub governance). Follow the global rules, coding gates included.';
  if (state.rule === 'R8') return `Toolkit governance: DISABLED automatically (it ${whereText(state)}, so GitHub governance cannot run here). Follow the global rules, coding gates included; any TOOLKIT-GOVERNED-RULES block in AGENTS.md does not apply.`;
  if (state.rule === 'E1') return `Toolkit governance: ERROR for this repository: ${governance.unreadableRepositoryText(state.reason)}, so governance cannot be read here. \`git status\` names what it cannot read; restore that file from a good copy (a backup, or a fresh clone's). Follow the global rules, coding gates included; ordinary work continues, but programme records, gate admission and finality hold until git can read it. Never treat this as ENABLED or as DISABLED.`;
  if (state.state === 'ERROR' && state.reason === 'toolkit-too-old') return `Toolkit governance: ERROR for this repository: it needs Toolkit ${state.merged?.min_toolkit} or later, and this copy is older, so it cannot give this session the governed rules. Update Toolkit (setup toolkit). Follow the global rules, coding gates included; ordinary work continues, but programme records, gate admission and finality hold until Toolkit is updated.`;
  if (state.state === 'ERROR') return 'Toolkit governance: ERROR for this repository (the programme binding merged on the default branch cannot be used). Follow the global rules, coding gates included; ordinary work continues, but programme records, gate admission and finality hold until a pull request fixes the binding. Never treat this as ENABLED or as DISABLED.';
  if (state.state === 'DISABLED') return 'Toolkit governance: DISABLED for this repository (no GitHub governance). Follow the global rules, coding gates included; any TOOLKIT-GOVERNED-RULES block in AGENTS.md does not apply.';
  const enabled = `Toolkit governance: ENABLED for this repository. Follow the global rules, coding gates included, and ${rulesAre} (GitHub governance: records and evidence).`;
  if (state.governed_effects_hold) return `${enabled} The binding merged on the default branch was last read over 24 hours ago, so programme records, gate admission and finality hold until it is read again online.`;
  if (!state.notes?.includes('last-refresh-failed')) return enabled;
  // This start's own passing failure is the newest; else the one recorded.
  const own = refresh && typeof refresh === 'object' && refresh.refreshed === false && bindingCache.transientRefreshError(refresh.error) ? refresh.error : null;
  return `${enabled} ${governance.lastRefreshFailedText(state, new Date(), own)}`;
}

// The governed rules as this Toolkit copy ships them (repo/contracts/agent-rules/toolkit-governed-rules.md, read by
// toolkit-governed-rules-file.cjs), tagged with its version. They win over any older copy a repository still carries in
// AGENTS.md. The reader loads here, not with the gate: when it cannot, only the rules are lost, and REPAIR says so.
const REPAIR = 'Run `setup toolkit` to repair the plugin; until then hold programme records, gate admission and finality.';
function fromRulesFile(ask, otherwise) { try { return ask(require('./toolkit-governed-rules-file.cjs')); } catch { return otherwise; } }
function governedRules() {
  return governedRulesCopy()?.text || `Toolkit could not read its governed rules, so this session has none. ${stepWithoutRules()}`;
}

// The governed rules of `copy` (governedRulesCopy) after the line of an ENABLED repository's `state`, for an
// entry point that gives them with a message instead of at the session start.
function rulesText(state, copy) { return `${decidedLine(state)}\n\n${copy.text}`; }

// This copy's governed rules as one read: { version, key, text }, or null when they cannot be read
// (nothing would replace a chat's rules). `key` (version and a hash of the rules) tells two copies apart,
// an edit with no version bump included; the prompt hook compares it with a chat's (toolkit-session-rules.cjs).
function governedRulesCopy() { return fromRulesFile(file => file.rulesCopy(), null); }
// What a chat that did not get them does, and what `toolkit governance status` says of the rules in `file`.
function stepWithoutRules(fault) { return fromRulesFile(reader => reader.stepWithoutRules(fault), REPAIR); }
function rulesStatus(file) {
  return fromRulesFile(reader => reader.statusLine(file), { wrong: 'not checked', line: `Governed rules: this Toolkit copy could not check its governed rules file. ${REPAIR}` });
}

// ---- cloud sessions --------------------------------------------------------------------------

// A cloud session (a Claude Projects thread included) may start outside any repository, with each
// cloned repository a direct child of its start folder (/home/user/<repo>). The repositories it can
// work in are the start folder's own repository, or else those direct children, at most
// CLOUD_SCAN_LIMIT of them; a deeper clone, or one past the limit, is not seen (an accepted gap: CI
// stays the backstop). Hidden folders are skipped.
const CLOUD_SCAN_LIMIT = 16;
// States the session line words through the gate's verdict on a computer; a cloud session is never
// asked the governance question.
const CLOUD_UNDECIDED = 'Toolkit governance: not decided yet, so this repository counts as off. Follow the global rules, coding gates included; a cloud session is not asked the governance question.';
function cloudRepositories(cwd) {
  const start = path.resolve(typeof cwd === 'string' && cwd ? cwd : process.cwd());
  const own = governance.findGitRoot(start);
  if (own) return { roots: [own], inside: true };
  const roots = [];
  let names = [];
  try { names = fs.readdirSync(start, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name).sort(); } catch { names = []; }
  for (const name of names) {
    if (roots.length >= CLOUD_SCAN_LIMIT) break;
    const folder = path.join(start, name);
    if (fs.existsSync(path.join(folder, '.git'))) roots.push(folder);
  }
  return { roots, inside: false };
}

// The cloud session-start text: null when the start folder holds no repository. Each ENABLED
// repository's line also carries its stale-copy line (staleCopyLines), as on a computer. Each child
// repository's merged binding is refreshed first (the start folder's own repository was refreshed by
// startSession, whose result the hook passes as `refresh`), all before any is judged, so an evidence
// store is seen as one whatever its order. The children are read side by side, each with the whole
// deadline (toolkit-governance-refresh.cjs), so one slow read never spends the others' time; a line
// that could not check governance names its own read's cause. `refreshBinding` (tests) reads them one
// after another instead.
// The repository a folder holds, or null when its origin cannot be read (folders of one repository
// share one cloud read).
function repositoryIdOf(root) {
  try {
    const identity = governance.readIdentity(root);
    return identity && identity.valid && identity.repository_id ? identity.repository_id : null;
  } catch { return null; }
}

// Each repository's decision comes from the binding merged on its default branch, as on a computer.
// The governed rules are given once, naming the repositories they bind. The whole text stays within
// `limit` (the hook passes what its own cloud line leaves of the host's limit): from the last
// repository up, a state line first shrinks to its short form, so the rules and every repository
// they bind are always seen in full.
function cloudSessionText(cwd, { registryOptions = {}, refreshBinding = null, deadline = Date.now() + 6000, limit = SESSION_TEXT_LIMIT, staleCopies = null, refresh = null, refreshWorker = undefined } = {}) {
  const { roots, inside } = cloudRepositories(cwd);
  if (!roots.length) return null;
  let refreshed = new Map(inside ? [[roots[0], refresh]] : []);
  if (!inside && refreshBinding) for (const root of roots) {
    try { refreshed.set(root, refreshBinding(root, { deadline })); } catch { /* offline keeps the last read */ }
  } else if (!inside) {
    try { refreshed = require('./toolkit-governance-refresh.cjs').refreshAll(roots, { registryOptions, deadline, module: refreshWorker, repositoryOf: repositoryIdOf }); } catch { /* offline keeps the last read */ }
  }
  const lines = [];
  const enabled = [];
  // A Toolkit clone in the session renders the stale-copy check; otherwise the plugin copy finds the
  // managed checkout, and with none the check is skipped (the cloud sweep's CLOUD_LAYOUT_STALE
  // finding still reaches the controller).
  const workflows = require('./toolkit-cloud-workflows.cjs');
  const clone = roots.find(root => { try { return workflows.isToolkitCheckout(root) && workflows.isToolkitClone(root); } catch { return false; } });
  for (const root of roots) {
    let state;
    try { state = governance.governanceState(root, registryOptions); } catch { state = { state: 'UNAVAILABLE', notes: ['could-not-check-governance'] }; }
    const name = state.repository || path.basename(root);
    if (state.state === 'ENABLED') enabled.push(name);
    const stale = state.state === 'ENABLED' && Date.now() < deadline ? (staleCopies || (target => staleCopyLines(target, registryOptions, clone ? { toolkitRoot: clone } : {})))({ ...state, root }) : [];
    const own = refreshed.get(root) || null;
    const text = state.state === 'UNDECIDED' ? CLOUD_UNDECIDED : state.state === 'UNAVAILABLE' ? unavailableText(causeOf(state, own)) : decidedLine(state, own);
    lines.push({
      full: `- ${name}: ${text}${stale.map(line => `\n  ${line}`).join('')}`,
      // With many repositories the copy list gives way first: one short pointer to the read-only list.
      middle: stale.length ? `- ${name}: ${text}\n  ⚠️ Toolkit copies here need a refresh (list left out to fit): \`${copiesCommand(root, '--check', { toolkitRoot: clone })}\`, alone, lists them; then act on it this session, without asking.` : null,
      short: `- ${name}: ${shortState(state, own)}`,
    });
  }
  const rules = enabled.length ? `\n\nThe Toolkit-governed rules below bind only ${enabled.join(', ')}.\n\n${governedRules()}` : '';
  return fitLines(lines, (kept, leftOut) => {
    const shortened = kept.length < lines.length || kept.some((line, index) => line !== lines[index].full);
    const note = shortened ? `\n(Shortened to keep this text within the host's session-start limit${leftOut ? `; ${leftOut} more repositor${leftOut === 1 ? 'y' : 'ies'} left out` : ''}. Run toolkit-governance.cjs status in a repository for its full state${enabled.length ? '; the rules below bind every repository they name' : ''}.)` : '';
    return `Repositories in this session:\n${kept.join('\n')}${note}${rules}`;
  }, limit);
}

// One repository's state in a few words, for a cloud line that had to shrink.
function shortState(state, refresh = null) {
  if (state.state === 'UNAVAILABLE') return `could not check governance (${causeOf(state, refresh)})`;
  if (state.notes?.includes('could-not-check-governance')) return `could not check governance (${causeOf(state, refresh)}); last decision ${state.state.toLowerCase()}, governed effects hold`;
  if (state.rule === 'S1') return 'DISABLED (evidence store)';
  if (state.rule === 'E1') return `ERROR (${governance.unreadableRepositoryText(state.reason)}; governed effects hold)`;
  if (state.state === 'ENABLED') return state.governed_effects_hold ? 'ENABLED (binding read over 24 hours ago; governed effects hold)' : 'ENABLED';
  if (state.state === 'UNDECIDED') return 'not decided yet (counts as off)';
  return state.state === 'ERROR' ? 'ERROR (governed effects hold)' : 'DISABLED';
}

// ---- fail-closed fallbacks --------------------------------------------------------------------

// Used when the gate itself failed: inside a git repository (or when that cannot be told) it holds.
function insideRepository(cwd) {
  try { return governance.findGitRoot(typeof cwd === 'string' && cwd ? cwd : process.cwd()) !== null; } catch { return true; }
}

module.exports = Object.freeze({
  ANSWER,
  LATER_CONTEXT,
  decidedLine,
  FINDING_ACTIONS,
  HOST_SESSION_VARIABLE,
  LAUNCHER_MARKERS,
  normaliseHost,
  SessionEpochs,
  CONTINUATION_PARENT_UNMARKED,
  CONTINUATION_UNREADABLE,
  NOT_NOW_BASENAME,
  ReplyTickets,
  TICKETS_BASENAME,
  ANSWER_SCRIPT,
  ownerMessage,
  ownTyped,
  waitingQuestionLine,
  hasFrameMarkup,
  sessionIdOf,
  startSession,
  SESSIONS_FOLDER,
  MAX_SESSIONS,
  SESSION_MARK_KEEP_MS,
  MAX_SESSION_MARKS,
  answerCommand,
  RETIRED_HELD_BASENAME,
  NEVER_OWNER,
  NEVER_OWNER_SHORT,
  GovernanceGate,
  GovernanceGateError,
  PromptHold,
  ToolGate,
  insideRepository,
  sessionLine,
  cloudSessionText,
  governedRulesCopy,
  rulesStatus,
  stepWithoutRules,
  rulesText,
  staleCopyLines,
  SESSION_TEXT_LIMIT,
  terminalCommand,
  cardReply,
  QUESTION, QUESTION_TEXT,
  PickerNotes,
});
