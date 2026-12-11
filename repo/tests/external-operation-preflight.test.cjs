'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { variants } = require('./support/hostile-inputs.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const skillRoot = path.join(repoRoot, 'skills', 'external-operation-preflight');
const checkerPath = path.join(skillRoot, 'scripts', 'preflight-check.cjs');
const examplePath = path.join(skillRoot, 'templates', 'operation-plan.example.json');
const {
  BACKUP_LEVELS, NON_PRODUCTION_WORDS, PLAN_SCHEMA, PRODUCTION_WORDS, REASONS, ROUTES, TEMPORARY_WORDS, TRIGGERS, checkPlan, planHash
} = require(checkerPath);

const NOW = Date.parse('2026-10-25T00:00:00Z');
const FUTURE = '2026-12-31';
const PAST = '2026-10-01';

function target(id, environment, providerEnvironment = environment, extra = {}) {
  return { id, kind: 'app', provider: 'platform', environment, provider_environment: providerEnvironment, temporary: false, ...extra };
}

function resource(id, nameEnvironment, providerEnvironment = nameEnvironment, extra = {}) {
  return {
    id, kind: 'database', provider: 'store', name_environment: nameEnvironment, provider_environment: providerEnvironment, temporary: false, ...extra
  };
}

const ROLLBACK = { plan: 'redeploy the previous revision in the same environment' };
const PROD_ROLLBACK = { ...ROLLBACK, environment: 'production' };
const BACKUP = { level: 'retrievable', reference: 'evidence store: restore check for this release' };

function write(targetId, resourceId) {
  return { target: targetId, resource: resourceId, access: 'write' };
}

function allow(resourceId, action, scope) {
  return { resource: resourceId, action, scope, effect: 'allow' };
}

function plan(overrides = {}) {
  const environment = overrides.environment || 'alpha';
  const base = {
    schema: PLAN_SCHEMA,
    operation: { action: 'deploy', environment, targets: ['app'], rollback: { ...ROLLBACK, environment }, backup_evidence: BACKUP },
    targets: [target('app', environment)],
    resources: [resource('db', environment), resource('bucket', environment)],
    bindings: [write('app', 'db'), write('app', 'bucket')],
    authority: [allow('app', 'deploy', environment)],
    exceptions: [],
    downstream: { trigger: 'NONE' }
  };
  const result = { ...base, ...overrides };
  delete result.environment;
  return result;
}

function codes(result) {
  return [...new Set(result.reasons.map((reason) => reason.code))].sort();
}

const temporaryComplete = {
  temporary: true,
  temporary_name: true,
  data_rule: 'synthetic data only',
  cleanup_owner: 'controller',
  end_date: FUTURE,
  removal_read_back: 'provider'
};

// Release UAT (references/release-uat.md): a new revision goes live on production only after a
// passed agent and owner UAT on a test app at the same revision, or the owner's typed waiver.
const SOURCE = 'a'.repeat(40);
const OTHER_SOURCE = 'b'.repeat(40);
const ARTEFACT = `image:sha256:${'c'.repeat(64)}`;
const OTHER_ARTEFACT = `image:sha256:${'e'.repeat(64)}`;
const REVISION = { source_sha: SOURCE, artefact: ARTEFACT };
// The spec's lists, written out here so the test fails on a checker that lacks them.
// create and restore can start code that is not live yet (a new app at a commit, an older snapshot),
// so they count as new revisions; a create or restore that starts no code goes through the owner's waiver.
const SPEC_REVISION_ACTIONS = ['deploy', 'promote', 'release', 'publish', 'activate', 'upgrade', 'migrate', 'create', 'restore'];
// Actions that put no new code live: bind, rename, delete, resize and deactivate change wiring, names,
// size or state of what already runs.
const SPEC_OTHER_PRODUCTION_ACTIONS = [
  'rollback', 'restart', 'pause_trigger', 'resume_trigger', 'merge', 'push', 'bind', 'rename', 'delete', 'resize', 'env_change', 'deactivate'
];
// Actions that may start no code at all; only these may be waived with no operation.revision.
const SPEC_NO_REVISION_WAIVABLE = ['create', 'restore'];
const RELEASE_CODES = { missing: 'RELEASE_UAT_MISSING', stale: 'RELEASE_UAT_STALE', unguarded: 'TEST_APP_UNGUARDED' };

function testAppSummary(extra = {}) {
  return {
    id: 'app-staging', environment: 'staging', provider_environment: 'staging', revision: REVISION,
    access_limit: 'platform_auth', data_rule: 'synthetic', temporary: false, ...extra
  };
}

function releaseUat(overrides = {}) {
  return {
    test_app_plan_sha256: 'd'.repeat(64),
    test_app: testAppSummary(),
    agent_uat: { result: 'passed', revision: REVISION, checklist: 'docs/release-uat-checklist.md' },
    owner_uat: { result: 'passed', revision: REVISION, reference: 'owner chat, 24 Oct: pass', recorded_at: '2026-10-24T10:00:00Z' },
    ...overrides
  };
}

const WAIVER = {
  granted_by: 'owner', reason: 'checkout outage hotfix', reference: 'owner chat, 25 Oct: skip the test app', recorded_at: '2026-10-25', revision: REVISION
};

function livePlan(operation = {}, extra = {}) {
  const action = operation.action || 'deploy';
  return plan({
    environment: 'production',
    operation: {
      action, environment: 'production', targets: ['app'], rollback: PROD_ROLLBACK, backup_evidence: BACKUP, revision: REVISION,
      release_uat: releaseUat(), ...operation
    },
    authority: [allow('app', action, 'production')],
    ...extra
  });
}

function withoutKey(object, key) {
  const copy = { ...object };
  delete copy[key];
  return copy;
}

function run(planValue) {
  return checkPlan(planValue, { now: NOW });
}

// M1: environment and resource binding.
const M1 = [
  {
    name: 'two alpha replicas on the same alpha database and bucket',
    plan: plan({
      operation: { action: 'deploy', environment: 'alpha', targets: ['app-1', 'app-2'] },
      targets: [target('app-1', 'alpha'), target('app-2', 'alpha')],
      bindings: [write('app-1', 'db'), write('app-1', 'bucket'), write('app-2', 'db'), write('app-2', 'bucket')],
      authority: [allow('app-1', 'deploy', 'alpha'), allow('app-2', 'deploy', 'alpha')]
    }),
    verdict: 'ALLOW',
    codes: []
  },
  { name: 'alpha on an alpha-bound database and bucket', plan: plan(), verdict: 'ALLOW', codes: [] },
  { name: 'production on a production-bound database and bucket', plan: livePlan(), verdict: 'ALLOW', codes: [] },
  {
    name: 'restore on temporary resources with cleanup owner and end date',
    plan: plan({
      environment: 'restore',
      targets: [target('app', 'restore', 'restore', temporaryComplete)],
      resources: [resource('db', 'restore', 'restore', temporaryComplete), resource('bucket', 'restore', 'restore', temporaryComplete)]
    }),
    verdict: 'ALLOW',
    codes: []
  },
  {
    name: 'alpha bound to a database whose provider identity says production',
    plan: plan({ resources: [resource('db', 'alpha', 'production'), resource('bucket', 'alpha')] }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'production bound to an alpha bucket',
    plan: livePlan({}, { resources: [resource('db', 'production'), resource('bucket', 'alpha')] }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'alpha and production on one writable bucket, no exception',
    plan: plan({
      targets: [target('app', 'alpha'), target('app-prod', 'production')],
      resources: [resource('db', 'alpha'), resource('bucket', 'alpha')],
      bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'bucket')]
    }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'alpha and production on one writable bucket, with an owner exception',
    plan: plan({
      targets: [target('app', 'alpha'), target('app-prod', 'production')],
      resources: [resource('db', 'alpha'), resource('bucket', 'alpha')],
      bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'bucket')],
      exceptions: [{ resources: ['bucket'], environments: ['production'], reason: 'shared media during migration', end_date: FUTURE }]
    }),
    verdict: 'ALLOW_WITH_NOTICE',
    codes: []
  },
  {
    name: 'owner exception whose end date has passed',
    plan: plan({
      targets: [target('app', 'alpha'), target('app-prod', 'production')],
      resources: [resource('db', 'alpha'), resource('bucket', 'alpha')],
      bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'bucket')],
      exceptions: [{ resources: ['bucket'], environments: ['production'], reason: 'shared media during migration', end_date: PAST }]
    }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'owner exception with no reason',
    plan: plan({
      targets: [target('app', 'alpha'), target('app-prod', 'production')],
      resources: [resource('db', 'alpha'), resource('bucket', 'alpha')],
      bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'bucket')],
      exceptions: [{ resources: ['bucket'], environments: ['production'], reason: '', end_date: FUTURE }]
    }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  ...['temporary_name', 'data_rule', 'cleanup_owner', 'end_date', 'removal_read_back'].map((missing) => {
    const partial = { ...temporaryComplete };
    delete partial[missing];
    return {
      name: `temporary resource missing ${missing}`,
      plan: plan({
        environment: 'restore',
        targets: [target('app', 'restore', 'restore', temporaryComplete)],
        resources: [resource('db', 'restore', 'restore', partial), resource('bucket', 'restore', 'restore', temporaryComplete)]
      }),
      verdict: 'HOLD',
      codes: [REASONS.TEMPORARY_RESOURCE_INCOMPLETE]
    };
  }),
  {
    name: 'temporary resource whose end date has passed',
    plan: plan({
      environment: 'restore',
      targets: [target('app', 'restore', 'restore', temporaryComplete)],
      resources: [resource('db', 'restore', 'restore', { ...temporaryComplete, end_date: PAST }), resource('bucket', 'restore', 'restore', temporaryComplete)]
    }),
    verdict: 'HOLD',
    codes: [REASONS.TEMPORARY_RESOURCE_INCOMPLETE]
  },
  {
    name: 'target name says alpha, provider says production',
    plan: plan({ targets: [target('app', 'alpha', 'production')] }),
    verdict: 'HOLD',
    codes: [REASONS.RELEASE_UAT_MISSING, REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'operation bound to alpha but names a production target',
    plan: plan({
      targets: [target('app', 'production')],
      resources: [resource('db', 'production'), resource('bucket', 'production')]
    }),
    verdict: 'HOLD',
    codes: [REASONS.RELEASE_UAT_MISSING, REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'database branch named production bound to the alpha app (real case)',
    plan: plan({ resources: [resource('db', 'production', 'production'), resource('bucket', 'alpha')] }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'two authority entries contradict for one resource and action',
    plan: plan({ authority: [allow('app', 'deploy', 'alpha'), { resource: 'app', action: 'deploy', scope: 'alpha', effect: 'deny' }] }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_AUTHORITY_PROJECTION_CONFLICT]
  },
  { name: 'action with no matching authority entry', plan: plan({ authority: [] }), verdict: 'HOLD', codes: [REASONS.NOT_AUTHORISED] },
  {
    name: 'authority entry for another environment does not count',
    plan: plan({ authority: [allow('app', 'deploy', 'production')] }),
    verdict: 'HOLD',
    codes: [REASONS.NOT_AUTHORISED]
  },
  {
    name: 'authority entry for another action does not count',
    plan: plan({ authority: [allow('app', 'restart', 'alpha')] }),
    verdict: 'HOLD',
    codes: [REASONS.NOT_AUTHORISED]
  },
  {
    name: 'a deny entry alone refuses',
    plan: plan({ authority: [{ resource: 'app', action: 'deploy', scope: 'alpha', effect: 'deny' }] }),
    verdict: 'HOLD',
    codes: [REASONS.NOT_AUTHORISED]
  },
  {
    name: 'explicit action list needs authority for every action',
    plan: plan({
      operation: { action: 'deploy', environment: 'alpha', targets: ['app'], actions: [{ resource: 'bucket', action: 'create' }] }
    }),
    verdict: 'HOLD',
    codes: [REASONS.NOT_AUTHORISED]
  },
  {
    name: 'resource named production that the provider reports as alpha',
    plan: plan({ resources: [resource('db', 'production', 'alpha'), resource('bucket', 'alpha')] }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'alpha and production on one writable database, no exception',
    plan: plan({
      targets: [target('app', 'alpha'), target('app-prod', 'production')],
      bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'db')]
    }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'alpha and production on one writable database, with an owner exception',
    plan: plan({
      targets: [target('app', 'alpha'), target('app-prod', 'production')],
      bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'db')],
      exceptions: [{ resources: ['db'], environments: ['production'], reason: 'one-off data copy', end_date: FUTURE }]
    }),
    verdict: 'ALLOW_WITH_NOTICE',
    codes: []
  },
  {
    name: 'owner exception that names another resource does not cover this one',
    plan: plan({
      targets: [target('app', 'alpha'), target('app-prod', 'production')],
      bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'bucket')],
      exceptions: [{ resources: ['db'], environments: ['production'], reason: 'shared media during migration', end_date: FUTURE }]
    }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'owner exception that names another environment does not cover this one',
    plan: plan({
      targets: [target('app', 'alpha'), target('app-prod', 'production')],
      bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'bucket')],
      exceptions: [{ resources: ['bucket'], environments: ['test'], reason: 'shared media during migration', end_date: FUTURE }]
    }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  },
  {
    name: 'a restore-environment resource not marked temporary',
    plan: plan({
      environment: 'restore',
      targets: [target('app', 'restore', 'restore', temporaryComplete)],
      resources: [resource('db', 'restore', 'restore', temporaryComplete), resource('bucket', 'restore')]
    }),
    verdict: 'HOLD',
    codes: [REASONS.TEMPORARY_RESOURCE_INCOMPLETE]
  },
  {
    name: 'a temporary target missing its cleanup owner',
    plan: plan({
      environment: 'restore',
      targets: [target('app', 'restore', 'restore', { ...temporaryComplete, cleanup_owner: '' })],
      resources: [resource('db', 'restore', 'restore', temporaryComplete), resource('bucket', 'restore', 'restore', temporaryComplete)]
    }),
    verdict: 'HOLD',
    codes: [REASONS.TEMPORARY_RESOURCE_INCOMPLETE]
  },
  {
    name: 'the operation\'s own action is checked even when extra actions are listed',
    plan: plan({
      operation: { action: 'delete', environment: 'alpha', targets: ['app'], actions: [{ resource: 'app', action: 'read' }] },
      authority: [allow('app', 'read', 'alpha')]
    }),
    verdict: 'HOLD',
    codes: [REASONS.NOT_AUTHORISED]
  },
  {
    name: 'an extra action on a production resource under an alpha operation',
    plan: plan({
      operation: { action: 'deploy', environment: 'alpha', targets: ['app'], actions: [{ resource: 'db-prod', action: 'migrate' }], rollback: { ...ROLLBACK, environment: 'alpha' }, backup_evidence: BACKUP },
      resources: [resource('db', 'alpha'), resource('bucket', 'alpha'), resource('db-prod', 'production')],
      authority: [allow('app', 'deploy', 'alpha'), allow('db-prod', 'migrate', 'alpha')]
    }),
    verdict: 'HOLD',
    codes: [REASONS.RESOURCE_IDENTITY_MISMATCH]
  }
];

test('M1: environment and resource binding', async (t) => {
  for (const row of M1) {
    await t.test(row.name, () => {
      const result = checkPlan(row.plan, { now: NOW });
      assert.equal(result.verdict, row.verdict, JSON.stringify(result.reasons));
      assert.deepEqual(codes(result), row.codes);
      if (row.verdict === 'ALLOW_WITH_NOTICE') assert.ok(result.notices.length > 0);
    });
  }
});

// M2: merge and auto-deploy. Every combination of trigger x deployment approved x pause read back x freeze.
function m2Expected(trigger, deploy, pause, freeze) {
  if (trigger === 'UNKNOWN') return { verdict: 'HOLD', codes: [REASONS.DOWNSTREAM_EFFECT_COUPLING_UNRESOLVED], outcome: null };
  if (trigger === 'NONE' || trigger === 'MANUAL') return { verdict: 'ALLOW', codes: [], outcome: 'NO_COUPLED_EFFECT' };
  if (deploy && freeze) return { verdict: 'HOLD', codes: [REASONS.EVIDENCE_FREEZE_ACTIVE], outcome: null };
  if (deploy) return { verdict: 'ALLOW', codes: [], outcome: 'MERGE_WITH_COUPLED_DEPLOYMENT_ACCEPTED' };
  if (pause) return { verdict: 'ALLOW', codes: [], outcome: 'PAUSE_TRIGGER_THEN_MERGE' };
  return { verdict: 'HOLD', codes: [REASONS.DEFER_MERGE], outcome: null };
}

function mergePlan(downstream) {
  return plan({
    operation: { action: 'merge', environment: 'alpha', targets: ['app'] },
    authority: [allow('app', 'merge', 'alpha')],
    downstream
  });
}

test('M2: merge and auto-deploy, every combination', async (t) => {
  let rows = 0;
  for (const trigger of TRIGGERS) {
    for (const deploy of [true, false]) {
      for (const pause of [true, false]) {
        for (const freeze of [true, false]) {
          rows += 1;
          const expected = m2Expected(trigger, deploy, pause, freeze);
          await t.test(`${trigger} deploy=${deploy} pause=${pause} freeze=${freeze}`, () => {
            const result = checkPlan(mergePlan({
              trigger,
              deployment_approved: deploy,
              pause_read_back: pause,
              evidence_freeze: freeze,
              freeze_end_approved: false
            }), { now: NOW });
            assert.equal(result.verdict, expected.verdict, JSON.stringify(result.reasons));
            assert.deepEqual(codes(result), expected.codes);
            assert.equal(result.outcome, expected.outcome);
            if (expected.outcome === 'MERGE_WITH_COUPLED_DEPLOYMENT_ACCEPTED' || expected.outcome === 'PAUSE_TRIGGER_THEN_MERGE') {
              assert.ok(result.required_read_back.length > 0);
            }
          });
        }
      }
    }
  }
  assert.equal(rows, TRIGGERS.length * 8);
});

test('M2: an approval that ends the freeze lets the coupled deployment run', () => {
  const result = checkPlan(mergePlan({
    trigger: 'AUTO_ON_BRANCH_UPDATE', deployment_approved: true, pause_read_back: false, evidence_freeze: true, freeze_end_approved: true
  }), { now: NOW });
  assert.equal(result.verdict, 'ALLOW');
  assert.equal(result.outcome, 'MERGE_WITH_COUPLED_DEPLOYMENT_ACCEPTED');
  assert.ok(result.required_read_back.some((line) => /freeze/.test(line)));
});

test('M2: downstream and its flags are required and must be true or false', async (t) => {
  const autoFlags = { trigger: 'AUTO_ON_MERGE', deployment_approved: true, pause_read_back: false, evidence_freeze: true, freeze_end_approved: false };
  const rows = [
    { name: 'a merge with no downstream section', plan: mergePlan(undefined) },
    { name: 'a push with no downstream section', plan: plan({ operation: { action: 'push', environment: 'alpha', targets: ['app'] }, downstream: undefined }) },
    ...['"yes"', '"true"', '1'].map((raw) => ({
      name: `evidence_freeze written as ${raw}`,
      plan: mergePlan({ ...autoFlags, evidence_freeze: JSON.parse(raw) })
    })),
    ...['deployment_approved', 'pause_read_back', 'evidence_freeze', 'freeze_end_approved'].map((flag) => {
      const downstream = { ...autoFlags };
      delete downstream[flag];
      return { name: `automatic trigger with ${flag} left out`, plan: mergePlan(downstream) };
    }),
    { name: 'a flag that is not true or false on a manual trigger', plan: mergePlan({ trigger: 'MANUAL', deployment_approved: 'no' }) }
  ];
  for (const row of rows) {
    await t.test(row.name, () => {
      const result = checkPlan(row.plan, { now: NOW });
      assert.equal(result.verdict, 'HOLD');
      assert.deepEqual(codes(result), [REASONS.PLAN_INVALID]);
    });
  }
});

test('production changes need rollback and backup evidence', async (t) => {
  const prod = (operation) => plan({ environment: 'production', operation: { action: 'migrate', environment: 'production', targets: ['app'], revision: REVISION, release_uat: releaseUat(), ...operation }, authority: [allow('app', 'migrate', 'production')] });
  const rows = [
    { name: 'migrate with rollback and retrievable backup evidence', plan: prod({ rollback: PROD_ROLLBACK, backup_evidence: BACKUP }), verdict: 'ALLOW', codes: [] },
    { name: 'migrate with neither', plan: prod({}), verdict: 'HOLD', codes: [REASONS.BACKUP_EVIDENCE_MISSING, REASONS.ROLLBACK_EVIDENCE_MISSING] },
    { name: 'migrate with no rollback plan', plan: prod({ backup_evidence: BACKUP }), verdict: 'HOLD', codes: [REASONS.ROLLBACK_EVIDENCE_MISSING] },
    { name: 'rollback in another environment', plan: prod({ rollback: { ...ROLLBACK, environment: 'alpha' }, backup_evidence: BACKUP }), verdict: 'HOLD', codes: [REASONS.ROLLBACK_EVIDENCE_MISSING] },
    ...BACKUP_LEVELS.slice(0, BACKUP_LEVELS.indexOf('retrievable')).map((level) => ({
      name: `backup evidence only at level ${level}`,
      plan: prod({ rollback: PROD_ROLLBACK, backup_evidence: { ...BACKUP, level } }),
      verdict: 'HOLD',
      codes: [REASONS.BACKUP_EVIDENCE_MISSING]
    })),
    { name: 'backup evidence with no reference', plan: prod({ rollback: PROD_ROLLBACK, backup_evidence: { level: 'fully_recoverable' } }), verdict: 'HOLD', codes: [REASONS.BACKUP_EVIDENCE_MISSING] },
    { name: 'backup evidence with an unknown level', plan: prod({ rollback: PROD_ROLLBACK, backup_evidence: { ...BACKUP, level: 'great' } }), verdict: 'HOLD', codes: [REASONS.BACKUP_EVIDENCE_MISSING] },
    {
      name: 'a production restart needs rollback but no backup evidence',
      plan: plan({ environment: 'production', operation: { action: 'restart', environment: 'production', targets: ['app'], rollback: PROD_ROLLBACK }, authority: [allow('app', 'restart', 'production')] }),
      verdict: 'ALLOW',
      codes: []
    },
    {
      name: 'a production restart with an auto-deploy coupled still needs backup evidence',
      plan: plan({
        environment: 'production',
        operation: { action: 'restart', environment: 'production', targets: ['app'], rollback: PROD_ROLLBACK },
        authority: [allow('app', 'restart', 'production')],
        downstream: { trigger: 'AUTO_ON_BRANCH_UPDATE', deployment_approved: true, pause_read_back: false, evidence_freeze: false, freeze_end_approved: false }
      }),
      verdict: 'HOLD',
      codes: [REASONS.BACKUP_EVIDENCE_MISSING, RELEASE_CODES.missing]
    },
    {
      name: 'an alpha migrate needs neither',
      plan: plan({ operation: { action: 'migrate', environment: 'alpha', targets: ['app'] }, authority: [allow('app', 'migrate', 'alpha')] }),
      verdict: 'ALLOW',
      codes: []
    }
  ];
  for (const row of rows) {
    await t.test(row.name, () => {
      const result = checkPlan(row.plan, { now: NOW });
      assert.equal(result.verdict, row.verdict, JSON.stringify(result.reasons));
      assert.deepEqual(codes(result), [...row.codes].sort());
    });
  }
});

test('routes: fallback rules', async (t) => {
  const first = { route: 'mcp', target: 'app', privilege: 'deploy', credential: 'PLATFORM_ALPHA_TOKEN', effect: 'deploy' };
  const rows = [
    { name: 'one selected route', routes: [{ ...first, outcome: 'selected', pre_approved: true }], verdict: 'ALLOW', codes: [] },
    { name: 'one selected ssh route', routes: [{ ...first, route: 'ssh', outcome: 'selected', pre_approved: true }], verdict: 'ALLOW', codes: [] },
    {
      name: 'pre-approved fallback after a failure before any effect',
      routes: [{ ...first, outcome: 'failed_before_effect' }, { ...first, route: 'api', outcome: 'selected', pre_approved: true }],
      verdict: 'ALLOW_WITH_NOTICE',
      codes: []
    },
    {
      name: 'fallback that is not pre-approved',
      routes: [{ ...first, outcome: 'failed_before_effect' }, { ...first, route: 'api', outcome: 'selected', pre_approved: false }],
      verdict: 'HOLD',
      codes: [REASONS.ROUTE_FALLBACK_REFUSED]
    },
    {
      name: 'pre-approved written as "yes"',
      routes: [{ ...first, outcome: 'failed_before_effect' }, { ...first, route: 'api', outcome: 'selected', pre_approved: 'yes' }],
      verdict: 'HOLD',
      codes: [REASONS.PLAN_INVALID]
    },
    ...['target', 'privilege', 'effect'].map((key) => ({
      name: `fallback that changes ${key}`,
      routes: [{ ...first, outcome: 'failed_before_effect' }, { ...first, route: 'browser', [key]: 'other', outcome: 'selected', pre_approved: true }],
      verdict: 'HOLD',
      codes: [REASONS.ROUTE_FALLBACK_REFUSED]
    })),
    {
      name: 'fallback that changes the credential',
      routes: [{ ...first, outcome: 'failed_before_effect' }, { ...first, route: 'api', credential: 'PLATFORM_ROOT_TOKEN', outcome: 'selected', pre_approved: true }],
      verdict: 'HOLD',
      codes: [REASONS.ROUTE_FALLBACK_REFUSED]
    },
    ...['failed_after_effect', 'outcome_unknown'].map((outcome) => ({
      name: `earlier route ${outcome}`,
      routes: [{ ...first, outcome }, { ...first, route: 'api', outcome: 'selected', pre_approved: true }],
      verdict: 'HOLD',
      codes: [REASONS.PRIOR_ATTEMPT_AMBIGUOUS]
    })),
    {
      name: 'no selected route',
      routes: [{ ...first, outcome: 'failed_before_effect' }],
      verdict: 'HOLD',
      codes: [REASONS.PLAN_INVALID]
    }
  ];
  for (const row of rows) {
    await t.test(row.name, () => {
      const result = checkPlan(plan({ routes: row.routes }), { now: NOW });
      assert.equal(result.verdict, row.verdict, JSON.stringify(result.reasons));
      assert.deepEqual(codes(result), row.codes);
    });
  }
});

test('plan shape and secrets fail closed', async (t) => {
  const rows = [
    { name: 'not an object', plan: [], code: REASONS.PLAN_INVALID },
    { name: 'wrong schema', plan: plan({ schema: 'other' }), code: REASONS.PLAN_INVALID },
    { name: 'no environment', plan: plan({ operation: { action: 'deploy', targets: ['app'] } }), code: REASONS.PLAN_INVALID },
    { name: 'unknown target', plan: plan({ operation: { action: 'deploy', environment: 'alpha', targets: ['ghost'] } }), code: REASONS.PLAN_INVALID },
    ...['resource', 'action', 'scope', 'effect'].flatMap((field) => ['', ' \t'].map((value) => ({
      name: `blank authority ${field}: ${JSON.stringify(value)}`,
      plan: plan({ authority: [{ ...allow('app', 'deploy', 'alpha'), [field]: value }] }),
      code: REASONS.PLAN_INVALID,
      detail: 'authority entry 1 needs resource, action, scope and effect (allow or deny)'
    }))),
    { name: 'empty operation target list', plan: plan({ operation: { action: 'deploy', environment: 'alpha', targets: [] } }), code: REASONS.PLAN_INVALID, detail: 'operation.targets must name at least one target id' },
    { name: 'empty declared target list', plan: plan({ targets: [], bindings: [] }), code: REASONS.PLAN_INVALID, detail: 'operation.targets entry 1 is not a declared target' },
    { name: 'resource with no provider read-back', plan: plan({ resources: [{ id: 'db', name_environment: 'alpha', temporary: false }, resource('bucket', 'alpha')] }), code: REASONS.PLAN_INVALID },
    { name: 'resource with temporary left out', plan: plan({ resources: [{ ...resource('db', 'alpha'), temporary: undefined }, resource('bucket', 'alpha')] }), code: REASONS.PLAN_INVALID },
    { name: 'target with temporary written as "yes"', plan: plan({ targets: [target('app', 'alpha', 'alpha', { temporary: 'yes' })] }), code: REASONS.PLAN_INVALID },
    { name: 'unknown trigger', plan: plan({ downstream: { trigger: 'SOMETIMES' } }), code: REASONS.PLAN_INVALID },
    { name: 'bad binding access', plan: plan({ bindings: [{ target: 'app', resource: 'db', access: 'admin' }] }), code: REASONS.PLAN_INVALID },
    { name: 'empty extra action list', plan: plan({ operation: { action: 'deploy', environment: 'alpha', targets: ['app'], actions: [] }, authority: [] }), code: REASONS.PLAN_INVALID },
    {
      name: 'extra action on an undeclared id',
      plan: plan({ operation: { action: 'deploy', environment: 'alpha', targets: ['app'], actions: [{ resource: 'prod-dns-zone', action: 'delete' }] }, authority: [allow('app', 'deploy', 'alpha'), allow('prod-dns-zone', 'delete', 'alpha')] }),
      code: REASONS.PLAN_INVALID
    },
    { name: 'token-shaped value', plan: plan({ note: `ghp_${'a'.repeat(36)}` }), code: REASONS.SECRET_IN_PLAN },
    { name: 'URL with a password', plan: plan({ note: 'postgres://user:hunter2@db.example.test/app' }), code: REASONS.SECRET_IN_PLAN },
    { name: 'value under a secret-named key', plan: plan({ api_token: 'plain-value-here' }), code: REASONS.SECRET_IN_PLAN },
    { name: 'value under a camel-case secret key', plan: plan({ clientSecret: 'plain-value-here' }), code: REASONS.SECRET_IN_PLAN },
    { name: 'upper-case value that is not a key name', plan: plan({ accessToken: 'HUNTER2' }), code: REASONS.SECRET_IN_PLAN },
    { name: 'numeric password', plan: plan({ db_password: 123456 }), code: REASONS.SECRET_IN_PLAN }
  ];
  for (const row of rows) {
    await t.test(row.name, () => {
      const result = checkPlan(row.plan, { now: NOW });
      assert.equal(result.verdict, 'HOLD');
      assert.ok(codes(result).includes(row.code), JSON.stringify(result.reasons));
      if (row.detail) assert.deepEqual(result.reasons, [{ code: row.code, detail: row.detail }]);
    });
  }
  await t.test('a key name under a secret-named key is a reference, not a value', () => {
    assert.equal(checkPlan(plan({ api_token: 'COOLIFY_ALPHA_TOKEN' }), { now: NOW }).verdict, 'ALLOW');
  });
  await t.test('a token used as an id is reported by place, never echoed', () => {
    const token = `ghp_${'b'.repeat(36)}`;
    const result = checkPlan(plan({ operation: { action: 'deploy', environment: 'alpha', targets: [token] } }), { now: NOW });
    assert.deepEqual(codes(result), [REASONS.SECRET_IN_PLAN]);
    assert.equal(JSON.stringify(result).includes(token), false);
  });
});

// Secret-shaped values every free-text field must refuse without echoing them.
const SECRET_SAMPLES = [
  ['model API key', `sk-${'a'.repeat(24)}`],
  ...['o', 'u', 's', 'r'].map((kind) => [`GitHub ${kind} token`, `gh${kind}_${'b'.repeat(36)}`]),
  ['fine-grained GitHub token', `github_pat_${'c'.repeat(30)}`],
  ...['a', 'b', 'p', 'r', 's'].map((kind) => [`Slack ${kind} token`, `xox${kind}-${'d'.repeat(20)}`]),
  ['AWS access key', `AKIA${'E'.repeat(16)}`],
  ['Google API key', `AIza${'f'.repeat(24)}`],
  ['bearer token', `bEaReR ${'g'.repeat(24)}`],
  ['JWT', `eyJ${'h'.repeat(12)}.${'i'.repeat(16)}.${'j'.repeat(16)}`],
  ['private key', ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ')],
  ['URL with credentials', 'https://owner:hunter2@test-app.example.test/']
];

test('remaining secret patterns and key names refuse without echoing values; references allow', async (t) => {
  const patterns = SECRET_SAMPLES;
  const keys = ['passwd', 'passphrase', 'secret', 'apiKey', 'apikey', 'private_key', 'privateKey', 'credential', 'passwords', 'tokens', 'api_keys', 'credentials'];
  const rows = [
    ...patterns.map(([name, value]) => ({ name, value, extra: { note: value }, where: 'note' })),
    ...keys.map((key) => ({ name: `secret key ${key}`, value: 'synthetic-value-for-tests', extra: { [key]: 'synthetic-value-for-tests' }, where: key })),
    ...[
      ['object under secret key', (value) => ({ api_token: { value } }), 'api_token.value'],
      ['array under secret key', (value) => ({ credentials: [value] }), 'credentials[0]'],
      ['object in array under secret key', (value) => ({ privateKey: [{ value }] }), 'privateKey[0].value'],
      ['array in object under secret key', (value) => ({ clientSecret: { values: [value] } }), 'clientSecret.values[0]'],
    ].map(([name, wrap, where]) => ({ name, value: `sk-${'k'.repeat(24)}`, extra: wrap(`sk-${'k'.repeat(24)}`), where })),
  ];
  for (const row of rows) {
    await t.test(row.name, () => {
      const result = checkPlan(plan(row.extra), { now: NOW });
      const output = JSON.stringify(result);
      assert.equal(result.verdict, 'HOLD');
      assert.deepEqual(result.reasons, [{ code: REASONS.SECRET_IN_PLAN, detail: `${row.where} looks like a secret value; plans carry key names and references only` }]);
      assert.equal(output.includes(row.value), false, 'the result must not echo the secret value');
      const cli = spawnSync(process.execPath, [checkerPath, '--stdin', '--now', '2026-10-25'], { encoding: 'utf8', input: JSON.stringify(plan(row.extra)) });
      assert.equal(cli.status, 2, cli.stderr);
      assert.deepEqual(JSON.parse(cli.stdout).reasons, result.reasons);
      assert.equal(`${cli.stdout}${cli.stderr}`.includes(row.value), false, 'stdout and stderr must not echo the secret value');
    });
  }
  for (const key of keys) {
    await t.test(`key-name reference under ${key}`, () => {
      const result = checkPlan(plan({ [key]: 'PLATFORM_ALPHA_TOKEN' }), { now: NOW });
      assert.equal(result.verdict, 'ALLOW');
      assert.deepEqual(result.reasons, []);
    });
  }
  await t.test('references nested in objects and arrays under secret keys', () => {
    const result = checkPlan(plan({ credentials: [{ apiKey: 'PLATFORM_ALPHA_TOKEN' }], privateKey: { names: ['PLATFORM_ALPHA_KEY'] } }), { now: NOW });
    assert.equal(result.verdict, 'ALLOW');
    assert.deepEqual(result.reasons, []);
  });
});

function envPlan(environment, operation = {}) {
  return plan({
    environment,
    operation: { action: 'migrate', environment, targets: ['app'], revision: REVISION, release_uat: releaseUat(), ...operation },
    authority: [allow('app', 'migrate', environment)]
  });
}

test('production is any environment that is not plainly non-production', async (t) => {
  for (const environment of ['production', 'Production', 'prod', 'PROD', 'live', 'prd', 'prod-eu', 'production-eu', 'prod1', 'main', 'staging-prod']) {
    await t.test(`${environment} needs rollback and backup evidence`, () => {
      const result = checkPlan(envPlan(environment), { now: NOW });
      assert.equal(result.verdict, 'HOLD');
      assert.deepEqual(codes(result), [REASONS.BACKUP_EVIDENCE_MISSING, REASONS.ROLLBACK_EVIDENCE_MISSING]);
      const covered = checkPlan(envPlan(environment, { rollback: { ...ROLLBACK, environment }, backup_evidence: BACKUP }), { now: NOW });
      assert.equal(covered.verdict, 'ALLOW', JSON.stringify(covered.reasons));
    });
  }
  for (const environment of ['alpha', 'alpha-eu', 'beta', 'staging', 'stage', 'dev', 'development', 'qa', 'uat', 'sandbox', 'local']) {
    await t.test(`${environment} needs neither`, () => {
      assert.equal(checkPlan(envPlan(environment), { now: NOW }).verdict, 'ALLOW');
    });
  }
  for (const environment of ['dr-restore', 'restore-drill', 'preview-42', 'load-test']) {
    await t.test(`${environment} resources must be temporary`, () => {
      const result = checkPlan(envPlan(environment), { now: NOW });
      assert.equal(result.verdict, 'HOLD');
      assert.deepEqual(codes(result), [REASONS.TEMPORARY_RESOURCE_INCOMPLETE], JSON.stringify(result.reasons));
    });
  }
});

test('a production store reached through an owner exception still needs rollback and backup evidence', () => {
  const exceptionPlan = (operation) => plan({
    operation: { action: 'deploy', environment: 'alpha', targets: ['app'], ...operation },
    resources: [resource('db', 'alpha'), resource('bucket', 'alpha'), resource('db-prod', 'production')],
    bindings: [write('app', 'db'), write('app', 'bucket'), write('app', 'db-prod')],
    exceptions: [{ resources: ['db-prod'], environments: ['alpha'], reason: 'one-off data copy', end_date: FUTURE }]
  });
  const bare = checkPlan(exceptionPlan({}), { now: NOW });
  assert.equal(bare.verdict, 'HOLD');
  assert.deepEqual(codes(bare), [REASONS.BACKUP_EVIDENCE_MISSING, REASONS.ROLLBACK_EVIDENCE_MISSING]);
  const covered = checkPlan(exceptionPlan({ rollback: { ...ROLLBACK, environment: 'alpha' }, backup_evidence: BACKUP }), { now: NOW });
  assert.equal(covered.verdict, 'ALLOW_WITH_NOTICE', JSON.stringify(covered.reasons));
});

test('remaining refusal rules each have a row', async (t) => {
  const crossBucket = (exception) => plan({
    targets: [target('app', 'alpha'), target('app-prod', 'production')],
    bindings: [write('app', 'db'), write('app', 'bucket'), write('app-prod', 'bucket')],
    exceptions: [exception]
  });
  const first = { route: 'mcp', target: 'app', privilege: 'deploy', credential: 'PLATFORM_ALPHA_TOKEN', effect: 'deploy' };
  const rows = [
    { name: 'authority entry for another resource does not count', plan: plan({ authority: [allow('bucket', 'deploy', 'alpha')] }), codes: [REASONS.NOT_AUTHORISED] },
    { name: 'owner exception with no end date', plan: crossBucket({ resources: ['bucket'], environments: ['production'], reason: 'shared media' }), codes: [REASONS.RESOURCE_IDENTITY_MISMATCH] },
    { name: 'owner exception ending on 2026-02-30', plan: crossBucket({ resources: ['bucket'], environments: ['production'], reason: 'shared media', end_date: '2026-02-30' }), codes: [REASONS.RESOURCE_IDENTITY_MISMATCH] },
    { name: 'owner exception whose resources is a string', plan: crossBucket({ resources: 'bucket', environments: ['production'], reason: 'shared media', end_date: FUTURE }), codes: [REASONS.PLAN_INVALID] },
    { name: 'owner exception whose environments is empty', plan: crossBucket({ resources: ['bucket'], environments: [], reason: 'shared media', end_date: FUTURE }), codes: [REASONS.PLAN_INVALID] },
    { name: 'production rollback with no environment', plan: envPlan('production', { rollback: ROLLBACK, backup_evidence: BACKUP }), codes: [REASONS.ROLLBACK_EVIDENCE_MISSING] },
    { name: 'rollback that is not an object', plan: envPlan('production', { rollback: 'redeploy', backup_evidence: BACKUP }), codes: [REASONS.PLAN_INVALID] },
    { name: 'backup evidence that is not an object', plan: envPlan('production', { rollback: PROD_ROLLBACK, backup_evidence: 'retrievable' }), codes: [REASONS.PLAN_INVALID] },
    { name: 'two resources with one id', plan: plan({ resources: [resource('db', 'alpha'), resource('db', 'production'), resource('bucket', 'alpha')] }), codes: [REASONS.PLAN_INVALID] },
    { name: 'target with no environment', plan: plan({ targets: [{ ...target('app', 'alpha'), environment: '' }] }), codes: [REASONS.PLAN_INVALID] },
    { name: 'resource with no name environment', plan: plan({ resources: [{ ...resource('db', 'alpha'), name_environment: undefined }, resource('bucket', 'alpha')] }), codes: [REASONS.PLAN_INVALID] },
    { name: 'binding to an undeclared resource', plan: plan({ bindings: [write('app', 'ghost')] }), codes: [REASONS.PLAN_INVALID] },
    { name: 'authority entry with an unknown effect', plan: plan({ authority: [{ resource: 'app', action: 'deploy', scope: 'alpha', effect: 'maybe' }] }), codes: [REASONS.PLAN_INVALID] },
    { name: 'route with an unknown outcome', plan: plan({ routes: [{ ...first, outcome: 'skipped' }, { ...first, route: 'api', outcome: 'selected', pre_approved: true }] }), codes: [REASONS.PLAN_INVALID] },
    { name: 'two selected routes', plan: plan({ routes: [{ ...first, outcome: 'selected', pre_approved: true }, { ...first, route: 'api', outcome: 'selected', pre_approved: true }] }), codes: [REASONS.PLAN_INVALID] },
    { name: 'selected route that is not last', plan: plan({ routes: [{ ...first, outcome: 'selected', pre_approved: true }, { ...first, route: 'api', outcome: 'failed_before_effect' }] }), codes: [REASONS.PLAN_INVALID] },
    {
      name: 'fallback with its fields left out on both routes',
      plan: plan({ routes: [{ route: 'mcp', outcome: 'failed_before_effect' }, { route: 'api', outcome: 'selected', pre_approved: true }] }),
      codes: [REASONS.ROUTE_FALLBACK_REFUSED]
    },
    { name: 'secret-shaped object key', plan: plan({ labels: { [`ghp_${'c'.repeat(36)}`]: 'x' } }), codes: [REASONS.SECRET_IN_PLAN] },
    {
      name: 'alpha deploy with a production target declared through an owner exception and no evidence',
      plan: {
        ...crossBucket({ resources: ['bucket'], environments: ['production'], reason: 'shared media', end_date: FUTURE }),
        operation: { action: 'deploy', environment: 'alpha', targets: ['app'] }
      },
      codes: [REASONS.BACKUP_EVIDENCE_MISSING, REASONS.ROLLBACK_EVIDENCE_MISSING]
    },
    { name: 'qa-prd is production', plan: envPlan('qa-prd'), codes: [REASONS.BACKUP_EVIDENCE_MISSING, REASONS.ROLLBACK_EVIDENCE_MISSING] },
    { name: 'staging-live is production', plan: envPlan('staging-live'), codes: [REASONS.BACKUP_EVIDENCE_MISSING, REASONS.ROLLBACK_EVIDENCE_MISSING] },
    { name: 'uat-production is production', plan: envPlan('uat-production'), codes: [REASONS.BACKUP_EVIDENCE_MISSING, REASONS.ROLLBACK_EVIDENCE_MISSING] },
    { name: 'drill resources must be temporary', plan: envPlan('drill'), codes: [REASONS.TEMPORARY_RESOURCE_INCOMPLETE] },
    { name: 'testing resources must be temporary', plan: envPlan('testing'), codes: [REASONS.TEMPORARY_RESOURCE_INCOMPLETE] },
    {
      name: 'production rollback with an environment but no plan',
      plan: envPlan('production', { rollback: { environment: 'production' }, backup_evidence: BACKUP }),
      codes: [REASONS.ROLLBACK_EVIDENCE_MISSING]
    },
    ...[
      ['target named alpha read back as production', [target('app', 'alpha', 'production')], [resource('db', 'alpha'), resource('bucket', 'alpha')]],
      ['target named production read back as alpha', [target('app', 'production', 'alpha')], [resource('db', 'alpha'), resource('bucket', 'alpha')]],
      ['resource named production read back as alpha', [target('app', 'alpha')], [resource('db', 'production', 'alpha'), resource('bucket', 'alpha')]],
      ['resource named alpha read back as production', [target('app', 'alpha')], [resource('db', 'alpha', 'production'), resource('bucket', 'alpha')]]
    ].map(([name, targets, resources]) => ({
      name: `${name} also needs production evidence`,
      plan: plan({ operation: { action: 'deploy', environment: 'alpha', targets: ['app'], revision: REVISION, release_uat: releaseUat() }, targets, resources }),
      codes: [REASONS.BACKUP_EVIDENCE_MISSING, REASONS.RESOURCE_IDENTITY_MISMATCH, REASONS.ROLLBACK_EVIDENCE_MISSING]
    })),
    { name: 'selected route with an unknown name', plan: plan({ routes: [{ ...first, route: 'telnet', outcome: 'selected', pre_approved: true }] }), codes: [REASONS.PLAN_INVALID] }
  ];
  for (const row of rows) {
    await t.test(row.name, () => {
      const result = checkPlan(row.plan, { now: NOW });
      assert.equal(result.verdict, 'HOLD', JSON.stringify(result.reasons));
      assert.deepEqual(codes(result), row.codes);
    });
  }
});

test('plan hash is stable across key order and changes with content', () => {
  const a = plan();
  const reordered = Object.fromEntries(Object.entries(a).reverse());
  assert.equal(planHash(a), planHash(reordered));
  assert.notEqual(planHash(a), planHash(plan({ environment: 'production' })));
  assert.equal(checkPlan(a, { now: NOW }).plan_sha256, planHash(a));
});

test('command line: example plan allows, a hold exits 2, usage errors exit 1', () => {
  const run = (args, input) => spawnSync(process.execPath, [checkerPath, ...args], { encoding: 'utf8', input });
  const example = run([examplePath, '--now', '2026-10-25']);
  assert.equal(example.status, 0, example.stderr);
  const output = JSON.parse(example.stdout);
  assert.equal(output.verdict, 'ALLOW');
  assert.equal(output.checked_at, '2026-10-25T00:00:00.000Z');

  const held = run(['--stdin', '--now', '2026-10-25'], JSON.stringify(plan({ authority: [] })));
  assert.equal(held.status, 2);
  assert.equal(JSON.parse(held.stdout).verdict, 'HOLD');

  assert.equal(run([]).status, 1);
  const notJson = run(['--stdin'], 'COOLIFY_TOKEN=abc123 not json');
  assert.equal(notJson.status, 1);
  assert.equal(notJson.stderr.includes('COOLIFY'), false, 'a parse error must not echo the input');
  assert.equal(run([examplePath, '--now', 'yesterday']).status, 1);
  assert.equal(run([examplePath, '--now', '2026-02-30']).status, 1);
  assert.equal(run([examplePath, '--now']).status, 1);
  assert.equal(run([examplePath, '--verbose']).status, 1);
});

test('skill text stays within its budget and names every reason the checker can return', () => {
  const skill = fs.readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.ok(Buffer.byteLength(skill) <= 6144, 'SKILL.md should stay under about 6 KB');
  // Windows checks the file out with CRLF line endings: hold the same cap there on every platform.
  assert.ok(Buffer.byteLength(skill.replace(/\r?\n/g, '\r\n')) <= 6144, 'SKILL.md should stay under about 6 KB with CRLF line endings');
  for (const code of Object.values(REASONS)) assert.ok(skill.includes(code), `SKILL.md should explain ${code}`);
  const listed = (lead) => {
    const line = skill.split('\n').find((entry) => entry.includes(lead));
    return line.slice(line.indexOf(lead) + lead.length).split(/[.)]| in it/)[0].split(/, | or /).map((word) => word.trim()).filter(Boolean);
  };
  assert.deepEqual(listed('has a production word ('), [...PRODUCTION_WORDS], 'SKILL.md production words should match the checker');
  assert.deepEqual(listed('none of these words: '), [...NON_PRODUCTION_WORDS], 'SKILL.md non-production words should match the checker');
  assert.deepEqual(listed('whose name has '), [...TEMPORARY_WORDS], 'SKILL.md temporary words should match the checker');
  const routeLine = skill.split('\n').find((entry) => entry.includes('**Pick the route**')) || '';
  assert.deepEqual([...routeLine.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]), [...ROUTES], 'SKILL.md routes should match the checker, in order');
  const release = fs.readFileSync(path.join(skillRoot, 'references', 'release-uat.md'), 'utf8');
  const checker = require(checkerPath);
  for (const word of [...checker.REVISION_ACTIONS, ...checker.OTHER_PRODUCTION_ACTIONS, ...checker.ACCESS_LIMITS, ...checker.DATA_RULES]) {
    assert.ok(release.includes('`' + word + '`'), 'release-uat.md should name ' + word);
  }
  assert.ok(skill.includes('(references/release-uat.md)'), 'SKILL.md should link the release UAT reference');
  assert.ok(skill.includes('(references/live-change-rules.md)'), 'SKILL.md should link the live-change rules');
  assert.ok(skill.includes('**Trigger pauses, host resizes, SSH, stages:** [rules](references/live-change-rules.md)'), 'SKILL.md should route staged changes through the live-change rules');
  const rules = fs.readFileSync(path.join(skillRoot, 'references', 'live-change-rules.md'), 'utf8');
  for (const claim of ['**Pausing a trigger**', '**Host resizes**', '[stages](staged-change.md)', '`ssh` with the owner\'s own keys comes first', 'No SSH broker']) {
    assert.ok(rules.includes(claim), `live-change-rules.md should keep "${claim}"`);
  }
  const contract = fs.readFileSync(path.join(skillRoot, 'references', 'backup-and-recovery.md'), 'utf8');
  for (const claim of ['configured', 'local copy made', 'uploaded', 'retrievable', 'database recoverable', 'fully recoverable', 'unlimited']) {
    assert.ok(contract.includes(claim), `backup contract should state the "${claim}" level`);
  }
  for (const claim of ['## Recovery objectives', '(RPO)', '(RTO)']) {
    assert.ok(contract.includes(claim), `backup contract should keep "${claim}"`);
  }
});

test('release UAT: production deploy without release_uat holds', () => {
  const result = run(livePlan({ release_uat: undefined }));
  assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
  assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
  const cli = spawnSync(process.execPath, [checkerPath, '--stdin', '--now', '2026-10-25'], { encoding: 'utf8', input: JSON.stringify(livePlan({ release_uat: undefined })) });
  assert.equal(cli.status, 2, cli.stdout);
});

test('release UAT: coupled auto-deploy merge to production without release_uat holds', () => {
  const coupled = { trigger: 'AUTO_ON_MERGE', deployment_approved: true, pause_read_back: false, evidence_freeze: false, freeze_end_approved: false };
  const bare = run(livePlan({ action: 'merge', revision: undefined, release_uat: undefined }, { downstream: coupled }));
  assert.equal(bare.verdict, 'HOLD', JSON.stringify(bare));
  assert.deepEqual(codes(bare), [RELEASE_CODES.missing]);
  assert.ok(bare.reasons.some((reason) => /pause the trigger/.test(reason.detail)), 'the hold should offer the separate promote');
  const paused = run(livePlan({ action: 'merge', revision: undefined, release_uat: undefined }, { downstream: { ...coupled, deployment_approved: false, pause_read_back: true } }));
  assert.equal(paused.verdict, 'ALLOW', JSON.stringify(paused.reasons));
  const tested = run(livePlan({ action: 'merge' }, { downstream: coupled }));
  assert.equal(tested.verdict, 'ALLOW', JSON.stringify(tested.reasons));
});

test('release UAT: matching passed agent and owner UAT at the same revision allows', () => {
  const result = run(livePlan());
  assert.equal(result.verdict, 'ALLOW', JSON.stringify(result.reasons));
  assert.ok(result.required_read_back.some((line) => line.includes(SOURCE) && line.includes(ARTEFACT) && /running/.test(line)),
    JSON.stringify(result.required_read_back));
  const temporary = run(livePlan({ release_uat: releaseUat({ test_app: testAppSummary({ temporary: true }) }) }));
  assert.equal(temporary.verdict, 'ALLOW', JSON.stringify(temporary.reasons));
  assert.ok(temporary.required_read_back.some((line) => line.includes('app-staging') && /gone/.test(line)), 'a temporary test app is removed with a read-back');
});

test('release UAT: changed source SHA or artefact after UAT holds', async (t) => {
  const changes = [
    ['live source SHA', { revision: { ...REVISION, source_sha: OTHER_SOURCE } }],
    ['live artefact', { revision: { ...REVISION, artefact: OTHER_ARTEFACT } }],
    ...['test_app', 'agent_uat', 'owner_uat'].flatMap((block) => [
      [`${block} source SHA`, { source_sha: OTHER_SOURCE }],
      [`${block} artefact`, { artefact: OTHER_ARTEFACT }]
    ].map(([name, change]) => {
      const uat = releaseUat();
      uat[block] = { ...uat[block], revision: { ...REVISION, ...change } };
      return [name, { release_uat: uat }];
    }))
  ];
  for (const [name, operation] of changes) {
    await t.test(name, () => {
      const result = run(livePlan(operation));
      assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
      assert.deepEqual(codes(result), [RELEASE_CODES.stale]);
      assert.deepEqual(result.required_read_back, []);
    });
  }
});

test('release UAT: a rollback to the last live revision needs no UAT and reads that revision back', () => {
  const result = run(livePlan({ action: 'rollback', revision: { ...REVISION, last_live: true }, release_uat: undefined }));
  assert.equal(result.verdict, 'ALLOW', JSON.stringify(result.reasons));
  assert.ok(result.required_read_back.some((line) => line.includes(SOURCE) && /running/.test(line)), JSON.stringify(result.required_read_back));
});

test('release UAT: a rebuild from the same source SHA allows with a notice', () => {
  const rebuild = { source_sha: SOURCE, artefact: null, rebuilds_from_source: true };
  const result = run(livePlan({ revision: rebuild }));
  assert.equal(result.verdict, 'ALLOW_WITH_NOTICE', JSON.stringify(result.reasons));
  assert.ok(result.notices.some((notice) => /rebuil/.test(notice) && notice.includes(SOURCE)));
  const otherSource = run(livePlan({ revision: { ...rebuild, source_sha: OTHER_SOURCE } }));
  assert.deepEqual(codes(otherSource), [RELEASE_CODES.stale]);
  const unnamed = run(livePlan({ revision: { source_sha: SOURCE, artefact: null } }));
  assert.deepEqual(codes(unnamed), [REASONS.PLAN_INVALID]);
});

test('release UAT: the owner typed waiver allows with a notice; an incomplete one holds', async (t) => {
  const waived = run(livePlan({ release_uat: undefined, uat_waiver: WAIVER }));
  assert.equal(waived.verdict, 'ALLOW_WITH_NOTICE', JSON.stringify(waived.reasons));
  assert.ok(waived.notices.some((notice) => /waiver/.test(notice) && notice.includes(WAIVER.reason)));
  const rows = [
    ...['granted_by', 'reason', 'reference', 'recorded_at'].map((key) => [`waiver missing ${key}`, withoutKey(WAIVER, key)]),
    ['waiver granted by an agent', { ...WAIVER, granted_by: 'agent' }],
    ['waiver with a blank reason', { ...WAIVER, reason: '  ' }],
    ['waiver with an impossible date', { ...WAIVER, recorded_at: '2026-02-30' }],
    ['waiver dated after the check', { ...WAIVER, recorded_at: '2026-10-26' }],
    ['waiver with no revision', withoutKey(WAIVER, 'revision')],
    ['waiver for another source SHA', { ...WAIVER, revision: { ...REVISION, source_sha: OTHER_SOURCE } }],
    ['waiver for another artefact', { ...WAIVER, revision: { ...REVISION, artefact: OTHER_ARTEFACT } }],
    ['waiver whose revision is not an object', { ...WAIVER, revision: SOURCE }]
  ];
  for (const [name, waiver] of rows) {
    await t.test(name, () => {
      assert.deepEqual(codes(run(livePlan({ release_uat: undefined, uat_waiver: waiver }))), [RELEASE_CODES.missing]);
    });
  }
  await t.test('a deploy with no operation.revision cannot be waived', () => {
    assert.deepEqual(codes(run(livePlan({ revision: undefined, release_uat: undefined, uat_waiver: withoutKey(WAIVER, 'revision') }))), [RELEASE_CODES.missing]);
  });
  await t.test('a create that starts no code is waived with no revision; a waiver naming a revision then holds', () => {
    const create = (waiver) => livePlan({ action: 'create', revision: undefined, release_uat: undefined, uat_waiver: waiver });
    assert.equal(run(create(withoutKey(WAIVER, 'revision'))).verdict, 'ALLOW_WITH_NOTICE');
    assert.deepEqual(codes(run(create(WAIVER))), [RELEASE_CODES.missing]);
  });
  await t.test('a waiver and a release UAT block together are refused', () => {
    assert.deepEqual(codes(run(livePlan({ uat_waiver: WAIVER }))), [REASONS.PLAN_INVALID]);
  });
});

test('release UAT: a missing or failed UAT part holds', async (t) => {
  const uat = releaseUat();
  const rows = [
    ['no test app plan hash', withoutKey(uat, 'test_app_plan_sha256')],
    ['test app plan hash not a SHA-256', { ...uat, test_app_plan_sha256: 'abc' }],
    ['no test app', withoutKey(uat, 'test_app')],
    ['no agent UAT', withoutKey(uat, 'agent_uat')],
    ['no owner UAT', withoutKey(uat, 'owner_uat')],
    ['agent UAT failed', { ...uat, agent_uat: { ...uat.agent_uat, result: 'failed' } }],
    ['owner UAT failed', { ...uat, owner_uat: { ...uat.owner_uat, result: 'failed' } }],
    ['owner UAT pending', { ...uat, owner_uat: { ...uat.owner_uat, result: 'pending' } }],
    ['agent UAT with no checklist', { ...uat, agent_uat: withoutKey(uat.agent_uat, 'checklist') }],
    ['owner UAT with no reference', { ...uat, owner_uat: withoutKey(uat.owner_uat, 'reference') }],
    ['owner UAT with no date', { ...uat, owner_uat: withoutKey(uat.owner_uat, 'recorded_at') }],
    ['owner UAT with no revision', { ...uat, owner_uat: withoutKey(uat.owner_uat, 'revision') }],
    ['agent UAT revision not a SHA', { ...uat, agent_uat: { ...uat.agent_uat, revision: { source_sha: 'main', artefact: ARTEFACT } } }]
  ];
  for (const [name, release] of rows) {
    await t.test(name, () => {
      const result = run(livePlan({ release_uat: release }));
      assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
      assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
    });
  }
  await t.test('release UAT with no live revision', () => {
    assert.deepEqual(codes(run(livePlan({ revision: undefined }))), [RELEASE_CODES.missing]);
  });
});

test('release UAT: a test app in production or equal to the live target holds', async (t) => {
  const rows = [
    ['test app in production', testAppSummary({ environment: 'production', provider_environment: 'production' })],
    ['test app named staging but read back as production', testAppSummary({ provider_environment: 'production' })],
    ['test app in an unnamed environment', testAppSummary({ environment: 'main', provider_environment: 'main' })],
    ['test app is the live target', testAppSummary({ id: 'app' })]
  ];
  for (const [name, app] of rows) {
    await t.test(name, () => {
      const result = run(livePlan({ release_uat: releaseUat({ test_app: app }) }));
      assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
      assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
    });
  }
});

function testAppPlan(targetExtra = {}, environment = 'staging') {
  return plan({
    environment,
    operation: { action: 'deploy', environment, targets: ['app'], revision: REVISION },
    targets: [target('app', environment, environment, { test_app: true, access_limit: 'ip_allowlist', data_rule: 'schema_only', ...targetExtra })]
  });
}

const LIVE_COPY = {
  data_rule: 'live_copy', live_data_approval: 'owner chat, 25 Oct: live copy OK for this run', outbound_off: true,
  temporary: true, temporary_name: true, cleanup_owner: 'controller', end_date: '2026-10-26', removal_read_back: 'provider'
};

test('test app guards: access limit, data rule and live data copies', async (t) => {
  const allowed = [
    ['standing staging test app with schema-only data', testAppPlan()],
    ['live data copy with approval, outbound off and removal by the next day', testAppPlan(LIVE_COPY)],
    ['live data copy ending late on the next day', testAppPlan({ ...LIVE_COPY, end_date: '2026-10-26T23:00:00Z' })],
    ...['platform_auth', 'ip_allowlist', 'private_network'].map((limit) => [`access limit ${limit}`, testAppPlan({ access_limit: limit })]),
    ...['synthetic', 'schema_only'].map((rule) => [`data rule ${rule}`, testAppPlan({ data_rule: rule })])
  ];
  for (const [name, value] of allowed) {
    await t.test(name, () => {
      const result = run(value);
      assert.equal(result.verdict, 'ALLOW', JSON.stringify(result.reasons));
    });
  }
  const held = [
    ['no access limit', testAppPlan({ access_limit: undefined })],
    ['public access', testAppPlan({ access_limit: 'public' })],
    ['no data rule', testAppPlan({ data_rule: undefined })],
    ['free-text data rule', testAppPlan({ data_rule: 'a copy of live' })],
    ['live data copy with no owner OK', testAppPlan(withoutKey(LIVE_COPY, 'live_data_approval'))],
    ['live data copy with outbound left on', testAppPlan({ ...LIVE_COPY, outbound_off: false })],
    ['live data copy with outbound off written as "yes"', testAppPlan({ ...LIVE_COPY, outbound_off: 'yes' })],
    ['live data copy kept as a standing app', testAppPlan({ ...LIVE_COPY, temporary: false })],
    ['live data copy ending two days later', testAppPlan({ ...LIVE_COPY, end_date: '2026-10-27' })],
    ['live data copy with no end date', testAppPlan(withoutKey(LIVE_COPY, 'end_date'))],
    ['test app in production', testAppPlan({}, 'production')]
  ];
  for (const [name, value] of held) {
    await t.test(name, () => {
      const result = run(value);
      assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
      assert.ok(codes(result).includes(RELEASE_CODES.unguarded), JSON.stringify(result.reasons));
    });
  }
  await t.test('a temporary test app still needs every temporary rule', () => {
    const result = run(testAppPlan({ temporary: true }, 'preview-42'));
    assert.deepEqual(codes(result), [REASONS.TEMPORARY_RESOURCE_INCOMPLETE]);
  });
  await t.test('test_app must be true or false', () => {
    assert.deepEqual(codes(run(testAppPlan({ test_app: 'yes' }))), [REASONS.PLAN_INVALID]);
  });
  await t.test('the live plan summary of the test app needs the same guards', () => {
    for (const app of [testAppSummary({ access_limit: undefined }), testAppSummary({ data_rule: 'live_copy' })]) {
      const result = run(livePlan({ release_uat: releaseUat({ test_app: app }) }));
      assert.deepEqual(codes(result), [RELEASE_CODES.unguarded], JSON.stringify(result.reasons));
    }
  });
});

test('release UAT: closed values refuse look-alikes, hidden characters and other spellings', async (t) => {
  const cp = (...points) => String.fromCodePoint(...points);
  const spoofs = (word) => [
    ...variants(word).filter((variant) => variant.text !== word).map((variant) => [variant.id, variant.text]),
    ['zero-width space', `${word}${cp(0x200b)}`],
    ['no-break space', `${word}${cp(0xa0)}`],
    ['trailing space', `${word} `],
    ['upper case', word.toUpperCase()],
    ['Cyrillic look-alike', word.replace(/a|e|o|p/, (letter) => cp({ a: 0x430, e: 0x435, o: 0x43e, p: 0x440 }[letter]))]
  ];
  const places = [
    ['owner UAT result', 'passed', (value) => livePlan({ release_uat: releaseUat({ owner_uat: { ...releaseUat().owner_uat, result: value } }) })],
    ['agent UAT result', 'passed', (value) => livePlan({ release_uat: releaseUat({ agent_uat: { ...releaseUat().agent_uat, result: value } }) })],
    ['waiver granted by', 'owner', (value) => livePlan({ release_uat: undefined, uat_waiver: { ...WAIVER, granted_by: value } })],
    ['access limit', 'platform_auth', (value) => testAppPlan({ access_limit: value })],
    ['data rule', 'synthetic', (value) => testAppPlan({ data_rule: value })],
    ['production action', 'restart', (value) => livePlan({ action: value, revision: undefined, release_uat: undefined })]
  ];
  for (const [place, word, build] of places) {
    assert.notEqual(run(build(word)).verdict, 'HOLD', `${place}: the real value ${word} should pass`);
    for (const [name, value] of spoofs(word)) {
      await t.test(`${place}: ${name}`, () => {
        assert.equal(run(build(value)).verdict, 'HOLD');
      });
    }
  }
});

test('release UAT: secrets in the release UAT block refuse without echo', async (t) => {
  const places = [
    ['owner UAT reference', (value) => releaseUat({ owner_uat: { ...releaseUat().owner_uat, reference: value } }), 'operation.release_uat.owner_uat.reference'],
    ['agent UAT checklist', (value) => releaseUat({ agent_uat: { ...releaseUat().agent_uat, checklist: value } }), 'operation.release_uat.agent_uat.checklist'],
    ['test app id', (value) => releaseUat({ test_app: testAppSummary({ id: value }) }), 'operation.release_uat.test_app.id']
  ];
  for (const [place, build, where] of places) {
    for (const [name, value] of SECRET_SAMPLES) {
      await t.test(`${place}: ${name}`, () => {
        const input = livePlan({ release_uat: build(value) });
        const result = run(input);
        assert.deepEqual(result.reasons, [{ code: REASONS.SECRET_IN_PLAN, detail: `${where} looks like a secret value; plans carry key names and references only` }]);
        const cli = spawnSync(process.execPath, [checkerPath, '--stdin', '--now', '2026-10-25'], { encoding: 'utf8', input: JSON.stringify(input) });
        assert.equal(cli.status, 2, cli.stderr);
        assert.equal(`${cli.stdout}${cli.stderr}`.includes(value), false, 'stdout and stderr must not echo the secret value');
      });
    }
  }
  await t.test('a password under a test app key', () => {
    const result = run(livePlan({ release_uat: releaseUat({ test_app: testAppSummary({ admin_password: 'hunter2-value' }) }) }));
    assert.deepEqual(codes(result), [REASONS.SECRET_IN_PLAN]);
    assert.equal(JSON.stringify(result).includes('hunter2-value'), false);
  });
});

test('release UAT: create and restore on production hold without UAT, with or without operation.revision', async (t) => {
  for (const action of SPEC_NO_REVISION_WAIVABLE) {
    for (const [name, revision] of [['no revision', undefined], ['a revision', REVISION], ['the last live revision', { ...REVISION, last_live: true }]]) {
      await t.test(`${action} with ${name}`, () => {
        const result = run(livePlan({ action, revision, release_uat: undefined }));
        assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
        assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
      });
    }
    await t.test(`${action} with a passed UAT at its revision`, () => {
      assert.equal(run(livePlan({ action })).verdict, 'ALLOW');
    });
  }
  await t.test('an agent-set marker does not exempt a create', () => {
    const result = run(livePlan({ action: 'create', revision: undefined, release_uat: undefined, starts_no_code: true }));
    assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
  });
});

test('release UAT: a moving tag is not an exact build', async (t) => {
  const held = [
    ['image tag latest', 'image:registry.example.test/app:latest'],
    ['image with a version tag only', 'image:registry.example.test/app:1.4.2'],
    ['image digest that is too short', 'image:sha256:abc123'],
    ['container tag', 'container:registry.example.test/app:main'],
    ['build named latest', 'build:latest'],
    ['package on a moving channel', 'package:app@next'],
    ['upper-case moving tag', 'build:LATEST']
  ];
  for (const [name, artefact] of held) {
    await t.test(`${name} on the live revision`, () => {
      const revision = { source_sha: SOURCE, artefact };
      const release = releaseUat({
        test_app: testAppSummary({ revision }),
        agent_uat: { ...releaseUat().agent_uat, revision },
        owner_uat: { ...releaseUat().owner_uat, revision }
      });
      const result = run(livePlan({ revision, release_uat: release }));
      assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
      assert.deepEqual(codes(result), [REASONS.PLAN_INVALID]);
    });
  }
  // A build number or package version names one build only by the registry's word: it allows with a
  // notice and a read-back (L5 rows below).
  const allowed = [
    ['image by digest', `image:registry.example.test/app@sha256:${'d'.repeat(64)}`, 'ALLOW'],
    ['image digest alone', `image:sha256:${'d'.repeat(64)}`, 'ALLOW'],
    ['build number', 'build:20261025.3', 'ALLOW_WITH_NOTICE'],
    ['package version', 'package:app@1.4.2', 'ALLOW_WITH_NOTICE'],
    ['workflow export hash', `export:sha256:${'d'.repeat(64)}`, 'ALLOW']
  ];
  for (const [name, artefact, verdict] of allowed) {
    await t.test(`${name} on every side allows`, () => {
      const revision = { source_sha: SOURCE, artefact };
      const release = releaseUat({
        test_app: testAppSummary({ revision }),
        agent_uat: { ...releaseUat().agent_uat, revision },
        owner_uat: { ...releaseUat().owner_uat, revision }
      });
      const result = run(livePlan({ revision, release_uat: release }));
      assert.equal(result.verdict, verdict, JSON.stringify(result.reasons));
    });
  }
  await t.test('a UAT part at a moving tag while live names a digest is stale', () => {
    const release = releaseUat({ agent_uat: { ...releaseUat().agent_uat, revision: { source_sha: SOURCE, artefact: 'image:registry.example.test/app:latest' } } });
    assert.deepEqual(codes(run(livePlan({ release_uat: release }))), [RELEASE_CODES.stale]);
  });
});

// A live plan whose test app, agent UAT and owner UAT all ran at this artefact.
function sameBuildEverywhere(artefact, operation = {}) {
  const revision = { source_sha: SOURCE, artefact };
  const release = releaseUat({
    test_app: testAppSummary({ revision }),
    agent_uat: { ...releaseUat().agent_uat, revision },
    owner_uat: { ...releaseUat().owner_uat, revision }
  });
  return livePlan({ revision, release_uat: release, ...operation });
}

const COMMIT_40 = 'f'.repeat(40);
const COMMIT_64 = '9'.repeat(64);

// PR 1867 G2 L5: only four image kind words needed a digest, so other kinds passed on a tag.
test('exact build: img/docker-image/ghcr version tags give a notice and digest read-back', async (t) => {
  const tagged = [
    ['img version tag', 'img:registry.example.test/app:1.4.2'],
    ['docker-image version tag', 'docker-image:registry.example.test/app:1.4.2'],
    ['ghcr version tag', 'ghcr:example/app:v1.4.2'],
    ['build number', 'build:20261025.3'],
    ['package version', 'package:app@1.4.2'],
    ['git branch name with no refs prefix', 'git:develop'],
    ['upper-case commit SHA', `git:${'F'.repeat(40)}`],
    ['commit SHA one character short', `git:${'f'.repeat(39)}`]
  ];
  for (const [name, artefact] of tagged) {
    await t.test(`${name} with a passed UAT`, () => {
      const result = run(sameBuildEverywhere(artefact));
      assert.equal(result.verdict, 'ALLOW_WITH_NOTICE', JSON.stringify(result));
      assert.ok(result.notices.some((notice) => notice.includes(artefact) && /no digest or full commit SHA/.test(notice)), JSON.stringify(result.notices));
      assert.ok(result.required_read_back.some((line) => line.includes(artefact) && /digest or commit/.test(line) && /UAT passed/.test(line)),
        JSON.stringify(result.required_read_back));
    });
    await t.test(`${name} with the owner's waiver`, () => {
      const revision = { source_sha: SOURCE, artefact };
      const result = run(livePlan({ revision, release_uat: undefined, uat_waiver: { ...WAIVER, revision } }));
      assert.equal(result.verdict, 'ALLOW_WITH_NOTICE', JSON.stringify(result));
      assert.ok(result.notices.some((notice) => notice.includes(artefact) && /no digest or full commit SHA/.test(notice)), JSON.stringify(result.notices));
      assert.ok(result.required_read_back.some((line) => line.includes(artefact) && /digest or commit/.test(line)), JSON.stringify(result.required_read_back));
    });
  }
});

test('exact build: git refs/heads branch artefact is a moving name', async (t) => {
  const branches = [
    ['branch ref', 'git:refs/heads/develop'],
    ['repository and branch ref', 'git:example/app@refs/heads/release-1.4'],
    ['upper-case branch ref', 'git:REFS/HEADS/feature'],
    ['branch ref on another kind', 'source:refs/heads/hotfix']
  ];
  for (const [name, artefact] of branches) {
    await t.test(`${name} on the live revision is refused`, () => {
      const result = run(sameBuildEverywhere(artefact));
      assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
      assert.deepEqual(codes(result), [REASONS.PLAN_INVALID]);
    });
  }
  await t.test('a UAT part at a branch ref while live names a commit is stale', () => {
    const live = sameBuildEverywhere(`git:${COMMIT_40}`);
    const release = live.operation.release_uat;
    release.owner_uat = { ...release.owner_uat, revision: { source_sha: SOURCE, artefact: 'git:refs/heads/develop' } };
    assert.deepEqual(codes(run(live)), [RELEASE_CODES.stale]);
  });
});

test('exact build: digest and full commit SHA artefacts stay plain ALLOW', async (t) => {
  const exact = [
    ['image digest', `image:sha256:${'d'.repeat(64)}`],
    ['image by digest', `img:registry.example.test/app@sha256:${'d'.repeat(64)}`],
    ['export hash', `export:sha256:${'d'.repeat(64)}`],
    ['full commit SHA', `git:${COMMIT_40}`],
    ['full SHA-256 commit', `git:${COMMIT_64}`],
    ['build named by its commit', `build:app@${COMMIT_40}`],
    ['package path ending in a commit', `package:example/app/${COMMIT_40}`]
  ];
  for (const [name, artefact] of exact) {
    await t.test(name, () => {
      const result = run(sameBuildEverywhere(artefact));
      assert.equal(result.verdict, 'ALLOW', JSON.stringify(result));
      assert.deepEqual(result.notices, []);
    });
  }
});

// PR 1867 G2 L6: a waiver that names no revision has nothing else tying it to this emergency.
test('waiver: no-revision waiver older than one day holds; same-day allows', async (t) => {
  const waived = (action, recordedAt) => livePlan({
    action, revision: undefined, release_uat: undefined, uat_waiver: { ...withoutKey(WAIVER, 'revision'), recorded_at: recordedAt }
  });
  for (const action of SPEC_NO_REVISION_WAIVABLE) {
    for (const recordedAt of ['2026-10-25', '2026-10-24T12:00:00Z', '2026-10-24T00:00:00Z']) {
      await t.test(`${action}: waiver given ${recordedAt} allows`, () => {
        assert.equal(run(waived(action, recordedAt)).verdict, 'ALLOW_WITH_NOTICE');
      });
    }
    for (const recordedAt of ['2026-10-23T23:59:59Z', '2026-10-01']) {
      await t.test(`${action}: waiver given ${recordedAt} holds`, () => {
        const result = run(waived(action, recordedAt));
        assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
        assert.ok(result.reasons.some((reason) => /a waiver from this emergency, not an older one/.test(reason.detail)), JSON.stringify(result.reasons));
      });
    }
  }
  await t.test('a waiver bound to a revision keeps no date window', () => {
    const result = run(livePlan({ release_uat: undefined, uat_waiver: { ...WAIVER, recorded_at: '2026-10-01' } }));
    assert.equal(result.verdict, 'ALLOW_WITH_NOTICE', JSON.stringify(result.reasons));
  });
});

// PR 1867 G2 L7: a bare --now date is 00:00 UTC, so a record from later that day is "after the check".
test('usage: --now help names a full UTC time for same-day records', () => {
  const usage = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /YYYY-MM-DDTHH:MM:SSZ/);
  assert.match(usage.stderr, /a date alone is 00:00 UTC/);
  const badDate = spawnSync(process.execPath, [checkerPath, '--stdin', '--now', 'today'], { encoding: 'utf8', input: '{}' });
  assert.equal(badDate.status, 1);
  assert.match(badDate.stderr, /2026-10-25T18:00:00Z/);
  const source = fs.readFileSync(checkerPath, 'utf8');
  assert.equal(source.includes('[--now <YYYY-MM-DD>]'), false, 'the usage comment should name the full time form');
  const release = fs.readFileSync(path.join(skillRoot, 'references', 'release-uat.md'), 'utf8');
  assert.match(release, /--now/);
  assert.match(release, /00:00 UTC/);
});

test('--now with a full time allows a same-day owner UAT', () => {
  const input = JSON.stringify(livePlan({ release_uat: releaseUat({ owner_uat: { ...releaseUat().owner_uat, recorded_at: '2026-10-25T10:00:00Z' } }) }));
  const cli = (now) => spawnSync(process.execPath, [checkerPath, '--stdin', '--now', now], { encoding: 'utf8', input });
  const later = cli('2026-10-25T18:00:00Z');
  assert.equal(later.status, 0, later.stdout);
  assert.equal(JSON.parse(later.stdout).verdict, 'ALLOW');
  // A bare date is midnight, before the record: it fails closed rather than reading as end of day.
  assert.equal(cli('2026-10-25').status, 2);
});

// PR 1867 G2 L8: a bind or rename on production can move live traffic to an app at an untested
// revision (owner, 9 Dec 2026: Q4 A). Only data stores that serve no traffic are exempt.
const SPEC_TRAFFIC_ACTIONS = ['bind', 'rename'];
const SPEC_DATA_STORE_KINDS = ['database', 'volume', 'bucket', 'cache', 'queue'];

function trafficPlan(action, kind, operation = {}) {
  const extra = kind === undefined ? {} : { kind };
  const app = { ...target('app', 'production', 'production', extra) };
  if (kind === undefined) delete app.kind;
  return livePlan({ action, revision: undefined, release_uat: undefined, ...operation }, { targets: [app] });
}

test('traffic move: production bind or rename of an app or domain without last_live or release_uat holds RELEASE_UAT_MISSING', async (t) => {
  for (const action of SPEC_TRAFFIC_ACTIONS) {
    for (const [kindName, kind] of [['app', 'app'], ['domain', 'domain'], ['no kind', undefined], ['an unknown kind', 'router']]) {
      await t.test(`${action} of ${kindName} with nothing`, () => {
        const result = run(trafficPlan(action, kind));
        assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
        assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
        assert.ok(result.reasons.some((reason) => /move live traffic/.test(reason.detail) && /last_live: true/.test(reason.detail)),
          'the hold should say how a traffic move passes');
      });
    }
    await t.test(`${action} with a no-revision waiver holds: the waiver must name the revision`, () => {
      const result = run(trafficPlan(action, 'app', { uat_waiver: withoutKey(WAIVER, 'revision') }));
      assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
      assert.ok(result.reasons.some((reason) => /names the revision it covers/.test(reason.detail)), JSON.stringify(result.reasons));
    });
    await t.test(`${action} with release UAT but no revision holds`, () => {
      assert.deepEqual(codes(run(trafficPlan(action, 'app', { release_uat: releaseUat() }))), [RELEASE_CODES.missing]);
    });
    await t.test(`${action} with a passed UAT at the revision going live allows`, () => {
      const result = run(trafficPlan(action, 'app', { revision: REVISION, release_uat: releaseUat() }));
      assert.equal(result.verdict, 'ALLOW', JSON.stringify(result.reasons));
    });
    await t.test(`${action} with the owner's waiver at the revision allows with a notice`, () => {
      assert.equal(run(trafficPlan(action, 'app', { revision: REVISION, uat_waiver: WAIVER })).verdict, 'ALLOW_WITH_NOTICE');
    });
    await t.test(`${action} listed in operation.actions beside a restart holds`, () => {
      const value = trafficPlan('restart', 'app', { actions: [{ resource: 'app', action }] });
      value.authority.push(allow('app', action, 'production'));
      assert.deepEqual(codes(run(value)), [RELEASE_CODES.missing]);
    });
    await t.test(`${action} on staging needs no UAT`, () => {
      const value = plan({
        environment: 'staging',
        operation: { action, environment: 'staging', targets: ['app'] },
        authority: [allow('app', action, 'staging')]
      });
      assert.equal(run(value).verdict, 'ALLOW', JSON.stringify(run(value).reasons));
    });
  }
});

test('traffic move: bind with last_live adds the receiving app\'s revision read-back', async (t) => {
  for (const action of SPEC_TRAFFIC_ACTIONS) {
    await t.test(action, () => {
      const result = run(trafficPlan(action, 'app', { revision: { ...REVISION, last_live: true } }));
      assert.equal(result.verdict, 'ALLOW', JSON.stringify(result.reasons));
      // PR 1917 G2 L1: the read-back that can stop the move comes before it; the after one confirms it.
      const before = result.required_read_back.findIndex((line) => /^before the action:/.test(line) && /receiving the traffic/.test(line) &&
        /stop/.test(line) && line.includes(SOURCE) && line.includes(ARTEFACT));
      const after = result.required_read_back.findIndex((line) => /^after the action:/.test(line) && /receiving the traffic/.test(line) &&
        line.includes(SOURCE) && line.includes(ARTEFACT));
      assert.ok(before >= 0, `a before-the-action read-back is required: ${JSON.stringify(result.required_read_back)}`);
      assert.ok(after > before, `the after-the-action read-back stays, after the before one: ${JSON.stringify(result.required_read_back)}`);
    });
  }
});

// PR 1917 G2 L2: a last-live read-back compared only the artefact name, which a moved version tag still matches.
test('last live: a version-tag artefact asks for the exact build by digest or commit', async (t) => {
  const tag = 'build:20261025.3';
  const tagged = { source_sha: SOURCE, artefact: tag, last_live: true };
  const exactLines = (result) => result.required_read_back.filter((line) => line.includes(tag) && /digest or commit/.test(line) &&
    /the last live build/.test(line));
  await t.test('a rollback gets a notice and an after-the-action digest read-back', () => {
    const result = run(livePlan({ action: 'rollback', revision: tagged, release_uat: undefined }));
    assert.equal(result.verdict, 'ALLOW_WITH_NOTICE', JSON.stringify(result));
    assert.ok(result.notices.some((notice) => notice.includes(tag) && /no digest or full commit SHA/.test(notice) && /the last live build/.test(notice)),
      JSON.stringify(result.notices));
    const lines = exactLines(result);
    assert.equal(lines.length, 1, JSON.stringify(result.required_read_back));
    assert.match(lines[0], /^after the action:/);
  });
  for (const action of SPEC_TRAFFIC_ACTIONS) {
    await t.test(`a ${action} reads the exact build back before the move, else stops, and after it`, () => {
      const result = run(trafficPlan(action, 'app', { revision: tagged }));
      assert.equal(result.verdict, 'ALLOW_WITH_NOTICE', JSON.stringify(result));
      const lines = exactLines(result);
      const before = lines.findIndex((line) => /^before the action:/.test(line) && /receiving the traffic/.test(line) && /stop/.test(line));
      const after = lines.findIndex((line) => /^after the action:/.test(line));
      assert.ok(before >= 0 && after > before, JSON.stringify(result.required_read_back));
    });
  }
  for (const [name, artefact] of [['an image digest', ARTEFACT], ['a full commit SHA', `git:${COMMIT_40}`]]) {
    await t.test(`${name} stays plain ALLOW with no exact-build notice`, () => {
      const revision = { source_sha: SOURCE, artefact, last_live: true };
      for (const value of [livePlan({ action: 'rollback', revision, release_uat: undefined }), trafficPlan('bind', 'app', { revision })]) {
        const result = run(value);
        assert.equal(result.verdict, 'ALLOW', JSON.stringify(result));
        assert.ok(!result.required_read_back.some((line) => /digest or commit/.test(line)), JSON.stringify(result.required_read_back));
      }
    });
  }
});

test('traffic move: data-store kinds stay exempt; hostile kind spellings count as serving', async (t) => {
  for (const action of SPEC_TRAFFIC_ACTIONS) {
    for (const kind of SPEC_DATA_STORE_KINDS) {
      await t.test(`${action} of a ${kind} needs no UAT`, () => {
        const result = run(trafficPlan(action, kind));
        assert.equal(result.verdict, 'ALLOW', JSON.stringify(result.reasons));
      });
    }
    await t.test(`${action} of a database resource listed in operation.actions needs no UAT`, () => {
      const value = trafficPlan('restart', 'app', { actions: [{ resource: 'db', action }] });
      value.authority.push(allow('db', action, 'production'));
      assert.equal(run(value).verdict, 'ALLOW', JSON.stringify(run(value).reasons));
    });
  }
  const cp = (...points) => String.fromCodePoint(...points);
  for (const kind of SPEC_DATA_STORE_KINDS) {
    const spellings = [
      ...variants(kind).filter((variant) => variant.text !== kind).map((variant) => [variant.id, variant.text]),
      ['zero-width space', `${kind}${cp(0x200b)}`],
      ['trailing space', `${kind} `],
      ['upper case', kind.toUpperCase()],
      ['title case', kind[0].toUpperCase() + kind.slice(1)],
      ['plural', `${kind}s`],
      ['Cyrillic look-alike', kind.replace(/a|e|o|c/, (letter) => cp({ a: 0x430, e: 0x435, o: 0x43e, c: 0x441 }[letter]))],
      ['inside a list', [kind]]
    ];
    for (const [name, spelling] of spellings) {
      await t.test(`bind of kind ${kind}: ${name} counts as serving`, () => {
        const result = run(trafficPlan('bind', spelling));
        assert.equal(result.verdict, 'HOLD', JSON.stringify(result));
        assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
      });
    }
  }
});

test('release UAT: the test app id differs from every live target and resource id', async (t) => {
  for (const id of ['app', 'db', 'bucket']) {
    await t.test(`test app named ${id}`, () => {
      const result = run(livePlan({ release_uat: releaseUat({ test_app: testAppSummary({ id }) }) }));
      assert.deepEqual(codes(result), [RELEASE_CODES.missing], JSON.stringify(result.reasons));
    });
  }
});

test('release UAT: an owner UAT dated after the check holds', () => {
  const result = run(livePlan({ release_uat: releaseUat({ owner_uat: { ...releaseUat().owner_uat, recorded_at: '2026-10-26T09:00:00Z' } }) }));
  assert.deepEqual(codes(result), [RELEASE_CODES.missing]);
});

// The closure matrix of the G0 plan (action x trigger x environment x UAT state). needsUat is the
// spec: true where a new revision goes live on production.
const UAT_STATES = {
  absent: (operation) => ({ ...operation, release_uat: undefined }),
  passed: (operation) => operation,
  waiver: (operation) => ({
    ...operation, release_uat: undefined, uat_waiver: operation.revision ? { ...WAIVER, revision: operation.revision } : withoutKey(WAIVER, 'revision')
  }),
  stale_source: (operation) => ({ ...operation, release_uat: releaseUat({ owner_uat: { ...releaseUat().owner_uat, revision: { ...REVISION, source_sha: OTHER_SOURCE } } }) }),
  stale_artefact: (operation) => ({ ...operation, release_uat: releaseUat({ agent_uat: { ...releaseUat().agent_uat, revision: { ...REVISION, artefact: OTHER_ARTEFACT } } }) }),
  owner_failed: (operation) => ({ ...operation, release_uat: releaseUat({ owner_uat: { ...releaseUat().owner_uat, result: 'failed' } }) })
};

function uatExpected(state) {
  return {
    absent: { verdict: 'HOLD', codes: [RELEASE_CODES.missing] },
    passed: { verdict: 'ALLOW', codes: [] },
    waiver: { verdict: 'ALLOW_WITH_NOTICE', codes: [] },
    stale_source: { verdict: 'HOLD', codes: [RELEASE_CODES.stale] },
    stale_artefact: { verdict: 'HOLD', codes: [RELEASE_CODES.stale] },
    owner_failed: { verdict: 'HOLD', codes: [RELEASE_CODES.missing] }
  }[state];
}

const AUTO_DEPLOY = { trigger: 'AUTO_ON_MERGE', deployment_approved: true, pause_read_back: false, evidence_freeze: false, freeze_end_approved: false };
const MATRIX_ACTIONS = [
  ...SPEC_REVISION_ACTIONS.map((action) => ({ name: action, action, revision: REVISION, needsUat: true })),
  { name: 'rollback to the last live revision', action: 'rollback', revision: { ...REVISION, last_live: true }, needsUat: false },
  { name: 'rollback with no last-live revision', action: 'rollback', revision: REVISION, needsUat: true },
  { name: 'rollback naming no revision', action: 'rollback', revision: undefined, needsUat: true },
  ...['restart', 'pause_trigger', 'resume_trigger', 'env_change', 'delete', 'resize', 'deactivate']
    .map((action) => ({ name: action, action, revision: undefined, needsUat: false })),
  // bind and rename can move live traffic onto an app (the matrix target is an app): a new revision
  // unless the plan marks the last live one.
  ...['bind', 'rename'].flatMap((action) => [
    { name: `${action} naming no revision`, action, revision: undefined, needsUat: true },
    { name: `${action} at a new revision`, action, revision: REVISION, needsUat: true },
    { name: `${action} to the last live revision`, action, revision: { ...REVISION, last_live: true }, needsUat: false }
  ]),
  ...SPEC_NO_REVISION_WAIVABLE.flatMap((action) => [
    { name: `${action} naming no revision`, action, revision: undefined, needsUat: true },
    { name: `${action} of the last live revision`, action, revision: { ...REVISION, last_live: true }, needsUat: true }
  ]),
  { name: 'restart carrying a revision', action: 'restart', revision: REVISION, needsUat: true },
  { name: 'deploy marked last live is still a deploy', action: 'deploy', revision: { ...REVISION, last_live: true }, needsUat: true },
  ...['merge', 'push'].flatMap((action) => [
    { name: `${action}, trigger NONE`, action, revision: undefined, downstream: { trigger: 'NONE' }, needsUat: false },
    { name: `${action}, trigger MANUAL`, action, revision: undefined, downstream: { trigger: 'MANUAL' }, needsUat: false },
    { name: `${action}, auto-deploy accepted`, action, revision: REVISION, downstream: AUTO_DEPLOY, needsUat: true },
    { name: `${action}, auto-deploy accepted, no revision`, action, revision: undefined, downstream: AUTO_DEPLOY, needsUat: true },
    { name: `${action}, trigger paused with read-back`, action, revision: undefined, downstream: { ...AUTO_DEPLOY, deployment_approved: false, pause_read_back: true }, needsUat: false },
    { name: `${action}, auto-deploy not approved`, action, revision: undefined, downstream: { ...AUTO_DEPLOY, deployment_approved: false }, fixed: { verdict: 'HOLD', codes: [REASONS.DEFER_MERGE] } }
  ]),
  { name: 'restart with an auto-deploy coupled', action: 'restart', revision: REVISION, downstream: { ...AUTO_DEPLOY, trigger: 'AUTO_ON_BRANCH_UPDATE' }, needsUat: true },
  { name: 'an unlisted action', action: 'frobnicate', revision: undefined, fixedProduction: { verdict: 'HOLD', codes: [REASONS.PLAN_INVALID] }, needsUat: false }
];

test('release UAT: closure matrix', async (t) => {
  let rows = 0;
  for (const environment of ['production', 'prod-eu', 'staging', 'alpha']) {
    const production = isProductionName(environment);
    for (const row of MATRIX_ACTIONS) {
      for (const state of Object.keys(UAT_STATES)) {
        rows += 1;
        let expected;
        if (row.fixed) expected = row.fixed;
        else if (production && row.fixedProduction) expected = row.fixedProduction;
        else if (!production || !row.needsUat) expected = { verdict: 'ALLOW', codes: [] };
        else if (row.revision === undefined && state === 'waiver' && !SPEC_NO_REVISION_WAIVABLE.includes(row.action)) expected = { verdict: 'HOLD', codes: [RELEASE_CODES.missing] };
        else if (row.revision === undefined && state !== 'absent' && state !== 'waiver') expected = { verdict: 'HOLD', codes: [RELEASE_CODES.missing] };
        else expected = uatExpected(state);
        await t.test(`${environment} | ${row.name} | ${state}`, () => {
          const operation = UAT_STATES[state]({
            action: row.action, environment, targets: ['app'], rollback: { ...ROLLBACK, environment }, backup_evidence: BACKUP,
            revision: row.revision, release_uat: releaseUat()
          });
          const result = run(plan({
            environment, operation, authority: [allow('app', row.action, environment)], downstream: row.downstream || { trigger: 'NONE' }
          }));
          assert.equal(result.verdict, expected.verdict, JSON.stringify(result.reasons));
          assert.deepEqual(codes(result), expected.codes);
        });
      }
    }
  }
  assert.equal(rows, 4 * MATRIX_ACTIONS.length * Object.keys(UAT_STATES).length);
});

function isProductionName(environment) {
  return ['production', 'prod-eu'].includes(environment);
}

test('release UAT: the checker action lists match the spec', () => {
  const checker = require(checkerPath);
  assert.deepEqual(checker.REVISION_ACTIONS, SPEC_REVISION_ACTIONS);
  assert.deepEqual(checker.OTHER_PRODUCTION_ACTIONS, SPEC_OTHER_PRODUCTION_ACTIONS);
  assert.deepEqual(checker.NO_REVISION_WAIVABLE, SPEC_NO_REVISION_WAIVABLE);
  assert.deepEqual(checker.TRAFFIC_ACTIONS, SPEC_TRAFFIC_ACTIONS);
  assert.deepEqual(checker.DATA_STORE_KINDS, SPEC_DATA_STORE_KINDS);
  const release = fs.readFileSync(path.join(skillRoot, 'references', 'release-uat.md'), 'utf8');
  for (const kind of SPEC_DATA_STORE_KINDS) assert.ok(release.includes('`' + kind + '`'), `release-uat.md should name the data-store kind ${kind}`);
});

test('release UAT: example test-app and live plans allow, and the live plan cites the test-app plan hash', () => {
  const read = (name) => JSON.parse(fs.readFileSync(path.join(skillRoot, 'templates', name), 'utf8'));
  const testApp = read('test-app-plan.example.json');
  const live = read('live-deploy-plan.example.json');
  for (const [name, value] of [['test app', testApp], ['live', live]]) {
    const result = checkPlan(value, { now: NOW });
    assert.equal(result.verdict, 'ALLOW', `${name}: ${JSON.stringify(result.reasons)}`);
  }
  assert.equal(live.operation.release_uat.test_app_plan_sha256, planHash(testApp));
  assert.deepEqual(live.operation.release_uat.test_app.revision, testApp.operation.revision);
  assert.equal(live.operation.release_uat.test_app.id, testApp.operation.targets[0]);
});

// Transport attempts (references/operation-report.md): after a live change, the operation report lists
// every route tried, in order, so a fallback that worked never hides a route that failed. The checker
// reads the report with the plan the owner approved (--report report.json --plan plan.json).
const REPORT_SCHEMA = 'toolkit.external-operation-report.v1';
// The spec's lists, written out here so the test fails on a checker that lacks them.
const SPEC_ATTEMPT_OUTCOMES = ['succeeded', 'failed_before_effect', 'failed_after_effect', 'outcome_unknown'];
const SPEC_FAILURE_CLASSES = ['auth', 'network', 'not_found', 'permission', 'rate_limit', 'timeout', 'tool_error', 'other'];
const SPEC_ATTEMPT_EFFECTS = ['none', 'some', 'unknown'];
const TRANSPORT_CODES = { missing: 'TRANSPORT_ATTEMPTS_MISSING', hidden: 'TRANSPORT_FAILURE_HIDDEN' };
const ROUTE_FIELDS = { target: 'app', privilege: 'deploy', credential: 'PLATFORM_ALPHA_TOKEN', effect: 'deploy' };
// One approved plan per case: mcp alone, or mcp failed before doing anything and api runs instead.
const MCP_PLAN = plan({ routes: [{ ...ROUTE_FIELDS, route: 'mcp', outcome: 'selected', pre_approved: true }] });
const FALLBACK_PLAN = plan({
  routes: [{ ...ROUTE_FIELDS, route: 'mcp', outcome: 'failed_before_effect' }, { ...ROUTE_FIELDS, route: 'api', outcome: 'selected', pre_approved: true }]
});

function attempt(route, outcome, extra = {}) {
  const effect = { succeeded: 'some', failed_before_effect: 'none', failed_after_effect: 'some', outcome_unknown: 'unknown' }[outcome];
  const failed = outcome !== 'succeeded';
  return { route, outcome, ...(failed ? { failure_class: 'timeout' } : {}), effect, fallback_used: false, needs_repair: failed, ...extra };
}

const MCP_TIMEOUT = attempt('mcp', 'failed_before_effect');
const API_FALLBACK = attempt('api', 'succeeded', { fallback_used: true });

function report(attempts, extra = {}, planValue = FALLBACK_PLAN) {
  return { schema: REPORT_SCHEMA, plan_sha256: planHash(planValue), transport_attempts: attempts, notice_given: true, ...extra };
}

function checkReportOf(reportValue, planValue = FALLBACK_PLAN) {
  const { checkReport } = require(checkerPath);
  assert.equal(typeof checkReport, 'function', 'the checker should export checkReport for operation reports');
  return checkReport(reportValue, { plan: planValue, now: NOW });
}

function runReport(reportValue, planValue = FALLBACK_PLAN, extraArgs = []) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'preflight-report-'));
  try {
    const reportFile = path.join(dir, 'report.json');
    const planFile = path.join(dir, 'plan.json');
    fs.writeFileSync(reportFile, typeof reportValue === 'string' ? reportValue : JSON.stringify(reportValue));
    fs.writeFileSync(planFile, JSON.stringify(planValue));
    return spawnSync(process.execPath, [checkerPath, '--report', reportFile, '--plan', planFile, '--now', '2026-10-25', ...extraArgs], { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('transport attempts: success after a failed route with no list refuses', async (t) => {
  const rows = [
    ['no transport_attempts at all', withoutKey(report([]), 'transport_attempts')],
    ['an empty list', report([])],
    ['only the fallback that worked', report([API_FALLBACK])],
    ['only the fallback, not marked as one', report([attempt('api', 'succeeded')])],
    ['a list that leaves out the route the plan shows failed', report([attempt('api', 'failed_before_effect'), attempt('api', 'succeeded')])],
    ['a list that puts the route the plan shows failed after the selected one',
      report([attempt('api', 'failed_before_effect'), attempt('mcp', 'failed_before_effect', { fallback_used: true }), attempt('api', 'succeeded')])]
  ];
  for (const [name, value] of rows) {
    await t.test(name, () => {
      const result = checkReportOf(value);
      assert.equal(result.verdict, 'REFUSE', JSON.stringify(result.reasons));
      assert.deepEqual(codes(result), [TRANSPORT_CODES.missing]);
    });
  }
  await t.test('a single-route plan: a success marked as a fallback names no failed route', () => {
    const result = checkReportOf(report([attempt('mcp', 'succeeded', { fallback_used: true })], {}, MCP_PLAN), MCP_PLAN);
    assert.deepEqual(codes(result), [TRANSPORT_CODES.missing], JSON.stringify(result.reasons));
  });
  await t.test('the command line refuses it with exit 2', () => {
    const cli = runReport(report([API_FALLBACK]));
    assert.equal(cli.status, 2, `${cli.stdout}${cli.stderr}`);
    assert.equal(JSON.parse(cli.stdout).verdict, 'REFUSE');
  });
});

test('transport attempts: a clean fallback with the list and notice passes and is noted', async (t) => {
  await t.test('the failed route and the fallback are both listed', () => {
    const result = checkReportOf(report([MCP_TIMEOUT, API_FALLBACK]));
    assert.equal(result.verdict, 'ACCEPT_WITH_NOTICE', JSON.stringify(result.reasons));
    assert.equal(result.operation_outcome, 'succeeded');
    assert.deepEqual(result.failed_routes, [{ ...MCP_TIMEOUT, attempts: 1 }]);
    assert.ok(result.notices.some((notice) => /mcp/.test(notice) && /timeout/.test(notice) && /needs repair/.test(notice)), JSON.stringify(result.notices));
    assert.ok(result.notices.some((notice) => /api/.test(notice) && /fallback/.test(notice)), JSON.stringify(result.notices));
    assert.equal(result.plan_sha256, planHash(FALLBACK_PLAN));
  });
  await t.test('one clean attempt on the planned route passes with no notice', () => {
    const result = checkReportOf(report([attempt('mcp', 'succeeded')], { notice_given: false }, MCP_PLAN), MCP_PLAN);
    assert.equal(result.verdict, 'ACCEPT', JSON.stringify(result.reasons));
    assert.deepEqual(result.notices, []);
    assert.deepEqual(result.failed_routes, []);
  });
  await t.test('a run that ends in a failure is an honest report: accepted with a notice', () => {
    const result = checkReportOf(report([attempt('mcp', 'failed_before_effect')], {}, MCP_PLAN), MCP_PLAN);
    assert.equal(result.verdict, 'ACCEPT_WITH_NOTICE', JSON.stringify(result.reasons));
    assert.equal(result.operation_outcome, 'failed_before_effect');
    assert.ok(result.notices.some((notice) => /did not succeed/.test(notice)), JSON.stringify(result.notices));
  });
  await t.test('the command line accepts it with exit 0', () => {
    const cli = runReport(report([MCP_TIMEOUT, API_FALLBACK]));
    assert.equal(cli.status, 0, `${cli.stdout}${cli.stderr}`);
    assert.equal(JSON.parse(cli.stdout).verdict, 'ACCEPT_WITH_NOTICE');
  });
});

test('transport attempts: identical repeated failures count once', async (t) => {
  await t.test('three identical timeouts are one failed route with three attempts', () => {
    const result = checkReportOf(report([MCP_TIMEOUT, MCP_TIMEOUT, MCP_TIMEOUT, API_FALLBACK]));
    assert.equal(result.verdict, 'ACCEPT_WITH_NOTICE', JSON.stringify(result.reasons));
    assert.deepEqual(result.failed_routes, [{ ...MCP_TIMEOUT, attempts: 3 }]);
    assert.equal(result.notices.filter((notice) => /\bmcp\b/.test(notice) && /timeout/.test(notice)).length, 1, JSON.stringify(result.notices));
    assert.ok(result.notices.some((notice) => /3 attempts/.test(notice)), JSON.stringify(result.notices));
  });
  await t.test('failures of another class are counted apart', () => {
    const auth = attempt('mcp', 'failed_before_effect', { failure_class: 'auth' });
    const result = checkReportOf(report([MCP_TIMEOUT, auth, MCP_TIMEOUT, API_FALLBACK]));
    assert.deepEqual(result.failed_routes, [{ ...MCP_TIMEOUT, attempts: 2 }, { ...auth, attempts: 1 }]);
  });
  await t.test('a retry that works on the same route may clear needs_repair, and is still reported', () => {
    const transient = attempt('mcp', 'failed_before_effect', { needs_repair: false });
    const result = checkReportOf(report([transient, attempt('mcp', 'succeeded')], {}, MCP_PLAN), MCP_PLAN);
    assert.equal(result.verdict, 'ACCEPT_WITH_NOTICE', JSON.stringify(result.reasons));
    assert.deepEqual(result.failed_routes, [{ ...transient, attempts: 1 }]);
  });
});

test('transport attempts: a fallback success never marks the failed route healthy', async (t) => {
  const rows = [
    ['the failed route marked needs_repair false', report([{ ...MCP_TIMEOUT, needs_repair: false }, API_FALLBACK])],
    ['one of two identical failures marked healthy', report([MCP_TIMEOUT, { ...MCP_TIMEOUT, needs_repair: false }, API_FALLBACK])],
    ['no notice given after a failure', report([MCP_TIMEOUT, API_FALLBACK], { notice_given: false })],
    ['the fallback not marked as one', report([MCP_TIMEOUT, { ...API_FALLBACK, fallback_used: false }])]
  ];
  for (const [name, value] of rows) {
    await t.test(name, () => {
      const result = checkReportOf(value);
      assert.equal(result.verdict, 'REFUSE', JSON.stringify(result.reasons));
      assert.deepEqual(codes(result), [TRANSPORT_CODES.hidden]);
    });
  }
});

test('transport attempts: the report stays inside the approved plan', async (t) => {
  await t.test('nothing runs after an attempt that may have changed something', () => {
    for (const outcome of ['failed_after_effect', 'outcome_unknown']) {
      const result = checkReportOf(report([attempt('mcp', outcome), attempt('mcp', 'succeeded')], {}, MCP_PLAN), MCP_PLAN);
      assert.deepEqual(codes(result), [REASONS.PRIOR_ATTEMPT_AMBIGUOUS], `${outcome}: ${JSON.stringify(result.reasons)}`);
    }
  });
  await t.test('a success through a route the approved plan did not select', () => {
    const result = checkReportOf(report([attempt('mcp', 'failed_before_effect'), attempt('ssh', 'succeeded', { fallback_used: true })], {}, MCP_PLAN), MCP_PLAN);
    assert.deepEqual(codes(result), [REASONS.ROUTE_FALLBACK_REFUSED], JSON.stringify(result.reasons));
  });
  await t.test('a report for another plan', () => {
    const result = checkReportOf(report([MCP_TIMEOUT, API_FALLBACK], {}, MCP_PLAN));
    assert.deepEqual(codes(result), [REASONS.PLAN_INVALID], JSON.stringify(result.reasons));
  });
  await t.test('a plan the plan check would refuse as malformed', () => {
    const bad = { ...FALLBACK_PLAN, downstream: undefined };
    const result = checkReportOf(report([MCP_TIMEOUT, API_FALLBACK], {}, bad), bad);
    assert.deepEqual(codes(result), [REASONS.PLAN_INVALID], JSON.stringify(result.reasons));
  });
  await t.test('a plan holding a secret-shaped value is refused, never echoed', () => {
    const token = `ghp_${'n'.repeat(36)}`;
    const secretPlan = { ...FALLBACK_PLAN, note: token };
    const result = checkReportOf(report([MCP_TIMEOUT, API_FALLBACK], {}, secretPlan), secretPlan);
    assert.deepEqual(codes(result), [REASONS.PLAN_INVALID], JSON.stringify(result.reasons));
    assert.equal(JSON.stringify(result).includes(token), false);
  });
  await t.test('a plan whose routes do not end with one selected route', () => {
    const unfinished = plan({ routes: [{ ...ROUTE_FIELDS, route: 'mcp', outcome: 'failed_before_effect' }] });
    const result = checkReportOf(report([MCP_TIMEOUT], {}, unfinished), unfinished);
    assert.deepEqual(codes(result), [REASONS.PLAN_INVALID], JSON.stringify(result.reasons));
  });
  await t.test('a plan that recorded a failure on the route it then selected', () => {
    const retried = plan({
      routes: [{ ...ROUTE_FIELDS, route: 'mcp', outcome: 'failed_before_effect' }, { ...ROUTE_FIELDS, route: 'mcp', outcome: 'selected', pre_approved: true }]
    });
    const listed = checkReportOf(report([MCP_TIMEOUT, attempt('mcp', 'succeeded')], {}, retried), retried);
    assert.equal(listed.verdict, 'ACCEPT_WITH_NOTICE', JSON.stringify(listed.reasons));
    assert.deepEqual(codes(checkReportOf(report([attempt('mcp', 'succeeded')], {}, retried), retried)), [TRANSPORT_CODES.missing]);
  });
  await t.test('a plan with no routes approves only the first route tried, and still gets the list checks', () => {
    const bare = plan();
    const retry = checkReportOf(report([MCP_TIMEOUT, attempt('mcp', 'succeeded')], {}, bare), bare);
    assert.equal(retry.verdict, 'ACCEPT_WITH_NOTICE', JSON.stringify(retry.reasons));
    assert.deepEqual(codes(checkReportOf(report([{ ...MCP_TIMEOUT, needs_repair: false }], {}, bare), bare)), [TRANSPORT_CODES.hidden]);
    assert.deepEqual(codes(checkReportOf(report([API_FALLBACK], {}, bare), bare)), [TRANSPORT_CODES.missing]);
  });
  // Each route rule on its own: one row per rule, so removing either rule alone fails a row.
  await t.test('a failed attempt on a route the plan does not name', () => {
    const result = checkReportOf(report([MCP_TIMEOUT, attempt('ssh', 'failed_before_effect', { fallback_used: true }), API_FALLBACK]));
    assert.deepEqual(codes(result), [REASONS.ROUTE_FALLBACK_REFUSED], JSON.stringify(result.reasons));
    assert.ok(result.reasons.some((reason) => /attempt 2 used ssh/.test(reason.detail)), JSON.stringify(result.reasons));
  });
  await t.test('a success on a route the plan names but did not select', () => {
    const result = checkReportOf(report([MCP_TIMEOUT, attempt('mcp', 'succeeded')]));
    assert.deepEqual(codes(result), [REASONS.ROUTE_FALLBACK_REFUSED], JSON.stringify(result.reasons));
    assert.ok(result.reasons.some((reason) => /attempt 2 succeeded on mcp/.test(reason.detail)), JSON.stringify(result.reasons));
  });
  await t.test('no plan at all', () => {
    const { checkReport } = require(checkerPath);
    assert.equal(typeof checkReport, 'function');
    assert.deepEqual(codes(checkReport(report([MCP_TIMEOUT, API_FALLBACK]), { now: NOW })), [REASONS.PLAN_INVALID]);
  });
});

test('transport attempts: a fallback the plan never approved refuses, even when listed and told', async (t) => {
  const failedMcp = { ...ROUTE_FIELDS, route: 'mcp', outcome: 'failed_before_effect' };
  const sshPlan = (selected) => plan({ routes: [failedMcp, { ...ROUTE_FIELDS, route: 'ssh', outcome: 'selected', pre_approved: true, ...selected }] });
  const sshReport = (planValue) => report([MCP_TIMEOUT, attempt('ssh', 'succeeded', { fallback_used: true })], {}, planValue);
  const rows = [
    ['a fallback that was not pre-approved', sshPlan({ pre_approved: false })],
    ['a fallback with another credential', sshPlan({ credential: 'ROOT_SSH_KEY_REF' })],
    ['a fallback with another privilege', sshPlan({ privilege: 'admin' })],
    ['a plan with no routes', plan()]
  ];
  for (const [name, planValue] of rows) {
    await t.test(name, () => {
      const result = checkReportOf(sshReport(planValue), planValue);
      assert.equal(result.verdict, 'REFUSE', JSON.stringify(result.reasons));
      assert.deepEqual(codes(result), [REASONS.ROUTE_FALLBACK_REFUSED], JSON.stringify(result.reasons));
    });
  }
  await t.test('a plan with no routes: a failed attempt on another route refuses too', () => {
    const bare = plan();
    const result = checkReportOf(report([MCP_TIMEOUT, attempt('ssh', 'failed_before_effect', { fallback_used: true })], {}, bare), bare);
    assert.deepEqual(codes(result), [REASONS.ROUTE_FALLBACK_REFUSED], JSON.stringify(result.reasons));
  });
  await t.test('the same fallback, pre-approved with the same fields, passes with a notice', () => {
    const approved = sshPlan({});
    const result = checkReportOf(sshReport(approved), approved);
    assert.equal(result.verdict, 'ACCEPT_WITH_NOTICE', JSON.stringify(result.reasons));
  });
  await t.test('the command line refuses it with exit 2', () => {
    const unapproved = sshPlan({ pre_approved: false });
    const cli = runReport(sshReport(unapproved), unapproved);
    assert.equal(cli.status, 2, `${cli.stdout}${cli.stderr}`);
    assert.deepEqual(JSON.parse(cli.stdout).reasons.map((reason) => reason.code), [REASONS.ROUTE_FALLBACK_REFUSED]);
  });
});

test('transport attempts: closed fields, and no free-text failure reason', async (t) => {
  const rows = [
    ['not an object', []],
    ['wrong schema', report([MCP_TIMEOUT, API_FALLBACK], { schema: 'toolkit.external-operation-report.v0' })],
    ['plan hash that is not a hash', report([MCP_TIMEOUT, API_FALLBACK], { plan_sha256: 'abc' })],
    ['notice_given left out', withoutKey(report([MCP_TIMEOUT, API_FALLBACK]), 'notice_given')],
    ['notice_given written as "yes"', report([MCP_TIMEOUT, API_FALLBACK], { notice_given: 'yes' })],
    ['transport_attempts written as text', report('mcp failed, api worked')],
    ['an extra report field', report([MCP_TIMEOUT, API_FALLBACK], { summary: 'mcp timed out' })],
    ['a free-text failure reason', report([{ ...MCP_TIMEOUT, reason: 'connection reset by the platform' }, API_FALLBACK])],
    ['an attempt that is not an object', report(['mcp', API_FALLBACK])],
    ['an unknown route', report([{ ...MCP_TIMEOUT, route: 'telnet' }, API_FALLBACK])],
    ['an unknown outcome', report([{ ...MCP_TIMEOUT, outcome: 'skipped' }, API_FALLBACK])],
    ['an unknown failure class', report([{ ...MCP_TIMEOUT, failure_class: 'flaky' }, API_FALLBACK])],
    ['a failure with no failure class', report([withoutKey(MCP_TIMEOUT, 'failure_class'), API_FALLBACK])],
    ['a success with a failure class', report([MCP_TIMEOUT, { ...API_FALLBACK, failure_class: 'timeout' }])],
    ['an unknown effect', report([{ ...MCP_TIMEOUT, effect: 'partial' }, API_FALLBACK])],
    ['a failure before any effect that had an effect', report([{ ...MCP_TIMEOUT, effect: 'some' }, API_FALLBACK])],
    ['a failure after an effect with no effect', report([attempt('mcp', 'failed_after_effect', { effect: 'none' })], {}, MCP_PLAN), MCP_PLAN],
    ['an unknown outcome with a known effect', report([attempt('mcp', 'outcome_unknown', { effect: 'none' })], {}, MCP_PLAN), MCP_PLAN],
    ['a success whose effect is unknown', report([MCP_TIMEOUT, { ...API_FALLBACK, effect: 'unknown' }])],
    ['fallback_used written as "yes"', report([MCP_TIMEOUT, { ...API_FALLBACK, fallback_used: 'yes' }])],
    ['needs_repair left out', report([withoutKey(MCP_TIMEOUT, 'needs_repair'), API_FALLBACK])],
    ['an attempt after the one that succeeded', report([attempt('mcp', 'succeeded'), attempt('mcp', 'succeeded')], {}, MCP_PLAN), MCP_PLAN],
    ['a retry on the first route marked as a fallback', report([MCP_TIMEOUT, attempt('mcp', 'succeeded', { fallback_used: true })], {}, MCP_PLAN), MCP_PLAN]
  ];
  for (const [name, value, planValue] of rows) {
    await t.test(name, () => {
      const result = checkReportOf(value, planValue);
      assert.equal(result.verdict, 'REFUSE', JSON.stringify(result.reasons));
      assert.deepEqual(codes(result), [REASONS.PLAN_INVALID]);
    });
  }
  await t.test('the checker lists match the spec', () => {
    const checker = require(checkerPath);
    assert.deepEqual(checker.ATTEMPT_OUTCOMES, SPEC_ATTEMPT_OUTCOMES);
    assert.deepEqual(checker.FAILURE_CLASSES, SPEC_FAILURE_CLASSES);
    assert.deepEqual(checker.ATTEMPT_EFFECTS, SPEC_ATTEMPT_EFFECTS);
  });
  await t.test('every failure class passes as a closed value', () => {
    for (const failureClass of SPEC_FAILURE_CLASSES) {
      const result = checkReportOf(report([{ ...MCP_TIMEOUT, failure_class: failureClass }, API_FALLBACK]));
      assert.equal(result.verdict, 'ACCEPT_WITH_NOTICE', `${failureClass}: ${JSON.stringify(result.reasons)}`);
    }
  });
});

test('transport attempts: closed values refuse look-alikes, hidden characters and other spellings', async (t) => {
  const cp = (...points) => String.fromCodePoint(...points);
  const spoofs = (word) => [
    ...variants(word).filter((variant) => variant.text !== word).map((variant) => [variant.id, variant.text]),
    ['zero-width space', `${word}${cp(0x200b)}`],
    ['no-break space', `${word}${cp(0xa0)}`],
    ['trailing space', `${word} `],
    ['upper case', word.toUpperCase()],
    ['Cyrillic look-alike', word.replace(/a|e|o|p/, (letter) => cp({ a: 0x430, e: 0x435, o: 0x43e, p: 0x440 }[letter]))]
  ];
  const places = [
    ['failed route', 'mcp', (value) => report([{ ...MCP_TIMEOUT, route: value }, API_FALLBACK])],
    ['failure outcome', 'failed_before_effect', (value) => report([{ ...MCP_TIMEOUT, outcome: value }, API_FALLBACK])],
    ['success outcome', 'succeeded', (value) => report([MCP_TIMEOUT, { ...API_FALLBACK, outcome: value }])],
    ['failure class', 'timeout', (value) => report([{ ...MCP_TIMEOUT, failure_class: value }, API_FALLBACK])],
    ['effect', 'none', (value) => report([{ ...MCP_TIMEOUT, effect: value }, API_FALLBACK])],
    ['schema', REPORT_SCHEMA, (value) => report([MCP_TIMEOUT, API_FALLBACK], { schema: value })]
  ];
  for (const [place, word, build] of places) {
    assert.notEqual(checkReportOf(build(word)).verdict, 'REFUSE', `${place}: the real value ${word} should pass`);
    for (const [name, value] of spoofs(word)) {
      await t.test(`${place}: ${name}`, () => {
        const result = checkReportOf(build(value));
        assert.equal(result.verdict, 'REFUSE', JSON.stringify(result.reasons));
      });
    }
  }
});

test('transport attempts: a secret anywhere in the report refuses as SECRET_IN_PLAN without echo', async (t) => {
  const places = [
    ['an extra report field', (value) => report([MCP_TIMEOUT, API_FALLBACK], { note: value })],
    ['the failure class', (value) => report([{ ...MCP_TIMEOUT, failure_class: value }, API_FALLBACK])],
    ['a free-text failure reason', (value) => report([{ ...MCP_TIMEOUT, reason: value }, API_FALLBACK])],
    ['the route', (value) => report([{ ...MCP_TIMEOUT, route: value }, API_FALLBACK])],
    ['the plan hash', (value) => report([MCP_TIMEOUT, API_FALLBACK], { plan_sha256: value })]
  ];
  for (const [place, build] of places) {
    for (const [name, value] of SECRET_SAMPLES) {
      await t.test(`${place}: ${name}`, () => {
        const result = checkReportOf(build(value));
        assert.equal(result.verdict, 'REFUSE', JSON.stringify(result.reasons));
        assert.deepEqual(codes(result), [REASONS.SECRET_IN_PLAN]);
        assert.equal(JSON.stringify(result).includes(value), false, 'the result must not echo the secret value');
      });
    }
  }
  await t.test('a value under a secret-named key, and the command line, never echo', () => {
    const value = 'synthetic-value-for-tests';
    const result = checkReportOf(report([MCP_TIMEOUT, API_FALLBACK], { api_token: value }));
    assert.deepEqual(codes(result), [REASONS.SECRET_IN_PLAN]);
    const token = `ghp_${'m'.repeat(36)}`;
    const cli = runReport(report([{ ...MCP_TIMEOUT, failure_class: token }, API_FALLBACK]));
    assert.equal(cli.status, 2, `${cli.stdout}${cli.stderr}`);
    assert.deepEqual(codes(JSON.parse(cli.stdout)), [REASONS.SECRET_IN_PLAN]);
    assert.equal(`${cli.stdout}${cli.stderr}`.includes(token), false, 'stdout and stderr must not echo the secret value');
  });
});

test('transport attempts: command line usage, and the example report passes with the example plan', () => {
  const examplePlan = JSON.parse(fs.readFileSync(examplePath, 'utf8'));
  const exampleReport = JSON.parse(fs.readFileSync(path.join(skillRoot, 'templates', 'operation-report.example.json'), 'utf8'));
  assert.equal(exampleReport.plan_sha256, planHash(examplePlan), 'the example report should cite the example plan hash');
  const accepted = runReport(exampleReport, examplePlan);
  assert.equal(accepted.status, 0, `${accepted.stdout}${accepted.stderr}`);
  assert.equal(JSON.parse(accepted.stdout).verdict, 'ACCEPT');
  assert.equal(JSON.parse(accepted.stdout).schema, 'toolkit.external-operation-report-check.v1');

  const run = (args, input) => spawnSync(process.execPath, [checkerPath, ...args], { encoding: 'utf8', input });
  assert.equal(run(['--report', examplePath]).status, 1, 'a report needs --plan');
  assert.equal(run(['--plan', examplePath]).status, 1, '--plan alone is a usage error');
  assert.equal(run(['--report', examplePath, '--plan', examplePath, '--stdin']).status, 1, 'a report reads files, not --stdin');
  assert.equal(run(['--report']).status, 1);
  assert.equal(run([examplePath, '--report', examplePath, '--plan', examplePath]).status, 1, 'a plan file and a report together are a usage error');
  const notJson = runReport('COOLIFY_TOKEN=abc123 not json', examplePlan);
  assert.equal(notJson.status, 1);
  assert.equal(notJson.stderr.includes('COOLIFY'), false, 'a parse error must not echo the input');
});

test('transport attempts: the skill links the report and its reference names every closed value', () => {
  const skill = fs.readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.ok(skill.includes('(references/operation-report.md)'), 'SKILL.md should link the operation report reference');
  assert.ok(skill.includes('--report'), 'SKILL.md should say how to check the report');
  assert.ok(skill.includes('Tell the user it failed'), 'SKILL.md should keep the failed-route notice');
  const reference = fs.readFileSync(path.join(skillRoot, 'references', 'operation-report.md'), 'utf8');
  assert.ok(reference.includes('(../templates/operation-report.example.json)'), 'operation-report.md should link the example report');
  for (const word of [...SPEC_ATTEMPT_OUTCOMES, ...SPEC_FAILURE_CLASSES, ...SPEC_ATTEMPT_EFFECTS, ...ROUTES, 'fallback_used', 'needs_repair', 'notice_given']) {
    assert.ok(reference.includes('`' + word + '`'), 'operation-report.md should name ' + word);
  }
  for (const code of [TRANSPORT_CODES.missing, TRANSPORT_CODES.hidden, REASONS.ROUTE_FALLBACK_REFUSED, REASONS.PRIOR_ATTEMPT_AMBIGUOUS, REASONS.PLAN_INVALID, REASONS.SECRET_IN_PLAN]) {
    assert.ok(reference.includes('`' + code + '`'), 'operation-report.md should explain ' + code);
  }
});

test('read-back order: the steps run every before-the-action read-back before acting, and stop if one fails', () => {
  const step = (text, lead) => text.split('\n').find((line) => line.startsWith(lead)) || '';
  const skill = fs.readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8');
  const change = step(skill, '6. ');
  const before = change.indexOf('`before the action:`');
  assert.ok(before >= 0, 'SKILL.md step 6 should name the before-the-action read-backs');
  assert.ok(before < change.indexOf('**After it,**'), 'SKILL.md step 6 should run them before the change');
  assert.match(change, /stop if one fails/, 'SKILL.md step 6 should stop on a failed before read-back');
  const release = fs.readFileSync(path.join(skillRoot, 'references', 'release-uat.md'), 'utf8');
  const live = step(release, '8. ');
  const first = live.indexOf('`before the action:`');
  assert.ok(first >= 0 && first < live.indexOf('Then go live'), 'release-uat.md step 8 should run them before going live');
  assert.match(live, /stop if one fails/, 'release-uat.md step 8 should stop on a failed before read-back');
});
