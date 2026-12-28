'use strict';
const path = require('node:path');
const { FakeGitHub } = require('../toolkit-programme-fake-github.cjs');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../../..');
const checkpoint = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-checkpoint.cjs'));
const NOW = '2026-11-09T00:00:00.000Z';
const writer = { session: 'fixture-controller', prefix: 'TEST-' };

function pageFixture(state, { count = 0, hand = '# Programme\n\nUnmarked notes.\n', groups = ['RETIRED', 'COMPLETED', 'OPTIONAL', 'QUEUED', 'NOW'], width = 100, taskPage = '' } = {}) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 12, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: [] };
  github.addIssue(12, { body: hand });
  const outcomes = Array.from({ length: count }, (_, i) => ({ issue: 100 + i, class: groups[i % groups.length] === 'NOW' || groups[i % groups.length] === 'QUEUED' ? 'COMMITTED' : groups[i % groups.length],
    description: 'x'.repeat(width), parent: 12, order: count - i }));
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => NOW, toolkitVersion: '3.57.0' });
  store.write('parent', 12, state.claimDocument(state.newParent({ repository: github.repository, parentIssue: 12, outcomes }), writer, {}), { previous: null, sha: null });
  const children = new Map(), issues = new Map();
  for (const [i, outcome] of outcomes.entries()) {
    const group = groups[i % groups.length];
    // The graph shows the issue's title, not the description, so the width rides on the title.
    const issue = github.addIssue(outcome.issue, { title: `Task ${i}${width ? ` ${'x'.repeat(width)}` : ''}`, parent: 12, body: taskPage, state: ['COMPLETED', 'RETIRED'].includes(group) ? 'closed' : 'open' });
    if (issue.state === 'closed') issue.state_reason = group === 'COMPLETED' ? 'completed' : 'not_planned';
    const child = state.newChild({ repository: github.repository, outcome });
    // A NOW task's G1 is bound and at work: its session wrote a checkpoint now (the board reads it as live).
    if (group === 'NOW') {
      child.lifecycle = 'ACTIVE';
      child.gate = { role: 'G1', state: 'ACTIVE', session_id: null, route: null, returns: [], assignment: { id: `g1-${outcome.issue}-build`, role: 'G1' } };
      store.writeJournal(outcome.issue, `g1-${outcome.issue}-build--${'1'.repeat(16)}.json`, checkpoint.newJournal({ repository: github.repository, issue: outcome.issue, assignment: `g1-${outcome.issue}-build`, hash: '1'.repeat(16) }), {});
    }
    if (issue.closed_at) child.completed_at = issue.closed_at;
    store.write('child', outcome.issue, child, { previous: null, sha: null });
    children.set(outcome.issue, store.read('child', outcome.issue).doc); issues.set(outcome.issue, issue);
  }
  const make = (extra = {}) => new state.Reconciler({ binding, store, writer, toolkitVersion: '3.57.0', now: () => NOW, ...extra,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: github.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: github.repository }) });
  const parent = () => store.read('parent', 12).doc;
  const facts = () => new state.BoardFactsReader({ store, now: NOW, owedMerged: new Map() }).facts(parent(), children);
  const project = (source = github.issues.get(12).body, budget = 5) => make().projectBody(12, source, state.renderParentBlockBody(parent(), children, issues, facts()), github.commentsOf(12), '3.57.0', null,
    state.renderCurrentBlockBody(parent(), children, issues, NOW, null, facts()), null, budget, { parent: parent(), only: false });
  const posts = () => github.calls.filter(call => call.method === 'POST' && /issues\/12\/comments$/.test(call.path));
  const edits = () => github.calls.filter(call => call.method === 'PATCH' && /issues\/comments\//.test(call.path));
  const page = () => github.issues.get(12).body;
  const rename = (number, title) => { Object.assign(github.issues.get(number), { title, updated_at: github.tick() }); };
  return { github, binding, store, make, parent, project, children, issues, posts, edits, page, rename, writer, NOW, facts };
}
// Three blocks as a pass draws them on a page, each with a heading of its own.
const drawnBlock = (name, text) => `<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ${name} v2 toolkit=3.0.0 sha256=000000000000 -->\n${text}\n<!-- AI-AGENT-TOOLKIT:programme-state:END ${name} -->`;
const BLOCKS = [drawnBlock('NAV', '# PATH\n\nParent task'), drawnBlock('STATE', '# STATUS\n\n- [ ] Same words\n\nSame text\n\n## Notes'), drawnBlock('TRACE', '# AGENT CONTEXT\n\nSame text')];

module.exports = { BLOCKS, drawnBlock, pageFixture };
