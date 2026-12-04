'use strict';

// Readers before writers, per release (owner, 4 December 2026). A change that adds something older
// Toolkit copies cannot read (a finding code, a record field, a programme schema property or value, a
// stored value, a format or governance rule they would refuse or get wrong) says so in an
// "### Older copies must update" section of its changelog fragment, naming what it adds. The bump
// folds the section under the new release, so every installed copy's CHANGELOG names the releases
// older copies must update to. Two readers here:
//
// - neededRelease: the newest such release at or below the running one, the release a governed
//   repository's min_toolkit is raised to. While no release carries the section, or the CHANGELOG
//   cannot be read, it is the running release, as before the section existed.
// - readersFirstProblems: the CI check (validate-toolkit.cjs, against the pull request base). A branch
//   that adds a finding code, record field, programme schema property or value, or stored value
//   without the section naming it fails, and so does a readers gate (a `<NAME>_READERS_SINCE`
//   release) above the newest such release, which governed repositories would never reach.
//
// The failure this prevents: every release, patches included, opened a programme file pull request in
// every governed repository, though min_toolkit only has to move for readers before writers; and once
// raises stop at flagged releases, a change older copies cannot read must never ship unflagged.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  CHANGELOG_REL_PATH, LEVELS, OLDER_COPIES_HEADING, fragmentFiles, git, headingOf, nextVersion, parseFragment, takeUnreleased,
} = require('./toolkit-version-at-merge.cjs');
const { SEMVER, VERSION_REL_PATH, compareVersions, readToolkitVersion } = require('./toolkit-version.cjs');

const CHANGELOG_FILE = path.join(__dirname, '..', 'docs', 'CHANGELOG.md');
const RELEASE = /^## (\d+\.\d+\.\d+)(?:\s.*)?$/;

// What older copies read, checked here from text so a base commit is judged without running it.
const STATE_REL_PATH = 'skills/github-program-reconciler/scripts/programme-state.cjs';
const SCHEMA_DIR_REL_PATH = 'repo/contracts/programme-state';
const SCHEMA_SUFFIX = '.schema.json';
// The stored value lists in programme-state.cjs: each is every value a stored field may hold, so an
// older copy refuses a document holding a value it lacks. Each stays one line (the check says so).
const STORED_VALUE_LISTS = Object.freeze([
  'CLASSES', 'QUEUE_PRIORITIES', 'QUEUE_SIZES', 'LIFECYCLES', 'GATE_ROLES', 'GATE_STATES', 'VERDICTS', 'RETURN_MODES',
  'REQUESTED_VERDICTS', 'PR_STATES', 'CHECK_STATES', 'UAT_STATES', 'REVIEW_STATES', 'REVIEW_VERDICTS', 'EFFECT_KINDS',
  'EFFECT_STATES', 'FINDING_STATES', 'AGENT_UAT_STATES', 'GATE_SESSION_HOSTS',
]);
// Readers gates: a writer that waits until min_toolkit reaches a release holds it in a
// `const <NAME>_READERS_SINCE = '<x.y.z>';` line in one of these folders' scripts.
const GATE = /^const ([A-Z][A-Z0-9_]*_READERS_SINCE) = '(\d+\.\d+\.\d+)';\s*(?:\/\/.*)?$/;
const GATE_DECLARED = /^\s*(?:const|let|var)\s+[A-Z][A-Z0-9_]*_READERS_SINCE\b/;
const LISTED = 20;

// Each "## " entry of a CHANGELOG (or the text before the first, release null) with the lines of its
// "### Older copies must update" sections. Lines end at LF or CRLF only; a section heading counts only
// as the exact line, trailing spaces aside, as the fold (mergeSections) reads it.
function* entries(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  let entry = { release: null, flag: [] };
  let inSection = false;
  for (const line of lines) {
    const heading = headingOf(line);
    if (heading) {
      yield entry;
      entry = { release: RELEASE.exec(heading)?.[1] || null, flag: [] };
      inSection = false;
    } else if (line.startsWith('### ')) inSection = line.trimEnd() === OLDER_COPIES_HEADING;
    else if (inSection) entry.flag.push(line);
  }
  yield entry;
}
const flagText = entry => entry.flag.join('\n').trim();

// The newest release (at or below `atOrBelow`, when given) whose entry holds the section with
// something in it, or null. Releases are listed newest first, so reading stops at the first one.
function readersFirstRelease(text, atOrBelow = null) {
  for (const entry of entries(text)) {
    if (entry.release && flagText(entry) && (!atOrBelow || compareVersions(entry.release, atOrBelow) <= 0)) return entry.release;
  }
  return null;
}

// The release a governed repository's min_toolkit is raised to when this copy runs `running`: the
// newest release older copies must update to, never past `running`. No such release, or a CHANGELOG
// that cannot be read, gives `running` (the rule before the section existed): a raise is never
// skipped for want of a read.
function neededRelease(running, { changelogText, changelogFile = CHANGELOG_FILE } = {}) {
  if (!SEMVER.test(String(running ?? ''))) return running;
  let text = changelogText;
  if (text === undefined) {
    try { text = fs.readFileSync(changelogFile, 'utf8'); } catch { text = null; }
  }
  if (typeof text !== 'string') return running;
  return readersFirstRelease(text, running) || running;
}

const firstRelease = text => {
  for (const entry of entries(text)) if (entry.release) return entry;
  return null;
};

// Finding codes, record fields and stored values in programme-state.cjs text, as a map of key to
// { label, name }; `problems` names any block the check cannot read, so nothing is skipped unseen. A
// stored value list the base does not have at all reads as empty there, so a new list can be named.
function stateSurface(text, where, { atBase = false } = {}) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const items = new Map();
  const problems = [];
  // A block of one-line entries; `read` turns a line into [key, label, name] items, or null.
  const block = (name, start, end, read) => {
    const from = lines.indexOf(start);
    const to = from === -1 ? -1 : lines.findIndex((line, index) => index > from && line === end);
    if (to === -1) return problems.push(`${where} has no "${start}" ... "${end}" block`);
    for (const [offset, line] of lines.slice(from + 1, to).entries()) {
      if (!line.trim() || /^\s*\/\//.test(line)) continue;
      const found = read(line);
      if (!found) problems.push(`${where} line ${from + offset + 2} in ${name} is not one entry on one line, so the readers-first check cannot read it`);
      else for (const [key, label, itemName] of found) items.set(key, { label, name: itemName });
    }
  };
  block('SHAPES', 'const SHAPES = {', '};', line => {
    const match = /^ {2}(\w+): \{ all: \[([^\]]*)\](?:, optional: \[[^\]]*\])? \},$/.exec(line);
    return match && [...match[2].matchAll(/'([^'\\]+)'/g)].map(([, field]) => [`field:${match[1]}.${field}`, `the programme record field ${match[1]}.${field}`, field]);
  });
  block('FINDING_CODES', 'const FINDING_CODES = Object.freeze({', '});', line => {
    const match = /^ {2}([A-Z][A-Z0-9_]*): \{.*\},$/.exec(line);
    return match && [[`code:${match[1]}`, `the finding code ${match[1]}`, match[1]]];
  });
  for (const name of STORED_VALUE_LISTS) {
    const line = lines.find(candidate => candidate.startsWith(`const ${name} = `));
    if (!line && atBase) continue;
    const match = line && new RegExp(`^const ${name} = (?:Object\\.freeze\\(\\[(.*)\\]\\)|\\[(.*)\\]);$`).exec(line);
    const inner = match ? (match[1] ?? match[2]) : null;
    if (inner === null || inner.replace(/'[^'\\]*'/g, '').replace(/[\s,]/g, '')) {
      problems.push(`${where} has no one-line "const ${name} = [...]" list of quoted values`);
      continue;
    }
    for (const [, value] of inner.matchAll(/'([^'\\]*)'/g)) items.set(`value:${name}:${value}`, { label: `the stored value ${value} (${name} in programme-state.cjs)`, name: value });
  }
  return { items, problems };
}

// Schema keywords whose contents are no accepted field or value: conditions (`if`, `not`) only test a
// document, and the rest are notes.
const NOT_SHAPES = Object.freeze(['if', 'not', 'required', 'default', 'examples', 'description', 'title', '$comment']);

// Property names and enum or const values in one programme schema, by JSON pointer.
function schemaSurface(file, schema, items) {
  const stem = file.slice(0, -SCHEMA_SUFFIX.length);
  const pointer = parts => `/${parts.map(part => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`;
  const walk = (node, parts) => {
    if (Array.isArray(node)) return node.forEach((item, index) => walk(item, [...parts, index]));
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [name, child] of Object.entries(value)) {
          const at = pointer([...parts, key, name]);
          items.set(`schema:${stem}:property:${at}`, { label: `the ${file} property ${name} (at ${at})`, name });
          walk(child, [...parts, key, name]);
        }
      } else if (key === 'enum' && Array.isArray(value)) {
        for (const item of value) {
          const shown = typeof item === 'string' ? item : JSON.stringify(item);
          items.set(`schema:${stem}:value:${pointer(parts)}:${JSON.stringify(item)}`, { label: `the ${file} value ${shown} (at ${pointer(parts)})`, name: shown });
        }
      } else if (key === 'const') {
        const shown = typeof value === 'string' ? value : JSON.stringify(value);
        items.set(`schema:${stem}:value:${pointer(parts)}:${JSON.stringify(value)}`, { label: `the ${file} value ${shown} (at ${pointer(parts)})`, name: shown });
      } else if (!NOT_SHAPES.includes(key)) walk(value, [...parts, key]);
    }
  };
  walk(schema, []);
  return stem;
}

// The files the check reads, from the work tree or from the base. The base's files come in one
// `git cat-file --batch` read after one `git ls-tree`, so a check costs two git runs, not one per file.
// Null when the base cannot be read.
function filesAt(workspace, base) {
  const fromTree = rel => { try { return fs.readFileSync(path.join(workspace, ...rel.split('/')), 'utf8'); } catch { return null; } };
  if (!base) {
    let schemas = [];
    try { schemas = fs.readdirSync(path.join(workspace, ...SCHEMA_DIR_REL_PATH.split('/'))); } catch { schemas = []; }
    return { read: fromTree, schemas: schemas.filter(name => name.endsWith(SCHEMA_SUFFIX)).sort() };
  }
  const listed = git(workspace, ['ls-tree', '--name-only', `${base}^{commit}`, '--', `${SCHEMA_DIR_REL_PATH}/`]);
  if (listed.status !== 0) return null;
  const schemas = listed.stdout.split('\n').map(line => line.trim().split('/').pop()).filter(name => name.endsWith(SCHEMA_SUFFIX)).sort();
  const rels = [VERSION_REL_PATH, STATE_REL_PATH, ...schemas.map(name => `${SCHEMA_DIR_REL_PATH}/${name}`)];
  const batch = spawnSync('git', ['cat-file', '--batch'], { cwd: workspace, input: rels.map(rel => `${base}:${rel}\n`).join(''), maxBuffer: 1 << 28, windowsHide: true });
  if (batch.status !== 0) return null;
  const texts = new Map();
  const out = batch.stdout;
  let at = 0;
  for (const rel of rels) {
    const newline = out.indexOf(10, at);
    if (newline === -1) return null;
    const header = out.subarray(at, newline).toString('utf8');
    const blob = /^[0-9a-f]+ blob ([0-9]+)$/.exec(header);
    if (!blob) {
      if (!/ missing$/.test(header)) return null;
      texts.set(rel, null);
      at = newline + 1;
      continue;
    }
    const size = Number(blob[1]);
    texts.set(rel, out.subarray(newline + 1, newline + 1 + size).toString('utf8'));
    at = newline + 1 + size + 1;
  }
  return { read: rel => (texts.has(rel) ? texts.get(rel) : null), schemas };
}

// Everything older copies read in `files` (from filesAt): { items, problems }. A state module missing
// at the base reads as empty; missing from the work tree, the check cannot run.
function surface(files, base = '') {
  const where = base ? ` at the base ${base}` : '';
  const items = new Map();
  const problems = [];
  const state = files.read(STATE_REL_PATH);
  if (state === null && !base) problems.push(`${STATE_REL_PATH} cannot be read, so the readers-first check cannot run; if it moved, update toolkit-readers-first.cjs`);
  if (state !== null) {
    const parsed = stateSurface(state, `${STATE_REL_PATH}${where}`, { atBase: Boolean(base) });
    for (const [key, item] of parsed.items) items.set(key, item);
    problems.push(...parsed.problems);
  }
  for (const file of files.schemas) {
    const rel = `${SCHEMA_DIR_REL_PATH}/${file}`;
    let schema;
    try { schema = JSON.parse(files.read(rel)); } catch {
      problems.push(`${rel}${where} is not readable JSON, so the readers-first check cannot run`);
      continue;
    }
    const stem = schemaSurface(file, schema, items);
    items.set(`schema-file:${stem}`, { label: `the new programme schema ${stem}`, name: stem });
  }
  return { items, problems };
}

// Every readers gate in the work tree: [{ rel, name, version }]; `problems` names one it cannot read.
function readersGates(workspace) {
  const gates = [];
  const problems = [];
  const dirs = ['repo/scripts'];
  try {
    for (const skill of fs.readdirSync(path.join(workspace, 'skills')).sort()) dirs.push(`skills/${skill}/scripts`);
  } catch { /* no skills folder */ }
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(path.join(workspace, ...dir.split('/'))).filter(name => name.endsWith('.cjs')).sort(); } catch { continue; }
    for (const name of names) {
      const rel = `${dir}/${name}`;
      const lines = fs.readFileSync(path.join(workspace, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n').split('\n');
      for (const [index, line] of lines.entries()) {
        if (!GATE_DECLARED.test(line)) continue;
        const match = GATE.exec(line);
        if (match) gates.push({ rel, name: match[1], version: match[2] });
        else problems.push(`${rel} line ${index + 1} declares a readers gate the readers-first check cannot read; write it as "const <NAME>_READERS_SINCE = '<x.y.z>';"`);
      }
    }
  }
  return { gates, problems };
}

const listed = labels => (labels.length > LISTED ? `${labels.slice(0, LISTED).join(', ')} and ${labels.length - LISTED} more` : labels.join(', '));
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = (text, name) => new RegExp(`(?<![A-Za-z0-9_-])${escaped(name)}(?![A-Za-z0-9_-])`).test(text);

// The CI check against the pull request base. Without a base (a local run) nothing is checked here;
// CI always passes one, and a base this checkout does not hold is a problem, never a skip.
function readersFirstProblems({ workspace, base }) {
  if (!base) return [];
  const atBase = filesAt(workspace, base);
  if (!atBase) return [`the readers-first check cannot read the base ${base}, as this checkout does not hold it; fetch full history`];
  let baseVersion = '';
  try { baseVersion = JSON.parse(atBase.read(VERSION_REL_PATH)).version; } catch { baseVersion = ''; }
  if (!SEMVER.test(String(baseVersion || ''))) baseVersion = '';
  let headVersion = '';
  let headChangelog = null;
  try { headVersion = readToolkitVersion(path.join(workspace, ...VERSION_REL_PATH.split('/'))); } catch { headVersion = ''; }
  try { headChangelog = fs.readFileSync(path.join(workspace, ...CHANGELOG_REL_PATH.split('/')), 'utf8'); } catch { headChangelog = null; }
  if (!baseVersion || !headVersion || headChangelog === null) {
    return [`the readers-first check cannot read ${VERSION_REL_PATH} or ${CHANGELOG_REL_PATH} at the base ${base} and on this branch; fetch full history`];
  }
  const bumped = headVersion !== baseVersion;

  // This branch's own notes: its fragments, any "## Unreleased" notes and, once bumped, its release entry.
  const notes = fragmentFiles(workspace).map(rel => parseFragment(fs.readFileSync(path.join(workspace, ...rel.split('/')), 'utf8')).body);
  const unreleased = takeUnreleased(headChangelog).notes;
  if (unreleased) notes.push(unreleased);
  if (bumped) {
    const top = firstRelease(headChangelog);
    if (top && top.release === headVersion) notes.push(`${OLDER_COPIES_HEADING}\n${flagText(top)}`);
  }
  const section = notes.map(text => [...entries(text)].map(flagText).filter(Boolean).join('\n')).filter(Boolean).join('\n');

  const was = surface(atBase, base);
  const now = surface(filesAt(workspace, null));
  const problems = [...was.problems, ...now.problems];
  const added = [...now.items].filter(([key]) => !was.items.has(key) && !(key.startsWith('schema:') && !was.items.has(`schema-file:${key.split(':')[1]}`)));
  const labels = added.map(([, item]) => item.label);
  if (added.length && !section) {
    problems.push(`this branch adds ${listed(labels)}, which older Toolkit copies cannot read; add a "${OLDER_COPIES_HEADING}" section to its changelog fragment naming ${added.length === 1 ? 'it' : 'each'}, so governed repositories raise min_toolkit to its release before anything writes ${added.length === 1 ? 'it' : 'them'}`);
  } else if (added.length) {
    const unnamed = added.filter(([, item]) => !names(section, item.name)).map(([, item]) => item.label);
    if (unnamed.length) problems.push(`the "${OLDER_COPIES_HEADING}" section does not name ${listed(unnamed)}, which this branch adds; name ${unnamed.length === 1 ? 'it' : 'each'} by its exact name`);
  }

  // Readers gates: governed repositories reach only releases older copies must update to (while none
  // is flagged, every release), so a gate above the newest one never switches on. Before the bump, a
  // gate at the base's next version passes when this branch carries the section; the bumped head's
  // run then checks it exactly.
  const newest = readersFirstRelease(headChangelog) || firstRelease(headChangelog)?.release || headVersion;
  const nextVersions = LEVELS.map(level => nextVersion(baseVersion, level));
  const gates = readersGates(workspace);
  problems.push(...gates.problems);
  for (const gate of gates.gates) {
    if (compareVersions(gate.version, newest) <= 0) continue;
    const reachable = !bumped && nextVersions.includes(gate.version);
    if (reachable && section) continue;
    problems.push(`${gate.rel} sets ${gate.name} to ${gate.version}, above ${newest}, the newest release older copies must update to, so governed repositories never raise min_toolkit to it and what waits on it never switches on; ${reachable
      ? `add a "${OLDER_COPIES_HEADING}" section to this branch's changelog fragment naming what waits on it`
      : `set it to a release that carries a "${OLDER_COPIES_HEADING}" section, or to the release this branch becomes with that section`}`);
  }
  return problems;
}

module.exports = Object.freeze({
  STORED_VALUE_LISTS, neededRelease, readersFirstProblems, readersFirstRelease,
});
