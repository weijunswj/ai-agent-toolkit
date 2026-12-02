'use strict';

// The host allow (#827, owner option A, INT-TK421-1497): once the merge hold has checked a merge in
// full, the Claude Code hook tells the host "allow" for that one exact command, so auto mode does not
// refuse a merge the owner's switch, typed line or card tap already approved. The closure matrix: route
// x call shape x host x pass. Only the final pass of the Claude Code hook, in a local session, for
// exactly `gh pr merge N --merge --match-head-commit <40 hex>` as the whole Bash or PowerShell command,
// on a standing, typed or card route, gets it; every other call is judged as before and gets no allow.
// Red before: no allow anywhere (decide returned only refusals).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { SLUG, context, git } = require('./support/refresh-proof-fixture.cjs');

const allowed = { checkPullRequest: () => ({ status: 'allowed' }) };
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
  ctx.call = (command, { tool = 'Bash', extra = {} } = {}) => ({ cwd: ctx.repo, session_id: ctx.session, tool_name: tool, tool_input: { command, ...extra } });
  ctx.decide = (input, options = {}) => hold.decide(input, { registryOptions: ctx.registryOptions, environment: {}, host: 'claude', closureGuard: allowed, hostAllowed: true, ...options });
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
  assert.deepEqual(ctx.decide(ctx.call(exact(5, ctx.head))), allowFor(5, ctx.head, WHY.standing));
  assert.deepEqual(ctx.decide(ctx.call(exact(5, ctx.head), { tool: 'PowerShell' })), allowFor(5, ctx.head, WHY.standing));
  assert.deepEqual(ctx.decide(ctx.call(exact(5, ctx.head), { extra: { description: 'Merge it', timeout: 60000 } })), allowFor(5, ctx.head, WHY.standing));
  // A typed approval and a card tap: each allows once, then the next call has no approval.
  assert.equal(ctx.typed(`merge ${SLUG}#8`), 1);
  assert.deepEqual(ctx.decide(ctx.call(exact(8, OTHER))), allowFor(8, OTHER, WHY.typed));
  ctx.tapped(9, OTHER);
  assert.deepEqual(ctx.decide(ctx.call(exact(9, OTHER))), allowFor(9, OTHER, WHY.card));
  assert.match(ctx.decide(ctx.call(exact(9, OTHER)))?.deny || '', /changes|approval|scope|read/i, 'used once');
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
    ['the pre-pass', ctx.call(exact(5, sha)), { consume: false }],
    ['the Codex hook', ctx.call(exact(5, sha)), { host: 'codex' }],
    ['a cloud session', ctx.call(exact(5, sha)), { environment: { CLAUDE_CODE_REMOTE: 'true' } }],
    ['a caller that did not ask for it', ctx.call(exact(5, sha)), { hostAllowed: false }],
    ['a closure read that did not pass', ctx.call(exact(5, sha)), { closureGuard: { checkPullRequest: () => ({ status: 'unknown', reason: 'Toolkit ran out of its own time.' }) } }],
    ['no standing for an unmarked session', { ...ctx.call(exact(5, sha)), session_id: 'executor-session' }],
  ];
  for (const [what, input, options = {}] of rows) {
    const result = ctx.decide(input, options);
    assert.equal(result?.allow, undefined, `${what}: ${JSON.stringify(result)}`);
  }
  // Two merges in one call, each one approved: judged as before, no allow.
  assert.equal(ctx.typed(`merge ${SLUG}#8`), 1);
  ctx.tapped(9, OTHER);
  const two = ctx.decide(ctx.call(`${exact(8, OTHER)}; ${exact(9, OTHER)}`));
  assert.equal(two?.allow, undefined, JSON.stringify(two));
  // An approval for another head is refused as before.
  assert.equal(ctx.typed(`merge ${SLUG}#11 at 62405eb`), 1);
  assert.match(ctx.decide(ctx.call(exact(11, 'd'.repeat(40))))?.deny || '', /approved .* but this merge names/);
});

test('the exact-command reader is default-deny', () => {
  const sha = 'a'.repeat(40);
  const good = { tool_name: 'Bash', tool_input: { command: exact(5, sha) } };
  assert.deepEqual(hold.exactMerge(good), { pr: 5, sha });
  const reads = text => hold.exactMerge({ tool_name: 'Bash', tool_input: { command: text } }) !== null;
  hostile.expectDefaultDeny(assert, reads, hostile.shapes);
  // Every other line break, a byte order mark and tabs around the one good line.
  hostile.expectDefaultDeny(assert, reads, hostile.variants(`${exact(5, sha)}\necho ok`));
  for (const command of [exact(0, sha), exact(1234567, sha), exact('05', sha), exact(5, sha.toUpperCase()), exact(5, sha.slice(1)), exact(5, `${sha}a`), `${exact(5, sha)}\n`, `${exact(5, sha)}\r`, `${exact(5, sha)} `]) {
    assert.equal(reads(command), false, JSON.stringify(command));
  }
  for (const value of [null, undefined, 5, { command: exact(5, sha) }, [exact(5, sha)]]) assert.equal(hold.exactMerge({ tool_name: 'Bash', tool_input: { command: value } }), null);
  assert.equal(hold.exactMerge({ tool_name: 'Bash', tool_input: null }), null);
  assert.equal(hold.exactMerge(null), null);
  const timed = hostile.timing(text => hold.exactMerge({ tool_name: 'Bash', tool_input: { command: text } }), size => `gh pr merge 5 --merge --match-head-commit ${'a'.repeat(size)}`);
  assert.ok(timed.ok, timed.message);
});
