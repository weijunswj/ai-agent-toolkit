'use strict';

// What the owner's answers wrote, for an answer another chat was still asked for (#1546 row 220): "Not done: nothing was
// written" was said in one chat after their yes in another had written it. Every answer that writes is noted just before its
// first write (started), whatever it writes, and what it wrote and how to undo it after (ended), beside the owner's words
// (toolkit-governance-words.cjs OwnerWords.note). "Nothing was written" is said only where these notes show it: a write that
// got no clear answer is said to be unknown, one that stopped halfway or has no note of how it ended to have started, and
// where the notes cannot be read that is said.

const { listed } = require('./toolkit-governance-finish.cjs');
const summary = require('./toolkit-governance-summary.cjs');
const { yesIn } = require('./toolkit-governance-standing.cjs');

// What each answer wrote, in the owner's words, and how they undo it: { what, undo, unsure }, `unsure` naming what it tried
// that got no clear answer, or null where nothing was written and nothing is unsure.
const CLOSE_IT = 'close that pull request without merging it';
const pull = (what, url) => ({ what: `${what}, ${url}`, undo: CLOSE_IT });
const WROTE = Object.freeze({
  // `outcome` is GovernanceMaintenance.finish's (toolkit-governance-migration.cjs).
  settings({ changed = [], unconfirmed = [], unsure = [], places = [], wrote_files: { root = null, files = [] } = {}, filed = [] }) {
    const tasks = filed.length > 1 ? 'tasks' : 'task', named = filed.map(number => `#${number}`).join(', ');
    const what = [...changed, ...unconfirmed, files.length ? `${listed(files)} in ${root}` : null, filed.length ? `${tasks} ${named} for your controller` : null].filter(Boolean);
    if (!what.length && !unsure.length) return null;
    const on = ['protection', 'security', 'actions'].filter(place => places.includes(place)).map(place => summary.WHERE[place]);
    const undo = [on.length ? `change it back on GitHub. ${on.join('. ')}` : null,
      files.length ? `in that folder, before ${files.length > 1 ? 'they are' : 'it is'} committed, delete ${listed(files)}, or put back with git restore what was there before` : null,
      filed.length ? `close ${tasks} ${named}` : null].filter(Boolean);
    return { what: what.join('; ') || null, unsure: listed(unsure) || null, undo: undo.join('; ') || null };
  },
  update: ({ url }) => pull('a pull request for the programme file update', url),
  autoMerge: (to, { url }) => pull(`a pull request that sets auto-merge ${to}`, url),
  lanes: count => ({ what: `live lanes set to ${count} on this computer`, undo: 'say live lanes with the number you want' }),
  copies: (root, changes) => (changes.length ? { what: `Toolkit's instruction copies removed in ${root} (${changes.map(({ file }) => file).join(', ')})`, undo: 'in that folder, put them back with git restore before they are committed' } : null),
  app: name => ({ what: `the Governance App taken off ${name}`, undo: `say toolkit governance in a copy of ${name}, which sets it up again` }),
  // Governance turned off on the repository `name`: `bare` is whether Toolkit's rulesets came off, `url` the turn-off pull
  // request where there is one, and `unsure` what was tried there with no clear answer.
  off({ name, bare = false, url = null, unsure = [] }) {
    if (!bare && !url && !unsure.length) return null;
    const said = [bare ? `Toolkit's rulesets taken off on ${name}` : null, url ? `the turn-off pull request ${url}` : null].filter(Boolean);
    return { what: said.join(', and ') || null, unsure: listed(unsure) || null,
      undo: [url ? CLOSE_IT : null, bare || unsure.length ? `say toolkit governance in a copy of ${name}, which offers to put the rulesets back` : null].filter(Boolean).join(', then ') };
  },
});

// What an answer (`chosen`, as parsed) does, as [name], so only the same answer's writes are told: a yes to a setup step or
// card is one to that `step` alone, and a turn-off of several repositories is one of each.
function doesOf(chosen, step = null) {
  if (Object.hasOwn(chosen, 'turnOff')) return chosen.turnOff.split(' ').map(name => `off ${name}`);
  if (chosen.value === 'off' && step !== 'auto-merge') return ['off'];
  const { said: _said, ...meant } = chosen;
  return [yesIn(chosen) || `${step || ''} ${JSON.stringify(meant)}`];
}

// How long ago a note was made, in words.
function ago(at, now) {
  const minutes = Math.floor((now - at) / 60000), [count, unit] = minutes < 60 ? [minutes, 'minute'] : [Math.floor(minutes / 60), 'hour'];
  return minutes < 1 ? 'just now' : `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}

// How long before a table was shown a write with no note of its end may still have been running.
const RUNNING_MS = 10 * 60000;
const NOW = 'Say toolkit governance to see how it stands now.';

class WrittenAnswers {
  #words; #session; #now;

  constructor({ words, session = null, now = () => Date.now() }) {
    this.#words = words;
    this.#session = session;
    this.#now = now;
  }

  // Notes for each of `ids` (repositories) that an answer is about to write. Gives { seen, ended }: the ids of those notes,
  // and what notes how it ended ({ what, undo, unsure }, null where it wrote nothing, or { over: true } where it ended with
  // no word of what it wrote), the newest one counting.
  started(ids, does) {
    const notes = ids.map(id => [id, this.#words.note(id, { by: this.#session, does })]);
    return { seen: notes.map(([, of]) => of), ended: wrote => { for (const [id, of] of notes) try { this.#words.note(id, { of, what: null, unsure: null, ...wrote }); } catch { /* said to have started */ } } };
  }

  // The lines that say what an answer wrote, and when, since `at` (a time as kept), one still being written then included;
  // [] where nothing was. `mark` is the one given then (OwnerWords.mark), `seen` the writes that what was shown came from, and `leadOf` gives how each line starts from
  // what those answers did (doesOf), [] where that is not known.
  lines(repositoryId, { mark, at, seen = [] }, leadOf) {
    const { notes, sure } = this.#words.notes(repositoryId, mark), from = Date.parse(at) || 0;
    const end = ({ id }) => notes.findLast(note => note.of === id);
    const begun = notes.filter(note => {
      const last = note.does ? end(note) : null;
      return note.does && !seen.includes(note.id) && (last ? last.at >= from && (last.what || last.unsure || last.over) : note.at >= from - RUNNING_MS);
    });
    const known = sure && !notes.some(note => note.afresh && note.at >= from);
    if (!begun.length && known) return [];
    const lead = leadOf(begun.flatMap(({ does }) => does)), when = note => ago(note.at, this.#now());
    const yes = `your yes${begun.some(({ by }) => by === null || by !== this.#session) ? ' in another chat or in your own terminal' : ''}`;
    const ended = begun.map(end).filter(Boolean), wrote = ended.filter(({ what }) => what), tried = ended.filter(({ unsure }) => unsure), unnoted = begun.filter(note => !end(note) || end(note).over).at(-1);
    const undo = [...new Set(ended.map(note => note.undo).filter(Boolean))];
    return [...(wrote.length ? [`${lead}, ${yes} went ahead. What was written: ${wrote.map(note => `${note.what} (${when(note)})`).join('; ')}.`] : []),
      ...(tried.length ? [`${lead}, ${yes} ${wrote.length ? 'also ' : ''}tried to write ${tried.map(note => note.unsure).join('; ')}, and Toolkit cannot tell whether that went through (${when(tried.at(-1))}). ${NOW}`] : []),
      ...(undo.length ? [`To undo it: ${undo.join('; ')}.`] : []),
      ...(unnoted ? [`${lead}, ${yes} started writing (${when(unnoted)}), and Toolkit has no note of ${wrote.length || tried.length ?'all it wrote' : 'what it wrote'}. ${NOW}`] : []),
      ...(known ? [] : [`${lead}, Toolkit cannot tell whether a yes of yours elsewhere wrote anything${begun.length ? ' more' : ''}. ${NOW}`])];
  }
}

module.exports = Object.freeze({ WROTE, WrittenAnswers, doesOf });
