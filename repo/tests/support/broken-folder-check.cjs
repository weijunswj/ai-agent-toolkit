'use strict';

// Loaded in front of a hook (node --require), makes the merge hold's folder check (toolkit-unknown-places.cjs) break off while it
// reads a line, as BREAK_CHECK says:
//   throw    it throws
//   memory   it takes memory until Node ends the process; start that process with a small --max-old-space-size
//   never    it never ends
//   unloaded neither it nor the screen that stands in for it (toolkit-folder-screen.cjs) can load
// BREAK_ONCE    a file: only the first process that finds it missing breaks, and makes it
// Nothing here answers for the hook: what is printed is the hook's own.

const fs = require('node:fs');
const Module = require('node:module');

const { BREAK_CHECK, BREAK_ONCE } = process.env;
const first = () => { if (!BREAK_ONCE) return true; try { fs.writeFileSync(BREAK_ONCE, '', { flag: 'wx' }); return true; } catch { return false; } };
const WAYS = {
  throw: () => { throw new Error('the folder check broke off'); },
  memory: () => { const held = []; for (;;) held.push(Array.from({ length: 1 << 16 }, (_, at) => ({ at }))); },
  never: () => { for (;;) { /* never ends */ } },
};
const load = Module._load;
if (BREAK_CHECK) Module._load = function broken(name, ...rest) {
  const file = String(name);
  if (BREAK_CHECK === 'unloaded' && /toolkit-(?:unknown-places|folder-screen)\.cjs$/.test(file)) throw new Error('the file is damaged');
  const got = load.call(this, name, ...rest);
  if (!file.endsWith('toolkit-unknown-places.cjs') || !WAYS[BREAK_CHECK]) return got;
  return { UnknownPlaces: { in: (...args) => (first() ? WAYS[BREAK_CHECK]() : got.UnknownPlaces.in(...args)) } };
};
