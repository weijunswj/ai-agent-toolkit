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
const { detectAgentHost } = require('./agent-host-markers.cjs');
const { ControllerNotes, DRAFTED, MAX_BYTES } = require('./toolkit-controller-notes-file.cjs');

const SKILLS = path.join(__dirname, '..', '..', 'skills');
const programme = () => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', 'programme.cjs'));
const handover = () => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', 'programme-handover.cjs'));
const state = () => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
const attention = () => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));
const takeoverWork = () => require(path.join(SKILLS, 'github-program-reconciler', 'scripts', 'programme-takeover-work.cjs'));

const FOLDERS_MS = 20000;
const AGAIN = 'make a new draft, which starts from the text that stands, add what of yours still holds, and save that';
const START = ['# Notes for the next controller', '', 'Only what the programme page, the task pages, the decisions and the handover files do not hold; where they differ, those win.', '',
  '## How the owner wants it run', '', '- ', '', '## Work at hand', '', '- ', '', '## Owed, and promised to the owner', '', '- ', '', '## Rules learned', '', '- ', ''].join('\n');

class NotesError extends Error {}

const hook = () => require('./toolkit-owed-check-hook.cjs');
const listed = (read, none) => { try { const rows = read(); return rows.length ? rows : [none]; } catch (error) { return [`Not read (${error.code || 'it failed'}): look yourself`]; } };

// This computer's builds, each with its branch and whether its work is on GitHub: [{ text, safe }].
function builds(repository, root, deps) {
  const records = attention().readGateSessions(repository, deps);
  if (records === null) throw Object.assign(new Error('unread'), { code: 'the gate records on this computer are damaged' });
  const { UnsavedBuilds } = require('./toolkit-unsaved-work.cjs');
  return new UnsavedBuilds({ repository, root, records, working: null, elsewhere: hook().keptElsewhere, deps }).each(() => FOLDERS_MS).sort((one, other) => one.text.localeCompare(other.text, 'en', { numeric: true }));
}

// The session starts of this chat that the app refused and that wait, from that app's own file (toolkit-<app id>-waiting-starts.cjs).
function waitingStarts(environment, deps) {
  const file = path.join(__dirname, `toolkit-${detectAgentHost(environment)}-waiting-starts.cjs`);
  return fs.existsSync(file) ? require(file).read(environment, deps) : { entries: [], note: 'Toolkit cannot read the refused session starts of the app this ran in' };
}

function draft({ binding, transport, repoRoot }, deps) {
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
    ...part('Builds on this computer', listed(() => builds(repository, repoRoot, deps).map(({ text }) => text), 'None')),
    ...part('Session starts that wait', listed(() => {
      const { entries, note } = waitingStarts(deps.env || process.env, deps);
      return [...entries.map(entry => String(entry.title || '(no title)').replace(/\s+/g, ' ')), ...(note ? [`Not read: ${note}`] : [])];
    }, 'None')),
    ...part('Where the rest is', [`Queue, lanes and status: https://github.com/${repository}/issues/${parent}`, `Release and review of each task: ${handover().handoverUrl(binding.store, parent)} and the file of each task beside it`,
      // Read on other computers, so named from the Toolkit root, as the handover file does.
      `Decisions: \`node <Toolkit>/${require('./toolkit-user-state.cjs').PROGRAMME_SCRIPT} trace ${parent}\``, `${takeoverWork().MERGE_OKS}`]), ''].join('\n');
}

function save({ binding, store, writer, repoRoot }, { file, store: folder, session }, deps) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(path.resolve(deps.cwd || process.cwd(), file))); } catch (error) { throw new NotesError(`the file could not be read as UTF-8 text (${error.code || 'unknown'})`); }
  if (!text.trim()) throw new NotesError('the file is empty');
  const faults = ControllerNotes.faults(text);
  if (faults.length) throw new NotesError(`the file holds what these notes never do. ${faults.join('; ')}. Take each out, then save again`);
  const now = () => new Date(deps.nowMs ?? Date.now()).toISOString();
  const held = () => {
    const { doc } = store.read('parent', binding.parent_issue);
    if (!doc || !state().isHolder(doc, writer)) throw new NotesError(`only the controller saves them. ${state().parentRefusal(doc)}`);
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
    const { conflicts = [], kept_ours: beside = [], moved = [], now_at: places = [] } = evidence.save({ paths: [notes.path], message: `Save the controller's notes at epoch ${epoch}` });
    // Saved is what the store's file holds, never that a push went through: another save may stand there.
    const stands = evidence.textAt(notes.path);
    if (stands?.replace(/\r\n/g, '\n') !== whole) {
      const ours = beside[conflicts.indexOf(notes.path)] || places[moved.indexOf(notes.path)];
      throw new NotesError(`another save got in first, and its text stands: ${notes.said(ControllerNotes.read(stands), deps.nowMs ?? Date.now())}. Yours is ${ours ? `kept at ${notes.at(ours)}` : 'in the file you gave'}. ${AGAIN}`);
    }
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    const status = require('./toolkit-user-state.cjs').scriptCommand('toolkit-controller-notes.cjs', 'status', deps.home ? { userHome: deps.home } : {});
    throw new NotesError(`${evidence.stop(error).message} Your text is still in the file you gave. ${status} says whose text stands now; where it is not yours: ${AGAIN}`);
  } finally { evidence.close(); }
  const open = listed(() => builds(binding.repository, repoRoot, deps).filter(build => !build.safe).map(({ text: line }) => line), '');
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
    const context = programme().openContext({ command: 'notes', ...(args.session ? { session: args.session } : {}), ...(args['repo-root'] ? { 'repo-root': args['repo-root'] } : {}) }, deps.programme);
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

module.exports = Object.freeze({ main });

if (require.main === module) process.exitCode = main();
