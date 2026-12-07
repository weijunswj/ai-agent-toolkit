'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { copyCheckout } = require('./support/checkout-copy.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const auditScript = path.join(repoRoot, 'repo', 'scripts', 'audit-project-source-locks.cjs');
const googleLock = 'repo/source-watch/provenance/google-design-md/SOURCE-LOCK.json';
const uiUxLock = 'repo/source-watch/provenance/ui-ux-pro-max/SOURCE-LOCK.json';

function copyRepo() {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'source-lock-audit-'));
  return copyCheckout(target);
}

function runAudit(cwd) {
  return spawnSync(process.execPath, [auditScript, '--workspace', cwd], {
    cwd: os.tmpdir(),
    encoding: 'utf8'
  });
}

function readLock(cwd) {
  return JSON.parse(fs.readFileSync(path.join(cwd, googleLock), 'utf8'));
}

function readUiUxLock(cwd) {
  return JSON.parse(fs.readFileSync(path.join(cwd, uiUxLock), 'utf8'));
}

function writeLock(cwd, lock) {
  fs.writeFileSync(path.join(cwd, googleLock), `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
}

test('active source locks reject duplicate source/root/blob mappings', () => {
  const cwd = copyRepo();
  try {
    const lock = readLock(cwd);
    lock.files.push({ ...lock.files.find((entry) => entry.source_path === 'docs/spec.md') });
    writeLock(cwd, lock);

    const result = runAudit(cwd);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /duplicate active source\/root\/blob mapping/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('active source locks reject duplicate source/root/blob mappings across locks', () => {
  const cwd = copyRepo();
  try {
    const google = readLock(cwd);
    const uiUx = readUiUxLock(cwd);
    const original = google.files.find((entry) => entry.source_path === 'docs/spec.md');
    uiUx.files.push({ ...original });
    writeLock(cwd, google);
    fs.writeFileSync(path.join(cwd, uiUxLock), `${JSON.stringify(uiUx, null, 2)}\n`, 'utf8');

    const result = runAudit(cwd);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /duplicate active source\/root\/blob mapping/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('noncanonical source paths fail closed even without a duplicate', () => {
  const variants = [
    './docs/spec.md',
    'docs//spec.md',
    'docs/./spec.md',
    'docs\\spec.md',
    'docs/sub/../spec.md',
    '/docs/spec.md',
    'C:\\docs\\spec.md'
  ];

  for (const sourcePath of variants) {
    const cwd = copyRepo();
    try {
      const lock = readLock(cwd);
      lock.files.find((entry) => entry.source_path === 'docs/spec.md').source_path = sourcePath;
      writeLock(cwd, lock);

      const result = runAudit(cwd);
      assert.notEqual(result.status, 0, sourcePath);
      assert.match(result.stderr, /source_path .*canonical|source_path .*repo-relative|source_path .*path segments|source_path .*backslashes/, sourcePath);
      assert.doesNotMatch(result.stderr, /duplicate active source\/root\/blob mapping/, sourcePath);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
});

test('noncanonical root-surface paths fail closed even without a duplicate', () => {
  const canonicalRoot = 'skills/frontend-art-direction/references/design-md-contract.md';
  const variants = [
    `./${canonicalRoot}`,
    'skills//frontend-art-direction/references/design-md-contract.md',
    'skills/frontend-art-direction/./references/design-md-contract.md',
    'skills\\frontend-art-direction\\references\\design-md-contract.md',
    'skills/frontend-art-direction/references/../references/design-md-contract.md',
    `/${canonicalRoot}`,
    'C:\\skills\\frontend-art-direction\\references\\design-md-contract.md'
  ];

  for (const rootSurfacePath of variants) {
    const cwd = copyRepo();
    try {
      const lock = readLock(cwd);
      lock.files.find((entry) => entry.source_path === 'docs/spec.md').root_surface_path = rootSurfacePath;
      writeLock(cwd, lock);

      const result = runAudit(cwd);
      assert.notEqual(result.status, 0, rootSurfacePath);
      assert.match(result.stderr, /root_surface_path .*canonical|root_surface_path .*repo-relative|root_surface_path .*path segments|root_surface_path .*backslashes/, rootSurfacePath);
      assert.doesNotMatch(result.stderr, /duplicate active source\/root\/blob mapping/, rootSurfacePath);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
});

test('noncanonical equivalent source paths cannot bypass duplicate protection', () => {
  const cwd = copyRepo();
  try {
    const lock = readLock(cwd);
    const original = lock.files.find((entry) => entry.source_path === 'docs/spec.md');
    lock.files.push({ ...original, source_path: './docs/spec.md' });
    writeLock(cwd, lock);

    const result = runAudit(cwd);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /source_path .*canonical|source_path .*path segments/);
    assert.doesNotMatch(result.stderr, /Project source-lock audit passed/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('active source locks allow one source mapping to different root surfaces', () => {
  const cwd = copyRepo();
  try {
    const lock = readLock(cwd);
    const original = lock.files.find((entry) => entry.source_path === 'docs/spec.md');
    lock.files.push({
      ...original,
      root_surface_path: 'skills/frontend-art-direction/README.md',
      notes: 'Reviewed alternative local adaptation surface for the focused audit fixture.'
    });
    writeLock(cwd, lock);

    const result = runAudit(cwd);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('the three canonical active source locks pass unchanged', () => {
  const cwd = copyRepo();
  try {
    const result = runAudit(cwd);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /passed for 3 lock file\(s\)/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('the official n8n skills are an exact pinned copy under repo/contracts/third-party/, with no hooks or plugin wrappers', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(repoRoot, 'repo', 'source-watch', 'provenance', 'n8n-io-skills', 'SOURCE-LOCK.json'), 'utf8'));
  assert.equal(lock.source_repo, 'n8n-io/skills');
  assert.match(lock.source_commit, /^[0-9a-f]{40}$/);
  const exact = lock.files.filter((file) => file.mode === 'exact');
  assert.ok(exact.length > 0);
  for (const file of exact) {
    assert.ok(file.root_surface_path.startsWith('repo/contracts/third-party/n8n-io-skills/'), file.root_surface_path);
    assert.ok(file.source_path === 'LICENSE' || file.source_path.startsWith('skills/'), file.source_path);
  }
  const folders = new Set(exact.filter((file) => file.source_path.startsWith('skills/')).map((file) => file.source_path.split('/')[1]));
  assert.equal(folders.size, 15);
  for (const excluded of ['hooks/hooks.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'package.json']) {
    assert.equal(lock.files.find((file) => file.source_path === excluded)?.mode, 'excluded', excluded);
  }
});

// watch_path names the one upstream folder source watch follows for a lock. It must be a plain
// repo-relative POSIX path that covers every tracked source_path, or a change to a tracked file
// outside it would never raise a notice.
test('watch_path must be a safe repo-relative path that covers every tracked file', () => {
  const cwd = copyRepo();
  try {
    const original = readLock(cwd);
    const write = (watchPath, mutate = () => {}) => {
      const lock = JSON.parse(JSON.stringify(original));
      lock.watch_path = watchPath;
      mutate(lock);
      writeLock(cwd, lock);
      return runAudit(cwd);
    };
    const refused = ['../docs', 'docs/../x', '/docs', 'C:/docs', 'docs\\x', 'docs//x', 'docs/', './docs', '.', '',
      7, null, ['docs'], 'do`cs', 'do cs', `do${String.fromCodePoint(0x200b)}cs`, `d${String.fromCodePoint(0x043e)}cs`, 'docs\nx'];
    for (const bad of refused) {
      const result = write(bad);
      assert.notEqual(result.status, 0, JSON.stringify(bad));
      assert.match(result.stderr, /watch_path/, JSON.stringify(bad));
    }

    // Every file of the google lock sits at the repository root or under docs/ or packages/, so a
    // folder watch cannot cover it; the audit names the uncovered file.
    const uncovered = write('docs');
    assert.notEqual(uncovered.status, 0);
    assert.match(uncovered.stderr, /watch_path docs does not cover source_path LICENSE/);

    const covered = write('docs', (lock) => {
      lock.files = lock.files.filter((file) => file.source_path.startsWith('docs/'));
    });
    assert.equal(covered.status, 0, covered.stderr);

    const retired = write('docs', (lock) => {
      lock.files = lock.files.filter((file) => file.source_path.startsWith('docs/'));
      Object.assign(lock, {
        source_lifecycle: 'retired_after_migration', source_role: 'migration_provenance_only',
        source_update_policy: 'none', public_attribution_required: false
      });
    });
    assert.notEqual(retired.status, 0);
    assert.match(retired.stderr, /watch_path is allowed only on active third-party locks/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
