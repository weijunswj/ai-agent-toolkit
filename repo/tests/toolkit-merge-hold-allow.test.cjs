'use strict';

// The host allow (#827, owner option A, INT-TK421-1497): once the merge hold has checked a merge in
// full, the Claude Code hook tells the host "allow" for that one exact command, so auto mode does not
// refuse a merge the owner's switch, typed line or card tap already approved. The closure matrix: route
// x call shape x host x pass. Only the Claude Code hook, in a local session, for exactly
// `gh pr merge N --merge --match-head-commit <40 hex>` as the whole Bash or PowerShell command, on a
// standing, typed or card route, gives it; every other call is judged as before and gets no allow.
// Red before: the hook never gave an allow (the merge hold returned only refusals).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

require('./support/broken-hold-agrees.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const hook = require('../scripts/toolkit-governance-hook.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { SLUG, context, git } = require('./support/refresh-proof-fixture.cjs');
const { NEWEST, allowedFor, signedIn } = require('./support/own-account-github.cjs');

// The closure check allows, and the signed-in account opened the pull request (own-account-github.cjs).
const allowed = allowedFor();
const OTHER = 'c'.repeat(40);

// One governed fixture for the file (task auto-merge on), with an owner-started session and a pull
// request head that changes only a note, so it is in the standing scope.
const cleanups = [];
test.after(() => { for (const clean of cleanups) clean(); });
let shared = null;
function setup() {
  if (shared) return shared;
  const ctx = context({ after: clean => cleanups.push(clean) });
  git(ctx.repo, ['checkout', '-q', '-B', 'task', ctx.main]);
  fs.writeFileSync(path.join(ctx.repo, 'notes.md'), 'a note\n');
  git(ctx.repo, ['add', '-A']);
  git(ctx.repo, ['commit', '-q', '-m', 'a note']);
  ctx.head = git(ctx.repo, ['rev-parse', 'HEAD']);
  git(ctx.repo, ['checkout', '-q', 'feature']);
  ctx.session = 'owner-session';
  gate.startSession({ session_id: ctx.session, source: 'startup', cwd: ctx.repo }, { registryOptions: ctx.registryOptions, environment: {}, host: 'claude' });
  ctx.call = (command, { tool = 'Bash', extra = {} } = {}) => ({ cwd: ctx.repo, session_id: ctx.session, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command, ...extra } });
  // What the Claude Code hook tells the host: { allow }, { deny } or null (it says nothing).
  ctx.hook = (input, options = {}) => {
    const out = hook.respond('PreToolUse', input, { registryOptions: ctx.registryOptions, environment: {}, closureGuard: allowed, transport: signedIn(undefined, undefined, ctx.repo), loneLanding: () => null, ...options }).hookSpecificOutput || {};
    return out.permissionDecision ? { [out.permissionDecision]: out.permissionDecisionReason } : null;
  };
  ctx.typed = prompt => hold.recordPrompt({ cwd: ctx.repo, prompt, session_id: ctx.session }, { environment: {}, registryOptions: ctx.registryOptions });
  ctx.tapped = (pr, sha) => new hold.MergeApprovals({ registryOptions: ctx.registryOptions }).add([{ repository: SLUG, pr, sha, session: ctx.session, card: true }]);
  shared = ctx;
  return ctx;
}

const exact = (pr, sha) => `gh pr merge ${pr} --merge --match-head-commit ${sha}`;
const allowFor = (pr, sha, why) => ({ allow: `Toolkit's merge hold checked this exact merge of ${SLUG}#${pr} at ${sha.slice(0, 7)}: ${why}, and the pull request's closing references were read. Claude Code's own deny and ask rules still apply.` });
const WHY = {
  standing: 'task auto-merge is on for this repository and the change is in its scope',
  typed: 'the user approved this merge in their own message',
  card: 'the user tapped Merge on Toolkit\'s merge card for this head',
};

test('each checked route gets the host allow for the exact command, on Bash and PowerShell', () => {
  const ctx = setup();
  assert.deepEqual(ctx.hook(ctx.call(exact(5, ctx.head))), allowFor(5, ctx.head, WHY.standing));
  assert.deepEqual(ctx.hook(ctx.call(exact(5, ctx.head), { tool: 'PowerShell' })), allowFor(5, ctx.head, WHY.standing));
  assert.deepEqual(ctx.hook(ctx.call(exact(5, ctx.head), { extra: { description: 'Merge it', timeout: 60000 } })), allowFor(5, ctx.head, WHY.standing));
  // A typed approval and a card tap: each allows once, then the next call has no approval.
  assert.equal(ctx.typed(`merge ${SLUG}#8`), 1);
  assert.deepEqual(ctx.hook(ctx.call(exact(8, OTHER))), allowFor(8, OTHER, WHY.typed));
  ctx.tapped(9, OTHER);
  assert.deepEqual(ctx.hook(ctx.call(exact(9, OTHER))), allowFor(9, OTHER, WHY.card));
  assert.ok(ctx.hook(ctx.call(exact(9, OTHER)))?.deny, 'used once');
});

test('closure matrix: every other call shape, pass, host or route gets no host allow', () => {
  const ctx = setup();
  const sha = ctx.head;
  // [what, input, options]: each is judged as before, and never allowed by the host.
  const rows = [
    ['chained after', ctx.call(`${exact(5, sha)} && echo ok`)],
    ['chained before', ctx.call(`echo ok; ${exact(5, sha)}`)],
    ['piped', ctx.call(`${exact(5, sha)} | cat`)],
    ['redirected', ctx.call(`${exact(5, sha)} > out.txt`)],
    ['a second line', ctx.call(`${exact(5, sha)}\necho ok`)],
    ['a trailing space', ctx.call(`${exact(5, sha)} `)],
    ['a leading space', ctx.call(` ${exact(5, sha)}`)],
    ['two spaces', ctx.call(exact(5, sha).replace(' --merge', '  --merge'))],
    ['--repo named', ctx.call(`gh pr merge 5 --repo ${SLUG} --merge --match-head-commit ${sha}`)],
    ['-m for --merge', ctx.call(`gh pr merge 5 -m --match-head-commit ${sha}`)],
    ['flags in another order', ctx.call(`gh pr merge 5 --match-head-commit ${sha} --merge`)],
    ['the head with =', ctx.call(`gh pr merge 5 --merge --match-head-commit=${sha}`)],
    ['a quoted gh', ctx.call(`"gh" pr merge 5 --merge --match-head-commit ${sha}`)],
    ['PowerShell call operator', ctx.call(`& gh pr merge 5 --merge --match-head-commit ${sha}`, { tool: 'PowerShell' })],
    ['a shell wrapper', ctx.call(`bash -c '${exact(5, sha)}'`)],
    ['a substitution', ctx.call(`$(echo gh) pr merge 5 --merge --match-head-commit ${sha}`)],
    ['run in the background', ctx.call(exact(5, sha), { extra: { run_in_background: true } })],
    ['the sandbox turned off', ctx.call(exact(5, sha), { extra: { dangerouslyDisableSandbox: true } })],
    ['a description that is not text', ctx.call(exact(5, sha), { extra: { description: ['x'] } })],
    ['the Monitor tool', ctx.call(exact(5, sha), { tool: 'Monitor' })],
    ['a cloud session', ctx.call(exact(5, sha)), { environment: { CLAUDE_CODE_REMOTE: 'true' } }],
    ['a closure read that did not pass', ctx.call(exact(5, sha)), { closureGuard: { checkPullRequest: () => ({ status: 'unknown', reason: 'Toolkit ran out of its own time.' }) } }],
    ['no standing for an unmarked session', { ...ctx.call(exact(5, sha)), session_id: 'executor-session' }],
  ];
  for (const [what, input, options = {}] of rows) {
    const result = ctx.hook(input, options);
    assert.equal(result?.allow, undefined, `${what}: ${JSON.stringify(result)}`);
  }
  // The merge hold names a checked merge only on a final pass that asks for it: never the pre-pass,
  // never the Codex hook (which does not ask), never by default.
  const options = { registryOptions: ctx.registryOptions, environment: {}, closureGuard: allowed, transport: signedIn(undefined, undefined, ctx.repo) };
  assert.equal(hold.decide(ctx.call(exact(5, sha)), { ...options, host: 'claude', consume: false, checked: true }), null, 'pre-pass');
  assert.equal(hold.decide(ctx.call(exact(5, sha)), { ...options, host: 'codex' }), null, 'Codex');
  assert.equal(hold.decide(ctx.call(exact(5, sha)), { ...options, host: 'claude' }), null, 'by default');
  assert.equal(hold.decide(ctx.call(exact(5, sha)), { ...options, host: 'claude', checked: true }).checked.command, exact(5, sha));
  // Two merges in one call, each one approved: judged as before, no allow.
  assert.equal(ctx.typed(`merge ${SLUG}#8`), 1);
  ctx.tapped(9, OTHER);
  const two = ctx.hook(ctx.call(`${exact(8, OTHER)}; ${exact(9, OTHER)}`));
  assert.equal(two?.allow, undefined, JSON.stringify(two));
  // An approval for another head is refused as before.
  assert.equal(ctx.typed(`merge ${SLUG}#11 at 62405eb`), 1);
  assert.match(ctx.hook(ctx.call(exact(11, 'd'.repeat(40))))?.deny || '', /approved .* but this merge names/);
});

// #1934 S2: through the Claude Code hook, task auto-merge of another account's pull request gets no
// allow: the refusal shows the merge card first and names the account that opened it, and the user's
// tap on that card lands it, once. Red on the parent: the hook allowed it on the standing answer.
test('another account\'s pull request: the hook offers the merge card naming that account, and the tap lands it', () => {
  const ctx = setup();
  const theirs = { closureGuard: allowedFor('teammate-2') };
  const sha = ctx.head;
  const refused = ctx.hook(ctx.call(exact(12, sha)), theirs);
  assert.equal(refused?.allow, undefined, JSON.stringify(refused));
  assert.match(refused?.deny || '', /^Toolkit: Toolkit's merge card is how the user approves this merge/, 'the card leads');
  assert.match(refused.deny, /was opened by teammate-2, not fixture-owner/, 'and the reason names the account');
  assert.match(refused.deny, /Say in the merge summary that teammate-2 opened it/);
  ctx.tapped(12, sha);
  assert.match(ctx.hook(ctx.call(exact(12, sha)), theirs)?.allow || '', /the user tapped Merge on Toolkit's merge card/, 'the tap lands it');
  assert.match(ctx.hook(ctx.call(exact(12, sha)), theirs)?.deny || '', /opened by teammate-2/, 'once');
});

test('the host-allow shape reader is default-deny', () => {
  const sha = 'a'.repeat(40);
  const checked = command => ({ checked: { command, why: 'Checked.' } });
  const good = { tool_name: 'Bash', tool_input: { command: exact(5, sha) } };
  assert.equal(hook.hostAllow(good, checked(exact(5, sha))), 'Checked. Claude Code\'s own deny and ask rules still apply.');
  // Only the command the merge hold checked, character for character.
  const reads = text => hook.hostAllow({ tool_name: 'Bash', tool_input: { command: text } }, checked(exact(5, sha))) !== null;
  hostile.expectDefaultDeny(assert, reads, hostile.shapes);
  hostile.expectDefaultDeny(assert, reads, hostile.variants(`${exact(5, sha)}\necho ok`));
  for (const command of [`${exact(5, sha)}\n`, `${exact(5, sha)}\r`, `${exact(5, sha)} `, exact(5, sha.toUpperCase()), exact(6, sha)]) assert.equal(reads(command), false, JSON.stringify(command));
  // Nothing checked, or a checked merge with no command, gives nothing.
  for (const merge of [null, undefined, {}, { deny: 'x' }, { checked: null }, { checked: { why: 'x' } }, { checked: { command: exact(5, sha) } }]) assert.equal(hook.hostAllow(good, merge), null, JSON.stringify(merge));
  for (const input of [null, {}, { tool_name: 'Bash' }, { tool_name: 'Bash', tool_input: [exact(5, sha)] }, { tool_name: 'exec_command', tool_input: { command: exact(5, sha) } }, { tool_name: 'bash', tool_input: { command: exact(5, sha) } }]) assert.equal(hook.hostAllow(input, checked(exact(5, sha))), null, JSON.stringify(input));
});

// #1585: the hook's 90-second deadline is room for a merge's GitHub reads, never a wait. With each
// GitHub read taking 1 s, calls that are not merges read nothing and answer at once.
test('with GitHub slow, calls that are not merges read nothing and answer at once', () => {
  const ctx = setup();
  const reads = [];
  const github = signedIn(undefined, undefined, ctx.repo);
  const transport = { request(method, endpoint, body) { reads.push(endpoint); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); return github.request(method, endpoint, body); } };
  assert.equal(hook.eventDeadlineMs('PreToolUse'), hook.PRE_TOOL_DEADLINE_MS);
  assert.ok(hook.PRE_TOOL_DEADLINE_MS >= 60000, 'room for a train with several closing issues at 1 s per read');
  for (const event of ['UserPromptSubmit', 'PostToolUse', 'SessionStart', 'Stop']) assert.equal(hook.eventDeadlineMs(event), hook.OTHER_EVENT_DEADLINE_MS);
  // Waits are counted, not timed: a busy computer makes none, and a hook that waits for anything makes one.
  const wait = Atomics.wait; let waits = 0;
  Atomics.wait = (...args) => { waits += 1; return wait(...args); };
  try {
    for (const command of ['git status', 'gh pr view 5 --json title', 'node repo/scripts/run-tests.cjs --changed', 'gh pr merge --help']) {
      ctx.hook(ctx.call(command), { closureGuard: undefined, transport });
    }
  } finally { Atomics.wait = wait; }
  assert.deepEqual([reads, waits], [[], 0]);
  // The merge itself spends reads on the same slow transport: where the default branch is, then its pull request in
  // the closing check's one call, read on its own when GitHub refuses that (as this transport does).
  ctx.hook(ctx.call(exact(5, ctx.head)), { closureGuard: undefined, transport });
  assert.ok(NEWEST.test(reads[0]) && reads[1] === 'graphql' && /pulls\/5$/.test(reads[2]), JSON.stringify(reads));
});

// #1585 (PR 1954 G2 L3): run as a command, the hook counts its deadline from its process start
// (performance.now() is the time since then), so a call that starts late, or reads GitHub slowly,
// gets Toolkit's own-time refusal before the host's 120 s stop. hook-clock.cjs moves the clock.
test('as a command, the PreToolUse deadline counts from the process start', () => {
  const ctx = setup();
  const { runMain } = require('./support/hook-clock.cjs');
  const transport = { request: () => { throw new Error('no read starts with no time left'); } };
  const call = ctx.call(exact(5, ctx.head));
  const options = { registryOptions: ctx.registryOptions, environment: {}, transport, loneLanding: () => null };
  // 1 s left of the 90 s: no GitHub read starts, and the reason says Toolkit's time ran out.
  const late = runMain(hook, 'PreToolUse', call, options, hook.PRE_TOOL_DEADLINE_MS - 1000).hookSpecificOutput;
  assert.equal(late.permissionDecision, 'deny');
  assert.match(late.permissionDecisionReason, /ran out of its own time/);
  // Early in the process the same call reads GitHub (the slow-start row's late start leaves time).
  const reads = [];
  const github = signedIn(undefined, undefined, ctx.repo);
  const early = runMain(hook, 'PreToolUse', call, { ...options, transport: { request(method, endpoint, body) { reads.push(endpoint); return github.request(method, endpoint, body); } } }, 1000).hookSpecificOutput;
  assert.ok(NEWEST.test(reads[0]) && reads[1] === 'graphql' && /pulls\/5$/.test(reads[2]), JSON.stringify(reads));
  assert.doesNotMatch(early.permissionDecisionReason || '', /ran out of its own time/);
});

// PR 1967 G2 M3: braced words that spend the shell reader's brace budget refuse, with that reason, a
// command that may merge or push, as written or spelled (pu{s,}h), in the merge hold and through the
// Claude Code hook, and leave any other command alone. Red before: the reader had no brace limit, so
// no refusal gave this reason.
test('a command whose brace expansions spend the reader budget is refused where it may merge or push', () => {
  const ctx = setup();
  const decide = command => hold.decide(ctx.call(command), { registryOptions: ctx.registryOptions, environment: {}, closureGuard: allowed });
  const pad = ` ${'{,}'.repeat(13)}`.repeat(10000);
  hostile.quick(assert, () => {
    for (const command of [`git push origin main${pad}`, `git pu{s,}h origin main${pad}`, `gh pr merge 5${pad}`]) assert.match(decide(command)?.deny || '', /brace expansions/, command.slice(0, 30));
    assert.equal(decide(`echo hello${pad}`), null, 'braces with no merge or push');
    assert.match(ctx.hook(ctx.call(`git push origin main${pad}`)).deny || '', /brace expansions/);
  }, pad.repeat(5), 10000);
});

// PR 1967 G2d L5: the spelled-merge check reads each segment the split way finds (which ignores
// quotes) with the whole command's one brace budget. Red before: each segment had its own budget, so a
// quoted text of 10,000 `; merge <12 empty groups>` pieces, cheap for the whole-text reading, took
// many seconds in the segment reads.
test('the spelled-merge segment reads share the command\'s one brace budget', () => {
  const ctx = setup();
  const command = `echo '${`; merge ${'{,}'.repeat(12)}`.repeat(10000)}'`;
  hostile.quick(assert, () => assert.match(hold.decide(ctx.call(command), { registryOptions: ctx.registryOptions, environment: {}, closureGuard: allowed })?.deny || '', /brace expansions/), command, 10000);
});
