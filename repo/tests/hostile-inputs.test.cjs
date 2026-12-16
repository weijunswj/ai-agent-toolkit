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

test('H-04: timing fails on quadratic work and passes on linear work', () => {
  const measure = (cost, options) => {
    let ticks = 0n;
    let reads = 0;
    const samples = [];
    const built = [];
    const result = hostile.timing(text => {
      samples.push(text.length);
      ticks += BigInt(cost(text.length)) * 1000000n;
    }, size => { built.push(size); return 'a'.repeat(size); }, {
      startSize: 2, maxSize: 128, minMs: 8, ...options,
      clock: () => { reads += 1; return ticks; },
    });
    return { result, samples, built, reads };
  };
  // Calibration times each run alone; then each pair times four smaller runs as one sample (one
  // start and one finish) and one larger run, at least two pairs.
  for (const [cost, ok, times, ratio, pairs] of [
    [size => size, true, [8, 32], 4, 2],
    [size => size * size, false, [64, 1024], 16, 3],
  ]) {
    const { result, samples, built, reads } = measure(cost);
    assert.equal(result.ok, ok, result.message);
    assert.equal(result.ratio, ratio);
    assert.equal(result.size, 8, 'calibration stops at minMs');
    assert.deepEqual(result.times, times);
    assert.match(result.message, /limit 10x/);
    assert.deepEqual(built, [2, 2, 8, 32]);
    assert.deepEqual(samples, [2, 2, 2, 2, 8, 8, 8, ...Array(pairs).fill([8, 8, 8, 8, 32]).flat()]);
    assert.equal(reads, 2 * (7 + 2 * pairs), 'one start and finish per sample');
  }
  const capped = measure(size => size, { minMs: 10000 });
  assert.equal(capped.result.size, 32, 'calibration stops before the larger input would exceed maxSize');
  assert.deepEqual(capped.built, [2, 2, 8, 32, 128]);
  assert.deepEqual(capped.samples, [2, 2, 2, 2, 8, 8, 8, 32, 32, 32, ...Array(2).fill([32, 32, 32, 32, 128]).flat()]);
  const tooFast = measure(() => 0);
  assert.equal(tooFast.result.ok, true, 'below minMs remains a pass');
  assert.deepEqual(tooFast.result.times, [0, 0]);
  assert.equal(tooFast.samples.length, 20, 'zero-duration work still has bounded sampling');
  const boundary = measure(size => size === 32 ? 80 : size);
  assert.equal(boundary.result.ratio, 10);
  assert.equal(boundary.result.ok, true, 'the unchanged ratio threshold is inclusive');
  const above = measure(size => size === 32 ? 81 : size);
  assert.equal(above.result.ok, false, above.result.message);
  assert.equal(above.samples.length, 22, 'over-limit larger runs use all three pairs');
  for (const shape of hostile.cases(['large-input'])) {
    const text = shape.build(1000);
    assert.ok(text.length >= 1000, shape.id);
    const keys = text.split('\n').filter(Boolean).map(line => line.split(':')[0]);
    assert.equal(new Set(keys).size, keys.length, `${shape.id} repeats no key`);
  }
});

// H-07: the limit is a number of plain passes, so a machine ten times slower, or one that stalls for a
// while, gives the same answer, and a reader over the limit fails on both.
test('pace tells a slow reader from a slow machine', () => {
  const measure = (passes, { slower = 1, stallAt = 0 } = {}) => {
    let ticks = 0n; let calls = 0;
    const work = cost => () => { calls += 1; ticks += BigInt(cost * slower + (calls === stallAt ? 5000 : 0)) * 1000000n; };
    return { ...hostile.pace(work(passes * 10), 'a'.repeat(100), { maxPasses: 12, pass: work(10), clock: () => ticks }), calls };
  };
  for (const slower of [1, 10]) {
    for (const passes of [1, 5, 12]) assert.equal(measure(passes, { slower }).ok, true, `${passes} passes`);
    for (const passes of [13, 60]) assert.equal(measure(passes, { slower }).ok, false, `${passes} passes`);
  }
  assert.deepEqual(measure(4, { slower: 10 }).times, [100, 400]);
  assert.match(measure(13).message, /100 characters took 130\.0 ms, a plain pass 10\.0 ms \(13\.0 passes, limit 12\)/);
  // Two pairs within the limit, at most five over it, however slow the reader is.
  assert.equal(measure(4).calls, 2 + 2 * 5);
  assert.equal(measure(60).calls, 2 + 5 * 33);
  // A stall in any one sample neither fails a quick reader nor passes a slow one.
  for (let stallAt = 1; stallAt <= 12; stallAt += 1) {
    assert.equal(measure(4, { stallAt }).ok, true, `stall at ${stallAt}`);
    assert.equal(measure(13, { stallAt }).ok, false, `stall at ${stallAt}`);
  }
});

// Red on the old timing (main CI, 26 and 27 Nov 2026: a linear closure scan read 11.5x and 10.7x on
// a busy Linux runner): work moves the clock by its cost, and every 16 ticks of work the machine also
// stalls for 40, as a busy runner preempts long samples. A lone 8-tick smaller run can fall between
// stalls, so it read 8 against the larger run's 112 (14x). Timed as four runs in one sample, the
// smaller size meets the same stalls as the larger one: linear work passes, quadratic still fails.
test('H-06: a stall a short sample could dodge slows both samples alike, and quadratic work still fails', () => {
  const stalled = cost => {
    let work = 0;
    let ticks = 0n;
    return hostile.timing(text => {
      const before = Math.floor(work / 16);
      work += cost(text.length);
      ticks += BigInt(cost(text.length) + (Math.floor(work / 16) - before) * 40) * 1000000n;
    }, size => 'a'.repeat(size), { startSize: 2, maxSize: 128, minMs: 8, clock: () => ticks });
  };
  const linear = stalled(size => size);
  assert.equal(linear.ok, true, linear.message);
  assert.deepEqual(linear.times, [28, 112]);
  const quadratic = stalled(size => size * size);
  assert.equal(quadratic.ok, false, quadratic.message);
  assert.equal(quadratic.ratio, 16);
});

// Red on a timing that stops after the first pair within the limit (the review of this change found
// a slowed first smaller sample let quadratic work pass at 256 pause positions): one pause of 200
// ticks, added to the first run that starts at or after tick `at`, scanned over the whole timeline,
// never turns quadratic work into a pass.
test('H-07: one pause anywhere in the timeline never passes quadratic work', () => {
  const run = (cost, at) => {
    let ticks = 0;
    let paused = at === null;
    return hostile.timing(text => {
      if (!paused && ticks >= at) { ticks += 200; paused = true; }
      ticks += cost(text.length);
    }, size => 'a'.repeat(size), { startSize: 2, maxSize: 128, minMs: 8, clock: () => BigInt(ticks) * 1000000n });
  };
  const quadratic = size => size * size;
  assert.equal(run(quadratic, null).ok, false, 'quadratic work fails with no pause');
  assert.equal(run(size => size, null).ok, true, 'linear work passes with no pause');
  let total = 0;
  hostile.timing(text => { total += quadratic(text.length); }, size => 'a'.repeat(size), { startSize: 2, maxSize: 128, minMs: 8, clock: () => BigInt(total) * 1000000n });
  const passes = [];
  for (let at = 0; at <= total; at += 1) {
    const result = run(quadratic, at);
    if (result.ok) passes.push({ at, ratio: result.ratio, times: result.times });
  }
  assert.ok(total > 1000, `the scan covers the whole timeline (${total} ticks)`);
  assert.deepEqual(passes, [], 'a single pause turned quadratic work into a pass');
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
