'use strict';

// Loaded into the real Codex helper with --require: another program holds setup's record, so it cannot be renamed.
const fs = require('node:fs');
const path = require('node:path');

const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (path.basename(String(from)) !== 'ai-agent-toolkit-setup-journal.json') return rename(from, to);
  throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}'`), { code: 'EBUSY' });
};
