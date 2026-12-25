'use strict';

// Whether the account that wrote a comment can write to the repository: the one answer every reader of records
// takes (G2 verdicts, decisions, rows records, owner test results, train lines), whoever reads it.
//
// GitHub gives one comment two author associations: a login that can see an organisation's private members reads
// MEMBER, any other login (the cloud sweep's App) reads CONTRIBUTOR or NONE. So:
//   - OWNER, MEMBER and COLLABORATOR count, with no read;
//   - a bot, a deleted account, an organisation and an imported placeholder never count, with no read;
//   - any other account is settled by its repository permission: admin or write counts, read or none does not. It is
//     asked once per account, and only when a reader holds a record by it: match the record first, ask who wrote it last;
//   - a permission that could not be read is neither. `writes` then throws WriterUnread, so the caller decides nothing
//     from that record and says so; it is never a "cannot write here".
// The permission is the account's now, not when the comment was written, as the association is. Whoever edits a comment,
// its author's account decides; each reader keeps its own rule for an edited record.
//
// `WriterStanding.bind` ties the comments a pass read to the one reader that can ask (injected as `ask`). A comment nobody
// bound whose association does not settle it reads as unread, so a read left out shows instead of dropping a record.

const { ProgrammeError } = require('./resolve-executable.cjs');

const WRITERS = Object.freeze(['OWNER', 'MEMBER', 'COLLABORATOR']);
const NEVER = Object.freeze(['Bot', 'Mannequin', 'Organization']);
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const PERMISSIONS = Object.freeze({ admin: 'writer', write: 'writer', read: 'other', none: 'other' });

// Why a sweep did not ask: its own reads and page writes come first (programme-sweep.cjs takeExtra).
const OVER_PLAN = 'this pass had no requests or time to spare for it';
// What to do about a permission that could not be read.
const TRY = 'run it again, and if it stays, check that the login used can push here, or that the GitHub App used may read the repository\'s metadata';

// Which reader asks for a comment, by its author object: kept beside the comment, never in it, so no cache stores it.
const readers = new WeakMap();

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const authorOf = comment => (comment.user === undefined ? comment.author : comment.user);
const associationOf = comment => comment.author_association || comment.authorAssociation;

// A GraphQL `author { login __typename }` as the REST list names it: an app with its [bot], a deleted account as ghost.
// Undefined for an author the answer left out: that was not read, which is not a deleted account.
function userOf(author) {
  if (author === undefined) return undefined;
  if (!author) return { login: 'ghost', type: 'User' };
  return author.__typename === 'Bot' ? { login: `${String(author.login).replace(/\[bot\]$/, '')}[bot]`, type: 'Bot' } : { login: author.login, type: author.__typename || 'User' };
}

class WriterUnread extends ProgrammeError {
  constructor(comment, why) {
    const link = comment.html_url || comment.url || (comment.id ? `comment ${comment.id}` : null);
    super('WRITER_UNREAD', `Whether the author of ${link || 'a comment that holds a record'} can write to this repository could not be read (${why}), so that record was neither counted nor refused. `
      + `${TRY[0].toUpperCase()}${TRY.slice(1)}.`);
  }
}

class WriterStanding {
  #ask;
  #stops;
  #answers = new Map();

  // `ask(login)` answers GET /repos/<repository>/collaborators/<login>/permission as { status, json }, or { why } when
  // it could not be asked. An error it throws reads as unread, unless `stops(error)`: that one ends the whole pass.
  constructor({ ask, stops = () => false }) {
    this.#ask = ask;
    this.#stops = stops;
  }

  // The reader through a GitHub transport's `request(method, path)`. An error with a code in `ends`, or with none, ends
  // the pass. A transport with a budget (`takeExtra`) is asked first: past it the account is unread, and the pass goes on.
  static through(transport, repository, ends) {
    const ask = login => (transport.takeExtra?.() === false ? { why: OVER_PLAN } : transport.request('GET', `repos/${repository}/collaborators/${login}/permission`));
    return new WriterStanding({ ask, stops: error => !error.code || ends.includes(error.code) });
  }

  // The same comments, their authors asked for through this reader from here on.
  bind(comments) {
    for (const comment of Array.isArray(comments) ? comments : []) {
      const author = comment && authorOf(comment);
      if (author && typeof author === 'object') readers.set(author, this);
    }
    return comments;
  }

  // What this reader could not find out, as one line for a report, or null.
  unreadText() {
    const why = [...this.#answers.values()].filter(answer => answer.standing === 'unread').map(answer => answer.why);
    return why.length ? `whether ${why.length} account(s) can write here could not be read (${[...new Set(why)].join('; ')}), so their records were neither counted nor refused: ${TRY}` : null;
  }

  // The answer for one author: { standing: 'writer' | 'other' | 'unread', why? }.
  of(author) {
    const key = author.login.toLowerCase();
    if (!this.#answers.has(key)) this.#answers.set(key, this.#read(author.login));
    const { user, ...answer } = this.#answers.get(key);
    // A login that changed hands is another account: the id decides where both sides give one.
    const other = user && (author.id && user.id ? author.id !== user.id : !same(user.login, author.login));
    return other ? { standing: 'unread', why: 'GitHub answered for another account' } : answer;
  }

  #read(login) {
    let answer;
    try { answer = this.#ask(login); } catch (error) {
      if (this.#stops(error)) throw error;
      return { standing: 'unread', why: error?.code ? `the read stopped: ${error.code}` : 'the read stopped' };
    }
    if (answer?.why) return { standing: 'unread', why: answer.why };
    const { permission, user } = answer?.json || {};
    if (answer?.status === 404 && /is not a user$/.test(String(answer.json?.message || ''))) return { standing: 'other' };
    if (answer?.status !== 200) return { standing: 'unread', why: `GitHub answered ${answer?.status || 'nothing'}` };
    if (!Object.hasOwn(PERMISSIONS, permission) || typeof user?.login !== 'string') return { standing: 'unread', why: 'GitHub\'s answer names no permission this Toolkit knows' };
    return { standing: PERMISSIONS[permission], user };
  }

  // What a comment's author reads as: { standing, why? }.
  static read(comment) {
    const author = authorOf(comment);
    const login = author?.login;
    if (author === null || (author && (!login || same(login, 'ghost'))) || NEVER.includes(author?.type || author?.__typename) || /\[bot\]$/i.test(login || '')) return { standing: 'other' };
    if (WRITERS.includes(associationOf(comment))) return { standing: 'writer' };
    const reader = author && readers.get(author);
    if (!reader || !LOGIN.test(login)) return { standing: 'unread', why: 'nothing here could ask GitHub for its author\'s permission' };
    return reader.of(author);
  }
}

// 'writer', 'other' or 'unread'.
const standing = comment => WriterStanding.read(comment).standing;

// Whether the comment's author can write here; WriterUnread when that could not be read.
function writes(comment) {
  const answer = WriterStanding.read(comment);
  if (answer.standing === 'unread') throw new WriterUnread(comment, answer.why);
  return answer.standing === 'writer';
}

// The comments that `holds` finds a record in and whose author can write here.
const counted = (comments, holds) => (Array.isArray(comments) ? comments : []).filter(comment => comment && holds(comment) && writes(comment));

// The last of `entries` ([{ comment }], oldest first) whose author can write here, or null: an author no later record
// needs is not asked for.
const lastCounted = entries => entries.findLast(({ comment }) => writes(comment)) || null;

// The first of `comments` whose author can write here, or null. With none that can and one that could not be read, that
// is thrown, so it is never said that nobody who counts wrote one.
function firstCounted(comments) {
  let unread = null;
  for (const comment of comments) {
    try { if (writes(comment)) return comment; } catch (error) { if (error.code !== 'WRITER_UNREAD') throw error; unread ||= error; }
  }
  if (unread) throw unread;
  return null;
}

// What `read` gives, or `otherwise` when a record's author could not be read, so the caller decides nothing from it.
function unlessUnread(read, otherwise = null) {
  try { return read(); } catch (error) { if (error.code !== 'WRITER_UNREAD') throw error; return otherwise; }
}

module.exports = Object.freeze({ WRITERS, WriterStanding, WriterUnread, counted, firstCounted, lastCounted, standing, unlessUnread, userOf, writes });
