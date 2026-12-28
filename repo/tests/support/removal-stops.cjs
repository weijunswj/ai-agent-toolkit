'use strict';

// Stops the removal of a worktree before any of its steps, as a program that holds the next thing does, or a kill. A step
// is one file or folder of the worktree that goes or gets another name, or the folder it is in.

const fs = require('node:fs');
const path = require('node:path');

const under = (tree, at) => { const from = path.relative(tree, at); return at === path.dirname(tree) || !(from.startsWith('..') || path.isAbsolute(from)); };

// Puts the stops on `target` (a file system). `stops` holds one per worktree: tree -> { before: how many steps are done
// first, killed: whether it can still note that it stopped, unnoted: killed before it notes the last step it did, code }.
// Each stands until it is taken out of the map.
// Answers a function that puts everything back.
function stopping(target, stops) {
  const was = { rmSync: target.rmSync, rmdirSync: target.rmdirSync, renameSync: target.renameSync, writeFileSync: target.writeFileSync };
  const done = new Map();
  const step = name => (at, ...rest) => {
    const [tree, stop] = [...stops].find(([one]) => under(one, at)) || [];
    if (stop && (done.get(tree) || 0) >= stop.before) {
      stop.met = at;
      throw Object.assign(new Error(`${stop.code || 'EBUSY'}: stopped here`), { code: stop.code || 'EBUSY' });
    }
    const answer = was[name](at, ...rest);
    if (stop) done.set(tree, (done.get(tree) || 0) + 1);
    return answer;
  };
  target.rmSync = step('rmSync');
  target.rmdirSync = step('rmdirSync');
  target.renameSync = step('renameSync');
  target.writeFileSync = (file, said, how) => {
    if (how?.flag === 'a' && path.basename(String(file)) === 'toolkit-removal') {
      const of = path.dirname(fs.readFileSync(path.join(path.dirname(file), 'gitdir'), 'utf8').trim());
      const tree = path.normalize(of);
      const stop = stops.get(tree);
      if ((stop?.killed && stop.met) || (stop?.unnoted && (done.get(tree) || 0) >= stop.before)) throw Object.assign(new Error('EBUSY: killed, so nothing is written any more'), { code: 'EBUSY' });
    }
    return was.writeFileSync(file, said, how);
  };
  return () => Object.assign(target, was);
}

module.exports = Object.freeze({ stopping });
