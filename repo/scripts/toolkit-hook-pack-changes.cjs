'use strict';

// What a pull request owes the hook test pack (repo/scripts/toolkit-hook-pack.cjs), compared with its base:
//   - check (`check-expectations`): a reason for each row it removes, lowers or changes, and a proof for each fix.
//     When its changelog notes hold "### Fixed", each file it changes that a hook loads, starts or reads stands
//     under the body's "Pack changes" heading, on one of two lines that may each name several files:
//         <new row id>: <the files it proves>
//         none <files>: <why no hook answer changed>
//   - prove (`check-new-rows`): each new row fails on the base's plugin, unless its line says `guard: <what it guards>`.
//     Such a row passes there, so it proves no file.
// The failure this prevents: five of 51 builds that failed review in December 2026 changed what a hook answers with no
// row that fails on the parent, one of them pointing at 52 old rows that pass there too.
// Which files a hook reaches comes from the hook graph at both ends, so a deleted file counts and one the scope file
// leaves out does. A merge train is asked for neither: each member answered in its own pull request.

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { diffBase } = require('./toolkit-diff-base.cjs');
const { expectationChanges, explainedRows, packLines } = require('./toolkit-hook-pack-expectations.cjs');
const { knownBadHosts } = require('./toolkit-hook-pack-known-bad.cjs');

const FIXED = /^###[ \t]+Fixed\b/im;
const GUARD = /\bguard:[ \t]*(\S.*)$/i;
const sectionsOf = text => String(text || '').replace(/\r\n/g, '\n').split(/^(?=## )/m);
const wordsOf = text => text.split(/[\s,;()`]+/).map(word => word.replace(/[.:]$/, '')).filter(Boolean);
// A reason has a word beside the `<blank>` this check prints.
const isReason = text => text.split(/<[^<>]*>/).some(part => /\p{L}/u.test(part));
const baseName = rel => rel.slice(rel.lastIndexOf('/') + 1);

// The files and guard rows a body's "Pack changes" lines answer for: { covered, guards }. `files` are the ones that owe a
// line, each named by its path or, where no other of them shares it, its file name; `rows` the ids of the new rows.
function answersOf(body, files, rows) {
  const covered = new Set();
  const guards = new Map();
  const cover = words => { for (const rel of files) if (words.includes(rel) || words.includes(shortName(rel, files))) covered.add(rel); };
  for (const line of packLines(body)) {
    const text = line.replace(/^[-*][ \t]+/, '');
    const colon = text.indexOf(':');
    const [first = '', ...named] = wordsOf(text.slice(0, Math.max(0, colon)));
    const rest = text.slice(colon + 1).trim();
    const guard = GUARD.exec(rest);
    if (first.toLowerCase() === 'none') { if (isReason(rest)) cover(named); }
    else if (rows.has(first) && !named.length) { if (!guard) cover(wordsOf(rest)); else if (isReason(guard[1])) guards.set(first, guard[1]); }
  }
  return { covered, guards };
}
const shortName = (rel, files) => (files.filter(other => baseName(other) === baseName(rel)).length > 1 ? rel : baseName(rel));

class PackChanges {
  #root; #pack;
  // `pack` gives the runner's own readers: loadCorpus, corpusAt and registryAt.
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

  // A train's body lists its members, and every one of those heads is a commit this pull request brings: a body that
  // only quotes a train's table is no train.
  #isTrain(body, base) {
    const rows = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs').mergeTrainRows(body);
    if (!rows) return false;
    const brought = new Set(this.#git('rev-list', `${base}..HEAD`).split('\n'));
    return rows.every(({ head }) => brought.has(head));
  }

  // The rows that pass on some host here and on none at the base, which lacks them or has them as known-bad only: one
  // that fails on the base shows a fix.
  #newRows(base, rows) {
    const passing = list => list.filter(row => knownBadHosts(row).length < row.hosts.length).map(row => row.id);
    const old = new Set(passing(this.#pack.corpusAt(base, this.#root).rows));
    return passing(rows).filter(id => !old.has(id));
  }

  // Whether the notes this change adds, in a fragment or folded into the changelog, say it fixes something.
  #saysFixed(base, changed) {
    const { CHANGELOG_REL_PATH, FRAGMENT_DIR_REL_PATH, changelogAt } = require('./toolkit-version-at-merge.cjs');
    const there = new Set(this.#git('ls-tree', '-r', '--name-only', 'HEAD', '--', `${FRAGMENT_DIR_REL_PATH}/`).split('\n'));
    if (changed.some(rel => there.has(rel) && baseName(rel) !== 'README.md' && FIXED.test(this.#git('show', `HEAD:${rel}`)))) return true;
    const before = new Set(sectionsOf(changelogAt(this.#root, base)));
    return changed.includes(CHANGELOG_REL_PATH) && sectionsOf(changelogAt(this.#root, 'HEAD')).some(section => !before.has(section) && FIXED.test(section));
  }

  // The changed files a hook reaches at either end, each with its chain from the hook that loads it. One where only a
  // release's version stamps moved is left out. Throws when the head cannot be followed or either end not be read. A
  // base this graph cannot follow owes a line for the file it stopped at, since a file only the base's hooks reach may
  // go unlisted: a pull request that makes the graph stricter can answer that, and nothing passes unsaid.
  #hookFiles(base, changed, out) {
    const { CommitReader, GitBlobs, GraphError, SCOPE, ownerReach } = require('./toolkit-hook-graph.cjs');
    const { withoutStamps } = require('./toolkit-auto-merge-eligible.cjs');
    const head = this.#git('rev-parse', 'HEAD').trim();
    const blobs = new GitBlobs({ cwd: this.#root });
    const chains = new Map();
    const stopped = new Map();
    for (const commit of [head, base]) {
      let end;
      try { end = ownerReach(new CommitReader({ blobs, commit })); } catch (error) {
        if (commit === head || !(error instanceof GraphError) || !error.file) throw error;
        out.write(`The hooks at ${base.slice(0, 7)} cannot be followed (${error.message}), so a file only they reach may not be listed: check for one, and name ${baseName(error.file)} in a line too.\n`);
        stopped.set(error.file, chains.get(error.file) || [error.file]);
        continue;
      }
      if (!end) throw new Error(`${SCOPE} is missing at ${commit.slice(0, 7)}, so which files a hook reaches is unknown`);
      for (const [rel, chain] of [...end.reached, ...end.reads, ...end.hookFiles.map(file => [file, [file]])]) if (!chains.has(rel)) chains.set(rel, chain);
    }
    const files = changed.filter(rel => chains.has(rel));
    const [after, before] = [head, base].map(commit => blobs.textsAt(commit, files));
    const stampsOnly = rel => [before, after].every(texts => typeof texts.get(rel) === 'string') && withoutStamps(before.get(rel)) === withoutStamps(after.get(rel));
    return new Map([...files.filter(rel => !stampsOnly(rel)).map(rel => [rel, chains.get(rel)]), ...stopped]);
  }

  // The exit code of the row reasons and the fix proofs together, so one run names all that is owed.
  check(options, out) {
    const head = this.#pack.loadCorpus({ root: this.#root });
    if (head.errors.length) { out.write(`Hook pack corpus problems:\n${head.errors.map(error => `  ${error}`).join('\n')}\n`); return 1; }
    const base = this.#base(options);
    if (!base) { out.write('No base commit to compare the hook pack with (a new branch); nothing to check.\n'); return 0; }
    const body = this.#body(options);
    return Math.max(this.#reasons(base, head.rows, body, out), this.#fixes(base, head.rows, body, out));
  }

  #reasons(base, rows, body, out) {
    const changes = expectationChanges(this.#pack.corpusAt(base, this.#root).rows, rows, this.#pack.registryAt(base, this.#root));
    if (!changes.length) { out.write(`Hook pack: no row was removed, lowered or changed since ${base.slice(0, 7)}.\n`); return 0; }
    const explained = explainedRows(body);
    for (const change of changes) out.write(`${explained.has(change.id) ? 'explained' : 'UNEXPLAINED'} ${change.id}: ${change.change}\n`);
    if (changes.every(change => explained.has(change.id))) return 0;
    if (body === null) { out.write('Outside a pull request these are only listed; a pull request must explain each under a "Pack changes" heading.\n'); return 0; }
    out.write('Add a line for each row above under a "## Pack changes" heading in the pull request body: `<row id>: <why it changed>`.\n');
    return 1;
  }

  #fixes(base, rows, body, out) {
    if (body === null) { out.write('Outside a pull request no fix is asked for its hook pack row.\n'); return 0; }
    if (this.#isTrain(body, base)) { out.write('A merge train: each member answered for its own fixes.\n'); return 0; }
    const changed = this.#git('diff', '--no-renames', '--name-only', '-z', base, 'HEAD').split('\0').filter(Boolean);
    if (!this.#saysFixed(base, changed)) { out.write('Hook pack: the changelog notes add no "### Fixed", so no fix owes a row.\n'); return 0; }
    const chains = this.#hookFiles(base, changed, out);
    const files = [...chains.keys()];
    const { covered } = answersOf(body, files, new Set(this.#newRows(base, rows)));
    const owed = files.filter(rel => !covered.has(rel));
    if (!owed.length) { out.write(`Hook pack: ${files.length} changed file(s) a hook reaches, each with its row or its reason.\n`); return 0; }
    for (const rel of owed) out.write(`NO PROOF ${rel}: a hook reaches it (${chains.get(rel).map(baseName).join(' -> ')})\n`);
    const names = owed.map(rel => shortName(rel, files)).join(', ');
    out.write('The changelog notes say "### Fixed", so each file above needs a line under a "## Pack changes" heading in the pull request body. '
      + `One line may name several files. A new hook pack row that fails on the base:\n  <new row id>: ${names}\nor, where no hook answers differently:\n  none ${names}: <why no hook answer changed>\n`);
    return 1;
  }

  // Runs the new rows against the base's plugin with the runner's own `run`.
  async prove(options, out, run) {
    const base = this.#base(options);
    const body = this.#body(options);
    if (!base || body === null) { out.write(`${base ? 'Outside a pull request' : 'With no base commit'} no new row is run against the base.\n`); return 0; }
    if (this.#isTrain(body, base)) { out.write('A merge train: each member ran its own new rows.\n'); return 0; }
    const fresh = this.#newRows(base, this.#pack.loadCorpus({ root: this.#root }).rows);
    const { guards } = answersOf(body, [], new Set(fresh));
    for (const [id, what] of guards) out.write(`guard ${id}: ${what}\n`);
    const rows = fresh.filter(id => !guards.has(id));
    if (!rows.length) { out.write(`Hook pack: no new row to run against ${base.slice(0, 7)}.\n`); return 0; }
    const code = await run({ ...options, against: base, rows }, out);
    if (code) out.write('A new row that rightly passes on the base says so under the body\'s "Pack changes" heading: `<row id>: guard: <what it guards>`. It then proves no fix.\n');
    return code;
  }
}

module.exports = Object.freeze({ PackChanges, answersOf });
