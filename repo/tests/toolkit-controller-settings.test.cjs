'use strict';

// Controller settings (#1242 S4): the stack profile, live lanes and gate placement are settings the
// project lines and the GATE ROUTE line are rendered from. Only a controller writes them, on the
// owner's kept words; the reader is default-deny; a write never loses the file it replaces. The
// owner-line lint is in toolkit-owner-lines.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const hostile = require('./support/hostile-inputs.cjs');

const ROOT = path.join(__dirname, '..', '..');
const settingsModule = require('../scripts/toolkit-controller-settings.cjs');
const SCRIPT = path.join(ROOT, 'repo/scripts/toolkit-controller-settings.cjs');
const PROFILES = Object.keys(require('../contracts/controller-kernel/stack-registry-v3.json').profiles);
const DAY = date => () => new Date(`${date}T08:00:00.000Z`);
const NOW = DAY('2026-11-25');
const cp = (...points) => String.fromCodePoint(...points);
const pretty = value => `${JSON.stringify(value, null, 2)}\n`;

function scratch(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-controller-settings-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function cli(argv, { environment = {}, now = NOW } = {}) {
  let out = '', err = '';
  const code = settingsModule.main(argv, { stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, environment, now });
  return { code, out, err };
}
const set = (file, flags, options) => cli(['set', '--file', file, ...flags], options);
const render = file => JSON.parse(cli(['render', '--file', file, '--json']).out);
const stored = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const FIRST = ['--repository', 'example-owner/example-repo'];
// The environment of a session Claude Code started, and of one Codex started (agent-host-markers.cjs).
const CLAUDE = { CLAUDECODE: '1' };
const CODEX = { CODEX_THREAD_ID: 'thread-1' };
function settingsFile(t, flags = ['--live-lanes', '1']) {
  const file = path.join(scratch(t), 'settings.json');
  const made = set(file, [...FIRST, '--device', 'work-pc', '--folder', 'C:\\work\\example-repo', ...flags, '--owner-said', 'one lane, gates on work-pc']);
  assert.equal(made.code, 0, made.err);
  return file;
}
// A file as an older Toolkit wrote it: one stack profile for every app and a placement choice.
const OLD_AT = '2026-11-20T08:00:00.000Z';
const oldFile = (extra = {}) => pretty({ schema: 'toolkit.controller-settings.v1', repository: 'example-owner/example-repo', stack_profile: 'owner-gpt', live_lanes: 3,
  placement: { default: 'cloud', gates: { G2: 'any' }, device: 'work-pc', folder: 'C:\\work\\example-repo' },
  said: { live_lanes: { at: OLD_AT, owner_said: 'three lanes' }, stack_profile: { at: OLD_AT, owner_said: 'use gpt' }, placement: { at: OLD_AT, owner_said: 'gates in the cloud' } },
  changes: [{ at: OLD_AT, keys: ['repository', 'stack_profile', 'live_lanes', 'placement'], owner_said: 'set up' }], ...extra });
const POINTER = '- Live lanes and stack profile: read them from this computer\'s controller settings file with toolkit-controller-settings.cjs show --here, never from memory.';
const ROUTE = 'GATE ROUTE: live lanes and stack profile in this computer\'s controller settings file (toolkit-controller-settings.cjs show --here); gates by Remote Control, else cloud';
// Runs fn with fs functions replaced, then puts them back.
function withFs(replacements, fn) {
  const real = Object.fromEntries(Object.keys(replacements).map(name => [name, fs[name]]));
  Object.assign(fs, replacements);
  try { return fn(real); } finally { Object.assign(fs, real); }
}

// INT-TK421-1513: the project lines and the GATE ROUTE memory line only point to the file; no value of
// live lanes or the stack profile is ever copied into them. Red on the parent: they held both values.
test('row 1: live lanes change in the file, and the rendered project lines and GATE ROUTE line only point to it', t => {
  const file = settingsFile(t);
  const one = render(file);
  assert.equal(one.gate_route, `${ROUTE}; folder C:\\work\\example-repo`);
  assert.deepEqual(one.project_lines, [POINTER, '- Gates run on this device by Remote Control, else in cloud threads (work-pc, C:\\work\\example-repo).']);
  const changed = set(file, ['--live-lanes', '2', '--stack-profile', 'owner-gpt', '--owner-said', 'lanes 2, gpt here'], { environment: CLAUDE, now: () => new Date('2026-11-26T09:00:00.000Z') });
  assert.equal(changed.code, 0, changed.err);
  assert.match(changed.out, /^Changed and read back: stack_profiles, live_lanes\.$/m);
  // INT-TK421-1515: saved on this computer only; no store copy to save or reconcile.
  assert.match(changed.out, /^Saved on this computer only, which is where every controller check reads it; no other copy is kept.$/m);
  assert.doesNotMatch(changed.out, /evidence store|toolkit-store/);
  const two = render(file);
  assert.deepEqual(two, one, 'the lines hold no value, so a changed value moves none of them');
  for (const line of [...two.project_lines, two.gate_route]) assert.doesNotMatch(line, /owner-gpt|owner-claude|\b2\b|lanes?:? \d/, line);
  assert.equal(stored(file).live_lanes, 2);
  // The owner's words are kept with the change and with the setting; the same value again changes nothing.
  assert.deepEqual(stored(file).changes.at(-1), { at: '2026-11-26T09:00:00.000Z', keys: ['stack_profiles', 'live_lanes'], owner_said: 'lanes 2, gpt here' });
  assert.deepEqual(stored(file).said.live_lanes, { at: '2026-11-26T09:00:00.000Z', owner_said: 'lanes 2, gpt here' });
  assert.match(set(file, ['--live-lanes', '2', '--stack-profile', 'owner-gpt', '--owner-said', 'lanes 2'], { environment: CLAUDE }).out, /^Nothing changed: the settings already say that\.$/m);
  // The Projects block renders with the settings' lines after it, and says why when it cannot read them.
  const projects = settings => spawnSync(process.execPath, [path.join(ROOT, 'repo/scripts/toolkit-projects-instructions.cjs'), '--render', '--settings', settings], { encoding: 'utf8' });
  const rendered = projects(file);
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.ok(rendered.stdout.endsWith(`-->\n\n${two.project_lines.join('\n')}\n`), rendered.stdout.slice(-400));
  const missing = projects(`${file}.none`);
  assert.deepEqual([missing.status, missing.stdout], [2, '']);
  assert.match(missing.stderr, /^There are no controller settings yet/);
});

// Stated values (the takeover's words, and show's first line): the live lanes with who set them and the
// stack profile with where it comes from, with or without a file. Red on the parent: show printed the
// file only, and no line said where the profile came from.
test('show states the live lanes and the stack profile with where each comes from, with or without a file', t => {
  const file = path.join(scratch(t), 'settings.json');
  const first = text => text.split('\n')[0];
  assert.equal(first(cli(['show', '--file', file], { environment: CLAUDE }).out), 'Controller settings: 9 live lanes (Toolkit\'s default), stack profile owner-claude (from Claude Code).');
  assert.equal(first(cli(['show', '--file', file], { environment: CODEX }).out), 'Controller settings: 9 live lanes (Toolkit\'s default), stack profile owner-gpt (from Codex).');
  assert.equal(first(cli(['show', '--file', file], { environment: {} }).out), 'Controller settings: 9 live lanes (Toolkit\'s default), no stack profile yet for an app Toolkit cannot name by its markers; ask the owner once which stack profile the controller uses in an app Toolkit cannot name by its markers, then save their answer with toolkit-controller-settings.cjs set --here --stack-profile <id> --app <this app\'s name> --owner-said "<their words>".');
  assert.equal(set(file, [...FIRST, '--owner-said', 'set it up']).code, 0);
  assert.equal(first(cli(['show', '--file', file], { environment: CLAUDE }).out), 'Controller settings: 9 live lanes (Toolkit\'s default), stack profile owner-claude (from Claude Code).', 'the owner gave no number');
  // The owner says the number that is also the default: it is theirs now.
  assert.equal(set(file, ['--live-lanes', '1', '--owner-said', 'one lane'], { now: DAY('2026-11-26') }).code, 0);
  assert.equal(set(file, ['--stack-profile', 'owner-gpt', '--owner-said', 'gpt in claude code'], { environment: CLAUDE }).code, 0);
  const shown = JSON.parse(cli(['show', '--file', file, '--json'], { environment: CLAUDE }).out);
  assert.deepEqual(shown.stated, { live_lanes: 1, stack_profile: 'owner-gpt', source: 'saved', text: '1 live lane (the owner), stack profile owner-gpt (saved for Claude Code)', ask: null });
  // Changes of other settings, even enough to drop the record of this one, move neither date nor words.
  assert.equal(set(file, ['--live-lanes', '3', '--owner-said', 'lanes 3'], { now: DAY('2026-11-27') }).code, 0);
  for (let day = 1; day <= 25; day += 1) assert.equal(set(file, ['--device', `dev-${day}`, '--owner-said', `device ${day}`], { now: DAY(`2026-12-${String(day).padStart(2, '0')}`) }).code, 0);
  assert.equal(stored(file).changes.length, 20);
  assert.ok(stored(file).changes.every(change => !change.keys.includes('live_lanes')));
  assert.deepEqual(stored(file).said.live_lanes, { at: '2026-11-27T08:00:00.000Z', owner_said: 'lanes 3' });
});

// INT-TK1808-6 (#1808 row 185): the lane cap is 1 to 9, 9 by default; there is no no-cap value. A saved number
// outside 1 to 9, or the retired `uncapped` word, reads as 1 or 9, show says so, and the takeover rewrites it
// (fixDrift) with the owner's decision as its words. Red on 5c7124e: `--live-lanes uncapped` was stored and read
// as no cap, and a file holding 12 could not be read at all.
test('red-first (#1808 row 185): live lanes are 1 to 9, 9 by default; a saved value outside that reads as 1 or 9 and the takeover rewrites it', t => {
  const file = settingsFile(t);
  for (const word of ['uncapped', '10', '0', 'Uncapped', 'none', 'unlimited', '4 ', '-1']) {
    const refused = set(file, ['--live-lanes', word, '--owner-said', 'lanes']);
    assert.equal(refused.code, 2, word);
    assert.match(refused.err, /^--live-lanes is a whole number from 1 to 9; there is no no-cap value\.$/m, word);
  }
  assert.equal(set(file, ['--live-lanes', '4', '--owner-said', 'four lanes']).code, 0);
  assert.equal(stored(file).live_lanes, 4);
  const said = { at: '2026-12-09T08:00:00.000Z', owner_said: 'its supposed to be uncapped' };
  for (const [saved, reads] of [['uncapped', 9], [12, 9], [0, 1], [-3, 1]]) {
    const old = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, pretty({ ...old, live_lanes: saved, said: { ...old.said, live_lanes: said } }));
    const shown = JSON.parse(cli(['show', '--file', file, '--json'], { environment: CLAUDE }).out);
    assert.equal(shown.stated.live_lanes, reads, String(saved));
    assert.equal(shown.stated.text, `${reads} live lane${reads === 1 ? '' : 's'} (the owner; saved as ${saved}, outside 1 to 9, so the next controller takeover rewrites it to ${reads}), stack profile owner-claude (from Claude Code)`);
    const fixed = new settingsModule.ControllerSettings({ file, environment: {}, now: () => new Date('2026-12-21T08:00:00.000Z') }).fixDrift();
    assert.deepEqual(fixed, { from: saved, to: reads }, String(saved));
    assert.equal(stored(file).live_lanes, reads);
    assert.deepEqual(stored(file).changes.at(-1), { at: '2026-12-21T08:00:00.000Z', keys: ['live_lanes'], owner_said: "Toolkit's rule (the owner's): live lanes outside 1 to 9 are rewritten to 1 or 9" });
    assert.deepEqual(stored(file).said.live_lanes, said, 'the owner\'s own words stay');
    assert.equal(new settingsModule.ControllerSettings({ file, environment: {} }).fixDrift(), null, 'in range: nothing to rewrite');
  }
  // A chat that is not the controller rewrites nothing.
  assert.throws(() => new settingsModule.ControllerSettings({ file, environment: { TOOLKIT_GATE_ROLE: 'G1' } }).fixDrift(), error => error.code === 'SETTINGS_ROLE');
  // The local reader the checks use hands back the number, never a word.
  const home = scratch(t);
  const registryOptions = { userHome: home, testOnly: true };
  const made = settingsModule.localSettings({ repositoryId: 'repo-id-capped', repository: 'example-owner/example-repo', registryOptions });
  assert.equal(settingsModule.liveLanes({ repositoryId: 'repo-id-capped', repository: 'example-owner/example-repo', registryOptions }), 9, 'Toolkit\'s default');
  const old = JSON.parse(fs.readFileSync(made.file, 'utf8'));
  fs.writeFileSync(made.file, pretty({ ...old, live_lanes: 'uncapped', said: { live_lanes: said }, changes: [{ at: said.at, keys: ['live_lanes'], owner_said: said.owner_said }] }));
  assert.equal(settingsModule.liveLanes({ repositoryId: 'repo-id-capped', repository: 'example-owner/example-repo', registryOptions }), 9);
});

// PR 2256 G2 L1 and L2 (#1808 rows 205 and 206). Red on 8c9365b: set wrote 12, which an older copy on the same computer
// reads as a damaged file, and a change of another setting turned a saved `uncapped` into 9 with no word or record.
test('red-first (#1808 rows 205 and 206): set writes live lanes only as 1 to 9, and says and records the rewrite of a saved value outside that', t => {
  const file = settingsFile(t);
  const settings = () => new settingsModule.ControllerSettings({ file, environment: {}, now: () => new Date('2026-12-22T08:00:00.000Z') });
  const text = fs.readFileSync(file, 'utf8');
  for (const lanes of [12, 10, 0, -1, 1.5, '4', 'uncapped', null, NaN]) {
    assert.throws(() => settings().set({ live_lanes: 3 }, { ownerSaid: '<the owner\'s words>' }), error => error.code === 'SETTINGS_ARGUMENTS' && /printed as a blank/.test(error.message));
    assert.throws(() => settings().set({ live_lanes: lanes }, { ownerSaid: 'lanes' }), error => error.code === 'SETTINGS_ARGUMENTS' && /whole number from 1 to 9/.test(error.message), String(lanes));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), text, 'nothing was written');
  const at = '2026-12-22T08:00:00.000Z';
  const rule = { at, keys: ['live_lanes'], owner_said: "Toolkit's rule (the owner's): live lanes outside 1 to 9 are rewritten to 1 or 9" };
  const said = { at: '2026-12-09T08:00:00.000Z', owner_said: 'its supposed to be uncapped' };
  const save = lanes => { const old = JSON.parse(text); fs.writeFileSync(file, pretty({ ...old, live_lanes: lanes, said: { ...old.said, live_lanes: said } })); };
  for (const [saved, reads] of [['uncapped', 9], [12, 9], [0, 1]]) {
    save(saved);
    const changed = set(file, ['--device', 'other-pc', '--owner-said', 'use the other pc'], { now: () => new Date(at) });
    assert.equal(changed.code, 0, changed.err);
    assert.match(changed.out, new RegExp(`^Changed and read back: placement\\.\nLive lanes was saved as ${saved}, outside 1 to 9, so it was rewritten to ${reads} too\\.$`, 'm'));
    assert.deepEqual([stored(file).live_lanes, stored(file).said.live_lanes, stored(file).changes.slice(-2)], [reads, said, [rule, { at, keys: ['placement'], owner_said: 'use the other pc' }]]);
    assert.equal(settings().fixDrift(), null, 'said once: nothing is left for the takeover');
    save(saved);
    assert.deepEqual(JSON.parse(set(file, ['--device', 'other-pc', '--owner-said', 'x', '--json']).out).drift, { from: saved, to: reads });
    // The owner's own number, even the one it read as, is their change and not the rule's.
    save(saved);
    const own = settings().set({ live_lanes: reads }, { ownerSaid: 'that many lanes' });
    assert.deepEqual([own.changed, own.drift, stored(file).live_lanes, stored(file).said.live_lanes.owner_said, stored(file).changes.at(-1).owner_said], [['live_lanes'], null, reads, 'that many lanes', 'that many lanes']);
  }
  const plain = set(file, ['--device', 'third-pc', '--owner-said', 'third']);
  assert.doesNotMatch(plain.out, /rewritten/, 'a number in range is never said to be rewritten');
});

// INT-TK421-1513: the stack profile follows the app the controller runs in, never asked where the app
// gives one. Red on the parent: there was no per-app rule, and a file with no profile read "from the app".
test('the stack profile follows the app: Claude Code owner-claude, Codex owner-gpt, a Claude Code cloud session owner-claude, both or neither none', () => {
  const { detectAgentHost } = require('../scripts/agent-host-markers.cjs');
  const profileOf = environment => settingsModule.profileFor({ settings: null, app: detectAgentHost(environment) });
  for (const [name, environment, expected] of [
    ['Claude Code', CLAUDE, { profile: 'owner-claude', source: 'app' }],
    ['Claude Code by its entrypoint only', { CLAUDE_CODE_ENTRYPOINT: 'cli' }, { profile: 'owner-claude', source: 'app' }],
    ['a Claude Code cloud session', { CLAUDE_CODE_REMOTE: 'true', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'remote' }, { profile: 'owner-claude', source: 'app' }],
    ['Codex', CODEX, { profile: 'owner-gpt', source: 'app' }],
    ['Codex in its sandbox', { CODEX_SANDBOX: 'seatbelt' }, { profile: 'owner-gpt', source: 'app' }],
    ['both apps (one started from the other)', { ...CLAUDE, ...CODEX }, { profile: null, source: null }],
    ['neither', {}, { profile: null, source: null }],
  ]) assert.deepEqual(profileOf(environment), expected, name);
  // Each app's default is a profile the stack registry has.
  for (const profile of Object.values(settingsModule.APP_PROFILES)) assert.ok(PROFILES.includes(profile), profile);
});

// INT-TK421-1513: an answer is saved for its app; an older file's single profile and placement choice
// still read, are never used, and leave with the next set. Red on the parent: one stack_profile for
// every app, and --placement was a setting.
test('a stack profile is saved per app, and an older file\'s single profile and placement choice read, go unused and leave with the next set', t => {
  const file = path.join(scratch(t), 'settings.json');
  assert.equal(set(file, [...FIRST, '--stack-profile', 'owner-gpt', '--owner-said', 'gpt in claude code'], { environment: CLAUDE }).code, 0);
  assert.deepEqual(stored(file).stack_profiles, { 'claude-code': 'owner-gpt' });
  const value = stored(file);
  assert.deepEqual(settingsModule.profileFor({ settings: value, app: 'claude-code' }), { profile: 'owner-gpt', source: 'saved' });
  assert.deepEqual(settingsModule.profileFor({ settings: value, app: 'codex' }), { profile: 'owner-gpt', source: 'app' }, 'one app\'s answer never changes another\'s');
  // An app Toolkit cannot name by its markers is named with --app, and its answer is its own.
  const unnamed = set(file, ['--stack-profile', 'owner-claude', '--owner-said', 'claude in opencode']);
  assert.deepEqual([unnamed.code, unnamed.err], [2, 'Toolkit cannot tell which app this session runs in, so name the app the stack profile is for with --app <name>.\n']);
  assert.equal(set(file, ['--stack-profile', 'owner-claude', '--app', 'opencode', '--owner-said', 'claude in opencode']).code, 0);
  assert.deepEqual(stored(file).stack_profiles, { 'claude-code': 'owner-gpt', opencode: 'owner-claude' });
  assert.deepEqual(settingsModule.profileFor({ settings: stored(file), app: 'opencode' }), { profile: 'owner-claude', source: 'saved' });
  assert.deepEqual(settingsModule.profileFor({ settings: stored(file), app: 'other-app' }), { profile: null, source: null });
  for (const [flags, message] of [[['--app', 'opencode'], '--app only names the app a --stack-profile is for.'], [['--stack-profile', 'owner-claude', '--app', 'unknown'], /^--app is the app's name/],
    [['--stack-profile', 'owner-claude', '--app', 'Open Code'], /^--app is the app's name/],
    [['--placement', 'cloud'], '--placement is retired: where gates run is not a setting, they prefer Remote Control, then cloud (the owner\'s rule). --device and --folder still name where a Remote Control gate opens.']]) {
    const refused = set(file, [...flags, '--owner-said', 'x']);
    assert.equal(refused.code, 2, flags.join(' '));
    if (typeof message === 'string') assert.equal(refused.err, `${message}\n`); else assert.match(refused.err, message);
  }
  // An older file: it reads, its single profile and placement choice are never used, and the next set drops them.
  const old = path.join(scratch(t), 'old.json');
  fs.writeFileSync(old, oldFile());
  assert.equal(read(fs.readFileSync(old)), true, 'an older file still reads');
  assert.deepEqual(settingsModule.profileFor({ settings: stored(old), app: 'claude-code' }), { profile: 'owner-claude', source: 'app' }, 'the single profile is not used');
  assert.deepEqual(render(old).project_lines, [POINTER, '- Gates run on this device by Remote Control, else in cloud threads (work-pc, C:\\work\\example-repo).'], 'the saved cloud choice is not used');
  assert.equal(set(old, ['--live-lanes', '2', '--owner-said', 'two lanes'], { now: DAY('2026-11-28') }).code, 0);
  const next = stored(old);
  assert.equal(next.stack_profile, undefined);
  assert.deepEqual(next.placement, { device: 'work-pc', folder: 'C:\\work\\example-repo' });
  assert.deepEqual(Object.keys(next.said).sort(), ['live_lanes', 'placement']);
  assert.deepEqual(next.changes.map(change => change.keys), [['repository', 'stack_profile', 'live_lanes', 'placement'], ['live_lanes']], 'the history is kept as it was');
  // An older file with only the retired choice in placement loses placement altogether.
  fs.writeFileSync(old, oldFile({ placement: { default: 'remote_control' } }));
  assert.equal(set(old, ['--live-lanes', '4', '--owner-said', 'four lanes']).code, 0);
  assert.deepEqual([stored(old).placement, stored(old).said.placement], [undefined, undefined]);
});

// ---- Who may write (closure matrix: role x row x state) ---------------------------------------

// A session whose first prompt is `brief`, as the host writes it, and the environment that names it.
function session(t, brief) {
  const host = scratch(t);
  const folder = path.join(host, 'projects', 'p');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'session-1.jsonl'), `${JSON.stringify({ type: 'user', message: { role: 'user', content: brief } })}\n`);
  return { CLAUDE_CODE_SESSION_ID: 'session-1', CLAUDE_CONFIG_DIR: host };
}
const ROUTES = { G0: 'DISCOVERY opus-5.5/high', G1: 'BUILDER opus-5.5/high', G2: 'REVIEWER opus-5.5/xhigh', 'design challenge': 'DESIGN_CHALLENGE opus-5.5/xhigh' };

test('only the controller changes settings, on the owner\'s word: gates and launcher-bound helpers are refused', t => {
  const file = settingsFile(t);
  const text = fs.readFileSync(file, 'utf8');
  const attempt = environment => set(file, ['--live-lanes', '3', '--owner-said', 'lanes 3'], { environment });
  const refused = [
    ...['G0', 'G1', 'G2'].map(role => [`launcher mark ${role}`, { TOOLKIT_GATE_ROLE: role }, new RegExp(`^A ${role} session cannot change controller settings`)]),
    ['another launcher mark', { TOOLKIT_GATE_ROLE: 'reviewer' }, /^A gate session cannot change/],
    ['a launcher-bound helper', { TOOLKIT_NATIVE_HELPER_BINDING: 'helper.json' }, /^A session a Toolkit launcher started as a helper cannot change/],
    ['a launcher task profile', { TOOLKIT_CLAUDE_TASK_PROFILE_SHA256: 'a'.repeat(64) }, /as a helper cannot change/],
    ...Object.entries(ROUTES).map(([gate, route]) => [`brief ${gate}`, session(t, `Gate: ${gate}\nRoute: owner-claude ${route}\nAssignment: probe\n\nDo it.`), gate === 'design challenge' ? /^A design challenge session cannot change/ : new RegExp(`^A ${gate} session cannot change`)]),
    // A gate that is off its route is still a gate.
    ['a brief off its pin', session(t, 'Gate: G1\nRoute: owner-claude BUILDER opus-5.5/low\n\nDo it.'), /^A G1 session cannot change/],
  ];
  for (const [name, environment, said] of refused) {
    const result = attempt(environment);
    assert.equal(result.code, 1, name);
    assert.match(result.err, said, name);
  }
  assert.match(set(file, ['--live-lanes', '3']).err, /Pass the owner's own words with --owner-said/);
  assert.equal(fs.readFileSync(file, 'utf8'), text, 'nothing was written');
  // Reading is open to them, and an ordinary chat that is neither is the controller's own.
  assert.equal(cli(['show', '--file', file], { environment: { TOOLKIT_GATE_ROLE: 'G1' } }).code, 0);
  for (const [lanes, brief] of [['3', 'You are taking over as controller for example-owner/example-repo.'], ['4', 'Gate: none\nRoute: owner-claude BUILDER opus-5.5/high\n\nKeep the records.'], ['5', 'Gate: please check the side gate']]) {
    const allowed = set(file, ['--live-lanes', lanes, '--owner-said', `lanes ${lanes}`], { environment: session(t, brief) });
    assert.equal(allowed.code, 0, `${brief}: ${allowed.err}`);
  }
});

test('every state of the flow (governance on, off or undecided, project host or chat, store reachable or not) gives the same answer by role', t => {
  const states = {
    'governance on': { binding: 'enabled' },
    'governance off': { binding: 'disabled' },
    'no binding': {},
    'project host': { binding: 'enabled', environment: { TOOLKIT_HOST_SESSION: 'project-thread' } },
    'store not reachable here': { binding: 'enabled', environment: { PATH: '' } },
  };
  const outcomes = {};
  for (const [name, { binding, environment = {} }] of Object.entries(states)) {
    const dir = scratch(t);
    fs.mkdirSync(path.join(dir, '.github'));
    if (binding) fs.writeFileSync(path.join(dir, '.github', 'toolkit-programme.json'), JSON.stringify({ version: 2, governance: binding, repository: 'example-owner/example-repo' }));
    const keep = Object.fromEntries(['SystemRoot', 'windir', 'TEMP', 'TMP', 'PATH'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
    const base = { ...keep, HOME: dir, USERPROFILE: dir, ...environment };
    const run = (args, extra = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', env: { ...base, ...extra } });
    const write = extra => run(['set', '--file', 'settings.json', ...FIRST, '--live-lanes', '2', '--owner-said', 'lanes 2'], extra);
    outcomes[name] = {
      gate: write({ TOOLKIT_GATE_ROLE: 'G1' }).status,
      helper: write({ TOOLKIT_NATIVE_HELPER_BINDING: 'helper.json' }).status,
      controller: write().status,
      read: run(['render', '--file', 'settings.json']).stdout.replace(/\d{4}-\d{2}-\d{2}/g, 'DATE'),
      files: fs.readdirSync(dir).filter(entry => entry !== '.github'),
    };
  }
  const expected = { gate: 1, helper: 1, controller: 0, files: ['settings.json'],
    read: `Project lines:\n${POINTER}\n- Gates run on this device by Remote Control, else in cloud threads.\n\nProject memory line:\n${ROUTE}\n` };
  for (const name of Object.keys(states)) assert.deepEqual(outcomes[name], expected, name);
});

// Found by the agent UAT of S3a-2: run as a command, the gate route check reads each gate's pin through
// this module (gatePin), which must be whole by then. With the exports set after the command ran, a gate
// session's brief made the check throw, so the refusal named a check that could not run, with a Node
// warning about a circular dependency.
test('run as a command, a gate session named only by its brief is refused as that gate', t => {
  const dir = scratch(t);
  const config = path.join(dir, 'config');
  const id = 'session-1';
  fs.mkdirSync(path.join(config, 'projects', 'example'), { recursive: true });
  const brief = 'You are the builder.\nGate: G1\nRoute: owner-claude BUILDER opus-5.5/high\n';
  fs.writeFileSync(path.join(config, 'projects', 'example', `${id}.jsonl`), `${JSON.stringify({ type: 'user', message: { role: 'user', content: brief } })}\n`);
  const keep = Object.fromEntries(['SystemRoot', 'windir', 'TEMP', 'TMP', 'PATH'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const env = { ...keep, HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: id };
  const run = spawnSync(process.execPath, [SCRIPT, 'set', '--file', path.join(dir, 'settings.json'), ...FIRST, '--live-lanes', '2', '--owner-said', 'lanes 2'], { cwd: dir, encoding: 'utf8', env });
  assert.equal(run.status, 1, run.stderr);
  assert.equal(run.stderr, 'A G1 session cannot change controller settings: only the controller does, on the owner\'s word.\n');
  assert.equal(fs.existsSync(path.join(dir, 'settings.json')), false);
  // Without the brief the same command is the controller's, and writes.
  const controller = spawnSync(process.execPath, [SCRIPT, 'set', '--file', path.join(dir, 'settings.json'), ...FIRST, '--live-lanes', '2', '--owner-said', 'lanes 2'], { cwd: dir, encoding: 'utf8', env: { ...env, CLAUDE_CODE_SESSION_ID: 'session-2' } });
  assert.deepEqual([controller.status, controller.stderr], [0, '']);
});

test('bad values are refused before anything is written', t => {
  const file = settingsFile(t);
  const text = fs.readFileSync(file, 'utf8');
  for (const bad of [['--live-lanes', '0'], ['--live-lanes', '10'], ['--placement', 'remote_control'],
    ...['not a repo', 'example-owner/..', 'example-owner/.', 'example-owner/repo.git', 'example-owner/repo.GIT', '-x/repo'].map(name => ['--repository', name])]) {
    assert.equal(set(file, [...bad, '--owner-said', 'x']).code, 2, bad.join(' '));
  }
  assert.equal(set(file, ['--repository', 'example-owner/.github', '--owner-said', 'x']).code, 0, 'a repository may start with a full stop');
  fs.writeFileSync(file, text);
  assert.equal(set(file, ['--stack-profile', 'no-such-profile', '--owner-said', 'x'], { environment: CLAUDE }).code, 1, 'a profile the registry does not have');
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  // A first set needs the repository (the profile follows the app), and says so.
  for (const flags of [['--live-lanes', '1'], ['--device', 'work-pc'], ['--stack-profile', 'owner-claude']]) {
    const first = set(`${file}.new`, [...flags, '--owner-said', 'x'], { environment: CLAUDE });
    assert.deepEqual([first.code, first.err], [2, 'There are no controller settings yet: the first set needs --repository.\n'], flags.join(' '));
  }
  assert.ok(!fs.existsSync(`${file}.new`));
});

test('the owner\'s words are kept as they said them, and only text that could mislead a reader is refused', t => {
  const file = settingsFile(t);
  const phone = `it${cp(0x2019)}s fine ${cp(0x1f44d, 0x1f3fd)}\nlanes 2 ${cp(0x2013)} no more`;
  const said = set(file, ['--live-lanes', '2', '--owner-said', phone]);
  assert.equal(said.code, 0, said.err);
  assert.equal(stored(file).said.live_lanes.owner_said, phone);
  assert.equal(cli(['render', '--file', file]).code, 0, 'the file with those words reads back');
  const text = fs.readFileSync(file, 'utf8');
  for (const [name, words] of [['empty', ''], ['blank', ' \n'], ['too long', 'a'.repeat(501)], ['escape', `a${cp(0x1b)}[2J`], ['null', `a${cp(0)}b`], ['bidirectional override', `a${cp(0x202e)}b`], ['bidirectional isolate', `a${cp(0x2066)}b`], ['line separator', `a${cp(0x2028)}b`], ['broken pair', `a${String.fromCharCode(0xd83d)}b`]]) {
    assert.equal(set(file, ['--live-lanes', '3', '--owner-said', words]).code, 2, name);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), text);
});

// ---- The reader -------------------------------------------------------------------------------

const read = text => { try { settingsModule.readSettings(text, PROFILES); return true; } catch (error) { assert.equal(error.code, 'SETTINGS_INVALID', error.stack); return false; } };

test('the settings reader is default-deny: unknown keys, types, characters and forms make the file unreadable', t => {
  const file = settingsFile(t);
  const bytes = fs.readFileSync(file);
  const good = JSON.parse(bytes);
  assert.equal(read(bytes), true);
  const change = good.changes[0];
  for (const [name, value] of [
    ['extra key', { ...good, lanes: 2 }],
    ['prototype key', JSON.parse(`{"__proto__":{},${JSON.stringify(good).slice(1)}`)],
    ['other schema', { ...good, schema: 'toolkit.controller-settings.v2' }],
    ['lanes as text', { ...good, live_lanes: '2' }],
    ['lanes one and a half', { ...good, live_lanes: 1.5 }],
    ['no cap in another case', { ...good, live_lanes: 'Uncapped' }],
    ['no cap as another word', { ...good, live_lanes: 'none' }],
    ['no cap as null', { ...good, live_lanes: null }],
    ['unknown place', { ...good, placement: { default: 'laptop' } }],
    ['unknown gate', { ...good, placement: { default: 'cloud', gates: { G9: 'cloud' } } }],
    ['placement extra key', { ...good, placement: { ...good.placement, owner: 'me' } }],
    ['placement as text', { ...good, placement: 'remote_control' }],
    ['unknown profile', { ...good, stack_profile: 'no-such-profile' }],
    ['unknown profile for an app', { ...good, stack_profiles: { 'claude-code': 'no-such-profile' } }],
    ['a profile for "unknown"', { ...good, stack_profiles: { unknown: 'owner-claude' } }],
    ['a profile for an unreadable app name', { ...good, stack_profiles: { 'Claude Code': 'owner-claude' } }],
    ['no app in the profiles', { ...good, stack_profiles: {} }],
    ['profiles as a list', { ...good, stack_profiles: ['owner-claude'] }],
    ['a profile as a number', { ...good, stack_profiles: { codex: 1 } }],
    ['repository outside its folder', { ...good, repository: 'example-owner/..' }],
    ['no said', (({ said, ...rest }) => rest)(good)],
    ['said for another key', { ...good, said: { ...good.said, repository: good.said.live_lanes } }],
    ['said without words', { ...good, said: { live_lanes: { at: change.at } } }],
    ['said with an extra key', { ...good, said: { live_lanes: { ...good.said.live_lanes, by: 'me' } } }],
    ['no changes after the owner said something', { ...good, changes: [] }],
    ['too many changes', { ...good, changes: Array(21).fill(change) }],
    ['change without words', { ...good, changes: [{ at: change.at, keys: change.keys }] }],
    ['change of no key', { ...good, changes: [{ ...change, keys: [] }] }],
    ['impossible day', { ...good, changes: [{ ...change, at: '2026-02-31T08:00:00.000Z' }] }],
    ['impossible hour', { ...good, said: { ...good.said, live_lanes: { ...good.said.live_lanes, at: '2026-02-01T25:00:00.000Z' } } }],
    ['date only', { ...good, changes: [{ ...change, at: '2026-02-01' }] }],
  ]) assert.equal(read(pretty(value)), false, name);
  const text = bytes.toString();
  for (const [name, form] of [
    ['a repeated key', text.replace('"live_lanes": 1', '"live_lanes": 1,\n  "live_lanes": 9')],
    ['a repeated key in placement', text.replace('"device": "work-pc"', '"device": "work-pc",\n    "device": "other-pc"')],
    ['one line', JSON.stringify(good)],
    ['a comment', `// settings\n${text}`],
    ['no final newline', text.trimEnd()],
    ['two documents', `${text}${text}`],
    ['over 64 KB', pretty({ ...good, changes: [{ ...change, keys: Array(6000).fill('placement') }] })],
    ['empty', ''],
  ]) assert.equal(read(form), false, name);
  assert.equal(read(Buffer.concat([bytes.subarray(0, 20), Buffer.from([0xe9]), bytes.subarray(20)])), false, 'not UTF-8');
  // The retired no-cap word and a number outside 1 to 9 still read, as 9 or 1, so the takeover can rewrite them
  // (INT-TK1808-6); every hostile value in their place does not.
  assert.equal(read(pretty({ ...good, live_lanes: 'uncapped' })), true, 'the retired no-cap word');
  for (const lanes of [0, 10, 12, -3]) assert.equal(read(pretty({ ...good, live_lanes: lanes })), true, `${lanes}, outside 1 to 9`);
  hostile.expectDefaultDeny(assert, value => read(pretty({ ...good, live_lanes: value })), hostile.shapes.filter(shape => typeof shape.text === 'string' && shape.text.length < 4000));
});

test('hostile inputs: as the whole file, as another line-break form, inside the text and as each free value', t => {
  const bytes = fs.readFileSync(settingsFile(t));
  const text = bytes.toString();
  const good = JSON.parse(text);
  const shapes = hostile.shapes.filter(shape => typeof shape.text === 'string' && shape.text.length < 4000);
  hostile.expectDefaultDeny(assert, (value, shape) => read(shape.bytes || value), hostile.shapes);
  // Only CRLF, which a checkout may give, reads as the same file.
  hostile.expectDefaultDeny(assert, value => read(value), hostile.variants(text), { allow: ['crlf'] });
  // Put before, after and between two lines of a good file, none reads as a good file.
  const lines = text.split('\n');
  for (const place of [0, 3, lines.length - 1]) hostile.expectDefaultDeny(assert, value => read([...lines.slice(0, place), value, ...lines.slice(place)].join('\n')), shapes);
  // As a value: only the named plain ones are a folder, a device or the owner's words.
  const names = ['name-yaml-number', 'name-yaml-boolean', 'name-letter-case'];
  hostile.expectDefaultDeny(assert, value => read(pretty({ ...good, placement: { ...good.placement, device: value } })), shapes, { allow: names });
  hostile.expectDefaultDeny(assert, value => read(pretty({ ...good, placement: { ...good.placement, folder: value } })), shapes, { allow: [...names,
    'null-~', 'null-null', 'null-Null', 'null-NULL', 'null-empty', 'space-before-colon', 'count-after-number', 'refusal-cancelled', 'refusal-holding', 'condition-should-ci-pass'] });
  // The words are kept, never rendered: what they may not hold is control and override characters.
  const unsafe = shape => shape.points.some(point => (point < 0xa0 && ![0x09, 0x0d].includes(point)) || [0x2028, 0x2029].includes(point));
  const accepted = shapes.filter(shape => !unsafe(shape) && shape.text.trim()).map(shape => shape.id);
  hostile.expectDefaultDeny(assert, value => read(pretty({ ...good, changes: [{ ...good.changes[0], owner_said: value }] })), shapes, { allow: accepted });
  assert.ok(shapes.some(unsafe));
});

// ---- The write --------------------------------------------------------------------------------

test('a failed write keeps the settings file and says what it holds now', t => {
  const file = settingsFile(t);
  const text = fs.readFileSync(file, 'utf8');
  const change = () => set(file, ['--live-lanes', '4', '--owner-said', 'lanes 4']);
  const half = withFs({ writeFileSync: (target, data, ...rest) => { realWrite(target, String(data).slice(0, 40), ...rest); throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } }, change);
  assert.deepEqual([half.code, half.err], [1, 'The write failed (ENOSPC). The file is unchanged (read back).\n']);
  assert.equal(fs.readFileSync(file, 'utf8'), text, 'the file is never written in place');
  const busy = withFs({ renameSync: () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } }, change);
  assert.deepEqual([busy.code, busy.err], [1, 'The write failed (EBUSY). The file is unchanged (read back).\n']);
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  // Another writer's change between the read and the rename is kept, not overwritten.
  const other = text.replace('"live_lanes": 1', '"live_lanes": 7');
  const raced = withFs({ writeFileSync: (target, ...rest) => { realWrite(target, ...rest); realWrite(file, other); } }, change);
  assert.deepEqual([raced.code, raced.err], [1, 'It changed while this ran, so nothing was written. Run it again.\n']);
  assert.equal(fs.readFileSync(file, 'utf8'), other);
  // A write that does not read back the same is never reported as done.
  fs.writeFileSync(file, text);
  const wrong = withFs({ renameSync: (from, to) => { realRename(from, to); realWrite(to, other); } }, change);
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /did not read back the same/);
  assert.equal(wrong.out, '');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.json'], 'no temporary file is left');
});

test('a linked settings file stays a link', { skip: process.platform === 'win32' && 'symlinks need extra rights on Windows' }, t => {
  const file = settingsFile(t);
  const link = path.join(scratch(t), 'link.json');
  fs.symlinkSync(file, link);
  assert.equal(set(link, ['--live-lanes', '2', '--owner-said', 'lanes 2']).code, 0);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(stored(file).live_lanes, 2);
});

test('a profile the registry dropped is repaired by setting another, and holds everything else', t => {
  const file = settingsFile(t);
  assert.equal(set(file, ['--stack-profile', 'owner-gpt', '--owner-said', 'gpt here'], { environment: CLAUDE }).code, 0);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"claude-code": "owner-gpt"', '"claude-code": "dropped-profile"'));
  assert.equal(cli(['render', '--file', file]).code, 1);
  assert.equal(set(file, ['--live-lanes', '2', '--owner-said', 'x']).code, 1);
  assert.equal(set(file, ['--stack-profile', 'owner-claude', '--owner-said', 'back to owner-claude'], { environment: CLAUDE }).code, 0);
  assert.deepEqual(stored(file).stack_profiles, { 'claude-code': 'owner-claude' });
  // The retired single profile, dropped from the registry, is repaired the same way, and leaves with that write.
  const old = path.join(scratch(t), 'old.json');
  fs.writeFileSync(old, oldFile({ stack_profile: 'dropped-profile' }));
  assert.equal(set(old, ['--live-lanes', '2', '--owner-said', 'x']).code, 1);
  assert.equal(set(old, ['--stack-profile', 'owner-claude', '--owner-said', 'claude here'], { environment: CLAUDE }).code, 0);
  assert.deepEqual([stored(old).stack_profile, stored(old).stack_profiles], [undefined, { 'claude-code': 'owner-claude' }]);
});

// #1807 row 210: with a file of Toolkit's own gone, the lane cap read as the default instead of unread.
test('red-first and break list (#1807 row 210): only a settings file that is plainly not there gives the default lanes', t => {
  const home = scratch(t), registryOptions = { testOnly: true, userHome: home };
  const lanes = (id = 'repo-id-one') => settingsModule.liveLanes({ repositoryId: id, repository: 'example-owner/example-repo', registryOptions });
  const Module = require('node:module'), load = Module._load, read = fs.readFileSync;
  const gone = code => Object.assign(new Error('x'), { code });
  // Runs `lanes` while `fails(name)` gives the error the load or read of that file ends in.
  const with_ = (fails, id) => {
    const failing = original => function (file, ...rest) { const error = fails(path.basename(String(file))); if (error) throw error; return original.call(this, file, ...rest); };
    Module._load = failing(load); fs.readFileSync = failing(read);
    try { return lanes(id); } finally { Module._load = load; fs.readFileSync = read; }
  };
  assert.equal(lanes(), 9, 'no settings file: the default');
  assert.equal(with_(name => name === 'toolkit-user-state.cjs' && gone('ENOENT')), null, 'the reader of the folder is gone');
  assert.equal(with_(name => name === 'toolkit-user-state.cjs' && gone('MODULE_NOT_FOUND')), null, 'and as Node says it');
  assert.equal(with_(name => name === path.basename(settingsModule.DEFAULT_REL) && gone('ENOENT')), null, 'the default itself is gone');
  assert.equal(with_(name => name === 'repo-id-one.json' && gone('EACCES')), null, 'the settings file cannot be read');
  assert.equal(lanes('../escape'), null, 'no readable identity');
});

// INT-TK421-1515: the settings live only on this computer, one file per repository in Toolkit's own
// state folder. A missing file is made from Toolkit's default, or once from the copy an older Toolkit
// kept in the evidence store (values and history kept); a file that exists is never replaced, and a
// damaged one is refused. Red on the parent: there was no file here, only the store copy.
test('this computer\'s settings file: made from the default or the store copy, never replaced, refused when damaged', t => {
  const home = scratch(t);
  const registryOptions = { testOnly: true, userHome: home };
  const where = settingsModule.localFile('repo-id-one', registryOptions);
  assert.equal(where, path.join(require('../scripts/toolkit-user-state.cjs').userStateDirectory(registryOptions), 'controller-settings', 'repo-id-one.json'));
  assert.ok(where.startsWith(home), 'inside the fake home');
  assert.throws(() => settingsModule.localFile('../escape', registryOptions), error => error.code === 'SETTINGS_ARGUMENTS');
  const lanes = (id, repository = 'example-owner/example-repo') => settingsModule.liveLanes({ repositoryId: id, repository, registryOptions });
  assert.equal(lanes('repo-id-one'), 9, 'none yet: Toolkit\'s default');
  // Made from the default: 9 lanes, the guidance text, no profile (it follows the app), nothing said.
  const made = settingsModule.localSettings({ repositoryId: 'repo-id-one', repository: 'example-owner/example-repo', registryOptions });
  assert.equal(made.made, 'default');
  const value = stored(made.file);
  assert.deepEqual([value.live_lanes, value.stack_profile, value.said, value.changes], [9, undefined, {}, []]);
  assert.equal(value.guidance, settingsModule.defaultSettings().guidance);
  assert.equal(render(made.file).gate_route, ROUTE);
  assert.equal(lanes('repo-id-one'), 9);
  // A file an older Toolkit made holds its old default of 1, which the owner never said: 9 lanes too, shown as
  // Toolkit's default, and the next change of any setting leaves today's default in its place. A 1 the owner
  // said stays (INT-TK421-1738 point 4). Red on 8e3bcb7: the old default capped this computer at 1.
  const aged = settingsModule.localFile('repo-id-aged', registryOptions);
  fs.writeFileSync(aged, pretty({ ...value, live_lanes: 1 }));
  assert.equal(lanes('repo-id-aged'), 9);
  assert.match(cli(['show', '--file', aged], { environment: CLAUDE }).out, /^Controller settings: 9 live lanes \(Toolkit's default\), /);
  assert.equal(set(aged, ['--device', 'work-pc', '--owner-said', 'this pc']).code, 0);
  assert.deepEqual([stored(aged).live_lanes, stored(aged).said.live_lanes], [9, undefined]);
  assert.equal(set(aged, ['--live-lanes', '1', '--owner-said', 'one lane']).code, 0);
  assert.equal(lanes('repo-id-aged'), 1, 'the owner\'s own 1');
  assert.equal(lanes('repo-id-one', 'example-owner/other'), null, 'another repository\'s file is not used');
  // A file that exists is never replaced, even by a store copy.
  const before = fs.readFileSync(made.file);
  // The store copy an older Toolkit wrote: a single profile and a placement choice.
  const storeText = oldFile();
  assert.equal(settingsModule.localSettings({ repositoryId: 'repo-id-one', repository: 'example-owner/example-repo', registryOptions, storeText }).made, null);
  assert.deepEqual(fs.readFileSync(made.file), before);
  // Moved once from the store copy: its values and history kept, Toolkit's guidance added; its single
  // profile and placement choice come along unused, and the next set drops them.
  const moved = settingsModule.localSettings({ repositoryId: 'repo-id-two', repository: 'example-owner/example-repo', registryOptions, storeText });
  assert.equal(moved.made, 'store');
  const kept = stored(moved.file);
  assert.deepEqual([kept.live_lanes, kept.stack_profile, kept.changes.length, kept.said.live_lanes.owner_said], [3, 'owner-gpt', 1, 'three lanes']);
  assert.equal(kept.guidance, settingsModule.defaultSettings().guidance);
  assert.deepEqual(settingsModule.profileFor({ settings: kept, app: 'claude-code' }), { profile: 'owner-claude', source: 'app' });
  // A store copy for another repository is refused, and nothing is written.
  assert.throws(() => settingsModule.localSettings({ repositoryId: 'repo-id-three', repository: 'example-owner/other', registryOptions, storeText }), error => error.code === 'SETTINGS_INVALID');
  assert.equal(fs.existsSync(settingsModule.localFile('repo-id-three', registryOptions)), false);
  // A damaged file is refused, never replaced.
  fs.writeFileSync(made.file, '{ damaged');
  assert.throws(() => settingsModule.localSettings({ repositoryId: 'repo-id-one', repository: 'example-owner/example-repo', registryOptions }), error => error.code === 'SETTINGS_INVALID');
  assert.equal(fs.readFileSync(made.file, 'utf8'), '{ damaged');
  assert.equal(lanes('repo-id-one'), null);
  // The first `set` on a default file needs no profile or placement: it keeps following the app.
  const fresh = settingsModule.localSettings({ repositoryId: 'repo-id-four', repository: 'example-owner/example-repo', registryOptions });
  const changed = set(fresh.file, ['--live-lanes', '2', '--owner-said', 'two lanes']);
  assert.equal(changed.code, 0, changed.err);
  assert.deepEqual([stored(fresh.file).live_lanes, stored(fresh.file).stack_profile, stored(fresh.file).changes.length], [2, undefined, 1]);
});

test('--here names this computer\'s file for the repository the command runs in, and refuses outside one', t => {
  const support = require('./toolkit-governed-fixture-support.cjs');
  const dir = scratch(t);
  const home = path.join(dir, 'home');
  const repo = support.makeGoverned(path.join(dir, 'work'), 'here', { home });
  const registryOptions = { testOnly: true, userHome: home };
  const run = (argv, cwd) => {
    let out = '', err = '';
    const code = settingsModule.main(argv, { stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, environment: {}, now: NOW, cwd, registryOptions });
    return { code, out, err };
  };
  const shown = run(['show', '--here', '--json'], repo);
  assert.equal(shown.code, 0, shown.err);
  const id = require('../scripts/toolkit-governance-state.cjs').governanceState(repo, registryOptions).repository_id;
  assert.equal(fs.existsSync(settingsModule.localFile(id, registryOptions)), false, 'show only reads: the takeover makes the file');
  // Once the takeover has made it, --here reads and changes it.
  settingsModule.localSettings({ repositoryId: id, repository: 'toolkit-test-fixture/here', registryOptions });
  assert.equal(run(['set', '--here', '--live-lanes', '4', '--owner-said', 'four lanes'], repo).code, 0);
  assert.equal(settingsModule.liveLanes({ repositoryId: id, repository: 'toolkit-test-fixture/here', registryOptions }), 4);
  assert.equal(run(['show', '--here', '--file', 'x.json'], repo).code, 2, 'one of --here or --file');
  const outside = run(['show', '--here'], scratch(t));
  assert.notEqual(outside.code, 0);
  assert.match(outside.err, /not a GitHub repository Toolkit can identify/);
});

// G2 L2 and L3 on PR 1734: where governance is not ENABLED the takeover refuses, so `--here` with no file must
// not send the controller to it. Only DISABLED and UNDECIDED mean governance is not on; ERROR and UNAVAILABLE
// mean Toolkit could not read it here, with the reason and its step. Each state is a real merged-binding fixture.
test('--here with no file names, for each governance state that is not ENABLED, why the takeover cannot make the file yet, and writes nothing', t => {
  const support = require('./toolkit-governed-fixture-support.cjs');
  const governance = require('../scripts/toolkit-governance-state.cjs');
  const [major, minor] = require('../contracts/toolkit-local-bridge/version.json').version.split('.').map(Number);
  const dir = scratch(t);
  const home = path.join(dir, 'home');
  const registryOptions = { testOnly: true, userHome: home };
  const binding = (name, extra) => JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: `toolkit-test-fixture/${name}`, governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-FX-' }], store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' }, required_checks: [], ...extra });
  const OFF = 'GitHub governance is not on for this repository, and the first controller takeover after it is turned on makes them';
  const cases = [
    { name: 'disabled', state: 'DISABLED', record: repo => support.recordMerged(repo, { home, text: binding('disabled', { governance: 'disabled' }) }), set: `so nothing was changed: ${OFF}`, show: OFF },
    { name: 'undecided', state: 'UNDECIDED', record: repo => support.recordAbsent(repo, { home }), set: `so nothing was changed: ${OFF}`, show: OFF },
    { name: 'too-old', state: 'ERROR', record: repo => support.recordMerged(repo, { home, text: binding('too-old', { min_toolkit: `${major}.${minor + 1}.0` }) }),
      words: 'Toolkit could not read this repository\'s governance here because it needs a newer Toolkit than this computer has: update this computer\'s Toolkit (setup toolkit), then the next controller takeover makes them' },
    { name: 'unavailable', state: 'UNAVAILABLE', record: () => {},
      words: 'Toolkit could not read this repository\'s governance here because GitHub could not be checked: the next controller takeover once it can be checked makes them' },
  ];
  for (const item of cases) {
    const repo = support.makeGoverned(path.join(dir, item.name), item.name, { home, enable: false });
    item.record(repo);
    const state = governance.governanceState(repo, registryOptions);
    assert.equal(state.state, item.state, item.name);
    assert.ok(state.repository_id, 'the repository has an identity, so --here names a file');
    const run = argv => {
      let out = '', err = '';
      const code = settingsModule.main(argv, { stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, environment: {}, now: NOW, cwd: repo, registryOptions });
      return { code, out, err };
    };
    const quote = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const changed = run(['set', '--here', '--live-lanes', '3', '--owner-said', 'three lanes']);
    assert.equal(changed.code, 1, item.name);
    assert.match(changed.err, new RegExp(`^There are no controller settings on this computer yet, ${quote(item.set || `so nothing was changed: ${item.words}`)}\\.$`, 'm'), item.name);
    assert.doesNotMatch(changed.err, /run the controller takeover first/, item.name);
    const shown = run(['show', '--here']);
    assert.equal(shown.code, 0, item.name);
    assert.match(shown.out, new RegExp(`^No controller settings file on this computer yet: ${quote(item.show || item.words)}\\.$`, 'm'), item.name);
    // The values are stated alike, governed or not (an ungoverned takeover runs this same show).
    assert.match(shown.out, /^Controller settings: 9 live lanes \(Toolkit's default\), no stack profile yet for /, item.name);
    if (item.words) assert.doesNotMatch(`${changed.err}${shown.out}`, /governance is not on/, `${item.name}: Toolkit could not tell, so it does not say governance is off`);
    assert.equal(fs.existsSync(settingsModule.localFile(state.repository_id, registryOptions)), false, `${item.name}: nothing is written`);
  }
});

const realWrite = fs.writeFileSync;
const realRename = fs.renameSync;
