'use strict';

// A merge GitHub refused with no reason is tried once more at the same head before the owner is asked. The
// failure (17 Dec 2026): GitHub refused a merge although every check had passed, the owner was sent to
// look, and their own click worked about 15 minutes later. No test merges anything: the command only names
// the merge, and the merge hold judges it as it judges any other.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const checkFacts = require('./support/check-facts.cjs');
const { allowedFor } = require('./support/own-account-github.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'toolkit-merge-retry.cjs');
const retry = require(SCRIPT);
const hold = require('../scripts/toolkit-merge-hold.cjs');
const { LandingCommands } = require('../scripts/toolkit-landing-commands.cjs');

const HEAD = 'a1'.repeat(20);
const NEXT = 'b2'.repeat(20);
const SLUG = 'example/repo';
const MERGE = LandingCommands.merge(12, HEAD);
const READY = { state: 'OPEN', isDraft: false, headRefOid: HEAD, baseRefName: 'main', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '' };

// What `gh` prints when GitHub says no and names nothing.
const UNEXPLAINED = {
  'the base branch policy': `X Pull request ${SLUG}#12 is not mergeable: the base branch policy prohibits the merge.\nTo have the pull request merged after all the requirements have been met, add the \`--auto\` flag.\nTo use administrator privileges to immediately merge the pull request, add the \`--admin\` flag.`,
  'not mergeable': 'GraphQL: Pull Request is not mergeable (mergePullRequest)',
  'the base moved': 'failed to merge: GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)',
  'an error on GitHub\'s side': 'HTTP 502: 502 Bad Gateway (https://api.github.com/graphql)',
  'a rate limit': 'HTTP 403: You have exceeded a secondary rate limit. (https://api.github.com/graphql)',
  'a repository named like a reason': 'X Pull request example/draft-conflict#12 is not mergeable: the base branch policy prohibits the merge.',
};
const NAMED = {
  'a check': 'GraphQL: Repository rule violations found\n\nRequired status check "validate" is expected.\n (mergePullRequest)',
  'a conflict': `X Pull request ${SLUG}#12 is not mergeable: the merge commit cannot be cleanly created.`,
  'a moved head': 'GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)',
  'a missing approval': 'GraphQL: At least 1 approving review is required by reviewers with write access. (mergePullRequest)',
  'a branch behind its base': `X Pull request ${SLUG}#12 is not mergeable: the head branch is not up to date with the base branch.`,
  'a draft': 'GraphQL: Pull Request is still a draft (mergePullRequest)',
  'an unresolved conversation': 'GraphQL: A conversation must be resolved before this pull request can be merged. (mergePullRequest)',
  'the sign-in\'s rights': 'HTTP 403: Resource not accessible by personal access token (https://api.github.com/graphql)',
};
// Refusals GitHub never saw, some quoting the command or GitHub's own forms.
const NOT_GITHUB = {
  'the merge hold': `PreToolUse:Bash hook error: Toolkit: no unused approval is recorded for ${SLUG}#12 from the last day, so this merge is refused.`,
  'the merge hold, quoting GitHub': 'Toolkit: Why the merge was refused: GraphQL: Pull Request is not mergeable (mergePullRequest)',
  'another hook': 'Bash hook blocked the call: HTTP 403: policy (https://api.github.com/graphql)',
  'the app\'s auto mode': `Permission for this action was denied by the Claude Code auto mode classifier. Pull request ${SLUG}#12 is not mergeable`,
  'the person': `The user doesn't want to proceed with this tool use: ${MERGE}`,
  'a command that never reached GitHub': 'error connecting to api.github.com\ncheck your internet connection',
  'other words': 'the merge did not work',
};

// One computer: the fixture's clone, a words file, and a reader that answers each read from a list (the last
// answer stays). `waits` are the sleeps asked for; no test waits. Cases that keep nothing share one clone (`f`).
function computer(t, { pulls = [READY], runs = [{ id: 1 }], f = fixture(t) } = {}) {
  const file = path.join(f.root, 'refusal.txt');
  const waits = [];
  let reads = 0;
  const reader = {
    pull() { const next = pulls[Math.min(reads, pulls.length - 1)]; reads += 1; if (next instanceof Error) throw next; return next; },
    checks() { if (runs instanceof Error) throw runs; const now = typeof runs === 'function' ? runs(reads) : runs; return require('../scripts/toolkit-merge-train-finder.cjs').liveChecks(checkFacts.live(HEAD, now), HEAD); },
  };
  const run = (words, { head = HEAD } = {}) => {
    fs.writeFileSync(file, words);
    return retry.run(['--pr', '12', '--head', head, '--refusal', file], f.repo, { registryOptions: f.opts.registryOptions, reader, clock: { sleep: async ms => { waits.push(ms); } } });
  };
  return { f, file, waits, run, reads: () => reads };
}

test('a refusal that names no reason is read again, waited on, read once more, and tried once at the same head', async t => {
  for (const [name, words] of Object.entries(UNEXPLAINED)) {
    await t.test(name, async t => {
      const pc = computer(t);
      const first = await pc.run(words);
      assert.deepEqual([first.state, first.exit], ['retry', 0], first.summary);
      assert.ok(first.summary.includes(`Run exactly this once more, alone, in this repository's folder: ${MERGE}.`), first.summary);
      assert.deepEqual(pc.waits, [5 * 60 * 1000]);
      assert.equal(pc.reads(), 2, 'read before the wait and after it');
      // GitHub refuses the retry too: the owner hears it now, in GitHub's own words, and nothing is tried again.
      const second = await pc.run(words);
      assert.deepEqual([second.state, second.exit], ['owner', 1], second.summary);
      assert.ok(second.summary.includes(`Tell the owner now, with GitHub's own words: "${words.replace(/\s+/g, ' ').slice(0, 500)}"`), second.summary);
      assert.doesNotMatch(second.summary, /gh pr merge \d/);
      assert.equal(pc.waits.length, 1, 'no second wait');
    });
  }
});

test('a refusal whose words name the reason is never tried again, and nothing is read or waited for', async t => {
  const f = fixture(t);
  for (const [reason, words] of Object.entries(NAMED)) {
    await t.test(reason, async t => {
      const pc = computer(t, { f });
      const result = await pc.run(words);
      assert.deepEqual([result.state, result.exit], ['named', 1], result.summary);
      assert.ok(result.summary.includes(`GitHub named the reason for refusing #12, ${reason},`), result.summary);
      assert.deepEqual([pc.reads(), pc.waits.length], [0, 0]);
    });
  }
});

test('a refusal by the merge hold, a hook, the app or the person is never tried again', async t => {
  const f = fixture(t);
  for (const [who, words] of Object.entries(NOT_GITHUB)) {
    await t.test(who, async t => {
      const pc = computer(t, { f });
      const result = await pc.run(words);
      assert.deepEqual([result.state, result.exit], ['not-github', 1], result.summary);
      assert.match(result.summary, /not tried again/);
      assert.deepEqual([pc.reads(), pc.waits.length], [0, 0]);
    });
  }
});

// What the pull request itself shows, before the wait and after it.
const FOUND = [
  ['it merged after all', { state: 'MERGED' }, 'merged', /has merged after all/],
  ['it was closed', { state: 'CLOSED' }, 'closed', /is closed/],
  ['its head moved', { headRefOid: NEXT }, 'moved', /is at b2b2b2b2b2b2 now, not a1a1a1a1a1a1.*the new head needs its own review/],
  ['a draft', { isDraft: true }, 'named', /is a draft/],
  ['a conflict', { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }, 'named', /conflicts with main/],
  ['behind main', { mergeStateStatus: 'BEHIND' }, 'named', /is behind main/],
  ['a missing approval', { mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }, 'named', /waits for an approving review/],
  ['changes asked for', { mergeStateStatus: 'BLOCKED', reviewDecision: 'CHANGES_REQUESTED' }, 'named', /waits for a reviewer who asked for changes/],
];

test('a reason found on the pull request, before the wait or after it, stops the retry and names it', async t => {
  const f = fixture(t);
  for (const [name, change, state, text] of FOUND) {
    for (const when of ['before', 'after']) {
      await t.test(`${name}, ${when} the wait`, async t => {
        const found = { ...READY, ...change };
        const pc = computer(t, { f, pulls: when === 'before' ? [found] : [READY, found] });
        const result = await pc.run(UNEXPLAINED['not mergeable']);
        assert.deepEqual([result.state, result.exit], [state, 1], result.summary);
        assert.match(result.summary, text);
        assert.equal(pc.waits.length, when === 'before' ? 0 : 1);
        // The one try is still there for when the reason is gone.
        assert.equal(new hold.MergeApprovals({ registryOptions: pc.f.opts.registryOptions }).triedAgain(SLUG, 12, HEAD), false);
      });
    }
  }
  for (const [name, runs, text] of [
    ['a failed check', [{ id: 1, conclusion: 'failure' }], /has a failed check at a1a1a1a1a1a1 \(validate\)/],
    ['a running check', [{ id: 1, status: 'in_progress', conclusion: null }], /has a check still running at a1a1a1a1a1a1 \(validate\)/],
    ['a required check with no run', [{ name: 'other', id: 1 }], /has a required check with no run at a1a1a1a1a1a1 \(validate\)/],
  ]) {
    await t.test(name, async t => {
      const pc = computer(t, { f, runs });
      const result = await pc.run(UNEXPLAINED['not mergeable']);
      assert.deepEqual([result.state, result.exit], ['named', 1], result.summary);
      assert.match(result.summary, text);
    });
  }
});

test('a read that fails, runs out of time or gives no answer decides nothing and never reads as a pass', async t => {
  const late = new Error('the read ran out of time after 3 minutes');
  for (const [name, setup, text] of [
    ['the pull request, before the wait', { pulls: [late] }, /ran out of time after 3 minutes/],
    ['the pull request, after the wait', { pulls: [READY, late] }, /ran out of time after 3 minutes/],
    ['its checks', { runs: late }, /ran out of time after 3 minutes/],
    ['an answer with no head', { pulls: [{ state: 'OPEN' }] }, /names no state or head/],
    ['GitHub still working out a conflict after the wait', { pulls: [{ ...READY, mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }] }, /has not worked out yet whether it conflicts/],
  ]) {
    // Each on its own computer: an unanswered read is kept, so a second one in a row goes to the owner (below).
    await t.test(name, async t => {
      const pc = computer(t, setup);
      const result = await pc.run(UNEXPLAINED['not mergeable']);
      assert.deepEqual([result.state, result.exit], ['unread', 2], result.summary);
      assert.match(result.summary, text);
      assert.match(result.summary, /nothing was decided: run this command again before any merge \(a second read like this goes to the owner\)$/);
      assert.doesNotMatch(result.summary, /gh pr merge \d/);
      assert.equal(new hold.MergeApprovals({ registryOptions: pc.f.opts.registryOptions }).triedAgain(SLUG, 12, HEAD), false);
    });
  }
  // Once the retry is used, the owner is told whatever can be read.
  const pulls = [READY];
  const pc = computer(t, { pulls });
  assert.equal((await pc.run(UNEXPLAINED['not mergeable'])).state, 'retry');
  pulls.splice(0, 1, late);
  const told = await pc.run(UNEXPLAINED['not mergeable']);
  assert.equal(told.state, 'owner', told.summary);
  assert.match(told.summary, /could not be read just now, so its state is not known/);
});

// #1030 row 114 (PR 2182 G2 L1): reads that keep failing on a busy computer looped the retry with no limit and
// the owner never heard GitHub's refusal. Red before: the second run said to run it again, as the first did.
test('a second read in a row that gives no answer goes to the owner with GitHub\'s words; an answered read starts over', async t => {
  const late = new Error('the read ran out of time after 3 minutes');
  const words = UNEXPLAINED['not mergeable'];
  const pc = computer(t, { pulls: [late, late, late, { ...READY, isDraft: true }, late] });
  const first = await pc.run(words);
  assert.deepEqual([first.state, first.exit], ['unread', 2], first.summary);
  // Another head keeps its own count.
  const other = await pc.run(words, { head: NEXT });
  assert.deepEqual([other.state, other.exit], ['unread', 2], other.summary);
  const second = await pc.run(words);
  assert.deepEqual([second.state, second.exit], ['owner', 1], second.summary);
  assert.equal(second.summary, `#12 at ${HEAD.slice(0, 12)} could not be read twice in a row (the read ran out of time after 3 minutes), so the merge is not tried again from here. Tell the owner now, with GitHub's own words: "${words}". Say too that the pull request could not be read just now, so its state is not known. The owner decides what happens next`);
  assert.deepEqual(pc.waits, [], 'no wait for a read that never answered');
  // A read that answers (here a draft, a named reason) clears the count, so the next failed read decides nothing again.
  assert.equal((await pc.run(words)).state, 'named');
  const again = await pc.run(words);
  assert.deepEqual([again.state, again.exit], ['unread', 2], again.summary);
  assert.equal(new hold.MergeApprovals({ registryOptions: pc.f.opts.registryOptions }).triedAgain(SLUG, 12, HEAD), false, 'the one retry is still unused');
});

// Task 1030 row 120 (PR 2201 G2 L4). Red before: the retry was noted in one write and the count of failed reads
// cleared in a second, so when that one failed the run named no merge, and the next told the owner GitHub had
// refused again after the one retry, which never ran.
test('the one retry and the cleared count are saved in one write, so a write that fails never uses the retry up', async t => {
  const late = new Error('the read ran out of time after 3 minutes');
  const words = UNEXPLAINED['not mergeable'];
  // The approvals store's writes: `fail` is the one that fails, as on a computer at full load.
  const store = { writes: 0, fail: 0 };
  const rename = fs.renameSync;
  t.after(() => { fs.renameSync = rename; });
  fs.renameSync = (from, to) => {
    if (path.basename(String(to)).startsWith('merge-approvals') && (store.writes += 1) === store.fail) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    return rename(from, to);
  };
  const started = async () => {
    const pc = computer(t, { pulls: [late, READY] });
    assert.equal((await pc.run(words)).state, 'unread');
    store.writes = 0;
    return pc;
  };
  store.fail = 0;
  const whole = await started();
  assert.equal((await whole.run(words)).state, 'retry');
  assert.equal(store.writes, 1, 'one write for both');
  for (const fail of [1, 2]) {
    const pc = await started();
    store.fail = fail;
    const first = await pc.run(words).catch(error => error);
    store.fail = 0;
    if (fail === 1) {
      assert.match(first.message, /EPERM/);
      assert.equal((await pc.run(words)).state, 'retry', 'nothing was saved, so the next run names the retry');
    } else assert.equal(first.state, 'retry');
    // Only now has the retry been named, so only a refusal after it goes to the owner.
    assert.match((await pc.run(words)).summary, /again after the one retry/);
  }
});

test('a gh that never answers is stopped and said to have run out of time', () => {
  const seen = [];
  const reader = new retry.GitHubReader(SLUG, { spawn: (program, args) => { seen.push([program, ...args].join(' ')); return { status: 0, stdout: JSON.stringify(READY), stderr: '' }; } });
  assert.deepEqual(reader.pull(12), READY);
  assert.deepEqual(seen, [`gh pr view 12 --repo ${SLUG} --json state,isDraft,headRefOid,baseRefName,mergeable,mergeStateStatus,reviewDecision`]);
  const failing = new retry.GitHubReader(SLUG, { spawn: () => ({ status: 1, stdout: '', stderr: 'HTTP 502' }) });
  assert.throws(() => failing.pull(12), /HTTP 502/);
  assert.throws(() => retry.boundedSpawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { limitMs: 200 }), /the read ran out of time/);
});

// Through the real merge hold: the owner's approval is used by the refused merge, so the retry needs it back,
// once, for that head only. Red before: the hold refused the second run and asked the owner again.
test('the owner\'s approval counts for the one retry at its head, never for another head, a third try or after Not now', async t => {
  const start = t => {
    const pc = computer(t);
    const options = { registryOptions: pc.f.opts.registryOptions, closureGuard: allowedFor(), environment: {} };
    const approvals = () => new hold.MergeApprovals({ registryOptions: options.registryOptions });
    const merge = (head = HEAD) => hold.decide({ cwd: pc.f.repo, session_id: 's', tool_name: 'Bash', tool_input: { command: LandingCommands.merge(12, head) } }, options);
    // Typed without a head, as "merge 12" is: the merge itself names the head.
    approvals().add([{ repository: 'Example/Repo', pr: 12, sha: null, session: 's' }]);
    assert.equal(merge()?.deny, undefined, 'the approved merge passes the hold');
    assert.match(merge().deny, /no unused approval/, 'and used the approval');
    return { pc, approvals, merge };
  };
  await t.test('one retry, at that head', async t => {
    const { pc, merge } = start(t);
    const result = await pc.run(UNEXPLAINED['not mergeable']);
    assert.match(result.summary, /the approval the refused merge used counts once more, for this head only/);
    assert.match(merge(NEXT).deny, /approved .* at a1a1.*but this merge names b2b2/);
    assert.equal(merge()?.deny, undefined, 'the retry passes the hold');
    assert.match(merge().deny, /no unused approval/);
    assert.equal((await pc.run(UNEXPLAINED['not mergeable'])).state, 'owner');
    assert.match(merge().deny, /no unused approval/, 'a second refusal gives nothing back');
  });
  await t.test('a named reason gives nothing back', async t => {
    const { pc, merge } = start(t);
    assert.equal((await pc.run(NAMED['a check'])).state, 'named');
    assert.equal((await pc.run(NOT_GITHUB['the merge hold'])).state, 'not-github');
    assert.match(merge().deny, /no unused approval/);
  });
  await t.test('a head the owner did not approve gets nothing back', async t => {
    const { approvals, merge } = start(t);
    assert.deepEqual(approvals().tryAgain(SLUG, 12, NEXT), { noted: true, approval: false });
    assert.deepEqual(approvals().tryAgain(SLUG, 13, HEAD), { noted: true, approval: false });
    assert.match(merge(NEXT).deny, /no unused approval/);
  });
  await t.test('Not now takes the used approval away too', async t => {
    const { pc, approvals, merge } = start(t);
    approvals().drop(SLUG, 12);
    assert.equal((await pc.run(UNEXPLAINED['not mergeable'])).state, 'retry');
    assert.match(merge().deny, /no unused approval/);
  });
  await t.test('a day later nothing comes back', async t => {
    const { pc, merge } = start(t);
    const later = new hold.MergeApprovals({ registryOptions: pc.f.opts.registryOptions, now: () => new Date(Date.now() + 25 * 60 * 60 * 1000) });
    assert.equal(later.tryAgain(SLUG, 12, HEAD).approval, false);
    assert.match(merge().deny, /no unused approval/);
  });
});

test('the command line: exit 1 for a named reason, exit 2 for what it cannot read, each in plain words', t => {
  const f = fixture(t);
  const file = path.join(f.root, 'refusal.txt');
  const live = path.join(f.root, 'live.json');
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: f.repo, encoding: 'utf8', windowsHide: true, env: { ...process.env, HOME: path.join(f.root, 'home'), USERPROFILE: path.join(f.root, 'home') } });
  const base = ['--pr', '12', '--head', HEAD, '--refusal', file, '--repo', SLUG, '--live', live];
  fs.writeFileSync(file, UNEXPLAINED['not mergeable']);
  fs.writeFileSync(live, JSON.stringify({ 12: { ...READY, mergeStateStatus: 'BEHIND' }, ...checkFacts.live(HEAD, checkFacts.GREEN) }));
  const named = cli(...base);
  // Bringing main in moves a passed head, so the step says what that costs and how to tell (#1030 row 113).
  assert.equal(named.status, 1, named.stderr);
  assert.match(named.stdout, /^#12 is behind main: bring main into it and wait for its checks\. That moves its head, so a delta review follows unless the merge train's find says its PASS carries \(node "[^"]+toolkit-merge-train\.cjs" find --pr 12 --out <file>\); gh pr update-branch 12 makes a plain merge, and its --rebase makes new commits that no PASS carries over\. For a merge train run its catchup instead \(node "[^"]+toolkit-merge-train\.cjs" catchup --manifest <its manifest> --branch <its branch>\) and push it\n$/);
  fs.writeFileSync(file, NAMED['a branch behind its base']);
  assert.match(cli(...base).stdout, /it is not tried again as it is: bring the base into it and wait for its checks\. That moves its head, so a delta review follows unless .* find --pr 12 --out <file>\)/);
  fs.writeFileSync(file, UNEXPLAINED['not mergeable']);
  fs.writeFileSync(live, '{');
  const unread = cli(...base, '--json');
  assert.equal(unread.status, 2, unread.stderr);
  assert.equal(JSON.parse(unread.stdout).state, 'unread');
  for (const [args, words] of [
    [['--pr', '12', '--head', HEAD.slice(0, 12), '--refusal', file], /full 40-character commit/],
    [['--pr', '12', '--head', HEAD], /--refusal must be a file/],
    [['--pr', '12', '--head', HEAD, '--refusal', path.join(f.root, 'none.txt')], /could not be read \(ENOENT\)/],
  ]) {
    const bad = cli(...args);
    assert.equal(bad.status, 2, bad.stdout);
    assert.match(bad.stderr, words);
  }
});
