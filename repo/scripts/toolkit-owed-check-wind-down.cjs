'use strict';

// The wind-down of a long controller chat (#1808 row 32, owner decision INT-TK421-1691), for the turn-end
// owed check (toolkit-owed-check-hook.cjs). A chat whose transcript passes the check's read window is read
// from its newest part only, so the check asks the owner once, through the controller, whether to wind
// the chat down and hand over to a fresh one. It never asks again in that chat and never forces a rotate.
// On yes the chat starts no new gate or session, lets the ones in flight finish and lands what is ready,
// and at its first quiet point (no landing in flight, no session it started still working) the check asks
// once for the owner to type `controller takeover` in a new chat. On no nothing more is asked.
//
// The failure it prevents: on 10 Dec 2026 the controller's 269 MB transcript passed the 256 MB cap, the check
// gave up on it at every turn end with one note, and its session results and waiting starts went unchecked.
//
// This object owns the wind-down part of the check's per-chat memory ({ asked_at, answer, answered_at,
// takeover_at }); the hook reads and writes the memory file and hands the part in. Pure: no file, git or
// network access.

const ANSWERS = Object.freeze(['yes', 'no']);
// The starts the check names while a chat runs as normal, and when each is left out: while the chat winds down by the owner's
// choice (`wind`), while the takeover it made has open steps (`takeover`, toolkit-owed-check-takeover.cjs), or both.
// While it winds down:
// free build slots, free lanes and freed tasks (a new gate each), landed tasks' agent UAT sessions, gate
// assignments with no launch, gates to park, moved heads' delta reviews (a new session each) and the starts the app refused
// that wait for the owner's next message. A ready line stays only
// while its next gate is parked, since its go-ahead starts nothing new (PR 2079 G2 M1).
// While a takeover has open steps, new plans and builds come last, and governance work and the findings that ask for a new start
// (START_CODES) wait with them; reviews, fix rounds, landings, moved heads and agent UATs go on, so a ready line stays unless its next gate is a build,
// and so does an entry its section marks `goesOn`: a review, a fix round, or a task that continues in its own lane.
const START_SECTIONS = Object.freeze({ slots: ['wind', 'takeover'], freelane: ['wind', 'takeover'], unblocked: ['wind', 'takeover'], unlaunched: ['wind', 'takeover'], park: ['wind', 'takeover'], waitmiss: ['wind', 'takeover'],
  agentuat: ['wind'], moved: ['wind'], controllerfix: ['takeover'], govpause: ['takeover'] });
const START_CODES = Object.freeze(new Set(['TASK_IDLE', 'MERGE_WAIT_IDLE']));
const MIB = 1024 * 1024;
const USAGE = 'Usage: toolkit-owed-check-hook.cjs wind-down yes|no [--session <session id>]\n';

const sizeText = bytes => (bytes >= MIB ? `${Math.round(bytes / MIB)} MB` : `${Math.round(bytes / 1024)} KB`);
const minute = ms => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const when = value => (Number.isSafeInteger(value) && value > 0 ? value : null);

class WindDown {
  #state;

  // `stored`: the wind-down part of the memory as read, or anything else for none. A value that does not
  // read is dropped, so a damaged part asks again rather than staying silent.
  constructor(stored) {
    const value = stored && typeof stored === 'object' ? stored : {};
    const answer = ANSWERS.includes(value.answer) ? value.answer : null;
    this.#state = Object.freeze({ asked_at: when(value.asked_at), answer, answered_at: answer ? when(value.answered_at) : null, takeover_at: when(value.takeover_at) });
  }

  get state() { return this.#state; }

  // True once the owner said yes.
  get winding() { return this.#state.answer === 'yes'; }

  // The state with the owner's answer recorded at `nowMs`.
  record(answer, nowMs) {
    if (!ANSWERS.includes(answer)) throw new TypeError(`the answer is ${ANSWERS.join(' or ')}`);
    return new WindDown({ ...this.#state, answer, answered_at: nowMs });
  }

  // Whether an owed item is left out: a new start, while the chat winds down or, with `takeover`, while its takeover has open steps.
  holds(item, { takeover = false } = {}) {
    const when = Object.hasOwn(START_SECTIONS, item.section) ? START_SECTIONS[item.section] : [];
    return (this.winding && (when.includes('wind') || (item.section === 'ready' && !item.parked)))
      || (takeover && !item.goesOn && (when.includes('takeover') || (item.section === 'ready' && item.next === 'G1') || (item.section === 'findings' && START_CODES.has(item.code))));
  }

  // Those of the `waiting` session starts to name: none while the chat winds down. Each stays in the check's memory
  // (`refused`), so a `wind-down no` names it again (#1808 row 280).
  startsOf(waiting) { return this.winding ? [] : waiting; }

  // The unfinished read of a transcript the scan read only in part (`transcript.window`), or none.
  static windowNotes(transcript) {
    if (!transcript?.window) return [];
    return [{ kind: 'transcript', text: `this session's transcript is past the owed check's read window, so only its newest ${sizeText(transcript.window.read)} was read; anything older comes from the gate-session records on this computer` }];
  }

  // The owed items and notes for this turn end: the one ask once the transcript passed the window, then while
  // winding down each session started after the owner's yes and, at the first quiet point, the handover ask.
  // `side` is the desktop app's sessions this chat started (finishedSideSessions, or null without them),
  // `landing` the live landing read (its `inflight` is null with nothing landing).
  items({ transcript, side, landing }) {
    const items = [];
    const notes = [];
    const state = this.#state;
    if (transcript?.window && !state.asked_at && !state.answer) {
      items.push({ key: 'winddown:ask', section: 'winddown', daily: false,
        text: `this chat's transcript is ${sizeText(transcript.window.size)}; the owed check now reads only its newest ${sizeText(transcript.window.read)}, and the gate-session records on this computer for anything older` });
    }
    if (!this.winding) return { items, notes };
    const since = state.answered_at ?? 0;
    const started = new Map();
    for (const entry of side && !side.note ? side.started : []) {
      if (Number.isFinite(entry.at) && entry.at > since) started.set(entry.session, { title: entry.title, at: entry.at });
    }
    for (const launch of transcript?.launches || []) {
      if (Number.isFinite(launch.at) && launch.at > since && !started.has(launch.session)) started.set(launch.session, { title: launch.title, at: launch.at });
    }
    for (const [session, entry] of started) {
      items.push({ key: `windstart:${session}`, section: 'windstart', daily: false,
        text: `"${entry.title || '(no title)'}" (session_id ${session}) started at ${minute(entry.at)}, after the owner chose to wind down` });
    }
    if (state.takeover_at) return { items, notes };
    if (!side || side.note) {
      notes.push({ kind: 'quietpoint', text: 'the sessions this chat started could not be read from the desktop app\'s session files, so the wind-down\'s quiet point was not checked' });
    } else if (landing?.read && landing.inflight === null && !side.started.some(entry => !entry.archived && entry.running)) {
      items.push({ key: 'winddown:takeover', section: 'takeover', daily: false,
        text: `no landing is in flight and no session this chat started is working (the owner chose to wind down at ${state.answered_at ? minute(state.answered_at) : 'an unknown time'})` });
    }
    return { items, notes };
  }

  // The `wind-down yes|no [--session <id>]` command once the host has its arguments: records the owner's
  // answer in the chat's owed-check memory, keeping the rest of it. `memory(id)` is the host's { read, write }
  // of that memory for an explicit `--session` id or, given null, the chat's own; null when it knows no such
  // session (`refusal` then says why). `leftOut(memory, id)` names the waiting session starts of that chat a yes leaves out, said once.
  // Returns the exit code: 0 recorded, 1 refused (nothing written).
  static command(args, { memory, refusal, leftOut, nowMs, stdout, stderr }) {
    const [answer, flag, value, ...rest] = args;
    if (!ANSWERS.includes(answer) || rest.length || (flag !== undefined && (flag !== '--session' || value === undefined))) {
      stderr.write(USAGE);
      return 1;
    }
    const store = memory(flag ? value : null);
    if (!store) {
      stderr.write(refusal);
      return 1;
    }
    let previous = {};
    const recorded = now => { previous = now || {}; return { ...previous, wind_down: new WindDown(previous.wind_down).record(answer, nowMs).state }; };
    if (!store.update(recorded)) {
      stderr.write('The owner\'s answer could not be saved in the owed check\'s memory, so nothing changed; run the command again.\n');
      return 1;
    }
    stdout.write(answer === 'yes'
      ? 'Recorded the owner\'s answer: yes. This chat now winds down: start no new gate or session, let the ones in flight finish their turns and land what is ready; the owed check asks for `controller takeover` at the first quiet point.\n' + (new WindDown(previous.wind_down).winding ? '' : leftOut(previous, flag ? value : null))
      : 'Recorded the owner\'s answer: no. This chat carries on as normal, and the owed check asks nothing more about winding down.\n');
    return 0;
  }

  // The state after a stop that listed `items`: the ask and the handover ask are each made once.
  after(items, nowMs) {
    const listed = section => items.some(item => item.section === section);
    return new WindDown({ ...this.#state, ...(listed('winddown') ? { asked_at: nowMs } : {}), ...(listed('takeover') ? { takeover_at: nowMs } : {}) });
  }
}

module.exports = Object.freeze({ ANSWERS, START_SECTIONS, WindDown, sizeText });
