'use strict';

// Toolkit-generated files a merge train rebuilds instead of ejecting a member (toolkit-merge-train.cjs).
// When a member's boarding merge stops on conflicts and every conflicted file is in REBUILDABLE and
// passes its rule, the train resolves those files mechanically, runs the table's generator on the
// combined tree, and boards the member; any other conflict ejects it as before. build, verify and the
// fresh build behind landing equivalence all call `resolve`, so a recorded rebuild replays to the same
// tree or the train is refused.
//
// The table is fixed here, never read from a manifest, so a manifest cannot add a file or a command.
// Each kind's rule:
//   marker  every conflict hunk is only Toolkit BEGIN marker lines of a listed block, the same block on
//           all three sides (they differ only in toolkit= and sha256=); the train's lines are taken, then
//           the generator rewrites the block from its source. A hunk holding any other line ejects.
//   whole   the whole file is generated: the generator rewrites it from the combined tree.
//   union   playbook-history.json, an append-only list per playbook: each list becomes the train's list
//           plus the member's new hashes in order. A removed or reordered hash, or any other key that
//           differs between the two sides, ejects.
// CHANGELOG.md and the version files are left out on purpose: a conflict there means the member carries
// its own bump. Shard timings are left out too (not reproducible), as is every hand-written file.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { findBlocks } = require('./toolkit-managed-block.cjs');

const REBUILDABLE = Object.freeze({
  'README.md': Object.freeze({ kind: 'marker', blocks: Object.freeze(['SOURCE-OF-TRUTH-CONTRACT']), command: Object.freeze(['repo/scripts/sync-repo-doc-contract.cjs', '--write']) }),
  'repo/docs/published-surface-audit-baseline.json': Object.freeze({ kind: 'whole', command: Object.freeze(['repo/scripts/audit-published-surfaces.cjs', '--write-baseline']) }),
  'repo/contracts/agent-rules/playbook-history.json': Object.freeze({ kind: 'union', command: null }),
});
// The trailer on a boarding merge that rebuilt files, naming them.
const TRAILER = 'Train-Regenerated';
// Conflict markers long and labelled enough that no line of a real file matches them.
const MARKER_SIZE = 40;
const MARK = Object.freeze({ ours: `${'<'.repeat(MARKER_SIZE)} train`, base: `${'|'.repeat(MARKER_SIZE)} base`, split: '='.repeat(MARKER_SIZE), theirs: `${'>'.repeat(MARKER_SIZE)} member` });
const HASH = /^[0-9a-f]{16}$/;
// A playbook list's name: a playbook file name such as INDEX.md, nothing else (no path, no object key such as __proto__).
const PLAYBOOK_NAME = /^[A-Za-z0-9][A-Za-z0-9.-]*\.md$/;

const rebuildable = file => Object.prototype.hasOwnProperty.call(REBUILDABLE, file);

// One line read as a Toolkit BEGIN marker by the shared parser (toolkit-managed-block.cjs), closed with
// its own END line: { source, name, format, version, digest }, or null when it is no BEGIN marker.
function parseBeginLine(line) {
  const named = /^<!-- AI-AGENT-TOOLKIT:(\S+):BEGIN (\S+) /.exec(line);
  if (!named) return null;
  const { blocks, errors } = findBlocks(`${line}\n<!-- AI-AGENT-TOOLKIT:${named[1]}:END ${named[2]} -->`);
  return errors.length || blocks.length !== 1 ? null : blocks[0];
}

// The marker kind's resolution of `merged` (git merge-file --diff3 output with MARK lines) for a file
// whose generator rewrites `blocks`: { text } with each hunk taking the train's lines, or { reason }.
function markerResolution(merged, blocks) {
  const lines = merged.split('\n');
  const out = [];
  const bare = line => line.replace(/\r$/, '');
  for (let index = 0; index < lines.length; index += 1) {
    if (bare(lines[index]) !== MARK.ours) { out.push(lines[index]); continue; }
    const parts = { ours: [], base: [], theirs: [] };
    let part = 'ours';
    let closed = false;
    for (index += 1; index < lines.length; index += 1) {
      const line = bare(lines[index]);
      if (line === MARK.base && part === 'ours') { part = 'base'; continue; }
      if (line === MARK.split && part === 'base') { part = 'theirs'; continue; }
      if (line === MARK.theirs && part === 'theirs') { closed = true; break; }
      parts[part].push(lines[index]);
    }
    if (!closed) return { reason: 'a conflict hunk could not be read' };
    const { ours, base, theirs } = parts;
    if (!ours.length || ours.length !== base.length || ours.length !== theirs.length) return { reason: 'a conflict hunk holds more than Toolkit marker lines' };
    for (let line = 0; line < ours.length; line += 1) {
      const sides = [ours[line], base[line], theirs[line]].map(text => parseBeginLine(bare(text)));
      if (sides.some(side => !side || side.format !== 2 || !side.version || !side.digest)) return { reason: 'a conflict hunk holds more than Toolkit marker lines' };
      if (sides.some(side => side.source !== sides[0].source || side.name !== sides[0].name)) return { reason: 'a conflict hunk pairs different Toolkit blocks' };
      if (!blocks.includes(sides[0].name)) return { reason: `the conflicting block ${sides[0].name} is not one its generator rewrites` };
    }
    out.push(...ours);
  }
  return { text: out.join('\n') };
}

function parseJson(text, side) {
  try {
    const value = JSON.parse(String(text).replace(/^﻿/, ''));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* named below */ }
  throw new Error(`the ${side} side is not a JSON object`);
}

// Each playbook's hashes: a list of distinct 16-hex strings, or an error.
function hashList(value, where) {
  if (!Array.isArray(value) || !value.every(hash => typeof hash === 'string' && HASH.test(hash)) || new Set(value).size !== value.length) {
    throw new Error(`${where} is not a list of distinct playbook hashes`);
  }
  return value;
}

// The union kind's three-way merge of playbook-history.json: { text } or { reason }.
function historyUnion(baseText, oursText, theirsText) {
  try {
    const base = parseJson(baseText, 'base');
    const ours = parseJson(oursText, 'train');
    const theirs = parseJson(theirsText, 'member');
    const keys = side => Object.keys(side).filter(key => key !== 'playbooks').sort();
    if (JSON.stringify(keys(ours)) !== JSON.stringify(keys(theirs)) || keys(ours).some(key => JSON.stringify(ours[key]) !== JSON.stringify(theirs[key]))) {
      return { reason: 'the two sides differ outside the playbook lists' };
    }
    const lists = side => {
      const value = side.playbooks;
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('"playbooks" is not an object');
      return value;
    };
    const [was, train, member] = [lists(base), lists(ours), lists(theirs)];
    const odd = [was, train, member].flatMap(Object.keys).find(name => !PLAYBOOK_NAME.test(name));
    if (odd !== undefined) return { reason: `${JSON.stringify(odd)} is not a playbook file name` };
    const playbooks = Object.create(null);
    const names = [...Object.keys(train), ...Object.keys(member).filter(name => !Object.prototype.hasOwnProperty.call(train, name))];
    for (const name of Object.keys(was)) {
      if (!Object.prototype.hasOwnProperty.call(train, name) || !Object.prototype.hasOwnProperty.call(member, name)) return { reason: `a side removed the ${name} list` };
    }
    const has = (side, name) => Object.prototype.hasOwnProperty.call(side, name);
    for (const name of names) {
      const before = has(was, name) ? hashList(was[name], `base ${name}`) : [];
      const left = has(train, name) ? hashList(train[name], `train ${name}`) : [];
      const right = has(member, name) ? hashList(member[name], `member ${name}`) : [];
      const prefix = list => before.every((hash, index) => list[index] === hash);
      if ((has(train, name) && !prefix(left)) || (has(member, name) && !prefix(right))) return { reason: `a side removed or reordered a hash in the ${name} list` };
      playbooks[name] = [...left, ...right.slice(before.length).filter(hash => !left.includes(hash))];
    }
    return { text: `${JSON.stringify({ ...ours, playbooks }, null, 2)}\n` };
  } catch (error) {
    return { reason: error.message };
  }
}

// A file's text with each Toolkit block's lines (markers and body) replaced by its name: two texts that
// differ only inside blocks give the same result.
function outsideBlocks(text) {
  const { blocks, errors } = findBlocks(text);
  if (errors.length) return null;
  let result = text;
  for (const block of [...blocks].reverse()) result = `${result.slice(0, block.start)}[Toolkit block ${block.name}]${result.slice(block.end)}`;
  return result;
}

// What a failed generator said, in one line, without the path of the scratch `tree` it ran in. Node.js prints
// an uncaught error as the script's path, the source line and then `<name>Error: <message>`, which is the line
// taken; a generator that reports its own failure says it in its first line.
function failureLine(output, tree) {
  const lines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const line = lines.find(text => /^(?:Uncaught )?[A-Za-z]*(?:Error|Exception)\b.*?: ./.test(text)) || lines[0] || '';
  return [tree, tree.replace(/\\/g, '/')].reduce((text, root) => text.replaceAll(`${root}\\`, '').replaceAll(`${root}/`, ''), line);
}

// Rebuilds the generated files of a merge stopped on conflicts. `spawn` runs git and the generators;
// `node` is the Node.js the generators run under. Both stay injectable for the tests.
class GeneratedFileRebuild {
  #spawn;
  #node;

  constructor({ spawn = spawnSync, node = process.execPath } = {}) {
    this.#spawn = spawn;
    this.#node = node;
  }

  #git(tree, args) {
    const result = this.#spawn('git', args, { cwd: tree, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    if (result.error) throw new Error(`git could not run: ${result.error.message}`);
    return { status: result.status, stdout: result.stdout || '', stderr: (result.stderr || '').trim() };
  }

  #blob(tree, sha) {
    const out = this.#git(tree, ['cat-file', 'blob', sha]);
    if (out.status !== 0) throw new Error(`blob ${sha.slice(0, 12)} is not readable`);
    return out.stdout;
  }

  // Every conflicted path with its index stages: Map(path -> { 1, 2, 3 } of { mode, sha }).
  #conflicts(tree) {
    const out = this.#git(tree, ['ls-files', '--unmerged', '-z']);
    if (out.status !== 0) throw new Error('the conflicted files could not be listed');
    const found = new Map();
    for (const entry of out.stdout.split('\0').filter(Boolean)) {
      const match = /^(\d{6}) ([0-9a-f]{40}) ([123])\t(.+)$/s.exec(entry);
      if (!match) throw new Error('a conflicted file could not be read');
      found.set(match[4], { ...(found.get(match[4]) || {}), [match[3]]: { mode: match[1], sha: match[2] } });
    }
    return found;
  }

  #resolved(tree, file, rule, stages) {
    if (rule.kind === 'whole') return { text: this.#blob(tree, stages[2].sha) };
    if (rule.kind === 'union') return historyUnion(this.#blob(tree, stages[1].sha), this.#blob(tree, stages[2].sha), this.#blob(tree, stages[3].sha));
    const merged = this.#git(tree, ['merge-file', '--stdout', '--object-id', '--diff3', `--marker-size=${MARKER_SIZE}`, '--diff-algorithm=histogram',
      '-L', 'train', '-L', 'base', '-L', 'member', stages[2].sha, stages[1].sha, stages[3].sha]);
    if (merged.status < 0 || merged.status > 127) return { reason: `git merge-file failed on ${file}` };
    return markerResolution(merged.stdout, rule.blocks);
  }

  // After a merge stopped on conflicts in `tree` (a scratch worktree the train owns), rebuilds every
  // conflicted file and stages it: { paths } (sorted), or { reason } when any conflict is not one the
  // train may rebuild. The reason carries `listed: true` when every conflict was on the list but the
  // rebuild still failed (its rule, a generator or the check after it), so the eject can say why.
  // The caller commits the merge, or aborts it and cleans the tree on a reason.
  resolve(tree) {
    const state = { listed: false };
    const result = this.#attempt(tree, state);
    return result.reason && state.listed ? { ...result, listed: true } : result;
  }

  #attempt(tree, state) {
    try {
      const conflicts = this.#conflicts(tree);
      if (!conflicts.size) return { reason: 'the merge stopped without a file conflict' };
      const outside = [...conflicts.keys()].filter(file => !rebuildable(file)).sort();
      if (outside.length) return { reason: `${outside.join(', ')} ${outside.length > 1 ? 'are' : 'is'} not rebuildable` };
      state.listed = true;
      const paths = [...conflicts.keys()].sort();
      const texts = new Map();
      for (const file of paths) {
        const stages = conflicts.get(file);
        if (![1, 2, 3].every(stage => stages[stage] && stages[stage].mode === '100644')) return { reason: `${file} was not changed as a plain file on both sides` };
        const rule = REBUILDABLE[file];
        const resolved = this.#resolved(tree, file, rule, stages);
        if (resolved.reason) return { reason: `${file}: ${resolved.reason}` };
        texts.set(file, resolved.text);
      }
      for (const [file, text] of texts) fs.writeFileSync(path.join(tree, ...file.split('/')), text);
      const commands = [...new Set(paths.map(file => REBUILDABLE[file].command).filter(Boolean))];
      for (const [script, ...args] of commands) {
        if (!fs.existsSync(path.join(tree, ...script.split('/')))) return { reason: `${script} is not in the combined tree` };
        // --workspace pins the tree: the generators otherwise follow TOOLKIT_WORKSPACE_ROOT, which could name another checkout.
        const env = { ...process.env };
        delete env.TOOLKIT_WORKSPACE_ROOT;
        const ran = this.#spawn(this.#node, [path.join(tree, ...script.split('/')), ...args, '--workspace', tree], { cwd: tree, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
        if (ran.error || ran.status !== 0) return { reason: `${script} ${args.join(' ')} failed: ${ran.error ? ran.error.message : failureLine(`${ran.stderr || ''}${ran.stdout || ''}`, tree) || `exit ${ran.status}`}` };
      }
      if (this.#git(tree, ['add', '--', ...paths]).status !== 0) return { reason: 'the rebuilt files could not be staged' };
      if (this.#conflicts(tree).size) return { reason: 'a conflict is left after the rebuild' };
      const stray = [
        ...this.#git(tree, ['diff', '--name-only', '-z']).stdout.split('\0'),
        ...this.#git(tree, ['ls-files', '--others', '--exclude-standard', '-z']).stdout.split('\0'),
      ].filter(Boolean);
      if (stray.length) return { reason: `the rebuild changed ${[...new Set(stray)].sort().join(', ')}, which the train may not touch` };
      return { paths };
    } catch (error) {
      return { reason: error.message };
    }
  }

  // Whether `file`'s change from `base` to `head` counts as hand-written for the train's overlap list:
  // a rebuilt file's change does not, except a marker file's lines outside its Toolkit blocks.
  changesHandWritten(cwd, file, base, head) {
    if (!rebuildable(file)) return true;
    if (REBUILDABLE[file].kind !== 'marker') return false;
    const read = commit => {
      const out = this.#git(cwd, ['cat-file', 'blob', `${commit}:${file}`]);
      return out.status === 0 ? out.stdout : null;
    };
    const [before, after] = [read(base), read(head)];
    if (before === null || after === null) return true;
    const [left, right] = [outsideBlocks(before), outsideBlocks(after)];
    return left === null || right === null || left !== right;
  }
}

module.exports = Object.freeze({ REBUILDABLE, TRAILER, GeneratedFileRebuild, historyUnion, markerResolution, rebuildable });
