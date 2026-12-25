'use strict';

// The lookup (toolkit-lookup.cjs): which records to show for a topic, a name or a new decision
// (RecordFinder), and reading them so that nothing is shown as current that GitHub has since changed
// (Lookup). The parts it puts together are passed in.

const { TopicSearch } = require('./toolkit-lookup-index.cjs');
const { VERDICT, headerLines } = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const { DECIDING, RecordSet, firstLine, mayBeCut } = require('./toolkit-lookup-records.cjs');
const { SourceError } = require('./toolkit-lookup-sources.cjs');

// Shown for a topic: the closest rows and decisions first, then the closest of anything else.
const DECIDING_SHOWN = 5;
const OTHERS_SHOWN = 3;
const SHOWN = DECIDING_SHOWN + OTHERS_SHOWN;
// Checked on GitHub beyond those shown, so one that was deleted has a checked one to take its place.
const SPARE = 2;
// Decisions made just before or after one on the same task often belong to it. On a task with more of
// them than this, such as a programme's parent, the next one is about something else.
const NEIGHBOUR_TASK_RECORDS = 100;
const NEIGHBOUR_MS = 24 * 60 * 60 * 1000;
const AFFECTED_SHOWN = 30;
const LINKED_SHOWN = 20;
// Of the names a row holds, those its line gives.
const NAMES_SHOWN = 3;
// Rounds of checking replacements for records that were gone, before the answer says it is unchecked.
const CHECK_ROUNDS = 4;

const decides = record => DECIDING.includes(record.kind);

class RecordFinder {
  #names; #set; #extra; #now; #receipts; #links = null; #searches = new Map(); #searchedOthers = new Set();

  // `set`: the RecordSet. `extra`: document sections and commit titles, read from the working folder.
  // `receipts`: search the records Toolkit writes about its own steps too; a name always finds one.
  constructor({ names, set, extra = [], receipts = false, nowMs }) {
    this.#names = names;
    this.#set = set;
    this.#extra = extra;
    this.#receipts = receipts;
    this.#now = nowMs;
  }

  // New text from GitHub or the folder: what was worked out from the old is worked out again when asked for.
  changed({ extra } = {}) {
    if (extra) this.#extra = extra; else this.#links = null;
  }

  // The records that `belongs` takes, closest to `topic` first.
  #rank(topic, belongs) {
    if (!this.#searches.has(topic)) this.#searches.set(topic, new TopicSearch(topic));
    return this.#searches.get(topic).rank([...this.#set.all, ...this.#extra].filter(record => (this.#receipts || !record.receipt) && belongs(record)), { nowMs: this.#now }).map(({ record }) => record);
  }

  // Which tag stands for which records, what replaced a tag, which rows name it, and each task's decisions in order.
  get #linked() {
    if (this.#links) return this.#links;
    const links = { tagged: new Map(), replacedBy: new Map(), rowsNaming: new Map(), onTask: new Map() };
    const add = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };
    for (const record of this.#set.all) {
      if (record.kind === 'record') {
        add(links.tagged, record.tag, record);
        add(links.onTask, record.number, record);
        for (const old of record.replaces) if (old !== record.tag) add(links.replacedBy, old, record);
      } else if (record.kind === 'row') for (const tag of this.#names.named(record.line)) add(links.rowsNaming, tag, record);
    }
    for (const list of [...links.tagged.values(), ...links.onTask.values()]) list.sort((a, b) => a.at - b.at);
    this.#links = links;
    return links;
  }

  #hit(record, shown = new Set()) {
    const { tagged, replacedBy, rowsNaming, onTask } = this.#linked;
    const names = record.kind === 'row' ? this.#names.named(record.line).slice(0, NAMES_SHOWN) : [];
    const hit = { record, names, missing: names.filter(tag => !tagged.has(tag)), rows: rowsNaming.get(record.tag) || [],
      mentions: this.#names.inUse ? [] : mentionsOf(record) };
    if (record.kind === 'record') {
      const list = onTask.get(record.number);
      const at = list.indexOf(record);
      const near = other => (other && list.length <= NEIGHBOUR_TASK_RECORDS && Math.abs(other.at - record.at) <= NEIGHBOUR_MS && !shown.has(other.key) ? other : null);
      hit.before = near(list[at - 1]);
      hit.after = near(list[at + 1]);
    }
    // What replaced each decision the line gives, its own and the ones beside it or named by it.
    hit.replaced = new Map([record.tag, hit.before?.tag, hit.after?.tag, ...names].filter(tag => replacedBy.has(tag)).map(tag => [tag, replacedBy.get(tag)]));
    return hit;
  }

  // The records closest to `topic`: with tags in use, up to 5 rows and decisions, then up to 3 others; with
  // none, the closest of everything, one for each task. `spare` adds the next ones of each, to check them too;
  // `late()` true before the others were first searched leaves them out, so a busy computer still gives the
  // rows and decisions in time.
  closest(topic, { spare = 0, late = () => false } = {}) {
    const place = record => (record.number === undefined ? record.path.replace(/:\d+$/, '') : record.number);
    const onePlaceEach = (records, most, taken = new Set()) => {
      const picked = [];
      for (const record of records) {
        if (picked.length === most) break;
        if (taken.has(place(record))) continue;
        taken.add(place(record));
        picked.push(record);
      }
      return picked;
    };
    let records;
    if (this.#names.inUse) {
      const deciding = this.#rank(topic, decides).slice(0, DECIDING_SHOWN + spare);
      const tasks = new Set(deciding.map(record => record.number));
      // A task whose row or decision is shown already adds nothing with its title.
      if (late() && !this.#searchedOthers.has(topic)) return this.#hits(deciding);
      this.#searchedOthers.add(topic);
      records = [...deciding, ...onePlaceEach(this.#rank(topic, record => !decides(record)).filter(record => !(record.kind === 'task' && tasks.has(record.number))), OTHERS_SHOWN + spare)];
    } else records = onePlaceEach(this.#rank(topic, () => true), SHOWN + spare);
    return this.#hits(records);
  }

  #hits(records) {
    const shown = new Set(records.map(record => record.key));
    return records.map(record => this.#hit(record, shown));
  }

  // One record and what links to it: { found, leftOut, names, missing, namedBy }, newest first where several share a name.
  // `ref`: { tag }, { number } or { comment } (a comment's id).
  named(ref) {
    const { tagged, rowsNaming } = this.#linked;
    const newestFirst = list => [...list].sort((a, b) => (b.at || 0) - (a.at || 0));
    const found = ref.tag ? newestFirst(tagged.get(ref.tag) || [])
      : this.#set.all.filter(record => (ref.comment ? record.key === `comment ${ref.comment}` : record.key === `task ${ref.number}` || record.key === `pull ${ref.number}`));
    const own = new Set(found.map(record => record.key));
    const tags = new Set([...(ref.tag ? [ref.tag] : []), ...found.flatMap(record => (record.tag ? [record.tag] : []))]);
    const said = [...new Set(found.flatMap(record => this.#names.named(`${record.title}\n${record.text}`)))].filter(tag => !tags.has(tag));
    const numbers = new Set(ref.number ? [ref.number] : []);
    const linking = this.#set.all.filter(record => !own.has(record.key) && record.kind !== 'row' && (
      this.#names.named(`${record.title}\n${record.text}`).some(tag => tags.has(tag)) || (numbers.size && mentionsOf(record).some(number => numbers.has(number)))));
    const rows = [...tags].flatMap(tag => rowsNaming.get(tag) || []);
    return {
      found: found.map(record => this.#hit(record)),
      leftOut: found.length || !ref.number ? null : this.#set.leftOut(ref.number),
      names: said.flatMap(tag => newestFirst(tagged.get(tag) || []).slice(0, 1)).slice(0, LINKED_SHOWN).map(record => this.#hit(record)),
      missing: [...(ref.tag && !found.length ? [ref.tag] : []), ...said.filter(tag => !tagged.has(tag))],
      namedBy: [...rows, ...newestFirst(linking)].slice(0, LINKED_SHOWN).map(record => this.#hit(record)),
    };
  }

  // The Lows reviews accepted with no row on this file or folder, or in this family (every one for `.`), newest first: { accepted: [{ id,
  // family, file, why, record }], unread, cut, also }. Read from the verdict comments themselves, so nobody keeps a list. The copy
  // keeps only the start of a long comment, so `cut` holds each verdict whose header is cut there, to be read whole, and
  // `unread` each one with an Accepted line that does not read.
  accepted(value) {
    // Loaded only when asked for: the message hook reads this file too.
    const { acceptedIn } = require('../../skills/github-program-reconciler/scripts/review-cap.cjs');
    const wanted = value.trim().replaceAll('\\', '/').replace(/^\.(?:\/|$)/, '').replace(/(?:#L[-L\d]+|(?::\d+(?:-\d+)?)+)$/i, '').replace(/\/$/, '').toLowerCase();
    const whole = /^(?:[a-z]+:)?\//.test(wanted);
    const under = (inner, outer) => inner === outer || inner.startsWith(`${outer}/`);
    const fits = ({ family, file }) => { const own = file.replace(/\/$/, '').toLowerCase(); return !wanted || family === wanted || under(own, wanted) || under(wanted, own) || own.endsWith(`/${wanted}`) || (whole && wanted.endsWith(`/${own}`)); };
    const verdicts = this.#set.all.filter(({ whole: body }) => body && VERDICT.test(body.split(/\r?\n/)[0]));
    const found = new Map();
    for (const record of verdicts) for (const low of acceptedIn(record.whole).accepted) if (fits(low)) found.set(`${record.number} ${JSON.stringify(low)}`, { ...low, record });
    const accepted = [...found.values()].sort((a, b) => (b.record.at || 0) - (a.record.at || 0));
    const cut = verdicts.filter(({ whole: body }) => mayBeCut(body) && headerLines(body).length === body.split(/\r?\n/).length - 1);
    const unread = verdicts.filter(({ whole: body }) => acceptedIn(body).unread);
    return { hits: [], accepted, unread, cut, also: [...new Set([...accepted.map(({ record }) => record), ...unread, ...cut])] };
  }

  // The open rows a new or changed decision may have made wrong, and the names in it that have no record.
  // Searched by its title, the titles of the decisions it names, then its text. `tag` is its own name, when it has one;
  // `words` are the agent's own.
  affected(text, { tag = null, words = '', spare = 0 } = {}) {
    const { tagged } = this.#linked;
    const said = this.#names.named(text).filter(name => name !== tag);
    const titles = said.flatMap(name => (tagged.get(name) || []).slice(-1).map(record => record.title));
    const query = [words, firstLine(text), ...titles, text].join('\n');
    return { hits: this.#rank(query, record => record.kind === 'row' && record.open).slice(0, AFFECTED_SHOWN + spare).map(record => this.#hit(record)), missing: said.filter(name => !tagged.has(name)) };
  }
}

// The task and pull request numbers a record's text mentions, its own left out.
function mentionsOf(record) {
  const text = `${record.title}\n${record.line || record.text || ''}`;
  const found = [...text.matchAll(/(?<![\w/&])#(\d{1,9})\b|\/(?:issues|pull)\/(\d{1,9})\b/g)].map(match => Number(match[1] || match[2]));
  return [...new Set(found)].filter(number => number !== record.number);
}

const nodesOf = ({ hits, also = [] }) => [...new Set([...also, ...hits.flatMap(hit => [hit.record, hit.before, hit.after, ...[...hit.replaced.values()].flat()])].map(record => record?.node).filter(Boolean))];

// `picked` with `partly`, how many of the verdicts the copy cut short were not read whole since (`verified`). An Accepted line
// that breaks off in one of those is not one that does not read.
function withPartly(picked, verified) {
  if (!picked.cut) return picked;
  const partly = picked.cut.filter(({ node }) => !verified.has(node));
  return { ...picked, partly: partly.length, unread: picked.unread.filter(record => !partly.includes(record)) };
}

// One search, from the copy to lines that were checked on GitHub.
class Lookup {
  #copy; #source; #extras; #names; #now; #receipts;

  // `extras`: sources of the working folder's documents and commit titles ({ records({ signal }) }).
  constructor({ copy, source, names, extras = [], now = Date.now, receipts = false }) {
    this.#copy = copy;
    this.#source = source;
    this.#extras = extras;
    this.#names = names;
    this.#now = now;
    this.#receipts = receipts;
  }

  // Reads the repository in full and keeps the copy. Throws SourceError when GitHub cannot be read.
  async build({ signal, onPage } = {}) {
    const readAt = this.#now();
    const value = this.#copy.whole(await this.#source.all({ signal, onPage }), readAt);
    return { value, saved: await this.#copy.save(value) };
  }

  // `pick(finder, spare)` gives { hits, ... } from what is known so far, with other records to check in `also`. The answer is its last pick with
  // `value` (the copy with what was read laid over it), `checked`, and `reason` (a SourceError) when it is
  // not checked, or `notRead` for a folder source that failed. `signal` ends reading, not the answer;
  // `late()` true means reading should not begin at all.
  async answer(value, pick, { signal, late = () => false } = {}) {
    const readAt = this.#now();
    const set = new RecordSet(value, this.#names);
    const finder = new RecordFinder({ names: this.#names, set, receipts: this.#receipts, nowMs: readAt });
    const comments = new Map(value.comments.map(comment => [comment.node, comment]));
    const verified = new Set();
    let current = value;
    const lay = (found, time = null) => {
      if (!found.issues.length && !found.comments.length && !found.gone?.length) { if (time !== null) current = this.#copy.merged(current, {}, time); return; }
      set.lay(found);
      for (const item of [...found.issues, ...found.comments]) verified.add(item.node);
      for (const comment of found.comments) comments.set(comment.node, comment);
      current = this.#copy.merged(current, found, time);
      finder.changed();
    };
    const check = nodes => this.#source.check(nodes, node => comments.get(node), { signal });
    const first = nodesOf(pick(finder, SPARE));
    if (late()) {
      const reason = new SourceError('TIME_LIMIT', 'the time limit was reached');
      return { ...withPartly(pick(finder, 0), verified), value, checked: false, reason, notRead: reason };
    }
    const [changes, checks, ...extras] = await Promise.allSettled([this.#source.changed(this.#copy.since(value), { signal }), check(first), ...this.#extras.map(source => source.records({ signal }))]);
    if (changes.status === 'fulfilled') lay(changes.value, readAt);
    if (checks.status === 'fulfilled') lay(checks.value);
    const extra = extras.flatMap(result => (result.status === 'fulfilled' ? result.value : []));
    if (extra.length) finder.changed({ extra });
    let reason = [changes, checks].find(result => result.status === 'rejected')?.reason || null;
    let picked = pick(finder, 0);
    for (let round = 0; !reason; round += 1) {
      const left = nodesOf(picked).filter(node => !verified.has(node));
      if (!left.length) break;
      if (round === CHECK_ROUNDS) { reason = new SourceError('UNREADABLE', 'the records kept changing while they were read'); break; }
      try { lay(await check(left)); } catch (error) { reason = error; }
      picked = pick(finder, 0);
    }
    return { ...withPartly(picked, verified), value: current, checked: !reason, reason, notRead: extras.find(result => result.status === 'rejected')?.reason || null };
  }
}

module.exports = Object.freeze({ AFFECTED_SHOWN, Lookup, RecordFinder, SHOWN, mentionsOf });
