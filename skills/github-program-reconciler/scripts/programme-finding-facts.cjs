'use strict';

// What a stored finding keeps beside its code: the facts it was raised for (`diagnostics`) and why its clock
// runs from where it does (`history`). Both hold fixed fields only (kinds, row, issue and pull request numbers,
// times, a slice or assignment name), never page, comment or blocker text, and the words are made from them here,
// so `attention`, `trace`, the handover file and the turn-end line all say the same. Pure: it reads and writes
// nothing. Older Toolkit copies refuse both, so a pass stores them only once the binding's min_toolkit is at
// programme-readers.cjs FINDING_FACTS_READERS_SINCE.

// At most this many entries in one finding, and rows in one entry; what is left out is counted (`more`).
const FACTS_LIMIT = 10;
const ROWS_LIMIT = 20;
// A finding nobody answered that drops out of a pass and is back within this time keeps its earlier clock.
const RETURN_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;

const isNumber = value => Number.isSafeInteger(value) && value > 0;
const isTime = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && Number.isFinite(Date.parse(value));
const isName = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(value);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const minute = at => `${new Date(at).toISOString().slice(0, 16)}Z`;
// `value` has exactly the `needed` keys and any of the `extra` ones, each passing its test.
const shaped = (value, needed, extra = {}) => isObject(value) && Object.keys(needed).every(key => Object.hasOwn(value, key))
  && Object.entries(value).every(([key, item]) => (needed[key] || extra[key])?.(item) === true);
const listOf = (value, test, limit) => Array.isArray(value) && value.length > 0 && value.length <= limit && value.every(test);
const plural = (list, word) => `${word}${list.length === 1 ? '' : 's'}`;

// ROWS_UNTICKED, one entry per merged pull request and reason: { pr, why, rows? }.
const ROW_REASONS = {
  unlined: ({ pr }) => `merged PR #${pr} names this task with no rows line`,
  unticked: ({ pr, rows, more }) => `merged PR #${pr} settled ${plural(rows, 'row')} ${rows.join(', ')}${more ? ` and ${more} more` : ''} still unticked on the page`,
  shared: ({ pr, rows, more }) => `merged PR #${pr} settled row ${rows.join(', ')}${more ? ` and ${more} more` : ''}, a number more than one row on the page has: take it off the newer one, and the next row-write gives that row its own`,
};
const rowEntry = entry => shaped(entry, { pr: isNumber, why: why => Object.hasOwn(ROW_REASONS, why) }, { rows: rows => listOf(rows, isNumber, ROWS_LIMIT), more: isNumber })
  && (entry.why === 'unlined') === (entry.rows === undefined);

// Beside them, once every copy the binding allows reads it (NOT_COUNTED_READERS_SINCE): `notes`, a comment with a rows line
// that was found but not counted for a pull request, { pr, why, url }, its link and never its words (#1808 row 286), with the
// record ID series that counts (`series`, the binding's prefix) where the reason is its ID; and
// `comments`, 'unread' when the last pass could not read the task's comments, or whether a record's author can write here.
const NOT_COUNTED = {
  author: () => 'its author is a bot or an account that cannot write here',
  early: () => 'it was made before the merge',
  untagged: ({ series }) => `it has no record ID of the series that counts here, \`${series}<number>\` (a tag on its first line, \`---\` under it, then the ID and the text)`,
  other_series: ({ series }) => `it holds only a record ID of another series, and only \`${series}<number>\` counts here`,
  above: () => 'its record ID stands in the tag line above the `---`, where none is read: it belongs in the text under it',
  several: () => 'it names more than one pull request',
  unnamed: ({ pr }) => `it does not name the pull request as \`PR #${pr}\``,
  unreadable: ({ pr }) => `its rows line for PR #${pr} does not read as one: write it on a line of its own with no marks around it, as \`Rows: 1, 2\` or \`Rows: none\``,
};
const COMMENT_URL = /^https:\/\/github\.com\/[A-Za-z0-9_-]{1,39}\/[A-Za-z0-9._-]{1,100}\/issues\/[1-9][0-9]{0,8}#issuecomment-[1-9][0-9]{0,15}$/;
const ID_REASONS = Object.freeze(['untagged', 'other_series', 'above']);
const isNote = note => shaped(note, { pr: isNumber, why: why => Object.hasOwn(NOT_COUNTED, why), url: url => typeof url === 'string' && COMMENT_URL.test(url) },
  { series: series => typeof series === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(series) }) && ID_REASONS.includes(note.why) === (note.series !== undefined);
const UNREAD_COMMENTS = "the task's comments, or whether the author of one can write here, could not be read last time, so whether one records its rows is not known: the next pass reads them again, and if this stays, check that the login used can push here, or that the GitHub App used may read the repository's metadata";
const noteTexts = value => [...(value.notes || []).map(note => `a comment with a rows line was found but not counted for PR #${note.pr}, since ${NOT_COUNTED[note.why](note)}: ${note.url}`),
  ...(value.comments ? [UNREAD_COMMENTS] : [])];
// The same facts without either, for a binding below that release: `value` itself when it holds neither.
function withoutNotes(value) {
  if (!value?.notes && !value?.comments) return value;
  const { notes, comments, ...rest } = value;
  return rest;
}

// BOARD_ROW_STALE, one entry per contradiction: { why, number?, at? }.
const BOARD_REASONS = {
  blocked_task_closed: ({ number }) => `it is shown blocked on task #${number}, which closed`,
  blocked_pr_merged: ({ number }) => `it is shown blocked on PR #${number}, which merged`,
  own_pr_merged: ({ number }) => `it is shown waiting on its own PR #${number}, which merged`,
  blocker_met: ({ number }) => `it still lists a blocker${number ? ` on #${number}` : ''} that is met`,
  issue_closed: ({ at }) => `its issue closed${at ? ` at ${minute(at)}` : ''} while its state still shows it started and unfinished`,
  pr_merged: ({ number }) => `its PR #${number} is merged while its state still says open`,
  pr_closed: ({ number }) => `its PR #${number} is closed while its state still says open`,
  uat_no_result: ({ at }) => `its agent UAT ${at ? `started at ${minute(at)}` : 'reads started with no start time'} and has no result`,
};
const boardEntry = entry => shaped(entry, { why: why => Object.hasOwn(BOARD_REASONS, why) }, { number: isNumber, at: isTime });

// NEXT_ACTION_STALE: what happened after the step was set: { set_at, event, at, pr?, job? }.
const EVENTS = {
  merge: ({ pr }) => `the merge of PR #${pr}`,
  close: () => 'the issue close',
  returned: () => 'a gate returned',
  verdict: ({ pr }) => `a review verdict on PR #${pr}`,
  opened: ({ pr }) => `PR #${pr} was opened`,
};

// GATE_LEFT_OPEN: why a pass could not retire the gate of a merged pull request: { pr, why, job? }.
const GATE_REASONS = {
  no_verdict: 'no review verdict that counts is on it',
  failed: 'the newest verdict at its merged head is not a PASS',
  other_head: 'the newest verdict names another head than the one that merged',
  unread: 'its verdicts could not be read this time',
  unproven: 'nothing recorded says it is this assignment\'s own',
  open_pr: 'another pull request that may be the job\'s is still open',
  return_waiting: 'a return at a head that is not that pull request\'s still waits for a verdict',
};

// At most this many runs of row numbers in each part of a ROWS_UNCHECKED: a full page of single rows fits.
const RUNS_LIMIT = 60;
// ROWS_UNCHECKED (programme-row-checks.cjs): the open rows with no check on record, as runs of row numbers ([from, to]): `first`
// those that wait on a person, a reply, a date or a live step, `rest` the others, `more` how many rows past RUNS_LIMIT runs of
// each, `loose` how many with no number, `gate` when a gate at work names no rows, `unread` what could not be read.
const UNREAD = {
  page: 'its page could not be read for certain this time, so there may be others',
  prs: 'the open pull requests could not all be read this time, so a row one of them covers may be among these',
};
const isRuns = value => listOf(value, run => Array.isArray(run) && run.length === 2 && run.every(isNumber) && run[0] <= run[1], RUNS_LIMIT);
const runsOf = numbers => numbers.reduce((runs, number) => { const run = runs.at(-1); if (run?.[1] === number - 1) run[1] = number; else runs.push([number, number]); return runs; }, []);
const countOf = runs => (runs || []).reduce((sum, [from, to]) => sum + to - from + 1, 0);
const runsText = runs => runs.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(', ');
// The facts for row numbers in order (`first`, `rest`) and a count of rows with none, {} with no row.
function rowRuns({ first, rest, loose, more = 0 }) {
  const runs = { first: runsOf(first), rest: runsOf(rest) };
  const over = more + countOf(runs.first.slice(RUNS_LIMIT)) + countOf(runs.rest.slice(RUNS_LIMIT));
  return { ...Object.fromEntries(Object.entries(runs).filter(([, list]) => list.length).map(([name, list]) => [name, list.slice(0, RUNS_LIMIT)])), ...(over ? { more: over } : {}), ...(loose ? { loose } : {}) };
}
// The facts once the rows with these numbers are answered and `loose` with none are still due, null when nothing is left to list.
function withoutRows(value, rows, loose) {
  const numbers = runs => (runs || []).flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, at) => from + at)).filter(number => !rows.includes(number));
  const { gate, unread } = value;
  const left = rowRuns({ first: numbers(value.first), rest: numbers(value.rest), more: value.more, loose });
  return Object.keys(left).length || unread?.includes('page') ? { ...left, ...(gate ? { gate } : {}), ...(unread ? { unread } : {}) } : null;
}
// How long no check is on record for them: CHECK_DAYS (programme-row-checks.cjs) in words.
const UNCHECKED_FOR = 'in the last day';
function uncheckedText({ first, rest, more, loose, gate, unread = [] }) {
  const count = countOf(first) + countOf(rest) + (more || 0) + (loose || 0);
  const parts = [...(first ? [`look first at ${runsText(first)}, which ${countOf(first) === 1 ? 'seems' : 'seem'} to wait on a person, a reply, a date or a live step`] : []), ...(rest ? [`${first ? 'then ' : ''}${runsText(rest)}`] : []),
    ...(loose ? [`${loose} with no number of ${loose === 1 ? 'its' : 'their'} own`] : []), ...(more ? [`${more} more on the page`] : [])];
  return [...(count ? [`${count} open ${count === 1 ? 'row' : 'rows'} with no check on record ${UNCHECKED_FOR}: ${parts.join('; ')}`] : []), ...(gate ? ['a gate at work here names no rows, so one it builds may be among these'] : []), ...unread.map(what => UNREAD[what])].join('; ');
}

const listText = (reasons, value) => [...value.list.map(entry => reasons[entry.why](entry)), ...(value.more ? [`and ${value.more} more`] : [])].join('; ');
const slice = job => (job ? ` (slice ${job})` : '');
const KINDS = {
  ROWS_UNTICKED: { valid: value => shaped(value, { list: list => listOf(list, rowEntry, FACTS_LIMIT) }, { more: isNumber, notes: notes => listOf(notes, isNote, FACTS_LIMIT), comments: said => said === 'unread' }),
    text: value => [listText(ROW_REASONS, value), ...noteTexts(value)].join('; '),
    same: (a, b) => a.list.some(x => b.list.some(y => x.pr === y.pr && (x.rows || [0]).some(row => (y.rows || [0]).includes(row)))) },
  BOARD_ROW_STALE: { valid: value => shaped(value, { list: list => listOf(list, boardEntry, FACTS_LIMIT) }, { more: isNumber }), text: value => listText(BOARD_REASONS, value),
    same: (a, b) => a.list.some(x => b.list.some(y => x.why === y.why && x.number === y.number && x.at === y.at)) },
  NEXT_ACTION_STALE: { valid: value => shaped(value, { set_at: isTime, event: event => Object.hasOwn(EVENTS, event), at: isTime }, { pr: isNumber, job: isName }) && ['close', 'returned'].includes(value.event) === (value.pr === undefined),
    text: value => `the next action was set at ${minute(value.set_at)}, before ${EVENTS[value.event](value)}${slice(value.job)} at ${minute(value.at)}`,
    same: (a, b) => a.set_at === b.set_at },
  GATE_LEFT_OPEN: { valid: value => shaped(value, { pr: isNumber, why: why => Object.hasOwn(GATE_REASONS, why) }, { job: isName }),
    text: value => `PR #${value.pr}${slice(value.job)} merged and the gate's session is closed, but the gate was not retired: ${GATE_REASONS[value.why]}`, same: () => true },
  ROWS_UNCHECKED: { valid: value => shaped(value, {}, { first: isRuns, rest: isRuns, more: isNumber, loose: isNumber, gate: said => said === true, unread: said => listOf(said, what => Object.hasOwn(UNREAD, what), 2) }) && Object.keys(value).length > 0,
    text: uncheckedText, same: () => true },
};
const FACT_CODES = Object.freeze(Object.keys(KINDS));
// Whether two details of one finding are about the same thing. Of the codes whose details are kept elsewhere
// (validateParent), only a queue number names the tasks it is about; the others count or describe the one thing the
// finding's own id names (a page's size, why it is not frozen), so any two of them are about the same.
const queueTasks = ({ missing, shared }) => [...missing, ...shared.flatMap(({ issues }) => issues)];
const SAME_CAUSE = { ...Object.fromEntries(Object.entries(KINDS).map(([code, { same }]) => [code, same])),
  QUEUE_NUMBER_DUE: (a, b) => queueTasks(a).some(issue => queueTasks(b).includes(issue)) };
const sameCause = (code, a, b) => !a || !b || !Object.hasOwn(SAME_CAUSE, code) || SAME_CAUSE[code](a, b);

const factsValid = (code, value) => Object.hasOwn(KINDS, code) && KINDS[code].valid(value);
// A finding's stored facts in words, null when it keeps none.
const factsText = entry => (entry?.diagnostics && factsValid(entry.code, entry.diagnostics) ? KINDS[entry.code].text(entry.diagnostics) : null);

// A list of facts as stored: at most FACTS_LIMIT entries and ROWS_LIMIT rows in each, the rest counted.
function bounded(entries) {
  const cut = ({ rows, ...entry }) => ({ ...entry, ...(rows ? { rows: rows.slice(0, ROWS_LIMIT), ...(rows.length > ROWS_LIMIT ? { more: rows.length - ROWS_LIMIT } : {}) } : {}) });
  return { list: entries.slice(0, FACTS_LIMIT).map(cut), ...(entries.length > FACTS_LIMIT ? { more: entries.length - FACTS_LIMIT } : {}) };
}

// `history`: { answered?, reopened?, since? }. `answered` counts the answers (ack or dispose) it was given;
// `reopened` ({ why, at, pr? }) is what opened it again last; `since` is the clock of an entry that resolved with
// nobody having answered it.
const REOPENED = {
  merge: ({ pr, at }) => `the merge of ${pr ? `PR #${pr}` : 'a pull request'} at ${minute(at)}`,
  close: ({ at }) => `the close at ${minute(at)}`,
  blockers: ({ at }) => `blockers set at ${minute(at)}`,
  event: ({ at }) => `a new report at ${minute(at)}`,
  back: ({ at }) => `its condition, back at ${minute(at)}`,
};
const historyValid = value => isObject(value) && Object.keys(value).length > 0
  && shaped(value, {}, { answered: isNumber, since: isTime, reopened: item => shaped(item, { why: why => Object.hasOwn(REOPENED, why), at: isTime }, { pr: isNumber }) });

// How often an entry was answered. One from before the count was kept shows at least the answer it holds.
const answeredOf = entry => Math.max(entry.history?.answered || 0, entry.due || ['acknowledged', 'disposed'].includes(entry.state) ? 1 : 0);
const withHistory = (entry, history) => {
  const kept = Object.fromEntries(Object.entries(history).filter(([, value]) => value));
  if (Object.keys(kept).length) entry.history = kept; else delete entry.history;
};

// The entry is about to be answered (never a restated step): one more, and its unanswered clock is over.
const noteAnswer = entry => withHistory(entry, { ...entry.history, answered: answeredOf(entry) + 1, since: null });
// The entry resolves: with nobody having answered it, its clock is kept for a quick return.
const noteResolved = entry => withHistory(entry, { ...entry.history, answered: answeredOf(entry), since: entry.state === 'new' ? entry.changed_at : null });
// The entry opens again as new. Returns the time its age counts from: `now`, or its earlier clock when nobody had
// answered it, it dropped out for at most RETURN_HOURS and nothing newer (`event`, or a fact dated `since`) brought it back.
function noteReopened(entry, { now, event, since, facts, why, at, pr }) {
  const back = entry.history?.since;
  if (back && !event && sameCause(entry.code, entry.diagnostics, facts) && !(Date.parse(since) > Date.parse(back)) && Date.parse(now) - Date.parse(entry.changed_at) <= RETURN_HOURS * HOUR_MS) {
    withHistory(entry, { ...entry.history, since: null });
    return back;
  }
  withHistory(entry, { answered: answeredOf(entry), reopened: { why, at: new Date(at).toISOString(), ...(isNumber(pr) ? { pr } : {}) } });
  return now;
}
const historyText = entry => {
  const { answered, reopened } = entry?.history || {};
  // An acknowledgement that ran out leaves the entry new with its due time.
  const last = entry?.state === 'new' && entry.due ? `its acknowledgement, which ran out at ${minute(entry.due)}` : reopened ? REOPENED[reopened.why](reopened) : null;
  if (!last) return null;
  const times = Math.max(answered || 0, entry.due ? 1 : 0);
  return `opened again by ${last}; ${times === 0 ? 'never answered' : times === 1 ? 'answered once' : `answered ${times} times`} before`;
};
// What a finding was raised for and what opened it again, in one line, null when it keeps neither.
const raisedFor = entry => [factsText(entry), historyText(entry)].filter(Boolean).join('; ') || null;
// The same for a listed finding's JSON: { raised_for?, history? }.
const listed = entry => ({ ...(raisedFor(entry) ? { raised_for: raisedFor(entry) } : {}), ...(entry.history ? { history: entry.history } : {}) });

module.exports = Object.freeze({ FACT_CODES, ID_REASONS, FACTS_LIMIT, ROWS_LIMIT, RETURN_HOURS, UNCHECKED_FOR, UNREAD_COMMENTS, bounded, factsText, factsValid, historyValid, listed, noteAnswer, noteReopened, noteResolved, raisedFor, rowRuns, runsOf, runsText, withoutNotes, withoutRows });
