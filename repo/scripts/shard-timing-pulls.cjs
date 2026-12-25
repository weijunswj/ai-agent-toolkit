'use strict';

// The shard timing refresh's pull requests on GitHub (refresh-shard-timings.cjs --open-pr): which are
// open, what the run may do with each, and closing the ones a fresh one replaces.
//
// The run replaces only its own pull request, and only once GitHub says it conflicts with main. Own means
// this run's account opened it from this repository, on the run's branch name, and it still holds the one
// commit and the one file the run put there, with the title and text the run gave it. Anything else, and
// one aboard an open merge train, is left alone with its reason. GitHub works out whether a pull request
// can merge after the first question, so no answer yet is asked again for a while, and still none after
// that is never read as a conflict.

const { mergeTrainMembers } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');

const REFRESH_BRANCH_PREFIX = 'toolkit/shard-timings-';
// The branch name whole: the measured run's short commit, then a number from the second pull request for
// that run on. landing-route.cjs AUTOMATION_BRANCHES knows it by the same pattern.
const REFRESH_BRANCH = /^toolkit\/shard-timings-[0-9a-f]{7}(?:-[1-9][0-9]*)?$/;
const TITLE = 'Refresh test shard timings';
const LIST_LIMIT = 1000;
// The heading of a merge train's body; mergeTrainMembers reads its table, and gives null when it cannot.
const TRAIN_HEADING = /^## Merge train[ \t]*$/m;
const MERGE_WAITS = 7;
const MERGE_WAIT_SECONDS = 15;
const PULL_QUERY = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){'
  + 'number state title isDraft isCrossRepository mergeable baseRefName headRefName headRefOid lastEditedAt author{__typename login} editor{__typename login} '
  + 'commits(first:1){totalCount nodes{commit{author{user{login}} committer{user{login}}}}} files(first:1){totalCount nodes{path}}}}}';

// GitHub names one App `x` as a bot who opens a pull request and `x[bot]` as a commit's user.
function loginOf(actor) {
  if (!actor || typeof actor.login !== 'string') return null;
  const login = actor.login.toLowerCase();
  return actor.__typename === 'Bot' && !login.endsWith('[bot]') ? `${login}[bot]` : login;
}

class ShardTimingPulls {
  // gh(args, { write }) runs one gh command and returns its output, or throws; `write` uses the
  // publishing sign-in. account() is the login this run opens pull requests with, or null when it cannot
  // tell. wait(seconds) blocks. `base` is the branch refreshes target, `file` the one file they change.
  constructor({ gh, account, wait, base, file }) {
    Object.assign(this, { gh, account, wait, base, file });
    this.waitsLeft = MERGE_WAITS;
  }

  // Every open pull request on a refresh branch, whatever it targets, with the merge trains' members
  // read from the same list. A list that may be cut short is refused: a hidden one would get a twin.
  open() {
    const all = JSON.parse(this.gh(['pr', 'list', '--state', 'open', '--limit', String(LIST_LIMIT), '--json', 'number,headRefName,createdAt,isCrossRepository,body']));
    if (all.length >= LIST_LIMIT) throw new Error(`${LIST_LIMIT} or more pull requests are open, so an open shard timing one could be missed`);
    const trains = all.filter(pull => !pull.isCrossRepository && TRAIN_HEADING.test(pull.body)).map(pull => ({ number: pull.number, members: mergeTrainMembers(pull.body) }));
    const aboard = (number) => {
      const train = trains.find(entry => entry.members?.includes(number)) || trains.find(entry => !entry.members);
      return train ? (train.members ? `it is aboard merge train #${train.number}` : `the member list of merge train #${train.number} cannot be read, so it may be aboard`) : null;
    };
    return all.filter(pull => String(pull.headRefName).startsWith(REFRESH_BRANCH_PREFIX)).map(({ number, createdAt }) => ({ number, createdAt, aboard: aboard(number) }));
  }

  // What the run may do with one open pull request: 'conflict' (its own, to replace), 'merges' (its own,
  // still fine), 'unknown' (its own, no answer from GitHub yet) or 'left' (not the run's to touch).
  look({ number, createdAt, aboard }) {
    for (;;) {
      const pull = JSON.parse(this.gh(['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-F', `number=${number}`, '-f', `query=${PULL_QUERY}`]))?.data?.repository?.pullRequest;
      if (!pull || pull.number !== number) throw new Error(`GitHub gave no readable answer for pull request #${number}`);
      const found = { number, createdAt, head: pull.headRefOid };
      const why = aboard || this.notOwn(pull);
      if (why) return { ...found, verdict: 'left', why: `${why}${pull.state === 'OPEN' && pull.mergeable === 'CONFLICTING' ? `; it conflicts with ${this.base}, so merge or close it by hand` : ''}` };
      if (pull.mergeable === 'CONFLICTING') return { ...found, verdict: 'conflict', why: `it conflicts with ${this.base}` };
      if (pull.mergeable === 'MERGEABLE') return { ...found, verdict: 'merges', why: 'it can still merge' };
      if (this.waitsLeft <= 0) return { ...found, verdict: 'unknown', why: 'GitHub has not said yet whether it can merge, so nothing was changed; the next run asks again' };
      this.waitsLeft -= 1;
      this.wait(MERGE_WAIT_SECONDS);
    }
  }

  // Why an open pull request is not, or no longer, just what this run's account opened; null when it is.
  notOwn(pull) {
    const me = this.me === undefined ? (this.me = loginOf({ login: this.account() })) : this.me;
    if (pull.state !== 'OPEN') return 'it is no longer open';
    if (!me) return 'this run cannot tell which account it opens pull requests with';
    if (pull.isCrossRepository !== false) return 'its branch is in another repository';
    if (loginOf(pull.author) !== me) return `${loginOf(pull.author) || 'an unknown account'} opened it, not this run's account`;
    if (!REFRESH_BRANCH.test(pull.headRefName)) return 'its branch name is not one this run makes';
    if (pull.baseRefName !== this.base) return `it targets ${pull.baseRefName}, not ${this.base}`;
    if (pull.isDraft !== false) return 'somebody made it a draft';
    if (pull.title !== TITLE || (pull.lastEditedAt && loginOf(pull.editor) !== me)) return 'somebody edited its title or text';
    const commit = pull.commits?.nodes?.[0]?.commit;
    if (pull.commits?.totalCount !== 1 || [commit?.author, commit?.committer].some(person => loginOf(person?.user) !== me)) return 'somebody else changed its commits';
    if (pull.files?.totalCount !== 1 || pull.files.nodes?.[0]?.path !== this.file) return `it changes more than ${this.file}`;
    return null;
  }

  // Whether the open refresh pull requests are still exactly `before` (all conflicts, or none at all),
  // asked again right before anything is published.
  still(before) {
    const now = this.open();
    return now.length === before.length && now.every(pull => {
      const old = before.find(entry => entry.number === pull.number);
      if (!old) return false;
      const { verdict, head } = this.look(pull);
      return verdict === 'conflict' && head === old.head;
    });
  }

  // Whether a branch of this repository ever had a pull request.
  hadPull(branch) {
    return JSON.parse(this.gh(['pr', 'list', '--state', 'all', '--head', branch, '--limit', String(LIST_LIMIT), '--json', 'number,isCrossRepository'])).some(pull => !pull.isCrossRepository);
  }

  close(number, next) {
    this.gh(['pr', 'close', String(number), '--comment', [
      `Closed without merging: \`${this.file}\` changed on ${this.base} after this was made, so it can no longer merge.`,
      '',
      `${next} Nothing is lost: this one held only generated test times. Its branch is left in place.`,
    ].join('\n')], { write: true });
  }
}

module.exports = Object.freeze({ MERGE_WAITS, REFRESH_BRANCH, REFRESH_BRANCH_PREFIX, ShardTimingPulls, TITLE });
