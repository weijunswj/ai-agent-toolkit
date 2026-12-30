'use strict';

// What a full pass does once something a task waited for is there (#1808 row 392): it takes the met blockers out of every task
// that lists one, so a ticked row frees each task behind it with no save by the controller, and which tasks were freed, for the
// turn-end check to tell once. The failure it prevents: a release went live and 21 tasks still read "blocked by it" an hour
// later, each met blocker a save of its own. Nothing new is stored: the write stamps `blockers_at` and `unblocked_at` as
// `update --patch` does. `helpers` are programme-state.cjs's exports (passed in, not required back).

const { checkBlocker } = require('./programme-blockers.cjs');
const { IdleStatus } = require('./programme-idle-status.cjs');
const { STATUS: { UNBLOCKED, NEXT_UP } } = require('./programme-queue-numbers.cjs');
const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');

// How long after it was freed a task nobody started is still told to a chat that has not heard it.
const TELL_MS = 3 * 24 * 60 * 60 * 1000;

// Words after the clause that name a day no check reads (`2 Jan`, `Friday`), or the owner.
const DAY_WORDS = /\b(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|next (?:week|month|year)|[0-9]{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|june?|july?|aug|sep|oct|nov|dec)[a-z]{0,6}|(?:jan|feb|mar|apr|may|june?|july?|aug|sep|oct|nov|dec)[a-z]{0,6} [0-9]{1,2}(?:st|nd|rd|th)?)\b/i;
const OWNER_WORD = /\bowner\b/i;

// Whether a pass may take this blocker out by itself: checkBlocker, the one answer every reader takes, says it is met. Three that
// are met stay for the controller, whom UNBLOCKED or BLOCKER_CLOSED asks: one on the owner, as a record since that day may be
// about anything, one whose words name such a day or the owner, and one on a task closed but not as completed, as what it was to
// deliver may not be there. One that `holds the owner test` names the owner for what it holds: once it goes, the owner is asked.
function over(text, facts, own) {
  const read = checkBlocker(text, facts, compareVersions, own);
  const words = text.slice(text.indexOf(': '));
  return read.result === 'met' && read.kind !== 'owner' && !DAY_WORDS.test(words) && (Boolean(read.holds?.owner_test) || !OWNER_WORD.test(words)) && (read.kind !== 'task' || Boolean(read.row) || facts.issue(read.target).reason === 'completed');
}

// Takes them out of `docs`, the task documents this pass goes on with, and adds the write to `effects`. Every pass judges
// every open task, also one it did not read in full, so a pass that failed is made good by the next. It costs one read of each
// thing waited for, however many wait for it.
function freeTasks({ parent, docs, facts, effects, helpers }) {
  for (const outcome of parent.outcomes) {
    const issue = outcome.issue, doc = docs.get(issue);
    if (!doc?.blockers?.length || helpers.isFinished(outcome, doc) || doc.private?.frozen) continue;
    const met = doc.blockers.filter(text => over(text, facts, { issue, parent: parent.parent_issue }));
    if (!met.length) continue;
    const next = { ...doc, blockers: withoutMet(doc.blockers, met) };
    docs.set(issue, next);
    const effect = effects.find(entry => entry.kind === 'update_state' && entry.target.issue === issue);
    if (effect) Object.assign(effect, { doc: next, met, fields: [...effect.fields, 'blockers'] });
    else effects.push({ kind: 'update_state', target: { issue }, fields: ['blockers'], doc: next, met });
  }
}

// The blockers a write leaves on the document as it stands then: only the texts the pass read as met go, so one added a moment
// ago stays.
const withoutMet = (blockers, met) => (blockers || []).filter(text => !met.includes(text));

// The tasks freed in the last TELL_MS that a lane can take: they read UNBLOCKED or NEXT UP, and no gate took them up since.
// [{ issue, at }], lowest first.
function freedTasks(parent, docs, { now, boardFacts, taskBand }) {
  const facts = boardFacts(parent, docs, { now });
  return parent.outcomes.map(outcome => [outcome, docs.get(outcome.issue)])
    .filter(([outcome, doc]) => doc && IdleStatus.freed(doc) && Date.parse(now) - Date.parse(doc.private.unblocked_at) < TELL_MS && [UNBLOCKED, NEXT_UP].includes(taskBand(outcome, doc, facts).status))
    .map(([{ issue }, doc]) => ({ issue, at: doc.private.unblocked_at })).sort((a, b) => a.issue - b.issue);
}

module.exports = Object.freeze({ TELL_MS, freeTasks, freedTasks, withoutMet });
