'use strict';
// Experiment only, removed before review: the Git commands that ran inside this checkout, with how each ended.
const fs = require('node:fs'), path = require('node:path');
const [dir, root, out] = process.argv.slice(2);
const same = text => text.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
const seen = new Map(); let files = 0;
for (const name of fs.readdirSync(dir)) {
  files += 1;
  let argv = null, where = null, code = null;
  for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) {
    if (!line) continue;
    let event; try { event = JSON.parse(line); } catch { continue; }
    if (event.event === 'start' && !argv) argv = event.argv;
    if (event.event === 'def_repo' && !where) where = event.worktree;
    if (event.event === 'exit') code = event.code;
  }
  if (!argv || !where || same(where) !== same(root)) continue;
  const key = `${code}\t${argv.slice(1).join(' ').replace(/\s+/g, ' ').slice(0, 400)}`;
  seen.set(key, (seen.get(key) || 0) + 1);
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${files} git commands in all\n${[...seen].map(([key, times]) => `${times}\t${key}`).sort().join('\n')}\n`);
console.log(files, seen.size);
