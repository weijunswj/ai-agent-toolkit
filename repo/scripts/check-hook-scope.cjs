#!/usr/bin/env node
'use strict';

// Keeps Toolkit's hooks harness-specific (repo/docs/agent-playbooks/hook-design.md, "Harness-specific
// by default"). It reads the hook scope file repo/contracts/hooks/hook-scope.json, every hooks.json in
// the repository and the scripts those files run, and fails when:
//   - a tracked hooks.json is not listed under a harness in the scope file, or a listed one is missing;
//   - a hooks.json command has no scope row for its harness, or is not a node script in the repository;
//   - a hooks.json entry runs on an event its row does not list, a listed event has no `why_event`
//     line, or a row names an event, script or hard rule that nothing runs or the closed list lacks;
//   - one script runs from two harnesses' hooks.json files, or one harness's hook script is loaded
//     by another harness's entry;
//   - a module that two harnesses' entries load (the static require graph; a require it cannot
//     resolve fails closed) has no `policy` or `library` row;
//   - a require or node child process anywhere a hook reaches (the owner-merge graph, through
//     boundaries, that toolkit-auto-merge-eligible.cjs walks at merge time) cannot be followed and is
//     not declared in `dynamic_requires` or `dynamic_spawns` with each site in the walker's own words
//     (`sites`, and a `count` that matches them), or a launch spec a declared site holds names a
//     script the declaration's `loads` do not list;
//   - a data file (not a script) a module a hook reaches names by a path from its own folder is not
//     listed in `data_reads` with that module among its `readers`, or a `data_reads` item names a
//     missing file or a reader the check does not see name it (the merge scope check waits for the
//     owner on a change to a listed file, unless the item is `ordinary`);
//   - a `policy` or `library` module holds a harness's vocabulary: a tool name as a whole string
//     literal or regular-expression word, a CLAUDE_ or CODEX_ name, a hook output field, or a
//     comparison with `host`;
//   - a `known_open` item is already clean, lists a term no longer found or misses one now found, or
//     is new since the base (the list only shrinks; the base is DIFF_BASE in CI, else where HEAD left
//     origin/main).
// Comments are not read. The tokenizer and walker are toolkit-hook-graph.cjs. It runs only in this
// repository's own CI and writes nothing.
//
// Usage: node repo/scripts/check-hook-scope.cjs [--root <dir>] [--inventory]
//   --inventory prints the hook graph (entries, shared modules, the vocabulary each shared module
//   holds) as JSON instead of checking.
// Exit 0 clear, 1 findings, 2 bad arguments or an unreadable scope file or base.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { GraphError, SCOPE, SCRIPT_EXTENSIONS, TreeReader, chainTo, dataPathsOf, graph, hookEntriesOf, siteMismatch, tokenize } = require('./toolkit-hook-graph.cjs');
const { diffBase } = require('./toolkit-diff-base.cjs');

const SCHEMA = 'toolkit-hook-scope/v1';
const MODULE_KINDS = Object.freeze(['policy', 'library']);
// A tool name inside a regular expression counts as a whole alternative or a whole word:
// /^(?:Bash|Monitor)$/, /^Bash\b/, /\bBash\b/.
const REGEX_ITEM = /(?<=^|[(|:^]|\\b)([A-Za-z_][A-Za-z0-9_]*)(?=$|[|)$]|\\b)/g;
const MEMBER = new Set(['.', '?.']);

const isText = value => typeof value === 'string' && value.trim() !== '';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// ---------------------------------------------------------------------------------------------
// Vocabulary: the harness facts a policy or library module must not hold.

// Returns a map of each term found to the first line it is on. Terms: a tool name as a whole string
// literal, an object key ({ Bash: 1 }) or a whole regular-expression alternative or word (/^Bash\b/);
// an environment name read as a member (process.env.CLAUDE_X, env?.CLAUDE_X) or as a string (a
// constant that only starts with the prefix is not one); a hook output field; and a harness name as a
// whole string or an object key (`'codex'`), however it is then compared or looked up.
function vocabularyOf(source, vocabulary, tokens = tokenize(source)) {
  const tools = new Set(vocabulary.tool_names);
  const fields = new Set(vocabulary.output_fields);
  const harnesses = new Set(vocabulary.harness_names);
  const env = new RegExp(`^(?:${vocabulary.env_prefixes.map(p => p.replace(/[^A-Z0-9_]/g, '')).join('|')})[A-Z0-9_]*$`);
  const found = new Map();
  const add = (term, token) => { if (!found.has(term)) found.set(term, source.slice(0, token.at).split('\n').length); };
  tokens.forEach((token, k) => {
    const literal = token.type === 'string' || (token.type === 'template' && !token.expressions);
    // An object key counts for a PascalCase or snake_case tool name and a harness name; a bare
    // lowercase word such as `shell:` is Node's spawn option far more often than Codex's tool.
    const key = token.type === 'ident' && tokens[k + 1]?.value === ':' && ['{', ','].includes(tokens[k - 1]?.value);
    if ((literal || (key && /^[A-Z]|_/.test(token.value))) && tools.has(token.value)) add(token.value, token);
    if (token.type === 'regex') for (const match of token.value.matchAll(REGEX_ITEM)) if (tools.has(match[1])) add(match[1], token);
    if (((token.type === 'ident' && MEMBER.has(tokens[k - 1]?.value)) || literal) && env.test(token.value)) add(token.value, token);
    if ((token.type === 'ident' || literal) && fields.has(token.value)) add(token.value, token);
    if ((literal || key) && harnesses.has(token.value)) add(`'${token.value}'`, token);
  });
  return new Map([...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// ---------------------------------------------------------------------------------------------
// hooks.json reading.

function hookEntries(root, rel) {
  let text;
  try { text = fs.readFileSync(path.join(root, rel), 'utf8'); }
  catch (error) { return { errors: [`${rel} is not readable JSON (${error.message})`], entries: [] }; }
  return hookEntriesOf(rel, text);
}

function trackedHookFiles(root) {
  const result = spawnSync('git', ['ls-files', '--', '*hooks.json', '**/hooks.json'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) return null;
  return [...new Set(result.stdout.split('\n').map(line => line.trim()).filter(line => /(^|\/)hooks\.json$/.test(line)))].sort();
}

// ---------------------------------------------------------------------------------------------
// The scope file.

function readScope(text) {
  const scope = JSON.parse(text);
  const errors = [];
  if (scope?.schema !== SCHEMA) errors.push(`${SCOPE} schema is not ${SCHEMA}`);
  for (const key of ['hard_rules', 'hooks', 'modules', 'known_open']) if (!Array.isArray(scope?.[key])) errors.push(`${SCOPE} needs a "${key}" list`);
  if (!isRecord(scope?.hook_files)) errors.push(`${SCOPE} needs "hook_files": { harness: [hooks.json paths] }`);
  const v = scope?.vocabulary;
  if (!isRecord(v) || !['tool_names', 'env_prefixes', 'output_fields', 'harness_names'].every(key => Array.isArray(v[key]))) errors.push(`${SCOPE} needs "vocabulary" with tool_names, env_prefixes, output_fields and harness_names lists`);
  for (const key of ['dynamic_requires', 'dynamic_spawns', 'boundaries', 'data_reads', 'package_entries']) if (!Array.isArray(scope?.[key] ?? [])) errors.push(`${SCOPE} "${key}" is a list`);
  for (const item of Array.isArray(scope?.package_entries) ? scope.package_entries : []) if (!isText(item?.file) || !isText(item?.reason)) errors.push(`every ${SCOPE} package_entries item needs file and reason`);
  return { scope, errors };
}

// Module rows name one file (`path`) or several sharing one reason (`paths`).
function moduleRows(scope) {
  return scope.modules.flatMap(row => (Array.isArray(row?.paths) ? row.paths : [row?.path]).map(rel => ({ rel, row })));
}

// The working tree as one check sees it. The check walks each harness's graph and the owner's over mostly the same files
// and then reads them again for their data files and words, so each file is read and split into tokens once.
class OnceReader {
  #tree;
  #texts = new Map();
  #tokens = new Map();
  constructor(root) { this.#tree = new TreeReader(root); }
  get root() { return this.#tree.root; }
  isFile(rel) { return this.#tree.isFile(rel); }
  readMany(rels) {
    for (const [rel, text] of this.#tree.readMany(rels.filter(each => !this.#texts.has(each)))) this.#texts.set(rel, text);
    return new Map(rels.map(rel => [rel, this.#texts.get(rel)]));
  }
  // One file's text; a file no walk could read is read here, so the reason it cannot be is thrown.
  textOf(rel) { return this.#texts.get(rel) ?? fs.readFileSync(path.join(this.root, rel), 'utf8'); }
  // Tokens are kept with the text they came from, so another text never gets them.
  tokensOf(rel, text) {
    if (this.#tokens.get(rel)?.text !== text) this.#tokens.set(rel, { text, tokens: tokenize(text) });
    return this.#tokens.get(rel).tokens;
  }
}

function inventory(root, scope) {
  const errors = [];
  const harnesses = Object.keys(scope.hook_files);
  const entriesByHarness = new Map(harnesses.map(h => [h, []]));
  for (const [harness, files] of Object.entries(scope.hook_files)) {
    for (const rel of files) {
      if (!fs.existsSync(path.join(root, rel))) { errors.push(`${SCOPE} lists ${rel} under ${harness}, but it is missing`); continue; }
      const read = hookEntries(root, rel);
      errors.push(...read.errors);
      entriesByHarness.get(harness).push(...read.entries.map(entry => ({ ...entry, harness })));
    }
  }
  const scripts = new Map(harnesses.map(h => [h, [...new Set(entriesByHarness.get(h).map(e => e.script))].sort()]));
  const stops = new Set((scope.boundaries || []).filter(b => isText(b?.path)).map(b => b.path));
  const dynamic = new Map((scope.dynamic_requires || []).filter(d => isText(d?.file)).map(d => [d.file, d]));
  const reader = new OnceReader(root);
  const graphs = new Map(harnesses.map(h => [h, graph(reader, scripts.get(h), { stops, dynamic })]));
  const reach = new Map();
  for (const [harness, nodes] of graphs) for (const rel of nodes.keys()) reach.set(rel, [...(reach.get(rel) || []), harness]);
  return { errors, harnesses, entriesByHarness, scripts, graphs, reach, reader };
}

// The owner-merge graph (toolkit-hook-graph.cjs ownerReach walks the same one at a commit): every
// entry of every harness, through the boundaries, with node child processes and the declared dynamic
// requires and spawns, and beside them the `package_entries`, which make it the graph a version bump
// walks (toolkit-installed-files.cjs). Every edge in it must be followed or declared, or the merge scope check finds the
// graph unknown and every pull request waits for the owner, and a bump stops.
function ownerGraph(root, scope, inv = inventory(root, scope)) {
  const declared = key => new Map((scope[key] || []).filter(d => isText(d?.file)).map(d => [d.file, d]));
  const entries = [...new Set([...[...inv.scripts.values()].flat(), ...(scope.package_entries || []).map(item => item.file)])].sort();
  return graph(inv.reader, entries, { dynamic: declared('dynamic_requires'), dynamicSpawns: declared('dynamic_spawns'), spawns: true });
}

// ---------------------------------------------------------------------------------------------
// The check.

function check(root, options = {}) {
  try { return checkTree(root, options); }
  catch (error) {
    // A file the walker cannot read at all (nested too deep) is this check's one finding.
    if (error instanceof GraphError) return { errors: [error.message], notes: [] };
    throw error;
  }
}
function checkTree(root, { baseScope = null, trackedFiles } = {}) {
  let parsed;
  try { parsed = readScope(fs.readFileSync(path.join(root, SCOPE), 'utf8')); }
  catch (error) { return { errors: [`${SCOPE} is not readable JSON (${error.message})`], notes: [] }; }
  const { scope } = parsed;
  if (parsed.errors.length) return { errors: parsed.errors, notes: [] };
  const errors = [];
  const notes = [];
  const hardRules = new Set();
  for (const rule of scope.hard_rules) {
    if (!isText(rule?.id) || !isText(rule?.rule)) errors.push('every hard rule needs an id and a one-line rule');
    else if (hardRules.has(rule.id)) errors.push(`hard rule ${rule.id} is listed twice`);
    else hardRules.add(rule.id);
  }

  // Every tracked hooks.json belongs to one listed harness.
  const listed = Object.values(scope.hook_files).flat();
  const tracked = trackedFiles ?? trackedHookFiles(root);
  if (!tracked) errors.push('could not list the tracked hooks.json files (git ls-files failed)');
  else for (const rel of tracked) if (!listed.includes(rel)) errors.push(`${rel} is a hooks.json no harness in ${SCOPE} lists: add it under its harness in "hook_files"`);

  const inv = inventory(root, scope);
  errors.push(...inv.errors);
  const open = new Map();
  const found = new Map();
  const finding = (id, message, terms) => { found.set(id, { message, terms }); };

  // Hook rows: one per harness and script.
  const rowKey = (harness, script) => `${harness} ${script}`;
  const rows = new Map();
  for (const row of scope.hooks) {
    if (!isText(row?.harness) || !isText(row?.script) || !isRecord(row?.events)) { errors.push('every hook row needs harness, script and events'); continue; }
    const key = rowKey(row.harness, row.script);
    if (rows.has(key)) errors.push(`hook row ${key} is listed twice`);
    rows.set(key, row);
    if (!inv.harnesses.includes(row.harness)) errors.push(`hook row ${row.script} names harness ${row.harness}, which has no hook_files`);
    if (row.rules === 'harness-only') {
      if (!isText(row.reason)) errors.push(`hook row ${key} is harness-only, so it needs a reason`);
    } else if (!Array.isArray(row.rules) || !row.rules.length) {
      errors.push(`hook row ${key} needs "rules": hard-rule ids, or "harness-only" with a reason`);
    } else {
      for (const id of row.rules) if (!hardRules.has(id)) errors.push(`hook row ${key} names hard rule ${id}, which is not on the closed list`);
    }
    for (const [event, why] of Object.entries(row.events)) if (!isText(why)) errors.push(`hook row ${key} lists ${event} with no why_event line`);
  }
  for (const [harness, entries] of inv.entriesByHarness) {
    for (const entry of entries) {
      const row = rows.get(rowKey(harness, entry.script));
      if (!row) { errors.push(`${entry.file} runs ${entry.script} on ${entry.event}, but ${SCOPE} has no ${harness} row for it`); continue; }
      if (!Object.hasOwn(row.events, entry.event)) errors.push(`${entry.file} runs ${entry.script} on ${entry.event}, an event its ${harness} row does not list and justify`);
    }
  }
  for (const [key, row] of rows) {
    const runs = (inv.entriesByHarness.get(row.harness) || []).filter(e => e.script === row.script);
    if (!runs.length) { errors.push(`hook row ${key} names a script no ${row.harness} hooks.json runs: remove the row`); continue; }
    for (const event of Object.keys(row.events)) if (!runs.some(e => e.event === event)) errors.push(`hook row ${key} lists ${event}, but no ${row.harness} hooks.json runs it there: remove the event`);
  }

  // One script, one harness: run by two hooks.json files, or one harness's hook loaded by another's entry.
  const entryHarness = new Map();
  for (const [harness, scripts] of inv.scripts) for (const script of scripts) entryHarness.set(script, [...(entryHarness.get(script) || []), harness]);
  for (const [script, harnesses] of entryHarness) {
    const loadedBy = (inv.reach.get(script) || []).filter(h => !harnesses.includes(h));
    if (harnesses.length > 1) finding(`two-harnesses:${script}`, `${script} runs from the ${harnesses.join(' and ')} hooks.json files; give each harness its own entry`);
    else if (loadedBy.length) finding(`two-harnesses:${script}`, `${script} is a ${harnesses[0]} hook entry that the ${loadedBy.join(' and ')} entries also load; move what they share into a policy or library module`);
  }

  // Requires and node child processes the check cannot follow fail closed for anything a hook loads
  // or starts (the owner-merge graph, through boundaries), unless declared with what they load.
  const owner = ownerGraph(root, scope, inv);
  const unresolved = new Map();
  const unresolvedSpawns = new Map();
  for (const [rel, node] of owner) {
    if (node.unresolved.length) unresolved.set(rel, node.unresolved);
    if (node.unresolvedSpawns.length) unresolvedSpawns.set(rel, node.unresolvedSpawns);
  }
  const declared = new Map();
  const declaredSpawns = new Map();
  for (const [key, found, into, what] of [['dynamic_requires', unresolved, declared, 'require(s)'], ['dynamic_spawns', unresolvedSpawns, declaredSpawns, 'child process(es)']]) {
    for (const item of scope[key] || []) {
      if (!isText(item?.file) || !Number.isInteger(item?.count) || !Array.isArray(item?.sites) || !item.sites.every(isText) || !Array.isArray(item?.loads) || !isText(item?.reason)) { errors.push(`every ${key} item needs file, count, sites, loads and reason`); continue; }
      into.set(item.file, item);
      for (const load of item.loads) if (!isText(load) || !fs.existsSync(path.join(root, load))) errors.push(`${key} ${item.file} loads ${load}, which is missing`);
      const actual = found.get(item.file)?.length ?? 0;
      if (actual !== item.count) errors.push(`${key} ${item.file} declares ${item.count} ${what} the check cannot follow, but it has ${actual}: ${actual ? 'declare each one' : 'remove the item'}`);
      // `count` stays beside `sites` for older Toolkit copies, which match declarations by count.
      if (item.count !== item.sites.length) errors.push(`${key} ${item.file}: count ${item.count} is not the ${item.sites.length} site(s) it lists`);
      const mismatch = actual ? siteMismatch(key, item, found.get(item.file)) : null;
      if (mismatch) errors.push(mismatch);
    }
  }
  // A launch spec a declared site holds starts the scripts it names: they are in the declaration's
  // loads, so a swapped script cannot leave loads stale while the site's words stay the same.
  for (const [rel, item] of declaredSpawns) {
    for (const script of owner.get(rel)?.specScripts || []) if (!item.loads.includes(script)) errors.push(`dynamic_spawns ${rel}: its launch spec starts ${script}, which its loads do not list`);
  }
  errors.push(...dataReadErrors(root, scope, owner, inv.reader));
  for (const item of scope.boundaries || []) {
    if (!isText(item?.path) || !isText(item?.reason)) errors.push('every boundary needs a path and a reason');
    else if (!inv.reach.has(item.path)) errors.push(`boundary ${item.path} is a file no hook loads: remove it`);
  }
  for (const [rel, items] of unresolved) if (!declared.has(rel)) for (const item of items) errors.push(`${rel}: ${item} cannot be followed, so the hook graph is unknown; use a literal path or path.join(__dirname, ...), or declare it in dynamic_requires`);
  for (const [rel, items] of unresolvedSpawns) if (!declaredSpawns.has(rel)) for (const item of items) errors.push(`${rel}: ${item}: this node child process cannot be followed, so the hook graph is unknown; name the script as a literal path or path.join(__dirname, ...), or declare it in dynamic_spawns`);

  // Modules two harnesses load need a policy or library row; those rows hold no harness vocabulary.
  const modules = new Map();
  for (const { rel, row } of moduleRows(scope)) {
    if (!isText(rel) || !MODULE_KINDS.includes(row?.kind)) { errors.push(`every module row needs a path (or paths) and a kind (${MODULE_KINDS.join(' or ')})`); continue; }
    if (modules.has(rel)) errors.push(`module row ${rel} is listed twice`);
    modules.set(rel, row);
    if (row.kind === 'policy') {
      if (!Array.isArray(row.rules) || !row.rules.length) errors.push(`policy module ${rel} needs the hard-rule ids it holds`);
      else for (const id of row.rules) if (!hardRules.has(id)) errors.push(`policy module ${rel} names hard rule ${id}, which is not on the closed list`);
    }
    if (!isText(row.reason)) errors.push(`module row ${rel} needs a reason`);
    if (row.not_vocabulary !== undefined && !isText(row.path)) errors.push(`module row ${rel}: not_vocabulary needs a one-file row (path)`);
    if (!inv.reach.has(rel)) errors.push(`module row ${rel} names a file no hook loads: remove the row`);
    if (entryHarness.has(rel)) errors.push(`module row ${rel} names a hook entry; an entry belongs to one harness`);
  }
  for (const [rel, harnesses] of inv.reach) {
    if (harnesses.length < 2 || entryHarness.has(rel) || modules.has(rel)) continue;
    errors.push(`${rel} is loaded by the ${harnesses.join(' and ')} hooks but has no module row: add it as policy (with its hard rules) or library`);
  }
  for (const [rel, row] of modules) {
    if (!fs.existsSync(path.join(root, rel))) { errors.push(`module row ${rel} names a missing file`); continue; }
    const text = inv.reader.textOf(rel);
    const terms = vocabularyOf(text, scope.vocabulary, inv.reader.tokensOf(rel, text));
    // not_vocabulary: a term that is a plain word here, not a harness fact, with the reason.
    for (const [term, why] of Object.entries(isRecord(row.not_vocabulary) ? row.not_vocabulary : {})) {
      if (!isText(why)) errors.push(`module row ${rel}: not_vocabulary ${term} needs a reason`);
      if (!terms.has(term)) errors.push(`module row ${rel}: not_vocabulary ${term} is no longer found: remove it`);
      terms.delete(term);
    }
    if (terms.size) finding(`vocabulary:${rel}`, `${rel} is a shared module holding harness vocabulary (${[...terms].map(([t, line]) => `${t} at line ${line}`).join(', ')}); move it into the harness's entry or dialect`, [...terms.keys()]);
  }

  // known_open: each item is a finding that still exists, with exactly its terms; the list only shrinks.
  for (const item of scope.known_open) {
    if (!isText(item?.id) || !isText(item?.owner) || !/#\d+/.test(item.owner)) { errors.push('every known_open item needs an id and an owner naming the issue that clears it'); continue; }
    if (open.has(item.id)) errors.push(`known_open item ${item.id} is listed twice`);
    open.set(item.id, item);
  }
  for (const [id, item] of open) {
    const now = found.get(id);
    if (!now) { errors.push(`known_open item ${id} is already clean: remove it from the list`); continue; }
    if (now.terms) {
      const listedTerms = Array.isArray(item.terms) ? item.terms : [];
      const gone = listedTerms.filter(term => !now.terms.includes(term));
      const added = now.terms.filter(term => !listedTerms.includes(term));
      if (gone.length) errors.push(`known_open item ${id} lists ${gone.join(', ')}, no longer found: remove ${gone.length > 1 ? 'them' : 'it'} from its terms`);
      if (added.length) errors.push(`${id.slice('vocabulary:'.length)} now holds ${added.join(', ')}, which its known_open item does not list; new harness vocabulary never goes on the list`);
    }
  }
  for (const [id, now] of found) if (!open.has(id)) errors.push(now.message);

  if (baseScope === null) notes.push(`no ${SCOPE} at the base, so the only-shrinks check starts once it lands`);
  else {
    const before = new Map((Array.isArray(baseScope.known_open) ? baseScope.known_open : []).map(item => [item?.id, item]));
    for (const [id, item] of open) {
      const was = before.get(id);
      if (!was) { errors.push(`known_open item ${id} is new since the base: the list only shrinks, so fix the hook instead`); continue; }
      const grew = (Array.isArray(item.terms) ? item.terms : []).filter(term => !(Array.isArray(was.terms) ? was.terms : []).includes(term));
      if (grew.length) errors.push(`known_open item ${id} gained ${grew.join(', ')} since the base: the list only shrinks`);
    }
  }
  return { errors, notes };
}

// data_reads against the data files the reached modules name by a path from their own folder
// (toolkit-hook-graph.cjs dataPathsOf), both ways: every such file is listed with each module that
// names it among its readers, and every listed file exists and is named by each reader it lists. A
// file a hook already reaches (required, or a module) needs no item.
function dataReadErrors(root, scope, owner, reader) {
  const errors = [];
  const reached = new Set(owner.keys());
  for (const node of owner.values()) for (const data of node.data) reached.add(data);
  const named = new Map();
  for (const [rel, node] of owner) {
    if (node.missing || !SCRIPT_EXTENSIONS.includes(path.extname(rel))) continue;
    const text = reader.textOf(rel);
    for (const file of dataPathsOf(reader, rel, text, reader.tokensOf(rel, text))) {
      if (!reached.has(file)) named.set(file, [...(named.get(file) || []), rel]);
    }
  }
  const items = new Map();
  for (const item of scope.data_reads || []) {
    if (!isText(item?.file) || !Array.isArray(item?.readers) || !item.readers.length || !item.readers.every(isText) || !isText(item?.reason) || ![undefined, true, false].includes(item?.ordinary)) {
      errors.push('every data_reads item needs file, readers and reason (and ordinary, when given, is true or false)');
      continue;
    }
    if (items.has(item.file)) { errors.push(`data_reads ${item.file} is listed twice`); continue; }
    items.set(item.file, item);
    if (!fs.existsSync(path.join(root, item.file))) { errors.push(`data_reads ${item.file} is missing`); continue; }
    for (const rel of item.readers) if (!(named.get(item.file) || []).includes(rel)) errors.push(`data_reads ${item.file} lists ${rel}, which the check does not see read it`);
  }
  for (const [file, readers] of named) {
    const item = items.get(file);
    for (const rel of readers) {
      if (!item) errors.push(`${rel} reads ${file} (${chainTo(owner, rel).join(' -> ')}), a data file that may steer the hook: declare it in data_reads (ordinary: true when it steers nothing)`);
      else if (!item.readers.includes(rel)) errors.push(`${rel} reads ${file}, but its data_reads item does not list it`);
    }
  }
  return errors;
}

// The scope file at the base commit, or null when the base has none.
function baseScopeAt(root, environment = process.env) {
  const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  const base = diffBase({ git, environment });
  const shown = git(['show', `${base}:${SCOPE}`]);
  if (shown.status !== 0) return { base, scope: null };
  return { base, scope: JSON.parse(shown.stdout) };
}

function inventoryReport(root) {
  const { scope, errors } = readScope(fs.readFileSync(path.join(root, SCOPE), 'utf8'));
  if (errors.length) throw new Error(errors.join('; '));
  const inv = inventory(root, scope);
  const shared = [...inv.reach].filter(([, h]) => h.length > 1).map(([rel, harnesses]) => ({
    path: rel, harnesses, vocabulary: Object.fromEntries(vocabularyOf(fs.readFileSync(path.join(root, rel), 'utf8'), scope.vocabulary)),
  }));
  return {
    entries: Object.fromEntries([...inv.entriesByHarness].map(([h, list]) => [h, list.map(e => `${e.event} ${e.script}`)])),
    reached: Object.fromEntries([...inv.graphs].map(([h, nodes]) => [h, nodes.size])),
    shared,
    unresolved: [...inv.graphs.values()].flatMap(nodes => [...nodes].filter(([, n]) => n.unresolved.length).map(([rel, n]) => `${rel}: ${n.unresolved.join('; ')}`)),
    errors: inv.errors,
  };
}

function main(argv = process.argv.slice(2)) {
  let root = path.resolve(__dirname, '..', '..');
  let report = false;
  for (let k = 0; k < argv.length; k += 1) {
    if (argv[k] === '--root' && argv[k + 1]) { root = path.resolve(argv[k + 1]); k += 1; }
    else if (argv[k] === '--inventory') report = true;
    else { process.stderr.write(`Unknown argument ${argv[k]}. Usage: check-hook-scope.cjs [--root <dir>] [--inventory]\n`); return 2; }
  }
  if (report) { process.stdout.write(`${JSON.stringify(inventoryReport(root), null, 2)}\n`); return 0; }
  let base;
  try { base = baseScopeAt(root); }
  catch (error) { process.stderr.write(`HOOK SCOPE: ${error.message}\n`); return 2; }
  const { errors, notes } = check(root, { baseScope: base.scope });
  for (const note of notes) process.stdout.write(`Note: ${note}\n`);
  if (!errors.length) { process.stdout.write(`HOOK SCOPE: clear (base ${base.base.slice(0, 12)})\n`); return 0; }
  process.stdout.write(`HOOK SCOPE: ${errors.length} found\n${errors.map(e => `- ${e}`).join('\n')}\n`);
  return 1;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ SCOPE, SCHEMA, vocabularyOf, readScope, inventory, ownerGraph, check, baseScopeAt, main });
