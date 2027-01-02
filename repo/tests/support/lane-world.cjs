'use strict';

// A programme on a fake GitHub with a scratch store, driven through the real `programme.cjs` commands, for the tests that
// ask how many lanes are in use, whose they are and which task is next (programme-lane-owner.test.cjs,
// programme-queue-debt.test.cjs). Only what a pass writes (pass) and what the owner's pages say (change) is written by hand.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../../skills/github-program-reconciler/scripts/programme.cjs');
const { cycleText } = require('../../../skills/github-program-reconciler/scripts/programme-lane-cycles.cjs');
const cache = require('../../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { inUse } = require('./lane-work.cjs');
const { PARALLEL_JOBS_READERS_SINCE } = require('../../../skills/github-program-reconciler/scripts/programme-readers.cjs');
const { FakeGitHub } = require('../toolkit-programme-fake-github.cjs');
const { openPr } = require('./board-facts.cjs');
const { laneSettingsHome } = require('./lane-settings.cjs');

const REPOSITORY = 'acme/app';
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
// The head of pull request `number` after its `turn`-th change.
const head = (number, turn = 1) => `${number}${turn}`.padEnd(40, 'a');
const GREEN = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-12-17T00:00:00Z', databaseId: 1,
  checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false }];
const contextsOf = checks => (checks === 'RUNNING' ? GREEN.map(check => ({ ...check, status: 'IN_PROGRESS', conclusion: null, completedAt: null })) : checks === 'RED' ? GREEN.map(check => ({ ...check, conclusion: 'FAILURE' })) : ['NOT_STARTED', 'NONE'].includes(checks) ? [] : GREEN);
const VERSION = 'repo/contracts/toolkit-local-bridge/version.json';
// A pinned model, read from the route registry.
const ROUTE_MODEL = require('../../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.BUILDER.model;

const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-world-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

class LaneWorld {
  // `tasks` are the open tasks under parent #421, in queue order from 1.
  constructor({ tasks }) {
    this.tasks = tasks;
    this.github = new FakeGitHub({ repository: REPOSITORY, store: 'acme/state-store' });
    const outcomes = tasks.map((issue, i) => ({ issue, class: 'COMMITTED', parent: 421, order: i + 1 }));
    this.binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository: REPOSITORY, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
      store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${REPOSITORY}/` }, required_checks: ['validate'], min_toolkit: PARALLEL_JOBS_READERS_SINCE, task_prs: { auto_merge: 'after-gates', ask_owner: [{ words: 'the shop\'s prices', paths: ['prices/**'] }] } });
    this.github.addIssue(421, { body: '## CURRENT\n' });
    for (const { issue } of outcomes) this.github.addIssue(issue, { parent: 421 });
    this.store = new state.StateStore({ transport: this.github, store: this.binding.store, now: () => this.now(), toolkitVersion: '9.9.9', readers: true });
    this.store.write('parent', 421, state.claimDocument(state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes }), controller, {}), { sha: null, previous: null });
    for (const outcome of outcomes) this.store.write('child', outcome.issue, { ...state.newChild({ repository: REPOSITORY, outcome }), lifecycle: 'ACTIVE' }, { sha: null, previous: null });
    this.lanesDir = tmp();
    this.attentionDir = tmp();
    this.returns = 0;
    this.pushes = new Map(); // When each pull request was last pushed to.
    this.checking = new Set(); // The pull requests whose checks run, so each holds a lane with no gate at work on it.
    this.reviewedWell = new Set(); // Those a review passed.
    this.lanes(9);
  }

  now() { return new Date(this.github.clock).toISOString(); }
  // This computer's lane cap.
  lanes(live) { this.live = live; this.lanesHome = laneSettingsHome({ repository: REPOSITORY, directory: this.lanesDir, live, repositoryId: 'lane-world' }); }
  parent() { return this.store.read('parent', 421).doc; }
  child(issue) { return this.store.read('child', issue).doc; }
  docs() { return new Map(this.tasks.map(issue => [issue, this.child(issue)])); }
  board(docs) { return new state.BoardFactsReader({ store: this.store, now: this.now() }).facts(this.parent(), docs); }

  // What a command runs with, its output to `write`. `environment` is the chat's own: none unless a test sets it.
  deps(write = () => {}) {
    return { transport: this.github, binding: this.binding, originUrl: 'https://github.com/acme/app.git', settingsHome: this.lanesHome, repoRoot: tmp(), toolkitVersion: '9.9.9', lockFile: path.join(tmp(), 'pass.lock'),
      attentionDir: this.attentionDir, sessionsDir: tmp(), environment: this.environment || {}, localAppData: this.localAppData || tmp(), now: () => this.now(), orderClock: () => this.github.clock, stdout: { write }, stderr: { write: () => {} } };
  }

  // One command, a minute after the last: { result, error }.
  run(command, ...extra) {
    this.github.clock += 60000;
    let output = '';
    const deps = this.deps(text => { output += text; });
    const as = /^(show|attention|refresh)\b/.test(command) ? [] : ['--session', controller.session, '--controller'];
    try {
      cli.main([...command.split(' '), ...extra, ...as, '--json'], deps);
      return { result: JSON.parse(output.split(/\n(?=\{)/).at(-1)), error: null };
    } catch (error) { return { result: null, error }; }
  }
  ok(command, ...extra) {
    const { result, error } = this.run(command, ...extra);
    assert.equal(error, null, `${command}: ${error?.message}`);
    return result;
  }

  // A ready pull request holds its own task's next build, so a new build starts while the checks of its task's passed ones run again.
  #start(issue, role, fix, run) {
    const open = role === 'G1' && !fix ? [...this.github.prs].filter(([number, pr]) => this.reviewedWell.has(number) && !pr.merged && pr.body.includes(`Refs #${issue}`)).map(([, pr]) => pr) : [];
    const were = open.map(pr => pr.contexts);
    for (const pr of open) pr.contexts = contextsOf('RUNNING');
    const done = run();
    open.forEach((pr, at) => { pr.contexts = were[at]; });
    return done;
  }
  // A start. `over` replaces the gate at work (a review of a returned build, a successor), `fix` is the pull request of a
  // fix round, and `queue` answers the queue order: the owner's record unless the test is about that order.
  start(issue, role, id, { over = false, fix = null, slice = null, queue = ['--queue-skip', 'INT-TEST-1'] } = {}) {
    return this.#start(issue, role, fix, () => this.run(`assign --issue ${issue} --role ${role} --assignment ${id}${slice ? ` --slice ${slice}` : ''}${fix ? ` --for-pr ${fix}` : ''}`, ...(over ? ['--supersede', '--reason', 'goes on'] : []), ...queue));
  }
  gate(issue, role, id, options) { const { error } = this.start(issue, role, id, options); assert.equal(error, null, `${id} on #${issue}: ${error?.message}`); }
  // The next gate over an accepted one.
  reopen(issue, role, id, { fix = null, queue = ['--queue-skip', 'INT-TEST-1'] } = {}) { return this.#start(issue, role, fix, () => this.run(`reopen --issue ${issue} --role ${role} --assignment ${id}${fix ? ` --for-pr ${fix}` : ''}`, '--reason', 'next', ...queue)); }
  reopened(issue, role, id, options) { const { error } = this.reopen(issue, role, id, options); assert.equal(error, null, `${id} on #${issue}: ${error?.message}`); }
  // The chat of a gate, as the controller records its launch.
  launched(issue, id) { this.ok(`gate-session --issue ${issue} --assignment ${id} --host codex-app --host-session chat-${id}`); }
  // A gate's return at head `at`: its return ID.
  back(issue, id, at) { this.returns += 1; this.ok(`return --issue ${issue} --record ret-${this.returns} --assignment ${id} --at-head ${at}`); return `ret-${this.returns}`; }

  // The pull request on GitHub after its `turn`-th change, naming the tasks `names`.
  pr(number, names, turn = 1) {
    const entry = this.github.prs.get(number);
    if (entry) Object.assign(entry, { head: head(number, turn), rollupOid: head(number, turn), committedAt: this.now() });
    else this.github.addPr(number, { head: head(number, turn), contexts: GREEN, branch: `task/${number}`, body: [...names.map(issue => `Refs #${issue}`), 'UAT: NOT_REQUIRED (tests cover it)'].join('\n') });
    this.github.commitPulls.set(head(number, turn), [number]);
    this.pushes.set(number, this.now());
  }
  merged(number) { Object.assign(this.github.prs.get(number), { merged: true, state: 'MERGED', mergedAt: this.now() }); }
  // What a pass writes on a task: the pull request it tracks with its checks green, the ones its page lists, the heads it saw
  // and what it read of each open one, with `reads` (Map: number -> facts) in place of green (running for one in `checking`) and free to merge.
  // GitHub then says the same of each, for the commands that read it themselves (onGitHub).
  pass(issue, number, others = [], reads = new Map()) {
    const seen = new Map([number, ...others].map(n => [n, this.onGitHub(n, { ...(this.checking.has(n) ? { checks: 'RUNNING' } : {}), ...reads.get(n) })]));
    const listed = [number, ...others].map(n => ({ n, on: this.github.prs.get(n) }));
    const [first] = listed;
    this.change(issue, doc => {
      doc.pr = { ...doc.pr, number, state: first.on.merged ? 'MERGED' : 'OPEN', head: first.on.head, checks: { state: 'GREEN', at_head: first.on.head, required_total: 1, required_passed: 1 } };
      doc.prs = listed.map(({ n, on }) => ({ number: n, state: on.merged ? 'MERGED' : 'OPEN', merge_sha: null }));
      const kept = (doc.private.pr_heads || []).filter(entry => !listed.some(({ on }) => on.head === entry.head));
      doc.private = { ...doc.private, open_prs: listed.filter(({ on }) => !on.merged).map(({ n, on }) => openPr(n, on.head, { pushed: this.pushes.get(n), opened: on.createdAt, ...seen.get(n) })), pr_heads: [...kept, ...listed.map(({ n, on }) => ({ pr: n, head: on.head }))] };
      return doc;
    });
  }
  // What GitHub says of pull request `number` so that a pass reads `facts` of it (programme-open-prs.cjs): green, up to date and nobody's
  // OK awaited unless they say otherwise. An open train that holds it is a pull request of its own, its members' table grown by it; it
  // waits for the owner as its member does. Returns the facts, the train's last push named.
  onGitHub(number, facts = {}) {
    const { checks = 'GREEN', since = null, draft = false, conflict = false, behind = false, owner = false, missing = null, train = null } = facts;
    const pr = this.github.prs.get(number), GITHUB = { true: 'CONFLICTING', false: 'MERGEABLE', null: 'UNKNOWN' };
    Object.assign(pr, { contexts: contextsOf(checks), hasNextPage: checks === 'UNREAD', isDraft: draft, mergeable: GITHUB[conflict], mergeState: conflict === null ? 'UNKNOWN' : conflict ? 'DIRTY' : behind ? 'BEHIND' : 'CLEAN',
      files: [...(owner || train?.owner ? ['prices/list.txt'] : []), ...(missing === 'version' ? [VERSION] : [])], ...(since ? { committedAt: since } : {}) });
    if (!train) return facts;
    const now = this.github.prs.get(train.pr) || {}, members = [...(now.members || []).filter(row => row.number !== number), { number, head: pr.head }];
    if (!this.github.prs.has(train.pr)) this.github.addPr(train.pr, { head: head(train.pr), branch: `toolkit-train/${train.pr}`, committedAt: train.pushed ?? this.now() });
    Object.assign(this.github.prs.get(train.pr), { members, contexts: contextsOf(train.checks), hasNextPage: train.checks === 'UNREAD',
      body: ['## Merge train', '', '| Member | Reviewed head | Tier |', '|---|---|---|', ...members.map(row => `| #${row.number} | \`${row.head}\` | NORMAL |`), '', 'UAT: NOT_REQUIRED (tests cover it)'].join('\n') });
    return { ...facts, train: { ...train, pushed: this.github.prs.get(train.pr).committedAt } };
  }
  // GitHub answers no read that matches `pattern`: by default the open list with its landings.
  unread(pattern = /toolkitMarker/) { this.github.intercept(call => (pattern.test(JSON.stringify(call.body ?? '')) ? { status: 502, json: { message: 'Bad gateway' } } : undefined)); }
  change(issue, change) { this.store.mutate('child', issue, { writer: controller, parentDoc: this.parent(), change }); }

  // Task `issue`'s build of pull request `number`, returned at its head. `fresh` false: its builder is at work already.
  // `seen` false: no pass has seen that head. `tracks` is what the pass tracks and `others` what else its page lists.
  built(issue, number, { names = [issue], others = [], tracks = number, seen = true, fresh = true } = {}) {
    if (fresh) this.gate(issue, 'G1', `g1-${number}`);
    this.pr(number, names);
    this.back(issue, `g1-${number}`, head(number));
    if (seen) this.pass(issue, tracks, others);
  }
  // What a review of pull request `number` posts there.
  verdict(number, word) { this.github.addComment(number, { body: `Toolkit-G2: ${word} ${head(number)} tier=NORMAL\nRoute: host-verified ${ROUTE_MODEL}/xhigh pin=owner-claude/opus${word === 'PASS' ? '\nLows: 0\nMediums: 0' : ''}`, association: 'OWNER' }); }
  // Its review, posted and taken in: a FAIL sends the build back.
  reviewed(issue, number, word) {
    this.gate(issue, 'G2', `g2-${number}`, { over: true });
    if (word === 'PASS') this.reviewedWell.add(number);
    this.verdict(number, word);
    this.ok(`return --issue ${issue} --consume ${this.back(issue, `g2-${number}`, head(number))} --verdict ${word === 'PASS' ? 'ACCEPT' : 'REOPEN'}`);
  }
  passed(issue, number) { this.reviewed(issue, number, 'PASS'); }

  // The lanes in use, as the refusal at the cap names them, with no word that a lane's checks run.
  cycles() { const docs = this.docs(); return state.liveCycles(this.parent(), docs, this.board(docs)).map(cycle => cycleText(cycle).replace(' (checks running)', '')); }
  // The task's row on the programme page: [its lanes, what it waits on].
  row(issue) {
    const cells = this.cells(issue);
    return [Number(/ · (\d+) lanes?$/.exec(cells[3])?.[1] ?? 0), cells[4]];
  }
  cells(issue) {
    const docs = this.docs();
    return state.graphRow(this.parent().outcomes.find(outcome => outcome.issue === issue), docs.get(issue), null, this.board(docs), null).text.split('|');
  }
  // The turn-end check's file: as it stands (kept), and its lanes after a whole read (cached).
  kept() { return cache.readCache(REPOSITORY, { attentionDir: this.attentionDir }); }
  cached() { const { error } = this.run('attention'); assert.equal(error, null, error?.message); const { lanes } = this.kept(); return { ...lanes, in_use: inUse(lanes) }; }
  // The lanes in use as each place that shows them counts them.
  told() { return { board: this.tasks.reduce((sum, issue) => sum + this.row(issue)[0], 0), queue: this.ok('show --queue').lanes.cycles.length, cached: this.cached().in_use }; }
}

// GitHub's answers on the commits since a reviewed head: one commit that changes `files`, the version alone by default, so the
// PASS carries. `files` null: GitHub does not answer.
const BUMP = [{ filename: VERSION, status: 'modified', patch: '@@ -1,3 +1,3 @@\n {\n-  "version": "3.282.0",\n+  "version": "3.282.1",\n   "schema": 1' }];
const CODE = [{ filename: 'src/a.cjs', status: 'modified', patch: '@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;' }];
const since = (github, from, to, files = BUMP) => github.intercept(call => {
  if (call.method !== 'GET' || !(call.path.endsWith(`/compare/${from}...${to}`) || call.path.endsWith(`/commits/${to}`))) return undefined;
  if (files === null) return { status: 502, json: { message: 'Bad gateway' } };
  return { status: 200, json: call.path.includes('/compare/') ? { status: 'ahead', total_commits: 1, commits: [{ sha: to, parents: [{ sha: from }] }] } : { sha: to, files } };
});

module.exports = { LaneWorld, REPOSITORY, head, since, VERSION, BUMP, CODE };
