'use strict';

// The pull requests the jobs of one task returned on, read live from GitHub for the heads no sweep has seen yet. Two
// jobs of a task never work on one pull request (programme-jobs.cjs), and the sweep's list (private.pr_heads) says
// which head is whose only after a pass. The failures this prevents: a slice was started on, or returned on, the pull
// request the task's own builder had just returned on, because no pass had run in between; and on 22 December 2026
// passed reviews were refused and their jobs kept their lanes, because their pull requests landed with a merge
// train before any pass listed them (#1808 row 238). Reads only; a failed read throws, so the command that asked
// writes nothing.

const { taskPrHeads, withEnded, withHeads } = require('./programme-jobs.cjs');

const isSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

// One pull request and its commits, read from GitHub's REST pages. `failure(response, what)` makes the error a failed
// read throws.
class PullReads {
  #transport; #repository; #failure;
  constructor({ transport, repository, failure }) {
    this.#transport = transport;
    this.#repository = repository;
    this.#failure = failure;
  }

  // The page as GitHub gives it, null for no such pull request.
  page(number) {
    const response = this.#transport.request('GET', `repos/${this.#repository}/pulls/${number}`);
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
    const heads = this.#jobsOf(doc).views().flatMap(({ doc: view }) => (view.gate?.returns || []).map(entry => entry.at_head));
    return [...new Set([atHead, ...heads])].flatMap(head => this.at(doc, head, { asked: head === atHead }));
  }
  // The same for one head: [] or one entry. For the head a command is about (`asked`) a train's members are searched
  // by their commits too.
  at(doc, head, { asked = true } = {}) {
    const { prs, headPr } = taskPrHeads(doc);
    return isSha(head) && !headPr.has(head) ? [this.#of(head, { known: prs, issue: doc.issue, asked })].filter(Boolean) : [];
  }

  // The pull requests GitHub lists for `head`, read once.
  numbersAt(head) { return [...new Set(this.#listed(head).map(pr => pr.number))]; }
  // Whether pull request `number`, read live, is task `issue`'s own.
  claimed(number, issue) { const pr = this.#page(number); return Boolean(pr && this.#claims(pr, issue)); }

  // The documents (Map: issue -> doc) with the pull request of each live cycle (programme-state.cjs liveCycles) as it is
  // now: the one a build returned on that no pass has listed yet, and those merged or closed since a pass listed them. Of
  // the task a start is for (`issue`) every return's is read, so a review or fix round on one of them is seen to be on it.
  cyclesNow(docs, cycles, issue) {
    const found = new Map(docs);
    if (found.get(issue)) found.set(issue, withHeads(found.get(issue), this.seen(found.get(issue))));
    for (const { issue: task, head } of cycles) if (head !== null) found.set(task, withHeads(found.get(task), this.at(found.get(task), head)));
    const ended = new Map(cycles.filter(({ pr }) => pr !== null).map(({ pr }) => [pr, this.#page(pr)?.state]).filter(([, state]) => ['MERGED', 'CLOSED'].includes(state)));
    return ended.size ? new Map([...found].map(([task, doc]) => [task, doc && withEnded(doc, ended)])) : found;
  }

  #listed(head) {
    if (!this.#pulls.has(head)) this.#pulls.set(head, this.#reader.commitPulls(head).filter(pr => Number.isSafeInteger(pr?.number) && pr.number > 0));
    return this.#pulls.get(head);
  }
  #page(number) {
    if (!this.#pages.has(number)) { const raw = this.#pullReads.page(number); this.#pages.set(number, raw && this.#facts(raw)); }
    return this.#pages.get(number);
  }

  // The pull request `head` was made on: the one at it now, else the member of a merge train that brought it to main,
  // else the one that holds it and is not stacked on another that does, of several the task's own one opened first.
  // A merge train carries other pull requests, so it is nobody's.
  #of(head, { known, issue, asked }) {
    const all = this.#listed(head).map(raw => ({ raw, facts: this.#facts(raw) }));
    const trains = all.filter(({ facts }) => facts?.train?.length);
    const pulls = all.filter(entry => !trains.includes(entry));
    const at = pulls.filter(({ raw }) => raw.head?.sha === head);
    if (!at.length) {
      const member = this.#carried(head, { trains: trains.map(({ facts }) => facts), issue, asked });
      if (member) return this.#entry(member.number, member, head, issue);
    }
    const below = pulls.filter(({ raw }) => !pulls.some(({ raw: other }) => other !== raw && other.head?.ref && other.head.ref === raw.base?.ref));
    const pull = (at.length ? at : below).sort((a, b) => known.has(b.raw.number) - known.has(a.raw.number) || a.raw.number - b.raw.number)[0];
    return pull ? this.#entry(pull.raw.number, pull.facts, head, issue) : null;
  }

  // The pull request a train carried at `head`. Once a train lands GitHub lists only the train for its members' heads.
  // The train's own table names each member with its boarded head; a return's head (`asked`) that is older than the
  // boarded one is matched by the commits of the task's own members.
  #carried(head, { trains, issue, asked }) {
    if (trains.some(train => train.head === head)) return null;
    for (const train of trains) {
      const live = row => { const pr = this.#page(row.pr); return this.#trainCarried(train, pr, row.head) ? pr : null; };
      const boarded = train.train.find(row => row.head === head);
      const member = boarded ? live(boarded)
        : asked ? train.train.map(live).find(pr => pr && this.#claims(pr, issue) && this.#pullReads.commits(pr.number).includes(head)) : null;
      if (member) return member;
    }
    return null;
  }

  #entry(number, facts, head, issue) {
    const record = facts && this.#claims(facts, issue) ? { number, state: facts.state, merge_sha: facts.merge_sha } : null;
    return { pr: number, head, now: facts?.head === head, record };
  }
}

module.exports = Object.freeze({ JobHeads, PullReads });
