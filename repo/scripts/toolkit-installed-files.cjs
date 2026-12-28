#!/usr/bin/env node
'use strict';

// Whether an installed copy of Toolkit holds the same files as its source: one comparison for the setup of every app.
// The files are the ones in LIST_REL_PATH, which bump-version.cjs has this script write from the code itself
// (packageFiles, with the reader the merge scope check has), so nobody keeps a list by hand. WHOLE_FOLDERS and the
// folder of each app's hooks file hold files that are read under names built while running, which no reader can follow:
// they are compared whole, file by file in both copies.
//
// Between two version bumps the source can be ahead of its list: a file it dropped on purpose is no difference, and Git
// tells that from a file the source lost. Whatever cannot be read or told is a difference, never a match.
//
// Usage: node repo/scripts/toolkit-installed-files.cjs --write|--check [--workspace <repo root>]
// Exit 0 done or up to date, 1 a file that cannot be followed or a list that is behind, 2 usage.

const fs = require('node:fs');
const path = require('node:path');
const { plainGit } = require('./toolkit-git-words.cjs');
const { runToEnd } = require('./toolkit-run-to-end.cjs');

const LIST_REL_PATH = 'repo/contracts/toolkit-local-bridge/installed-files.json';
const NOTE = 'Written by repo/scripts/bump-version.cjs at each version bump. Nobody edits this file.';
const WHOLE_FOLDERS = Object.freeze(['repo/contracts', 'repo/controller', 'skills']);
// Read by this repository's own CI only, and changed without a version bump.
const NOT_INSTALLED_FOR_USE = Object.freeze(['repo/contracts/ci']);
const CONTROLLER_REL_PATH = 'repo/CONTROLLER.md';
// The hook starters an app runs by itself, which no script loads.
const STARTER = /^[^/]+\.(?:ps1|sh)$/;
const GIT_LIMIT_MS = 30000;

const at = (root, rel) => path.join(root, ...rel.split('/'));
const gone = error => ['ENOENT', 'ENOTDIR'].includes(error.code);
const isPath = rel => typeof rel === 'string' && rel !== '' && !rel.includes('\\') && !path.posix.isAbsolute(rel) && path.posix.normalize(rel) === rel && !rel.startsWith('../') && !rel.endsWith('/');

// Every entry under a folder that is not a folder itself, links too; none when the folder is not there.
function filesUnder(root, folder, except = []) {
  let entries;
  try { entries = fs.readdirSync(at(root, folder), { withFileTypes: true }); } catch (error) { if (gone(error)) return []; throw error; }
  return entries.flatMap(entry => {
    const rel = `${folder}/${entry.name}`;
    if (!entry.isDirectory()) return [rel];
    return except.includes(rel) ? [] : filesUnder(root, rel, except);
  });
}

// Every file an installed copy loads, starts or reads by a fixed path, from the hooks and the scope file's
// `package_entries`, and the hooks files themselves. A file that cannot be followed throws with its name, never is left out.
function packageFiles(root) {
  const { SCOPE, SCRIPT_EXTENSIONS, GraphError, TreeReader, dataPathsOf, declaredReach } = require('./toolkit-hook-graph.cjs');
  const reader = new TreeReader(root);
  const reach = declaredReach(reader, scope => {
    const listed = scope.package_entries;
    if (!Array.isArray(listed) || !listed.length || !listed.every(item => isPath(item?.file))) throw new GraphError(`${SCOPE} has no readable package_entries`, SCOPE);
    return listed.map(item => item.file);
  });
  if (!reach) throw new GraphError(`${SCOPE} is missing`, SCOPE);
  const files = new Set([SCOPE, ...reach.hookFiles, ...reach.reached.keys(), ...reach.reads.keys()]);
  const scripts = [...reach.nodes.keys()].filter(rel => SCRIPT_EXTENSIONS.includes(path.extname(rel)));
  const texts = reader.readMany(scripts);
  for (const rel of scripts) {
    const unlisted = reach.nodes.get(rel).specScripts.find(script => !reach.nodes.has(script));
    if (unlisted) throw new GraphError(`${rel}: starts ${unlisted}, which dynamic_spawns does not list`, rel);
    for (const data of dataPathsOf(reader, rel, texts.get(rel))) files.add(data);
  }
  return { files, hookFiles: reach.hookFiles };
}

// The list as the code of `root` asks for it.
function listFor(root) {
  if (!fs.existsSync(at(root, 'repo/scripts'))) throw new Error('repo/scripts is missing, so this folder is no whole Toolkit checkout');
  const starters = fs.readdirSync(at(root, 'repo/scripts')).filter(name => STARTER.test(name)).map(name => `repo/scripts/${name}`);
  const { files: followed, hookFiles } = packageFiles(root);
  const appFolders = hookFiles.filter(rel => !rel.startsWith('repo/')).map(rel => rel.split('/')[0]);
  const folders = [...new Set([...appFolders, ...WHOLE_FOLDERS])].sort();
  const files = new Set([LIST_REL_PATH, CONTROLLER_REL_PATH, ...starters, ...followed, ...folders.flatMap(folder => filesUnder(root, folder, NOT_INSTALLED_FOR_USE))]);
  const absent = [...files].find(rel => rel !== LIST_REL_PATH && !fs.existsSync(at(root, rel)));
  if (absent) throw new Error(`${absent} is read by Toolkit and is missing`);
  return { note: NOTE, folders, except: NOT_INSTALLED_FOR_USE, files: [...files].sort() };
}

function readList(root) {
  if (!fs.existsSync(at(root, LIST_REL_PATH))) throw new Error('it is missing');
  const list = JSON.parse(fs.readFileSync(at(root, LIST_REL_PATH), 'utf8'));
  for (const key of ['folders', 'except', 'files']) if (!Array.isArray(list?.[key]) || !list[key].every(isPath)) throw new Error(`its "${key}" is no list of paths`);
  if (!list.folders.length || !list.files.includes(LIST_REL_PATH)) throw new Error('it does not name its files');
  return list;
}

// Why the committed list is not the one the code asks for, or ''.
function listProblem(root) {
  let wanted;
  try { wanted = listFor(root); } catch (error) { return `${LIST_REL_PATH} cannot be written: ${error.message}`; }
  let listed;
  try { listed = readList(root); } catch (error) { return `${LIST_REL_PATH} cannot be read: ${error.message}; run node repo/scripts/toolkit-installed-files.cjs --write`; }
  if (JSON.stringify(listed) === JSON.stringify(wanted)) return '';
  const changes = [...wanted.files.filter(rel => !listed.files.includes(rel)).map(rel => `it lacks ${rel}`), ...listed.files.filter(rel => !wanted.files.includes(rel)).map(rel => `it still names ${rel}`)];
  return `${LIST_REL_PATH} is not the one this version needs (${changes.slice(0, 5).join('; ') || 'its other lines differ'}); run node repo/scripts/toolkit-installed-files.cjs --write`;
}

// Of `missing`, listed files the source does not have, the ones its Git still tracks: lost, not dropped. All of them
// when Git does not answer, or answers for another repository than the one that tracks this source's list.
function lostFiles(root, missing) {
  const env = Object.fromEntries(Object.entries(plainGit()).filter(([name]) => !/^GIT_/i.test(name)));
  const asked = runToEnd('git', ['ls-files', '-z', '--', LIST_REL_PATH, ...missing], { cwd: root, env, timeout: GIT_LIMIT_MS, readOnly: true });
  const tracked = asked.status === 0 ? asked.stdout.split('\0') : [];
  return tracked.includes(LIST_REL_PATH) ? missing.filter(rel => tracked.includes(rel)) : missing;
}

// A file's bytes, or why there are none: 'missing', 'other' (a link or a folder) or 'unreadable'.
function look(root, rel) {
  try {
    const file = at(root, rel);
    return fs.lstatSync(file).isFile() ? { bytes: fs.readFileSync(file) } : { state: 'other' };
  } catch (error) { return { state: gone(error) ? 'missing' : 'unreadable', code: error.code }; }
}

// What differs in the installed copy, one plain line per file; none when it is current. `apart` names files the caller
// checks itself, because setup writes them into the installed copy.
function installedProblems(sourceRoot, installedRoot, { apart = [] } = {}) {
  let list;
  try { list = readList(sourceRoot); } catch (error) { return [`the source's list of its files cannot be read, so the installed plugin cache cannot be compared: ${LIST_REL_PATH} (${error.message})`]; }
  const problems = [];
  const names = new Set(list.files);
  for (const [root, whose] of [[sourceRoot, 'repo'], [installedRoot, 'installed plugin cache']]) {
    for (const folder of list.folders) {
      try { for (const rel of filesUnder(root, folder, list.except)) names.add(rel); } catch (error) { problems.push(`${whose} folder cannot be read: ${folder} (${error.code})`); }
    }
  }
  const absent = [];
  for (const rel of [...names].filter(name => !apart.includes(name)).sort()) {
    const [source, installed] = [look(sourceRoot, rel), look(installedRoot, rel)];
    if (source.state === 'missing' && installed.state === 'missing') absent.push(rel);
    else if (source.state === 'missing') problems.push(`installed plugin cache contains stale file absent from repo: ${rel}`);
    else if (source.state) problems.push(`repo entry is not a regular file that can be read: ${rel}`);
    else if (installed.state === 'missing') problems.push(`installed plugin cache is missing repo file: ${rel}`);
    else if (installed.state) problems.push(`installed plugin cache entry is not a regular file that can be read: ${rel}`);
    else if (!source.bytes.equals(installed.bytes)) problems.push(`installed plugin cache is stale for repo file: ${rel}`);
  }
  if (absent.length) problems.push(...lostFiles(sourceRoot, absent).map(rel => `repo and installed plugin cache are both missing file: ${rel}`));
  return problems;
}

function main(argv = process.argv.slice(2)) {
  const [mode, flag, folder] = argv;
  if (!['--write', '--check'].includes(mode) || (flag !== undefined && (flag !== '--workspace' || !folder)) || argv.length > 3) {
    console.error('usage: node repo/scripts/toolkit-installed-files.cjs --write|--check [--workspace <repo root>]');
    return 2;
  }
  const root = path.resolve(folder || path.join(__dirname, '..', '..'));
  try {
    if (mode === '--write') fs.writeFileSync(at(root, LIST_REL_PATH), `${JSON.stringify(listFor(root), null, 2)}\n`);
    const problem = mode === '--check' ? listProblem(root) : '';
    if (problem) throw new Error(problem);
    console.log(`${LIST_REL_PATH} ${mode === '--write' ? 'written' : 'is up to date'}.`);
    return 0;
  } catch (error) {
    console.error(`toolkit-installed-files: ${error.message}`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ LIST_REL_PATH, installedProblems, listFor, listProblem, packageFiles });
