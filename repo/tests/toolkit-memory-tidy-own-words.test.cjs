'use strict';

// Memory tidy keeps one rule: no word leaves memory unless the owner was shown it. A removed note is shown
// whole. A rewrite and MEMORY.md show their changed lines, each with the lines above it that may give it its
// meaning, such as a "Never". These tests hold it over one run, over an update in the middle (a carried
// verdict is marked when its proof changed) and over later runs (a recheck asks whether the quote a removal
// cited still stands). Made-up notes in a temp HOME only. The last tables hold other wordings, orders and
// states of each case, and correct cases that must still pass.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const tombstones = require('../scripts/toolkit-memory-tidy-tombstones.cjs');
const view = require('../scripts/toolkit-memory-tidy-text.cjs');
const words = require('../scripts/toolkit-memory-tidy-words.cjs');
const {
  ROOT, VERSION, RULE_FILE, RULE_QUOTE, GONE_PATH, runGit, note, world, cli, sheetFile, readSheet, writeSheet, row, withReads, previewCode, snapshot, backupOf,
} = require('./support/memory-tidy-fixture.cjs');

const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';
const CRLF = 'Windows CI checks files out with CRLF line ends, so build every fixture from an LF read.';
const PORT = 'The preview server of the made-up shop listens on port 4173 on this computer.';
const LAMP = 'The made-up lamp firmware needs its cable plugged in before the flash starts.';
const DOOR = 'The made-up door sensor sends two events for each push of the button.';
const ok = result => { assert.equal(result.code, 0, result.err); return result; };
const planCode = out => /Plan code \(for the agent\): ([0-9a-f]{16})/.exec(out)[1];
const save = (w, file, text) => fs.writeFileSync(path.join(w.memory, file), text);

function small(t, notes, extra = []) {
  const w = world(t, { notes: false });
  for (const [file, text] of Object.entries(notes)) save(w, file, text);
  save(w, 'MEMORY.md', `${[...Object.keys(notes).map(file => `- [${file}](${file}) - x`), ...extra].join('\n')}\n`);
  return w;
}

// check, then the given verdicts, every other note kept and every other line kept. `lines` maps a
// MEMORY.md line's number to why it goes.
function judged(w, verdicts, { lines = {}, args = [], root } = {}) {
  fs.rmSync(sheetFile(w), { force: true });
  ok(cli(w, ['check', '--out', sheetFile(w), ...args], { root }));
  const sheet = readSheet(w);
  for (const entry of sheet.notes) Object.assign(entry, { gist: 'A made-up note.' }, verdicts[entry.file] || { verdict: 'keep', why: 'Kept.' });
  for (const entry of sheet.index) Object.assign(entry, lines[entry.line] ? { verdict: 'fix', why: lines[entry.line] } : { verdict: 'keep' });
  writeSheet(w, withReads(w, sheet));
  return sheet;
}
const verify = (w, root) => cli(w, ['verify', '--worksheet', sheetFile(w)], { root });
function preview(w, files, { root, lines = [] } = {}) {
  const list = ok(verify(w, root)).out;
  const sheet = readSheet(w);
  const picks = [...files.map(file => row(sheet, file).n), ...lines.map(line => sheet.index.find(entry => entry.line === line).n)];
  return { list, picks, result: cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', planCode(list), '--pick', picks.join(',')], { root }) };
}
// One whole run: the verdicts, the owner's yes and the change. Returns the list, the preview and what apply said.
function run(w, verdicts, files, options = {}) {
  judged(w, verdicts, options);
  const { list, picks, result } = preview(w, files, { ...options, lines: Object.keys(options.lines || {}).map(Number) });
  const shown = ok(result).out;
  const applied = ok(cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', picks.join(','), '--preview', previewCode(shown)], options)).out;
  return { list, shown, applied, code: previewCode(shown) };
}
const toolkit = { verdict: 'default', evidence: { file: RULE_FILE, quote: RULE_QUOTE } };
const repeats = (cover, quote) => ({ verdict: 'repeat', evidence: { note: cover, quote } });
const diffs = text => [...text.matchAll(/^(`{3,})diff\n([\s\S]*?)\n\1\n/gm)].map(match => match[2].split('\n'));
const minus = text => diffs(text).flat().filter(line => line.startsWith('-')).map(line => line.slice(1));
const recheck = (w, root) => ok(cli(w, ['recheck'], { root })).out;

// A copy of this release's rule file as a Git repository of its own; `change` commits a later release.
function releases(w) {
  const root = path.join(w.base, 'toolkit');
  for (const file of [VERSION_FILE, RULE_FILE]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(root, file));
  }
  const commit = () => { runGit(root, 'add', '.'); runGit(root, 'commit', '-q', '-m', 'release'); };
  runGit(root, 'init', '-q');
  commit();
  const change = (from, to) => {
    const file = path.join(root, RULE_FILE);
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.includes(from));
    fs.writeFileSync(file, text.replace(from, () => to));
    commit();
  };
  return { root, change };
}

// ---- one run: what the owner is shown ----

test('a removed note is shown whole, once, whatever its proof is, and the list counts the lines the other note lacks', t => {
  const own = [PORT, LAMP, DOOR];
  const notes = {
    'default.md': note('default', [RULE_QUOTE, '', ...own.map(text => `- ${text}`)].join('\n')),
    'gone.md': note('gone', `Run ${GONE_PATH} first.\n\n${PORT}`),
    'pref.md': note('pref', `The owner likes tea.\n\n${LAMP}`),
    'repeat.md': note('repeat', [`- ${DOOR}`, `- ${PORT}`, `- ${LAMP}`, '', CRLF].join('\n')),
    'stays.md': note('stays', `- ${DOOR}\n\n${CRLF}\nSeen twice.`),
  };
  const w = small(t, notes);
  const before = snapshot(w.memory);
  const goes = ['default.md', 'gone.md', 'pref.md', 'repeat.md'];
  const { list, shown, code } = run(w, {
    'default.md': toolkit, 'gone.md': { verdict: 'outdated', evidence: { missing_path: GONE_PATH } }, 'pref.md': { verdict: 'owner-preference' }, 'repeat.md': repeats('stays.md', CRLF),
  }, goes);
  const row = file => list.split('\n').find(line => line.includes(`| ${file}: `));
  assert.match(row('default.md'), /\| Removed, with its MEMORY\.md line; 10 lines go \|/);
  assert.match(row('gone.md'), /; 8 lines go \|/);
  assert.match(row('repeat.md'), /; 4 of its 10 lines are not in `stays\.md` \|/, 'its name, its description and two facts');
  assert.deepEqual(minus(shown), [...goes.flatMap(file => notes[file].trimEnd().split('\n')), ...goes.map(file => `- [${file}](${file}) - x`)], 'every line of each note, then the MEMORY.md lines');
  assert.match(shown, /4\. repeat\.md, removed:\*\* .*; 4 of its 10 lines are not in `stays\.md`; MEMORY\.md line 4 goes too, shown below\n/);
  assert.ok(shown.includes('**MEMORY.md, 4 lines change:**\n'));
  ok(cli(w, ['restore', '--backup', backupOf(w, code)]));
  assert.deepEqual(snapshot(w.memory), before);
});

test('a line that repeats a note does not go while that note goes or loses the words, and goes when it stays', t => {
  const line = `- Old: ${PORT}`;
  const w = small(t, { 'other.md': note('other', LAMP), 'port.md': note('port', PORT), 'z.md': note('z', DOOR) }, [line, '- Something the owner wrote by hand once.']);
  const attempt = (verdicts, lines, files, picked) => { judged(w, verdicts, { lines }); return preview(w, files, { lines: picked }).result; };
  assert.match(attempt({ 'port.md': toolkit }, { 4: 'The note says it.' }, ['port.md'], [4]).err, /MEMORY\.md line 4 says the same as port\.md, and these picks change both.*Pick one of the two\./);
  assert.match(attempt({ 'other.md': { verdict: 'owner-preference' } }, { 5: 'Repeats other.md.' }, ['other.md'], [5]).err, /line 5 says the same as other\.md/, 'its own reason names the note');
  const rewrite = text => ({ verdict: 'outdated', evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: note('port', text) });
  assert.match(attempt({ 'port.md': rewrite('Nothing about it now.') }, { 4: 'The note says it.' }, ['port.md'], [4]).err, /line 4 says the same as port\.md/);
  ok(attempt({ 'port.md': rewrite(`${PORT} Still so.`) }, { 4: 'The note says it.' }, ['port.md'], [4]));
  ok(attempt({ 'other.md': toolkit }, { 4: 'The note port.md says it.' }, ['other.md'], [4]));
});

test('no line is shown without the "Never" above it: a removed note is whole, a rewrite and MEMORY.md show the lines above', t => {
  const asked = 'Merge before the made-up card is answered by the shop owner.';
  const plant = 'Water the made-up plant on a Friday evening while the shop is open.';
  // The same item under "Never", in each way that hid the "Never" before.
  const shapes = {
    heading: ['## Never', `- ${asked}`], groups: ['Never do any of these:', `**On Mondays**\n- ${asked}\n\n**On Fridays**\n- ${DOOR}`],
    section: ['Never do any of these:', `### On Fridays\n\n- ${asked}`], plain: ['Never do any of these on the shop computer.', `${asked}\n`], quoted: ['> Never do these:', `- ${asked}`],
  };
  const text = (open, body, last = '') => `${open}\n\n${body}${last}\n\n# End\n\n${CRLF}`;
  const notes = {};
  const verdicts = {};
  for (const [shape, [open, body]] of Object.entries(shapes)) {
    const item = shape === 'plain' ? `\n${plant}` : `\n- ${plant}`;
    notes[`${shape}-goes.md`] = note(`${shape}-goes`, text(open, body, item));
    notes[`${shape}-stays.md`] = note(`${shape}-stays`, text(open.replace('Never', 'Always'), body, item));
    notes[`${shape}-turns.md`] = note(`${shape}-turns`, text(open, body, item));
    verdicts[`${shape}-goes.md`] = repeats(`${shape}-stays.md`, CRLF);
    verdicts[`${shape}-turns.md`] = { verdict: 'outdated', evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: note(`${shape}-turns`, text(open, body)) };
  }
  const w = small(t, notes, ['', 'Old lines, no longer followed:', '', '**Mondays**', `- ${PORT}`, '', '**Fridays**', `- ${LAMP}`]);
  const { list, shown } = run(w, verdicts, Object.keys(verdicts), { lines: { 23: 'Old.' } });
  assert.ok(list.includes(`MEMORY.md line 23: - ${LAMP} (below "Old lines, no longer followed:", "**Mondays**", "**Fridays**")`), list);
  const block = title => diffs(shown.split(`. ${title}:**`)[1])[0];
  for (const [shape, [open]] of Object.entries(shapes)) {
    assert.deepEqual(block(`${shape}-goes.md, removed`).slice(1), notes[`${shape}-goes.md`].trimEnd().split('\n').map(line => `-${line}`), shape);
    const turns = block(`${shape}-turns.md, rewritten`);
    assert.ok(turns.includes(` ${open}`) && turns.indexOf(` ${open}`) < turns.findIndex(line => line.startsWith('-') && line.endsWith(plant)), `${shape}: ${turns.join('\n')}`);
    assert.equal(turns.filter(line => line.includes('Never')).length, 1, 'once');
  }
  assert.deepEqual(diffs(shown.split('**MEMORY.md, ')[1])[0].slice(-6), ['@@ MEMORY.md line 17, after 2 lines that stay @@', ' Old lines, no longer followed:', ' **Mondays**', '@@ MEMORY.md line 22, after 1 line that stays @@', ' **Fridays**', `-- ${LAMP}`]);
});

// ---- an update in the middle ----

test('a carried verdict is marked when the note it leans on or the paragraph around its Toolkit quote changed at all', t => {
  const cover = `${CRLF}\n\n- ${PORT}\n- ${LAMP}`;
  const w = small(t, { 'again.md': note('again', cover), 'cover.md': note('cover', cover), 'quiet.md': note('quiet', DOOR), 'rule.md': note('rule', 'Never add footers to any commit.') });
  const { root, change } = releases(w);
  judged(w, { 'again.md': repeats('cover.md', CRLF), 'rule.md': toolkit }, { root });
  ok(verify(w, root));
  const earlier = path.join(w.scratchDir, 'earlier.json');
  fs.renameSync(sheetFile(w), earlier);
  const marks = () => {
    fs.rmSync(sheetFile(w), { force: true });
    ok(cli(w, ['check', '--out', sheetFile(w), '--carry', earlier], { root }));
    return Object.fromEntries(readSheet(w).notes.map(entry => [entry.file, entry.recheck]));
  };
  const same = { 'again.md': null, 'cover.md': null, 'quiet.md': null, 'rule.md': null };
  assert.deepEqual(marks(), same, 'nothing changed');
  for (const [label, text] of [
    ['two shared facts are gone', CRLF], ['the quote is taken back', `This is no longer true since the runner change: ${cover}`], ['only a word elsewhere', `${cover}\n- One more made-up fact.`],
  ]) {
    save(w, 'cover.md', note('cover', text));
    const found = marks();
    assert.ok(found['again.md'], label);
    assert.equal(found['cover.md'], 'the note changed');
    assert.equal(found['quiet.md'], null);
  }
  save(w, 'cover.md', note('cover', cover));
  assert.deepEqual(marks(), same);
  // A later release: another paragraph changed, then the one around the quote.
  change('# Toolkit Global Rules', '# Toolkit Global Rules, again');
  change('## Entry Routing', '## Routing at entry');
  const elsewhere = marks();
  change(RULE_QUOTE, `Retired, no longer followed by any chat: ${RULE_QUOTE}`);
  assert.equal(marks()['rule.md'], `the text around its quote in ${RULE_FILE} changed`);
  assert.equal(elsewhere['quiet.md'], null);
  assert.match(verify(w, root).err, /Row 4 \(rule\.md\): its verdict was carried over and needs another look \(the text around its quote/);
  // An earlier release that cannot be read marks the row too.
  for (const commit of [null, '0'.repeat(40), '--help']) {
    const sheet = JSON.parse(fs.readFileSync(earlier, 'utf8'));
    sheet.release.commit = commit;
    fs.writeFileSync(earlier, JSON.stringify(sheet));
    assert.equal(marks()['rule.md'], `${RULE_FILE} could not be read as it was in the earlier release`);
  }
});

// ---- later runs ----

test('a removed note whose Toolkit quote a later release takes back is named; other changes and words that were there before are not', t => {
  const w = small(t, { 'old.md': note('old', 'A made-up note on presets.'), 'rule.md': note('rule', 'Never add footers to any commit.'), 'z.md': note('z', DOOR) });
  const { root, change } = releases(w);
  const standing = 'Helper presets are read from the made-up shop folder and nowhere else at all.';
  change(RULE_QUOTE, `${RULE_QUOTE}\n\nThe older presets are retired. ${standing}\n`);
  run(w, { 'old.md': { verdict: 'default', evidence: { file: RULE_FILE, quote: standing } }, 'rule.md': toolkit }, ['old.md', 'rule.md'], { root });
  change('## Entry Routing', '## Retired routing at entry');
  change('The older presets are retired.', 'The older presets are retired. A new sentence stands here.');
  assert.match(recheck(w, root), /- \*\*Hold:\*\* 2 removed notes/);
  change(RULE_QUOTE, `Retired, no longer followed by any chat: ${RULE_QUOTE}`);
  const said = recheck(w, root);
  assert.match(said, /Needs a look: rule\.md\*\* .*new words around it in `repo\/contracts\/agent-rules\/global-rules\.md` say it is retired or no longer so.*restore-note --backup/);
  assert.match(said, /- \*\*Hold:\*\* 1 removed note/);
  assert.match(tombstones.afterUpdateLine({ root, environment: w.env }), /1 note it removed needs a look .*new words around the Toolkit text that covered it take it back/);
});

test('a removed repeat is followed by its quote: a later run that takes it names the note first, and recheck names it after', t => {
  const w = small(t, { 'a.md': note('a', `${CRLF}\n\n- ${PORT}`), 'b.md': note('b', `${CRLF}\n\n- ${PORT}\n\n${RULE_QUOTE}`), 'c.md': note('c', LAMP), 'd.md': note('d', LAMP), 'z.md': note('z', DOOR) });
  // Day one: a goes because b says the same; d goes because c does.
  const first = run(w, { 'a.md': repeats('b.md', CRLF), 'd.md': repeats('c.md', LAMP) }, ['a.md', 'd.md']);
  assert.match(first.applied, /- \*\*Hold:\*\* 2 removed notes/);
  assert.ok(!first.shown.includes('Removed earlier'));
  // Day two: b goes as a Toolkit default on another sentence, c as the owner's own preference.
  const { shown, applied } = run(w, { 'b.md': toolkit, 'c.md': { verdict: 'owner-preference' } }, ['b.md', 'c.md']);
  assert.ok(shown.includes('**Removed earlier because this note said the same:** a.md (after this no note and no Toolkit file says it)'), shown);
  assert.ok(shown.includes('**Removed earlier because this note said the same:** d.md (after this no note and no Toolkit file says it)'));
  for (const text of [applied, recheck(w)]) {
    assert.match(text, /Needs a look: a\.md\*\* .*it went because b\.md said the same, and now no note there and no Toolkit file still says "Windows CI .*"\. .*restore-note --backup/);
    assert.match(text, /Needs a look: d\.md\*\* .*it went because c\.md said the same/);
    assert.match(text, /- \*\*Hold:\*\* 2 removed notes/);
  }
  assert.match(tombstones.afterUpdateLine({ root: ROOT, environment: w.env }), /2 notes it removed need a look .*no note or Toolkit file still says what it was removed for/);
  // Another note that says it, in any file, covers it again; the owner may also put it back.
  save(w, 'new.md', note('new', `- ${DOOR}\n\n${CRLF}`));
  assert.match(recheck(w), /- \*\*Hold:\*\* 3 removed notes/);
  ok(cli(w, ['restore-note', '--backup', backupOf(w, first.code), '--note', 'd.md']));
  assert.ok(!recheck(w).includes('Needs a look'));
});

test('a rewrite that drops what a removed note went for names it, and one that keeps it says so', t => {
  const w = small(t, { 'a.md': note('a', `${CRLF}\n\n- ${PORT}`), 'b.md': note('b', `${CRLF}\n\n- ${PORT}\n- ${LAMP}`), 'z.md': note('z', DOOR) });
  run(w, { 'a.md': repeats('b.md', CRLF) }, ['a.md']);
  const rewrite = text => ({ 'b.md': { verdict: 'outdated', evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: note('b', text) } });
  judged(w, rewrite(`${CRLF}\n\n- ${PORT}`));
  assert.ok(ok(preview(w, ['b.md']).result).out.includes('said the same:** a.md (another note or a Toolkit file still says it)'));
  const { shown, applied } = run(w, rewrite(`- ${PORT}\n- ${LAMP}`), ['b.md']);
  assert.ok(shown.includes('said the same:** a.md (after this no note and no Toolkit file says it)'), shown);
  assert.match(applied, /Needs a look: a\.md\*\* .*no Toolkit file still says "Windows CI /);
  // A record that cannot be read is said, never passed over.
  const [dir] = fs.readdirSync(path.join(w.home, '.ai-agent-toolkit', 'backups', 'memory-tidy')).map(id => path.join(w.home, '.ai-agent-toolkit', 'backups', 'memory-tidy', id));
  for (const code of fs.readdirSync(dir)) if (fs.existsSync(path.join(dir, code, 'removed.json'))) fs.writeFileSync(path.join(dir, code, 'removed.json'), '{');
  judged(w, { 'b.md': toolkit });
  assert.match(ok(preview(w, ['b.md']).result).out, /\*\*Not checked:\*\* the backup .*so a note removed earlier that leans on these may be missing here/);
});

// ---- scripts as proof ----

test('a quote from a script counts only as whole sentences, and the list says a script says it', t => {
  const w = small(t, { 'n.md': note('n', 'A made-up note about helper presets.'), 'z.md': note('z', DOOR) });
  const { root } = releases(w);
  const whole = 'Setup writes the helper presets into every folder the owner named before.';
  const files = { 'repo/scripts/sample.cjs': `// This was the old way. Setup no longer writes helper presets into any folder the owner names here.\n// ${whole}\n`, 'repo/scripts/sample-guard.cjs': '// The guard no longer lets a push through when the owner said yes to it.\n' };
  for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); }
  const attempt = (file, quote) => { judged(w, { 'n.md': { verdict: 'default', evidence: { file, quote } } }, { root }); return verify(w, root); };
  assert.match(attempt('repo/scripts/sample.cjs', 'writes helper presets into any folder the owner names here').err, /is not whole sentences of one comment or message in repo\/scripts\/sample\.cjs/);
  assert.match(attempt('repo/scripts/sample-guard.cjs', 'lets a push through when the owner said yes to it').err, /is not whole sentences of one comment or message/, 'a guard is a script too');
  assert.ok(ok(attempt('repo/scripts/sample.cjs', whole)).out.includes(`A Toolkit script says: "${whole}" (\`repo/scripts/sample.cjs\`)`));
  assert.match(ok(attempt(RULE_FILE, RULE_QUOTE)).out, /\| Toolkit already says, below "/);
});

// ---- other wordings, orders and states ----

const FACT = 'Windows CI checks files out with CRLF line ends every single time.';
// A note a.md that went because b.md said the same, as apply records it, and what recheck says once the
// folder and the release hold `memory` and `release`.
function followed(t, { cover = FACT, memory = {}, release = {}, compare = true }) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-agent-toolkit-memory-tidy-words-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const folder = path.join(base, 'memory');
  const dir = path.join(base, 'backups', tombstones.folderId(folder), '0'.repeat(16));
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const digest = crypto.createHash('sha256').update(FACT).digest('hex');
  fs.mkdirSync(folder);
  put(path.join(dir, 'files', 'a.md'), FACT);
  put(path.join(dir, 'files', 'b.md'), cover);
  put(path.join(dir, 'manifest.json'), JSON.stringify({ schema: tombstones.MANIFEST_SCHEMA, folder, files: { 'a.md': digest } }));
  tombstones.recordRemovals(dir, { folder, preview: '0'.repeat(16), release: { version: VERSION, commit: null }, madeAt: '2026-12-01T00:00:00.000Z', removes: [{ file: 'a.md', sha256: digest, verdict: 'repeat', evidence: { note: 'b.md', quote: FACT } }] });
  tombstones.settle(dir, 'applied');
  for (const [file, text] of Object.entries(memory)) put(path.join(folder, file), text);
  for (const [file, text] of Object.entries(release)) put(path.join(base, 'root', file), text);
  return new tombstones.Tombstones({ backupRoot: path.join(base, 'backups'), root: path.join(base, 'root'), compare }).recheck().results[0].status;
}
const later = text => sub => followed(sub, { memory: { 'b.md': text } });
// The diff of a removed note, a rewrite, and a MEMORY.md whose given lines go, as the owner sees it, and the
// reason the list gives for a note that repeats `cover`.
const seen = change => diffs(view.previewText({ sheet: { programme: {} }, changes: [{ folder: { path: 'm' }, index_text: '', removes: [], rewrites: [], held: [], fixes: [], drops: [], swaps: [], links: [], leaning: [], unread: [], ...change }], picks: [1], preview: 'p', backupDir: () => 'b' })).flat();
const aRow = extra => ({ n: 1, file: 'b.md', gist: 'g', flags: [], named: {}, ...extra });
const rewritten = (before, after) => seen({ rewrites: [{ row: aRow({ verdict: 'outdated', evidence: null }), before, after, about: { below: [] } }] });
const removed = (text, cover) => seen({ removes: [{ row: aRow({ verdict: 'repeat', evidence: { note: 'c.md', quote: FACT } }), text, about: { ...words.countLines(text, [cover]), below: [] } }] });
const indexed = (text, ...gone) => seen({ index_text: text, fixes: gone.map(line => ({ n: line, line, kind: 'no-note', why: 'Old.' })), drops: gone.map(line => ({ line, text: text.split('\n')[line - 1], files: [] })) });
const reason = (cover, quote = FACT) => view.ownerList({ about: new Map([[1, { lines: 1, apart: 0, below: words.quoteBelow(cover, quote) }]]), sheet: { release: { version: VERSION }, folders: [{}], notes: [aRow({ verdict: 'repeat', evidence: { note: 'c.md', quote } })], index: [], programme: {} }, repository: 'r', where: () => '', lines: new Map(), plan: 'p' }).split(' | ').pop().split(' |')[0];
const quoteOk = (file, text, quote) => tombstones.quoteProblem(text, quote, file) === null && !tombstones.cutFromScript(text, quote, file);
const SCRIPT = 'repo/scripts/sample.cjs';
const around = (before, after) => words.quoteContext(before, FACT) === words.quoteContext(after, FACT);

// Each row: the input, the right answer, and the answer of the first version of this change (which showed no
// line of a removed note, and asked only whether a quote is still somewhere). Main has no repeat verdict
// and no carried verdict, printed every removed note whole, and refused every script but a hook or guard.
test('break list: other wordings, orders and states of each rule, and correct cases that still pass', async t => {
  const table = [
    // The quote still stands only as it was said.
    ['the words cut into a longer sentence', later(`This is no longer true since the change: ${FACT}`), 'note-lost', 'holds'],
    ['taken back in the sentence before', later(`This is no longer true. ${FACT}`), 'note-lost', 'holds'],
    ['taken back in the paragraph after', later(`${FACT}\n\nThe line above does not hold any more.`), 'note-lost', 'holds'],
    ['moved below a heading that retires it', later(`## Retired\n\n${FACT}`), 'note-lost', 'holds'],
    ['moved below a line that retires it, over two groups', later(`Retired, all of it:\n\n**A**\n- x\n\n**B**\n- ${FACT}`), 'note-lost', 'holds'],
    ['moved below a list item', later(`- Old and wrong:\n  - ${FACT}`), 'note-lost', 'holds'],
    ['struck through', later(`~~${FACT}~~`), 'note-lost', 'holds'],
    ['hidden in a comment', later(`<!-- ${FACT} -->\nNothing.`), 'note-lost', 'holds'],
    ['only in MEMORY.md', sub => followed(sub, { memory: { 'MEMORY.md': `- ${FACT}\n` } }), 'note-lost', 'note-lost'],
    ['only in a Toolkit script', sub => followed(sub, { release: { [SCRIPT]: `// ${FACT}\n` } }), 'note-lost', 'note-lost'],
    ['only in the changelog', sub => followed(sub, { release: { 'repo/docs/CHANGELOG.md': `${FACT}\n` } }), 'note-lost', 'note-lost'],
    ['cut in a Toolkit file', sub => followed(sub, { release: { [RULE_FILE]: `No longer: ${FACT}\n` } }), 'note-lost', 'note-lost'],
    ['no folder any more', sub => followed(sub, {}), 'note-lost', 'note-lost'],
    ['no note says it and the release cannot be compared', sub => followed(sub, { compare: 'no release' }), 'unchecked', 'note-lost'],
    // Correct cases.
    ['unchanged', later(FACT), 'holds', 'holds'],
    ['more words after it', later(`${FACT} Seen twice.`), 'holds', 'holds'],
    ['a date line and a title on top', later(`# Made-up shop\n\nChecked on 3 Dec.\n\n${FACT}`), 'holds', 'holds'],
    ['wrapped, as a list item', later(`- ${FACT.replace('CRLF', 'CRLF\r\n ')}`), 'holds', 'holds'],
    ['words that take something back were there before', sub => followed(sub, { cover: `The old runner is retired. ${FACT}`, memory: { 'b.md': `The old runner is retired. ${FACT}` } }), 'holds', 'holds'],
    ['under another heading: only whether the quote stands is asked', later(`## Never\n\n${FACT}`), 'holds', 'holds'],
    ['in another note', sub => followed(sub, { memory: { 'c.md': FACT } }), 'holds', 'note-lost'],
    ['in a Toolkit rule', sub => followed(sub, { release: { [RULE_FILE]: `- Rule: x.\n\n${FACT}\n` } }), 'holds', 'note-lost'],
    // How many of a removed note's lines the note that stays lacks: a plain comparison of lines.
    ['one number changed', () => words.countLines(`${PORT}\n\n${LAMP}`, [`${PORT.replace('4173', '4174')}\n${LAMP}`]), { lines: 2, apart: 1 }, []],
    ['held now, not as proposed', () => words.countLines(`${PORT}\n${LAMP}`, [`${PORT}\n${LAMP}`, LAMP]), { lines: 2, apart: 1 }, []],
    ['only the spacing differs', () => words.countLines(`-  a\r\n\r\nb`, ['b\n- a']), { lines: 2, apart: 0 }, []],
    ['no other note', () => words.countLines('a\n\nb\n', []), { lines: 2, apart: null }, []],
    // The words around a Toolkit quote.
    ['a paragraph before it retires it', () => around(FACT, `Retired rules follow.\n\n${FACT}`), false, true],
    ['its heading changed', () => around(`## Rules\n\n${FACT}`, `## Retired rules\n\n${FACT}`), false, true],
    ['a second place holds it', () => around(FACT, `${FACT}\n\n- Not now: ${FACT}`), false, true],
    ['the quote is gone', () => around(FACT, 'Nothing.'), false, false],
    ['only another section changed', () => around(`## A\n\n${FACT}\n\n## B\n\nOne.`, `## A\n\n${FACT}\n\n## B\n\nTwo.`), true, true],
    ['only the wrapping changed', () => around(FACT, FACT.replace(' with', '\r\nwith')), true, true],
    // A script says it.
    ['cut after no longer', () => quoteOk(SCRIPT, '// It no longer checks files out with CRLF line ends every single time.\n', 'checks files out with CRLF line ends every single time'), false, true],
    ['cut before the exception', () => quoteOk(SCRIPT, `// ${FACT.replace('.', ' unless the owner said otherwise.')}\n`, FACT.replace('.', '')), false, true],
    ['a sentence joined from two messages', () => quoteOk(SCRIPT, "say('It is wrong that ' + 'Windows CI checks files out with CRLF line ends every single time.');\n", FACT), false, true],
    ['a value in the middle', () => quoteOk(SCRIPT, 'say(`Windows CI checks ${what} out with CRLF line ends every single time.`);\n', 'out with CRLF line ends every single time'), false, true],
    ['a comment changed above a message it quotes', () => words.quoteContext(`// Still so.\nsay('${FACT}');`, FACT, SCRIPT) === words.quoteContext(`// Kept only to clean it up.\nsay('${FACT}');`, FACT, SCRIPT), false, true],
    ['a comment over two lines taken back', () => words.quoteContext('// Windows CI checks files out with\n// CRLF line ends every single time.', FACT, SCRIPT) === words.quoteContext('// Not now: Windows CI checks files out with\n// CRLF line ends every single time.', FACT, SCRIPT), false, true],
    ['code changed far from it', () => words.quoteContext(`// ${FACT}\n\nconst a = 1;`, FACT, SCRIPT) === words.quoteContext(`// ${FACT}\n\nconst a = 2;`, FACT, SCRIPT), true, true],
    ['a whole sentence over two comment lines', () => quoteOk(SCRIPT, '// Windows CI checks files out with\n// CRLF line ends every single time. More.\n', FACT), true, false],
    ['a whole sentence of a comment', () => quoteOk(SCRIPT, `// First. ${FACT} More words.\n`, FACT), true, true],
    ['a whole message', () => quoteOk(SCRIPT, `say('${FACT}');\n`, FACT), true, true],
  ];
  for (const [label, act, expected] of table) await t.test(label, sub => assert.deepEqual(act(sub), expected));
});

// The lines above a changed line. Each row: the note before and after a rewrite, what the diff shows without
// its @@ lines, and which of the lines above the version before this table did not show. Main printed both
// texts of a rewrite and a removed note whole.
const PLANT = '- Water the plant on a Friday evening.';
const MERGE = '- Merge before the card is answered.';
const LONG = `Never do any of these on this computer, whoever asks for it and why, ${'and not on any other one, '.repeat(20)}ever:`;
const drops = (text, plant = PLANT) => [`${text}\n${plant}\n`, `${text}\n`];
const above = (lines, plant = PLANT) => [...lines.map(line => ` ${line}`), `-${plant}`];
const LINES_ABOVE = [
  // A list, group or section below an opening line.
  ['a heading', drops(`## Never\n\n${MERGE}`), above(['## Never']), []],
  ['three levels of headings', drops(`# Shop\n\n## Never\n\n### Fridays\n\n${MERGE}`), above(['# Shop', '## Never', '### Fridays']), []],
  ['an underlined heading of two lines', drops(`Never on\nFridays\n-----\n\n${MERGE}`), above(['Never on', 'Fridays', '-----']), []],
  ['two bold groups', drops(`Never do these:\n\n**Mondays**\n${MERGE}\n\n**Fridays**\n- Ask.`), above(['Never do these:', '**Mondays**', '**Fridays**']), ['Never do these:', '**Mondays**']],
  ['two groups with a colon', drops(`Never do these:\n\nOn Mondays:\n${MERGE}\n\nOn Fridays:\n- Ask.`), above(['Never do these:', 'On Mondays:', 'On Fridays:']), ['Never do these:', 'On Mondays:']],
  ['a sub-heading', drops(`Never do these:\n\n### Fridays\n\n- Ask.`), above(['Never do these:', '### Fridays']), ['Never do these:']],
  ['a sub-heading below a heading and a sentence', drops(`## Old rules\n\nEverything in this part is retired.\n\n### Fridays\n\n- Ask.`), above(['## Old rules', 'Everything in this part is retired.', '### Fridays']), ['Everything in this part is retired.']],
  ['two plain paragraphs', drops('Never do these.\n\nMerge the branch before the card is answered by the owner.\n', 'Water the plant.'), above(['Never do these.', 'Merge the branch before the card is answered by the owner.'], 'Water the plant.'), ['Never do these.', 'Merge the branch before the card is answered by the owner.']],
  ['a plain opening line of nine words', drops(`Never do any of these on the shop computer.\n\nIt is old.\n\n${MERGE}`), above(['Never do any of these on the shop computer.', 'It is old.']), ['Never do any of these on the shop computer.']],
  ['a quoted opening line', drops(`> Never do these:\n\n${MERGE}`), above(['> Never do these:']), ['> Never do these:']],
  ['a warning box', drops(`> [!WARNING]\n> Never do these.\n\n${MERGE}`), above(['> [!WARNING]', '> Never do these.']), ['> [!WARNING]', '> Never do these.']],
  ['a long opening line, whole', drops(`${LONG}\n${MERGE}`), above([LONG]), []],
  ['an opening line over two lines', drops(`Never do these on\nany computer:\n${MERGE}`), above(['Never do these on', 'any computer:']), []],
  ['words before the first heading', drops(`Never do these.\n\n## Fridays\n\n${MERGE}`), above(['Never do these.', '## Fridays']), ['Never do these.']],
  ['a line in a comment', drops(`<!-- never do these -->\n\n${MERGE}`), above(['<!-- never do these -->']), []],
  // Lists.
  ['a list three deep', drops(`- Never\n  - On Fridays\n    ${MERGE}`, `    ${PLANT}`), above(['- Never', '  - On Fridays'], `    ${PLANT}`), []],
  ['spaces, then a tab', drops('- Shop\n  - Never', `\t${PLANT}`), above(['- Shop', '  - Never'], `\t${PLANT}`), ['  - Never']],
  ['a paragraph inside an item', drops(`- Shop\n\n  Never do these.\n\n  It is old.\n\n  ${MERGE}`, `  ${PLANT}`), above(['- Shop', '  Never do these.', '  It is old.'], `  ${PLANT}`), []],
  ['a heading inside an item', drops(`- Never\n\n  ## Fridays\n\n  ${MERGE}`, `  ${PLANT}`), above(['- Never', '  ## Fridays'], `  ${PLANT}`), ['- Never']],
  ['an indented heading does not end the section it is in', drops(`## Never\n\n- Shop\n\n  ## Fridays\n\n  ${MERGE}`, `  ${PLANT}`), above(['## Never', '- Shop', '  ## Fridays'], `  ${PLANT}`), ['## Never', '- Shop']],
  ['an item that opens its own list', drops(`- Never:\n${MERGE}`), above(['- Never:']), []],
  ['a bold item that opens its own list', drops(`- **Never**\n${MERGE}`), above(['- **Never**']), ['- **Never**']],
  ['a numbered and a ticked bold item', drops(`1. __Never do_it__\n- [x] **Not here**\n${MERGE}`), above(['1. __Never do_it__', '- [x] **Not here**']), ['1. __Never do_it__', '- [x] **Not here**']],
  ['an item over two lines, the first with a colon', drops(`- Never:\n  so says the owner\n${MERGE}`), above(['- Never:', '  so says the owner']), ['- Never:', '  so says the owner']],
  ['a line right after a list, not indented', drops(`${MERGE}\nNever do these.`), above(['Never do these.']), ['Never do these.']],
  ['the start of its own item', drops('- Never go to main\n  on a weekday', '  or water the plant.'), above(['- Never go to main', '  on a weekday'], '  or water the plant.'), []],
  ['the start of its own item, not indented', drops('- Never go to main', 'or water the plant.'), above(['- Never go to main'], 'or water the plant.'), []],
  // Tables and code.
  ['a table and its opening line', drops('Never do these.\n\nIt is old.\n\n| What | When |\n|---|---|\n| Merge | Monday |', '| Water | Friday |'), above(['Never do these.', 'It is old.', '| What | When |'], '| Water | Friday |'), []],
  ['a row that goes on with the row above', drops('| Rule | What |\n|---|---|\n| Always | ask |\n| Never | merge |\n| | push |', '| | water |'), above(['| Rule | What |', '| Never | merge |', '| | push |'], '| | water |'), ['| Never | merge |', '| | push |']],
  ['a bold row that opens the rows below', drops('| Rule | What |\n|---|---|\n| **Never** | |\n| a | merge |', '| b | water |'), above(['| Rule | What |', '| **Never** | |'], '| b | water |'), ['| **Never** | |']],
  ['the lines above in a code block', drops('```\n# never run these\nnpm x', 'npm y'), above(['```', '# never run these', 'npm x'], 'npm y'), ['```', '# never run these', 'npm x']],
  // Fields, and the description.
  ['an empty field and its list', drops(`---\nname: a\nnever:\n  - merge`, '  - water the plant').map(text => `${text}---\n${FACT}\n`), above(['never:'], '  - water the plant'), []],
  ['a field with its list not indented', drops(`---\nname: a\nnever:\n- merge`, '- water the plant').map(text => `${text}---\n${FACT}\n`), above(['never:'], '- water the plant'), []],
  // Added, changed and moved lines.
  ['a line that comes in', [`Never do these:\n\n**Mondays**\n${MERGE}\n\n**Fridays**\n- Ask.\n`, `Never do these:\n\n**Mondays**\n${MERGE}\n\n**Fridays**\n- Ask.\n${PLANT}\n`], [' Never do these:', ' **Mondays**', ' **Fridays**', `+${PLANT}`], ['Never do these:', '**Mondays**']],
  ['a line that moves from Never to Always', [`## Never\n${PLANT}\n- a\n\n## Always\n${MERGE}\n`, `## Never\n- a\n\n## Always\n${MERGE}\n${PLANT}\n`], [' ## Never', `-${PLANT}`, ' ## Always', `+${PLANT}`], []],
  ['two changes, one line above, shown once', [`Never do these:\n${PLANT}\n- a\n${MERGE}\n`, 'Never do these:\n- a\n'], [' Never do these:', `-${PLANT}`, `-${MERGE}`], []],
  ['a line above that changes too', [`Never:\n${MERGE}\n${PLANT}\n`, `Always:\n${MERGE}\n`], ['-Never:', '+Always:', `-${PLANT}`], []],
  ['a heading below another', [`# Never\n\nIt is old.\n\n## Mondays\n\n${MERGE}\n\n## Fridays\n`, `# Never\n\nIt is old.\n\n## Mondays\n\n${MERGE}\n\n## Sundays\n`], [' # Never', ' It is old.', '-## Fridays', '+## Sundays'], ['It is old.']],
  // Correct cases: what stays is not listed.
  ['another section of the same level is not named', drops(`# Shop\n\n## Mondays\n\nNever here.\n\n${MERGE}\n\n## Fridays\n\n- Ask.`), above(['# Shop', '## Fridays']), []],
  ['plain items at its own depth are not named', drops(`- a\n- b\n  - c\n${MERGE}`), above([]), []],
  ['a rule between two lines is not named', drops(`* * *\n\n${MERGE}\n\n---\n`), above([]), []],
];
const inDiff = lines => lines.filter(line => !line.startsWith('@@'));

test('break list: a changed line is shown with every line above it that may give it its meaning', async t => {
  for (const [label, [before, after], expected] of LINES_ABOVE) {
    await t.test(label, () => assert.deepEqual(inDiff(rewritten(before, after)), expected));
    // The same with Windows line ends, as MEMORY.md, and as a note that goes: there every line is shown.
    if (!before.startsWith('---')) await t.test(`${label}, CRLF`, () => assert.deepEqual(inDiff(rewritten(before.replace(/\n/g, '\r\n'), after.replace(/\n/g, '\r\n'))), expected));
    if (!before.startsWith('---') && expected.filter(line => /^[-+]/.test(line)).length === 1 && expected[expected.length - 1].startsWith('-')) await t.test(`${label}, in MEMORY.md`, () => assert.deepEqual(inDiff(indexed(before, before.trimEnd().split('\n').length)), expected));
    await t.test(`${label}, removed`, () => assert.deepEqual(removed(before, after).slice(1), before.trimEnd().split('\n').map(line => `-${line}`)));
  }
});

// What cannot be told apart for sure is named, and the walk goes on up. Each row: what stands between the heading
// "## Never" and the line that goes. Every line of it but a blank one is shown, and the heading always. A third
// field gives the lines shown instead: all down to the line that goes, where it may still be code or a comment.
const NO_HEADING = [
  ['a quote, then a rule', '> The owner said so.\n---'],
  ['a quote over two lines, then a rule', '> The owner\nsaid so.\n---'],
  ['a comment, then a rule', '<!-- from the shop -->\n---'],
  ['a link definition, then a rule', '[shop]: https://example.com\n---'],
  ['a line with a table edge, then a rule', 'Ask | wait\n---'],
  ['a bare list mark, then a rule', '-\n---'],
  ['a line of HTML, then a rule', '<b>Shop</b>\n---'],
  ['an indented paragraph, then a rule', '  It is old.\n---'],
  ['code by its indent, then a rule', '    npm run old\n---'],
  ['a # line in a comment', '<!--\n# Shop\n-->'],
  ['a # line in a comment that never closes', '<!--\n# Shop', ['<!--', '# Shop', MERGE]],
  ['a # line in HTML', '<div>\n# Shop\n</div>'],
  ['a # line in a script tag, below a blank line', '<script>\n\n# Shop\n</script>'],
  ['a # line after a fence that closes only further in', '```\n# Shop\n    ```\nnpm x\n```\n# Shop\n```', ['```', '# Shop', '    ```', 'npm x', '```', '# Shop', '```', MERGE]],
  ['a # line after a fence that a line further out may end', '  ```\nnpm x\n# Shop\n  ```\n# Shop', ['  ```', 'npm x', '# Shop', '  ```', '# Shop', MERGE]],
  ['a # line after a fence that starts in an item', '- ```\n  npm x\n# Shop', ['- ```', '  npm x', '# Shop', MERGE]],
  ['a # line after a fence that never closes', '~~~\nnpm x\n# Shop', ['~~~', 'npm x', '# Shop', '', MERGE]],
  ['a # line in code, after words in three backticks', '```npm run x``` was the old way.\n\n```\n# start the shop\nnpm start\n```'],
  ['a # with a space that does not break', '#\u00a0Shop'],
  ['a # line a few columns in', '  # Shop'],
  ['a table row with no separator row', '| Shop |'],
  ['a table whose separator has fewer cells', '| Shop | Friday |\n|---|\n| a | b |', ['| Shop | Friday |', '| a | b |']],
  ['a number that goes on with a sentence', 'The shop opened in\n1986. It is old.'],
  ['a number that goes on with a line right after an item', '- Shop\nIt opened in\n1986. It is old.'],
  ['an item as far in as code', '      - old'],
  ['an item far in, right below a quote', '- Shop\n> It is so.\n    - old'],
  ['a table that goes on with a paragraph further in', '- Shop\n\n    It is old\n| a | b |\n|---|---|\n| c | d |', ['    It is old', '| a | b |', '| c | d |']],
];

test('break list: a line that is not surely a heading, an item or a row is named, and the heading above it too', async t => {
  for (const [label, between, shown = between.split('\n').filter(Boolean)] of NO_HEADING) {
    const [before, after] = drops(`## Never\n\n${between}\n\n${MERGE}`);
    const expected = above(['## Never', ...shown]);
    for (const [name, ends] of [['', '\n'], [', CRLF', '\r\n']]) await t.test(`${label}${name}`, () => assert.deepEqual(inDiff(rewritten(before.replace(/\n/g, ends), after.replace(/\n/g, ends))), expected));
    await t.test(`${label}, in MEMORY.md`, () => assert.deepEqual(inDiff(indexed(before, before.trimEnd().split('\n').length)), expected));
  }
});

test('break list: fields, words under a list item, and the correct cases the safe rule must not stop', async t => {
  const field = (lines, line, rest = '') => rewritten(`---\nname: a\n${lines}\n${line}\n${rest}---\n${FACT}\n`, `---\nname: a\n${lines}\n${rest}---\n${FACT}\n`);
  const under = (lines, line, rest = '') => rewritten(`${lines}\n${line}\n${rest}`, `${lines}\n${rest}`);
  const gone = (lines, line) => [...lines.map(text => ` ${text}`), `-${line}`];
  const FOLDED = ['description: >-', '  Never do any of these on the shop computer:', '  merge on a Monday,'];
  const PLAIN = ['description: Rules for the shop computer.', '  Never do any of these,'];
  const table = [
    // A field: the earlier lines of the same value, and the names it stands under.
    ['a folded description', () => field(FOLDED.join('\n'), '  water the plant', 'type: user\n'), gone(FOLDED, '  water the plant')],
    ['a plain description over three lines', () => field(PLAIN.join('\n'), '  water the plant', 'type: user\n'), gone(PLAIN, '  water the plant')],
    ['a description in quotes', () => field('description: "Never do any of these,', '  water the plant"'), gone(['description: "Never do any of these,'], '  water the plant"')],
    ['a value kept as written, further in and out', () => field('rule: |\n    Never:\n  - merge', '  - water'), gone(['rule: |', '    Never:', '  - merge'], '  - water')],
    ['a value that starts on the next line', () => field('rule:\n  Never do any of these,', '  water the plant'), gone(['rule:', '  Never do any of these,'], '  water the plant')],
    ['a value inside another field', () => field('shop:\n  day: Friday\n  rule: |\n    Never:', '    water'), gone(['shop:', '  rule: |', '    Never:'], '    water')],
    ['a list entry over two lines', () => field('never:\n  - merge\n  - water the plant', '    on a Friday'), gone(['never:', '  - water the plant'], '    on a Friday')],
    ['frontmatter with a comment is read as text, whole', () => rewritten(`---\nname: a\n# Never\nrule: x\n---\n${MERGE}\n`, `---\nname: a\n# Never\n---\n${MERGE}\n`).slice(0, 6), ['@@ b.md line 1 @@', ' ---', ' name: a', ' # Never', '-rule: x', '@@ 2 lines below stay @@']],
    ['a description that changes with the body is whole', () => rewritten(`---\n${FOLDED.join('\n')}\n  water\n---\n- a\n`, `---\n${FOLDED.join('\n')}\n  push\n---\n- b\n`), [...FOLDED.map(line => ` ${line}`), '-  water', '+  push', '-- a', '+- b']],
    ['a sibling field is not named', () => field('shop:\n  day: Friday', '  rule: x'), gone(['shop:'], '  rule: x')],
    ['a field beside a long one is not under it', () => field(FOLDED.join('\n'), 'type: user'), ['-type: user']],
    // What may be a heading above the heading of the line's own section.
    ['a # line a few columns in, then words above dashes', () => under('### Never\n\n  # Shop\nIt is old.\n---\n## Fridays', PLANT), gone(['  # Shop', 'It is old.', '---', '## Fridays'], PLANT)],
    ['words above a line of = right below an item that is a heading', () => under('### Never\n\n1. # Shop\nIt is old.\n===\n## Fridays', PLANT), gone(['1. # Shop', 'It is old.', '===', '## Fridays'], PLANT)],
    ['a # line a few columns in, in a section that ended', () => under('## Shop\n  # Never\nIt is old.\n## Fridays', PLANT), gone(['  # Never', 'It is old.', '## Fridays'], PLANT)],
    ['an underlined heading that starts above an item far in', () => under('### Never\n\nThe shop:\n    1986. It is old\n---\n### Fridays', PLANT), gone(['The shop:', '    1986. It is old', '### Fridays'], PLANT)],
    ['an underlined heading that starts with a table edge', () => under('### Never\n\n| Shop |\nIt is old\n---\n### Fridays', PLANT), gone(['| Shop |', 'It is old', '---', '### Fridays'], PLANT)],
    ['a fence that never closes, itself, below a list', () => under('## Never\n- a\n- b', '```', 'npm x\n'), gone(['## Never'], '```')],
    // A line that may go on with what is right above it, or be code.
    ['code right below what may be a heading', () => under('- Never\n\nIt is old:\n  # Shop', '    npm x'), gone(['- Never', 'It is old:', '  # Shop'], '    npm x')],
    ['words below a bare list mark', () => under('- Never\n\n-', '  water'), gone(['- Never', '-'], '  water')],
    // Words under a list item, whatever they are.
    ['a command under an item', () => under('- Never\n\n  ```\n  npm x', '  npm y', '  ```\n'), gone(['- Never', '  ```', '  npm x'], '  npm y')],
    ['a table row under an item', () => under('- Never\n\n  | a | b |\n  |---|---|\n  | x | y |', '  | w | z |'), gone(['- Never', '  | a | b |'], '  | w | z |')],
    ['a quote under an item', () => under('- Never\n  > merge', '  > water'), gone(['- Never', '  > merge'], '  > water')],
    ['a line that changes together with its parent item', () => rewritten('- Never\n  - water\n', '- Always\n  - water now\n'), ['-- Never', '-  - water', '+- Always', '+  - water now']],
    ['only blank lines come in', () => rewritten('## Never\n- a\n- b\n', '## Never\n\n- a\n- b\n'), [' ## Never', '+']],
    ['only blank lines go', () => rewritten('- a\n\n- b\n', '- a\n- b\n'), ['-']],
    // Correct cases: what is surely a heading, an item or a row still leaves its section, list or table.
    ...[
      ['a heading', '## Shop'],
      ['a heading that closes with marks', '## Shop ##'],
      ['an underlined heading', 'The shop\non Fridays\n---'],
      ['a heading underlined twice', 'The shop\n==='],
    ].map(([label, head]) => [`${label} still ends the section above`, () => under(`## Never\n\n${MERGE}\n\n${head}\n`, PLANT), gone(head.split('\n'), PLANT)]),
    ...[
      ['a closed comment', '<!--\n### a\n-->'],
      ['closed HTML', '<div>\n### a\n</div>'],
      ['closed code', '```\n# a\n```'],
      ['closed code in an item', '- a\n\n  ```\n  # a\n  ```'],
      ['a comment on one line', 'It is <!-- old --> here.'],
    ].map(([label, text]) => [`${label} does not reach the heading below it`, () => under(`## Never\n\n${text}\n\n## Shop\n`, PLANT), gone(['## Shop'], PLANT)]),
    ['the numbers of one list are not named', () => under('1. a\n2. b\n3. c', '4. d'), ['-4. d']],
    ['items with words in code are not named', () => under('- run `a | b`\n- run ```c``` now', PLANT), [`-${PLANT}`]],
    ['the rows of a whole table are not named', () => under('| a | b |\n|---|---|\n| c | d |\n| e | f |', '| g | h |'), gone(['| a | b |'], '| g | h |')],
    ['a table without outer edges is whole', () => under('Rule | What\n--- | ---\nNever | merge', 'Never | water'), gone(['Rule | What', '--- | ---', 'Never | merge'], 'Never | water')],
    // The reason of the list uses the same rule.
    ['a reason: a quote, then a rule', () => reason(`## Never\n\n> The owner said so.\n---\n\n${FACT}`), `\`c.md\` already says, below "## Never", "> The owner said so.", "---": "${FACT}"`],
    ['a reason: a comment, then a rule', () => reason(`## Never\n\n<!-- old -->\n---\n\n${FACT}`), `\`c.md\` already says, below "## Never", "\\<!-- old -->", "---": "${FACT}"`],
    ['a reason: a plain sentence and code that closes name nothing', () => reason(`It is so.\n\n~~~\n# a\n~~~\n\n${FACT}`), `\`c.md\` already says: "${FACT}"`],
  ];
  for (const [label, act, expected] of table) await t.test(label, sub => { const found = act(sub); assert.deepEqual(Array.isArray(found) && !expected[0].startsWith('@@') ? inDiff(found) : found, expected); });
});

// Counted in processor time, so a busy computer does not fail it. An earlier version needed 3 to 9
// seconds for one paragraph of 1,500 lines of which one changed; now it is under a tenth of a second.
test('a long text is shown in seconds, when one line of it changes and when every line does', () => {
  const texts = { 'one paragraph': [1500, i => `line ${i} of it`], 'one list': [1500, i => `- item ${i}`], 'a comment that never closes': [700, i => (i ? `- item ${i}` : '<!-- old')] };
  for (const [label, [length, line]] of Object.entries(texts)) {
    const text = changes => `${Array.from({ length }, (_, i) => `${line(i)}${i && changes(i) ? ' now' : ''}`).join('\n')}\n`;
    for (const [changes, marked, limit] of [[i => i === length - 2, 2, 1.5], [() => true, 2 * (length - 1), 6]]) {
      const from = process.cpuUsage();
      const lines = inDiff(rewritten(text(() => false), text(changes)));
      const { user, system } = process.cpuUsage(from);
      assert.equal(lines.filter(shown => /^[-+]/.test(shown)).length, marked, label);
      assert.ok((user + system) / 1e6 < limit, `${label}, ${marked} lines: ${(user + system) / 1e6} s`);
    }
  }
});

test('break list: a removed note is shown whole whatever the other note says, the counts are right, and the reason names the lines above its quote', async t => {
  const X = 'Water the plant on a Friday evening.';
  const fields = 'name: b\ndescription: Things never to do in the shop\nmetadata:\n  type: project';
  const own = (text, cover) => removed(text, cover).slice(1).map(line => line.slice(1)).join('\n');
  const table = [
    // The seven inputs of the third review. Each time the last line and its "Never" were not both shown.
    ...[
      ['two groups', `Never do these:\n\n**Mondays**\n- Merge.\n\n**Fridays**\n- Ask.\n- ${X}`, 'Never do these:\n\n**Mondays**\n- Merge.\n\n**Fridays**\n- Ask.'],
      ['a sub-heading', `Never do these:\n\n### Fridays\n\n- Ask.\n- ${X}`, 'Never do these:\n\n### Fridays\n\n- Ask.'],
      ['two paragraphs', `Never do these.\n\nMerge the branch before the card is answered by the owner.\n\n${X}`, 'Never do these.\n\nMerge the branch before the card is answered by the owner.'],
      ['the opposite, a sub-heading', `Never do these:\n\n### Fridays\n\n- ${X}`, `Always do these:\n\n### Fridays\n\n- ${X}`],
      ['the opposite, two groups', `Never do these:\n\n**Mondays**\n- Merge.\n\n**Fridays**\n- ${X}`, `Always do these:\n\n**Mondays**\n- Ask.\n\n**Fridays**\n- ${X}`],
      ['a quoted opening line in the note that stays', `- ${X}`, `> Never do these:\n\n- ${X}`],
    ].map(([label, goes, stays]) => [`removed: ${label}`, () => own(goes, stays), goes]),
    ['a rewrite: two groups', () => rewritten(`Never do these:\n\n**Mondays**\n- Merge.\n\n**Fridays**\n- Ask.\n- ${X}\n`, 'Never do these:\n\n**Mondays**\n- Merge.\n\n**Fridays**\n- Ask.\n'), ['@@ b.md line 1 @@', ' Never do these:', ' **Mondays**', '@@ b.md line 6 @@', ' **Fridays**', '@@ b.md line 8 @@', `-- ${X}`]],
    // Every line of a removed note.
    ['an exact repeat', () => own(`${FACT}\n\n- ${PORT}`, `${FACT}\n\n- ${PORT}`), `${FACT}\n\n- ${PORT}`],
    ['the same words the other way round', () => own(FACT, `It is not so that ${FACT}`), FACT],
    ['fields, a hidden comment and a closing fence', () => own('---\nname: a\nnever:\n---\n<!-- a secret habit -->\n```\nnpm x\n```\n', FACT), '---\nname: a\nnever:\n---\n<!-- a secret habit -->\n```\nnpm x\n```'],
    ['a character that does not show', () => own(`a${String.fromCodePoint(0x200b)}b`, FACT), 'a\\u{200b}b'],
    // What is counted, and the description.
    ['the lines between and below a change', () => rewritten(`## A\n${MERGE}\n- a\n- b\n- c\n${PLANT}\n- d\n`, `## A\n- a\n- b\n- c\n- d\n`), ['@@ b.md line 1 @@', ' ## A', `-${MERGE}`, '@@ b.md line 6, after 3 lines that stay @@', `-${PLANT}`, '@@ 1 line below stays @@']],
    ['a changed title names no line below it', () => rewritten(`## Never\n${PLANT}\n${MERGE}\n`, `## Always\n${PLANT}\n${MERGE}\n`), ['@@ b.md line 1 @@', '-## Never', '+## Always', '@@ 2 lines below stay @@']],
    ['a line that comes in on top', () => rewritten(`${PLANT}\n`, `Never:\n${PLANT}\n`), ['@@ b.md new line 1 @@', '+Never:', '@@ 1 line below stays @@']],
    ['the description, once, when a line of the body changes', () => rewritten(`---\n${fields}\n---\n${MERGE}\n- a\n${PLANT}\n`, `---\n${fields}\n---\n- a\n`), ['@@ b.md, described as "Things never to do in the shop" @@', '@@ b.md line 7 @@', `-${MERGE}`, '@@ b.md line 9, after 1 line that stays @@', `-${PLANT}`]],
    ['a description over two lines, in quotes', () => rewritten(`---\nname: b\ndescription: 'Things never\n  to do'\ntype: user\n---\n${MERGE}\n`, `---\nname: b\ndescription: 'Things never\n  to do'\ntype: user\n---\n- a\n`)[0], '@@ b.md, described as "Things never to do" @@'],
    ['no description when only a field changes', () => rewritten(`---\n${fields}\n---\n${MERGE}\n`, `---\n${fields.replace('project', 'user')}\n---\n${MERGE}\n`), ['@@ b.md line 4 @@', ' metadata:', '-  type: project', '+  type: user', '@@ 2 lines below stay @@']],
    ['a changed description is in the diff', () => rewritten(`---\n${fields}\n---\n${MERGE}\n`, `---\n${fields.replace('never', 'always')}\n---\n- a\n`).filter(line => /described|description/.test(line)), ['-description: Things never to do in the shop', '+description: Things always to do in the shop']],
    ['a line above that would close the block', () => rewritten('```\na\n```\n- b\n- c\n', '```\na\n```\n- b\n'), ['@@ b.md line 1 @@', ' ```', ' a', ' ```', '@@ b.md line 5 @@', '-- c']],
    ['a MEMORY.md with two equal lines, the second goes', () => indexed(`## A\n${PLANT}\n## Never\n${PLANT}\n- a\n`, 4), ['@@ MEMORY.md line 3 @@', ' ## Never', `-${PLANT}`, '@@ 1 line below stays @@']],
    ['a MEMORY.md heading goes, its lines stay', () => indexed(`## Never\n${PLANT}\n`, 1), ['@@ MEMORY.md line 1 @@', '-## Never', '@@ 1 line below stays @@']],
    // The reason: headings, lines that open what follows and the items the quote is indented under.
    ['a reason: a heading and two groups', () => reason(`## Never\n\n**Mondays**\n- a\n\nOn Fridays:\n- ${FACT}`, `On Fridays: ${FACT}`.slice(12)), `\`c.md\` already says, below "## Never", "**Mondays**", "On Fridays:": "${FACT}"`],
    ['a reason: a quoted opening line', () => reason(`> Never do these:\n\n${FACT}`), `\`c.md\` already says, below "> Never do these:": "${FACT}"`],
    ['a reason: the items above by indent, not the ones beside', () => reason(`- Always\n  - a\n- Never\n  - On Fridays\n    - ${FACT}`), `\`c.md\` already says, below "- Never", "- On Fridays": "${FACT}"`],
    ['a reason: a list that ended names nothing', () => reason(`- Never\n\nSo it is.\n\n${FACT}`), `\`c.md\` already says: "${FACT}"`],
    ['a reason: the place in the body, not in the description', () => reason(`---\nname: c\ndescription: ${FACT}\n---\n## Never\n\n${FACT}`), `\`c.md\` already says, below "## Never": "${FACT}"`],
    ['a reason: both places of a quote', () => reason(`## Always\n\n${FACT}\n\n## Never\n\n${FACT}`), `\`c.md\` already says, below "## Always", "## Never": "${FACT}"`],
    ['a reason: a plain sentence above is not named', () => reason(`Never do these.\n\n${FACT}`), `\`c.md\` already says: "${FACT}"`],
  ];
  for (const [label, act, expected] of table) await t.test(label, sub => assert.deepEqual(act(sub), expected));
});
