#!/usr/bin/env node
'use strict';

// The codebase census: read-only measures of Toolkit's own source, three ratchets and a limit on growth CI
// holds, so the refactor never runs on a growing base. It reads tracked files, git and CI's own event file only; it
// never writes, runs the code it reads or uses the network.
//
// Measures (`report`, JSON): per code file its lines, bytes, top-level functions, classes and effects
// (child processes, file writes, network, environment reads); helper names defined in three or more
// source files; copied model ids; require cycles; and a dead-code list (code files no
// other tracked file names, and exported names no other file uses), which is a list for a person to
// check, never a finding: a file can be started by a name built at run time.
//
// Ratchets (`check`), each naming the failure it prevents, from repo/contracts/census-ratchets.json:
//   - file size: a code file over `max_lines` must be on `known_large`, under its own `max_lines`
//     ceiling. Prevents oversized files from growing further or new ones appearing while the
//     refactor splits them. A listed file back under the limit, or gone, must leave the list.
//   - copied model ids: a model id from the registry files, written in any other tracked file outside
//     the skipped dated records, must match that file's `allowlist` count exactly. Prevents a model
//     rename from needing edits in files that should ask the registry.
//   - require cycles: every cycle in the static require graph (requires inside functions included)
//     must equal a `known` entry. Prevents new modules from requiring each other in a loop, which
//     hands one of them a half-built module at load time.
// Growth (`check`, the contract's `growth` section, #2068 row 54): what one pull request adds to the code in all, so work
// that may not grow a file does not grow the number of files instead. The failure it prevents: 66,000 lines in a month
// with every file inside its own limit.
//   - Lines are counted as the file size is, tests, copies and other people's code (`leave_out`) apart, as the sum of what each changed file
//     gained or lost since the base: in CI the default branch the pull request is merged into, so it answers only for its
//     own lines. Code it takes out earns room; code moved to a place the count leaves out earns none, and a new left-out
//     file that counted code loads or starts is counted, through other new files too.
//   - The base's limits hold it, so a pull request that changes them is not judged by its own numbers, and it names the
//     change in the bullet its reviewer confirms.
//   - Over `max_added_lines` fails, naming the files that grew most, unless its description says why in an `Over the size
//     limit` bullet. The reviewer confirms that reason in the verdict, and until then it is not ready to land (review-cap.cjs).
//   - A pull request that adds code, or a new code file or `kinds` name (a class, a reminder kind), says under `Built on`
//     which shared part it grows from, and names each new one there with why that part could not hold it.
//   - A merge train answers only for what it adds beside its members: each was judged on its own pull request.
//   - A pull request opened before the limit reached the default branch, or whose first commit is older and that was opened
//     within `grace_days` of it, only gets a note.
//   - With no pull request (a run by hand, a push) it is a note. The body pre-flight (toolkit-pr-body.cjs) asks the same
//     question of a description before it is posted.
// Each ratchet only tightens against the contract at the base: a new entry, a higher ceiling or count,
// a larger known cycle, a looser growth limit, or a change to what is counted (a copied-id skip glob added, a registry
// file added or dropped) fails unless that entry or section
// names a `decision` (an owner decision record id) it did not carry at the base; the reviewer checks the record. Lowering a number or removing an
// entry never needs one.
// The base is DIFF_BASE in CI, else where HEAD left origin/main. With no contract at the base (the
// change that adds it), the only-tightens check reports that it starts once the contract lands.
//
// Usage: node repo/scripts/toolkit-census.cjs <check|report|baseline> [--root <dir>]
//   check     the ratchets against the contract and the base (CI)
//   report    every measure as JSON
//   baseline  a contract matching this tree as JSON, keeping each entry's decision and reason, for a
//             person to copy in when lowering numbers; it writes nothing
// Exit 0 clear, 1 findings, 2 bad arguments, an unreadable contract or no base.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { TreeReader, edgesOf, tokenize } = require('./toolkit-hook-graph.cjs');
const { BOARDED, mergeTrainRows } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { CONFIRMS, LIMIT_FILE: CONTRACT, bodyClaims, claimFault, confirmLine } = require('../../skills/github-program-reconciler/scripts/review-cap.cjs');

const SCHEMA = 'toolkit-census-ratchets/v1';
const CODE_EXTENSIONS = Object.freeze(['.cjs', '.js', '.mjs', '.ps1', '.sh', '.py']);
// The growth limit counts these too, in capitals as well; the limit per file keeps to the ones above.
const GROWTH_EXTENSIONS = Object.freeze([...CODE_EXTENSIONS, '.ts', '.cts', '.mts', '.psm1', '.cmd', '.bat']);
const SCRIPT_EXTENSIONS = Object.freeze(['.cjs', '.js', '.mjs']);
const DECISION = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+$/;
const TEXT_LIMIT = 4 * 1024 * 1024;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';
const isCount = value => Number.isInteger(value) && value >= 0;
const lineCount = text => (text === '' ? 0 : text.replace(/\r?\n$/, '').split(/\r?\n/).length);
const grows = rel => GROWTH_EXTENSIONS.includes(path.extname(rel).toLowerCase());
const sum = numbers => numbers.reduce((total, number) => total + number, 0);
const byKey = (list, key) => new Map(list.map(item => [item[key], item]));
const cycleKey = files => [...files].sort().join(' | ');
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isPattern = source => { try { return Boolean(new RegExp(source, 'gm')); } catch { return false; } };

// A glob over repository paths: `**` any folders (or none), `*` any characters inside one name.
function globPattern(glob) {
  let source = '';
  for (let k = 0; k < glob.length; k += 1) {
    if (glob.startsWith('**/', k)) { source += '(?:.*/)?'; k += 2; }
    else if (glob.startsWith('**', k)) { source += '.*'; k += 1; }
    else if (glob[k] === '*') source += '[^/]*';
    else source += escape(glob[k]);
  }
  return new RegExp(`^${source}$`);
}

// ---------------------------------------------------------------------------------------------
// Pure measures.

// One code file's measures. Function and class counts are top-level matches, a heuristic.
function fileMeasures(rel, text) {
  const row = { path: rel, lines: lineCount(text), bytes: Buffer.byteLength(text) };
  if (!SCRIPT_EXTENSIONS.includes(path.extname(rel))) return row;
  row.functions = (text.match(/^(?:async\s+)?function\s+\w+/gm) || []).length
    + (text.match(/^const\s+\w+\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/gm) || []).length;
  row.classes = (text.match(/^\s*class\s+\w+/gm) || []).length;
  row.child_process = /require\(['"](?:node:)?child_process['"]\)/.test(text);
  row.file_writes = /\b(?:writeFileSync|appendFileSync|renameSync|rmSync|unlinkSync|mkdirSync|writeFile\(|copyFileSync|mkdtempSync)\b/.test(text);
  row.network = /\b(?:https?\.request|fetch\()/.test(text);
  row.env_reads = (text.match(/process\.env\.[A-Z_]+|process\.env\[/g) || []).length;
  return row;
}

// The model ids the registry files define: every string under a `model` key, and every value of an
// `aliases` map, at any depth.
function modelIds(documents) {
  const ids = new Set();
  const walk = (value, key) => {
    if (typeof value === 'string') { if (key === 'model' || key === 'alias') ids.add(value); return; }
    if (Array.isArray(value)) { for (const item of value) walk(item, key); return; }
    if (!isRecord(value)) return;
    for (const [k, v] of Object.entries(value)) {
      if (k === 'aliases' && isRecord(v)) for (const alias of Object.values(v)) walk(alias, 'alias');
      else walk(v, k);
    }
  };
  for (const document of documents) walk(document, null);
  return [...ids].filter(isText).sort();
}

// Each line holding a model id, as { line, id }. An id counts only as a whole token: not inside a
// longer name, so `model-1.5` does not count inside `model-1.55` or `my-model-1.5`.
function idHits(text, ids) {
  if (!ids.length) return [];
  const pattern = new RegExp(`(?<![\\w.-])(?:${ids.map(escape).join('|')})(?![\\w-]|\\.\\w)`, 'g');
  const hits = [];
  text.split(/\r?\n/).forEach((line, k) => {
    for (const match of line.matchAll(pattern)) hits.push({ line: k + 1, id: match[0] });
  });
  return hits;
}

// The strongly connected parts of a directed graph with more than one file, or one file requiring
// itself (Tarjan, iterative). `edges` maps a file to the files it requires.
function cyclesOf(edges) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];
  let next = 0;
  for (const start of [...edges.keys()].sort()) {
    if (index.has(start)) continue;
    const work = [[start, 0]];
    index.set(start, next); low.set(start, next); next += 1; stack.push(start); onStack.add(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const [node] = frame;
      const targets = edges.get(node) || [];
      if (frame[1] < targets.length) {
        const target = targets[frame[1]];
        frame[1] += 1;
        if (!index.has(target)) {
          index.set(target, next); low.set(target, next); next += 1; stack.push(target); onStack.add(target);
          work.push([target, 0]);
        } else if (onStack.has(target)) low.set(node, Math.min(low.get(node), index.get(target)));
        continue;
      }
      work.pop();
      if (work.length) { const parent = work[work.length - 1][0]; low.set(parent, Math.min(low.get(parent), low.get(node))); }
      if (low.get(node) !== index.get(node)) continue;
      const part = [];
      let member;
      do { member = stack.pop(); onStack.delete(member); part.push(member); } while (member !== node);
      if (part.length > 1 || (edges.get(node) || []).includes(node)) cycles.push(part.sort());
    }
  }
  return cycles.sort((a, b) => cycleKey(a).localeCompare(cycleKey(b)));
}

// The names a module exports through `module.exports = { ... }` or `Object.freeze({ ... })`.
function exportedNames(text) {
  const match = /module\.exports\s*=\s*(?:Object\.freeze\(\s*)?\{([\s\S]*?)\}\s*\)?\s*;?\s*$/m.exec(text);
  if (!match) return [];
  return match[1].split(',').map(part => part.trim().split(/[\s:]/)[0]).filter(name => /^[A-Za-z_$][\w$]*$/.test(name));
}

// ---------------------------------------------------------------------------------------------
// The contract.

class RatchetContract {
  constructor(data, errors) {
    this.data = data;
    this.errors = errors;
  }

  static parse(text) {
    let data;
    try { data = JSON.parse(text); } catch (error) { return new RatchetContract(null, [`${CONTRACT} is not JSON (${error.message})`]); }
    const errors = [];
    const need = (ok, what) => { if (!ok) errors.push(`${CONTRACT}: ${what}`); };
    need(isRecord(data) && data.schema === SCHEMA, `schema must be ${SCHEMA}`);
    if (!isRecord(data)) return new RatchetContract(null, errors);
    const decision = (entry, where) => need(entry.decision === undefined || (typeof entry.decision === 'string' && DECISION.test(entry.decision)), `${where} decision must be a decision record id such as INT-TK421-1665`);
    const size = data.file_size;
    need(isRecord(size) && isCount(size.max_lines) && Array.isArray(size.known_large), 'file_size needs max_lines and a known_large list');
    if (isRecord(size)) {
      decision(size, 'file_size');
      for (const entry of size.known_large || []) {
        need(isRecord(entry) && isText(entry.path) && isCount(entry.max_lines), 'each known_large entry needs path and max_lines');
        if (isRecord(entry)) decision(entry, `known_large ${entry.path}`);
      }
    }
    const copied = data.copied_model_ids;
    need(isRecord(copied) && Array.isArray(copied.sources) && copied.sources.every(isText) && Array.isArray(copied.skip) && Array.isArray(copied.allowlist), 'copied_model_ids needs sources, skip and allowlist');
    if (isRecord(copied)) {
      decision(copied, 'copied_model_ids');
      for (const item of copied.skip || []) need(isRecord(item) && isText(item.glob) && isText(item.reason), 'each skip entry needs glob and reason');
      for (const entry of copied.allowlist || []) {
        need(isRecord(entry) && isText(entry.path) && isCount(entry.count) && entry.count > 0, 'each allowlist entry needs path and a count above zero');
        if (isRecord(entry)) decision(entry, `allowlist ${entry.path}`);
      }
    }
    const cycles = data.require_cycles;
    need(isRecord(cycles) && Array.isArray(cycles.known), 'require_cycles needs a known list');
    if (isRecord(cycles)) {
      for (const entry of cycles.known || []) {
        need(isRecord(entry) && Array.isArray(entry.files) && entry.files.length > 0 && entry.files.every(isText), 'each known cycle needs files');
        if (isRecord(entry)) decision(entry, 'known cycle');
      }
    }
    const { growth } = data;
    if (growth !== undefined) {
      need(isRecord(growth) && isCount(growth.max_added_lines) && isCount(growth.grace_days) && Array.isArray(growth.leave_out) && Array.isArray(growth.kinds), 'growth needs max_added_lines, grace_days, leave_out and kinds');
      if (isRecord(growth)) decision(growth, 'growth');
      for (const item of growth?.leave_out || []) need(isRecord(item) && isText(item.glob) && isText(item.reason), 'each growth leave_out entry needs glob and reason');
      for (const item of growth?.kinds || []) need(isRecord(item) && isText(item.what) && isText(item.glob) && isText(item.pattern) && isPattern(item.pattern), 'each growth kinds entry needs what, glob and a pattern that reads');
    }
    return new RatchetContract(errors.length ? null : data, errors);
  }
}

// ---------------------------------------------------------------------------------------------
// The census over one tree: `files` lists tracked paths, `read(rel)` returns text or null.

class Census {
  #files;
  #read;
  #reader;
  #texts = new Map();
  constructor({ files, read, reader }) {
    this.#files = files;
    this.#read = read;
    this.#reader = reader;
  }

  text(rel) {
    if (!this.#texts.has(rel)) this.#texts.set(rel, this.#read(rel));
    return this.#texts.get(rel);
  }

  codeFiles() { return this.#files.filter(rel => CODE_EXTENSIONS.includes(path.extname(rel))); }

  files() { return this.#files; }

  sizes() {
    return this.codeFiles().map(rel => ({ rel, text: this.text(rel) })).filter(f => f.text !== null).map(f => fileMeasures(f.rel, f.text));
  }

  // Model ids per file, outside the registry files and the skipped globs.
  copiedIds(contract) {
    const settings = contract.copied_model_ids;
    const documents = [];
    for (const rel of settings.sources) {
      const text = this.text(rel);
      if (text === null) throw new Error(`model id source ${rel} could not be read`);
      try { documents.push(JSON.parse(text)); } catch (error) { throw new Error(`model id source ${rel} is not JSON (${error.message})`); }
    }
    const ids = modelIds(documents);
    const skips = settings.skip.map(item => globPattern(item.glob));
    const sources = new Set(settings.sources);
    const counts = new Map();
    for (const rel of this.#files) {
      if (sources.has(rel) || skips.some(skip => skip.test(rel))) continue;
      const text = this.text(rel);
      if (text === null || text.length > TEXT_LIMIT || text.includes('\0')) continue;
      const hits = idHits(text, ids);
      if (hits.length) counts.set(rel, hits);
    }
    return { ids, counts };
  }

  // The static require graph of every tracked script, local requires only.
  requireGraph() {
    const scripts = this.#files.filter(rel => SCRIPT_EXTENSIONS.includes(path.extname(rel)));
    const known = new Set(scripts);
    const edges = new Map();
    for (const rel of scripts) {
      if (this.text(rel) !== null) edges.set(rel, this.#edges(rel).loads.filter(target => known.has(target)).sort());
    }
    return edges;
  }

  // { loads, runs }: the scripts one script requires, and those it starts as node.
  #edges(rel) {
    try {
      const { loads, spawned } = edgesOf(this.#reader, rel, this.text(rel), tokenize(this.text(rel)));
      return { loads: [...new Set(loads)], runs: [...spawned] };
    } catch { return { loads: [], runs: [] }; }
  }

  // The scripts that load or start `target`; only those that hold its name are read closely.
  loaders(target) {
    const name = path.basename(target, path.extname(target));
    return this.#files.filter(rel => SCRIPT_EXTENSIONS.includes(path.extname(rel)) && rel !== target && this.text(rel)?.includes(name) && Object.values(this.#edges(rel)).flat().includes(target));
  }

  cycles() { return cyclesOf(this.requireGraph()); }

  // Code files no other tracked file names (by file name), and exported names no other file uses.
  deadCode() {
    const names = new Map();
    const fileNames = new Map();
    const add = (map, key, rel) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(rel); };
    for (const rel of this.#files.filter(f => !f.includes('/third-party/'))) {
      const text = this.text(rel);
      if (text === null || text.length > TEXT_LIMIT || text.includes('\0')) continue;
      for (const word of new Set(text.match(/[A-Za-z_$][\w$]*/g) || [])) add(names, word, rel);
      for (const name of new Set(text.match(/[\w.-]+\.(?:cjs|js|mjs|ps1|sh|py)\b/g) || [])) add(fileNames, name, rel);
    }
    const elsewhere = (map, key, self) => [...(map.get(key) || [])].some(rel => rel !== self);
    const code = this.codeFiles().filter(rel => !rel.includes('/third-party/'));
    // Test runners find their files by pattern, so a test file is never listed as unnamed.
    const runnerFound = rel => /\.test\.[cm]?js$/.test(rel) || /(^|\/)test_[^/]*\.py$/.test(rel);
    const unnamedFiles = code.filter(rel => !runnerFound(rel) && !elsewhere(fileNames, path.basename(rel), rel)).sort();
    const unusedExports = [];
    for (const rel of code.filter(f => SCRIPT_EXTENSIONS.includes(path.extname(f)))) {
      const text = this.text(rel);
      if (text === null) continue;
      for (const name of exportedNames(text)) if (!elsewhere(names, name, rel)) unusedExports.push(`${rel}: ${name}`);
    }
    return { unnamed_files: unnamedFiles, unused_exports: unusedExports.sort() };
  }
}

// ---------------------------------------------------------------------------------------------
// The ratchets: this tree against the contract, and the contract against the base's.

class RatchetCheck {
  constructor({ census, contract, base = null, growth = null }) {
    Object.assign(this, { census, contract, base, growth });
  }

  check() {
    const errors = [];
    const notes = [];
    this.#fileSize(errors);
    this.#copied(errors);
    this.#cycles(errors);
    this.#onlyTightens(errors, notes);
    const grown = this.growth ? this.growth.check() : { errors: [], notes: [] };
    return { errors: [...errors, ...grown.errors], notes: [...notes, ...grown.notes] };
  }

  #fileSize(errors) {
    const { max_lines: limit, known_large: listed } = this.contract.file_size;
    const entries = byKey(listed, 'path');
    const sizes = byKey(this.census.sizes(), 'path');
    for (const [rel, row] of sizes) {
      const entry = entries.get(rel);
      if (!entry && row.lines > limit) errors.push(`file size: ${rel} has ${row.lines} lines, over the ${limit}-line limit; split it, or list it in known_large with a decision`);
      if (entry && row.lines > entry.max_lines) errors.push(`file size: ${rel} has ${row.lines} lines, over its known_large ceiling ${entry.max_lines}; move code out rather than raising the ceiling`);
      if (entry && row.lines <= limit) errors.push(`file size: ${rel} has ${row.lines} lines, within the ${limit}-line limit; remove its known_large entry`);
    }
    for (const rel of entries.keys()) if (!sizes.has(rel)) errors.push(`file size: known_large ${rel} is not a tracked code file; remove its entry`);
  }

  #copied(errors) {
    const { counts } = this.census.copiedIds(this.contract);
    const entries = byKey(this.contract.copied_model_ids.allowlist, 'path');
    for (const [rel, hits] of counts) {
      const entry = entries.get(rel);
      const where = hits.slice(0, 5).map(hit => `${rel}:${hit.line} ${hit.id}`).join(', ');
      if (!entry) errors.push(`copied model id: ${rel} writes ${hits.length} model id${hits.length === 1 ? '' : 's'} (${where}); read it from the registry instead`);
      else if (hits.length > entry.count) errors.push(`copied model id: ${rel} writes ${hits.length}, above its allowlist count ${entry.count} (${where}); read it from the registry instead`);
      else if (hits.length < entry.count) errors.push(`copied model id: ${rel} writes ${hits.length}, below its allowlist count ${entry.count}; lower the count to ${hits.length}`);
    }
    for (const rel of entries.keys()) if (!counts.has(rel)) errors.push(`copied model id: allowlist ${rel} writes none now; remove its entry`);
  }

  #cycles(errors) {
    const found = new Map(this.census.cycles().map(files => [cycleKey(files), files]));
    const known = new Map(this.contract.require_cycles.known.map(entry => [cycleKey(entry.files), entry]));
    for (const [key, files] of found) {
      if (known.has(key)) continue;
      const smaller = [...known.values()].find(entry => files.every(f => entry.files.includes(f)));
      const grown = [...known.values()].find(entry => entry.files.every(f => files.includes(f)));
      if (smaller) errors.push(`require cycle: ${key} is smaller than its known entry (${cycleKey(smaller.files)}); update the entry to this set`);
      else if (grown) errors.push(`require cycle: ${key} grew from its known entry by ${files.filter(f => !grown.files.includes(f)).join(', ')}; pass the dependency in (constructor or function argument) instead of requiring back`);
      else errors.push(`require cycle: ${key} is new; pass the dependency in (constructor or function argument) instead of requiring back`);
    }
    for (const [key] of known) {
      if (found.has(key)) continue;
      const remaining = [...found.keys()].some(k => known.get(key).files.some(f => k.split(' | ').includes(f)));
      if (!remaining) errors.push(`require cycle: known ${key} no longer exists; remove its entry`);
    }
  }

  // Against the base's contract: anything new or higher needs a decision it did not carry there.
  #onlyTightens(errors, notes) {
    if (!this.base) { notes.push('no base commit, so the only-tightens check did not run'); return; }
    const before = this.base.contract;
    if (!before) { notes.push(`no ${CONTRACT} at the base, so the only-tightens check starts once it lands`); return; }
    if (before.errors.length) { errors.push(`${CONTRACT} at the base cannot be read: ${before.errors[0]}`); return; }
    const was = before.data;
    const now = this.contract;
    const decided = (entry, old) => isText(entry.decision) && entry.decision !== old?.decision;
    const rise = (what, entry, old, from, to) => {
      if (!decided(entry, old)) errors.push(`only tightens: ${what} rose from ${from} to ${to} since the base; it needs a decision record it did not have there`);
      else notes.push(`${what} rose from ${from} to ${to} under ${entry.decision}: the reviewer checks the record`);
    };
    const added = (what, entry) => {
      if (!isText(entry.decision)) errors.push(`only tightens: ${what} is new since the base; it needs a decision record`);
      else notes.push(`${what} is new under ${entry.decision}: the reviewer checks the record`);
    };
    if (now.file_size.max_lines > was.file_size.max_lines) rise('file_size max_lines', now.file_size, was.file_size, was.file_size.max_lines, now.file_size.max_lines);
    const largeWas = byKey(was.file_size.known_large, 'path');
    for (const entry of now.file_size.known_large) {
      const old = largeWas.get(entry.path);
      if (!old) added(`known_large ${entry.path}`, entry);
      else if (entry.max_lines > old.max_lines) rise(`known_large ${entry.path}`, entry, old, old.max_lines, entry.max_lines);
    }
    // A new skip glob, or a registry file added or dropped, changes what is counted: like a rise, it
    // needs a decision on copied_model_ids that the base did not carry.
    const skipWas = new Set(was.copied_model_ids.skip.map(item => item.glob));
    const sourcesWas = new Set(was.copied_model_ids.sources);
    const widened = [
      ...now.copied_model_ids.skip.filter(item => !skipWas.has(item.glob)).map(item => `skip ${item.glob} is new`),
      ...now.copied_model_ids.sources.filter(rel => !sourcesWas.has(rel)).map(rel => `source ${rel} is new`),
      ...was.copied_model_ids.sources.filter(rel => !now.copied_model_ids.sources.includes(rel)).map(rel => `source ${rel} was dropped`),
    ];
    for (const change of widened) {
      if (!decided(now.copied_model_ids, was.copied_model_ids)) errors.push(`only tightens: copied_model_ids ${change} since the base, which changes what is counted; it needs a decision record`);
      else notes.push(`copied_model_ids ${change} under ${now.copied_model_ids.decision}: the reviewer checks it holds dated records or a registry only`);
    }
    const copiedWas = byKey(was.copied_model_ids.allowlist, 'path');
    for (const entry of now.copied_model_ids.allowlist) {
      const old = copiedWas.get(entry.path);
      if (!old) added(`copied model id allowlist ${entry.path}`, entry);
      else if (entry.count > old.count) rise(`copied model id allowlist ${entry.path}`, entry, old, old.count, entry.count);
    }
    for (const { change } of was.growth ? growthChanges(was.growth, now.growth).filter(({ looser }) => looser) : []) {
      if (!decided(now.growth || {}, was.growth)) errors.push(`only tightens: growth ${change} since the base; it needs a decision record it did not have there`);
      else notes.push(`growth ${change} under ${now.growth.decision}: the reviewer checks the record`);
    }
    const cyclesWas = was.require_cycles.known.map(entry => entry.files);
    for (const entry of now.require_cycles.known) {
      const covered = cyclesWas.some(files => entry.files.every(f => files.includes(f)));
      if (!covered) added(`known cycle ${cycleKey(entry.files)}`, entry);
    }
  }
}

// What a change does to the growth limits, as [{ name, change, looser }]; `now` is undefined where it drops them.
function growthChanges(was, now) {
  if (!now) return [{ name: 'growth', change: 'was dropped', looser: true }];
  const missing = (from, to, keys) => from.filter(item => !to.some(other => keys.every(key => other[key] === item[key])));
  return [
    ...['max_added_lines', 'grace_days'].filter(key => now[key] !== was[key]).map(key => ({ name: key, change: `${key} ${now[key] > was[key] ? 'rose' : 'fell'} from ${was[key]} to ${now[key]}`, looser: now[key] > was[key] })),
    ...missing(now.leave_out, was.leave_out, ['glob']).map(({ glob }) => ({ name: glob, change: `leave_out ${glob} is new`, looser: true })),
    ...missing(was.leave_out, now.leave_out, ['glob']).map(({ glob }) => ({ name: glob, change: `leave_out ${glob} was dropped`, looser: false })),
    ...missing(was.kinds, now.kinds, ['what', 'glob', 'pattern']).map(({ what, glob }) => ({ name: what, change: `kind ${what} (${glob}) changed or was dropped`, looser: true })),
  ];
}

// What one pull request adds to the code in all, against the contract's `growth` section. `pull` is { created, body }
// (`created` null when it is not known), or null with no pull request to judge. `limits` are the ones it is held to
// and `now` those of its own tree.
class GrowthCheck {
  #tree; #census; #limits; #now; #base; #pull; #leftOut;
  constructor({ tree, census, limits, now, base, pull = null }) {
    [this.#tree, this.#census, this.#limits, this.#now, this.#base, this.#pull] = [tree, census, limits, now, base, pull];
    this.#leftOut = limits.leave_out.map(item => globPattern(item.glob));
  }

  // The check of a change, or null where no limit is set. The base's limits hold it where the base has them, so a
  // change of them counts from the next pull request on.
  static of({ tree, census, contract, base, pull }) {
    const { growth: now } = contract.data;
    const limits = base.contract?.data?.growth ?? now;
    return limits ? new GrowthCheck({ tree, census, limits, now, base, pull }) : null;
  }

  #counts(rel) { return grows(rel) && !this.#leftOut.some(glob => glob.test(rel)); }

  // Whether counted code loads or starts `rel`, itself or through other files `made` by the same change.
  #reached(rel, made, seen = new Set()) {
    if (seen.has(rel)) return false;
    seen.add(rel);
    return this.#census.loaders(rel).some(by => this.#counts(by) || (made.has(by) && this.#reached(by, made, seen)));
  }

  // What each counted file gained or lost between two commits (`to` null: the files as they stand).
  #step(from, to = null) {
    const changes = this.#tree.changes(from, to);
    const made = new Set(changes.filter(({ was, now }) => !was && grows(now)).map(({ now }) => now));
    const pairs = changes.flatMap(({ was, now }) => {
      const had = Boolean(was) && this.#counts(was);
      const has = Boolean(now) && (had || this.#counts(now) || (made.has(now) && this.#reached(now, made)));
      return had || has ? [{ path: now || was, was: had ? was : null, now: has ? now : null }] : [];
    });
    const before = this.#tree.texts(from, pairs.map(pair => pair.was));
    const after = this.#tree.texts(to, pairs.map(pair => pair.now));
    return pairs.map((pair, at) => ({ ...pair, old: before[at], text: after[at], net: lineCount(after[at]) - lineCount(before[at]) }));
  }

  // Each new counted file and each new name of a listed kind, as { what, names }: a file goes by its path or any end of
  // it no other new file shares, the shortest first.
  #fresh(rows) {
    const added = rows.filter(row => row.now && !row.was).map(row => row.now);
    const ends = rel => rel.split('/').map((_, at, parts) => parts.slice(at).join('/')).reverse();
    const files = added.map(rel => ({ what: 'file', names: ends(rel).filter(end => end === rel || !added.some(other => other !== rel && ends(other).includes(end))) }));
    const kinds = this.#limits.kinds.flatMap(({ what, glob, pattern }) => {
      const names = (rel, text) => (rel && globPattern(glob).test(rel) ? [...text.matchAll(new RegExp(pattern, 'gm'))].map(match => match[1] ?? match[0]) : []);
      // One old name answers for one new one, so a second copy of a class is new.
      const old = rows.flatMap(row => names(row.was, row.old));
      const more = rows.flatMap(row => names(row.now, row.text)).filter(name => !old.includes(name) || !old.splice(old.indexOf(name), 1));
      return [...new Set(more)].map(name => ({ what, names: [name] }));
    });
    return [...files, ...kinds];
  }

  // Why the pull request is only told, or null: it, or its first commit, is older than the limit.
  #older(commits) {
    const landed = this.#base.contract?.data?.growth ? this.#tree.landed(this.#base.commit) : null;
    if (landed === null) return null;
    const created = this.#pull.created === null ? null : Date.parse(this.#pull.created);
    if (created !== null && created < landed) return 'it was opened before the limit landed';
    const began = Math.min(...commits.filter(commit => commit.parents.length < 2).map(commit => commit.written));
    return began < landed && (created === null || created < landed + this.#limits.grace_days * 86400000) ? 'its work began before the limit landed' : null;
  }

  // The kinds whose pattern finds nothing in this tree: such a kind would never ask for anything.
  #blind() {
    const finds = ({ glob, pattern }) => this.#census.codeFiles().some(rel => globPattern(glob).test(rel) && new RegExp(pattern, 'm').test(this.#census.text(rel) ?? ''));
    return (this.#now?.kinds ?? []).filter(kind => !finds(kind)).map(({ what, glob }) => `size: the growth kind "${what}" finds nothing in ${glob}: point it at where they are now`);
  }

  check() {
    const most = this.#limits.max_added_lines;
    const blind = this.#blind();
    const rows = this.#step(this.#base.commit);
    const total = sum(rows.map(row => row.net));
    if (!this.#pull) return { errors: blind, notes: [`this change adds ${total} code lines in all, of the ${most} one pull request may add; the pull request's own check decides`] };
    const commits = this.#tree.own(this.#base.commit);
    const claims = bodyClaims(this.#pull.body);
    const boarded = new Set((mergeTrainRows(this.#pull.body) || []).map(row => String(row.pr)));
    const members = commits.map(commit => ({ ...commit, board: BOARDED.exec(commit.subject) }))
      .filter(({ board, parents }) => board && boarded.has(board[1]) && parents.length === 2 && parents[1].startsWith(board[2]))
      .map(({ sha, parents, board }) => ({ pr: board[1], net: sum(this.#step(parents[0], sha).map(row => row.net)) }));
    const train = members.length > 0;
    const notes = train ? [`size: judged on their own pull requests: ${members.map(({ pr, net }) => `#${pr} (${net})`).join(', ')}`] : [];
    const size = this.#size(rows, total - sum(members.map(member => member.net)), claims.over, train);
    const errors = [...size.errors, ...(train ? [] : this.#builtOn(rows, total, claims.built))];
    const always = [...blind, ...(train ? [] : this.#limitChange(claims.over))];
    const older = errors.length ? this.#older(commits) : null;
    if (older) return { errors: always, notes: [...notes, ...size.notes, ...errors.map(error => `${error} [only told: ${older}]`)] };
    return { errors: [...always, ...errors], notes: [...notes, ...size.notes] };
  }

  // A change of the limits themselves is one for the reviewer to see, so it is named where they confirm the reason.
  #limitChange(reason) {
    const changes = growthChanges(this.#limits, this.#now);
    const unsaid = reason === null || claimFault(reason) ? changes : changes.filter(({ name }) => !reason.includes(name));
    return unsaid.length ? [`size: this pull request changes the limit itself (${unsaid.map(({ change }) => change).join('; ')}), which counts from the next one on: say so under WHAT, as "- **${CONFIRMS.over}:** ${unsaid.map(({ name }) => `\`${name}\``).join(', ')}: <why>", which the reviewer confirms`] : [];
  }

  #size(rows, added, reason, train) {
    const most = this.#limits.max_added_lines;
    if (added <= most) {
      return { errors: [], notes: reason === null || growthChanges(this.#limits, this.#now).length ? [] : [`size: this pull request adds ${added} code lines, inside the ${most} one may add, so take its "${CONFIRMS.over}" bullet out: the landing waits for a reviewer to confirm it`] };
    }
    const grew = rows.filter(row => row.net > 0).sort((a, b) => b.net - a.net).slice(0, 5).map(row => `${row.path} (+${row.net})`).join(', ');
    const over = `size: this pull request adds ${added} code lines${train ? ' beside its members' : ''}, over the ${most} one may add; most in ${grew}`;
    const fault = reason === null ? 'it gives no reason' : claimFault(reason);
    if (!fault) return { errors: [], notes: [`${over}. Its reason: ${reason}. It lands once the verdict says "${confirmLine(CONFIRMS.over)}"`] };
    return { errors: [`${over}, and ${fault}. Build on what is there or take code out; else say why under WHAT, as "- **${CONFIRMS.over}:** <the reason>", which the reviewer confirms. Lines of another open pull request below this one stop counting once this one is based on its branch; to check that here first, run this with DIFF_BASE=$(git merge-base HEAD origin/<its branch>)`], notes: [] };
  }

  #builtOn(rows, added, claim) {
    const fresh = this.#fresh(rows);
    if (added <= 0 && !fresh.length) return [];
    const form = `"- **${CONFIRMS.built}:** <the shared part>; <each new one>: <why that part could not hold it>"`;
    const fault = claim === null ? 'it has no such bullet' : claimFault(claim);
    const unnamed = fresh.filter(({ names }) => !new RegExp(`(?<![\\w/.-])(?:\\./)?(?:${names.map(escape).join('|')})(?![\\w/-]|\\.\\w)`).test(claim ?? ''));
    return [
      ...(fault ? [`built on: this pull request adds code, and its description does not name the shared part it grows from (${fault}): say it under WHAT, as ${form}`] : []),
      ...(unnamed.length ? [`built on: the description does not say why the shared part could not hold ${unnamed.map(({ what, names: [name] }) => `the new ${what} ${name}`).join(', ')}: name each under WHAT, as ${form}`] : []),
    ];
  }
}

// A contract matching this tree, keeping each entry's decision and reason. Writes nothing.
function baseline(census, contract) {
  const keep = (entry, old) => ({ ...entry, ...(old?.decision ? { decision: old.decision } : {}), ...(old?.reason ? { reason: old.reason } : {}) });
  const large = byKey(contract.file_size.known_large, 'path');
  const allow = byKey(contract.copied_model_ids.allowlist, 'path');
  const cycles = new Map(contract.require_cycles.known.map(entry => [cycleKey(entry.files), entry]));
  const { counts } = census.copiedIds(contract);
  return {
    ...contract,
    file_size: {
      ...contract.file_size,
      known_large: census.sizes().filter(row => row.lines > contract.file_size.max_lines).sort((a, b) => a.path.localeCompare(b.path))
        .map(row => keep({ path: row.path, max_lines: Math.min(large.get(row.path)?.max_lines ?? Infinity, Math.ceil(row.lines * 1.05)) }, large.get(row.path))),
    },
    copied_model_ids: {
      ...contract.copied_model_ids,
      allowlist: [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([rel, hits]) => keep({ path: rel, count: hits.length }, allow.get(rel))),
    },
    require_cycles: { ...contract.require_cycles, known: census.cycles().map(files => keep({ files }, cycles.get(cycleKey(files)))) },
  };
}

// ---------------------------------------------------------------------------------------------
// The real repository: tracked files through git, text from the working tree, the base through git.

class GitTree {
  constructor(root) { this.root = root; }

  git(args) { return spawnSync('git', args, { cwd: this.root, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 }); }

  list() {
    const listed = this.git(['ls-files', '-z']);
    if (listed.status !== 0) throw new Error(`git ls-files failed in ${this.root}`);
    return listed.stdout.split('\0').filter(Boolean).filter(rel => fs.existsSync(path.join(this.root, rel)));
  }

  read(rel) {
    try { return fs.readFileSync(path.join(this.root, ...rel.split('/')), 'utf8'); } catch { return null; }
  }

  census() { return new Census({ files: this.list(), read: rel => this.read(rel), reader: new TreeReader(this.root) }); }

  #must(args, what, input) {
    const run = spawnSync('git', args, { cwd: this.root, input, windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
    if (run.status !== 0) throw new Error(`${what} could not be read from git: ${String(run.error?.message || run.stderr).trim().slice(0, 200)}`);
    return run.stdout;
  }

  // The files changed between two commits (`to` null: the files as they stand), as [{ was, now }], a moved one as one pair.
  changes(from, to = null) {
    const parts = this.#must(['diff', '--name-status', '-z', '-M', '--no-ext-diff', from, ...(to ? [to] : []), '--'], 'what changed').toString('utf8').split('\0');
    const pairs = [];
    for (let at = 0; at < parts.length - 1;) {
      const kind = parts[at][0];
      if (kind === 'R') { pairs.push({ was: parts[at + 1], now: parts[at + 2] }); at += 3; continue; }
      if (!'AMDT'.includes(kind)) throw new Error(`what changed could not be read from git: ${parts[at + 1]} is ${kind === 'U' ? 'in a merge that is not finished' : `"${parts[at]}"`}`);
      pairs.push({ was: kind === 'A' ? null : parts[at + 1], now: kind === 'D' ? null : parts[at + 1] });
      at += 2;
    }
    return pairs;
  }

  // The text of each path at a commit (null: as it stands), '' for a null path. One that cannot be read is never empty.
  texts(commit, paths) {
    const missing = rel => { throw new Error(`${rel} could not be read ${commit ? `at ${commit.slice(0, 12)}` : 'here'}, so its lines are not known`); };
    if (!commit) return paths.map(rel => (rel === null ? '' : this.read(rel) ?? missing(rel)));
    const wanted = paths.filter(rel => rel !== null);
    const out = wanted.length ? this.#must(['cat-file', '--batch'], 'the files before the change', wanted.map(rel => `${commit}:${rel}\n`).join('')) : Buffer.alloc(0);
    let at = 0;
    return paths.map(rel => {
      if (rel === null) return '';
      const end = out.indexOf(10, at);
      const size = /^[0-9a-f]+ blob ([0-9]+)$/.exec(out.toString('utf8', at, end))?.[1];
      if (size === undefined) missing(rel);
      at = end + 1 + Number(size) + 1;
      return out.toString('utf8', end + 1, at - 1);
    });
  }

  // The commits HEAD holds beyond `base`: [{ sha, parents, subject, written }].
  own(base) {
    return this.#must(['log', '--format=%H%x00%P%x00%s%x00%aI', `${base}..HEAD`], 'the commits of this change').toString('utf8').split('\n').filter(Boolean)
      .map(line => line.split('\0')).map(([sha, parents, subject, written]) => ({ sha, parents: parents.split(' '), subject, written: Date.parse(written) }));
  }

  // When the growth limit reached the default branch, as `commit` holds it.
  landed(commit) {
    const cut = this.#must(['rev-parse', '--is-shallow-repository'], 'the history').toString('utf8').trim() !== 'false';
    const at = cut ? [] : this.#must(['log', '-m', '--first-parent', '--format=%cI', '-S"max_added_lines"', commit, '--', CONTRACT], 'when the growth limit landed').toString('utf8').trim().split('\n').filter(Boolean);
    if (!at.length) throw new Error('when the growth limit landed is not in this checkout: fetch full history');
    return Date.parse(at.at(-1));
  }

  // The base commit (DIFF_BASE when set, else where HEAD left `branch` on origin) and its contract, read
  // through git.
  base(environment = process.env, branch = 'main') {
    const requested = String(environment.DIFF_BASE || '').trim();
    let commit;
    if (requested) {
      const verified = this.git(['rev-parse', '--verify', '--quiet', `${requested}^{commit}`]);
      if (verified.status !== 0) throw new Error(`the base ${requested} is not a commit in this checkout; fetch full history, or set DIFF_BASE to a commit`);
      commit = verified.stdout.trim();
    } else {
      const mergeBase = this.git(['merge-base', 'HEAD', `origin/${branch}`]);
      if (mergeBase.status !== 0) throw new Error(`could not find where HEAD left origin/${branch}; fetch origin/${branch}, or set DIFF_BASE to the commit to compare with`);
      commit = mergeBase.stdout.trim();
    }
    const shown = this.git(['show', `${commit}:${CONTRACT}`]);
    const contract = shown.status === 0 ? RatchetContract.parse(shown.stdout) : null;
    return { commit, contract };
  }
}

// The pull request CI runs for, from its event file, or null when the run is for none.
function pullOf(environment) {
  if (environment.GITHUB_EVENT_NAME !== 'pull_request') return null;
  let pull;
  try { pull = JSON.parse(fs.readFileSync(environment.GITHUB_EVENT_PATH, 'utf8')).pull_request; } catch (error) { throw new Error(`the pull request's event file could not be read (${error.message})`); }
  if (!isRecord(pull) || !Number.isFinite(Date.parse(pull.created_at))) throw new Error('the event file does not say when the pull request was opened');
  return { created: pull.created_at, body: pull.body ?? '' };
}

// The growth check's answer for a description about to be posted from `root`, or null where the contract sets no limit or
// the folder does not hold the pull request's work. `pull` is given for one that is open: it returns { head, base }, the
// commit and the branch GitHub has for it, or null when they were not read.
function descriptionGrowth(root, body, { environment = process.env, pull = null } = {}) {
  const tree = new GitTree(root);
  const text = tree.read(CONTRACT);
  const contract = text === null ? null : RatchetContract.parse(text);
  if (contract?.errors.length) throw new Error(contract.errors[0]);
  if (!contract?.data.growth) return null;
  const open = pull && pull();
  if (pull && !open) throw new Error('the pull request was not read from GitHub, so whether this folder holds it is not known');
  if (open && tree.git(['merge-base', '--is-ancestor', open.head, 'HEAD']).status !== 0) return null;
  const base = tree.base(environment, open?.base);
  if (!tree.own(base.commit).length) return null;
  return GrowthCheck.of({ tree, census: tree.census(), contract, base, pull: { created: null, body } }).check();
}

const USAGE = 'Usage: toolkit-census.cjs <check|report|baseline> [--root <dir>]';

function main(argv = process.argv.slice(2), environment = process.env, out = process.stdout, err = process.stderr) {
  let root = path.resolve(__dirname, '..', '..');
  let mode = null;
  for (let k = 0; k < argv.length; k += 1) {
    if (argv[k] === '--root' && argv[k + 1]) { root = path.resolve(argv[k + 1]); k += 1; }
    else if (!mode && ['check', 'report', 'baseline'].includes(argv[k])) mode = argv[k];
    else { err.write(`Unknown argument ${argv[k]}. ${USAGE}\n`); return 2; }
  }
  if (!mode) { err.write(`${USAGE}\n`); return 2; }
  const tree = new GitTree(root);
  let census;
  let contract;
  try {
    census = tree.census();
    const text = tree.read(CONTRACT);
    if (text === null) throw new Error(`${CONTRACT} could not be read`);
    contract = RatchetContract.parse(text);
    if (contract.errors.length) throw new Error(contract.errors[0]);
    if (mode === 'report') {
      const c = contract.data;
      const sizes = census.sizes();
      const helpers = new Map();
      for (const row of sizes) {
        if (!SCRIPT_EXTENSIONS.includes(path.extname(row.path)) || /(^|\/)tests?\//.test(row.path)) continue;
        for (const m of census.text(row.path).matchAll(/^(?:async\s+)?function\s+(\w+)/gm)) {
          if (!helpers.has(m[1])) helpers.set(m[1], []);
          helpers.get(m[1]).push(row.path);
        }
      }
      const { ids, counts } = census.copiedIds(c);
      out.write(`${JSON.stringify({
        files: sizes,
        repeated_helpers: [...helpers].filter(([, files]) => files.length >= 3).sort((a, b) => b[1].length - a[1].length).map(([name, files]) => ({ name, files })),
        copied_model_ids: { ids, files: [...counts].map(([rel, hits]) => ({ path: rel, count: hits.length, lines: hits.map(h => h.line) })) },
        require_cycles: census.cycles(),
        dead_code: census.deadCode(),
      }, null, 1)}\n`);
      return 0;
    }
    if (mode === 'baseline') { out.write(`${JSON.stringify(baseline(census, contract.data), null, 2)}\n`); return 0; }
  } catch (error) { err.write(`CENSUS: ${error.message}\n`); return 2; }
  let base;
  try { base = tree.base(environment); } catch (error) { err.write(`CENSUS: ${error.message}\n`); return 2; }
  let result;
  try {
    result = new RatchetCheck({ census, contract: contract.data, base, growth: GrowthCheck.of({ tree, census, contract, base, pull: pullOf(environment) }) }).check();
  } catch (error) { err.write(`CENSUS: ${error.message}\n`); return 2; }
  for (const note of result.notes) out.write(`Note: ${note}\n`);
  const where = `base ${base.commit.slice(0, 12)}`;
  if (!result.errors.length) { out.write(`CENSUS RATCHETS: clear (${where})\n`); return 0; }
  out.write(`CENSUS RATCHETS: ${result.errors.length} found (${where})\n${result.errors.map(e => `- ${e}`).join('\n')}\n`);
  if (result.errors.some(error => !/^(?:size|built on): /.test(error))) out.write(`Each number in ${CONTRACT} only goes down; a rise needs an owner decision record named on its entry. \`node repo/scripts/toolkit-census.cjs baseline\` prints the lowered numbers.\n`);
  return 1;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ CONTRACT, SCHEMA, Census, GitTree, GrowthCheck, RatchetCheck, RatchetContract, baseline, cyclesOf, descriptionGrowth, fileMeasures, globPattern, idHits, main, modelIds });
