'use strict';

// The governance App and evidence store nags (repo/scripts/toolkit-governance-parts.cjs, INT-TK421-1360):
// what a store read means, which saved results give a session-start line, that unknown is never
// missing, and that GitHub is read at most once a day (once an hour while unread) in the background.
// Every test uses its own temp state folder and a fake GitHub reader; nothing reaches the network.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const parts = require('../scripts/toolkit-governance-parts.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');

const NOW = Date.parse('2026-11-26T10:00:00Z');
const HOUR = 3600000;
const STORE = 'acme/TRANSPORT-app';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'governance-parts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const registryOptions = { testOnly: true, stateDirectory: path.join(dir, 'state') };
  const started = [];
  const state = { state: 'ENABLED', rule: 'M1', materials_complete: true, programme_records_bind: true, root: dir, repository_id: 'repo-id-1', repository: 'acme/app' };
  const deps = (hoursLater = 0, extra = {}) => ({ now: () => new Date(NOW + hoursLater * HOUR).toISOString(), store: STORE, startCheck: root => started.push(root), ...extra });
  const save = (result, hoursAgo = 0) => parts.record(registryOptions, state.repository_id, { storeRepository: STORE, ...result }, { now: new Date(NOW - hoursAgo * HOUR) });
  return { dir, registryOptions, started, state, deps, save, lines: (hoursLater, extra) => parts.sessionLines(state, registryOptions, deps(hoursLater, extra)) };
}

const APP_MISSING = { variable: 'missing', secret: 'missing' };
const APP_SET = { variable: 'found', secret: 'found' };
const USABLE = { state: 'usable' };

test('P-1 a store read is usable only when it exists, is private and this sign-in can write it; anything unread is unverified', () => {
  const answer = value => () => ({ ok: true, value });
  assert.deepEqual(parts.storeState(STORE, { reader: answer({ private: true, permissions: { push: true } }) }), { state: 'usable' });
  assert.deepEqual(parts.storeState(STORE, { reader: answer({ private: false, permissions: { push: true } }) }), { state: 'not-private' });
  assert.deepEqual(parts.storeState(STORE, { reader: answer({ private: true, permissions: { push: false } }) }), { state: 'read-only' });
  assert.deepEqual(parts.storeState(STORE, { reader: () => ({ ok: false, reason: 'repository-not-visible' }) }), { state: 'missing' });
  assert.deepEqual(parts.storeState(STORE, { reader: () => ({ ok: false, reason: 'gh-unavailable' }) }), { state: 'unverified', reason: 'gh-unavailable' });
  assert.equal(parts.storeState(STORE, { reader: () => { throw new Error('boom'); } }).state, 'unverified');
  assert.equal(parts.storeState(STORE, { reader: answer({ private: true }) }).state, 'unverified', 'no permissions in the answer');
  assert.equal(parts.storeState(STORE, { reader: answer({ permissions: { push: true } }) }).state, 'unverified', 'no visibility in the answer');
  const asked = [];
  assert.equal(parts.storeState('not a repo', { reader: args => { asked.push(args); return { ok: true, value: {} }; } }).state, 'unverified');
  assert.deepEqual(asked, [], 'a name that is not owner/name is never sent to GitHub');
});

test('P-2 a missing or partly set up App gives one line; set up or unknown gives none', t => {
  const fx = fixture(t);
  fx.save({ app: APP_MISSING, store: USABLE });
  const missing = fx.lines();
  assert.equal(missing.length, 1);
  assert.match(missing[0], /^Toolkit governance: the Governance App is not set up on acme\/app \(GitHub lists neither its variable nor its secret\), so the governance jobs on GitHub \(such as the cloud sweep\) do nothing; everything else, this computer's own refresh included, still works\. In your first reply, tell the user once, in one line, that saying `refresh governance` gives the one line that sets it up; nothing waits on it\.$/);
  fx.save({ app: { variable: 'found', secret: 'missing' } });
  assert.match(fx.lines()[0], /only partly set up on acme\/app \(variable found, secret missing\).*saying `refresh governance` shows how to finish it/);
  for (const app of [APP_SET, { variable: 'unverified', secret: 'missing', reason: 'gh-unavailable' }, { variable: 'missing', secret: 'unverified' }]) {
    fx.save({ app });
    assert.deepEqual(fx.lines(), [], JSON.stringify(app));
  }
});

test('P-3 a store that cannot be used gives one line naming it and what is wrong; usable, unknown or another store gives none', t => {
  const fx = fixture(t);
  // The fix named here is the same one step the governance bank's store row gives.
  const another = 'or say change store and the controller sets up another with you';
  for (const [state, why, fix] of [['missing', 'cannot be found with this computer\'s GitHub sign-in', `sign in to GitHub on this computer with an account that can see it, ${another}`],
    ['not-private', 'is not private', `make it private again on GitHub, ${another}`],
    ['read-only', 'cannot be written with this computer\'s GitHub sign-in', `give this computer's GitHub account write access to it, ${another}`]]) {
    fx.save({ app: APP_SET, store: { state } });
    const lines = fx.lines();
    assert.equal(lines.length, 1, state);
    assert.equal(lines[0], `Toolkit governance: the evidence store ${STORE} named in the programme file ${why}, so programme records and evidence cannot be saved and every governance step that writes them stops until it is fixed. In your first reply, tell the user once, in one line, what is wrong and the fix: ${fix}.`);
    const bankRow = require('../scripts/toolkit-governance-bank.cjs').governanceBankSpecs({ state: { state: 'ENABLED', repository: 'acme/app', root: '/x' }, task: 'off', train: 'on',
      merged: { store: { repository: STORE }, parents: [], required_checks: [] }, permissions: { checked: true, host: 'claude', missing: 0, stale: 0 }, app: APP_SET,
      storeCheck: { state } }).find(spec => spec.id === 'evidence-store');
    assert.equal(bankRow.required.step, fix, `the bank's store row gives the same fix (${state})`);
  }
  fx.save({ app: APP_SET, store: { state: 'unverified', reason: 'gh-unavailable' } });
  assert.deepEqual(fx.lines(), []);
  fx.save({ app: APP_SET, store: { state: 'missing' } });
  assert.deepEqual(fx.lines(0, { store: 'acme/TRANSPORT-other' }), [], 'a result for a store the programme file no longer names');
  // Both parts at once: two lines, App first.
  fx.save({ app: APP_MISSING, store: { state: 'not-private' } });
  assert.deepEqual(fx.lines().map(line => /Governance App|evidence store/.exec(line)[0]), ['Governance App', 'evidence store']);
});

test('P-4 GitHub is checked in the background at most once a day, once an hour while unread, and one session starts it', t => {
  const fx = fixture(t);
  // Nothing saved yet: one start, claimed so a second session at the same moment starts none.
  assert.deepEqual(fx.lines(), []);
  assert.equal(fx.started.length, 1);
  fx.lines();
  assert.equal(fx.started.length, 1, 'claimed for an hour');
  // A full result: nothing more for a day.
  fx.save({ app: APP_SET, store: USABLE });
  fx.lines(2);
  fx.lines(23);
  assert.equal(fx.started.length, 1);
  fx.lines(24);
  assert.equal(fx.started.length, 2);
  // An unread part: checked again after an hour, not a day.
  const fy = fixture(t);
  fy.save({ app: { variable: 'unverified', secret: 'unverified', reason: 'offline' }, store: USABLE });
  fy.lines(0.5);
  assert.equal(fy.started.length, 0);
  fy.lines(1);
  assert.equal(fy.started.length, 1);
  // A result for an older store is checked again at once.
  const fz = fixture(t);
  fz.save({ app: APP_SET, store: USABLE });
  fz.lines(0, { store: 'acme/TRANSPORT-new' });
  assert.equal(fz.started.length, 1);
});

test('P-9 a missing App or an unusable store is checked again after an hour, so a fix made on GitHub ends its line; a session start that starts no check writes nothing', t => {
  for (const result of [{ app: APP_MISSING, store: USABLE }, { app: { variable: 'found', secret: 'missing' }, store: USABLE }, { app: APP_SET, store: { state: 'not-private' } }]) {
    const fx = fixture(t);
    fx.save(result);
    assert.equal(fx.lines(0.5).length, 1);
    assert.equal(fx.started.length, 0, 'not due within the hour');
    fx.lines(1);
    assert.equal(fx.started.length, 1, `checked again after an hour, not a day (${JSON.stringify(result)})`);
  }
  // Not due: the saved file is only read, so a check finishing at that moment is never overwritten.
  const fy = fixture(t);
  fy.save({ app: APP_SET, store: USABLE });
  const file = path.join(fy.registryOptions.stateDirectory, parts.BASENAME);
  const before = fs.readFileSync(file, 'utf8');
  fs.utimesSync(file, new Date(0), new Date(0));
  fy.lines(2);
  assert.equal(fs.statSync(file).mtimeMs, 0, 'a session start that is not due does not write');
  // Due but claimed by another session: nothing written either.
  fy.lines(25);
  assert.equal(fy.started.length, 1);
  const claimed = fs.readFileSync(file, 'utf8');
  assert.notEqual(claimed, before);
  fs.utimesSync(file, new Date(0), new Date(0));
  fy.lines(25.5);
  assert.equal(fy.started.length, 1);
  assert.equal(fs.statSync(file).mtimeMs, 0, 'a claim held by another session is not rewritten');
});

test('P-10 once the governance summary reads the App as set up and the store as usable, the next session start says nothing about them', async t => {
  const support = require('./toolkit-governed-fixture-support.cjs');
  const { ToolkitGovernanceCli } = require('../scripts/toolkit-governance.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'governance-parts-bank-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const repo = support.makeGoverned(path.join(dir, 'work'), 'parts', { home });
  const registryOptions = { testOnly: true, userHome: home };
  const state = require('../scripts/toolkit-governance-state.cjs').governanceState(repo, registryOptions);
  assert.equal(state.programme_records_bind, true);
  // The daily check, an hour ago: App missing, store not private.
  parts.record(registryOptions, state.repository_id, { app: APP_MISSING, store: { state: 'not-private' }, storeRepository: 'toolkit-test-fixture/store' }, { now: new Date(Date.now() - HOUR) });
  const lines = () => parts.sessionLines(state, registryOptions, { startCheck: () => {} });
  assert.equal(lines().length, 2, 'precondition: both lines from the saved result');
  // The owner fixes both and opens the bank: its own reads find them set up.
  const app = require('./support/governance-setup-fixture.cjs').appOnGitHub({ slug: 'toolkit-test-fixture/parts' });
  const reader = args => args[0] === 'repos/toolkit-test-fixture/store' ? { ok: true, value: { private: true, permissions: { push: true } } } : app(args);
  let out = '';
  const cli = new ToolkitGovernanceCli({ stdout: { write: s => { out += s; return true; } }, stderr: { write: () => true }, cwd: repo, interactive: false,
    registryOptions, ask: async () => '', refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null, appReader: reader,
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0, update: 'x', remove: 'y' }),
    environment: { TOOLKIT_HOST_SESSION: 'parts-session' } });
  await cli.main(['setup']);
  assert.match(out, /^\| 1\.4 \| GitHub App \| For repo automation \| ON \|/m);
  assert.match(out, /^\| 1\.2 \| Transport Store \| To store evidence and data \| ON - toolkit-test-fixture\/store \|/m, 'the summary shows its own store read, not the saved one');
  assert.deepEqual(lines(), [], 'the session start agrees with the bank the owner just read');
  // A bank read GitHub could not answer keeps the saved result: unknown is never "fixed".
  parts.record(registryOptions, state.repository_id, { app: APP_MISSING, store: { state: 'not-private' }, storeRepository: 'toolkit-test-fixture/store' });
  const offline = new ToolkitGovernanceCli({ stdout: { write: () => true }, stderr: { write: () => true }, cwd: repo, interactive: false,
    registryOptions, ask: async () => '', refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null, appReader: () => ({ ok: false, reason: 'gh-unavailable' }),
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0, update: 'x', remove: 'y' }),
    environment: { TOOLKIT_HOST_SESSION: 'parts-session' } });
  await offline.main(['setup']);
  assert.equal(lines().length, 2);
});

// INT-TK421-1515: the Live lanes row reads this computer's controller settings file, never a store copy.
test('P-13 the governance summary shows the live lanes from this computer\'s settings file, no cap while it has none', async t => {
  const support = require('./toolkit-governed-fixture-support.cjs');
  const settings = require('../scripts/toolkit-controller-settings.cjs');
  const { ToolkitGovernanceCli } = require('../scripts/toolkit-governance.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'governance-parts-lanes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const repo = support.makeGoverned(path.join(dir, 'work'), 'parts', { home });
  const registryOptions = { testOnly: true, userHome: home };
  const state = require('../scripts/toolkit-governance-state.cjs').governanceState(repo, registryOptions);
  const run = async () => {
    let out = '';
    const cli = new ToolkitGovernanceCli({ stdout: { write: s => { out += s; return true; } }, stderr: { write: () => true }, cwd: repo, interactive: false,
      registryOptions, ask: async () => '', refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null, appReader: () => ({ ok: false, reason: 'gh-unavailable' }),
      permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0, update: 'x', remove: 'y' }), environment: { TOOLKIT_HOST_SESSION: 'parts-session' } });
    await cli.main(['setup']);
    return out;
  };
  // None here yet: 9, Toolkit's default, and the summary writes nothing.
  assert.match(await run(), /^\| 1\.7 \| Live lanes \| Max tasks holding a lane at once, start to close \(open PRs are capped at 9\) \| ON - 9 \|/m);
  const file = settings.localFile(state.repository_id, registryOptions);
  assert.equal(fs.existsSync(file), false, 'the summary only reads');
  const made = settings.localSettings({ repositoryId: state.repository_id, repository: state.repository, registryOptions });
  assert.equal(made.made, 'default');
  const quiet = { write: () => true };
  assert.equal(settings.main(['set', '--file', made.file, '--live-lanes', '3', '--owner-said', 'three lanes'], { stdout: quiet, stderr: quiet, environment: {} }), 0);
  assert.match(await run(), /^\| 1\.7 \| Live lanes \| Max tasks holding a lane at once, start to close \(open PRs are capped at 9\) \| ON - 3 \|/m);
  // A damaged file is never read past: not read, never the default.
  fs.writeFileSync(file, '{ damaged');
  assert.match(await run(), /^\| 1\.7 \| Live lanes \| [^|]+ \| NOT READ - [^|]+ \| A\. CHECK AGAIN \| - \|$/m);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ damaged');
});

test('P-5 offline and test runs start nothing; a broken state folder drops the lines and never throws', t => {
  const fx = fixture(t);
  fx.save({ app: APP_MISSING, store: USABLE }, 48);
  const offline = parts.sessionLines(fx.state, fx.registryOptions, { now: () => new Date(NOW).toISOString(), store: STORE });
  assert.equal(offline.length, 1, 'the saved result is still shown');
  const env = parts.sessionLines(fx.state, { ...fx.registryOptions, testOnly: true }, { now: () => new Date(NOW).toISOString(), store: STORE, environment: { TOOLKIT_GOVERNANCE_OFFLINE: '1' } });
  assert.equal(env.length, 1);
  assert.equal(fx.started.length, 0);
  for (const off of [{ ...fx.state, state: 'DISABLED' }, { ...fx.state, programme_records_bind: false }, { ...fx.state, repository_id: null }]) {
    assert.deepEqual(parts.sessionLines(off, fx.registryOptions, fx.deps()), []);
  }
  const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'governance-parts-file-'));
  t.after(() => fs.rmSync(broken, { recursive: true, force: true }));
  const notAFolder = path.join(broken, 'state');
  fs.writeFileSync(notAFolder, 'x');
  assert.deepEqual(parts.sessionLines(fx.state, { testOnly: true, stateDirectory: notAFolder }, fx.deps()), []);
});

test('P-6 the saved file holds only ids, names, states and times, never anything else GitHub sent', t => {
  const fx = fixture(t);
  fx.save({ app: { variable: 'found', secret: 'missing', reason: 'x'.repeat(300), token: 'ghp_notreal' }, store: { state: 'usable', html_url: 'https://example.com', owner: { login: 'someone' } } });
  const saved = JSON.parse(fs.readFileSync(path.join(fx.registryOptions.stateDirectory, parts.BASENAME), 'utf8'));
  assert.equal(saved.schema, parts.SCHEMA);
  const entry = saved.repositories['repo-id-1'];
  assert.deepEqual(Object.keys(entry).sort(), ['app', 'checked_at', 'store']);
  assert.deepEqual(Object.keys(entry.app).sort(), ['reason', 'secret', 'variable']);
  assert.equal(entry.app.reason.length, 60);
  assert.deepEqual(entry.store, { repository: STORE, state: 'usable' });
  // A state outside the known set is not saved.
  assert.equal(parts.record(fx.registryOptions, 'repo-id-2', { app: { variable: 'yes', secret: 'found' }, store: { state: 'great' }, storeRepository: STORE }), null);
});

test('P-8 the background check reads only the App names, the store and the workflow list, from the merged programme file, and saves the result', t => {
  const support = require('./toolkit-governed-fixture-support.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'governance-parts-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const repo = support.makeGoverned(path.join(dir, 'work'), 'parts', { home });
  const registryOptions = { testOnly: true, userHome: home };
  const asked = [];
  const reader = ([url]) => {
    asked.push(url);
    if (url.endsWith('/variables?per_page=100')) return { ok: true, value: { total_count: 0, variables: [] } };
    if (url.endsWith('/secrets?per_page=100')) return { ok: true, value: { total_count: 0, secrets: [] } };
    return { ok: false, reason: 'repository-not-visible' };
  };
  const settingsRead = [];
  parts.check(repo, { registryOptions, reader, now: new Date(NOW), settings: state => { settingsRead.push(state.repository); return { findings: [{ id: 'SECURITY_AUTO_MERGE', severity: 'drift' }], fix: true }; } });
  assert.deepEqual(asked, ['repos/toolkit-test-fixture/parts/actions/variables?per_page=100', 'repos/toolkit-test-fixture/parts/actions/secrets?per_page=100', 'repos/toolkit-test-fixture/store', 'repos/toolkit-test-fixture/parts/actions/workflows?per_page=100']);
  assert.deepEqual(settingsRead, ['toolkit-test-fixture/parts'], 'the settings are read once, for this repository');
  const state = require('../scripts/toolkit-governance-state.cjs').governanceState(repo, registryOptions);
  assert.equal(state.programme_records_bind, true);
  const lines = parts.sessionLines(state, registryOptions, { now: () => new Date(NOW).toISOString() });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /Governance App is not set up on toolkit-test-fixture\/parts/);
  assert.match(lines[1], /evidence store toolkit-test-fixture\/store named in the programme file cannot be found/);
  // The read says whether refresh governance asks its settings question, so the line keeps that promise.
  assert.match(lines[2], /Dependabot auto-merge is not fully set up\. [^]*their yes to that question fixes it/);
  // Governance off: nothing is read.
  // By default the settings are the governance check's own reads (here offline, so nothing reaches
  // GitHub and every setting is unread).
  parts.check(repo, { registryOptions: { ...registryOptions, offline: true }, reader, now: new Date(NOW) });
  const saved = JSON.parse(fs.readFileSync(path.join(require('../scripts/toolkit-user-state.cjs').userStateDirectory(registryOptions), parts.BASENAME), 'utf8'));
  assert.deepEqual(saved.repositories[state.repository_id].settings, { drift: [], unread: true });
  asked.length = 0;
  support.recordAbsent(repo, { home });
  assert.equal(parts.check(repo, { registryOptions, reader, now: new Date(NOW), settings: () => { throw new Error('not read when governance is off'); } }), null);
  assert.deepEqual(asked, []);
});

// Red on the parent: nothing named settings drift after a release, so a repository's rulesets, merge
// methods or security settings could fall behind what governance needs with no line to anyone (#1546).
test('P-11 settings drift from the daily read gives one line with what drifted and the exact step; ok or unread gives none', t => {
  const fx = fixture(t);
  const finding = (id, severity = 'drift') => ({ id, severity, message: 'from the governance check' });
  fx.save({ app: APP_SET, store: USABLE, settings: [finding('RULESET_NO_FORCE_PUSH_MISSING'), finding('PROTECTION_MERGE_METHODS'), finding('SECURITY_DEPENDABOT_ALERTS'),
    finding('PROTECTION_PRODUCER'), finding('RULESET_BYPASS_ALLOWED', 'info'), finding('SECURITY_CODE_SCANNING_UNVERIFIED', 'unverified')] });
  const lines = fx.lines();
  assert.equal(lines.length, 1);
  // A read with a part unread cannot say whether refresh governance asks its settings question, so the
  // line promises no yes (G2 round 1, g2-1546-s4 M1).
  const askNothing = "In your first reply, tell the user once, in one line, what drifted and that refresh governance shows who it waits on, and ask them nothing about it: refresh governance asks its own question only when Toolkit can fix it now. Never change these settings yourself.";
  assert.equal(lines[0], `Toolkit governance: acme/app's settings have drifted from what governance needs: no ruleset blocks force pushes; merge methods other than merge commits are allowed; Dependabot alerts are off. ${askNothing}`);
  // One route for every kind of drift, so the owner's yes always reaches the summary's question (owner
  // decision INT-TK421-1574: the line also named `toolkit governance security`, so SQAG's agent asked a
  // yes for that command and sent it to the summary as an answer, which refused it).
  assert.doesNotMatch(lines[0], /governance security/);
  // Only the saved ids, nothing else from the findings.
  const entry = () => JSON.parse(fs.readFileSync(path.join(fx.registryOptions.stateDirectory, parts.BASENAME), 'utf8')).repositories['repo-id-1'];
  assert.deepEqual(entry().settings, { drift: ['RULESET_NO_FORCE_PUSH_MISSING', 'PROTECTION_MERGE_METHODS', 'SECURITY_DEPENDABOT_ALERTS'], unread: true });
  // A full read whose summary asks the settings question promises the owner's yes to it; one that asks
  // nothing (held for the controller's fix, or a step of the owner's) promises none.
  fx.save({ settings: [finding('RULESET_NO_FORCE_PUSH_MISSING')], settingsFix: true });
  assert.deepEqual(entry().settings, { drift: ['RULESET_NO_FORCE_PUSH_MISSING'], unread: false, fix: true });
  const ask = /Once you have done what the user asked, run node "[^"]+toolkit-governance\.cjs" setup in this repository and end your first reply with its output as its Agents line says: it asks one question for what Toolkit can fix, and their yes to that question fixes it \(they run no command\)\. Never ask about this in your own words first, since only a reply to that question counts, and never change these settings without that yes\. In a chat another session started, only say in one line what drifted\. Nothing waits on it\.$/;
  assert.match(fx.lines()[0], /^Toolkit governance: acme\/app's settings have drifted from what governance needs: no ruleset blocks force pushes\. /);
  assert.match(fx.lines()[0], ask);
  fx.save({ settings: [finding('SECURITY_AUTO_MERGE')], settingsFix: false });
  assert.equal(fx.lines()[0], `Toolkit governance: acme/app's settings have drifted from what governance needs: Dependabot auto-merge is not fully set up. ${askNothing}`);
  // One kind of step only.
  fx.save({ settings: [finding('PROTECTION_CHECKS_MISMATCH')], settingsFix: true });
  // Never a command for the owner's own terminal (SQAG, 28 Nov): refresh governance asks, the agent runs it.
  assert.match(fx.lines()[0], /: the required checks differ from the programme file\. Once you have done/);
  assert.match(fx.lines()[0], ask);
  assert.doesNotMatch(fx.lines()[0], /migrate|own terminal/);
  // Drift is read again after an hour, so a fix made on GitHub ends the line.
  assert.equal(fx.started.length, 0);
  fx.lines(1);
  assert.equal(fx.started.length, 1);
  // Conformant, or nothing could be read: no line. A bank read that saves no settings keeps them.
  for (const settings of [[], [finding('RULESET_UNVERIFIED', 'unverified'), finding('PROTECTION_MERGE_METHODS_UNVERIFIED', 'unverified')], [finding('RULESET_BYPASS_ALLOWED', 'info')]]) {
    fx.save({ settings });
    assert.deepEqual(fx.lines(), [], JSON.stringify(settings));
  }
  fx.save({ settings: [finding('SECURITY_PRIVATE_REPORTING')] });
  parts.recordRead(fx.registryOptions, fx.state.repository_id, { app: APP_SET, store: USABLE, storeRepository: STORE });
  assert.match(fx.lines()[0], /private vulnerability reporting is off/);
});

// Red on the base: GitHub blocked the sweep gate's pull_request_target runs at start on every pull request
// for days (its default policy for public repositories), and nothing on any computer said so.
test('P-13 a Toolkit cloud workflow GitHub refuses at start gives one line with the workflow, the event and the run; a run that starts again ends it', t => {
  const fx = fixture(t);
  const run = (id, event, conclusion, at) => ({ id, event, status: 'completed', conclusion, created_at: at, html_url: `https://github.com/acme/app/actions/runs/${id}` });
  const workflows = { total_count: 3, workflows: [
    { id: 11, path: '.github/workflows/toolkit-programme-sweep-gate.yml' },
    { id: 12, path: '.github/workflows/toolkit-programme-sweep.yml' },
    { id: 13, path: '.github/workflows/build.yml' },
  ] };
  const runsOf = { 11: [run(905, 'pull_request_target', 'startup_failure', '2026-11-26T09:00:00Z'), run(904, 'schedule', 'success', '2026-11-26T08:41:00Z'),
    run(903, 'pull_request_target', 'startup_failure', '2026-11-25T23:28:00Z'), run(902, 'pull_request_target', 'success', '2026-11-25T17:07:00Z')],
  12: [run(801, 'workflow_dispatch', 'success', '2026-11-26T08:42:00Z')], 13: [run(701, 'push', 'startup_failure', '2026-11-26T08:00:00Z')] };
  const asked = [];
  let sweepFile = 'name: Sweep\non:\n  schedule:\n    - cron: "7 * * * *"\njobs: {}\n';
  let gateFile = 'name: Gate\non:\n  schedule:\n    - cron: "41 * * * *"\n  pull_request_target:\n    types: [opened]\n  workflow_dispatch: {}\njobs: {}\n';
  const reader = ([url]) => {
    asked.push(url);
    if (url === 'repos/acme/app/actions/workflows?per_page=100') return { ok: true, value: workflows };
    const fileAt = { 'repos/acme/app/contents/.github/workflows/toolkit-programme-sweep-gate.yml': gateFile, 'repos/acme/app/contents/.github/workflows/toolkit-programme-sweep.yml': sweepFile };
    if (Object.hasOwn(fileAt, url)) {
      if (fileAt[url] === null) return { ok: false, reason: 'repository-not-visible' };
      if (fileAt[url] === undefined) return { ok: false, reason: 'gh-request-failed' };
      return { ok: true, value: { encoding: 'base64', content: Buffer.from(fileAt[url]).toString('base64') } };
    }
    const id = /^repos\/acme\/app\/actions\/workflows\/(\d+)\/runs\?per_page=30$/.exec(url)?.[1];
    return id ? { ok: true, value: { workflow_runs: runsOf[id] } } : { ok: false, reason: 'gh-request-failed' };
  };
  const found = parts.startFailures('acme/app', { reader });
  assert.deepEqual(asked, ['repos/acme/app/actions/workflows?per_page=100', 'repos/acme/app/actions/workflows/11/runs?per_page=30', 'repos/acme/app/contents/.github/workflows/toolkit-programme-sweep-gate.yml',
    'repos/acme/app/actions/workflows/12/runs?per_page=30'], 'only the Toolkit\'s own workflows are read, and a workflow\'s file only when GitHub refused one of its runs');
  assert.deepEqual(found, [{ file: '.github/workflows/toolkit-programme-sweep-gate.yml', event: 'pull_request_target', since: '2026-11-25T23:28:00Z', url: 'https://github.com/acme/app/actions/runs/905' }]);
  fx.save({ app: APP_SET, store: USABLE, start: found });
  const lines = fx.lines();
  assert.equal(lines.length, 1);
  assert.equal(lines[0], 'Toolkit governance: GitHub refused to start toolkit-programme-sweep-gate.yml on acme/app for pull_request_target runs since 2026-11-25T23:28Z (https://github.com/acme/app/actions/runs/905): GitHub stopped each run before any job started, so that workflow does nothing for those events. This is for you, the agent: open the run, read the reason GitHub gives there (an Actions policy, a repository setting or a workflow error), and fix it at the root; tell the user only a step that is truly theirs, in one plain line.');
  // Read again after an hour, so a fix ends the line.
  fx.lines(1);
  assert.equal(fx.started.length, 1);
  // The newest run of that event started: no line. An unread list keeps the last one.
  runsOf[11].unshift(run(906, 'pull_request_target', 'success', '2026-11-26T09:30:00Z'));
  fx.save({ start: parts.startFailures('acme/app', { reader }) });
  assert.deepEqual(fx.lines(), []);
  // G2: a trigger that moved (the gate left pull_request_target for pull_request) never runs on the old
  // event again, so its last refused run stays the newest; the file no longer naming it ends the line.
  runsOf[11].shift();
  assert.deepEqual(parts.startFailures('acme/app', { reader }), found, 'still refused while the file names the event');
  gateFile = gateFile.replace('pull_request_target:', 'pull_request:');
  assert.deepEqual(parts.startFailures('acme/app', { reader }), [], 'the file no longer triggers on it');
  // G2 round 2: one workflow's file that cannot be read or parsed leaves only that workflow unknown, so
  // its refusal stays named; a file that is gone (GitHub still lists its workflow) triggers nothing; and
  // neither blanks the other workflow's line.
  gateFile = gateFile.replace('pull_request:', 'pull_request_target:');
  runsOf[12].unshift(run(802, 'schedule', 'startup_failure', '2026-11-26T09:10:00Z'));
  const sweepLine = { file: '.github/workflows/toolkit-programme-sweep.yml', event: 'schedule', since: '2026-11-26T09:10:00Z', url: 'https://github.com/acme/app/actions/runs/802' };
  assert.deepEqual(parts.startFailures('acme/app', { reader }), [found[0], sweepLine], 'two workflows refused');
  for (const [file, why] of [['name: Gate\njobs: {}\n', 'cannot be parsed'], [undefined, 'cannot be read']]) {
    gateFile = file;
    assert.deepEqual(parts.startFailures('acme/app', { reader }), [found[0], sweepLine], `a gate file that ${why}: its refusal stays named, the other workflow is judged as usual`);
  }
  gateFile = null;
  assert.deepEqual(parts.startFailures('acme/app', { reader }), [sweepLine], 'a gate file that is gone triggers nothing; the other line stays');
  sweepFile = 'name: Sweep\non: [workflow_dispatch]\njobs: {}\n';
  assert.deepEqual(parts.startFailures('acme/app', { reader }), [], 'the sweep file no longer triggers on schedule either');
  fx.save({ start: found });
  assert.equal(parts.startFailures('acme/app', { reader: () => ({ ok: false, reason: 'gh-unavailable' }) }), null, 'unread is unknown, never fine');
  fx.save({ app: APP_SET, start: null });
  assert.equal(fx.lines().length, 1, 'an unread check keeps the saved failure');
  // Only the known shape is saved: a run link for another repository or a strange event is dropped.
  fx.save({ start: [{ ...found[0], url: 'https://example.com/x' }, { ...found[0], event: 'x y' }, { ...found[0], extra: 'kept?' }] });
  const entry = JSON.parse(fs.readFileSync(path.join(fx.registryOptions.stateDirectory, parts.BASENAME), 'utf8')).repositories['repo-id-1'];
  assert.deepEqual(entry.start_failures, [found[0]]);
});

test('P-7 a governed session start carries the lines from the last check; off, undecided and cloud texts do not', t => {
  const fx = fixture(t);
  fx.save({ app: APP_MISSING, store: { state: 'missing' } });
  const line = state => gate.sessionLine(fx.dir, { registryOptions: fx.registryOptions, stateReader: () => state, programmeDeps: { ...fx.deps(), permissions: () => ({ checked: true, missing: 0, stale: 0 }) } });
  const text = line(fx.state);
  assert.match(text, /^Toolkit governance: ENABLED/);
  assert.match(text, /the Governance App is not set up on acme\/app/);
  assert.match(text, /the evidence store acme\/TRANSPORT-app named in the programme file cannot be found/);
  assert.doesNotMatch(line({ ...fx.state, state: 'DISABLED', rule: 'M2' }), /Governance App|evidence store acme/);
  assert.doesNotMatch(line({ ...fx.state, programme_records_bind: false }), /Governance App is not set up/);
});

// INT-TK421-1527: a row a governance summary could not read is never dropped. It is saved for the
// repository, each session start names it to the agent, the controller's turn-end check finds it by
// name, and only a read takes it off: the next summary with none, or the background check for the
// App, the store and the settings. A read that failed again keeps it.
test('P-12 rows a summary could not read are named at each session start until a read takes them off', t => {
  const fx = fixture(t);
  fx.save({ app: APP_SET, store: USABLE });
  const unread = [{ key: 'app', why: 'the GitHub CLI could not run' }, { key: 'protection', why: 'the GitHub CLI could not run' }, { key: 'done-when', why: 'the task pages could not be read' }];
  parts.recordUnread(fx.registryOptions, fx.state.repository_id, unread, { repository: 'acme/app', now: new Date(NOW) });
  const lines = fx.lines(2);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^Toolkit governance: toolkit governance could not read GitHub App, Branch protection and rulesets, Task DONE WHEN rows on acme\/app \(since 2026-11-26T10:00Z\): the GitHub CLI could not run; the task pages could not be read\. /);
  assert.match(lines[0], /This is for you, the agent: find out why and fix it [^]*tell the user only a step that is truly theirs, in one plain line\.$/);
  assert.equal(fx.started.length, 1, 'rows not read make a check due within the hour, not the day');
  assert.deepEqual(parts.unreadOf(fx.registryOptions, 'ACME/app'), { unread, since: '2026-11-26T10:00:00.000Z' }, 'found by owner/name for the turn-end check');
  assert.equal(parts.unreadOf(fx.registryOptions, 'acme/other'), null);
  // A later summary with the same rows unread keeps the first time; unknown keys and repeats are dropped.
  parts.recordUnread(fx.registryOptions, fx.state.repository_id, [...unread, { key: 'app', why: 'again' }, { key: 'made-up', why: 'x' }], { repository: 'acme/app', now: new Date(NOW + HOUR) });
  assert.deepEqual(parts.unreadOf(fx.registryOptions, 'acme/app'), { unread, since: '2026-11-26T10:00:00.000Z' });
  // A background check that failed again keeps them; one that read the App and the settings takes those off.
  fx.save({ app: { variable: 'unverified', secret: 'unverified', reason: 'gh-unavailable' }, settings: [{ id: 'RULESET_UNVERIFIED', severity: 'unverified' }] });
  assert.deepEqual(parts.unreadOf(fx.registryOptions, 'acme/app').unread.map(item => item.key), ['app', 'protection', 'done-when']);
  fx.save({ app: APP_SET, settings: [] });
  assert.deepEqual(parts.unreadOf(fx.registryOptions, 'acme/app'), { unread: [unread[2]], since: '2026-11-26T10:00:00.000Z' });
  assert.match(fx.lines(3)[0], /could not read Task DONE WHEN rows on acme\/app [^]*Its table says NOT READ for it, with what Toolkit's own records hold/);
  // A summary that read every row clears the rest, and the line ends.
  parts.recordUnread(fx.registryOptions, fx.state.repository_id, [], { repository: 'acme/app' });
  assert.equal(parts.unreadOf(fx.registryOptions, 'acme/app'), null);
  assert.deepEqual(fx.lines(4), []);
  const entry = JSON.parse(fs.readFileSync(path.join(fx.registryOptions.stateDirectory, parts.BASENAME), 'utf8')).repositories['repo-id-1'];
  assert.equal('unread' in entry || 'unread_since' in entry, false, 'nothing left behind');
});
