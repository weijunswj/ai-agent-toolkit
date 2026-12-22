'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { variants } = require('./support/hostile-inputs.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const skillRoot = path.join(repoRoot, 'skills', 'external-operation-preflight');
const mapCheckerPath = path.join(skillRoot, 'scripts', 'rehearsal-map-check.cjs');
const settingsCheckerPath = path.join(skillRoot, 'scripts', 'settings-names-check.cjs');
const mapExamplePath = path.join(skillRoot, 'templates', 'rehearsal-resources.example.json');
const settingsExamplePath = path.join(skillRoot, 'templates', 'release-settings.example.json');
const casesCheckerPath = path.join(skillRoot, 'scripts', 'live-cases-check.cjs');
const casesExamplePath = path.join(skillRoot, 'templates', 'live-cases.example.json');

const MAP = require(mapCheckerPath);
const SETTINGS = require(settingsCheckerPath);
const CASES = require(casesCheckerPath);

const cp = (...points) => String.fromCodePoint(...points);
// Secret-shaped values are built at runtime so this source holds none.
const AWS_KEY = ['AK', 'IA', 'ABCDEFGHIJKLMNOP'].join('');
const OPENAI_KEY = ['sk', '-', 'a1b2c3d4e5f6g7h8i9j0k1'].join('');
const PLAIN_SECRET = ['hunter', '2', '-correct-horse'].join('');

function example(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function mapExample() {
  return example(mapExamplePath);
}

function settingsExample() {
  return example(settingsExamplePath);
}

function exampleNames() {
  const settings = settingsExample();
  return { schema: SETTINGS.NAMES_SCHEMA, names: [...Object.keys(settings.settings), ...settings.secret_names] };
}

function codes(result) {
  return [...new Set(result.reasons.map((reason) => reason.code))].sort();
}

function resource(map, id) {
  return map.resources.find((entry) => entry.id === id);
}

function assertNoEcho(result, ...values) {
  const out = JSON.stringify(result);
  for (const value of values) assert.ok(!out.includes(value), 'the result must not echo the value');
}

// Each file goes in its own temp folder, removed when the test that made it ends.
function scratch(t, name, value) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-checks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return file;
}

function cli(script, args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
}

const HOSTILE = (word) => [
  ...variants(word).filter((variant) => variant.text !== word).map((variant) => [variant.id, variant.text]),
  ['zero-width space', `${word}${cp(0x200b)}`],
  ['trailing space', `${word} `],
  ['upper case', word.toUpperCase()],
  ['Cyrillic look-alike', word.replace(/[aeocAEOC]/, (letter) => cp({ a: 0x430, e: 0x435, o: 0x43e, c: 0x441, A: 0x410, E: 0x415, O: 0x41e, C: 0x421 }[letter]))],
  ['inside a list', [word]]
];

// ---- map checker ----

test('map: the example passes and names what the standing OK covers', () => {
  const result = MAP.checkMap(mapExample());
  assert.equal(result.verdict, 'PASS', JSON.stringify(result.reasons));
  assert.match(result.map_sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(result.standing_ok_covers, { create_and_delete: ['rehearsal-app', 'rehearsal-database'], empty: ['rehearsal-bucket'] });
});

test('map: a value in a secret field fails and is never echoed', async (t) => {
  for (const [name, value] of [['plain value', PLAIN_SECRET], ['key-shaped value', OPENAI_KEY], ['empty', ''], ['null', null],
    ['credential store with a lower-case name', 'credential_store:my-key'], ['credential store with no name', 'credential_store:']]) {
    await t.test(name, () => {
      const map = mapExample();
      resource(map, 'rehearsal-bucket').secret_source = value;
      const result = MAP.checkMap(map);
      assert.equal(result.verdict, 'FAIL');
      assert.deepEqual(codes(result), [MAP.REASONS.SECRET_IN_MAP], JSON.stringify(result.reasons));
      if (value === PLAIN_SECRET || value === OPENAI_KEY) assertNoEcho(result, value);
    });
  }
  await t.test('a secret-shaped value in any field stops the check', () => {
    const map = mapExample();
    resource(map, 'rehearsal-app').creator = `script using ${AWS_KEY}`;
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.SECRET_IN_MAP]);
    assert.equal(result.standing_ok_covers, null);
    assertNoEcho(result, AWS_KEY);
  });
  await t.test('a field named like a secret holding a value', () => {
    const map = mapExample();
    resource(map, 'rehearsal-app').password = PLAIN_SECRET;
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.SECRET_IN_MAP]);
    assertNoEcho(result, PLAIN_SECRET);
  });
  for (const source of ['none', 'generated_per_run', 'credential_store:REHEARSAL_TEST_KEY']) {
    await t.test(`allowed source ${source} passes`, () => {
      const map = mapExample();
      resource(map, 'rehearsal-database').secret_source = source;
      resource(map, 'rehearsal-database').env_names = source === 'none' ? ['DATABASE_HOST'] : ['DATABASE_URL'];
      if (source === 'none') {
        map.app_env_names = map.app_env_names.map((entry) => (entry === 'DATABASE_URL' ? 'DATABASE_HOST' : entry));
      }
      assert.equal(MAP.checkMap(map).verdict, 'PASS', JSON.stringify(MAP.checkMap(map).reasons));
    });
    for (const [name, spelling] of HOSTILE(source)) {
      await t.test(`source ${source}: ${name} fails`, () => {
        const map = mapExample();
        resource(map, 'rehearsal-database').secret_source = spelling;
        assert.deepEqual(codes(MAP.checkMap(map)), [MAP.REASONS.SECRET_IN_MAP]);
      });
    }
  }
  await t.test('a secret env name with source none fails', () => {
    const map = mapExample();
    resource(map, 'rehearsal-app').secret_source = 'none';
    assert.deepEqual(codes(MAP.checkMap(map)), [MAP.REASONS.MAP_INVALID]);
  });
});

test('map: a created resource with no delete step fails', async (t) => {
  for (const [name, value] of [['missing', undefined], ['empty', ''], ['blank', '   '], ['not text', true]]) {
    for (const id of ['rehearsal-app', 'rehearsal-bucket']) {
      await t.test(`${id}: ${name}`, () => {
        const map = mapExample();
        if (value === undefined) delete resource(map, id).delete_step;
        else resource(map, id).delete_step = value;
        const result = MAP.checkMap(map);
        assert.equal(result.verdict, 'FAIL');
        assert.ok(codes(result).includes(MAP.REASONS.DELETE_STEP_MISSING), JSON.stringify(result.reasons));
      });
    }
  }
});

test('map: a rehearsal name equal to a live name fails', async (t) => {
  const cases = [
    ['its own live name', (map) => { resource(map, 'rehearsal-database').name = 'app-db'; }],
    ['another resource\'s live name', (map) => { resource(map, 'rehearsal-database').name = 'app-files'; }],
    ['a live name in other case', (map) => { resource(map, 'rehearsal-database').name = 'App-DB'; }],
    ['a naming rule equal to live', (map) => { resource(map, 'rehearsal-app').live_name = 'app-rehearsal-{run}'; }]
  ];
  for (const [name, change] of cases) {
    await t.test(name, () => {
      const map = mapExample();
      change(map);
      const result = MAP.checkMap(map);
      assert.equal(result.verdict, 'FAIL');
      assert.ok(codes(result).includes(MAP.REASONS.REHEARSAL_NAME_IS_LIVE), JSON.stringify(result.reasons));
    });
  }
  await t.test('a name with invisible or look-alike characters is refused, not compared', () => {
    for (const [, spelling] of HOSTILE('app-db').filter(([id]) => id !== 'upper case')) {
      const map = mapExample();
      resource(map, 'rehearsal-database').name = spelling;
      assert.ok(codes(MAP.checkMap(map)).includes(MAP.REASONS.MAP_INVALID));
    }
  });
  await t.test('live_name null means live has no such resource', () => {
    const map = mapExample();
    resource(map, 'rehearsal-ai-key').live_name = null;
    assert.equal(MAP.checkMap(map).verdict, 'PASS');
  });
});

test('map: an app env name the map does not cover fails', async (t) => {
  await t.test('uncovered name', () => {
    const map = mapExample();
    map.app_env_names.push('MAIL_HOST');
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.ENV_NAME_UNCOVERED]);
    assert.match(result.reasons[0].detail, /MAIL_HOST/);
  });
  await t.test('a name dropped from the resource that supplied it', () => {
    const map = mapExample();
    resource(map, 'rehearsal-bucket').env_names = ['STORAGE_BUCKET', 'STORAGE_ACCESS_KEY_ID'];
    assert.deepEqual(codes(MAP.checkMap(map)), [MAP.REASONS.ENV_NAME_UNCOVERED]);
  });
  await t.test('a name supplied twice fails', () => {
    const map = mapExample();
    map.settings_env_names.push('DATABASE_URL');
    assert.deepEqual(codes(MAP.checkMap(map)), [MAP.REASONS.MAP_INVALID]);
  });
  for (const name of ['API_TOKEN', 'DB_PASSWORD', 'SIGNING_SECRET', 'AI_API_KEY', 'SERVICE_CREDENTIALS']) {
    await t.test(`secret-shaped ${name} from the settings file fails`, () => {
      const map = mapExample();
      if (!map.app_env_names.includes(name)) map.app_env_names.push(name);
      map.settings_env_names.push(name);
      if (name === 'AI_API_KEY') resource(map, 'rehearsal-ai-key').env_names = [];
      const result = MAP.checkMap(map);
      assert.deepEqual(codes(result), [MAP.REASONS.MAP_INVALID]);
      assert.match(result.reasons.map((reason) => reason.detail).join('\n'), /never the settings file/);
    });
  }
  await t.test('a count such as MAX_TOKENS may come from the settings file', () => {
    const map = mapExample();
    map.app_env_names.push('MAX_TOKENS');
    map.settings_env_names.push('MAX_TOKENS');
    assert.equal(MAP.checkMap(map).verdict, 'PASS');
  });
  await t.test('an env name that is not a key name fails without echo', () => {
    const map = mapExample();
    map.app_env_names.push(`MAIL_HOST=${PLAIN_SECRET}`);
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.MAP_INVALID]);
    assertNoEcho(result, PLAIN_SECRET);
  });
});

test('map: cleanup naming a bucket that is not a rehearsal bucket fails', async (t) => {
  const cases = [
    ['live\'s bucket', 'app-files'],
    ['a bucket the map does not list', 'other-bucket'],
    ['a map resource that is not a bucket', 'app-db-rehearsal-{run}'],
    ['an empty name', '']
  ];
  for (const [name, bucket] of cases) {
    await t.test(name, () => {
      const map = mapExample();
      map.cleanup.buckets.push(bucket);
      assert.deepEqual(codes(MAP.checkMap(map)), [MAP.REASONS.CLEANUP_NOT_REHEARSAL]);
    });
  }
  await t.test('a rehearsal bucket whose name is also a live name is not a rehearsal bucket', () => {
    const map = mapExample();
    resource(map, 'rehearsal-bucket').live_name = 'app-files-rehearsal';
    assert.ok(codes(MAP.checkMap(map)).includes(MAP.REASONS.CLEANUP_NOT_REHEARSAL));
  });
  for (const [name, kind] of HOSTILE(MAP.BUCKET_KIND)) {
    await t.test(`bucket kind ${name} is not a bucket`, () => {
      const map = mapExample();
      resource(map, 'rehearsal-bucket').kind = kind;
      assert.ok(codes(MAP.checkMap(map)).includes(MAP.REASONS.CLEANUP_NOT_REHEARSAL));
    });
  }
  await t.test('the same bucket in other case passes', () => {
    const map = mapExample();
    map.cleanup.buckets = ['APP-FILES-REHEARSAL'];
    assert.equal(MAP.checkMap(map).verdict, 'PASS');
  });
});

test('map: the shape is closed and fails closed', async (t) => {
  const cases = [
    ['unknown top-level field', (map) => { map.notes = 'x'; }],
    ['unknown resource field', (map) => { resource(map, 'rehearsal-app').owner = 'x'; }],
    ['missing app_env_names', (map) => { delete map.app_env_names; }],
    ['missing cleanup', (map) => { delete map.cleanup; }],
    ['per_run as text', (map) => { resource(map, 'rehearsal-app').per_run = 'true'; }],
    ['missing live_name', (map) => { delete resource(map, 'rehearsal-app').live_name; }],
    ['duplicate id', (map) => { resource(map, 'rehearsal-bucket').id = 'rehearsal-app'; }],
    ['duplicate name', (map) => { resource(map, 'rehearsal-ai-key').name = 'app-files-rehearsal'; }],
    ['not an object', () => null]
  ];
  for (const [name, change] of cases) {
    await t.test(name, () => {
      let map = mapExample();
      const replaced = change(map);
      if (replaced === null) map = [];
      assert.deepEqual(codes(MAP.checkMap(map)), [MAP.REASONS.MAP_INVALID]);
    });
  }
  await t.test('a bucket whose name is not text fails, never throws', () => {
    for (const value of [42, null, ['app-files-rehearsal'], { name: 'app-files-rehearsal' }]) {
      const map = mapExample();
      resource(map, 'rehearsal-bucket').name = value;
      const result = MAP.checkMap(map);
      assert.deepEqual(codes(result), [MAP.REASONS.CLEANUP_NOT_REHEARSAL, MAP.REASONS.MAP_INVALID], JSON.stringify(value));
    }
  });
  await t.test('no resources', () => {
    const map = mapExample();
    map.resources = [];
    const result = MAP.checkMap(map);
    assert.equal(result.verdict, 'FAIL');
    assert.ok(codes(result).includes(MAP.REASONS.MAP_INVALID));
  });
  for (const [name, spelling] of HOSTILE(MAP.MAP_SCHEMA)) {
    await t.test(`schema ${name} fails`, () => {
      const map = mapExample();
      map.schema = spelling;
      assert.deepEqual(codes(MAP.checkMap(map)), [MAP.REASONS.MAP_INVALID]);
    });
  }
});

test('map: CLI exit codes and no echo of unreadable input', (t) => {
  assert.equal(cli(mapCheckerPath, [mapExamplePath]).status, 0);
  const bad = mapExample();
  bad.cleanup.buckets.push('app-files');
  const failed = cli(mapCheckerPath, [scratch(t, 'map.json', bad)]);
  assert.equal(failed.status, 2);
  assert.equal(JSON.parse(failed.stdout).verdict, 'FAIL');
  const broken = cli(mapCheckerPath, [scratch(t, 'map.json', `{"secret_source": "${PLAIN_SECRET}"`)]);
  assert.equal(broken.status, 1);
  assert.ok(!broken.stderr.includes(PLAIN_SECRET) && !broken.stdout.includes(PLAIN_SECRET));
  assert.equal(cli(mapCheckerPath, []).status, 1);
  assert.equal(cli(mapCheckerPath, [mapExamplePath, '--verbose']).status, 1);
  const piped = spawnSync(process.execPath, [mapCheckerPath, '--stdin'], { input: `﻿${JSON.stringify(mapExample())}`, encoding: 'utf8' });
  assert.equal(piped.status, 0, piped.stderr);
});

// ---- settings names checker ----

test('settings: equal names pass; numbers and flags are not read as secrets', () => {
  const result = SETTINGS.checkSettings(settingsExample(), exampleNames());
  assert.equal(result.verdict, 'PASS', JSON.stringify(result.reasons));
  assert.deepEqual([result.missing, result.extra], [[], []]);
});

test('settings: missing and extra names fail and are named', async (t) => {
  await t.test('missing', () => {
    const names = exampleNames();
    names.names = names.names.filter((name) => name !== 'SESSION_SECRET' && name !== 'APP_MODE');
    const result = SETTINGS.checkSettings(settingsExample(), names);
    assert.deepEqual(codes(result), [SETTINGS.REASONS.NAMES_MISSING]);
    assert.deepEqual(result.missing, ['APP_MODE', 'SESSION_SECRET']);
  });
  await t.test('extra', () => {
    const names = exampleNames();
    names.names.push('DEBUG_MODE');
    const result = SETTINGS.checkSettings(settingsExample(), names);
    assert.deepEqual(codes(result), [SETTINGS.REASONS.NAMES_EXTRA]);
    assert.deepEqual(result.extra, ['DEBUG_MODE']);
  });
  await t.test('both', () => {
    const names = exampleNames();
    names.names = names.names.filter((name) => name !== 'AI_MODEL');
    names.names.push('AI_MODEL_NAME');
    assert.deepEqual(codes(SETTINGS.checkSettings(settingsExample(), names)), [SETTINGS.REASONS.NAMES_EXTRA, SETTINGS.REASONS.NAMES_MISSING]);
  });
  await t.test('names compare exactly, case included', () => {
    const names = exampleNames();
    names.names = names.names.map((name) => (name === 'APP_MODE' ? 'App_Mode' : name));
    assert.deepEqual(codes(SETTINGS.checkSettings(settingsExample(), names)), [SETTINGS.REASONS.NAMES_EXTRA, SETTINGS.REASONS.NAMES_MISSING]);
  });
});

test('settings: a secret value fails and is never echoed', async (t) => {
  const cases = [
    ['a secret-named setting with a value', (settings) => { settings.settings.WEBHOOK_TOKEN = PLAIN_SECRET; }, PLAIN_SECRET],
    ['a key-shaped value under any name', (settings) => { settings.settings.NOTE = OPENAI_KEY; }, OPENAI_KEY],
    ['a key-shaped secret name', (settings) => { settings.secret_names.push(AWS_KEY); }, AWS_KEY]
  ];
  for (const [name, change, value] of cases) {
    await t.test(name, () => {
      const settings = settingsExample();
      change(settings);
      const result = SETTINGS.checkSettings(settings, exampleNames());
      assert.deepEqual(codes(result), [SETTINGS.REASONS.SECRET_IN_SETTINGS]);
      assertNoEcho(result, value);
    });
  }
  await t.test('a value in the names file fails without echo', () => {
    const names = exampleNames();
    names.names.push(`DEBUG_MODE=${PLAIN_SECRET}`);
    const result = SETTINGS.checkSettings(settingsExample(), names);
    assert.deepEqual(codes(result), [SETTINGS.REASONS.SETTINGS_INVALID]);
    assertNoEcho(result, PLAIN_SECRET);
  });
  await t.test('a key-shaped entry in the names file', () => {
    const names = exampleNames();
    names.names.push(AWS_KEY);
    const result = SETTINGS.checkSettings(settingsExample(), names);
    assert.deepEqual(codes(result), [SETTINGS.REASONS.SECRET_IN_SETTINGS]);
    assertNoEcho(result, AWS_KEY);
  });
});

test('settings: the shapes are closed and fail closed', async (t) => {
  const cases = [
    ['unknown settings field', (settings) => { settings.notes = 'x'; }, null],
    ['missing secret_names', (settings) => { delete settings.secret_names; }, null],
    ['a nested setting value', (settings) => { settings.settings.LIMITS = { max: 1 }; }, null],
    ['a setting key that is not an env name', (settings) => { settings.settings['app mode'] = 'x'; }, null],
    ['a name both setting and secret', (settings) => { settings.secret_names.push('APP_MODE'); }, null],
    ['a duplicate secret name', (settings) => { settings.secret_names.push('AI_API_KEY'); }, null],
    ['unknown names field', null, (names) => { names.values = {}; }],
    ['names not a list', null, (names) => { names.names = 'APP_MODE'; }],
    ['a duplicate app name', null, (names) => { names.names.push('APP_MODE'); }]
  ];
  for (const [name, changeSettings, changeNames] of cases) {
    await t.test(name, () => {
      const settings = settingsExample();
      const names = exampleNames();
      if (changeSettings) changeSettings(settings);
      if (changeNames) changeNames(names);
      assert.deepEqual(codes(SETTINGS.checkSettings(settings, names)), [SETTINGS.REASONS.SETTINGS_INVALID]);
    });
  }
  for (const [schema, which] of [[SETTINGS.SETTINGS_SCHEMA, 'settings'], [SETTINGS.NAMES_SCHEMA, 'names']]) {
    for (const [name, spelling] of HOSTILE(schema)) {
      await t.test(`${which} schema ${name} fails`, () => {
        const settings = settingsExample();
        const names = exampleNames();
        (which === 'settings' ? settings : names).schema = spelling;
        assert.deepEqual(codes(SETTINGS.checkSettings(settings, names)), [SETTINGS.REASONS.SETTINGS_INVALID]);
      });
    }
  }
  for (const [name, spelling] of HOSTILE('APP_MODE').filter(([id]) => id !== 'upper case')) {
    await t.test(`app name APP_MODE ${name} is refused, not compared`, () => {
      const names = exampleNames();
      names.names = names.names.map((entry) => (entry === 'APP_MODE' ? spelling : entry));
      assert.deepEqual(codes(SETTINGS.checkSettings(settingsExample(), names)), [SETTINGS.REASONS.SETTINGS_INVALID]);
    });
  }
});

test('settings: CLI exit codes', (t) => {
  const namesFile = scratch(t, 'names.json', exampleNames());
  assert.equal(cli(settingsCheckerPath, [settingsExamplePath, '--names', namesFile]).status, 0);
  const extra = exampleNames();
  extra.names.push('DEBUG_MODE');
  assert.equal(cli(settingsCheckerPath, [settingsExamplePath, '--names', scratch(t, 'names.json', extra)]).status, 2);
  assert.equal(cli(settingsCheckerPath, [settingsExamplePath]).status, 1);
  assert.equal(cli(settingsCheckerPath, ['--names', namesFile]).status, 1);
  assert.equal(cli(settingsCheckerPath, [settingsExamplePath, '--names', namesFile, '--names', namesFile]).status, 1);
  const broken = cli(settingsCheckerPath, [settingsExamplePath, '--names', scratch(t, 'names.json', `["${PLAIN_SECRET}"`)]);
  assert.equal(broken.status, 1);
  assert.ok(!broken.stderr.includes(PLAIN_SECRET));
});

// ---- guidance ----

test('rehearsal guidance covers the steps, traps, defaults, profiles and approvals, and every reason', () => {
  const guide = fs.readFileSync(path.join(skillRoot, 'references', 'rehearsal.md'), 'utf8');
  for (const code of [...Object.values(MAP.REASONS), ...Object.values(SETTINGS.REASONS), ...Object.values(CASES.REASONS)]) {
    assert.ok(guide.includes('`' + code + '`'), `rehearsal.md should explain ${code}`);
  }
  for (const profile of ['seed', 'verify', 'reopen', 'live-readonly']) {
    assert.ok(guide.includes(`**${profile}:**`), `rehearsal.md should describe the ${profile} profile`);
  }
  for (const phrase of ['ledger trap', 'schema-only branch', 'scoped to that bucket only', 'metadata-only', 'standing_ok_covers',
    'never covers a live resource', 'keep their own approval', 'Rollback drill', 'Promote', '(release-uat.md)']) {
    assert.ok(guide.toLowerCase().includes(phrase.toLowerCase()), `rehearsal.md should cover: ${phrase}`);
  }
  for (const source of MAP.SECRET_SOURCES) assert.ok(guide.includes('`' + source + '`'), `rehearsal.md should name ${source}`);
  const release = fs.readFileSync(path.join(skillRoot, 'references', 'release-uat.md'), 'utf8');
  assert.ok(release.includes('(rehearsal.md)'), 'release-uat.md should link the rehearsal guidance');
  const readme = fs.readFileSync(path.join(skillRoot, 'README.md'), 'utf8');
  for (const file of ['references/rehearsal.md', 'scripts/rehearsal-map-check.cjs', 'scripts/settings-names-check.cjs',
    'templates/rehearsal-resources.example.json', 'templates/release-settings.example.json', 'scripts/live-cases-check.cjs',
    'templates/live-cases.example.json']) {
    assert.ok(readme.includes('`' + file + '`'), `README.md should list ${file}`);
  }
});

test('rehearsal change names no real project, host or provider resource', () => {
  const files = ['references/rehearsal.md', 'templates/rehearsal-resources.example.json', 'templates/release-settings.example.json',
    'scripts/rehearsal-map-check.cjs', 'scripts/settings-names-check.cjs', 'scripts/live-cases-check.cjs', 'templates/live-cases.example.json'];
  for (const file of files) {
    const text = fs.readFileSync(path.join(skillRoot, file), 'utf8');
    assert.doesNotMatch(text, /https?:\/\//, `${file} should carry no address`);
    assert.doesNotMatch(text, /\b(?:neon|minio|seaweedfs|coolify|hostinger|supabase|vercel|aws|gcp|azure)\b/i, `${file} should name no provider`);
  }
});

// ---- G2 round 1 fixes ----

// One bucket written other ways a provider or tool reads as the same bucket. Built at runtime from
// the example's live bucket name.
const SAME_BUCKET = (bare) => [
  ['scheme address', `s3://${bare}`],
  ['other scheme address', `gs://${bare}`],
  ['resource name prefix', `arn:aws:s3:::${bare}`],
  ['trailing slash', `${bare}/`],
  ['trailing dot', `${bare}.`],
  ['path inside it', `${bare}/run-1`]
];

test('map: a name written as an address or with a trailing mark never counts as another name', async (t) => {
  for (const [name, spelling] of SAME_BUCKET('app-files')) {
    await t.test(`live bucket name as ${name}: the rehearsal bucket named like live fails`, () => {
      const map = mapExample();
      const bucket = resource(map, 'rehearsal-bucket');
      bucket.name = 'app-files';
      bucket.live_name = spelling;
      map.cleanup.buckets = ['app-files'];
      const result = MAP.checkMap(map);
      assert.equal(result.verdict, 'FAIL', JSON.stringify(result));
      assert.equal(result.standing_ok_covers, null);
      assert.ok(codes(result).includes(MAP.REASONS.MAP_INVALID), JSON.stringify(result.reasons));
    });
    await t.test(`rehearsal bucket name as ${name} fails`, () => {
      const map = mapExample();
      const bucket = resource(map, 'rehearsal-bucket');
      bucket.name = spelling;
      map.cleanup.buckets = [spelling];
      const result = MAP.checkMap(map);
      assert.equal(result.verdict, 'FAIL', JSON.stringify(result));
      assert.equal(result.standing_ok_covers, null);
    });
    await t.test(`cleanup bucket as ${name} of live's bucket fails`, () => {
      const map = mapExample();
      map.cleanup.buckets.push(spelling);
      assert.ok(codes(MAP.checkMap(map)).includes(MAP.REASONS.CLEANUP_NOT_REHEARSAL));
    });
  }
  for (const [name, spelling] of SAME_BUCKET('app-db')) {
    await t.test(`any kind: database live name as ${name} fails`, () => {
      const map = mapExample();
      const database = resource(map, 'rehearsal-database');
      database.name = 'app-db';
      database.live_name = spelling;
      const result = MAP.checkMap(map);
      assert.equal(result.verdict, 'FAIL', JSON.stringify(result));
      assert.equal(result.standing_ok_covers, null);
    });
  }
  await t.test('the example still passes', () => {
    assert.equal(MAP.checkMap(mapExample()).verdict, 'PASS');
  });
});

test('settings: a number under a secret-shaped name is a secret; a count is not', async (t) => {
  for (const name of ['DB_PASSWORD', 'DB_PASSWORDS', 'SERVICE_API_KEY', 'SIGNING_SECRET', 'PIN_TOKEN']) {
    await t.test(`${name} with a number fails without echo`, () => {
      const settings = settingsExample();
      settings.settings[name] = 83749201;
      const result = SETTINGS.checkSettings(settings, exampleNames());
      assert.deepEqual(codes(result), [SETTINGS.REASONS.SECRET_IN_SETTINGS]);
      assertNoEcho(result, '83749201');
    });
  }
  for (const name of ['AI_MAX_TOKENS', 'MAX_OUTPUT_TOKENS', 'RETRY_COUNT']) {
    await t.test(`${name} with a number passes`, () => {
      const settings = settingsExample();
      const names = exampleNames();
      settings.settings[name] = 4096;
      if (!names.names.includes(name)) names.names.push(name);
      assert.equal(SETTINGS.checkSettings(settings, names).verdict, 'PASS');
    });
  }
});

test('names that are not upper-case snake case are reported by place, never printed', async (t) => {
  const pasted = ['xK9mQ2', 'vL7pR4wZ'].join('');
  await t.test('map: an uncovered app env name', () => {
    const map = mapExample();
    map.app_env_names.push(pasted);
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.ENV_NAME_UNCOVERED]);
    assertNoEcho(result, pasted);
    assert.match(result.reasons[0].detail, /app_env_names\[11\]/);
  });
  await t.test('map: a name listed twice', () => {
    const map = mapExample();
    map.app_env_names.push(pasted, pasted);
    const result = MAP.checkMap(map);
    assert.ok(codes(result).includes(MAP.REASONS.MAP_INVALID));
    assertNoEcho(result, pasted);
  });
  await t.test('map: a name supplied twice', () => {
    const map = mapExample();
    map.app_env_names.push(pasted);
    map.settings_env_names.push(pasted);
    resource(map, 'rehearsal-app').env_names.push(pasted);
    const result = MAP.checkMap(map);
    assert.ok(codes(result).includes(MAP.REASONS.MAP_INVALID));
    assertNoEcho(result, pasted);
  });
  await t.test('settings: an extra app name', () => {
    const names = exampleNames();
    names.names.push(pasted);
    const result = SETTINGS.checkSettings(settingsExample(), names);
    assert.deepEqual(codes(result), [SETTINGS.REASONS.NAMES_EXTRA]);
    assertNoEcho(result, pasted);
    assert.deepEqual(result.extra, [`names[${names.names.length - 1}]`]);
  });
  await t.test('settings: a missing name', () => {
    const settings = settingsExample();
    settings.secret_names.push(pasted);
    const result = SETTINGS.checkSettings(settings, exampleNames());
    assert.deepEqual(codes(result), [SETTINGS.REASONS.NAMES_MISSING]);
    assertNoEcho(result, pasted);
  });
  await t.test('settings: a name both setting and secret', () => {
    const settings = settingsExample();
    settings.settings[pasted] = 1;
    settings.secret_names.push(pasted);
    const result = SETTINGS.checkSettings(settings, exampleNames());
    assert.ok(codes(result).includes(SETTINGS.REASONS.SETTINGS_INVALID));
    assertNoEcho(result, pasted);
  });
  await t.test('upper-case snake case names are still printed', () => {
    const names = exampleNames();
    names.names.push('LEGACY_FLAG');
    assert.deepEqual(SETTINGS.checkSettings(settingsExample(), names).extra, ['LEGACY_FLAG']);
  });
});

// PR 1929 G2 L5: an all-upper-case value pasted into a name list was printed as a name.
test('an upper-case value pasted as a name is reported by place, never printed', async (t) => {
  // One-time-password seeds are long base32 words, built here at runtime so the source holds none.
  const seeds = [['JBSWY3DP', 'EHPK3PXP'].join(''), ['GEZDGNBV', 'GY3TQOJQ', 'GEZDGNBV', 'GY3TQOJQ'].join('')];
  for (const seed of seeds) {
    await t.test(`map: an uncovered app env name of ${seed.length} characters`, () => {
      const map = mapExample();
      map.app_env_names.push(seed);
      const result = MAP.checkMap(map);
      assert.deepEqual(codes(result), [MAP.REASONS.ENV_NAME_UNCOVERED]);
      assertNoEcho(result, seed);
      assert.match(result.reasons[0].detail, /the name at app_env_names\[\d+\]/);
    });
    await t.test(`settings: an extra app name of ${seed.length} characters`, () => {
      const names = exampleNames();
      names.names.push(seed);
      const result = SETTINGS.checkSettings(settingsExample(), names);
      assert.deepEqual(codes(result), [SETTINGS.REASONS.NAMES_EXTRA]);
      assertNoEcho(result, seed);
      assert.deepEqual(result.extra, [`names[${names.names.length - 1}]`]);
    });
  }
  await t.test('ordinary env names, short words and long names made of short words, still print', () => {
    for (const name of ['PORT', 'TZ', 'DATABASE_URL', 'STORAGE_SECRET_ACCESS_KEY', 'REQUEST_TIMEOUT_SECONDS', 'AUTHENTICATE', 'OAUTH2_CLIENT_ID']) {
      assert.ok(MAP.printable(name), name);
    }
    for (const name of ['AUTHENTICATION_URL', 'ABCDEFGHIJKLM', 'lower_case', 'Mixed_Case', '_LEADING', '9LIVES']) {
      assert.ok(!MAP.printable(name), name);
    }
  });
});

// PR 1929 G2 L6: a naming rule that is a live name plus a {...} part named live's resource.
test('map: a naming rule equal to a live name once its {...} parts are taken out fails', async (t) => {
  const cases = [
    ['a live name plus a per-run part', 'rehearsal-database', 'app-db{run}'],
    ['a nested part', 'rehearsal-database', 'app-db{{run}}'],
    ['two parts', 'rehearsal-database', 'app{run}-db{n}'],
    ['another resource\'s live name plus a part', 'rehearsal-database', 'app-files{run}'],
    ['a part in the middle, other case', 'rehearsal-database', 'App{run}-DB']
  ];
  for (const [name, id, spelling] of cases) {
    await t.test(name, () => {
      const map = mapExample();
      resource(map, id).name = spelling;
      const result = MAP.checkMap(map);
      assert.equal(result.verdict, 'FAIL');
      assert.equal(result.standing_ok_covers, null);
      assert.ok(codes(result).includes(MAP.REASONS.REHEARSAL_NAME_IS_LIVE), JSON.stringify(result.reasons));
    });
  }
  await t.test('an empty {} part is refused', () => {
    const map = mapExample();
    const bucket = resource(map, 'rehearsal-bucket');
    bucket.name = `${bucket.live_name || 'app-files'}{}`;
    map.cleanup.buckets = [bucket.name];
    const result = MAP.checkMap(map);
    assert.equal(result.verdict, 'FAIL');
    assert.equal(result.standing_ok_covers, null);
    assert.ok(result.reasons.some((reason) => reason.code === MAP.REASONS.MAP_INVALID && /empty \{\} part/.test(reason.detail)), JSON.stringify(result.reasons));
  });
  await t.test('a rule with a name of its own still passes', () => {
    const map = mapExample();
    resource(map, 'rehearsal-database').name = 'app-db-rehearsal-{run}';
    assert.equal(MAP.checkMap(map).verdict, 'PASS', JSON.stringify(MAP.checkMap(map).reasons));
  });
});

// PR 1929 G2 L7: an address form was told it must be "a plain ASCII name", which it already is.
test('map: a refused address form is told the bare-name rule', async (t) => {
  for (const field of ['name', 'live_name']) {
    await t.test(field, () => {
      const map = mapExample();
      resource(map, 'rehearsal-bucket')[field] = ['s3', '://app-files'].join('');
      const result = MAP.checkMap(map);
      const detail = result.reasons.find((reason) => reason.code === MAP.REASONS.MAP_INVALID && reason.detail.includes(`${field} must be`));
      assert.ok(detail, JSON.stringify(result.reasons));
      assert.match(detail.detail, /bare name/);
      assert.match(detail.detail, /no address, path or prefixed id/);
      assert.doesNotMatch(detail.detail, /plain ASCII/);
    });
  }
});

// PR 1929 G2 L8: the bad-value-type detail printed by place was untested, and the rule lived in both checkers.
test('settings: a setting of the wrong type is reported by place when its name is not printable', async (t) => {
  const pasted = ['xK9mQ2', 'vL7pR4wZ'].join('');
  await t.test('not printable: by place', () => {
    const settings = settingsExample();
    settings.settings[pasted] = { nested: true };
    const result = SETTINGS.checkSettings(settings, exampleNames());
    assertNoEcho(result, pasted);
    const place = `settings key ${Object.keys(settings.settings).length}`;
    assert.ok(result.reasons.some((reason) => reason.detail === `setting ${place} must be a string, number or boolean`), JSON.stringify(result.reasons));
  });
  await t.test('printable: by name', () => {
    const settings = settingsExample();
    settings.settings.LEGACY_FLAG = [1];
    const result = SETTINGS.checkSettings(settings, exampleNames());
    assert.ok(result.reasons.some((reason) => reason.detail === 'setting LEGACY_FLAG must be a string, number or boolean'), JSON.stringify(result.reasons));
  });
  await t.test('both checkers print a name under the same rule', () => {
    assert.equal(MAP.shownName, undefined, 'no unused export of the map checker\'s place wording');
    const seed = ['JBSWY3DP', 'EHPK3PXP'].join('');
    for (const name of ['LEGACY_URL', 'TZ', seed, 'AUTHENTICATION_URL', 'lower_case']) {
      const map = mapExample();
      map.app_env_names.push(name);
      const mapShown = MAP.checkMap(map).reasons.some((reason) => reason.detail.includes(`name ${name} is not covered`));
      const names = exampleNames();
      names.names.push(name);
      const settingsShown = SETTINGS.checkSettings(settingsExample(), names).extra.includes(name);
      assert.equal(mapShown, MAP.printable(name), `map: ${name}`);
      assert.equal(settingsShown, MAP.printable(name), `settings: ${name}`);
    }
  });
});

// ---- PR 2013 G2 fixes ----

// PR 2013 G2 L1: a naming rule whose {...} part fills to a live name named live's resource.
test('map: a naming rule that can fill to a live name fails, in-process and by the CLI', async (t) => {
  const cases = [
    ['a part that fills to the rest of a live name', 'rehearsal-database', 'app-{run}'],
    ['parts between the letters of a live name', 'rehearsal-database', 'a{x}p{y}-db'],
    ['a part that fills to everything after the first letter', 'rehearsal-database', 'a{run}'],
    ['a nested part', 'rehearsal-database', 'app-f{{run}}s'],
    ['other case', 'rehearsal-database', 'APP-{run}']
  ];
  for (const [name, id, spelling] of cases) {
    await t.test(name, () => {
      const map = mapExample();
      resource(map, id).name = spelling;
      const result = MAP.checkMap(map);
      assert.equal(result.verdict, 'FAIL');
      assert.equal(result.standing_ok_covers, null);
      assert.ok(codes(result).includes(MAP.REASONS.REHEARSAL_NAME_IS_LIVE), JSON.stringify(result.reasons));
    });
  }
  await t.test('a live naming rule is compared as a pattern too', () => {
    const map = mapExample();
    resource(map, 'rehearsal-ai-key').live_name = 'app-ai-{env}';
    resource(map, 'rehearsal-ai-key').name = 'app-ai-rehearsal';
    assert.ok(codes(MAP.checkMap(map)).includes(MAP.REASONS.REHEARSAL_NAME_IS_LIVE));
  });
  await t.test('by the CLI: exit 2 with the reason', () => {
    const map = mapExample();
    resource(map, 'rehearsal-database').name = 'app-{run}';
    const run = cli(mapCheckerPath, [scratch(t, 'map.json', map)]);
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stdout, /REHEARSAL_NAME_IS_LIVE/);
  });
  await t.test('a rule that cannot fill to any live name passes, and so does the shipped example', () => {
    for (const spelling of ['rehearsal-{run}-db', 'app-db-rehearsal-{run}', 'x{run}-db']) {
      const map = mapExample();
      resource(map, 'rehearsal-database').name = spelling;
      const result = MAP.checkMap(map);
      assert.equal(result.verdict, 'PASS', `${spelling}: ${JSON.stringify(result.reasons)}`);
    }
    assert.equal(MAP.checkMap(mapExample()).verdict, 'PASS');
  });
});

// ---- PR 2025 G2 fixes ----

// PR 2025 G2 L1: names that already failed NAME were still compared; a huge many-part one threw.
test('map: only names that pass the name rule are compared', async (t) => {
  await t.test('a huge many-part name and live name fail MAP_INVALID by the CLI, quickly', () => {
    // Over 12,000 characters, 3,000 parts each, and no name fits both, so a walk would visit every pair of places.
    const huge = `a${'{x}a'.repeat(3000)}b`;
    const hugeLive = `a${'a{x}'.repeat(3000)}c`;
    const map = mapExample();
    resource(map, 'rehearsal-database').name = huge;
    resource(map, 'rehearsal-database').live_name = hugeLive;
    // Bounded: main walked these for about 10 s and then threw RangeError (exit 1).
    const run = spawnSync(process.execPath, [mapCheckerPath, scratch(t, 'map.json', map)], { encoding: 'utf8', timeout: 5000 });
    assert.equal(run.status, 2, `${run.signal || ''} ${run.stderr}`);
    const result = JSON.parse(run.stdout);
    assert.equal(result.verdict, 'FAIL');
    assert.deepEqual(codes(result), [MAP.REASONS.MAP_INVALID]);
    assert.ok(result.reasons.some((reason) => /resources\[1\]: name must be/.test(reason.detail)), JSON.stringify(result.reasons));
    assert.ok(result.reasons.some((reason) => /resources\[1\]: live_name must be/.test(reason.detail)), JSON.stringify(result.reasons));
    assertNoEcho(result, huge, hugeLive);
  });
  await t.test('a name that fails the rule is not compared with live names', () => {
    const map = mapExample();
    resource(map, 'rehearsal-database').name = '{run}app-db';
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.MAP_INVALID], JSON.stringify(result.reasons));
  });
  await t.test('a live name that fails the rule is not compared with rehearsal names', () => {
    const map = mapExample();
    resource(map, 'rehearsal-ai-key').live_name = '{env}';
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.MAP_INVALID], JSON.stringify(result.reasons));
  });
});

// PR 2025 G2 L2: the live-name reason blamed the rehearsal name's parts when only the live rule had them.
test('map: the live-name reason names both sides and the live entry by place', async (t) => {
  await t.test('only the live side is a naming rule', () => {
    const map = mapExample();
    resource(map, 'rehearsal-ai-key').live_name = 'app-ai-{env}';
    const result = MAP.checkMap(map);
    const live = result.reasons.filter((reason) => reason.code === MAP.REASONS.REHEARSAL_NAME_IS_LIVE);
    assert.equal(live.length, 1, JSON.stringify(result.reasons));
    assert.match(live[0].detail, /^resources\[3\]\.name can be a live name once the \{\.\.\.\} parts of it or of a live naming rule are filled in/);
    assert.match(live[0].detail, /resources\[3\]\.live_name/);
    assert.doesNotMatch(live[0].detail, /once its \{\.\.\.\} parts/);
  });
  await t.test('every live entry it can match is named, by the CLI too', () => {
    const map = mapExample();
    resource(map, 'rehearsal-database').name = 'app-{run}';
    const result = MAP.checkMap(map);
    const live = result.reasons.find((reason) => reason.code === MAP.REASONS.REHEARSAL_NAME_IS_LIVE);
    assert.ok(live, JSON.stringify(result.reasons));
    assert.match(live.detail, /^resources\[1\]\.name can be a live name/);
    for (const place of ['resources[1].live_name', 'resources[2].live_name', 'resources[3].live_name']) assert.ok(live.detail.includes(place), place);
    assert.ok(!live.detail.includes('resources[0].live_name'), 'live app cannot be filled from app-{run}');
    const run = cli(mapCheckerPath, [scratch(t, 'map.json', map)]);
    assert.equal(run.status, 2, run.stderr);
    assert.ok(run.stdout.includes('resources[2].live_name'));
    // PR 2035 G2 L2: places only, never a live value.
    assertNoEcho(result, ...map.resources.map((entry) => entry.live_name));
    assertNoEcho(JSON.parse(run.stdout), ...map.resources.map((entry) => entry.live_name));
  });
  await t.test('the live value never prints, even when it is the only match', () => {
    const map = mapExample();
    const value = 'zq-live-{env}-qz';
    resource(map, 'rehearsal-ai-key').live_name = value;
    resource(map, 'rehearsal-ai-key').name = 'zq-live-rehearsal-qz';
    const result = MAP.checkMap(map);
    assert.ok(codes(result).includes(MAP.REASONS.REHEARSAL_NAME_IS_LIVE), JSON.stringify(result.reasons));
    assertNoEcho(result, value, 'zq-live');
  });
});

// PR 2035 G2 L1: the place list named every matching live entry, so output grew with resources squared.
test('map: the live-name reason lists at most 3 places, and a map where every name meets every live name stays small', async (t) => {
  await t.test('3 places, then "and more"', () => {
    const map = mapExample();
    for (let i = 0; i < 6; i += 1) {
      map.resources.push({ ...resource(map, 'rehearsal-app'), id: `extra-${i}`, name: `extra-rehearsal-${i}`, live_name: `app-x${i}`, env_names: [] });
    }
    resource(map, 'rehearsal-database').name = 'app-{run}';
    const live = MAP.checkMap(map).reasons.find((reason) => reason.code === MAP.REASONS.REHEARSAL_NAME_IS_LIVE);
    assert.ok(live);
    assert.match(live.detail, /it can be the live name at resources\[1\]\.live_name, resources\[2\]\.live_name, resources\[3\]\.live_name and more;/);
    assert.ok(!live.detail.includes('resources[4]'), live.detail);
  });
  // PR 2035 G2d L5: a mutant that said "and more" at exactly 3 matches passed every test.
  await t.test('exactly 3 places: all listed, no "and more"', () => {
    const map = mapExample();
    resource(map, 'rehearsal-database').name = 'app-{run}';
    const live = MAP.checkMap(map).reasons.find((reason) => reason.code === MAP.REASONS.REHEARSAL_NAME_IS_LIVE);
    assert.ok(live);
    assert.match(live.detail, /it can be the live name at resources\[1\]\.live_name, resources\[2\]\.live_name, resources\[3\]\.live_name; /);
    assert.doesNotMatch(live.detail, /and more/);
  });
  // PR 2035 G2d L5: the scan stops at the 4th match. Without that stop, 5,000 names against
  // 5,000 live names take at least 25,000,000 compare steps, past the whole-map step limit, so the
  // map also fails MAP_INVALID: this is caught by the result, not by the timeout.
  await t.test('5,000 resources that all meet every live name: exit 2, small output, quickly', () => {
    assert.ok(5000 * 5000 > MAP.COMPARE_STEPS, 'a scan with no early stop must run past the step limit');
    const resources = [];
    for (let i = 0; i < 5000; i += 1) {
      resources.push({ id: `r${i}`, kind: 'database', name: `a${i}{x}`, live_name: 'a{y}', creator: 'rehearsal', per_run: true, delete_step: 'delete it', secret_source: 'none', env_names: [] });
    }
    const map = { schema: MAP.MAP_SCHEMA, app_env_names: [], settings_env_names: [], resources, cleanup: { buckets: [] } };
    // Bounded: 09c4fc8 listed every place and ran out of string length after about 40 s (exit 1).
    const run = spawnSync(process.execPath, [mapCheckerPath, scratch(t, 'map.json', map)], { encoding: 'utf8', timeout: 10000, maxBuffer: 64 * 1024 * 1024 });
    assert.equal(run.status, 2, `${run.signal || ''} ${run.error ? run.error.code : ''} ${(run.stderr || '').slice(0, 300)}`);
    assert.ok(run.stdout.length < 4 * 1024 * 1024, `output ${run.stdout.length} bytes`);
    const result = JSON.parse(run.stdout);
    assert.deepEqual(codes(result), [MAP.REASONS.REHEARSAL_NAME_IS_LIVE]);
    assert.equal(result.reasons.length, 5000);
  });
});

// PR 2035 G2 L3: each pair of names was bounded, the whole map was not. 200 resources with
// 198-character many-part names that never meet took about 80 s.
test('map: name compare work across the whole map is bounded and fails closed past the limit', async (t) => {
  const longRules = (count) => {
    const resources = [];
    for (let i = 0; i < count; i += 1) {
      // Each name fits NAME (up to 197 characters, 48 parts) and is unique. The two sides agree
      // up to the last part, so the walk visits most pairs of places, but no name fits both: one
      // ends in b<i>, the other in c<i>.
      resources.push({
        id: `r${i}`, kind: 'database', name: `a${'{x}a'.repeat(48)}b${i}`, live_name: `a${'a{x}'.repeat(48)}c${i}`,
        creator: 'rehearsal', per_run: true, delete_step: 'delete it', secret_source: 'none', env_names: []
      });
    }
    return { schema: MAP.MAP_SCHEMA, app_env_names: [], settings_env_names: [], resources, cleanup: { buckets: [] } };
  };
  await t.test('200 long many-part naming rules: exit 2 with MAP_INVALID by the CLI, quickly', () => {
    const map = longRules(200);
    // Bounded: main took about 80 s here.
    const run = spawnSync(process.execPath, [mapCheckerPath, scratch(t, 'map.json', map)], { encoding: 'utf8', timeout: 10000 });
    assert.equal(run.status, 2, `${run.signal || ''} ${run.error ? run.error.code : ''} ${(run.stderr || '').slice(0, 300)}`);
    const result = JSON.parse(run.stdout);
    assert.equal(result.verdict, 'FAIL');
    assert.equal(result.standing_ok_covers, null);
    assert.deepEqual(codes(result), [MAP.REASONS.MAP_INVALID]);
    assert.equal(result.reasons.length, 1, JSON.stringify(result.reasons));
    const match = /^resource names not compared with the live names: (\d+)\. Each counts as one that can be live/.exec(result.reasons[0].detail);
    assert.ok(match && Number(match[1]) >= 1 && Number(match[1]) <= 200, result.reasons[0].detail);
    assertNoEcho(result, map.resources[0].name, map.resources[0].live_name);
  });
  await t.test('a name not compared in full is no rehearsal bucket', () => {
    const map = longRules(200);
    map.resources[199].kind = MAP.BUCKET_KIND;
    map.cleanup.buckets = [map.resources[199].name];
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.CLEANUP_NOT_REHEARSAL, MAP.REASONS.MAP_INVALID], JSON.stringify(result.reasons));
  });
  await t.test('a large ordinary map stays within the limit and passes', () => {
    const map = mapExample();
    for (let i = 0; i < 300; i += 1) {
      map.resources.push({ ...resource(map, 'rehearsal-app'), id: `svc-${i}`, name: `svc-${i}-rehearsal-{run}`, live_name: `svc-${i}`, env_names: [] });
    }
    const result = MAP.checkMap(map);
    assert.equal(result.verdict, 'PASS', JSON.stringify(result.reasons.slice(0, 3)));
  });
});

// PR 2013 G2 L3: cleanup's rehearsal-bucket compare had no test of its own.
test('map: cleanup naming a bucket rule that can fill to a live name gets CLEANUP_NOT_REHEARSAL', async (t) => {
  for (const spelling of ['app-files{run}', 'app-f{x}s']) {
    await t.test(spelling, () => {
      const map = mapExample();
      resource(map, 'rehearsal-bucket').name = spelling;
      map.cleanup.buckets = [spelling];
      const result = MAP.checkMap(map);
      assert.ok(codes(result).includes(MAP.REASONS.CLEANUP_NOT_REHEARSAL), JSON.stringify(result.reasons));
      assert.equal(result.standing_ok_covers, null);
    });
  }
});

// PR 2053 G2 L1: two mutants passed every test. One counted at most one name not compared (the
// 200-rule test took any count from 1 to 200); one kept a cleanup bucket's name in its own case, so
// a mixed-case rehearsal bucket named in cleanup falsely failed.
test('map: the not-compared count is exact, and a mixed-case rehearsal bucket named in cleanup passes', async (t) => {
  await t.test('N one-step pairs leave N - floor(COMPARE_STEPS / N) names not compared', () => {
    // a<i> never meets b<j>: each pair takes one step, so each name takes N steps and the limit
    // covers exactly floor(COMPARE_STEPS / N) names.
    const count = 20000;
    const resources = [];
    for (let i = 0; i < count; i += 1) {
      resources.push({ id: `r${i}`, kind: 'database', name: `a${i}`, live_name: `b${i}`, creator: 'rehearsal', per_run: true, delete_step: 'delete it', secret_source: 'none', env_names: [] });
    }
    const map = { schema: MAP.MAP_SCHEMA, app_env_names: [], settings_env_names: [], resources, cleanup: { buckets: [] } };
    const expected = count - Math.floor(MAP.COMPARE_STEPS / count);
    assert.equal(expected, 19750);
    const result = MAP.checkMap(map);
    assert.deepEqual(codes(result), [MAP.REASONS.MAP_INVALID]);
    assert.equal(result.reasons.length, 1, JSON.stringify(result.reasons.slice(0, 3)));
    assert.match(result.reasons[0].detail, new RegExp(`^resource names not compared with the live names: ${expected}\\. `));
  });
  await t.test('the rehearsal bucket name in mixed case, named the same in cleanup, passes', () => {
    const map = mapExample();
    resource(map, 'rehearsal-bucket').name = 'App-Files-Rehearsal';
    map.cleanup.buckets = ['App-Files-Rehearsal'];
    const result = MAP.checkMap(map);
    assert.equal(result.verdict, 'PASS', JSON.stringify(result.reasons));
    assert.deepEqual(result.standing_ok_covers.empty, ['rehearsal-bucket']);
  });
});

// ---- live-data case manifest checker ----

function casesExample() {
  return example(casesExamplePath);
}

test('cases: the example passes and gives its hash and case count', () => {
  const result = CASES.checkCases(casesExample());
  assert.equal(result.verdict, 'PASS', JSON.stringify(result.reasons));
  assert.match(result.cases_sha256, /^[0-9a-f]{64}$/);
  assert.equal(result.case_count, casesExample().cases.length);
});

test('cases: a non-opaque field fails and is never echoed', async (t) => {
  // Record contents written next to the id: each is a field other than id, reason and approval.
  const extra = [
    ['an email', 'email', 'jane.doe@example.com'],
    ['a name', 'customer_name', 'Jane Doe'],
    ['free text', 'notes', 'the order disputed last week'],
    ['an innocent-looking field', 'label', 'x']
  ];
  for (const [name, field, value] of extra) {
    await t.test(`extra field: ${name}`, () => {
      const manifest = casesExample();
      manifest.cases[1][field] = value;
      const result = CASES.checkCases(manifest);
      assert.deepEqual(codes(result), [CASES.REASONS.FIELD_NOT_OPAQUE]);
      assert.ok(result.reasons[0].detail.startsWith('cases[1] '), result.reasons[0].detail);
      assertNoEcho(result, value, field);
    });
  }
  const ids = [
    ['email-shaped', 'jane.doe@example.com'],
    ['name-shaped', 'Jane Doe'],
    ['name in one word', 'JaneDoe'],
    ['name with a dot', 'jane.doe'],
    ['free text', 'customer who reported the export bug'],
    ['an address', 'example.com/orders/48213'],
    ['a short word', 'order'],
    ['a prefixed word with no digit', 'cus_janedoeee'],
    ['upper-case hex', 'DEADBEEF01'],
    ['a 26-letter word with no digit', 'ABCDEFGHJKMNPQRSTVWXYZABCD'],
    // PR 2060 G2 L2: a prefix and a name with a number (a birth year, a date) fit the token shape.
    ['a prefixed name and a year', 'jane-smith1985'],
    ['a prefixed name and a date', 'john_doe19900101'],
    ['a prefixed joined name and digits', 'user-JaneDoe42'],
    ['a prefixed given name and digits', 'tan_WeiMing88'],
    ['a prefixed number and a name', 'user_1985JaneDoe'],
    // PR 2086 G2 L1: the edges of the word-next-to-a-number rule, 2 letters and 1 digit, each way.
    ['two letters before a date', 'x_jo19850101'],
    ['a date before two letters', 'x_19850101jo'],
    ['a name before one digit', 'x_janedoe1'],
    ['one digit before a name', 'x_1janedoe'],
    // PR 2086 G2 L5: outside the prefix and token limits the FIELD_NOT_OPAQUE detail names.
    ['a token under 8 characters', 'inv_A1B2'],
    ['a token over 40 characters', `inv_${'a1'.repeat(20)}b`],
    ['an upper-case prefix', 'INV_a1b2c3d4'],
    ['a dot after the prefix', 'inv.a1b2c3d4'],
    ['a prefix over 8 letters', 'abcdefghi_a1b2c3d4'],
    // PR 2093 G2 L1: the two lowest limits, an empty prefix and a 7-character token.
    ['no prefix before the separator', '_a1b2c3d4'],
    ['a 7-character token', 'inv_a1b2c3d'],
    // PR 2093 G2 L3: a lower-case ULID is refused, so the detail and guide say upper-case.
    ['a lower-case ULID', '01arz3ndektsv4rrffq69g5fav'],
    ['a 65-digit number', '1'.repeat(65)],
    ['empty', ''],
    ['a JSON number', 48213],
    ['missing', undefined]
  ];
  for (const [name, id] of ids) {
    await t.test(`id: ${name}`, () => {
      const manifest = casesExample();
      if (id === undefined) delete manifest.cases[0].id;
      else manifest.cases[0].id = id;
      const result = CASES.checkCases(manifest);
      assert.deepEqual(codes(result), [CASES.REASONS.FIELD_NOT_OPAQUE]);
      if (typeof id === 'string' && id) assertNoEcho(result, id);
    });
  }
  await t.test('the not-opaque detail names the prefix and token limits', () => {
    // PR 2086 G2 L5: without them, inv_A1B2 or INV_a1b2c3d4 is refused while told its shape is allowed.
    const manifest = casesExample();
    manifest.cases[0].id = 'inv_A1B2';
    const [reason] = CASES.checkCases(manifest).reasons;
    assert.equal(reason.code, CASES.REASONS.FIELD_NOT_OPAQUE);
    for (const limit of ['a prefix of 1 to 8 lower-case letters', 'then _ or -', 'a token of 8 to 40 letters and digits', 'an upper-case ULID']) {
      assert.ok(reason.detail.includes(limit), `the detail should say: ${limit}`);
    }
  });
  for (const [name, id] of HOSTILE('doc_7k2m9q4x')) {
    await t.test(`id doc_7k2m9q4x ${name} is not opaque`, () => {
      const manifest = casesExample();
      manifest.cases[0].id = id;
      assert.deepEqual(codes(CASES.checkCases(manifest)), [CASES.REASONS.FIELD_NOT_OPAQUE]);
    });
  }
  const opaqueIds = [
    ['a number as text', '9007199254740993'],
    ['a 21-digit number', '123456789012345678901'],
    ['a 64-digit number', '9'.repeat(64)],
    ['a UUID', '3F2C9A1E-7B4D-4C2A-9E8F-1A2B3C4D5E6F'],
    ['lower-case hex', '0123456789abcdef'],
    ['64 lower-case hex characters', '0123456789abcdef'.repeat(4)],
    ['a ULID', '01ARZ3NDEKTSV4RRFFQ69G5FAV'],
    ['a prefix and a token', 'cus_8f3K2m9Q'],
    ['a prefix and a token with one digit inside', 'cus_NffrFeUfNV2Hib'],
    ['a prefix and a long token', 'ch_3MmlLrLkdIwHu7ix0snN0B15'],
    ['a prefix and a number', 'inv_00012345'],
    ['a prefix, one letter and a number', 'ord-A0001234'],
    ['a prefix, a number and one letter', 'ord-0001234b'],
    ['an 8-letter prefix', 'abcdefgh_a1b2c3d4'],
    ['a 1-letter prefix', 'a_a1b2c3d4'],
    ['a 40-character token', `inv_${'a1'.repeat(20)}`]
  ];
  for (const [name, id] of opaqueIds) {
    await t.test(`opaque id passes: ${name}`, () => {
      const manifest = casesExample();
      manifest.cases[0].id = id;
      assert.equal(CASES.checkCases(manifest).verdict, 'PASS');
    });
  }
});

test('cases: a record without the owner\'s approval fails and is never echoed', async (t) => {
  const approvals = [
    ['missing', undefined],
    ['empty', ''],
    ['null', null],
    ['a quote, not a reference', 'owner said yes in chat'],
    ['an email address', 'owner@example.com'],
    ['not text', true],
    ['too long', 'x'.repeat(201)]
  ];
  for (const [name, approval] of approvals) {
    await t.test(name, () => {
      const manifest = casesExample();
      if (approval === undefined) delete manifest.cases[2].approval;
      else manifest.cases[2].approval = approval;
      const result = CASES.checkCases(manifest);
      assert.deepEqual(codes(result), [CASES.REASONS.CASE_UNAPPROVED]);
      assert.ok(result.reasons[0].detail.startsWith('cases[2].approval '), result.reasons[0].detail);
      if (typeof approval === 'string' && approval) assertNoEcho(result, approval);
    });
  }
  await t.test('one approved case does not cover another', () => {
    const manifest = casesExample();
    delete manifest.cases[3].approval;
    const result = CASES.checkCases(manifest);
    assert.deepEqual(result.reasons.map((reason) => reason.code), [CASES.REASONS.CASE_UNAPPROVED]);
    assert.equal(result.case_count, null);
  });
});

test('cases: a missing clean-up step fails', async (t) => {
  const cases = [
    ['no cleanup', (manifest) => { delete manifest.cleanup; }],
    ['cleanup is not an object', (manifest) => { manifest.cleanup = 'delete it'; }],
    ['no step', (manifest) => { delete manifest.cleanup.step; }],
    ['blank step', (manifest) => { manifest.cleanup.step = '   '; }],
    ['no read-back', (manifest) => { delete manifest.cleanup.read_back; }],
    ['empty read-back', (manifest) => { manifest.cleanup.read_back = ''; }]
  ];
  for (const [name, change] of cases) {
    await t.test(name, () => {
      const manifest = casesExample();
      change(manifest);
      assert.deepEqual(codes(CASES.checkCases(manifest)), [CASES.REASONS.CLEANUP_MISSING]);
    });
  }
});

test('cases: a secret anywhere stops the check and is never echoed', async (t) => {
  const places = [
    ['in an approval', (manifest, value) => { manifest.cases[0].approval = value; }],
    ['in an id', (manifest, value) => { manifest.cases[0].id = value; }],
    ['in the clean-up step', (manifest, value) => { manifest.cleanup.step = `delete it with ${value}`; }]
  ];
  for (const [name, put] of places) {
    for (const value of [AWS_KEY, OPENAI_KEY]) {
      await t.test(`${name}: ${value.slice(0, 2)}`, () => {
        const manifest = casesExample();
        put(manifest, value);
        const result = CASES.checkCases(manifest);
        assert.deepEqual(codes(result), [CASES.REASONS.SECRET_IN_CASES]);
        assertNoEcho(result, value);
      });
    }
  }
  await t.test('a field named like a secret holding a value', () => {
    const manifest = casesExample();
    manifest.cases[0].password = PLAIN_SECRET;
    const result = CASES.checkCases(manifest);
    assert.deepEqual(codes(result), [CASES.REASONS.SECRET_IN_CASES]);
    assertNoEcho(result, PLAIN_SECRET);
  });
});

// PR 2060 G2 L1: a secret's place printed its whole key path, so key names from a pasted record
// (an email or a person's name used as a key) reached the output.
test('cases: a secret is placed only by the manifest\'s own fields, never by a pasted key', async (t) => {
  const BEARER = ['Bear', 'er ', 'a1b2c3d4e5f6g7h8i9j0k1l2'].join('');
  const EMAIL_KEY = 'jane.doe@example.com';
  const places = [
    ['an email key over a field named like a secret', 'cases[0]', (manifest) => {
      manifest.cases[0].contacts = { [EMAIL_KEY]: { password: PLAIN_SECRET } };
    }, [EMAIL_KEY, PLAIN_SECRET]],
    ['an email key holding a bearer-shaped value', 'cases[1]', (manifest) => {
      manifest.cases[1].notes = { [EMAIL_KEY]: BEARER };
    }, [EMAIL_KEY, BEARER]],
    ['a person\'s name in a key named like a secret', 'cases[0]', (manifest) => {
      manifest.cases[0].extra = { 'Jane Doe api_key': PLAIN_SECRET };
    }, ['Jane Doe api_key', PLAIN_SECRET]],
    ['a secret-shaped key under an email key', 'cases[0]', (manifest) => {
      manifest.cases[0].extra = { [EMAIL_KEY]: { [OPENAI_KEY]: 1 } };
    }, [EMAIL_KEY, OPENAI_KEY]],
    ['an email key in the clean-up', 'cleanup', (manifest) => {
      manifest.cleanup.owner = { [EMAIL_KEY]: AWS_KEY };
    }, [EMAIL_KEY, AWS_KEY]],
    ['a top-level personal key', 'a top-level field', (manifest) => {
      manifest['Jane Doe'] = OPENAI_KEY;
    }, ['Jane Doe', OPENAI_KEY]],
    ['a top-level personal key named like a secret', 'a top-level field', (manifest) => {
      manifest['Jane Doe token'] = PLAIN_SECRET;
    }, ['Jane Doe token', PLAIN_SECRET]]
  ];
  for (const [name, place, put, values] of places) {
    await t.test(name, () => {
      const manifest = casesExample();
      put(manifest);
      const result = CASES.checkCases(manifest);
      assert.deepEqual(codes(result), [CASES.REASONS.SECRET_IN_CASES]);
      assertNoEcho(result, ...values, 'Jane', 'jane', 'example.com');
      assert.deepEqual(result.reasons.map((reason) => reason.detail.split(' holds ')[0]), [place]);
    });
  }
  await t.test('several secrets: one reason per manifest field, in order', () => {
    const manifest = casesExample();
    manifest['Jane Doe'] = OPENAI_KEY;
    manifest.cases[1].notes = { [EMAIL_KEY]: BEARER, other: AWS_KEY };
    manifest.cases[0].approval = AWS_KEY;
    manifest.cleanup.step = `delete it with ${OPENAI_KEY}`;
    const result = CASES.checkCases(manifest);
    assertNoEcho(result, EMAIL_KEY, 'Jane', BEARER, AWS_KEY, OPENAI_KEY);
    assert.deepEqual(result.reasons.map((reason) => reason.detail.split(' holds ')[0]),
      ['cases[0]', 'cases[1]', 'cleanup', 'a top-level field']);
  });
  // PR 2060 G2d L3: a `cases` that is not a list is placed as `cases`, and fails (exit 2) rather
  // than crashing (exit 1) on a list-only walk.
  const nonLists = [
    ['an object', () => ({ [EMAIL_KEY]: { password: PLAIN_SECRET } }), [EMAIL_KEY, PLAIN_SECRET]],
    ['a string', () => `copy with ${OPENAI_KEY}`, [OPENAI_KEY]]
  ];
  for (const [name, make, values] of nonLists) {
    await t.test(`cases as ${name} holding a secret is placed as cases`, (tt) => {
      const manifest = casesExample();
      manifest.cases = make();
      const result = CASES.checkCases(manifest);
      assert.deepEqual(result.reasons.map((reason) => reason.code), [CASES.REASONS.SECRET_IN_CASES]);
      assert.deepEqual(result.reasons.map((reason) => reason.detail.split(' holds ')[0]), ['cases']);
      assertNoEcho(result, ...values, 'jane', 'example.com');
      const run = cli(casesCheckerPath, [scratch(tt, 'live-cases.json', manifest)]);
      assert.equal(run.status, 2, run.stderr);
      for (const value of values) assert.ok(!run.stdout.includes(value) && !run.stderr.includes(value), 'the CLI must not print it');
    });
  }
  await t.test('the CLI output carries no pasted key either', (tt) => {
    const manifest = casesExample();
    manifest.cases[0].contacts = { [EMAIL_KEY]: { password: PLAIN_SECRET } };
    const run = cli(casesCheckerPath, [scratch(tt, 'live-cases.json', manifest)]);
    assert.equal(run.status, 2);
    assert.ok(!run.stdout.includes(EMAIL_KEY) && !run.stderr.includes(EMAIL_KEY), 'the CLI must not print the key');
    assert.ok(!run.stdout.includes(PLAIN_SECRET), 'the CLI must not print the value');
  });
});

test('cases: the shape is closed and fails closed', async (t) => {
  const cases = [
    ['unknown top field', (manifest) => { manifest.copy_of = 'live'; }],
    ['no cases', (manifest) => { manifest.cases = []; }],
    ['cases not a list', (manifest) => { manifest.cases = {}; }],
    ['a case that is not an object', (manifest) => { manifest.cases.push('48213'); }],
    ['the same record twice', (manifest) => { manifest.cases.push({ ...manifest.cases[0] }); }],
    ['an unknown cleanup field', (manifest) => { manifest.cleanup.when = 'later'; }],
    ['a reason off the list', (manifest) => { manifest.cases[0].reason = 'misc'; }],
    ['no reason', (manifest) => { delete manifest.cases[0].reason; }]
  ];
  for (const [name, change] of cases) {
    await t.test(name, () => {
      const manifest = casesExample();
      change(manifest);
      assert.deepEqual(codes(CASES.checkCases(manifest)), [CASES.REASONS.CASES_INVALID]);
    });
  }
  for (const [name, reason] of HOSTILE('bug_repro')) {
    await t.test(`reason bug_repro ${name} fails`, () => {
      const manifest = casesExample();
      manifest.cases[0].reason = reason;
      assert.deepEqual(codes(CASES.checkCases(manifest)), [CASES.REASONS.CASES_INVALID]);
    });
  }
  for (const [name, schema] of HOSTILE(CASES.CASES_SCHEMA)) {
    await t.test(`schema ${name} fails`, () => {
      const manifest = casesExample();
      manifest.schema = schema;
      assert.deepEqual(codes(CASES.checkCases(manifest)), [CASES.REASONS.CASES_INVALID]);
    });
  }
  for (const reason of CASES.CASE_REASONS) {
    await t.test(`reason ${reason} passes`, () => {
      const manifest = casesExample();
      manifest.cases[0].reason = reason;
      assert.equal(CASES.checkCases(manifest).verdict, 'PASS');
    });
  }
  await t.test('not an object', () => {
    for (const value of [null, [], 'cases', 3]) assert.deepEqual(codes(CASES.checkCases(value)), [CASES.REASONS.CASES_INVALID]);
  });
});

test('cases: CLI exit codes and no echo of unreadable input', (t) => {
  assert.equal(cli(casesCheckerPath, [casesExamplePath]).status, 0);
  const bad = casesExample();
  bad.cases[0].email = 'jane.doe@example.com';
  const failed = cli(casesCheckerPath, [scratch(t, 'cases.json', bad)]);
  assert.equal(failed.status, 2);
  assert.equal(JSON.parse(failed.stdout).verdict, 'FAIL');
  assert.ok(!failed.stdout.includes('jane.doe'));
  assert.equal(cli(casesCheckerPath, []).status, 1);
  assert.equal(cli(casesCheckerPath, ['--names']).status, 1);
  const broken = cli(casesCheckerPath, [scratch(t, 'broken.json', `{"id": "jane.doe@example.com" ${PLAIN_SECRET}`)]);
  assert.equal(broken.status, 1);
  assert.ok(!broken.stderr.includes(PLAIN_SECRET));
  assert.ok(!broken.stderr.includes('jane.doe'));
});

test('copied live data guidance covers every privacy guard and links the live-read approval', () => {
  const guide = fs.readFileSync(path.join(skillRoot, 'references', 'rehearsal.md'), 'utf8');
  const section = guide.slice(guide.indexOf('## Copied live data'), guide.indexOf('## Approvals'));
  assert.ok(section.length > 100, 'rehearsal.md should have a Copied live data section before Approvals');
  for (const guard of ["The owner's OK per run", 'A copy only', 'Outbound off', 'No other access', 'Metadata-only results', 'Removal by the next day']) {
    assert.ok(section.includes(`**${guard}:**`), `the section should cover: ${guard}`);
  }
  assert.ok(section.includes('(../SKILL.md)'), 'the section should link this skill for the live-read approval');
  assert.ok(section.includes('(release-uat.md)'), 'the section should link the release UAT live_copy rules');
  assert.ok(section.includes('(../templates/live-cases.example.json)'), 'the section should link the example manifest');
  for (const reason of CASES.CASE_REASONS) assert.ok(section.includes('`' + reason + '`'), `the section should name reason ${reason}`);
  assert.ok(section.includes('**Pass A') && section.includes('**Pass B'), 'the section should describe both passes');
});

test('the opaque id guidance names the shape limits and its examples behave as it says', () => {
  // PR 2086 G2 L4 and L5: the guide named "a name with a number" as failing while some pass,
  // and left out the prefix and token limits.
  const guide = fs.readFileSync(path.join(skillRoot, 'references', 'rehearsal.md'), 'utf8');
  const start = guide.indexOf('`node <this skill>/scripts/live-cases-check.cjs');
  assert.ok(start > 0, 'rehearsal.md should describe the live-data case checker');
  const paragraph = guide.slice(start, guide.indexOf('\n', start));
  for (const limit of ['a prefix of 1 to 8 lower-case letters', 'then `_` or `-`', 'a token of 8 to 40 letters and digits', 'an upper-case ULID']) {
    assert.ok(paragraph.includes(limit), `the guide should say: ${limit}`);
  }
  const verdict = (id) => {
    // One case only, as the example already lists doc_7k2m9q4x.
    const manifest = casesExample();
    manifest.cases = [{ ...manifest.cases[0], id }];
    return CASES.checkCases(manifest).verdict;
  };
  // PR 2093 G2 L2: each example id is checked against the sentence the guide puts it in, so a
  // rewrite that moves an id to the other side, or adds one the checker disagrees with, fails.
  // PR 2100 G2 L1: every backticked example in the paragraph is checked. A sentence says pass
  // ("An opaque id is", "pass" or "passes") or fail ("fail" or "fails"); an example in a sentence
  // that says neither fails the test, so no example can sit in the guide unchecked. Only the file
  // and field names below are not examples.
  const NOT_EXAMPLES = new Set(['live-cases.json', 'cases', 'schema', 'cleanup']);
  const side = (sentence) => {
    const passes = sentence.startsWith('An opaque id is') || /\bpass(es)?\b/.test(sentence);
    const fails = /\bfails?\b/.test(sentence);
    assert.ok(!(passes && fails), `a sentence should say one way: ${sentence}`);
    return passes ? 'PASS' : fails ? 'FAIL' : null;
  };
  const placeExamples = (text) => {
    const placed = { PASS: [], FAIL: [] };
    for (const sentence of text.split(/(?<=\.)\s+(?=[A-Z])/)) {
      const expected = side(sentence);
      // Backticked examples; single characters are the `_` and `-` separators.
      const ids = [...sentence.matchAll(/`([^`\s]{2,})`/g)].map((match) => match[1]).filter((id) => !NOT_EXAMPLES.has(id));
      assert.ok(expected || ids.length === 0, `say whether ${ids.join(', ')} passes or fails in: ${sentence}`);
      for (const id of ids) {
        placed[expected].push(id);
        assert.equal(verdict(id), expected, `${id} should ${expected} as its sentence in the guide says`);
      }
    }
    return placed;
  };
  const placed = placeExamples(paragraph);
  // Rewrites the check must refuse: a passing id in the short-tokens sentence, a lower-case ULID said
  // to pass, and an example in a sentence that says neither. A lower-case ULID said to fail is fine.
  const lowerUlid = '01arz3ndektsv4rrffq69g5fav';
  for (const [name, rewrite] of Object.entries({
    'passing id said to fail': paragraph.replace('Some random short tokens fail too.', 'Some random short tokens, such as `doc_7k2m9q4x`, fail too.'),
    'lower-case ULID said to pass': `${paragraph} A lower-case ULID such as \`${lowerUlid}\` passes.`,
    'example in an unmarked sentence': `${paragraph} A common shape is \`doc_7k2m9q4x\`.`
  })) {
    assert.notEqual(rewrite, paragraph, name);
    assert.throws(() => placeExamples(rewrite), assert.AssertionError, name);
  }
  assert.ok(placeExamples(`${paragraph} A lower-case ULID such as \`${lowerUlid}\` fails.`).FAIL.includes(lowerUlid));
  const said = {
    PASS: ['doc_7k2m9q4x', 'smith_19850101', 'user_Jane1985Doe'],
    FAIL: ['jane-smith1985', 'inv-INV2024001', 'sku_ABCD1234']
  };
  for (const [expected, ids] of Object.entries(said)) {
    for (const id of ids) {
      assert.ok(placed[expected].includes(id), `the guide should cite ${id} in a sentence that says it ${expected === 'PASS' ? 'passes' : 'fails'}`);
    }
  }
});
