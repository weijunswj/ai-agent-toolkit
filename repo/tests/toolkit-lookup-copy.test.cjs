'use strict';

// The lookup's copy on this computer can be damaged, foreign, deleted or written by two at once, and no
// search ever mixes two copies or trusts a broken one.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { LookupWorld } = require('./support/lookup-world.cjs');
const { refresh } = require('../scripts/toolkit-lookup.cjs');

const FILE = 'example-owner--example-repo.json';
const fullReads = world => world.calls.filter(call => call.includes('/issues?state=all&sort=created') && call.endsWith('&page=1')).length;

function worldOf(t, options = {}) {
  const world = new LookupWorld({ issues: [{ number: 5, title: 'Parcels', body: `- [ ] Parcels are tracked\n${'x'.repeat(3000)}` }], comments: [{ id: 1, issue: 5, body: `Parcels leave on Mondays. ${'y'.repeat(3000)}` }], ...options });
  t.after(() => world.close());
  return world;
}

test('a damaged, cut short, older or foreign copy is thrown away and read again in full', async t => {
  const world = worldOf(t);
  const file = path.join(world.directory, FILE);
  await world.command('--find', 'parcels');
  assert.equal(fullReads(world), 1);
  await world.command('--find', 'parcels');
  assert.equal(fullReads(world), 1, 'a good copy is used again');
  const good = fs.readFileSync(file, 'utf8');
  const value = JSON.parse(good);
  assert.equal(value.comments[0].body.length, 1200, 'the start of a comment is kept');
  assert.ok(value.issues[0].body.length > 3000, 'a task\'s page is kept whole');
  const broken = [good.slice(0, good.length / 2), '', 'null', JSON.stringify({ ...value, schema: 'toolkit.lookup-copy.v0' }), JSON.stringify({ ...value, repository: 'example-owner/another' }),
    JSON.stringify({ ...value, read_at: 'soon' }), JSON.stringify({ ...value, comments: [{ id: 1 }] }), JSON.stringify({ ...value, issues: [{ ...value.issues[0], body: null }] })];
  for (const [k, text] of broken.entries()) {
    fs.writeFileSync(file, text);
    const { code, text: answer } = await world.command('--find', 'when do parcels leave');
    assert.equal(code, 0);
    assert.match(answer, /checked on GitHub just now[^]*leave on Mondays/);
    assert.equal(fullReads(world), k + 2, text.slice(0, 80));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).comments.map(item => item.id), [1]);
  }
});

test('a copy deleted while it is read is read again in full', async t => {
  const world = worldOf(t);
  await world.command('--find', 'parcels');
  const real = fs.promises;
  world.files = { ...real, readFile: async (file, ...rest) => { await real.rm(file, { force: true }); return real.readFile(file, ...rest); } };
  const { code, text } = await world.command('--find', 'parcels');
  assert.equal(code, 0);
  assert.match(text, /checked on GitHub just now/);
  assert.equal(fullReads(world), 2);
});

test('two that write at once leave one whole copy, and the next search finds what both had', async t => {
  const world = worldOf(t);
  await world.command('--find', 'parcels');
  for (let round = 0; round < 10; round += 1) {
    world.tick();
    const answers = world.command('--find', 'parcels');
    world.add({ id: 10 + round, issue: 5, body: `Parcels note ${round}` });
    await Promise.all([answers, world.command('--find', 'parcels'), refresh(world.parts(world.context))]);
    JSON.parse(fs.readFileSync(path.join(world.directory, FILE), 'utf8'));
  }
  world.tick();
  await world.command('--find', 'parcels');
  const { comments } = JSON.parse(fs.readFileSync(path.join(world.directory, FILE), 'utf8'));
  assert.deepEqual(comments.map(item => item.id).sort((a, b) => a - b), [1, ...Array.from({ length: 10 }, (_, k) => 10 + k)]);
  assert.deepEqual(fs.readdirSync(world.directory), [FILE], 'no draft or mark is left');
});

test('a copy that cannot be saved still gives its answer', async t => {
  const world = worldOf(t);
  world.files = { ...fs.promises, rename: async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } };
  const { code, text } = await world.command('--find', 'when do parcels leave');
  assert.equal(code, 0);
  assert.match(text, /leave on Mondays/);
  assert.match(world.progress, /The copy could not be kept on this computer, so the next search reads GitHub in full again\./);
  assert.deepEqual(fs.readdirSync(world.directory), []);
});

test('only one reads GitHub for the copy at a time, and a stopped one does not block the next', async t => {
  const world = worldOf(t);
  const { copy } = world.parts(world.context);
  const claim = await copy.claim();
  assert.ok(claim);
  fs.utimesSync(path.join(world.directory, `${FILE}.building`), world.now / 1000, world.now / 1000);
  assert.equal(await world.parts(world.context).copy.claim(), null);
  assert.equal(await refresh(world.parts(world.context)), null);
  assert.equal(world.calls.length, 0);
  world.tick(11 * 60 * 1000);
  fs.writeFileSync(path.join(world.directory, `${FILE}.1-1.draft`), 'half');
  assert.equal(await world.command('--refresh').then(({ code }) => code), 0);
  assert.deepEqual(fs.readdirSync(world.directory), [FILE]);
});
