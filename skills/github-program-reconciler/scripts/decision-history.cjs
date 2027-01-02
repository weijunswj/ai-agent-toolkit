#!/usr/bin/env node
'use strict';

// Decision history for one programme child: the read G0 does before planning it, also run as
// `programme.cjs trace <n>`. Reads the parent's and the child's comments separately (they never mix), groups each by
// comment tag, takes the latest comment per tag as live (an explicit SUPERSEDES= naming a record
// replaces it outright), and prints a short live-scope summary for the owner to confirm. Untagged
// comments are listed as "Other comments" for G0 to read; nothing is skipped silently.
//
// Read-only: it never writes to GitHub or the state store. The summary becomes the child's spec
// only after the owner confirms it; the controller then posts a comment tagged SCOPE-CONFIRMED on
// the child, and each correction as its own tagged comment (the latest per tag wins).
//
// Usage: node decision-history.cjs --repo <owner/name> --child <n> [--parent <n>]
//          [--record-prefix <prefix>] [--edits] [--full] [--max <n>] [--json]
//        node decision-history.cjs --repo <owner/name> --programme [--parent <n>] [...]
//
// --parent and --record-prefix default to .github/toolkit-programme.json in the repository.
// --programme reads the parent and every sub-issue once, for the backfill when governance is first
// enabled; G0 never uses it.

const { spawnSync } = require('node:child_process');
const { resolveExecutable } = require('./resolve-executable.cjs');
const { OTHER_COMMENTS, byTime, splitTag, groupByTag, isArchiveComment, isTag, underTopic } = require('./decision-tags.cjs');
const { INDEX_COMMENT_MARKER, recordId } = require('./decision-trace-audit.cjs');
const { knownWriter, standing } = require('./writer-standing.cjs');

const CONFIRMATION_TAG = 'SCOPE-CONFIRMED';
const SUPERSEDES = /SUPERSEDES=([A-Za-z0-9._-]+)/g;
const RECORD_PREFIX = /^[A-Za-z0-9._-]{1,40}$/;
const DEFAULT_MAX = 10;

function isBot(comment) {
  const user = comment.user || {};
  return user.type === 'Bot' || /\[bot\]$/i.test(String(user.login || ''));
}

function supersededIds(text, prefix) {
  if (isArchiveComment(text)) return [];
  return [...String(text || '').matchAll(SUPERSEDES)].map(match => (prefix ? recordId(match[1], prefix) : match[1])).filter(Boolean);
}

// A comment's first heading or line as one short plain line, safe inside a Markdown link. HTML comments
// go first (across lines, closed or not), then every angle bracket, so no summary can open a comment or tag.
function summaryOf(text) {
  const visible = String(text || '').replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
  const first = visible.split('\n').map(line => line.replace(/[<>#*_`|]/g, '').trim())
    .find(line => line && line !== '---') || 'comment';
  const plain = first.replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ');
  return plain.length > 80 ? `${plain.slice(0, 79)}…` : plain;
}

function escapeRegExp(text) {
  return String(text).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
}

function mentions(text) {
  return [...new Set([...String(text || '').matchAll(/(?:^|[^\w&/])#(\d+)\b/g)].map(match => Number(match[1])))];
}


// One trace entry per person comment. Both topic indexes and directory pages carry the shared
// index marker, so G0 counts them without treating directory labels as decisions. All original
// comments are read separately; history does not depend on the number of index hops.
function entriesFromComments(issue, comments, { repo = '', prefix = null } = {}) {
  const counts = { comments: comments.length, bots: 0, index_comments: 0 };
  const entries = [];
  for (const comment of comments) {
    if (isBot(comment)) { counts.bots += 1; continue; }
    const body = String(comment.body || '');
    if (!isArchiveComment(body) && body.includes(INDEX_COMMENT_MARKER)) { counts.index_comments += 1; continue; }
    const { tag, text } = splitTag(body);
    entries.push({
      issue, id: String(comment.id), tag,
      url: comment.html_url || (repo ? `https://github.com/${repo}/issues/${issue}#issuecomment-${comment.id}` : `#issuecomment-${comment.id}`),
      created_at: String(comment.created_at || ''), date: String(comment.created_at || '').slice(0, 10) || 'undated',
      author: comment.user?.login || null, record: recordId(text, prefix), supersedes: supersededIds(text, prefix),
      summary: summaryOf(text), mentions: mentions(text), text
    });
  }
  return { entries, counts };
}

// The comments that hold a record of `prefix`'s series, as [{ comment, entry }] in the order given: the only ones a
// reader acts on. Every such reader starts here, keeps those whose whole text is what it looks for, and only then asks whether their author can write here (writer-standing.cjs, as for G2
// verdicts): the repository can be public, so any other account's record decides nothing, and one that could not be read
// is neither. The trace listing alone shows every comment, and asks for none: it names the author GitHub gives no standing.
const entriesOf = (issue, comments, options) => comments.map(comment => ({ comment, entry: entriesFromComments(issue, [comment], options).entries[0] })).filter(({ entry }) => entry);
const records = (issue, comments, options) => entriesOf(issue, comments, options).filter(({ entry }) => entry.record);

// Every comment as a list shows it, as [{ comment, entry }]: an owner record as ownerRecords reads it (`entry.owner`), any other
// as it stands. Every list of decisions starts here, so none misses what ends a wait (#1808 row 421).
function traced(issue, comments, options) {
  const owner = new Map(ownerRecords(issue, comments, options).map(found => [found.comment, found.entry]));
  return entriesOf(issue, comments, options).map(({ comment, entry }) => ({ comment, entry: owner.get(comment) ?? entry }));
}
// What is shown as a decision: those with a tag, a record or not, and every owner record; never the word that confirms the others.
const decisions = (issue, comments, options) => traced(issue, comments, options).filter(({ entry }) => (entry.tag || entry.owner) && entry.tag !== CONFIRMATION_TAG);
// A decision's topic as a list prints it: a tag as it stands, any other topic as one safe line, or null for none.
const topicOf = ({ tag }) => (tag && !isTag(tag) ? summaryOf(tag) : tag);
// The comments whose first line, or first under their topic, opens as an owner record does (its ID, its kind) but is none: whoever
// wrote one, or sees it on a list under its topic, may think that it was heard, so each reader names it. Only one by an account that
// GitHub's own word on the comment says can write here: a note that decides nothing asks for nobody's permission.
function unheard(issue, comments, options) {
  const series = seriesOf(issue, options.prefix);
  const opens = new RegExp(`^[\\s#*_\`]*(?:(?:${series.map(escapeRegExp).join('|')})\\d.*?)?${OWNER_KIND}`);
  return series.length ? traced(issue, comments, options).filter(({ entry }) => !entry.owner && entry.tag !== CONFIRMATION_TAG
    && [entry.text, underTopic(entry.text, { spaced: true })?.text].some(text => opens.test(firstLine(text)))).filter(({ comment }) => knownWriter(comment)) : [];
}

// The owner records among `comments`, as [{ comment, entry }] with `entry.owner`, the ID the record's own line starts with as
// `entry.record`, and the topic above it as its tag, whichever words that has:
//   <ID> OWNER-DECISION: <text>    or    <ID> (OWNER-DECISION, SCOPE). <text>    (SCOPE-CONFIRMED alike)
// with SUPERSEDES=<ID> beside the ID or the kind at most. That line is the comment's first, or the first under its topic, with or
// without blank lines around the `---`. The ID is of the programme's series or, where that carries the parent's number, of the
// task's own (INT-TK30-2 on #30). These readers end waits for the owner, so doubt is no record: anything else behind the kind (a
// request, as OWNER-DECISION NEEDED), a question, a topic that asks or leads in ("Proposed record:"), and what stands in a quote,
// a table, a code block or a hidden comment.
// Any account may write what these expressions read, before anybody asks who did, so none may take the same text in two ways: next
// to each repeat stands a character that it cannot take itself.
const OWNER_KIND = '(?:OWNER-DECISION|SCOPE-CONFIRMED)', KIND = new RegExp(OWNER_KIND);
// A replaced ID goes with the blank before it, but for the blank behind the record's sign: what follows the ID is the text then.
const REPLACES = /(?:(?<![:.][*_`]{0,3})\s)?SUPERSEDES=\w+(?:[.-]+\w+)*/g;
const NO_TOPIC = /^(?:[>|]|```|~~~)|[<?\uff1f\u061f]|:[^\p{L}\p{N}:]*$/u;
// Whether a record's line asks (`said`: what stands behind its stop): any question mark does, but for a question in closed double
// quotes with a word before the first of them or behind the last, since a record may quote the question it answers.
const QUOTE = /"[^"]*"|\u201c[^\u201c\u201d]*\u201d/g;
function asks(line, said) {
  if (!line.includes('?')) return false;
  const rest = said.replace(QUOTE, quote => (quote.includes('?') ? '\0' : quote));
  return line.slice(0, line.length - said.length).includes('?') || rest.includes('?') || !/[\p{L}\p{N}]/u.test(rest.replace(/\0(?:.*\0)?/, ''));
}
const seriesOf = (issue, prefix) => [...new Set([prefix, String(prefix || '').replace(/\d+(?=\D*$)/, () => String(issue))])].filter(Boolean);
const firstLine = text => String(text || '').split('\n').find(line => line.trim()) || '';
function ownerRecords(issue, comments, { prefix = null, ...options } = {}) {
  const series = seriesOf(issue, prefix);
  if (!series.length) return [];
  const own = new RegExp(`^[\\s#*_\`]*((?:${series.map(escapeRegExp).join('|')})\\d+)[*_\`]*\\s[\\s*_\`]*(?:\\(${OWNER_KIND}(?:, [^()]*)?\\)|${OWNER_KIND})[*_\`]*(?:$|[:.][*_\`]*(?:\\s(.*))?$)`);
  // A text's first line without the records it replaces, or '' for one in an indented code block.
  const first = text => firstLine(text).replace(/^(?: {4}| *\t).*/, '').replace(REPLACES, '').replace(/[\uff1f\u061f]/g, '?').trim();
  return entriesOf(issue, comments.filter(({ body }) => KIND.test(body)), { prefix, ...options }).flatMap(({ comment, entry }) => {
    const under = entry.tag ? null : underTopic(entry.text, { spaced: true });
    const [line, below] = [first(entry.text), under && !NO_TOPIC.test(under.topic) ? first(under.text) : ''].map(text => own.exec(text)).map(found => found && !asks(found[0], found[2] ?? '') && found);
    if (!line && !below) return [];
    const placed = line ? {} : { tag: under.topic.toUpperCase(), text: under.text, summary: summaryOf(under.text) };
    return [{ comment, entry: { ...entry, ...placed, owner: true, record: (line || below)[1], supersedes: [...new Set([...entry.supersedes, ...replacedIds(comment.body, prefix)])] } }];
  });
}

// The comments that may replace a record for the owner, in the same form, with the replaced ones as `entry.supersedes`: any that
// says SUPERSEDES=<ID>, or a list of IDs, on or under a line with an owner kind. A replaced record ends no wait and brings an
// answer back, so here doubt is enough. The IDs are of any task's series: a task's own record may be replaced on the parent.
function replacedIds(text, prefix) {
  const body = String(text), at = !prefix || !body.includes('SUPERSEDES=') || isArchiveComment(body) ? -1 : body.search(OWNER_KIND);
  if (at < 0) return [];
  const id = `${escapeRegExp(prefix).replace(/\d+(?=\D*$)/, '\\d+')}\\d+`;
  const lists = new RegExp(`SUPERSEDES=(${id}(?:(?: ?[,/&+] ?| and )${id})*)`, 'g'), each = new RegExp(id, 'g');
  return [...body.slice(body.lastIndexOf('\n', at) + 1).matchAll(lists)].flatMap(([, list]) => list.match(each));
}
function ownerReplacements(issue, comments, { prefix = null, ...options } = {}) {
  return entriesOf(issue, comments.filter(comment => String(comment.body).includes('SUPERSEDES=')), { prefix, ...options }).flatMap(({ comment, entry }) => {
    const supersedes = replacedIds(comment.body, prefix);
    return supersedes.length ? [{ comment, entry: { ...entry, supersedes } }] : [];
  });
}

// The newest three of `unheard`'s comments as one line that says what a record takes, or null for none.
function unheardText(found) {
  const links = found.map(({ entry }) => entry).sort(byTime).reverse().slice(0, 3).map(entry => `[this comment](${entry.url})`);
  return links.length ? `Not read as an owner decision: ${links.join(', ')}${found.length > 3 ? ` and ${found.length - 3} more` : ''}. A record's own line reads \`<record ID> OWNER-DECISION: <text>\` and asks nothing.` : null;
}

// Of `traced`'s comments, the newest one that is meant as the owner's confirmation where none counts as it, in words, or ''.
function unconfirmedText(listed, prefix) {
  const meant = listed.findLast(({ entry }) => /^(?:.*\n){0,3}.*SCOPE-CONFIRMED/.test(entry.text) || entry.tag === CONFIRMATION_TAG);
  return meant ? `${meant.entry.url} does not count as one: that takes the line SCOPE-CONFIRMED, then ---, then the record (${prefix}123 SCOPE-CONFIRMED: <text>), by an account that can write here. ` : '';
}

// One issue's trace analysed on its own. `explicit` is every record some read entry names in
// SUPERSEDES= (records are global, so a child record can replace a parent record and back). One by an account that GitHub gives no
// standing (`outside`) confirms and replaces nothing: under a topic it is shown beside the latest.
function analyseTrace(entries, explicit = new Set()) {
  const { tags, other: untagged } = groupByTag(entries);
  const replacedOne = entry => entry.record && explicit.has(entry.record);
  // An owner record without a topic stands until a record names it as replaced: none follows it under its topic.
  const topicless = untagged.filter(entry => entry.owner && !replacedOne(entry)), other = untagged.filter(entry => !topicless.includes(entry));
  const confirming = tags.get(CONFIRMATION_TAG) || [], confirmations = confirming.filter(entry => !entry.outside);
  tags.delete(CONFIRMATION_TAG);
  const confirmedAt = confirmations.length ? confirmations.at(-1).created_at : null;
  const byRecord = new Map(entries.filter(entry => entry.record).map(entry => [entry.record, entry]));
  const replacedBy = record => entries.find(entry => !entry.outside && entry.supersedes.includes(record))?.record || null;
  const live = [];
  const replaced = [];
  for (const [tag, list] of tags) {
    const latest = list.findLast(entry => !entry.outside) ?? list.at(-1), at = list.indexOf(latest);
    const stands = list.slice(at).filter(entry => !replacedOne(entry));
    live.push(...stands.map(entry => ({ ...entry, replaces: entry === latest ? at : 0, confirmed: Boolean(confirmedAt && entry.created_at <= confirmedAt) })));
    for (const entry of list.filter(each => !stands.includes(each))) {
      const isExplicit = Boolean(entry.record && explicit.has(entry.record));
      const basis = isExplicit ? 'explicit' : confirmedAt && latest.created_at <= confirmedAt ? 'confirmed' : 'inferred';
      replaced.push({ ...entry, tag, basis, by: isExplicit ? replacedBy(entry.record) : (latest.record || `comment ${latest.id}`) });
    }
  }
  // Untagged comments that name a tag after that tag's latest decision may change it: G0 reads them.
  const uncertain = [];
  for (const entry of untagged) {
    for (const decision of live) {
      if (entry.created_at > decision.created_at && new RegExp(`(^|[^A-Za-z0-9-])${escapeRegExp(decision.tag)}($|[^A-Za-z0-9-])`, 'i').test(entry.text)) {
        uncertain.push({ entry, tag: decision.tag });
      }
    }
  }
  const otherReplaced = other.filter(replacedOne);
  return {
    tags: tags.size, tagged: entries.length - untagged.length - confirming.length, live, replaced, topicless,
    other: other.filter(entry => !otherReplaced.includes(entry)), other_replaced: otherReplaced, uncertain,
    untagged_records: other.filter(entry => entry.record && !otherReplaced.includes(entry)),
    confirmation: confirmations.length ? { at: confirmedAt, url: confirmations.at(-1).url } : null, unconfirmed: confirmations.length ? null : confirming.at(-1) ?? null,
    records: byRecord.size
  };
}

function explicitSet(...lists) {
  return new Set(lists.flat().flatMap(entry => (entry.outside ? [] : entry.supersedes)));
}

// The history for one child: its own trace and the parent's, analysed separately.
function childHistory({ child, parent, childEntries, parentEntries }) {
  const explicit = explicitSet(childEntries.entries, parentEntries ? parentEntries.entries : []);
  const result = { child, parent, child_trace: { ...analyseTrace(childEntries.entries, explicit), counts: childEntries.counts } };
  if (parentEntries && parent !== child) {
    const trace = analyseTrace(parentEntries.entries, explicit);
    trace.mentions_child = [...trace.topicless, ...trace.other].filter(entry => entry.mentions.includes(child));
    result.parent_trace = { ...trace, counts: parentEntries.counts };
  }
  return result;
}

const byWhom = entry => `by ${entry.author || 'a deleted account'}, not known to write here`;
function line(entry, extra = '') {
  const parts = [entry.date, entry.record || 'comment', `[${entry.summary}](${entry.url})`];
  if (entry.supersedes?.length) parts.push(...entry.supersedes.map(id => `SUPERSEDES=${id}`));
  return `- ${parts.join(' · ')}${entry.outside && (entry.owner || entry.tag) ? ` · ${byWhom(entry)}` : ''}${extra}`;
}

function capped(items, max, render) {
  const shown = items.slice(0, max).map(render);
  if (items.length > max) shown.push(`- and ${items.length - max} more (run with --full to list them)`);
  return shown;
}

function coverage(number, trace) {
  const { counts } = trace;
  return `#${number}: ${counts.comments} comments read (${trace.tagged} tagged in ${trace.tags} tag(s), ${trace.topicless.length ? `${trace.topicless.length} owner record(s) without a topic, ` : ''}${trace.other.length + trace.other_replaced.length} other, ${counts.index_comments} index, ${counts.bots} bot)`;
}

function traceLines(number, trace, { max, full }) {
  const limit = full ? Infinity : max;
  const out = [];
  out.push(trace.confirmation
    ? `Owner confirmation on #${number}: ${trace.confirmation.at.slice(0, 10)} ([${CONFIRMATION_TAG}](${trace.confirmation.url})). Lines marked "new" came after it.`
    : `Owner confirmation on #${number}: none yet, so every live line below needs the owner's confirmation.${trace.unconfirmed ? ` [This one](${trace.unconfirmed.url}) is ${byWhom(trace.unconfirmed)}.` : ''}`);
  out.push(`#${number} live decisions (latest per tag):`);
  if (!trace.live.length) out.push('- none');
  const live = [...trace.live].sort((a, b) => b.created_at.localeCompare(a.created_at));
  out.push(...capped(live, limit, entry => `${line(entry, entry.replaces ? ` · replaces ${entry.replaces} earlier` : '').replace('- ', `- ${topicOf(entry)} · `)}${trace.confirmation && !entry.confirmed ? ' · new' : ''}`));
  if (trace.topicless.length) {
    out.push(`#${number} owner records without a topic, newest first (each stands until a record names it in SUPERSEDES=):`);
    out.push(...capped([...trace.topicless].reverse(), limit, entry => `${line(entry)}${trace.confirmation && entry.created_at > trace.confirmation.at ? ' · new' : ''}`));
  }
  const inferred = trace.replaced.filter(entry => entry.basis === 'inferred');
  if (trace.replaced.length) {
    out.push(`#${number} replaced: ${trace.replaced.length} (${trace.replaced.filter(e => e.basis === 'explicit').length} explicit, ${inferred.length} inferred, ${trace.replaced.filter(e => e.basis === 'confirmed').length} confirmed)`);
    if (full) out.push(...trace.replaced.map(entry => line(entry, ` · ${topicOf(entry)} · superseded by ${entry.by} (${entry.basis})`)));
  }
  if (trace.uncertain.length) {
    out.push(`#${number} uncertain: untagged comments that name a tag after its latest decision (read before planning):`);
    out.push(...capped(trace.uncertain, limit, item => line(item.entry, ` · names ${topicOf(item)}`)));
  }
  if (trace.mentions_child) {
    out.push(`#${number} other comments that mention the child: ${trace.mentions_child.length}`);
    out.push(...capped([...trace.mentions_child].reverse(), limit, entry => line(entry)));
  }
  const others = [...trace.other].reverse().filter(entry => !trace.mentions_child?.includes(entry));
  const records = others.filter(entry => entry.record);
  const plain = others.filter(entry => !entry.record);
  out.push(`#${number} ${OTHER_COMMENTS.toLowerCase()} (no tag): ${trace.other.length}${trace.other_replaced.length ? `, plus ${trace.other_replaced.length} replaced by SUPERSEDES=` : ''}`);
  if (records.length) {
    out.push(`#${number} untagged records, newest first (G0 reads them; the latest on a question wins):`);
    out.push(...capped(records, limit, entry => line(entry)));
  }
  if (plain.length) {
    out.push(`#${number} untagged comments without a record ID, newest first:`);
    out.push(...capped(plain, full ? Infinity : Math.min(max, 3), entry => line(entry)));
  }
  return out;
}

function renderSummary(history, options = {}) {
  const settings = { max: DEFAULT_MAX, full: false, ...options };
  const { child, parent } = history;
  const out = [`Decision history for #${child}${history.parent_trace ? ` (parent #${parent})` : ''}`];
  const traces = [[child, history.child_trace], history.parent_trace && [parent, history.parent_trace]].filter(Boolean);
  out.push(`Read: ${traces.map(([number, trace]) => coverage(number, trace)).join('; ')}. Nothing skipped.`);
  if (history.body_edits) out.push(`#${child} body: ${history.body_edits}`);
  out.push('', ...traceLines(child, history.child_trace, settings));
  if (history.parent_trace) out.push('', ...traceLines(parent, history.parent_trace, settings));
  out.push('', 'Show the owner the live lines and the uncertain ones. The summary is the spec only after the owner confirms it.');
  return out.join('\n');
}

// Enablement backfill: one coverage line per issue and the parent's live decisions.
function renderProgramme(parent, traces, options = {}) {
  const out = [`Decision history backfill for programme #${parent}: ${traces.length} issue(s) read once.`];
  let comments = 0;
  for (const { number, trace } of traces) {
    comments += trace.counts.comments;
    out.push(`- ${coverage(number, trace)}; ${trace.live.length} live, ${trace.replaced.length} replaced, ${trace.confirmation ? `confirmed ${trace.confirmation.at.slice(0, 10)}` : 'not confirmed'}`);
  }
  out.push(`Total: ${comments} comments, nothing skipped.`);
  const parentTrace = traces.find(item => item.number === parent)?.trace;
  if (parentTrace) out.push('', ...traceLines(parent, parentTrace, { max: DEFAULT_MAX, full: false, ...options }));
  out.push('', 'Each child gets its own decision history when G0 picks it up. Nothing here is a spec until the owner confirms it.');
  return out.join('\n');
}

// JSON output without the comment text itself: the links lead to it.
function toJson(value) {
  return JSON.stringify(value, (key, item) => (key === 'text' ? undefined : item), 2);
}

function runGh(args) {
  const result = spawnSync(resolveExecutable('gh'), args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (result.status !== 0) throw new Error(`gh ${args.join(' ')} failed: ${String(result.stderr || result.error?.message || '').trim()}`);
  return result.stdout;
}

// The gh runner: `main` swaps in a test double and puts the real one back when it ends.
let gh = runGh;

function readBinding(repo) {
  const file = JSON.parse(gh(['api', `repos/${repo}/contents/.github/toolkit-programme.json`]));
  return JSON.parse(Buffer.from(String(file.content || ''), 'base64').toString('utf8'));
}

// The parent and record prefix a binding names: a version 2 binding lists parents (the first is the
// programme parent, as the reconciler reads it), a version 1 binding names one parent_issue.
function bindingParent(binding) {
  const first = Array.isArray(binding?.parents) ? binding.parents[0] : null;
  const issue = Number(first ? first.issue : binding?.parent_issue);
  const prefix = first ? first.record_prefix : binding?.record_prefix;
  return { parent: Number.isInteger(issue) && issue > 0 ? issue : null, recordPrefix: typeof prefix === 'string' && prefix ? prefix : null };
}

// Every item of a GitHub list, page by page with explicit page numbers. GitHub's own next-page
// links name the repository by numeric ID, which the cloud proxy refuses, so they are never followed.
const MAX_PAGES = 100;
function readAll(path) {
  const items = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batch = JSON.parse(gh(['api', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`]));
    if (!Array.isArray(batch)) throw new Error(`gh api ${path} did not return a list`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
  throw new Error(`gh api ${path} has more than ${MAX_PAGES * 100} items; not read`);
}

function readComments(repo, issue) {
  return readAll(`repos/${repo}/issues/${issue}/comments`);
}

function readSubIssues(repo, issue, seen = new Set([issue])) {
  const found = readAll(`repos/${repo}/issues/${issue}/sub_issues`);
  for (const sub of found) {
    if (seen.has(sub.number)) continue;
    seen.add(sub.number);
    readSubIssues(repo, sub.number, seen);
  }
  return seen;
}

// Body revisions of the child through GraphQL. Reports what it could not read instead of failing.
function readBodyEdits(repo, issue) {
  const [owner, name] = repo.split('/');
  const query = 'query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){lastEditedAt userContentEdits(first:1){totalCount}}}}';
  try {
    const data = JSON.parse(gh(['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${issue}`]));
    const found = data?.data?.repository?.issue;
    if (!found) return 'body revisions not readable (issue not returned)';
    const total = found.userContentEdits?.totalCount ?? 0;
    return total ? `${total} revision(s), last edited ${String(found.lastEditedAt || '').slice(0, 10)}; G0 reads the revision history when a live line depends on the body` : 'never edited';
  } catch (error) {
    return `body revisions not readable (${error.message.split('\n')[0].slice(0, 120)})`;
  }
}

function parseArgs(argv) {
  const args = { repo: '', child: null, parent: null, recordPrefix: null, programme: false, edits: false, full: false, max: DEFAULT_MAX, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const value = () => argv[++i] || '';
    if (argv[i] === '--repo') args.repo = value();
    else if (argv[i] === '--child') args.child = Number(value());
    else if (argv[i] === '--parent') args.parent = Number(value());
    else if (argv[i] === '--record-prefix') args.recordPrefix = value();
    else if (argv[i] === '--programme') args.programme = true;
    else if (argv[i] === '--edits') args.edits = true;
    else if (argv[i] === '--full') args.full = true;
    else if (argv[i] === '--max') args.max = Number(value());
    else if (argv[i] === '--json') args.json = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  const usage = 'Usage: decision-history.cjs --repo <owner/name> (--child <n> | --programme) [--parent <n>] [--record-prefix <prefix>] [--edits] [--full] [--max <n>] [--json]';
  if (!/^[\w.-]+\/[\w.-]+$/.test(args.repo)) throw new Error(usage);
  if (args.programme === (args.child !== null)) throw new Error(usage);
  for (const key of ['child', 'parent']) if (args[key] !== null && !(Number.isInteger(args[key]) && args[key] > 0)) throw new Error(`--${key} must be an issue number`);
  if (args.recordPrefix !== null && !RECORD_PREFIX.test(args.recordPrefix)) throw new Error('--record-prefix must be 1-40 letters, digits, dots, underscores or hyphens');
  if (!Number.isInteger(args.max) || args.max <= 0) throw new Error('--max must be a positive integer');
  return args;
}

function main(argv = process.argv.slice(2), out = process.stdout, deps = {}) {
  gh = deps.gh || runGh;
  try { return run(argv, out); } finally { gh = runGh; }
}

function run(argv, out) {
  const args = parseArgs(argv);
  if (args.parent === null || args.recordPrefix === null) {
    const bound = bindingParent(readBinding(args.repo));
    if (args.parent === null) args.parent = bound.parent;
    if (args.recordPrefix === null && bound.recordPrefix) args.recordPrefix = bound.recordPrefix;
    if (args.parent === null) throw new Error('.github/toolkit-programme.json names no parent issue; pass --parent <n>');
  }
  const read = issue => {
    const comments = readComments(args.repo, issue), options = { repo: args.repo, prefix: args.recordPrefix };
    return { entries: traced(issue, comments, options).map(({ comment, entry }) => ({ ...entry, outside: standing(comment) !== 'writer' })), counts: entriesFromComments(issue, comments, options).counts };
  };
  if (args.programme) {
    const numbers = [...readSubIssues(args.repo, args.parent)];
    const reads = numbers.map(number => ({ number, ...read(number) }));
    const explicit = explicitSet(...reads.map(item => item.entries));
    const traces = reads.map(({ number, entries, counts }) => ({ number, trace: { ...analyseTrace(entries, explicit), counts } }));
    out.write(`${args.json ? toJson({ parent: args.parent, traces }) : renderProgramme(args.parent, traces, args)}\n`);
    return 0;
  }
  const history = childHistory({ child: args.child, parent: args.parent, childEntries: read(args.child), parentEntries: args.parent !== args.child ? read(args.parent) : null });
  if (args.edits) history.body_edits = readBodyEdits(args.repo, args.child);
  out.write(`${args.json ? toJson(history) : renderSummary(history, args)}\n`);
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(); }
  catch (error) { console.error(`FAIL: ${error.message}`); process.exitCode = 2; }
}

module.exports = Object.freeze({
  CONFIRMATION_TAG, decisions, traced, topicOf, unheard, unheardText, unconfirmedText, records, ownerRecords, ownerReplacements, seriesOf, entriesFromComments, analyseTrace, childHistory, renderSummary, renderProgramme, summaryOf, parseArgs, main, bindingParent
});
