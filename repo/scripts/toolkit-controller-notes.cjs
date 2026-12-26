#!/usr/bin/env node
'use strict';

// The controller's notes: what only the controller knows (how the owner wants it run, work at hand, what is owed or promised,
// rules learned), in one file of the private evidence store, `<store path>handover/controller-notes.md`. They let a new chat,
// on this computer or another, take over at any time.
//
// The failure this prevents: such notes were in the old chat alone, so they were gone when its usage ran out.
//
//   node repo/scripts/toolkit-controller-notes.cjs draft                      prints the next version (writes nothing)
//   node repo/scripts/toolkit-controller-notes.cjs save --file <file> --store <a full clone of the evidence store> --session <name>
//   node repo/scripts/toolkit-controller-notes.cjs status                     link, writer and age
//   Each takes --repo-root <dir> (default: the current checkout).
//
// Only the holder of the parent document saves, and Toolkit writes who saved it, at which epoch and when into the file, so one
// read gives writer and age. The turn-end check (toolkit-owed-check-hook.cjs) reminds by `overdue`; a takeover prints `line`.

const fs = require('node:fs');
const path = require('node:path');

const SKILLS = path.join(__dirname, '..', '..', 'skills');
const programme = name => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', `${name}.cjs`));

const HOUR_MS = 60 * 60 * 1000;
const MAX_BYTES = 8 * 1024;
const LANDING_AFTER_MS = 2 * HOUR_MS;
const OLD_AFTER_MS = 24 * HOUR_MS;
const FOLDERS_MS = 20000;
const DRAFTED = '## What Toolkit filled in';
const STAMP = /^Saved by (\S.*) at epoch (\d+), (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\.$/;
const START = ['# Notes for the next controller', '', 'Only what the programme page, the task pages, the decisions and the handover files do not hold; where they differ, those win.', '',
  '## How the owner wants it run', '', '- ', '', '## Work at hand', '', '- ', '', '## Owed, and promised to the owner', '', '- ', '', '## Rules learned', '', '- ', ''].join('\n');
// The number of lanes stays on each computer: a number beside "lane", whichever comes first. A task, row or pull request number is none.
const COUNT = '(?<![#\\d.:-])(?:\\d{1,2}(?![\\d%:.-]\\d|\\d)|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const LANE_NUMBER = [new RegExp(`${COUNT}[\\s-]+(?:[a-z-]+\\s+){0,2}lanes?\\b`, 'i'), new RegExp(`\\blanes?\\b\\W{0,3}(?:(?!rows?\\b|tasks?\\b|PRs?\\b|requests?\\b)[a-z-]+[\\s:=*|]+){0,3}[^\\w#]{0,3}${COUNT}\\b`, 'i'),
  /\blanes?[ -](?:cap|limit|count|number)\b[^#\n]{0,12}\bone\b|\bone[ -]lane (?:cap|limit)\b/i];
const MERGE_YES = /(?=.*\b(?:merg|land)\w*)(?=.*\b(?:OK(?:'?d|ed)?|okay(?:ed)?|approv\w*|agreed|allowed|cleared|permission|go-ahead|yes)\b)/i;
const NOT_CARRIED = '(no merge approval carries over: ask again)';

class NotesError extends Error {}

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
  text(transport) { return programme('programme-handover').readFile(transport, this.#store, this.path).text; }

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
    const { DEVICE_PATH } = programme('programme-handover');
    const secrets = new Set(require(path.join(SKILLS, 'secure-ci-cd', 'scripts', 'secret-patterns.cjs')).scanText(text).map(found => found.line));
    return text.split(/\r?\n/).flatMap((row, index) => {
      const errors = [];
      programme('programme-state').screenSecrets(errors, row, 'line');
      const found = [[errors.length || secrets.has(index + 1), 'a secret'], [guard.detect(guard.normalise(row).text).length, 'personal data (an address or phone number)'],
        [DEVICE_PATH.test(row), 'a path on a computer'], [LANE_NUMBER.some(shape => shape.test(row)), 'a number of lanes, which stays on each computer']];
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
    const rows = ControllerNotes.#own(text).filter(row => { if (/^##? /.test(row)) drafted = row === DRAFTED; return !drafted; });
    return rows.map(row => (MERGE_YES.test(row) && !row.includes(NOT_CARRIED) ? `${row} ${NOT_CARRIED}` : row)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
}

const age = ms => `${programme('programme-attention-cache').ageText(Math.max(0, ms))} ago`;
const hook = () => require('./toolkit-owed-check-hook.cjs');
const listed = (read, none) => { try { const rows = read(); return rows.length ? rows : [none]; } catch (error) { return [`Not read (${error.code || 'it failed'}): look yourself`]; } };

// This computer's builds, each with its branch and whether its work is on GitHub: [{ text, safe }].
function builds(repository, deps) {
  const records = programme('programme-attention-cache').readGateSessions(repository, deps);
  if (records === null) throw Object.assign(new Error('unread'), { code: 'the gate records on this computer are damaged' });
  const { UnsavedBuilds } = require('./toolkit-unsaved-work.cjs');
  return new UnsavedBuilds({ repository, records, working: null, elsewhere: hook().keptElsewhere, deps }).each(() => FOLDERS_MS);
}

function draft({ binding, transport }, deps) {
  const now = new Date(deps.nowMs ?? Date.now()).toISOString();
  const saved = new ControllerNotes(binding.store).text(transport);
  const { repository, parent_issue: parent } = binding;
  const own = reader => { const { lineOf } = reader; return list => list.map(entry => lineOf(entry).replace(/\s+/g, ' ')); };
  const unreadOf = ({ unread }) => (unread.length ? [`Could not be read: ${unread.join(', ')}`] : []);
  const questions = require('./toolkit-owner-questions.cjs');
  const steps = require('./toolkit-owner-steps.cjs');
  const part = (title, rows) => ['', `### ${title}`, '', ...rows.map(row => `- ${row}`)];
  return [saved === null ? START.trim() : ControllerNotes.kept(saved), '', DRAFTED, '', `Read on ${now}, on the computer of the chat that drafted it. The next draft writes this part anew: your own words go above it.`,
    ...part('Questions open with the owner', listed(() => { const kept = questions.OwnerQuestions.of(repository, deps).read(); return [...own(questions)(kept.open), ...unreadOf(kept)]; }, 'None')),
    ...part('Steps waiting on the owner', listed(() => { const kept = steps.OwnerSteps.of(repository, deps).read(); return [...own(steps)([...kept.open, ...kept.waiting]), ...unreadOf(kept)]; }, 'None beyond those the programme page shows')),
    ...part('Builds on this computer', listed(() => builds(repository, deps).map(({ text }) => text), 'None')),
    ...part('Session starts that wait', listed(() => {
      const { entries, note } = require('./toolkit-claude-waiting-launches.cjs').read(deps.env || process.env, deps);
      return [...entries.map(entry => String(entry.title || '(no title)').replace(/\s+/g, ' ')), ...(note ? [`Not read: ${note}`] : [])];
    }, 'None')),
    ...part('Where the rest is', [`Queue, lanes and status: https://github.com/${repository}/issues/${parent}`, `Release and review of each task: ${programme('programme-handover').handoverUrl(binding.store, parent)} and the file of each task beside it`,
      `Decisions: \`programme.cjs trace ${parent}\``, `${programme('programme-takeover-work').MERGE_OKS}`]), ''].join('\n');
}

function save({ binding, store, writer, repoRoot }, { file, store: folder, session }, deps) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(path.resolve(deps.cwd || process.cwd(), file))); } catch (error) { throw new NotesError(`the file could not be read as UTF-8 text (${error.code || 'unknown'})`); }
  if (!text.trim()) throw new NotesError('the file is empty');
  const faults = ControllerNotes.faults(text);
  if (faults.length) throw new NotesError(`the file holds what these notes never do. ${faults.join('; ')}. Take each out, then save again`);
  const state = programme('programme-state');
  const now = () => new Date(deps.nowMs ?? Date.now()).toISOString();
  const held = () => {
    const { doc } = store.read('parent', binding.parent_issue);
    if (!doc || !state.isHolder(doc, writer)) throw new NotesError(`only the controller saves them. ${state.parentRefusal(doc)}`);
    const whole = ControllerNotes.stamped(text, { session, epoch: doc.fence.epoch, now: now() });
    const over = Buffer.byteLength(whole) - MAX_BYTES;
    if (over > 0) throw new NotesError(`they are ${over} bytes over the limit of ${MAX_BYTES}: shorten them, and link what a page already holds`);
    return { whole, epoch: doc.fence.epoch };
  };
  held();
  const notes = new ControllerNotes(binding.store);
  const { EvidenceStore, StoreError } = require('./toolkit-store.cjs');
  const evidence = new EvidenceStore({ say: line => (deps.stderr || process.stderr).write(line), ...deps.store });
  try {
    evidence.open({ store: folder, repoRoot });
    evidence.hold();
    // The store's own newest version first, so ours goes on top of it; then the holder is read again, as this took a while.
    evidence.sync();
    const { whole, epoch } = held();
    const target = path.resolve(deps.cwd || process.cwd(), folder, notes.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, whole);
    evidence.save({ paths: [notes.path], message: `Save the controller's notes at epoch ${epoch}` });
  } catch (error) { throw error instanceof StoreError ? evidence.stop(error) : error; } finally { evidence.close(); }
  const open = listed(() => builds(binding.repository, deps).filter(build => !build.safe).map(({ text: line }) => line), '');
  return `Saved: ${notes.url}\n${open[0] ? `Not on GitHub yet, so a chat on another computer cannot take these up:\n${open.map(line => `- ${line}`).join('\n')}\n` : ''}`;
}

const COMMANDS = Object.freeze({ draft: [], save: ['--file', '--store', '--session'], status: [] });
const USAGE = 'Usage: toolkit-controller-notes.cjs draft | status | save --file <file> --store <a full clone of the evidence store> --session <this controller\'s name> [--repo-root <dir>]';

function main([command, ...rest] = process.argv.slice(2), deps = {}) {
  const [out, err] = [deps.stdout || process.stdout, deps.stderr || process.stderr];
  const needed = Object.hasOwn(COMMANDS, command || '') ? COMMANDS[command] : null;
  const args = {};
  for (let index = 0; needed && index < rest.length; index += 2) {
    const value = rest[index + 1];
    if (![...needed, '--repo-root'].includes(rest[index]) || !value?.trim() || value.startsWith('--')) { args.wrong = true; break; }
    args[rest[index].slice(2)] = value;
  }
  if (!needed || args.wrong || needed.some(flag => !args[flag.slice(2)])) { err.write(`${USAGE}\n`); return 2; }
  try {
    const context = programme('programme').openContext({ command: 'notes', ...(args.session ? { session: args.session } : {}), ...(args['repo-root'] ? { 'repo-root': args['repo-root'] } : {}) }, deps.programme);
    if (command === 'save') out.write(save(context, args, deps));
    else out.write(command === 'draft' ? draft(context, deps) : `${new ControllerNotes(context.binding.store).line(context.transport, deps.nowMs ?? Date.now())}\n`);
    return 0;
  } catch (error) {
    const known = error instanceof NotesError || typeof error.code === 'string' || error instanceof require('./toolkit-store.cjs').StoreError;
    if (!known) throw error;
    err.write(`${command === 'save' ? 'The notes are not saved' : 'Nothing to show'}: ${error.message}\n`);
    return 1;
  }
}

module.exports = Object.freeze({ ControllerNotes, MAX_BYTES, main });

if (require.main === module) process.exitCode = main();
