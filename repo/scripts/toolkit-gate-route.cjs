#!/usr/bin/env node
'use strict';

// Gate route check. The failure it prevents: a Toolkit gate session (G0, G1, G2 or a design
// challenge) runs on a model or effort other than its stack-registry pin, and its plan, build or
// verdict counts anyway (15 November 2026: G2 reviews ran at medium effort against an xhigh pin, and
// their PASS verdicts boarded merge trains).
//
// A session is a gate when a Toolkit launcher set TOOLKIT_GATE_ROLE, or its brief (the session's
// first prompt; inside the host's spawn relay, only the relay's note) has a line
// `Gate: G0|G1|G2|G2 recheck|delta review|design challenge|none` (another value declares nothing, and
// outside a spawn relay the Route line below must be there too). A brief-declared gate also needs
//   Route: <profile> <member> <model>/<effort>
// naming its stack-registry pin (member: a role name in any case, DISCOVERY, BUILDER,
// DESIGN_CHALLENGE or REVIEWER for the profile's one reviewer, or a reviewer id; stamps name the
// registry's own member). Every gate runs on its pin: the old `Route override:` brief line is
// retired, so a brief that still carries one is refused and an old ` override=` stamp reads off-pin
// (a stale brief must not run off-pin on a citation checked only for shape). A G2 of a
// wording-only docs pull request may add `Review class: wording-only` and run at high on the pinned
// model; its stamp boards only a pull request whose every file is a LIGHT `.md` file.
//
// When the registry changes a pin it keeps the old one in its `retired` list with an `until` time. The
// failure it prevents: a Toolkit update that moves a pin (Opus 5.5 to 5.6, 22 Dec 2026) refuses every
// gate already running on the old pin at its next tool, so each one stops mid-build or mid-review. Until
// that time a session whose brief names the retired pin and that runs on it passes, and its stamp
// boards; the launch check accepts only today's pin, so a gate launched after the update starts on it.
//
// Proof, strongest first; a model's own answer about itself never counts:
//   host-verified      the host's record shows both: effort from the hook input's effort level or
//                      CLAUDE_EFFORT, model from the newest assistant entry the CLI wrote to the
//                      session transcript;
//   launcher-attested  the host shows at most one of them (the one it shows still has to match), so
//                      the brief's Route line, written from the model and effort the launch call
//                      passed, stands in;
//   UNVERIFIED         no proof from either side: a gate with no Route line, or a session that is not
//                      a declared gate.
//
// The stamp is one line: `Route: <proof> <model>/<effort> pin=<profile>/<member>` (plus
// `, self-check unavailable` when launcher-attested), or `Route: UNVERIFIED`.
// G0 plans, G1 reports and PR bodies, and G2 verdicts (the line after `Toolkit-G2:`) carry it. The
// governance hook refuses a declared gate's state-changing tools while it is off its pin (messaging
// tools stay open so it can report), refuses a verdict or a G1 pull request body whose stamp is not
// the session's own, and the merge train finder reads the stamps (stampStatus). A verdict is read
// only where the finder counts one, the first line of a published comment, so reads and quotes of
// verdict lines pass. A helper's call (agent_id) is not checked against the gate's pin: the agent hook
// checked its route when it started (it must be cheaper than the lead).
//
// Accepted gaps, written down as the hook design playbook asks: the brief is the launcher's text, so
// a brief that names no gate is not checked (the Projects skill requires the Gate line); a stamp is
// text, so a session the hook does not run in, or a body the hook cannot read (a shell variable, a
// file written in the same command), can carry any stamp (the finder trusts only the line, and RISKY
// pull requests need a verified or attested one); after /clear the transcript starts again without the brief; until the
// transcript has its first assistant entry only effort is checked; a gate launched after an update by a path
// the launch check does not see (a proposal started by id, a cloud start, a person's own chat) with a brief
// that still names a retired pin runs on it until that pin's `until` time. Two session-context shapes no host is
// recorded sending are read as they are, not refused: the bare `<session-context>` form with no nonce (no
// capture has shown it; a bare close the project instructions write can still leave their text after the
// host's context, and quoted relays around it can decide), and raw tags in a coordinator's note or a wake's
// message (Claude desktop escapes its notes and the cloud host its wake text; whether the cloud host escapes
// its notes is not yet recorded). If a host is seen sending either, the reader needs a new rule.
//
// One gate chat per job (toolkit-gate-chats.cjs): once a declared G0, G1 or G2 passes its route and stamp
// checks, Claude Code's reading of the call (a published verdict's head, a push's or new pull request's
// branch, a plan bind or an evidence save under a plan) goes to that policy module with this chat's id: the
// desktop app's session id where it sets one, else the hook's session id. Its notes (a record it could
// not read) come back in `notes`.
//
// Review format (the round cap, review-cap.cjs): a published verdict also carries `Lows: <n>` and
// `Mediums: <n>` and one `Finding:` line per finding in its header (the lines up to the first blank
// one), at any round, so the landing read can tell a fix round from rows. The failure it prevents: a
// verdict with no count lines, or findings only in prose, read as clean and boarded a train (PR 1817's
// PASS, 5 Dec 2026). Every Low's Finding line also says `then=row|fix|text` (#1030 S3, owner pick 2A,
// INT-TK421-1644): the landing reads an unmarked Low as a fix owed, so a forgotten mark would send a Low
// back to the builder that the reviewer meant as a row. A rare-untested Low marked then=row also carries
// its proof, or it is an Accepted line with its reason (#1467, INT-TK421-1807): each unproved row cost a
// build and a review. The same reader the landing uses (readBlock) decides; a quote ends a body typed in a
// shell command, so that header is read up to the first quote.
// Accepted gap, as for the stamp: a body the hook cannot read can carry any header, and the landing read
// refuses it there.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const transcriptHead = require('./toolkit-transcript-head.cjs');
const { briefFields, declaredGate, noteLines, passedOver, quotedLines } = require('./toolkit-gate-brief.cjs');

// The variables that hold a chat's session id in its own shell.
const SESSION_VARIABLES = ['CLAUDE_CODE_SESSION_ID', 'TOOLKIT_HOST_SESSION'];
// Loaded only to read the served route, so a broken tail reader cannot hide a readable brief from the
// agent hook, which reads the brief alone.
const transcriptTail = () => require('./toolkit-transcript-tail.cjs');

const REGISTRY_PATH = path.join(__dirname, '..', 'contracts', 'controller-kernel', 'stack-registry-v3.json');
const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
const ROLE_MEMBER = Object.freeze({ G0: 'DISCOVERY', G1: 'BUILDER', DESIGN_CHALLENGE: 'DESIGN_CHALLENGE' });
// The effort a G2 brief with `Review class: wording-only` may run at on the reviewer's pinned model;
// the merge train finder accepts its stamp only when every changed file is a LIGHT `.md` file.
const WORDING_EFFORT = 'high';
const TAIL_BYTES = 1024 * 1024;

// The stamp line. Groups: proof, model, effort, profile, member, retired override, self-check. The
// retired ` override=<ref>` tail is still read so an old stamp carrying it reads off-pin; dropping it
// from the pattern would read that stamp as missing, which a NORMAL pull request may board with.
const STAMP = /^Route: (host-verified|launcher-attested|UNVERIFIED)(?: ([A-Za-z0-9._-]+)\/(low|medium|high|xhigh|max) pin=([a-z0-9-]+)\/([A-Za-z0-9_-]+)( override=\S+?)?)?(, self-check unavailable)?[ \t]*$/;
const VERDICT = /Toolkit-G2: (?:PASS|FAIL) [0-9a-f]{40} tier=(?:LIGHT|NORMAL|RISKY)/;

function loadRegistry(file = REGISTRY_PATH) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

// The prefix a host model id carries before the registry spelling.
const HOST_PREFIX = 'claude-';

// Registry spelling of a host model id: `claude-opus-5-5[1m]` -> `opus-5.5`.
function registryModel(id) {
  if (typeof id !== 'string' || !id.trim()) return null;
  const bare = id.trim().toLowerCase().replace(/\[[^\]]*\]$/, '');
  return (bare.startsWith(HOST_PREFIX) ? bare.slice(HOST_PREFIX.length) : bare).replace(/-\d{8}$/, '').replace(/-(\d+)-(\d+)$/, '-$1.$2');
}

// The host model id a registry model is served as: registryModel's inverse.
const hostModelId = model => `${HOST_PREFIX}${model.replace(/-(\d+)\.(\d+)$/, '-$1-$2')}`;

const profileOf = (registry, profile) => registry && registry.profiles && Object.hasOwn(registry.profiles, profile) ? registry.profiles[profile] : null;

// A brief's member, as the registry names it: a role name in any case (DISCOVERY, BUILDER,
// DESIGN_CHALLENGE, or REVIEWER for the profile's one reviewer) or a reviewer id. { member } or
// { problem } when REVIEWER names more than one reviewer.
function resolveMember(registry, profile, member) {
  const role = member.toUpperCase();
  const stack = profileOf(registry, profile);
  if (role !== 'REVIEWER') return { member: Object.values(ROLE_MEMBER).includes(role) ? role : member };
  const ids = ((stack && stack.reviewers) || []).map(entry => entry.reviewer_id);
  if (ids.length > 1) return { problem: `${profile} has ${ids.length} reviewers (${ids.join(', ')}), so REVIEWER names none of them. Name the reviewer id this G2 is, such as \`Route: ${profile} ${ids[0]} ...\`.` };
  return { member: ids.length === 1 ? ids[0] : member };
}

// The members a profile's Route line can name, for a refusal.
function membersOf(registry, profile) {
  const stack = profileOf(registry, profile);
  if (!stack) return '';
  const ids = (stack.reviewers || []).map(entry => entry.reviewer_id);
  const roles = Object.keys(stack.routes || {}).filter(name => !name.endsWith('_HELPER'));
  return ` Its members: ${[...roles, ...(ids.length ? [`REVIEWER (${ids.join(', ')})`] : [])].join(', ')}.`;
}

// The pinned route of one member of a profile: { model, effort, reviewer } or null, read through the
// controller settings reader (toolkit-controller-settings.cjs gatePin), which decides a gate's pin:
// the registry's today. `settings` is that reader, or a stand-in for a test. Local reads only.
function pinFor(registry, profile, member, { settings = require('./toolkit-controller-settings.cjs') } = {}) {
  return settings.gatePin({ registry, profile, member });
}

// The host's session context: the real opening record's nonce form (toolkit-projects-cloud.cjs), whose
// closing tag repeats the opening nonce, and the bare form.
const CONTEXT_OPENING = /^\s*<session-context(?: nonce="([A-Za-z0-9]{8,128})")?>/;
const CONTEXT_TAG = '<session-context';
const NONCE_OPEN = '<session-context nonce="';
const NONCE_CLOSE = '</session-context nonce="';
const BARE_OPEN = '<session-context>';
const BARE_CLOSE = '</session-context>';

// The end of the nonce at `from` when it is followed by `">`: the whole run of letters and digits.
function nonceEnd(text, from) {
  let end = from;
  while (end < text.length && ((text[end] >= '0' && text[end] <= '9') || (text[end] >= 'A' && text[end] <= 'Z') || (text[end] >= 'a' && text[end] <= 'z'))) end++;
  return text.startsWith('">', end) ? end : -1;
}

// The closed session context blocks, left to right, as [start, end] pairs: from an opening (bare, or with
// a nonce of 8 to 128 letters and digits) to the first closing tag after it that repeats its nonce (or the
// first bare close). Openings inside a block are part of it; one that never closes is not a block. Read in
// linear time: every closing tag is listed once, and each list is walked forward only.
function contextBlocks(text) {
  const closes = new Map();
  for (let at = text.indexOf(NONCE_CLOSE); at >= 0; at = text.indexOf(NONCE_CLOSE, at + 1)) {
    const end = nonceEnd(text, at + NONCE_CLOSE.length);
    if (end < 0) continue;
    const nonce = text.slice(at + NONCE_CLOSE.length, end);
    if (!closes.has(nonce)) closes.set(nonce, { tags: [], next: 0 });
    closes.get(nonce).tags.push({ start: at, end: end + 2 });
  }
  const bare = { tags: [], next: 0 };
  for (let at = text.indexOf(BARE_CLOSE); at >= 0; at = text.indexOf(BARE_CLOSE, at + 1)) bare.tags.push({ start: at, end: at + BARE_CLOSE.length });
  // The first close in a list at or after `from`.
  const firstFrom = (list, from) => {
    while (list.next < list.tags.length && list.tags[list.next].start < from) list.next++;
    return list.tags[list.next] || null;
  };
  const blocks = [];
  for (let at = text.indexOf(CONTEXT_TAG); at >= 0;) {
    let close = null;
    if (text.startsWith(BARE_OPEN, at)) close = firstFrom(bare, at + BARE_OPEN.length);
    else if (text.startsWith(NONCE_OPEN, at)) {
      const end = nonceEnd(text, at + NONCE_OPEN.length);
      const length = end - at - NONCE_OPEN.length;
      const list = end >= 0 && length >= 8 && length <= 128 ? closes.get(text.slice(at + NONCE_OPEN.length, end)) : null;
      close = list ? firstFrom(list, end + 2) : null;
    }
    if (close) blocks.push([at, close.end]);
    at = text.indexOf(CONTEXT_TAG, close ? close.end : at + 1);
  }
  return blocks;
}

// The host's own session context: the closed blocks the message opens with (only white space before each).
// The first ends at the first close that matches its opening, so at or before the host's own close. A later
// one (project instructions that close the context early and reopen it) is skipped only while no bare
// close lies inside it before its own close: in the bare form the host writes its own bare close before
// its relay, so a block that runs over the host's relay holds that close and stops the run; note text can
// add a bare close (which only stops the run sooner) but never remove the host's. The next bare close is
// searched forward only, so the run is read once.
function leadingContexts(text, blocks) {
  const out = [];
  let from = 0;
  let bareAt = -1;
  for (const block of blocks) {
    if (text.slice(from, block[0]).trim()) break;
    if (out.length) {
      if (bareAt >= 0 && bareAt < block[0]) bareAt = -1;
      if (bareAt < 0) { bareAt = text.indexOf(BARE_CLOSE, block[0]); if (bareAt < 0) bareAt = text.length; }
      if (bareAt + BARE_CLOSE.length < block[1]) break;
    }
    out.push(block);
    from = block[1];
  }
  return out;
}

// The host's session context blocks an opening starts with, as parseBrief reads them. Exported so a
// read-only reporter (toolkit-opening-outline.cjs) uses this rule, not a copy of it.
const hostContexts = text => leadingContexts(text, contextBlocks(text));

// A text with its closed session context blocks removed.
function withoutContexts(text) {
  let out = '';
  let from = 0;
  for (const [start, end] of contextBlocks(text)) { out += text.slice(from, start); from = end; }
  return out + text.slice(from);
}

// The `reason="spawn"` attribute of an opening tag, tested on the tag's attribute text alone: a whole
// attribute (never `data-reason`), so no tag is read with a backtracking pattern.
const SPAWN_REASON = /(?:^|\s)reason="spawn"(?=\s|\/|$)/;

// The first spawn relay, read in linear time: the first `<relay>` opening tag with the spawn reason,
// then the first `<note>` after it and the first `</note>` after that. { index, end, note } or null.
// A tag that does not carry the reason is skipped whole: a `<relay` inside it ends at the same `>`, so
// its attributes are a part of the skipped tag's. `skip` lists [start, end] blocks, left to right, whose
// relays are not read (closed session context blocks).
function spawnRelay(text, skip = []) {
  let block = 0;
  for (let from = 0; ;) {
    const at = text.indexOf('<relay', from);
    if (at < 0) return null;
    while (block < skip.length && skip[block][1] <= at) block++;
    if (block < skip.length && skip[block][0] <= at) { from = skip[block][1]; continue; }
    if (/\w/.test(text.charAt(at + '<relay'.length))) { from = at + '<relay'.length; continue; }
    const tagEnd = text.indexOf('>', at);
    if (tagEnd < 0) return null;
    if (SPAWN_REASON.test(text.slice(at + '<relay'.length, tagEnd))) {
      const open = text.indexOf('<note>', tagEnd);
      const close = open < 0 ? -1 : text.indexOf('</note>', open + '<note>'.length);
      return close < 0 ? null : { index: at, end: close + '</note>'.length, note: text.slice(open + '<note>'.length, close) };
    }
    from = tagEnd + 1;
  }
}

// A note with every relay it quotes removed: each `<relay>` opening tag through the first `</relay>`
// after it, left to right, in linear time (each removal resumes after the close it found).
function withoutRelays(text) {
  let out = '';
  let from = 0;
  for (let at = text.indexOf('<relay'); at >= 0; at = text.indexOf('<relay', at + 1)) {
    if (/\w/.test(text.charAt(at + '<relay'.length))) continue;
    const tagEnd = text.indexOf('>', at);
    const close = tagEnd < 0 ? -1 : text.indexOf('</relay>', tagEnd);
    if (close < 0) break;
    out += text.slice(from, at);
    from = close + '</relay>'.length;
    at = from - 1;
  }
  return out + text.slice(from);
}

// The host's own spawn wake, which a cloud Projects thread's opening message puts between the session
// context and the spawn relay: one closed block, the only text left there. Read in linear time: the
// opening tag's attributes are tested apart, and the close is found once.
function isSpawnWake(text) {
  const open = /^<wake\b([^>]*)>/.exec(text);
  if (!open || !SPAWN_REASON.test(open[1])) return false;
  const close = text.indexOf('</wake>', open[0].length);
  return close >= 0 && text.slice(close + '</wake>'.length).trim() === '';
}

// The text before a spawn relay that is not the host's own. The openings hosts send today (session logs
// on this computer and a cloud Projects thread's own transcript, 15 November 2026) come in three shapes:
//   - a Claude desktop spawn: the relay, with reason="spawn" on it, is the whole message (426 openings,
//     20 October to 4 December 2026), its note HTML-escaped (no raw `<` in any);
//   - a Claude desktop side session: system-reminder blocks, the launcher's `Background (from the session
//     that started this one):`, then `Task:`, with no relay and no session context (610 openings,
//     16 October to 7 December 2026), read as a plain brief;
//   - a cloud Projects spawn: the nonce session context, one spawn wake (its message text escaped), then
//     the spawn relay.
// A context block left open
// before the relay (the host always closes its own, and Projects treats an unclosed one as untrusted)
// is context too, so lines in it never decide a gate; a block that closes after the relay holds the
// relay, which is quoted.
function beforeRelay(text, at) {
  const rest = withoutContexts(text.slice(0, at));
  const opening = CONTEXT_OPENING.exec(rest);
  if (opening && !text.includes(opening[1] ? `</session-context nonce="${opening[1]}">` : '</session-context>', at)) return '';
  const kept = rest.trim();
  return isSpawnWake(kept) ? '' : kept;
}

// The Gate, Route and Assignment lines of a brief, and the retired Route override line's text (kept
// only so the check can refuse it). Each is the first such line; the Assignment line is kept as
// written, for the launch check.
// `opening: false` for a launcher's brief (start_session background and prompt): no host context or relay opens
// it, and the started session reads it after the host's own lines, so a session-context tag or a spawn relay at
// its start is text.
function parseBrief(text, { opening = true } = {}) {
  const out = { ...briefFields([]), relay: false };
  if (typeof text !== 'string') return out;
  // The host puts its own relay after the session context it opens the message with, so a spawn relay
  // written inside that context (project instructions, a shared file) is never the opening's relay.
  const leading = opening ? hostContexts(text) : [];
  let spawn = spawnRelay(text, leading), next;
  // No host relay (a cloud Projects thread a mention or a person opens, a desktop side session, a plain
  // prompt): the session context is the host's and never a brief, so only the text after it is read. A
  // context opener left at its start (one the host never closed, or a block the leading run does not take)
  // declares nothing.
  if (!spawn) {
    const rest = text.slice(leading.length ? leading[leading.length - 1][1] : 0);
    if (opening && CONTEXT_OPENING.test(rest)) return out;
    return { ...out, ...briefFields(rest.split(/\r?\n/)) };
  }
  // A genuine Projects spawn relay: nothing but the host's session context comes before it. Then only the
  // coordinator's note decides, read from <note> to the last </note>, with any relay it quotes removed, so
  // no Gate or Route line quoted in the note, after the relay or in the session context (project
  // instructions included) can change the gate. A launcher's brief never holds the host's relay: the started
  // session reads it after the host's own lines, so there the relay is quoted. The host sets its tag in by nothing.
  if (opening && !/^ {4}$|\t$/.test(text.slice(Math.max(0, spawn.index - 4), spawn.index)) && !beforeRelay(text, spawn.index)) {
    const open = text.indexOf('<note>', spawn.index) + '<note>'.length;
    const note = withoutRelays(text.slice(open, text.lastIndexOf('</note>')));
    return { ...out, ...briefFields(noteLines(note)), relay: true };
  }
  // Any other relay that stands quoted for certain is passed over, as its lines are. What stands behind it may be set in as a note is.
  const page = withoutContexts(text).replaceAll('<note>', '<note>\n'), marks = quotedLines(page.split(/\r?\n/)), skip = [];
  while ((next = spawnRelay(page, skip)) && marks[page.slice(0, next.index).split('\n').length - 1]) skip.push([next.index, next.end]);
  const end = (skip.length && /^[\s\S]*<\/relay>(?:\s*(?:`{3,}|~{3,}|-->))?[^\n]*/.exec(page)?.[0].length) || 0;
  if (skip.length && !next) return { ...out, ...briefFields([...page.slice(0, end).split(/\r?\n/), ...noteLines(page.slice(end))]) };
  if (skip.length) [text, spawn] = [page, next];
  // Otherwise the message is a brief that quotes a relay: a brief that declares a gate itself (a Gate line
  // naming one, with a Route line) is read as written, without the quoted relay; else the relay's note.
  const after = text.slice(spawn.end).replace(/^[\s\S]*?<\/relay>/, '');
  const own = briefFields(withoutContexts(`${text.slice(0, spawn.index)}\n${after}`).split(/\r?\n/));
  if (typeof own.gate === 'string' && own.gate !== 'none' && own.route !== null) return { ...out, ...own };
  const quoted = briefFields(noteLines(spawn.note));
  if (skip.length) quoted.quoted = [...new Set([...own.quoted, ...quoted.quoted])];
  // A brief whose own Gate line names a gate but has no Route line keeps it when the quoted note declares
  // no gate: no gate either way, and the launch check still asks for the Route line.
  if (typeof own.gate === 'string' && own.gate !== 'none' && !declaredGate({ ...quoted, relay: true })) return { ...out, ...own };
  return { ...out, ...quoted, relay: true };
}

function entryText(entry) {
  const content = entry && entry.message && entry.message.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.some(part => part && part.type === 'tool_result')) return null;
  const text = content.filter(part => part && part.type === 'text').map(part => part.text).join('\n');
  return text || null;
}

// { brief, model, effort } from a transcript: the first prompt's text, and the model and effort the
// CLI wrote on the newest assistant entry. Missing parts are null, never guessed. `parts` skips a
// part a caller does not need yet.
function readTranscript(file, parts = { brief: true, served: true }) {
  const out = { brief: null, model: null, effort: null };
  try { fs.statSync(file); } catch { return out; }
  if (parts.brief) out.brief = entryText(transcriptHead.firstUserEntry(file, entry => entryText(entry) !== null));
  if (!parts.served) return out;
  const tail = transcriptTail();
  return { ...out, ...tail.servedRoute(tail.readTail(file, TAIL_BYTES)?.entries) };
}

// Whether any prompt came after the brief: a later main-thread user entry with text (a message, another
// session's go-ahead, a continued-conversation summary), or a message that came while the gate was still
// in its turn, which the app writes as a `queued_command` attachment (a background task's own notice, kept
// the same way, is no message). Read only on a refusal. Anything it cannot tell (a brief entry with no id,
// a transcript longer than the head read) counts as a later prompt.
function promptAfterBrief(file) {
  // A failed read (a file the host holds open) must never escape: the caller is about to refuse, and an
  // error thrown here would turn that refusal into an allow.
  try {
    const prompt = entry => entryText(entry) !== null;
    const brief = transcriptHead.firstUserEntry(file, prompt);
    if (!brief || typeof brief.uuid !== 'string' || !brief.uuid) return true;
    if (transcriptHead.firstUserEntry(file, entry => prompt(entry) && entry.uuid !== brief.uuid)) return true;
    const queued = entry => entry.type === 'attachment' && !entry.isSidechain && entry.attachment?.type === 'queued_command' && entry.attachment.commandMode !== 'task-notification';
    if (transcriptHead.firstEntry(file, queued)) return true;
    return fs.statSync(file).size > transcriptHead.HEAD_BYTES;
  } catch { return true; }
}

const refuse = (gate, reason) => ({ gate, deny: `Toolkit gate route check: ${reason}` });

// The earlier pins of a member that still count at `now`: the registry's `retired` entries whose `until`
// has not passed. An entry with an unreadable time never counts.
const activeRetired = (pinned, now) => (pinned.retired || []).filter(entry => Number.isFinite(entry.until) && now < entry.until);

// A gate brief's Route line read against the stack registry: { problem } saying what is wrong and the
// fix, or { pin: { profile, member, model, effort }, registry } for the route the gate must run on.
// The session's own route check (evaluate) and the Claude Code launch check
// (toolkit-claude-gate-launch-hook.cjs) both call it, so a brief refused at launch is the brief the
// started session would refuse. The registry loads only once the lines are well formed.
// `retired: true` (the session's own check only) also accepts a Route line naming one of the member's
// retired pins until its `until` time, as `pin` with `retired: true`: a gate started before the registry
// changed its pin finishes on the route it was started on (gate rules: a newer registry never changes an
// active run), while the launch check, which leaves it false, starts every new gate on today's pin.
function checkBriefRoute(registry, gate, brief, { settings, retired = false, now = Date.now() } = {}) {
  if (brief.override !== null) return { problem: `the brief's Route override line "${brief.override}" is retired: every gate runs on its stack-registry pin. Launch it again without that line, on the pin.` };
  if (!brief.route) return { problem: `this ${gate} brief has no Route line, so nothing says which pin to check. Launch it again with one line \`Route: <profile> <member> <model>/<effort>\` copied from the stack registry, with model and effort pinned in the launch call.` };
  if (brief.route.malformed !== undefined) return { problem: `the brief's Route line "${brief.route.malformed}" is not \`Route: <profile> <member> <model>/<effort>\`. Launch it again with that line.` };
  registry = registry || loadRegistry();
  const { profile } = brief.route;
  const named = resolveMember(registry, profile, brief.route.member);
  if (named.problem) return { problem: named.problem };
  const { member } = named;
  const pinned = pinFor(registry, profile, member, settings ? { settings } : {});
  if (!pinned) return { problem: `the stack registry has no route ${profile}/${brief.route.member}.${membersOf(registry, profile)} Launch again with \`Route: <profile> <member> <model>/<effort>\` naming one of them.` };
  if (gate === 'G2' ? !pinned.reviewer : pinned.reviewer || ROLE_MEMBER[gate] !== member) return { problem: `${profile}/${member} is not the ${gate} route${gate === 'G2' ? ' (a G2 names a reviewer id)' : ` (${ROLE_MEMBER[gate]})`}. Launch it again on the right route.` };
  // Today's pin first, then each retired pin that still counts.
  const pins = [{ model: pinned.model, effort: pinned.effort }, ...(retired ? activeRetired(pinned, now).map(entry => ({ model: entry.model, effort: entry.effort, retired: true })) : [])];
  const flag = candidate => (candidate.retired ? { retired: true } : {});
  if (gate === 'G2' && brief.wording) {
    const wording = pins.find(candidate => brief.route.model === candidate.model && brief.route.effort === WORDING_EFFORT);
    if (wording) return { pin: { profile, member, model: wording.model, effort: WORDING_EFFORT, ...flag(wording) }, registry };
  }
  const found = pins.find(candidate => brief.route.model === candidate.model && brief.route.effort === candidate.effort);
  if (!found) {
    return { problem: `the brief's Route line asks for ${brief.route.model}/${brief.route.effort}, but the ${profile}/${member} pin is ${pinned.model}/${pinned.effort}. Launch it again on the pin.` };
  }
  return { pin: { profile, member, model: found.model, effort: found.effort, ...flag(found) }, registry };
}

// The session's route decision: { gate: null, stamp: 'Route: UNVERIFIED' } for a session that is not
// a gate; { gate, deny } for one that must not run; { gate, stamp, proof, pin } for one on its route.
function evaluate({ input = {}, environment = process.env, registry, transcript, settings, now = Date.now() } = {}) {
  const file = typeof input.transcript_path === 'string' && input.transcript_path ? input.transcript_path : null;
  // The brief first; the served route only once the session is a gate.
  let read = transcript || (file ? readTranscript(file, { brief: true, served: false }) : { brief: null, model: null, effort: null });
  const brief = parseBrief(read.brief);
  const marked = ['G0', 'G1', 'G2'].includes(environment.TOOLKIT_GATE_ROLE) ? environment.TOOLKIT_GATE_ROLE : null;
  let gate = declaredGate(brief);
  if (marked && gate && marked !== gate) return refuse(marked, `the launcher marked this session ${marked} but its brief says Gate: ${gate}. Launch it again with one role.`);
  gate = marked || gate;
  // The lines passed over as quoted, but for the Job line, which GateChats.judge tells.
  const over = brief.quoted.filter(name => name !== 'Job');
  if (!gate) {
    const lost = (over.includes('Gate') || (typeof brief.gate === 'string' && brief.gate !== 'none')) && (over.includes('Route') || brief.relay || brief.route);
    return { gate: null, stamp: 'Route: UNVERIFIED', ...(lost ? { brief: { over: brief.quoted } } : {}) };
  }
  const job = { job: brief.job, jobQuoted: brief.quoted.includes('Job'), assignment: brief.assignment, over };
  if (brief.override === null && !brief.route && marked && !brief.gate) return { gate, stamp: 'Route: UNVERIFIED', brief: job };
  const checked = checkBriefRoute(registry, gate, brief, { settings, retired: true, now });
  if (checked.problem) return refuse(gate, checked.problem);
  registry = checked.registry;
  const { profile, member } = checked.pin;
  const pin = { model: checked.pin.model, effort: checked.pin.effort };
  const level = input.effort && typeof input.effort === 'object' ? input.effort.level : null;
  // A helper's call (the host sets agent_id inside a subagent) carries the gate's transcript but runs
  // on the helper's own route, which the agent hook checked when it started (cheaper than the lead;
  // owner decision on #1466), so it is never held to the gate's pin. The gate could start one only
  // while on its own pin, since an off-pin gate's Agent call is refused.
  if (typeof input.agent_id === 'string' && input.agent_id) return { gate, helper: true, stamp: null, brief: job };
  if (!transcript && file) read = { ...read, ...readTranscript(file, { brief: false, served: true }), brief: read.brief };
  const effort = [level, environment.CLAUDE_EFFORT, read.effort].find(value => EFFORTS.includes(value)) || null;
  const model = read.model ? registryModel(read.model) : (typeof input.model === 'string' ? registryModel(input.model) : null);
  const wrong = [effort && effort !== pin.effort ? `effort ${effort}` : null, model && model !== registryModel(pin.model) ? `model ${model}` : null].filter(Boolean);
  // A parked gate (host contract, Parked reviewer) starts at its starter's effort, below its pin, with its
  // first turn held to READY; until a second prompt (its go-ahead) arrives it is told to reply READY and
  // wait, not to ask for a fresh launch (70 such refusals 9-13 Dec). Still a refusal; a wrong model, an
  // effort above the pin or any later turn keeps the fresh-launch text.
  const below = effort && EFFORTS.indexOf(effort) < EFFORTS.indexOf(pin.effort);
  if (wrong.length === 1 && below && brief.held && file && !promptAfterBrief(file)) {
    return refuse(gate, `this ${gate} is parked below its ${pin.model}/${pin.effort} pin (${profile}/${member}), at effort ${effort}: reply only READY and wait for the go-ahead; the controller raises your effort first.`);
  }
  if (wrong.length) return refuse(gate, `this ${gate} runs on ${wrong.join(' and ')}, but its route is ${pin.model}/${pin.effort} (${profile}/${member}). Stop here and ask for a fresh launch with model and effort set explicitly; you may still report this.`);
  const proof = effort && model ? 'host-verified' : 'launcher-attested';
  const stamp = `Route: ${proof} ${pin.model}/${pin.effort} pin=${profile}/${member}${proof === 'launcher-attested' ? ', self-check unavailable' : ''}`;
  return { gate, stamp, proof, pin: { profile, member, model: pin.model, effort: pin.effort }, brief: job };
}

// ---- Stamps in what a session writes ----

// Tools that stay open to an off-pin gate: it must still be able to say why it stopped, and nothing
// more (no device session, connector or card).
const REPORT_TOOLS = /^(?:mcp__hearthbot__(?:post_message|edit_message|react|unreact|update_progress_checklist|request_decision|close_decision|message_coordinator|message_thread|no_reply_needed|read_thread|read_messages_by_id|read_project_chat|list_threads|rename_thread|show_helpline_card|stop_remote_control)|mcp__claude-code-remote__get_session)$/;
const STATE_CHANGING = /^(?:Bash|PowerShell|Monitor|Edit|Write|MultiEdit|NotebookEdit|Agent|Task|TaskStop|EnterWorktree|CronCreate|CronDelete|RemoteTrigger|ScheduleWakeup|SendMessage|Workflow|mcp__.*)$/;
const { SHELL_TOOLS: SHELL } = require('./toolkit-shell-call.cjs');
// A verdict where the train finder counts one: the first line of a published comment.
const VERDICT_FIRST = /^[ \t\r\n]*Toolkit-G2: (?:PASS|FAIL) [0-9a-f]{40} tier=(?:LIGHT|NORMAL|RISKY)/;

const readText = (file, cwd) => { try { return fs.readFileSync(path.resolve(cwd || process.cwd(), file), 'utf8'); } catch { return null; } };
const FILE_VALUE = /^[ \t]*(?:=|[ \t]+)?(?:"([^"]+)"|'([^']+)'|([^\s"';|&)]+))/;

// The start of an inline body value: past its quote, a `body=` field name and a `$(cat <<'EOF'` or
// `$(cat file)` opener (that file is read). The body runs on to the end of the command; only its first
// two lines matter here.
function inlineBody(rest, cwd) {
  let text = rest.replace(/^[ \t]*(?:=|[ \t]+)?/, '').replace(/^\$?["']/, '').replace(/^body=/, '').replace(/^\$?["']/, '');
  const heredoc = /^\$\([ \t]*cat[ \t]+<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1[^\n]*\n/.exec(text);
  if (heredoc) return text.slice(heredoc[0].length);
  const cat = /^\$\([ \t]*cat[ \t]+(?:"([^"]+)"|'([^']+)'|([^\s"')]+))[ \t]*\)/.exec(text);
  if (cat) return readText(cat[1] || cat[2] || cat[3], cwd) ?? '';
  return text;
}

// One gh command's published body texts: { comment, body, texts, read }, where comment is true for a
// comment post (gh pr|issue comment, or gh api with a body field), body for a pull request body
// write, and `read` holds the texts that came from a file. Reads (gh api with GET or no body field, gh pr view) publish nothing.
function ghBodies(segment, cwd) {
  // `new` is gh's own alias of `create`, for pull requests and issues.
  const kind = /^gh\s+(?:(pr|issue)\s+(comment|create|new|edit)|(api))\b/.exec(segment);
  if (!kind) return null;
  const api = Boolean(kind[3]);
  if (api && /(?:^|\s)(?:-X|--method)(?:=|\s+)["']?GET\b/i.test(segment)) return null;
  const texts = [];
  const files = [];
  const inline = api ? /(?:^|\s)(?:-f|--raw-field|-F|--field)(?=[ \t=])(?=[ \t=]*["']?body=)/g : /(?:^|\s)(?:--body|-b)(?=[ \t=])/g;
  for (const match of segment.matchAll(inline)) {
    const rest = segment.slice(match.index + match[0].length);
    const at = api && /^[ \t=]*["']?body=@/.exec(rest);
    if (at && /-F|--field/.test(match[0])) { const file = FILE_VALUE.exec(rest.slice(at[0].length)); if (file) files.push(file[1] || file[2] || file[3]); continue; }
    texts.push(inlineBody(rest, cwd));
  }
  for (const match of segment.matchAll(api ? /(?:^|\s)--input(?=[ \t=])/g : /(?:^|\s)(?:--body-file|-F)(?=[ \t=])/g)) {
    const file = FILE_VALUE.exec(segment.slice(match.index + match[0].length));
    if (file) files.push(file[1] || file[2] || file[3]);
  }
  const typed = texts.length;
  for (const file of files) {
    if (file === '-') continue;
    let text = readText(file, cwd);
    if (text === null) continue;
    if (api && /--input/.test(segment)) { try { const parsed = JSON.parse(text); if (parsed && typeof parsed.body === 'string') text = parsed.body; } catch { /* not JSON: read as it is */ } }
    texts.push(text);
  }
  if (!texts.length) return null;
  return { comment: api || kind[2] === 'comment', body: kind[1] === 'pr' && kind[2] !== 'comment', texts, read: texts.slice(typed), segment };
}

// The texts a call would publish: { verdict: [comment bodies], read: the ones a shell command takes from a file,
// body: [pull request body texts] }.
function publishedTexts(input, cwd) {
  const name = String(input && input.tool_name || '');
  const tool = (input && input.tool_input) || {};
  const out = { verdict: [], read: new Set(), body: [] };
  if (/github/i.test(name) && typeof tool.body === 'string') {
    if (/(?:add_issue_comment|update_issue_comment|add_reply_to_pull_request_comment)$/.test(name)) out.verdict.push(tool.body);
    if (/(?:create_pull_request|update_pull_request)$/.test(name)) out.body.push(tool.body);
    return out;
  }
  if (!SHELL.test(name) || typeof tool.command !== 'string') return out;
  // Each gh command in the line, up to the next one.
  const starts = [...tool.command.matchAll(/(?:^|[\s;&|(])(gh\s)/g)].map(match => match.index + match[0].length - match[1].length);
  starts.forEach((start, index) => {
    const found = ghBodies(tool.command.slice(start, starts[index + 1] ?? tool.command.length), cwd);
    if (!found) return;
    if (found.comment) { out.verdict.push(...found.texts); for (const text of found.read) out.read.add(text); }
    // The command and the body file it names are one write: their stamp lines count together.
    if (found.body) out.body.push(found.segment, ...found.texts.filter(text => !found.segment.includes(text)));
  });
  return out;
}

// The stamp lines in a text, read as lines (also across literal \n in a one-line shell string).
function stampLines(text) {
  return String(text).split(/\r?\n|\\n/).map(line => line.replace(/^[\s"'$]+/, '').replace(/["'\s]+$/, '')).filter(line => /^Route: (?:host-verified|launcher-attested|UNVERIFIED)\b/.test(line));
}

// The line right after a verdict that opens the text, or null when the text does not open with one.
function lineAfterVerdict(text) {
  const match = VERDICT_FIRST.exec(String(text));
  if (!match) return null;
  const rest = String(text).slice(match[0].length);
  const next = /^[ \t]*(?:\r?\n|\\n)([^\r\n]*?)(?:\\n|\r?\n|$)/.exec(rest);
  return next ? next[1].replace(/["'\s]+$/, '') : '';
}

// Why a verdict's header does not carry the review format, or null. `shell` is true for a body typed in a
// shell command: its literal \n breaks lines too, and a quote ends the body.
function blockProblem(text, shell) {
  const header = [];
  let cut = '';
  for (const raw of String(text).split(shell ? /\r?\n|\\n/ : /\r?\n/).slice(1)) {
    const quote = shell ? raw.search(/["']/) : -1;
    const line = quote >= 0 ? raw.slice(0, quote) : raw;
    if (!line.trim()) break;
    header.push(line);
    if (quote >= 0) { cut = ` The header was read only up to the quote mark after \`${line.slice(-40)}\`, which ends a body given in the command: when that mark is part of the header, post the verdict from a file with \`--body-file\`.`; break; }
  }
  const reviewCap = require(path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts', 'review-cap.cjs'));
  const block = reviewCap.readBlock(header);
  const unmarked = block.ok ? block.findings.filter(entry => entry.id[0] === 'L' && !entry.then).map(entry => entry.id) : [];
  const unproved = block.ok ? reviewCap.proofProblems(block) : [];
  if (block.ok && !block.blockless && !unmarked.length && !unproved.length) return null;
  const why = !block.ok ? block.problem : block.blockless ? `its counts (Lows ${block.lows}, Mediums ${block.mediums}) have no Finding lines`
    : [...(unmarked.length ? [`${unmarked.join(', ')} ${unmarked.length === 1 ? 'is a Low' : 'are Lows'} with no \`then=\` (row: a row on its task; fix: a real defect in new code, fixed before merge; text: a pull request body or wording fix the controller makes)`] : []), ...unproved].join('; ');
  return `a Toolkit-G2 verdict's header (the lines before the first blank one) carries \`Lows: <n>\` and \`Mediums: <n>\` lines and ${reviewCap.FINDING_FORMAT}, so the landing read can tell a fix round from rows. This one does not: ${why}.${cut}`;
}

// Why this call's published text carries the wrong stamp or review format for this session, or null.
function stampProblem(input, decision) {
  const texts = publishedTexts(input, input && input.cwd);
  const shell = SHELL.test(String(input && input.tool_name || ''));
  const expected = decision.stamp;
  for (const text of texts.verdict) {
    const after = lineAfterVerdict(text);
    if (after === null) continue;
    if (decision.helper) return `a helper does not post a Toolkit-G2 verdict. Its ${decision.gate} session posts its own.`;
    if (decision.gate && decision.gate !== 'G2') return `a ${decision.gate} session does not post a Toolkit-G2 verdict. A G2 session on the reviewer route does.`;
    if (decision.gate === 'G2' && after !== expected) return `the line after the Toolkit-G2 verdict line must be this session's route stamp, exactly:\n${expected}`;
    if (!decision.gate && !/^Route: UNVERIFIED\b/.test(after)) return `this session is not a declared G2 (${decision.brief?.over ? `${passedOver(decision.brief.over)}, and it has no launcher mark` : 'no `Gate: G2` brief line or launcher mark'}), so its verdict's next line must be \`Route: UNVERIFIED\`. Only a hooked gate session on its pin can stamp a verified route.`;
    const block = blockProblem(text, shell && !texts.read.has(text));
    if (block) return block;
  }
  if (decision.gate === 'G1' && texts.body.length) {
    if (decision.helper) return 'a helper does not write the pull request body. The G1 session writes it with its own route stamp.';
    const lines = texts.body.flatMap(stampLines);
    if (lines.length !== 1 || lines[0] !== expected) return `a G1 pull request body carries exactly one route stamp line, this session's own:\n${expected}`;
  }
  return null;
}

// The governance hook's PreToolUse answer: a refusal reason, or null. A launcher-marked gate whose check
// fails refuses its state-changing tools; any other call then gets the gate chat check's own answer for one
// it could not judge (unjudged).
function preToolUse(input, { environment = process.env, registry, notes = [], gateChats } = {}) {
  const name = String(input && input.tool_name || '');
  if (!STATE_CHANGING.test(name) || REPORT_TOOLS.test(name)) return null;
  let decision;
  try { decision = evaluate({ input, environment, registry }); } catch (error) {
    const marked = ['G0', 'G1', 'G2'].includes(environment.TOOLKIT_GATE_ROLE);
    return marked ? `Toolkit gate route check: the check failed (${error.message}), so this gate's tools are refused until it works. Run setup toolkit to repair the plugin.` : unjudgedChat(input, error, notes);
  }
  if (decision.deny) return decision.deny;
  try { const problem = stampProblem(input, decision); if (problem) return `Toolkit gate route check: ${problem}`; } catch { if (decision.gate) return 'Toolkit gate route check: this write could not be read for its route stamp, so it is refused. Retry it with the body inline.'; }
  return gateChatProblem(input, decision, { environment, notes, gateChats });
}

// ---- One gate chat per job: Claude Code's reading for toolkit-gate-chats.cjs ----

// A call that may carry an effect the gate chat check reads, as written or as the shell may spell its
// words (`programme."cjs" bind`, `program'me'.cjs bind`: mentions in toolkit-shell-call.cjs), in any
// letter case, since Windows opens `PROGRAMME.CJS` as programme.cjs; anything else is not read further.
const CHAT_EFFECT = /\bpush\b|\bpr\s+(?:create|new)\b|programme\.cjs|toolkit-store\.cjs/i;
const mayCarryChatEffect = (command) => typeof command === 'string' && require('./toolkit-shell-call.cjs').mentions(CHAT_EFFECT, command);
const HOST_CHAT = /^local_[A-Za-z0-9-]{1,100}$/;

// This chat's id: the desktop app's own session id (the one start_session returns and the messaging
// tools take), else the hook's session id.
function chatId(input, environment) {
  const host = String(environment.CLAUDE_CODE_HOST_SESSION_ID || '');
  if (HOST_CHAT.test(host)) return host;
  return typeof (input && input.session_id) === 'string' ? input.session_id : null;
}

// The value of `--name value` or `--name=value` in a command's words, each one. `spell` reads a word as
// the shell runs it (`--assign\ment` is `--assignment` in bash), so the option name is matched spelled;
// each value is given as written and, where that differs, as spelled, so either reading counts.
function optionValues(words, name, spell = (word) => word) {
  const out = [];
  const add = (...values) => { for (const value of values) if (!out.includes(value)) out.push(value); };
  for (let index = 0; index < words.length; index += 1) {
    const word = spell(words[index]);
    if (word === name && words[index + 1] !== undefined) { index += 1; add(words[index], spell(words[index])); }
    else if (word.startsWith(`${name}=`)) add(...(words[index].startsWith(`${name}=`) ? [words[index].slice(name.length + 1)] : []), word.slice(name.length + 1));
  }
  return out;
}

// The plan whose evidence folder a store save's --path is, or stands in, or null. The store saves a path
// written with backslashes, and a folder with or without its last slash (storePath in toolkit-store.cjs), so
// each names the plan here too. A file directly under evidence/ (evidence/notes.md) is in no plan's folder.
function storePlan(file) {
  const [, plan, inside] = /^\.?\/?evidence\/([^/]+)(\/?)/.exec(String(file).replace(/\\/g, '/')) || [];
  return plan && (inside || !/\.[a-z]+$/i.test(plan)) ? plan : null;
}

// The body file a gh command posts, as it will be when that command runs. The failure it prevents: a call that writes
// the file and then posts it (a heredoc to v.md, then --body-file v.md) was read before the write, so a second
// verdict passed. Returns the text an earlier command of the call writes there (one literal heredoc to cat), or the
// text in the folder a cd moved to; null when the file stands as publishedTexts reads it; throws when an earlier
// command may write it in a way this cannot read.
const FILE_READERS = /^(?:cat|head|tail|wc|ls|dir|test|\[|\[\[|grep|rg|stat|diff|cmp|file|echo|printf|gh|true|:|export|get-content|gc|type|test-path|select-string|get-filehash|sha256sum|write-host|write-output)$/i;
const CHANGE_FOLDER = /^(?:cd|chdir|pushd|popd|set-location|push-location|pop-location|sl)$/i;
function writtenBody(file, commands, index, cwd) {
  const unread = () => { throw new Error('An earlier command of this call may write the body file.'); };
  const native = (word) => String(word).replace(/^\/([A-Za-z])(?=\/|$)/, '$1:');
  const program = (words) => String(words[0] || '').replace(/\\/g, '/').split('/').at(-1).replace(/\.exe$/i, '');
  const base = (word) => native(word).replace(/\\/g, '/').split('/').at(-1).toLowerCase();
  const name = base(file);
  const names = (word) => String(word).toLowerCase().includes(name);
  const printsInto = require('./toolkit-shell-piped.cjs').writesInto((target) => base(target) === name || /[$`]|__subst__/.test(target));
  let folder = cwd || process.cwd(), moved = false, ran = false, text = null;
  commands.forEach((command, at) => {
    if (at === index || (at > index && !command.nested)) return;
    const words = command.allWords && command.allWords.length ? command.allWords : command.words;
    if (CHANGE_FOLDER.test(program(command.words))) {
      const to = command.words.length === 2 && !(command.expanding && command.expanding[1]) && !/^[-~+]/.test(command.words[1]) ? native(command.words[1]) : null;
      folder = to === null || folder === null ? null : path.resolve(folder, to);
      moved = true;
      return;
    }
    // Where this command's output goes ('> file', '>file', '2>> file'). A variable there may name the file.
    const targets = words.flatMap((word, i) => { const redirect = /^(?:\d*|&)>{1,2}[|&]?(.*)$/.exec(word); return redirect ? [redirect[1] || words[i + 1] || ''] : []; });
    // What a shell runs prints where that shell does (`sh -c '...' > file`).
    if (printsInto(command)) unread();
    if (targets.some((target) => base(target) === name ||/[$`]|__subst__/.test(target))) {
      const doc = words.find((word) => /^__heredoc_\d+__$/.test(word));
      const found = doc && command.docs && command.docs.get(doc);
      if (program(words) !== 'cat' || words.length !== 4 || !words.includes('>') || !found || !found.literal) unread();
      text = found.value;
    } else if (!FILE_READERS.test(program(command.words))) {
      ran = true;
      const given = words.slice(1);
      // A copy writes its last word, or a file of the same name in that folder; its own source it only reads.
      const places = /^(?:cp|mv|install)$/.test(program(words)) && !given.some((word) => /^(?:-t|--target)/.test(word)) ? given.filter((word) => !word.startsWith('-')) : null;
      const same = (word) => folder !== null && path.resolve(folder, native(word)).toLowerCase() === path.resolve(folder, native(file)).toLowerCase();
      if (!places ? given.some(names) : names(places.at(-1)) ? same(places.at(-1)) || !same(places[0]) : places.some((word) => names(word) && !same(word))) unread();
    }
  });
  if (text !== null) return text;
  const absolute = path.isAbsolute(native(file));
  if (folder === null && !absolute) unread();
  const now = readText(native(file), folder || cwd);
  // Not there yet, and something before may make it (or the folder was followed wrongly).
  if (now === null && (ran || moved)) unread();
  return moved && !absolute ? now : null;
}

// Comment bodies a shell call sends that publishedTexts does not read: `--body-file -` (or `-F -`),
// `gh api -F body=@-` and `--input -` from their one literal heredoc, a body file an earlier command of
// the call writes (writtenBody), and `--body` or a `body=` field as the shell reads it. { texts, unread }:
// unread is true when such a body is a variable, a pipe, generated input or a file the call may write some
// other way, which cannot be read before the call runs.
function shellBodies(input) {
  const out = { texts: [], unread: false };
  const tool = (input && input.tool_input) || {};
  if (!SHELL.test(String(input && input.tool_name || '')) || typeof tool.command !== 'string' || !/\bgh\b/.test(tool.command)) return out;
  const shellCall = require('./toolkit-shell-call.cjs');
  const STDIN = /^(?:-|\/dev\/stdin)$/;
  const commands = shellCall.closureCommands(input).filter(command => !command.looksPast); // In order, each once: a cd counts once.
  for (const [index, command] of commands.entries()) {
    const gh = shellCall.ghCommand(command.words);
    if (!gh) continue;
    const api = gh.noun === 'api';
    if (!api && !(['pr', 'issue'].includes(gh.noun) && gh.verb === 'comment')) continue;
    if (gh.variable) { out.unread = true; continue; }
    const stdin = () => { try { return shellCall.stdinText(command); } catch { out.unread = true; return null; } };
    const bodyFile = (file) => { if (STDIN.test(file)) return stdin(); try { return writtenBody(file, commands, index, input.cwd); } catch { out.unread = true; return null; } };
    for (let i = 0; i < gh.rest.length; i += 1) {
      const flag = (api ? /^(-F|-f|--field|--raw-field|--input)(?:=([\s\S]*))?$/ : /^(--body-file|-F|--body|-b)(?:=([\s\S]*))?$/).exec(gh.rest[i]);
      if (!flag) continue;
      const attached = flag[2] !== undefined;
      const at = gh.start + i + (attached ? 0 : 1);
      if (!attached) i += 1;
      if (command.words[at] === undefined) continue;
      const read = attached ? (command.expanding[at] ? { unresolved: true } : { value: flag[2] }) : shellCall.wordText(command, at);
      let text = null;
      if (flag[1] === '--input') {
        if (read.unresolved) out.unread = true;
        else {
          const raw = bodyFile(read.value);
          if (raw !== null) { try { const parsed = JSON.parse(raw); text = parsed && typeof parsed.body === 'string' ? parsed.body : null; } catch { text = raw; } }
        }
      } else if (api) {
        const field = read.unresolved ? String(command.words[at]) : read.value;
        if (!/^["']?body=/.test(field)) continue;
        if (read.unresolved) out.unread = true;
        else if (/^body=@/.test(field)) { if (/^-F$|^--field$/.test(flag[1])) text = bodyFile(field.slice(6)); }
        else text = field.slice(5);
      } else if (flag[1] === '--body-file' || flag[1] === '-F') {
        if (read.unresolved) out.unread = true;
        else text = bodyFile(read.value);
      } else if (read.unresolved) out.unread = true;
      else text = read.value;
      if (text !== null) out.texts.push(text);
    }
  }
  return out;
}

// The verdicts a call publishes, read for the gate chat check: { heads, unread }.
function verdictHeads(input) {
  const streamed = shellBodies(input);
  const heads = [];
  for (const text of [...publishedTexts(input, input && input.cwd).verdict, ...streamed.texts]) {
    const match = VERDICT_FIRST.exec(String(text));
    if (match) heads.push(/[0-9a-f]{40}/.exec(match[0])[0]);
  }
  return { heads, unread: streamed.unread };
}

// A bind's `--session` as a variable that holds this chat's id, and as an id that is written out.
const OWN_SESSION = new RegExp(`^\\$(?:env:)?\\{?(?:${SESSION_VARIABLES.join('|')})\\}?$`, 'i');
const WRITTEN_OUT = /^[A-Za-z0-9._:-]+$/;
// A call that is one git or gh command, so that its answer is that command's own.
const ONE_COMMAND = /^\s*(?:git|gh)(?:\.exe)?\s(?!.*\s--(?:follow-)?tags\b)[^;|&\n$`(){}<>]*(?:2>&1)?\s*$/i;

// The neutral effects of one call (toolkit-gate-chats.cjs): published verdict heads (a G2's only),
// pushes and new pull requests with their branches, and plan binds and evidence saves under a plan.
// `verdicts` is verdictHeads' result for a G2 chat, else null.
function chatEffects(input, verdicts) {
  const effects = [], text = String(input?.tool_input?.command), lone = ONE_COMMAND.test(text);
  for (const head of verdicts ? verdicts.heads : []) effects.push({ kind: 'verdict', head });
  const tool = (input && input.tool_input) || {};
  if (!SHELL.test(String(input && input.tool_name || '')) || !mayCarryChatEffect(tool.command)) return effects;
  const shellCall = require('./toolkit-shell-call.cjs');
  const call = shellCall.ShellCall.from(input, { shell: true });
  const shell = shellCall.shellOf(input, 'claude');
  const targets = require('./toolkit-attribution-guard.cjs').outgoingTargets(call.text, call.folder, shell), pushes = text.split(/[;|&\n]/).filter(part => /\bpush\b/.test(part));
  const once = ({ sources, destinations }) => targets.filter(each => !each.pullRequest).length > 1 ? [] : destinations.filter(name => sources.includes(name) && pushes.filter(part => part.includes(name)).length === 1);
  for (const target of targets) {
    if (target.pullRequest) effects.push({ kind: 'pr-create', folder: target.folder, repo: target.repo || '', head: target.sources[0] || '', lone });
    else effects.push({ kind: 'push', folder: target.folder, remote: target.remote, destinations: target.destinations, all: target.all, lone: lone && target.destinations.length === 1, once: once(target) });
  }
  for (const reading of shellCall.shellReadings(shell)) {
    // The reader keeps a backslash inside a bare word, which bash drops (`bi\nd` runs `bind`), so outside
    // PowerShell the subcommand and option words are read as the shell runs them (commandWord).
    const spell = reading === 'powershell' ? (word) => word : shellCall.commandWord;
    for (const { words } of shellCall.shellCommands(call.text, { powershell: reading === 'powershell', uncertainShell: reading === null })) {
      words.forEach((word, index) => {
        // The reader keeps a backslash inside a bare word, so a script word is also read as bash joins it.
        if (shellCall.mentions(/(?:^|[\\/])programme\.cjs$/i, word) && spell(words[index + 1] ?? '') === 'bind') {
          const [session, ...others] = optionValues(words.slice(index + 2), '--session').map(value => (OWN_SESSION.test(value) ? input.session_id : value));
          for (const plan of optionValues(words.slice(index + 2), '--assignment', spell)) effects.push({ kind: 'plan', plan, bind: true, session: !others.length && WRITTEN_OUT.test(session) ? session : null });
        }
        if (shellCall.mentions(/(?:^|[\\/])toolkit-store\.cjs$/i, word) && spell(words[index + 1] ?? '') === 'save') {
          for (const file of optionValues(words.slice(index + 2), '--path', spell)) {
            const plan = storePlan(file);
            if (plan) effects.push({ kind: 'plan', plan });
          }
        }
      });
    }
  }
  return effects;
}

// Why this declared gate's call is for another job than its chat's (toolkit-gate-chats.cjs), or null.
// The check fails open with a note ({ text, step }, for this chat) in `notes`, except for a G2 comment that may be a second verdict: one
// whose chat record exists and cannot be read (the policy), one whose body cannot be read, and a
// verdict when the check cannot run; and except for a call that may carry a chat effect (CHAT_EFFECT)
// the shell reader gave up (readGaveUp: too many brace expansions, or a place it could not get past): the
// command is what cannot be read, so a padded bind or save under another job cannot pass.
const CHAT_MAY_ACT = 'Toolkit gate chat check: this call may push, open a pull request, bind a plan or save evidence, and';
const CHAT_GAVE_UP = {
  SHELL_BRACE_LIMIT: `${CHAT_MAY_ACT} its brace expansions ({a,b}) are too many or nested too deeply to read in time, so Toolkit cannot tell which job it is for and it was refused. Write the words out in full.`,
  SHELL_READ_STUCK: `${CHAT_MAY_ACT} Toolkit's reader stopped moving on at one place in it, so Toolkit cannot tell which job it is for and it was refused. Write it as simpler commands, or put the text in a file first.`,
};
function gateChatProblem(input, decision, { environment = process.env, notes = [], gateChats } = {}) {
  const over = decision.brief?.over ?? [];
  const without = so => ({ text: `Toolkit gate chat check: ${passedOver(over)}, so ${so}.`, step: 'If that was this chat\'s own order, stop here and report it to the controller; else carry on.' });
  if (!['G0', 'G1', 'G2'].includes(decision.gate)) {
    let acts = true;
    try { acts = !over.length || chatEffects(input, verdictHeads(input)).length > 0; } catch { /* What may act is told of. */ }
    if (acts && over.length) notes.push(without('this chat is no gate chat and its call was checked against no gate'));
    return null;
  }
  try {
    const verdicts = decision.gate === 'G2' ? verdictHeads(input) : null;
    if (verdicts && verdicts.unread) return 'Toolkit gate chat check: this review chat posts a comment whose body Toolkit cannot read before it runs (a variable, a pipe, generated input or a file an earlier command of the same call may write), so it cannot tell whether this is a second verdict, and the call is refused. A literal --body, a $(cat <<\'EOF\' ...) heredoc or a literal heredoc on standard input can be read too. Write the text to a file in a call of its own, then run: gh pr comment <number> --body-file "<absolute path of the file you wrote>"';
    const effects = chatEffects(input, verdicts);
    if (!effects.length) return null;
    const policy = require('./toolkit-gate-chats.cjs');
    const id = chatId(input, environment);
    const brief = decision.brief || {};
    const chats = gateChats || new policy.GateChats({ directory: require('./toolkit-user-state.cjs').userStateDirectory() });
    const result = chats.judge({ chat: { id, host: 'claude-code', gate: decision.gate, job: policy.parseJob(brief.job), jobQuoted: brief.jobQuoted, assignment: brief.assignment,
      call: input.tool_use_id ? { call: input.tool_use_id, background: input.tool_input?.run_in_background === true } : null,
      runs: ({ call, at, background }) => require('./toolkit-transcript-tail.cjs').callRuns(input.transcript_path, { id: call, at, background }, chats.now()),
      notSent: asked => require('./toolkit-transcript-tail.cjs').notSent(input.transcript_path, asked) }, effects });
    const missed = over.length ? without(`this ${decision.gate} call was checked without what stands there`) : null;
    if (result.deny) return missed ? `${result.deny} ${missed.text}` : result.deny;
    notes.push(...(missed ? [missed] : []), ...(result.notes || []));
    return null;
  } catch (error) { return unjudged(input, decision.gate, error, notes); }
}

// The answer for a chat whose route decision broke off. Its brief alone may still say which gate it is: no gate, no answer, as
// for any such chat. A comment that gives a verdict is answered as a review's whoever posts it: its stamp was not checked either.
function unjudgedChat(input, error, notes) {
  let gate = 'gate chat', effects = null;
  try { gate = declaredGate(parseBrief(readTranscript(input.transcript_path, { brief: true, served: false }).brief)); } catch { /* It may be any. */ }
  if (gate !== 'gate chat' && !['G0', 'G1', 'G2'].includes(gate)) return null;
  try {
    const read = verdictHeads(input);
    if (read.heads.length) gate = 'G2';
    if (!read.unread) effects = chatEffects(input, read);
  } catch { /* What may act is answered. */ }
  return effects?.length === 0 ? null : unjudged(input, gate, error, notes);
}

// The answer for a call the gate chat check could not judge.
function unjudged(input, gate, error, notes) {
  const command = input && input.tool_input && input.tool_input.command;
  if (error && Object.hasOwn(CHAT_GAVE_UP, error.code) && mayCarryChatEffect(command)) return CHAT_GAVE_UP[error.code];
  // A possible second verdict refuses, as an unreadable record does (owner decision); the rest passes with a note.
  let verdict = false;
  if (gate === 'G2') { try { const read = verdictHeads(input); verdict = read.unread || read.heads.length > 0; } catch { verdict = true; } }
  if (verdict) return `Toolkit gate chat check: the check could not run (${error.message}), so a verdict that may be this review chat's second is refused. Run setup toolkit to repair the plugin; a fresh G2 chat posts this review.`;
  notes.push({ text: `Toolkit gate chat check: the check could not run (${error.message}), so this ${gate} call was let through unchecked.`,
    step: 'Check yourself that the call was for this chat\'s own job, and name this in your return so the controller has Toolkit repaired.' });
  return null;
}

// ---- Train acceptance ----

// One stamp line read against the registry: { status, stamp } where status is on-pin, off-pin,
// unverified or missing; a stamp carrying the retired ` override=` tail is off-pin. `want` is
// 'reviewer' (a G2 verdict) or 'BUILDER' (a G1 body). `options.effort` is one more effort a reviewer
// stamp may carry on the pinned model (the finder passes the wording-only effort for a pull request
// of LIGHT `.md` files only). A stamp on one of the member's retired pins is on-pin until that pin's
// `until` time (`options.now`, default the clock), so the work of a gate started before the pin changed
// still boards.
function stampStatus(line, want, registry, options = {}) {
  const match = typeof line === 'string' ? STAMP.exec(line.trim()) : null;
  if (!match) return { status: 'missing', stamp: null };
  const [, proof, model, effort, profile, member, override, attested] = match;
  if (proof === 'UNVERIFIED') return { status: 'unverified', stamp: match[0] };
  if (!model || (proof === 'launcher-attested') !== Boolean(attested)) return { status: 'missing', stamp: null };
  const pinned = pinFor(registry || loadRegistry(), profile, member);
  const rightMember = pinned && (want === 'reviewer' ? pinned.reviewer : !pinned.reviewer && member === want);
  if (!rightMember || override) return { status: 'off-pin', stamp: match[0] };
  const pins = [pinned, ...activeRetired(pinned, options.now ?? Date.now())];
  const onPin = pins.some(pin => model === pin.model && [pin.effort, ...(pinned.reviewer && options.effort ? [options.effort] : [])].includes(effort));
  return { status: onPin ? 'on-pin' : 'off-pin', stamp: match[0] };
}

// Why the route stamps keep the pull request off a train, or null. The G2 stamp is the verdict's
// second line; the G1 stamp is the body's one `Route:` stamp line.
// A scripted carry (shard-timings, generated-sync) had no G2, so only an off-pin G1 stamp counts
// against it; a wording-only pull request's G2 may stamp the wording effort.
function routeProblem(verdict, body, tier, registry, { scripted = false, wording = false } = {}) {
  const lines = stampLines(body);
  if (lines.length > 1) return `its body has ${lines.length} route stamp lines; the G1 builder's one stays`;
  const g1 = stampStatus(lines[0] ?? null, 'BUILDER', registry);
  if (scripted) return g1.status === 'off-pin' ? `its G1 route stamp is off the stack-registry pin: ${g1.stamp}` : null;
  const stamps = [['G2', stampStatus(verdict.route, 'reviewer', registry, wording ? { effort: WORDING_EFFORT } : {})], ['G1', g1]];
  for (const [gate, stamp] of stamps) {
    if (stamp.status === 'off-pin') return `its ${gate} route stamp is off the stack-registry pin: ${stamp.stamp}`;
    if (tier === 'RISKY' && stamp.status !== 'on-pin') return `a RISKY pull request needs a verified or launcher-attested ${gate} route stamp (${stamp.status})`;
  }
  return null;
}

// ---- Command line ----

function transcriptFor(environment) {
  const id = SESSION_VARIABLES.map(name => environment[name]).find(Boolean);
  if (!id || !/^[A-Za-z0-9._:-]{1,128}$/.test(id)) return null;
  const projects = path.join(environment.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  let folders = [];
  try { folders = fs.readdirSync(projects); } catch { return null; }
  for (const folder of folders) {
    const file = path.join(projects, folder, `${id}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

// `stamp [--transcript <file>]`: prints this session's route stamp line, or why it is off its route.
function main(argv = process.argv.slice(2), environment = process.env, write = text => process.stdout.write(text)) {
  if (argv[0] !== 'stamp') { write('Usage: node repo/scripts/toolkit-gate-route.cjs stamp [--transcript <file>]\n'); return 2; }
  const at = argv.indexOf('--transcript');
  const file = at >= 0 ? argv[at + 1] : transcriptFor(environment);
  const decision = evaluate({ input: { transcript_path: file || '' }, environment });
  if (decision.deny) { write(`${decision.deny}\n`); return 1; }
  write(`${decision.stamp}\n`);
  return 0;
}

module.exports = Object.freeze({ EFFORTS, ROLE_MEMBER, WORDING_EFFORT, chatEffects, checkBriefRoute, declaredGate, evaluate, hostContexts, hostModelId, loadRegistry, main, membersOf, parseBrief, pinFor, preToolUse, readTranscript, registryModel, routeProblem, stampLines, stampStatus, transcriptFor });
if (require.main === module) process.exitCode = main();
