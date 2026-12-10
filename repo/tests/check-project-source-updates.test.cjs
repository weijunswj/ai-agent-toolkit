'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const reviewState = require('../scripts/source-watch-review-state.cjs');

// Every temp folder a test makes is removed after the file's tests, also when they fail.
const tempFolders = [];
test.after(() => { for (const dir of tempFolders) fs.rmSync(dir, { recursive: true, force: true }); });
function tempFolder(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempFolders.push(dir);
  return dir;
}

const repoRoot = path.resolve(__dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'repo', 'scripts', 'check-project-source-updates.cjs');
const sourceLockRel = 'repo/source-watch/provenance/example/SOURCE-LOCK.json';
const sourceProjectRel = 'repo/source-watch/provenance/example';
const lockedSha = '1111111111111111111111111111111111111111';
const latestSha = '2222222222222222222222222222222222222222';

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function activeLock(sourceCommit = lockedSha) {
  return {
    source_repo: 'example-owner/example-repo',
    source_ref: 'main',
    source_commit: sourceCommit,
    source_lifecycle: 'active',
    source_role: 'third_party_attribution_source',
    source_update_policy: 'manual_review_required',
    public_attribution_required: true,
    files: [
      {
        mode: 'exact',
        source_path: 'src/data.csv',
        root_surface_path: 'skills/fixture/data.csv',
        source_blob_sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
      },
      {
        mode: 'adapted',
        source_path: 'src/tool.js',
        root_surface_path: 'skills/fixture/tool.js',
        source_blob_sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        notes: 'Adapted for toolkit local-only execution.'
      },
      {
        mode: 'excluded',
        source_path: 'package.json',
        notes: 'Excluded from the toolkit subset.'
      }
    ]
  };
}

function retiredLock() {
  return {
    source_repo: 'example-owner/retired-source',
    source_ref: 'main',
    source_commit: 'retired-source-marker',
    source_lifecycle: 'retired_after_migration',
    source_role: 'migration_provenance_only',
    source_update_policy: 'none',
    public_attribution_required: false,
    files: []
  };
}

function reviewStateDoc(reviewedThroughSha) {
  return {
    schema_version: 1,
    policy: {
      cursor_advancement: 'human_advanced_only',
      runtime_updates: 'forbidden',
      adoption_and_review_are_distinct: true
    },
    records: [{
      target_key: `source-lock:${sourceProjectRel}`,
      target_kind: 'source_lock',
      repository: 'example-owner/example-repo',
      ref: 'main',
      source_lock_path: sourceLockRel,
      reviewed_through_sha: reviewedThroughSha,
      reviewed_at: '2026-07-30',
      disposition: 'READ_ONLY_REVIEW_REQUIRED',
      owning_tracker: '#315'
    }]
  };
}

function tempWorkspace() {
  return tempFolder('source-watch-test-');
}

async function withMockGitHub(sha, fn) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ sha }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`, requests);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function runScript(workspace, apiBaseUrl) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, '--workspace', workspace], {
      cwd: repoRoot,
      env: { ...process.env, SOURCE_WATCH_GITHUB_API_BASE_URL: apiBaseUrl, GITHUB_TOKEN: '' }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('canonical source-watch provenance with no upstream drift produces no report', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), activeLock());
  await withMockGitHub(lockedSha, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
    assert.equal(fs.existsSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md')), false);
    assert.deepEqual(requests, ['/repos/example-owner/example-repo/commits/main']);
  });
});

test('upstream drift produces a review-only notification without changing the lock', async () => {
  const workspace = tempWorkspace();
  const lockPath = path.join(workspace, sourceLockRel);
  writeJson(lockPath, activeLock());
  const before = fs.readFileSync(lockPath, 'utf8');
  await withMockGitHub(latestSha, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PR needed: yes/);
  });
  const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
  assert.match(report, /This PR is a review notification only\./);
  assert.match(report, /No SOURCE-LOCK pins were changed\./);
  assert.match(report, /No upstream code was executed\./);
  assert.match(report, new RegExp('Adopted commit: `' + lockedSha + '`'));
  assert.match(report, new RegExp('Latest observed commit: `' + latestSha + '`'));
  assert.equal(fs.readFileSync(lockPath, 'utf8'), before);
});

test('human reviewed-through cursor suppresses an already reviewed upstream commit', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), activeLock());
  writeJson(path.join(workspace, 'repo/source-watch/review-state.json'), reviewStateDoc(latestSha));
  await withMockGitHub(latestSha, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
  });
});

// A cursor's owning_tracker is the task that ran the last review. That task may be closed by
// the time the next notice opens, so both report builders must print it as history and send
// triage to find the current owner, never present it as the owner.
const historyLabel = 'Tracker at last review (history; find the current owner at triage):';

function assertTrackerShownOnlyAsHistory(report, tracker, expectedCount) {
  const trackerLines = report.split('\n').filter((line) => line.includes(tracker));
  assert.equal(trackerLines.length, expectedCount, `expected ${expectedCount} line(s) naming ${tracker}:\n${report}`);
  for (const line of trackerLines) assert.equal(line, `- ${historyLabel} \`${tracker}\``);
}

test('a cursor tracker shows only as history in both the source-lock and advisory sections', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), activeLock());
  const state = reviewStateDoc(lockedSha);
  // Records must sort by target_key, so the advisory record goes first.
  state.records.unshift({
    target_key: 'advisory:example-advisory',
    target_kind: 'advisory',
    repository: 'example-owner/advisory-repo',
    ref: 'main',
    advisory_target_id: 'example-advisory',
    reviewed_through_sha: lockedSha,
    reviewed_at: '2026-07-30',
    disposition: 'NO_ACTION',
    owning_tracker: '#315'
  });
  writeJson(path.join(workspace, 'repo/source-watch/review-state.json'), state);
  writeJson(path.join(workspace, 'repo/source-watch/advisory-targets.json'), {
    schema_version: 1,
    policy: {},
    targets: [{
      id: 'example-advisory',
      name: 'Example Advisory',
      kind: 'github_repo',
      repo: 'example-owner/advisory-repo',
      ref: 'main',
      recommendation: 'Review on change.',
      action_taken: 'None.',
      remaining_work: 'Review.',
      removal_condition: 'Remove when obsolete.'
    }]
  });
  await withMockGitHub(latestSha, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PR needed: yes/);
  });
  const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
  assert.match(report, /## Active Third-Party Updates/);
  assert.match(report, /Advisory update detected/);
  assertTrackerShownOnlyAsHistory(report, '#315', 2);
});

test('retired migration provenance is ignored and never queried upstream', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, 'repo/source-watch/provenance/retired/SOURCE-LOCK.json'), retiredLock());
  await withMockGitHub(latestSha, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No active third-party source update candidates found/);
    assert.deepEqual(requests, []);
  });
});

test('invalid active source-watch metadata fails closed before any upstream request', async () => {
  const workspace = tempWorkspace();
  const invalid = activeLock();
  invalid.source_update_policy = 'none';
  writeJson(path.join(workspace, sourceLockRel), invalid);
  await withMockGitHub(latestSha, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unsupported SOURCE-LOCK lifecycle metadata/);
    assert.deepEqual(requests, []);
  });
});

test('review-state source-lock identities bind to canonical provenance paths', () => {
  const record = reviewState.validateRecord(reviewStateDoc(latestSha).records[0], 0);
  assert.equal(record.target_key, `source-lock:${sourceProjectRel}`);
  assert.equal(record.source_lock_path, sourceLockRel);
});

// The committed review state must parse the way the scheduled notifier reads it (records in
// target_key order). An out-of-order file made every notifier run fail after 3.7.0.
test('the committed review state parses with records in target_key order', () => {
  const { records } = reviewState.readReviewState(repoRoot);
  const keys = records.map((record) => record.target_key);
  assert.deepEqual(keys, [...keys].sort((a, b) => a.localeCompare(b)));
  const validator = fs.readFileSync(path.join(repoRoot, 'repo/scripts/validate-toolkit.cjs'), 'utf8');
  assert.match(validator, /sourceWatchReviewState\.readReviewState\(root, 'repo\/source-watch\/review-state\.json'\)/);
});

// A lock may name one upstream folder in watch_path, so a notice comes only when that folder
// changes, not on every commit to the branch. The fake GitHub answers the whole-branch query and
// the path-history query separately, so a test proves which one the watcher used.
const watchPath = 'plugins/example-plugin';
const pathShaAtPin = '3333333333333333333333333333333333333333';
const newPathSha = '4444444444444444444444444444444444444444';

// alsoHistory answers path-history queries for other paths (watch_also), keyed by path then ref.
// A history's `main` entry is the newest commit at the branch tip, so it also answers a query at
// the tip's SHA unless the history names that SHA itself. `push` models a push that lands during
// the run: from request number `afterRequests + 1` on, the fake answers from the push's state.
async function withRoutedGitHub({ branchSha, pathHistory = {}, alsoHistory = {}, push }, fn) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    const state = push && requests.length > push.afterRequests ? push : { branchSha, pathHistory, alsoHistory };
    const url = new URL(request.url, 'http://127.0.0.1');
    const queried = url.searchParams.get('path');
    let body;
    if (url.pathname === '/repos/example-owner/example-repo/commits/main') {
      body = { sha: state.branchSha };
    } else if (url.pathname === '/repos/example-owner/example-repo/commits'
      && (queried === watchPath || Object.hasOwn(state.alsoHistory, queried))) {
      const history = queried === watchPath ? state.pathHistory : state.alsoHistory[queried];
      const ref = url.searchParams.get('sha');
      const sha = Object.hasOwn(history, ref) ? history[ref] : (ref === state.branchSha ? history.main : undefined);
      body = sha ? [{ sha }] : [];
    } else {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ message: 'Not Found' }));
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`, requests);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// The tip read every path-scoped run starts with; every path read after it is at that SHA.
const tipQuery = '/repos/example-owner/example-repo/commits/main';

function pathQuery(sha, queried = watchPath) {
  return `/repos/example-owner/example-repo/commits?sha=${sha}&path=${encodeURIComponent(queried)}&per_page=1`;
}

function watchedLock() {
  const lock = activeLock();
  lock.watch_path = watchPath;
  for (const file of lock.files) file.source_path = `${watchPath}/${file.source_path}`;
  return lock;
}

test('a watched path with no change since the pin raises no notice, even when the branch moved', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), watchedLock());
  const pathHistory = { main: pathShaAtPin, [lockedSha]: pathShaAtPin };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
    assert.deepEqual(requests, [tipQuery, pathQuery(latestSha), pathQuery(lockedSha)]);
  });
  assert.equal(fs.existsSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md')), false);
});

test('a commit inside the watched path raises a notice that names the path and the new commit', async () => {
  const workspace = tempWorkspace();
  const lockPath = path.join(workspace, sourceLockRel);
  writeJson(lockPath, watchedLock());
  const before = fs.readFileSync(lockPath, 'utf8');
  const pathHistory = { main: newPathSha, [lockedSha]: pathShaAtPin };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PR needed: yes/);
    assert.deepEqual(requests, [tipQuery, pathQuery(latestSha), pathQuery(lockedSha)]);
  });
  const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
  assert.match(report, new RegExp('Watched path: `' + watchPath + '`'));
  assert.match(report, new RegExp('Latest observed commit: `' + newPathSha + '`'));
  assert.match(report, /changed the watched path/);
  assert.equal(fs.readFileSync(lockPath, 'utf8'), before);
});

test('a reviewed-through cursor at the latest watched-path commit suppresses the notice', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), watchedLock());
  writeJson(path.join(workspace, 'repo/source-watch/review-state.json'), reviewStateDoc(newPathSha));
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: { main: newPathSha } }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
    assert.deepEqual(requests, [tipQuery, pathQuery(latestSha)]);
  });
});

test('a lock without watch_path still compares the whole branch', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), activeLock());
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: { main: pathShaAtPin } }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PR needed: yes/);
    assert.deepEqual(requests, ['/repos/example-owner/example-repo/commits/main']);
  });
});

test('a watched path with no upstream history fails loudly instead of reading as unchanged', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), watchedLock());
  await withRoutedGitHub({ branchSha: lockedSha, pathHistory: {} }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /returned no commits for plugins\/example-plugin/);
  });
});

test('an unsafe watch_path fails closed before any upstream request', async () => {
  for (const bad of ['../outside', 'plugins/../x', '/plugins/example-plugin', 'plugins\\example-plugin', 'plugins//x', 'plugins/', '', 7]) {
    const workspace = tempWorkspace();
    const lock = activeLock();
    lock.watch_path = bad;
    writeJson(path.join(workspace, sourceLockRel), lock);
    await withRoutedGitHub({ branchSha: latestSha }, async (apiBaseUrl, requests) => {
      const result = await runScript(workspace, apiBaseUrl);
      assert.notEqual(result.status, 0, String(bad));
      assert.match(result.stderr, /watch_path/, String(bad));
      assert.deepEqual(requests, [], String(bad));
    });
  }
});

// watch_also: a path-scoped lock also follows the upstream's root licence and notice files, so a
// licence change outside watch_path still raises a review. The watched folder is unchanged in
// every test below, so only the watch_also path can raise the notice.
const licenceShaAtPin = '5555555555555555555555555555555555555555';
const newLicenceSha = '6666666666666666666666666666666666666666';
const unchangedFolder = { main: pathShaAtPin, [lockedSha]: pathShaAtPin, [newLicenceSha]: pathShaAtPin };

function licenceWatchedLock() {
  const lock = watchedLock();
  lock.watch_also = ['LICENSE', 'NOTICE.md'];
  return lock;
}

test('a root licence change outside watch_path raises a notice that names the changed file', async () => {
  const workspace = tempWorkspace();
  const lockPath = path.join(workspace, sourceLockRel);
  writeJson(lockPath, licenceWatchedLock());
  const before = fs.readFileSync(lockPath, 'utf8');
  const alsoHistory = {
    LICENSE: { main: newLicenceSha, [lockedSha]: licenceShaAtPin },
    'NOTICE.md': { main: licenceShaAtPin, [lockedSha]: licenceShaAtPin }
  };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: unchangedFolder, alsoHistory }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PR needed: yes/);
    assert.deepEqual(requests, [
      tipQuery, pathQuery(latestSha), pathQuery(lockedSha),
      pathQuery(latestSha, 'LICENSE'), pathQuery(lockedSha, 'LICENSE'),
      pathQuery(latestSha, 'NOTICE.md'), pathQuery(lockedSha, 'NOTICE.md')
    ]);
  });
  const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
  assert.match(report, /\(commits outside the watched paths are not reported\)/);
  assert.match(report, /Also watched: `LICENSE`, `NOTICE\.md`/);
  assert.match(report, /Changed paths: `LICENSE` \(now `6{40}`\)/);
  assert.doesNotMatch(report, /Changed paths:[^\n]*NOTICE/);
  assert.match(report, /changed the watched path `LICENSE` after/);
  assert.match(report, new RegExp('Latest observed commit: `' + newLicenceSha + '`'));
  assert.equal(fs.readFileSync(lockPath, 'utf8'), before);
});

test('the same root licence change raises nothing for a lock without watch_also', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), watchedLock());
  const alsoHistory = { LICENSE: { main: newLicenceSha, [lockedSha]: licenceShaAtPin } };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: unchangedFolder, alsoHistory }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
    assert.deepEqual(requests, [tipQuery, pathQuery(latestSha), pathQuery(lockedSha)]);
  });
});

test('unchanged watch_also files raise no notice', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), licenceWatchedLock());
  const unchanged = { main: licenceShaAtPin, [lockedSha]: licenceShaAtPin };
  const alsoHistory = { LICENSE: unchanged, 'NOTICE.md': unchanged };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: unchangedFolder, alsoHistory }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
  });
  assert.equal(fs.existsSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md')), false);
});

test('a watch_also file with no upstream history fails loudly instead of reading as unchanged', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), licenceWatchedLock());
  const alsoHistory = { LICENSE: {}, 'NOTICE.md': {} };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: unchangedFolder, alsoHistory }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /returned no commits for LICENSE/);
  });
});

test('a reviewed-through cursor at the newest licence change suppresses the notice', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), licenceWatchedLock());
  writeJson(path.join(workspace, 'repo/source-watch/review-state.json'), reviewStateDoc(newLicenceSha));
  const alsoHistory = {
    LICENSE: { main: newLicenceSha },
    'NOTICE.md': { main: licenceShaAtPin, [newLicenceSha]: licenceShaAtPin }
  };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: unchangedFolder, alsoHistory }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
  });
});

test('an unsafe watch_also fails closed before any upstream request', async () => {
  for (const bad of [['../LICENSE'], ['/LICENSE'], ['LICENSE', 'LICENSE'], [watchPath], 'LICENSE', [], [7]]) {
    const workspace = tempWorkspace();
    const lock = watchedLock();
    lock.watch_also = bad;
    writeJson(path.join(workspace, sourceLockRel), lock);
    await withRoutedGitHub({ branchSha: latestSha, pathHistory: unchangedFolder }, async (apiBaseUrl, requests) => {
      const result = await runScript(workspace, apiBaseUrl);
      assert.notEqual(result.status, 0, JSON.stringify(bad));
      assert.match(result.stderr, /watch_also/, JSON.stringify(bad));
      assert.deepEqual(requests, [], JSON.stringify(bad));
    });
  }
});

// When the folder and LICENSE both changed, "Latest observed commit" names the newest of the two,
// so a reviewer who copies it into review-state.json clears both paths on the next run. The fake
// answers each path's history at the other path's newest commit: the licence commit sits after
// the folder commit, so the folder's newest commit is already visible at it.
function bothChangedLock() {
  const lock = watchedLock();
  lock.watch_also = ['LICENSE'];
  return lock;
}

test('with two changed paths, the latest observed commit is the newest of them and clears both', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), bothChangedLock());
  const pathHistory = { main: newPathSha, [lockedSha]: pathShaAtPin, [newLicenceSha]: newPathSha };
  const alsoHistory = { LICENSE: { main: newLicenceSha, [lockedSha]: licenceShaAtPin, [newPathSha]: licenceShaAtPin } };
  const reportPath = path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md');
  await withRoutedGitHub({ branchSha: latestSha, pathHistory, alsoHistory }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PR needed: yes/);
  });
  const report = fs.readFileSync(reportPath, 'utf8');
  assert.match(report, /Changed paths: `plugins\/example-plugin` \(now `4{40}`\), `LICENSE` \(now `6{40}`\)/);
  assert.match(report, new RegExp('Latest observed commit: `' + newLicenceSha + '`'));
  // The reviewer copies that commit into the cursor: the next run raises nothing.
  writeJson(path.join(workspace, 'repo/source-watch/review-state.json'), reviewStateDoc(newLicenceSha));
  await withRoutedGitHub({ branchSha: latestSha, pathHistory, alsoHistory }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
  });
});

test('with two changed paths where the first is newer, the latest observed commit stays the first', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), bothChangedLock());
  const pathHistory = { main: newPathSha, [lockedSha]: pathShaAtPin };
  const alsoHistory = { LICENSE: { main: newLicenceSha, [lockedSha]: licenceShaAtPin, [newPathSha]: newLicenceSha } };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory, alsoHistory }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(requests, [
      tipQuery, pathQuery(latestSha), pathQuery(lockedSha),
      pathQuery(latestSha, 'LICENSE'), pathQuery(lockedSha, 'LICENSE'),
      pathQuery(newPathSha, 'LICENSE')
    ]);
  });
  const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
  assert.match(report, new RegExp('Latest observed commit: `' + newPathSha + '`'));
});

// Changes on two merged side branches: neither path's newest commit sees the other, so no path
// commit clears both and the branch tip (which holds both) is named instead.
test('with two changed paths on separate merged branches, the latest observed commit is the branch tip', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), bothChangedLock());
  const pathHistory = { main: newPathSha, [lockedSha]: pathShaAtPin, [newLicenceSha]: pathShaAtPin };
  const alsoHistory = { LICENSE: { main: newLicenceSha, [lockedSha]: licenceShaAtPin, [newPathSha]: licenceShaAtPin } };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory, alsoHistory }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(requests[0], tipQuery);
    assert.equal(requests.filter((item) => item === tipQuery).length, 1, 'the tip is read once, first');
  });
  const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
  assert.match(report, new RegExp('Latest observed commit: `' + latestSha + '`'));
});

// A side branch that forked before the other path existed has no history for it at all. That
// path is not held there, so the tip is named; the run must not stop on the empty history.
for (const [absent, pathHistory, alsoHistory] of [
  ['the folder absent at the licence commit',
    { main: newPathSha, [lockedSha]: pathShaAtPin },
    { LICENSE: { main: newLicenceSha, [lockedSha]: licenceShaAtPin, [newPathSha]: licenceShaAtPin } }],
  ['the licence absent at the folder commit',
    { main: newPathSha, [lockedSha]: pathShaAtPin, [newLicenceSha]: pathShaAtPin },
    { LICENSE: { main: newLicenceSha, [lockedSha]: licenceShaAtPin } }]
]) {
  test(`with two changed paths on separate merged branches and ${absent}, the tip is named`, async () => {
    const workspace = tempWorkspace();
    writeJson(path.join(workspace, sourceLockRel), bothChangedLock());
    await withRoutedGitHub({ branchSha: latestSha, pathHistory, alsoHistory }, async (apiBaseUrl) => {
      const result = await runScript(workspace, apiBaseUrl);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /PR needed: yes/);
    });
    const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
    assert.match(report, new RegExp('Latest observed commit: `' + latestSha + '`'));
  });
}

// Three changed paths on one line, committed folder (4444), then NOTICE (7777), then LICENSE (6666).
// Read in lock order (folder, LICENSE, NOTICE), the pick moves to LICENSE, then must check NOTICE
// against LICENSE, the current pick: checked against the folder it would wrongly move to NOTICE.
test('with three changed paths, the newest is named and a cursor there clears all three', async () => {
  const noticeSha = '7777777777777777777777777777777777777777';
  const noticeAtPin = '8888888888888888888888888888888888888888';
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), licenceWatchedLock());
  const pathHistory = { main: newPathSha, [lockedSha]: pathShaAtPin, [newLicenceSha]: newPathSha, [noticeSha]: newPathSha };
  const alsoHistory = {
    LICENSE: { main: newLicenceSha, [lockedSha]: licenceShaAtPin, [newPathSha]: licenceShaAtPin, [noticeSha]: licenceShaAtPin, [newLicenceSha]: newLicenceSha },
    'NOTICE.md': { main: noticeSha, [lockedSha]: noticeAtPin, [newPathSha]: noticeAtPin, [newLicenceSha]: noticeSha, [noticeSha]: noticeSha }
  };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory, alsoHistory }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
  });
  const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
  assert.match(report, /Changed paths: `plugins\/example-plugin` \(now `4{40}`\), `LICENSE` \(now `6{40}`\), `NOTICE\.md` \(now `7{40}`\)/);
  assert.match(report, new RegExp('Latest observed commit: `' + newLicenceSha + '`'));
  writeJson(path.join(workspace, 'repo/source-watch/review-state.json'), reviewStateDoc(newLicenceSha));
  await withRoutedGitHub({ branchSha: latestSha, pathHistory, alsoHistory }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no actionable updates found/i);
  });
});

// A push lands while the watcher runs. Before it: the folder (4444) and LICENSE (6666) changed on
// separate merged branches, tip 2222, so the tip is named. The push (9999) changes the folder
// again. Every path must be read at the one tip commit the run started from: naming the pushed
// commit, whose folder change no path read saw, would let a cursor set to it skip that change.
test('a push during the run is never named without its changes being listed', async () => {
  const pushedSha = '9999999999999999999999999999999999999999';
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), bothChangedLock());
  const folderBefore = { main: newPathSha, [latestSha]: newPathSha, [lockedSha]: pathShaAtPin, [newLicenceSha]: pathShaAtPin };
  const licence = { LICENSE: { main: newLicenceSha, [latestSha]: newLicenceSha, [pushedSha]: newLicenceSha, [lockedSha]: licenceShaAtPin, [newPathSha]: licenceShaAtPin } };
  const pushed = { afterRequests: 1, branchSha: pushedSha, pathHistory: { ...folderBefore, main: pushedSha, [pushedSha]: pushedSha }, alsoHistory: licence };
  const reportPath = path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md');
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: folderBefore, alsoHistory: licence, push: pushed }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
  });
  const report = fs.readFileSync(reportPath, 'utf8');
  assert.match(report, /Changed paths: `plugins\/example-plugin` \(now `4{40}`\), `LICENSE` \(now `6{40}`\)/);
  assert.match(report, new RegExp('Latest observed commit: `' + latestSha + '`'));
  // The reviewer sets the cursor to the named commit: the pushed folder change still raises a notice.
  writeJson(path.join(workspace, 'repo/source-watch/review-state.json'), reviewStateDoc(latestSha));
  await withRoutedGitHub({ ...pushed, push: undefined }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PR needed: yes/);
  });
  assert.match(fs.readFileSync(reportPath, 'utf8'), /Changed paths: `plugins\/example-plugin` \(now `9{40}`\)/);
});

// The cursor (or pin) read is not the pick: a watched path with history on the branch but none at
// the comparison commit must still stop the run, never read as a change.
test('a watched path with no history at the comparison commit fails loudly', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), watchedLock());
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: { main: newPathSha } }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /returned no commits for plugins\/example-plugin/);
  });
});

test('a watch_also path with no history at the comparison commit fails loudly', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, sourceLockRel), licenceWatchedLock());
  const noticeSha = '8888888888888888888888888888888888888888';
  const alsoHistory = { LICENSE: { main: newLicenceSha }, 'NOTICE.md': { main: noticeSha, [lockedSha]: noticeSha } };
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: unchangedFolder, alsoHistory }, async (apiBaseUrl) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /returned no commits for LICENSE/);
  });
});

// One copy of the GitHub commit reads: the lock watcher and the advisory targets both load the
// shared module, and neither keeps its own HTTP client or commits query.
test('the lock watcher and advisory targets share one GitHub commits reader', () => {
  const shared = path.join(repoRoot, 'repo', 'scripts', 'source-watch-github.cjs');
  assert.match(fs.readFileSync(shared, 'utf8'), /class SourceWatchHttpRequest/);
  for (const name of ['check-project-source-updates.cjs', 'source-watch-advisory-targets.cjs']) {
    const source = fs.readFileSync(path.join(repoRoot, 'repo', 'scripts', name), 'utf8');
    assert.match(source, /require\('\.\/source-watch-github\.cjs'\)/, name);
    assert.doesNotMatch(source, /require\('node:https?'\)|class SourceWatchHttpRequest|\/commits/, name);
  }
});

test('an advisory github_path target still reads path history through the shared reader', async () => {
  const workspace = tempWorkspace();
  writeJson(path.join(workspace, 'repo/source-watch/advisory-targets.json'), {
    schema_version: 1,
    policy: {},
    targets: [{
      id: 'example-path-advisory',
      name: 'Example Path Advisory',
      kind: 'github_path',
      repo: 'example-owner/example-repo',
      ref: 'main',
      path: watchPath,
      baseline_sha: pathShaAtPin,
      recommendation: 'Review on change.',
      action_taken: 'None.',
      remaining_work: 'Review.',
      removal_condition: 'Remove when obsolete.'
    }]
  });
  await withRoutedGitHub({ branchSha: latestSha, pathHistory: { main: newPathSha } }, async (apiBaseUrl, requests) => {
    const result = await runScript(workspace, apiBaseUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PR needed: yes/);
    assert.deepEqual(requests, [pathQuery('main')]);
  });
  const report = fs.readFileSync(path.join(workspace, 'repo/source-watch/reviews/active-third-party-updates.md'), 'utf8');
  assert.match(report, /Advisory update detected/);
  assert.match(report, new RegExp('Latest observed commit: `' + newPathSha + '`'));
});
