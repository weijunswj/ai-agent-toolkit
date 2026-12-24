'use strict';

// A start's answer to the queue order check (programme-gate-start.cjs refuseOutOfOrder): why it went past the tasks ahead of
// it. This module owns the options that carry it, the text it is kept as and what that text says later. The start's gate
// session entry keeps it as its `reason`, an optional field every Toolkit reader takes, in one of these forms:
//   queue ahead can take no more lanes: #306 waits on a release        --queue-full
//   skipped, no chat could open: #390, #446                            --queue-no-chat; both of these joined by `; `
//   started ahead of the queue: INT-TK421-9                            --queue-skip, the owner's decision record
//   goes on with work already started                                  a plan or build start the queue is never asked about
// A task named as skipped is owed the next free lane (owedFirst) until a new plan or build of it starts. Pure functions: the
// documents are passed in and nothing is written here.

const FULL = 'queue ahead can take no more lanes: ';
const NO_CHAT = 'skipped, no chat could open: ';
const SKIPPED = 'started ahead of the queue: ';
const GOES_ON = 'goes on with work already started';
const REPLACED = '; session replaced: ';
// What a gate session entry's reason holds (every Toolkit reader takes 500 characters), and the entries a task keeps.
const ANSWER_LIMIT = 500;
const GATE_SESSIONS_LIMIT = 20;

const noChatText = issues => NO_CHAT + issues.map(issue => `#${issue}`).join(', ');
const fullText = answers => FULL + [...answers].map(([issue, why]) => `#${issue} ${why}`).join('; ');
// The answer as it is kept: the skipped tasks first, so a cut never reaches them.
const answerText = ({ full = [], noChat = [] }) => [noChat.length ? noChatText(noChat) : null, [...full].length ? fullText(full) : null].filter(Boolean).join('; ');
// The most characters --queue-full may hold for `count` tasks beside the skipped ones: fullText adds FULL, and one more for each task.
const answerRoom = (count, noChat = []) => ANSWER_LIMIT - FULL.length - count - (noChat.length ? noChatText(noChat).length + 2 : 0);

// The owner's decision record a start ahead of the queue names (--queue-skip): INT-<tag>-<number>,
// nothing else. Default-deny: any other text, spacing or character is refused.
const QUEUE_SKIP = /^INT-[A-Z][A-Z0-9]{0,19}-[1-9][0-9]{0,6}$/;

// Why each task ahead can take no more lanes (--queue-full "<task>=<why>; <task>=<why>"): a Map of task number to its few
// words, or null for text that does not read. Default-deny: each task once, 3 or more plain characters of letters, digits,
// spaces and . , : # ( ) / _ ' + - (so the "<why>" a refusal prints is no answer, and the text is safe in any shell's
// quotes), and all of them within what a gate session entry's reason holds, so nine tasks ahead still fit one answer each
// of the lengths the refusal suggests (PR 2294 G2 L2).
function readQueueFull(text) {
  const parts = String(text).split(';').map(part => /^\s*#?([1-9][0-9]{0,8})=([\p{L}\p{N}][\p{L}\p{N} .,:#()/_'+-]{2,})$/u.exec(part));
  if (parts.includes(null)) return null;
  const answers = new Map(parts.map(([, issue, why]) => [Number(issue), why.trim()]));
  return answers.size === parts.length ? answers : null;
}

// The tasks passed over because no chat could open for them (--queue-no-chat "<task>,<task>"): their numbers, each once, or
// null for text that does not read.
function readNoChat(text) {
  if (!/^\s*#?[1-9][0-9]{0,8}(?:\s*,\s*#?[1-9][0-9]{0,8}){0,30}\s*$/.test(String(text))) return null;
  const issues = String(text).split(',').map(part => Number(part.replace(/[\s#]/g, '')));
  return new Set(issues).size === issues.length ? issues : null;
}

// Refuses options that do not read, before anything runs. `args` holds them as the command line and a holder order give them.
function checkQueueAnswer(command, args, needs, secretShapes) {
  const [skip, full, noChat] = ['queue-skip', 'queue-full', 'queue-no-chat'].map(key => args[key]);
  const starts = command === 'assign' || (command === 'reopen' && args.assignment);
  if (skip !== undefined) {
    needs(starts, '--queue-skip goes with assign, or reopen with --assignment: it names the owner\'s decision record that let a new plan or build start ahead of the queue.');
    needs(typeof skip === 'string' && QUEUE_SKIP.test(skip), '--queue-skip takes the owner\'s decision record ID that ordered the start out of queue order, as INT-<tag>-<number>, and nothing else.');
    needs(full === undefined && noChat === undefined, '--queue-skip is given alone, without --queue-full or --queue-no-chat: an owner\'s decision record passes the whole queue by itself.');
  }
  const skipped = noChat === undefined ? [] : readNoChat(noChat);
  if (noChat !== undefined) {
    needs(starts, '--queue-no-chat goes with assign, or reopen with --assignment: it names the tasks ahead in the queue that no chat could open for in time.');
    needs(skipped !== null, '--queue-no-chat takes task numbers, "<task>,<task>": each task once, and nothing else.');
  }
  if (full === undefined) return;
  needs(starts, '--queue-full goes with assign, or reopen with --assignment: it says why each task ahead in the queue can take no more lanes.');
  const answers = readQueueFull(full);
  needs(answers !== null && answerText({ full: answers, noChat: skipped }).length <= ANSWER_LIMIT && !secretShapes.some(([, pattern]) => pattern.test(full)),
    `--queue-full takes "<task>=<why>; <task>=<why>": each task once, a few plain words each (letters, digits, spaces and . , : # ( ) / _ ' + -), at most ${answerRoom(String(full).split(';').length, skipped)} characters in all for that many tasks.`);
  const twice = skipped.filter(issue => answers.has(issue));
  needs(!twice.length, `${twice.map(issue => `#${issue}`).join(', ')} ${twice.length === 1 ? 'is' : 'are'} in both --queue-full and --queue-no-chat: say one of the two for each task.`);
}

// What a reason leaves open (#1808 row 298), or null: `chat` where it says only that no chat or builder is there to start
// the task, which is something to open and no reason to pass it; `part` where it does not cover every open row of the task:
// it names some of them, says one can start or was not read, or gives no reason at all. It reads the words alone, one
// clause at a time, so a good reason beside a missing chat is asked about too. It is a question asked again and never a
// proof: a reason that means the same in words not listed here still passes. The name of a file, an assignment or a
// pull request is no chat, whatever is in it.
const any = (...texts) => new RegExp(texts.join('|'), 'i');
// A chat itself, never what works on chats: "needs a new chat", not "needs the session reader".
const CHAT = any(String.raw`\b(?:chat|session|thread|conversation)s?(?=$| (?:is|are|was|were|has|have|had|can|could|cannot|can't|may|will|would|won't|does|did|doesn't|didn't|isn't|hasn't|that|to|yet|until|before|opens?|opened|opening|starts?|started|running|parked|for|on|at|from|in|now|here|or|so|as|only|once|still|later|first|left|there|exists?|needed|missing|not|never|this|next|waits?|closed|refused|limit)\b)`);
const MAKER = /\b(?:builders?|planners?|workers?|agents?|gate|g0|g1)\b/i;
const LACKS = /\b(?:no|not|never|none|cannot|without|lacks?|lacking|needs?|needed|waits?|waiting|awaits?|awaiting|wants?|only|once|until|unless|yet|later|next|before|first|still|could|missing|gone|closed|refuse[sd]?|free|limit)\b|n't\b/i;
const STARTED = /\b(?:open(?:ed|s)?|start(?:ed|s)?|launch(?:ed)?|park(?:ed)?|assign(?:ed)?|spawn(?:ed)?|made|picked|up|there|free|here|ready|new)\b/i;
const NO_MAKER = /\b(?:(?:no|without|lacks?|lacking)(?: (?:a|an|any))?|(?:needs?|awaits?|wants?|waits? for|waiting for) (?:a|an|another|some|its (?:new|next|own)))(?: (?:new|free|next|own|other|more|open|live|parked))* (?:builder|planner|worker|agent|g0|g1)s?\b/i;
const NOBODY = any(
  String.raw`\b(?:nobody|no one|no-one|noone|nothing)(?: [\w']+){0,3} (?:parked|launched|assigned|on it|at work|working|free|there|picked it up|to (?:start|build|take|do) it)\b`,
  String.raw`\bnot (?:yet )?(?:been )?(?:parked|launched|handed out)\b|\bun(?:parked|launched)\b|\byet to be (?:parked|launched|opened|started)\b`,
  // "waits for the owner's next message", "once the owner writes"; never "waits for the owner to pick a price".
  String.raw`\bowner\b.*\b(?:writes?|types?|messages?|speaks|turn|prompt|back|wakes?|awake|asleep|away|offline)\b|\bnext (?:message|turn|prompt)\b`);
// What it waits for is said, and is no chat: "no builder can start before PR 7 lands".
const WAITS_FOR = /\b(?:until|before|once|after|till|as|while)\b.*\b(?:PR|pull request|release|build|review|push(?:es)?|files?|rows?|merges?|lands?|landed)\b/i;
const HAS_ONE = /\b(?:finish(?:ed)?|done|over|return(?:s|ed)?|complete[sd]?|ended|merged|landed|holds?)\b/i;
const noChat = clause => NOBODY.test(clause) || (!WAITS_FOR.test(clause) && !HAS_ONE.test(clause)
  && ((CHAT.test(clause) && LACKS.test(clause)) || NO_MAKER.test(clause) || (MAKER.test(clause) && STARTED.test(clause) && /\b(?:no|not|never|cannot|yet)\b|n't\b/i.test(clause))));

const SOME = any(
  // "most of its rows need a.cjs", "some of it waits on PR 7", "at least two rows wait"; never "its other rows wait".
  String.raw`\b(?:most|some|many|several|half|a few|a couple|the majority|(?:nearly|almost) (?:all|every)|not (?:all|every)|at least \w+|(?:one|two|three|four|five|six) of)\b(?: of)?(?: (?:its|the|these|those|their|open|other|own|big|small))* (?:rows?|it|them|work|slices?)\b`,
  String.raw`\b(?:the|its) (?:big|bigger|large|larger|largest|small|smaller|main|hard|easy|first|important)(?: \w+)? (?:rows?|parts?|slices?)\b|\b(?:mostly|mainly|partly|largely|in part)\b`,
  String.raw`\b(?:all|every|each|everything|rows?)\b[^,:.()]*\b(?:but|except|save|bar|apart from|other than)\b(?! (?:need|wait|share|are|is|its|the)\b)|\b(?:except|apart from)\b`);
// Said after such words, these name what the other rows wait on.
const THE_REST = /\b(?:rest|others?|remaining|remainder)\b|\band (?:one|two|three|rows? \d)/i;
const STARTABLE = any(
  // "row 5 can start", "the rest are free", "small test rows for its next slice"; never "can start only once PR 7 lands".
  String.raw`\b(?:rows?|rest|others?|one|it|slices?)(?: [\w']+){0,3} (?:can|could) (?:still |now )?(?:start|be built|be taken)\b(?! (?:only|once|after|before|when|until|as soon))`,
  String.raw`\b(?:rows?|rest|others?)(?: \w+){0,2} (?:is|are) (?:still |now )?(?:free|spare|startable|ready)\b`,
  String.raw`\b(?:are|is|only|just|leaves?|leaving)(?: \w+){0,2} (?:small|spare|easy|quick|startable|loose|leftover|free)(?: \w+)? rows?\b`,
  String.raw`\b(?:are|is|left|kept|saved)(?: \w+){0,3} for (?:its|the|a) (?:next|later|new|other) (?:slice|build|plan|lane)\b(?!,? (?:which|that))`);
const UNREAD = /\b(?:not|never|cannot|un)(?: \w+)? ?(?:read|checked|known|sure|looked|tell)\b|n't (?:read|check|know|tell|sure)\b|\b(?:unknown|unclear|unsure|unread|unchecked)\b/i;
const FILLER = /^(?:because|reasons?|why|busy|later|blocked|full|waits?|waiting|yes|no|none|nothing|skip|skipped|it|is|are|can|cannot|not|so|just|the|an?|its|now|yet|more|take|lanes?|rows?|open|see|above|same|as|said|before|please|na|tbd|todo|x+|[0-9]+)$/i;
// Without the names of files, assignments and pull requests: a word with a dot, `_` or slash in it, a digit, or two or more hyphens.
const plain = why => why.replace(/[^\s,:()]+/g, word => (/\w[._]\w|\d.*-|-.*\d|-.*-|[/].*[/-]|-.*[/]/.test(word) ? 'it' : word.replaceAll('/', ' '))).replace(/\s+/g, ' ').trim();
function answerGap(why) {
  const text = plain(why);
  if (text.split(/[,:.()]+ ?| (?:and|but) /).some(clause => noChat(clause.trim()))) return 'chat';
  const some = SOME.exec(text);
  if ((some && !THE_REST.test(text.slice(some.index + some[0].length))) || STARTABLE.test(text) || UNREAD.test(text)) return 'part';
  return why.split(/[\s,.:()/]+/).filter(Boolean).every(word => FILLER.test(word)) ? 'part' : null;
}

// The gate session entry of start `assignment` keeps its answer, so the gate log and `show --queue` say why it went past
// the tasks ahead.
function noteQueueAnswer(doc, assignment, answer) {
  if (!answer || !doc) return doc;
  const sessions = doc.private?.gate_sessions;
  if (!Array.isArray(sessions) || !sessions.some(entry => entry.assignment === assignment)) return doc;
  return { ...doc, private: { ...doc.private, gate_sessions: sessions.map(entry => (entry.assignment === assignment ? { ...entry, reason: answer } : entry)) } };
}

// An entry's reason without what a replaced session added, and what it says: the answer, the tasks it skipped (read only from
// the start of a kept answer, so no controller's words can name one) and whether the start went on with work already there.
const kept = reason => (typeof reason === 'string' ? reason.split(REPLACED)[0] : '');
const queueAnswer = reason => ([FULL, NO_CHAT, SKIPPED].some(start => kept(reason).startsWith(start)) ? reason : null);
const skippedIn = reason => (kept(reason).startsWith(NO_CHAT) ? kept(reason).slice(NO_CHAT.length).split('; ')[0].split(', ').map(text => Number(text.slice(1))) : []);
const goesOn = reason => kept(reason) === GOES_ON;

// The reason of an entry whose chat is replaced (gate-session --replace): the new reason whole, after its queue answer, which
// is cut with "..." where both pass `limit` (and dropped where too little of it would fit to say anything). What owedFirst
// reads is never cut: the skipped tasks, or that the start went on with work already there; there the new reason gives way.
function replacedReason(reason, added, limit) {
  const before = kept(reason);
  const keep = skippedIn(reason).length ? before.split('; ')[0] : goesOn(reason) ? before : '';
  const answer = keep || queueAnswer(reason) ? before : '';
  const room = limit - REPLACED.length - added.length;
  if (answer.length <= room && answer) return `${answer}${REPLACED}${added}`;
  if (answer && room >= Math.max(2 * FULL.length, keep.length + 3)) return `${answer.slice(0, room - 3)}...${REPLACED}${added}`;
  return keep ? `${keep}${REPLACED}${added}`.slice(0, limit) : added;
}

const sessionsOf = doc => (Array.isArray(doc?.private?.gate_sessions) ? doc.private.gate_sessions : []);

// The starts still open that went past tasks ahead, by issue: [{ issue, assignment, answer }].
function queueAnswers(docs) {
  return [...docs].flatMap(([issue, doc]) => sessionsOf(doc).filter(entry => !entry.closed_at && queueAnswer(entry.reason))
    .map(entry => ({ issue, assignment: entry.assignment, answer: entry.reason }))).sort((a, b) => a.issue - b.issue);
}

// The tasks owed the next free lane (#1808 row 298), a Set: each one a start skipped with no chat to open (the start's chat
// closed or not), until a new plan or build of it starts later. A review, a fix round or a successor of it pays nothing. A task
// keeps its newest GATE_SESSIONS_LIMIT entries, so one whose full list is all later than the skip has had its turn, and a skip
// ends with the entry that holds it. The failure it prevents: a start passed two tasks as they had no chat open yet, and
// nothing then named them, so the next free lane went to a lower number again.
function owedFirst(docs) {
  const paid = (issue, at) => {
    const later = sessionsOf(docs.get(issue)).filter(entry => Date.parse(entry.at) > at);
    return later.length >= GATE_SESSIONS_LIMIT || later.some(entry => entry.role !== 'G2' && !goesOn(entry.reason));
  };
  return new Set([...docs.values()].flatMap(doc => sessionsOf(doc).flatMap(entry => skippedIn(entry.reason).filter(issue => !paid(issue, Date.parse(entry.at))))));
}

module.exports = Object.freeze({ GATE_SESSIONS_LIMIT, GOES_ON, SKIPPED, answerGap, answerRoom, answerText, checkQueueAnswer, noteQueueAnswer, owedFirst, queueAnswers, readNoChat, readQueueFull, replacedReason });
