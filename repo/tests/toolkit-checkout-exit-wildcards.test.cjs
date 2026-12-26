'use strict';

// A wildcard inside quotes: PowerShell opens one there too, so the folder guard follows it folder by folder
// (CheckoutExit.wildcardLeads) and refuses one that may open Toolkit's saved user files. A search text with the
// same characters leads nowhere and runs. Each row holds the answer before the rule and the answer now, `x` for a
// refusal and `.` for a run. Each case uses a temporary home; no real user file is read.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');

const FOLDER_REFUSAL = /runs in Toolkit's own folder or its user-state folder/;

function computer(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-quoted-wildcards-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const toolkit = path.join(home, '.ai-agent-toolkit');
  const state = path.join(toolkit, 'user-state');
  const folders = { checkout: path.join(toolkit, 'source', 'ai-agent-toolkit'), env: path.join(toolkit, 'env'), home, work: path.join(root, 'work') };
  for (const folder of [state, path.join(folders.checkout, 'repo'), folders.env, folders.work]) fs.mkdirSync(folder, { recursive: true });
  const options = { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, environment: {},
    registryOptions: { registryPath: path.join(state, 'repository-governance.v1.json'), testOnly: true, home } };
  // `{disk}` is the checkout's own, such as `C:`; the computer that runs this may keep its temporary files on another.
  const filled = command => command.replaceAll('{disk}', home.slice(0, 2)).replaceAll('{home}', home.replaceAll('\\', '/')).replaceAll('{work}', folders.work.replaceAll('\\', '/'));
  return (tool, from, command) => {
    const deny = hold.decide({ cwd: folders[from], tool_name: tool, tool_input: { command: filled(command) } }, { ...options, host: 'claude' })?.deny || '';
    if (deny) assert.match(deny, FOLDER_REFUSAL, command);
    return deny ? 'x' : '.';
  };
}

function holds(t, tool, from, rows) {
  const ask = computer(t);
  const wrong = rows.filter(([answers, command]) => ask(tool, from, command) !== answers[1]).map(([answers, command]) => `${answers} ${command}`);
  assert.deepEqual(wrong, []);
}

test('from the managed checkout, a wildcard in quotes that may open a saved user file is refused', t => holds(t, 'PowerShell', 'checkout', [
  // Each stands beside its nearest harmless form.
  ['.x', "Get-Content '../../user*/*'"], ['..', "Get-Content '../../sour*/*'"],
  ['.x', "Get-Content -Path:'../../user*/*'"], ['..', "Get-Content -Path:'../repo*/*'"],
  ['.x', "Get-Content 'README.md','../../user*/*'"], ['..', "Get-Content 'README.md','../repo*/*'"],
  ['.x', "Get-Content '../../*/*'"], ['..', "Get-Content '../*/*'"],
  ['.x', "Get-Content '..\\..\\USER-STAT?\\*'"], ['..', "Get-Content '..\\..\\USER-STAT??\\*'"],
  ['.x', "Get-Content '../../[a-z]ser-state/x'"], ['..', "Get-Content '../../[a-z]env/x'"],
  ['.x', "Get-Content '../../[]u]ser*/x'"], ['.x', "Get-Content '../../[`]u]ser*/x'"],
  ['.x', "Get-Content '../../us`er-state/x'"], ['.x', "Get-Content '..`/..`/user*/x'"], ['.x', "Get-Content '`.`./../user*/x'"],
  ['.x', "Get-Content '*/../../../user*/x'"], ['..', "Get-Content '*/../../user*/x'"],
  ['.x', "Get-Content './repo/*/../../../../user*/x'"], ['.x', "Get-Content './/repo/.//../../..//us*'"],
  ['.x', "Get-Content '{home}/.ai*/us*/*'"], ['.x', "Get-Content '{home}/*/*/*'"], ['..', "Get-Content '{home}/notes*/*'"],
  ['.x', "Get-Content 'FileSystem::{home}/.ai*/us*/*'"], ['.x', "Get-Content -Path:'Microsoft.PowerShell.Core\\FileSystem::{home}/.ai*/us*/*'"],
  ['.x', "Get-Content '~/.ai*/us*/*' -ErrorAction Stop; Get-Content '../../us*/*'"],
  ['.x', "Get-Content '../../us*' | Select-Object -First 5"], ['.x', "Set-Location '../../us*'; Get-Content x"],
  ['.x', "git log -1; Get-Content '../../us*/*'"], ['.x', 'Get-Content "../../us*/*"'],
  ['.x', "node x.cjs --from='../../us*/*'"], ['..', "node x.cjs --from='../us*/*'"],
  // A folder on the way that cannot be read, a second wildcard behind a harmless one, and a set in every name.
  ['.x', "Get-Content '{home}/missing/../.ai*/us*/*'"], ['.x', "Get-Content '../../missing/../us*/*'"], ['.x', "Get-Content 'x*','repo/*','../../us*/*'"],
  ...(process.platform === 'win32' ? [['.x', "Get-Content '{disk}../../us*/*'"]] : []), ['.x', "Get-Content '../../[tu]se[r]*[!x]state/*'"],
  ['.x', "Get-Content '\\\\?\\C:\\Users\\*\\.ai*\\us*\\*'"], ['.x', "Get-Content '\\\\.\\C:\\Users\\*\\.ai*\\us*\\*'"], ['.x', "Get-Content 'FileSystem::\\\\?\\C:\\Users\\*\\*\\*'"],
  ['.x', "Get-ChildItem -Recurse '../../../.ai*'"], ['..', "Get-ChildItem -Recurse 'repo*'"],
  ['.x', "Get-Content '\\\\localhost\\c$\\Users\\*\\.ai*\\us*\\*'"], ['.x', "Get-Content '//?/C:/Users/*/.ai*/us*/*'"],
]));

// A folder with no wildcard gets the answer its spaced form gets, in a list and right behind `-Path:`.
const BACK = process.platform === 'win32' ? 'x' : '.';
const PLAIN_FOLDERS = [
  ['xx', 'Get-ChildItem -Path ../..'], ['..', 'Get-ChildItem -Path ../repo'],
  ['.x', 'Get-ChildItem README.md,../..'], ['..', 'Get-ChildItem README.md,../repo'],
  // A backslash parts folders on Windows alone here, so elsewhere these pass, in the spaced form too.
  [`${BACK}${BACK}`, "Get-ChildItem '..\\..'"], [`.${BACK}`, "Get-ChildItem 'README.md','..\\..'"], ['..', "Get-ChildItem 'README.md','..\\repo'"],
  ['.x', 'Get-ChildItem -Path:../..'], ['..', 'Get-ChildItem -Path:../repo'],
  [`.${BACK}`, "Get-ChildItem -LiteralPath:'..\\..\\'"], ['..', "Get-ChildItem -LiteralPath:'..\\..\\env'"],
  ['.x', 'Get-ChildItem -Path:repo,../..'], ['..', 'Get-ChildItem -Path:repo,../repo'],
  ['.x', 'Get-ChildItem repo,{home}'], ['..', 'Get-ChildItem repo,{work}'],
  ['.x', 'Get-ChildItem -Path:{home}/.ai-agent-toolkit'], ['..', 'Get-ChildItem -Path:{work}'],
  ['.x', 'Get-ChildItem -Path:FileSystem::../..'], ['.x', 'Get-ChildItem repo,{home}/.ai-agent-toolkit'],
  ['.x', 'git status; Get-ChildItem repo,../..'], ['.x', 'Get-ChildItem repo,repo; Copy-Item -Path:../.. {work}'],
  ['..', "Select-String -Pattern:'a,b' README.md"], ['..', 'node x.cjs --only=a,b'],
];
test('from the managed checkout, a folder in a list or behind -Path: is judged as a spaced one', t => {
  holds(t, 'PowerShell', 'checkout', PLAIN_FOLDERS);
  // The terminal tab does not say which shell runs the line, so it is judged as PowerShell too; bash reads the list as one name.
  holds(t, 'mcp__terminal__run_in_terminal', 'checkout', [['.x', 'Get-ChildItem README.md,../..'], ['..', 'Get-ChildItem README.md,../repo'], ['.x', 'Get-ChildItem -Path:../..']]);
  holds(t, 'Bash', 'checkout', [['..', 'ls README.md,../..'], ['xx', 'ls README.md ../..']]);
});

test('from the managed checkout, a search text in quotes still runs', t => holds(t, 'PowerShell', 'checkout', [
  '\\s*x', '\\w*foo\\d+', '^\\s*[a-z]', '/.*x', '//.*', '\\(.*\\)', '\\*', '\\.[a-z]+\\.[a-z]+\\.[a-z]+', '.*', '[*?]', '[', '`', 'a,b*,c', 'name=.*', 'https://example.test/*',
  '(?:one|two)/[^/]+/three', '\\[x\\]\\(\\.\\./[^)]*\\)', '(?<=a)b?',
].map(text => ['..', `Select-String '${text}' README.md`])));

test('from Toolkit\'s env folder the same rule holds', t => {
  holds(t, 'PowerShell', 'env', [
    ['.x', "Get-Content '../us*/*'"], ['..', "Get-Content '../sou*/*'"], ['.x', "Get-Content '../*/x.json'"], ['..', "Get-Content 'x*'"],
  ]);
});
