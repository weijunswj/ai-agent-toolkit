'use strict';

// The Toolkit versions a takeover reports, in its dry run and its done line: the copy this chat loaded, the
// copy that ran, Toolkit main and the repository's cloud sweep, and the one refresh to do. The copies on
// this computer are a fake git and real folders; GitHub is the in-memory one.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { state, FakeGitHub, fixture, wroteNothing, REPO, NEW, WORDS } = require('./programme-takeover-fixture.cjs');
const workflows = require('../scripts/toolkit-cloud-workflows.cjs');
const { TOOLKIT_VERSION, VERSION_REL_PATH } = require('../scripts/toolkit-version.cjs');

const ROOT = path.resolve(__dirname, '../..');
const MAIN = '1'.repeat(40);
const OLD = '3'.repeat(40);
const SWEEP_ROW = workflows.DEFAULT_CLOUD_WORKFLOWS.find(row => row.id === 'programme-sweep');
const SWEEP_FILE = SWEEP_ROW.file;
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// A folder with the files a Toolkit copy has, or only some of them.
function copy({ version = TOOLKIT_VERSION, versionText = null, name = 'ai-agent-toolkit', manifest = '.claude-plugin' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-copy-'));
  temps.push(dir);
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  if (version !== null) write(VERSION_REL_PATH, versionText ?? JSON.stringify({ version }));
  if (name !== null) write(`${manifest}/plugin.json`, JSON.stringify({ name }));
  return dir;
}

// The copy that ran: a checkout at `head` (null: a folder with no git of its own).
const checkout = head => (cwd, args) => {
  const answer = (status, stdout = '') => ({ status, stdout, stderr: '', error: null });
  if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return head ? answer(0, `${ROOT}\n`) : answer(128);
  if (args[0] === 'rev-parse' && args[1] === 'HEAD') return answer(0, `${head}\n`);
  throw new Error(`git ${args.join(' ')} was not expected: Toolkit main is read once, from GitHub`);
};

const sweepCopy = ({ commit = MAIN, edit = text => text } = {}) => {
  const source = fs.readFileSync(path.join(ROOT, SWEEP_ROW.source), 'utf8').replace(/\r\n/g, '\n');
  return edit(workflows.render('programme-sweep', source, commit, null));
};
// A copy as Toolkit wrote them before layouts: one commit for every Toolkit checkout, and no layout field.
const pinnedCopy = () => {
  const current = sweepCopy();
  const body = current.slice(current.indexOf('\n') + 1).replace(/^( {10}ref: ).*vars\.TOOLKIT_REF.*$/gm, `$1${OLD}`);
  return `# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED programme-sweep toolkit=${OLD} sha256=${workflows.bodyHash(body)}\n${body}`;
};

// The governed repository's sweep copy and TOOLKIT_REF variable, and Toolkit main's version, on GitHub.
function world(fx, { sweep = sweepCopy(), pin = null, pinStatus = null, mainVersion = TOOLKIT_VERSION, sweepStatus = null } = {}) {
  const encoded = text => ({ status: 200, json: { encoding: 'base64', sha: 'f'.repeat(40), content: Buffer.from(text, 'utf8').toString('base64') } });
  fx.github.toolkitMain.version = mainVersion;
  fx.github.intercept(call => {
    if (call.method !== 'GET') return undefined;
    if (call.path === `repos/${REPO}/contents/${SWEEP_FILE}?ref=main`) return sweepStatus ? { status: sweepStatus, json: {} } : sweep === null ? { status: 404, json: {} } : encoded(sweep);
    if (call.path === `repos/${REPO}/actions/variables/TOOLKIT_REF`) return pinStatus ? { status: pinStatus, json: {} } : pin === null ? { status: 404, json: {} } : { status: 200, json: { name: 'TOOLKIT_REF', value: pin } };
    return undefined;
  });
  return fx;
}
const argsFor = chat => (chat === undefined ? [] : ['--session-copy', chat]);

test('the done line and the dry run hold the four versions and one refresh action', () => {
  const chat = copy();
  const fx = world(fixture());
  const git = checkout(MAIN);
  const line = `versions: this chat ${TOOLKIT_VERSION}, ran ${TOOLKIT_VERSION} (1111111), Toolkit main ${TOOLKIT_VERSION} (1111111), sweep follows main; refresh: none`;
  const dry = fx.dry(argsFor(chat), { deps: { toolkitGit: git } });
  assert.equal(dry.error, null, dry.error?.message);
  assert.equal(dry.result.versions.line, line);
  assert.deepEqual(dry.result.versions, { line, refresh: 'none', chat: { version: TOOLKIT_VERSION, state: 'current' }, ran: { version: TOOLKIT_VERSION, commit: MAIN, state: 'current' },
    main: { version: TOOLKIT_VERSION, commit: MAIN }, sweep: { state: 'current', text: 'follows main' } });
  const text = fx.run(['takeover', '--session', NEW, ...WORDS, ...argsFor(chat)], { toolkitGit: git });
  assert.ok(text.result.includes(`\nVersions: ${line.slice('versions: '.length)}\n`), text.result);
  const done = fx.takeover(argsFor(chat), { deps: { toolkitGit: git } });
  assert.equal(done.error, null, done.error?.message);
  assert.ok(done.result.done_line.includes(`; ${line}; `), done.result.done_line);
  assert.equal(done.result.done_line.split('refresh: ').length, 2, 'exactly one refresh action');
  assert.equal(done.result.done_line.split('\n').length, 1);
});

// [label, this chat's version (null: not given), the running copy's commit, the sweep, the action, what the line says of them]
const UPDATE = /^run node ".*\/repo\/scripts\/toolkit-local-bridge\.cjs" --repo-update-now --write, then reread CONTROLLER\.md and the global rules$/;
const CHAT = /^say `refresh toolkit`, then go on in a fresh chat$/;
const SWEEP = /^run node ".*\/repo\/scripts\/toolkit-cloud-workflows\.cjs" --repo <target checkout> --refresh-pr$/;
const PIN = new RegExp(`^ask the owner whether the TOOLKIT_REF variable still pins ${REPO} at ${OLD}$`);
const NONE = /^none$/;
const CHATS = [['not given', null, false], ['current', TOOLKIT_VERSION, false], ['behind', '0.0.1', true]];
const RANS = [['current', MAIN, false], ['behind', OLD, true]];
const SWEEPS = [['follows main', {}, NONE], ['pinned', { pin: OLD }, PIN], ['outdated', { sweep: pinnedCopy() }, SWEEP]];

test('the one refresh action: the copy that ran, then this chat\'s, then the sweep, then none, for every order of behind and current', () => {
  let seen = 0;
  for (const [ranLabel, head, ranBehind] of RANS) for (const [chatLabel, version, chatBehind] of CHATS) for (const [sweepLabel, options, sweepAction] of SWEEPS) {
    const fx = world(fixture(), options);
    const { result, error } = fx.dry(argsFor(version === null ? undefined : copy({ version })), { deps: { toolkitGit: checkout(head) } });
    const label = `ran ${ranLabel}, chat ${chatLabel}, sweep ${sweepLabel}`;
    assert.equal(error, null, `${label}: ${error?.message}`);
    assert.match(result.versions.refresh, ranBehind ? UPDATE : chatBehind ? CHAT : sweepAction, label);
    assert.deepEqual([result.versions.ran.state, result.versions.chat?.state ?? 'not given', result.versions.sweep.state],
      [ranBehind ? 'not at main' : 'current', version === null ? 'not given' : chatBehind ? 'behind' : 'current', { 'follows main': 'current', pinned: 'pinned', outdated: 'outdated' }[sweepLabel]], label);
    assert.ok(result.versions.line.endsWith(`; refresh: ${result.versions.refresh}`), label);
    assert.ok(result.versions.line.startsWith(`versions: this chat ${version === null ? 'not given' : version}, ran ${TOOLKIT_VERSION} (${head.slice(0, 7)}), Toolkit main ${TOOLKIT_VERSION} (1111111), sweep `), result.versions.line);
    // A version fact is never a hold.
    assert.deepEqual([result.ready, result.holds], [true, []], label);
    seen += 1;
  }
  assert.equal(seen, 18);
});

test('a copy that ran with no git of its own is compared by version', () => {
  for (const [mainVersion, expected] of [[TOOLKIT_VERSION, 'current'], ['999.0.0', 'behind'], ['0.0.1', 'current']]) {
    const fx = world(fixture(), { mainVersion });
    const { result } = fx.dry([], { deps: { toolkitGit: checkout(null) } });
    assert.deepEqual(result.versions.ran, { version: TOOLKIT_VERSION, commit: null, state: expected }, mainVersion);
    assert.match(result.versions.refresh, expected === 'behind' ? UPDATE : NONE);
  }
  // A folder inside another repository is not that repository's checkout.
  const inside = (cwd, args) => (args[1] === '--show-toplevel' ? { status: 0, stdout: `${os.tmpdir()}\n`, stderr: '' } : { status: 0, stdout: `${OLD}\n`, stderr: '' });
  assert.equal(world(fixture()).dry([], { deps: { toolkitGit: inside } }).result.versions.ran.commit, null);
});

test('what this repository\'s sweep runs, in each state it can be in', () => {
  const edited = sweepCopy({ edit: text => `${text}# by hand\n` });
  for (const [label, options, expected, action] of [
    ['follows main', {}, { state: 'current', text: 'follows main' }, NONE],
    ['an empty pin', { pin: '' }, { state: 'current', text: 'follows main' }, NONE],
    ['a pin not read', { pinStatus: 403 }, { state: 'current', text: 'follows main unless a TOOLKIT_REF variable pins it (not read: HTTP 403)' }, /^none \(not compared: the sweep's pin\)$/],
    ['pinned at main itself', { pin: MAIN }, { state: 'pinned', text: 'pinned at 1111111 by the TOOLKIT_REF variable' }, NONE],
    ['pinned elsewhere', { pin: OLD }, { state: 'pinned', text: 'pinned at 3333333 by the TOOLKIT_REF variable' }, PIN],
    ['a pin that is no plain ref', { pin: 'x; say anything\nelse' }, { state: 'pinned', text: 'pinned by the TOOLKIT_REF variable at a value that is not a plain ref' }, /^ask the owner whether the TOOLKIT_REF variable still pins acme\/app at a value that is not a plain ref$/],
    ['an older pinned copy', { sweep: pinnedCopy() }, { state: 'outdated', text: 'an outdated copy (Toolkit 3333333)' }, SWEEP],
    ['an edited copy', { sweep: edited }, { state: 'edited', text: 'a copy edited by hand' }, /^refresh the repository rules \(say `refresh governance`\)$/],
    ['another workflow', { sweep: 'name: sweep\n' }, { state: 'unmanaged', text: 'not a Toolkit copy' }, /^refresh the repository rules \(say `refresh governance`\)$/],
    ['none', { sweep: null }, { state: 'missing', text: 'none in this repository' }, /^refresh the repository rules \(say `refresh governance`\)$/],
    ['not read', { sweepStatus: 502 }, { state: 'unread', text: 'not read (HTTP 502)' }, /^none \(not compared: the sweep\)$/],
  ]) {
    const { result, error } = world(fixture(), options).dry([], { deps: { toolkitGit: checkout(MAIN) } });
    assert.equal(error, null, `${label}: ${error?.message}`);
    assert.deepEqual(result.versions.sweep, expected, label);
    assert.match(result.versions.refresh, action, `${label}: ${result.versions.refresh}`);
    assert.equal(result.versions.line.includes('\n'), false, label);
  }
  // Toolkit's own repository runs its own commit, whatever copy it holds.
  const { versionsOf } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
  const github = new FakeGitHub();
  const own = versionsOf({ get: call => github.request('GET', call), main: MAIN, repository: 'Weijunswj/AI-Agent-Toolkit', branch: 'main', git: checkout(MAIN) });
  assert.deepEqual(own.sweep, { state: 'own', text: 'runs this repository\'s own commit' });
  assert.equal(github.calls.some(call => /workflows|variables/.test(call.path)), false);
});

test('a copy that cannot judge the sweep workflow says so and never stops the takeover', () => {
  const real = fs.readFileSync;
  for (const [label, read] of [['the workflow file is not in this copy', () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }], ['it no longer renders', () => 'name: other\n']]) {
    const fx = world(fixture());
    let run;
    fs.readFileSync = (file, ...rest) => (typeof file === 'string' && file.endsWith('toolkit-programme-sweep.yml') ? read() : real(file, ...rest));
    try { run = fx.takeover([], { deps: { toolkitGit: checkout(MAIN) } }); } finally { fs.readFileSync = real; }
    assert.equal(run.error, null, `${label}: ${run.error?.message}`);
    assert.deepEqual(run.result.versions.sweep, { state: 'unread', text: 'not compared (this copy cannot judge it)' }, label);
    assert.equal(run.result.versions.refresh, 'none (not compared: the sweep)', label);
    assert.equal(fx.fence().epoch, 2, label);
  }
});

test('a version that could not be read is said, and never counts as current', () => {
  const fx = world(fixture());
  fx.github.intercept(call => (call.path.includes(`contents/${VERSION_REL_PATH}`) ? { status: 403, json: {} } : undefined));
  const { result } = fx.dry(argsFor(copy({ version: '0.0.1' })), { deps: { toolkitGit: checkout(null) } });
  assert.deepEqual([result.versions.main, result.versions.ran.state, result.versions.chat.state], [{ version: null, commit: MAIN }, 'not compared', 'not compared']);
  assert.match(result.versions.line, /Toolkit main not read \(1111111\)/);
  assert.equal(result.versions.refresh, 'none (not compared: the copy that ran, this chat\'s copy)');
  // Toolkit main itself unread: nothing is compared, and the takeover holds as before.
  const dark = world(fixture());
  dark.github.intercept(call => (call.path.endsWith('/commits/main') && call.path.includes('ai-agent-toolkit') ? { status: 502, json: {} } : undefined));
  const blind = dark.dry([], { deps: { toolkitGit: checkout(MAIN) } });
  assert.ok(blind.result.holds.some(hold => hold.code === 'TOOLKIT_UNREADABLE'));
  assert.deepEqual([blind.result.versions.main, blind.result.versions.ran.state], [{ version: null, commit: null }, 'not compared']);
  // git that cannot run is no checkout.
  const broken = world(fixture()).dry([], { deps: { toolkitGit: () => ({ status: null, stdout: '', stderr: '', error: 'spawn git ENOENT' }) } });
  assert.deepEqual([broken.result.versions.ran.commit, broken.result.versions.ran.state], [null, 'current']);
});

test('--session-copy: not given is said so, and a folder that is no Toolkit copy is refused before anything is read', () => {
  const given = world(fixture()).dry([], { deps: { toolkitGit: checkout(MAIN) } });
  assert.equal(given.result.versions.chat, null);
  assert.match(given.result.versions.line, /^versions: this chat not given, /);
  const refusals = [
    ['a folder that is not there', path.join(os.tmpdir(), 'no-such-toolkit-copy')], ['no version file', copy({ version: null })], ['no manifest', copy({ name: null })],
    ['another plugin', copy({ name: 'some-plugin' })], ['not JSON', copy({ versionText: '{' })], ['no version', copy({ version: 'latest' })], ['a file', __filename],
  ];
  for (const [label, folder] of refusals) for (const apply of [false, true]) {
    const fx = world(fixture());
    const run = fx.takeover(argsFor(folder), { apply, deps: { toolkitGit: checkout(MAIN) } });
    assert.equal(run.error?.code, 'USAGE', label);
    assert.match(run.error.message, /^--session-copy takes the folder of the Toolkit copy this chat loaded/, label);
    assert.equal(run.error.message.includes(TOOLKIT_VERSION), false, `${label}: never the running copy's version`);
    assert.deepEqual(run.calls, [], `${label}: nothing is read`);
    wroteNothing(fx, run, label);
  }
  // A Codex copy has its own manifest.
  assert.equal(world(fixture()).dry(argsFor(copy({ manifest: '.codex-plugin', version: '0.0.1' })), { deps: { toolkitGit: checkout(MAIN) } }).result.versions.chat.version, '0.0.1');
  // The folder itself is never in the record, the report or the done line.
  const folder = copy();
  const fx = world(fixture());
  const done = fx.takeover(argsFor(folder), { deps: { toolkitGit: checkout(MAIN) } });
  assert.equal(JSON.stringify(done.result).includes(path.basename(folder)), false);
  assert.equal(fx.records()[0].body.includes(path.basename(folder)), false);
});

test('governance off or unreadable: the dry run still shows the copies, and no sweep', () => {
  const { openTakeover, takeover, formatTakeover } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
  const args = { command: 'takeover', session: NEW, surface: 'test harness', next: 'read the map', 'session-copy': copy({ version: '0.0.1' }) };
  for (const [code, governance] of [['GITHUB_GOVERNANCE_OFF', 'DISABLED'], ['GOVERNANCE_STATE_UNAVAILABLE', undefined]]) {
    const github = new FakeGitHub();
    github.toolkitMain.version = TOOLKIT_VERSION;
    const result = takeover(args, openTakeover(args, { transport: github }, () => { throw new state.ProgrammeError(code, 'off', governance ? { governance } : {}); }), { git: checkout(MAIN) });
    assert.equal(result.versions.line, `versions: this chat 0.0.1, ran ${TOOLKIT_VERSION} (1111111), Toolkit main ${TOOLKIT_VERSION} (1111111), sweep not read here; refresh: say \`refresh toolkit\`, then go on in a fresh chat`);
    assert.match(formatTakeover(result), /\nVersions: this chat 0\.0\.1, /);
    assert.ok(github.calls.every(call => call.method === 'GET'));
  }
});

test('the versions cost a fixed number of requests and one read of Toolkit main', () => {
  const fx = world(fixture());
  const { calls } = fx.dry(argsFor(copy()), { deps: { toolkitGit: checkout(MAIN) } });
  const of = part => calls.filter(call => call.path.includes(part)).length;
  assert.deepEqual([of('ai-agent-toolkit/commits/main'), of(VERSION_REL_PATH), of(SWEEP_FILE), of('variables/TOOLKIT_REF')], [1, 1, 1, 1]);
});

// The controller settings (INT-TK421-1515): they live only on the computer, in Toolkit's user-state
// folder. A takeover by any controller type, Claude Code here, reads this computer's file and shows it in
// its dry run and done line, never a device or folder. With none here, the dry run says what the takeover
// makes and writes nothing; the takeover makes it from the copy an older Toolkit kept in the evidence
// store (values and history kept), and removes that copy only once the file here reads back, else from
// Toolkit's default. A damaged or other repository's file is never replaced.
const settingsModule = require('../scripts/toolkit-controller-settings.cjs');
const SETTINGS_FILE = `state/${REPO}/controller-settings.json`;
const SETTINGS_PATH = `repos/acme/state-store/contents/${SETTINGS_FILE}?ref=main`;
const SETTINGS_ID = 'repo-id-acme-app';
// A settings file as set writes it today (flags beyond the repository and lanes added by the caller).
function settingsText(repository = REPO, flags = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-settings-'));
  temps.push(dir);
  const file = path.join(dir, 'controller-settings.json');
  const quiet = { write: () => true };
  const code = settingsModule.main(['set', '--file', file, '--repository', repository, '--live-lanes', '2', '--device', 'desk-1', '--folder', 'C:\\work\\app', ...flags, '--owner-said', 'fixture'],
    { stdout: quiet, stderr: quiet, environment: {}, now: () => new Date('2026-11-26T00:00:00.000Z') });
  assert.equal(code, 0);
  return fs.readFileSync(file, 'utf8');
}
// The copy an older Toolkit kept in the evidence store: one stack profile for every app (owner-gpt here,
// which a Claude Code takeover never uses) and a placement choice, both retired.
const OLD_AT = '2026-11-20T08:00:00.000Z';
const OLD_STORE_TEXT = `${JSON.stringify({ schema: 'toolkit.controller-settings.v1', repository: REPO, stack_profile: 'owner-gpt', live_lanes: 2,
  placement: { default: 'remote_control', gates: { G2: 'cloud' }, device: 'desk-1', folder: 'C:\\work\\app' },
  said: { live_lanes: { at: OLD_AT, owner_said: 'two lanes' }, stack_profile: { at: OLD_AT, owner_said: 'use gpt' }, placement: { at: OLD_AT, owner_said: 'G2 in the cloud' } },
  changes: [{ at: OLD_AT, keys: ['repository', 'stack_profile', 'live_lanes', 'placement'], owner_said: 'set up' }] }, null, 2)}\n`;
// A fake home for this computer's settings: never the real one. `app` is the app the takeover runs in,
// named here so the test never depends on the markers of the session running it.
function settingsHome(app = 'claude-code') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-home-'));
  temps.push(dir);
  const home = { repositoryId: SETTINGS_ID, registryOptions: { testOnly: true, stateDirectory: dir }, app };
  return { home, file: settingsModule.localFile(SETTINGS_ID, home.registryOptions) };
}
const ASK_UNNAMED = 'ask the owner once which stack profile the controller uses in an app Toolkit cannot name by its markers, then save their answer with toolkit-controller-settings.cjs set --here --stack-profile <id> --app <this app\'s name> --owner-said "<their words>"';

test('a takeover shows this computer\'s controller settings, makes them when there are none, and never replaces a file it cannot use', () => {
  const surface = ['--surface', 'Claude Code desktop (host evidence read)', '--next', 'read the repository map'];
  // The stack profile follows the app (INT-TK421-1513): Claude Code's is owner-claude, a profile saved for
  // the app wins, and an app with no single answer is asked once, the step said with the values.
  const cases = [
    { label: 'here', local: settingsText(), store: null, dry: '2 live lanes (the owner), stack profile owner-claude (from Claude Code) (this computer)' },
    { label: 'saved for the app', app: 'codex', local: settingsText(REPO, ['--stack-profile', 'owner-claude', '--app', 'codex']), store: null,
      dry: '2 live lanes (the owner), stack profile owner-claude (saved for Codex) (this computer)' },
    { label: 'no app', app: 'unknown', local: settingsText(), store: null, dry: `2 live lanes (the owner), no stack profile yet for an app Toolkit cannot name by its markers (this computer); ${ASK_UNNAMED}` },
    { label: 'moved', local: null, store: OLD_STORE_TEXT, dry: 'none on this computer yet; the takeover moves the evidence store\'s copy here (2 live lanes (the owner), stack profile owner-claude (from Claude Code))',
      done: '3 live lanes (the owner), stack profile owner-claude (from Claude Code) (this computer, moved from the evidence store, whose copy was removed)' },
    { label: 'default', local: null, store: null, dry: 'none on this computer yet; the takeover makes them from Toolkit\'s default (9 live lanes (Toolkit\'s default), stack profile owner-claude (from Claude Code))',
      done: '3 live lanes (the owner), stack profile owner-claude (from Claude Code) (this computer, made from Toolkit\'s default)' },
    { label: 'default, no app', app: 'unknown', local: null, store: null,
      dry: 'none on this computer yet; the takeover makes them from Toolkit\'s default (9 live lanes (Toolkit\'s default), no stack profile yet for an app Toolkit cannot name by its markers)',
      done: `3 live lanes (the owner), no stack profile yet for an app Toolkit cannot name by its markers (this computer, made from Toolkit's default); ${ASK_UNNAMED}` },
    // #1808 row 185: a number saved outside 1 to 9 reads as 1 or 9 and the takeover rewrites it.
    { label: 'outside 1 to 9', local: settingsText().replace('"live_lanes": 2', '"live_lanes": 12'), store: null,
      dry: '9 live lanes (the owner; saved as 12, outside 1 to 9, so the next controller takeover rewrites it to 9), stack profile owner-claude (from Claude Code) (this computer)',
      done: '9 live lanes (the owner), stack profile owner-claude (from Claude Code) (this computer); live lanes was saved as 12, outside 1 to 9, so it was rewritten to 9' },
    { label: 'another repository', local: settingsText('acme/other'), store: null, dry: 'saved for acme/other, not this repository, so not used', done: 'saved for acme/other, not this repository, so not used' },
    { label: 'edited by hand', local: settingsText().replace('"live_lanes": 2', '"live_lanes": 2 '), store: OLD_STORE_TEXT,
      dry: 'not readable: The controller settings file has another form than the one set writes (a repeated key, or a hand edit); it is never replaced: fix or remove it on the owner\'s word' },
  ];
  for (const { label, app, local, store, dry: said, done: after = said } of cases) {
    const { home, file } = settingsHome(app);
    if (local !== null) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, local); }
    const fx = world(fixture());
    if (store !== null) fx.github.files.set(SETTINGS_FILE, { text: store, sha: 'e'.repeat(40) });
    const before = local;
    // Where this computer has no file the owner never told it a number, so the line carries their answer.
    const lanes = local === null ? ['--live-lanes', '3', '--lanes-said', 'three lanes here'] : [];
    const dry = fx.run(['takeover', '--session', NEW, ...surface, ...lanes, '--json'], { settingsHome: home });
    assert.equal(dry.error, null, `${label}: ${dry.error?.message}`);
    assert.deepEqual(Object.keys(dry.result.settings), ['state', 'text'], `${label}: no store copy in the report`);
    assert.equal(dry.result.settings.text, said, label);
    assert.deepEqual([dry.result.ready, dry.result.holds], [true, []], `${label}: a settings fact is never a hold`);
    assert.equal(dry.calls.filter(call => call.path === SETTINGS_PATH).length, local === null ? 1 : 0, `${label}: the store is read only while this computer has none`);
    assert.equal(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, before, `${label}: a dry run writes nothing here`);
    const plain = fx.run(['takeover', '--session', NEW, ...surface, ...lanes], { settingsHome: home });
    assert.ok(plain.result.includes(`\nController settings: ${said}\n`), plain.result);
    const done = fx.run(['takeover', '--session', NEW, ...surface, ...lanes, '--apply', '--controller', '--json'], { settingsHome: home });
    assert.equal(done.error, null, `${label}: ${done.error?.message}`);
    assert.equal(done.result.settings.text, after, label);
    // The done line may be posted: it gives the values only where there are none, because the read failed.
    const posted = ['unread', 'unreadable'].includes(done.result.settings.state) ? after : 'kept on this computer only';
    assert.ok(done.result.done_line.includes(`; controller settings: ${posted}; `), `${label}: ${done.result.done_line}`);
    assert.doesNotMatch(done.result.done_line, /desk-1|work\\app/, `${label}: no device or folder`);
    const kept = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (label === 'moved') {
      const value = JSON.parse(kept);
      // Its history is kept, and the owner's number for this computer is saved over the moved one.
      assert.deepEqual([value.live_lanes, value.said.live_lanes.owner_said, value.changes[0].owner_said], [3, 'three lanes here', 'set up'], 'the store\'s history is kept');
      assert.equal(fx.github.files.has(SETTINGS_FILE), false, 'the store copy is removed once this computer holds it');
    } else if (label === 'outside 1 to 9') {
      assert.equal(JSON.parse(kept).live_lanes, 9, 'rewritten to the number it reads as');
      assert.equal(JSON.parse(kept).changes.at(-1).owner_said, "Toolkit's rule (the owner's): live lanes outside 1 to 9 are rewritten to 1 or 9");
    } else if (label.startsWith('default')) {
      assert.deepEqual([JSON.parse(kept).live_lanes, JSON.parse(kept).repository], [3, REPO]);
    } else {
      assert.equal(kept, before, `${label}: an existing file is never replaced`);
      if (store !== null) assert.equal(fx.github.files.has(SETTINGS_FILE), true, `${label}: the store copy stays while this computer's file is not used`);
    }
  }
  // A run that names no folder (a test with its own GitHub) reads and writes no settings.
  const fx = world(fixture());
  const none = fx.run(['takeover', '--session', NEW, ...surface, '--json']);
  assert.equal(none.result.settings.text, 'not read (this run names no folder for them), so starts here use Toolkit\'s default lane number, not one of the owner\'s');
});

// #2366 row 152: an answer for the store's copy that did not come back whole read as "no copy", and the default made from it was
// kept from then on. What the real transport hands on of an answer cut off on its way holds a status and no JSON.
const cutOff = json => { const text = JSON.stringify(json); return state.GitHubTransport.parse(`HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n${text.slice(0, Math.floor(text.length / 2))}`); };
const cutText = json => ({ status: 200, json: { ...json, size: Buffer.from(json.content, 'base64').length, content: json.content.slice(0, 40) } });
const wholeText = json => ({ status: 200, json: { ...json, size: Buffer.from(json.content, 'base64').length } });
const refused = status => () => ({ status, json: { message: 'no' } });
const lost = () => { throw new state.ProgrammeError('GH_FAILED', 'gh gave no answer in time.'); };
// GitHub's answers for the store's copy, one per read, the last one again and again. Returns how often it was read.
function copyAnswers(github, shapes) {
  const reads = { count: 0 };
  github.intercept(call => {
    if (call.method !== 'GET' || call.path !== SETTINGS_PATH) return undefined;
    const answer = github.route(call.method, call.path, call.body);
    reads.count += 1;
    return shapes[Math.min(reads.count, shapes.length) - 1](answer.json);
  });
  return reads;
}
const SURFACE = ['--surface', 'Claude Code desktop (host evidence read)', '--next', 'read the repository map'], THREE = ['--live-lanes', '3', '--lanes-said', 'three lanes here'];
const withCopy = shapes => {
  const { home, file } = settingsHome(), fx = world(fixture());
  fx.github.files.set(SETTINGS_FILE, { text: OLD_STORE_TEXT, sha: 'e'.repeat(40) });
  const reads = copyAnswers(fx.github, shapes), run = (...flags) => fx.run(['takeover', '--session', NEW, ...SURFACE, ...flags, '--json'], { settingsHome: home });
  return { fx, file, home, reads, run, kept: () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null) };
};
for (const [what, shapes] of Object.entries({ 'cut off on its way twice': [cutOff, cutOff], 'with its text cut off twice': [cutText, cutText], 'refused with 403': [refused(403)], 'refused with 502': [refused(502)], 'that never came': [lost] })) {
  test(`#2366 row 152: an answer for the stored settings ${what} makes no file, is said, and the next takeover moves the copy`, () => {
    for (const lanes of [[], THREE]) {
      const at = withCopy([...shapes, ...shapes, wholeText]);
      const dry = at.run(...lanes);
      assert.equal(dry.error, null, dry.error?.message);
      assert.deepEqual([dry.result.ready, dry.result.holds.map(({ code }) => code)], [false, ['SETTINGS_UNREAD']]);
      assert.match(dry.result.holds[0].detail, /^Controller settings: there are none on this computer yet, and .* could not be read, so none are made here\. .* again\. Nothing was claimed\.$/);
      const apply = at.run(...lanes, '--apply', '--controller');
      assert.equal(apply.error?.code, 'SETTINGS_UNREAD', apply.error?.message);
      assert.deepEqual([at.kept(), at.fx.github.files.has(SETTINGS_FILE), at.reads.count], [null, true, shapes.length * 2], 'nothing made, the copy left as it is');
      const next = at.run(...THREE, '--apply', '--controller');
      assert.equal(next.error, null, next.error?.message);
      assert.deepEqual(at.kept().changes.map(change => change.owner_said), ['set up', 'three lanes here'], 'the copy was moved, with what the owner had said');
      assert.equal(at.fx.github.files.has(SETTINGS_FILE), false);
    }
  });
  test(`#2366 row 152: the owner's change in the governance table after an answer ${what} writes nothing and says why`, () => {
    const { LiveLanes } = require('../scripts/toolkit-governance-lanes.cjs'), { ownerSettings } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
    const at = withCopy([...shapes, wholeText]), rows = new LiveLanes({ registryOptions: at.home.registryOptions, environment: {}, settingsMaker: () => ownerSettings({ transport: at.fx.github, binding: at.fx.binding, settingsHome: at.home }) });
    const set = () => rows.set({ repository_id: SETTINGS_ID, repository: REPO, root: '.' }, { liveLanes: 4, said: 'four here' }), first = set();
    assert.deepEqual([first.ok, first.unsure, at.kept()], [false, false, null]);
    assert.match(first.line, /^Live lanes: not changed, because there are none on this computer yet, and .* could not be read, so none are made here\. .* again\. Nothing was written\.$/);
    assert.equal(set().ok, true);
    assert.deepEqual([at.kept().live_lanes, at.kept().changes.map(change => change.owner_said)], [4, ['set up', 'four here']]);
  });
}
test('a stored copy whose first answer was cut off is read once more and moved; a computer that has its file never asks', () => {
  const at = withCopy([cutOff, wholeText, cutText, wholeText]), dry = at.run(...THREE);
  assert.deepEqual([dry.error, dry.result.ready, at.reads.count], [null, true, 2]);
  assert.match(dry.result.settings.text, /the takeover moves the evidence store's copy here \(2 live lanes/);
  const own = withCopy([cutOff]), text = settingsText();
  fs.mkdirSync(path.dirname(own.file), { recursive: true }); fs.writeFileSync(own.file, text);
  const done = own.run('--apply', '--controller');
  assert.deepEqual([done.error, own.reads.count, fs.readFileSync(own.file, 'utf8')], [null, 0, text]);
});
// The takeover's other reads that took an answer that came back incomplete for "there is none".
test('#2366 row 152: an incomplete answer is never "follows main", "no run yet" or "not on this issue"', () => {
  const cut = part => { const fx = fixture(); fx.github.intercept(call => (call.method === 'GET' && call.path.includes(part) ? cutOff({ value: 'v1.2.3', words: 'x'.repeat(200) }) : undefined)); return world(fx); };
  const pin = cut('variables/TOOLKIT_REF').dry();
  assert.equal(pin.result.versions.sweep.text, 'follows main unless a TOOLKIT_REF variable pins it (not read: an incomplete answer)');
  assert.deepEqual(cut('toolkit-programme-sweep.yml/runs').dry().result.sweep, { status: 'not read (an incomplete answer)' });
  const record = cut('/issues/comments/').takeover();
  assert.equal(record.error?.code, 'TAKEOVER_UNVERIFIED');
  assert.match(record.error.message, /it could not be read \(an incomplete answer\)/);
  assert.doesNotMatch(record.error.message, /it is not on #/);
});

// ---- Break list ----

// Each place where a takeover takes an answer for "none", or keeps what stands: answers that meet it as coded and are none.
const empty = () => ({ status: 200, json: {} }), nothing = () => ({ status: 200, json: null }), folder = () => ({ status: 200, json: [{ name: 'controller-settings.json' }] });
for (const [what, shapes] of Object.entries({ 'an answer with nothing in it': [nothing, nothing], 'one cut off, the next one refused': [cutOff, refused(502)], 'a folder in its place': [folder, folder], 'an answer without a size, twice': [empty, empty], 'a limit of calls reached': [refused(429)] }))
  test(`break list | the stored settings, ${what}: nothing is made at this takeover, nor at a second one behind it`, () => {
    const at = withCopy(shapes);
    for (const lanes of [[], THREE, THREE]) {
      assert.equal(at.run(...lanes, '--apply', '--controller').error?.code, 'SETTINGS_UNREAD');
      assert.deepEqual([at.kept(), at.fx.github.files.has(SETTINGS_FILE), at.fx.records().length], [null, true, 0]);
    }
  });
test('break list | only "not there" is no copy: at the first read, and where the first answer was cut off', () => {
  for (const shapes of [[refused(404)], [cutOff, refused(404)]]) {
    const at = withCopy(shapes), done = at.run(...THREE, '--apply', '--controller');
    assert.deepEqual([done.error, at.kept()?.live_lanes], [null, 3], done.error?.message);
  }
});
const answering = (part, json) => { const fx = fixture(); fx.github.intercept(call => (call.method === 'GET' && call.path.includes(part) ? json : undefined)); return world(fx); };
for (const [what, json] of Object.entries({ 'nothing': null, 'no fields': {}, 'GitHub\'s own words for a fault': { message: 'Server Error' }, 'another shape': { value: 7, workflow_runs: 'none', body: 'x' } })) test(`break list | an answer that holds ${what} is "not read" for the sweep's pin and its last run, and leaves the takeover's record as it is`, () => {
  const answer = { status: 200, json };
  assert.match(answering('variables/TOOLKIT_REF', answer).dry().result.versions.sweep.text, /not read: an incomplete answer/);
  assert.equal(answering('toolkit-programme-sweep.yml/runs', answer).dry().result.sweep.status, 'not read (an incomplete answer)');
  const fx = answering('/issues/comments/', answer), { error } = fx.takeover();
  assert.equal(error?.code, 'TAKEOVER_UNVERIFIED');
  assert.doesNotMatch(error.message, /it is not on #|NOT USED/);
  assert.deepEqual(fx.records().map(({ body }) => /NOT USED/.test(body)), [false]);
});

// G2 M1 on PR 1734: `show --here` before the first takeover made a default file, so the takeover found a
// file and never moved the store copy (this repository's 2 lanes, owner-claude and the owner's words were
// lost). Only the takeover makes a missing file: `show` and `render --here` read, `set --here` refuses.
test('a settings read or change before the first takeover writes nothing, and the takeover still moves the store copy', t => {
  const support = require('./toolkit-governed-fixture-support.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-here-'));
  temps.push(dir);
  const home = path.join(dir, 'home');
  const repo = support.makeGoverned(path.join(dir, 'work'), 'here', { home, enable: false });
  // The same repository the takeover fixture binds, so the store copy and this computer's file match it.
  fs.writeFileSync(path.join(repo, '.git', 'config'), `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://github.com/${REPO}.git\n`);
  const bindingFile = path.join(repo, '.github', 'toolkit-programme.json');
  fs.writeFileSync(bindingFile, fs.readFileSync(bindingFile, 'utf8').replace('toolkit-test-fixture/here', REPO));
  support.recordEnabled(repo, { home });
  const registryOptions = { testOnly: true, userHome: home };
  const id = require('../scripts/toolkit-governance-state.cjs').governanceState(repo, registryOptions).repository_id;
  const file = settingsModule.localFile(id, registryOptions);
  const cli = argv => {
    let out = '', err = '';
    const code = settingsModule.main(argv, { stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, environment: {}, cwd: repo, registryOptions });
    return { code, out, err };
  };
  const shown = cli(['show', '--here']);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /^No controller settings file on this computer yet: the next controller takeover makes them, moving the evidence store's copy where there is one, else from Toolkit's default\.$/m);
  const json = JSON.parse(cli(['show', '--here', '--json']).out);
  assert.deepEqual([json.settings, json.stated.live_lanes, json.stated.source], [null, 9, null], 'nothing saved: Toolkit\'s default lanes, and no app named here');
  const rendered = cli(['render', '--here']);
  assert.equal(rendered.code, 1);
  assert.match(rendered.err, /the next controller takeover makes them/);
  const changed = cli(['set', '--here', '--live-lanes', '3', '--owner-said', 'three lanes']);
  assert.equal(changed.code, 1);
  assert.match(changed.err, /^There are no controller settings on this computer yet, so nothing was changed: run the controller takeover first/);
  assert.equal(fs.existsSync(file), false, 'show, render and set --here write nothing');
  // The takeover after them still moves the store copy, values and history kept.
  const fx = world(fixture());
  fx.github.files.set(SETTINGS_FILE, { text: OLD_STORE_TEXT, sha: 'e'.repeat(40) });
  const surface = ['--surface', 'Claude Code desktop (host evidence read)', '--next', 'read the repository map'];
  const done = fx.run(['takeover', '--session', NEW, ...surface, '--live-lanes', '4', '--lanes-said', 'four here', '--apply', '--controller', '--json'], { settingsHome: { repositoryId: id, registryOptions, app: 'claude-code' } });
  assert.equal(done.error, null, done.error?.message);
  assert.equal(done.result.settings.text, '4 live lanes (the owner), stack profile owner-claude (from Claude Code) (this computer, moved from the evidence store, whose copy was removed)');
  assert.ok(done.result.done_line.includes('; controller settings: kept on this computer only; '), done.result.done_line);
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([value.live_lanes, value.changes.map(change => change.owner_said)], [4, ['set up', 'four here']]);
  assert.equal(fx.github.files.has(SETTINGS_FILE), false);
});

// G2 M1 on PR 1734, related: a file that appears between the dry run and the apply is used as it is and
// said so; the store copy stays, never reported as made from Toolkit's default.
test('a settings file that appears after the dry run is kept, and the store copy is left in place', () => {
  const { home, file } = settingsHome();
  const fx = world(fixture());
  fx.github.files.set(SETTINGS_FILE, { text: OLD_STORE_TEXT, sha: 'e'.repeat(40) });
  const fact = { state: 'none', text: 'none', store: { text: OLD_STORE_TEXT, sha: 'e'.repeat(40) } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const local = settingsText().replace('"live_lanes": 2', '"live_lanes": 3');
  fs.writeFileSync(file, local);
  const settled = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs').settleSettings(fact, { local: home, binding: fx.binding, transport: fx.github });
  assert.deepEqual(settled, { lanes: 3, state: 'set', text: `3 live lanes (the owner), stack profile owner-claude (from Claude Code) (this computer, already there; the evidence store's copy at ${SETTINGS_FILE} was left in place)`, store: null });
  assert.equal(fs.readFileSync(file, 'utf8'), local);
  assert.equal(fx.github.files.has(SETTINGS_FILE), true);
});

test('a session that cannot use the store claims nothing and says to run the takeover where it can', () => {
  const fx = fixture();
  fx.github.repos.delete('acme/state-store');
  const dry = fx.dry();
  assert.equal(dry.error, null, dry.error?.message);
  const hold = dry.result.holds.find(entry => entry.code === 'STORE_UNREACHABLE');
  assert.match(hold.detail, / This session cannot use the evidence store, so it reads no programme state and claims nothing: run controller takeover in a session that can, such as one on the owner's computer, and continue there\.$/);
  assert.equal(dry.result.settings, null);
  wroteNothing(fx, dry, 'dry run');
  const apply = fx.takeover();
  assert.equal(apply.error?.code, 'STORE_UNREACHABLE');
  assert.match(apply.error.message, /run controller takeover in a session that can/);
  wroteNothing(fx, apply, 'apply');
});
