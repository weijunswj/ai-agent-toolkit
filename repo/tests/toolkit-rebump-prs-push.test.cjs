'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { fixture } = require('./support/toolkit-rebump-fixture.cjs');
const write = (root, rel, text) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('validation failure, stale main and stale PR head each prevent a push', t => {
  const f = fixture(t);
  const original = f.pr().head.sha;
  const failed = f.operation(true, { validate: () => { throw new Error('validation refused'); } }).process(f.pr());
  assert.match(failed.reason, /validation refused/); assert.equal(f.pr().head.sha, original);
  assert.deepEqual(f.clones(), [failed.scratch], 'a held run keeps its one clone for inspection and names it');
  assert.equal(fs.existsSync(path.join(failed.scratch, '.git')), true);
  const stale = f.operation(true, { github: () => { f.mainRelease('3.1.2'); return JSON.stringify(f.pr()); } }).process(f.pr());
  assert.match(stale.reason, /changed before push/); assert.equal(f.pr().head.sha, original);
  const moved = f.operation(true, { github: () => { f.editLane(() => write(f.repo, 'later.txt', 'later\n')); return JSON.stringify(f.pr()); } }).process(f.pr());
  assert.match(moved.reason, /changed before push/);
});

test('an uncertain successful push is reconciled by read-back and never repeated', t => {
  const f = fixture(t); let pushes = 0;
  const result = f.operation(true, { git: (cwd, args) => {
    const response = f.raw(cwd, args);
    if (args[0] === 'push') { pushes += 1; return { ...response, status: 1 }; }
    return response;
  } }).process(f.pr());
  assert.equal(result.status, 'verified', JSON.stringify(result)); assert.equal(pushes, 1);
  assert.equal(f.operation().process(f.pr()).status, 'unchanged');
});

test('ordinary push refuses a competing branch advance after the final read', t => {
  const f = fixture(t); let competing;
  const result = f.operation(true, { git: (cwd, args) => {
    if (args[0] === 'push') competing = f.editLane(() => write(f.repo, 'competing.txt', 'writer\n'));
    return f.raw(cwd, args);
  } }).process(f.pr());
  assert.equal(result.status, 'held'); assert.match(result.reason, /push failed or uncertain/);
  assert.equal(f.pr().head.sha, competing);
});


test('generation failure and symlink trees never reach a push', t => {
  const f = fixture(t);
  const head = f.pr().head.sha;
  const failed = f.operation(true, { generate: () => { throw new Error('generator refused'); } }).process(f.pr());
  assert.match(failed.reason, /generator refused/); assert.equal(f.pr().head.sha, head);
  const blob = f.git(f.repo, 'rev-parse', 'HEAD:source.txt');
  f.git(f.repo, 'update-index', '--add', '--cacheinfo', `120000,${blob},linked.txt`);
  // Commit the index directly: no Windows symlink permission is needed.
  f.git(f.repo, 'commit', '-q', '-m', 'link fixture'); f.git(f.repo, 'push', '-q', 'origin', 'lane');
  const linkHead = f.pr().head.sha;
  const linked = f.operation().process(f.pr());
  assert.equal(linked.status, 'held'); assert.match(linked.reason, /symlinks/);
  assert.equal(f.pr().head.sha, linkHead);
});

test('a successful apply only reads GitHub, so the pull request body and its UAT line stay as written', t => {
  const f = fixture(t); const calls = [];
  const body = 'Change.\n\nUAT: NOT_REQUIRED (internal check only)\n';
  const result = f.operation(true, { github: args => { calls.push(args); return JSON.stringify({ ...f.pr(), body }); } }).process({ ...f.pr(), body });
  assert.equal(result.status, 'verified', JSON.stringify(result));
  assert.ok(calls.length > 0);
  for (const args of calls) assert.ok(args.length === 2 && args[0] === 'api' && /^repos\/[^?\s]+\/pulls\/\d+$/.test(args[1]), `a GitHub read only: ${args.join(' ')}`);
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-rebump-prs.cjs'), 'utf8');
  assert.deepEqual([...source.matchAll(/this\.github\(\[([^\]]*)\]\)/g)].map(match => match[1]), ["'api', endpoint", "'auth', 'status'"], 'no GitHub call but reads and the sign-in check');
});

// #1934 S2 (G0 plan closure matrix, row "rebump-prs default"): with no --authors, a run re-bumps only
// the signed-in account's own pull requests; another account's and a bot's are skipped before any of
// their code runs; a login that cannot be read re-bumps nothing and lists no pull request. --authors
// still decides alone, as before. The fixture repository has no governance, which changes nothing else:
// the run reads no binding. Red on the parent: with no --authors every author's pull request was pushed.
test('with no --authors only the signed-in account\'s pull requests are re-bumped; an unread login re-bumps nothing', t => {
  const f = fixture(t);
  assert.equal(fs.existsSync(path.join(f.repo, '.github', 'toolkit-programme.json')), false, 'a repository without governance');
  const theirs = () => ({ ...f.pr(), number: 8, user: { login: 'teammate-2', type: 'User' } });
  const bots = () => ({ ...f.pr(), number: 9, user: { login: 'helper-app[bot]', type: 'Bot' } });
  const run = ({ login = 'Release-Test', authors = [] } = {}) => {
    const reads = [];
    // Report mode: run() reads origin as a github.com repository, and a report lists what --apply would push.
    const op = f.operation(false, { git: (cwd, args) => (args[0] === 'remote' ? { status: 0, stdout: 'https://github.com/example/toolkit.git\n' } : f.raw(cwd, args)), github: args => {
      reads.push(args.join(' '));
      if (args[0] === 'auth') return '';
      if (args[1] === 'user') { if (login === null) throw new Error('GitHub read failed (exit 1)'); return JSON.stringify(login === 'no login field' ? {} : { login }); }
      if (args[1].includes('?')) return JSON.stringify([f.pr(), theirs(), bots()]);
      return JSON.stringify([f.pr(), theirs(), bots()].find(pr => args[1].endsWith(`/pulls/${pr.number}`)));
    } });
    op.authors = authors;
    const result = (() => { try { return op.run(); } catch (error) { return { error: error.message }; } })();
    return { result, reads };
  };
  const status = report => Object.fromEntries(report.results.map(entry => [entry.number, entry.reason || entry.status]));
  const ours = run();
  assert.deepEqual([ours.result.account, ours.result.authors], ['Release-Test', ['release-test']], JSON.stringify(ours.result));
  assert.deepEqual(status(ours.result), { 7: 'eligible', 8: 'author not listed', 9: 'author not listed' }, 'ours would be re-bumped, the teammate\'s and the bot\'s are skipped');
  // A login GitHub does not answer, or one that is no user login, refuses before any pull request is listed.
  for (const login of [null, 'no login field', 'helper-app[bot]']) {
    const refused = run({ login });
    assert.match(refused.result.error || '', /the signed-in GitHub login could not be read \(.+\), so nothing is re-bumped: sign in with gh, then run it again/, String(login));
    assert.ok(!refused.reads.some(read => /\/pulls/.test(read)), `no pull request read: ${refused.reads.join('; ')}`);
  }
  // --authors decides alone, as before: here only the teammate's, whose branch is the same lane.
  const listed = run({ authors: ['teammate-2'] });
  assert.deepEqual(listed.result.authors, ['teammate-2']);
  assert.equal(status(listed.result)[7], 'author not listed');
  assert.notEqual(status(listed.result)[8], 'author not listed', 'the listed teammate\'s is examined');
});

// Git answers one push to `origin` with a new push for each member of a remote group of that name, so a
// group that names itself never ends. The push is a stub: no real push runs with the group set.
test('a remote group in the computer\'s git settings holds the re-bump before a push', t => {
  const f = fixture(t);
  const head = f.pr().head.sha;
  const settings = path.join(f.temp, 'group.gitconfig');
  fs.writeFileSync(settings, '[remotes]\n\torigin = origin\n');
  const before = process.env.GIT_CONFIG_GLOBAL;
  t.after(() => { if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; });
  process.env.GIT_CONFIG_GLOBAL = settings;
  let pushes = 0;
  const result = f.operation(true, { git: (cwd, args) => {
    if (args[0] === 'push') { pushes += 1; return { status: 1, stdout: '', stderr: 'no push runs in this test' }; }
    return f.raw(cwd, args);
  } }).process(f.pr());
  assert.equal(pushes, 0, 'no push is started');
  assert.equal(result.status, 'held');
  assert.match(result.reason, /remote group \(remotes\.origin\)/);
  assert.equal(f.pr().head.sha, head);
});
