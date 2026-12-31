'use strict';

// Rule-refresh pull requests always stop for the owner to merge. No setup question, default,
// "all recommended" answer or flag may authorise a rule-refresh merge.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const core = require('../scripts/setup-toolkit-core.cjs');
const { beyond } = require('./support/module-reach.cjs');


function bankFor(host, extra = []) {
  const current = {
    ...core.documentationFixtureState(),
    ...(host === 'claude-code' ? { agentProfile: { supported: true, topology: 'root-only' }, claudeSubagentDepth: { state: 'default' }, claudeSettings: [] } : {}),
  };
  return core.plannedQuestionBank(core.parseArgs(['--plan', '--host', host, '--yes-recommended', ...extra]), current);
}

for (const host of ['codex', 'claude-code']) {
  test(`${host}: setup asks no merge question; task auto-merge lives in each repository's governance`, () => {
    const { specs, args } = bankFor(host);
    assert.deepEqual(specs.filter(spec => /auto-?merge/i.test(`${spec.id} ${spec.title}`)).map(row => row.id), []);
    assert.equal(args.setupChoices.taskAutoMerge, undefined);
    assert.doesNotMatch(JSON.stringify(args), /refreshPrAutoMerge|taskAutoMerge/);
  });
}

test('the old auto-merge flags are rejected', () => {
  for (const flag of ['--enable-refresh-pr-auto-merge', '--disable-refresh-pr-auto-merge', '--keep-refresh-pr-auto-merge', '--refresh-pr-auto-merge', '--task-auto-merge', '--task-auto-merge=after-gates']) {
    assert.throws(() => core.parseArgs([flag]), /Unknown|Unsupported/i, flag);
  }
});

// What the merge hold reads a typed approval with: the message, the chat's own log, and who sent it. Each script loads only
// the modules named here and, of the file system, calls only the reads named here (support/module-reach.cjs has the rule).
const sibling = name => `./toolkit-${name}.cjs`;
const READERS = {
  'typed-approval': {},
  'numbered-approval': { loads: ['owner-steps', 'owner-held-steps', 'needs-you-list', 'needs-you-merge', 'typed-approval', 'transcript-tail'].map(sibling) },
  'needs-you-list': { loads: ['landing-notice', 'own-words'].map(sibling) },
  'needs-you-merge': { loads: [sibling('printed-path')] },
  // It only puts a path in quotes.
  'printed-path': {},
  'owner-held-steps': { loads: ['needs-you-merge', 'own-words'].map(sibling) },
  'own-words': {},
  'landing-notice': { loads: ['own-words'].map(sibling) },
  // It keeps the owner's steps in numbered files, through the module that does.
  'owner-steps': { loads: ['node:path', 'node:util', ...['numbered-files', 'needs-you-list', 'needs-you-merge', 'own-words', 'owner-format', 'owner-held-steps', 'owner-questions', 'printed-path'].map(sibling)] },
  'transcript-tail': { loads: ['node:fs', sibling('transcript-head')], reads: ['closeSync', 'fstatSync', 'openSync', 'readSync', 'statSync'] },
  'transcript-head': { loads: ['node:fs'], reads: ['closeSync', 'openSync', 'readSync', 'statSync'] },
  'message-sender': { loads: ['node:crypto', 'node:fs', sibling('transcript-head'), sibling('transcript-tail')], reads: ['lstatSync', 'statSync'] },
  'projects-cloud': { loads: [sibling('transcript-head')] },
};
const readerSource = name => readFileSync(join(__dirname, '..', 'scripts', `toolkit-${name}.cjs`), 'utf8');
// What a reader reaches, its code as it is or changed.
const reached = (name, code = readerSource(name)) => beyond(code, { ...READERS[name], file: `repo/scripts/toolkit-${name}.cjs` });

test('the readers of a typed approval write nothing, start nothing and ask no network', () => {
  for (const name of Object.keys(READERS)) assert.deepEqual(reached(name), [], name);
});

// #1807 row 185. The first two passed the check that listed the bad names.
const PLANTS = {
  'a write by a name taken from its own fs': 'const { appendFileSync } = fs; function planted() { appendFileSync("x", "x"); }',
  'a program started through process': 'function planted() { return process.getBuiltinModule("node:child_process").execSync("gh"); }',
  'a write by another name for fs': 'const files = fs; function planted() { files.writeFileSync("x", "x"); }',
  'a write by a method in brackets': 'function planted() { fs["writeFileSync"]("x", "x"); }',
  'a write by a method kept for later': 'const keep = fs.writeFileSync;',
  'a write through promises': 'function planted() { return fs.promises.writeFile("x", "x"); }',
  'a write to a file opened for it': 'function planted() { return fs.openSync("x", "a"); }',
  'fs handed to something else': 'function planted(run) { run(fs); }',
  'a write by a module of its own': 'function planted() { require("node:fs").writeFileSync("x", "x"); }',
  'a program started by a module of its own': 'function planted() { return require("child_process").spawnSync("gh"); }',
  'require by another name': 'const load = require; function planted() { return load("child_process"); }',
  'require of a name put together': 'function planted() { return require("child_" + "process"); }',
  'require through module': 'function planted() { return module.require("child_process"); }',
  'require through arguments': 'const load = arguments[1];',
  'an import': 'function planted() { return import("node:child_process"); }',
  'process through globalThis': 'function planted() { return globalThis["pro" + "cess"]; }',
  'code made of text': 'function planted() { return (() => {}).constructor("return process")(); }',
  'code made of text by a name taken': 'const { constructor: Make } = () => {};',
  'code made of text by a member in ticks': 'function planted() { return (() => {})[`constructor`]("return process")(); }',
  'code made of text by a name taken in ticks': 'const { [`constructor`]: Make } = () => {};',
  'code made of text by a name taken later': 'let Make; ({ constructor: Make } = () => {});',
  'code made of text by a name taken from what it is given': 'function planted({ constructor: Make }) { return Make("return process")(); }',
  'code made of text by a name asked for': 'const planted = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(() => {}), "constructor").value;',
  'code made of text by a name kept for later': 'const word = "constructor"; const planted = (() => {})[word];',
  'code made of text by a name spelled with an escape': 'const planted = (() => {}).\\u0063onstructor;',
  'code the parser takes for a pattern, behind ?.of': 'const counts = { of: 4 };\nconst part = counts?.of\n/ 2; const planted = () => process.version; const other = 4 /\n2;',
  'code the parser takes for a pattern, behind ?.yield': 'function* planted(counts) { const part = counts?.yield\n/ 2; process.exit(); const other = 4 /\n2; }',
  'process as a value nobody gave': 'function planted(host = process) { return host; }',
  'process in a list of values': 'const planted = { process };',
  'process behind a question mark': 'function planted() { return process?.binding("fs"); }',
  'eval by another name': 'const run = eval;',
  'the network': 'function planted() { return fetch("https://example.com"); }',
  'the network by another name': 'const ask = fetch;',
  'the network by a socket': 'function planted() { return new WebSocket("wss://example.com"); }',
  'the network by what it is handed': 'function planted(transport) { return transport.request("GET", "user"); }',
  'a real name hidden by its own': 'function planted(process) { return process; }',
};
test('red-first (#1807 row 185): a write, a program start or a network call planted in any of those readers is found, by any name', () => {
  const missed = Object.keys(READERS).flatMap(name => Object.entries(PLANTS)
    .filter(([, code]) => !reached(name, `${readerSource(name)}\n${code}\n`).length).map(([form]) => `${name}: ${form}`));
  assert.deepEqual(missed, []);
  // Outside strict mode `this` in a plain function is globalThis.
  const loose = Object.keys(READERS).filter(name => !reached(name, `${readerSource(name).replace("'use strict';", '')}\nfunction planted() { return this; }\n`).length);
  assert.deepEqual(loose, []);
});

test('no script, skill or plugin hook runs a pull request merge', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.resolve(__dirname, '..', '..');
  const hits = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(full); continue; }
      if (!/\.(?:cjs|js|mjs|ps1|sh|cmd|json|md)$/.test(entry.name)) continue;
      // The attribution guard names gh pr merge only to check its message for AI attribution.
      if (entry.name === 'toolkit-attribution-guard.cjs') continue;
      // The merge hold must never run a merge. Its only GitHub operation is bounded GET metadata
      // through the existing transport, to verify the exact bound evidence store and pinned PR.
      if (path.relative(root, full).split(path.sep).join('/') === 'repo/scripts/toolkit-merge-hold.cjs') {
        const source = fs.readFileSync(full, 'utf8');
        const loads = [...source.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim());
        // Repository identity already loads through governance state; its direct import normalises the target identity.
        assert.deepEqual(loads.sort(), ["'../../skills/github-program-reconciler/scripts/own-account.cjs'", "'../../skills/github-program-reconciler/scripts/programme-state.cjs'", "'../../skills/github-program-reconciler/scripts/resolve-executable.cjs'", "'./toolkit-auto-merge-eligible.cjs'", "'./toolkit-checkout-exit.cjs'", "'./toolkit-copies-proof.cjs'", "'./toolkit-folder-screen.cjs'", "'./toolkit-governance-binding.cjs'", "'./toolkit-governance-gate.cjs'", "'./toolkit-governance-ready.cjs'", "'./toolkit-governance-state.cjs'", "'./toolkit-host-launch.cjs'", "'./toolkit-landing-reader.cjs'", "'./toolkit-message-sender.cjs'", "'./toolkit-needs-you-merge.cjs'", "'./toolkit-numbered-approval.cjs'", "'./toolkit-plain-reads.cjs'", "'./toolkit-projects-cloud.cjs'", "'./toolkit-projects-delivery.cjs'", "'./toolkit-push-destinations.cjs'", "'./toolkit-push-reader.cjs'", "'./toolkit-repository-identity.cjs'", "'./toolkit-shell-call.cjs'", "'./toolkit-spelled-moves.cjs'", "'./toolkit-standing-merge.cjs'", "'./toolkit-typed-approval.cjs'", "'./toolkit-unknown-places.cjs'", "'./toolkit-user-state.cjs'", "'node:crypto'", "'node:fs'", "'node:path'"]);
        // The user-state module (read only, proved with the governance scope above) gives it only the refused-merge step's text.
        assert.deepEqual([...source.matchAll(/require\('\.\/toolkit-user-state\.cjs'\)\.(\w+)/g)].map((match) => match[1]), ['refusedMergeStep']);
        // What it reads a typed approval, the chat's own log and a message's sender with is held to that by READERS below.
        // Of the owner-step store the reader of a numbered line takes only the reader of a step's text.
        assert.match(readerSource('numbered-approval'), /const \{ shapedStep \} = require\('\.\/toolkit-owner-steps\.cjs'\);/);
        // The push reader it loads reads only the command's text: its one module is the shared shell reader.
        const pushes = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-push-reader.cjs'), 'utf8');
        assert.deepEqual([...pushes.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'./toolkit-shell-call.cjs'"]);
        // The reader of where a push goes starts git only for its settings and push list: two fixed reads.
        const destinations = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-push-destinations.cjs'), 'utf8');
        assert.doesNotMatch(destinations, /\bimport\s*\(|child_process|(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\s*\(|\bfetch\s*\(|node:https?\b|node:net\b|\.request\(/);
        assert.deepEqual([...destinations.matchAll(/this\.#git\(dirs, \[([^\]]*)\]/g)].map(match => match[1]), ["'config', '--list', '-z'", "'remote', 'get-url', '--push', '--all', remote"]);
        assert.equal(destinations.split('defaultRunGit(').length, 2);
        // The checkout exit it loads only looks folders up: it starts, asks for and writes nothing.
        const exit = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-checkout-exit.cjs'), 'utf8');
        assert.deepEqual([...exit.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'node:fs'", "'node:path'", "'./toolkit-shell-call.cjs'"]);
        assert.deepEqual([...new Set([...exit.matchAll(/\bfs\.(\w+)/g)].map((match) => match[1]))].sort(), ['accessSync', 'constants', 'realpathSync', 'statSync']);
        assert.doesNotMatch(exit, /\bimport\s*\(|child_process|\bfetch\s*\(|node:https?\b|node:net\b|\.request\(/);
        // So does the screen for the time when the folder check breaks off, and it loads no file of Toolkit's.
        const screen = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-folder-screen.cjs'), 'utf8');
        assert.deepEqual([...screen.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'node:fs'", "'node:os'", "'node:path'"]);
        assert.deepEqual([...new Set([...screen.matchAll(/\bfs\.(\w+)/g)].map((match) => match[1]))], ['realpathSync']);
        assert.doesNotMatch(screen, /\bimport\s*\(|child_process|\bfetch\s*\(|node:https?\b|node:net\b|\.request\(/);
        // The plain-reads list and the reader of moves that nobody can place only look folders and links up;
        // toolkit-plain-reads.test.cjs and toolkit-unknown-places.test.cjs hold them to that.
        // The reader of a line with a loop or a here-document reads only its text and two of git's settings: it opens no file.
        const spelled = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-spelled-moves.cjs'), 'utf8');
        assert.deepEqual([...spelled.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'./toolkit-shell-layout.cjs'", "'./toolkit-plain-reads.cjs'", "'./toolkit-push-reader.cjs'"]);
        assert.deepEqual([...new Set([...spelled.matchAll(/\bprocess\b(?:\.\w+)*/g)].map((match) => match[0]))].sort(), ['process.env.GIT_DIR', 'process.env.GIT_WORK_TREE']);
        assert.doesNotMatch(spelled, /\bimport\s*\(|child_process|\bfetch\s*\(|\bnode:|\bfs\b|\.request\(/);
        // The readiness hold it reads for standing task auto-merge only reads local files: it runs no
        // process and no GitHub request of its own.
        const ready = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-governance-ready.cjs'), 'utf8');
        assert.doesNotMatch(ready, /\bimport\s*\(|child_process|(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\s*\(|\bfetch\s*\(|node:https?\b|node:net\b|\.request\(/);
        assert.doesNotMatch(source, /\bimport\s*\(|child_process|(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\s*\(|\bfetch\s*\(|node:https?\b|node:net\b/);
        assert.deepEqual([...source.matchAll(/\.request\('([A-Z]+)',\s*([^)]*)\)/g)].map(match => [match[1], match[2]]), [['GET', 'apiPath']]);
        // The signed-in account reader it loads for task auto-merge only reads: one GET of the signed-in
        // user through the transport, and its own gh call (not used by the hold) only `gh api user`.
        const own = fs.readFileSync(path.join(root, 'skills', 'github-program-reconciler', 'scripts', 'own-account.cjs'), 'utf8');
        assert.deepEqual([...own.matchAll(/\.request\(([^)]*)\)/g)].map(match => match[1]), ["'GET', 'user', undefined, timeoutMs ? { timeoutMs } : undefined"]);
        assert.deepEqual([...own.matchAll(/\bspawn\(([^,]+),\s*(\[[^\]]*\])/g)].map(match => match[2]), ["['api', 'user', '--jq', '.login']"]);
        assert.doesNotMatch(own, /\bimport\s*\(|\bfetch\s*\(|node:https?\b|node:net\b|--method|'-X'|'pr'|\bexecSync\b|\bexecFileSync\b|\bwriteFileSync\b/);
        // The check of the pull request a standing answer merges starts nothing, and only reads: where the
        // default branch is, and the pull request.
        const standing = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-standing-merge.cjs'), 'utf8');
        assert.deepEqual([...standing.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'./toolkit-train-owner.cjs'", "'../../skills/github-program-reconciler/scripts/own-account.cjs'"]);
        assert.deepEqual([...standing.matchAll(/\.request\('([A-Z]+)', (`[^`]*`, undefined)/g)].map((match) => [match[1], match[2]]), [['GET', '`repos/${this.#repository}/commits?per_page=1`, undefined'], ['GET', '`repos/${merge.repository}/pulls/${merge.pr}`, undefined']]);
        assert.equal([...standing.matchAll(/\.request\(/g)].length, 2);
        assert.doesNotMatch(standing, /\bmutation\b|\bimport\s*\(|child_process|\bfetch\s*\(|node:https?\b|node:net\b/);
        // The train check it loads only reads: it starts only git, with read-only subcommands, and its GitHub
        // requests are a GraphQL query, never a mutation, and, where GitHub refuses that, four REST GETs.
        const train = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-train-owner.cjs'), 'utf8');
        assert.deepEqual([...train.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'node:child_process'", "'./toolkit-risk-tier.cjs'", "'./toolkit-owner-ask.cjs'", "'../../skills/github-program-reconciler/scripts/owner-ask.cjs'", "'../../skills/github-program-reconciler/scripts/issue-closure.cjs'", "'../../skills/github-program-reconciler/scripts/g2-verdict.cjs'", "'../../skills/github-program-reconciler/scripts/writer-standing.cjs'"]);
        // Its git calls go through the fact reader (GitFacts), which the always-ask rule's reads share: that file starts
        // only git, and its GitHub requests are GETs. It is given what judges a review and a listed file, and loads the verdict
        // reader the rule itself loads, which reads the text it is given.
        const asked = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-owner-ask.cjs'), 'utf8');
        assert.deepEqual([...asked.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'node:child_process'", "'./toolkit-risk-tier.cjs'", "'../../skills/github-program-reconciler/scripts/owner-ask.cjs'", "'../../skills/github-program-reconciler/scripts/g2-verdict.cjs'"]);
        assert.deepEqual([...asked.matchAll(/const \{ ([^}]*) \} = this\.#reviews\(\)/g)].map((match) => match[1]), ['standingProblem', 'carryReader, taskPageText'], 'the finder only judges reviews here');
        assert.equal([...asked.matchAll(/this\.#reviews\(\)/g)].length, 2);
        assert.deepEqual([...asked.matchAll(/this\.#run\(([^,]*)/g)].map((match) => match[1].trim()), ["'git'"]);
        assert.deepEqual([...asked.matchAll(/\.request\(([^)]*)\)/g)].map((match) => match[1]), ["'GET', endpoint, undefined, { timeoutMs }"]);
        assert.doesNotMatch(asked, /\bmutation\b|\bimport\s*\(|\bfetch\s*\(|node:https?\b|node:net\b|\bfs\b/);
        // The rule itself reads nothing: it loads the readers of a verdict, of a page's text, of who wrote it and of a path pattern.
        const rule = fs.readFileSync(path.join(root, 'skills', 'github-program-reconciler', 'scripts', 'owner-ask.cjs'), 'utf8');
        assert.deepEqual([...new Set([...rule.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()))], ["'./g2-verdict.cjs'", "'./github-page.cjs'", "'./own-account.cjs'", "'./writer-standing.cjs'", "'../../../repo/scripts/toolkit-risk-tier.cjs'"]);
        // Of the account reader, which can ask who is signed in, it takes only whose comment one is, read from the comment.
        assert.match(rule, /const \{ commentAuthor \} = require\('\.\/own-account\.cjs'\);/);
        // The page reader it takes GitHub's character references from is text alone: it loads nothing.
        assert.doesNotMatch(fs.readFileSync(path.join(root, 'skills', 'github-program-reconciler', 'scripts', 'github-page.cjs'), 'utf8'), /\brequire\s*\(|\bimport\s*\(|\bprocess\.|\bfetch\s*\(/);
        assert.doesNotMatch(rule, /\bimport\s*\(|child_process|\bprocess\.|\bfetch\s*\(|node:|\.request\(/);
        const gitCalls = [...train.matchAll(/this\.#git\.git\((.{0,24})/g), ...asked.matchAll(/this\.git\((.{0,24})/g)].map((match) => /^\['([\w-]+)'/.exec(match[1])?.[1]);
        assert.deepEqual([...new Set(gitCalls)].sort(), ['cat-file', 'diff-tree', 'log', 'ls-tree', 'merge-base', 'rev-list'], 'every git call names its subcommand');
        // git's own merge of two merge bases is read from its output: it moves no branch and touches no file.
        assert.deepEqual([...asked.matchAll(/this\.spawn\(\[([^\]]*)/g)].map((match) => match[1]), ["'merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', ...commits"]);
        // The tier tool's diff runs through the same git call, whatever program it names.
        assert.deepEqual([...train.matchAll(/new riskTier\.(\w+)\(([^;]*?)\)\.changes/g)].map((match) => [match[1], match[2]]), [['GitChange', 'this.#cwd, (command, args) => this.#git.spawn(args)']]);
        assert.deepEqual([...train.matchAll(/\.request\(('[A-Z]+', '[^']*'), \{ query: `(\w+)/g)].map((match) => [match[1], match[2]]), [["'POST', 'graphql'", 'query']]);
        assert.deepEqual([...train.matchAll(/\.request\('GET', (\w+), undefined, /g)].map((match) => match[1]), ['endpoint']);
        assert.deepEqual([...train.matchAll(/this\.#get\((`[^`]*`)[,)]/g)].map((match) => match[1]), ['`repos/${this.#repository}/commits?per_page=1`', '`repos/${this.#repository}/pulls?state=open&sort=created&direction=asc&per_page=100&page=${page}`', '`repos/${this.#repository}/pulls/${number}`', '`repos/${this.#repository}/issues/${number}/comments?per_page=100&page=${at}`']);
        assert.equal([...train.matchAll(/this\.#get\(/g)].length, 4);
        // Its third request asks whether the writer of a verdict can write here, a REST GET too.
        assert.deepEqual([...train.matchAll(/\.request\('GET', (`[^`]*`), undefined, /g)].map((match) => match[1]), ['`repos/${this.#repository}/collaborators/${login}/permission`']);
        assert.equal([...train.matchAll(/\.request\(/g)].length, 3);
        assert.doesNotMatch(train, /\bmutation\b|\bimport\s*\(|\bfetch\s*\(|node:https?\b|node:net\b|\bfs\b/);
        // The merge-scope check it loads starts only git, with read-only subcommands, and loads only
        // Node's own modules, plus the readiness hold its full check reads (checked above). For a Toolkit
        // floor raise it also loads the version reader (Node's file and path modules only, checked here),
        // takes the binding read limit from the binding cache, whose code runs nothing at load, and finds
        // the managed checkout's version file through the user-state module (Node's own modules, plus the
        // permissions module's path check; it reads, never writes). Its one file read of its own is the
        // pull request body its CLI is handed; it writes nothing. In the Toolkit repository it walks the
        // hook load graph through the graph reader, which loads only Node's own modules, starts only git
        // with read-only subcommands, and only reads files.
        const scope = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-auto-merge-eligible.cjs'), 'utf8');
        assert.deepEqual([...scope.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'node:fs'", "'node:path'", "'node:child_process'", "'../../skills/github-program-reconciler/scripts/github-page.cjs'", "'../../skills/github-program-reconciler/scripts/owner-ask.cjs'", "'./toolkit-version.cjs'", "'./toolkit-governance-binding.cjs'", "'./toolkit-user-state.cjs'", "'./toolkit-hook-graph.cjs'", "'./toolkit-hook-graph.cjs'", "'../../skills/github-program-reconciler/scripts/required-checks.cjs'", "'./toolkit-governance-ready.cjs'"]);
        // The checks reader it asks whether a head is only a save loads nothing, reads no files and starts nothing.
        const checksReader = fs.readFileSync(path.join(root, 'skills', 'github-program-reconciler', 'scripts', 'required-checks.cjs'), 'utf8');
        assert.doesNotMatch(checksReader, /\brequire\s*\(|\bimport\s*\(|\bprocess\.|\bfetch\s*\(|\bfs\.|\bspawn|\bexec(?:Sync|File|FileSync)?\s*\(\s*['"`]|\.request\(/);
        // The page reader it reads a pull request body with loads nothing, reads no files and starts nothing.
        const pageReader = fs.readFileSync(path.join(root, 'skills', 'github-program-reconciler', 'scripts', 'github-page.cjs'), 'utf8');
        assert.doesNotMatch(pageReader, /\brequire\b|\bimport\b|\bprocess\b|\bfetch\b|\bfs\.|spawn|\bexec(?:Sync|File|FileSync)?\s*\(\s*['"`]/);
        const hookGraph = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-hook-graph.cjs'), 'utf8');
        // Its own loads are its top-level requires, and the only `require(` texts in it (its finding
        // messages name the call from the token they read): Node's own modules, its tokenizer, its form
        // readers and the names a file binds.
        assert.deepEqual([...hookGraph.matchAll(/^const [^=]+= require\(([^)]*)\)/gm)].map((match) => match[1].trim()), ["'node:fs'", "'node:path'", "'node:child_process'", "'./toolkit-js-tokens.cjs'", "'./toolkit-hook-graph-forms.cjs'", "'./toolkit-hook-graph-bindings.cjs'"]);
        assert.deepEqual([...hookGraph.matchAll(/\brequire\s*\(/g)].length, 6, 'six loads and no other require text');
        // The tokenizer loads nothing, reads no files and starts nothing.
        const tokens = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-js-tokens.cjs'), 'utf8');
        assert.doesNotMatch(tokens, /\brequire\b|\bimport\b|\bprocess\b|\bfetch\b|\bfs\.|spawn|exec/);
        // Nor does the reader of the names a file binds.
        const bindings = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-hook-graph-bindings.cjs'), 'utf8');
        assert.doesNotMatch(bindings, /\brequire\b|\bimport\b|\bprocess\b|\bfetch\b|\bfs\.|spawn|exec/);
        // The form readers load nothing, read no files and start nothing (they name require, import and
        // the launch words only as the text they read).
        const forms = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-hook-graph-forms.cjs'), 'utf8');
        assert.doesNotMatch(forms, /\brequire\s*\(|\bimport\s*\(|\bprocess\.\w|\bfetch\b|\bfs\.|\bspawn\w*\s*\(|\bexec\w*\s*\(|\bfork\s*\(|\bWorker\s*\(/);
        // It takes only spawnSync from child_process and calls it once, for git (its other spawn and fork
        // texts are the names and messages of the edges it reads in other files).
        assert.match(hookGraph, /^const \{ spawnSync \} = require\('node:child_process'\);$/m);
        assert.deepEqual([...hookGraph.matchAll(/\bspawnSync\(([^,]*)/g)].map((match) => match[1].trim()), ["'git'"]);
        assert.deepEqual([...new Set([...hookGraph.matchAll(/this\.#git\(\['([\w-]+)'/g)].map((match) => match[1]))].sort(), ['cat-file', 'ls-tree']);
        assert.deepEqual([...new Set([...hookGraph.matchAll(/\bfs\.(\w+)/g)].map((match) => match[1]))].sort(), ['readFileSync', 'statSync']);
        assert.doesNotMatch(hookGraph, /\bimport\s*\(|\bfetch\s*\(|node:https?\b|node:net\b|\.request\(/);
        const userState = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-user-state.cjs'), 'utf8');
        assert.deepEqual([...userState.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'node:fs'", "'node:os'", "'node:path'", "'./toolkit-printed-path.cjs'", "'./toolkit-permissions.cjs'"]);
        assert.deepEqual([...new Set([...userState.matchAll(/\bfs\.(\w+)/g)].map((match) => match[1]))].sort(), ['existsSync', 'readFileSync']);
        assert.match(scope, /require\('\.\/toolkit-governance-binding\.cjs'\)\.BINDING_READ_LIMIT;/);
        const versionReader = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-version.cjs'), 'utf8');
        assert.deepEqual([...versionReader.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), ["'node:fs'", "'node:path'"]);
        assert.deepEqual([...new Set([...scope.matchAll(/\bfs\.(\w+)/g)].map((match) => match[1]))], ['readFileSync']);
        assert.deepEqual([...scope.matchAll(/(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\s*\(([^,]*)/g)].map((match) => match[1].trim()), ["'git'"]);
        const subcommands = new Set([...scope.matchAll(/\bgit\(cwd, \['([\w-]+)'/g)].map((match) => match[1]));
        assert.deepEqual([...subcommands].sort(), ['diff', 'merge-base', 'rev-parse', 'show']);
        assert.doesNotMatch(scope, /\bimport\s*\(|\bfetch\s*\(|node:https?\b|node:net\b/);
        // The copy proof it loads for a refresh's standing merge starts only git, with read-only
        // subcommands, and takes from the refresh module only its snapshot, its render of the changes
        // and two names: never the code that writes to GitHub.
        const proof = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-copies-proof.cjs'), 'utf8');
        assert.deepEqual([...new Set([...proof.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()))].sort(), ["'./toolkit-auto-merge-eligible.cjs'", "'./toolkit-cloud-workflows-refresh.cjs'", "'./toolkit-cloud-workflows.cjs'", "'./toolkit-copies-receipt.cjs'", "'./toolkit-governance-state.cjs'", "'./toolkit-printed-path.cjs'", "'./toolkit-user-state.cjs'", "'node:child_process'", "'node:fs'", "'node:path'"]);
        assert.deepEqual([...proof.matchAll(/(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\s*\(([^,]*)/g)].map((match) => match[1].trim()), ["'git'"]);
        assert.deepEqual([...new Set([...proof.matchAll(/\bgit\([\w.#]+, \['([\w-]+)'/g)].map((match) => match[1]))].sort(), ['cat-file', 'diff', 'log', 'merge-base', 'rev-parse']);
        assert.deepEqual([...new Set([...proof.matchAll(/(?<![\w-])refresh\.(\w+)/g)].map((match) => match[1]))].sort(), ['BranchSnapshot', 'GUARD_CONFIG', 'TITLE', 'changes']);
        assert.doesNotMatch(proof, /\bimport\s*\(|\bfetch\s*\(|node:https?\b|node:net\b|ghApi|publish|refreshPr/);
        // The proof's receipt store loads only Node's file and path modules and the user-state folder's
        // path, starts nothing and writes only its own file in that folder.
        const receipts = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-copies-receipt.cjs'), 'utf8');
        assert.deepEqual([...new Set([...receipts.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()))].sort(), ["'./toolkit-user-state.cjs'", "'node:fs'", "'node:path'"]);
        assert.doesNotMatch(receipts, /\bimport\s*\(|child_process|(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\s*\(|\bfetch\s*\(|node:https?\b|node:net\b|\.request\(/);
        // The shell-call reader it loads, and the scans of a command's layout of what it prints into a shell and of the programs in front of it that one loads, only read their input.
        for (const [file, loads] of [['toolkit-shell-call.cjs', ["'node:os'", "'node:path'", "'./toolkit-shell-layout.cjs'", "'./toolkit-shell-piped.cjs'", "'./toolkit-shell-wrappers.cjs'"]], ['toolkit-shell-layout.cjs', []], ['toolkit-shell-piped.cjs', ["'node:path'", "'./toolkit-shell-layout.cjs'"]], ['toolkit-shell-wrappers.cjs', ["'node:path'", "'./toolkit-shell-layout.cjs'"]]]) {
          const reader = fs.readFileSync(path.join(root, 'repo', 'scripts', file), 'utf8');
          assert.deepEqual([...reader.matchAll(/\brequire\s*\(([^)]*)\)/g)].map((match) => match[1].trim()), loads);
          assert.doesNotMatch(reader, /\bimport\s*\(|child_process|(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\s*\(|\bfetch\s*\(|node:https?\b|node:net\b/);
        }
        // The standalone shell diagnostic must not gain file, subprocess or network imports.
        const diagnostic = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-session-shell-check.cjs'), 'utf8');
        assert.doesNotMatch(diagnostic, /\brequire\b|\bimport\b/);
        continue;
      }
      // The landing reader names merge commands only to find them in a command's text. Proof: it loads
      // only the shell-call reader (checked above), reads no file, and starts and asks for nothing.
      if (path.relative(root, full).split(path.sep).join('/') === 'repo/scripts/toolkit-landing-reader.cjs') {
        const source = fs.readFileSync(full, 'utf8');
        assert.deepEqual([...source.matchAll(/\brequire\s*\(([^)]*)\)/g)].map(match => match[1].trim()), ["'./toolkit-shell-call.cjs'"]);
        assert.doesNotMatch(source, /\bimport\s*\(|\bprocess\.|child_process|(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\s*\(|\bfs\b|\bfetch\s*\(|node:https?\b|node:net\b|\.request\(/);
        continue;
      }
      // The merge train's land prints the merge command for the agent to run (merge_step), so the merge
      // guard asks the owner, or after their yes; the script itself never runs a merge. Proof:
      // the command text appears once, as mergeStep's printed template, the script starts only git,
      // the manifest's bump command and read-only `gh api`, and it holds no other merge text.
      if (path.relative(root, full).split(path.sep).join('/') === 'repo/scripts/toolkit-merge-train.cjs') {
        // LF first: a CRLF checkout (Windows CI) must read the same lines and function bounds.
        const source = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
        const named = source.split('\n').filter(line => /gh\s+pr\s+merge/i.test(line)).map(line => line.trim());
        // Its merge text comes from the landing commands module (proved below), in one line.
        assert.deepEqual(named, []);
        assert.deepEqual(source.split('\n').filter(line => line.includes('LandingCommands.merge(')).map(line => line.trim()), ["const command = `${LandingCommands.merge(merge.pr, merge.head)} (alone, in this repository's folder)`;"]);
        const step = source.slice(source.indexOf('function mergeStep('), source.indexOf('\n}\n', source.indexOf('function mergeStep(')));
        assert.deepEqual(step.split('\n').filter(line => line.includes('${command}')).map(line => line.trim().startsWith('if (merge.route') || line.trim().startsWith('return ')), [true, true], 'the command is only returned as text');
        assert.deepEqual([...source.matchAll(/\bspawnSync\(\s*([^,]+),\s*(\[?[^,\]]*)/g)].map(match => [match[1].trim(), match[2].trim()]), [['\'git\'', 'args'], ['argv[0]', 'argv.slice(1)'], ['\'gh\'', "['api'"]], 'git, the bump command, and a read-only gh api read of a pull request');
        // Its check reads (the train head's and main's) go through the finder's readCommitChecks, whose
        // only process is ghPages: a paginated gh api GET with no --method.
        const finderSource = fs.readFileSync(path.join(root, 'repo', 'scripts', 'toolkit-merge-train-finder.cjs'), 'utf8').replace(/\r\n/g, '\n');
        assert.deepEqual([...source.matchAll(/\bfinder\.(readCommitChecks|liveChecks)\(/g)].map(match => match[1]).sort(), ['liveChecks', 'readCommitChecks'], 'check reads go through the finder');
        const readChecks = finderSource.slice(finderSource.indexOf('function readCommitChecks('), finderSource.indexOf('\n}\n', finderSource.indexOf('function readCommitChecks(')));
        assert.deepEqual([...readChecks.matchAll(/\b(spawnSync|ghPages)\(/g)].map(match => match[1]), ['ghPages', 'ghPages', 'ghPages'], 'readCommitChecks starts nothing but ghPages');
        const pages = finderSource.slice(finderSource.indexOf('function ghPages('), finderSource.indexOf('\n}\n', finderSource.indexOf('function ghPages(')));
        assert.deepEqual([...pages.matchAll(/\bspawn(?:Sync)?\(([^)]*\])/g)].map(match => match[1]), ["'gh', ['api', '--paginate', '--jq', jq, endpoint]"], 'ghPages runs one gh api GET');
        assert.doesNotMatch(source, /(?<![.\w])(?:spawn|exec|execFile|fork|execSync|execFileSync)\s*\(|\bimport\s*\(|\bfetch\s*\(|node:https?\b|enablePullRequestAutoMerge|merge\s+--auto\b|--auto-merge\b/i);
        continue;
      }
      // The landing commands module builds the landing commands as text for an agent to run, the merge
      // through the merge hold; it runs nothing. Proof: the merge text appears once, as its template, it
      // loads only the user-state and permission modules (read only), and it starts no process.
      if (path.relative(root, full).split(path.sep).join('/') === 'repo/scripts/toolkit-landing-commands.cjs') {
        const source = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
        const named = source.split('\n').filter(line => /gh\s+pr\s+merge/i.test(line)).map(line => line.trim());
        assert.deepEqual(named, ["static merge(pr, head) { return `gh pr merge ${pr} --merge --match-head-commit ${head}`; }"]);
        assert.deepEqual([...new Set([...source.matchAll(/\brequire\s*\(([^)]*)\)/g)].map(match => match[1].trim()))].sort(), ["'./toolkit-permissions.cjs'", "'./toolkit-printed-path.cjs'", "'./toolkit-user-state.cjs'"]);
        assert.doesNotMatch(source, /child_process|(?<![.\w])(?:spawn|exec|execFile|fork|execSync|execFileSync|spawnSync)\s*\(|\bimport\s*\(|\bfetch\s*\(|node:https?\b|\.request\(|enablePullRequestAutoMerge|merge\s+--auto\b|--auto-merge\b/i);
        continue;
      }
      // The refresh landing check prints the pinned merge command for the controller to run, so the
      // merge hold checks it; the script never runs a merge. Proof: the command text appears only in
      // its header and as the one printed template, it starts only git (a fetch and a rev-parse), and
      // every GitHub read passes no method, so each is a GET.
      if (path.relative(root, full).split(path.sep).join('/') === 'repo/scripts/toolkit-cloud-workflows-land.cjs') {
        const source = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
        const named = source.split('\n').filter(line => /gh\s+pr\s+merge/i.test(line)).map(line => line.trim());
        assert.deepEqual(named, ['//   land      every condition holds: run `gh pr merge N --merge --match-head-commit <full head>` from', 'const merge = `gh pr merge ${pr.number} --merge --match-head-commit ${head}`;']);
        assert.deepEqual([...source.matchAll(/\bspawnSync\(\s*([^,]+),\s*\[\s*'([\w-]+)'/g)].map(match => [match[1].trim(), match[2]]), [["'git'", 'fetch'], ["'git'", 'rev-parse']]);
        assert.doesNotMatch(source, /\bmethod\b|(?<![.\w])(?:spawn|exec|execFile|fork|execSync|execFileSync)\s*\(|\bimport\s*\(|\bfetch\s*\(|node:https?\b|enablePullRequestAutoMerge|merge\s+--auto\b|--auto-merge\b/i);
        continue;
      }
      // The permission blocks' auto mode rule names the exact merge command for Claude Code's auto mode
      // classifier to read (#827); it is settings text the owner applies, never run. Proof: the command
      // text appears only in that rule, and the file starts no process of its own.
      if (path.relative(root, full).split(path.sep).join('/') === 'repo/scripts/toolkit-permissions.cjs') {
        const source = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
        const named = source.split('\n').filter(line => /gh\s+pr\s+merge/i.test(line));
        assert.deepEqual(named.map(line => line.startsWith('const AUTO_MODE_ALLOW = Object.freeze([`${AUTO_MODE_MARK}merging a pull request with exactly \\`gh pr merge <number> --merge --match-head-commit <full commit>\\` is allowed when')), [true]);
        assert.doesNotMatch(source, /(?<![.\w])(?:spawn|exec|execFile|fork|execSync|execFileSync)\s*\(|\bimport\s*\(|\bfetch\s*\(|node:https?\b|enablePullRequestAutoMerge|merge\s+--auto\b|--auto-merge\b/i);
        continue;
      }
      // The governance bank's Agents lines after the turn-on, after the turn-off and for a pull request the
      // summary or an answer prepared tell the agent to merge that pull request through the merge hold, so
      // the owner's own approval lands it; the bank never runs a merge. Proof: the command text appears only
      // in those three templates, each an instruction that names the merge hold, and the file starts no
      // process and makes no network call.
      if (path.relative(root, full).split(path.sep).join('/') === 'repo/scripts/toolkit-governance-bank.cjs') {
        const source = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
        const named = source.split('\n').filter(line => /gh\s+pr\s+merge/i.test(line));
        assert.deepEqual(named.map(line => /^const (agentsAfterTurnO(?:n|ff)|agentsMerge) = (?:number|\(number, ticket\)) => `Agents: this line is for you alone\./.exec(line)?.[1]), ['agentsAfterTurnOn', 'agentsAfterTurnOff', 'agentsMerge'], 'three lines name the merge command: the turn-on, turn-off and prepared pull request Agents lines');
        for (const line of named) assert.match(line, /merge it with gh pr merge \$\{number\} --merge and do what Toolkit's merge hold says: the owner approves the merge there, never you\./);
        assert.doesNotMatch(source, /child_process|(?<![.\w])(?:spawn|exec|execFile|fork|execSync|execFileSync|spawnSync)\s*\(|\bimport\s*\(|\bfetch\s*\(|node:https?\b|enablePullRequestAutoMerge|merge\s+--auto\b|--auto-merge\b/i);
        continue;
      }
      const text = fs.readFileSync(full, 'utf8');
      if (/gh\s+pr\s+merge|enablePullRequestAutoMerge|merge\s+--auto\b|--auto-merge\b/i.test(text)) hits.push(path.relative(root, full));
    }
  };
  for (const dir of ['repo/scripts', 'skills', '.claude-plugin', '.codex-plugin']) walk(path.join(root, dir));
  assert.deepEqual(hits, []);
});
