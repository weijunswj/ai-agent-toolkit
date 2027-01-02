'use strict';

// One comment gives one answer, whoever reads it (#1808 rows 421 and 427): what ends a wait for the owner is what the status,
// the handover file, the frozen page and the trace show as a decision, and what only looks like one is named with its comment.
// Each reader is the real command or refresh pass over a fake GitHub. A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { parseScript } = require('./support/pinned-parser.cjs');
const { SCRIPTS } = require('./support/stale-findings-fixture.cjs');
const { ID, OLD, OTHER, TASK, THIRD, TOPIC, WHOLE, answered, by, frozen, handed, limitPage, link, listOf, load, lookedUp, read, readers, rows, say, trace, waiting, waitsWhole, world } = require('./support/one-decision-fixture.cjs');

// ---- row 421 ----

const RECORDS = {
  'a topic right above it': `${TOPIC}\n---\n${ID} OWNER-DECISION: the price stays.`,
  'blank lines before and after the rule': `${TOPIC}\n\n---\n\n${ID} (OWNER-DECISION)\n\nThe price stays.`,
  'a blank line before the rule': `${TOPIC}\n\n---\n${ID} OWNER-DECISION: the price stays.`,
  'a topic that is no tag': `#${TASK}: what it costs\n---\n${ID} OWNER-DECISION: the price stays.`,
  'no topic': `${ID} OWNER-DECISION: the price stays.`,
  'no topic, a rule further down': `${ID} OWNER-DECISION: the price stays.\n\n---\n\nWhat was asked.`,
  'a bold ID': `${TOPIC}\n\n---\n\n**${ID}** OWNER-DECISION: the price stays.`,
  'the ID in code signs': `\`${ID}\` OWNER-DECISION: the price stays.`,
  'a replaced ID in front of the kind': `${TOPIC}\n\n---\n\n${ID} SUPERSEDES=${OLD} OWNER-DECISION: the price stays.`,
  'a replaced ID right behind the sign': `${ID} OWNER-DECISION:SUPERSEDES=${OLD} the price stays.`,
  'the task\'s own series': `INT-TK${TASK}-2 OWNER-DECISION: the price stays.`,
  'a question it quotes': `${ID} OWNER-DECISION: yes to "does it stay?"`,
  'windows line ends': `${TOPIC}\r\n\r\n---\r\n\r\n${ID} OWNER-DECISION: the price stays.`,
  'an edited comment': [`${TOPIC}\n\n---\n\n${ID} OWNER-DECISION: the price stays.`, { updatedAt: '2027-01-30T00:00:00Z' }],
};
// Each opens as a record does and is none, so a list names it.
const MEANT = {
  'a request': `${ID} OWNER-DECISION NEEDED: does the price stay`,
  'a question': `${TOPIC}\n\n---\n\n${ID} OWNER-DECISION: does the price stay?`,
  'no sign behind the kind': `${ID} OWNER-DECISION the price stays.`,
  'a dash behind the kind': `${TOPIC}\n\n---\n\n${ID} OWNER-DECISION - the price stays.`,
  'a topic that asks': `Does it stay?\n\n---\n\n${ID} OWNER-DECISION: the price stays.`,
  'a topic that leads in': `Proposed record:\n\n---\n\n${ID} OWNER-DECISION: the price stays.`,
  'no ID': 'OWNER-DECISION: the price stays.',
};
const NOT = {
  'a quote of another record': `> ${ID} OWNER-DECISION: the price stays.\n\nThat one still holds.`,
  'a record named in a sentence': `See ${ID} OWNER-DECISION: the price stays.`,
  'a record in a code block': `\`\`\`\n${ID} OWNER-DECISION: the price stays.\n\`\`\``,
};
const parts = form => (Array.isArray(form) ? form : [form]);
const answers = (forms, pick) => Object.fromEntries(Object.entries(forms).map(([name, form]) => { const got = readers(...parts(form)); return [name, Object.fromEntries(Object.entries(got).map(([reader, answer]) => [reader, pick(answer, reader)]))]; }));
const every = (forms, value) => Object.fromEntries(Object.keys(forms).map(name => [name, { wait: value, answer: value, status: value, page: value, handover: value, trace: value, limits: value, frozen: value }]));

test('red-first (421): every reader takes an owner record in each of its forms', () => {
  assert.deepEqual(answers(RECORDS, answer => answer.takes), every(RECORDS, true));
});
test('red-first (421): the lookup names an owner record in each of its forms, and only a writer\'s', () => {
  const named = forms => Object.entries(forms).map(([name, form]) => [name, lookedUp(parts(form)[0])]);
  assert.deepEqual(named({ ...RECORDS, ...OPENS }), Object.entries({ ...RECORDS, ...OPENS }).map(([name, form]) => [name, /INT-TK\d+-\d+(?<!-70)/.exec(parts(form)[0])[0]]));
  assert.equal(lookedUp(RECORDS['no topic'], { association: 'NONE' }), null);
});

test('red-first (421): what opens as a record and is none ends nothing, and each list names its comment', () => {
  const pick = (answer, reader) => (answer.takes ? 'taken' : ['wait', 'answer', 'status', 'page'].includes(reader) || answer.named ? 'named' : 'hidden');
  assert.deepEqual(answers(MEANT, pick), every(MEANT, 'named'));
});

// ---- row 427: the replaced ID opens the record's text ----

const OPENS = Object.fromEntries(Object.entries({
  'a full stop behind it': `${ID} OWNER-DECISION: SUPERSEDES=${OLD}. The price stays.`,
  'a comma behind it': `${ID} OWNER-DECISION: SUPERSEDES=${OLD}, the price stays.`,
  'a colon behind it': `${ID} OWNER-DECISION: SUPERSEDES=${OLD}: the price stays.`,
  'a list': `${ID} OWNER-DECISION: SUPERSEDES=${OLD}, INT-TK421-71. The price stays.`,
  'the kind and a scope in brackets': `${ID} (OWNER-DECISION, SCOPE). SUPERSEDES=${OLD}. The price stays.`,
  'bold up to the sign': `**${ID} OWNER-DECISION:** SUPERSEDES=${OLD}. The price stays.`,
  'the kind in bold brackets': `**${ID} (OWNER-DECISION).** SUPERSEDES=${OLD}, the price stays.`,
  'nothing else on the line': `${ID} OWNER-DECISION: SUPERSEDES=${OLD}.`,
}).map(([name, text]) => [name, `${TOPIC}\n---\n${text}`]));
test('red-first (427): a record whose text opens with the replaced ID and a sign is heard by every reader', () => {
  assert.deepEqual(answers(OPENS, answer => answer.takes), every(OPENS, true));
});
test('(427) nothing else becomes a record by it', () => {
  const still = {
    'a question behind it': `${ID} OWNER-DECISION: SUPERSEDES=${OLD}. Does the price stay?`,
    'a request': `${ID} OWNER-DECISION WANTED: SUPERSEDES=${OLD}. The price stays.`,
    'no blank behind the sign': `${ID} OWNER-DECISION:SUPERSEDES=${OLD}. The price stays.`,
    'a dash behind it, no sign': `${ID} OWNER-DECISION SUPERSEDES=${OLD} - the price stays.`,
    'the replaced ID alone': `SUPERSEDES=${OLD}. OWNER-DECISION: the price stays.`,
  };
  assert.deepEqual(answers(still, answer => answer.takes), every(still, false));
});

test('(427) a replaced ID never hides a record: what is one without it is one with it', () => {
  const { ownerRecords } = load('decision-history.cjs'), S = `SUPERSEDES=${OLD}`, hidden = [];
  const heard = body => ownerRecords(421, [{ id: 1, body, created_at: '2026-12-20T00:00:00Z', user: { login: 'acme' } }], { prefix: 'INT-TK421-' }).length === 1;
  let forms = 0;
  for (const id of [ID, `**${ID}**`, `**${ID}`, `\`${ID}\``]) for (const front of ['', ` ${S}`, ` ${S},`]) for (const kind of ['OWNER-DECISION', '(OWNER-DECISION, SCOPE)', '**OWNER-DECISION**', 'SCOPE-CONFIRMED']) for (const beside of ['', ` ${S}`, S]) {
    for (const sign of [':', '.', ':**', '.**', ':`', '']) for (const gap of ['', ' ', '  ', '\t']) for (const opens of ['', S, `${S}.`, `${S},`, `${S}:`, `**${S}**`, `${S} ${S}`]) for (const text of ['', ' The price stays.', ' - it stays.', ' Does it stay?']) {
      const body = `${id}${front} ${kind}${beside}${sign}${gap}${opens}${text}`;
      forms += 1;
      if (heard(body.replace(/\s?SUPERSEDES=\w+(?:[.-]+\w+)*/g, '')) && !heard(body)) hidden.push(body);
    }
  }
  assert.deepEqual([forms, hidden.slice(0, 5)], [96768, []]);
});

test('(421) a quote, a mention and a code block are no record to any reader', () => {
  assert.deepEqual(answers(NOT, answer => answer.takes), every(NOT, false));
});

test('(421) an account that cannot write here decides nothing for any reader; the lists say that one is left out', () => {
  const got = readers(RECORDS['blank lines before and after the rule'], { association: 'NONE', login: 'passer-by' });
  assert.deepEqual([got.wait.takes, got.status.takes, got.handover, got.frozen.takes], [false, false, { takes: false, named: true }, false]);
});

test('(421) a tagged decision without an ID stays on the lists that show it, and ends no wait', () => {
  const got = readers(`${TOPIC}\n---\nThe price stays.`);
  assert.deepEqual([got.wait.takes, got.handover.takes, got.trace.takes], [false, true, true]);
});
test('red-first (421): one that a list shows under its topic and no wait hears is named as that', () => {
  const fx = waiting(), id = say(fx, `${TOPIC}\n---\n${ID} OWNER-DECISION the price stays.`);
  fx.look();
  assert.equal(fx.open('UNBLOCKED'), null);
  for (const text of [handed(fx), frozen(fx)]) assert.match(text, new RegExp(`^(?:- )?Not read as an owner decision: \\[this comment\\]\\([^)]*${link(id)}\\)`, 'm'));
});

test('red-first (421): a topic is one topic with or without blank lines, and records without one never hide each other', () => {
  const fx = world();
  const first = say(fx, `${TOPIC}\n---\nINT-TK421-71 OWNER-DECISION: first.`), second = say(fx, `order  of work\n\n---\n\nINT-TK421-72 OWNER-DECISION: second.`);
  const bare = [73, 74, 74].map(n => say(fx, `INT-TK421-${n} OWNER-DECISION: on its own.`)), ten = Array.from({ length: 9 }, (_, i) => say(fx, `INT-TK421-${80 + i} OWNER-DECISION: later.`));
  const text = handed(fx), traced = trace(fx);
  assert.deepEqual([first, second].map(id => read(text, id).takes), [false, true], 'the newest under the topic, whatever came later without one');
  assert.equal(ten.filter(id => read(text, id).takes).length, 8);
  assert.deepEqual(bare.map(id => /owner records without a topic/.test(listOf(traced, id))), [true, true, true]);
  assert.match(listOf(traced, first), /replaced: 1/);
});

test('red-first (421): a record the task\'s own series names as replaced, and the second of two, leave the live list of the trace', () => {
  const fx = world();
  const own = say(fx, `INT-TK${TASK}-1 OWNER-DECISION: one.`), two = say(fx, 'INT-TK421-71 OWNER-DECISION: two.'), stays = say(fx, 'INT-TK421-72 OWNER-DECISION: three.');
  say(fx, `INT-TK421-75 (OWNER-DECISION)\n\nSUPERSEDES=INT-TK${TASK}-1, INT-TK421-71. Both go.`);
  const text = trace(fx);
  assert.deepEqual([own, two, stays].map(id => /without a topic/.test(listOf(text, id) || '')), [false, false, true]);
  assert.match(text, /plus 2 replaced by SUPERSEDES=/);
});

test('red-first (421): a topic in any words is printed as one safe line', () => {
  const fx = world(), id = say(fx, `# [x](https://example.com) | @someone: ${'long '.repeat(40)}\n---\n${ID} OWNER-DECISION: the price stays.`);
  const line = handed(fx).split('\n').find(text => text.includes(`${link(id)})`));
  assert.match(line, /^- \(X\)\(HTTPS:\/\/EXAMPLE\.COM\) {1,2}@SOMEONE: [A-Z ]*… · 2026-12-20 · \[/);
  assert.ok(line.length < 260, line);
  const hidden = world();
  say(hidden, `C:\\Users\\someone\\notes: the price\n---\n${ID} OWNER-DECISION: the price stays.`);
  assert.match(handed(hidden), /^- Topic withheld · /m);
});

test('red-first (421): rows finds the owner\'s confirmation under blank lines, and names one that does not count', () => {
  const set = (body, extra) => { const fx = world(); fx.look(); const id = say(fx, body, TASK, extra), record = say(fx, 'Task 30 rows\n---\nINT-TK421-90: the rows.'); return [rows(fx, record), id]; };
  for (const body of ['SCOPE-CONFIRMED\n---\nINT-TK421-77: go.', `SCOPE-CONFIRMED\n\n---\n\n${ID} SCOPE-CONFIRMED: go.`, `Scope-confirmed\n\n---\n\n${ID} (OWNER-DECISION)\n\nGo.`]) assert.equal(set(body)[0], 'set', body);
  for (const [body, extra] of [[`${ID} SCOPE-CONFIRMED: go.`], ['SCOPE-CONFIRMED\n\n---\n\nThe owner said go.'], ['SCOPE-CONFIRMED\n---\nThe owner said go.'], [`SCOPE-CONFIRMED\n\n---\n\n${ID} SCOPE-CONFIRMED: go?`],
    [`SCOPE-CONFIRMED\n---\n${ID}: go.`, { association: 'NONE', login: 'passer-by' }]]) {
    const [said, id] = set(body, extra);
    assert.match(said, /^SCOPE_UNCONFIRMED /, body);
    assert.ok(said.includes(`${link(id)} does not count as one`), `${body}: ${said}`);
  }
  assert.doesNotMatch(set('Nothing of the kind.')[0], /does not count as one/);
});

test('red-first (421): the handover list says whose comments were asked what is replaced, where it lists a record', () => {
  const line = /^- Only this issue's own comments were asked which record is replaced/m, fx = world();
  assert.doesNotMatch(handed(fx), line);
  say(fx, RECORDS['no topic']);
  say(fx, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`, OTHER);
  assert.match(handed(fx), line);
});

// ---- row 428: an answer that the next pass would bring back is refused, and says which comment stands against it ----

const REPLACES_IT = {
  'a record on a third task': by(OTHER), 'a request there': by(OTHER, `${TOPIC}\n---\nINT-TK421-79 OWNER-DECISION WANTED: SUPERSEDES=${ID}`),
  'second in a list there': by(OTHER, `INT-TK421-79 OWNER-DECISION: SUPERSEDES=${OLD}, ${ID}. All go as they come.`), 'a task the programme does not hold': by(THIRD),
  'behind another comment that only names it': fx => { say(fx, `About ${ID}.`, OTHER); say(fx, `SUPERSEDES=${ID} was my idea.`, THIRD); return by(OTHER)(fx); },
};
for (const [what, then] of Object.entries(REPLACES_IT)) test(`red-first (428): dispose refuses an answer whose record is replaced elsewhere, and names the comment: ${what}`, () => {
  const { fx, id } = waitsWhole(then), said = answered(fx, WHOLE, `${ID}: the owner closes that task whole first`);
  assert.match(said, /^FINDING_REASON_UNCHECKED: /);
  assert.ok(said.includes(`${ID} is named as replaced in https://github.com/acme/app/issues/`) && said.includes(link(id)), said);
  assert.match(said, /name the record that stands, or if none does, post the owner's decision as a new record/);
});
test('(428) an answer that no pass brings back is taken, whatever else names its record', () => {
  for (const then of [() => {}, by(OTHER, `About ${ID}: see there.`), by(OTHER, `The note says SUPERSEDES=${ID}.`), fx => say(fx, `INT-TK421-79 OWNER-DECISION: SUPERSEDES=${ID}. No.`, OTHER, { association: 'NONE', login: 'passer-by' }), by(OTHER, `INT-TK421-79 OWNER-DECISION: SUPERSEDES=${ID}0. No.`)]) {
    assert.match(answered(waitsWhole(then).fx, WHOLE, `${ID}: the owner closes that task whole first`), /^stays, taken: once the owner decision it names no longer covers it$/);
  }
});
test('(428) a search that did not answer stops no answer and is said; comments that could not be read stop it', () => {
  const { fx } = waitsWhole();
  fx.fails = (method, endpoint) => endpoint.startsWith('search/');
  assert.match(answered(fx, WHOLE, `${ID}: the owner closes that task whole first`), new RegExp(`^stays, taken: .*GitHub's search did not answer, so a comment on a task other than #${TASK} and #421 that replaces ${ID} was not looked for`));
  const unread = waitsWhole(by(OTHER)).fx;
  unread.fails = (method, endpoint) => method === 'GET' && endpoint.includes(`issues/${OTHER}/comments`);
  assert.match(answered(unread, WHOLE, `${ID}: the owner closes that task whole first`), /could not be read, so nothing was written: run the command again/);
});
test('red-first (428): a comment that is not read as the record an answer names is named with the form that works', () => {
  const { fx } = waitsWhole(), id = say(fx, `${TOPIC}\n---\nINT-TK421-78 OWNER-DECISION #${OTHER} closes whole first.`, 421);
  const said = answered(fx, WHOLE, 'INT-TK421-78: the owner closes that task whole first');
  assert.ok(said.startsWith('FINDING_REASON_UNCHECKED') && said.includes(`${link(id)} is not read as that record: its own line has to read "INT-TK421-78 OWNER-DECISION: <text>"`), said);
  say(fx, `${TOPIC}\n---\nINT-TK421-78 OWNER-DECISION: #${OTHER} closes whole first.`, 421);
  assert.match(answered(fx, WHOLE, 'INT-TK421-78: the owner closes that task whole first'), /^stays, taken/);
});
test('red-first (428): the turn-end status names the comment that a wait for the owner did not hear', () => {
  const fx = waiting(), id = say(fx, `${ID} OWNER-DECISION the price stays.`);
  const wait = () => JSON.parse(fx.prints('status --turn-end --json')).blocked.find(task => task.issue === TASK).entries[0];
  assert.equal(wait().result, 'unmet');
  assert.match(wait().why || '', new RegExp(`${link(id)} is not read as an owner record`));
  say(fx, `${ID} OWNER-DECISION: the price stays.`);
  assert.deepEqual([wait().result, wait().why], ['met', undefined]);
});

// ---- what a wait for the owner costs ----

// Each request a run makes for the comments of task `issue`, and for whether an account can write here.
function asks(fx, run, issue = TASK) {
  const before = fx.github.calls.length;
  run();
  const made = fx.github.calls.slice(before).map(call => call.path);
  return [made.filter(path => path.includes(`issues/${issue}/comments`)).length, made.filter(path => path.endsWith('/permission')).length];
}
const times = (count, body, extra) => (fx, issue) => { for (let n = 0; n < count; n += 1) say(fx, body, issue, extra && { ...extra, login: `passer-${n}` }); };
// Per case the pages of comments that the turn-end status and the pass read, and the permissions they ask for: as many as before
// any reader named a comment that a wait did not hear. A task without a comment is known to have none in a pass.
const COST = {
  'no comment at all': [() => {}, [1, 0], [0, 0]], 'ten that are no record': [times(10, 'Plain words.'), [1, 0], [1, 0]], 'one that is meant as a record': [times(1, `${ID} OWNER-DECISION the price stays.`), [1, 0], [1, 0]],
  'five strangers\' that are meant as a record': [times(5, `${ID} OWNER-DECISION the price stays.`, { association: 'NONE' }), [1, 0], [1, 0]], 'three pages': [times(250, 'Plain words.'), [3, 0], [3, 0]],
};
test('(421) the comments of a task that a wait for the owner names are read once in a turn end and once in a pass, and nobody is asked for', () => {
  const got = Object.entries(COST).map(([name, [set]]) => { const fx = waiting(); set(fx, TASK); return [name, asks(fx, () => fx.prints('status --turn-end --json')), asks(fx, () => fx.look())]; });
  assert.deepEqual(got, Object.entries(COST).map(([name, [, turnEnd, pass]]) => [name, turnEnd, pass]));
});
test('(421) so are those of a page that the programme does not hold, for two waits on it as for one', () => {
  for (const waits of [['owner #32 after 2026-12-20: the price'], ['owner #32 after 2026-12-20: the price', 'owner #32 after 2026-12-21: the name']]) {
    const fx = world(); fx.look(); fx.github.addIssue(THIRD, { body: 'Another page.' }); times(105, 'Plain words.')(fx, THIRD);
    fx.patch(doc => { doc.blockers = waits; }); fx.look();
    assert.deepEqual([asks(fx, () => fx.look(), THIRD), asks(fx, () => fx.prints('status --turn-end --json'), THIRD)], [[2, 0], [2, 0]], String(waits.length));
  }
});

// ---- no reader of its own ----

// Each function that asks decision-history.cjs or the reader of IDs under it, with the reader above (readers, lookedUp, rows) that
// puts the forms to it through a command or a pass, or why no form reaches it.
const INNER = 'a part of the one reader', IDS = 'it reads IDs, not what a comment decides';
const ASKS = {
  'decision-history.cjs supersededIds': INNER, 'decision-history.cjs entriesFromComments': INNER, 'decision-history.cjs entriesOf': INNER, 'decision-history.cjs traced': INNER,
  'decision-history.cjs decisions': INNER, 'decision-history.cjs unheard': INNER, 'decision-history.cjs read': ['trace'],
  'decision-trace-audit.cjs recordFacts': IDS, 'decision-trace-audit.cjs auditDecisionTraces': IDS, 'programme-answers.cjs recordsIn': IDS,
  'programme-answers.cjs replaced': ['answer'], 'programme-answers.cjs decisionGone': ['answer'],
  'programme-blockers.cjs said': ['wait', 'answer'], 'programme-blockers.cjs unheardSince': ['wait'], 'programme-blockers.cjs on': ['answer'], 'programme-blockers.cjs replacedNote': ['answer'],
  'programme-child-rows.cjs openLimits': ['limits'], 'programme-handover.cjs recentDecisions': ['handover'],
  'programme-row-checks.cjs newestRecord': 'any writer\'s word on a check counts there, an owner record or not', 'programme-row-records.cjs constructor': 'it reads rows records, which any writer may post', 'programme-row-records.cjs reason': IDS,
  'programme-state.cjs latestDecisionComment': ['page'], 'programme-state.cjs rowFacts': 'it reads rows records, which any writer may post', 'programme-state.cjs diffFreeze': ['frozen'],
  'programme-status.cjs parentTrace': ['status'], 'programme-status.cjs task': ['status'], 'programme.cjs rows': ['rows'], 'programme.cjs traceCommand': ['trace'],
  'programme-takeover.cjs freeNumber': IDS, 'programme-takeover.cjs lineFor': IDS, 'programme-takeover.cjs settleNumber': IDS, 'toolkit-lookup-records.cjs ownName': ['lookup'],
};
const KINDS = /OWNER-DECISION|SCOPE-CONFIRMED/, READS = new Set(['ownerRecords', 'ownerReplacements', 'records', 'traced', 'decisions', 'unheard', 'entriesFromComments', 'recordId']);
const COMPARES = new Set(['RegExp', 'test', 'match', 'matchAll', 'search', 'includes', 'startsWith', 'endsWith', 'indexOf', 'lastIndexOf', 'split']);
// What the scripts of both folders do with it: { asks: who calls the one reader, own: where a script looks for an owner kind itself }.
function readingOf() {
  const asks = new Set(), own = [];
  for (const dir of [SCRIPTS, path.join(SCRIPTS, '../../../repo/scripts')]) for (const name of fs.readdirSync(dir, { recursive: true }).filter(each => /\.[cm]?js$/.test(each))) {
    const file = path.join(dir, name), text = fs.readFileSync(file, 'utf8'), reads = /decision-history|decision-trace-audit/.test(text);
    if (!reads && !KINDS.test(text)) continue;
    const walk = (node, up, inside) => {
      if (Array.isArray(node)) { for (const each of node) walk(each, up, inside); return; }
      if (!node || typeof node.type !== 'string') return;
      let fn = inside;
      const key = up?.type === 'VariableDeclarator' ? up.id.name : ['Property', 'MethodDefinition', 'PropertyDefinition'].includes(up?.type) ? up.key.name : null;
      if (/Function/.test(node.type)) fn = node.id?.name ?? key ?? inside;
      const callee = at => at?.type === 'CallExpression' || at?.type === 'NewExpression' ? at.callee.property?.name ?? at.callee.name : null;
      if (reads && (READS.has(callee(node)) || (node.type === 'Literal' && READS.has(node.value)))) asks.add(`${name} ${fn}`);
      const said = node.type === 'Literal' ? node.regex?.pattern ?? node.value : node.type === 'TemplateElement' ? node.value.raw : null;
      if (name !== 'decision-history.cjs' && typeof said === 'string' && KINDS.test(said)
        && (node.regex || !/[a-z]/.test(said) || COMPARES.has(callee(up)) || up?.type === 'BinaryExpression')) own.push(`${name} ${fn}: ${said}`);
      for (const part of Object.values(node)) if (part && typeof part === 'object') walk(part, node, fn);
    };
    walk(parseScript(file, text).tree, null, 'on load');
  }
  return { asks: [...asks].sort(), own };
}
test('red-first (421): each script that reads an owner\'s decision asks the one reader, and each that asks is put the forms', () => {
  const { asks, own } = readingOf();
  assert.deepEqual(own, [], 'a script that looks for an owner kind itself: ask ownerRecords (decision-history.cjs)');
  assert.deepEqual(asks, Object.keys(ASKS).sort(), 'name a new one in ASKS with the reader that puts the forms to it');
  const put = new Set([...Object.keys(every({ one: '' }, true).one), 'lookup', 'rows']);
  assert.deepEqual(Object.values(ASKS).filter(Array.isArray).flat().filter(name => !put.has(name)), []);
});
