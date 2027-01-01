'use strict';

// The descriptions of a merge train's members, for the CI checks that say which member did not answer (toolkit-compare-job.cjs and the hook
// pack's check-expectations and check-new-rows). Run as a command, in a CI step of its own, it reads them from GitHub into a file of the
// runner's own folder. So the steps that load the checks of a pull request never hold the token: they read the file alone.
// What cannot be read is no fault of the train's: the file says so, the checks tell it, and the command ends with 0.

const fs = require('node:fs');
const path = require('node:path');

const FILE = 'toolkit-train-descriptions.json';
const fileIn = environment => { if (!environment.RUNNER_TEMP) throw new Error('only a CI run reads it'); return path.join(environment.RUNNER_TEMP, FILE); };

// The description of a pull request, as the step before read it, or throws with the reason why there is none.
function savedBody(number, environment = process.env) {
  const said = JSON.parse(fs.readFileSync(fileIn(environment), 'utf8'))[number];
  if (typeof said?.body !== 'string') throw new Error(said?.unread || 'the step before did not read it');
  return said.body;
}

// Reads the description of each member that the body of a train lists; `readIssue` gives { body } by a number.
function save({ environment = process.env, out = process.stdout, readIssue = number => require('./toolkit-hook-pack-known-bad.cjs').githubIssue(number, environment.GITHUB_REPOSITORY) } = {}) {
  const { mergeTrainRows } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
  try { out.write(`Trial: the description of #2492 has ${readIssue(2492).body.length} characters.\n`); } catch (error) { out.write(`Trial: ${error.message}\n`); }
  const rows = mergeTrainRows(environment.PR_BODY || '') || []; const said = {};
  for (const { pr } of rows) try { said[pr] = { body: readIssue(pr).body }; } catch (error) { said[pr] = { unread: error.message }; }
  fs.writeFileSync(fileIn(environment), JSON.stringify(said));
  const unread = Object.entries(said).filter(([, one]) => one.unread !== undefined).map(([pr]) => `#${pr}`);
  out.write(rows.length ? `Read the descriptions of ${rows.length - unread.length} of the train's ${rows.length} members${unread.length ? `; not read: ${unread.join(', ')}` : ''}.\n` : 'The description lists no merge train, so there is no member to read.\n');
}

if (require.main === module) { try { save(); } catch (error) { process.stdout.write(`The descriptions of the train's members were not read: ${error.message}\n`); } }

module.exports = Object.freeze({ save, savedBody });
