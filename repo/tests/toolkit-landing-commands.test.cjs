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
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const permissions = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-permissions.cjs'));
const { LandingCommands } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-landing-commands.cjs'));
const refused = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-refused-landing.cjs'));

const HEAD = 'a'.repeat(40);
const SCRIPTS = ['skills/github-program-reconciler/scripts/programme.cjs', 'repo/scripts/toolkit-merge-train.cjs', 'repo/scripts/toolkit-cloud-workflows.cjs',
  'repo/scripts/toolkit-auto-merge-eligible.cjs', 'repo/scripts/toolkit-landed-check.cjs', 'repo/scripts/toolkit-merge-retry.cjs', 'repo/scripts/toolkit-permissions.cjs', 'repo/scripts/toolkit-store.cjs',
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

// The printed check, run as printed (16 Dec 2026, live): every landing step named --base origin/<branch>,
// but the check took only a commit ID, so it always exited 2 and a pull request that could land by itself
// went to the owner.
const eligible = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-auto-merge-eligible.cjs'));
const { scopeWithProof } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-copies-proof.cjs'));
const { FINDING_CODES } = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));

// A clone with origin/main and two pull request heads: one that may land by itself, one that changes CI.
function clone(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-clone-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  const commit = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
    git('add', '-A');
    git('commit', '-q', '-m', file);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  const main = commit('a.md', 'a\n');
  git('checkout', '-q', '-b', 'docs');
  const docs = commit('b.md', 'b\n');
  git('checkout', '-q', '-b', 'ci', main);
  const ci = commit('.github/workflows/ci.yml', 'name: ci\n');
  git('update-ref', 'refs/remotes/origin/main', main);
  const body = path.join(root, '.git', 'body.md');
  fs.writeFileSync(body, 'Change.\n\nUAT: NOT_REQUIRED (nothing to try)\n');
  return { root, git, main, docs, ci, body: body.replace(/\\/g, '/') };
}

// Every eligibility command in `text`, with the blanks an agent fills in filled in.
function printedChecks(text, { head, body }) {
  return [...text.matchAll(/node (?:"[^"]+"|\S+) --base \S+(?: branch>)? --head (?:<its full head>|[0-9a-f]{40}) --body-file <[^>]+>/g)]
    .map(([command]) => command.replace('<Toolkit>', ROOT.replace(/\\/g, '/')).replace('<default branch>', 'main').replace('<its full head>', head)
      .replace(/--body-file <[^>]+>$/, `--body-file "${body}"`));
}

test('each eligibility command Toolkit prints runs as printed and gives the merge hold\'s own scope', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-real-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, '.ai-agent-toolkit', 'current'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: ROOT }));
  const commands = new LandingCommands({ userHome: home });
  const repo = clone(t);
  for (const [name, head, exit] of [['docs', repo.docs, 0], ['ci', repo.ci, 1]]) {
    // What the merge hold reads for this head: the scope against this folder's copy of origin's main.
    const hold = scopeWithProof(repo.root, eligible.commitOf(repo.root, 'refs/remotes/origin/main'), head);
    assert.equal(hold.eligible, exit === 0, name);
    for (const [step, text] of [['alone', commands.alone({ pr: 12, head, base: 'origin/main' })], ['landing rule', commands.landingRule()], ['BOT_PR_OPEN', FINDING_CODES.BOT_PR_OPEN.next_action]]) {
      const printed = printedChecks(text, { head, body: repo.body });
      assert.equal(printed.length, 1, `${step}: ${text}`);
      assert.match(printed[0], /toolkit-auto-merge-eligible\.cjs"? --base origin\/main /);
      const run = spawnSync(`${printed[0]} --json`, { cwd: repo.root, encoding: 'utf8', shell: true, windowsHide: true });
      assert.equal(run.status, exit, `${step} on ${name}: ${printed[0]}\n${run.stdout}${run.stderr}`);
      const answer = JSON.parse(run.stdout);
      assert.deepEqual([answer.eligible, answer.reasons], [hold.eligible, hold.reasons], `${step} on ${name}`);
    }
  }
});

test('a base or head this computer does not have exits 2 and names the exact fetch; a local or ambiguous name never counts', t => {
  const repo = clone(t);
  const check = (base, head) => {
    let text = '';
    const out = { write: part => { text += part; } };
    return { exit: eligible.main(['--base', base, '--head', head, '--body-file', repo.body], { cwd: repo.root, stdout: out, stderr: out }), text };
  };
  const unread = (base, head, words) => {
    const { exit, text } = check(base, head);
    assert.equal(exit, 2, `${base} ${head}: ${text}`);
    assert.ok(text.includes(words), `${base} ${head}: ${text}`);
    assert.match(text, /run this check again before any merge/);
  };
  assert.equal(check('origin/main', repo.docs).exit, 0);
  const gone = 'f'.repeat(40);
  unread('origin/main', gone, `git fetch origin ${gone}`);
  unread(gone, repo.docs, `git fetch origin ${gone}`);
  unread('origin/release/2', repo.docs, 'git fetch origin release/2:refs/remotes/origin/release/2');
  // A local branch is never the base: it may already hold the pull request's own commits.
  for (const base of ['main', 'docs', 'refs/heads/main', 'HEAD', 'upstream/main', 'origin/', '--all', 'origin/main^', 'origin/main~1']) unread(base, repo.docs, 'origin/<branch>');
  unread('origin/main', 'HEAD', 'full commit ID');
  // Git alone would pick the tag or the local branch of this name before origin's branch.
  for (const ref of ['refs/tags/origin/main', 'refs/heads/origin/main']) {
    repo.git('update-ref', ref, repo.docs);
    unread('origin/main', repo.docs, ref);
    repo.git('update-ref', '-d', ref);
  }
  assert.equal(check('origin/main', repo.docs).exit, 0);
  // A base that already holds the head shows no change, so it answered yes for a CI change the merge hold
  // refuses (PR 2138 G2 L1): the pull request's own branch, its own commit, or a name shaped like a commit ID.
  repo.git('update-ref', 'refs/remotes/origin/ci', repo.ci);
  repo.git('branch', 'abcdef1', repo.ci);
  repo.git('tag', 'abcdef2', repo.ci);
  unread('origin/ci', repo.ci, 'origin/main');
  for (const base of [repo.ci, 'abcdef1', 'abcdef2']) unread(base, repo.ci, 'already holds the head');
  // The own branch as it stood before its last push holds the CI change too, so only the default branch counts.
  repo.git('checkout', '-q', 'ci');
  fs.writeFileSync(path.join(repo.root, 'c.md'), 'c\n');
  repo.git('add', '-A');
  repo.git('commit', '-q', '-m', 'c');
  unread('origin/ci', repo.git('rev-parse', 'HEAD'), 'origin/main');
  // The default branch is the one origin names, whatever it is called.
  repo.git('update-ref', 'refs/remotes/origin/trunk', repo.main);
  unread('origin/trunk', repo.docs, 'git remote set-head origin --auto');
  repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  assert.equal(check('origin/trunk', repo.docs).exit, 0);
  unread('origin/main', repo.docs, 'origin/trunk');
  repo.git('symbolic-ref', '-d', 'refs/remotes/origin/HEAD');
  assert.equal(eligible.eligibilityOf(repo.root, 'origin/main', repo.docs), null, 'other callers keep the strict reader');
});

test('every landing step says a check that could not read is fixed and run again, never followed by the merge', t => {
  const { home } = computer(t);
  const commands = new LandingCommands({ userHome: home });
  for (const text of [commands.alone({ pr: 12, head: HEAD, base: 'origin/main' }), commands.landingRule(), FINDING_CODES.BOT_PR_OPEN.next_action, FINDING_CODES.LAND_DUE.next_action]) {
    assert.match(text, /on exit 2[^.;]* run the check again/i);
    assert.doesNotMatch(text, /exit 1 or 2/);
  }
});

// 17 Dec 2026: GitHub refused a merge with every check passed, and the step after it went straight to the owner.
test('every landing step that names the merge names what to do when GitHub refuses it, by the installed path', t => {
  const { home, toolkit } = computer(t);
  const commands = new LandingCommands({ userHome: home });
  const step = head => `if GitHub itself refuses the merge, save what it printed to a file and run node "${toolkit}/repo/scripts/toolkit-merge-retry.cjs" --pr ${head === HEAD ? 12 : '<n>'} --head ${head} --refusal <file> as one background wait before telling the owner, then do what it says (never for a refusal by the merge hold or the app)`;
  assert.ok(commands.alone({ pr: 12, head: HEAD, base: 'origin/main' }).includes(step(HEAD)));
  assert.ok(commands.landingRule().includes(step('<its full head>')));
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
