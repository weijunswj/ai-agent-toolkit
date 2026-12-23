'use strict';

// Loaded into a fake program: the first REFUSE_CALL (a node:fs function) on the file named REFUSE_OF is refused as
// Windows refuses a file another program has, and REFUSED_AT is made to say so. Every later call goes through.
const fs = require('node:fs');
const path = require('node:path');

const call = fs[process.env.REFUSE_CALL];
fs[process.env.REFUSE_CALL] = (...args) => {
  const meant = args.some((arg) => typeof arg === 'string' && path.basename(arg) === process.env.REFUSE_OF);
  if (!meant || fs.existsSync(process.env.REFUSED_AT)) return call(...args);
  fs.writeFileSync(process.env.REFUSED_AT, '');
  throw Object.assign(new Error(`EPERM: operation not permitted, ${process.env.REFUSE_CALL}`), { code: 'EPERM' });
};
