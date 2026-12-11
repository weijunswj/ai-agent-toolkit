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

// One audit run over many active third-party scratch locks, each in its own folder; returns the
// result and each lock's path.
function runScratchLocks(cwd, cases) {
  const provenance = path.join(cwd, 'repo/source-watch/provenance');
  for (const name of fs.readdirSync(provenance)) {
    if (name.startsWith('example-skill-')) fs.rmSync(path.join(provenance, name), { recursive: true, force: true });
  }
  const relPaths = cases.map(({ sourceRepo, files }, index) => {
    const relPath = `repo/source-watch/provenance/example-skill-${index}/SOURCE-LOCK.json`;
    const lock = {
      source_repo: sourceRepo,
      source_ref: 'main',
      source_commit: 'b'.repeat(40),
      source_lifecycle: 'active',
      source_role: 'third_party_attribution_source',
      source_update_policy: 'manual_review_required',
      public_attribution_required: true,
      files
    };
    fs.mkdirSync(path.join(cwd, path.dirname(relPath)), { recursive: true });
    fs.writeFileSync(path.join(cwd, relPath), `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
    return relPath;
  });
  return { result: runAudit(cwd), relPaths };
}

// Every case's lock is refused with `refusal`.
function expectScratchRefusals(cwd, cases, refusal) {
  const { result, relPaths } = runScratchLocks(cwd, cases);
  assert.notEqual(result.status, 0);
  const lines = result.stderr.split(/\r?\n/);
  cases.forEach(({ sourceRepo, label }, index) => {
    assert.ok(lines.some((line) => line.includes(`${relPaths[index]} ${refusal}`)), `${JSON.stringify(sourceRepo)} ${label}`);
  });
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

test('the seven canonical active source locks pass unchanged', () => {
  const cwd = copyRepo();
  try {
    const result = runAudit(cwd);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /passed for 7 lock file\(s\)/);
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

// A third-party upstream may keep its own skill in a skills/ folder, the same top-level name as
// Toolkit's published surface. An active, attributed, watched third-party lock may name such a
// path for a file Toolkit adapted or left out. Every other skills/ source_path keeps the refusal
// that stops a lock passing off Toolkit's own skills/ files as upstream provenance.
test('a skills/ source_path is allowed only for an outside upstream on an active third-party lock, adapted or excluded', () => {
  const cwd = copyRepo();
  const scratchLock = 'repo/source-watch/provenance/example-skill/SOURCE-LOCK.json';
  const rootSurfaceRefusal = /root-surface source_path is allowed only for retired same-repo migrations/;
  try {
    fs.mkdirSync(path.join(cwd, path.dirname(scratchLock)), { recursive: true });
    const base = {
      source_repo: 'example-owner/example-skill',
      source_ref: 'main',
      source_commit: 'b'.repeat(40),
      source_lifecycle: 'active',
      source_role: 'third_party_attribution_source',
      source_update_policy: 'manual_review_required',
      public_attribution_required: true,
      watch_path: 'skills/x',
      files: [
        {
          mode: 'adapted',
          source_path: 'skills/x/SKILL.md',
          root_surface_path: 'skills/frontend-art-direction/references/component-patterns.md',
          source_blob_sha: 'c'.repeat(40),
          notes: 'Scratch adapted entry for the audit test.'
        },
        { mode: 'excluded', source_path: 'skills/x/references/y.md', notes: 'Scratch excluded entry for the audit test.' }
      ]
    };
    const write = (mutate = () => {}) => {
      const lock = JSON.parse(JSON.stringify(base));
      mutate(lock);
      fs.writeFileSync(path.join(cwd, scratchLock), `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
      return runAudit(cwd);
    };
    const refused = (why, mutate) => {
      const result = write(mutate);
      assert.notEqual(result.status, 0, why);
      assert.match(result.stderr, rootSurfaceRefusal, why);
      return result;
    };

    const allowed = write();
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.match(allowed.stdout, /passed for 8 lock file\(s\)/);

    // Toolkit's own repository, in any letter case, and any source_repo that is not a plain
    // owner/name pair, keeps the refusal.
    for (const repo of ['weijunswj/ai-agent-toolkit', 'WeiJunSWJ/AI-Agent-Toolkit', ' weijunswj/ai-agent-toolkit',
      'weijunswj/ai-agent-toolkit ', 'github.com/weijunswj/ai-agent-toolkit', 'https://github.com/weijunswj/ai-agent-toolkit',
      'weijunswj/ai-agent-toolkit.git', 'weijunswj/ai-agent-toolkit.GIT', `weijunswj/ai-agent-t${String.fromCodePoint(0x043e)}olkit`,
      'example-owner/example-skill/extra', 'example-owner', '../example-skill', 'example-owner/..', 'example-owner/.',
      'example owner/example-skill', '-owner/example-skill']) {
      refused(`source_repo ${JSON.stringify(repo)}`, (lock) => { lock.source_repo = repo; });
    }
    // Only adapted and excluded entries: an exact copy, a missing mode (read as exact) and an
    // unknown mode keep the refusal.
    refused('exact entry under skills/', (lock) => {
      lock.files[0].mode = 'exact';
      delete lock.files[0].notes;
    });
    refused('entry with no mode', (lock) => {
      delete lock.files[0].mode;
    });
    refused('unknown mode', (lock) => { lock.files[1].mode = 'inspired'; });
    // Only an active third-party attribution lock.
    refused('public attribution not required', (lock) => { lock.public_attribution_required = false; });
    refused('update policy none', (lock) => { lock.source_update_policy = 'none'; });
    refused('retired lock', (lock) => {
      delete lock.watch_path;
      Object.assign(lock, {
        source_lifecycle: 'retired_after_migration', source_role: 'migration_provenance_only',
        source_update_policy: 'none', public_attribution_required: false
      });
    });
    refused('retired but still third-party', (lock) => {
      delete lock.watch_path;
      lock.source_lifecycle = 'retired_after_migration';
    });
    // The bare folder name is never a file path.
    refused('bare skills', (lock) => {
      lock.files[1].source_path = 'skills';
      delete lock.watch_path;
    });
    // Non-canonical forms are still refused by the path reader before this rule.
    for (const sourcePath of ['skills/x/../x/SKILL.md', './skills/x/SKILL.md', 'skills//x/SKILL.md', 'skills\\x\\SKILL.md']) {
      const result = write((lock) => { lock.files[0].source_path = sourcePath; });
      assert.notEqual(result.status, 0, sourcePath);
      assert.match(result.stderr, /source_path .*(canonical|path segments|backslashes)/, sourcePath);
    }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

// GitHub repository names ignore letter case, so the audit's name checks do too: a retired internal
// repository written in another case cannot come back as an active upstream (on a skills/ path or
// any other), and Toolkit's own repository in another case cannot pass as an outside upstream whose
// skills/ files are copied exactly under repo/contracts/third-party/.
test('repository names are compared without letter case: retired internal repositories and Toolkit itself', () => {
  const cwd = copyRepo();
  const scratchLock = 'repo/source-watch/provenance/example-skill/SOURCE-LOCK.json';
  const retiredRefusal = /known retired internal source repo must stay retired_after_migration/;
  const rootSurfaceRefusal = /root-surface source_path is allowed only for retired same-repo migrations/;
  const n8nLock = JSON.parse(fs.readFileSync(path.join(cwd, 'repo/source-watch/provenance/n8n-io-skills/SOURCE-LOCK.json'), 'utf8'));
  const exactCopy = n8nLock.files.find((file) => file.mode === 'exact' && file.source_path.startsWith('skills/'));
  try {
    fs.mkdirSync(path.join(cwd, path.dirname(scratchLock)), { recursive: true });
    const write = (sourceRepo, files, watchPath) => {
      const lock = {
        source_repo: sourceRepo,
        source_ref: 'main',
        source_commit: 'b'.repeat(40),
        source_lifecycle: 'active',
        source_role: 'third_party_attribution_source',
        source_update_policy: 'manual_review_required',
        public_attribution_required: true,
        watch_path: watchPath,
        files
      };
      fs.writeFileSync(path.join(cwd, scratchLock), `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
      return runAudit(cwd);
    };
    const adapted = (sourcePath) => [{
      mode: 'adapted',
      source_path: sourcePath,
      root_surface_path: 'skills/frontend-art-direction/references/component-patterns.md',
      source_blob_sha: 'c'.repeat(40),
      notes: 'Scratch adapted entry for the audit test.'
    }];
    const shapes = [['skills/ path', adapted('skills/x/SKILL.md'), 'skills/x'], ['docs/ path', adapted('docs/x.md'), 'docs']];

    // Controls: an outside upstream passes on both paths.
    for (const [label, files, watchPath] of shapes) {
      const result = write('example-owner/example-skill', files, watchPath);
      assert.equal(result.status, 0, `${label}: ${result.stderr}`);
    }
    for (const repo of ['weijunswj/ai-cicd-installer', 'WeiJunSWJ/ai-cicd-installer', 'weijunswj/AI-CICD-Installer',
      'WEIJUNSWJ/CODEX-N8N-LOCAL-SETUP', 'weijunswj/N8n-Workflow-Templates']) {
      for (const [label, files, watchPath] of shapes) {
        const result = write(repo, files, watchPath);
        assert.notEqual(result.status, 0, `${repo} on a ${label}`);
        assert.match(result.stderr, retiredRefusal, `${repo} on a ${label}`);
      }
    }

    // An exact copy of an upstream skills/ file under repo/contracts/third-party/: allowed for an
    // outside upstream, refused for Toolkit's own repository in any letter case.
    const exact = [{ ...exactCopy, source_path: 'skills/x/SKILL.md' }];
    const outside = write('example-owner/example-skill', exact, 'skills/x');
    assert.equal(outside.status, 0, outside.stderr);
    for (const repo of ['weijunswj/ai-agent-toolkit', 'WeiJunSWJ/AI-Agent-Toolkit', 'WEIJUNSWJ/AI-AGENT-TOOLKIT']) {
      const result = write(repo, exact, 'skills/x');
      assert.notEqual(result.status, 0, repo);
      assert.match(result.stderr, rootSurfaceRefusal, repo);
    }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

// Source watch reads a github.com URL, an ssh address, a .git suffix and surrounding spaces as the
// plain owner/name, so the audit's name checks read source_repo the same way: those spellings of a
// retired internal repository stay refused on any path, and those of Toolkit's own repository (or a
// name source watch cannot read at all) cannot pass as an outside upstream copied exactly under
// repo/contracts/third-party/.
test('repository names are read the way source watch reads them: URL, ssh, .git and padded spellings', () => {
  const cwd = copyRepo();
  const n8nLock = JSON.parse(fs.readFileSync(path.join(cwd, 'repo/source-watch/provenance/n8n-io-skills/SOURCE-LOCK.json'), 'utf8'));
  const exactCopy = n8nLock.files.find((file) => file.mode === 'exact' && file.source_path.startsWith('skills/'));
  const spellings = (name) => [
    `https://github.com/${name}`, `https://github.com/${name}.git`, `HTTPS://GitHub.com/${name.toUpperCase()}/`,
    `git@github.com:${name}.git`, `${name}.git`, `${name}.GIT`, ` ${name}`, `${name} `, `\t${name}\n`
  ];
  const adaptedDocs = {
    mode: 'adapted',
    source_path: 'docs/x.md',
    root_surface_path: 'skills/frontend-art-direction/references/component-patterns.md',
    source_blob_sha: 'c'.repeat(40),
    notes: 'Scratch adapted entry for the audit test.'
  };
  const exact = { ...exactCopy, source_path: 'skills/x/SKILL.md' };
  const runLocks = (cases) => runScratchLocks(cwd, cases);
  const expectRefusals = (cases, refusal) => expectScratchRefusals(cwd, cases, refusal);
  try {
    // Controls: an outside upstream written as a URL or ssh address is still that upstream, for an
    // adapted docs/ entry and an exact skills/ copy (one run each: the same mapping twice is refused).
    for (const sourceRepo of ['https://github.com/example-owner/example-skill', 'git@github.com:example-owner/example-skill.git']) {
      const { result } = runLocks([{ sourceRepo, files: [adaptedDocs, exact] }]);
      assert.equal(result.status, 0, `${sourceRepo}: ${result.stderr}`);
    }

    // A retired internal repository in any spelling stays refused on either entry.
    expectRefusals(spellings('weijunswj/ai-cicd-installer').flatMap((sourceRepo) => [
      { sourceRepo, files: [adaptedDocs], label: 'adapted docs/ entry' },
      { sourceRepo, files: [exact], label: 'exact skills/ copy' }
    ]), 'known retired internal source repo must stay retired_after_migration');

    // Toolkit's own repository in any spelling, and a name source watch cannot read as a
    // repository, keep the refusal for an exact copy under repo/contracts/third-party/.
    expectRefusals([...spellings('weijunswj/ai-agent-toolkit'), 'github.com/weijunswj/ai-agent-toolkit', 'example-owner', '']
      .map((sourceRepo) => ({ sourceRepo, files: [exact], label: 'exact skills/ copy' })),
    'root-surface source_path is allowed only for retired same-repo migrations');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

// Source watch strips trailing slashes before a .git suffix, so `name.git/` is the plain name, as
// GitHub reads it; one .git comes off, so `name.git.git` stays `name.git`.
test('source watch reads name.git/ as the plain name', () => {
  const { parseGitHubRepo } = require('../scripts/source-watch-github.cjs');
  for (const value of ['example-owner/example-skill.git/', 'example-owner/example-skill.git//', 'example-owner/example-skill/',
    'https://github.com/example-owner/example-skill.git/', 'git@github.com:example-owner/example-skill.GIT/']) {
    assert.deepEqual(parseGitHubRepo(value), { owner: 'example-owner', repo: 'example-skill' }, value);
  }
  assert.deepEqual(parseGitHubRepo('example-owner/example-skill.git.git'), { owner: 'example-owner', repo: 'example-skill.git' });
});

// An active lock is the one source watch follows, so its source_repo must read, the way source watch
// reads it, as one plain GitHub owner/name. Otherwise the watcher asks GitHub for a repository that is
// not there, or cannot read the name at all, and a retired internal repository or Toolkit's own name
// could hide behind a spelling the name checks never match.
test('an active lock whose source_repo is not one plain owner/name as source watch reads it is refused', () => {
  const cwd = copyRepo();
  const n8nLock = JSON.parse(fs.readFileSync(path.join(cwd, 'repo/source-watch/provenance/n8n-io-skills/SOURCE-LOCK.json'), 'utf8'));
  const exactCopy = n8nLock.files.find((file) => file.mode === 'exact' && file.source_path.startsWith('skills/'));
  const exact = { ...exactCopy, source_path: 'skills/x/SKILL.md' };
  const adaptedDocs = {
    mode: 'adapted',
    source_path: 'docs/x.md',
    root_surface_path: 'skills/frontend-art-direction/references/component-patterns.md',
    source_blob_sha: 'c'.repeat(40),
    notes: 'Scratch adapted entry for the audit test.'
  };
  const cp = (point) => String.fromCodePoint(point);
  const plainRefusal = 'active source_repo must name one plain GitHub owner/name as source watch reads it';
  const retiredRefusal = 'known retired internal source repo must stay retired_after_migration';
  const rootSurfaceRefusal = 'root-surface source_path is allowed only for retired same-repo migrations';
  try {
    // Controls: an outside upstream with a trailing slash after .git is still that upstream.
    for (const sourceRepo of ['example-owner/example-skill', 'example-owner/example-skill.git/', 'https://github.com/example-owner/example-skill.git/']) {
      const { result } = runScratchLocks(cwd, [{ sourceRepo, files: [adaptedDocs, exact] }]);
      assert.equal(result.status, 0, `${sourceRepo}: ${result.stderr}`);
    }

    // A retired internal repository with slashes after .git is that repository.
    expectScratchRefusals(cwd, ['weijunswj/ai-cicd-installer.git/', 'weijunswj/ai-cicd-installer.git//',
      'https://github.com/weijunswj/ai-cicd-installer.git/', 'git@github.com:weijunswj/codex-n8n-local-setup.GIT/']
      .map((sourceRepo) => ({ sourceRepo, files: [adaptedDocs], label: 'retired name with slashes after .git' })), retiredRefusal);

    // Names source watch reads as something other than a plain owner/name, or cannot read at all.
    const unreadable = [
      'weijunswj/ai-cicd-installer.git.git', 'weijunswj/ai-cicd-installer.git.git/',
      `weijunswj/ai-cicd-in${cp(0x200b)}staller`, `weijunswj/ai-cicd-installer${cp(0x200b)}`,
      `weijunswj/ai-${cp(0x0441)}icd-installer`, `weijunswj/ai-cicd-installer${cp(0x85)}`, `weijunswj/ai${cp(0x2011)}cicd-installer`,
      // The Kelvin sign lower-cases to a plain k, but source watch asks GitHub for the name as written.
      `example-owner/${cp(0x212a)}it-skill`,
      'http://github.com/weijunswj/ai-cicd-installer', 'ssh://git@github.com/weijunswj/ai-cicd-installer.git',
      'www.github.com/weijunswj/ai-cicd-installer', 'github.com/weijunswj/ai-cicd-installer',
      'weijunswj/ai-cicd-installer/extra', 'weijunswj', '', 'weijunswj /ai-cicd-installer', '-owner/example-skill', 'example-owner/..'
    ];
    expectScratchRefusals(cwd, unreadable.map((sourceRepo) => ({ sourceRepo, files: [adaptedDocs], label: 'not a plain owner/name' })), plainRefusal);

    // Toolkit's own name never gets the exact-copy allowance under repo/contracts/third-party/,
    // whatever follows its .git.
    expectScratchRefusals(cwd, ['weijunswj/ai-agent-toolkit.git/', 'https://github.com/weijunswj/ai-agent-toolkit.git/',
      'weijunswj/ai-agent-toolkit.git.git', `weijunswj/ai-agent-toolkit${cp(0x200b)}`]
      .map((sourceRepo) => ({ sourceRepo, files: [exact], label: 'exact skills/ copy' })), rootSurfaceRefusal);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

// The active source_repo reader is default-deny: a hostile shape inside an otherwise plain name is
// never read as one plain owner/name. Only plain ASCII names (a number, a word, capitals) pass.
test('the active source_repo reader refuses every hostile input shape', () => {
  const { plainSourceRepo } = require(auditScript);
  const { shapes, expectDefaultDeny } = require('./support/hostile-inputs.cjs');
  assert.equal(plainSourceRepo('Example-Owner/Example-Skill.git/'), 'example-owner/example-skill');
  // A character that lower-cases to a plain letter is read as written, not after lower-casing.
  assert.equal(plainSourceRepo(`example-owner/${String.fromCodePoint(0x212a)}it-skill`), null);
  const accepts = (text) => plainSourceRepo(`example-owner/exam${text}ple-skill`) !== null;
  expectDefaultDeny(assert, accepts, shapes, { allow: ['name-yaml-number', 'name-yaml-boolean', 'name-letter-case'] });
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

// watch_also names upstream files outside watch_path that source watch also follows, meant for
// the root LICENSE and NOTICE files: without it a licence change at the root of an upstream whose
// lock watches one subfolder would never raise a notice. Each entry follows the watch_path rules,
// and the list is short, unique and outside watch_path.
test('watch_also must be a short list of safe paths outside watch_path, on a watched third-party lock', () => {
  const cwd = copyRepo();
  try {
    const original = readLock(cwd);
    const write = (watchAlso, mutate = (lock) => { lock.watch_path = 'docs'; }) => {
      const lock = JSON.parse(JSON.stringify(original));
      lock.files = lock.files.filter((file) => file.source_path.startsWith('docs/'));
      mutate(lock);
      lock.watch_also = watchAlso;
      writeLock(cwd, lock);
      return runAudit(cwd);
    };
    const refusedBy = (watchAlso, pattern, mutate) => {
      const result = write(watchAlso, mutate);
      assert.notEqual(result.status, 0, JSON.stringify(watchAlso));
      assert.match(result.stderr, pattern, JSON.stringify(watchAlso));
    };

    const valid = write(['LICENSE', 'NOTICE.md']);
    assert.equal(valid.status, 0, valid.stderr);

    refusedBy(['LICENSE'], /watch_also needs watch_path/, () => {});
    refusedBy(['LICENSE'], /watch_also is allowed only on active third-party locks/, (lock) => {
      lock.watch_path = 'docs';
      Object.assign(lock, {
        source_lifecycle: 'retired_after_migration', source_role: 'migration_provenance_only',
        source_update_policy: 'none', public_attribution_required: false
      });
    });
    for (const notList of ['LICENSE', 7, null, {}, true]) refusedBy(notList, /watch_also must be a list of 1 to 4 upstream paths/);
    refusedBy([], /watch_also must be a list of 1 to 4 upstream paths/);
    refusedBy(['LICENSE', 'NOTICE', 'NOTICE.md', 'COPYING', 'AUTHORS'], /watch_also must be a list of 1 to 4 upstream paths/);
    refusedBy(['LICENSE', 'LICENSE'], /watch_also lists LICENSE twice/);
    refusedBy(['docs'], /watch_also entry docs is inside or contains watch_path docs/);
    refusedBy(['docs/spec.md'], /watch_also entry docs\/spec\.md is inside or contains watch_path docs/);
    refusedBy(['legal'], /watch_also entry legal is inside or contains watch_path legal\/docs/, (lock) => {
      lock.watch_path = 'legal/docs';
      for (const file of lock.files) file.source_path = `legal/${file.source_path}`;
    });
    refusedBy(['legal', 'legal/LICENSE'], /watch_also entry legal\/LICENSE overlaps legal/);

    const refused = ['../LICENSE', 'x/../LICENSE', '/LICENSE', 'C:/LICENSE', 'legal\\LICENSE', 'a//LICENSE', 'legal/', './LICENSE', '.', '',
      7, null, ['LICENSE'], 'LIC`ENSE', 'LIC ENSE', `LIC${String.fromCodePoint(0x200b)}ENSE`, `LIC${String.fromCodePoint(0x0415)}NSE`, 'LICENSE\nx'];
    for (const bad of refused) refusedBy([bad], /watch_also/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

// The notifier reads watch_path and watch_also through one default-deny reader before any request.
// Every hostile input shape must be refused as a watch_also entry, except the plain words a real
// upstream file may be named (a number, a boolean word, a capitalised name).
test('the watch_also reader refuses every hostile input shape', () => {
  const { sourceLockWatchTargets } = require(auditScript);
  const { shapes, expectDefaultDeny } = require('./support/hostile-inputs.cjs');
  const lockWith = (entry) => ({
    source_repo: 'example-owner/example-repo', source_ref: 'main', source_commit: 'a'.repeat(40),
    source_lifecycle: 'active', source_role: 'third_party_attribution_source',
    source_update_policy: 'manual_review_required', public_attribution_required: true,
    watch_path: 'plugins/example', watch_also: [entry], files: []
  });
  const accepts = (text) => {
    try {
      sourceLockWatchTargets(lockWith(text), 'lock.json');
      return true;
    } catch {
      return false;
    }
  };
  assert.equal(accepts('LICENSE'), true);
  assert.deepEqual(sourceLockWatchTargets(lockWith('NOTICE.md'), 'lock.json'), { watchPath: 'plugins/example', watchAlso: ['NOTICE.md'] });
  expectDefaultDeny(assert, accepts, shapes, { allow: ['name-yaml-number', 'name-yaml-boolean', 'name-letter-case'] });
});
