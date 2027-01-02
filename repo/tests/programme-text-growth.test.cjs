'use strict';
// What the programme's scripts read from a comment or a page takes time in step with the text: twice the text, at most about 2.5
// times as long, up to the largest comment that GitHub takes (65,536 characters). It is measured over twice twice the text, where in
// step is 4, this limit 6.25 and a square 16. Growth is asked, never seconds: how long a text takes only says whether it is worth
// measuring.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { parseScript } = require('./support/pinned-parser.cjs');

const ROOT = path.resolve(process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '..', '..'));
const SCRIPTS = path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts');
const load = name => require(path.join(SCRIPTS, name));
// The script outside that folder that reads whole pull request bodies.
const ALSO = 'repo/scripts/toolkit-auto-merge-eligible.cjs';
const LARGEST = 65536, GROWTH = 2.5 ** 2;

const timed = (run, text) => { const from = process.hrtime.bigint(); run(text); return Number(process.hrtime.bigint() - from) / 1e6; };
const long = ([lead, run, end], length) => `${lead}${run.repeat(Math.max(0, Math.floor((length - lead.length - end.length) / run.length)))}${end}`;
// How much longer four times the text takes, asked where the shorter takes `least` ms or is a quarter of `most`; 0 where even the
// longer takes less than that. Four runs of the shorter stand against one of the longer, so a busy computer interrupts both alike. It
// can only add time, so the least of some readings of each counts, and one answer in step is enough.
function growth(run, shape, least, most = LARGEST) {
  const four = length => { let all = 0; for (let n = 0; n < 4; n += 1) all += timed(run, long(shape, length)); return all; };
  let length = 256;
  while (length < most / 4 && Math.min(four(length), four(length)) < least * 4) length *= 2;
  // One interrupted reading of the shorter would hide a square, so it starts at the least of three.
  let short = Math.min(four(length), four(length), four(length)), far = Infinity;
  for (let again = 0; again < 12 && far >= least && far * 4 / short > GROWTH; again += 1) {
    short = Math.min(short, four(length));
    far = Math.min(far, timed(run, long(shape, length * 4)));
  }
  return far < least ? 0 : far * 4 / short;
}

// ---- Each expression as it is written ----

const RUNS = [' ', '\t', '\n', '\r\n', '\n ', '|', '#', '#1', '.', '*', '_', ' #', '`', '~', ';', '. ', '\\', 'a', '1', '-', '=', 'A-', 'a b ', '1, ', '(', '[', '[a](', '<', '<!--', '>', '"', 'x: ', 'a/', '---\n', '| a ', '- ', 'INT-1 ', 'https://', '<a '];
const LEADS = ['x', '', '#', '| ', '- ', '<!-- ', '[', '(', 'a: b', 'INT-TK1-1 '];
// These take longer, and why no comment or page gets there. One that no longer does is to leave the list.
const KEPT = new Map(Object.entries({
  'decision-trace-audit.cjs /\\[([^[\\]]*)\\]\\([^)]*\\)/g': 'it reads a line up to its last `)`, so each link it opens ends',
  'toolkit-auto-merge-eligible.cjs /^(\\s*"version":\\s*")\\d+\\.\\d+\\.\\d+(",?)$/gm': 'it reads the version files of this repository',
  'programme-state.cjs /\\b[A-Za-z0-9-]+\\.[A-Za-z0-9-]+\\.[A-Za-z]{2,}\\b/': 'it reads the short texts of the state file, which Toolkit writes',
  'programme-takeover.cjs /[\\w-]+\\.[\\w-]+\\.[a-z]{2,}/': 'it reads the words of the command, which are short',
  'programme-takeover.cjs /[\\w-]+\\.(?:local|localdomain|lan|home|internal|intranet|corp|private)(?!\\w)/': 'it reads the words of the command, which are short',
  'programme-takeover.cjs /(?<![\\w.-])(?!\\d{4}-\\d{2}-\\d{2}T)[\\w.-]*[a-z][\\w.-]*:\\d{2,5}(?!\\d)/': 'it reads the words of the command, which are short',
}));
function expressions() {
  const found = new Map();
  const walk = (node, file) => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'Literal' && node.regex) found.set(`${file} ${node.raw}`, new RegExp(node.regex.pattern, node.regex.flags));
    for (const value of Object.values(node)) for (const next of Array.isArray(value) ? value : [value]) if (next && typeof next === 'object') walk(next, file);
  };
  for (const file of [...fs.readdirSync(SCRIPTS).filter(name => name.endsWith('.cjs')).map(name => path.join(SCRIPTS, name)), path.join(ROOT, ALSO)]) {
    walk(parseScript(file, fs.readFileSync(file, 'utf8')).tree, path.basename(file));
  }
  return found;
}
test('red-first (426): each expression in the programme\'s scripts takes time in step with its text', () => {
  const shapes = RUNS.flatMap(run => LEADS.flatMap(lead => ['!', '\u2028!'].map(end => [lead, run, end]))), texts = shapes.map(shape => [long(shape, 1024), long(shape, 8192)]);
  const all = expressions(), slow = [];
  for (const [name, expression] of all) {
    const run = text => { expression.lastIndex = 0; text.replace(expression, ''); };
    const at = texts.findIndex(([first, text], index) => (timed(run, first) > 2 || timed(run, text) > 3) && growth(run, shapes[index], 3) > GROWTH);
    if (at >= 0) slow.push(name);
  }
  assert.ok(all.size > 800, `${all.size} expressions read`);
  assert.deepEqual(slow.filter(name => !KEPT.has(name)), [], 'these take longer than in step');
  assert.deepEqual([...KEPT.keys()].filter(name => !slow.includes(name)), [], 'these no longer do');
});

// ---- Each reader of a comment or a page ----

const comment = (body, extra) => ({ id: 7000000001, body, user: { login: 'weijunswj', type: 'User' }, author_association: 'OWNER', created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z', html_url: 'https://github.com/acme/app/issues/30#issuecomment-7000000001', ...extra });
const OPTIONS = { prefix: 'INT-TK421-', repo: 'acme/app' }, SHA = 'a'.repeat(40);
const READERS = (() => {
  const history = load('decision-history.cjs'), closure = load('issue-closure.cjs'), g2 = load('g2-verdict.cjs'), layout = load('programme-page-layout.cjs'), page = load('github-page.cjs');
  const rows = load('programme-rows.cjs'), child = load('programme-child-rows.cjs'), cap = load('review-cap.cjs'), freeze = load('programme-freeze.cjs'), audit = load('decision-trace-audit.cjs'), tags = load('decision-tags.cjs');
  const on = read => text => read([comment(text)]);
  // A page that cannot be read safely is refused, which is an answer as well. Some readers keep their last answer, so each text is new.
  let asked = 0;
  const orRefused = read => text => { try { read(`${text}${asked += 1}`); } catch (error) { if (error.code !== 'PAGE_LAYOUT_HELD') throw error; } };
  return Object.entries({
    'the owner\'s test result': on(list => closure.ownerTestResult(list, 60)),
    'the closing words': text => closure.closingReferences(text, 'acme/app'), 'the owed test': closure.owedUat, 'what it takes back': text => closure.revertsOf(text, 'acme/app'), 'a train\'s rows': closure.mergeTrainRows,
    'an owner record': on(list => history.ownerRecords(30, list, OPTIONS)), 'a replaced record': on(list => history.ownerReplacements(30, list, OPTIONS)), 'any record': on(list => history.records(30, list, OPTIONS)),
    'the decisions shown': on(list => history.decisions(30, list, OPTIONS)), ...(history.unheard ? { 'a record not heard': on(list => history.unheard(30, list, OPTIONS)) } : {}), 'the trace': on(list => history.analyseTrace(history.entriesFromComments(30, list, OPTIONS).entries)),
    'the trace\'s check': text => audit.auditDecisionTraces({ body: text, comments: [comment(text)], recordPrefix: 'INT-TK421-' }), 'a summary': audit.commentSummary, 'a list\'s summary': history.summaryOf, 'a topic': tags.commentTagLabel, 'the text under it': text => tags.underTopic(text, { spaced: true }),
    'the page\'s check, mended': text => audit.repairedBody(text, [{ id: 1, summary: 'x' }]),
    'a verdict': on(g2.newestVerdict), 'a verdict\'s heads': on(g2.verdictHeads), 'a verdict\'s lines': g2.headerLines, 'the verdict for a head': on(list => g2.verdictFor(list, SHA)),
    'a review\'s claims': cap.bodyClaims, 'what a review took': cap.acceptedIn, 'a review\'s proof': text => cap.readBlock(text.split('\n')), 'the review rounds': on(list => cap.roundOf(list, 'x')), 'the row tags': text => cap.rowTags(text, 60),
    'a page as GitHub draws it': page.readPage, 'a page\'s words': page.asDrawn, 'a page\'s comments': page.withoutComments,
    'the lines of a page': layout.markdownLines, 'the parts of a page': text => layout.splitPage(text), 'a page in order': layout.inOrder, 'a page without its blocks': text => layout.withoutBlocks(text), 'the archive of a page': layout.archiveArea,
    'the rows of a page': rows.pageRows, 'a Rows line': rows.countedLines, 'the tasks a body names': text => rows.namedTasks(text, { repository: 'acme/app' }), 'the claims of a body': text => rows.prClaims(text, { parent: 421 }), 'the done-when list': rows.doneWhenList,
    'the checks of a page': child.doneWhenChecks, 'the known limits': child.knownLimits, 'the boxes of a page': child.openBoxes, 'the ticks of a page': child.rowTicks,
    'a frozen page\'s mark': freeze.markOf, 'a page thawed': freeze.thawText, 'the rows of a frozen page': text => freeze.rowsFromPage(text, 30),
    'a return': text => load('programme-checkpoint.cjs').parseReturnBlock(text), 'a failed boarding': text => load('landing-route.cjs').failedBoardings(text), 'a wait': text => load('programme-blockers.cjs').blockerWait(text), 'a task\'s shape': load('programme-task-shape.cjs').shapeProblems, 'a page brought to the shape': text => load('programme-task-shape.cjs').wordProof(text, 'x'), 'an archive note': load('programme-page-archive.cjs').noteText,
  }).map(([name, read]) => [name, orRefused(read)]);
})();
const OPENS = { 'nothing': 'x', 'a record': 'INT-TK421-77 OWNER-DECISION: yes', 'a topic': 'Order of work\n---\nINT-TK421-77 OWNER-DECISION', 'a test result': 'OWNER-UAT-RESULT: PR #60 PASSED', 'a heading': '# TASK\n## DONE WHEN\n- [ ] 1. x\n# ', 'a verdict': `G2-VERDICT: PASS at ${SHA}\n`, 'a fence': '```toolkit-return\nreturn_id: x\n' };
const FILLS = [' ', '\n', '\r\n', '#', '[', '(', '`', 'SUPERSEDES=INT-TK421-1 ', '- [ ] x\n', '<a ', '| a '];
test('(426) what they take from a text is as before', () => {
  const closure = load('issue-closure.cjs'), layout = load('programme-page-layout.cjs'), record = `OWNER-UAT-RESULT: PR #60 PASSED`;
  for (const [body, takes] of [[`${record} \t \r\n--- \t\r\nIt works.`, 'PASSED'], [`${record} . \n---`, null], [`${record}\n\n---`, null], [` ${record}\n---`, null]]) assert.equal(closure.ownerTestResult([comment(body)], 60), takes, JSON.stringify(body));
  const parts = heading => [...layout.splitPage(`# TASK\n\n${heading}\n\n- [ ] 1. x\n`).specs.keys()];
  for (const heading of ['## DONE WHEN', '##   DONE WHEN  ', '## DONE WHEN ##', '##\tDONE WHEN\t## \t', '## DONE WHEN:']) assert.deepEqual(parts(heading), ['DONE WHEN'], heading);
  for (const heading of ['##DONE WHEN', '## DONE WHEN ## x', '## DONE # WHEN', '##  ']) assert.deepEqual(parts(heading), [], heading);
  assert.equal(load('decision-trace-audit.cjs').commentSummary('See [the page](https://example.com/a) and [b](c) [d]'), 'See the page and b d');
});
// Each reader and each fill is asked at every speed of the computer: a text that is read too fast to measure is made longer, past any
// comment, and one that looks slow is asked again at a longer one. A reader that takes less than 1 ms for half a million characters has
// looked at their start alone, or once at each: the test says which those are, and that the known squares are not among them.
const FAR = 2 ** 19, MANY = 'SUPERSEDES=INT-TK421-1 ', ASKED = { 'any record': MANY, 'the trace': MANY, 'the trace\'s check': MANY, 'a task\'s shape': '#\n', 'a page brought to the shape': '## A\n' };
for (const [part, of] of [[0, 3], [1, 3], [2, 3]]) test(`red-first (426): each reader takes time in step on a text that is long enough to measure, at any speed (${part + 1} of ${of})`, t => {
  const slow = [], quick = new Map();
  for (const [name, read] of READERS.filter((_, index) => index % of === part)) for (const fill of [...FILLS, 'INT-TK421-1 ', '#\n', '## A\n']) {
    const shape = ['x\n', fill, '!'], grown = growth(read, shape, 1, FAR);
    if (grown > GROWTH && growth(read, shape, 8, FAR) > GROWTH) slow.push(`${name}: ${JSON.stringify(fill)}`);
    if (!grown) quick.set(name, [...(quick.get(name) ?? []), fill]);
  }
  for (const [name, fills] of quick) t.diagnostic(`under 1 ms for ${FAR} characters, so not measured: ${name}: ${JSON.stringify(fills)}`);
  assert.deepEqual(slow, []);
  assert.deepEqual([...quick].filter(([name, fills]) => fills.includes(ASKED[name])).map(([name]) => name), [], 'not measured');
});
// The same behind each opening, where the largest comment takes long enough to matter.
for (const [part, of] of [[0, 3], [1, 3], [2, 3]]) test(`red-first (426): each reader of a comment or a page takes time in step with its text (${part + 1} of ${of})`, () => {
  const slow = [];
  for (const [name, read] of READERS.filter((_, index) => index % of === part)) {
    const at = Object.entries(OPENS).flatMap(([opens, lead]) => FILLS.map(fill => [opens, [lead, fill, '!']])).find(([, shape]) =>
      !(timed(read, long(shape, 4096)) < 20 && timed(read, long(shape, 16384)) < 60 && timed(read, long(shape, LARGEST)) < 150) && growth(read, shape, 10) > GROWTH);
    if (at) slow.push(`${name}: ${at[0]} before ${JSON.stringify(at[1][1])}`);
  }
  assert.deepEqual(slow, []);
});
