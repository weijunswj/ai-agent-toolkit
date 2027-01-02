'use strict';

// The handover file: one generated file per task in the private evidence store, so a fresh controller,
// executor or computer can resume a task from its issue number alone. It is rewritten from the
// programme state by this script at each gate end, with the gate's own plan and evidence links; the
// parent's file is also rewritten by every complete refresh pass, inside its state commit
// (ParentHandover). It holds no secret and no device path. handoverUrl gives the link a page's
// AGENT CONTEXT line carries.
//
//   programme.cjs handover --issue <n> [--gate G0|G1|G2|controller] [--plan <https url>]
//                          [--evidence <https url>]... [--note <text>] [--apply] [--json] [--repo-root <dir>]
//
// Without --apply it prints the file. Any session may write it: it is evidence, not programme state.

const { ProgrammeError } = require('./resolve-executable.cjs');
const { githubReads, notWhole } = require('./programme-reads.cjs');
const { MAIN } = require('./programme-jobs.cjs');
const { leftOut, standing } = require('./writer-standing.cjs');
const { plainLine: titleLine } = require('../../../repo/scripts/toolkit-needs-you-merge.cjs');

const USAGE = 'Usage: programme.cjs handover --issue <n> [--gate G0|G1|G2|controller] [--plan <https url>] [--evidence <https url>]... [--note <text>] [--apply] [--json] [--repo-root <dir>]';
const GATES = ['G0', 'G1', 'G2', 'controller'];
const NOTE_LIMIT = 200;
const TITLE_LIMIT = 120;
const EVIDENCE_LIMIT = 20;
// As many as leave every decision listed that stood in the newest five before records without a tag were read too.
const DECISIONS = 8;
// How many comments a line of left-out or unread ones links.
const LINKED = 5;
const FINDINGS = 10;
const PATH_DEPTH = 8;
// A path on someone's computer: a drive letter, a home folder or a user profile.
const DEVICE_PATH = /(?:^|[\s("'`])(?:[A-Za-z]:[\\/]|~[\\/]|\/(?:home|Users|root)\/|%USERPROFILE%|\$env:USERPROFILE)/i;
const URL = /^https:\/\/[^\s<>()]+$/;
const LAST_UPDATED = /^- Last updated: .*$/m;

const usage = message => new ProgrammeError('USAGE', `${message} ${USAGE}`);
const refuse = message => new ProgrammeError('HANDOVER_REFUSED', message);
const unsafe = (state, text) => {
  const errors = [];
  state.screenSecrets(errors, String(text || ''), 'summary');
  return errors.length > 0 || DEVICE_PATH.test(String(text || ''));
};
const short = sha => (typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 7) : '-');
const encodePath = file => file.split('/').map(encodeURIComponent).join('/');

function handoverPath(store, issue) { return `${store.path}handover/issue-${issue}.md`; }
function handoverUrl(store, issue) { return `https://github.com/${store.repository}/blob/${encodeURIComponent(store.branch)}/${encodePath(handoverPath(store, issue))}`; }

function parse(argv) {
  const args = { evidence: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (['--apply', '--json'].includes(flag)) { args[flag.slice(2)] = true; continue; }
    if (!['--issue', '--gate', '--plan', '--evidence', '--note', '--repo-root'].includes(flag)) throw usage(`Unknown option: ${flag}.`);
    const value = argv[index + 1];
    if (value === undefined || !value.trim() || value.startsWith('--')) throw usage(`${flag} needs a value.`);
    index += 1;
    if (flag === '--evidence') args.evidence.push(value); else args[flag.slice(2)] = value;
  }
  if (!/^[1-9]\d*$/.test(String(args.issue || ''))) throw usage('--issue must be an issue number.');
  args.issue = Number(args.issue);
  if (args.gate !== undefined && !GATES.includes(args.gate)) throw usage('--gate must be G0, G1, G2 or controller.');
  for (const url of [args.plan, ...args.evidence].filter(value => value !== undefined)) if (!URL.test(url)) throw usage(`${url} is not an https link.`);
  if (args.note !== undefined && args.note.length > NOTE_LIMIT) throw usage(`--note is at most ${NOTE_LIMIT} characters.`);
  if (args.note !== undefined && /[\r\n]/.test(args.note)) throw usage('--note is one line: it may not hold a line break.');
  return args;
}

// The issue chain from the parent down to the task, read from the native parents.
function pathOf(reader, issue, parentIssue) {
  const chain = [issue.number];
  let at = issue;
  for (let depth = 0; depth < PATH_DEPTH && typeof at?.parent === 'number' && at.number !== parentIssue; depth += 1) {
    chain.unshift(at.parent);
    if (at.parent === parentIssue) break;
    at = reader.issue(at.parent);
  }
  return chain;
}

// The request this file reads itself with, as a caller may start it ahead (programme-joined-reads.cjs).
const fileRead = (store, file, ref = store.branch) => ['GET', `repos/${store.repository}/contents/${encodePath(file)}?ref=${encodeURIComponent(ref)}`];

function comments(transport, repository, issue) {
  const all = [];
  for (let page = 1; page < 100; page += 1) {
    const response = transport.request('GET', `repos/${repository}/issues/${issue}/comments?per_page=100&page=${page}`);
    if (response.status !== 200 || !Array.isArray(response.json)) throw new ProgrammeError('GH_FAILED', `Reading the comments of #${issue} failed (${response.status}).`);
    all.push(...response.json);
    if (response.json.length < 100) break;
  }
  return all;
}
// The same, bound to the command's reader of who can write here (writer-standing.cjs).
function boundComments({ transport, repository, writers }, state, issue) {
  return (writers || state.writersThrough(transport, repository)).bind(comments(transport, repository, issue), issue);
}

// The lines of one section of an earlier file, so links an earlier gate recorded are kept. PLAN and
// EVIDENCE are the file's last two sections, so the last such heading is theirs: text drawn into an
// earlier section can never stand in for them.
function sectionLines(text, heading) {
  const start = String(text || '').lastIndexOf(`\n## ${heading}\n`);
  if (start === -1) return [];
  const rest = text.slice(start + heading.length + 5);
  const end = rest.indexOf('\n## ');
  return (end === -1 ? rest : rest.slice(0, end)).split('\n').filter(line => line.startsWith('- '));
}

// The state a task's handover file draws, as 12 hex of SHA-256 over its canonical subset: lifecycle,
// gate (role, state, assignment, returns) and that of each named job with its review, release, next action, PRs (number, state, head), UAT state
// and head, review verdicts, blockers and the keep-open reason and time. CI checks, timestamps, the
// revision, findings and decisions churn or are linked live, so they are left out. The file carries it on
// one hidden line (DIGEST_LINE); a file without it, or with another, no longer matches the state.
function stateDigest(child) {
  const { canonical, sha256, jobsOf } = require('./programme-state.cjs');
  const gateOf = (gate = {}) => ({ role: gate.role ?? null, state: gate.state ?? null, assignment: gate.assignment?.id ?? null, returns: (gate.returns || []).map(entry => [entry.return_id ?? null, entry.verdict ?? null, entry.consumed ?? null]) });
  const jobs = jobsOf(child);
  const named = jobs.named ? { jobs: jobs.views().slice(1).map(({ name, doc }) => [name, gateOf(doc.gate), doc.review.verdicts, doc.next_action]) } : {};
  const keep = child.private?.keep_open;
  return sha256(JSON.stringify(canonical({
    lifecycle: child.lifecycle ?? null, release: child.release ?? null, next: child.next_action ?? null,
    gate: gateOf(child.gate || {}), ...named,
    prs: [child.pr, ...(child.prs || [])].filter(pr => pr && typeof pr === 'object').map(pr => [pr.number ?? null, pr.state ?? null, pr.head ?? null]),
    uat: [child.uat?.state ?? null, child.uat?.at_head ?? null], review: child.review?.verdicts || [], blockers: child.blockers || [],
    keep: keep && typeof keep === 'object' ? [keep.reason ?? null, keep.at ?? null] : null,
  }))).slice(0, 12);
}

// The parent's digest: its fence epoch and holder, so a takeover rewrites its file.
function parentDigest(parent) {
  const { sha256 } = require('./programme-state.cjs');
  return sha256(JSON.stringify([parent.fence?.epoch ?? null, parent.fence?.holder_prefix ?? null])).slice(0, 12);
}

const DIGEST_LINE = /^<!-- handover-state digest=([0-9a-f]{12}) -->$/m;
const digestLine = digest => `<!-- handover-state digest=${digest} -->`;
// The digest a file carries, or null.
function fileDigest(text) {
  return DIGEST_LINE.exec(String(text || ''))?.[1] || null;
}

function renderHandover(facts) {
  const { issue, title, open, chain, child, findings, decisions, plan, evidence, note, gate, at } = facts;
  const jobs = require('./programme-state.cjs').jobsOf(child);
  const gateText = jobs.gated().map(({ name, doc }) => [jobs.named ? `slice ${name}` : null, doc.gate?.role, doc.gate?.state, jobs.named ? `(${doc.gate.assignment?.id || 'no assignment'})` : null].filter(Boolean).join(' ')).filter(Boolean).join(', ') || '-';
  const prs = [child.pr, ...(child.prs || [])].filter(pr => pr?.number && ['OPEN', 'DRAFT'].includes(pr.state));
  const unique = [...new Map(prs.map(pr => [pr.number, pr])).values()];
  const verdict = pr => (jobs.forPr(pr.number).review?.verdicts || []).filter(entry => entry.head === pr.head).map(entry => `${entry.verdict} at ${short(entry.head)}`).join(', ') || '-';
  const checks = pr => (pr.checks && pr.checks.at_head === pr.head ? `${pr.checks.state} ${pr.checks.required_passed}/${pr.checks.required_total}` : 'UNKNOWN');
  return [
    `# HANDOVER #${issue}: ${title}`, '',
    'Generated by `programme.cjs handover` from the programme state at each change and by refresh passes. Do not edit it by hand.', digestLine(stateDigest(child)), '',
    `- Task: #${issue} (${open ? 'open' : 'closed'})`,
    `- PATH: ${chain.map(number => `#${number}`).join(' > ')}`,
    `- Status: ${child.lifecycle}; gate ${gateText}; release ${child.release || '-'}`,
    `- Next action: ${child.next_action}`,
    ...(jobs.named ? jobs.live().filter(({ name }) => name !== MAIN).map(({ name, doc }) => `- Next action, slice ${name}: ${doc.next_action}`) : []),
    `- Last updated: ${at} ${/^(?:by|after|at) /.test(gate) ? gate : `at the end of ${gate}`}`, '',
    '## OPEN PRS', '',
    ...(unique.length ? unique.map(pr => `- #${pr.number} ${pr.state} at ${short(pr.head)}; CI ${checks(pr)}; review ${verdict(pr)}; UAT ${child.uat?.state || '-'}`) : ['- None.']), '',
    '## HOLDS AND FINDINGS', '',
    ...[...(child.blockers || []).map(text => `- Blocker: ${text}`), ...findings.map(text => `- ${text}`)].concat(child.blockers?.length || findings.length ? [] : ['- None.']), '',
    '## RECENT DECISIONS', '',
    ...decisions,
    `- Full list: \`programme.cjs trace ${issue}\``, '',
    '## PLAN', '',
    plan ? `- ${plan}` : '- Not recorded yet.', '',
    '## EVIDENCE', '',
    ...(evidence.length ? evidence.map(url => `- ${url}`) : ['- None recorded yet.']),
    ...(note ? [`- Note: ${note}`] : []), '',
  ].join('\n');
}

function readFile(transport, store, file) {
  const response = transport.request(...fileRead(store, file));
  if (response.status === 404) return { text: null, sha: null };
  if (response.status !== 200 || response.json?.encoding !== 'base64') throw new ProgrammeError('GH_FAILED', `Reading ${file} failed (${response.status}).`);
  return { text: Buffer.from(response.json.content, 'base64').toString('utf8'), sha: response.json.sha };
}

// The store must be private before any handover file is written to it.
function checkPrivate(transport, store) {
  const repo = transport.request(...githubReads.repository(store.repository));
  if (repo.status !== 200) throw new ProgrammeError('GH_FAILED', `Reading the store ${store.repository} failed (${repo.status}).`);
  if (typeof repo.json?.private !== 'boolean') throw notWhole(`the store ${store.repository}`, 'the store');
  if (!repo.json.private) throw new ProgrammeError('STORE_NOT_PRIVATE', `The store ${store.repository} is not private, so no handover file was written.`);
}

// Written only to a private store (checked here unless `checked` says this run checked it already),
// against the version read, and read back at the commit it made.
function writeFile(transport, store, file, text, previous, { checked = false } = {}) {
  if (!checked) checkPrivate(transport, store);
  const response = transport.request('PUT', `repos/${store.repository}/contents/${encodePath(file)}`, {
    message: `programme handover: ${file.split('/').pop()}`, content: Buffer.from(text, 'utf8').toString('base64'), branch: store.branch, ...(previous.sha ? { sha: previous.sha } : {}),
  });
  if (response.status === 409 || (response.status === 422 && !previous.sha)) throw new ProgrammeError('STATE_CONFLICT', `${file} moved since it was read; run handover again.`);
  if (response.status < 200 || response.status >= 300) throw new ProgrammeError('GH_FAILED', `Writing ${file} failed (${response.status}).`);
  const commit = response.json?.commit?.sha;
  const readback = commit ? transport.request(...fileRead(store, file, commit)) : null;
  if (readback?.status !== 200 || Buffer.from(readback.json.content || '', 'base64').toString('utf8') !== text) {
    throw new ProgrammeError('STATE_READBACK_MISMATCH', `${file} did not read back as written.`);
  }
  return commit;
}

// The recent decisions on an issue, newest first, as the lines of RECENT DECISIONS: those by accounts that
// can write here (decision-history.cjs decisions), the newest under each topic, and as many owner records without one that no
// later record here replaced, so neither kind crowds the other out. One whose author could not be read is neither
// shown as a decision nor left out in silence: its link is, beside the older one it may replace. A summary that would hold
// a path on a computer or a secret shape is withheld behind its link, so one comment cannot block the whole file.
// `list` holds comments bound to the reader of who can write here.
function recentDecisions(state, history, binding, issue, list) {
  const options = { repo: binding.repository, prefix: binding.record_prefix };
  const unheard = history.unheardText(history.unheard(issue, list, options)), replacing = history.ownerReplacements(issue, list, options);
  const replaced = ({ tag, record, created_at: at }) => !tag && replacing.some(({ comment, entry }) => entry.created_at > at && entry.supersedes.includes(record) && standing(comment) === 'writer');
  const said = history.decisions(issue, list, options).filter(({ entry }) => !replaced(entry))
    .sort((a, b) => b.entry.created_at.localeCompare(a.entry.created_at) || Number(b.entry.id) - Number(a.entry.id));
  const settled = new Set(), decided = [], unread = [], other = [];
  for (const { comment, entry } of said) {
    if (settled.has(entry.tag) || decided.filter(shown => Boolean(shown.tag) === Boolean(entry.tag)).length === DECISIONS) continue;
    const who = standing(comment);
    if (who === 'writer') { if (entry.tag) settled.add(entry.tag); decided.push(entry); } else (who === 'unread' ? unread : other).push(entry);
  }
  // The first few records as links, the rest as a count.
  const linked = (entries, name) => `${entries.slice(0, LINKED).map(entry => `[${name}](${entry.url})`).join(', ')}${entries.length > LINKED ? ` and ${entries.length - LINKED} more` : ''}`;
  return [
    ...decided.map(entry => `- ${entry.tag ? `${unsafe(state, history.topicOf(entry)) ? 'Topic withheld' : history.topicOf(entry)} · ` : ''}${entry.date} · [${unsafe(state, entry.summary) ? 'Summary withheld: open the record' : entry.summary}](${entry.url})`),
    ...(unread.length ? [`- Not known when this was written, and it may change the list above: whether the author of ${linked(unread, 'this record')} can write here.`] : []),
    ...(other.length ? [`- Left out: ${leftOut(other.length)}: ${linked(other, 'left-out record')}. Read them if that person still decided here when they wrote.`] : []),
    ...(unheard ? [`- ${unheard}`] : []),
    ...(decided.length ? ["- Only this issue's own comments were asked which record is replaced: one on another task may replace one of these."] : []),
    ...(decided.length || unread.length || other.length || unheard ? [] : ['- None recorded yet.']),
  ];
}

// Why the finished text may not be written, or null: the last screen over the whole file.
function refusal(state, text) {
  const errors = [];
  state.screenSecrets(errors, text, 'handover');
  if (errors.length) return `The handover file would hold text shaped like a secret, so nothing was written (${errors[0].replace(/^handover /, '')}).`;
  if (DEVICE_PATH.test(text)) return 'The handover file would hold a path on a computer, so nothing was written; link the evidence store instead.';
  return null;
}

const sameText = (earlier, text) => typeof earlier === 'string' && earlier.replace(LAST_UPDATED, '') === text.replace(LAST_UPDATED, '');

// The programme parent's handover file: what a controller taking over needs first. It is drawn from
// facts a complete refresh pass already holds (or the handover command reads): the parent and task
// documents, the open pull request rows the parent page draws (openPrRows, so the two never disagree),
// the parent's comments and the earlier file, whose PLAN, EVIDENCE and note lines are carried. Every
// line taken from state, a title or a comment is withheld when it is shaped like a secret or holds a
// path on a computer, so one bad line never blocks the file; the whole-file screen still runs last.
class ParentHandover {
  constructor({ binding, state, history = require('./decision-history.cjs') }) {
    this.binding = binding;
    this.state = state;
    this.history = history;
    this.issue = binding.parent_issue;
  }

  // The file's path inside the store's state folder, and in the store.
  name() { return `handover/issue-${this.issue}.md`; }
  path() { return handoverPath(this.binding.store, this.issue); }

  safe(text, withheld) { return unsafe(this.state, text) ? withheld : text; }

  // Free text from GitHub or state as one short line, so it can never open a line of its own.
  line(text, limit) { return this.state.cutText(String(text ?? '').replace(/[\u0085\u2028\u2029]/g, ' '), limit); }

  // { text } to write, or { refused } with the reason. `writer` says what wrote it ("by a refresh
  // pass" or "at the end of G1"); `note`, `plan` and `evidence` add to what the earlier file carries.
  // `unreadable` lists the task documents that could not be read ({ issue, code }).
  render({ parent, docs, unreadable = [], rows, storeUnread = null, comments: list, earlier, title, open, writer, now, note = null, plan = null, evidence = [] }) {
    const { state, issue } = this;
    const carried = sectionLines(earlier, 'EVIDENCE');
    const links = [...new Set([...carried.map(line => line.slice(2)).filter(value => URL.test(value)), ...evidence])].slice(-EVIDENCE_LIMIT);
    const keptNote = note ?? (carried.find(line => line.startsWith('- Note: '))?.slice(8) || null);
    const keptPlan = plan || sectionLines(earlier, 'PLAN').map(line => line.slice(2)).find(value => URL.test(value)) || null;
    const queue = state.workQueue(parent.attention);
    const findings = [...queue, ...state.openFindings(parent.attention).filter(entry => !queue.includes(entry))].slice(0, FINDINGS)
      .map(entry => this.safe(state.findingText(entry), `${entry.code}${state.refText(entry)}: text withheld; the attention list has it`));
    const tasks = parent.outcomes.map(outcome => ({ outcome, doc: docs.get(outcome.issue) })).filter(entry => entry.doc).sort((a, b) => a.outcome.issue - b.outcome.issue);
    const ci = row => {
      const pr = row.task ? docs.get(row.task)?.pr : null;
      if (pr?.number === row.number && pr.checks && pr.checks.at_head === pr.head) return pr.checks.state;
      return row.red ? 'RED' : '-';
    };
    const prLine = row => `- #${row.number}${row.draft ? ' (draft)' : ''}${row.where === 'store' ? ' in the evidence store' : `: ${this.safe(this.line(titleLine(row.title) || '-', TITLE_LIMIT), 'title withheld')}`}; `
      + `${row.task ? `task #${row.task}` : 'no task'}; CI ${row.where === 'store' ? '-' : ci(row)}; next: ${this.safe(this.line(row.next || '-', NOTE_LIMIT), 'withheld; open the task')}`;
    // A finished task's leftover gate is not in flight (it never counts as live work or a lane).
    const gates = tasks.filter(({ outcome, doc }) => !state.isFinished(outcome, doc)).flatMap(({ outcome, doc }) => state.jobsOf(doc).live()
      .map(({ name, doc: { gate } }) => `- #${outcome.issue}${state.jobsOf(doc).named ? ` slice ${name}` : ''} ${gate.role || '-'} ${gate.state}${gate.assignment?.id ? ` (${gate.assignment.id})` : ''}`));
    // A plan with no build: a job's G0 return is accepted and it has no later gate. The task's own plan is also built by
    // any slice's G1; a slice's only by its own.
    const plans = tasks.filter(({ doc }) => !state.TERMINAL_LIFECYCLES.includes(doc.lifecycle)).flatMap(({ outcome, doc }) => {
      const jobs = state.jobsOf(doc).views();
      return jobs.filter(({ name, doc: view }) => view.gate?.role === 'G0' && state.currentGateAccepted(view) && (name !== MAIN || !jobs.some(job => job.doc.gate?.role === 'G1')))
        .map(({ name }) => `- #${outcome.issue}${jobs.length > 1 ? ` slice ${name}` : ''}: G0 accepted; no G1 assigned yet`);
    });
    const decisions = recentDecisions(state, this.history, this.binding, this.issue, list);
    const text = [
      `# HANDOVER #${this.issue}: ${this.safe(this.line(title || `Issue ${this.issue}`, TITLE_LIMIT), 'title withheld')}`, '',
      'Generated by `programme.cjs handover` at each gate end and by every complete refresh pass, from the programme state. Do not edit it by hand.', digestLine(parentDigest(parent)), '',
      `- Task: #${this.issue} (${open ? 'open' : 'closed'})`,
      `- PATH: #${this.issue}`,
      `- Status: programme parent; ${state.attentionLine(parent.attention, now)}`,
      `- Next action: ${parentNext()}`,
      `- Last updated: ${now} ${writer}`, '',
      '## OPEN PRS', '',
      ...(rows.length ? rows.map(prLine) : ['- None.']),
      ...(storeUnread ? [`- Evidence store pull requests: not read this time (${storeUnread}).`] : []), '',
      '## GATES IN FLIGHT', '',
      ...(gates.length ? gates : ['- None.']), '',
      '## PLANS WITH NO BUILD', '',
      ...(plans.length ? plans : ['- None.']),
      '- From recorded G0 accepts.', '',
      '## HOLDS AND FINDINGS', '',
      ...unreadable.map(entry => `- Task document not read this time: #${entry.issue} (${entry.code}); its gate and plan lines are missing.`),
      ...(findings.length || unreadable.length ? findings.map(line => `- ${line}`) : ['- None.']), '',
      '## RECENT DECISIONS', '',
      ...decisions,
      `- Full list: \`programme.cjs trace ${issue}\``, '',
      '## PLAN', '',
      keptPlan ? `- ${keptPlan}` : '- Not recorded yet.', '',
      '## EVIDENCE', '',
      ...(links.length ? links.map(url => `- ${url}`) : ['- None recorded yet.']),
      ...(keptNote ? [`- Note: ${keptNote}`] : []), '',
    ].join('\n');
    const refused = refusal(state, text);
    return refused ? { refused } : { text, same: sameText(earlier, text) };
  }
}

// The task documents of the parent's catalogue, read one by one with `read` (number => document or
// null); one that cannot be used is listed with its code instead of stopping the file.
function readChildren(outcomes, read) {
  const docs = new Map();
  const unreadable = [];
  for (const { issue } of outcomes) {
    try { const doc = read(issue); if (doc) docs.set(issue, doc); }
    catch (error) { if (!error.code) throw error; unreadable.push({ issue, code: error.code }); }
  }
  return { docs, unreadable };
}

function parentNext() {
  return `Controller: read CURRENT, answer attention (\`node <Toolkit>/${require('../../../repo/scripts/toolkit-user-state.cjs').PROGRAMME_SCRIPT} attention\`), then run the queue`;
}

const missing = issue => new ProgrammeError('STATE_MISSING', `#${issue} has no programme state document, so it has no handover file.`);

// The parent's file at a gate end: the same render a refresh pass makes, from a live read of the open
// pull requests (as `attention` reads them) and every child document in one snapshot.
function parentFile(context, args, state, parentDoc, now) {
  const { binding, transport, repository, store } = context;
  if (!parentDoc) throw missing(args.issue);
  const reader = new state.ProgrammeGraphReader({ transport, repository });
  const issue = reader.issue(args.issue);
  if (!issue) throw new ProgrammeError('ISSUE_MISSING', `#${args.issue} could not be read.`);
  const snapshot = store.readSnapshot();
  const { docs, unreadable } = readChildren(parentDoc.outcomes, number => store.snapshotDoc(snapshot, 'child', number).doc);
  const prs = reader.graphPullRequests('open', () => {});
  const facts = state.readOpenPrFacts({ reader, binding, parent: parentDoc, docs, open: prs, now });
  const rows = state.openPrRows({ open: prs, storeOpen: facts.store || [], parent: parentDoc, docs, checks: facts.checks, now, account: reader.ownAccount() });
  const earlier = readFile(transport, binding.store, handoverPath(binding.store, args.issue));
  const result = new ParentHandover({ binding, state }).render({ parent: parentDoc, docs, unreadable, rows, storeUnread: facts.store_unread, comments: boundComments(context, state, args.issue),
    earlier: earlier.text, title: issue.title, open: issue.state === 'open', writer: /^(?:by|after|at) /.test(args.gate || '') ? args.gate : `at the end of ${args.gate || 'a gate'}`, now,
    // A note says which gate left it and when, so a later reader can tell an old checkpoint.
    note: args.note ? `${args.note} (${args.gate || 'a gate'}, ${now.slice(0, 10)})` : null, plan: args.plan || null, evidence: args.evidence });
  if (result.refused) throw refuse(result.refused);
  return { text: result.text, earlier };
}

// A task's file: its own state, PRs, open findings and decisions, with the gate's plan and evidence.
// `known` holds what a refresh pass read already (the issue, its comments and its PATH chain), so the
// file costs it no second read of them.
function taskFile(context, args, state, history, parentDoc, now, known = {}) {
  const { binding, transport, repository, store } = context;
  const child = known.child || store.read('child', args.issue).doc;
  if (!child) throw missing(args.issue);
  const reader = new state.ProgrammeGraphReader({ transport, repository, writers: context.writers });
  // The issue and its comments in one request; one that request does not wholly answer is read on its own.
  const facts = known.issue && known.comments ? null : reader.taskFacts([args.issue])?.get(args.issue);
  const issue = known.issue || facts?.issue || reader.issue(args.issue);
  if (!issue) throw new ProgrammeError('ISSUE_MISSING', `#${args.issue} could not be read.`);
  const decisions = recentDecisions(state, history, binding, args.issue, known.comments || facts?.comments || boundComments(context, state, args.issue));
  const findings = state.openFindings(parentDoc?.attention).filter(entry => entry.issue === args.issue).slice(0, FINDINGS).map(entry => state.findingText(entry));
  const earlier = known.earlier || readFile(transport, binding.store, handoverPath(binding.store, args.issue));
  const carried = sectionLines(earlier.text, 'EVIDENCE').map(line => line.slice(2)).filter(value => URL.test(value));
  const evidence = [...new Set([...carried, ...args.evidence])].slice(-EVIDENCE_LIMIT);
  const plan = args.plan || sectionLines(earlier.text, 'PLAN').map(line => line.slice(2)).find(value => URL.test(value)) || null;
  const text = renderHandover({ issue: args.issue, title: issue.title, open: issue.state === 'open', chain: known.chain || pathOf(reader, issue, binding.parent_issue), child,
    findings, decisions, plan, evidence, note: args.note || null, gate: args.gate || 'a gate', at: now });
  const refused = refusal(state, text);
  if (refused) throw refuse(refused);
  return { text, earlier };
}

// Keeps a task's (or the parent's) handover file in step with the programme state (#1265): the
// `handover` command, every write command that changes a task's state and the parent's takeover call
// refresh after their state write. It renders from the state as it stands, carries the earlier file's
// plan and evidence links, writes only to a private store, against the version read, and reads the
// write back; a file that already matches is left alone (NOOP). `context` holds the binding,
// transport, repository and store of an opened programme context.
class HandoverKeeper {
  constructor({ context, state = require('./programme-state.cjs'), history = require('./decision-history.cjs'), now = () => new Date().toISOString() }) {
    Object.assign(this, { context, state, history, now });
  }

  // The file's text as it would be written now, and the earlier file: { text, earlier }.
  render(issue, { gate = null, plan = null, evidence = [], note = null, known = {} } = {}) {
    const { binding, store } = this.context;
    const args = { issue, gate: gate || undefined, plan: plan || undefined, evidence, note: note || undefined };
    const parentDoc = known.parent || store.read('parent', binding.parent_issue).doc;
    const now = this.now();
    return issue === binding.parent_issue ? parentFile(this.context, args, this.state, parentDoc, now) : taskFile(this.context, args, this.state, this.history, parentDoc, now, known);
  }

  // Draws the file and gives the function that writes it when it differs: { outcome: 'WRITTEN' | 'NOOP', commit, text }.
  // Either throws what a read or the write threw. The store is checked to be private right before the write.
  prepare(issue, options = {}) {
    const { binding, transport } = this.context;
    const { text, earlier } = this.render(issue, options);
    if (sameText(earlier.text, text)) return () => ({ outcome: 'NOOP', commit: null, text });
    return () => {
      // One privacy check per keeper: a refresh pass writes up to five files with one.
      if (!this.checked) { checkPrivate(transport, binding.store); this.checked = true; }
      return { outcome: 'WRITTEN', commit: writeFile(transport, binding.store, handoverPath(binding.store, issue), text, earlier, { checked: true }), text };
    };
  }

  write(issue, options = {}) { return this.prepare(issue, options)(); }

  // The requests a task's file reads after a state write, for a caller to make ahead.
  reads(issue) {
    const { binding, repository, store } = this.context;
    return [...store.early.toRead('parent', binding.parent_issue), ...store.early.toRead('child', issue), githubReads.taskFacts(repository, [issue]),
      fileRead(binding.store, handoverPath(binding.store, issue))];
  }
  // And the one before it writes the file.
  checks() { return [githubReads.repository(this.context.binding.store.repository)]; }

  // After a state write: never undoes it and never stops the command. `draw` draws the file now and gives the function
  // that writes it, whose answer is { outcome, reason? }; `refresh` does both.
  draw(issue, options = {}) {
    let write;
    try { write = this.prepare(issue, options); } catch (error) { write = () => { throw error; }; }
    return () => {
      try { return { outcome: write().outcome }; }
      catch (error) { if (!error.code) throw error; return { outcome: 'FAILED', reason: `${error.code}: ${error.message}` }; }
    };
  }
  refresh(issue, options = {}) { return this.draw(issue, options)(); }
}

function command(argv, deps, out, openContext) {
  const args = parse(argv);
  const context = openContext({ command: 'handover', ...(args['repo-root'] ? { 'repo-root': args['repo-root'] } : {}) }, deps);
  const { binding } = context;
  const keeper = new HandoverKeeper({ context, now: deps.now || (() => new Date().toISOString()) });
  const options = { gate: args.gate, plan: args.plan, evidence: args.evidence, note: args.note };
  let outcome = 'DRY_RUN', commit = null, text;
  if (args.apply) ({ outcome, commit, text } = keeper.write(args.issue, options));
  else ({ text } = keeper.render(args.issue, options));
  const file = handoverPath(binding.store, args.issue);
  const url = handoverUrl(binding.store, args.issue);
  out.write(args.json ? `${JSON.stringify({ issue: args.issue, outcome, path: file, url, commit, text }, null, 2)}\n` : `${text}\n${outcome}: ${url}\n`);
  return 0;
}

module.exports = Object.freeze({ DEVICE_PATH, handoverPath, handoverUrl, renderHandover, ParentHandover, HandoverKeeper, stateDigest, parentDigest, fileDigest, readFile, readChildren, parse, command });
