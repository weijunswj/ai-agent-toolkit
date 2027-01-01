#!/usr/bin/env node
'use strict';

// One gate chat per job: this computer's record of which coding gate chat holds which job, and the
// decision on what a gate chat does for its job. The failure it prevents: on 4 December 2026 one parked
// G2 chat per lane reviewed four or more pull requests and both builders ran about 7 hours across six
// Toolkit releases, so G2 independence and fresh contexts were not real, and a verdict from a chat that
// had seen earlier rounds boarded merge trains. Owner decisions on #421: a G0 chat plans one job, a G1
// chat builds one pull request (every fix round, main merge and CI fix included) and a G2 chat does one
// review round; the check needs no governance, programme records or evidence store, on this computer
// only; the controller marks a chat lost when it cannot reuse or find it, which frees its job for one
// successor; an unreadable record when a G2 may post a second verdict refuses. Closing a builder's gate
// record (`programme.cjs gate-session --closed`, INT-TK421-1705) marks its chat closed, which frees its branch
// for one successor as lost does, so a fix round's new builder can push without a hand `lost`. A chat that
// works on under a newer live assignment is not closed with its old one, and binding a live assignment to a
// closed chat opens it again while no successor holds its branch (INT-TK421-1727: on 16 December 2026 three
// builders were locked out of their own pull requests by the close of their old assignment).
//
// The record: one file per gate chat in `<user state>/gate-chats/<32-hex hash of the chat id>.json`,
// schema toolkit.gate-chat.v1, written only by Toolkit (agents' edits of the user-state folder are
// refused by the owner-only rule), kept 30 days after its last change. No check here reads a programme
// file, programme record or evidence store, so with governance off and no store every decision is the
// same. Only the bind command's own note on this computer is read, to see whether a bind took.
//
// The receiver side (what the gate chat itself does for its job), as neutral effects a harness dialect
// reads from its own tool calls:
//   { kind: 'verdict', head }                          a published Toolkit-G2 verdict for a head (G2)
//   { kind: 'push', folder, remote, destinations, all, once } a git push of named branches (G1), `once` those sent as they are called here, once, where the call sends nothing else
//   { kind: 'pr-create', folder, repo, head }          a new pull request for a branch (G1)
//   { kind: 'plan', plan, bind, session }              a plan bind (`bind`, for `session`, null where it cannot be
//                                                      read) or an evidence save under a plan (G0)
// The first such effect ties the chat (a G2 to its head, a G1 to its repository and branch, a G0 to its
// plan); an effect for another job is refused, and so is anything from a chat marked lost. A G1 or G0
// tie that another chat on this computer already holds, open or done, is refused too (a job has one
// chat), unless that chat was marked lost or its builder's gate record closed; one loss or close frees the
// job for one successor. A G2's first
// verdict marks it done; the same head again (an edit or a retry) passes. Effects of another gate's kind
// (a G2 pushing, a G0 opening a pull request) are not this rule's and pass. Pushes to another repository
// (the evidence store) are not the builder's job and pass. A chat's own tie passing refreshes its record
// at most once a day, so a chat at work keeps its record past the 30 days.
//
// A broken record fails open with a note, except that a G2 verdict whose chat record exists and cannot
// be read is refused (a verdict is the effect that boards trains), and so is a G2 verdict when the check
// cannot run at all, or one whose body it cannot read (toolkit-gate-route.cjs).
//
// A push that a line only spells out in text it saves or prints is no push, unless something in the line may
// run that text (toolkit-plain-reads.cjs runsNoText).
//
// The tie is written before the call runs, with what will show that it took (`asked`): one that did not take ties
// nothing (#took), once it has ended. The failure that prevents: a parked chat that mistyped its id or branch once was refused
// the right one for good.
//
// Accepted gaps, written down as the hook design playbook asks: a file saved with a push in it and run by a
// later call is not seen, as any script's push is not; a push of a branch that is there ties the chat to it even
// where another check or GitHub refuses it; two binds sent at the same moment both pass here, and the programme alone
// judges them; a branch one builder mistyped stays held against another chat; a shell can write the
// user-state folder, so this stops slips, not an attacker; a chat started before its record existed
// ties at its first effect; a chat idle for 30 days loses its record, so it or another chat may then
// take a job afresh; a G0's plan bind and evidence folder both use its plan name (the brief's Job plan,
// else the first word of its Assignment line), or the second is refused; in a clone that records no default
// branch, main and master never tie, even where the default has another name; where a clone notes no push of it (one branch, or no fetch line) a new name that was
// refused for any other reason than that git has no such branch, or beside its new pull request, still ties, as anywhere one sent by name and by address in one call, and the refusal names the way out; Codex runs no check yet.
// Three rare orders of events leave no trace of a bind or push that took, so the chat may take a second job:
// - a builder's only push landed and its branch was pruned everywhere before its next call: git removes each note of it;
// - a bind's note is gone before the chat saved anything, which frees the plan for another chat too: no Toolkit code
//   removes that note, only a hand does;
// - a push to a new name in the background gives no notice of its end and lands over an hour after it was sent, or the app
//   put it there by itself and over 4 MB of the chat's log came since (toolkit-transcript-tail.cjs callRuns).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const SCHEMA = 'toolkit.gate-chat.v1';
const GATES = Object.freeze(['G0', 'G1', 'G2']);
const STATES = Object.freeze(['open', 'done', 'lost', 'closed']);
// The states that free a chat's job for one successor and refuse the chat itself: lost (the controller cannot
// reuse or find it) and closed (the controller closed its builder's gate record).
const FREED = Object.freeze(['lost', 'closed']);
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;
const PREFIX = 'Toolkit gate chat check: ';
const SCRIPT = 'repo/scripts/toolkit-gate-chats.cjs';
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
const HASH = /^[0-9a-f]{32}$/;

const chatHash = id => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 32);
const short = value => String(value).slice(0, 7);
// A fail-open note for the chat that made the call: what happened, and what that chat does about it.
const CHECK_JOB = 'Check yourself that the call was for this chat\'s own job, and name this in your return so the controller repairs the record.';
const CARRY_ON = 'Carry on, and name this in your return so the controller repairs the record.';
const note = (text, step = CHECK_JOB) => ({ text: `${PREFIX}${text}`, step });

const PARKED_PLAN = 'plan next';
// The `Job:` brief line, read default-deny: `plan <slug>` (G0), `PR <n>`, `PR new` (G1),
// `PR <n> at <40-hex head>` (G2), `review next` (a parked G2 spare) or `plan next` (a parked G0, its plan
// null: its go-ahead names it). Anything else is no Job line. `next` is no plan's name on this line; a plan
// really called so is tied by the bind of its id, as any parked planner's is.
function parseJob(text) {
  if (typeof text !== 'string') return null;
  // Only ASCII spaces and tabs are trimmed: any other character (a look-alike or invisible one) is no
  // exact form.
  const value = text.replace(/`/g, '').replace(/^[ \t]+|[ \t]+$/g, '');
  if (value.toLowerCase() === PARKED_PLAN) return { kind: 'plan', plan: null, text: PARKED_PLAN };
  let match = /^plan ([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/.exec(value);
  if (match) return { kind: 'plan', plan: match[1].toLowerCase(), text: `plan ${match[1].toLowerCase()}` };
  match = /^PR ([1-9]\d{0,8})(?: at ([0-9a-f]{40}))?$/.exec(value);
  if (match) return { kind: 'pr', pr: Number(match[1]), head: match[2] || null, text: value };
  if (value === 'PR new') return { kind: 'pr', pr: null, head: null, text: value };
  if (value === 'review next') return { kind: 'spare', text: value };
  return null;
}

// The plan a G0 brief names: its Job line's plan, else the first word of its Assignment line.
function planOf(job, assignment) {
  if (job && job.kind === 'plan' && job.plan) return job.plan;
  const match = /^`?([A-Za-z0-9][A-Za-z0-9._-]{0,99})/.exec(String(assignment ?? '').trim());
  return match ? match[1].toLowerCase() : null;
}

// ---- Repository reads (git's own files, no git process) ----

function readSmall(file) { return fs.readFileSync(file, 'utf8').slice(0, 1024 * 1024); }

// { root, gitDir, common } for the checkout holding `folder`, or null.
function gitDirs(folder) {
  let current = path.resolve(String(folder || '.'));
  for (let depth = 0; depth < 64; depth += 1) {
    const dotGit = path.join(current, '.git');
    let stat = null;
    try { stat = fs.statSync(dotGit); } catch { stat = null; }
    if (stat) {
      let gitDir = dotGit;
      if (stat.isFile()) {
        const line = /^gitdir:\s*(.+?)\s*$/m.exec(readSmall(dotGit));
        if (!line) return null;
        gitDir = path.resolve(current, line[1]);
      }
      let common = gitDir;
      try { const link = readSmall(path.join(gitDir, 'commondir')).trim(); if (link) common = path.resolve(gitDir, link); } catch { /* not a linked worktree */ }
      return { root: current, gitDir, common };
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

function configText(dirs) { try { return readSmall(path.join(dirs.common, 'config')); } catch { return ''; } }

// The values of `key` in the config section `[section "name"]`, and the first of them.
const configValue = (...asked) => configValues(...asked)[0] ?? null;
function configValues(text, section, name, key) {
  const values = [];
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[\s*([^\s\]"]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
    if (head) { inside = head[1].toLowerCase() === section && head[2] === name; continue; }
    const value = inside && new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`, 'i').exec(line);
    if (value) values.push(value[1].replace(/^"(.*)"$/, '$1'));
  }
  return values;
}
// Whether git notes a push of `branch` to `remote` here, where mayHave looks: a clone of one branch notes no other.
const keepsNote = (dirs, branch, remote) => configValues(configText(dirs), 'remote', remote, 'fetch').some(line => {
  const [from, to = ''] = line.replace(/^\+/, '').split(':'), [head, tail] = from.split('*'), ref = `refs/heads/${branch}`;
  return to.split('*').join(tail === undefined ? '' : ref.slice(head.length, ref.length - tail.length)) === `refs/remotes/${remote}/${branch}` && (tail === undefined ? ref === from : ref.startsWith(head) && ref.endsWith(tail));
});

function currentBranch(dirs) {
  try { return (/^ref:\s*refs\/heads\/(.+?)\s*$/m.exec(readSmall(path.join(dirs.gitDir, 'HEAD'))) || [])[1] || null; } catch { return null; }
}

function hasRef(dirs, ref) {
  return fs.existsSync(path.join(dirs.common, ...ref.split('/'))) || Boolean(packedRefs(dirs)?.some(line => line.endsWith(` ${ref}`)));
}
// The lines of the file git keeps older refs in, none where there is no such file, null where it cannot be read.
function packedRefs(dirs) {
  try { return fs.readFileSync(path.join(dirs.common, 'packed-refs'), 'utf8').split(/\r?\n/); } catch (error) { return error.code === 'ENOENT' ? [] : null; }
}
// Whether a checkout has a branch, made there or known on `remote`; one that is gone, cannot be read or keeps its refs in
// git's newer form may have it.
const mayHave = (dirs, branch, remote) => hasRef(dirs, `refs/heads/${branch}`) || hasRef(dirs, `refs/remotes/${remote}/${branch}`) || !fs.existsSync(dirs.common) || fs.existsSync(path.join(dirs.common, 'reftable')) || packedRefs(dirs) === null;

// The default branch of `remote` as this checkout last saw it, else main or master when tracked.
function defaultBranch(dirs, remote) {
  try {
    const head = /^ref:\s*refs\/remotes\/[^/]+\/(.+?)\s*$/m.exec(readSmall(path.join(dirs.common, 'refs', 'remotes', remote, 'HEAD')));
    if (head) return head[1];
  } catch { /* not recorded */ }
  return ['main', 'master'].find(name => hasRef(dirs, `refs/remotes/${remote}/${name}`)) || null;
}

// A repository key from a remote URL or path: `github.com/<owner>/<name>` for any GitHub form, else the
// URL without credentials, scheme or `.git`, lower case.
function repoKey(url) {
  const text = String(url || '').trim();
  if (!text) return null;
  const github = /^(?:[a-z+]+:\/\/)?(?:[^@/\s]+@)?(?:www\.)?github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(text);
  if (github) return `github.com/${github[1]}/${github[2]}`.toLowerCase();
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(text) && !fs.existsSync(text)) return `github.com/${text.replace(/\.git$/i, '')}`.toLowerCase();
  if (/^[a-z+]+:\/\//i.test(text)) return text.replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/i, '').replace(/\.git\/?$/i, '').replace(/\/+$/, '').toLowerCase();
  return `path:${path.resolve(text).replace(/\\/g, '/').replace(/\.git\/?$/i, '').replace(/\/+$/, '').toLowerCase()}`;
}

// The checkout's own key: origin's URL, else its top folder.
function checkoutKey(dirs) {
  return repoKey(configValue(configText(dirs), 'remote', 'origin', 'url')) || `path:${dirs.root.replace(/\\/g, '/').toLowerCase()}`;
}

// A push or new pull request read as { repo, home, branches, all, base, remote, dirs } against the checkout, or null
// outside one: `repo` is where it goes, `home` the checkout's own repository (origin), `base` the
// default branch (null when none is recorded), which the push floor owns and which never ties, `remote` the named
// remote a push goes to, and `dirs` the checkout's own folders.
function branchTarget(effect) {
  const dirs = gitDirs(effect.folder);
  if (!dirs) return null;
  const config = configText(dirs);
  const current = currentBranch(dirs);
  if (effect.kind === 'pr-create') {
    const repo = effect.repo ? repoKey(effect.repo) : checkoutKey(dirs);
    const branch = effect.head || current;
    return { repo, home: checkoutKey(dirs), branches: branch ? [branch] : [], all: false, base: defaultBranch(dirs, 'origin') };
  }
  const word = String(effect.remote || '') || (current && configValue(config, 'branch', current, 'remote')) || 'origin';
  const named = /^[A-Za-z0-9._-]+$/.test(word);
  const url = named ? configValue(config, 'remote', word, 'url') : word;
  const repo = url ? repoKey(url) : checkoutKey(dirs);
  // A URL naming the checkout's own repository has origin's default branch.
  const base = named ? defaultBranch(dirs, word) : (repo === checkoutKey(dirs) ? defaultBranch(dirs, 'origin') : null);
  const branches = [];
  for (const destination of effect.destinations && effect.destinations.length ? effect.destinations : ['HEAD']) {
    let name = String(destination);
    if (name === 'HEAD' || name === '@') name = current || '';
    else if (/^refs\/heads\//.test(name)) name = name.slice('refs/heads/'.length);
    else if (/^refs\//.test(name)) name = '';
    if (name && !branches.includes(name)) branches.push(name);
  }
  return { repo, home: checkoutKey(dirs), branches, all: Boolean(effect.all), base, remote: named && url ? word : null, dirs };
}

// ---- The record ----

class GateChats {
  // `directory` is the user-state folder (toolkit-user-state.cjs); `now` returns milliseconds.
  constructor({ directory, now = () => Date.now() } = {}) {
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('GateChats needs an absolute user-state folder');
    this.folder = path.join(directory, 'gate-chats');
    this.now = now;
  }

  fileOf(hash) { return path.join(this.folder, `${hash}.json`); }

  // { record } for one chat, { missing: true } when it has none, { broken } when its file exists and
  // cannot be read, { unreadable } when the folder cannot be read at all.
  read(hash) {
    let text;
    try { text = fs.readFileSync(this.fileOf(hash), 'utf8'); } catch (error) {
      if (error && error.code === 'ENOENT') {
        try { fs.statSync(this.folder); return { missing: true }; } catch (folderError) {
          return folderError && folderError.code === 'ENOENT' ? { missing: true } : { unreadable: folderError.code || 'error' };
        }
      }
      if (error && error.code === 'ENOTDIR') return { unreadable: 'ENOTDIR' };
      return { broken: error.code || 'error' };
    }
    try {
      const record = JSON.parse(text);
      if (!record || record.schema !== SCHEMA || record.hash !== hash || !GATES.includes(record.gate) || !STATES.includes(record.state)) return { broken: 'format' };
      return { record };
    } catch { return { broken: 'format' }; }
  }

  // Every readable record, newest change first; broken files are skipped.
  list() {
    let names;
    try { names = fs.readdirSync(this.folder); } catch { return []; }
    const out = [];
    for (const name of names) {
      const hash = name.endsWith('.json') ? name.slice(0, -5) : '';
      if (!HASH.test(hash)) continue;
      const read = this.read(hash);
      if (read.record) out.push(read.record);
    }
    return out.sort((left, right) => String(right.changed_at).localeCompare(String(left.changed_at)));
  }

  // Writes one record atomically and drops records unchanged for 30 days.
  write(record) {
    fs.mkdirSync(this.folder, { recursive: true });
    const stamped = { ...record, changed_at: new Date(this.now()).toISOString() };
    const file = this.fileOf(record.hash);
    const temporary = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(stamped, null, 2)}\n`);
    fs.renameSync(temporary, file);
    this.prune();
    return stamped;
  }

  prune() {
    const cutoff = this.now() - KEEP_MS;
    let names = [];
    try { names = fs.readdirSync(this.folder); } catch { return; }
    for (const name of names) {
      const file = path.join(this.folder, name);
      try {
        const record = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (record && record.schema === SCHEMA && Date.parse(record.changed_at) < cutoff) fs.unlinkSync(file);
      } catch { /* a broken or foreign file stays for the owner to see */ }
    }
  }

  // The records a `--chat` value names: a raw id, its hash or a name, newest first.
  find(value) {
    const text = String(value || '').trim();
    if (!text) return [];
    const hash = HASH.test(text) ? text : chatHash(text);
    return this.list().filter(record => record.hash === hash || record.id === text || (record.name && record.name === text));
  }

  // Whether the call that tied a chat took. `asked` is on the record until that was seen: `session`, the chat a plan was
  // bound for, whose binding (programme-checkpoint.cjs) then names it, or `remote`, where a branch that was not there was
  // pushed, which leaves a ref in that checkout (`common`, its git folder), and `unseen` with them, where this clone notes none:
  // then git's own no to that name must say as well that it did not go out (`notSent(asked)`). What cannot be read, a tie with nothing to
  // see, and that of a chat marked done took.
  #took({ asked, tie, state }, notSent) {
    if (state === 'done') return true;
    if (asked?.unseen && !notSent({ ...asked, branch: tie.branch })) return true;
    if (asked?.remote) return mayHave(asked, tie.branch, asked.remote);
    if (!asked?.session) return true;
    try { return JSON.parse(fs.readFileSync(path.join(path.dirname(this.folder), 'programme-sessions', `${asked.session}.json`), 'utf8')).assignment.toLowerCase() === tie.plan; } catch (error) { return error.code !== 'ENOENT'; }
  }

  // ---- The receiver-side decision ----

  // { deny } or { notes } (each { text, step }): what a gate chat may do for its job. `chat` is { id, host, gate, job,
  // jobQuoted, assignment, name }: job is parseJob's result (or null), jobQuoted whether the brief's first Job line was passed over,
  // assignment the brief's Assignment text, `call` what names this call later ({ call, background }) and runs(asked) whether
  // the call that `asked` names may still be running, null where that cannot be told, and notSent(asked) whether git said there that it has no such branch.
  // Writes the tie when the call is allowed.
  judge({ chat, effects }) {
    const notes = [];
    if (!chat || !GATES.includes(chat.gate) || typeof chat.id !== 'string' || !ID.test(chat.id) || !Array.isArray(effects)) return { notes };
    const wanted = tiesFor(chat, effects, notes);
    if (wanted.error) return { deny: PREFIX + wanted.error, notes };
    if (!wanted.ties.length) return { notes };
    const hash = chatHash(chat.id);
    const read = this.read(hash);
    if (read.unreadable) return { notes: [...notes, note(`this computer's gate chat record could not be read (${read.unreadable}), so this ${chat.gate} call was let through unchecked.`)] };
    if (read.broken) {
      if (chat.gate === 'G2') return { deny: `${PREFIX}this review chat's record (${this.fileOf(hash)}) exists but cannot be read (${read.broken}), so a verdict that may be its second is refused. Stop here and report it to the controller: a fresh G2 chat posts this review.`, notes };
      return { notes: [...notes, note(`this chat's record could not be read (${read.broken}), so this ${chat.gate} call was let through unchecked.`)] };
    }
    const record = read.record || null;
    if (record && record.state === 'lost') return { deny: `${PREFIX}this ${record.gate} chat was marked lost${record.lost_reason ? ` (${record.lost_reason})` : ''}, so its job went to a successor chat. Stop here and report to the controller.`, notes };
    if (record && record.state === 'closed') return { deny: `${PREFIX}this ${record.gate} chat's gate record was closed by the controller${record.closed_reason ? ` (${record.closed_reason})` : ''}, so its branch is free for a successor builder. Stop here and report to the controller: if this chat is to carry on, recording its live assignment for it again (gate-session --host-session) opens it.`, notes };
    const own = record?.tie && this.#took(record, chat.notSent) ? record.tie : null;
    if (record && record.state === 'done' && !record.tie) return { deny: `${PREFIX}this ${record.gate} chat's job is marked done, so it takes no new work. Stop here and report to the controller.`, notes };
    const job = (record && record.job) || (chat.job ? chat.job.text : null);
    const tie = wanted.ties[0];
    if (wanted.ties.length > 1) return { deny: `${PREFIX}${describeMany(chat.gate, wanted.ties)} One ${chat.gate} chat does one job, so this call is refused. Run it for this chat's own job only.`, notes };
    if (own && !sameTie(own, tie)) return { deny: PREFIX + otherJob(chat.gate, own, tie), notes };
    // One that has not ended may still take.
    const runs = Boolean(record?.tie && !own && record.asked.call && !sameTie(record.tie, tie)) && chat.runs(record.asked);
    if (runs === null) notes.push(note(`this chat's log could not be read, so its call for ${describe(chat.gate, record.tie)} was taken for one that ended and did not take.`));
    if (runs) return { deny: `${PREFIX}this chat's call for ${describe(chat.gate, record.tie)} has not ended yet, so one for ${describe(chat.gate, tie)} is refused. Wait for its end: if it failed, send this one again${record.asked.background ? ' (an hour after it was sent, where no notice of its end came)' : ''}. If it took, stop here and report to the controller.`, notes };
    const expected = expectedTie(chat, record, effects.some(effect => effect?.kind === 'plan' && effect.bind === true));
    const passed = chat.jobQuoted ? passedOver(chat.gate, expected && (!own || sameTie(expected, own)) && (chat.job || parseJob(job))) : '';
    if (own) {
      // A chat at work keeps its record: a refresh at most once a day, so the 30-day prune never frees a live job. That
      // its tie took is kept at once.
      if (record.asked || !(this.now() - Date.parse(record.changed_at) < DAY_MS)) {
        try { this.write({ ...record, asked: null }); } catch (error) { notes.push(note(`this chat's record could not be refreshed (${error.code || error.message}), so it is kept 30 days from its last change.`, CARRY_ON)); }
      }
    } else {
      if (expected && !sameTie(expected, tie)) return { deny: `${PREFIX}${briefMismatch(chat.gate, job, expected, tie)}${passed && ` Also, ${passed}`}`, notes };
      let successor = null;
      if (chat.gate !== 'G2') {
        const holders = this.holders(hash, chat.gate, tie);
        // A done chat still holds its job: only a chat marked lost, or a builder whose gate record was closed, frees
        // it for one successor.
        const open = holders.find(other => !FREED.includes(other.state));
        if (open) return { deny: PREFIX + heldElsewhere(chat.gate, tie, open), notes };
        const freed = holders.find(other => FREED.includes(other.state));
        if (freed) successor = freed.hash;
      }
      const at = new Date(this.now()).toISOString();
      const next = {
        schema: SCHEMA, hash, id: chat.id, name: (record && record.name) || chat.name || null, host: (record && record.host) || chat.host || null,
        gate: chat.gate, job: job || null, repo: tie.repo || (record && record.repo) || null, state: chat.gate === 'G2' ? 'done' : (record ? record.state : 'open'),
        opened_at: (record && record.opened_at) || at, tied_at: at, tie, asked: wanted.asked && { ...wanted.asked, ...chat.call, at }, done_at: chat.gate === 'G2' ? at : (record && record.done_at) || null,
        successor_of: (record && record.successor_of) || successor, lost_reason: null,
      };
      try { this.write(next); } catch (error) { notes.push(note(`this chat's tie to ${describe(chat.gate, tie)} could not be saved (${error.code || error.message}), so later calls are not checked against it.`)); }
    }
    // The one way out for a call that was judged and goes through. The word goes with each of them: nothing here knows whether
    // an earlier one reached the chat, as another check may refuse the call and a refusal takes no note with it.
    if (passed) notes.push(note(passed));
    return { notes };
  }

  // The other chats of `gate` tied to the same job, freed ones included.
  holders(hash, gate, tie) { return this.list().filter(other => other.hash !== hash && other.gate === gate && other.tie && sameTie(other.tie, tie) && (other.asked?.remote || this.#took(other))); }

  // The builder (G1) record under `hash`, or null; throws when it cannot be read.
  builder(hash) {
    const read = this.read(hash);
    if (read.unreadable || read.broken) throw Object.assign(new Error(`this computer's gate chat record could not be read (${read.unreadable || read.broken})`), { code: 'UNREADABLE' });
    return read.record?.gate === 'G1' ? read.record : null;
  }

  // The open builder chats of `repository` (owner/name) on this computer that no gate record names: tied to one
  // of its branches and at work in the last day, with a hash outside `recorded` (a Set). The lane count cannot
  // see them, so whoever prints the count names them (programme-takeover-work.cjs unseenChats), never counts them.
  unrecorded({ repository, recorded }) {
    const repo = repoKey(repository);
    return this.list().filter(record => record.gate === 'G1' && record.state === 'open' && record.tie?.repo === repo
      && !recorded.has(record.hash) && this.now() - Date.parse(record.changed_at) < DAY_MS);
  }

  // Marks a chat lost (`lost`) or done (`done`). Done keeps the job held; a lost or closed chat stays as it is.
  // Returns the record, or throws with a plain message.
  mark(value, state, reason) {
    if (!['lost', 'done'].includes(state)) throw new Error(`unknown state ${state}`);
    const found = this.find(value);
    if (!found.length) throw Object.assign(new Error(`no gate chat on this computer's record matches "${value}". A chat that never posted, pushed or saved for its job holds no job, so nothing needs freeing.`), { code: 'NOT_FOUND' });
    const live = found.filter(record => !FREED.includes(record.state));
    const record = live[0] || found[0];
    if (live.length > 1) throw Object.assign(new Error(`"${value}" names ${live.length} chats on record; name one by its id or hash: ${live.map(item => item.hash).join(', ')}`), { code: 'AMBIGUOUS' });
    if (FREED.includes(record.state)) return { record, unchanged: true };
    if (state === 'done' && record.state === 'done') return { record, unchanged: true };
    const at = new Date(this.now()).toISOString();
    const next = state === 'lost' ? { ...record, state, lost_reason: reason, lost_at: at } : { ...record, state, done_at: at };
    return { record: this.write(next), unchanged: false };
  }

  // Ends a builder chat's hold on its branch when the controller closes its gate record (`programme.cjs
  // gate-session --closed`, INT-TK421-1705): this computer's G1 record with `hash` (chatHash of the host session
  // the controller recorded) turns closed, which frees its branch for one successor as lost does. Only a G1: a
  // G2 is done at its verdict, and a G0's plan is not handed on. Returns { record, unchanged }, or null when this
  // computer keeps no G1 record under that hash; throws when the record cannot be read or written.
  release(hash, reason) {
    const record = this.builder(hash);
    if (!record) return null;
    if (FREED.includes(record.state)) return { record, unchanged: true };
    return { record: this.write({ ...record, state: 'closed', closed_reason: reason, closed_at: new Date(this.now()).toISOString() }), unchanged: false };
  }

  // Opens a builder chat release() closed, when the controller binds a live assignment to it: { record }, or
  // { held } (the other builder chat that holds its branch now, so this one stays closed), or null when the
  // chat is not a closed builder. Throws when the record cannot be read or written.
  reopen(hash) {
    const record = this.builder(hash);
    if (!record || record.state !== 'closed') return null;
    const held = record.tie && this.holders(hash, 'G1', record.tie).find(other => !FREED.includes(other.state));
    if (held) return { held };
    return { record: this.write({ ...record, state: 'open', closed_reason: null, closed_at: null, reopened_at: new Date(this.now()).toISOString() }) };
  }
}

// The controller's close of a builder's gate record, on this computer: each of `hashes` is released (release)
// in the records under `directory` (default: the user-state folder). Returns `released <n>` (the records it
// closed now) or `not released (<why>)`; never throws, since the close itself is already recorded.
function releaseClosed({ directory, hashes, reason, now }) {
  try {
    const chats = new GateChats({ directory: directory || require('./toolkit-user-state.cjs').userStateDirectory(), ...(now ? { now } : {}) });
    return `released ${hashes.map(hash => chats.release(hash, reason)).filter(result => result && !result.unchanged).length}`;
  } catch (error) { return `not released (${error.code || error.message})`; }
}

// The controller's binding of a live assignment to the builder chat with `hash`, on this computer: opens it
// again where it was closed (reopen). Returns `reopened 1`, `not reopened (<why>)`, or null with nothing to
// open; never throws, since the binding itself is already recorded.
function reopenClosed({ directory, hash }) {
  try {
    const result = new GateChats({ directory: directory || require('./toolkit-user-state.cjs').userStateDirectory() }).reopen(hash);
    if (!result) return null;
    return result.held ? `not reopened (${result.held.name || result.held.id} holds ${describe('G1', result.held.tie)}, and a branch has one builder)` : 'reopened 1';
  } catch (error) { return `not reopened (${error.code || error.message})`; }
}

// The ties a call wants for this chat's gate, from its effects: { ties, asked } or { error }: `asked` is what will show
// that the call took, null where nothing can; what a push says of it, a new pull request of the same name never wipes.
function tiesFor(chat, effects, notes) {
  const ties = [];
  let asked;
  const add = tie => { if (!ties.some(seen => sameTie(seen, tie))) ties.push(tie); };
  for (const effect of effects) {
    if (!effect || typeof effect !== 'object') continue;
    if (chat.gate === 'G2' && effect.kind === 'verdict' && /^[0-9a-f]{40}$/.test(effect.head || '')) add({ head: effect.head });
    if (chat.gate === 'G0' && effect.kind === 'plan' && typeof effect.plan === 'string' && effect.plan) {
      add({ plan: effect.plan.toLowerCase() });
      if (effect.bind && effect.session) asked = { session: chatHash(effect.session).slice(0, 16) };
    }
    if (chat.gate === 'G1' && (effect.kind === 'push' || effect.kind === 'pr-create')) {
      let target;
      try { target = branchTarget(effect); } catch (error) { notes.push(note(`the branch this call ${effect.kind === 'push' ? 'pushes' : 'proposes'} could not be read (${error.code || error.message}), so it was let through unchecked.`)); continue; }
      // Only the checkout's own repository is the builder's job; the evidence store or another repository is not.
      if (!target || !target.repo || target.repo !== target.home) continue;
      if (target.all) return { error: `this push sends every branch of ${target.repo}. A G1 chat pushes its own pull request's branch only: push that branch by name.` };
      // With no default branch recorded (a fresh clone of a new repository has no origin/HEAD and tracks no
      // branch), main and master are taken as it, so a scratch repository's first push never ties (#1808 row 43).
      const base = branch => (target.base ? branch === target.base : ['main', 'master'].includes(branch));
      for (const branch of target.branches) if (!base(branch)) {
        add({ repo: target.repo, branch });
        if (asked !== null && effect.kind === 'push' && branch !== currentBranch(target.dirs) && !mayHave(target.dirs, branch, target.remote)) asked = !target.remote ? null : keepsNote(target.dirs, branch, target.remote) ? { remote: target.remote, common: target.dirs.common } : effect.once?.includes(branch) ? { unseen: true, remote: target.remote, common: target.dirs.common } : null;
      }
    }
  }
  return { ties, asked: asked ?? null };
}

function sameTie(left, right) {
  if (!left || !right) return false;
  if (left.head !== undefined || right.head !== undefined) return left.head === right.head;
  if (left.plan !== undefined || right.plan !== undefined) return left.plan === right.plan;
  return left.repo === right.repo && left.branch === right.branch;
}

// The tie a chat's own brief fixes before its first effect: a G2's `Job: PR <n> at <head>`, a G0's plan. A parked
// G0 (`Job: plan next`) is tied by the bind (`binds`) of the id its go-ahead gives, which the programme refuses
// unless that id is open on the task and no other chat's; a save before any bind goes by its Assignment line.
function expectedTie(chat, record, binds) {
  const job = chat.job || (record && record.job ? parseJob(record.job) : null);
  if (chat.gate === 'G2' && job && job.kind === 'pr' && job.head) return { head: job.head };
  if (chat.gate === 'G0' && !(binds && job && job.kind === 'plan' && !job.plan)) { const plan = planOf(job, chat.assignment); return plan ? { plan } : null; }
  return null;
}

// What a chat is told whose brief's first Job line is quoted for certain: which line its call was checked against instead. `job` is
// the one that stands outside, where the call is checked at all; only a G2's head and a G0's plan are.
function passedOver(gate, job) {
  return `${require('./toolkit-gate-brief.cjs').passedOver(['Job'])}, so this ${gate} call was checked against ${job?.[gate === 'G2' ? 'head' : 'plan'] ? `\`Job: ${job.text}\` instead` : 'no `Job:` line'}.`;
}

function describe(gate, tie) {
  if (gate === 'G2' || tie.head) return `head ${short(tie.head)}`;
  if (gate === 'G0' || tie.plan) return `plan ${tie.plan}`;
  return `branch ${tie.branch} of ${tie.repo}`;
}

function describeMany(gate, ties) { return `this call is for ${ties.map(tie => describe(gate, tie)).join(' and ')}.${gate === 'G0' ? ` ${planName(null)}` : ''}`; }

// The naming rule a G0 meets when one plan goes by two names.
function planName(plan) {
  const name = plan ? `\`${plan}\`` : 'its plan name';
  return `If this is the same plan under another name: a G0's plan bind (\`--assignment\`) and evidence folder (\`evidence/<plan>/\`) both use ${name}, from the brief's \`Job: plan <name>\` line, else the first word of its Assignment line.`;
}

function otherJob(gate, own, tie) {
  if (gate === 'G2') return `this review chat already gave its verdict for head ${short(own.head)}; one G2 chat reviews one round, so a verdict for head ${short(tie.head)} needs a fresh G2 chat. Stop here and report to the controller.`;
  if (gate === 'G1') return `this builder chat builds ${describe(gate, own)}; the next pull request (here ${tie.branch}) starts a fresh builder from the handover file. Stop here and report to the controller.`;
  return `this planning chat plans ${own.plan}; another plan (here ${tie.plan}) starts a fresh G0 chat. ${planName(own.plan)} Stop here and report to the controller.`;
}

function briefMismatch(gate, job, expected, tie) {
  if (gate === 'G2') return `this review chat's brief says \`Job: ${job}\`, but this verdict is for head ${short(tie.head)}. A review of another head is a fresh G2 chat. Stop here and report to the controller.`;
  if (job === PARKED_PLAN) return `this planning chat is parked (\`Job: ${job}\`) and its Assignment line names ${expected.plan}, but this call is for plan ${tie.plan} and comes before any bind. Bind the assignment id your go-ahead gives first; its evidence then goes under that id. With no go-ahead yet, wait for it.`;
  return `this planning chat's brief is for plan ${expected.plan}, but this call is for plan ${tie.plan}. Another plan starts a fresh G0 chat. ${planName(expected.plan)} Stop here and report to the controller.`;
}

function heldElsewhere(gate, tie, other) {
  const who = other.name ? `${other.name} (${other.id})` : other.id;
  return `the ${gate} chat ${who} on this computer already holds ${describe(gate, tie)}. ${gate === 'G1' ? `A builder whose gate record the controller closed (\`${closeCommand()}\`) holds nothing. ` : ''}A second chat on one job comes only when the old one cannot be reused or found (failed, stopped, gone or faulty) or a required model, effort or app switch needs one: the controller then marks it lost with \`node ${quotedPath(scriptPath())} lost --chat ${other.id} --reason "<why>"\`, and this chat may go on.`;
}

// The controller's close of a gate record, as a session on this computer runs it.
function closeCommand() {
  try { return require('./toolkit-user-state.cjs').programmeCommand('gate-session --issue <n> --assignment <id> --closed'); } catch { return 'gate-session --issue <n> --assignment <id> --closed'; }
}

function scriptPath() {
  try { return require('./toolkit-user-state.cjs').managedScript('toolkit-gate-chats.cjs'); } catch { return SCRIPT; }
}

// ---- Command line ----

const USAGE = `Usage:
  node ${SCRIPT} show [--chat <id|hash|name>] [--json]
  node ${SCRIPT} lost --chat <id|hash|name> --reason <why>
  node ${SCRIPT} done --chat <id|hash|name>

lost: the controller marks a gate chat it cannot reuse or find (failed, stopped, gone or faulty), or one a
required model, effort or app switch replaces; that frees its job for one successor chat.
done: marks a chat's job finished; the chat takes no new job and its job stays held (lost frees it, and so does
the controller recording a builder's close with gate-session --closed).
`;

function option(argv, name) {
  const at = argv.findIndex(word => word === name || word.startsWith(`${name}=`));
  if (at < 0) return null;
  return argv[at] === name ? (argv[at + 1] ?? '') : argv[at].slice(name.length + 1);
}

function line(record) {
  const tie = record.tie ? describe(record.gate, record.tie) : 'no job yet';
  return `${record.hash}  ${record.gate}  ${record.state.padEnd(4)}  ${tie}${record.job ? `  (Job: ${record.job})` : ''}${record.name ? `  ${record.name}` : ''}  ${record.id}${record.lost_reason ? `  lost: ${record.lost_reason}` : ''}${record.closed_reason ? `  closed: ${record.closed_reason}` : ''}`;
}

function main(argv = process.argv.slice(2), { directory, now, write = text => process.stdout.write(text), error = text => process.stderr.write(text) } = {}) {
  const command = argv[0];
  if (!['show', 'lost', 'done'].includes(command)) { error(USAGE); return 2; }
  let chats;
  try { chats = new GateChats({ directory: directory || require('./toolkit-user-state.cjs').userStateDirectory(), ...(now ? { now } : {}) }); } catch (problem) { error(`Toolkit gate chats: ${problem.message}\n`); return 1; }
  const chat = option(argv, '--chat');
  if (command === 'show') {
    const records = chat ? chats.find(chat) : chats.list();
    if (argv.includes('--json')) write(`${JSON.stringify({ schema: 'toolkit.gate-chats.v1', chats: records }, null, 2)}\n`);
    else write(records.length ? `${records.map(line).join('\n')}\n` : 'No gate chats on this computer\'s record.\n');
    return 0;
  }
  if (!chat) { error(`${command} needs --chat <id|hash|name>.\n\n${USAGE}`); return 2; }
  const reason = option(argv, '--reason');
  if (command === 'lost' && (!reason || !reason.trim() || reason.length > 200 || /[\r\n]/.test(reason))) { error('lost needs --reason "<why the chat cannot be reused or found>" (one line, at most 200 characters).\n'); return 2; }
  try {
    const result = chats.mark(chat, command, command === 'lost' ? reason.trim() : null);
    write(`${result.unchanged ? 'Already ' : 'Marked '}${result.record.state}: ${line(result.record)}\n`);
    return 0;
  } catch (problem) { error(`Toolkit gate chats: ${problem.message}\n`); return 1; }
}

module.exports = Object.freeze({ SCHEMA, GATES, STATES, GateChats, branchTarget, chatHash, main, parseJob, planOf, releaseClosed, reopenClosed, repoKey });
if (require.main === module) process.exitCode = main();
