'use strict';

// A programme whose tasks a full pass and the command line work on: state documents, pages and the fake GitHub.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('../toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-net-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// A programme with the given tasks under #421. Each task: { issue, title?, body?, state?, createdAt?, doc? }
// where `doc` changes the task's state document after it is made.
function fixture(tasks, { minToolkit = null } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const catalogue = tasks.map((task, i) => ({ issue: task.issue, class: 'COMMITTED', parent: 421, order: i + 1 }));
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
    ...(minToolkit ? { min_toolkit: minToolkit } : {}),
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const task of tasks) github.addIssue(task.issue, { parent: 421, title: task.title, body: task.body || '', state: task.state || 'open', createdAt: task.createdAt || null });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  tasks.forEach((task, i) => {
    const doc = state.newChild({ repository, outcome: catalogue[i] });
    store.write('child', task.issue, task.doc ? task.doc(doc) : doc, { sha: null, previous: null });
  });
  const fx = { github, store, binding };
  fx.parent = () => store.read('parent', 421).doc;
  fx.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  fx.run = (argv, { json = true, writer = true } = {}) => {
    fx.output = '';
    try {
      cli.main([...argv, ...(writer ? ['--session', controller.session, '--controller'] : []), ...(json ? ['--json'] : [])], fx.deps());
      return { result: json ? JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)) : fx.output, error: null };
    } catch (error) { return { result: null, error }; }
  };
  // A full pass with GitHub facts read, as a holder's refresh runs it.
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  fx.open = (code, issue) => (fx.parent().attention || []).find(entry => entry.code === code && entry.issue === issue && ['new', 'acknowledged'].includes(entry.state)) || null;
  fx.codes = issue => (fx.parent().attention || []).filter(entry => entry.issue === issue && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.code).sort();
  return fx;
}

module.exports = { controller, fixture, tmp };
