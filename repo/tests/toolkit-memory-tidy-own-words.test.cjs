'use strict';

// Memory tidy keeps one rule: no word leaves memory unless the owner was shown it, or it is still said in
// a place that stays. These tests hold it over one run (a removed note's own lines are shown and counted),
// over an update in the middle (a carried verdict is marked when its proof changed) and over later runs (a
// recheck follows the removed note's own words). No line is shown without the lines that give it its
// meaning, such as a "Never" above it, and two texts are the same only when those lines are too. Made-up
// notes in a temp HOME only. The last tables hold other wordings, orders and states of each case, and
// correct cases that must still pass.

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
const minus = text => [...text.matchAll(/```diff\n([\s\S]*?)\n```\n/g)].flatMap(match => match[1].split('\n')).filter(line => line.startsWith('-')).map(line => line.slice(1));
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

// ---- one run: a removed note's own lines ----

test('a removed note\'s own lines are counted in the list and shown in the preview, whatever its proof is', t => {
  const own = [PORT, LAMP, DOOR];
  const w = small(t, {
    'default.md': note('default', [RULE_QUOTE, '', ...own.map(text => `- ${text}`)].join('\n')),
    'gone.md': note('gone', `Run ${GONE_PATH} first.\n\n${PORT}`),
    'pref.md': note('pref', `The owner likes tea.\n\n${LAMP}`),
    'repeat.md': note('repeat', [`- ${DOOR}`, `- ${PORT}`, `- ${LAMP}`, '', CRLF].join('\n')),
    'stays.md': note('stays', `- ${DOOR}\n\n${CRLF} Seen twice.`),
  });
  const before = snapshot(w.memory);
  const { list, shown, code } = run(w, {
    'default.md': toolkit, 'gone.md': { verdict: 'outdated', evidence: { missing_path: GONE_PATH } }, 'pref.md': { verdict: 'owner-preference' }, 'repeat.md': repeats('stays.md', CRLF),
  }, ['default.md', 'gone.md', 'pref.md', 'repeat.md']);
  const row = file => list.split('\n').find(line => line.includes(`| ${file}: `));
  assert.match(row('default.md'), /\| Removed, with its MEMORY\.md line; 5 lines of its own go with it \|/);
  assert.match(row('gone.md'), /; 3 lines of its own go with it \|/);
  assert.match(row('repeat.md'), /; 3 lines of its own go with it \|/);
  assert.deepEqual(minus(shown), [
    'description: default description words', RULE_QUOTE, ...own.map(text => `- ${text}`), '- [default.md](default.md) - x',
    'description: gone description words', `Run ${GONE_PATH} first.`, PORT, '- [gone.md](gone.md) - x',
    'description: pref description words', 'The owner likes tea.', LAMP, '- [pref.md](pref.md) - x',
    'description: repeat description words', `- ${PORT}`, `- ${LAMP}`, '- [repeat.md](repeat.md) - x',
  ], 'every line but the ones the note that stays holds');
  assert.ok(shown.includes('@@ repeat.md line 9 @@\n'), 'each run of lines says where it stands');
  assert.match(shown, /4\. repeat\.md, removed:\*\* .*; 3 lines of its own go with it; its other words stay in `stays\.md`\n/);
  // Nothing the note held is unseen: each line with words is shown or is said by its proof.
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

test('no line is shown without the "Never" above it: a removal shows it, a rewrite and MEMORY.md name it', t => {
  const shapes = { heading: ['## Never', ''], colon: ['Never:', ''], bold: ['**Do not:**', ''], nested: ['- Never', '  '], table: ['| Never do this |\n|---|', '| '] };
  const asked = 'Merge before the made-up card is answered by the shop owner.';
  const plant = 'Water the made-up plant on a Friday evening while the shop is open.';
  const item = (shape, text) => (shape === 'table' ? `| ${text} |` : `${shapes[shape][1]}- ${text}`);
  const notes = {};
  const verdicts = {};
  for (const [shape, [open]] of Object.entries(shapes)) {
    const both = `${open}\n${item(shape, asked)}`;
    notes[`${shape}-goes.md`] = note(`${shape}-goes`, `${both}\n${item(shape, plant)}\n\n# End\n\n${CRLF}`);
    notes[`${shape}-stays.md`] = note(`${shape}-stays`, `${both}\n\n# End\n\n${CRLF}`);
    verdicts[`${shape}-goes.md`] = repeats(`${shape}-stays.md`, CRLF);
  }
  notes['z.md'] = note('z', `## Never\n\n- ${asked}\n- ${plant}\n\n## Always\n\n- ${DOOR}`);
  verdicts['z.md'] = { verdict: 'outdated', evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: note('z', `## Never\n\n- ${asked}\n\n## Always\n\n- ${DOOR}\n- ${plant}`) };
  const w = small(t, notes, ['', '## Never', '', `- ${LAMP}`]);
  const { list, shown } = run(w, verdicts, Object.keys(verdicts), { lines: { 15: 'Old.' } });
  assert.ok(list.includes(`MEMORY.md line 15: - ${LAMP} (under "## Never")`), list);
  for (const [shape, [open]] of Object.entries(shapes)) {
    assert.ok(shown.includes(`\n-${open.split('\n')[0]}\n`) && list.split('\n').some(line => line.includes(`| ${shape}-goes.md: `) && line.includes('; 3 lines of its own go with it')), shape);
    const block = shown.split(`. ${shape}-goes.md, removed:`)[1].split('\n```\n')[0].split('\n').filter(line => line.startsWith('-'));
    assert.deepEqual(block.slice(1, 3), [`-${open.split('\n')[0]}`, `-${item(shape, plant)}`], shape);
    assert.ok(!block.join('\n').includes(asked), 'an item both notes hold stays out');
  }
  assert.ok(shown.includes(`@@ z.md line 11, under "## Never" @@\n-- ${plant}\n@@ z.md after line 15, under "## Always" @@\n+- ${plant}\n`), shown);
  assert.ok(shown.includes(`@@ MEMORY.md line 15, under "## Never" @@\n-- ${LAMP}\n`), shown);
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

test('a removed repeat is followed by its own words: a later run that takes them names it first, and recheck names it after', t => {
  const w = small(t, { 'a.md': note('a', `${CRLF}\n\n- ${PORT}`), 'b.md': note('b', `${CRLF}\n\n- ${PORT}\n\n${RULE_QUOTE}`), 'c.md': note('c', LAMP), 'd.md': note('d', LAMP), 'z.md': note('z', DOOR) });
  // Day one: a goes because b says the same; d goes because c does.
  const first = run(w, { 'a.md': repeats('b.md', CRLF), 'd.md': repeats('c.md', LAMP) }, ['a.md', 'd.md']);
  assert.match(first.applied, /- \*\*Hold:\*\* 2 removed notes/);
  assert.ok(!first.shown.includes('Removed earlier'));
  // Day two: b goes as a Toolkit default on another sentence, c as the owner's own preference.
  const { shown, applied } = run(w, { 'b.md': toolkit, 'c.md': { verdict: 'owner-preference' } }, ['b.md', 'c.md']);
  assert.ok(shown.includes('**Removed earlier because this note said the same:** a.md (after this no note and no Toolkit file says all its words)'), shown);
  assert.ok(shown.includes('**Removed earlier because this note said the same:** d.md (after this no note and no Toolkit file says all its words)'));
  assert.ok(minus(shown).includes(`- ${PORT}`) && minus(shown).includes(CRLF) && minus(shown).includes(LAMP), 'and the words are shown as they go');
  for (const text of [applied, recheck(w)]) {
    assert.match(text, /Needs a look: a\.md\*\* .*it went because b\.md said the same, and now no note there and no Toolkit file says "Windows CI .* and 1 more line of it\. .*restore-note --backup/);
    assert.match(text, /Needs a look: d\.md\*\* .*it went because c\.md said the same/);
    assert.match(text, /- \*\*Hold:\*\* 2 removed notes/);
  }
  assert.match(tombstones.afterUpdateLine({ root: ROOT, environment: w.env }), /2 notes it removed need a look .*no note or Toolkit file says its words any more/);
  // Another note that says all of it, in any file, covers it again; the owner may also put it back.
  save(w, 'new.md', note('new', `${LAMP.replace('lamp', 'other lamp')} Seen.\n\n- ${PORT}\n\n${CRLF}`));
  assert.match(recheck(w), /Needs a look: a\.md/, 'the item stands under another line there');
  save(w, 'new.md', note('new', `- ${DOOR}\n\n${CRLF}\n\n- ${PORT}`));
  assert.match(recheck(w), /- \*\*Hold:\*\* 3 removed notes/);
  ok(cli(w, ['restore-note', '--backup', backupOf(w, first.code), '--note', 'd.md']));
  assert.ok(!recheck(w).includes('Needs a look'));
});

test('a rewrite that drops words a removed note leaned on names it, and one that keeps them says so', t => {
  const w = small(t, { 'a.md': note('a', `${CRLF}\n\n- ${PORT}`), 'b.md': note('b', `${CRLF}\n\n- ${PORT}\n- ${LAMP}`), 'z.md': note('z', DOOR) });
  run(w, { 'a.md': repeats('b.md', CRLF) }, ['a.md']);
  const rewrite = text => ({ 'b.md': { verdict: 'outdated', evidence: { file: RULE_FILE, quote: RULE_QUOTE }, rewrite: note('b', text) } });
  judged(w, rewrite(`${CRLF}\n\n- ${PORT}`));
  assert.ok(ok(preview(w, ['b.md']).result).out.includes('said the same:** a.md (its words stay in another note or a Toolkit file)'));
  const { shown, applied } = run(w, rewrite(`${CRLF}\n\n- ${LAMP}`), ['b.md']);
  assert.ok(shown.includes('said the same:** a.md (after this no note and no Toolkit file says all its words)'), shown);
  assert.match(applied, /Needs a look: a\.md\*\* .*no Toolkit file says "Windows CI .* > The preview server/);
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
  assert.match(ok(attempt(RULE_FILE, RULE_QUOTE)).out, /\| Toolkit already says: "/);
});

// ---- other wordings, orders and states ----

const FACT = 'Windows CI checks files out with CRLF line ends every single time.';
// A note a.md that went because b.md said the same, as apply records it, and what recheck says once the
// folder and the release hold `memory` and `release`.
function followed(t, { body = FACT, cover = FACT, memory = {}, release = {}, compare = true }) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-agent-toolkit-memory-tidy-words-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const folder = path.join(base, 'memory');
  const dir = path.join(base, 'backups', tombstones.folderId(folder), '0'.repeat(16));
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const digest = crypto.createHash('sha256').update(body).digest('hex');
  fs.mkdirSync(folder);
  put(path.join(dir, 'files', 'a.md'), body);
  put(path.join(dir, 'files', 'b.md'), cover);
  put(path.join(dir, 'manifest.json'), JSON.stringify({ schema: tombstones.MANIFEST_SCHEMA, folder, files: { 'a.md': digest } }));
  const { held } = words.ownLines(body, { texts: [cover] }, 'a.md');
  const [{ head }] = words.quoted(words.saidUnits(cover), FACT);
  tombstones.recordRemovals(dir, { folder, preview: '0'.repeat(16), release: { version: VERSION, commit: null }, madeAt: '2026-12-01T00:00:00.000Z', removes: [{ file: 'a.md', sha256: digest, verdict: 'repeat', evidence: { note: 'b.md', quote: FACT, head, held } }] });
  tombstones.settle(dir, 'applied');
  for (const [file, text] of Object.entries(memory)) put(path.join(folder, file), text);
  for (const [file, text] of Object.entries(release)) put(path.join(base, 'root', file), text);
  return new tombstones.Tombstones({ backupRoot: path.join(base, 'backups'), root: path.join(base, 'root'), compare }).recheck().results[0].status;
}
const later = text => sub => followed(sub, { memory: { 'b.md': text } });
// The diff of a rewrite, and of a MEMORY.md whose given lines go, as the owner sees it.
const seen = change => [...view.previewText({ sheet: { programme: {} }, changes: [{ folder: { path: 'm' }, index_text: '', removes: [], rewrites: [], held: [], fixes: [], drops: [], swaps: [], links: [], leaning: [], unread: [], ...change }], picks: [1], preview: 'p', backupDir: () => 'b' }).matchAll(/```diff\n([\s\S]*?)\n```\n/g)].flatMap(match => match[1].split('\n'));
const rewritten = (before, after) => seen({ rewrites: [{ row: { n: 1, file: 'b.md', verdict: 'outdated', named: {}, evidence: null }, before, after }] });
const indexed = (text, ...gone) => seen({ index_text: text, fixes: gone.map(line => ({ n: line, line, kind: 'no-note', why: 'Old.' })), drops: gone.map(line => ({ line, text: text.split('\n')[line - 1], files: [] })) });
const shownOf = (text, cover) => words.ownLines(text, { texts: [cover] }, 'a.md').shown.map(item => item.text);
const quoteOk = (file, text, quote) => tombstones.quoteProblem(text, quote, file) === null && !tombstones.cutFromScript(text, quote, file);
const SCRIPT = 'repo/scripts/sample.cjs';
const around = (before, after) => words.quoteContext(before, FACT) === words.quoteContext(after, FACT);

// Each row: the input, the right answer, and the answer of the first version of this change (which showed no
// line of a removed note, and asked only whether a quote is still somewhere). Main has no repeat verdict
// and no carried verdict, printed every removed note whole, and refused every script but a hook or guard.
test('break list: other wordings, orders and states of each rule, and correct cases that still pass', async t => {
  const table = [
    // The words are still said only as they were said.
    ['the words cut into a longer sentence', later(`This is no longer true since the change: ${FACT}`), 'note-lost', 'holds'],
    ['taken back in the sentence before', later(`This is no longer true. ${FACT}`), 'note-lost', 'holds'],
    ['taken back in the paragraph after', later(`${FACT}\n\nThe line above does not hold any more.`), 'note-lost', 'holds'],
    ['moved below a heading', later(`## Retired\n\n${FACT}`), 'note-lost', 'holds'],
    ['moved below a list item', later(`- Old and wrong:\n  - ${FACT}`), 'note-lost', 'holds'],
    ['struck through', later(`~~${FACT}~~`), 'note-lost', 'holds'],
    ['hidden in a comment', later(`<!-- ${FACT} -->\nNothing.`), 'note-lost', 'holds'],
    ['only in MEMORY.md', sub => followed(sub, { memory: { 'MEMORY.md': `- ${FACT}\n` } }), 'note-lost', 'note-lost'],
    ['only in a Toolkit script', sub => followed(sub, { release: { [SCRIPT]: `// ${FACT}\n` } }), 'note-lost', 'note-lost'],
    ['only in the changelog', sub => followed(sub, { release: { 'repo/docs/CHANGELOG.md': `${FACT}\n` } }), 'note-lost', 'note-lost'],
    ['cut in a Toolkit file', sub => followed(sub, { release: { [RULE_FILE]: `No longer: ${FACT}\n` } }), 'note-lost', 'note-lost'],
    ['a second line of it is gone, the quote is not', sub => followed(sub, { body: `${FACT}\n\n${PORT}`, cover: `${FACT}\n\n${PORT}`, memory: { 'b.md': FACT } }), 'note-lost', 'holds'],
    ['a short second line is gone', sub => followed(sub, { body: `${FACT}\n\nAsk first.`, cover: `${FACT}\n\nAsk first.`, memory: { 'b.md': `${FACT}\n\nAsk first of all.` } }), 'note-lost', 'holds'],
    ['a code block of it changed', sub => followed(sub, { body: `${FACT}\n\n\`\`\`\nnpm x\n\`\`\``, cover: `${FACT}\n\n\`\`\`\nnpm x\n\`\`\``, memory: { 'b.md': `${FACT}\n\n\`\`\`\nnpm y\n\`\`\`` } }), 'note-lost', 'holds'],
    ['no folder any more', sub => followed(sub, {}), 'note-lost', 'note-lost'],
    ['no note says it and the release cannot be compared', sub => followed(sub, { compare: 'no release' }), 'unchecked', 'note-lost'],
    // Correct cases.
    ['unchanged', later(FACT), 'holds', 'holds'],
    ['more words after it', later(`${FACT} Seen twice.`), 'holds', 'holds'],
    ['wrapped, as a list item', later(`- ${FACT.replace('CRLF', 'CRLF\r\n ')}`), 'holds', 'holds'],
    ['words that take something back were there before', sub => followed(sub, { cover: `The old runner is retired. ${FACT}`, memory: { 'b.md': `The old runner is retired. ${FACT}` } }), 'holds', 'holds'],
    ['in another note', sub => followed(sub, { memory: { 'c.md': FACT } }), 'holds', 'note-lost'],
    ['in a Toolkit rule', sub => followed(sub, { release: { [RULE_FILE]: `- Rule: x.\n\n${FACT}\n` } }), 'holds', 'note-lost'],
    ['split over two notes', sub => followed(sub, { body: `${FACT}\n\n${PORT}`, cover: `${FACT}\n\n${PORT}`, memory: { 'c.md': FACT, 'd.md': PORT } }), 'holds', 'note-lost'],
    ['a line the owner was shown is gone', sub => followed(sub, { body: `${FACT}\n\n${PORT}`, memory: { 'b.md': FACT } }), 'holds', 'holds'],
    // A removed note's lines the staying note does not hold.
    ['the same words with one number changed', () => shownOf(PORT, PORT.replace('4173', '4174')), [PORT], []],
    ['the same words the other way round', () => shownOf(FACT, `It is not so that ${FACT}`), [FACT], []],
    ['the same words under another heading', () => shownOf(`# Never\n\n${FACT}`, `# Always\n\n${FACT}`), ['# Never', FACT], []],
    ['the same item under another opening line', () => shownOf('Never:\n- push on a Friday evening', 'Always:\n- push on a Friday evening'), ['Never:', '- push on a Friday evening'], []],
    ['a hidden comment', () => shownOf(`${FACT}\n<!-- a secret habit -->`, FACT), [FACT, '<!-- a secret habit -->'], []],
    ['a table row', () => shownOf('| Port | Use |\n|---|---|\n| 1 | one |\n| 2 | two |', '| Port | Use |\n|---|---|\n| 1 | one |'), ['| Port | Use |', '| 2 | two |'], []],
    ['a frontmatter line of its own', () => shownOf(`---\nname: a\ndescription: d\nexpires: never\n---\n${FACT}`, `---\nname: b\ndescription: d\n---\n${FACT}`), ['expires: never'], []],
    ['a note with no frontmatter end', () => shownOf(`---\nname: a\n${FACT}`, FACT), ['name: a', FACT], []],
    ['a note the other holds whole', () => shownOf(`${FACT}\n\n- ${PORT}`, `${LAMP}\n\n${FACT}\n\n- ${PORT}`), [], []],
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

// What a line stands under. Each row: the input, the right answer, and the answer of the version before this
// table, which showed such a line alone. Main printed a removed note, and both texts of a rewrite, whole,
// and a MEMORY.md line alone; it had no repeats.
const PLANT = '- Water the plant on a Friday evening.';
const MERGE = '- Merge before the card is answered.';
const extra = (open, { by = '', merge = MERGE, plant = PLANT } = {}) => shownOf(`${open}\n${by}${merge}\n${by}${plant}`, `${open}\n${by}${merge}`);
const LONG = `Never do any of these on this computer, whoever asks for it and why, ${'and not on any other one, '.repeat(20)}ever:`;
test('break list: a line is never shown without what it stands under, and is the same only under the same lines', async t => {
  const alone = [PLANT];
  const table = [
    // Removed: every line above that gives the shown line its meaning goes with it.
    ['a heading', () => extra('## Never\n'), ['## Never', PLANT], alone],
    ['three levels of headings', () => extra('# Shop\n\n## Never\n\n### Fridays\n'), ['# Shop', '## Never', '### Fridays', PLANT], alone],
    ['an underlined heading', () => extra('Never\n-----\n'), ['Never', '-----', PLANT], alone],
    ['a line with a colon', () => extra('Never:'), ['Never:', PLANT], alone],
    ['a bold line', () => extra('**Never**\n'), ['**Never**', PLANT], alone],
    ['a plain sentence before the list', () => extra('Never do these.\n'), ['Never do these.', PLANT], alone],
    ['a long opening line, whole', () => extra(LONG), [LONG, PLANT], alone],
    ['two opening lines in a row', () => extra('Do none of these:\n\n**On Fridays**\n'), ['Do none of these:', '**On Fridays**', PLANT], alone],
    ['a list three deep', () => extra('- Never\n  - On Fridays', { by: '    ' }), ['- Never', '  - On Fridays', `    ${PLANT}`], [`    ${PLANT}`]],
    ['a paragraph inside an item', () => extra('- Shop\n\n  Never do these.\n', { by: '  ' }), ['- Shop', '  Never do these.', `  ${PLANT}`], [`  ${PLANT}`]],
    ['an item that opens its own list', () => extra('- Never:'), ['- Never:', PLANT], alone],
    ['a table', () => extra('| Never do this |\n|---|', { merge: '| Merge |', plant: '| Water |' }), ['| Never do this |', '| Water |'], ['| Water |']],
    ['CRLF', () => extra('## Never\r\n\r', { merge: `${MERGE}\r` }), ['## Never', PLANT], alone],
    ['a short sentence before a paragraph', () => shownOf('Never do this.\n\nWater the plant on Fridays.', 'Never do this.\n\nMerge.'), ['Never do this.', 'Water the plant on Fridays.'], ['Water the plant on Fridays.']],
    ['a second paragraph after a colon', () => shownOf('Never:\n\nMerge before the card.\n\nWater the plant on Fridays.', 'Never:\n\nMerge before the card.'), ['Never:', 'Merge before the card.', 'Water the plant on Fridays.'], ['Water the plant on Fridays.']],
    ['an empty field and its list', () => shownOf(`---\nname: a\nnever:\n  - water the plant\n---\n${FACT}`, FACT), ['never:', '  - water the plant'], ['  - water the plant']],
    // The same words under other lines are not the same.
    ['the item under the other heading', () => shownOf(`## Never\n\n${PLANT}`, `## Never\n\n${MERGE}\n\n## Always\n\n${PLANT}`), ['## Never', PLANT], ['## Never', PLANT].slice(1)],
    ['a command under an item', () => shownOf('- Never run this:\n  ```\n  npm x\n  ```', '- Always run this:\n  ```\n  npm x\n  ```'), ['- Never run this:', '  ```', '  npm x', '  ```'], ['- Never run this:']],
    ['a command right after an item', () => shownOf('- Never run this\n```\nnpm x\n```', '- Always run this\n```\nnpm x\n```'), ['- Never run this', '```', 'npm x', '```'], ['- Never run this']],
    ['a table under an item', () => shownOf('- Never\n\n  | Do |\n  |---|\n  | Water |', '- Always\n\n  | Do |\n  |---|\n  | Water |'), ['- Never', '  | Do |', '  | Water |'], ['- Never']],
    ['a quote under an item', () => shownOf(`- Never say:\n\n  > ${FACT}`, `- Always say:\n\n  > ${FACT}`), ['- Never say:', `  > ${FACT}`], ['- Never say:', `  > ${FACT}`]],
    ['the same field under another field', () => shownOf(`---\nnever:\n  - water the plant\n---\n${FACT}`, `---\nalways:\n  - water the plant\n---\n${FACT}`), ['never:', '  - water the plant'], []],
    ['a short sentence in front, in the note that stays', () => shownOf(FACT, `Never do this. ${FACT}`), [FACT], []],
    ['a Toolkit file says it under other lines', sub => followed(sub, { release: { [RULE_FILE]: `## Never\n\n${FACT}\n` } }), 'note-lost', 'holds'],
    ['later moved under a new opening line', later(`These are wrong.\n\n- ${FACT}`), 'note-lost', 'holds'],
    // A rewrite and MEMORY.md: the lines above stay, so the @@ line names them.
    ['a rewrite drops an item', () => rewritten(`# Shop\n\n## Never\n\n${MERGE}\n${PLANT}\n`, `# Shop\n\n## Never\n\n${MERGE}\n`), ['@@ b.md line 6, under "# Shop" > "## Never" @@', `-${PLANT}`], ['@@ b.md line 6 @@', `-${PLANT}`]],
    ['a rewrite moves an item from Never to Always', () => rewritten(`## Never\n${MERGE}\n${PLANT}\n## Always\n- Ask.\n`, `## Never\n${MERGE}\n## Always\n- Ask.\n${PLANT}\n`), ['@@ b.md line 3, under "## Never" @@', `-${PLANT}`, '@@ b.md after line 5, under "## Always" @@', `+${PLANT}`], ['@@ b.md line 3 @@', `-${PLANT}`, '@@ b.md after line 5 @@', `+${PLANT}`]],
    ['a rewrite changes an item in place, under a new parent', () => rewritten('- Never\n  - a\n', '- Always\n  - b\n'), ['@@ b.md line 1 @@', '-- Never', '-  - a', '+- Always', '+  - b'], ['@@ b.md line 1 @@', '-- Never', '-  - a', '+- Always', '+  - b']],
    ['a rewrite changes only the heading', () => rewritten(`## Never\n${PLANT}\n`, `## Always\n${PLANT}\n`), ['@@ b.md line 1 @@', '-## Never', '+## Always', `@@ b.md line 2 stays, now under "## Always", before under "## Never": ${PLANT} @@`], ['@@ b.md line 1 @@', '-## Never', '+## Always']],
    ['a rewrite drops the opening line alone', () => rewritten(`Never:\n${PLANT}\n`, `${PLANT}\n`), ['@@ b.md line 1 @@', '-Never:', `@@ b.md line 2 stays, now under nothing, before under "Never:": ${PLANT} @@`], ['@@ b.md line 1 @@', '-Never:']],
    ['a rewrite drops the end of a wrapped sentence', () => rewritten('- Never push to main\n  or water the plant.\n', '- Never push to main\n'), ['@@ b.md line 2, under "- Never push to main" @@', '-  or water the plant.'], ['@@ b.md line 2 @@', '-  or water the plant.']],
    ['a rewrite under a long opening line, named whole', () => rewritten(`${LONG}\n${MERGE}\n${PLANT}\n`, `${LONG}\n${MERGE}\n`), [`@@ b.md line 3, under "${LONG}" @@`, `-${PLANT}`], ['@@ b.md line 3 @@', `-${PLANT}`]],
    ['a rewrite drops lines of two headings', () => rewritten(`## Never\n- a\n${PLANT}\n## Always\n${MERGE}\n- b\n`, '## Never\n- a\n## Always\n- b\n'), ['@@ b.md line 3, under "## Never" @@', `-${PLANT}`, '@@ b.md line 5, under "## Always" @@', `-${MERGE}`], ['@@ b.md line 3 @@', `-${PLANT}`, '@@ b.md line 5 @@', `-${MERGE}`]],
    ['a MEMORY.md line', () => indexed(`## Never\n${MERGE}\n${PLANT}\n`, 3), ['@@ MEMORY.md line 3, under "## Never" @@', `-${PLANT}`], ['@@ MEMORY.md line 3 @@', `-${PLANT}`]],
    ['a MEMORY.md heading goes, its lines stay', () => indexed(`## Never\n${PLANT}\n`, 1), ['@@ MEMORY.md line 1 @@', '-## Never', `@@ MEMORY.md line 2 stays, now under nothing, before under "## Never": ${PLANT} @@`], ['@@ MEMORY.md line 1 @@', '-## Never']],
    ['the quote of the note that stays', () => view.ownerList({ own: new Map([[1, { shown: [], held: [], head: 'Never' }]]), sheet: { release: { version: VERSION }, folders: [{}], notes: [{ n: 1, file: 'a.md', gist: 'g', verdict: 'repeat', flags: [], named: {}, evidence: { note: 'b.md', quote: FACT } }], index: [], programme: {} }, repository: 'r', where: () => '', lines: new Map(), plan: 'p' }).split(' | ').pop().split(' |')[0], `\`b.md\` already says, under "Never": "${FACT}"`, `\`b.md\` already says: "${FACT}"`],
    // Correct cases.
    ['a shared heading with nothing more under it', () => shownOf(`## Never\n\n${MERGE}\n\n## Shop\n\n${PLANT}`, `## Never\n\n${MERGE}`), ['## Shop', PLANT], ['## Shop', PLANT]],
    ['the same note with its sections the other way round', () => shownOf(`## A\n\n${MERGE}\n\n## B\n\n${PLANT}`, `## B\n\n${PLANT}\n\n## A\n\n${MERGE}`), [], []],
    ['usual fields of a note', () => shownOf(`---\nname: a\nmetadata:\n  type: user\n---\n${FACT}`, FACT), [], []],
    ['a rewrite with no line above', () => rewritten('- a\n- b\n', '- a\n- c\n'), ['@@ b.md line 2 @@', '-- b', '+- c'], ['@@ b.md line 2 @@', '-- b', '+- c']],
    ['a rewrite that only adds blank lines', () => rewritten(`## Never\n${PLANT}\n`, `## Never\n\n${PLANT}\n`), ['@@ b.md after line 1 @@', '+'], ['@@ b.md after line 1 @@', '+']],
  ];
  for (const [label, act, expected] of table) await t.test(label, sub => assert.deepEqual(act(sub), expected));
});
