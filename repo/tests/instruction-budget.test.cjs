'use strict';

// The Codex byte limit on always-loaded instruction text. Codex reads the whole user-level AGENTS.md
// (the owner's own sections plus the Toolkit global block) and the repository's AGENTS.md up to
// project_doc_max_bytes (32 KiB by default). Open-source Codex counts only the repository files, but
// Codex desktop 26.1016 cut the repository rules off where both files together reached 32 KiB (UAT,
// 22 October 2026). With the owner's yes, setup raises the limit to 65536, so the budget is checked
// against the raised limit with a realistic hand-written user section, with CRLF for headroom. Owner
// record INT-TK421-1686 sets each hard cap just under a real harness cutoff, at about 95% of it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { renderBlock } = require('../scripts/toolkit-managed-block.cjs');
const { globalRulesBlock } = require('../scripts/toolkit-global-rules.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const RAISED_LIMIT = 64 * 1024;
const HARD_CAP = 0.95;
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const crlfBytes = text => Buffer.byteLength(text.replace(/\n/g, '\r\n'));

const GLOBAL = renderBlock(globalRulesBlock(ROOT));
const ROOT_AGENTS = read('AGENTS.md');
const GOVERNED = read('repo/contracts/agent-rules/toolkit-governed-rules.md');
// A hand-written user section about the size of the owner's own ~/.codex/AGENTS.md (4,924 bytes).
const USER_SECTION = `# My rules\n${'- A hand-written preference line of a typical length here.\n'.repeat(85)}`;

test('a realistic user file, the global block and root AGENTS.md fit the raised Codex limit, with CRLF', () => {
  assert.ok(crlfBytes(USER_SECTION) >= 4900, 'the user section is realistic');
  const combined = `${USER_SECTION}\n${GLOBAL}\n\n${ROOT_AGENTS}`;
  assert.ok(crlfBytes(combined) <= Math.floor(RAISED_LIMIT * HARD_CAP), `combined ${crlfBytes(combined)} bytes, cap ${Math.floor(RAISED_LIMIT * HARD_CAP)}`);
  // The last line of root AGENTS.md must fall inside the bytes Codex reads.
  const lastLine = ROOT_AGENTS.trimEnd().split('\n').pop();
  assert.ok(Buffer.from(combined.replace(/\n/g, '\r\n')).subarray(0, RAISED_LIMIT).toString('utf8').includes(lastLine));
  // After the rules audit moved the gate mechanics out, the three files sit just over the 32 KiB
  // default, so setup keeps offering the raise rather than relying on the default.
  assert.match(fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-global-rules.cjs'), 'utf8'), /const DOC_LIMIT_TARGET = 65536;/);
});

// Toolkit sets no byte caps of its own on always-loaded or controller text (the global block and the n8n
// adapter it carries, the governed rules, root AGENTS.md, CONTROLLER.md and its pages, the takeover
// playbook, the Claude Projects instruction block): owner record INT-TK421-1686 (9 December) removed
// them, and the 22,350 raise in INT-TK421-1684, because every raise was granted anyway. The Codex limit
// above and Claude Code's startup size warning below are real harness cutoffs and stay; the gate rules
// cap and the Projects skill budget below are kept by owner record INT-TK421-1690 (10 December), which
// lists them with the Codex check and DOC_LIMIT_TARGET as INT-TK421-1686's kept list.

// Claude Code's startup size warning, measured in the installed build (2.1.329, 10 December 2026, by
// reading its bundled code, not by running it): it warns on an instruction file (user, project, local or
// managed CLAUDE.md, a project AGENTS.md included) over max(40,000, context tokens x 0.05 x 3 or 4)
// characters, so 40,000 characters at the smallest context, and on files that together pass
// max(120,000, that per-file limit). Characters are JavaScript string length. The cap sits at 95% of the
// smallest per-file limit, so the two files Toolkit shapes also stay far under the total.
const CLAUDE_FILE_WARNING = 40000;
test('the user CLAUDE.md with the global block, and root AGENTS.md, stay under Claude Code\'s startup size warning', () => {
  const cap = Math.floor(CLAUDE_FILE_WARNING * HARD_CAP);
  const userFile = `${USER_SECTION}\n${GLOBAL}\n`;
  assert.ok(userFile.length <= cap, `user CLAUDE.md ${userFile.length} characters, cap ${cap}`);
  assert.ok(ROOT_AGENTS.length <= cap, `root AGENTS.md ${ROOT_AGENTS.length} characters, cap ${cap}`);
});

test('the on-demand gate rules stay compact', () => {
  // The gate rules load on demand for gate sessions only, but stay compact. The cap rose from
  // 10,500 to hold the review-round rules (self-check, finding severities, narrow rechecks), then to
  // 11,750 for the hook-change merge rule (the hook test pack, revert proof and real-host smoke), then
  // to 11,900 for the gate workspace rule (a writing gate opens in the folder it writes), then to
  // 13,450 for the task auto-merge rule (the owner's answer, when the controller merges, the
  // always-manual list and the owner's label for it), then to 13,600 for the release-plan CI
  // check-up clause in the G0 bullet (it had moved to TOOLKIT-DELIVERY.md while this file was full),
  // then to 13,760 for the controller's own eligibility run before a task auto-merge (the CI check
  // passes while auto-merge is off, and that green can outlive the off period), then to 14,000 for
  // Claude Projects as the third app (its switch is a project line, and its one merge thread merges),
  // then to 14,400 for merging before the owner's test and one real-host round per release batch,
  // then to 15,150 (owner OK) for the review-round limits: a blocker needs proof, rechecks after a FAIL
  // are scope-locked, and a third FAIL round waits for the owner's card answer; then to 15,300 (owner
  // OK, 15 November) for the route stamp: launcher-attested or UNVERIFIED where the host keeps no record;
  // then to 15,850 (owner asked for this rule in the gate rules, 15 November) for the scripted review
  // carry: the classes that board with no fresh G2, and the wording-only G2 at high; then to 16,150
  // (owner asked for this rule in the gate rules, 4 December) for one gate chat per job: G0 per plan,
  // G1 per pull request, G2 per review round, and when a second chat on one job is allowed; then to
  // 16,460 (owner asked for this rule in the gate rules, INT-TK421-1643, 8 December) for Lows as rows:
  // each Low marked then=row, fix or text, and every Medium and High fixed before merge; then to
  // 16,660 (owner OK, INT-TK421-1629 Q6, confirmed 9 December in INT-TK421-1653, at most 16,760) for the
  // G2 rule on tests that can fail.
  assert.ok(crlfBytes(read('repo/contracts/agent-rules/gate-rules.md')) <= 16660, 'gate rules');
});

test('the Projects controller skill fits a claude.ai skill card, with room for lanes in flight', () => {
  // The coordinator reads SKILL.md every turn, and the owner saves it to claude.ai with a skill card,
  // which refuses a body over 48 KB. The exact cut is not published, so the hard ceiling uses the
  // stricter 48,000-byte reading of the body (the text after the frontmatter) and is never raised.
  // The budget keeps the raw file about 4 KB under it, for lanes already in flight: detail goes into
  // the reference files beside it. Raise the budget only with a reason recorded here, and never above 47,000.
  // Owner record 335 (5 November) confirms the 44,900 cap, overriding the 4 November
  // decision. Count CRLF on every checkout; the skill-card body ceiling stays unchanged.
  const skill = read('repo/contracts/claude-projects/web-controller-projects/SKILL.md');
  assert.ok(crlfBytes(skill) <= 44900, `Projects skill ${crlfBytes(skill)} bytes (CRLF)`);
  const body = skill.replace(/^---\n[\s\S]*?\n---\n/, '');
  assert.ok(crlfBytes(body) < 48000, `Projects skill body ${crlfBytes(body)} bytes (CRLF)`);
});

test('guidance moved out of root AGENTS.md is still reachable from a loaded layer', () => {
  const moved = [
    ['COMPLETE THE BASICS -> SHIP -> OBSERVE -> IMPROVE', GLOBAL],
    ['**Finish authorised work before stopping.**', GLOBAL],
    ['Change-local hygiene', GLOBAL],
    ['## Safety Gates', GLOBAL],
    ['## Human-readable Work', GLOBAL],
    ['n8n-safety-router', GLOBAL],
    ['load the `n8n-safety-router` skill before any n8n work; if it is unavailable, stop and report that', GOVERNED],
    ['G0 Discovery -> G1 Builder, including UAT -> G2 Review', GLOBAL],
    ['gate-rules.md', GLOBAL],
    ['Route proof', read('repo/contracts/agent-rules/gate-rules.md')],
    // Root AGENTS.md carries no governed block: the installed Toolkit delivers these rules here too.
    ['Decision traces', GOVERNED],
    ['global-rules.md', GOVERNED],
    ['repo/contracts/source-of-truth-contract.md', ROOT_AGENTS],
    ['repo/docs/agent-playbooks/INDEX.md', ROOT_AGENTS],
    ['Check long runs early against their usual time', GLOBAL],
    ['## Long Runs', read('skills/toolkit-playbooks/fast-tests-and-sharding.md')],
    // Owner principles: one in, one out for always-on parts (global), no backwards compatibility (Toolkit only).
    ['- **One in, one out:** a new hook, finding code or always-on rule line removes or merges one, or says why not.', GLOBAL],
    ['- **No backwards compatibility:** Toolkit is not an app deployment', ROOT_AGENTS],
  ];
  for (const [text, layer] of moved) assert.ok(layer.includes(text), text);
  assert.doesNotMatch(ROOT_AGENTS, /^<!-- AI-AGENT-TOOLKIT:|Decision traces|one pending owner question/m);
});
