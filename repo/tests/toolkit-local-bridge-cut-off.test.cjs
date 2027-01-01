'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Claude Code session start that is ended for good while it writes (support/cut-bridge-start.cjs kills the real
// process at that write) never stops the updates of the starts after it. Codex and an update by hand are in
// toolkit-local-bridge-cut-off-apps.test.cjs, a cut in the hub folder in toolkit-local-bridge-cut-off-hub.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CutOffSandbox } = require('./support/cut-off-sandbox.cjs');

const UNREAD_RECORD = /^Toolkit: the record of the last update check could not be read, as when a session start is cut off, so this start checks for updates in full\.$/m;

test('a start that is cut off while it writes its last-check record does not stop the next one from updating', (t) => {
  const box = new CutOffSandbox(t, 'claude');
  box.cutInTheCheck();
  const recordFile = path.join(box.control, 'remote-check.json');

  // Seen for the first time on 28 Dec 2026, in a sandbox: every later start stopped at the half-written record.
  box.cut('remote-check');
  box.behind();
  box.updates(box.start(), 'the record of the last check, cut off');
  // The record as that cut left it before it was written whole.
  box.start();
  const whole = fs.readFileSync(recordFile, 'utf8');
  for (const left of ['', whole.slice(0, whole.length / 2)]) {
    fs.writeFileSync(recordFile, left);
    const same = box.start();
    assert.match(same.stdout, UNREAD_RECORD);
    assert.equal(same.stdout.trim().split('\n').length, 1, same.stdout);
    assert.equal(box.start().stdout.trim(), '', 'said once: the record is whole again');
  }
  fs.writeFileSync(recordFile, whole.slice(0, whole.length / 2));
  box.behind();
  const again = box.start();
  assert.match(again.stdout, UNREAD_RECORD);
  box.updates(again, 'a damaged record and a new release');
  assert.equal(box.start().stdout.trim(), '', 'said once here too');
});
