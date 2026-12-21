'use strict';

// Which jobs run in a full, light, failed and cancelled run of the two workflows with light runs, and
// of the Toolkit Tests copy a governed repository gets. GitHub skips a job without a status function
// in its own condition when any job before it in the needs chain was skipped, not only a job it needs
// directly, so a job that waits in the middle needs a condition of its own or every title and body
// edit turns the required check red. The results of the jobs the aggregates need are judged by the
// real jobs check (run-tests.cjs --verify-jobs).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const shards = require('../scripts/ci-test-shards.cjs');
const testsWorkflow = require('../scripts/toolkit-tests-workflow.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
const VALIDATE = read('.github/workflows/validate.yml');

function jobsOf(text) {
  return new Map([...shards.workflowJobs(text)].map(([id, body]) => [id, {
    needs: (/^ {4}needs: \[([^\]]*)\]$/m.exec(body)?.[1] ?? '').split(',').map((name) => name.trim()).filter(Boolean),
    condition: /^ {4}if: \$\{\{ (.+) \}\}$/m.exec(body)?.[1] ?? null,
    conditioned: /^ {4}if:/m.test(body),
  }]));
}

// One && term of a job condition. A term outside these shapes stops the test rather than guess.
function term(text, { needs, results, mode, cancelled }) {
  if (text === 'always()') return true;
  if (text === '!cancelled()') return !cancelled;
  const read = /^needs\.([\w-]+)\.(result|outputs\.mode) (==|!=) '(\w+)'$/.exec(text);
  assert.ok(read && needs.includes(read[1]), `the condition term ${text} is one this walk knows, on a job it needs`);
  const value = read[2] === 'result' ? results[read[1]] : results[read[1]] === 'success' ? mode : '';
  return (value === read[4]) === (read[3] === '==');
}

// The result of every job of one run. `failed` names jobs that run and fail; `cancelledAfter` cancels
// the run once those jobs have finished.
function walk(text, { mode = 'full', failed = [], cancelledAfter = null } = {}) {
  const jobs = jobsOf(text);
  const results = {};
  const before = (id) => jobs.get(id).needs.flatMap((need) => [need, ...before(need)]);
  for (const [id, { needs, condition, conditioned }] of jobs) {
    assert.ok(!conditioned || condition, `${id}: the condition is one \${{ }} line`);
    assert.ok(needs.every((need) => need in results), `${id} comes after the jobs it needs`);
    const cancelled = cancelledAfter !== null && !cancelledAfter.includes(id);
    const ownStatus = /\b(?:always|cancelled|failure|success)\(\)/.test(condition ?? '');
    const runs = (ownStatus || (!cancelled && before(id).every((name) => results[name] === 'success')))
      && (condition ?? '').split(' && ').filter(Boolean).every((part) => term(part, { needs, results, mode, cancelled }));
    if (!runs) { results[id] = cancelled ? 'cancelled' : 'skipped'; continue; }
    const set = { validate: 'validate', tests: 'tests', gate: 'gate', 'tests-gate': 'legs' }[id];
    // The gates of a light run check the earlier run's test results instead of the skipped jobs.
    const reused = mode === 'light' && ['gate', 'legs'].includes(set);
    const passed = !set || reused || !shards.jobErrors(Object.fromEntries(needs.map((need) => [need, { result: results[need], outputs: {} }])), shards.LEG_SETS[set]).length;
    results[id] = passed && !failed.includes(id) ? 'success' : 'failure';
  }
  return results;
}

const CASES = [
  { name: 'validate.yml', text: VALIDATE, required: 'validate', testJobs: shards.TEST_JOBS },
  { name: 'toolkit-tests.yml', text: read(testsWorkflow.WORKFLOW_REL), required: 'tests', testJobs: shards.LEG_JOBS },
  {
    name: 'the governed copy of toolkit-tests.yml', required: 'tests', testJobs: shards.LEG_JOBS,
    text: testsWorkflow.render(read(testsWorkflow.TEMPLATE_REL), JSON.parse(read(shards.MANIFEST_REL)), { commit: 'a'.repeat(40), pinned: true }),
  },
];

for (const { name, text, required, testJobs } of CASES) {
  test(`${name}: a light run skips only the jobs it reuses, and every other job and the required check pass`, () => {
    const results = walk(text, { mode: 'light' });
    for (const [id, result] of Object.entries(results)) assert.equal(result, testJobs.includes(id) ? 'skipped' : 'success', `${id} on a light run`);
    for (const [id, result] of Object.entries(walk(text))) assert.equal(result, 'success', `${id} on a full run`);
  });

  test(`${name}: any failed job or a cancel at any point fails the required check`, () => {
    const ids = [...jobsOf(text).keys()];
    for (const id of ids.filter((job) => job !== 'route')) assert.equal(walk(text, { failed: [id] })[required], 'failure', `${id} failed`);
    for (let done = 0; done < ids.length; done++) {
      const results = walk(text, { cancelledAfter: [...ids.slice(0, done), required] });
      assert.equal(results[required], done === ids.length - 1 ? 'success' : 'failure', `cancelled once ${ids.slice(0, done).join(', ') || 'nothing'} had finished`);
    }
  });
}
