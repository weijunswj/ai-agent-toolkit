#!/usr/bin/env node
'use strict';

// Prints a merge that waits for the owner as one item of a controller's Needs you list, in the layout that
// toolkit-needs-you-merge.cjs holds: `node toolkit-needs-you-merge-print.cjs <pr> --repo <owner/name>`. The merge hold's
// "put this merge on the list" answer uses it too (itemFor). A merge that cannot land yet gets no item: the controller is
// told why. It only reads GitHub, and approves nothing.

const fs = require('node:fs');
const path = require('node:path');
const { detectAgentHost } = require('./agent-host-markers.cjs');
const merges = require('./toolkit-needs-you-merge.cjs');

// How long the reads may take: with the merge hold's own 90 seconds and the 10 for who opened the turn before them, still
// inside the host's 120.
const READ_MS = 8000;

// The readers every landing path judges its required checks and its `UAT:` line with, given to the item's own facts.
const strict = () => ({ uatVerdict: require('./toolkit-auto-merge-eligible.cjs').uatVerdict, ...require('../../skills/github-program-reconciler/scripts/required-checks.cjs'), ...require('../../skills/github-program-reconciler/scripts/commit-checks.cjs'), ...require('./toolkit-governance-protection.cjs') });
const factsOf = (merge, query) => merges.factsOf(merge, query, strict());
// The query for a transport ({ request }) that ends at `until`, on performance.now()'s clock. An answer with errors beside
// its data is half of one: an empty programme file in it would read as no required check (PR 2459 G2 L2).
const queryOf = (transport, until) => (query, variables) => {
  const left = until - performance.now();
  if (left < 1) throw new Error('out of time');
  const { status, json } = transport().request('POST', 'graphql', { query, variables }, { timeoutMs: left });
  if (status !== 200 || !json?.data || json.errors?.length) throw new Error('not read');
  return json.data;
};
const transportIn = (cwd, environment) => () => {
  const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
  return new GitHubTransport({ ghPath: resolveExecutable('gh', { cwd, environment }), timeoutMs: READ_MS });
};
function isHere(repository, cwd) {
  try {
    const governance = require('./toolkit-governance-state.cjs');
    const identity = governance.readIdentity(cwd);
    return identity.valid && identity.remote.host === 'github.com' && governance.remoteSlug(identity.remote).toLowerCase() === repository.toLowerCase();
  } catch { return false; }
}
// How the app at hand words the owner's OK, from that app's own file (toolkit-<app id>-merge-wording.cjs); undefined for one
// with none, where the typed line does.
function wordingHere(environment) {
  const file = path.join(__dirname, `toolkit-${detectAgentHost(environment)}-merge-wording.cjs`);
  return fs.existsSync(file) ? given => require(file).approve(given, environment) : undefined;
}
// A merge's `item` with what GitHub says filled in, what cannot be read in time a blank, and `reasons`, why it cannot land yet.
function itemFor(merge, { cwd = process.cwd(), environment = process.env, approve = wordingHere(environment), transport = transportIn(cwd, environment), until = Infinity } = {}) {
  const facts = factsOf(merge, queryOf(transport, Math.min(until, performance.now() + READ_MS)));
  return { item: merges.layout(merge, { facts, approve, here: isHere(merge.repository, cwd) }), reasons: merges.notReady(facts) };
}
const USAGE = 'Usage: toolkit-needs-you-merge-print.cjs <pr> --repo <owner/name> [--head <full SHA>]';
function main(args, { cwd = process.cwd(), environment = process.env, transport = transportIn(cwd, environment), stdout = process.stdout, stderr = process.stderr } = {}) {
  const given = /^#?([1-9]\d{0,6}) --repo ([\w.-]+\/[\w.-]+)(?: --head ([0-9a-f]{40}))?$/i.exec(args.join(' '));
  if (!given) { stderr.write(`${USAGE}\n`); return 1; }
  const [pr, repository] = [Number(given[1]), given[2]];
  let sha = given[3]?.toLowerCase();
  try { sha ??= transport().request('GET', `repos/${repository}/pulls/${pr}`, undefined, { timeoutMs: READ_MS }).json?.head?.sha; } catch { /* said below */ }
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) { stderr.write(`The head of ${repository}#${pr} could not be read from GitHub. Name it with --head <full SHA>.\n`); return 1; }
  const { item, reasons } = itemFor({ repository, pr, sha }, { cwd, environment, transport });
  if (reasons.length) { stderr.write(`${repository}#${pr} is not for the Needs you list yet: ${reasons.join('; ')}. Put that right, then print its item again.\n`); return 1; }
  stdout.write(`${item}\n`);
  return 0;
}

module.exports = Object.freeze({ factsOf, itemFor, main });

if (require.main === module) process.exitCode = main(process.argv.slice(2));
