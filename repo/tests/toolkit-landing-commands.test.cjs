'use strict';

// The landing commands Toolkit names for an agent match the owner's installed allow lines, and a landing
// step Claude Code's auto mode refused is answered on its retry. The failure (10 Dec 2026): train PR 1988
// was refused three times (named by the checkout path, then by a plain merge, then piped) and PRs 1984 and
// 1989 once each, and every time the owner had to type the merge line.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const permissions = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-permissions.cjs'));
const { LandingCommands } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-landing-commands.cjs'));
const refused = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-refused-landing.cjs'));

const HEAD = 'a'.repeat(40);
const SCRIPTS = ['skills/github-program-reconciler/scripts/programme.cjs', 'repo/scripts/toolkit-merge-train.cjs', 'repo/scripts/toolkit-cloud-workflows.cjs',
  'repo/scripts/toolkit-auto-merge-eligible.cjs', 'repo/scripts/toolkit-landed-check.cjs', 'repo/scripts/toolkit-permissions.cjs', 'repo/scripts/toolkit-store.cjs',
  'repo/scripts/toolkit-cleanup.cjs', 'repo/scripts/toolkit-governance.cjs'];

// A temporary computer whose Toolkit record points at a managed checkout holding the scripts.
function computer(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const toolkit = path.join(home, 'Toolkit');
  for (const script of SCRIPTS) { fs.mkdirSync(path.dirname(path.join(toolkit, script)), { recursive: true }); fs.writeFileSync(path.join(toolkit, script), ''); }
  fs.mkdirSync(path.join(home, '.ai-agent-toolkit', 'current'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: toolkit }));
  return { home, toolkit: toolkit.replace(/\\/g, '/') };
}

// Every Bash allow line the owner's permission block holds on this computer.
function allowLines(home) {
  const built = new permissions.PermissionBlocks({ home, cwd: home }).build({ host: 'claude' });
  const lines = [];
  const walk = value => {
    if (typeof value === 'string') { if (/^Bash\(/.test(value)) lines.push(value); }
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(built.blocks);
  assert.ok(lines.length > 0, 'the block holds allow lines');
  return lines;
}

const allowed = (lines, command) => lines.some(line => permissions.allowLineMatches(line, command));

test('the land and refresh land commands Toolkit names match an allow line of the owner\'s block, by the installed path, alone', t => {
  const { home, toolkit } = computer(t);
  const lines = allowLines(home);
  const commands = new LandingCommands({ userHome: home });
  const land = commands.land(`--manifest train.json --pr 7 --head ${HEAD}`);
  const refresh = commands.landRefresh('C:/Users/example/repo');
  for (const command of [land, refresh]) {
    assert.ok(allowed(lines, command), `allowed: ${command}`);
    assert.ok(command.startsWith(`node "${toolkit}/repo/scripts/`), command);
    assert.doesNotMatch(command, /node repo\/scripts\//);
  }
  // The forms that were refused: the checkout's path, and the installed path piped.
  assert.equal(allowed(lines, `node repo/scripts/toolkit-merge-train.cjs land --manifest train.json --pr 7 --head ${HEAD}`), false);
  assert.throws(() => commands.land(`--manifest train.json --pr 7 --head ${HEAD} | tail -5`), /alone/);
  assert.throws(() => commands.land(`--manifest train.json --pr 7 --head ${HEAD} > out.txt`), /alone/);
  assert.throws(() => commands.land('--pr 7; gh pr merge 7'), /alone/);
  // A placeholder the agent fills in is not a redirection.
  assert.ok(allowed(lines, commands.land('--manifest <file> --pr <train PR> --head <its full head>')));
});

test('the eligibility check and the lone merge name the installed copy, check first, merge in its exact shape', t => {
  const { home, toolkit } = computer(t);
  const commands = new LandingCommands({ userHome: home });
  const text = commands.alone({ pr: 12, head: HEAD, base: 'origin/main' });
  const check = text.indexOf(`node "${toolkit}/repo/scripts/toolkit-auto-merge-eligible.cjs" --base origin/main --head ${HEAD} --body-file `);
  const merge = text.indexOf(`gh pr merge 12 --merge --match-head-commit ${HEAD}`);
  assert.ok(check > 0 && merge > check, text);
  assert.doesNotMatch(text, /--repo|\| /);
  assert.equal(LandingCommands.merge(12, HEAD), `gh pr merge 12 --merge --match-head-commit ${HEAD}`);
});

test('a refused landing step is noted for its session and exact call, used once, and forgotten after five minutes', t => {
  const { home } = computer(t);
  let now = Date.parse('2026-12-10T10:00:00Z');
  const registryOptions = { testOnly: true, userHome: home };
  const store = () => new refused.RefusedLandings({ registryOptions, now: () => now });
  const land = { session_id: 's1', tool_name: 'Bash', tool_input: { command: `node "x/repo/scripts/toolkit-merge-train.cjs" land --manifest m.json --pr 7 --head ${HEAD} | tail -5` } };
  assert.equal(refused.RefusedLandings.kindOf(land), 'land');
  assert.equal(refused.RefusedLandings.kindOf({ tool_name: 'Bash', tool_input: { command: `gh pr merge 5 --merge --match-head-commit ${HEAD}` } }), 'merge');
  assert.equal(refused.RefusedLandings.kindOf({ tool_name: 'Bash', tool_input: { command: 'node x/toolkit-cloud-workflows.cjs --repo "C:/r" --land-refresh' } }), 'refresh');
  assert.equal(refused.RefusedLandings.kindOf({ tool_name: 'Bash', tool_input: { command: 'echo probe' } }), null);
  assert.equal(refused.RefusedLandings.kindOf({ tool_name: 'Write', tool_input: { command: 'gh pr merge 5' } }), null);
  assert.equal(store().note({ ...land, session_id: undefined }), false, 'no session, no note');
  assert.equal(store().note(land), true);
  assert.equal(store().take({ ...land, session_id: 's2' }), null, 'another session');
  assert.equal(store().take({ ...land, tool_input: { command: `${land.tool_input.command} ` } }), null, 'another call');
  assert.equal(store().take(land).kind, 'land');
  assert.equal(store().take(land), null, 'used once');
  store().note(land);
  now += refused.TTL_MS;
  assert.equal(store().take(land), null, 'expired');
});

test('a retried refused land gets its exact allowed command; a retried refused merge gets the merge card', t => {
  const { home, toolkit } = computer(t);
  const registryOptions = { testOnly: true, userHome: home };
  const now = () => Date.parse('2026-12-10T10:00:00Z');
  const land = { session_id: 's1', tool_name: 'Bash', tool_input: { command: `node "x/repo/scripts/toolkit-merge-train.cjs" land --manifest m.json --pr 7 --head ${HEAD} | tail -5` } };
  new refused.RefusedLandings({ registryOptions, now }).note(land);
  const answer = refused.refusedAnswer(land, { registryOptions, now });
  assert.match(answer.deny, new RegExp(`Run exactly this instead, as its own call: node "${toolkit}/repo/scripts/toolkit-merge-train\\.cjs" land --manifest m\\.json --pr 7 --head ${HEAD} Then`));
  assert.ok(allowed(allowLines(home), `node "${toolkit}/repo/scripts/toolkit-merge-train.cjs" land --manifest m.json --pr 7 --head ${HEAD}`));
  assert.equal(refused.refusedAnswer(land, { registryOptions, now }), null, 'answered once');
  // A refused land that already was the exact allowed command: the allow line is missing on this
  // computer, so naming the same command would loop (red before: "Run exactly this instead" named it).
  const exactLand = { ...land, tool_input: { command: `node "${toolkit}/repo/scripts/toolkit-merge-train.cjs" land --manifest m.json --pr 7 --head ${HEAD}` } };
  new refused.RefusedLandings({ registryOptions, now }).note(exactLand);
  const missing = refused.refusedAnswer(exactLand, { registryOptions, now }).deny;
  assert.doesNotMatch(missing, /Run exactly this instead/);
  assert.match(missing, /allow line for it is missing on this computer/);
  assert.match(missing, /`toolkit permissions`/);

  const merge = { session_id: 's1', tool_name: 'Bash', tool_input: { command: `gh pr merge 5 --merge --match-head-commit ${HEAD} --repo owner/name` } };
  new refused.RefusedLandings({ registryOptions, now }).note(merge);
  const calls = [];
  const mergeHold = { refusedMergeAnswer: (input, options) => { calls.push([input, options.host]); return { deny: 'card' }; } };
  assert.deepEqual(refused.refusedAnswer(merge, { registryOptions, now, mergeHold, host: 'claude' }), { deny: 'card' });
  assert.deepEqual(calls, [[merge, 'claude']]);
});
