'use strict';

// The test config reader (repo/scripts/test-split/config.cjs): .github/toolkit-tests.json holds a
// repository's runner pieces, unclaimed-test ignores, setup, services, secrets and legs. The reader
// is default-deny, and no value it accepts can change the shape of the rendered workflow.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../scripts/test-split/config.cjs');
const shards = require('../scripts/ci-test-shards.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { testConfig, writeTestConfig } = require('./support/test-config-fixture.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const REGEX = '^Result: tests=(?<tests>\\d+) failures=(?<failures>\\d+) skipped=(?<skipped>\\d+)$';
const GENERIC = Object.freeze({ runner: 'generic', id: 'shell-tests', pattern: 'tests/**/*_test.txt', command: ['node', 'tools/run.cjs', '{file}'], count: { regex: REGEX } });
const SERVICE = Object.freeze({ image: 'postgres:16.4', ports: ['5432:5432'], env: { POSTGRES_PASSWORD: 'example-only' }, options: '--health-cmd pg_isready --health-interval 10s' });

const errorsOf = (overrides) => config.configErrors(testConfig(overrides));

test("Toolkit's own test config is usable and binds node --test and the design-system unittest folder", () => {
  const own = config.loadConfig(ROOT);
  assert.deepEqual(config.configErrors(own), []);
  assert.equal(config.CONFIG_REL, '.github/toolkit-tests.json');
  assert.equal(shards.MANIFEST_REL, config.CONFIG_REL, 'the engine reads its legs from the same file');
  assert.deepEqual(config.piecesFrom(own).map((piece) => piece.id), ['node-test', 'unittest']);
  assert.deepEqual(own.pieces[1].dirs, ['skills/frontend-art-direction/tools/design-system-generator/tests']);
  assert.equal(own.setup, true, 'Toolkit legs install dependencies and Python through the setup action');
  assert.deepEqual([own.services, own.secrets], [{}, []]);
  assert.equal(own.history, 'one-commit', 'no test here reads an old commit of this repository');
});

test('a usable config takes every piece kind, services and secrets; the fixture is usable', () => {
  assert.deepEqual(errorsOf({}), []);
  const full = testConfig({ pieces: [{ runner: 'node-test' }, { runner: 'unittest', dirs: ['tests'] }, GENERIC], setup: true, services: { db: SERVICE, cache: { image: 'redis:7' } }, secrets: ['EXAMPLE_TOKEN'], description: 'x', durations_seconds: {} });
  assert.deepEqual(config.configErrors(full), []);
  assert.deepEqual(config.piecesFrom(full).map((piece) => piece.id), ['node-test', 'unittest', 'shell-tests']);
  assert.throws(() => config.piecesFrom(testConfig({ pieces: [] })), /is not usable:\n- pieces must be a non-empty list/);
});

test('the reader refuses every key, piece, service and secret outside its shape', () => {
  const cases = [
    ['not an object', [], /not a JSON object/],
    ['another schema', { schema: 'toolkit-test-shards/v1' }, /schema must be toolkit-tests\/v1/],
    ['an unknown key', { extra: 1 }, /unknown key extra/],
    ['a description that is not text', { description: 7 }, /description must be text/],
    ['no pieces', { pieces: [] }, /pieces must be a non-empty list/],
    ['pieces not a list', { pieces: { runner: 'node-test' } }, /pieces must be a non-empty list/],
    ['an unknown runner', { pieces: [{ runner: 'jest' }] }, /piece 1 must be an object whose runner is one of generic, node-test, unittest/],
    ['options on node-test', { pieces: [{ runner: 'node-test', dirs: ['x'] }] }, /node-test runner takes no options/],
    ['unittest without dirs', { pieces: [{ runner: 'unittest' }] }, /unittest runner takes exactly dirs/],
    ['unittest with a parent folder', { pieces: [{ runner: 'unittest', dirs: ['../x'] }] }, /piece 1:/],
    ['a generic piece without a count', { pieces: [{ ...GENERIC, count: undefined }] }, /piece 1:/],
    ['setup as text', { setup: 'true' }, /setup must be true or false/],
    ['a history of another name', { history: 'some' }, /history must be one of whole, one-commit/],
    ['a number of commits as the history', { history: 1 }, /history must be one of/],
    ['no value for the history', { history: null }, /history must be one of/],
    ['a list for the history', { history: ['one-commit'] }, /history must be one of/],
    ['services as a list', { services: [] }, /services must be an object/],
    ['a service with an unknown key', { services: { db: { ...SERVICE, volumes: ['/x'] } } }, /service db must be an object with image/],
    ['a service name with upper case', { services: { DB: SERVICE } }, /service DB: a name is/],
    ['an image with an expression', { services: { db: { image: '${{ secrets.X }}' } } }, /image must be a plain image name/],
    ['an image with a space', { services: { db: { image: 'postgres 16' } } }, /image must be a plain image name/],
    ['ports as text', { services: { db: { ...SERVICE, ports: '5432:5432' } } }, /ports must be a list/],
    ['an empty port list', { services: { db: { ...SERVICE, ports: [] } } }, /ports must be a list/],
    ['a port range', { services: { db: { ...SERVICE, ports: ['5432-5440:5432'] } } }, /ports must be a list/],
    ['env as a list', { services: { db: { ...SERVICE, env: ['A=b'] } } }, /env must be an object/],
    ['a lower-case env name', { services: { db: { ...SERVICE, env: { password: 'x' } } } }, /env password needs an upper-case name/],
    ['an env value with an expression', { services: { db: { ...SERVICE, env: { A: '${{ secrets.X }}' } } } }, /env A needs/],
    ['an env value with a quote', { services: { db: { ...SERVICE, env: { A: "it's" } } } }, /env A needs/],
    ['a number as an env value', { services: { db: { ...SERVICE, env: { A: 1 } } } }, /env A needs/],
    ['options with a quote', { services: { db: { ...SERVICE, options: "--x 'y'" } } }, /options must be one line/],
    ['secrets as text', { secrets: 'EXAMPLE_TOKEN' }, /secrets must be a list/],
    ['a lower-case secret', { secrets: ['token'] }, /secrets 1 must be an upper-case secret name/],
    ['a GitHub secret', { secrets: ['GITHUB_TOKEN'] }, /does not start with GITHUB_/],
    ['a secret listed twice', { secrets: ['A_TOKEN', 'A_TOKEN'] }, /secrets 2: A_TOKEN is listed twice/],
    ['a bad ignore', { unclaimed_ignores: [{ glob: '../x', reason: 'r' }] }, /repo-relative glob/],
  ];
  for (const [label, overrides, pattern] of cases) {
    const errors = Array.isArray(overrides) ? config.configErrors(overrides) : errorsOf(overrides);
    assert.match(errors.join('\n'), pattern, label);
  }
  for (const key of config.KEYS.filter((name) => !['description', 'durations_seconds', 'history'].includes(name))) {
    const missing = testConfig();
    delete missing[key];
    assert.match(config.configErrors(missing).join('\n'), new RegExp(`${key} is missing`), key);
  }
});

test('no hostile text reaches the workflow through a service, an env value, options or a secret', () => {
  // Line breaks of every kind, byte order marks, tabs, PowerShell quote marks and expression syntax.
  const values = [
    ...hostile.variants('a\nb').map((shape) => shape.text),
    ...Object.values(hostile.POWERSHELL_QUOTES).map((quote) => `a${quote}b`),
    'a\nb', 'a"b', "a'b", 'a\\b', 'a`b', 'a#b', '${{ github.token }}', '$(id)', 'a\tb', 'a: b\n  injected: c',
  ];
  const slots = [
    ['service name', (value) => ({ services: { [value]: SERVICE } })],
    ['image', (value) => ({ services: { db: { image: value } } })],
    ['port', (value) => ({ services: { db: { ...SERVICE, ports: [value] } } })],
    ['env name', (value) => ({ services: { db: { ...SERVICE, env: { [value]: 'x' } } } })],
    ['env value', (value) => ({ services: { db: { ...SERVICE, env: { A: value } } } })],
    ['options', (value) => ({ services: { db: { ...SERVICE, options: value } } })],
    ['secret', (value) => ({ secrets: [value] })],
  ];
  for (const [slot, build] of slots) {
    hostile.expectDefaultDeny(assert, (text) => errorsOf(build(text)).length === 0, values.map((text, index) => ({ id: `${slot}-${index}`, text })));
  }
});

test('the config is read from .github/toolkit-tests.json, and a file that is not JSON stops the reader', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-test-config-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const written = writeTestConfig(root, { secrets: ['EXAMPLE_TOKEN'] });
  assert.deepEqual(config.loadConfig(root), written);
  assert.deepEqual(shards.loadPieces(root).map((piece) => piece.id), ['node-test']);
  assert.deepEqual(shards.loadIgnores(root), []);
  fs.writeFileSync(path.join(root, '.github', 'toolkit-tests.json'), '{ "schema": ');
  assert.throws(() => config.loadConfig(root), SyntaxError);
  fs.rmSync(path.join(root, '.github', 'toolkit-tests.json'));
  assert.throws(() => shards.loadPieces(root), /ENOENT/);
});
