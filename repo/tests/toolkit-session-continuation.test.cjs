'use strict';

// A session the host moved a chat onto (the Claude desktop app's Rewind) carries the earlier
// session's session-start mark, exactly, when the host's own record proves it (#1807 S2). The
// session-mark owner (SessionEpochs) takes the proof as a neutral `continuation` function; the merge
// hold's typed line, card tap and standing answer read the result. Table-driven from the S2
// invariant model. Every case uses a temporary user-state folder; the proof is a fixture function
// (the desktop record reader has its own test, toolkit-claude-desktop-chat.test.cjs).

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const gate = require('../scripts/toolkit-governance-gate.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');

const P = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const S1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const S = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SHA = '62405ebd4c27859d66036e18f13c856c645d366d';
const PROVENANCE = ['origin', 'resumed', 'forked', 'resumedFromSessionShell', 'resumeNeedsTypedMerge', 'resumeHostSessionPresent', 'startRecord', 'continued'];

// One temporary home per case; `repo` is a shared git folder with a GitHub origin for the merge
// hold's rows (made once per test: a git start costs most of a case's time on Windows).
function repository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-session-continuation-repo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a');
  childProcess.execFileSync('git', ['init', '-q', '-b', 'main', repo], { stdio: 'ignore', windowsHide: true });
  childProcess.execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/owner/a.git'], { stdio: 'ignore', windowsHide: true });
  return repo;
}

function world(t, repo = null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-session-continuation-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const registryOptions = { registryPath: path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true, home };
  const folder = path.join(path.dirname(registryOptions.registryPath), gate.SESSIONS_FOLDER);
  const markFile = id => path.join(folder, `s-${require('node:crypto').createHash('sha256').update(id).digest('hex').slice(0, 32)}.json`);
  const mark = id => { try { return JSON.parse(fs.readFileSync(markFile(id), 'utf8')); } catch { return null; } };
  const provenance = id => {
    const record = mark(id);
    return record && Object.fromEntries(PROVENANCE.filter(key => record[key] !== undefined && record[key] !== false).map(key => [key, record[key]]));
  };
  const epochs = (options = {}) => new gate.SessionEpochs({ registryOptions, environment: {}, host: 'claude-code', ...options });
  return { root, home, repo, registryOptions, folder, markFile, mark, provenance, epochs };
}

// A fixture proof: S continues the listed sessions, nearest first.
const proves = (...ancestors) => id => (id === S ? { ancestors } : null);

// How the earlier session P was started, and the provenance a continued session must carry from it.
const PARENTS = {
  'user-started': {
    make: w => w.epochs().start(P, 'startup'),
    carried: { origin: 'user-started', resumed: true, continued: true },
  },
  'user-started, reopened on its own id': {
    make: w => { w.epochs().start(P, 'startup'); w.epochs().start(P, 'resume'); },
    carried: { origin: 'user-started', resumed: true, continued: true },
  },
  'started by a Toolkit launcher': {
    make: w => w.epochs({ environment: { TOOLKIT_GATE_ROLE: 'G1' } }).start(P, 'startup'),
    carried: { origin: 'automation', resumed: true, continued: true },
  },
  'resumed from a session\'s shell': {
    make: w => { w.epochs().start(P, 'startup'); w.epochs({ environment: { TOOLKIT_HOST_SESSION: P } }).start(P, 'resume'); },
    carried: { origin: 'automation', resumed: true, resumedFromSessionShell: true, resumeHostSessionPresent: true, continued: true },
  },
  'a fork': {
    make: w => w.epochs().start(P, 'fork'),
    carried: { origin: 'unknown', resumed: true, forked: true, continued: true },
  },
  'a Codex reconnect': {
    make: w => { w.epochs({ host: 'codex' }).start(P, 'startup'); w.epochs({ host: 'codex' }).start(P, 'resume'); },
    carried: { origin: 'user-started', resumed: true, resumeNeedsTypedMerge: true, continued: true },
  },
};

// The ways the continued session S gets its mark: the merge hold's read, or S's own later
// resume, compaction or clear (the app runs no session start for the Rewind itself).
const ROUTES = {
  read: w => w.epochs({ continuation: proves(P) }).continueFrom(S),
  resume: w => w.epochs({ continuation: proves(P) }).start(S, 'resume'),
  compact: w => w.epochs({ continuation: proves(P) }).start(S, 'compact'),
  clear: w => w.epochs({ continuation: proves(P) }).start(S, 'clear'),
};

test('a continued session carries exactly the earlier session\'s mark, restrictions included, on every route', t => {
  for (const [parent, { make, carried }] of Object.entries(PARENTS)) {
    for (const [route, run] of Object.entries(ROUTES)) {
      const w = world(t);
      make(w);
      const before = w.mark(P);
      run(w);
      assert.deepEqual(w.provenance(S), carried, `${parent} via ${route}`);
      assert.match(w.mark(S).epoch, /^[0-9a-f]{32}$/, `${parent} via ${route}: a mark of its own`);
      assert.notEqual(w.mark(S).epoch, before.epoch, `${parent} via ${route}: a new epoch, never the parent's`);
      assert.deepEqual(w.mark(P), before, `${parent} via ${route}: the parent's mark is untouched`);
    }
  }
});

test('without a proof the session keeps the old rules: no mark, or a start record marked missing', t => {
  const w = world(t);
  w.epochs().start(P, 'startup');
  assert.equal(w.epochs().continueFrom(S), null, 'no continuation input');
  assert.equal(w.mark(S), null);
  assert.equal(w.epochs({ continuation: () => null }).continueFrom(S), null, 'a continuation that proves nothing');
  assert.equal(w.mark(S), null);
  w.epochs({ continuation: () => null }).start(S, 'compact');
  assert.deepEqual(w.provenance(S), { origin: 'unknown', startRecord: 'missing' });
});

test('a fresh startup or fork of a new id never takes an earlier mark', t => {
  for (const source of ['startup', 'fork']) {
    const w = world(t);
    w.epochs({ environment: { TOOLKIT_GATE_ROLE: 'G1' } }).start(P, 'startup');
    w.epochs({ continuation: proves(P) }).start(S, source);
    assert.equal(w.mark(S).continued, undefined, source);
  }
});

test('a chain of continuations carries the nearest earlier mark, skipping sessions with none or a lost one', t => {
  const cases = [
    ['the middle session never got a mark', () => {}],
    ['the middle session\'s own compaction found no mark', w => w.epochs().start(S1, 'compact')],
    ['the middle session\'s own resume found no mark', w => w.epochs().start(S1, 'resume')],
  ];
  for (const [name, middle] of cases) {
    const w = world(t);
    w.epochs().start(P, 'startup');
    middle(w);
    w.epochs({ continuation: proves(S1, P) }).continueFrom(S);
    assert.deepEqual(w.provenance(S), { origin: 'user-started', resumed: true, continued: true }, name);
  }
  const w = world(t);
  w.epochs().start(P, 'startup');
  w.epochs({ environment: { TOOLKIT_GATE_ROLE: 'G1' } }).start(S1, 'startup');
  w.epochs({ continuation: proves(S1, P) }).continueFrom(S);
  assert.equal(w.provenance(S).origin, 'automation', 'the nearest real mark wins, never a looser one further back');
});

test('a mark that only says its start record was missing is healed on the next read, once', t => {
  const w = world(t);
  w.epochs().start(P, 'startup');
  w.epochs().start(S, 'compact');
  assert.deepEqual(w.provenance(S), { origin: 'unknown', startRecord: 'missing' });
  const result = w.epochs({ continuation: proves(P) }).continueFrom(S);
  assert.match(result.epoch, /^[0-9a-f]{32}$/);
  assert.deepEqual(w.provenance(S), { origin: 'user-started', resumed: true, continued: true });
  const healed = w.mark(S);
  assert.equal(w.epochs({ continuation: proves(P) }).continueFrom(S), null, 'a second read changes nothing');
  assert.deepEqual(w.mark(S), healed);
});

test('a real mark is never replaced: marked, restricted or unreadable sessions stay as they are', t => {
  const cases = {
    'marked by its own start': w => w.epochs().start(S, 'startup'),
    'started by a launcher': w => w.epochs({ environment: { TOOLKIT_GATE_ROLE: 'G1' } }).start(S, 'startup'),
    'resumed from a session\'s shell with a lost start record': w => w.epochs({ environment: { TOOLKIT_HOST_SESSION: S } }).start(S, 'resume'),
    'a fork': w => w.epochs().start(S, 'fork'),
    'an unreadable mark file': w => { fs.mkdirSync(w.folder, { recursive: true }); fs.writeFileSync(w.markFile(S), '{broken'); },
  };
  for (const [name, make] of Object.entries(cases)) {
    const w = world(t);
    w.epochs().start(P, 'startup');
    make(w);
    const before = fs.readFileSync(w.markFile(S), 'utf8');
    assert.equal(w.epochs({ continuation: proves(P) }).continueFrom(S), null, name);
    w.epochs({ continuation: proves(P) }).start(S, 'compact');
    assert.equal(fs.readFileSync(w.markFile(S), 'utf8'), before, name);
  }
});

test('a continuation that cannot give a mark is refused with its reason and writes nothing', t => {
  const cases = [
    ['the earlier session has no mark', () => {}, proves(P), gate.CONTINUATION_PARENT_UNMARKED],
    ['the earlier session\'s mark is unreadable', w => { fs.mkdirSync(w.folder, { recursive: true }); fs.writeFileSync(w.markFile(P), '{broken'); }, proves(P), gate.CONTINUATION_PARENT_UNMARKED],
    ['only a lost mark further back', w => w.epochs().start(P, 'compact'), proves(P), gate.CONTINUATION_PARENT_UNMARKED],
    ['the host record could not be trusted', w => w.epochs().start(P, 'startup'), () => ({ refused: 'continuation-record-unreadable' }), gate.CONTINUATION_UNREADABLE],
    ['an unknown refusal reads as an untrusted record', w => w.epochs().start(P, 'startup'), () => ({ refused: 'anything else' }), gate.CONTINUATION_UNREADABLE],
    ['the proof itself fails', w => w.epochs().start(P, 'startup'), () => { throw new Error('fixture failure'); }, gate.CONTINUATION_UNREADABLE],
    ['a proof naming the session itself', w => w.epochs().start(S1, 'startup'), proves(S), gate.CONTINUATION_UNREADABLE],
    ['a proof naming an empty id', w => w.epochs().start(P, 'startup'), proves(''), gate.CONTINUATION_UNREADABLE],
  ];
  for (const [name, make, continuation, reason] of cases) {
    const w = world(t);
    make(w);
    assert.deepEqual(w.epochs({ continuation }).continueFrom(S), { refused: reason }, name);
    assert.equal(fs.existsSync(w.markFile(S)), false, `${name}: no mark written`);
  }
  for (const proof of [{ ancestors: [] }, { ancestors: 'x' }, 'x', 7]) {
    const w = world(t);
    w.epochs().start(P, 'startup');
    assert.equal(w.epochs({ continuation: () => proof }).continueFrom(S), null, JSON.stringify(proof));
  }
});

test('a launcher marker or another session\'s variable at the moment of carrying makes it automation', t => {
  for (const environment of [{ TOOLKIT_GATE_ROLE: 'G1' }, { TOOLKIT_HOST_SESSION: P }]) {
    const w = world(t);
    w.epochs().start(P, 'startup');
    w.epochs({ environment, continuation: proves(P) }).continueFrom(S);
    assert.equal(w.provenance(S).origin, 'automation', JSON.stringify(environment));
  }
});

// ---- the merge hold reads it --------------------------------------------------------------------

const typed = (w, prompt, continuation, environment = {}) => hold.recordPromptNote({ cwd: w.repo, prompt, session_id: S }, { registryOptions: w.registryOptions, environment, host: 'claude', continuation });

test('the merge hold: a typed line in a continued chat counts as the earlier chat\'s would', t => {
  const rows = [
    ['user-started parent, proved', PARENTS['user-started'].make, proves(P), 1, null],
    ['parent started by a launcher', PARENTS['started by a Toolkit launcher'].make, proves(P), 0, /recorded user-started origin/],
    ['parent resumed from a session\'s shell', PARENTS['resumed from a session\'s shell'].make, proves(P), 0, /revoked/],
    ['parent is a fork', PARENTS['a fork'].make, proves(P), 0, /this session is a fork/],
    ['never marked, nothing proved', PARENTS['user-started'].make, () => null, 0, /no readable session-start mark/],
    ['never marked, no continuation input (Codex or a cloud session)', PARENTS['user-started'].make, null, 0, /no readable session-start mark/],
    ['proved, but the earlier session has no mark', () => {}, proves(P), 0, /that earlier session has no readable session-start mark/],
    ['the app\'s record could not be trusted', PARENTS['user-started'].make, () => ({ refused: 'continuation-record-unreadable' }), 0, /own record of this chat could not be read or trusted/],
  ];
  const repo = repository(t);
  for (const [name, make, continuation, count, note] of rows) {
    const w = world(t, repo);
    make(w);
    const result = typed(w, 'merge 5', continuation);
    assert.equal(result.count, count, name);
    if (note) assert.match(result.note, note, name); else assert.equal(result.note, '', name);
    if (count === 0 && !(continuation && continuation(S)?.ancestors && w.mark(P))) assert.equal(w.mark(S), null, `${name}: typed text creates no mark`);
  }
});

test('the merge hold: a tap on the merge card in a continued chat is recorded', t => {
  const repo = repository(t);
  const w = world(t, repo);
  PARENTS['user-started'].make(w);
  const card = hold.mergeCard('owner/a', 5, SHA);
  const options = { registryOptions: w.registryOptions, environment: {}, host: 'claude', continuation: proves(P) };
  const base = { cwd: w.repo, session_id: S, tool_name: 'AskUserQuestion', tool_use_id: 'toolu_card' };
  assert.equal(hold.cardAsked({ ...base, tool_input: card }, options), true);
  const answered = hold.cardAnswered({ ...base, tool_input: card, tool_response: { questions: card.questions, answers: { [card.questions[0].question]: 'Merge' } } }, options);
  assert.match(answered.context, /recorded the user's tap on Merge/);
  assert.ok(new hold.MergeApprovals({ registryOptions: w.registryOptions }).find('owner/a', 5));
  const control = world(t, repo);
  const refused = { ...options, registryOptions: control.registryOptions, continuation: proves(P) };
  assert.equal(hold.cardAsked({ ...base, cwd: control.repo, tool_input: card }, refused), false, 'control: no earlier mark, no card');
});

test('the merge hold: the standing check reads a continued chat as user-started (Q2 A: standing auto-merge kept)', t => {
  const repo = repository(t);
  const w = world(t, repo);
  PARENTS['user-started'].make(w);
  const without = hold.standingAnswer({ session_id: S }, w.repo, { registryOptions: w.registryOptions, environment: {}, host: 'claude' });
  assert.equal(without.checks.sessionMarked, false);
  const standing = hold.standingAnswer({ session_id: S }, w.repo, { registryOptions: w.registryOptions, environment: {}, host: 'claude', continuation: proves(P) });
  assert.equal(standing.checks.sessionMarked, true);
  assert.equal(standing.checks.userStartedOrigin, true);
  assert.equal(standing.checks.resumed, true);
  assert.equal(standing.typedBlock ?? null, null, 'a typed line or card would count too');
  const restricted = world(t, repo);
  PARENTS['started by a Toolkit launcher'].make(restricted);
  const automation = hold.standingAnswer({ session_id: S }, restricted.repo, { registryOptions: restricted.registryOptions, environment: {}, host: 'claude', continuation: proves(P) });
  assert.equal(automation.checks.userStartedOrigin, false, 'a restricted parent stays restricted');
});
