'use strict';

// A programme board on the GitHub stand-in, drawn once by a full pass, and one way to run a command on it: what the tests
// of a write's own drawing (programme-row-paint.test.cjs) and of its GitHub calls (programme-joined-reads.test.cjs) share.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../../skills/github-program-reconciler/scripts/programme.cjs');
const { FakeGitHub } = require('../toolkit-programme-fake-github.cjs');
const { laneSettingsHome } = require('./lane-settings.cjs');

const PARENT = 421;
const LIVE = 423;
const TASK = 424;
const LANE = 425;
const VERSION = '3.9.0';
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const lane = { session: 'lane-1', prefix: 'INT-TK422-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-paint-')); temps.push(dir); return dir; };
const removeTemps = () => { for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); };

// A board drawn once by a full pass: #423 under a live G1 gate, #424 queued, #425 delegated to a lane,
// `quiet` more queued tasks from #500 on (a larger board), and with `rows` two DONE WHEN rows on the page of #424.
function fixture({ quiet = 0, rows = false } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const catalogue = [
    { issue: LIVE, class: 'COMMITTED', parent: PARENT, order: 1 },
    { issue: TASK, class: 'COMMITTED', parent: PARENT, order: 2 },
    { issue: LANE, class: 'COMMITTED', parent: PARENT, order: 3, owner_prefix: lane.prefix },
    ...Array.from({ length: quiet }, (_, at) => ({ issue: 500 + at, class: 'COMMITTED', parent: PARENT, order: 4 + at })),
  ];
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: PARENT, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  github.addIssue(PARENT, { body: '## CURRENT\n' });
  for (const outcome of catalogue) github.addIssue(outcome.issue, { title: `Task ${outcome.issue}`, parent: PARENT, body: `Task ${outcome.issue}.\n${rows && outcome.issue === TASK ? '\n## DONE WHEN\n\n- [ ] First row\n- [ ] Second row\n' : ''}` });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: VERSION });
  store.write('parent', PARENT, state.claimDocument(state.newParent({ repository, parentIssue: PARENT, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  const live = state.newChild({ repository, outcome: catalogue[0] });
  Object.assign(live, { lifecycle: 'ACTIVE', next_action: 'Executor: build slice one' });
  store.write('child', LIVE, live, { sha: null, previous: null });
  store.write('child', TASK, state.newChild({ repository, outcome: catalogue[1] }), { sha: null, previous: null });
  store.write('child', LANE, state.newChild({ repository, outcome: catalogue[2] }), { sha: null, previous: null });
  for (const outcome of catalogue.slice(3)) store.write('child', outcome.issue, state.newChild({ repository, outcome }), { sha: null, previous: null });
  // Gate starts on several tasks: this computer has 9 lanes, Toolkit's default.
  // `pauses` holds every wait the painter asked for (no test sleeps); `writesFile`, when a test sets it, is this
  // computer's hourly count of content writes (programme-row-paint.cjs ContentWrites); `more` is what a test gives the
  // command besides (another transport).
  const fx = { github, store, binding, output: '', errors: '', lanesHome: laneSettingsHome({ repository, directory: tmp() }), pauses: [], writesFile: null, more: {} };
  fx.parent = () => store.read('parent', PARENT).doc;
  fx.child = n => store.read('child', n).doc;
  fx.page = n => github.issues.get(n).body;
  fx.patch = value => { const file = path.join(tmp(), 'patch.json'); fs.writeFileSync(file, JSON.stringify(value)); return file; };
  fx.run = (argv, as = controller) => {
    fx.output = '';
    const deps = { transport: github, ...fx.more, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: fx.lanesHome, repoRoot: tmp(), toolkitVersion: VERSION, lockFile: path.join(tmp(), 'pass.lock'),
      environment: {}, localAppData: tmp(), now: () => new Date(github.clock).toISOString(), pause: ms => { fx.pauses.push(ms); }, ...(fx.writesFile ? { contentWritesFile: fx.writesFile } : {}), stdout: { write: text => { fx.output += text; } }, stderr: { write: text => { fx.errors += text; } } };
    const session = as ? ['--session', as.session, ...(as.prefix !== controller.prefix ? ['--prefix', as.prefix] : []), '--controller'] : [];
    cli.main([...argv, ...session, '--json'], deps);
    return JSON.parse(fx.output.split(/\n(?=\{)/).at(-1));
  };
  // A full pass, as the parent's holder runs it; `pageWriter` names which pass it stands for.
  fx.pass = (pageWriter = 'refresh') => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: controller, toolkitVersion: VERSION, now: () => new Date(github.clock).toISOString(), pageWriter }).run({ apply: true });
  const first = fx.pass();
  assert.equal(first.holds.length, 0, JSON.stringify(first.holds));
  return fx;
}

// GitHub may list a page's edits late: for the next `reads` read-backs, each page's edit list leaves out its newest
// edit (the painter's own), as a list that does not show that edit yet would.
function lateEditList(fx, reads) {
  let left = reads;
  fx.github.intercept((call, github) => {
    if (left <= 0 || call.path !== 'graphql' || !String(call.body?.query || '').includes('paintPages') || !call.body.query.includes('userContentEdits')) return undefined;
    left -= 1;
    const answer = github.route(call.method, call.path, { ...call.body, query: call.body.query.replace(/userContentEdits\(first:(\d+)\)/g, (_, n) => `userContentEdits(first:${Number(n) + 1})`) });
    for (const node of Object.values(answer.json.data.repository)) if (node?.userContentEdits) node.userContentEdits.nodes = node.userContentEdits.nodes.slice(1);
    return answer;
  });
}

module.exports = Object.freeze({ fixture, lateEditList, tmp, removeTemps, PARENT, LIVE, TASK, LANE, VERSION, controller, lane });
