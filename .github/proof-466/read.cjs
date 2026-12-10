'use strict';

// Proof step: read one commit's checks in a private repository through the Toolkit's own strict
// reader (required-checks.cjs readRest and evaluate, the merge card check's path) with the token in
// GH_TOKEN, and print what the sweep would see: the raw runs read (status and count), then the
// reader's state or its stop code. Prints no token. Exits 1 when the result is not `expect`.
// Usage: GH_TOKEN=... node read.cjs <toolkit root> <owner/repo> <sha> <check name> <workflow path> <GREEN|CHECKS_NEED_ACTIONS_READ>
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const [root, repository, sha, name, workflow, expect] = process.argv.slice(2);
const checks = require(path.resolve(root, 'skills/github-program-reconciler/scripts/required-checks.cjs'));
const gh = endpoint => spawnSync('gh', ['api', endpoint], { encoding: 'utf8', env: process.env });
const get = endpoint => {
  const result = gh(endpoint);
  if (result.status === 0) return JSON.parse(result.stdout);
  const status = Number((/HTTP (\d{3})/.exec(result.stderr) || [])[1]) || null;
  const message = String(result.stderr).replace(/\s+/g, ' ').trim().slice(0, 200);
  throw Object.assign(new Error(`gh api failed (${status})`), { answer: { status, message, headers: {} } });
};

// The raw runs read, as GitHub answered it.
const raw = gh(`repos/${repository}/actions/runs?head_sha=${sha}&per_page=100`);
let rawLine;
if (raw.status === 0) {
  const body = JSON.parse(raw.stdout);
  rawLine = { runs_read: 'ok', total_count: body.total_count, listed: (body.workflow_runs || []).length, paths: (body.workflow_runs || []).map(run => run.path) };
} else {
  rawLine = { runs_read: 'error', status: Number((/HTTP (\d{3})/.exec(raw.stderr) || [])[1]) || null, message: String(raw.stderr).replace(/\s+/g, ' ').trim().slice(0, 200) };
}
console.log(JSON.stringify(rawLine));

let outcome;
try {
  const read = checks.readRest(get, repository, sha);
  const result = checks.evaluate({ head: sha, rollupOid: sha, contexts: read.contexts, complete: read.complete, required: [name], producers: new Map([[name, workflow]]) });
  outcome = { state: result.state, reason: result.reason, passed: result.required_passed, total: result.required_total, contexts: read.contexts.map(context => ({ name: context.name, app: context.app, workflow: context.workflow, event: context.event, status: context.status, conclusion: context.conclusion })) };
} catch (error) {
  outcome = { stop: error.code || 'ERROR', message: String(error.message).slice(0, 300) };
}
console.log(JSON.stringify(outcome));
const got = outcome.state || outcome.stop;
console.log(`expected ${expect}, got ${got}`);
process.exit(got === expect ? 0 : 1);
