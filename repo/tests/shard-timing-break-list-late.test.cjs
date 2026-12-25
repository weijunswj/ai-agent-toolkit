'use strict';
require('./toolkit-test-temp-guard.cjs');

// The break list of the shard timing run's last steps: the places that publish, close, or say nothing
// more is needed. One row per input: [place, input, run, the right answer]. Git is real, on local
// repositories; only GitHub's answers are faked. shard-timing-break-list.test.cjs has the other places.

const test = require('node:test');
const assert = require('node:assert/strict');
const shards = require('../scripts/ci-test-shards.cjs');
const { git } = require('./support/toolkit-local-bridge-fixture.cjs');
const { writeTestConfig } = require('./support/test-config-fixture.cjs');
const { FakeGitHub, PREFIX, own, removeRepository, repository, run, train } = require('./support/shard-timing-github.cjs');

test.after(removeRepository);

const second = (over = {}) => own({ number: 42, headRefName: `${PREFIX}7654321`, ...over });
// Every case measures a run of its own, so no case meets another's branches.
let cases = 0;
const nextSha = () => (0xabc0000 + (cases += 1)).toString(16).padEnd(40, '0');
const publish = branch => git(repository().upstream, ['push', 'origin', `HEAD:refs/heads/${branch}`]);
// Something happens on GitHub once, while the run reads the summaries.
const meanwhile = change => { let done = false; return (verb, github) => { if (verb === 'run download' && !done) { done = true; change(github); } }; };
const later = (verb, times) => { let asked = 0; return called => (called === verb && ++asked > times ? 'HTTP 502' : null); };
const acts = (options, { before = () => {}, runs = 1 } = {}) => () => {
  const headSha = nextSha();
  const name = `${PREFIX}${headSha.slice(0, 7)}`;
  const made = typeof options === 'function' ? options(name) : options;
  before(name);
  const github = new FakeGitHub({ ...made, headSha });
  const codes = [];
  let last;
  for (let turn = 0; turn < runs; turn += 1) { last = run(github, { fixture: repository() }); codes.push(last.code); }
  return `${codes.join(',')} did: ${github.did().filter(step => !step.startsWith('push')).join(', ') || 'nothing'}; open: ${github.openTimings().map(pull => pull.headRefName.replace(name, 'RUN')).join(', ') || 'none'}; ${last.said}${last.errors}`;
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

const ROWS = [
  ['still the same', 'it can merge again', acts({ pulls: [own()], on: meanwhile(github => { github.pulls[0].mergeable = 'MERGEABLE'; }) }), /^0 did: nothing; open: \S+1234567; .*[\s\S]*changed while this run worked/],
  ['still the same', 'it closed and another one opened, so the count is the same', acts({ pulls: [own()], on: meanwhile(github => { github.pulls[0].state = 'CLOSED'; github.pulls.push(second()); }) }), /^0 did: nothing; open: \S+7654321;/],
  ['still the same', 'the second of two became a draft', acts({ pulls: [own(), second()], on: meanwhile(github => { github.pulls[1].isDraft = true; }) }), /^0 did: nothing; open: \S+1234567, \S+7654321;/],
  ['still the same', 'the second read of the list fails', acts({ pulls: [own()], fail: later('pr list', 1) }), /^2 did: nothing; open: \S+1234567; [\s\S]*HTTP 502/],

  ['already had its pull request', 'the newest of two branches was closed by hand', acts(name => ({ pulls: [own({ state: 'CLOSED', headRefName: name }), second({ state: 'CLOSED', headRefName: `${name}-2` })] }), { before: name => { publish(name); publish(`${name}-2`); } }), /^0 did: nothing; open: none; [\s\S]*Branch \S+-2 already had its pull request/],
  ['already had its pull request', 'the first had one and the newest never did', acts(name => ({ pulls: [own({ state: 'CLOSED', headRefName: name })] }), { before: name => { publish(name); publish(`${name}-2`); } }), /^0 did: open 101; open: RUN-3;/],
  ['already had its pull request', 'a second one, on a fork, used the same branch name', acts(name => ({ pulls: [own({ state: 'CLOSED', headRefName: name, isCrossRepository: true })] }), { before: publish }), /^0 did: open 101; open: RUN-2;/],
  ['already had its pull request', 'the read of its history fails', acts({ fail: later('pr list', 1) }, { before: publish }), /^2 did: nothing; open: none; [\s\S]*HTTP 502/],

  ['closed, and a fresh one is open', 'the second of two will not close, then the next run', acts({ pulls: [own(), second()], fail: (() => { let closes = 0; return verb => (verb === 'pr close' && ++closes === 2 ? 'HTTP 502' : null); })() }, { runs: 2 }), /^2,0 did: close 41, close 42, open 102; open: RUN-2;/],
  ['closed, and a fresh one is open', 'GitHub reports an error but did open it, then the next run', acts({ pulls: [own()], fail: (() => { let once = false; return (verb, args, github) => { if (verb !== 'pr create' || once) return null; once = true; github.pulls.push(second({ mergeable: 'MERGEABLE' })); return 'HTTP 504'; }; })() }, { runs: 2 }), /^2,0 did: close 41; open: \S+7654321; [\s\S]*#42 unchanged: it can still merge/],
  ['closed, and a fresh one is open', 'opening fails twice, then the third run', acts({ pulls: [own()], fail: (() => { let tries = 0; return verb => (verb === 'pr create' && ++tries < 3 ? 'HTTP 502' : null); })() }, { runs: 3 }), /^2,2,0 did: close 41, open 101; open: RUN-3;/],
  ['closed, and a fresh one is open', 'the first one ever fails to open, then the next run', acts({ fail: (() => { let once = false; return verb => (verb === 'pr create' && !once ? ((once = true), 'HTTP 502') : null); })() }, { runs: 2 }), /^2,0 did: open 100; open: RUN-2;/],

  ['no refresh is due', 'it boarded a train meanwhile', timed(acts({ pulls: [own()], on: meanwhile(github => { github.pulls.push(train(50, [41])); }) })), /^0 did: nothing; open: \S+1234567;/],
  ['no refresh is due', 'the close fails, then the next run', timed(acts({ pulls: [own()], fail: (() => { let once = false; return verb => (verb === 'pr close' && !once ? ((once = true), 'HTTP 502') : null); })() }, { runs: 2 })), /^2,0 did: close 41; open: none; [\s\S]*No refresh trigger crossed/],
  ['no refresh is due', 'two of them conflict', timed(acts({ pulls: [own(), second()] })), /^0 did: close 41, close 42; open: none;/],
  ['no refresh is due', 'the measured times cannot be read', timed(acts({ pulls: [own()], fail: verb => (verb === 'run download' ? 'HTTP 502' : null) })), /^2 did: nothing; open: \S+1234567;/],
];
for (const [place, input, answer, right] of ROWS) test(`${place} | ${input}`, () => assert.match(answer(), right));
