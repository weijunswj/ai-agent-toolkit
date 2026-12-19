'use strict';

// #1030 row 122: a passed review also carries over a commit that only rewords the pull request's own
// changelog note (PR 2203 at 4d0cc74 asked for a delta review of one sentence). A heading, the Title line, the
// "Older copies must update" section, a bullet added or dropped, another pull request's note or any other file
// still needs a review. The commits are real ones in a scratch repository, read by the programme's carry reader
// (programme-owner-steps.cjs carryReader) in GitHub's REST shapes, and by the finder from the same answers.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const train = require('../scripts/toolkit-merge-train.cjs');
const { wordingOnly } = require('../scripts/toolkit-version-at-merge.cjs');
const { carryReader } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

const REPOSITORY = 'example/repo';
// The builder's and the reviewer's route stamps, on the model the stack registry pins.
const MODEL = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(require('../contracts/controller-kernel/stack-registry-v3.json'))).routes.BUILDER.model;
const OWN = 'repo/docs/changelog.d/fix-body.md';
const OTHER = 'repo/docs/changelog.d/other-change.md';
const TEXT = [
  'Title: Body files',
  '### Fixed',
  '',
  '- **A refused body leaves no file behind:** it writes the file once every check passes.',
  '- **A missing origin refuses first:** it left its file behind too.',
  '',
  '### Older copies must update',
  '',
  '- **Governed repositories raise min_toolkit to this release:** it adds the finding code `WAIT_AGED`.',
];
const swapped = (line, text) => TEXT.map((was, index) => (index === line ? text : was));
const REWORDED = swapped(3, '- **A refused body leaves no file behind:** a file that was there before stays as it was.');

let built = null, folder = null;
// Registered here, so the folder outlives the first test that builds it.
test.after(() => folder && fs.rmSync(folder, { recursive: true, force: true }));
function scratch() {
  if (built) return built;
  const dir = folder = fs.mkdtempSync(path.join(os.tmpdir(), 'note-wording-'));
  const git = (args, ok = [0]) => {
    const result = spawnSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    if (!ok.includes(result.status)) throw new Error(`git ${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return { out: result.stdout, status: result.status };
  };
  const write = (file, lines) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), `${lines.join('\n')}\n`); };
  const commit = message => { git(['add', '-A']); git(['commit', '-q', '-m', message]); return git(['rev-parse', 'HEAD']).out.trim(); };
  git(['init', '-q', '-b', 'main']);
  write('src/body.js', ['one();']);
  commit('base');
  git(['checkout', '-q', '-b', 'pr']);
  write('src/body.js', ['two();']);
  write(OWN, TEXT);
  const reviewed = commit('reviewed change');
  // Main moved on, with another pull request's note on it.
  git(['checkout', '-q', 'main']);
  write('src/other.js', ['other();']);
  write(OTHER, ['### Fixed', '', '- **Another fix:** it reads once.']);
  commit('another pull request, merged');
  const after = (name, files, { from = reviewed, merge = false } = {}) => {
    git(['checkout', '-q', '-B', `case-${name}`, from]);
    for (const [file, lines] of Object.entries(files)) write(file, lines);
    if (Object.keys(files).length) commit(name);
    if (merge) git(['merge', '-q', '--no-ff', '-m', 'Merge main', 'main']);
    return git(['rev-parse', 'HEAD']).out.trim();
  };
  const heads = {
    wording: after('wording', { [OWN]: REWORDED }),
    heading: after('heading', { [OWN]: swapped(1, '### Added') }),
    code: after('code', { [OWN]: REWORDED, 'src/body.js': ['three();'] }),
  };
  heads.wordingThenMain = after('wording-then-main', {}, { from: heads.wording, merge: true });
  // The other note, on main already and reworded by this branch after it merged main.
  const merged = after('main', {}, { merge: true });
  heads.othersNote = after('others-note', { [OTHER]: ['### Fixed', '', '- **Another fix:** it reads twice.'] }, { from: merged });
  // A branch stacked on another pull request holds that one's note beside its own.
  const stacked = after('stacked', { [OTHER]: ['### Fixed', '', '- **Another fix:** it reads once.'] });
  heads.stackedNote = after('stacked-note', { [OTHER]: ['### Fixed', '', '- **Another fix:** it reads twice.'] }, { from: stacked });

  // A branch stacked on the reviewed pull request, with no note of its own: the one there is the lower one's.
  const above = after('above', { 'src/above.js': ['above();'] });
  heads.lowersNote = after('lowers-note', { [OWN]: REWORDED }, { from: above });
  // The lower one's note reworded by the lower one, with that branch stacked on it at its reviewed head.
  heads.underStack = heads.wording;

  const resolve = ref => git(['rev-parse', ref]).out.trim();
  const ancestor = (a, b) => git(['merge-base', '--is-ancestor', a, b], [0, 1]).status === 0;
  const files = (a, b) => git(['diff', '--name-status', a, b]).out.split('\n').filter(Boolean).map(line => {
    const [code, filename] = line.split('\t');
    const patch = git(['diff', '--no-color', '-U3', a, b, '--', filename]).out;
    return { filename, sha: git(['rev-parse', `${b}:${filename}`]).out.trim(), status: { M: 'modified', A: 'added', D: 'removed' }[code[0]], patch: patch.slice(patch.indexOf('@@')) };
  });
  const api = {}, missing = new Set();
  const answer = endpoint => {
    const rest = endpoint.slice(`repos/${REPOSITORY}`.length);
    let match;
    if (rest === '') return { default_branch: 'main' };
    if ((match = /^\/compare\/([^.]+)\.\.\.([^?]+)/.exec(rest))) {
      const [a, b] = match.slice(1).map(resolve);
      const commits = git(['rev-list', '--reverse', `${a}..${b}`]).out.split('\n').filter(Boolean)
        .map(sha => ({ sha, parents: git(['rev-list', '--parents', '-n', '1', sha]).out.trim().split(' ').slice(1).map(parent => ({ sha: parent })) }));
      const base = git(['merge-base', a, b]).out.trim();
      return { status: a === b ? 'identical' : ancestor(a, b) ? 'ahead' : ancestor(b, a) ? 'behind' : 'diverged', total_commits: commits.length, commits, merge_base_commit: { sha: base }, files: files(base, b) };
    }
    if ((match = /^\/commits\/([0-9a-f]{40})$/.exec(rest))) return { sha: match[1], files: files(`${match[1]}^`, match[1]) };
    if ((match = /^\/contents\/([^?]+)\?ref=(.+)$/.exec(rest))) return { encoding: 'base64', content: Buffer.from(git(['show', `${match[2]}:${match[1]}`]).out).toString('base64') };
    if ((match = /^\/commits\?sha=([0-9a-f]{40})&path=([^&]+)&per_page=100$/.exec(rest))) return git(['log', '--format=%H', match[1], '--', decodeURIComponent(match[2])]).out.split('\n').filter(Boolean).map(sha => ({ sha }));
    if ((match = /^\/commits\/([0-9a-f]{40})\/pulls\?per_page=100$/.exec(rest))) return pulls.list.filter(({ head }) => ancestor(match[1], head)).map(({ number, head }) => ({ number, state: 'open', head: { sha: head } }));
    throw new Error(`unexpected read ${endpoint}`);
  };
  // The open pull requests GitHub has, each holding the commits behind its head.
  const pulls = { list: [] };
  const reader = (drop = () => false, open = null) => (from, to) => {
    pulls.list = open || [{ number: 1, head: to }];
    for (const endpoint of Object.keys(api)) if (/\/pulls\?/.test(endpoint)) delete api[endpoint];
    return carryReader({ repository: REPOSITORY, transport: { request: (method, endpoint) => {
    assert.equal(method, 'GET');
    if (drop(endpoint)) { missing.add(endpoint); return { status: 500, json: null }; }
    return { status: 200, json: (api[endpoint] ??= answer(endpoint)) };
  } } })(from, to);
  };
  built = { reviewed, heads, merged, stacked, above, reader, api, missing };
  return built;
}

test('row 122: new words in the pull request\'s own note carry the PASS, with a main merge after them too; a heading, code or another pull request\'s note does not', () => {
  const { reviewed, heads: { lowersNote, underStack, ...heads }, merged, stacked, reader } = scratch();
  const from = { othersNote: merged, stackedNote: stacked };
  const read = Object.fromEntries(Object.entries(heads).map(([name, head]) => [name, reader()(from[name] || reviewed, head)]));
  assert.deepEqual(read, { wording: true, heading: false, code: false, wordingThenMain: true, othersNote: false, stackedNote: false });
});

test('row 127: a stacked pull request with no note of its own never carries new words in the lower one\'s, which the lower one itself still does', () => {
  const { reviewed, heads, above, reader, missing } = scratch();
  const lower = { number: 1, head: reviewed }, upper = { number: 2, head: heads.lowersNote };
  assert.equal(reader(undefined, [lower, upper])(above, heads.lowersNote), false, 'the note came with the lower pull request');
  assert.equal(reader(undefined, [lower])(above, heads.lowersNote), false, 'GitHub does not show whose head this is');
  const under = [{ number: 1, head: heads.underStack }, { number: 2, head: above }];
  assert.equal(reader(undefined, under)(reviewed, heads.underStack), true, 'the lower pull request rewords its own note');
  assert.equal(reader(undefined, [...under, { number: 3, head: heads.code }])(reviewed, heads.underStack), true, 'with two stacked on it');
  // GitHub lists a hundred at most, so a longer list may hold the lower one.
  const many = Array.from({ length: 100 }, (_, index) => ({ number: index + 10, head: heads.lowersNote }));
  assert.equal(reader(undefined, many)(above, heads.lowersNote), 'unknown', 'a list cut short');
  for (const part of ['/commits?sha=', '/pulls?per_page=100']) {
    assert.equal(reader(endpoint => endpoint.includes(part), under)(reviewed, heads.underStack), 'unknown', part);
    assert.ok([...missing].some(endpoint => endpoint.includes(part)), `the reader asks for ${part}`);
  }
});

test('row 122: a note whose text, or whose branch\'s files, cannot be read is unknown, never carried', () => {
  const { reviewed, heads, reader, missing } = scratch();
  for (const part of [`/contents/${OWN}?ref=${heads.wording}`, `/compare/main...${heads.wording}`]) {
    assert.equal(reader(endpoint => endpoint.includes(part))(reviewed, heads.wording), 'unknown', part);
    assert.ok([...missing].some(endpoint => endpoint.includes(part)), `the reader asks for ${part}`);
  }
  // GitHub lists at most 300 changed files, so a longer branch may hold a note it did not list.
  const long = scratch().api[`repos/${REPOSITORY}/compare/main...${heads.wording}`];
  const whole = long.files;
  long.files = Array.from({ length: 300 }, (_, index) => whole[index] || { filename: `src/${index}.js`, status: 'added', patch: '@@ -0,0 +1 @@\n+x' });
  try { assert.equal(reader()(reviewed, heads.wording), 'unknown', 'a list cut short'); } finally { long.files = whole; }
});

test('row 122: the finder boards a pull request whose head only reworded its own note since the PASS, and skips the one whose heading changed', t => {
  const f = fixture(t);
  const { reviewed, heads, reader, api } = scratch();
  const numbers = { wording: 1, heading: 2 };
  const read = {};
  for (const name of Object.keys(numbers)) { reader()(reviewed, heads[name]); Object.assign(read, api); }
  const pulls = Object.entries(numbers).map(([name, number]) => ({
    number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: heads[name] },
    body: `Change ${number}.\n\nRoute: host-verified ${MODEL}/high pin=owner-claude/BUILDER\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}`,
  }));
  const verdict = { body: `Toolkit-G2: PASS ${reviewed} tier=NORMAL\nRoute: host-verified ${MODEL}/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0\n---\nReport: evidence/g2.md`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-12-18T00:00:00Z', html_url: 'https://example.test/c/pass' };
  const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
  const live = path.join(f.root, 'facts.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls,
    comments: Object.fromEntries(pulls.map(pull => [pull.number, [verdict]])),
    ...checkFacts.liveAll(pulls.map(pull => [pull.head.sha, green])),
    files: Object.fromEntries(pulls.map(pull => [pull.number, ['src/body.js', OWN]])), api: read }));
  const result = train.run(['find', '--out', path.join(f.root, 'found.json'), '--live', live, '--pr', '1,2'], f.repo, f.opts);
  assert.deepEqual(result.ready, ['#1'], JSON.stringify(result));
  assert.match(result.skipped.join('\n'), /^#2: .*does not carry to it.*needs a delta review$/m);
});

test('row 122: a smaller heading inside the older copies section does not end it', () => {
  const note = code => `### Older copies must update\n\n#### Findings\n\n- **A code:** it adds \`${code}\`.\n\n### Fixed\n\n- **A fix:** it reads once.\n`;
  assert.equal(wordingOnly(note('WAIT_AGED'), note('WAIT_OLD')), false);
  assert.equal(wordingOnly(note('WAIT_AGED'), note('WAIT_AGED').replace('once', 'twice')), true);
});

test('row 122: wordingOnly reads a changed bullet text alone; every heading, section, bullet place and hiding mark stays', () => {
  const text = lines => `${lines.join('\n')}\n`;
  const same = lines => wordingOnly(text(TEXT), text(lines));
  assert.equal(same(REWORDED), true, 'new words in a bullet');
  assert.equal(same([...TEXT.slice(0, 4), '  More about it on its own line.', ...TEXT.slice(4)]), true, 'a bullet carried over a second line');
  assert.equal(wordingOnly(text(TEXT).replace(/\n/g, '\r\n'), text(REWORDED)), true, 'line endings aside');
  for (const [what, lines] of [
    ['the Title line', swapped(0, 'Title: Other files')],
    ['a heading', swapped(1, '### Changed')],
    ['the older copies section', swapped(8, TEXT[8].replace('WAIT_AGED', 'WAIT_OLD'))],
    ['the older copies heading', TEXT.slice(0, 6)],
    ['a section added', [...TEXT, '', '### Added', '', '- **More:** it does more.']],
    ['a bullet added', [...TEXT.slice(0, 5), '- **More:** it does more.', ...TEXT.slice(5)]],
    ['a paragraph added', [...TEXT.slice(0, 5), '', '  It does more besides.', ...TEXT.slice(5)]],
    ['a numbered item added', [...TEXT.slice(0, 5), '  1. It does more.', ...TEXT.slice(5)]],
    ['a bullet dropped', TEXT.filter((_, index) => index !== 4)],
    ['a bullet emptied', swapped(4, '-')],
    ['a bullet moved to another section', [...TEXT.slice(0, 4), ...TEXT.slice(5), TEXT[4]]],
    ['the older copies section fenced off', [...TEXT.slice(0, 5), '```text', ...TEXT.slice(5), '```']],
    ['the older copies section commented out', [...TEXT.slice(0, 5), '<!--', ...TEXT.slice(5), '-->']],
    ['a bullet that gains a mark a browser ends a comment at', swapped(4, `${TEXT[4]} --!>`)],
    ['the older copies section folded away', [...TEXT.slice(0, 5), '  <details>', ...TEXT.slice(5)]],
    ['a bullet that opens a preformatted block', swapped(4, '- <pre>')],
    ['a bullet that opens a block a browser drops', swapped(4, '- <![CDATA[ words')],
    ['a bullet that opens a processing instruction', swapped(4, '- <? words')],
    ['a line turned into a heading by the one under it', [...TEXT.slice(0, 5), '  words', '---', ...TEXT.slice(5)]],
    ['a note with a problem of its own', [...TEXT.slice(0, 3), '# Loud', ...TEXT.slice(3)]],
  ]) assert.equal(same(lines), false, what);
});
