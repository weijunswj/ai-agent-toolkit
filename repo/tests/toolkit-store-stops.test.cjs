'use strict';

// toolkit store, a move or a branch merge stopped anywhere: the same command run again puts it in the
// store, or says the store has it, and never says done for anything the store lacks. Linux stops it at
// every Git step. Windows, where each step is slow, stops it after each one that changes the checkout's
// files or commits, or the store: the steps between read, or fetch what the next run fetches again. Real
// Git against a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { takeLock } = require('../../skills/github-program-reconciler/scripts/programme-lock.cjs');
const { git, commitIn, world, done, settled, fresh } = require('./support/toolkit-store-world.cjs');

const WRITES = new Set(['mv', 'merge', 'commit', 'push']);
class Stopped extends Error {}

const SCENES = {
  move: {
    prepare: (w, n) => { git(w.other, 'pull', '--quiet', '--no-rebase', 'origin', 'main'); commitIn(w.other, `archives/m${n}/a.md`, `${n}\n`, `m ${n}`); git(w.other, 'push', '--quiet', 'origin', 'main'); fresh(w); },
    argv: n => ['move', '--from', `archives/m${n}`, '--to', `archives/moved/${n}`, '--message', `move ${n}`],
    file: n => `archives/moved/${n}/a.md`,
  },
  'merge-branch': {
    prepare: (w, n) => { git(w.other, 'fetch', '--quiet', 'origin'); git(w.other, 'checkout', '--quiet', '-B', `side${n}`, 'origin/main'); commitIn(w.other, `archives/b${n}.md`, `${n}\n`, `b ${n}`); git(w.other, 'push', '--quiet', 'origin', `side${n}`); git(w.other, 'checkout', '--quiet', 'main'); },
    argv: n => ['merge-branch', '--branch', `side${n}`, '--message', `merge ${n}`],
    file: n => `archives/b${n}.md`,
  },
};

for (const [command, scene] of Object.entries(SCENES)) {
  test(`a ${command} stopped at any step goes on when it is run again`, t => {
    const w = world(t);
    const lock = path.join(w.dir, '.git', 'toolkit-store.lock');
    let stops = 0;
    for (let n = 0; ; n += 1) {
      scene.prepare(w, n);
      let steps = 0;
      let cut = null;
      const run = (cmd, args, options) => {
        if (cut) throw new Stopped();
        const step = args[args.indexOf('-C') + 2];
        const answer = w.deps.run(cmd, args, options);
        if (process.platform === 'win32' && !WRITES.has(step)) return answer;
        if (steps === n) { cut = step; throw new Stopped(); }
        steps += 1;
        return answer;
      };
      let whole = null;
      try { whole = w.act(scene.argv(n), { run }); } catch (error) { if (!(error instanceof Stopped)) throw error; }
      if (whole) { done(whole, 'a run that was not stopped'); break; }
      stops += 1;
      // A stopped process leaves its lock.
      takeLock(lock);
      fs.writeFileSync(lock, JSON.stringify({ ...JSON.parse(fs.readFileSync(lock, 'utf8')), token: 'ended', pid: 2 ** 30 }));
      const label = `stopped after step ${n}, ${cut}`;
      let again = w.act(scene.argv(n));
      if (again.code === 1 && /half-done merge/.test(again.result.stopped)) {
        assert.match(again.result.next, /^run sync/, label);
        done(w.act(['sync']), `${label}: sync`);
        again = w.act(scene.argv(n));
      }
      done(again, label);
      assert.equal(w.remoteFile(scene.file(n)), `${n}\n`, `${label}: the store has it`);
      settled(w);
      w.calls.length = 0;
    }
    assert.ok(stops >= (process.platform === 'win32' ? 3 : 30), `${stops} places to stop were tried`);
  });
}
