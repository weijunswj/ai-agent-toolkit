'use strict';

// A command that Toolkit prints is run as it stands, by an agent in Bash or by somebody in PowerShell. In double quotes both
// read $ and a backtick, so a printed command could act on another folder, or run part of its name. Real shells, on
// throwaway folders.

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { quotedPath, quotedWord } = require('../scripts/toolkit-canonical-path.cjs');
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');
const residue = require('../scripts/workspace-residue-report.cjs');
const { ToolkitEnv } = require('../scripts/toolkit-env.cjs');
const { git, world } = require('./support/cleanup-world.cjs');

const WINDOWS = process.platform === 'win32';
const ps = program => ({ program, argv: line => ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(line, 'utf16le').toString('base64')] });
const SHELLS = {
  Bash: { program: WINDOWS ? new GitBash().find().bash : 'bash', argv: () => ['--noprofile', '--norc', '-s'], reads: line => line },
  PowerShell: ps('pwsh'),
  ...(WINDOWS ? { 'Windows PowerShell': ps('powershell.exe') } : {}),
};
// Git Bash turns /srv into a folder of its own, which only a path of another system begins with.
const runs = (shell, line, cwd) => spawnSync(shell.program, shell.argv(line), { cwd, env: { ...process.env, MSYS_NO_PATHCONV: '1' }, input: shell.reads?.(line) ?? '', encoding: 'utf8', windowsHide: true, timeout: 120000 });
// PowerShell 7 is no part of Windows or Linux, but every CI machine has it.
const missing = shell => !process.env.CI && spawnSync(shell.program, ['--version'], { windowsHide: true }).error?.code === 'ENOENT' && `${shell.program} is not on this computer`;

// [what is in the path, the path]. The break list: each must reach the program as it is.
const PATHS = [
  ['nothing that a shell reads', 'C:/Users/me/code'], ['a space', 'C:/Users/me and you/code'],
  ['a $ that names a variable', 'C:/a$HOME/b'], ['a $ that runs a command', 'C:/a$(whoami)/b'], ['a $ at the end', '/srv/cost$'], ['a ${}', '/srv/${HOME}/b'],
  ['a backtick', 'C:/a`b'], ['two backticks', '/srv/a`whoami`b'],
  ['a single quote', "C:/it's here/b"], ['a single quote and a $', "C:/it's $HOME/b"], ['two single quotes and a backtick', "C:/''a`b"],
  ['a curly single quote and a $', 'C:/John\u2019s $HOME/b'], ['a low single quote and a $', 'C:/a\u201ab\u201bc $x'], ['curly double quotes', 'C:/say \u201chi\u201d/b'],
  ['a !', '/srv/a!b'], ['two backslashes', '\\\\server\\share\\a'], ['two backslashes and a $', '\\\\server\\share$\\a'], ['a backslash at the end', 'C:\\Users\\me\\'],
  ['signs that part a command', 'C:/a&b;c|d'], ['signs that match names', '/srv/{a,b}*?[x]#~'], ['a % on both sides', 'C:/a%PATH%b'], ['an @ and a $', 'C:/@(1) $'],
];

for (const [name, shell] of Object.entries(SHELLS)) {
  test(`red-first: ${name} hands a quoted path on as it is`, { skip: missing(shell) }, (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-printed-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const show = path.join(dir, 'show.cjs');
    fs.writeFileSync(show, 'console.log(Buffer.from(JSON.stringify(process.argv.slice(2))).toString("base64"));');
    const ran = runs(shell, `${PATHS.map(([, at]) => `node ${quotedPath(show)} ${quotedPath(at)} end`).join('\n')}\n`, dir);
    const got = String(ran.stdout).trim().split(/\r?\n/).map(line => JSON.parse(Buffer.from(line, 'base64').toString() || 'null'));
    assert.deepEqual(got, PATHS.map(([, at]) => [at, 'end']), ran.error?.message || ran.stderr);
  });
}

test("red-first: the clean-up's commands end the record of a folder with a $ and a backtick", async (t) => {
  const w = world(t, { store: false });
  for (const [at, [name, shell]] of Object.entries(SHELLS).entries()) {
    await t.test(`in ${name}`, { skip: missing(shell) }, () => {
      const tree = path.join(w.main, '.tmp', 'worktrees', `${at} $HOME \`two\` $(three)`);
      const branch = `lane/${at}`;
      git(w.main, 'worktree', 'add', '--quiet', '-b', branch, tree, 'origin/main');
      git(w.main, 'worktree', 'lock', tree);
      fs.rmSync(tree, { recursive: true });
      const look = () => w.cleaner().plan({ branches: [branch] }).branches[0];
      const said = /If it was deleted, (git worktree unlock .+) and then (git worktree remove .+) drops its record;/.exec(look().reason);
      assert.ok(said, look().reason);
      for (const command of said.slice(1)) {
        const ran = runs(shell, `${command}\n`, w.main);
        assert.equal(ran.status, 0, `${command}: ${ran.error?.message || ran.stderr}`);
      }
      assert.equal(look().action, 'remove');
    });
  }
});

test('an ordinary path stays in double quotes, and a plain word or a placeholder stays bare', () => {
  assert.equal(quotedPath('C:/Users/me and you'), '"C:/Users/me and you"');
  for (const [input, right] of [['train.json', 'train.json'], ['<its manifest>', '<its manifest>'], ['a b.json', '"a b.json"'], ['a$b.json', "'a$b.json'"], ['', '""'], ['-a.b', '"-a.b"'], ['--branch=release/1.2', '--branch=release/1.2'],
    ['~/a.json', '"~/a.json"'], ['C:\\a.json', '"C:\\a.json"'], ['<a>$(b)<c>', "'<a>$(b)<c>'"], ['a\nb', '"a\nb"']]) assert.equal(quotedWord(input), right, input);
});

test('red-first: the command of the worktree report removes that worktree, whatever its folder is called', async (t) => {
  const w = world(t, { store: false });
  for (const name of ['plain', 'my trees', 'a$HOME', 'a`b', "it's $HOME"]) {
    await t.test(name, () => {
      const tree = path.join(path.dirname(w.main), name);
      git(w.main, 'worktree', 'add', '--quiet', '--detach', tree, 'origin/main');
      let said = '';
      assert.equal(residue.main(['--repo', w.main, '--base', 'main', '--worktree', tree], { out: { write: (text) => { said += text; } }, err: { write: () => {} } }), 0);
      assert.match(said, /^git worktree remove /);
      const ran = runs(SHELLS.Bash, said, w.main);
      assert.equal(ran.status, 0, `${said}: ${ran.stderr}`);
      assert.equal(fs.existsSync(tree), false);
    });
  }
});

test('red-first: the line that opens the key window finds the script, whatever the home folder is called', async (t) => {
  for (const [name, home, own] of [['an ordinary one', 'home', true], ['a space', 'my home', true], ['a $', 'a$PID', false], ['a backtick', 'a`b', false], ["a single quote and a $", "it's $PID", false]]) {
    await t.test(name, () => {
      const root = path.join(os.tmpdir(), 'nobody');
      const scriptPath = path.join(root, own ? home : '', own ? '' : home, 'toolkit-env.cjs');
      const line = new ToolkitEnv({ environment: {}, scriptPath, paths: { home: own ? path.join(root, home) : root } }).commandLine('edit');
      assert.equal(line, own ? 'node "$env:USERPROFILE\\toolkit-env.cjs" edit' : `node ${quotedPath(scriptPath)} edit`);
    });
  }
});

test('no Toolkit script puts a path in double quotes itself in a command it prints', () => {
  const root = path.resolve(__dirname, '..', '..');
  const files = execFileSync('git', ['-C', root, 'ls-files', '-z', '--', 'repo/scripts/*.cjs', 'skills/*.cjs'], { encoding: 'utf8', windowsHide: true }).split('\0').filter(file => file && fs.existsSync(path.join(root, file)));
  assert.ok(files.length > 300, 'the scripts are listed');
  // The words that have a path behind them. The host itself fills in the folder of a command of hooks.json.
  const BY_HAND = /(?:\bnode|\bcd|\bgit -C|\bworktree (?:add|lock|move|remove|repair|unlock)(?: --?[a-z]+)*|--(?:backup|body-file|claude-cli|codex-cli|hub|manifest|out|repo|repo-root|root|store))[ =]\\?"\$\{(?!CLAUDE_PLUGIN_ROOT\})/;
  const found = text => text.split('\n').filter(line => !/^\s*\/\//.test(line) && BY_HAND.test(line));
  // The break list: [the line, is it found]
  for (const [line, right] of [
    ['say(`git worktree remove "${tree}"`)', true], ['say(`git worktree remove --force "${tree}"`)', true], ['say(`run node "${script}" plan`)', true],
    ['say(`run --repo-root="${root}"`)', true], ["say(\"run node \\\"${script}\\\"\")", true], ['say(`node "${CLAUDE_PLUGIN_ROOT}/a.cjs" --repo "${root}"`)', true],
    ['say(`node ${quotedPath(guard)} --repo "${at}"`) // by hand', true], ['say(`node ${quotedPath(script)}`)', false], ['say(`node "${CLAUDE_PLUGIN_ROOT}/a.cjs"`)', false], ['  // node "${script}"', false],
  ]) assert.equal(found(line).length === 1, right, line);
  assert.deepEqual(files.flatMap(file => found(fs.readFileSync(path.join(root, file), 'utf8')).map(line => `${file}: ${line.trim().slice(0, 160)}`)), []);
});
