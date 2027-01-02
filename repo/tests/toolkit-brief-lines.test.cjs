'use strict';

// Every line of a brief is read by one reader (toolkit-gate-brief.cjs), and means the same to all who ask: a line that stands in
// a code block or a comment is a quote, never the chat's own order. What a chat may do for its job, which gate it is, its start,
// its go-ahead and the turn end's lists all go by it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const route = require('../scripts/toolkit-gate-route.cjs');
const launch = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
const ready = require('../scripts/toolkit-owed-ready-line.cjs');
const { GateChats } = require('../scripts/toolkit-gate-chats.cjs');
const { givesJob } = require('../scripts/toolkit-gate-brief.cjs');
const { workNamed } = require('../scripts/toolkit-owed-builds.cjs');
const { coverOf } = require('../scripts/toolkit-claude-waiting-launches.cjs');
const { classifyRunType } = require('../scripts/toolkit-usage-report.cjs');

const registry = route.loadRegistry();
const F = '```', A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
const NOT_READ = /in a code block or a comment, where none counts/;
const { model: PIN } = registry.profiles['owner-claude'].routes.BUILDER, HOST_MODEL = `claude-${PIN.replace('.', '-')}`;
const ROUTE = { G0: `DISCOVERY ${PIN}/xhigh`, G1: `BUILDER ${PIN}/high`, G2: `opus ${PIN}/xhigh` };
const EFFORT = { G0: 'xhigh', G1: 'high', G2: 'xhigh' };
const JOB = { G0: id => `plan ${id}`, G1: () => 'PR 1700', G2: (id, head) => `PR 1700 at ${head}` };
// A whole brief, as a controller writes it.
const brief = (gate, id, head = C) => `Gate: ${gate}\nRoute: owner-claude ${ROUTE[gate]}\nAssignment: ${id}\nJob: ${JOB[gate](id, head)}\nTask: #1700 the older work, PR 1700\nFirst turn: reply only READY, then stop. The controller sends the go-ahead.`;
const set = text => text.split('\n').map(line => (line ? `    ${line}` : line)).join('\n');
const QUOTES = { 'in a code block': text => `${F}\n${text}\n${F}`, 'in a comment': text => `<!--\n${text}\n-->`, 'set in by four blanks': set };
const relay = note => `<relay from="coordinator" session="s" current-time="2026-12-04T07:40:25Z" reason="spawn">\n  Started for you by the coordinator.\n  <note>\n${note}\n  </note>\n</relay>`;
const side = text => `Background (from the session that started this one):\nThis is the repository acme/app.\n\nTask:\n${text}`;

function checkout(dir) {
  const root = path.join(dir, 'work');
  fs.mkdirSync(path.join(root, '.git', 'refs', 'remotes', 'origin'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feat-a\n');
  fs.writeFileSync(path.join(root, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/acme/app.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n');
  fs.writeFileSync(path.join(root, '.git', 'refs', 'remotes', 'origin', 'HEAD'), 'ref: refs/remotes/origin/main\n');
  return root;
}
const stamp = gate => (gate ? `host-verified ${PIN}/xhigh pin=owner-claude/opus` : 'UNVERIFIED');
const verdict = (head, gate = 'G2') => ({ tool_name: 'mcp__github__add_issue_comment', tool_input: { owner: 'acme', repo: 'app', issue_number: 1790, body: `Toolkit-G2: PASS ${head} tier=RISKY\nRoute: ${stamp(gate)}\nLows: 0\nMediums: 0\n\nReport: evidence/g2/REPORT.md` } });
const bash = command => ({ tool_name: 'Bash', tool_input: { command } });
const bind = id => bash(`node "C:/t/skills/github-program-reconciler/scripts/programme.cjs" bind --issue 1700 --assignment ${id} --session $CLAUDE_CODE_SESSION_ID`);

// A chat opened with `text`; each call goes through the governance hook's route decision, and what the chat reads comes back.
let chats = 0;
function chat(t, text, effort = 'xhigh', environment = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-lines-')), file = path.join(dir, 'chat.jsonl'), id = `local_brief-${chats += 1}`;
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, [{ type: 'user', message: { role: 'user', content: text } }, { type: 'assistant', message: { model: HOST_MODEL }, effort }].map(row => JSON.stringify(row)).join('\n') + '\n');
  const input = { session_id: `cli-${id}`, transcript_path: file, cwd: checkout(dir), effort: { level: effort } }, gateChats = new GateChats({ directory: path.join(dir, 'home') });
  return {
    gate: () => route.evaluate({ input, environment: {}, registry }).gate,
    call(call) {
      const notes = [], deny = route.preToolUse({ ...input, ...call }, { environment: { CLAUDE_CODE_HOST_SESSION_ID: id, ...environment }, registry, notes, gateChats });
      return { deny, word: deny || notes.map(({ text: said, step }) => `${said} ${step}`).join('\n') };
    },
  };
}
const OPENED = { plain: text => text, 'a side session': side, 'a Projects chat': relay };

test('red-first (#1807 row 228): a chat that quotes a whole older brief is no gate chat by it, and is told so', t => {
  const wrong = [];
  for (const gate of ['G0', 'G1', 'G2']) for (const [form, quote] of Object.entries(QUOTES)) for (const [opened, open] of Object.entries(OPENED)) {
    const name = `${gate}, ${form}, ${opened}`, text = open(`Say what went wrong in this older brief:\n\n${quote(brief(gate, `${gate.toLowerCase()}-1700-old`))}`);
    // Its own effort is not the older gate's: as that gate's chat, each of its tools is refused.
    const world = chat(t, text, 'medium');
    if (world.gate() !== null) wrong.push(`${name}: read as a ${world.gate()}`);
    for (const [what, call] of [['a push', bash('git push origin feat-a')], ['a bind', bind('g0-1700-old')], ['a comment', verdict(A, null)]]) {
      const { deny, word } = world.call(call);
      if (deny) wrong.push(`${name}: ${what} refused: ${deny.slice(0, 90)}`);
      else if (!NOT_READ.test(word) || !/this chat is no gate chat and its call was checked against no gate/.test(word)) wrong.push(`${name}: ${what} goes through without a word`);
    }
    if (world.call(bash('git status')).word) wrong.push(`${name}: a plain read is told of it`);
  }
  assert.deepEqual(wrong, []);
});

test('red-first (#1807 row 228): beside a whole older brief in a quote, above or below, a chat goes by its own lines', t => {
  const wrong = [];
  const CALLS = { G0: [bind('g0-1790-own'), bind('g0-1700-old')], G1: [bash('git push origin feat-a'), null], G2: [verdict(A), verdict(C)] };
  for (const gate of ['G0', 'G1', 'G2']) for (const older of ['G0', 'G1', 'G2']) for (const [form, quote] of Object.entries(QUOTES)) for (const above of [true, false]) {
    const own = brief(gate, `${gate.toLowerCase()}-1790-own`, A), old = `The older one:\n\n${quote(brief(older, `${older.toLowerCase()}-1700-old`))}\n\nYours:`;
    const name = `${gate} beside a ${older} ${form}, ${above ? 'above' : 'below'}`, [mine, theirs] = CALLS[gate], text = above ? `${old}\n\n${own}` : `${own}\n\n${old}`;
    const first = chat(t, text, EFFORT[gate]).call(mine);
    if (first.deny) wrong.push(`${name}: its own call refused: ${first.deny.slice(0, 110)}`);
    if (above !== NOT_READ.test(first.word)) wrong.push(`${name}: ${above ? 'not told' : 'told for nothing'}`);
    if (theirs && !chat(t, text, EFFORT[gate]).call(theirs).deny) wrong.push(`${name}: the older brief's call goes through`);
  }
  assert.deepEqual(wrong, []);
});

test('red-first (#1807 row 241): a note the host sets in is the brief itself, blank lines in it and all, and a text that is all code is not', () => {
  const own = brief('G2', 'g2-1790-own', A).replace('\nJob:', '\n\nJob:');
  const all = (text, by) => text.split('\n').map(line => (line ? by + line : line)).join('\n');
  for (const by of ['', '  ', '      ']) {
    const read = route.parseBrief(relay(all(own, by)));
    assert.deepEqual([read.gate, read.assignment, read.job, read.task, read.held, read.quoted], ['G2', 'g2-1790-own', `PR 1700 at ${A}`, '#1700 the older work, PR 1700', true, []], JSON.stringify(by));
    assert.equal(classifyRunType([relay(all(own, by))]), 'g2', `the usage report: ${JSON.stringify(by)}`);
    assert.match(launch.preToolUse({ tool_name: 'mcp__ccd_session__start_session', tool_input: { title: 'Notes', prompt: relay(all('Gate: G2', by)) } }, { environment: {}, registry }).hookSpecificOutput.permissionDecisionReason, /./, `a start that quotes the relay: ${JSON.stringify(by)}`);
  }
  // An older brief quoted so, as all there is: by four, by six in a plain message, by four within the host's six.
  for (const [name, text] of Object.entries({ 'a note, by four': relay(all(own, '    ')), 'a note, by eight': relay(all(own, '        ')), 'a note, by a tab': relay(all(own, '\t')), 'a set-in note, by four': relay(all(own, ' '.repeat(10))), 'a message, by four': all(own, '    '), 'a message, by six': all(own, '      ') })) {
    const read = route.parseBrief(text);
    assert.deepEqual([read.gate, read.assignment, read.job, read.task, read.held, read.quoted.includes('Gate')], [null, null, null, null, false, true], name);
  }
});

// An older opening quoted whole, its relay tags with it, is a quote like any other line.
test('red-first and break list (#1807 row 228): an older opening quoted with its relay tags is none of the chat\'s own', t => {
  const wrong = [], six = text => text.split('\n').map(line => (line ? `      ${line}` : line)).join('\n');
  const CALLS = { G0: [bind('g0-1790-own'), bind('g0-1700-old')], G1: [bash('git push origin feat-a')], G2: [verdict(A), verdict(C)] };
  const at = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${name}: ${JSON.stringify(got)}`); };
  for (const gate of ['G0', 'G1', 'G2']) for (const [form, quote] of Object.entries(QUOTES)) for (const [opened, open] of Object.entries({ plain: OPENED.plain, side })) for (const note of [x => x, six]) {
    const name = `${gate}, ${form}, ${opened}`, low = gate.toLowerCase(), old = quote(relay(note(brief(gate, `${low}-1700-old`)))), own = brief(gate, `${low}-1790-own`, A);
    // Alone: no gate chat, and told.
    const alone = chat(t, open(`Say what went wrong:\n\n${old}`), 'medium'), { deny, word } = alone.call(bash('git push origin feat-a'));
    if (alone.gate() !== null || deny || !NOT_READ.test(word) || !/this chat is no gate chat/.test(word)) wrong.push(`${name}, alone: ${alone.gate()}, ${word.slice(0, 90)}`);
    // Beside the chat's own order, above it and below it: that one decides.
    for (const [where, text] of [['above', `${old}\n\nYours:\n\n${own}`], ['below', `${own}\n\nThe older one:\n\n${old}`]]) {
      const [mine, theirs] = CALLS[gate], first = chat(t, open(text), EFFORT[gate]).call(mine);
      if (first.deny) wrong.push(`${name}, ${where}: its own call refused: ${first.deny.slice(0, 110)}`);
      if (theirs && !chat(t, open(text), EFFORT[gate]).call(theirs).deny) wrong.push(`${name}, ${where}: the older one's call goes through`);
    }
  }
  const Module = require('node:module'), load = Module._load;
  const noPage = run => { t.mock.method(Module, '_load', function (request, ...others) { if (request.endsWith('github-page.cjs')) throw new Error('gone'); return load.call(this, request, ...others); }); try { return run(); } finally { t.mock.restoreAll(); } };
  const read = (text, opening) => { const { gate, assignment, relay: counted, quoted } = route.parseBrief(text, { opening }); return [gate, assignment, counted, quoted.includes('Gate')]; };
  const old = brief('G2', 'g2-1700-old'), mine = brief('G2', 'g2-1790-own', A), code = text => `${F}\n${text}\n${F}`, OWN = ['G2', 'g2-1790-own', false, true], NONE = [null, null, false, true], ITS = ['G2', 'g2-1790-own', true, true], REAL = ['G2', 'g2-1790-own', true, false], context = text => `<session-context>${text}</session-context>`;
  const TABLE = {
    // The host's own relay, and one set in as code.
    'set in by four, all there is': [set(relay(old)), NONE],
    'set in by a tab, its own order behind it': [`${relay(old).replace(/^/gm, '\t')}\n\n${mine}`, OWN],
    'set in by four behind the context': [`${context('x')}\n\n${set(relay(old))}`, NONE],
    'set in by three: no code': [`   ${relay(mine)}`, REAL],
    'the host\'s own behind blank lines': [`\n\n\n\n\n${relay(mine)}`, REAL],
    // What stands behind a quoted one.
    'the chat\'s own lines set in by six under it, as main reads them': [`Was:\n${code(relay(old))}\n\n${six(mine)}`, OWN],
    'so, and a block in them': [`Was:\n${code(relay(old))}\n\n${six(`${code(old)}\n\n${mine}`)}`, OWN],
    'so, under two older openings': [`Was:\n${code(relay(old))}\n\nAnd:\n${code(relay(old))}\n\n${six(mine)}`, OWN],
    'so, under a comment': [`Was:\n<!--\n${relay(old)}\n-->\n\n${six(mine)}`, OWN],
    'set in by four under it: code': [`Was:\n${code(relay(old))}\n\n${set(mine)}`, NONE],
    'the block goes on behind it': [`Was:\n${F}\n${relay(old)}\n${old}\n${F}\n\n${mine}`, OWN],
    'the block never ends': [`Was:\n${F}\n${relay(old)}\n\n${mine}`, NONE],
    'it never closes': [`Was:\n${code(relay(old).replace('</relay>', ''))}\n\n${mine}`, OWN],
    'the older one with its own context': [`Was:\n${code(`${context('x')}\n${relay(old)}`)}`, NONE],
    'its own line under it that names no gate': [`Was:\n${code(relay(old))}\n\nGate: none`, ['none', null, false, true]],
    'two of them': [`Was:\n${code(relay(old))}\n\n${code(relay(old))}`, NONE],
    'one that is not quoted behind it': [`Was:\n${code(relay(old))}\n\nNow:\n${relay(mine)}`, ITS],
    'two behind it, the first quoted too': [`Was:\n${code(relay(old))}\n\n${code(relay(old))}\n\nNow:\n${relay(mine)}`, ITS],
    'one that is not quoted in front of it': [`Now:\n${relay(mine)}\n\nWas:\n${code(relay(old))}`, REAL],
    'one behind it that names no gate': [`Was:\n${code(relay(old))}\n\nNow:\n${relay('Go on.')}`, [null, null, true, true]],
    'its first line beside the tag': [`Was:\n${code(relay('x').replace('<note>\nx', '<note>Gate: G2'))}`, NONE],
    'behind the host\'s own context': [`${context('x')}\nWas:\n${code(relay(old))}`, NONE],
    'a block left open in that context': [`${context(`\n${F}\nx\n`)}\nWas:\n${relay(mine)}`, ['G2', 'g2-1790-own', true, false]],
    'the block starts behind it': [`Was:\n${relay(mine)}\n\n${F}\nx\n${F}`, ['G2', 'g2-1790-own', true, false]],
    'it is not sure that it is quoted': [`Was:\n${relay(mine)}`, ['G2', 'g2-1790-own', true, false]],
  };
  for (const [name, [text, want]] of Object.entries(TABLE)) at(name, read(text, true), want);
  at('a start\'s', read(`See:\n${code(relay(old))}`, false), NONE);
  at('a start\'s, with its own order', read(`${code(relay(old))}\n\n${mine}`, false), OWN);
  at('its read failed: it counts, as an unquoted one', noPage(() => read(`Was:\n${code(relay(old))}`, true)), ['G2', 'g2-1700-old', true, false]);
  const start = prompt => launch.preToolUse({ tool_name: 'mcp__ccd_session__start_session', tool_input: { title: 'Read an older brief', prompt, background: 'b'.repeat(90), model: HOST_MODEL, effort: 'medium' }, effort: { level: 'medium' } }, { environment: {}, registry }).hookSpecificOutput ?? {};
  for (const [form, quote] of Object.entries(QUOTES)) {
    const { permissionDecision, additionalContext } = start(`Say what went wrong:\n\n${quote(relay(old))}`);
    if (permissionDecision || !NOT_READ.test(additionalContext)) wrong.push(`a start, ${form}: ${permissionDecision}, ${additionalContext}`);
    at(`the usage report, ${form}`, classifyRunType([`Say what went wrong:\n\n${quote(relay(old))}`]), 'other');
  }
  at('the usage report, a real one', classifyRunType([`${context(`\n${F}\nx\n`)}\n${relay(mine)}`]), 'g2');
  at('the usage report, its own order first', classifyRunType([`${mine}\n\n${code(relay(brief('G1', 'g1-1700-old')))}`]), 'g2');
  at('the usage report, two of them', classifyRunType([`Was:\n${code(relay(old))}\n\n${code(relay(old))}`]), 'other');
  at('the usage report, a real one in the next message', classifyRunType([`Was:\n${code(relay(brief('G1', 'g1-1700-old')))}`, relay(mine)]), 'g2');
  at('the usage report, its read failed', noPage(() => classifyRunType([`Was:\n${code(relay(old))}`])), 'g2');
  // Many of them are read in time.
  const many = `Was:\n${code(`${relay('x')}\n`.repeat(3000))}\n\n${mine}`, began = performance.now();
  at('three thousand of them', read(many, true), ['G2', 'g2-1790-own', false, false]);
  if (performance.now() - began > 20000) wrong.push(`three thousand of them took ${Math.round(performance.now() - began)} ms`);
  assert.deepEqual(wrong, []);
});

// The start of a chat (toolkit-claude-gate-launch-hook.cjs).
test('red-first (#1807 row 228): a start whose brief only quotes a gate\'s is no gate start, and the one who starts it is told', () => {
  const start = fields => launch.preToolUse({ tool_name: 'mcp__ccd_session__start_session', tool_input: { title: 'Read an older brief', prompt: 'x', background: 'b'.repeat(90), model: HOST_MODEL, effort: 'high', ...fields }, effort: { level: 'high' } }, { environment: {}, registry }).hookSpecificOutput ?? {};
  for (const [form, quote] of Object.entries(QUOTES)) {
    const prompt = `Say what went wrong in it:\n\n${quote(brief('G2', 'g2-1700-old'))}`, own = `${prompt}\n\nYours:\n\n${brief('G1', 'g1-1790-own')}`;
    const plain = start({ prompt, model: 'claude-sonnet-5-6' });
    assert.equal(plain.permissionDecision, undefined, `${form}: ${plain.permissionDecisionReason}`);
    assert.match(plain.additionalContext, /the first `Gate:`, `Route:` and `Assignment:` lines of this brief stand in a code block or a comment, where none counts, so this start was checked as no gate's/, form);
    assert.match(start({ prompt, title: 'G2 PR 1700' }).permissionDecisionReason, /has no `Gate:` line.* Here the first `Gate:`, `Route:` and `Assignment:` lines of this brief stand in a code block/, form);
    assert.deepEqual(start({ prompt: own }), {}, `${form}: its own lines decide`);
    assert.ok(start({ prompt: own, effort: 'xhigh' }).permissionDecisionReason.includes(`above its pin ${PIN}/high`), `${form}: and are checked`);
  }
  assert.deepEqual(start({ prompt: `Fix it.\n\n${F}\nGate: none\n${F}\n\nGate: none` }), {}, 'a start that says it is no gate is told nothing');
});

// The turn end's lists (toolkit-owed-check-hook.cjs), its waiting starts and the usage report.
test('red-first (#1807 row 228): a go-ahead, a start and a report read no quoted line as the order', () => {
  for (const [form, quote] of Object.entries(QUOTES)) {
    const old = `The older one:\n\n${quote(brief('G2', 'g2-1700-old'))}`;
    assert.deepEqual([givesJob(old), ready.messagePrs(old, 'G1'), ready.taskLine(old), ready.statedPrs(old), ready.trainOf(old)], [false, [], '', [], null], form);
    assert.deepEqual(ready.messagePrs(`${old}\n\nGo on.\nJob: PR 1790`, 'G1'), [1790], `${form}: its own line counts`);
    assert.deepEqual(workNamed(`${old}\n\nYours:\n\n${brief('G1', 'g1-1790-own').replace(/PR 1700/g, 'PR 1790')}`).prs, [1790], form);
    const own = brief('G2', 'g2-1790-own').replace(/^First turn.*$/m, 'Start at once.');
    const held = text => coverOf([{ gate: 'G2', assignment: 'x', brief: text, at: 1, kind: 'start' }]);
    assert.equal(typeof held(`${old}\n\n${own}`), typeof held(own), form);
    assert.equal(route.parseBrief(`${old}\n\n${own}`).held, false, `${form}: an older hold holds nothing`);
    assert.equal(classifyRunType([relay(`${old}\n\nGo on.`)]), 'other', form);
    assert.equal(classifyRunType([relay(`${old}\n\nYours:\n\n${brief('G1', 'g1-1790-own')}`)]), 'g1', form);
  }
  // What stays: each form main reads.
  for (const [text, want] of [['Job: PR 5', [5]], ['  Job: PR #5', [5]], ['`Job: PR 5`', [5]], ['Job: `PR 5`', [5]], ['Job: see below.\nJob: PR 5', [5]], ['**Job:** PR 5', [5]], ['Job: plan next', []], ['My Job: PR 5', []], ['`Job: PR 4` was the old one.\nJob: PR 5', [5]]]) assert.deepEqual(ready.messagePrs(text, 'G1'), want, text);
  assert.equal(ready.taskLine('- **Task:** #7 merge train PR 40'), 'Task: #7 merge train PR 40');
  assert.equal(ready.trainOf('Task: #7 merge train PR 40 (members 1, 2)').pr, 40);
  assert.equal(route.parseBrief(side('Build it.')).task, '', 'the host\'s own bare line is the first, as it was');
});

// #1807 row 239: where the check of a chat's brief broke off, its call was judged by nobody and nothing was said. Each breaks in turn.
test('red-first and break list (#1807 row 239): a check that breaks off gives the gate chat check\'s own answer', t => {
  const Module = require('node:module'), load = Module._load, CANNOT = /^Toolkit gate chat check: the check could not run \(gone\), so /;
  const broken = (names, run) => { t.mock.method(Module, '_load', function (request, ...others) { if (names.some(name => request.endsWith(name))) throw new Error('gone'); return load.call(this, request, ...others); }); try { return run(); } finally { t.mock.restoreAll(); } };
  const SERVED = ['toolkit-transcript-tail.cjs'], open = fs.openSync;
  // The app holds its log for a moment.
  const noBrief = run => { t.mock.method(fs, 'openSync', function (file, ...others) { if (String(file).endsWith('chat.jsonl') && others[0] === 'r') throw new Error('gone'); return open.call(this, file, ...others); }); try { return run(); } finally { t.mock.restoreAll(); } };
  const push = bash('git push origin feat-a'), G1 = brief('G1', 'g1-1790-own'), G2 = brief('G2', 'g2-1790-own', A), unread = bash('gh pr comment 1790 --body "$SAID"');
  const wrong = [], ask = (name, text, effort, call, want, via = run => broken(SERVED, run), environment = {}) => { const { deny, word } = via(() => chat(t, text, effort, environment).call(call)); const got = deny ? 'refused' : word ? 'told' : 'silent'; if (got !== want || (want !== 'silent' && !CANNOT.test(word) && !environment.TOOLKIT_GATE_ROLE)) wrong.push(`${name}: ${got}, ${word.slice(0, 120)}`); };
  // A review: its verdict, for its own commit or another, a second one in the call, and one that cannot be read.
  ask('a review\'s verdict', G2, 'xhigh', verdict(A), 'refused'); ask('for another commit', G2, 'xhigh', verdict(B), 'refused'); ask('a comment that cannot be read', G2, 'xhigh', unread, 'refused');
  ask('a review\'s push', G2, 'xhigh', push, 'told'); ask('a review that reads', G2, 'xhigh', bash('git status'), 'silent');
  // A build and a plan: let through, with the word; a verdict of theirs is not.
  ask('a build\'s push', G1, 'high', push, 'told'); ask('behind another command', G1, 'high', bash('git status && git push origin feat-b'), 'told'); ask('a plan\'s bind', brief('G0', 'g0-1790-own'), 'xhigh', bind('g0-other'), 'told');
  ask('a build\'s verdict', G1, 'high', verdict(A), 'refused'); ask('a build\'s comment that cannot be read', G1, 'high', unread, 'told'); ask('a build that edits', G1, 'high', { tool_name: 'Edit', tool_input: { file_path: 'a.js', old_string: 'push', new_string: 'x' } }, 'silent');
  // No gate, by its brief: as ever. Where the brief cannot be read either, it may be any.
  ask('a chat with no brief', 'Look at it.', 'high', push, 'silent'); ask('a push where the brief cannot be read', 'Look at it.', 'high', push, 'told', noBrief); ask('a verdict there', G2, 'xhigh', verdict(B), 'refused', noBrief); ask('an edit there', G1, 'high', { tool_name: 'Write', tool_input: { file_path: 'a.js', content: 'x' } }, 'silent', noBrief);
  // A launcher's mark still refuses every tool; and with nothing broken the same calls are judged.
  ask('a marked gate', G1, 'high', bash('git status'), 'refused', undefined, { TOOLKIT_GATE_ROLE: 'G1' });
  assert.equal(chat(t, G2).call(verdict(A)).word, '', 'its own verdict');
  assert.match(chat(t, G2).call(verdict(B)).deny, /but this verdict is for head b{7}/);
  assert.deepEqual(wrong, []);
});

// Break list (#1807 row 228). Each place of the change that passes a line over, lets a call through or says that nothing is
// wrong; each with a plain input, a second order behind it, a second one open, and its read failed.
test('break list (#1807 row 228): each place that passes a line over', t => {
  const Module = require('node:module'), load = Module._load, mine = brief('G2', 'g2-1790-own', A), old = brief('G2', 'g2-1700-old');
  const noPage = run => { t.mock.method(Module, '_load', function (request, ...others) { if (request.endsWith('github-page.cjs')) throw Object.assign(new Error('gone'), { code: 'MODULE_NOT_FOUND' }); return load.call(this, request, ...others); }); try { return run(); } finally { t.mock.restoreAll(); } };
  const fields = text => (({ gate, assignment, job }) => [gate, assignment, job])(route.parseBrief(text)), OWN = ['G2', 'g2-1790-own', `PR 1700 at ${A}`], OLD = ['G2', 'g2-1700-old', `PR 1700 at ${C}`], NONE = [null, null, null];
  const say = (text, call, effort = 'xhigh') => chat(t, text, effort).call(call).word;
  const title = (prompt, more = {}) => JSON.stringify(launch.preToolUse({ tool_name: 'mcp__ccd_session__start_session', tool_input: { title: 'Notes', prompt, ...more } }, { environment: {}, registry }));
  const six = text => text.split('\n').map(line => (line ? `      ${line}` : line)).join('\n');
  const TABLE = {
    'quotedLines: a line in a block or a comment is none of the brief\'s': [
      ['plain', () => fields(`${F}\n${old}\n${F}`), NONE], ['a second order behind it', () => fields(`${F}\n${old}\n${F}\n${mine}`), OWN],
      ['a second block open behind the own lines', () => fields(`${mine}\n\n${F}\n${old}`), OWN], ['its read failed', () => noPage(() => fields(`${F}\n${old}\n${F}`)), OLD],
    ],
    'noteLines: what the host sets a note in by is no code': [
      ['plain', () => fields(relay(six(mine.replace('\nJob', '\n\nJob')))), OWN], ['a quote set in further', () => fields(relay(six(`${mine}\n\n${set(old)}`))), OWN], ['a quote set in further, above', () => fields(relay(six(`Was:\n\n${set(old)}\n\n${mine}`))), OWN],
      ['one line less far in', () => fields(relay(`Yours:\n\n${six(mine)}`)), NONE], ['all of it a quote', () => fields(relay(set(mine))), NONE], ['a relay quoted in a start\'s brief', () => route.parseBrief(`See:\n${relay(six(mine))}`, { opening: false }).gate, 'G2'], ['its read failed', () => noPage(() => fields(relay(six(mine)))), OWN],
    ],
    'evaluate: a chat with quoted gate lines alone is no gate': [
      ['plain', () => /no gate chat/.test(say(`${F}\n${old}\n${F}`, bash('git push origin feat-a'))), true], ['a second call in it', () => /no gate chat/.test(say(`${F}\n${old}\n${F}`, bash('git status; git push origin feat-a'))), true],
      ['its Route line alone quoted', () => /no gate chat/.test(say(`Gate: G2\n${F}\nRoute: owner-claude ${ROUTE.G2}\n${F}`, bash('git push origin feat-a'))), true], ['a quoted line that never made a gate', () => say(`${F}\nGate: G2\n${F}`, bash('git push origin feat-a')), ''],
      ['a command that cannot be read', () => /no gate chat/.test(say(`${F}\n${old}\n${F}`, bash(`git push origin ${'{,}'.repeat(40)}`))), true],
    ],
    'gateChatProblem: a gate chat with a line passed over is told at each call, a refused one too': [
      ['plain', () => NOT_READ.test(say(`${F}\n${old}\n${F}\n${mine}`, verdict(A))), true], ['refused', () => /^(?=.*but this verdict is for head)(?=.*without what stands there)/s.test(say(`${F}\n${old}\n${F}\n${mine}`, verdict(B))), true],
      ['only its Assignment line', () => /the first `Assignment:` line of this chat's brief stands/.test(say(`${F}\nAssignment: g0-1\n${F}\n${brief('G0', 'g0-1790-own')}`, bind('g0-1790-own'))), true], ['nothing quoted', () => say(mine, verdict(A)), ''],
    ],
    'stampProblem: a verdict stamped as a gate\'s names the quoted line': [
      ['plain', () => /is not a declared G2 \(the first `Gate:`.* where none counts, and it has no launcher mark\)/.test(say(`${F}\n${old}\n${F}`, verdict(A))), true], ['no brief at all', () => /is not a declared G2 \(no `Gate: G2` brief line or launcher mark\)/.test(say('Look.', verdict(A))), true],
      ['stamped as no gate', () => /no gate chat/.test(say(`${F}\n${old}\n${F}`, verdict(A, null))), true], ['its own line behind', () => NOT_READ.test(say(`${F}\n${old}\n${F}\n${mine}`, verdict(A))), true],
    ],
    'preToolUse of a start: one that only quotes a gate goes ahead': [
      ['plain', () => NOT_READ.test(title(`${F}\n${old}\n${F}`)), true], ['in the background', () => NOT_READ.test(title('Do it.', { background: `${F}\n${old}\n${F}` })), true],
      ['no gate by its own word', () => title(`${F}\n${old}\n${F}\nGate: none`), '{}'], ['its read failed', () => noPage(() => /permissionDecision":"deny/.test(title(`${F}\n${old}\n${F}`))), true], ['no prompt', () => title('', { proposal_id: 'task_1' }), '{}'],
    ],
    'messagePrs: the first own Job line that names a pull request': [
      ['plain', () => ready.messagePrs(`${F}\nJob: PR 1\n${F}`, 'G1'), []], ['a second behind it', () => ready.messagePrs('Job: PR 1\nJob: PR 2', 'G1'), [1]], ['a quoted one first', () => ready.messagePrs(`${F}\nJob: PR 1\n${F}\nJob: PR 2`, 'G1'), [2]], ['its read failed', () => noPage(() => ready.messagePrs(`${F}\nJob: PR 1\n${F}`, 'G1')), [1]],
    ],
    'held: a hold in a quote holds nothing': [
      ['plain', () => route.parseBrief(`${F}\nFirst turn: READY\n${F}`).held, false], ['its own behind', () => route.parseBrief(`${F}\nFirst turn: go\n${F}\nFirst turn: READY`).held, true], ['a second own one', () => route.parseBrief('First turn: go\nFirst turn: READY').held, false], ['its read failed', () => noPage(() => route.parseBrief(`${F}\nFirst turn: READY\n${F}`).held), true],
    ],
  };
  const wrong = [];
  for (const [place, inputs] of Object.entries(TABLE)) for (const [name, run, want] of inputs) { const got = run(); try { assert.deepEqual(got, want); } catch { wrong.push(`${place}, ${name}: ${JSON.stringify(got).slice(0, 200)}`); } }
  assert.deepEqual(wrong, []);
});
