'use strict';

// Shared fixture for the merge-train tests: a scratch repository with a toy bump script, member
// branches and manifest helpers. Split across files so each stays inside its CI time budget.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const train = require('../../scripts/toolkit-merge-train.cjs');
const governance = require('../../scripts/toolkit-governance-state.cjs');
const bindingCache = require('../../scripts/toolkit-governance-binding.cjs');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'toolkit-merge-train.cjs');
const BUMP_SCRIPT = [
  "'use strict';",
  "const fs = require('node:fs');",
  "const [level, base] = process.argv.slice(2);",
  "const [major, minor, patch] = fs.readFileSync('VERSION', 'utf8').trim().split('.').map(Number);",
  "const next = level === 'major' ? [major + 1, 0, 0] : level === 'minor' ? [major, minor + 1, 0] : [major, minor, patch + 1];",
  "fs.writeFileSync('VERSION', `${next.join('.')}\\n`);",
  "fs.writeFileSync('BUMP-BASE', `${base}\\n`);",
  "const notes = 'repo/docs/changelog.d';",
  "if (fs.existsSync(notes)) for (const name of fs.readdirSync(notes)) fs.rmSync(`${notes}/${name}`);",
  '',
].join('\n');

// A live member body whose UAT line matches the fixture member's manifest line, for land's --live facts.
const MEMBER_BODY = 'Change.\n\nUAT: NOT_REQUIRED (internal)\n';

// What land's route reads of GitHub beside the train itself, in find's --live format, as the merge hold reads
// it: the signed-in account, which opened train #50, and each member's review verdict ([pr, head, tier]).
const VIEWER = 'example-builder';
const routeFacts = (trainHead, members) => ({
  viewer: VIEWER, merge_states: { 50: 'clean' },
  pulls: [{ number: 50, draft: false, user: { login: VIEWER, type: 'User' }, base: { ref: 'main' }, head: { sha: trainHead } }],
  comments: Object.fromEntries(members.map(([pr, head, tier = 'NORMAL']) => [pr, [{ body: `Toolkit-G2: PASS ${head} tier=${tier}`, user: { login: VIEWER }, author_association: 'OWNER', created_at: '2026-12-16T00:00:00Z' }]])),
});

// A branch's changelog fragment, which the train reads its release level from: a patch, or with ADDED a minor.
const notesFile = name => `repo/docs/changelog.d/${name.replaceAll('/', '-')}.md`;
const FIXED = '### Fixed\n\n- A change.\n';
const ADDED = '### Added\n\n- A feature.\n';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-train-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  git('init', '--quiet', '--initial-branch=main');
  git('remote', 'add', 'origin', 'https://github.com/example/repo.git');
  git('config', 'user.name', 'Train test');
  git('config', 'user.email', 'train@example.com');
  git('config', 'commit.gpgsign', 'false');
  write('VERSION', '1.0.0\n');
  write('a.txt', 'one\ntwo\nthree\n');
  write('scripts/bump.cjs', BUMP_SCRIPT);
  git('add', '--all');
  git('commit', '--quiet', '-m', 'base');
  const main = git('rev-parse', 'HEAD');
  // `notes` is the branch's changelog fragment (a fix unless given; null for none); `message` its commit message.
  const branch = (name, files, notes = FIXED, message = `work on ${name}`) => {
    git('switch', '--quiet', '-c', name, main);
    for (const [rel, text] of Object.entries(files)) write(rel, text);
    if (notes) write(notesFile(name), notes);
    git('add', '--all');
    git('commit', '--quiet', '-m', message);
    const head = git('rev-parse', 'HEAD');
    git('switch', '--quiet', 'main');
    return head;
  };
  const member = (pr, head, extra = {}) => ({ pr, head, g2: `G2 PASS report for ${pr}`, tier: 'NORMAL', uat: 'UAT: NOT_REQUIRED (internal)', links: [`Refs #${pr + 100}`], ...extra });
  const manifestFile = (value, name = 'manifest.json') => {
    const file = path.join(root, name);
    fs.writeFileSync(file, JSON.stringify({ repository: 'example/repo', bump_command: 'node scripts/bump.cjs {level} {base}', ...value }));
    return file;
  };
  // An isolated Toolkit home whose fresh read of the merged binding has governance enabled, so
  // merge trains are on unless a test calls governed() with other values.
  const home = path.join(root, 'home');
  const opts = { registryOptions: { userHome: home, testOnly: true } };
  const governed = (taskPrs = null, extra = {}) => mergedBinding(repo, main, opts.registryOptions, {
    schema: 'toolkit.programme-binding.v2', repository: 'example/repo', governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-EX-' }],
    store: { kind: 'github', repository: 'example/TRANSPORT-repo', branch: 'main', path: 'state/example/repo/' },
    required_checks: ['validate'], ...(taskPrs ? { task_prs: taskPrs } : {}), ...extra,
  });
  governed();
  // GitHub facts in find's --live format with no open train, for builds on main (build reads the
  // open trains first and refuses beside one).
  const noTrains = path.join(root, 'no-trains.json');
  fs.writeFileSync(noTrains, JSON.stringify({ default_branch: 'main', pulls: [] }));
  // GitHub facts for a build stacked onto `head`: our own open train #`pr` at that head, with `members`
  // ([pr, sha] pairs) on its table. find writes onto only for an open train of ours, and build stacks
  // only onto the current head of one (#1934).
  const openTrain = (head, { pr = 50, branch = 'toolkit-train/one', members = [] } = {}) => {
    const file = path.join(root, `open-train-${pr}-${String(head).slice(0, 12)}.json`);
    const table = members.map(([number, sha]) => `| #${number} | \`${sha}\` | NORMAL | x |\n`).join('');
    fs.writeFileSync(file, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls: [{ number: pr, draft: false, user: { login: 'example-builder', type: 'User' },
      base: { ref: 'main' }, head: { ref: branch, sha: head, repo: { full_name: 'example/repo' } }, body: `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${table}` }] }));
    return file;
  };
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, '--json'], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
  return { root, repo, git, write, main, branch, member, manifestFile, cli, opts, governed, noTrains, openTrain };
}

// Writes this computer's fresh read of the binding merged on the default branch (null: none merged).
function mergedBinding(repo, main, registryOptions, value) {
  const identity = governance.readIdentity(repo);
  const text = value === null ? null : JSON.stringify(value);
  const file = bindingCache.cacheFileFor(governance.userStateDirectory(registryOptions), identity.repository_id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    schema: bindingCache.CACHE_SCHEMA, repository_id: identity.repository_id, remote: identity.remote.canonical,
    default_branch: 'main', commit: main, fetched_at: new Date().toISOString(),
    status: text === null ? 'absent' : 'present',
    bytes_sha256: text === null ? null : crypto.createHash('sha256').update(text, 'utf8').digest('hex'),
    text, problem: null,
  }));
}

function built(f, members, extra = {}) {
  const out = path.join(f.root, 'boarded.json');
  const result = train.run(['build', '--manifest', f.manifestFile({ members, ...extra }), '--branch', 'toolkit-train/one', '--main', 'main', '--live', f.noTrains, '--out', out], f.repo, f.opts);
  // `open`: GitHub facts with this train open as #50 at its head, ours, for a build stacked onto it.
  const open = result.ok ? f.openTrain(result.head, { members: members.map(member => [member.pr, member.head]) }) : null;
  return { result, out, open, boarded: JSON.parse(fs.readFileSync(out, 'utf8')) };
}

module.exports = { ADDED, FIXED, fixture, built, MEMBER_BODY, notesFile, routeFacts };
