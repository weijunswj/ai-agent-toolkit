'use strict';

// The codebase census and its ratchets (repo/scripts/toolkit-census.cjs): each measure on a small
// fixture tree, each ratchet failing on the change it exists to stop, the only-tightens check against
// the base's contract, the command line on a throwaway git repository, and the real contract on this
// tree.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const {
  CONTRACT, SCHEMA, Census, GitTree, RatchetCheck, RatchetContract, GrowthCheck, baseline, cyclesOf, descriptionGrowth, fileMeasures, idHits, main, modelIds,
} = require('../scripts/toolkit-census.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'repo', 'scripts', 'toolkit-census.cjs');
const REGISTRY = 'repo/contracts/registry.json';

// A registry-shaped model id source: two route models and an alias map. The ids are made up, so this
// file copies no real one.
const REGISTRY_TEXT = JSON.stringify({
  routes: [{ builder: { model: 'route-model-1.5', effort: 'high' } }, { reviewer: { model: 'review-model-2.0' } }],
  ladder: { aliases: { opus: 'family-model-1-0' } },
});

function contractData(overrides = {}) {
  return {
    schema: SCHEMA,
    file_size: { max_lines: 5, known_large: [], ...overrides.file_size },
    copied_model_ids: { sources: [REGISTRY], skip: [{ glob: 'CHANGELOG.md', reason: 'dated history' }], allowlist: [], ...overrides.copied_model_ids },
    require_cycles: { known: [], ...overrides.require_cycles },
  };
}

// A census over files held in memory.
function memoryCensus(files) {
  const map = new Map(Object.entries(files));
  const reader = { root: path.resolve(path.sep, 'census-fixture'), isFile: rel => map.has(rel) };
  return new Census({ files: [...map.keys()].sort(), read: rel => (map.has(rel) ? map.get(rel) : null), reader });
}

const BASE_FILES = Object.freeze({
  [REGISTRY]: REGISTRY_TEXT,
  'repo/scripts/a.cjs': "'use strict';\nconst b = require('./b.cjs');\nmodule.exports = { a: 1 };\n",
  'repo/scripts/b.cjs': "'use strict';\nmodule.exports = { b: 2 };\n",
  'CHANGELOG.md': '- 1.0: moved builders to route-model-1.5.\n',
});

function run(files, contract, base = null) {
  const parsed = RatchetContract.parse(JSON.stringify(contract));
  assert.deepEqual(parsed.errors, []);
  return new RatchetCheck({ census: memoryCensus(files), contract: parsed.data, base }).check();
}

function baseOf(contract) {
  return { commit: 'b'.repeat(40), contract: RatchetContract.parse(JSON.stringify(contract)) };
}

test('file measures count lines, top-level functions, classes and effects', () => {
  const text = [
    "'use strict';",
    "const { spawnSync } = require('node:child_process');",
    '// function commentedOut() {}',
    'function one() { return 1; }',
    'async function two() {}',
    'const three = (x) => x;',
    'class Owner {}',
    "fs.writeFileSync('x', process.env.HOME + process.env['PATH']);",
    'fetch(url);',
    '',
  ].join('\n');
  assert.deepEqual(fileMeasures('repo/scripts/x.cjs', text), {
    path: 'repo/scripts/x.cjs', lines: 9, bytes: Buffer.byteLength(text), functions: 3, classes: 1,
    child_process: true, file_writes: true, network: true, env_reads: 2,
  });
  assert.equal(fileMeasures('x.cjs', 'a\r\nb\r\n').lines, 2, 'CRLF counts the same lines');
  assert.deepEqual(fileMeasures('x.ps1', 'Write-Host 1\n'), { path: 'x.ps1', lines: 1, bytes: 13 });
});

test('model ids come from the registry files, and count only as whole tokens', () => {
  assert.deepEqual(modelIds([JSON.parse(REGISTRY_TEXT)]), ['family-model-1-0', 'review-model-2.0', 'route-model-1.5']);
  const ids = ['route-model-1.5', 'family-model-1-0'];
  const text = "route: 'route-model-1.5'\nnot route-model-1.55 or my-route-model-1.5 or route-model-1.5x\nmodel family-model-1-0, route-model-1.5.\n";
  assert.deepEqual(idHits(text, ids), [{ line: 1, id: 'route-model-1.5' }, { line: 3, id: 'family-model-1-0' }, { line: 3, id: 'route-model-1.5' }]);
});

test('require cycles: loops and self-requires are found, a chain is not', () => {
  const edges = new Map([['a', ['b']], ['b', ['c']], ['c', ['a']], ['d', ['d']], ['e', ['a']], ['f', []]]);
  assert.deepEqual(cyclesOf(edges), [['a', 'b', 'c'], ['d']]);
  assert.deepEqual(cyclesOf(new Map([['a', ['b']], ['b', []]])), []);
  // A require inside a function body still counts: it is the loop the split must not add.
  const census = memoryCensus({
    'repo/scripts/x.cjs': "const y = require('./y.cjs');\nmodule.exports = { x: 1 };\n",
    'repo/scripts/y.cjs': "function lazy() { return require('./x.cjs'); }\nmodule.exports = { lazy };\n",
  });
  assert.deepEqual(census.cycles(), [['repo/scripts/x.cjs', 'repo/scripts/y.cjs']]);
});

test('the base fixture passes every ratchet', () => {
  assert.deepEqual(run(BASE_FILES, contractData()), { errors: [], notes: ['no base commit, so the only-tightens check did not run'] });
});

test('file size: a new large file fails, a listed one fails over its ceiling and must leave the list once small', () => {
  const big = 'x\n'.repeat(8);
  const fresh = run({ ...BASE_FILES, 'repo/scripts/big.cjs': big }, contractData());
  assert.deepEqual(fresh.errors, ['file size: repo/scripts/big.cjs has 8 lines, over the 5-line limit; split it, or list it in known_large with a decision']);
  const listed = contractData({ file_size: { known_large: [{ path: 'repo/scripts/big.cjs', max_lines: 7 }] } });
  assert.match(run({ ...BASE_FILES, 'repo/scripts/big.cjs': big }, listed).errors[0], /has 8 lines, over its known_large ceiling 7/);
  assert.deepEqual(run({ ...BASE_FILES, 'repo/scripts/big.cjs': 'x\n'.repeat(6) }, listed).errors, []);
  assert.match(run({ ...BASE_FILES, 'repo/scripts/big.cjs': 'x\n' }, listed).errors[0], /within the 5-line limit; remove its known_large entry/);
  assert.match(run(BASE_FILES, listed).errors[0], /known_large repo\/scripts\/big\.cjs is not a tracked code file; remove its entry/);
});

test('copied model ids: a new copy fails naming the line, counts must match exactly, the registry and dated records are skipped', () => {
  const copy = "const route = 'route-model-1.5';\n";
  const fresh = run({ ...BASE_FILES, 'repo/tests/route.test.cjs': copy }, contractData());
  assert.deepEqual(fresh.errors, ['copied model id: repo/tests/route.test.cjs writes 1 model id (repo/tests/route.test.cjs:1 route-model-1.5); read it from the registry instead']);
  const listed = contractData({ copied_model_ids: { allowlist: [{ path: 'repo/tests/route.test.cjs', count: 1 }] } });
  assert.deepEqual(run({ ...BASE_FILES, 'repo/tests/route.test.cjs': copy }, listed).errors, []);
  assert.match(run({ ...BASE_FILES, 'repo/tests/route.test.cjs': `${copy}x('review-model-2.0');\n` }, listed).errors[0], /writes 2, above its allowlist count 1 \(repo\/tests\/route\.test\.cjs:1 route-model-1\.5, repo\/tests\/route\.test\.cjs:2 review-model-2\.0\)/);
  const twice = contractData({ copied_model_ids: { allowlist: [{ path: 'repo/tests/route.test.cjs', count: 2 }] } });
  assert.match(run({ ...BASE_FILES, 'repo/tests/route.test.cjs': copy }, twice).errors[0], /writes 1, below its allowlist count 2; lower the count to 1/);
  assert.match(run(BASE_FILES, listed).errors[0], /allowlist repo\/tests\/route\.test\.cjs writes none now; remove its entry/);
});

test('require cycles: a new loop and a grown loop fail, a known one passes, a smaller one asks for the update', () => {
  const loop = { ...BASE_FILES, 'repo/scripts/b.cjs': "'use strict';\nconst a = require('./a.cjs');\nmodule.exports = { b: 2 };\n" };
  assert.match(run(loop, contractData()).errors[0], /^require cycle: repo\/scripts\/a\.cjs \| repo\/scripts\/b\.cjs is new; pass the dependency in/);
  const known = contractData({ require_cycles: { known: [{ files: ['repo/scripts/a.cjs', 'repo/scripts/b.cjs'] }] } });
  assert.deepEqual(run(loop, known).errors, []);
  const grown = { ...loop, 'repo/scripts/b.cjs': "require('./c.cjs');\nmodule.exports = {};\n", 'repo/scripts/c.cjs': "require('./a.cjs');\n" };
  assert.match(run(grown, known).errors[0], /grew from its known entry by repo\/scripts\/c\.cjs/);
  const three = contractData({ require_cycles: { known: [{ files: ['repo/scripts/a.cjs', 'repo/scripts/b.cjs', 'repo/scripts/c.cjs'] }] } });
  assert.match(run(loop, three).errors[0], /is smaller than its known entry/);
  assert.match(run(BASE_FILES, known).errors[0], /known repo\/scripts\/a\.cjs \| repo\/scripts\/b\.cjs no longer exists; remove its entry/);
});

test('only tightens: a rise or a new entry needs a decision record new since the base; lowering needs none', () => {
  const big = { ...BASE_FILES, 'repo/scripts/big.cjs': 'x\n'.repeat(8) };
  const before = contractData({ file_size: { known_large: [{ path: 'repo/scripts/big.cjs', max_lines: 8, decision: 'INT-TK421-1' }] } });
  const base = baseOf(before);
  const raised = contractData({ file_size: { known_large: [{ path: 'repo/scripts/big.cjs', max_lines: 9, decision: 'INT-TK421-1' }] } });
  assert.deepEqual(run(big, raised, base).errors, ['only tightens: known_large repo/scripts/big.cjs rose from 8 to 9 since the base; it needs a decision record it did not have there']);
  const decided = contractData({ file_size: { known_large: [{ path: 'repo/scripts/big.cjs', max_lines: 9, decision: 'INT-TK421-2' }] } });
  const ok = run(big, decided, base);
  assert.deepEqual(ok.errors, []);
  assert.ok(ok.notes.includes('known_large repo/scripts/big.cjs rose from 8 to 9 under INT-TK421-2: the reviewer checks the record'), ok.notes.join('\n'));
  // A new entry with no decision fails; the same with one passes with a note for the reviewer.
  const copy = { ...big, 'repo/tests/r.test.cjs': "'route-model-1.5'\n" };
  const newEntry = contractData({ ...before, copied_model_ids: { allowlist: [{ path: 'repo/tests/r.test.cjs', count: 1 }] } });
  assert.deepEqual(run(copy, newEntry, base).errors, ['only tightens: copied model id allowlist repo/tests/r.test.cjs is new since the base; it needs a decision record']);
  // The line limit rises only with a decision.
  const limit = contractData({ ...before, file_size: { max_lines: 6, known_large: before.file_size.known_large } });
  assert.match(run(big, limit, base).errors[0], /file_size max_lines rose from 5 to 6 since the base/);
  // A new known cycle needs a decision; one inside a base entry (a loop that shrank) does not.
  const loop = { ...big, 'repo/scripts/b.cjs': "require('./a.cjs');\n" };
  const cycle = contractData({ ...before, require_cycles: { known: [{ files: ['repo/scripts/a.cjs', 'repo/scripts/b.cjs'] }] } });
  assert.match(run(loop, cycle, base).errors[0], /known cycle repo\/scripts\/a\.cjs \| repo\/scripts\/b\.cjs is new since the base; it needs a decision record/);
  assert.deepEqual(run(loop, cycle, baseOf(cycle)).errors, []);
  // A new skip glob or a dropped registry file stops counting copies, so it needs a decision too.
  const skipped = contractData({ ...before, copied_model_ids: { skip: [...before.copied_model_ids.skip, { glob: 'repo/tests/**', reason: 'tests' }] } });
  assert.deepEqual(run(big, skipped, base).errors, ['only tightens: copied_model_ids skip repo/tests/** is new since the base, which changes what is counted; it needs a decision record']);
  const noSource = contractData({ ...before, copied_model_ids: { sources: [], decision: 'INT-TK421-4' } });
  const sourceNote = run(big, noSource, base);
  assert.deepEqual(sourceNote.errors, []);
  assert.ok(sourceNote.notes.includes(`copied_model_ids source ${REGISTRY} was dropped under INT-TK421-4: the reviewer checks it holds dated records or a registry only`), sourceNote.notes.join('\n'));
  // Lowering and removing never need one.
  const lowered = contractData({ file_size: { known_large: [{ path: 'repo/scripts/big.cjs', max_lines: 8 }] } });
  assert.deepEqual(run(big, lowered, base).errors, []);
  assert.deepEqual(run(big, before, { ...base, contract: null }).notes, [`no ${CONTRACT} at the base, so the only-tightens check starts once it lands`]);
});

test('only tightens: a raised allowlist count, a new known_large entry and a new registry source each need a decision', () => {
  // A raised allowlist count: the file now copies two ids where the base allowed one.
  const one = { ...BASE_FILES, 'repo/tests/r.test.cjs': "'route-model-1.5'\n" };
  const two = { ...BASE_FILES, 'repo/tests/r.test.cjs': "'route-model-1.5'\n'review-model-2.0'\n" };
  const allowOne = contractData({ copied_model_ids: { allowlist: [{ path: 'repo/tests/r.test.cjs', count: 1, decision: 'INT-TK421-1' }] } });
  const allowTwo = contractData({ copied_model_ids: { allowlist: [{ path: 'repo/tests/r.test.cjs', count: 2, decision: 'INT-TK421-1' }] } });
  assert.deepEqual(run(two, allowTwo, baseOf(allowOne)).errors, ['only tightens: copied model id allowlist repo/tests/r.test.cjs rose from 1 to 2 since the base; it needs a decision record it did not have there']);
  // A new known_large entry: a file grew past the limit and was listed instead of split.
  const big = { ...BASE_FILES, 'repo/scripts/big.cjs': 'x\n'.repeat(8) };
  const listed = contractData({ file_size: { known_large: [{ path: 'repo/scripts/big.cjs', max_lines: 8 }] } });
  assert.deepEqual(run(big, listed, baseOf(contractData())).errors, ['only tightens: known_large repo/scripts/big.cjs is new since the base; it needs a decision record']);
  // A new registry source turns its ids into registry ids, so it changes what is counted.
  const other = 'repo/contracts/other.json';
  const sourced = { ...BASE_FILES, [other]: JSON.stringify({ routes: [{ helper: { model: 'other-model-3.0' } }] }) };
  const added = contractData({ copied_model_ids: { sources: [REGISTRY, other] } });
  assert.deepEqual(run(sourced, added, baseOf(contractData())).errors, [`only tightens: copied_model_ids source ${other} is new since the base, which changes what is counted; it needs a decision record`]);
});

test('a base contract that still holds the removed startup_text budget reads, and its removal needs no decision (INT-TK421-1686)', () => {
  const old = { ...contractData(), startup_text: { max_bytes: 10, files: ['rules/global.md'], skills: 'skills/*/SKILL.md', decision: 'INT-TK421-1633' } };
  assert.deepEqual(RatchetContract.parse(JSON.stringify(old)).errors, []);
  assert.deepEqual(run(BASE_FILES, contractData(), baseOf(old)), { errors: [], notes: [] });
});

test('the contract reader refuses a malformed contract with one plain reason', () => {
  assert.match(RatchetContract.parse('{').errors[0], /is not JSON/);
  assert.match(RatchetContract.parse(JSON.stringify({ ...contractData(), schema: 'x' })).errors[0], /schema must be toolkit-census-ratchets\/v1/);
  const badDecision = contractData({ file_size: { known_large: [{ path: 'a.cjs', max_lines: 9, decision: 'owner said ok' }] } });
  assert.match(RatchetContract.parse(JSON.stringify(badDecision)).errors[0], /known_large a\.cjs decision must be a decision record id/);
  const zero = contractData({ copied_model_ids: { allowlist: [{ path: 'a.cjs', count: 0 }] } });
  assert.match(RatchetContract.parse(JSON.stringify(zero)).errors[0], /needs path and a count above zero/);
});

test('baseline prints a contract this tree passes, keeping decisions and never raising a ceiling', () => {
  const files = { ...BASE_FILES, 'repo/scripts/big.cjs': 'x\n'.repeat(8), 'repo/tests/r.test.cjs': "'route-model-1.5'\n" };
  const contract = contractData({ file_size: { known_large: [{ path: 'repo/scripts/big.cjs', max_lines: 8, decision: 'INT-TK421-3' }] } });
  const next = baseline(memoryCensus(files), contract);
  assert.deepEqual(next.file_size.known_large, [{ path: 'repo/scripts/big.cjs', max_lines: 8, decision: 'INT-TK421-3' }]);
  assert.deepEqual(next.copied_model_ids.allowlist, [{ path: 'repo/tests/r.test.cjs', count: 1 }]);
  assert.deepEqual(run(files, next).errors, []);
});

test('the dead-code list names code files and exports nobody else names, never a test file', () => {
  const dead = memoryCensus({
    'repo/scripts/used.cjs': "module.exports = Object.freeze({ shared, lonely });\n",
    'repo/scripts/orphan.cjs': "module.exports = { x };\n",
    'repo/scripts/caller.cjs': "require('./used.cjs').shared();\n",
    'repo/tests/used.test.cjs': "require('../scripts/caller.cjs');\n",
  }).deadCode();
  assert.deepEqual(dead.unnamed_files, ['repo/scripts/orphan.cjs']);
  assert.deepEqual(dead.unused_exports, ['repo/scripts/orphan.cjs: x', 'repo/scripts/used.cjs: lonely']);
});

// A throwaway git repository holding a small tree and contract.
function gitRepo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'census-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (args, env = {}) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'census@example.com']);
  git(['config', 'user.name', 'census test']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['config', 'core.autocrlf', 'false']);
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'base']);
  return { root, git, write, base: git(['rev-parse', 'HEAD']) };
}

test('the command line compares with DIFF_BASE: exit 0 clear, 1 on a finding, 2 on bad input', t => {
  const repo = gitRepo(t, { ...BASE_FILES, [CONTRACT]: JSON.stringify(contractData()) });
  const cli = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args, '--root', repo.root], { encoding: 'utf8', windowsHide: true, env: { ...process.env, DIFF_BASE: repo.base, ...env } });
  const clear = cli(['check']);
  assert.equal(clear.status, 0, clear.stdout + clear.stderr);
  assert.match(clear.stdout, /^CENSUS RATCHETS: clear \(base [0-9a-f]{12}\)\n$/);
  repo.write('repo/tests/route.test.cjs', "const m = 'route-model-1.5';\n");
  repo.write(CONTRACT, JSON.stringify(contractData({ file_size: { max_lines: 6 } })));
  repo.git(['add', '-A']);
  repo.git(['commit', '-q', '-m', 'head']);
  const found = cli(['check']);
  assert.equal(found.status, 1, found.stdout + found.stderr);
  assert.match(found.stdout, /- copied model id: repo\/tests\/route\.test\.cjs writes 1 model id \(repo\/tests\/route\.test\.cjs:1 route-model-1\.5\)/);
  assert.match(found.stdout, /- only tightens: file_size max_lines rose from 5 to 6 since the base/);
  assert.match(found.stdout, /toolkit-census\.cjs baseline` prints the lowered numbers/);
  const report = cli(['report']);
  assert.equal(report.status, 0, report.stderr);
  const measured = JSON.parse(report.stdout);
  assert.deepEqual(measured.copied_model_ids.files, [{ path: 'repo/tests/route.test.cjs', count: 1, lines: [1] }]);
  assert.equal(cli(['baseline']).status, 0);
  assert.equal(cli(['check', '--bogus']).status, 2);
  assert.equal(cli([]).status, 2);
  const badBase = cli(['check'], { DIFF_BASE: 'f'.repeat(40) });
  assert.equal(badBase.status, 2);
  assert.match(badBase.stderr, /^CENSUS: the base f{40} is not a commit in this checkout/);
  repo.write(CONTRACT, '{');
  const broken = cli(['check']);
  assert.equal(broken.status, 2);
  assert.match(broken.stderr, /^CENSUS: repo\/contracts\/census-ratchets\.json is not JSON \([^\n]+\)\n$/);
});

test('the real contract: this tree passes, and its registry sources hold model ids', () => {
  const tree = new GitTree(ROOT);
  const contract = RatchetContract.parse(fs.readFileSync(path.join(ROOT, CONTRACT), 'utf8'));
  assert.deepEqual(contract.errors, []);
  assert.deepEqual(new RatchetCheck({ census: tree.census(), contract: contract.data }).check().errors, []);
  for (const rel of contract.data.copied_model_ids.sources) assert.ok(modelIds([JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))]).length > 0, rel);
});

test('main takes one mode and --root', () => {
  const sink = { write() {} };
  assert.equal(main(['--root'], {}, sink, sink), 2);
  assert.equal(main(['check', 'report'], {}, sink, sink), 2);
});

// ---------------------------------------------------------------------------------------------
// The total: what one pull request adds in all, by the real contract's numbers and kinds.

const GROWTH = JSON.parse(fs.readFileSync(path.join(ROOT, CONTRACT), 'utf8')).growth;
const MOST = GROWTH.max_added_lines;
const day = n => new Date(Date.UTC(2026, 11, n, 9)).toISOString();
const LANDED = 10;
const code = (count, word = 'line') => Array.from({ length: count }, (_, at) => `${word}(${at});\n`).join('');
const FINDINGS = 'skills/github-program-reconciler/scripts/programme-findings.cjs';
const kinds = (...names) => `const KINDS = {\n${names.map(name => `  ${name}: { source: 'computer' },\n`).join('')}};\nclass Findings {}\n`;
const says = (...bullets) => `## WHY\n\nA chat could not look a decision up.\n\n## WHAT\n\n- One command answers.\n${bullets.map(bullet => `- ${bullet}\n`).join('')}\n## CHECKED\n\nTests.\n`;
const BUILT = '**Built on:** the decision history reader';

const HOST = { 'repo/tests/old.test.cjs': code(1000), 'repo/scripts/host.cjs': code(900, 'host'), [FINDINGS]: kinds('LANE_STUCK') };

// What a pull request that changes `files` (null deletes one, { from } moves one) is told, over a tree held in memory:
// its first commit is written on day `written`, it opens on day `opened` and `now` are the limits it leaves in the contract.
function told({ files, body = says(BUILT), written = LANDED + 5, opened = LANDED + 10, now = GROWTH, own = [{ sha: 'c'.repeat(40), parents: ['b'.repeat(40)], subject: 'work', written: Date.parse(day(written)) }] }) {
  const before = { ...BASE_FILES, ...HOST };
  const after = { ...before };
  const moved = new Map();
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) delete after[rel];
    else if (text.from) { after[rel] = before[text.from]; delete after[text.from]; moved.set(rel, text.from); } else after[rel] = text;
  }
  const from = new Set(moved.values());
  const tree = {
    changes: () => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(rel => before[rel] !== after[rel] && !from.has(rel)).map(rel => ({ was: moved.get(rel) ?? (rel in before ? rel : null), now: rel in after ? rel : null })),
    texts: (commit, paths) => paths.map(rel => (rel === null ? '' : (commit ? before : after)[rel])),
    own: () => own,
    landed: () => Date.parse(day(LANDED)),
  };
  const base = { commit: 'b'.repeat(40), contract: { errors: [], data: { growth: GROWTH } } };
  const { errors, notes } = GrowthCheck.of({ tree, census: memoryCensus(after), contract: { data: { growth: now } }, base, pull: { created: day(opened), body } }).check();
  return { code: errors.length ? 1 : 0, text: [...notes.map(note => `Note: ${note}`), ...errors.map(error => `- ${error}`), ...(errors.length ? [] : ['clear'])].join('\n') };
}

// A repository the limit landed in on 10 December, and what a pull request on it is told: `pull` changes files
// (null deletes one, { from } moves one) in one commit written on day `written`, and opens on day `opened`.
function growthRepo(t) {
  const repo = gitRepo(t, { ...BASE_FILES, ...HOST, [CONTRACT]: JSON.stringify(contractData({ file_size: { max_lines: 5000 } })) });
  repo.write(CONTRACT, JSON.stringify({ ...contractData({ file_size: { max_lines: 5000 } }), growth: GROWTH }));
  repo.git(['commit', '-q', '-am', 'the limit lands'], { GIT_COMMITTER_DATE: day(LANDED) });
  const tip = repo.git(['rev-parse', 'HEAD']);
  const commit = (message, files, written) => {
    for (const [rel, text] of Object.entries(files)) {
      if (text?.from) { fs.mkdirSync(path.dirname(path.join(repo.root, rel)), { recursive: true }); fs.renameSync(path.join(repo.root, text.from), path.join(repo.root, rel)); } else if (text === null) fs.rmSync(path.join(repo.root, rel));
      else repo.write(rel, text);
    }
    repo.git(['add', '-A']);
    repo.git(['commit', '-q', '--allow-empty', '-m', message], { GIT_AUTHOR_DATE: day(written), GIT_COMMITTER_DATE: day(written) });
    return repo.git(['rev-parse', 'HEAD']);
  };
  const check = ({ body = says(BUILT), opened = LANDED + 10, base = tip, event = 'pull_request', payload } = {}) => {
    const file = path.join(repo.root, '.git', 'event.json');
    fs.writeFileSync(file, payload ?? JSON.stringify({ pull_request: { created_at: day(opened), body } }));
    const [out, err] = [[], []];
    const code = main(['check', '--root', repo.root], { DIFF_BASE: base, GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: file }, { write: text => out.push(text) }, { write: text => err.push(text) });
    return { code, text: [...out, ...err].join('') };
  };
  const branch = (from = tip) => repo.git(['checkout', '-q', '--detach', from]);
  const pull = ({ files, written = LANDED + 5, ...rest }) => { branch(); commit('work', files, written); return check(rest); };
  return { ...repo, main: tip, branch, commit, check, pull };
}


// The files of real pull requests of the month the numbers come from, each with the lines it added.
const LOOKUP = Object.fromEntries(Object.entries({ copy: 137, finder: 229, index: 132, lines: 74, names: 83, 'prompt-hook': 110, records: 137, sources: 212 }).map(([part, count]) => [`repo/scripts/toolkit-lookup-${part}.cjs`, code(count, part.replace('-', ''))]));

// Red on main (7f8ce5d849), where the census held each file and never the total: PR 2157 passed with 1,114 lines in
// new files, none near the limit of its own.
test('a pull request over the limit fails, names what grew most, and passes with room or a reason', t => {
  const repo = growthRepo(t);
  const over = repo.pull({ files: LOOKUP, body: says(`${BUILT}; ${Object.keys(LOOKUP).map(rel => path.basename(rel)).join(', ')}: it reads one page`) });
  assert.equal(over.code, 1, over.text);
  assert.match(over.text, new RegExp(`- size: this pull request adds 1114 code lines, over the ${MOST} one may add; most in repo/scripts/toolkit-lookup-finder\\.cjs \\(\\+229\\), repo/scripts/toolkit-lookup-sources\\.cjs \\(\\+212\\), [^;]*, and it gives no reason\\. Build on what is there or take code out; else say why under WHAT, as "- \\*\\*Over the size limit:\\*\\* <the reason>"`));
  assert.doesNotMatch(over.text, /built on:|only goes down/, 'nothing else is asked');
  const cases = [
    ['exactly the limit', { files: { 'repo/scripts/host.cjs': code(900 + MOST, 'host') } }, 0, /^clear/],
    ['one more', { files: { 'repo/scripts/host.cjs': code(901 + MOST, 'host') } }, 1, new RegExp(`adds ${MOST + 1} code lines`)],
    ['code taken out earns room', { files: { 'repo/scripts/host.cjs': code(100, 'host'), 'repo/scripts/a.cjs': code(1100) } }, 0, /clear/],
    ['a reason its reviewer is asked to confirm', { files: { 'repo/scripts/host.cjs': code(2177, 'host') }, body: says(BUILT, '**Over the size limit:** the finder and its index only work together') }, 0, /Note: size: .* adds 1277 code lines.*Its reason: the finder and its index only work together\. It lands once the verdict says "Over the size limit: confirmed"/],
    ['a reason that gives none', { files: { 'repo/scripts/host.cjs': code(2177, 'host') }, body: says(BUILT, '**Over the size limit:** none') }, 1, /over the 300 one may add.*`none` says too little/],
    ['no reason in words', { files: { 'repo/scripts/host.cjs': code(2177, 'host') }, body: says(BUILT, '**Over the size limit:** nothing smaller worked, see above') }, 1, /over the 300 one may add.*opens with `nothing` and does not say why/],
    ['an empty reason', { files: { 'repo/scripts/host.cjs': code(2177, 'host') }, body: says(BUILT, '**Over the size limit:**') }, 1, /over the 300 one may add/],
    ['a reason only in a comment', { files: { 'repo/scripts/host.cjs': code(2177, 'host') }, body: `${says(BUILT)}\n<!--\n- **Over the size limit:** the finder and its index only work together\n-->\n` }, 1, /it gives no reason/],
    ['a reason nobody needs', { files: { 'repo/scripts/host.cjs': code(920, 'host') }, body: says(BUILT, '**Over the size limit:** the finder and its index only work together') }, 0, /adds 20 code lines, inside the 300 one may add, so take its "Over the size limit" bullet out/],
    ['tests are never held back', { files: { 'repo/tests/lookup.test.cjs': code(2000), 'repo/tests/support/world.cjs': code(500), 'skills/x/scripts/test_guard.py': code(400) }, body: says() }, 0, /clear/],
    // PR 1740: 2,144 lines on its page, 2,093 of them the installer's copies of a skill's own scripts.
    ['a copy the installer writes is counted at its source', { files: { '.github/scripts/personal-data-guard.cjs': code(1603), 'repo/scripts/host.cjs': code(951, 'host') } }, 0, /clear/],
    ['code moved from one file to another adds none', { files: { 'repo/lib/host.cjs': { from: 'repo/scripts/host.cjs' } }, body: says(`${BUILT}; host.cjs: it moved`) }, 0, /clear/],
    ['code moved under tests earns no room while code still loads it', { files: { 'repo/tests/support/host.cjs': { from: 'repo/scripts/host.cjs' }, 'repo/scripts/a.cjs': `require('../tests/support/host.cjs');\n${code(400)}` } }, 1, /adds 398 code lines/],
    ['new code under tests that code loads is code', { files: { 'repo/tests/support/engine.cjs': code(400), 'repo/scripts/b.cjs': "require('../tests/support/engine.cjs');\n" }, body: says(`${BUILT}; engine.cjs: it is new`) }, 1, /most in repo\/tests\/support\/engine\.cjs \(\+400\)/],
    ['a script in capitals', { files: { 'repo/scripts/Install.PS1': code(400) }, body: says(`${BUILT}; Install.PS1: it is new`) }, 1, /adds 400 code lines/],
  ];
  for (const [name, change, status, want] of cases) {
    const got = told(change);
    assert.equal(got.code, status, `${name}\n${got.text}`);
    assert.match(got.text, want, name);
  }
});

// Red when the description need not name what it grows from, or a new file, class or reminder kind goes unasked.
test('a description names the shared part it builds on, and why it could not hold each new file, class and reminder kind', () => {
  const small = { 'repo/scripts/host.cjs': code(910, 'host') };
  const fresh = { 'repo/scripts/lookup.cjs': 'class Finder {}\nconst Index = class {};\n', [FINDINGS]: kinds('LANE_STUCK', 'WORK_UNSAVED') };
  const cases = [
    ['no bullet', { files: small, body: says() }, 1, /- built on: .*does not name the shared part it grows from \(it has no such bullet\)/],
    ['a bullet that says nothing', { files: small, body: says('**Built on:** n/a') }, 1, /built on: .*`n\/a` says too little/],
    // The openings of PRs 2404 and 2401, and of the briefs.
    ['as PR 2404 writes it', { files: small, body: says('**Built on:** the last look at the disk from PR 2393') }, 0, /clear/],
    ['as PR 2401 writes it', { files: small, body: says('Built on the shared git runner, `ChatMemory`, `ageText` and the local bindings.') }, 0, /clear/],
    ['each new part named', { files: fresh, body: says(`${BUILT}. \`lookup.cjs\` with \`Finder\` and \`Index\` is new because no part reads two pages; \`WORK_UNSAVED\` because no kind reads git`) }, 0, /clear/],
    ['none of them named', { files: fresh }, 1, /could not hold the new file lookup\.cjs, the new class Finder, the new class Index, the new reminder kind WORK_UNSAVED: name each/],
    ['a longer name is another name', { files: fresh, body: says(`${BUILT}; my-lookup.cjs, FinderBase, Index, WORK_UNSAVED: new`) }, 1, /could not hold the new file lookup\.cjs, the new class Finder: name each/],
    ['a name outside the bullet', { files: fresh, body: `${says(BUILT)}\nlookup.cjs, Finder, Index and WORK_UNSAVED are new.\n` }, 1, /the new file lookup\.cjs/],
    ['two new files of one name', { files: { 'repo/scripts/x/run.cjs': 'x();\n', 'repo/scripts/y/run.cjs': 'y();\n' }, body: says(`${BUILT}; repo/scripts/x/run.cjs: new`) }, 1, /could not hold the new file y\/run\.cjs: name each/],
    ['a class that moved is not new', { files: { 'repo/scripts/a.cjs': 'class Findings {}\n', [FINDINGS]: kinds('LANE_STUCK').replace('class Findings {}\n', '') } }, 0, /clear/],
    ['a change that takes code out is asked nothing', { files: { 'repo/scripts/host.cjs': code(100, 'host') }, body: 'Takes the old host out.' }, 0, /clear/],
    // The bots of the month (81 pull requests, no code line among them) and a version bump alone.
    ['shard timings', { files: { '.github/toolkit-tests.json': '{"groups":[1]}\n' }, body: 'Refreshes the test shard timings from the last runs on main.' }, 0, /clear/],
    ['source watch', { files: { 'repo/source-watch/review-state.json': '{"cursor":"b"}\n' }, body: 'Moves the review cursor.' }, 0, /clear/],
    ['a programme file update', { files: { '.github/toolkit-programme.json': '{"schema":"v2"}\n' }, body: 'Brings the programme file up to date.' }, 0, /clear/],
    ['a version bump', { files: { 'repo/scripts/host.cjs': `const BRIDGE_VERSION = '3.355.0';\n${code(899, 'host')}`, 'CHANGELOG.md': '- 3.355.0\n' }, body: 'Version 3.355.0.' }, 0, /clear/],
  ];
  for (const [name, change, status, want] of cases) {
    const got = told(change);
    assert.equal(got.code, status, `${name}\n${got.text}`);
    assert.match(got.text, want, name);
  }
});

// The break list: each place that lets something through, takes two things as the same or says fine, with inputs that
// meet its condition as coded and must still be stopped. `first` says what the first build of this check answered;
// main (7f8ce5d849) let every one of them through, since it held no total.
test('break list: what the size and "Built on" checks let through is only what they should', () => {
  const host = extra => ({ 'repo/scripts/host.cjs': code(900 + extra, 'host') });
  const engine = rel => ({ [rel]: code(MOST + 9) });
  const named = (...names) => says(`${BUILT}; ${names.join(', ')}: no part reads two pages`);
  const size = /- size: this pull request adds \d+ code lines/;
  const loose = change => ({ ...GROWTH, decision: 'INT-TK421-9999', ...change });
  const table = [
    // Inside the limit: the lines it counts.
    ['inside', 'a language the count did not know', { files: engine('repo/scripts/engine.ts'), body: named('engine.ts') }, size, 'clear'],
    ['inside', 'a second file behind one just inside', { files: { ...host(290), 'repo/scripts/a.cjs': code(20) } }, size],
    ['inside', 'tests taken out earn no room', { files: { 'repo/tests/old.test.cjs': null, ...host(MOST + 1) } }, size],
    ['inside', 'a file cut to nothing beside the same lines in a new one', { files: { 'repo/scripts/host.cjs': '', 'repo/scripts/host2.cjs': code(1250) }, body: named('host2.cjs') }, size],
    // Left out of the count.
    ['left out', 'a script of its own among the installer\'s copies', { files: engine('.github/scripts/engine.cjs'), body: named('engine.cjs') }, size, 'clear'],
    ['left out', 'a script under tests that code starts', { files: { ...engine('repo/tests/support/engine.cjs'), 'repo/scripts/a.cjs': "const path = require('node:path');\nrequire('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'tests', 'support', 'engine.cjs')]);\n" }, body: named('engine.cjs') }, size, 'clear'],
    ['left out', 'a test file that code loads', { files: { ...engine('repo/scripts/engine.test.cjs'), 'repo/scripts/a.cjs': "require('./engine.test.cjs');\n" }, body: named('engine.test.cjs') }, size],
    ['left out', 'another\'s code that ours loads', { files: { ...engine('repo/third-party/engine.cjs'), 'repo/scripts/a.cjs': "require('../third-party/engine.cjs');\n" }, body: named('engine.cjs') }, size],
    ['left out', 'two steps through new files under tests', { files: { ...engine('repo/tests/support/engine.cjs'), 'repo/tests/support/x.cjs': "module.exports = require('./engine.cjs');\n", 'repo/scripts/a.cjs': "require('../tests/support/x.cjs');\n" }, body: named('x.cjs', 'engine.cjs') }, size, 'clear'],
    ['left out', 'three steps, two of them others\' code, in a loop', { files: { ...engine('repo/third-party/engine.cjs'), 'repo/third-party/y.cjs': "require('./x.cjs');\nrequire('./engine.cjs');\n", 'repo/third-party/x.cjs': "require('./y.cjs');\n", 'repo/scripts/a.cjs': "require('../third-party/x.cjs');\n" }, body: named('x.cjs', 'y.cjs', 'engine.cjs') }, size, 'clear'],
    ['left out', 'a new test file that code starts loads it', { files: { ...engine('repo/tests/support/engine.cjs'), 'repo/tests/run.test.cjs': "require('./support/engine.cjs');\n", 'repo/scripts/a.cjs': "const path = require('node:path');\nrequire('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'tests', 'run.test.cjs')]);\n" }, body: named('run.test.cjs', 'engine.cjs') }, size, 'clear'],
    ['left out', 'a second-step file nobody names', { files: { 'repo/tests/support/engine.cjs': code(9), 'repo/tests/support/x.cjs': "require('./engine.cjs');\n", 'repo/scripts/a.cjs': "require('../tests/support/x.cjs');\n" }, body: named('x.cjs') }, /the new file engine\.cjs/, 'clear'],
    // Its own limits: the base's hold it.
    ['its own limits', 'a higher number under a new decision', { files: host(3100), now: loose({ max_added_lines: 4000 }) }, /changes the limit itself[\s\S]*adds 3100 code lines, over the 300/, 'clear'],
    ['its own limits', 'a higher number, said nowhere', { files: host(9), now: loose({ max_added_lines: 4000 }) }, /changes the limit itself \(max_added_lines rose from 300 to 4000\), which counts from the next one on/, 'clear'],
    ['its own limits', 'its own file left out', { files: engine('repo/scripts/engine.cjs'), now: loose({ leave_out: [...GROWTH.leave_out, { glob: 'repo/scripts/engine*', reason: 'x' }] }), body: named('engine.cjs') }, /changes the limit itself \(leave_out repo\/scripts\/engine\* is new\)[\s\S]*adds 309 code lines/, 'clear'],
    ['its own limits', 'one of two changes said', { files: host(9), now: loose({ max_added_lines: 4000, grace_days: 90 }), body: says(BUILT, '**Over the size limit:** `max_added_lines`, which the owner raised') }, /itself \(grace_days rose from 7 to 90\)/, 'clear'],
    ['its own limits', 'a lower number, said nowhere', { files: host(9), now: loose({ max_added_lines: 100 }) }, /max_added_lines fell from 300 to 100/, 'clear'],
    ['its own limits', 'a left-out place dropped', { files: host(9), now: loose({ leave_out: GROWTH.leave_out.slice(1) }) }, /leave_out \*\*\/tests\/\*\* was dropped/, 'clear'],
    ['its own limits', 'the whole limit dropped', { files: host(3100), now: null }, /itself \(was dropped\)[\s\S]*adds 3100 code lines/, 'clear'],
    ['its own limits', 'a kind dropped, with a class of it', { files: { 'repo/scripts/a.cjs': 'class Reader {}\n' }, now: loose({ kinds: GROWTH.kinds.slice(1) }) }, /itself \(kind class[\s\S]*the new class Reader/, 'clear'],
    ['its own limits', 'on work older than the limit', { files: host(9), now: loose({ max_added_lines: 4000 }), written: LANDED - 1, opened: LANDED - 1 }, /changes the limit itself/, 'clear'],
    // A reason is given.
    ['reason', 'two words', { files: host(MOST + 1), body: says(BUILT, '**Over the size limit:** needed here') }, size],
    ['reason', 'a second bullet that denies the first', { files: host(MOST + 1), body: says(BUILT, '**Over the size limit:** none, see the next bullet') }, size],
    ['reason', 'a denial that points elsewhere', { files: host(MOST + 1), body: says(BUILT, '**Over the size limit:** no smaller split works; see the plan on the task page') }, size],
    ['reason', 'a denial alone', { files: host(MOST + 1), body: says(BUILT, '**Over the size limit:** no reason comes to mind here') }, size],
    ['reason', 'in a quote', { files: host(MOST + 1), body: `${says(BUILT)}\n> - **Over the size limit:** the finder and its index only work together\n` }, size],
    ['reason', 'in a code block', { files: host(MOST + 1), body: `${says(BUILT)}\n\`\`\`\n- **Over the size limit:** the finder and its index only work together\n\`\`\`\n` }, size],
    // Only told: the work is older than the limit.
    ['older', 'opened the day the limit landed', { files: host(MOST + 1), written: LANDED, opened: LANDED }, size],
    ['older', 'an old commit in a late pull request', { files: host(MOST + 1), written: LANDED - 9, opened: LANDED + 20 }, size],
    ['older', 'no commit of its own to date', { files: host(MOST + 1), own: [], opened: LANDED + 1 }, size],
    ['older', 'only a merge is old', { files: host(MOST + 1), own: [{ sha: 'd'.repeat(40), parents: ['b'.repeat(40), 'e'.repeat(40)], subject: 'Merge main', written: Date.parse(day(LANDED - 5)) }], opened: LANDED + 1 }, size],
    // Nothing is asked of a pull request that adds nothing.
    ['adds nothing', 'code out and a new file in', { files: { ...host(-800), 'repo/scripts/index.cjs': code(100) } }, /the new file index\.cjs/],
    ['adds nothing', 'a moved file with a new class', { files: { ...host(-10), 'repo/scripts/a.cjs': 'class Reader {}\n' } }, /the new class Reader/],
    ['adds nothing', 'a class exported as it is made', { files: { ...host(-10), 'repo/scripts/a.cjs': 'module.exports.Reader = class Reader {};\n' } }, /the new class Reader/, 'clear'],
    ['adds nothing', 'a new file under tests that code loads', { files: { ...host(-100), 'repo/tests/support/engine.cjs': code(9), 'repo/scripts/a.cjs': "require('../tests/support/engine.cjs');\n" } }, /the new file engine\.cjs/],
    // A name is in the bullet.
    ['named', 'inside a longer path', { files: { 'repo/scripts/index.cjs': code(9) }, body: named('old/index.cjs.bak') }, /the new file index\.cjs/],
    ['named', 'by another folder\'s path', { files: { 'repo/scripts/index.cjs': code(9) }, body: named('repo/lib/index.cjs') }, /the new file index\.cjs/],
    ['named', 'by an end two new files share', { files: { 'repo/scripts/x/run.cjs': 'x();\n', 'repo/scripts/y/run.cjs': 'y();\n' }, body: named('run.cjs') }, /the new file x\/run\.cjs, the new file y\/run\.cjs/],
    ['named', 'in other capitals', { files: { 'repo/scripts/a.cjs': 'class Reader {}\n' }, body: named('reader') }, /the new class Reader/],
    ['named', 'in a comment', { files: { 'repo/scripts/a.cjs': 'class Reader {}\n' }, body: named('<!-- Reader --> it') }, /the new class Reader/],
    ['named', 'in the other bullet', { files: { 'repo/scripts/a.cjs': 'class Reader {}\n' }, body: says(BUILT, '**Over the size limit:** Reader is long and cannot be cut') }, /the new class Reader/],
    // A class or kind is not new.
    ['not new', 'a second copy of a class in another file', { files: { 'repo/scripts/a.cjs': 'class Findings {}\n', [FINDINGS]: `${kinds('LANE_STUCK')}// more\n` } }, /the new class Findings/, 'clear'],
    ['not new', 'one class for another', { files: { [FINDINGS]: kinds('LANE_STUCK').replace('Findings', 'Notices') } }, /the new class Notices/],
    ['not new', 'one reminder kind for another', { files: { [FINDINGS]: kinds('LANE_LOST') } }, /the new reminder kind LANE_LOST/],
    ['not new', 'a class of a name an untouched file has', { files: { 'repo/scripts/a.cjs': 'class Findings {}\n' } }, /the new class Findings/],
  ];
  const wrong = table.map(([place, name, change, want]) => [place, name, told(change), want]).filter(([, , got, want]) => got.code !== 1 || !want.test(got.text)).map(([place, name, got]) => `${place}: ${name}: ${got.text}`);
  assert.deepEqual(wrong, []);
  // The other side: a true answer, or a change that is none of these, is not stopped.
  const index = { 'repo/scripts/index.cjs': code(9) };
  const honest = '**Built on:** no shared part does this yet';
  const fine = [
    ['a new file by its path', { files: index, body: named('`repo/scripts/index.cjs`') }],
    ['by the end of its path', { files: index, body: named('scripts/index.cjs') }],
    ['by its path from here', { files: index, body: named('./repo/scripts/index.cjs') }],
    ['in a link', { files: index, body: named('[index.cjs](https://github.com/o/r/blob/main/repo/scripts/index.cjs)') }],
    ['two files of one name, each by the end that tells them apart', { files: { 'repo/scripts/x/run.cjs': 'x();\n', 'repo/scripts/y/run.cjs': 'y();\n' }, body: named('x/run.cjs', 'y/run.cjs') }],
    ['no shared part, and why, after a semicolon', { files: index, body: says(`${honest}; index.cjs: it is the first reader of its kind`) }],
    ['no shared part, and why, after a full stop', { files: index, body: says(`${honest}. index.cjs is the first reader of its kind`) }],
    ['no shared part, and why, in brackets', { files: index, body: says(`${honest} (index.cjs is the first reader of its kind)`) }],
    ['no shared part, because', { files: index, body: says('**Built on:** nothing here because index.cjs is the first reader of its kind') }],
    ['no smaller split, and why', { files: host(MOST + 1), body: says(BUILT, '**Over the size limit:** no smaller split works: the finder and its index only work together') }],
    ['tests that load tests', { files: { 'repo/tests/a.test.cjs': "require('./support/a.cjs');\n", 'repo/tests/support/a.cjs': `require('./b.cjs');\n${code(500)}`, 'repo/tests/support/b.cjs': code(500) }, body: says() }],
    ['a changed limit that is said', { files: host(9), now: loose({ max_added_lines: 4000, leave_out: [...GROWTH.leave_out, { glob: '**/made/**', reason: 'x' }] }), body: says(BUILT, '**Over the size limit:** the owner raised `max_added_lines` and left out `**/made/**`') }],
    ['other words for why a place is left out', { files: host(9), now: loose({ why: 'x', leave_out: GROWTH.leave_out.map(item => ({ ...item, reason: 'other words' })) }) }],
  ];
  assert.deepEqual(fine.map(([name, change]) => [name, told(change)]).filter(([, got]) => got.code !== 0).map(([name, got]) => `${name}: ${got.text}`), []);
  // Its read failed: never an empty file, so never fewer lines.
  const tree = new GitTree(ROOT);
  assert.throws(() => tree.texts(null, ['repo/scripts/none.cjs']), /none\.cjs could not be read here, so its lines are not known/);
  assert.throws(() => tree.texts(tree.git(['rev-parse', 'HEAD']).stdout.trim(), ['repo/scripts/none.cjs']), /none\.cjs could not be read at/);
});

// Red when a pull request open as the limit lands is stopped by it (PRs 2401 and 2404), or when one opened long after
// passes on an old commit.
test('work open when the limit lands is only told, and the pull requests after it are held', t => {
  const repo = growthRepo(t);
  const files = { 'repo/scripts/host.cjs': code(1300, 'host') };
  const cases = [
    ['opened before', { written: LANDED - 1, opened: LANDED - 1 }, 0, /Note: size: .*400 code lines.*\[only told: it was opened before the limit landed\]/],
    ['opened before, pushed to after', { written: LANDED + 3, opened: LANDED - 1 }, 0, /only told: it was opened before/],
    ['begun before, opened within the grace', { written: LANDED - 1, opened: LANDED + GROWTH.grace_days - 1 }, 0, /only told: its work began before the limit landed/],
    ['begun before, opened after the grace', { written: LANDED - 1, opened: LANDED + GROWTH.grace_days }, 1, /- size: /],
    ['begun after', { written: LANDED + 1, opened: LANDED + 1 }, 1, /- size: /],
  ];
  const early = repo.pull({ files, body: says(), written: LANDED + 3, opened: LANDED - 1 });
  assert.equal(early.code, 0, early.text);
  assert.match(early.text, /only told: it was opened before the limit landed/);
  for (const [name, change, status, want] of cases) {
    const got = told({ files, body: says(), ...change });
    assert.equal(got.code, status, `${name}\n${got.text}`);
    assert.match(got.text, want, name);
    assert.match(got.text, /built on: /, `${name}: told of both`);
  }
  // Another number later does not start the time again.
  repo.branch();
  const lower = repo.commit('a lower limit', { [CONTRACT]: JSON.stringify({ ...contractData({ file_size: { max_lines: 5000 } }), growth: { ...GROWTH, max_added_lines: MOST - 50 } }) }, LANDED + 20);
  repo.commit('work', files, LANDED + 12);
  assert.equal(repo.check({ base: lower, opened: LANDED + 21 }).code, 1);
  // The change that brings the limit is held to it, though nothing at its base says so.
  repo.branch(repo.base);
  repo.commit('the limit and its code', { ...files, [CONTRACT]: JSON.stringify({ ...contractData({ file_size: { max_lines: 5000 } }), growth: GROWTH }) }, LANDED);
  assert.match(repo.check({ base: repo.base, opened: LANDED }).text, /- size: this pull request adds 400 code lines/);
});

// A train's description as the train writes it (PR 2405's shape), and its boarding merges.
const trainBody = members => `## Merge train\n\nLands ${members.length} reviewed pull requests in one CI run. Each member boarded at the exact head its review passed.\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${members.map(({ pr, head }) => `| #${pr} | \`${head}\` | RISKY | https://github.com/o/r/pull/${pr}#issuecomment-1 |\n`).join('')}\nTier: RISKY\nUAT: NOT_REQUIRED (no member needs an owner test)\n`;

// Red when a train answers for its members' lines again, or lets code of its own through.
test('a merge train is judged by its members, once each, and only what it adds beside them is its own', t => {
  const repo = growthRepo(t);
  const member = (pr, files, from) => { repo.branch(from); return { pr, head: repo.commit(`work ${pr}`, files, LANDED + 5) }; };
  const board = ({ pr, head }) => repo.git(['merge', '-q', '--no-ff', '-m', `Merge train: board #${pr} at ${head.slice(0, 12)}`, head]);
  const one = member(2396, { 'repo/scripts/one.cjs': code(290) });
  const two = member(2397, { 'repo/scripts/two.cjs': code(1277) });
  const three = member(2402, { 'repo/scripts/three.cjs': code(100) }, one.head);
  repo.branch();
  for (const each of [one, two, three]) board(each);
  repo.commit('Merge train: bump minor for #2396, #2397, #2402', { 'CHANGELOG.md': '- 3.354.0\n' }, LANDED + 6);
  const top = repo.git(['rev-parse', 'HEAD']);
  const clear = repo.check({ body: trainBody([one, two, three]) });
  assert.equal(clear.code, 0, clear.text);
  assert.match(clear.text, /judged on their own pull requests: #2402 \(100\), #2397 \(1277\), #2396 \(290\)/, 'a member that stands on another counts its own lines');
  repo.commit('beside', { 'repo/scripts/extra.cjs': code(MOST + 1) }, LANDED + 6);
  const beside = repo.check({ body: trainBody([one, two, three]) });
  assert.equal(beside.code, 1);
  assert.match(beside.text, /adds 301 code lines beside its members, over the 300/);
  repo.branch(top);
  const unlisted = repo.check({ body: trainBody([one, three]) });
  assert.match(unlisted.text, /- size: this pull request adds 1277 code lines beside its members/, 'one the table does not list is the train\'s own');
  // The words of a train alone make none.
  repo.branch();
  repo.commit(`Merge train: board #${two.pr} at ${two.head.slice(0, 12)}`, { 'repo/scripts/two.cjs': code(1277) }, LANDED + 6);
  assert.match(repo.check({ body: trainBody([two]) }).text, /- size: this pull request adds 1277 code lines, over[\s\S]*- built on: /);
});

// Red when a number the check could not read is taken as fine.
test('what cannot be read stops the check, and a run for no pull request only says the size', t => {
  const repo = growthRepo(t);
  repo.branch();
  repo.commit('work', { 'repo/scripts/host.cjs': code(1300, 'host') }, LANDED + 5);
  assert.deepEqual(repo.check({ event: 'push' }), { code: 0, text: `Note: this change adds 400 code lines in all, of the ${MOST} one pull request may add; the pull request's own check decides\nCENSUS RATCHETS: clear (base ${repo.main.slice(0, 12)})\n` });
  for (const payload of ['', '{}', '{"pull_request":{"body":"x"}}']) {
    const got = repo.check({ payload });
    assert.equal(got.code, 2, payload);
    assert.match(got.text, /^CENSUS: .*event file/);
  }
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'census-cut-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  repo.git(['branch', '-f', 'work', 'HEAD']);
  repo.git(['clone', '-q', '--depth', '2', '--branch', 'work', `file://${repo.root.replace(/\\/g, '/')}`, copy]);
  const said = [];
  const event = path.join(copy, '.git', 'event.json');
  fs.writeFileSync(event, JSON.stringify({ pull_request: { created_at: day(LANDED - 1), body: '' } }));
  assert.equal(main(['check', '--root', copy], { DIFF_BASE: repo.main, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event }, { write() {} }, { write: text => said.push(text) }), 2);
  assert.match(said.join(''), /^CENSUS: when the growth limit landed is not in this checkout: fetch full history/);
});

// Red when a description about to be posted is judged by anything but this branch and these words.
test('a description is checked before it is posted, and a repository with no limit is asked nothing', t => {
  const repo = growthRepo(t);
  repo.branch();
  repo.commit('work', { 'repo/scripts/host.cjs': code(1300, 'host') }, LANDED + 5);
  const env = { environment: { DIFF_BASE: repo.main } };
  const reason = says(BUILT, '**Over the size limit:** the old host leaves in the next one');
  assert.match(descriptionGrowth(repo.root, says(BUILT), env).errors.join('\n'), /^size: this pull request adds 400 code lines/);
  assert.deepEqual(descriptionGrowth(repo.root, reason, env).errors, []);
  // A folder that does not hold the pull request's work says nothing about it.
  const work = repo.git(['rev-parse', 'HEAD']);
  repo.git(['update-ref', 'refs/remotes/origin/main', repo.main]);
  repo.branch();
  assert.equal(descriptionGrowth(repo.root, reason, { environment: {} }), null, 'on main, with no commit of its own');
  const lower = repo.commit('lower', { 'repo/scripts/low.cjs': code(290) }, LANDED + 5);
  const open = (head, base = 'main') => ({ environment: {}, pull: () => ({ head, base }) });
  assert.equal(descriptionGrowth(repo.root, reason, open(work)), null, 'on the branch of another pull request');
  assert.throws(() => descriptionGrowth(repo.root, reason, { environment: {}, pull: () => null }), /was not read from GitHub/);
  // One on another's branch answers for its own lines: read from GitHub once it is open, said how before.
  repo.git(['update-ref', 'refs/remotes/origin/lower', lower]);
  const upper = repo.commit('upper', { 'repo/scripts/up.cjs': code(100) }, LANDED + 6);
  const body = says(`${BUILT}; up.cjs: no part reads two pages`);
  assert.deepEqual(descriptionGrowth(repo.root, body, open(upper, 'lower')).errors, []);
  assert.match(descriptionGrowth(repo.root, body, { environment: {} }).errors.join('\n'), /adds 390 code lines[^]*run this with DIFF_BASE=\$\(git merge-base HEAD origin\/<its branch>\)/);
  assert.deepEqual(descriptionGrowth(repo.root, body, { environment: { DIFF_BASE: lower } }).errors, []);
  repo.commit('not pushed yet', { 'repo/scripts/up.cjs': code(110) }, LANDED + 7);
  assert.deepEqual(descriptionGrowth(repo.root, body, open(upper, 'lower')).errors, [], 'a commit GitHub does not have yet is this work too');
  repo.branch(repo.base);
  assert.equal(descriptionGrowth(repo.root, '', { environment: {}, pull: () => { throw new Error('nothing is read'); } }), null);
});

// Red when a contract that sets no limit gets another answer than before the limit existed.
test('without a limit in the contract the file size reads the files it always read, and no description is asked', t => {
  const repo = gitRepo(t, { ...BASE_FILES, [CONTRACT]: JSON.stringify(contractData()) });
  const long = code(contractData().file_size.max_lines + 9);
  repo.write('repo/scripts/app.ts', long);
  repo.write('repo/scripts/Big.CJS', long);
  repo.write('repo/scripts/run.cmd', long);
  repo.git(['add', '-A']);
  repo.git(['commit', '-q', '-m', 'work']);
  const out = [];
  assert.equal(main(['check', '--root', repo.root], { DIFF_BASE: repo.base }, { write: text => out.push(text) }, { write: text => out.push(text) }), 0, out.join(''));
  assert.match(out.join(''), /^CENSUS RATCHETS: clear/);
  assert.equal(descriptionGrowth(repo.root, 'Built on top of #12', { environment: { DIFF_BASE: repo.base } }), null);
});

// Red when the limit, or what it counts, can be loosened without a decision.
test('the growth limit only tightens, and a kind that finds nothing is a fault', t => {
  const with_ = growth => ({ ...contractData(), growth });
  const against = growth => run(BASE_FILES, growth === undefined ? contractData() : with_(growth), baseOf(with_(GROWTH)));
  const [skip, kind] = [{ glob: 'repo/scripts/new-*', reason: 'x' }, { ...GROWTH.kinds[0], pattern: '^never$' }];
  const loosened = [
    [undefined, /growth was dropped/],
    [{ ...GROWTH, max_added_lines: MOST + 1 }, /max_added_lines rose from 300 to 301/],
    [{ ...GROWTH, grace_days: 30 }, /grace_days rose from 7 to 30/],
    [{ ...GROWTH, leave_out: [...GROWTH.leave_out, skip] }, /leave_out repo\/scripts\/new-\* is new/],
    [{ ...GROWTH, kinds: GROWTH.kinds.slice(1) }, /kind class \(\*\*\) changed or was dropped/],
    [{ ...GROWTH, kinds: [kind, GROWTH.kinds[1]] }, /kind class \(\*\*\) changed or was dropped/],
  ];
  for (const [growth, want] of loosened) {
    assert.match(against(growth).errors.join('\n'), want);
    if (growth) assert.deepEqual(against({ ...growth, decision: 'INT-TK421-9999' }).errors, []);
  }
  assert.deepEqual(against({ ...GROWTH, max_added_lines: 200, grace_days: 0 }).errors, [], 'a tighter one needs nothing');
  const bad = growth => RatchetContract.parse(JSON.stringify(with_(growth))).errors.length;
  for (const growth of [{}, { ...GROWTH, max_added_lines: '300' }, { ...GROWTH, leave_out: [{ glob: '**' }] }, { ...GROWTH, kinds: [{ what: 'class', glob: '**', pattern: '(' }] }]) assert.ok(bad(growth), JSON.stringify(growth));
  const gone = told({ files: { [FINDINGS]: 'class Findings {}\n' } });
  assert.equal(gone.code, 1);
  assert.match(gone.text, /- size: the growth kind "reminder kind" finds nothing in skills\/github-program-reconciler\/scripts\/\*\*/);
});
