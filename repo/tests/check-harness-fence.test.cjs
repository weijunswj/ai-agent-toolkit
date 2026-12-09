'use strict';

// The harness fence keeps harness code out of generic files (OOP design playbook, "Harness fence").
// These tests run it on small in-memory repositories (fakes of the same file lister and reader the
// real repository uses), on throwaway git repositories for the base and the command line, and on the
// real repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { CONTRACT, SCHEMA, FenceContract, HarnessFence, HookScope, fenceFor, main } = require('../scripts/check-harness-fence.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'repo', 'scripts', 'check-harness-fence.cjs');
const SCOPE_FILE = 'repo/contracts/hooks/hook-scope.json';
const realJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8'));
const REAL = realJson(CONTRACT);

// The real model id pattern and skip globs, with lists a test fills in.
const contractData = (over = {}) => ({ schema: SCHEMA, model_id_pattern: REAL.model_id_pattern, skip: REAL.skip, not_harness: [], allowlist: [], ...over });
const scopeData = (over = {}) => ({
  vocabulary: { harness_names: ['claude', 'claude-code', 'codex', 'opencode', 'antigravity'] },
  hooks: [
    { harness: 'claude', script: 'repo/scripts/one-host-hook.cjs' },
    { harness: 'claude', script: 'repo/scripts/both-hosts-hook.cjs' },
    { harness: 'codex', script: 'repo/scripts/both-hosts-hook.cjs' },
    { harness: 'claude', script: 'repo/scripts/shared-entry.cjs' },
  ],
  known_open: [{ id: 'two-harnesses:repo/scripts/shared-entry.cjs', owner: '#1' }],
  ...over,
});
// A repository in memory: the same list() and read() the real one gives.
const memory = files => ({ list: () => Object.keys(files), read: rel => (rel in files ? files[rel] : null) });
const fence = (files, { contract = contractData(), scope = scopeData(), base = null } = {}) =>
  new HarnessFence({ files: memory(files), reader: memory(files), contract: new FenceContract(contract), scope: new HookScope(scope), base });
const baseOf = (contract, files = {}) => ({ commit: 'b'.repeat(40), contract: contract === null ? null : new FenceContract(contract), read: rel => (rel in files ? files[rel] : null) });
const entry = (rel, count, over = {}) => ({ path: rel, count, reason: 'host code today', owner: '#1678 test', ...over });
const GENERIC = 'repo/scripts/generic.cjs';

test('a generic file that names a harness in code fails, naming the file, line and term', () => {
  const cases = [
    ["const host = 'codex';", 'codex'],
    ['const flag = process.env.CLAUDE_CODE_REMOTE;', 'claude'],
    ["const launch = require('./claude-process-launch.cjs');", 'claude'],
    ['const isHost = /codex/i.test(name);', 'codex'],
    ['const claudeHome = home();', 'claude'],
    ["const dir = '.claude-plugin/hooks';", 'claude'],
    ['const text = `run ${x} in OpenCode`;', 'opencode'],
    ["if (host === 'antigravity') copy();", 'antigravity'],
    ['const map = { codex: 1 };', 'codex'],
  ];
  for (const [line, term] of cases) {
    const { errors } = fence({ ...skipTargets(), [GENERIC]: `'use strict';\n\n${line}\n` }).check();
    assert.equal(errors.length, 1, line);
    assert.match(errors[0], new RegExp(`^repo/scripts/generic\\.cjs:3: ${term} in "`), line);
  }
});

test('a hit inside a long template names the line the name is on', () => {
  const { errors } = fence({ ...skipTargets(), [GENERIC]: 'const t = `first\nsecond\nthird .codex/ here`;\n' }).check();
  assert.match(errors[0], /^repo\/scripts\/generic\.cjs:3: codex in "/);
});

test('comments, model ids, adapters, tests, third-party code and data exceptions pass', () => {
  const clean = [
    [GENERIC, "// claude and codex in a comment\n/* opencode */\nconst x = 1;\n"],
    [GENERIC, "const model = 'claude-opus-5-5';\nconst other = 'claude-sonnet-5-5[1m]';\n"],
    ['repo/scripts/setup-core-claude.cjs', "const host = 'claude';\n"],
    ['.codex-plugin/scripts/start.cjs', "const host = 'codex';\n"],
    ['repo/scripts/one-host-hook.cjs', "const host = 'claude';\n"],
    ['repo/tests/generic.test.cjs', "const host = 'codex';\n"],
    ['skills/x/tests/helper.cjs', "const host = 'codex';\n"],
    ['repo/contracts/third-party/pkg/index.js', "const host = 'codex';\n"],
    ['repo/docs/notes.md', 'claude and codex\n'],
    ['repo/scripts/run.ps1', "# codex in a comment\n<# claude\n block #>\n$x = 1 # codex\n"],
  ];
  for (const [rel, text] of clean) {
    // Every skip glob must match some file, so each case carries one file per glob.
    const files = { 'repo/tests/a.test.cjs': '', 'skills/s/tests/a.cjs': '', 'repo/contracts/third-party/a.js': '', 'skills/frontend-art-direction/tools/a.py': '', [rel]: text };
    assert.deepEqual(fence(files).check().errors, [], `${rel}: ${text}`);
  }
  const data = { [GENERIC]: "const repo = 'weijunswj/codex-n8n-local-setup';\n" };
  const notHarness = [{ path: GENERIC, term: 'weijunswj/codex-n8n-local-setup', reason: 'a repository name' }];
  assert.deepEqual(fence({ ...skipTargets(), ...data }, { contract: contractData({ not_harness: notHarness }) }).check().errors, []);
});

function skipTargets() {
  return { 'repo/tests/a.test.cjs': '', 'skills/s/tests/a.cjs': '', 'repo/contracts/third-party/a.js': '', 'skills/frontend-art-direction/tools/a.py': '' };
}

test('a script hook scope lists under two harnesses, or names as shared, is fenced', () => {
  for (const rel of ['repo/scripts/both-hosts-hook.cjs', 'repo/scripts/shared-entry.cjs']) {
    const { errors } = fence({ ...skipTargets(), [rel]: "const host = 'codex';\n" }).check();
    assert.equal(errors.length, 1, rel);
    assert.ok(errors[0].startsWith(`${rel}:1: codex in `), errors[0]);
  }
});

test('line-read scripts count code lines and drop # comments', () => {
  const { errors } = fence({ ...skipTargets(), 'repo/scripts/run.ps1': "$a = 1\n$p = Join-Path $root '.codex-plugin' # codex\n", 'repo/scripts/run.sh': '#!/bin/sh\necho "#not a comment claude"\n' }).check();
  assert.deepEqual(errors.map(e => e.split(' in ')[0]), ['repo/scripts/run.ps1:2: codex', 'repo/scripts/run.sh:2: claude']);
});

test('a line inside a multi-line string is text, so a # there counts; real comments around it still do not', () => {
  const files = {
    'repo/scripts/run.ps1': [
      "$a = @'", '# codex here', "'@", '# claude comment',
      '$b = @"', '  #opencode', '"@ # codex after the end',
      '$c = "@"', '# claude: "@" in quotes opens nothing',
    ].join('\n'),
    'repo/scripts/run.sh': [
      "cat <<'EOF'", '#claude', 'EOF', '# codex comment',
      'cat <<-END', '\t# opencode', '\tEND', 'echo done # claude',
      'echo $((1<<2)) "<<EOF"', '# codex: no word or quoted, so no body', 'cat <<<"x" # claude: a here-string is one line',
    ].join('\n'),
    'repo/scripts/tool.py': ['x = """', '# codex', '"""  # claude after the end', 'y = 1 # opencode', "z = '''one line''' # claude"].join('\n'),
  };
  const { errors } = fence({ ...skipTargets(), ...files }).check();
  assert.deepEqual(errors.map(e => e.split(' in ')[0]), [
    'repo/scripts/run.ps1:2: codex', 'repo/scripts/run.ps1:6: opencode',
    'repo/scripts/run.sh:2: claude', 'repo/scripts/run.sh:6: opencode',
    'repo/scripts/tool.py:2: codex',
  ]);
});

test('an allowlisted file passes at its count, fails above it naming the new line, and asks to lower or remove the entry', () => {
  const before = "const a = 'claude';\nconst b = 'codex';\n";
  const contract = contractData({ allowlist: [entry(GENERIC, 2)] });
  const base = baseOf(contract, { [GENERIC]: before });
  const run = text => fence({ ...skipTargets(), [GENERIC]: text }, { contract, base }).check().errors;
  assert.deepEqual(run(before), []);
  // A Windows checkout (CRLF) reads the same as the LF blob at the base.
  const template = "const a = `x\n'claude'`;\nconst b = 'codex';\n";
  const crlf = fence({ ...skipTargets(), [GENERIC]: `${template.replace(/\n/g, '\r\n')}const c = 'codex';\r\n` }, { contract, base: baseOf(contract, { [GENERIC]: template }) }).check().errors;
  assert.deepEqual(crlf.slice(1), ["repo/scripts/generic.cjs:4: codex in \"codex\": new since the base"]);
  const grown = run(`const a = 'claude';\nconst c = process.env.CODEX_HOME;\nconst b = 'codex';\n`);
  assert.equal(grown.length, 2);
  assert.match(grown[0], /generic\.cjs holds 3 harness terms and its allowlist entry allows 2; the count only goes down/);
  assert.match(grown[1], /^repo\/scripts\/generic\.cjs:2: codex in "CODEX_HOME": new since the base$/);
  assert.deepEqual(run("const a = 'claude';\n"), ['repo/scripts/generic.cjs now holds 1 harness term: lower its allowlist count to 1']);
  assert.deepEqual(run('const a = 1;\n'), ['allowlist entry repo/scripts/generic.cjs: the file holds no harness terms now, so remove its entry']);
});

test('an allowlist entry for a file the fence no longer needs is refused', () => {
  const run = (files, allowlist) => fence({ ...skipTargets(), ...files }, { contract: contractData({ allowlist }) }).check().errors;
  assert.deepEqual(run({}, [entry('repo/scripts/gone.cjs', 1)]), ['allowlist entry repo/scripts/gone.cjs: the file no longer exists, so remove its entry']);
  assert.match(run({ 'repo/scripts/toolkit-codex-x.cjs': "x = 'codex';\n" }, [entry('repo/scripts/toolkit-codex-x.cjs', 1)])[0], /the fence no longer reads it \(its path names a harness\), so remove its entry/);
  assert.match(run({ 'repo/scripts/one-host-hook.cjs': "x = 'claude';\n" }, [entry('repo/scripts/one-host-hook.cjs', 1)])[0], /hook scope file lists it under claude only\), so remove its entry/);
});

test('the contract refuses entries without a reason or owner, bad counts, duplicates and stale exceptions', () => {
  const run = over => fence({ ...skipTargets(), [GENERIC]: "x = 'codex';\n" }, { contract: contractData(over) }).check().errors;
  assert.match(run({ allowlist: [entry(GENERIC, 1, { reason: '' })] })[0], /allowlist entry repo\/scripts\/generic\.cjs needs a path, a reason and an owner/);
  assert.match(run({ allowlist: [entry(GENERIC, 1, { owner: 'later' })] })[0], /owner naming the issue/);
  assert.match(run({ allowlist: [entry(GENERIC, 0)] })[0], /needs a count of 1 or more/);
  assert.match(run({ allowlist: [entry(GENERIC, 1), entry(GENERIC, 1)] })[0], /is listed twice/);
  assert.match(run({ not_harness: [{ path: GENERIC, term: 'codex' }] })[0], /every not_harness item needs a path, a term and a reason/);
  assert.match(run({ schema: 'other' })[0], /needs "schema"/);
  assert.match(run({ skip: [...REAL.skip, { glob: 'nowhere/**', reason: 'x' }] }).at(-1), /skip glob nowhere\/\*\* matches no tracked file/);
  const stale = run({ allowlist: [entry(GENERIC, 1)], not_harness: [{ path: GENERIC, term: 'weijunswj/codex-old', reason: 'a name' }] });
  assert.deepEqual(stale, ['not_harness repo/scripts/generic.cjs "weijunswj/codex-old" is no longer found: remove it']);
});

test('the allowlist only shrinks against the base: no new entry, no higher count, moves stay within the base count', () => {
  const files = { ...skipTargets(), [GENERIC]: "a = 'claude';\nb = 'codex';\n", 'repo/scripts/split.cjs': "c = 'codex';\n" };
  const was = contractData({ allowlist: [entry(GENERIC, 2)] });
  const run = (allowlist, base = baseOf(was, { [GENERIC]: files[GENERIC] })) => fence(files, { contract: contractData({ allowlist }), base }).check();
  assert.deepEqual(run([entry(GENERIC, 2), entry('repo/scripts/split.cjs', 1)]).errors, ['allowlist entry repo/scripts/split.cjs is new since the base: the list only shrinks, so put the harness code in its adapter']);
  const raised = baseOf(contractData({ allowlist: [entry(GENERIC, 1)] }), { [GENERIC]: files[GENERIC] });
  assert.match(run([entry(GENERIC, 2), entry('repo/scripts/split.cjs', 1, { from: GENERIC })], raised).errors.join('\n'), /rose from 1 to 2 since the base/);
  // A split that moves one term out of a three-term file stays within the base count.
  const three = baseOf(contractData({ allowlist: [entry(GENERIC, 3)] }), {});
  assert.deepEqual(run([entry(GENERIC, 2), entry('repo/scripts/split.cjs', 1, { from: GENERIC })], three).errors, []);
  assert.match(run([entry(GENERIC, 2), entry('repo/scripts/split.cjs', 1, { from: GENERIC })]).errors[0], /moved from repo\/scripts\/generic\.cjs \(repo\/scripts\/split\.cjs\) total 3, above its base count 2: a move never grows the allowance/);
  assert.match(run([entry(GENERIC, 2), entry('repo/scripts/split.cjs', 1, { from: 'repo/scripts/other.cjs' })]).errors[0], /moves from repo\/scripts\/other\.cjs, which has no entry at the base/);
  assert.deepEqual(run([entry(GENERIC, 2), entry('repo/scripts/split.cjs', 1)], baseOf(null)).notes, ['no repo/contracts/harness-fence.json at the base, so the only-goes-down check starts once it lands']);
  const noted = fence({ ...files, 'repo/scripts/split.cjs': "c = 'weijunswj/codex-x';\n" }, { contract: contractData({ allowlist: [entry(GENERIC, 2)], not_harness: [{ path: 'repo/scripts/split.cjs', term: 'weijunswj/codex-x', reason: 'a name' }] }), base: baseOf(was) }).check();
  assert.deepEqual(noted.errors, []);
  assert.match(noted.notes[0], /not_harness repo\/scripts\/split\.cjs "weijunswj\/codex-x" is new since the base: the reviewer checks it/);
});

test('the fence settings only narrow: a skip glob, model id pattern or not_harness term that stops counting a base hit fails', () => {
  const before = "a = 'claude';\nb = 'codex';\n";
  const was = contractData({ allowlist: [entry(GENERIC, 2)] });
  const base = baseOf(was, { [GENERIC]: before });
  const run = (over, text = before, extra = {}) => fence({ ...skipTargets(), [GENERIC]: text, ...extra }, { contract: contractData(over), base }).check();
  // A skip glob over the file, its entry dropped (the fence then calls the entry unneeded) and new
  // harness code added: the base list counted the file's two old terms, so it fails.
  const skipped = run({ skip: [...REAL.skip, { glob: GENERIC, reason: 'mine' }] }, `${before}c = 'opencode';\n`);
  assert.match(skipped.errors.join('\n'), /repo\/scripts\/generic\.cjs: 2 harness terms the base list counts are not counted now \(skip glob repo\/scripts\/generic\.cjs\)/);
  assert.match(skipped.errors.join('\n'), /^repo\/scripts\/generic\.cjs:1: claude in "claude": counted at the base, not now \(skip glob repo\/scripts\/generic\.cjs\)$/m);
  // A model id pattern wide enough to eat every name turns the whole fence off.
  const widened = run({ model_id_pattern: '(?:claude|codex|opencode|antigravity)[a-z0-9_.-]*' });
  assert.match(widened.errors.join('\n'), /generic\.cjs: 2 harness terms the base list counts are not counted now \(the model_id_pattern\)/);
  // A not_harness term naming plain harness code the base counted.
  const exempt = run({ allowlist: [entry(GENERIC, 1)], not_harness: [{ path: GENERIC, term: 'codex', reason: 'data' }] });
  assert.match(exempt.errors.join('\n'), /^repo\/scripts\/generic\.cjs:2: codex in "codex": counted at the base, not now \(not_harness "codex"\)$/m);
  // New text or a new file the new settings cover gets a note for the reviewer, not a failure.
  const fresh = run({ allowlist: [entry(GENERIC, 2)], not_harness: [{ path: GENERIC, term: 'weijunswj/codex-x', reason: 'a name' }] }, `${before}c = 'weijunswj/codex-x';\n`);
  assert.deepEqual(fresh.errors, []);
  assert.ok(fresh.notes.some(note => /^repo\/scripts\/generic\.cjs: 1 new harness term not counted \(not_harness "weijunswj\/codex-x"\)/.test(note)), fresh.notes.join('\n'));
  const newFile = run({ allowlist: [entry(GENERIC, 2)], skip: [...REAL.skip, { glob: 'repo/vendor/**', reason: 'vendored' }] }, before, { 'repo/vendor/x.cjs': "x = 'codex';\n" });
  assert.deepEqual(newFile.errors, []);
  assert.ok(newFile.notes.some(note => /skip glob repo\/vendor\/\*\* is new since the base/.test(note)), newFile.notes.join('\n'));
  // Old code edited to read as new (a string made a template) under a new skip glob still fails: no
  // more hits are new than the file gained over its base copy.
  const rewritten = run({ skip: [...REAL.skip, { glob: GENERIC, reason: 'mine' }] }, "a = `claude`;\nb = `codex`;\n");
  assert.match(rewritten.errors.join('\n'), /repo\/scripts\/generic\.cjs: 2 harness terms the base list counts are not counted now \(skip glob repo\/scripts\/generic\.cjs\)/);
  // A `from` move compares with the base file it names.
  const moved = 'repo/scripts/moved.cjs';
  const fromMove = fence({ ...skipTargets(), [moved]: before }, { contract: contractData({ allowlist: [entry(moved, 1, { from: GENERIC })], not_harness: [{ path: moved, term: 'codex', reason: 'data' }] }), base }).check();
  assert.match(fromMove.errors.join('\n'), /^repo\/scripts\/moved\.cjs:2: codex in "codex": counted at the base, not now \(not_harness "codex"\)$/m);
});

test('a generic file with harness code that moves into a skipped or unread path fails; into an adapter path it leaves a note', () => {
  const before = "a = 'claude';\n";
  const was = contractData({ allowlist: [entry(GENERIC, 1)] });
  const base = baseOf(was, { [GENERIC]: before, 'repo/scripts/plain.cjs': 'a = 1;\n' });
  const vendor = { glob: 'repo/vendor/**', reason: 'vendored' };
  const cases = [
    { to: 'repo/scripts/tests/generic.cjs', error: `${GENERIC} moved to repo/scripts/tests/generic.cjs, which the fence skips (skip glob **/tests/**): generic code is not a test or third-party code; keep it in a fenced path, or take the harness code out to its adapter in an earlier change, then move the file` },
    { to: 'repo/vendor/generic.cjs', over: { skip: [...REAL.skip, vendor] }, error: `${GENERIC} moved to repo/vendor/generic.cjs, which the fence skips (skip glob repo/vendor/**): generic code is not a test or third-party code; keep it in a fenced path, or take the harness code out to its adapter in an earlier change, then move the file` },
    { to: 'repo/scripts/generic.txt', error: `${GENERIC} moved to repo/scripts/generic.txt, which the fence does not read (not a script the fence reads): keep it a script the fence reads, or take the harness code out to its adapter in an earlier change, then move the file` },
    { to: 'repo/scripts/codex-generic.cjs', note: `${GENERIC} moved to repo/scripts/codex-generic.cjs, an adapter path (its path names a harness): the reviewer checks it holds only that harness's code` },
    { to: 'repo/scripts/one-host-hook.cjs', note: `${GENERIC} moved to repo/scripts/one-host-hook.cjs, an adapter path (the hook scope file lists it under claude only): the reviewer checks it holds only that harness's code` },
  ];
  for (const item of cases) {
    const files = { ...skipTargets(), [item.to]: before };
    const result = new HarnessFence({ files: memory(files), reader: memory(files), contract: new FenceContract(contractData(item.over)), scope: new HookScope(scopeData()), base, renames: [{ from: GENERIC, to: item.to }] }).check();
    if (item.error) assert.ok(result.errors.includes(item.error), `${item.to}:\n${result.errors.join('\n')}`);
    else {
      assert.deepEqual(result.errors, [], item.to);
      assert.ok(result.notes.includes(item.note), `${item.to}:\n${result.notes.join('\n')}`);
    }
  }
  // A file with no harness code at the base, or a move between generic paths, is not a finding.
  const plainFiles = { ...skipTargets(), 'repo/scripts/tests/plain.cjs': 'a = 1;\n', 'repo/scripts/moved.cjs': before };
  const plain = new HarnessFence({ files: memory(plainFiles), reader: memory(plainFiles), contract: new FenceContract(contractData({ allowlist: [entry('repo/scripts/moved.cjs', 1, { from: GENERIC })] })), scope: new HookScope(scopeData()), base, renames: [{ from: 'repo/scripts/plain.cjs', to: 'repo/scripts/tests/plain.cjs' }, { from: GENERIC, to: 'repo/scripts/moved.cjs' }] }).check();
  assert.deepEqual(plain.errors, []);
  assert.ok(!plain.notes.some(note => / moved to /.test(note)), plain.notes.join('\n'));
});

test('a file that held harness code at the base and is gone with no rename leaves a note for the reviewer', () => {
  // The move check sees only what git pairs as a rename: a copy, or a move rewritten past git's
  // similarity, reads as a delete plus an add. The delete is noted so the reviewer looks for the code.
  const split = 'repo/scripts/split.cjs';
  const was = contractData({ allowlist: [entry(GENERIC, 1), entry(split, 1)] });
  const base = baseOf(was, { [GENERIC]: "a = 'claude';\n", [split]: "a = 'codex';\n" });
  const files = { ...skipTargets(), 'repo/scripts/tests/copied.cjs': "a = 'claude';\n", 'repo/scripts/part.cjs': "a = 'codex';\n" };
  const head = contractData({ allowlist: [entry('repo/scripts/part.cjs', 1, { from: split })] });
  const result = new HarnessFence({ files: memory(files), reader: memory(files), contract: new FenceContract(head), scope: new HookScope(scopeData()), base, renames: [] }).check();
  assert.deepEqual(result.errors, []);
  assert.ok(result.notes.includes(`${GENERIC} held harness code at the base and is gone, with no move git pairs as a rename: the reviewer checks where that code went (a copy, or a move rewritten past git's rename similarity, is not seen)`), result.notes.join('\n'));
  // A split declared with `from` keeps its code in a fenced file, so it gets no note.
  assert.ok(!result.notes.some(note => note.startsWith(`${split} `)), result.notes.join('\n'));
});

// A throwaway git repository with the real scope file and a small contract.
function gitRepo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-fence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = args => {
    const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'fence@example.com']);
  git(['config', 'user.name', 'fence test']);
  git(['config', 'commit.gpgsign', 'false']);
  write(SCOPE_FILE, fs.readFileSync(path.join(ROOT, ...SCOPE_FILE.split('/')), 'utf8'));
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'base']);
  return { root, git, write, base: git(['rev-parse', 'HEAD']) };
}

test('the command line compares with DIFF_BASE, names the new line and exits 1; exit 0 when clear, 2 on bad input', t => {
  const contract = contractData({ skip: [{ glob: 'repo/tests/**', reason: 'tests' }], allowlist: [entry(GENERIC, 1)] });
  const repo = gitRepo(t, { [CONTRACT]: JSON.stringify(contract), [GENERIC]: "a = 'claude';\n", 'repo/tests/x.test.cjs': "x = 'codex';\n" });
  const run = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, '--root', repo.root, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, DIFF_BASE: repo.base, ...env } });
  const clear = run([]);
  assert.equal(clear.status, 0, clear.stdout + clear.stderr);
  assert.match(clear.stdout, /HARNESS FENCE: clear \(base [0-9a-f]{12}, 1 allowlisted\)/);
  repo.write(GENERIC, "a = 'claude';\nb = process.env.CODEX_HOME;\n");
  repo.write('repo/scripts/new.cjs', "// fine\nconst host = 'opencode';\n");
  repo.git(['add', '-A']);
  repo.git(['commit', '-q', '-m', 'head']);
  const found = run([]);
  assert.equal(found.status, 1, found.stdout + found.stderr);
  assert.match(found.stdout, /- repo\/scripts\/generic\.cjs:2: codex in "CODEX_HOME": new since the base/);
  assert.match(found.stdout, /- repo\/scripts\/new\.cjs:2: opencode in "opencode": a harness name in a generic file/);
  assert.match(found.stdout, /oop-design\.md, "Harness fence"/);
  assert.equal(run(['--bogus']).status, 2);
  const badBase = run([], { DIFF_BASE: 'f'.repeat(40) });
  assert.equal(badBase.status, 2);
  assert.match(badBase.stderr, /is not a commit in this checkout/);
  // A broken list file exits 2 with one line, from the check and from --inventory alike.
  repo.write(CONTRACT, JSON.stringify({ ...contract, allowlist: [entry(GENERIC, 0)] }));
  for (const args of [[], ['--inventory']]) {
    const broken = run(args);
    assert.equal(broken.status, 2, `${args}: ${broken.stdout}${broken.stderr}`);
    assert.match(broken.stderr, /^HARNESS FENCE: repo\/contracts\/harness-fence\.json: allowlist entry repo\/scripts\/generic\.cjs needs a count of 1 or more\n$/);
    assert.doesNotMatch(broken.stderr, /\n\s+at /);
  }
  repo.write(CONTRACT, '{ not json');
  const notJson = run([]);
  assert.equal(notJson.status, 2);
  assert.match(notJson.stderr, /^HARNESS FENCE: repo\/contracts\/harness-fence\.json: is not readable JSON \([^\n]+\)\n$/);
});

test('the command line finds moves with git: into a test folder fails naming both paths, into an adapter path leaves a note', t => {
  const contract = contractData({ skip: [{ glob: '**/tests/**', reason: 'tests' }], allowlist: [entry(GENERIC, 1)] });
  const body = "'use strict';\n\nconst a = 'claude';\nmodule.exports = { a };\n";
  const repo = gitRepo(t, { [CONTRACT]: JSON.stringify(contract), [GENERIC]: body, 'repo/tests/x.test.cjs': '' });
  const run = () => spawnSync(process.execPath, [SCRIPT, '--root', repo.root], { encoding: 'utf8', windowsHide: true, env: { ...process.env, DIFF_BASE: repo.base } });
  const move = to => {
    repo.git(['reset', '-q', '--hard', repo.base]);
    fs.mkdirSync(path.dirname(path.join(repo.root, to)), { recursive: true });
    repo.git(['mv', GENERIC, to]);
    repo.write(CONTRACT, JSON.stringify({ ...contract, allowlist: [] }));
    repo.git(['commit', '-q', '-am', `move to ${to}`]);
    return run();
  };
  const tested = move('repo/scripts/tests/generic.cjs');
  assert.equal(tested.status, 1, tested.stdout + tested.stderr);
  assert.match(tested.stdout, /- repo\/scripts\/generic\.cjs moved to repo\/scripts\/tests\/generic\.cjs, which the fence skips \(skip glob \*\*\/tests\/\*\*\)/);
  const adapter = move('repo/scripts/codex-generic.cjs');
  assert.equal(adapter.status, 0, adapter.stdout + adapter.stderr);
  assert.match(adapter.stdout, /^Note: repo\/scripts\/generic\.cjs moved to repo\/scripts\/codex-generic\.cjs, an adapter path/m);
});

test('the real repository passes at this head, and the inventory reproduces every allowlist count', () => {
  const real = fenceFor(ROOT);
  assert.deepEqual(real.check().errors, []);
  const counts = Object.fromEntries(real.inventory().map(row => [row.path, row.count]));
  assert.deepEqual(counts, Object.fromEntries(REAL.allowlist.map(item => [item.path, item.count])));
  for (const item of REAL.allowlist) assert.match(item.owner, /#\d+/, item.path);
});

test('main takes only --root and --inventory', () => {
  assert.equal(main(['--root']), 2);
  assert.equal(main(['--nope']), 2);
});
