'use strict';

// Memory tidy: fixtures only (a temp HOME with its own Claude Code config folder, real Git
// repositories, a worktree and a second clone), the real Toolkit checkout as the installed release.
// Each test names the command x state x role row of the G0 model it proves.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const tidyModule = require('../scripts/toolkit-memory-tidy.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/toolkit-local-bridge/version.json'), 'utf8')).version;
const RULE_FILE = 'repo/contracts/agent-rules/global-rules.md';
const RULE_QUOTE = 'No AI attribution in commits or PRs: no Co-Authored-By or session trailers, session links or "Generated with" footers.';
const GONE_PATH = 'repo/scripts/toolkit-memory-tidy-retired-example.cjs';
const FACT_LINE = 'Worktrees need NODE_PATH pointing at the main checkout for ajv tests.';

const runGit = (cwd, ...args) => {
  const result = spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};
const top = folder => path.resolve(runGit(folder, 'rev-parse', '--show-toplevel'));

function note(name, body, extra = '') {
  return `---\nname: ${name}\ndescription: ${name} description words\nmetadata:\n  type: feedback\n---\n\n${body}\n${extra}`;
}

// A temp HOME with one repository: its main checkout (origin with a default branch) and, with
// `extras`, a worktree, a second clone and a scratch repository under .tmp; Claude Code project folders.
function world(t, { notes = true, extras = false } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-agent-toolkit-memory-tidy-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const config = path.join(home, '.claude');
  fs.mkdirSync(path.join(config, 'projects'), { recursive: true });
  fs.writeFileSync(path.join(config, 'CLAUDE.md'), `<!-- AI-AGENT-TOOLKIT:repo/contracts/agent-rules/global-rules.md:BEGIN GLOBAL-RULES v2 toolkit=${VERSION} sha256=000000000000 -->\n# Rules\n<!-- AI-AGENT-TOOLKIT:repo/contracts/agent-rules/global-rules.md:END GLOBAL-RULES -->\n\n# Owner Preferences\n- Plain words, short replies.\n`);
  const seed = path.join(base, 'seed');
  fs.mkdirSync(seed);
  runGit(seed, 'init', '-q');
  fs.writeFileSync(path.join(seed, 'AGENTS.md'), '# Rules\n\n- Run the tests one file at a time.\n');
  fs.writeFileSync(path.join(seed, '.gitignore'), '.tmp/\n');
  runGit(seed, 'add', '.');
  runGit(seed, 'commit', '-q', '-m', 'seed');
  const origin = path.join(base, 'origin.git');
  runGit(base, 'clone', '-q', '--bare', seed, origin);
  runGit(base, 'clone', '-q', origin, path.join(base, 'work', 'repo'));
  const main = top(path.join(base, 'work', 'repo'));
  let worktree; let clone; let scratch;
  if (extras) {
    runGit(main, 'worktree', 'add', '-q', path.join(base, 'work', 'repo-wt'), '-b', 'wt');
    worktree = top(path.join(base, 'work', 'repo-wt'));
    runGit(base, 'clone', '-q', origin, path.join(base, 'other', 'clone'));
    clone = top(path.join(base, 'other', 'clone'));
    fs.mkdirSync(path.join(main, '.tmp', 'scratch'), { recursive: true });
    runGit(path.join(main, '.tmp', 'scratch'), 'init', '-q');
    scratch = top(path.join(main, '.tmp', 'scratch'));
  }
  const env = { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: config };
  const project = (name, cwd) => {
    const dir = path.join(config, 'projects', name);
    fs.mkdirSync(path.join(dir, 'memory'), { recursive: true });
    if (cwd) fs.writeFileSync(path.join(dir, 'session-1.jsonl'), `{"type":"queue-operation"}\n${JSON.stringify({ type: 'user', cwd, message: 'x' })}\n`);
    return path.join(dir, 'memory');
  };
  const memory = project(tidyModule.projectName(main), main);
  if (notes) writeNotes(memory);
  return { base, home, config, env, main, worktree, clone, scratch, origin, memory, project, scratchDir: path.join(base, 'scratch') };
}

function writeNotes(memory) {
  const files = {
    'a-default.md': note('a-default', 'Never add attribution footers to commits or pull requests.'),
    'b-outdated.md': note('b-outdated', `Run ${GONE_PATH} before every merge.`),
    'c-fact.md': note('c-fact', FACT_LINE),
    'd-pref.md': note('d-pref', 'The owner likes short replies.'),
    'e-gap.md': note('e-gap', 'Heredocs with backslashes get mangled in Git Bash.'),
    'f-keep.md': note('f-keep', 'The claude CLI is missing from PATH on this computer.', 'See [[a-default]].\n'),
  };
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(memory, file), text);
  fs.writeFileSync(path.join(memory, 'MEMORY.md'), [
    '- [A default](a-default.md) - attribution',
    '- [B outdated](b-outdated.md) - old script',
    '- [C fact](c-fact.md) - node path',
    '- [D pref](d-pref.md) - short replies',
    '- [E gap](e-gap.md) - heredocs',
    '- [F keep](f-keep.md) - path gap',
    '- [A again](a-default.md) - duplicate',
    '- [Z gone](z-gone.md) - missing',
    '',
  ].join('\n'));
}

// The programme facts a fixture repository has: by default none (no parent document, no controller
// settings file), as in a repository without Toolkit's GitHub governance.
const NO_PARENT = () => null;
const NO_LANES = () => null;
function cli(w, argv, { env = w.env, cwd = w.main, files, refused, issues, programme = NO_PARENT, lanes = NO_LANES } = {}) {
  let out = '';
  let err = '';
  const code = tidyModule.main([...argv, '--repo-root', cwd], { stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, environment: env, now: () => new Date('2026-11-26T10:00:00.000Z'), files, refused, issues, programme, lanes });
  return { code, out, err };
}
// For keep-all, which takes no --repo-root.
function cliBare(w, argv) {
  let out = '';
  let err = '';
  const code = tidyModule.main(argv, { stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, environment: w.env, now: () => new Date('2026-11-26T10:00:00.000Z') });
  return { code, out, err };
}

const sheetFile = w => path.join(w.scratchDir, 'worksheet.json');
const readSheet = w => JSON.parse(fs.readFileSync(sheetFile(w), 'utf8'));
const writeSheet = (w, sheet) => fs.writeFileSync(sheetFile(w), JSON.stringify(sheet, null, 2));
const row = (sheet, file) => sheet.notes.find(entry => entry.file === file);
// The agent's `read` for each note whose body says more than its description and has none yet: the
// first 12 words of its body, as an agent copies a span after opening the note.
function withReads(w, sheet) {
  for (const entry of sheet.notes) {
    if (!entry.body_new || entry.read) continue;
    const body = fs.readFileSync(path.join(w.memory, entry.file), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
    entry.read = body.replace(/\s+/g, ' ').trim().split(' ').slice(0, 12).join(' ');
  }
  return sheet;
}

// check, then the agent's verdicts for the standard notes; `change` edits the filled sheet.
function filled(w, change = () => {}) {
  fs.rmSync(sheetFile(w), { force: true });
  const checked = cli(w, ['check', '--out', sheetFile(w)]);
  assert.equal(checked.code, 0, checked.err);
  const sheet = readSheet(w);
  const set = (file, fields) => Object.assign(row(sheet, file), fields);
  // `read` is a span copied from the note's body (b-outdated and d-pref are under 6 words, so null).
  set('a-default.md', { verdict: 'default', gist: 'No attribution footers in commits or PRs.', read: 'Never add attribution footers to commits or pull requests.', evidence: { file: RULE_FILE, quote: RULE_QUOTE } });
  set('b-outdated.md', { verdict: 'outdated', gist: 'Runs a script Toolkit retired.', evidence: { missing_path: GONE_PATH } });
  set('c-fact.md', { verdict: 'repo-fact', gist: 'Worktree test setup for ajv.', read: FACT_LINE, move: { to: 'repository', file: 'AGENTS.md', line: FACT_LINE } });
  set('d-pref.md', { verdict: 'owner-preference', gist: 'Short replies.' });
  set('e-gap.md', { verdict: 'gap', gist: 'Heredoc mangling on Windows.', read: 'Heredocs with backslashes get mangled in Git Bash.', gap: { failure: 'Scripts written by heredoc lose backslashes.', route: 'new' } });
  set('f-keep.md', { verdict: 'keep', gist: 'PATH gap on this computer.', read: 'The claude CLI is missing from PATH on this computer.', why: 'A fact about one computer that belongs nowhere else.' });
  for (const entry of sheet.index) entry.verdict = entry.fixable ? 'fix' : 'keep';
  change(sheet);
  writeSheet(w, sheet);
  return sheet;
}

function verified(w, change) {
  const sheet = filled(w, change);
  const result = cli(w, ['verify', '--worksheet', sheetFile(w)]);
  assert.equal(result.code, 0, result.err);
  return { sheet, plan: /Plan code \(for the agent\): ([0-9a-f]{16})/.exec(result.out)[1], out: result.out };
}

const indexRow = (sheet, kind) => sheet.index.find(entry => entry.kind === kind);
const previewCode = out => /Preview code \(for the agent\): ([0-9a-f]{16})/.exec(out)[1];
// Every file under a folder with its bytes, for byte-for-byte comparison.
function snapshot(folder) {
  const out = {};
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
      else out[rel] = fs.readFileSync(path.join(dir, entry.name)).toString('base64');
    }
  };
  walk(folder, '');
  return out;
}
const backups = w => path.join(w.home, '.ai-agent-toolkit', 'backups', 'memory-tidy');
const backupOf = (w, code, memory = w.memory) => path.join(backups(w), tidyModule.folderId(memory), code);

// ---- find ----

test('find: lists the main, worktree and other-clone folders, leaves scratch repositories out, holds a gone folder as unresolved and counts empty ones (G0 test 1)', t => {
  const w = world(t, { extras: true });
  const worktreeMemory = w.project(tidyModule.projectName(w.worktree), w.worktree);
  fs.writeFileSync(path.join(worktreeMemory, 'old.md'), note('old', 'An old worktree note.'));
  const cloneMemory = w.project('elsewhere-clone', w.clone);
  fs.writeFileSync(path.join(cloneMemory, 'clone.md'), note('clone', 'A clone note.'));
  const scratchMemory = w.project(`${tidyModule.projectName(w.main)}--tmp-scratch`, w.scratch);
  fs.writeFileSync(path.join(scratchMemory, 'scratch.md'), note('scratch', 'A scratch note.'));
  const goneMemory = w.project(`${tidyModule.projectName(w.main)}-gone`, path.join(w.main, 'gone-subfolder'));
  fs.writeFileSync(path.join(goneMemory, 'gone.md'), note('gone', 'A note from a folder that is gone.'));
  w.project(`${tidyModule.projectName(w.main)}-empty`, w.main);
  const otherRepo = path.join(w.base, 'unrelated');
  fs.mkdirSync(otherRepo);
  runGit(otherRepo, 'init', '-q');
  fs.writeFileSync(path.join(w.project('unrelated', top(otherRepo)), 'u.md'), note('u', 'Another repository.'));

  const found = new tidyModule.MemoryTidy({ repoRoot: w.worktree, environment: w.env }).find();
  const kinds = Object.fromEntries(found.included.map(folder => [folder.path, folder.kind]));
  assert.deepEqual(kinds, { [w.memory]: 'main', [worktreeMemory]: 'worktree', [cloneMemory]: 'clone' });
  assert.deepEqual(found.unresolved.map(folder => folder.path), [goneMemory]);
  assert.equal(found.empty, 1);
  const listed = cli(w, ['find']);
  assert.equal(listed.code, 0, listed.err);
  assert.match(listed.out, /\*\*Main folder\*\* `[^`]+`: 6 notes; MEMORY\.md 8 lines/);
  assert.match(listed.out, /index: 1 duplicate line, 1 line to a missing note\./);
  assert.match(listed.out, /\*\*Empty memory folders:\*\* 1/);
  assert.doesNotMatch(listed.out, /attribution footers|short replies/i, 'find prints no note text');
});

test('find: an autoMemoryDirectory in the user settings is the folder used (G0 test 2)', t => {
  const w = world(t, { notes: false });
  const custom = path.join(w.base, 'custom-memory');
  fs.mkdirSync(custom);
  fs.writeFileSync(path.join(custom, 'x.md'), note('x', 'A note in the moved folder.'));
  fs.writeFileSync(path.join(w.config, 'settings.json'), JSON.stringify({ autoMemoryDirectory: custom }));
  const found = new tidyModule.MemoryTidy({ repoRoot: w.main, environment: w.env }).find();
  assert.deepEqual(found.included.map(folder => [folder.path, folder.kind]), [[custom, 'setting']]);
});

// ---- check ----

test('check: refuses when the global rules came from another release, and writes nothing (G0 test 3)', t => {
  const w = world(t);
  const rules = path.join(w.config, 'CLAUDE.md');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace(`toolkit=${VERSION}`, 'toolkit=0.0.1'));
  const result = cli(w, ['check', '--out', sheetFile(w)]);
  assert.equal(result.code, 1);
  assert.match(result.err, /global rules came from 0\.0\.1.*Run refresh toolkit/);
  assert.equal(fs.existsSync(sheetFile(w)), false);
  fs.rmSync(rules);
  assert.match(cli(w, ['check', '--out', sheetFile(w)]).err, /no Toolkit global rules block/);
});

test('check: refuses a worksheet inside the repository unless Git ignores it (G0 test 4)', t => {
  const w = world(t);
  const tracked = cli(w, ['check', '--out', path.join(w.main, 'notes', 'worksheet.json')]);
  assert.equal(tracked.code, 1);
  assert.match(tracked.err, /Git does not ignore it, so note text could be committed/);
  assert.equal(fs.existsSync(path.join(w.main, 'notes')), false);
  assert.match(cli(w, ['check', '--out', path.join(w.memory, 'sheet.json')]).err, /may not go inside Claude Code's project folders/);
  const ignored = cli(w, ['check', '--out', path.join(w.main, '.tmp', 'worksheet.json')]);
  assert.equal(ignored.code, 0, ignored.err);
  fs.mkdirSync(w.scratchDir, { recursive: true });
  fs.writeFileSync(sheetFile(w), 'not a worksheet');
  assert.match(cli(w, ['check', '--out', sheetFile(w)]).err, /already exists, so it was not overwritten/);
  assert.equal(fs.readFileSync(sheetFile(w), 'utf8'), 'not a worksheet');
});

test('check: a duplicate line, a missing target, an unindexed note and an index past 200 lines give four index rows (G0 test 5)', t => {
  const w = world(t, { notes: false });
  fs.writeFileSync(path.join(w.memory, 'a.md'), note('a', 'A.'));
  fs.writeFileSync(path.join(w.memory, 'b.md'), note('b', 'B.'));
  const filler = Array.from({ length: 200 }, (_, at) => `filler line ${at}`);
  fs.writeFileSync(path.join(w.memory, 'MEMORY.md'), ['- [A](a.md)', '- [A again](a.md)', '- [Gone](gone.md)', ...filler].join('\n'));
  assert.equal(cli(w, ['check', '--out', sheetFile(w)]).code, 0);
  const sheet = readSheet(w);
  assert.deepEqual(sheet.index.map(entry => [entry.kind, entry.line, entry.target, entry.fixable]), [
    ['duplicate', 2, 'a.md', true], ['missing', 3, 'gone.md', true], ['unindexed', null, 'b.md', false], ['over-limit', null, null, false],
  ]);
  assert.deepEqual(sheet.notes.map(entry => [entry.n, entry.file, entry.indexed, entry.verdict]), [[1, 'a.md', true, null], [2, 'b.md', false, null]]);
  assert.equal(sheet.release.version, VERSION);
});

// ---- verify ----

test('verify: refuses invented, history, short and still-present evidence, missing or double verdicts and hostile field values (G0 test 6)', t => {
  const w = world(t);
  const changelog = fs.readFileSync(path.join(ROOT, 'repo/docs/CHANGELOG.md'), 'utf8').replace(/\s+/g, ' ').split(' ').slice(60, 72).join(' ');
  const cases = [
    ['invented quote', sheet => { row(sheet, 'a-default.md').evidence.quote = 'Toolkit always adds a friendly footer to every single pull request body.'; }, /does not hold that quote word for word/],
    ['changelog quote', sheet => { row(sheet, 'a-default.md').evidence = { file: 'repo/docs/CHANGELOG.md', quote: changelog }; }, /not a changelog, audit or third-party file/],
    ['five-word quote', sheet => { row(sheet, 'a-default.md').evidence.quote = 'No AI attribution in commits'; }, /under 8 words and is not a whole line/],
    ['short heading', sheet => { row(sheet, 'a-default.md').evidence.quote = 'Safety Gates'; }, /under 8 words and is not a whole line/],
    ['path outside the release', sheet => { row(sheet, 'a-default.md').evidence.file = '../AGENTS.md'; }, /must be a current rule/],
    ['missing path still present', sheet => { row(sheet, 'b-outdated.md').evidence.missing_path = 'repo/scripts/toolkit-memory-tidy.cjs'; }, /is still in this release/],
    ['missing path the note never names', sheet => { row(sheet, 'b-outdated.md').evidence.missing_path = 'repo/scripts/toolkit-never-named.cjs'; }, /does not name repo\/scripts\/toolkit-never-named\.cjs/],
    ['no verdict', sheet => { row(sheet, 'd-pref.md').verdict = null; }, /give exactly one verdict/],
    ['two verdicts', sheet => { row(sheet, 'd-pref.md').verdict = ['owner-preference', 'keep']; }, /give exactly one verdict/],
    ['a field another verdict uses', sheet => { row(sheet, 'f-keep.md').evidence = { file: RULE_FILE, quote: RULE_QUOTE }; }, /evidence does not go with the verdict keep/],
    ['owner preference with a move', sheet => { row(sheet, 'd-pref.md').move = { to: 'owner', line: 'Plain words, short replies.' }; }, /move does not go with the verdict owner-preference/],
    ['keep without why', sheet => { row(sheet, 'f-keep.md').why = null; }, /needs a one-line why/],
    ['index row the tool cannot fix', sheet => { sheet.index[0].fixable = false; }, /memory changed since this worksheet was made/],
    ['edited note facts', sheet => { row(sheet, 'c-fact.md').sha256 = '0'.repeat(64); }, /memory changed since this worksheet was made/],
    ['extra field', sheet => { row(sheet, 'c-fact.md').delete = true; }, /memory changed since this worksheet was made/],
  ];
  const base = filled(w);
  for (const [label, change, expected] of cases) {
    const sheet = JSON.parse(JSON.stringify(base));
    change(sheet);
    writeSheet(w, sheet);
    const result = cli(w, ['verify', '--worksheet', sheetFile(w)]);
    assert.equal(result.code, 1, label);
    assert.match(result.err, expected, label);
    assert.equal(fs.existsSync(path.join(w.scratchDir, 'store-summary.md')), false, `${label}: nothing written`);
  }
});

test('verify: hostile shapes in the fields a decision reads are each refused, never read as valid (default-deny reader)', t => {
  const w = world(t, { notes: false });
  const fields = [];
  for (const shape of hostile.cases(['free-text', 'quoting', 'invisible'])) {
    fields.push(['route', shape], ['move-file', shape], ['verdict', shape], ['evidence-file', shape]);
    // Look-alike letters and quote marks are ordinary display text in a gist; control, format and
    // line-break characters are not.
    if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(shape.text)) fields.push(['gist', shape]);
  }
  fields.forEach(([, shape], at) => fs.writeFileSync(path.join(w.memory, `h${at}.md`), note(`h${at}`, `Hostile case ${shape.id}.`)));
  fs.writeFileSync(path.join(w.memory, 'MEMORY.md'), `${fields.map((_, at) => `- [H${at}](h${at}.md)`).join('\n')}\n`);
  assert.equal(cli(w, ['check', '--out', sheetFile(w)]).code, 0);
  const sheet = readSheet(w);
  const expected = { route: /a gap needs/, 'move-file': /a move is/, verdict: /give exactly one verdict/, 'evidence-file': /must be a current rule/, gist: /gist is one line of plain text/ };
  fields.forEach(([field, shape], at) => {
    const entry = row(sheet, `h${at}.md`);
    if (field === 'route') Object.assign(entry, { verdict: 'gap', gist: 'A gap.', gap: { failure: 'Something breaks.', route: shape.text } });
    if (field === 'move-file') Object.assign(entry, { verdict: 'repo-fact', gist: 'A fact.', move: { to: 'repository', file: shape.text, line: 'A line of three words.' } });
    if (field === 'verdict') Object.assign(entry, { verdict: shape.text, gist: 'A note.' });
    if (field === 'evidence-file') Object.assign(entry, { verdict: 'default', gist: 'A default.', evidence: { file: shape.text, quote: RULE_QUOTE } });
    if (field === 'gist') Object.assign(entry, { verdict: 'keep', gist: `PATH gap ${shape.text}`, why: 'One computer.' });
  });
  writeSheet(w, sheet);
  const result = cli(w, ['verify', '--worksheet', sheetFile(w)]);
  assert.equal(result.code, 1);
  const lines = result.err.split('\n');
  fields.forEach(([field, shape], at) => {
    const said = lines.find(line => line.startsWith(`- Row ${row(sheet, `h${at}.md`).n} (h${at}.md):`));
    assert.ok(said, `${field} ${shape.id} refused`);
    assert.match(said, expected[field], `${field} ${shape.id}`);
  });
  assert.equal(fs.existsSync(path.join(w.scratchDir, 'store-summary.md')), false);
});

test('verify: prints the grouped owner list and a plan code; the store summary holds file names, verdicts and Toolkit text only; a secret-shaped gist is refused (G0 test 7)', t => {
  const w = world(t);
  const { out } = verified(w);
  for (const heading of ['Already a Toolkit default', 'Out of date or against Toolkit', "This repository's own fact", "The owner's own preference", 'Toolkit gap', 'Kept as memory, with why', 'Index fixes', 'Your answer']) assert.match(out, new RegExp(`\\*\\*${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\*\\*`), heading);
  assert.ok(out.includes(`- **1. a-default.md**: No attribution footers in commits or PRs.\n  - **Toolkit already says:** "${RULE_QUOTE}" (\`${RULE_FILE}\`)`));
  assert.match(out, /\*\*Can be picked:\*\* 1, 2, 3, 4, 7, 8/);
  assert.ok(out.includes('- **4. d-pref.md**: Short replies.\n  - **Its body adds nothing quotable to its description**\n  - **Stays unless you pick it:** it is yours to decide; Toolkit never moves or writes it'));
  assert.match(out, /For GitHub \(counts only\): 6 notes in 1 folder: 1 already a toolkit default, 1 out of date or against toolkit, 1 this repository's own fact, 1 the owner's own preference, 1 toolkit gap, 1 kept as memory, with why; 2 index rows\./);
  assert.doesNotMatch(out, /```/, 'the owner list is never a code block');
  const summary = fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8');
  assert.match(summary, /`f[0-9a-f]{8}\/a-default\.md`: already a toolkit default\. Toolkit: `repo\/contracts\/agent-rules\/global-rules\.md`, "No AI attribution/);
  assert.match(summary, /b-outdated\.md`: out of date or against toolkit\. Toolkit no longer has `repo\/scripts\/toolkit-memory-tidy-retired-example\.cjs`/);
  for (const secret of ['No attribution footers', 'Short replies', 'description words', 'Heredoc', 'NODE_PATH', 'belongs nowhere else', 'lose backslashes', 'PATH gap']) assert.ok(!summary.includes(secret), `summary holds ${secret}`);
  const token = ['gh', 'p_', 'x9K2mQ7vR4tL8nB3wZ6yC1dF5gH0jP2sA4eU'].join('');
  fs.rmSync(w.scratchDir, { recursive: true, force: true });
  filled(w, sheet => { row(sheet, 'f-keep.md').gist = `Token ${token} lives here.`; });
  const refused = cli(w, ['verify', '--worksheet', sheetFile(w)]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /shaped like a secret is in owner list line \d+ \(GitHub token\)/);
  assert.ok(!refused.err.includes(token));
  assert.equal(fs.existsSync(path.join(w.scratchDir, 'store-summary.md')), false);
});

// ---- preview ----

test('preview: shows each change in full, names the backup folder and changes nothing (G0 test 13)', t => {
  const w = world(t);
  const { plan } = verified(w, sheet => { row(sheet, 'b-outdated.md').rewrite = note('b-outdated', 'Run the current merge check before every merge.'); });
  const before = snapshot(w.memory);
  const result = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '1,2,3,7,8']);
  assert.equal(result.code, 0, result.err);
  const out = result.out;
  assert.ok(out.includes(`**Goes: 1. a-default.md** (\`${path.join(w.memory, 'a-default.md')}\`)`));
  assert.ok(out.includes('> Never add attribution footers to commits or pull requests.'), 'full current text');
  assert.ok(out.includes('**Rewritten: 2. b-outdated.md**'));
  assert.ok(out.includes(`  - **Goes:** Run ${GONE_PATH} before every merge.`));
  assert.ok(out.includes('  - **Comes in:** Run the current merge check before every merge.'));
  assert.ok(out.includes('**Held, nothing changes: 3. c-fact.md**'));
  assert.ok(out.includes(`does not hold "${FACT_LINE}" yet`));
  assert.ok(out.includes('- **Line 1** (links a-default.md): - [A default](a-default.md) - attribution'));
  assert.ok(out.includes('- **Line 7** (links a-default.md): - [A again](a-default.md) - duplicate'));
  assert.ok(out.includes('- **Line 8** (links z-gone.md, which is not there): - [Z gone](z-gone.md) - missing'));
  assert.ok(out.includes('- **f-keep.md:** a-default.md'), 'a [[link]] that would dangle is listed');
  assert.ok(out.includes(`copied first to \`${backupOf(w, previewCode(out))}\``), 'the preview names the backup folder under the Toolkit backups folder');
  assert.doesNotMatch(out, /```/);
  assert.deepEqual(snapshot(w.memory), before);
  assert.equal(fs.existsSync(backups(w)), false);
  const stale = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', '0'.repeat(16), '--pick', '1']);
  assert.match(stale.err, /not the one for this worksheet/);
  assert.match(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '5']).err, /Not a row that can change: 5/);
});

test('the owner is always offered keep everything first, also when every note would go (G0 test 15)', t => {
  const w = world(t);
  const { out, plan } = verified(w);
  const answer = out.slice(out.indexOf('**Your answer**'));
  assert.match(answer, /^\*\*Your answer\*\*\n- \*\*Keep everything:\*\* nothing changes and no backup is made\./);
  const preview = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '1']).out;
  assert.match(preview.slice(preview.indexOf('**Your answer**')), /^\*\*Your answer\*\*\n- \*\*Keep everything:\*\* nothing changes and no backup is made\.\n- \*\*Yes:\*\*/);
  const w2 = world(t, { notes: false });
  fs.writeFileSync(path.join(w2.memory, 'only.md'), note('only', 'Never add attribution footers.'));
  fs.writeFileSync(path.join(w2.memory, 'second.md'), note('second', 'Also no footers.'));
  fs.writeFileSync(path.join(w2.memory, 'MEMORY.md'), '- [Only](only.md)\n- [Second](second.md)\n');
  assert.equal(cli(w2, ['check', '--out', sheetFile(w2)]).code, 0);
  const sheet = readSheet(w2);
  for (const entry of sheet.notes) Object.assign(entry, { verdict: 'default', gist: 'Restates a default.', evidence: { file: RULE_FILE, quote: RULE_QUOTE } });
  writeSheet(w2, sheet);
  const all = cli(w2, ['verify', '--worksheet', sheetFile(w2)]);
  assert.equal(all.code, 0, all.err);
  assert.match(all.out, /\*\*Your answer\*\*\n- \*\*Keep everything:\*\*/);
  const keepOnly = world(t, { notes: false });
  fs.writeFileSync(path.join(keepOnly.memory, 'k.md'), note('k', 'A PATH fact.'));
  fs.writeFileSync(path.join(keepOnly.memory, 'MEMORY.md'), '- [K](k.md)\n');
  cli(keepOnly, ['check', '--out', sheetFile(keepOnly)]);
  const kept = readSheet(keepOnly);
  Object.assign(kept.notes[0], { verdict: 'keep', gist: 'PATH fact.', why: 'One computer only.' });
  writeSheet(keepOnly, kept);
  const nothing = cli(keepOnly, ['verify', '--worksheet', sheetFile(keepOnly)]);
  assert.match(nothing.out, /- \*\*Keep everything:\*\* nothing changes and no backup is made\.\n- \*\*Nothing here can change:\*\*/);
});

// ---- keep-all ----

test('keep-all: changes nothing, makes no backup and records the answer (G0 test 14)', t => {
  const w = world(t);
  verified(w);
  const before = snapshot(w.memory);
  const result = cliBare(w, ['keep-all', '--worksheet', sheetFile(w)]);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Kept everything:\*\* no note changed and no backup was made/);
  assert.deepEqual(snapshot(w.memory), before);
  assert.equal(fs.existsSync(backups(w)), false);
  const kept = /## Answers\n\n- 2026-11-26T10:00:00\.000Z: the owner kept everything; no note changed and no backup was made\.\n$/;
  assert.match(fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8'), kept);
  assert.equal(cli(w, ['verify', '--worksheet', sheetFile(w)]).code, 0);
  assert.match(fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8'), kept, 'a later verify keeps the recorded answer');
});

// ---- apply ----

test('apply: refuses without the shown preview, after a change, for a wipe and in a gate session; memory stays byte for byte (G0 test 8)', t => {
  const w = world(t);
  const { plan } = verified(w, sheet => { row(sheet, 'b-outdated.md').rewrite = note('b-outdated', 'Run the current merge check.'); });
  const code = previewCode(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '1,2']).out);
  const before = snapshot(w.memory);
  const apply = (picks, preview, extra = {}) => cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', picks, ...(preview ? ['--preview', preview] : [])], extra);
  const noCode = apply('1,2', null);
  assert.equal(noCode.code, 2);
  assert.match(noCode.err, /apply needs --preview/);
  assert.match(apply('1', code).err, /does not match these picks/, 'a code shown for other picks');
  assert.match(apply('1,2', code, { env: { ...w.env, TOOLKIT_GATE_ROLE: 'G1' } }).err, /^A G1 session cannot change memory notes/);
  assert.match(apply('1,2', code, { env: { ...w.env, TOOLKIT_GATE_ROLE: 'G2' } }).err, /^A G2 session cannot/);
  // Other text than the owner saw: the rewrite changed after the preview.
  const sheet = readSheet(w);
  row(sheet, 'b-outdated.md').rewrite = note('b-outdated', 'Something the owner never saw.');
  writeSheet(w, sheet);
  assert.match(apply('1,2', code).err, /does not match these picks and the memory as it is now/);
  row(sheet, 'b-outdated.md').rewrite = note('b-outdated', 'Run the current merge check.');
  writeSheet(w, sheet);
  // A note changed after the preview.
  fs.appendFileSync(path.join(w.memory, 'a-default.md'), 'One more line.\n');
  assert.match(apply('1,2', code).err, /memory changed since this worksheet was made/);
  fs.writeFileSync(path.join(w.memory, 'a-default.md'), Buffer.from(before['a-default.md'], 'base64'));
  assert.deepEqual(snapshot(w.memory), before);
  assert.equal(fs.existsSync(backups(w)), false);
  // A different destination line than the one shown.
  const moving = readSheet(w);
  const movingPlan = /Plan code \(for the agent\): ([0-9a-f]{16})/.exec(cli(w, ['verify', '--worksheet', sheetFile(w)]).out)[1];
  const moveCode = previewCode(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', movingPlan, '--pick', '3']).out);
  row(moving, 'c-fact.md').move.line = 'A different line the owner never saw here.';
  writeSheet(w, moving);
  assert.match(apply('3', moveCode).err, /does not match/);
  // A wipe: every note in the folder.
  const wipe = world(t, { notes: false });
  fs.writeFileSync(path.join(wipe.memory, 'one.md'), note('one', 'One.'));
  fs.writeFileSync(path.join(wipe.memory, 'MEMORY.md'), '- [One](one.md)\n');
  cli(wipe, ['check', '--out', sheetFile(wipe)]);
  const wiped = readSheet(wipe);
  Object.assign(wiped.notes[0], { verdict: 'default', gist: 'A default.', evidence: { file: RULE_FILE, quote: RULE_QUOTE } });
  writeSheet(wipe, wiped);
  const wipePlan = /Plan code \(for the agent\): ([0-9a-f]{16})/.exec(cli(wipe, ['verify', '--worksheet', sheetFile(wipe)]).out)[1];
  assert.match(cli(wipe, ['preview', '--worksheet', sheetFile(wipe), '--plan', wipePlan, '--pick', '1']).err, /would remove every note .* A tidy never empties a folder/);
  assert.match(cli(wipe, ['apply', '--worksheet', sheetFile(wipe), '--pick', '1', '--preview', '0123456789abcdef']).err, /A tidy never empties a folder/);
  assert.equal(fs.existsSync(path.join(wipe.memory, 'one.md')), true);
});

test('apply: backs up first, then makes exactly the previewed removal, rewrite and index fixes; restore puts it back (G0 tests 9 and 12)', t => {
  const w = world(t);
  const rewrite = note('b-outdated', 'Run the current merge check before every merge.');
  const { plan } = verified(w, sheet => { row(sheet, 'b-outdated.md').rewrite = rewrite; });
  const before = snapshot(w.memory);
  const code = previewCode(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '1,2,7,8']).out);
  const result = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', '1,2,7,8', '--preview', code]);
  assert.equal(result.code, 0, result.err);
  const backup = backupOf(w, code);
  assert.ok(result.out.includes(`- **Backup (read back):** \`${backup}\``));
  assert.ok(result.out.includes(`restore --backup "${backup}"`));
  assert.match(result.out, /- \*\*Removed:\*\* a-default\.md\n- \*\*Rewritten:\*\* b-outdated\.md\n- \*\*MEMORY\.md lines removed:\*\* 3/);
  assert.match(result.out, /\[\[links\]\] now pointing at a removed note:\*\* f-keep\.md \(a-default\.md\)/);
  const manifest = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.files).sort(), Object.keys(before).sort());
  assert.deepEqual(snapshot(path.join(backup, 'files')), before, 'the backup is the folder as it was');
  const after = snapshot(w.memory);
  assert.equal(after['a-default.md'], undefined);
  assert.equal(Buffer.from(after['b-outdated.md'], 'base64').toString(), rewrite);
  assert.equal(Buffer.from(after['MEMORY.md'], 'base64').toString(), [
    '- [B outdated](b-outdated.md) - old script', '- [C fact](c-fact.md) - node path', '- [D pref](d-pref.md) - short replies',
    '- [E gap](e-gap.md) - heredocs', '- [F keep](f-keep.md) - path gap', ''].join('\n'));
  for (const file of ['c-fact.md', 'd-pref.md', 'e-gap.md', 'f-keep.md']) assert.equal(after[file], before[file], `${file} untouched`);
  assert.deepEqual(tidyModule.indexProblems({ text: Buffer.from(after['MEMORY.md'], 'base64').toString(), bytes: Buffer.from(after['MEMORY.md'], 'base64') }, Object.keys(after).filter(file => file !== 'MEMORY.md').map(file => ({ file }))), []);
  assert.match(fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8'), new RegExp(`the owner said yes to preview ${code}; f[0-9a-f]{8}: removed a-default\\.md; rewrote b-outdated\\.md; removed 3 index lines; backup f[0-9a-f]{8}/${code}\\.`));
  assert.match(cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', '1,2,7,8', '--preview', code]).err, /memory changed since this worksheet was made/, 'a preview applies once');

  assert.match(cli(w, ['restore', '--backup', backup], { env: { ...w.env, TOOLKIT_GATE_ROLE: 'G2' } }).err, /^A G2 session cannot restore/);
  const elsewhere = path.join(w.base, 'copied-backup', code);
  fs.cpSync(backup, elsewhere, { recursive: true });
  assert.match(cli(w, ['restore', '--backup', elsewhere]).err, /Name a backup folder as apply printed it/);
  // A backup whose manifest names another repository's memory folder is not restored here.
  const other = path.join(w.base, 'other-memory');
  const foreign = backupOf(w, code, other);
  fs.cpSync(backup, foreign, { recursive: true });
  const manifestFile = path.join(foreign, 'manifest.json');
  fs.writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifestFile, 'utf8')), folder: other }));
  assert.match(cli(w, ['restore', '--backup', foreign]).err, /is not a memory folder of this repository/);
  const restored = cli(w, ['restore', '--backup', backup]);
  assert.equal(restored.code, 0, restored.err);
  assert.match(restored.out, /\*\*Restored\*\* .* from the backup: 7 files read back\./);
  assert.deepEqual(snapshot(w.memory), before);
  // A backup whose copy no longer matches its checksum list is never used.
  fs.appendFileSync(path.join(backup, 'files', 'a-default.md'), 'tampered\n');
  fs.rmSync(path.join(w.memory, 'a-default.md'));
  assert.match(cli(w, ['restore', '--backup', backup]).err, /backup copy of a-default\.md does not match its checksum/);
  assert.equal(fs.existsSync(path.join(w.memory, 'a-default.md')), false);
});

test('apply: a move goes only once the default branch holds its line; until then the note is held (G0 test 10)', t => {
  const w = world(t);
  const { plan } = verified(w);
  const held = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '3']);
  const before = snapshot(w.memory);
  const result = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', '3', '--preview', previewCode(held.out)]);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Held \(new home lacks the line\):\*\* c-fact\.md/);
  assert.match(result.out, /Nothing changed\*\* in this folder, so no backup was made/);
  assert.deepEqual(snapshot(w.memory), before);
  // The line lands on the default branch through a normal change (never written by the tool).
  fs.appendFileSync(path.join(w.main, 'AGENTS.md'), `- ${FACT_LINE}\n`);
  runGit(w.main, 'commit', '-q', '-am', 'add the fact');
  runGit(w.main, 'push', '-q', 'origin', 'HEAD:main');
  runGit(w.main, 'fetch', '-q');
  const goes = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '3']);
  assert.ok(goes.out.includes(`- **Its new home holds:** "${FACT_LINE}" (AGENTS.md on origin/main)`));
  const moved = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', '3', '--preview', previewCode(goes.out)]);
  assert.equal(moved.code, 0, moved.err);
  assert.equal(fs.existsSync(path.join(w.memory, 'c-fact.md')), false);
  assert.equal(fs.readFileSync(path.join(w.main, 'AGENTS.md'), 'utf8').split(FACT_LINE).length, 2, 'AGENTS.md is only what the reviewed change wrote');
});

test('apply: a failure part-way puts the folder back from the backup byte for byte and says where the backup is (G0 test 11)', t => {
  const w = world(t);
  const { plan } = verified(w, sheet => { row(sheet, 'b-outdated.md').rewrite = note('b-outdated', 'Run the current merge check.'); });
  const code = previewCode(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '1,2']).out);
  const before = snapshot(w.memory);
  const real = require('../scripts/toolkit-controller-settings.cjs');
  const files = {
    write: (file, from, next) => real.replaceFile(file, from, next),
    remove: () => { const error = new Error('the note is held open'); error.code = 'EBUSY'; throw error; },
  };
  const result = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', '1,2', '--preview', code], { files });
  assert.equal(result.code, 1);
  assert.match(result.err, /failed \(the note is held open\)\. Nothing stays changed: every folder this run changed was put back from its backup and read back\.\n- .*: put back and read back \(backup /);
  assert.ok(result.err.includes(backupOf(w, code)));
  assert.deepEqual(snapshot(w.memory), before);
});

test('apply: all or nothing across folders; a failure in a later folder puts every folder back and says so (G2 M1)', t => {
  const w = world(t, { extras: true });
  const second = w.project(tidyModule.projectName(w.worktree), w.worktree);
  fs.writeFileSync(path.join(second, 'old-default.md'), note('old-default', 'No footers in pull requests.'));
  fs.writeFileSync(path.join(second, 'old-keep.md'), note('old-keep', 'Keep this one.'));
  fs.writeFileSync(path.join(second, 'MEMORY.md'), '- [Old default](old-default.md)\n- [Old keep](old-keep.md)\n');
  const { sheet, plan } = verified(w, filledSheet => {
    for (const entry of filledSheet.notes.filter(item => item.file.startsWith('old-'))) {
      Object.assign(entry, entry.file === 'old-default.md' ? { verdict: 'default', gist: 'A default.', evidence: { file: RULE_FILE, quote: RULE_QUOTE } } : { verdict: 'keep', gist: 'Kept.', why: 'One computer.' });
    }
  });
  const picks = [row(sheet, 'a-default.md').n, row(sheet, 'old-default.md').n].join(',');
  const code = previewCode(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', picks]).out);
  const before = [snapshot(w.memory), snapshot(second)];
  const real = require('../scripts/toolkit-controller-settings.cjs');
  const files = {
    write: (file, from, next) => real.replaceFile(file, from, next),
    remove: file => { if (file.startsWith(second)) { const error = new Error('the note is held open'); error.code = 'EBUSY'; throw error; } fs.unlinkSync(file); },
  };
  const result = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', picks, '--preview', code], { files });
  assert.equal(result.code, 1);
  assert.deepEqual([snapshot(w.memory), snapshot(second)], before, 'both folders are as they were');
  assert.match(result.err, /Nothing stays changed: every folder this run changed was put back from its backup and read back/);
  for (const memory of [w.memory, second]) assert.ok(result.err.includes(backupOf(w, code, memory)), memory);
  assert.match(fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8'), new RegExp(`preview ${code} failed .*; every changed folder was put back`));
  // A link in a later folder stops the run before any folder changes, and leaves no backup behind.
  const fresh = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', picks]);
  fs.symlinkSync(w.scratchDir, path.join(second, 'attachments'), 'junction');
  fs.rmSync(backups(w), { recursive: true, force: true });
  const linked = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', picks, '--preview', previewCode(fresh.out)]);
  assert.equal(linked.code, 1);
  assert.match(linked.err, /holds a link \(attachments\), so nothing was changed in any folder/);
  assert.deepEqual(snapshot(w.memory), before[0]);
  assert.equal(fs.existsSync(backups(w)) && fs.readdirSync(backups(w)).length > 0, false, 'no backup is left from a run that changed nothing');
});

test('an owner preference is only marked, and goes only on the owner own pick (G2 L2)', t => {
  const w = world(t);
  const { sheet, out, plan } = verified(w);
  const n = row(sheet, 'd-pref.md').n;
  assert.ok(!/does not hold|own instructions hold/.test(out));
  const preview = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', String(n)]);
  assert.ok(preview.out.includes(`**Goes: ${n}. d-pref.md**`));
  assert.ok(preview.out.includes("- **Why:** The owner's own preference, on the owner's own pick"));
  const applied = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', String(n), '--preview', previewCode(preview.out)]);
  assert.equal(applied.code, 0, applied.err);
  assert.equal(fs.existsSync(path.join(w.memory, 'd-pref.md')), false);
  assert.match(fs.readFileSync(path.join(w.config, 'CLAUDE.md'), 'utf8'), /Plain words, short replies\./, "the owner's own instructions are untouched");
});

test('restore: works when the memory folder holds no note any more (G2 L3)', t => {
  const w = world(t);
  const { plan } = verified(w);
  const before = snapshot(w.memory);
  const code = previewCode(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '1']).out);
  assert.equal(cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', '1', '--preview', code]).code, 0);
  for (const name of fs.readdirSync(w.memory)) fs.rmSync(path.join(w.memory, name));
  const restored = cli(w, ['restore', '--backup', backupOf(w, code)]);
  assert.equal(restored.code, 0, restored.err);
  assert.deepEqual(snapshot(w.memory), before);
});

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
  assert.ok(verify.out.includes(`- **${g}. g-closed.md**: Works around a fixed merge bug.\n  - **Its fix task #12 has closed** and the agent checked that this release has the fix\n  - **Toolkit no longer has:** \`${GONE_PATH}\`, which this note relies on\n  - **If you pick it:** the note goes`));
  const picks = /\*\*Can be picked:\*\* ([0-9, ]+)/.exec(verify.out)[1].split(', ').map(Number);
  assert.ok(picks.includes(g) && picks.includes(b), 'offered to the owner like any out-of-date note');
  assert.ok(verify.out.includes(`- **${row(sheet, 'h-open.md').n}. h-open.md**: Fix not in this release yet.\n  - **Its fix task #13 has closed**\n`), 'a closed tie the agent kept is marked, with no shipped claim');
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
  assert.equal(base.schema, 'toolkit-memory-tidy/2');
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
  attempt(sheet => { row(sheet, TAKEOVER).read = 'programme.cjs writes need --session and --controller flags'; }, /Row \d+ \(toolkit-controller-takeover-20261122\.md\): the read quote is not in the note's body, or only repeats its description, so the note was not opened/);
  attempt(sheet => { row(sheet, TAKEOVER).read = 'Controller writer is claude-code-desktop-controller-4 at epoch 10'; }, /only repeats its description, so the note was not opened/);
  attempt(sheet => { row(sheet, TAKEOVER).read = 'the dry run proves the old writer never stopped at all'; }, /the read quote is not in the note's body/);
  attempt(sheet => { row(sheet, TAKEOVER).read = null; }, /Row \d+ \(toolkit-controller-takeover-20261122\.md\): give read, 6 or more words copied from the note's body/);
  attempt(sheet => { row(sheet, TAKEOVER).read = 'the old writer stopped'; }, /give read, 6 or more words copied from the note's body/);
  // A quote must start and end on whole words of the body (G2 L1).
  attempt(sheet => { row(sheet, TAKEOVER).read = 'he dry run proves the old writer stopped'; }, /the read quote is not in the note's body/);
  attempt(sheet => { row(sheet, TAKEOVER).read = 'the dry run proves the old writer stoppe'; }, /the read quote is not in the note's body/);
  attempt(sheet => { row(sheet, 'echo.md').read = 'Run the tests one file at a time'; }, /Row \d+ \(echo\.md\): the note's body holds no 6 words in a row beyond its description, so read is null/);
  for (const shape of hostile.cases(['invisible', 'line-breaks']).filter(item => item.points.length)) {
    attempt(sheet => { row(sheet, TAKEOVER).read = `the dry run proves${shape.text} the old writer stopped`; }, /give read|the read quote is not in the note's body/);
  }
  const passed = attempt(sheet => { row(sheet, TAKEOVER).read = 'the dry run   proves the old writer stopped.'; }, null);
  assert.ok(passed.out.includes('- **1. echo.md**: A note.\n  - **Its body adds nothing quotable to its description**'), passed.out);
  const summary = fs.readFileSync(path.join(w.scratchDir, 'store-summary.md'), 'utf8');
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
  assert.deepEqual(sheet.programme, { holder: 'claude-code-desktop-controller-8', epoch: 14, lanes: null, note: 'lane counts were not checked: this computer has no controller settings file for this repository' });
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
  assert.equal(cli(w, ['check', '--out', sheetFile(w)], { lanes: () => 'uncapped' }).code, 0);
  let sheet = readSheet(w);
  assert.deepEqual(row(sheet, 'settings.md').named, { 'lane-count': ['2 lanes'] });
  assert.deepEqual(row(sheet, 'cap.md').named, { 'lane-count': ['5-lane cap', '5 lanes'] });
  assert.deepEqual(row(sheet, 'uncapped.md').flags, [], 'uncapped matches the settings');
  assert.equal(sheet.programme.lanes, 'uncapped');
  writeSheet(w, keepAll(w, sheet));
  const listed = cli(w, ['verify', '--worksheet', sheetFile(w)], { lanes: () => 'uncapped' });
  assert.equal(listed.code, 0, listed.err);
  assert.ok(listed.out.includes('  - **Names a different lane count:** 5-lane cap; 5 lanes (this computer\'s controller settings: no lane cap)'), listed.out);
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
  assert.match(result.out, /Note: .*lane counts were not checked: this computer has no controller settings file for this repository/);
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
  assert.ok(listed.out.includes('  - **Names a Toolkit path this release lacks:** `repo/scripts/toolkit-retired-example-1980.cjs`'), listed.out);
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
  assert.ok(verify.out.includes(`- **${n}. ${TAKEOVER}**: Names the controller before last.\n  - **Names an earlier controller:** claude-code-desktop-controller-4, claude-code-desktop-controller-3, epoch 10, epoch 9 (the parent is held by claude-code-desktop-controller-8 at epoch 14)\n  - **If you pick it:** the note is rewritten`), verify.out);
  assert.ok(/\*\*Can be picked:\*\* ([0-9, ]+)/.exec(verify.out)[1].split(', ').map(Number).includes(n));
  const plan = /Plan code \(for the agent\): ([0-9a-f]{16})/.exec(verify.out)[1];
  const before = snapshot(w.memory);
  // Keeping everything changes nothing.
  assert.equal(cliBare(w, ['keep-all', '--worksheet', sheetFile(w)]).code, 0);
  assert.deepEqual(snapshot(w.memory), before);
  const preview = cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', String(n)], { programme: HOLDER });
  assert.equal(preview.code, 0, preview.err);
  assert.ok(preview.out.includes(`**Rewritten: ${n}. ${TAKEOVER}**`));
  assert.ok(preview.out.includes(`- **Its ${'MEMORY.md'} line:**\n  - **Goes:** ${TAKEOVER_LINE}\n  - **Comes in:** ${newLine}`), preview.out);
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
  assert.match(result.err, /This worksheet is from an earlier memory tidy \(toolkit-memory-tidy\/1\)\. Run check again\./);
});

// ---- the typed command and the skill ----

test('toolkit memory tidy is a listed typed command that sends the agent to the skill section', () => {
  const commands = require('../scripts/toolkit-commands.cjs');
  assert.deepEqual(commands.typedCommand(' Toolkit Memory Tidy. '), { phrase: 'toolkit memory tidy', action: 'memory' });
  assert.match(commands.listText(), /\| `toolkit memory tidy` \|/);
  const line = commands.phraseContext('toolkit memory tidy');
  assert.match(line, /Memory tidy section of the toolkit-setup skill/);
  const skill = fs.readFileSync(path.join(ROOT, 'skills/toolkit-setup/SKILL.md'), 'utf8');
  const section = skill.slice(skill.indexOf('## Memory tidy'), skill.indexOf('\n## ', skill.indexOf('## Memory tidy') + 5));
  for (const words of ['keep everything', 'preview', 'toolkit-memory-tidy.cjs', 'never writes', 'counts only']) assert.ok(section.toLowerCase().includes(words.toLowerCase()), words);
});
