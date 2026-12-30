'use strict';

// The temporary computer that the tests of the merge hold's folder check ask about a command, one per host
// and shell. Every command is made up; nothing is run. Each line that the check refuses is also asked of what holds a line
// when the check breaks off (toolkit-folder-screen.cjs, and the merge hold's own screen), which may never let it go.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const hold = require('../../scripts/toolkit-merge-hold.cjs');
const screen = require('../../scripts/toolkit-folder-screen.cjs');

// How the merge hold starts its refusal of a line for Toolkit's saved files, and for its folder.
const OWN_FILES = /^Toolkit: (?:Toolkit's user-state files|this command runs in Toolkit's own folder)/;
const slashed = folder => folder.replaceAll('\\', '/');

// A temporary computer: a managed checkout with a link out of it, a key and a file named like an option, and
// a working folder outside Toolkit's.
function computer(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-plain-reads-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  // `~` is this home too.
  for (const name of ['HOME', 'USERPROFILE']) {
    const before = process.env[name];
    process.env[name] = home;
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  const toolkit = path.join(home, '.ai-agent-toolkit');
  const checkout = path.join(toolkit, 'source', 'ai-agent-toolkit');
  const work = path.join(root, 'work');
  for (const folder of [path.join(toolkit, 'user-state'), path.join(toolkit, 'env'), path.join(checkout, 'repo'), path.join(checkout, 'keys'), path.join(checkout, 'odd'), path.join(checkout, 'links'), path.join(checkout, 'lines'), path.join(checkout, '.git'), path.join(work, 'clean'), path.join(work, 'sub'), path.join(work, '.git'), path.join(work, 'clean', 'again', 'again'), path.join(root, 'far', 'deep')]) fs.mkdirSync(folder, { recursive: true });
  for (const file of ['README.md', 'package.json', '.env', 'repo/a.cjs', 'keys/a.md', 'keys/a.key', 'odd/-a.md', 'links/a.md']) fs.writeFileSync(path.join(checkout, file), 'x\n');
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(checkout, 'links', 'out.md'), 'junction');
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(checkout, 'lines', 'a\u2028b.txt'), 'junction');
  fs.symlinkSync(home, path.join(work, 'uplink'), 'junction');
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(work, 'sub', 'inlink'), 'junction');
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(work, 'sub', 'to link'), 'junction');
  // With a space that is not the plain one, in a folder of its own: next to other files, it makes a plain `ls *.md` there one that is refused.
  fs.mkdirSync(path.join(work, 'spaced'));
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(work, 'spaced', 'to\u00a0link'), 'junction');
  fs.symlinkSync(path.join(root, 'far', 'deep'), path.join(work, 'sub', 'away'), 'junction');
  fs.symlinkSync(home, path.join(work, 'clean', 'again', 'again', 'again'), 'junction');
  fs.symlinkSync(home, path.join(root, 'far', 'deep', 'UpLink'), 'junction');
  // Windows allows no `>` in a name.
  if (process.platform !== 'win32') fs.symlinkSync(home, path.join(work, 'sub', 'up >&1 x'));
  const options = { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, environment: {},
    registryOptions: { registryPath: path.join(toolkit, 'user-state', 'repository-governance.v1.json'), testOnly: true, home } };
  const ask = (input, host) => {
    const says = hold.decide(input, { ...options, host })?.deny || '';
    const line = input.tool_input.command ?? input.tool_input.cmd;
    // A line refused only for its size reaches nothing, and a long one is asked for its time. One refused for Toolkit's folder or its
    // saved files is asked of the folder screen alone: the merge hold's own words go with its file when that is what failed.
    if (says && line.length < 5000 && !says.includes('more loops, commands or moved names than')) assert.ok((!OWN_FILES.test(says) && hold.mayMerge(input)) || screen.callMayReach(input),`refused here, but it would run if the check broke off: ${line}`);
    return says;
  };
  const names = { '{checkout}': slashed(checkout), '{toolkit}': slashed(toolkit), '{work}': slashed(work), '{home}': slashed(home) };
  const filled = text => text.replace(/\{\w+\}/g, name => names[name] ?? name);
  const tools = {
    bash: (cwd, command) => ask({ cwd, tool_name: 'Bash', tool_input: { command } }, 'claude'),
    powershell: (cwd, command) => ask({ cwd, tool_name: 'PowerShell', tool_input: { command } }, 'claude'),
    codex: (cwd, command) => ask({ cwd: os.tmpdir(), tool_name: 'exec_command', tool_input: { cmd: command, workdir: cwd } }, 'codex'),
  };
  const starts = { checkout, work, home, deep: path.join(work, 'clean', 'again') };
  return { run: ([, tool, from, command]) => tools[tool](starts[from], filled(command)) };
}

module.exports = { computer };
