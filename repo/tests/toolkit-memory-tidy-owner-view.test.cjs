'use strict';

// Memory tidy, what the owner sees and what survives an update: the list is a table of only what would
// change and the preview is diffs, MEMORY.md lines that point at no note and notes that repeat another
// are found and offered, a fresh check carries earlier verdicts over, and the controller pages, AGENTS.md
// and scripts count as proof. Made-up notes in a temp HOME only; the same fixtures as
// toolkit-memory-tidy.test.cjs. The last table lists each place this code lets through, hides or treats
// as the same, with inputs that must still be stopped, asked or shown.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const tidyModule = require('../scripts/toolkit-memory-tidy.cjs');
const facts = require('../scripts/toolkit-memory-tidy-facts.cjs');
const view = require('../scripts/toolkit-memory-tidy-text.cjs');
const tombstones = require('../scripts/toolkit-memory-tidy-tombstones.cjs');
const words = require('../scripts/toolkit-memory-tidy-words.cjs');
const {
  ROOT, VERSION, RULE_FILE, RULE_QUOTE, RULE_SAYS, GONE_PATH, runGit, note, world, cli, sheetFile, readSheet, writeSheet, row, withReads, filled, previewCode, snapshot, backupOf,
} = require('./support/memory-tidy-fixture.cjs');

const planCode = out => /Plan code \(for the agent\): ([0-9a-f]{16})/.exec(out)[1];
const orphan = '- [Takeover 17 Dec, epoch 16](https://github.com/toolkit-test-fixture/memory/issues/1#issuecomment-2) - writer fixture-controller-10 holds the parent';
// A world with only the given notes and MEMORY.md lines (one line per note when none are given).
function small(t, notes, lines = Object.keys(notes).map(file => `- [${file}](${file}) - x`)) {
  const w = world(t, { notes: false });
  for (const [file, text] of Object.entries(notes)) fs.writeFileSync(path.join(w.memory, file), text);
  fs.writeFileSync(path.join(w.memory, 'MEMORY.md'), `${lines.join('\n')}\n`);
  return w;
}
const ok = result => { assert.equal(result.code, 0, result.err); return result; };
const checked = (w, args = [], options = {}) => { fs.rmSync(sheetFile(w), { force: true }); return ok(cli(w, ['check', '--out', sheetFile(w), ...args], options)); };
const keep = (w, sheet) => {
  for (const entry of sheet.notes) if (!entry.verdict) Object.assign(entry, { verdict: 'keep', gist: 'A kept note.', why: 'Kept.' });
  for (const entry of sheet.index) if (!entry.verdict) entry.verdict = 'keep';
  return withReads(w, sheet);
};
const verify = (w, options) => cli(w, ['verify', '--worksheet', sheetFile(w)], options);
const preview = (w, plan, picks, options) => cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', picks.join(',')], options);
const apply = (w, code, picks) => cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', picks.join(','), '--preview', code]);

// ---- the list and the preview ----

test('the owner\'s list is one table of only what is proposed, and the rest is one count line', t => {
  const w = world(t);
  filled(w, sheet => { row(sheet, 'b-outdated.md').rewrite = note('b-outdated', 'Run the current merge check before every merge.'); row(sheet, 'a-default.md').gist = 'No footers | ever <!-- in PRs.'; });
  const { out } = ok(verify(w));
  const table = out.split('\n').filter(line => line.startsWith('|'));
  assert.equal(table[0], '| No. | Note | What changes | Why |');
  assert.deepEqual(table.slice(2).map(line => line.split(' | ')[0]), ['| 1', '| 2', '| 3', '| 7', '| 8'], 'only the notes and lines proposed to go or be rewritten');
  assert.ok(table[2].startsWith('| 1 | a-default.md: No footers \\| ever \\<!-- in PRs. | Removed, with its MEMORY.md line; 7 lines go | '), 'a pipe or a comment mark in the words neither ends the cell nor hides it');
  assert.ok(table[3].startsWith(`| 2 | b-outdated.md: Runs a script Toolkit retired. | Rewritten | Toolkit no longer has \`${GONE_PATH}\`, which this note relies on`));
  assert.ok(table[5].startsWith('| 7 | MEMORY.md line 7: - [A again](a-default.md) - duplicate | The line goes | A second line for `a-default.md` |'));
  for (const file of ['d-pref.md', 'e-gap.md', 'f-keep.md', 'Short replies', 'lose backslashes']) assert.ok(!out.includes(file), `${file} stays, so it is only counted`);
  assert.equal(out.split('\n').filter(line => line.startsWith('**Everything else stays:**')).length, 1);
  assert.match(out, /\*\*Everything else stays:\*\* 3 notes \(your own preferences: 1, Toolkit gaps: 1, kept as memory: 1\)\.\n/);
  assert.match(out, /- \*\*Remove one of your own preference notes:\*\* name it; none goes unless you do\./);
});

test('the preview shows a removed note whole, a rewrite as its changed lines with the lines above them, and MEMORY.md as one diff', t => {
  const long = ['# Steps', ...Array.from({ length: 12 }, (_, at) => `- Line ${at} stays as it is.`)];
  const old = note('b-long', [...long, '- The old step.', '```', '', '- The end.'].join('\n'));
  const next = old.replace('The old step.', 'The new step.').replace('```\n', '').replace('- Line 0 stays as it is.\n', '').replace('The end.', 'The end.\n- Line 0 stays as it is.');
  const own = 'Never add attribution footers to any commit at all.';
  const w = small(t, { 'a.md': note('a', `${own}\n\n${RULE_QUOTE}`), 'b-long.md': old, 'c.md': note('c', 'Kept body words here.') });
  checked(w);
  const sheet = readSheet(w);
  Object.assign(row(sheet, 'a.md'), { verdict: 'default', gist: 'Footers.', evidence: { file: RULE_FILE, quote: RULE_QUOTE } });
  const newLine = '- [b-long.md](b-long.md) - the new step';
  Object.assign(row(sheet, 'b-long.md'), { verdict: 'outdated', gist: 'Old step.', evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: next, index_line: newLine });
  writeSheet(w, keep(w, sheet));
  const before = snapshot(w.memory);
  const shown = ok(preview(w, planCode(ok(verify(w)).out), [1, 2])).out;
  assert.ok(!shown.includes('Line 5 stays'), 'a line that stays and is above no change is not shown');
  const blocks = [...shown.matchAll(/```diff\n([\s\S]*?)\n```\n/g)].map(match => match[1]);
  assert.deepEqual(blocks, [
    ['@@ a.md, the whole note @@', ...note('a', `${own}\n\n${RULE_QUOTE}`).trimEnd().split('\n').map(line => `-${line}`)].join('\n'),
    ['@@ b-long.md, described as "b-long description words" @@', '@@ b-long.md line 8 @@', ' # Steps', '-- Line 0 stays as it is.', '@@ b-long.md line 21, after 11 lines that stay @@', '-- The old step.', '-```', '+- The new step.', '@@ b-long.md new line 23, after 1 line that stays @@', '+- Line 0 stays as it is.'].join('\n'),
    ['@@ MEMORY.md line 1 @@', '-- [a.md](a.md) - x', '-- [b-long.md](b-long.md) - x', `+${newLine}`, '@@ 1 line below stays @@'].join('\n'),
  ], 'one diff per picked note, then one for MEMORY.md');
  assert.ok(shown.includes(`**1. a.md, removed:** ${RULE_SAYS} (\`${RULE_FILE}\`); 8 lines go; MEMORY.md line 1 goes too, shown below\n`));
  // The lines shown are the lines written.
  ok(apply(w, previewCode(shown), [1, 2]));
  const after = snapshot(w.memory);
  assert.equal(Buffer.from(after['b-long.md'], 'base64').toString(), next);
  assert.equal(Buffer.from(after['MEMORY.md'], 'base64').toString(), `${newLine}\n- [c.md](c.md) - x\n`);
  assert.equal(after['c.md'], before['c.md']);
});

// ---- duplicate, orphan and repeated lines and notes ----

test('MEMORY.md lines that point at no note file, a second line for a note and a line to a gone note are each found and offered', t => {
  const w = small(t, { 'takeover.md': note('takeover', 'Takeover 17 Dec at epoch 16: writer fixture-controller-10 holds the parent.'), 'b.md': note('b', 'Another fact.') },
    ['# Index', '', orphan, '- [Takeover](takeover.md) - holder', '- [B](b.md) - b', '- [B again](./b.md#x) - the same note', '- [Gone](gone.md) - old', '- Always squash small commits.', '---']);
  assert.match(cli(w, ['find']).out, /index: 3 lines that point at no note, 1 duplicate line, 1 line to a missing note\./);
  const out = checked(w).out;
  const sheet = readSheet(w);
  assert.deepEqual(sheet.index.map(entry => [entry.n, entry.kind, entry.line, entry.target, entry.fixable, entry.repeats]), [
    [3, 'no-note', 1, null, true, []], [4, 'no-note', 3, null, true, ['takeover.md']], [5, 'duplicate', 6, 'b.md', true, []], [6, 'missing', 7, 'gone.md', true, []], [7, 'no-note', 8, null, true, []],
  ]);
  assert.match(out, /MEMORY\.md lines that point at no note file: 3\. line 1, 4\. line 3 \(most of its words are in takeover\.md\), 7\. line 8\./);
  keep(w, sheet);
  for (const n of [4, 5, 6]) sheet.index.find(entry => entry.n === n).verdict = 'fix';
  writeSheet(w, sheet);
  assert.match(verify(w).err, /Row 4: why is the one-line reason to remove a line that points at no note/, 'a line goes only with its reason');
  sheet.index.find(entry => entry.n === 4).why = 'Repeats the old facts of takeover.md.';
  writeSheet(w, sheet);
  const list = ok(verify(w)).out;
  assert.ok(list.includes(`| 4 | MEMORY.md line 3: ${orphan} (below "# Index") | The line goes | Repeats the old facts of takeover.md. |`), list);
  assert.match(list, /stays:\*\* 2 notes \(kept as memory: 2\); in MEMORY\.md, 2 lines that point at no note\./);
  const shown = ok(preview(w, planCode(list), [4, 5, 6])).out;
  assert.ok(shown.includes(`**4. MEMORY.md line 3, removed:** Repeats the old facts of takeover.md.; shown below\n`), shown);
  assert.ok(shown.includes(`**MEMORY.md, 3 lines change:**\n\n\`\`\`diff\n@@ MEMORY.md line 1 @@\n # Index\n-${orphan}\n@@ MEMORY.md line 6, after 2 lines that stay @@\n-- [B again](./b.md#x) - the same note\n-- [Gone](gone.md) - old\n@@ 2 lines below stay @@\n\`\`\`\n`), shown);
  const notes = snapshot(w.memory);
  ok(apply(w, previewCode(shown), [4, 5, 6]));
  assert.equal(fs.readFileSync(path.join(w.memory, 'MEMORY.md'), 'utf8'), '# Index\n\n- [Takeover](takeover.md) - holder\n- [B](b.md) - b\n- Always squash small commits.\n---\n');
  assert.equal(snapshot(w.memory)['takeover.md'], notes['takeover.md']);
});

test('a note that repeats another is flagged and goes only while the note it repeats stays; a later recheck names it when that note loses the words', t => {
  const fact = 'Windows CI checks files out with CRLF line ends, so build every fixture from an LF read.';
  const w = small(t, { 'crlf.md': note('crlf', fact), 'crlf-again.md': note('crlf-again', `${fact} Seen twice.`), 'other.md': note('other', 'Something else entirely.') });
  assert.match(checked(w).out, /Notes that say much the same as another: 1\. crlf-again\.md \(crlf\.md\), 2\. crlf\.md \(crlf-again\.md\)\./);
  const base = keep(w, readSheet(w));
  assert.deepEqual(base.notes.map(entry => entry.flags), [['repeats'], ['repeats'], []]);
  const evidence = { note: 'crlf.md', quote: fact };
  const again = sheet => row(sheet, 'crlf-again.md');
  const attempt = change => { const sheet = structuredClone(base); Object.assign(again(sheet), { verdict: 'repeat', gist: 'CRLF.', why: null, evidence }); change(sheet); writeSheet(w, sheet); return verify(w); };
  for (const [label, change, expected] of [
    ['itself', sheet => { again(sheet).evidence = { note: 'crlf-again.md', quote: fact }; }, /must be another note in the same memory folder/],
    ['no such note', sheet => { again(sheet).evidence = { note: 'nowhere.md', quote: fact }; }, /must be another note in the same memory folder/],
    ['words it lacks', sheet => { again(sheet).evidence = { note: 'other.md', quote: fact }; }, /other\.md does not hold that quote word for word/],
    ['a few words', sheet => { again(sheet).evidence = { note: 'crlf.md', quote: 'CRLF line ends' }; }, /under 8 words and is not a whole line of crlf\.md/],
    ['each repeats the other', sheet => { Object.assign(row(sheet, 'crlf.md'), { verdict: 'repeat', why: null, evidence: { note: 'crlf-again.md', quote: fact } }); }, /crlf\.md is itself proposed to go, so it cannot cover this note/],
    ['a part of a sentence', sheet => { again(sheet).evidence = { note: 'crlf.md', quote: 'files out with CRLF line ends, so build every fixture from an LF read.' }; }, /the quote is not whole sentences of one paragraph or list item of crlf\.md/],
    ['the cover is rewritten without it', sheet => { Object.assign(row(sheet, 'crlf.md'), { verdict: 'outdated', why: null, evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: note('crlf', 'Something new.') }); }, /does not hold that quote word for word in its body, now and in its proposed new text/],
  ]) assert.match(attempt(change).err, expected, label);
  // The cover is an owner preference: it stays unless picked, and both picked is refused.
  const pref = ok(attempt(sheet => { Object.assign(row(sheet, 'crlf.md'), { verdict: 'owner-preference', why: null }); })).out;
  assert.match(preview(w, planCode(pref), [1, 2]).err, /crlf-again\.md goes only because crlf\.md says the same, and these picks remove both\. Pick one of the two\./);
  const list = ok(attempt(() => {})).out;
  assert.ok(list.includes(`| 1 | crlf-again.md: CRLF. | Removed, with its MEMORY.md line; 3 of its 7 lines are not in \`crlf.md\` | \`crlf.md\` already says: "${fact}" |`), list);
  assert.ok(!fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8').includes('Windows CI'), 'the store summary holds no note text');
  const applied = ok(apply(w, previewCode(ok(preview(w, planCode(list), [1])).out), [1]));
  assert.match(applied.out, /- \*\*Hold:\*\* 1 removed note/);
  fs.writeFileSync(path.join(w.memory, 'crlf.md'), note('crlf', 'Rewritten since.'));
  assert.match(ok(cli(w, ['recheck'])).out, /Needs a look: crlf-again\.md\*\* .*it went because crlf\.md said the same, and now no note there and no Toolkit file still says ".*restore-note --backup/);
  assert.match(tombstones.afterUpdateLine({ root: ROOT, environment: w.env }), /1 note it removed needs a look .*no note or Toolkit file still says what it was removed for/);
});

// ---- an update in the middle of a tidy ----

test('a fresh check carries earlier verdicts by note file and marks only the rows whose evidence changed', t => {
  const w = small(t, { 'a.md': note('a', 'Never add attribution footers to commits.'), 'b.md': note('b', `Run ${GONE_PATH} before a merge.`), 'c.md': note('c', 'A fact about this one computer only.'), 'd.md': note('d', 'Short replies are what the owner likes.'), 'e.md': note('e', 'This one is deleted by hand later.') },
    ['- [a](a.md)', '- [b](b.md)', '- [c](c.md)', '- [d](d.md)', '- [e](e.md)', orphan, orphan]);
  // The release the tidy started on, as an earlier version: one of its rules is gone from this one.
  checked(w);
  const sheet = keep(w, readSheet(w));
  Object.assign(row(sheet, 'a.md'), { verdict: 'default', why: null, gist: 'Footers.', evidence: { file: RULE_FILE, quote: RULE_QUOTE } });
  Object.assign(row(sheet, 'b.md'), { verdict: 'default', why: null, gist: 'Old script.', evidence: { file: RULE_FILE, quote: 'This rule was in the earlier release and this release has dropped it.' } });
  Object.assign(row(sheet, 'd.md'), { verdict: 'owner-preference', why: null, gist: 'Replies.' });
  Object.assign(sheet.index[0], { verdict: 'fix', why: 'An old takeover pointer.' });
  sheet.release = { version: '3.0.0', commit: runGit(ROOT, 'rev-parse', 'HEAD') };
  writeSheet(w, sheet);
  const stale = verify(w).err;
  const earlier = path.join(w.scratchDir, 'earlier.json');
  assert.ok(stale.includes(`Run check again. To keep the verdicts already given, add --carry "${sheetFile(w)}"`), stale);
  fs.renameSync(sheetFile(w), earlier);
  fs.appendFileSync(path.join(w.memory, 'c.md'), 'And now it says more.\n');
  fs.rmSync(path.join(w.memory, 'e.md'));
  fs.writeFileSync(path.join(w.memory, 'f.md'), note('f', 'A new note since the first check.'));
  const said = checked(w, ['--carry', earlier]).out;
  const next = readSheet(w);
  assert.equal(next.release.version, VERSION);
  assert.deepEqual(next.notes.map(entry => [entry.file, entry.verdict, entry.recheck]), [
    ['a.md', 'default', null],
    ['b.md', 'default', `${RULE_FILE} does not hold that quote word for word`],
    ['c.md', 'keep', 'the note changed'],
    ['d.md', 'owner-preference', null],
    ['f.md', null, null],
  ]);
  assert.deepEqual(row(next, 'a.md').evidence, { file: RULE_FILE, quote: RULE_QUOTE });
  const loose = next.index.filter(entry => entry.kind === 'no-note');
  assert.deepEqual(loose.map(entry => [entry.verdict, entry.why, entry.recheck]), [['fix', 'An old takeover pointer.', null], ['keep', null, null]], 'two lines with the same words each keep their own verdict');
  assert.match(said, /Carried over from .*earlier\.json: 4 verdicts as given\. Judge these 2 again, then set recheck to null: 2\. b\.md \(.*\); 3\. c\.md \(the note changed\)\. No row now for 1 earlier verdict \(gone, changed or in a folder left out\): e\.md\. \d+ rows have no verdict yet\./);
  // A marked row holds verify until it is judged again, also when its words would pass; a second carry keeps the mark.
  Object.assign(row(next, 'b.md'), { verdict: 'outdated', evidence: { missing_path: GONE_PATH }, recheck: null });
  writeSheet(w, keep(w, next));
  assert.match(verify(w).err, /^The worksheet is not ready.*\n- Row 3 \(c\.md\): its verdict was carried over and needs another look \(the note changed\)\. Judge the note again, then set its recheck to null\.\n$/);
  fs.renameSync(sheetFile(w), earlier);
  checked(w, ['--carry', earlier]);
  const third = readSheet(w);
  assert.deepEqual(third.notes.map(entry => entry.recheck), [null, null, 'the note changed', null, null]);
  row(third, 'c.md').recheck = null;
  writeSheet(w, third);
  ok(verify(w));
  // Another repository's worksheet, or something else, carries nothing and writes nothing.
  for (const [change, expected] of [[{ repository: { main: w.base, origin: null } }, /is for another repository, so no verdict was carried over/], [{ schema: 'something/1' }, /not one memory tidy wrote, so no verdict was carried over/]]) {
    fs.writeFileSync(earlier, JSON.stringify({ ...third, ...change }));
    fs.rmSync(sheetFile(w), { force: true });
    assert.match(cli(w, ['check', '--out', sheetFile(w), '--carry', earlier]).err, expected);
    assert.equal(fs.existsSync(sheetFile(w)), false);
  }
});

test('a carried verdict that leans on another note or on MEMORY.md is marked when that changes, and no other row is', t => {
  const fact = 'Windows CI checks files out with CRLF line ends, so build every fixture from an LF read.';
  const w = small(t, { 'again.md': note('again', `${fact} Seen twice.`), 'crlf.md': note('crlf', fact), 'moved.md': note('moved', 'The old step is here.'), 'quiet.md': note('quiet', 'Something else entirely.'), 'takeover.md': note('takeover', 'Takeover 17 Dec at epoch 16: writer fixture-controller-10 holds the parent.') },
    ['- [again](again.md)', '- [crlf](crlf.md)', '- [moved](moved.md)', '- [quiet](quiet.md)', '- [takeover](takeover.md)', orphan, '- Always squash small commits.']);
  checked(w);
  const sheet = readSheet(w);
  Object.assign(row(sheet, 'again.md'), { verdict: 'repeat', gist: 'CRLF.', evidence: { note: 'crlf.md', quote: fact } });
  Object.assign(row(sheet, 'moved.md'), { verdict: 'outdated', gist: 'Old step.', evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: note('moved', 'The new step is here.'), index_line: '- [moved](moved.md) - new' });
  Object.assign(sheet.index[0], { verdict: 'fix', why: 'Repeats takeover.md.' });
  writeSheet(w, keep(w, sheet));
  ok(verify(w));
  const earlier = path.join(w.scratchDir, 'earlier.json');
  fs.renameSync(sheetFile(w), earlier);
  fs.writeFileSync(path.join(w.memory, 'crlf.md'), note('crlf', 'Rewritten since the first check.'));
  fs.appendFileSync(path.join(w.memory, 'takeover.md'), 'And now it says more.\n');
  fs.appendFileSync(path.join(w.memory, 'MEMORY.md'), '\n');
  checked(w, ['--carry', earlier]);
  const next = readSheet(w);
  assert.deepEqual(Object.fromEntries([...next.notes, ...next.index].map(entry => [entry.file || `line ${entry.line}`, entry.recheck])), {
    'again.md': 'what check flags on it changed', 'crlf.md': 'the note changed', 'moved.md': 'MEMORY.md changed', 'quiet.md': null, 'takeover.md': 'the note changed', 'line 6': 'takeover.md changed', 'line 7': null,
  });
});

// ---- proof sources ----

// The first line of a repository file with 12 words or more and no quote mark, without its marker; of a
// script, its first whole sentence of 12 words or more.
const sentence = (file, marker) => {
  if (file === SCRIPT_FILE) return words.scriptUnits(fs.readFileSync(path.join(ROOT, file), 'utf8'), file).flatMap(unit => unit.sentences).find(text => text.split(' ').length >= 12 && !/"/.test(text));
  const line = fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/).find(text => marker.test(text) && text.split(/\s+/).length >= 12 && !/"/.test(text));
  return line.replace(marker, '').trim();
};
const SCRIPT_FILE = 'repo/scripts/toolkit-risk-tier.cjs';

test('the controller pages, scripts and, for the Toolkit repository, AGENTS.md are proof with the same exact quote', t => {
  const sources = { 'repo/CONTROLLER.md': /^(?:- )?/, 'repo/controller/gates.md': /^(?:- )?/, [SCRIPT_FILE]: /^\/\/ /, 'AGENTS.md': /^- / };
  const files = Object.keys(sources);
  const w = small(t, Object.fromEntries([...files.map((_, at) => [`n${at}.md`, note(`n${at}`, `Made-up note ${'pqrs'[at]}.`)]), ['z.md', note('z', 'Stays put.')]]));
  runGit(w.main, 'remote', 'set-url', 'origin', runGit(ROOT, 'config', '--get', 'remote.origin.url'));
  checked(w);
  const sheet = readSheet(w);
  files.forEach((file, at) => Object.assign(row(sheet, `n${at}.md`), { verdict: 'default', gist: 'Covered.', evidence: { file, quote: sentence(file, sources[file]) } }));
  writeSheet(w, keep(w, sheet));
  const list = ok(verify(w)).out;
  for (const file of files) assert.ok(list.includes(`(\`${file}\`)`), file);
  const code = previewCode(ok(preview(w, planCode(list), [1, 2, 3, 4])).out);
  assert.match(ok(apply(w, code, [1, 2, 3, 4])).out, /- \*\*Hold:\*\* 4 removed notes/, 'the recheck reads them too');
  // A later release without those lines: each is named. One that kept them holds.
  const later = path.join(w.base, 'later');
  for (const file of ['repo/contracts/toolkit-local-bridge/version.json', ...files]) {
    fs.mkdirSync(path.dirname(path.join(later, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(later, file));
  }
  assert.match(ok(cli(w, ['recheck'], { root: later })).out, /- \*\*Hold:\*\* 4 removed notes/);
  for (const file of files) fs.writeFileSync(path.join(later, file), 'Nothing here now.\n');
  assert.equal(ok(cli(w, ['recheck'], { root: later })).out.match(/Needs a look: n\d\.md/g).length, 4);
  // Another repository's chats do not load Toolkit's AGENTS.md.
  const other = small(t, { 'n.md': note('n', 'Made-up note.'), 'z.md': note('z', 'Stays put.') });
  checked(other);
  const theirs = readSheet(other);
  Object.assign(row(theirs, 'n.md'), { verdict: 'default', gist: 'Covered.', evidence: { file: 'AGENTS.md', quote: sentence('AGENTS.md', /^- /) } });
  writeSheet(other, keep(other, theirs));
  assert.match(verify(other).err, /AGENTS\.md here is the Toolkit repository's own file, which chats in this repository do not load/);
});

test('a removed note\'s other mentions in MEMORY.md are named, and a character that does not show is written out', t => {
  const w = small(t, { 'a.md': note('a', 'Never add footers to anything.'), 'b.md': note('b', `Old${String.fromCodePoint(0x200b)} words here.`) }, ['- [a](./a.md) - x', '- [b](b.md) - see [[a]]']);
  checked(w);
  const sheet = readSheet(w);
  Object.assign(row(sheet, 'a.md'), { verdict: 'default', gist: 'Footers.', evidence: { file: RULE_FILE, quote: RULE_QUOTE } });
  Object.assign(row(sheet, 'b.md'), { verdict: 'outdated', gist: 'Old.', evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: note('b', 'Old words here.') });
  writeSheet(w, withReads(w, sheet));
  const shown = ok(preview(w, planCode(ok(verify(w)).out), [1, 2])).out;
  assert.ok(shown.includes('-Old\\u{200b} words here.\n+Old words here.\n'), shown);
  assert.ok(shown.includes('@@ MEMORY.md line 1 @@\n-- [a](./a.md) - x\n@@ 1 line below stays @@\n'), 'a line that links the note in another form goes with it');
  assert.ok(shown.includes('**Left pointing at a removed note** (not edited): MEMORY.md line 2 (a.md)'), shown);
  ok(apply(w, previewCode(shown), [1, 2]));
  ok(cli(w, ['restore-note', '--backup', backupOf(w, previewCode(shown)), '--note', 'a.md']));
  assert.equal(fs.readFileSync(path.join(w.memory, 'MEMORY.md'), 'utf8'), '- [b](b.md) - see [[a]]\n- [a](./a.md) - x\n');
});

// ---- the break list ----

// Each row: the input, what this code must say, and what main said before this change ('none': main had no
// such code; it printed every note, and both full texts of a rewrite).
const NOTES = [{ file: 'a.md', link_name: 'a' }, { file: 'b c.md', link_name: 'spaced' }];
const kinds = text => tidyModule.indexProblems({ text, bytes: Buffer.from(text) }, NOTES).filter(entry => entry.line).map(entry => `${entry.kind} ${entry.line}`);
const diff = (before, after) => {
  const hunks = view.lineDiff(before, after);
  return [...hunks.flatMap(hunk => [...hunk.minus.map(line => `-${line}`), ...hunk.plus.map(line => `+${line}`)]), ...view.lineEndChanges(before, after, hunks)];
};
const keptRow = extra => ({ n: 1, folder: 'f', file: 'k.md', verdict: 'keep', gist: 'g', why: 'w', flags: [], named: {}, evidence: null, body_new: true, indexed: true, ...extra });
const listOf = (notes, index = []) => view.ownerList({ about: new Map(notes.map(entry => [entry.n, ABOUT])), sheet: { release: { version: VERSION }, folders: [{}], notes, index, programme: {} }, repository: 'r', where: () => '', lines: new Map(), plan: 'p' });
const previewOf = change => view.previewText({ sheet: { programme: {} }, changes: [{ folder: { path: 'm' }, index_text: '', removes: [], rewrites: [], held: [], fixes: [], drops: [], swaps: [], links: [], leaning: [], unread: [], ...change }], picks: [1], preview: 'p', backupDir: () => 'b' });
const ABOUT = { lines: 1, apart: null, below: [] };
const quotes = (file, body, quote) => tombstones.evidenceFile(file) && tombstones.quoteProblem(body, quote, file) === null;
// Records of removals as apply writes them, one backup each, and what recheck says of the first.
// `removed` is [{ file, body, evidence, verdict, spoil }]; `release` and `memory` map a file to its text.
const statusOf = (t, removed, { release = {}, memory = {} } = {}) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-agent-toolkit-memory-tidy-cover-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const folder = path.join(base, 'memory');
  fs.mkdirSync(folder);
  removed.forEach(({ file, body = 'a note', verdict = 'default', evidence, spoil = false }, at) => {
    const code = String(at).repeat(16);
    const dir = path.join(base, 'backups', tombstones.folderId(folder), code);
    const digest = crypto.createHash('sha256').update(body).digest('hex');
    put(path.join(dir, 'files', file), body);
    put(path.join(dir, 'manifest.json'), JSON.stringify({ schema: tombstones.MANIFEST_SCHEMA, folder, files: { [file]: digest } }));
    tombstones.recordRemovals(dir, { folder, preview: code, release: { version: VERSION, commit: null }, madeAt: `2026-12-0${at + 1}T00:00:00.000Z`, removes: [{ file, sha256: digest, verdict, evidence }] });
    tombstones.settle(dir, 'applied');
    if (spoil) fs.appendFileSync(path.join(dir, 'files', file), ' changed');
  });
  for (const [file, text] of Object.entries(release)) put(path.join(base, 'root', file), text);
  for (const [file, text] of Object.entries(memory)) put(path.join(folder, file), text);
  return new tombstones.Tombstones({ backupRoot: path.join(base, 'backups'), root: path.join(base, 'root') }).recheck().results.find(item => item.file === removed[0].file).status;
};
// How a removal that quoted `cited` reads when only `holder` holds the quote now.
const covered = (t, cited, holder) => statusOf(t, [{ file: 'n.md', evidence: { file: cited, quote: RULE_QUOTE } }], { release: { [holder]: `// ${RULE_QUOTE}\n` } });
const FACT = 'Windows CI checks files out with CRLF line ends every single time.';
const again = { file: 'n.md', verdict: 'repeat', evidence: { note: 'cover.md', quote: FACT } };
const cover = { file: 'cover.md', body: FACT, evidence: { file: RULE_FILE, quote: RULE_QUOTE } };
const kept = { release: { [RULE_FILE]: `${RULE_QUOTE}\n` } };

test('break list: inputs that meet each condition and must still be stopped, asked or shown', async t => {
  const table = [
    // A MEMORY.md line counts as pointing at a note, or as holding no fact.
    ['a heading that holds a fact', () => kinds('# Takeover 17 Dec, epoch 16\n[a](a.md)\n'), ['no-note 1'], '[]'],
    ['a comment link with a note named beside it', () => kinds('- [T](https://x.test/1) see [[a]]\n[a](a.md)\n'), ['no-note 1'], '[]'],
    ['a second line for a note in another link form', () => kinds('- [A](a.md)\n- [A](./a.md "t")\n'), ['duplicate 2'], '[]'],
    ['a link to a file of the same name elsewhere', () => kinds('- [A](https://x.test/a.md)\n- [A](old/a.md)\n'), ['no-note 1', 'no-note 2'], '[]'],
    ['an indented fact under a note\'s own line', () => kinds('- [A](a.md)\n  - Old: epoch 9\n'), ['no-note 2'], '[]'],
    ['a link that cannot be decoded', () => kinds('- [A](%zz.md)\n'), ['no-note 1'], '[]'],
    ['words between two rules', () => kinds('--- epoch 9 ---\n[a](a.md)\n'), ['no-note 1'], '[]'],
    // Two lines count as the same, or nothing changes.
    ['a line that only moved', () => diff('x\ny\nz\n', 'y\nz\nx\n'), ['-x', '+x'], 'none'],
    ['one of two equal lines goes', () => diff('x\ny\nx\n', 'x\ny\n'), ['-x'], 'none'],
    ['only a trailing space', () => diff('x \n', 'x\n'), ['-x ', '+x'], 'none'],
    ['only the line ends', () => diff('x\r\ny\r\n', 'x\ny\n'), ['its line ends change from CRLF to LF'], 'none'],
    ['only the last line end', () => diff('x\ny\n', 'x\ny'), ['its last line loses its line end'], 'none'],
    ['only blank lines', () => diff('x\n\n\ny\n', 'x\ny\n'), ['-', '-'], 'none'],
    ['one line end of a mixed file, behind another change', () => diff('a\r\nb\nc\n', 'a\nb\r\nX\n'), ['-c', '+X', 'its line ends are mixed, and some of them may change'], 'none'],
    // A row left out of the table is still counted.
    ['a kept note with a closed fix task', () => /1 of them flagged and judged to stay \(fix task closed: 1\)/.test(listOf([keptRow({ flags: ['issue-closed'], named: { 'issue-closed': ['#1'] } })])), true, 'none'],
    ['a second flag behind the first', () => /names another lane count: 1, names a Toolkit path this release lacks: 1/.test(listOf([keptRow({ flags: ['lane-count', 'missing-path'] })])), true, 'none'],
    ['an index past the limit, with nothing proposed', () => /Nothing to remove or rewrite[\s\S]*in MEMORY\.md, index past the start-load limit/.test(listOf([keptRow()], [{ n: 2, folder: 'f', kind: 'over-limit', line: null, target: null, verdict: 'keep' }])), true, 'none'],
    ['a preference beside a proposed note', () => /your own preferences: 1[\s\S]*own preference notes:\*\* name it/.test(listOf([keptRow({ verdict: 'owner-preference' }), keptRow({ n: 2, verdict: 'default', evidence: { file: RULE_FILE, quote: 'q' } })])), true, 'none'],
    // The preview shows a line once, or says a pick changes nothing.
    ['a removed note with no MEMORY.md line', () => /1\. k\.md, removed:\*\* .*; it has no MEMORY\.md line/.test(previewOf({ removes: [{ text: 'a', about: ABOUT, row: keptRow({ verdict: 'owner-preference' }) }] })), true, 'none'],
    ['one MEMORY.md line for two removed notes', () => { const text = previewOf({ index_text: 'a\nboth\n', removes: [{ text: 'a', about: ABOUT, row: keptRow({ verdict: 'owner-preference' }) }, { text: 'b', about: ABOUT, row: keptRow({ n: 2, file: 'l.md', verdict: 'owner-preference' }) }], drops: [{ line: 2, text: 'both', files: ['k.md', 'l.md'] }] }); return [text.match(/MEMORY\.md line 2 goes too, shown below/g).length, text.match(/-both/g).length]; }, [2, 1], 'none'],
    ['two MEMORY.md lines for one removed note', () => /1\. k\.md, removed:\*\* .*; MEMORY\.md lines 1, 2 go too, shown below\n[\s\S]*-a\n-b\n/.test(previewOf({ index_text: 'a\nb\n', removes: [{ text: 'x', about: ABOUT, row: keptRow({ verdict: 'owner-preference' }) }], drops: [{ line: 1, text: 'a', files: ['k.md'] }, { line: 2, text: 'b', files: ['k.md'] }] })), true, 'none'],
    ['a rewrite that is the text it has now', () => /its new text is the same as now, so nothing changes/.test(previewOf({ rewrites: [{ about: ABOUT, row: keptRow({ verdict: 'outdated' }), before: 'x\n', after: 'x\n' }] })), true, 'none'],
    ['a changed line that would close the block', () => previewOf({ rewrites: [{ about: ABOUT, row: keptRow({ verdict: 'outdated' }), before: 'x\n', after: '```\nhidden\n' }] }).includes('-x\n+```\n+hidden\n```\n'), true, 'none'],
    // What counts as proof.
    ['a short line of code', () => quotes(SCRIPT_FILE, 'const a = 1;\n', 'const a = 1;'), false, 'false'],
    ['a data file beside the scripts', () => quotes('repo/scripts/list.json', RULE_QUOTE, RULE_QUOTE), false, 'false'],
    ['a folder below the controller pages', () => quotes('repo/controller/old/gates.md', RULE_QUOTE, RULE_QUOTE), false, 'false'],
    ['a nested AGENTS.md', () => quotes('product/AGENTS.md', RULE_QUOTE, RULE_QUOTE), false, 'false'],
    ['a path that climbs out', () => quotes('repo/scripts/../../AGENTS.md', RULE_QUOTE, RULE_QUOTE), false, 'false'],
    // A quote counts as moved, not lost.
    ['a dropped rule left only in a script that cleans it up', sub => covered(sub, RULE_FILE, 'repo/scripts/cleanup.cjs'), 'lost', 'lost'],
    ['a dropped rule left only in Toolkit\'s AGENTS.md', sub => covered(sub, RULE_FILE, 'AGENTS.md'), 'lost', 'lost'],
    ['a dropped rule left only in an audit', sub => covered(sub, RULE_FILE, 'repo/docs/audits/old.md'), 'lost', 'lost'],
    ['a script\'s dropped words left only in a data file beside it', sub => covered(sub, SCRIPT_FILE, 'repo/scripts/list.json'), 'lost', 'none'],
    ['a rule moved to a controller page', sub => covered(sub, RULE_FILE, 'repo/controller/gates.md'), 'moved', 'lost'],
    // A removed repeat counts as covered once its cover went too, only while its quote still stands.
    ['the cover went later and Toolkit says something else it held', sub => statusOf(sub, [again, cover], kept), 'note-lost', 'none'],
    ['the cover went later and Toolkit says the same words', sub => statusOf(sub, [again, cover], { release: { [RULE_FILE]: `${RULE_QUOTE}\n\n${FACT}\n` } }), 'holds', 'none'],
    ['the cover was the owner\'s own preference and went on their pick', sub => statusOf(sub, [again, { ...cover, verdict: 'owner-preference', evidence: null }], kept), 'note-lost', 'none'],
    ['the cover went later and Toolkit dropped it since', sub => statusOf(sub, [again, cover]), 'note-lost', 'none'],
    ['the cover had lost the words before it went', sub => statusOf(sub, [again, { ...cover, body: 'Rewritten.' }], kept), 'note-lost', 'none'],
    ['the cover\'s backup copy does not match', sub => statusOf(sub, [again, { ...cover, spoil: true }], kept), 'note-lost', 'none'],
    ['two removed notes that name each other', sub => statusOf(sub, [{ ...again, body: FACT }, { ...cover, verdict: 'repeat', evidence: { note: 'n.md', quote: FACT } }], kept), 'note-lost', 'none'],
    ['the cover deleted by hand', sub => statusOf(sub, [again], kept), 'note-lost', 'none'],
    // Close is not the same: these only ever hint, and a removal still needs an exact quote.
    ['two notes that share only a template', () => facts.repeatedNotes([{ file: 'a', text: 'Why: the owner said so. Run the tests.' }, { file: 'b', text: 'Why: the owner said so. Never push on Friday evenings at all.' }]).size, 0, 'none'],
    ['two notes that name the same long path', () => facts.repeatedNotes([{ file: 'a', text: `Run ${GONE_PATH} before a merge.` }, { file: 'b', text: `Never call ${GONE_PATH} from a hook.` }]).size, 0, 'none'],
    ['two notes that differ in one number, shown as close', () => facts.repeatedNotes([{ file: 'a', text: 'The parent is held by the desktop chat at epoch 9.' }, { file: 'b', text: 'The parent is held by the desktop chat at epoch 16.' }]).size, 2, 'none'],
    ['a line of common short words', () => facts.lineRepeats('- it is to be so', [{ name: 'a.md', words: facts.tellingWords('it is to be so') }]).length, 0, 'none'],
    ['a line whose words are only in its link', () => facts.lineRepeats('- [T](https://x.test/writer-holds-parent-epoch)', [{ name: 'a.md', words: facts.tellingWords('writer holds parent epoch') }]).length, 0, 'none'],
  ];
  for (const [label, run, expected] of table) await t.test(label, sub => assert.deepEqual(run(sub), expected));
});
