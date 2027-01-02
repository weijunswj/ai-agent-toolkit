'use strict';

// One gate chat per job (toolkit-gate-chats.cjs and Claude Code's reading in toolkit-gate-route.cjs):
// a G2 chat gives verdicts for one head, a G1 chat pushes one branch of its repository, a G0 chat plans
// one plan; a job has one chat, open or done, until the controller marks it lost; the check reads only this
// computer's record, so governance on or off, with or without a store, decides the same. Each table row
// is one cell of the plan's closure matrix or one of its invariants.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const chats = require('../scripts/toolkit-gate-chats.cjs');
const route = require('../scripts/toolkit-gate-route.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { quietGit } = require('./support/quiet-git.cjs');

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const registry = route.loadRegistry();
const NOW = Date.parse('2026-12-07T12:00:00Z');

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-chats-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A checkout as git leaves it on disk (no git process needed: the check reads git's own files).
// `governance` adds what a governed or turned-off repository carries; the check must not read it.
function checkout(dir, { name = 'work', branch = 'feat-a', origin = 'https://github.com/acme/app.git', governance = 'none' } = {}) {
  const root = path.join(dir, name);
  fs.mkdirSync(path.join(root, '.git', 'refs', 'remotes', 'origin'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
  fs.writeFileSync(path.join(root, '.git', 'config'), `[core]\n\tbare = false\n${origin ? `[remote "origin"]\n\turl = ${origin}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n` : ''}[remote "store"]\n\turl = https://github.com/acme/TRANSPORT-app.git\n`);
  if (origin) fs.writeFileSync(path.join(root, '.git', 'refs', 'remotes', 'origin', 'HEAD'), 'ref: refs/remotes/origin/main\n');
  if (governance !== 'none') {
    fs.mkdirSync(path.join(root, '.github'), { recursive: true });
    fs.writeFileSync(path.join(root, '.github', 'toolkit-programme.json'), JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: 'acme/app', governance }));
  }
  return root;
}

const relay = note => `<relay from="coordinator" session="s" current-time="2026-12-04T07:40:25Z" reason="spawn">\n  Started for you by the coordinator.\n  <note>\n${note}\n  </note>\n</relay>`;
const BRIEF = {
  G0: 'Plan it.\nGate: G0\nRoute: owner-claude DISCOVERY opus-5.6/xhigh\nAssignment: g0-1790-plan',
  G1: 'Build it.\nGate: G1\nRoute: owner-claude BUILDER opus-5.6/high\nAssignment: g1-1790-s1',
  G2: 'Review it.\nGate: G2\nRoute: owner-claude opus opus-5.6/xhigh',
};
const EFFORT = { G0: 'xhigh', G1: 'high', G2: 'xhigh' };
function transcript(dir, gate, extra = '') {
  const file = path.join(dir, `${gate}-${Math.random().toString(36).slice(2)}.jsonl`);
  const entries = [{ type: 'user', isMeta: true, message: { role: 'user', content: relay(`${BRIEF[gate]}${extra ? `\n${extra}` : ''}`) } }, { type: 'assistant', message: { model: 'claude-opus-5-6' }, effort: EFFORT[gate] }];
  fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  return file;
}

// A verdict body with its stamp and counts, as the route check requires.
const verdict = head => `Toolkit-G2: PASS ${head} tier=RISKY\nRoute: host-verified opus-5.6/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0\n\nReport: evidence/g2/REPORT.md`;
const comment = (head, number = 1790) => ({ tool_name: 'mcp__github__add_issue_comment', tool_input: { owner: 'acme', repo: 'app', issue_number: number, body: verdict(head) } });
// The notes as the chat that made the call reads them: each with its step, or the test fails.
const said = notes => notes.map(({ text, step }) => { assert.ok(text && step, 'a note names its step'); return `${text} ${step}`; }).join('\n');
const bash = command => ({ tool_name: 'Bash', tool_input: { command } });
// A G1 pull request body with this builder's own route stamp on its own line.
const G1_BODY = '--body "Rows: 1\nRoute: host-verified opus-5.6/high pin=owner-claude/BUILDER"';

// The chat's own binding, as the bind command leaves it once the programme took it.
const bindingOf = (home, by) => path.join(home, 'programme-sessions', `${require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs').sessionHash(by)}.json`);
function bound(home, assignment, by) {
  fs.mkdirSync(path.join(home, 'programme-sessions'), { recursive: true });
  fs.writeFileSync(bindingOf(home, by), JSON.stringify({ schema: 'toolkit.programme-session-binding.v1', assignment }));
}

// One gate chat session: its transcript, folder and chat id; `call` runs the governance hook's route
// decision for one tool call and returns { deny, notes }. A bind that is let through takes, unless `refused` is set.
function session(t, { gate, extra, folder, home, id = `local_${gate.toLowerCase()}-${Math.random().toString(36).slice(2, 10)}` }) {
  const file = transcript(path.dirname(home), gate, extra);
  const store = new chats.GateChats({ directory: home, now: () => NOW });
  return {
    id, store, file, refused: false,
    call(payload, environment = {}) {
      const notes = [];
      const deny = route.preToolUse({ session_id: `cli-${id}`, transcript_path: file, cwd: folder, effort: { level: EFFORT[gate] }, ...payload }, { environment: { CLAUDE_CODE_HOST_SESSION_ID: id, ...environment }, registry, notes, gateChats: store });
      const plain = String(payload.tool_input.command ?? '').replace(/\\(?=[a-z])|'(?=[a-z.])|(?<=[a-z.])'/gi, '');
      if (!deny && !this.refused) for (const [, assignment, by] of plain.matchAll(/ bind .*?--assignment[ =](\S+) --session (\S+)/g)) bound(home, assignment, /CLAUDE_CODE_SESSION_ID/.test(by) ? `cli-${id}` : by);
      return { deny, notes };
    },
  };
}

test('the Job line reads exact forms only', () => {
  const cases = [
    ['plan g0-1467-gatechat', { kind: 'plan', plan: 'g0-1467-gatechat' }],
    ['PR 1790', { kind: 'pr', pr: 1790, head: null }],
    ['PR new', { kind: 'pr', pr: null, head: null }],
    [`PR 1790 at ${A}`, { kind: 'pr', pr: 1790, head: A }],
    ['`review next`', { kind: 'spare' }],
    ['plan next', { kind: 'plan', plan: null }], ['plan Next', { kind: 'plan', plan: null, text: 'plan next' }],
    ['plan next-1', { kind: 'plan', plan: 'next-1' }], ['plan next one', null],
    ['  PR 1790\t', { kind: 'pr', pr: 1790, head: null }],
    ['PR #1790', null], ['pr 1790', null], ['PR 1790 and 1791', null], [`PR 1790 at ${A.slice(0, 7)}`, null],
    ['review the next one', null], ['plan', null], ['plan ../x', null], ['PR 0', null], ['', null], [null, null],
  ];
  for (const [text, want] of cases) {
    const got = chats.parseJob(text);
    if (want === null) assert.equal(got, null, String(text));
    else for (const [key, value] of Object.entries(want)) assert.equal(got[key], value, `${text}: ${key}`);
  }
  // Every invisible, look-alike or line-break character beside an exact form makes it no Job line.
  for (const shape of hostile.cases(['invisible', 'line-breaks'], ['text'])) {
    assert.equal(chats.parseJob(`PR 1790${shape.text}`), null, shape.id);
    assert.equal(chats.parseJob(`${shape.text}review next`), null, shape.id);
  }
  // The brief reader hands the line on as written.
  assert.equal(route.parseBrief(relay(`${BRIEF.G2}\nJob: PR 1790 at ${A}`)).job, `PR 1790 at ${A}`);
});

// The decision table over neutral effects: { gate, state (the chat's record before the call), job,
// effects, want } where want is 'allow', a refusal pattern, or 'note'.
test('one chat does one job: the receiver-side decision table', t => {
  const dir = scratch(t);
  const repo = checkout(dir);
  const push = (branch, extra = {}) => ({ kind: 'push', folder: repo, remote: 'origin', destinations: [branch], all: false, ...extra });
  const tied = { G0: { plan: 'g0-1790-plan' }, G1: { repo: 'github.com/acme/app', branch: 'feat-a' }, G2: { head: A } };
  const rows = [
    // No record: the first effect ties.
    ['G2', null, null, [{ kind: 'verdict', head: A }], 'allow'],
    ['G1', null, null, [push('feat-a')], 'allow'],
    ['G0', null, null, [{ kind: 'plan', plan: 'g0-1790-plan' }], 'allow'],
    // Open and tied: its own job passes, another is refused.
    ['G2', 'tied', null, [{ kind: 'verdict', head: A }], 'allow'],
    ['G2', 'tied', null, [{ kind: 'verdict', head: B }], /already gave its verdict for head aaaaaaa/],
    ['G1', 'tied', null, [push('feat-a')], 'allow'],
    ['G1', 'tied', null, [push('feat-b')], /builds branch feat-a of github\.com\/acme\/app/],
    ['G1', 'tied', null, [{ kind: 'pr-create', folder: repo, repo: '', head: 'feat-b' }], /next pull request \(here feat-b\)/],
    ['G1', 'tied', null, [{ kind: 'pr-create', folder: repo, repo: '', head: 'feat-a' }], 'allow'],
    ['G0', 'tied', null, [{ kind: 'plan', plan: 'g0-1790-plan' }], 'allow'],
    ['G0', 'tied', null, [{ kind: 'plan', plan: 'g0-other' }], /plans g0-1790-plan/],
    // Done: narrows, never widens.
    ['G2', 'done', null, [{ kind: 'verdict', head: A }], 'allow'],
    ['G2', 'done', null, [{ kind: 'verdict', head: B }], /already gave its verdict/],
    ['G1', 'done-untied', null, [push('feat-a')], /marked done/],
    // Lost: every effect for the job is refused, its own included.
    ['G2', 'lost', null, [{ kind: 'verdict', head: A }], /marked lost \(app shows it failed\)/],
    ['G1', 'lost', null, [push('feat-a')], /marked lost/],
    ['G0', 'lost', null, [{ kind: 'plan', plan: 'g0-1790-plan' }], /marked lost/],
    // The brief's Job line fixes the tie before the first effect.
    ['G2', null, `PR 1790 at ${B}`, [{ kind: 'verdict', head: A }], /brief says `Job: PR 1790 at b{40}`, but this verdict is for head aaaaaaa/],
    ['G2', null, `PR 1790 at ${A}`, [{ kind: 'verdict', head: A }], 'allow'],
    ['G2', null, 'review next', [{ kind: 'verdict', head: C }], 'allow'],
    ['G0', null, 'plan g0-other', [{ kind: 'plan', plan: 'g0-1790-plan' }], /brief is for plan g0-other/],
    // One call ties one job.
    ['G1', null, null, [push('feat-a'), push('feat-b')], /feat-a .* and .*feat-b/],
    ['G1', null, null, [push('x', { all: true, destinations: [] })], /every branch/],
    // Not this gate's job, the default branch and other repositories are not ties.
    ['G1', 'tied', null, [{ kind: 'push', folder: repo, remote: 'store', destinations: ['main'], all: false }], 'allow'],
    ['G1', 'tied', null, [{ kind: 'push', folder: repo, remote: 'https://github.com/acme/TRANSPORT-app.git', destinations: ['evidence'], all: false }], 'allow'],
    ['G1', 'tied', null, [push('main')], 'allow'],
    ['G2', 'tied', null, [push('feat-b')], 'allow'],
    ['G0', 'tied', null, [{ kind: 'verdict', head: B }], 'allow'],
    ['G1', 'tied', null, [{ kind: 'verdict', head: B }, { kind: 'plan', plan: 'x' }], 'allow'],
  ];
  rows.forEach(([gate, state, job, effects, want], index) => {
    const home = path.join(dir, `home-${index}`);
    const store = new chats.GateChats({ directory: home, now: () => NOW });
    const id = `local_row-${index}`;
    const chat = { id, host: 'claude-code', gate, job: chats.parseJob(job), assignment: gate === 'G0' && !job ? 'g0-1790-plan' : null };
    if (state) {
      const base = { schema: chats.SCHEMA, hash: chats.chatHash(id), id, gate, job: null, state: state.startsWith('done') ? 'done' : state === 'lost' ? 'lost' : 'open', opened_at: '2026-12-07T10:00:00.000Z' };
      store.write({ ...base, ...(state === 'done-untied' ? {} : { tie: tied[gate] }), ...(state === 'lost' ? { lost_reason: 'app shows it failed' } : {}) });
    }
    const result = store.judge({ chat, effects });
    const label = `row ${index}: ${gate} ${state || 'no record'} ${JSON.stringify(effects.map(effect => effect.head || effect.branch || effect.plan || (effect.destinations || []).join(',')))}`;
    if (want === 'allow') assert.equal(result.deny, undefined, `${label}: ${result.deny}`);
    else assert.match(String(result.deny), want, label);
  });
});

// #1807 row 190: a parked planner (`Job: plan next`) is tied by the bind of the id its go-ahead gives, as a parked builder is by
// its first push. The bind itself proves the id: programme.cjs refuses one that is not open or is another chat's.
const BIND = id => `node skills/github-program-reconciler/scripts/programme.cjs bind --issue 1790 --assignment ${id} --session s`;
const SAVE = id => `node repo/scripts/toolkit-store.cjs save --store ../t --path evidence/${id}/PLAN.md --message "plan"`;
function planner(t, extra, before = []) {
  const dir = scratch(t), work = checkout(dir, { governance: 'enabled' }), home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const chat = session(t, { gate: 'G0', extra, folder: work, home });
  for (const command of before) assert.equal(chat.call(bash(command)).deny, null, `first: ${command}`);
  return { chat, home, other: more => session(t, { gate: 'G0', extra: more, folder: work, home }) };
}

test('red-first (#1807 row 190): a parked planning chat binds and saves under the id its go-ahead gives, and a plan named first stays the only one', t => {
  const run = (extra, ...commands) => { const { chat } = planner(t, extra); return commands.map(command => chat.call(bash(command)).deny); };
  const PASS = {
    'the id of its Assignment line': ['Job: plan next', BIND('g0-1790-plan'), SAVE('g0-1790-plan'), BIND('g0-1790-plan')],
    'another id, given by its go-ahead': ['Job: plan next', BIND('g0-1800-other'), SAVE('g0-1800-other')],
    'bound and saved in one call': ['Job: plan next', `${BIND('g0-1800-other')} && ${SAVE('g0-1800-other')}`],
    'in capitals': ['Job: plan NEXT', BIND('g0-1800-other')],
    'a plan really called next': ['Job: plan next', BIND('next'), SAVE('next')],
    'no bind at all, as with no programme: its Assignment line names the plan': ['Job: plan next', SAVE('g0-1790-plan')],
    'a plan named first': ['Job: plan g0-1800-other', BIND('g0-1800-other'), SAVE('g0-1800-other')],
    'no Job line': ['', BIND('g0-1790-plan'), SAVE('g0-1790-plan')],
  };
  for (const [name, [extra, ...commands]] of Object.entries(PASS)) assert.deepEqual(run(extra, ...commands), commands.map(() => null), name);
  // The dangerous twins: a plan named first, and a parked chat once it is bound, take no other plan.
  for (const extra of ['Job: plan g0-1790-plan', 'Job: plan next-1', '']) assert.match(String(run(extra, BIND('g0-1800-other'))[0]), /brief is for plan (?:g0-1790-plan|next-1), but this call is for plan g0-1800-other/, extra);
  assert.match(String(run('Job: plan next', BIND('g0-1790-plan'), BIND('g0-1800-other'))[1]), /plans g0-1790-plan; another plan \(here g0-1800-other\)/);
});

// The break list of #1807 row 190 (toolkit-gate-chats.cjs): each place that lets a planning chat's call through or takes two
// plans as one, with inputs that meet its condition and must still be refused, or told where the record cannot be read.
test('break list (#1807 row 190): a parked planning chat takes one plan, and only by a bind', t => {
  const PARKED = 'Job: plan next', A = 'g0-1790-plan', B = 'g0-1800-other';
  const PLACES = {
    'expectedTie: a bind ties a parked chat to any plan': {
      'plain: a second plan': [PARKED, [BIND(B)], BIND(A)],
      'a second bind behind it': [PARKED, [], `${BIND(B)} && ${BIND(A)}`],
      'a save for another plan behind it': [PARKED, [], `${BIND(B)} && ${SAVE(A)}`],
      'another chat holds that plan': [PARKED, [], BIND(B), { held: B }],
      'its record cannot be read': [PARKED, [BIND(B)], BIND(A), { broken: true }],
    },
    'planOf: with no bind, the Assignment line names the plan': {
      'plain: a save for another plan': [PARKED, [], SAVE(B)],
      'a save for another plan behind its own': [PARKED, [], `${SAVE(A)} && ${SAVE(B)}`],
      'another chat holds the plan': [PARKED, [], SAVE(A), { held: A }],
      'a bind that is only printed': [PARKED, [], `echo "${BIND(B)}" && ${SAVE(B)}`],
      'its record cannot be read': [PARKED, [SAVE(A)], SAVE(B), { broken: true }],
    },
    'parseJob: plan next names no plan': {
      'plain: a plan whose name starts so': ['Job: plan next-1', [], BIND(B)],
      'more words behind it': ['Job: plan next or later', [], BIND(B)],
      'a plan named on the first of two Job lines': [`Job: plan ${A}\nJob: plan next`, [], BIND(B)],
      'a hidden character in it': ['Job: plan next\u200b', [], BIND(B)],
    },
  };
  const wrong = [];
  for (const [place, inputs] of Object.entries(PLACES)) {
    for (const [name, [extra, before, command, { held, broken } = {}]] of Object.entries(inputs)) {
      const { chat, other } = planner(t, extra, before);
      if (held) assert.equal(other(`Job: plan ${held}`).call(bash(BIND(held))).deny, null, name);
      if (broken) fs.writeFileSync(chat.store.fileOf(chats.chatHash(chat.id)), '{');
      const { deny, notes } = chat.call(bash(command));
      if (!deny && !(broken && /let through unchecked/.test(said(notes)))) wrong.push(`${place}: ${name}`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.match(planner(t, PARKED).chat.call(bash(SAVE(B))).deny, /is parked \(`Job: plan next`\).*Bind the assignment id your go-ahead gives first/);
});

// #1807 row 211 (toolkit-gate-chats.cjs): what a chat asked for ties it only once it took. The programme refuses a mistyped id,
// and git a branch that is not there, and the right one must then still pass.
const PUSH = branch => `git push origin ${branch}`;
function builder(t) {
  const dir = scratch(t), work = checkout(dir, { governance: 'enabled' }), home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const open = () => session(t, { gate: 'G1', extra: 'Job: PR new', folder: work, home });
  const chat = open();
  // What git leaves of a push that took, and of a branch made here.
  const ref = (name, there = true) => { const file = path.join(work, '.git', ...name.split('/')); if (!there) return fs.rmSync(file); fs.mkdirSync(path.dirname(file), { recursive: true }); return fs.writeFileSync(file, `${A}\n`); };
  return { dir, run: command => chat.call(bash(command)).deny, other: () => { const next = open(); return { run: command => next.call(bash(command)).deny }; }, sent: branch => ref(`refs/remotes/origin/${branch}`), pruned: branch => ref(`refs/remotes/origin/${branch}`, false), made: branch => ref(`refs/heads/${branch}`), work };
}
test('red-first (#1807 row 211): an id or a branch that did not take never keeps a parked chat from the right one', t => {
  const MISTYPED = 'g0-1800-othr', RIGHT = 'g0-1800-other';
  for (const [name, wrong] of Object.entries({ 'one mistyped id': [BIND(MISTYPED)], 'two of them': [BIND(MISTYPED), BIND('g1-1800-other')], 'with the app\'s own session variable': [BIND(MISTYPED).replace(/ s$/, ' "$CLAUDE_CODE_SESSION_ID"')], 'its own Assignment line, not open yet': [BIND('g0-1790-plan')] })) {
    const { chat } = planner(t, 'Job: plan next');
    chat.refused = true;
    for (const command of wrong) assert.equal(chat.call(bash(command)).deny, null, name);
    chat.refused = false;
    for (const command of [BIND(RIGHT), SAVE(RIGHT)]) assert.equal(chat.call(bash(command)).deny, null, `${name}: ${command}`);
    assert.match(String(chat.call(bash(BIND(MISTYPED))).deny), /plans g0-1800-other; another plan/, `${name}: the right one now holds`);
  }
  // Nor does it hold the plan of the chat whose id it is.
  const { chat, other } = planner(t, 'Job: plan next');
  chat.refused = true;
  assert.equal(chat.call(bash(BIND(RIGHT))).deny, null);
  assert.equal(other('Job: plan next').call(bash(BIND(RIGHT))).deny, null, 'the chat it belongs to');
  // A parked builder: git knows no such branch, here or there.
  for (const wrong of [[PUSH('feat-typo')], [PUSH('feat-typo'), PUSH('feat-typo2')]]) {
    const { run } = builder(t);
    for (const command of [...wrong, PUSH('feat-a'), `gh pr create --head feat-a --title x ${G1_BODY}`]) assert.equal(run(command), null, command);
    assert.match(String(run(PUSH('feat-typo'))), /builds branch feat-a/);
  }
});

// Each place that takes an own tie for one that did not take, with inputs that meet its condition as far as they go and must
// still be refused.
test('break list (#1807 row 211): a chat whose bind or push took, or cannot be told from one, takes no second job', t => {
  const A1 = 'g0-1790-plan', B1 = 'g0-1800-other';
  const REFUSED = {
    'plain: the bind took': [[BIND(B1)], BIND(A1)],
    'it took under the app\'s own session variable': [[BIND(B1).replace(/ s$/, ' "$CLAUDE_CODE_SESSION_ID"')], BIND(A1)],
    'it took in capitals': [[BIND(B1.toUpperCase())], BIND(A1)],
    'a second bind behind the first, in one call': [[], `${BIND(B1)} && ${BIND(A1)}`],
    'its binding cannot be read': [[BIND(B1)], BIND(A1), home => fs.writeFileSync(bindingOf(home, 's'), '{')],
    'its binding names no assignment': [[BIND(B1)], BIND(A1), home => fs.writeFileSync(bindingOf(home, 's'), '{}')],
    'it was seen to take, and the binding is gone since': [[BIND(B1), SAVE(B1)], BIND(A1), home => fs.rmSync(bindingOf(home, 's'))],
    'the session is written in a way Toolkit cannot read': [[BIND(B1).replace(/ s$/, ' "$MINE"')], BIND(A1), home => fs.rmSync(path.join(home, 'programme-sessions'), { recursive: true, force: true })],
    'two sessions are named': [[`${BIND(B1)} --session t`], BIND(A1), home => fs.rmSync(path.join(home, 'programme-sessions'), { recursive: true, force: true })],
    'a folder stands where its binding was': [[BIND(B1)], BIND(A1), home => { fs.rmSync(bindingOf(home, 's')); fs.mkdirSync(bindingOf(home, 's')); }],
    'no bind, a save under the Assignment line\'s plan': [[SAVE(A1)], BIND(B1)],
    'the bind did not take, and the save goes under its id': [[], SAVE(B1), null, BIND(B1)],
  };
  const wrong = [];
  for (const [name, [before, command, change, refused]] of Object.entries(REFUSED)) {
    const { chat, home } = planner(t, 'Job: plan next', before);
    if (refused) { chat.refused = true; chat.call(bash(refused)); }
    change?.(home);
    if (!chat.call(bash(command)).deny) wrong.push(name);
  }
  // A plan another chat holds: one whose bind took, or was seen to take.
  for (const [name, [more, change]] of Object.entries({ 'another chat\'s bind took': [[]], 'and it saved': [[SAVE(B1)]], 'another chat\'s binding cannot be read': [[], home => fs.writeFileSync(bindingOf(home, 's'), '{')], 'another chat\'s bind took, and it is gone since it saved': [[SAVE(B1)], home => fs.rmSync(bindingOf(home, 's'))] })) {
    const { other, home } = planner(t, 'Job: plan next', [BIND(B1), ...more]);
    change?.(home);
    if (!other('Job: plan next').call(bash(BIND(B1))).deny) wrong.push(name);
  }
  const SECOND = ({ dir }) => `git -C "${path.join(dir, 'second').replaceAll('\\', '/')}" push origin feat-a`;
  const BUILDERS = {
    'plain: its own branch': [({ run }) => run(PUSH('feat-a')), PUSH('feat-b')],
    'a branch made and pushed in one call': [({ run, sent }) => { run(`git checkout -b feat-c && ${PUSH('feat-c')}`); sent('feat-c'); }, PUSH('feat-a')],
    'pushed under another name': [({ run, sent }) => { run(PUSH('HEAD:feat-c')); sent('feat-c'); }, PUSH('feat-a')],
    'its push took and git keeps its refs in one file': [({ run, work }) => { run(PUSH('feat-c')); fs.writeFileSync(path.join(work, '.git', 'packed-refs'), `${B} refs/remotes/origin/feat-c\n`); }, PUSH('feat-a')],
    'seen to take, merged and pruned since': [({ run, sent, pruned }) => { run(PUSH('feat-c')); sent('feat-c'); run(`gh pr create --head feat-c --title x ${G1_BODY}`); pruned('feat-c'); }, PUSH('feat-a')],
    'a branch that is here, its push refused': [({ run, made }) => { made('feat-c'); run(PUSH('feat-c')); }, PUSH('feat-a')],
    'it took in one checkout, and the next push is from another': [({ run, sent, dir }) => { run(PUSH('feat-c')); sent('feat-c'); checkout(dir, { name: 'second', governance: 'enabled' }); }, SECOND],
    'its checkout is gone since': [({ run, work, dir }) => { run(PUSH('feat-c')); checkout(dir, { name: 'second', governance: 'enabled' }); fs.rmSync(path.join(work, '.git'), { recursive: true }); }, SECOND],
    'the file git keeps its refs in cannot be read': [({ run, work }) => { run(PUSH('feat-c')); fs.mkdirSync(path.join(work, '.git', 'packed-refs')); }, PUSH('feat-a')],
    'git keeps its refs in its newer form': [({ run, work }) => { fs.mkdirSync(path.join(work, '.git', 'reftable')); run(PUSH('feat-c')); }, PUSH('feat-a')],
    'a long file of refs': [({ run, work }) => { fs.writeFileSync(path.join(work, '.git', 'packed-refs'), `${`${B} refs/tags/x\n`.repeat(25000)}${B} refs/heads/feat-c\n`); run(PUSH('feat-c')); }, PUSH('feat-a')],
    'its push took from a clone that keeps its note of it': [({ run, sent }) => { run(PUSH('HEAD:feat-c')); sent('feat-c'); }, 'gh pr create --head feat-a --title x ' + G1_BODY],
    'pushed by address, which leaves no trace': [({ run }) => run('git push https://github.com/acme/app.git HEAD:feat-c'), PUSH('feat-a')],
    'a new pull request for a branch that is not here': [({ run }) => run(`gh pr create --head feat-c --title x ${G1_BODY}`), PUSH('feat-a')],
  };
  // A branch one builder mistyped stays held against another chat: whether its push took cannot be told from there.
  const first = builder(t);
  first.run(PUSH('feat-typo'));
  for (const command of [PUSH('feat-typo'), `gh pr create --head feat-typo --title x ${G1_BODY}`, PUSH('HEAD:feat-typo')]) if (!/already holds branch feat-typo/.test(String(first.other().run(command)))) wrong.push(`another builder's mistyped branch: ${command}`);
  first.run(PUSH('feat-a'));
  if (first.other().run(PUSH('feat-typo'))) wrong.push('it is held still once its builder went on with the right one');
  for (const [name, [before, command]] of Object.entries(BUILDERS)) { const world = builder(t); before(world); if (!world.run(typeof command === 'string' ? command : command(world))) wrong.push(name); }
  assert.deepEqual(wrong, []);
});

// #1807 row 227: a call ties its chat while it may still be running, and where nothing will show whether it took. The log holds each
// call, its answer and the notice at the end of one in the background, as Claude Code writes them.
function logged(t, { gate = 'G1', extra = 'Job: PR new', fetch, at: real } = {}) {
  const dir = scratch(t), work = real ?? checkout(dir, { governance: 'enabled' }), home = path.join(dir, 'home'), config = path.join(work, '.git', 'config');
  fs.mkdirSync(home);
  if (fetch !== undefined) fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace(/\tfetch = .*\n/, fetch));
  let clock = NOW;
  const open = () => session(t, { gate, extra, folder: work, home }), chat = open(), at = () => new Date(clock += 1000).toISOString();
  chat.store.now = () => clock;
  const write = (...rows) => fs.appendFileSync(chat.file, rows.map(row => `${typeof row === 'string' ? row : JSON.stringify(row)}\n`).join(''));
  const world = {
    chat, home, work, write, at, other: open,
    wait: minutes => { clock += minutes * 60000; },
    // One tool call: in the log as its message's, then judged. `id` and `message` name them; `log: false` is a log that lags.
    send(command, { id, message = id, background = false, log = true, tool = 'Bash' } = {}) {
      const input = { command, ...(background ? { run_in_background: true } : {}) };
      if (log) write({ type: 'assistant', timestamp: at(), message: { id: message, content: [{ type: 'tool_use', id, name: tool, input }] } });
      const { deny, notes } = chat.call({ ...bash(command), tool_name: tool, tool_use_id: id, tool_input: input });
      return deny ? (/has not ended yet/.test(deny) ? 'not ended' : `refused: ${deny.slice(0, 90)}`) : said(notes) || 'passes';
    },
    answer: (id, more = {}) => write({ type: 'user', timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] }, ...more }),
    fails: (id, text = 'Exit code 1\nerror: src refspec feat-typo does not match any') => world.answer(id, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: true }] } }),
    behind: id => world.answer(id, { toolUseResult: { backgroundTaskId: 'b1' } }),
    notice: (id, status = 'failed') => write({ type: 'queue-operation', operation: 'enqueue', timestamp: at(), content: `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n</task-notification>` }),
    says: (message, more = {}) => write({ type: 'assistant', timestamp: at(), message: { id: message, content: [{ type: 'text', text: 'On it.' }] }, ...more }),
    sent: branch => { const file = path.join(work, '.git', 'refs', 'remotes', 'origin', ...branch.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${A}\n`); },
  };
  return world;
}
const ONE_BRANCH = '\tfetch = +refs/heads/main:refs/remotes/origin/main\n';
test('red-first and break list (#1807 row 227): a call that may still take holds its chat, and its end frees it', t => {
  const TYPO = PUSH('HEAD:feat-typo'), RIGHT = PUSH('feat-b'), P1 = 'g0-1800-other', P2 = 'g0-1790-plan', first = { id: 'c1' }, next = { id: 'c2' }, HELD = /^refused: .*builds branch feat-/;
  // Each: what comes first, then how the next call for another job ends.
  const TABLE = {
    'keepsNote: a clone that keeps no note of the branch': [
      ['plain: one that fetches main alone', { fetch: ONE_BRANCH }, w => { w.send(PUSH('HEAD:feat-c'), first); w.answer('c1'); return w.send(RIGHT, next); }, HELD],
      ['it fetches nothing', { fetch: '' }, w => { w.send(PUSH('HEAD:feat-c'), first); w.answer('c1'); return w.send(RIGHT, next); }, HELD],
      ['it keeps its notes in another place', { fetch: '\tfetch = +refs/heads/*:refs/remotes/up/*\n' }, w => { w.send(PUSH('HEAD:feat-c'), first); w.answer('c1'); return w.send(RIGHT, next); }, HELD],
      ['a second line fetches it', { fetch: `${ONE_BRANCH}\tfetch = +refs/heads/feat-*:refs/remotes/origin/feat-*\n` }, w => { w.send(TYPO, first); w.answer('c1'); return w.send(RIGHT, next); }, 'passes'],
      ['a push that took, from a clone that fetches all', {}, w => { w.send(PUSH('HEAD:feat-c'), first); w.sent('feat-c'); w.answer('c1'); return w.send(RIGHT, next); }, HELD],
      ['its settings cannot be read', {}, w => { fs.rmSync(path.join(w.work, '.git', 'config')); w.send(PUSH('HEAD:feat-c'), first); w.answer('c1'); return w.send(RIGHT, next); }, HELD],
    ],
    '#took: a planning chat marked done': [
      ['plain: before its bind took', { gate: 'G0', extra: 'Job: plan next' }, w => { w.chat.refused = true; w.send(BIND(P1), first); w.chat.store.mark(w.chat.id, 'done'); w.answer('c1'); return w.send(BIND(P2), next); }, /^refused: .*plans g0-1800-other/],
      ['another chat asks for its plan', { gate: 'G0', extra: 'Job: plan next' }, w => { w.chat.refused = true; w.send(BIND(P1), first); w.chat.store.mark(w.chat.id, 'done'); return String(w.other().call(bash(BIND(P1))).deny); }, /already/],
      ['not marked, its bind refused', { gate: 'G0', extra: 'Job: plan next' }, w => { w.chat.refused = true; w.send(BIND(P1), first); w.answer('c1'); return w.send(BIND(P2), next); }, 'passes'],
      ['marked lost instead', { gate: 'G0', extra: 'Job: plan next' }, w => { w.chat.refused = true; w.send(BIND(P1), first); w.chat.store.mark(w.chat.id, 'lost', 'gone'); return w.send(BIND(P2), next); }, /marked lost/],
    ],
    'callRuns: a call in front of the chat': [
      ['two new names in one message', {}, w => { w.send(TYPO, first); return w.send(PUSH('HEAD:feat-b'), { id: 'c2', message: 'c1' }); }, 'not ended'],
      ['three, and the first has failed', {}, w => { w.send(TYPO, first); w.answer('c1'); w.send(PUSH('HEAD:feat-b'), { id: 'c2', message: 'c1' }); return w.send(PUSH('HEAD:feat-d'), { id: 'c3', message: 'c1' }); }, 'not ended'],
      ['the same name again', {}, w => { w.send(TYPO, first); return w.send(TYPO, { id: 'c2', message: 'c1' }); }, 'passes'],
      ['the log lags behind the call', {}, w => { w.send(TYPO, { ...first, log: false }); return w.send(RIGHT, { ...next, log: false }); }, 'not ended'],
      ['a helper of its own wrote since', {}, w => { w.send(TYPO, first); w.says('h1', { isSidechain: true }); return w.send(RIGHT, { id: 'c2', message: 'c1' }); }, 'not ended'],
      ['from the other shell', {}, w => { w.send(TYPO, { ...first, tool: 'PowerShell' }); return w.send(RIGHT, { id: 'c2', message: 'c1', tool: 'PowerShell' }); }, 'not ended'],
      ['a mistyped id beside the right one', { gate: 'G0', extra: 'Job: plan next' }, w => { w.chat.refused = true; w.send(BIND(P1), first); return w.send(BIND(P2), { id: 'c2', message: 'c1' }); }, 'not ended'],
      // Row 211 stays: what has ended and did not take holds nothing.
      ['a mistyped name alone, its failure read', {}, w => { w.send(TYPO, first); w.answer('c1'); return w.send(RIGHT, next); }, 'passes'],
      ['its answer stands in front of a second copy of the call', {}, w => { w.send(TYPO, first); w.answer('c1'); w.write({ type: 'assistant', timestamp: w.at(), message: { id: 'c1', content: [{ type: 'tool_use', id: 'c1', name: 'Bash', input: {} }] } }); return w.send(RIGHT, { ...next, log: false }); }, 'passes'],
      ['a call the hook gives no name', {}, w => { w.send(TYPO, {}); return w.send(RIGHT, {}); }, 'passes'],
    ],
    'callRuns: an answer that never comes': [
      ['plain: the chat wrote a newer message', {}, w => { w.send(TYPO, first); w.says('m2'); return w.send(RIGHT, next); }, 'passes'],
      ['refused first while the log lags, then free', {}, w => { w.send(TYPO, first); const early = w.send(RIGHT, { ...next, log: false }); w.says('c2'); return `${early}, ${w.send(RIGHT, { id: 'c3' })}`; }, 'not ended, passes'],
      ['a summary cut the log', {}, w => { w.send(TYPO, first); fs.writeFileSync(w.chat.file, fs.readFileSync(w.chat.file, 'utf8').split('\n').slice(0, 2).join('\n') + '\n'); w.write({ type: 'user', isCompactSummary: true, timestamp: w.at(), message: { role: 'user', content: 'So far.' } }); w.says('m2'); return w.send(RIGHT, next); }, 'passes'],
      ['a line cut in half behind it', {}, w => { w.send(TYPO, first); w.write('{"type":"user","mess'); w.says('m2'); return w.send(RIGHT, next); }, 'passes'],
      ['over 4 MB of log since', {}, w => { w.send(TYPO, first); for (let i = 0; i < 5; i += 1) w.write({ type: 'user', timestamp: w.at(), message: { role: 'user', content: 'x'.repeat(1024 * 1024) } }); w.says('m2'); return w.send(RIGHT, next); }, 'passes'],
    ],
    'callRuns: a call in the background': [
      ['plain: it has not ended', {}, w => { w.send(TYPO, { ...first, background: true }); w.behind('c1'); w.says('m2'); return w.send(RIGHT, next); }, 'not ended'],
      ['the app put it there by itself', {}, w => { w.send(TYPO, first); w.behind('c1'); w.says('m2'); return w.send(RIGHT, next); }, 'not ended'],
      ['it failed, and its notice came', {}, w => { w.send(TYPO, { ...first, background: true }); w.behind('c1'); w.notice('c1'); w.says('m2'); return w.send(RIGHT, next); }, 'passes'],
      ['it took, and its notice came', {}, w => { w.send(TYPO, { ...first, background: true }); w.behind('c1'); w.sent('feat-typo'); w.notice('c1', 'completed'); w.says('m2'); return w.send(RIGHT, next); }, HELD],
      ['another one\'s notice came', {}, w => { w.send(TYPO, { ...first, background: true }); w.behind('c1'); w.notice('c9'); w.says('m2'); return w.send(RIGHT, next); }, 'not ended'],
      ['the chat itself writes of the notice', {}, w => { w.send(TYPO, { ...first, background: true }); w.behind('c1'); w.write({ type: 'assistant', timestamp: w.at(), message: { id: 'm2', content: [{ type: 'text', text: '<tool-use-id>c1</tool-use-id>' }] } }); return w.send(RIGHT, next); }, 'not ended'],
      ['it was refused before it ran', {}, w => { w.send(TYPO, { ...first, background: true }); w.answer('c1'); return w.send(RIGHT, next); }, 'passes'],
      ['no notice ever comes: an hour later', {}, w => { w.send(TYPO, { ...first, background: true }); w.behind('c1'); w.says('m2'); w.wait(59); const early = w.send(RIGHT, { id: 'c2' }); w.wait(2); return `${early}, ${w.send(RIGHT, { id: 'c3' })}`; }, 'not ended, passes'],
      ['the app was closed at once: an hour later', {}, w => { w.send(TYPO, { ...first, background: true }); w.wait(61); return w.send(RIGHT, next); }, 'passes'],
    ],
  };
  const wrong = [];
  for (const [place, inputs] of Object.entries(TABLE)) for (const [name, options, run, want] of inputs) {
    const got = run(logged(t, options));
    if (want instanceof RegExp ? !want.test(got) : got !== want) wrong.push(`${place}, ${name}: ${got}`);
  }
  assert.deepEqual(wrong, []);
  // Its log cannot be read: as before the look, with a word.
  const w = logged(t), tail = require('../scripts/toolkit-transcript-tail.cjs');
  w.send(TYPO, first);
  assert.equal(tail.callRuns(path.join(w.home, 'none.jsonl'), { id: 'c1', at: w.at() }, NOW), null);
  const judged = w.chat.store.judge({ chat: { id: w.chat.id, gate: 'G1', runs: () => null }, effects: [{ kind: 'push', folder: w.work, remote: 'origin', destinations: ['feat-b'] }] });
  assert.match(said(judged.notes), /log could not be read, so its call for branch feat-typo of github\.com\/acme\/app was taken for one that ended and did not take/);
});

// Whether a tie took is told by the clone's own note, or, where it keeps none, by git's own no to that very name: no other answer frees a chat.
// The closure table: kind of clone by way of sending by answer, every cell of it run.
const ADDRESS = 'https://github.com/acme/app.git', NO_NAME = 'error: src refspec feat-typo does not match any', LANDED = ' * [new branch]      feat-typo -> feat-typo', MADE_BODY = /"([^]*)"/.exec(G1_BODY)[1];
const P = PUSH('feat-typo'), BY_ADDRESS = `git push ${ADDRESS} feat-typo`, MAKE = 'gh pr create --head feat-typo --title x --body-file body.md';
const USER_NO = 'The user doesn\'t want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.';
// Each answer: its text (null: a good one), and whether the name is on GitHub by then.
const ANSWERS = {
  none: [], good: [null, true], "git's no": [`Exit code 1\n${NO_NAME}\nerror: failed to push some refs to '${ADDRESS}'`], "git's no to another name": ['Exit code 1\nerror: src refspec feat-typo-2 does not match any'],
  rejected: [`Exit code 1\nTo ${ADDRESS}\n ! [rejected]        feat-typo -> feat-typo (fetch first)`], 'no host': [`Exit code 128\nfatal: unable to access '${ADDRESS}/': Could not resolve host: github.com`],
  "another check's no": ['PreToolUse:Bash hook error: not now'], "the user's no": [USER_NO], 'stopped while it ran': [`${USER_NO} Correction to the text above: this call was stopped while running, not refused before it ran. It may have run in part or in full.`, true],
  "git's no, then an answer lost": [`Exit code 1\n${NO_NAME}\npull request create failed: Post "https://api.github.com/graphql": EOF`], 'cut off': ['Exit code 143\nCommand timed out after 2m 0s'], 'landed, then failed': [`Exit code 1\n${LANDED}\nnpm error`, true],
};
// Each way of sending, and what the next name gets behind each answer, in their order: H held, + passes, . the call has not ended. First in a whole
// clone, on main before this rule and now; then the same two in a clone of one branch.
const WAYS = {
  'by name': [P, '+H++++++H++H', '+H++++++H++H', '++++++++++++', 'HH+HHHHHH+HH'],
  'by address': [BY_ADDRESS, 'HHHHHHHHHHHH', 'HHHHHHHHHHHH', 'HHHHHHHHHHHH', 'HHHHHHHHHHHH'],
  'a new pull request': [MAKE, 'HHHHHHHHHHHH', 'HHHHHHHHHHHH', 'HHHHHHHHHHHH', 'HHHHHHHHHHHH'],
  'by name && its pull request': [`${P} && ${MAKE}`, '+H++++++H++H', '+H++++++H++H', '++++++++++++', 'HHHHHHHHHHHH'],
  'by name, its pull request on the next line': [`${P}\n${MAKE}`, '+H++++++H++H', '+H++++++H++H', '++++++++++++', 'HHHHHHHHHHHH'],
  'by address && its pull request': [`${BY_ADDRESS} && ${MAKE}`, 'HHHHHHHHHHHH', 'HHHHHHHHHHHH', 'HHHHHHHHHHHH', 'HHHHHHHHHHHH'],
  'by address, its pull request on the next line': [`${BY_ADDRESS}\n${MAKE}`, 'HHHHHHHHHHHH', 'HHHHHHHHHHHH', 'HHHHHHHHHHHH', 'HHHHHHHHHHHH'],
  'by name, twice': [`${P} || ${P}`, '+H++++++H++H', '+H++++++H++H', '++++++++++++', 'HHHHHHHHHHHH'],
  'by name, then by address': [`${P} || ${BY_ADDRESS}`, '+H++++++H++H', 'HHHHHHHHHHHH', '++++++++++++', 'HHHHHHHHHHHH'],
  'by address, then by name': [`${BY_ADDRESS} || ${P}`, '+H++++++H++H', 'HHHHHHHHHHHH', '++++++++++++', 'HHHHHHHHHHHH'],
  'behind a change of folder': [w => `cd "${w.work.replaceAll('\\', '/')}" && ${P}`, '+H++++++H++H', '+H++++++H++H', '++++++++++++', 'HH+HHHHHH+HH'],
  'handed on': [`${P} 2>&1 | tail -5`, '+H++++++H++H', '+H++++++H++H', '++++++++++++', 'HH+HHHHHH+HH'],
  'thrown away': [`${P} > /dev/null 2>&1`, '+H++++++H++H', '+H++++++H++H', '++++++++++++', 'HH+HHHHHH+HH'],
  'in the background': [P, '+H++++++H++H', '.H++++++H++H', '++++++++++++', 'HHHHHHHHHHHH'],
};
const answered = (w, id, text, good = false) => w.answer(id, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, ...(good ? {} : { is_error: true }) }] } });
const sentWith = (t, options, command, background = false) => { const w = logged(t, options); if (options.shallow) fs.writeFileSync(path.join(w.work, '.git', 'shallow'), `${A}\n`); fs.writeFileSync(path.join(w.work, 'body.md'), MADE_BODY); return [w, w.send(typeof command === 'string' ? command : command(w), { id: 'c1', background })]; };
const nextGets = (w, message) => { const got = w.send(PUSH('feat-b'), { id: 'c2', message }); return /builds branch feat-typo/.test(got) ? 'H' : { passes: '+', 'not ended': '.' }[got] ?? got; };
const CLONES = { whole: {}, 'depth 1': { fetch: ONE_BRANCH, shallow: true }, 'single branch': { fetch: ONE_BRANCH } };
test('red-first (#1807 row 227): over every kind of clone, way of sending and answer, a tie is freed by git alone', t => {
  const wrong = [], broken = [];
  for (const [clone, options] of Object.entries(CLONES)) for (const [way, [command, ...cells]] of Object.entries(WAYS)) {
    const [main, right] = cells.slice(clone === 'whole' ? 0 : 2), names = Object.keys(ANSWERS), background = way === 'in the background';
    // The call is sent once; behind each answer the saved records, the log and the clone's notes are put back as they were then.
    const [w, first] = sentWith(t, options, command, background), log = fs.readFileSync(w.chat.file), saved = `${w.home}-saved`, notes = path.join(w.work, '.git', 'refs', 'remotes', 'origin', 'feat-typo');
    fs.cpSync(w.home, saved, { recursive: true });
    const got = names.map(name => {
      for (const at of [w.home, notes]) fs.rmSync(at, { recursive: true, force: true });
      fs.cpSync(saved, w.home, { recursive: true }); fs.writeFileSync(w.chat.file, log);
      const [text, there] = ANSWERS[name], direct = /no$|stopped/.test(name) && text && !/^Exit/.test(text);
      if (there && clone === 'whole' && !['by address', 'a new pull request'].includes(way)) w.sent('feat-typo');
      if (background && !direct) { w.behind('c1'); if (name !== 'none') w.notice('c1'); } else if (text !== undefined) answered(w, 'c1', text ?? 'x', text === null);
      return first === 'passes' ? nextGets(w) : first;
    });
    if (got.join('') !== right) wrong.push(`${clone}, ${way}: ${got.join('')}`);
    got.forEach((cell, at) => {
      // (a) where main holds, this holds. (b) where only this holds, the clone is one of one branch, or the name goes out by name and by address.
      if (main[at] === 'H' && cell !== 'H') broken.push(`(a) ${clone}, ${way}, ${names[at]}: ${cell}`);
      if (cell === 'H' && main[at] !== 'H' && clone === 'whole' && !/by name.*by address|by address.*by name/.test(way)) broken.push(`(b) ${clone}, ${way}, ${names[at]}`);
    });
  }
  assert.deepEqual({ wrong, broken }, { wrong: [], broken: [] });
});

// Git said no to a name, and then the branch is made and goes out, or nothing does: each call run by real git in a real clone, its remote a folder here.
// What the next name gets in a whole clone, one of depth 1, one of a single branch and one with no fetch line: on main before this rule, and now.
const LATER = {
  nothing: [[], '++++', '++++'], 'a fetch': [['git fetch -q origin'], '++++', '++++'],
  'made and sent as HEAD in one call': [['git switch -q -c NAME && git push -q -u origin HEAD'], 'HHHH', 'HHHH'], 'made in one call, sent as HEAD in the next': [['git switch -q -c NAME', 'git push -q -u origin HEAD'], 'HHHH', 'HHHH'],
  'renamed and sent as HEAD in one call': [['git switch -q -c NAME-old && git branch -m NAME && git push -q -u origin HEAD'], 'HHHH', 'HHHH'], 'sent from a second folder': [['git worktree add -q -b NAME ../NAME && git -C ../NAME push -q -u origin HEAD'], 'HHHH', 'HHHH'],
  'sent by a script': [['git switch -q -c NAME && bash ../send.sh'], 'HHHH', 'HHHH'], 'made and sent by its name': [['git switch -q -c NAME && git push -q -u origin NAME'], 'HHHH', 'HHHH'],
  'an older line printed, then sent with no word': [['cat ../push.log; git switch -q -c NAME && git push -q origin NAME'], 'HHHH', 'HHHH'], 'sent from another name': [['git push -q origin HEAD:NAME'], 'H+++', 'HHHH'],
};
const GIT_ALONE = { ...process.env, GIT_CONFIG_GLOBAL: path.join(os.tmpdir(), 'no-such-config'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap(who => [[`GIT_${who}_NAME`, 'x'], [`GIT_${who}_EMAIL`, 'x@example.com']])) };
test("red-first (#1807 row 227): git's no to a name frees no chat once that name is in the clone", t => {
  const dir = scratch(t), origin = path.join(dir, 'app.git'), url = `file:///${origin.replaceAll('\\', '/').replace(/^\//, '')}`, wrong = [], broken = [];
  const git = (cwd, ...args) => { const ran = spawnSync('git', args, { cwd, env: GIT_ALONE, encoding: 'utf8' }); return { failed: ran.status !== 0, text: `${ran.status ? `Exit code ${ran.status}\n` : ''}${ran.stdout}${ran.stderr}` }; };
  const does = (...args) => { const ran = git(...args); assert.equal(ran.failed, false, ran.text); return ran.text; };
  does(dir, 'init', '-q', '--bare', '-b', 'main', origin); does(dir, 'init', '-q', '-b', 'main', 'seed'); for (const made of [origin, path.join(dir, 'seed')]) quietGit(made);
  does(path.join(dir, 'seed'), 'commit', '-q', '--allow-empty', '-m', 'a'); does(path.join(dir, 'seed'), 'push', '-q', origin, 'main');
  Object.entries({ whole: [], 'depth 1': ['--depth', '1'], 'single branch': ['--single-branch'], 'no fetch line': [] }).forEach(([clone, options], k) => {
    const work = path.join(dir, `work-${k}`, 'app'); does(dir, 'clone', '-q', ...options, url, work); quietGit(work); if (clone === 'no fetch line') does(work, 'config', '--unset-all', 'remote.origin.fetch');
    Object.entries(LATER).forEach(([way, [calls, main, right]], n) => {
      const w = logged(t, { at: work }), name = `feat-t${k}-${n}`, first = git(work, 'push', '-u', 'origin', name);
      assert.equal(w.send(PUSH(name), { id: 'c0' }), 'passes'); answered(w, 'c0', first.text); assert.match(first.text, new RegExp(`^error: src refspec ${name} does not match any$`, 'm'));
      calls.forEach((call, at) => {
        const command = call.replaceAll('NAME', name); w.send(command, { id: `c${at + 1}` });
        const ran = command.split(/ && |; /).map(step => (step.startsWith('cat ') ? first.text : does(work, ...(step.startsWith('bash ') ? 'push -q -u origin HEAD' : step.slice(4)).split(' '))));
        answered(w, `c${at + 1}`, ran.join(''), true);
      });
      const said = w.send(PUSH('HEAD:feat-b'), { id: 'next' }), got = new RegExp(`builds branch ${name} `).test(said) ? 'H' : said === 'passes' ? '+' : said;
      if (got !== right[k]) wrong.push(`${clone}, ${way}: ${got}`);
      if (main[k] === 'H' && got !== 'H') broken.push(`(a) ${clone}, ${way}`);
      if (got === 'H' && main[k] !== 'H' && clone === 'whole') broken.push(`(b) ${clone}, ${way}`);
      if (got !== 'H' && does(origin, 'branch', '--list', name).trim()) broken.push(`on the remote, and let go: ${clone}, ${way}`);
      does(work, 'switch', '-q', 'main');
    });
  });
  assert.deepEqual({ wrong, broken }, { wrong: [], broken: [] });
});

// Git said no to the name in a clone of one branch; what stands there, and what came behind it, must hold the chat all the same.
const makes = (w, file, text = `${A}\n`) => { const at = path.join(w.work, '.git', file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
const OTHER = w => (/already holds branch feat-typo/.test(w.other().call(bash(P)).deny) ? 'H' : 'passes');
const AFTER_NO = {
  // The look at the clone beside git's no: made and not sent; sent again with its answer lost; sent again and under way; refs that cannot be read.
  'made here, not sent': w => { makes(w, 'refs/heads/feat-typo'); return nextGets(w); }, 'sent again, its answer lost': w => { w.send(P, { id: 'c3' }); answered(w, 'c3', LOST); return nextGets(w); },
  'sent again, not ended': w => { w.send(P, { id: 'c3', message: 'c2' }); return nextGets(w, 'c2'); }, 'its older refs cannot be read': w => { fs.mkdirSync(path.join(w.work, '.git', 'packed-refs')); return nextGets(w); },
  // Where the tie says to look: among the older refs; a note of the remote, fetched by hand; the newer store of refs; the clone is gone.
  'among the older refs': w => { makes(w, 'packed-refs', `${A} refs/heads/feat-typo\n`); return nextGets(w); }, 'fetched by hand': w => { w.sent('feat-typo'); return nextGets(w); },
  'the newer store of refs': w => { fs.mkdirSync(path.join(w.work, '.git', 'reftable')); return nextGets(w); }, 'its second folder has it': w => { makes(w, 'worktrees/two/HEAD', 'ref: refs/heads/feat-typo\n'); makes(w, 'refs/heads/feat-typo'); return nextGets(w); },
  // Against another chat: after git's no; made here; under way again; the log is gone.
  'another chat asks for it': OTHER, 'another chat asks, made here': w => { makes(w, 'refs/heads/feat-typo'); return OTHER(w); }, 'another chat asks, under way again': w => { w.send(P, { id: 'c3' }); return OTHER(w); }, 'another chat asks, the log is gone': w => { fs.rmSync(w.chat.file); return OTHER(w); },
};
test("break list (#1807 row 227): git's no to a name is not taken for good", t => {
  const got = Object.entries(AFTER_NO).map(([name, then]) => { const [w] = sentWith(t, ONE, P); answered(w, 'c1', NO); return [name, then(w)]; });
  assert.deepEqual(got.filter(([, cell]) => cell !== 'H'), []);
});

// The answers that once freed a chat and prove nothing, and for each place that lets a chat go four more that must hold; beside them the two that pass.
const QUIET = `${MAKE} > /dev/null 2>&1`, LOST = 'pull request create failed: Post "https://api.github.com/graphql": EOF', WENT_ON = ANSWERS['stopped while it ran'][0];
const ONE = CLONES['single branch'], ALL = CLONES.whole, NO = ANSWERS["git's no"][0];
const HELD_STILL = [
  ['a push by address that was stopped while it ran', ALL, BY_ADDRESS, WENT_ON], ['a new pull request that was stopped while it ran', ALL, MAKE, WENT_ON],
  ["git's no to the push, the answer to the pull request lost", ALL, `${BY_ADDRESS}\n${MAKE}`, `${NO}\n${LOST}`], ["git's no to the push, the pull request's output thrown away", ALL, `${BY_ADDRESS}; ${QUIET}`, NO_NAME, true],
  ['cut off behind a line of a hook of this side', ALL, BY_ADDRESS, 'Exit code 143\nCommand timed out after 2m 0s\nerror: src refspec other does not match any'],
  ['two addresses, one took it with no word', ONE, 'git push -q origin feat-typo', "Exit code 1\nTo https://example.com/mirror.git\n ! [rejected]        feat-typo -> feat-typo (fetch first)"],
  // git's line: not whole; the name up to date beside it; its pull request beside it; an answer with no text.
  ['a line that only begins as git\'s', ONE, P, `Exit code 1\n${NO_NAME} of them`], ['and then up to date', ONE, P, `${NO_NAME}\nEverything up-to-date`, true], ['and its pull request', ONE, P, `${NO_NAME}\nhttps://github.com/acme/app/pull/7`, true], ['an answer that cannot be read', ONE, P, [{ type: 'image' }]],
  // The name shown on GitHub beside git's line: sent by a script, in a list, by a fetch.
  ['and then its arrow', ONE, `${P}; bash send.sh`, `${NO_NAME}\n${LANDED.replace('feat-typo ->', 'HEAD ->')}`, true], ['and then in a list', ONE, `${P}; git ls-remote origin`, `${NO_NAME}\n${A}\trefs/heads/feat-typo`, true], ['and then a fetch brings it', ONE, `${P}; git fetch origin feat-typo`, `${NO_NAME}\n * [new branch]      feat-typo -> origin/feat-typo`, true],
  // The one push of a call: another name here; again under another name; a pull request beside it; a name on its next line.
  ['sent from another name', ONE, 'git push origin feat-x:feat-typo', NO], ['sent again from another name', ONE, `${P}; git push origin HEAD:feat-typo`, NO], ['a pull request beside it', ONE, `${P}; ${QUIET}`, NO_NAME, true], ['a name on the next line', ONE, 'git push origin \\\nfeat-typo', NO],
  // A new pull request: GitHub's own no; before a push by address; behind git's no by address with &&; with no answer.
  ["GitHub's own no", ALL, MAKE, 'pull request create failed: GraphQL: No commits between main and feat-typo (createPullRequest)'], ['before a push by address', ALL, `${MAKE}; ${BY_ADDRESS}`, NO], ["behind git's no, joined", ALL, `${BY_ADDRESS} && ${MAKE}`, NO], ['with no answer', ALL, MAKE, undefined],
  // By address: git's own no; before the same by name; over ssh; its answer not there.
  ["by address, git's no", ALL, BY_ADDRESS, NO], ['by address and then by name', ALL, `${BY_ADDRESS}; ${P}`, NO], ['over ssh', ALL, 'git push ssh://git@github.com/acme/app.git feat-typo', NO], ['by address, no answer', ALL, BY_ADDRESS, undefined],
  // Words that were on the list: no host; gh's own; another check; the app.
  ['no host, by address', ALL, BY_ADDRESS, ANSWERS['no host'][0]], ['no host, gh', ALL, MAKE, 'error connecting to api.github.com'], ['another check, by address', ALL, BY_ADDRESS, 'PreToolUse:Bash hook error: not now'], ['the app, by address', ALL, BY_ADDRESS, 'The server-side auto mode classifier gave no verdict'],
];
test('red-first (#1807 row 227): no answer but git\'s own no to that name frees a chat', t => {
  const gets = ([, options, command, text, good]) => { const [w, first] = sentWith(t, options, command); if (text !== undefined) answered(w, 'c1', text, good); return first === 'passes' ? nextGets(w) : first; };
  assert.deepEqual(HELD_STILL.filter(row => !['H', '.'].includes(gets(row))).map(([name]) => name), []);
  assert.equal(gets(['', ONE, P, NO]), '+');
  assert.equal(require('../scripts/toolkit-transcript-tail.cjs').notSent(path.join(scratch(t), 'none.jsonl'), { call: 'c1', branch: 'feat-typo' }), false);
  assert.equal(gets(['', ALL, `${P} && ${MAKE}`, NO]), '+');
});

test('the refusal behind a push the chat itself sent to the background names the hour it counts as running', t => {
  const word = background => { const w = logged(t); w.send(PUSH('HEAD:feat-typo'), { id: 'c1', background }); w.behind('c1'); return w.chat.call({ ...bash(PUSH('feat-b')), tool_use_id: 'c2' }).deny; };
  assert.match(word(true), /send this one again \(an hour after it was sent, where no notice of its end came\)\. If it took/);
  assert.match(word(false), /send this one again\. If it took/);
});

// #1807 row 219 (toolkit-gate-brief.cjs): a `Job:` line is passed over only where the page reader is sure that it is quoted. In a
// brief the careful answer is to read it: nobody is asked, and a line passed over is a check not made (PR 2514 G2 M1).
test('red-first and break list (#1807 row 219): a Job line that is quoted for certain is no job, and every other one is the brief\'s own', t => {
  const Module = require('node:module');
  const { briefFields, givesJob } = require('../scripts/toolkit-gate-brief.cjs');
  const read = text => briefFields(text.split(/\r?\n/)), job = text => read(text).job;
  const F = '```', QUOTED = {
    'plain: a template in a code block': `${F}\nJob: PR 5\n${F}`,
    'in a block of tildes with a language': '~~~text\nJob: PR 5\n~~~',
    'a block in a longer block': `${F}${F}md\n${F}\n${F}\nJob: PR 5\n${F}${F}`,
    'behind a block closed with a word': `${F}\nold brief\n  ${F} end\nJob: PR 5\n${F}`,
    'a second block behind a closed one': `${F}\na\n${F}\nand\n${F}\nJob: PR 5\n${F}`,
    'a block under a bullet': `- ${F}\n  Job: PR 5\n  ${F}`,
    'set in by four blanks': 'The old one:\n\n    Job: PR 5',
    'set in by a tab': 'The old one:\n\n\tJob: PR 5',
    'in a comment': '<!--\nJob: PR 5\n-->',
    'two of them': `${F}\nJob: PR 5\n${F}\n\n<!--\nJob: PR 6\n-->`,
  };
  for (const [name, text] of Object.entries(QUOTED)) {
    assert.deepEqual([job(text), read(text).quoted], [null, ['Job']], name);
    assert.equal(givesJob(text), false, `${name}: gives no work`);
    for (const [both, over] of [[`${text}\n\nJob: PR 9`, ['Job']], [`Job: PR 9\n${text}`, []]]) assert.deepEqual([job(both), read(both).quoted], ['PR 9', over], `${name}: beside the brief's own line`);
  }
  // A block that never ends takes the rest of the page with it, as GitHub draws it.
  assert.equal(job(`${F}\nold brief\n  ${F} end\nJob: PR 5`), null);
  const OWN = {
    plain: 'Job: PR 5', bulleted: '- Job: PR 5', bold: '**Job:** PR 5', 'both, set in': '  * **Job:** PR 5', 'Windows line ends': 'Gate: G1\r\nJob: PR 5\r\nFirst turn: READY',
    'in a message': '<cross-session-message from="x">\nJob: PR 5\n</cross-session-message>', 'in a relay': relay('Review.\nGate: G2\nJob: PR 5'),
    'ticks in front': `Run ${F}x${F} first.\nJob: PR 5`, 'a comment named in ticks in front': 'Keep `<!-- x:y -->` as it is.\nGate: G2\nJob: PR 5', 'its start alone in ticks': 'Keep `<!--` as it is.\nJob: PR 5',
    'a document type in ticks': 'It opens with `<!DOCTYPE html>`.\nJob: PR 5', 'a footnote\'s label in ticks': 'As `[^1]:` says.\nJob: PR 5', 'a comment that ends, in front': '<!-- note -->\nJob: PR 5', 'a comment behind it': 'Job: PR 5\n<!-- note -->',
    'a closed block in front': `${F}\nx\n${F} end\n${F}\n\nJob: PR 5`, 'a block in a list, its end set in further': `- ${F}\n  x\n    ${F}\n\nJob: PR 5`, 'a note of the app in front': '<system-reminder>\nKeep `<!-- x -->`.\n</system-reminder>\n\nJob: PR 5',
    'right below a quote': '> the owner said yes\nJob: PR 5', 'a comment opened in a line and never ended, which GitHub draws as text': 'Build it. <!-- old:\nJob: PR 5', 'a comment on a line of its own, never ended': '<!-- old\nJob: PR 5',
    'a line cut by a lone return in front': 'one\rJob: PR 6\nJob: PR 5', 'a second one behind it': 'Job: PR 5\nJob: PR 6', 'nested deeper than the page reader goes': `${'> '.repeat(70)}x\n\nJob: PR 5`,
  };
  assert.deepEqual(Object.entries(OWN).filter(([, text]) => job(text) !== 'PR 5' || !givesJob(text)).map(([name, text]) => `${name}: ${job(text)}`), []);
  // With no page reader every line is the brief's own, as before there was one.
  const load = Module._load;
  for (const fails of [() => { throw Object.assign(new Error('gone'), { code: 'MODULE_NOT_FOUND' }); }, () => ({}), () => ({ readPage() { throw new Error('x'); } }), () => ({ readPage: () => ({}) })]) {
    t.mock.method(Module, '_load', function (request, ...others) { return request.endsWith('github-page.cjs') ? fails() : load.call(this, request, ...others); });
    for (const text of [OWN.plain, OWN['a comment named in ticks in front'], QUOTED['in a comment']]) assert.equal(job(text), 'PR 5', text);
    t.mock.restoreAll();
  }
});

// Nothing is passed over without a word where a check hangs on it: a chat whose brief has only quoted Job lines is told with
// each call that it was not checked against one, and a job on its record still decides.
test('break list (#1807 row 219): a chat whose Job lines are all quoted is told so when its call is tied', t => {
  const F = '```', TOLD = /the first `Job:` line of this chat's brief stands in a code block or a comment, where none counts, so this G\d call was checked against no `Job:` line\./;
  const run = (gate, extra, call) => { const dir = scratch(t), home = path.join(dir, 'home'); fs.mkdirSync(home); const chat = session(t, { gate, extra, folder: checkout(dir), home }); return { first: chat.call(call), again: chat.call(call), home }; };
  for (const [name, gate, extra, call] of [
    ['a verdict', 'G2', `${F}\nJob: PR 1790 at ${A}\n${F}`, comment(B)], ['a push', 'G1', `<!--\nJob: PR new\n-->`, bash('git push origin feat-a')],
    ['a bind', 'G0', `${F}\nJob: plan g0-1700-old\n${F}`, bash(BIND('g0-1790-plan'))], ['two of them', 'G2', `${F}\nJob: PR 1 at ${A}\nJob: PR 2 at ${A}\n${F}`, comment(B)],
  ]) {
    const { first, again } = run(gate, extra, call);
    assert.deepEqual([first.deny, again.deny], [null, null], name);
    assert.match(said(first.notes), TOLD, name);
    assert.deepEqual(again.notes, first.notes, `${name}: said with each call that goes through`);
  }
  const own = `Keep \`<!-- x -->\` as it is.\nJob: PR 1790 at ${A}`;
  assert.match(String(run('G2', own, comment(B)).first.deny), /brief says `Job: PR 1790 at a{40}`, but this verdict is for head b{7}/, 'its own line behind a named comment is checked');
  assert.match(String(run('G2', `${F}\nJob: PR 1790 at ${B}\n${F}\n${own}`, comment(B)).first.deny), /brief says `Job: PR 1790 at a{40}`/, 'and beside a quoted one');
  assert.deepEqual(run('G2', own, comment(A)).first, { deny: null, notes: [] });
  assert.deepEqual(run('G2', 'No job yet.', comment(A)).first, { deny: null, notes: [] }, 'a brief with no such line is told nothing');
});

// The whole family of it (PR 2514 G2 round 2, H1): the chat's own order in each form, beside no other Job line, one that names no
// job or an older order, above or below, in each way a chat is opened, for each gate. The one rule: no cell where a call is checked
// less than against the brief's first Job line, or against another line, and nothing is said; and what is said is so.
test('red-first (#1807 row 219): wherever an order is passed over as quoted, the chat is told what its call was checked against', t => {
  const F = '```', dir = scratch(t), folder = checkout(dir);
  const JOBS = { G2: [`PR 1790 at ${A}`, `PR 1700 at ${C}`], G0: ['plan g0-1790-own', 'plan g0-1700-old'], G1: ['PR 1790', 'PR 1700'] };
  const order = (gate, old) => `Gate: ${gate}\n${BRIEF[gate].split('\n')[2]}\nAssignment: ${gate.toLowerCase()}-${old ? '1700-older' : '1790-given'}\nJob: ${JOBS[gate][old ? 1 : 0]}`;
  const each = (text, mark) => text.split('\n').map(line => mark + line).join('\n');
  const FORMS = { plain: text => text, 'set in': text => each(text, '    '), 'in a code block': text => `${F}\n${text}\n${F}`, 'in a comment': text => `<!--\n${text}\n-->`, 'behind >': text => each(text, '> '), 'behind a block that is never closed': text => `${F}\nnpm test\n\n${text}` };
  const QUOTED = ['set in', 'in a code block', 'in a comment', 'behind a block that is never closed'];
  const BESIDE = { nothing: null, 'no job above': ['above', 'Job: review it with care.'], 'no job below': ['below', 'Job: review it with care.'], 'an older one above': ['above', null], 'an older one below': ['below', null] };
  const OPENED = { relay, side: text => `Background (from the session that started this one):\nThis is the repository acme/app.\n\nTask:\n${text}`, plain: text => text };
  // Each call a gate makes, by the line it is for; the one a call is checked against is the one that alone lets it pass.
  const CALLS = {
    G2: { own: comment(A), older: comment(C) }, G1: { push: bash('git push origin feat-a') },
    G0: Object.fromEntries(Object.entries({ own: 'g0-1790-own', older: 'g0-1700-old', given: 'g0-1790-given', 'older given': 'g0-1700-older' }).map(([name, plan]) => [name, bash(BIND(plan))])),
  };
  let cells = 0, at = 0;
  const wrong = [];
  for (const gate of ['G2', 'G0', 'G1']) for (const [form, put] of Object.entries(FORMS)) for (const [beside, other] of Object.entries(BESIDE)) for (const [opened, open] of Object.entries(OPENED)) {
    cells += 1;
    const more = other && (other[1] ?? order(gate, true)), own = put(order(gate));
    const text = `Your order:\n\n${[other?.[0] === 'above' && more, own, other?.[0] === 'below' && more].filter(Boolean).join('\n\nAnd this:\n\n')}`;
    const ask = call => {
      at += 1;
      const home = path.join(dir, `home-${at}`), file = path.join(dir, `chat-${at}.jsonl`), id = `local_${at}`, notes = [];
      fs.writeFileSync(file, [{ type: 'user', message: { role: 'user', content: open(text) } }, { type: 'assistant', message: { model: 'claude-opus-5-6' }, effort: EFFORT[gate] }].map(row => JSON.stringify(row)).join('\n') + '\n');
      const deny = route.preToolUse({ session_id: `cli-${id}`, transcript_path: file, cwd: folder, effort: { level: EFFORT[gate] }, ...call }, { environment: { CLAUDE_CODE_HOST_SESSION_ID: id }, registry, notes, gateChats: new chats.GateChats({ directory: home, now: () => NOW }) });
      return { deny, word: deny || (notes.length ? said(notes) : '') };
    };
    // The order is passed over where it stands first; with no other gate line outside a quote, the chat is no gate chat.
    const over = QUOTED.includes(form) && !(other?.[0] === 'above' && !other[1]), open_ = form === 'behind a block that is never closed', lost = over && (open_ || !other || Boolean(other[1]));
    // A chat with no gate line is no review chat, and stamps its verdict so.
    const line = name => new RegExp(`^[ \\t]*${name}: (.*)$`, 'm').exec(text)?.[1] ?? null, stamped = call => (line('Gate') && !lost ? call : JSON.parse(JSON.stringify(call).replace(/Route: host-verified [^\\]*/, 'Route: UNVERIFIED')));
    const answers = Object.entries(CALLS[gate]).map(([name, call]) => [name, ask(stamped(call))]), passed = answers.filter(([, answer]) => !answer.deny).map(([name]) => name);
    const checked = passed.length === answers.length ? 'none' : passed.join(' and ');
    // What main checks: the first Job line that stands in the brief, quoted or not; a G0 whose line names none goes by its Assignment.
    const first = JOBS[gate].indexOf(line('Job'));
    const main = gate === 'G1' || !line('Gate') ? 'none' : ['own', 'older'][first] ?? (gate === 'G2' ? 'none' : line('Assignment') === 'g0-1790-given' ? 'given' : 'older given');
    const stands = { own: JOBS[gate][0], older: JOBS[gate][1] }[checked];
    const right = !over ? main : lost || gate === 'G1' ? 'none' : 'older';
    const top = other?.[0] === 'above' ? '`Gate:`, `Route:` and `Assignment:`' : '`Gate:`, `Route:`, `Assignment:` and `Job:`', where = 'of this chat\'s brief stand in a code block or a comment, where none counts';
    const words = lost ? [`the first ${top} lines ${where}, so this chat is no gate chat and its call was checked against no gate.`]
      : [`the first \`Gate:\`, \`Route:\` and \`Assignment:\` lines ${where}, so this ${gate} call was checked without what stands there.`, `the first \`Job:\` line of this chat's brief stands in a code block or a comment, where none counts, so this ${gate} call was checked against ${stands ? `\`Job: ${stands}\` instead` : 'no `Job:` line'}.`];
    const silent = answers.filter(([, answer]) => over !== (words.every(word => answer.word.includes(word)) || (!over && answer.word.includes('where none counts')))).map(([name]) => name);
    if (checked !== right || (checked !== main && !over) || silent.length) wrong.push(`${gate}, ${form}, ${beside}, ${opened}: main checks ${main}, here ${checked}, should be ${right}; the word is ${over ? 'missing' : 'said for nothing'} at: ${silent.join(', ') || '-'}`);
  }
  assert.equal(cells, 270);
  assert.equal(wrong.length, 0, `${wrong.length} of ${cells} cells:\n${wrong.join('\n')}`);
});

test('break list (#1807 row 219): what a chat is told of an order that was passed over', t => {
  const Module = require('node:module'), F = '```', own = `Job: PR 1790 at ${A}`, old = `Job: PR 1700 at ${C}`, quoted = `${F}\n${own}\n${F}`;
  const { briefFields } = require('../scripts/toolkit-gate-brief.cjs');
  const start = (gate, extra) => { const dir = scratch(t), home = path.join(dir, 'home'); fs.mkdirSync(home); return session(t, { gate, extra, folder: checkout(dir), home }); };
  const INSTEAD = /checked against `Job: PR 1700 at c{40}` instead\./, NONE = /checked against no `Job:` line\./, PASSED = /first `Job:` line of this chat's brief/;
  // The mark, by the lines of the brief.
  const marked = text => briefFields(text.split(/\r?\n/)).quoted.includes('Job');
  for (const [name, text, want] of [
    ['plain', quoted, true], ['a second one behind it', `${quoted}\n${old}`, true], ['a second one in an open block', `${quoted}\n${F}\n${old}`, true], ['a second quoted one behind the own', `${own}\n${F}\n${old}\n${F}`, false],
    ['a line of words in front', `Job: see below.\n${quoted}`, false], ['no Job line', `${F}\nx\n${F}`, false], ['a name that only holds the word', `${F}\nMy Job: PR 5\n${F}\n${own}`, false],
  ]) assert.equal(marked(text), want, name);
  // A lone return is no line end here and is one to the page reader: read as it stands, the lines behind it go by another line's answer.
  assert.deepEqual([briefFields(['a\rb\rc', F, 'old', F, own]).job, marked(`a\rb\rc\n${F}\nold\n${F}\n${own}`)], [own.slice(5), false], 'two lone returns in front');
  // Which line is named: the one that was checked, and none where the line outside gives nothing to check.
  for (const [name, gate, extra, call, want] of [
    ['plain', 'G2', quoted, comment(B), NONE], ['an older one behind it', 'G2', `${quoted}\n${old}`, comment(C), INSTEAD], ['a pull request with no commit', 'G2', `${quoted}\nJob: PR 1700`, comment(B), NONE], ['a parked review', 'G2', `${quoted}\nJob: review next`, comment(B), NONE],
    ['a planner whose other line is a review\'s', 'G0', `${quoted}\n${old}`, bash(BIND('g0-1790-plan')), NONE], ['a parked planner', 'G0', `${quoted}\nJob: plan next`, bash(BIND('g0-1800-x')), NONE], ['a builder', 'G1', `${quoted}\nJob: PR 1700`, bash('git push origin feat-a'), NONE], ['a builder whose other line is a plan\'s', 'G1', `${quoted}\nJob: plan g0-1700-old`, bash('git push origin feat-a'), NONE],
  ]) {
    const chat = start(gate, extra), first = chat.call(call);
    assert.equal(first.deny, null, name);
    assert.match(said(first.notes), want, name);
    assert.deepEqual(chat.call(call).notes, first.notes, `${name}: said with each call that goes through`);
  }
  // A refusal by the line outside says so itself, as no note goes with one; the right call behind it is told too, and a second verdict is not.
  const older = start('G2', `${quoted}\n${old}`);
  assert.match(String(older.call(comment(A)).deny), /brief says `Job: PR 1700 at c{40}`, but this verdict is for head a{7}.* Also, the first `Job:` line .* instead\.$/);
  assert.match(said(older.call(comment(C)).notes), INSTEAD);
  assert.doesNotMatch(String(older.call(comment(A)).deny), PASSED, 'it already gave its verdict');
  assert.doesNotMatch(String(start('G2', own).call(comment(B)).deny), PASSED, 'its own line');
  // A bind that did not take leaves the next call open, and it is told again.
  const parked = start('G0', `${quoted}\nJob: plan next`); parked.refused = true;
  for (const plan of ['g0-1800-typo', 'g0-1800-x']) assert.match(said(parked.call(bash(BIND(plan))).notes), NONE, plan);
  // A job that only its record has is what the call is checked against, and is the one named.
  const kept = start('G0', quoted), hash = chats.chatHash(kept.id);
  kept.store.write({ schema: 'toolkit.gate-chat.v1', hash, id: kept.id, gate: 'G0', state: 'open', job: 'plan g0-1700-old', tie: null });
  assert.match(String(kept.call(bash(BIND('g0-1790-plan'))).deny), /is for plan g0-1700-old, .* checked against `Job: plan g0-1700-old` instead\.$/);
  // With no page reader the quoted line is the brief's own, as on main; with a record that cannot be read the call is said to be unchecked.
  const load = Module._load;
  t.mock.method(Module, '_load', function (request, ...others) { if (request.endsWith('github-page.cjs')) throw new Error('gone'); return load.call(this, request, ...others); });
  assert.equal(marked(quoted), false);
  assert.match(String(start('G2', `${quoted}\n${old}`).call(comment(C)).deny), /brief says `Job: PR 1790 at a{40}`/);
  t.mock.restoreAll();
  const unread = start('G1', quoted);
  fs.mkdirSync(unread.store.folder, { recursive: true });
  fs.writeFileSync(unread.store.fileOf(chats.chatHash(unread.id)), '{ not json');
  assert.match(said(unread.call(bash('git push origin feat-a')).notes), /could not be read .*let through unchecked/);
});

// A word about a check that was not made goes with each call let through, whatever came before it (PR 2514 G2 round 3, H2): no
// cell passes without it. `main` is what the repository's main branch answers to the same call.
test('red-first (#1807 row 219): a call let through for a chat whose order was passed over always carries the word', t => {
  const F = '```', words = 'Job: review it with care.';
  const GATE = {
    G2: { own: `Job: PR 1790 at ${A}`, old: `Job: PR 1700 at ${C}`, call: old => comment(old ? C : B), stamp: call => JSON.parse(JSON.stringify(call).replace('/xhigh pin', '/high pin')), main: 'refused' },
    G0: { own: 'Job: plan g0-1790-own', old: 'Job: plan g0-1700-old', call: old => bash(SAVE(old ? 'g0-1700-old' : 'g0-1790-plan')), stamp: call => ({ ...call, effort: { level: 'low' } }), main: 'refused' },
    G1: { own: 'Job: PR 1790', old: 'Job: PR 1700', call: () => bash('git push origin feat-a'), stamp: call => ({ ...call, effort: { level: 'low' } }), main: 'passes' },
  };
  const BESIDE = { 'the order alone': () => '', 'a line of words below it': () => `\n${words}`, 'an older order below it': ({ old }) => `\n${old}` };
  // Each course up to the call, and whether the tie is on record by then. A call another check refused loses its note with the answer.
  const COURSE = {
    'nothing before': () => {}, 'a try that another check refused': (chat, call) => { assert.equal(chat.call(call).deny, null); }, 'a try refused for its stamp': (chat, call, { stamp }) => { assert.match(String(chat.call(stamp(call)).deny), /gate route check/); },
    'the same call let through': (chat, call) => { assert.equal(chat.call(call).deny, null); assert.equal(chat.call(call).deny, null); }, 'a tie that cannot be saved': chat => { chat.store.write = () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); }; },
  };
  const wrong = [], cells = { refused: 0, passes: 0 };
  for (const [gate, given] of Object.entries(GATE)) for (const [beside, more] of Object.entries(BESIDE)) for (const [course, before] of Object.entries(COURSE)) {
    cells[given.main] += 1;
    const dir = scratch(t), home = path.join(dir, 'home'); fs.mkdirSync(home);
    const chat = session(t, { gate, extra: `${F}\n${given.own}\n${F}${more(given)}`, folder: checkout(dir), home }), older = beside.startsWith('an older'), call = given.call(older);
    before(chat, call, given);
    const { deny, notes } = chat.call(call), text = notes.length ? said(notes) : '';
    const word = `so this ${gate} call was checked against ${older && gate !== 'G1' ? `\`${given.old}\` instead` : 'no `Job:` line'}.`;
    if (deny || text.split(word).length !== 2) wrong.push(`${gate}, ${beside}, ${course}: ${deny || text || 'passes with no word'}`);
  }
  assert.deepEqual(cells, { refused: 30, passes: 15 });
  assert.deepEqual(wrong, [], `${wrong.length} of 45 cells`);
});

test('break list (#1807 row 219): the one way out of a judged call, and what goes with it', t => {
  const F = '```', own = `Job: PR 1790 at ${A}`, old = `Job: PR 1700 at ${C}`, quoted = `${F}\n${own}\n${F}`, WORD = /first `Job:` line of this chat's brief/;
  const start = (gate, extra) => { const dir = scratch(t), home = path.join(dir, 'home'); fs.mkdirSync(home); return session(t, { gate, extra, folder: checkout(dir), home }); };
  const tied = (chat, gate, tie, more = {}) => { chat.store.write({ schema: 'toolkit.gate-chat.v1', hash: chats.chatHash(chat.id), id: chat.id, gate, state: gate === 'G2' ? 'done' : 'open', job: null, tie, ...more }); return chat; };
  // The line named is the one the call was held to: a tie made by another line, as an older Toolkit left it, is held to no line.
  assert.match(said(tied(start('G2', `${quoted}\n${old}`), 'G2', { head: A }).call(comment(A)).notes), /checked against no `Job:` line\./, 'a tie of the quoted order');
  assert.match(said(tied(start('G2', `${quoted}\n${old}`), 'G2', { head: C }).call(comment(C)).notes), /checked against `Job: PR 1700 at c{40}` instead\./, 'a tie of the line outside');
  // A second job is refused as before, in its own words alone; so is a chat that lost its job.
  for (const [name, chat, head, want] of [
    ['another head', tied(start('G2', quoted), 'G2', { head: A }), B, /already gave its verdict for head aaaaaaa/],
    ['the quoted head, the tie on the older one', tied(start('G2', `${quoted}\n${old}`), 'G2', { head: C }), A, /already gave its verdict for head ccccccc/],
    ['marked lost', tied(start('G2', quoted), 'G2', { head: B }, { state: 'lost', lost_reason: 'gone' }), B, /marked lost \(gone\)/],
  ]) { const deny = String(chat.call(comment(head)).deny); assert.match(deny, want, name); assert.doesNotMatch(deny, WORD, name); }
  const held = start('G1', `${F}\nJob: PR 1790\n${F}`);
  held.store.write({ schema: 'toolkit.gate-chat.v1', hash: chats.chatHash('local_other'), id: 'local_other', gate: 'G1', state: 'open', job: null, tie: { repo: 'github.com/acme/app', branch: 'feat-a' } });
  assert.match(String(held.call(bash('git push origin feat-a')).deny), /local_other on this computer already holds branch feat-a/, 'a branch another builder holds');
  const post = head => `gh pr comment 1790 --repo acme/app --body '${verdict(head)}'`;
  for (const chat of [start('G2', quoted), tied(start('G2', quoted), 'G2', { head: B })]) assert.match(String(chat.call(bash(`${post(B)} && ${post(C)}`)).deny), /One G2 chat does one job/, 'a second verdict behind the first');
  // A record that cannot be read: a verdict is refused, and anything else says itself that nothing was checked.
  for (const [gate, call, refused] of [['G2', comment(B), true], ['G0', bash(SAVE('g0-1790-plan')), false], ['G1', bash('git push origin feat-a'), false]]) {
    const chat = start(gate, quoted); fs.mkdirSync(chat.store.folder, { recursive: true }); fs.writeFileSync(chat.store.fileOf(chats.chatHash(chat.id)), '{');
    const { deny, notes } = chat.call(call);
    assert.match(refused ? String(deny) : said(notes), refused ? /may be its second is refused/ : /let through unchecked/, `${gate}: a broken record`);
  }
  // A builder's first push of a new branch that did not take is judged anew, and told anew.
  const fresh = start('G1', `${F}\nJob: PR 1790\n${F}`);
  for (const branch of ['feat-typo', 'feat-new']) assert.match(said(fresh.call(bash(`git push origin HEAD:${branch}`)).notes), WORD, branch);
  // A record that could not be refreshed, or written, is said beside the word; an order of the chat's own brings no word, however often.
  const stale = tied(start('G1', `${F}\nJob: PR 1790\n${F}`), 'G1', { repo: 'github.com/acme/app', branch: 'feat-a' }); stale.call(bash('git push origin feat-a'));
  const kept = stale.store.read(chats.chatHash(stale.id)).record; fs.writeFileSync(stale.store.fileOf(kept.hash), JSON.stringify({ ...kept, changed_at: '2026-12-01T00:00:00.000Z' }));
  stale.store.write = () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); };
  const both = said(stale.call(bash('git push origin feat-a')).notes);
  assert.match(both, /could not be refreshed \(ENOSPC\)/); assert.match(both, WORD);
  const plain = start('G2', own); for (let turn = 0; turn < 3; turn += 1) assert.deepEqual(plain.call(comment(A)), { deny: null, notes: [] }, 'its own order');
});

test('a job has one chat; lost frees it for exactly one successor', t => {
  const dir = scratch(t);
  const repo = checkout(dir);
  const home = path.join(dir, 'home');
  const store = new chats.GateChats({ directory: home, now: () => NOW });
  const push = { kind: 'push', folder: repo, remote: 'origin', destinations: ['feat-a'], all: false };
  const judge = id => store.judge({ chat: { id, gate: 'G1', job: null }, effects: [push] });
  assert.equal(judge('local_first').deny, undefined, 'the first builder ties');
  assert.match(String(judge('local_second').deny), /G1 chat local_first on this computer already holds branch feat-a .* lost --chat local_first --reason/);
  const lines = [];
  assert.equal(chats.main(['lost', '--chat', 'local_first', '--reason', 'app shows it stopped'], { directory: home, now: () => NOW, write: text => lines.push(text), error: text => lines.push(text) }), 0, lines.join(''));
  assert.equal(judge('local_second').deny, undefined, 'one successor after the loss');
  assert.equal(store.find('local_second')[0].successor_of, chats.chatHash('local_first'));
  assert.match(String(judge('local_third').deny), /local_second on this computer already holds/, 'a second successor needs the first marked lost too');
  assert.match(String(judge('local_first').deny), /marked lost \(app shows it stopped\)/, 'the lost chat itself is refused');
  // A G2 head is never a shared job: two review chats may each review the same head once.
  const verdict = id => store.judge({ chat: { id, gate: 'G2', job: null }, effects: [{ kind: 'verdict', head: A }] });
  assert.equal(verdict('local_g2a').deny, undefined);
  assert.equal(verdict('local_g2b').deny, undefined);
});

test('a broken record: the G2 verdict check refuses, everything else passes with a note', t => {
  const dir = scratch(t);
  const repo = checkout(dir);
  const home = path.join(dir, 'home');
  const store = new chats.GateChats({ directory: home, now: () => NOW });
  fs.mkdirSync(store.folder, { recursive: true });
  for (const id of ['local_g2', 'local_g1']) fs.writeFileSync(store.fileOf(chats.chatHash(id)), '{ not json');
  const g2 = store.judge({ chat: { id: 'local_g2', gate: 'G2', job: null }, effects: [{ kind: 'verdict', head: B }] });
  assert.match(String(g2.deny), /exists but cannot be read \(format\), so a verdict that may be its second is refused/);
  const g1 = store.judge({ chat: { id: 'local_g1', gate: 'G1', job: null }, effects: [{ kind: 'push', folder: repo, remote: 'origin', destinations: ['feat-b'], all: false }] });
  assert.equal(g1.deny, undefined);
  assert.match(said(g1.notes), /could not be read \(format\).*let through unchecked\. Check yourself that the call was for this chat's own job/);
  // The folder itself unreadable (a file where the folder should be): G1 and G2 both pass with a note.
  const blocked = path.join(dir, 'blocked');
  fs.mkdirSync(blocked);
  fs.writeFileSync(path.join(blocked, 'gate-chats'), 'not a folder');
  const other = new chats.GateChats({ directory: blocked, now: () => NOW });
  for (const [gate, effect] of [['G2', { kind: 'verdict', head: B }], ['G1', { kind: 'push', folder: repo, remote: 'origin', destinations: ['feat-b'], all: false }]]) {
    const result = other.judge({ chat: { id: 'local_x', gate, job: null }, effects: [effect] });
    assert.equal(result.deny, undefined, gate);
    assert.match(said(result.notes), /could not be (read|saved)/, gate);
  }
  // A record that cannot be saved: the call passes with a note.
  const readOnly = new chats.GateChats({ directory: path.join(dir, 'ro'), now: () => NOW });
  readOnly.write = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
  const saved = readOnly.judge({ chat: { id: 'local_y', gate: 'G1', job: null }, effects: [{ kind: 'push', folder: repo, remote: 'origin', destinations: ['feat-a'], all: false }] });
  assert.equal(saved.deny, undefined);
  assert.match(said(saved.notes), /could not be saved \(EACCES\)/);
});

// R-1 to R-9 and R-19 through Claude Code's reading of real tool calls, in a governed repository, a
// repository with governance turned off and a plain folder with no remote and no store: the same
// decisions in each (the core reads no governance, programme record or store).
for (const governance of ['enabled', 'disabled', 'none']) {
  test(`gate chats through the route check, governance ${governance}`, t => {
    const dir = scratch(t);
    const origin = governance === 'none' ? null : 'https://github.com/acme/app.git';
    const work = checkout(dir, { governance, origin });
    const home = path.join(dir, 'home');
    fs.mkdirSync(home);
    const run = (gate, extra) => session(t, { gate, extra, folder: work, home });

    // R-1, R-2: a second verdict for another head is refused; the same head again passes.
    const g2 = run('G2');
    assert.equal(g2.call(comment(A)).deny, null, 'R-1 first verdict');
    assert.equal(g2.call(comment(A)).deny, null, 'R-2 same head again');
    assert.match(String(g2.call(comment(B, 1791)).deny), /^Toolkit gate chat check: this review chat already gave its verdict for head aaaaaaa/, 'R-1 second head');
    assert.match(String(g2.call(bash(`gh pr comment 1790 --body "Toolkit-G2: PASS ${C} tier=RISKY\nRoute: host-verified opus-5.6/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0"`)).deny), /already gave its verdict/, 'R-1 by gh pr comment');
    // R-3: the brief's Job head decides the first verdict.
    assert.match(String(run('G2', `Job: PR 1790 at ${B}`).call(comment(A)).deny), /brief says `Job: PR 1790 at b{40}`/, 'R-3');
    assert.equal(run('G2', `Job: PR 1790 at ${A}`).call(comment(A)).deny, null, 'R-3 matching head');

    // R-4, R-5: one branch per builder; other repositories pass.
    const g1 = run('G1');
    assert.equal(g1.call(bash('git push origin feat-a')).deny, null, 'R-4 first push');
    assert.equal(g1.call(bash('git push -u origin HEAD')).deny, null, 'R-4 HEAD is feat-a');
    assert.match(String(g1.call(bash('git push origin feat-b')).deny), /this builder chat builds branch feat-a/, 'R-4 second branch');
    assert.match(String(g1.call(bash('git status && git push origin feat-a:feat-b')).deny), /feat-b/, 'R-4 renamed destination');
    assert.match(String(g1.call({ tool_name: 'PowerShell', tool_input: { command: `git -C '${work}' push origin feat-b` } }).deny), /builds branch feat-a/, 'R-4 PowerShell');
    assert.equal(g1.call(bash('git push https://github.com/acme/TRANSPORT-app.git evidence-branch')).deny, null, 'R-4 another repository');
    assert.equal(g1.call(bash('git push store evidence-branch')).deny, null, 'R-4 the store remote');
    assert.match(String(g1.call(bash(`gh pr create --head feat-b --title next ${G1_BODY}`)).deny), /next pull request \(here feat-b\)/, 'R-5');
    // PR 2072 G2 L2 (#1005): `gh pr new` is gh's alias of `gh pr create`; it was read as no effect.
    assert.match(String(g1.call(bash(`gh pr new --head feat-b --title next ${G1_BODY}`)).deny), /next pull request \(here feat-b\)/, 'R-5 gh pr new');
    assert.equal(g1.call(bash(`gh pr create --head feat-a --title x ${G1_BODY}`)).deny, null, 'R-5 own branch');
    assert.equal(g1.call(bash(`gh pr create -R acme/other --head feat-b --title x ${G1_BODY}`)).deny, null, 'R-5 another repository');

    // R-6, R-7: a planning chat binds and saves under its own plan only.
    const g0 = run('G0');
    assert.equal(g0.call(bash('node skills/github-program-reconciler/scripts/programme.cjs bind --issue 1790 --assignment g0-1790-plan --session s')).deny, null, 'R-6 own plan');
    assert.match(String(g0.call(bash('node skills/github-program-reconciler/scripts/programme.cjs bind --issue 1790 --assignment other-id --session s')).deny), /plans g0-1790-plan/, 'R-6');
    assert.equal(g0.call(bash('node repo/scripts/toolkit-store.cjs save --store ../t --path evidence/g0-1790-plan/PLAN.md --message "plan"')).deny, null, 'R-7 own plan');
    assert.match(String(g0.call(bash('node repo/scripts/toolkit-store.cjs save --store ../t --path evidence/other/PLAN.md --message "plan"')).deny), /plans g0-1790-plan/, 'R-7');
    assert.equal(g0.call(bash('node repo/scripts/toolkit-store.cjs save --store ../t --path state/acme/app/handover/issue-1790.md --message "handover"')).deny, null, 'R-7 handover is not a plan');

    // R-8: reads, quotes and daily commands near the patterns pass, in gate chats and out of them.
    const reads = [
      `grep -rn "Toolkit-G2: PASS ${B}" .`, `cat <<'EOF'\nToolkit-G2: PASS ${B} tier=RISKY\nEOF`, `head -c 200 evidence/g2.md`,
      'git status', 'git log --oneline -3', 'git push --dry-run origin feat-b', 'rg "git push origin feat-b" docs', 'grep -rn "programme.cjs bind --assignment other" .',
      'for f in .claude/*.json; do cat "$f"; done', 'node repo/scripts/toolkit-store.cjs status --store ../t',
    ];
    for (const command of reads) for (const chat of [g2, g1, g0]) assert.equal(chat.call(bash(command)).deny, null, `R-8 ${command}`);
    const plain = path.join(dir, 'plain.jsonl');
    fs.writeFileSync(plain, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'Please look at PR 1790.' } })}\n`);
    const unverified = head => ({ ...comment(head), tool_input: { ...comment(head).tool_input, body: verdict(head).replace(/^Route: .*$/m, 'Route: UNVERIFIED') } });
    for (const payload of [unverified(A), unverified(B), bash('git push origin feat-b'), bash('git push origin feat-c')]) {
      assert.equal(route.preToolUse({ session_id: 'plain', transcript_path: plain, cwd: work, ...payload }, { environment: {}, registry, notes: [], gateChats: new chats.GateChats({ directory: home, now: () => NOW }) }), null, 'R-8 a chat that is no gate');
    }

    // A comment Toolkit cannot read before it runs is refused with the command that can be read, and that runs.
    const unreadable = String(run('G2').call(bash('gh pr comment 1790 --body "$VERDICT"')).deny);
    const STEP = 'gh pr comment <number> --body-file "<absolute path of the file you wrote>"';
    assert.ok(unreadable.endsWith(`Write the text to a file in a call of its own, then run: ${STEP}`), unreadable);
    const written = path.join(dir, 'verdict.md');
    fs.writeFileSync(written, comment(A).tool_input.body);
    assert.equal(run('G2').call(bash(STEP.replace('<number>', '1790').replace('<absolute path of the file you wrote>', written.replaceAll('\\', '/')))).deny, null);

    // R-9: an unreadable record refuses only a G2's possible second verdict.
    const broken = run('G2');
    fs.writeFileSync(broken.store.fileOf(chats.chatHash(broken.id)), '{');
    assert.match(String(broken.call(comment(B)).deny), /exists but cannot be read/, 'R-9 G2');
    const noted = run('G1');
    fs.writeFileSync(noted.store.fileOf(chats.chatHash(noted.id)), '{');
    const result = noted.call(bash('git push origin feat-c'));
    assert.equal(result.deny, null, 'R-9 G1 passes');
    assert.match(said(result.notes), /let through unchecked/, 'R-9 G1 note');

    // No check here read a programme file, binding or store: the record folder is the only thing written.
    assert.deepEqual(fs.readdirSync(home).filter(name => name !== 'programme-sessions'), ['gate-chats']);
  });
}

test('outside the desktop app the chat is keyed by the hook session id', t => {
  const dir = scratch(t);
  const work = checkout(dir);
  const home = path.join(dir, 'home');
  const file = transcript(dir, 'G2');
  const store = new chats.GateChats({ directory: home, now: () => NOW });
  const call = (session_id, payload) => route.preToolUse({ session_id, transcript_path: file, cwd: work, effort: { level: 'xhigh' }, ...payload }, { environment: {}, registry, notes: [], gateChats: store });
  assert.equal(call('cli-one', comment(A)), null);
  assert.match(String(call('cli-one', comment(B))), /already gave its verdict/);
  assert.equal(store.list()[0].id, 'cli-one');
});

test('the command line: show, done and lost', t => {
  const dir = scratch(t);
  const home = path.join(dir, 'home');
  const out = [];
  const run = argv => { out.length = 0; return chats.main(argv, { directory: home, now: () => NOW, write: text => out.push(text), error: text => out.push(text) }); };
  assert.equal(run(['show']), 0);
  assert.match(out.join(''), /No gate chats/);
  const store = new chats.GateChats({ directory: home, now: () => NOW });
  store.judge({ chat: { id: 'local_g2', name: 'g2-1790-r1', gate: 'G2', job: null }, effects: [{ kind: 'verdict', head: A }] });
  assert.equal(run(['show', '--chat', 'g2-1790-r1']), 0);
  assert.match(out.join(''), /G2 {2}done {2}head aaaaaaa .*g2-1790-r1 {2}local_g2/);
  assert.equal(run(['show', '--json']), 0);
  assert.equal(JSON.parse(out.join('')).chats[0].hash, chats.chatHash('local_g2'));
  assert.equal(run(['lost', '--chat', 'local_g2']), 2, 'lost needs a reason');
  assert.equal(run(['lost', '--chat', 'local_g2', '--reason', 'two\nlines']), 2);
  assert.equal(run(['lost', '--chat', 'local_none', '--reason', 'gone']), 1);
  assert.match(out.join(''), /no gate chat on this computer's record matches "local_none"/);
  assert.equal(run(['done', '--chat', chats.chatHash('local_g2')]), 0);
  assert.match(out.join(''), /^Already done/);
  assert.equal(run(['lost', '--chat', 'g2-1790-r1', '--reason', 'app shows it failed']), 0);
  assert.match(out.join(''), /^Marked lost: .*lost: app shows it failed/);
  assert.equal(run(['done', '--chat', 'local_g2']), 0, 'done never revives a lost chat');
  assert.match(out.join(''), /^Already lost/);
  assert.equal(run(['bogus']), 2);
  // Records unchanged for 30 days go at the next write.
  const later = new chats.GateChats({ directory: home, now: () => NOW + 31 * 24 * 60 * 60 * 1000 });
  later.judge({ chat: { id: 'local_new', gate: 'G2', job: null }, effects: [{ kind: 'verdict', head: B }] });
  assert.deepEqual(later.list().map(record => record.id), ['local_new']);
});

test('repository keys read every GitHub form as one repository', () => {
  for (const url of ['https://github.com/Acme/App.git', 'git@github.com:acme/app.git', 'ssh://git@github.com/acme/app', 'https://user@github.com/acme/app/', 'acme/app']) assert.equal(chats.repoKey(url), 'github.com/acme/app', url);
  assert.notEqual(chats.repoKey('https://github.com/acme/TRANSPORT-app.git'), 'github.com/acme/app');
  assert.equal(chats.repoKey(''), null);
});

test('a done chat still holds its job; only lost frees it, for one successor', t => {
  const dir = scratch(t);
  const repo = checkout(dir);
  const home = path.join(dir, 'home');
  const store = new chats.GateChats({ directory: home, now: () => NOW });
  const push = { kind: 'push', folder: repo, remote: 'origin', destinations: ['feat-a'], all: false };
  const judge = id => store.judge({ chat: { id, gate: 'G1', job: null }, effects: [push] }).deny;
  const quiet = { directory: home, now: () => NOW, write: () => {}, error: () => {} };
  assert.equal(judge('local_a'), undefined);
  chats.main(['done', '--chat', 'local_a'], quiet);
  assert.match(String(judge('local_b')), /local_a on this computer already holds/, 'done frees nothing');
  chats.main(['lost', '--chat', 'local_a', '--reason', 'app shows it failed'], quiet);
  assert.equal(judge('local_b'), undefined, 'one successor after lost');
  chats.main(['done', '--chat', 'local_b'], quiet);
  assert.match(String(judge('local_c')), /local_b on this computer already holds/, 'a done successor still holds the job');
});

test('a URL push to the checkout repository default branch never ties', t => {
  const dir = scratch(t);
  const repo = checkout(dir);
  const store = new chats.GateChats({ directory: path.join(dir, 'home'), now: () => NOW });
  const chat = { id: 'local_url', gate: 'G1', job: null };
  assert.equal(store.judge({ chat, effects: [{ kind: 'push', folder: repo, remote: 'https://github.com/acme/app.git', destinations: ['main'], all: false }] }).deny, undefined);
  assert.equal(store.list().length, 0, 'no tie written');
  assert.equal(store.judge({ chat, effects: [{ kind: 'push', folder: repo, remote: 'origin', destinations: ['feat-a'], all: false }] }).deny, undefined);
});

test('a gate chat check that cannot run refuses a G2 verdict and lets a G1 push through with a note', t => {
  const dir = scratch(t);
  const work = checkout(dir);
  const broken = { judge() { throw new Error('module half-written'); } };
  for (const [gate, payload, refused] of [['G2', comment(A), true], ['G1', bash('git push origin feat-a'), false]]) {
    const file = transcript(dir, gate);
    const notes = [];
    const deny = route.preToolUse({ session_id: `cli-${gate}`, transcript_path: file, cwd: work, effort: { level: EFFORT[gate] }, ...payload }, { environment: { CLAUDE_CODE_HOST_SESSION_ID: `local_${gate}` }, registry, notes, gateChats: broken });
    if (refused) assert.match(String(deny), /could not run \(module half-written\), so a verdict that may be this review chat's second is refused/);
    else { assert.equal(deny, null); assert.match(said(notes), /let through unchecked/); }
  }
});

// PR 1967 G2d L4: a G0 or G1 call the check cannot read for its brace expansions (one word of 40 {,}
// groups) is refused when it may bind a plan, save evidence, push or open a pull request. Red before:
// the reader's brace limit fell into the could-not-run path, which let a G0 or G1 call through with a
// note, so a padded bind or save under another job's plan passed.
test('a G0 or G1 call whose brace expansions cannot be read is refused where it may carry a chat effect', t => {
  const dir = scratch(t);
  const work = checkout(dir);
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const pad = ` ${'{,}'.repeat(40)}`;
  for (const gate of ['G0', 'G1']) {
    const run = session(t, { gate, folder: work, home });
    for (const command of [`node skills/github-program-reconciler/scripts/programme.cjs bind --issue 1790 --assignment other-id --session g0${pad}`, `node repo/scripts/toolkit-store.cjs save --store ../store --path evidence/other/PLAN.md --message plan${pad}`]) {
      assert.match(String(run.call(bash(command)).deny), /^Toolkit gate chat check: .*brace expansions/, `${gate} ${command.slice(0, 60)}`);
    }
    // A call with no chat effect is not read, so the same braces pass.
    assert.equal(run.call(bash(`echo hello${pad}`)).deny, null, `${gate} echo`);
  }
});

// PR 2017 G2 L1 (#1005): the check read a call only when its raw text named the script, so a script
// name the shell joins from quotes or escapes (programme."cjs", program'me'.cjs, toolkit-store.c\js)
// skipped it and a planning chat bound or saved under another plan. Red before: each passed.
test('a G0 call that spells its script name is still read for a plan bind or evidence save', t => {
  const dir = scratch(t);
  const work = checkout(dir);
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const g0 = session(t, { gate: 'G0', folder: work, home });
  const bind = 'node skills/github-program-reconciler/scripts/programme.cjs bind --issue 1790 --assignment g0-1790-plan --session s';
  assert.equal(g0.call(bash(bind)).deny, null, 'own plan');
  for (const command of [
    'node skills/github-program-reconciler/scripts/programme."cjs" bind --issue 1790 --assignment other-id --session s',
    "node skills/github-program-reconciler/scripts/program'me'.cjs bind --issue 1790 --assignment other-id --session s",
    'node repo/scripts/toolkit-store."cjs" save --store ../t --path evidence/other/PLAN.md --message plan',
    'node repo/scripts/toolkit-store.c\\js save --store ../t --path evidence/other/PLAN.md --message plan',
  ]) assert.match(String(g0.call(bash(command)).deny), /plans g0-1790-plan/, command);
  // Spelled, padded past the brace limit: the brace refusal reads the same spellings.
  assert.match(String(g0.call(bash(`node repo/scripts/toolkit-store."cjs" save --store ../t --path evidence/other/PLAN.md --message plan ${'{,}'.repeat(40)}`)).deny), /brace expansions/);
  // Its own plan spelled the same way still passes.
  assert.equal(g0.call(bash('node repo/scripts/toolkit-store."cjs" save --store ../t --path evidence/g0-1790-plan/PLAN.md --message plan')).deny, null);
});

// PR 2072 G2 L4 (#1005): the check compared `bind`, `save`, `--assignment` and `--path` as written, and
// the reader keeps a backslash inside a bare word, so `bi\nd` or `--assign\ment`, which bash runs as
// `bind --assignment`, gave no plan effect and a planning chat bound or saved under another plan. Red
// before: each passed. PowerShell keeps the backslash, so there the words stay as written.
test('a G0 call that spells bind, save or their options as the shell joins them is still read', t => {
  const dir = scratch(t);
  const work = checkout(dir);
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const g0 = session(t, { gate: 'G0', folder: work, home });
  assert.equal(g0.call(bash('node skills/github-program-reconciler/scripts/programme.cjs bi\\nd --issue 1790 --assign\\ment g0-1790-plan --session s')).deny, null, 'own plan, spelled');
  for (const command of [
    'node skills/github-program-reconciler/scripts/programme.cjs bi\\nd --issue 1790 --assignment other-id --session s',
    'node skills/github-program-reconciler/scripts/programme.cjs bind --issue 1790 --assign\\ment other-id --session s',
    'node skills/github-program-reconciler/scripts/programme.cjs b"in"d --issue 1790 --assign\\ment=other-id --session s',
    'node repo/scripts/toolkit-store.cjs sa\\ve --store ../t --path evidence/other/PLAN.md --message plan',
    'node repo/scripts/toolkit-store.cjs save --store ../t --pa\\th evidence/other/PLAN.md --message plan',
    'node repo/scripts/toolkit-store.cjs save --store ../t --pa\\th=evidence/other/PLAN.md --message plan',
  ]) assert.match(String(g0.call(bash(command)).deny), /plans g0-1790-plan/, command);
  // Its own plan spelled the same way still passes.
  assert.equal(g0.call(bash('node repo/scripts/toolkit-store.cjs sa\\ve --store ../t --pa\\th evidence/g0-1790-plan/PLAN.md --message plan')).deny, null);
});

// PR 2114 G2 L2 (#1005): the evidence store saves a path written with backslashes, and a folder with no
// last slash, but the check read a plan only from evidence/<plan>/..., so either saved under another plan.
// Red before: each of the first group but evidence/other/ passed.
test('a G0 evidence save names its plan with backslashes or as a folder too', t => {
  const dir = scratch(t);
  const work = checkout(dir);
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const g0 = session(t, { gate: 'G0', folder: work, home });
  const save = (file, tool_name = 'PowerShell') => g0.call({ tool_name, tool_input: { command: `node repo/scripts/toolkit-store.cjs save --store ../t --path ${file} --message plan` } }).deny;
  const { storePath } = require('../scripts/toolkit-store.cjs');
  for (const [file, saved] of [['evidence\\other\\PLAN.md', 'evidence/other/PLAN.md'], ['evidence/other', 'evidence/other'], ['evidence\\other', 'evidence/other'], ['evidence/other/', 'evidence/other'], ['evidence\\other\\', 'evidence/other'], ['evidence/other-v1.2', 'evidence/other-v1.2']]) {
    assert.equal(storePath(file), saved, 'the store takes it');
    for (const [tool, written] of [['PowerShell', file], ['PowerShell', `'${file}'`], ['Bash', `'${file}'`], ['mcp__terminal__run_in_terminal', file]]) {
      assert.match(String(save(written, tool)), /brief is for plan g0-1790-plan, but this call is for plan other/, `${tool}: ${written}`);
    }
  }
  // Its own plan passes in every form, and so does a file that stands in no plan's folder.
  for (const file of ['evidence\\g0-1790-plan\\PLAN.md', 'evidence/g0-1790-plan', 'evidence\\g0-1790-plan\\', 'evidence/notes.md', 'archives\\other\\PLAN.md']) assert.equal(save(file), null, file);
});

// PR 2114 G2 L4 (#1005): no test held these branches. A value spelled as bash joins it, given after a
// space, names the plan bash saves under; PowerShell keeps the backslash, so there the words stay as
// written and name no subcommand or option.
test('a spelled plan value counts in bash, and PowerShell keeps a backslash in a word', t => {
  const read = (command, tool_name = 'Bash') => route.chatEffects({ tool_name, cwd: os.tmpdir(), tool_input: { command } }, null).map(effect => effect.plan);
  assert.ok(read('node repo/scripts/toolkit-store.cjs save --store ../t --path evid\\ence/other/PLAN.md --message plan').includes('other'));
  assert.ok(read('node skills/github-program-reconciler/scripts/programme.cjs bind --issue 5 --assignment g0-oth\\er').includes('g0-other'));
  for (const command of ['node skills/github-program-reconciler/scripts/programme.cjs bi\\nd --issue 5 --assignment other', 'node skills/github-program-reconciler/scripts/programme.cjs bind --issue 5 --assign\\ment other', 'node repo/scripts/toolkit-store.cjs sa\\ve --store ../t --path evidence/other/PLAN.md']) {
    assert.deepEqual(read(command, 'PowerShell'), [], command);
  }
});

// PR 2055 G2 L3 (#1005): the script names were matched in lower case only, so an upper-case name,
// which Windows opens as the same file, skipped the check and a planning chat bound or saved under
// another plan. Red before: each passed.
test('a G0 call that names its script in another letter case is still read for a plan bind or evidence save', t => {
  const dir = scratch(t);
  const work = checkout(dir);
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const g0 = session(t, { gate: 'G0', folder: work, home });
  // Its own plan in upper case passes.
  assert.equal(g0.call(bash('node skills/github-program-reconciler/scripts/PROGRAMME.CJS bind --issue 1790 --assignment g0-1790-plan --session s')).deny, null, 'own plan');
  for (const command of [
    'node skills/github-program-reconciler/scripts/PROGRAMME.CJS bind --issue 1790 --assignment other-id --session s',
    'node skills/github-program-reconciler/scripts/Programme.cjs bind --issue 1790 --assignment other-id --session s',
    'node repo/scripts/Toolkit-Store.cjs save --store ../t --path evidence/other/PLAN.md --message plan',
    'node repo/scripts/TOOLKIT-STORE."CJS" save --store ../t --path evidence/other/PLAN.md --message plan',
  ]) assert.match(String(g0.call(bash(command)).deny), /plans g0-1790-plan/, command);
  // Padded past the brace limit, an upper-case name is still read as a chat effect.
  assert.match(String(g0.call(bash(`node repo/scripts/TOOLKIT-STORE.CJS save --store ../t --path evidence/other/PLAN.md --message plan ${'{,}'.repeat(40)}`)).deny), /brace expansions/);
});

test('a chat at work keeps its record past 30 days; an idle one goes', t => {
  const dir = scratch(t);
  const repo = checkout(dir);
  const home = path.join(dir, 'home');
  let now = NOW;
  const store = new chats.GateChats({ directory: home, now: () => now });
  const DAY = 24 * 60 * 60 * 1000;
  const push = { kind: 'push', folder: repo, remote: 'origin', destinations: ['feat-a'], all: false };
  const judge = (id, gate, effects) => store.judge({ chat: { id, gate, job: null }, effects });
  assert.equal(judge('local_builder', 'G1', [push]).deny, undefined, 'the builder ties');
  assert.equal(judge('local_review', 'G2', [{ kind: 'verdict', head: A }]).deny, undefined, 'the review gives its verdict');
  // Day 20: both chats act for their own job again, which refreshes their records.
  now = NOW + 20 * DAY;
  assert.equal(judge('local_builder', 'G1', [push]).deny, undefined);
  assert.equal(judge('local_review', 'G2', [{ kind: 'verdict', head: A }]).deny, undefined);
  // Day 40: another chat's write prunes; the live chats still hold their jobs.
  now = NOW + 40 * DAY;
  assert.equal(judge('local_other', 'G1', [{ ...push, destinations: ['feat-z'] }]).deny, undefined);
  assert.match(String(judge('local_second', 'G1', [push]).deny), /local_builder on this computer already holds branch feat-a/, 'the prune never frees a builder at work');
  assert.match(String(judge('local_review', 'G2', [{ kind: 'verdict', head: B }]).deny), /already gave its verdict for head aaaaaaa/, 'nor a review that gave its verdict');
  // A refresh happens at most once a day: a second call the same day writes nothing.
  const changed = () => store.find('local_builder')[0].changed_at;
  assert.equal(judge('local_builder', 'G1', [push]).deny, undefined);
  assert.equal(changed(), new Date(now).toISOString(), 'refreshed after 20 days');
  now += 60 * 1000;
  assert.equal(judge('local_builder', 'G1', [push]).deny, undefined);
  assert.equal(changed(), new Date(now - 60 * 1000).toISOString(), 'not again the same day');
  // An idle chat goes 30 days after its last change (the accepted gap).
  now = NOW + 75 * DAY;
  assert.equal(judge('local_late', 'G1', [{ ...push, destinations: ['feat-y'] }]).deny, undefined);
  assert.deepEqual(store.list().map(record => record.id), ['local_late']);
});

test('a G0 refused for a plan under another name is told the naming rule', t => {
  const dir = scratch(t);
  const home = path.join(dir, 'home');
  const store = new chats.GateChats({ directory: home, now: () => NOW });
  const chat = { id: 'local_plan', gate: 'G0', job: null, assignment: '1467-g0-audit-20261123' };
  const rule = /a G0's plan bind \(`--assignment`\) and evidence folder \(`evidence\/<plan>\/`\) both use `1467-g0-audit-20261123`, from the brief's `Job: plan <name>` line, else the first word of its Assignment line/;
  assert.match(String(store.judge({ chat, effects: [{ kind: 'plan', plan: 'g0-1467-audit' }] }).deny), rule, 'before any tie');
  assert.equal(store.judge({ chat, effects: [{ kind: 'plan', plan: '1467-g0-audit-20261123' }] }).deny, undefined);
  assert.match(String(store.judge({ chat: { ...chat, assignment: null }, effects: [{ kind: 'plan', plan: 'g0-1467-audit' }] }).deny), rule, 'once tied');
  assert.match(String(store.judge({ chat: { ...chat, id: 'local_two', assignment: null }, effects: [{ kind: 'plan', plan: 'a' }, { kind: 'plan', plan: 'b' }] }).deny), /plan a and plan b\. If this is the same plan under another name/, 'two plans in one call');
});

test('a G2 verdict sent on standard input, in a variable or from a file the call writes is read or refused', t => {
  const dir = scratch(t);
  const work = checkout(dir);
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const second = verdict(B);
  const json = JSON.stringify({ body: second });
  fs.mkdirSync(path.join(work, 'sub'));
  fs.writeFileSync(path.join(work, 'old.md'), verdict(A));
  fs.writeFileSync(path.join(work, 'sub', 'there.md'), second);
  const shapes = [
    [`gh pr comment 1790 --body-file - <<'EOF'\n${second}\nEOF`, /already gave its verdict for head aaaaaaa/],
    [`gh pr comment 1790 -F - <<'EOF'\n${second}\nEOF`, /already gave its verdict/],
    [`gh issue comment 1790 --body-file=- <<'EOF'\n${second}\nEOF`, /already gave its verdict/],
    [`gh api repos/acme/app/issues/1790/comments -F body=@- <<'EOF'\n${second}\nEOF`, /already gave its verdict/],
    [`gh api repos/acme/app/issues/1790/comments --input - <<'EOF'\n${json}\nEOF`, /already gave its verdict/],
    [`gh pr comment 1790 --body "$(cat <<'EOF'\n${second}\nEOF\n)"`, /already gave its verdict/],
    ['gh pr comment 1790 --body "$VERDICT"', /comment whose body Toolkit cannot read before it runs/],
    ['gh api repos/acme/app/issues/1790/comments -f body="$VERDICT"', /cannot read before it runs/],
    ['printf "%s" "$VERDICT" | gh pr comment 1790 --body-file -', /cannot read before it runs/],
    [`gh pr comment 1790 --body-file - <<EOF\n${second}\n$EXTRA\nEOF`, /cannot read before it runs/],
    // Not a verdict, or this chat's own head again: passes.
    [`gh pr comment 1790 --body-file - <<'EOF'\nA note for the builder.\nEOF`, null],
    [`gh api repos/acme/app/issues/1790/comments -F body=@- <<'EOF'\n${verdict(A)}\nEOF`, null],
    // PR 1854 G2 M1: the call writes the body file itself, so on disk it is missing or still the old text.
    [`cat > v.md <<'EOF'\n${second}\nEOF\ngh pr comment 1790 --body-file v.md`, /already gave its verdict for head aaaaaaa/],
    [`cat <<'EOF' > v.md\n${second}\nEOF\ngh pr comment 1790 --body-file=v.md`, /already gave its verdict/],
    [`cat > v.json <<'EOF'\n${json}\nEOF\ngh api repos/acme/app/issues/1790/comments --input v.json`, /already gave its verdict/],
    [`cat > v.md <<'EOF'\n${second}\nEOF\ngh api repos/acme/app/issues/1790/comments -F body=@v.md`, /already gave its verdict/],
    [`cat > v.md <<EOF\n${second}$X\nEOF\ngh pr comment 1790 --body-file v.md`, /cannot read before it runs/],
    // A document on another number is not what the command reads.
    [`cat > v.md 3<<'EOF'\nA note.\nEOF\ngh pr comment 1790 --body-file v.md`, /cannot read before it runs/],
    [`cat > v.md 3<<'EOF' <<'B'\nA note.\nEOF\nAnother.\nB\ngh pr comment 1790 --body-file v.md`, /cannot read before it runs/],
    [`cat > v.md 3<<EOF\n$y\nEOF\ngh pr comment 1790 --body-file v.md`, /cannot read before it runs/],
    [`(cat > v.md 3<<'EOF'\nA note.\nEOF\ngh pr comment 1790 --body-file v.md`, /cannot read before it runs/],
    [`gh pr comment 1790 --body-file - 3<<'EOF'\nA note.\nEOF`, /cannot read before it runs/],
    ...['printf "%s" "$V" > old.md', 'printf x >old.md', 'node draft.cjs | tee old.md', 'cp next.md old.md', 'cp drafts/old.md .', 'mv next.md ./old.md', 'node draft.cjs > "$F"', 'python -c "open(\'old.md\',\'w\')"',
      "bash -c 'node draft.cjs > old.md'", "bash -c 'node draft.cjs' > old.md", "bash -c \"sh -c 'node draft.cjs' > old.md\" > log", "sudo sh -c 'node draft.cjs' &> old.md", "sh -c 'node draft.cjs' > \"$F\"", 'sed -i s/a/b/ old.md', 'git checkout next -- old.md','cat next.md >> old.md'].map(write => [`${write} && gh pr comment 1790 --body-file old.md`, /cannot read before it runs/]),
    ['node draft.cjs && gh pr comment 1790 --body-file not-there-yet.md', /cannot read before it runs/],
    ['cd "$D" && gh pr comment 1790 --body-file v.md', /cannot read before it runs/],
    ['cd sub && gh pr comment 1790 --body-file there.md', /already gave its verdict/],
    // A file the call only reads, or one that holds this chat's own head, passes.
    ['cat old.md && gh pr comment 1790 --body-file old.md', null],
    ['cp old.md kept.md && gh pr comment 1790 --body-file old.md', null],
    ['cp old.md sub/old.md && gh pr comment 1790 --body-file old.md', null],
    ['node check.cjs && gh pr comment 1790 --body-file old.md 2>&1', null],
    ["bash -c 'node check.cjs' > check.log && gh pr comment 1790 --body-file old.md", null],
    ["bash -c \"sh -c 'node check.cjs' > check.log\" > log && gh pr comment 1790 --body-file old.md", null],
    // The words behind the script of ash, rbash or fish are looked through, but nothing there moves the folder of the command behind it.
    ...['ash', 'rbash', 'fish'].map(shell => [`${shell} -c '. ./f' a sh -c 'cd sub'; gh pr comment 1790 --body-file old.md`, null]),
    ["sh -c 'ls'; cd sub; gh pr comment 1790 --body-file there.md", /already gave its verdict/],
    [`cat > v.md <<'EOF'\n${verdict(A)}\nEOF\ngh pr comment 1790 --body-file v.md`, null],
    ['gh pr view 1790 --json body', null],
    ['gh api repos/acme/app/issues/1790/comments --jq ".[].body"', null],
  ];
  for (const [command, want] of shapes) {
    const g2 = session(t, { gate: 'G2', folder: work, home });
    assert.equal(g2.call(comment(A)).deny, null, 'the first verdict');
    const { deny } = g2.call(bash(command));
    if (want) assert.match(String(deny), want, command);
    else assert.equal(deny, null, command);
  }
  // A builder's comments are not read this way: a G1 posting through a variable passes.
  const g1 = session(t, { gate: 'G1', folder: work, home });
  assert.equal(g1.call(bash('gh pr comment 1790 --body "$NOTE"')).deny, null);
});
