'use strict';
const { privateTemp } = require('./toolkit-test-temp-guard.cjs'); // private temp: the folders of reports below are all in it

// The guard of the owner's real folder of update reports, through real test files that it is loaded in. Each row runs one file with a home and
// a folder of reports of its own. While that file runs, reports are written there by the computer (a process of its own, which the guard is
// not loaded in) or by a test of the file. The report is the one the bridge writes, built by the bridge's own code.

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadPrivate } = require('./support/toolkit-fetch-race-fixture.cjs');
const { TOOLKIT_VERSION } = require('../scripts/toolkit-version.cjs');

const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(letter => letter.repeat(40));
const { buildUpdateReport, normalizedState, reportTimestampSgt } = loadPrivate('toolkit-local-bridge.cjs', ['buildUpdateReport', 'normalizedState', 'reportTimestampSgt']);
const GUARD = path.join(__dirname, 'toolkit-test-temp-guard.cjs');

// One step of a file: who writes, the reports, and the folder's own record of moves. The writer fills in the time, as it is known only then.
const WRITER = `const fs = require('node:fs'), path = require('node:path'); const { dir, own, now, steps } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); const { reports = [], moves, wait, how = 'writeFileSync', bare } = steps[Number(process.argv[3])]; if (wait) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait); const at = ${reportTimestampSgt.toString().replaceAll('timestamp()', 'Date.now()')};
const log = path.join(own, '.git', 'logs', 'HEAD'); if (bare) { fs.rmSync(log, { force: true }); if (bare === 'folder') fs.mkdirSync(log, { recursive: true }); } if (moves) { fs.mkdirSync(path.dirname(log), { recursive: true }); fs.appendFileSync(log, moves.map(([from, to, ago, said = \`\\tmerge \${to}: Fast-forward\`]) => \`\${from} \${to} T <t@example.com> \${Math.floor(Date.now() / 1000) - ago} +0800\${said}\\n\`).join('')); }
fs.mkdirSync(dir, { recursive: true }); for (const [name, text, ago] of reports) { if (text === null) fs.mkdirSync(path.join(dir, name)); else { const to = path.join(dir, name); const said = text.replace(now, () => at(Date.now() - ago * 1000)); const aside = path.join(own, 'aside.md'); if (/^(?:cp|copy|rename)/.test(how)) fs.writeFileSync(aside, said); const over = path.join(own, 'over'); if (how.startsWith('folder')) { const there = path.join(over, how === 'folder' ? '' : path.relative(path.dirname(path.dirname(dir)), dir)); fs.mkdirSync(there, { recursive: true }); fs.writeFileSync(path.join(there, name), said); }
  const opened = (flags, write) => { const file = fs.openSync(to, flags); if (write) fs.writeSync(file, said); else fs.readSync(file, Buffer.alloc(9)); fs.closeSync(file); };
  ({ promise: () => fs.promises.writeFile(to, said), writeFile: () => fs.writeFile(to, said, () => {}), renameSync: () => fs.renameSync(aside, to), cpSync: () => fs.cpSync(aside, to), openSync: () => opened('w', true), openFlags: () => opened(fs.constants.O_WRONLY | fs.constants.O_CREAT, true), openRead: () => opened('r'), openReadFlags: () => opened(fs.constants.O_RDONLY), openMake: () => opened(fs.constants.O_RDONLY | fs.constants.O_CREAT), openBoth: () => opened('r+', true), copyLink: () => fs.linkSync(aside, to), folderUrl: () => fs.cpSync(require('node:url').pathToFileURL(over), require('node:url').pathToFileURL(path.dirname(path.dirname(dir))), { recursive: true }),
    promiseOpen: async () => { const file = await fs.promises.open(to, 'a'); await file.writeFile(said); await file.close(); }, open: () => fs.open(to, 'wx', (error, file) => fs.write(file, said, () => fs.closeSync(file))), url: () => fs.writeFileSync(require('node:url').pathToFileURL(to), said), bytes: () => fs.writeFileSync(Buffer.from(to), said),
    folder: () => fs.cpSync(over, dir, { recursive: true }), folderAbove: () => fs.cpSync(over, path.dirname(path.dirname(dir)), { recursive: true }), folderLater: () => fs.promises.cp(over, path.dirname(path.dirname(dir)), { recursive: true }) }[how] || (() => fs[how](to, said)))(); } }`;
const INNER = `require(${JSON.stringify(GUARD)}); const { spawnSync } = require('node:child_process'); const { steps } = JSON.parse(require('node:fs').readFileSync(process.env.ROW, 'utf8'));
require('node:test')('a file of tests', () => { steps.forEach(({ by }, at) => { if (by === 'before') return; if (by === 'test') { process.argv[2] = process.env.ROW; process.argv[3] = String(at); require(process.env.WRITER); return; }
  const env = { ...process.env }; if (by === 'computer') delete env.NODE_OPTIONS; const ran = spawnSync(process.execPath, [process.env.WRITER, process.env.ROW, String(at)], { env, encoding: 'utf8', windowsHide: true }); if (ran.status) throw new Error(ran.stderr); }); });`;
const NOW = '@NOW@';
const started = (args, env) => new Promise(done => { const child = spawn(process.execPath, args, { env, windowsHide: true }); let said = ''; for (const out of [child.stdout, child.stderr]) out.on('data', data => { said += data; }); child.on('close', code => done({ code, said })); });

// The report of an update from one commit to the next, and what each row changes in it.
const reportIn = own => ({ from = A, to = B, version = '0.0.1', folder = own, status = 'updated', change = text => text, ago = 0, name = 'toolkit-update-1.md' } = {}) => {
  const text = buildUpdateReport({ args: { syncSource: 'claude-plugin' }, state: normalizedState({ repo_path: folder }), checksum: 'c', context: { repo: { status, repoPath: folder, branch: 'main', fromCommit: from, toCommit: to, changedFiles: ['README.md'] } }, problems: [], reportPath: '' });
  const set = text.replace(/^(- Running bridge version: `)[^`]*/m, `$1${version}`).replace(/^(- Time \(SGT\): `)[^`]*/m, `$1${NOW}`); assert.ok(set.includes(NOW) && set.includes(`version: \`${version}\``), 'the bridge writes its version and the time');
  return [name, change(set), ago];
};

// Git's record of moves knows whole seconds, so a second update comes more than one after the first.
const computer = (reports, moves, wait = 0) => ({ by: 'computer', reports, moves, wait }); const byTest = (reports, moves, by = 'test', wait = 0, how = undefined) => ({ by, reports, moves, wait, how }); const moved = [[A, B, 0]];
const AGAIN = /do not show for certain: run this file again/; const A_TEST = /A test of this file wrote there/;
const ROWS = [
  // what the computer's own update wrote does not count
  ['the update of this computer', report => [computer([report()], moved)], null],
  ['one that had moved the folder before the file began', report => [computer([report()], [[C, A, 900], [A, B, 30]])], null],
  ['two updates in one file', report => [computer([report()], moved), computer([report({ from: B, to: C, name: 'toolkit-update-2.md' })], [[B, C, 0]], 1100)], null],
  // a test wrote it, whatever it says
  ['a test that writes the very text', report => [byTest([report()], moved)], A_TEST],
  ['a process that a test starts', report => [byTest([report()], moved, 'child')], A_TEST],
  ['the update of this computer, and a test', report => [computer([report()], moved), byTest([report({ from: B, to: C, name: 'toolkit-update-2.md' })], [[B, C, 0]], 'test', 1100)], /^(?![^]*toolkit-update-1\.md)[^]*A test of this file wrote there/],
  // nearly like it: red, and it says what to do
  ['this checkout\'s own version', report => [computer([report({ version: TOOLKIT_VERSION })], moved)], AGAIN],
  ['a version that is none', report => [computer([report({ version: 'unknown' })], moved)], AGAIN],
  ['another folder', (report, own) => [computer([report({ folder: path.join(path.dirname(own), 'managed') })], moved)], AGAIN],
  ['a time before this file', report => [computer([report({ ago: 3600 })], [[A, B, 7200]])], AGAIN],
  ['a time to come', report => [computer([report({ ago: -3600 })], moved)], AGAIN],
  ['a folder that did not move', report => [computer([report()], [[C, A, 60]])], AGAIN],
  ['a move that is not its last one', report => [computer([report()], [[A, B, 60], [B, C, 30]])], AGAIN],
  ['a move that came after it', report => [computer([report({ ago: 0 })], [[C, A, 60], [A, B, -60]])], AGAIN],
  ['a move that began elsewhere', report => [computer([report()], [[C, B, 0]])], AGAIN],
  ['a move that ended elsewhere', report => [computer([report()], [[A, C, 0]])], AGAIN],
  ['a line of the record that cannot be read, behind the move', report => [computer([report()], [[A, B, 0], [B, 'zz', 0]])], AGAIN],
  ['no record of moves', report => [computer([report()])], AGAIN],
  ['a move another report told before', report => [{ by: 'before', reports: [report({ name: 'toolkit-update-0.md', ago: 600 })] }, computer([report()], [[A, B, 660]])], AGAIN],
  ['two reports of one move', report => [computer([report(), report({ name: 'toolkit-update-2.md' })], moved)], AGAIN],
  ['an update that moved nothing', report => [computer([report({ status: 'up-to-date' })], moved)], AGAIN],
  ['from a commit to itself', report => [computer([report({ to: A })], [[A, A, 0]])], AGAIN],
  ['a fact that is there twice', (report, own) => [computer([report({ change: text => `${text}- Configured repo path: \`${own}\`\n` })], moved)], AGAIN],
  ['a fact that is missing', report => [computer([report({ change: text => text.replace(/^- Time .*\n/m, '') })], moved)], AGAIN],
  ['an empty report', () => [computer([['toolkit-update-1.md', '', 0]], moved)], AGAIN],
  ['one that cannot be read', () => [computer([['toolkit-update-1.md', null, 0]], moved)], AGAIN],
  ['the update of this computer, and one nearly like it', report => [computer([report()], moved), computer([report({ from: C, to: D, name: 'toolkit-update-2.md' })])], /^(?![^]*toolkit-update-1\.md)[^]*run this file again/],
  ['the update of this computer, and an earlier one that cannot be read', report => [{ by: 'before', reports: [['toolkit-update-0.md', null, 0]] }, computer([report()], moved)], AGAIN],

  // The break list. A report is passed over as the computer's own: four it must still show.
  ['passed over: an update that stopped once the folder had moved', report => [computer([report({ change: text => text.replace('repo update status: `updated`', 'repo update status: `skipped`') })], moved)], AGAIN],
  ['passed over: a second report in the same file, behind the first', report => [computer([report({ change: text => text + text.replaceAll(A, C).replaceAll(B, D) })], moved)], AGAIN],
  ['passed over: another move by then, which Git wrote no words for', report => [computer([report()], [[A, B, 0], [B, C, 0, '']])], AGAIN],
  ['passed over: a record of moves that cannot be read', report => [{ ...computer([report()]), bare: 'folder' }], AGAIN],
  // A test's write is noted as it is made: four that a note of the plain call alone would miss.
  ['noted: written later, by a promise', report => [byTest([report()], moved, 'child', 0, 'promise')], A_TEST],
  ['noted: written later, by a call', report => [byTest([report()], moved, 'child', 0, 'writeFile')], A_TEST],
  ['noted: written aside and moved there', report => [byTest([report()], moved, 'child', 0, 'renameSync')], A_TEST],
  ['noted: a test adds to the one the computer wrote', report => [computer([report()], moved), { ...byTest([report({ change: () => 'x\n' })], undefined, 'test', 0, 'appendFileSync') }], A_TEST],
  // The rarer ways to write one, and a test that only reads what the computer wrote.
  ...[['opened, then written', 'openSync'], ['opened by flags that are a number', 'openFlags'], ['opened later, by a promise', 'promiseOpen'], ['opened later, by a call', 'open'], ['its path is a URL', 'url'], ['its path is bytes', 'bytes'],
    ['its folder copied in', 'folder'], ['a folder above it copied in', 'folderAbove'], ['the same later, by a promise', 'folderLater'],
    // The break list of these ways: four that must be noted as well.
    ['opened only to read, and made by that', 'openMake'], ['a second name for a file that lies elsewhere', 'copyLink'], ['a folder above it copied in, both given as URLs', 'folderUrl']].map(([what, how]) => [`noted: ${what}`, report => [byTest([report()], moved, 'child', 0, how)], A_TEST]),
  ['noted: opened to read and write the one the computer wrote', report => [computer([report()], moved), byTest([report({ change: () => 'x\n' })], undefined, 'test', 0, 'openBoth')], A_TEST],
  ...['openRead', 'openReadFlags'].map(how => [`not noted: a test reads the one the computer wrote (${how})`, report => [computer([report()], moved), byTest([report()], undefined, 'test', 0, how)], null]),
];
test.describe('a report in the real folder while a file of tests runs', { concurrency: 4 }, () => {
  for (const [at, [what, make, says]] of ROWS.entries()) test(`${says ? 'red' : 'no fault'}: ${what}`, async () => {
    const root = path.join(privateTemp, `row ${at}`); const [home, real] = ['home', 'temp'].map(name => path.join(root, name)); for (const folder of [home, real]) fs.mkdirSync(folder, { recursive: true });
    const own = path.join(home, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit'); const dir = path.join(real, 'ai-agent-toolkit', 'update-reports'); const steps = make(reportIn(own), own);
    const [row, writer, inner] = ['row.json', 'writer.cjs', 'inner.test.cjs'].map(name => path.join(root, name)); fs.writeFileSync(row, JSON.stringify({ dir, own, now: NOW, steps })); fs.writeFileSync(writer, WRITER); fs.writeFileSync(inner, INNER);
    const env = { ...process.env, HOME: home, USERPROFILE: home, TEMP: real, TMP: real, TMPDIR: real, ROW: row, WRITER: writer }; for (const name of ['NODE_OPTIONS', 'NODE_TEST_CONTEXT', 'TOOLKIT_TEST_REAL_TEMP', 'TOOLKIT_TEST_PROTECTED_FILES', 'TOOLKIT_TEST_EDITOR_RECORD', 'TOOLKIT_TEST_REAL_REPORTS']) delete env[name];
    if (steps[0].by === 'before') { const made = await started([writer, row, '0'], env); assert.equal(made.code, 0, made.said); }
    const { code, said } = await started(['--test', inner], env); const wrote = [...new Set(steps.flatMap(({ reports }) => reports.map(([name]) => name)))]; assert.deepEqual(fs.readdirSync(dir).sort(), wrote.sort(), `each report is there, and stays: ${said}`);
    if (!says) return assert.equal(code, 0, said);
    assert.notEqual(code, 0, said); const line = /[^\n]*Toolkit update report\(s\) appeared[^\n]*/.exec(said)?.[0]; assert.ok(line, said); assert.match(line, says);
  });
});
