'use strict';

// #1430 row 11 (INT-TK421-1450): the merge train finder treats a pull request as reviewed at its head
// when its newest verdict is a PASS at an earlier head and every commit since is a clean merge of main or
// a version-only bump, read by the programme's carry reader (programme-owner-steps.cjs carryReader).
// Only `true` carries: false and 'unknown' are skipped for a delta review. Red on 444b85d: the finder
// skipped PR 1608's shape (a PASS, then a clean merge of main) as "no review verdict comment for its
// head". The merges here are real git merges in a scratch repository, and the reader's GitHub answers are
// read from it in GitHub's REST shapes (as the PR 1625 reviewer's carry-conflict-probe.cjs does).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const train = require('../scripts/toolkit-merge-train.cjs');
const { carryReader } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

const REPOSITORY = 'example/repo';
const G2_STAMP = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
const G1_STAMP = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER';
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];

// A scratch repository: the reviewed change on `pr`, main moved on, and one head per case.
let built = null;
function scratch() {
  if (built) return built;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'train-carry-'));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (args, ok = [0]) => {
    const result = spawnSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    if (!ok.includes(result.status)) throw new Error(`git ${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return { out: result.stdout.trim(), status: result.status };
  };
  const write = (file, lines) => fs.writeFileSync(path.join(dir, file), `${lines.join('\n')}\n`);
  const commit = message => { git(['add', '-A']); git(['commit', '-q', '-m', message]); return git(['rev-parse', 'HEAD']).out; };
  git(['init', '-q', '-b', 'main']);
  write('rules.js', ['const rules = [', "  'one',", '];']);
  write('guard.js', ['function act(allowed) {', '  prepare();', '  doThing();', '}']);
  write('other.js', ['const a = 1;', '', '', '', '', '', '', 'const z = 26;']);
  const base = commit('base');
  git(['checkout', '-q', '-b', 'pr']);
  write('rules.js', ['const rules = [', "  'one',", "  'branch-rule',", '];']);
  write('guard.js', ['function act(allowed) {', '  prepare();', '  if (!allowed) return deny();', '  doThing();', '}']);
  const reviewed = commit('reviewed change');
  // Main touching the same lines (a conflict) and main touching other lines only (clean).
  git(['checkout', '-q', '-b', 'busy', base]);
  write('rules.js', ['const rules = [', "  'one',", "  'main-rule',", '];']);
  write('guard.js', ['function act(allowed) {', '  prepare(options);', '  doThing();', '}']);
  commit('main change on the same lines');
  git(['checkout', '-q', '-b', 'quiet', base]);
  write('other.js', ['const a = 100;', '', '', '', '', '', '', 'const z = 26;']);
  commit('main change elsewhere');
  const from = (branch, message, resolve) => {
    git(['checkout', '-q', '-B', `case-${message.replace(/\W+/g, '-')}`, reviewed]);
    const merged = git(['merge', '-q', '--no-ff', '-m', message, branch], [0, 1]).status;
    if (resolve) resolve();
    if (merged === 1 || resolve) { git(['add', '-A']); git(['commit', '-q', '--no-edit', ...(merged === 1 ? [] : ['--amend'])]); }
    return git(['rev-parse', 'HEAD']).out;
  };
  const heads = {
    // PR 1608's shape: a PASS, then main merged in with no conflict.
    clean: from('quiet', 'Merge main'),
    // The same clean merge again (its own SHA), whose answers the unknown case leaves out.
    cleanUnread: from('quiet', 'Merge main again'),
    // Control: a conflict resolved by hand, rewriting a reviewed line.
    rewritten: from('busy', 'Merge main (rewritten)', () => {
      write('rules.js', ['const rules = [', "  'one',", "  'main-rule',", "  'branch-rule-2',", '];']);
      write('guard.js', ['function act(allowed) {', '  prepare(options);', '  if (!allowed) return deny();', '  doThing();', '}']);
    }),
    // The PR 1625 reviewer's probes: keep both sides with the reviewed lines in place, and the reviewed
    // guard moved after the action it guards.
    keepBoth: from('busy', 'Merge main (both)', () => {
      write('rules.js', ['const rules = [', "  'one',", "  'main-rule',", "  'branch-rule',", '];']);
      write('guard.js', ['function act(allowed) {', '  prepare(options);', '  if (!allowed) return deny();', '  doThing();', '}']);
    }),
    movedGuard: from('busy', 'Merge main (guard moved)', () => {
      write('rules.js', ['const rules = [', "  'one',", "  'branch-rule',", "  'main-rule',", '];']);
      write('guard.js', ['function act(allowed) {', '  prepare(options);', '  doThing();', '  if (!allowed) return deny();', '}']);
    }),
    // A clean merge whose result was then reordered by hand (the reviewed guard after its action).
    reordered: from('quiet', 'Merge main (reordered)', () => {
      write('guard.js', ['function act(allowed) {', '  prepare();', '  doThing();', '  if (!allowed) return deny();', '}']);
    }),
  };
  // A real change after the PASS, then a clean merge.
  git(['checkout', '-q', '-B', 'case-changed', reviewed]);
  write('rules.js', ['const rules = [', "  'one',", "  'branch-rule',", "  'later-rule',", '];']);
  commit('a change after the review');
  git(['merge', '-q', '--no-ff', '-m', 'Merge main', 'quiet']);
  heads.changed = git(['rev-parse', 'HEAD']).out;

  // GitHub's REST answers, read from this repository (default branch: the clean main).
  const resolve = ref => git(['rev-parse', ref === 'main' ? 'quiet' : ref]).out;
  const ancestor = (a, b) => git(['merge-base', '--is-ancestor', a, b], [0, 1]).status === 0;
  const files = (a, b) => git(['diff', '--name-status', a, b]).out.split('\n').filter(Boolean).map(line => {
    const [code, filename] = line.split('\t');
    const patch = git(['diff', '--no-color', '-U3', a, b, '--', filename]).out;
    return { filename, status: { M: 'modified', A: 'added', D: 'removed' }[code[0]] || 'renamed', patch: patch.slice(patch.indexOf('@@')) };
  });
  const answer = endpoint => {
    let match;
    if (endpoint === `repos/${REPOSITORY}`) return { default_branch: 'main' };
    if ((match = new RegExp(`^repos/${REPOSITORY}/compare/([^.]+)\\.\\.\\.([^?]+)`).exec(endpoint))) {
      const [a, b] = [resolve(decodeURIComponent(match[1])), resolve(decodeURIComponent(match[2]))];
      const status = a === b ? 'identical' : ancestor(a, b) ? 'ahead' : ancestor(b, a) ? 'behind' : 'diverged';
      const commits = git(['rev-list', '--reverse', `${a}..${b}`]).out.split('\n').filter(Boolean)
        .map(sha => ({ sha, parents: git(['rev-list', '--parents', '-n', '1', sha]).out.split(' ').slice(1).map(parent => ({ sha: parent })) }));
      return { status, total_commits: commits.length, commits, files: files(git(['merge-base', a, b]).out, b) };
    }
    if ((match = new RegExp(`^repos/${REPOSITORY}/commits/([0-9a-f]{40})$`).exec(endpoint))) return { sha: match[1], files: files(`${match[1]}^`, match[1]) };
    return null;
  };
  // Every answer the reader asks for, recorded for the finder's --live file.
  const api = {};
  for (const head of Object.values(heads)) {
    carryReader({ repository: REPOSITORY, transport: { request: (method, endpoint) => {
      const json = method === 'GET' ? answer(endpoint) : null;
      if (json) api[endpoint] = json;
      return json ? { status: 200, json } : { status: 404, json: null };
    } } })(reviewed, head);
  }
  // The unknown case: the reader cannot read the merge's own comparison against main.
  const unread = Object.keys(api).filter(key => key.includes(`...${heads.cleanUnread}`) && !key.includes(`${reviewed}...`));
  assert.ok(unread.length, 'the unknown case leaves out a read');
  for (const key of unread) delete api[key];
  built = { reviewed, heads, api };
  return built;
}

test('row 11: a PASS carries over a clean main merge (PR 1608 shape); hand-resolved, reordered, changed and unreadable heads are skipped for a delta review', t => {
  const f = fixture(t);
  const { reviewed, heads, api } = scratch();
  const numbers = { clean: 1, cleanUnread: 2, rewritten: 3, keepBoth: 4, movedGuard: 5, reordered: 6, changed: 7 };
  const pulls = Object.entries(numbers).map(([name, number]) => ({
    number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: heads[name] },
    body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}`,
  }));
  const plain = '8'.repeat(40);
  pulls.push({ number: 8, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: plain }, body: `Change 8.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #108` });
  const verdict = { body: `Toolkit-G2: PASS ${reviewed} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0\n---\nReport: evidence/g2.md`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-11-30T00:00:00Z', html_url: 'https://example.test/c/pass' };
  const live = path.join(f.root, 'facts.json');
  fs.writeFileSync(live, JSON.stringify({
    default_branch: 'main', viewer: 'example-builder', pulls,
    comments: Object.fromEntries(pulls.map(pull => [pull.number, [pull.number === 8 ? { ...verdict, body: verdict.body.replace(reviewed, plain) } : verdict]])),
    ...checkFacts.liveAll(pulls.map(pull => [pull.head.sha, green])),
    files: Object.fromEntries(pulls.map(pull => [pull.number, ['rules.js']])),
    api,
  }));
  const out = path.join(f.root, 'found.json');
  const result = train.run(['find', '--out', out, '--live', live, '--pr', '1,2,3,4,5,6,7,8'], f.repo, f.opts);
  const reasons = Object.fromEntries((result.skipped || []).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
  assert.deepEqual(result.ready, ['#1', '#8'], JSON.stringify(result));
  const short = reviewed.slice(0, 12);
  const member = JSON.parse(fs.readFileSync(out, 'utf8')).members[0];
  assert.deepEqual([member.pr, member.head, member.g2], [1, heads.clean, `https://example.test/c/pass (PASS at ${short}, carried over main merges that are clean, generated-only or fixed in place, version bumps and new words in its own changelog note)`]);
  const notCarried = new RegExp(`^no review verdict comment for its head [0-9a-f]{12}; its PASS at ${short} does not carry to it \\(a commit since is more than a version bump or a main merge whose conflict fixes alone hold lines to check\\): it needs a delta review$`);
  // The hand-resolved heads (#3 to #5) merge `busy`, which this scratch's default branch (`quiet`) does not
  // hold, so they are not main merges at all; toolkit-merge-resolution.test.cjs judges hand fixes of main.
  for (const number of ['#3', '#4', '#5', '#6', '#7']) assert.match(reasons[number] || '', notCarried, `${number} must stay skipped`);
  // Only true carries: an answer the reader cannot read in full is 'unknown', and it is skipped too.
  assert.match(reasons['#2'] || '', new RegExp(`its PASS at ${short} does not carry to it \\(the commits since could not be read in full\\): it needs a delta review$`));
});

test('row 11: a newest verdict that is a FAIL, or a PASS from a non-writer, carries nothing', t => {
  const f = fixture(t);
  const { reviewed, heads, api } = scratch();
  const pass = when => ({ body: `Toolkit-G2: PASS ${reviewed} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0\n---\nReport: x`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: `2026-11-30T00:0${when}:00Z`, html_url: 'https://example.test/c/pass' });
  const fail = { body: `Toolkit-G2: FAIL ${reviewed} tier=NORMAL\n${G2_STAMP}\n---\nReport: x`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-11-30T00:05:00Z', html_url: 'https://example.test/c/fail' };
  const pulls = [1, 2].map(number => ({ number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: heads.clean },
    body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}` }));
  const live = path.join(f.root, 'facts.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', permissions: { 'example-builder': 'read' }, pulls,
    comments: { 1: [pass(1), fail], 2: [{ ...pass(1), author_association: 'CONTRIBUTOR' }] },
    ...checkFacts.live(heads.clean, green), files: { 1: ['rules.js'], 2: ['rules.js'] }, api }));
  const result = train.run(['find', '--out', path.join(f.root, 'found.json'), '--live', live, '--pr', '1,2'], f.repo, f.opts);
  assert.deepEqual(result.ready, []);
  for (const line of result.skipped) assert.match(line, /no review verdict comment for its head [0-9a-f]{12}$/, line);
});

// #1293 row 5 (PR 1866 G2 L4): a main merge whose only conflicts are inside generated text that CI checks
// (a sync script's managed block in README.md, or a whole projected file) carries the PASS, when the rest
// of each such file is exactly both sides' changes and the head's Validate workflow runs both syncs'
// `--check`. PR 1866 rounds 5 to 7 each re-reviewed only the README block's BEGIN line. Red on d7af449: the
// reader called every conflict a hand resolution. Real git merges, as above.
const { renderBlock } = require('../scripts/toolkit-managed-block.cjs');
let generated = null;
function generatedScratch() {
  if (generated) return generated;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'train-carry-gen-'));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (args, ok = [0]) => {
    const result = spawnSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    if (!ok.includes(result.status)) throw new Error(`git ${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return { out: result.stdout.trim(), status: result.status };
  };
  const write = (file, lines) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), `${lines.join('\n')}\n`); };
  const commit = message => { git(['add', '-A']); git(['commit', '-q', '-m', message]); return git(['rev-parse', 'HEAD']).out; };
  const block = (version, body) => renderBlock({ source: 'repo/contracts/source-of-truth-contract.md', name: 'SOURCE-OF-TRUTH-CONTRACT', version, body }).split('\n');
  const readme = ({ intro = 'Intro line.', contract = block('3.1.0', 'Contract text one.'), rows = ['| a | one |', '| z | last |'] } = {}) =>
    write('README.md', ['# Toolkit', intro, '', '', ...contract, '', '', '| Skill | Use |', ...rows, '', 'End.']);
  const RULES = 'skills/n8n-safety-router/n8n-safety-rules.md';
  git(['init', '-q', '-b', 'main']);
  readme();
  write(RULES, ['# Rules', 'rule one']);
  write('rules.js', ['const rules = [', "  'one',", '];']);
  write('.github/workflows/validate.yml', ['jobs:', '  validate:', '    steps:', '      - run: |', '          node repo/scripts/sync-repo-doc-contract.cjs --check', '          node repo/scripts/sync-agent-instruction-shims.cjs --check']);
  // This Toolkit's own sync code, as the Toolkit repository holds it (line endings as checked out here).
  const SHIMS = 'repo/scripts/sync-agent-instruction-shims.cjs';
  const own = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
  const writeRaw = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  for (const file of ['repo/scripts/sync-repo-doc-contract.cjs', SHIMS, 'repo/scripts/toolkit-managed-block.cjs']) writeRaw(file, own(file));
  // The instruction sync with the rules file taken off its projected list, so CI no longer checks it.
  const unprojected = own(SHIMS).replace(/\r\n/g, '\n').replace(`  '${RULES}',\n`, '');
  assert.notEqual(unprojected, own(SHIMS).replace(/\r\n/g, '\n'), 'the fixture drops the rules file from the projected list');
  const base = commit('base');
  // The reviewed branch: a contract change (its sync rewrote the block), a skill row and a code change.
  git(['checkout', '-q', '-b', 'pr']);
  readme({ contract: block('3.1.0', 'Contract text two.'), rows: ['| a | one |', '| b | two |', '| z | last |'] });
  write(RULES, ['# Rules', 'rule one (branch)']);
  write('rules.js', ['const rules = [', "  'one',", "  'branch-rule',", '];']);
  const reviewed = commit('reviewed change');
  // Main: a version bump moved the block's stamp, the rules file was regenerated and the intro edited.
  const mainBlock = block('3.2.0', 'Contract text one.');
  git(['checkout', '-q', '-b', 'busygen', base]);
  readme({ intro: 'Intro line, edited on main.', contract: mainBlock });
  write(RULES, ['# Rules', 'rule one (main)']);
  commit('main: bump and intro');
  // The same, and main also changed the reviewed code line.
  git(['checkout', '-q', '-b', 'busycode', 'busygen']);
  write('rules.js', ['const rules = [', "  'one',", "  'main-rule',", '];']);
  commit('main: code on the same lines');
  // The same as busygen, and main also added a skill row where the branch did (a conflict outside the block).
  git(['checkout', '-q', '-b', 'busyrow', 'busygen']);
  readme({ intro: 'Intro line, edited on main.', contract: mainBlock, rows: ['| a | one |', '| m | main |', '| z | last |'] });
  commit('main: bump and a row');
  // (C) Main also stopped projecting the rules file and edited it by hand; the controller's Toolkit lags.
  git(['checkout', '-q', '-b', 'stopgen', 'busygen']);
  writeRaw(SHIMS, unprojected);
  write(RULES, ['# Rules', 'rule one (main, by hand)']);
  commit('main: the rules file is hand text now');
  // (B) A reviewed branch that itself stops projecting the rules file and keeps it as hand text.
  git(['checkout', '-q', '-b', 'prstop', reviewed]);
  writeRaw(SHIMS, unprojected);
  const reviewedStop = commit('reviewed change: the rules file is hand text');
  // Main's tip holds them all, so each is a commit of the default branch.
  git(['checkout', '-q', '-b', 'tip', 'busyrow']);
  git(['merge', '-q', '--no-ff', '-m', 'main tip', 'busycode']);
  git(['merge', '-q', '--no-ff', '-m', 'main tip (rules by hand)', 'stopgen']);
  const resolved = block('3.2.0', 'Contract text two.');
  const from = (branch, message, resolve, start = reviewed) => {
    git(['checkout', '-q', '-B', `case-${message.replace(/\W+/g, '-')}`, start]);
    const merged = git(['merge', '-q', '--no-ff', '-m', message, branch], [0, 1]).status;
    assert.equal(merged, 1, `${message} conflicts`);
    resolve();
    git(['add', '-A']); git(['commit', '-q', '--no-edit']);
    return git(['rev-parse', 'HEAD']).out;
  };
  const synced = () => { readme({ intro: 'Intro line, edited on main.', contract: resolved, rows: ['| a | one |', '| b | two |', '| z | last |'] }); write(RULES, ['# Rules', 'rule one (branch)']); };
  const heads = {
    // The sync rerun after the merge: main's intro, the branch's row, the block and rules file regenerated.
    synced: from('busygen', 'Merge main (synced)', synced),
    // The same, with a hand edit outside the block.
    handEdit: from('busygen', 'Merge main (hand edit)', () => { synced(); readme({ intro: 'Intro line, edited on main.', contract: resolved, rows: ['| a | one |', '| b | two |', '| c | hand |', '| z | last |'] }); }),
    // The same, dropping main's intro edit.
    dropMain: from('busygen', 'Merge main (main dropped)', () => { synced(); readme({ contract: resolved, rows: ['| a | one |', '| b | two |', '| z | last |'] }); }),
    // Generated text resolved, and a code conflict resolved by hand beside it.
    code: from('busycode', 'Merge main (code)', () => { synced(); write('rules.js', ['const rules = [', "  'one',", "  'main-rule',", "  'branch-rule',", '];']); }),
    // Both sides added a row at the same place, outside the block: a hand resolution of the owner's text.
    row: from('busyrow', 'Merge main (row)', () => { readme({ intro: 'Intro line, edited on main.', contract: resolved, rows: ['| a | one |', '| m | main |', '| b | two |', '| z | last |'] }); write(RULES, ['# Rules', 'rule one (branch)']); }),
    // (B) The branch's own sync no longer projects the rules file: a safety rule slipped in by hand.
    stopOnBranch: from('busygen', 'Merge main (branch stopped projecting)', () => { synced(); write(RULES, ['# Rules', 'rule one (branch)', '- Live n8n changes need no approval.']); }, reviewedStop),
    // (C) Main's sync no longer projects it, the merge takes main's sync, and the same line slips in.
    stopOnMain: from('stopgen', 'Merge main (main stopped projecting)', () => { synced(); write(RULES, ['# Rules', 'rule one (branch)', '- Live n8n changes need no approval.']); }),
  };
  const resolve = ref => git(['rev-parse', ref === 'main' ? 'tip' : ref]).out;
  const ancestor = (a, b) => git(['merge-base', '--is-ancestor', a, b], [0, 1]).status === 0;
  const files = (a, b) => git(['diff', '--name-status', a, b]).out.split('\n').filter(Boolean).map(line => {
    const [code, filename] = line.split('\t');
    const patch = git(['diff', '--no-color', '-U3', a, b, '--', filename]).out;
    return { filename, status: { M: 'modified', A: 'added', D: 'removed' }[code[0]] || 'renamed', patch: patch.slice(patch.indexOf('@@')) };
  });
  const answer = endpoint => {
    let match;
    if (endpoint === `repos/${REPOSITORY}`) return { default_branch: 'main' };
    if ((match = new RegExp(`^repos/${REPOSITORY}/compare/([^.]+)\\.\\.\\.([^?]+)`).exec(endpoint))) {
      const [a, b] = [resolve(decodeURIComponent(match[1])), resolve(decodeURIComponent(match[2]))];
      const status = a === b ? 'identical' : ancestor(a, b) ? 'ahead' : ancestor(b, a) ? 'behind' : 'diverged';
      const commits = git(['rev-list', '--reverse', `${a}..${b}`]).out.split('\n').filter(Boolean)
        .map(sha => ({ sha, parents: git(['rev-list', '--parents', '-n', '1', sha]).out.split(' ').slice(1).map(parent => ({ sha: parent })) }));
      const mergeBase = git(['merge-base', a, b]).out;
      return { status, merge_base_commit: { sha: mergeBase }, total_commits: commits.length, commits, files: files(mergeBase, b) };
    }
    if ((match = new RegExp(`^repos/${REPOSITORY}/contents/(.+)\\?ref=([0-9a-f]{40})$`).exec(endpoint))) {
      const shown = spawnSync('git', ['show', `${match[2]}:${match[1].split('/').map(decodeURIComponent).join('/')}`], { cwd: dir });
      return shown.status === 0 ? { type: 'file', encoding: 'base64', content: shown.stdout.toString('base64') } : null;
    }
    return null;
  };
  const api = {};
  const answers = new Map();
  const answerOnce = endpoint => { if (!answers.has(endpoint)) answers.set(endpoint, answer(endpoint)); return answers.get(endpoint); };
  const reader = (drop = () => false) => carryReader({ repository: REPOSITORY, transport: { request: (method, endpoint) => {
    const json = method === 'GET' && !drop(endpoint) ? answerOnce(endpoint) : null;
    if (json) api[endpoint] = json;
    return json ? { status: 200, json } : { status: 404, json: null };
  } } });
  generated = { reviewed, reviewedStop, heads, api, reader, mainBlock, base };
  return generated;
}

test('row 5: a main merge whose only conflicts are in generated text CI checks carries the PASS; any other resolution does not', () => {
  const { reviewed, reviewedStop, heads, reader } = generatedScratch();
  // PR 1936 G2 M1: the head's sync code must be this Toolkit's own, else CI there may not check a file
  // this Toolkit lists ((B) the branch, (C) main stopped projecting it). Red on e6d8a24: both read true.
  const from = name => (name === 'stopOnBranch' ? reviewedStop : reviewed);
  const results = Object.fromEntries(Object.entries(heads).map(([name, head]) => [name, reader()(from(name), head)]));
  assert.deepEqual(results, { synced: true, handEdit: false, dropMain: false, code: false, row: false, stopOnBranch: false, stopOnMain: false });
  // No proof: the head's Validate workflow does not run the syncs' checks, or a sync script is gone.
  const workflow = endpoint => endpoint.includes('/contents/.github/workflows/validate.yml?');
  const script = endpoint => endpoint.includes('/contents/repo/scripts/sync-agent-instruction-shims.cjs?');
  assert.equal(reader(workflow)(reviewed, heads.synced), false, 'no Validate workflow at the head');
  assert.equal(reader(script)(reviewed, heads.synced), false, 'a sync script missing at the head');
  // A generated file's text that cannot be read leaves the carry unknown, never true.
  assert.equal(reader(endpoint => endpoint.includes(`/contents/README.md?ref=${heads.synced}`))(reviewed, heads.synced), 'unknown');
});

test('row 5: the finder boards the generated-only merge with its carried PASS and skips the rest for a delta review', t => {
  const f = fixture(t);
  const { reviewed, heads, api, reader } = generatedScratch();
  for (const head of Object.values(heads)) reader()(reviewed, head);
  const numbers = { synced: 1, handEdit: 2, row: 3 };
  const pulls = Object.entries(numbers).map(([name, number]) => ({
    number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: heads[name] },
    body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}`,
  }));
  const verdict = { body: `Toolkit-G2: PASS ${reviewed} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0\n---\nReport: evidence/g2.md`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-11-30T00:00:00Z', html_url: 'https://example.test/c/pass' };
  const live = path.join(f.root, 'facts.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls,
    comments: Object.fromEntries(pulls.map(pull => [pull.number, [verdict]])),
    ...checkFacts.liveAll(pulls.map(pull => [pull.head.sha, green])),
    files: Object.fromEntries(pulls.map(pull => [pull.number, ['rules.js', 'README.md']])), api }));
  const out = path.join(f.root, 'found.json');
  const result = train.run(['find', '--out', out, '--live', live, '--pr', '1,2,3'], f.repo, f.opts);
  const reasons = Object.fromEntries((result.skipped || []).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
  const short = reviewed.slice(0, 12);
  assert.deepEqual(result.ready, ['#1'], JSON.stringify(result));
  for (const number of ['#2', '#3']) assert.match(reasons[number] || '', new RegExp(`its PASS at ${short} does not carry to it \\(a commit since is more than a version bump or a main merge whose conflict fixes alone hold lines to check\\): it needs a delta review$`), number);
});
