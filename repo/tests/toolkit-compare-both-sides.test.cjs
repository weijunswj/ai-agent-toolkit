'use strict';

// repo/scripts/toolkit-compare-main.cjs never says "nothing lost" about something it did not compare: what main has is asked
// whatever its table, list or file is called here, a meant entry settles only what it names where it names it, and the scratch
// copy goes at every end without hiding the result.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, reader, repository, scratch, table } = require('./toolkit-compare-main-support.cjs');
const { main } = require('../scripts/toolkit-compare-main.cjs');
const { holdOnRemove } = require('./support/remove-temp-folder.cjs');

const LOUD = "/loud S/.test(text)"; const ODD = '/odd one S/.test(text)'; const why = 'loud only prints.';
const OTHER = 'repo/tests/decisions/other.cjs'; const MOVED = 'repo/tests/moved.test.cjs'; const SECOND = 'repo/scripts/second.cjs';
const second = (extra = {}) => table({ name: 'second', check: 'second check', file: SECOND, open: "const reader = require('../../scripts/second.cjs'); return text => reader(text.replaceAll('X', 'S'));", ...extra });
const TWO = { settings: ['shell', 'tab'], ask: "text => reader(text.replaceAll('X', 'S')) + reader(text.replaceAll('X', 'S') + ' #tab')" };
const had = { [CASES]: forms([...FORMS, 'odd one X']) }; // main has a case whose answer is lost here, and the case is gone here too
const lists = { [CASES]: ['FORMS'] };

// [what is done, main's files, this checkout's, the exit code, what is said, options]
const SIDES = [
  // What one side alone has is named, and main's cases are asked all the same.
  ["main's table under another file name here", had, { [READER]: reader(ODD), [CASES]: forms(), [TABLE]: null, [OTHER]: table() }, 1, /Only on main: repo\/tests\/decisions\/made-up\.cjs\nOnly here: repo\/tests\/decisions\/other\.cjs\n[^]*LOST \d+ with odd/],
  ["main's check in a second table here", had, { [READER]: reader(ODD), [CASES]: forms(), [TABLE]: second({ open: "return text => (/X/.test(text) ? 'r' : 'p');", check: 'new check', file: READER }), [OTHER]: table({ name: 'other' }) }, 1, /Only here: [^]*new check: shell[^]*LOST \d+ with odd/],
  ["main's list under another name here", had, { [READER]: reader(ODD), [CASES]: forms().replace('FORMS', 'SHAPES'), [TABLE]: table({ cases: { [CASES]: ['SHAPES'] } }) }, 1, /Only on main: \S+ FORMS\nOnly here: \S+ SHAPES\n[^]*8 cases on main, 7 here[^]*LOST \d+ with odd/],
  ["main's test file moved here", had, { [READER]: reader(ODD), [CASES]: null, [MOVED]: forms(), [TABLE]: table({ cases: { [MOVED]: ['FORMS'] } }) }, 1, /Only on main: repo\/tests\/made-up\.test\.cjs FORMS\n[^]*LOST \d+ with odd/],
  ["main's list no more named here", { ...had, [MOVED]: forms(['b X']), [TABLE]: table({ cases: { ...lists, [MOVED]: ['FORMS'] } }), [CASES]: forms() }, { [READER]: reader('/^b S$/.test(text)'), [TABLE]: table() }, 1, /Only on main: repo\/tests\/moved\.test\.cjs FORMS\n[^]*LOST \d+ with b/],
  ['a list both have by one name, with other cases', had, { [READER]: reader(ODD), [CASES]: forms(['b X', ...FORMS]) }, 1, /8 cases on main, 8 here \(1 new\)[^]*LOST \d+ with odd/],
  // A check, or a setting of it, that main asks and no table here does.
  ["main's table taken out here, another one left", { [OTHER]: second(), [SECOND]: reader() }, { [OTHER]: null, [SECOND]: reader(LOUD) }, 2, /main asks what no table here asks: second check: shell\n$/],
  ["main's check under another name here", {}, { [READER]: reader(LOUD), [TABLE]: table({ check: 'renamed' }) }, 2, /Only on main: check: shell\nOnly here: renamed: shell\nNot compared: main asks what no table here asks: check: shell/],
  ["main's second setting taken out here", { [TABLE]: table(TWO) }, { [READER]: reader(LOUD), [TABLE]: table() }, 2, /asks: check: tab/],
  ['a check without a setting here', {}, { [READER]: reader(LOUD), [TABLE]: table({ settings: [], ask: "() => ''" }) }, 2, /Not compared: repo\S+made-up\.cjs: the check has no setting to ask/],
  ['a check without a setting on main', { [TABLE]: table({ settings: [] }) }, { [READER]: reader(LOUD), [TABLE]: table() }, 2, /main's \S+made-up\.cjs: the check has no setting to ask/],
  // Main's own table, list or file that cannot be read.
  ["main's table that is no code", { [OTHER]: 'module.exports = {' }, { [OTHER]: null }, 2, /main's repo\/tests\/decisions\/other\.cjs is no table/],
  ["main's table naming a file main has not", { [OTHER]: second({ cases: { 'repo/tests/gone.test.cjs': ['FORMS'] } }), [SECOND]: reader() }, { [OTHER]: second() }, 2, /repo\/tests\/gone\.test\.cjs/],
  ["main's table naming a list main has not", { [TABLE]: table({ cases: { [CASES]: ['GONE'] } }) }, { [TABLE]: table() }, 2, /main's \S+ has no table GONE/],
  // A check that is new here: compared where main has it, else named as not compared.
  ['a new table for a check main has', {}, { [READER]: reader(LOUD), [OTHER]: table({ name: 'other', check: 'new check' }) }, 1, /Only here: repo\S+other\.cjs, new check: shell\n[^]*new check \(shell\): \d+ texts read[^]*LOST \d+ with loud \(new check: shell\)/],
  ['a new check main has no file for', {}, { [SECOND]: reader(), [OTHER]: second() }, 3, /second check: NOT COMPARED, as main does not have its file/],
  ['a new check main has no file for, beside a lost answer', {}, { [READER]: reader(LOUD), [SECOND]: reader(), [OTHER]: second() }, 1, /LOST \d+ with loud \(check: shell\)[^]*second check: NOT COMPARED/],
  ['a new check that this checkout cannot load either', {}, { [SECOND]: 'throw new Error("broken");', [OTHER]: second() }, 2, /second check of this checkout could not be loaded/],
  ["a new check whose file is broken on main", { [SECOND]: 'throw new Error("broken");' }, { [SECOND]: reader(), [OTHER]: second() }, 2, /second check of main could not be loaded: broken/],
  // Meant: the text, the check and the setting.
  ['meant in one setting, lost in two', { [TABLE]: table(TWO) }, { [READER]: reader(LOUD), [TABLE]: table({ ...TWO, meant: [{ texts: ['loud X'], where: ['check: shell'], why }] }) }, 1, /meant, \d+ settled \(check: shell\)[^]*LOST \d+ with loud \(check: tab\)/],
  ['meant in both settings that lose it', { [TABLE]: table(TWO) }, { [READER]: reader(LOUD), [TABLE]: table({ ...TWO, meant: [{ texts: ['loud X'], where: ['check: shell', 'check: tab'], why }] }) }, 0, /settled \(check: tab\)/],
  ['meant in two settings, lost in one', { [TABLE]: table(TWO) }, { [READER]: reader(`${LOUD} && !/#tab/.test(text)`), [TABLE]: table({ ...TWO, meant: [{ texts: ['loud X'], where: ['check: shell', 'check: tab'], why }] }) }, 1, /MEANT, but not lost \(check: tab\): "loud X": take it out for that place [^\n]*\n1 line\(s\) open/],
  ['meant for a check that is not there', {}, { [READER]: reader(LOUD), [TABLE]: table({ meant: [{ texts: ['loud X'], where: ['chek: shell'], why }] }) }, 1, /MEANT, but not lost \(chek: shell\)[^]*LOST \d+ with loud/],
  ['meant in one check, lost in another', { [OTHER]: second(), [SECOND]: reader() }, { [SECOND]: reader(LOUD), [OTHER]: second({ meant: [{ texts: ['loud X'], where: ['check: shell'], why }] }) }, 1, /MEANT, but not lost \(check: shell\)[^]*LOST \d+ with loud \(second check: shell\)/],
  ['meant once and lost no more', {}, { [TABLE]: table({ meant: [{ texts: ['loud X'], where: ['check: shell'], why }] }) }, 1, /0 of them pass here\n {2}MEANT, but not lost/],
  // Cases that no joined text comes near.
  ['a case without an X', { [READER]: "module.exports = text => (/\\bS\\b|raw stop/.test(text) ? 'r' : 'p');\n", [CASES]: forms([...FORMS, 'raw stop']) }, { [READER]: reader() }, 1, /2 texts without an X, read as they stand\n[^]*"raw stop"/],
  ['a beginning with a bare X behind it, in the smallest run', { [CASES]: forms([...FORMS, "deep -c 'X'"]) }, { [READER]: reader('/deep -c S/.test(text)') }, 1, /"deep -c X"/, '--texts', '1'],
  ['a table with one case, in the smallest run', { [CASES]: forms(['loud ls; X']) }, { [READER]: reader(LOUD) }, 1, /LOST 1 with loud/, '--texts', '1'],
];
for (const [name, before, now, code, words, ...options] of SIDES) test(name, async () => { const run = await compare({ before, now }, ...options); assert.equal(run.code, code, run.said); assert.match(run.said, words); });

test('a base that holds the same files is not compared; an older one, by commit, tag or branch, is', async () => {
  const root = repository({ now: { [READER]: reader(LOUD) } }); const git = (...args) => { const run = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); };
  const ask = async base => { let said = ''; const code = await main(['--base', base, '--workers', '1'], { root, out: { write: text => { said += text; } } }); return { code, said }; };
  git('tag', 'before'); git('branch', 'older'); git('commit', '-qam', 'loose'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  for (const base of ['HEAD', 'origin/main']) { const { code, said } = await ask(base); assert.equal(code, 2, said); assert.match(said, /the same as in main [0-9a-f]{7}; name an older commit/); }
  for (const base of ['HEAD~1', 'before', 'older']) assert.equal((await ask(base)).code, 1, base);
  fs.writeFileSync(path.join(root, CASES), forms([...FORMS, 'new X'])); const { code, said } = await ask('HEAD'); assert.equal(code, 3, 'a new case alone changes no check'); assert.match(said, /no text is asked[^\n]*name an older one/);
  fs.writeFileSync(path.join(root, SECOND), ''); assert.equal((await ask('HEAD')).code, 0, 'a new file does');
});

// The scratch copy at each end: a result, a throw and the time limit, with a file in it held as Windows can hold one.
const ENDS = [['a result', { [READER]: reader(LOUD) }, 1, /LOST/], ['a throw', { [READER]: 'throw new Error("broken");' }, 2, /Not compared: .*broken/], ['the time limit', { [READER]: reader('(() => { for (;;); })()') }, 2, /Not compared: time ran out/, '--minutes', '0.04']];
for (const [name, now, code, words, ...options] of ENDS) {
  test(`the scratch copy goes after ${name}, though a file in it is held for a moment`, async t => {
    const held = holdOnRemove(t, target => path.dirname(path.resolve(target)) === path.resolve(scratch)); const run = await compare({ now }, ...options); await held.hold.released;
    assert.equal(run.code, code, run.said); assert.match(run.said, words); assert.doesNotMatch(run.said, /Left behind/);
  });
  test(`a scratch copy that cannot be removed hides nothing after ${name}`, async t => {
    const { rmSync } = fs; const kept = []; t.mock.method(fs, 'rmSync', (target, given) => { if (path.dirname(path.resolve(target)) !== path.resolve(scratch)) return rmSync.call(fs, target, given); kept.push(target); throw Object.assign(new Error('no right to it'), { code: 'EACCES' }); });
    let said = ''; const answer = await main(['--base', 'HEAD', '--workers', '1', ...options], { root: repository({ now }), out: { write: text => { said += text; } } }); for (const target of kept) rmSync.call(fs, target, { recursive: true, force: true });
    assert.equal(answer, code, said); assert.match(said, words); assert.match(said, /Left behind, to be removed by hand: no right to it/);
  });
}
