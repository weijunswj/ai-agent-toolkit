'use strict';

// The OOP design playbook ships with the plugin (skills/toolkit-playbooks/), so every repository the
// global rules bind can read it. It holds the full design policy, and its "Not covered, and why" list
// names exactly the six cases the owner agreed, each with its reason (skill text is exempt, the scripts
// a skill ships are not). Both playbook indexes route every code change to it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const PLAYBOOK = 'skills/toolkit-playbooks/oop-design.md';
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');

// The level-2 section under `heading`, up to the next level-2 heading.
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.notEqual(start, -1, `${PLAYBOOK} has a "## ${heading}" section`);
  const body = text.slice(start + heading.length + 5);
  const end = body.search(/\n## /);
  return end === -1 ? body : body.slice(0, end);
}

// Each case: its exact label, and words its reason must carry.
const NOT_COVERED = [
  ['Small pure calculations', [/stay functions inside or beside their object/, /no state to protect/, /easiest to test/]],
  ['Plain data', [/JSON configs, schemas, contracts, fixtures and saved state/, /value objects at the edge/, /other tools and people read it/]],
  ['Generated and third-party code', [/never refactored/, /change the generator/, /licence and pin/]],
  ['CLI entry scripts', [/thin shells/, /tested without a command line/]],
  ['Tests', [/step by step/, /fakes that implement the real interfaces/, /easiest to read/]],
  ['Docs, skills, playbooks and hook config', [/their text is not code/, /scripts a skill ships are code and follow the policy/]],
];

test('the OOP design playbook ships with the plugin', () => {
  assert.equal(fs.existsSync(path.join(root, PLAYBOOK)), true, `${PLAYBOOK} exists`);
  assert.match(read(PLAYBOOK), /^# OOP Design\n/);
});

test('its "Not covered, and why" list names exactly the six cases, each with its reason', () => {
  const bullets = section(read(PLAYBOOK), 'Not covered, and why').split('\n').filter(line => /^- /.test(line));
  const parsed = bullets.map(line => line.match(/^- \*\*([^*]+):\*\* (\S.*)$/));
  assert.deepEqual(parsed.map((match, i) => match ? match[1] : `unparsed: ${bullets[i]}`), NOT_COVERED.map(([label]) => label));
  for (const [i, [label, reasons]] of NOT_COVERED.entries()) {
    for (const reason of reasons) assert.match(parsed[i][2], reason, `${label}: its reason`);
  }
});

test('it holds the full design policy', () => {
  const policy = section(read(PLAYBOOK), 'Design policy');
  for (const rule of [
    // The gate rules' design-policy paragraph, kept word for word so the gate rules can point here.
    'Give stateful or effectful behaviour (application, runtime, resource, persistence, workflow) a cohesive owner object with explicit constructor dependencies and methods that enforce its invariants and effect order, composed through narrow interfaces.',
    'Pure transformations, data definitions, predicates and stateless adapters may stay functions.',
    'No mutable state in module globals and no classes that only forward.',
    'Refactors keep public behaviour, approvals, independent readback, concurrency controls and recovery semantics.',
    'Record the boundary and reason for a consequential exception, and have planning, validation and every review check the actual state and effect owners and their dependency contracts, not class counts.',
    'Never refactor generated or third-party code as canonical source; keep its licences and provenance.',
  ]) assert.ok(policy.includes(rule), `design policy keeps: ${rule}`);
  for (const rule of [
    // The owner's OOP x DRY rules.
    /^OOP x DRY by default\.$/m,
    /\*\*Shared part first:\*\*[^\n]*build on it/,
    /\*\*Plug in, never inherit:\*\*/,
    /\*\*No second copy:\*\*[^\n]*written once as a named constant/,
    /\*\*The same rule, not a lookalike:\*\*/,
    /domain objects that own their state and rules/,
    /an interface for each kind of plug-in the code supports \(in Toolkit: host, store, GitHub transport and model route\)/,
    /constructor/,
    /small immutable value objects for SHAs, versions, issue references and rows/,
    /composition over inheritance/i,
    /no anemic objects, static-only classes, deep inheritance or hidden global state/i,
    /pure helpers stay plain functions as the objects' internals/i,
    /thin shells/,
    /In Toolkit, the generic core never names a harness; each harness is one adapter behind the host interface\./,
  ]) assert.match(policy, rule);
});

// Red when a check stops asking for the shared part, or the example names a part the code no longer has.
test('planning, building and review each ask for the shared part, and the worked example is real', () => {
  const checks = section(read(PLAYBOOK), 'Checks');
  for (const step of ['Planning', 'Building', 'Review']) assert.match(checks, new RegExp(`^- \\*\\*${step}:\\*\\* [^\\n]*the shared part`, 'm'), step);
  const example = section(read(PLAYBOOK), 'Worked example');
  const { GrowthCheck } = require('../scripts/toolkit-census.cjs');
  const { CONFIRMS } = require('../../skills/github-program-reconciler/scripts/review-cap.cjs');
  for (const name of [GrowthCheck.name, ...Object.values(CONFIRMS), `${JSON.parse(read('repo/contracts/census-ratchets.json')).growth.max_added_lines} lines`]) assert.ok(example.includes(name), name);
});

test('the global principle line and the gate rules point to it, and only the playbook holds the policy', () => {
  // One home for the policy (INT-TK421-1633): the global rules carry one principle line, the gate rules
  // one pointer that keeps the review duty, and the playbook says both point to it.
  const principles = section(read('repo/contracts/agent-rules/global-rules.md'), 'Development Principles');
  const oop = principles.split('\n').filter(line => line.startsWith('- **OOP x DRY by default:**'));
  assert.equal(oop.length, 1, 'one "OOP x DRY by default" principle line');
  assert.match(oop[0], /owner objects behind interfaces, with dependencies passed in/);
  assert.match(oop[0], /plug-ins are adapters, never branches in shared code/);
  // The rest of the rule: the shared part first, joined and never inherited, with no copy of code or of a value.
  for (const part of [/find the shared part first and build on it: plug in, never inherit;/, /no second copy of code or a value \(a fixed one is a named constant\);/, /share the same rule, not lookalikes\./]) assert.match(oop[0], part);
  assert.doesNotMatch(principles, /\*\*OOP by default/);
  assert.match(oop[0], /\(OOP design playbook\)\.$/);
  const gate = read('repo/contracts/agent-rules/gate-rules.md');
  const pointer = gate.split('\n').filter(line => line.startsWith('- **Design policy:**'));
  assert.equal(pointer.length, 1, 'one gate-rules design policy line');
  assert.match(pointer[0], /^- \*\*Design policy:\*\* follow the OOP design playbook \(`toolkit-playbooks`, `oop-design\.md`\); /);
  assert.match(pointer[0], /planning, validation and every review check the actual state and effect owners and their dependency contracts, not class counts\.$/);
  for (const copy of ['cohesive owner object', 'classes that only forward', 'Refactors keep public behaviour', 'canonical source']) {
    assert.ok(!gate.includes(copy), `the gate rules no longer repeat the policy: ${copy}`);
  }
  assert.match(read(PLAYBOOK), /^# OOP Design\n\n[^\n]*The global rules' OOP x DRY principle and the gate rules' design policy point here\.\n/);
});

test('both playbook indexes route every code change to it', () => {
  assert.match(read('skills/toolkit-playbooks/SKILL.md'), /^- Writing or changing code[^\n]*: read \[OOP design\]\(oop-design\.md\)\.$/m);
  const index = read('repo/docs/agent-playbooks/INDEX.md');
  const match = index.match(/\n## Match: OOP Design\n\nTriggers: ([^\n]+)\n\nRead: ([^\n]+)\n/);
  assert.ok(match, 'INDEX.md has a "Match: OOP Design" section with Triggers and Read lines');
  assert.match(match[1], /every code change/);
  assert.equal(match[2], `\`${PLAYBOOK}\`.`);
});
