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
  CONTRACT, SCHEMA, Census, GitTree, RatchetCheck, RatchetContract, baseline, cyclesOf, fileMeasures, idHits, main, modelIds, skillListing,
} = require('../scripts/toolkit-census.cjs');
const { globalRulesBlock } = require('../scripts/toolkit-global-rules.cjs');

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
    startup_text: { max_bytes: 1000, files: ['rules/global.md'], skills: 'skills/*/SKILL.md', ...overrides.startup_text },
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
  'rules/global.md': '# Rules\n- One rule.\n',
  'skills/alpha/SKILL.md': '---\nname: alpha\ndescription: Does alpha things.\nlicense: none\n---\n# Alpha\nBody text not loaded at startup.\n',
  'repo/scripts/a.cjs': "'use strict';\nconst b = require('./b.cjs');\nmodule.exports = { a: 1 };\n",
  'repo/scripts/b.cjs': "'use strict';\nmodule.exports = { b: 2 };\n",
  'CHANGELOG.md': '- 1.0: moved builders to route-model-1.5.\n',
});

function run(files, contract, base = null) {
  const parsed = RatchetContract.parse(JSON.stringify(contract));
  assert.deepEqual(parsed.errors, []);
  return new RatchetCheck({ census: memoryCensus(files), contract: parsed.data, base }).check();
}

function baseOf(files, contract) {
  return { commit: 'b'.repeat(40), contract: RatchetContract.parse(JSON.stringify(contract)), census: memoryCensus(files) };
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

test('a skill counts its name and description lines, not its body', () => {
  assert.equal(skillListing(BASE_FILES['skills/alpha/SKILL.md']), 'name: alpha\ndescription: Does alpha things.');
  assert.equal(skillListing('# no frontmatter\n'), '');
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

test('startup text: over the budget fails and names the parts that grew since the base', () => {
  const now = memoryCensus(BASE_FILES).startup(contractData());
  assert.equal(now.parts.length, 2);
  assert.equal(now.bytes, Buffer.byteLength(BASE_FILES['rules/global.md']) + Buffer.byteLength('name: alpha\ndescription: Does alpha things.'));
  assert.equal(now.estimated_tokens, Math.ceil(now.bytes / 4));
  const contract = contractData({ startup_text: { max_bytes: now.bytes } });
  assert.deepEqual(run(BASE_FILES, contract).errors, []);
  const grown = { ...BASE_FILES, 'skills/alpha/SKILL.md': BASE_FILES['skills/alpha/SKILL.md'].replace('alpha things', 'alpha and beta things') };
  const result = run(grown, contract, baseOf(BASE_FILES, contract));
  assert.deepEqual(result.errors, [`startup text: ${now.bytes + 9} bytes, over the ${now.bytes}-byte budget; grew since the base: skills/alpha/SKILL.md (name and description) +9; move a whole rule to a routed doc or delete one, never reword it shorter`]);
  // A body change never counts, and CRLF reads the same as LF.
  assert.deepEqual(run({ ...BASE_FILES, 'skills/alpha/SKILL.md': `${BASE_FILES['skills/alpha/SKILL.md']}More body.\n`, 'rules/global.md': BASE_FILES['rules/global.md'].replace(/\n/g, '\r\n') }, contract).errors, []);
  assert.match(run(BASE_FILES, contractData({ startup_text: { files: ['rules/gone.md'] } })).errors[0], /startup text: rules\/gone\.md could not be read/);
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
  const base = baseOf(big, before);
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
  // Budgets: the startup budget and the line limit rise only with a decision; dropping a counted file needs one too.
  const budget = contractData({ ...before, startup_text: { max_bytes: 2000 } });
  assert.match(run(big, budget, base).errors[0], /startup_text max_bytes rose from 1000 to 2000 since the base/);
  const dropped = contractData({ ...before, startup_text: { files: [] } });
  assert.match(run(big, dropped, base).errors[0], /startup_text stopped counting rules\/global\.md; it needs a decision record/);
  const limit = contractData({ ...before, file_size: { max_lines: 6, known_large: before.file_size.known_large } });
  assert.match(run(big, limit, base).errors[0], /file_size max_lines rose from 5 to 6 since the base/);
  // A new known cycle needs a decision; one inside a base entry (a loop that shrank) does not.
  const loop = { ...big, 'repo/scripts/b.cjs': "require('./a.cjs');\n" };
  const cycle = contractData({ ...before, require_cycles: { known: [{ files: ['repo/scripts/a.cjs', 'repo/scripts/b.cjs'] }] } });
  assert.match(run(loop, cycle, base).errors[0], /known cycle repo\/scripts\/a\.cjs \| repo\/scripts\/b\.cjs is new since the base; it needs a decision record/);
  assert.deepEqual(run(loop, cycle, baseOf(loop, cycle)).errors, []);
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

test('only tightens: a raised allowlist count, a new known_large entry, a skills-glob change and a new registry source each need a decision', () => {
  // A raised allowlist count: the file now copies two ids where the base allowed one.
  const one = { ...BASE_FILES, 'repo/tests/r.test.cjs': "'route-model-1.5'\n" };
  const two = { ...BASE_FILES, 'repo/tests/r.test.cjs': "'route-model-1.5'\n'review-model-2.0'\n" };
  const allowOne = contractData({ copied_model_ids: { allowlist: [{ path: 'repo/tests/r.test.cjs', count: 1, decision: 'INT-TK421-1' }] } });
  const allowTwo = contractData({ copied_model_ids: { allowlist: [{ path: 'repo/tests/r.test.cjs', count: 2, decision: 'INT-TK421-1' }] } });
  assert.deepEqual(run(two, allowTwo, baseOf(one, allowOne)).errors, ['only tightens: copied model id allowlist repo/tests/r.test.cjs rose from 1 to 2 since the base; it needs a decision record it did not have there']);
  // A new known_large entry: a file grew past the limit and was listed instead of split.
  const big = { ...BASE_FILES, 'repo/scripts/big.cjs': 'x\n'.repeat(8) };
  const listed = contractData({ file_size: { known_large: [{ path: 'repo/scripts/big.cjs', max_lines: 8 }] } });
  assert.deepEqual(run(big, listed, baseOf(BASE_FILES, contractData())).errors, ['only tightens: known_large repo/scripts/big.cjs is new since the base; it needs a decision record']);
  const base = baseOf(BASE_FILES, contractData());
  // A changed skills glob stops counting the skills the base counted.
  const glob = contractData({ startup_text: { skills: 'skills/none/SKILL.md' } });
  assert.deepEqual(run(BASE_FILES, glob, base).errors, ['only tightens: startup_text stopped counting skills skills/*/SKILL.md; it needs a decision record']);
  // A new registry source turns its ids into registry ids, so it changes what is counted.
  const other = 'repo/contracts/other.json';
  const sourced = { ...BASE_FILES, [other]: JSON.stringify({ routes: [{ helper: { model: 'other-model-3.0' } }] }) };
  const added = contractData({ copied_model_ids: { sources: [REGISTRY, other] } });
  assert.deepEqual(run(sourced, added, baseOf(sourced, contractData())).errors, [`only tightens: copied_model_ids source ${other} is new since the base, which changes what is counted; it needs a decision record`]);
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
  assert.equal(next.startup_text.max_bytes, memoryCensus(files).startup(contract).bytes);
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
  const git = args => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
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
  const contract = contractData({ startup_text: { max_bytes: 200 } });
  const repo = gitRepo(t, { ...BASE_FILES, [CONTRACT]: JSON.stringify(contract) });
  const cli = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args, '--root', repo.root], { encoding: 'utf8', windowsHide: true, env: { ...process.env, DIFF_BASE: repo.base, ...env } });
  const clear = cli(['check']);
  assert.equal(clear.status, 0, clear.stdout + clear.stderr);
  assert.match(clear.stdout, /^CENSUS RATCHETS: clear \(base [0-9a-f]{12}\)\n$/);
  repo.write('repo/tests/route.test.cjs', "const m = 'route-model-1.5';\n");
  repo.write(CONTRACT, JSON.stringify(contractData({ startup_text: { max_bytes: 300 } })));
  repo.git(['add', '-A']);
  repo.git(['commit', '-q', '-m', 'head']);
  const found = cli(['check']);
  assert.equal(found.status, 1, found.stdout + found.stderr);
  assert.match(found.stdout, /- copied model id: repo\/tests\/route\.test\.cjs writes 1 model id \(repo\/tests\/route\.test\.cjs:1 route-model-1\.5\)/);
  assert.match(found.stdout, /- only tightens: startup_text max_bytes rose from 200 to 300 since the base/);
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

test('the real contract: this tree passes, and its startup files are the global rules block sources', () => {
  const tree = new GitTree(ROOT);
  const contract = RatchetContract.parse(fs.readFileSync(path.join(ROOT, CONTRACT), 'utf8'));
  assert.deepEqual(contract.errors, []);
  assert.deepEqual(new RatchetCheck({ census: tree.census(), contract: contract.data }).check().errors, []);
  // The block the global rules installer writes is these two files, so the census counts what ships.
  const [globalRules, n8nAdapter] = contract.data.startup_text.files;
  const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  assert.equal(globalRulesBlock(ROOT).body, `${read(globalRules)}\n\n${read(n8nAdapter)}`);
  assert.ok(contract.data.startup_text.files.includes('repo/contracts/agent-rules/toolkit-governed-rules.md'));
  for (const rel of contract.data.copied_model_ids.sources) assert.ok(modelIds([JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))]).length > 0, rel);
});

test('main takes one mode and --root', () => {
  const sink = { write() {} };
  assert.equal(main(['--root'], {}, sink, sink), 2);
  assert.equal(main(['check', 'report'], {}, sink, sink), 2);
});
