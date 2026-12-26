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
// The number of lanes stays on each computer. So a line about lanes holds no small number or number word at all, once what is
// plainly another number is taken out: a link, a folder or branch, the number of a record, a date, a version, and an amount of
// time or work. Any other wording of the number would only move the gap; a line wrongly refused is written as two.
const COUNT = '(?:\\d{1,2}(?!\\d)|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|couple|single)';
const NOT_LANES = new RegExp([String.raw`https?:\S+`, String.raw`\b[a-z][\w.-]*\/[\w./-]+`, String.raw`\bg\d[\w-]*`, String.raw`\bINT-[\w-]+`, String.raw`\bv?\d+(?:\.\d+)+`, String.raw`\b\d{4}-\d\d-\d\d\S*`, String.raw`\b\d{1,2}:\d\d\b`,
  String.raw`(?:#|\b(?:PRs?|pull requests?|rows?|tasks?|issues?|steps?|epochs?|slices?|rounds?|numbers?)\s*#?)\d+(?:\s*(?:,|and|to|-)\s*#?\d+(?!\d|\s*(?:[a-z-]+\s+){0,3}lanes?\b))*`,
  String.raw`\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*`, String.raw`\b${COUNT}\s?(?:h|hours?|min|minutes?|days?|weeks?|commits?|files?|reviews?|KB|%)(?!\w)`].join('|'), 'gi');
const LANE_NUMBER = new RegExp(`(?<![\\w#])${COUNT}|\\b(?:cap|limit|most|only|just|number)\\b.*\\bone\\b|\\bone[ -]lane (?:cap|limit)\\b`, 'i');
const holdsLanes = row => /\blanes?\b/i.test(row) && LANE_NUMBER.test(row.replace(NOT_LANES, ' '));
// A path on a computer, in more forms than the programme records refuse (programme-handover.cjs DEVICE_PATH): those are checked again
// at every read, so a wider shape there would make a record that is already stored unreadable.
const COMPUTER_PATH = /(?<![A-Za-z0-9])[A-Za-z]:[\\/]|(?<![\w~])~[\w-]*[\\/]|(?<![A-Za-z0-9.])(?:\/mnt)?(?:\/[a-z])?\/(?:home|Users|root|var\/folders)\/|(?<![\w\\])\\\\[\w.$-]+\\|%[A-Z]*(?:PROFILE|APPDATA|HOMEPATH|TEMP|TMP)%|\$(?:env:|\{)?(?:USERPROFILE|HOME|(?:LOCAL)?APPDATA|TE?MP)\b/i;
const MERGE_YES = /(?=.*\b(?:merg|land(?!mark))\w*)(?=.*\b(?:OK(?:'?d|ed)?|okay\w*|approv\w*|agreed|allowed|may|can|fine|cleared|permission|go|go-ahead|yes|signed|without asking)\b)/i;
const NOT_CARRIED = '(no merge approval carries over: ask again)';

const age = ms => `${attention().ageText(Math.max(0, ms))} ago`;

class ControllerNotes {
  #store;
  // `store`: the evidence store as the programme file binds it.
  constructor(store) { this.#store = store; }
  get path() { return `${this.#store.path}handover/controller-notes.md`; }
  get url() { return `https://github.com/${this.#store.repository}/blob/${this.#store.branch}/${this.path}`; }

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
    if (!kept.saved) return `Controller's notes: none (${this.url} does not exist)`;
    return `Controller's notes: ${this.url}, ${kept.saved_at === null ? 'by whom and when is not in the file' : `saved by ${kept.writer} at epoch ${kept.epoch}, ${age(nowMs - kept.saved_at)}`}`;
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
    const secrets = new Set(require(path.join(SKILLS, 'secure-ci-cd', 'scripts', 'secret-patterns.cjs')).scanText(text).map(found => found.line));
    return text.split(/\r?\n/).flatMap((row, index) => {
      const errors = [];
      state().screenSecrets(errors, row, 'line');
      const found = [[errors.length || secrets.has(index + 1), 'a secret'], [guard.detect(guard.normalise(row).text).length, 'personal data (an address or phone number)'],
        [COMPUTER_PATH.test(row), 'a path on a computer'], [holdsLanes(row), 'a number on a line about lanes, and how many lanes there are stays on each computer']];
      return found.filter(([is]) => is).map(([, what]) => `line ${index + 1}: ${what}`);
    });
  }

  static stamped(text, { session, epoch, now }) {
    const rows = ControllerNotes.#own(text);
    rows.splice(rows[0]?.startsWith('# ') ? 1 : 0, 0, '', `Saved by ${session} at epoch ${epoch}, ${now}.`);
    return `${rows.join('\n').trim()}\n`;
  }

  static #own(text) { return text.split(/\r?\n/).filter(row => !STAMP.test(row)); }

  // The saved text without its stamp and without the part Toolkit filled in; a section written after that part stays.
  static kept(text) {
    let drafted = false;
    const rows = ControllerNotes.#own(text).filter(row => { if (/^##? /.test(row)) drafted = row.trim() === DRAFTED; return !drafted; });
    return rows.map(row => (MERGE_YES.test(row) && !row.includes(NOT_CARRIED) ? `${row} ${NOT_CARRIED}` : row)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
}

module.exports = Object.freeze({ ControllerNotes, DRAFTED, MAX_BYTES });
