'use strict';

// The hook pack's `moved_guard_fix` landing (toolkit-hook-pack.cjs #landingFixture): #2 moved past its G2
// PASS only by a merge of main whose conflict was fixed by hand. Main adds a guard, changes the call after it
// and drops the next line; the fix puts the effect #2 inserts before that guard (PR 2101 G2 M2, probe E), so
// the PASS does not carry and a review of the fix is owed.

const BASE = '9'.repeat(40);
const MAIN = 'c'.repeat(40);
const FILE = 'src/change.js';

// `answers`: the landing fixture's fake GitHub answers for `repository`. When `on`, the commits from
// `reviewed` to `head` are that merge, with each comparison and text the carry reader asks for; otherwise the
// answers come back unchanged.
function withGuardFix(on, repository, { reviewed, head }, answers) {
  if (!on) return answers;
  const file = patch => [{ filename: FILE, status: 'modified', patch }];
  const compare = (from, to, patch) => ({ [`repos/${repository}/compare/${from}...${to}`]: { status: 'diverged', total_commits: 1, commits: [], merge_base_commit: { sha: BASE }, files: file(patch) } });
  const texts = {
    [BASE]: ['prepare();', 'doThing();', 'log();', 'done();'],
    [reviewed]: ['prepare();', 'sendEmail();', 'doThing();', 'log();', 'done();'],
    [MAIN]: ['prepare();', 'if (!ok) return;', 'doThing(ctx);', 'done();'],
    [head]: ['prepare();', 'sendEmail();', 'if (!ok) return;', 'doThing(ctx);', 'done();'],
  };
  return {
    ...answers,
    [`repos/${repository}`]: { default_branch: 'main' },
    [`repos/${repository}/compare/${reviewed}...${head}`]: { status: 'ahead', total_commits: 2, commits: [{ sha: MAIN, parents: [{ sha: BASE }] }, { sha: head, parents: [{ sha: reviewed }, { sha: MAIN }] }],
      files: file('@@ -1,5 +1,5 @@\n prepare();\n sendEmail();\n-doThing();\n-log();\n+if (!ok) return;\n+doThing(ctx);\n done();') },
    [`repos/${repository}/compare/${MAIN}...main?per_page=1`]: { status: 'identical' },
    ...compare(MAIN, reviewed, '@@ -1,4 +1,5 @@\n prepare();\n+sendEmail();\n doThing();\n log();\n done();'),
    ...compare(reviewed, MAIN, '@@ -1,4 +1,4 @@\n prepare();\n-doThing();\n-log();\n+if (!ok) return;\n+doThing(ctx);\n done();'),
    ...compare(MAIN, head, '@@ -1,4 +1,5 @@\n prepare();\n+sendEmail();\n if (!ok) return;\n doThing(ctx);\n done();'),
    ...Object.fromEntries(Object.entries(texts).map(([sha, lines]) => [`repos/${repository}/contents/${FILE}?ref=${sha}`, { encoding: 'base64', content: Buffer.from(`${lines.join('\n')}\n`).toString('base64') }])),
  };
}

module.exports = { withGuardFix };
