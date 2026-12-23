'use strict';

// What the owner's answers wrote, for an answer another chat was still asked for (#1546 row 220): "Not done: nothing was
// written" was said in one chat after their yes in another had written it. Every answer that writes is noted just before its
// first write (started), whatever it writes, and what it wrote and how to undo it after (ended), beside the owner's words
// (toolkit-governance-words.cjs OwnerWords.note). A write that stopped halfway, or that has no note of how it ended, is said
// to have started, and where the notes cannot be read that is said, never that nothing was written.

const summary = require('./toolkit-governance-summary.cjs');
const { yesIn } = require('./toolkit-governance-standing.cjs');

// What each answer wrote, in the owner's words, and how they undo it: { what, undo }, or null where nothing was.
const CLOSE_IT = 'close that pull request without merging it';
const pull = (what, url) => ({ what: `${what}, ${url}`, undo: CLOSE_IT });
const WROTE = Object.freeze({
  settings({ changed, unconfirmed }) {
    const items = [...(changed || []), ...(unconfirmed || [])], ruleset = item => /\bruleset\b/.test(item);
    const where = [items.some(ruleset) ? summary.WHERE.protection : null, items.every(ruleset) ? null : summary.WHERE.security].filter(Boolean);
    return items.length ? { what: items.join('; '), undo: `change it back on GitHub. ${where.join('. ')}` } : null;
  },
  update: ({ url }) => pull('a pull request for the programme file update', url),
  autoMerge: (to, { url }) => pull(`a pull request that sets auto-merge ${to}`, url),
  lanes: count => ({ what: `live lanes set to ${count} on this computer`, undo: 'say live lanes with the number you want' }),
  copies: (root, changes) => (changes.length ? { what: `Toolkit's instruction copies removed in ${root} (${changes.map(({ file }) => file).join(', ')})`, undo: 'in that folder, put them back with git restore before they are committed' } : null),
  // `bare` is whether Toolkit's rulesets came off, `url` the turn-off pull request where there is one, `name` the repository
  // where the owner chose among several.
  off(bare, url, name = null) {
    if (!bare && !url) return null;
    const on = name ? ` on ${name}` : '', said = [bare ? `Toolkit's rulesets taken off${on}` : null, url ? `the turn-off pull request ${url}` : null];
    return { what: said.filter(Boolean).join(', and '), undo: [url ? CLOSE_IT : null, bare ? `say toolkit governance${name ? ` in a copy of ${name}` : ''}, which offers to put the rulesets back` : null].filter(Boolean).join(', then ') };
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

class WrittenAnswers {
  #words; #session; #now;

  constructor({ words, session = null, now = () => Date.now() }) {
    this.#words = words;
    this.#session = session;
    this.#now = now;
  }

  // Notes that an answer is about to write, and gives what notes how it ended ({ what, undo }, or null where it wrote
  // nothing), the newest one counting.
  started(repositoryId, does) {
    const of = this.#words.note(repositoryId, { by: this.#session, does });
    return wrote => { try { this.#words.note(repositoryId, { of, what: null, ...wrote }); } catch { /* said to have started */ } };
  }

  // The lines that say, after `lead`, what was written and when since `at` (a time as kept), by an answer that does one of
  // `does` where that is given; [] where nothing was. `mark` is the one given then (OwnerWords.mark).
  lines(repositoryId, { mark, at, does = null }, lead) {
    const { notes, sure } = this.#words.notes(repositoryId, mark), from = Date.parse(at) || 0;
    const end = ({ id }) => notes.findLast(note => note.of === id);
    const begun = notes.filter(note => note.does && note.at >= from && (!does || note.does.some(name => does.includes(name))) && end(note)?.what !== null);
    const ended = begun.map(end).filter(Boolean);
    const unsure = sure && !notes.some(note => note.afresh && note.at >= from) ? [] : [`${lead}, Toolkit cannot tell whether a yes of yours elsewhere wrote anything${begun.length ? ' more' : ''}. Say toolkit governance to see how it stands now.`];
    if (!begun.length) return unsure;
    const yes = `your yes${begun.some(({ by }) => by === null || by !== this.#session) ? ' in another chat or in your own terminal' : ''}`;
    const when = note => ago(note.at, this.#now()), unnoted = begun.filter(note => !end(note)).at(-1);
    return [...(ended.length ? [`${lead}, ${yes} went ahead. What was written: ${ended.map(note => `${note.what} (${when(note)})`).join('; ')}.`, `To undo it: ${[...new Set(ended.map(({ undo }) => undo))].join('; ')}.`] : []),
      ...(unnoted ? [`${lead}, ${yes} started writing (${when(unnoted)}), and Toolkit has no note of ${ended.length ? 'all it wrote' : 'what it wrote'}. Say toolkit governance to see how it stands now.`] : []), ...unsure];
  }
}

module.exports = Object.freeze({ WROTE, WrittenAnswers, doesOf });
