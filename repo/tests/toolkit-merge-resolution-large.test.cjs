'use strict';

// #1030 row "Carry reader answers UNKNOWN when GitHub leaves out a large patch" (real git merges in a scratch
// repository). Red on 449f78e: a clean main merge whose large file GitHub lists with no patch was UNKNOWN (a full
// delta review), and so was one where the two sides met in a file as long as programme.cjs with its edits
// far apart; neither answer named the file. PR 2175 G2 L2, red on a02809d: past its size limit GitHub lists later
// files with no patch and a count of 0, which was UNKNOWN, and each file with no patch cost four reads of its text.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const resolutionCheck = require('../scripts/toolkit-merge-resolution.cjs');
const { carryReader } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');
const { REPOSITORY, repo, restTransport } = require('./support/carry-github.cjs');

// As long as the longest file the reader met here, read from that file rather than copied.
const LONG = fs.readFileSync(path.join(__dirname, '../../skills/github-program-reconciler/scripts/programme.cjs'), 'utf8').split('\n').length;
// The fake GitHub leaves out a patch with more changed lines than this.
const PATCH_LINES = 100;
const TIMINGS = 'data/timings.json', MODULE = 'src/module.js', OTHER = 'src/other.js', HUGE = 'data/huge.txt';

let built = null;
test.after(() => built && fs.rmSync(built.dir, { recursive: true, force: true }));
function scratch() {
  if (built) return built;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-resolution-large-'));
  const { run, git, status, write, commit } = repo(dir);
  const numbered = (count, change = {}) => Array.from({ length: count }, (_, index) => change[index + 1] || `step(${index + 1}, before);`);
  // `refreshed` changes 300 lines in the middle, as a timings refresh does.
  const refreshed = (change = {}) => numbered(600, { ...Object.fromEntries(Array.from({ length: 300 }, (_, index) => [index + 200, `step(${index + 200}, timed);`])), ...change });
  const all = word => Array.from({ length: 15000 }, (_, index) => `${word} ${index}`);
  run(['init', '-q', '-b', 'main']);
  write(TIMINGS, numbered(600));
  write(MODULE, numbered(LONG));
  write(OTHER, ['one();', '', '', '', 'two();']);
  write(HUGE, all('row'));
  const base = commit('base');
  const branch = (name, files) => { run(['checkout', '-q', '-B', name, base]); for (const [file, lines] of Object.entries(files)) write(file, lines); return commit(name); };
  const LATE = LONG - 200;
  const mains = { refresh: { [TIMINGS]: refreshed() }, far: { [MODULE]: numbered(LONG, { [LATE + 1]: `step(${LATE + 1}, main);`, [LONG - 5]: `step(${LONG - 5}, main);` }) }, huge: { [HUGE]: all('main') } };
  for (const [name, files] of Object.entries(mains)) branch(name, files);
  run(['checkout', '-q', 'main']);
  for (const name of Object.keys(mains)) run(['merge', '-q', '--no-ff', '-m', `main takes ${name}`, name]);
  const reviewed = {}, heads = {};
  // The reviewed change merges `from`; `fix` is what the merge commit holds where git stops, or on top of a clean one.
  const merge = (name, change, from, conflicts, fix = {}) => {
    reviewed[name] = branch(`pr-${name}`, change);
    assert.equal(status(['merge', '-q', '--no-ff', '-m', `Merge ${from}`, from], [0, 1]), conflicts ? 1 : 0, `${name}: git ${conflicts ? 'stops' : 'merges'}`);
    for (const [file, lines] of Object.entries(fix)) write(file, lines);
    run(['add', '-A']);
    run(conflicts ? ['commit', '-q', '--no-edit'] : ['commit', '-q', '--amend', '--no-edit', '--allow-empty']);
    heads[name] = git(['rev-parse', 'HEAD']).out;
  };
  const far = { 5: 'step(5, reviewed);', [LATE]: `step(${LATE}, reviewed);` };
  const farBoth = { ...far, [LATE + 1]: `step(${LATE + 1}, main);`, [LONG - 5]: `step(${LONG - 5}, main);` };
  merge('mainOnly', { [OTHER]: ['one(1);', '', '', '', 'two();'] }, 'refresh', false);
  merge('bothApart', { [TIMINGS]: numbered(600, { 5: 'step(5, reviewed);' }) }, 'refresh', false);
  merge('editSlippedIn', { [OTHER]: ['one(1);', '', '', '', 'two();'] }, 'refresh', false, { [TIMINGS]: refreshed({ 550: 'step(550, slipped);' }) });
  merge('reviewedLineLost', { [TIMINGS]: numbered(600, { 5: 'step(5, reviewed);' }) }, 'refresh', false, { [TIMINGS]: refreshed() });
  merge('meetsInPlace', { [TIMINGS]: numbered(600, { 199: 'step(199, reviewed);' }) }, 'refresh', true, { [TIMINGS]: refreshed({ 199: 'step(199, reviewed);' }) });
  merge('meetsOtherFix', { [TIMINGS]: numbered(600, { 200: 'step(200, reviewed);' }) }, 'refresh', true, { [TIMINGS]: refreshed({ 200: 'step(200, both);' }) });
  merge('longFarApart', { [MODULE]: numbered(LONG, far) }, 'far', true, { [MODULE]: numbered(LONG, farBoth) });
  merge('longOtherFix', { [MODULE]: numbered(LONG, far) }, 'far', true, { [MODULE]: numbered(LONG, { ...farBoth, [LATE + 1]: `step(${LATE + 1}, neither);` }) });
  // Main's own file put back as it was, changed in its permissions only, and one the pull request never touched lost with the merge.
  merge('mainsFileLost', { [OTHER]: ['one(1);', '', '', '', 'two();'] }, 'refresh', false, { [TIMINGS]: numbered(600) });
  merge('untouchedEdited', { [OTHER]: ['one(1);', '', '', '', 'two();'] }, 'refresh', false, { [MODULE]: numbered(LONG, { 9: 'step(9, slipped);' }) });
  merge('sameOnBoth', { [TIMINGS]: refreshed() }, 'refresh', false);
  merge('sameThenEdited', { [TIMINGS]: refreshed() }, 'refresh', false, { [TIMINGS]: refreshed({ 550: 'step(550, slipped);' }) });
  merge('tooLarge', { [HUGE]: all('pull') }, 'huge', true, { [HUGE]: all('main') });
  built = { dir, git, reviewed, heads };
  return built;
}
const github = options => { const { dir, git } = scratch(); return restTransport(dir, git, { patchLines: PATCH_LINES, ...options }); };
const reader = options => carryReader({ repository: REPOSITORY, transport: github(options).transport });
const judged = (name, options) => { const { reviewed, heads } = scratch(); return reader(options).resolution(reviewed[name], heads[name]); };

test('a file whose patch GitHub leaves out is judged by its texts: a clean merge carries, an edit in it is a full delta, a fix by hand is judged as any other', () => {
  assert.deepEqual(judged('mainOnly'), { verdict: 'CARRY' }, 'only main changed it');
  assert.deepEqual(judged('bothApart'), { verdict: 'CARRY' }, 'both sides changed it, apart');
  assert.deepEqual(judged('editSlippedIn'), { verdict: 'FULL' }, 'an edit neither side made');
  assert.deepEqual(judged('reviewedLineLost'), { verdict: 'FULL' }, 'the reviewed line dropped from a merge git made alone');
  assert.deepEqual(judged('meetsInPlace'), { verdict: 'CARRY' }, 'a conflict fixed to both sides\' changes');
  const { verdict, files } = judged('meetsOtherFix');
  assert.equal(verdict, 'SHORT');
  assert.deepEqual(files.map(entry => [entry.file, entry.lines]), [[TIMINGS, ['@@ line 200 of the merge @@', '  step(199, before);', '- step(200, timed);', '+ step(200, both);', '  step(201, timed);']]]);
  // The same answers as with every patch sent.
  for (const name of ['mainOnly', 'bothApart', 'editSlippedIn', 'reviewedLineLost', 'meetsInPlace', 'meetsOtherFix']) assert.deepEqual(judged(name, { patchLines: Infinity }), judged(name), name);
});

test('two sides that meet in a file as long as programme.cjs, with edits from end to end, are compared', () => {
  assert.deepEqual(judged('longFarApart'), { verdict: 'CARRY' });
  const { verdict, files } = judged('longOtherFix');
  assert.equal(verdict, 'SHORT');
  // Only the line the fix wrote is listed, not the reviewed edits elsewhere in the file.
  assert.deepEqual(files.map(entry => entry.lines.filter(line => /^[-+]/.test(line)).length), [2]);
});

// GitHub's answer once a whole comparison is past its size limit: later files keep their name and blob, with no patch
// and a count of 0.
const cutShort = { reshape: ({ patch, ...file }) => ({ ...file, changes: 0 }) };
const CASES = { mainOnly: 'CARRY', bothApart: 'CARRY', sameOnBoth: 'CARRY', meetsInPlace: 'CARRY', longFarApart: 'CARRY', meetsOtherFix: 'SHORT', longOtherFix: 'SHORT',
  editSlippedIn: 'FULL', reviewedLineLost: 'FULL', mainsFileLost: 'FULL', untouchedEdited: 'FULL', sameThenEdited: 'FULL' };

test('files past GitHub\'s size limit (no patch, a count of 0) are judged by their blobs, and by their texts only where both sides changed them', () => {
  for (const [name, verdict] of Object.entries(CASES)) {
    assert.equal(judged(name, cutShort).verdict, verdict, `${name}, every file past the limit`);
    assert.equal(judged(name).verdict, verdict, `${name}, only the large files with no patch`);
    assert.equal(judged(name, { patchLines: Infinity }).verdict, verdict, `${name}, every patch sent`);
  }
});

test('a file only one side changed is never read: its text is asked for only where both sides changed it', () => {
  const { reviewed, heads } = scratch();
  const texts = (name, options) => {
    const { asked, transport } = github(options);
    carryReader({ repository: REPOSITORY, transport }).resolution(reviewed[name], heads[name]);
    return [...new Set(asked.filter(endpoint => endpoint.includes('/contents/')).map(endpoint => /contents\/([^?]+)/.exec(endpoint)[1]))];
  };
  for (const options of [undefined, cutShort]) {
    for (const name of ['mainOnly', 'sameOnBoth', 'editSlippedIn', 'mainsFileLost', 'untouchedEdited', 'sameThenEdited']) assert.deepEqual(texts(name, options), [], name);
    assert.deepEqual(texts('bothApart', options), [TIMINGS]);
  }
});

test('an answer it still cannot give names the file and why, in the reader and in the listing command', () => {
  const named = (name, options) => { const answer = judged(name, options); assert.equal(answer.verdict, 'UNKNOWN', name); return answer.cannot; };
  assert.deepEqual(named('mainOnly', { reshape: ({ sha, ...file }) => file }), [{ file: TIMINGS, why: 'GitHub\'s lists of changed files do not show the same file for it' }], 'no blob to compare');
  const noText = { contents: () => ({ encoding: 'none', content: '' }) };
  assert.deepEqual(named('bothApart', noText), [{ file: TIMINGS, why: 'GitHub sends no text for it' }], 'over GitHub\'s 1 MB');
  assert.deepEqual(named('bothApart', { contents: () => null }), [{ file: TIMINGS, why: 'listed as changed on both sides, but not there at one of the merge\'s commits' }], 'never read as no change');
  assert.deepEqual(named('bothApart', { contents: (file, bytes) => ({ encoding: 'base64', content: Buffer.concat([bytes, Buffer.from([0xff])]).toString('base64') }) }), [{ file: TIMINGS, why: 'its text is not UTF-8' }]);
  assert.deepEqual(named('tooLarge'), [{ file: HUGE, why: 'too large to compare here' }]);
  const { dir, git, reviewed, heads } = scratch();
  const { transport } = restTransport(dir, git, { patchLines: PATCH_LINES, ...noText });
  const said = resolutionCheck.run(['--from', reviewed.bothApart, '--to', heads.bothApart, '--repo', REPOSITORY], { transport });
  assert.match(said.text, /^UNKNOWN: .* could not be read in full: data\/timings\.json \(GitHub sends no text for it\)\. So /);
});
