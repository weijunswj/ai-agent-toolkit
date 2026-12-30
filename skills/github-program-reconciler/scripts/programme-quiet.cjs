'use strict';

// When a gate's chat or a task counts as quiet, and what a chat that stopped for a known reason reads as, for the
// board's status rule (programme-state.cjs jobWork and taskBand). It reads only what it is given and writes nothing;
// `time` prints milliseconds as the board does.

const HOUR_MS = 60 * 60 * 1000;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// The quiet limit, the one home every reader uses (#1808 row 258): a gate chat with no sign of work for this long
// is quiet, and an IN PROGRESS row nobody worked on for this long says since when. A sign is a checkpoint journal of
// its assignment, a recorded "seen working" stamp (the controller's, or this computer's own reading of the chat,
// programme-chat-signs.cjs), or, before the first one, its launch. Longer or shorter waits that are not a quiet chat
// keep their own windows: a returned gate is the lane's hand-off for TASK_IDLE_HOURS while its session stays open.
const QUIET_HOURS = 3;
// A step between two chats of one cycle, or between two of a landing, takes at most this long; past it the work stopped and waits.
const HAND_OVER_MS = 6 * HOUR_MS;

// Why a gate's chat stopped, as this computer read it from the chat (programme-chat-signs.cjs): { why, at, until? }, `until` when a
// usage limit resets.
const CHAT_STOPS = Object.freeze(['limit', 'returned', 'owner', 'parked']);
const stopValid = (value, utcTime) => isObject(value) && Object.keys(value).every(key => ['why', 'at', 'until'].includes(key)) && CHAT_STOPS.includes(value.why) && utcTime(value.at)
  && (value.until === undefined || (value.why === 'limit' && utcTime(value.until)));

// Why the chat of the job's current assignment stopped, from its open gate session entries (`open`) and its newest sign (`last`), as its row says it, or null (#1808 row 258): { text, brief, chore }, `brief` the page's short words with `short` times. This
// computer reads it from the chat itself and keeps it on the gate session entry (programme-chat-signs.cjs). It counts
// until the chat goes on: a sign more than CHAT_STOP_SLACK_MS after the stop (the checkpoint its own last turn wrote comes a
// little later than its last reply) ends it, and a usage limit counts until QUIET_HOURS after it resets.
// The failure it prevents: a chat parked at a weekly limit read "quiet, controller to confirm" for days.
const CHAT_STOP_SLACK_MS = 10 * 60 * 1000;
const CHAT_STOP_TEXT = Object.freeze({
  limit: { text: ({ at, until }, time) => `stopped at a usage limit since ${time(Date.parse(at))} SGT${until ? `, which resets ${time(Date.parse(until))} SGT` : ''}`, brief: ({ until }, short) => `stopped at a usage limit${until ? ` until ${short(Date.parse(until))}` : ''}`, chore: null },
  returned: { text: () => "handed over, controller's step", brief: () => 'handed over', chore: 'returned' },
  owner: { text: () => "waits for the owner's answer", brief: () => "waits for the owner's answer", chore: null },
  parked: { text: () => 'parked, waits for its go-ahead', brief: () => 'parked', chore: null },
});
function chatStopped(open, { last, now, time, short }) {
  if (!open.length || !open.every(entry => entry.stopped)) return null;
  const { stopped } = open.reduce((a, b) => (Date.parse(b.stopped.at) > Date.parse(a.stopped.at) ? b : a));
  if (last !== null && last - Date.parse(stopped.at) > CHAT_STOP_SLACK_MS) return null;
  if (stopped.until && now - Date.parse(stopped.until) >= QUIET_HOURS * HOUR_MS) return null;
  const { text, brief, chore } = CHAT_STOP_TEXT[stopped.why];
  return { text: text(stopped, time), brief: brief(stopped, short), chore };
}

// The band with `quiet since <time>` at its reason's end when a row that is not held had no work for QUIET_HOURS (#1808 row 259),
// whatever its next step: a merge or fix due, a returned gate, a closed session, the close. The time is the newest of `signs`, its last
// work. `live` is what is at work on each of its jobs (jobWork), `prs` their pull requests. A task whose session is at work or stopped at a limit,
// for the owner or for its go-ahead, one that waits on the owner, one whose pull request's checks still run at its head, and a
// row that says the time already get none.
// The failure it prevents: a merge due for two days read the same as one due for a minute.
function quietBand(band, { live, prs, signs, now, time }) {
  if (band.owner || / quiet since \d/.test(` ${band.reason}`)) return band;
  if (live.some(work => work && !['quiet', 'returned'].includes(work.kind) && work.chore !== 'returned')) return band;
  if (prs.some(pr => ['OPEN', 'DRAFT'].includes(pr?.state) && pr.checks?.state === 'PENDING' && pr.checks.at_head === pr.head)) return band;
  const since = Math.max(...signs.filter(Number.isFinite));
  if (!Number.isFinite(since) || now - since < QUIET_HOURS * HOUR_MS) return band;
  const said = `quiet since ${time(since)}`;
  return { ...band, reason: band.reason === '-' ? said : `${band.reason}; ${said}` };
}

module.exports = Object.freeze({ HAND_OVER_MS, QUIET_HOURS, CHAT_STOPS, stopValid, chatStopped, quietBand });
