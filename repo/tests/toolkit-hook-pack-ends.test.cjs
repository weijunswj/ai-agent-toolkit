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
const SPEAKS_OF_IT = /\b(?:ran|run|runs|running) out of\b(?! (?:the|a|room|names)\b)|\b(?:own|our) time\b|\b(?:busy|deadline|budget|exhausted)\b|\btoo slow|\b(?:took|takes) (?:too long|(?:longer|more) than|over \d)|\bETIMEDOUT\b|\btimed? ?out\b|\bdid not (?:answer|finish|load|start|end)\b[^.]*\b(?:time|seconds|minutes)\b|\bstill [^.]*\bafter \S+ (?:seconds|minutes)\b/i;
// Texts it finds that say something else, each with why.
const SAYS_ELSE = [
  [/^\(\?|\\b|\\s|\\S/, 'a pattern that reads text, not a text a hook prints'],
  [/size limit|too big|longer than \S+ (?:characters|bytes)/, 'a size, not a time'],
];
// The parts of a text that hold one of its words in another sense, each with why. Only the part is left out, so a text
// that also speaks of time is still found.
const OTHER_SENSE = [
  [/--(?:budget|deadline)-(?:ms|seconds)\b/g, 'the name of an option'],
  [/\b(?:character pull request page|-character|page|brace|-comment|comment|-request|request) budget\b/g, 'a count of characters, braces, comments or requests'],
  [/\bover its budget \(parent \S+, task \S+, PR \S+ characters\)/g, 'a count of characters'],
  [/\bPR discovery failed, was truncated or reached its read budget\b/g, 'a count of reads'],
  [/\b(?:still )?over its \S+ s budget\b|: no budget set;|\bBudget or generator changes\b/g, 'a test file on CI, which no hook prints'],
];
// Whether a text speaks of time running out in words the pack does not read.
const missedBy = text => {
  const left = OTHER_SENSE.reduce((rest, [part]) => rest.replace(part, ''), text);
  return SPEAKS_OF_IT.test(left) && !SAYS_ELSE.some(([shape]) => shape.test(left)) && !says(text);
};

test('every text of the Toolkit scripts that says time ran out is one the pack reads so', () => {
  const folders = ['repo/scripts', 'skills/github-program-reconciler/scripts'];
  const missed = [];
  let read = 0;
  for (const folder of folders) for (const name of fs.readdirSync(path.join(ROOT, ...folder.split('/')))) {
    if (!name.endsWith('.cjs') || /^(?:toolkit-hook-pack|measure-|setup-)/.test(name)) continue;
    const lines = fs.readFileSync(path.join(ROOT, ...folder.split('/'), name), 'utf8').split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      if (/^\s*(?:\/\/|\*)/.test(line)) continue;
      for (const [, , held] of line.matchAll(/(['"`])((?:\\.|(?!\1)[^\\]){8,})\1/g)) {
        // A value put in at run time stands as a number, which is what these texts hold.
        const text = held.replace(/\$\{[^}]*\}/g, '30').replace(/\\(['"`])/g, '$1');
        if (!/[a-z] [a-z]/i.test(text) || !SPEAKS_OF_IT.test(text)) continue;
        read += 1;
        if (missedBy(text)) missed.push(`${folder}/${name}:${index + 1}: ${text.slice(0, 160)}`);
      }
    }
  }
  assert.deepEqual(missed, []);
  assert.ok(read > 60, `the scan reads the texts it is for (${read})`);
});

test('break list: a new sentence about time is found, one of the two that were missed among them', () => {
  for (const text of [
    'the lookup used all of its deadline', 'the read budget of 30 s is gone, over the 3,000-character pull request page budget',
    'the read took its whole --budget-ms budget', 'the 30-request budget and the time were both exhausted', 'its reads reached their budget',
  ]) assert.ok(missedBy(text), text);
  for (const text of ['Repository origin lookup exceeded the invocation deadline.', 'GitHub metadata could not be read within the hook budget; check access and retry']) {
    assert.ok(SPEAKS_OF_IT.test(text) && says(text), text);
  }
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
  // Node prints the crash's line of code as well as its stack, so the first has the word on both.
  for (const code of ['setTimeout(() => null.x, 1)', 'setTimeout(() => {\n  null.x;\n}, 1)', 'setTimeout(() => { throw new Error("no") }, 1)']) {
    const timer = run(code);
    assert.match(timer.stderr, /Timeout/);
    assert.ok(crashed(failureOf(timer, 'PreToolUse', 'claude')) && !ranOut(timer), timer.stderr);
  }
  // A command that hides its hook's exit code: Node's crash text tells a crash, and nothing else does.
  const hides = 'node "${CLAUDE_PLUGIN_ROOT}/a.cjs"; exit 0 # Run it again.', bare = 'node "${CLAUDE_PLUGIN_ROOT}/a.cjs"';
  const hidden = { ...run('null.x'), status: 0 };
  assert.equal(failureOf(hidden, 'PreToolUse', 'claude', hides), 'exit 0, hiding its own error');
  assert.ok(crashed(failureOf(hidden, 'PreToolUse', 'claude', hides)));
  for (const [name, result, command] of [
    ['a command that hides nothing', hidden, bare],
    ['an error text with no crash', { status: 0, stdout: '', stderr: 'a note' }, hides],
    ['a kill the shell reports', { status: 0, stdout: '', stderr: 'line 1: 1234 Killed node' }, hides],
    ['memory that ran out', { ...full, status: 0 }, hides],
    ['half an answer before the crash', { ...hidden, stdout: '{"decision":' }, hides],
  ]) assert.ok(!crashed(failureOf(result, 'PreToolUse', 'claude', command)), name);
  const own = run('process.exit(3)');
  assert.ok(crashed(failureOf(own, 'PreToolUse', 'claude')) && !ranOut(own), 'a crash of its own stands');
});
