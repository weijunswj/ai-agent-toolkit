'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const compiler = require('../scripts/toolkit-gate-contract-compiler.cjs');
const { capturedStack } = require('./support/captured-stack-fixture.cjs');
const { currentControllerFixture } = require('./support/current-controller-fixture.cjs');

const registry = JSON.parse(fs.readFileSync(path.join(__dirname, '../contracts/controller-kernel/stack-registry-v3.json'), 'utf8'));
const qualification = (status) => Object.fromEntries(compiler.CHEAP_QUALIFIERS.map(key => [key, { status, source: null }]));

test('builder qualifiers never downgrade a lead: every route comes from the selected registry profile', () => {
  for (const id of Object.keys(registry.profiles)) {
    for (const status of ['POSITIVE', 'UNKNOWN', 'NEGATIVE']) {
      const resolved = compiler.resolveContinuousProfile(id, qualification(status), capturedStack(id).snapshot);
      assert.deepEqual(resolved.routes, registry.profiles[id].routes, `${id} ${status}`);
      assert.deepEqual(resolved.reviewers, registry.profiles[id].reviewers, `${id} ${status}`);
    }
  }
});

test('the current registry has no helper routes and helpers follow the cost rule, never a registry route', () => {
  for (const [id, profile] of Object.entries(registry.profiles)) {
    assert.deepEqual(Object.keys(profile.routes).sort(), ['BUILDER', 'DESIGN_CHALLENGE', 'DISCOVERY'], id);
    assert.equal(Object.hasOwn(profile.routes, 'DISCOVERY_HELPER'), false, id);
    assert.equal(Object.hasOwn(profile.routes, 'BUILDER_HELPER'), false, id);
    for (const member of profile.reviewers) assert.deepEqual(Object.keys(member).sort(), ['model', 'provider', 'reasoning', 'reviewer_id'], id);
  }
  assert.deepEqual(Object.keys(registry.profiles).sort(), ['owner-claude', 'owner-gpt']);
  for (const id of Object.keys(registry.profiles)) {
    const { decision } = currentControllerFixture(id);
    const tasks = [
      { id: 'one', instruction: 'Check the first isolated source boundary.', paths: ['repo/fixture.md'] },
      { id: 'two', instruction: 'Check the second isolated source boundary.', paths: ['repo/fixture.md'] },
    ];
    for (const stage of ['G0', 'G1']) {
      const planned = compiler.planV3Delegation({ stage, substantial: true, tasks, exception: null }, decision);
      assert.equal(planned.helpers.length, 2, `${id} ${stage}`);
      for (const helper of planned.helpers) {
        assert.equal(helper.route_rule, 'COST_RULE', `${id} ${stage}`);
        assert.equal(helper.depth, 1, `${id} ${stage}`);
        assert.equal(helper.may_delegate, false, `${id} ${stage}`);
        assert.equal(Object.hasOwn(helper, 'route'), false, `${id} ${stage}`);
        assert.equal(Object.hasOwn(helper, 'role'), false, `${id} ${stage}`);
      }
    }
    assert.throws(() => compiler.planV3Delegation({ stage: 'G2', substantial: true, tasks, exception: null }, decision), `${id} G2`);
  }
});
