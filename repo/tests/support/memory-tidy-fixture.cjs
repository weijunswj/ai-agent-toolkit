'use strict';

// Shared memory tidy fixtures: a temp HOME with its own Claude Code config folder, real Git
// repositories (a main checkout with an origin, and with `extras` a worktree, a second clone and a
// scratch repository), the standard notes, and the command-line runner the tidy tests drive.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const tidyModule = require('../../scripts/toolkit-memory-tidy.cjs');
const { quietGit } = require('./quiet-git.cjs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/toolkit-local-bridge/version.json'), 'utf8')).version;
const RULE_FILE = 'repo/contracts/agent-rules/global-rules.md';
// The reason a note goes on RULE_QUOTE: the headings above that rule and the line that opens its list, then the rule.
const ruleSays = quote => { const lines = fs.readFileSync(path.join(ROOT, RULE_FILE), 'utf8').split(/\r?\n/); const above = lines.slice(0, lines.indexOf(`- ${quote}`)); return `Toolkit already says, below ${[/^# /, /^## /, /:$/].map(kind => `"${above.filter(line => kind.test(line)).pop()}"`).join(', ')}: "${quote}"`; };
const RULE_QUOTE = 'No AI attribution in commits or PRs: no Co-Authored-By or session trailers, session links or "Generated with" footers.';
const RULE_SAYS = ruleSays(RULE_QUOTE);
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
  quietGit(seed);
  fs.writeFileSync(path.join(seed, 'AGENTS.md'), '# Rules\n\n- Run the tests one file at a time.\n');
  fs.writeFileSync(path.join(seed, '.gitignore'), '.tmp/\n');
  runGit(seed, 'add', '.');
  runGit(seed, 'commit', '-q', '-m', 'seed');
  const origin = path.join(base, 'origin.git');
  runGit(base, 'clone', '-q', '--bare', seed, origin);
  runGit(base, 'clone', '-q', origin, path.join(base, 'work', 'repo'));
  for (const folder of [origin, path.join(base, 'work', 'repo')]) quietGit(folder);
  const main = top(path.join(base, 'work', 'repo'));
  let worktree; let clone; let scratch;
  if (extras) {
    runGit(main, 'worktree', 'add', '-q', path.join(base, 'work', 'repo-wt'), '-b', 'wt');
    worktree = top(path.join(base, 'work', 'repo-wt'));
    runGit(base, 'clone', '-q', origin, path.join(base, 'other', 'clone'));
    quietGit(path.join(base, 'other', 'clone'));
    clone = top(path.join(base, 'other', 'clone'));
    fs.mkdirSync(path.join(main, '.tmp', 'scratch'), { recursive: true });
    runGit(path.join(main, '.tmp', 'scratch'), 'init', '-q');
    quietGit(path.join(main, '.tmp', 'scratch'));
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
const NO_LANES = () => undefined;
// `root` is the Toolkit release the tidy compares notes with (this checkout by default).
function cli(w, argv, { env = w.env, cwd = w.main, files, refused, issues, programme = NO_PARENT, lanes = NO_LANES, root, now = () => new Date('2026-11-26T10:00:00.000Z') } = {}) {
  let out = '';
  let err = '';
  const code = tidyModule.main([...argv, '--repo-root', cwd], { stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, environment: env, now, files, refused, issues, programme, lanes, ...(root ? { root } : {}) });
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

module.exports = Object.freeze({ ROOT, VERSION, RULE_FILE, RULE_QUOTE, RULE_SAYS, GONE_PATH, FACT_LINE, runGit, top, note, world, writeNotes, NO_PARENT, NO_LANES, cli, cliBare, sheetFile, readSheet, writeSheet, row, withReads, filled, verified, indexRow, previewCode, snapshot, backups, backupOf });
