'use strict';

// toolkit store, a stop always says its cause: a Git that was ended from outside gives no words, so the line gives its
// exit code, whichever step it was; and a full or shut disk is named as that and never blamed on another program. Real
// Git against a local bare repository; the faults are faked, with the words Git and the system use.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { git, commitIn, pushes, world, settled, done, stopped, fresh } = require('./support/toolkit-store-world.cjs');

// What Windows answers for a program it ended or could not start.
const DIED = { status: 3221225794, stdout: '', stderr: '' };
const save = file => ['save', '--path', file, '--message', 'm'];
let n = 0;
const SCENES = {
  'save that loses a race with a conflict': w => { const file = `archives/s${n}.md`; w.write(file, 'ours\n'); w.hooks.racePushes = [w.raceIn(file, 'theirs\n')]; return save(file); },
  move: w => { w.raceIn(`archives/m${n}/a.md`, `${n}\n`)(); fresh(w); return ['move', '--from', `archives/m${n}`, '--to', `archives/to${n}`, '--message', 'm']; },
  'merge-branch': w => { git(w.other, 'fetch', '--quiet', 'origin'); git(w.other, 'checkout', '--quiet', '-B', `side${n}`, 'origin/main'); commitIn(w.other, `archives/b${n}.md`, `${n}\n`, 'b'); git(w.other, 'push', '--quiet', 'origin', `side${n}`); git(w.other, 'checkout', '--quiet', '-B', 'main', 'origin/main'); return ['merge-branch', '--branch', `side${n}`, '--message', 'm']; },
};
// One Git step by its words, without what differs from run to run.
const kindOf = args => args.filter(word => !/[0-9a-f]{40}|^(?:archives|evidence)\/|side\d/.test(word)).slice(0, 5).join(' ');

for (const [label, scene] of Object.entries(SCENES)) {
  test(`BREAKS: a ${label} whose Git dies without a word gives the exit code, at every kind of step`, t => {
    const w = world(t);
    n += 1;
    const argv = scene(w);
    w.calls.length = 0;
    done(w.act(argv), label);
    const kinds = [...new Set(w.calls.map(kindOf))];
    assert.ok(kinds.length > 15, `${kinds.length} kinds`);
    let stops = 0;
    // Windows, where each Git step is slow, asks an eighth of them.
    for (const [index, kind] of kinds.entries()) {
      if (process.platform === 'win32' && index % 8 !== 5) continue;
      n += 1;
      fresh(w);
      const again = scene(w);
      let met = false;
      w.hooks.onCall = args => { if (met || kindOf(args) !== kind) return undefined; met = true; return DIED; };
      const run = w.act(again);
      w.hooks.onCall = null;
      assert.ok(met, kind);
      // A push or a read of the store is tried again, and the checkout may stay behind: nothing stopped then.
      if (run.code === 0) { assert.match(kind, /^(?:push|fetch|merge --ff-only)/, `${kind}: ${JSON.stringify(run.result)}`); continue; }
      stops += 1;
      stopped(run, /exit code 3221225794/, kind);
      done(w.act(again), `${kind}, again`);
    }
    assert.ok(stops >= (process.platform === 'win32' ? 1 : 15), `${stops} stops`);
    settled(w);
  });
}

test('BREAKS: how Git ended is said beside a warning too, and never beside its own reason', t => {
  const w = world(t);
  w.write('archives/a.md', 'a\n');
  const rows = [
    ['only a warning before it died', { ...DIED, stderr: 'warning: in the working copy of \'archives/a.md\', LF will be replaced by CRLF\n' }, /: Git said: warning: in the working copy .*; Git gave no reason \(exit code 3221225794\)\.$/],
    ['ended by a signal', { status: null, signal: 'SIGKILL', stdout: '', stderr: '' }, /: Git gave no reason \(ended by SIGKILL\)\.$/],
    ['its own reason', { status: 128, stdout: '', stderr: 'warning: one\nfatal: two\n' }, /: Git said: fatal: two\.$/],
    ['out of time', { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } }, /^git add ran out of time/],
  ];
  for (const [label, answer, said] of rows) {
    w.hooks.onCall = ([step]) => (step === 'add' ? answer : undefined);
    stopped(w.act(save('archives/a.md')), said, label);
    w.hooks.onCall = null;
  }
  // The same for a push that failed every time without a word.
  w.hooks.onCall = ([step]) => (step === 'push' ? DIED : undefined);
  stopped(w.act(save('archives/a.md')), /^4 tries in a row failed for a reason Toolkit does not know: Git gave no reason \(exit code 3221225794\); /, 'a push');
  w.hooks.onCall = null;
  done(w.act(save('archives/a.md')), 'again');
});

test('BREAKS: a disk that is full or shut is named as that, and a file held open stops nothing', t => {
  const w = world(t);
  git(w.other, 'checkout', '--quiet', '-B', 'side'); commitIn(w.other, 'archives/side.md', 'side\n', 'side'); git(w.other, 'push', '--quiet', 'origin', 'side'); git(w.other, 'checkout', '--quiet', 'main');
  const tip = w.remoteTip();
  const merge = ['merge-branch', '--branch', 'side', '--message', 'm'];
  const answers = (step, stderr) => args => (args[0] === step ? { status: 128, stdout: '', stderr } : undefined);
  const denied = 'error: insufficient permission for adding an object to repository database .git/objects\nerror: unable to write file\nfatal: failure to merge\n';
  w.write('archives/a.md', 'a\n');
  const rows = [
    ['an objects folder that cannot be written', answers('merge-tree', denied), {}, merge, /insufficient permission for adding an object to repository database/],
    ['a temp disk that fills up while a tree is made', answers('read-tree', 'fatal: Unable to create \'C:/temp/x/index-1.lock\': No space left on device\n'), {}, save('archives/a.md'), /index-1\.lock': No space left on device\.$/],
    ['a store disk that is full', answers('add', 'fatal: Unable to create \'/x/.git/index.lock\': No space left on device\n'), {}, save('archives/a.md'), /^git add refused the paths: .*No space left on device\.$/],
    ['a temp index another program holds open', answers('update-index', 'error: could not lock index\nfatal: Unable to write new index file\n'), {}, save('archives/a.md'), /^the commit failed, so nothing was pushed: Git said: .*Unable to write new index file\.$/],
    ['a temp disk that is full from the start', null, { fs: { ...fs, mkdtempSync: () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } } }, save('archives/a.md'), /^this computer's temp folder could not be written \(ENOSPC\), so nothing was done\.$/],
    ['a Git lock of the store\'s own', answers('add', 'fatal: Unable to create \'/x/.git/index.lock\': File exists.\n\nAnother git process seems to be running\n'), {}, save('archives/a.md'), /^another Git program is working in the store checkout/],
  ];
  for (const [label, onCall, extra, argv, said] of rows) {
    w.hooks.onCall = onCall;
    const run = w.act(argv, extra);
    w.hooks.onCall = null;
    stopped(run, said, label);
    assert.deepEqual([pushes(w.calls).length, w.remoteTip()], [0, tip], `${label}: nothing was sent`);
  }
  // This run's own temp folder cannot be removed: what was asked is done, and the folder is named.
  const held = { fs: { ...fs, rmSync: () => { throw Object.assign(new Error('held'), { code: 'EBUSY' }); } } };
  const run = w.act(save('archives/a.md'), held);
  done(run, 'a temp file held open');
  assert.match(run.err, /^Toolkit store: the folder ai-agent-toolkit-store-\w+ in this computer's temp folder could not be removed \(EBUSY\); it is safe to remove\.$/m);
  assert.ok(w.remoteHas('archives/a.md'));
  done(w.act(merge), 'the merge, once the folder can be written');
  assert.ok(fs.readdirSync(w.tmp).every(name => path.basename(name).startsWith('ai-agent-toolkit-store-')) && fs.readdirSync(w.tmp).length === 1, 'every other run removed its own');
});
