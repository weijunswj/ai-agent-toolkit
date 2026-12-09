#!/usr/bin/env node
'use strict';

// The harness fence: generic code never names a harness (OOP design playbook, "Plug-in code stays in
// its adapter"). It reads every tracked script outside tests, third-party code and harness adapters,
// and fails when a generic file names a harness in code, naming the file, line and term. Files that
// held harness code when the fence landed sit on an allowlist with a per-file count that only goes
// down; the refactor that moves harness code into adapters empties it.
//
// What it reads:
//   - .cjs, .js and .mjs files, tokenized with comments dropped (toolkit-hook-graph.cjs);
//   - .ps1, .sh and .py files, line by line, with `#` comments dropped; each line of a multi-line
//     string body (a PowerShell here-string, a shell heredoc, a Python triple-quoted string) is read
//     whole, since a `#` there is text.
// A hit is one identifier, string, template or regular expression (or one line of a line-read
// script) holding a harness name from the hook scope vocabulary (repo/contracts/hooks/hook-scope.json,
// `vocabulary.harness_names`) anywhere inside it, in any case: `claudeHome`, `CLAUDE_X`, '.codex/',
// /opencode/, require('./claude-x.cjs'). A model id (the contract's `model_id_pattern`) is not one.
// Harness branches always carry the name (`host === 'codex'`); a branch with no name in it
// (`kind === adapter.kind`) is the adapter pattern and passes by design.
//
// What it skips:
//   - a file whose path holds a harness name (the adapter naming convention);
//   - a script the hook scope file lists under exactly one harness, unless a `two-harnesses`
//     known_open item names it (a hook entry is its harness's adapter);
//   - the contract's `skip` globs (tests, third-party code), each with its reason.
//
// The contract (repo/contracts/harness-fence.json) holds two lists:
//   - `allowlist`: { path, count, reason, owner } per generic file holding harness code today. The
//     count must match the file exactly: higher fails naming the new lines (compared with the file at
//     the base), lower asks to lower it, zero asks to remove the entry. An entry new since the base, or
//     a count above the base's, fails, unless the entry carries `from: <path>` naming a base entry and
//     the counts of that path and every entry moved from it stay within the base count (a split or
//     rename moves an allowance, never grows it).
//   - `not_harness`: { path, term, reason } for a literal that is data, not harness code (a detection
//     list, a repository name). `term` is the exact token text. Permanent; refused once not found.
// The skip globs, model id pattern and not_harness terms only narrow what the fence counts: a hit the
// base list counts on a file the base holds fails once this list stops counting it, and one on new
// text or a new file leaves a note for the reviewer.
// Moves: a generic file that held counted harness code at the base and moved (git's rename
// detection, 50% similarity) to a path the fence skips or does not read fails; moved to an adapter
// path, it leaves a note for the reviewer. Known limit: it sees only the moves git pairs as a rename.
// A copy (the original kept or trimmed), a merge into an existing file, or a move with about half the
// file rewritten or added is not seen as a move. A base allowlisted file that is deleted gets a note,
// and the reviewer checks where its code went; a copy whose original stays gets none.
// The base is DIFF_BASE in CI, else where HEAD left origin/main (toolkit-diff-base.cjs). It runs
// only in this repository's own CI and writes nothing.
//
// Usage: node repo/scripts/check-harness-fence.cjs [--root <dir>] [--inventory]
//   --inventory prints every generic file holding harness terms, with its count and hits, as JSON.
// Exit 0 clear, 1 findings, 2 bad arguments or an unreadable contract, scope file or base.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SCOPE, tokenize } = require('./toolkit-hook-graph.cjs');
const { diffBase } = require('./toolkit-diff-base.cjs');

const CONTRACT = 'repo/contracts/harness-fence.json';
const SCHEMA = 'toolkit-harness-fence/v1';
const PLAYBOOK = 'skills/toolkit-playbooks/oop-design.md';
const TOKEN_EXTENSIONS = Object.freeze(['.cjs', '.js', '.mjs']);
const LINE_EXTENSIONS = Object.freeze(['.ps1', '.sh', '.py']);
const TOKEN_KINDS = new Set(['ident', 'string', 'template', 'regex']);

const isText = value => typeof value === 'string' && value.trim() !== '';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const terms = n => `${n} harness term${n === 1 ? '' : 's'}`;
const excerpt = text => {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > 70 ? `${flat.slice(0, 67)}...` : flat;
};

// A glob over repository paths: `**` any folders (or none), `*` any characters inside one name.
function globPattern(glob) {
  let source = '';
  for (let k = 0; k < glob.length; k += 1) {
    if (glob.startsWith('**/', k)) { source += '(?:.*/)?'; k += 2; }
    else if (glob.startsWith('**', k)) { source += '.*'; k += 1; }
    else if (glob[k] === '*') source += '[^/]*';
    else source += glob[k].replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

// The hits of `list` left once each hit of `minus` takes out one with the same kind and text.
function without(list, minus) {
  const left = new Map();
  for (const hit of minus) left.set(hit.key, (left.get(hit.key) || 0) + 1);
  return list.filter(hit => {
    const n = left.get(hit.key) || 0;
    if (n > 0) { left.set(hit.key, n - 1); return false; }
    return true;
  });
}

// One harness term found in code.
class Hit {
  constructor({ path: rel, line, term, text, kind }) {
    Object.assign(this, { path: rel, line, term, text, kind });
    Object.freeze(this);
  }

  get key() { return `${this.kind}\u0000${this.text}`; }

  toString() { return `${this.path}:${this.line}: ${this.term} in "${excerpt(this.text)}"`; }
}

// Finds harness names in one file's code.
class HarnessScanner {
  constructor({ names, modelIdPattern }) {
    const stems = [...new Set(names.map(name => name.toLowerCase()))]
      .filter((name, _, all) => !all.some(other => other !== name && name.includes(other)));
    this.stems = Object.freeze(stems);
    this.name = new RegExp(stems.map(stem => stem.replace(/[^a-z0-9]/g, m => `\\${m}`)).join('|'), 'i');
    this.modelId = new RegExp(modelIdPattern, 'gi');
  }

  // The harness name a piece of text holds once model ids are taken out, or null.
  termIn(text) {
    const match = String(text).replace(this.modelId, '').match(this.name);
    return match ? match[0].toLowerCase() : null;
  }

  namedPath(rel) { return this.termIn(rel) !== null; }

  // Line endings are made LF first, so a Windows checkout and a git blob give the same hits.
  scan(rel, text) {
    const source = String(text).replace(/\r\n?/g, '\n');
    const extension = path.posix.extname(rel);
    if (TOKEN_EXTENSIONS.includes(extension)) return this.scanTokens(rel, source);
    if (LINE_EXTENSIONS.includes(extension)) return this.scanLines(rel, source);
    return [];
  }

  scanTokens(rel, source) {
    const hits = [];
    const lower = source.toLowerCase();
    const starts = [0];
    for (let k = source.indexOf('\n'); k >= 0; k = source.indexOf('\n', k + 1)) starts.push(k + 1);
    const lineAt = offset => {
      let low = 0;
      let high = starts.length - 1;
      while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (starts[mid] <= offset) low = mid; else high = mid - 1;
      }
      return low + 1;
    };
    for (const token of tokenize(source)) {
      if (!TOKEN_KINDS.has(token.type)) continue;
      const term = this.termIn(token.value);
      if (!term) continue;
      // The line of the name itself, so a hit inside a long template names its own line.
      const found = lower.indexOf(term, token.at);
      hits.push(new Hit({ path: rel, line: lineAt(found < 0 ? token.at : found), term, text: token.value, kind: token.type }));
    }
    return hits;
  }

  scanLines(rel, source) {
    const hits = [];
    codeLines(path.posix.extname(rel), source).forEach((line, index) => {
      const code = line.trim();
      const term = code && this.termIn(code);
      if (term) hits.push(new Hit({ path: rel, line: index + 1, term, text: code, kind: 'line' }));
    });
    return hits;
  }
}

// ---------------------------------------------------------------------------------------------
// Line-read scripts: each line's code, in order, with `#` comments dropped. A line inside a
// multi-line string body (a PowerShell here-string, a shell heredoc, a Python triple-quoted string)
// is text, so it is read whole: a `#` there is not a comment. A body opens only outside quotes, and a
// false open makes the fence read more lines, never fewer.

function codeLines(extension, source) {
  const lines = source.split('\n');
  if (extension === '.ps1') return powerShellLines(lines);
  if (extension === '.sh') return shellLines(lines);
  return pythonLines(lines);
}

// A line without its `#` comment: a `#` at the start or after white space, outside quotes.
function dropComment(line) {
  let quote = null;
  for (let k = 0; k < line.length; k += 1) {
    const c = line[k];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (k === 0 || /\s/.test(line[k - 1]))) return line.slice(0, k);
  }
  return line;
}

// PowerShell: `<# #>` block comments, and here-strings from `@'` or `@"` at the end of a line to a
// line starting `'@` or `"@`.
function powerShellLines(lines) {
  let inBlock = false;
  let close = null;
  return lines.map(raw => {
    let line = raw;
    if (close) {
      if (!line.startsWith(close)) return line;
      line = line.slice(close.length);
      close = null;
    }
    if (inBlock) { const end = line.indexOf('#>'); if (end < 0) return ''; line = line.slice(end + 2); inBlock = false; }
    const open = line.indexOf('<#');
    if (open >= 0) { const end = line.indexOf('#>', open + 2); if (end < 0) inBlock = true; line = line.slice(0, open) + (end < 0 ? '' : line.slice(end + 2)); }
    const code = dropComment(line);
    let quote = null;
    for (let k = 0; k < code.length; k += 1) {
      const c = code[k];
      if (quote) { if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === '@' && (code[k + 1] === "'" || code[k + 1] === '"') && code.slice(k + 2).trim() === '') { close = `${code[k + 1]}@`; break; }
    }
    return code;
  });
}

// Shell: heredocs `<<WORD`, `<<'WORD'`, `<<"WORD"`, `<<\WORD` and `<<-WORD` (tabs stripped before
// the end line), each to the line that is exactly WORD. A here-string (`<<<`) is one line.
const HEREDOC = /^<<(-?)[ \t]*(?:'([^']+)'|"([^"]+)"|\\?([A-Za-z_][A-Za-z0-9_]*))/;
function shellLines(lines) {
  const pending = [];
  return lines.map(line => {
    if (pending.length) {
      const { word, tabs } = pending[0];
      if ((tabs ? line.replace(/^\t+/, '') : line) !== word) return line;
      pending.shift();
    }
    const code = dropComment(line);
    let quote = null;
    for (let k = 0; k < code.length; k += 1) {
      const c = code[k];
      if (quote) { if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (!code.startsWith('<<', k) || code[k + 2] === '<' || code[k - 1] === '<') continue;
      const match = code.slice(k).match(HEREDOC);
      if (!match) continue;
      pending.push({ word: match[2] ?? match[3] ?? match[4], tabs: match[1] === '-' });
      k += match[0].length - 1;
    }
    return code;
  });
}

// Python: `#` comments outside strings, and `'''` or `"""` strings, which may run over many lines.
function pythonLines(lines) {
  let close = null;
  return lines.map(line => {
    let code = '';
    let k = 0;
    if (close) {
      const end = line.indexOf(close);
      if (end < 0) return line;
      code = line.slice(0, end + 3);
      k = end + 3;
      close = null;
    }
    let quote = null;
    for (; k < line.length; k += 1) {
      const c = line[k];
      if (quote) { code += c; if (c === quote) quote = null; continue; }
      const triple = line.startsWith("'''", k) ? "'''" : line.startsWith('"""', k) ? '"""' : null;
      if (triple) {
        const end = line.indexOf(triple, k + 3);
        if (end < 0) { close = triple; return code + line.slice(k); }
        code += line.slice(k, end + 3);
        k = end + 2;
      } else if (c === '#' && (k === 0 || /\s/.test(line[k - 1]))) {
        return code;
      } else {
        if (c === '"' || c === "'") quote = c;
        code += c;
      }
    }
    return code;
  });
}

// The contract file, checked once where it is read.
class FenceContract {
  constructor(data) {
    this.errors = [];
    const fail = message => this.errors.push(`${CONTRACT}: ${message}`);
    if (!isRecord(data) || data.schema !== SCHEMA) fail(`needs "schema": "${SCHEMA}"`);
    const list = key => (Array.isArray(data?.[key]) ? data[key] : (fail(`needs a "${key}" list`), []));
    this.modelIdPattern = isText(data?.model_id_pattern) ? data.model_id_pattern : (fail('needs a "model_id_pattern"'), '(?!)');
    try { new RegExp(this.modelIdPattern); } catch { fail('model_id_pattern is not a regular expression'); this.modelIdPattern = '(?!)'; }
    this.skip = list('skip').filter(item => {
      if (isText(item?.glob) && isText(item?.reason)) return true;
      return fail('every skip item needs a glob and a reason'), false;
    }).map(item => ({ ...item, pattern: globPattern(item.glob) }));
    this.allowlist = new Map();
    for (const item of list('allowlist')) {
      if (!isText(item?.path) || !isText(item?.reason) || !isText(item?.owner) || !/#\d+/.test(item.owner)) { fail(`allowlist entry ${item?.path || '(no path)'} needs a path, a reason and an owner naming the issue that clears it`); continue; }
      if (!Number.isInteger(item.count) || item.count < 1) { fail(`allowlist entry ${item.path} needs a count of 1 or more`); continue; }
      if (item.from !== undefined && !isText(item.from)) { fail(`allowlist entry ${item.path} has a "from" that is not a path`); continue; }
      if (this.allowlist.has(item.path)) { fail(`allowlist entry ${item.path} is listed twice`); continue; }
      this.allowlist.set(item.path, item);
    }
    this.notHarness = new Map();
    for (const item of list('not_harness')) {
      if (!isText(item?.path) || !isText(item?.term) || !isText(item?.reason)) { fail('every not_harness item needs a path, a term and a reason'); continue; }
      const id = `${item.path}\u0000${item.term}`;
      if (this.notHarness.has(id)) { fail(`not_harness ${item.path} "${item.term}" is listed twice`); continue; }
      this.notHarness.set(id, item);
    }
  }

  static parse(text) {
    let data;
    try { data = JSON.parse(text); } catch (error) {
      const contract = new FenceContract(null);
      contract.errors = [`${CONTRACT}: is not readable JSON (${error.message})`];
      return contract;
    }
    return new FenceContract(data);
  }

  skipItem(rel) { return this.skip.find(item => item.pattern.test(rel)) ?? null; }

  isNotHarness(rel, text) { return this.notHarness.has(`${rel}\u0000${text}`); }
}

// The hook scope facts the fence reads: harness names, and hook entry scripts that belong to one
// harness.
class HookScope {
  constructor(data) {
    this.errors = [];
    const names = data?.vocabulary?.harness_names;
    if (!Array.isArray(names) || !names.length || !names.every(isText)) this.errors.push(`${SCOPE} needs vocabulary.harness_names`);
    this.names = Array.isArray(names) ? names.filter(isText) : [];
    const harnessesOf = new Map();
    for (const hook of Array.isArray(data?.hooks) ? data.hooks : []) {
      if (!isText(hook?.script) || !isText(hook?.harness)) continue;
      harnessesOf.set(hook.script, new Set([...(harnessesOf.get(hook.script) || []), hook.harness]));
    }
    const shared = new Set((Array.isArray(data?.known_open) ? data.known_open : [])
      .map(item => String(item?.id || '')).filter(id => id.startsWith('two-harnesses:')).map(id => id.slice('two-harnesses:'.length)));
    this.singleHarness = new Map([...harnessesOf].filter(([script, set]) => set.size === 1 && !shared.has(script)).map(([script, set]) => [script, [...set][0]]));
  }
}

// The fence over one repository snapshot. Dependencies come in: `files` lists tracked paths, `reader`
// reads a path's text (null when absent), `base` is null or { commit, contract (FenceContract or
// null), read(rel) } for the base commit, and `renames` lists the { from, to } moves since the base.
class HarnessFence {
  constructor({ files, reader, contract, scope, base = null, renames = [] }) {
    Object.assign(this, { files, reader, contract, scope, base, renames });
    this.scanner = new HarnessScanner({ names: scope.names, modelIdPattern: contract.modelIdPattern });
  }

  // 'generic', 'adapter', 'skip' or 'unread', with the reason for the last three. `view` is this
  // fence's contract and scanner, or the base's.
  classify(rel, { contract, scanner } = this) {
    const extension = path.posix.extname(rel);
    if (!TOKEN_EXTENSIONS.includes(extension) && !LINE_EXTENSIONS.includes(extension)) return { kind: 'unread', reason: 'not a script the fence reads' };
    const skip = contract.skipItem(rel);
    if (skip) return { kind: 'skip', reason: skip.reason, cause: `skip glob ${skip.glob}` };
    if (scanner.namedPath(rel)) return { kind: 'adapter', reason: 'its path names a harness', cause: 'the model_id_pattern' };
    if (this.scope.singleHarness.has(rel)) return { kind: 'adapter', reason: `the hook scope file lists it under ${this.scope.singleHarness.get(rel)} only` };
    return { kind: 'generic', reason: null };
  }

  // Each generic file's counted hits (not_harness terms taken out), and the not_harness ids used.
  survey(view = this) {
    const counted = new Map();
    const usedNotHarness = new Set();
    const classes = new Map();
    for (const rel of this.files.list()) {
      const cls = this.classify(rel, view);
      classes.set(rel, cls);
      if (cls.kind !== 'generic') continue;
      const text = this.reader.read(rel);
      if (text === null) continue;
      const hits = view.scanner.scan(rel, text).filter(hit => {
        if (!view.contract.isNotHarness(rel, hit.text)) return true;
        usedNotHarness.add(`${rel}\u0000${hit.text}`);
        return false;
      });
      if (hits.length) counted.set(rel, hits);
    }
    return { counted, usedNotHarness, classes };
  }

  inventory() {
    const { counted } = this.survey();
    return [...counted].sort(([a], [b]) => a.localeCompare(b)).map(([rel, hits]) => ({ path: rel, count: hits.length, hits: hits.map(hit => `${hit.line}: ${hit.term} in "${excerpt(hit.text)}"`) }));
  }

  check() {
    const errors = [...this.contract.errors, ...this.scope.errors];
    const notes = [];
    if (errors.length) return { errors, notes };
    const { counted, usedNotHarness, classes } = this.survey();
    const allow = this.contract.allowlist;

    for (const [rel, hits] of counted) {
      const entry = allow.get(rel);
      if (!entry) { for (const hit of hits) errors.push(`${hit}: a harness name in a generic file`); continue; }
      if (hits.length > entry.count) {
        const fresh = this.newHits(entry, hits);
        errors.push(`${rel} holds ${terms(hits.length)} and its allowlist entry allows ${entry.count}; the count only goes down`);
        if (fresh.length) for (const hit of fresh) errors.push(`${hit}: new since the base`);
        else errors.push(`${rel}: could not tell which line is new (no base copy to compare with)`);
      } else if (hits.length < entry.count) errors.push(`${rel} now holds ${terms(hits.length)}: lower its allowlist count to ${hits.length}`);
    }
    for (const [rel] of allow) {
      if (counted.has(rel)) continue;
      const cls = classes.get(rel);
      if (!cls) errors.push(`allowlist entry ${rel}: the file no longer exists, so remove its entry`);
      else if (cls.kind !== 'generic') errors.push(`allowlist entry ${rel}: the fence no longer reads it (${cls.reason}), so remove its entry`);
      else errors.push(`allowlist entry ${rel}: the file holds no harness terms now, so remove its entry`);
    }
    for (const [id, item] of this.contract.notHarness) {
      if (usedNotHarness.has(id)) continue;
      errors.push(`not_harness ${item.path} "${item.term}" is no longer found${classes.get(item.path)?.kind === 'generic' ? '' : ' in a file the fence reads'}: remove it`);
    }
    for (const item of this.contract.skip) {
      if (![...classes.keys()].some(rel => item.pattern.test(rel))) errors.push(`skip glob ${item.glob} matches no tracked file: remove it`);
    }
    this.checkShrinkOnly(errors, notes, counted);
    return { errors, notes };
  }

  // Head hits beyond the base copy's, matched by kind and exact text.
  newHits(entry, hits) {
    if (!this.base) return [];
    const baseText = this.base.read(entry.path) ?? (entry.from ? this.base.read(entry.from) : null);
    if (baseText === null) return [];
    return without(hits, this.scanner.scan(entry.path, baseText));
  }

  checkShrinkOnly(errors, notes, counted) {
    if (!this.base) { notes.push('no base commit, so the only-goes-down check did not run'); return; }
    const before = this.base.contract;
    if (!before) { notes.push(`no ${CONTRACT} at the base, so the only-goes-down check starts once it lands`); return; }
    if (before.errors.length) { errors.push(`${CONTRACT} at the base cannot be read: ${before.errors[0]}`); return; }
    const was = before.allowlist;
    const moved = new Map();
    for (const [rel, entry] of this.contract.allowlist) {
      const old = was.get(rel);
      if (old) {
        if (entry.count > old.count) errors.push(`allowlist entry ${rel} rose from ${old.count} to ${entry.count} since the base: the count only goes down, so move the harness code into its adapter`);
        continue;
      }
      if (!entry.from) { errors.push(`allowlist entry ${rel} is new since the base: the list only shrinks, so put the harness code in its adapter`); continue; }
      if (!was.has(entry.from)) { errors.push(`allowlist entry ${rel} moves from ${entry.from}, which has no entry at the base`); continue; }
      moved.set(entry.from, [...(moved.get(entry.from) || []), entry]);
    }
    for (const [from, entries] of moved) {
      const total = entries.reduce((sum, entry) => sum + entry.count, 0) + (this.contract.allowlist.get(from)?.count || 0);
      if (total > was.get(from).count) errors.push(`allowlist entries moved from ${from} (${entries.map(e => e.path).join(', ')}) total ${total}, above its base count ${was.get(from).count}: a move never grows the allowance`);
    }
    for (const [id, item] of this.contract.notHarness) {
      if (!before.notHarness.has(id)) notes.push(`not_harness ${item.path} "${item.term}" is new since the base: the reviewer checks it is data, not harness code`);
    }
    this.checkSettingsNarrow(before, counted, errors, notes);
    this.checkRenames(before, errors, notes);
  }

  // A generic file that held counted harness code at the base stays fenced when it moves: moved to
  // a path the fence skips or does not read, it fails; moved to an adapter path, the reviewer checks
  // it holds only that harness's code. A move git does not pair as a rename (a merge into an existing
  // file, about half the file rewritten or added) is not seen, nor is a copy that keeps or trims its
  // original. A base allowlisted file that is deleted, with no `from` entry carrying its allowance,
  // gets a note so the reviewer checks where its code went; a copy whose original stays gets none.
  checkRenames(before, errors, notes) {
    const view = { contract: before, scanner: new HarnessScanner({ names: this.scope.names, modelIdPattern: before.modelIdPattern }) };
    for (const { from, to } of this.renames) {
      if (this.classify(from, view).kind !== 'generic') continue;
      const baseText = this.base.read(from);
      if (baseText === null || !view.scanner.scan(from, baseText).some(hit => !before.isNotHarness(from, hit.text))) continue;
      const now = this.classify(to);
      if (now.kind === 'skip') errors.push(`${from} moved to ${to}, which the fence skips (${now.cause}): generic code is not a test or third-party code; keep it in a fenced path, or take the harness code out to its adapter in an earlier change, then move the file`);
      else if (now.kind === 'unread') errors.push(`${from} moved to ${to}, which the fence does not read (${now.reason}): keep it a script the fence reads, or take the harness code out to its adapter in an earlier change, then move the file`);
      else if (now.kind === 'adapter') notes.push(`${from} moved to ${to}, an adapter path (${now.reason}): the reviewer checks it holds only that harness's code`);
    }
    const present = new Set(this.files.list());
    const accounted = new Set([...this.renames.map(item => item.from), ...[...this.contract.allowlist.values()].map(entry => entry.from).filter(Boolean)]);
    for (const [rel] of before.allowlist) {
      if (present.has(rel) || accounted.has(rel) || this.contract.allowlist.has(rel)) continue;
      notes.push(`${rel} held harness code at the base and is gone, with no move git pairs as a rename: the reviewer checks where that code went (a copy, or a move rewritten past git's rename similarity, is not seen)`);
    }
  }

  // The skip globs, model id pattern and not_harness terms only narrow what the fence counts: every
  // hit the base list counts on this text, in a file at the base, is still counted here. A hit the
  // base copy does not hold (new text, or a new file) gets a note for the reviewer instead.
  checkSettingsNarrow(before, counted, errors, notes) {
    const globs = new Set(before.skip.map(item => item.glob));
    for (const item of this.contract.skip) if (!globs.has(item.glob)) notes.push(`skip glob ${item.glob} is new since the base: the reviewer checks it covers no harness code`);
    const samePattern = before.modelIdPattern === this.contract.modelIdPattern;
    if (!samePattern) notes.push('model_id_pattern changed since the base: the reviewer checks it matches model ids only');
    const newExceptions = [...this.contract.notHarness.keys()].some(id => !before.notHarness.has(id));
    if (samePattern && this.contract.skip.every(item => globs.has(item.glob)) && !newExceptions) return;
    const view = { contract: before, scanner: new HarnessScanner({ names: this.scope.names, modelIdPattern: before.modelIdPattern }) };
    for (const [rel, hits] of this.survey(view).counted) {
      const dropped = without(hits, counted.get(rel) || []);
      if (!dropped.length) continue;
      // The base copy: this path, else the base file a `from` move names.
      const from = this.base.read(rel) !== null ? rel : this.contract.allowlist.get(rel)?.from;
      const baseText = from ? this.base.read(from) : null;
      const old = baseText === null ? [] : view.scanner.scan(rel, baseText).filter(hit => !before.isNotHarness(from, hit.text));
      // Matching by text alone lets a small edit make old code read as new, so no more hits are new
      // than the file gained over its base copy.
      const fresh = without(dropped, old).slice(0, Math.max(0, hits.length - old.length));
      const lost = dropped.filter(hit => !fresh.includes(hit));
      const cause = hit => {
        const cls = this.classify(rel);
        if (cls.kind !== 'generic') return cls.cause || cls.reason;
        return this.contract.isNotHarness(rel, hit.text) ? `not_harness "${hit.text}"` : 'the model_id_pattern';
      };
      const causes = list => [...new Set(list.map(cause))].join(', ');
      if (lost.length) {
        errors.push(`${rel}: ${terms(lost.length)} the base list counts are not counted now (${causes(lost)}): the fence's settings only narrow, so put the harness code in its adapter`);
        for (const hit of lost) errors.push(`${hit}: counted at the base, not now (${cause(hit)})`);
      }
      if (fresh.length) notes.push(`${rel}: ${fresh.length} new harness term${fresh.length === 1 ? '' : 's'} not counted (${causes(fresh)}): the reviewer checks ${fresh.length === 1 ? 'it is' : 'they are'} data, not harness code`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The real repository: tracked files through git, text from the working tree, the base through git.

class GitRepository {
  constructor(root) { this.root = root; }

  git(args) { return spawnSync('git', args, { cwd: this.root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 }); }

  list() {
    const listed = this.git(['ls-files', '-z']);
    if (listed.status !== 0) throw new Error(`git ls-files failed in ${this.root}`);
    return listed.stdout.split('\0').filter(Boolean).filter(rel => fs.existsSync(path.join(this.root, rel)));
  }

  read(rel) {
    try { return fs.readFileSync(path.join(this.root, ...rel.split('/')), 'utf8'); } catch { return null; }
  }

  // The base commit: DIFF_BASE when set, else where HEAD left origin/main.
  base(environment = process.env) {
    const commit = diffBase({ git: args => this.git(args), environment });
    const read = rel => {
      const shown = this.git(['show', `${commit}:${rel}`]);
      return shown.status === 0 ? shown.stdout : null;
    };
    const text = read(CONTRACT);
    return { commit, contract: text === null ? null : FenceContract.parse(text), read };
  }

  // The files moved since the base commit, as git finds them (tracked files, its default 50%
  // similarity).
  renames(commit) {
    const listed = this.git(['diff', '-M', '--name-status', '-z', commit]);
    if (listed.status !== 0) throw new Error(`git diff could not list the files moved since ${commit.slice(0, 12)}`);
    const fields = listed.stdout.split('\0');
    const moves = [];
    for (let k = 0; k < fields.length && fields[k];) {
      const status = fields[k];
      const paths = /^[RC]/.test(status) ? 2 : 1;
      if (status.startsWith('R')) moves.push({ from: fields[k + 1], to: fields[k + 2] });
      k += 1 + paths;
    }
    return moves;
  }
}

function fenceFor(root, { base = null } = {}) {
  const repo = new GitRepository(root);
  const read = rel => {
    const text = repo.read(rel);
    if (text === null) throw new Error(`${rel} could not be read`);
    return text;
  };
  const contract = FenceContract.parse(read(CONTRACT));
  let scopeData;
  try { scopeData = JSON.parse(read(SCOPE)); } catch (error) { throw new Error(`${SCOPE} is not readable JSON (${error.message})`); }
  return new HarnessFence({ files: repo, reader: repo, contract, scope: new HookScope(scopeData), base, renames: base ? repo.renames(base.commit) : [] });
}

function main(argv = process.argv.slice(2), environment = process.env) {
  let root = path.resolve(__dirname, '..', '..');
  let report = false;
  for (let k = 0; k < argv.length; k += 1) {
    if (argv[k] === '--root' && argv[k + 1]) { root = path.resolve(argv[k + 1]); k += 1; }
    else if (argv[k] === '--inventory') report = true;
    else { process.stderr.write(`Unknown argument ${argv[k]}. Usage: check-harness-fence.cjs [--root <dir>] [--inventory]\n`); return 2; }
  }
  let fence;
  try {
    fence = fenceFor(root, { base: report ? null : new GitRepository(root).base(environment) });
  } catch (error) { process.stderr.write(`HARNESS FENCE: ${error.message}\n`); return 2; }
  const unreadable = [...fence.contract.errors, ...fence.scope.errors];
  if (fence.base?.contract?.errors.length) unreadable.push(`${CONTRACT} at the base cannot be read: ${fence.base.contract.errors[0]}`);
  if (unreadable.length) { process.stderr.write(unreadable.map(e => `HARNESS FENCE: ${e}\n`).join('')); return 2; }
  if (report) { process.stdout.write(`${JSON.stringify(fence.inventory(), null, 2)}\n`); return 0; }
  const { errors, notes } = fence.check();
  for (const note of notes) process.stdout.write(`Note: ${note}\n`);
  const where = `base ${fence.base.commit.slice(0, 12)}, ${fence.contract.allowlist.size} allowlisted`;
  if (!errors.length) { process.stdout.write(`HARNESS FENCE: clear (${where})\n`); return 0; }
  process.stdout.write(`HARNESS FENCE: ${errors.length} found (${where})\n${errors.map(e => `- ${e}`).join('\n')}\n`);
  process.stdout.write(`Move the harness code into that harness's adapter, behind the host interface; renaming a generic file, or moving it into a test or third-party folder, does not fix it, and a file moves only in a change after the one that takes its harness code out: ${PLAYBOOK}, "Harness fence".\n`);
  return 1;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ CONTRACT, SCHEMA, FenceContract, GitRepository, HarnessFence, HarnessScanner, Hit, HookScope, fenceFor, globPattern, main });
