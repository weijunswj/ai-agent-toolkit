'use strict';

// Setup with a Claude command that is a Windows .cmd file. Windows then runs two programs: the wrapper (cmd.exe),
// which setup starts, and the real one behind it, which does the work. A command that hangs must be over, both
// programs of it, before setup starts the next one. Real wrappers and programs throughout; only what the command
// does is a stand-in.

require('./toolkit-test-temp-guard.cjs');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { startSetup, tmpRoot, writeFakeClaude, readFakeClaudeState } = require('./support/claude-plugin-run.cjs');

// Each program holds a named pipe of its own for as long as it runs. No later program can have its name: a process
// number can pass to another program, so none is in it.
const PIPES = '\\\\.\\pipe\\';
const runs = pipe => fs.readdirSync(PIPES).includes(pipe);
const atWork = commands => commands.filter(one => runs(one.pipe));
const names = commands => commands.map(one => one.name).join(', ');
// Ends the programs still at work: only while its own pipe is open is a number still that program's.
const endAll = (commands, kill = process.kill) => { for (const one of commands) if (runs(one.pipe)) kill(one.pid); };

// The program behind the wrapper. `plan` says what each plugin command does: 'hang' (runs on and does nothing),
// 'fail' (exits 1), 'helper' (leaves a program of its own behind, then works), anything else is the stand-in Claude's own work. It notes its number and pipe, and which earlier
// changing commands still run as it starts.
const PROGRAM = `
const fs = require('node:fs');
const path = require('node:path');
const PIPES = ${JSON.stringify(PIPES)};
const args = process.argv.slice(2);
const log = path.join(__dirname, 'commands.log');
const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'plan.json'), 'utf8'));
const name = args[0] === 'plugin' ? args[1] : args[0];
const earlier = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\\n').map(JSON.parse) : [];
const open = fs.readdirSync(PIPES);
const running = earlier.filter(one => open.includes(one.pipe) && !['--version', 'list'].includes(one.name)).map(one => one.name);
const pipe = path.basename(__dirname) + '-' + require('node:crypto').randomUUID();
require('node:net').createServer().listen(PIPES + pipe, () => {
  fs.appendFileSync(log, JSON.stringify({ name, pid: process.pid, pipe, running }) + '\\n');
  const step = plan[name];
  if (step === 'hang') setInterval(() => {}, 1000);
  else if (step === 'fail') process.exit(1);
  else if (step === 'helper') {
    require('node:child_process').spawn(process.execPath, [__filename, 'plugin', 'helper'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    const started = setInterval(() => {
      if (!fs.readFileSync(log, 'utf8').includes('"helper"')) return;
      clearInterval(started);
      require(path.join(__dirname, 'fake-claude.cjs'));
    }, 50);
  } else require(path.join(__dirname, 'fake-claude.cjs'));
}).unref();
`;

// `left`: { command: exit code }: the wrapper starts that command's program and ends without waiting for it.
function wrappedClaude({ plan = {}, left = {}, fake = {} }) {
  const dir = tmpRoot();
  writeFakeClaude(dir, { initialInstalled: true, installedVersion: '0.0.1', ...fake });
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
  fs.writeFileSync(path.join(dir, 'program.cjs'), PROGRAM);
  const real = `"${process.execPath}" "%~dp0program.cjs" %*`;
  const lines = Object.entries(left).map(([command, code]) => `if x%2==x^"${command}^" (\r\nstart "" /b ${real} >nul 2>nul\r\nping -n 2 127.0.0.1 >nul\r\nexit /b ${code}\r\n)\r\n`);
  const wrapper = path.join(dir, 'claude.cmd');
  fs.writeFileSync(wrapper, `@echo off\r\n${lines.join('')}${real}\r\n`);
  const commands = () => fs.readFileSync(path.join(dir, 'commands.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  return { dir, wrapper, commands };
}

// What setup did: its exit code, the changing commands in order with any earlier one still running beside them, and
// the commands still running once setup has ended.
async function setUp(t, scene, { limitMs = 4000, readLimitMs, ...options } = {}) {
  const { dir, wrapper, commands } = wrappedClaude(scene);
  t.after(() => endAll(commands()));
  const env = { ...process.env, CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: String(limitMs), ...(readLimitMs ? { CLAUDE_TOOLKIT_CLAUDE_CLI_TIMEOUT_MS: String(readLimitMs) } : {}) };
  const result = await startSetup('--write', wrapper, [], { env, reinstallDeadlineMs: 60000, timeout: 110000, ...options });
  const all = commands();
  const steps = all.filter(one => !['--version', 'list'].includes(one.name)).map(one => (one.running.length ? `${one.name} beside ${one.running.join(' and ')}` : one.name));
  return { ...result, dir, steps: steps.join(', '), left: names(atWork(all)), all };
}

const windowsOnly = { skip: process.platform !== 'win32' };

// Windows soon gives an ended program's number to a later one.
test('programs of one scene that had the same number one after another are told apart', windowsOnly, async (t) => {
  const { dir, commands } = wrappedClaude({ plan: { list: 'fail', update: 'fail', helper: 'hang', install: 'fail' } });
  fs.writeFileSync(path.join(dir, 'same-number.cjs'), "if (process.argv[3] !== 'install') Object.defineProperty(process, 'pid', { value: 4242 });");
  const args = command => ['--require', path.join(dir, 'same-number.cjs'), path.join(dir, 'program.cjs'), 'plugin', command];
  const run = command => spawnSync(process.execPath, args(command), { windowsHide: true });
  run('list');
  run('update');
  const helper = spawn(process.execPath, args('helper'), { stdio: 'ignore', windowsHide: true });
  const gone = new Promise(resolve => helper.once('exit', resolve));
  t.after(() => { helper.kill(); return gone; });
  while (commands().length < 3) await new Promise(resolve => setTimeout(resolve, 50));
  run('install');
  const ended = [];
  endAll(commands(), pid => ended.push(pid));
  assert.deepEqual([names(commands()), names(atWork(commands())), commands()[3].running, ended], ['list, update, helper, install', 'helper', ['helper'], [4242]]);
});

// In each scene the code before this change left the hung program running: the steps read "uninstall beside update"
// and so on, and the program was still there when setup ended.
test('a hung command behind a .cmd wrapper is over before setup starts the next one', windowsOnly, async (t) => {
  // Another program behind a wrapper of the same kind, which setup did not start.
  const bystander = wrappedClaude({ plan: { update: 'hang' } });
  const child = spawn('cmd.exe', ['/d', '/s', '/c', `"${bystander.wrapper}" plugin update`], { stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: true });
  t.after(() => child.kill());
  while (!fs.existsSync(path.join(bystander.dir, 'commands.log'))) await new Promise(resolve => setTimeout(resolve, 50));
  t.after(() => endAll(bystander.commands()));

  const [hung, ended, lingers] = await Promise.all([
    setUp(t, { plan: { update: 'hang' } }),
    setUp(t, { plan: { update: 'hang' }, left: { update: 1 } }),
    setUp(t, { fake: { lingerAfterUpdate: true } }, { limitMs: 60000 }),
  ]);
  for (const [name, run] of Object.entries({ hung, 'the wrapper ended by itself': ended })) {
    assert.equal(run.status, 0, `${name}: ${run.stderr}`);
    assert.deepEqual([run.steps, run.left], ['update, uninstall, marketplace, install', ''], name);
    assert.equal(readFakeClaudeState(run.dir).installCount, 1, name);
  }
  // An update that made its change and then stays is over too, with nothing done again.
  assert.equal(lingers.status, 0, lingers.stderr);
  assert.deepEqual([lingers.steps, lingers.left], ['update', '']);
  assert.match(lingers.stdout + lingers.stderr, /did not exit cleanly, but installed-state verification passed/);
  assert.doesNotMatch(lingers.stdout + lingers.stderr, /may still be running/);
  assert.ok(runs(bystander.commands()[0].pipe), 'a program setup did not start is left alone');
});

test('two hung commands in one setup, a hung install and a hung plugin list are each ended', windowsOnly, async (t) => {
  const [two, install, list] = await Promise.all([
    setUp(t, { plan: { update: 'fail', uninstall: 'hang' } }, { readLimitMs: 15000 }),
    setUp(t, { plan: { install: 'hang' }, fake: { initialInstalled: false } }),
    setUp(t, { plan: { list: 'hang' } }, { readLimitMs: 4000 }),
  ]);
  assert.deepEqual([two.steps, two.left], ['update, uninstall, marketplace, install', ''], two.stderr);
  assert.match(two.stdout + two.stderr, /claude plugin uninstall did not exit cleanly/);
  assert.equal(install.status, 1);
  assert.deepEqual([install.steps, install.left], ['marketplace, install', '']);
  assert.match(install.stderr, /did not produce a verified install within 4000ms/);
  assert.notEqual(list.status, 0);
  assert.deepEqual([list.steps, list.left], ['', '']);
});

// Setup itself, not the commands it runs, looks for Windows PowerShell where there is none.
function noPowerShell() {
  const preload = path.join(tmpRoot(), 'no-powershell.cjs');
  fs.writeFileSync(preload, `const cp = require('node:child_process'); const { spawnSync } = cp;
cp.spawnSync = (command, ...rest) => spawnSync(/powershell\\.exe$/i.test(command) ? command + '.missing' : command, ...rest);\n`);
  return preload;
}

test('setup stops before the next command when it cannot make sure the hung one is over', windowsOnly, async (t) => {
  const [unproven, helper] = await Promise.all([
    setUp(t, { plan: { update: 'hang' } }, { preload: noPowerShell() }),
    // An uninstall that ended well may leave a helper of its own: that is Claude's, not setup's to end.
    setUp(t, { plan: { update: 'fail', uninstall: 'helper', helper: 'hang' } }),
  ]);
  assert.equal(unproven.status, 1, unproven.stderr);
  assert.deepEqual([unproven.steps, unproven.left], ['update', 'update']);
  assert.match(unproven.stderr, /FAIL: Setup could not make sure that `claude plugin update` has ended, so it did not start the next plugin command beside it\. .*run `refresh toolkit` again\./);
  assert.match(unproven.stderr, /may still be running \(Windows PowerShell could not list the programs it started\)/);
  assert.equal(readFakeClaudeState(unproven.dir).uninstallCount, 0);
  assert.equal(helper.status, 0, helper.stderr);
  assert.equal(readFakeClaudeState(helper.dir).installCount, 1);
  assert.equal(helper.left, 'helper', JSON.stringify(helper.all));
});

test('a hung uninstall, marketplace add, install or finished update that cannot be ended is said too', windowsOnly, async (t) => {
  const preload = noPowerShell();
  const [uninstall, marketplace, install, lingers] = await Promise.all([
    // Installed from another folder, so setup goes straight to the reinstall.
    setUp(t, { plan: { uninstall: 'hang' }, fake: { initialRepoRoot: path.join(tmpRoot(), 'elsewhere') } }, { preload, readLimitMs: 8000 }),
    setUp(t, { plan: { marketplace: 'hang' }, fake: { initialInstalled: false } }, { preload, readLimitMs: 8000 }),
    setUp(t, { plan: { install: 'hang' }, fake: { initialInstalled: false } }, { preload }),
    setUp(t, { fake: { lingerAfterUpdate: true } }, { preload, limitMs: 60000 }),
  ]);
  assert.deepEqual([uninstall.status, uninstall.steps, uninstall.left], [1, 'uninstall', 'uninstall'], uninstall.stderr);
  assert.match(uninstall.stderr, /FAIL: Setup could not make sure that `claude plugin uninstall` has ended/);
  assert.deepEqual([marketplace.status, marketplace.steps, marketplace.left], [1, 'marketplace', 'marketplace'], marketplace.stderr);
  assert.match(marketplace.stderr, /FAIL: Setup could not make sure that `claude plugin marketplace add` has ended/);
  assert.deepEqual([install.status, install.steps, install.left], [1, 'marketplace, install', 'install'], install.stderr);
  // The update made its change, and nothing follows it: setup is done, and says what may still run.
  assert.deepEqual([lingers.status, lingers.steps, lingers.left], [0, 'update', 'update'], lingers.stderr);
  for (const run of [uninstall, marketplace, install, lingers]) assert.match(run.stdout + run.stderr, /may still be running \(Windows PowerShell could not list the programs it started\)/);
});
