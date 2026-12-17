'use strict';

// One shape for every task page, and one command that files it (#1540 S1, #1599 slice 5). The sweep
// raises PAGE_SHAPE for an open page that lacks a fixed part (PROBLEM, FIX, IF WE SKIP, DONE WHEN rows,
// a `Nearest child:` line), for tasks opened once the check shipped; `programme.cjs file` writes a page
// that lays out to the same bytes, refuses a spec that lacks a part, holds a PLAN part, a secret,
// personal data or closing words, and never files the same title twice.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const layout = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-layout.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const HOUR = 3600 * 1000;
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-shape-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const shape = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-task-shape.cjs'));

const SPEC = `**The problem:** task pages differ, so nobody reads status from one.

**The fix:** one shape, filed by one command.

**If we skip it:** each controller reads a page its own way.

## Done when

- [ ] Every new page has the fixed parts
- [ ] The filing command refuses a page without them

**Not in scope:** the rows table.

Nearest child: #1540 (the page work), which this task is part of.
`;
const WHOLE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nPages differ.\n\n### FIX\n\nOne shape.\n\n### IF WE SKIP\n\nNobody reads them.\n\n## DONE WHEN\n\n- [ ] One shape\n\nNearest child: #1540, the page work.\n';

// A programme with one task per entry of `pages`: { issue, body, createdAt }.
function fixture(pages, now) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'] };
  const outcomes = pages.map((page, i) => ({ issue: page.issue, class: 'COMMITTED', parent: 1, order: i + 1 }));
  github.addIssue(1);
  for (const page of pages) github.addIssue(page.issue, { parent: 1, body: page.body, createdAt: page.createdAt });
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository: binding.repository, outcome }), { sha: null, previous: null });
  const pass = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: clock }).run({ apply: true });
  const findings = code => pass().findings.filter(entry => entry.code === code);
  const dir = tmp();
  let out = '';
  const deps = { transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: '3.55.1',
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'),
    environment: {}, now: clock, stdout: { write: text => { out += text; } } };
  const file = argv => { out = ''; const code = cli.main(['file', ...argv, '--json'], deps); return { code, result: JSON.parse(out) }; };
  const spec = text => { const at = path.join(dir, `spec-${temps.length}-${Math.random().toString(16).slice(2)}.md`); fs.writeFileSync(at, text); return at; };
  return { github, findings, file, spec, dir };
}

test('red-first: a page filed by hand without its FIX part raises PAGE_SHAPE naming it; a page with every part raises none', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  const f = fixture([
    { issue: 2, body: WHOLE.replace('### FIX\n\nOne shape.\n\n', ''), createdAt: '2026-12-02T00:00:00Z' },
    { issue: 3, body: WHOLE, createdAt: '2026-12-02T00:00:00Z' },
    { issue: 4, body: WHOLE.replace('Nobody reads them.', 'Not written yet.'), createdAt: '2026-12-02T00:00:00Z' },
    { issue: 5, body: WHOLE.replace('- [ ] One shape\n\n', 'To be decided.\n\n'), createdAt: '2026-12-02T00:00:00Z' },
  ], now);
  const found = f.findings('PAGE_SHAPE');
  assert.deepEqual(found.map(entry => entry.issue), [2, 4, 5]);
  assert.match(found[0].detail, /: no FIX part$/);
  assert.match(found[1].detail, /: IF WE SKIP is not written yet$/);
  assert.match(found[2].detail, /: DONE WHEN has no rows$/);
  assert.equal(state.FINDING_CODES.PAGE_SHAPE.net, true);
  assert.ok(!Object.hasOwn(state.FINDING_CODES, 'CHILD_NO_NEAREST'), 'PAGE_SHAPE replaces it');
});

test('red-first: PAGE_SHAPE names a hand-written heading with nothing under it, and only such a heading', () => {
  const own = `${WHOLE}\n# Notes\n\n## Outcome\n\n## Scope ##\n\n### In\n\nThis page.\n\n\`\`\`\n## In a code block\n\`\`\`\n\n##\tRisks\n`;
  assert.deepEqual(shape().shapeProblems(own), ['no text under the heading "Outcome"', 'no text under the heading "Risks"']);
  assert.deepEqual(shape().taskPage(`${SPEC}\n## Outcome\n`).refused, ['no text under the heading "Outcome"'], 'nor is one filed');
  const f = fixture([{ issue: 2, body: `${WHOLE}\n# Outcome\n`, createdAt: '2026-12-02T00:00:00Z' }], Date.parse('2026-12-03T00:00:00Z'));
  // The second pass reads the page with its blocks on it.
  for (const time of ['first', 'second']) assert.match(f.findings('PAGE_SHAPE')[0]?.detail || '', /: no text under the heading "Outcome"$/, time);
});

test('a page opened before the check shipped raises nothing for its parts, only a missing Nearest child line in its first week', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  const f = fixture([
    { issue: 2, body: 'An old page with no parts.\n\nNearest child: #9, another area.\n', createdAt: '2026-11-29T00:00:00Z' },
    { issue: 3, body: 'An old page with no parts.\n', createdAt: '2026-11-29T00:00:00Z' },
    { issue: 4, body: 'An old page.\n', createdAt: '2026-11-01T00:00:00Z' },
    { issue: 5, body: '- Nearest child: #9, written inside a list\n', createdAt: '2026-11-29T00:00:00Z' },
  ], now);
  assert.deepEqual(f.findings('PAGE_SHAPE').map(entry => [entry.issue, entry.detail.split(': ').slice(1).join(': ')]), [[3, 'no `Nearest child:` line'], [5, 'no `Nearest child:` line']]);
});

test('the filed page has every part, closes DONE WHEN with Not planned yet., and lays out to the same bytes, blocks or not', () => {
  const { body } = shape().taskPage(SPEC);
  assert.ok(body, 'the spec is accepted');
  assert.deepEqual(shape().shapeProblems(body), []);
  assert.match(body, /^# TASK\n\n## WHY\n\n### PROBLEM\n\ntask pages differ/);
  assert.match(body, /- \[ \] The filing command refuses a page without them\n\nNot planned yet\.\n\n\*\*Not in scope:\*\* the rows table\./);
  assert.doesNotMatch(body, /^# PLAN/m);
  assert.equal(layout.buildPage(layout.splitPage(body), [], null), body, 'a second layout changes nothing');
  const blocks = layout.TASK_BLOCKS.map(name => [name, name === 'NAV' ? '# PATH\n<!-- programme-nav -->\n#1 > #2' : `# ${name}`]);
  const laid = layout.layoutTaskPage(body, blocks, '3.55.1');
  assert.equal(layout.authoredText(layout.splitPage(laid.body)), layout.authoredText(layout.splitPage(body)), 'the sweep keeps every word when it adds its blocks');
  assert.deepEqual(shape().shapeProblems(laid.body), [], 'and the page keeps its shape');
});

test('a spec is refused for a missing part, a PLAN or WHAT part, closing words, a secret or personal data', () => {
  const refused = text => shape().taskPage(text, { screen: value => {
    const errors = []; state.screenSecrets(errors, value, 'the task');
    if (/C:\\Users\\[A-Za-z]/.test(value)) errors.push('personal data (home path)');
    return errors;
  } }).refused || [];
  assert.deepEqual(refused(SPEC.replace(/\*\*The fix:\*\*[^\n]*\n\n/, '')), ['no FIX part']);
  assert.deepEqual(refused(SPEC.replace(/\nNearest child:[^\n]*\n/, '\n')), ['no `Nearest child:` line']);
  assert.deepEqual(refused(SPEC.replace('- [ ] Every new page has the fixed parts\n- [ ] The filing command refuses a page without them\n', 'Later.\n')), ['DONE WHEN has no rows']);
  assert.match(refused(`${SPEC}\n# PLAN\n\nSlice it.\n`).join('\n'), /has a PLAN part/);
  assert.match(refused(`## What\n\nA page.\n\n${SPEC}`).join('\n'), /has a WHAT part/);
  assert.match(refused(SPEC.replace('one shape, filed', 'one shape (closes #1540), filed')).join('\n'), /closing words/);
  assert.match(refused(SPEC.replace('one shape,', `one shape, token ghp_${'A'.repeat(36)},`)).join('\n'), /secret|token|credential/i);
  assert.match(refused(SPEC.replace('one shape,', 'one shape, see C:\\Users\\someone\\notes,')).join('\n'), /personal data/);
  assert.match(refused('```\nnot closed\n').join('\n'), /cannot be read in parts/);
});

test('programme.cjs file: --dry-run and --out write nothing to GitHub; a filing creates the issue, links it and reads both back', () => {
  const f = fixture([{ issue: 2, body: WHOLE, createdAt: '2026-11-29T00:00:00Z' }], Date.parse('2026-11-30T00:00:00Z'));
  const writes = () => f.github.calls.filter(call => call.method !== 'GET' && call.path !== 'graphql').length;
  const before = writes();
  const spec = f.spec(SPEC);
  const dry = f.file(['--title', 'One task page shape', '--file', spec, '--dry-run']).result;
  assert.deepEqual([dry.mode, dry.parent, dry.body], ['dry-run', 1, shape().taskPage(SPEC).body]);
  const out = path.join(f.dir, 'checked.md');
  assert.equal(f.file(['--title', 'One task page shape', '--file', spec, '--out', out]).result.mode, 'out');
  assert.equal(fs.readFileSync(out, 'utf8'), dry.body, 'a cloud session gets the same checked page');
  assert.equal(writes(), before, 'neither wrote to GitHub');
  const filed = f.file(['--title', 'One task page shape', '--file', spec]).result;
  assert.equal(filed.mode, 'filed');
  const issue = f.github.issues.get(filed.issue);
  assert.deepEqual([issue.title, issue.body, issue.parent], ['One task page shape', dry.body, 1]);
  assert.ok(f.github.issues.get(1).subs.includes(filed.issue));
  assert.throws(() => f.file(['--title', '  one TASK   page shape ', '--file', spec]), { code: 'TASK_EXISTS' }, 'the same title is never filed twice');
  assert.throws(() => f.file(['--title', 'Another task', '--file', f.spec(SPEC.replace(/\*\*The fix:\*\*[^\n]*\n\n/, ''))]), { code: 'TASK_SHAPE' });
});

test('programme.cjs file under another parent, and a read-back that does not match, say so and never file again', () => {
  const f = fixture([{ issue: 2, body: WHOLE, createdAt: '2026-11-29T00:00:00Z' }], Date.parse('2026-11-30T00:00:00Z'));
  const under = f.file(['--title', 'Nested task', '--file', f.spec(SPEC), '--under', '2']).result;
  assert.equal(f.github.issues.get(under.issue).parent, 2);
  f.github.intercept(call => (call.method === 'GET' && /issues\/\d+$/.test(call.path) && Number(call.path.split('/').pop()) > 3 ? { status: 200, json: { number: 9, body: 'edited', parent_issue_url: null } } : undefined));
  assert.throws(() => f.file(['--title', 'Third task', '--file', f.spec(SPEC)]), error => error.code === 'READ_BACK_FAILED' && /never file it again/.test(error.message));
});

test('file arguments: a title and a spec, --out or --dry-run, and its options nowhere else', () => {
  assert.deepEqual(cli.parseArgs(['file', '--title', 'T', '--file', 'a.md', '--under', '7']), { command: 'file', title: 'T', file: 'a.md', under: '7' });
  for (const argv of [['file', '--title', 'T'], ['file', '--file', 'a.md'], ['file', '--title', 'T', '--file', 'a.md', '--out', 'o', '--dry-run'], ['file', '--title', 'T', '--file', 'a.md', '--under', 'x'],
    ['file', '--title', 'T', '--file', 'a.md', '--controller'], ['show', '--title', 'T']]) assert.throws(() => cli.parseArgs(argv), { code: 'USAGE' }, argv.join(' '));
});
