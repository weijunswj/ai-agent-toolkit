'use strict';

// One programme for the stale-finding tests (#1808 rows 281 to 284): tasks #30 and #31 under parent #421 on a fake
// GitHub and a scratch store, driven by the real commands and refresh passes. `minToolkit` is what the binding lets run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../../..');
const SCRIPTS = path.join(ROOT, 'skills/github-program-reconciler/scripts');
const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
const cli = require(path.join(SCRIPTS, 'programme.cjs'));
const { FakeGitHub } = require('../toolkit-programme-fake-github.cjs');
const { laneSettingsHome } = require('./lane-settings.cjs');

const REPOSITORY = 'acme/app';
const TASK = 30;
// Past every readers gate, and just below the one these keys wait for.
const READY = '9.9.9';
const BELOW = '3.343.0';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
// Told apart by the first seven characters too, as a page shows them.
const sha = n => n.toString(16).padStart(7, 'a').padEnd(40, 'a');
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] 1. One\n- [ ] 2. Two\n- [ ] 3. Three\n\nNearest child: none, a new area.\n';
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-findings-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

function fixture({ minToolkit = READY, page = PAGE, tasks = [TASK, 31] } = {}) {
  const github = new FakeGitHub({ repository: REPOSITORY, store: 'acme/state-store' });
  github.clock = Date.parse('2026-12-20T00:00:00Z');
  const outcomes = tasks.map((issue, i) => ({ issue, class: 'COMMITTED', parent: 421, order: i + 1 }));
  const binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository: REPOSITORY, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${REPOSITORY}/` }, required_checks: ['validate'], min_toolkit: minToolkit });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const { issue } of outcomes) github.addIssue(issue, { parent: 421, body: page });
  const now = () => new Date(github.clock).toISOString();
  // What a test makes fail: (method, endpoint, body) => true for a request GitHub answers with 502.
  const fx = { github, binding, output: '', fails: () => false, now };
  const transport = Object.create(github);
  transport.request = (method, endpoint, body, options) => (fx.fails(method, endpoint, body) ? { status: 502, json: null } : github.request(method, endpoint, body, options));
  const store = state.openStore({ transport, binding, now, toolkitVersion: '9.9.9' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes }), controller, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, { ...state.newChild({ repository: REPOSITORY, outcome }), lifecycle: 'ACTIVE' }, { sha: null, previous: null });
  const home = laneSettingsHome({ repository: REPOSITORY, directory: tmp(), live: 9, repositoryId: 'stale-findings' });
  const attentionDir = tmp(), sessionsDir = tmp();
  fx.store = store;
  fx.parent = () => store.read('parent', 421).doc;
  fx.child = (issue = TASK) => store.read('child', issue).doc;
  fx.job = name => fx.child().private.jobs.find(job => job.name === name);
  fx.deps = () => ({ transport, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: home, repoRoot: tmp(), toolkitVersion: '9.9.9', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir, sessionsDir, environment: {}, decisionHistory: { main: () => 0 }, localAppData: tmp(), now, orderClock: () => github.clock, stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  // What a command prints.
  fx.prints = (command, ...extra) => { fx.output = ''; cli.main([...command.split(' '), ...extra], fx.deps()); return fx.output; };
  // A controller command, a minute after the last thing that happened.
  fx.ok = (command, ...extra) => {
    fx.later(MINUTE);
    fx.prints(command, ...extra, '--session', controller.session, '--controller', '--json');
    return JSON.parse(fx.output.split(/\n(?=\{)/).at(-1));
  };
  fx.later = ms => { github.clock += ms; };
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport, repository: REPOSITORY }), mutator: new state.GitHubMutator({ transport, repository: REPOSITORY }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '9.9.9', refreshFacts: true, now }).run({ apply: true });
  fx.entry = (code, issue = TASK) => (fx.parent().attention || []).find(entry => entry.code === code && entry.issue === issue) || null;
  fx.open = (code, issue = TASK) => { const entry = fx.entry(code, issue); return entry && ['new', 'acknowledged'].includes(entry.state) ? entry : null; };
  fx.raised = (code, issue = TASK) => { fx.later(MINUTE); const report = fx.pass(); assert.deepEqual(report.errors || [], []); return fx.open(code, issue); };
  fx.patch = (change, issue = TASK) => store.mutate('child', issue, { writer: controller, parentDoc: fx.parent(), change: doc => { change(doc); return doc; } });
  // The controller sets the task's own next step a minute later.
  fx.step = text => { fx.later(MINUTE); fx.patch(doc => { doc.next_action = text; }); };
  fx.openPr = (number, body = `Refs #${TASK}`, extra = {}) => { fx.later(MINUTE); github.addPr(number, { head: sha(number), body, branch: `task/${number}`, createdAt: now(), ...extra }); };
  fx.merge = (number, extra = {}) => { fx.later(MINUTE); Object.assign(github.prs.get(number), { merged: true, state: 'MERGED', mergedAt: now(), ...extra }); };
  fx.verdict = (number, word, head = sha(number), extra = {}) => { fx.later(MINUTE); return github.addComment(number, { body: `Toolkit-G2: ${word} ${head} tier=NORMAL\nRoute: host-verified`, createdAt: now(), ...extra }); };
  // An assignment with its chat recorded, on slice `slice` or the task's own job.
  fx.gate = (id, role, slice = null, supersede = false) => {
    fx.ok(`assign --issue ${TASK} --role ${role} --assignment ${id}${slice ? ` --slice ${slice}` : ''}${supersede ? ' --supersede --reason its-review' : ''}`);
    fx.ok(`gate-session --issue ${TASK} --assignment ${id} --host codex-app --host-session chat-${id}`);
  };
  fx.close = id => fx.ok(`gate-session --issue ${TASK} --assignment ${id} --closed`);
  fx.returned = (id, number) => fx.ok(`return --issue ${TASK} --record ret-${id} --assignment ${id} --at-head ${sha(number)}`);
  return fx;
}

const HEAD = sha(60);
// The review of slice `api` passed, its chat closed and its pull request merged, and nobody recorded its return.
function landed({ slice = 'api', word = 'PASS', merge = true, close = true, verdict = {}, head = HEAD, ...options } = {}) {
  const fx = fixture(options);
  fx.openPr(60);
  fx.pass();
  fx.gate('g1-a', 'G1', slice);
  fx.returned('g1-a', 60);
  fx.close('g1-a');
  // The builder's return waits for its review, as every one does.
  fx.gate('g2-a', 'G2', slice, true);
  if (word) fx.verdict(60, word, head, verdict);
  if (close) fx.close('g2-a');
  if (merge) fx.merge(60);
  fx.holder = () => (slice ? fx.job(slice) : { ...fx.child(), history: fx.child().private.gate_history });
  // One pass a minute later: the gate's state, and why it was left when a finding says so.
  fx.after = () => { fx.later(MINUTE); fx.report = fx.pass(); return [fx.holder().gate.state, fx.open('GATE_LEFT_OPEN')?.diagnostics.why ?? null]; };
  // Whether that pass left the gate, the finding's reason or none, as one line.
  fx.left = () => fx.after().map(part => part ?? '-').join(' ');
  return fx;
}

module.exports = { BELOW, HEAD, HOUR, MINUTE, READY, ROOT, SCRIPTS, TASK, controller, fixture, landed, sha, state };
