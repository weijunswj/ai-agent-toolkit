'use strict';

// How a merge that waits for the owner stands on a controller's Needs you list: the one home of that layout, for every
// repository and app. The merge hold's "put this merge on the list" answer prints it (toolkit-claude-held-merges.cjs), and
// `node toolkit-needs-you-merge.cjs <pr> --repo <owner/name>` does where no hook knows that the owner is away (Codex,
// Claude Projects). The failure this prevents: Toolkit asked for "its merge summary" and no text said what that holds,
// so each chat worded it its own way and the owner had to look for what it changes and how to approve it.
//
// What GitHub says is filled in: the name, the version where this head changes it, the full SHA, a train's members with
// their tiers, and the checks. Everything else is a blank that says what goes in it, and so is a fact that could not be
// read in time. A blank still on the list at the turn end is named to the controller (blanksIn), so none is taken for
// an answer. It is for that list alone: a merge the owner asks for in their own turn keeps its short summary.
//
// It approves nothing. Only a tap on the app's merge card or a merge line the owner types does (toolkit-merge-hold.cjs).

// How long the reads may take: with the merge hold's own 90 seconds and the 10 for who opened the turn before them, still
// inside the host's 120.
const READ_MS = 8000;
// Where a repository keeps its version; the first one there counts.
const VERSION_FILES = Object.freeze(['repo/contracts/toolkit-local-bridge/version.json', 'package.json']);
const TIERS = 'RISKY|NORMAL|LIGHT';
const SECTIONS = Object.freeze(['What it does', 'What lands', 'Checks', 'Known gaps', 'Undo', 'Your testing']);

const blank = what => `[fill in: ${what}]`;
const BLANK = /\[fill in: ([^\]]+)\]/gi;
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();

// ---- what GitHub says ----

const FACTS = `query($owner: String!, $name: String!, $pr: Int!, $head: GitObjectID!) { repository(owner: $owner, name: $name) {
  pullRequest(number: $pr) { title body headRefOid baseRefName baseRef { target { ... on Commit { ${VERSION_FILES.map((file, at) => `v${at}: file(path: "${file}") { object { ... on Blob { text } } }`).join(' ')} } } } }
  object(oid: $head) { ... on Commit { ${VERSION_FILES.map((file, at) => `v${at}: file(path: "${file}") { object { ... on Blob { text } } }`).join(' ')}
    statusCheckRollup { contexts(first: 100) { totalCount nodes { __typename ... on CheckRun { name status conclusion startedAt checkSuite { workflowRun { workflow { name } } } } ... on StatusContext { context state } } } } } }
} }`;
const versionIn = commit => {
  for (const at of VERSION_FILES.keys()) {
    try { const { version } = JSON.parse(commit?.[`v${at}`]?.object?.text); if (typeof version === 'string' && version) return version; } catch { /* the next file */ }
  }
  return null;
};
// Whether `now` is a later version than `before`: a branch behind its base still holds an older one, and changes none.
function isLater(now, before) {
  const [one, other] = [now, before].map(text => text.split(/[.+-]/).map(Number));
  const at = one.findIndex((part, index) => part !== other[index]);
  return at >= 0 && one[at] > (other[at] ?? 0);
}
// The checks of a commit as { passed, all, waiting, failed: [names] }, the newest run of each name; null when not all
// of them were read.
function checksOf(rollup) {
  const { totalCount, nodes } = rollup?.contexts ?? {};
  if (!Array.isArray(nodes) || !nodes.length || nodes.length !== totalCount) return null;
  const newest = new Map();
  for (const node of nodes) {
    const name = node.name ?? node.context;
    const key = `${node.checkSuite?.workflowRun?.workflow?.name ?? ''}/${name}`;
    if (!newest.has(key) || String(node.startedAt ?? '') >= String(newest.get(key).startedAt ?? '')) newest.set(key, { ...node, name });
  }
  const runs = [...newest.values()].map(({ name, status, conclusion, state }) => ({ name, end: state ?? (status === 'COMPLETED' ? conclusion : 'PENDING') }));
  const [good, waits] = [['SUCCESS', 'NEUTRAL', 'SKIPPED'], ['PENDING', 'EXPECTED']];
  return { all: runs.length, passed: runs.filter(run => good.includes(run.end)).length, waiting: runs.filter(run => waits.includes(run.end)).length,
    failed: runs.filter(run => !good.includes(run.end) && !waits.includes(run.end)).map(run => run.name) };
}
// A merge train's members as its own page lists them: { pr, tier }; none when a row of that table is not read, so a member
// is never left out unsaid.
function membersIn(body) {
  const members = [...String(body).matchAll(new RegExp(String.raw`^\|\s*#(\d{1,7})\s*\|[^|\n]*\|\s*(${TIERS})\s*\|`, 'gm'))].map(([, pr, tier]) => ({ pr: Number(pr), tier }));
  return members.length === [...String(body).matchAll(/^\|\s*#\d+\s*\|/gm)].length ? members : [];
}

// What GitHub says of a merge, each fact null where it was not read: `query(text, variables)` gives a GraphQL answer's
// data and throws when there is none.
function factsOf({ repository, pr, sha }, query) {
  const [owner, name] = repository.split('/');
  let found;
  try { found = query(FACTS, { owner, name, pr, head: sha })?.repository; } catch { return {}; }
  const pull = found?.pullRequest;
  if (!pull) return {};
  const body = String(pull.body ?? '');
  const train = /^Merge train\b/i.test(String(pull.title));
  const members = train ? membersIn(body) : [];
  if (members.length) {
    try {
      const titles = query(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${members.map(member => `m${member.pr}: pullRequest(number: ${member.pr}) { title }`).join(' ')} } }`, { owner, name })?.repository;
      for (const member of members) member.title = oneLine(titles?.[`m${member.pr}`]?.title);
    } catch { /* named by number and tier alone */ }
  }
  const [version, before] = [versionIn(found.object), versionIn(pull.baseRef?.target)];
  return {
    read: true, train, members, base: pull.baseRefName, title: train ? null : oneLine(pull.title),
    // Another head is on GitHub now, so this one is not what would land.
    moved: pull.headRefOid && pull.headRefOid !== sha ? pull.headRefOid : null,
    version: version && before ? { now: version, changed: isLater(version, before) } : null,
    tier: new RegExp(String.raw`^\W*Tier:\W*(${TIERS})\b`, 'm').exec(body)?.[1] ?? null,
    // Every line on testing has to say so.
    untested: /^UAT:/m.test(body) && [...body.matchAll(/^UAT:(.*)$/gm)].every(([, says]) => /^\s*NOT_REQUIRED\b/.test(says)),
    checks: checksOf(found.object?.statusCheckRollup),
  };
}

// ---- the layout ----

// How the owner approves it, by app. A bare number counts in that repository's own folder only (`here`).
function howTo(app, { repository, pr, sha }, here) {
  if (app === 'projects') return `Tap Merge on the project's own card, "${require('./toolkit-projects-cloud.cjs').mergeCardQuestion(repository, pr, sha)}".`;
  const typed = `Type \`merge ${here ? pr : `${repository}#${pr}`}\` as your whole message`;
  return app === 'claude-code' ? `${typed}, or send anything and I'll put the card up.` : `${typed}.`;
}
const listOf = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

// One merge as one item of the list, without its number. The title names no other pull request, so the item is known as
// this one's (toolkit-owner-held-steps.cjs).
function layout(merge, { facts = {}, app = 'claude-code', here = false } = {}) {
  const { pr, sha } = merge;
  const { version, checks, members = [], moved } = facts;
  const release = version ? (version.changed ? `, ${version.now}` : '') : `, ${blank('its version, or that it changes none')}`;
  const lands = !facts.read ? blank('that it lands alone with its tier, or each member with its tier') : facts.train
    ? members.length ? `${listOf(members.map(member => `PR #${member.pr}${member.title ? ` ${member.title}` : ''} (${member.tier})`))}.` : blank('each member with its tier')
    : `this pull request alone (${facts.tier ?? blank('its tier')}).`;
  const ran = !checks ? blank('what its checks say')
    : checks.passed === checks.all ? `All ${checks.all} passed`
      : `${checks.passed} of ${checks.all} passed${checks.waiting ? `, ${checks.waiting} still running` : ''}${checks.failed.length ? `, failed: ${checks.failed.join(', ')}` : ''}`;
  const says = {
    'What it does': blank('what is different for you, before and after, in plain words'),
    'What lands': `${lands} ${blank('what updates on your computers, and what you must do for it')}`,
    Checks: `${ran} on ${sha}.${moved ? ` ${blank(`the head on GitHub is ${moved} now, so read this merge again`)}` : ''}`,
    'Known gaps': blank('each gap and where it is tracked, or none'),
    Undo: `Revert the merge commit of PR ${pr}.`,
    'Your testing': facts.untested ? 'None.' : blank('what you test and when, or none'),
  };
  return [`**PR ${pr}: ${facts.title || blank('its plain name')}${release}:** ${howTo(app, merge, here)}`, ...SECTIONS.map(name => `   - **${name}:** ${says[name]}`)].join('\n');
}

// ---- reading it back ----

const HEADS = new RegExp(String.raw`(?<![\p{L}\p{N}])(${SECTIONS.join('|')}):`, 'gu');
// The sections a step's text has, in any order.
const sectionsIn = text => new Set([...String(text).matchAll(HEADS)].map(([, name]) => name));
// Whether a step is a merge in this layout, one of its sections or two left out included.
const isMerge = ({ step }) => sectionsIn(step).size >= 4;
// What a step in this layout says before its first section, and whether words start with how to approve it (howTo).
const headIn = step => (sectionsIn(step).size ? step.slice(0, step.search(HEADS)) : step);
const approves = words => /^[\s:.]*(?:type [`'"]?merge (?:[\w.-]+\/[\w.-]+#)?\d|tap merge on the project's own card\b)/i.test(words);
// The blanks still in a text, by what goes in them.
const blanksIn = text => [...String(text).matchAll(BLANK)].map(([, what]) => what);
// Whether `now`, the newer words of a merge kept as `kept`, lost a section of it.
const isShorter = (kept, now) => isMerge(kept) && [...sectionsIn(kept.step)].some(name => !sectionsIn(now.step).has(name));
// What of a step in this layout may ask the owner for more than the merge: how to approve it, its gaps and their testing.
// The rest tells of the merge.
const TOLD = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:What it does|What lands|Checks|Undo): .*?(?=\s(?:-\s)?(?:${SECTIONS.join('|')}): |$)`, 'gu');
const asksIn = step => step.replace(TOLD, ' ');

// ---- the merge hold's answer, and the command ----

// The query for a transport ({ request }) that ends at `until`, on performance.now()'s clock.
const queryOf = (transport, until) => (query, variables) => {
  const left = until - performance.now();
  if (left < 1) throw new Error('out of time');
  const { status, json } = transport().request('POST', 'graphql', { query, variables }, { timeoutMs: left });
  if (status !== 200 || !json?.data) throw new Error('not read');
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
// A merge's item with what GitHub says filled in. What cannot be read in time is a blank.
function itemFor(merge, { cwd = process.cwd(), environment = process.env, app = 'claude-code', transport = transportIn(cwd, environment), until = Infinity } = {}) {
  const facts = factsOf(merge, queryOf(transport, Math.min(until, performance.now() + READ_MS)));
  return layout(merge, { facts, app, here: isHere(merge.repository, cwd) });
}
// What the merge hold adds where it asks for a typed line, for an app that gives it no sign that the owner is away.
const HOW_IT_WAITS = `Where the user is away and it waits on a **Needs you:** list, it goes there as one item, as node "${__filename.replace(/\\/g, '/')}" <pr> --repo <owner/name> prints it.`;

const USAGE = 'Usage: toolkit-needs-you-merge.cjs <pr> --repo <owner/name> [--head <full SHA>]';
function main(args, { cwd = process.cwd(), environment = process.env, transport = transportIn(cwd, environment), stdout = process.stdout, stderr = process.stderr } = {}) {
  const given = /^#?([1-9]\d{0,6}) --repo ([\w.-]+\/[\w.-]+)(?: --head ([0-9a-f]{40}))?$/i.exec(args.join(' '));
  if (!given) { stderr.write(`${USAGE}\n`); return 1; }
  const [pr, repository] = [Number(given[1]), given[2]];
  let sha = given[3]?.toLowerCase();
  try { sha ??= transport().request('GET', `repos/${repository}/pulls/${pr}`, undefined, { timeoutMs: READ_MS }).json?.head?.sha; } catch { /* said below */ }
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) { stderr.write(`The head of ${repository}#${pr} could not be read from GitHub. Name it with --head <full SHA>.\n`); return 1; }
  const app = environment.CLAUDE_CODE_REMOTE === 'true' ? 'projects' : require('./agent-host-markers.cjs').detectAgentHost(environment);
  stdout.write(`${itemFor({ repository, pr, sha }, { cwd, environment, app, transport })}\n`);
  return 0;
}

module.exports = Object.freeze({ HOW_IT_WAITS, READ_MS, SECTIONS, approves, asksIn, blanksIn, factsOf, headIn, isMerge, isShorter, itemFor, layout, main });

if (require.main === module) process.exitCode = main(process.argv.slice(2));
