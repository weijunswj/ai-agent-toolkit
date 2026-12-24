'use strict';

// The words and exit codes by which the hook test pack knows that a computer ran out of time or memory
// (repo/scripts/toolkit-hook-pack-ends.cjs), held against the scripts and programs that write them.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { crashed, failureOf, ranOut } = require('../scripts/toolkit-hook-pack-ends.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const says = text => ranOut({ stdout: text, stderr: '' });

// Any text that speaks of time running out, in looser words than the pack reads.
const SPEAKS_OF_IT = /\b(?:ran|run|runs|running) out of\b(?! (?:the|a|room|names)\b)|\b(?:own|our) time\b|\bdeadline\b(?=[^.]*\b(?:pass|expire|exceed|gone|over|reach))|\bbusy\b|\btoo slow|\b(?:took|takes) (?:too long|(?:longer|more) than|over \d)|\bETIMEDOUT\b|\btimed? ?out\b|\bdid not (?:answer|finish|load|start|end)\b[^.]*\b(?:time|seconds|minutes)\b|\bstill [^.]*\bafter \S+ (?:seconds|minutes)\b/i;
// Texts it finds that say something else, each with why.
const SAYS_ELSE = [
  [/^\(\?|\\b|\\s|\\S/, 'a pattern that reads text, not a text a hook prints'],
  [/size limit|too big|longer than \S+ (?:characters|bytes)/, 'a size, not a time'],
];

test('every text of the Toolkit scripts that says time ran out is one the pack reads so', () => {
  const folders = ['repo/scripts', 'skills/github-program-reconciler/scripts'];
  const missed = [];
  let read = 0;
  for (const folder of folders) for (const name of fs.readdirSync(path.join(ROOT, ...folder.split('/')))) {
    if (!name.endsWith('.cjs') || /^(?:toolkit-hook-pack|measure-|setup-)/.test(name)) continue;
    const lines = fs.readFileSync(path.join(ROOT, ...folder.split('/'), name), 'utf8').split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      if (/^\s*(?:\/\/|\*)/.test(line)) continue;
      for (const [, , held] of line.matchAll(/(['"`])((?:\\.|(?!\1).){8,})\1/g)) {
        // A value put in at run time stands as a number, which is what these texts hold.
        const text = held.replace(/\$\{[^}]*\}/g, '30').replace(/\\(['"`])/g, '$1');
        if (!/[a-z] [a-z]/i.test(text) || !SPEAKS_OF_IT.test(text) || SAYS_ELSE.some(([shape]) => shape.test(text))) continue;
        read += 1;
        if (!says(text)) missed.push(`${folder}/${name}:${index + 1}: ${text.slice(0, 160)}`);
      }
    }
  }
  assert.deepEqual(missed, []);
  assert.ok(read > 60, `the scan reads the texts it is for (${read})`);
});

test('the real hooks that stop their own check say so in words the pack reads', async () => {
  const codex = require('../scripts/toolkit-codex-helper-hook.cjs');
  const claude = require('../scripts/toolkit-claude-attribution-hook.cjs');
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' } });
  for (const { stalled } of await Promise.all([claude.checkInOwnProcess(input, { loadMs: 1 }), codex.decideInOwnProcess(input, { loadMs: 1 }), codex.decideInOwnProcess(input, { answerMs: 1 })])) assert.ok(says(stalled), stalled);
});

test('red-first: a real program whose own program ran out of time, or whose memory ran out, is no crash of its own', () => {
  const run = (code, ...flags) => spawnSync(process.execPath, [...flags, '-e', code], { encoding: 'utf8', timeout: 60000 });
  const slow = run("require('node:child_process').execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { timeout: 200 })");
  assert.match(slow.stderr, /ETIMEDOUT/);
  assert.ok(ranOut(slow), slow.stderr.slice(0, 300));
  const full = run('const all = []; for (;;) all.push(new Array(1e4).fill({}));', '--max-old-space-size=8');
  assert.notEqual(full.status, 0);
  assert.ok(ranOut(full), full.stderr.slice(0, 300));
  assert.ok(!crashed(failureOf(full, 'PreToolUse', 'claude')), failureOf(full, 'PreToolUse', 'claude'));
  const own = run('process.exit(3)');
  assert.ok(crashed(failureOf(own, 'PreToolUse', 'claude')) && !ranOut(own), 'a crash of its own stands');
});
