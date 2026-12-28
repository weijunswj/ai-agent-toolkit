'use strict';

// Several reads of a programme command as one GraphQL call, so one start of `gh` answers them all. Each read keeps the
// form its caller sends and reads back: a piece of the joined answer is turned into the answer GitHub gives that read
// alone. `joinReads(reads)` gives { joined, alone }: `alone` are the reads to make one by one, `joined` is null for
// fewer than two, else { call, reads, answers(response) } with one answer per read.
//
// An answer is null, and its reader then asks alone, wherever the joined call does not prove it: the call failed or named
// any error, a value is missing, or a file's text is not the very bytes its blob id names (a binary, cut or re-coded one).
// A file that is not there is said (404) only when the same call read another file at the same place in history.

const { createHash } = require('node:crypto');

const SHA = /^[0-9a-f]{40}$/;
const CAN_PUSH = new Map([['ADMIN', true], ['MAINTAIN', true], ['WRITE', true], ['TRIAGE', false], ['READ', false]]);
// Our own GraphQL reads that may ride along. The whole board's (stateSnapshot) takes GitHub seconds, so it runs alone.
const RIDES = /^query (?:paintPages|journalTimes|pageHistory)\(([^)]*)\)\s*\{\s*repository\(owner:\$owner,name:\$name\)\s*\{([\s\S]*)\}\s*\}\s*$/;
const FILE = '__typename ... on Blob{oid isBinary isTruncated text} ... on Tree{entries{name type oid}}';
const KINDS = new Map([['blob', 'file'], ['tree', 'dir']]);

const ok = json => ({ status: 200, json });
const blobId = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

function fileAnswer(node) {
  if (node?.__typename === 'Tree') return ok(node.entries.map(({ name, type, oid }) => ({ name, sha: oid, type: KINDS.get(type) || type })));
  if (node?.__typename !== 'Blob' || node.isBinary !== false || node.isTruncated !== false || typeof node.text !== 'string') return null;
  const bytes = Buffer.from(node.text, 'utf8');
  return blobId(bytes) === node.oid ? ok({ sha: node.oid, encoding: 'base64', content: bytes.toString('base64') }) : null;
}

function repositoryAnswer({ nameWithOwner, isPrivate, visibility, viewerPermission }) {
  if (typeof isPrivate !== 'boolean' || !CAN_PUSH.has(viewerPermission)) return null;
  return ok({ full_name: nameWithOwner, private: isPrivate, visibility: String(visibility).toLowerCase(), permissions: { push: CAN_PUSH.get(viewerPermission) } });
}

function branchAnswer({ ref }) {
  const [head, tree] = [ref?.target?.oid, ref?.target?.tree?.oid];
  return SHA.test(head) && SHA.test(tree) ? ok({ commit: { sha: head, commit: { tree: { sha: tree } } } }) : null;
}

// The reads of one repository GraphQL can answer: `ask` its fields, with `inputs` as their variables, `tell` what its
// piece of the answer says, and `at` the place in history a file is read at.
const REPOSITORY = /^repos\/([^/?]+)\/([^/?]+)$/;
const BRANCH = /^repos\/([^/?]+)\/([^/?]+)\/branches\/([^/?]+)$/;
const CONTENTS = /^repos\/([^/?]+)\/([^/?]+)\/contents\/([^?]+)\?ref=([^&]+)$/;
function askOf([method, endpoint, body]) {
  if (method === 'POST' && endpoint === 'graphql') {
    const found = RIDES.exec(String(body?.query || ''));
    return found && { declared: found[1], ask: found[2], inputs: body.variables, tell: repository => ok({ data: { repository } }) };
  }
  if (method !== 'GET' || body !== undefined) return null;
  if (endpoint === 'user') return { viewer: true };
  const of = ([, owner, name], more, ask, tell, at = null) => ({ ask, tell, at, inputs: { owner: decodeURIComponent(owner), name: decodeURIComponent(name), ...more },
    declared: ['owner', 'name', ...Object.keys(more)].map(input => `$${input}:String!`).join(',') });
  let match = REPOSITORY.exec(endpoint);
  if (match) return of(match, {}, 'nameWithOwner isPrivate visibility viewerPermission', repositoryAnswer);
  match = BRANCH.exec(endpoint);
  if (match) return of(match, { branch: `refs/heads/${decodeURIComponent(match[3])}` }, 'ref(qualifiedName:$branch){target{oid ... on Commit{tree{oid}}}}', branchAnswer);
  match = CONTENTS.exec(endpoint);
  if (!match) return null;
  const ref = decodeURIComponent(match[4]);
  return of(match, { file: `${ref}:${match[3].split('/').map(decodeURIComponent).join('/')}` }, `file:object(expression:$file){${FILE}}`, ({ file }) => fileAnswer(file), `${match[1]}/${match[2]}@${ref}`);
}

const viewerAnswer = viewer => (typeof viewer.login === 'string' ? ok({ login: viewer.login }) : null);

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
  const data = response.status === 200 && !response.json?.errors?.length ? response.json?.data : null;
  const said = part => { const piece = data?.[part.name]; return piece ? (part.viewer ? viewerAnswer : part.tell)(piece) : null; };
  const answers = parts.map(said);
  const seen = new Set(parts.filter((part, at) => part.at && answers[at]).map(part => part.at));
  return parts.map((part, at) => {
    const gone = seen.has(part.at) && data[part.name]?.file === null;
    const answer = gone ? { status: 404, json: { message: 'Not Found' } } : answers[at];
    return answer && Object.defineProperty(answer, 'headers', { value: response.headers, enumerable: false });
  });
}

function joinReads(reads) {
  const parts = []; const alone = [];
  for (const read of reads) {
    const ask = askOf(read);
    if (ask) parts.push({ read, ...ask }); else alone.push(read);
  }
  if (parts.length < 2) return { joined: null, alone: reads };
  return { joined: { call: joinedCall(parts), reads: parts.map(part => part.read), answers: response => answersOf(parts, response) }, alone };
}

module.exports = Object.freeze({ joinReads });
