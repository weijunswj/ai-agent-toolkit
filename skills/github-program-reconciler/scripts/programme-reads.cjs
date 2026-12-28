'use strict';

// The GitHub reads of a programme, each as [method, path, body], in one place. The failure it prevents: a read started
// ahead (programme-side-calls.cjs) that is not letter for letter the one its reader asks for would answer nobody, so a
// reader and whoever starts its read early take the request from here.

const SHA = /^[0-9a-f]{40}$/;

const githubReads = Object.freeze({
  user: () => ['GET', 'user'],
  repository: slug => ['GET', `repos/${slug}`],
  issue: (slug, number) => ['GET', `repos/${slug}/issues/${number}`],
  // By update time, so a newly closed old pull request cannot fall behind a watermark.
  pulls: (slug, status, page = 1) => ['GET', `repos/${slug}/pulls?state=${status}&per_page=100&sort=updated&direction=desc&page=${page}`],
});

// The reads of one state store (programme-state.cjs StateStore), which gives its paths.
class StoreReads {
  #store;
  // The commit the branch was last seen at, null before.
  #head = null;

  constructor(store) { this.#store = store; }

  get #place() { return this.#store.store; }

  repository() { return githubReads.repository(this.#place.repository); }
  branch() { return ['GET', `repos/${this.#place.repository}/branches/${encodeURIComponent(this.#place.branch)}`]; }
  sawBranch(answer) { const sha = answer.json?.commit?.sha; this.#head = SHA.test(sha) ? sha : null; }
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

  // What each of the store's own steps reads, as a list, for a caller to start ahead.
  toVerify() { return [this.repository(), this.branch()]; }
  toRead(kind, number) { return [this.path(this.#store.docPath(kind, number))]; }
  toListJournals(issue) { return [this.path(this.#store.journalDir(issue))]; }
  toReadJournals(issues) { return [this.journalFolders(issues)]; }
  // The whole board at the commit the branch was last seen at. When the branch moved since, the snapshot asks for another
  // commit and that answer is never taken.
  toSnapshot() { return [this.branch(), ...(this.#head ? [this.tree(this.#head)] : [])]; }
}

// What a store on a public branch (BranchStateStore) can have started ahead: its private store's reads. Its documents are
// joined from the branch, a checkpoint and a sidecar, so none of them.
class PrivateReads extends StoreReads {
  toRead() { return []; }
  toSnapshot() { return []; }
}

module.exports = Object.freeze({ githubReads, StoreReads, PrivateReads });
