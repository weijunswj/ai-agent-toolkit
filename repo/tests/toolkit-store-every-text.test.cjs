'use strict';

// toolkit store, the rule on what done means: a step says done only when every text it was given is in the store
// under a name it printed; when it cannot read or place one, it stops and names it. A read that failed is never
// "not there". Here: a lost race that conflicts, on many kinds of conflict. Reads that fail and texts a step would
// leave out: toolkit-store-left-out.test.cjs. Later steps: toolkit-store-text-places.test.cjs. Real Git against a local bare repository.
const assert = require('node:assert/strict');
const test = require('node:test');
const { git, world, settled, done, fresh, theirs } = require('./support/toolkit-store-world.cjs');

const SEVEN = 'a\nb\nc\nd\ne\nf\ng\n';
const OURS = SEVEN.replace('d', 'OURS');
const THEIRS = SEVEN.replace('d', 'THEIRS');
const KEPT = /^evidence\/store-conflicts\/\d{8}T\d{6}Z-[0-9a-f]{7}\//;
const save = file => ['save', '--path', file, '--message', 'm'];
const move = (from, to) => ['move', '--from', from, '--to', to, '--message', 'm'];

// Every file of the store below `folder`, and every copy the store keeps of ours.
const inStore = (w, folder) => git(w.base, '--git-dir', w.remote, 'ls-tree', '-r', '--name-only', 'main').split('\n').filter(file => file.startsWith(`${folder}/`) || (KEPT.test(file) && file.includes(`/${folder}/`)));
// Where a step's answer says that a file it was given is now.
const saidAt = (result, file) => (result.kept_ours || [])[(result.conflicts || []).indexOf(file)] || (result.now_at || [])[(result.moved || []).indexOf(file)] || file;

// [label, what the store holds first, our files, their change, the step (a save of our files unless given),
//  the text each of our names must lead to]. Names are below the row's own folder.
const ROWS = [
  ['they moved the file and edited the same line', { 'x.md': SEVEN }, { 'x.md': OURS }, r => { r.mv('x.md', 't.md'); r.put('t.md', THEIRS); }, null, { 'x.md': OURS }, { 't.md': THEIRS }],
  ['they moved its folder and edited the same line', { 'in/x.md': SEVEN, 'in/k.md': 'k\nl\nm\n' }, { 'in/x.md': OURS }, r => { r.mv('in', 'out'); r.put('out/x.md', THEIRS); }, null, { 'in/x.md': OURS }, { 'out/x.md': THEIRS, 'out/k.md': 'k\nl\nm\n' }],
  ['they moved and edited it onto a name of ours', { 'x.md': SEVEN }, { 'x.md': OURS, 't.md': 'our own t\n' }, r => { r.mv('x.md', 't.md'); r.put('t.md', THEIRS); }, null, { 'x.md': OURS, 't.md': 'our own t\n' }, { 't.md': THEIRS }],
  ['they moved its folder and took our new name there', { 'in/x.md': SEVEN, 'in/k.md': 'k\nl\nm\n' }, { 'in/new.md': 'ours\n' }, r => { r.mv('in', 'out'); r.put('out/new.md', 'theirs\n'); }, null, { 'in/new.md': 'ours\n' }, { 'out/new.md': 'theirs\n' }],
  ['they moved it into a folder where we have a file', { 'x.md': SEVEN }, { 'x.md': OURS, t: 'our t\n' }, r => { r.mv('x.md', 't/x.md'); r.put('t/x.md', THEIRS); }, null, { 'x.md': OURS, t: 'our t\n' }, { 't/x.md': THEIRS }],
  ['they moved it, we edited it', { 'x.md': SEVEN }, { 'x.md': OURS }, r => r.mv('x.md', 't.md'), null, { 'x.md': OURS }, {}],
  ['they moved it and edited another line', { 'x.md': SEVEN }, { 'x.md': SEVEN.replace('a', 'OURS') }, r => { r.mv('x.md', 't.md'); r.put('t.md', SEVEN.replace('g', 'THEIRS')); }, null, { 'x.md': SEVEN.replace('a', 'OURS').replace('g', 'THEIRS') }, {}],
  ['they moved the folder, we added to it', { 'in/x.md': SEVEN, 'in/k.md': 'k\nl\nm\n' }, { 'in/new.md': 'ours\n' }, r => r.mv('in', 'out'), null, { 'in/new.md': 'ours\n' }, {}],
  ['our file, their folder', { 'z.md': 'z\n' }, { x: 'ours\n' }, r => r.put('x/y.md', 'theirs\n'), null, { x: 'ours\n' }, { 'x/y.md': 'theirs\n' }],
  ['our folder, their file', { 'z.md': 'z\n' }, { 'x/y.md': 'ours\n' }, r => r.put('x', 'theirs\n'), null, { 'x/y.md': 'ours\n', x: 'theirs\n' }, {}],
  // The correct cases: nothing is kept twice, and nothing stops.
  ['both added it', { 'z.md': 'z\n' }, { 'x.md': 'ours\n' }, r => r.put('x.md', 'theirs\n'), null, { 'x.md': 'ours\n' }, { 'x.md': 'theirs\n' }],
  ['both edited other lines', { 'x.md': SEVEN }, { 'x.md': SEVEN.replace('a', 'OURS') }, r => r.put('x.md', SEVEN.replace('g', 'THEIRS')), null, { 'x.md': SEVEN.replace('a', 'OURS').replace('g', 'THEIRS') }, {}],
  ['both made the same change', { 'x.md': SEVEN }, { 'x.md': OURS }, r => { r.mv('x.md', 't.md'); r.put('t.md', OURS); }, null, { 'x.md': OURS }, {}],
  ['a move of ours, their edit', { 'x.md': SEVEN }, {}, r => r.put('x.md', THEIRS), ['x.md', 'y.md'], { 'y.md': THEIRS }, {}],
  ['a move of ours onto their new file', { 'x.md': SEVEN }, {}, r => r.put('y.md', 'theirs\n'), ['x.md', 'y.md'], { 'y.md': SEVEN }, { 'y.md': 'theirs\n' }],
  ['both moved it', { 'x.md': SEVEN }, {}, r => r.mv('x.md', 't.md'), ['x.md', 'o.md'], { 'o.md': SEVEN }, { 't.md': SEVEN }],
];

test('BREAKS: whatever the store moved or changed meanwhile, every text of ours is in it under a name the answer gives', t => {
  const w = world(t);
  for (const [index, [label, seed, ours, change, moving, lead, stay]] of ROWS.entries()) {
    const folder = `archives/r${index}`;
    const at = name => `${folder}/${name}`;
    const placed = r => ({ put: (file, text) => r.put(at(file), text), mv: (from, to) => r.mv(at(from), at(to)) });
    theirs(w, r => { for (const [file, text] of Object.entries(seed)) r.put(at(file), text); });
    fresh(w);
    for (const [file, text] of Object.entries(ours)) w.write(at(file), text);
    w.hooks.racePushes = [() => theirs(w, r => change(placed(r)))];
    const result = done(w.act(moving ? move(...moving.map(at)) : save(folder)), label);
    for (const [file, text] of Object.entries(lead)) assert.equal(w.remoteFile(saidAt(result, at(file))), text, `${label}: ${file} leads to our text: ${JSON.stringify(result)}`);
    for (const [file, text] of Object.entries(stay)) assert.equal(w.remoteFile(at(file)), text, `${label}: the store keeps ${file}`);
    const files = inStore(w, folder);
    for (const file of files) assert.doesNotMatch(w.remoteFile(file), /^[<>]{7}/m, `${label}: ${file} holds no conflict marks`);
    // One copy beside the store's for each conflict named, and none that is not named.
    assert.deepEqual(files.filter(file => KEPT.test(file)).sort(), [...(result.kept_ours || [])].sort(), label);
    settled(w);
  }
});
