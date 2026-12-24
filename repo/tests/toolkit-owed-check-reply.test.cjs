'use strict';

// The turn-end owed check's reply-format stop (toolkit-owner-format.cjs replyNote): #1808 row 59 (owner,
// 13 Dec 2026). With no owner step a controller's turn-end reply is a bare "." with no heading, yet the
// controller printed a **Needs you:** heading over a "." on nearly every automated turn, so the owner kept
// seeing a Needs you block with nothing in it. Every test builds its own temp home, checkout, transcript,
// desktop session files and fake GitHub (support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const test = require('node:test');

const { NOW, HOUR, iso, fixture } = require('./support/owed-check-fixture.cjs');

const NOTE = /^Toolkit owed check: your last reply printed a \*\*Needs you:\*\* heading with no numbered item under it\./;

test('red-first row 59: a reply with a Needs-you heading and no numbered item stops the turn once; a real list passes', t => {
  const fx = fixture(t).controller().writeTranscript().net([]).desktop();
  const run = (message, extra = {}) => fx.run({ last_assistant_message: message, ...extra });
  // Seen on 13 Dec 2026: the heading over a ".", and the heading alone with a word on its line.
  for (const message of ['**Needs you:**\n.', '**Needs you:** none', '**Needs you:**\n\nNothing is yours right now.']) {
    const stop = run(message);
    assert.equal(stop.outcome, 'EMPTY_NEEDS_YOU', message);
    assert.equal(stop.output.decision, 'block');
    assert.match(stop.output.reason, NOTE);
    assert.match(stop.output.reason, /Now reply with only "\." \(or only the \*\*Needs you:\*\* numbered list\), without restating the rest\.$/);
    // One note, not the lone-"." note too.
    assert.doesNotMatch(stop.output.reason, /lone "\." line after other text/);
  }
  // The host's repeat flag: the reply after the stop is never stopped again.
  assert.deepEqual(run('**Needs you:**\n.', { stop_hook_active: true }), { outcome: 'ALREADY_BLOCKED', output: null });
  for (const [why, message] of [
    ['a bare "."', '.'],
    ['an answer to the owner that names the heading', 'Yes: the reply is only a **Needs you:** list or a ".".'],
  ]) assert.equal(run(message).outcome, 'NOTHING_OWED', why);
  assert.equal(fixture(t).controller().writeTranscript().net([]).desktop().run({ last_assistant_message: '**Needs you:**\n1. **Merge PR 2061:** tap Merge on the card.' }).outcome, 'NOTHING_OWED', 'a Needs you list');
  // A lone "." after other text keeps its own note.
  assert.equal(run('PR 2061 merged.\n\n.').outcome, 'DOT_ADDED');
});

test('row 59: the empty heading joins a stop for owed work, and a chat that is not the controller is never stopped for it', t => {
  const both = fixture(t).controller().writeTranscript().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]).desktop();
  const stop = both.run({ last_assistant_message: '**Needs you:**\n.' });
  assert.equal(stop.outcome, 'BLOCK');
  assert.match(stop.output.reason, /Findings due \(1\)/);
  assert.match(stop.output.reason, /your last reply printed a \*\*Needs you:\*\* heading with no numbered item under it/);
  const plain = fixture(t).brief('Fix the typo.').writeTranscript();
  assert.equal(plain.run({ last_assistant_message: '**Needs you:**\n.' }).outcome, 'NOT_CONTROLLER');
});
