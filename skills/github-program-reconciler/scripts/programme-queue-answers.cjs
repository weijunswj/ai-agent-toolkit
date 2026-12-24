'use strict';

// A start's answer to the queue order check (programme-gate-start.cjs refuseOutOfOrder): why it went past the tasks ahead of
// it. This module owns the options that carry it, the text it is kept as and what that text says later. The start's gate
// session entry keeps it as its `reason`, an optional field every Toolkit reader takes, in one of these forms:
//   queue ahead can take no more lanes: #306 files g1-7, waits 10 pushes   --queue-full (an older entry holds free words)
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
// What a gate session entry's reason holds (every Toolkit reader takes 500 characters).
const ANSWER_LIMIT = 500;

const noChatText = issues => NO_CHAT + issues.map(issue => `#${issue}`).join(', ');
const fullText = answers => FULL + [...answers].map(([issue, choices]) => `#${issue} ${choicesText(choices)}`).join('; ');
// The answer as it is kept: the skipped tasks first, so a cut never reaches them.
const answerText = ({ full = [], noChat = [] }) => [noChat.length ? noChatText(noChat) : null, [...full].length ? fullText(full) : null].filter(Boolean).join('; ');

// The owner's decision record a start ahead of the queue names (--queue-skip): INT-<tag>-<number>,
// nothing else. Default-deny: any other text, spacing or character is refused.
const QUEUE_SKIP = /^INT-[A-Z][A-Z0-9]{0,19}-[1-9][0-9]{0,6}$/;

// What can hold a task's open rows, as --queue-full takes it: one or more of these for each task, which together cover every
// open row. A chat that is not open yet is none of them, in any words, so it goes only through --queue-no-chat.
const PR = '#?([1-9][0-9]{0,8})';
const BUILD_OR_PR = new RegExp(`^(?:${PR}|([A-Za-z0-9][A-Za-z0-9._-]{0,59}))$`);
const CHOICES = Object.freeze({
  files: { takes: '<build or PR>', says: 'they change files it changes', on: BUILD_OR_PR },
  pr: { takes: '<n>', says: 'they are in it or wait for it to land', on: new RegExp(`^${PR}$`) },
  building: { takes: '<build or PR>', says: 'it is at work on them there now', on: BUILD_OR_PR },
  waits: { takes: '<x.y.z, YYYY-MM-DD or <n> pushes>', says: 'they wait for that release, day or number of pushes to the default branch', on: /^()([0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}|20[0-9]{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])|[1-9][0-9]{0,3} pushes)$/ },
  owner: { takes: '', says: 'only the owner can give the answer or run the test they need, never just their next message', on: /^()()$/ },
});
const CHOICE_LIST = Object.entries(CHOICES).map(([kind, { takes, says }]) => `${[kind, takes].filter(Boolean).join(' ')} (${says})`).join('; ');
// What to do about a missing chat, as each refusal of --queue-full says it.
const NO_CHAT_STEP = 'A chat that is not open yet is none of these: open that task\'s chat first, at the next turn the app allows it, and give it this lane. Only where none can open before the lane would stand empty, name the task in --queue-no-chat "<task>,<task>" instead, and it is owed the next free lane.';

// One choice, { kind, pr, name, text }, or null: `pr` the pull request it names and `name` the build, release, day or pushes.
function readChoice(text) {
  const [, kind, rest] = /^\s*([a-z]+)(?: +(\S.*?))?\s*$/.exec(text) || [];
  const on = Object.hasOwn(CHOICES, String(kind)) ? CHOICES[kind].on.exec(rest ?? '') : null;
  if (kind === 'waits' && /^\d{4}-/.test(rest) && new Date(`${rest}T00:00:00Z`).getUTCDate() !== Number(rest.slice(8))) return null;
  return on && { kind, pr: on[1] ? Number(on[1]) : null, name: on[2] || null, text: [kind, on[1] ? `#${on[1]}` : on[2]].filter(Boolean).join(' ') };
}

// What holds the open rows of each task ahead (--queue-full "<task>=<choice>, <choice>; <task>=<choice>"): a Map of task number
// to its choices, or null for text that does not read. Default-deny: each task once, each of its choices once.
const partsOf = text => String(text).split(';').map(part => /^\s*#?([1-9][0-9]{0,8})=(.*)$/s.exec(part)).map(part => part && [Number(part[1]), part[2].split(',').map(readChoice)]);
const reads = ([, choices]) => !choices.includes(null) && new Set(choices.map(choice => choice.text)).size === choices.length;
function readQueueFull(text) {
  const parts = partsOf(text);
  if (!parts.every(part => part && reads(part))) return null;
  const answers = new Map(parts);
  return answers.size === parts.length ? answers : null;
}
const choicesText = choices => choices.map(choice => choice.text).join(', ');

// Why a choice given for task `issue` holds nothing now, in words, or null, by the state the start has read: `work` is what is at
// work on each task (Map: issue -> programme-jobs.cjs atWork) and `today` the day. A build or pull request must be at work or
// open there: on the task itself for `building`, on any for the others. A release and a number of pushes are not looked up.
function choiceOver({ kind, pr, name, text }, { issue, work, today }) {
  if (kind === 'owner') return null;
  if (kind === 'waits') return name.includes('-') && name <= today ? `${text}: that day has come` : null;
  const on = kind === 'building' ? [work.get(issue)].filter(Boolean) : [...work.values()];
  if (on.some(({ gates, prs }) => (pr === null ? gates.has(name) : prs.has(pr)))) return null;
  return `${text}: ${pr === null ? 'no such plan or build is at work' : 'no such pull request was open at the last pass'} on ${kind === 'building' ? `#${issue}` : 'any task'}`;
}

// A choice that reads and names something at work now, to show how one is written: { issue, text }.
function choiceExample(issues, work) {
  const named = ({ gates = [], prs = [] } = {}) => [...gates, ...[...prs].map(pr => `#${pr}`)][0];
  const own = issues.find(issue => named(work.get(issue)));
  const any = [...work.values()].map(named).find(Boolean);
  return own ? { issue: own, text: `building ${named(work.get(own))}` } : { issue: issues[0], text: any ? `files ${any}` : 'waits 10 pushes' };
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
  needs(starts, '--queue-full goes with assign, or reopen with --assignment: it says what holds the open rows of each task ahead in the queue.');
  const answers = readQueueFull(full);
  const unread = partsOf(full).filter(part => part && !reads(part)).map(([issue]) => `#${issue}`);
  needs(answers !== null && !secretShapes.some(([, pattern]) => pattern.test(full)), `${unread.length ? `What --queue-full says of ${unread.join(', ')} is not one of its choices. ` : ''}--queue-full takes "<task>=<choice>, <choice>; <task>=<choice>", each task once with what holds all its open rows. A choice is one of: ${CHOICE_LIST}. ${NO_CHAT_STEP}`);
  const size = answerText({ full: answers, noChat: skipped }).length;
  needs(size <= ANSWER_LIMIT, `--queue-full is ${size - ANSWER_LIMIT} characters too long to keep: give each task only the choices that cover its open rows.`);
  const twice = skipped.filter(issue => answers.has(issue));
  needs(!twice.length, `${twice.map(issue => `#${issue}`).join(', ')} ${twice.length === 1 ? 'is' : 'are'} in both --queue-full and --queue-no-chat: say one of the two for each task.`);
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
// closed or not), until a new plan or build of it starts later. A review, or a start that goes on with work already there, pays
// nothing, nor does one interrupted before any chat of it opened (gotGoing). A task keeps its newest `limit` entries, so one whose
// full list is all later than the skip has had its turn, and a skip ends with the entry that holds it. The failure it prevents: a
// start passed two tasks as they had no chat open yet, and nothing then named them, so the next free lane went to a lower number again.
function owedFirst(docs, limit) {
  const paid = (doc, at) => {
    const later = sessionsOf(doc).filter(entry => Date.parse(entry.at) > at);
    return later.length >= limit || later.some(entry => entry.role !== 'G2' && !goesOn(entry.reason) && gotGoing(doc, entry));
  };
  return new Set([...docs.values()].flatMap(doc => sessionsOf(doc).flatMap(entry => skippedIn(entry.reason).filter(issue => !paid(docs.get(issue), Date.parse(entry.at))))));
}

// Whether start `entry` of a task still stands or had a chat: false where it was interrupted with no chat recorded, none seen at
// work and nothing returned, or where every start that took it over ended that way.
function gotGoing(doc, entry) {
  const job = (doc.private.jobs || []).find(({ name }) => name === entry.job) ?? { gate: doc.gate, history: doc.private.gate_history };
  if (entry.host || entry.seen_at || (job.gate?.returns || []).some(({ assignment }) => assignment === entry.assignment)) return true;
  const ended = (job.history || []).findLast(({ assignment, ended: how }) => assignment === entry.assignment && ['SUPERSEDED', 'INTERRUPTED'].includes(how))?.ended;
  if (ended !== 'SUPERSEDED') return ended === undefined;
  const list = sessionsOf(doc).filter(item => item.job === entry.job);
  const next = list[list.indexOf(entry) + 1];
  return !next || (next.role !== 'G2' && gotGoing(doc, next));
}

module.exports = Object.freeze({ CHOICE_LIST, GOES_ON, NO_CHAT_STEP, SKIPPED, answerText, checkQueueAnswer, choiceExample, choiceOver, choicesText, noteQueueAnswer, owedFirst, queueAnswers, readNoChat, readQueueFull, replacedReason });
