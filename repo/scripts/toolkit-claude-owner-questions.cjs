'use strict';

// Where Claude Code meets the two lists of what waits on the owner, the questions they have not answered
// (toolkit-owner-questions.cjs) and the steps they have not done (toolkit-owner-steps.cjs): what a turn asked, in its
// text and in the app's end-of-turn box, read from the transcript; the turn end as the owed check shows it
// (toolkit-owed-check-hook.cjs); and the prompt hook's lines (toolkit-governance-hook.cjs). The scripts that call it
// hand over what it needs of them, so it requires neither.

const { NAME_MAX, OwnerQuestions, answerShaped, isUntold, lineOf, notKept, questionsIn, replyContext, shaped, unreadContext, unshaped } = require('./toolkit-owner-questions.cjs');
const ownerSteps = require('./toolkit-owner-steps.cjs');
const { turnOpening } = require('./toolkit-message-sender.cjs');

// The end-of-turn box is the turn's last call, so the transcript's end holds it.
const TAIL_BYTES = 256 * 1024;
const LINES_MAX = 12;
// What the owner's question and step lines may take of the host's 10,000-character hook text, leaving room for the
// other owner lines.
const LINES_BYTES = 7000;

// This chat's own rows at the end of its transcript, or null when it cannot be read.
function chatEnd(input, sessionId) {
  const tail = require('./toolkit-transcript-tail.cjs').readTail(input.transcript_path, TAIL_BYTES);
  return tail && tail.entries.filter(row => row.sessionId === undefined || row.sessionId === sessionId);
}

// The agent's own rows of the last turn in `rows` (a transcript's newest rows, oldest first).
// `atPrompt` steps over the opening row of a message that has no answer yet: the app writes it after the prompt
// hook as a rule, but not always.
function lastTurn(rows, { atPrompt = false } = {}) {
  const found = [];
  for (const row of [...(rows || [])].reverse()) {
    if (turnOpening(row)) { if (atPrompt && !found.length) continue; break; }
    if (row?.type === 'assistant' && !row.isSidechain && Array.isArray(row.message?.content)) found.unshift(row);
  }
  return found;
}

const faultOf = error => String(error?.code || error?.name || 'error').slice(0, 40);
const timeOf = row => Date.parse(row.timestamp) || 0;
const stopRow = row => row.type === 'attachment' && row.attachment?.type === 'hook_blocking_error' && row.attachment.hookEvent === 'Stop';

// The question the app's end-of-turn box shows, as shaped with `at`: the turn's last wrap_up call, or null. Its
// choices are the reply buttons; one that runs an app action (commit, open a pull request) is the app's own step.
function boxOf(turn) {
  for (const row of [...turn].reverse()) {
    const call = row.message.content.findLast(part => part?.type === 'tool_use' && /(?:^|__)wrap_up$/.test(String(part.name)));
    if (!call) continue;
    const { ask, actions } = call.input || {};
    if (typeof ask !== 'string' || !ask.trim()) return null;
    const buttons = Array.isArray(actions) ? actions : [];
    return { ...shaped(ask, buttons.filter(action => !action?.action).map(action => action?.label)), at: timeOf(row), box: !buttons.some(action => action?.action) };
  }
  return null;
}
// The box's question when it can be kept, with two or more reply buttons, or null.
function boxQuestion(rows) {
  const box = boxOf(lastTurn(rows));
  return box?.whole ? box : null;
}

// Every question the turn asked, in its texts and its box, as notKept reads them.
function asksOf(turn) {
  const texts = turn.flatMap(row => row.message.content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => ({ text: part.text, at: timeOf(row) })));
  const box = boxOf(turn);
  return [...texts.flatMap(({ text, at }, index) => questionsIn(text).map(ask => ({ ...ask, at, last: index === texts.length - 1 }))), ...(box ? [{ ...box, last: true }] : [])];
}

// The list at a turn end, as OwnerQuestions.atTurnEnd gives it, with `notes` for the controller: the questions this
// reply and the app's box ask join it before anything is printed, and a list that cannot be read or written is a
// read to repair. `told` is run once a stop has said what it shows of them.
function turnEnd({ input, repository, sessionId, needsYou, deps }) {
  try {
    const questions = OwnerQuestions.of(repository, deps);
    const end = chatEnd(input, sessionId);
    // After a stop, a question asked before it was told then.
    const before = input.stop_hook_active ? asksOf(lastTurn(end?.slice(0, Math.max(0, end.findLastIndex(stopRow))))) : [];
    const found = questions.atTurnEnd({ reply: input.last_assistant_message, box: boxQuestion(end), needsYou, before: asksOf(lastTurn(end)) });
    const box = boxOf(lastTurn(end));
    const unkept = unshaped([...questionsIn(input.last_assistant_message), ...(box ? [box] : [])], found).filter(({ question }) => !before.some(ask => ask.question === question));
    const notes = [
      ...(found.unread.length ? [`${found.unread.join(', ')} of the questions the owner has not answered could not be read in ${questions.folder}`] : []),
      ...found.failed.map(({ question, why }) => `this question to the owner could not be kept in ${questions.folder} (${why}): "${question.slice(0, NAME_MAX)}"`),
      ...(end ? [] : ['the end of this chat could not be read, so a question in the app\'s end-of-turn box may not be on the list']),
    ];
    return { ...found, unkept, box, told: () => questions.toldLong(found.cutShort), notes: notes.map(text => ({ kind: 'questions', text })) };
  } catch (error) {
    return { open: [], missing: [], notes: [{ kind: 'questions', text: `the list of questions the owner has not answered could not be read (${faultOf(error)})` }] };
  }
}

// The owner's steps at a turn end, as OwnerSteps.atTurnEnd gives them, with `items` for the owed check's list and
// `notes` for the controller: the steps this reply names join the list before anything is printed. `held` is the
// owner steps programme state holds, which keep their own record, `box` the question of the app's box as turnEnd read it, and `told` is run once a stop has said what they show.
const NO_STEPS = Object.freeze({ open: [], waiting: [], missing: [], items: [], notes: [], told: () => {} });
function stepsEnd({ input, repository, needsYou, held, box, deps }) {
  try {
    const steps = ownerSteps.OwnerSteps.of(repository, deps);
    const found = steps.atTurnEnd({ reply: input.last_assistant_message, held, needsYou, box });
    const notes = [
      ...(found.unread.length ? [`${found.unread.join(', ')} of the owner's steps that are not done could not be read in ${steps.folder}`] : []),
      ...found.failed.map(({ step, why }) => `this step of the owner's could not be kept in ${steps.folder} (${why}): "${step.slice(0, NAME_MAX)}"`),
    ];
    return { ...found, told: () => steps.told(found.untold), items: steps.waitedItems(found.waiting), notes: notes.map(text => ({ kind: 'steps', text })) };
  } catch (error) {
    return { ...NO_STEPS, notes: [{ kind: 'steps', text: `the list of the owner's steps that are not done could not be read (${faultOf(error)})` }] };
  }
}

// The newest of `texts` that fit in `lines` lines and `bytes` bytes, oldest first, with what they took. One too long for
// what is left leaves room for the shorter ones behind it, so a merge with its summary hides no small step.
function newestFit(texts, { lines, bytes }) {
  const shown = [];
  let took = 0;
  for (const text of [...texts].reverse()) {
    const size = Buffer.byteLength(text) + 1;
    if (shown.length === lines) break;
    if (took + size > bytes) continue;
    shown.unshift(text);
    took += size;
  }
  return { shown, bytes: took };
}

// The owner's lines (toolkit-claude-hook-route.cjs OWNER_STEPS `do` and `answer`), oldest first: the newest steps,
// then the newest questions, one line each and LINES_MAX and LINES_BYTES in all, with the older of each counted. Half
// the room is kept for the steps while there are any, so neither list crowds the other out.
function ownerLines(questions, steps = []) {
  const asks = questions.map(lineOf);
  const dos = steps.map(entry => `Waiting on you: ${ownerSteps.lineOf(entry)}`);
  const half = newestFit(dos, { lines: LINES_MAX / 2, bytes: LINES_BYTES / 2 });
  const answer = newestFit(asks, { lines: LINES_MAX - half.shown.length, bytes: LINES_BYTES - half.bytes });
  const own = newestFit(dos, { lines: LINES_MAX - answer.shown.length, bytes: LINES_BYTES - answer.bytes });
  const more = { own: dos.length - own.shown.length, answer: asks.length - answer.shown.length };
  return [
    ...[...own.shown, ...(more.own ? [`Waiting on you: ${more.own} more of your own steps; the controller lists them.`] : [])].map(text => ({ step: 'do', text })),
    ...[...answer.shown, ...(more.answer ? [`${more.answer} more open questions; the controller lists them.`] : [])].map(text => ({ step: 'answer', text })),
  ];
}

// The prompt hook's lines for a message that reaches a controller's chat, or ''. A chat is a controller's when the
// turn-end check keeps a memory of it. Who sent the message is not known yet: the app writes its record after this
// hook (toolkit-message-sender.cjs), so each line says "if the owner sent this". Beside the list it reads this chat's
// last turn, so a question asked there counts as open even when the list never got it. `room` false is a hook with
// too little time left to read the list: a message that is only letters, in a controller's chat, is told so, and any
// other passes. `owedCheck()` gives that script, loaded only in a governed repository. Cost per message in a
// controller's chat: one small file for each question and step kept, and one read of the transcript's end.
function promptContext(input, { governance = false, room = true, owedCheck, ...deps }) {
  let questions, steps;
  try {
    if (!require('../../skills/github-program-reconciler/scripts/programme-refresh-trigger.cjs').governedRoot(input.cwd)) return '';
    if (!room && !answerShaped(input.prompt)) return '';
    // Only a controller's chat has a list; its memory is one file.
    if (!owedCheck().controllersChat(input.session_id, deps)) return '';
    if (!room) return unreadContext('this computer ran out of time before the list could be read');
    questions = owedCheck().questionsHere(input.cwd, deps);
    steps = owedCheck().stepsHere(input.cwd, deps);
  } catch { return ''; }
  return [answerContext(input, questions, governance), stepsContext(steps)].filter(Boolean).join('\n');
}
function answerContext(input, questions, governance) {
  try {
    const list = questions.read();
    const end = chatEnd(input, input.session_id);
    const turn = lastTurn(end, { atPrompt: true });
    const unkept = notKept(asksOf(turn), list);
    const context = replyContext(input.prompt, list.open, { unread: list.unread, unkept, governance, blind: !turn.length });
    // Not saved, it is only told once more.
    try { questions.told(list.open.filter(isUntold)); } catch { /* told again */ }
    return context;
  } catch (error) { return unreadContext(`the list could not be read (${faultOf(error)})`); }
}
function stepsContext(steps) {
  try { return ownerSteps.replyContext(steps.read()); }
  catch (error) { return `Toolkit owner steps: the list could not be read (${faultOf(error)}), so a step of the owner's may be open that is not named here.`; }
}

module.exports = Object.freeze({ NO_STEPS, boxQuestion, ownerLines, promptContext, stepsEnd, turnEnd });
