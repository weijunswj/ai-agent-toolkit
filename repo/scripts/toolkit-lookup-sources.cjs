'use strict';

// Where the lookup (toolkit-lookup.cjs) reads records from. Each source only reads:
// - GitHubSource: a repository's tasks, pull requests and comments, through the signed-in `gh`;
// - DocumentSource: the Markdown files of the working folder, by section, read at each run, never kept;
// - CommitSource: the working folder's commit titles, for repositories with no record names of their own.
// Processes and file reads are asynchronous, so a caller with a time limit can stop them (`signal`).

const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
const { WRITERS } = require('../../skills/github-program-reconciler/scripts/writer-standing.cjs');
const { holdsRows } = require('./toolkit-lookup-records.cjs');

const PAGE = 100;
// Pages asked for at once in a full read: more gains little and meets GitHub's limit on quick requests.
const PAGES_AT_ONCE = 5;
const TRIES = 3;
const TRY_AGAIN_MS = 2000;
const OUTPUT_BYTES = 64 * 1024 * 1024;
const DOCUMENT_BYTES = 1024 * 1024;
const SECTION_TEXT = 4000;
const COMMITS = 2000;
// A changelog repeats what pull requests say, one line for each.
const CHANGELOG = /(?:^|\/)(?:changelog|changes|release[-_]?notes)(?:\.[^/]*)?(?:\/|$)/i;

// Why a read gave nothing: `code` is TIME_LIMIT when the caller's own limit ended it, else UNREADABLE.
class SourceError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Runs one program to its end and gives what it printed; a refusal keeps that text on the error.
function run(file, args, { signal, cwd } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new SourceError('TIME_LIMIT', 'the time limit was reached')); return; }
    execFile(file, args, { signal, cwd, encoding: 'utf8', windowsHide: true, maxBuffer: OUTPUT_BYTES, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } }, (error, stdout, stderr) => {
      if (!error) { resolve(stdout); return; }
      if (signal?.aborted) { reject(new SourceError('TIME_LIMIT', 'the time limit was reached')); return; }
      reject(Object.assign(new SourceError('UNREADABLE', firstLineOf(stderr) || error.code || 'it did not answer'), { stdout }));
    });
  });
}
const firstLineOf = text => String(text || '').split('\n').map(line => line.trim()).find(Boolean)?.slice(0, 160) || '';

const issueOf = raw => ({ id: raw.number, node: raw.node_id, number: raw.number, pull: Boolean(raw.pull_request), merged: Boolean(raw.pull_request?.merged_at),
  title: String(raw.title || ''), body: String(raw.body || ''), state: raw.state, created_at: raw.created_at, association: raw.author_association });
const commentOf = raw => ({ id: raw.id, node: raw.node_id, issue: Number(String(raw.issue_url).split('/').pop()), body: String(raw.body || ''), created_at: raw.created_at,
  association: raw.author_association, ...(raw.user?.type === 'Bot' ? { bot: true } : {}) });
// A comment is read when somebody who can write here posted it, and an app's when it holds rows it moved off a page.
const byWriter = comment => WRITERS.includes(comment.association) || (comment.bot === true && holdsRows(comment.body));

const CHECK = `query($ids:[ID!]!){nodes(ids:$ids){__typename id
  ... on Issue{number title body state createdAt authorAssociation}
  ... on PullRequest{number title body state merged createdAt authorAssociation}
  ... on IssueComment{body createdAt authorAssociation author{__typename}}}}`;

class GitHubSource {
  #repository; #run; #wait;

  // `repository`: "owner/name". `run(args, { signal })` runs gh and gives its output.
  constructor({ repository, run: runGh = (args, options) => run(resolveExecutable('gh'), args, options), wait = ms => new Promise(done => { setTimeout(done, ms); }) }) {
    this.#repository = repository;
    this.#run = runGh;
    this.#wait = wait;
  }

  async #page(list, query, page, signal) {
    const args = ['api', `repos/${this.#repository}/${list}?${query}&per_page=${PAGE}&page=${page}`];
    const items = JSON.parse(await this.#run(args, { signal }));
    if (!Array.isArray(items)) throw new SourceError('UNREADABLE', 'GitHub gave an answer of another shape');
    return items;
  }

  // One page, asked for again when GitHub fails once: a full read is a hundred pages and more.
  async #steadyPage(...args) {
    for (let tries = 1; ; tries += 1) {
      try { return await this.#page(...args); } catch (error) {
        if (error.code === 'TIME_LIMIT' || tries === TRIES) throw error;
        await this.#wait(TRY_AGAIN_MS * tries);
      }
    }
  }

  async #everyPage(list, query, { signal, onPage }) {
    const items = [];
    for (let first = 1; ; first += PAGES_AT_ONCE) {
      const pages = await Promise.all(Array.from({ length: PAGES_AT_ONCE }, (_, k) => this.#steadyPage(list, query, first + k, signal)));
      items.push(...pages.flat());
      onPage?.(items.length, list);
      if (pages.some(page => page.length < PAGE)) return items;
    }
  }

  // Everything, oldest first: what is added meanwhile lands at the end, and is asked for again next time.
  async all({ signal, onPage } = {}) {
    const query = 'sort=created&direction=asc';
    const issues = await this.#everyPage('issues', `state=all&${query}`, { signal, onPage });
    const comments = await this.#everyPage('issues/comments', query, { signal, onPage });
    return { issues: issues.map(issueOf), comments: comments.map(commentOf).filter(byWriter) };
  }

  // What changed since `since` (ISO time), page by page.
  async changed(since, { signal } = {}) {
    const read = async (list, extra) => {
      const items = [];
      for (let page = 1; ; page += 1) {
        const found = await this.#page(list, `${extra}sort=updated&direction=asc&since=${encodeURIComponent(since)}`, page, signal);
        items.push(...found);
        if (found.length < PAGE) return items;
      }
    };
    const [issues, comments] = await Promise.all([read('issues', 'state=all&'), read('issues/comments', '')]);
    return { issues: issues.map(issueOf), comments: comments.map(commentOf).filter(byWriter) };
  }

  // Reads the pages and comments with these ids as they stand now: { issues, comments, gone }. `kept` gives
  // a comment as the copy holds it, for its number and task, which GitHub does not repeat here. One GitHub
  // says it cannot find is `gone`; one it could not read for another reason makes the whole check fail.
  async check(nodes, kept, { signal } = {}) {
    const result = { issues: [], comments: [], gone: [] };
    for (let first = 0; first < nodes.length; first += PAGE) {
      const part = await this.#check(nodes.slice(first, first + PAGE), kept, signal);
      for (const key of Object.keys(result)) result[key].push(...part[key]);
    }
    return result;
  }

  async #check(nodes, kept, signal) {
    let text;
    try { text = await this.#run(['api', 'graphql', '-f', `query=${CHECK}`, ...nodes.flatMap(node => ['-f', `ids[]=${node}`])], { signal }); } catch (error) {
      // gh ends with an error when any id is not found, and still prints the rest.
      if (error.code === 'TIME_LIMIT' || !error.stdout) throw error;
      text = error.stdout;
    }
    const answer = JSON.parse(text);
    const found = answer?.data?.nodes;
    const errors = Array.isArray(answer?.errors) ? answer.errors : [];
    if (!Array.isArray(found) || found.length !== nodes.length || errors.some(error => error.type !== 'NOT_FOUND')) throw new SourceError('UNREADABLE', firstLineOf(errors[0]?.message) || 'GitHub gave an answer of another shape');
    const result = { issues: [], comments: [], gone: [] };
    found.forEach((item, k) => {
      if (!item) { result.gone.push(nodes[k]); return; }
      const base = { body: item.body, created_at: item.createdAt, author_association: item.authorAssociation, node_id: item.id };
      if (item.__typename === 'IssueComment') {
        const before = kept(item.id);
        const comment = commentOf({ ...base, user: { type: item.author?.__typename }, id: before?.id, issue_url: String(before?.issue) });
        if (before && byWriter(comment)) result.comments.push(comment); else result.gone.push(item.id);
        return;
      }
      const pull = item.__typename === 'PullRequest';
      result.issues.push(issueOf({ ...base, number: item.number, title: item.title, state: item.state === 'OPEN' ? 'open' : 'closed', ...(pull ? { pull_request: { merged_at: item.merged ? item.createdAt : null } } : {}) }));
    });
    return result;
  }
}

const git = (cwd, args, signal) => run(resolveExecutable('git'), ['-C', cwd, ...args], { signal });

// A heading without the spaces and closing marks at its end, read from the end once.
function headingText(text) {
  let end = text.length;
  while (end && ' \t#'.includes(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

// One record for each heading of a Markdown file, with the text up to the next heading.
function sectionsOf(file, text) {
  const sections = [];
  let fence = null;
  text.split(/\r?\n/).forEach((line, index) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence ? null : mark;
    const heading = fence || mark ? null : /^ {0,3}#{1,6}[ \t]+(.+)$/.exec(line);
    if (heading || !sections.length) sections.push({ line: index + 1, title: heading ? headingText(heading[1]) : path.posix.basename(file), lines: [] });
    if (!heading) sections.at(-1).lines.push(line);
  });
  return sections.map(({ line, title, lines }) => ({ key: `document ${file}:${line}`, kind: 'document', title, text: lines.join('\n').slice(0, SECTION_TEXT), at: null, path: `${file}:${line}` }))
    .filter(section => section.text.trim());
}

class DocumentSource {
  constructor({ root, readFile = fs.readFile, lstat = fs.lstat }) { Object.assign(this, { root, readFile, lstat }); }

  // Tracked Markdown files only: an untracked one may be a draft or private. A link is not followed.
  async records({ signal } = {}) {
    const files = (await git(this.root, ['ls-files', '-z', '--', '*.md'], signal)).split('\0').filter(file => file && !CHANGELOG.test(file));
    const read = await Promise.all(files.map(async file => {
      const full = path.join(this.root, file);
      try {
        const stat = await this.lstat(full);
        return stat.isFile() && stat.size <= DOCUMENT_BYTES ? sectionsOf(file, await this.readFile(full, { encoding: 'utf8', signal })) : [];
      } catch (error) {
        if (signal?.aborted) throw new SourceError('TIME_LIMIT', 'the time limit was reached');
        // Removed from the folder but not committed yet: there is nothing to point at.
        if (error.code === 'ENOENT') return [];
        throw new SourceError('UNREADABLE', `${file} could not be read`);
      }
    }));
    return read.flat();
  }
}

class CommitSource {
  constructor({ root }) { this.root = root; }

  async records({ signal } = {}) {
    const log = await git(this.root, ['log', '--no-merges', `--max-count=${COMMITS}`, '--format=%H%x09%ct%x09%s'], signal);
    return log.split('\n').filter(Boolean).map(line => {
      const [sha, at, ...title] = line.split('\t');
      return { key: `commit ${sha}`, kind: 'commit', title: title.join(' '), text: '', at: Number(at) * 1000, path: `commit/${sha}` };
    });
  }
}

module.exports = Object.freeze({ SourceError, GitHubSource, DocumentSource, CommitSource, sectionsOf });
