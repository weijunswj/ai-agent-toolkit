'use strict';

// The cloud jobs contract (App shape): each row's tokens name which of the governance App's
// permissions they take, at the App's level unless marked read-only, and the lines
// the governance check (toolkit-governance.cjs check) prints. The App's permission list, its display names and its levels
// exist once, in toolkit-governance-app.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const jobs = () => require(path.join(ROOT, 'repo/scripts/toolkit-cloud-jobs.cjs'));
const governanceApp = () => require(path.join(ROOT, 'repo/scripts/toolkit-governance-app.cjs'));
const contract = () => structuredClone(jobs().readCloudJobsContract({ root: ROOT }));
const OWNER = 'repo/scripts/toolkit-governance-app.cjs';

test('contract: the programme sweep row has two narrow tokens and no personal token', () => {
  const source = contract();
  assert.deepEqual(Object.keys(source), ['schema', 'never_granted', 'jobs']);
  assert.deepEqual(source.never_granted, ['administration', 'secrets', 'workflows', 'account']);
  const row = source.jobs.find(job => job.id === 'programme-sweep');
  assert.deepEqual(row.tokens, [
    { name: 'governed', repository: 'governed_repository', takes: ['contents', 'issues', 'pull_requests', 'checks', 'statuses', 'actions'], read_only: ['contents'] },
    { name: 'store', repository: 'evidence_store', takes: ['contents', 'issues', 'pull_requests'] },
  ]);
  assert.deepEqual(jobs().tokenPermissions(row.tokens[0]), { contents: 'read', issues: 'write', pull_requests: 'write', checks: 'read', statuses: 'read', actions: 'read' });
  // Actions (read): the check readers need the workflow runs at a head on a private repository.
  // Issues and pull requests write let the footer cleaning edit the owner's posts in the store.
  assert.deepEqual(jobs().tokenPermissions(row.tokens[1]), { contents: 'write', issues: 'write', pull_requests: 'write' });
  assert.doesNotMatch(JSON.stringify(source), /TOOLKIT_GOVERNANCE_TOKEN|secret_name/);
});

test('L5: the sweep row names the gate that holds its hourly cron', () => {
  const row = contract().jobs.find(job => job.id === 'programme-sweep');
  assert.equal(row.schedule.workflow, '.github/workflows/toolkit-programme-sweep-gate.yml');
  assert.ok(fs.readFileSync(path.join(ROOT, row.schedule.workflow), 'utf8').includes(`- cron: '${row.schedule.cron}'`));
  // The sweep's own cron is only the nightly drift audit (once a day, refresh --full), listed as its
  // second schedule; the hourly start is the gate's.
  const own = [...fs.readFileSync(path.join(ROOT, row.workflow), 'utf8').matchAll(/- cron: '([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(own, [row.schedule.also.cron], 'the sweep itself holds only the nightly audit cron the contract lists');
  assert.deepEqual(row.schedule.also, { cadence: 'daily', cron: '23 19 * * *', runs: 'the full drift audit' });
  const lines = jobs().guideLines({ ...jobs().buildCloudJobsGuide({ root: ROOT }), held: [row.workflow, row.schedule.workflow] }, []);
  assert.ok(lines.includes('- programme-sweep: hourly (.github/workflows/toolkit-programme-sweep.yml, started by .github/workflows/toolkit-programme-sweep-gate.yml) and daily on its own schedule (the full drift audit), replaces the computer\'s toolkit-programme-sweep'), lines.join('\n'));
  // A row whose own workflow holds the cron needs no schedule workflow.
  const shard = contract().jobs.find(job => job.id === 'shard-timings');
  assert.equal(Object.hasOwn(shard.schedule, 'workflow'), false);
});

test('guide: the lines the check prints use the App\'s own names, levels and variable', () => {
  const guide = jobs().buildCloudJobsGuide({ root: ROOT });
  const lines = jobs().guideLines({ ...guide, held: guide.jobs.flatMap(job => [job.workflow, job.schedule.workflow].filter(Boolean)) }, []);
  assert.equal(lines[0], 'Cloud jobs: one governance GitHub App, variable TOOLKIT_GOVERNANCE_APP_CLIENT_ID and secret TOOLKIT_GOVERNANCE_APP_PRIVATE_KEY');
  assert.ok(lines.includes('  Governed repository token: Contents read-only, Issues read and write, Pull requests read and write, Checks read-only, Commit statuses read-only, Actions read-only'), lines.join('\n'));
  assert.ok(lines.includes('  Evidence store token: Contents read and write, Issues read and write, Pull requests read and write'), lines.join('\n'));
  assert.ok(lines.includes('Never grant: administration, secrets, workflows, account.'));
  // The same words as the setup script shows the owner, from the same helper.
  const app = governanceApp();
  assert.equal(app.permissionLabel('statuses', 'read'), 'Commit statuses read-only');
  assert.equal(app.permissionLabel('actions', 'read'), 'Actions read-only');
  assert.equal(app.permissionText(), 'Contents read and write, Issues read and write, Pull requests read and write, Checks read-only, Commit statuses read-only, Actions read-only');
});

const SWEEP = '.github/workflows/toolkit-programme-sweep.yml';
const GATE = '.github/workflows/toolkit-programme-sweep-gate.yml';
const SHARDS = '.github/workflows/toolkit-shard-timings.yml';
test('red-first: a job is listed only where the repository holds its workflow files, and one a finding names says so', () => {
  const guide = jobs().buildCloudJobsGuide({ root: ROOT });
  const listed = (held, findings = []) => jobs().guideLines({ ...guide, held }, findings).filter(line => line.startsWith('- '));
  assert.deepEqual(listed([SWEEP, GATE]).map(line => line.split(':')[0]), ['- programme-sweep'], 'a repository with no shard copy is not told that one runs');
  assert.match(listed([SHARDS, GATE])[1], new RegExp('^- programme-sweep: does not run here, because .*sweep[.]yml is not on the default branch$'), 'a sweep that lacks its own file does not run');
  assert.deepEqual(listed([SWEEP]), [`- programme-sweep: does not run here, because ${GATE} is not on the default branch`], 'nor does one whose gate is missing: nothing starts it hourly');
  assert.match(listed([SWEEP, GATE], [{ message: `${GATE} is not a Toolkit copy, so nothing starts the sweep.` }])[0], /; first see what is said above of \.github\/workflows\/toolkit-programme-sweep-gate\.yml$/);
  assert.doesNotMatch(listed([SWEEP, GATE], [{ message: `${SHARDS} is a retired Toolkit file` }])[0], /first see/);
  for (const [held, said] of [[[], /None of Toolkit's scheduled jobs has its workflow files on the default branch, so none runs here\./], [null, /could not be read, so no job is listed as running here/]]) {
    const lines = jobs().guideLines({ ...guide, held }, []);
    assert.match(lines.at(-1), said);
    assert.doesNotMatch(lines.join('\n'), /token:|Never grant/);
  }
});

test('red-first: the governance check reads the held files from the fetched default branch, never the working tree', t => {
  const { execFileSync } = require('node:child_process');
  const support = require('./toolkit-governed-fixture-support.cjs');
  const { checkConformance } = require(path.join(ROOT, 'repo/scripts/toolkit-governance-conformance.cjs'));
  const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cloud-held-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const repo = support.makeGoverned(path.join(base, 'work'), 'held', { home });
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', windowsHide: true }).trim();
  const held = () => checkConformance(repo, { registryPath: path.join(home, '.ai-agent-toolkit/user-state/repository-governance.v1.json'), testOnly: true, offline: true }).cloud_jobs.held;
  assert.equal(held(), null, 'a head this checkout does not hold is not read as none');
  fs.mkdirSync(path.join(repo, '.github/workflows'), { recursive: true });
  fs.writeFileSync(path.join(repo, SWEEP), 'name: x\n');
  git('add', SWEEP);
  git('commit', '--quiet', '-m', 'one');
  support.recordMerged(repo, { home, commit: git('rev-parse', 'HEAD') });
  fs.writeFileSync(path.join(repo, GATE), 'name: y\n');
  assert.deepEqual(held(), [SWEEP], 'the working tree\'s own file is not on the default branch');
});

test('one permission list: names, display names and levels live only in the App module', () => {
  const app = governanceApp();
  const cloud = jobs();
  assert.equal(Object.hasOwn(cloud, 'PERMISSIONS'), false, 'the cloud jobs module keeps no permission map');
  assert.equal(Object.hasOwn(cloud, 'APP'), false, 'the cloud jobs module keeps no copy of the App names');
  // Every token's permissions are the App's, read from it: write only where the App has write.
  for (const job of contract().jobs) for (const token of job.tokens) {
    for (const [name, level] of Object.entries(cloud.tokenPermissions(token))) {
      assert.ok(Object.hasOwn(app.APP.permissions, name), `${job.id} ${token.name} ${name}`);
      assert.equal(level, (token.read_only || []).includes(name) ? 'read' : app.APP.permissions[name], `${job.id} ${token.name} ${name}`);
    }
  }
  // No second copy anywhere in the Toolkit's code or contracts: no "name: level" or ['name', 'level']
  // pair for an App permission, and no display-name map in either shape.
  const names = Object.keys(app.APP.permissions).join('|');
  const levelPair = new RegExp(`["']?\\b(${names})\\b["']?\\s*[:,]\\s*["'](read|write)["']`, 'g');
  const labelPair = new RegExp(`["']?\\b(${names})\\b["']?\\s*[:,]\\s*["']([A-Z][a-z]+(?: [a-z]+)?)["']`, 'g');
  const copies = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { if (!['node_modules', 'fixtures'].includes(entry.name)) walk(rel); continue; }
      if (!/\.(cjs|mjs|js|json)$/.test(entry.name) || rel === OWNER) continue;
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const pairs = [...text.matchAll(levelPair)].length;
      if (pairs >= 2 || [...text.matchAll(labelPair)].length >= 2 || /Commit statuses/.test(text)) copies.push(rel);
    }
  };
  for (const dir of ['repo/scripts', 'repo/contracts', 'skills']) walk(dir);
  assert.deepEqual(copies, [], 'the App permission list is copied outside its owner');
});

for (const [label, change] of [
  ['a never-granted permission', source => { source.jobs[0].tokens[0].takes.push('administration'); }],
  ['an unknown permission', source => { source.jobs[0].tokens[0].takes.push('deployments'); }],
  ['a level written into the row', source => { source.jobs[0].tokens[1].permissions = { contents: 'write' }; }],
  ['a permission taken twice', source => { source.jobs[0].tokens[1].takes.push('contents'); }],
  ['read-only on a permission not taken', source => { source.jobs[0].tokens[1].read_only = ['checks']; }],
  ['read-only on a permission the App only reads', source => { source.jobs[0].tokens[0].read_only.push('checks'); }],
  ['an empty read-only list', source => { source.jobs[0].tokens[1].read_only = []; }],
  ['no permissions', source => { source.jobs[0].tokens[1].takes = []; }],
  ['two tokens for one repository', source => { source.jobs[0].tokens[1].repository = 'governed_repository'; }],
  ['a copied App block', source => { source.app = { client_id_variable: 'TOOLKIT_GOVERNANCE_APP_CLIENT_ID', private_key_secret: 'TOOLKIT_GOVERNANCE_APP_PRIVATE_KEY' }; }],
  ['a personal token field', source => { source.secret_name = 'TOOLKIT_GOVERNANCE_TOKEN'; }],
  ['a duplicate row', source => { source.jobs.push(structuredClone(source.jobs[0])); }],
  ['a changed never-granted list', source => { source.never_granted.pop(); }],
  ['a schedule workflow that is the job\'s own', source => { source.jobs[0].schedule.workflow = source.jobs[0].workflow; }],
  ['a schedule workflow outside the workflows folder', source => { source.jobs[0].schedule.workflow = 'gate.yml'; }],
  ['an unknown schedule field', source => { source.jobs[0].schedule.runner = 'ubuntu'; }],
  ['a second schedule on the first one\'s cron', source => { source.jobs[0].schedule.also.cron = source.jobs[0].schedule.cron; }],
  ['a second schedule without what it runs', source => { delete source.jobs[0].schedule.also.runs; }],
  ['an unknown second schedule field', source => { source.jobs[0].schedule.also.runner = 'ubuntu'; }],
]) test(`contract: ${label} is refused`, () => {
  const source = contract();
  change(source);
  assert.throws(() => jobs().validateCloudJobsContract(source), jobs().CloudJobsContractError);
});

// The contract is Toolkit's own file: with no root given it is read from the module's own Toolkit
// folder, whatever the working folder, so the hook scope check sees the read like any other.
test('contract: with no root it reads Toolkit\'s own contract from any working folder', t => {
  const away = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cloud-jobs-cwd-'));
  const before = process.cwd();
  t.after(() => { process.chdir(before); fs.rmSync(away, { recursive: true, force: true }); });
  process.chdir(away);
  assert.deepEqual(jobs().readCloudJobsContract(), contract());
  assert.deepEqual(jobs().buildCloudJobsGuide().jobs.map(job => job.id), contract().jobs.map(job => job.id));
});
