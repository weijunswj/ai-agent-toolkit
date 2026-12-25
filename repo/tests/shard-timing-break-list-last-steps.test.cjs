'use strict';
require('./toolkit-test-temp-guard.cjs');

// The break list of the shard timing run's last steps: what somebody does between two closes, or between the
// last close and the opening, and what the next run makes of a branch whose pull request never opened. One
// row per input: [place, input, run, the right answer]. Git is real, on local repositories; only GitHub's
// answers are faked.

const test = require('node:test');
const assert = require('node:assert/strict');
const { PREFIX, acts, at, own, removeRepository, timed, train } = require('./support/shard-timing-github.cjs');

test.after(removeRepository);

const second = (over = {}) => own({ number: 42, headRefName: `${PREFIX}7654321`, ...over });
const both = (...steps) => (verb, github) => steps.forEach(step => step(verb, github));
const label = { totalCount: 1 };

const ROWS = [
  ['between two closes', 'the second boarded a train', acts({ pulls: [own(), second()], on: at('pr close', github => { github.pulls.push(train(50, [42])); }) }), /^0 did: close 41; open: \S+7654321; on GitHub: RUN; kept here: no; [\s\S]*closed and opened no more[\s\S]*What changed: #42: it is aboard merge train #50(?![\s\S]*opens next)/],
  ['between two closes', 'the second got a label', acts({ pulls: [own(), second()], on: at('pr close', github => { github.pulls[1].labels = label; }) }), /^0 did: close 41; open: \S+7654321; [\s\S]*What changed: #42: somebody put a label on it/],
  ['between two closes', 'no refresh is due and the second got a label', timed(acts({ pulls: [own(), second()], on: at('pr close', github => { github.pulls[1].labels = label; }) })), /^0 did: close 41; open: \S+7654321; on GitHub: none; kept here: no; [\s\S]*closed and opened no more[\s\S]*What changed: #42: somebody put a label on it/],

  ['between the last close and the opening', 'another one opened', acts({ pulls: [own()], on: at('pr close', github => { github.pulls.push(second({ mergeable: 'MERGEABLE' })); }) }), /^0 did: close 41; open: \S+7654321; on GitHub: RUN; kept here: no; [\s\S]*What changed: #42 opened/],
  ['between the last close and the opening', 'a first one ever, and another one opened during the publish', acts({ on: at('push', github => { github.pulls.push(second({ mergeable: 'MERGEABLE' })); }) }), /^0 did: nothing; open: \S+7654321; on GitHub: RUN; kept here: no; [\s\S]*What changed: #42 opened/],

  ['the next run after a last look said no', 'the label is still there', acts({ pulls: [own()], on: at('push', github => { github.pulls[0].labels = label; }) }, { runs: 2 }), /^0,0 did: nothing; open: \S+1234567; on GitHub: RUN; kept here: no; [\s\S]*#41 left alone: somebody put a label on it/],
  ['the next run after a last look said no', 'the label is gone', acts({ pulls: [own()], on: both(at('push', github => { github.pulls[0].labels = label; }), at('run list', github => { github.pulls[0].labels = { totalCount: 0 }; }, 2)) }, { runs: 2 }), /^0,0 did: close 41, open 101; open: RUN-2; on GitHub: RUN, RUN-2; kept here: /],
  ['the next run after a last look said no', 'a person has closed the old one', acts({ pulls: [own()], on: both(at('push', github => { github.pulls[0].labels = label; }), at('run list', github => { github.pulls[0].state = 'CLOSED'; }, 2)) }, { runs: 2 }), /^0,0 did: open 101; open: RUN-2; on GitHub: RUN, RUN-2;/],
];
for (const [place, input, answer, right] of ROWS) test(`${place} | ${input}`, () => assert.match(answer(), right));
