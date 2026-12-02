'use strict';
const { assert, childProcess, crypto, fs, os, path, test, recordMerged, repoRoot, scripts, gate, governance, claudeHook, codexHook, codexSessionStartScript, codexSetup, managedBlock, REMOTE, QUESTION_LINE, AGENT_LINE, noticeOf, git, scratch, gitRepo, hold, tools, stateOf, OLD_FOLDER, oldCopy, writesNothingIn, registryBytes, projects, hostile, replyTicket, answerFixture, baseReplyStore, boundOf, askOf, REAL_THREAD_WAKE, REAL_CHAT_WAKE, ATTACHMENT_MESSAGE, FILE_ATTACHMENT, IMAGE_ATTACHMENT, MUST_PASS, MUST_PASS_POWERSHELL, ROOT_GITIGNORE_ROWS, snapshot, UAT_REPORT, REPORT_WRITE, card, clone } = require('./toolkit-governance-gate-support.cjs');

const asksIn = result => result.action === 'pass' && String(result.context).includes(QUESTION_LINE);

// Split to keep the per-file time budget.
test('what the agent is told: the user answers in chat (typed, or on a card the app chose), and is never asked to run a command', (t) => {
  const ctx = scratch(t);
  const repo = gitRepo(ctx, 'repo');
  assert.equal(tools(ctx).decide({ tool_name: 'Bash', cwd: repo, tool_input: { command: 'ls' } }), null, 'work is not refused');
  const line = gate.sessionLine(repo, { registryOptions: ctx.options });
  const refused = tools(ctx).decide({ tool_name: 'Bash', cwd: repo, tool_input: { command: 'node repo/scripts/toolkit-governance.cjs enable' } }).deny;
  const question = hold(ctx).decide({ cwd: repo, prompt: 'hello', sessionId: 's1' }).context;
  for (const text of [line, refused, question]) {
    // The question the user reads offers yes, no or later; agent texts name the commands to recognise.
    assert.match(text, text === question ? /^   - \*\*A\. Yes \(recommended\):\*\* .*\n   - \*\*B\. Later:\*\* .*\n   - \*\*C\. No:\*\* /m : /`toolkit governance enable` or `toolkit governance disable` as (?:a|their own) message/, text);
    assert.doesNotMatch(text, /run the command|in (?:your|their) own terminal|toolkit-governance\.cjs/, text);
    assert.ok(text.endsWith(gate.NEVER_OWNER), text);
  }
  // An agent cannot forge an asked run either: the file lives with Toolkit's user state.
  const forged = path.join(path.dirname(ctx.registryPath), gate.NOT_NOW_BASENAME);
  assert.ok(tools(ctx).decide({ tool_name: 'Write', cwd: repo, tool_input: { file_path: forged } }).deny);
});

// Owner test, 23 Nov: the agent passed the answer commands on to the owner ("or send `toolkit
// governance enable`") and quoted their message back ("because 'refresh governance' isn't a yes, no
// or later"). The owner is asked yes, no or later only; the commands are for agents to recognise.
test('the owner is offered only yes, no or later: agent texts that name the commands say never to show them, and a reply that is not an answer is never quoted back', (t) => {
  const ctx = scratch(t);
  const repo = gitRepo(ctx, 'repo');
  const question = hold(ctx).decide({ cwd: repo, prompt: 'fix the login bug', sessionId: 's1' }).context;
  assert.doesNotMatch(noticeOf(question), /toolkit governance (?:enable|disable)/, 'the question the owner reads names no command');
  assert.deepEqual(noticeOf(question).split('\n').filter(entry => /^   - \*\*[A-C]\. /.test(entry)).map(entry => /\*\*([A-C]\. [^:(]+)/.exec(entry)[1].trim()), ['A. Yes', 'B. Later', 'C. No']);
  const reply = hold(ctx).decide({ cwd: repo, prompt: 'what does that mean?', sessionId: 's1' }).context;
  assert.match(reply, /- If it is about something else, a question, or unclear, record nothing and carry on with what they asked\. Do not ask the governance question again or quote their message back; if you mention it, say in plain words only that no governance answer was recorded\./);
  const line = gate.sessionLine(repo, { registryOptions: ctx.options });
  const refused = tools(ctx).decide({ tool_name: 'Bash', cwd: repo, tool_input: { command: 'node repo/scripts/toolkit-governance.cjs enable' } }).deny;
  for (const text of [reply, line, refused, gate.LATER_CONTEXT]) {
    assert.match(text, /`toolkit governance enable` or `toolkit governance disable`/, text);
    assert.match(text, /[Nn]ever show the user these commands or ask them to type one/, text);
  }
});

// Owner test 2, 23 Nov: the first message of the chat was "refresh governance", so the owner got the
// session question (a card in Claude Code) and then the bank. The bank asks whether to turn
// governance on, so a first message that asks for the bank gets no session question, now or later.
test('a first message that asks for the bank gets no session question: the bank is the one ask', (t) => {
  const ctx = scratch(t);
  for (const [index, phrase] of ['refresh governance', 'toolkit governance', 'Setup governance.'].entries()) {
    const repo = gitRepo(ctx, `bank-first-${index}`);
    const first = hold(ctx).decide({ cwd: repo, prompt: phrase, sessionId: `s${index}` });
    assert.equal(first.action, 'pass');
    assert.ok(!asksIn(first), `${phrase}: no session question`);
    assert.equal(first.notice, undefined, `${phrase}: no card`);
    const next = hold(ctx).decide({ cwd: repo, prompt: 'yes', sessionId: `s${index}` });
    assert.ok(!asksIn(next), 'not asked on a later message either');
    assert.doesNotMatch(String(next.context || ''), / ANSWER [0-9a-f]{32}/, 'no session-question reply ticket');
  }
  // Any other first message still gets the question.
  assert.ok(asksIn(hold(ctx).decide({ cwd: gitRepo(ctx, 'work-first'), prompt: 'fix the login bug', sessionId: 'w1' })));
});

test('H-08: a decision made at the terminal ends the question, and nothing is handed back', (t) => {
  const ctx = scratch(t);
  const repo = gitRepo(ctx, 'repo');
  assert.ok(asksIn(hold(ctx).decide({ cwd: repo, prompt: 'sent while away', sessionId: 's1' })));
  require('./support/governance-observations.cjs').seedMerged(repo, 'disable', { registryOptions: ctx.options });
  for (const sessionId of ['s1', 's2', undefined]) assert.deepEqual(hold(ctx).decide({ cwd: repo, prompt: 'anything', sessionId }), { action: 'pass' });
  assert.equal(fs.existsSync(ctx.heldPath), false);
});

test('a copy in the repository is never the authority: forged and edited copies decide and change nothing', (t) => {
  const ctx = scratch(t);
  const repo = gitRepo(ctx, 'repo');
  // Forged: a hand-written ENABLED file with no decision behind it decides nothing.
  fs.mkdirSync(path.join(repo, OLD_FOLDER), { recursive: true });
  const forged = JSON.stringify({ schema: 'toolkit.repository-governance.v1', repository_id: stateOf(ctx, repo).repository_id, state: 'ENABLED', basis: 'your decision', updated_at: 'x', history: [] });
  fs.writeFileSync(oldCopy(repo), forged);
  assert.ok(asksIn(hold(ctx).decide({ cwd: repo, prompt: 'go', sessionId: 's1' })), 'still undecided, so still asked');
  assert.match(gate.sessionLine(repo, { registryOptions: ctx.options }), /not decided yet, so this repository counts as off/);
  assert.equal(stateOf(ctx, repo).state, 'UNDECIDED');
  // Decided as DISABLED: the ENABLED file changes nothing and is never rewritten.
  require('./support/governance-observations.cjs').seedMerged(repo, 'disable', { registryOptions: ctx.options });
  assert.deepEqual(hold(ctx).decide({ cwd: repo, prompt: 'go', sessionId: 's2' }), { action: 'pass' });
  assert.equal(stateOf(ctx, repo).state, 'DISABLED');
  assert.equal(fs.readFileSync(oldCopy(repo), 'utf8'), forged);
  // Deleted: nothing comes back.
  fs.rmSync(path.join(repo, OLD_FOLDER), { recursive: true });
  assert.equal(hold(ctx).decide({ cwd: repo, prompt: 'go' }).action, 'pass');
  writesNothingIn(repo);
});

for (const decision of ['disable', 'enable']) {
  for (const row of ROOT_GITIGNORE_ROWS) {
    test(`B2 matrix: ${decision}d repository, root .gitignore ${row.name}: never edited, never held, git status clean`, (t) => {
      const ctx = scratch(t);
      const slug = `${decision}-${row.name.replace(/[^a-z]+/g, '-')}`;
      const repo = gitRepo(ctx, slug, { remote: `https://github.com/example-owner/${slug}.git` });
      try { row.make(repo); } catch (error) {
        if (error.code === 'EPERM' && process.platform === 'win32') return t.skip('symlinks need privileges on this Windows runner');
        throw error;
      }
      git(repo, ['add', '-A']);
      git(repo, ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', 'fixture']);
      if (row.after) row.after(repo);
      t.after(() => { try { fs.chmodSync(path.join(repo, '.gitignore'), 0o644); } catch { /* absent or not a file */ } });
      const before = snapshot(path.join(repo, '.gitignore'));
      require('./support/governance-observations.cjs').seedMerged(repo, decision, { registryOptions: ctx.options });
      for (let round = 0; round < 3; round += 1) {
        assert.equal(hold(ctx).decide({ cwd: repo, prompt: `request ${round}` }).action, 'pass');
        assert.equal(tools(ctx).decide({ tool_name: 'Bash', cwd: repo, tool_input: { command: 'ls' } }), null);
        assert.equal(tools(ctx).decide({ tool_name: 'Edit', cwd: repo, tool_input: { file_path: path.join(repo, 'a.txt') } }), null);
      }
      assert.equal(snapshot(path.join(repo, '.gitignore')), before);
      assert.equal(stateOf(ctx, repo).state, decision === 'enable' ? 'ENABLED' : 'DISABLED');
      writesNothingIn(repo);
      assert.equal(git(repo, ['status', '--porcelain', '--untracked-files=all']), '');
    });
  }
}

for (const decision of ['disable', 'enable']) {
  for (const type of ['file', 'dir', 'junction']) {
    test(`${decision}d repository with a ${type} where the old copy folder was: never touched, never held`, (t) => {
      const ctx = scratch(t);
      const repo = gitRepo(ctx, `leftover-${decision}-${type}`, { remote: `https://github.com/example-owner/leftover-${decision}-${type}.git` });
      const sibling = gitRepo(ctx, `sibling-${decision}-${type}`, { remote: `https://github.com/example-owner/sibling-${decision}-${type}.git` });
      fs.writeFileSync(path.join(sibling, '.gitignore'), 'node_modules/\n');
      git(sibling, ['add', '-A']);
      git(sibling, ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture']);
      const placed = path.join(repo, OLD_FOLDER);
      if (type === 'file') fs.writeFileSync(placed, 'not a folder\n');
      else {
        try { fs.symlinkSync(sibling, placed, type); } catch (error) {
          if (error.code === 'EPERM' && process.platform === 'win32') return t.skip('directory symlinks need privileges on this Windows runner');
          throw error;
        }
      }
      const decided = require('./support/governance-observations.cjs').seedMerged(repo, decision, { registryOptions: ctx.options });
      assert.equal(decided.reason, 'decided');
      for (let round = 0; round < 2; round += 1) {
        assert.equal(hold(ctx).decide({ cwd: repo, prompt: `request ${round}` }).action, 'pass');
        assert.equal(tools(ctx).decide({ tool_name: 'Bash', cwd: repo, tool_input: { command: 'ls' } }), null);
      }
      assert.match(gate.sessionLine(repo, { registryOptions: ctx.options }), new RegExp(`^Toolkit governance: ${decision === 'enable' ? 'ENABLED' : 'DISABLED'}`));
      // The state line itself; an enabled one is followed by the fixed governed rules text.
      assert.doesNotMatch(gate.sessionLine(repo, { registryOptions: ctx.options }).split('\n\n')[0], /copy/);
      if (type === 'file') assert.equal(fs.readFileSync(placed, 'utf8'), 'not a folder\n');
      else assert.equal(fs.lstatSync(placed).isSymbolicLink(), true, 'the link itself is left in place');
      assert.equal(fs.existsSync(path.join(sibling, 'governance.json')), false);
      assert.equal(fs.readFileSync(path.join(sibling, '.gitignore'), 'utf8'), 'node_modules/\n');
      assert.equal(git(sibling, ['status', '--porcelain', '--untracked-files=all']), '');
    });
  }
}

test('R7: a working-tree binding is neither merged nor the user\'s answer; it is asked about once, counts as off, and applies only once merged', (t) => {
  const ctx = scratch(t);
  const carried = gitRepo(ctx, 'carried', { block: true, binding: true });
  const before = stateOf(ctx, carried);
  assert.deepEqual([before.state, before.rule, before.reason, before.governed_rules_bind], ['UNDECIDED', 'R7', 'no-decision', false]);
  assert.ok(before.notes.includes('pending-binding-merge'));
  const first = hold(ctx).decide({ cwd: carried, prompt: 'go', sessionId: 's1' });
  assert.ok(asksIn(first));
  assert.match(noticeOf(first.context), /^Its working tree has a programme binding that is not merged on the default branch yet\.$/m);
  assert.equal(tools(ctx).decide({ tool_name: 'Bash', cwd: carried, session_id: 's1', tool_input: { command: 'ls' } }), null);
  assert.match(gate.sessionLine(carried, { registryOptions: ctx.options, sessionId: 's1' }), /not decided yet, so this repository counts as off/);
  // An earlier version's copy saying ENABLED by repository opt-in grants nothing.
  fs.mkdirSync(path.join(carried, OLD_FOLDER), { recursive: true });
  const leftover = JSON.stringify({ schema: 'toolkit.repository-governance.v1', repository_id: before.repository_id, state: 'ENABLED', basis: 'repository opt-in', history: [] });
  fs.writeFileSync(oldCopy(carried), leftover);
  // The next message goes to the agent to read, with a reply ticket; it decides nothing.
  const again = hold(ctx).decide({ cwd: carried, prompt: 'again', sessionId: 's1' });
  assert.equal(again.action, 'pass');
  assert.match(again.context, /Read what they mean before anything else/);
  assert.equal(stateOf(ctx, carried).state, 'UNDECIDED');
  assert.deepEqual(hold(ctx).decide({ cwd: carried, prompt: 'yes', sessionId: 's1' }), { action: 'pass' }, 'a later yes is ordinary work');
  const after = stateOf(ctx, carried);
  assert.deepEqual([after.state, after.rule, after.governed_rules_bind], ['UNDECIDED', 'R7', false], 'records bind only once the binding merges');
  recordMerged(carried, { registryPath: ctx.options.registryPath });
  const merged = stateOf(ctx, carried);
  assert.deepEqual([merged.state, merged.rule, merged.governed_rules_bind], ['ENABLED', 'M1', true]);
  assert.equal(fs.readFileSync(oldCopy(carried), 'utf8'), leftover, 'the old copy is never rewritten');
});

test('a plain folder is DISABLED automatically, never held, and nothing is written into it', (t) => {
  const ctx = scratch(t);
  const plain = path.join(ctx.root, 'X-Boundaries');
  fs.mkdirSync(plain);
  if (governance.findGitRoot(plain) !== null) return;
  assert.deepEqual(hold(ctx).decide({ cwd: plain, prompt: 'go' }), { action: 'pass' });
  assert.equal(tools(ctx).decide({ tool_name: 'Bash', cwd: plain, tool_input: { command: 'ls' } }), null);
  assert.match(gate.sessionLine(plain, { registryOptions: ctx.options }), /^Toolkit governance: DISABLED automatically \(this folder is not a git repository/);
  assert.deepEqual(new gate.GovernanceGate({ registryOptions: ctx.options }).evaluate(plain).reason, 'no-git');
  writesNothingIn(plain);
  for (const personal of [path.join(ctx.root, 'home'), path.join(ctx.root, 'home', 'Desktop'), path.join(ctx.root, 'home', 'Downloads')]) {
    fs.mkdirSync(personal, { recursive: true });
    assert.deepEqual(hold(ctx).decide({ cwd: personal, prompt: 'go' }), { action: 'pass' }, personal);
    writesNothingIn(personal);
  }
  assert.equal(fs.existsSync(ctx.heldPath), false);
  assert.equal(registryBytes(ctx), null);
});

test('tools: an undecided repository runs every tool, question cards included; Toolkit forces and refuses no card', (t) => {
  const ctx = scratch(t);
  const repo = gitRepo(ctx, 'repo');
  for (const session_id of [undefined, 'marked']) {
    if (session_id) { gate.startSession({ session_id, source: 'startup', cwd: repo }, { registryOptions: ctx.options }); hold(ctx).decide({ cwd: repo, prompt: 'hello', sessionId: session_id }); }
    for (const [tool_name, tool_input] of [['Bash', { command: 'ls' }], ['PowerShell', { command: 'dir' }], ['Edit', { file_path: 'a.js' }], ['Write', { file_path: 'b.js' }],
      ['apply_patch', { input: '*** Begin Patch\n*** Add File: c.js\n+x\n*** End Patch' }], ['Agent', { prompt: 'help' }], ['mcp__github__create_pull_request', {}], ['exec_command', { cmd: 'ls' }],
      ['AskUserQuestion', { questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red' }, { label: 'Blue' }] }] }]]) {
      assert.equal(tools(ctx).decide({ tool_name, cwd: repo, session_id, tool_input }), null, tool_name);
    }
    for (const tool_name of ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'TodoWrite', 'Skill', 'ToolSearch']) assert.equal(tools(ctx).decide({ tool_name, cwd: repo, session_id, tool_input: {} }), null, tool_name);
  }
  // A card carrying the governance question is the app's own way of asking it: never refused, whoever shows it.
  const governanceCard = { questions: [{ question: gate.QUESTION_TEXT, header: 'Governance', multiSelect: false, options: [{ label: 'A. Yes', description: '' }, { label: 'B. Later', description: '' }, { label: 'C. No', description: '' }] }] };
  for (const session_id of ['marked', undefined]) assert.equal(tools(ctx).decide({ tool_name: 'AskUserQuestion', cwd: repo, session_id, tool_use_id: 'a', tool_input: governanceCard }), null);
  const plain = path.join(ctx.root, 'plain');
  fs.mkdirSync(plain);
  for (const tool_name of ['Read', 'Grep']) assert.equal(tools(ctx).decide({ tool_name, cwd: plain, tool_input: {} }), null, `${tool_name} outside a repository`);
  assert.equal(tools(ctx).decide({ tool_name: 'AskUserQuestion', cwd: plain, tool_input: governanceCard }), null, 'where nothing is open a card means nothing');
  require('./support/governance-observations.cjs').seedMerged(repo, 'enable', { registryOptions: ctx.options });
  assert.equal(tools(ctx).decide({ tool_name: 'Bash', cwd: repo, tool_input: { command: 'ls' } }), null);
});

test('with no hold, the shell still cannot reach Toolkit\'s user state, run its proposal code or give the answer, in every folder', (t) => {
  const ctx = scratch(t);
  const undecided = gitRepo(ctx, 'undecided');
  const enabled = gitRepo(ctx, 'enabled');
  require('./support/governance-observations.cjs').seedMerged(enabled, 'enable', { registryOptions: ctx.options });
  const plain = fs.mkdtempSync(path.join(ctx.root, 'plain-'));
  const STATE = 'Toolkit\'s user-state files';
  const refused = [
    // Toolkit's user state, by path (the merge hold's check) and through a folder change.
    ['echo {} > ~/.ai-agent-toolkit/user-state/governance-reply-tickets.v1.json', STATE],
    ['cd ~/.ai-agent-toolkit && rm -rf user-state', STATE],
    ['cd ~ && rm -f .ai-agent-toolkit/user-state/governance-asked-runs.v1.json', STATE],
    // The proposal code, run directly or from an inline script.
    [`node -e "new (require('./repo/scripts/toolkit-governance-proposal.cjs').GovernanceProposals)({}).request('.', 'enable')"`, 'its governance proposals'],
    ['node repo/scripts/toolkit-governance-proposal.cjs', 'its governance proposals'],
    ['bun -e "require(\'C:/t/toolkit-governance-proposal\')"', 'its governance proposals'],
    // The governance CLI with a decision after its options.
    ['node repo/scripts/toolkit-governance.cjs --json enable', 'only the user answers'],
    ['node repo/scripts/toolkit-governance.cjs --repo . disable', 'only the user answers'],
  ];
  const allowed = [
    'node repo/scripts/run-tests.cjs repo/tests/toolkit-governance-proposal.test.cjs',
    'git diff -- repo/scripts/toolkit-governance-proposal.cjs',
    'node repo/scripts/toolkit-governance.cjs --json status',
    'ls user-state',
  ];
  for (const cwd of [undecided, enabled, plain]) {
    for (const [tool_name, key] of [['Bash', 'command'], ['PowerShell', 'command']]) {
      const respond = command => claudeHook.respond('PreToolUse', { cwd, session_id: 'A', tool_name, tool_input: { [key]: command } }, { registryOptions: ctx.options, environment: {} });
      for (const [command, reason] of refused) {
        const result = respond(command).hookSpecificOutput || {};
        assert.equal(result.permissionDecision, 'deny', `${path.basename(cwd)} ${tool_name}: ${command}`);
        assert.ok(String(result.permissionDecisionReason).includes(reason), `${command}: ${result.permissionDecisionReason}`);
      }
      for (const command of allowed) {
        assert.notEqual(respond(command).hookSpecificOutput?.permissionDecision, 'deny', `${path.basename(cwd)} ${tool_name}: ${command}`);
      }
    }
  }
});
