'use strict';

// Whose pull requests a controller acts on: one controller per GitHub account (INT-TK421-1674). A pull
// request is ours when the account the controller runs as opened it, and a comment counts for us only
// when that account wrote it. Another account's pull request is only named: never boarded, joined,
// stacked onto or landed, it holds no build of ours, and its own comments (G2 verdicts, `Ejected:`
// lines) decide nothing for ours. The failure this prevents: a teammate's ready pull request, with a PASS from any account that can write, boarding
// our train and landing with no card.
//
// It reads no binding or store, only the account's login and GitHub's own author fields (a REST pull
// request's `user.login`, the programme graph's `author`, a comment's `user.login` or GraphQL
// `author.login`), so it works whether or not the other accounts run Toolkit, and repositories without
// governance can use it too. Commit authors, branch names and head repositories never decide: any
// account can push to a branch, and every collaborator's head repository is this one.
//
// An account whose login could not be read is unknown, and every caller fails closed: nothing boards,
// joins or lands, every open task pull request counts toward the cap, and no comment counts. `reason`
// says why, for the caller's message.

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

class OwnAccount {
  #login;
  #reason;
  #late;

  constructor(login, reason, late = false) {
    this.#login = login;
    this.#reason = reason;
    this.#late = late;
    Object.freeze(this);
  }

  // The account for `login`; unknown when it is not a GitHub user login (an App's `name[bot]` is not).
  static of(login, source = 'the signed-in GitHub login') {
    const text = typeof login === 'string' ? login.trim() : '';
    return LOGIN.test(text) ? new OwnAccount(text, null) : OwnAccount.unread(`${source} is not a GitHub user login`);
  }

  static unread(reason) { return new OwnAccount(null, String(reason || 'the signed-in GitHub login could not be read')); }
  // The read of it was stopped at a time limit, or had no time to start.
  static outOfTime() { return new OwnAccount(null, 'Toolkit ran out of its own time before reading it', true); }

  get known() { return this.#login !== null; }
  get login() { return this.#login; }
  get reason() { return this.#reason; }
  get late() { return this.#late; }

  // GitHub logins are case-insensitive.
  owns(login) { return this.known && typeof login === 'string' && login.toLowerCase() === this.#login.toLowerCase(); }
  opened(pr) { return this.owns(openerOf(pr)); }
  wrote(comment) { return this.owns(commentAuthor(comment)); }
  // Whether this controller acts on pull request `pr`: one its account opened, or one a bot opened (a
  // GitHub App's automation, such as a shard-timing refresh or a dependency update, is no other
  // controller's work, so it is handled as it always was). None while the account is unknown.
  actsOn(pr) { return this.known && (this.opened(pr) || botOpened(pr)); }
  // Which tasks pull request `pr` may claim in a programme: 'all' when this controller acts on it,
  // 'none' for another account's, and while the account is unknown 'recorded' for a person's (only the
  // tasks that already record it, so an unread login adds no claim and drops none) or 'all' for a bot's,
  // which is no other controller's work whoever is signed in.
  claims(pr) {
    if (this.known) return this.actsOn(pr) ? 'all' : 'none';
    return botOpened(pr) ? 'all' : 'recorded';
  }
  // The comments this account wrote; none while it is unknown. A bot's comment never counts.
  ownComments(comments) { return (Array.isArray(comments) ? comments : []).filter(comment => this.wrote(comment)); }

  // Why pull request `pr` is left alone, or null when this controller acts on it (actsOn).
  leftAlone(pr) {
    if (!this.known) return `your GitHub login could not be read (${this.#reason}), so no pull request boards, joins or lands: sign in with gh, then run it again`;
    if (this.actsOn(pr)) return null;
    const who = openerOf(pr);
    return `opened by ${who || 'an account GitHub did not name'}, not ${this.#login}: another account's pull request is left alone (one controller per GitHub account)`;
  }
}

// Who opened a pull request: REST `user.login`, or `author` as the programme graph reads it.
function openerOf(pr) {
  const login = pr?.user?.login ?? pr?.author?.login ?? pr?.author;
  return typeof login === 'string' && login ? login : null;
}

// Why pull requests `prs` may not board a merge train (`what` names them: 'train', or '' for members),
// from the open list `pulls` (REST shape): each open one another account opened, or, while any is open,
// the signed-in login unread. `readAccount()` is called only when one is open, so a train whose members
// are not on the open list reads nothing more. [] when all may board.
function aboardProblems(pulls, prs, readAccount, what = '') {
  const listed = [...new Set(prs)].map(pr => pulls.find(pull => pull && pull.number === pr)).filter(Boolean);
  if (!listed.length) return [];
  const account = readAccount();
  if (!account.known) return [`your GitHub login could not be read (${account.reason}), so no train boards, joins or lands its open pull requests: sign in with gh, then run it again`];
  return listed.filter(pull => !account.actsOn(pull)).map(pull => `${what ? `${what} ` : ''}#${pull.number} was opened by ${openerOf(pull) || 'an account GitHub did not name'}, not ${account.login}: another account's pull request never boards a train of ours, and its train is never joined or stacked onto (one controller per GitHub account)`);
}

// Whether a bot opened the pull request: REST `user.type` Bot, or a login GitHub gives only to Apps
// (`name[bot]`, or `app/name` as gh prints it).
function botOpened(pr) {
  if (pr?.user?.type === 'Bot') return true;
  return /(?:\[bot\]$|^app\/)/i.test(openerOf(pr) || '');
}

// Who wrote a comment: REST `user.login`, or GraphQL `author.login`.
function commentAuthor(comment) {
  const login = comment?.user?.login ?? comment?.author?.login;
  return typeof login === 'string' && login ? login : null;
}

// The signed-in account through `gh api user` (the merge train's find, build and join; catchup adds no member, so it reads none). A read
// that fails, or an answer that is no user login, is unknown.
function readSignedIn({ run, ghPath = 'gh' } = {}) {
  const spawn = run || require('node:child_process').spawnSync;
  let result;
  try { result = spawn(ghPath, ['api', 'user', '--jq', '.login'], { encoding: 'utf8', windowsHide: true, timeout: 30000 }); } catch { result = null; }
  if (result?.error?.code === 'ETIMEDOUT') return OwnAccount.outOfTime();
  if (!result || result.error || result.status !== 0) return OwnAccount.unread('`gh api user` did not answer');
  return OwnAccount.of(String(result.stdout || '').trim());
}

// The account a GitHub transport's `GET user` answer names (programme-state.cjs GitHubTransport request):
// unknown when it is not a 200 naming a user login.
function accountOfUser(response) {
  return response?.status === 200 ? OwnAccount.of(response.json?.login) : OwnAccount.unread(`reading the signed-in user failed (${response?.status || 'no answer'})`);
}

// The signed-in account through `transport` (the merge hold's task auto-merge): a read that throws, gh
// signed out included, is unknown, and the reason names it. `timeoutMs` bounds the read to the caller's
// time left, as every other read in the hold is.
function signedInThrough(transport, { timeoutMs } = {}) {
  let response;
  try { response = transport.request('GET', 'user', undefined, timeoutMs ? { timeoutMs } : undefined); } catch (error) { return error?.details?.timed_out ? OwnAccount.outOfTime() : OwnAccount.unread(`reading the signed-in user failed: ${error?.message || 'gh did not answer'}`); }
  return accountOfUser(response);
}

// Whether pull request `pr` may claim a task for `account` (OwnAccount claims): one that account or
// a bot opened, never another account's. While the login is unread (the cloud sweep of an organisation's
// repository, or a local read that failed) a person's pull request keeps only a claim already on record
// (`recorded`: the task tracks it or lists it in its PR history), so an unread login adds no claim and
// drops none (PR 2058 G2 L1). No account given: every pull request claims.
function claimsFor(account, pr, recorded = false) {
  const scope = account ? account.claims(pr) : 'all';
  return scope === 'all' || (scope === 'recorded' && recorded === true);
}

// The pull requests in `listed` closed after the closed-list `watermark` that `account` could not judge:
// while the login is unread, a person's (claims 'recorded') that `settled(pr)` does not already place (a
// task's claim on record, a train, an excluded bot). Each keeps the watermark, since past it the closed
// list never shows it again and no later pass could raise its PR_WITHOUT_TASK; the pass that keeps it
// raises PR_SCAN_HELD. [] with no watermark or no account, and always [] once the login is read.
function unjudgedCloses(account, listed, watermark, settled) {
  if (!watermark || !account) return [];
  return listed.filter(pr => pr.state !== 'OPEN' && pr.closed_at && Date.parse(pr.closed_at) > Date.parse(watermark)
    && account.claims(pr) === 'recorded' && !settled(pr));
}

// Whether task `issue`'s stored document (`docOf(issue)`) already records pull request `number`, as
// its tracked PR or in its PR history: the claims an unread login keeps (claimsFor).
function recordedOn(docOf) {
  return (issue, number) => {
    const doc = docOf(issue);
    return Boolean(doc) && (doc.pr?.number === number || (doc.prs || []).some(pr => pr.number === number));
  };
}

// The open-PR row (programme-state.cjs openPrRows) of a pull request `account` claims nothing of: another
// account's (`scope` 'none': `elsewhere`, only named), or a person's that no task owns while the login is
// unread (`scope` 'recorded': `held`, its open finding kept as it stands).
function unclaimedRow(where, pr, account, scope) {
  const opener = pr.author || 'an account GitHub did not name';
  const row = { where, number: pr.number, title: pr.title || '', draft: pr.draft === true, opened_at: pr.created_at || null, task: null };
  const facts = { red: false, failing: [], code: null, head: null };
  if (scope === 'none') {
    return { ...row, elsewhere: true, owner: `another account (${pr.author || 'not named'})`,
      next: `left alone: opened by ${opener}, not ${account.login} (one controller per GitHub account)`, ...facts };
  }
  return { ...row, held: true, owner: `not known (opened by ${opener})`,
    next: `held: your GitHub login could not be read (${account.reason}), so whose pull request this is was not judged`, ...facts };
}

module.exports = { OwnAccount, aboardProblems, accountOfUser, botOpened, claimsFor, commentAuthor, openerOf, readSignedIn, recordedOn, signedInThrough, unclaimedRow, unjudgedCloses };
