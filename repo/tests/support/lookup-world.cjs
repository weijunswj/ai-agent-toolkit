'use strict';

// A made-up repository for the lookup tests: GitHub's answers as `gh` prints them, from records kept in
// memory that a test can edit, delete or make unreadable, and a copy in a folder of the test's own. The
// real sources, copy, finder and command read it; only the `gh` process is stood in for.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const scripts = path.resolve(__dirname, '../../scripts');
const { RecordNames } = require(path.join(scripts, 'toolkit-lookup-names.cjs'));
const { GitHubSource, SourceError } = require(path.join(scripts, 'toolkit-lookup-sources.cjs'));
const { DisposableCopy } = require(path.join(scripts, 'toolkit-lookup-copy.cjs'));
const { Lookup } = require(path.join(scripts, 'toolkit-lookup-finder.cjs'));
const { RecordSet } = require(path.join(scripts, 'toolkit-lookup-records.cjs'));
const command = require(path.join(scripts, 'toolkit-lookup.cjs'));

const REPOSITORY = 'example-owner/example-repo';
const START = '2026-12-01T00:00:00Z';

// A frozen fixture's tasks and comments as GitHub's raw items. A row's place on its page is kept: [ticked, text]
// rows stand in order, and [number, text] rows (open ones only) have ticked rows put where others stood.
function rawFixture(file, change = text => text) {
  const fixture = JSON.parse(change(fs.readFileSync(path.join(__dirname, '../fixtures/toolkit-lookup', file), 'utf8')));
  const numbered = fixture.changed !== undefined;
  const issues = fixture.tasks.map(task => {
    const lines = [];
    for (const [mark, text] of task.rows) {
      if (numbered) while (lines.length < mark - 1) lines.push('- [x] done');
      lines.push(`- [${!numbered && mark ? 'x' : ' '}] ${text}`);
    }
    return { number: task.number, title: task.title, state: task.state || 'open', created_at: task.created_at, body: `## DONE WHEN\n\n${lines.join('\n')}\n` };
  });
  return { fixture, issues, comments: fixture.comments };
}

class LookupWorld {
  constructor({ issues = [], comments = [], parents = [], reason = null, now = START, files = undefined } = {}) {
    this.now = Date.parse(now);
    this.directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lookup-world-'));
    this.calls = [];
    this.down = null;
    this.progress = '';
    this.names = new RecordNames({ parents, reason });
    this.context = { root: this.directory, repository: REPOSITORY, names: this.names, governed: parents.length > 0 };
    this.issues = issues.map(issue => this.#issue(issue));
    this.comments = comments.map(comment => this.#comment(comment));
    this.files = files;
    this.parts = (context, { receipts = false } = {}) => {
      const copy = new DisposableCopy({ repository: context.repository, directory: this.directory, now: () => this.now, ...(this.files ? { files: this.files } : {}) });
      const source = new GitHubSource({ repository: context.repository, run: (args, options) => this.gh(args, options), wait: async () => {} });
      return { copy, lookup: new Lookup({ copy, source, names: this.names, receipts, extras: this.extras || [], now: () => this.now }) };
    };
  }

  #issue({ number, title, body = '', state = 'open', created_at: at = START, association = 'OWNER', pull = false, merged = false }) {
    return { number, node_id: `I${number}`, title, body, state, created_at: at, updated_at: at, author_association: association, ...(pull ? { pull_request: { merged_at: merged ? at : null } } : {}) };
  }

  #comment({ id, issue, body, created_at: at = START, association = 'OWNER', type = 'User' }) {
    return { id, node_id: `C${id}`, user: { type }, issue_url: `https://api.github.com/repos/${REPOSITORY}/issues/${issue}`, body, created_at: at, updated_at: at, author_association: association };
  }

  tick(ms = 60 * 60 * 1000) { this.now += ms; }
  add(comment) { this.comments.push(this.#comment({ created_at: new Date(this.now).toISOString(), ...comment })); }
  edit(node, body) { Object.assign([...this.issues, ...this.comments].find(item => item.node_id === node), { body, updated_at: new Date(this.now).toISOString() }); }
  remove(node) { this.issues = this.issues.filter(item => item.node_id !== node); this.comments = this.comments.filter(item => item.node_id !== node); }

  // What `gh` prints for the calls the lookup makes. `down`: 'unreadable' fails at once, 'silent' never answers.
  async gh(args, { signal } = {}) {
    this.calls.push(args.join(' '));
    if (this.down === 'silent') return new Promise((resolve, reject) => { signal?.addEventListener('abort', () => reject(new SourceError('TIME_LIMIT', 'the time limit was reached'))); });
    if (this.down) throw new SourceError('UNREADABLE', 'error connecting to api.github.com');
    if (args[1] === 'graphql') return this.#nodes(args.filter(arg => arg.startsWith('ids[]=')).map(arg => arg.slice(6)));
    const url = new URL(args[1], 'https://api.github.com/');
    const list = url.pathname.endsWith('/issues/comments') ? this.comments : this.issues;
    const since = url.searchParams.get('since');
    const page = Number(url.searchParams.get('page'));
    const size = Number(url.searchParams.get('per_page'));
    return JSON.stringify(list.filter(item => !since || Date.parse(item.updated_at) >= Date.parse(since)).slice((page - 1) * size, page * size));
  }

  #nodes(ids) {
    const nodes = ids.map(id => {
      const item = [...this.issues, ...this.comments].find(entry => entry.node_id === id);
      if (!item) return null;
      const base = { id, body: item.body, createdAt: item.created_at, authorAssociation: item.author_association };
      if (item.issue_url) return { __typename: 'IssueComment', ...base, author: { __typename: item.user.type } };
      return { __typename: item.pull_request ? 'PullRequest' : 'Issue', ...base, number: item.number, title: item.title, state: item.pull_request?.merged_at ? 'MERGED' : item.state.toUpperCase(), merged: Boolean(item.pull_request?.merged_at) };
    });
    const errors = ids.filter((id, k) => !nodes[k]).map(id => ({ type: 'NOT_FOUND', message: `Could not resolve to a node with the global id of '${id}'` }));
    const text = JSON.stringify({ data: { nodes }, ...(errors.length ? { errors } : {}) });
    if (errors.length) throw Object.assign(new SourceError('UNREADABLE', 'gh: not found'), { stdout: text });
    return text;
  }

  // Runs the command as a person would: { code, text }.
  async command(...argv) {
    let text = '';
    const code = await command.main(argv, { write: part => { text += part; }, progress: part => { this.progress += part; }, context: this.context, parts: this.parts });
    return { code, text };
  }

  // Every record, as a search sees it with no copy or GitHub between.
  async records() {
    const { lookup } = this.parts(this.context);
    return new RecordSet((await lookup.build()).value, this.names);
  }

  close() { fs.rmSync(this.directory, { recursive: true, force: true }); }
}

module.exports = Object.freeze({ LookupWorld, REPOSITORY, rawFixture });
