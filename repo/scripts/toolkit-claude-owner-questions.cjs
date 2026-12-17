'use strict';

// Where Claude Code meets the list of questions the owner has not answered (toolkit-owner-questions.cjs): the
// app's end-of-turn box read from the transcript, the turn end as the owed check shows it
// (toolkit-owed-check-hook.cjs), and the prompt hook's line (toolkit-governance-hook.cjs). The scripts that call it
// hand over what it needs of them, so it requires neither.

const { OwnerQuestions, lineOf, replyContext, shaped } = require('./toolkit-owner-questions.cjs');

// The end-of-turn box is the turn's last call, so the transcript's end holds it.
const TAIL_BYTES = 256 * 1024;
const LINES_MAX = 12;

// The question the app's end-of-turn box asks: the last wrap_up call since the turn's opening in `rows` (a
// transcript's newest rows, oldest first; `turnOpening` tells an opening row), with two or more reply buttons; null
// otherwise. A button that runs an app action (commit, open a pull request) is the app's own step.
function boxQuestion(rows, turnOpening) {
  for (let index = (rows || []).length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (turnOpening(row)) return null;
    if (row?.type !== 'assistant' || row.isSidechain || !Array.isArray(row.message?.content)) continue;
    const call = row.message.content.findLast(part => part?.type === 'tool_use' && /(?:^|__)wrap_up$/.test(String(part.name)));
    if (!call) continue;
    const { ask, actions } = call.input || {};
    if (typeof ask !== 'string' || !Array.isArray(actions)) return null;
    return shaped(ask, actions.filter(action => !action?.action).map(action => action?.label));
  }
  return null;
}

// The list at a turn end, as OwnerQuestions.atTurnEnd gives it, with `notes` for the controller: the questions this
// reply asks join it before anything is printed, and a list that cannot be read or written is a read to repair.
function turnEnd({ input, repository, sessionId, needsYou, turnOpening, deps }) {
  try {
    const questions = OwnerQuestions.of(repository, deps);
    const tail = require('./toolkit-transcript-tail.cjs').readTail(input.transcript_path, TAIL_BYTES);
    const box = boxQuestion((tail?.entries || []).filter(row => row.sessionId === undefined || row.sessionId === sessionId), turnOpening);
    const found = questions.atTurnEnd({ reply: input.last_assistant_message, box, needsYou });
    const notes = [
      ...(found.unread.length ? [`${found.unread.join(', ')} of the questions the owner has not answered could not be read in ${questions.folder}`] : []),
      ...found.failed.map(question => `this question to the owner could not be kept in ${questions.folder}: "${question.slice(0, 200)}"`),
    ];
    return { ...found, notes: notes.map(text => ({ kind: 'questions', text })) };
  } catch (error) {
    return { open: [], missing: [], dropped: [], notes: [{ kind: 'questions', text: `the list of questions the owner has not answered could not be read (${String(error?.code || error?.name || 'error').slice(0, 40)})` }] };
  }
}

// The owner's lines (toolkit-claude-hook-route.cjs OWNER_STEPS `answer`), one for each question, 12 at most.
const ownerLines = entries => [...entries.slice(0, LINES_MAX).map(lineOf),
  ...(entries.length > LINES_MAX ? [`${entries.length - LINES_MAX} more open questions; the controller lists them.`] : [])].map(text => ({ step: 'answer', text }));

// The prompt hook's line for a message that reaches a controller's chat, or ''. A chat is a controller's when the
// turn-end check keeps a memory of it. A message in an answer's shape is read whoever the host says sent it, since
// one sent into a running turn has no row yet that names its sender; any other message gets the reminder only when
// the owner's own message opened the turn. `owedCheck()` and `waitingStarts()` give those two scripts, loaded only in
// a governed repository. Cost per message: one folder listing while no question is open; then one small file for
// each and one read of the transcript's end. Advice: any failure is ''.
function promptContext(input, { taken = null, owedCheck, waitingStarts, ...deps }) {
  try {
    if (!require('../../skills/github-program-reconciler/scripts/programme-refresh-trigger.cjs').governedRoot(input.cwd)) return '';
    const open = owedCheck().questionsHere(input.cwd, deps)?.read().open || [];
    if (!open.length || !owedCheck().controllersChat(input.session_id, deps)) return '';
    return replyContext(input.prompt, open, { taken, answersOnly: true })
      || (waitingStarts().ownerOpened(input, deps) ? replyContext(input.prompt, open, { taken }) : '');
  } catch { return ''; }
}

module.exports = Object.freeze({ boxQuestion, ownerLines, promptContext, turnEnd });
