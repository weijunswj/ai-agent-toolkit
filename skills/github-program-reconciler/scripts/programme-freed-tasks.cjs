'use strict';

// What a full pass does once something a task waited for is there (#1808 row 392): it takes out the met blockers that end by
// themselves (programme-blockers.cjs endsItself), so a ticked row frees each task behind it with no save by the controller. The
// failure it prevents: a release was out and 21 tasks still read "blocked by it" an hour later, each a save of its own.
// The same write leaves a mark on the task, `private.freed` { at, took: the texts that went }, as passes also run where this
// computer's cache is not. The turn-end check's list of freed tasks reads it; no start, lane or status goes by it.
// `helpers` are programme-state.cjs's exports (passed in, not required back).

const { checkBlocker, endsItself } = require('./programme-blockers.cjs');
const { STATUS: { IN_PROGRESS, UNBLOCKED, NEXT_UP } } = require('./programme-queue-numbers.cjs');
const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');

// How long after it was freed a task nobody started is still told to a chat that has not heard it.
const TELL_MS = 3 * 24 * 3600 * 1000;

// Where one blocker stands for a pass: 'over', 'waits' (not met yet, or not read), or null where no pass can end it: a wait that
// can never be met, and one on a task closed but not as completed, as what it was to deliver may not be there.
function standing(text, facts, own) {
  const read = checkBlocker(text, facts, compareVersions, own);
  if (read.result === 'met') return read.kind !== 'task' || read.row || facts.issue(read.target).reason === 'completed' ? 'over' : null;
  return ['unmet', 'unknown'].includes(read.result) ? 'waits' : null;
}

// Takes them out of `docs`, the task documents this pass goes on with, and adds the write to `effects`. A task with one blocker
// that no pass can end keeps them all: a started task that lists only plain words reads as free, so taking out the rest would
// start it (PR 2493 G2 M2). Every pass judges every open task, also one it did not read in full, so a pass that failed is made
// good by the next. It costs one read of each thing waited for, however many wait for it.
function freeTasks({ parent, docs, facts, effects, helpers }) {
  for (const outcome of parent.outcomes) {
    const issue = outcome.issue, doc = docs.get(issue);
    if (!doc?.blockers?.length || !doc.blockers.every(endsItself) || helpers.isFinished(outcome, doc) || doc.private?.frozen) continue;
    const stands = doc.blockers.map(text => standing(text, facts, { issue, parent: parent.parent_issue }));
    if (stands.includes(null) || !stands.includes('over')) continue;
    const met = doc.blockers.filter((text, i) => stands[i] === 'over'), next = takeOut(doc, met);
    docs.set(issue, next);
    const effect = effects.find(entry => entry.kind === 'update_state' && entry.target.issue === issue);
    if (effect) Object.assign(effect, { doc: next, met, fields: [...effect.fields, 'blockers'] });
    else effects.push({ kind: 'update_state', target: { issue }, fields: ['blockers'], doc: next, met });
  }
}

// The document as the write leaves it: only the texts the pass read as met go, so one added a moment ago stays, and where that
// one is no pass's to end, all stay.
function takeOut(doc, met) {
  const took = doc.blockers.every(endsItself) ? doc.blockers.filter(text => met.includes(text)) : [];
  return took.length ? { ...doc, blockers: doc.blockers.filter(text => !took.includes(text)), private: { ...doc.private, freed: { took } } } : doc;
}

// The mark on each write of a task (`time`): a pass that just took something out gets the time its blockers changed; any other
// change of the blockers, and a new gate, drops the mark.
function stampFreed(previous, next, time) {
  const { freed, ...rest } = next?.private || {};
  if (!previous || freed === undefined) return;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), gates = doc => [doc, ...(doc.private?.jobs || [])].map(({ gate }) => gate?.assignment?.id).filter(Boolean);
  const changed = !same(previous.blockers, next.blockers);
  if (changed && !same(previous.private?.freed, freed)) next.private = { ...rest, freed: { at: time, took: freed.took } };
  else if (changed || gates(next).some(id => !gates(previous).includes(id))) next.private = rest;
}

// The mark, or null: one that is not whole, or older than the last change of the blockers (an older Toolkit keeps the mark
// through a change it makes), tells nothing.
function markOf(doc) {
  const { at, took } = doc?.private?.freed || {};
  return Number.isFinite(Date.parse(at)) && at === doc.private.blockers_at && Array.isArray(took) && took.length && took.every(endsItself) ? { at, took } : null;
}

// The tasks a pass freed in the last TELL_MS that can go on now, with the texts that went: [{ issue, at, took }], lowest first: one
// a lane can take, or one with work in progress. One that still waits, is on hold or finished is no news. `board` holds the board's
// facts with the running chats' journal times (programme-state.cjs BoardFactsReader): without them the status of a task at work
// cannot be read (PR 2493 G2 H2).
function freedTasks(parent, docs, { board, taskBand }) {
  const news = ({ status, held }) => [UNBLOCKED, NEXT_UP].includes(status) || (status === IN_PROGRESS && !held);
  return parent.outcomes.map(outcome => ({ outcome, doc: docs.get(outcome.issue), mark: markOf(docs.get(outcome.issue)) }))
    .filter(({ outcome, doc, mark }) => mark && board.now - Date.parse(mark.at) < TELL_MS && news(taskBand(outcome, doc, board)))
    .map(({ outcome, mark }) => ({ issue: outcome.issue, ...mark })).sort((a, b) => a.issue - b.issue);
}

module.exports = Object.freeze({ freeTasks, freedTasks, stampFreed, takeOut });
