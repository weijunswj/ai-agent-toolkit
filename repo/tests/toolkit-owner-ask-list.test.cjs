'use strict';

// A repository's always-ask list (`task_prs.ask_owner`, owner-ask.cjs): what reads as a list, what an `Always ask:`
// line says, and the one command that proposes a list. The failures these prevent: a list written wrong reading as no
// list or a shorter one, so a change the owner wanted to see lands unseen; a line in the description that is passed
// over; and a list reaching the programme file while an older Toolkit copy still calls the whole file invalid.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { AskList, OwnerAsk, askLine, askedWords, listProblem, wordsProblem } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { ASK_LIST_READERS_SINCE } = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');
const { validateBinding } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { AskListProposal, main, withList } = require('../scripts/toolkit-governance-ask-list.cjs');
const { GitHubProposalTransport, switchNote } = require('../scripts/toolkit-governance-proposal.cjs');
const { holdsList } = require('../scripts/toolkit-needs-you-merge.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { makeGoverned, recordMerged } = require('./toolkit-governed-fixture-support.cjs');

const LIST = [{ words: 'Who can sign in', paths: ['auth/**', 'src/login.ts'] }];
const file = value => JSON.stringify({ task_prs: { auto_merge: 'after-gates', ask_owner: value } });
const entry = extra => [{ ...LIST[0], ...extra }];

test('a programme file reads as no list, a list, or one that cannot be read, and never as a shorter one', () => {
  const none = { 'no file': null, 'no task_prs': '{}', 'no key': '{"task_prs":{"auto_merge":"after-gates"}}', 'a byte order mark': '\uFEFF{}',
    // Text that names no list, wherever it stands: a label, a note, a name that only holds the letters.
    'a label that ends in ask-owner': '{"labels":["task-owner"]}', 'a note on the task owner': '{"note":"the task owner decides"}', 'a member of another name': '{"task_owner":"x","mask_owner":1}', 'the name as a value': '{"task_prs":["ask_owner"],"note":"ask_owner"}',
    'a value that looks like a member': JSON.stringify({ note: '"ask_owner": []' }), 'not JSON': '{', 'not JSON, with a task-owner label': '{"labels":["task-owner"', 'an array': '[]', 'text alone': '"ask_owner"' };
  for (const [name, text] of Object.entries(none)) assert.equal(AskList.read(text).rule, 'none', name);
  assert.deepEqual([AskList.read(file(LIST)).rule, AskList.read(file(LIST)).words], ['list', ['Who can sign in']]);
  const unread = {
    'no text': undefined, 'a list in what is not JSON': '{"task_prs":{"ask_owner":[', 'the same with an escape': '{"task_prs":{"ask\\u005fowner":[', 'a list in an array': '[{"ask_owner":[]}]', 'null as the list': file(null), 'an empty list': file([]), 'an object': file({}), 'a word': file('auth/**'),
    'an entry that is a path': file(['auth/**']), 'an entry with no paths': file([{ words: 'x' }]), 'a third key': file(entry({ why: 'x' })), 'no path': file(entry({ paths: [] })),
    'words not text': file(entry({ words: 1 })), 'empty words': file(entry({ words: '' })), 'over 100 characters': file(entry({ words: 'x'.repeat(101) })),
    'the same words twice': file([LIST[0], { words: 'who can sign in', paths: ['b'] }]), 'the same path twice': file(entry({ paths: ['a', 'a'] })),
    'over 12 entries': file(Array.from({ length: 13 }, (_, at) => ({ words: `Part ${'abcdefghijklm'[at]}`, paths: ['a'] }))), 'over 40 paths': file(entry({ paths: Array.from({ length: 41 }, (_, at) => `a${at}`) })),
    'the key twice': `{"task_prs":{"ask_owner":[],"ask_owner":${JSON.stringify(LIST)}}}`, 'task_prs twice': `{"task_prs":{"ask_owner":${JSON.stringify(LIST)}},"task_prs":{}}`,
    'the key spelt with an escape, twice': `{"task_prs":{"ask_owner":${JSON.stringify(LIST)}},"task_\\u0070rs":{}}`,
    'at the top': JSON.stringify({ ask_owner: LIST }), 'spelt another way': JSON.stringify({ task_prs: { askOwner: LIST } }), 'spelt with a dash and capitals': JSON.stringify({ task_prs: { 'ASK-Owner': LIST } }), 'inside a list': JSON.stringify({ parents: [{ ask_owner: LIST }] }),
    'the key spelt with an escape': `{"task_prs":{"ask\\u005fowner":[]}}`, 'another name for it': JSON.stringify({ task_prs: { always_ask_owner: LIST } }),
  };
  for (const [name, text] of Object.entries(unread)) assert.equal(AskList.read(text).rule, 'unread', name);
  // The Needs you list says of the same file whether it holds a list, one nobody can read included.
  for (const [texts, holds] of [[Object.values(none).filter(text => text !== null), false], [[file(LIST), ...Object.values(unread).filter(Boolean)], true]]) for (const text of texts) assert.equal(holdsList({ text }), holds, text);
  assert.equal(holdsList(null), false, 'no file');
  for (const pattern of ['', ' a', 'a ', '!a', 'a\\b', '{a,b}', '/a', 'a/', 'a//b', './a', '../a', 'a/../b', 'a\nb', '**/**/**', '*a*b*c*d*', 'x'.repeat(201), 7, null]) {
    assert.equal(AskList.read(file(entry({ paths: [pattern] }))).rule, 'unread', JSON.stringify(pattern));
  }
});

test('no hostile text reads as a list, as words or as a path that covers nothing it should', () => {
  const shapes = hostile.shapes.filter(shape => typeof shape.text === 'string' && !shape.build);
  assert.ok(shapes.length > 20, 'the shared set is read');
  hostile.expectDefaultDeny(assert, text => AskList.read(text).rule === 'list', shapes);
  // Text holding any character outside printable ASCII, or a second line, is never an entry's words.
  const odd = shapes.filter(shape => shape.points.length || shape.text.includes('\n'));
  hostile.expectDefaultDeny(assert, text => wordsProblem(text) === null, odd);
});

test('a path is under an entry whatever its letter case, and a name Windows reads as another counts as both', () => {
  const list = AskList.of([{ words: 'Sign in', paths: ['auth/**', 'src/*.key.ts'] }, { words: 'Prices', paths: ['prices.json'] }]);
  const covered = { 'auth/a.ts': 1, 'AUTH/deep/er/a.ts': 1, 'src/a.key.ts': 1, 'prices.json': 1, 'Prices.JSON': 1, 'prices.json.': 1, 'src/deep/a.key.ts': 0, 'authors/a.ts': 0, 'a/auth/b.ts': 0, 'prices.json5': 0 };
  for (const [name, count] of Object.entries(covered)) assert.equal(list.covering(name).length, count, name);
  assert.deepEqual(list.empty(['auth/a.ts', 'readme.md']), ['Prices']);
});

test('an Always ask: line is read however it is written, and can only add an ask', () => {
  const list = AskList.of(LIST);
  const judge = body => OwnerAsk.judge({ list, pulls: [{ words: askedWords(body) }] });
  const line = askLine('Who can sign in');
  for (const text of [line, `x\r\n${line}\r\n`, `- ${line}`, `> ${line}`, `**Always ask:** who can sign in.`, `ALWAYS ASK: Who  can sign in`, `1. ${line}`, `### ${line}`, `- [x] ${line}`, `\`${line}\``, `<!-- ${line} -->`, `<!-- ${line} --!>`, `| ${line}`, `a\u2028${line}`, `Always\u200b ask: Who can sign in`, 'Always-ask: Who can sign in', '__Always ask__: Who can sign in',
    // As a person writes it, and as GitHub shows it: a label or a cell before it, comments and tags in the line.
    'Always ask me: Who can sign in', 'Always ask the owner: Who can sign in', 'always ask me about: Who can sign in', 'Always ask (the owner): Who can sign in', `Note: ${line}`, `This is ready. ${line}`, `Reviewer note - ${line}`, `| Note | ${line} | x |`, `${line} | x`,
    `<!-- note --> ${line}`, `<!-- note --!> ${line}`, `<!----> ${line}`, 'Always <!-- x -->ask: Who can sign in', 'Always <!-- x --!>ask: Who can sign in', 'Always <!-- x --->ask: Who can sign in', 'Always <!-->ask: Who can sign in', 'Always ask<!-- x -->: Who can sign in', 'Always ask: Who can <!-- x -->sign in', `<!-- two\nlines --> ${line}`, `<!-- ${line}`, `<!-- a --> x: <!-- ${line} -->`, 'Always <b>ask</b>: Who can <i>sign</i> in', `<details><summary>x</summary>${line}</details>`, `Ready to land<br>${line}`, `<p class="x">Ready</p>${line}`, 'Always ask&#58; Who can sign in', 'Always ask\\: Who&nbsp;can sign in']) {
    assert.equal(judge(text).reasons[0]?.entry, 'Who can sign in', JSON.stringify(text));
  }
  for (const text of ['Always ask:', 'Always ask: none', 'Always ask: nothing here', 'Always ask: no', 'Always ask: who can sign out']) {
    assert.match(judge(text).lines.join(), /names no entry of the always-ask list/, text);
  }
  assert.match(judge('always ask the owner: yes').lines.join(), /names no entry/, 'read wide: a line can only add an ask');
  for (const text of ['', 'We always ask: is it safe?', 'Always asks the owner', 'We always ask the owner: that is the rule', 'It will always, ask: x', 'Always asking: x', 'Always. Ask: x', '<!-- we --> We always ask: is it safe?', 'We <b>always ask</b>: is it safe?']) assert.equal(judge(text).asks, false, text);
  // One line is one reason, however many ways it is read.
  for (const text of [`<!-- note --> ${line}`, `<!-- ${line} -->`, 'Always ask: Who can <!-- x --> sign <b>in</b>']) assert.deepEqual(judge(text).reasons.map(entry => entry.entry), ['Who can sign in'], text);
  assert.deepEqual(askedWords(`${line}. Always ask: Prices`).map(words => list.named(words)), ['Who can sign in', null], 'two on one line');
});

// Anybody who can comment can write such a line, so the time to read it may not grow faster than the line does. Red
// before: 32,000 spaces took 2.7 seconds, and 65,000, which a comment may hold, four times as long.
test('a line of any length GitHub takes is read in time', () => {
  const most = 65000;
  for (const [name, text] of Object.entries({ spaces: `Always ask: a${' '.repeat(most)}x`, dots: `Always ask: ${'.'.repeat(most)}x`, stars: `Always ask: ${'* '.repeat(most / 2)}x`, 'signs before it': `${':'.repeat(most)}Always ask: x`, 'the first words again': 'always '.repeat(most / 7),
    'the gap before the colon': `Always ask${' '.repeat(most)}`, 'comments never ended': '<!--'.repeat(most / 4), 'comments ended': '-->'.repeat(most / 3), tags: '<a'.repeat(most / 2), 'many lines': 'Always ask: x\n'.repeat(most / 14) })) {
    const from = performance.now();
    askedWords(text).forEach(words => AskList.of(LIST).named(words));
    const took = performance.now() - from;
    assert.ok(took < 1500, `${name}: ${Math.round(took)} ms`);
  }
});

test('the binding check and the schema take a list the reader takes, and refuse the rest', () => {
  const binding = value => ({ schema: 'toolkit.programme-binding.v2', repository: 'o/r', governance: 'enabled', parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }],
    store: { kind: 'github', repository: 'o/store', branch: 'main', path: 'state/' }, required_checks: ['validate'], task_prs: { auto_merge: 'after-gates', ask_owner: value } });
  assert.deepEqual(validateBinding(binding(LIST)).task_prs.ask_owner, LIST);
  for (const value of [null, [], ['auth/**'], entry({ paths: ['!a'] }), entry({ why: 'x' })]) assert.throws(() => validateBinding(binding(value)), error => error.code === 'BINDING_INVALID' && error.message.endsWith(listProblem(value)), JSON.stringify(value));
  const { items, ...rest } = JSON.parse(fs.readFileSync(path.join(__dirname, '../contracts/programme-state/binding-v2.schema.json'), 'utf8')).properties.task_prs.properties.ask_owner;
  assert.deepEqual([rest, Object.keys(items.properties), items.required, items.additionalProperties], [{ type: 'array', minItems: 1, maxItems: 12 }, ['words', 'paths'], ['words', 'paths'], false]);
  assert.equal(items.properties.words.maxLength, 100);
  assert.deepEqual([items.properties.paths.maxItems, items.properties.paths.items.maxLength], [40, 200]);
});

const SLUG = 'toolkit-test-fixture/ask-list';
const merged = extra => `${JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled', parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }],
  store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' }, required_checks: ['validate'], min_toolkit: ASK_LIST_READERS_SINCE, task_prs: { auto_merge: 'after-gates', merge_train: 'on' }, ...extra }, null, 2)}\n`;

function proposal(t, text) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-ask-list-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const repo = makeGoverned(path.join(root, 'ask-list'), 'ask-list', { home });
  const registryPath = path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), text);
  recordMerged(repo, { registryPath, text, now: new Date() });
  const calls = [];
  const transport = { publishAskList: (...args) => { calls.push(args); return { number: 12, url: `https://github.com/${SLUG}/pull/12`, head: 'a'.repeat(40) }; } };
  const registryOptions = { registryPath, testOnly: true };
  const git = { git: () => 'auth/a.ts\0readme.md\0' };
  const writer = new AskListProposal({ cwd: repo, registryOptions, transport, git });
  return { root, repo, calls, writer, registryOptions, transport };
}

test('proposing a list changes only the list, and nothing before every copy can read it', t => {
  const f = proposal(t, merged());
  assert.match(f.writer.show(), /has no always-ask list/);
  f.writer.propose(LIST);
  const [[repository, before, after, words]] = f.calls;
  assert.deepEqual([repository, before, words], [SLUG, merged(), ['Who can sign in']]);
  assert.deepEqual(JSON.parse(after), { ...JSON.parse(merged()), task_prs: { auto_merge: 'after-gates', merge_train: 'on', ask_owner: LIST } });
  // Every line of the merged file is still there, so the pull request shows the list alone.
  assert.deepEqual(before.split('\n').map(line => line.replace(/,$/, '')).filter(line => !after.split('\n').some(kept => kept.replace(/,$/, '') === line)), []);
  for (const [name, list, expected] of [['no list', {}, /must be a list/], ['an entry that covers no file', [...LIST, { words: 'Prices', paths: ['prices.json'] }], /"Prices" covers no file on the default branch, so it would never ask/]]) {
    assert.throws(() => f.writer.propose(list), expected, name);
  }
  for (const [name, text, expected] of [
    ['older copies may still run here', merged({ min_toolkit: '3.300.0' }), /Toolkit copies before .* cannot read an always-ask list/],
    ['no min_toolkit', merged({ min_toolkit: undefined }), /min_toolkit is not set/],
    ['the same list', merged({ task_prs: { auto_merge: 'after-gates', ask_owner: LIST } }), /already holds exactly this list/],
    ['governance off', merged({ governance: 'disabled' }), /no enabled programme file/]]) {
    const other = proposal(t, text);
    assert.throws(() => other.writer.propose(LIST), expected, name);
    assert.equal(other.calls.length, 0, name);
  }
});

test('the command says what it did or why it wrote nothing', t => {
  const f = proposal(t, merged({ task_prs: { auto_merge: 'after-gates', ask_owner: LIST } }));
  const run = (...args) => { let text = ''; const io = { write: part => { text += part; } }; return [main(args, { cwd: f.repo, stdout: io, stderr: io, registryOptions: f.registryOptions, transport: f.transport }), text]; };
  assert.deepEqual(run('show'), [0, 'Always asks the owner first:\n- Who can sign in\n']);
  for (const args of [[], ['propose'], ['propose', '--file'], ['show', 'x']]) assert.match(run(...args).join(' '), /^1 Usage: /);
  assert.match(run('propose', '--file', path.join(f.root, 'missing.json')).join(' '), /^1 Nothing was written: .*missing\.json could not be read as JSON \(ENOENT\)/);
  const same = path.join(f.root, 'same.json');
  fs.writeFileSync(same, JSON.stringify(LIST));
  assert.match(run('propose', '--file', same).join(' '), /^1 Nothing was written: the programme file already holds exactly this list/);
});

test('a list replaces the one there, and a file whose layout cannot be followed is written whole', () => {
  const parsed = JSON.parse(merged({ task_prs: { ask_owner: LIST } }));
  for (const text of [merged({ task_prs: { ask_owner: LIST } }), JSON.stringify(parsed), merged({ task_prs: {} }), merged({ task_prs: undefined })]) {
    const own = JSON.parse(text);
    const next = [{ words: 'Prices', paths: ['prices.json'] }];
    assert.deepEqual(JSON.parse(withList(text, own, next)), { ...own, task_prs: { ...own.task_prs, ask_owner: next } });
  }
});

test('the list\'s pull request says it counts only once the owner merged it, and a switch note names the list, not its text', () => {
  const sent = [];
  const text = merged();
  const runner = (args, input) => {
    const endpoint = args[1];
    const body = input === undefined ? null : input;
    if (body) sent.push([endpoint, body]);
    const answer = /\/pulls\?/.test(endpoint) ? [] : /\/pulls$/.test(endpoint) ? { number: 9, html_url: 'https://example.com/9' }
      : /git\/ref\/heads\/main$/.test(endpoint) ? { object: { sha: 'b'.repeat(40) } } : /git\/ref\/heads\//.test(endpoint) ? null
        : /contents\//.test(endpoint) ? (body ? { commit: { sha: 'c'.repeat(40) } } : { type: 'file', sha: 'd'.repeat(40), encoding: 'base64', content: Buffer.from(text).toString('base64') })
          : /git\/refs$/.test(endpoint) ? {} : { default_branch: 'main', login: 'owner' };
    if (answer === null) throw Object.assign(new Error('PROPOSAL_NOT_FOUND'), { code: 'PROPOSAL_NOT_FOUND' });
    return JSON.stringify(answer);
  };
  const made = new GitHubProposalTransport({ run: runner }).publishAskList(SLUG, text, withList(text, JSON.parse(text), LIST), ['Who can sign in']);
  assert.equal(made.number, 9);
  const { title, body, head } = sent.at(-1)[1];
  assert.equal(title, 'Set what always asks the owner here');
  assert.match(head, /^toolkit\/always-ask-/);
  assert.match(body, /- Who can sign in\n/);
  assert.match(body, /Once the owner merges it/);
  assert.match(body, /^UAT: NOT_REQUIRED \(/m);
  const note = switchNote(JSON.parse(merged({ task_prs: { auto_merge: 'after-gates', ask_owner: LIST } })));
  assert.doesNotMatch(String(note), /\[object/);
  assert.match(String(note), /always-ask list/);
});
