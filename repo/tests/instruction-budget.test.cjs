'use strict';

// Byte budgets for always-loaded instruction text. Codex reads the whole user-level AGENTS.md
// (the owner's own sections plus the Toolkit global block) and the repository's AGENTS.md up to
// project_doc_max_bytes (32 KiB by default). Open-source Codex counts only the repository files, but
// Codex desktop 26.1016 cut the repository rules off where both files together reached 32 KiB (UAT,
// 22 October 2026). With the owner's yes, setup raises the limit to 65536, so the budget is checked
// against the raised limit with a realistic hand-written user section, with CRLF for headroom.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { renderBlock } = require('../scripts/toolkit-managed-block.cjs');
const { globalRulesBlock } = require('../scripts/toolkit-global-rules.cjs');
const { controllerFiles } = require('./support/controller-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const RAISED_LIMIT = 64 * 1024;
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
  assert.ok(crlfBytes(combined) < RAISED_LIMIT, `combined ${crlfBytes(combined)} bytes`);
  // The last line of root AGENTS.md must fall inside the bytes Codex reads.
  const lastLine = ROOT_AGENTS.trimEnd().split('\n').pop();
  assert.ok(Buffer.from(combined.replace(/\n/g, '\r\n')).subarray(0, RAISED_LIMIT).toString('utf8').includes(lastLine));
  // After the rules audit moved the gate mechanics out, the three files sit just over the 32 KiB
  // default, so setup keeps offering the raise rather than relying on the default.
  assert.match(fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-global-rules.cjs'), 'utf8'), /const DOC_LIMIT_TARGET = 65536;/);
});

test('each block stays inside its own budget', () => {
  // The rules audit moved the gate mechanics into the on-demand gate rules and cut the global block
  // from 22,700 to the cap below, leaving headroom only for lanes already in flight. The governed
  // block took the issue rules from the global layer, so its cap rose a little. The combined Codex
  // limit above stays the hard cap.
  // Owner record 335 (5 November) confirms 19,400 and 44,900, overriding the 4 November
  // cap decision, preserving wording and allowing Windows CRLF. The combined limit still applies.
  // The global cap rose to 21,800 for the Development Principles section: the owner asked on
  // 14 November for principles that steer all development in every repository, so they load every session,
  // then to 21,900 when the owner added fixing problems upstream, at the shared source, to the root-cause principle,
  // then to 22,014 (owner OK, 23 November, for opening a given link yourself), inside the accuracy principle with no new line,
  // then to 22,200 (owner record INT-TK421-1633, 8 December: one raise of about 250 bytes) for the one
  // "OOP by default" principle line; the full design policy lives in the OOP design playbook,
  // then to 22,350 (owner record INT-TK421-1684, 9 December) for the one line on running long waits in
  // the background where the host supports it (INT-TK421-1683).
  assert.ok(crlfBytes(GLOBAL) <= 22350, `global block ${crlfBytes(GLOBAL)} bytes`);
  // The governed cap rose to 4,850 for the Governance Principles section (owner, 14 November).
  assert.ok(crlfBytes(GOVERNED) <= 4850, `governed rules ${crlfBytes(GOVERNED)} bytes`);
  assert.ok(crlfBytes(ROOT_AGENTS) <= 15000, `root AGENTS.md ${crlfBytes(ROOT_AGENTS)} bytes`);
  // CONTROLLER.md loads only for controllers, not every session. It was one file capped at 18,500
  // bytes until its step-by-step sections moved, word for word, into the pages under
  // repo/controller/. The core is what a controller always loads, so its cap dropped to 9,500; a
  // page loads at its step and holds at most 5,000. A new rule goes on the page for its step.
  assert.ok(crlfBytes(read('repo/CONTROLLER.md')) <= 9500, `CONTROLLER.md ${crlfBytes(read('repo/CONTROLLER.md'))} bytes`);
  const pages = controllerFiles().slice(1);
  assert.equal(pages.length, 4);
  // The principles page alone may hold 5,090 (owner record 1295, 24 November): the hook creation rule
  // goes there as a one-line pointer to the hook design playbook, which holds the detail. Then 5,220
  // (owner record 1397, 28 November): a pull request changing Toolkit's own files gets its own bold
  // line ending the owner post, a rule read before every owner post. Then 5,360 (owner record 1525,
  // 3 December): after a turn-end owed-check stop the reply is only a Needs-you list or a single ".".
  // Then 5,530 (owner record 1528, 3 December): an owner step's needed text, such as the merge summary
  // before the merge card, stays in its item, and a task auto-merge landing keeps its one-line notice.
  // Then 5,720 (owner record 1525, answer 1A): a finding unanswered for 24 hours stops every turn, and
  // every controller catch joins the net, with a row to fix any check the net had to cover for.
  // The gates page may hold 5,100 (owner record 1525): the G2 verdict comment's shape names the
  // optional Mediums line, which scripts read so a PASS with open Mediums is a fix owed, not a landing.
  // Then 5,135 (owner record 1643, 8 December): Lows as rows, so only round-1 Mediums and `then=fix`
  // Lows owe a fix and every other Low is a task row.
  const PAGE_CAPS = { 'repo/controller/principles.md': 5720, 'repo/controller/gates.md': 5135 };
  for (const rel of pages) assert.ok(crlfBytes(read(rel)) <= (PAGE_CAPS[rel] ?? 5000), `${rel} ${crlfBytes(read(rel))} bytes`);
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
  // each Low marked then=row, fix or text, and every Medium and High fixed before merge.
  assert.ok(crlfBytes(read('repo/contracts/agent-rules/gate-rules.md')) <= 16460, 'gate rules');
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
  ];
  for (const [text, layer] of moved) assert.ok(layer.includes(text), text);
  assert.doesNotMatch(ROOT_AGENTS, /^<!-- AI-AGENT-TOOLKIT:|Decision traces|one pending owner question/m);
});
