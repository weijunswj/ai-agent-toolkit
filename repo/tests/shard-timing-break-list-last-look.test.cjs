'use strict';
require('./toolkit-test-temp-guard.cjs');

// The break list of the shard timing run's last look, right before it closes a pull request: what somebody
// does while the fresh branch is being published. One row per input: [place, input, run, the right answer].
// Git is real, on local repositories; only GitHub's answers are faked.

const test = require('node:test');
const assert = require('node:assert/strict');
const { PREFIX, acts, at, commits, own, person, removeRepository, train } = require('./support/shard-timing-github.cjs');

test.after(removeRepository);

const second = (over = {}) => own({ number: 42, headRefName: `${PREFIX}7654321`, ...over });
// Nothing closed or opened, the fresh branch stays on GitHub, nothing kept here, and the reason is named.
const LEFT = why => new RegExp(`^0 did: nothing; open: \\S+1234567; on GitHub: RUN; kept here: no; [\\s\\S]*closed and opened nothing[\\s\\S]*What changed: #41: ${why}[\\s\\S]*is on GitHub without a pull request`);
const during = change => acts({ pulls: [own()], on: at('push', change) });

const ROWS = [
  ['right before the close', 'a person added a commit', during(github => { github.pulls[0].headRefOid = 'c'.repeat(40); github.pulls[0].commits = commits('teammate', 'teammate', 2); }), LEFT('somebody else changed its commits')],
  ['right before the close', 'the run\'s own account changed its commit', during(github => { github.pulls[0].headRefOid = 'c'.repeat(40); }), LEFT('its commit changed')],
  ['right before the close', 'it boarded a train', during(github => { github.pulls.push(train(50, [41])); }), LEFT('it is aboard merge train #50')],
  ['right before the close', 'a train opened whose list cannot be read', during(github => { github.pulls.push(train(50, [7], { after: ['| 41 | main |'] })); }), LEFT('the member list of merge train #50 cannot be read')],
  ['right before the close', 'a person put a label on it', during(github => { github.pulls[0].labels = { totalCount: 1 }; }), LEFT('somebody put a label on it')],
  ['right before the close', 'a person changed its text', during(github => { github.pulls[0].lastEditedAt = '2026-12-25T12:00:01Z'; github.pulls[0].editor = person('teammate'); }), LEFT('somebody edited its title or text')],
  ['right before the close', 'it can merge again', during(github => { github.pulls[0].mergeable = 'MERGEABLE'; }), LEFT('it can still merge')],
  ['right before the close', 'GitHub no longer says whether it can merge', during(github => { github.pulls[0].mergeable = 'UNKNOWN'; }), LEFT('GitHub has not said yet')],
  ['right before the close', 'a person closed it', during(github => { github.pulls[0].state = 'CLOSED'; }), /^0 did: nothing; open: none; on GitHub: RUN; kept here: no; [\s\S]*What changed: #41 is no longer open/],
  ['right before the close', 'a second one opened', during(github => { github.pulls.push(second({ mergeable: 'MERGEABLE' })); }), /^0 did: nothing; open: \S+1234567, \S+7654321; on GitHub: RUN; kept here: no; [\s\S]*What changed: #42 opened/],
  ['right before the close', 'the look itself fails', acts({ pulls: [own()], fail: (() => { let published = false; return verb => { if (verb === 'push') published = true; return published && verb === 'pr list' ? 'HTTP 502' : null; }; })() }), /^2 did: nothing; open: \S+1234567; [\s\S]*HTTP 502/],
  ['right before the close', 'a person only wrote a comment', during(github => { github.pulls[0].comments = { totalCount: 1 }; }), /^0 did: close 41, open 101; open: RUN;/],
  ['right before the close', 'another train opened that does not hold it', during(github => { github.pulls.push(train(50, [7])); }), /^0 did: close 41, open 102; open: RUN;/],
];
for (const [place, input, answer, right] of ROWS) test(`${place} | ${input}`, () => assert.match(answer(), right));
