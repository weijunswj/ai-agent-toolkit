'use strict';

// land re-reads each member's live pull request body before it names a merge: a member whose UAT
// line is missing or invalid, or whose manifest line is weaker than its live line, refuses, so a
// stale or hand-built manifest never drops an owner test at merge.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built, MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

const bodyWith = line => `Change.\n\nBump: patch\n${line}\n\nRefs #101\n`;
const NONE = 'UAT: NOT_REQUIRED (internal)';
const OWED = 'UAT: OWNER_TEST_NEEDED (owner tries it)';
const PASS = 'UAT: PASSED (owner OK)';
const AGENT = 'Agent UAT: PASSED (fresh chat on the branch)';

// Each row: the live body of member #1 (null: the --live entry has no body), the manifest's line
// for #1 (and its agent_uat line, if any), and what land answers. An owner-test member lands only with
// its Agent UAT: PASSED line in the manifest and still in its live body (rows 10 to 12, red on main
// 1eb40a2, where each landed with the train claiming an agent UAT the member never had).
const ROWS = [
  { row: 1, live: 'Change.\n\nBump: patch\n', uat: NONE, refuse: /^#1: UAT verdict missing in its live body/ },
  { row: 2, live: bodyWith('UAT: laptop paste check done'), uat: PASS, refuse: /^#1: UAT verdict invalid: the verdict must be NOT_REQUIRED, OWNER_TEST_NEEDED or PASSED/ },
  { row: 3, live: bodyWith('- UAT: NOT_REQUIRED (x)'), uat: NONE, refuse: /^#1: UAT verdict invalid: write it at the start of a line/ },
  { row: 4, live: bodyWith(OWED), uat: NONE, refuse: /^#1: the manifest records UAT NOT_REQUIRED, weaker than its live OWNER_TEST_NEEDED/ },
  { row: 5, live: bodyWith(OWED), uat: PASS, refuse: /^#1: the manifest records UAT PASSED, weaker than its live OWNER_TEST_NEEDED/ },
  { row: 6, live: bodyWith(NONE), uat: NONE, lands: 'NOT_REQUIRED' },
  { row: 7, live: bodyWith(`${PASS}\n${AGENT}`), uat: OWED, agent: AGENT, lands: 'OWNER_TEST_NEEDED' },
  { row: 8, live: bodyWith(`${OWED}\n${AGENT}`), uat: OWED, agent: AGENT, lands: 'OWNER_TEST_NEEDED' },
  { row: 9, live: null, uat: NONE, throws: /--live has no body for #1/ },
  { row: 10, live: bodyWith(OWED), uat: OWED, agent: AGENT, refuse: /^#1: its live body has no Agent UAT: PASSED \(<evidence>\) line \(has none\), though the manifest records one: put the line back, or rebuild the manifest from find$/ },
  { row: 11, live: bodyWith(`${OWED}\nAgent UAT: OWED (later)`), uat: OWED, agent: AGENT, refuse: /^#1: its live body has no Agent UAT: PASSED \(<evidence>\) line \(has Agent UAT: OWED\), though the manifest records one/ },
  { row: 12, live: bodyWith(`${OWED}\n${AGENT}`), uat: OWED, refuse: /^#1: owes an owner test, but the manifest records no Agent UAT: PASSED line for it: rebuild the manifest from find, which reads its line$/ },
  // G2 on PR 1814 (L6): live evidence that changed since find refuses, so the train body never names old
  // evidence; the same evidence spaced differently still lands. Red on 3d869fd: row 13 landed.
  { row: 13, live: bodyWith(`${OWED}\nAgent UAT: PASSED (a scratch repository run)`), uat: OWED, agent: AGENT, refuse: /^#1: its live Agent UAT: PASSED line names other evidence than the manifest records, so the train body would name old evidence: copy its live line into the manifest's agent_uat for #1, then update the train pull request body from body$/ },
  { row: 14, live: bodyWith(`${OWED}\nAgent UAT: PASSED  (fresh chat on the branch)  `), uat: OWED, agent: AGENT, lands: 'OWNER_TEST_NEEDED' },
];

test('land refuses a member whose live UAT line is missing, invalid or stricter than the manifest', async t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const { result, out, boarded } = built(f, [f.member(1, one), f.member(2, two)]);
  assert.equal(result.ok, true, JSON.stringify(result));
  const live = path.join(f.root, 'live.json');
  const manifest = path.join(f.root, 'row.json');
  const land = () => train.run(['land', '--manifest', manifest, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  for (const row of ROWS) {
    await t.test(`row ${row.row}`, () => {
      const value = JSON.parse(JSON.stringify(boarded));
      value.members[0].uat = row.uat;
      if (row.agent) value.members[0].agent_uat = row.agent;
      fs.writeFileSync(manifest, JSON.stringify(value));
      const member = { state: 'OPEN', head: one, ...(row.live === null ? {} : { body: row.live }) };
      fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(result.head , checkFacts.GREEN), merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head: result.head }, 1: member, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
      if (row.throws) { assert.throws(land, row.throws); return; }
      const landing = land();
      if (row.refuse) {
        assert.equal(landing.ok, false);
        assert.equal(landing.merge, null);
        assert.ok(landing.problems.some(problem => row.refuse.test(problem)), landing.problems.join('\n'));
        return;
      }
      assert.equal(landing.ok, true, JSON.stringify(landing));
      // The train line keeps the manifest's line when it is the stricter one.
      assert.match(train.body(value), new RegExp(`^UAT: ${row.lands} `, 'm'));
      assert.equal(/^Agent UAT: PASSED \(#1: fresh chat on the branch\)$/m.test(train.body(value)), row.lands === 'OWNER_TEST_NEEDED');
      // A member whose owner test is owed keeps its sessions after the merge.
      const sessions = landing.steps.find(line => line.startsWith('sessions: '));
      assert.equal(sessions, row.lands === 'OWNER_TEST_NEEDED'
        ? "sessions: archive this train's lane and the finished gate sessions of #2; keep #1's until the owner test passes"
        : "sessions: archive this train's lane and the finished gate sessions of #1, #2");
    });
  }
  // Untouched: the boarded manifest still lands at the same facts.
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(result.head , checkFacts.GREEN), merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head: result.head }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
  assert.equal(train.run(['land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts).ok, true);
});

test('land names only the bad member and lists its UAT problem with every other problem', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const { result, out } = built(f, [f.member(1, one), f.member(2, two)]);
  const live = path.join(f.root, 'live.json');
  // Row 10: #1 is fine, #2 has no UAT line and the train pull request moved on.
  fs.writeFileSync(live, JSON.stringify({ ...checkFacts.live('e'.repeat(40) , checkFacts.GREEN), 50: { state: 'OPEN', head: 'e'.repeat(40) }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: 'Bump: patch\n' } }));
  const cli = f.cli('land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live);
  assert.equal(cli.status, 1, cli.stdout);
  const { problems, merge } = JSON.parse(cli.stdout);
  assert.equal(merge, null);
  assert.ok(problems.some(problem => /^#2: UAT verdict missing in its live body/.test(problem)), problems.join('\n'));
  assert.ok(problems.some(problem => /^the train pull request head is eeeeeeeeeeee/.test(problem)), problems.join('\n'));
  assert.equal(problems.filter(problem => /^#1\b/.test(problem)).length, 0, problems.join('\n'));
});

// Trains 1775 and 1765 (4 Dec 2026, the fixture, read from GitHub) wrote "Agent UAT: PASSED (each
// owner-test member's own line: #n)" for #1767 and #1748, whose own bodies have no Agent UAT line. The
// manifest each member had is rebuilt from the real train table and member body. body now refuses an
// owner-test member with no line in the manifest, and with one it names that member's own evidence; the
// rest of the body, from its Tier line on, is the train body GitHub holds. Red on main (1eb40a2): both bodies came out PASSED.
const REAL = require('./fixtures/merge-train-agent-uat-2026-12.json');
const ROW = /^\| #(\d+) \| `([0-9a-f]{40})` \| (LIGHT|NORMAL|RISKY) \| (none|patch|minor|major) \| (\S+) \|$/gm;
const realManifest = real => ({
  repository: 'weijunswj/ai-agent-toolkit',
  members: [...real.body.matchAll(ROW)].map(([, pr, head, tier, , g2]) => {
    const own = real.members.find(member => member.pr === Number(pr)).body;
    return { pr: Number(pr), head, g2, tier, uat: /^UAT: .*$/m.exec(own)[0].trim(), links: own.split('\n').map(line => line.trim()).filter(line => /^(?:Closes|Refs) #\d+$/.test(line)) };
  }),
});
const EVIDENCE = { 1767: 'fresh Claude Code chat in a clone of the branch: /memory lists AGENTS.md, no CLAUDE.md', 1748: 'refresh governance in a scratch governed repository: Still left list and merge card shown' };

test('body says Agent UAT: PASSED only from each owner-test member\'s own line (trains 1775 and 1765)', t => {
  const f = fixture(t);
  for (const real of REAL.trains) {
    const manifest = realManifest(real);
    const owners = manifest.members.filter(member => /^UAT: OWNER_TEST_NEEDED /.test(member.uat)).map(member => member.pr);
    assert.equal(owners.length, 1, `train ${real.pr} has one owner-test member`);
    const file = f.manifestFile(manifest, `train-${real.pr}.json`);
    const refused = f.cli('body', '--manifest', file);
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.equal(JSON.parse(refused.stdout).error, `#${owners[0]} owes an owner test, but the manifest records no Agent UAT: PASSED line for it, so the train cannot say its agent UAT passed: rebuild the manifest from find once the pull request body has its own Agent UAT: PASSED (<evidence>) line`);

    for (const member of manifest.members) if (owners.includes(member.pr)) member.agent_uat = `Agent UAT: PASSED (${EVIDENCE[member.pr]})`;
    const text = train.body(train.checkManifest(manifest));
    const agentLine = `Agent UAT: PASSED (#${owners[0]}: ${EVIDENCE[owners[0]]})`;
    assert.equal(text.match(/^Agent UAT:.*$/gm).join('\n'), agentLine);
    // From the Tier line on, only the Agent UAT line and the Bump line trains of that day wrote differ from
    // the body the train pull request holds.
    const real4Dec = real.body.replace(/\r\n/g, '\n').trimEnd();
    assert.match(real4Dec, /^Agent UAT: PASSED \(each owner-test member's own line: #\d+\)$/m);
    const fromTier = body => body.trimEnd().slice(body.indexOf('\nTier: ') + 1);
    assert.equal(fromTier(text), fromTier(real4Dec).replace(/^Bump: .*\n/m, '').replace(/^Agent UAT: .*$/m, agentLine));
    assert.deepEqual(require('../scripts/toolkit-pr-body.cjs').lineProblems(text, {}), [], 'the pull request body check passes the train body');
  }
});

// #1030 row 116: a member's live body (or title), or the train's own, whose closing word names a task no member
// closes would close that task when the train lands, so land refuses it and names the line.
test('land refuses a live title or body whose closing word names a task no member closes', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const { result, out } = built(f, [f.member(1, one, { links: ['Refs #1808'] }), f.member(2, two, { links: ['Closes #34'] })]);
  assert.equal(result.ok, true, JSON.stringify(result));
  const live = path.join(f.root, 'live.json');
  const land = (oneFacts, trainFacts = {}) => {
    fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(result.head, checkFacts.GREEN), merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head: result.head, ...trainFacts },
      1: { state: 'OPEN', head: one, body: MEMBER_BODY, ...oneFacts }, 2: { state: 'OPEN', head: two, body: `${MEMBER_BODY}\nCloses #34\n` } }));
    return train.run(['land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  };
  const said = landing => landing.problems.filter(problem => / closes /.test(problem));
  const SPLIT = '. GitHub is proved to act on a closing word across a line break only in a commit message; Toolkit counts it here to be safe.';
  const tail = (target, who = '#1', its = "#1's") => `closes ${target} when the train lands (GitHub reads a closing word before a task number), but no member on the train closes ${target}: if ${who} does finish ${target}, put "Closes ${target}" on a line of its own in ${its} body and in its "links" in the manifest, then land again; otherwise edit it so no closing word comes right before the number (Refs ${target}), then land again`;
  assert.deepEqual(said(land({ body: `Change for the same fix\n\n#1808 row 132: more.\n\n${MEMBER_BODY}Refs #1808\n` })),
    [`#1's live body, lines 1-3 ("Change for the same fix / #1808 row 132: more."), ${tail('#1808')}${SPLIT}`]);
  assert.deepEqual(said(land({ title: 'Fixes #77: the reader' }, { body: 'Merge train.\n\nresolved:\n#78\n' })), [
    `#1's live title, line 1 ("Fixes #77: the reader"), ${tail('#77')}`,
    `the train pull request's live body, lines 3-4 ("resolved: / #78"), ${tail('#78', 'a member', "that member's")}${SPLIT}`,
  ]);
  const LINK = '. GitHub is proved to act on a /pull/ link after a closing word only in a commit message, where it names a pull request; Toolkit counts it here to be safe.';
  assert.deepEqual(said(land({ body: `Fixes GH-79\nCloses https://github.com/example/repo/pull/80\n\n${MEMBER_BODY}` })), [
    `#1's live body, line 1 ("Fixes GH-79"), ${tail('#79')}`,
    `#1's live body, line 2 ("Closes https://github.com/example/repo/pull/80"), ${tail('#80')}${LINK}`,
  ]);
  // #2 closes #34 itself, and a closing word apart from its number (a full stop between) closes nothing.
  const clean = land({ title: 'Read #34 again', body: `The same fix.\n\n#1808 row 132.\n\n${MEMBER_BODY}` }, { body: 'Merge train.\n\nCloses #34 (member #2, UAT: NOT_REQUIRED)\n' });
  assert.deepEqual(said(clean), []);
  assert.equal(clean.ok, true, clean.problems.join('\n'));
});

test('body names each owner-test member\'s own evidence on one line, and the manifest takes only a PASSED line with evidence', t => {
  const f = fixture(t);
  const owed = (pr, evidence, extra = {}) => f.member(pr, String(pr).repeat(40), { uat: OWED, agent_uat: `Agent UAT: PASSED (${evidence})`, ...extra });
  const text = train.body(train.checkManifest({ members: [owed(1, 'chat (fresh) on the branch'), f.member(2, '2'.repeat(40)), owed(3, 'scratch repo run')] }));
  assert.match(text, /^Agent UAT: PASSED \(#1: chat \(fresh\) on the branch; #3: scratch repo run\)$/m);
  assert.equal(require('../scripts/toolkit-auto-merge-eligible.cjs').agentUatVerdict(text).evidence, '#1: chat (fresh) on the branch; #3: scratch repo run');
  for (const bad of ['Agent UAT: OWED (later)', 'Agent UAT: PASSED', 'Agent UAT: PASSED ()', 'Agent UAT: PASSED (<evidence>)', 'Agent UAT: PASSED (one)\nAgent UAT: PASSED (two)', 'UAT: PASSED (x)', 7]) {
    assert.throws(() => train.checkManifest({ members: [owed(1, 'x', { agent_uat: bad })] }), /member 1: "agent_uat" must be its one Agent UAT: PASSED \(<evidence>\) line/, String(bad));
  }
});
