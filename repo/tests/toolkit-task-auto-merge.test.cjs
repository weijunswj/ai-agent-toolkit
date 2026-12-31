'use strict';

// App-local permission, enabled governance, pinned merge shapes and owner-only exceptions.
// Every case uses temporary repositories and homes.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const governance = require('../scripts/toolkit-governance-state.cjs');
const bindingCache = require('../scripts/toolkit-governance-binding.cjs');
const programmeState = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { BODY, LOGIN, signedIn } = require('./support/own-account-github.cjs');

// A full head SHA this computer does not have.
const UNKNOWN = '62405ebd4c27859d66036e18f13c856c645d366d';

function git(cwd, args) {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function commit(repo, file, text) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
  git(repo, ['add', file]);
  git(repo, ['commit', '-q', '-m', file]);
  return git(repo, ['rev-parse', 'HEAD']);
}

function binding(extra = {}) {
  return {
    schema: 'toolkit.programme-binding.v2',
    repository: 'owner/a',
    governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-A-' }],
    store: { kind: 'github', repository: 'owner/TRANSPORT-a', branch: 'main', path: 'state/owner/a/' },
    required_checks: ['validate'],
    ...extra,
  };
}

function context(t, host = 'codex') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-task-auto-merge-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const repo = path.join(root, 'a');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q', '-b', 'feature']);
  git(repo, ['remote', 'add', 'origin', 'https://github.com/owner/a.git']);
  // This folder's copy of the remote's default branch, then two pull request heads on it: a task
  // change (off the merge-authority list) and a CI workflow change (on it).
  const main = commit(repo, 'README.md', 'a\n');
  git(repo, ['update-ref', 'refs/remotes/origin/main', main]);
  git(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  git(repo, ['checkout', '-q', '-b', 'authority']);
  const authority = commit(repo, '.github/workflows/ci.yml', 'name: ci\n');
  git(repo, ['checkout', '-q', 'feature']);
  const head = commit(repo, 'notes.md', 'task change\n');
  const ctx = { root, repo, main, head, authority, host, registryOptions: { registryPath, testOnly: true, host, home: path.join(root, 'home') } };
  return ctx;
}

// Writes this computer's read of the binding merged on the default branch, `ageMs` old.
function merged(ctx, value, { ageMs = 0 } = {}) {
  const identity = governance.readIdentity(ctx.repo);
  const text = value === null ? null : JSON.stringify(value);
  const entry = {
    schema: bindingCache.CACHE_SCHEMA,
    repository_id: identity.repository_id,
    remote: identity.remote.canonical,
    default_branch: 'main',
    commit: ctx.main,
    fetched_at: new Date(Date.now() - ageMs).toISOString(),
    status: value === null ? 'absent' : 'present',
    bytes_sha256: text === null ? null : crypto.createHash('sha256').update(text, 'utf8').digest('hex'),
    text,
    problem: null,
  };
  const file = bindingCache.cacheFileFor(governance.userStateDirectory(ctx.registryOptions), identity.repository_id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(entry));
}

const YES = binding({ task_prs: { auto_merge: 'after-gates' } });

test('genuine standing task authority still reaches and cannot bypass closure refusal', t => {
  const ctx = context(t); merged(ctx, YES); const session = userSession(ctx);
  const input = bash(ctx, `gh pr merge 5 --merge --match-head-commit ${ctx.head}`, session);
  let calls = 0;
  const output = hold.decide(input, { registryOptions:ctx.registryOptions,environment:{},host:ctx.host, transport:signedIn(LOGIN, undefined, ctx.repo), closureGuard:{checkPullRequest(){ calls++; return {status:'refused',reason:'Open native descendants'}; }} });
  assert.match(output.deny, /Open native descendants/);
  assert.equal(calls, 1);
  assert.equal(decide(ctx,input), null);
});

// Sets the repository's switch in the merged binding this computer read: null is no switch at all.
function machine(ctx, value) {
  merged(ctx, value === null ? binding() : binding({ task_prs: { auto_merge: value } }));
}

// Plants the per-app answers older Toolkit versions saved, each saying On.
function legacyAnswers(ctx) {
  const folder = governance.userStateDirectory(ctx.registryOptions);
  fs.mkdirSync(folder, { recursive: true });
  for (const host of ['codex', 'claude-code']) fs.writeFileSync(path.join(folder, `task-auto-merge.${host}.v1.json`), `${JSON.stringify({ schema: 'toolkit.task-auto-merge-preferences.v1', host, value: 'after-gates' })}\n`);
  return folder;
}

const userSession = (ctx, id = 'user') => { gate.startSession({ session_id: id, source: 'startup', cwd: ctx.repo }, { registryOptions: ctx.registryOptions, environment: {}, host: ctx.host }); return id; };
const bash = (ctx, command, session) => ({ cwd: ctx.repo, session_id: session, tool_name: 'Bash', tool_input: { command } });
// GitHub as the merge hold reads it: the pull request (opened by `ctx.opener`, the signed-in account
// unless a test says otherwise; `ctx.openerType` 'Bot' for an App's), its commits, and the signed-in
// login (`ctx.login`; null: unread). Every read is noted in `ctx.reads`.
const decide = (ctx, input, environment = {}) => {
  const github = signedIn(ctx.login === undefined ? LOGIN : ctx.login, (method, endpoint) => {
    const pr = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(endpoint);
    if (pr) return { status: 200, json: { number: Number(pr[1]), title: 'Fixture change', body: BODY, commits: 0, head: { sha: ctx.prHead || ctx.head }, ...(ctx.opener === null ? {} : { user: { login: ctx.opener || LOGIN, type: ctx.openerType || 'User' } }) } };
    if (/\/pulls\/\d+\/commits\?/.test(endpoint)) return { status: 200, json: [] };
    return { status: 404 };
  }, ctx.repo);
  return hold.decide(input, {
    registryOptions: ctx.registryOptions, environment, host: ctx.host,
    transport: { request: (method, endpoint, body, options) => { (ctx.reads ||= []).push(endpoint); if (endpoint === 'user') (ctx.userTimeouts ||= []).push(options?.timeoutMs); return github.request(method, endpoint, body); } },
  });
};

test('terminal check names missing native session context before the repository switch', t => {
  const ctx = context(t);
  merged(ctx, YES);
  const report = hold.check({}, ctx.repo, { registryOptions: ctx.registryOptions, environment: {} });
  assert.equal(report.nativeSessionContext, false);
  assert.equal(report.reason, 'no-native-session-context');
  assert.match(report.explanation, /no native session context.*session.*hook/i);
  assert.doesNotMatch(report.explanation, /answer is not On/);
});

test('binding: task_prs.auto_merge is the one switch, valid only as off or after-gates in a version 2 binding', () => {
  assert.ok(programmeState.validateBinding(binding()));
  for (const value of ['off', 'after-gates']) assert.equal(programmeState.validateBinding(binding({ task_prs: { auto_merge: value } })).task_prs.auto_merge, value);
  assert.ok(programmeState.validateBinding(binding({ task_prs: {} })), 'an empty switch is valid and off');
  for (const task_prs of [{ auto_merge: 'on' }, { auto_merge: 'patch-minor' }, { auto_merge: 'off', extra: 1 }, null, 'after-gates']) {
    assert.throws(() => programmeState.validateBinding(binding({ task_prs })), /task_prs/, JSON.stringify(task_prs));
  }
  const v1 = { schema: 'toolkit.programme-binding.v1', repository: 'owner/a', parent_issue: 1, record_prefix: 'INT-A-', writer_prefix: 'A-', store: binding().store, required_checks: ['validate'] };
  assert.throws(() => programmeState.validateBinding({ ...v1, task_prs: { auto_merge: 'after-gates' } }), /task_prs/, 'a version 1 binding has no switch');
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'programme-state', 'binding-v2.schema.json'), 'utf8'));
  assert.deepEqual(schema.properties.task_prs.properties.auto_merge.enum, ['off', 'after-gates']);
  assert.equal(schema.properties.task_prs.additionalProperties, false);
});

for (const HOST of ['codex', 'claude-code']) {
  test(`${HOST}: resolver closure across switch values and binding states (closure matrix)`, t => {
    const ctx = context(t, HOST);
    const read = () => governance.taskAutoMerge(ctx.repo, { ...ctx.registryOptions, host: HOST });
    for (const [value, expected, reason] of [[null, 'off', 'no-switch-set'], ['off', 'off', 'repository-off'], ['after-gates', 'after-gates', 'repository-on']]) {
      machine(ctx, value);
      assert.equal(read().auto_merge, expected);
      assert.equal(read().reason, reason);
      assert.equal(read().answered, value !== null);
    }
    const on = { task_prs: { auto_merge: 'after-gates' } };
    for (const [value, options] of [
      [null, {}], [binding({ ...on, governance: 'disabled', parents: undefined, store: undefined, required_checks: undefined }), {}], [{ ...YES, repository: 'owner/b' }, {}],
      [YES, { ageMs: 25 * 60 * 60 * 1000 }],
      [{ schema: 'toolkit.programme-binding.v1', repository: 'owner/a', parent_issue: 1, record_prefix: 'INT-A-', writer_prefix: 'A-', store: YES.store, required_checks: ['validate'] }, {}],
      [{ ...YES, task_prs: { auto_merge: 'yes' } }, {}],
    ]) {
      merged(ctx, value, options);
      assert.equal(read().auto_merge, 'off', JSON.stringify(value));
      assert.equal(read().answered, false, JSON.stringify(value));
    }
    machine(ctx, null);
    legacyAnswers(ctx);
    assert.equal(read().auto_merge, 'off', 'older per-app On answers grant nothing');
    fs.mkdirSync(path.join(ctx.repo, '.github'), { recursive: true });
    fs.writeFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), JSON.stringify(YES));
    assert.equal(read().auto_merge, 'off', 'a working-tree binding grants nothing');
    assert.equal(governance.taskAutoMerge(null, ctx.registryOptions).reason, 'repository-required');
  });

  test(`${HOST}: the old per-app answers are deleted only after the repository switch is merged and read back`, t => {
    const ctx = context(t, HOST);
    const folder = legacyAnswers(ctx);
    fs.writeFileSync(path.join(folder, 'task-auto-merge.codex.v1.json.lock'), 'unfinished');
    const present = () => governance.LEGACY_TASK_ANSWERS.filter(name => fs.existsSync(path.join(folder, name)));
    for (const [value, options] of [[null, {}], [binding(), {}], [YES, { ageMs: 25 * 60 * 60 * 1000 }], [binding({ governance: 'disabled', parents: undefined, store: undefined, required_checks: undefined }), {}]]) {
      merged(ctx, value, options);
      assert.deepEqual(governance.retireLegacyTaskAnswers(ctx.repo, ctx.registryOptions), [], JSON.stringify(value));
      assert.equal(present().length, 2, 'kept before the new switch is read back');
      assert.equal(governance.legacyTaskAnswersPresent(ctx.registryOptions), true);
    }
    machine(ctx, 'off');
    assert.deepEqual(governance.retireLegacyTaskAnswers(ctx.repo, ctx.registryOptions).sort(), [...governance.LEGACY_TASK_ANSWERS].sort());
    assert.equal(present().length, 0, 'gone once an off switch is read back');
    assert.equal(fs.existsSync(path.join(folder, 'task-auto-merge.codex.v1.json.lock')), false);
    assert.equal(governance.legacyTaskAnswersPresent(ctx.registryOptions), false);
    assert.deepEqual(governance.retireLegacyTaskAnswers(ctx.repo, ctx.registryOptions), [], 'nothing left to remove');
  });

test('hold: with yes, only the pinned merge-commit merge in the user\'s own session passes without a typed approval', (t) => {
  const ctx = context(t, HOST);
  const { head: HEAD } = ctx;
  merged(ctx, YES);
  const session = userSession(ctx);
  const pass = [
    `gh pr merge 7 --merge --match-head-commit ${HEAD}`,
    `gh pr merge 7 -m --match-head-commit=${HEAD}`,
    `gh pr merge https://github.com/owner/a/pull/7 --merge --match-head-commit ${HEAD}`,
    `gh pr merge 7 --repo owner/a --merge --match-head-commit ${HEAD}`,
  ];
  for (const command of pass) assert.equal(decide(ctx, bash(ctx, command, session)), null, command);
  const refused = [
    [`gh pr merge 7 --match-head-commit ${HEAD}`, /--merge/],
    [`gh pr merge 7 --merge --match-head-commit ${HEAD.slice(0, 7)}`, /40 character/],
    [`gh pr merge 7 --merge`, /40 character/],
    [`gh pr merge 7 --merge --auto --match-head-commit ${HEAD}`, /adds --auto/],
    [`gh pr merge 7 --squash --match-head-commit ${HEAD}`, /--merge|--squash/],
    [`gh pr merge 7 --merge --rebase --match-head-commit ${HEAD}`, /adds --rebase/],
    [`gh pr merge 7 --merge --admin --match-head-commit ${HEAD}`, /adds --admin/],
    [`gh pr merge 7 --merge --delete-branch --match-head-commit ${HEAD}`, /adds --delete-branch/],
    [`gh pr merge 7 --merge --subject x --match-head-commit ${HEAD}`, /adds --subject/],
    [`gh pr merge 7 --repo owner/b --merge --match-head-commit ${HEAD}`, /another repository/],
    [`gh api -X PUT repos/owner/a/pulls/7/merge -f sha=${HEAD} -f merge_method=merge`, /API merge endpoint/],
  ];
  for (const [command, why] of refused) {
    const result = decide(ctx, bash(ctx, command, session));
    assert.ok(result && result.deny, command);
    assert.match(result.deny, why, command);
    assert.match(result.deny, /type, as plain text/, 'the refusal says how the user approves instead');
  }
});

test('hold: connector merges with yes need merge_method "merge" and the head SHA field; auto-merge stays refused', (t) => {
  const ctx = context(t, HOST);
  const { head: HEAD } = ctx;
  merged(ctx, YES);
  const session = userSession(ctx);
  const call = (tool, args) => ({ cwd: ctx.repo, session_id: session, tool_name: `mcp__github__${tool}`, tool_input: { owner: 'owner', repo: 'a', pullNumber: 7, ...args } });
  assert.equal(decide(ctx, call('merge_pull_request', { expectedHeadSha: HEAD, merge_method: 'merge' })), null);
  assert.match(decide(ctx, call('merge_pull_request', { expectedHeadSha: HEAD })).deny, /merge_method/);
  assert.match(decide(ctx, call('merge_pull_request', { expectedHeadSha: HEAD, merge_method: 'squash' })).deny, /merge_method/);
  assert.match(decide(ctx, call('merge_pull_request', { merge_method: 'merge' })).deny, /40 character/);
  assert.match(decide(ctx, call('enable_pull_request_auto_merge', { merge_method: 'merge' })).deny, /40 character|auto-merge/);
  assert.match(decide(ctx, call('enable_pull_request_auto_merge', { expectedHeadSha: HEAD, merge_method: 'merge' })).deny, /auto-merge/);
  const other = { cwd: ctx.repo, session_id: session, tool_name: 'mcp__github__merge_pull_request', tool_input: { owner: 'owner', repo: 'b', pullNumber: 7, expectedHeadSha: HEAD, merge_method: 'merge' } };
  assert.match(decide(ctx, other).deny, /another repository/);
});

test('hold: without a fresh yes, or in a session the user did not start, the typed approval is still needed', (t) => {
  const ctx = context(t, HOST);
  const { head: HEAD } = ctx;
  const command = `gh pr merge 7 --merge --match-head-commit ${HEAD}`;
  const session = userSession(ctx);
  const notApproved = /has no unused approval recorded for owner\/a#7/;
  merged(ctx, binding());
  machine(ctx, null);
  assert.match(decide(ctx, bash(ctx, command, session)).deny, notApproved, 'not answered');
  machine(ctx, 'off');
  assert.match(decide(ctx, bash(ctx, command, session)).deny, notApproved, 'answered no');
  machine(ctx, 'after-gates');
  merged(ctx, YES, { ageMs: 25 * 60 * 60 * 1000 });
  assert.match(decide(ctx, bash(ctx, command, session)).deny, notApproved, 'a stale read');
  merged(ctx, YES);
  // A chat that cannot record a typed approval says so, and does not ask for one there (#1233).
  const cannotRecord = /no unused approval is recorded for owner\/a#7 from the last day, so this merge is refused, and this chat cannot record one: [^.]+\.[\s\S]*Do not ask the user to type it again in this chat/;
  for (const [deny, why] of [
    [decide(ctx, bash(ctx, command, 'never-started')).deny, 'no session-start mark'],
    [decide(ctx, bash(ctx, command, session), { TOOLKIT_GATE_ROLE: 'G1' }).deny, 'a gate session'],
    [decide(ctx, bash(ctx, command, session), { TOOLKIT_HOST_SESSION: 'parent' }).deny, 'started by another session'],
  ]) {
    assert.match(deny, cannotRecord, why);
    assert.doesNotMatch(deny, /Ask the user to type/, why);
  }
  gate.startSession({ session_id: 'resumed', source: 'resume', cwd: ctx.repo }, { registryOptions: ctx.registryOptions });
  assert.match(decide(ctx, bash(ctx, command, 'resumed')).deny, cannotRecord, 'a resumed run with no user-started origin');
  assert.equal(decide(ctx, bash(ctx, command, session)), null, 'the user\'s own fresh session still passes');
});

test(`${HOST}: reconnect policy uses the native host and fresh startups still pass`, t => {
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const options = { registryOptions: ctx.registryOptions, environment: {}, host: HOST };
  const session = userSession(ctx);
  const input = bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.head}`, session);
  assert.equal(decide(ctx, input), null, 'fresh startup');
  gate.startSession({ session_id: session, source: 'resume', host: 'claude-code' }, options);
  const report = hold.check(input, ctx.repo, options);
  assert.equal(report.eligible, HOST === 'claude-code');
  assert.equal(report.resumeNeedsTypedMerge, HOST !== 'claude-code');
  if (HOST === 'claude-code') assert.equal(hold.check(input, ctx.repo, { ...options, host: 'claude' }).eligible, true, 'the hook uses the existing Claude alias');
  if (HOST === 'codex') {
    assert.equal(report.reason, 'resume-needs-typed-merge');
    assert.match(report.explanation, /Codex.*reconnects need a typed merge.*no reliable signal/);
    assert.match(decide(ctx, input).deny, /Codex.*reconnects need a typed merge/);
    gate.startSession({ session_id: session, source: 'startup' }, options);
    assert.equal(hold.check(input, ctx.repo, options).eligible, false, 'startup replay cannot clear the restriction');
  } else assert.equal(decide(ctx, input), null, 'Claude reconnect');
  assert.equal(decide(ctx, { ...input, session_id: userSession(ctx, 'fresh') }), null, 'a fresh id still passes');
});

test(`${HOST}: Projects approval in a resumed or launched session never grants standing task authority`, t => {
  const { wake } = require('./support/projects-approval.cjs');
  const ctx = context(t, HOST);
  merged(ctx, YES);
  for (const [index, environment] of [{}, { TOOLKIT_HOST_SESSION: 'parent' }, ...gate.LAUNCHER_MARKERS.map(key => ({ [key]: 'launcher' }))].entries()) {
    const session = `projects-${index}`;
    gate.startSession({ session_id: session, source: 'resume', cwd: ctx.repo }, { registryOptions: ctx.registryOptions });
    const command = `gh pr merge 7 --merge --match-head-commit ${ctx.head}`;
    assert.match(decide(ctx, bash(ctx, command, session), environment).deny, /no unused approval/);
    assert.equal(hold.recordPrompt({ cwd: ctx.repo, session_id: session, prompt: wake('merge owner/a#7', { id: `cmsg_${HOST}_${index}` }) }, { environment, registryOptions: ctx.registryOptions }), 1);
    assert.equal(decide(ctx, bash(ctx, command, session), environment), null);
    assert.match(decide(ctx, bash(ctx, command, session), environment).deny, /no unused approval/, 'explicit approval used, standing answer still unavailable');
    assert.match(decide(ctx, bash(ctx, command.replace('merge 7', 'merge 8'), session), environment).deny, /no unused approval/);
  }
});

test(`${HOST}: typed approval in a resumed or revoked chat records nothing; a fresh chat can approve it`, t => {
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const options = { registryOptions: ctx.registryOptions, environment: {}, host: HOST };
  const session = userSession(ctx);
  gate.startSession({ session_id: session, source: 'resume' }, {
    ...options, environment: HOST === 'claude-code' ? { TOOLKIT_HOST_SESSION: session } : {},
  });
  const input = bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.head}`, session);
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, session_id: session, prompt: 'merge 7' }, options), 0);
  assert.equal(new hold.MergeApprovals(options).find('owner/a', 7), null);
  assert.equal(hold.check(input, ctx.repo, options).eligible, false);
  for (const text of [decide(ctx, input).deny, hold.check(input, ctx.repo, options).explanation]) {
    assert.match(text, /in a new chat on this computer, as a direct Projects message to the lane, or by the Merge button on GitHub/);
    assert.match(text, /typing in this (?:reconnected|revoked) chat records no approval/);
    assert.doesNotMatch(text.split(' Ask the user to type')[0], /\bhere\b/, 'the known restricted chat is not an approval route');
  }
  const fresh = userSession(ctx, 'fresh-approval');
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, session_id: fresh, prompt: 'merge 7' }, options), 1);
  assert.equal(decide(ctx, input), null, 'computer-wide approval allows the original session once');
  assert.ok(decide(ctx, input)?.deny, 'consuming approval does not restore standing');
});

test(`${HOST}: clear under a new id has no standing but can record a typed merge`, t => {
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const options = { registryOptions: ctx.registryOptions, environment: {}, host: HOST };
  userSession(ctx, 'before-clear');
  gate.startSession({ session_id: 'after-clear', source: 'clear' }, options);
  const input = bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.head}`, 'after-clear');
  const epochs = new gate.SessionEpochs(options);
  assert.equal(epochs.origin('after-clear'), 'unknown');
  assert.equal(epochs.resumed('after-clear'), false);
  assert.equal(hold.check(input, ctx.repo, options).eligible, false);
  assert.ok(decide(ctx, input)?.deny);
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, session_id: 'after-clear', prompt: 'merge 7' }, options), 1);
  assert.equal(decide(ctx, input), null);
  assert.ok(decide(ctx, input)?.deny);
});

if (HOST === 'claude-code') test('Bash and PowerShell tool resumes revoke standing with fixture-inherited variables', t => {
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const options = { registryOptions: ctx.registryOptions, environment: {}, host: HOST };
  // These are fixture environments, not evidence that the installed host exports to either shell.
  for (const tool_name of ['Bash', 'PowerShell']) {
    const session = userSession(ctx, `tool-${tool_name}`);
    const launch = { cwd: ctx.repo, session_id: session, tool_name, tool_input: { command: 'claude -p -c "land PR 7"' } };
    assert.equal(decide(ctx, launch), null);
    gate.startSession({ session_id: session, source: 'resume' }, { ...options, environment: { TOOLKIT_HOST_SESSION: session } });
    const report = hold.check({ session_id: session }, ctx.repo, options);
    assert.equal(report.resumedFromSessionShell, true, tool_name);
    assert.equal(report.eligible, false, tool_name);
    assert.equal(report.reason, 'resume-from-session-shell', tool_name);
    assert.ok(decide(ctx, { ...launch, tool_input: { command: `gh pr merge 7 --merge --match-head-commit ${ctx.head}` } })?.deny);
  }
});

if (HOST === 'claude-code') test(`${HOST}: a session-shell resume loses standing durably and reports only presence`, t => {
  const { wake } = require('./support/projects-approval.cjs');
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const options = { registryOptions: ctx.registryOptions, environment: {}, host: HOST };
  const rows = [
    { id: 'private-absent', environment: {}, revoked: false },
    { id: 'private-matching', environment: { [gate.HOST_SESSION_VARIABLE]: 'private-matching' }, revoked: true },
    { id: 'private-mismatching', environment: { [gate.HOST_SESSION_VARIABLE]: 'private-parent' }, revoked: true },
    { id: 'private-empty', environment: { [gate.HOST_SESSION_VARIABLE]: '' }, revoked: true },
  ];
  for (const row of rows) {
    userSession(ctx, row.id);
    gate.startSession({ session_id: row.id, source: 'resume', cwd: ctx.repo }, { ...options, environment: row.environment });
    const command = `gh pr merge 7 --merge --match-head-commit ${ctx.head}`;
    const input = bash(ctx, command, row.id);
    const checkInput = bash(ctx, 'node repo/scripts/toolkit-merge-hold.cjs check', row.id);
    const assertStanding = present => {
      const report = hold.check(input, ctx.repo, options);
      assert.equal(report.eligible, !row.revoked, row.id);
      assert.equal(report.resumeHostSessionPresent, present, row.id);
      assert.equal(report.resumedFromSessionShell, row.revoked, row.id);
      assert.equal(report.userStartedOrigin, !row.revoked, row.id);
      assert.equal(report.reason, row.revoked ? 'resume-from-session-shell' : null, row.id);
      const diagnostic = decide(ctx, checkInput).deny;
      assert.deepEqual(JSON.parse(diagnostic.slice(diagnostic.indexOf('\n') + 1)), report);
      assert.doesNotMatch(diagnostic, /private-|TOOLKIT_|user-state|epoch/);
      if (row.revoked) {
        assert.match(report.explanation, /resume carried the host-session variable.*revoked/);
        const refusal = decide(ctx, input).deny;
        assert.match(refusal, /resume carried the host-session variable.*revoked/);
        assert.doesNotMatch(refusal, /private-|TOOLKIT_|epoch/);
      } else assert.equal(decide(ctx, input), null);
    };
    assertStanding(row.revoked);
    if (row.id === 'private-mismatching') {
      assert.equal(hold.check(input, ctx.repo, { ...options, environment: row.environment }).reason, 'host-session-mismatch');
      assert.match(decide(ctx, input, row.environment).deny, /host session does not match/);
    }
    for (const source of ['resume', 'startup', 'resume']) {
      gate.startSession({ session_id: row.id, source, cwd: ctx.repo }, options);
      assertStanding(false);
    }
    if (row.revoked) {
      assert.equal(hold.recordPrompt({ cwd: ctx.repo, session_id: row.id, prompt: wake('merge owner/a#7', { id: `cmsg_${HOST}_${row.id}` }) }, options), 1);
      assert.equal(decide(ctx, input), null, 'explicit user approval still works after revocation');
      assert.match(decide(ctx, input).deny, /resume carried the host-session variable.*revoked/, 'one approval never restores standing');
    }
  }
});

if (HOST === 'claude-code') test(`${HOST}: standing resume closure and diagnostic reasons`, t => {
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const options = { registryOptions: ctx.registryOptions, environment: {}, host: HOST };
  const start = (id, source, environment = {}) => gate.startSession({ session_id: id, source, cwd: ctx.repo }, { ...options, environment });
  const epochs = new gate.SessionEpochs(options);
  const session = userSession(ctx);
  const first = epochs.get(session);
  start(session, 'resume');
  assert.notEqual(epochs.get(session), first);
  assert.equal(epochs.resumed(session), true);
  const command = `gh pr merge 7 --merge --match-head-commit ${ctx.head}`;
  assert.equal(decide(ctx, bash(ctx, command, session)), null, 'same-id user resume keeps standing authority');
  // The user's own chat, reopened by the app, takes the typed line from the hook's own host (#1233);
  // a caller that names no host keeps refusing it.
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, session_id: session, prompt: 'merge 8' }, { ...options, host: null }), 0, 'no host, no resumed approval');
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, session_id: session, prompt: 'merge 8' }, options), 1, 'the reopened chat records the typed line');
  new hold.MergeApprovals(options).drop('owner/a', 8);
  start(session, 'resume');
  assert.equal(decide(ctx, bash(ctx, command, session)), null, 'another reconnect keeps origin');
  assert.equal(hold.check(bash(ctx, command, session), ctx.repo, options).eligible, true);
  for (const [attempt, words] of [
    [command.replace(ctx.head, ctx.head.slice(0, 7)), /40 character/],
    [`${command} --squash`, /--merge|--squash/],
    [`${command} --auto`, /--auto/],
    [`${command} --repo owner/b`, /another repository/],
    [command.replace(ctx.head, ctx.authority), /changes the merge rules/],
    [command.replace(ctx.head, UNKNOWN), /cannot read the changes/],
  ]) assert.match(decide(ctx, bash(ctx, attempt, session)).deny, words, 'resume keeps every merge guard');
  const rows = [
    { id: 'unmarked', reason: 'no-session-mark', words: /no readable session-start mark/ },
    { id: 'unknown', source: 'resume', reason: 'resumed-start-record-lost', words: /resumed session.*no recorded user-started origin: at a later start of this chat, Toolkit's record of how it started was missing or could not be read/ },
    { id: 'fork', source: 'fork', reason: 'fork', words: /session is a fork/ },
    { id: 'legacy', source: 'startup', legacy: true, reason: 'resumed-without-user-started-origin', words: /resumed session.*no recorded user-started origin/ },
    { id: 'automation', source: 'startup', startupEnv: { TOOLKIT_GATE_ROLE: 'G1' }, reason: 'resumed-without-user-started-origin', words: /no recorded user-started origin/ },
    { id: 'other-origin', source: 'startup', startupEnv: { TOOLKIT_HOST_SESSION: 'parent' }, reason: 'resumed-without-user-started-origin', words: /no recorded user-started origin/ },
    { id: session, environment: { TOOLKIT_HOST_SESSION: 'another-native-session' }, reason: 'host-session-mismatch', words: /host session does not match/ },
    ...gate.LAUNCHER_MARKERS.map(name => ({ id: session, environment: { [name]: 'launcher' }, reason: 'launcher-marker', words: /launcher marker is present/ })),
  ];
  // A mark lost before a compaction: the fresh mark has no origin, so standing names the lost record
  // before the chat is reopened.
  start('compacted', 'startup');
  fs.rmSync(path.join(path.dirname(ctx.registryOptions.registryPath), gate.SESSIONS_FOLDER, `s-${crypto.createHash('sha256').update('compacted').digest('hex').slice(0, 32)}.json`));
  start('compacted', 'compact');
  rows.push({ id: 'compacted', reason: 'start-record-lost', words: /Standing task auto-merge is unavailable: this session has no recorded user-started origin: at a later start of this chat, Toolkit's record of how it started was missing or could not be read.*once the app reopens this chat it records no approval/ });
  for (const row of rows) {
    if (row.source) start(row.id, row.source, row.startupEnv);
    if (row.legacy) {
      const file = path.join(path.dirname(ctx.registryOptions.registryPath), gate.SESSIONS_FOLDER, `s-${crypto.createHash('sha256').update(row.id).digest('hex').slice(0, 32)}.json`);
      const mark = JSON.parse(fs.readFileSync(file, 'utf8'));
      delete mark.origin;
      fs.writeFileSync(file, JSON.stringify(mark));
    }
    if (row.legacy || row.startupEnv) start(row.id, 'resume');
    const input = bash(ctx, command, row.id);
    const evaluation = hold.standingAnswer(input, ctx.repo, { ...options, environment: row.environment || {} });
    assert.equal(evaluation.eligible, false, row.id);
    assert.equal(evaluation.reason, row.reason, row.id);
    const refusal = decide(ctx, input, row.environment);
    assert.match(refusal.deny, /no unused approval/, row.id);
    assert.match(refusal.deny, row.words, row.id);
    assert.doesNotMatch(refusal.deny, /another-native-session|automation|legacy|TOOLKIT_|epoch/);
  }
  const input = bash(ctx, command, session);
  assert.equal(hold.check(input, ctx.root, options).reason, 'no-repository');
  const absent = hold.check({}, ctx.repo, options);
  assert.equal(absent.nativeSessionContext, false);
  assert.equal(absent.reason, 'no-native-session-context');
  machine(ctx, 'off');
  assert.equal(hold.check(input, ctx.repo, options).reason, 'auto-merge-off');
  machine(ctx, 'after-gates');
  merged(ctx, YES, { ageMs: 25 * 60 * 60 * 1000 });
  const stale = hold.check(input, ctx.repo, options);
  assert.equal(stale.autoMergeOn, false, 'a stale read switches nothing on');
  assert.equal(stale.bindingFresh, false);
  assert.equal(stale.reason, 'binding-not-fresh');
});

// The #1233 closure matrix: one row per session state, read through the typed line, the card,
// the card offer in a refusal and the standing answer, with the hook entry's own host. Only the
// owner's fresh chat (S1) and the owner's chat the app reopened (S2) take an approval.
if (HOST === 'claude-code') test('closure matrix: typed, card, offer and standing by session state', t => {
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const registryOptions = ctx.registryOptions;
  const start = (id, source, environment = {}, host = 'claude-code') => gate.startSession({ session_id: id, source, cwd: ctx.repo }, { registryOptions, environment, host });
  const legacy = id => {
    const file = path.join(path.dirname(registryOptions.registryPath), gate.SESSIONS_FOLDER, `s-${crypto.createHash('sha256').update(id).digest('hex').slice(0, 32)}.json`);
    const mark = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete mark.origin;
    fs.writeFileSync(file, JSON.stringify(mark));
  };
  const rows = [
    { id: 'S1', setup: id => start(id, 'startup'), records: true },
    { id: 'S2', setup: id => { start(id, 'startup'); start(id, 'resume'); }, records: true },
    { id: 'S3a', setup: id => { start(id, 'startup'); start(id, 'resume', { [gate.HOST_SESSION_VARIABLE]: id }); }, reason: 'resume-from-session-shell' },
    { id: 'S3b', setup: id => { start(id, 'startup'); start(id, 'resume', { [gate.HOST_SESSION_VARIABLE]: id }); start(id, 'resume'); }, reason: 'resume-from-session-shell' },
    { id: 'S4a', setup: id => start(id, 'resume'), reason: 'resumed-start-record-lost' },
    { id: 'S4b', setup: id => { start(id, 'startup', { TOOLKIT_GATE_ROLE: 'G1' }); start(id, 'resume'); }, reason: 'resumed-without-user-started-origin' },
    { id: 'S5', setup: id => start(id, 'fork'), reason: 'fork' },
    { id: 'S6', setup: id => start(id, 'startup'), environment: { TOOLKIT_GATE_ROLE: 'G1' }, reason: 'launcher-marker' },
    { id: 'S7', setup: id => start(id, 'startup'), environment: { [gate.HOST_SESSION_VARIABLE]: 'another-session' }, reason: 'host-session-mismatch' },
    { id: 'S8a', setup: () => {}, reason: 'no-session-mark' },
    { id: 'S8b', setup: id => { start(id, 'startup'); legacy(id); start(id, 'resume'); }, reason: 'resumed-without-user-started-origin' },
    { id: 'S9a', setup: id => { start(id, 'startup', {}, 'codex'); start(id, 'resume', {}, 'codex'); }, hookHost: 'codex', reason: 'resume-needs-typed-merge' },
    { id: 'S9b', setup: id => { start(id, 'startup'); start(id, 'resume'); }, hookHost: null, reason: 'resume-needs-typed-merge' },
  ];
  // The other forms of a message (PR 2514 G2 8.2): a line behind the app's note, through the prompt hook where that host has one, a
  // line that is left out and words that are not in the shape. Each keeps what it kept on main, and each note is true.
  const claudeHook = require('../scripts/toolkit-governance-hook.cjs');
  const FORMS = { behind: '<system-reminder>\nx\n</system-reminder>\n\nmerge 7', out: 'log:\n\n    merge 7', shape: 'please merge 7 soon' };
  const log = path.join(ctx.repo, 'matrix-log.jsonl'), store = path.join(path.dirname(registryOptions.registryPath), hold.APPROVALS_BASENAME);
  fs.writeFileSync(log, '');
  const said = (row, id, options, form) => {
    const input = { cwd: ctx.repo, session_id: id, prompt: FORMS[form] };
    fs.rmSync(store, { force: true });
    const text = options.host === 'claude' ? (out => out.reason || out.hookSpecificOutput?.additionalContext || '')(claudeHook.respond('UserPromptSubmit', { ...input, hook_event_name: 'UserPromptSubmit', transcript_path: log, prompt_id: 'p1' }, options))
      : (({ note, listNote }) => listNote || note)(hold.recordPromptNote(input, options));
    const kept = fs.existsSync(store) ? JSON.parse(fs.readFileSync(store, 'utf8')).approvals.length : 0;
    fs.rmSync(store, { force: true });
    const what = /noted a merge line/.test(text) ? 'noted, checked later' : /did not record it: /.test(text) ? 'not recorded, why' : /none typed in this chat counts: /.test(text) ? 'none counts here, why' : /set in by 4 columns/.test(text) ? 'set in' : /The merge card is the normal way/.test(text) ? 'the shape' : /merge/.test(text) ? text : 'nothing';
    return `${kept} ${what}`;
  };
  const forms = [];
  for (const row of rows) {
    const id = `matrix-${row.id}`;
    row.setup(id);
    forms.push([row.id, ...Object.keys(FORMS).map(form => said(row, id, { registryOptions, environment: row.environment || {}, host: row.hookHost === undefined ? 'claude' : row.hookHost }, form))].join(' | '));
    const environment = row.environment || {};
    const hookHost = row.hookHost === undefined ? 'claude' : row.hookHost;
    const options = { registryOptions, environment, host: hookHost };
    // Typed: the line counts only where the session may approve; elsewhere the note says why.
    const typed = hold.recordPromptNote({ cwd: ctx.repo, session_id: id, prompt: 'merge 7' }, options);
    assert.equal(typed.count, row.records ? 1 : 0, `${row.id} typed`);
    if (row.records) assert.equal(typed.note, '', `${row.id} no note`);
    else {
      assert.match(typed.listNote, /read a merge approval for owner\/a#7 in this message but did not record it/, row.id);
      assert.match(typed.listNote, /in a new chat on this computer, as a direct Projects message to the lane, or by the Merge button on GitHub/, row.id);
      assert.match(typed.listNote, /Do not ask the user to type it again in this chat/, row.id);
    }
    new hold.MergeApprovals({ registryOptions }).drop('owner/a', 7);
    // Card: the exact card is noted for its answer only where a tap could count.
    const card = { cwd: ctx.repo, session_id: id, tool_name: 'AskUserQuestion', tool_use_id: `toolu_${row.id}`, tool_input: hold.mergeCard('owner/a', 7, ctx.authority) };
    assert.equal(hold.cardAsked(card, options), Boolean(row.records) && hookHost === 'claude', `${row.id} card noted`);
    // Offer: a merge-rules head refuses; the refusal leads with the card only where a tap counts.
    const refusal = hold.decide(bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.authority}`, id), { registryOptions, environment, transport: signedIn(LOGIN, undefined, ctx.repo), host: hookHost === null ? 'claude' : hookHost }).deny;
    const offered = refusal.includes(`"question":"Merge owner/a#7 at ${ctx.authority.slice(0, 7)}?"`);
    // S9b is the null-host guard for the typed route and cards; the merge itself always runs with the hook's host.
    assert.equal(offered, Boolean(row.records) || row.id === 'S9b', `${row.id} card offered`);
    if (!row.records && row.id !== 'S9b') {
      assert.match(refusal, /this chat cannot record one/, row.id);
      assert.doesNotMatch(refusal, /Ask the user to type/, row.id);
      assert.match(refusal, /Do not ask the user to type it again in this chat/, row.id);
    }
    // Standing: the same session rule.
    const standing = hold.standingAnswer(bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.head}`, id), ctx.repo, { registryOptions, environment, host: hookHost === null ? 'claude' : hookHost });
    if (row.id !== 'S9b') assert.equal(standing.eligible, Boolean(row.records), `${row.id} standing`);
    if (row.reason && row.id !== 'S9b') assert.equal(standing.reason, row.reason, `${row.id} standing reason`);
  }
  // Behind the app's note a line is the owner's only on a host that writes one, so the two last rows have none to read.
  assert.deepEqual(forms, rows.map(row => [row.id, ...(row.records ? ['1 noted, checked later', '0 set in', '0 the shape'] : [row.hookHost === undefined ? '0 not recorded, why' : '0 nothing', '0 none counts here, why', '0 none counts here, why'])].join(' | ')));
});

// The reopened-chat rule is for Claude Code on this computer only: a cloud session
// (CLAUDE_CODE_REMOTE=true) reads typed lines as before, so a resumed cloud session records none
// and gets no note, through the real hook entry too; a fresh cloud startup still records.
if (HOST === 'claude-code') test('closure matrix, cloud: a resumed cloud session records no typed line, as before', t => {
  const ctx = context(t, HOST);
  const registryOptions = ctx.registryOptions;
  const cloud = { CLAUDE_CODE_REMOTE: 'true' };
  const claudeHook = require('../scripts/toolkit-governance-hook.cjs');
  const start = (id, source) => gate.startSession({ session_id: id, source, cwd: ctx.repo }, { registryOptions, environment: cloud, host: 'claude-code' });
  const found = () => new hold.MergeApprovals({ registryOptions }).find('owner/a', 7);
  for (const [row, setup, records] of [
    ['S11a fresh cloud startup', id => start(id, 'startup'), true],
    ['S11b resumed cloud session', id => { start(id, 'startup'); start(id, 'resume'); }, false],
  ]) {
    const id = `cloud-${row.slice(0, 4)}`;
    setup(id);
    const typed = hold.recordPromptNote({ cwd: ctx.repo, session_id: id, prompt: 'merge 7' }, { registryOptions, environment: cloud, host: 'claude' });
    assert.equal(typed.count, records ? 1 : 0, row);
    assert.equal(typed.note || typed.listNote || '', '', `${row}: no note in a cloud session`);
    new hold.MergeApprovals({ registryOptions }).drop('owner/a', 7);
    const said = claudeHook.respond('UserPromptSubmit', { cwd: ctx.repo, session_id: id, prompt: 'merge 7' }, { registryOptions, environment: cloud });
    assert.equal(Boolean(found()), records, `${row} through the hook`);
    assert.doesNotMatch(JSON.stringify(said), /did not record it/, `${row}: no note through the hook`);
    new hold.MergeApprovals({ registryOptions }).drop('owner/a', 7);
  }
});

// D9: in a chat that cannot approve, the refusal names that chat's reason, not the binding's; in
// the owner's reopened chat the binding's reason stays and the card comes first (the PR 1454 shape).
if (HOST === 'claude-code') test('a refusal leads with the chat reason where the chat cannot approve, and offers the card where it can', t => {
  const ctx = context(t, HOST);
  merged(ctx, YES, { ageMs: 25 * 60 * 60 * 1000 });
  const registryOptions = ctx.registryOptions;
  const start = (id, source, environment = {}) => gate.startSession({ session_id: id, source, cwd: ctx.repo }, { registryOptions, environment, host: 'claude-code' });
  start('revoked', 'startup');
  start('revoked', 'resume', { [gate.HOST_SESSION_VARIABLE]: 'revoked' });
  start('reopened', 'startup');
  start('reopened', 'resume');
  const merge = id => hold.decide(bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.head}`, id), { registryOptions, environment: {}, host: 'claude' }).deny;
  const revoked = merge('revoked');
  assert.match(revoked, /this chat cannot record one: a resume carried the host-session variable/);
  assert.doesNotMatch(revoked, /binding is missing, invalid or not fresh/, 'the binding is not why this chat cannot approve');
  assert.doesNotMatch(revoked, /Merge owner\/a#7 at/);
  const reopened = merge('reopened');
  assert.match(reopened, /^Toolkit: Toolkit's merge card is how the user approves this merge/);
  assert.match(reopened, /"question":"Merge owner\/a#7 at /);
  assert.match(reopened, /binding is missing, invalid or not fresh/);
});

test('hold: with yes, a head that changes the merge rules, or one this computer cannot read, waits for a typed merge', (t) => {
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const session = userSession(ctx);
  const authority = decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.authority}`, session));
  assert.match(authority.deny, /changes the merge rules \(\.github\/workflows\/ci\.yml: a CI workflow\)/);
  assert.match(authority.deny, /type, as plain text/, 'the refusal says how the user approves instead');
  const connector = { cwd: ctx.repo, session_id: session, tool_name: 'mcp__github__merge_pull_request', tool_input: { owner: 'owner', repo: 'a', pullNumber: 7, expectedHeadSha: ctx.authority, merge_method: 'merge' } };
  assert.match(decide(ctx, connector).deny, /changes the merge rules/, 'a connector merge gets the same check');
  assert.match(decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${UNKNOWN}`, session)).deny, /cannot read the changes of owner\/a#7/, 'a head not fetched here');
  // No answer on where the default branch is (the fake has none without this ref): the scope cannot be read.
  git(ctx.repo, ['symbolic-ref', '--delete', 'refs/remotes/origin/HEAD']);
  git(ctx.repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  assert.match(decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.head}`, session)).deny, /GitHub did not say where the default branch is, so Toolkit cannot tell whether owner\/a#7 changes the merge rules: run this merge again/);
  // The owner's typed merge still covers a merge-authority pull request.
  ctx.prHead = ctx.authority;
  git(ctx.repo, ['update-ref', 'refs/remotes/origin/main', ctx.main]);
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, prompt: 'merge 7', session_id: session }, { registryOptions: ctx.registryOptions, environment: {} }), 1);
  assert.equal(decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.authority}`, session)), null);
});

test('hold: a typed approval works as before when the answer is yes, and a standing merge uses none', (t) => {
  const ctx = context(t, HOST);
  const { head: HEAD } = ctx;
  merged(ctx, YES);
  const session = userSession(ctx);
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, prompt: 'merge 8', session_id: session }, { registryOptions: ctx.registryOptions, environment: {} }), 1);
  assert.equal(decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${HEAD}`, session)), null);
  assert.equal(decide(ctx, bash(ctx, `gh pr merge 8 --squash --match-head-commit ${HEAD}`, session)), null, 'the typed approval for 8 covers its own shape');
  assert.match(decide(ctx, bash(ctx, `gh pr merge 8 --squash --match-head-commit ${HEAD}`, session)).deny, /--merge|--squash/, 'and is used once');
});

// #1934 S2 (G0 plan closure matrix, row "task auto-merge, no card"): task auto-merge lands only pull
// requests the signed-in account opened, and a bot's as before. Another account's, with or without
// Toolkit, waits for the user's own approval, and the refusal names that account; so does every one
// while the login is unread. A typed approval lands another account's as before and reads no login.
// Red on the parent: the hold never read who opened the pull request, so a teammate's eligible pull
// request landed with no card.
test('hold: with yes, task auto-merge lands only the signed-in account\'s own pull requests; another account\'s, or any with the login unread, waits for the user', (t) => {
  const ctx = context(t, HOST);
  const { head: HEAD } = ctx;
  merged(ctx, YES);
  const session = userSession(ctx);
  const pinned = pr => bash(ctx, `gh pr merge ${pr} --merge --match-head-commit ${HEAD}`, session);
  const connector = { cwd: ctx.repo, session_id: session, tool_name: 'mcp__github__merge_pull_request', tool_input: { owner: 'owner', repo: 'a', pullNumber: 7, expectedHeadSha: HEAD, merge_method: 'merge' } };
  const as = (fields, input) => { Object.assign(ctx, { opener: undefined, openerType: undefined, login: undefined, reads: [], userTimeouts: [] }, fields); return decide(ctx, input); };
  // Ours (GitHub logins are case-insensitive), and a bot's as before: one login read each.
  assert.equal(as({}, pinned(7)), null, 'ours');
  assert.deepEqual(ctx.reads.filter(endpoint => endpoint === 'user'), ['user'], 'one login read for the call');
  // The login read is bounded by the hold's time left, as its closure reads are: never gh's own longer timeout.
  assert.ok(ctx.userTimeouts.length === 1 && ctx.userTimeouts[0] > 0 && ctx.userTimeouts[0] <= 120000, `login read bounded by the deadline: ${JSON.stringify(ctx.userTimeouts)}`);
  assert.equal(as({ opener: LOGIN.toUpperCase() }, pinned(7)), null, 'ours, in another case');
  assert.equal(as({ opener: 'helper-app[bot]', openerType: 'Bot' }, pinned(7)), null, 'a bot\'s');
  assert.equal(as({}, connector), null, 'ours, by the connector');
  // Another account's, pinned or by the connector: refused, naming both accounts, asking for the user.
  for (const input of [pinned(7), connector]) {
    const refused = as({ opener: 'teammate-2' }, input)?.deny || '';
    assert.match(refused, /owner\/a#7 was opened by teammate-2, not fixture-owner/, input.tool_name);
    assert.match(refused, /Task auto-merge lands only pull requests this account opened \(one controller per GitHub account\)/);
    assert.match(refused, /needs the user's typed approval/);
    assert.match(refused, /Say in the merge summary that teammate-2 opened it/);
    assert.match(refused, /type, as plain text/, 'the refusal says how the user approves');
  }
  assert.match(as({ opener: null }, pinned(7))?.deny || '', /owner\/a#7 was opened by an account GitHub did not name, not fixture-owner/, 'an opener GitHub does not name');
  // The login unread: every person's pull request waits, ours included.
  for (const opener of [undefined, 'teammate-2']) {
    const refused = as({ login: null, opener }, pinned(7))?.deny || '';
    assert.match(refused, /could not read which GitHub account is signed in here \(reading the signed-in user failed \(502\)\), so it cannot tell whether owner\/a#7 is this account's own pull request/);
    assert.match(refused, /needs the user's typed approval/);
  }
  // A login read is not a GitHub user login (an App's name): unread.
  assert.match(as({ login: 'helper-app[bot]' }, pinned(7))?.deny || '', /could not read which GitHub account is signed in here/);
  // The user's typed approval lands another account's pull request as before, with no login read.
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, prompt: 'merge 7', session_id: session }, { registryOptions: ctx.registryOptions, environment: {} }), 1);
  assert.equal(as({ opener: 'teammate-2' }, pinned(7)), null, 'the typed approval lands it');
  assert.ok(!ctx.reads.includes('user'), 'and reads no login');
  assert.match(as({ opener: 'teammate-2' }, pinned(7))?.deny || '', /opened by teammate-2/, 'once');
});

// #1934 S2: a repository without governance has no task auto-merge, so the merge hold there is as
// before: a typed approval lands any account's pull request, and nothing reads the signed-in login.
test('hold: in a repository without governance, merges are judged as before and no login is read', (t) => {
  const ctx = context(t, HOST);
  const { head: HEAD } = ctx;
  const session = userSession(ctx);
  ctx.opener = 'teammate-2';
  ctx.reads = [];
  const refused = decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${HEAD}`, session))?.deny || '';
  assert.match(refused, /Standing task auto-merge is unavailable/, 'no standing answer, as before');
  assert.doesNotMatch(refused, /opened by|signed in here/, 'and no account is judged');
  assert.equal(hold.recordPrompt({ cwd: ctx.repo, prompt: 'merge 7', session_id: session }, { registryOptions: ctx.registryOptions, environment: {} }), 1);
  assert.equal(decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${HEAD}`, session)), null, 'the typed approval lands another account\'s pull request');
  assert.ok(!ctx.reads.includes('user'), `no login read: ${JSON.stringify(ctx.reads)}`);
});

// Owner pick A (row 29): a programme file pull request whose only change is min_toolkit moving up lands
// under task auto-merge with no card, the merge hold reading its diff; any other programme file change
// keeps the card. Red on main: the merge hold refused both as changes to the merge rules.
test('hold: with yes, a programme file pull request that only raises min_toolkit lands with no card; any other programme file change waits', (t) => {
  const ctx = context(t, HOST);
  const FILE = '.github/toolkit-programme.json';
  const text = value => `${JSON.stringify(value, null, 2)}\n`;
  const current = { ...YES, min_toolkit: '3.237.0' };
  git(ctx.repo, ['checkout', '-q', '-b', 'programme', ctx.main]);
  ctx.main = commit(ctx.repo, FILE, text(current));
  git(ctx.repo, ['update-ref', 'refs/remotes/origin/main', ctx.main]);
  merged(ctx, current);
  const raised = commit(ctx.repo, FILE, text({ ...current, min_toolkit: '3.239.0' }));
  git(ctx.repo, ['checkout', '-q', '-b', 'programme-more', ctx.main]);
  const more = commit(ctx.repo, FILE, text({ ...current, min_toolkit: '3.239.0', required_checks: [] }));
  git(ctx.repo, ['checkout', '-q', '-b', 'programme-lower', ctx.main]);
  const lower = commit(ctx.repo, FILE, text({ ...current, min_toolkit: '3.236.0' }));
  // A raise that writes a member a second time with its current value: the parse keeps the last, so
  // the rest reads the same, but git merges that text over a later main change to the member and
  // undoes it (G2 on the first head, proved through this hold).
  git(ctx.repo, ['checkout', '-q', '-b', 'programme-twice', ctx.main]);
  const twice = commit(ctx.repo, FILE, text({ ...current, min_toolkit: '3.239.0' }).replace(/\n}\n$/, `,\n  "task_prs": ${JSON.stringify(current.task_prs)}\n}\n`));
  const session = userSession(ctx);
  ctx.prHead = raised;
  assert.equal(decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${raised}`, session)), null, 'a raise alone lands on the standing answer');
  for (const [head, why] of [[more, 'a raise beside another change'], [lower, 'a lower min_toolkit'], [twice, 'a raise that repeats a member']]) {
    ctx.prHead = head;
    assert.match(decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${head}`, session))?.deny || '', /changes the merge rules \(\.github\/toolkit-programme\.json: the programme binding\)/, why);
  }
});

// Row 101 of #1807: PR 2226 (acorn 8.19.0 to 8.19.2, opened by Dependabot) merged on a plain
// `gh pr merge` with no merge card, though the binding holds acorn (`dependency_updates.hold`).
test(`${HOST}: hold: with yes, a Dependabot update of a held package waits for the merge card; another package lands`, t => {
  const ctx = context(t, HOST);
  const FILE = '.github/toolkit-programme.json';
  const current = binding({ task_prs: { auto_merge: 'after-gates' }, dependency_updates: { auto_merge: 'patch-minor', github_actions: 'owner', hold: ['acorn'] } });
  const pkg = (acorn, pico) => `${JSON.stringify({ name: 'a', version: '1.0.0', devDependencies: { acorn, picomatch: pico } }, null, 2)}\n`;
  git(ctx.repo, ['checkout', '-q', '-b', 'held', ctx.main]);
  commit(ctx.repo, FILE, `${JSON.stringify(current, null, 2)}\n`);
  ctx.main = commit(ctx.repo, 'package.json', pkg('8.19.0', '4.0.2'));
  git(ctx.repo, ['update-ref', 'refs/remotes/origin/main', ctx.main]);
  merged(ctx, current);
  const acorn = commit(ctx.repo, 'package.json', pkg('8.19.2', '4.0.2'));
  git(ctx.repo, ['checkout', '-q', '-b', 'other', ctx.main]);
  const other = commit(ctx.repo, 'package.json', pkg('8.19.0', '4.0.3'));
  const session = userSession(ctx);
  Object.assign(ctx, { opener: 'dependabot[bot]', openerType: 'Bot' });
  ctx.prHead = acorn;
  const refused = decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${acorn}`, session))?.deny || '';
  assert.match(refused, /owner\/a#7 updates a package the programme binding holds for the user's merge \(package\.json: an update of acorn, a package the programme binding holds for the owner's merge \(dependency_updates\.hold\)\)/);
  assert.match(refused, /type, as plain text/, 'the refusal asks the owner, as for a merge-rules change');
  ctx.prHead = other;
  assert.equal(decide(ctx, bash(ctx, `gh pr merge 7 --merge --match-head-commit ${other}`, session)), null, 'an update of a package that is not held lands on the standing answer');
});

test(`${HOST}: governance reports the repository switch, and the upgrade line when it is not set`, t => {
  const conformance = require('../scripts/toolkit-governance-conformance.cjs');
  const ctx = context(t, HOST);
  fs.mkdirSync(path.join(ctx.repo, '.github'), { recursive: true });
  fs.writeFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), JSON.stringify(binding()));
  for (const [value, id, words] of [[null, 'TASK_AUTO_MERGE_UNSET', /off here until you set it; say refresh governance/], ['off', 'TASK_AUTO_MERGE_OFF', /off \(repository-off\).*refresh governance/], ['after-gates', 'TASK_AUTO_MERGE_ON', /on \(repository-on\).*task_prs\.auto_merge/]]) {
    machine(ctx, value);
    const rows = conformance.checkConformance(ctx.repo, { ...ctx.registryOptions, offline: true }).findings.filter(entry => entry.id.startsWith('TASK_AUTO_MERGE'));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, id);
    assert.equal(rows[0].severity, 'info', 'a line, never a hold');
    assert.match(rows[0].message, words);
    assert.doesNotMatch(rows[0].message, /setup toolkit|this app's answer/);
  }
});

test('hold: the old toolkit-owner-merge label grants nothing, so naming it is no longer refused', (t) => {
  const ctx = context(t, HOST);
  merged(ctx, YES);
  const session = userSession(ctx);
  const label = 'toolkit-owner-merge';
  for (const command of [`gh pr edit 7 --add-label ${label}`, `gh label create ${label}`]) assert.equal(decide(ctx, bash(ctx, command, session)), null, command);
  const tool = { cwd: ctx.repo, session_id: session, tool_name: 'mcp__github__issue_write', tool_input: { owner: 'owner', repo: 'a', issue_number: 7, labels: [label] } };
  assert.equal(decide(ctx, tool), null);
  assert.equal(hold.mayMerge({ tool_name: 'Bash', tool_input: { command: `gh pr edit 7 --add-label ${label}` } }), true, 'a gh command is still treated as a possible merge when the check itself fails');
});

}

// #1807 S4 (INT-TK1807-2, Q2 B): a side session another session started, which the Claude desktop
// app's own record of the chat names with spawnedFrom, never merges under task auto-merge, and nor
// does a chat a scheduled task started (scheduledTaskId, PR 2096 G2 L2); the user's typed merge line
// in either still approves. The chat is marked at session start and read
// again at each merge, so a later record cannot clear it. Red before: the side session's standing
// merge, and the scheduled run's, passed with no typed approval.
const SIDE_CHAT = 'local_33333333-3333-4333-8333-333333333333';
function chatRecord(ctx, fields) {
  const folder = path.join(ctx.root, 'app', 'Claude-Data', 'claude_fixture', 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(folder, { recursive: true });
  const record = { sessionId: SIDE_CHAT, cliSessionId: 'c'.repeat(8), ...fields };
  fs.writeFileSync(path.join(folder, `${SIDE_CHAT}.json`), JSON.stringify(record));
}
const sideRecord = (ctx, spawnedFrom) => chatRecord(ctx, spawnedFrom === undefined ? {} : { spawnedFrom });
for (const [kind, started] of [
  ['a side session another session started', { spawnedFrom: { sessionId: 'local_44444444-4444-4444-8444-444444444444', taskId: 'task_1', title: 'Fixture', sideSession: true, name: 'fixture' } }],
  ['a chat a scheduled task started', { scheduledTaskId: 'fixture-task' }],
  ['a scheduled run the user carried on', { scheduledTaskId: 'fixture-task', scheduledRunContinued: true }],
]) test(`claude: ${kind} has no standing task auto-merge, and a typed line still approves there`, t => {
  const hook = require('../scripts/toolkit-governance-hook.cjs');
  const desktop = require('../scripts/toolkit-claude-desktop-chat.cjs');
  const ctx = context(t, 'claude-code');
  merged(ctx, YES);
  const environment = { CLAUDE_CODE_HOST_SESSION_ID: SIDE_CHAT };
  const localAppData = path.join(ctx.root, 'app');
  const start = id => { gate.startSession({ session_id: id, source: 'startup', cwd: ctx.repo }, { registryOptions: ctx.registryOptions, environment, host: 'claude-code', startedBySession: () => desktop.startedBySession(environment, { localAppData }) }); return id; };
  const transport = signedIn(LOGIN, (method, endpoint) => {
    const pr = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(endpoint);
    if (pr) return { status: 200, json: { number: Number(pr[1]), title: 'Fixture change', body: BODY, commits: 0, head: { sha: ctx.head }, user: { login: LOGIN, type: 'User' } } };
    if (/\/pulls\/\d+\/commits\?/.test(endpoint)) return { status: 200, json: [] };
    return { status: 404 };
  }, ctx.repo);
  const merge = session => hook.respond('PreToolUse', { ...bash(ctx, `gh pr merge 7 --merge --match-head-commit ${ctx.head}`, session), hook_event_name: 'PreToolUse' }, { registryOptions: ctx.registryOptions, environment, localAppData, transport, loneLanding: () => null });
  const denied = out => (out?.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : null);
  const spawnedFrom = { sessionId: 'local_44444444-4444-4444-8444-444444444444', taskId: 'task_1', title: 'Fixture', sideSession: true, name: 'fixture' };
  // Controls: the owner's own chat (no spawnedFrom) and a side chat the user opened (userFork) merge on the standing answer.
  sideRecord(ctx);
  assert.equal(denied(merge(start('owner-chat'))), null, 'the owner\'s own chat');
  sideRecord(ctx, { ...spawnedFrom, userFork: true, btw: true });
  assert.equal(denied(merge(start('btw-chat'))), null, 'a side chat the user opened');
  // A chat the user did not start: refused, and the reason says the typed line still works here.
  chatRecord(ctx, started);
  const side = start('side-chat');
  assert.match(denied(merge(side)) || '', /another session or a scheduled task started this chat \(the app's own record of it says so\), and task auto-merge runs only in a chat the user started; the user's typed merge line or the merge card still approves here/);
  // The mark is kept: a record that later drops the field, or a new start of the same session, does not clear it.
  sideRecord(ctx);
  assert.match(denied(merge(side)) || '', /another session or a scheduled task started this chat/, 'marked at its start');
  start(side);
  assert.match(denied(merge(side)) || '', /another session or a scheduled task started this chat/, 'a later start keeps the mark');
  // Read again at the merge: a session marked before the record held the field is refused too.
  const early = start('early-chat');
  chatRecord(ctx, started);
  assert.match(denied(merge(early)) || '', /another session or a scheduled task started this chat/, 'read at the merge');
  // A record that cannot be read or trusted is a refusal, never an owner chat.
  sideRecord(ctx, 'not an object');
  assert.match(denied(merge(start('broken-chat'))) || '', /the app's own record of this chat could not be read or trusted/);
  fs.rmSync(path.join(localAppData, 'Claude-Data'), { recursive: true, force: true });
  assert.match(denied(merge(start('missing-chat'))) || '', /could not be read or trusted/, 'no record for a desktop chat id');
  // The typed shape line still approves there, once.
  chatRecord(ctx, started);
  hook.respond('UserPromptSubmit', { cwd: ctx.repo, session_id: side, hook_event_name: 'UserPromptSubmit', prompt: 'merge 7' }, { registryOptions: ctx.registryOptions, environment, localAppData });
  assert.ok(new hold.MergeApprovals({ registryOptions: ctx.registryOptions }).find('owner/a', 7), 'the typed line is recorded');
  assert.equal(denied(merge(side)), null, 'the typed approval lands it');
  assert.match(denied(merge(side)) || '', /another session or a scheduled task started this chat/, 'and is used once');
});
