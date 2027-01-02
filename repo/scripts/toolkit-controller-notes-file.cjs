'use strict';

// The controller's notes file (toolkit-controller-notes.cjs): where it is, what it says of itself, what it may not hold, what of it
// a new draft keeps, and when it should be saved again. A module of its own, since the turn-end check and the takeover read the file
// while the command's draft needs both of them.

const path = require('node:path');

const SKILLS = path.join(__dirname, '..', '..', 'skills');
const handover = () => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', 'programme-handover.cjs'));
const state = () => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
const attention = () => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));

const HOUR_MS = 60 * 60 * 1000;
const MAX_BYTES = 8 * 1024;
const LANDING_AFTER_MS = 2 * HOUR_MS;
const OLD_AFTER_MS = 24 * HOUR_MS;
const DRAFTED = '## What Toolkit filled in';
const STAMP = /^Saved by (\S.*) at epoch (\d+), (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\.$/;
// What would read as an OK to merge: a merge with any word of leave, or a pull request with a plain yes. One marked without need
// loses nothing, so the words are wide.
const OK = String.raw`OK(?:'?d|ed|s)?|okay\w*|approv\w*|authori[sz]ed|agreed|accepted|granted|confirmed|green light|thumbs up|yes|go-ahead|signed off`;
const MERGE_YES = [
  [/\b(?:merg|land(?!mark)|squash|ship\b|train\b)/i, new RegExp(String.raw`\b(?:${OK}|allowed|happy|may|can|fine|cleared|permission|go|goes|going in|signed|tapped|says? (?:ship|merge)|without asking|no need to ask|auto-merge|good to|owner\W{1,4}merge|(?:when|once|after|as soon as)\b[^.:;]{0,30}\b(?:green|pass\w*|checks|CI))\b`, 'i')],
  [/\bPRs?\b|\bpull requests?\b/i, new RegExp(String.raw`\b(?:${OK})\b`, 'i')],
];
const saysMergeYes = text => MERGE_YES.some(([what, leave]) => what.test(text) && leave.test(text));
const NOT_CARRIED = '(no merge approval carries over: ask again)';
const SAID_ALREADY = 'does not carry over: ask again at each merge that needs the owner\'s OK';

const age = ms => `${attention().ageText(Math.max(0, ms))} ago`;

class ControllerNotes {
  #store;
  // `store`: the evidence store as the programme file binds it.
  constructor(store) { this.#store = store; }
  get path() { return `${this.#store.path}handover/controller-notes.md`; }
  get url() { return this.at(this.path); }

  // What a text says of itself: { saved: false } for no file, else { saved: true, writer, epoch, saved_at } with nulls where it
  // holds no stamp of ours.
  static read(text) {
    if (typeof text !== 'string') return { saved: false };
    const [, writer = null, epoch = null, at = null] = text.split(/\r?\n/).map(row => STAMP.exec(row)).find(Boolean) || [];
    const time = Date.parse(at);
    return { saved: true, writer, epoch: epoch && Number(epoch), saved_at: Number.isFinite(time) ? time : null };
  }

  // The live text, or null for none. Throws where GitHub does not say.
  text(transport) { return handover().readFile(transport, this.#store, this.path).text; }

  // One line for a takeover and `status`: link, writer and age, "none", or that they could not be read.
  line(transport, nowMs) {
    let kept;
    try { kept = ControllerNotes.read(this.text(transport)); } catch { return `Controller's notes: could not be read, so open ${this.url} yourself before you go on`; }
    return `Controller's notes: ${this.said(kept, nowMs)}`;
  }
  at(file) { return `https://github.com/${this.#store.repository}/blob/${this.#store.branch}/${file}`; }
  // Which text that is: link, writer and age, or "none".
  said(kept, nowMs) {
    if (!kept.saved) return `none (${this.url} does not exist)`;
    return `${this.url}, ${kept.saved_at === null ? 'by whom and when is not in the file' : `saved by ${kept.writer} at epoch ${kept.epoch}, ${age(nowMs - kept.saved_at)}`}`;
  }

  // Why the notes should be saved again, in words, or null. `landed` is when the first pull request after the save landed, or null.
  static overdue({ saved, saved_at: at, landed = null }, nowMs) {
    if (!saved) return 'none are saved';
    // A time ahead of this computer's clock would keep them "new" for good.
    if (!Number.isFinite(at) || at > nowMs + HOUR_MS) return 'when they were saved is not in the file, so their age is not known';
    if (nowMs - at > OLD_AFTER_MS) return `last saved ${age(nowMs - at)}`;
    return Number.isFinite(landed) && nowMs - landed >= LANDING_AFTER_MS ? `last saved ${age(nowMs - at)}, and work that landed ${age(nowMs - landed)} came after` : null;
  }

  // Each thing a saved text may not hold, as `line <n>: <what>`; the text itself is never repeated.
  static faults(text) {
    const guard = require(path.join(SKILLS, 'secure-ci-cd', 'scripts', 'personal-data-guard.cjs'));
    const rows = text.split(/\r?\n/);
    // Each check reads the line as written and with its look-alike letters made plain.
    const plain = rows.map(row => guard.normalise(row).text);
    const lanes = new Set([rows, plain].flatMap(read => [...require('./toolkit-lane-text.cjs').laneNumberLines(read.join('\n'))]));
    const { scanText } = require(path.join(SKILLS, 'secure-ci-cd', 'scripts', 'secret-patterns.cjs'));
    const secrets = new Set([rows, plain].flatMap(read => scanText(read.join('\n')).map(found => found.line)));
    const { namesLocalPath } = require('./toolkit-escape-ledger.cjs');
    return rows.flatMap((row, index) => {
      const errors = [];
      for (const read of [row, plain[index]]) state().screenSecrets(errors, read, 'line');
      const found = [[errors.length || secrets.has(index + 1), 'a secret'], [guard.detect(plain[index]).length, 'personal data (an address or phone number)'],
        [[row, plain[index]].some(namesLocalPath), 'a path on a computer'],
        [lanes.has(index + 1), 'a number on a line about lanes (its heading, label and table column count too), and how many lanes there are stays on each computer']];
      return found.filter(([is]) => is).map(([, what]) => `line ${index + 1}: ${what}`);
    });
  }

  static stamped(text, { session, epoch, now }) {
    const rows = ControllerNotes.#marked(ControllerNotes.#own(text));
    rows.splice(rows[0]?.startsWith('# ') ? 1 : 0, 0, '', `Saved by ${session} at epoch ${epoch}, ${now}.`);
    return `${rows.join('\n').trim()}\n`;
  }

  static #own(text) { return text.split(/\r?\n/).filter(row => !STAMP.test(row)); }

  // The rows with each OK to merge marked: it was given in the chat that wrote them, and holds in no other.
  static #marked(rows) {
    const { readings } = require('./toolkit-lane-text.cjs');
    // The mark speaks of an approval itself, so it is taken out before the lines are read.
    const yes = new Set(readings(rows.map(row => row.replaceAll(NOT_CARRIED, '')).join('\n')).filter(({ text }) => saysMergeYes(text)).map(({ line }) => line));
    return rows.map((row, index) => (yes.has(index + 1) && !row.trimEnd().endsWith(NOT_CARRIED) && !row.trimEnd().endsWith(SAID_ALREADY) ? `${row.trimEnd()} ${NOT_CARRIED}` : row));
  }

  // The saved text without its stamp and without the part Toolkit filled in; a section written after that part stays.
  static kept(text) {
    let drafted = false;
    const rows = ControllerNotes.#own(text).filter(row => { if (/^##? /.test(row)) drafted = row.trim() === DRAFTED; return !drafted; });
    return ControllerNotes.#marked(rows).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
}

module.exports = Object.freeze({ ControllerNotes, DRAFTED, MAX_BYTES });
