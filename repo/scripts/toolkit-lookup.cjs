#!/usr/bin/env node
'use strict';

// Finds the existing rows, decisions, tasks, pull requests, comments and documents closest to a topic in
// the repository of the working folder, so they are read before something is answered, planned or decided
// again. It searches by words, reads only, and writes nothing but a disposable copy on this computer
// (toolkit-lookup-copy.cjs). It works with Toolkit's GitHub governance on or off.
//
// Usage: node repo/scripts/toolkit-lookup.cjs --find "<topic>" [--receipts]
//        node repo/scripts/toolkit-lookup.cjs --name <decision tag, #number or GitHub link>
//        node repo/scripts/toolkit-lookup.cjs --affected <draft file, decision tag or link> [--find "<your own words>"]
//        node repo/scripts/toolkit-lookup.cjs --accepted <file, folder, finding family, or . for all>
//        node repo/scripts/toolkit-lookup.cjs --refresh
//   --find      the closest records, newest wording checked on GitHub.
//   --receipts  also lists the records Toolkit writes about its own steps (takeovers, verdicts, page archives).
//   --name      one record, what it names and what names it.
//   --affected  the open rows a new or changed decision may have made wrong: a first list, never all of them.
//   --accepted  the rare Lows reviews accepted with no row there (review-cap.cjs), so one is known when it is seen for real.
//   --refresh   reads GitHub for the copy and prints nothing else; the message hook starts it.
// Exit 0: looked (finding nothing included). 1: could not look. 2: bad arguments.

const fs = require('node:fs');
const path = require('node:path');
const { governanceState, mergedBindingRead, readIdentity, remoteSlug, isGitHubHost } = require('./toolkit-governance-state.cjs');
const { managedScript } = require('./toolkit-user-state.cjs');
const { RecordNames } = require('./toolkit-lookup-names.cjs');
const { CommitSource, DocumentSource, GitHubSource } = require('./toolkit-lookup-sources.cjs');
const { DisposableCopy } = require('./toolkit-lookup-copy.cjs');
const { Lookup } = require('./toolkit-lookup-finder.cjs');
const { ownName } = require('./toolkit-lookup-records.cjs');
const { lineOf, linesWithin, minuteOf, plainLine } = require('./toolkit-lookup-lines.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

// The command's own answers are read once, on request, so they may be longer than the message hook's.
const ANSWER_BYTES = 6000;
const LIST_BYTES = 12000;
const DRAFT_BYTES = 64 * 1024;

const command = args => `node ${quotedPath(managedScript('toolkit-lookup.cjs').replaceAll('\\', '/'))} ${args}`;

// The repository of a folder and the names its records use: { root, repository, names, governed }, or { problem }.
function contextOf(cwd) {
  const identity = readIdentity(cwd);
  if (!identity.root) return { problem: 'this folder is not in a Git repository' };
  const repository = identity.valid && isGitHubHost(identity.remote.host) ? remoteSlug(identity.remote) : null;
  if (!repository) return { problem: 'this repository has no readable GitHub origin' };
  const { state } = governanceState(identity.root);
  if (['ERROR', 'UNAVAILABLE'].includes(state)) return { root: identity.root, repository, governed: false, names: new RecordNames({ reason: 'the programme file could not be read' }) };
  if (state !== 'ENABLED') return { root: identity.root, repository, governed: false, names: new RecordNames() };
  const { binding } = mergedBindingRead(identity.root);
  if (!binding) return { root: identity.root, repository, governed: true, names: new RecordNames({ reason: 'the programme file could not be read' }) };
  return { root: identity.root, repository, governed: true, names: new RecordNames({ parents: binding.parents || [binding].map(({ parent_issue: issue, record_prefix }) => ({ issue, record_prefix })) }) };
}

// The lookup of one repository, with its sources: documents always, commit titles only where no tags are in use.
function lookupOf({ root, repository, names }, { receipts = false } = {}) {
  const copy = new DisposableCopy({ repository });
  return { copy, lookup: new Lookup({ copy, source: new GitHubSource({ repository }), names, receipts, extras: [new DocumentSource({ root }), ...(names.inUse ? [] : [new CommitSource({ root })])] }) };
}

// How far an answer can be trusted, in one phrase.
function checkedText({ checked, reason, value }) {
  if (checked) return 'checked on GitHub just now';
  const why = reason.code === 'TIME_LIMIT' ? 'the time limit ended the read' : `GitHub could not be read: ${plainLine(reason.message, 120)}`;
  return `NOT checked against GitHub since ${minuteOf(Date.parse(value.read_at))}: ${why}`;
}

// Why a name or folder source adds nothing, as lines of their own.
const notesOf = (names, { notRead }) => [
  ...(names.reason ? [`Decision tags were not used: ${names.reason}. Records are linked by GitHub's own links only.`] : []),
  ...(notRead ? [`Documents were not all searched: ${notRead.code === 'TIME_LIMIT' ? 'the time limit ended the read' : plainLine(notRead.message, 120)}.`] : []),
];
const missingLines = missing => missing.map(tag => `No record found for ${tag}.`);

// What `--name` and `--affected` take: a tag in use here, a number, or a GitHub link; null for anything else.
function refOf(text, names, repository) {
  const value = text.trim();
  if (names.named(value)[0] === value) return { tag: value };
  const number = /^#?(\d{1,9})$/.exec(value);
  if (number) return { number: Number(number[1]) };
  const link = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d{1,9})(?:#issuecomment-(\d{1,15}))?(?:[#?].*)?$/i.exec(value);
  if (!link || link[1].toLowerCase() !== repository.toLowerCase()) return null;
  return link[3] ? { comment: Number(link[3]) } : { number: Number(link[2]) };
}

const base = repository => `Links start with https://github.com/${repository}/`;

function findText(answer, { repository, names }) {
  const lines = linesWithin(answer.hits, ANSWER_BYTES);
  // Only a checked search may say that there is nothing.
  if (!lines.length) return [`Looked; no close record found (${checkedText(answer)}).`, ...notesOf(names, answer)];
  return [`Closest existing records (${checkedText(answer)}). ${base(repository)}`, ...lines, ...notesOf(names, answer)];
}

const LEFT_OUT = 'left out: somebody who cannot write here opened it';
const pageOf = ({ kind, number }) => `${kind === 'pull' ? 'Pull request' : 'Task'} #${number}`;

function nameText(answer, { repository, names }, label, isComment) {
  const { found, leftOut, names: said, namedBy, missing } = answer;
  if (!found.length) return [leftOut ? `${pageOf(leftOut)} exists and was ${LEFT_OUT} (${checkedText(answer)}). https://github.com/${repository}/${leftOut.path}`
    : `No record found for ${label} (${checkedText(answer)}).${isComment ? ' Comments by people who cannot write here are never read.' : ''}`, ...notesOf(names, answer), ...(namedBy.length ? ['Named by:', ...linesWithin(namedBy, ANSWER_BYTES)] : [])];
  return [`${label} (${checkedText(answer)}). ${base(repository)}`, ...found.map(hit => lineOf(hit, 400)),
    ...(said.length ? ['It names:', ...linesWithin(said, ANSWER_BYTES)] : []), ...missingLines(missing),
    ...(namedBy.length ? ['Named by:', ...linesWithin(namedBy, ANSWER_BYTES)] : ['Nothing found that names it.']), ...notesOf(names, answer)];
}

function affectedText(answer, { repository, names }) {
  const lines = linesWithin(answer.hits, LIST_BYTES);
  return [`Open rows this decision may have made wrong, likeliest first (${checkedText(answer)}). ${base(repository)}`, ...(lines.length ? lines : ['None found.']),
    ...missingLines(answer.missing), ...notesOf(names, answer), 'This is a first list; other rows may be affected.'];
}

// Every accepted Low that fits, one line each, never cut short without saying so.
function acceptedText(answer, { repository }, value) {
  const lines = answer.accepted.map(({ id, family, file, why, record }) => `- PR #${record.number} ${id}, ${minuteOf(record.at)}, family ${family}, ${plainLine(file, 200)}: ${plainLine(why, 400)} ${record.path}`);
  const shown = [];
  let left = LIST_BYTES;
  for (const line of lines) { left -= Buffer.byteLength(line) + 1; if (left < 0) break; shown.push(line); }
  const unread = answer.unread.map(({ number, path }) => `PR #${number} ${path}`);
  const missed = [
    ...(answer.partly ? [`${answer.partly} verdict${answer.partly === 1 ? '' : 's'} may hold more accepted Lows than were read: only the start of each was read, as this computer's copy keeps no more of a long comment.`] : []),
    ...(unread.length ? [`${unread.length} verdict${unread.length === 1 ? ' has' : 's have'} an Accepted line that does not read, so it is not shown: ${unread.slice(0, 10).join(', ')}${unread.length > 10 ? ` and ${unread.length - 10} more` : ''}.`] : []),
  ];
  // Only a search that read everything may say that there is none.
  if (!lines.length) return [answer.checked && !missed.length ? `Looked; no accepted Low found for ${value} (${checkedText(answer)}).`
    : `Not everything could be read, so there may be one: no accepted Low for ${value} in what was read (${checkedText(answer)}).`, ...missed];
  return [`Accepted Lows for ${value}, newest first (${checkedText(answer)}). ${base(repository)}`, ...shown, ...(shown.length < lines.length ? [`${lines.length - shown.length} older ones are not shown: name a file or a family to see fewer.`] : []), ...missed,
    'Do not list one of these again as new. If you saw it happen, list it as a `kind=real` Finding and name the earlier one.'];
}

// The decision `--affected` is about: { text, tag }, from a draft file, or a record already in the copy.
function decisionOf(value, context, records) {
  const ref = refOf(value, context.names, context.repository);
  if (!ref) {
    let stat = null;
    try { stat = fs.statSync(value); } catch { /* said below */ }
    if (!stat?.isFile()) return { problem: `${plainLine(value, 80)} is neither a decision tag or link of ${context.repository} nor a file` };
    if (stat.size > DRAFT_BYTES) return { problem: `${plainLine(value, 80)} is over ${DRAFT_BYTES / 1024} KB` };
    const text = fs.readFileSync(value, 'utf8').replace(/^\uFEFF/, '');
    return { text, tag: ownName(text, context.names)?.tag || null };
  }
  const { found: [hit], leftOut } = records.named(ref);
  const found = hit?.record;
  if (leftOut) return { problem: `${pageOf(leftOut).replace(/^./, letter => letter.toLowerCase())} was ${LEFT_OUT}`, record: leftOut };
  return found ? { text: found.whole || `${found.title}\n${found.text}`, tag: found.tag || null, record: found } : { problem: `no record found for ${plainLine(value, 80)}` };
}

function parseArgs(argv) {
  const options = { find: null, name: null, affected: null, accepted: null, receipts: false, refresh: false };
  for (let k = 0; k < argv.length; k += 1) {
    const flag = argv[k];
    if (flag === '--receipts' || flag === '--refresh') { options[flag.slice(2)] = true; continue; }
    if (!['--find', '--name', '--affected', '--accepted'].includes(flag) || options[flag.slice(2)] !== null) return null;
    const value = argv[k += 1];
    if (typeof value !== 'string' || !value.trim()) return null;
    options[flag.slice(2)] = value;
  }
  const asked = [options.name !== null, options.affected !== null, options.accepted !== null, options.refresh, options.find !== null && options.affected === null].filter(Boolean).length;
  return asked === 1 ? options : null;
}

// Reads GitHub for the copy: what changed since it, or everything where there is none. Only one at a time.
async function refresh({ copy, lookup }, onPage) {
  const claim = await copy.claim();
  if (!claim) return null;
  try {
    const value = await copy.load();
    if (!value) {
      try { return (await lookup.build({ onPage: (count, list) => { claim.beat(); onPage?.(count, list); } })).value; } catch (error) {
        await copy.noteUnread(error.message);
        throw error;
      }
    }
    const answer = await lookup.answer(value, () => ({ hits: [] }));
    if (answer.reason) throw answer.reason;
    await copy.save(answer.value);
    return answer.value;
  } finally { await claim.end(); }
}

async function main(argv, { cwd = process.cwd(), write = text => process.stdout.write(text), progress = text => process.stderr.write(text), context = contextOf(cwd), parts = lookupOf } = {}) {
  const options = parseArgs(argv);
  const say = lines => write(`${lines.join('\n')}\n`);
  if (!options) { say(['Usage: toolkit-lookup.cjs --find "<topic>" [--receipts] | --name <tag, #number or link> | --affected <draft file, tag or link> [--find "<words>"] | --accepted <file, folder or finding family>']); return 2; }
  if (options.accepted !== null && /[\s,*?]/.test(options.accepted.trim())) { say(['Could not look: --accepted takes one file, folder or finding family at a time, with no spaces, commas or wildcards (`.` lists them all).']); return 2; }
  if (context.problem) { say([`Could not look: ${context.problem}.`]); return 1; }
  const { copy, lookup } = parts(context, options);
  if (options.refresh) { try { await refresh({ copy, lookup }); return 0; } catch { return 1; } }
  let value = await copy.load();
  if (!value) {
    progress(`Reading ${context.repository} from GitHub for the first time; later searches take seconds.\n`);
    try {
      const built = await lookup.build({ onPage: (count, list) => progress(`  ${count} ${list === 'issues' ? 'tasks and pull requests' : 'comments'} read\n`) });
      ({ value } = built);
      if (!built.saved) progress('The copy could not be kept on this computer, so the next search reads GitHub in full again.\n');
    } catch (error) {
      say([`Could not look: GitHub is unreadable (${plainLine(error.message, 160)}).`]);
      return 1;
    }
  }
  if (options.name !== null) {
    const ref = refOf(options.name, context.names, context.repository);
    if (!ref) { say([`Could not look: ${plainLine(options.name, 80)} is not a decision tag in use here, a number, or a link of ${context.repository}.`]); return 2; }
    const answer = await lookup.answer(value, finder => { const named = finder.named(ref); return { ...named, hits: [...named.found, ...named.names, ...named.namedBy], also: named.leftOut ? [named.leftOut] : [] }; });
    await copy.save(answer.value);
    say(nameText(answer, context, plainLine(options.name, 80), Boolean(ref.comment)));
    return 0;
  }
  if (options.accepted !== null) {
    const answer = await lookup.answer(value, finder => finder.accepted(options.accepted));
    await copy.save(answer.value);
    say(acceptedText(answer, context, plainLine(options.accepted, 120)));
    return 0;
  }
  if (options.affected !== null) {
    let decision = null;
    const answer = await lookup.answer(value, (finder, spare) => {
      decision = decisionOf(options.affected, context, finder);
      return { ...(decision.problem ? { hits: [], missing: [] } : finder.affected(decision.text, { tag: decision.tag, words: options.find || '', spare })), also: decision.record ? [decision.record] : [] };
    });
    await copy.save(answer.value);
    if (decision.problem) { say([`Could not look: ${decision.problem} (${checkedText(answer)}).`]); return 1; }
    say(affectedText(answer, context));
    return 0;
  }
  const answer = await lookup.answer(value, (finder, spare) => ({ hits: finder.closest(options.find, { spare }) }));
  await copy.save(answer.value);
  say(findText(answer, context));
  return 0;
}

module.exports = Object.freeze({ base, checkedText, command, contextOf, lookupOf, main, notesOf, parseArgs, refOf, refresh });

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    process.stdout.write(`Could not look: ${plainLine(error.message, 200)}.\n`);
    process.exitCode = 1;
  });
}
