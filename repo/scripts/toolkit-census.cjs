#!/usr/bin/env node
'use strict';

// The codebase census: read-only measures of Toolkit's own source, and four ratchets CI holds so the
// refactor never runs on a growing base. It reads tracked files and git only; it never writes, runs
// the code it reads or uses the network.
//
// Measures (`report`, JSON): per code file its lines, bytes, top-level functions, classes and effects
// (child processes, file writes, network, environment reads); helper names defined in three or more
// source files; startup text; copied model ids; require cycles; and a dead-code list (code files no
// other tracked file names, and exported names no other file uses), which is a list for a person to
// check, never a finding: a file can be started by a name built at run time.
//
// Ratchets (`check`), each naming the failure it prevents, from repo/contracts/census-ratchets.json:
//   - file size: a code file over `max_lines` must be on `known_large`, under its own `max_lines`
//     ceiling. Prevents oversized files from growing further or new ones appearing while the
//     refactor splits them. A listed file back under the limit, or gone, must leave the list.
//   - startup text: the bytes every session loads (the listed rule files and each skill's name and
//     description) stay at or under `max_bytes`. Prevents the fixed start of every chat from growing
//     unseen; on failure it names the parts that grew since the base.
//   - copied model ids: a model id from the registry files, written in any other tracked file outside
//     the skipped dated records, must match that file's `allowlist` count exactly. Prevents a model
//     rename from needing edits in files that should ask the registry.
//   - require cycles: every cycle in the static require graph (requires inside functions included)
//     must equal a `known` entry. Prevents new modules from requiring each other in a loop, which
//     hands one of them a half-built module at load time.
// Each ratchet only tightens against the contract at the base: a new entry, a higher ceiling or count,
// a larger known cycle, or a change to what is counted (a startup file or the skills glob dropped, a
// copied-id skip glob added, a registry file added or dropped) fails unless that entry or section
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

const CONTRACT = 'repo/contracts/census-ratchets.json';
const SCHEMA = 'toolkit-census-ratchets/v1';
const CODE_EXTENSIONS = Object.freeze(['.cjs', '.js', '.mjs', '.ps1', '.sh', '.py']);
const SCRIPT_EXTENSIONS = Object.freeze(['.cjs', '.js', '.mjs']);
const DECISION = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+$/;
const TEXT_LIMIT = 4 * 1024 * 1024;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';
const isCount = value => Number.isInteger(value) && value >= 0;
const lineCount = text => (text === '' ? 0 : text.replace(/\r?\n$/, '').split(/\r?\n/).length);
const byKey = (list, key) => new Map(list.map(item => [item[key], item]));
const cycleKey = files => [...files].sort().join(' | ');
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

// A skill's name and description lines from its frontmatter, the text a host lists at startup.
function skillListing(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return '';
  return match[1].split(/\r?\n/).filter(line => /^(?:name|description):/.test(line)).join('\n');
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
    const startup = data.startup_text;
    need(isRecord(startup) && isCount(startup.max_bytes) && Array.isArray(startup.files) && startup.files.every(isText) && isText(startup.skills), 'startup_text needs max_bytes, files and skills');
    if (isRecord(startup)) decision(startup, 'startup_text');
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

  // Startup text: each listed file whole, and each skill's listing lines.
  startup(contract) {
    const parts = [];
    for (const rel of contract.startup_text.files) {
      const text = this.text(rel);
      parts.push({ part: rel, bytes: text === null ? 0 : Buffer.byteLength(text.replace(/\r\n/g, '\n')), missing: text === null });
    }
    const skills = globPattern(contract.startup_text.skills);
    for (const rel of this.#files.filter(f => skills.test(f)).sort()) {
      const text = this.text(rel);
      if (text !== null) parts.push({ part: `${rel} (name and description)`, bytes: Buffer.byteLength(skillListing(text)) });
    }
    const bytes = parts.reduce((sum, part) => sum + part.bytes, 0);
    return { bytes, estimated_tokens: Math.ceil(bytes / 4), parts };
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
      const text = this.text(rel);
      if (text === null) continue;
      let loads = [];
      try { loads = edgesOf(this.#reader, rel, text, tokenize(text)).loads; } catch { loads = []; }
      edges.set(rel, [...new Set(loads)].filter(target => known.has(target)).sort());
    }
    return edges;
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
  constructor({ census, contract, base = null }) {
    Object.assign(this, { census, contract, base });
  }

  check() {
    const errors = [];
    const notes = [];
    this.#fileSize(errors);
    this.#startup(errors);
    this.#copied(errors);
    this.#cycles(errors);
    this.#onlyTightens(errors, notes);
    return { errors, notes };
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

  #startup(errors) {
    const settings = this.contract.startup_text;
    const now = this.census.startup(this.contract);
    for (const part of now.parts) if (part.missing) errors.push(`startup text: ${part.part} could not be read; fix the path in ${CONTRACT}`);
    if (now.bytes <= settings.max_bytes) return;
    let grew = '';
    if (this.base?.census && this.base.contract?.data) {
      const before = byKey(this.base.census.startup(this.base.contract.data).parts, 'part');
      const changes = now.parts.map(part => ({ part: part.part, delta: part.bytes - (before.get(part.part)?.bytes ?? 0) })).filter(c => c.delta > 0);
      grew = changes.length ? `; grew since the base: ${changes.map(c => `${c.part} +${c.delta}`).join(', ')}` : '';
    }
    errors.push(`startup text: ${now.bytes} bytes, over the ${settings.max_bytes}-byte budget${grew}; move a whole rule to a routed doc or delete one, never reword it shorter`);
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
    if (now.startup_text.max_bytes > was.startup_text.max_bytes) rise('startup_text max_bytes', now.startup_text, was.startup_text, was.startup_text.max_bytes, now.startup_text.max_bytes);
    const dropped = was.startup_text.files.filter(rel => !now.startup_text.files.includes(rel));
    if (dropped.length || now.startup_text.skills !== was.startup_text.skills) {
      if (!decided(now.startup_text, was.startup_text)) errors.push(`only tightens: startup_text stopped counting ${dropped.length ? dropped.join(', ') : `skills ${was.startup_text.skills}`}; it needs a decision record`);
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
    const cyclesWas = was.require_cycles.known.map(entry => entry.files);
    for (const entry of now.require_cycles.known) {
      const covered = cyclesWas.some(files => entry.files.every(f => files.includes(f)));
      if (!covered) added(`known cycle ${cycleKey(entry.files)}`, entry);
    }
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
    startup_text: { ...contract.startup_text, max_bytes: Math.min(contract.startup_text.max_bytes, census.startup(contract).bytes) },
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

  // The base commit (DIFF_BASE when set, else where HEAD left origin/main), its contract and a census
  // of its startup text, read through git.
  base(environment = process.env) {
    const requested = String(environment.DIFF_BASE || '').trim();
    let commit;
    if (requested) {
      const verified = this.git(['rev-parse', '--verify', '--quiet', `${requested}^{commit}`]);
      if (verified.status !== 0) throw new Error(`the base ${requested} is not a commit in this checkout; fetch full history, or set DIFF_BASE to a commit`);
      commit = verified.stdout.trim();
    } else {
      const mergeBase = this.git(['merge-base', 'HEAD', 'origin/main']);
      if (mergeBase.status !== 0) throw new Error('could not find where HEAD left origin/main; fetch origin/main, or set DIFF_BASE to the commit to compare with');
      commit = mergeBase.stdout.trim();
    }
    const read = rel => {
      const shown = this.git(['show', `${commit}:${rel}`]);
      return shown.status === 0 ? shown.stdout : null;
    };
    const listed = this.git(['ls-tree', '-r', '-z', '--name-only', commit]);
    if (listed.status !== 0) throw new Error(`could not list the base ${commit}`);
    const text = read(CONTRACT);
    const contract = text === null ? null : RatchetContract.parse(text);
    const census = new Census({ files: listed.stdout.split('\0').filter(Boolean), read, reader: null });
    return { commit, contract, census };
  }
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
        startup_text: census.startup(c),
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
  try { result = new RatchetCheck({ census, contract: contract.data, base }).check(); } catch (error) { err.write(`CENSUS: ${error.message}\n`); return 2; }
  for (const note of result.notes) out.write(`Note: ${note}\n`);
  const where = `base ${base.commit.slice(0, 12)}`;
  if (!result.errors.length) { out.write(`CENSUS RATCHETS: clear (${where})\n`); return 0; }
  out.write(`CENSUS RATCHETS: ${result.errors.length} found (${where})\n${result.errors.map(e => `- ${e}`).join('\n')}\n`);
  out.write(`Each number in ${CONTRACT} only goes down; a rise needs an owner decision record named on its entry. \`node repo/scripts/toolkit-census.cjs baseline\` prints the lowered numbers.\n`);
  return 1;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ CONTRACT, SCHEMA, Census, GitTree, RatchetCheck, RatchetContract, baseline, cyclesOf, fileMeasures, globPattern, idHits, main, modelIds, skillListing });
