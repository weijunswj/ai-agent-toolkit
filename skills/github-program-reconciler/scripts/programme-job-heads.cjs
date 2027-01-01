'use strict';

// The pull requests the jobs of one task returned on, read live from GitHub for the heads no sweep has seen yet. Two
// jobs of a task never work on one pull request (programme-jobs.cjs), and the sweep's list (private.pr_heads) says
// which head is whose only after a pass. The failures this prevents: a slice was started on, or returned on, the pull
// request the task's own builder had just returned on, because no pass had run in between; and on 22 December 2026
// passed reviews were refused and their jobs kept their lanes, because their pull requests landed with a merge
// train before any pass listed them (#1808 row 238). Reads only; a failed read throws, so the command that asked
// writes nothing.

const { taskPrHeads, withHeads, withRead } = require('./programme-jobs.cjs');
const { githubReads } = require('./programme-reads.cjs');

// Commits and pull requests one call reads at most. GitHub ends a call after 10 seconds: one of 50 took 4 to 5, and once 12 with the wait for it.
const AT_ONCE = 30;

const isSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

// One pull request and its commits, read from GitHub's REST pages. `failure(response, what)` makes the error a failed
// read throws.
class PullReads {
  #transport; #repository; #failure; #named = new Set();
  constructor({ transport, repository, failure }) {
    this.#transport = transport;
    this.#repository = repository;
    this.#failure = failure;
  }

  // The lists of `heads` and the pages of `numbers` a caller asks for next, in as few calls as they need
  // (programme-joined-reads.cjs); the signed-in account, which judges whose they are, rides along. The failure it prevents:
  // a return asked for every head of its task in a call of its own, 74 on one task, before it saved anything. Each read is
  // named once: named again it would lose the answer that waits for it, and be made twice.
  ahead({ heads = [], numbers = [] }) {
    // Loaded here: hooks load this file and never read ahead.
    const { readAhead } = require('./programme-joined-reads.cjs');
    const once = reads => reads.filter(([, endpoint]) => !this.#named.has(endpoint) && this.#named.add(endpoint));
    const reads = once([...heads.map(head => githubReads.commitPulls(this.#repository, head)), ...numbers.map(number => githubReads.pull(this.#repository, number))]);
    for (let at = 0; at < reads.length; at += AT_ONCE) readAhead(this.#transport, [...once([githubReads.user()]), ...reads.slice(at, at + AT_ONCE)]);
  }

  // The page as GitHub gives it, null for no such pull request.
  page(number) {
    const response = this.#transport.request(...githubReads.pull(this.#repository, number));
    if (response.status === 404) return null;
    if (response.status !== 200 || !response.json) throw this.#failure(response, `Reading PR #${number}`);
    return response.json;
  }

  // Its commits, as SHAs. GitHub lists at most 250 of them (three pages here).
  commits(number) {
    const commits = [];
    for (let page = 1; page <= 3; page += 1) {
      const response = this.#transport.request('GET', `repos/${this.#repository}/pulls/${number}/commits?per_page=100&page=${page}`);
      if (response.status !== 200 || !Array.isArray(response.json)) throw this.#failure(response, `Reading the commits of PR #${number}`);
      commits.push(...response.json.map(commit => commit?.sha));
      if (response.json.length < 100) break;
    }
    return commits;
  }
}

class JobHeads {
  #reader; #pullReads; #jobsOf; #facts; #claims; #trainCarried; #pulls = new Map(); #pages = new Map();
  // `reader` is the programme's ProgrammeGraphReader, `pullReads` a PullReads and `jobsOf` programme-state.cjs's own. `facts(raw)` gives a pull
  // request as GitHub sent it as { number, state, merge_sha, merged_at, head, train, body }, or null when it cannot be
  // read as one of this repository; `claims(facts, issue)` says whether it is the task's own; `trainCarried` is
  // issue-closure.cjs's.
  constructor({ reader, pullReads, jobsOf, facts, claims, trainCarried }) {
    this.#reader = reader;
    this.#pullReads = pullReads;
    this.#jobsOf = jobsOf;
    this.#facts = facts;
    this.#claims = claims;
    this.#trainCarried = trainCarried;
  }

  // The heads of every return on the task, with `atHead`, that the task does not know a pull request for:
  // [{ pr, head, now, record }], `now` true while the pull request is still at that head, `record` its entry in the
  // task's pull request list ({ number, state, merge_sha }) when it is the task's own, else null. One on no pull
  // request is left out.
  seen(doc, atHead = null) {
    const asks = [...new Set([atHead, ...this.#returned(doc)])].map(head => ({ doc, head, asked: head === atHead }));
    // A return is judged by an open pull request of the task next (`pull`): its page comes with the lists.
    this.#ahead(asks, [...this.#jobsOf(doc).open]);
    return asks.flatMap(({ head, asked }) => this.at(doc, head, { asked }));
  }
  #returned(doc) { return this.#jobsOf(doc).views().flatMap(({ doc: view }) => (view.gate?.returns || []).map(entry => entry.at_head)); }
  // The same for one head: [] or one entry. For the head a command is about (`asked`) a train's members are searched
  // by their commits too.
  at(doc, head, { asked = true } = {}) {
    return this.#unknown(doc, head) ? [this.#of(head, { known: taskPrHeads(doc).prs, issue: doc.issue, asked })].filter(Boolean) : [];
  }
  #unknown(doc, head) { return isSha(head) && !taskPrHeads(doc).headPr.has(head); }

  // What `at` will read for each of `asks` ({ doc, head, asked }), and the pages of `numbers`, together: every list and page,
  // then the members of the trains those lists name.
  #ahead(asks, numbers = []) {
    const unknown = asks.filter(({ doc, head }) => this.#unknown(doc, head));
    const pages = list => [...new Set(list)].filter(number => !this.#pages.has(number));
    this.#pullReads.ahead({ heads: [...new Set(unknown.map(({ head }) => head))].filter(head => !this.#pulls.has(head)), numbers: pages(numbers) });
    this.#pullReads.ahead({ numbers: pages(unknown.flatMap(({ head, asked }) => this.#rows(head, { ...this.#sorted(head), asked }).flatMap(({ rows }) => rows.map(row => row.pr)))) });
  }

  // The pull requests GitHub lists for `head`, read once.
  numbersAt(head) { return [...new Set(this.#listed(head).map(pr => pr.number))]; }
  // Pull request `number` as GitHub gave it, read once, or null: { state, head, train } and the rest of `facts`.
  pull(number) { return this.#page(number); }
  // Whether pull request `number`, read live, is task `issue`'s own.
  claimed(number, issue) { const pr = this.#page(number); return Boolean(pr && this.#claims(pr, issue)); }

  // The documents (Map: issue -> doc) with the pull request of each live cycle (programme-state.cjs liveCycles) as it is
  // now: the one a build returned on that no pass has listed yet, and those merged or closed since a pass listed them. Of
  // the task a start is for (`issue`) every return's is read, so a review or fix round on one of them is seen to be on it.
  cyclesNow(docs, cycles, issue) {
    const found = new Map(docs);
    const heads = cycles.filter(({ head }) => head !== null).map(({ issue: task, head }) => ({ doc: found.get(task), head, asked: true }));
    this.#ahead([...heads, ...(found.get(issue) ? this.#returned(found.get(issue)).map(head => ({ doc: found.get(issue), head, asked: false })) : [])], cycles.flatMap(({ pr }) => (pr === null ? [] : [pr])));
    if (found.get(issue)) found.set(issue, withHeads(found.get(issue), this.seen(found.get(issue))));
    for (const { issue: task, head } of cycles) if (head !== null) found.set(task, withHeads(found.get(task), this.at(found.get(task), head)));
    const ended = new Map(cycles.filter(({ pr }) => pr !== null).map(({ pr }) => [pr, { state: this.#page(pr)?.state }]).filter(([, { state }]) => ['MERGED', 'CLOSED'].includes(state)));
    return ended.size ? new Map([...found].map(([task, doc]) => [task, doc && withRead(doc, ended)])) : found;
  }

  #listed(head) {
    if (!this.#pulls.has(head)) this.#pulls.set(head, this.#reader.commitPulls(head).filter(pr => Number.isSafeInteger(pr?.number) && pr.number > 0));
    return this.#pulls.get(head);
  }
  #page(number) {
    if (!this.#pages.has(number)) { const raw = this.#pullReads.page(number); this.#pages.set(number, raw && this.#facts(raw)); }
    return this.#pages.get(number);
  }

  // The pull requests GitHub lists for `head`: the merge trains among them, the others, and which of those are at it now.
  #sorted(head) {
    const all = this.#listed(head).map(raw => ({ raw, facts: this.#facts(raw) }));
    const trains = all.filter(({ facts }) => facts?.train?.length);
    const pulls = all.filter(entry => !trains.includes(entry));
    return { trains: trains.map(({ facts }) => facts), pulls, at: pulls.filter(({ raw }) => raw.head?.sha === head) };
  }

  // The pull request `head` was made on: the one at it now, else the member of a merge train that brought it to main,
  // else the one that holds it and is not stacked on another that does, of several one not given up, then the task's own one opened first.
  // A merge train carries other pull requests, so it is nobody's.
  #of(head, { known, issue, asked }) {
    const { trains, pulls, at } = this.#sorted(head);
    if (!at.length) {
      const member = this.#carried(head, { rows: this.#rows(head, { trains, at, asked }), issue });
      if (member) return this.#entry(member.number, member, head, issue);
    }
    const below = pulls.filter(({ raw }) => !pulls.some(({ raw: other }) => other !== raw && other.head?.ref && other.head.ref === raw.base?.ref));
    const pull = (at.length ? at : below).sort((a, b) => (a.facts?.state === 'CLOSED') - (b.facts?.state === 'CLOSED') || known.has(b.raw.number) - known.has(a.raw.number) || a.raw.number - b.raw.number)[0];
    return pull ? this.#entry(pull.raw.number, pull.facts, head, issue) : null;
  }

  // The pull request a train carried at `head`. Once a train lands GitHub lists only the train for its members' heads.
  // The train's own table names each member with its boarded head; a return's head (`asked`) that is older than the
  // boarded one is matched by the commits of the task's own members.
  #carried(head, { rows: trains, issue }) {
    for (const { train, boarded, rows } of trains) {
      const members = rows.map(row => { const pr = this.#page(row.pr); return this.#trainCarried(train, pr, row.head) ? pr : null; });
      const member = boarded ? members[0] : members.find(pr => pr && this.#claims(pr, issue) && this.#pullReads.commits(pr.number).includes(head));
      if (member) return member;
    }
    return null;
  }
  // The table rows of each train that may name the member `head` is of: [{ train, boarded, rows }], none where a pull request
  // is at that head itself.
  #rows(head, { trains, at, asked }) {
    if (at.length || trains.some(train => train.head === head)) return [];
    return trains.map(train => {
      const boarded = train.train.find(row => row.head === head);
      return { train, boarded: Boolean(boarded), rows: boarded ? [boarded] : asked ? train.train : [] };
    });
  }

  #entry(number, facts, head, issue) {
    const record = facts && this.#claims(facts, issue) ? { number, state: facts.state, merge_sha: facts.merge_sha } : null;
    return { pr: number, head, now: facts?.head === head, record };
  }
}

module.exports = Object.freeze({ JobHeads, PullReads });
