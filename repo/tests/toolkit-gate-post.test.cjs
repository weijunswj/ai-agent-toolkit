'use strict';

// The gate post writer (toolkit-gate-post.cjs): a G2 verdict comment written from the stored report, and the
// route stamp in a G1 pull request body, both accepted by today's unchanged checks. Each test names the
// fault that must turn it red.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const post = require('../scripts/toolkit-gate-post.cjs');
const route = require('../scripts/toolkit-gate-route.cjs');
const prBody = require('../scripts/toolkit-pr-body.cjs');
const g2 = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const cap = require('../../skills/github-program-reconciler/scripts/review-cap.cjs');
const rows = require('../../skills/github-program-reconciler/scripts/programme-rows.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { asked } = require('./support/writer-permissions.cjs');

const SCRIPTS = path.join(__dirname, '..', 'scripts');
const HEAD = 'a'.repeat(40);
// Each gate's pin, read from the stack registry.
const PROFILE = 'owner-claude';
const registry = route.loadRegistry();
const ROUTE = Object.fromEntries(Object.entries({ ...route.ROLE_MEMBER, G2: registry.profiles[PROFILE].reviewers[0].reviewer_id }).filter(([gate]) => /^G\d$/.test(gate)).map(([gate, member]) => [gate, { member, ...route.pinFor(registry, PROFILE, member) }]));
const STAMP = Object.fromEntries(Object.entries(ROUTE).map(([gate, pin]) => [gate, `Route: host-verified ${pin.model}/${pin.effort} pin=${PROFILE}/${pin.member}`]));
const GOOD = [`Verdict: FAIL ${HEAD} tier=RISKY`, 'Rows #1467: 135, 137 (part)', 'Finding: M1 kind=real family=fallback-unreachable', 'Finding: L1 kind=real family=false-conflict then=fix'];
const report = (fields, text = '**Why FAIL:** one thing.') => `# G2 report\n\n- prose\n\n\`\`\`\n## Verdict comment\n\`\`\`\n\n## Verdict comment\n\n${fields.join('\n')}\n\n${text}\n\n## Findings in full\nlong\n`;

function git(cwd, ...args) {
  const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

// A computer with its own home, one chat log per gate, and no GitHub sign-in.
function computer(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gate-post-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const logs = path.join(dir, 'home', '.claude', 'projects', 'p');
  fs.mkdirSync(logs, { recursive: true });
  const log = (id, opening, effort) => fs.writeFileSync(path.join(logs, `${id}.jsonl`), [{ type: 'user', message: { role: 'user', content: opening } }, { type: 'assistant', message: { model: `claude-${ROUTE.G2.model.replace('.', '-')}` }, effort }].map(entry => `${JSON.stringify(entry)}\n`).join(''));
  const brief = gate => `Gate: ${gate}\nRoute: ${PROFILE} ${ROUTE[gate].member} ${ROUTE[gate].model}/${ROUTE[gate].effort}\nAssignment: ${gate.toLowerCase()}-x`;
  for (const gate of Object.keys(ROUTE)) log(gate, brief(gate), ROUTE[gate].effort);
  log('none', 'Keep the records.', 'high');
  log('off', brief('G2'), 'medium');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CLAUDE|TOOLKIT|GH_|GITHUB_|GIT_)/i.test(name)));
  const home = path.join(dir, 'home');
  return { dir, home, env: chat => ({ ...env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_CODE_SESSION_ID: chat }), log: chat => path.join(logs, `${chat}.jsonl`) };
}

// An evidence store checkout with its own remote; its origin then reads as a GitHub address.
function store(dir, text) {
  const remote = path.join(dir, 'remote.git');
  const clone = path.join(dir, 'store');
  git(dir, 'init', '--quiet', '--bare', '-b', 'main', remote);
  git(dir, 'clone', '--quiet', remote, clone);
  git(clone, 'checkout', '--quiet', '-B', 'main');
  const file = path.join(clone, 'evidence', 'g2-x', 'REPORT.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const save = (push = true) => { git(clone, 'add', '-A'); git(clone, 'commit', '--quiet', '-m', 'save'); if (push) { git(clone, 'push', '--quiet', remote, 'main'); git(clone, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); } };
  save();
  git(clone, 'remote', 'set-url', 'origin', 'https://github.com/Owner/Store.git');
  return { clone, file, save };
}

// The command in this process, with the outside reads a test names replaced.
function call(pc, chat, argv, deps = {}) {
  let out = '';
  const write = { write: text => { out += text; } };
  const code = post.main(argv, { cwd: pc.dir, environment: pc.env(chat), stdout: write, stderr: write, head: { read: () => ({ note: null, asked: [] }) }, ...deps });
  return { code, out };
}
const stored = (text, link = 'https://github.com/owner/store/blob/abcdef0/evidence/g2-x/REPORT.md') => ({ report: { read: () => ({ text, link }) } });
const verdict = (pc, text, { chat = 'G2', out = 'verdict.md', deps = {} } = {}) => {
  const file = path.join(pc.dir, out);
  fs.rmSync(file, { force: true });
  const run = call(pc, chat, ['verdict', '--pr', '5', '--repo', 'o/r', '--report', 'REPORT.md', '--out', out], { ...stored(text), ...deps });
  return { ...run, file, body: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null };
};
// The governance hook as the app runs it.
const hook = (pc, chat, command) => {
  const run = spawnSync(process.execPath, [path.join(SCRIPTS, 'toolkit-governance-hook.cjs'), '--event', 'PreToolUse'], { encoding: 'utf8', env: pc.env(chat), cwd: pc.dir, windowsHide: true,
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: chat, transcript_path: pc.log(chat), cwd: pc.dir, tool_name: 'Bash', tool_input: { command } }) });
  assert.equal(run.status, 0, run.stderr);
  const answer = JSON.parse(run.stdout || '{}').hookSpecificOutput || {};
  return answer.permissionDecision === 'deny' ? answer.permissionDecisionReason : null;
};
const comment = body => ({ body, author_association: 'OWNER', created_at: '2026-12-17T00:00:00Z' });

// Red when the stamp or a count is left out, when `---` goes above Rows, or when the stand-in is dropped.
test('a saved report becomes a comment the unchanged hook and the landing read, and nothing is recorded before the post', t => {
  const pc = computer(t);
  const { clone, file } = store(pc.dir, report(GOOD));
  const out = path.join(pc.dir, 'verdict one.md');
  const run = spawnSync(process.execPath, [path.join(SCRIPTS, 'toolkit-gate-post.cjs'), 'verdict', '--pr', '5', '--repo', 'o/r', '--report', file, '--out', out], { encoding: 'utf8', env: { ...pc.env('G2'), CLAUDE_CODE_HOST_SESSION_ID: 'local_g2', PATH: path.dirname(spawnSync(process.platform === 'win32' ? 'where' : 'which', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0]) }, cwd: pc.dir, windowsHide: true });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(fs.existsSync(path.join(pc.home, '.ai-agent-toolkit')), false, 'writing the verdict records nothing');
  const command = `gh pr comment 5 --repo o/r --body-file "${out.replace(/\\/g, '/')}"`;
  assert.equal(run.stdout.trim().split(/\r?\n/).at(-1), command);
  assert.match(run.stdout, /Note: the pull request's head was not read/, 'no GitHub sign-in here');
  const body = fs.readFileSync(out, 'utf8');
  const sha = git(clone, 'rev-parse', '--short=7', 'HEAD');
  assert.deepEqual(body.split('\n'), [GOOD[0].replace('Verdict', 'Toolkit-G2'), STAMP.G2, GOOD[1], 'Lows: 1', 'Mediums: 1', GOOD[2], GOOD[3], '', '---', '', '**Why FAIL:** one thing.', '', `Report: https://github.com/owner/store/blob/${sha}/evidence/g2-x/REPORT.md`, '']);
  // The landing's own readers.
  const read = g2.verdictFor([comment(body)], HEAD);
  assert.deepEqual([read.verdict, read.tier, read.route, read.lows, read.mediums, read.resolution], ['FAIL', 'RISKY', STAMP.G2, 1, 1, null]);
  assert.deepEqual(cap.landingReview({ comments: [comment(body)], verdict: read, number: 5, body: 'Refs #1467' }).owed, ['M1', 'L1']);
  // As the row ticking reads it for task 1467 (programme-state.cjs), and for each task a pull request names.
  assert.deepEqual(rows.newestVerdict([comment(body)], { task: 1467, alone: true }).rows, { task: 1467, none: false, items: [{ id: 135, kind: 'done' }, { id: 137, kind: 'part' }] });
  const both = new post.VerdictPost({ stamp: STAMP.G2, link: 'https://github.com/owner/store/blob/abcdef0/R.md' }).build(report([...GOOD, 'Rows #2000: 4'])).body;
  assert.deepEqual([1467, 2000].map(task => rows.newestVerdict([comment(both)], { task, alone: false }).rows.task), [1467, 2000]);
  // The real posts: the first passes and is recorded then, so one for another head is this chat's second.
  assert.equal(hook(pc, 'G2', command), null);
  const second = path.join(pc.dir, 'second.md');
  fs.writeFileSync(second, body.replace(HEAD, 'b'.repeat(40)));
  assert.match(hook(pc, 'G2', command.replace(/"[^"]*"/, `"${second.replace(/\\/g, '/')}"`)) || '', /Toolkit gate chat check/);
  // Control: the hook does read that file.
  fs.writeFileSync(second, body.replace(`${STAMP.G2}\n`, ''));
  assert.match(hook(pc, 'G2', command.replace(/"[^"]*"/, `"${second.replace(/\\/g, '/')}"`)) || '', /route stamp/);
});

// Red when any one check is removed.
test('each input that does not hold is refused with its cause, and leaves no file', t => {
  const pc = computer(t);
  const edit = (at, line) => GOOD.map((own, index) => (index === at ? line : own)).filter(line => line !== null);
  const refused = [
    ['no section', '# Report\n', /has 0.*\n[\s\S]*## Verdict comment\n\nVerdict: /],
    ['two sections', `${report(GOOD)}\n${report(GOOD)}`, /has 2/],
    ['a code block that never closes', report(GOOD, '```\ncode'), /never closes/],
    ['Lows differs', report([...GOOD, 'Lows: 2']), /the report says "Lows: 2" but lists 1/],
    ['Mediums differs', report([...GOOD, 'Mediums: 0']), /the report says "Mediums: 0" but lists 1/],
    ['two count lines', report([...GOOD, 'Lows: 1', 'Lows: 1']), /2 "Lows" lines/],
    ['an unread finding', report(edit(3, 'Finding: L1 kind=rare family=x then=row')), /a Finding line does not read/],
    ['a Medium with a mark', report(edit(2, `${GOOD[2]} then=fix`)), /M1 is a Medium, so it takes no `then=`/],
    ['a Low with no mark', report(edit(3, GOOD[3].replace(' then=fix', ''))), /L1 is a Low with no `then=`/],
    ['a finding twice', report([...GOOD, GOOD[3]]), /L1 is listed twice/],
    ['an unknown field', report([...GOOD, 'Report: x']), /"Report: x" is not a field/],
    ['no verdict', report(edit(0, null)), /needs one line `Verdict: /],
    ['a short head', report(edit(0, 'Verdict: PASS abcdef0 tier=RISKY')), /needs one line `Verdict: /],
    ['no Rows', report(edit(1, null)), /needs a Rows line/],
    ['Rows that do not read', report(edit(1, 'Rows #1467: 5,6')), /"Rows #1467: 5,6" does not read as a rows line/],
    ['one task twice', report([...GOOD, 'Rows #1467: 1']), /names its own task/],
    ['two Rows lines, one bare', report([...GOOD, 'Rows: 1']), /names its own task/],
    ['a finding below the blank line', report(GOOD, `Why.\n\nFinding: M2 kind=real family=x`), /"Finding: M2 [^"]*" stands below the fields/],
    ['a count below the blank line', report(GOOD, 'Lows: 3'), /"Lows: 3" stands below the fields/],
    ['from=<commit> in the text', report(GOOD, 'It starts from=abcdef0 here.'), /"It starts from=abcdef0 here\."/],
    ['a class that does not read', report([...GOOD, 'Review class: merge-resolution from=abc']), /"Review class: [^"]*" does not read/],
    ['a carry that does not read', report([...GOOD, 'Carry: body-only']), /"Carry: body-only" does not read/],
    ['a carry hidden in code', report(GOOD, '```\nCarry: body-only uat=PASSED\n```'), /would not be read back/],
    ['a carry after a lone CR', report(GOOD, 'x\rCarry: body-only uat=PASSED'), /would not be read back/],
  ];
  for (const [name, text, want] of refused) {
    const got = verdict(pc, text);
    assert.equal(got.code, 1, `${name}: ${got.out}`);
    assert.match(got.out, want, name);
    assert.equal(got.body, null, `${name} leaves no file`);
  }
  for (const [chat, want] of [['G0', /a G0 session does not post a Toolkit-G2 verdict/], ['G1', /a G1 session does not post a Toolkit-G2 verdict/], ['off', /runs on effort medium/]]) {
    const got = verdict(pc, report(GOOD), { chat });
    assert.deepEqual([got.code, got.body], [1, null], chat);
    assert.match(got.out, want);
  }
  for (const out of ["o'x.md", 'a$b.md', 'a`b.md', `a${hostile.POWERSHELL_QUOTES['left-double']}b.md`]) assert.match(verdict(pc, report(GOOD), { out }).out, /cannot be read in a command/, out);
  assert.match(verdict(pc, report(GOOD), { chat: 'none' }).body, /tier=RISKY\nRoute: UNVERIFIED\n/, 'a chat with no declared gate');
  const full = verdict(pc, report([GOOD[0], 'Rows: none', 'Carry: body-only uat=NOT_REQUIRED', `Review class: merge-resolution from=${HEAD}`, 'Lows: 0', 'Mediums: 0']));
  assert.deepEqual([full.code, g2.verdictFor([comment(full.body)], HEAD, g2).carry, g2.verdictFor([comment(full.body)], HEAD).resolution], [0, 'NOT_REQUIRED', HEAD], full.out);
  const slips = verdict(pc, report([GOOD[0], 'Rows 5', 'Finding: L1 kind=rare family=x then=row', 'Finding: M1 kind=real family=x fix=y', GOOD[2].replace('M1', 'M2'), GOOD[2].replace('M1', 'M2'), 'Finding: L2 kind=real family=x', 'Lows: 9'])).out;
  for (const slip of [/Rows 5/, /L1 kind=rare/, /M1 is real, so it takes no `fix=`/, /M2 is listed twice/, /L2 is a Low with no `then=`/, /Lows: 9/]) assert.match(slips, slip, 'every slip is named in one run');
  assert.match(call(pc, 'G2', []).out, /## Verdict comment\n\nVerdict: /, 'no arguments prints the block');
  assert.equal(call(pc, 'G2', ['verdict', '--pr', '5', '--typo', 'x']).code, 2);
});

// A rare Low nobody saw happen is a row only with proof (#1467, INT-TK421-1807), from the report through the hook to
// the landing read. Red when the writer or the hook lets one through unproved, or an accepted one owes a row.
const LOW = (id, then = 'row') => `Finding: ${id} kind=rare-untested family=clock then=${then}`;
const ACCEPT = (id, why = "needs a clock that runs back, which this system's timer cannot do", not = ' not=guard,data,secret,people') => `Accepted: ${id} kind=rare-untested family=clock file=src/clock.cjs:12${not} why=${why}`;
const PASS = [`Verdict: PASS ${HEAD} tier=RISKY`, 'Rows #1467: 135'];
test('a rare untested Low is a row with its proof, or accepted with its reason: the writer, the hook and the landing agree', t => {
  const pc = computer(t);
  const land = (body, page = '') => cap.landingReview({ comments: [comment(body)], verdict: g2.verdictFor([comment(body)], HEAD), number: 5, body: 'Refs #1467', issueBody: () => page });
  const good = verdict(pc, report([...PASS, LOW('L1'), "Proof: L1 input the stored report's section L1", LOW('L2'), 'Proof: L2 guard may let a push through', ACCEPT('L3'), ACCEPT('L4')]));
  assert.equal(good.code, 0, good.out);
  assert.deepEqual(good.body.split('\n').slice(3, 12), ['Lows: 2', 'Mediums: 0', LOW('L1'), LOW('L2'), "Proof: L1 input the stored report's section L1", 'Proof: L2 guard may let a push through', 'Accepted Lows: 2', ACCEPT('L3'), ACCEPT('L4')], 'the count and each reason are in the posted verdict');
  assert.equal(hook(pc, 'G2', good.out.trim().split('\n').at(-1)), null, 'the hook lets the written verdict through, quote marks included');
  assert.deepEqual([land(good.body).state, land(good.body).unrowed], ['rows', ['L1', 'L2']], 'only the proved ones need a row');
  assert.equal(land(good.body, '## DONE WHEN\n\n- [ ] **PR 5 G2 L1 and L2 (rare):** x\n').state, 'ready');
  const only = verdict(pc, report([...PASS, ACCEPT('L1')]));
  assert.deepEqual([only.code, land(only.body).state], [0, 'ready'], 'an accepted Low holds nothing');
  assert.deepEqual(rows.newestVerdict([comment(only.body)], { task: 1467, alone: true }).rows.items, [{ id: 135, kind: 'done' }], 'the row ticking reads the comment as before');
  // Refused by the writer, and by the hook when the same lines are typed by hand; every slip is named in one run.
  const cases = [
    ['no proof', [LOW('L1')], /L1 is rare-untested and marked then=row with no proof/],
    ['a proof that says nothing', [LOW('L1'), 'Proof: L1 input yes'], /a Proof line does not read/],
    ['a proof for another Low', [LOW('L1'), 'Proof: L2 trace src/clock.cjs:12'], /names no Low[\s\S]*L1 is rare-untested/],
    ['an accepted Medium', [ACCEPT('M1')], /an Accepted line does not read/],
    ['an accepted one that happens', [ACCEPT('L1').replace('rare-untested', 'real')], /an Accepted line does not read/],
    ['an accepted one with a tested fix', [ACCEPT('L1').replace('rare-untested', 'rare-tested')], /an Accepted line does not read/],
    ['no reason', [ACCEPT('L1', '')], /an Accepted line does not read/],
    ['no word that it is no guard, work or data, secret or people finding', [ACCEPT('L1', undefined, '')], /an Accepted line does not read[\s\S]*never one that may loosen a safety guard, lose work or data, show a secret or harm anyone who uses or relies on what the repository makes in a way that trying again would not put right/],
    ['no word on people who rely on it', [ACCEPT('L1', undefined, ' not=guard,data,secret')], /an Accepted line does not read/],
  ];
  for (const [name, lines, want] of cases) {
    const got = verdict(pc, report([...PASS, ...lines]));
    assert.deepEqual([got.code, got.body], [1, null], name);
    assert.match(got.out, want, name);
    const file = path.join(pc.dir, 'typed.md');
    const lows = lines.filter(line => line.startsWith('Finding: L')).length;
    const accepted = lines.filter(line => line.startsWith('Accepted: ')).length;
    fs.writeFileSync(file, [PASS[0].replace('Verdict', 'Toolkit-G2'), STAMP.G2, `Lows: ${lows}`, 'Mediums: 0', ...lines, ...(accepted ? [`Accepted Lows: ${accepted}`] : []), '', 'text'].join('\n'));
    assert.match(hook(pc, 'G2', `gh pr comment 5 --repo o/r --body-file "${file.replace(/\\/g, '/')}"`) || '', want, `${name}, typed by hand`);
  }
  for (const [name, lines, want] of [
    ['one Low both ways', [LOW('L1'), 'Proof: L1 trace src/clock.cjs:12', ACCEPT('L1')], /L1 is listed twice/],
    ['a wrong count', [ACCEPT('L1'), 'Accepted Lows: 2'], /the report says "Accepted Lows: 2" but lists 1/],
    ['a commit named as a start', [ACCEPT('L1', 'the review starts from=abcdef0 here')], /makes the verdict unusable at landing/],
  ]) assert.match(verdict(pc, report([...PASS, ...lines])).out, want, name);
  assert.match(verdict(pc, report([...PASS, 'Rows: none'], `Why.\n\n${ACCEPT('L1')}`)).out, /"Accepted: L1 [^"]*" stands below the fields/);
  assert.equal(verdict(pc, report(PASS, 'Accepted: the plan as it stands.\n\nProof: see the report.')).code, 0, 'ordinary words below the fields pass');
  const slips = verdict(pc, report([...PASS, LOW('L1'), ACCEPT('L2', 'no')])).out;
  assert.ok(/L1 is rare-untested/.test(slips) && /an Accepted line does not read/.test(slips), slips);
  for (const part of [/^Proof: <id> /m, /^Accepted: <id> kind=rare-untested /m, /--accepted <file or family>/]) assert.match(call(pc, 'G2', []).out, part, 'the form shows both lines and the search');
});

// The break list for the lines above: for each place that lets a Low through, passes a line over or takes two things as
// one, inputs that meet its condition and must still be stopped or shown. [what, header lines, refused when written,
// refused when posted, the landing's answer, other verdicts on the pull request]. All wrong ones are named in one run.
const other = (lines, { result = 'FAIL', head = 'b'.repeat(40), who = 'OWNER' } = {}) => ({ ...comment([`Toolkit-G2: ${result} ${head} tier=RISKY`, STAMP.G2, ...lines, '', 'text'].join('\n')), created_at: '2026-12-16T00:00:00Z', author_association: who });
const NONE = ['Lows: 0', 'Mediums: 0'];
const ONE = ['Lows: 1', 'Mediums: 0', LOW('L1')];
const took = (line, count = 1) => [...NONE, `Accepted Lows: ${count}`, line];
const YES = true; const NO = false;
const BREAKS = {
  'review-cap acceptedLow: a Low is let through with no row': [
    ['no file named', took(ACCEPT('L1').replace('src/clock.cjs:12', 'n/a')), YES, YES, 'invalid'],
    ['a Medium run into its reason', took(ACCEPT('L1', 'needs a clock that runs back Finding: M1 kind=real family=x')), YES, YES, 'invalid'],
    ['another Low beside it owes a row', ['Lows: 1', 'Mediums: 0', LOW('L1'), 'Proof: L1 trace src/clock.cjs:12', 'Accepted Lows: 1', ACCEPT('L2')], NO, NO, 'rows'],
    ['a reason in letters no reader takes', took(ACCEPT('L1', `needs a clock${String.fromCodePoint(0x2014)}one that runs back`)), YES, YES, 'invalid'],
    ['the reviewer leaves data out', took(ACCEPT('L1').replace('guard,data,secret', 'guard,secret')), YES, YES, 'invalid'],
    ['the reviewer leaves people out', took(ACCEPT('L1').replace(',people', '')), YES, YES, 'invalid'],
    ['a second one leaves people out', ['Lows: 0', 'Mediums: 0', 'Accepted Lows: 2', ACCEPT('L1'), ACCEPT('L2').replace(',people', '')], YES, YES, 'invalid'],
  ],
  'review-cap ACCEPTED_LIKE: a line that is not one is passed over': [
    ['another word for it', [...NONE, ACCEPT('L1').replace('Accepted:', 'Accept:')], YES, YES, 'invalid'],
    ['a second one behind a list number', [...took(ACCEPT('L1')), '2. ' + ACCEPT('L2')], YES, YES, 'invalid'],
    ['bold marks', [...NONE, ACCEPT('L1').replace('Accepted:', '**Accepted:**')], YES, YES, 'invalid'],
    ['two ids on one line', took(ACCEPT('L1').replace('L1', 'L1, L2')), YES, YES, 'invalid'],
  ],
  'review-cap acceptedCount: no count reads as none': [
    ['no count line', [...NONE, ACCEPT('L1')], NO, YES, 'invalid'],
    ['a second one the count leaves out', [...took(ACCEPT('L1')), ACCEPT('L2')], YES, YES, 'invalid'],
    ['two count lines', [...took(ACCEPT('L1')), 'Accepted Lows: 1'], YES, YES, 'invalid'],
    ['a count that is no number', took(ACCEPT('L1'), 'one'), YES, YES, 'invalid'],
  ],
  'review-cap proofProblems and PROOF_LIKE: a Proof line stands, and is passed over at landing': [
    ['it says there is none', [...ONE, 'Proof: L1 input no failing input was found'], YES, YES, 'rows'],
    ['a second one behind it that says nothing', [...ONE, 'Proof: L1 trace src/clock.cjs:12', 'Proof: L1 guard none that I know'], YES, YES, 'rows'],
    ['a people finding still owes its row', [...ONE, 'Proof: L1 people somebody acts on a wrong result'], NO, NO, 'rows'],
    ['a people finding that names no harm', [...ONE, 'Proof: L1 people none at all here'], YES, YES, 'rows'],
    ['a second Low has none', ['Lows: 2', 'Mediums: 0', LOW('L1'), LOW('L2'), 'Proof: L1 trace src/clock.cjs:12'], YES, YES, 'rows'],
    ['a Medium run into it', [...ONE, 'Proof: L1 trace src/clock.cjs:12 Finding: M1 kind=real family=x'], YES, YES, 'rows'],
    ['its first word is misspelt', [...ONE, 'Prof: L1 trace src/clock.cjs:12'], YES, YES, 'rows'],
    ['a Medium beside it is still a fix owed', ['Lows: 1', 'Mediums: 1', 'Finding: M1 kind=real family=x', LOW('L1'), 'Proof: L1 trace src/clock.cjs:12'], NO, NO, 'fix'],
  ],
  'review-cap landingReview: an accepted Low holds nothing': [
    ['it was a fix owed', took(ACCEPT('L1')), NO, NO, 'invalid', [other(['Lows: 1', 'Mediums: 0', LOW('L1', 'fix')])]],
    ['it was a row two rounds back', took(ACCEPT('L1')), NO, NO, 'invalid', [other(ONE), other(NONE, { head: 'c'.repeat(40) })]],
    ['the same verdict was posted twice, first as a row', took(ACCEPT('L1')), NO, NO, 'invalid', [other(ONE, { result: 'PASS', head: HEAD })]],
    ['the other verdict has a wrong count', took(ACCEPT('L1')), NO, NO, 'invalid', [other(['Lows: 0', 'Mediums: 0', LOW('L1')])]],
    ['an earlier row is still open', took(ACCEPT('L2')), NO, NO, 'rows', [other(ONE)]],
    ['only an outsider listed it', took(ACCEPT('L1')), NO, NO, 'ready', [other(ONE, { who: 'NONE' })]],
    ['it was accepted, and is seen to happen now', ['Lows: 1', 'Mediums: 0', LOW('L1').replace('rare-untested', 'real')], NO, NO, 'rows', [other(took(ACCEPT('L1')))]],
  ],
  // What the shared reader refused before, with the new lines beside it.
  'review-cap readBlock: every older check still holds beside an accepted Low': [
    ['no count lines', ['Accepted Lows: 1', ACCEPT('L1')], NO, YES, 'invalid'],
    ['a Low with no mark', ['Lows: 1', 'Mediums: 0', LOW('L2').replace(' then=row', ''), 'Accepted Lows: 1', ACCEPT('L1')], YES, YES, 'fix'],
    ['counts with no Finding lines', ['Lows: 1', 'Mediums: 0', 'Accepted Lows: 1', ACCEPT('L1')], YES, YES, 'fix'],
    ['a Medium the count hides', ['Lows: 0', 'Mediums: 0', 'Finding: M1 kind=real family=x', 'Accepted Lows: 1', ACCEPT('L1')], YES, YES, 'invalid'],
    ['a kind that does not exist', ['Lows: 1', 'Mediums: 0', LOW('L2').replace('rare-untested', 'minor'), 'Accepted Lows: 1', ACCEPT('L1')], YES, YES, 'invalid'],
  ],
  // PR 2367 G2 L5: main let the marked ones through when posted by hand, and landed them as ready.
  'review-cap FINDING_LIKE and COUNT_LIKE: a line that is not one is passed over': [
    ...['- ', '> ', '1. ', '**', '`', '- [ ] '].map(mark => [`a Finding behind "${mark}"`, [...NONE, `${mark}${LOW('L2', 'fix')}`], YES, YES, 'invalid']),
    ['a Medium behind a list mark, beside an accepted Low', [...took(ACCEPT('L1')), '- Finding: M1 kind=real family=x'], YES, YES, 'invalid'],
    ['a Finding run into another line', [...NONE, `Report: evidence/x ${LOW('L2', 'fix')}`], YES, YES, 'invalid'],
    ['a second count behind a list mark', [...NONE, '- Mediums: 1'], YES, YES, 'invalid'],
    ['another verdict listed it behind a list mark', took(ACCEPT('L1')), NO, NO, 'invalid', [other(['Lows: 1', 'Mediums: 0', `- ${LOW('L1', 'fix')}`])]],
  ],
};
test('the break list: what an accepted Low, a Proof line or their absence lets through is stopped or shown at each step', t => {
  const pc = computer(t);
  const wrong = [];
  const file = path.join(pc.dir, 'typed.md');
  const posted = (lines, command = `gh pr comment 5 --repo o/r --body-file "${file.replace(/\\/g, '/')}"`) => {
    fs.writeFileSync(file, lines.join('\n'));
    return route.preToolUse({ transcript_path: pc.log('G2'), cwd: pc.dir, tool_name: 'Bash', tool_input: { command } }, { environment: {}, registry });
  };
  const expect = (name, want, got) => { if (want !== got) wrong.push(`${name}: ${got}, not ${want}`); };
  const top = [PASS[0].replace('Verdict', 'Toolkit-G2'), STAMP.G2];
  let inputs = 0;
  for (const [place, cases] of Object.entries(BREAKS)) for (const [what, lines, write, post, land, others = []] of cases) {
    inputs += 1;
    const name = `${place}: ${what}`;
    const body = [...top, ...lines, '', 'text'].join('\n');
    expect(`${name}, written`, write, verdict(pc, report([...PASS, ...lines])).code !== 0);
    expect(`${name}, posted`, post, posted([body]) !== null);
    const comments = asked([...others, comment(body)]);
    expect(`${name}, landing`, land, cap.landingReview({ comments, verdict: g2.verdictFor(comments, HEAD), number: 5, body: 'Refs #1467', issueBody: () => '## DONE WHEN\n\n- [ ] A row.\n' }).state);
  }
  // toolkit-gate-route: a quote mark no longer ends a header read from a file; one typed in the command still does.
  const quoted = [...took(ACCEPT('L1', 'needs a "backwards" clock')), LOW('L2')];
  expect('a quote in a file hides the finding after it', true, posted([...top, ...quoted, '', 'text']) !== null);
  const json = `gh api repos/o/r/issues/5/comments --input "${file.replace(/\\/g, '/')}"`;
  expect('a quote in a JSON body hides the finding after it', true, posted([JSON.stringify({ body: [...top, ...quoted, '', 'text'].join('\n') })], json) !== null);
  expect('a quoted reason typed in the command is cut, not taken', true, posted([], `gh pr comment 5 --repo o/r --body "${[...top, ...took(ACCEPT('L1', 'needs a \\"backwards\\" clock'))].join('\\n')}"`) !== null);
  expect('the command\'s own words behind a typed body are taken as its lines', true, posted([], `gh pr comment 5 --repo o/r --body "${top.join('\\n')}" && echo "${took(ACCEPT('L1')).join('\\n')}"`) !== null);
  // toolkit-gate-post STRAY: a line below the fields, where nobody would count it.
  for (const line of [ACCEPT('L1'), ACCEPT('L1').replace('Accepted:', '__Accepted:__'), ACCEPT('M1').replace('Accepted:', '**Accepted:**'), '- Proof: L1 trace src/clock.cjs:12', 'Accepted Lows: 1']) expect(`below the fields: ${line.slice(0, 30)}`, true, verdict(pc, report([...PASS], `Why.\n\n${line}`)).code !== 0);
  assert.deepEqual(wrong, [], `${wrong.length} wrong over ${inputs + 9} inputs`);
});

// PR 2367 G2 L1: a refusal says what stopped it and what was not read. Each input: how it is posted, the header, what the refusal
// must say, what it must not. Red when a good verdict cut by a quote mark in the command is refused over its count alone.
test('a refused verdict says that a quote mark cut its header, and names every slip it read', t => {
  const pc = computer(t);
  const file = path.join(pc.dir, 'v.md').replace(/\\/g, '/');
  const top = [PASS[0].replace('Verdict', 'Toolkit-G2'), STAMP.G2];
  const CUT = /read only up to the quote mark after `[^`]+`, which ends a body given in the command: when that mark is part of the header, post the verdict from a file with `--body-file`/;
  const ask = (tool_name, tool_input) => route.preToolUse({ transcript_path: pc.log('G2'), cwd: pc.dir, tool_name, tool_input }, { environment: {}, registry }) || 'allowed';
  const ways = {
    double: text => ask('Bash', { command: `gh pr comment 5 --repo o/r --body "${text}"` }),
    escaped: text => ask('Bash', { command: `gh pr comment 5 --repo o/r --body "${text.replace(/\n/g, '\\n')}"` }),
    heredoc: text => ask('Bash', { command: `gh pr comment 5 --repo o/r --body "$(cat <<'EOF'\n${text}\nEOF\n)"` }),
    powershell: text => ask('PowerShell', { command: `gh pr comment 5 --repo o/r --body "${text}"` }),
    file: text => { fs.writeFileSync(file, text); return ask('Bash', { command: `gh pr comment 5 --repo o/r --body-file "${file}"` }); },
    connector: text => ask('mcp__github__add_issue_comment', { body: text }),
  };
  const typed = ['double', 'escaped', 'heredoc', 'powershell'];
  const wrong = [];
  let inputs = 0;
  const check = (what, how, lines, say, never = null) => { for (const way of how) { inputs += 1; const got = ways[way]([...top, ...lines, '', 'text'].join('\n')); if (!(say === null ? got === 'allowed' : say.test(got)) || never?.test(got)) wrong.push(`${what}, ${way}: ${got.slice(-330)}`); } };
  const two = [...NONE, 'Accepted Lows: 2', ACCEPT('L1', "needs a clock that can't run forward"), ACCEPT('L2', 'needs a clock that runs back')];
  check('an apostrophe in the first of two reasons', typed, two, CUT);
  check('the same from a file or the connector', ['file', 'connector'], two, null);
  check('an apostrophe in a Proof line', typed, ['Lows: 1', 'Mediums: 0', LOW('L1'), "Proof: L1 trace it can't close the file in src/clock.cjs:12"], CUT);
  check('a quoted word in the only reason', ['powershell', 'heredoc'], took(ACCEPT('L1', 'a "slow" clock that runs back')), CUT);
  check('a quote mark before the counts', typed, ["Carry: body-only uat=it's", ...NONE], CUT);
  check('a slip and no quote mark in the header', ['heredoc', 'file', 'connector'], took(ACCEPT('L1', 'rare')), /`rare` says too little/, /quote mark/);
  check('a slip in the header, a quote mark in the text below', ['heredoc'], ['Lows: 1', 'Mediums: 0', '', "it can't"], /have no Finding lines/, /quote mark/);
  check('a slip in a file with quote marks', ['file', 'connector'], [...NONE, 'Accepted Lows: 3', ...two.slice(3)], /count \(3\) and its Accepted lines \(2\) differ/, /quote mark/);
  check('a proof that opens with no', ['file', 'heredoc'], ['Lows: 1', 'Mediums: 0', LOW('L1'), 'Proof: L1 guard no check stops a push that names two remotes'], /it opens with `no`, which reads as there being no proof/);
  check('an unmarked Low and an unproved one', ['file'], ['Lows: 2', 'Mediums: 0', LOW('L1').replace(' then=row', ''), LOW('L2')], /L1 is a Low with no `then=`[\s\S]*L2 is rare-untested and marked then=row with no proof:/);
  // The writer: a Finding line that does not read keeps its id, so its good Proof line is not called a stranger's.
  const said = verdict(pc, report([...PASS, 'Finding: L1 kind=rare family=clock then=row', 'Proof: L1 trace src/clock.cjs:12'])).out;
  if (!/a Finding line does not read/.test(said) || /names no Low/.test(said)) wrong.push(`writer: ${said.slice(0, 300)}`);
  if (!/it opens with `nothing`/.test(verdict(pc, report([...PASS, LOW('L1'), 'Proof: L1 data nothing is saved when the disk is full'])).out)) wrong.push('writer: the word is not named');
  assert.deepEqual(wrong, [], `${wrong.length} wrong over ${inputs + 2} inputs`);
});

// Red when a saved, unchanged or pushed check is removed, or a git read loses its time limit.
test('only a report saved, unchanged and on the store\'s remote branch is used', t => {
  const pc = computer(t);
  const { clone, file, save } = store(pc.dir, report(GOOD));
  const read = (target = file, deps = {}) => call(pc, 'G2', ['verdict', '--pr', '5', '--repo', 'o/r', '--report', target, '--out', 'v.md'], deps);
  assert.equal(read().code, 0);
  fs.rmSync(path.join(pc.dir, 'v.md'));
  const no = (want, target, deps) => { const got = read(target, deps); assert.equal(got.code, 1, got.out); assert.match(got.out, want); assert.equal(fs.existsSync(path.join(pc.dir, 'v.md')), false); };
  fs.appendFileSync(file, 'more\n');
  no(/changed since it was saved[\s\S]*toolkit-store\.cjs save/);
  save(false);
  no(/not on the store's remote branch[\s\S]*toolkit-store\.cjs save/);
  const loose = path.join(clone, 'LOOSE.md');
  fs.writeFileSync(loose, report(GOOD));
  no(/not saved[\s\S]*toolkit-store\.cjs save/, loose);
  const outside = path.join(pc.dir, 'OUT.md');
  fs.writeFileSync(outside, report(GOOD));
  no(/not saved/, outside);
  // A git that never answers: only the limit the script passes ends it.
  const hangs = (program, args, options) => { assert.ok(options.timeout > 0, 'a time limit is given'); return { error: Object.assign(new Error('late'), { code: 'ETIMEDOUT' }), status: null }; };
  no(/ran out of time[\s\S]*Run it again/, file, { run: hangs });
  assert.doesNotMatch(read(file, { run: hangs }).out, /GitHub/);
});

// Red when a PASS says nothing on what its description claims (#2068 row 54), so a reason only its writer read counts.
test('a PASS confirms what the description builds on and why it is over the size limit, and a FAIL need not', t => {
  const pc = computer(t);
  const [built, over] = ['Built on: confirmed', 'Over the size limit: confirmed'];
  const says = (...bullets) => ({ note: null, asked: [], limited: true, claims: cap.bodyClaims(`## WHAT\n\n${bullets.map(bullet => `- ${bullet}\n`).join('')}`) });
  const both = says('**Built on:** the page reader', '**Over the size limit:** the finder and its index only work together');
  const pass = (...lines) => report([`Verdict: PASS ${HEAD} tier=RISKY`, 'Rows: 54', ...lines], '**Why PASS:** it holds.');
  const write = (text, claims) => verdict(pc, text, { deps: { head: { read: () => claims } } });
  for (const [name, text, claims, want] of [
    ['neither', pass(), both, /add `Built on: confirmed`[\s\S]*add `Over the size limit: confirmed`/],
    ['one of two', pass(built), both, /^(?![\s\S]*add `Built on)[\s\S]*add `Over the size limit: confirmed`/],
    ['words that are not the line', pass('Built on: looks fine to me'), says('**Built on:** the page reader'), /"Built on: looks fine to me" does not read/],
    ['a line that denies', pass('Built on: not confirmed'), says('**Built on:** the page reader'), /does not read/],
    ['twice', pass(built, built), says('**Built on:** the page reader'), /has 2 "Built on" lines/],
    ['below the fields', report([`Verdict: PASS ${HEAD} tier=RISKY`, 'Rows: 54'], over), says(), /stands below the fields' first blank line/],
  ]) {
    const got = write(text, claims);
    assert.deepEqual([got.code, got.body], [1, null], name);
    assert.match(got.out, want, name);
  }
  const good = write(pass(built, over), both);
  assert.equal(good.code, 0, good.out);
  const read = g2.verdictFor([comment(good.body)], HEAD);
  assert.deepEqual(cap.unconfirmed(read.header, both.claims), [], 'the landing reads both');
  assert.equal(write(pass(), says()).code, 0, 'a description with neither bullet is asked nothing');
  assert.equal(write(report(GOOD), both).code, 0, 'a FAIL confirms nothing');
  // One that can land once its description is fixed owes the line the landing asks.
  const fail = (...lines) => report([`Verdict: FAIL ${HEAD} tier=RISKY`, 'Rows: 54', 'Carry: body-only uat=NOT_REQUIRED', ...lines], '**Why FAIL:** the description.');
  const stuck = write(fail(), both);
  assert.match(stuck.out, /a bullet a FAIL with a Carry line, which can land, confirms: check that it is true, then add `Over the size limit: confirmed` \(one that is not is a finding, and no Carry line\)/);
  assert.doesNotMatch(stuck.out, /add `Built on/);
  const carried = write(fail(over), both);
  assert.equal(carried.code, 0, carried.out);
  assert.equal(write(fail(), says('**Built on:** the page reader')).code, 0, 'the landing asks no other line');
  const comments = [comment(carried.body)];
  const body = '- **Over the size limit:** the finder and its index only work together\n\nRefs #5';
  assert.equal(cap.landingReview({ comments, verdict: g2.verdictFor(comments, HEAD), number: 5, body, limited: () => true }).state, 'ready');
  assert.equal(write(pass(), { note: 'Note: not read', asked: [] }).code, 0, 'an unread description is the note\'s to tell');
});

// Red when a repository with no size limit gets another answer than before the limit existed (PR 2406 G2 M1).
test('where no size limit is set the two bullets and their lines are ordinary words', t => {
  const pc = computer(t);
  fs.writeFileSync(path.join(pc.dir, process.platform === 'win32' ? 'gh.exe' : 'gh'), '');
  const contract = text => ({ status: 0, stdout: `HTTP/2.0 200 OK\r\n\r\n${JSON.stringify({ encoding: 'base64', content: Buffer.from(text).toString('base64') })}` });
  const none = { status: 1, stdout: 'HTTP/2.0 404 Not Found\r\n\r\n{}' };
  const limit = contract('{"growth":{"max_added_lines":300}}');
  // The opening line of a merged pull request of another repository, and a line about a product.
  const [real, product] = ['Built on the S2 pull request, which has merged; its reader is reused.', '- **Over the size limit:** an upload now gets a clear message'];
  const pass = (...lines) => [`Verdict: PASS ${HEAD} tier=RISKY`, 'Rows: 54', ...lines];
  const cases = [
    ['no contract', none, real, report(pass()), 0, /Verdict written/],
    ['a contract with no limit', contract('{"file_size":{}}'), product, report(pass()), 0, /Verdict written/],
    ['the words below the fields', none, 'x', report(pass(), 'Built on: the S2 pull request\n\nOver the size limit: an upload gets a message'), 0, /Verdict written/],
    ['the line as a field', none, 'x', report(pass('Built on: confirmed')), 1, /"Built on: confirmed" is not a field/],
    ['a limit', limit, real, report(pass()), 1, /add `Built on: confirmed`/],
    ['a limit, the words below the fields', limit, 'x', report(pass(), 'Built on: confirmed'), 1, /stands below the fields' first blank line/],
    ['not read, with a bullet', { status: 1, stdout: 'HTTP/2.0 502 Bad Gateway\r\n\r\n{}' }, product, report(pass()), 0, /Note: whether this repository limits what one pull request may add was not read, so confirm/],
    ['not read, with none', { status: 1, stdout: 'HTTP/2.0 502 Bad Gateway\r\n\r\n{}' }, 'x', report(pass()), 0, /^(?![^]*Note:)/],
  ];
  for (const [name, file, body, text, code, want] of cases) {
    const run = (program, args) => (args.some(arg => String(arg).includes('/contents/repo/contracts/census-ratchets.json')) ? file : { status: 0, stdout: `HTTP/2.0 200 OK\r\n\r\n${JSON.stringify({ head: { sha: HEAD }, body })}` });
    const got = verdict(pc, text, { deps: { head: new post.PullRequestHead({ environment: { PATH: pc.dir }, cwd: os.tmpdir(), run }) } });
    assert.equal(got.code, code, `${name}: ${got.out}`);
    assert.match(got.out, want, name);
  }
});

// Red when the head read loses its time limit or its note.
test('a moved or unread head is a note, never a refusal', t => {
  const pc = computer(t);
  fs.writeFileSync(path.join(pc.dir, process.platform === 'win32' ? 'gh.exe' : 'gh'), '');
  const answer = sha => `HTTP/2.0 200 OK\r\n\r\n${JSON.stringify({ head: { sha } })}`;
  const cases = [
    ['same head', { status: 0, stdout: answer(HEAD) }, /^(?![\s\S]*Note:)/],
    ['moved', { status: 0, stdout: answer('b'.repeat(40)) }, new RegExp(`Note: the pull request's head is now ${'b'.repeat(40)}`)],
    ['refused', { status: 1, stdout: 'HTTP/2.0 404 Not Found\r\n\r\n{}' }, /Note: the pull request's head was not read \(GitHub answered 404\).* give any "Always ask:" line of its description with --always-ask, and confirm its "Built on" and "Over the size limit" bullets/],
    ['slow', { error: Object.assign(new Error('late'), { code: 'ETIMEDOUT' }) }, /Note: the pull request's head was not read \(the read ran out of time\)/],
  ];
  for (const [name, result, want] of cases) {
    const limits = [];
    const head = new post.PullRequestHead({ environment: { PATH: pc.dir }, cwd: os.tmpdir(), run: (program, args, options) => { limits.push(options.timeout); return result; } });
    const got = verdict(pc, report(GOOD), { deps: { head } });
    assert.equal(got.code, 0, name);
    assert.match(got.out, want, name);
    assert.ok(limits.length >= 1 && limits.every(limit => limit > 0 && limit <= 60000), `${name} has its time limit`);
  }
});

// Red when the verdict drops a word the description or the reviewer gives, since a word taken out of the description
// after the review would then no longer ask.
test('a verdict carries every always-ask word: the reviewer\'s, and the description\'s even when it cannot be written as it stands', t => {
  const pc = computer(t);
  const { askedWords } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
  const words = (asked, extra = []) => {
    fs.rmSync(path.join(pc.dir, 'words.md'), { force: true });
    const run = call(pc, 'G2', ['verdict', '--pr', '5', '--repo', 'o/r', '--report', 'REPORT.md', '--out', 'words.md', ...extra], { ...stored(report(GOOD)), head: { read: () => ({ note: null, asked }) } });
    assert.equal(run.code, 0, run.out);
    const body = fs.readFileSync(path.join(pc.dir, 'words.md'), 'utf8');
    assert.equal(g2.verdictFor([comment(body)], HEAD).tier, 'RISKY', 'still the verdict the landing reads');
    return askedWords(body);
  };
  assert.deepEqual(words([]), []);
  assert.deepEqual(words(['Who can sign in'], ['--always-ask', 'Prices']), ['Who can sign in', 'Prices']);
  assert.deepEqual(words(['Prices'], ['--always-ask', 'Prices']), ['Prices'], 'said twice, kept once');
  assert.equal(words(['x'.repeat(500)]).length, 1, 'words nothing can hold still ask');
  assert.match(call(pc, 'G2', ['verdict', '--pr', '5', '--repo', 'o/r', '--report', 'REPORT.md', '--out', 'none.md', '--always-ask', ''], stored(report(GOOD))).out, /--always-ask takes an entry's words/);
});

// Red when old stamps are kept, or when a line of words goes with its stamp.
test('a G1 body gets exactly its own stamp, once, and the hook and the body pre-flight accept it', t => {
  const pc = computer(t);
  git(pc.dir, 'init', '--quiet', 'work');
  const cwd = path.join(pc.dir, 'work');
  const plain = '## WHY\n\nx\n\nTier: RISKY\nUAT: NOT_REQUIRED (tests)\nRefs #5\n';
  const body = (text, { chat = 'G1', extra = ['--pr', '5', '--repo', 'o/r'] } = {}) => {
    fs.writeFileSync(path.join(cwd, 'draft.md'), text);
    fs.rmSync(path.join(cwd, 'body.md'), { force: true });
    const run = call(pc, chat, ['body', '--body-file', 'draft.md', '--title', 'A change', '--out', 'body.md', ...extra], { cwd });
    return { ...run, body: fs.existsSync(path.join(cwd, 'body.md')) ? fs.readFileSync(path.join(cwd, 'body.md'), 'utf8') : null };
  };
  const want = plain.replace('UAT:', `${STAMP.G1}\nUAT:`);
  const cases = [
    ['none', plain, want],
    ['stale, kept in place', plain.replace('Tier', `${STAMP.G2}\nTier`), plain.replace('Tier', `${STAMP.G1}\nTier`)],
    ['two', `Route: UNVERIFIED\n${plain}${STAMP.G1}\n`, `${STAMP.G1}\n${plain}`],
    ['CRLF', plain.replace(/\n/g, '\r\n'), want.replace(/\n/g, '\r\n')],
    ['a UAT line only in code', `\`\`\`\nUAT: NOT_REQUIRED (x)\n\`\`\`\n${plain}`, `\`\`\`\nUAT: NOT_REQUIRED (x)\n\`\`\`\n${want}`],
  ];
  for (const [name, text, expected] of cases) {
    const got = body(text);
    assert.deepEqual([got.code, got.body], [0, expected], `${name}: ${got.out}`);
    assert.equal(body(got.body).body, got.body, `${name}: a second run changes nothing`);
    assert.deepEqual(prBody.lineProblems(got.body, {}), [], name);
  }
  const command = body(plain).out.trim().split('\n').at(-1);
  assert.equal(command, `gh pr edit 5 --repo o/r --body-file "${path.join(cwd, 'body.md').replace(/\\/g, '/')}"`);
  assert.equal(hook(pc, 'G1', command), null);
  assert.match(hook(pc, 'G1', command.replace('body.md', 'draft.md')) || '', /exactly one route stamp line/, 'control: the hook reads the file');
  assert.match(body(plain, { extra: [] }).out, /gh pr create[^\n]*\n--body-file "[^"]+body\.md"\n$/);
  // Refused before anything is written.
  for (const [name, text, chat, reason] of [
    ['words beside a stamp', `x\n${STAMP.G1} and more words\n${plain}`, 'G1', /line 2 holds a route stamp and other words/],
    ['a quoted stamp', `"${STAMP.G1}"\n${plain}`, 'G1', /line 1 holds/],
    ['a stamp behind a literal \\n', `x\\n${STAMP.G1}\n${plain}`, 'G1', /line 1 holds/],
    ['a review chat', plain, 'G2', /a G2 chat writes no pull request body/],
  ]) { const got = body(text, { chat }); assert.deepEqual([got.code, got.body], [1, null], name); assert.match(got.out, reason, name); }
  // The pre-flight's own refusal stands, and no command is printed.
  const failed = body(plain.replace(/UAT:.*\n/, ''));
  assert.equal(failed.code, 1);
  assert.match(failed.out, /Body not ready[\s\S]*no UAT line/);
  assert.doesNotMatch(failed.out, /gh pr edit/);
  fs.writeFileSync(path.join(cwd, 'draft.md'), Buffer.from([0x55, 0xff, 0x0a]));
  fs.rmSync(path.join(cwd, 'body.md'), { force: true });
  assert.match(call(pc, 'G1', ['body', '--body-file', 'draft.md', '--title', 'x', '--out', 'body.md'], { cwd }).out, /not UTF-8/);
});

// Red when the read-back's rows comparison is dropped, or narrowed to the first Rows line.
test('PR 2173 G2 L5: a reader that misreads any task\'s Rows line is refused by the read-back', () => {
  const text = report([...GOOD, 'Rows #1808: 69, 70', 'Rows #2069: 16']);
  const build = readRows => new post.VerdictPost({ stamp: STAMP.G2, link: 'https://github.com/owner/store/blob/abcdef0/R.md', readRows }).build(text).body;
  assert.match(build(rows.newestVerdict), /\nRows #1467: 135, 137 \(part\)\nRows #1808: 69, 70\nRows #2069: 16\n/, 'control: the real reader reads all three');
  for (const task of [1467, 1808, 2069]) {
    for (const [name, misread] of [['another task\'s line', read => read(task === 1467 ? 1808 : 1467)], ['no line', () => null]]) {
      const reader = (comments, options) => {
        const read = other => rows.newestVerdict(comments, { ...options, task: other }).rows;
        return { ...rows.newestVerdict(comments, options), rows: options.task === task ? misread(read) : read(options.task) };
      };
      assert.throws(() => build(reader), error => error instanceof post.Refused && /would not be read back as written: its Rows/.test(error.message), `#${task} read as ${name}`);
    }
  }
});

// Red when a refused body leaves its --out file behind: the same command, run again on the fixed draft, then stops on
// "already exists".
test('PR 2173 G2 L4: a refused body leaves no --out file, so the same command passes once its cause is fixed', t => {
  const pc = computer(t);
  git(pc.dir, 'init', '--quiet', 'work');
  const cwd = path.join(pc.dir, 'work');
  const out = path.join(cwd, 'body.md');
  const good = '## WHY\n\nx\n\nUAT: NOT_REQUIRED (tests)\nRefs #5\n';
  const body = (text, ...extra) => {
    fs.writeFileSync(path.join(cwd, 'draft.md'), text);
    return call(pc, 'G1', ['body', '--body-file', 'draft.md', '--title', 'A change', '--out', 'body.md', ...extra], { cwd });
  };
  for (const [name, refusal, want, fixed] of [
    ['the pre-flight', [good.replace(/UAT:.*\n/, '')], /no UAT line/, [good]],
    // This folder has no GitHub origin, so an edit needs --repo.
    ['a repository that cannot be told', [good, '--pr', '5'], /name the pull request's repository with --repo/, [good, '--pr', '5', '--repo', 'o/r']],
  ]) {
    const refused = body(...refusal);
    assert.equal(refused.code, 1, `${name}: ${refused.out}`);
    assert.match(refused.out, want, name);
    assert.equal(fs.existsSync(out), false, `${name} leaves no file`);
    const again = body(...fixed);
    assert.equal(again.code, 0, `${name}, run again: ${again.out}`);
    fs.rmSync(out);
  }
});

// Red when an --out that already exists is written over, or removed after a refusal.
test('an --out that already exists is refused and left as it was', t => {
  const pc = computer(t);
  const { file } = store(pc.dir, report(GOOD));
  const saved = fs.readFileSync(file, 'utf8');
  const kept = path.join(pc.dir, 'keep.md');
  fs.writeFileSync(kept, 'not ours\n');
  git(pc.dir, 'init', '--quiet', 'work');
  const cwd = path.join(pc.dir, 'work');
  const draft = path.join(cwd, 'draft.md');
  const plain = '## WHY\n\nx\n\nUAT: NOT_REQUIRED (tests)\nRefs #5\n';
  fs.writeFileSync(draft, plain);
  for (const [name, chat, argv, target, before, deps] of [
    ['the saved report', 'G2', ['verdict', '--pr', '5', '--repo', 'o/r', '--report', file, '--out', file], file, saved, {}],
    // A G0 chat's verdict is refused only by the hook, after the file is written.
    ['a file the hook refusal would remove', 'G0', ['verdict', '--pr', '5', '--repo', 'o/r', '--report', file, '--out', kept], kept, 'not ours\n', {}],
    ['the body draft', 'G1', ['body', '--body-file', 'draft.md', '--title', 'A change', '--out', 'draft.md'], draft, plain, { cwd }],
  ]) {
    const got = call(pc, chat, argv, deps);
    assert.equal(got.code, 1, `${name}: ${got.out}`);
    assert.match(got.out, /already exists/, name);
    assert.equal(fs.readFileSync(target, 'utf8'), before, `${name} is left as it was`);
  }
});

// Red when a chat that is no declared gate swaps the body's stamp for its own UNVERIFIED one.
test('a chat that is no declared gate leaves the body\'s stamp lines as they are', t => {
  const pc = computer(t);
  git(pc.dir, 'init', '--quiet', 'work');
  const cwd = path.join(pc.dir, 'work');
  const plain = '## WHY\n\nx\n\nTier: RISKY\nUAT: NOT_REQUIRED (tests)\nRefs #5\n';
  for (const [name, text] of [['a builder\'s stamp', plain.replace('UAT:', `${STAMP.G1}\nUAT:`)], ['no stamp', plain]]) {
    fs.writeFileSync(path.join(cwd, 'draft.md'), text);
    fs.rmSync(path.join(cwd, 'body.md'), { force: true });
    const got = call(pc, 'none', ['body', '--body-file', 'draft.md', '--title', 'A change', '--out', 'body.md', '--pr', '5', '--repo', 'o/r'], { cwd });
    assert.equal(got.code, 0, `${name}: ${got.out}`);
    assert.equal(fs.readFileSync(path.join(cwd, 'body.md'), 'utf8'), text, name);
  }
});

// Red when a field is trimmed or folded before it is read.
test('hostile shapes on the fields are refused', () => {
  const writer = new post.VerdictPost({ stamp: STAMP.G2, link: 'https://github.com/owner/store/blob/abcdef0/R.md' });
  const accepts = text => { try { writer.build(text); return true; } catch (error) { if (error instanceof post.Refused) return false; throw error; } };
  assert.equal(accepts(report(GOOD)), true);
  const marks = hostile.cases(['line-breaks', 'invisible', 'free-text'], ['text']);
  // On each field: the mark after the line, and before it.
  const shapes = GOOD.flatMap((line, at) => marks.flatMap(mark => [`${line}${mark.text}`, `${mark.text}${line}`].map((changed, side) => ({ id: `${at}-${side}-${mark.id}`, text: report(GOOD.map((own, index) => (index === at ? changed : own))) }))));
  // A carriage return right before the line feed is that line's CRLF end.
  hostile.expectDefaultDeny(assert, accepts, shapes, { allow: GOOD.map((_, at) => `${at}-0-cr-in-text`) });
  const fields = GOOD.join('\n');
  // CRLF is an ordinary saved file; every other line break is not.
  hostile.expectDefaultDeny(assert, accepts, hostile.variants(fields).filter(shape => shape.id !== 'tabs').map(shape => ({ ...shape, text: report([shape.text]) })), { allow: ['crlf'] });
  hostile.expectDefaultDeny(assert, accepts, [...GOOD.keys()].flatMap(at => [' ', '  ', '- ', '> ', '**'].map(lead => ({ id: `${at}${lead}`, text: report(GOOD.map((line, index) => (index === at ? `${lead}${line}` : line))) }))));
});

// PR 2203 G2 L1 to L4: --out is this run's own from an exclusive create to the end. The hook and the saved report are
// stand-ins, so each case can make a file appear, a write fail or a removal fail at one exact point.
function bench(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'own-out-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  git(dir, 'init', '--quiet');
  fs.writeFileSync(path.join(dir, 'draft.md'), '## WHY\n\nx\n\nUAT: NOT_REQUIRED (tests)\nRefs #5\n');
  const out = path.join(dir, 'out.md');
  const stamp = { body: { gate: 'G1', stamp: STAMP.G1 }, verdict: { gate: 'G2', stamp: STAMP.G2 } };
  const saved = { origin: () => 'o/r', read: () => ({ text: report([`Verdict: PASS ${HEAD} tier=RISKY`, 'Rows: none']), link: 'https://github.com/o/s/blob/abcdef0/R.md' }) };
  const run = (command, { decision = () => {}, refusal = () => null, to = 'out.md' } = {}) => {
    let text = '';
    const io = { write: more => { text += more; } };
    const argv = command === 'body' ? ['body', '--body-file', 'draft.md', '--title', 'A', '--out', to] : ['verdict', '--pr', '5', '--report', 'R.md', '--out', to];
    const code = post.main(argv, { cwd: dir, stdout: io, stderr: io, report: saved, head: { read: () => ({ note: null, asked: [] }) }, hook: { decision: () => { decision(); return stamp[command]; }, refusal } });
    return { code, text };
  };
  return { out, run };
}

for (const command of ['body', 'verdict']) {
  // Red when --out is written without an exclusive create: a file another program made there mid-run is written over,
  // then removed when the hook refuses.
  test(`PR 2203 G2 L1 ${command}: a file that appears at --out mid-run is neither written over nor removed`, t => {
    const { out, run } = bench(t);
    for (const [name, refusal] of [['the hook passes', () => null], ['the hook refuses', () => 'no']]) {
      fs.rmSync(out, { force: true });
      const got = run(command, { decision: () => fs.writeFileSync(out, 'not ours\n'), refusal });
      assert.equal(got.code, 1, `${name}: ${got.text}`);
      assert.match(got.text, /appeared while this ran/, name);
      assert.equal(fs.readFileSync(out, 'utf8'), 'not ours\n', `${name}: left as it was`);
    }
  });

  // Red when a write that fails part way leaves its part: the retry then stops on "already exists".
  test(`PR 2203 G2 L2 ${command}: a write that fails part way leaves no file, so the same command runs again`, t => {
    const { out, run } = bench(t);
    const real = fs.writeFileSync;
    t.mock.method(fs, 'writeFileSync', (file, data, options) => {
      if (file !== out) return real(file, data, options);
      real(file, String(data).slice(0, 10), options);
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' });
    });
    const failed = run(command);
    t.mock.restoreAll();
    assert.notEqual(failed.code, 0, failed.text);
    assert.equal(fs.existsSync(out), false, 'no part is left');
    const again = run(command);
    assert.equal(again.code, 0, again.text);
  });

  // Red when a failed removal escapes as a stack trace, or its message hides the refusal's cause.
  test(`PR 2203 G2 L3 ${command}: when the refused file cannot be removed, both the cause and the file are told`, t => {
    const { out, run } = bench(t);
    const real = fs.rmSync;
    t.mock.method(fs, 'rmSync', (file, options) => {
      if (file === out) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM', syscall: 'rm' });
      return real(file, options);
    });
    const got = run(command, { refusal: () => 'THE CAUSE' });
    t.mock.restoreAll();
    assert.equal(got.code, 1, got.text);
    assert.match(got.text, /Not written: THE CAUSE/);
    assert.match(got.text, /out\.md could not be removed \(EPERM\): delete it before you run this again/);
  });

  // Red when the branch stops marking its file as this run's own: the refused file then stays to be posted by mistake.
  test(`PR 2203 G2 L4 ${command}: a file the hook refuses is removed`, t => {
    const { out, run } = bench(t);
    const got = run(command, { refusal: () => 'no' });
    assert.equal(got.code, 1, got.text);
    assert.equal(fs.existsSync(out), false);
  });
}

// PR 2242 G2 L1: a run stopped part way. Red when the body's file is made before its pre-flight runs: the pre-flight is most
// of a run, so a run stopped there left an empty file and the same command was refused. The pre-flight writes its
// default guard config right before the guard runs; at that moment no file stands at --out.
test('PR 2242 G2 L1 body: no file stands at --out while the pre-flight runs, so a run stopped there leaves none', t => {
  const { out, run } = bench(t);
  const real = fs.writeFileSync;
  const during = [];
  t.mock.method(fs, 'writeFileSync', (file, data, options) => {
    if (typeof file === 'string' && path.basename(file) === 'personal-data-guard.json') during.push(fs.existsSync(out));
    return real(file, data, options);
  });
  const got = run('body');
  t.mock.restoreAll();
  assert.equal(got.code, 0, got.text);
  assert.deepEqual(during, [false], 'the guard ran once, with no file at --out');
  assert.match(fs.readFileSync(out, 'utf8'), /UAT: NOT_REQUIRED/);
});

// Red when the refusal of an empty --out does not say a stopped run may have left it, or says so of a file with text.
for (const command of ['body', 'verdict']) {
  test(`PR 2242 G2 L1 ${command}: an empty --out, as a stopped run leaves it, is named in the refusal and left as it was`, t => {
    const { out, run } = bench(t);
    fs.writeFileSync(out, '');
    const empty = run(command);
    assert.equal(empty.code, 1, empty.text);
    assert.match(empty.text, /already exists and is empty, as a run of this command stopped part way leaves it: delete it if that is what it is, or name a new file/);
    assert.equal(fs.readFileSync(out, 'utf8'), '');
    fs.writeFileSync(out, 'not ours\n');
    const full = run(command);
    assert.equal(full.code, 1, full.text);
    assert.match(full.text, /already exists\. Name a new file/);
    assert.doesNotMatch(full.text, /is empty/);
    assert.equal(fs.readFileSync(out, 'utf8'), 'not ours\n');
  });
}

// Red when a body the pre-flight refuses removes whatever stands at --out: the run made no file, so a file another
// program made there mid-run is not its own.
test('PR 2242 G2 L1 body: a file that appears mid-run is left as it was when the pre-flight refuses', t => {
  const { out, run } = bench(t);
  fs.writeFileSync(path.join(path.dirname(out), 'draft.md'), '## WHY\n\nx\n\nRefs #5\n');
  const got = run('body', { decision: () => fs.writeFileSync(out, 'not ours\n') });
  assert.equal(got.code, 1, got.text);
  assert.match(got.text, /no UAT line/);
  assert.equal(fs.readFileSync(out, 'utf8'), 'not ours\n');
});

// PR 2242 G2 L2. Red when a body write that fails part way, whose part cannot be removed, does not name the file to delete.
test('PR 2242 G2 L2 body: a failed write whose part cannot be removed names the file to delete', t => {
  const { out, run } = bench(t);
  const [write, remove] = [fs.writeFileSync, fs.rmSync];
  t.mock.method(fs, 'writeFileSync', (file, data, options) => {
    if (file !== out) return write(file, data, options);
    write(file, String(data).slice(0, 10), options);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' });
  });
  t.mock.method(fs, 'rmSync', (file, options) => {
    if (file === out) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM', syscall: 'rm' });
    return remove(file, options);
  });
  const got = run('body');
  t.mock.restoreAll();
  assert.equal(got.code, 2, got.text);
  assert.match(got.text, /could not be written to .*out\.md: ENOSPC/);
  assert.match(got.text, /out\.md could not be removed \(EPERM\): delete it before you run this again/);
});

// PR 2258 G2 L1. Red when an --out folder the file cannot be made in is found only once the file is written: the body
// then fails after its whole pre-flight, with exit 2. Both commands refuse it with exit 1 before the hook is asked.
for (const command of ['body', 'verdict']) {
  test(`PR 2258 G2 L1 ${command}: an --out folder that is missing or not writable is refused before the pre-flight`, t => {
    const { out: beside, run } = bench(t);
    // The draft and the report stay where they are; only the folder --out names is missing or refused.
    const parent = path.join(path.dirname(beside), 'posts');
    const out = path.join(parent, 'out.md');
    fs.mkdirSync(parent);
    const asked = [];
    const real = fs.accessSync;
    const away = () => fs.renameSync(parent, `${parent}-away`);
    const back = () => { fs.rmSync(parent, { force: true }); fs.renameSync(`${parent}-away`, parent); };
    const file = () => { away(); fs.writeFileSync(parent, 'a file\n'); };
    for (const [name, make, undo, want, to = 'posts/out.md'] of [
      ['a missing folder', away, back, /out\.md is in a folder that does not exist/],
      // Linux reads both as ENOTDIR, Windows as missing.
      ['a file where the folder should be', file, back, /out\.md is in a folder that does not exist/],
      ['a file where a folder above it should be', file, back, /deeper\/out\.md is in a folder that does not exist/, 'posts/deeper/out.md'],
      // A real permission refusal needs another account on Windows, so the folder check is told no as the system would.
      ['a folder this run cannot write to', () => t.mock.method(fs, 'accessSync', (file, mode) => {
        if (file === parent && mode === fs.constants.W_OK) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES', syscall: 'access' });
        return real(file, mode);
      }), () => t.mock.restoreAll(), /out\.md is in a folder this run cannot write to \(EACCES\)/],
    ]) {
      make();
      let got;
      try { got = run(command, { decision: () => asked.push(name), to }); } finally { undo(); }
      assert.equal(got.code, 1, `${name}: ${got.text}`);
      assert.match(got.text, /^Not written: --out /, name);
      assert.match(got.text, want, name);
      assert.deepEqual(asked, [], `${name}: refused before the hook and the pre-flight`);
      assert.equal(fs.existsSync(out), false, `${name}: no file`);
    }
    // The folder back as it was, the same command runs.
    const again = run(command, { to: 'posts/out.md' });
    assert.equal(again.code, 0, again.text);
  });
}

// Red when an unexpected error's failed removal is not said before the error is thrown on.
for (const command of ['body', 'verdict']) {
  test(`PR 2242 G2 L2 ${command}: an unexpected error whose file cannot be removed still names the file`, t => {
    const { out } = bench(t);
    const real = fs.rmSync;
    t.mock.method(fs, 'rmSync', (file, options) => {
      if (file === out) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM', syscall: 'rm' });
      return real(file, options);
    });
    let text = '';
    const io = { write: more => { text += more; } };
    const argv = command === 'body' ? ['body', '--body-file', 'draft.md', '--title', 'A', '--out', 'out.md'] : ['verdict', '--pr', '5', '--report', 'R.md', '--out', 'out.md'];
    const stamp = command === 'body' ? { gate: 'G1', stamp: STAMP.G1 } : { gate: 'G2', stamp: STAMP.G2 };
    const saved = { origin: () => 'o/r', read: () => ({ text: report([`Verdict: PASS ${HEAD} tier=RISKY`, 'Rows: none']), link: 'https://github.com/o/s/blob/abcdef0/R.md' }) };
    assert.throws(() => post.main(argv, { cwd: path.dirname(out), stdout: io, stderr: io, report: saved, head: { read: () => ({ note: null, asked: [] }) },
      hook: { decision: () => stamp, refusal: () => { throw new TypeError('a bug'); } } }), /a bug/);
    t.mock.restoreAll();
    assert.match(text, /out\.md could not be removed \(EPERM\): delete it before you run this again/);
  });
}
