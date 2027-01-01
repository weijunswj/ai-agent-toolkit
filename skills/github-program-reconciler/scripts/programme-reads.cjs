'use strict';

// The GitHub reads of a programme, each as [method, path, body], in one place. The failure it prevents: a read started
// ahead (programme-joined-reads.cjs) that is not letter for letter the one its reader asks for would answer nobody, so a
// reader and whoever starts its read early take the request from here.

const { ProgrammeError } = require('./resolve-executable.cjs');

// A task's comments, in the form ProgrammeGraphReader.taskFacts reads.
const TASK_COMMENTS = 'pageInfo { hasPreviousPage startCursor } nodes { fullDatabaseId author { login __typename } authorAssociation body createdAt updatedAt }';
const TASK_FACTS = 'number fullDatabaseId state stateReason title body createdAt updatedAt closedAt parent { number repository { nameWithOwner } } issueDependenciesSummary { totalBlockedBy } subIssuesSummary { total completed }';

const githubReads = Object.freeze({
  user: () => ['GET', 'user'],
  repository: slug => ['GET', `repos/${slug}`],
  issue: (slug, number) => ['GET', `repos/${slug}/issues/${number}`],
  // By update time, so a newly closed old pull request cannot fall behind a watermark.
  pulls: (slug, status, page = 1) => ['GET', `repos/${slug}/pulls?state=${status}&per_page=100&sort=updated&direction=desc&page=${page}`],
  // One pull request, and those GitHub lists for a commit.
  pull: (slug, number) => ['GET', `repos/${slug}/pulls/${number}`],
  commitPulls: (slug, sha) => ['GET', `repos/${slug}/commits/${sha}/pulls?per_page=100`],
  // The issue, comments and blockers of several tasks, as t<number> each (ProgrammeGraphReader.taskFacts).
  taskFacts: (slug, numbers) => {
    const [owner, name] = slug.split('/');
    const fields = numbers.map(number => `t${number}: issue(number:${number}) { ${TASK_FACTS} comments(last:100) { totalCount ${TASK_COMMENTS} } blockedBy(first:100) { totalCount nodes { number } } }`).join('\n');
    return ['POST', 'graphql', { query: `query taskFacts($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields}}}`, variables: { owner, name } }];
  },
  // The hundred comments of one task before the cursor `before`.
  earlierComments: (slug, number, before) => {
    const [owner, name] = slug.split('/');
    return ['POST', 'graphql', { query: `query taskFacts($owner:String!,$name:String!,$number:Int!,$before:String!){repository(owner:$owner,name:$name){issue(number:$number){comments(last:100,before:$before){${TASK_COMMENTS}}}}}`, variables: { owner, name, number, before } }];
  },
});

// The reads of one state store (programme-state.cjs StateStore), which gives its paths.
class StoreReads {
  #store;

  constructor(store) { this.#store = store; }

  get #place() { return this.#store.store; }

  repository() { return githubReads.repository(this.#place.repository); }
  branch() { return ['GET', `repos/${this.#place.repository}/branches/${encodeURIComponent(this.#place.branch)}`]; }
  path(docPath, ref = null) { return ['GET', `${this.#store.encodedContents(docPath)}?ref=${encodeURIComponent(ref || this.#place.branch)}`]; }

  // The state folder at commit `ref`, with the file `extra` of it.
  tree(ref, extra = null) {
    const dir = this.#place.path.replace(/\/$/, '');
    const [owner, name] = this.#place.repository.split('/');
    return ['POST', 'graphql', {
      query: `query stateSnapshot($owner:String!,$name:String!,$directory:String!${extra ? ',$extra:String!' : ''}){repository(owner:$owner,name:$name){snapshot:object(expression:$directory){... on Tree{entries{name oid type object{... on Blob{text isTruncated}}}}}${extra ? ' extra:object(expression:$extra){... on Blob{oid text isTruncated}}' : ''}}}`,
      variables: { owner, name, directory: `${ref}:${dir}`, ...(extra ? { extra: `${ref}:${dir}/${extra}` } : {}) },
    }];
  }

  // The journal folders of `issues` in one request, as j0, j1 and so on.
  journalFolders(issues) {
    const [owner, name] = this.#place.repository.split('/');
    const variables = { owner, name };
    issues.forEach((issue, index) => { variables[`e${index}`] = `${this.#place.branch}:${this.#store.journalDir(issue)}`; });
    const fields = issues.map((issue, index) => `j${index}:object(expression:$e${index}){... on Tree{entries{name type object{... on Blob{text isTruncated}}}}}`).join(' ');
    return ['POST', 'graphql', {
      query: `query journalTimes($owner:String!,$name:String!,${issues.map((issue, index) => `$e${index}:String!`).join(',')}){repository(owner:$owner,name:$name){${fields}}}`,
      variables,
    }];
  }

  // What each of the store's own steps reads, as a list, for a caller to make ahead.
  toVerify() { return [this.repository(), this.branch()]; }
  toRead(kind, number) { return [this.path(this.#store.docPath(kind, number))]; }
  toListJournals(issue) { return [this.path(this.#store.journalDir(issue))]; }
  toReadJournals(issues) { return [this.journalFolders(issues)]; }
  toSnapshot() { return [this.branch()]; }
}

// What a store on a public branch (BranchStateStore) can have started ahead: its private store's reads. Its documents are
// joined from the branch, a checkpoint and a sidecar, so none of them.
class PrivateReads extends StoreReads {
  toRead() { return []; }
  toSnapshot() { return []; }
}

// ---- what an answer says when it is no whole one ----

function ghFailure(response, what) {
  return new ProgrammeError('GH_FAILED', `${what} failed (${response.status === 200 ? 'an incomplete answer' : response.status}): ${response.json?.message || 'no message'}`, { status: response.status });
}

// An answer with status 200 that does not hold what GitHub always gives there, as when it was cut off on its way: a failed read.
const notWhole = (what, thing, times = '') => new ProgrammeError('GH_FAILED', `Reading ${what} failed: GitHub's answer came back incomplete${times}. That says nothing of ${thing} itself: run the same command again.`);

// The Contents API gives no text for a file over this many bytes, but its blob id.
const CONTENTS_TEXT_LIMIT = 1024 * 1024;

// One stored file as GitHub answers it (`ask` sends the read): { status, sha, text }, all but `status` null when there is none, and
// `text` null where GitHub leaves it out for the file's size. An answer that is not whole, as when it was cut off on its way (it is then
// no JSON), tells nothing of the file: it is asked for once more, and then the read failed (#2366 row 150).
function storedFile(ask, what) {
  for (let again = false; ; again = true) {
    const response = ask(), { status, json } = response;
    if (status === 404) return { status, sha: null, text: null };
    if (status !== 200) throw ghFailure(response, `Reading ${what}`);
    const bytes = json?.encoding === 'base64' && typeof json.content === 'string' ? Buffer.from(json.content, 'base64') : null;
    const whole = bytes ? bytes.length === json.size : json?.size > CONTENTS_TEXT_LIMIT;
    if (whole) return { status, sha: json.sha ?? null, text: bytes && bytes.toString('utf8') };
    if (again) throw notWhole(what, 'the file', ' twice');
  }
}

module.exports = Object.freeze({ githubReads, StoreReads, PrivateReads, ghFailure, notWhole, storedFile });
