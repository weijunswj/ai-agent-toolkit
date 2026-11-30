'use strict';

// A fresh repository for the governance setup tests, with offline fakes for GitHub: discovery's
// reads, the adoption writer (store and parent issue) and the proposal transport (the one setup pull
// request). Shared by the setup step tests and the adoption tests.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeGoverned, recordAbsent } = require('../toolkit-governed-fixture-support.cjs');

const scripts = path.join(__dirname, '..', '..', 'scripts');
const OWNER = 'toolkit-test-fixture';
const SLUG = `${OWNER}/fresh`;
const STORE = `${OWNER}/TRANSPORT-fresh`;
const SESSION = 'session-adopt';

// A fresh repository: a github.com origin, no governed rules, no programme file, nothing merged.
function fixture(t, { agents = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-adopt-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const repo = makeGoverned(path.join(root, 'fresh'), 'fresh', { home });
  fs.rmSync(path.join(repo, 'AGENTS.md'));
  fs.rmSync(path.join(repo, '.github', 'toolkit-programme.json'));
  if (agents !== null) fs.writeFileSync(path.join(repo, 'AGENTS.md'), agents);
  const registryPath = path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  recordAbsent(repo, { registryPath });
  return { repo, registryOptions: { registryPath, testOnly: true } };
}

// GitHub as discovery reads it and the adoption writer changes it.
// `protectedChecks` are the check names a ruleset already requires on the default branch.
function fakeGitHub({ repos = {}, issues = [], failIssue = false, protectedChecks = [] } = {}) {
  const calls = [];
  const world = { repos: { ...repos }, issues: [...issues], nextIssue: 7 };
  const get = (endpoint) => {
    const url = endpoint.split('?')[0];
    if (url === `repos/${SLUG}/issues`) return { ok: true, value: world.issues };
    if (url === 'user/repos') return { ok: true, value: Object.keys(world.repos).map(full => ({ name: full.split('/')[1], owner: { login: OWNER } })) };
    if (url === `repos/${SLUG}`) return { ok: true, value: { default_branch: 'main' } };
    if (url === `repos/${SLUG}/rules/branches/main`) return { ok: true, value: protectedChecks.length ? [{ type: 'required_status_checks', parameters: { required_status_checks: protectedChecks.map(context => ({ context })) } }] : [] };
    if (url === `repos/${SLUG}/branches/main/protection/required_status_checks`) return { ok: false, reason: 'not-found' };
    if (url === `repos/${SLUG}/rulesets`) return { ok: true, value: [] };
    const store = /^repos\/([^/]+\/[^/]+?)(\/contents\/.*)?$/.exec(url);
    if (store && world.repos[store[1]]) {
      const entry = world.repos[store[1]];
      if (!store[2]) return { ok: true, value: { private: entry.private, owner: { login: OWNER } } };
      if (store[2] === '/contents/') return { ok: true, value: entry.dirs.map(name => ({ type: 'dir', name })) };
      return { ok: false, reason: 'not-found' };
    }
    return { ok: false, reason: 'not-found' };
  };
  const writer = {
    get: endpoint => get(endpoint),
    createPrivateRepository(owner, name) { calls.push(['create', `${owner}/${name}`]); world.repos[`${owner}/${name}`] = { private: true, dirs: [] }; return { ok: true, value: {} }; },
    putFile(repository, file) { calls.push(['put', repository, file]); world.repos[repository].dirs.push(file.split('/')[0]); return { ok: true, value: {} }; },
    createIssue(repository, title) {
      calls.push(['issue', repository, title]);
      if (failIssue) return { ok: false, reason: 'gh-request-failed' };
      const number = world.nextIssue++;
      world.issues.push({ number, title, state: 'open', labels: [] });
      return { ok: true, value: { number } };
    },
  };
  return { calls, world, discoveryGh: args => get(args[0]), writer };
}

// What the real installer renders into the turn-on's folder: every turn-on pull request must carry these.
function writePlainText(into) {
  for (const name of ['.github/plain-text.json', '.github/scripts/plain-text-check.cjs', '.github/workflows/plain-text.yml']) {
    fs.mkdirSync(path.dirname(path.join(into, name)), { recursive: true });
    fs.writeFileSync(path.join(into, name), `${name}\n`);
  }
}

const PROPOSAL = { repository: SLUG, number: 4, head: 'e'.repeat(40), url: `https://github.com/${SLUG}/pull/4`, state: 'open', answer: 'yes' };

// One run of the governance command. `answers` are the owner's replies in their own terminal, one
// per prompt. `opened` is what GitHub lists as open governance pull requests when the run starts.
// `realPlainText` runs the real plain-text installer instead of the fixture's.
async function run(ctx, argv, github, { answers = [], interactive = false, plainTextFails = false, opened = [], cloudFiles = () => ({ files: {}, warning: null }), realPlainText = false, environment = { TOOLKIT_HOST_SESSION: SESSION } } = {}) {
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  let out = ''; let err = '';
  const published = [];
  let open = opened;
  const proposal = PROPOSAL;
  const plainText = [];
  const cloud = [];
  const cli = new ToolkitGovernanceCli({
    stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } },
    cwd: ctx.repo, interactive, registryOptions: ctx.registryOptions,
    ask: async () => answers.shift() ?? '',
    refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null,
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), environment,
    discoveryGh: github.discoveryGh, adoptionWriter: github.writer,
    ...(realPlainText ? {} : { plainTextInstaller: (root, into) => { if (plainTextFails) throw Object.assign(new Error('The plain-text check could not be installed.'), { code: 'FIXTURE' }); plainText.push(root); writePlainText(into); } }),
    proposalTransport: { list: () => open, publish: (repository, binding, files) => { published.push({ binding, files }); open = [{ ...proposal, answer: binding.governance === 'disabled' ? 'no' : 'yes' }]; return open[0]; }, read: () => open[0] || proposal },
    cloudWorkflows: (cwd, options) => { cloud.push(options); return cloudFiles(cwd, options); },
  });
  const code = await cli.main(argv);
  return { code, out, err, published, plainText, cloud };
}

module.exports = Object.freeze({ OWNER, SLUG, STORE, SESSION, PROPOSAL, fixture, fakeGitHub, writePlainText, run });
