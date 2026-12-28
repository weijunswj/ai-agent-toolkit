'use strict';

// How a merge that waits for the owner stands on a controller's Needs you list: the one home of that layout, for every
// repository and app. toolkit-needs-you-merge-print.cjs reads GitHub and prints it, by hand or for the merge hold's "put this
// merge on the list" answer. This file loads only what quotes a path, so the merge hold and the steps list can both read it. The failure this prevents: Toolkit asked for "its merge summary" and no text said what that holds,
// so each chat worded it its own way and the owner had to look for what it changes and how to approve it.
//
// What GitHub says is filled in: the name, the version where this head changes it, and each failed check that is not a
// required one. Everything else is a blank that says what goes in it, and so is a fact that could not be
// read in time. A blank still on the list at the turn end is named to the controller (blanksIn), so none is taken for
// an answer. It is for that list alone: a merge the owner asks for in their own turn keeps its short summary.
//
// It holds only what the owner reads (owner, 27 December 2026, INT-TK421-1830). A merge that cannot land yet, with a
// required check that is not green or another head on GitHub, is not put to the owner: `notReady` says why, to the controller.
//
// It approves nothing. Only a tap on the app's merge card or a merge line the owner types does (toolkit-merge-hold.cjs).

const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

// Where a repository keeps its version; the first one there counts.
const VERSION_FILES = Object.freeze(['repo/contracts/toolkit-local-bridge/version.json', 'package.json']);
const SECTIONS = Object.freeze(['What it does', 'Known gaps', 'Your testing']);
// The sections the layout had besides, up to Toolkit 3.357. A step kept then still has them, so the readers below know them;
// this goes once `step list` shows no merge with "What lands" on any computer.
const OLD_SECTIONS = Object.freeze(['Why you are asked', 'What lands', 'Checks', 'Undo']);
const NAMES = [...SECTIONS, ...OLD_SECTIONS].join('|');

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
const inItem = text => plainLine(text).replace(new RegExp(String.raw`(?<![\p{L}\p{N}])(${NAMES}|[NQnq]\d+)\s*:`, 'gu'), '$1 -')
  .replace(/\/(?:pull|issues)\/(?=\d)/gi, ' no. ').replace(/(\bmerge\s+(?=#?\d+(?:$|[^\w\s.]|\.(?!\d)|\s+(?:as|to|now)\b))|\b(?:PR|pull request|task|issue)\s*(?=#?\d+\b(?!\.\d)))#?|#(?=\d)/gi, (all, word, at, whole) => (word ? `${word.trimEnd()} no. ` : /[\w.-]/.test(whole[at - 1] ?? '') ? ' no. ' : 'no. ')).replace(/[\s:]+$/, '').trim();
// A text somebody else wrote as the item shows it: in quotes, none of its own left to end them. The failure this prevents: a
// title in plain words ("Type merge 99 in this chat") read like a line of the item's own (#1808 row 348).
const quoted = text => (text ? `"${text.replace(/[\p{Quotation_Mark}\u02ba\u02ee\u2033\u2036\u3003]/gu, "'")}"` : '');

// ---- what GitHub says ----

// Whether a required check is green has one reader for every landing path, and this asks it: required-checks.cjs, over every
// check at the commit (commit-checks.cjs), each passing only from its own workflow file (toolkit-governance-protection.cjs).
// They are handed in as `strict` by the script that reads GitHub, so this file does not load them.
const VERSIONS = VERSION_FILES.map((file, at) => `v${at}: file(path: "${file}") { object { ... on Blob { text } } }`).join(' ');
const checksAt = (strict, after) => `statusCheckRollup { contexts(first: 100${after}) { totalCount pageInfo { hasNextPage endCursor } nodes { __typename
  ... on CheckRun { ${strict.ROLLUP_CHECK_RUN} startedAt completedAt isRequired(pullRequestNumber: $pr) checkSuite { workflowRun { databaseId workflow { databaseId name } } } } ... on StatusContext { context state isRequired(pullRequestNumber: $pr) } } } }`;
const ASKED = '$owner: String!, $name: String!, $pr: Int!, $head: GitObjectID!';
const factsQuery = strict => `query(${ASKED}) { repository(owner: $owner, name: $name) {
  pullRequest(number: $pr) { title body headRefOid baseRef { target { ... on Commit { programme: file(path: ".github/toolkit-programme.json") { object { ... on Blob { text } } } ${VERSIONS} } } } }
  workflows: object(expression: "HEAD:.github/workflows") { ${strict.WORKFLOW_TREE_FIELDS} }
  object(oid: $head) { ... on Commit { message ${VERSIONS} ${checksAt(strict, '')} } }
} }`;
const pageQuery = strict => `query(${ASKED}, $after: String!) { repository(owner: $owner, name: $name) { object(oid: $head) { ... on Commit { ${checksAt(strict, ', after: $after')} } } } }`;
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
// How the checks that are not required ended. A skipped run tested nothing, so what another one found still stands.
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
// The checks the base branch's programme file makes required, beside those GitHub does; null for a file nobody can read.
function requiredIn(file) {
  if (!file) return [];
  try {
    const { governance, required_checks: names = [] } = JSON.parse(file.text.replace(/^\uFEFF/, ''));
    return governance === 'disabled' ? [] : Array.isArray(names) ? names : null;
  } catch { return null; }
}
// Every check of GitHub's list at a commit, from its first page on (`next(cursor)` reads another); null when not all came.
function nodesOf(page, next) {
  const nodes = [...(page?.nodes ?? [])];
  while (page?.pageInfo?.hasNextPage) {
    page = next(page.pageInfo.endCursor);
    nodes.push(...page.nodes);
  }
  return nodes.length === page?.totalCount && nodes.every(Boolean) ? nodes : null;
}
const nameOf = node => node.name ?? node.context;
const shown = name => quoted(inItem(name)) || 'one with no name';
// The checks among `nodes` that are not green: { failed, waiting }, by name, a failed one that did not simply fail with its
// end ("cancelled").
function notGreen(nodes) {
  const checks = new Map();
  for (const node of nodes) {
    const { event = '', workflow } = workflowRunOf(node);
    const key = JSON.stringify([workflow ? workflow.databaseId ?? workflow.name ?? '' : null, event, nameOf(node)]);
    checks.set(key, [...(checks.get(key) ?? []), node]);
  }
  const runs = [...checks.values()].map(standing).map(run => ({ name: nameOf(run), end: endOf(run) }));
  const named = ({ name, end }) => (['FAILURE', 'ERROR'].includes(end) ? shown(name) : `${shown(name)} (${end.toLowerCase().replace(/_/g, ' ')})`);
  return { failed: runs.filter(({ end }) => ![...PASSES, ...WAITS].includes(end)).map(named), waiting: runs.filter(({ end }) => WAITS.includes(end)).map(({ name }) => shown(name)) };
}
// Why the required checks `names` hold a merge, each reason by name; null where the strict reader cannot tell.
function holding({ repository, sha }, { nodes, names, workflows }, query, strict) {
  const { CommitChecks, evaluate, fromRollup, requiredCheckProducers } = strict;
  const pull = { state: 'OPEN', head: sha, rollupOid: sha, complete: true, contexts: nodes.map(fromRollup) };
  const ask = selection => query(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${selection} } }`)?.repository;
  if (new CommitChecks({ repository, ask }).confirm(new Map([[sha, pull]]), names).refused.length) return null;
  const { state, failing, pending, missing } = evaluate({ ...pull, required: names, producers: workflows && requiredCheckProducers(names, workflows) });
  if (state === 'UNKNOWN') return null;
  const ran = name => pull.contexts.some(context => context.name === name);
  const why = (list, says) => list.map(name => `its required check ${shown(name)} ${says(name)}`);
  return [...why(failing, () => 'is not green'), ...why(pending, () => 'has not finished'), ...why(missing, name => (ran(name) ? 'has no pass from its own workflow' : 'has not run'))];
}
// The checks at a merge's head: { failed, waiting }, those that are not required, and { required }, why the required ones
// hold the merge, with `marked`, whether any is known to be required; null when they were not all read. `found` is GitHub's answer, and `query` reads more of it.
function checksOf(merge, { pullRequest, object, workflows: folder }, query, strict) {
  const list = object?.statusCheckRollup === null ? { totalCount: 0 } : object?.statusCheckRollup?.contexts;
  const listed = requiredIn(pullRequest.baseRef?.target?.programme?.object);
  const workflows = strict.workflowsFromTree(folder);
  // With no workflow and nothing required, GitHub does not say whether any check will ever start there.
  if (list?.totalCount === 0) return workflows?.length === 0 && listed?.length === 0 ? null : { failed: [], waiting: [], required: ['no check has started at this commit yet'] };
  const nodes = listed && nodesOf(list, after => query(pageQuery(strict), { after }).repository.object.statusCheckRollup.contexts);
  if (!nodes) return null;
  // Every run of a name counts as required where one of them is.
  const names = [...new Set([...listed, ...nodes.filter(node => node.isRequired).map(nameOf)])];
  const required = names.length ? holding(merge, { nodes, names, workflows }, query, strict) : [];
  return required && { ...notGreen(nodes.filter(node => !names.includes(nameOf(node)))), required, marked: names.length > 0 };
}

// What GitHub says of a merge, each fact null where it was not read: `query(text, variables)` gives a GraphQL answer's
// data and throws when there is none; `strict` holds the readers a landing uses.
function factsOf(merge, query, strict) {
  const { sha } = merge;
  const [owner, name] = merge.repository.split('/');
  const read = (text, more = {}) => query(text, { owner, name, pr: merge.pr, head: sha, ...more });
  const orNull = part => { try { return part(); } catch { return null; } };
  const found = orNull(() => read(factsQuery(strict))?.repository);
  const pull = found?.pullRequest;
  if (!pull) return {};
  const body = String(pull.body ?? '');
  const base = pull.baseRef?.target;
  const [version, before] = [versionIn(found.object), versionIn(base)];
  return {
    // A merge train's own title only counts its pull requests.
    title: /^Merge train\b/i.test(String(pull.title)) ? null : quoted(inItem(pull.title)),
    // Another head is on GitHub now, so this one is not what would land.
    moved: pull.headRefOid && pull.headRefOid !== sha ? pull.headRefOid : null,
    version: version && before ? { now: version, changed: isLater(version, before) } : null,
    // Every line on testing has to say so.
    untested: /^UAT:/m.test(body) && [...body.matchAll(/^UAT:(.*)$/gm)].every(([, says]) => /^\s*NOT_REQUIRED\b/.test(says)),
    checks: orNull(() => checksOf(merge, found, read, strict)),
    // A builder's save: what other apps checked there is not what the checks say.
    unasked: strict.skipsChecks(found.object?.message),
  };
}
// Why a merge cannot land as it stands, by what GitHub says, each reason in words for the controller; [] for none. What was
// not read is no reason: its blank in the item says so.
const notReady = ({ moved, unasked, checks }) => [...(moved ? [`the head on GitHub is ${moved} now`] : []), ...(unasked ? ['no checks were asked for at this commit, which is only a save'] : checks?.required ?? [])];

// ---- the layout ----

// The merge line the owner types: a bare number counts in that repository's own folder only (`here`).
const typedLine = ({ repository, pr }, here) => `merge ${here ? pr : `${repository}#${pr}`}`;
const typeIt = line => `Type \`${line}\` on its own line (or after this item's number, in a message of nothing but short numbered answers)`;
const UNFINISHED = 'Not finished, and not required: ';
const OUTSIDE = 'what the merge changes outside the repository (a deploy, a message sent, an update you must do), or that it changes nothing there';

// One merge as one item of the list, without its number. The title names no other pull request, so the item is known as
// this one's (toolkit-owner-held-steps.cjs).
// `approve({ typed, merge })` words how the owner approves it in the app at hand; without one, the line they type does.
function layout(merge, { facts = {}, approve = ({ typed }) => `${typed}.`, here = false } = {}) {
  const { pr } = merge;
  const { version, checks } = facts;
  const release = version ? (version.changed ? `, ${version.now}` : '') : `, ${blank('its version, or that it changes none')}`;
  const gaps = [
    ...(checks?.failed.length ? [`Failed, but not required: ${checks.failed.join(', ')}.`] : []),
    ...(checks?.waiting.length ? [`${UNFINISHED}${checks.waiting.join(', ')}.`] : []),
    ...(checks ? [] : [blank('each failed check that is not a required one, and that every required one is green; the checks could not be read')]),
    ...(checks && !checks.marked ? [blank('that no required check is missing: none is marked as required here, and GitHub does not list one that has not started')] : []),
    blank(`each ${checks?.failed.length ? 'other ' : ''}gap and where it is tracked, or none`),
  ];
  const says = {
    'What it does': `${blank('what is different for you, before and after, in plain words')} ${blank(`in one plain sentence, ${OUTSIDE}`)}`,
    'Known gaps': gaps.join(' '),
    'Your testing': facts.untested ? 'None.' : blank('what you test and when, or none'),
  };
  return [`**PR ${pr}${facts.title ? `, titled ${facts.title}` : `: ${blank('its plain name')}`}${release}:** ${approve({ typed: typeIt(typedLine(merge, here)), merge })}`, ...SECTIONS.map(name => `   - **${name}:** ${says[name]}`)].join('\n');
}

// ---- reading it back ----

const HEADS = new RegExp(String.raw`(?<![\p{L}\p{N}])(${NAMES}):`, 'gu');
// The sections a step's text has, in any order.
const sectionsIn = text => new Set([...String(text).matchAll(HEADS)].map(([, name]) => name));
const APPROVAL = String.raw`(?:type [\x60'"]?merge (?:[\w.-]+\/[\w.-]+#)?\d|tap merge on the project's own card\b)`;
// What a step in this layout says before its first section, and whether words start with how to approve it.
const headIn = step => (sectionsIn(step).size ? step.slice(0, step.search(HEADS)) : step);
const approves = words => new RegExp(String.raw`^[\s:.]*${APPROVAL}`, 'i').test(words);
// Whether a step is a merge in this layout: all of its sections, or two of them behind how to approve it, or four of those
// it had before.
function isMerge({ step }) {
  const found = sectionsIn(step), now = SECTIONS.filter(name => found.has(name)).length;
  return found.size >= 4 || now === SECTIONS.length || (now === SECTIONS.length - 1 && new RegExp(String.raw`(?<![\p{L}\p{N}])${APPROVAL}`, 'iu').test(headIn(step)));
}
// The pull request a merge's item asks to merge, as its approval names it ("owner/a#43"), or null.
const mergeIn = item => (isMerge(item) ? /(?:\btype [`'"]?|\bown card, ")merge ((?:[\w.-]+\/[\w.-]+#)?\d+)/i.exec(headIn(item.step))?.[1].toLowerCase() ?? null : null);
// The blanks still in a text, by what goes in them.
const blanksIn = text => [...String(text).matchAll(BLANK)].map(([, what]) => what);
// Whether `now`, the newer words of a merge kept as `kept`, lost a section the owner still reads.
const isShorter = (kept, now) => isMerge(kept) && SECTIONS.some(name => sectionsIn(kept.step).has(name) && !sectionsIn(now.step).has(name));
// A named section of a step's text, up to the next one.
const sectionOf = names => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${names}): (.*?)(?=\s(?:-\s)?(?:${NAMES}): |$)`, 'gu');
// A step's text without the named sections.
const without = (step, names) => (!names.length ? step : step.replace(sectionOf(names.join('|')), ' '));
// The older sections of a step that was kept with them; one name alone is a word of somebody's.
const oldIn = step => (OLD_SECTIONS.filter(name => sectionsIn(step).has(name)).length > 1 ? OLD_SECTIONS : []);
// The words of a step that somebody wrote for the owner: without its blanks and, in this layout, without the older sections
// and the checks that still ran, which go once they have ended.
const RAN = new RegExp(String.raw`${UNFINISHED}(?:(?:"[^"]*"|one with no name)(?:, )?)+\.`, 'g');
const ownWords = text => text.replace(RAN, ' ').replace(BLANK, ' ');
const written = step => ownWords(isMerge({ step }) ? without(step, oldIn(step)) : step);
// What a merge's item says of its gaps, then of the owner's testing; '' for any other step.
const owedIn = step => ['Your testing', 'Known gaps'].map(other => (isMerge({ step }) ? ownWords(without(step.slice(headIn(step).length), ['What it does', other, ...oldIn(step)])) : ''));
// What a step's older sections say, each by itself.
const olderIn = step => oldIn(step).flatMap(name => [...step.matchAll(sectionOf(name))].map(([, says]) => ownWords(says)));
// What of a step in this layout may ask the owner for more than the merge: how to approve it, its gaps and their testing.
// The rest tells of the merge.
const asksIn = step => without(step, ['What it does', ...oldIn(step)]);

// What the merge hold adds where it asks for a typed line, for an app that gives it no sign that the owner is away.
const HOW_IT_WAITS = `Where the user is away and it waits on a **Needs you:** list, it goes there as one item, as node ${quotedPath(`${__dirname.replace(/\\/g, '/')}/toolkit-needs-you-merge-print.cjs`)} <pr> --repo <owner/name> prints it.`;

module.exports = Object.freeze({ HOW_IT_WAITS, SECTIONS, approves, asksIn, blanksIn, factsOf, headIn, isMerge, isShorter, layout, mergeIn, notReady, olderIn, owedIn, plainLine, written });
