'use strict';

// Loaded in front of a hook (node --require), makes the merge hold break off, as BREAK_HOLD says:
//   throw    its decision throws
//   memory   its decision takes memory until Node ends the process; start that process with a small --max-old-space-size
//   never    its decision never ends
//   gone     its file cannot load
//   unloaded neither it nor the owner of the folder rule (toolkit-folder-screen.cjs) can load
// BREAK_ONCE    a file: only the first process that finds it missing breaks, and makes it
// Nothing here answers for the hook: what is printed is the hook's own.

const fs = require('node:fs');
const Module = require('node:module');

const { BREAK_HOLD, BREAK_ONCE } = process.env;
const first = () => { if (!BREAK_ONCE) return true; try { fs.writeFileSync(BREAK_ONCE, '', { flag: 'wx' }); return true; } catch { return false; } };
const WAYS = {
  throw: () => { throw new Error('the merge hold broke off'); },
  memory: () => { const held = []; for (;;) held.push(Array.from({ length: 1 << 16 }, (_, at) => ({ at }))); },
  never: () => { for (;;) { /* never ends */ } },
};
const MISSING = { gone: /toolkit-merge-hold\.cjs$/, unloaded: /toolkit-(?:merge-hold|folder-screen)\.cjs$/ };
const load = Module._load;
if (BREAK_HOLD) Module._load = function broken(name, ...rest) {
  const file = String(name);
  if (MISSING[BREAK_HOLD]?.test(file)) throw new Error('the file is damaged');
  const got = load.call(this, name, ...rest);
  if (!file.endsWith('toolkit-merge-hold.cjs') || !WAYS[BREAK_HOLD]) return got;
  return { ...got, decide: (...args) => (first() ? WAYS[BREAK_HOLD]() : got.decide(...args)) };
};
