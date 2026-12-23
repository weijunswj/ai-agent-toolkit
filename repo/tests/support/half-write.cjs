'use strict';

// Loaded into a fake program: every whole-text write to the file named HALF_WRITE_OF (or to one beside it that
// starts with its name) stops half-way, says so by making HALF_WRITE_AT, and is finished once HALF_WRITE_GO is there. So a test can have a second
// program read at exactly the moment a busy computer only sometimes gives.
const fs = require('node:fs');
const path = require('node:path');

const { writeFileSync } = fs;
fs.writeFileSync = (file, text, ...rest) => {
  if (!path.basename(String(file)).startsWith(process.env.HALF_WRITE_OF)) return writeFileSync(file, text, ...rest);
  writeFileSync(file, String(text).slice(0, Math.floor(String(text).length / 2)), ...rest);
  writeFileSync(process.env.HALF_WRITE_AT, '');
  const until = Date.now() + 60000;
  while (!fs.existsSync(process.env.HALF_WRITE_GO)) {
    if (Date.now() > until) throw new Error('half-write: nobody said to go on');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  return writeFileSync(file, text, ...rest);
};
