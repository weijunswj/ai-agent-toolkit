'use strict';

// The governed rules reach a chat with its first message, however long its session start takes.
// Failure it guards: the Claude desktop app sends a chat's first request about 5 seconds after its
// session-start hooks begin and holds later session-start text back until the next message. Toolkit's
// start reads GitHub first and took 7 to 23 seconds, so 438 of 439 gate chats on one computer
// (10 to 17 December 2026) did their first turn, often their only one, without the governed rules.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const support = require('./toolkit-governed-fixture-support.cjs');
const pack = require('../scripts/toolkit-hook-pack.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');

const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'toolkit-governance-hook.cjs');
const RULES = gate.governedRulesCopy().text;
const temps = [];
test.after(() => { for (const dir of temps) removeTempFolder(dir); });

function chat(name) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'first-message-rules-'));
  temps.push(base);
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const repo = support.makeGoverned(path.join(base, 'work'), name, { home });
  const env = { ...process.env, HOME: home, USERPROFILE: home, TOOLKIT_GOVERNANCE_OFFLINE: '1' };
  for (const key of ['CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_ENV_FILE', 'TOOLKIT_HOST_SESSION', 'TOOLKIT_GATE_ROLE']) delete env[key];
  const args = event => [SCRIPT, '--event', event];
  const input = (event, extra) => JSON.stringify({ cwd: repo, session_id: name, hook_event_name: event, ...extra });
  const send = (event, extra) => {
    const result = spawnSync(process.execPath, args(event), { input: input(event, extra), env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    return pack.hookContext('claude', event, result);
  };
  // A session start that stands still in its checkout catch-up, after its GitHub read, until let go.
  const slowStart = async source => {
    const reached = path.join(base, 'reached'), go = path.join(base, 'go'), preload = path.join(base, 'slow.cjs');
    fs.writeFileSync(preload, `
const Module = require('node:module'), fs = require('node:fs'), path = require('node:path');
const load = Module._load;
Module._load = function(request, parent, main) {
  if (path.basename(request) !== 'toolkit-repo-catchup.cjs') return load.call(this, request, parent, main);
  return { catchUp() {
    fs.writeFileSync(${JSON.stringify(reached)}, '');
    while (!fs.existsSync(${JSON.stringify(go)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    return null;
  } };
};
`);
    const child = spawn(process.execPath, ['--require', preload, ...args('SessionStart')], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', over = false;
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    const ended = new Promise(resolve => { child.on('close', status => { over = true; resolve({ status, stdout, stderr }); }); });
    child.stdin.end(input('SessionStart', { source }));
    while (!fs.existsSync(reached) && !over) await new Promise(resolve => { setTimeout(resolve, 20); });
    assert.equal(over, false, `the start reached its catch-up: ${stderr}`);
    return { finish: async () => {
      fs.writeFileSync(go, '');
      const result = await ended;
      assert.equal(result.status, 0, result.stderr);
      return pack.hookContext('claude', 'SessionStart', result);
    } };
  };
  return { send, slowStart };
}

for (const source of ['startup', 'resume']) {
  test(`a first message sent while the ${source} is still running carries the governed rules, once`, async () => {
    const { send, slowStart } = chat(`slow-${source}`);
    const start = await slowStart(source);
    let first, late;
    try { first = send('UserPromptSubmit', { prompt: 'Gate: G1' }); } finally { late = await start.finish(); }
    assert.ok(first.includes(RULES), `the first message has the rules: ${first}`);
    assert.match(first, /^Toolkit governance: ENABLED for this repository\./);
    assert.ok(Buffer.byteLength(first, 'utf8') <= gate.SESSION_TEXT_LIMIT);
    assert.match(late, /Toolkit governance: ENABLED for this repository\./);
    assert.ok(!late.includes(RULES), 'the late start does not repeat them');
    assert.ok(!send('UserPromptSubmit', { prompt: 'go on' }).includes(RULES), 'the next message does not repeat them');
  });
}

test('every kind of start: the rules come once, with the next message, or with the start after a compaction', () => {
  const { send } = chat('quick-start');
  assert.ok(!send('SessionStart', { source: 'startup' }).includes(RULES));
  assert.ok(send('UserPromptSubmit', { prompt: 'Gate: G2' }).includes(RULES));
  // A compaction removes them and no message follows it in the same turn; the app waits for this start.
  assert.ok(send('SessionStart', { source: 'compact' }).includes(RULES));
  assert.ok(!send('UserPromptSubmit', { prompt: 'go on' }).includes(RULES));
  // A resumed chat may never have been shown what its last start printed, so it is given them again.
  send('SessionStart', { source: 'resume' });
  assert.ok(send('UserPromptSubmit', { prompt: 'back' }).includes(RULES));
});
