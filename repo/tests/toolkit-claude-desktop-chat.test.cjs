'use strict';

// The Claude desktop app's record reader (toolkit-claude-desktop-chat.cjs): which session a Rewind
// proves this one continues. Default deny, table-driven from the #1807 S2 invariant model. Every
// record is a fixture written into a temporary folder; no real app folder is read.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const desktop = require('../scripts/toolkit-claude-desktop-chat.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const CHAT = 'local_11111111-1111-4111-8111-111111111111';
const OTHER_CHAT = 'local_22222222-2222-4222-8222-222222222222';
const id = digit => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const [P, S1, S, A, B, C] = ['a', 'b', 'c', 'd', 'e', 'f'].map(id);
const edge = (parent, child) => ({ parent, child, at: '2026-12-04T00:52:17.000Z' });
const record = (fields = {}) => ({ sessionId: CHAT, cliSessionId: S, priorCliSessionIds: [P], rewindEdges: [edge(P, S)], isArchived: false, ...fields });

// The home folder is the fixture's own too, so no real app folder is read on any platform.
function world(t, { platform } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-claude-desktop-chat-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = (account = 'claude_fixture') => {
    const dir = path.join(root, 'Claude-Data', account, 'claude-code-sessions', 'a', 'b');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  return {
    root,
    deps: { localAppData: root, home: path.join(root, 'home'), ...(platform ? { platform } : {}) },
    write(content, { chat = CHAT, account } = {}) {
      fs.writeFileSync(path.join(folder(account), `${chat}.json`), typeof content === 'string' ? content : JSON.stringify(content));
    },
    folder,
  };
}

const ENV = { CLAUDE_CODE_HOST_SESSION_ID: CHAT };

// [name, environment, files ([content, options]), session, expected]
const ROWS = [
  ['a Rewind the record proves', ENV, [[record()]], S, { ancestors: [P] }],
  ['a chain of Rewinds, nearest first', ENV, [[record({ rewindEdges: [edge(P, S1), edge(S1, S)] })]], S, { ancestors: [S1, P] }],
  ['a chain longer than four stops at four', ENV, [[record({ rewindEdges: [edge(C, B), edge(B, A), edge(A, P), edge(P, S1), edge(S1, S)] })]], S, { ancestors: [S1, P, A, B] }],
  ['the host-session variable naming this session', { ...ENV, TOOLKIT_HOST_SESSION: S }, [[record()]], S, { ancestors: [P] }],
  ['no desktop chat id (a terminal or IDE chat)', {}, [[record()]], S, null],
  ['a chat id not in the app form', { CLAUDE_CODE_HOST_SESSION_ID: CHAT.toUpperCase() }, [[record()]], S, null],
  ['a chat id with a suffix', { CLAUDE_CODE_HOST_SESSION_ID: `${CHAT}x` }, [[record()]], S, null],
  ['a Toolkit launcher marker', { ...ENV, TOOLKIT_GATE_ROLE: 'G1' }, [[record()]], S, null],
  ['the host-session variable naming another session (an agent\'s own fork)', { ...ENV, TOOLKIT_HOST_SESSION: P }, [[record()]], S, null],
  ['an empty host-session variable', { ...ENV, TOOLKIT_HOST_SESSION: '' }, [[record()]], S, null],
  ['no record for the chat', ENV, [], S, null],
  ['only another chat\'s record names this session', ENV, [[record({ sessionId: OTHER_CHAT }), { chat: OTHER_CHAT }]], S, null],
  ['a record whose sessionId is another chat\'s', ENV, [[record({ sessionId: OTHER_CHAT })]], S, { refused: 'continuation-record-unreadable' }],
  ['a record run by another session (an agent\'s headless fork inheriting the chat id)', ENV, [[record({ cliSessionId: P })]], S, null],
  ['a record with no rewindEdges', ENV, [[record({ rewindEdges: undefined })]], S, null],
  ['a Rewind edge for another session only', ENV, [[record({ rewindEdges: [edge(A, B)] })]], S, null],
  ['an empty rewindEdges list', ENV, [[record({ rewindEdges: [] })]], S, null],
  ['rewindEdges not a list', ENV, [[record({ rewindEdges: { parent: P, child: S } })]], S, { refused: 'continuation-record-unreadable' }],
  ['over 256 edges', ENV, [[record({ rewindEdges: [...Array.from({ length: 256 }, () => edge(A, B)).map((item, index) => ({ ...item, child: `${index.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000` })), edge(P, S)] })]], S, { refused: 'continuation-record-unreadable' }],
  ['an edge with no child', ENV, [[record({ rewindEdges: [{ parent: P }, edge(P, S)] })]], S, { refused: 'continuation-record-unreadable' }],
  ['an edge whose parent is not a session id', ENV, [[record({ rewindEdges: [edge('not-a-session', S)] })]], S, { refused: 'continuation-record-unreadable' }],
  ['an edge that is a list', ENV, [[record({ rewindEdges: [[P, S]] })]], S, { refused: 'continuation-record-unreadable' }],
  ['a session rewound from itself', ENV, [[record({ rewindEdges: [edge(S, S)] })]], S, { refused: 'continuation-record-unreadable' }],
  ['two parents for this session', ENV, [[record({ rewindEdges: [edge(P, S), edge(A, S)] })]], S, { refused: 'continuation-record-unreadable' }],
  ['a cycle', ENV, [[record({ rewindEdges: [edge(P, S), edge(S, P)] })]], S, { refused: 'continuation-record-unreadable' }],
  ['a longer cycle', ENV, [[record({ rewindEdges: [edge(P, S), edge(A, P), edge(S, A)] })]], S, { refused: 'continuation-record-unreadable' }],
  ['a record that is not JSON', ENV, [['{"sessionId":']], S, { refused: 'continuation-record-unreadable' }],
  ['a record that is a JSON list', ENV, [[[record()]]], S, { refused: 'continuation-record-unreadable' }],
  ['a record that is JSON null', ENV, [['null']], S, { refused: 'continuation-record-unreadable' }],
  ['a record over 4 MB', ENV, [[JSON.stringify({ ...record(), padding: 'x'.repeat(desktop.MAX_RECORD_BYTES) })]], S, { refused: 'continuation-record-unreadable' }],
  ['the chat\'s record in two accounts', ENV, [[record()], [record(), { account: 'claude_second' }]], S, { refused: 'continuation-record-unreadable' }],
  ['a session id that is not a Claude Code session id', ENV, [[record({ cliSessionId: 'hook-pack' })]], 'hook-pack', null],
];

test('the Rewind proof reader follows the S2 invariant model, row by row', t => {
  for (const [name, environment, files, session, expected] of ROWS) {
    const w = world(t);
    for (const [content, options] of files) w.write(content, options);
    assert.deepEqual(desktop.rewindAncestors(session, environment, w.deps), expected, name);
  }
});

// Whether the app's record shows the chat this environment names was moved by a Rewind, whatever
// session asks (#1807 S2 round 2): a start or resume there may be an agent's run from the chat's
// shell, which never got the host-session variable. [name, environment, files, expected]
const MOVED_ROWS = [
  ['a Rewind edge, the asking session the chat\'s current one', ENV, [[record()]], true],
  ['a Rewind edge, the record now run by another session', ENV, [[record({ cliSessionId: A })]], true],
  ['a chain of Rewinds', ENV, [[record({ rewindEdges: [edge(P, S1), edge(S1, S)] })]], true],
  ['a launcher marker or the variable is the gate\'s own rule, not this reader\'s', { ...ENV, TOOLKIT_GATE_ROLE: 'G1', TOOLKIT_HOST_SESSION: P }, [[record()]], true],
  ['no Rewind edge (a chat never rewound)', ENV, [[record({ rewindEdges: undefined })]], false],
  ['an empty rewindEdges list', ENV, [[record({ rewindEdges: [] })]], false],
  ['no desktop chat id', {}, [[record()]], false],
  ['a chat id not in the app form', { CLAUDE_CODE_HOST_SESSION_ID: CHAT.toUpperCase() }, [[record()]], false],
  ['no record for the chat (a new chat before the app writes one)', ENV, [], false],
  ['a record whose sessionId is another chat\'s', ENV, [[record({ sessionId: OTHER_CHAT })]], false],
  ['the chat\'s record in two accounts', ENV, [[record()], [record(), { account: 'claude_second' }]], false],
  ['a record over 4 MB', ENV, [[JSON.stringify({ ...record(), padding: 'x'.repeat(desktop.MAX_RECORD_BYTES) })]], false],
  ['a record that is not JSON', ENV, [['{"sessionId":']], false],
  ['rewindEdges not a list', ENV, [[record({ rewindEdges: { parent: P, child: S } })]], false],
  ['an edge with no child', ENV, [[record({ rewindEdges: [{ parent: P }, edge(P, S)] })]], false],
  ['two parents for one session', ENV, [[record({ rewindEdges: [edge(P, S), edge(A, S)] })]], false],
  ['a cycle', ENV, [[record({ rewindEdges: [edge(P, S), edge(S, P)] })]], false],
  ['a longer cycle away from the current session', ENV, [[record({ rewindEdges: [edge(P, S), edge(A, B), edge(B, C), edge(C, A)] })]], false],
];

test('the moved-chat reader says true only when the app\'s record shows a Rewind of this chat', t => {
  for (const [name, environment, files, expected] of MOVED_ROWS) {
    const w = world(t);
    for (const [content, options] of files) w.write(content, options);
    assert.equal(desktop.movedChat(environment, w.deps), expected, name);
  }
  const w = world(t);
  fs.mkdirSync(path.join(w.folder(), `${CHAT}.json`));
  assert.equal(desktop.movedChat(ENV, w.deps), false, 'a folder named like the record');
  const failing = { get CLAUDE_CODE_HOST_SESSION_ID() { throw new Error('fixture failure'); } };
  assert.equal(desktop.movedChat(failing, {}), false, 'a reader failure gives no fact');
  // Hostile shapes in the record's ids or the chat id never make a record count as moved.
  const list = hostile.cases(hostile.FAMILIES).filter(shape => typeof shape.text === 'string');
  for (const build of [text => record({ rewindEdges: [edge(text, S)] }), text => record({ rewindEdges: [edge(P, `${S}${text}`)] }), text => record({ sessionId: `${CHAT}${text}` })]) {
    hostile.expectDefaultDeny(assert, text => desktop.recordMoved(build(text), CHAT), list);
  }
  hostile.expectDefaultDeny(assert, text => desktop.recordMoved(record(), `${CHAT}${text}`), list);
});

// L1: a rename in one place must reach the reader, or its "absent or naming this session" rule
// would check a name nobody sets.
test('the host-session variable name has one home that both readers use', t => {
  const { HOST_SESSION_VARIABLE } = require('../scripts/toolkit-governed-repo.cjs');
  const gate = require('../scripts/toolkit-governance-gate.cjs');
  assert.equal(HOST_SESSION_VARIABLE, gate.HOST_SESSION_VARIABLE, 'the gate\'s kept copy matches the shared name');
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-claude-desktop-chat.cjs'), 'utf8');
  assert.doesNotMatch(source, /'TOOLKIT_HOST_SESSION'/, 'the reader keeps no copy of its own');
  const w = world(t);
  w.write(record());
  assert.equal(desktop.rewindAncestors(S, { ...ENV, [HOST_SESSION_VARIABLE]: P }, w.deps), null, 'the shared name is the one the reader checks');
});

test('a folder or a non-file named like the chat\'s record proves nothing', t => {
  const w = world(t);
  fs.mkdirSync(path.join(w.folder(), `${CHAT}.json`));
  assert.equal(desktop.rewindAncestors(S, ENV, w.deps), null);
});

test('a reader failure is a refusal, never a proof', () => {
  const environment = { get CLAUDE_CODE_HOST_SESSION_ID() { throw new Error('fixture failure'); } };
  assert.deepEqual(desktop.continuation(environment, {})(S), { refused: 'continuation-record-unreadable' });
  assert.equal(desktop.continuation({}, {})(S), null);
});

test('session files lists only the app\'s local_ files under claude_ accounts', t => {
  const w = world(t);
  w.write(record());
  w.write(record({ sessionId: OTHER_CHAT }), { chat: OTHER_CHAT, account: 'claude_second' });
  fs.writeFileSync(path.join(w.folder(), 'notes.json'), '{}');
  fs.mkdirSync(path.join(w.deps.localAppData, 'Claude-Data', 'other_account', 'claude-code-sessions', 'a', 'b'), { recursive: true });
  fs.writeFileSync(path.join(w.deps.localAppData, 'Claude-Data', 'other_account', 'claude-code-sessions', 'a', 'b', `${CHAT}.json`), '{}');
  assert.deepEqual(desktop.sessionFiles({}, w.deps).map(file => path.basename(file)).sort(), [`${CHAT}.json`, `${OTHER_CHAT}.json`]);
});

// #1807 row 40: the app keeps its data in Electron's appData folder under "Claude" (or "Claude-3p" in
// its third-party mode), and on Windows it moves it into %LOCALAPPDATA%\Claude-Data\claude_<family>.
// A record in the platform's own folder is read there; another platform's folder is not.
test('the chat record is found in the app\'s own data folder on each platform', t => {
  const support = home => path.join(home, 'Library', 'Application Support');
  // [name, platform, environment, data folder (from the fixture root and home)]
  const rows = [
    ['macOS', 'darwin', {}, (root, home) => path.join(support(home), 'Claude')],
    ['macOS, third-party mode', 'darwin', {}, (root, home) => path.join(support(home), 'Claude-3p')],
    ['Linux', 'linux', {}, (root, home) => path.join(home, '.config', 'Claude')],
    ['Linux, third-party mode', 'linux', {}, (root, home) => path.join(home, '.config', 'Claude-3p')],
    ['Linux with XDG_CONFIG_HOME', 'linux', { XDG_CONFIG_HOME: 'xdg' }, root => path.join(root, 'xdg', 'Claude')],
    ['Linux with a relative XDG_CONFIG_HOME, which XDG ignores', 'linux', { XDG_CONFIG_HOME: null }, (root, home) => path.join(home, '.config', 'Claude')],
    ['Windows, data not moved', 'win32', { APPDATA: 'roaming' }, root => path.join(root, 'roaming', 'Claude')],
    ['Windows, data not moved, no APPDATA', 'win32', {}, (root, home) => path.join(home, 'AppData', 'Roaming', 'Claude')],
    ['Windows, third-party mode', 'win32', {}, root => path.join(root, 'Claude-3p')],
    ['Windows, data moved', 'win32', {}, root => path.join(root, 'Claude-Data', 'claude_fixture')],
  ];
  // A folder given as null is the relative one, "xdg".
  const rooted = (root, environment) => Object.fromEntries(Object.entries(environment).map(([key, value]) => [key, value === null ? 'xdg' : path.join(root, value)]));
  for (const [name, platform, environment, data] of rows) {
    const w = world(t, { platform });
    const env = { ...ENV, ...rooted(w.root, environment) };
    const sessions = path.join(data(w.root, w.deps.home), 'claude-code-sessions', 'acct', 'org');
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, `${CHAT}.json`), JSON.stringify(record({ spawnedFrom: { sessionId: OTHER_CHAT } })));
    assert.deepEqual(desktop.sessionFiles(env, w.deps), [path.join(sessions, `${CHAT}.json`)], `${name}: the session files`);
    assert.deepEqual(desktop.rewindAncestors(S, env, w.deps), { ancestors: [P] }, `${name}: the Rewind proof`);
    assert.equal(desktop.movedChat(env, w.deps), true, `${name}: the moved chat`);
    assert.equal(desktop.startedBySession(env, w.deps), 'spawned', `${name}: who started the chat`);
    // Another platform's folder is not this one's: the record is not found there.
    const other = platform === 'darwin' ? 'linux' : 'darwin';
    if (!(platform === 'win32' && name === 'Windows, data moved')) {
      const elsewhere = { ...w.deps, platform: other };
      assert.deepEqual(desktop.sessionFiles(env, elsewhere), [], `${name}: not read on ${other}`);
      assert.equal(desktop.startedBySession(env, elsewhere), 'unreadable', `${name}: no record on ${other}`);
    }
  }
  // With no home given, the home is the environment's own (HOME, or USERPROFILE on Windows), not this
  // process's.
  for (const [platform, variable, data] of [['darwin', 'HOME', home => path.join(support(home), 'Claude')], ['win32', 'USERPROFILE', home => path.join(home, 'AppData', 'Roaming', 'Claude')]]) {
    const w = world(t);
    const home = path.join(w.root, 'env-home');
    const sessions = path.join(data(home), 'claude-code-sessions', 'acct', 'org');
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, `${CHAT}.json`), JSON.stringify(record()));
    assert.deepEqual(desktop.rewindAncestors(S, { ...ENV, [variable]: home }, { localAppData: w.root, platform }), { ancestors: [P] }, `${platform}: the home ${variable} names`);
  }
  // The chat's record in the moved folder and in the app's default one is two records: refused.
  const w = world(t, { platform: 'win32' });
  w.write(record());
  const left = path.join(w.deps.home, 'AppData', 'Roaming', 'Claude', 'claude-code-sessions', 'acct', 'org');
  fs.mkdirSync(left, { recursive: true });
  fs.writeFileSync(path.join(left, `${CHAT}.json`), JSON.stringify(record()));
  assert.deepEqual(desktop.rewindAncestors(S, ENV, w.deps), { refused: 'continuation-record-unreadable' }, 'two records in two data folders');
  assert.equal(desktop.startedBySession(ENV, w.deps), 'unreadable', 'two records in two data folders');
});

// Every shared hostile shape, put into each field the proof reads, proves nothing.
test('hostile ids in the record or the environment never prove a Rewind', t => {
  const list = hostile.cases(hostile.FAMILIES).filter(shape => typeof shape.text === 'string');
  // In the record, as parsed (the file reading is covered by the rows above).
  const inRecord = [
    text => record({ rewindEdges: [edge(text, S)] }),
    text => record({ rewindEdges: [edge(P, `${S}${text}`)] }),
    text => record({ rewindEdges: [edge(text, S1), edge(S1, S)] }),
    text => record({ cliSessionId: `${S}${text}` }),
    text => record({ sessionId: `${CHAT}${text}` }),
  ];
  assert.deepEqual(desktop.recordProof(record(), CHAT, S), { ancestors: [P] }, 'control: the plain record proves it');
  for (const build of inRecord) {
    hostile.expectDefaultDeny(assert, text => Boolean(desktop.recordProof(build(text), CHAT, S)?.ancestors), list);
  }
  for (const [chat, session] of [[CHAT, null], [null, S]]) {
    hostile.expectDefaultDeny(assert, text => Boolean(desktop.recordProof(record(), chat ?? `${CHAT}${text}`, session ?? `${S}${text}`)?.ancestors), list);
  }
  // In the environment, beside a record that would prove a Rewind.
  const w = world(t);
  w.write(record());
  assert.deepEqual(desktop.rewindAncestors(S, ENV, w.deps), { ancestors: [P] }, 'control: the plain record proves it');
  for (const environment of [text => ({ CLAUDE_CODE_HOST_SESSION_ID: `${CHAT}${text}` }), text => ({ ...ENV, TOOLKIT_HOST_SESSION: `${S}${text}` })]) {
    hostile.expectDefaultDeny(assert, text => Boolean(desktop.rewindAncestors(S, environment(text), w.deps)?.ancestors), list);
  }
});

// #2068 row 60: the app refuses SendMessage to another chat from a chat a scheduled task started, so only
// that chat is told the tool that works. Any other chat, and any record in doubt, gets nothing.
test('the scheduled chat line is given only where the app\'s own record says a scheduled task started this very chat', t => {
  const scheduled = { scheduledTaskId: 'fixture-task' };
  const from = { sessionId: OTHER_CHAT, sideSession: true };
  const LINE = desktop.SCHEDULED_CHAT_LINE;
  // [name, environment, files ([content, options]), session, expected]
  const rows = [
    ['a scheduled run', ENV, [[record(scheduled)]], S, LINE],
    ['a second firing or a resume into the same chat, under a new session id', ENV, [[record(scheduled)]], A, LINE],
    ['a scheduled run the user carried on', ENV, [[record({ ...scheduled, scheduledRunContinued: true })]], S, LINE],
    ['the host-session variable naming this session', { ...ENV, TOOLKIT_HOST_SESSION: S }, [[record(scheduled)]], S, LINE],
    ['the owner\'s own chat', ENV, [[record()]], S, ''],
    ['a side chat another chat started, where SendMessage works', ENV, [[record({ spawnedFrom: from })]], S, ''],
    ['a side chat the user opened', ENV, [[record({ spawnedFrom: { ...from, userFork: true } })]], S, ''],
    ['a run started from the scheduled chat\'s own shell', { ...ENV, TOOLKIT_HOST_SESSION: P }, [[record(scheduled)]], S, ''],
    ['a session a Toolkit launcher started from a scheduled chat', { ...ENV, TOOLKIT_GATE_ROLE: 'G1' }, [[record(scheduled)]], S, ''],
    ['a terminal chat', {}, [[record(scheduled)]], S, ''],
    ['no record for the chat', ENV, [], S, ''],
    ['only another chat is scheduled', ENV, [[record()], [record({ ...scheduled, sessionId: OTHER_CHAT }), { chat: OTHER_CHAT }]], S, ''],
    ['a record whose sessionId is another chat\'s', ENV, [[record({ ...scheduled, sessionId: OTHER_CHAT })]], S, ''],
    ['a record that is not JSON', ENV, [['{"scheduledTaskId":']], S, ''],
    ['two records of the chat', ENV, [[record(scheduled)], [record(scheduled), { account: 'claude_second' }]], S, ''],
    ...[null, '', 7, true, {}, ['fixture-task']].map(scheduledTaskId => [`scheduledTaskId ${JSON.stringify(scheduledTaskId)}`, ENV, [[record({ scheduledTaskId })]], S, '']),
  ];
  for (const [name, environment, files, session, expected] of rows) {
    const w = world(t);
    for (const [content, options] of files) w.write(content, options);
    assert.equal(desktop.scheduledChatLine(session, environment, w.deps), expected, name);
  }
  assert.equal(desktop.scheduledChatLine(S, { get CLAUDE_CODE_HOST_SESSION_ID() { throw new Error('fixture failure'); } }, {}), '', 'a reader failure');
  assert.match(LINE, /To message another chat, where the task asks it, use mcp__ccd_session_mgmt__send_message /);
});

// #1807 S4: whether another session (spawnedFrom) or a scheduled task (scheduledTaskId, PR 2096 G2
// L2) started this chat, from the app's own record. A side chat the user opened (userFork) and the
// owner's own chat are not; anything the reader cannot trust is 'unreadable', never an owner chat.
test('the started-by reader says spawned only for a record naming another session or a scheduled task, and unreadable for anything it cannot trust', t => {
  const from = { sessionId: OTHER_CHAT, taskId: 'task_1', title: 'Fixture', sideSession: true, name: 'fixture' };
  // [name, environment, files ([content, options]), expected]
  const rows = [
    ['a side session another session started', ENV, [[record({ spawnedFrom: from })]], 'spawned'],
    ['a side chat the user opened', ENV, [[record({ spawnedFrom: { ...from, userFork: true, btw: true } })]], null],
    ['the owner\'s own chat', ENV, [[record()]], null],
    ['a scheduled run', ENV, [[record({ scheduledTaskId: 'fixture-task' })]], 'spawned'],
    ['a scheduled run the user carried on', ENV, [[record({ scheduledTaskId: 'fixture-task', scheduledRunContinued: true })]], 'spawned'],
    ['a scheduled run that also names the user\'s fork', ENV, [[record({ scheduledTaskId: 'fixture-task', spawnedFrom: { ...from, userFork: true } })]], 'spawned'],
    ...[null, '', 7, true, {}, ['fixture-task']].map(scheduledTaskId => [`scheduledTaskId ${JSON.stringify(scheduledTaskId)}`, ENV, [[record({ scheduledTaskId })]], 'unreadable']),
    ['no desktop chat id (a terminal or IDE chat)', {}, [[record({ spawnedFrom: from })]], null],
    ['a chat id not in the app form', { CLAUDE_CODE_HOST_SESSION_ID: CHAT.toUpperCase() }, [[record({ spawnedFrom: from })]], null],
    ['userFork that is not true', ENV, [[record({ spawnedFrom: { ...from, userFork: 'true' } })]], 'spawned'],
    ['no record for the chat', ENV, [], 'unreadable'],
    ['spawnedFrom that is not an object', ENV, [[record({ spawnedFrom: 'x' })]], 'unreadable'],
    ['spawnedFrom that is a list', ENV, [[record({ spawnedFrom: [from] })]], 'unreadable'],
    ['spawnedFrom null', ENV, [[record({ spawnedFrom: null })]], 'unreadable'],
    ['a record whose sessionId is another chat\'s', ENV, [[record({ sessionId: OTHER_CHAT })]], 'unreadable'],
    ['a record that is not JSON', ENV, [['{"sessionId":']], 'unreadable'],
    ['a record that is JSON null', ENV, [['null']], 'unreadable'],
    ['a record over 4 MB', ENV, [[JSON.stringify({ ...record(), padding: 'x'.repeat(desktop.MAX_RECORD_BYTES) })]], 'unreadable'],
    ['the chat\'s record in two accounts', ENV, [[record()], [record(), { account: 'claude_second' }]], 'unreadable'],
  ];
  for (const [name, environment, files, expected] of rows) {
    const w = world(t);
    for (const [content, options] of files) w.write(content, options);
    assert.equal(desktop.startedBySession(environment, w.deps), expected, name);
  }
  const w = world(t);
  fs.mkdirSync(path.join(w.folder(), `${CHAT}.json`));
  assert.equal(desktop.startedBySession(ENV, w.deps), 'unreadable', 'a folder named like the record');
  const throwing = { get CLAUDE_CODE_HOST_SESSION_ID() { throw new Error('fixture failure'); } };
  assert.equal(desktop.startedBySession(throwing, {}), 'unreadable', 'a reader failure');
  // Hostile text in the record's ids is never an owner chat or a side session the reader trusts as one.
  const list = hostile.cases(hostile.FAMILIES).filter(shape => typeof shape.text === 'string');
  hostile.expectDefaultDeny(assert, text => desktop.recordStartedBy(record({ sessionId: `${CHAT}${text}`, spawnedFrom: from }), CHAT) !== 'unreadable', list);
});
