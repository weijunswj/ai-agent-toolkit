'use strict';

// A fake GitHub for the shard timing run's tests: it answers the run's gh commands from a list of pull
// requests and keeps what the run did. Git stays real, on local repositories.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fetchFixture, loadWithCommands } = require('./toolkit-fetch-race-fixture.cjs');
const { git } = require('./toolkit-local-bridge-fixture.cjs');
const { writeTestConfig } = require('./test-config-fixture.cjs');
const shards = require('../../scripts/ci-test-shards.cjs');

const ME = 'example-owner';
const FILE = '.github/toolkit-tests.json';
const TITLE = 'Refresh test shard timings';
const PREFIX = 'toolkit/shard-timings-';
const NOW = Date.parse('2026-12-25T12:00:00Z');
const person = login => ({ __typename: 'User', login });
const commits = (author = ME, committer = author, totalCount = 1) => ({ totalCount, nodes: [{ commit: { author: { user: { login: author } }, committer: { user: { login: committer } } } }] });
const files = (first = FILE, totalCount = 1) => ({ totalCount, nodes: [{ path: first }] });
// What nobody has put on a pull request yet, as GitHub answers it.
const none = { totalCount: 0 };
const bare = { labels: none, reviews: none, reviewRequests: none, assignees: none, milestone: null, autoMergeRequest: null };
// The run's own open pull request in conflict with main; `over` is what a case changes.
const own = (over = {}) => ({
  number: 41, state: 'OPEN', title: TITLE, body: '', isDraft: false, isCrossRepository: false, mergeable: 'CONFLICTING', baseRefName: 'main',
  headRefName: `${PREFIX}1234567`, headRefOid: 'b'.repeat(40), createdAt: '2026-12-24T09:00:00Z', lastEditedAt: null, author: person(ME), editor: null, commits: commits(), files: files(), ...bare, ...over,
});
const other = (number, over = {}) => own({ number, title: 'Other work', headRefName: `feature/${number}`, mergeable: 'MERGEABLE', ...over });
const train = (number, members, over = {}) => other(number, {
  headRefName: `toolkit/merge-train-${number}`,
  body: ['## Merge train', '', '| Member | Reviewed head | Review |', '| --- | --- | --- |', ...members.map(member => `| #${member} | \`${'b'.repeat(40)}\` | none |`), ...(over.after || [])].join('\n'), ...over,
});

// GitHub as the run sees it. `answers` are what it says about merging, one per question, the last kept.
class FakeGitHub {
  constructor({ pulls = [], answers = {}, account = ME, fail = () => null, headSha = 'a'.repeat(40), on = () => {} } = {}) {
    Object.assign(this, { pulls, answers, account, fail, headSha, on });
    this.log = [];
    this.waits = [];
    this.writers = [];
  }
  gh(args, options) {
    const verb = args.slice(0, 2).join(' ');
    const flag = name => args[args.indexOf(name) + 1];
    this.on(verb, this);
    const failed = this.fail(verb, args, this);
    if (failed) return { status: 1, stdout: '', stderr: failed };
    const say = value => ({ status: 0, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' });
    if (verb === 'run list') return say([{ databaseId: 123, headSha: this.headSha, conclusion: 'success', headBranch: 'main', workflowName: 'Toolkit Tests' }]);
    if (verb === 'run download') {
      for (const system of shards.SYSTEMS) {
        fs.mkdirSync(path.join(flag('--dir'), system));
        fs.writeFileSync(path.join(flag('--dir'), system, 'summary.json'), JSON.stringify({ schema: shards.SUMMARY_SCHEMA, system, exit_code: 0, files: [{ file: 'repo/tests/a.test.cjs', seconds: 5 }], missing: [] }));
      }
      return say('');
    }
    if (verb === 'pr list') {
      const kept = this.pulls.filter(pull => (flag('--state') === 'all' || pull.state === 'OPEN') && (!args.includes('--base') || pull.baseRefName === flag('--base')) && (!args.includes('--head') || pull.headRefName === flag('--head')));
      return say(kept.slice(0, Number(flag('--limit'))));
    }
    if (verb === 'api user') return say(`${this.account}\n`);
    if (verb === 'api graphql') {
      const number = Number(args.find(arg => arg.startsWith('number=')).slice('number='.length));
      const pull = this.pulls.find(entry => entry.number === number) || null;
      const left = this.answers[number];
      if (left && left.length) pull.mergeable = left.length > 1 ? left.shift() : left[0];
      // Only what the question names comes back, as on GitHub.
      const asked = new Set(args.find(arg => arg.startsWith('query=')).match(/\w+/g));
      return say({ data: { repository: { pullRequest: pull && Object.fromEntries(Object.entries(pull).filter(([field]) => asked.has(field))) } } });
    }
    if (verb === 'pr close') {
      this.writers.push(options.env && options.env.GH_TOKEN);
      const pull = this.pulls.find(entry => entry.number === Number(args[2]));
      pull.state = 'CLOSED';
      this.log.push(['close', pull.number, flag('--comment')]);
      return say('');
    }
    if (verb === 'pr create') {
      this.writers.push(options.env && options.env.GH_TOKEN);
      assert.equal(this.openTimings().length, 0, 'never a second open timing pull request');
      const number = 100 + this.pulls.length;
      this.pulls.push(own({ number, mergeable: 'MERGEABLE', headRefName: flag('--head'), title: flag('--title'), body: flag('--body') }));
      this.log.push(['open', number, flag('--head')]);
      return say(`https://github.com/example/repo/pull/${number}\n`);
    }
    throw new Error(`unexpected gh ${args.join(' ')}`);
  }
  openTimings() { return this.pulls.filter(pull => pull.state === 'OPEN' && pull.headRefName.startsWith(PREFIX)); }
  did() { return this.log.map(([what, number]) => `${what} ${number}`); }
}

// One --open-pr run against `github`. Without `fixture` no git command may run; `git` starts each one.
function run(github, { fixture = null, wait = () => {}, now = NOW, git: start = spawnSync } = {}) {
  const said = [];
  const errors = [];
  const invoke = (program, args, options) => {
    if (program === 'gh') return github.gh(args, options);
    if (!fixture) throw new Error(`nothing may be written here: git ${args.join(' ')}`);
    if (args[0] === 'push') { github.on('push', github); const failed = github.fail('push', args, github); if (failed) return { status: 1, stdout: '', stderr: failed }; github.log.push(['push', args.at(-1)]); }
    return start(program, args, options);
  };
  const { main } = loadWithCommands('refresh-shard-timings.cjs', ['main'], invoke, fixture ? fixture.root : os.tmpdir());
  const code = main([...(fixture ? ['--repo-root', fixture.repo] : []), '--open-pr'], { now, wait: seconds => { github.waits.push(seconds); wait(); }, out: { write: text => said.push(text) }, err: { write: text => errors.push(text) } });
  return { code, said: said.join(''), errors: errors.join('') };
}

let shared;
function repository() {
  if (shared) return shared;
  shared = fetchFixture({ foreignRef: false });
  writeTestConfig(shared.upstream);
  fs.mkdirSync(path.join(shared.upstream, 'repo', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(shared.upstream, 'repo', 'tests', 'a.test.cjs'), '');
  git(shared.upstream, ['reset', '--quiet', '--soft', 'origin/main']);
  git(shared.upstream, ['add', '--all']);
  git(shared.upstream, ['commit', '-m', 'tests']);
  git(shared.upstream, ['push', 'origin', 'HEAD:main']);
  return shared;
}
const removeRepository = () => { if (shared) fs.rmSync(shared.root, { recursive: true, force: true }); };
const onOrigin = (fixture, sha) => git(fixture.repo, ['ls-remote', '--heads', 'origin', `refs/heads/${PREFIX}${sha.slice(0, 7)}*`]).split(/\r?\n/).filter(Boolean).map(line => line.split('refs/heads/')[1]).sort();


// One break-list case: `runs` runs of the same measured run, on GitHub as `options` describes it (a function
// gets the branch name). It answers with the exit codes, what was closed and opened, what is open after, this
// case's branches on GitHub (RUN is its first name), whether this computer kept a worktree, and all that the
// runs and their closing comments said.
let cases = 0;
const acts = (options, { before = () => {}, runs = 1 } = {}) => () => {
  const headSha = (0xabc0000 + (cases += 1)).toString(16).padEnd(40, '0');
  const name = `${PREFIX}${headSha.slice(0, 7)}`;
  before(name);
  const fixture = repository();
  const github = new FakeGitHub({ ...(typeof options === 'function' ? options(name) : options), headSha });
  const all = Array.from({ length: runs }, () => run(github, { fixture }));
  const kept = git(fixture.repo, ['worktree', 'list']).includes(name) ? 'yes' : 'no';
  const comments = github.log.filter(([what]) => what === 'close').map(entry => entry[2]).join('\n');
  return `${all.map(one => one.code).join(',')} did: ${github.did().filter(step => !step.startsWith('push')).join(', ') || 'nothing'}; open: ${github.openTimings().map(pull => pull.headRefName.replace(name, 'RUN')).join(', ') || 'none'}; on GitHub: ${onOrigin(fixture, headSha).map(branch => branch.replace(name, 'RUN')).join(', ') || 'none'}; kept here: ${kept}; ${all.map(one => one.said + one.errors).join('')}${comments}`;
};
// main's test config with every test timed, so no refresh is due, for one case.
const timed = answer => () => {
  const { upstream } = repository();
  writeTestConfig(upstream, { durations_seconds: Object.fromEntries(shards.SYSTEMS.map(system => [system, Object.fromEntries(shards.discoverTestFiles(upstream).map(file => [file, 5]))])) });
  git(upstream, ['commit', '--quiet', '-am', 'timed']);
  git(upstream, ['push', 'origin', 'HEAD:main']);
  try { return answer(); } finally {
    git(upstream, ['revert', '--no-edit', 'HEAD']);
    git(upstream, ['push', 'origin', 'HEAD:main']);
  }
};
// `change` happens on GitHub at the `nth` time the run gives this command.
const at = (verb, change, nth = 1) => { let seen = 0; return (called, github) => { if (called === verb && ++seen === nth) change(github); }; };

module.exports = Object.freeze({ FILE, FakeGitHub, ME, PREFIX, TITLE, acts, at, commits, files, onOrigin, other, own, person, removeRepository, repository, run, timed, train });
