'use strict';

// In-memory GitHub for the programme reconciler tests. It answers the REST and GraphQL calls the
// reconciler makes and copies the behaviour measured against a real sandbox repository on
// 2026-10-23: sub-issue ids (not numbers), 422 for a second parent without replace_parent or a
// duplicate, 422 for a reorder without an anchor, 409 for a stale Contents sha, 422 for a create
// over an existing file, and a new commit even for an identical Contents PUT. A Contents GET on a
// folder lists its files, `commits?path=` gives the commits that changed a file or a folder, newest
// first (id, date, message and author; `author=` filters), and comments carry their issue URL, author
// and creation time; the repository-wide comment list can be read newest first. `activity` lists the
// merges `addMerge` recorded. `toolkitMain` is Toolkit's own default branch. With `branchLag` on, a
// Contents read of the branch serves the files as of the commit before the latest one, as the real
// API did on 2026-10-23 right after a write; a read at a commit sha is always exact.

const crypto = require('node:crypto');
const checkFacts = require('./support/check-facts.cjs');
const { joinedAnswer } = require('./support/joined-answer.cjs');

const blobSha = text => crypto.createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
// GitHub's create-tree answer: the new root tree's own entries. A nested path shows only as its
// top-level folder (a tree entry), so a caller cannot read a nested blob id from it.
const topLevelEntries = (entries, sha) => {
  const seen = new Map();
  for (const entry of entries) {
    const [head, ...rest] = entry.path.split('/');
    seen.set(head, rest.length ? { path: head, type: 'tree', sha: crypto.createHash('sha1').update(`tree-${sha}-${head}`).digest('hex') }
      : { path: head, type: 'blob', sha: blobSha(entry.content) });
  }
  return [...seen.values()];
};
const ok = (status, json) => ({ status, json });
// A comment's author as GitHub's GraphQL names it: an app without its [bot], a deleted account as null.
const authorOf = ({ user }) => ({ author: user.login === 'ghost' ? null : { login: user.login.replace(/\[bot\]$/, ''), __typename: user.type === 'Bot' ? 'Bot' : 'User' } });

// Whether a pull request merges cleanly, each field only where the query asks for it.
const mergeOf = (pr, query) => ({ ...(/\bmergeable\b/.test(query) ? { mergeable: pr.mergeable } : {}), ...(/\bmergeStateStatus\b/.test(query) ? { mergeStateStatus: pr.mergeState } : {}) });

class FakeGitHub {
  constructor({ repository = 'acme/app', store = 'acme/state-store', storePrivate = true, storeWritable = true, branch = 'main' } = {}) {
    this.repository = repository;
    this.storeRepository = store;
    this.repos = new Map([
      // Each repository's owner, a user account unless a test makes it an organisation.
      [repository.toLowerCase(), { full_name: repository, default_branch: branch, private: false, permissions: { push: true }, owner: { login: repository.split('/')[0], type: 'User' } }],
      [store.toLowerCase(), { full_name: store, default_branch: branch, private: storePrivate, permissions: { push: storeWritable }, owner: { login: store.split('/')[0], type: 'User' } }],
    ]);
    this.branch = branch;
    this.issues = new Map();
    this.files = new Map();
    this.prs = new Map();
    // The store's open pull requests as its REST list shows them: { number, title?, draft?, created_at }.
    this.storePulls = [];
    // GitHub's commit-to-PR list (`commits/<sha>/pulls`): commit SHA -> PR numbers, set by a test.
    this.commitPulls = new Map();
    // A pull request's own commits (`pulls/<n>/commits`): PR number -> commit SHAs, its head alone unless a test sets more.
    this.pullCommits = new Map();
    this.issuePrLinks = new Map();
    this.commits = 0;
    this.snapshots = new Map();
    this.branchLag = false;
    this.clock = Date.UTC(2026, 9, 23, 0, 0, 0);
    this.calls = [];
    this.hooks = [];
    this.nextId = 9000;
    this.commitRows = [];
    this.committer = null;
    this.merges = [];
    this.toolkitMain = { sha: '1'.repeat(40), blob: '2'.repeat(40), version: '3.9.0' };
    this.comments = new Map();
    this.commentSequence = 0;
    // The programme file's versions on the default branch, oldest first (addProgrammeVersion): on since long ago.
    this.programmeVersions = []; this.programmeSequence = 0;
    this.addProgrammeVersion({ at: '2026-01-01T00:00:00.000Z', root: true });
    // The governance App's sweep as GitHub shows it: whether the workflow file is there, the names of the repository's
    // and the organisation's Actions variables and secrets with their creation time, and the green runs. None by default.
    this.sweepApp = { file: false, variables: [], secrets: [], organization: { variables: [], secrets: [] }, runs: [] };
    this.login = 'owner';
    // What GitHub answers for an account's permission here, by login: admin, write, read or none ('read' for one not
    // listed), null for a login GitHub does not know, a number, the status of a refused read, or a whole answer { status, json }.
    this.permissions = new Map();
    this.sweepHead = crypto.createHash('sha1').update('initial fake state').digest('hex');
    this.fileCommits = new Map(); // A file write's commit, and the one it was made on.
    this.sweepTrees = new Map(); this.sweepCommits = new Map(); this.sweepSequence = 0;
    this.snapshots.set(this.sweepHead, new Map());
  }

  tick() { this.clock += 1000; return new Date(this.clock).toISOString(); }

  // One version of the programme file on the default branch: governance `on` or off, or the file's own `text` (null for
  // a deleted file). `at` is when its pull request `pr` merged it into `base`, its commit an hour older; without one it
  // was pushed directly, on top of another commit unless `root`. `landed` is when it reached the default branch, and
  // `merged` whether the merge has governance on, where these differ. One that is not `listed` is left out of the
  // history, as GitHub leaves out what a later merge took from another branch. `from` names the commit its own is cut from.
  addProgrammeVersion({ at = this.tick(), on = true, pr = null, root = false, committed = null, base = this.branch, landed = at, merged = null, listed = true, from = null, text } = {}) {
    const [oid, merge, tip] = ['version', 'merge', 'tip'].map(kind => crypto.createHash('sha1').update(`programme-${kind}-${this.programmeSequence}`).digest('hex'));
    this.programmeSequence += 1;
    const binding = enabled => JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: this.repository, governance: enabled ? 'enabled' : 'disabled' });
    const words = text === undefined ? binding(on) : text;
    this.programmeVersions.push({ oid, merge: pr ? merge : oid, tip, at, pr, root, base, landed, listed, from, text: words, merged: merged === null ? words : binding(merged), committed: committed || (pr ? new Date(Date.parse(at) - 3600 * 1000).toISOString() : at) });
    return oid;
  }

  // The programme file's versions as they reached the default branch, the later one of two in one second last.
  programmeLine() { return [...this.programmeVersions].sort((a, b) => Date.parse(a.landed) - Date.parse(b.landed)); }

  // What a commit of the programme file's history is on. Each version has its own commit, a pull request's cut from the
  // default branch as that was when it was made; its merge (`merge`); and the default branch's newest commit after it (`tip`).
  programmeParents(oid) {
    const line = this.programmeLine(), index = line.findIndex(version => [version.oid, version.merge, version.tip].includes(oid)), version = line[index];
    if (!version) return [];
    const before = line.slice(0, index), last = list => list.slice(-1).map(entry => entry.tip);
    if (oid === version.tip) return [version.merge, ...last(before)];
    if (oid === version.merge && version.pr) return [version.oid, ...(version.base === this.branch ? last(before) : [])];
    if (version.from) return [version.from];
    return version.root ? [] : last(version.pr ? before.filter(entry => Date.parse(entry.landed) <= Date.parse(version.committed)) : before);
  }

  // Sets the governance App up as Toolkit's setup leaves it; `last` is when its sweep last ended green.
  setUpSweepApp({ at = new Date(this.clock).toISOString(), last = at, file = true, variable = true, secret = true } = {}) {
    const named = (name, there) => (there ? [{ name, created_at: at }] : []);
    this.sweepApp = { ...this.sweepApp, file, variables: named('TOOLKIT_GOVERNANCE_APP_CLIENT_ID', variable), secrets: named('TOOLKIT_GOVERNANCE_APP_PRIVATE_KEY', secret), runs: last ? [{ id: 1, conclusion: 'success', updated_at: last }] : [] };
  }

  // The answers about the App's sweep, or null for any other path.
  sweepAppAnswer(rest, params) {
    const list = (kind, rows) => ok(200, { total_count: rows.length, [kind]: rows });
    if (rest === 'contents/.github/workflows/toolkit-programme-sweep.yml') return this.sweepApp.file ? ok(200, { sha: 'a'.repeat(40), encoding: 'base64', content: '' }) : ok(404, { message: 'Not Found' });
    const named = /^actions\/(organization-)?(variables|secrets)$/.exec(rest);
    if (named) return named[1] && this.repos.get(this.repository.toLowerCase()).owner.type !== 'Organization' ? ok(422, { message: 'Validation Failed' }) : list(named[2], (named[1] ? this.sweepApp.organization : this.sweepApp)[named[2]]);
    if (rest === 'actions/workflows/toolkit-programme-sweep.yml/runs') return this.sweepApp.file ? list('workflow_runs', this.sweepApp.runs.filter(run => (!params.get('branch') || (run.head_branch || this.branch) === params.get('branch')) && (!params.get('status') || run.conclusion === params.get('status')))) : ok(404, { message: 'Not Found' });
    return null;
  }

  // An issue opened 30 days before the clock unless createdAt says otherwise.
  addIssue(number, { title = `Issue ${number}`, body = '', state = 'open', parent = null, blockedBy = [], labels = [], createdAt = null } = {}) {
    const updated = this.tick();
    const issue = { number, id: this.nextId++ * 1000 + number, title, body, state, parent: null, subs: [], blockedBy, labels, created_at: createdAt || new Date(this.clock - 30 * 24 * 3600 * 1000).toISOString(), updated_at: updated };
    if (state === 'closed') issue.closed_at = this.tick();
    this.issues.set(number, issue);
    if (parent) this.link(parent, number);
    return issue;
  }

  link(parent, child) {
    const issue = this.issues.get(child);
    if (issue.parent) this.issues.get(issue.parent).subs = this.issues.get(issue.parent).subs.filter(n => n !== child);
    issue.parent = parent;
    this.issues.get(parent).subs.push(child);
    issue.updated_at = this.tick();
    this.issues.get(parent).updated_at = this.tick();
  }

  addPr(number, { head, files = [], state = 'OPEN', isDraft = false, merged = false, mergedAt = merged ? this.tick() : null, contexts = [], rollupOid = head, hasNextPage = false, branch = null, body = '', base = 'main', title = undefined, author = undefined, headRepository = undefined, createdAt = new Date(this.clock).toISOString(), autoMerge = undefined, message = undefined, committedAt = createdAt, mergeable = 'MERGEABLE', mergeState = 'CLEAN' } = {}) {
    this.prs.set(number, { number, head, files, state, isDraft, merged, mergedAt, createdAt, committedAt, message, contexts, rollupOid, hasNextPage, branch, body, base, mergeable, mergeState, ...(title === undefined ? {} : { title }),
      ...(author === undefined ? {} : { author }), ...(headRepository === undefined ? {} : { headRepository }), ...(autoMerge === undefined ? {} : { autoMerge }) });
  }

  // A comment on an issue, as `login` posted it; `created_at` defaults to the fake clock.
  addComment(issue, { body, login = this.login, createdAt = this.tick(), type = 'User', association = 'OWNER' } = {}) {
    const id = 7000000000 + ++this.commentSequence;
    this.comments.set(id, { id, issue, body, login, type, association, created_at: createdAt });
    // On GitHub a new comment moves the issue's update time to the comment's own time.
    const target = this.issues.get(issue);
    if (target && Date.parse(createdAt) > Date.parse(target.updated_at)) target.updated_at = createdAt;
    return id;
  }

  // An issue's comments as the REST list shows them, oldest first.
  commentsOf(issue) {
    return [...this.comments.values()].filter(comment => comment.issue === issue)
      .map(comment => ({ id: comment.id, user: { login: comment.login, type: comment.type || 'User' }, author_association: comment.association || 'OWNER', body: comment.body, created_at: comment.created_at, updated_at: comment.updated_at || comment.created_at }));
  }

  // A hook runs before every call and may answer it: (call) => response | undefined.
  intercept(hook) { this.hooks.push(hook); }

  // A pull request merged to the default branch, as the repository activity list shows it.
  addMerge({ login = this.login, at = this.tick(), ref = `refs/heads/${this.branch}`, type = 'pr_merge' } = {}) {
    const id = 5000 + this.merges.length;
    this.merges.push({ id, activity_type: type, ref, actor: { login }, timestamp: at, after: crypto.createHash('sha1').update(`merge-${id}`).digest('hex') });
    return id;
  }

  // Writes to the governed repository (issues and links), not to the state store.
  mutations() { return this.calls.filter(call => call.method !== 'GET' && call.path !== 'graphql' && !call.path.includes('/contents/')
    && !call.path.toLowerCase().startsWith(`repos/${this.storeRepository.toLowerCase()}/`)).length; }

  issueJson(issue) {
    if (issue.state === 'closed' && !issue.closed_at) issue.closed_at = issue.updated_at;
    return {
      number: issue.number, id: issue.id, url: `https://api.github.com/repos/${this.repository}/issues/${issue.number}`, title: issue.title, body: issue.body, state: issue.state, state_reason: issue.state_reason || null, closed_at: issue.closed_at || null,
      created_at: issue.created_at, updated_at: issue.updated_at, comments: [...this.comments.values()].filter(comment => comment.issue === issue.number).length,
      parent_issue_url: issue.parent ? `https://api.github.com/repos/${this.repository}/issues/${issue.parent}` : null,
      issue_dependencies_summary: { total_blocked_by: issue.blockedBy.length },
      sub_issues_summary: { total: issue.subs.length, completed: issue.subs.filter(n => this.issues.get(n)?.state === 'closed').length },
    };
  }

  byId(id) { return [...this.issues.values()].find(issue => issue.id === id); }

  request(method, path, body) {
    const call = { method, path, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)) };
    this.calls.push(call);
    for (const hook of this.hooks) {
      const answer = hook(call, this);
      if (answer) return answer;
    }
    // Every GitHub response carries the server's time.
    const answer = this.route(method, path, call.body);
    if (answer && typeof answer === 'object' && !answer.headers) Object.defineProperty(answer, 'headers', { value: { date: new Date(this.clock).toUTCString() }, enumerable: false });
    return answer;
  }

  graphql(query, variables) {
    const response = this.request('POST', 'graphql', { query, variables });
    return response.json.data;
  }

  // Every check run and status at a commit: the default branch's head (mainContexts) or a pull request's checks.
  // wholeChecksRefused refuses each read of the whole list.
  nodesAt(sha) {
    if (sha === (this.mainHead || 'f'.repeat(40))) return this.mainContexts || [];
    return [...this.prs.values()].find(pr => pr.rollupOid === sha)?.contexts || null;
  }

  route(method, fullPath, body) {
    const whole = fullPath === 'graphql' ? checkFacts.wholeAnswer(body.query, sha => this.nodesAt(sha), this.repository) : method === 'GET' && checkFacts.namedAnswer(fullPath, sha => this.nodesAt(sha));
    if (whole) return this.wholeChecksRefused ? ok(502, { message: 'Bad gateway' }) : ok(200, whole);
    if (fullPath === 'graphql') return this.graphqlRoute(body);
    const [path, query = ''] = fullPath.split('?');
    const params = new URLSearchParams(query);
    let match;
    if ((match = /^repos\/([^/]+\/[^/]+)$/.exec(path)) && method === 'GET') {
      const repo = this.repos.get(match[1].toLowerCase());
      return repo ? ok(200, repo) : ok(404, { message: 'Not Found' });
    }
    if ((match = /^repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/.exec(path)) && method === 'GET') {
      const login = match[1], permission = this.permissions.has(login) ? this.permissions.get(login) : 'read';
      if (typeof permission === 'number') return ok(permission, { message: 'Refused' });
      if (permission?.status) return permission;
      return permission === null ? ok(404, { message: `${login} is not a user` }) : ok(200, { permission, role_name: permission, user: { login, type: 'User' } });
    }
    if ((match = /^repos\/([^/]+\/[^/]+)\/branches\/(.+)$/.exec(path))) {
      // In this fake a commit's tree has the commit's own id.
      return decodeURIComponent(match[2]) === this.branch ? ok(200, { name: this.branch, commit: { sha: this.sweepHead, commit: { tree: { sha: this.sweepHead } } } }) : ok(404, { message: 'Branch not found' });
    }
    if (/^repos\/[^/]+\/[^/]+\/git\/trees$/.test(path) && method === 'POST') {
      const files = new Map(this.snapshots.get(body.base_tree) || []);
      for (const entry of body.tree) files.set(entry.path, { text: entry.content, sha: blobSha(entry.content) });
      const sha = crypto.createHash('sha1').update(`tree-${++this.sweepSequence}`).digest('hex');
      this.sweepTrees.set(sha, files);
      return ok(201, { sha, tree: topLevelEntries(body.tree, sha) });
    }
    if (/^repos\/[^/]+\/[^/]+\/git\/commits$/.test(path) && method === 'POST') {
      const sha = crypto.createHash('sha1').update(`commit-${++this.sweepSequence}`).digest('hex');
      const files = this.sweepTrees.get(body.tree);
      this.snapshots.set(sha, files); this.sweepCommits.set(sha, body);
      return ok(201, { sha });
    }
    if (/^repos\/[^/]+\/[^/]+\/git\/refs\/heads\//.test(path) && method === 'PATCH') {
      if (body.force || !this.sweepCommits.get(body.sha)?.parents.includes(this.sweepHead)) return ok(422, { message: 'Reference moved' });
      const before = this.files;
      this.files = new Map(this.snapshots.get(body.sha)); this.commits++;
      this.snapshots.set(`c${this.commits}`, new Map(this.files)); this.sweepHead = body.sha;
      this.touched(before, body.sha, this.sweepCommits.get(body.sha)?.message || '');
      return ok(200, { object: { sha: body.sha } });
    }
    if ((match = /^repos\/[^/]+\/[^/]+\/git\/blobs\/([0-9a-f]{40})$/.exec(path)) && method === 'GET') {
      for (const files of [this.files, ...this.snapshots.values()]) for (const entry of files.values()) {
        if (entry.sha === match[1]) return ok(200, { sha: entry.sha, size: Buffer.byteLength(entry.text), encoding: 'base64', content: Buffer.from(entry.text, 'utf8').toString('base64') });
      }
      return ok(404, { message: 'Not Found' });
    }
    if ((match = /^repos\/[^/]+\/[^/]+\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(path)) && method === 'GET') {
      const ancestors = sha => { const seen = new Set(); const walk = at => { if (!at || seen.has(at)) return; seen.add(at); for (const parent of this.sweepCommits.get(at)?.parents || this.fileCommits.get(at) || this.programmeParents(at)) walk(parent); }; walk(sha); return seen; };
      const [base, head] = [match[1], match[2]];
      const at = [base, head].map(sha => this.snapshots.get(sha) || new Map());
      const files = [...new Set(at.flatMap(tree => [...tree.keys()]))].filter(file => at[0].get(file)?.sha !== at[1].get(file)?.sha).map(filename => ({ filename }));
      return ok(200, { status: base === head ? 'identical' : ancestors(head).has(base) ? 'ahead' : ancestors(base).has(head) ? 'behind' : 'diverged', files });
    }
    if (path === 'user' && method === 'GET') return ok(200, { login: this.login });
    if ((match = /^repos\/weijunswj\/ai-agent-toolkit\/(commits\/main|contents\/repo\/CONTROLLER\.md)$/.exec(path)) && method === 'GET') {
      return ok(200, { sha: match[1] === 'commits/main' ? this.toolkitMain.sha : this.toolkitMain.blob });
    }
    if (path === 'repos/weijunswj/ai-agent-toolkit/contents/repo/contracts/toolkit-local-bridge/version.json' && method === 'GET') {
      return ok(200, { sha: this.toolkitMain.blob, encoding: 'base64', content: Buffer.from(JSON.stringify({ version: this.toolkitMain.version })).toString('base64') });
    }
    if ((match = /^repos\/([^/]+\/[^/]+)\/(.+)$/.exec(path)) && method === 'GET' && match[1].toLowerCase() === this.repository.toLowerCase()) {
      const answer = this.sweepAppAnswer(match[2], params);
      if (answer) return answer;
    }
    if ((match = /^repos\/([^/]+\/[^/]+)\/contents\/(.+)$/.exec(path))) return this.contents(method, decodeURIComponent(match[2]), body, params);
    if ((match = /^repos\/([^/]+\/[^/]+)\/commits$/.exec(path)) && method === 'GET' && this.repos.has(match[1].toLowerCase())) return this.commitList(params);
    if (path.toLowerCase() === `repos/${this.storeRepository.toLowerCase()}/pulls` && method === 'GET') {
      const page = Number(params.get('page') || 1);
      return ok(200, this.storePulls.slice((page - 1) * 100, page * 100));
    }
    // GitHub's search for words in comments: the issues with each quoted phrase and bare word in some comment.
    if (path === 'search/issues' && method === 'GET') {
      const query = params.get('q'), words = [...query.matchAll(/"([^"]+)"|(?:^|\s)([^\s":]+)(?=\s|$)/g)].map(match => match[1] || match[2]);
      const items = [...this.issues.values()].filter(issue => words.every(word => this.commentsOf(issue.number).some(comment => comment.body.includes(word))));
      return ok(200, { total_count: items.length, incomplete_results: false, items: items.map(issue => this.issueJson(issue)) });
    }
    if (!(match = /^repos\/([^/]+\/[^/]+)\/(.+)$/.exec(path)) || match[1].toLowerCase() !== this.repository.toLowerCase()) return ok(404, { message: 'Not Found' });
    const rest = match[2];
    // A new issue takes the next number after every issue and pull request.
    if (rest === 'issues' && method === 'POST') {
      const number = Math.max(0, ...this.issues.keys(), ...this.prs.keys()) + 1;
      const issue = this.addIssue(number, { title: body.title, body: body.body, createdAt: new Date(this.clock).toISOString() });
      return ok(201, { ...this.issueJson(issue), html_url: `https://github.com/${this.repository}/issues/${number}` });
    }
    if (rest === 'issues' && method === 'GET') {
      const page = Number(params.get('page') || 1);
      const since = params.get('since');
      const rows = [...this.issues.values()].filter(issue => (params.get('state') === 'all' || issue.state === params.get('state')) && (!since || Date.parse(issue.updated_at) >= Date.parse(since)))
        .map(issue => this.issueJson(issue));
      // GitHub lists pull requests among the issues; a fixture PR shows once it has an update time.
      if (params.get('state') === 'all') for (const pr of this.prs.values()) {
        if (pr.updated_at && (!since || Date.parse(pr.updated_at) >= Date.parse(since))) rows.push({ number: pr.number, title: pr.title || `PR ${pr.number}`, body: pr.body || '', updated_at: pr.updated_at, pull_request: { url: '' } });
      }
      rows.sort((a,b) => Date.parse(b.updated_at)-Date.parse(a.updated_at) || b.number-a.number);
      if (params.get('direction') === 'asc') rows.reverse();
      return ok(200, rows.slice((page-1)*100,page*100));
    }
    if ((match = /^commits\/([0-9a-f]{40})\/pulls$/.exec(rest)) && method === 'GET') {
      // On GitHub: the merged PR that brought the commit to the default branch, else the open PRs holding it, each with
      // GitHub's test merge as its merge commit while it is open.
      return ok(200, (this.commitPulls.get(match[1]) || []).map(number => {
        const pr = this.prs.get(number);
        return { number, state: pr?.merged || pr?.state === 'CLOSED' ? 'closed' : 'open', ...(pr ? { body: pr.body, merged_at: pr.mergedAt || null, merge_commit_sha: pr.merged ? pr.head : 'f'.repeat(40), user: { login: pr.author || this.login },
          head: { ref: pr.branch || '', sha: pr.head }, base: { ref: pr.base || 'main', repo: { full_name: this.repository } } } : {}) };
      }));
    }
    if ((match = /^pulls\/(\d+)$/.exec(rest)) && method === 'GET') {
      const pr=this.prs.get(Number(match[1]));
      return pr ? ok(200,{number:pr.number,title:pr.title || '',body:pr.body,state:pr.merged || pr.state==='CLOSED' ? 'closed':'open',
        closed_at:pr.closedAt || pr.mergedAt || null,merged_at:pr.mergedAt,merge_commit_sha:pr.merged ? pr.head:null,
        user:{login:pr.author || this.login},head:{ref:pr.branch || '',sha:pr.head,repo:pr.headRepository===null ? null : {full_name:pr.headRepository || this.repository}},base:{ref:pr.base || 'main',repo:{full_name:this.repository,default_branch:'main'}}}) : ok(404,{});
    }
    if ((match = /^pulls\/(\d+)\/commits$/.exec(rest)) && method === 'GET') {
      const pr = this.prs.get(Number(match[1]));
      return pr ? ok(200, (this.pullCommits.get(pr.number) || [pr.head]).map(sha => ({ sha }))) : ok(404, {});
    }
    if (rest === 'issues/comments' && method === 'GET') {
      const size = Number(params.get('per_page') || 30);
      const page = Number(params.get('page') || 1);
      const rows = [...this.comments.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
      if (params.get('direction') === 'desc') rows.reverse();
      return ok(200, rows.slice((page - 1) * size, page * size).map(comment => ({ ...this.commentsOf(comment.issue).find(row => row.id === comment.id),
        issue_url: `https://api.github.com/repos/${this.repository}/issues/${comment.issue}` })));
    }
    if (rest === 'activity' && method === 'GET') {
      return ok(200, this.merges.filter(row => (!params.get('ref') || row.ref === params.get('ref')) && (!params.get('actor') || row.actor.login === params.get('actor')))
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, Number(params.get('per_page') || 30)));
    }
    if ((match = /^issues\/comments\/(\d+)$/.exec(rest)) && ['GET', 'PATCH'].includes(method)) {
      const comment = this.comments.get(Number(match[1]));
      if (!comment) return ok(404, { message: 'Not Found' });
      // An edited comment moves its issue's update time too, as on GitHub.
      if (method === 'PATCH') {
        comment.body = body.body; comment.updated_at = this.tick();
        const target = this.issues.get(comment.issue);
        if (target) target.updated_at = comment.updated_at;
      }
      return ok(200, { id: comment.id, body: comment.body, created_at: comment.created_at, updated_at: comment.updated_at || comment.created_at, user: { login: comment.login },
        issue_url: `https://api.github.com/repos/${this.repository}/issues/${comment.issue}` });
    }
    if ((match = /^issues\/(\d+)$/.exec(rest))) {
      const issue = this.issues.get(Number(match[1]));
      const pr = !issue && this.prs.get(Number(match[1]));
      if (pr) {
        // A pull request read or edited through the issues API, as GitHub allows.
        if (method === 'PATCH') { this.pageEdits(pr); pr.body = body.body; this.pageEdits(pr); pr.updated_at = this.tick(); }
        return ok(200, { number: pr.number, id: pr.number, title: `PR ${pr.number}`, body: pr.body, state: pr.state === 'OPEN' || pr.state === 'DRAFT' ? 'open' : 'closed',
          state_reason: null, closed_at: null, updated_at: pr.updated_at || null, pull_request: { url: '' }, parent_issue_url: null, issue_dependencies_summary: { total_blocked_by: 0 } });
      }
      if (!issue) return ok(404, { message: 'Not Found' });
      if (method === 'PATCH') {
        if (body.body !== undefined) { this.pageEdits(issue); issue.body = body.body; this.pageEdits(issue); }
        if (body.state !== undefined) { issue.state = body.state; issue.state_reason = body.state_reason || null; }
        issue.updated_at = this.tick();
      }
      return ok(200, this.issueJson(issue));
    }
    if ((match = /^issues\/(\d+)\/events$/.exec(rest))) {
      const issue = this.issues.get(Number(match[1])) || this.prs.get(Number(match[1]));
      const page = Number(params.get('page') || 1);
      return issue ? ok(200, (issue.events || []).slice((page - 1) * 100, page * 100)) : ok(404, {});
    }
    if ((match = /^issues\/(\d+)\/comments$/.exec(rest))) {
      const issue = this.issues.get(Number(match[1])) || this.prs.get(Number(match[1]));
      if (!issue) return ok(404, { message: 'Not Found' });
      if (method === 'POST') {
        const id = this.addComment(issue.number, { body: body.body });
        return ok(201, this.commentsOf(issue.number).find(comment => comment.id === id));
      }
      const page = Number(params.get('page') || 1);
      const since = params.get('since');
      return ok(200, this.commentsOf(issue.number).filter(comment => !since || Date.parse(comment.updated_at) >= Date.parse(since)).slice((page - 1) * 100, page * 100));
    }
    if ((match = /^issues\/(\d+)\/sub_issues$/.exec(rest))) {
      const parent = this.issues.get(Number(match[1]));
      if (!parent) return ok(404, { message: 'Not Found' });
      if (method === 'GET') {
        const page = Number(params.get('page') || 1);
        const size = Number(params.get('per_page') || 30);
        return ok(200, parent.subs.slice((page - 1) * size, page * size).map(n => this.issueJson(this.issues.get(n))));
      }
      const child = this.byId(body.sub_issue_id);
      if (!child) return ok(404, { message: 'Not Found' });
      if (child.parent === parent.number) return ok(422, { message: 'Issue may not contain duplicate sub-issues and Sub issue may only have one parent' });
      if (child.parent && !body.replace_parent) return ok(422, { message: 'Sub issue may only have one parent' });
      for (let at = parent; at; at = at.parent ? this.issues.get(at.parent) : null) {
        if (at.number === child.number) return ok(422, { message: 'Sub issue may not create a circular dependency' });
      }
      this.link(parent.number, child.number);
      return ok(201, this.issueJson(parent));
    }
    // An issue's own parent: the parent issue, or 404 when it has none.
    if ((match = /^issues\/(\d+)\/parent$/.exec(rest)) && method === 'GET') {
      const issue = this.issues.get(Number(match[1]));
      return issue?.parent ? ok(200, this.issueJson(this.issues.get(issue.parent))) : ok(404, { message: 'Not Found' });
    }
    if ((match = /^issues\/(\d+)\/sub_issue$/.exec(rest)) && method === 'DELETE') {
      const parent = this.issues.get(Number(match[1]));
      const child = this.byId(body.sub_issue_id);
      if (!parent || !child || child.parent !== parent.number) return ok(404, { message: 'Not Found' });
      parent.subs = parent.subs.filter(n => n !== child.number);
      child.parent = null;
      child.updated_at = this.tick();
      parent.updated_at = this.tick();
      return ok(200, this.issueJson(parent));
    }
    if ((match = /^issues\/(\d+)\/sub_issues\/priority$/.exec(rest)) && method === 'PATCH') {
      const parent = this.issues.get(Number(match[1]));
      const child = this.byId(body.sub_issue_id);
      const anchorId = body.before_id ?? body.after_id;
      if (anchorId === undefined) return ok(422, { message: 'Either a before_id or after_id argument must be provided' });
      const anchor = this.byId(anchorId);
      if (!parent || !child || !anchor || !parent.subs.includes(child.number) || !parent.subs.includes(anchor.number)) return ok(404, { message: 'Not Found' });
      parent.subs = parent.subs.filter(n => n !== child.number);
      const at = parent.subs.indexOf(anchor.number) + (body.before_id !== undefined ? 0 : 1);
      parent.subs.splice(at, 0, child.number);
      parent.updated_at = this.tick();
      return ok(200, this.issueJson(parent));
    }
    if ((match = /^issues\/(\d+)\/dependencies\/blocked_by$/.exec(rest))) {
      const issue = this.issues.get(Number(match[1]));
      return ok(200, issue.blockedBy.map(n => this.issueJson(this.issues.get(n))));
    }
    if (rest === 'pulls' && !params.get('head')) {
      const page = Number(params.get('page') || 1);
      const closed = params.get('state') === 'closed';
      const listed = [...this.prs.values()].filter(pr => closed ? pr.merged || pr.state === 'CLOSED' : !pr.merged && (pr.state === 'OPEN' || pr.state === 'DRAFT'));
      const updated = pr => pr.updated_at || pr.mergedAt || pr.closedAt || '2026-11-08T00:00:00Z';
      if (params.get('sort') === 'updated') listed.sort((a,b) => Date.parse(updated(b))-Date.parse(updated(a)) || b.number-a.number);
      else if (closed) listed.sort((a, b) => b.number - a.number);
      return ok(200, listed.slice((page - 1) * 100, page * 100).map(pr => ({ number: pr.number, title: pr.title || '', body: pr.body, draft: pr.isDraft,
        state: pr.merged || pr.state === 'CLOSED' ? 'closed' : 'open', closed_at: pr.mergedAt || pr.closedAt || '2026-11-08T00:00:00Z',
        created_at: pr.createdAt, updated_at: updated(pr), head: {ref: pr.branch || '', sha: pr.head, repo: pr.headRepository === null ? null : { full_name: pr.headRepository || this.repository }},
        user: { login: pr.author || this.login }, merge_commit_sha: pr.merged ? pr.head : null,
        // GitHub's auto_merge (null when not armed); left out where a fixture does not set it, as an unread value.
        ...(pr.autoMerge === undefined ? {} : { auto_merge: pr.autoMerge ? { merge_method: 'merge' } : null }),
        merged_at: pr.mergedAt, base: { ref: pr.base || 'main', repo: { full_name: this.repository } } })));
    }
    if (rest === 'pulls') {
      const branch = (params.get('head') || '').split(':')[1];
      return ok(200, [...this.prs.values()].filter(pr => pr.branch === branch).map(pr => ({ number: pr.number, state: pr.state === 'OPEN' ? 'open' : 'closed' })));
    }
    return ok(404, { message: `Unhandled ${method} ${fullPath}` });
  }

  contents(method, filePath, body, params) {
    const file = this.files.get(filePath);
    if (method === 'GET') {
      const ref = params.get('ref') || this.branch;
      const files = ref === this.branch
        ? (this.branchLag && this.commits > 0 ? this.snapshots.get(`c${this.commits - 1}`) || new Map() : this.files)
        : this.snapshots.get(ref);
      if (!files) return ok(404, { message: 'No commit found for the ref' });
      const found = files.get(filePath);
      if (!found) {
        const prefix = `${filePath.replace(/\/$/, '')}/`;
        const entries = [...files].filter(([name]) => name.startsWith(prefix) && !name.slice(prefix.length).includes('/'))
          .map(([name, entry]) => ({ type: 'file', name: name.slice(prefix.length), path: name, sha: entry.sha }));
        return entries.length ? ok(200, entries) : ok(404, { message: 'Not Found' });
      }
      return ok(200, { sha: found.sha, size: Buffer.byteLength(found.text), encoding: 'base64', content: Buffer.from(found.text, 'utf8').toString('base64') });
    }
    if (method === 'DELETE') {
      if (!file) return ok(404, {});
      if (body.sha !== file.sha) return ok(409, {});
      this.files.delete(filePath); this.commit(body.message); return ok(200, {});
    }
    if (method === 'PUT') {
      if (body.branch !== this.branch) return ok(404, { message: `Branch ${body.branch} not found` });
      if (file && !body.sha) return ok(422, { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' });
      if (file && body.sha !== file.sha) return ok(409, { message: `${filePath} does not match ${body.sha}` });
      if (!file && body.sha) return ok(404, { message: 'Not Found' });
      const text = Buffer.from(body.content, 'base64').toString('utf8');
      this.files.set(filePath, { text, sha: blobSha(text) });
      this.tick();
      this.commit(body.message);
      return ok(file ? 200 : 201, { content: { sha: blobSha(text) }, commit: { sha: `c${this.commits}` } });
    }
    return ok(405, { message: 'Method not allowed' });
  }

  // Writes a state file directly, as another writer would.
  putFile(filePath, doc, message = 'a write by hand') {
    const text = `${JSON.stringify(doc, null, 2)}\n`;
    this.files.set(filePath, { text, sha: blobSha(text) });
    this.tick();
    this.commit(message);
  }

  commit(message = '') {
    const before = this.snapshots.get(`c${this.commits}`) || new Map();
    this.commits += 1;
    this.snapshots.set(`c${this.commits}`, new Map(this.files));
    const last = this.sweepHead;
    this.sweepHead = crypto.createHash('sha1').update(`contents-${this.commits}-${++this.sweepSequence}`).digest('hex');
    this.fileCommits.set(this.sweepHead, [last]);
    this.snapshots.set(this.sweepHead, new Map(this.files));
    this.touched(before, this.sweepHead, message);
  }

  // One row per commit, with every file it added, changed or removed, by `committer` (or the signed-in
  // account).
  touched(before, sha, message) {
    const files = [...new Set([...before.keys(), ...this.files.keys()])].filter(file => before.get(file)?.sha !== this.files.get(file)?.sha);
    this.commitRows.push({ sha, message, files, login: this.committer || this.login, date: new Date(this.clock).toISOString() });
  }

  // The commits that changed a path (a file, or anything under a folder), newest first.
  commitList(params) {
    const path = params.get('path') || '';
    const size = Number(params.get('per_page') || 30);
    const page = Number(params.get('page') || 1);
    const rows = this.commitRows.filter(row => row.files.some(file => file === path || file.startsWith(`${path.replace(/\/$/, '')}/`)) && (!params.get('author') || row.login === params.get('author'))).reverse();
    return ok(200, rows.slice((page - 1) * size, page * size).map(row => ({ sha: row.sha, commit: { message: row.message, committer: { date: row.date } }, author: { login: row.login } })));
  }

  readFile(filePath) {
    const file = this.files.get(filePath);
    return file ? JSON.parse(file.text) : null;
  }

  // The inventory's paged open-issues query: issues only (no pull request), 100 a page, each with its
  // native parent and label names. `labels` on an issue lists its label names.
  inventoryRoute(body) {
    const open = [...this.issues.values()].filter(issue => issue.state === 'open').sort((a, b) => a.number - b.number);
    const start = body.variables.after ? Number(body.variables.after) : 0;
    const page = open.slice(start, start + 100);
    const nodes = page.map(issue => {
      const parent = issue.parent ? this.issues.get(issue.parent) : null;
      return { __typename: 'Issue', number: issue.number, state: 'OPEN',
        parent: parent ? { number: parent.number, state: parent.state.toUpperCase(), repository: { nameWithOwner: this.repository } } : null,
        labels: { nodes: (issue.labels || []).map(name => ({ name })) } };
    });
    const hasNextPage = start + 100 < open.length;
    return ok(200, { data: { repository: { issues: { pageInfo: { hasNextPage, endCursor: hasNextPage ? String(start + 100) : null }, nodes } } } });
  }

  // A page's edits as GitHub keeps them: each edit's whole text, newest first, and none before the first edit. A test
  // that sets a page's text straight makes an edit of its own, seen at the next read or write.
  pageEdits(issue) {
    if (!issue.edits) issue.edits = [{ id: `edit-${this.nextId += 1}`, editedAt: this.tick(), diff: issue.body }];
    else if (issue.edits[0].diff !== issue.body) issue.edits.unshift({ id: `edit-${this.nextId += 1}`, editedAt: this.tick(), diff: issue.body });
    return issue.edits.length > 1 ? issue.edits : [];
  }

  graphqlRoute(body) {
    if (body.query.startsWith('query joinedReads')) return ok(200, joinedAnswer(this, body));
    if (body.query.includes('pageHistory')) {
      const issue = this.issues.get(body.variables.number) || this.prs.get(body.variables.number);
      return ok(200, { data: { repository: { issue: issue ? { state: issue.state.toUpperCase(), body: issue.body, userContentEdits: { nodes: this.pageEdits(issue).slice(0, body.variables.edits).map(edit => ({ ...edit })) } } : null } } });
    }
    // The programme file's history on the default branch, newest first, `programmePage` versions a page.
    if (body.query.includes('programmeFileHistory')) {
      const size = this.programmePage || 50, from = Number(body.variables.after || 0);
      const rows = this.programmeVersions.filter(version => version.listed).reverse();
      const file = text => (text === null ? null : { object: { text } }), head = this.programmeLine().at(-1);
      const nodes = rows.slice(from, from + size).map(row => ({ oid: row.oid, committedDate: row.committed, parents: { totalCount: row.root ? 0 : 1 }, file: file(row.text),
        associatedPullRequests: { totalCount: row.pr ? 1 : 0, nodes: row.pr ? [{ number: row.pr, mergedAt: row.at, baseRefName: row.base, mergeCommit: { oid: row.merge, file: file(row.merged) } }] : [] } }));
      return ok(200, { data: { repository: { createdAt: this.programmeCreatedAt || '2025-12-31T00:00:00.000Z', defaultBranchRef: { name: this.branch, target: { oid: head?.tip || 'f'.repeat(40), file: file(head ? head.merged : null), history: { pageInfo: { hasNextPage: from + size < rows.length, endCursor: String(from + size) }, nodes } } } } } });
    }
    // A takeover's branch read: `branches` ([{ name, head, at, prs }], as a test sets them) and each open pull request's,
    // the commits GitHub has (`heldCommits`, and every head it shows), `branchTotal` when it holds more than it lists.
    // branchesRefused refuses it.
    if (body.query.includes('takeoverBranches')) {
      if (this.branchesRefused) return ok(502, { message: 'Bad gateway' });
      const listed = [...(this.branches || []), ...[...this.prs.values()].filter(pr => pr.branch).map(pr => ({ name: pr.branch, head: pr.head, at: pr.createdAt, prs: 1 }))];
      const target = branch => ({ target: { oid: branch.head, committedDate: branch.at } });
      const held = new Set([...(this.heldCommits || []), ...listed.map(branch => branch.head)]);
      const repository = { defaultBranchRef: { name: 'main' }, heads: { totalCount: this.branchTotal ?? listed.length, nodes: listed.map(branch => ({ name: branch.name, ...target(branch), associatedPullRequests: { totalCount: branch.prs || 0 } })) } };
      for (const [name, value] of Object.entries(body.variables)) {
        if (/^b\d+$/.test(name)) {
          const found = listed.find(branch => `refs/heads/${branch.name}` === value);
          const from = [...this.prs.values()].filter(pr => pr.branch === found?.name).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
          repository[`r${name.slice(1)}`] = found ? { ...target(found), associatedPullRequests: { nodes: from ? [{ number: from.number, state: from.merged ? 'MERGED' : from.state, headRefOid: from.head }] : [] } } : null;
        }
        if (/^c\d+$/.test(name)) repository[`k${name.slice(1)}`] = held.has(value) ? { oid: value } : null;
      }
      return ok(200, { data: { repository } });
    }
    // The titles of tasks a pass draws without reading (taskTitles): null, with a NOT_FOUND error, for no issue.
    if (body.query.includes('taskTitles')) {
      if (this.taskTitlesRefused) return ok(502, { message: 'Bad gateway' });
      const numbers = [...body.query.matchAll(/t(\d+): issue\(number:\d+\)/g)].map(match => Number(match[1]));
      const missing = numbers.filter(number => !this.issues.has(number) || this.issues.get(number).pull_request);
      return ok(200, { data: { repository: Object.fromEntries(numbers.map(number => [`t${number}`, missing.includes(number) ? null : { title: this.issues.get(number).title }])) },
        ...(missing.length ? { errors: missing.map(number => ({ type: 'NOT_FOUND', path: ['repository', `t${number}`] })) } : {}) });
    }
    // The default branch's workflows folder, answered like GitHub only where a read asks for it:
    // `defaultWorkflows` (a Tree the test sets, as check-facts.cjs workflowTree builds it), else null,
    // GitHub's answer for a default branch with no .github/workflows folder.
    const folder = /\bdefaultWorkflows:/.test(body.query) ? { defaultWorkflows: this.defaultWorkflows ?? null } : {};
    // The REST fallback asks for the folder alone (ProgrammeGraphReader defaultWorkflows).
    if (folder.defaultWorkflows !== undefined && !/pullRequest/.test(body.query)) return ok(200, { data: { repository: folder } });
    // The turn-end reads of prerequisites, of the tasks governance waits on and of the work waiting starts are for: each
    // issue's state and each pull request's merged and closed flags (GitHub calls a merged one closed too), null when
    // there is no such issue or pull request.
    if (/prerequisiteStates|governedTaskStates/.test(body.query)) {
      if (this.prerequisitesRefused) return ok(502, { message: 'Bad gateway' });
      const repository = {};
      for (const [, alias, number] of body.query.matchAll(/(t\d+): issue\(number:(\d+)\)/g)) {
        const issue = this.issues.get(Number(number));
        repository[alias] = issue ? { state: issue.state === 'closed' ? 'CLOSED' : 'OPEN' } : null;
      }
      for (const [, alias, number] of body.query.matchAll(/(p\d+): pullRequest\(number:(\d+)\)/g)) {
        const pr = this.prs.get(Number(number));
        repository[alias] = pr ? { merged: Boolean(pr.merged), closed: Boolean(pr.merged) || pr.state === 'CLOSED' } : null;
      }
      return ok(200, { data: { repository } });
    }
    // The turn-end read of the tasks whose rows wait on somebody: each page and its newest comments, since a time where one is asked.
    if (/\browRecords\b/.test(body.query)) {
      if (this.rowRecordsRefused) return ok(502, { message: 'Bad gateway' });
      const last = Number(/\(last:\s?(\d+)/.exec(body.query)[1]);
      const pages = [...body.query.matchAll(/(t\d+): issue\(number:(\d+)\)(?:[^}]*?since:"([^"]+)")?/g)].map(([, alias, number, since]) => {
        const issue = this.issues.get(Number(number));
        const nodes = this.commentsOf(Number(number)).filter(comment => !since || Date.parse(comment.created_at) >= Date.parse(since)).slice(-last).map(comment => ({ databaseId: comment.id, url: comment.html_url, body: comment.body, createdAt: comment.created_at, updatedAt: comment.updated_at, authorAssociation: comment.author_association, author: { __typename: comment.user.type, login: comment.user.login } }));
        return [alias, issue ? { state: issue.state === 'closed' ? 'CLOSED' : 'OPEN', body: issue.body, createdAt: issue.created_at, [since ? 'timelineItems' : 'comments']: { nodes } } : null];
      });
      return ok(200, { data: { repository: Object.fromEntries(pages) } });
    }
    // The turn-end read of the checks at each open build's head (toolkit-owed-checks-done.cjs): the state GitHub gives the
    // whole is FAILURE from the first red one on, though another still runs.
    if (/\bbuildChecks\b/.test(body.query)) {
      if (this.buildChecksRefused) return ok(502, { message: 'Bad gateway' });
      const repository = {};
      for (const [, alias, number] of body.query.matchAll(/(p\d+): pullRequest\(number:(\d+)\)/g)) {
        const pr = this.prs.get(Number(number));
        const nodes = pr ? checkFacts.rolled(pr.contexts) : [];
        const red = nodes.some(node => ['FAILURE', 'ERROR'].includes(node.conclusion ?? node.state));
        const running = nodes.some(node => (node.__typename === 'CheckRun' ? node.status !== 'COMPLETED' : node.state === 'PENDING'));
        repository[alias] = pr ? { state: pr.merged ? 'MERGED' : pr.state, headRefOid: pr.head, commits: { nodes: [{ commit: { oid: pr.rollupOid, committedDate: pr.committedAt, ...(/\bmessage\b/.test(body.query) ? { message: pr.message ?? 'Work' } : {}),
          statusCheckRollup: nodes.length ? { state: red ? 'FAILURE' : running ? 'PENDING' : 'SUCCESS', contexts: { nodes } } : null } }] } } : null;
      }
      return ok(200, { data: { repository } });
    }
    // The status read: each task's title, body and newest comments (the count the query asks for).
    if (body.query.includes('taskStatusPages')) {
      const repository = {};
      const last = Number(/comments\(last:(\d+)\)/.exec(body.query)?.[1] || 100);
      for (const [, alias, number] of body.query.matchAll(/(t\d+): issue\(number:(\d+)\)/g)) {
        const issue = this.issues.get(Number(number));
        const comments = this.commentsOf(Number(number));
        repository[alias] = issue ? { title: issue.title, body: issue.body, comments: { pageInfo: { hasPreviousPage: comments.length > last },
          nodes: comments.slice(-last).map(comment => ({ databaseId: comment.id, body: comment.body, createdAt: comment.created_at,
            url: `https://github.com/${this.repository}/issues/${number}#issuecomment-${comment.id}`, author: { login: comment.user.login, __typename: comment.user.type === 'Bot' ? 'Bot' : 'User' },
            ...(body.query.includes('authorAssociation') ? { authorAssociation: comment.author_association } : {}) })) } } : null;
      }
      return ok(200, { data: { repository } });
    }
    // A sweep's read ahead (taskFacts): each task's issue facts, comments and blockers, as GitHub's GraphQL
    // answers them (newest hundred comments, paged back by `before`, the cursor being the index of the
    // oldest comment sent). `taskFactsRefused` answers 502; an issue it does not have is GitHub's error.
    if (body.query.includes('query taskFacts')) {
      if (this.taskFactsRefused) return ok(502, { message: 'Bad gateway' });
      const node = comment => ({ fullDatabaseId: String(comment.id), author: comment.user.login === 'ghost' ? null : { login: comment.user.login.replace(/\[bot\]$/, ''), __typename: comment.user.type === 'Bot' ? 'Bot' : 'User' },
        authorAssociation: comment.author_association, body: comment.body, createdAt: comment.created_at, updatedAt: comment.updated_at });
      const page = (comments, before) => {
        const end = before === undefined ? comments.length : Number(before);
        const start = Math.max(0, end - 100);
        return { totalCount: comments.length, pageInfo: { hasPreviousPage: start > 0, startCursor: String(start) }, nodes: comments.slice(start, end).map(node) };
      };
      if (body.variables?.number !== undefined) {
        const issue = this.issues.get(body.variables.number);
        return ok(200, { data: { repository: { issue: issue ? { comments: page(this.commentsOf(issue.number), body.variables.before) } : null } } });
      }
      const repository = {};
      const errors = [];
      for (const [, number] of body.query.matchAll(/t(\d+): issue\(number:/g)) {
        const issue = this.issues.get(Number(number));
        if (!issue || issue.pull_request) { repository[`t${number}`] = null; errors.push({ type: 'NOT_FOUND', path: ['repository', `t${number}`], message: `Could not resolve to an Issue with the number of ${number}.` }); continue; }
        const json = this.issueJson(issue);
        repository[`t${number}`] = { number: issue.number, fullDatabaseId: String(json.id), state: issue.state === 'closed' ? 'CLOSED' : 'OPEN', stateReason: json.state_reason ? json.state_reason.toUpperCase() : null,
          title: json.title, body: json.body, createdAt: json.created_at, updatedAt: json.updated_at, closedAt: json.closed_at || null,
          parent: issue.parent ? { number: issue.parent, repository: { nameWithOwner: this.repository } } : null,
          issueDependenciesSummary: { blockedBy: issue.blockedBy.filter(n => this.issues.get(n)?.state !== 'closed').length, totalBlockedBy: issue.blockedBy.length }, subIssuesSummary: json.sub_issues_summary,
          comments: page(this.commentsOf(issue.number)), blockedBy: { totalCount: issue.blockedBy.length, nodes: issue.blockedBy.map(n => ({ number: n })) } };
      }
      return ok(200, { data: { repository }, ...(errors.length ? { errors } : {}) });
    }
    // The sweep's journal listings: each folder by its own expression, names and blob ids only.
    if (body.query.includes('query journalListings')) {
      if (this.journalListingsRefused) return ok(502, { message: 'Bad gateway' });
      const repository = {};
      for (const [, alias, variable] of body.query.matchAll(/(j\d+):object\(expression:\$(e\d+)\)/g)) {
        const expression = String(body.variables[variable]);
        const split = expression.indexOf(':');
        const files = expression.slice(0, split) === this.branch ? this.files : this.snapshots.get(expression.slice(0, split));
        const prefix = expression.slice(split + 1).replace(/\/$/, '') + '/';
        const entries = [...(files || [])].filter(([file]) => file.startsWith(prefix) && !file.slice(prefix.length).includes('/'))
          .map(([file, entry]) => ({ name: file.slice(prefix.length), oid: entry.sha, type: 'blob' }));
        repository[alias] = entries.length ? { entries } : null;
      }
      return ok(200, { data: { repository } });
    }
    // The store's handover folder by one expression (`<branch>:<folder>`): its files with their text, or
    // null when the folder is absent.
    if (body.query.includes('handoverFolder')) {
      const expression = String(body.variables.e);
      const split = expression.indexOf(':');
      const files = expression.slice(0, split) === this.branch ? this.files : this.snapshots.get(expression.slice(0, split));
      const prefix = expression.slice(split + 1).replace(/\/$/, '') + '/';
      const entries = [...(files || [])].filter(([file]) => file.startsWith(prefix) && !file.slice(prefix.length).includes('/'))
        .map(([file, entry]) => ({ name: file.slice(prefix.length), oid: entry.sha, type: 'blob', object: { text: entry.text, isTruncated: false } }));
      return ok(200, { data: { repository: { folder: entries.length ? { entries } : null } } });
    }
    // The board's journal read: each folder by its own expression (`<branch>:<folder>`), as GitHub answers
    // it: the folder's files with their text, or null when the folder is absent.
    if (body.query.includes('journalTimes')) {
      const repository = {};
      for (const [, alias, variable] of body.query.matchAll(/(j\d+):object\(expression:\$(e\d+)\)/g)) {
        const expression = String(body.variables[variable]);
        const split = expression.indexOf(':');
        const ref = expression.slice(0, split);
        const files = ref === this.branch ? this.files : this.snapshots.get(ref);
        const prefix = expression.slice(split + 1).replace(/\/$/, '') + '/';
        const entries = [...(files || [])].filter(([file]) => file.startsWith(prefix) && !file.slice(prefix.length).includes('/'))
          .map(([file, entry]) => ({ name: file.slice(prefix.length), type: 'blob', object: { text: entry.text, isTruncated: false } }));
        repository[alias] = entries.length ? { entries } : null;
      }
      return ok(200, { data: { repository } });
    }
    if (body.query.includes('stateSnapshot')) {
      const split = body.variables.directory.indexOf(':');
      const files = this.snapshots.get(body.variables.directory.slice(0, split));
      const prefix = body.variables.directory.slice(split + 1).replace(/\/$/, '') + '/';
      const entries = [...(files || [])].filter(([file]) => file.startsWith(prefix) && !file.slice(prefix.length).includes('/'))
        .map(([file, entry]) => ({ name: file.slice(prefix.length), oid: entry.sha, type: 'blob', object: { text: entry.text, isTruncated: false } }));
      // One nested file asked for by its own expression (`extra`), as GitHub answers it: null when absent.
      const extra = body.variables.extra ? files?.get(body.variables.extra.slice(body.variables.extra.indexOf(':') + 1)) : undefined;
      return ok(200, { data: { repository: { snapshot: entries.length ? { entries } : null, ...(body.variables.extra ? { extra: extra ? { oid: extra.sha, text: extra.text, isTruncated: false } : null } : {}) } } });
    }
    // The boarding read: the default branch's head, when it was committed (mainCommittedAt, else long
    // ago) and its checks (mainHead, mainContexts), and each
    // pull request's head and branch, base, draft flag, body, changed files, newest hundred comments and checks.
    // The rows' verdict read: each pull request's newest hundred comments, oldest first (prComments).
    // The boarding read's task pages (boardingTasks): each issue's body, null for a number GitHub does not
    // have (with a NOT_FOUND error), and no body for a pull request; boardingTasksRefused refuses the read.
    // The row painter's page read (programme-row-paint.cjs readPages): each issue's number, title, body,
    // state and close time, and its newest edits' texts when asked (userContentEdits(first:N), as pageEdits keeps
    // them); a pull request as its type alone; a number GitHub does not have as null with a NOT_FOUND error.
    // paintPagesRefused refuses the read, so the painter reads over REST.
    if (body.query.includes('paintPages')) {
      if (this.paintPagesRefused) return ok(502, { message: 'Bad gateway' });
      const repository = {};
      const errors = [];
      const history = Number(/userContentEdits\(first:(\d+)\)/.exec(body.query)?.[1] || 0);
      for (const [, alias, number] of body.query.matchAll(/(i\d+): issueOrPullRequest\(number:(\d+)\)/g)) {
        const issue = this.issues.get(Number(number));
        if (issue) repository[alias] = { __typename: 'Issue', number: issue.number, title: issue.title, body: issue.body, state: issue.state === 'closed' ? 'CLOSED' : 'OPEN', closedAt: issue.closed_at || null,
          ...(history ? { userContentEdits: { nodes: this.pageEdits(issue).slice(0, history).map(edit => ({ diff: edit.diff })) } } : {}) };
        else if (this.prs.has(Number(number))) repository[alias] = { __typename: 'PullRequest' };
        else { repository[alias] = null; errors.push({ type: 'NOT_FOUND', path: ['repository', alias] }); }
      }
      return ok(200, { data: { repository }, ...(errors.length ? { errors } : {}) });
    }
    if (body.query.includes('boardingTasks')) {
      if (this.boardingTasksRefused) return ok(502, { message: 'Bad gateway' });
      const repository = {};
      const errors = [];
      for (const [, alias, number] of body.query.matchAll(/(t\d+): issueOrPullRequest\(number:(\d+)\)/g)) {
        const issue = this.issues.get(Number(number));
        if (issue) repository[alias] = { __typename: 'Issue', body: issue.body };
        else if (this.prs.has(Number(number))) repository[alias] = { __typename: 'PullRequest' };
        else { repository[alias] = null; errors.push({ type: 'NOT_FOUND', path: ['repository', alias] }); }
      }
      return ok(200, { data: { repository }, ...(errors.length ? { errors } : {}) });
    }
    if (/p\d+: pullRequest/.test(body.query) && body.query.includes('comments(last:100)') && !body.query.includes('toolkitMarker')) {
      if (this.prCommentsRefused) return ok(502, { message: 'Bad gateway' });
      const repository = {};
      for (const match of body.query.matchAll(/p(\d+): pullRequest/g)) {
        const pr = this.prs.get(Number(match[1]));
        repository[`p${match[1]}`] = pr ? { number: pr.number, comments: { nodes: this.commentsOf(pr.number).slice(-100).map(comment => ({ body: comment.body, ...authorOf(comment), authorAssociation: comment.author_association, createdAt: comment.created_at, updatedAt: comment.updated_at })) } } : null;
      }
      return ok(200, { data: { repository } });
    }
    // The login the boarding read asks for with the pull requests; viewerUnread answers without one.
    const viewer = body.query.includes('viewer{login}') ? { viewer: this.viewerUnread ? null : { login: this.login } } : {};
    if (/p\d+: pullRequest/.test(body.query) && body.query.includes('toolkitMarker')) {
      const repository = { defaultBranchRef: { name: 'main', target: { oid: this.mainHead || 'f'.repeat(40), committedDate: this.mainCommittedAt || '2026-01-01T00:00:00Z', statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: checkFacts.rolled(this.mainContexts || []) } } } },
        // The repository's risk-tier list at its default branch (riskTiersText), if a test sets one.
        riskTiers: typeof this.riskTiersText === 'string' ? { text: this.riskTiersText } : null,
        // Its census contract, likewise (sizeLimitText).
        sizeLimit: typeof this.sizeLimitText === 'string' ? { text: this.sizeLimitText } : null, ...folder };
      for (const match of body.query.matchAll(/p(\d+): pullRequest/g)) {
        const pr = this.prs.get(Number(match[1]));
        repository[`p${match[1]}`] = pr ? { number: pr.number, isDraft: pr.isDraft, headRefOid: pr.head, headRefName: pr.branch || '', baseRefName: pr.base || 'main', body: pr.body || '', ...mergeOf(pr, body.query),
          files: { pageInfo: { hasNextPage: (pr.files || []).length > 100 }, nodes: (pr.files || []).slice(0, 100).map(file => ({ path: file })) },
          comments: { nodes: this.commentsOf(pr.number).slice(-100).map(comment => ({ body: comment.body, ...authorOf(comment), authorAssociation: comment.author_association, createdAt: comment.created_at, updatedAt: comment.updated_at })) },
          commits: { nodes: [{ commit: { oid: pr.rollupOid, committedDate: pr.committedAt, ...(/\bmessage\b/.test(body.query) ? { message: pr.message ?? 'Work' } : {}), statusCheckRollup: { contexts: { pageInfo: { hasNextPage: pr.hasNextPage }, nodes: checkFacts.rolled(pr.contexts) } } } }] } } : null;
      }
      return ok(200, { data: { ...viewer, repository } });
    }
    if (/p\d+: pullRequest/.test(body.query)) {
      const repository = { defaultBranchRef: { name: 'main' }, ...folder };
      for (const match of body.query.matchAll(/p(\d+): pullRequest/g)) repository[`p${match[1]}`] = this.graphqlRoute({ query: `pullRequest { title mergeable mergeStateStatus committedDate }`, variables: { number: Number(match[1]) } }).json.data.repository.pullRequest;
      return ok(200, { data: { repository } });
    }
    if (/issues\(states: OPEN/.test(body.query)) return this.inventoryRoute(body);
    if (/closedByPullRequestsReferences/.test(body.query)) {
      const repository = {};
      const node = value => typeof value === 'object' ? { author: { login: this.login, __typename: 'User' }, ...value } : (() => {
        const pr = this.prs.get(value);
        return { __typename: 'PullRequest', number: value, title: pr?.title || '', body: pr?.body || '', state: pr?.state || 'OPEN', ...(/\bheadRefOid\b/.test(body.query) ? { headRefOid: pr?.head || null } : {}), merged: pr?.merged || false, mergedAt: pr?.mergedAt || null,
          mergeCommit: pr?.merged ? {oid:pr.head} : null, repository: { nameWithOwner: this.repository },
          author: { login: String(pr?.author || this.login).replace(/\[bot\]$/, ''), __typename: /\[bot\]$/.test(pr?.author || '') ? 'Bot' : 'User' } };
      })();
      const includeClosed=/includeClosedPrs:\s*true/.test(body.query) || body.variables?.includeClosedPrs===true;
      const fields=[...body.query.matchAll(/(i\d+): issue\(number: (\d+)\)/g)].map(([,alias,number])=>[alias,Number(number)]);
      if (/(?<!more: )issue\(number:\s*\$number\)/.test(body.query)) fields.push(['issue',body.variables.number]);
      // A follow-up page of one issue's links, from the cursors the last page returned.
      if (/more: issue\(number:\s*\$number\)/.test(body.query)) fields.push(['more',body.variables.number]);
      // One connection page of 100. A list longer than that pages with a cursor; a `...Truncated`
      // link stands for a list GitHub will not page further, so it has no cursor.
      const page = (list, after, truncated) => {
        const start = after ? Number(after) : 0;
        const more = list.length > start + 100;
        return { pageInfo: { hasNextPage: Boolean(truncated) || more, endCursor: more && !truncated ? String(start + 100) : null }, slice: list.slice(start, start + 100) };
      };
      for (const [alias, number] of fields) {
        const links = this.issuePrLinks.get(Number(number)) || {};
        const cursors = alias === 'more' ? body.variables : {};
        const closing = page(links.closing || [], cursors.closingAfter, links.closingTruncated);
        const timeline = page(links.timeline || [], cursors.timelineAfter, links.timelineTruncated);
        repository[alias] = this.issues.has(Number(number)) ? {
          closedByPullRequestsReferences: { pageInfo: closing.pageInfo, nodes: closing.slice.map(node).filter(pr=>includeClosed || (!pr.merged && pr.state==='OPEN')) },
          timelineItems: { pageInfo: timeline.pageInfo, nodes: timeline.slice.map(value => ({ source: node(value) })) },
        } : null;
      }
      return ok(200, { data: { repository } });
    }
    const pr = this.prs.get(body.variables.number);
    if (!pr) return ok(200, { data: { repository: { pullRequest: null } } });
    return ok(200, { data: { repository: { defaultBranchRef: { name: 'main' }, ...folder, pullRequest: {
      // Like GitHub, a field is returned only when the query asks for it.
      number: pr.number, ...(/\btitle\b/.test(body.query) ? { title: pr.title || '' } : {}), body: pr.body || '', state: pr.merged ? 'MERGED' : pr.state, isDraft: pr.isDraft, merged: pr.merged, headRefOid: pr.head, baseRefName: pr.base || 'main', ...mergeOf(pr, body.query),
      mergedAt: pr.mergedAt, mergeCommit: pr.merged ? {oid:pr.head} : null,
      commits: { nodes: [{ commit: { oid: pr.rollupOid, ...(/\bcommittedDate\b/.test(body.query) ? { committedDate: pr.committedAt } : {}), statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: pr.hasNextPage }, nodes: checkFacts.rolled(pr.contexts) } } } }] },
    } } } });
  }
}

// A child whose gate the controller assigned and, optionally, whose return it recorded and consumed.
// A G1 acceptance first records a G2 review PASSED at `head`, the live PR head it is checked against;
// a G2 consume is judged by a trusted PASS verdict at `head`, as the command line reads it from the PR.
function gatedChild(state, doc, { role = 'G1', assignment = `${role.toLowerCase()}-a1`, returnId = null, verdict = null, writer = null, parentDoc = null, head = 'c'.repeat(40) } = {}) {
  let next = state.assignGate(doc, { assignment, role });
  if (returnId) next = state.recordReturn(next, { returnId, assignment });
  if (verdict === 'ACCEPT' && role === 'G1') next = state.applyPatch('child', next, { review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head, verdict: 'PASSED' }] } }, { writer, parentDoc });
  if (verdict) next = state.consumeReturn(next, { returnId, verdict, writer, parentDoc, liveHead: head, review: { verdict: 'PASS', head, link: `verdict for ${head}` } });
  return next;
}

module.exports = { FakeGitHub, blobSha, gatedChild, topLevelEntries };
