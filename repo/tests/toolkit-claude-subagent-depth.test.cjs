'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ClaudeSubagentDepthSetting, SETTING, STATES, LOCK_STALE_MS } = require('../scripts/toolkit-claude-subagent-depth.cjs');
const { canonicalPath } = require('../scripts/toolkit-canonical-path.cjs');
const core = require('../scripts/setup-toolkit-core.cjs');

const RECORD_SCHEMA = 'ai-agent-toolkit.claude-subagent-depth.v2';

// Every case uses a temporary Claude config directory and control root, never the real ones.
function fixture(t, settingsText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-claude-depth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const configDir = path.join(dir, 'claude');
  const controlRoot = path.join(dir, 'control');
  const settingsPath = path.join(configDir, 'settings.json');
  if (settingsText !== undefined) { fs.mkdirSync(configDir, { recursive: true }); fs.writeFileSync(settingsPath, settingsText); }
  const environment = { CLAUDE_CONFIG_DIR: configDir, AI_AGENT_TOOLKIT_CONTROL_ROOT: controlRoot };
  const setting = () => new ClaudeSubagentDepthSetting({ environment });
  const read = () => JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const recordPath = path.join(controlRoot, 'claude-subagent-depth.json');
  return { configDir, controlRoot, settingsPath, recordPath, environment, setting, read };
}

// Toolkit no longer writes the value, so the state an older setup run left is written directly: the settings
// file and the v2 ownership record entry keyed by the canonical settings path. An existing record gains the entry.
function seedEntry(f, settingsFile, { value = '1', createdEnv = true, createdFile = true } = {}) {
  fs.mkdirSync(f.controlRoot, { recursive: true });
  let entries = {};
  try { entries = JSON.parse(fs.readFileSync(f.recordPath, 'utf8')).entries || {}; } catch { /* no record yet */ }
  entries[canonicalPath(settingsFile)] = { settings_path: settingsFile, value, created_env: createdEnv, created_file: createdFile };
  fs.writeFileSync(f.recordPath, `${JSON.stringify({ schema: RECORD_SCHEMA, entries }, null, 2)}\n`);
}

function seedToolkit(f, options = {}, settings = { env: { [SETTING]: '1' } }) {
  fs.mkdirSync(f.configDir, { recursive: true });
  fs.writeFileSync(f.settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
  seedEntry(f, f.settingsPath, options);
}

function recordOf(f) { return JSON.parse(fs.readFileSync(f.recordPath, 'utf8')); }

test('apply holds a lock beside the ownership record: a live lock refuses with nothing changed, a stale one is taken over', t => {
  const f = fixture(t);
  seedToolkit(f);
  const lock = `${f.recordPath}.lock`;
  fs.writeFileSync(lock, '1\n');
  const waiting = new ClaudeSubagentDepthSetting({ environment: f.environment, lockWaitMs: 0 });
  assert.throws(() => waiting.apply('disable'), /Another Toolkit setup run is changing the Claude Code depth setting/);
  assert.deepEqual(f.read(), { env: { [SETTING]: '1' } }, 'nothing changed while another run holds the lock');
  assert.equal(fs.existsSync(f.recordPath), true);
  const old = new Date(Date.now() - LOCK_STALE_MS - 1000);
  fs.utimesSync(lock, old, old);
  assert.equal(waiting.apply('disable').changed, true, 'a lock left by a run that died is taken over');
  assert.equal(fs.existsSync(f.settingsPath), false);
  assert.equal(fs.existsSync(lock), false, 'the lock is released after apply');
});

test('Toolkit no longer sets the value: enable is refused and nothing is written', t => {
  const f = fixture(t);
  assert.equal(f.setting().inspect().state, STATES.DEFAULT);
  assert.throws(() => f.setting().apply('enable'), /Unsupported Claude subagent depth choice: enable/);
  assert.equal(fs.existsSync(f.settingsPath), false);
  assert.equal(fs.existsSync(f.recordPath), false);
  const g = fixture(t);
  seedToolkit(g);
  assert.throws(() => g.setting().apply('enable'), /Unsupported Claude subagent depth choice: enable/);
  assert.deepEqual(g.read(), { env: { [SETTING]: '1' } }, 'a Toolkit value is not touched by a refused choice');
});

test('turning off removes Toolkit\'s value and the file and env object Toolkit created, and the ownership record', t => {
  const f = fixture(t);
  seedToolkit(f, { createdEnv: true, createdFile: true });
  assert.equal(f.setting().inspect().state, STATES.TOOLKIT);
  const off = f.setting().apply('disable');
  assert.equal(off.changed, true);
  assert.equal(off.state, STATES.DEFAULT);
  assert.equal(fs.existsSync(f.settingsPath), false, 'no leftover empty settings file');
  assert.equal(fs.existsSync(f.recordPath), false, 'no leftover ownership record');
  assert.equal(f.setting().apply('disable').changed, false, 'a second run has nothing to do');
});

test('turning off keeps every other setting and env key exactly', t => {
  const original = { model: 'opus', permissions: { allow: ['Read'] }, env: { OTHER: 'x' } };
  const f = fixture(t);
  seedToolkit(f, { createdEnv: false, createdFile: false }, { ...original, env: { OTHER: 'x', [SETTING]: '1' } });
  f.setting().apply('disable');
  assert.deepEqual(f.read(), original);
  // An env object the owner already had stays, even when Toolkit's key was its only entry.
  const g = fixture(t);
  seedToolkit(g, { createdEnv: false, createdFile: false });
  g.setting().apply('disable');
  assert.deepEqual(g.read(), { env: {} });
  // A file the owner already had stays, even when Toolkit created the env object it held.
  const h = fixture(t);
  seedToolkit(h, { createdEnv: true, createdFile: false });
  h.setting().apply('disable');
  assert.deepEqual(h.read(), {});
});

test('a value the owner set by hand is never changed or removed', t => {
  for (const value of ['1', '2']) {
    const text = `${JSON.stringify({ env: { [SETTING]: value } }, null, 2)}\n`;
    const f = fixture(t, text);
    assert.equal(f.setting().inspect().state, STATES.OWNER);
    for (const choice of ['disable', 'keep']) {
      const result = f.setting().apply(choice);
      assert.equal(result.changed, false, `${value} ${choice}`);
      assert.equal(fs.readFileSync(f.settingsPath, 'utf8'), text);
    }
    assert.equal(fs.existsSync(f.recordPath), false);
  }
});

test('a Toolkit value the owner later changed becomes the owner value and survives turning off', t => {
  const f = fixture(t);
  seedToolkit(f);
  fs.writeFileSync(f.settingsPath, `${JSON.stringify({ env: { [SETTING]: '3' } })}\n`);
  assert.equal(f.setting().inspect().state, STATES.OWNER);
  const off = f.setting().apply('disable');
  assert.equal(off.status, 'owner-value-kept');
  assert.deepEqual(f.read(), { env: { [SETTING]: '3' } });
  assert.equal(fs.existsSync(f.recordPath), false, 'stale ownership record is dropped');
});

test('unreadable settings are held unchanged, and keep never writes', t => {
  for (const text of ['{ not json', '[]', '{"env": "x"}']) {
    const f = fixture(t, text);
    const result = f.setting().apply('disable');
    assert.equal(result.status, 'held', text);
    assert.equal(fs.readFileSync(f.settingsPath, 'utf8'), text);
  }
  const f = fixture(t);
  assert.equal(f.setting().apply('keep').changed, false);
  assert.equal(fs.existsSync(f.settingsPath), false);
  assert.throws(() => f.setting().apply('maybe'), /Unsupported Claude subagent depth choice/);
});

test('settings or an ownership record that could not be read are marked unread, and missing ones are not', t => {
  assert.equal(fixture(t).setting().inspect().unread, undefined, 'nothing there is an answer');
  assert.equal(fixture(t, '{ not json').setting().inspect().unread, true);
  const f = fixture(t, JSON.stringify({ env: { [SETTING]: '1' } }));
  assert.equal(f.setting().inspect().unread, undefined);
  fs.mkdirSync(f.recordPath, { recursive: true }); // a folder cannot be read as a file
  assert.equal(f.setting().inspect().unread, true, 'whose value it is stays unknown');
  fs.rmdirSync(f.recordPath);
  for (const damaged of ['{ "schema": "ai-agent-to', '{"schema":"other"}\n', `{"schema":"${RECORD_SCHEMA}"}\n`]) {
    fs.writeFileSync(f.recordPath, damaged);
    assert.equal(f.setting().inspect().unread, true, `a damaged record is not "no record": ${damaged}`);
  }
});

// The plan's depth configuration matrix: what turning off does for each state of the settings file and record.
const MATRIX = [
  {
    row: 'a: settings 1 and record 1 -> key removed, other env keys untouched, record gone',
    settings: { model: 'opus', env: { OTHER: 'x', [SETTING]: '1' } },
    record: { value: '1', createdEnv: false, createdFile: false },
    expect: { status: 'claude-default', changed: true, settings: { model: 'opus', env: { OTHER: 'x' } }, record: false },
  },
  {
    row: 'b: settings 1, no record -> kept, reported as owner-value',
    settings: { env: { [SETTING]: '1' } },
    expect: { status: 'owner-value-kept', state: STATES.OWNER, changed: false, settings: { env: { [SETTING]: '1' } }, record: false },
  },
  {
    row: 'c: settings 2 with a record for 1 -> kept, record removed',
    settings: { env: { [SETTING]: '2' } },
    record: { value: '1' },
    expect: { status: 'owner-value-kept', state: STATES.OWNER, changed: false, settings: { env: { [SETTING]: '2' } }, record: false },
  },
  {
    row: 'c2: settings 3 with a record for 3 on another settings file -> kept as owner value',
    settings: { env: { [SETTING]: '3' } },
    otherRecordOnly: true,
    expect: { status: 'owner-value-kept', state: STATES.OWNER, changed: false, settings: { env: { [SETTING]: '3' } }, record: true },
  },
  {
    row: 'd: key absent, record 1 -> record removed, settings unchanged',
    settings: { model: 'opus', env: { OTHER: 'x' } },
    record: { value: '1' },
    expect: { status: 'claude-default', changed: false, settings: { model: 'opus', env: { OTHER: 'x' } }, record: false },
  },
  {
    row: 'e1: settings invalid JSON with a record -> held, nothing written',
    settingsText: '{ not json',
    record: { value: '1' },
    expect: { status: 'held', state: STATES.UNREADABLE, changed: false, text: '{ not json', record: true },
  },
  {
    row: 'e2: settings not an object -> held, nothing written',
    settingsText: '[]',
    expect: { status: 'held', state: STATES.UNREADABLE, changed: false, text: '[]', record: false },
  },
  {
    row: 'e3: settings file unreadable (a folder) -> held, nothing written',
    unreadableFolder: true,
    record: { value: '1' },
    expect: { status: 'held', state: STATES.UNREADABLE, changed: false, record: true },
  },
  {
    row: 'f: key absent, no record -> nothing to do',
    settings: { env: { OTHER: 'x' } },
    expect: { status: 'claude-default', changed: false, settings: { env: { OTHER: 'x' } }, record: false },
  },
  {
    row: 'f2: no settings file, no record -> nothing to do and nothing created',
    expect: { status: 'claude-default', changed: false, noSettingsFile: true, record: false },
  },
];

for (const row of MATRIX) {
  test(`depth matrix ${row.row}`, t => {
    const f = fixture(t);
    let before;
    if (row.unreadableFolder) fs.mkdirSync(f.settingsPath, { recursive: true });
    else if (row.settingsText !== undefined) { fs.mkdirSync(f.configDir, { recursive: true }); fs.writeFileSync(f.settingsPath, row.settingsText); }
    else if (row.settings) { fs.mkdirSync(f.configDir, { recursive: true }); fs.writeFileSync(f.settingsPath, `${JSON.stringify(row.settings, null, 2)}\n`); }
    if (row.record) seedEntry(f, f.settingsPath, row.record);
    if (row.otherRecordOnly) seedEntry(f, path.join(path.dirname(f.configDir), 'elsewhere', 'settings.json'), { value: '3' });
    before = fs.existsSync(f.recordPath) ? fs.readFileSync(f.recordPath, 'utf8') : null;
    const settingsBefore = !row.unreadableFolder && fs.existsSync(f.settingsPath) ? fs.readFileSync(f.settingsPath, 'utf8') : null;

    const result = f.setting().apply('disable');
    assert.equal(result.status, row.expect.status);
    assert.equal(result.changed, row.expect.changed);
    if (row.expect.state) assert.equal(result.state, row.expect.state);
    if (row.expect.settings) assert.deepEqual(f.read(), row.expect.settings);
    if (row.expect.text !== undefined) assert.equal(fs.readFileSync(f.settingsPath, 'utf8'), row.expect.text);
    if (row.expect.noSettingsFile) assert.equal(fs.existsSync(f.settingsPath), false);
    if (row.expect.status !== 'held' && row.expect.changed === false && settingsBefore !== null) {
      assert.equal(fs.readFileSync(f.settingsPath, 'utf8'), settingsBefore, 'settings bytes unchanged');
    }
    assert.equal(fs.existsSync(f.recordPath), row.expect.record, 'ownership record presence');
    if (row.expect.status === 'held' && before !== null) assert.equal(fs.readFileSync(f.recordPath, 'utf8'), before, 'record untouched when held');
  });
}

test('two config folders sharing one control root keep separate entries; turning one off leaves the other', t => {
  const f = fixture(t);
  const otherDir = path.join(path.dirname(f.configDir), 'claude-second');
  const otherSettings = path.join(otherDir, 'settings.json');
  const other = new ClaudeSubagentDepthSetting({ environment: { CLAUDE_CONFIG_DIR: otherDir, AI_AGENT_TOOLKIT_CONTROL_ROOT: f.controlRoot } });
  seedToolkit(f);
  fs.mkdirSync(otherDir, { recursive: true });
  fs.writeFileSync(otherSettings, `${JSON.stringify({ env: { [SETTING]: '1' } }, null, 2)}\n`);
  seedEntry(f, otherSettings);
  assert.equal(f.setting().inspect().state, STATES.TOOLKIT);
  assert.equal(other.inspect().state, STATES.TOOLKIT);
  assert.equal(Object.keys(recordOf(f).entries).length, 2);
  assert.equal(f.setting().apply('disable').changed, true);
  assert.equal(fs.existsSync(f.settingsPath), false, 'the first folder held only Toolkit\'s key');
  assert.equal(other.inspect().state, STATES.TOOLKIT, 'the second folder keeps its entry');
  assert.deepEqual(Object.keys(recordOf(f).entries), [canonicalPath(otherSettings)]);
  assert.equal(other.apply('disable').changed, true);
  assert.equal(fs.existsSync(otherSettings), false);
  assert.equal(fs.existsSync(f.recordPath), false, 'no entries left, so the record file is removed');
});

test('the same config folder spelled in another case on Windows keeps its ownership', t => {
  if (process.platform !== 'win32') { t.skip('Windows paths are case-folded'); return; }
  const f = fixture(t);
  seedToolkit(f);
  const upper = new ClaudeSubagentDepthSetting({ environment: { CLAUDE_CONFIG_DIR: f.configDir.toUpperCase(), AI_AGENT_TOOLKIT_CONTROL_ROOT: f.controlRoot } });
  assert.equal(upper.inspect().state, STATES.TOOLKIT);
  assert.equal(upper.apply('disable').changed, true);
  assert.equal(fs.existsSync(f.settingsPath), false);
  assert.equal(fs.existsSync(f.recordPath), false);
});

test('a manual removal followed by keep drops the stale entry, so an identical later value stays the owner\'s', t => {
  const f = fixture(t);
  seedToolkit(f);
  fs.writeFileSync(f.settingsPath, `${JSON.stringify({ env: {} }, null, 2)}\n`);
  assert.equal(f.setting().apply('keep').changed, false);
  assert.equal(fs.existsSync(f.recordPath), false, 'stale entry dropped');
  const manual = `${JSON.stringify({ env: { [SETTING]: '1' } }, null, 2)}\n`;
  fs.writeFileSync(f.settingsPath, manual);
  assert.equal(f.setting().inspect().state, STATES.OWNER);
  assert.equal(f.setting().apply('disable').status, 'owner-value-kept');
  assert.equal(fs.readFileSync(f.settingsPath, 'utf8'), manual);
});

test('a record in a superseded schema is not read, so the value it named reads as an owner value and is never removed', t => {
  const text = `${JSON.stringify({ env: { [SETTING]: '1' } }, null, 2)}
`;
  const f = fixture(t, text);
  fs.mkdirSync(f.controlRoot, { recursive: true });
  const old = `${JSON.stringify({ schema: 'ai-agent-toolkit.claude-subagent-depth.v1', settings_path: f.settingsPath, value: '1', created_env: true, created_file: true })}
`;
  fs.writeFileSync(f.recordPath, old);
  assert.equal(f.setting().inspect().state, STATES.OWNER);
  assert.equal(f.setting().apply('disable').status, 'owner-value-kept');
  assert.equal(fs.readFileSync(f.settingsPath, 'utf8'), text);
});

const ROOT_ONLY_LABEL = 'Every launch passes the cost check; gate runs start only helpers cheaper than the lead.';

test('the topology question no longer carries a depth: every answer retires Toolkit\'s old value and leaves an owner value', t => {
  // Toolkit's old value is still set, so root-only is not already in place and Keep current is offered.
  const claudeState = { ...baseState(), agentProfile: { supported: true, topology: 'root-only' }, claudeSubagentDepth: { state: STATES.TOOLKIT, value: '1' } };
  const claude = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'claude-code']), claudeState);
  assert.equal(claude.some(row => /subagent ?depth|one-layer/i.test(row.key) || row.id === 'claude-one-layer-subagents'), false, 'no separate depth question');
  const topology = claude.find(row => row.key === 'claudeTopology');
  assert.equal(topology.presentation.question_ref, '2.1');
  assert.deepEqual(topology.choices.map(choice => choice.value), ['keep', 'root-only', 'broader-native']);
  assert.equal(topology.recommended, 'root-only');
  assert.equal(topology.choices.find(choice => choice.value === 'root-only').label, ROOT_ONLY_LABEL);
  assert.equal(topology.recommended_outcome, ROOT_ONLY_LABEL);
  assert.match(topology.whatThisControls, /Toolkit no longer sets `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`, and setup removes the value it set before/);
  assert.match(topology.current, /still hold Toolkit's old CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1; Toolkit no longer sets it, and setup removes it/);
  assert.equal(topology.current_short, 'Gates: cheaper helpers only; elsewhere every launch cost-checked (Toolkit\'s old limit of 1 still set)');
  assert.throws(() => core.parseArgs(['--claude-one-layer-subagents', 'enable']), /Unknown argument/);

  // With no Toolkit value left, root-only is already in place and Keep current folds into it.
  const settled = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'claude-code']), { ...claudeState, claudeSubagentDepth: { state: STATES.DEFAULT } });
  const settledTopology = settled.find(row => row.key === 'claudeTopology');
  assert.deepEqual(settledTopology.choices.map(choice => choice.value), ['root-only', 'broader-native']);
  assert.equal(settledTopology.current_short, 'Gates: cheaper helpers only; elsewhere every launch cost-checked');

  // The plan retires the value whatever the answer and never lists a step that sets it.
  const planned = core.plannedQuestionBank(core.parseArgs(['--plan', '--host', 'claude-code', '--yes-recommended']), claudeState);
  const plan = core.setupPlan(planned.args);
  assert.equal(plan.preferences.claude_subagent_depth, 'disable');
  const commands = plan.steps.flatMap(step => step.commands || []);
  assert.equal(commands.some(command => /CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH = "1"/.test(command)), false, 'no step sets the value');
  assert.equal(commands.some(command => /remove env\.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH from the Claude Code user settings only if Toolkit set it/.test(command)), true);

  const answered = (topologyAnswer, profile = { supported: true, topology: 'root-only' }) => {
    const args = core.parseArgs(['--execute', '--host', 'claude-code', ...(topologyAnswer ? ['--claude-topology', topologyAnswer] : [])]);
    core.resolveClaudeTopology(args, { agentProfile: profile });
    // A second resolution (as applyHostDelegationControl does) must not change the recorded effect.
    core.resolveClaudeTopology(args, { agentProfile: profile });
    return args;
  };
  for (const [answer, profile] of [['root-only'], ['broader-native'], ['keep'], [''], ['keep', { supported: false, topology: 'root-only' }]]) {
    assert.equal(answered(answer, profile).claudeSubagentDepthChoice, 'disable', `${answer || 'no answer'} retires Toolkit's value`);
    const f = fixture(t);
    seedToolkit(f);
    assert.equal(core.applyClaudeSubagentDepth(answered(answer, profile), f.setting()).changed, true, answer);
    assert.equal(fs.existsSync(f.settingsPath), false, `${answer || 'no answer'} removed Toolkit's value and its file`);
    // A second run finds nothing left to remove.
    assert.equal(core.applyClaudeSubagentDepth(answered(answer, profile), f.setting()).changed, false);
    // An owner value stays under every answer.
    const g = fixture(t, `${JSON.stringify({ env: { [SETTING]: '2' } })}\n`);
    assert.equal(core.applyClaudeSubagentDepth(answered(answer, profile), g.setting()).status, 'owner-value-kept');
    assert.deepEqual(g.read(), { env: { [SETTING]: '2' } });
  }
  // With no explicit choice at all, the default also retires it.
  const h = fixture(t);
  seedToolkit(h);
  assert.equal(core.applyClaudeSubagentDepth({}, h.setting()).changed, true);
});

test('the short current state names the depth value only when one is still set', () => {
  const state = depth => core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'claude-code']), { ...baseState(), agentProfile: { supported: true, topology: 'root-only' }, claudeSubagentDepth: depth })
    .find(row => row.key === 'claudeTopology').current_short;
  assert.equal(state({ state: STATES.OWNER, value: '2' }), 'Gates: cheaper helpers only; elsewhere every launch cost-checked (your Claude Code limit: 2)');
  assert.equal(state({ state: STATES.UNREADABLE, detail: 'x' }), 'Gates: cheaper helpers only; elsewhere every launch cost-checked (Claude Code settings unreadable)');
  assert.equal(state({ state: STATES.DEFAULT }), 'Gates: cheaper helpers only; elsewhere every launch cost-checked');
  const broader = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'claude-code']), { ...baseState(), agentProfile: { supported: true, topology: 'broader-native' }, claudeSubagentDepth: { state: STATES.DEFAULT } })
    .find(row => row.key === 'claudeTopology').current_short;
  assert.equal(broader, 'Gates: cheaper helpers only; elsewhere subagents follow Claude Code');
});

function baseState() {
  return {
    managed: { currentPath: '', selectedPath: '', defaultPath: '', exists: false, git: false, dirty: false, branch: '', remote: '' },
    audit: { repo_auto_update: {}, targets: {} },
    runtime: { runtime: 'unknown' },
    delegation: { status: 'unsupported' },
    nativePlugin: { status: 'fresh' },
  };
}

// A damaged record was silent at every start and setup left it as it was.
const DEPTH_DAMAGES = [
  ['cut off after its entry', (file) => { const text = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, text.slice(0, text.lastIndexOf('}') - 3)); }, true],
  ['cut off inside its entry', (file) => { const text = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, text.slice(0, text.indexOf('"value"'))); }, false],
  ['a folder in its place', (file) => { fs.rmSync(file); fs.mkdirSync(file); }, false],
];
for (const [how, damage, entryLeft] of DEPTH_DAMAGES) {
  test(`setup rebuilds a damaged ownership record and removes only a value it still names: ${how}`, t => {
    const f = fixture(t);
    seedToolkit(f);
    damage(f.recordPath);
    assert.equal(f.setting().inspect().record_trouble, "Toolkit's record of that setting is damaged");
    const result = f.setting().apply('disable');
    assert.equal(result.record_rebuilt, true);
    assert.equal(result.status, entryLeft ? 'claude-default' : 'owner-value-kept');
    assert.equal(fs.existsSync(f.settingsPath), !entryLeft, 'a value no whole entry names is kept');
    assert.equal(fs.existsSync(f.recordPath), false);
    assert.equal(fs.readdirSync(path.join(f.controlRoot, 'backups', 'damaged-records')).length, 1, 'the damaged record is kept');
    const after = f.setting().inspect();
    assert.deepEqual([after.unread, after.record_trouble], [undefined, undefined]);
  });
}

test('an ownership record another program holds stops setup from changing the setting, and is never set aside', t => {
  const f = fixture(t);
  seedToolkit(f);
  const [settings, record] = [fs.readFileSync(f.settingsPath, 'utf8'), fs.readFileSync(f.recordPath, 'utf8')];
  const real = fs.readFileSync;
  t.after(() => { fs.readFileSync = real; });
  fs.readFileSync = (file, ...rest) => { if (file === f.recordPath) throw Object.assign(new Error('held'), { code: 'EACCES' }); return real(file, ...rest); };
  const results = ['disable', 'keep'].map(choice => f.setting().apply(choice));
  fs.readFileSync = real;
  for (const result of results) assert.deepEqual([result.status, result.changed, result.detail], ['held', false, "Toolkit's record of that setting cannot be read (file error EACCES)."]);
  assert.equal(fs.readFileSync(f.settingsPath, 'utf8'), settings);
  assert.equal(fs.readFileSync(f.recordPath, 'utf8'), record);
});
