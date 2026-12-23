'use strict';

// Memory tidy, what check reads from a note's text and the programme's facts (#1980): ties read
// anywhere, the read quote from the note's body, and the controller, lane and missing-path flags,
// with the same fixtures as toolkit-memory-tidy.test.cjs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const tidyModule = require('../scripts/toolkit-memory-tidy.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const {
  ROOT, VERSION, RULE_FILE, RULE_QUOTE, GONE_PATH, runGit, note, world, cli, cliBare, sheetFile, readSheet, writeSheet, row, withReads, filled, previewCode, snapshot, backupOf,
} = require('./support/memory-tidy-fixture.cjs');

// ---- workaround notes: tied to the task that fixes them ----

const FIXTURE_REPO = 'toolkit-test-fixture/memory';
// Toolkit's own repository, as this checkout's origin names it: another repository, so not read.
const TOOLKIT_REPO = (() => { const url = spawnSync('git', ['-C', ROOT, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8' }).stdout.trim(); return (tidyModule.normOrigin(url) || '').replace(/^github\.com\//, ''); })();
const TIED = {
  'g-closed.md': note('g-closed', `Run ${GONE_PATH} before every merge.`, 'Works around: #12, Toolkit 3.100.0\n'),
  'h-open.md': note('h-open', 'Send a link instead of the merge card.', `- Works around: #13, Toolkit ${VERSION}\n`),
  'i-other.md': note('i-other', 'Retry the flaky upload once.', 'Works around: someone-else/tool#14\n'),
  'j-toolkit.md': note('j-toolkit', 'Wait a turn before the smoke.', `**Works around:** ${TOOLKIT_REPO}#15.\n`),
  'k-malformed.md': note('k-malformed', 'Skip the second check.', 'Works around: issue twelve\n'),
};
function tiedWorld(t) {
  const w = world(t);
  runGit(w.main, 'remote', 'set-url', 'origin', `https://github.com/${FIXTURE_REPO}.git`);
  for (const [file, text] of Object.entries(TIED)) fs.writeFileSync(path.join(w.memory, file), text);
  fs.appendFileSync(path.join(w.memory, 'MEMORY.md'), Object.keys(TIED).map(file => `- [${file}](${file}) - tied\n`).join(''));
  return w;
}
// An issue reader standing in for GitHub: records each request and answers from `states`, with
// `unread` asked issues GitHub left without an answer (a number or repository it could not resolve).
function reader(states, unread = 0) {
  const calls = [];
  const read = asks => { calls.push(JSON.parse(JSON.stringify(asks))); return { states: new Map(Object.entries(states)), unread }; };
  return Object.assign(read, { calls });
}

// The real shapes of tie lines in a controller's memory (#1980 G0 probe): mid-line after "How to
// apply", followed by a Related line, with a parenthetical before the version, at a line start, two
// in one note, one inside inline code, and one in a form the reader cannot read.
const REAL_TIES = {
  midLine: `**How to apply:** also tell builders to stop their background tasks. Works around: ${FIXTURE_REPO}#1696, Toolkit 3.249.0. Related: [[owner-archive-finished-sessions]].`,
  midLineRelated: `**How to apply:** when a lane frees, read the queue in order. Works around: ${FIXTURE_REPO}#1808, Toolkit 3.249.0. Related: [[owner-one-live-lane]].`,
  parenthetical: `**How to apply:** check the v4 share first. Works around: ${FIXTURE_REPO}#1808 (self-blocker and blocker-check rows), Toolkit 3.281.0.`,
  lineStart: `Works around: ${FIXTURE_REPO}#893, Toolkit 3.257.3.`,
  codeSpan: 'For a note whose `Works around:` task has closed, double-check the fix shipped.',
  unreadable: 'Never wait for the owner to notice. Works around the #1467 free-slot row.',
};

test('workarounds: tie lines are read anywhere in a note, in the real shapes; inline code and unreadable forms are not ties (#1980 escaped bug)', () => {
  const { tiesOf } = tidyModule;
  const tie = issue => ({ repository: FIXTURE_REPO, issue });
  assert.deepEqual(tiesOf(`Body.\n${REAL_TIES.midLine}\n`), { ties: [tie(1696)], unread: 0 }, 'mid-line after How to apply, Related after it');
  assert.deepEqual(tiesOf(`Body.\n${REAL_TIES.midLineRelated}\n`), { ties: [tie(1808)], unread: 0 });
  assert.deepEqual(tiesOf(`Body.\n${REAL_TIES.parenthetical}\n`), { ties: [tie(1808)], unread: 0 }, 'a parenthetical before the version');
  assert.deepEqual(tiesOf(`Body.\r\n${REAL_TIES.lineStart}\r\n`), { ties: [tie(893)], unread: 0 }, 'line start, CRLF');
  assert.deepEqual(tiesOf(`${REAL_TIES.midLine}\n\n${REAL_TIES.parenthetical}\n${REAL_TIES.unreadable}\n`), { ties: [tie(1696), tie(1808)], unread: 1 }, 'two ties and an unreadable mention in one note');
  assert.deepEqual(tiesOf(`${REAL_TIES.midLineRelated}\n${REAL_TIES.parenthetical}\n`), { ties: [tie(1808)], unread: 0 }, 'the same tie twice is one tie');
  assert.deepEqual(tiesOf(`Body.\n${REAL_TIES.codeSpan}\n`), { ties: [], unread: 0 }, 'inline code is not read');
  assert.deepEqual(tiesOf('Body.\n```\nWorks around: #12\n```\n'), { ties: [], unread: 0 }, 'a fenced code block is not read');
  assert.deepEqual(tiesOf(`Body.\n${REAL_TIES.unreadable}\n`), { ties: [], unread: 1 });
  const good = [
    ['- Works around: #12', { repository: null, issue: 12 }],
    ['**Works around:** #12, Toolkit 3.1.0.', { repository: null, issue: 12 }],
    ['  Works around: #12', { repository: null, issue: 12 }],
    ['Works around: #12, toolkit 3.1.0', { repository: null, issue: 12 }],
    ['Works around: #12; see the row.', { repository: null, issue: 12 }],
    ['(Works around: #12).', { repository: null, issue: 12 }],
    ['Kept (Works around: someone/tool#12, Toolkit 3.1.0) for now.', { repository: 'someone/tool', issue: 12 }],
  ];
  for (const [line, expected] of good) assert.deepEqual(tiesOf(`Body.\n${line}\n`), { ties: [expected], unread: 0 }, line);
  const bad = ['Works around: issue 12', 'Works around:  #12', 'Works around: #0', 'Works around: a/b/c#12', 'Works around: #12345678', 'Works around: Toolkit 3.1.0', 'xWorks around: #12', 'Works around: #12x'];
  for (const text of bad) assert.deepEqual(tiesOf(`Body.\n${text}\n`), { ties: [], unread: 1 }, text);
  assert.deepEqual(tiesOf('Body.\nworks around: #12\nNo tie here.\n'), { ties: [], unread: 0 }, 'only the capitalised words are a tie mention');
  // A second issue after a tie is never dropped silently: the tie is read and the rest counts as unread.
  for (const line of ['Works around: #12 and #13', 'Works around: #12, #13.', 'Works around: #12 or someone/tool#13', '(Works around: #12 & #13)']) assert.deepEqual(tiesOf(`Body.\n${line}\n`), { ties: [{ repository: null, issue: 12 }], unread: 1 }, line);
  // Any further issue on the tie's clause counts, in any joining word or mark (G2d L8); a later sentence is not the tie's.
  for (const line of ['Works around: #12, and #13', 'Works around: #12; #13', 'Works around: #12 plus #13', 'Works around: #12 + #13', 'Works around: #12 AND #13', 'Works around: #12 and 13', 'Works around: #12 (and #13)', 'Works around: #12, Toolkit 3.1.0, and #13']) assert.deepEqual(tiesOf(`Body.\n${line}\n`), { ties: [{ repository: null, issue: 12 }], unread: 1 }, line);
  for (const line of ['Works around: #12. See PR #13 for the history.', 'Works around: #12, Toolkit 3.1.0. Then #13 is another task.']) assert.deepEqual(tiesOf(`Body.\n${line}\n`), { ties: [{ repository: null, issue: 12 }], unread: 0 }, line);
  // At most 5 distinct ties; the rest are counted as unread.
  assert.deepEqual(tiesOf([1, 2, 3, 4, 5, 6].map(n => `Works around: #${n}.`).join('\n')), { ties: [1, 2, 3, 4, 5].map(issue => ({ repository: null, issue })), unread: 1 });
  // A shape that holds a line feed splits into lines of its own, leaving the tie line clean, so only
  // shapes that stay on the tie's line are tried. No hostile shape next to or inside the form is read.
  for (const shape of hostile.cases(['free-text', 'quoting', 'invisible']).filter(item => !item.text.includes('\n'))) {
    for (const text of [`Works around: #12${shape.text}`, `Works around: ${shape.text}#12`, `Works around:${shape.text} #12`, `${shape.text}Works around: #12`]) {
      assert.deepEqual(tiesOf(`Body.\n${text}\n`).ties, [], `${shape.id}: ${JSON.stringify(text)}`);
    }
  }
  // A line holding an invisible character anywhere gives no tie.
  assert.deepEqual(tiesOf(`Body ${String.fromCodePoint(0x200b)} here. Works around: #12.\n`).ties, []);
});

test('workarounds: check flags a closed tie written mid-line, the real shape (#1980 escaped bug, end to end)', t => {
  const w = tiedWorld(t);
  fs.writeFileSync(path.join(w.memory, 'l-midline.md'), note('l-midline', 'Stop background tasks before the final report.', `${REAL_TIES.midLine.replace(`${FIXTURE_REPO}#1696`, '#1696')}\n`));
  fs.appendFileSync(path.join(w.memory, 'MEMORY.md'), '- [Mid-line tie](l-midline.md) - tied\n');
  const issues = reader({ [`${FIXTURE_REPO}#1696`]: 'CLOSED', [`${FIXTURE_REPO}#12`]: 'OPEN', [`${FIXTURE_REPO}#13`]: 'OPEN' });
  const checked = cli(w, ['check', '--out', sheetFile(w)], { issues });
  assert.equal(checked.code, 0, checked.err);
  const entry = row(readSheet(w), 'l-midline.md');
  // On the old reader this note reads as untied, so its closed fix task is never flagged.
  assert.deepEqual(entry.flags, ['issue-closed'], 'the closed tie mid-line is flagged');
  assert.deepEqual(entry.ties, [{ repository: null, issue: 1696 }]);
  assert.deepEqual(entry.named, { 'issue-closed': ['#1696'] });
  assert.match(checked.out, /Workaround notes whose fix task has closed: \d+\. l-midline\.md \(#1696\)/);
  assert.match(checked.out, /Notes that say Works around in a form this tool cannot read: \d+\. k-malformed\.md/);
});

test('workarounds: check makes one bounded read of this repository\'s tied issues only and flags the closed ones', t => {
  const w = tiedWorld(t);
  const issues = reader({ [`${FIXTURE_REPO}#12`]: 'CLOSED', [`${FIXTURE_REPO}#13`]: 'OPEN', [`${TOOLKIT_REPO}#15`]: 'CLOSED', 'someone-else/tool#14': 'CLOSED' });
  const checked = cli(w, ['check', '--out', sheetFile(w)], { issues });
  assert.equal(checked.code, 0, checked.err);
  assert.equal(issues.calls.length, 1, 'one request');
  const asked = Object.fromEntries(issues.calls[0].map(ask => [`${ask.owner}/${ask.name}`, ask.numbers]));
  assert.deepEqual(asked, { [FIXTURE_REPO]: [12, 13] }, 'another repository, Toolkit\'s own included, is never read');
  const sheet = readSheet(w);
  assert.deepEqual(row(sheet, 'g-closed.md').flags, ['issue-closed', 'missing-path']);
  assert.deepEqual(row(sheet, 'g-closed.md').ties, [{ repository: null, issue: 12 }]);
  assert.deepEqual(row(sheet, 'g-closed.md').named, { 'issue-closed': ['#12'], 'missing-path': [GONE_PATH] });
  assert.deepEqual(row(sheet, 'h-open.md').flags, []);
  assert.deepEqual(row(sheet, 'i-other.md').flags, [], 'not read, so not flagged');
  assert.deepEqual(row(sheet, 'j-toolkit.md').flags, [], 'Toolkit\'s own repository is not read');
  assert.deepEqual(row(sheet, 'k-malformed.md').ties, []);
  assert.equal(row(sheet, 'k-malformed.md').ties_unread, 1);
  assert.deepEqual(row(sheet, 'a-default.md').flags, []);
  assert.deepEqual(sheet.workarounds, { tied: 4, read: 2, closed: 1, note: '2 tied notes named an issue this tool does not read (another repository, or past the first 20 issues), so they were not checked' });
  assert.match(checked.out, /Workaround notes whose fix task has closed: \d+\. g-closed\.md \(#12\)\. Check that the fix shipped in this release/);
  // Notes with no tie line make no read at all.
  const plain = world(t);
  const none = reader({});
  assert.equal(cli(plain, ['check', '--out', sheetFile(plain)], { issues: none }).code, 0);
  assert.equal(none.calls.length, 0);
  assert.deepEqual(readSheet(plain).workarounds, { tied: 0, read: 0, closed: 0, note: null });
});

test('workarounds: an issue GitHub could not resolve is one visible note; the issues it did resolve still flag', t => {
  const w = tiedWorld(t);
  const issues = reader({ [`${FIXTURE_REPO}#12`]: 'CLOSED' }, 1);
  const checked = cli(w, ['check', '--out', sheetFile(w)], { issues });
  assert.equal(checked.code, 0, checked.err);
  const sheet = readSheet(w);
  assert.deepEqual(row(sheet, 'g-closed.md').flags, ['issue-closed', 'missing-path']);
  assert.match(sheet.workarounds.note, /GitHub could not resolve 1 of the 2 tied issues \(a number or repository it does not find\), so those were not checked/);
  assert.match(checked.out, /Note: .*GitHub could not resolve 1 of the 2 tied issues/);
  // A repository GitHub cannot resolve leaves every issue unchecked, and the note says so.
  const none = tiedWorld(t);
  const all = cli(none, ['check', '--out', sheetFile(none)], { issues: reader({}, 2) });
  assert.equal(all.code, 0, all.err);
  assert.match(readSheet(none).workarounds.note, /GitHub could not resolve any of the 2 tied issues \(a number or repository it does not find\), so none was checked/);
});

test('workarounds: the GitHub reader counts every asked issue left without an answer, from gh\'s real answer shapes', () => {
  const asks = [{ owner: 'toolkit-test-fixture', name: 'memory', numbers: [12, 13] }];
  const answering = answer => () => ({ status: answer.errors ? 1 : 0, stdout: JSON.stringify(answer), stderr: '' });
  // The repository itself cannot be resolved: one error, two issues unchecked.
  const gone = tidyModule.readIssueStates(asks, answering({ data: { r0: null }, errors: [{ type: 'NOT_FOUND', path: ['r0'] }] }));
  assert.deepEqual({ states: [...gone.states], unread: gone.unread }, { states: [], unread: 2 });
  // One number not found, one closed issue.
  const one = tidyModule.readIssueStates(asks, answering({ data: { r0: { i12: { __typename: 'Issue', state: 'CLOSED' }, i13: null } }, errors: [{ type: 'NOT_FOUND', path: ['r0', 'i13'] }] }));
  assert.deepEqual({ states: [...one.states], unread: one.unread }, { states: [['toolkit-test-fixture/memory#12', 'CLOSED']], unread: 1 });
  // A pull request is answered, not unread, and gives no issue state.
  const pr = tidyModule.readIssueStates(asks, answering({ data: { r0: { i12: { __typename: 'PullRequest' }, i13: { __typename: 'Issue', state: 'OPEN' } } } }));
  assert.deepEqual({ states: [...pr.states], unread: pr.unread }, { states: [['toolkit-test-fixture/memory#13', 'OPEN']], unread: 0 });
  // No answer at all is a failed read.
  assert.throws(() => tidyModule.readIssueStates(asks, () => ({ status: 1, stdout: '', stderr: 'boom' })), /gh exited 1/);
});

test('workarounds: at most 20 issues are read; a failed read is one visible note, flags nothing and still writes the worksheet', t => {
  const w = tiedWorld(t);
  for (let n = 100; n < 125; n += 1) fs.writeFileSync(path.join(w.memory, `m${n}.md`), note(`m${n}`, `Note ${n}.`, `Works around: #${n}\n`));
  const issues = reader({});
  assert.equal(cli(w, ['check', '--out', sheetFile(w)], { issues }).code, 0);
  assert.equal(issues.calls[0].reduce((sum, ask) => sum + ask.numbers.length, 0), 20);
  assert.match(readSheet(w).workarounds.note, /tied notes named an issue this tool does not read/);
  const failing = tiedWorld(t);
  const checked = cli(failing, ['check', '--out', sheetFile(failing)], { issues: () => { throw new Error('gh exited 1'); } });
  assert.equal(checked.code, 0, checked.err);
  const sheet = readSheet(failing);
  assert.ok(sheet.notes.every(entry => !entry.flags.includes('issue-closed')));
  assert.match(checked.out, /Note: closed issues were not checked: the GitHub read failed \(gh exited 1\), so no note is flagged\./);
});

test('workarounds: a closed tie the agent judged out of date is marked in the owner\'s list and goes only on the owner\'s pick and yes to the preview', t => {
  const w = tiedWorld(t);
  const issues = reader({ [`${FIXTURE_REPO}#12`]: 'CLOSED', [`${FIXTURE_REPO}#13`]: 'CLOSED' });
  fs.rmSync(sheetFile(w), { force: true });
  assert.equal(cli(w, ['check', '--out', sheetFile(w)], { issues }).code, 0);
  const sheet = readSheet(w);
  const set = (file, fields) => Object.assign(row(sheet, file), fields);
  set('a-default.md', { verdict: 'default', gist: 'No attribution footers in commits or PRs.', evidence: { file: RULE_FILE, quote: RULE_QUOTE } });
  set('b-outdated.md', { verdict: 'outdated', gist: 'Runs a script Toolkit retired.', evidence: { missing_path: GONE_PATH } });
  set('c-fact.md', { verdict: 'keep', gist: 'A fact.', why: 'Kept for this test.' });
  set('d-pref.md', { verdict: 'owner-preference', gist: 'Short replies.' });
  set('e-gap.md', { verdict: 'keep', gist: 'A gap.', why: 'Kept for this test.' });
  set('f-keep.md', { verdict: 'keep', gist: 'PATH gap.', why: 'Kept for this test.' });
  set('g-closed.md', { verdict: 'outdated', gist: 'Works around a fixed merge bug.', evidence: { missing_path: GONE_PATH } });
  set('h-open.md', { verdict: 'keep', gist: 'Fix not in this release yet.', why: 'The release lacks the fix.' });
  set('i-other.md', { verdict: 'keep', gist: 'Other tool.', why: 'Not read.' });
  set('j-toolkit.md', { verdict: 'keep', gist: 'Toolkit tie.', why: 'Not read.' });
  set('k-malformed.md', { verdict: 'keep', gist: 'Malformed tie.', why: 'No tie.' });
  for (const entry of sheet.index) entry.verdict = entry.fixable ? 'fix' : 'keep';
  withReads(w, sheet);
  writeSheet(w, sheet);
  const verify = cli(w, ['verify', '--worksheet', sheetFile(w)], { issues });
  assert.equal(verify.code, 0, verify.err);
  const g = row(sheet, 'g-closed.md').n;
  const b = row(sheet, 'b-outdated.md').n;
  // The flagged note is in the owner's list like any other, marked, and pickable by the owner only.
  assert.ok(verify.out.includes(`| ${g} | g-closed.md: Works around a fixed merge bug. | Removed, with its MEMORY.md line; 8 lines go | Toolkit no longer has \`${GONE_PATH}\`, which this note relies on; its fix task #12 has closed and the agent checked that this release has the fix |`), verify.out);
  assert.ok(verify.out.includes(`\n| ${b} | b-outdated.md: `), 'offered to the owner like any out-of-date note');
  assert.ok(!verify.out.includes('h-open.md'), 'a kept note is counted, never listed');
  assert.match(verify.out, /\*\*Everything else stays:\*\* 8 notes \(your own preferences: 1, kept as memory: 7\), 1 of them flagged and judged to stay \(fix task closed: 1\)\./, 'a closed tie the agent kept is counted');
  assert.doesNotMatch(verify.out, /without asking the owner|removes these itself/);
  // Nothing changes until the owner's yes to the exact preview; then the usual record.
  assert.ok(fs.existsSync(path.join(w.memory, 'g-closed.md')));
  const plan = /Plan code \(for the agent\): ([0-9a-f]{16})/.exec(verify.out)[1];
  const preview = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', String(g)]);
  assert.equal(preview.code, 0, preview.err);
  assert.ok(fs.existsSync(path.join(w.memory, 'g-closed.md')), 'a preview changes nothing');
  const applied = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', String(g), '--preview', previewCode(preview.out)]);
  assert.equal(applied.code, 0, applied.err);
  assert.equal(fs.existsSync(path.join(w.memory, 'g-closed.md')), false);
  const summary = fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8');
  assert.match(summary, /g-closed\.md`: out of date or against toolkit\. Toolkit no longer has `[^`]+`; its fix task #12 has closed\./);
  assert.match(summary, /: the owner said yes to preview [0-9a-f]{16}; f[0-9a-f]{8}: removed g-closed\.md/);
});

test('workarounds: verify refuses flags or a workarounds record check did not write, and flags GitHub does not show now', t => {
  const w = tiedWorld(t);
  const issues = reader({ [`${FIXTURE_REPO}#12`]: 'CLOSED', [`${FIXTURE_REPO}#13`]: 'OPEN' });
  const tamper = (change, expected, verifyIssues = issues) => {
    fs.rmSync(sheetFile(w), { force: true });
    assert.equal(cli(w, ['check', '--out', sheetFile(w)], { issues }).code, 0);
    const sheet = readSheet(w);
    for (const entry of sheet.notes) Object.assign(entry, { verdict: 'keep', gist: 'A note.', why: 'Kept.' });
    for (const entry of sheet.index) entry.verdict = 'keep';
    withReads(w, sheet);
    change(sheet);
    writeSheet(w, sheet);
    const result = cli(w, ['verify', '--worksheet', sheetFile(w)], { issues: verifyIssues });
    assert.equal(result.code, 1);
    assert.match(result.err, expected);
  };
  tamper(sheet => { row(sheet, 'a-default.md').flags = ['issue-closed']; }, /Row \d+ \(a-default\.md\): its flags are not the ones check wrote/);
  tamper(sheet => { row(sheet, 'h-open.md').flags = ['retire']; }, /Row \d+ \(h-open\.md\): its flags are not the ones check wrote/);
  tamper(sheet => { row(sheet, 'g-closed.md').flags = 'issue-closed'; }, /its flags are not the ones check wrote/);
  tamper(sheet => { row(sheet, 'g-closed.md').ties = [{ repository: null, issue: 99 }]; }, /The memory changed since this worksheet was made/);
  tamper(sheet => { row(sheet, 'g-closed.md').named = { 'issue-closed': ['#13'], 'missing-path': [GONE_PATH] }; }, /The workaround flags differ from what GitHub shows now \(g-closed\.md\)/);
  // An open tie marked closed by hand, a closed flag dropped by hand, and an issue that changed state.
  tamper(sheet => { Object.assign(row(sheet, 'h-open.md'), { flags: ['issue-closed'], named: { 'issue-closed': ['#13'] } }); }, /The workaround flags differ from what GitHub shows now \(h-open\.md\)\. Run check again\./);
  tamper(sheet => { Object.assign(row(sheet, 'g-closed.md'), { flags: ['missing-path'], named: { 'missing-path': [GONE_PATH] } }); }, /The workaround flags differ from what GitHub shows now \(g-closed\.md\)\. Run check again\./);
  tamper(() => {}, /The workaround flags differ from what GitHub shows now \(g-closed\.md\)/, reader({ [`${FIXTURE_REPO}#12`]: 'OPEN', [`${FIXTURE_REPO}#13`]: 'OPEN' }));
  // A flag that cannot be confirmed (the read fails) is never shown.
  tamper(() => {}, /The workaround flags could not be confirmed on GitHub \(gh exited 1\)\. Run check again when GitHub can be read\./, () => { throw new Error('gh exited 1'); });
  // The same sheet, unedited, passes; and a sheet with no flags needs no confirmation when the read fails.
  fs.rmSync(sheetFile(w), { force: true });
  assert.equal(cli(w, ['check', '--out', sheetFile(w)], { issues }).code, 0);
  const sheet = readSheet(w);
  for (const entry of sheet.notes) Object.assign(entry, { verdict: 'keep', gist: 'A note.', why: 'Kept.' });
  for (const entry of sheet.index) entry.verdict = 'keep';
  withReads(w, sheet);
  writeSheet(w, sheet);
  assert.equal(cli(w, ['verify', '--worksheet', sheetFile(w)], { issues }).code, 0);
  const quiet = tiedWorld(t);
  assert.equal(cli(quiet, ['check', '--out', sheetFile(quiet)], { issues: reader({}) }).code, 0);
  const plainSheet = readSheet(quiet);
  for (const entry of plainSheet.notes) Object.assign(entry, { verdict: 'keep', gist: 'A note.', why: 'Kept.' });
  for (const entry of plainSheet.index) entry.verdict = 'keep';
  withReads(quiet, plainSheet);
  writeSheet(quiet, plainSheet);
  assert.equal(cli(quiet, ['verify', '--worksheet', sheetFile(quiet)], { issues: () => { throw new Error('gh exited 1'); } }).code, 0);
  tamper(sheet => { sheet.workarounds = { tied: 1 }; }, /The workarounds record is not the one check wrote/);
});

// ---- notes read whole and checked against the programme's facts (#1980 S1) ----

// The shape of a real predecessor takeover note and its MEMORY.md line (controller-4 at epoch 10,
// written by the chat that took over from controller-3), while controller-8 holds the parent at epoch 14.
const TAKEOVER = 'toolkit-controller-takeover-20261122.md';
const TAKEOVER_TEXT = [
  '---',
  'name: toolkit-controller-takeover-20261122',
  'description: "Controller writer is claude-code-desktop-controller-4 at epoch 10 (INT-TK421-1400, 28 Nov 2026 17:21Z); programme.cjs writes need --session and --controller flags"',
  'metadata:',
  '  type: project',
  '---',
  '',
  'On 28 Nov 2026 17:21Z a new Claude Code desktop chat took over #421 from claude-code-desktop-controller-3 (epoch 9 -> 10), record INT-TK421-1400. Controller settings (2 lanes, stack owner-claude) saved in the store.',
  '',
  '**How to apply:**',
  '- Every programme.cjs write needs `--session claude-code-desktop-controller-4 --controller`.',
  '- A later takeover takes a new name (e.g. -5); the dry run proves the old writer stopped.',
  '',
].join('\n');
const TAKEOVER_LINE = `- [Takeover 25 Nov, epoch 9](${TAKEOVER}) - writer claude-code-desktop-controller-3; programme writes need --session/--controller.`;
const POINTER_TEXT = note('takeover-pointer', 'Takeover 10 Dec: the writer is claude-code-desktop-controller-8 at epoch 14; the hand note of claude-code-desktop-controller-7 is the comment before it.');
const ECHO_TEXT = '---\nname: echo\ndescription: Run the tests one file at a time in this repository\nmetadata:\n  type: feedback\n---\n\nRun the tests one file at a time in this repository.\n';
const HOLDER = () => ({ holder: 'claude-code-desktop-controller-8', epoch: 14 });

function takeoverWorld(t, extra = {}) {
  const w = world(t, { notes: false });
  const files = { [TAKEOVER]: TAKEOVER_TEXT, 'takeover-pointer.md': POINTER_TEXT, 'echo.md': ECHO_TEXT, ...extra };
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(w.memory, file), text);
  fs.writeFileSync(path.join(w.memory, 'MEMORY.md'), [TAKEOVER_LINE, '- [Takeover pointer](takeover-pointer.md) - controller-8, epoch 14', '- [Echo](echo.md) - tests one at a time', ...Object.keys(extra).map(file => `- [${file}](${file}) - extra`), ''].join('\n'));
  return w;
}
const keepAll = (w, sheet) => {
  for (const entry of sheet.notes) if (!entry.verdict) Object.assign(entry, { verdict: 'keep', gist: 'A note.', why: 'Kept.' });
  for (const entry of sheet.index) entry.verdict = 'keep';
  return withReads(w, sheet);
};

test('verify: a verdict must quote the note\'s body beyond its description, so a body-blind sheet is refused (#1980 T1)', t => {
  const w = takeoverWorld(t);
  assert.equal(cli(w, ['check', '--out', sheetFile(w)]).code, 0);
  const base = readSheet(w);
  assert.equal(base.schema, 'toolkit-memory-tidy/3');
  assert.equal(row(base, TAKEOVER).body_new, true);
  assert.equal(row(base, 'echo.md').body_new, false, 'the body only repeats the description');
  const attempt = (change, expected) => {
    const sheet = JSON.parse(JSON.stringify(base));
    keepAll(w, sheet);
    change(sheet);
    writeSheet(w, sheet);
    const result = cli(w, ['verify', '--worksheet', sheetFile(w)]);
    if (expected) {
      assert.equal(result.code, 1, String(expected));
      assert.match(result.err, expected);
    } else assert.equal(result.code, 0, result.err);
    return result;
  };
  attempt(sheet => { row(sheet, TAKEOVER).read = 'programme.cjs writes need --session and --controller flags'; }, /Row \d+ \(toolkit-controller-takeover-20261122\.md\): the read quote is not in the note's body word for word, so the note was not opened/);
  attempt(sheet => { row(sheet, TAKEOVER).read = 'Controller writer is claude-code-desktop-controller-4 at epoch 10'; }, /the read quote is not in the note's body word for word/);
  attempt(sheet => { row(sheet, TAKEOVER).read = 'the dry run proves the old writer never stopped at all'; }, /the read quote is not in the note's body/);
  attempt(sheet => { row(sheet, TAKEOVER).read = null; }, /Row \d+ \(toolkit-controller-takeover-20261122\.md\): give read, 6 or more words copied from the note's body/);
  attempt(sheet => { row(sheet, TAKEOVER).read = 'the old writer stopped'; }, /give read, 6 or more words copied from the note's body/);
  // A quote must start and end on whole words of the body (G2 L1), and the refusal says so (G2d L7).
  attempt(sheet => { row(sheet, TAKEOVER).read = 'he dry run proves the old writer stopped'; }, /Row \d+ \(toolkit-controller-takeover-20261122\.md\): the read quote starts or ends inside a word of the note's body/);
  attempt(sheet => { row(sheet, TAKEOVER).read = 'the dry run proves the old writer stoppe'; }, /the read quote starts or ends inside a word of the note's body/);
  attempt(sheet => { row(sheet, 'echo.md').read = 'Run the tests one file at a time'; }, /Row \d+ \(echo\.md\): the note's body holds no 6 words in a row beyond its description and MEMORY\.md line, so read is null/);
  for (const shape of hostile.cases(['invisible', 'line-breaks']).filter(item => item.points.length)) {
    attempt(sheet => { row(sheet, TAKEOVER).read = `the dry run proves${shape.text} the old writer stopped`; }, /give read|the read quote is not in the note's body/);
  }
  const passed = attempt(sheet => { row(sheet, TAKEOVER).read = 'the dry run   proves the old writer stopped.'; }, null);
  const summary = fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8');
  assert.match(summary, /echo\.md`: kept as memory, with why; its body adds nothing quotable to its description\./);
  assert.ok(!summary.includes('dry run'), 'the store summary never holds the read quote');
});

test('check: a note that names an earlier controller or epoch is flagged with what it names; one naming the holder is not (#1980 T2)', t => {
  const w = takeoverWorld(t);
  const checked = cli(w, ['check', '--out', sheetFile(w)], { programme: HOLDER });
  assert.equal(checked.code, 0, checked.err);
  const sheet = readSheet(w);
  assert.deepEqual(row(sheet, TAKEOVER).flags, ['controller-superseded']);
  assert.deepEqual(row(sheet, TAKEOVER).named, { 'controller-superseded': ['claude-code-desktop-controller-4', 'claude-code-desktop-controller-3', 'epoch 10', 'epoch 9'] });
  assert.deepEqual(row(sheet, 'takeover-pointer.md').flags, [], 'a note naming the holder may name its predecessor');
  assert.deepEqual(row(sheet, 'echo.md').named, {});
  assert.deepEqual(sheet.programme, { holder: 'claude-code-desktop-controller-8', epoch: 14, lanes: null, note: 'lane counts were not checked: this checkout has no remote, so no controller settings belong to it' });
  assert.match(checked.out, /Notes that disagree with this repository's programme facts or this release: 3\. toolkit-controller-takeover-20261122\.md \(an earlier controller\)\. .*a flag never removes a note/);
  // Only the index line names the old writer: still flagged, since that line loads in every chat.
  const indexOnly = takeoverWorld(t, { 'plain.md': note('plain', 'A plain note about merging pull requests one at a time.') });
  fs.appendFileSync(path.join(indexOnly.memory, 'MEMORY.md'), '- [Plain again](plain.md) - from claude-code-desktop-controller-6\n');
  cli(indexOnly, ['check', '--out', sheetFile(indexOnly)], { programme: HOLDER });
  assert.deepEqual(row(readSheet(indexOnly), 'plain.md').named, { 'controller-superseded': ['claude-code-desktop-controller-6'] });
  // A repository with no programme, or a read that fails: one visible note and no flag.
  for (const [label, programme, expected] of [
    ['no parent document', () => null, /the controller and epoch were not checked: this repository has no programme parent document/],
    ['governance off', () => { const error = new Error('Toolkit\'s GitHub governance is OFF'); error.code = 'GITHUB_GOVERNANCE_OFF'; throw error; }, /the controller and epoch were not checked: the programme could not be read \(GITHUB_GOVERNANCE_OFF\)/],
    ['unheld parent', () => ({ holder: null, epoch: 3 }), /the controller and epoch were not checked: no controller holds the parent/],
  ]) {
    const quiet = takeoverWorld(t);
    const result = cli(quiet, ['check', '--out', sheetFile(quiet)], { programme });
    assert.equal(result.code, 0, `${label}: ${result.err}`);
    assert.ok(readSheet(quiet).notes.every(entry => !entry.flags.includes('controller-superseded')), label);
    assert.match(readSheet(quiet).programme.note, expected, label);
    assert.match(result.out, /Note: .*the controller and epoch were not checked/, label);
  }
});

test('verify: controller, lane and path flags must be what the programme facts and this release show now (#1980 T2)', t => {
  const w = takeoverWorld(t);
  const run = (change, verifyWith, expected) => {
    fs.rmSync(sheetFile(w), { force: true });
    assert.equal(cli(w, ['check', '--out', sheetFile(w)], { programme: HOLDER }).code, 0);
    const sheet = keepAll(w, readSheet(w));
    change(sheet);
    writeSheet(w, sheet);
    const result = cli(w, ['verify', '--worksheet', sheetFile(w)], { programme: verifyWith });
    if (expected) {
      assert.equal(result.code, 1, String(expected));
      assert.match(result.err, expected);
    } else assert.equal(result.code, 0, result.err);
  };
  run(() => {}, HOLDER, null);
  run(() => {}, () => ({ holder: 'claude-code-desktop-controller-9', epoch: 15 }), /The programme flags differ from this repository's programme facts and this release now \(takeover-pointer\.md\)\. Run check again\./);
  run(() => {}, () => { throw Object.assign(new Error('gh failed'), { code: 'STORE_READ_FAILED' }); }, /The programme flags could not be confirmed \(the programme could not be read \(STORE_READ_FAILED\)\)\. Run check again when they can be read\./);
  run(sheet => { row(sheet, 'takeover-pointer.md').flags = ['controller-superseded']; row(sheet, 'takeover-pointer.md').named = { 'controller-superseded': ['claude-code-desktop-controller-7'] }; }, HOLDER, /The programme flags differ .*\(takeover-pointer\.md\)/);
  run(sheet => { row(sheet, TAKEOVER).named = { 'controller-superseded': ['claude-code-desktop-controller-4'] }; }, HOLDER, /The programme flags differ .*\(toolkit-controller-takeover-20261122\.md\)/);
  run(sheet => { row(sheet, TAKEOVER).flags = ['controller-superseded', 'controller-superseded']; }, HOLDER, /its flags are not the ones check wrote/);
  run(sheet => { row(sheet, TAKEOVER).named = 'claude-code-desktop-controller-4'; }, HOLDER, /its flags are not the ones check wrote/);
  run(sheet => { sheet.programme = { holder: 'claude-code-desktop-controller-4', epoch: 10, lanes: null, note: null }; }, HOLDER, /The programme record is not what this repository's programme facts show now/);
  // A sheet with no programme flags needs no confirmation when the programme cannot be read now.
  const quiet = world(t);
  assert.equal(cli(quiet, ['check', '--out', sheetFile(quiet)], { programme: HOLDER }).code, 0);
  writeSheet(quiet, keepAll(quiet, readSheet(quiet)));
  assert.equal(cli(quiet, ['verify', '--worksheet', sheetFile(quiet)], { programme: () => { throw new Error('offline'); } }).code, 0);
});

test('check: a note naming a lane count other than this computer\'s controller settings is flagged (#1980 T3)', t => {
  const lanesNotes = {
    'settings.md': note('settings', 'Controller settings (2 lanes, stack owner-claude) are kept in the store.'),
    'cap.md': note('cap', 'Any task with no upstream blocker proceeds now, within the 5-lane cap.'),
    'uncapped.md': note('uncapped', 'Lanes (G0, G1, G2 together) are uncapped here: the controller setting `live_lanes` was set to `uncapped` on 10 Dec.'),
  };
  const lanesWorld = () => {
    const w = world(t, { notes: false });
    for (const [file, text] of Object.entries(lanesNotes)) fs.writeFileSync(path.join(w.memory, file), text);
    fs.writeFileSync(path.join(w.memory, 'MEMORY.md'), '- [Settings](settings.md) - store\n- [Cap](cap.md) - unblocked work proceeds now within 5 lanes\n- [Uncapped](uncapped.md) - lanes uncapped, 8 build slots\n');
    return w;
  };
  const w = lanesWorld();
  assert.equal(cli(w, ['check', '--out', sheetFile(w)], { lanes: () => 9 }).code, 0);
  let sheet = readSheet(w);
  assert.deepEqual(row(sheet, 'settings.md').named, { 'lane-count': ['2 lanes'] });
  assert.deepEqual(row(sheet, 'cap.md').named, { 'lane-count': ['5-lane cap', '5 lanes'] });
  assert.deepEqual(row(sheet, 'uncapped.md').named, { 'lane-count': ['Lanes (G0, G1, G2 together) are uncapped', 'live_lanes was set to uncapped', 'lanes uncapped'] }, 'there is no no-cap setting, so a note saying so is out of date');
  assert.equal(sheet.programme.lanes, 9);
  writeSheet(w, keepAll(w, sheet));
  const listed = cli(w, ['verify', '--worksheet', sheetFile(w)], { lanes: () => 9 });
  assert.equal(listed.code, 0, listed.err);
  assert.ok(listed.out.includes('flagged and judged to stay (names another lane count: 3)'), listed.out);
  assert.match(cli(w, ['verify', '--worksheet', sheetFile(w)], { lanes: () => 2 }).err, /The programme flags differ/);
  const two = lanesWorld();
  assert.equal(cli(two, ['check', '--out', sheetFile(two)], { lanes: () => 2 }).code, 0);
  sheet = readSheet(two);
  assert.deepEqual(row(sheet, 'settings.md').flags, []);
  assert.deepEqual(row(sheet, 'uncapped.md').named, { 'lane-count': ['Lanes (G0, G1, G2 together) are uncapped', 'live_lanes was set to uncapped', 'lanes uncapped'] });
  const none = lanesWorld();
  const result = cli(none, ['check', '--out', sheetFile(none)], { lanes: () => null });
  assert.equal(result.code, 0, result.err);
  assert.ok(readSheet(none).notes.every(entry => !entry.flags.length));
  // The one case left that gives null is a file that is there but cannot be used, so it is said as that.
  assert.match(result.out, /Note: .*lane counts were not checked: this computer's controller settings file for this repository is damaged or names another repository/);
});

test('check: a note naming a Toolkit path this release lacks is flagged; present paths and placeholders are not (#1980 T4)', t => {
  const w = world(t, { notes: false });
  fs.writeFileSync(path.join(w.memory, 'gone.md'), note('gone', 'Run `repo/scripts/toolkit-retired-example-1980.cjs` before merging; new scripts follow repo/scripts/<name>.cjs and tests repo/tests/*.test.cjs; start runs as `node --test repo/tests/x` with absolute paths.'));
  fs.writeFileSync(path.join(w.memory, 'here.md'), note('here', 'The tidy lives in repo/scripts/toolkit-memory-tidy.cjs and skills/toolkit-setup/SKILL.md says how to run it.'));
  fs.writeFileSync(path.join(w.memory, 'MEMORY.md'), '- [Gone](gone.md) - old script\n- [Here](here.md) - tidy\n');
  const checked = cli(w, ['check', '--out', sheetFile(w)]);
  assert.equal(checked.code, 0, checked.err);
  const sheet = readSheet(w);
  assert.deepEqual(row(sheet, 'gone.md').named, { 'missing-path': ['repo/scripts/toolkit-retired-example-1980.cjs'] });
  assert.deepEqual(row(sheet, 'here.md').flags, []);
  assert.match(checked.out, /1\. gone\.md \(a Toolkit path this release lacks\)/);
  writeSheet(w, keepAll(w, sheet));
  const listed = cli(w, ['verify', '--worksheet', sheetFile(w)]);
  assert.equal(listed.code, 0, listed.err);
  assert.ok(listed.out.includes('flagged and judged to stay (names a Toolkit path this release lacks: 1)'), listed.out);
});

test('takeover: the predecessor\'s takeover note is offered for a rewrite to the current holder with its MEMORY.md line, and changes only on the owner\'s yes (#1980 T6)', t => {
  const w = takeoverWorld(t);
  assert.equal(cli(w, ['check', '--out', sheetFile(w)], { programme: HOLDER }).code, 0);
  const rewrite = TAKEOVER_TEXT.replace(/claude-code-desktop-controller-4 at epoch 10/, 'claude-code-desktop-controller-8 at epoch 14').replace('`--session claude-code-desktop-controller-4 --controller`', '`--session claude-code-desktop-controller-8 --controller`');
  const newLine = `- [Takeover 10 Dec, epoch 14](${TAKEOVER}) - writer claude-code-desktop-controller-8; programme writes need --session/--controller.`;
  const fill = sheet => {
    keepAll(w, sheet);
    Object.assign(row(sheet, TAKEOVER), { verdict: 'outdated', gist: 'Names the controller before last.', why: null, evidence: { flag: 'controller-superseded' }, rewrite, index_line: newLine });
    return sheet;
  };
  const fresh = readSheet(w);
  const refusedWith = (change, expected) => {
    const sheet = fill(JSON.parse(JSON.stringify(fresh)));
    change(sheet);
    writeSheet(w, sheet);
    const result = cli(w, ['verify', '--worksheet', sheetFile(w)], { programme: HOLDER });
    assert.equal(result.code, 1, String(expected));
    assert.match(result.err, expected);
  };
  refusedWith(sheet => { Object.assign(row(sheet, 'takeover-pointer.md'), { verdict: 'outdated', why: null, evidence: { flag: 'controller-superseded' } }); }, /Row \d+ \(takeover-pointer\.md\): the evidence flag controller-superseded is not on this row/);
  refusedWith(sheet => { row(sheet, TAKEOVER).evidence = { flag: 'issue-closed' }; }, /evidence is \{ file, quote \}, \{ missing_path \} or \{ flag \}/);
  refusedWith(sheet => { row(sheet, TAKEOVER).index_line = '- [Echo](echo.md) - not this note'; }, /an index_line is the note's whole new MEMORY\.md line: one line of plain text that links this note and no other/);
  refusedWith(sheet => { row(sheet, TAKEOVER).rewrite = null; }, /index_line goes only with a rewrite/);
  writeSheet(w, fill(JSON.parse(JSON.stringify(fresh))));
  const verify = cli(w, ['verify', '--worksheet', sheetFile(w)], { programme: HOLDER });
  assert.equal(verify.code, 0, verify.err);
  const n = row(fresh, TAKEOVER).n;
  assert.ok(verify.out.includes(`| ${n} | ${TAKEOVER}: Names the controller before last. | Rewritten, with its MEMORY.md line | Names an earlier controller: claude-code-desktop-controller-4, claude-code-desktop-controller-3, epoch 10, epoch 9 (the parent is held by claude-code-desktop-controller-8 at epoch 14) |`), verify.out);
  const plan = /Plan code \(for the agent\): ([0-9a-f]{16})/.exec(verify.out)[1];
  const before = snapshot(w.memory);
  // Keeping everything changes nothing.
  assert.equal(cliBare(w, ['keep-all', '--worksheet', sheetFile(w)]).code, 0);
  assert.deepEqual(snapshot(w.memory), before);
  const preview = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', String(n)], { programme: HOLDER });
  assert.equal(preview.code, 0, preview.err);
  assert.ok(preview.out.includes(`**${n}. ${TAKEOVER}, rewritten:** Names an earlier controller: `), preview.out);
  assert.match(preview.out, /\n@@ MEMORY\.md line [0-9]+ @@\n/);
  assert.match(preview.out.split(` @@\n-${TAKEOVER_LINE}\n+${newLine}\n`)[1], /^@@ [0-9]+ lines below stay @@\n```\n/, preview.out);
  assert.deepEqual(snapshot(w.memory), before, 'a preview changes nothing');
  const applied = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', String(n), '--preview', previewCode(preview.out)], { programme: HOLDER });
  assert.equal(applied.code, 0, applied.err);
  assert.equal(fs.readFileSync(path.join(w.memory, TAKEOVER), 'utf8'), rewrite);
  const index = fs.readFileSync(path.join(w.memory, 'MEMORY.md'), 'utf8').split('\n');
  assert.equal(index[0], newLine, 'the line is replaced where it was');
  assert.deepEqual(index.slice(1), Buffer.from(before['MEMORY.md'], 'base64').toString().split('\n').slice(1), 'every other line is untouched');
  for (const file of ['takeover-pointer.md', 'echo.md']) assert.equal(snapshot(w.memory)[file], before[file]);
  assert.deepEqual(snapshot(path.join(backupOf(w, previewCode(preview.out)), 'files')), before, 'the backup is the folder as it was');
  assert.match(applied.out, /- \*\*Rewritten:\*\* toolkit-controller-takeover-20261122\.md\n- \*\*MEMORY\.md lines rewritten:\*\* 1/);
});

test('verify: a worksheet from the earlier schema is refused with run check again (#1980 T7)', t => {
  const w = world(t);
  const sheet = filled(w);
  writeSheet(w, { ...sheet, schema: 'toolkit-memory-tidy/1' });
  const result = cli(w, ['verify', '--worksheet', sheetFile(w)]);
  assert.equal(result.code, 1);
  assert.match(result.err, /This worksheet is from another release's memory tidy \(toolkit-memory-tidy\/1\)\. Run check again\. To keep the verdicts already given, add --carry /);
});

// ---- PR 2029 review rows: the read quote's word edges and index line, joined ties, own folders ----

test('read quote: word edges follow Unicode letters and digits, and each refusal names its reason (G2d L7)', () => {
  const facts = require('../scripts/toolkit-memory-tidy-facts.cjs');
  const front = { name: 'edges', description: 'edges description words' };
  const body = text => `---\nname: edges\ndescription: edges description words\n---\n\n${text}\n`;
  const read = (quote, text) => facts.readProblem(quote, body(text), front, facts.bodyNew(body(text), front));
  // A quote may start right after a dash, slash or hyphen inside a word: it starts on a whole word.
  assert.equal(read('then the old writer proves it stopped', 'The dry run stopped\u2014then the old writer proves it stopped.'), null, 'after an em dash');
  assert.equal(read('run the tests one file at a time', 'Always re-run the tests one file at a time here.'), null, 'after a hyphen');
  assert.equal(read('tests one file at a time here', 'Run repo/tests one file at a time here.'), null, 'after a slash');
  // A cut before an accented last letter is inside a word.
  assert.equal(read('We all met at the caf', 'We all met at the caf\u00e9 near the station today.'), 'mid-word');
  assert.equal(read('We all met at the caf\u00e9', 'We all met at the caf\u00e9 near the station today.'), null);
  // A quote of non-Latin words only is a quote of whole words.
  assert.equal(read('\u6d4b\u8bd5 \u6570\u636e \u8bb0\u5f55 \u4fdd\u5b58 \u6587\u4ef6 \u76ee\u5f55', 'Notes in English: \u6d4b\u8bd5 \u6570\u636e \u8bb0\u5f55 \u4fdd\u5b58 \u6587\u4ef6 \u76ee\u5f55 and more English.'), null);
  // Each refusal names its own reason.
  assert.equal(read('the old writer proves it never stopped', 'The dry run stopped, then the old writer proves it stopped.'), 'not-in-body');
  assert.equal(read('he dry run stopped then the old', 'The dry run stopped then the old writer proves it.'), 'mid-word');
  assert.equal(read('Edges description words and then some more', 'Edges description words and then some more words follow in the body here.'), null, 'more than the description');
  const echoing = { name: 'echoing', description: 'Run the tests one file at a time in this repository' };
  const echoBody = '---\nname: echoing\n---\n\nRun the tests one file at a time in this repository. Also merge pull requests one at a time.\n';
  assert.equal(facts.readProblem('Run the tests one file at a time', echoBody, echoing, facts.bodyNew(echoBody, echoing)), 'known', 'inside the description');
});

test('read quote: text the note\'s MEMORY.md line holds is no proof the note was opened (G2 L2)', t => {
  const w = world(t, { notes: false });
  const hook = 'Merge pull requests one at a time after the checks pass';
  fs.writeFileSync(path.join(w.memory, 'hook.md'), note('hook', `${hook}. Also keep the branch fresh before each merge here.`));
  fs.writeFileSync(path.join(w.memory, 'line-only.md'), note('line-only', 'Squash merges are never used in this repository at all.'));
  fs.writeFileSync(path.join(w.memory, 'MEMORY.md'), `- [Hook](hook.md) - ${hook}\n- [Line only](line-only.md) - Squash merges are never used in this repository at all\n`);
  assert.equal(cli(w, ['check', '--out', sheetFile(w)]).code, 0);
  const sheet = readSheet(w);
  assert.equal(row(sheet, 'hook.md').body_new, true);
  assert.equal(row(sheet, 'line-only.md').body_new, false, 'a body that only repeats its index line has nothing quotable');
  for (const entry of sheet.notes) Object.assign(entry, { verdict: 'keep', gist: 'A note.', why: 'Kept.' });
  row(sheet, 'hook.md').read = hook;
  writeSheet(w, sheet);
  const refused = cli(w, ['verify', '--worksheet', sheetFile(w)]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /Row \d+ \(hook\.md\): the read quote only repeats the note's description, name or MEMORY\.md line, which load without the note, so the note was not opened/);
  row(sheet, 'hook.md').read = 'Also keep the branch fresh before each merge here.';
  writeSheet(w, sheet);
  const passed = cli(w, ['verify', '--worksheet', sheetFile(w)]);
  assert.equal(passed.code, 0, passed.err);
  // It stays, so the list only counts it; the store summary says its body was not quoted.
  assert.match(fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8'), /line-only\.md`: kept as memory, with why; its body adds nothing quotable to its description\./);
});

test('missing path: a repository\'s own folder of a Toolkit name is never flagged or taken as missing; in Toolkit itself it is (G2 L4)', t => {
  const w = world(t, { notes: false });
  fs.mkdirSync(path.join(w.main, 'skills', 'local-skill'), { recursive: true });
  fs.writeFileSync(path.join(w.main, 'skills', 'local-skill', 'SKILL.md'), '# Local skill\n');
  fs.writeFileSync(path.join(w.memory, 'own.md'), note('own', 'Our own skills/n8n-foo/SKILL.md holds the workflow steps for this repository.'));
  fs.writeFileSync(path.join(w.memory, 'gone.md'), note('gone', 'Run repo/scripts/toolkit-retired-example-1980.cjs before merging anything here.'));
  fs.writeFileSync(path.join(w.memory, 'MEMORY.md'), '- [Own](own.md) - own skill\n- [Gone](gone.md) - old script\n');
  assert.equal(cli(w, ['check', '--out', sheetFile(w)]).code, 0);
  let sheet = readSheet(w);
  assert.deepEqual(row(sheet, 'own.md').flags, [], 'the repository has its own skills/ folder');
  assert.deepEqual(row(sheet, 'gone.md').named, { 'missing-path': ['repo/scripts/toolkit-retired-example-1980.cjs'] }, 'no repo/ folder here, so a Toolkit path');
  withReads(w, sheet);
  Object.assign(row(sheet, 'own.md'), { verdict: 'outdated', gist: 'An old skill path.', evidence: { missing_path: 'skills/n8n-foo/SKILL.md' } });
  Object.assign(row(sheet, 'gone.md'), { verdict: 'keep', gist: 'A note.', why: 'Kept.' });
  writeSheet(w, sheet);
  const refused = cli(w, ['verify', '--worksheet', sheetFile(w)]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /Row \d+ \(own\.md\): this repository has its own skills\/ folder, so skills\/n8n-foo\/SKILL\.md may be its own path, not Toolkit's\./);
  // The same folder in Toolkit's own repository is Toolkit's. The Toolkit copy here is a small one
  // with its own origin, so this half runs in every checkout, one with no origin too (PR 2039 G2 L5).
  const toolkit = path.join(w.base, 'toolkit-copy');
  const versionFile = 'repo/contracts/toolkit-local-bridge/version.json';
  fs.mkdirSync(path.dirname(path.join(toolkit, versionFile)), { recursive: true });
  fs.copyFileSync(path.join(ROOT, versionFile), path.join(toolkit, versionFile));
  runGit(toolkit, 'init', '-q');
  runGit(toolkit, 'add', '.');
  runGit(toolkit, 'commit', '-q', '-m', 'release');
  const toolkitUrl = 'https://github.com/example/ai-agent-toolkit.git';
  runGit(toolkit, 'remote', 'add', 'origin', toolkitUrl);
  runGit(w.main, 'remote', 'set-url', 'origin', toolkitUrl);
  fs.rmSync(sheetFile(w));
  assert.equal(cli(w, ['check', '--out', sheetFile(w)], { root: toolkit }).code, 0);
  sheet = readSheet(w);
  assert.deepEqual(row(sheet, 'own.md').named, { 'missing-path': ['skills/n8n-foo/SKILL.md'] });
  // Another repository with that same Toolkit copy still owns its folder.
  runGit(w.main, 'remote', 'set-url', 'origin', 'https://github.com/example/other-repository.git');
  fs.rmSync(sheetFile(w));
  assert.equal(cli(w, ['check', '--out', sheetFile(w)], { root: toolkit }).code, 0);
  assert.deepEqual(row(readSheet(w), 'own.md').flags, []);
});
