'use strict';

// The shared hostile-input set (support/hostile-inputs.cjs): every family has cases, each case
// holds exactly the code points it names and its source holds none raw, variants yields every
// line-break and byte-order-mark form, timing tells quadratic work from linear (also on a machine
// that stalls long samples), and
// expectDefaultDeny reports accepted cases and stale exceptions.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hostile = require('./support/hostile-inputs.cjs');

// Every case that holds a code point other than printable ASCII and LF, with those code points,
// written out by hand from the case names so the check does not rest on the set's own counting.
const EXPECTED_POINTS = Object.freeze({
  'cr-splits-a-line': [0x0d],
  'nel-splits-a-line': [0x85],
  'ls-splits-a-line': [0x2028],
  'ps-splits-a-line': [0x2029],
  'cr-ends-a-comment': [0x0d],
  'nel-ends-a-comment': [0x85],
  'ls-ends-a-comment': [0x2028],
  'ps-ends-a-comment': [0x2029],
  'cr-after-value-comment': [0x0d],
  'crlf-line-end': [0x0d],
  'crlf-then-lone-cr': [0x0d],
  'shell-backslash-crlf': [0x0d],
  'yaml-escaped-crlf': [0x0d],
  'yaml-escaped-cr': [0x0d],
  'yaml-escaped-nel': [0x85],
  'yaml-escaped-ls': [0x2028],
  'yaml-escaped-ps': [0x2029],
  'tab-indent': [0x09],
  'tab-after-colon': [0x09],
  'nbsp-before-comment': [0xa0],
  'em-space-before-comment': [0x2003],
  'nbsp-after-colon': [0xa0],
  'ideographic-space-after-colon': [0x3000],
  'nbsp-between-words': [0xa0],
  'bom-at-start': [0xfeff],
  'two-boms-at-start': [0xfeff],
  'bom-before-tag-directive': [0xfeff],
  'zero-width-space-in-key': [0x200b],
  'bom-inside-word': [0xfeff],
  'cyrillic-look-alike': [0x0441],
  'non-breaking-hyphen': [0x2011],
  // UTF-16 and UTF-32 read as UTF-8: the byte order mark decodes as replacement characters and
  // every ASCII character carries NUL bytes.
  'utf16-file': [0x00, 0xfffd],
  'utf32-file': [0x00, 0xfffd],
  'bad-utf8-bytes': [0xfffd],
  'guillemet-quote': [0xab, 0xbb],
  'fullwidth-quote-marker': [0xff1e],
  'cr-in-text': [0x0d],
  'nel-in-text': [0x85],
  'ls-in-text': [0x2028],
  'ps-in-text': [0x2029],
  'bom-in-text': [0xfeff],
  'zero-width-space-in-text': [0x200b],
  'cyrillic-look-alike-in-text': [0x0441],
  'non-breaking-hyphen-in-text': [0x2011],
});

test('H-01: every family has cases, ids are unique, and each case holds exactly the code points it names', () => {
  for (const family of hostile.FAMILIES) assert.ok(hostile.cases([family]).length > 0, family);
  const ids = hostile.shapes.map(shape => shape.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  for (const shape of hostile.shapes) {
    assert.ok(hostile.FAMILIES.includes(shape.family), shape.id);
    assert.ok(['yaml', 'shell', 'text'].includes(shape.syntax), shape.id);
    assert.ok(['line', 'start', 'end', 'name'].includes(shape.place), shape.id);
    assert.equal(shape.place === 'name', typeof shape.github === 'string' && shape.github.length > 0, `${shape.id} names its GitHub check name exactly when it is a name case`);
    assert.deepEqual(hostile.pointsOf(shape.text), EXPECTED_POINTS[shape.id] || [], shape.id);
    assert.deepEqual([...shape.points], EXPECTED_POINTS[shape.id] || [], shape.id);
    assert.ok(Object.isFrozen(shape), shape.id);
    if (shape.bytes) assert.equal(shape.bytes.toString('utf8'), shape.text, shape.id);
  }
  // The shapes the reviews found, by the code points that carry them.
  const has = (id, points) => assert.deepEqual(hostile.shapes.find(shape => shape.id === id).points, points, id);
  has('cr-splits-a-line', [0x0d]);
  has('nel-splits-a-line', [0x85]);
  has('ls-ends-a-comment', [0x2028]);
  has('ps-ends-a-comment', [0x2029]);
  has('crlf-line-end', [0x0d]);
  has('yaml-escaped-nel', [0x85]);
  has('tab-indent', [0x09]);
  has('nbsp-before-comment', [0xa0]);
  has('em-space-before-comment', [0x2003]);
  has('bom-at-start', [0xfeff]);
  has('zero-width-space-in-key', [0x200b]);
  has('cyrillic-look-alike', [0x0441]);
  has('non-breaking-hyphen', [0x2011]);
  has('fullwidth-quote-marker', [0xff1e]);
  has('bad-utf8-bytes', [0xfffd]);
  has('merge-key', []);
  assert.ok(hostile.shapes.find(shape => shape.id === 'utf16-file').points.includes(0x00));
  for (const id of Object.keys(EXPECTED_POINTS)) assert.ok(ids.includes(id), `${id} is a case`);
  assert.throws(() => hostile.cases(['no-such-family']), /unknown family/);
  assert.throws(() => hostile.cases(['line-breaks'], ['YAML']), /unknown syntax/);
});

test('H-02: the source holds only printable ASCII and line ends (LF, or CRLF in a Windows checkout)', () => {
  const source = fs.readFileSync(path.join(__dirname, 'support', 'hostile-inputs.cjs'), 'utf8').replace(/\r\n/g, '\n');
  assert.deepEqual(hostile.pointsOf(source), []);
});

test('H-03: variants yields every line-break, byte order mark and tab form', () => {
  const text = 'a:\n  b: c\n';
  const out = Object.fromEntries(hostile.variants(text).map(item => [item.id, item.text]));
  assert.deepEqual(Object.keys(out), ['crlf', 'cr', 'nel', 'ls', 'ps', 'bom', 'tabs']);
  for (const [id, end] of Object.entries(hostile.BREAKS)) assert.equal(out[id], `a:${end}  b: c${end}`, id);
  assert.equal(out.bom, `${String.fromCodePoint(0xfeff)}${text}`);
  assert.equal(out.tabs, `a:\n${String.fromCodePoint(0x09)}b: c\n`);
  // indent follows every break shape.
  for (const end of Object.values(hostile.BREAKS)) assert.equal(hostile.indent(`a${end}b`, 2), `  a${end}  b`);
  // PowerShell's quote marks beyond ASCII: U+2018 to U+201E, one character each.
  assert.deepEqual(Object.values(hostile.POWERSHELL_QUOTES).map(mark => mark.codePointAt(0)), [0x2018, 0x2019, 0x201a, 0x201b, 0x201c, 0x201d, 0x201e]);
  assert.ok(Object.isFrozen(hostile.POWERSHELL_QUOTES));
});

// The checks count work, so these tests move a clock of their own by what each read costs. H-06 uses the real one.
const measure = (cost, options = {}) => {
  let ms = 0;
  const samples = [];
  const result = hostile.timing(text => { samples.push(text.length); ms += cost(text.length, samples.length); }, size => 'a'.repeat(size), {
    startSize: 2, maxSize: 128, minMs: 8, ...options, clock: () => ms,
  });
  return { result, samples };
};

test('H-04: timing fails on quadratic work and passes on linear work', () => {
  const linear = measure(size => size);
  assert.equal(linear.result.ok, true, linear.result.message);
  assert.deepEqual([linear.result.ratio, linear.result.size, linear.result.times, linear.result.rounds], [4, 32, [32, 128], 1]);
  assert.match(linear.result.message, /limit 10x/);
  const quadratic = measure(size => size * size / 8);
  assert.equal(quadratic.result.ok, false, quadratic.result.message);
  assert.equal(quadratic.result.ratio, 16);
  const reached = (cost, maxSize = 1 << 20) => measure(size => cost * size / 8192, { startSize: 8192, maxSize, minMs: 20 }).result.size;
  assert.deepEqual([reached(20), reached(19), reached(1)], [8192, 32768, 131072], 'the size grows until a read takes minMs');
  assert.equal(reached(1, 1 << 18), 32768, 'and stops before the larger text would pass maxSize');
  const tooFast = measure(() => 0);
  assert.equal(tooFast.result.ok, true, 'below minMs remains a pass');
  assert.equal(tooFast.samples.length, 1 + 8, 'told from eight reads');
  const boundary = measure(size => size === 128 ? 320 : size);
  assert.deepEqual([boundary.result.ratio, boundary.result.ok], [10, true], 'the limit is inclusive');
  const above = measure(size => size === 128 ? 321 : size);
  assert.equal(above.result.ok, false, above.result.message);
  for (const [smaller, larger] of [[8, 80], [1, 10]]) assert.ok(measure(size => size === 128 ? larger : smaller).result.rounds <= 80, 'a close call ends');
  // A wider span: the larger text is `factor` times the smaller, as a cost that only a long text shows needs.
  const wide = cost => measure(cost, { startSize: 1 << 13, maxSize: 1 << 17, minMs: 20, factor: 16, maxRatio: 48 }).result;
  assert.deepEqual([wide(size => size / 128).ratio, wide(size => size / 128).ok, wide(size => size * Math.sqrt(size / 8192) / 128).ok], [16, true, false]);
  for (const shape of hostile.cases(['large-input'])) {
    const text = shape.build(1000);
    assert.ok(text.length >= 1000, shape.id);
    const keys = text.split('\n').filter(Boolean).map(line => line.split(':')[0]);
    assert.equal(new Set(keys).size, keys.length, `${shape.id} repeats no key`);
  }
});

// On a slowed computer the old check stopped at a short text, where the plain part of a read hides the part
// that goes back over it: at 1,024 and 4,096 characters this reader grows 5 times, from 8,192 on 11 and more.
test('the smaller text is never a short one, however slow the computer is', () => {
  const slow = measure(length => length / 22 + (length / 300) ** 2, { startSize: 1024, maxSize: 1 << 17, minMs: 20 });
  assert.ok(slow.result.size >= 8192, String(slow.result.size));
  assert.equal(slow.result.ok, false, slow.result.message);
});

// The limit is a number of plain passes, so a machine ten times slower gives the same answer, and a reader
// over the limit fails on both.
test('pace tells a slow reader from a slow machine', () => {
  const paced = (passes, { slower = 1, burstAt = 0 } = {}) => {
    let ms = 0; let calls = 0;
    const work = cost => () => { calls += 1; ms += cost * slower + (calls === burstAt ? 5000 : 0); };
    return { ...hostile.pace(work(passes * 10), 'a'.repeat(100), { maxPasses: 12, pass: work(10), clock: () => ms }), calls };
  };
  for (const slower of [1, 10]) {
    for (const passes of [1, 5, 12]) assert.equal(paced(passes, { slower }).ok, true, `${passes} passes`);
    for (const passes of [13, 60]) assert.equal(paced(passes, { slower }).ok, false, `${passes} passes`);
  }
  assert.deepEqual(paced(4, { slower: 10 }).times, [100, 400]);
  // A long text: the passes are sampled on its start and counted up to all of it.
  let ms = 0;
  const long = hostile.pace(() => { ms += 60; }, 'a'.repeat(1 << 20), { maxPasses: 12, pass: text => { ms += text.length / (1 << 18); }, clock: () => ms });
  assert.deepEqual([long.passes, long.times, long.ok], [15, [4, 60], false]);
  assert.match(paced(13).message, /100 characters took 130\.0 ms of work, a plain pass 10\.0 ms \(13\.0 passes, limit 12/);
  // Work of another kind in any one sample (a garbage collection) neither fails a quick reader nor passes a slow one.
  for (let burstAt = 1; burstAt <= 200; burstAt += 1) {
    assert.equal(paced(4, { burstAt }).ok, true, `burst at ${burstAt}`);
    assert.equal(paced(13, { burstAt }).ok, false, `burst at ${burstAt}`);
  }
});

// A busy computer charges a step to whoever runs when it ends, so a whole sample can read as no work. Red before: the
// other side was sized from such a sample, at a million reads of the slow text.
test('a sample that reads as no work never sizes the other side', () => {
  let ms = 0; let plain = 0; let reads = 0;
  const pass = () => { plain += 1; if (plain < 16 || plain > 30) ms += 10; };
  const read = hostile.pace(() => { reads += 1; ms += 50; }, 'a'.repeat(100), { maxPasses: 7, pass, clock: () => ms });
  assert.equal(read.ok, true, read.message);
  assert.ok(reads < 1000, `${reads} reads`);
});

// One burst of other work in any read, at any of these sizes, changes no verdict.
test('H-07: one burst of other work anywhere never passes quadratic work or fails linear work', () => {
  const wrong = [];
  const linear = size => size; const quadratic = size => size * size / 8;
  for (const burst of [20, 200, 2000]) {
    for (let at = 1; at <= 60; at += 1) {
      const run = cost => measure((size, call) => cost(size) + (call === at ? burst : 0)).result;
      if (run(quadratic).ok) wrong.push(`quadratic passed: ${burst} ms at read ${at}`);
      if (!run(linear).ok) wrong.push(`linear failed: ${burst} ms at read ${at}`);
    }
  }
  assert.deepEqual(wrong, []);
});

// Windows counts processor time in whole steps of 15.6 ms. Red before for the hook graph walk, whose plain scan costs
// about 1 ms a slice: eight of them were often under one step, so a walk of 5.5 passes read as 3 or as 100 (10 of
// 18 runs failed on one laptop, and a walk of 8 passes or more could pass).
test('a clock that moves in whole steps gives the same verdict, however short one read is', () => {
  const STEP = 15.625;
  const wrong = [];
  const stepped = (start, run) => { let ms = start; return run(cost => { ms += cost; }, () => Math.floor(ms / STEP) * STEP); };
  for (let at = 0; at < 16; at += 1) {
    const start = at * STEP / 16;
    for (const slice of [0.3, 0.5, 1, 1.2, 2, 8]) {
      for (const [passes, ok] of [[1, true], [5.5, true], [6.3, true], [8, false], [12, false], [60, false]]) {
        const read = stepped(start, (spend, clock) => hostile.pace(() => spend(passes * slice * 16), 'a'.repeat(1 << 20), { maxPasses: 7, pass: () => spend(slice), clock }));
        if (read.ok !== ok || (passes > 5 && Math.abs(read.passes / passes - 1) > 0.15)) wrong.push(`${passes} passes of ${slice} ms read as ${read.passes.toFixed(1)}`);
      }
    }
    for (const cost of [0.1, 0.5, 3, 20]) {
      for (const [growth, ok] of [[4, true], [8, true], [12, false], [16, false]]) {
        const read = stepped(start, (spend, clock) => hostile.timing(text => spend(cost * (text.length / 8192) ** (Math.log2(growth) / 2)), size => 'a'.repeat(size), { startSize: 8192, maxSize: 1 << 17, clock }));
        // A longer text read in under minMs is fast enough, whatever the growth.
        if (read.ok !== (ok || cost * growth ** 2 < 20)) wrong.push(`${growth} times from ${cost} ms: ${read.message}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

// Red when the check read the clock on the wall: this reader waits longer for a longer text, as one that loses
// its turn on a busy computer does, and does no more work for it (11.1, 12.0 and 16.2 times on CI, for linear readers).
test('H-06: waiting for a turn is no work, and a reader that goes back over its text still fails', () => {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const text = size => 'a'.repeat(size);
  const waits = hostile.timing(given => Atomics.wait(pause, 0, 0, (given.length / 64) ** 2 / 64), text, { startSize: 1024, maxSize: 1 << 12 });
  assert.ok(waits.ok, waits.message);
  // Its scan is the engine's own search: a loop over characters runs up to 1.6 times slower in many short calls than
  // in one long call, so its growth came out anywhere from 8 to 16.
  const back = hostile.timing(given => {
    let seen = 0;
    for (let at = 0; at < given.length; at += 4) seen += given.indexOf('b', at);
    return seen;
  }, text, { maxSize: 1 << 18 });
  assert.equal(back.ok, false, back.message);
});

test('H-05: expectDefaultDeny reports accepted cases and stale or unknown exceptions', () => {
  const list = hostile.cases(['line-breaks']);
  const acceptsCrlf = text => !/\r(?!\n)|[\u0085\u2028\u2029]/.test(text);
  hostile.expectDefaultDeny(assert, acceptsCrlf, list, { allow: ['crlf-line-end'] });
  assert.throws(() => hostile.expectDefaultDeny(assert, acceptsCrlf, list), /accepted/);
  assert.throws(() => hostile.expectDefaultDeny(assert, () => false, list, { allow: ['crlf-line-end'] }), /now refuses/);
  assert.throws(() => hostile.expectDefaultDeny(assert, () => false, list, { allow: ['no-such-case'] }), /not cases/);
  assert.throws(() => hostile.expectDefaultDeny(assert, () => true, []), /no hostile inputs/);
});

// Hostile limits cases empty (#1467): free-text readers ask for the line-break and invisible families in
// 'text', which held only YAML cases, so their hostile tests ran no case of either. Red on 4d4f3f9: both
// lists were empty, and cases() returned an empty selection without a word.
test('H-06: line-break and invisible shapes exist as free text, and an empty selection throws', () => {
  for (const family of ['line-breaks', 'invisible']) {
    const list = hostile.cases([family], ['text']);
    assert.ok(list.length >= 4, `${family} has free-text cases`);
    for (const shape of list) assert.ok(shape.points.length > 0, `${shape.id} holds the character it names`);
  }
  assert.deepEqual(hostile.cases(['line-breaks'], ['text']).map(shape => shape.points[0]).sort((a, b) => a - b), [0x0d, 0x85, 0x2028, 0x2029]);
  assert.throws(() => hostile.cases(['check-names'], ['text']), /no cases/);
});
