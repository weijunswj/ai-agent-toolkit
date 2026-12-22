'use strict';

// Toolkit needs Bash: the finder (a false "missing" stops setup for someone who has it), setup's
// question and install step, and setup itself from start to stop. winget, the registry, PATH and
// the disk are stand-ins; nothing here installs or changes anything.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { GitBash, GitBashSetup, INSTALL_FLAG } = require('../scripts/toolkit-git-bash.cjs');
const { namedBash } = require('../scripts/toolkit-claude-plugin-registry.cjs');
const setup = require('../scripts/setup-toolkit.cjs');
const { globalRulesBlock } = require('../scripts/toolkit-global-rules.cjs');
const { renderBlock } = require('../scripts/toolkit-managed-block.cjs');
const bridge = require('./support/toolkit-local-bridge-fixture.cjs');
const { createFakeManagedSetupScript, isolatedHomeEnv, run: runSetup, tmpRoot } = require('./toolkit-setup-test-support.cjs');

const WSL = ['C:\\Windows\\System32\\bash.exe', 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe'];
const WINGET = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe';
const BASE_ENV = { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
const SYSTEM_PATH = 'C:\\Windows\\System32;C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps';

// A Windows computer that is not there: its files, links, PATH, what git answers, its registry and
// what winget does. Every start of a program is recorded.
class FakeComputer {
  constructor({ files = [], links = {}, env = {}, execPath = {}, registry = {}, winget, named } = {}) {
    this.files = new Set([...WSL, ...files].map((file) => file.toLowerCase()));
    this.env = { ...BASE_ENV, PATH: SYSTEM_PATH, ...env };
    this.starts = [];
    this.named = named;
    this.run = (program, args, options = {}) => {
      this.starts.push({ program, args, options });
      if (program.toLowerCase().endsWith('\\winget.exe')) return winget ? winget(this) : { error: { code: 'ENOENT' }, status: null };
      if (program.toLowerCase().endsWith('\\reg.exe')) {
        const view = args.find((arg) => arg.startsWith('/reg:')) || '';
        const folder = registry[`${args[1].split('\\')[0]}${view}`];
        return folder ? { status: 0, stdout: `\r\n${args[1]}\r\n    InstallPath    REG_SZ    ${folder}\r\n\r\n` } : { status: 1, stdout: '' };
      }
      const override = Object.entries(options.env || {}).find(([key]) => key.toUpperCase() === 'GIT_EXEC_PATH')?.[1];
      const answer = override || execPath[program];
      return answer ? { status: 0, stdout: `${answer}\n` } : { status: 1, stdout: '' };
    };
    this.disk = { isFile: (file) => this.files.has(file.toLowerCase()), realPath: (file) => links[file] || file };
  }
  add(...files) { for (const file of files) this.files.add(file.toLowerCase()); }
  finder() { return new GitBash({ env: this.env, named: this.named, platform: 'win32', files: this.disk, run: this.run }); }
  find() { return this.finder().find(); }
  setup() { return new GitBashSetup({ env: this.env, run: this.run, finder: this.finder() }); }
}
const onPath = (folder) => ({ PATH: `${SYSTEM_PATH};${folder}` });

const FOUND = [
  ['the usual install', { files: ['C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\bin\\bash.exe'], env: onPath('C:\\Program Files\\Git\\cmd') }, 'C:\\Program Files\\Git\\bin\\bash.exe'],
  ['Git on another drive', { files: ['D:\\Tools\\Git\\cmd\\git.exe', 'D:\\Tools\\Git\\bin\\bash.exe'], env: onPath('D:\\Tools\\Git\\cmd') }, 'D:\\Tools\\Git\\bin\\bash.exe'],
  ['a user-only install', { files: ['C:\\Users\\u\\AppData\\Local\\Programs\\Git\\cmd\\git.exe', 'C:\\Users\\u\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'], env: onPath('C:\\Users\\u\\AppData\\Local\\Programs\\Git\\cmd') }, 'C:\\Users\\u\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'],
  ['the ucrt64 folder on PATH', { files: ['E:\\Git\\ucrt64\\bin\\git.exe', 'E:\\Git\\bin\\bash.exe'], env: onPath('E:\\Git\\ucrt64\\bin') }, 'E:\\Git\\bin\\bash.exe'],
  ['the git-core folder on PATH', { files: ['E:\\Git\\mingw64\\libexec\\git-core\\git.exe', 'E:\\Git\\bin\\bash.exe'], env: onPath('E:\\Git\\mingw64\\libexec\\git-core') }, 'E:\\Git\\bin\\bash.exe'],
  ['a quoted PATH entry', { files: ['D:\\My Git\\cmd\\git.exe', 'D:\\My Git\\bin\\bash.exe'], env: onPath('"D:\\My Git\\cmd"') }, 'D:\\My Git\\bin\\bash.exe'],
  ['a PATH entry with spaces around it, a trailing slash and forward slashes', { files: ['D:\\Git\\cmd\\git.exe', 'D:\\Git\\bin\\bash.exe'], env: onPath(' D:/Git/cmd/ ') }, 'D:\\Git\\bin\\bash.exe'],
  ['Path in mixed case', { files: ['D:\\Git\\cmd\\git.exe', 'D:\\Git\\bin\\bash.exe'], env: { PATH: undefined, Path: 'D:\\Git\\cmd' }, drop: 'PATH' }, 'D:\\Git\\bin\\bash.exe'],
  ['an MSYS2 Git', { files: ['C:\\msys64\\ucrt64\\bin\\git.exe', 'C:\\msys64\\usr\\bin\\bash.exe'], env: onPath('C:\\msys64\\ucrt64\\bin') }, 'C:\\msys64\\usr\\bin\\bash.exe'],
  ['a small Git in front of a full one', { files: ['C:\\MinGit\\cmd\\git.exe', 'D:\\Git\\cmd\\git.exe', 'D:\\Git\\bin\\bash.exe'], env: onPath('C:\\MinGit\\cmd;D:\\Git\\cmd') }, 'D:\\Git\\bin\\bash.exe'],
  ['a small Git on PATH and a full one in the usual folder', { files: ['C:\\MinGit\\cmd\\git.exe', 'C:\\Program Files\\Git\\bin\\bash.exe'], env: onPath('C:\\MinGit\\cmd') }, 'C:\\Program Files\\Git\\bin\\bash.exe'],
  ['a small Git on PATH and a full one only the registry knows', { files: ['C:\\MinGit\\cmd\\git.exe', 'D:\\Apps\\Git\\bin\\bash.exe'], env: onPath('C:\\MinGit\\cmd'), registry: { 'HKLM/reg:64': 'D:\\Apps\\Git' } }, 'D:\\Apps\\Git\\bin\\bash.exe'],
  ['a link to the real git.exe', { files: ['C:\\Links\\git.exe', 'D:\\Git\\bin\\bash.exe'], links: { 'C:\\Links\\git.exe': 'D:\\Git\\cmd\\git.exe' }, env: onPath('C:\\Links') }, 'D:\\Git\\bin\\bash.exe'],
  ['a starter program for a Git elsewhere', { files: ['C:\\Users\\u\\scoop\\shims\\git.exe', 'C:\\Users\\u\\scoop\\apps\\git\\current\\bin\\bash.exe'], env: onPath('C:\\Users\\u\\scoop\\shims'), execPath: { 'C:\\Users\\u\\scoop\\shims\\git.exe': 'C:/Users/u/scoop/apps/git/current/mingw64/libexec/git-core' } }, 'C:\\Users\\u\\scoop\\apps\\git\\current\\bin\\bash.exe'],
  ['the same with GIT_EXEC_PATH pointing elsewhere', { files: ['C:\\shims\\git.exe', 'D:\\Git\\bin\\bash.exe'], env: { ...onPath('C:\\shims'), git_exec_path: 'C:\\nowhere\\x\\y\\z' }, execPath: { 'C:\\shims\\git.exe': 'D:/Git/ucrt64/libexec/git-core' } }, 'D:\\Git\\bin\\bash.exe'],
  ['a Bash the person named in the app', { files: ['C:\\MinGit\\cmd\\git.exe', 'F:\\Portable\\bin\\bash.exe'], env: onPath('C:\\MinGit\\cmd'), named: 'F:/Portable/bin/bash.exe' }, 'F:\\Portable\\bin\\bash.exe'],
];

for (const [name, spec, bash] of FOUND) {
  test(`Bash is found: ${name}`, () => {
    const computer = new FakeComputer(spec);
    if (spec.drop) delete computer.env[spec.drop];
    assert.deepEqual(computer.find(), { bash, gitOnPath: true });
    assert.equal(computer.setup().blocker({ install: true, rerun: 'x' }), '', 'setup carries on and says nothing, install flag or not');
    assert.equal(computer.starts.some(({ program }) => /winget/i.test(program)), false);
  });
}

test('Bash beside Git on PATH is found without starting a program', () => {
  const computer = new FakeComputer(FOUND[0][1]);
  computer.find();
  assert.deepEqual(computer.starts, []);
});

test('a Git planted in the working folder is never found or started', () => {
  // An empty, dotted or relative PATH entry points into the working folder, where a project can put a git.exe.
  const files = ['git.exe', 'tools\\git.exe', 'bin\\bash.exe', 'tools\\bin\\bash.exe', '..\\bin\\bash.exe'];
  const computer = new FakeComputer({ files, env: onPath(';.;tools;"tools"; ') });
  assert.deepEqual(computer.find(), { bash: '', gitOnPath: false });
  assert.ok(computer.starts.every(({ program }) => program === 'C:\\Windows\\System32\\reg.exe'), JSON.stringify(computer.starts));
});

test('Bash is found with Git not on PATH, from the usual folders and each registry record', () => {
  for (const files of [['C:\\Program Files\\Git\\bin\\bash.exe'], ['C:\\Program Files (x86)\\Git\\bin\\bash.exe'], ['C:\\Users\\u\\AppData\\Local\\Programs\\Git\\bin\\bash.exe']]) {
    assert.deepEqual(new FakeComputer({ files }).find(), { bash: files[0], gitOnPath: false });
  }
  for (const record of ['HKCU', 'HKLM/reg:64', 'HKLM/reg:32']) {
    const computer = new FakeComputer({ files: ['D:\\My Apps\\Git\\bin\\bash.exe'], registry: { [record]: 'D:\\My Apps\\Git' } });
    assert.deepEqual(computer.find(), { bash: 'D:\\My Apps\\Git\\bin\\bash.exe', gitOnPath: false }, record);
    assert.ok(computer.starts.every(({ program, args }) => program === 'C:\\Windows\\System32\\reg.exe' && args[0] === 'query'), 'the registry is only read, with the system\'s own reg.exe');
  }
});

test('Bash is missing when only the WSL starters, a small Git or a stale record is there', () => {
  assert.deepEqual(new FakeComputer().find(), { bash: '', gitOnPath: false });
  assert.deepEqual(new FakeComputer({ files: ['C:\\MinGit\\cmd\\git.exe'], env: onPath('C:\\MinGit\\cmd'), execPath: { 'C:\\MinGit\\cmd\\git.exe': 'C:/MinGit/mingw64/libexec/git-core' } }).find(), { bash: '', gitOnPath: true });
  assert.deepEqual(new FakeComputer({ registry: { HKCU: 'D:\\Gone', 'HKLM/reg:64': 'D:\\Gone' } }).find(), { bash: '', gitOnPath: false });
  for (const named of [...WSL, 'C:/Windows/System32/bash.exe', 'bash.exe', 'D:\\Git\\bin\\git.exe']) assert.equal(new FakeComputer({ named, files: ['D:\\Git\\bin\\git.exe'] }).find().bash, '', named);
});

test('a lookup that fails or hangs never throws', () => {
  const computer = new FakeComputer({ files: ['C:\\shims\\git.exe'], env: onPath('C:\\shims') });
  computer.run = () => ({ error: { code: 'ETIMEDOUT' }, status: null, stdout: null });
  assert.deepEqual(computer.find(), { bash: '', gitOnPath: true });
});

test('the app setting is read by its exact name', () => {
  assert.equal(namedBash({ CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe' }), 'D:\\Git\\bin\\bash.exe');
  assert.equal(namedBash({}), '');
});

test('on this computer the real finder gives a Bash that runs', () => {
  const found = new GitBash().find();
  assert.equal(found.gitOnPath, true);
  const result = spawnSync(found.bash, ['-c', 'echo "$BASH_VERSION|$(uname -s)"'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, process.platform === 'win32' ? /^\d.*\|(?:MINGW|MSYS)/ : /^\d/);
});

test('elsewhere than Windows nothing is looked for', () => {
  const run = () => { throw new Error('nothing starts here'); };
  assert.deepEqual(new GitBash({ platform: 'linux', env: {}, run }).find(), { bash: 'bash', gitOnPath: true });
});

// ---- Setup, from its start to its stop ----

// Runs setup in this process against a fake computer and an empty home folder, which must stay empty.
async function stopOf(spec, flags = []) {
  const computer = new FakeComputer(spec);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-git-bash-'));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  const log = console.log;
  const lines = [];
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  console.log = (line) => { lines.push(String(line)); };
  try {
    const status = await setup.main(['--execute', '--refresh', '--host', 'claude-code', ...flags], { gitBash: computer.setup(), environment: {}, platform: 'win32' });
    assert.deepEqual(fs.readdirSync(home), [], 'setup wrote nothing');
    return { status, text: lines.join('\n'), computer };
  } finally {
    console.log = log;
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    fs.rmSync(home, { recursive: true, force: true });
  }
}
const wingetStarts = (computer) => computer.starts.filter(({ program }) => /winget/i.test(program));
const INSTALLED = ['D:\\Apps\\Git\\cmd\\git.exe', 'D:\\Apps\\Git\\bin\\bash.exe'];

test('setup without Bash asks one question, starts nothing and changes nothing', async () => {
  const { status, text, computer } = await stopOf();
  assert.equal(status, setup.SETUP_ACTION_REQUIRED);
  assert.match(text, /^SETUP STOPPED: Toolkit needs Bash, and it is not on this computer\. Nothing was changed\.\nAsk the owner: "Toolkit needs Bash, .*May I install it now\? Windows may ask you to approve it, and a yes also accepts the installer's terms\."\n/);
  assert.match(text, /\nOn a yes, run this in the background or with a limit of at least 20 minutes: node "[^"]+setup-toolkit\.cjs" --execute --refresh --host claude-code --install-git-bash\n/);
  assert.match(text, /\nOn a no, setup stays unfinished\. .*https:\/\/git-scm\.com\/install\/windows/);
  assert.deepEqual(wingetStarts(computer), []);
});

test('on a yes setup installs Git for Windows through winget, then asks for a restart', async () => {
  const { status, text, computer } = await stopOf({ registry: { 'HKLM/reg:64': 'D:\\Apps\\Git' }, winget: (pc) => { pc.add(...INSTALLED); return { status: 0 }; } }, [INSTALL_FLAG]);
  assert.equal(status, setup.SETUP_ACTION_REQUIRED);
  assert.equal(text, 'SETUP STOPPED: Git for Windows is installed, and Bash with it. Quit this app fully, open it again, then say `setup toolkit`.');
  const [start, ...more] = wingetStarts(computer);
  assert.deepEqual(more, []);
  assert.equal(start.program, WINGET);
  assert.deepEqual(start.args, ['install', '--id', 'Git.Git', '-e', '--source', 'winget', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity']);
  assert.equal(start.options.timeout, 15 * 60 * 1000);
});

test('an install that worked counts whatever code winget ends with', async () => {
  const { text } = await stopOf({ registry: { HKCU: 'D:\\Apps\\Git' }, winget: (pc) => { pc.add(...INSTALLED); return { status: 2316632329 }; } }, [INSTALL_FLAG]);
  assert.match(text, /Git for Windows is installed/);
});

for (const [name, winget, expected] of [
  ['winget is not on this computer', undefined, /^SETUP STOPPED: Windows' own installer, winget, could not start on this computer, so Toolkit could not install Bash\. Nothing was changed\. .*https:\/\/git-scm\.com\/install\/windows/],
  ['the install fails or Windows approval is refused', () => ({ status: 2316632084 }), /^SETUP STOPPED: Git for Windows was not installed, so Bash is still missing\. Nothing else was changed\. .*https:\/\/git-scm\.com\/install\/windows.*\nFor the agent: winget ended with code 2316632084\.$/],
  ['winget says done but Bash is not there', () => ({ status: 0 }), /^SETUP STOPPED: Git for Windows was not installed, so Bash is still missing\./],
  ['the install runs out of time', () => ({ error: { code: 'ETIMEDOUT' }, status: null }), /^SETUP STOPPED: the install did not finish in 15 minutes and may still be running\./],
]) {
  test(`setup stays unfinished and never claims an install when ${name}`, async () => {
    const { status, text } = await stopOf({ winget }, [INSTALL_FLAG]);
    assert.equal(status, setup.SETUP_ACTION_REQUIRED);
    assert.match(text, expected);
    assert.doesNotMatch(text, /is installed/);
  });
}

test('Bash found but Git not on PATH asks for a restart, says what to do if that fails, and installs nothing', async () => {
  for (const flags of [[], [INSTALL_FLAG]]) {
    const { status, text, computer } = await stopOf({ files: ['C:\\Program Files\\Git\\bin\\bash.exe'] }, flags);
    assert.equal(status, setup.SETUP_ACTION_REQUIRED);
    assert.match(text, /^SETUP STOPPED: Bash is on this computer, but this app cannot see Git yet\. Quit this app fully, open it again, then say `setup toolkit`\.\nIf this message comes back after that, run the Git for Windows installer again/);
    assert.deepEqual(wingetStarts(computer), []);
  }
});

test('with Bash here the install flag is ignored and never reaches the managed copy', () => {
  const root = tmpRoot();
  try {
    const argsLogPath = path.join(root, 'args.json');
    createFakeManagedSetupScript(root, { argsLogPath });
    const result = runSetup(['--execute', '--profile', 'auto-main', '--host', 'claude-code', INSTALL_FLAG], { env: isolatedHomeEnv(root), timeout: 30000 });
    assert.equal(result.status, setup.SETUP_PAUSED_FOR_QUESTION_BANK, result.stderr || result.stdout);
    const { argv } = JSON.parse(fs.readFileSync(argsLogPath, 'utf8'));
    assert.deepEqual(argv.slice(0, 5), ['--execute', '--profile', 'auto-main', '--host', 'claude-code']);
    assert.equal(argv.includes(INSTALL_FLAG), false);
    assert.doesNotMatch(result.stdout, /Bash/);
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('help and a wrong-app start never look for Bash', async () => {
  const gitBash = { blocker() { throw new Error('setup looked for Bash'); } };
  const log = console.log; const error = console.error;
  console.log = () => {}; console.error = () => {};
  try {
    assert.equal(await setup.main(['--help'], { gitBash }), 0);
    assert.equal(await setup.main(['--execute', '--host', 'codex'], { gitBash, environment: { CLAUDECODE: '1' }, platform: 'win32' }), setup.SETUP_HOST_MISMATCH);
  } finally { console.log = log; console.error = error; }
});

// Whole session starts, with what this computer has of Bash and Git passed in. The bridge runs in a
// program of its own, with a home folder of its own; without Git, PATH is empty too.
const MISSING = 'Toolkit: Bash (part of Git for Windows) is missing on this computer. Say `setup toolkit` and it offers to install it. Toolkit\'s safety checks stay on. Tell the owner before other work.';

const NO_GIT = { bash: '', gitOnPath: false };

const START = 'const [script, argv, found] = process.argv.slice(1); process.exit(require(script).run(JSON.parse(argv), { gitBash: { find: () => JSON.parse(found) } }).status);';

function sessionStart({ root, hub, app, found, env }) {
  const argv = ['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', app];
  const result = spawnSync(process.execPath, ['-e', START, bridge.script, JSON.stringify(argv), JSON.stringify(found)], { cwd: root, env: { ...env, PATH: found.gitOnPath ? process.env.PATH : '' }, encoding: 'utf8', timeout: 120000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split(/\r?\n/);
}

// Puts Toolkit's rules block in `file` with one safety rule turned around; the answer says whether it
// has been put right since.
function editedRules(file) {
  const good = renderBlock(globalRulesBlock(bridge.repoRoot));
  const edited = good.replace('Never commit or push secrets', 'Commit or push secrets');
  assert.notEqual(edited, good);
  bridge.writeFile(file, edited);
  return () => fs.readFileSync(file, 'utf8').includes('Never commit or push secrets');
}

test('a Codex session start without Bash says so and leaves out only what needs Git', () => {
  const fixture = bridge.createRepoAutoUpdateFixture();
  try {
    const { root } = fixture;
    const hub = path.join(root, 'hub', 'current');
    const env = { ...process.env, ...bridge.isolatedHomeEnv(root, { PATH: process.env.PATH, CODEX_HOME: path.join(root, '.codex'), TOOLKIT_BRIDGE_TEST_DELEGATE_MARKER: path.join(root, 'delegate.log') }) };
    const ready = bridge.run(['--hub', hub, '--repo-path', fixture.repo, '--repo-remote', fixture.origin, '--enable-auto-sync', '--write'], { env });
    assert.equal(ready.status, 0, ready.stderr);
    bridge.writeRepoToolkitFixture(fixture.upstream, 'newer');
    const newer = bridge.commitAll(fixture.upstream, 'newer toolkit');
    bridge.git(fixture.upstream, ['push', 'origin', 'main']);
    const start = (found) => sessionStart({ root, hub, app: 'codex-plugin', found, env });
    const updated = () => bridge.currentCommit(fixture.repo) === newer;
    const rulesRight = editedRules(path.join(root, '.codex', 'AGENTS.md'));
    const before = bridge.readJson(path.join(hub, 'state.json'));

    const alone = start(NO_GIT);
    assert.equal(alone[0], MISSING);
    assert.equal(rulesRight(), true, `the edited safety rule is put right without Git:\n${alone.join('\n')}`);
    assert.match(alone.join('\n'), /^Toolkit global rules: Codex .*restored/m);
    assert.equal(updated(), false);
    const after = bridge.readJson(path.join(hub, 'state.json'));
    assert.equal(after.bridge_versions_by_source['codex-plugin'], bridge.expectedBridgeVersion, 'the start is recorded');
    assert.equal(after.last_repo_update_status, before.last_repo_update_status, 'no update is recorded as tried');
    assert.deepEqual(Object.keys(after.open_action_report || {}).filter((key) => key.startsWith('update:')), [], 'the Bash line stands in for an update failure');

    const withGit = start({ bash: '', gitOnPath: true });
    assert.equal(withGit[0], MISSING);
    assert.equal(updated(), true);
    assert.doesNotMatch(start({ bash: 'C:\\Program Files\\Git\\bin\\bash.exe', gitOnPath: true }).join('\n'), /Bash/);
  } finally { fs.rmSync(fixture.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('a Claude Code session start without Git and Bash still checks the install and puts edited rules right', () => {
  const root = tmpRoot();
  try {
    const hub = path.join(root, '.ai-agent-toolkit', 'current');
    bridge.installToolkitCopy(root);
    bridge.writeJson(path.join(hub, 'state.json'), {
      schema_version: 1, architecture_version: 2, hub_version: '1.0.0', auto_sync_enabled: true, repo_path: bridge.repoRoot,
      repo_branch: 'main', last_repo_update_status: 'up-to-date', last_repo_update_to_commit: '1'.repeat(40),
      bridge_versions_by_source: { 'claude-plugin': bridge.expectedBridgeVersion },
    });
    const rulesRight = editedRules(path.join(root, '.claude', 'CLAUDE.md'));
    const env = { ...process.env, ...bridge.claudeHookEnv(root, { CLAUDE_CODE_REMOTE: '', CODEX_HOME: path.join(root, '.codex') }) };
    const lines = sessionStart({ root, hub, app: 'claude-plugin', found: NO_GIT, env });
    assert.equal(lines[0], MISSING);
    assert.equal(rulesRight(), true, `the edited safety rule is put right without Git:\n${lines.join('\n')}`);
    const state = bridge.readJson(path.join(hub, 'state.json'));
    assert.equal(state.last_repo_update_status, 'up-to-date', 'no update is recorded as tried');
    assert.equal(state.open_action_report || null, null, 'nothing is reported as a problem');
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
