'use strict';

// The merge hold's nested-shell reader (nestedRefusal): its refusal names its real cause, and every
// nested runner script it reads spends the command's one brace budget. A merge behind a nested shell
// counts once. Each case uses a temporary user-state folder and a temporary git repository.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const gate = require('../scripts/toolkit-governance-gate.cjs');
require('./support/broken-hold-agrees.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');

// A clone-shaped repository on branch `work`, origin on github.com, and a temporary home.
function feature(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-merge-hold-nested-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'feature');
  fs.mkdirSync(repo);
  for (const args of [['init', '-q', '-b', 'work'], ['remote', 'add', 'origin', 'https://github.com/owner/feature.git']]) {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: path.join(root, 'home') });
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const options = { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') }, environment: {} };
  const run = (command, { host = 'claude', tool = 'Bash', ...more } = {}) => hold.decide({ cwd: repo, tool_name: tool, tool_input: { command } }, { ...options, ...more, host })?.deny || null;
  run.repo = repo;
  // The user types each line in a session they started.
  run.types = lines => {
    gate.startSession({ session_id: 'user', source: 'startup', cwd: repo }, options);
    for (const prompt of lines) hold.recordPrompt({ cwd: repo, prompt, session_id: 'user' }, options);
  };
  return run;
}

// PR 2017 G2 L2 (#1005): past the runner cap the refusal said the command "could run a git push" even
// when it held none. Red before: both hosts gave the push reason for a command with no push.
test('a command past the nested-shell cap is refused for that cause, naming a push only when one is there', (t) => {
  const run = feature(t);
  const shells = "bash -c 'mkdir -p out'; ".repeat(20);
  for (const [host, tool] of [['claude', 'Bash'], ['codex', 'shell']]) {
    const quiet = run(`${shells}gh pr view 5`, { host, tool });
    assert.match(String(quiet), /more than 16 nested shells .*Split it into smaller commands/, host);
    assert.doesNotMatch(String(quiet), /push/, host);
    assert.match(String(run(`${shells}git push origin work`, { host, tool })), /could run a git push through another shell/, host);
    assert.equal(run(`${"bash -c 'mkdir -p out'; ".repeat(10)}gh pr view 5`, { host, tool }), null, `${host}: under the cap`);
  }
});

// PR 2017 G2 L3 (#1005): the runner reader read each nested script with a fresh brace budget, so a
// command whose nested scripts together spend more than its one budget was still read. Red before: the
// push below got the nested-shell reason; now the shared budget runs out first and the brace reason stands.
test('nested runner scripts spend the command\'s one brace budget', (t) => {
  const run = feature(t);
  const padded = `bash -c 'echo a${'{,}'.repeat(40)}b'; `.repeat(15);
  assert.match(String(run(`${padded}git push origin work`)), /brace expansions/);
  assert.equal(run(`${padded}ls`), null, 'no push, merge or user-state: not refused');
});

// #1807 row 88 (PR 2215 G2 M3). Red before: the quoted words behind cmd are read twice, so a merge there counted
// for a second one the reader does not see, which ran with its closing words unread.
test('every approved merge in a command has its own text read, however often another one is found', t => {
  const SHA = '62405ebd4c27859d66036e18f13c856c645d366d';
  const merge = (number, rest = '') => `gh pr merge ${number} --merge --match-head-commit ${SHA}${rest}`;
  const api = (number, rest = '') => `gh api -X PUT repos/owner/feature/pulls/${number}/merge -f sha=${SHA}${rest}`;
  const closes = " --subject 'Closes #1'";
  const run = feature(t);
  const judge = (tool, command) => {
    const seen = [];
    run.types(['merge 617', 'merge 618', 'merge 619', 'merge 618']);
    const closureGuard = { checkPullRequest(pr, options) { seen.push([pr, options.mergeTexts]); return { status: 'allowed' }; } };
    return { deny: run(command, { tool, closureGuard }), seen };
  };
  // A first merge found twice, and a second one whose text the reader does not see.
  const firsts = [`cmd /c ${merge(618, ' --subject "a b"')}`, `cmd //c ${merge(618, ' --subject "a b"')}`, `cmd /c ${merge(618, ' --subject "a b"')}; ${api(617)}`];
  const seconds = [`$x = ${merge(619, closes)}`, `stdbuf -oL ${merge(619, closes)}`, `setsid ${merge(619, closes)}`];
  const pairs = [...firsts.slice(0, 2).flatMap(first => seconds.map(second => ['Bash', `${first}; ${second}`])), ['Bash', `${seconds[0]}; ${firsts[0]}`], ['Bash', `${firsts[2]}; ${seconds[1]}`], ...firsts.slice(0, 2).map(first => ['PowerShell', `${first}; ${seconds[0]}`])];
  assert.deepEqual(pairs.filter(([tool, command]) => !judge(tool, command).deny), []);
  assert.match(judge('Bash', `${firsts[0]}; ${seconds[1]}`).deny, /The approval is kept/);
  // Merges the reader does see still run, one found twice among them, and each has its text read.
  for (const [command, texts] of [
    [firsts[0], ['a', 'a b']], [`cmd /c ${merge(618, ' --body "Refs #1"')}`, ['Refs', 'Refs #1']], [api(618, ' -f "commit_title=merge it"'), ['merge it']], [`cmd /c ${api(618, ' -f "commit_title=a b"')}`, ['a', 'a b']],
    [`${merge(618, closes)} && ${merge(619)}`, ['Closes #1']], [`${firsts[0]} && ${merge(619, closes)}`, ['a', 'a b', 'Closes #1']], [`gh pr merge 618 \\\n  --merge --match-head-commit ${SHA} \\\n  --subject "a merge"`, ['a merge']],
    [`git merge x; ${merge(618, ' --subject "merge 5"')}`, ['merge 5']],
  ]) {
    const { deny, seen } = judge('Bash', command);
    assert.equal(deny, null, command);
    assert.deepEqual(seen[0], [618, texts], command);
  }
  // Text that holds the mark itself is refused.
  const mark = String.fromCharCode(3);
  assert.ok(judge('Bash', `${merge(618)} --subject "merge${mark}0${mark}"`).deny);
});

// The words behind the script of ash, rbash or fish are looked through as well. That finds no second merge in one the user approved, and nothing
// that ran before it: no command that wrote its body file, and none that moved its folder.
test('an approved merge in the script of ash, rbash or fish counts, and one in the words behind it does not', t => {
  const merge = 'gh pr merge 618 --match-head-commit 62405ebd4c27859d66036e18f13c856c645d366d --merge';
  for (const shell of ['sh', 'ash', 'rbash', 'fish']) {
    const run = feature(t);
    fs.writeFileSync(path.join(run.repo, 'body.md'), 'A body.\n'); const filed = `${merge} --body-file body.md`;
    const texts = [`out=$(${shell} -c '${filed}')`, `echo "$(${shell} -lc '${filed}' 2>&1)"`, `${shell} -c 'npm test' a sh -c 'cat body.md'; ${filed}`, `${shell} -c '. ./f' a sh -c 'ls x'; ${merge}`, `${shell} -c '. ./f' a sh -c 'cd x'; ${merge} --repo owner/feature`, `${shell} -c "${merge}"`, `${shell} -lc '${merge} --subject "a b"' >f`, `${shell} -c "${merge}" 2>&1 | tail -3`, `sudo ${shell} -c "${merge}" && ls`];
    const asked = [...texts.flatMap(text => [['claude', 'Bash', text], ['codex', 'shell', text]]), ...[[merge], [filed, 'a', 'body.md']].map(words => ['codex', 'shell', [shell, '-lc', ...words]])];
    for (const [host, tool, command] of asked) {
      assert.ok(run(command, { host, tool }), `not approved: ${command}`);
      run.types(['merge 618']);
      assert.equal(run(command, { host, tool }), null, `approved, ${host} ${tool}: ${command}`);
    }
    run.types(['merge 618']);
    // What the shell prints beside the body file changes nothing, and what it prints into that file is not what the user saw.
    for (const command of [`${shell} -c 'npm test' > body.md.log; ${filed}`, `out=$(${shell} -c '${filed}' > body.md.log)`]) { run.types(['merge 618']); assert.equal(run(command), null, command); }
    run.types(['merge 618']); assert.ok(run(`${shell} -c 'gen' > body.md; ${filed}`), shell); run.types(['merge 618']);
    // A word for a move in such a text refuses the merge unless it names its repository, as in the line above, though nothing moves here (#2366).
    run.types(['merge 618']); assert.ok(run(`${shell} -c '. ./f' a sh -c 'cd x'; ${merge}`), shell);
    for (const command of [`${shell} -c '. ./f' a sh -c '${merge}'`, `${shell} -c '"$@"' a ${merge}`]) assert.ok(run(command), command);
  }
});
