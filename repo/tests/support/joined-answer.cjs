'use strict';

// GitHub's side of a joined read (programme-joined-reads.cjs) on the GitHub stand-in: each field is answered from the
// stand-in's own answer to that read alone, hooks included, in the form GitHub's GraphQL API gives it. A read refused
// alone is an error of the whole call, as GitHub says it, and a file that is not there is null.

const PERMISSION = push => (push === true ? 'WRITE' : push === false ? 'READ' : null);
// Our own reads, each by the first field it asks for.
const OWN = [['paintPages', /\bi\d+: issueOrPullRequest/], ['taskFacts', /\bt\d+: issue\(/], ['journalTimes', /\bj\d+:object/], ['pageHistory', /\bissue: issueOrPullRequest/]];
const encoded = text => text.split('/').map(encodeURIComponent).join('/');

function fileNode({ json }) {
  if (Array.isArray(json)) return { __typename: 'Tree', entries: json.map(entry => ({ name: entry.name, oid: entry.sha, type: entry.type === 'file' ? 'blob' : 'tree' })) };
  const bytes = Buffer.from(json.content, 'base64');
  const text = bytes.toString('utf8');
  const isBinary = !Buffer.from(text, 'utf8').equals(bytes);
  return { __typename: 'Blob', oid: json.sha, isBinary, isTruncated: false, text: isBinary ? null : text };
}

// A pull request as GitHub's GraphQL API gives it, from the REST page or list entry.
function pullNode({ number, title = '', body, state, draft = false, merged_at: mergedAt = null, merge_commit_sha: mergeSha, user, head, base }) {
  const bot = /\[bot\]$/.test(user?.login || '');
  return { number, title, body: body ?? '', state: mergedAt ? 'MERGED' : state.toUpperCase(), isDraft: draft, merged: Boolean(mergedAt), mergedAt, mergeCommit: mergedAt ? { oid: mergeSha } : null,
    headRefOid: head?.sha, headRefName: head?.ref, baseRefName: base?.ref, baseRepository: base && { nameWithOwner: base.repo.full_name }, author: user ? { login: user.login.replace(/\[bot\]$/, ''), __typename: bot ? 'Bot' : 'User' } : null };
}

function joinedAnswer(github, { query, variables }) {
  const starts = [...query.matchAll(/\b(r\d+):(viewer|repository)\b/g)];
  const data = {}; const errors = [];
  const ask = (name, ...call) => {
    const response = github.request(...call);
    if (response.status !== 200 && response.status !== 404) errors.push({ message: response.json?.message || String(response.status), path: [name] });
    return response.status === 200 ? response : null;
  };
  starts.forEach((start, at) => {
    const [, name, kind] = start;
    const text = query.slice(start.index, starts[at + 1]?.index ?? query.length - 1).trim();
    const input = key => variables[`${name}_${key}`];
    if (kind === 'viewer') { const user = ask(name, 'GET', 'user'); data[name] = user && { login: user.json.login }; return; }
    const repository = `repos/${input('owner')}/${input('name')}`;
    const own = OWN.find(([, field]) => field.test(text))?.[0];
    if (!own && text.includes('{nameWithOwner ')) {
      const found = ask(name, 'GET', repository);
      data[name] = found && { nameWithOwner: found.json.full_name, isPrivate: found.json.private, visibility: found.json.private ? 'PRIVATE' : 'PUBLIC', viewerPermission: PERMISSION(found.json.permissions?.push) };
      if (!found) errors.push({ type: 'NOT_FOUND', path: [name] });
    } else if (text.includes('ref(qualifiedName:')) {
      const found = ask(name, 'GET', `${repository}/branches/${encodeURIComponent(input('branch').replace('refs/heads/', ''))}`);
      data[name] = { ref: found && { target: { oid: found.json.commit.sha, tree: { oid: found.json.commit.commit.tree.sha } } } };
    } else if (text.includes('commit:object(')) {
      // GitHub names no error for a commit it does not have: it is null.
      const listed = github.request('GET', `${repository}/commits/${input('sha')}/pulls?per_page=100`);
      if (![200, 422].includes(listed.status)) errors.push({ message: listed.json?.message || String(listed.status), path: [name] });
      data[name] = { commit: listed.status === 200 ? { oid: input('sha'), associatedPullRequests: { totalCount: listed.json.length, nodes: listed.json.map(pullNode) } } : null };
    } else if (text.includes('pull:pullRequest(')) {
      const found = ask(name, 'GET', `${repository}/pulls/${/pullRequest\(number:(\d+)\)/.exec(text)[1]}`);
      if (!found) errors.push({ type: 'NOT_FOUND', path: [name] });
      data[name] = { pull: found && pullNode(found.json) };
    } else if (text.includes('file:object(')) {
      const split = input('file').indexOf(':');
      const found = ask(name, 'GET', `${repository}/contents/${encoded(input('file').slice(split + 1))}?ref=${encodeURIComponent(input('file').slice(0, split))}`);
      data[name] = { file: found && fileNode(found) };
    } else {
      const body = text.slice(text.indexOf('{') + 1, text.lastIndexOf('}')).replaceAll(`$${name}_`, '$');
      const given = Object.fromEntries(Object.entries(variables).filter(([key]) => key.startsWith(`${name}_`)).map(([key, value]) => [key.slice(name.length + 1), value]));
      const found = ask(name, 'POST', 'graphql', { query: `query ${own}(){repository(){${body}}}`, variables: given });
      if (found?.json.errors) errors.push(...found.json.errors);
      data[name] = found?.json.data?.repository ?? null;
    }
  });
  return { data, ...(errors.length ? { errors } : {}) };
}

module.exports = Object.freeze({ joinedAnswer });
