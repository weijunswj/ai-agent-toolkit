'use strict';

// How a merge train closes the open train pull request it replaces (toolkit-merge-train.cjs close-replaced), the
// one pull request a train step ever closes. The failure it prevents: a rebuilt train left its old pull request
// open for the owner to close by hand, and find went on treating that train as one in the queue.
//
// It closes a pull request only when all of this holds, and otherwise says why and closes nothing:
//   - the new train's manifest names it as the train that build replaced (--replaces): no other number is taken;
//   - it is an open train pull request of this repository, opened by the signed-in account, on the branch and at the
//     head that build saw, and on no train's member list, so a member is never closed;
//   - the new train pull request is another one: open, not a draft, opened by the same account, based on the default
//     branch or on an open train that is neither the old one nor stacked on it, and its live head verifies as the train
//     this manifest describes;
//   - the new head holds none of the old train's own commits: a train stacked on the old one, or on a train above it,
//     needs the old one open and replaces nothing;
//   - every member of the old train (its body's table and its branch's own boarding merges) is on the new one, in the
//     manifest and in the live body's table, at the same head or at a newer one whose review stands; one that is
//     not must have landed already, or have the reason it was left out under the manifest's "ejected".
// Judging takes a while, so it then reads both pull requests once more and closes nothing when either changed. Last, it
// comments on the old one, naming the new one and every member, and closes it.
// It never merges, and the old branch stays: deleting a branch is the owner's.

const { spawnSync } = require('node:child_process');
const { mergeTrainRows } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');

const SHA = /^[0-9a-f]{40}$/;
const BOARDED = /^Merge train: board #([1-9]\d{0,8}) at [0-9a-f]{12}$/;
const EJECTED = /^Train-Eject-PR: #([1-9]\d{0,8})$/m;
const short = sha => String(sha).slice(0, 12);

// Why the train at `head` holds commits of open train `old` ({ pr, branch, head }), so it stacks on that train or on one
// above it and replaces nothing, or null. The old train may have moved on since the new one took its commits, so its
// oldest own commit is looked for, not its head. The commits of the trains it stacks on itself (`trains`: the open
// ones) are not its own: a rebuild may stack on those too.
function stacksOn({ git, isAncestor }, cwd, { old, trains, main, head }) {
  const below = [];
  for (let base = trains.find(entry => entry.pr === old.pr)?.base; base;) {
    const under = trains.find(entry => entry.branch === base && entry.pr !== old.pr && !below.includes(entry));
    if (under) below.push(under);
    base = under?.base;
  }
  const absent = [old, ...below].find(entry => git(cwd, ['cat-file', '-e', `${entry.head}^{commit}`], { allowFail: true }).status !== 0);
  if (absent) return `#${absent.pr}'s head ${short(absent.head)} is not here: git fetch origin ${absent.branch}, then run this again`;
  const own = git(cwd, ['rev-list', '--first-parent', old.head, ...[main, ...below.map(entry => entry.head)].map(sha => `^${sha}`)]).stdout.split('\n').filter(Boolean);
  if (!own.length) return `--main holds train #${old.pr}'s head ${short(old.head)}, though that train is open: give the default branch as --main`;
  return isAncestor(cwd, own.at(-1), head) ? `this train holds the commits of train #${old.pr}, the one --replaces names, so it stacks on that train and replaces nothing: rebuild it on the default branch (build --replaces ${old.pr} with no --onto, and no "onto" in its manifest)` : null;
}

// The three GitHub calls the close takes, through `gh api` (REST).
class PullRequestCalls {
  #repository;
  #spawn;
  constructor(repository, { spawn = spawnSync } = {}) { this.#repository = repository; this.#spawn = spawn; }

  // { state, head, merged, draft, base, body } of pull request `number` now.
  read(number) { return PullRequestCalls.#facts(this.#call('GET', `pulls/${number}`)); }
  comment(number, body) { this.#call('POST', `issues/${number}/comments`, { body }); }
  close(number) { return PullRequestCalls.#facts(this.#call('PATCH', `pulls/${number}`, { state: 'closed' })); }

  static #facts(pull) { return { state: pull.state, head: pull.head?.sha, merged: pull.merged === true, draft: pull.draft === true, base: pull.base?.ref, body: pull.body }; }

  #call(method, path, body) {
    const args = ['api', '-X', method, `repos/${this.#repository}/${path}`, ...(body ? ['--input', '-'] : [])];
    const result = this.#spawn('gh', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...(body ? { input: JSON.stringify(body) } : {}) });
    if (result.error || result.status !== 0) throw new Error(`${method} ${path} did not work: ${result.error ? result.error.message : String(result.stderr || '').trim()}`);
    return JSON.parse(result.stdout);
  }
}

class TrainReplacement {
  #train;
  #calls;

  // `train`: the merge train's own steps (toolkit-merge-train.cjs), { git, isAncestor, landing, resolve, stack, stackedOn, verify }.
  // `calls`: PullRequestCalls, or a test's stand-in.
  constructor({ train, calls }) { this.#train = train; this.#calls = calls; }

  // Closes the train `manifest` replaces, now that pull request `pr` is open for it. `survey` is the finder's read
  // of the open pull requests (LandingSurvey). { ok, closed, pr, replaces, comment, problems, next }.
  run(cwd, manifest, { pr, main: mainRef, manifest: file }, survey) {
    const old = manifest.replaces;
    const answer = extra => ({ closed: null, pr, ...(old ? { replaces: old.pr } : {}), ...extra });
    const refuse = problems => answer({ ok: false, problems: ['nothing was closed', ...problems] });
    if (!old) return refuse([`${file} names no train this one replaces: only a rebuild made with build --replaces <train PR> --out <file> does, and nothing else is closed here`]);
    const problems = [...this.#oldProblems(manifest, pr, survey), ...this.#newProblems(cwd, manifest, pr, mainRef, survey)];
    if (problems.length) return refuse(problems);
    const { left, moved, problems: missing } = this.#members(cwd, manifest, pr, mainRef, file, survey);
    if (missing.length) return refuse(missing);
    const comment = this.#comment(pr, { left, moved });
    // Said once: a run that stopped after the comment does not repeat it.
    const said = survey.account.ownComments(survey.facts.comments(old.pr)).some(entry => entry.body === comment);
    const changed = [old.pr, pr].map(number => this.#changed(survey.pulls.find(entry => entry.number === number))).filter(Boolean);
    if (changed.length) return refuse(changed);
    if (!said) this.#calls.comment(old.pr, comment);
    const after = this.#calls.close(old.pr);
    if (after.state !== 'closed') return refuse([`GitHub still shows #${old.pr} ${after.state}: run this again`]);
    return answer({ ok: true, closed: old.pr, comment, next: [`train #${old.pr} is closed and train #${pr} goes on in its place; the branch ${old.branch} stays (deleting a branch is the owner's)`] });
  }

  // Why `pull`, as the survey read it, is no longer what was judged, or null.
  #changed(pull) {
    const now = this.#calls.read(pull.number);
    const rows = body => JSON.stringify(mergeTrainRows(body));
    const what = now.merged || now.state !== 'open' || now.head !== pull.head.sha ? `${now.merged ? 'merged' : now.state} at ${short(now.head)}`
      : now.base !== pull.base.ref ? `now based on ${now.base}`
        : now.draft !== (pull.draft === true) ? `now ${now.draft ? 'a draft' : 'ready for review'}`
          : rows(now.body) !== rows(pull.body) ? 'its body lists other members' : null;
    return what && `#${pull.number} changed while this ran (${what}): look at it, then run this again`;
  }

  // Why the pull request the manifest replaces is not an open train of ours, as that build saw it.
  #oldProblems({ replaces: old, ...manifest }, pr, { pulls, trains, account, branch }) {
    if (!account.known) return [`your GitHub login could not be read (${account.reason}), so whose pull request #${old.pr} is cannot be told`];
    if (old.pr === pr) return [`--pr names #${old.pr}, the train being replaced: give the new train's pull request`];
    const pull = pulls.find(entry => entry.number === old.pr);
    if (!pull) return [`#${old.pr} is not open: it landed or was closed already`];
    const open = trains.find(entry => entry.pr === old.pr);
    if (!open || !account.opened(pull)) return [`#${old.pr} is no open train pull request ${account.login} opened here`];
    const holder = trains.find(entry => (mergeTrainRows(pulls.find(other => other.number === entry.pr).body) || []).some(row => row.pr === old.pr));
    if (holder || this.#train.landing(manifest).some(member => member.pr === old.pr)) return [`#${old.pr} is a member of train #${holder ? holder.pr : pr}, and a member is never closed`];
    if (open.branch !== old.branch) return [`#${old.pr} is on ${open.branch}, not ${old.branch}, the branch the rebuild replaced`];
    if (open.head !== old.head) return [`train #${old.pr} moved from ${short(old.head)} to ${short(open.head)} since this train was built (it may have taken a joiner): rebuild from ${branch} with every pull request it holds now`];
    return [];
  }

  // Why pull request `pr` is not the open train this manifest describes.
  #newProblems(cwd, manifest, pr, mainRef, { pulls, trains, account, branch }) {
    const { git, isAncestor, resolve, stack, stackedOn, verify } = this.#train;
    const old = manifest.replaces;
    const pull = pulls.find(entry => entry.number === pr);
    if (!pull) return [`the new train pull request #${pr} is not open here: open it first`];
    if (!trains.some(entry => entry.pr === pr) || !account.opened(pull)) return [`#${pr} is no open train pull request ${account.login} opened here: give it the body from body`];
    if (pull.draft) return [`the new train pull request #${pr} is a draft: mark it ready for review first`];
    const based = `the new train pull request #${pr} is based on ${pull.base.ref}`;
    if (pull.base.ref === old.branch) return [`${based}, the branch of the train it replaces`];
    const above = stackedOn(trains, old.branch).find(entry => entry.branch === pull.base.ref);
    if (above) return [`${based}, the branch of train #${above.pr}, which stacks on the train it replaces`];
    if (pull.base.ref !== branch && !trains.some(entry => entry.pr !== pr && entry.branch === pull.base.ref)) return [`${based}, which is neither ${branch} nor the branch of an open train: change its base first (gh pr edit ${pr} --base ${branch})`];
    const head = pull.head.sha;
    if (!SHA.test(head || '') || git(cwd, ['cat-file', '-e', `${head}^{commit}`], { allowFail: true }).status !== 0) return [`#${pr}'s head ${short(head)} is not here: git fetch origin ${pull.head.ref}, then run this again`];
    // Judged from the main it holds, or a stacked one from the train below, so a main that moved on since holds nothing up.
    const main = resolve(cwd, mainRef, '--main');
    const holds = stacksOn(this.#train, cwd, { old, trains, main, head });
    if (holds) return [holds];
    const judged = stack.judged(cwd, manifest, main, head);
    const base = judged.stacked ? stack.base(cwd, judged, main, null, 'close-replaced') : isAncestor(cwd, main, head) ? main : git(cwd, ['merge-base', main, head]).stdout;
    const checked = verify(cwd, judged, { main: base, head, stackedNoBump: true });
    return checked.ok ? [] : [`#${pr} at ${short(head)} does not verify as the train this manifest describes`, ...checked.problems];
  }

  // Where each member of the old train is now: { left: [{ pr, reason }], moved: [{ pr, head }], problems }.
  #members(cwd, manifest, pr, mainRef, file, survey) {
    const { git, isAncestor, landing, resolve } = this.#train;
    const { pulls } = survey;
    const main = resolve(cwd, mainRef, '--main');
    const old = manifest.replaces;
    const bodyOf = number => pulls.find(entry => entry.number === number).body;
    // A stacked train's branch also holds the boardings of the open train below, which that train's own table lists.
    const elsewhere = new Set(survey.trains.filter(entry => ![old.pr, pr].includes(entry.pr)).flatMap(entry => mergeTrainRows(bodyOf(entry.pr)).map(row => row.pr)));
    const aboard = new Map([...this.#boarded(cwd, old, main).filter(([number]) => !elsewhere.has(number)), ...mergeTrainRows(bodyOf(old.pr)).map(row => [row.pr, row.head])]);
    const listed = new Map(mergeTrainRows(bodyOf(pr)).map(row => [row.pr, row.head]));
    const now = new Map(landing(manifest).map(member => [member.pr, member.head]));
    const out = { left: [], moved: [], problems: [] };
    for (const [number, head] of [...aboard].sort((a, b) => a[0] - b[0])) {
      const at = now.get(number);
      if (at === undefined) {
        const row = (manifest.ejected || []).find(entry => entry.pr === number);
        const reason = isAncestor(cwd, head, main) ? 'already on the default branch' : String(row?.reason || '').replace(/\s+/g, ' ').trim();
        if (reason) out.left.push({ pr: number, reason });
        else out.problems.push(`#${number} is on train #${old.pr} but not on #${pr}, and nothing says why: board it, or add { "pr": ${number}, "head": "${head}", "reason": "<why it was left out>" } to "ejected" in ${file} and update #${pr}'s body from body`);
        continue;
      }
      if (listed.get(number) !== at) { out.problems.push(`#${pr}'s body does not list #${number} at ${short(at)}, where this train boarded it: update its body from body`); continue; }
      const problem = at === head ? null : this.#newerProblem(cwd, number, head, at, survey);
      if (problem) out.problems.push(problem);
      else out.moved.push({ pr: number, head: at });
    }
    return out;
  }

  // The pull requests the old train's own branch boarded and did not eject, as [pr, head].
  #boarded(cwd, old, main) {
    const { git } = this.#train;
    const boarded = new Map();
    const log = git(cwd, ['log', '--first-parent', '--reverse', '--format=%x1e%P%x00%s%x00%B', `${main}..${old.head}`]).stdout;
    for (const record of log.split('\x1e').filter(Boolean)) {
      const [parents, subject, message = ''] = record.split('\0');
      const [, second] = parents.trim().split(' ');
      const board = second && BOARDED.exec(subject);
      const left = EJECTED.exec(message.replace(/\r/g, ''));
      if (board) boarded.set(Number(board[1]), second);
      else if (left) boarded.delete(Number(left[1]));
    }
    return [...boarded];
  }

  // Why member `number` at `at`, which the old train held at `head`, is not a newer reviewed head of it, or null.
  #newerProblem(cwd, number, head, at, survey) {
    if (!this.#train.isAncestor(cwd, head, at)) return `#${number} boarded at ${short(at)}, which does not hold ${short(head)}, its reviewed head on the old train: it is not a newer head of the same work`;
    const pull = survey.pulls.find(entry => entry.number === number);
    if (!pull || pull.head?.sha !== at) return `#${number} boarded at ${short(at)}, which is not its open pull request's head now: its review there cannot be read`;
    const why = survey.reviewProblem(pull);
    return why ? `#${number} boarded at ${short(at)}, newer than ${short(head)} on the old train, and no review stands there: ${why}` : null;
  }

  #comment(pr, { left, moved }) {
    return [`Replaced by train #${pr}, which was built again from this one, so this train pull request is closed. Nothing is merged here, and its branch stays.`, '',
      ...(moved.length ? [`On train #${pr}: ${moved.map(entry => `#${entry.pr} at ${short(entry.head)}`).join(', ')}.`] : []),
      ...(left.length ? [`Left out: ${left.map(entry => `#${entry.pr} (${entry.reason.slice(0, 200)})`).join(', ')}.`] : [])].join('\n');
  }
}

module.exports = { PullRequestCalls, stacksOn, TrainReplacement };
