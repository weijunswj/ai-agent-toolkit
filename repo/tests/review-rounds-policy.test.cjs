'use strict';

// Review-round rules: G0 slices with acceptance tests, the builder's same-session self-check,
// finding severities (High and Medium block; every finding is fixed now, a row on its task, an accepted
// risk or a new task: follow-ups stay on their task, INT-TK421-1428 and 1431), rechecks scoped to the fix,
// and small fixes batched into the next slice. Limits stop review looping: a blocker needs proof,
// rechecks after a FAIL are scope-locked, and a PR gets two G2 rounds; from round 2 only a proved High or
// a known material shipping-floor defect blocks, so each other finding gets a tagged task row.
// The negative checks stop a later edit from quietly letting proved High findings or shipping-floor
// defects through, or bringing back the owner card that let rounds run on.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { controllerText } = require('./support/controller-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const flat = text => text.replace(/\s+/g, ' ');

const GATE = flat(read('repo/contracts/agent-rules/gate-rules.md'));
const CONTROLLER = flat(controllerText());
const DELIVERY = flat(read('repo/docs/TOOLKIT-DELIVERY.md'));
const SKILL = flat(read('repo/contracts/claude-projects/web-controller-projects/SKILL.md'));

test('G0 returns small slices with acceptance tests', () => {
  assert.match(GATE, /small slices \(one reviewable PR each\) with acceptance tests \(action, expected result, test file\)/);
  assert.match(DELIVERY, /small slices, one reviewable PR each, and writes each slice's acceptance tests/);
});

test('G1 self-checks in the same session and that replaces no review', () => {
  assert.match(GATE, /self-checks its diff against the G2 review section in the same session/);
  assert.match(GATE, /this replaces no review/);
  assert.match(DELIVERY, /self-checks its diff against the gate rules' G2 review section in the same session/);
});

test('High and Medium findings block; Low never blocks and is recorded', () => {
  assert.match(GATE, /High breaks an agreed criterion or the safety floor/);
  assert.match(GATE, /Medium is a plausible supported-path break/);
  assert.match(GATE, /both block/);
  assert.match(GATE, /Low is the rest and never blocks\. Each finding is fixed now, a row on its task, an accepted risk or a new task \(delivery contract, Follow-ups\)\./);
  // Lows as rows (#1030 S3, INT-TK421-1643): each Low is marked row, fix or text; round 1 fixes then=fix Lows,
  // Mediums and Highs (from round 2 the round cap rows them), and row and text Lows of any round are rowed.
  assert.match(GATE, /Each Low's `Finding:` line ends `then=row`, `then=fix` \(a real defect in new code\) or `then=text` \(PR body or wording: the controller fixes it, ticks its row\)\. A `rare-untested` Low.* Round 1 fixes `then=fix` Lows, Mediums and Highs; every round's row and text Lows get rows before merge\./);
  // Lows no longer each open a follow-up record or a Lows-only child.
  assert.doesNotMatch(GATE, /joins one follow-up record per PR|Lows to one in Later/);
  assert.doesNotMatch(GATE, /Medium[^.;]*never blocks/);
  assert.doesNotMatch(GATE, /High[^.;]*never blocks/);
  assert.match(DELIVERY, /\| Current ship blocker \(High or Medium\) \|/);
  assert.match(DELIVERY, /\| Follow-up \(Low\) \|[^\n]*fixed now in the PR, a row on the same task, an accepted risk or a new task \(section 3, Follow-ups stay on their task\)/);
  assert.match(DELIVERY, /\| Optional \(Low\) \|/);
  assert.match(DELIVERY, /review, custody, integration, publication, installation, Core release and parent completion separately/);
});

// #1467 row 238, INT-TK421-1807: 51 of one task's 68 rows came from reviews, at least 15 never seen to happen.
test('a rare untested Low is a row only with proof, and a guard, work or data, secret or people one always: both texts, the form and the readers say one thing', () => {
  assert.match(GATE, /A `rare-untested` Low is a row only with a `Proof:` line \(a failing input or traced real path\), else an `Accepted:` line with its reason: no row, no hold\. One that may loosen a safety guard, lose work or data, show a secret or harm anyone who uses or relies on what the repository makes in a way trying again would not put right, or in doubt, is always a row\. An accepted one \(`toolkit-lookup\.cjs --accepted <file or family>`\) is listed again only if seen\./);
  assert.match(DELIVERY, /with no failing input and no real path traced to where it breaks: one line of accepted risk with its reason in the review record, with no row and no task/);
  assert.match(DELIVERY, /One that may loosen a safety guard, lose work or data, show a secret or harm anyone who uses or relies on what the repository makes in a way that trying again would not put right \(a wrong result somebody acts on, an action that cannot be taken back, something they cannot finish\) always gets a row, proof or not, and is never accepted; in doubt, it is a row\./);
  assert.match(DELIVERY, /The same test holds for a finding the builder or the controller names, such as a known limit in a pull request body/);
  for (const text of [GATE, DELIVERY]) assert.doesNotMatch(text, /default: a task row|rare or theoretical: one line/);
  // The lines the texts name are the ones the shared reader takes.
  const cap = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/review-cap.cjs'));
  for (const word of ['rare-untested', 'not=guard,data,secret,people', 'safety guard, lose work or data, show a secret or harm anyone who uses or relies on what the repository makes']) assert.ok(cap.ACCEPTED_FORMAT.includes(word), word);
  assert.match(cap.PROOF_FORMAT, /failing input or the traced real path.*in doubt, use it/);
  // The owner's kind is lost work or data (INT-TK421-1812, INT-TK421-1813): no text that names it leaves out the work.
  const said = ['repo/contracts/agent-rules/gate-rules.md', 'repo/contracts/agent-rules/controller-enforcement-map.json', 'repo/contracts/claude-projects/web-controller-projects/SKILL.md', 'repo/controller/gates.md',
    'repo/docs/TOOLKIT-DELIVERY.md', 'repo/docs/HOW-TO-USE.md', 'repo/scripts/toolkit-gate-post.cjs', 'skills/github-program-reconciler/scripts/review-cap.cjs', 'skills/github-program-reconciler/SKILL.md'];
  for (const file of said) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/not=guard,data,secret,people/g, ''), /\blose data\b|\bguards?, data\b/, file);
  for (const text of [cap.PROOF_FORMAT, fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-gate-post.cjs'), 'utf8')]) assert.match(text, /`?data`? is work or data/);
});

// PR 2367 G2 L3: making room in the gate rules must not narrow a rule said nowhere else.
test('three gate rules keep their full reach: a fast path, the rows whose code changed, and harnesses that must be able to read', () => {
  assert.match(GATE, /an early return or fast path in changed code still runs the generic guards first \(identity, path, secret, personal-data, approval\), or a test shows they are not needed\./);
  assert.match(GATE, /On a delta, run the rows whose code changed and one smoke row per mode\./);
  assert.match(GATE, /All harnesses must be able to read them\./);
});

test('correction rechecks review the fix, and post-PASS deltas are unchanged', () => {
  assert.match(GATE, /review the fix commits, closed findings and dependent invariants, widening to the whole diff only where a fix reaches beyond them/);
  assert.match(GATE, /Each delta G2 covers the whole diff since the last PASS/);
  assert.match(GATE, /rechecks target corrected boundary families rather than restarting discovery/);
});

// INT-TK421-1727: a fix round often left a second case of the same fault for the next review to find.
test('a fix round carries the sibling check: the rule each finding broke, checked over the rest of the pull request', () => {
  assert.match(GATE, /\*\*Sibling check:\*\* after a review owing fixes, the builder writes in the PR the rule each finding broke and checks the rest of the PR against it before returning; the fix brief says so\./);
  assert.match(GATE, /First list every route to a security finding's invariant and fix them together, with positive and negative controls\./);
  // Each place that briefs a fix round asks for it: the controller's rules, the Projects briefs, the turn-end step.
  assert.match(CONTROLLER, /return the coherent blocker set to the builder, asking for the gate rules' sibling check\./);
  assert.match(SKILL, /every fix brief asks for the sibling check/);
  const { reasonText } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'));
  assert.match(reasonText([{ key: 'fixdue:1:a:b', section: 'fixdue', text: 'PR #1' }], [], 'node programme.cjs'), /Send each builder its findings this turn [^\n]*ask for the sibling check \(gate rules\)/);
});

test('CONTROLLER maps severities, scopes rechecks and batches small fixes', () => {
  assert.match(CONTROLLER, /Round 1 Mediums and `then=fix` Lows owe a fix; other Lows are rows, or accepted with no row\./);
  assert.match(CONTROLLER, /ship blocker \(High or Medium, gate rules\), follow-up \(Low or `POST_SHIP`: fixed in the PR, a row on its task, an accepted risk or a new task; delivery contract, Follow-ups\)/);
  assert.doesNotMatch(CONTROLLER, /one record per PR|in Later when it holds only Lows/);
  // A follow-up row on its own task starts within 3 days; the polish child waits until it is full.
  assert.match(CONTROLLER, /a follow-up row on its own task starts within 3 days/);
  assert.doesNotMatch(CONTROLLER, /polish child[^.]*within 3 days|child work starts within/);
  assert.match(CONTROLLER, /fresh rechecks target fix commits/);
  assert.match(CONTROLLER, /\*\*Batch small fixes:\*\* a small fix joins the lane's next slice not yet in review/);
  assert.match(CONTROLLER, /the slice takes its highest tier/);
  assert.match(CONTROLLER, /Plausible supported-path violations or critical missing proof block/);
});

test('Projects briefs keep review rounds short', () => {
  assert.match(SKILL, /\*\*Briefs keep review rounds short\.\*\*/);
  assert.match(SKILL, /Relay `then=row` Lows in one line, never as a blocker; `then=fix` Lows and Mediums: the builder; fix `then=text` Lows yourself, tick their rows; `Accepted:` owe none\./);
  assert.match(SKILL, /unless `CONTROLLER\.md` batching lets it go alone \(a default-branch repair, a safety-floor gap or a fix that unblocks work\)/);
});

test('a blocking finding needs proof; unproven Medium is Low, unproven High goes to the owner', () => {
  assert.match(GATE, /both block only with proof: a failing test or a supported-path trace with the reason \(missing proof: name what is absent\)/);
  assert.match(GATE, /An unproven Medium becomes Low; an unproven High goes to the owner and does not block alone/);
  assert.doesNotMatch(GATE, /unproven High[^.;]*(becomes Low|is dropped|joins the follow-up)/);
  assert.match(DELIVERY, /the failing test or trace proving it \(an unproven Medium is a follow-up; an unproven High goes to the owner\)/);
  assert.match(CONTROLLER, /Plausible supported-path violations or critical missing proof block/);
});

test('rechecks after a FAIL are scope-locked; proved High on untouched code still blocks', () => {
  assert.match(GATE, /\*\*Scope lock:\*\* after a FAIL, rechecks review only the fix commits, earlier findings and what the fixes reach; a new finding on code no fix touched blocks only if High and proved, else is a Low\./);
  assert.match(SKILL, /every recheck brief names the fix commits, the findings they close, the scope lock and the PR's round count/);
  assert.match(DELIVERY, /Rechecks after a FAIL are scope-locked to the fix/);
});

test('round cap: two G2 rounds, then only a proved High or a shipping-floor defect blocks', () => {
  assert.match(GATE, /\*\*Round cap:\*\* a PR gets two G2 rounds \(`Toolkit-G2:` verdicts, deltas included\)\. From round 2 only a proved High or a known material shipping-floor defect blocks; else the verdict passes and each `Finding:` gets a `PR <n> G2 <id>` row\. Any further round rechecks only an open blocker's fix or a later RISKY delta\./);
  assert.match(GATE, /after two NOT PASSED rechecks of one family a consolidated root-cause reassessment comes first/);
  assert.match(CONTROLLER, /Count each PR's G2 rounds; from round 2 sort open non-floor Mediums the same way, and with no blocker open send the PR to the train \(gate rules' round cap\)/);
  assert.match(SKILL, /the scope lock and the PR's round count \(gate rules' round cap\)/);
  assert.match(DELIVERY, /From a PR's second G2 round only a proved High or a known material shipping-floor defect holds it; other open Mediums and Lows are sorted as Follow-ups below says \(gate rules' round cap\)/);
  assert.match(DELIVERY, /Rechecks after a FAIL are scope-locked to the fix, and from a PR's second round only a proved High or a known material shipping-floor defect blocks \(the gate rules' round cap\)/);
  // The owner card that let rounds run on is gone everywhere the rule is stated.
  for (const [name, text] of Object.entries({ GATE, CONTROLLER, SKILL, DELIVERY })) {
    assert.doesNotMatch(text, /round-cap card|two FAIL verdicts|two-FAIL|at two FAILs|one more round|FAIL verdict comments; at two/, name);
    // The shipping floor is not the safety floor, and High covers only the latter, so the cap never says High alone blocks.
    assert.doesNotMatch(text, /only a proved High (blocks|holds)/, name);
  }
  // The shipping floor still blocks in every round: the cap must never send a floor defect to a follow-up.
  assert.match(GATE, /Known material defects in the floor block\./);
  // Capture the cap's own line only (unflattened text), so the hook-changes section that follows never leaks in.
  const cap = read('repo/contracts/agent-rules/gate-rules.md').match(/\*\*Round cap:\*\*[^\n]*/)[0];
  assert.doesNotMatch(cap, /High[^.;:]*(follow-up|never blocks|Later|Now)/);
  assert.doesNotMatch(cap, /floor[^.;]*(follow-up|Later|Now)/);
  assert.match(GATE, /An unproven Medium becomes Low; an unproven High goes to the owner and does not block alone/);
});

// Follow-ups stay on their task (INT-TK421-1428, 1431): one home, the delivery contract, which the
// gate rules, the controller and the governed rules point to.
test('follow-ups stay on their task: four ways to sort, a concrete trigger for likely, at most 3 added rows', () => {
  for (const line of [/\*\*Fix now:\*\* real, likely and small: fixed in the PR before merge, with a short recheck\./,
    /\*\*Row:\*\* real, likely and bigger, with the same goal: a new row on the same task, taken by its next slice\. At most 3 rows are added after the plan is confirmed; a 4th goes to the owner to decide, else it is accepted\./,
    /\*\*Accept:\*\* rare and never seen to happen, with no failing input and no real path traced to where it breaks: one line of accepted risk with its reason in the review record, with no row and no task\..* An accepted risk never reopens the task on its own; seen to happen later, it is a new real finding that names the earlier one\./,
    /\*\*New task:\*\* a different area or files, its own design, a blocker outside the task, or a task already closed\./,
    /A finding is likely only with a concrete trigger: seen in practice, or on a normal everyday path\./,
    /The one rolling polish child \(title starts `Polish`, at most 8 rows\) takes only leftovers from closed tasks/]) assert.match(DELIVERY, line);
  assert.match(flat(read('repo/contracts/agent-rules/toolkit-governed-rules.md')), /follow-ups stay on their task, per the delivery contract/);
  assert.doesNotMatch(flat(read('repo/contracts/agent-rules/toolkit-governed-rules.md')), /follow-up sibling/);
});

// #1509: the old queue bands (Now and Later children) are gone from rules, docs, skills and schema;
// the board's NOW status bands stay. The changelog keeps its history.
test('no rule, doc, skill or schema text describes the old Now and Later bands', () => {
  const files = ['repo/contracts/agent-rules/toolkit-governed-rules.md', 'repo/contracts/agent-rules/gate-rules.md', 'repo/contracts/agent-rules/global-rules.md',
    'repo/CONTROLLER.md', ...fs.readdirSync(path.join(ROOT, 'repo/controller')).map(name => `repo/controller/${name}`), 'repo/docs/TOOLKIT-DELIVERY.md',
    'skills/github-program-reconciler/SKILL.md', 'repo/contracts/claude-projects/web-controller-projects/SKILL.md',
    'repo/contracts/claude-projects/web-controller-projects/reference/periodic-runs.md', 'repo/contracts/programme-state/parent-state-v1.schema.json'];
  for (const rel of files) assert.doesNotMatch(flat(read(rel)), /Now, then Later|\bNow child|\bNow children|Later or optional|Later polish|Later\/optional|\bBATCH_NEXT\b(?![^.]*(?:reads|older|stored))/, rel);
});

// Tests that can fail: the global "Tests first" principle names behavioural asserts, a red-first test for
// every bug fix (UAT finds too) and the release rerun; G2 rejects a test that cannot fail on a broken build.
test('tests first: every bug fix gets a red-first test, asserts behaviour, and a release reruns every passing test', () => {
  const principle = flat(read('repo/contracts/agent-rules/global-rules.md')).match(/- \*\*Tests first:\*\*.*?(?= - \*\*)/);
  assert.ok(principle, 'the global rules keep a Tests first principle');
  assert.match(principle[0], /every bug fix, UAT finds too, gets a permanent red-first test before merge, end-to-end first/);
  assert.match(principle[0], /via the real path with realistic inputs, asserting behaviour, not just that something exists;/);
  assert.match(principle[0], /A release reruns every passing test on the candidate; one that passed before and fails now blocks it unless the PR names it as intended\./);
});

test('G2 rejects a test that cannot fail on a broken build and checks the release UAT checklist', () => {
  const bullet = read('repo/contracts/agent-rules/gate-rules.md').match(/^- \*\*Tests that can fail:\*\*[^\n]*/m);
  assert.ok(bullet, 'the gate rules hold a Tests that can fail bullet');
  // It sits in the G2 review section, beside the no-weakening proof.
  const g2 = read('repo/contracts/agent-rules/gate-rules.md').split(/^## /m).find(part => part.startsWith('G2 review'));
  assert.ok(g2.includes(bullet[0]), 'the bullet is in the G2 review section');
  assert.equal(bullet[0], '- **Tests that can fail:** reject a new test that passes on the old build, unless it guards a contract the change keeps, and one that only checks that something exists, such as `.first()` on a control every block has. A PR that adds or changes a visible feature updates the repository\'s release UAT checklist where it has one.');
});

test('the controller answers status questions from programme.cjs status, never row counts alone', () => {
  assert.match(flat(read('repo/CONTROLLER.md')), /answer any status, progress or what's-left question from `programme\.cjs status`, never row counts alone/);
});
