'use strict';

// How the merge train (toolkit-merge-train.cjs catchup) brings main into a train that is already on its
// branch: one merge commit of main and one bump on top, moving the branch forward only, so the pull request,
// every member's reviewed head and the review of each stay as they are.
//
// A stacked train (no bump yet) merges main once the train below landed, then takes its one bump.
// A train that already carries its bump first reverts that bump (recorded under "rebumps", as join records
// its own), then merges main and bumps once more against the new main, so the train still ends in one bump. It
// takes main only when Git merges it with no conflict at all: a conflict, one in a file the train rebuilds
// included, refuses, and so does a train that does not verify before or after. The way out is then a
// rebuild on main on a new branch (build --replaces).
//
// A refusal leaves the branch and the manifest as they were.

const fs = require('node:fs');

class TrainCatchup {
  #train;

  // `train`: the merge train's own steps (toolkit-merge-train.cjs), { git, resolve, isAncestor, inScratchTree,
  // cleanMergeTree, commitBump, landing, landingEquivalence, merges, recordedReverts, rebuildHint, trainBranch,
  // trainBump, verify, fail(message) }.
  constructor(train) { this.#train = train; }

  // Brings main (--main) into the train on --branch: { ok, branch, head, main, level, bump, problems }.
  run(cwd, manifest, options) {
    const { git, resolve, isAncestor, recordedReverts, trainBranch, fail } = this.#train;
    const { branch, start } = trainBranch(cwd, options, 'catchup');
    const main = resolve(cwd, options.main, '--main');
    const missing = manifest.members.filter(member => !isAncestor(cwd, member.head, start)).map(member => `#${member.pr}`);
    if (missing.length) fail(`${branch} is not this train: ${missing.join(', ')} not on it`);
    if (isAncestor(cwd, main, start)) fail('main is already inside the train; nothing to catch up');
    // A train with no bump ends in a merge, or in a recorded revert once a member left it; a plain commit at
    // the end is its bump.
    const [tip, ...parents] = git(cwd, ['rev-list', '--parents', '-n', '1', start]).stdout.split(/\s+/);
    const recorded = new Set(recordedReverts(manifest).map(revert => revert.commit));
    const at = { branch, start, main };
    return parents.length === 2 || recorded.has(tip) ? this.#stacked(cwd, manifest, options, at) : this.#bumped(cwd, manifest, options, { ...at, bump: tip });
  }

  #stacked(cwd, manifest, options, { branch, start, main }) {
    const { git, inScratchTree, merges, landingEquivalence } = this.#train;
    const refuse = (problems, extra = {}) => ({ ok: false, branch, head: start, main, ...extra, problems });
    return inScratchTree(cwd, start, tree => {
      const merged = merges.merge(tree, main, this.#message(main), { catchUp: true });
      if (!merged.ok) return refuse([`main does not merge cleanly into the train${merged.why}: eject the clashing member (split or rebuild without it), never hand-fix`]);
      const rebuilt = merged.regenerated ? { catchups: [...(manifest.catchups || []), { commit: git(tree, ['rev-parse', 'HEAD']).stdout, regenerated: merged.regenerated }] } : null;
      const { level, bump, problem } = this.#bump(tree, manifest, main);
      // A catch-up merge with no bump after it would not verify, so a failed bump moves nothing.
      if (problem) return refuse([problem], { level });
      const head = git(tree, ['rev-parse', 'HEAD']).stdout;
      const unequal = landingEquivalence(cwd, manifest, main, head, true);
      if (unequal.length) return refuse(['nothing was caught up', ...unequal], { level });
      git(cwd, ['branch', '--force', branch, head]);
      if (manifest.stacked || manifest.onto || rebuilt) this.#save({ ...manifest, ...rebuilt }, options);
      return { ok: true, branch, head, main, level, bump };
    });
  }

  #bumped(cwd, manifest, options, { branch, start, main, bump: old }) {
    const { git, cleanMergeTree, inScratchTree, merges, rebuildHint, verify } = this.#train;
    const refuse = (...problems) => ({ ok: false, branch, head: start, main, problems: ['nothing was caught up', ...problems] });
    // Its bump says the train stands on main already, whatever a manifest left behind says of a train below.
    const own = this.#onMain(manifest);
    // Judged against the main it holds now: from the new main its bump would read as made on the wrong one.
    const held = git(cwd, ['merge-base', main, start]).stdout;
    const before = verify(cwd, own, { main: held, head: start });
    if (!before.ok) return refuse(`${branch} does not verify as this train on the main it holds (${held.slice(0, 12)})`, ...before.problems);
    return inScratchTree(cwd, start, tree => {
      if (git(tree, ['-c', 'rerere.enabled=false', 'revert', '--no-commit', old], { allowFail: true }).status !== 0) return refuse(`the train's bump does not revert cleanly: ${rebuildHint}`);
      git(tree, ['commit', '--quiet', '--no-verify', '--allow-empty', '-m', `Merge train: revert the bump to catch up with main at ${main.slice(0, 12)}`]);
      const revert = { commit: git(tree, ['rev-parse', 'HEAD']).stdout, of: old };
      if (!cleanMergeTree(tree, 'HEAD', main)) return refuse(`main conflicts with the train, and catchup never resolves a conflict: ${rebuildHint}`);
      const merged = merges.merge(tree, main, this.#message(main));
      if (!merged.ok || merged.regenerated) return refuse(`main does not merge cleanly into the train: ${rebuildHint}`);
      const { level, bump, problem } = this.#bump(tree, own, main);
      if (problem) return refuse(problem);
      const head = git(tree, ['rev-parse', 'HEAD']).stdout;
      const caught = { ...own, rebumps: [...(own.rebumps || []), revert] };
      // Every member at its reviewed head, main in by Git's own merge, one bump at the end, equal to a fresh build.
      const after = verify(cwd, caught, { main, head });
      if (!after.ok) return refuse(...after.problems);
      this.#save(caught, options);
      git(cwd, ['branch', '--force', branch, head]);
      return { ok: true, branch, head, main, level, bump, reverts: [revert],
        next: [`push ${branch} (no force: it only moved forward), so its CI runs on the new head; the train's pull request and every member's reviewed head stay as they are, and an owner's OK for the old head does not cover the new one`] };
    });
  }

  #message(main) { return `Merge train: catch up with main at ${main.slice(0, 12)}`; }

  #bump(tree, manifest, main) {
    const { commitBump, landing, trainBump } = this.#train;
    const { level } = trainBump(tree, manifest, 'HEAD', main);
    try { return { level, bump: commitBump(tree, manifest, main, landing(manifest)) }; } catch (error) { return { level, problem: error.message }; }
  }

  // Caught up on main with its bump, the train is no longer stacked, so land no longer refuses it. The train
  // it stacked onto has landed, so "onto" goes too: a later rebuild starts from main.
  #onMain({ stacked, onto, ...rest }) { return rest; }

  #save(manifest, options) {
    const file = options.out || options.manifest;
    if (file) fs.writeFileSync(file, `${JSON.stringify(this.#onMain(manifest), null, 2)}\n`);
  }
}

module.exports = { TrainCatchup };
