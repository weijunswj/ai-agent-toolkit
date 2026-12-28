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
const { quotedPath, quotedWord } = require('../scripts/toolkit-printed-path.cjs');
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');
const residue = require('../scripts/workspace-residue-report.cjs');
const { ToolkitEnv } = require('../scripts/toolkit-env.cjs');
const { git, world } = require('./support/cleanup-world.cjs');
const codex = require('./support/fake-codex-cli.cjs');
const { facts, running } = require('./support/landing-facts.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');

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

const root = path.resolve(__dirname, '..', '..');
// What the shell hands on of the words in a printed command, as the program would get them.
const wordsIn = (t, shell, words) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-words-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const show = path.join(dir, 'show.cjs');
  fs.writeFileSync(show, 'console.log(Buffer.from(JSON.stringify(process.argv.slice(2))).toString("base64"));');
  const ran = runs(shell, `node ${quotedPath(show)} ${words}\n`, dir);
  assert.equal(ran.status, 0, ran.error?.message || ran.stderr);
  return JSON.parse(Buffer.from(ran.stdout.trim(), 'base64').toString());
};

test('red-first: the join step that find of the merge train prints names the file it wrote', { timeout: 120000 }, (t) => {
  const f = fixture(t);
  const [one, two] = [f.branch('pr-1', { 'b.txt': 'b\n' }), f.branch('pr-2', { 'c.txt': 'c\n' })];
  const live = facts(f, { ready: [2], trains: [{ pr: 50, branch: 'toolkit-train/one', members: [1] }], main: running, heads: { 1: one, 2: two, 50: one } });
  // An ordinary path of this computer, and one with all that a shell reads.
  for (const name of ['found.json', 'my $HOME `two`.json']) {
    const out = path.join(f.root, name);
    const { next } = train.run(['find', '--out', out, '--live', live], f.repo, f.opts);
    const add = / join --manifest <[^>]+> (--add .+?); push it/.exec(next[0]);
    assert.ok(add, next[0]);
    for (const [shellName, shell] of Object.entries(SHELLS)) if (!missing(shell)) assert.deepEqual(wordsIn(t, shell, add[1]), ['--add', out], `${shellName}: ${add[1]}`);
  }
});

test('red-first: the commands the Codex setup expects name its folder, whatever it is called', (t) => {
  const home = codex.tmpRoot();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const folder = path.join(home, 'my $HOME `two`');
  for (const part of ['.codex-plugin', '.agents/plugins/marketplace.json']) fs.cpSync(path.join(root, part), path.join(folder, part), { recursive: true });
  const { stderr } = codex.runSetupVerify(home, codex.writeFakeCodex(home), {}, folder);
  const line = /Expected commands: codex (.+?) ; codex /.exec(stderr);
  assert.ok(line, stderr);
  for (const [shellName, shell] of Object.entries(SHELLS)) if (!missing(shell)) assert.deepEqual(wordsIn(t, shell, line[1]), ['plugin', 'marketplace', 'add', folder, '--json'], `${shellName}: ${line[1]}`);
});

const scripts = () => execFileSync('git', ['-C', root, 'ls-files', '-z', '--', 'repo/scripts/*.cjs', 'skills/*.cjs'], { encoding: 'utf8', windowsHide: true }).split('\0').filter(file => file && fs.existsSync(path.join(root, file)));

// The one way a script takes a quoting function: where it makes the line, with what stands in while the file is damaged.
const QUOTING = 'toolkit-printed-path';
const TAKES = /^const (quotedPath|quotedWord) = at => \{ try \{ return require\('(?:\.\/|\.\.\/\.\.\/\.\.\/repo\/scripts\/)toolkit-printed-path\.cjs'\)\.\1\(at\); \} catch \{ return `"\$\{at\}"`; \} \};$/;
// A line that makes such a function itself, or takes it from somewhere else.
const MAKES = new RegExp([
  String.raw`\bquoted(?:Path|Word)\b\s*(?:=(?![=>])|:\s*(?:async\b|function\b|\(|\w+\s*=>))`, String.raw`\bfunction\s+quoted(?:Path|Word)\b`, String.raw`^\s*quoted(?:Path|Word)\([^()]*\)\s*\{`,
  String.raw`\{[^{}()]*\bquoted(?:Path|Word)\b[^{}()]*\}\s*=(?!=)`, String.raw`(?:\.\s*|\[\s*['"])quoted(?:Path|Word)\b`,
  // The same under another name: all it does is put plain double quotes round what it is given.
  String.raw`\b(?:const|let|var)\s+\w+\s*=\s*\(?(\w+)\)?\s*=>\s*(?:\{\s*return\s+)?(?:\`"\$\{\1\}"\`|'"'\s*\+\s*\1\s*\+\s*'"')`, String.raw`\bfunction\s+\w+\((\w+)\)\s*\{\s*return\s+(?:\`"\$\{\2\}"\`|'"'\s*\+\s*\2\s*\+\s*'"')`,
].join('|'));
// The lines of a script that name the file, or come by a quoting function, in any other way.
const otherWays = text => text.split(/\r?\n/).filter(line => (line.includes(QUOTING) || MAKES.test(line)) && !/^\s*\/\//.test(line) && !TAKES.test(line));
// The break list of the fallback: [the damage, what is left of the file; null: it is gone, a folder: it stands in its place]
const DAMAGE = [
  ['whole', whole => whole], ['zeroed', whole => Buffer.alloc(whole.length)], ['cut in half', whole => whole.subarray(0, whole.length >> 1)],
  ['cut before its exports', whole => whole.subarray(0, whole.indexOf('module.exports'))], ['empty', () => ''], ['throws while it loads', () => 'throw new Error("damaged");'],
  ['no function in it', () => 'module.exports = Object.freeze({ quotedPath: null });'], ['text in place of its functions', () => 'module.exports = { quotedPath: "a", quotedWord: "b" };'],
  ['a promise in place of its functions', () => 'module.exports = Promise.resolve({ quotedPath: String });'], ['a function that throws', () => 'const fails = () => { throw new Error("damaged"); }; module.exports = { quotedPath: fails, quotedWord: fails };'],
  ['gone', null], ['a folder in its place', 'folder'],
];
// Runs in a process of its own: every script loads with the real file replaced, then each line that takes a function is asked.
// The file is looked up first, from the folder of the script: a line that names a wrong folder, or a copy, gets no stand-in.
const ASKS = `const Module = require('node:module'), fs = require('node:fs');
  const { quoting, stand, files, takes, asked } = JSON.parse(fs.readFileSync(0, 'utf8')), find = Module._resolveFilename, load = Module._load, real = require.resolve(quoting), failed = [], own = {}, answers = {};
  Module._resolveFilename = function (request, ...rest) { const found = find.call(this, request, ...rest); return found === real ? stand : found; };
  Module._load = function (request, parent, main) { if (parent?.filename && request.startsWith('.')) (own[parent.filename] ||= []).push(request); return load.call(this, request, parent, main); };
  for (const file of files) { try { require(file); } catch (error) { failed.push(file + ': ' + error.message); } }
  const atTop = structuredClone(own);
  for (const [file, name, line] of takes) { try { answers[file + ' ' + name] = asked.map(new Function('require', line + '; return ' + name)(Module.createRequire(file))); } catch (error) { answers[file + ' ' + name] = error.message; } }
  process.stdout.write('\\n' + JSON.stringify({ failed, atTop, answers }), () => process.exit(0));`;
const quoting = path.join(root, 'repo', 'scripts', `${QUOTING}.cjs`);
const asked = ['C:/Users/me/code', 'C:/Users/me and you/code', '/srv/cost$', '<its manifest>'];
const plain = asked.map(at => `"${at}"`);
const ask = (stand, files, takes) => {
  const ran = spawnSync(process.execPath, ['-e', ASKS], { encoding: 'utf8', input: JSON.stringify({ quoting, stand, files, takes, asked }), windowsHide: true, timeout: 60000 });
  return JSON.parse(ran.stdout.trim().split('\n').at(-1) || 'null') ?? { failed: [ran.error?.message || ran.stderr], atTop: {}, answers: {} };
};

test('red-first: with the file that quotes a path damaged every script loads and puts plain double quotes round it, and three hooks load no Toolkit file at their top', async (t) => {
  const texts = scripts().filter(file => file !== `repo/scripts/${QUOTING}.cjs`).map(file => [path.join(root, file), fs.readFileSync(path.join(root, file), 'utf8')]);
  assert.deepEqual(texts.flatMap(([file, text]) => otherWays(text).map(line => `${path.relative(root, file)}: ${line.trim().slice(0, 160)}`)), [], 'each script takes it in the one way');
  const takes = texts.flatMap(([file, text]) => text.split(/\r?\n/).filter(line => TAKES.test(line)).map(line => [file, TAKES.exec(line)[1], line]));
  // Loading these runs nothing: they have a guard, or only export.
  const files = texts.filter(([, text]) => /require\.main\s*[!=]==?\s*module/.test(text) || (/^(?:module\.)?exports\b/m.test(text) && !text.startsWith('#!'))).map(([file]) => file);
  assert.ok(takes.length > 50 && files.length > 400, 'the scripts are listed');
  const hosts = ['claude', 'codex'].flatMap(host => [...fs.readFileSync(path.join(root, `repo/contracts/toolkit-local-bridge/${host}-plugin/hooks/hooks.json`), 'utf8').matchAll(/([\w-]+\.cjs)/g)].map(match => path.join(root, 'repo', 'scripts', match[1])));
  assert.deepEqual([...hosts, ...takes.map(([file]) => file)].filter(file => !files.includes(file)), [], 'no script that a host starts or that takes a function is left out');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-damaged-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const whole = fs.readFileSync(quoting);
  for (const [index, [damage, left]] of DAMAGE.entries()) {
    await t.test(damage, () => {
      const stand = path.join(dir, `${index}.cjs`);
      if (left === 'folder') fs.mkdirSync(stand);
      else if (left) fs.writeFileSync(stand, left(whole));
      const { failed, atTop, answers } = ask(stand, files, takes);
      assert.deepEqual(failed, []);
      const right = name => (damage === 'whole' ? asked.map({ quotedPath, quotedWord }[name]) : plain);
      assert.deepEqual(answers, Object.fromEntries(takes.map(([file, name]) => [`${file} ${name}`, right(name)])));
      for (const hook of ['toolkit-governance-hook', 'toolkit-claude-gate-launch-hook', 'toolkit-lookup-prompt-hook']) assert.deepEqual(atTop[path.join(root, 'repo', 'scripts', `${hook}.cjs`)] ?? [], [], hook);
    });
  }
});

// The line as a script takes it, from a folder.
const lineFrom = (folder, name = 'quotedPath') => `const ${name} = at => { try { return require('${folder}toolkit-printed-path.cjs').${name}(at); } catch { return \`"\${at}"\`; } };`;

// The line catches a folder that is wrong as well, and would then print plain quotes for ever on a healthy install.
// The break list of the question itself: [the script, the folder in its line, does it find the file]
test('red-first: a script whose line looks for the quoting file in the wrong folder does not get the right answers', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-folder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [NEAR, SKILL] = ['./', '../../../repo/scripts/'];
  const places = [
    ['repo/scripts/next-one.cjs', NEAR, true], ['skills/one/scripts/next-one.cjs', SKILL, true], ['repo/one/scripts/next-one.cjs', SKILL, true],
    ['repo/scripts/next-two.cjs', SKILL, false], ['skills/one/scripts/next-two.cjs', NEAR, false],
    ['repo/scripts/deeper/next-one.cjs', NEAR, false], ['repo/scripts/deeper/next-two.cjs', SKILL, true], ['skills/one/scripts/deeper/next-one.cjs', SKILL, false], ['skills/one/next-one.cjs', SKILL, false],
  ];
  const takes = places.flatMap(([file, folder]) => ['quotedPath', 'quotedWord'].map(name => [path.join(root, file), name, lineFrom(folder, name)]));
  assert.deepEqual(takes.filter(([, , line]) => !TAKES.test(line)), [], 'the search takes each of these lines for a right one');
  const { answers } = ask(quoting, [], takes);
  assert.deepEqual(answers, Object.fromEntries(places.flatMap(([file, , right]) => ['quotedPath', 'quotedWord'].map(name => [`${path.join(root, file)} ${name}`, right ? asked.map({ quotedPath, quotedWord }[name]) : plain]))));
  assert.notDeepEqual(asked.map(quotedPath), plain);
  assert.notDeepEqual(asked.map(quotedWord), plain);
  // A copy of the file beside a script answers for itself, so it is no stand-in for the damaged one.
  const [copy, beside, gone] = [path.join(dir, `${QUOTING}.cjs`), path.join(dir, 'next-one.cjs'), path.join(dir, 'gone.cjs')];
  fs.copyFileSync(quoting, copy);
  assert.deepEqual(ask(gone, [], [[beside, 'quotedPath', lineFrom(NEAR)]]).answers, { [`${beside} quotedPath`]: asked.map(quotedPath) });
});

// The break list of that search, how the next script could name the file or come by a function: [the line, is it found]
test('red-first: a script that takes a quoting function in any other way, or makes one itself, is found', () => {
  const line = lineFrom('./');
  for (const [named, right] of [
    [line, false], [line.replaceAll('quotedPath', 'quotedWord'), false], [line.replace('./', '../../../repo/scripts/'), false], ['// see toolkit-printed-path.cjs', false],
    ["const quotedPath = at => require('./toolkit-printed-path.cjs').quotedPath(at);", true], ["const { quotedPath } = require('./toolkit-printed-path.cjs');", true],
    ["const quoting = require('./toolkit-printed-path');", true], ["const quoting = () => require(path.join(__dirname, 'toolkit-printed-path.cjs'));", true],
    [line.replace('.quotedPath(at)', '.quotedWord(at)'), true], [line.replace('`"${at}"`', '`${at}`'), true], [line.replace('`"${at}"`', 'null'), true],
    [`${line} const more = require('./toolkit-printed-path.cjs');`, true], [`  ${line}`, true], [line.replace('const', 'let'), true], [`${line}\nlet more = require('./toolkit-printed-path.cjs');`, true],
    [line.replace('./', '../'), true], [line.replace('catch {', 'catch (error) { if (error.code) throw error;'), true],
    // One of its own.
    ['const quotedPath = at => `"${at}"`;', true], ['const quotedWord = (at) => `"${at}"`;', true], ['  let quotedPath=at=>`"${at}"`;', true], ['const quotedPath =', true], ['const quotedPath = JSON.stringify;', true],
    ['function quotedPath(at) { return `"${at}"`; }', true], ['async function quotedWord(at) {', true], ['  quotedPath(at) {', true], ['const say = { quotedPath: at => `"${at}"` };', true], ['const say = { quotedPath: (at) => at };', true],
    ['const quoted = at => `"${at}"`;', true], ["const inQuotes = (at) => '\"' + at + '\"';", true], ['function inQuotes(at) { return `"${at}"`; }', true], ['const inQuotes = at => { return `"${at}"`; };', true],
    // From somewhere else, the name of the file in parts included.
    ["const { quotedPath } = require('./toolkit-commands.cjs');", true], ["const { show, quotedWord: word } = require('./toolkit-commands.cjs');", true], ['const { quotedPath } = require(`./toolkit-${kind}.cjs`);', true],
    ['const say = at => require(`./toolkit-${kind}.cjs`).quotedPath(at);', true], ["const say = at => quoting['quotedPath'](at);", true], ['say(`node ${quoting.quotedPath(at)}`);', true],
    // Right: a call, a function handed on, a word of the same name, and quotes round names that are no path.
    ['say(`node ${quotedPath(at)} plan`);', false], ["return ['node', quotedPath(at), ...argv.map(quotedWord)].join(' ');", false], ['module.exports = { quotedPath, quotedWord };', false],
    ['if (quotedPath(at) === `"${at}"`) return at;', false], ['text.replace(WORDS, (all, quotedPath, barePath) => base(quotedPath || barePath));', false], ['const same = quotedPath(a) === quotedPath(b) ? { a } : { b };', false],
    ['// const quotedPath = at => `"${at}"`;', false], ['const list = names.map(name => `"${name}"`).join(\', \');', false], ['const clip = text => `"${text.slice(0, 80)}"`;', false],
  ]) assert.equal(otherWays(named).length === 1, right, named);
});

test('no Toolkit script puts quotes round a path itself, or leaves it bare, in a command it prints', () => {
  const files = scripts();
  assert.ok(files.length > 300, 'the scripts are listed');
  // The words that have a path behind them. The host itself fills in the folder of a command of hooks.json.
  const FLAGS = '--(?:add|backup|body-file|claude-cli|codex-cli|hub|manifest|out|repo-root|root|session-copy|store|worksheet)';
  const BY_HAND = new RegExp(String.raw`(?:\bnode|\bcd|\bgit -C|\bworktree (?:add|lock|move|remove|repair|unlock)(?: --?[a-z]+)*|--repo|${FLAGS})[ =]\\?"\$\{(?!CLAUDE_PLUGIN_ROOT\})`);
  // Bare: any value behind such a flag, and behind any other flag a value that is a path by its name.
  const BARE = /(?<![\w-])(--?[a-z][\w-]*)[ =]\$\{((?:[^{}]|\{[^{}]*\})*)\}/gi;
  const A_PATH = /(?:^|[^a-z])(?:at|copy|dir|file|folder|home|hub|manifest|out|path|root|script|store|tree|worksheet)$|(?:Copy|Dir|File|Folder|Home|Manifest|Path|Root|Script|Tree)\b/;
  const QUOTED = /^(?:quotedPath|quotedWord|folder)\(/;
  // Each stands behind such a flag and is right as it is: [the value, why].
  const RIGHT = new Map([
    ['shown', 'names the option in a refusal, no command'], ['WRITTEN', 'a placeholder in quotes'], ['bodyFile', 'a placeholder'], ['commands.folder', 'quoted where it is made'],
    ['store', 'an <owner>/<name>'], ['item.file', 'a note name of plain letters, checked where it is read'], ['resultsFile', 'an argument, no printed command'],
  ]);
  const bare = line => [...line.matchAll(BARE)].some(([, flag, value]) => !QUOTED.test(value) && !RIGHT.has(value) && (new RegExp(`^${FLAGS}$`).test(flag) || A_PATH.test(value)));
  const found = text => text.split('\n').filter(line => !/^\s*\/\//.test(line) && (BY_HAND.test(line) || bare(line)));
  // The break list: [the line, is it found]
  for (const [line, right] of [
    ['say(`git worktree remove "${tree}"`)', true], ['say(`git worktree remove --force "${tree}"`)', true], ['say(`run node "${script}" plan`)', true],
    ['say(`run --repo-root="${root}"`)', true], ["say(\"run node \\\"${script}\\\"\")", true], ['say(`node "${CLAUDE_PLUGIN_ROOT}/a.cjs" --repo "${root}"`)', true],
    ['say(`node ${quotedPath(guard)} --repo "${at}"`) // by hand', true], ['say(`node ${quotedPath(script)}`)', false], ['say(`node "${CLAUDE_PLUGIN_ROOT}/a.cjs"`)', false], ['  // node "${script}"', false],
    ['say(`join --manifest <its manifest> --add ${options.out}`)', true], ['say(`join --add ${quotedWord(options.out)}`)', false], ['say(`x --add ${what} --pr ${number}`)', true], ['say(`x --new-flag ${options.out}`)', true],
    ['say(`x --new-flag=${repoRoot}`)', true], ['say(`x --add ${quotedPath(a)} --log ${logFile}`)', true], ['say(`x --out ${path.join(dir, `a`)}`)', true], ['say(`x --pr ${number} --head ${sha}`)', false],
    ['say(`x --pr ${pr} --app ${args.app}`)', false], ['say(`x --profile ${profile}`)', false],
  ]) assert.equal(found(line).length === 1, right, line);
  assert.deepEqual(files.flatMap(file => found(fs.readFileSync(path.join(root, file), 'utf8')).map(line => `${file}: ${line.trim().slice(0, 160)}`)), []);
});
