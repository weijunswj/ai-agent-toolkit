'use strict';

// Hook pack steps whose `reopens` lists closed tasks (fixture.governance_parts.closed) that open again on the fake GitHub
// once the step's hooks ran, so the turn end's next live read finds them open.
const fs = require('node:fs');
const path = require('node:path');

function reopenErrors(reopens, fixture, step) {
  const closed = fixture?.governance_parts?.closed || [];
  return reopens === undefined || (Array.isArray(reopens) && reopens.length && reopens.every(issue => closed.includes(issue))) ? [] : [`step ${step}: reopens lists tasks that fixture.governance_parts.closed names`];
}

// `folder` is the row's fixture folder, whose gh stand-in holds each task's state.
function reopen(folder, issues) {
  const file = path.join(folder, 'fake-github', 'transport.cjs');
  fs.writeFileSync(file, issues.reduce((text, issue) => text.replace(`"t${issue}":{"state":"CLOSED"}`, `"t${issue}":{"state":"OPEN"}`), fs.readFileSync(file, 'utf8')));
}

module.exports = Object.freeze({ reopen, reopenErrors });
