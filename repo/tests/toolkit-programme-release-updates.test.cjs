'use strict';

// The release data updates the sweep runs by itself (runReleaseUpdates). Each row is one invariant:
// the documents and records going in, the registry, and what must come out.
const assert = require('node:assert/strict');
const test = require('node:test');
const { runReleaseUpdates, RELEASE_UPDATES } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');

const NOW = '2026-12-04T00:00:00Z';
const RUNNING = '3.241.0';

// A document that needs the `flag` update until `fixed` is set, stamped by the Toolkit copy that
// wrote it last.
const doc = (stamp, extra = {}) => ({ volatile: stamp ? { toolkit: stamp } : {}, fixed: false, ...extra });

// An entry that counts how often it looks at a document, so a row can show it was skipped unread.
function counted({ id = 'flag', scope = 'parent', per_pass = 5, apply = item => ({ ...item, fixed: true }) } = {}) {
  const seen = { needed: 0, apply: 0 };
  const entry = { id, scope, per_pass, needed: item => { seen.needed += 1; return !item.fixed; }, apply: item => { seen.apply += 1; return apply(item); } };
  return { entry, seen };
}

const ROWS = [
  {
    name: 'a document last written by the copy that recorded the update, or a newer one, is skipped without being read',
    build: () => counted(),
    docs: [doc('3.200.1')], records: { flag: { first: 'T0', last: 'T0', count: 1, toolkit: '3.200.0' } },
    expect: { applied: [], failed: [], needed: 0, fixed: [false], count: 1 },
  },
  {
    name: 'a document an older copy wrote since the update was recorded is read again',
    build: () => counted(),
    docs: [doc('3.199.9')], records: { flag: { first: 'T0', last: 'T0', count: 1, toolkit: '3.200.0' } },
    expect: { applied: [{ id: 'flag', index: 0 }], failed: [], needed: 2, fixed: [true], count: 2, first: 'T0' },
  },
  {
    name: 'a current document with no record is read, and changed only when it needs it',
    build: () => counted(),
    docs: [doc(RUNNING, { fixed: true })], records: {},
    expect: { applied: [], failed: [], needed: 1, fixed: [true], count: undefined },
  },
  {
    name: 'an unstamped document needing the update gets it once, and the run is recorded',
    build: () => counted(),
    docs: [doc(null)], records: undefined,
    expect: { applied: [{ id: 'flag', index: 0 }], failed: [], needed: 2, fixed: [true], count: 1, first: NOW },
  },
  {
    name: 'per_pass caps how many documents one pass changes; the rest wait for the next pass',
    build: () => counted({ per_pass: 1 }),
    docs: [doc(null), doc(null), doc(null)], records: {},
    expect: { applied: [{ id: 'flag', index: 0 }], failed: [], needed: 2, fixed: [true, false, false], count: 1 },
  },
  {
    name: 'an update that throws stops only itself, leaves the document as it was and is not recorded',
    build: () => counted({ apply: () => { throw new Error('broken'); } }),
    docs: [doc(null), doc(null)], records: {},
    expect: { applied: [], failed: [{ id: 'flag', index: 0, message: 'broken' }], needed: 1, fixed: [false, false], count: undefined },
  },
  {
    name: 'an update that leaves the document still needing it fails as unsettled',
    build: () => counted({ apply: item => ({ ...item }) }),
    docs: [doc(null)], records: {},
    expect: { applied: [], failed: [{ id: 'flag', index: 0, message: 'the update left the document still needing it' }], needed: 2, fixed: [false], count: undefined },
  },
  {
    name: 'an entry for another scope does not run',
    build: () => counted({ scope: 'child' }),
    docs: [doc(null)], records: {},
    expect: { applied: [], failed: [], needed: 0, fixed: [false], count: undefined },
  },
];

for (const row of ROWS) {
  test(row.name, () => {
    const { entry, seen } = row.build();
    const input = row.docs.map(item => structuredClone(item));
    const ran = runReleaseUpdates({ docs: input, scope: 'parent', records: row.records, running: RUNNING, now: NOW, registry: [entry] });
    assert.deepEqual(ran.applied, row.expect.applied);
    assert.deepEqual(ran.failed, row.expect.failed);
    assert.equal(seen.needed, row.expect.needed);
    assert.deepEqual(ran.docs.map(item => item.fixed), row.expect.fixed);
    assert.equal(ran.records.flag?.count, row.expect.count);
    if (row.expect.first) assert.deepEqual(ran.records.flag, { first: row.expect.first, last: NOW, count: row.expect.count, toolkit: RUNNING });
    assert.deepEqual(input, row.docs, 'the documents passed in are never changed in place');
  });
}

test('one failing entry does not stop the next entry', () => {
  const broken = counted({ id: 'broken', apply: () => { throw new Error('broken'); } });
  const working = counted({ id: 'working' });
  const ran = runReleaseUpdates({ docs: [doc(null)], scope: 'parent', records: {}, running: RUNNING, now: NOW, registry: [broken.entry, working.entry] });
  assert.deepEqual(ran.failed.map(item => item.id), ['broken']);
  assert.deepEqual(ran.applied, [{ id: 'working', index: 0 }]);
  assert.deepEqual(Object.keys(ran.records), ['working']);
});

test('the shipped list holds parent-scoped, capped, frozen updates', () => {
  assert.deepEqual(RELEASE_UPDATES.map(entry => entry.id), ['legacy-task-classes', 'queue-numbers', 'saved-names']);
  for (const entry of RELEASE_UPDATES) {
    assert.equal(entry.scope, 'parent');
    assert.ok(Number.isInteger(entry.per_pass) && entry.per_pass >= 1);
    assert.ok(Object.isFrozen(entry));
  }
  assert.ok(Object.isFrozen(RELEASE_UPDATES));
});
