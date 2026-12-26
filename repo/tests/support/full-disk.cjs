'use strict';

// A stand-in for a full disk, for this program and, through NODE_OPTIONS (diskHas), for each Node.js program it
// starts: a file that has no name any more, as the shared starter's output files, takes FULL_DISK_ROOM bytes in all.
// As on a real one, a write that has some room takes what fits, and one that has none is refused. No disk is filled.
const fs = require('node:fs');

const { writeSync } = fs;
const room = () => (process.env.FULL_DISK_ROOM === undefined ? Infinity : Number(process.env.FULL_DISK_ROOM));

fs.writeSync = (fd, data, ...more) => {
  const stat = room() === Infinity ? null : fs.fstatSync(fd);
  if (!stat || !stat.isFile() || stat.nlink > 0) return writeSync(fd, data, ...more);
  const bytes = Buffer.from(data);
  const fits = Math.min(bytes.length, room() - stat.size);
  if (fits <= 0) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' });
  return writeSync(fd, bytes, 0, fits, typeof data === 'string' ? undefined : more[2]);
};

// The disk has room for `bytes` more of each such file, until the test ends.
function diskHas(t, bytes) {
  const before = { room: process.env.FULL_DISK_ROOM, options: process.env.NODE_OPTIONS };
  process.env.FULL_DISK_ROOM = String(bytes);
  process.env.NODE_OPTIONS = `${before.options || ''} --require "${__filename.replaceAll('\\', '/')}"`.trim();
  t.after(() => {
    for (const [name, value] of [['FULL_DISK_ROOM', before.room], ['NODE_OPTIONS', before.options]]) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
}

module.exports = Object.freeze({ diskHas });
