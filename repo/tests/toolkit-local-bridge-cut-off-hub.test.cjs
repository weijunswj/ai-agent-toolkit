'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Claude Code session start that is ended for good while it replaces the hub folder (support/cut-bridge-start.cjs)
// never stops the updates of the starts after it. What counts as a whole folder is in toolkit-hub-folder.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { CutOffSandbox, PUT_BACK } = require('./support/cut-off-sandbox.cjs');

test('a start that is cut off while it replaces the hub folder does not stop the next one from updating', (t) => {
  const box = new CutOffSandbox(t, 'claude');
  box.start();
  const others = box.leaveOthersFolders();

  for (const cut of ['hub-aside', 'hub-copy']) {
    box.behind();
    box.cut(cut);
    box.behind();
    const next = box.start();
    assert.match(next.stdout, PUT_BACK, `${cut}: ${next.stdout}`);
    box.updates(next, cut);
  }

  // The start that puts things right is cut off too, with the half folder already set aside.
  box.behind();
  box.cut('hub-copy');
  box.cut('put-back');
  assert.equal(fs.existsSync(box.hub), false);
  box.behind();
  const third = box.start();
  assert.match(third.stdout, PUT_BACK);
  box.updates(third, 'put-back');

  // As before: the new folder is whole, so the half-deleted old one beside it is nobody's record.
  box.behind();
  box.cut('hub-cleanup');
  box.behind();
  const after = box.start();
  assert.doesNotMatch(after.stdout, PUT_BACK);
  box.updates(after, 'hub-cleanup');
  assert.equal(box.start().stdout.trim(), '', 'the start after it has nothing to say');
  others.untouched();
});
