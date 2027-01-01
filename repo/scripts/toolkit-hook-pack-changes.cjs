'use strict';

// What a pull request owes the hook test pack (repo/scripts/toolkit-hook-pack.cjs), compared with its base:
//   - check (`check-expectations`): a reason for each row it removes, lowers or changes, in its body or in a list that an owner
//     decision adds (decidedRows), and a proof for each fix.
//     When its changelog notes hold "### Fixed", each file it changes that a hook loads, starts or reads stands
//     under the body's "Pack changes" heading, on one of two lines that may each name several files:
//         <new row id>: <the files it proves>
//         none <files>: <one of the reasons the pack's README lists>
//   - prove (`check-new-rows`): each new row fails on the base's plugin, unless a line says `guard: <what it guards>`.
//     Such a row passes there, so it proves no file, whatever its other lines say.
// The failure this prevents: five of 51 builds that failed review in December 2026 changed what a hook answers with no
// row that fails on the parent, one of them pointing at 52 old rows that pass there too.
// Which files a hook reaches comes from the hook graph at both ends, so a deleted file counts and one the scope file
// leaves out does; the scripts Codex starts on Windows come from setup's own hooks for it. A merge train owes neither: each member was asked in its own pull request, and the
// train names the ones that did not answer there.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { diffBase } = require('./toolkit-diff-base.cjs');
const { removeHeld } = require('./toolkit-held-remove.cjs');
const { addedDecisions, decidedRows, expectationChanges, explainedRows, packLines } = require('./toolkit-hook-pack-expectations.cjs');
const { knownBadHosts } = require('./toolkit-hook-pack-known-bad.cjs');

const FIXED = /^###[ \t]+Fixed\b/im;
const GUARD = /\bguard:/i;
const sectionsOf = text => String(text || '').replace(/\r\n/g, '\n').split(/^(?=## )/m);
const wordsOf = text => text.split(/[\s,;()`]+/).map(word => word.replace(/[.:]$/, '')).filter(Boolean);
// A reason has a word beside the `<blank>` this check prints.
const isReason = text => text.split(/<[^<>]*>/).some(part => /\p{L}/u.test(part));
const baseName = rel => rel.slice(rel.lastIndexOf('/') + 1);

// Why a line does not count, in one place for a file, a guard and a changed row.
const NOT = Object.freeze({
  seen: 'the page does not show it as text: it stands in a comment or a code block, or behind HTML that hides what follows',
  under: 'only lines under the first "## Pack changes" heading count, up to the next heading, and that heading holds no other sign',
  colon: 'it has no colon behind its files or its row',
  reason: 'it gives no reason',
  row: 'no one new row stands before the colon (a row that passes on some host at the base, or on none here, is not new: a fix on one host needs a row for that host alone)',
  guard: 'a guard proves no file',
  guarded: 'another line calls its row a guard, which proves no file',
  none: 'a `none` line is no guard',
  words: 'a guard reads `<row id>: guard: <what it guards>`',
  before: 'a `none` line names its files before its colon',
  name: 'it does not hold the file as a word of its own, by the name or path above',
  alone: 'that row does not stand first and alone before the colon',
});
// The word itself, never a part of a file's name.
const GUARD_WORD = /(?<![\w.-])(?:safe)?guard(?:s|ed|ing)?(?![\w-]|\.\w)/i;
const SIGN = /^[^\p{L}\p{N}`(),;]+/u;
// The words of a text in small letters, whatever signs stand round them, each also without its endings: `a.b.c` is `a.b` and `a` too.
const spelled = text => new Set(text.toLowerCase().split(/[^a-z0-9._-]+/).map(word => word.replace(/^[_-]+|[._-]$/g, ''))
  .flatMap(word => [word, ...word.split('.', 5).map((part, at, parts) => parts.slice(0, at + 1).join('.'))]));

// One line of a body, read once: the `files` it names where they count (its `place`), the words of a `guard`, and why it does
// not count (`fault`). For the messages: `every` word of the line, those `near` where files count (in a line that does not count,
// anywhere) and those `after` its colon. `names` gives each file that owes a line its short name, which stands for it as its path does; `rows`
// are the new ids.
function lineOf({ line, text, seen, under }, names, rows) {
  const colon = text.includes(':');
  const [label] = text.split(':', 1);
  const rest = text.slice(label.length + 1).trim();
  const [id = '', ...more] = wordsOf(label);
  const none = id.toLowerCase() === 'none';
  const ours = colon && (none || rows.has(id));
  const place = none ? label : rest;
  const words = new Set(wordsOf(place));
  const sign = SIGN.exec(text)?.[0].trim();
  const at = none || more.length || !ours ? -1 : rest.search(GUARD);
  const guard = at === -1 ? '' : rest.slice(at + 'guard:'.length).trim();
  const fault = !seen ? NOT.seen : !under ? NOT.under
    : sign ? `it starts with ${JSON.stringify(sign.slice(0, 8))}: before its first word a line may hold only a list sign with a space behind it, bold and code marks`
      : !colon ? NOT.colon : none ? (isReason(rest) ? '' : NOT.reason) : more.length || !ours ? NOT.row : at === -1 ? '' : NOT.guard;
  const every = spelled(text);
  return { line, text, under, id, none, ours, colon, rest, fault, sign, every, near: fault ? every : spelled(place), after: new Set(wordsOf(rest)), alone: !more.length, guard: isReason(guard) && guard,
    files: [...names.keys()].filter(rel => words.has(rel) || words.has(names.get(rel))) };
}

// What a body's "Pack changes" lines answer for: the files `covered` and the `guards` (each row with its words). A row that any
// line calls a guard covers nothing. Then why a line that is there does not count: `why` for the files still owed, and
// `whyNoGuard` and `whyUnexplained` for the row ids they are given.
function answersOf(body, files, rows) {
  const names = new Map(files.map(rel => [rel, shortName(rel, files)]));
  const read = packLines(body).filter(({ text }) => /\p{L}/u.test(text)).map(line => lineOf(line, names, rows));
  const guards = new Map(read.filter(({ under, guard }) => under && guard).map(({ id, guard }) => [id, guard]));
  const lines = read.map(said => (!said.fault && guards.has(said.id) ? { ...said, fault: NOT.guarded } : said));
  const covered = new Set(lines.filter(said => !said.fault).flatMap(said => said.files));
  const owed = files.filter(rel => !covered.has(rel));
  // One message for each reason that `whyOf` gives a line for the names it is asked about; an empty reason says nothing.
  const notCounted = (asked, whyOf) => (asked.length ? lines : []).flatMap(said => {
    const found = new Map();
    for (const name of asked) { const why = whyOf(said, name); if (why) found.set(why, [...(found.get(why) || []), names.get(name) || name]); }
    return [...found].map(([why, list]) => `NOT COUNTED for ${list.join(', ')} ${JSON.stringify(said.line.slice(0, 80))}: ${why}\n`);
  });
  const why = notCounted(owed, (said, rel) => {
    if (!said.under) return said.ours && said.files.includes(rel) && said.fault;
    if (said.files.includes(rel) || said.near.has(baseName(rel).replace(/\.[^.]*$/, '').toLowerCase())) return said.fault || NOT.name;
    return !said.fault && said.none && (said.after.has(rel) || said.after.has(names.get(rel))) && NOT.before;
  });
  const whyNoGuard = ids => notCounted(ids, (said, id) => {
    if (!said.under) return said.guard && said.id === id && said.fault;
    if (said.guard || !GUARD_WORD.test(said.text) || !said.every.has(id.toLowerCase())) return '';
    return ![NOT.guard, NOT.guarded, ''].includes(said.fault) ? said.fault : said.none ? NOT.none : said.id !== id ? NOT.alone : GUARD.test(said.rest) ? NOT.reason : NOT.words;
  });
  const whyUnexplained = ids => notCounted(ids, (said, id) => {
    if (!said.under) return said.id === id && said.alone && isReason(said.rest) && said.fault;
    if (!said.every.has(id.toLowerCase())) return '';
    return said.sign ? said.fault : said.id !== id ? NOT.alone : !said.colon ? NOT.colon : said.alone && !said.rest ? NOT.reason : NOT.alone;
  });
  return { covered, guards, why, whyNoGuard, whyUnexplained };
}
const shortName = (rel, files) => (files.filter(other => baseName(other) === baseName(rel)).length > 1 ? rel : baseName(rel));

// A commit's files as GitHub gives them, { filename, status, patch }, from `git diff-tree -r -p --raw -z`: first each file's
// modes, letter and name as it is (a patch writes an odd name in quotes), then the patches in the same order. A file
// that becomes a link, or the other way round, has two.
function patchFiles(shown) {
  if (!shown) return [];
  const end = shown.indexOf('\0\0');
  const [list, patches] = [shown.slice(0, end).split('\0'), shown.slice(end + 2).split('\ndiff --git ')];
  const files = [];
  for (let index = 0; index < list.length; index += 2) {
    const [was, now, , , letter] = list[index].slice(1).split(' ');
    const status = { A: 'added', D: 'removed', M: was === now && 'modified' }[letter] || 'changed';
    files.push({ filename: list[index + 1], status, patch: patches.splice(0, letter === 'T' ? 2 : 1).join('\n') });
  }
  if (end < 0 || patches.length || files.some(({ patch }) => !patch)) throw new Error('its files and their patches do not match');
  return files;
}

class PackChanges {
  #root; #pack;
  // `pack` gives the runner's own readers: readPull (a description by its number), loadCorpus, corpusAt, registryAt, HOSTS, hostHooks and pluginAt.
  constructor(root, pack) { this.#root = root; this.#pack = pack; }

  #git(...args) {
    const ran = spawnSync('git', ['-C', this.#root, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
    if (ran.status !== 0) throw new Error(`git ${args[0]} failed: ${(ran.stderr || '').trim()}`);
    return ran.stdout;
  }

  // The base commit, or null for a new branch, which has none.
  #base(options) {
    const asked = options.base || process.env.DIFF_BASE || '';
    if (/^0+$/.test(asked)) return null;
    return diffBase({ git: args => spawnSync('git', ['-C', this.#root, ...args], { encoding: 'utf8', windowsHide: true }), environment: { DIFF_BASE: asked } });
  }

  // The pull request body, or null outside a pull request, where nobody can be asked for a line.
  #body(options) {
    if (options.bodyFile !== undefined) return fs.readFileSync(options.bodyFile, 'utf8');
    return process.env.GITHUB_EVENT_NAME === 'pull_request' ? process.env.PR_BODY || '' : null;
  }

  // A train's body lists its members, and the branch holds the commit that boarded each at that head, as the size check
  // of toolkit-census.cjs asks, or its carrier's: a body that lists other commits is no train. Nor is a branch with work of
  // its own beside them (#ownWork), such as one cut from an open train with that train's body.
  isTrain(body, base, out) {
    const { BOARDED, mergeTrainRows } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
    const rows = mergeTrainRows(body);
    if (!rows) return false;
    const boards = new Map(this.#git('log', '--merges', '--format=%H %P %s', `${base}..HEAD`).split('\n').flatMap(line => {
      const [commit, , head = '', ...subject] = line.split(' ');
      const board = BOARDED.exec(subject.join(' '));
      return board && head.startsWith(board[2]) ? [[`${board[1]} ${head}`, { commit, head, pr: Number(board[1]) }]] : [];
    }));
    const boarded = row => Boolean(row) && boards.has(`${row.pr} ${row.head}`);
    if (!rows.every(row => {
      const carrier = rows.find(({ pr }) => pr === row.by);
      return boarded(row) || (boarded(carrier) && this.#git('rev-list', `${base}..${carrier.head}`).split('\n').includes(row.head));
    })) return false;
    const own = this.#ownWork(base, [...boards].map(([name, board]) => ({ ...board, listed: rows.some(row => `${row.pr} ${row.head}` === name) })));
    if (own) out.write(`The description lists a merge train, but ${own}, so this is asked like any other pull request.\n`);
    return !own;
  }

  // The members of a train: what each one's own commits change, and the descriptions that answer for it, its own and those of the members it
  // carried. `unread` says which of these could not be read.
  members(body, base) {
    const { mergeTrainRows } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs'); const rows = mergeTrainRows(body);
    const said = new Map(rows.map(({ pr }) => { try { return [pr, { body: this.#pack.readPull(pr) }]; } catch (error) { return [pr, { unread: `the description of #${pr} could not be read: ${error.message}` }]; } }));
    return rows.map(({ pr, head }) => {
      const from = this.#git('merge-base', base, head).trim(); const own = rows.filter(row => row.pr === pr || row.by === pr).map(row => said.get(row.pr));
      return { pr, head, from, changed: this.#changed(from, head), bodies: own.filter(({ unread }) => !unread).map(one => one.body), unread: own.flatMap(({ unread }) => unread || []).join('; ') };
    });
  }

  // Names the members that `look` finds to owe something (`owes`). Only told: a train is never red for what a member was asked, and never said
  // to be answered for where that could not be seen.
  async #tell(out, what, look) {
    const warn = text => out.write(`::warning title=A member of this train did not answer::${text}\n`);
    try {
      const open = (await look()).filter(({ owes }) => owes.length); if (!open.length) out.write(`A merge train: each member answered ${what}.\n`);
      for (const { pr, owes, unread } of open) warn(`#${pr} owes an answer ${what}: ${owes.join(', ')}${unread ? ` (${unread})` : ''}`);
    } catch (error) { warn(`whether each answered ${what} could not be seen: ${error.message}`); }
    return 0;
  }

  // What this branch holds beside the heads that boarded (`boards`) and what the train tool makes, in words, or ''. Judged by what
  // each other commit changes, since its words prove nothing: a merge changes only files the train rebuilds, and any other
  // commit nothing, only what a release writes (the version bump and its revert) or what git's own revert of a boarding
  // does (a member that left). A boarding that the description does not list is work of its own too, unless that member left or a
  // listed one holds it, and so is what cannot be read.
  #ownWork(base, boards) {
    const { rebuildable } = require('./toolkit-merge-train-regen.cjs');
    const { trainBumpFiles } = require('./toolkit-train-bump.cjs');
    const plain = ['--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none'];
    const left = new Set();
    const undoes = (id, parent) => boards.some(({ commit }) => {
      try { return this.#git('merge-tree', '--write-tree', '--no-messages', `--merge-base=${commit}`, parent, `${commit}^1`) === this.#git('rev-parse', `${id}^{tree}`) && Boolean(left.add(commit)); } catch { return false; }
    });
    let at = 'its history';
    try {
      const commits = this.#git('rev-list', '--parents', 'HEAD', `^${base}`, ...boards.map(({ head }) => `^${head}`)).split('\n').filter(Boolean).map(line => line.split(' '));
      const merges = commits.filter(({ length }) => length === 3).map(([id]) => id);
      const edited = merges.length ? this.#git('show', '--remerge-diff', '--format=', '--name-only', '-z', ...plain, ...merges).split('\0').filter(Boolean) : [];
      if (!edited.every(rebuildable)) return `a merge in it changes ${edited.find(file => !rebuildable(file))} by itself`;
      for (const [id, parent, ...more] of commits) {
        if (more.length === 1) continue;
        at = `commit ${id.slice(0, 7)}`;
        const files = parent && !more.length ? patchFiles(this.#git('diff-tree', '-r', '-p', '--raw', '-z', ...plain, parent, id)) : null;
        if (!files || (files.length && !trainBumpFiles(files) && !undoes(id, parent))) return `${at} is no member's and none that the train tool makes`;
      }
      at = 'its boardings';
      const inside = boards.filter(({ listed }) => listed).map(({ head }) => `^${head}`);
      const hidden = boards.find(({ commit, head, listed }) => !listed && !left.has(commit) && this.#git('rev-list', '-1', head, `^${base}`, ...inside));
      return hidden ? `it does not list #${hidden.pr}, which this branch boards` : '';
    } catch (error) { return `${at} could not be read (${error.message})`; }
  }

  #changed(base, head = 'HEAD', ...more) { return this.#git('diff', '--no-renames', '--name-only', '-z', ...more, base, head).split('\0').filter(Boolean); }

  // The rows that pass on some host here and on none at the base, which lacks them or has them as known-bad only: one
  // that fails on the base shows a fix.
  #newRows(base, rows) {
    const passing = list => list.filter(row => knownBadHosts(row).length < row.hosts.length).map(row => row.id);
    const old = new Set(passing(this.#pack.corpusAt(base, this.#root).rows));
    return passing(rows).filter(id => !old.has(id));
  }

  // Whether the notes this change adds, in a fragment as the fold reads one or folded into the changelog, say it fixes
  // something.
  #saysFixed(base, changed, head = 'HEAD') {
    const { CHANGELOG_REL_PATH, changelogAt, isFragment, parseFragment } = require('./toolkit-version-at-merge.cjs');
    if (this.#changed(base, head, '--diff-filter=d').some(rel => isFragment(rel) && FIXED.test(parseFragment(this.#git('show', `${head}:${rel}`)).body))) return true;
    const before = new Set(sectionsOf(changelogAt(this.#root, base)));
    return changed.includes(CHANGELOG_REL_PATH) && sectionsOf(changelogAt(this.#root, head)).some(section => !before.has(section) && FIXED.test(section));
  }

  // The changed files a hook reaches at either end, each with its chain from the hook that loads it. One where only a
  // release's version stamps moved is left out. Throws when the head cannot be followed or either end not be read. A
  // base this graph cannot follow owes a line for the file it stopped at, since a file only the base's hooks reach may
  // go unlisted: a pull request that makes the graph stricter can answer that, and nothing passes unsaid.
  #hookFiles(base, changed, out) {
    const { CommitReader, GitBlobs, SCOPE, ownerReach } = require('./toolkit-hook-graph.cjs');
    const { withoutStamps } = require('./toolkit-auto-merge-eligible.cjs');
    const head = this.#git('rev-parse', 'HEAD').trim();
    const blobs = new GitBlobs({ cwd: this.#root });
    const chains = new Map();
    const stopped = new Map();
    for (const commit of [head, base]) {
      let end;
      try { end = ownerReach(new CommitReader({ blobs, commit })); } catch (error) {
        if (commit === head || !error.file) throw error;
        out.write(`The hooks at ${base.slice(0, 7)} cannot be followed (${error.message}), so a file only they reach may not be listed: check for one, and name ${baseName(error.file)} in a line too.\n`);
        stopped.set(error.file, chains.get(error.file) || [error.file]);
        continue;
      }
      if (!end) throw new Error(`${SCOPE} is missing at ${commit.slice(0, 7)}, so which files a hook reaches is unknown`);
      for (const [rel, chain] of [...end.reached, ...end.reads, ...end.hookFiles.map(file => [file, [file]])]) if (!chains.has(rel)) chains.set(rel, chain);
    }
    for (const rel of this.#windowsHooks(base, changed.filter(file => /\.(?:ps1|cmd|bat)$/i.test(file) && !chains.has(file)), out)) chains.set(rel, ['setup', rel]);
    const files = changed.filter(rel => chains.has(rel));
    const [after, before] = [head, base].map(commit => blobs.textsAt(commit, files));
    const stampsOnly = rel => [before, after].every(texts => typeof texts.get(rel) === 'string') && withoutStamps(before.get(rel)) === withoutStamps(after.get(rel));
    return new Map([...files.filter(rel => !stampsOnly(rel)).map(rel => [rel, chains.get(rel)]), ...stopped]);
  }

  // Those of the changed `scripts` that a host starts on Windows as a hook, at the head or at the base. No hooks file here names
  // them: setup writes them into the installed copy, so they are read from the hooks as setup itself writes them (hostHooks). At
  // a base whose setup cannot do that, each counts as one.
  #windowsHooks(base, scripts, out) {
    const started = root => new Set(this.#pack.HOSTS.flatMap(host => Object.values(this.#pack.hostHooks(host, root, 'win32').hooks)).flat()
      .flatMap(({ hooks = [] }) => hooks).flatMap(({ commandWindows = '' }) => [...commandWindows.matchAll(/"\$\{\w+\}\/([^"]+)"/g)].map(([, rel]) => rel)));
    if (!scripts.length) return [];
    const here = started(this.#root);
    const rest = scripts.filter(rel => !here.has(rel));
    if (!rest.length) return scripts;
    const scratch = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hook-pack-base-'));
    try {
      const plugin = path.join(scratch, 'plugin');
      this.#pack.pluginAt(base, plugin);
      const there = started(plugin);
      return scripts.filter(rel => here.has(rel) || there.has(rel));
    } catch (error) {
      out.write(`The hooks setup writes for Windows at ${base.slice(0, 7)} could not be read (${error.message}), so each changed Windows script counts as one.\n`);
      return scripts;
    } finally { removeHeld(scratch, { what: 'the copy of the base plugin' }); }
  }

  // The exit code of the row reasons and the fix proofs together, so one run names all that is owed.
  async check(options, out) {
    const head = this.#pack.loadCorpus({ root: this.#root });
    if (head.errors.length) { out.write(`Hook pack corpus problems:\n${head.errors.map(error => `  ${error}`).join('\n')}\n`); return 1; }
    const base = this.#base(options);
    if (!base) { out.write('No base commit to compare the hook pack with (a new branch); nothing to check.\n'); return 0; }
    const body = this.#body(options);
    return Math.max(this.#reasons(base, head.rows, body, out), await this.#fixes(base, head.rows, body, out));
  }

  #reasons(base, rows, body, out) {
    const before = this.#pack.corpusAt(base, this.#root).rows;
    const changes = expectationChanges(before, rows, this.#pack.registryAt(base, this.#root));
    const decided = decidedRows(addedDecisions(base, this.#root), before, rows, changes, rel => fs.existsSync(path.join(this.#root, rel)));
    if (decided.problems.length) { out.write(`Hook pack rows of an owner decision:\n${decided.problems.map(problem => `  ${problem}`).join('\n')}\n`); return 1; }
    if (!changes.length) { out.write(`Hook pack: no row was removed, lowered or changed since ${base.slice(0, 7)}.\n`); return 0; }
    const explained = new Map([...explainedRows(body), ...decided.explained]);
    for (const change of changes) out.write(`${explained.has(change.id) ? 'explained' : 'UNEXPLAINED'} ${change.id}: ${change.change}\n`);
    if (changes.every(change => explained.has(change.id))) return 0;
    if (body === null) { out.write('Outside a pull request these are only listed; a pull request must explain each under a "Pack changes" heading.\n'); return 0; }
    out.write(answersOf(body, [], new Set()).whyUnexplained(changes.map(({ id }) => id).filter(id => !explained.has(id))).join(''));
    out.write('Add a line for each row above under a "## Pack changes" heading in the pull request body: `<row id>: <why it changed>`.\n');
    return 1;
  }

  async #fixes(base, rows, body, out) {
    if (body === null) { out.write('Outside a pull request no fix is asked for its hook pack row.\n'); return 0; }
    if (this.isTrain(body, base, out)) return this.#tell(out, 'for its own fixes', () => {
      const asked = this.members(body, base).filter(({ from, changed, head }) => this.#saysFixed(from, changed, head)); if (!asked.length) return [];
      const chains = this.#hookFiles(base, this.#changed(base), out); const fresh = new Set(this.#newRows(base, rows));
      return asked.map(one => { const files = one.changed.filter(rel => chains.has(rel)); const done = new Set(one.bodies.flatMap(own => [...answersOf(own, files, fresh).covered])); return { ...one, owes: files.filter(rel => !done.has(rel)) }; });
    });
    const changed = this.#changed(base);
    if (!this.#saysFixed(base, changed)) { out.write('Hook pack: the changelog notes add no "### Fixed", so no fix owes a row.\n'); return 0; }
    const chains = this.#hookFiles(base, changed, out);
    const files = [...chains.keys()];
    const { covered, why } = answersOf(body, files, new Set(this.#newRows(base, rows)));
    const owed = files.filter(rel => !covered.has(rel));
    if (!owed.length) { out.write(`Hook pack: ${files.length} changed file(s) a hook reaches, each with its row or its reason.\n`); return 0; }
    for (const rel of owed) out.write(`NO PROOF ${rel}: a hook reaches it (${chains.get(rel).map(baseName).join(' -> ')})\n`);
    out.write(why.join(''));
    const names = owed.map(rel => shortName(rel, files)).join(', ');
    out.write('The changelog notes say "### Fixed", so each file above needs a line under a "## Pack changes" heading in the pull request body. '
      + `One line may name several files. A new hook pack row that fails on the base:\n  <new row id>: ${names}\nor, where no new row that CI runs can show it:\n  none ${names}: <why: one of the reasons that repo/tests/hook-pack/README.md lists for it>\n`);
    return 1;
  }

  // Runs the new rows against the base's plugin with the runner's own `run`.
  async prove(options, out, run) {
    const base = this.#base(options);
    const body = this.#body(options);
    if (!base || body === null) { out.write(`${base ? 'Outside a pull request' : 'With no base commit'} no new row is run against the base.\n`); return 0; }
    const fresh = this.#newRows(base, this.#pack.loadCorpus({ root: this.#root }).rows);
    if (this.isTrain(body, base, out)) return this.#tell(out, 'for its own new rows', async () => {
      const members = this.members(body, base).map(one => {
        const mine = this.#newRows(one.from, this.#pack.corpusAt(one.head, this.#root).rows).filter(id => fresh.includes(id)); const guards = new Set(one.bodies.flatMap(own => [...answersOf(own, [], new Set(mine)).guards.keys()]));
        return { ...one, owes: mine.filter(id => !guards.has(id)) };
      });
      const asked = [...new Set(members.flatMap(({ owes }) => owes))]; if (!asked.length) return [];
      let said = ''; const code = await run({ ...options, against: base, rows: asked }, { write: text => { said += text; out.write(text); } });
      const open = new Set([...said.matchAll(/^NOT PROVED (\S+) on /gm)].map(([, id]) => id)); if (code && !open.size) throw new Error('the new rows were not run to an end');
      return members.map(one => ({ ...one, owes: one.owes.filter(id => open.has(id)) }));
    });
    const { guards, whyNoGuard } = answersOf(body, [], new Set(fresh));
    for (const [id, what] of guards) out.write(`guard ${id}: ${what}\n`);
    const rows = fresh.filter(id => !guards.has(id));
    if (!rows.length) { out.write(`Hook pack: no new row to run against ${base.slice(0, 7)}.\n`); return 0; }
    const code = await run({ ...options, against: base, rows }, out);
    if (code) out.write(whyNoGuard(rows).join('') + 'Where a new row rightly passes on the base, put `<row id>: guard: <what it guards>` in place of its line under the body\'s "Pack changes" heading. It then proves no file: each file it stood for still owes another new row that fails on the base, or a `none` line.\n'
      + 'Where the bug was on one host only, split the row: one for that host alone proves the file, and one for the other host is the guard. Where it shows only on Windows, make the row a guard and name it in the reason of the file\'s `none` line.\n');
    return code;
  }
}

module.exports = Object.freeze({ PackChanges, answersOf });
