'use strict';

// The hook test pack's expectations (repo/scripts/toolkit-hook-pack.cjs): the shape of a row's `expect`,
// what a call's context misses of it, and for check-expectations which rows changed meaning from base
// to head and which of them a pull request body explains.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { UNSAID, brokenAnswer, crashed, ranOut, refusedByHost } = require('./toolkit-hook-pack-ends.cjs');
const { knownBadHosts } = require('./toolkit-hook-pack-known-bad.cjs');
const { readPage } = require('../../skills/github-program-reconciler/scripts/github-page.cjs');

// What is wrong with one `expect` (a row's, or one host's in `expect_by_host`), as validate reports it.
function expectErrors(expect, label) {
  if (!expect || typeof expect !== 'object') return [`${label} must be an object`];
  const errors = [];
  if (!['allow', 'deny', 'ask'].includes(expect.decision)) errors.push(`${label}.decision must be allow, deny or ask`);
  if (expect.reason !== undefined && (typeof expect.reason !== 'string' || !/^[a-z0-9.-]+(?::failure)?$/.test(expect.reason))) errors.push(`${label}.reason is a hook name (the script file name without .cjs), with :failure when the host blocked because the hook itself failed`);
  for (const key of ['context_contains', 'context_excludes']) if (expect[key] !== undefined
    && (!Array.isArray(expect[key]) || !expect[key].length || expect[key].some(text => typeof text !== 'string' || !text.trim())
      || new Set(expect[key]).size !== expect[key].length)) errors.push(`${label}.${key} must list unique nonempty strings`);
  if (expect.context_late !== undefined && (typeof expect.context_late !== 'string' || !expect.context_contains || !ranOut({ stdout: expect.context_late, stderr: '' }))) errors.push(`${label}.context_late is the text that says time ran out where the hook could not say what context_contains names`);
  if (expect.granted !== undefined && (typeof expect.granted !== 'boolean' || expect.decision !== 'allow')) errors.push(`${label}.granted is true or false, with decision allow: whether a hook told the host "allow"`);
  if (expect.failed_hooks !== undefined && (!Array.isArray(expect.failed_hooks) || !expect.failed_hooks.length || expect.failed_hooks.some(name => typeof name !== 'string' || !/^[a-z0-9.-]+$/.test(name))
    || new Set(expect.failed_hooks).size !== expect.failed_hooks.length)) errors.push(`${label}.failed_hooks lists the hooks (script file names without .cjs) this call is meant to break; left out, none may fail`);
  for (const key of Object.keys(expect)) if (!['decision', 'reason', 'granted', 'context_contains', 'context_excludes', 'context_late', 'failed_hooks'].includes(key)) errors.push(`${label} has unknown key ${key}`);
  return errors;
}

// `context_late` stands in for `context_contains`: a hook whose reads a busy computer cut short says that instead (#1808 row 451).
function contextProblems(expect, context = '') {
  const once = text => context.split(text).length === 2;
  const problems = expect.context_late && once(expect.context_late) ? [] : (expect.context_contains || []).filter(text => !once(text)).map(() => 'required context absent or duplicated');
  for (const text of expect.context_excludes || []) if (context.includes(text)) problems.push('excluded context present');
  return problems;
}

// A failed hook's entry is `<name> (<how>)` (failureOf in toolkit-hook-pack-ends.cjs).
const nameOf = entry => entry.replace(/ \(.*$/, '');
const howOf = entry => entry.slice(nameOf(entry).length + 2, -1);
const meantFailures = expect => new Set([...(expect.failed_hooks || []), ...(expect.reason?.endsWith(':failure') ? [expect.reason.replace(/:failure$/, '')] : [])]);
// A call breaks a hook by a crash or a stop, so a hook that ends well with half an answer is never meant.
const unmeantFailures = (expect, failed) => failed.filter(entry => brokenAnswer(howOf(entry)) || !meantFailures(expect).has(nameOf(entry)));
// What a hook that was cut short can leave behind, half written: a file.
const LEFT_BEHIND = /^(?:a fixture file changed: |a local governance decision was written$)/;
// The hooks that leave a call's result unknown. A busy computer does the same to a hook that is right: one that was
// stopped, ended by a signal or gave half an answer, unless the call means to break it, and one that says time or memory
// ran out, or whose check failed without saying why (`late`, an earlier step's included). Or its whole answer leaves open
// what the host did with it, such as one under another event's name (leftOpen). None when something else stands
// whatever those would have said: a hook that crashed by itself or gave a whole answer its host refuses, or a problem
// the runner saw. A changed file does not stand beside any hook cut short, one the call means to break included: that
// hook may have left it.
function unheardHooks(expect, { failed = [], problems = [], late = [] }) {
  const others = failed.filter(entry => !late.some(({ name }) => name === nameOf(entry)));
  const short = entry => !crashed(howOf(entry)) && !refusedByHost(howOf(entry));
  const slow = late.map(({ name, why }) => `${name} (${why})`);
  const unmeant = unmeantFailures(expect, others);
  if (!unmeant.every(short) || problems.some(problem => !LEFT_BEHIND.test(problem) && !late.some(({ name }) => problem.startsWith(`${name} `)))) return [];
  return [...(problems.length ? others.filter(short) : unmeant), ...slow];
}

// The hooks a call's refusal or question rests on when they gave it only because time or memory ran out, or may have, so
// a row that passes on it shows nothing of what they decide: [{ name, why }]. `refusals` is readCall's. A row that names
// the hook rests on that one; any other rests on every hook that gave the same answer, so one with a reason of its own
// is enough. None for a row whose subject is a time-out: it stalls a hook, expects the words a hook says then, or is a
// step marked to run out of time. A row that breaks a hook is itself why that hook's check failed without a word.
function refusedForTime(row, host, { refusals = [] }) {
  const expect = row.expect_by_host?.[host] || row.expect;
  if (row.fault?.type === 'stall-module' || row.runs_out_of_time || ranOut({ stdout: (expect.context_contains || []).join('\n'), stderr: '' })) return [];
  const rests = refusals.filter(({ hook }) => expect.reason === undefined || hook === expect.reason);
  return rests.every(({ why }) => why && !(row.fault && why === UNSAID)) ? rests.map(({ hook, why }) => ({ name: hook.replace(/:failure$/, ''), why })) : [];
}

// What is wrong with the hooks that failed on a call, or null. A hook that crashed, was stopped at its timeout or
// gave half an answer gave none, so by default it fails the call's expectation whatever the host then did. A call
// meant to break one names it (`failed_hooks`, or a `:failure` reason), and then that hook, and no other, must fail.
function failedHookProblem(expect, failed = []) {
  const meant = meantFailures(expect);
  const unmeant = unmeantFailures(expect, failed);
  if (unmeant.length) return `no answer from ${unmeant.join(', ')}: a hook that fails is no answer`;
  const names = new Set(failed.map(nameOf));
  const ran = [...meant].filter(name => !names.has(name));
  return ran.length ? `${ran.join(', ')} did not fail, though the row says it does` : null;
}

// A row's stack-registry pin placeholders, so a gate row reads the registry instead of copying a model id or
// effort that a pin move would leave stale: `{pin-model:<profile>/<member>}` the model in the registry's
// spelling (a brief's Route line; the gate route check reads it back through registryModel), `{pin-host-model:
// ...}` the id Claude Code serves it as (a transcript's served model, a launch's model) and `{pin-effort:...}`
// its effort. An unknown route throws rather than writing a wrong value, unless `keep` leaves it as written.
const PIN = /\{pin-(model|host-model|effort):([a-z0-9-]+)\/([A-Za-z0-9_-]+)\}/g;
// The route stamp of a made-up pull request's build: the registry's first profile, whichever it is.
function buildStamp(registry) {
  const [[profile, { routes: { BUILDER } }]] = Object.entries(registry.profiles);
  return `Route: host-verified ${BUILDER.model}/${BUILDER.reasoning} pin=${profile}/BUILDER`;
}

function pinValue(registry, profile, member, key = 'model') {
  const pin = require('./toolkit-controller-settings.cjs').gatePin({ registry, profile, member });
  if (!pin) throw new Error(`the stack registry has no route ${profile}/${member}`);
  if (key === 'effort') return pin.effort;
  if (require('./toolkit-gate-route.cjs').registryModel(pin.model) !== pin.model) throw new Error(`the pinned model ${pin.model} does not read back as itself`);
  return key === 'host-model' ? require('./toolkit-gate-route.cjs').hostModelId(pin.model) : pin.model;
}
function fillPins(value, registry, { keep = false } = {}) {
  if (typeof value === 'string') {
    return value.replace(PIN, (text, key, profile, member) => {
      try { return pinValue(registry, profile, member, key); } catch (error) { if (keep) return text; throw error; }
    });
  }
  if (Array.isArray(value)) return value.map(item => fillPins(item, registry, { keep }));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [fillPins(key, registry, { keep }), fillPins(item, registry, { keep })]));
  return value;
}

// Rows whose meaning changed from base to head: removed, expect changed, or lowered to known-bad. With
// `registry` (the base commit's stack registry) both sides are read with their pin placeholders filled from
// it, so a row is unchanged when it runs the same at the base: a row that swaps a copied model id or effort
// for the placeholder reading it needs no reason, and one whose placeholder now names a route with another
// value at the base does. A pin move itself changes the registry, not the rows that read it.
function expectationChanges(baseRows, headRows, registry = null) {
  if (registry) {
    baseRows = baseRows.map(row => fillPins(row, registry, { keep: true }));
    headRows = headRows.map(row => fillPins(row, registry, { keep: true }));
  }
  const head = new Map(headRows.map(row => [row.id, row]));
  const changes = [];
  for (const before of baseRows) {
    const after = head.get(before.id);
    if (!after) changes.push({ id: before.id, change: 'removed' });
    else if (knownBadHosts(after).some(host => !knownBadHosts(before).includes(host))) changes.push({ id: before.id, change: 'lowered to known-bad on a host where it passed' });
    else {
      const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => !BOOKKEEPING.has(key) && key !== 'family' && JSON.stringify(before[key]) !== JSON.stringify(after[key])).sort();
      if (changed.length) changes.push({ id: before.id, change: `${changed.join(', ')} changed` });
    }
  }
  return changes;
}

// The fields a row may change without a reason: its known-bad bookkeeping, which only moves toward
// passing once the lowering check above has run. Any other change (hosts, event, payload, fixture,
// fault, expectation, kind, source or note) can change what the row proves. A row's family is only
// the corpus file it sits in (the CI groups run every family), so moving a row unchanged to another
// file is no change either.
const BOOKKEEPING = new Set(['status', 'known_bad_on', 'lane', 'added', 'issue']);

// Each line of a pull request body: { line, text, seen, under }. "text" is the line without its list sign, its bold marks and what
// a comment or a tag hides, which is what every check reads; a line that is hidden whole keeps its words, so that a check can name it. "seen" says whether GitHub certainly draws it as text (github-page.cjs), so not
// in a comment, a tag's value or a link's title, or as code, and "under" whether such a line stands under the first heading of that name, up to the next one.
const LIST_SIGN = /^(?:[-*+]|\d{1,9}[.)])[ \t]+/;
function packLines(body, heading = 'Pack changes') {
  const lines = readPage(body).lines.map(({ text, shown, covered, tagged, hidden, kind, level, quote, depth, sure, title }) => {
    const words = shown.trim(); const sign = quote ? '> ' : kind === 'table' ? '| ' : '';
    return { line: hidden ? text.split('<!--').at(-1).split('-->')[0].trim() : (covered || tagged) && words ? sign + words : text.trim(), seen: sure && Boolean(words) && kind !== 'code' && !title, head: level > 0 && !depth && words.toLowerCase() };
  });
  const start = lines.findIndex(({ head, seen }) => seen && head === heading.toLowerCase());
  const next = lines.findIndex(({ head, seen }, at) => start !== -1 && at > start && seen && head);
  const end = next === -1 ? lines.length : next;
  return lines.map(({ line, seen }, at) => ({ line, text: line.replace(LIST_SIGN, '').replaceAll('**', ''), seen, under: seen && start !== -1 && at > start && at < end }));
}

// The rows a pull request body explains: each of those lines that names a row id followed by a reason.
function explainedRows(body) {
  const explained = new Map();
  for (const { text, under } of packLines(body)) {
    const match = /^\s*[-*]?\s*`?([A-Z][A-Za-z0-9._-]*)`?\s*[:\u2013-]\s*(\S[^]*)/.exec(text);
    if (under && match) explained.set(match[1], match[2]);
  }
  return explained;
}

// The lists of owner decisions that are here and not at a commit, so a list explains only the change that adds it.
const DECIDED_REL = 'repo/tests/hook-pack/decided';
function addedDecisions(commit, root) {
  const folder = path.join(root, DECIDED_REL);
  const names = fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.endsWith('.json')) : [];
  const listed = spawnSync('git', ['-C', root, 'ls-tree', '-r', '--name-only', commit, '--', DECIDED_REL], { encoding: 'utf8', windowsHide: true });
  if (listed.status !== 0) throw new Error(`Git could not list the owner decisions at ${commit}: ${String(listed.stderr || listed.error?.message || '').trim()}`);
  const before = new Set(listed.stdout.split('\n').map(line => path.posix.basename(line.trim())));
  return names.filter(name => !before.has(name)).map(name => ({ name, text: fs.readFileSync(path.join(folder, name), 'utf8') }));
}
// The rows that an owner decision takes out (`removed`) or lets run from now on (`runs`), from the files that a pull request
// adds under repo/tests/hook-pack/decided: { explained, problems }. A row counts only when it changed as its list says: gone,
// or allowed on each app with the call itself unchanged. A listed row that changed otherwise is a problem. `moved` maps a file
// that is gone to the one that took its place: each row that is word for word the old one with the new name is explained.
// `holds` says whether a file is here.
const TURNED = new Set(['expect', 'expect_by_host', 'kind', 'note', 'source']);
function decidedRows(files, baseRows, headRows, changes, holds) {
  const [base, head] = [baseRows, headRows].map(rows => new Map(rows.map(row => [row.id, row])));
  const change = new Map(changes.map(one => [one.id, one.change]));
  const runs = id => {
    const [before, after] = [base.get(id), head.get(id)];
    return Boolean(before && after) && after.status === 'pass' && [after.expect, ...Object.values(after.expect_by_host || {})].every(expect => expect.decision === 'allow')
      && [...new Set([...Object.keys(before), ...Object.keys(after)])].every(key => TURNED.has(key) || JSON.stringify(before[key]) === JSON.stringify(after[key]));
  };
  const explained = new Map(), problems = [];
  for (const { name, text } of files) {
    const { decision, removed = [], runs: turned = [], moved = {} } = JSON.parse(text);
    if (`${decision}.json` !== name) problems.push(`${name} is not named after its decision`);
    for (const [ids, meets, says] of [[removed, id => change.get(id) === 'removed', 'removed'], [turned, id => change.has(id) && runs(id), 'let run']]) for (const id of ids) {
      if (meets(id)) explained.set(id, decision); else problems.push(`${name} lists ${id} as ${says}, and it is not`);
    }
    for (const [from, to] of Object.entries(moved)) {
      const renamed = [...change.keys()].filter(id => head.has(id) && JSON.stringify(base.get(id)).replaceAll(path.posix.basename(from), path.posix.basename(to)) === JSON.stringify(head.get(id)));
      if (holds(from) || !holds(to) || !renamed.length) problems.push(`${name} says ${from} moved to ${to}, and no row shows it`); else for (const id of renamed) explained.set(id, decision);
    }
  }
  return { explained, problems };
}

// What is wrong with the owner message in a hook's answer (readAnswer) on `host`, or nothing: each line must name an owner step of
// that host's hook route (toolkit-<host>-hook-route.cjs ownerFault), whichever file printed it (INT-TK421-1733). A
// host with no route of its own is not checked.
function ownerMessageProblems(host, name, output) {
  const route = path.join(__dirname, `toolkit-${host}-hook-route.cjs`);
  if (!fs.existsSync(route)) return [];
  const line = require(route).ownerFault(output);
  return line === null ? [] : [`${name} showed the owner a message that names no owner step: ${String(line).slice(0, 160)}`];
}

module.exports = Object.freeze({ buildStamp, ownerMessageProblems, contextProblems, failedHookProblem, howOf, refusedForTime, unheardHooks, expectErrors, expectationChanges, addedDecisions, decidedRows, explainedRows, fillPins, packLines, pinValue });
