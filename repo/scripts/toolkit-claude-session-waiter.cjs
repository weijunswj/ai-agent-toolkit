#!/usr/bin/env node
'use strict';

// Wakes a quiet controller chat when a session it started returns (#1808). The turn-end owed check
// (toolkit-owed-check-hook.cjs) asks for it while such sessions are at work; the controller starts it as a
// background command, and its end is what opens a turn in that chat.
//
// The failure it prevents: the Claude desktop app continues a chat by itself only once none of the sessions it
// started is working. With several at work, ready builders sat for about 8 hours on 7 and 8 December 2026, and for
// an hour on 17 December while the owner saw only ".".
//
// It watches the app's session files with the system's file-change events. One thing raises no such event: the checks of a
// build finishing with nobody told, so that alone is read on a timer (CHECKS_MS, toolkit-owed-checks-done.cjs), which
// asks GitHub only while such a build waits (#1808 row 258). What counts as
// a return is the owed check's own reading (resultsOwed), less what that check already told this chat. Reading once
// after the watch is up leaves no gap: a return since the last turn end is found then.
//
// One per chat: the newest start takes the chat's claim file, and an older one sees that and ends, while the turn
// that started the newer one still runs. Whether one runs is the app's own answer (the turn end's `background_tasks`),
// never a file's: after a restart of the app a program may live on whose end wakes nobody.
//
// What it cannot do: wake a chat while the app is closed or the computer sleeps, or see a session in the cloud or on
// another computer. An app that stops it opens no turn; the next turn end asks for it again
// when it ran at an earlier one, else once the sessions at work change or a day has passed.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TurnEnd, hashOf, patiently } = require('./toolkit-owed-turn-end.cjs');
const { sessionFiles, startStep, titles } = require('./toolkit-claude-desktop-chat.cjs');

// Returns this close together arrive as one.
const SETTLE_MS = 20 * 1000;
// How often the builds left waiting on their checks are read.
const CHECKS_MS = 5 * 60 * 1000;
// The returns a claim keeps as reported; far more than one turn brings.
const REPORTED_MAX = 100;
const owedCheck = () => require('./toolkit-owed-check-hook.cjs');

// The sessions one controller chat started, read as its turn end reads them.
class StartedSessions {
  #chat; #self; #env; #deps; #cwd;
  #ended = new Map();
  constructor({ env, cwd, deps = {} }) {
    this.#chat = String(env.CLAUDE_CODE_SESSION_ID || '');
    this.#self = String(env.CLAUDE_CODE_HOST_SESSION_ID || '');
    this.#env = env; this.#deps = deps; this.#cwd = cwd;
  }
  // The file that names this chat's one waiter ({ id }) and the returns its waiters reported ({ reported }): the
  // turn a return opens starts the next waiter before its own end notes that return as told.
  get claim() { return owedCheck().stateFile(this.#chat, this.#deps).replace(/\.json$/, '.waiter'); }
  get folders() { return [...new Set(sessionFiles(this.#env, this.#deps).map(file => path.dirname(file)))]; }
  // Whether a changed file may be a return: a session this chat started whose turn ended since this last saw it, or
  // one that cannot be told. The app also rewrites these files for a title or a pull request's state.
  returned(folder, name) {
    if (name === null) return true;
    if (!/^local_.*\.json$/.test(name)) return false;
    try {
      const doc = JSON.parse(patiently(() => fs.readFileSync(path.join(folder, name), 'utf8')));
      const ended = Number(doc.lastTurnEdgeAt);
      if (doc.spawnedFrom?.sessionId !== this.#self || !(ended >= Number(doc.latestUserFrameAt || 0)) || this.#ended.get(name) === ended) return false;
      this.#ended.set(name, ended);
      return true;
    } catch (error) { return error.code !== 'ENOENT'; }
  }
  // { items, working, left }: the returns this chat was not told of, the sessions still at work and the words for session
  // files not read, or null; with `checks`, also the builds whose checks finished with no hand-over. GitHub not answering leaves those to the next read and the turn end.
  read({ checks = false } = {}) {
    const hook = owedCheck();
    const nowMs = this.#deps.nowMs ?? Date.now();
    const projects = path.join(this.#env.CLAUDE_CONFIG_DIR || path.join(this.#deps.home || os.homedir(), '.claude'), 'projects');
    // Found by its id in any project's folder; the path given is only a place to look from.
    const found = new (require('./toolkit-side-turns.cjs').SideTranscripts)(path.join(projects, '-', '-')).find([this.#chat]);
    const memory = hook.chatMemory(this.#chat, this.#deps).read();
    if (!found || !memory) throw new Error(found ? 'what this chat was already told could not be read' : 'this chat\'s transcript was not found');
    const root = require('../../skills/github-program-reconciler/scripts/programme-refresh-trigger.cjs').governedRoot(this.#cwd);
    const repository = hook.boundRepository(root || this.#cwd);
    const transcript = hook.scanTranscript(found.file, this.#chat, nowMs);
    const side = hook.finishedSideSessions(this.#self, this.#env, this.#deps);
    if (side.note) throw new Error(side.note);
    const launches = require('./toolkit-claude-waiting-launches.cjs');
    const archived = new (require('./toolkit-owed-working-chats.cjs').ArchivedChats)({ transcript, side, nowMs });
    const recorded = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs').readGateSessions(repository, this.#deps);
    const { entries: waiting, denied } = launches.turnEnd({ transcript, side, recorded, nowMs, ended: launches.endedOf(memory), dropped: launches.droppedOf(memory) });
    const cover = launches.coverOf(waiting, denied);
    const turn = new TurnEnd({ memory, nowMs, transcript });
    const { items, working } = hook.resultsOwed({ repository, transcript, side, archived, nowMs, self: this.#self, cover, recorded, waiting: [...waiting, ...denied], checkDue: session => turn.checkDue(session), deps: this.#deps });
    // Its own copy of `deps`, since the deadline of a turn end's live reads belongs to one.
    const done = checks ? require('./toolkit-owed-checks-done.cjs').checksDone({ repository, transcript, side, archived, self: this.#self, env: this.#env, deps: { ...this.#deps } }).items : [];
    // A session's message opens a turn by itself.
    return { items: turn.untold([...items.filter(item => item.section !== 'message'), ...done]), working, left: side.left };
  }
}

// What came back and what to do about it: work whose next gate is held (the owner said No to its start) gets the turn
// end's own step, never "start its next gate" (PR 2219 G2 M2).
function returnedText(items) {
  const { HELD_STEPS } = require('./toolkit-claude-waiting-launches.cjs');
  const list = rows => rows.map(item => `- ${item.text}`).join('\n');
  const checks = items.filter(item => item.section === 'checksdone');
  const heads = items.filter(item => item.section === 'newhead');
  const { GO_AHEAD, reviewSteps } = require('./toolkit-owed-parked-gates.cjs');
  const { programmeCommand } = require('./toolkit-user-state.cjs');
  const free = items.filter(item => !HELD_STEPS[item.section] && !checks.includes(item) && !heads.includes(item));
  return [
    ...(free.length ? [`${list(free)}\nAct on each now: read its final report, record it, then send its next step, start its next gate, or archive it once its work is stored.${free.some(item => item.parked) ? ` ${GO_AHEAD}.` : ''}${free.some(item => item.next === 'G2') ? ` ${reviewSteps(args => programmeCommand(args), 'claude-code')}` : ''}`] : []),
    ...(heads.length ? [`${list(heads)}\nRead its builder's final report and record it. ${require('./toolkit-owed-ready-line.cjs').NEW_HEAD}`] : []),
    ...(checks.length ? [`${list(checks)}\n${require('./toolkit-owed-checks-done.cjs').STEP}`] : []),
    ...Object.entries(HELD_STEPS).map(([section, step]) => [items.filter(item => item.section === section), step]).filter(([rows]) => rows.length)
      .map(([rows, step]) => `${list(rows)}\nRead its final report and record it. ${step}`),
  ].join('\n');
}

class SessionWaiter {
  #sessions; #watch; #settleMs; #limitMs; #checksMs;
  #id = crypto.randomUUID();
  #reported = [];
  #watchers = [];
  #settle = null;
  #limit = null;
  #checks = null;
  #done;
  // `limitMs`: with no return for this long it ends and says so, so none outlives a closed app for long; the owed
  // check lists a pause after as long.
  constructor({ sessions, watch = fs.watch, settleMs = SETTLE_MS, limitMs = owedCheck().PAUSE_MS, checksMs = CHECKS_MS }) {
    this.#sessions = sessions; this.#watch = watch; this.#settleMs = settleMs; this.#limitMs = limitMs; this.#checksMs = checksMs;
  }
  // Resolves once, to { outcome, text }: RETURNED, LIMIT, FAILED or REPLACED.
  run() {
    return new Promise(resolve => {
      this.#done = resolve;
      this.#try(() => {
        const { claim, folders } = this.#sessions;
        if (!folders.length) throw new Error('the Claude desktop app has no session files here');
        fs.mkdirSync(path.dirname(claim), { recursive: true });
        this.#follow(path.dirname(claim), name => { if (name === null || name === path.basename(claim)) this.#yield(claim); });
        this.#reported = this.#holder(claim)?.reported ?? [];
        this.#claim(claim);
        for (const folder of folders) this.#follow(folder, name => { if (this.#sessions.returned(folder, name)) this.#soon(); });
        this.#limit = setTimeout(() => this.#try(() => this.#look({ atLimit: true })), this.#limitMs);
        this.#checks = setInterval(() => { try { this.#look({ checks: true }); } catch { /* read again at the next one, and the look at the limit says what fails */ } }, this.#checksMs);
        // A first read that fails, as a busy file can make it on a full computer, is tried again as a later one is.
        let found = true;
        try { found = this.#read().items.length > 0; } catch { /* the look below reads again, and says what fails */ }
        if (found) this.#soon();
      });
    });
  }
  #try(work) { try { work(); } catch (error) { this.#end('FAILED', `it could not watch the sessions this chat started (${String(error?.code || error?.message || error).slice(0, 120)}), so nothing wakes this chat when one returns. Check them with the app's session list now. ${startStep()} If it fails again, file the fault.`); } }
  #follow(folder, changed) {
    const watcher = this.#watch(folder, (event, name) => this.#try(() => changed(name ?? null)));
    watcher.on('error', error => this.#try(() => { throw error; }));
    this.#watchers.push(watcher);
  }
  #claim(file) { patiently(() => fs.writeFileSync(file, JSON.stringify({ id: this.#id, reported: this.#reported.slice(-REPORTED_MAX) }), { mode: 0o600 })); }
  // What the claim file holds, or null: none yet, or one being written, whose write then raises its own event.
  #holder(claim) {
    try { return JSON.parse(patiently(() => fs.readFileSync(claim, 'utf8'))); } catch (error) { if (error.code && error.code !== 'ENOENT') throw error; return null; }
  }
  #yield(claim) {
    const holder = this.#holder(claim);
    if (holder && holder.id !== this.#id) this.#end('REPLACED', 'a newer waiter of this chat took over. Nothing to do.');
  }
  // Looks once returns have settled, and once more when that look found nothing or failed: the app may have been
  // writing the very file read.
  #soon(again = true) {
    this.#settle ??= setTimeout(() => this.#try(() => {
      this.#settle = null;
      try { this.#look(); } catch (error) { if (!again) throw error; }
      if (again && this.#watchers.length) this.#soon(false);
    }), this.#settleMs);
  }
  #read(options) {
    const { items, ...rest } = this.#sessions.read(options);
    return { items: items.filter(item => !this.#reported.includes(hashOf(item.key))), ...rest };
  }
  #look({ atLimit = false, checks = false } = {}) {
    const { items, working, left } = this.#read({ checks });
    const unread = left ? ` Not known: ${left}. Check those with the app's session list.` : '';
    this.#reported.push(...items.map(item => hashOf(item.key)));
    if (items.length) this.#claim(this.#sessions.claim);
    if (items.length) return this.#end('RETURNED', `work came back here.\n${returnedText(items)}${working.length ? ` Still at work: ${titles(working)}. ${startStep()}` : ''}${unread}`);
    if (atLimit && working.length) return this.#end('LIMIT', `its time limit passed, ${Math.round(this.#limitMs / 60000)} minutes with no return. Still at work: ${titles(working)}. Check that each still runs. ${startStep()}${unread}`);
    if (atLimit) this.#end('LIMIT', left ? `no session this chat started is at work any more, of those it could read.${unread}` : 'no session this chat started is at work any more. Nothing to do.');
  }
  #end(outcome, text) {
    clearTimeout(this.#settle);
    clearTimeout(this.#limit);
    clearInterval(this.#checks);
    for (const watcher of this.#watchers.splice(0)) watcher.close();
    this.#done({ outcome, text: `Toolkit session waiter: ${text}` });
  }
}

async function main({ env = process.env, cwd = process.cwd(), stdout = process.stdout, deps, ...options } = {}) {
  const { outcome, text } = await new SessionWaiter({ sessions: new StartedSessions({ env, cwd, deps }), ...options }).run();
  stdout.write(`${text}\n`);
  return outcome === 'FAILED' ? 1 : 0;
}

module.exports = Object.freeze({ CHECKS_MS, SETTLE_MS, SessionWaiter, StartedSessions, main });

if (require.main === module) main().then(code => { process.exitCode = code; });
