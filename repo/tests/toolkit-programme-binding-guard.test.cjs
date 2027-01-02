'use strict';

// The public state branch changes programme-state.cjs, which the governance and checkpoint hooks
// load. These tests hold it to what main answered before that change: the binding, journal,
// canonical-JSON, host and transport answers recorded from main (fixtures/programme-binding-guard),
// and the module's top-level requires, so hook load time does not grow.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const STATE_FILE = path.join(repoRoot, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs');
const state = require(STATE_FILE);
const checkpoint = require(path.join(repoRoot, 'skills', 'github-program-reconciler', 'scripts', 'programme-checkpoint.cjs'));
const { BINDINGS, evaluate } = require('./fixtures/programme-binding-guard/cases.cjs');
const recorded = require('./fixtures/programme-binding-guard/expected-4707537.json');

const now = evaluate(state);
const before = recorded.results;

// Main's answer with its store-kind refusal made plain: the line that said a kind "is not supported
// (supported: github)" and the store lines after it become one line saying what a store must be and
// what works without one. Every other error stays exactly as main recorded it.
const STORE_NEEDED = 'Toolkit governance keeps its programme state in a private GitHub repository (store.kind "github"); a folder or drive can hold evidence copies but not this state. Without such a store, leave governance off.';
function withPlainStoreRefusal(was) {
  const errors = was.validate.errors || [];
  const at = errors.findIndex(line => /^store\.kind (?:undefined|"[a-z]+") is not supported \(supported: github\)$/.test(line));
  if (at < 0) return was;
  const kind = /^store\.kind "([a-z]+)"/.exec(errors[at]);
  const plain = `${kind ? `store.kind "${kind[1]}" is not supported` : 'the binding names no evidence store'}: ${STORE_NEEDED}`;
  const kept = errors.filter(line => !line.startsWith('store.'));
  kept.splice(at, 0, plain);
  return { ...was, validate: { ...was.validate, message: `.github/toolkit-programme.json is invalid: ${kept[0]}`, errors: kept } };
}

test('the guard answers were recorded from the bound main', () => {
  assert.equal(recorded.recorded_from, '47075370b3b6c51662545a85757d43aaf0740d29');
  assert.equal(before.bindings.length, BINDINGS.length);
});

test('every binding keeps main\'s answer, except a v2 binding whose one new key is a valid state block beside a valid store, or that carries a dropped retired key', () => {
  for (const [index, entry] of BINDINGS.entries()) {
    const was = before.bindings[index];
    const is = now.bindings[index];
    assert.equal(is.name, was.name);
    if (entry.retired_key_exception) {
      const key = entry.retired_key_exception;
      assert.ok(entry.reason, `${entry.name} gives its reason`);
      assert.ok(Object.hasOwn(entry.binding, key) && entry.binding.schema === state.SCHEMA.bindingV2, `${entry.name} is a version 2 binding carrying ${key}`);
      assert.equal(is.validate.ok, false, `${entry.name} is invalid now`);
      assert.equal(is.validate.code, 'BINDING_INVALID');
      assert.deepEqual(is.validate.errors, [`${key} is not a version 2 binding key`], `${entry.name} has exactly one error, naming ${key}`);
      const { [key]: _dropped, ...rest } = entry.binding;
      const stripped = state.validateBinding(rest);
      if (was.validate.ok) {
        const { [key]: _was, ...expected } = was.validate.value;
        assert.deepEqual(stripped, expected, `${entry.name} without ${key} keeps main's normalised binding`);
      }
      assert.equal(state.bindingEnabled(stripped), entry.binding.governance === 'enabled');
      continue;
    }
    if (entry.state_exception) {
      assert.equal(was.validate.ok, false, `${entry.name} was invalid on main`);
      assert.equal(is.validate.ok, true, `${entry.name} is valid now: ${is.validate.message || ''}`);
      assert.equal(is.enabled, entry.binding.governance === 'enabled');
      continue;
    }
    if (was.validate.ok) {
      assert.deepEqual(is, was, `${entry.name} keeps the same normalised binding and enabled answer`);
    } else {
      assert.equal(is.validate.ok, false, `${entry.name} stays invalid`);
      assert.equal(is.validate.code, was.validate.code, `${entry.name} keeps its error code`);
      // Bindings without a state key keep their exact errors too, except that a missing or unsupported
      // store is now one plain refusal in place of main's store lines.
      if (!Object.hasOwn(Object(entry.binding), 'state')) assert.deepEqual(is, withPlainStoreRefusal(was), `${entry.name} keeps its exact errors`);
    }
  }
});

test('SCHEMA.journal, validateJournal, canonical, isGitHubHost and GitHubTransport answer as on main', () => {
  for (const key of ['schema_journal', 'journals', 'canonical', 'hosts', 'transport_parse', 'transport_request']) {
    assert.deepEqual(now[key], before[key], key);
  }
});

test('programme-state.cjs keeps exactly these top-level requires, each light enough for a hook\'s binding read', () => {
  const lines = fs.readFileSync(STATE_FILE, 'utf8').split(/\r?\n/);
  const topLevel = lines.map((line, index) => [index + 1, line]).filter(([, line]) => /^(?:const|let|var)\b.*\brequire\(/.test(line));
  assert.deepEqual(topLevel, [
    [21, "const crypto = require('node:crypto');"],
    [22, "const fs = require('node:fs');"],
    [23, "const path = require('node:path');"],
    [24, "const { spawnSync } = require('node:child_process');"],
    [25, "const { DEFAULT_THRESHOLD, INDEX_COMMENT_MARKER, DIRECTORY_COMMENT_MARKER, MAX_INDEX_COMMENTS, auditDecisionTraces, traceEntries, indexErrorText, indexRecoveryText, commentLink, issueUrl } = require('./decision-trace-audit.cjs');"],
    [26, "const { OTHER_COMMENTS } = require('./decision-tags.cjs');"],
    [27, "const { ProgrammeError, resolveExecutable } = require('./resolve-executable.cjs');"],
    [28, "const queueNumbers = require('./programme-queue-numbers.cjs');"],
    [29, "const { githubReads, StoreReads, PrivateReads, ghFailure, notWhole, storedFile } = require('./programme-reads.cjs');"],
    [30, "const { AGENT_UAT_HANDED, MAIN, OWED_UAT_STATES, TaskJobs, agentUatAt, builtByOthers, isSha, jobsProblems, owedUat, sliceText, taskPrHeads, uatOwer, uatPr, withHeads } = require('./programme-jobs.cjs');"],
    [31, "const quietRule = require('./programme-quiet.cjs');"],
    [32, "const { IdleStatus } = require('./programme-idle-status.cjs');"],
    [33, "const { WriterStanding, lastCounted, leftOut, unlessUnread, userOf, writes } = require('./writer-standing.cjs');"],
  ]);
  // The queue numbers load with it because the record shapes name their retired fields; they load nothing in turn.
  const loaded = require('node:child_process').spawnSync(process.execPath, ['-e', `const before = Object.keys(require.cache).length; require(${JSON.stringify(path.join(path.dirname(STATE_FILE), 'programme-queue-numbers.cjs'))}); console.log(Object.keys(require.cache).length - before)`], { encoding: 'utf8' });
  assert.equal(loaded.stdout.trim(), '1');
  // The requests load with it because every read of the store is made from them; their one require is above, so they load no file more.
  const reads = fs.readFileSync(path.join(path.dirname(STATE_FILE), 'programme-reads.cjs'), 'utf8').split(/\r?\n/).filter(line => /\brequire\(/.test(line));
  assert.deepEqual(reads, ["const { ProgrammeError } = require('./resolve-executable.cjs');"]);
  // The jobs of a task load with it because every reader of a task's gate goes through them; their one require is above.
  const jobs = fs.readFileSync(path.join(path.dirname(STATE_FILE), 'programme-jobs.cjs'), 'utf8').split(/\r?\n/).filter(line => /^(?:const|let|var)\b.*\brequire\(/.test(line));
  assert.deepEqual(jobs, ["const { ProgrammeError } = require('./resolve-executable.cjs');"]);
  // The quiet rule loads with it because the record shapes check why a chat stopped with it; it loads nothing.
  assert.doesNotMatch(fs.readFileSync(path.join(path.dirname(STATE_FILE), 'programme-quiet.cjs'), 'utf8'), /\brequire\(/);
  // Where an idle task stands loads with it because the statuses are its constants; with the lanes and what each open pull
  // request waits for it loads only these files.
  const own = name => [...fs.readFileSync(path.join(path.dirname(STATE_FILE), name), 'utf8').matchAll(/^const [^=]+ = require\('\.\/([^']+)'\)/gm)].map(match => match[1]);
  assert.deepEqual(['programme-idle-status.cjs', 'programme-lane-cycles.cjs', 'programme-open-prs.cjs'].map(own),
    [['programme-jobs.cjs', 'programme-lane-cycles.cjs', 'programme-queue-numbers.cjs'], ['programme-jobs.cjs', 'programme-quiet.cjs', 'programme-open-prs.cjs'], ['programme-jobs.cjs']]);
  // Who can write here loads with it because every reader of a task's comments asks it; its one require is above.
  const writers = fs.readFileSync(path.join(path.dirname(STATE_FILE), 'writer-standing.cjs'), 'utf8').split(/\r?\n/).filter(line => /\brequire\(/.test(line));
  assert.deepEqual(writers, ["const { ProgrammeError } = require('./resolve-executable.cjs');"]);
  // Any other require sits inside a function body (indented), loaded on first use.
  const others = lines.filter(line => /\brequire\(/.test(line) && !/^(?:const|let|var)\b/.test(line));
  assert.ok(others.every(line => /^\s+/.test(line)), 'every other require is inside a function');
});

test('loading programme-state.cjs does not load programme-checkpoint.cjs; the public hash is the journal hash', () => {
  const child = require('node:child_process').spawnSync(process.execPath, ['-e', `require(${JSON.stringify(STATE_FILE)}); console.log(Object.keys(require.cache).some(file => file.endsWith('programme-checkpoint.cjs')))`], { encoding: 'utf8' });
  assert.equal(child.stdout.trim(), 'false');
  const doc = state.newParent({ repository: 'example-owner/example-repo', parentIssue: 7 });
  doc.fence = { epoch: 1, holder_prefix: 'INT-ER7-', holder_session: 'session-example-1' };
  assert.equal(state.publicView('parent', doc).fence.holder_session_hash, checkpoint.sessionHash('session-example-1'));
  assert.deepEqual(state.refreshWriter(doc), { by_hash: true, session_hash: checkpoint.sessionHash('session-example-1'), prefix: 'INT-ER7-' });
});
