'use strict';
const { assert, childProcess, crypto, fs, os, path, test, recordMerged, repoRoot, scripts, gate, governance, claudeHook, codexHook, codexSessionStartScript, codexSetup, managedBlock, REMOTE, QUESTION_LINE, AGENT_LINE, noticeOf, git, scratch, gitRepo, hold, tools, stateOf, OLD_FOLDER, oldCopy, writesNothingIn, registryBytes, projects, hostile, replyTicket, answerFixture, baseReplyStore, boundOf, askOf, REAL_THREAD_WAKE, REAL_CHAT_WAKE, ATTACHMENT_MESSAGE, FILE_ATTACHMENT, IMAGE_ATTACHMENT, MUST_PASS, MUST_PASS_POWERSHELL, ROOT_GITIGNORE_ROWS, snapshot, UAT_REPORT, REPORT_WRITE, card, clone } = require('./toolkit-governance-gate-support.cjs');

// Split to keep the per-file time budget.
require('node:test')('cloud connector merges are held: closing text and a missing approval both refuse',()=>{
  const assert=require('node:assert/strict');
  const hook=require('../scripts/toolkit-governance-hook.cjs');
  const {IssueClosureGuard}=require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
  const guard=new IssueClosureGuard({repository:'example.test/app',transport:{request(method,endpoint){
    if(endpoint.endsWith('/pulls/7')) return {status:200,json:{number:7,title:'Safe',body:'Refs #1',head:{sha:'a'.repeat(40)},commits:0}};
    return endpoint.includes('sub_issues')?{status:200,json:[{number:2,state:'open',url:'https://api.github.com/repos/example.test/app/issues/2',sub_issues_summary:{total:0}}]}:{status:200,json:{number:1,state:'open',sub_issues_summary:{total:1,completed:0}}};
  }}});
  for(const key of ['commit_title','commit_message','commitTitle','commitMessage']) {
    const input={tool_name:'mcp__github__merge_pull_request',tool_input:{owner:'example.test',repo:'app',pull_number:7,[key]:'Closes #1'}};
    const result=hook.respond('PreToolUse',input,{environment:{CLAUDE_CODE_REMOTE:'true'},guard});
    assert.equal(result.hookSpecificOutput.permissionDecision,'deny',key);
    // The merge hold runs in cloud sessions too: with no recorded approval and no standing switch,
    // an unreadable or clean message is still refused, by the hold rather than the closure check.
    for(const value of [{},'Refs #1']) {
      input.tool_input[key]=value;
      const held=hook.respond('PreToolUse',input,{environment:{CLAUDE_CODE_REMOTE:'true'},guard});
      assert.equal(held.hookSpecificOutput.permissionDecision,'deny',key);
      assert.equal(held.systemMessage,undefined);
    }
  }
  const both={tool_name:'mcp__github__merge_pull_request',tool_input:{owner:'example.test',repo:'app',pull_number:7,commit_message:'Safe',commitMessage:'Closes #1'}};
  assert.equal(hook.respond('PreToolUse',both,{environment:{CLAUDE_CODE_REMOTE:'true'},guard}).hookSpecificOutput.permissionDecision,'deny','a clean alias cannot mask closing text in another supplied alias');
});

test('every verdictLine branch evaluates once, reads no task registry and prints no task advisory', t => {
  const ctx = scratch(t);
  const tasks = require('../scripts/toolkit-tasks.cjs');
  const Module = require('node:module');
  const originalEvaluate = gate.GovernanceGate.prototype.evaluate;
  const originalRead = tasks.readRegistry, load = Module._load;
  const registry = { status: 'ok', tasks: [{ id: 'fixture-p', job: 'programme-sweep', repository: 'example/widget', host: 'windows' }] };
  const state = { state: 'UNDECIDED', repository: 'example/widget', repository_id: 'fixture', merged: { fresh: true, status: 'none' }, root: ctx.root };
  const options = { registryOptions: ctx.options, programmeDeps: { home: ctx.options.home, environment: {}, platform: 'win32' } };
  try {
    for (const branch of ['pending','unavailable','asked','undecided','disabled','enabled','error','stale','refresh-failed']) {
      let count = 0, reads = 0;
      const s = { ...state, ...(branch === 'disabled' ? { state: 'DISABLED', merged: { fresh: true, status: 'disabled' } } : {}),
        ...(branch === 'enabled' ? { state: 'ENABLED', programme_records_bind: true, merged: { fresh: true, status: 'enabled' } } : {}),
        ...(branch === 'error' ? { state: 'ERROR', merged: { fresh: true, status: 'invalid' } } : {}),
        ...(branch === 'stale' ? { state: 'DISABLED', rule: 'M2', notes: ['merged-binding-stale'], merged: { fresh: false, status: 'disabled' } } : {}),
        ...(branch === 'refresh-failed' ? { state: 'DISABLED', notes: ['could-not-check-governance'], merged: { fresh: true, status: 'disabled' } } : {}) };
      const verdict = { state: s, reason: branch, open: ['asked', 'undecided'].includes(branch), ...(branch === 'pending' ? { pending: { text: 'Original pending line.' } } : {}) };
      gate.GovernanceGate.prototype.evaluate = () => { count++; return verdict; };
      tasks.readRegistry = () => { reads++; return registry; };
      const programmeDeps = { ...options.programmeDeps, mergedBinding: () => ({ repository: state.repository }), now: () => new Date() };
      const call = () => gate.sessionLine(ctx.root, { ...options, programmeDeps });
      const line = call();
      assert.equal(count, 1, branch);
      assert.equal(reads, 0, `${branch}: no task registry read`);
      assert.doesNotMatch(line || '', /Toolkit tasks:|Task health|see toolkit tasks/, branch);
      assert.deepEqual(verdict.state, s, 'no decision changes');
      // Nothing about the old task code can change or break the session line.
      tasks.readRegistry = () => { throw new Error('registry read denied'); };
      assert.equal(call(), line, branch);
      Module._load = function(request, ...args) {
        if (request === './toolkit-tasks.cjs') throw new Error('task module load denied');
        return load.call(this, request, ...args);
      };
      assert.equal(call(), line, branch);
      Module._load = load;
    }
  } finally {
    gate.GovernanceGate.prototype.evaluate = originalEvaluate;
    tasks.readRegistry = originalRead; Module._load = load;
  }
});

test('session start never prints a task advisory, whatever the start observation: refresh success, failure, stale and clear/compact', t => {
  const ctx = scratch(t), repo = gitRepo(ctx, 'advisory-refresh');
  const tasks = require('../scripts/toolkit-tasks.cjs');
  const cache = require('../scripts/toolkit-governance-binding.cjs');
  tasks.writeRegistry(ctx.options.home, [{ id: 'fixture-p', host: 'windows', job: 'programme-sweep', folder: 'FIXTURE',
    repository: 'example-owner/example-repo', name: 'PROGRAMME SWEEP', schedule: 'hourly', purpose: 'fixture', created: new Date().toISOString(), created_by: 'fixture', model: null, effort: null }]);
  const text = JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: 'example-owner/example-repo', governance: 'disabled' });
  const seed = now => recordMerged(repo, { registryPath: ctx.registryPath, text, now });
  const options = { registryOptions: ctx.options, programmeDeps: { home: ctx.options.home, environment: {}, platform: 'win32' } };
  const line = () => gate.sessionLine(repo, options);
  for (const source of ['startup','resume','clear','compact']) {
    seed(new Date(Date.now() - 26 * 3600000));
    assert.doesNotMatch(line(), /Toolkit tasks:/);
    let refreshed = 0;
    gate.startSession({ cwd: repo, session_id: source, source }, { ...options, refreshBinding() { refreshed++; seed(new Date()); return { refreshed: true }; } });
    assert.equal(refreshed, ['startup','resume'].includes(source) ? 1 : 0);
    assert.equal(line().includes('Toolkit tasks:'), false, 'a recorded task never brings the retired line back');
  }
  seed(new Date());
  const identity = governance.readIdentity(repo), dir = path.dirname(ctx.registryPath);
  const entry = cache.readBindingCache(identity, dir);
  cache.writeCache(dir, { ...entry, refresh_error: 'remote-unreachable' });
  assert.doesNotMatch(line(), /Toolkit tasks:/);
  assert.match(line(), /couldn't check governance/);
  seed(new Date());
  assert.doesNotMatch(gate.sessionLine(repo, { ...options, programmeDeps: { ...options.programmeDeps, environment: { TOOLKIT_GOVERNANCE_OFFLINE: '1' } } }), /Toolkit tasks:/);
});

for (const mutation of ['receipt recorded', 'ticket spent']) {
  test(`reply lookups preserve a ${mutation} during target evaluation`, t => {
    for (const lookup of ['peek', 'pending', 'live-ticket', 'live-pending']) {
      const ctx = scratch(t);
      const options = { registryOptions: ctx.options };
      gate.startSession({ session_id: 'owner', source: 'startup' }, options);
      const epoch = new gate.SessionEpochs(options).get('owner');
      const file = path.join(path.dirname(ctx.registryPath), gate.TICKETS_BASENAME);
      const repositories = ['held', 'off'].map(name => ({ root: path.join(ctx.root, name), id: `local:${name}`, mark: null }));
      const data = structuredClone(baseReplyStore.store);
      data.sessions = Object.fromEntries([['owner', 'ticket'], ['waiting', 'pending']].map(([session, kind]) =>
        [session, { ...data.sessions[kind], epoch, at: new Date().toISOString(), repositories }]));
      data.deliveries.forEach(receipt => { receipt.at = new Date().toISOString(); });
      fs.writeFileSync(file, JSON.stringify(data));
      const writer = new gate.ReplyTickets(options);
      const delivery = gate.ownerMessage(projects.wake('no', { id: 'concurrent-receipt' }));
      let written = null;
      const reader = new gate.ReplyTickets({ ...options, gate: { evaluate(root) {
        if (written === null) {
          if (mutation === 'receipt recorded') assert.equal(writer.acceptDelivery(delivery, null), true);
          else assert.ok(writer.take(baseReplyStore.ticket));
          written = fs.readFileSync(file, 'utf8');
        }
        return { open: root === repositories[0].root };
      } } });
      if (lookup === 'peek' || lookup === 'pending') {
        const entry = lookup === 'peek' ? reader.peek(baseReplyStore.ticket, 'owner') : reader.pending('waiting', epoch);
        assert.deepEqual(entry.repositories, [repositories[0]], lookup);
      } else assert.equal(reader.live(lookup === 'live-ticket' ? 'owner' : 'waiting', epoch), true, lookup);
      assert.notEqual(written, null, 'the concurrent mutation ran during target evaluation');
      if (mutation === 'receipt recorded') assert.equal(writer.acceptDelivery(delivery, null), false, 'spent delivery stays spent');
      else assert.equal(writer.peek(baseReplyStore.ticket, 'owner'), null, 'spent ticket stays absent');
      assert.equal(fs.readFileSync(file, 'utf8'), written, `${lookup} leaves the concurrent writer's store unchanged`);
    }
  });
}

for (const mutation of ['receipt recorded', 'ticket spent']) {
  test(`reply take preserves a ${mutation} during target evaluation`, t => {
    const ctx = scratch(t);
    const options = { registryOptions: ctx.options };
    gate.startSession({ session_id: 'owner', source: 'startup' }, options);
    const epoch = new gate.SessionEpochs(options).get('owner');
    const repositories = [gitRepo(ctx, 'held'), gitRepo(ctx, 'off', { remote: null })]
      .map(root => ({ root, id: stateOf(ctx, root).repository_id, mark: null }));
    const file = path.join(path.dirname(ctx.registryPath), gate.TICKETS_BASENAME);
    const data = structuredClone(baseReplyStore.store);
    data.sessions = Object.fromEntries([['owner', 'ticket'], ['other', 'bound'], ['waiting', 'pending']].map(([session, kind]) =>
      [session, { ...data.sessions[kind], epoch, at: new Date().toISOString(), repositories }]));
    data.deliveries.forEach(receipt => { receipt.at = new Date().toISOString(); });
    fs.writeFileSync(file, JSON.stringify(data));
    const writer = new gate.ReplyTickets(options);
    const delivery = gate.ownerMessage(projects.wake('no', { id: 'concurrent-take-receipt' }));
    const targets = new gate.GovernanceGate(options);
    let written = null;
    const tickets = new gate.ReplyTickets({ ...options, gate: { evaluate(root, context) {
      if (written === null) {
        if (mutation === 'receipt recorded') assert.equal(writer.acceptDelivery(delivery, null), true);
        else assert.ok(writer.take(baseReplyStore.bound_ticket));
        written = fs.readFileSync(file, 'utf8');
      }
      return targets.evaluate(root, context);
    } } });
    const entry = tickets.take(baseReplyStore.ticket);
    assert.deepEqual(entry.repositories, [repositories[0]], 'taking returns only undecided targets');
    assert.notEqual(written, null, 'the concurrent mutation ran during target evaluation');
    assert.equal(writer.peek(baseReplyStore.ticket, 'owner'), null, 'the taken ticket stays spent');
    if (mutation === 'receipt recorded') assert.equal(writer.acceptDelivery(delivery, null), false, 'spent delivery stays spent');
    else assert.equal(writer.peek(baseReplyStore.bound_ticket, 'other'), null, 'the other spent ticket stays absent');
    const expected = JSON.parse(written);
    delete expected.sessions.owner;
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), expected, 'only the taken ticket is removed from the fresh store');
  });
}

for (const kind of ['ticket', 'pending', 'bound']) {
  test(`upgrade reply state: ${kind} no longer counts for decided targets and cannot ask another confirmation`, t => {
    for (const identity of ['missing', 'several', 'other', 'enabled', 'disabled']) {
      const ctx = scratch(t);
      const target = gitRepo(ctx, 'target', { remote: identity === 'other' ? 'https://gitlab.com/example-owner/repo.git' : ['enabled', 'disabled'].includes(identity) ? REMOTE : null });
      if (identity === 'several') for (const url of [REMOTE, 'https://github.com/example-owner/second.git']) git(target, ['config', '--add', 'remote.origin.url', url]);
      if (['enabled', 'disabled'].includes(identity)) require('./support/governance-observations.cjs').seedMerged(target, identity === 'enabled' ? 'enable' : 'disable', { registryOptions: ctx.options });
      const now = () => new Date();
      const options = { registryOptions: ctx.options, environment: {}, now };
      gate.startSession({ session_id: 'owner', source: 'startup' }, options);
      const epoch = new gate.SessionEpochs(options).get('owner');
      const file = path.join(path.dirname(ctx.registryPath), gate.TICKETS_BASENAME);
      const data = structuredClone(baseReplyStore.store);
      data.sessions = { owner: { ...data.sessions[kind], epoch, at: now().toISOString(), repositories: [{ root: target, id: stateOf(ctx, target).repository_id, mark: null }] } };
      data.deliveries.forEach(receipt => { receipt.at = now().toISOString(); });
      const seed = () => fs.writeFileSync(file, JSON.stringify(data));
      const receipts = () => assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).deliveries, data.deliveries, 'spent delivery receipts stay intact');
      const tools = new gate.ToolGate(options);
      const prompts = new gate.PromptHold(options);
      for (const tool_name of ['CronCreate', 'ScheduleWakeup', 'RemoteTrigger']) {
        seed();
        assert.equal(tools.decide({ tool_name, cwd: ctx.root, session_id: 'owner', tool_input: { prompt: 'Check later.' } }), null, `${identity}/${tool_name}`);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sessions, data.sessions, 'ignored entries stay on disk');
        receipts();
      }
      seed();
      if (kind !== 'pending') {
        const ticket = kind === 'bound' ? baseReplyStore.bound_ticket : baseReplyStore.ticket;
        for (const word of ['confirm-no', 'no']) {
          seed();
          const result = prompts.answerTicket(ticket, word);
          assert.equal(result.ok, false, `${identity}/${word}`);
          assert.match(result.text, /Nothing was recorded/);
          assert.doesNotMatch(result.text, /Ask the user|Is that right/);
          assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sessions, data.sessions, 'an ignored ticket cannot be spent or confirmed');
          receipts();
        }
      }
      // A pending old confirmation must not hijack a reply to a different GitHub question either.
      seed();
      const held = gitRepo(ctx, 'undecided', { remote: 'https://github.com/example-owner/undecided.git' });
      const started = prompts.decide({ cwd: held, prompt: 'Start here.', sessionId: 'owner' });
      assert.equal(started.action, 'pass');
      assert.ok(started.context.includes(QUESTION_LINE));
      const reply = prompts.decide({ cwd: held, prompt: 'Probably your recommendation.', sessionId: 'owner' });
      const ticket = replyTicket(reply);
      assert.ok(ticket);
      assert.doesNotMatch(reply.context, /Is that right/);
      assert.deepEqual(new gate.ReplyTickets(options).peek(ticket, 'owner').repositories.map(item => item.root), [held]);
      receipts();
      writesNothingIn(target);
    }
  });
}

test('upgrade reply state: undecided and unreadable targets keep scheduling refused while a reply is awaited, including mixed targets', t => {
  const ctx = scratch(t);
  const held = gitRepo(ctx, 'held');
  const off = gitRepo(ctx, 'off', { remote: null });
  const options = { registryOptions: ctx.options };
  gate.startSession({ session_id: 'owner', source: 'startup' }, options);
  const epoch = new gate.SessionEpochs(options).get('owner');
  const file = path.join(path.dirname(ctx.registryPath), gate.TICKETS_BASENAME);
  for (const kind of ['ticket', 'pending', 'bound']) for (const unreadable of [false, true]) {
    const data = structuredClone(baseReplyStore.store);
    data.sessions = { owner: { ...data.sessions[kind], epoch, at: new Date().toISOString(), repositories: [held, off].map(root => ({ root, id: stateOf(ctx, root).repository_id, mark: null })) } };
    data.deliveries.forEach(receipt => { receipt.at = new Date().toISOString(); });
    fs.writeFileSync(file, JSON.stringify(data));
    const stateReader = cwd => cwd === held && unreadable ? { state: 'UNDECIDED', rule: 'ERROR', error_code: 'STATE_UNREADABLE', root: held } : stateOf(ctx, cwd);
    const tools = new gate.ToolGate({ ...options, stateReader });
    assert.match(tools.decide({ tool_name: 'CronCreate', cwd: ctx.root, session_id: 'owner', tool_input: { prompt: 'yes' } })?.deny || '', /no prompt is scheduled/);
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(kept.sessions, data.sessions, 'lookups keep the original stored targets');
    assert.deepEqual(kept.deliveries, data.deliveries);
    const tickets = new gate.ReplyTickets({ ...options, gate: new gate.GovernanceGate({ ...options, stateReader }) });
    assert.equal(tickets.live('owner', epoch), true);
    let ticket = kind === 'bound' ? baseReplyStore.bound_ticket : baseReplyStore.ticket;
    if (kind === 'pending') {
      const pending = tickets.pending('owner', epoch);
      assert.deepEqual(pending.repositories.map(item => item.root), [held]);
      ticket = tickets.issue('owner', epoch, pending.repositories, pending.command);
    }
    assert.deepEqual(tickets.peek(ticket, 'owner').repositories.map(item => item.root), [held]);
    const taken = tickets.take(ticket);
    assert.deepEqual(taken.repositories.map(item => item.root), [held], 'spending returns only undecided targets');
    assert.equal(tickets.peek(ticket, 'owner'), null);
    tickets.confirm('owner', epoch, 'disable', taken.repositories);
    assert.deepEqual(tickets.pending('owner', epoch).repositories.map(item => item.root), [held]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sessions.owner.repositories, taken.repositories);
    tickets.drop('owner');
    assert.equal(tickets.live('owner', epoch), false);
    assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(file, 'utf8')).sessions, 'owner'), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).deliveries, data.deliveries);
  }
});

test('L8: a session start in a clone whose own "no" is recorded asks nothing and discards its queued turns', t => {
  const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
  const ctx = scratch(t), repo = gitRepo(ctx, 'declined');
  fs.mkdirSync(path.join(repo, '.git', 'toolkit'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'toolkit', 'governance-no.v1.json'), JSON.stringify({ schema: 'toolkit.governance-no.v1', repository_id: governance.readIdentity(repo).repository_id, decided_at: '2026-11-29T00:00:00.000Z' }));
  const deps = { sessionsDir: path.join(ctx.root, 'programme-sessions') }, hash = checkpoint.sessionHash('declined-owner');
  checkpoint.writeLocalBinding({ session_hash: hash, repo_root: repo }, deps);
  fs.writeFileSync(checkpoint.queueFile(hash, deps), JSON.stringify({ schema: 'toolkit.programme-checkpoint-queue.v1', entries: [{ at: new Date().toISOString(), repository: 'acme/app', issue: 423, assignment: 'g1-a1', facts: null, entry: null }] }));
  assert.equal(checkpoint.queueSummary(repo, deps).count, 1, 'a queued turn waits before the session start');
  const options = { registryOptions: ctx.options, programmeDeps: deps, environment: {} };
  const before = new gate.GovernanceGate(options).evaluate(repo, { sessionId: 'owner' });
  assert.deepEqual([before.open, before.reason, before.state.rule], [false, 'decided', 'L1']);
  gate.startSession({ cwd: repo, session_id: 'owner', source: 'startup' }, options);
  assert.equal(checkpoint.queueSummary(repo, deps).count, 0, 'the queued turn is discarded');
  assert.equal(fs.existsSync(checkpoint.queueFile(hash, deps)), false);
  const after = new gate.GovernanceGate(options).evaluate(repo, { sessionId: 'owner' });
  assert.deepEqual([after.open, after.reason, after.state.rule], [false, 'decided', 'L1']);
  assert.equal(gate.sessionLine(repo, options).includes(QUESTION_LINE), false, 'no governance question');
});
