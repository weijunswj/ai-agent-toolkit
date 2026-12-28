'use strict';

// What the agent is told when an owner's reply to a question of Toolkit's cannot count, and how the question
// is shown again. Read by the prompt decision (toolkit-governance-gate.cjs PromptHold).
//
// The failure it prevents: a reply that could not count ended in silence, or with the owner told to type a
// command again, so the owner believed they had answered and nothing was recorded (automation, 16-17 Dec
// 2026). It records nothing, gives no ticket and loads only what quotes a path.

const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

// Ends everything Toolkit says about an answer.
const NEVER_OWNER = 'Never act as the user: do not answer the governance question yourself, start a session or script to answer it, or click a confirmation through a UI or computer use.';

// Why a reply to Toolkit's shown questions did not count, by case.
const UNHEARD = Object.freeze({
  moved: 'Toolkit\'s own mark for this repository was made again since the question was shown',
  lost: 'Toolkit could not keep it (its local state could not be written)',
  unreadable: 'its note of the question could not be read',
  reopened: 'this chat was reopened after the question was shown, and a reply counts only in the run that showed it',
  late: 'it came more than 30 minutes after the question was shown',
  answered: 'an earlier message of theirs already got the one ticket the question gives, or one the app sent with it did',
  tags: 'it holds text that looks like a tag (such as <name>), as pasted text can, so Toolkit cannot tell the typed words from the rest',
  unsure: 'the app put a note in front of it and Toolkit could not tell that the user typed this message',
  repeated: 'this Projects delivery is repeated, too old or from before the question',
  launched: 'another session or a launcher started this chat, so it can never answer',
});
// `managedScript` gives the path of a Toolkit script to name and `removeQuestion` is the id of remove toolkit's
// question.
class UnheardReply {
  #managedScript; #removeQuestion;

  constructor({ managedScript, removeQuestion }) {
    this.#managedScript = managedScript;
    this.#removeQuestion = removeQuestion;
  }

  // Shows the questions again by the same command that showed them: the plan for remove toolkit's question.
  #showAgain(entry) {
    return entry && entry.repository_id === this.#removeQuestion
      ? `run node ${quotedPath(this.#managedScript('toolkit-remove.cjs'))} plan --app <app> again, with the app as before`
      : `run node ${quotedPath(this.#managedScript('toolkit-governance.cjs'))} setup in this repository`;
  }

  // Said to the agent with a message that may be the reply and cannot count. It records nothing and gives no
  // ticket; the question is shown again in the same turn, so the owner never guesses or types a command.
  told(why, entry) {
    const next = why === 'launched' ? 'that only a chat they opened themselves, or their own terminal, can answer it. Then carry on.'
      : `why, then in this same turn ${this.#showAgain(entry)} and put its output in your closing message as printed; their next reply answers it. Never ask them to type a command.`;
    return `Toolkit: a question of Toolkit's ${why === 'unreadable' ? 'may have been' : 'was'} shown in this chat, and nothing can be recorded from the message above: ${UNHEARD[why]}. If the user wrote it as their answer, tell them in one line that it was not recorded and ${next} If it is something else, carry on with it and leave this line out. ${NEVER_OWNER}`;
  }

  // Said when a ticket is sent back with the answer read from a message that is not proved the user's own
  // (toolkit-message-sender.cjs refusal: 'other' or 'unproved'). The question waits on either way.
  refused(why, entry) { return refusedText(why, `then in this same turn ${this.#showAgain(entry)} and put its output in your closing message as printed; their next reply answers it. Never ask them to type a command`); }

  // Said at the session start after a compaction while the question still waits in this run: the compaction
  // drops what the agent was told under it.
  waits(entry) {
    return `Toolkit's ${entry.repository_id === this.#removeQuestion ? 'remove toolkit question' : 'governance question'} still waits for the user's reply in this chat. Their reply comes to you with a one-use ticket, or with a line saying why it did not count. If it comes with no Toolkit line, Toolkit's check did not run for it: tell them in one line that it was not recorded, then ${this.#showAgain(entry)} and show its output. ${NEVER_OWNER}`;
  }
}

// `next` is what the agent does about a message nothing shows the user sent.
function refusedText(why, next) {
  return why === 'other'
    ? `Toolkit: the app's own record shows the user did not send that message, so nothing was recorded and the question still waits for the user's own reply. Read the message as its sender's, and never tell the user they answered. ${NEVER_OWNER}`
    : `Toolkit could not find the app's record that the user sent that message, so it was not recorded. If the user wrote it as their answer, tell them so in one line, ${next}. If it is something else, carry on with it and leave this line out. ${NEVER_OWNER}`;
}

// Why a message that does not read as the owner's own words may still be their reply ('tags' or 'unsure'),
// or 'ignore': the app or another session sent it, it is empty or an envelope, or it opens with a tag, as a
// relay, a reminder and a scheduled task do. Two tags the app puts in front of a person's own words are no
// relay: the mark of the message they reply to, and a paste.
const OWN_TAG = /^\s*<(?:!--\s*reply\b|pasted_content\b)/;
function unreadReason(message, author) {
  if (message.other === true || message.wrapped || message.text.trim() === '') return 'ignore';
  if (author === 'unsure') return 'unsure';
  return /^\s*(?:<|&)/.test(message.text) && !OWN_TAG.test(message.text) ? 'ignore' : 'tags';
}

// Whether a message reads like an answer to a question with lettered choices: a choice (1A, or A where a line or
// sentence starts), or yes, no, later and the like there. What was pasted or quoted is not read. It only decides
// whether the agent hears why a message did not count; it never makes one count.
const CHOICE = /\b\d{1,2}(?:[A-Ca-c]|\s[A-C])\b|(?:^|[.!?\n])\s*(?:[A-C]\b(?!')|[abc](?=\s*(?:$|[\n.,;:!)])))/;
const ANSWER_WORD = /(?:^|[.!?\n])\s*(?:yes|yep|yeah|yup|no|nope|later|ok|okay|sure|go ahead)\b/i;
function answersLike(text) {
  const own = String(text).replace(/<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content\b[^>]*>/g, '\n').replace(/<!--[\s\S]*?-->/g, '\n').replace(/^[ \t]*>.*$/gm, '');
  return CHOICE.test(own) || ANSWER_WORD.test(own);
}

module.exports = Object.freeze({ NEVER_OWNER, UNHEARD, UnheardReply, answersLike, refusedText, unreadReason });
