'use strict';

// Proved Toolkit refreshes land on their own: the closure matrix of who may land what, as one table,
// against a governed fixture repository, a Toolkit fixture checkout and fakes for GitHub's reads. A
// refresh pull request whose every changed file is byte for byte Toolkit main's own render at the
// commit its head names lands under the repository's task auto-merge switch, pinned to that head, with
// one notice after; anything outside the proof keeps the owner's typed merge. Red on the parent: no
// copy proof, no `--land-refresh`, and every refresh waited for a typed merge (its workflows are on the
// merge-authority list).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hostile = require('./support/hostile-inputs.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { NEWEST, signedIn } = require('./support/own-account-github.cjs');
const workflows = require('../scripts/toolkit-cloud-workflows.cjs');
const refresh = require('../scripts/toolkit-cloud-workflows-refresh.cjs');
const { commitLine, scopeWithProof } = require('../scripts/toolkit-copies-proof.cjs');
const { RefreshLanding } = require('../scripts/toolkit-cloud-workflows-land.cjs');
const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');

const { ROOT, SLUG, bindingFor, context, git, message } = require('./support/refresh-proof-fixture.cjs');

const UNKNOWN = 'f'.repeat(40);

// GitHub as the land check reads it: one open refresh pull request at `head` in a repository `owner`
// owns (a User, an Organization, or unreadable), its checks, the TOOLKIT_REF variable and, for an
// organization, the organization variables shared with the repository (null: that read is refused).
// Every call is recorded with its method, so a test can show it only reads.
function github(ctx, head, { checks = [['validate', 'completed', 'success']], pin = null, open = true, owner = 'User', shared = [] } = {}) {
  const calls = [];
  const read = (endpoint, options = {}) => {
    calls.push({ endpoint, method: options.method || 'GET' });
    if (endpoint.startsWith(`repos/${SLUG}/pulls?state=open`)) return open ? [{ number: 7, head: { ref: refresh.BRANCH, sha: head, repo: { full_name: SLUG, ...(owner ? { owner: { type: owner } } : {}) } }, base: { ref: 'main' } }] : [];
    if (endpoint === `repos/${SLUG}/actions/variables/TOOLKIT_REF`) return pin;
    const sharedPage = new RegExp(`^repos/${SLUG}/actions/organization-variables\\?per_page=30&page=(\\d+)$`).exec(endpoint);
    if (sharedPage) {
      // GitHub refuses this read for a user's repository (HTTP 422).
      if (owner !== 'Organization' || shared === null) throw new Error('GitHub refused GET (HTTP 422).');
      const variables = shared.map(name => ({ name, value: 'x' }));
      return { total_count: variables.length, variables: variables.slice((Number(sharedPage[1]) - 1) * 30, Number(sharedPage[1]) * 30) };
    }
    // GitHub Actions check runs, each with its workflow run (support/check-facts.cjs).
    const facts = checkFacts.rest(checks.map(([name, status, conclusion], id) => ({ name, status, conclusion, id: id + 1 })));
    const page = new RegExp(`^repos/${SLUG}/commits/${head}/check-runs\\?per_page=100&page=(\\d+)$`).exec(endpoint);
    if (page) return { total_count: facts.check_runs.length, check_runs: facts.check_runs.slice((Number(page[1]) - 1) * 100, Number(page[1]) * 100) };
    const runs = new RegExp(`^repos/${SLUG}/actions/runs\\?head_sha=${head}&per_page=100&page=(\\d+)$`).exec(endpoint);
    if (runs) return { total_count: facts.workflow_runs.length, workflow_runs: facts.workflow_runs.slice((Number(runs[1]) - 1) * 100, Number(runs[1]) * 100) };
    if (endpoint === `repos/${SLUG}/commits/${head}/status`) return { total_count: 0, statuses: [] };
    throw new Error(`unexpected read ${endpoint}`);
  };
  read.calls = calls;
  return read;
}

const land = (ctx, head, options = {}) => new RefreshLanding({ root: ctx.repo, registryOptions: ctx.registryOptions, github: options.github || github(ctx, head, options), proof: () => ctx.proof(), fetch: () => true }).decide();

// The clock the hook's time limits read, standing still but for what a test lets pass: a busy computer's own
// slowness then uses up none of the hook call's time.
function stoppedClock(t) {
  const start = globalThis.performance.now();
  let passed = 0;
  t.mock.method(globalThis.performance, 'now', () => start + passed);
  return { pass: ms => { passed += ms; }, passed: () => passed };
}

test('commit line reader: exactly the refresh\'s two lines name the Toolkit commit; every other shape refuses', () => {
  const sha = 'a'.repeat(40);
  assert.equal(commitLine(message(sha), refresh.TITLE), sha);
  assert.equal(commitLine(message(sha).trimEnd(), refresh.TITLE), sha);
  hostile.expectDefaultDeny(assert, text => commitLine(text, refresh.TITLE) !== null, hostile.shapes);
  // Every other line break, a byte order mark, tabs (none here, so that variant is the message itself).
  hostile.expectDefaultDeny(assert, text => commitLine(text, refresh.TITLE) !== null, hostile.variants(message(sha)), { allow: ['tabs'] });
  for (const text of [
    `${refresh.TITLE} \n\nToolkit commit: ${sha}\n`, `${refresh.TITLE}\n\nToolkit commit: ${sha} \n`, `${refresh.TITLE}\n\nToolkit commit: ${sha.toUpperCase()}\n`,
    `${refresh.TITLE}\n\nToolkit commit: ${sha.slice(1)}\n`, `${refresh.TITLE}\n\nToolkit commit: ${sha}a\n`, `${refresh.TITLE}\n\nToolkit commit: ${sha}\n\n`,
    `${refresh.TITLE}\n\nToolkit commit: ${sha}\nToolkit commit: ${sha}\n`, `${refresh.TITLE}\n\nSomething else\nToolkit commit: ${sha}\n`, `\n${message(sha)}`,
    `${refresh.TITLE}\nToolkit commit: ${sha}\n`, `${refresh.TITLE}\n\n Toolkit commit: ${sha}\n`, `Refresh the toolkit copies\n\nToolkit commit: ${sha}\n`,
    `${refresh.TITLE}\n\ntoolkit commit: ${sha}\n`, `${refresh.TITLE}\n\nToolkit commit:  ${sha}\n`, `${refresh.TITLE}\n\nToolkit commit: ${sha}\r\n`, '',
  ]) assert.equal(commitLine(text, refresh.TITLE), null, JSON.stringify(text));
  for (const value of [null, undefined, 42, {}, Buffer.from(message(sha))]) assert.equal(commitLine(value, refresh.TITLE), null);
  assert.equal(commitLine(message(sha), ''), null);
  // Linear in the message's length.
  const timed = hostile.timing(text => commitLine(text, refresh.TITLE), size => `${refresh.TITLE}\n\n${'Toolkit commit: '.repeat(Math.ceil(size / 16))}`);
  assert.ok(timed.ok, timed.message);
});

test('closure matrix: a proved refresh lands pinned with a notice; everything else waits, holds or keeps the typed merge', t => {
  // Every route that finds the open refresh pull request gives the bold line that ends the controller's
  // message to the owner: which pull request, what it brings and what happens next (owner record 1397:
  // a refresh named only in a bullet of a long status was missed).
  const NEXT = {
    owner: /it needs your merge, since [^*]+/,
    hold: /the controller checks it again at a later turn/,
    attention: /validate is not green, so the controller is finding out why/,
    wait: /it lands on its own once validate is green, with a notice after/,
  };
  const ownerLine = route => new RegExp(`^\\*\\*Toolkit refresh pull request ${SLUG}#7: brings its Toolkit copies( \\([^)]+\\))? up to Toolkit main; ${NEXT[route].source}\\.\\*\\*$`);
  const ctx = context(t);
  const head = ctx.refreshHead();
  const rows = [
    // [row, what, set-up returning the head, options, route, line pattern]
    ['1', 'switch on, unpinned, all copies, proof passes, on main, green', () => head, {}, 'land', /is proved \(every file is Toolkit commit [0-9a-f]{7}'s render, on Toolkit main\) and green/],
    ['2', 'a required check still running', () => head, { checks: [['validate', 'in_progress', null]] }, 'wait', /still running .* nothing to ask/],
    ['3', 'a required check failed', () => head, { checks: [['validate', 'completed', 'failure']] }, 'attention', /validate failed .* a Toolkit copy that breaks this repository's CI needs a person/],
    ['3', 'a required check never ran', () => head, { checks: [] }, 'attention', /validate has no GitHub Actions run/],
    ['4', 'one byte differs from the render', () => ctx.refreshHead({ change: repo => fs.appendFileSync(path.join(repo, '.github', 'workflows', 'toolkit-programme-sweep.yml'), ' ') }), {}, 'owner', /toolkit-programme-sweep\.yml differs from Toolkit commit [0-9a-f]{7}'s render/],
    ['5', 'another path changed too', () => ctx.refreshHead({ change: repo => fs.writeFileSync(path.join(repo, 'README.md'), 'b\n') }), {}, 'owner', /README\.md is not a file a refresh at [0-9a-f]{7} writes here/],
    ['5', 'a file deleted', () => ctx.refreshHead({ change: repo => fs.rmSync(path.join(repo, 'README.md')) }), {}, 'owner', /README\.md is deleted/],
    ['6', 'the named Toolkit commit is not on Toolkit main', () => ctx.refreshHead({ commit: ctx.toolkit.off }), {}, 'owner', /is not on Toolkit main/],
    ['7', 'the named Toolkit commit is not in this computer\'s Toolkit checkout', () => ctx.refreshHead({ commit: UNKNOWN }), {}, 'hold', /not in this computer's Toolkit checkout/],
    ['10', 'TOOLKIT_REF is set', () => head, { pin: { name: 'TOOLKIT_REF', value: ctx.toolkit.main } }, 'owner', /TOOLKIT_REF variable is set/],
    // G2 L4: an organization's TOOLKIT_REF shared with the repository pins it too (vars.TOOLKIT_REF reads it).
    ['10', 'an organization\'s TOOLKIT_REF shared with the repository', () => head, { owner: 'Organization', shared: ['OTHER', 'TOOLKIT_REF'] }, 'owner', /its organization's TOOLKIT_REF variable is shared with it/],
    ['10', 'TOOLKIT_REF as the 31st variable shared, one page on', () => head, { owner: 'Organization', shared: [...Array.from({ length: 30 }, (_, i) => `VAR_${i}`), 'toolkit_ref'] }, 'owner', /its organization's TOOLKIT_REF variable is shared with it/],
    ['1', 'an organization\'s repository with no TOOLKIT_REF shared', () => head, { owner: 'Organization', shared: ['OTHER'] }, 'land', /is proved/],
    ['10', 'the organization variables cannot be read', () => head, { owner: 'Organization', shared: null }, 'hold', /organization variables shared with the repository could not be read/],
    ['10', 'the repository\'s owner cannot be read', () => head, { owner: null }, 'hold', /Who owns owner\/a could not be read/],
    // G2 round 1, L3: a busy head's required check on the second page of check runs still counts.
    ['1', 'the required check on the second page of 150 check runs', () => head, { checks: [...Array.from({ length: 149 }, (_, i) => [`sweep-${i}`, 'completed', 'success']), ['validate', 'completed', 'success']] }, 'land', /is proved/],
    ['18', 'another actor\'s commit with any other message, the same files', () => ctx.refreshHead({ text: 'Update workflows\n' }), {}, 'owner', /message is not exactly the refresh's/],
    ['18', 'another actor\'s commit with the refresh message and the exact render', () => ctx.refreshHead({ text: message(ctx.toolkit.main) }), {}, 'land', /is proved/],
  ];
  for (const [row, what, make, options, route, line] of rows) {
    const at = make();
    const result = land(ctx, at, options);
    assert.equal(result.route, route, `row ${row} (${what}): ${result.line}`);
    assert.match(result.line, line, `row ${row} (${what})`);
    if (route !== 'land') assert.match(result.owner_line, ownerLine(route), `row ${row} (${what}): ${result.owner_line}`);
    if (route === 'land') {
      // Pinned to the proved head, with the controller's own checks named, and one notice with its undo.
      assert.equal(result.merge, `gh pr merge 7 --merge --match-head-commit ${at}`);
      assert.match(result.line, /Unless the owner said hold 7 or another merge is running here/, `rows 12 and 13 stay the controller's: ${result.line}`);
      assert.match(result.owner_line, new RegExp(`^\\*\\*Landed ${SLUG}#7: its Toolkit copies \\(.*\\) now match Toolkit main at [0-9a-f]{7}, under this repository's task auto-merge\\. To undo it, revert that merge in a pull request; to hold this repository on one Toolkit commit, set its TOOLKIT_REF variable; to stop automatic landings, merge an Off switch \\(refresh governance\\)\\.\\*\\*$`));
    } else assert.equal(result.merge, undefined, `row ${row}: no merge command`);
  }
  // Row 11: the head moved after the proof. The merge named the proved head, so GitHub refuses it; the
  // new head is judged again and here fails.
  const proved = land(ctx, head);
  const moved = ctx.refreshHead({ from: head, change: repo => fs.writeFileSync(path.join(repo, 'notes.md'), 'x\n') });
  assert.match(proved.merge, new RegExp(`--match-head-commit ${head}$`));
  assert.equal(land(ctx, moved).route, 'owner');
  // Row 14: the owner's guard settings file already existed and the pull request changes it.
  git(ctx.repo, ['checkout', '-q', '-B', 'settings', ctx.main]);
  fs.mkdirSync(path.join(ctx.repo, '.github'), { recursive: true });
  fs.writeFileSync(path.join(ctx.repo, '.github', 'personal-data-guard.json'), '{"owner": true}\n');
  git(ctx.repo, ['add', '-A']);
  git(ctx.repo, ['commit', '-q', '-m', 'owner settings']);
  const owned = git(ctx.repo, ['rev-parse', 'HEAD']);
  git(ctx.repo, ['checkout', '-q', 'feature']);
  git(ctx.repo, ['update-ref', 'refs/remotes/origin/main', owned]);
  const settings = ctx.refreshHead({ from: owned, change: repo => fs.writeFileSync(path.join(repo, '.github', 'personal-data-guard.json'), '{"changed": true}\n') });
  const row14 = land(ctx, settings);
  assert.equal(row14.route, 'owner', row14.line);
  assert.match(row14.line, /personal-data-guard\.json already existed, so it is the owner's settings file/);
  git(ctx.repo, ['update-ref', 'refs/remotes/origin/main', ctx.main]);
  // Row 21: a refresh that removes a retired Toolkit file (an older Toolkit's Shard Timings copy) does
  // exactly what the refresh writes, but a removal never passes the proof: it waits for the owner.
  const timings = '.github/workflows/toolkit-shard-timings.yml';
  git(ctx.repo, ['checkout', '-q', '-B', 'retired', ctx.main]);
  fs.mkdirSync(path.join(ctx.repo, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(ctx.repo, ...timings.split('/')), `# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED shard-timings toolkit=${'f'.repeat(40)} sha256=${'0'.repeat(12)} layout=1\nname: x\n`);
  git(ctx.repo, ['add', '-A']);
  git(ctx.repo, ['commit', '-q', '-m', 'an older Toolkit left it']);
  const withRetired = git(ctx.repo, ['rev-parse', 'HEAD']);
  git(ctx.repo, ['checkout', '-q', 'feature']);
  git(ctx.repo, ['update-ref', 'refs/remotes/origin/main', withRetired]);
  const removing = ctx.refreshHead({ from: withRetired, change: repo => fs.rmSync(path.join(repo, ...timings.split('/'))) });
  const row21 = land(ctx, removing);
  assert.equal(row21.route, 'owner', row21.line);
  assert.match(row21.line, /toolkit-shard-timings\.yml is deleted/);
  git(ctx.repo, ['update-ref', 'refs/remotes/origin/main', ctx.main]);
  // Row 8: the switch off, and a binding with no switch.
  for (const value of [bindingFor({ task_prs: { auto_merge: 'off' } }), bindingFor({ task_prs: undefined })]) {
    ctx.merged(value);
    const off = land(ctx, head);
    assert.equal(off.route, 'owner', off.line);
    assert.match(off.line, /Task auto-merge is off for owner\/a/);
    assert.match(off.owner_line, ownerLine('owner'));
    assert.match(off.owner_line, /since task auto-merge is off here\.\*\*$/);
  }
  // G2 round 1, L2: a binding that lists no required check never lands on its own.
  ctx.merged(bindingFor({ required_checks: [] }));
  const unchecked = land(ctx, head);
  assert.equal(unchecked.route, 'attention', unchecked.line);
  assert.match(unchecked.line, /lists no required check, so nothing shows the copies pass this repository's CI/);
  ctx.merged();
  // Row 9: the binding read over 24 hours ago.
  ctx.merged(bindingFor(), { ageMs: 25 * 60 * 60 * 1000 });
  assert.equal(land(ctx, head).route, 'hold');
  ctx.merged();
  // No open refresh pull request; and the land check only ever reads GitHub.
  const none = land(ctx, head, { open: false });
  assert.equal(none.route, 'none');
  assert.equal(none.owner_line, undefined, 'no pull request, no owner line');
  const reads = github(ctx, head);
  land(ctx, head, { github: reads });
  assert.ok(reads.calls.length > 0 && reads.calls.every(call => call.method === 'GET'), 'reads only');
  // The command line: --land-refresh prints the route's line and the owner's bold line (after the merge
  // for land), exit 0 only for land.
  const printed = [];
  const out = { write: text => printed.push(text) };
  const landing = { registryOptions: ctx.registryOptions, github: github(ctx, head), proof: () => ctx.proof(), fetch: () => true };
  assert.equal(workflows.main(['--repo', ctx.repo, '--land-refresh'], { out, err: out, refresh: () => {}, landing }), 0, printed.join(''));
  // #827 (owner option A): the land line ends with the one fallback, Toolkit's exact merge card for
  // that pull request and head, which the merge hold counts. Red before: no card, so an app that
  // refused the merge left the owner typing.
  const text = printed.join('');
  const fallback = new RegExp(`gh pr merge 7 --merge --match-head-commit ${head}\\nIn Claude Code, if the app refuses that merge before Toolkit's merge hold answers, call AskUserQuestion once with exactly this input \\(Toolkit's merge card\\), then run the same merge after Toolkit says the tap was recorded; ask nothing else: (\\{.*\\})\\nIf GitHub itself refuses the merge, [^\\n]*toolkit-merge-retry\\.cjs" --pr 7 --head ${head} --refusal <file> [^\\n]*\\nAfter the merge, end your message to the owner with this line, on its own: \\*\\*Landed ${SLUG}#7: `).exec(text);
  assert.ok(fallback, text);
  const card = JSON.parse(fallback[1]);
  assert.deepEqual(card, hold.mergeCard(SLUG, 7, head));
  assert.deepEqual(hold.cardOf(card), { repository: SLUG, pr: 7, sha: head, question: `Merge ${SLUG}#7 at ${head.slice(0, 7)}?` }, 'the exact card the hold counts');
  printed.length = 0;
  assert.equal(workflows.main(['--repo', ctx.repo, '--land-refresh'], { out, err: out, refresh: () => {}, landing: { ...landing, github: github(ctx, head, { checks: [['validate', 'queued', null]] }) } }), 1);
  const waiting = printed.join('').trim().split('\n');
  assert.match(waiting.at(-1), new RegExp(`^End your message to the owner with this line, on its own: ${ownerLine('wait').source.slice(1)}`), waiting.join('\n'));
  // Row 20: the Toolkit's own repository is judged like any other, so with no governance record on
  // this computer it holds. Red before: it was skipped with route none.
  assert.equal(new RefreshLanding({ root: ROOT, registryOptions: ctx.registryOptions, github: () => assert.fail('no read'), fetch: () => true }).decide().route, 'hold');
});

test('the merge scope the hold reads: a proved refresh is in scope; an unproved one, or anything beside it, waits for the typed merge', t => {
  const ctx = context(t);
  const head = ctx.refreshHead();
  const prove = (base, at) => ctx.proof().prove(base, at);
  // Base: CI workflows are on the merge-authority list.
  const plain = eligible.eligibilityOf(ctx.repo, ctx.main, head);
  assert.equal(plain.eligible, false);
  assert.ok(plain.reasons.every(entry => entry.why === 'a CI workflow'));
  const scope = scopeWithProof(ctx.repo, ctx.main, head, { prove });
  assert.equal(scope.eligible, true);
  assert.equal(scope.proved_refresh.toolkit_commit, ctx.toolkit.main);
  // The auto-merge check itself stays as it was (Node's own modules only): it still names the workflows,
  // and --land-refresh is the controller's route for a refresh.
  const out = { text: '', write(chunk) { this.text += chunk; } };
  assert.equal(eligible.main(['--base', ctx.main, '--head', head, '--scope-only'], { cwd: ctx.repo, stdout: out, stderr: out }), 1, out.text);
  // The gate rules say the same where they list what that exit 1 sends to the typed merge, so a
  // controller reading them lands a proved refresh by --land-refresh instead of waiting.
  const rules = fs.readFileSync(path.join(ROOT, 'repo', 'contracts', 'agent-rules', 'gate-rules.md'), 'utf8');
  assert.match(rules, /Those wait for the owner's merge OK \(a proved refresh lands by `--land-refresh`\)/);
  // One differing byte: the CI workflow reasons stay, with why the proof failed.
  const edited = ctx.refreshHead({ change: repo => fs.appendFileSync(path.join(repo, '.github', 'workflows', 'personal-data-guard.yml'), '#\n') });
  const failed = scopeWithProof(ctx.repo, ctx.main, edited, { prove });
  assert.equal(failed.eligible, false);
  assert.match(failed.proof, /personal-data-guard\.yml differs/);
  // A workflow change that is no refresh at all reads exactly as before, with no proof tried.
  git(ctx.repo, ['checkout', '-q', '-B', 'ci', ctx.main]);
  fs.mkdirSync(path.join(ctx.repo, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(ctx.repo, '.github', 'workflows', 'ci.yml'), 'name: ci\n');
  git(ctx.repo, ['add', '-A']);
  git(ctx.repo, ['commit', '-q', '-m', 'ci']);
  const ci = git(ctx.repo, ['rev-parse', 'HEAD']);
  git(ctx.repo, ['checkout', '-q', 'feature']);
  assert.deepEqual(scopeWithProof(ctx.repo, ctx.main, ci, { prove: () => assert.fail('no proof for a commit with no Toolkit commit line') }), eligible.eligibilityOf(ctx.repo, ctx.main, ci));
  // A reason other than a CI workflow is never lifted, even beside proved copies.
  const binding = ctx.refreshHead({ change: repo => fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), '{}\n') });
  const kept = scopeWithProof(ctx.repo, ctx.main, binding, { prove: () => ({ proved: true, commit: ctx.toolkit.main, files: [] }) });
  assert.equal(kept.eligible, false);
  assert.ok(kept.reasons.some(entry => entry.why === 'the programme binding'));
});

test('the merge hold lets an owner-started session merge a proved refresh pinned to its head, and nothing looser', t => {
  // The hold's own proof reads this checkout as the Toolkit and names the commit it shares with its
  // origin/main, as a controller's managed checkout would.
  const ctx = context(t);
  const named = git(ROOT, ['merge-base', 'HEAD', 'refs/remotes/origin/main']);
  ctx.toolkit = { dir: ROOT, main: named };
  const head = ctx.refreshHead({ commit: named });
  const session = 'owner-session';
  gate.startSession({ session_id: session, source: 'startup', cwd: ctx.repo }, { registryOptions: ctx.registryOptions, environment: {}, host: 'claude' });
  const transport = signedIn(null, (method, endpoint) => {
    const pr = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(endpoint);
    if (pr) return { status: 200, json: { number: Number(pr[1]), title: refresh.TITLE, body: 'Refresh', commits: 0, head: { sha: head } } };
    if (/\/pulls\/\d+\/commits\?/.test(endpoint)) return { status: 200, json: [] };
    return { status: 404 };
  }, ctx.repo);
  const decide = (command, id = session) => hold.decide({ cwd: ctx.repo, session_id: id, tool_name: 'Bash', tool_input: { command } }, { registryOptions: ctx.registryOptions, environment: {}, host: 'claude', transport });
  // Row 1: the exact pinned merge passes with no typed approval.
  assert.equal(decide(`gh pr merge 7 --merge --match-head-commit ${head}`), null);
  // Row 17: unpinned, short, --auto, squash: each still needs the typed approval.
  for (const command of [`gh pr merge 7 --merge`, `gh pr merge 7 --merge --match-head-commit ${head.slice(0, 12)}`, `gh pr merge 7 --merge --auto --match-head-commit ${head}`, `gh pr merge 7 --squash --match-head-commit ${head}`]) {
    assert.match(decide(command)?.deny || '', /typed|approval/i, command);
  }
  // Row 15: a session with no owner-started record (a launched executor) has no standing.
  assert.match(decide(`gh pr merge 7 --merge --match-head-commit ${head}`, 'executor-session')?.deny || '', /no unused approval|Standing task auto-merge is unavailable/);
  // Row 4 through the hold: one byte off and the refusal names the proof.
  const edited = ctx.refreshHead({ commit: named, change: repo => fs.appendFileSync(path.join(repo, '.github', 'workflows', 'toolkit-programme-sweep-gate.yml'), ' ') });
  assert.match(decide(`gh pr merge 7 --merge --match-head-commit ${edited}`)?.deny || '', /changes the merge rules .* and is not a proved Toolkit refresh \(.*toolkit-programme-sweep-gate\.yml differs/);
  // Switch off: no standing at all.
  ctx.merged(bindingFor({ task_prs: { auto_merge: 'off' } }));
  assert.match(decide(`gh pr merge 7 --merge --match-head-commit ${head}`)?.deny || '', /Standing task auto-merge is unavailable/);
});

// What the Claude Code hook tells the host for the exact merge of a proved refresh, pull request 7 at
// `head` in owner/a: allow, with the route it checked.
const refreshAllow = head => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow',
  permissionDecisionReason: `Toolkit's merge hold checked this exact merge of ${SLUG}#7 at ${head.slice(0, 7)}: task auto-merge is on for this repository and every changed file is proved to be Toolkit main's own render, and the pull request's closing references were read. Claude Code's own deny and ask rules still apply.` } });

// Red on the first round (G2 H1): the hook ran the merge hold twice per call, each pass with its own
// full copy proof, inside one 7.5-second deadline the proof never looked at, so on a repository with a
// shard list and 600 test files the pinned merge `--land-refresh` names was refused for lack of time.
// Now the proof runs once per hook call, stops short of the deadline, and never lists test files.
test('the hook lets a proved refresh merge through within its own deadline on a large repository, proving it once', t => {
  const ctx = context(t);
  const named = git(ROOT, ['merge-base', 'HEAD', 'refs/remotes/origin/main']);
  ctx.toolkit = { dir: ROOT, main: named };
  // The reviewer's large fixture: 600 test files on the default branch.
  git(ctx.repo, ['checkout', '-q', '-B', 'large', ctx.main]);
  for (let i = 0; i < 600; i += 1) {
    const folder = path.join(ctx.repo, 'tests', `d${i % 50}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `t${i}.test.js`), `// ${i}\n`);
  }
  git(ctx.repo, ['add', '-A']);
  git(ctx.repo, ['commit', '-q', '-m', 'tests']);
  ctx.main = git(ctx.repo, ['rev-parse', 'HEAD']);
  git(ctx.repo, ['checkout', '-q', 'feature']);
  git(ctx.repo, ['update-ref', 'refs/remotes/origin/main', ctx.main]);
  ctx.merged();
  const head = ctx.refreshHead({ commit: named });
  const session = 'owner-session';
  gate.startSession({ session_id: session, source: 'startup', cwd: ctx.repo }, { registryOptions: ctx.registryOptions, environment: {}, host: 'claude' });
  const transport = signedIn(null, (method, endpoint) => {
    const pr = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(endpoint);
    if (pr) return { status: 200, json: { number: Number(pr[1]), title: refresh.TITLE, body: 'Refresh', commits: 0, head: { sha: head } } };
    if (/\/pulls\/\d+\/commits\?/.test(endpoint)) return { status: 200, json: [] };
    return { status: 404 };
  }, ctx.repo);
  const hook = require('../scripts/toolkit-governance-hook.cjs');
  const scopeProofs = new Map();
  stoppedClock(t);
  const out = hook.respond('PreToolUse', { cwd: ctx.repo, session_id: session, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `gh pr merge 7 --merge --match-head-commit ${head}` } },
    { registryOptions: ctx.registryOptions, environment: {}, transport, scopeProofs });
  assert.deepEqual(out, refreshAllow(head), `allowed through both passes: ${JSON.stringify(out)}`);
  assert.equal(scopeProofs.size, 2, 'one read of the default branch and one scope for both passes');
  assert.deepEqual([...scopeProofs.values()].flatMap(kept => kept.proved_refresh?.toolkit_commit || []), [named]);
  // A proof with no time left and no stored proof stops at once, holds and names the step with no
  // time limit, which stores its proof (red before: "run the same merge again", which raced again).
  const late = scopeWithProof(ctx.repo, ctx.main, head, { registryOptions: ctx.registryOptions, deadline: globalThis.performance.now() - 1, receipts: null });
  assert.equal(late.eligible, false);
  assert.equal(late.proof_hold, true);
  assert.match(late.proof, /the copy proof did not finish within this call's time; run node "[^"]*toolkit-cloud-workflows\.cjs" --repo ".+" --land-refresh \(it has no time limit and stores its proof on this computer\), then run the same merge again/);
  // The hook's own proof stored its receipt, so the same head with no time left is proved from it.
  const stored = scopeWithProof(ctx.repo, ctx.main, head, { registryOptions: ctx.registryOptions, deadline: globalThis.performance.now() - 1 });
  assert.equal(stored.eligible, true, stored.proof);
  assert.equal(stored.proved_refresh.toolkit_commit, named);
});

// The governed fixture with a refresh pull request at a head that names the Toolkit commit this
// checkout shares with its origin/main, and an owner-started session, as the hold sees a controller's.
function holdContext(t) {
  const ctx = context(t);
  const named = git(ROOT, ['merge-base', 'HEAD', 'refs/remotes/origin/main']);
  ctx.toolkit = { dir: ROOT, main: named };
  ctx.head = ctx.refreshHead({ commit: named });
  ctx.session = 'owner-session';
  gate.startSession({ session_id: ctx.session, source: 'startup', cwd: ctx.repo }, { registryOptions: ctx.registryOptions, environment: {}, host: 'claude' });
  ctx.input = command => ({ cwd: ctx.repo, session_id: ctx.session, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
  return ctx;
}

// What the land check reads with its own default proof (this checkout as the Toolkit, a receipt
// stored on this computer's user-state folder).
const landStored = (ctx, head) => new RefreshLanding({ root: ctx.repo, registryOptions: ctx.registryOptions, github: github(ctx, head), fetch: () => true }).decide();

// #827 (SQAG, 2 Dec 2026): `--land-refresh` said a refresh was proved and named its merge, and the
// merge hold, proving it again inside the hook's few seconds, refused the same head as "not a proved
// Toolkit refresh (... did not finish ...)". Red before: nothing was stored between the two readers.
test('a refresh --land-refresh proved passes the hold from its stored proof, though no time is left to render it', t => {
  const ctx = holdContext(t);
  const landed = landStored(ctx, ctx.head);
  assert.equal(landed.route, 'land', landed.line);
  const allow = { checkPullRequest: () => ({ status: 'allowed' }) };
  stoppedClock(t);
  // Too little of the call is left for any render: the proof's own share of it is already over.
  const decide = (command, deadline) => hold.decide(ctx.input(command), { registryOptions: ctx.registryOptions, environment: {}, host: 'claude', closureGuard: allow, transport: signedIn(null, undefined, ctx.repo), deadline });
  assert.equal(decide(landed.merge, globalThis.performance.now() + 2000), null, 'the land line\'s merge passes from the receipt');
  // A head the receipt does not name is proved again under the same short deadline, runs out and
  // names the step that finishes it first; it is never let through.
  const moved = ctx.refreshHead({ commit: ctx.toolkit.main, change: repo => fs.writeFileSync(path.join(repo, '.github', 'workflows', 'toolkit-extra-note.yml'), 'name: x\n') });
  const refused = decide(`gh pr merge 7 --merge --match-head-commit ${moved}`, globalThis.performance.now() + 2000)?.deny || '';
  assert.match(refused, /is a Toolkit refresh, but its copy proof is not done here: the copy proof did not finish within this call's time; run node "[^"]*toolkit-cloud-workflows\.cjs" --repo ".+" --land-refresh/);
});

// G2 M1 on the first round, the reviewer's probe kept: on a machine too slow to prove a refresh inside
// the hook's call, a refresh that will never prove (here an edited copy) must still reach the user. The
// held proof names --land-refresh first; that proof, with no time limit, fails and stores nothing, so
// the next merge runs out again. Red on that round: the hold dropped the card and the typed line for a
// held proof, so this looped with no card, where main offered the card at the first refusal.
test('a held copy proof names --land-refresh first and keeps the merge card and typed line as the fallback', t => {
  const ctx = holdContext(t);
  const edited = ctx.refreshHead({ commit: ctx.toolkit.main, change: repo => fs.appendFileSync(path.join(repo, '.github', 'workflows', 'toolkit-programme-sweep.yml'), ' ') });
  const allow = { checkPullRequest: () => ({ status: 'allowed' }) };
  stoppedClock(t);
  // 2 s left of the call: the proof's share (deadline - 2500 ms) is already over.
  const decide = () => hold.decide(ctx.input(`gh pr merge 7 --merge --match-head-commit ${edited}`), { registryOptions: ctx.registryOptions, environment: {}, host: 'claude', closureGuard: allow, transport: signedIn(null, undefined, ctx.repo), deadline: globalThis.performance.now() + 2000 })?.deny || '';
  const check = refused => {
    const step = refused.indexOf('--land-refresh');
    const card = refused.indexOf('Toolkit\'s merge card is how the user approves this merge');
    assert.ok(step > 0 && card > step, `the step comes first, then the card: ${refused}`);
    assert.match(refused, /Only if that step says the refresh is not proved, or this merge is refused again: Toolkit's merge card is how the user approves this merge/);
    assert.match(refused, new RegExp(`call AskUserQuestion once with exactly this input, adding no answers field, and retry this merge only after Toolkit says the tap was recorded: ${JSON.stringify(hold.mergeCard(SLUG, 7, edited)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.match(refused, /If the user would rather type: Ask the user to type/);
  };
  check(decide());
  // The step with no time limit fails this head and stores nothing, so the retry is held the same way
  // and still offers the card.
  const landed = landStored(ctx, edited);
  assert.equal(landed.route, 'owner', landed.line);
  check(decide());
  // Codex shows no card, but its refusal still ends with the typed line after the step.
  const codex = hold.decide(ctx.input(`gh pr merge 7 --merge --match-head-commit ${edited}`), { registryOptions: ctx.registryOptions, environment: {}, host: 'codex', closureGuard: allow, transport: signedIn(null, undefined, ctx.repo), deadline: globalThis.performance.now() + 2000 })?.deny || '';
  assert.match(codex, /--land-refresh.*the user's approval lands it\. Ask the user to type/s, codex);
});

// #827: the hold's GitHub reads, at about 0.9 s each as the SQAG controller measured them, after a
// stored proof, finish inside the hook's own call. What could spend that call is checked by itself, so a
// slow computer cannot fail this: the copy proof never runs in full again, and the reads are these and no
// more. Named failure: the old limit, 7.5 seconds for all of it, failed on a busy computer (7.5 to 8.2 s)
// with the merge let through.
test('with a stored proof the hook lets a proved refresh through within its call while each GitHub read takes 0.9 s', t => {
  const ctx = holdContext(t);
  assert.equal(landStored(ctx, ctx.head).route, 'land');
  const reads = [];
  const transport = { request(method, endpoint, body, { timeoutMs } = {}) {
    reads.push({ endpoint, timeoutMs });
    // The first also counts ten seconds the busy computer itself took before it.
    clock.pass(Math.min(900, timeoutMs) + (reads.length === 1 ? 10000 : 0));
    if (timeoutMs < 900) throw Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' });
    if (NEWEST.test(endpoint)) return signedIn(null, undefined, ctx.repo).request(method, endpoint, body);
    const pr = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(endpoint);
    if (pr) return { status: 200, json: { number: Number(pr[1]), title: refresh.TITLE, body: 'Refresh', commits: 0, head: { sha: ctx.head } } };
    if (/\/pulls\/\d+\/commits\?/.test(endpoint)) return { status: 200, json: [] };
    return { status: 404 };
  } };
  const hook = require('../scripts/toolkit-governance-hook.cjs');
  // A copy proof that runs in full and holds always stores its receipt.
  const proofs = t.mock.method(require('../scripts/toolkit-copies-receipt.cjs').ProofReceipts.prototype, 'save');
  const clock = stoppedClock(t);
  const out = hook.respond('PreToolUse', ctx.input(`gh pr merge 7 --merge --match-head-commit ${ctx.head}`), { registryOptions: ctx.registryOptions, environment: {}, transport });
  assert.deepEqual(out, refreshAllow(ctx.head), `allowed (${clock.passed()} ms, ${reads.length} reads): ${JSON.stringify(out)}`);
  assert.equal(proofs.mock.callCount(), 0, 'the stored proof stands in for a second one');
  const pull = `repos/${SLUG}/pulls/7`;
  assert.deepEqual(reads.map(read => read.endpoint.replace(/\?.*$/, '')), [`repos/${SLUG}/commits`, pull, `${pull}/commits`, pull], 'where the default branch is, the pull request, its commits and the pull request again were read, and nothing else');
  assert.equal(clock.passed(), 13600, 'ten seconds of its own and four reads, inside the call');
});

test('the refresh body carries the UAT line the auto-merge check accepts and says who lands it', () => {
  const body = fs.readFileSync(path.join(ROOT, 'repo', 'scripts', 'toolkit-cloud-workflows-refresh.cjs'), 'utf8');
  const line = /const UAT_LINE = '([^']+)';/.exec(body)[1];
  const verdict = eligible.uatVerdict(`Refresh\n\n${line}\n`);
  assert.equal(verdict.state, 'NOT_REQUIRED');
  assert.equal(verdict.ready, true);
});
