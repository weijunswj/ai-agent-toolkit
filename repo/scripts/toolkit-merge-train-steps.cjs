'use strict';

// The next steps the merge train prints (toolkit-merge-train.cjs): the rebuild of an open train, the
// pull request lines of a stacked or rebuilt train, and what happens to each pull request a build or
// join leaves off, and why join refuses a stacked train. Text only: nothing here reads Git or GitHub.
const { LandingCommands } = require('./toolkit-landing-commands.cjs'); // its steps' commands, by installed path
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };
const quotedWord = at => { try { return require('./toolkit-printed-path.cjs').quotedWord(at); } catch { return `"${at}"`; } };
const commands = new LandingCommands();

// Build's reason for a member that conflicts, which every reader matches by its start (landing-route.cjs
// failedBoardings): why its generated files could not be rebuilt (`why`) comes first, as a long cell is cut.
const CONFLICT = (why = '') => `conflicts with the train${why}; land it on its own, or rejoin once find --pr says its resolution carries or is reviewed`;

// Why build or join leaves a listed pull request off: its head is already on main, already on the
// train this one stacks on, or inside a member that boarded before it (then it is carried, not left).
const ON_MAIN = 'already on main';
const ON_STACKED = 'already on the train this one stacks on';
const INSIDE = 'inside a member that boarded before it';
// Inside the train this one stacks on, which does not list it: that train's land refuses it, so it does
// not land with that train until that train is rebuilt with it.
const UNLISTED_BELOW = 'inside the train this one stacks on, which does not list it';
// What a joiner join dropped for conflicting with a train does next (the owner's rule): no train at
// once, since every later train carries that train's content.
const JOIN_CONFLICT = 'conflicts with the train';
const CONFLICT_PATH = pr => `once this train lands, its builder merges main into #${pr}'s branch and resolves the conflict there, then it boards the next train once find says the resolution carries or is reviewed (${commands.train('find', `--pr ${pr}`)})`;

// A pushed train branch only moves forward: a rebuild starts again from main, so it is no fast-forward,
// and Toolkit's guard refuses every force push in a governed repository. A rebuild of an open train
// therefore goes on a new branch (<branch>-r2, then -r3 and on) and replaces that train's pull request.
function nextBranch(branch) {
  if (!branch) return '<a new branch>';
  const at = /^(.*)-r(\d+)$/.exec(branch);
  return at ? `${at[1]}-r${Number(at[2]) + 1}` : `${branch}-r2`;
}

// The rebuild of open train `train` ({ pr, branch }): on a new branch, replacing that train.
const rebuildOf = train => ({ branch: nextBranch(train.branch), replaces: train.pr });

// The build line that rebuilds from `manifest` as `rebuild` says ({ branch, replaces }), writing the
// rebuilt manifest back over it (build writes no manifest without --out).
function rebuildLine(manifest, rebuild) {
  return commands.train('build', `--manifest ${quotedWord(manifest)} --branch ${rebuild.branch} --replaces ${rebuild.replaces} --out ${quotedWord(manifest)}`);
}

// How a train main moved past goes on: its own branch takes the new main and a fresh bump (catchup), so the
// same pull request goes on; where catchup refuses, the rebuild that replaces it.
const REBUILD_ON_MAIN = 'rebuild the train on main on a new branch (build with --replaces <its pull request>), leaving out any member that no longer merges cleanly onto main';
const CATCH_UP = (options, branch = "<this train's branch>") => `run catchup on its branch (${commands.train('catchup', `--manifest ${quotedWord(options.manifest || '<its manifest>')} --branch ${branch}`)}) and push it; where catchup refuses, ${REBUILD_ON_MAIN}`;
const CATCH_UP_FIRST = (branch, options) => `main moved past this train, so it catches up first: ${CATCH_UP(options, branch)}. Then run find again, which says where the pull requests go`;
// Why land refuses a train whose listed checks passed while GitHub does not call its merge ready (`state`: REST
// mergeable_state, null when it could not be read), and the way out of each. GitHub can require a check the merged
// binding does not list, so its listed checks alone never make a train ready.
function mergeStateLine(state, { pr, head, branch, repository }, options) {
  const at = `GitHub does not call train #${pr} ready to merge at ${head.slice(0, 12)}`;
  if (state === 'behind' || state === 'dirty') return `${at} (${state === 'dirty' ? 'it conflicts with the default branch' : 'the default branch moved past it'}): fetch, then ${CATCH_UP(options, branch)}`;
  if (state === 'blocked') return `${at} (blocked) though its listed checks passed: another rule of GitHub's holds it, which its pull request page names (https://github.com/${repository}/pull/${pr}): a check the merged binding does not list (gh pr checks ${pr} shows it), or one that is no check, such as code quality, a review or an open conversation. Clear it there, then land again; if only a new head can clear it, the train takes joiners again: run find for a ready pull request and join it, or ${rebuildLine(options.manifest, rebuildOf({ pr, branch }))}`;
  if (state === 'draft') return `${at}: it is a draft; mark it ready for review, then land again`;
  return `${at} (${state === 'unknown' ? 'it is still working that out' : state === null ? 'its answer could not be read' : `it says ${state}`}): run land again shortly`;
}

// What build names after a rebuild of the open train it replaces ({ pr, branch }; the trains stacked on
// it, `above`): the new branch is pushed (a new branch, so no force), its pull request opened (a stacked
// one's base line comes from stackSteps), then the old train pull request closed by close-replaced, which
// checks that the new one holds every member first. A train stacked on the old branch is replaced by nothing, so
// closing it is the owner's; its members then board again from find. The old branches stay: deleting a
// branch is the owner's.
function replaceSteps(replaced, branch, { stacked, above = [], defaultBranch, manifest }) {
  const close = `close train #${replaced.pr}, which this train replaces, with ${commands.train('close-replaced', `--manifest ${quotedWord(manifest)} --pr <the new train's number>`)}`;
  return [
    stacked ? `push ${branch} (git push origin ${branch}), open its pull request as below, then ${close}`
      : `push ${branch} (git push origin ${branch}) and open its train pull request (gh pr create --head ${branch} --base ${defaultBranch}, with the body from body), then ${close}`,
    ...above.map(entry => `train #${entry.pr} is stacked on #${replaced.pr}'s old branch: no train replaces it, so closing it is the owner's: ask them, then run find for its members, which boards them behind this train`),
  ];
}

// Why a train that stacks on open train `pr`, which its build names with --replaces, or on a train above it, is refused:
// it needs that train open. build tells by the open trains' bases, close-replaced by the commits the new train holds.
const standsOnReplaced = pr => `this train stacks on train #${pr}, the one --replaces names, or on a train above it, so it holds that train's commits and replaces nothing: rebuild it on the default branch (build --replaces ${pr} with no --onto, and no "onto" in its manifest)`;

// The step that boards pull request `pr` into an open train it is inside of: find judges it alone and
// writes its member entry (find with the train's members named skips them as already on an open train,
// so it never rebuilds that train), the entry goes into the train's manifest, and the rebuild boards it as
// carried by the member whose head holds it (rebuild: { branch, replaces }, a new branch). When find skips
// it (not ready), it cannot board.
function rebuildStep(pr, manifest, rebuild) {
  return `run find for it alone (${commands.train('find', `--pr ${pr} --out <file>`)}), add the member entry it writes for #${pr} to the members in ${manifest}, then rebuild the train with it on a new branch (${rebuildLine(manifest, rebuild)}), where it boards as carried, and follow build's steps to open that train's pull request and close #${rebuild.replaces}`;
}

// What to do with a train stacked on an open train: its pull request base, then the retarget to the
// repository's default branch, as the open list named it.
function stackSteps(train, branch, defaultBranch, options) {
  const manifest = options.out || options.manifest;
  return [
    `open this train's pull request against train #${train.pr}'s branch, not ${defaultBranch}: gh pr create --head ${branch} --base ${train.branch} (with the body from body)`,
    `once train #${train.pr} lands: gh pr edit ${branch} --base ${defaultBranch}, then ${commands.train('catchup', `--manifest ${quotedWord(manifest)} --branch ${branch}`)}`,
  ];
}

// Why join refuses a stacked train it cannot judge from the train under it (its manifest's onto,
// { pr, branch, head }): no onto, it names the train being joined (`joined`, { pr, branch }), that head
// is not here, the train being joined is not based on it on GitHub (`base` is what it is based on: one stacked
// above it holds its commits, a hand-made one too), or it is no longer under this train (`under` is that open train of ours, { head, branch },
// or null when it is no open train of ours).
const stackSelf = (onto, joined) => `this train's manifest says it stacks on train #${onto.pr} (${onto.branch}), which is the train being joined (#${joined.pr}, ${joined.branch}), so its own commits would pass as the train below: nothing joined. The onto build writes names the train under this one: use the manifest build wrote, or close this train and run find for its members`;
const stackNotBelow = (onto, joined, base) => `this train's manifest says it stacks on train #${onto.pr} (${onto.branch}), but the train being joined (#${joined.pr}, ${joined.branch}) is based on ${typeof base === 'string' && base ? base : 'a branch that could not be read'}, so #${onto.pr} is not the train below it and its commits cannot vouch for this one's: nothing joined. Use the manifest build wrote, or close this train and run find for its members`;
const STACK_NO_ONTO = 'this train is stacked, but its manifest does not name the train it stacks on ("onto"), so join and verify cannot tell that train\'s commits from its own: once the train under it lands, catch this one up (catchup), then run find and join again';
const stackAbsent = (onto, command = 'join') => `train #${onto.pr}'s head ${onto.head.slice(0, 12)}, which this train stacks on, is not here: git fetch origin ${onto.branch}, then ${command} again`;
// Why verify and land refuse a stacked train (its manifest's onto, or null): it has no bump until catchup
// brings main in, which only works once the train below lands, so it cannot land yet (task 1030 row 145).
const stackedLine = (onto, land = false) => `the train is stacked ${onto ? `on train #${onto.pr}` : '(built with --onto)'} and has no bump yet, so it cannot land: catch it up on main first (once ${onto ? `train #${onto.pr}` : 'the train below'} lands, run catchup on this train's branch), then verify${land ? ' and land' : ''}`;
function stackGone(onto, under) {
  const at = `this train stacks on train #${onto.pr} at ${onto.head.slice(0, 12)}, which is not on main`;
  return under ? `${at} and not inside #${onto.pr}'s open head ${String(under.head).slice(0, 12)}: git fetch origin ${under.branch} and join again; if it still refuses, #${onto.pr} was rebuilt under this train, so close this train and run find for its members, which boards them behind the open train`
    : `${at}, and #${onto.pr} is no open train of ours: the train under it was rebuilt or closed, so close this train and run find for its members, which boards them behind the open train`;
}

// Why land refuses a train pull request based on `base` rather than the default branch, as a list (empty
// when it is based there): the stowaway check counts only pull requests based on the default branch.
const offBase = (pr, base, defaultBranch) => (base === defaultBranch ? [] : [`the train pull request #${pr} is based on ${typeof base === 'string' && base ? base : 'a branch that could not be read'}, not the default branch ${defaultBranch}: retarget it to ${defaultBranch} (gh pr edit ${pr} --base ${defaultBranch}), wait for its CI, then land`]);

// The refusal for an owner-test member whose manifest has no Agent UAT: PASSED line: find writes the
// line from the member's own body, so a manifest without it was made before that or by hand.
const NO_AGENT_UAT = pr => `#${pr} owes an owner test, but the manifest records no Agent UAT: PASSED line for it, so the train cannot say its agent UAT passed: rebuild the manifest from find once the pull request body has its own Agent UAT: PASSED (<evidence>) line`;

// What the merging agent does about each ejected member: it never just drops off the train.
// `under` is the train a stacked build stacks on ({ pr, branch }), for the step that rebuilds it.
function ejectedNext(ejected = [], under = null) {
  return ejected.map(row => `#${row.pr}: ${row.reason === ON_MAIN ? 'already landed; record it and drop it from the queue'
    : row.reason === ON_STACKED ? 'it lands with that train; drop it from this one'
      : row.reason === UNLISTED_BELOW ? `that train cannot land while it holds it unlisted, and this one leaves it off: ${under
        ? `to board it there, ${rebuildStep(row.pr, `<train #${under.pr}'s manifest>`, rebuildOf(under))}; or close #${row.pr} or push its next commit first`
        : 'rebuild that train with it listed, or close it or push its next commit first'}`
      : row.reason === JOIN_CONFLICT ? CONFLICT_PATH(row.pr)
        : 'land it on its own, or rejoin the next train once its review passes the head it boards at'} (${row.reason})`);
}

// What land names when members that ask for the owner have no OK (`risky`: with no always-ask list, the RISKY ones): the owner approves this train at this head, the
// manifest records it, and land runs again. `card` is Toolkit's merge card for that head (null when the
// manifest names no repository), which counts whether or not a refusal came first. So the approval comes
// before the merge is ever run, and no train lands unasked where an older merge guard is installed.
function ownerOkStep({ card, pr, head, manifest, members, blocked, risky = true }) {
  const names = members.map(number => `#${number}`).join(', ');
  const typed = `ask them to type "merge ${pr} at ${head}" as a message of its own`;
  const ask = card ? `show them Toolkit's merge card once, with exactly this input (where this chat has no such card, ${typed}): ${JSON.stringify(card)}. ${require('./toolkit-landing-commands.cjs').LandingCommands.card}` : typed;
  let again;
  try { again = commands.land(`--manifest ${quotedPath(String(manifest).replace(/\\/g, '/'))} --pr ${pr} --head ${head}`); } catch { again = commands.land(`--manifest <that manifest> --pr ${pr} --head ${head}`); }
  return `${blocked ? 'clear the other problems first, since an OK is for one head only; then ' : ''}give the owner this train's external effects, naming ${risky ? 'RISKY ' : ''}${names}${risky ? '' : ' and why each asks'}, and ${ask}. Once they approve, set "owner_ok" on ${names} in ${manifest} to a link to that answer, then run ${again}`;
}

module.exports = Object.freeze({ CATCH_UP, CATCH_UP_FIRST, CONFLICT, CONFLICT_PATH, INSIDE, JOIN_CONFLICT, NO_AGENT_UAT, ON_MAIN, ON_STACKED, REBUILD_ON_MAIN, STACK_NO_ONTO, UNLISTED_BELOW, ejectedNext, mergeStateLine, nextBranch, rebuildLine, rebuildOf, rebuildStep, replaceSteps, stackAbsent, stackedLine, stackGone, stackNotBelow, stackSelf, stackSteps, standsOnReplaced, offBase, ownerOkStep });
