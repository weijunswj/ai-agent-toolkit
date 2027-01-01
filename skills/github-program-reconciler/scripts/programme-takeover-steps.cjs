'use strict';

// The steps of a controller takeover after its claim: what they are, in what order, which are open, and the one
// command that marks them.
//
//   programme.cjs takeover-steps                                   list them (a read anyone may run)
//   programme.cjs takeover-steps --done <ids>                      mark steps done (one step may have its --reason <text>), or
//   programme.cjs takeover-steps --skip <id> --reason <text>       one skipped with its reason (the holder, --controller)
//
// The failure this prevents (24 December 2026): a takeover claimed, opened new gate chats at once and ended with
// most of its steps undone, and nobody was told.
//
// The one record is `steps` on the live claim's `private.takeovers` entry (liveAt): { <id>: { state: 'done'|'skipped', note, at } }, beside the claim's time (`at`).
// The claim writes it as {}, and after that only this command changes it. It counts for the live claim alone
// (from_epoch + 1 is the parent's epoch) and ends when no step is open or the epoch moves, never by age. An entry
// with no `steps` key is a claim an older Toolkit made: nothing is held, and every reader says so (remove that case
// once no parent's newest claim was made before `steps`). Any other value that is no plain object, and any step
// with no valid mark, reads as open. `step_list` on the entry says the claim was made with the step `scheduled`: a claim
// without it never knew that step, so it is not asked for it (remove that case with the one above, stepsOf).

const state = require('./programme-state.cjs');
const { QueueNumberReader } = require('./programme-number.cjs');
const { sessionHash } = require('./programme-checkpoint.cjs');
const { SUCCESSOR_STATES } = require('./programme-gate-start.cjs');
const { CLOSE_CODES } = require('./programme-owed-tests.cjs');
const { NEW_WORK_CODES } = require('../../../repo/scripts/toolkit-owed-check-takeover.cjs');

const { ProgrammeError } = state;
const NOTE_LIMIT = 200;
// Said in place of 'none is due' and 'clear' where there is no list to say it of.
const NO_LIST = 'no pass has written a findings list yet';
const OLDER = 'claimed by an older Toolkit, no list kept';
const isPlain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// The whole memory tidy: `find` alone only counts the notes.
const memoryRun = commands => {
  const tidy = args => commands.script('repo/scripts/toolkit-memory-tidy.cjs', `${args} --repo-root ${commands.folder}`);
  return `${tidy('check --out <worksheet.json in a scratch folder>')}, then give every note in that file its verdict, then ${tidy('verify --worksheet <the same file>')}`;
};

// In the order they are worked. `means` is what done means: placed, not answered. `how(commands, parent)` names every command
// that done rests on, never a part of it as if it were all: a step named by one command was marked done after that one, and
// twice no memory note was judged (27 December 2026). `commands` is takeoverCommands' answer (programme-takeover-asks.cjs) with `script`.
const STEPS = Object.freeze([
  { id: 'numbers', title: 'Queue numbers', means: 'every open task has its own queue number; this command reads the live task list itself and settles it', how: commands => commands.read('number --check') },
  { id: 'gates', title: 'Open gate chats', means: 'each one is told of its new controller, acted on, replaced, or archived and recorded closed', how: commands => `${commands.read('status --open')} for the tasks that have one, then ${commands.read('show --issue <n> --include-private')} for the chats of each` },
  { id: 'orientation', title: 'Orientation', means: 'the repository map, CURRENT, the controller\'s notes, the handover file, the live decisions, the open pull requests and the latest evidence are read', how: (commands, parent) => `${commands.read(`trace ${parent}`)}, which is the live decisions alone; ${commands.read('show --parent')} shows CURRENT, and the takeover playbook's step 8 says where the rest is` },
  { id: 'findings', title: 'Findings', means: 'each one has its planned answer; one whose answer is to start work goes on the new-work list and stays open', how: commands => commands.read('attention --refresh') },
  { id: 'sweep', title: 'Cloud sweep', means: 'its latest run is read, and a failed, skipped or missing one is reported with its fix', how: commands => `${commands.script('repo/scripts/toolkit-governance.cjs', 'check')} for what it runs, and \`gh run list --workflow toolkit-programme-sweep.yml --limit 1\` for its latest run, both in ${commands.folder}` },
  { id: 'shards', title: 'CI check-up', means: 'it is run, and each thing it names has its task or its reason not to', how: commands => commands.script('skills/secure-ci-cd/scripts/ci-checkup.cjs', `--repo ${commands.folder}`) },
  { id: 'memory', title: 'Memory tidy', means: 'every note is judged and the list `verify` prints is in the takeover\'s report; nothing changes without the owner\'s yes', how: memoryRun },
  { id: 'table', title: 'Governance table', means: 'it is read, the controller\'s rows are placed, and the owner\'s text is ready for the end of the message', how: commands => `${commands.script('repo/scripts/toolkit-governance.cjs', 'takeover-check')} in ${commands.folder}` },
  { id: 'scheduled', title: 'Scheduled tasks', means: 'the tasks this app runs on this computer are read, each outdated sentence in them is corrected or named, and `verify` was run after a correction', how: () => 'the takeover playbook\'s step 9g, which says where the check for this app is; an app with no such tasks or no such check skips the step with that reason' },
  { id: 'land', title: 'Ready merges', means: 'each has its landing step or its named wait', how: commands => `${commands.script('repo/scripts/toolkit-merge-train.cjs', 'find --out <file>')} in ${commands.folder} for the ready ones, and ${commands.read('show --parent --queue')} for every open one` },
].map(Object.freeze));
const IDS = Object.freeze(STEPS.map(step => step.id));
// The steps a claim's entry was made with.
const stepsOf = entry => (isPlain(entry) && Object.hasOwn(entry, 'step_list') ? IDS : IDS.filter(id => id !== 'scheduled'));

const validMark = mark => isPlain(mark) && typeof mark.at === 'string' && Number.isFinite(Date.parse(mark.at))
  && (mark.state === 'done' || (mark.state === 'skipped' && typeof mark.note === 'string' && mark.note.trim() !== ''));
// The valid marks of a `steps` value, by step.
const marksOf = steps => (isPlain(steps) ? Object.fromEntries(IDS.filter(id => Object.hasOwn(steps, id) && validMark(steps[id])).map(id => [id, steps[id]])) : {});

const listOf = parentDoc => (Array.isArray(parentDoc?.private?.takeovers) ? parentDoc.private.takeovers : []);
const newest = parentDoc => listOf(parentDoc).at(-1);
// The place of the live claim in the list: the entry that made this epoch, wherever it stands, else a newest one that keeps
// steps but whose own epoch is damaged, so a damaged record never lets new work through. -1 where no claim made this epoch.
function liveAt(parentDoc) {
  const list = listOf(parentDoc);
  const made = list.findLastIndex(entry => isPlain(entry) && Number.isSafeInteger(entry.from_epoch) && entry.from_epoch + 1 === parentDoc.fence?.epoch);
  if (made >= 0) return made;
  const last = list.at(-1);
  return isPlain(last) && Object.hasOwn(last, 'steps') && !Number.isSafeInteger(last.from_epoch) ? list.length - 1 : -1;
}

// The live takeover: { kept, epoch, holder, marks, asked, open }. `holder` is the holder's name as a hash (sessionHash), `kept` is 'kept' where its list is, 'older' for an older Toolkit's
// claim, 'none' where no claim made this epoch. `asked` lists its steps in order, `open` the open ones.
function takeoverOf(parentDoc) {
  const epoch = parentDoc?.fence?.epoch ?? null;
  const entry = listOf(parentDoc)[liveAt(parentDoc)];
  const kept = !entry ? 'none' : Object.hasOwn(entry, 'steps') ? 'kept' : 'older';
  const marks = kept === 'kept' ? marksOf(entry.steps) : {};
  const asked = stepsOf(entry);
  const name = parentDoc?.fence?.holder_session;
  return { kept, epoch, holder: name ? sessionHash(name) : null, marks, asked, open: kept === 'kept' ? asked.filter(id => !Object.hasOwn(marks, id)) : [] };
}
const openSteps = parentDoc => takeoverOf(parentDoc).open;

// The takeover list of a parent being claimed: the new claim's entry with its empty list, and every older entry without
// its own. leftText words what the last takeover left open or skipped, null where there is nothing to say.
function claimList(list, entry) {
  const without = older => { if (!isPlain(older)) return older; const { steps: _steps, step_list: _list, ...rest } = older; return rest; };
  return [...list.map(without), { ...entry, step_list: 2, steps: {} }];
}
function leftText(parentDoc) {
  const entry = listOf(parentDoc)[liveAt(parentDoc)] ?? newest(parentDoc);
  if (!isPlain(entry) || !Object.hasOwn(entry, 'steps')) return null;
  const marks = marksOf(entry.steps);
  const open = stepsOf(entry).filter(id => !Object.hasOwn(marks, id));
  const skipped = IDS.filter(id => marks[id]?.state === 'skipped');
  if (!open.length && !skipped.length) return null;
  return `The last takeover (epoch ${parentDoc.fence.epoch}) left ${[...(open.length ? [`open: ${open.join(', ')}`] : []), ...(skipped.length ? [`skipped: ${skipped.map(id => `${id} (${marks[id].note})`).join(', ')}`] : [])].join('; ')}`;
}

// The attention line, `counted` where a list was written, with the takeover said first while steps are open, so it never reads as clear.
function attentionLine(parentDoc, counted) {
  const open = openSteps(parentDoc), line = parentDoc.attention ? counted : `Attention: ${NO_LIST}`;
  return open.length ? `Attention: takeover claimed, not done yet (open: ${open.join(', ')}; run takeover-steps); findings: ${line.replace(/^Attention: /, '')}` : line;
}

// The commands a run prints: takeoverCommands for the session it was given, or a placeholder where a read names none.
function commandsOf({ writer, repoRoot }) {
  return require('./programme-takeover-asks.cjs').takeoverCommands({ input: { session: writer?.session || '<your writer name>' }, repoRoot });
}

// ---- the command line -------------------------------------------------------------------------

const TAKEOVER_KEYS = ['session', 'prefix', 'controller', 'surface', 'next', 'owner-stop', 'owner-account', 'live-lanes', 'lanes-said', 'session-copy', 'apply', 'json', 'repo-root'];
const STEP_KEYS = ['done', 'skip', 'reason', 'controller', 'session', 'prefix', 'json', 'repo-root'];
const listed = keys => keys.map(key => `--${key}`).join(', ');
const extraOf = (args, keys) => Object.keys(args).find(key => key !== 'command' && !keys.includes(key));

// { state, ids, note } of --done or --skip, or { problem } in words; { ids: [] } for neither.
function marksAsked(args) {
  if (args.done !== undefined && args.skip !== undefined) return { problem: 'takeover-steps marks one state a call: --done <ids> or --skip <ids>, not both.' };
  const given = args.done ?? args.skip;
  if (given === undefined) return args.reason === undefined ? { ids: [] } : { problem: '--reason goes with --done or --skip on takeover-steps.' };
  const ids = [...new Set(String(given).split(',').map(id => id.trim()))];
  const unknown = ids.filter(id => !IDS.includes(id));
  if (unknown.length) return { problem: `takeover-steps knows no step ${unknown.map(id => JSON.stringify(state.keyNames([id]))).join(', ')}. The steps: ${IDS.join(', ')}.` };
  if (ids.includes('numbers')) return { problem: '"numbers" is never marked by hand: every takeover-steps call as the controller reads the live task list and settles it. Leave it out.' };
  const note = args.reason === undefined ? '' : String(args.reason).replace(/\s+/g, ' ').trim();
  if (args.skip !== undefined && !note) return { problem: 'takeover-steps --skip needs --reason <why>: the reason is the step\'s answer.' };
  if (note && ids.length > 1) return { problem: `--reason belongs to the one step it is given for, and this names ${ids.length} (${ids.join(', ')}): mark each that has a reason in a call of its own, and the others together with --done and no --reason.` };
  if (note.length > NOTE_LIMIT) return { problem: `--reason is at most ${NOTE_LIMIT} characters on takeover-steps.` };
  if (state.SECRET_SHAPES.some(([, pattern]) => pattern.test(note))) return { problem: '--reason holds text shaped like a secret; name it without its value.' };
  return { state: args.done !== undefined ? 'done' : 'skipped', ids, note };
}

// What is wrong with a command line's use of takeover, takeover-steps and their options, or null.
function argsProblem(args) {
  if (args.command === 'takeover') {
    const extra = extraOf(args, TAKEOVER_KEYS);
    if (extra) return `takeover takes only ${listed(TAKEOVER_KEYS)} (got --${extra}).`;
  } else if (['surface', 'owner-stop', 'owner-account', 'live-lanes', 'lanes-said', 'session-copy'].some(key => args[key] !== undefined)) return '--surface, --owner-stop, --owner-account, --live-lanes, --lanes-said and --session-copy go with takeover.';
  if (args.command !== 'takeover-steps') return args.done === undefined && args.skip === undefined ? null : '--done and --skip go with takeover-steps.';
  const extra = extraOf(args, STEP_KEYS);
  if (extra) return `takeover-steps takes only ${listed(STEP_KEYS)} (got --${extra}).`;
  return marksAsked(args).problem || null;
}

// The listing form is a read; with --controller it settles the queue numbers, so it writes.
const writes = args => ['done', 'skip', 'reason', 'controller'].some(key => args[key] !== undefined);

// The open steps with what done means and the command that shows each, numbered by their place in the order.
function openLines(parentDoc, commands) {
  const { asked, open } = takeoverOf(parentDoc);
  return STEPS.filter(step => open.includes(step.id)).map(step => ({ ...step, place: asked.indexOf(step.id) + 1 }))
    .map(({ id, title, means, how, place }) => `${place}. ${title} (${id}): ${means}. See ${how(commands, parentDoc.parent_issue)}`);
}

// ---- the refusal of new work ------------------------------------------------------------------

// The two forms of the marking command, `ids` being the steps they would name.
function markCommands(commands, ids) {
  const hand = ids.filter(id => id !== 'numbers');
  return hand.length ? `${commands.write(`takeover-steps --done ${hand.join(',')}`)}, naming only the steps that are done (a step you will not do: ${commands.write('takeover-steps --skip <id> --reason "<why>"')})` : commands.write('takeover-steps');
}

// Whether the chat of a job's current assignment was ever started. A record that names no launch and no closed chat, on a
// gate still ASSIGNED, with no checkpoint in `journals` (the store's listJournals) says it was not. An assignment with
// no record at all came from an older Toolkit, so nothing says it was not started.
function everStarted(doc, gate, journals) {
  const id = gate?.assignment?.id;
  if (!id) return false;
  if (gate.state !== 'ASSIGNED') return true;
  if (journals.some(file => file.assignment === id)) return true;
  const entry = (Array.isArray(doc?.private?.gate_sessions) ? doc.private.gate_sessions : []).findLast(item => item?.assignment === id);
  return !entry || Boolean(entry.host || entry.seen_at || entry.closed_at);
}

// Whether a start goes on with work already under way on its job: it replaces (--supersede) a started gate of the same role
// that is still at work, by the one rule of the start check (programme-gate-start.cjs SUCCESSOR_STATES: ASSIGNED or ACTIVE).
// Over anything else it is new work: a gate that returned, waits on the owner, was stopped or is finished, and a gate of
// another role. A returned or stopped build goes on by its review or, with its pull request open, as a fix round.
function underWay({ doc, gate, role, supersede, finished, journals }) {
  return Boolean(supersede && gate && !finished && gate.role === role && SUCCESSOR_STATES.includes(gate.state)) && everStarted(doc, gate, journals());
}

// Refuses a new plan or build while the takeover's steps are open. `newWork` says whether the start is one, and `passes()`
// whether something lets it go first: work under way, the owner's own record (--queue-skip), queue number 0, or a lane
// controller, which cannot write these steps. `also` is the refusal another check has for the same start, said together
// so that one start is never refused twice in a row for two reasons known at once.
function refuseNewWork(parentDoc, { issue, role, newWork, passes, commands, also = null }) {
  if (!newWork) return;
  const { asked, open } = takeoverOf(parentDoc);
  if (!open.length || passes()) return;
  throw new ProgrammeError('TAKEOVER_OPEN', `${role} not assigned on #${issue}: new plans and builds start last in a takeover, and ${open.length} of its ${asked.length} steps ${open.length === 1 ? 'is' : 'are'} open: ${open.join(', ')}. Controller: read them with ${commands.read('takeover-steps')}, settle each, then run ${markCommands(commands, open)}. `
    + 'These start now all the same: a review (G2), a fix round (--for-pr <n>), a plan or build that replaces one of the same kind whose chat was started and is still at work (--supersede --reason), a task with queue number 0, and a start the owner ordered (--queue-skip <record ID>). Nothing was written.'
    + (also ? ` This start is held for a second reason too: ${also}` : ''));
}

// ---- the command ------------------------------------------------------------------------------

class TakeoverStepsCommand {
  // `holder(doc)` gives the writer that holds the parent, or refuses; `written(result, writer)` words a parent write;
  // `commands` prints commands (commandsOf); `tell(doc)` tells this computer's turn-end check
  // and answers false when that could not be written; `tidied()` gives the memory tidy's last run for this
  // repository here: { at, notes, left }, or null; `owed(doc)` gives the tasks that still owe a test (OwedTests), whose close is not due.
  constructor({ context, now, holder, written, commands, tell, tidied, owed }) { Object.assign(this, { context, now, holder, written, commands, tell, tidied, owed }); }

  // The due findings as the turn-end check names them, in words: { due, none, unread, rest }. `unread`: of a close no read said whether its
  // task still owes a test; one that does is not due. `rest` holds no step: an answer that starts new work waits for the last mark.
  findings(parentDoc) {
    const { entries } = state.netCallout(parentDoc.attention, this.now);
    // undefined where the tasks' documents were not read; null where this copy of Toolkit cannot tell, as everywhere else.
    const owed = entries.some(entry => CLOSE_CODES.includes(entry.code)) ? this.owed(parentDoc) : null;
    const issueOf = new Map((parentDoc.attention || []).map(entry => [entry.id, entry.issue]));
    const test = entry => (CLOSE_CODES.includes(entry.code) && (owed === undefined || owed?.has(issueOf.get(entry.id))) ? owed?.get(issueOf.get(entry.id)) ?? 'unread' : null);
    const said = (words, wanted) => { const list = entries.filter(wanted).map(entry => `${entry.code} on ${entry.ref} (${entry.id})`); return list.length ? [`${words}: ${list.join(', ')}`] : []; };
    const due = entry => !NEW_WORK_CODES.has(entry.code) && !test(entry);
    return { none: parentDoc.attention ? 'none is due' : NO_LIST, due: said(`${entries.filter(due).length} due`, due).join(''), rest: said('left for after the last mark', entry => NEW_WORK_CODES.has(entry.code)).join(''),
      unread: said('not known to be due, as its tests were not read', entry => test(entry) === 'unread').join('') };
  }

  // What "findings done" rests on, in words, or the refusal: twice it was marked while findings were due (28 December 2026).
  // One already `done` is not refused for what came since.
  findingsProof(parentDoc, done = false) {
    const { due, unread, rest } = this.findings(parentDoc);
    if (done) return [unread, rest].filter(Boolean).join('; ');
    const next = due ? `Give each its answer (a fix, an ack or a dispose), run ${this.commands.read('attention --refresh')}, then mark the step; where an answer has to wait for new work, name it` : 'Where it stays so, name it';
    if (due || unread) throw new ProgrammeError('STEP_NOT_DONE', `The findings step is not done, and nothing was marked: ${[due, unread].filter(Boolean).join('; ')}. ${unread ? 'Run this again: a read that failed often works then. ' : ''}${next}: ${this.commands.write('takeover-steps --skip findings --reason "<which one waits, and for what>"')}.`);
    return rest || (parentDoc.attention ? '' : NO_LIST);
  }

  // What "memory done" rests on, in words, or the refusal: ticked after a count of the notes, it said done with none judged.
  memoryProof(parentDoc) {
    const since = listOf(parentDoc)[liveAt(parentDoc)].at;
    const kept = this.tidied();
    const [from, at] = [since, kept?.at].map(time => Date.parse(time));
    if (at > from && at <= Date.parse(this.now)) {
      return (kept.notes || kept.left ? `every note judged: ${kept.notes} in the list made ${kept.at}` : `no memory notes for this repository on this computer, looked ${kept.at}`) + (kept.left ? `; unresolved folders left out: ${kept.left}` : '');
    }
    const untimed = Number.isNaN(from);
    const why = untimed ? 'this takeover was claimed before Toolkit kept the time of a claim, so no list can be shown to be newer and this refuses every time' : `no list of this repository's judged notes was made on this computer after the claim (${since})${kept ? `; the last one is from ${kept.at}` : ''}`;
    throw new ProgrammeError('STEP_NOT_DONE', `The memory step is not done, and nothing was marked: ${why}. Run ${memoryRun(this.commands)}; put its list in the takeover's report${untimed ? '; only this ends the step' : ', then mark the step (with no notes here, check alone is enough). In an app that does not use these notes'}: ${this.commands.write('takeover-steps --skip memory --reason "<why>"')}.`);
  }

  // The live queue numbers: { settled, open } or { unread } when the task list could not be read.
  numbers(parentDoc) {
    try {
      const { open, problems } = new QueueNumberReader(this.context).read(parentDoc);
      return { settled: !problems, open: open.size, problems };
    } catch (error) {
      if (!error.code) throw error;
      return { settled: false, unread: error.code };
    }
  }

  run(args, parentDoc) {
    // A list too tells the turn-end check, which may know nothing of a claim that was cut off.
    if (!writes(args)) return this.report(parentDoc, { mode: 'list', numbers: takeoverOf(parentDoc).open.length ? this.numbers(parentDoc) : null, told: this.tell(parentDoc) });
    const writer = this.holder(parentDoc);
    const asked = marksAsked(args);
    const before = takeoverOf(parentDoc);
    // Never kept, or over with no step named: there is nothing to mark, and no answer here may read as a mark made.
    if (!before.open.length && (before.kept !== 'kept' || !asked.ids.length)) return this.report(parentDoc, { mode: 'mark', outcome: 'NOOP', numbers: null, unmarked: asked.ids });
    const marking = id => asked.state === 'done' && asked.ids.includes(id), proves = id => marking(id) && before.marks[id]?.state !== 'done';
    // A new reason for findings already done keeps beside it what is left for later; what came due since opens nothing again.
    const proofs = { ...(proves('memory') ? { memory: this.memoryProof(parentDoc) } : {}), ...(marking('findings') ? { findings: this.findingsProof(parentDoc, !proves('findings')) } : {}) };
    // After the last mark a reason may still be put right; what the steps settled is not read again.
    const numbers = before.open.length ? this.numbers(parentDoc) : null;
    const result = this.context.store.mutate('parent', parentDoc.parent_issue, { writer, change: doc => this.mark(doc, asked, numbers, proofs) });
    const told = this.tell(result.doc);
    const { marks } = takeoverOf(result.doc);
    const unmarked = asked.ids.filter(id => JSON.stringify(marks[id]) === JSON.stringify(before.marks[id]));
    return { ...this.written(result, writer), ...this.report(result.doc, { mode: 'mark', numbers, told, unmarked }) };
  }

  mark(doc, { state: given, ids, note }, numbers, proofs) {
    const list = doc.private.takeovers;
    const at = liveAt(doc);
    const entry = list[at];
    const { marks, asked } = takeoverOf(doc);
    // A mark that says nothing new stays as it was, its reason with it.
    const changed = ids.filter(id => marks[id]?.state !== given || (note && marks[id].note !== note));
    const noteOf = id => (id === 'findings' ? [note, proofs[id]].filter(Boolean).join('; ') : note || proofs[id] || '');
    const steps = { ...marks, ...Object.fromEntries(changed.map(id => [id, { state: given, note: noteOf(id), at: this.now }])) };
    if (!numbers) { /* the list is over: only reasons change */ } else if (!numbers.settled) delete steps.numbers;
    else if (!marks.numbers) steps.numbers = { state: 'done', note: `every open task has its own (${numbers.open})`, at: this.now };
    const next = Object.fromEntries(asked.filter(id => Object.hasOwn(steps, id)).map(id => [id, steps[id]]));
    if (isPlain(entry.steps) && JSON.stringify(next) === JSON.stringify(entry.steps)) return null;
    return { ...doc, private: { ...doc.private, takeovers: list.map((item, index) => (index === at ? { ...entry, steps: next } : item)) } };
  }

  report(parentDoc, { mode, numbers, outcome, unmarked = [], told = null }) {
    const { kept: list, epoch, marks, asked, open } = takeoverOf(parentDoc);
    const steps = list === 'kept' ? STEPS.filter(({ id }) => asked.includes(id)).map(({ id, title, means, how }) => ({ id, title, state: marks[id]?.state ?? 'open', note: marks[id]?.note ?? null, at: marks[id]?.at ?? null, means, command: how(this.commands, parentDoc.parent_issue) })) : [];
    const result = { mode, ...(outcome ? { outcome } : {}), parent_issue: parentDoc.parent_issue, epoch, kept: list, settled: list === 'kept' && !open.length, open, steps,
      findings: open.includes('findings') ? this.findings(parentDoc) : null,
      numbers: numbers && (numbers.unread ? { read: false, reason: numbers.unread } : { read: true, problems: numbers.problems }) };
    return { ...result, text: this.text(result, { unmarked, told }) };
  }

  text(result, { unmarked, told }) {
    const { parent_issue: parent, epoch, kept: list, open, steps, numbers, settled, findings } = result;
    const nothing = unmarked.length ? [`Nothing was marked (${unmarked.join(', ')})${list === 'kept' ? ': it stands as it was, with the reason it had; a new reason goes with --reason, one step a call' : ''}.`] : [];
    if (list === 'none') return [`No takeover list of #${parent}: no claim it holds made epoch ${epoch}.`, ...nothing].join('\n');
    if (list === 'older') return [`Takeover of #${parent} at epoch ${epoch}: ${OLDER}.`, ...nothing].join('\n');
    const note = step => (step.note ? ` (${step.note})` : '');
    if (settled) {
      const count = kind => steps.filter(step => step.state === kind).length;
      return [`Takeover done: the steps of #${parent} at epoch ${epoch} are settled (${count('done')} done, ${count('skipped')} skipped). New plans and builds may start (in a Projects chat, once its extras are done too).`,
        ...steps.map((step, index) => `${index + 1}. ${step.title}: ${step.state}${note(step)}`), ...nothing, ...this.toldLine(told)].join('\n');
    }
    return [`Takeover of #${parent} at epoch ${epoch}: claimed, not done yet, ${open.length} of ${steps.length} steps open.`,
      ...steps.map((step, index) => `${index + 1}. ${step.title} (${step.id}): ${step.state === 'open' ? `open. Done means: ${step.means}. ${step.id === 'numbers' ? this.numbersText(numbers, step.command) : `${step.id === 'findings' ? `Now: ${[findings.due || (findings.unread ? '' : findings.none), findings.unread && `${findings.unread}, so it stays open: run this again`, findings.rest].filter(Boolean).join('; ')}. ` : ''}See ${step.command}`}` : `${step.state}${note(step)}`}`),
      `Mark what is settled: ${markCommands(this.commands, open)}. New plans and builds start after the last mark.`, ...nothing, ...this.toldLine(told)].join('\n');
  }

  numbersText(numbers, command) {
    if (numbers && !numbers.read) return `The task list was not read (${numbers.reason}), so it stays open: run this again, or see ${command}`;
    return numbers?.problems ? `Now: ${state.queueDueText(numbers.problems)}` : `Now: every open task has its own; ${this.commands.write('takeover-steps')} settles it`;
  }

  toldLine(told) { return told === false ? ['The turn-end check on this computer could not be told, so it may name steps already marked: this list is the one that counts.'] : []; }
}

module.exports = Object.freeze({ IDS, NOTE_LIMIT, OLDER, STEPS, TakeoverStepsCommand, argsProblem, claimList, everStarted, leftText, markCommands, openLines, openSteps, refuseNewWork, attentionLine, commandsOf, takeoverOf, underWay, writes });
