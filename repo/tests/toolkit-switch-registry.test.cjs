'use strict';

// The switch registry (repo/contracts/toolkit-switches.json) sorts every Toolkit setting into an owner
// choice, MANDATORY with governance, a listed exception or not a switch. The failure this prevents: a
// release added a programme file key or a setup row nobody was asked about or shown (setup wrote
// dependency_updates as off silently, and never wrote the tidy-up keys, so SQAG kept 19 finished tasks).
// It reads the real sources (the computer's bridge state keys and the keys only a version 1 programme
// file has included) and fails when one has no entry, when an entry names a question, step or
// row the code no longer has, when an exception has no reason, when a MANDATORY item nobody is asked
// about or shown is neither silent nor gives its reason, when a programme file value list changes without
// its entry, or when the silent list grows. It lives in repo/tests, so governed repositories
// never carry it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const REGISTRY = path.join(ROOT, 'repo/contracts/toolkit-switches.json');
const SCHEMA = path.join(ROOT, 'repo/contracts/programme-state/binding-v2.schema.json');
const SCHEMA_V1 = path.join(ROOT, 'repo/contracts/programme-state/binding-v1.schema.json');

// Silent today: settings nobody chose and nobody is shown. Entries may leave this list as slices land,
// never join it.
const FROZEN_SILENT = Object.freeze(['finished-task-tidy-up', 'dependabot-auto-merge', 'dependabot-actions', 'state-branch', 'projection']);
const KINDS = Object.freeze(['owner-choice', 'mandatory', 'exception', 'not-a-switch']);
const SIDES = Object.freeze({ repository: 'repositories', computer: 'computers' });
// The only places an entry may say it is asked or shown, each with the source that must hold the name.
// A new asking or showing place adds its field here, with its existence check, in the same change.
const ASKED = Object.freeze({
  journey_step: { source: 'journey', missing: name => `asked at setup step "${name}", which does not exist` },
  setup_bank: { source: 'bank', missing: name => `asked in setup bank row "${name}", which does not exist` },
});
const SHOWN = Object.freeze({
  summary_row: { source: 'rows', missing: name => `shown in governance row "${name}", which does not exist` },
});

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// Every leaf of the programme file schema, `name[]` marking each item of a list of objects, with its
// value list (enum, a const as a list of one, or a list's item enum) where it has one.
function bindingLeaves(schema) {
  const leaves = new Map();
  const walk = (node, prefix) => {
    for (const [name, child] of Object.entries(node.properties || {})) {
      const key = prefix ? `${prefix}.${name}` : name;
      if (child.properties) walk(child, key);
      else if (child.type === 'array' && child.items?.properties) walk(child.items, `${key}[]`);
      else leaves.set(key, child.enum ? [...child.enum] : child.const !== undefined ? [child.const] : child.items?.enum ? [...child.items.enum] : null);
    }
  };
  walk(schema, '');
  return leaves;
}

// The setup question bank's row ids for each app, over a fresh and an uninstalled computer.
function bankRowsByApp() {
  const core = require('../scripts/setup-toolkit-core.cjs');
  const fixture = core.documentationFixtureState();
  const removed = { ...fixture,
    managed: { ...fixture.managed, exists: false, git: false },
    audit: { ...fixture.audit, repo_auto_update: { enabled: false }, codex_plugin_auto_refresh_enabled: false },
    codexInstall: { ...fixture.codexInstall, plugin: 'missing', versions: [], version: null, hooks: { status: 'read', entries: [] } } };
  // A fixed agent profile, so no file outside the checkout is read.
  const profile = { agentProfile: { supported: true, topology: 'root-only' } };
  const byApp = {};
  for (const host of ['codex', 'claude-code']) {
    byApp[host] = new Set();
    for (const state of [fixture, removed]) for (const spec of core.setupQuestionSpecs(core.parseArgs(['--execute', '--host', host]), { ...state, ...profile })) byApp[host].add(spec.id);
  }
  return byApp;
}

// The setup question bank's row ids, over both apps.
function bankRows(byApp = bankRowsByApp()) {
  return new Set(Object.values(byApp).flatMap(ids => [...ids]));
}

// The settings the controller settings file holds, as its reader lists them (the SETTINGS constant in
// toolkit-controller-settings.cjs, which the reader checks every saved file against).
function controllerSettings() {
  const source = fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-controller-settings.cjs'), 'utf8');
  const list = /^const SETTINGS = Object\.freeze\(\[([^\]]*)\]\);/m.exec(source);
  assert.ok(list, 'toolkit-controller-settings.cjs no longer lists SETTINGS in one line');
  return new Set([...list[1].matchAll(/'([a-z_]+)'/g)].map(match => match[1]));
}

// The keys of the computer's Toolkit state file (the hub's state.json), as the bridge writes a fresh one.
function bridgeKeys() {
  return new Set(Object.keys(require('../scripts/toolkit-local-bridge.cjs').defaultState()));
}

// What the code has that the registry must cover.
function sources() {
  const byApp = bankRowsByApp();
  const binding = bindingLeaves(read(SCHEMA));
  return {
    binding,
    // Keys a version 1 programme file has and version 2 does not: still read, so still listed.
    bindingV1: new Set([...bindingLeaves(read(SCHEMA_V1)).keys()].filter(name => !binding.has(name))),
    bridge: bridgeKeys(),
    bank: bankRows(byApp),
    bankByApp: byApp,
    claude: require('../scripts/toolkit-claude-user-settings.cjs').SETTINGS.map(spec => spec.id),
    controller: controllerSettings(),
    journey: new Set(require('../scripts/toolkit-governance-journey.cjs').STEPS.map(step => step.key)),
    rows: new Set(Object.keys(require('../scripts/toolkit-governance-summary.cjs').DOES)),
  };
}

// Checks one entry's asked or shown places against the code, notes each name in seen, and returns how
// many it names.
function places(entry, field, known, have, seen, out) {
  const value = entry[field];
  if (value === undefined) return 0;
  if (!value || typeof value !== 'object' || Array.isArray(value)) { out.push(`${entry.id}: ${field} is not an object`); return 0; }
  let named = 0;
  for (const [name, list] of Object.entries(value)) {
    const place = known[name];
    if (!place) { out.push(`${entry.id}: ${field} by unknown field "${name}"`); continue; }
    for (const item of [].concat(list)) {
      named += 1;
      seen[place.source].add(item);
      if (!have[place.source].has(item)) out.push(`${entry.id}: ${place.missing(item)}`);
    }
  }
  return named;
}

// Every gap between the registry and the code, one line each.
function gaps(registry, have) {
  const out = [];
  const seen = { journey: new Set(), bank: new Set(), rows: new Set() };
  const entries = registry.switches || [];
  const ids = new Set();
  const covered = new Map();
  for (const entry of entries) {
    const id = entry.id;
    if (ids.has(id)) out.push(`${id}: listed twice`);
    ids.add(id);
    if (!KINDS.includes(entry.kind)) out.push(`${id}: kind "${entry.kind}" is not one of ${KINDS.join(', ')}`);
    if (!SIDES[entry.side]) out.push(`${id}: side "${entry.side}" is not repository or computer`);
    if (typeof entry.what !== 'string' || !entry.what.trim()) out.push(`${id}: says not what it is`);
    if (['exception', 'not-a-switch'].includes(entry.kind) && (typeof entry.reason !== 'string' || !entry.reason.trim())) out.push(`${id}: ${entry.kind} has no reason`);
    if (['owner-choice', 'mandatory'].includes(entry.kind)) {
      const route = registry.catch_up?.[entry.catch_up];
      if (!route) out.push(`${id}: catch-up path "${entry.catch_up}" is not listed`);
      else if (!route.covers.includes(SIDES[entry.side])) out.push(`${id}: catch-up path "${entry.catch_up}" does not cover ${SIDES[entry.side]}`);
    }
    if (entry.kind === 'mandatory' && typeof entry.changeable !== 'boolean') out.push(`${id}: mandatory without changeable true or false`);
    // A MANDATORY item no setup question asks and no governance row shows is on the silent list (to be
    // emptied) or says in its reason why it needs neither, so a new quiet item cannot slip in unsaid.
    if (entry.kind === 'mandatory' && entry.asked === undefined && entry.shown === undefined && !(registry.silent || []).includes(id)
      && (typeof entry.reason !== 'string' || !entry.reason.trim())) out.push(`${id}: mandatory, neither asked nor shown, is not on the silent list and gives no reason`);
    const asked = places(entry, 'asked', ASKED, have, seen, out);
    if (entry.kind === 'owner-choice' && !asked) out.push(`${id}: owner choice not asked anywhere`);
    else if (entry.asked !== undefined && !asked) out.push(`${id}: asked names no question`);
    if (entry.shown !== undefined && !places(entry, 'shown', SHOWN, have, seen, out)) out.push(`${id}: shown names no row`);
    // A setup bank row lists the apps whose setup asks it: the bridge counts a newer release's row for
    // those apps only, so a row one app's setup never asks is never named or cleared in the other.
    const bankRow = entry.asked?.setup_bank;
    if (have.bank.has(bankRow)) {
      const apps = Object.keys(have.bankByApp).filter(app => have.bankByApp[app].has(bankRow));
      if (JSON.stringify(entry.setup_apps) !== JSON.stringify(apps)) out.push(`${id}: setup_apps is ${JSON.stringify(entry.setup_apps)}, setup asks it in ${JSON.stringify(apps)}`);
    }
    if (!Array.isArray(entry.keys)) { out.push(`${id}: keys is not a list`); continue; }
    for (const key of entry.keys) {
      if (covered.has(key)) out.push(`${key}: in both ${covered.get(key)} and ${id}`);
      covered.set(key, id);
      const [source, name] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
      const exists = source === 'binding' ? have.binding.has(name) : source === 'binding-v1' ? have.bindingV1.has(name) : source === 'bank' ? have.bank.has(name)
        : source === 'controller' ? have.controller.has(name) : source === 'bridge' ? have.bridge.has(name) : null;
      if (exists === null) out.push(`${id}: key ${key} has no known prefix`);
      else if (!exists) out.push(`${id}: key ${key} no longer exists`);
    }
  }
  for (const [name, values] of have.binding) {
    const key = `binding:${name}`;
    if (!covered.has(key)) { out.push(`programme file key ${name} has no entry`); continue; }
    const entry = entries.find(item => item.id === covered.get(key));
    const listed = entry.values?.[key] || null;
    if (JSON.stringify(listed) !== JSON.stringify(values)) out.push(`programme file key ${name} has values ${JSON.stringify(values)}, its entry ${entry.id} lists ${JSON.stringify(listed)}`);
  }
  for (const id of have.bank) if (!covered.has(`bank:${id}`)) out.push(`setup bank row ${id} has no entry`);
  for (const id of have.claude) if (!have.bank.has(`claude-setting-${id}`)) out.push(`Claude Code setting ${id} has no setup bank row`);
  for (const name of have.controller) if (!covered.has(`controller:${name}`)) out.push(`controller setting ${name} has no entry`);
  for (const name of have.bindingV1) if (!covered.has(`binding-v1:${name}`)) out.push(`version 1 programme file key ${name} has no entry`);
  for (const name of have.bridge) if (!covered.has(`bridge:${name}`)) out.push(`computer state key ${name} has no entry`);
  // Setup steps that ask nothing and governance rows that show no setting carry their reason instead.
  for (const [list, source, words] of [['action_steps', 'journey', 'setup step'], ['report_rows', 'rows', 'governance row']]) {
    for (const [name, reason] of Object.entries(registry[list] || {})) {
      if (!have[source].has(name)) out.push(`${list} names ${words} ${name}, which does not exist`);
      if (typeof reason !== 'string' || !reason.trim()) out.push(`${list} ${name} has no reason`);
      seen[source].add(name);
    }
    for (const name of have[source]) if (!seen[source].has(name)) out.push(`${words} ${name} has no entry`);
  }
  // The silent list only shrinks: it equals FROZEN_SILENT, so a slice that empties an entry shrinks both.
  const silent = registry.silent || [];
  for (const [index, id] of silent.entries()) {
    if (silent.indexOf(id) !== index) out.push(`silent ${id} listed twice`);
    if (!ids.has(id)) out.push(`silent ${id} is not an entry`);
    if (!FROZEN_SILENT.includes(id)) out.push(`silent list grew: ${id}`);
  }
  for (const id of FROZEN_SILENT) if (!silent.includes(id)) out.push(`silent ${id} left the registry's list only: take it out of FROZEN_SILENT too`);
  const names = registry.setup_app_names || {};
  if (JSON.stringify(Object.keys(names)) !== JSON.stringify(Object.keys(have.bankByApp)) || !Object.values(names).every(name => typeof name === 'string' && name.trim())) {
    out.push(`setup_app_names lists ${JSON.stringify(Object.keys(names))}, setup has ${JSON.stringify(Object.keys(have.bankByApp))}, each with a name`);
  }
  // Each setup app's plugin sync source, one each, all among the bridge's own sync sources.
  const sources = registry.setup_app_sync_sources || {};
  const bridgeSources = require('../scripts/toolkit-local-bridge.cjs').SYNC_SOURCES;
  if (JSON.stringify(Object.keys(sources).sort()) !== JSON.stringify(Object.keys(have.bankByApp).sort())
    || !Object.values(sources).every(source => bridgeSources.includes(source))
    || new Set(Object.values(sources)).size !== Object.keys(sources).length) {
    out.push(`setup_app_sync_sources lists ${JSON.stringify(sources)}: one bridge sync source for each app whose setup asks rows`);
  }
  return out;
}

const fresh = () => read(REGISTRY);
const entry = (registry, id) => registry.switches.find(item => item.id === id);

test('every programme file key, setup row, Claude Code setting and controller setting has a registry entry, and every entry names what exists', () => {
  const registry = fresh();
  assert.equal(registry.schema, 'toolkit.switches.v1');
  assert.deepEqual(gaps(registry, sources()), []);
});

test('a programme file key added to the schema without an entry fails, naming it', () => {
  const have = sources();
  have.binding.set('new_switch.mode', ['a', 'b']);
  assert.deepEqual(gaps(fresh(), have), ['programme file key new_switch.mode has no entry']);
});

test('a value added to a programme file key without its entry fails', () => {
  const have = sources();
  have.binding.set('task_prs.auto_merge', ['off', 'after-gates', 'always']);
  assert.deepEqual(gaps(fresh(), have), ['programme file key task_prs.auto_merge has values ["off","after-gates","always"], its entry auto-merge lists ["off","after-gates"]']);
});

test('an owner choice asked at a setup step or bank row that does not exist fails', () => {
  const registry = fresh();
  for (const id of ['auto-merge', 'always-ask-list']) entry(registry, id).asked = { journey_step: 'auto-merge-gone' };
  entry(registry, 'update-source').asked = { setup_bank: 'update-source-gone' };
  delete entry(registry, 'update-reports').asked;
  assert.deepEqual(gaps(registry, sources()).sort(), [
    'always-ask-list: asked at setup step "auto-merge-gone", which does not exist',
    'auto-merge: asked at setup step "auto-merge-gone", which does not exist',
    'setup step auto-merge has no entry',
    'update-reports: owner choice not asked anywhere',
    'update-source: asked in setup bank row "update-source-gone", which does not exist',
  ]);
});

test('a shown MANDATORY item with no governance row fails', () => {
  const have = sources();
  have.rows.delete('store');
  assert.deepEqual(gaps(fresh(), have), ['evidence-store: shown in governance row "store", which does not exist']);
});

test('a MANDATORY item neither asked nor shown fails unless it is on the silent list or gives a reason', () => {
  const registry = fresh();
  delete entry(registry, 'governed-rules').reason;
  entry(registry, 'min-toolkit').reason = ' ';
  // A silent one needs no reason, and an asked or shown one needs none either.
  delete entry(registry, 'projection').reason;
  delete entry(registry, 'parent-issue').reason;
  assert.deepEqual(gaps(registry, sources()), [
    'min-toolkit: mandatory, neither asked nor shown, is not on the silent list and gives no reason',
    'governed-rules: mandatory, neither asked nor shown, is not on the silent list and gives no reason',
  ]);
  delete entry(registry, 'live-lanes').shown;
  assert.ok(gaps(registry, sources()).includes('live-lanes: mandatory, neither asked nor shown, is not on the silent list and gives no reason'), 'a row taken away needs a reason');
});

test('an exception or not-a-switch with no reason fails', () => {
  const registry = fresh();
  entry(registry, 'toolkit-ref').reason = ' ';
  delete entry(registry, 'placement').reason;
  assert.deepEqual(gaps(registry, sources()), ['toolkit-ref: exception has no reason', 'placement: not-a-switch has no reason']);
});

// The bridge flags that turn a computer state key to different values: read from the bridge's own
// argument parser (flag -> args property) and its requested-state writes (args property -> key = value).
function bridgeKeyFlags() {
  const source = fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-local-bridge.cjs'), 'utf8');
  const flagOf = new Map([...source.matchAll(/arg === '(--[a-z-]+)'\) args\.(\w+) = true;/g)].map(([, flag, prop]) => [prop, flag]));
  const byKey = new Map();
  for (const [, prop, key, value] of source.matchAll(/if \(args\.(\w+)\) next\.(\w+) = (true|false);/g)) {
    assert.ok(flagOf.has(prop), `args.${prop} has a flag`);
    if (!byKey.has(key)) byKey.set(key, new Map());
    byKey.get(key).set(flagOf.get(prop), value);
  }
  return new Map([...byKey].filter(([, flags]) => new Set(flags.values()).size > 1));
}

test('an exception or not-a-switch whose bridge key a flag turns on or off names that flag', () => {
  const flags = bridgeKeyFlags();
  assert.ok(flags.has('auto_sync_enabled'), 'the reader finds the auto-sync flags');
  const missing = [];
  for (const item of fresh().switches) {
    if (!['exception', 'not-a-switch'].includes(item.kind)) continue;
    for (const key of item.keys || []) {
      const named = flags.get(key.replace(/^bridge:/, ''));
      if (!key.startsWith('bridge:') || !named) continue;
      for (const flag of named.keys()) if (!String(item.reason).includes(flag)) missing.push(`${item.id}: ${key} is set by ${flag}, which its reason does not name`);
    }
  }
  assert.deepEqual(missing, []);
});

test('the silent list can only shrink, and only with the test list, so an id never comes back', () => {
  const registry = fresh();
  registry.silent = [...registry.silent, 'live-lanes'];
  assert.deepEqual(gaps(registry, sources()), ['silent list grew: live-lanes']);
  registry.silent = registry.silent.filter(id => !['live-lanes', 'projection'].includes(id));
  // Leaving the list, it also needs a question, a row or a reason.
  assert.deepEqual(gaps(registry, sources()), ['projection: mandatory, neither asked nor shown, is not on the silent list and gives no reason',
    "silent projection left the registry's list only: take it out of FROZEN_SILENT too"]);
  registry.silent = [...fresh().silent, 'state-branch'];
  assert.deepEqual(gaps(registry, sources()), ['silent state-branch listed twice']);
  assert.deepEqual(registry.silent.filter((id, index) => registry.silent.indexOf(id) === index), FROZEN_SILENT);
});

test('an entry asked or shown by a field the test does not check, or naming nothing, fails', () => {
  const registry = fresh();
  entry(registry, 'update-reports').asked = {};
  entry(registry, 'governance').asked = { governance_card: 'nowhere' };
  entry(registry, 'github-app').shown = { table_row: 'nowhere' };
  entry(registry, 'evidence-store').shown = { summary_row: [] };
  entry(registry, 'permissions').asked = 'permissions';
  assert.deepEqual(gaps(registry, sources()).sort(), [
    'evidence-store: shown names no row',
    'github-app: shown by unknown field "table_row"',
    'github-app: shown names no row',
    'governance row app has no entry',
    'governance row store has no entry',
    'governance: asked by unknown field "governance_card"',
    'governance: owner choice not asked anywhere',
    'permissions: asked is not an object',
    'permissions: asked names no question',
    'setup step governance has no entry',
    'setup step permissions has no entry',
    'update-reports: owner choice not asked anywhere',
  ]);
});

test('a setup step or governance row no entry names fails, unless listed with its reason', () => {
  const have = sources();
  have.journey.add('dependabot');
  have.rows.add('visibility');
  assert.deepEqual(gaps(fresh(), have), ['setup step dependabot has no entry', 'governance row visibility has no entry']);
  const registry = fresh();
  registry.action_steps.dependabot = 'Asks nothing.';
  registry.report_rows.visibility = ' ';
  registry.report_rows.gone = 'A row the summary no longer has.';
  assert.deepEqual(gaps(registry, have), ['report_rows visibility has no reason', 'report_rows names governance row gone, which does not exist']);
  const rows = sources();
  rows.rows.delete('security');
  assert.deepEqual(gaps(fresh(), rows), ['protection-and-security: shown in governance row "security", which does not exist']);
});

test('the schema walker finds a nested key, a changed value list and a list item enum in a changed copy of the real schema', () => {
  const schema = read(SCHEMA);
  schema.properties.task_prs.properties.mode = { enum: ['a', 'b'] };
  schema.properties.dependency_updates.properties.auto_merge.enum.push('all');
  schema.properties.required_checks.items.enum = ['validate'];
  const have = { ...sources(), binding: bindingLeaves(schema) };
  assert.deepEqual(gaps(fresh(), have).sort(), [
    'programme file key dependency_updates.auto_merge has values ["off","patch-minor","all"], its entry dependabot-auto-merge lists ["off","patch-minor"]',
    'programme file key required_checks has values ["validate"], its entry required-checks lists null',
    'programme file key task_prs.mode has no entry',
  ]);
});

test('each setup app names one of the bridge\'s sync sources, its own', () => {
  for (const change of [
    (registry) => { delete registry.setup_app_sync_sources.codex; },
    (registry) => { registry.setup_app_sync_sources.codex = 'codex-desktop'; },
    (registry) => { registry.setup_app_sync_sources.codex = registry.setup_app_sync_sources['claude-code']; },
  ]) {
    const registry = fresh();
    const before = JSON.stringify(registry.setup_app_sync_sources);
    change(registry);
    assert.deepEqual(gaps(registry, sources()), [`setup_app_sync_sources lists ${JSON.stringify(registry.setup_app_sync_sources)}: one bridge sync source for each app whose setup asks rows`], before);
  }
});

test('a setup bank row listing an app whose setup does not ask it, or missing one that does, fails', () => {
  const registry = fresh();
  entry(registry, 'codex-helper-capacity').setup_apps = ['codex', 'claude-code'];
  entry(registry, 'update-source').setup_apps = ['codex'];
  delete entry(registry, 'claude-toolkit-plugin').setup_apps;
  assert.deepEqual(gaps(registry, sources()), [
    'update-source: setup_apps is ["codex"], setup asks it in ["codex","claude-code"]',
    'claude-toolkit-plugin: setup_apps is undefined, setup asks it in ["claude-code"]',
    'codex-helper-capacity: setup_apps is ["codex","claude-code"], setup asks it in ["codex"]',
  ]);
  const unnamed = fresh();
  delete unnamed.setup_app_names['claude-code'];
  assert.deepEqual(gaps(unnamed, sources()), ['setup_app_names lists ["codex"], setup has ["codex","claude-code"], each with a name']);
});

test('a setup bank row, a Claude Code setting or a controller setting added without an entry fails', () => {
  const have = sources();
  have.bank.add('a-new-row');
  have.claude.push('a-new-claude-setting');
  have.controller.add('a_new_setting');
  assert.deepEqual(gaps(fresh(), have), [
    'setup bank row a-new-row has no entry',
    'Claude Code setting a-new-claude-setting has no setup bank row',
    'controller setting a_new_setting has no entry',
  ]);
});

test('an entry naming a key the code no longer has, or a catch-up path that does not cover its side, fails', () => {
  const registry = fresh();
  entry(registry, 'live-lanes').keys = ['controller:lanes_gone'];
  entry(registry, 'update-source').catch_up = 'binding-pr';
  entry(registry, 'governance').catch_up = 'sometimes';
  const found = gaps(registry, sources());
  assert.ok(found.includes('live-lanes: key controller:lanes_gone no longer exists'), found.join('\n'));
  assert.ok(found.includes('controller setting live_lanes has no entry'), found.join('\n'));
  assert.ok(found.includes('update-source: catch-up path "binding-pr" does not cover computers'), found.join('\n'));
  assert.ok(found.includes('governance: catch-up path "sometimes" is not listed'), found.join('\n'));
});

// The computer's state file holds owner choices (the update source, update reports, Codex's limit),
// always-on keys kept for older copies, retired keys and the bridge's own records: each is named by an
// entry. Red on the parent: the test never read the state file, so a key could land unnamed.
test('a computer state key the bridge writes without an entry fails, naming it, and every key is named today', () => {
  const have = sources();
  assert.ok(have.bridge.has('repo_path') && have.bridge.has('setup_rows_seen'), 'the bridge state keys are read');
  have.bridge.add('a_new_state_key');
  assert.deepEqual(gaps(fresh(), have), ['computer state key a_new_state_key has no entry']);
  const registry = fresh();
  entry(registry, 'update-reports').keys = entry(registry, 'update-reports').keys.filter(key => key !== 'bridge:update_report_enabled');
  entry(registry, 'computer-records').keys.push('bridge:gone_key');
  assert.deepEqual(gaps(registry, sources()), ['computer-records: key bridge:gone_key no longer exists', 'computer state key update_report_enabled has no entry']);
});

test('a key only a version 1 programme file has needs an entry too', () => {
  const have = sources();
  assert.deepEqual([...have.bindingV1].sort(), ['parent_issue', 'record_prefix', 'writer_prefix']);
  const registry = fresh();
  entry(registry, 'programme-file-v1').keys = ['binding-v1:parent_issue', 'binding-v1:record_prefix', 'binding-v1:schema'];
  assert.deepEqual(gaps(registry, have), ['programme-file-v1: key binding-v1:schema no longer exists', 'version 1 programme file key writer_prefix has no entry']);
});

// Owner, 9 Dec 2026 (2A): the two built entries leave the silent list with their reasons; the rest stay.
test('visibility change and release data updates are no longer silent: each says what runs today and why it needs no question or row', () => {
  const registry = fresh();
  for (const id of ['visibility-change', 'release-data-updates']) {
    assert.equal(registry.silent.includes(id), false, id);
    assert.match(entry(registry, id).reason, /\S/, id);
    assert.doesNotMatch(entry(registry, id).default, /today|nobody/, `${id}: the default says what runs, not what did not`);
  }
  delete entry(registry, 'visibility-change').reason;
  assert.deepEqual(gaps(registry, sources()), ['visibility-change: mandatory, neither asked nor shown, is not on the silent list and gives no reason']);
});

// The repository's own CI data files Toolkit reads each have an entry saying why they stay the repository's.
test('the risk tier list and the CI check-up settings are listed with their reasons', () => {
  const registry = fresh();
  for (const [id, file] of [['risk-tiers-file', '.github/toolkit-risk-tiers.json'], ['ci-checkup-file', '.github/ci-checkup.json']]) {
    assert.equal(entry(registry, id)?.kind, 'exception', id);
    assert.ok(entry(registry, id).home.includes(file), id);
    assert.match(entry(registry, id).reason, /\S/, id);
  }
});
