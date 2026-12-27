'use strict';

// On a busy computer Git can run out of the time toolkit cleanup gives it. Then nothing it was asked about goes, the
// line says that time ran out, and a plain retry does the job.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { byPath, git, world } = require('./support/cleanup-world.cjs');

const LATE = /time ran out: Git was still working after \d+ seconds\. Run this again/;
const late = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }) });

test('whichever question Git runs out of time on, nothing is said to be removable and the reason is the time', async (t) => {
  const w = world(t);
  const tree = w.worktree('one');
  const inside = path.join(w.main, '.tmp', 'scrap');
  const outside = path.join(w.tmp, 'ai-agent-toolkit-scrap');
  for (const folder of [inside, outside]) fs.mkdirSync(folder);
  git(w.main, 'branch', 'merged');
  // Git answers for real once; the same question then has the same answer.
  const answers = new Map();
  const real = (cmd, args, options) => {
    const key = args.join('\0');
    if (!answers.has(key)) answers.set(key, w.run(cmd, args, options));
    return answers.get(key);
  };
  for (const [what, options, of] of [
    ['a worktree', { paths: [tree] }, 'items'],
    ['a folder in the repository', { paths: [inside] }, 'items'],
    ['a folder outside of it', { paths: [outside] }, 'items'],
    ['a branch', { branches: ['merged'] }, 'branches'],
  ]) {
    await t.test(what, () => {
      let asked = 0;
      const look = (at) => {
        asked = 0;
        return w.cleaner({ run: (...call) => ((asked += 1) === at ? late() : real(...call)) }).plan(options)[of][0];
      };
      assert.equal(look(0).action, 'remove');
      const all = asked;
      for (let at = 1; at <= all; at += 1) {
        let item;
        try { item = look(at); } catch (error) { assert.match(error.message, LATE); continue; }
        assert.equal(item.action, 'keep', `question ${at} of ${all}`);
        assert.match(item.reason, LATE, `question ${at} of ${all}`);
      }
    });
  }
});

test('the time that ran out while cleanup removes is said, and a retry ends the job', async (t) => {
  const w = world(t);
  const refs = args => args[2] === 'for-each-ref' && args.includes('refs/worktree');
  for (const [what, slow, action, reason] of [
    ['the evidence store', args => args.includes('fetch')],
    ['the last look before the files go', (args, nth) => refs(args) && nth(3), 'keep', LATE],
    ['the look after the files went', (args, nth) => refs(args) && nth(4), 'keep', LATE],
    ['the record', args => args.includes('worktree') && args.includes('remove'), 'failed', /^its files are gone, but Git still has its record \(time ran out: .*Run this again to end it$/],
  ]) {
    await t.test(what, () => {
      const tree = w.worktree(what.replaceAll(' ', '-'));
      let seen = 0;
      const nth = at => (seen += 1) === at;
      const argv = ['apply', '--path', tree, '--store', w.storeDir];
      const run = (cmd, args, options) => (slow(args, nth) ? late() : w.run(cmd, args, options));
      if (action) {
        const item = byPath(w.apply({ paths: [tree] }, { run }), tree);
        assert.equal(item.action, action, item.reason);
        assert.match(item.reason, reason);
      } else {
        const { code, out } = w.cli(argv, { run });
        assert.equal(code, 1);
        assert.match(out, /^Stopped: nothing was deleted, because time ran out: [^\n]*less busy if you can\.\n/);
        assert.ok(fs.existsSync(path.join(tree, 'work.txt')));
      }
      const again = w.cli(argv);
      assert.equal(again.out, 'cleaned: 1 worktree (evidence store read back)\n');
      assert.equal(again.code, 0);
      assert.ok(!git(w.main, 'worktree', 'list').includes(path.basename(tree)));
    });
  }
});
