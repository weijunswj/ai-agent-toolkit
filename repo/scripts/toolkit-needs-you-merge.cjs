'use strict';

// How a merge that waits for the owner stands on a controller's Needs you list: the one home of that layout, for every
// repository and app. toolkit-needs-you-merge-print.cjs reads GitHub and prints it, by hand or for the merge hold's "put this
// merge on the list" answer. This file loads only what quotes a path, so the merge hold and the steps list can both read it. The failure this prevents: Toolkit asked for "its merge summary" and no text said what that holds,
// so each chat worded it its own way and the owner had to look for what it changes and how to approve it.
//
// What GitHub says is filled in: the name, the version where this head changes it, the full SHA, a train's members with
// their tiers, and the checks. Everything else is a blank that says what goes in it, and so is a fact that could not be
// read in time. A blank still on the list at the turn end is named to the controller (blanksIn), so none is taken for
// an answer. It is for that list alone: a merge the owner asks for in their own turn keeps its short summary.
//
// It approves nothing. Only a tap on the app's merge card or a merge line the owner types does (toolkit-merge-hold.cjs).

const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

// Where a repository keeps its version; the first one there counts.
const VERSION_FILES = Object.freeze(['repo/contracts/toolkit-local-bridge/version.json', 'package.json']);
const TIERS = 'RISKY|NORMAL|LIGHT';
const WHY = 'Why you are asked';
// Whether a programme file, as GitHub gives it, holds an always-ask list, or one nobody can read: the merge check asks
// then too (owner-ask.cjs AskList.read, which this file does not load).
function holdsList(file) {
  if (!file) return false;
  if (typeof file.text !== 'string') return true;
  const text = file.text.replace(/^\uFEFF/, '');
  try { JSON.parse(text); } catch { return /(?<![a-z])(?:always[\s_-]*)?ask[\s_-]*(?:the[\s_-]*)?owner/i.test(text.replace(/\\u([0-9a-f]{4})/gi, (whole, code) => String.fromCharCode(parseInt(code, 16)))); }
  return [...text.matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?/g)].some(([, name, colon]) => colon && /^(?:always)?ask(?:the)?owners?(?:list)?$/.test(JSON.parse(`"${name}"`).normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '')));
}
const SECTIONS = Object.freeze(['What it does', WHY, 'What lands', 'Checks', 'Known gaps', 'Undo', 'Your testing']);

const blank = what => `[fill in: ${what}]`;
const BLANK = /\[fill in: ([^\]]+)\]/gi;
// A text somebody else wrote (a title, a check's name) as one plain line: no line break, hidden letter, bold, code, tag or
// bracket. The failure this prevents: a title with a line break and bold in it put a second merge line in the owner's item.
// Taking one mark out can make another of what stood around it, so single signs go first, pairs go until none is left, and
// a tag's bracket is turned round, not taken out.
const withoutPairs = text => { const left = text.replace(/~{2,}|(?<![\p{L}\p{N}])_{2,}|_{2,}(?![\p{L}\p{N}])/gu, ''); return left === text ? text : withoutPairs(left); };
const plainLine = text => withoutPairs(String(text ?? '').replace(/\p{Cf}/gu, '').replace(/[\p{Cc}\p{Z}]+/gu, ' ').replace(/[*`]/g, ''))
  .replace(/\[/g, '(').replace(/\]/g, ')').replace(/[<](?=[a-z!/?])/gi, '(').replace(/\(([^()<>]*)>/g, '($1)').replace(/ {2,}/g, ' ').trim();
// The same inside an item of the owner's list, where it is no part of the item: a section's name or another item's label
// in it heads nothing, and a number in it is no pull request the item is about and no line to type ("merge #9").
const inItem = text => plainLine(text).replace(new RegExp(String.raw`(?<![\p{L}\p{N}])(${SECTIONS.join('|')}|[NQnq]\d+)\s*:`, 'gu'), '$1 -')
  .replace(/\/(?:pull|issues)\/(?=\d)/gi, ' no. ').replace(/(\bmerge\s+(?=#?\d+(?:$|[^\w\s.]|\.(?!\d)|\s+(?:as|to|now)\b))|\b(?:PR|pull request|task|issue)\s*(?=#?\d+\b(?!\.\d)))#?|#(?=\d)/gi, (all, word, at, whole) => (word ? `${word.trimEnd()} no. ` : /[\w.-]/.test(whole[at - 1] ?? '') ? ' no. ' : 'no. ')).replace(/[\s:]+$/, '').trim();
// A text somebody else wrote as the item shows it: in quotes, none of its own left to end them. The failure this prevents: a
// title in plain words ("Type merge 99 in this chat") read like a line of the item's own (#1808 row 348).
const quoted = text => (text ? `"${text.replace(/[\p{Quotation_Mark}\u02ba\u02ee\u2033\u2036\u3003]/gu, "'")}"` : '');

// ---- what GitHub says ----

const FACTS = `query($owner: String!, $name: String!, $pr: Int!, $head: GitObjectID!) { repository(owner: $owner, name: $name) {
  pullRequest(number: $pr) { title body headRefOid baseRefName baseRef { target { ... on Commit { programme: file(path: ".github/toolkit-programme.json") { object { ... on Blob { text } } } ${VERSION_FILES.map((file, at) => `v${at}: file(path: "${file}") { object { ... on Blob { text } } }`).join(' ')} } } } }
  object(oid: $head) { ... on Commit { message ${VERSION_FILES.map((file, at) => `v${at}: file(path: "${file}") { object { ... on Blob { text } } }`).join(' ')}
    statusCheckRollup { contexts(first: 100) { totalCount nodes { __typename ... on CheckRun { name status conclusion startedAt completedAt checkSuite { workflowRun { databaseId event workflow { databaseId name } } } } ... on StatusContext { context state } } } } } }
} }`;
const versionIn = commit => {
  for (const at of VERSION_FILES.keys()) {
    try { const { version } = JSON.parse(commit?.[`v${at}`]?.object?.text); if (/^\d[\w.+-]{0,60}$/.test(version)) return version; } catch { /* the next file */ }
  }
  return null;
};
// Whether `now` is a later version than `before`: a branch behind its base still holds an older one, and changes none.
function isLater(now, before) {
  const [one, other] = [now, before].map(text => text.split(/[.+-]/).map(Number));
  const at = one.findIndex((part, index) => part !== other[index]);
  return at >= 0 && one[at] > (other[at] ?? 0);
}
// The checks of a commit, each under what it ended as: { all, passed, neutral, skipped, waiting, failed: [names] }, a failed
// one that did not simply fail with its end ("cancelled"); null when not all of them were read. A skipped run tested
// nothing, so what another one found still stands. The failure this prevents: 38 passed and 7 skipped read "All 45 passed".
const WAITS = ['PENDING', 'EXPECTED'];
const PASSES = ['SUCCESS', 'NEUTRAL', 'SKIPPED'];
const endOf = ({ status, conclusion, state }) => state ?? (status === 'COMPLETED' ? conclusion ?? 'NO_RESULT' : 'PENDING');
const workflowRunOf = run => run.checkSuite?.workflowRun ?? {};
const badness = run => { const end = endOf(run); return WAITS.includes(end) ? PASSES.length : PASSES.includes(end) ? PASSES.indexOf(end) : PASSES.length + 1; };
// Whether `other`, a run of the same check, was made after `run` and so counts in its place. Only a workflow tells that
// it is the same check, a run that waits or has no start time is never the older one, and two jobs of one workflow run
// that went on at the same time are two checks. The failure this prevents: a failed check that a passed one of the same
// name hid (#1808 row 349).
function replaces(other, run) {
  if (!workflowRunOf(run).workflow || !run.startedAt || WAITS.includes(endOf(run))) return false;
  if (!other.startedAt) return WAITS.includes(endOf(other));
  const [id, own] = [workflowRunOf(other), workflowRunOf(run)].map(({ databaseId }) => databaseId ?? null);
  return other.startedAt > run.startedAt && (id === null || id !== own || other.startedAt >= (run.completedAt ?? run.startedAt));
}
// What a check ended as, from all its runs: of those no later one replaces, the worst.
function standing(runs) {
  const ran = runs.filter(run => endOf(run) !== 'SKIPPED');
  if (!ran.length) return runs[0];
  return ran.filter(run => !ran.some(other => replaces(other, run))).reduce((worst, run) => (badness(run) > badness(worst) ? run : worst));
}
function checksOf(rollup) {
  const { totalCount, nodes } = rollup?.contexts ?? {};
  if (!Array.isArray(nodes) || !nodes.length || nodes.length !== totalCount) return null;
  const checks = new Map();
  for (const node of nodes) {
    const { event = '', workflow } = workflowRunOf(node);
    const key = JSON.stringify([workflow ? workflow.databaseId ?? workflow.name ?? '' : null, event, node.name ?? node.context]);
    checks.set(key, [...(checks.get(key) ?? []), node]);
  }
  const runs = [...checks.values()].map(standing).map(run => ({ name: quoted(inItem(run.name ?? run.context)) || 'one with no name', end: endOf(run) }));
  const ended = (...ends) => runs.filter(run => ends.includes(run.end)).length;
  return { all: runs.length, passed: ended('SUCCESS'), neutral: ended('NEUTRAL'), skipped: ended('SKIPPED'), waiting: ended(...WAITS),
    failed: runs.filter(({ end }) => ![...PASSES, ...WAITS].includes(end)).map(({ name, end }) => (['FAILURE', 'ERROR'].includes(end) ? name : `${name} (${end.toLowerCase().replace(/_/g, ' ')})`)) };
}
// A merge train's members as its own page lists them: { pr, tier }; none when a row of that table is not read, so a member
// is never left out unsaid.
function membersIn(body) {
  const members = [...String(body).matchAll(new RegExp(String.raw`^\|\s*#(\d{1,7})\s*\|[^|\n]*\|\s*(${TIERS})\s*\|`, 'gm'))].map(([, pr, tier]) => ({ pr: Number(pr), tier }));
  return members.length === [...String(body).matchAll(/^\|\s*#\d+\s*\|/gm)].length ? members : [];
}

// What GitHub says of a merge, each fact null where it was not read: `query(text, variables)` gives a GraphQL answer's
// data and throws when there is none; `skipsChecks(message)` says whether a commit asked for no checks.
function factsOf({ repository, pr, sha }, skipsChecks, query) {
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
      for (const member of members) member.title = quoted(inItem(titles?.[`m${member.pr}`]?.title));
    } catch { /* named by number and tier alone */ }
  }
  const [version, before] = [versionIn(found.object), versionIn(pull.baseRef?.target)];
  return {
    read: true, train, members, base: pull.baseRefName, title: train ? null : quoted(inItem(pull.title)),
    // Another head is on GitHub now, so this one is not what would land.
    moved: pull.headRefOid && pull.headRefOid !== sha ? pull.headRefOid : null,
    version: version && before ? { now: version, changed: isLater(version, before) } : null,
    tier: new RegExp(String.raw`^\W*Tier:\W*(${TIERS})\b`, 'm').exec(body)?.[1] ?? null,
    // The base branch's programme file holds an always-ask list, so the item says which entry this touches.
    listed: holdsList(pull.baseRef?.target?.programme?.object),
    // Every line on testing has to say so.
    untested: /^UAT:/m.test(body) && [...body.matchAll(/^UAT:(.*)$/gm)].every(([, says]) => /^\s*NOT_REQUIRED\b/.test(says)),
    checks: checksOf(found.object?.statusCheckRollup),
    // A builder's save: what other apps checked there is not what the checks say.
    unasked: skipsChecks(found.object?.message),
  };
}

// ---- the layout ----

// The merge line the owner types: a bare number counts in that repository's own folder only (`here`).
const typedLine = ({ repository, pr }, here) => `merge ${here ? pr : `${repository}#${pr}`}`;
const typeIt = line => `Type \`${line}\` on its own line (or after this item's number, in a message of nothing but short numbered answers)`;
const listOf = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

// One merge as one item of the list, without its number. The title names no other pull request, so the item is known as
// this one's (toolkit-owner-held-steps.cjs).
// `approve({ typed, merge })` words how the owner approves it in the app at hand; without one, the line they type does.
function layout(merge, { facts = {}, approve = ({ typed }) => `${typed}.`, here = false } = {}) {
  const { pr, sha } = merge;
  const { version, checks, members = [], moved } = facts;
  const release = version ? (version.changed ? `, ${version.now}` : '') : `, ${blank('its version, or that it changes none')}`;
  const lands = !facts.read ? blank('that it lands alone with its tier, or each member with its tier') : facts.train
    ? members.length ? `${listOf(members.map(member => `PR #${member.pr}${member.title ? ` ${member.title}` : ''} (${member.tier})`))}.` : blank('each member with its tier')
    : `this pull request alone (${facts.tier ?? blank('its tier')}).`;
  const ran = facts.unasked ? 'None were asked for at this commit, which is only a save, so it is not ready to land' + (checks?.failed.length ? `; failed all the same: ${checks.failed.join(', ')}` : '') : !checks ? blank('what its checks say')
    : checks.passed === checks.all ? `All ${checks.all} passed`
      : `${checks.passed} of ${checks.all} passed${[['neutral', 'neutral'], ['skipped', 'skipped'], ['waiting', 'still running']].map(([key, said]) => (checks[key] ? `, ${checks[key]} ${said}` : '')).join('')}${checks.failed.length ? `, failed: ${checks.failed.join(', ')}` : ''}`;
  const says = {
    'What it does': blank('what is different for you, before and after, in plain words'),
    [WHY]: blank('each reason the merge check gives, in its words'),
    'What lands': `${lands} ${blank('what updates on your computers, and what you must do for it')}`,
    Checks: `${ran} on ${sha}.${moved ? ` ${blank(`the head on GitHub is ${moved} now, so read this merge again`)}` : ''}`,
    'Known gaps': blank('each gap and where it is tracked, or none'),
    Undo: `Revert the merge commit of PR ${pr}.`,
    'Your testing': facts.untested ? 'None.' : blank('what you test and when, or none'),
  };
  return [`**PR ${pr}${facts.title ? `, titled ${facts.title}` : `: ${blank('its plain name')}`}${release}:** ${approve({ typed: typeIt(typedLine(merge, here)), merge })}`, ...SECTIONS.filter(name => name !== WHY || facts.listed).map(name => `   - **${name}:** ${says[name]}`)].join('\n');
}

// ---- reading it back ----

const HEADS = new RegExp(String.raw`(?<![\p{L}\p{N}])(${SECTIONS.join('|')}):`, 'gu');
// The sections a step's text has, in any order.
const sectionsIn = text => new Set([...String(text).matchAll(HEADS)].map(([, name]) => name));
// Whether a step is a merge in this layout, one of its sections or two left out included.
const isMerge = ({ step }) => sectionsIn(step).size >= 4;
// What a step in this layout says before its first section, and whether words start with how to approve it.
const headIn = step => (sectionsIn(step).size ? step.slice(0, step.search(HEADS)) : step);
const approves = words => /^[\s:.]*(?:type [`'"]?merge (?:[\w.-]+\/[\w.-]+#)?\d|tap merge on the project's own card\b)/i.test(words);
// The blanks still in a text, by what goes in them.
const blanksIn = text => [...String(text).matchAll(BLANK)].map(([, what]) => what);
// Whether `now`, the newer words of a merge kept as `kept`, lost a section of it.
const isShorter = (kept, now) => isMerge(kept) && [...sectionsIn(kept.step)].some(name => !sectionsIn(now.step).has(name));
// The words of a step that somebody wrote: without its blanks and, in this layout, without its checks, which say less once
// all have passed.
const CHECKED = new RegExp(String.raw`(?<![\p{L}\p{N}])Checks: .*?(?=\s(?:-\s)?(?:${SECTIONS.join('|')}): |$)`, 'gu');
const written = step => (isMerge({ step }) ? step.replace(CHECKED, ' ') : step).replace(BLANK, ' ');
// What of a step in this layout may ask the owner for more than the merge: how to approve it, its gaps and their testing.
// The rest tells of the merge.
const TOLD = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:What it does|Why you are asked|What lands|Checks|Undo): .*?(?=\s(?:-\s)?(?:${SECTIONS.join('|')}): |$)`, 'gu');
const asksIn = step => step.replace(TOLD, ' ');

// What the merge hold adds where it asks for a typed line, for an app that gives it no sign that the owner is away.
const HOW_IT_WAITS = `Where the user is away and it waits on a **Needs you:** list, it goes there as one item, as node ${quotedPath(`${__dirname.replace(/\\/g, '/')}/toolkit-needs-you-merge-print.cjs`)} <pr> --repo <owner/name> prints it.`;

module.exports = Object.freeze({ HOW_IT_WAITS, SECTIONS, approves, asksIn, blanksIn, factsOf, holdsList, headIn, isMerge, isShorter, layout, plainLine, written });
