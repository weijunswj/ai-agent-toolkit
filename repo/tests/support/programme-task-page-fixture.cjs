'use strict';

// A small programme on a fake GitHub, for tests that run whole passes over task and pull request pages.

const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { FakeGitHub } = require('../toolkit-programme-fake-github.cjs');

const VERSION = '3.9.1';
const SHA_A = 'a'.repeat(40);
const writer = { session: 'controller-1', prefix: 'INT-TK421-' };
const HOUR = 60 * 60 * 1000;
const START = Date.parse('2026-11-01T00:00:00Z');

function setup({ outcomes = [{ issue: 806, class: 'COMMITTED', order: 1 }], bodies = {}, closed = [], clock = null } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = {
    schema: state.SCHEMA.binding, repository, parent_issue: 421, record_prefix: 'INT-TK421-', writer_prefix: 'INT-TK421-',
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  };
  github.addIssue(421, { body: '## CURRENT\nHand-written controller prose.\n' });
  for (const outcome of outcomes) {
    github.addIssue(outcome.issue, { body: bodies[outcome.issue] ?? `Body of ${outcome.issue}`, parent: outcome.parent || 421, state: closed.includes(outcome.issue) ? 'closed' : 'open' });
  }
  let ticks = 0;
  const time = { now: START };
  const now = clock ? () => new Date(time.now).toISOString() : () => `T${ticks += 1}`;
  const store = new state.StateStore({ transport: github, store: binding.store, now, toolkitVersion: VERSION });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: outcomes.map(outcome => ({ parent: 421, ...outcome })) }), writer, {}), { sha: null, previous: null });
  const reconciler = (version = VERSION, options = {}) => new state.Reconciler({
    store, reader: new state.ProgrammeGraphReader({ transport: github, repository }),
    mutator: new state.GitHubMutator({ transport: github, repository }), binding, writer, toolkitVersion: version,
    ...(clock ? { now } : {}), ...options,
  });
  const copies = () => github.calls.filter(call => call.method === 'PUT' && call.path.includes('page-copies'));
  const bodyWrites = number => github.calls.filter(call => call.method === 'PATCH' && call.path.endsWith(`/issues/${number}`));
  return { github, store, binding, reconciler, time, copies, bodyWrites };
}

module.exports = { setup, VERSION, SHA_A, writer, HOUR, START };
