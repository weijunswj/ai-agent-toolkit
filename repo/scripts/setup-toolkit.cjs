#!/usr/bin/env node
'use strict';

const core = require('./setup-toolkit-core.cjs');

async function main(argv = process.argv.slice(2), options = {}) {
  return core.main(argv, options);
}

if (require.main === module) {
  main()
    .then((code) => { process.exitCode = code; })
    .catch((error) => { process.exitCode = core.reportSetupError(error); });
}

module.exports = { ...core, main };
