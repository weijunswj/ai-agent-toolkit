'use strict';

// Owner record WEB-TK421-D1-MANUAL-VS-AUTOMATED-ROUTE-20261017-08: model and effort follow
// launch ownership. A human's direct choice for a manually launched first layer is advisory;
// every automation-launched G0/G1/G2 worker and successor uses the exact pinned route. These
// controlled regressions read the shipped hook manifests, entrypoints and rules. They do not
// qualify a native host.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { capturedStack } = require('./support/captured-stack-fixture.cjs');
const { controllerText } = require('./support/controller-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');

test('(a) no Toolkit-shipped root entrypoint installs a root model or effort lock', () => {
  for (const rel of ['.claude-plugin/hooks/hooks.json', '.codex-plugin/hooks/hooks.json']) {
    const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')).hooks;
    for (const entry of hooks.SessionStart) for (const hook of entry.hooks) {
      assert.doesNotMatch(hook.command, /--model|--effort|gate-session-launcher|EFFORT_LEVEL/, `${rel}: SessionStart ${hook.command}`);
    }
    for (const entry of hooks.PostToolUse) for (const hook of entry.hooks) {
      assert.doesNotMatch(hook.command, /--model|--effort|gate-session-launcher|EFFORT_LEVEL/, `${rel}: PostToolUse ${hook.command}`);
    }
    for (const entry of hooks.Stop) for (const hook of entry.hooks) {
      assert.doesNotMatch(hook.command, /--model|--effort|gate-session-launcher|EFFORT_LEVEL/, `${rel}: Stop ${hook.command}`);
    }
    for (const entry of hooks.UserPromptSubmit) for (const hook of entry.hooks) assert.doesNotMatch(hook.command, /--model|--effort|gate-session-launcher|EFFORT_LEVEL/, `${rel}: UserPromptSubmit`);
    for (const entry of [...(hooks.PostToolUseFailure || []), ...(hooks.PermissionDenied || [])]) for (const hook of entry.hooks) assert.doesNotMatch(hook.command, /--model|--effort|gate-session-launcher|EFFORT_LEVEL/, `${rel}: PostToolUseFailure or PermissionDenied`);
    // Claude Code alone sends a refused start_session to PostToolUseFailure (the start_session hook's refusal context)
    // and an auto mode refusal to PermissionDenied (the governance hook's refused landing note).
    const reviewed = rel.startsWith('.claude-plugin') ? ['PermissionDenied', 'PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit'] : ['PostToolUse', 'PreToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit'];
    assert.deepEqual(Object.keys(hooks).sort(), reviewed, `${rel}: only the reviewed hook events`);
  }
  for (const rel of ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json']) {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    for (const key of ['model', 'effort', 'effortLevel', 'settings', 'env']) assert.equal(Object.hasOwn(manifest, key), false, `${rel}: root ${key}`);
  }
});

test('(d) the installed root entrypoints load no model or effort lock', () => {
  const entries = ['toolkit-claude-agent-hook.cjs', 'toolkit-codex-helper-hook.cjs', 'toolkit-codex-session-start.cjs', 'toolkit-local-bridge.cjs']
    .map(name => path.join(ROOT, 'repo', 'scripts', name));
  const script = 'for (const f of JSON.parse(process.argv[1])) require(f); console.log(JSON.stringify(Object.keys(require.cache)));';
  const run = spawnSync(process.execPath, ['-e', script, JSON.stringify(entries)], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  const loaded = JSON.parse(run.stdout);
  assert.ok(loaded.some(file => file.endsWith('toolkit-claude-agent-hook.cjs')), 'positive control: the entrypoints were loaded');
  assert.equal(loaded.some(file => /gate-session-launcher|toolkit-v3-lifecycle/.test(file)), false);
});

test('synthetic captured sources resolve every role while documented host limits stay policy-only', () => {
  const expected = {
    'owner-gpt': {
      DISCOVERY: { provider: 'openai', model: 'gpt-6.3-astra', reasoning: 'xhigh' },
      BUILDER: { provider: 'openai', model: 'gpt-6.2-sol', reasoning: 'high' },
      DESIGN_CHALLENGE: { provider: 'openai', model: 'gpt-6.2-sol', reasoning: 'xhigh' },
      G2: { reviewer_id: 'sol', provider: 'openai', model: 'gpt-6.2-sol', reasoning: 'xhigh' },
    },
    'owner-claude': {
      DISCOVERY: { provider: 'anthropic', model: 'opus-5.6', reasoning: 'xhigh' },
      BUILDER: { provider: 'anthropic', model: 'opus-5.6', reasoning: 'high' },
      DESIGN_CHALLENGE: { provider: 'anthropic', model: 'opus-5.6', reasoning: 'xhigh' },
      G2: { reviewer_id: 'opus', provider: 'anthropic', model: 'opus-5.6', reasoning: 'xhigh' },
    },
  };
  const roles = ['DISCOVERY', 'BUILDER', 'DESIGN_CHALLENGE', 'G2'];
  const controller = controllerText();
  const gateRules = fs.readFileSync(path.join(ROOT, 'repo', 'contracts', 'agent-rules', 'gate-rules.md'), 'utf8');
  const delivery = fs.readFileSync(path.join(ROOT, 'repo', 'docs', 'TOOLKIT-DELIVERY.md'), 'utf8');

  for (const [profile, roleRoutes] of Object.entries(expected)) {
    const captured = capturedStack(profile);
    assert.equal(captured.selection.profile_id, profile);
    for (const role of roles) {
      const label = `${profile}/${role}`;
      let resolved;
      if (role === 'G2') {
        const reviewers = captured.selection.reviewers.filter(member => member.reviewer_id === roleRoutes.G2.reviewer_id);
        assert.equal(reviewers.length, 1, `${label}: source must contain exactly one matching reviewer`);
        resolved = reviewers[0];
      } else {
        resolved = captured.selection.routes[role];
      }
      assert.deepEqual(resolved, roleRoutes[role], `${label}: source route resolution`);
    }
  }

  // There is no production lead/G2 launcher API here. These source checks preserve the written
  // capability contract; they do not simulate a launch or qualify either native host.
  assert.match(controller, /exact captured registry revision and pinned CURRENT selection/);
  assert.match(controller, /No unavailable route authorises a model\/effort\/provider fallback/);
  assert.match(gateRules, /Model and effort follow launch ownership/);
  assert.match(gateRules, /a human's own choice .* advisory, not a blocker/);
  assert.match(gateRules, /recorded as the actual route/);
  assert.match(gateRules, /Every automation-launched .* exact pinned route/);
  assert.match(controller, /G2 has no helpers/);
  assert.match(delivery, /ships no mixed stack and does not supply automated cross-host gate launches/);
  assert.match(delivery, /A gatekeeper is no registry role/);
  assert.match(controller, /One gatekeeper per lane is a fresh session in the controller's harness on the mid tier at medium effort \(`agent-cost-control`\)\. It starts gate runs/);
  assert.doesNotMatch(controller, /GATEKEEPER/);
  assert.match(controller, /one blocking call \(no polling or progress posts\).*relays the report verbatim/);
  assert.match(controller, /never judges findings, merges, closes, takes controller authority or a gate's verdict/);
  assert.match(controller, /Every report includes a Route line naming actual model and effort/);
  assert.match(controller, /gatekeeper may start the other harness's gate through that tool's CLI with model\/effort pinned; route proof comes from that CLI's own launch record/);
  assert.match(controller, /This rule supplies no launcher or hook enforcement/);
});

test('the cost-control ladder carries the gatekeeper tier rule', () => {
  const skill = fs.readFileSync(path.join(__dirname, '../../skills/agent-cost-control/SKILL.md'), 'utf8');
  assert.match(skill, /\*\*A gatekeeper is on the ladder\.\*\* A session that only starts gate runs, waits and relays their reports is no gate: it runs at step 2 \(mid, medium\), never the small tier, and a raise needs its written reason\./);
});
