'use strict';

// Gate pins that move (#1546 rows 206 and 164): the owner-claude routes run on Opus 5.6, G0 runs at xhigh
// on both stacks (GPT G0 on Astra 6.3), and the registry keeps each replaced pin as retired until a set
// time. The failure it prevents: installing the update refuses every gate already running on the old pin
// at its next tool, while a gate launched after the update must start on the new pin.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const route = require('../scripts/toolkit-gate-route.cjs');
const launch = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
const compiler = require('../scripts/toolkit-gate-contract-compiler.cjs');

const registry = route.loadRegistry();
const TOOL = 'mcp__ccd_session__start_session';
// The registry's own end time for the retired pins, and a moment on each side of it.
const UNTIL = Date.parse('2027-01-05T00:00:00Z');
const BEFORE = Date.parse('2026-12-22T12:00:00Z');
const AFTER = UNTIL + 1000;
// The models, read from the registry so the test copies no model id: today's owner-claude pin, the retired
// one it replaced, and the ids Claude Code serves them as.
const retiredOf = (profile, member) => registry.retired.find(entry => entry.profile === profile && entry.member === member);
const NEW = registry.profiles['owner-claude'].routes.BUILDER.model;
const OLD = retiredOf('owner-claude', 'BUILDER').model;
const HOST_NEW = route.hostModelId(NEW);
const HOST_OLD = route.hostModelId(OLD);
const GPT_OLD = retiredOf('owner-gpt', 'DISCOVERY').model;
const esc = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A pattern from plain text with the model names filled in.
const re = text => new RegExp(esc(text));

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-retired-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A side session's transcript as Claude desktop writes it: the brief, then the newest assistant entry
// with the model and effort it ran on.
function transcript(dir, brief, { model, effort }) {
  const file = path.join(dir, `${Math.random().toString(36).slice(2)}.jsonl`);
  const entries = [
    { type: 'user', uuid: 'brief-1', message: { role: 'user', content: `Background (from the session that started this one):\nBuild it.\n\nTask:\n${brief}` } },
    { type: 'assistant', message: { model }, effort },
  ];
  fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  return file;
}

const lines = (gate, routeLine, extra = '') => `Gate: ${gate}\nRoute: ${routeLine}\nAssignment: g-1546-x\n${extra}`;

test('the registry pins every owner-claude gate on Opus 5.6 and G0 at xhigh on both stacks', () => {
  const pin = (profile, member) => route.pinFor(registry, profile, member);
  // One Opus model for every owner-claude route, newer than the one it replaced (the exact ids are pinned in
  // toolkit-v3-launch-ownership.test.cjs).
  assert.match(NEW, /^opus-/);
  assert.ok(Number(NEW.split('-')[1]) > Number(OLD.split('-')[1]), `${NEW} replaces the older ${OLD}`);
  for (const [member, effort] of [['DISCOVERY', 'xhigh'], ['BUILDER', 'high'], ['DESIGN_CHALLENGE', 'xhigh'], ['opus', 'xhigh']]) {
    assert.deepEqual([pin('owner-claude', member).model, pin('owner-claude', member).effort], [NEW, effort], member);
  }
  // The GPT G0 moves to Astra at xhigh; the GPT stack's build, design challenge and review routes stay on
  // the model the G0 left.
  assert.match(pin('owner-gpt', 'DISCOVERY').model, /-astra$/);
  assert.equal(pin('owner-gpt', 'DISCOVERY').effort, 'xhigh');
  for (const [member, effort] of [['BUILDER', 'high'], ['DESIGN_CHALLENGE', 'xhigh'], ['sol', 'xhigh']]) {
    assert.deepEqual([pin('owner-gpt', member).model, pin('owner-gpt', member).effort], [GPT_OLD, effort], member);
  }
  compiler.checkCoreSchema(registry, compiler.contractSchema('stack-registry-v3.schema.json'));
});

test('the registry keeps each replaced pin as retired until 5 January 2027, and nothing else', () => {
  const retired = registry.retired.map(entry => `${entry.profile}/${entry.member} ${entry.model}/${entry.reasoning} until ${entry.until}`).sort();
  assert.deepEqual(retired, [
    `owner-claude/BUILDER ${OLD}/high until 2027-01-05T00:00:00Z`,
    `owner-claude/DESIGN_CHALLENGE ${OLD}/xhigh until 2027-01-05T00:00:00Z`,
    `owner-claude/DISCOVERY ${OLD}/high until 2027-01-05T00:00:00Z`,
    `owner-claude/opus ${OLD}/xhigh until 2027-01-05T00:00:00Z`,
    `owner-gpt/DISCOVERY ${GPT_OLD}/high until 2027-01-05T00:00:00Z`,
  ]);
  // The schema refuses a retired entry it cannot read.
  const schema = compiler.contractSchema('stack-registry-v3.schema.json');
  for (const bad of [{ until: '5 Jan 2027' }, { member: 'REVIEWER' }, { profile: 'owner-mixed' }, { extra: true }]) {
    const changed = structuredClone(registry);
    Object.assign(changed.retired[0], bad);
    assert.throws(() => compiler.checkCoreSchema(changed, schema), JSON.stringify(bad));
  }
});

test('a gate started on Opus 5.5 before the update passes its route check after it, until the retired pin ends', t => {
  const dir = scratch(t);
  const run = (brief, served, now) => route.evaluate({ input: { transcript_path: transcript(dir, brief, served), effort: { level: served.effort } }, environment: {}, registry, now });
  const old = { model: HOST_OLD };
  const cases = [
    ['G0', lines('G0', `owner-claude DISCOVERY ${OLD}/high`), { ...old, effort: 'high' }, `Route: host-verified ${OLD}/high pin=owner-claude/DISCOVERY`],
    ['G1', lines('G1', `owner-claude BUILDER ${OLD}/high`), { ...old, effort: 'high' }, `Route: host-verified ${OLD}/high pin=owner-claude/BUILDER`],
    ['G2', lines('G2', `owner-claude opus ${OLD}/xhigh`), { ...old, effort: 'xhigh' }, `Route: host-verified ${OLD}/xhigh pin=owner-claude/opus`],
    ['G2 by REVIEWER', lines('G2', `owner-claude REVIEWER ${OLD}/xhigh`), { ...old, effort: 'xhigh' }, `Route: host-verified ${OLD}/xhigh pin=owner-claude/opus`],
    ['wording-only G2', lines('G2', `owner-claude opus ${OLD}/high`, 'Review class: wording-only'), { ...old, effort: 'high' }, `Route: host-verified ${OLD}/high pin=owner-claude/opus`],
  ];
  for (const [label, brief, served, stamp] of cases) {
    assert.equal(run(brief, served, BEFORE).stamp, stamp, label);
    // Once the retired pin ends, the same gate is told to stop and ask for a launch on today's pin.
    assert.match(run(brief, served, AFTER).deny || '', re(`pin is ${NEW}/`), `${label} after the end`);
  }
});

test('a gate launched after the update on Opus 5.5 is refused', t => {
  const dir = scratch(t);
  const run = (brief, served) => route.evaluate({ input: { transcript_path: transcript(dir, brief, served), effort: { level: served.effort } }, environment: {}, registry, now: BEFORE });
  const cases = [
    // Launched on today's pin but the host runs it on Opus 5.5.
    ['G1 brief on the new pin, run on 5.5', lines('G1', `owner-claude BUILDER ${NEW}/high`), { model: HOST_OLD, effort: 'high' }, re(`runs on model ${OLD}, but its route is ${NEW}/high`)],
    ['G0 brief on the new pin, run on 5.5', lines('G0', `owner-claude DISCOVERY ${NEW}/xhigh`), { model: HOST_OLD, effort: 'xhigh' }, re(`runs on model ${OLD}, but its route is ${NEW}/xhigh`)],
    // A retired pin counts only as the brief named it: on its own model and effort.
    ['old brief, moved to 5.6', lines('G1', `owner-claude BUILDER ${OLD}/high`), { model: HOST_NEW, effort: 'high' }, re(`runs on model ${NEW}, but its route is ${OLD}/high`)],
    ['old G0 brief at the new effort', lines('G0', `owner-claude DISCOVERY ${OLD}/xhigh`), { model: HOST_OLD, effort: 'xhigh' }, re(`asks for ${OLD}/xhigh, but the owner-claude/DISCOVERY pin is ${NEW}/xhigh`)],
    ['a retired pin on another member', lines('G1', `owner-claude BUILDER ${OLD}/xhigh`), { model: HOST_OLD, effort: 'xhigh' }, re(`pin is ${NEW}/high`)],
  ];
  for (const [label, brief, served, deny] of cases) assert.match(run(brief, served).deny || '', deny, label);
  // Today's pins pass, the G0 at xhigh.
  assert.equal(run(lines('G0', `owner-claude DISCOVERY ${NEW}/xhigh`), { model: HOST_NEW, effort: 'xhigh' }).stamp, `Route: host-verified ${NEW}/xhigh pin=owner-claude/DISCOVERY`);
  assert.equal(run(lines('G1', `owner-claude BUILDER ${NEW}/high`), { model: HOST_NEW, effort: 'high' }).stamp, `Route: host-verified ${NEW}/high pin=owner-claude/BUILDER`);
});

test('the launch check starts every new gate on today\'s pin, never a retired one', () => {
  const pre = (toolInput, level = 'high') => launch.preToolUse({ tool_name: TOOL, tool_input: { initiation: 'user_asked', background: 'b'.repeat(90), ...toolInput }, effort: { level } }, { environment: {}, registry });
  const denied = output => output.hookSpecificOutput && output.hookSpecificOutput.permissionDecisionReason;
  assert.match(denied(pre({ title: 'G1 build', prompt: lines('G1', `owner-claude BUILDER ${OLD}/high`), model: HOST_OLD, effort: 'high' })), re(`pin is ${NEW}/high`));
  assert.match(denied(pre({ title: 'G1 build', prompt: lines('G1', `owner-claude BUILDER ${NEW}/high`), model: HOST_OLD, effort: 'high' })), re(`asks for ${OLD}, but the owner-claude/BUILDER pin is ${NEW}. Pass \`model: "${HOST_NEW}"\``));
  assert.deepEqual(pre({ title: 'G1 build', prompt: lines('G1', `owner-claude BUILDER ${NEW}/high`), model: HOST_NEW, effort: 'high' }), {});
  // The refusal for a missing Route line names today's G0 route.
  assert.match(denied(pre({ title: 'G0 plan', prompt: 'Gate: G0\nAssignment: x1\nPlan it.', model: HOST_NEW, effort: 'high' })), re(`\`Route: owner-claude DISCOVERY ${NEW}/xhigh\``));
});

test('a G0 launched from a high controller is raised to xhigh after READY, and the launch says so', () => {
  const { FIRST_TURN_LINE } = require('../scripts/toolkit-gate-brief.cjs');
  const call = { tool_name: TOOL, effort: { level: 'high' }, tool_input: { initiation: 'user_asked', title: 'G0 #1546 plan', background: 'b'.repeat(90), prompt: lines('G0', `owner-claude DISCOVERY ${NEW}/xhigh`, FIRST_TURN_LINE), model: HOST_NEW, effort: 'high' } };
  assert.deepEqual(launch.preToolUse(call, { environment: {}, registry }), {});
  const started = 'Started session "G0 #1546 plan" (session_id: local_1234abcd-0000-4000-8000-0000000000a0, name: g0-1546). It runs on its own.';
  const steps = launch.postToolUse({ ...call, tool_response: [{ type: 'text', text: started }] }, { environment: {}, registry }).hookSpecificOutput.additionalContext;
  assert.match(steps, re(`Its first turn runs at high, below its ${NEW}/xhigh pin`));
  assert.match(steps, /its `First turn:` line holds it to READY\), then call mcp__ccd_session_mgmt__set_session_effort with session_id local_1234abcd-0000-4000-8000-0000000000a0 and effort xhigh/);
});

test('a controller still on Opus 5.5 is told to confirm that the gate it started runs on Opus 5.6', t => {
  const dir = scratch(t);
  const started = 'Started session "G1 build" (session_id: local_1234abcd-0000-4000-8000-0000000000b0, name: g1-b). It runs on its own.';
  const post = served => launch.postToolUse({ tool_name: TOOL, effort: { level: 'high' }, transcript_path: transcript(dir, 'Gate: none\nRun the programme.', served),
    tool_input: { initiation: 'user_asked', title: 'G1 build', background: 'b'.repeat(90), prompt: lines('G1', `owner-claude BUILDER ${NEW}/high`), model: HOST_NEW, effort: 'high' },
    tool_response: [{ type: 'text', text: started }] }, { environment: {}, registry }).hookSpecificOutput.additionalContext;
  assert.match(post({ model: HOST_OLD, effort: 'high' }), new RegExp(`[Tt]his session runs ${esc(OLD)} .*confirm with get_session that local_1234abcd-0000-4000-8000-0000000000b0 runs ${esc(HOST_NEW)}; if it runs another, switch it with mcp__ccd_session_mgmt__set_session_model`));
  assert.doesNotMatch(post({ model: `${HOST_NEW}[1m]`, effort: 'high' }), /set_session_model/);
});

test('a retired pin\'s stamp boards until the pin ends, and only on its own member', () => {
  const status = (line, want, now) => route.stampStatus(line, want, registry, { now }).status;
  assert.equal(status(`Route: host-verified ${OLD}/high pin=owner-claude/BUILDER`, 'BUILDER', BEFORE), 'on-pin');
  assert.equal(status(`Route: host-verified ${OLD}/high pin=owner-claude/BUILDER`, 'BUILDER', AFTER), 'off-pin');
  assert.equal(status(`Route: host-verified ${OLD}/xhigh pin=owner-claude/opus`, 'reviewer', BEFORE), 'on-pin');
  assert.equal(status(`Route: launcher-attested ${OLD}/high pin=owner-claude/opus, self-check unavailable`, 'reviewer', BEFORE), 'off-pin', 'a reviewer at high only for wording-only');
  assert.equal(route.stampStatus(`Route: host-verified ${OLD}/high pin=owner-claude/opus`, 'reviewer', registry, { now: BEFORE, effort: route.WORDING_EFFORT }).status, 'on-pin');
  assert.equal(status(`Route: host-verified ${OLD}/xhigh pin=owner-claude/BUILDER`, 'BUILDER', BEFORE), 'off-pin');
  assert.equal(status(`Route: host-verified ${GPT_OLD}/high pin=owner-gpt/DISCOVERY`, 'BUILDER', BEFORE), 'off-pin');
  assert.equal(status(`Route: host-verified ${NEW}/high pin=owner-claude/BUILDER`, 'BUILDER', AFTER), 'on-pin');
  // An entry whose end time cannot be read never counts.
  const broken = structuredClone(registry);
  broken.retired = broken.retired.map(entry => ({ ...entry, until: 'soon' }));
  assert.equal(route.stampStatus(`Route: host-verified ${OLD}/high pin=owner-claude/BUILDER`, 'BUILDER', broken, { now: BEFORE }).status, 'off-pin');
});
