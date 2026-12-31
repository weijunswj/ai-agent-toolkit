'use strict';

// Several reads of a programme command as one GraphQL call, so one start of `gh` answers them all. The failure it
// prevents: a command made twenty and more calls one after another for one save, each a start of `gh` and a wait for
// GitHub, so a save took a quarter of a minute on a quiet computer and minutes on a full one.
//
// `joinedCalls(transport)` is the transport with one more way to call: `ahead(reads)` names reads a command is about to
// make. The first of them it asks for makes one call for all that can share one; each other one then takes its answer from
// that call, once. It is a hint and never an answer of its own: a read the joined call did not answer is asked alone, when
// it is asked for, and so is any second read of the same thing. The call is made once whatever becomes of it, so a lost
// one costs its own time and no more. Every write first drops every answer not taken yet, so no read made before a write
// is ever taken after it. A transport without `ahead` (a refresh pass's, the cloud sweep's) makes every call as it comes:
// callers use `readAhead`, which works on both.
//
// A check that stands right before a write is no such hint: its answer must be the last thing GitHub said before that
// write. `latest(reads)` (`readLatest`) names those. An answer already here is good for one only while the call it came
// with is the newest one made, up to the moment it is taken; with any other call since, it is asked for again. So reads
// far apart in the code can share one call, and one that had to be asked for in between never makes a check older.
//
// Each read keeps the form its caller sends and reads back. A joined answer gives a read none, wherever it does not prove
// one: the call failed or named any error, a value is missing or has another form than GitHub gives it, or a file's text is
// not the very bytes its blob id names (a binary, cut or re-coded one). A file that is not there is said (404) only when
// the same call read another file at the same place in history.

const { createHash } = require('node:crypto');
const { userOf } = require('./writer-standing.cjs');

const isText = value => typeof value === 'string' && value !== '';
const isSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const CAN_PUSH = new Map([['ADMIN', true], ['MAINTAIN', true], ['WRITE', true], ['TRIAGE', false], ['READ', false]]);
// Our own GraphQL reads that may ride along, each with what one of its fields holds where it can be read. The whole
// board's (stateSnapshot) takes GitHub seconds, so it is asked alone.
const edited = (node, ask) => !ask.includes('userContentEdits') || Array.isArray(node.userContentEdits?.nodes);
const isPage = (node, ask) => typeof node?.body === 'string' && isText(node.state) && edited(node, ask);
const RIDES = new Map([
  ['paintPages', (node, ask, field) => node?.__typename === 'PullRequest'
    || (node?.__typename === 'Issue' && field === `i${node.number}` && typeof node.title === 'string' && isPage(node, ask))],
  // A folder that is not there is null.
  ['journalTimes', node => node === null || (Array.isArray(node?.entries) && node.entries.every(entry => isText(entry?.name) && KINDS.has(entry.type)))],
  ['pageHistory', isPage],
  ['taskFacts', (node, ask, field) => field === `t${node?.number}` && Array.isArray(node.comments?.nodes) && Array.isArray(node.blockedBy?.nodes)],
]);
const RIDE = /^query (\w+)\(([^)]*)\)\s*\{\s*repository\(owner:\$owner,name:\$name\)\s*\{([\s\S]*)\}\s*\}\s*$/;
const RIDE_FIELD = /\b(\w+): ?(?:issueOrPullRequest|issue|object)\(/g;
const FILE = '__typename ... on Blob{oid isBinary isTruncated text} ... on Tree{entries{name type oid}}';
const KINDS = new Map([['blob', 'file'], ['tree', 'dir']]);
const VISIBILITIES = new Set(['PUBLIC', 'PRIVATE', 'INTERNAL']);
const PULL = 'number title body state isDraft merged mergedAt mergeCommit{oid} headRefOid headRefName baseRefName baseRepository{nameWithOwner} author{login __typename}';
const PULL_STATES = new Map([['OPEN', 'open'], ['CLOSED', 'closed'], ['MERGED', 'closed']]);

const ok = json => ({ status: 200, json });
const blobId = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

function listAnswer(entries) {
  if (!Array.isArray(entries) || !entries.every(entry => isText(entry?.name) && KINDS.has(entry.type) && isSha(entry.oid))) return null;
  return ok(entries.map(({ name, type, oid }) => ({ name, sha: oid, type: KINDS.get(type) })));
}

function fileAnswer(node) {
  if (node?.__typename === 'Tree') return listAnswer(node.entries);
  if (node?.__typename !== 'Blob' || node.isBinary !== false || node.isTruncated !== false || typeof node.text !== 'string') return null;
  const bytes = Buffer.from(node.text, 'utf8');
  return blobId(bytes) === node.oid ? ok({ sha: node.oid, size: bytes.length, encoding: 'base64', content: bytes.toString('base64') }) : null;
}

function repositoryAnswer({ nameWithOwner, isPrivate, visibility, viewerPermission }) {
  if (!isText(nameWithOwner) || typeof isPrivate !== 'boolean' || !VISIBILITIES.has(visibility) || !CAN_PUSH.has(viewerPermission)) return null;
  return ok({ full_name: nameWithOwner, private: isPrivate, visibility: visibility.toLowerCase(), permissions: { push: CAN_PUSH.get(viewerPermission) } });
}

function branchAnswer({ ref }) {
  const [head, tree] = [ref?.target?.oid, ref?.target?.tree?.oid];
  return isSha(head) && isSha(tree) ? ok({ commit: { sha: head, commit: { tree: { sha: tree } } } }) : null;
}

// A pull request as GitHub's REST pages give it, with what the programme's readers take of it (programme-state.cjs graphPr,
// programme-job-heads.cjs). GitHub's test merge of an open one is left out: no reader takes it.
function pullOf(node) {
  const { number, title, body, state, merged, mergedAt, author } = node || {};
  const landed = state === 'MERGED';
  if (!Number.isSafeInteger(number) || typeof title !== 'string' || typeof body !== 'string' || !PULL_STATES.has(state) || typeof node.isDraft !== 'boolean' || merged !== landed
    || (landed ? !Number.isFinite(Date.parse(mergedAt)) || !isSha(node.mergeCommit?.oid) : mergedAt !== null) || !isText(author?.login) || !isText(author.__typename)
    || ![node.headRefName, node.baseRefName, node.baseRepository?.nameWithOwner].every(isText) || !isSha(node.headRefOid)) return null;
  return { number, title, body: body || null, state: PULL_STATES.get(state), draft: node.isDraft, merged_at: mergedAt, ...(landed ? { merge_commit_sha: node.mergeCommit.oid } : {}),
    user: userOf(author), head: { ref: node.headRefName, sha: node.headRefOid }, base: { ref: node.baseRefName, repo: { full_name: node.baseRepository.nameWithOwner } } };
}

// The pull requests of commit `sha`: a list only where GitHub gave the whole of it, for that very commit.
function commitPullsAnswer(commit, sha) {
  const { totalCount, nodes } = commit?.associatedPullRequests || {};
  if (commit?.oid !== sha || !Array.isArray(nodes) || totalCount !== nodes.length) return null;
  const pulls = nodes.map(pullOf);
  return pulls.includes(null) ? null : ok(pulls);
}

function pullAnswer(node, number) {
  const pull = node?.number === number ? pullOf(node) : null;
  return pull && ok(pull);
}

// The reads of one repository GraphQL can answer: `ask` its fields, with `inputs` as their variables, `tell` what its
// piece of the answer says, and `at` the place in history a file is read at.
const REPOSITORY = /^repos\/([^/?]+)\/([^/?]+)$/;
const BRANCH = /^repos\/([^/?]+)\/([^/?]+)\/branches\/([^/?]+)$/;
const CONTENTS = /^repos\/([^/?]+)\/([^/?]+)\/contents\/([^?]+)\?ref=([^&]+)$/;
const COMMIT_PULLS = /^repos\/([^/?]+)\/([^/?]+)\/commits\/([0-9a-f]{40})\/pulls\?per_page=100$/;
const PULL_PAGE = /^repos\/([^/?]+)\/([^/?]+)\/pulls\/([1-9][0-9]*)$/;
function askOf([method, endpoint, body]) {
  if (method === 'POST' && endpoint === 'graphql') {
    const [, name, declared, ask] = RIDE.exec(String(body?.query || '')) || [];
    const fits = RIDES.get(name);
    if (!fits) return null;
    const fields = [...ask.matchAll(RIDE_FIELD)].map(field => field[1]);
    return { declared, ask, inputs: body.variables, tell: repository => (fields.length && fields.every(field => fits(repository[field], ask, field)) ? ok({ data: { repository } }) : null) };
  }
  if (method !== 'GET' || body !== undefined) return null;
  if (endpoint === 'user') return { viewer: true };
  const of = ([, owner, name], more, ask, tell, at = null) => ({ ask, tell, at, inputs: { owner: decodeURIComponent(owner), name: decodeURIComponent(name), ...more },
    declared: ['owner', 'name', ...Object.keys(more)].map(input => `$${input}:String!`).join(',') });
  let match = REPOSITORY.exec(endpoint);
  if (match) return of(match, {}, 'nameWithOwner isPrivate visibility viewerPermission', repositoryAnswer);
  match = BRANCH.exec(endpoint);
  if (match) return of(match, { branch: `refs/heads/${decodeURIComponent(match[3])}` }, 'ref(qualifiedName:$branch){target{oid ... on Commit{tree{oid}}}}', branchAnswer);
  match = COMMIT_PULLS.exec(endpoint);
  if (match) return of(match, { sha: match[3] }, `commit:object(expression:$sha){... on Commit{oid associatedPullRequests(first:100){totalCount nodes{${PULL}}}}}`, ({ commit }) => commitPullsAnswer(commit, match[3]));
  match = PULL_PAGE.exec(endpoint);
  if (match) return of(match, {}, `pull:pullRequest(number:${match[3]}){${PULL}}`, ({ pull }) => pullAnswer(pull, Number(match[3])));
  match = CONTENTS.exec(endpoint);
  if (!match) return null;
  const ref = decodeURIComponent(match[4]);
  return of(match, { file: `${ref}:${match[3].split('/').map(decodeURIComponent).join('/')}` }, `file:object(expression:$file){${FILE}}`, ({ file }) => fileAnswer(file), `${match[1]}/${match[2]}@${ref}`);
}

const viewerAnswer = viewer => (isText(viewer.login) ? ok({ login: viewer.login }) : null);

// One GraphQL call of several asks, each under a name of its own; the same read twice is asked for once.
function joinedCall(parts) {
  const [declared, fields, variables, names] = [[], [], {}, new Map()];
  for (const part of parts) {
    const key = JSON.stringify(part.read);
    part.name = names.get(key) || `r${names.size}`;
    if (names.has(key)) continue;
    names.set(key, part.name);
    if (part.viewer) { fields.push(`${part.name}:viewer{login}`); continue; }
    const own = text => text.replace(/\$(\w+)/g, (_, input) => `$${part.name}_${input}`);
    declared.push(own(part.declared));
    fields.push(own(`${part.name}:repository(owner:$owner,name:$name){${part.ask}}`));
    for (const [input, value] of Object.entries(part.inputs)) variables[`${part.name}_${input}`] = value;
  }
  return ['POST', 'graphql', { query: `query joinedReads${declared.length ? `(${declared.join(',')})` : ''}{${fields.join(' ')}}`, variables }];
}

function answersOf(parts, response) {
  const errors = response.json?.errors;
  const data = response.status === 200 && (!errors || (Array.isArray(errors) && !errors.length)) ? response.json?.data : null;
  const said = part => { const piece = data?.[part.name]; return piece ? (part.viewer ? viewerAnswer : part.tell)(piece) : null; };
  const answers = parts.map(said);
  const seen = new Set(parts.filter((part, at) => part.at && answers[at]).map(part => part.at));
  return parts.map((part, at) => {
    const gone = seen.has(part.at) && data[part.name]?.file === null;
    const answer = gone ? { status: 404, json: { message: 'Not Found' } } : answers[at];
    return answer && Object.defineProperty(answer, 'headers', { value: response.headers, enumerable: false });
  });
}

// The reads among `reads` that one call can answer: { call, reads, answers(response) }, one answer or null per read. Null
// for fewer than two.
function joinReads(reads) {
  const parts = reads.map(read => ({ read, ...askOf(read) })).filter(part => part.ask || part.viewer);
  return parts.length < 2 ? null : { call: joinedCall(parts), reads: parts.map(part => part.read), answers: response => answersOf(parts, response) };
}

// Whether a call only reads: a GET, a HEAD or a GraphQL call that is no mutation.
function readsOnly(method, endpoint, body) {
  const verb = String(method || '').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return true;
  return endpoint === 'graphql' && !/^\s*mutation\b/.test(String(body?.query || ''));
}
const keyOf = (method, endpoint, body) => JSON.stringify([String(method).toUpperCase(), endpoint, body ?? null]);

function joinedCalls(transport) {
  // The answers here by read, oldest first: { answer(), newest(), last }, `last` for one a check before a write stands on.
  const waiting = new Map();
  let calls = 0;
  const send = (...call) => { calls += 1; return transport.request(...call); };
  // The answers of one joined call, asked for at the first use and kept however it ended. A call not made yet will be the
  // newest one when it is.
  const made = joined => {
    let answers = null, call = null;
    return {
      newest: () => call === null || call === calls,
      answer: at => {
        if (!answers) {
          answers = [];
          try { answers = joined.answers(send(...joined.call)); } catch (error) { if (!error.code) throw error; } finally { call = calls; }
        }
        return answers[at];
      },
    };
  };
  return Object.assign(Object.create(transport), {
    ahead(reads) {
      for (const [method, endpoint, body] of reads) if (!readsOnly(method, endpoint, body)) throw new TypeError(`${method} ${endpoint} is no read, so it is never made ahead.`);
      // A read named again gives its newer answers only.
      for (const read of reads) waiting.delete(keyOf(...read));
      const joined = joinReads(reads);
      if (!joined) return;
      const { newest, answer } = made(joined);
      joined.reads.forEach((read, at) => { const key = keyOf(...read); waiting.set(key, [...(waiting.get(key) || []), { newest, answer: () => answer(at), last: false }]); });
    },
    latest(reads) {
      const keys = [...new Set(reads.map(read => keyOf(...read)))];
      const here = key => (waiting.get(key) || []).filter(kept => kept.newest());
      if (!keys.every(key => here(key).length)) this.ahead(reads);
      for (const key of keys) if (waiting.has(key)) waiting.set(key, here(key).map(kept => ({ ...kept, last: true })));
    },
    request(...call) {
      if (!readsOnly(...call)) waiting.clear();
      const kept = waiting.get(keyOf(...call))?.shift();
      // Asking for it makes its joined call, where nothing made that one yet.
      const answer = kept?.answer();
      return answer && (!kept.last || kept.newest()) ? answer : send(...call);
    },
  });
}

function readAhead(transport, reads) { if (typeof transport.ahead === 'function') transport.ahead(reads); }

// The reads a write right after them stands on: see `latest` above.
function readLatest(transport, reads) { if (typeof transport.latest === 'function') transport.latest(reads); }

module.exports = Object.freeze({ joinReads, joinedCalls, readAhead, readLatest, readsOnly });
