'use strict';

// Holder orders: how a controller that cannot run commands itself (a Projects controller has no
// shell) still makes its own programme writes. The controller writes the order: the exact writes,
// for the parent it holds now, until a near expiry. A session it hands the order to runs it with
// `programme.cjs run-order`, and only those writes run, each as the holder, one at a time. The
// parent's private part logs every order: its id, digest, the running session's hash and what each
// write did, so a re-run continues where the last run stopped and never repeats a finished write.
//
// An order carries no authority of its own beyond the controller's word, as the holder session
// string does today; it narrows that word to named writes, a time limit and a trail. It never
// claims, takes over, creates the parent or moves the state.
const crypto = require('node:crypto');
const { ProgrammeError, ATTENTION_NOTE_LIMIT, DUE_TIME, SECRET_SHAPES, keyNames } = require('./programme-state.cjs');
const { checkQueueAnswer } = require('./programme-queue-answers.cjs');

const SCHEMA = 'toolkit.programme-holder-order.v1';
const MAX_OPS = 60;
const MAX_HOURS = 24;
const LOG_LIMIT = 50;
const PREFIX_FLAG = 'prefix';
// The writes an order may carry, each with its required and optional fields. Never: claim, a
// takeover, init-parent, migrate-state; refresh needs no order, anyone runs it. A page's hand-written text
// changes only through `mark-archive`, `shape` and `row-write`.
const OPS = Object.freeze({
  ack: { required: ['finding', 'next'], optional: ['due'] },
  dispose: { required: ['finding', 'reason'], optional: [] },
  update: { required: ['issue', 'patch'], optional: [] },
  'update-parent': { required: ['patch'], optional: [] },
  // Queue numbers: `set` as the command line takes it (1467=1,1546=2).
  number: { required: ['set', 'reason'], optional: ['shift'] },
  // The takeover's steps: `done` or `skip` as the command line takes it, or neither to settle the queue numbers alone.
  'takeover-steps': { required: [], optional: ['done', 'skip', 'reason'] },
  reopen: { required: ['issue', 'reason'], optional: ['assignment', 'for-pr', 'slice', 'queue-full', 'queue-no-chat', 'queue-skip'] },
  interrupt: { required: ['issue', 'reason'], optional: ['slice'] },
  assign: { required: ['issue', 'role', 'assignment'], optional: ['supersede', 'reason', 'for-pr', 'slice', 'queue-full', 'queue-no-chat', 'queue-skip'] },
  return: { required: ['issue'], optional: ['record', 'assignment', 'at-head', 'consume', 'verdict', 'reason'] },
  'mark-archive': { required: ['issue'], optional: ['before', 'remove'] },
  'gate-session': { required: ['issue', 'assignment'], optional: ['host', 'host-session', 'closed', 'seen', 'replace', 'reason'] },
  // The rows file inline, as `rows`: { items, plan? }.
  rows: { required: ['issue', 'rows', 'record'], optional: [] },
  // The shaped hand-written text inline, as `page`.
  shape: { required: ['issue', 'page'], optional: [] },
  // One row change: `add` (a list of rows), `tick` or `untick` (a list of words, each naming one row), `reword`
  // (words) with `text`, `move` (words) with `to`, `number` (true), or `confirm` (row numbers) with `waits`, `reason` and for a date `due`.
  'row-write': { required: ['issue'], optional: ['add', 'tick', 'untick', 'reword', 'text', 'move', 'to', 'number', 'confirm', 'waits', 'due', 'reason'] },
});
// A `mark-archive` write names whole lines of the page: the line to put `## Archive` above, or the
// link lines to remove.
const LINE_LIMIT = 4000;
const REMOVE_LIMIT = 200;
const KEYS = ['schema', 'order_id', 'parent_issue', 'holder_session', 'epoch', 'expires_at', 'record', 'ops'];

const refuse = message => new ProgrammeError('ORDER_INVALID', `The holder order is invalid: ${message}. Nothing was written; ask the controller for a corrected order.`);
const text = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

function orderDigest(order) {
  return crypto.createHash('sha256').update(JSON.stringify(canonical(order))).digest('hex');
}

// Checks one write: a known command, exactly its fields, and values the command line would accept.
function checkOp(op, at) {
  if (!op || typeof op !== 'object' || Array.isArray(op)) throw refuse(`write ${at + 1} is not an object`);
  const shape = OPS[op.command];
  if (!shape) throw refuse(`write ${at + 1} is ${JSON.stringify(op.command)}; an order carries only ${Object.keys(OPS).join(', ')}`);
  const fields = Object.keys(op).filter(key => key !== 'command');
  const unknown = fields.filter(key => !shape.required.includes(key) && !shape.optional.includes(key));
  if (unknown.length) throw refuse(`write ${at + 1} (${op.command}) has unknown field ${keyNames(unknown.slice(0, 1))}`);
  const missing = shape.required.filter(key => op[key] === undefined);
  if (missing.length) throw refuse(`write ${at + 1} (${op.command}) needs ${missing.join(', ')}`);
  if (op.issue !== undefined && !(Number.isSafeInteger(op.issue) && op.issue > 0)) throw refuse(`write ${at + 1} needs a whole issue number`);
  // The open pull request a G1 fix round works on, as `--for-pr` takes it.
  if (op['for-pr'] !== undefined && !(Number.isSafeInteger(op['for-pr']) && op['for-pr'] > 0 && op['for-pr'] < 1e10)) throw refuse(`write ${at + 1} needs for-pr as a whole pull request number`);
  // The answer to the queue order check, as `--queue-full`, `--queue-no-chat` and `--queue-skip` take it.
  const queueNeeds = (ok, why) => { if (!ok) throw refuse(`write ${at + 1} (${op.command}): ${why.replace(/\.$/, '')}`); };
  for (const key of ['queue-full', 'queue-no-chat', 'queue-skip']) queueNeeds(op[key] === undefined || typeof op[key] === 'string', `${key} is text`);
  checkQueueAnswer(op.command, op, queueNeeds, SECRET_SHAPES);
  if (op.command === 'takeover-steps') { const problem = require('./programme-takeover-steps.cjs').argsProblem(op); if (problem) throw refuse(`write ${at + 1}: ${problem.replace(/\.$/, '')}`); }
  if (op.finding !== undefined && !/^[0-9a-f]{12}$/.test(String(op.finding))) throw refuse(`write ${at + 1} needs the 12-character finding id`);
  if (op.patch !== undefined && (!op.patch || typeof op.patch !== 'object' || Array.isArray(op.patch))) throw refuse(`write ${at + 1} needs its patch as a JSON object`);
  if (op.command === 'shape' && (typeof op.page !== 'string' || !op.page.trim() || op.page.length > 60000)) throw refuse(`write ${at + 1} (shape) needs page as text of at most 60000 characters`);
  if (op.command === 'rows' && (!op.rows || typeof op.rows !== 'object' || Array.isArray(op.rows))) throw refuse(`write ${at + 1} (rows) needs rows as a JSON object`);
  for (const key of ['supersede', 'closed', 'seen', 'replace', 'shift']) {
    if (op[key] !== undefined && typeof op[key] !== 'boolean') throw refuse(`write ${at + 1} needs ${key} as true or false`);
  }
  if (op.set !== undefined && !text(op.set, 10000)) throw refuse(`write ${at + 1} needs set as <task>=<number>, comma-separated`);
  for (const key of ['reason', 'done', 'skip', 'assignment', 'slice', 'role', 'record', 'consume', 'verdict', 'at-head', 'next', 'due', 'host', 'host-session']) {
    if (op[key] !== undefined && !text(op[key], 500)) throw refuse(`write ${at + 1} needs ${key} as non-empty text`);
  }
  // The finding's own limits, so an order is refused whole before a run stops on one write.
  for (const key of ['next', 'reason']) {
    if (['ack', 'dispose'].includes(op.command) && op[key] !== undefined && op[key].length > ATTENTION_NOTE_LIMIT) throw refuse(`write ${at + 1} (${op.command}) needs ${key} of at most ${ATTENTION_NOTE_LIMIT} characters`);
  }
  if (op.command === 'ack' && op.due !== undefined && !DUE_TIME.test(op.due)) throw refuse(`write ${at + 1} (ack) needs due as an ISO 8601 date and time with Z or an offset`);
  if (op.command === 'mark-archive') {
    if ((op.before === undefined) === (op.remove === undefined)) throw refuse(`write ${at + 1} (mark-archive) needs exactly one of before or remove`);
    const line = value => typeof value === 'string' && value.trim() !== '' && value.length <= LINE_LIMIT && !/[\r\n]/.test(value);
    if (op.before !== undefined && !line(op.before)) throw refuse(`write ${at + 1} (mark-archive) needs before as one line of at most ${LINE_LIMIT} characters`);
    if (op.remove !== undefined && !(Array.isArray(op.remove) && op.remove.length > 0 && op.remove.length <= REMOVE_LIMIT && op.remove.every(line)))
      throw refuse(`write ${at + 1} (mark-archive) needs remove as a list of 1 to ${REMOVE_LIMIT} lines`);
  }
  if (op.command === 'row-write') {
    const line = value => typeof value === 'string' && value.trim() !== '' && value.length <= LINE_LIMIT && !/[\r\n]/.test(value);
    const lines = value => Array.isArray(value) && value.length > 0 && value.length <= REMOVE_LIMIT && value.every(line);
    if (['add', 'tick', 'untick', 'reword', 'move', 'number', 'confirm'].filter(key => op[key] !== undefined).length !== 1) throw refuse(`write ${at + 1} (row-write) needs exactly one of add, tick, untick, reword, move, number or confirm`);
    if (op.number !== undefined && op.number !== true) throw refuse(`write ${at + 1} (row-write) takes number only as true`);
    for (const key of ['add', 'tick', 'untick']) if (op[key] !== undefined && !lines(op[key])) throw refuse(`write ${at + 1} (row-write) needs ${key} as a list of 1 to ${REMOVE_LIMIT} lines`);
    for (const [key, other] of [['reword', 'text'], ['move', 'to']]) if ((op[key] === undefined) !== (op[other] === undefined)) throw refuse(`write ${at + 1} (row-write) takes ${key} and ${other} together`);
    const unchecked = require('./programme-row-checks.cjs').argsProblem(op);
    if (unchecked) throw refuse(`write ${at + 1}: ${unchecked.replace(/\.$/, '')}`);
    for (const key of ['reword', 'text', 'move', 'confirm']) if (op[key] !== undefined && !line(op[key])) throw refuse(`write ${at + 1} (row-write) needs ${key} as one line of at most ${LINE_LIMIT} characters`);
    if (op.to !== undefined && !(Number.isSafeInteger(op.to) && op.to > 0 && op.to !== op.issue)) throw refuse(`write ${at + 1} (row-write) needs to as another task's issue number`);
  }
  if (op.command === 'gate-session' && [Boolean(op.host), Boolean(op.closed), Boolean(op.seen)].filter(Boolean).length !== 1) throw refuse(`write ${at + 1} (gate-session) needs exactly one of host, seen or closed`);
  if (op.command === 'return' && Boolean(op.record) === Boolean(op.consume)) throw refuse(`write ${at + 1} (return) needs exactly one of record or consume`);
  if (op.command === 'return' && op.consume && !op.verdict) throw refuse(`write ${at + 1} (return consume) needs a verdict`);
  if (op.command === 'return' && op.reason !== undefined && !op.consume) throw refuse(`write ${at + 1} (return) takes a reason only with consume`);
  return op;
}

// True once the order's expiry has passed. run-order asks again before every write.
function isExpired(order, nowMs = Date.now) {
  const expires = Date.parse(order.expires_at);
  return !Number.isFinite(expires) || expires <= nowMs();
}

function expiredError(order) {
  return new ProgrammeError('ORDER_EXPIRED', `The holder order ${order.order_id} expired at ${order.expires_at}. Nothing was written; ask the controller for a fresh one.`);
}

// The order itself, against the clock. Fence checks against the parent come later, at run time.
function validateOrder(order, { nowMs = Date.now } = {}) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) throw refuse('it must be a JSON object');
  const keys = Object.keys(order);
  const unknown = keys.filter(key => !KEYS.includes(key));
  if (unknown.length) throw refuse(`unknown field ${keyNames(unknown.slice(0, 1))}`);
  const missing = KEYS.filter(key => order[key] === undefined);
  if (missing.length) throw refuse(`it needs ${missing.join(', ')}`);
  if (order.schema !== SCHEMA) throw refuse(`its schema must be ${SCHEMA}`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/.test(String(order.order_id))) throw refuse('order_id must be 3 to 80 letters, digits, dots, dashes or underscores');
  if (!(Number.isSafeInteger(order.parent_issue) && order.parent_issue > 0)) throw refuse('parent_issue must be the parent issue number');
  if (!text(order.holder_session, 200)) throw refuse('holder_session must name the session that holds the parent');
  if (!(Number.isSafeInteger(order.epoch) && order.epoch > 0)) throw refuse('epoch must be the parent\'s current epoch');
  if (!text(order.record, 300)) throw refuse('record must name the brief or decision record that issued it');
  const expires = Date.parse(order.expires_at);
  if (!Number.isFinite(expires)) throw refuse('expires_at must be a date and time');
  if (expires <= nowMs()) throw expiredError(order);
  if (expires > nowMs() + MAX_HOURS * 3600 * 1000) throw refuse(`expires_at must be within ${MAX_HOURS} hours`);
  if (!Array.isArray(order.ops) || order.ops.length === 0 || order.ops.length > MAX_OPS) throw refuse(`ops must list 1 to ${MAX_OPS} writes`);
  order.ops.forEach(checkOp);
  return order;
}

// The order must be for this parent and its holder now: an order written before a takeover or for
// another programme runs nothing.
function checkFence(order, parentDoc, writerPrefix) {
  if (order.parent_issue !== parentDoc.parent_issue) throw new ProgrammeError('ORDER_INVALID', `The holder order is for #${order.parent_issue}, but this programme's parent is #${parentDoc.parent_issue}. Nothing was written.`);
  const fence = parentDoc.fence || {};
  if (fence.holder_prefix !== writerPrefix || fence.holder_session !== order.holder_session || fence.epoch !== order.epoch) {
    throw new ProgrammeError('ORDER_STALE', `The holder order ${order.order_id} names the holder at epoch ${order.epoch}, but the parent is at epoch ${fence.epoch ?? 'none'}${fence.holder_session === order.holder_session ? '' : ' under another holder'}. Nothing was written; ask the controller for a fresh order.`);
  }
}

// The order's log entry in the parent's private part, or null.
function logEntry(parentDoc, orderId) {
  const log = Array.isArray(parentDoc?.private?.holder_orders) ? parentDoc.private.holder_orders : [];
  return log.find(entry => entry?.order_id === orderId) || null;
}

// The parent document with this order's entry replaced, keeping the newest LOG_LIMIT orders.
function withLog(doc, entry) {
  const log = (Array.isArray(doc.private?.holder_orders) ? doc.private.holder_orders : []).filter(item => item?.order_id !== entry.order_id);
  return { ...doc, private: { ...doc.private, holder_orders: [...log, entry].slice(-LOG_LIMIT) } };
}

// The command line arguments one write runs with, as the holder.
function opArgs(op, holderSession, prefix) {
  const args = { command: op.command, controller: true, session: holderSession, json: true, [PREFIX_FLAG]: prefix };
  for (const [key, value] of Object.entries(op)) {
    if (key === 'command') continue;
    if (key === 'patch') args.patchValue = value;
    else if (key === 'rows') args.rowsValue = value;
    else if (key === 'page') args.pageValue = value;
    else args[key] = value;
  }
  return args;
}

// Runs one write: WARNED, with what it says, for one that is done and only names what an earlier run may have lost.
function warned(run) {
  try { return run(); } catch (error) {
    if (!error.details?.named) throw error;
    return { outcome: 'WARNED', detail: error.message };
  }
}

module.exports = { SCHEMA, OPS, MAX_OPS, MAX_HOURS, LOG_LIMIT, orderDigest, validateOrder, isExpired, expiredError, checkFence, logEntry, withLog, opArgs, warned };
