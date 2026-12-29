'use strict';

// A governed repository's min_toolkit moves only to a release older Toolkit copies must update to
// (owner, 4 December 2026). A change that adds something older copies cannot read says so in an
// "### Older copies must update" section of its changelog fragment, naming what it adds; the bump
// folds the section under its release. This file covers the section's reader (the newest such
// release in a CHANGELOG) and the CI check that fails a pull request adding a finding code, record
// field, programme schema property or value, stored value or readers gate without the section.
// Red on main: neither the reader nor the check existed, and validate passed such a pull request.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const hostile = require('./support/hostile-inputs.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const scripts = path.join(repoRoot, 'repo', 'scripts');
const readers = require(path.join(scripts, 'toolkit-readers-first.cjs'));
const versionAtMerge = require(path.join(scripts, 'toolkit-version-at-merge.cjs'));
const { readToolkitVersion, VERSION_REL_PATH } = require(path.join(scripts, 'toolkit-version.cjs'));
const { LIST_REL_PATH, listFor } = require(path.join(scripts, 'toolkit-installed-files.cjs'));

const HEADING = '### Older copies must update';
const CHANGELOG = 'repo/docs/CHANGELOG.md';
const realChangelog = fs.readFileSync(path.join(repoRoot, CHANGELOG), 'utf8').replace(/\r\n/g, '\n');

// An entry's lines without its "### Older copies must update" sections (the heading to the next "### "),
// so a fixture flags only the releases its test flags, whatever the real CHANGELOG flags.
function unflagged(lines) {
  let inSection = false;
  return lines.filter(line => {
    if (line.startsWith('### ')) inSection = line.trimEnd() === HEADING;
    return !inSection;
  });
}

// The first `count` release entries of this repository's own CHANGELOG, as written (real shapes:
// titles, several sections, long bullets) less any "Older copies must update" section, and their
// versions newest first.
function realEntries(count) {
  const lines = realChangelog.split('\n');
  const starts = lines.map((line, index) => (/^## \d+\.\d+\.\d+/.test(line) ? index : -1)).filter(index => index !== -1);
  assert.ok(starts.length > count, 'the CHANGELOG has enough releases for the fixture');
  const entries = starts.slice(0, count).map((start, index) => unflagged(lines.slice(start, starts[index + 1])).join('\n').trimEnd());
  return { header: lines.slice(0, starts[0]).join('\n'), entries, versions: entries.map(entry => /^## (\d+\.\d+\.\d+)/.exec(entry)[1]) };
}
const withSection = (entry, bullets) => `${entry}\n\n${HEADING}\n\n${bullets}`;
const assemble = (header, entries) => `${header}${entries.join('\n\n')}\n`;

test('the newest release older copies must update to is read from real CHANGELOG entries', () => {
  const { header, entries, versions } = realEntries(6);
  const shaped = [...entries];
  // The newest entry mentions the heading inside a bullet and carries an empty section: neither counts.
  shaped[0] = `${shaped[0]}\n- **A note:** write \`${HEADING}\` in the fragment when older copies cannot read the change.\n\n${HEADING}\n`;
  shaped[2] = withSection(shaped[2], '- **Governed repositories raise min_toolkit to this release:** it adds the finding code EXAMPLE_CODE, which older copies refuse.');
  shaped[4] = withSection(shaped[4], '- **An older flagged release:** it adds the record field example_field.');
  const text = assemble(header, shaped);
  for (const [name, input] of [['LF', text], ['CRLF', text.replace(/\n/g, '\r\n')], ['a BOM first', `﻿${text}`]]) {
    assert.equal(readers.readersFirstRelease(input), versions[2], `${name}: the newest release with something in its section`);
    assert.equal(readers.neededRelease(versions[0], { changelogText: input }), versions[2], `${name}: raised only to it`);
    assert.equal(readers.neededRelease(versions[3], { changelogText: input }), versions[4], `${name}: never past the release that runs`);
    assert.equal(readers.neededRelease(versions[5], { changelogText: input }), versions[5], `${name}: none at or below the running release, so the running release`);
  }
  // A section under "## Unreleased" names no release.
  assert.equal(readers.readersFirstRelease(`${header}## Unreleased\n\n${HEADING}\n\n- **x:** y\n\n${entries[0]}\n`), null);
});

test('no flagged release, or a CHANGELOG that cannot be read, keeps the old rule: the running release', () => {
  const { header, entries, versions } = realEntries(4);
  const plain = assemble(header, entries);
  assert.equal(readers.readersFirstRelease(plain), null);
  assert.equal(readers.neededRelease(versions[0], { changelogText: plain }), versions[0]);
  assert.equal(readers.neededRelease(versions[1], { changelogText: plain }), versions[1]);
  assert.equal(readers.neededRelease(versions[0], { changelogText: null }), versions[0]);
  assert.equal(readers.neededRelease(versions[0], { changelogFile: path.join(os.tmpdir(), 'no-such-toolkit-changelog', 'CHANGELOG.md') }), versions[0]);
  assert.equal(readers.neededRelease('not-a-version', { changelogText: plain }), 'not-a-version', 'a running value that is not a version is handed back');
});

// What holds for a real CHANGELOG, flagged or not: the newest release whose entry carries the section
// is the one read, and governed repositories' min_toolkit rises to it from every release at or above
// it, never past it; with none flagged, every release raises min_toolkit to itself.
function newestFlaggedHolds(text, label) {
  const lines = text.split('\n');
  const starts = lines.map((line, index) => (/^## \d+\.\d+\.\d+/.test(line) ? index : -1)).filter(index => index !== -1);
  const releases = starts.map((start, index) => ({
    version: /^## (\d+\.\d+\.\d+)/.exec(lines[start])[1],
    flagged: lines.slice(start, starts[index + 1]).some(line => line.trimEnd() === HEADING),
  }));
  const flagged = readers.readersFirstRelease(text);
  const at = releases.findIndex(release => release.flagged);
  assert.equal(flagged, at === -1 ? null : releases[at].version, `${label}: the newest release carrying the section is read`);
  for (const [index, release] of releases.entries()) {
    const needed = readers.neededRelease(release.version, { changelogText: text });
    if (at === -1) assert.equal(needed, release.version, `${label}: none flagged, ${release.version} raises min_toolkit to itself`);
    else if (index <= at) assert.equal(needed, flagged, `${label}: ${release.version} raises min_toolkit only to ${flagged}`);
    else assert.notEqual(needed, flagged, `${label}: ${release.version} is older than ${flagged}, so never raised past itself to it`);
  }
  return flagged;
}

test('this repository\'s own CHANGELOG: min_toolkit rises only to its newest flagged release', () => {
  const running = readToolkitVersion(path.join(repoRoot, ...VERSION_REL_PATH.split('/')));
  const flagged = newestFlaggedHolds(realChangelog, 'the real CHANGELOG');
  assert.equal(readers.neededRelease(running), flagged || running, 'reads this copy\'s own CHANGELOG by default');
  // PR 1858 G2 L8: at merge the running release is often the newest flagged one, where the line above holds
  // even when the default read is broken; a running release above it is raised only to it by that read.
  assert.ok(flagged, 'the real CHANGELOG flags a release');
  assert.equal(readers.neededRelease(versionAtMerge.nextVersion(flagged, 'major')), flagged, 'reads this copy\'s own CHANGELOG by default for a release above the newest flagged one');
  // The same once a release is flagged: the real CHANGELOG with a section under its second release.
  const { header, entries, versions } = realEntries(4);
  const shaped = [...entries];
  shaped[1] = withSection(shaped[1], '- **Governed repositories raise min_toolkit to this release:** it adds the finding code EXAMPLE_CODE.');
  assert.equal(newestFlaggedHolds(assemble(header, shaped), 'a flagged copy'), versions[1]);
});

test('only the exact heading flags a release: look-alikes and other line breaks are refused', () => {
  const body = `\n\n- **Governed repositories raise min_toolkit to this release:** it adds EXAMPLE_CODE.\n`;
  const flags = text => readers.readersFirstRelease(`## 9.9.9\n\n### Fixed\n\n- **x:** y\n\n${text}\n\n## 9.9.8\n\n### Fixed\n\n- **x:** y\n`) === '9.9.9';
  assert.equal(flags(`${HEADING}${body}`), true, 'the heading itself flags the release');
  assert.equal(flags(`${HEADING}  ${body}`), true, 'trailing spaces, as the fold drops them');
  const lookAlikes = [
    ['nbsp', HEADING.replace(' copies', ' copies')],
    ['zero-width space', HEADING.replace('copies', 'cop​ies')],
    ['cyrillic o', HEADING.replace('Older', 'Оlder')],
    ['lower case', HEADING.toLowerCase()],
    ['no space after the hashes', HEADING.replace('### ', '###')],
    ['second level', HEADING.replace('### ', '## ')],
    ['fourth level', HEADING.replace('### ', '#### ')],
    ['indented', `    ${HEADING}`],
    ['one leading space', ` ${HEADING}`],
    ['words after it', `${HEADING} (later)`],
  ].map(([id, heading]) => ({ id, text: `${heading}${body}` }));
  const breaks = hostile.variants(`${HEADING}${body}`).filter(shape => shape.id !== 'tabs');
  hostile.expectDefaultDeny(assert, flags, [...lookAlikes, ...breaks, ...hostile.shapes], { allow: ['crlf'] });
});

test('a fragment\'s section is folded under its release, which then is the newest flagged one', () => {
  const { header, entries, versions } = realEntries(2);
  const fragment = `### Added\n\n- **A finding:** EXAMPLE_CODE.\n\n${HEADING}\n\n- **Governed repositories raise min_toolkit to this release:** it adds the finding code EXAMPLE_CODE.\n`;
  assert.deepEqual(versionAtMerge.fragmentProblems('feature.md', fragment), []);
  const next = versionAtMerge.nextVersion(versions[0], 'minor');
  const folded = versionAtMerge.foldFragments(assemble(header, entries), next, [versionAtMerge.parseFragment(fragment), versionAtMerge.parseFragment('### Fixed\n\n- **x:** y\n')]);
  assert.equal(readers.readersFirstRelease(folded), next);
});

test('an empty "Older copies must update" section is a fragment problem, never a silent flag', () => {
  for (const text of [`### Fixed\n\n- **x:** y\n\n${HEADING}\n`, `${HEADING}\n\n\n### Fixed\n\n- **x:** y\n`, `${HEADING}\r\n\r\n`]) {
    assert.deepEqual(versionAtMerge.fragmentProblems('feature.md', text), [`feature.md has an empty "${HEADING}" section; name what older Toolkit copies cannot read, or remove the section`]);
  }
  assert.match(versionAtMerge.unreleasedProblems(`### Fixed\n\n- **x:** y\n\n${HEADING}\n`).join('\n'), /empty "### Older copies must update" section/);
  assert.deepEqual(versionAtMerge.fragmentProblems('feature.md', `${HEADING}\n\n- **x:** it adds EXAMPLE_CODE.\n`), []);
});

test('the heading quoted inside a fenced code block is a fragment problem, as it would still flag the release', () => {
  const fenced = `feature.md has a "${HEADING}" heading inside a fenced code block, which still flags the release; quote it without the "###" or remove it`;
  for (const fence of ['```', '```text', '~~~', '````md']) {
    const text = `### Changed\n\n- **x:** y, written as:\n\n${fence}\n${HEADING}\n\n- **z:** w\n${fence.replace(/[a-z]+$/, '')}\n`;
    assert.deepEqual(versionAtMerge.fragmentProblems('feature.md', text), [fenced], fence);
  }
  // Outside a closed fence the heading is a real section again.
  assert.deepEqual(versionAtMerge.fragmentProblems('feature.md', `### Changed\n\n\`\`\`\nnode x\n\`\`\`\n\n${HEADING}\n\n- **z:** it adds \`EXAMPLE_CODE\`.\n`), []);
});

// The CI check, through validate's own entry (validateVersionAgainstBase, as CI runs it with
// DIFF_BASE), on a scratch repository holding this repository's real programme state module,
// programme schemas, readers-gate modules, version file and CHANGELOG.
test('validate fails a pull request that adds what older copies cannot read without the section naming it', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-readers-first-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const STATE = 'skills/github-program-reconciler/scripts/programme-state.cjs';
  const READERS = 'skills/github-program-reconciler/scripts/programme-readers.cjs';
  const FREEZE = 'skills/github-program-reconciler/scripts/programme-freeze.cjs';
  const ARCHIVE = 'skills/github-program-reconciler/scripts/programme-page-archive.cjs';
  const SCHEMAS = 'repo/contracts/programme-state';
  const schemaFiles = fs.readdirSync(path.join(repoRoot, SCHEMAS)).filter(name => name.endsWith('.schema.json')).map(name => `${SCHEMAS}/${name}`);
  const { header, entries } = realEntries(12);
  const baseChangelog = assemble(header, entries);
  const real = rel => fs.readFileSync(path.join(repoRoot, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
  // The base's files, kept so each case puts back what it wrote without a git checkout per case.
  const atBase = new Map();
  const touched = new Set();
  const write = (rel, text) => {
    const file = path.join(root, ...rel.split('/'));
    touched.add(rel);
    if (text === null) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const restore = () => {
    for (const rel of touched) write(rel, atBase.has(rel) ? atBase.get(rel) : null);
    touched.clear();
  };
  const read = rel => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
  run('init', '-q', '-b', 'main');
  run('config', 'core.autocrlf', 'false');
  // A gate this branch adds before its bump is held at the base version (support/pending-readers-gates),
  // so the rows below test only what each one changes.
  const realVersion = JSON.parse(real(VERSION_REL_PATH)).version;
  const { pinPendingGates } = require('./support/pending-readers-gates.cjs');
  for (const rel of [STATE, READERS, FREEZE, ARCHIVE, VERSION_REL_PATH, ...schemaFiles]) atBase.set(rel, [READERS, FREEZE].includes(rel) ? pinPendingGates(real(rel), { version: realVersion }) : real(rel));
  atBase.set(CHANGELOG, baseChangelog);
  atBase.set('repo/docs/changelog.d/README.md', real('repo/docs/changelog.d/README.md'));
  // What the bump needs to write its list of installed files (toolkit-installed-files.cjs).
  atBase.set('repo/contracts/hooks/hook-scope.json', JSON.stringify({ hook_files: {}, package_entries: [{ file: 'repo/scripts/start.cjs', reason: 'test' }] }));
  for (const rel of ['repo/scripts/start.cjs', 'repo/CONTROLLER.md']) atBase.set(rel, '\n');
  for (const [rel, text] of atBase) write(rel, text);
  touched.clear();
  run('add', '-A');
  run('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'base');
  const base = run('rev-parse', 'HEAD');
  const baseVersion = JSON.parse(read(VERSION_REL_PATH)).version;
  const nextMinor = versionAtMerge.nextVersion(baseVersion, 'minor');
  const nextPatch = versionAtMerge.nextVersion(baseVersion, 'patch');

  // Each change edits a real file at a real anchor; a missing anchor fails the test, never passes it.
  const edit = (rel, from, to) => {
    const text = read(rel);
    assert.ok(text.includes(from), `${rel} still holds ${JSON.stringify(from.slice(0, 60))}`);
    write(rel, text.replace(from, to));
  };
  const editSchema = (rel, change) => {
    const schema = JSON.parse(read(rel));
    change(schema);
    write(rel, `${JSON.stringify(schema, null, 2)}\n`);
  };
  const firstEnum = (node) => {
    if (Array.isArray(node)) { for (const item of node) { const found = firstEnum(item); if (found) return found; } return null; }
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node.enum) && node.enum.every(value => typeof value === 'string')) return node.enum;
    for (const value of Object.values(node)) { const found = firstEnum(value); if (found) return found; }
    return null;
  };
  const gate = version => () => edit(READERS, /const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0], `const NEW_READERS_SINCE = '${version}';`);
  // The sweep history's pass key set moved out of validateSweepHistory into a new helper.
  const moveIntoHelper = keys => {
    edit(STATE, "&& Object.keys(entry).sort().join(',') === 'at,complete,left,read' ", '&& validSweepPass(entry) ');
    edit(STATE, 'function validateSweepHistory(doc) {', `function validSweepPass(entry) {\n  const errors = [];\n  check(errors, Object.keys(entry).sort().join(',') === '${keys}', 'the sweep history pass keys are invalid');\n  return errors.length === 0;\n}\n\nfunction validateSweepHistory(doc) {`);
  };
  const ROWS = [
    { id: 'C1 nothing on a reader surface', change: () => {}, name: 'NOTHING' },
    { id: 'C2 added finding code', name: 'EXAMPLE_READER_CODE', why: /the finding code EXAMPLE_READER_CODE/,
      change: () => edit(STATE, 'const FINDING_CODES = Object.freeze({\n', "const FINDING_CODES = Object.freeze({\n  EXAMPLE_READER_CODE: { source: 'reconcile', catch_all: true, next_action: 'Controller: act on the example' },\n") },
    { id: 'C3 added record field', name: 'holder_example', why: /the programme record field fence\.holder_example/,
      change: () => edit(STATE, "fence: { all: ['epoch', 'holder_prefix', 'holder_session'] }", "fence: { all: ['epoch', 'holder_prefix', 'holder_session', 'holder_example'] }") },
    { id: 'C4 added schema property', name: 'example_field', why: /child-state-v2\.schema\.json property example_field/,
      change: () => editSchema(`${SCHEMAS}/child-state-v2.schema.json`, schema => { schema.properties.example_field = { type: 'string' }; }) },
    { id: 'C4 added schema value', name: 'EXAMPLE_VALUE', why: /child-state-v2\.schema\.json value EXAMPLE_VALUE/,
      change: () => editSchema(`${SCHEMAS}/child-state-v2.schema.json`, schema => { firstEnum(schema).push('EXAMPLE_VALUE'); }) },
    { id: 'C4 added schema file', name: 'example-v1', why: /the new programme schema example-v1/,
      change: () => write(`${SCHEMAS}/example-v1.schema.json`, `${JSON.stringify({ type: 'object', additionalProperties: false, properties: { schema: { const: 'toolkit.example.v1' } } }, null, 2)}\n`) },
    { id: 'C5 added stored value (array)', name: 'example_kind', why: /the stored value example_kind \(EFFECT_KINDS in programme-state\.cjs/,
      change: () => edit(STATE, "'freeze_page', 'reopen_child'];", "'freeze_page', 'reopen_child', 'example_kind'];") },
    { id: 'C5 added stored value (frozen)', name: 'example-host', why: /the stored value example-host \(GATE_SESSION_HOSTS in programme-state\.cjs/,
      change: () => edit(STATE, "'codex-app', 'codex-exec']);", "'codex-app', 'codex-exec', 'example-host']);") },
    { id: 'C5 added sweep stop reason (list over two lines)', name: 'an example stop', why: /the stored value an example stop \(SWEEP_STOP_REASONS in programme-state\.cjs/,
      change: () => edit(STATE, "\n  'another pass took over', 'a GitHub request failed', 'an error'];", "\n  'another pass took over', 'a GitHub request failed', 'an error', 'an example stop'];") },
    { id: 'C5 added pass phase', name: 'example_phase', why: /the stored value example_phase \(PASS_PHASES in programme-state\.cjs/,
      change: () => edit(STATE, "'closing', 'unknown'];", "'closing', 'example_phase', 'unknown'];") },
    { id: 'C5 added page archive note reason', name: 'example_reason', why: /the stored value example_reason \(NOTE_REASONS in programme-page-archive\.cjs/,
      change: () => edit(ARCHIVE, "'secret_like', 'comment_not_exact'];", "'secret_like', 'comment_not_exact', 'example_reason'];") },
    { id: 'C5 added sweep lease key (inline check)', name: 'example_key', why: /the stored value or key example_key \(a check in validateSweepRecord, programme-state\.cjs/,
      change: () => edit(STATE, "'stopped_passes', 'reason', 'unreported', 'streaks'] }, 'sweep record');", "'stopped_passes', 'reason', 'unreported', 'streaks', 'example_key'] }, 'sweep record');") },
    { id: 'C5 added sweep holder host (inline check)', name: 'example-place', why: /the stored value or key example-place \(a check in validateSweepRecord, programme-state\.cjs/,
      change: () => edit(STATE, "['computer', 'cloud'].includes(doc.holder.host)", "['computer', 'cloud', 'example-place'].includes(doc.holder.host)") },
    { id: 'C5 added sweep holder key (joined key set)', name: 'example_lease', why: /the stored value or key example_lease \(a key set in a check in validateSweepRecord, programme-state\.cjs/,
      change: () => edit(STATE, "=== 'expires_at,host,nonce,progress'", "=== 'example_lease,expires_at,host,nonce,progress'") },
    { id: 'C5 added sweep history pass key (joined key set)', name: 'example_pass', why: /the stored value or key example_pass \(a key set in a check in validateSweepHistory, programme-state\.cjs/,
      change: () => edit(STATE, "=== 'at,complete,left,read'", "=== 'at,complete,example_pass,left,read'") },
    { id: 'C5 added public record field', name: 'example_public', why: /the public record field gate\.example_public/,
      change: () => edit(STATE, "gate: { all: ['role', 'state', 'session_hash', 'assignment', 'returns'],", "gate: { all: ['role', 'state', 'session_hash', 'assignment', 'returns', 'example_public'],") },
    // A key another check already holds (the lease holder's host) is still new where it is added.
    { id: 'C5 key another check holds, in a renamed function', name: 'host', why: /the stored value or key host \(a key set in a check in validateSweepHistoryRecord, programme-state\.cjs/,
      change: () => {
        edit(STATE, 'function validateSweepHistory(doc) {', 'function validateSweepHistoryRecord(doc) {');
        edit(STATE, "=== 'at,complete,left,read'", "=== 'at,complete,host,left,read'");
      } },
    { id: 'C5 key another check holds, in a check moved to a new helper', name: 'host', why: /the stored value or key host \(a key set in a check in validSweepPass, programme-state\.cjs/,
      change: () => moveIntoHelper('at,complete,host,left,read') },
    // HEAD_BOUND_UAT makes a check require at_head: without it older copies refuse what the head writes.
    { id: 'C5 value removed from a list that requires more', name: 'UAT_PARTIAL_REQUIRED', why: /the stored value UAT_PARTIAL_REQUIRED without the check HEAD_BOUND_UAT gave it/,
      change: () => edit(STATE, "const HEAD_BOUND_UAT = ['PASSED', 'UAT_RETAINED', 'UAT_PARTIAL_REQUIRED'];", "const HEAD_BOUND_UAT = ['PASSED', 'UAT_RETAINED'];") },
    { id: 'C6 removed code and value', name: 'ATTENTION_FULL',
      change: () => {
        edit(STATE, /\n {2}ATTENTION_FULL: [^\n]*/.exec(read(STATE))[0], '');
        edit(STATE, "'reparent', 'detach', ", "'reparent', ");
      } },
    // A gate this branch raises to a release that already shipped: copies at that release lack the
    // readers it waits for, so once bumped it fails even at or below the newest flagged release. Before
    // the bump it needs only the section: the merge bump sets it (#1808, PR 1891 G2 L5).
    { id: 'C7 gate raised to a release that already shipped', name: 'NEW_READERS_SINCE', why: /NEW_READERS_SINCE(?: to [\d.]+, which this branch sets|, which waits for readers)/, change: gate(baseVersion) },
    { id: 'C8 gate at the base\'s next version', name: 'NEW_READERS_SINCE', why: /NEW_READERS_SINCE/, change: gate(nextMinor) },
    // Once bumped, a gate this branch sets must be the release it became, not another next version.
    { id: 'C8 gate at a next version the bump did not pick', name: 'NEW_READERS_SINCE', why: /NEW_READERS_SINCE(?: to [\d.]+, (?:which this branch sets|above)|, which waits for readers)/, change: gate(nextPatch) },
    { id: 'C9 gate above both', name: 'NEW_READERS_SINCE', why: /NEW_READERS_SINCE/, change: gate('99.0.0') },
  ];
  const FRAGMENT = 'repo/docs/changelog.d/feature.md';
  const notes = '### Changed\n\n- **A change:** what it does.\n';
  const section = bullet => `${notes}\n${HEADING}\n\n- ${bullet}\n`;
  const naming = name => section(`**Governed repositories raise min_toolkit to this release:** it adds \`${name}\`, which older copies refuse.`);
  const COLUMNS = {
    none: row => ({ [FRAGMENT]: notes }),
    fragment: row => ({ [FRAGMENT]: naming(row.name) }),
    bumped: row => ({
      [VERSION_REL_PATH]: `${JSON.stringify({ ...JSON.parse(read(VERSION_REL_PATH)), version: nextMinor }, null, 2)}\n`,
      [CHANGELOG]: versionAtMerge.foldFragments(baseChangelog, nextMinor, [versionAtMerge.parseFragment(naming(row.name))]),
    }),
    unnamed: row => ({ [FRAGMENT]: section('**Governed repositories raise min_toolkit to this release:** it adds a rule older copies get wrong.') }),
    empty: row => ({ [FRAGMENT]: `${notes}\n${HEADING}\n` }),
  };
  // Expected outcome per row and column: true passes, false fails.
  const P = true;
  const F = false;
  const EXPECTED = {
    'C1 nothing on a reader surface': { none: P, fragment: P, bumped: P, unnamed: P, empty: F },
    'C2 added finding code': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C3 added record field': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C4 added schema property': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C4 added schema value': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C4 added schema file': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added stored value (array)': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added stored value (frozen)': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added sweep stop reason (list over two lines)': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added pass phase': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added page archive note reason': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added sweep lease key (inline check)': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added sweep holder host (inline check)': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added sweep holder key (joined key set)': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added sweep history pass key (joined key set)': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 added public record field': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 key another check holds, in a renamed function': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 key another check holds, in a check moved to a new helper': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C5 value removed from a list that requires more': { none: F, fragment: P, bumped: P, unnamed: F, empty: F },
    'C6 removed code and value': { none: P, fragment: P, bumped: P, unnamed: P, empty: F },
    'C7 gate raised to a release that already shipped': { none: F, fragment: P, bumped: F, unnamed: P, empty: F },
    'C8 gate at the base\'s next version': { none: F, fragment: P, bumped: P, unnamed: P, empty: F },
    'C8 gate at a next version the bump did not pick': { none: F, fragment: P, bumped: F, unnamed: P, empty: F },
    'C9 gate above both': { none: F, fragment: P, bumped: F, unnamed: P, empty: F },
  };

  const savedRoot = process.env.TOOLKIT_WORKSPACE_ROOT;
  const savedBase = process.env.DIFF_BASE;
  process.env.TOOLKIT_WORKSPACE_ROOT = root;
  const validatePath = require.resolve(path.join(scripts, 'validate-toolkit.cjs'));
  delete require.cache[validatePath];
  const { validateVersionAgainstBase } = require(validatePath);
  delete require.cache[validatePath];
  t.after(() => {
    if (savedRoot === undefined) delete process.env.TOOLKIT_WORKSPACE_ROOT; else process.env.TOOLKIT_WORKSPACE_ROOT = savedRoot;
    if (savedBase === undefined) delete process.env.DIFF_BASE; else process.env.DIFF_BASE = savedBase;
  });
  const validate = diffBase => {
    process.env.DIFF_BASE = diffBase;
    const errors = [];
    validateVersionAgainstBase(errors);
    return errors;
  };

  assert.deepEqual(ROWS.map(row => row.id), Object.keys(EXPECTED), 'every row has its expected outcomes');
  for (const row of ROWS) {
    for (const [column, files] of Object.entries(COLUMNS)) {
      restore();
      row.change();
      for (const [rel, text] of Object.entries(files(row))) write(rel, text);
      if (column === 'bumped') write(LIST_REL_PATH, JSON.stringify(listFor(root)));
      const errors = validate(base);
      const label = `${row.id}, ${column}: ${errors.join(' | ')}`;
      if (EXPECTED[row.id][column]) {
        assert.deepEqual(errors, [], label);
        continue;
      }
      assert.ok(errors.length > 0, `${label} should fail`);
      if (column === 'empty') assert.ok(errors.some(error => /has an empty "### Older copies must update" section/.test(error)), label);
      else if (column === 'unnamed' && !/^C[789] /.test(row.id)) assert.ok(errors.some(error => new RegExp(`does not name [^|]*${row.name}`).test(error)), label);
      else assert.ok(errors.some(error => row.why.test(error)), label);
    }
  }

  // C10: a base this checkout does not hold is a failure naming the fix, never a skip.
  restore();
  assert.equal(run('status', '--porcelain'), '', 'each case put back exactly the base');
  const missing = 'f'.repeat(40);
  assert.match(validate(missing).join('\n'), /fetch full history/);
  assert.match(readers.readersFirstProblems({ workspace: root, base: missing }).join('\n'), /cannot read the base [0-9a-f]{40}.*fetch full history/);

  // C11: before the bump a gate this branch sets needs only the section, whatever it names (the merge
  // bump sets it), so a tree behind the base (a local run against a newer main) gets no gate advice;
  // once bumped the advice names exactly the release the branch became, never an older one that shipped.
  const shipped = realEntries(2).versions[1];
  write(VERSION_REL_PATH, `${JSON.stringify({ ...JSON.parse(read(VERSION_REL_PATH)), version: shipped }, null, 2)}\n`);
  write(FRAGMENT, naming('NEW_READERS_SINCE'));
  gate(baseVersion)();
  const gateProblems = () => readers.readersFirstProblems({ workspace: root, base }).filter(problem => problem.includes('NEW_READERS_SINCE'));
  assert.deepEqual(gateProblems(), [], 'before the bump the gate waits for the bump');
  write(VERSION_REL_PATH, `${JSON.stringify({ ...JSON.parse(read(VERSION_REL_PATH)), version: nextPatch }, null, 2)}\n`);
  write(CHANGELOG, versionAtMerge.foldFragments(baseChangelog, nextPatch, [versionAtMerge.parseFragment(naming('NEW_READERS_SINCE'))]));
  write(FRAGMENT, null);
  const bumpedAdvice = gateProblems();
  assert.equal(bumpedAdvice.length, 1, bumpedAdvice.join(' | '));
  assert.ok(bumpedAdvice[0].includes(`set it to ${nextPatch} (bump-version.cjs --next sets it)`), bumpedAdvice[0]);
  assert.ok(!bumpedAdvice[0].includes(`set it to ${shipped}`), bumpedAdvice[0]);
  restore();

  // What the check cannot read on this branch is a problem, never a skip.
  const unreadable = [
    ['a finding code over two lines', /FINDING_CODES is not one entry on one line/,
      () => edit(STATE, 'const FINDING_CODES = Object.freeze({\n', "const FINDING_CODES = Object.freeze({\n  EXAMPLE_READER_CODE: {\n    source: 'reconcile', next_action: 'Controller: act' },\n")],
    ['a record shape over two lines', /SHAPES is not one entry on one line/,
      () => edit(STATE, "  fence: { all: ['epoch', 'holder_prefix', 'holder_session'] },", "  fence: {\n    all: ['epoch', 'holder_prefix', 'holder_session'] },")],
    ['a stored value list holding a name', /programme-state\.cjs has no "const EFFECT_KINDS = \[\.\.\.\]" list of quoted values/,
      () => edit(STATE, "const EFFECT_KINDS = ['attach', ", "const EFFECT_KINDS = [EXTRA_KIND, 'attach', ")],
    ['a page archive list gone', /programme-page-archive\.cjs has no "const NOTE_REASONS = \[\.\.\.\]" list of quoted values/,
      () => edit(ARCHIVE, 'const NOTE_REASONS = [', 'const NOTE_REASON_LIST = [')],
    ['a check list over two lines', /programme-state\.cjs line \d+ opens a list of quoted values in a check that does not close on that line/,
      () => edit(STATE, "['computer', 'cloud'].includes(doc.holder.host)", "['computer',\n      'cloud'].includes(doc.holder.host)")],
    ['a key set joined and compared another way', /programme-state\.cjs line \d+ compares a joined key set in a check other than as/,
      () => edit(STATE, "Object.keys(doc.streaks).sort().join(',') === 'busy,graphql'", "Object.keys(doc.streaks).sort().join(',') === STREAK_KEYS")],
    ['a shape built from a named list', /programme-state\.cjs line \d+ gives a shape in a check whose keys are not an array of quoted values/,
      () => edit(STATE, "checkShape(errors, value, { all: ['queue', 'failures'] }, 'sweep');", "checkShape(errors, value, { all: SWEEP_KEYS }, 'sweep');")],
    ['a spread of a list the check does not read', /programme-state\.cjs line \d+ spreads SWEEP_KEYS in a check, which is neither a list in STORED_VALUE_LISTS/,
      () => edit(STATE, "checkShape(errors, value, { all: ['queue', 'failures'] }, 'sweep');", "checkShape(errors, value, { all: [...SWEEP_KEYS, 'failures'] }, 'sweep');")],
    ['a key set joined and compared loosely', /programme-state\.cjs line \d+ compares a joined key set in a check other than as/,
      () => edit(STATE, "=== 'busy,graphql'", "== 'busy,graphql'")],
    ['a shape passed as a named object', /programme-state\.cjs line \d+ passes checkShape the shape HISTORY_SHAPE/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');", "checkShape(errors, doc, HISTORY_SHAPE, 'sweep history');")],
    ['a local list changed before its spread', /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        "const keys = ['schema', 'repository', 'started_at'];\n    keys.push('passes', 'example_pushed');\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');")],
    ['a capitalised list a check tests that is not read', /programme-state\.cjs line \d+ tests EXAMPLE_STATES in a check, a list not in STORED_VALUE_LISTS/,
      () => edit(STATE, 'check(errors, EFFECT_KINDS.includes(', 'check(errors, EXAMPLE_STATES.includes(')],
    ['a readers gate set as an export', /programme-readers\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(READERS, /const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0], "exports.NEW_READERS_SINCE = '3.1.0';")],
    ['a readers gate as an object property', /programme-freeze\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(FREEZE, /const FROZEN_READERS_SINCE = '[^']+';/.exec(read(FREEZE))[0], "const GATES = { FROZEN_READERS_SINCE: '3.1.0' };")],
    ['a readers gate as an object property from a name', /programme-freeze\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(FREEZE, /const FROZEN_READERS_SINCE = '[^']+';/.exec(read(FREEZE))[0], 'const GATES = { FROZEN_READERS_SINCE: NEXT_RELEASE };')],
    ['a readers gate set through a quoted export key', /programme-readers\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(READERS, /const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0], "exports['NEW_READERS_SINCE'] = '3.1.0';")],
    ['a readers gate as an object property after a block comment', /programme-freeze\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(FREEZE, /const FROZEN_READERS_SINCE = '[^']+';/.exec(read(FREEZE))[0], "const GATES = {\n  /* note */ FROZEN_READERS_SINCE: '3.1.0',\n};")],
    ['a readers gate as a computed quoted key', /programme-freeze\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(FREEZE, /const FROZEN_READERS_SINCE = '[^']+';/.exec(read(FREEZE))[0], "const GATES = { ['FROZEN_READERS_SINCE']: '3.1.0' };")],
    ['a readers gate set with Object.defineProperty', /programme-readers\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(READERS, /const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0], "Object.defineProperty(exports, 'NEW_READERS_SINCE', { value: '3.1.0' });")],
    ['a local list changed through Object.assign before its spread', /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        "const keys = ['schema', 'repository', 'started_at', 'passes'];\n    Object.assign(keys, { 4: 'example_assigned' });\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');")],
    ['a local list changed through an alias before its spread', /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        "const keys = ['schema', 'repository', 'started_at', 'passes'];\n    const alias = keys;\n    alias.push('example_aliased');\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');")],
    ['a readers gate as an object property from a name, after a block comment', /programme-freeze\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(FREEZE, /const FROZEN_READERS_SINCE = '[^']+';/.exec(read(FREEZE))[0], 'const GATES = {\n  /* note */ FROZEN_READERS_SINCE: NEXT_RELEASE,\n};')],
    ['a readers gate set with a logical assignment', /programme-readers\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(READERS, /const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0], "exports.NEW_READERS_SINCE ??= '3.1.0';")],
    ...[
      ['changed through Object.assign on a line opening with a block comment', ["/* more */ Object.assign(keys, { 4: 'example_assigned' });"]],
      ['changed through an alias on a line opening with a block comment', ['/* alias */ const alias = keys;', "alias.push('example_aliased');"]],
      ['changed by a compound index assignment', ["keys[3] += '_example';"]],
      ['changed by a logical index assignment', ["keys[4] ??= 'example_logical';"]],
      ['changed inside a template literal', ["const note = `${Object.assign(keys, { 4: 'example_template' })}`;"]],
    ].map(([what, body]) => [`a local list ${what} before its spread`, /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        `const keys = ['schema', 'repository', 'started_at', 'passes'];\n${body.map(line => `    ${line}\n`).join('')}    checkShape(errors, doc, { all: [...keys] }, 'sweep history');`)]),
    ['a local list changed in a function declared after its spread', /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        "const keys = ['schema', 'repository', 'started_at', 'passes'];\n    addKey();\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');\n    function addKey() { keys.push('example_nested'); }")],
    // A regular expression after `=>` holding a backtick, in an ordinary line above the check, must not
    // hide later code; nor may a string continued with a trailing backslash.
    ...[
      ['changed through Object.assign', ["Object.assign(keys, { 4: 'example_assigned' });"]],
      ['changed through an alias', ['const alias = keys;', "alias.push('example_aliased');"]],
      ['handed to a call', ['extend(keys);']],
      ['changed by a compound index assignment', ["keys[3] += '_example';"]],
    ].map(([what, body]) => [`a local list ${what} below a regular expression holding a backtick`, /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => {
        edit(STATE, 'function validateSweepHistory(doc) {', 'const fencedLine = line => /^\\s*`{3}/.test(line);\n\nfunction validateSweepHistory(doc) {');
        edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
          `const keys = ['schema', 'repository', 'started_at', 'passes'];\n${body.map(line => `    ${line}\n`).join('')}    checkShape(errors, doc, { all: [...keys] }, 'sweep history');`);
      }]),
    ...[
      ['changed by a destructuring index set', ["[keys[3]] = ['example_destructured'];"]],
      ['changed on the line after a string continued with a backslash', ["const text = 'abc\\", "def'; keys[3] += '_example';"]],
    ].map(([what, body]) => [`a local list ${what} before its spread`, /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        `const keys = ['schema', 'repository', 'started_at', 'passes'];\n${body.map(line => `    ${line}\n`).join('')}    checkShape(errors, doc, { all: [...keys] }, 'sweep history');`)]),
    // A division after postfix ++ or --, or after a property named like a keyword, stays a division,
    // and a regular expression after `+-` or `-+` (no space), or after a prefix `++` or `--` (alone, or
    // after a postfix one and a sign: `+++`, `---`), stays a regular expression, so neither a template
    // opened later on the line nor a backtick inside the regular expression hides the code below.
    ...[
      ['a division after a property named new', 'const ratio = counts.new / counts.all; const message = `line one\nline two`;'],
      ['a division after postfix ++', 'const half = count++ / 2; const message = `line one\nline two`;'],
      ['a division after postfix --', 'const half = count-- / 2; const message = `line one\nline two`;'],
      ['a division after a property named new inside a two-line template', 'const share = `${counts.new / counts.all}\nmore`;'],
      ['a division after a property named new behind ?.', 'const ratio = counts?.new / counts.all; const message = `line one\nline two`;'],
      ['a division after a property named typeof behind ?.', 'const ratio = counts?.typeof / counts.all; const message = `line one\nline two`;'],
      ['a division after a property named class behind ?.', 'const ratio = counts?.class / counts.all; const message = `line one\nline two`;'],
      ['a division after a property named function behind ?. inside parentheses', 'const ratio = (counts?.function || 0) / counts.all; const message = `line one\nline two`;'],
      ['a regular expression after +-', 'const neg = 1+-/`/.lastIndex;'],
      ['a regular expression after -+', 'const pos = 1-+/`/.lastIndex;'],
      ['a regular expression after +++', 'let count = 0; const n = count+++/`/.lastIndex;'],
      ['a regular expression after ---', 'let count = 0; const n = count---/`/.lastIndex;'],
      ['a regular expression after a prefix ++', 'const n = ++/`/.lastIndex;'],
      ['a regular expression after a prefix --', 'const n = --/`/.lastIndex;'],
      ['a regular expression after a sign and a prefix ++', 'const n = 1-++/`/.lastIndex;'],
      ['a regular expression after yield and a prefix ++', 'function* exampleSteps() { yield ++/`/.lastIndex; }'],
      ['a regular expression after of and a prefix ++', 'for (const part of ++/`/.lastIndex);'],
    ].map(([what, above]) => [`a local list changed through Object.assign below ${what}`, /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => {
        edit(STATE, 'function validateSweepHistory(doc) {', `${above}\n\nfunction validateSweepHistory(doc) {`);
        edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
          "const keys = ['schema', 'repository', 'started_at', 'passes'];\n    Object.assign(keys, { 4: 'example_assigned' });\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');");
      }]),
    // A variable named `of`, `await` (CommonJS) or `yield` (sloppy code) before a division, with or
    // without a postfix ++, is a division: a change later on its line is still read.
    ...[
      ['of before a division', 'let of = 4; const exampleHalf = of / 2;'],
      ['of and a postfix ++ before a division', 'let of = 4; const exampleHalf = of++ / 2;'],
      ['await and a postfix ++ before a division', 'let await = 4; const exampleHalf = await++ / 2;'],
      ['yield and a postfix ++ before a division, in sloppy code', 'let yield = 4; const exampleHalf = yield++ / 2;', 'sloppy'],
    ].map(([what, before, mode]) => [`a local list changed through Object.assign after ${what} on the same line`, /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => {
        if (mode === 'sloppy') edit(STATE, "'use strict';\n", '');
        edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
          `const keys = ['schema', 'repository', 'started_at', 'passes'];\n    ${before} Object.assign(keys, { 4: 'example_assigned' });\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');`);
      }]),
    // A destructuring set over several lines, and an element set as a for...of target.
    ...[
      ['a destructuring index set over two lines', "[\n      keys[3]] = ['example_destructured'];"],
      ['an index set as a for...of target', "for (keys[3] of ['example_looped']);"],
    ].map(([what, line]) => [`a local list changed by ${what} before its spread`, /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        `const keys = ['schema', 'repository', 'started_at', 'passes'];\n    ${line}\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');`)]),
    // A destructuring index set anywhere on a line, not only at its start.
    ...[
      ['after a leading semicolon', ";[keys[3]] = ['example_destructured'];"],
      ['after an if', "if (doc) [keys[3]] = ['example_destructured'];"],
      ['as a for...of target', "for ([keys[3]] of [['example_destructured']]);"],
      ['inside a template', "const note = `${[keys[3]] = ['example_destructured']}`;"],
      ['as an arrow body', 'const setThird = value => [keys[3]] = [value];'],
      ['after an else', "if (!doc) void 0; else [keys[3]] = ['example_destructured'];"],
      ['after a do', "do [keys[3]] = ['example_destructured']; while (false);"],
      ['after a spread', "const all = [...[keys[3]] = ['example_destructured']];"],
      ['as an array element', "const all = [[keys[3]] = ['example_destructured']];"],
      ['as a computed index', "const box = {}; box[[keys[3]] = ['example_destructured']] = 1;"],
      ['after a throw', "const fail = () => { throw [keys[3]] = ['example_destructured']; };"],
      ['after a case', "switch (doc) { case [keys[3]] = ['example_destructured']: break; }"],
    ].map(([what, line]) => [`a local list changed by a destructuring index set ${what} before its spread`, /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        `const keys = ['schema', 'repository', 'started_at', 'passes'];\n    ${line}\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');`)]),
    // An index or length set, ++, -- or delete is read from the syntax tree however it is written: in
    // parentheses, or with its target and operator on different lines.
    ...[
      ['an index set in parentheses', ["(keys[4]) = 'example_set';"]],
      ['an index set split over two lines', ['keys[4]', "      = 'example_set';"]],
      ['a computed index set in parentheses with a compound operator', ['const i = 3;', "(keys[i]) += '_example';"]],
      ['a length set in parentheses', ['(keys.length) = 0;']],
      ['a length set split over two lines', ['keys.length', '      = 0;']],
      ['an index set by ++ in parentheses', ['(keys[4])++;']],
      ['an index set by a prefix -- split over two lines', ['--', '      keys[4];']],
      ['the list in parentheses with an index set', ["(keys)[4] = 'example_set';"]],
      ['an index deleted', ['delete keys[3];']],
      ['a length set through a destructuring target', ['[keys.length] = [0];']],
    ].map(([what, body]) => [`a local list changed by ${what} before its spread`, /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        `const keys = ['schema', 'repository', 'started_at', 'passes'];\n${body.map(line => `    ${line}\n`).join('')}    checkShape(errors, doc, { all: [...keys] }, 'sweep history');`)]),
    // A division after a property named `of` behind ?., split over two lines, stays a division, so the
    // change after it on the next line is still read.
    ['a local list changed through Object.assign after a ?.of division split over two lines', /programme-state\.cjs line \d+ spreads keys in a check, a list validateSweepHistory changes, or hands to other code or another name/,
      () => edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
        "const keys = ['schema', 'repository', 'started_at', 'passes'];\n    const g = 1; const exampleHalf = doc?.of\n      / 2; Object.assign(keys, { 4: 'example_assigned' }); const exampleTail = 1 /g;\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');")],
    ['a readers gate as an object property after a comment opened on an earlier line', /programme-freeze\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(FREEZE, /const FROZEN_READERS_SINCE = '[^']+';/.exec(read(FREEZE))[0], 'const GATES = {\n  /* note\n  */ FROZEN_READERS_SINCE: NEXT_RELEASE,\n};')],
    ['a readers gate as a getter', /programme-freeze\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(FREEZE, /const FROZEN_READERS_SINCE = '[^']+';/.exec(read(FREEZE))[0], 'const GATES = { get FROZEN_READERS_SINCE() { return NEXT_RELEASE; } };')],
    // Code the parser cannot read is a problem naming the file, line and column, never a skip.
    ...[
      ['a comment', '/* open', 'Unterminated comment'],
      ['a template', 'const open = `text', 'Unterminated template'],
      ['quoted text continued with a backslash', "const open = 'text\\", 'Unterminated string constant'],
      ['a syntax error', 'const broken = ;', 'Unexpected token'],
    ].map(([what, tail, message]) => [`the state module ending inside ${what}`,
      new RegExp(String.raw`programme-state\.cjs is not JavaScript the readers-first check can read \(line \d+, column \d+: ${message}\)`),
      () => write(STATE, `${read(STATE)}\n${tail}`)]),
    ['a readers gate in a script the parser cannot read', /programme-readers\.cjs is not JavaScript the readers-first check can read \(line \d+, column \d+: Unexpected token\)/,
      () => edit(READERS, /const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0], "const NEW_READERS_SINCE = '3.1.0'; const broken = ;")],
    ['a readers gate in another form', /programme-readers\.cjs line \d+ declares or sets a readers gate the readers-first check cannot read/,
      () => edit(READERS, /const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0], 'const NEW_READERS_SINCE = "3.1.0";')],
    ['a readers gate inside a function, in a nested folder', /scripts\/nested\/deep\.cjs line 2 declares or sets a readers gate the readers-first check cannot read/,
      () => write('skills/github-program-reconciler/scripts/nested/deep.cjs', "function since() {\n  const DEEP_READERS_SINCE = '3.1.0';\n}\n")],
    // Before the bump a gate this branch adds needs the section, whatever release it names.
    ['a readers gate above both, in a nested folder, with no section', /scripts\/nested\/deep\.cjs sets DEEP_READERS_SINCE, which waits for readers this branch brings/,
      () => write('skills/github-program-reconciler/scripts/nested/deep.cjs', "const DEEP_READERS_SINCE = '99.0.0';\n")],
    ['the state module gone', /programme-state\.cjs cannot be read/, () => write(STATE, null)],
    ['a schema that is not JSON', /child-state-v2\.schema\.json is not readable JSON/, () => write(`${SCHEMAS}/child-state-v2.schema.json`, '{ not json')],
  ];
  for (const [id, why, change] of unreadable) {
    restore();
    change();
    write(FRAGMENT, notes);
    assert.match(readers.readersFirstProblems({ workspace: root, base }).join('\n'), why, id);
  }

  // A script that holds no readers gate is never read as code, so one the parser cannot read is fine.
  restore();
  write('skills/github-program-reconciler/scripts/nested/unparsed.cjs', "'use strict';\n\nconst broken = ;\n");
  write(FRAGMENT, notes);
  assert.deepEqual(readers.readersFirstProblems({ workspace: root, base }), [], 'a script without a readers gate that the parser cannot read');

  // A name counts only in backticks: the plain word, or a longer name holding it, never names it.
  for (const plain of ['it adds EXAMPLE_READER_CODE, which older copies refuse.', 'it adds `EXAMPLE_READER_CODE_TWO`, which older copies refuse.']) {
    restore();
    ROWS[1].change();
    write(FRAGMENT, section(`**Governed repositories raise min_toolkit to this release:** ${plain}`));
    assert.match(readers.readersFirstProblems({ workspace: root, base }).join('\n'), /does not name the finding code EXAMPLE_READER_CODE,.* in backticks/, plain);
  }

  // A renamed function adds nothing its checks already listed at the base, and the check helpers' own
  // definitions are no checks: a new record field is the only item, never "a check in check".
  restore();
  edit(STATE, 'function validateSweepHistory(doc) {', 'function validateSweepHistoryRecord(doc) {');
  write(FRAGMENT, notes);
  assert.deepEqual(readers.readersFirstProblems({ workspace: root, base }), [], 'a rename alone');
  edit(STATE, "=== 'at,complete,left,read'", "=== 'at,complete,example_moved,left,read'");
  assert.match(readers.readersFirstProblems({ workspace: root, base }).join('\n'), /adds the stored value or key example_moved \(a key set in a check in validateSweepHistoryRecord/, 'a new key in a renamed function');
  edit(STATE, "'started_at', 'passes'] }, 'sweep history');", "'started_at', 'passes', 'holder'] }, 'sweep history');");
  assert.match(readers.readersFirstProblems({ workspace: root, base }).join('\n'), /adds .*the stored value or key holder \(a check in validateSweepHistoryRecord/, 'a key another check holds, added to a renamed function\'s shape');
  restore();
  moveIntoHelper('at,complete,left,read');
  write(FRAGMENT, notes);
  assert.deepEqual(readers.readersFirstProblems({ workspace: root, base }), [], 'a check moved into a new helper alone');
  // A move is matched to the check it left, not by name: a key dropped from the sweep lease's check and
  // added to the sweep history's new helper or renamed function (another document) is new.
  for (const [id, change, why] of [
    ['a key moved from another document\'s check into a new helper', () => moveIntoHelper('at,complete,left,nonce,read'), /adds the stored value or key nonce \(a key set in a check in validSweepPass/],
    ['a key moved from another document\'s check into a renamed function', () => {
      edit(STATE, 'function validateSweepHistory(doc) {', 'function validateSweepHistoryRecord(doc) {');
      edit(STATE, "=== 'at,complete,left,read'", "=== 'at,complete,left,nonce,read'");
    }, /adds the stored value or key nonce \(a key set in a check in validateSweepHistoryRecord/],
    // Only a call in code counts as the old check calling the new one, never a comment or message.
    ...[
      ['a trailing comment', "'the sweep record holder is invalid'); // nonce now in validSweepPass"],
      ['its message', "'the sweep record holder is invalid (pass keys: validSweepPass)');"],
    ].map(([where, line]) => [`a key moved from another document's check into a new helper, named in ${where}`, () => {
      edit(STATE, "'expires_at,host,progress', 'the sweep record holder is invalid');", `'expires_at,host,progress', ${line}`);
      moveIntoHelper('at,complete,left,nonce,read');
    }, /adds the stored value or key nonce \(a key set in a check in validSweepPass/]),
  ]) {
    restore();
    edit(STATE, "=== 'expires_at,host,nonce,progress'", "=== 'expires_at,host,progress'");
    change();
    write(FRAGMENT, notes);
    assert.match(readers.readersFirstProblems({ workspace: root, base }).join('\n'), why, id);
  }
  // A local list a function only reads (spread, includes, for...of) is read, and its values are new.
  restore();
  edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
    "const keys = ['schema', 'repository', 'started_at', 'passes', 'example_read'];\n    for (const key of keys) check(errors, keys.includes(key), 'a key');\n    checkShape(errors, doc, { all: [...keys] }, 'sweep history');");
  write(FRAGMENT, notes);
  const readProblems = readers.readersFirstProblems({ workspace: root, base });
  assert.equal(readProblems.length, 1, readProblems.join(' | '));
  assert.match(readProblems[0], /^this branch adds the stored value or key example_read \(a check in validateSweepHistory, through keys/);
  // Read in a template, or named in a comment or quoted text, a local list is still only read.
  restore();
  edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
    "const keys = ['schema', 'repository', 'started_at', 'passes'];\n    /* keys = more */ const note = `${keys.join(',')} or Object.assign(keys)`; // alias = keys\n    checkShape(errors, doc, { all: [...keys] }, `sweep history ${note}`);");
  write(FRAGMENT, notes);
  assert.deepEqual(readers.readersFirstProblems({ workspace: root, base }), [], 'a local list read in a template and named in comments and text');
  // An index set on another name, or an index read in parentheses or over two lines, leaves a local
  // list read.
  for (const [what, body] of [
    ['an index set on another list', ['const other = [];', "(other[4]) = 'example_set';", 'other[4]', "  = 'example_set';"]],
    ['an index read in parentheses and over two lines', ['const third = (keys[3]);', 'const fourth = keys[3]', '  || keys.length;']],
  ]) {
    restore();
    edit(STATE, "checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');",
      `const keys = ['schema', 'repository', 'started_at', 'passes'];\n${body.map(line => `    ${line}\n`).join('')}    checkShape(errors, doc, { all: [...keys] }, 'sweep history');`);
    write(FRAGMENT, notes);
    assert.deepEqual(readers.readersFirstProblems({ workspace: root, base }), [], what);
  }
  // A division after a property named like a keyword, inside a one-line template, reads as closed code.
  restore();
  edit(STATE, 'function validateSweepHistory(doc) {', 'const share = `${counts.new / counts.all}`;\n\nfunction validateSweepHistory(doc) {');
  write(FRAGMENT, notes);
  assert.deepEqual(readers.readersFirstProblems({ workspace: root, base }), [], 'a division inside a one-line template');
  // A property named class or function behind ?. is a name wherever it stands: at the top level, in
  // a template expression or inside parentheses, in the state module or a readers-gate script.
  for (const [what, change] of [
    ['a division after ?.class at the top level', () => edit(STATE, 'function validateSweepHistory(doc) {', 'const exampleRatio = exampleKinds?.class / 3;\n\nfunction validateSweepHistory(doc) {')],
    ['void ?.function at the top level', () => edit(STATE, 'function validateSweepHistory(doc) {', 'void exampleKinds?.function;\n\nfunction validateSweepHistory(doc) {')],
    ['?.class and ?.function in a template expression', () => edit(STATE, 'function validateSweepHistory(doc) {\n', 'function validateSweepHistory(doc) {\n  const exampleNote = `kind ${doc?.class} ${doc?.function}`;\n')],
    ['a division after ?.class inside parentheses', () => edit(STATE, 'function validateSweepHistory(doc) {\n', 'function validateSweepHistory(doc) {\n  const exampleShare = (doc?.class || 0) / 3;\n')],
    ['void ?.class at the top level of a readers-gate script', () => edit(READERS, /const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0], `${/const NEW_READERS_SINCE = '[^']+';/.exec(read(READERS))[0]}\nvoid exampleKinds?.class;`)],
    // So is any other word: a property named `of`, or `yield` in a generator, before a division.
    ['a division after ?.of', () => edit(STATE, 'function validateSweepHistory(doc) {\n', 'function validateSweepHistory(doc) {\n  void (doc?.of / 2);\n')],
    ['a division after ?.of in a template expression', () => edit(STATE, 'function validateSweepHistory(doc) {\n', 'function validateSweepHistory(doc) {\n  const exampleNote = `half ${doc?.of / 2}`;\n')],
    ['a division after ?.yield in a generator', () => edit(STATE, 'function validateSweepHistory(doc) {', 'function* exampleSteps(x) { yield x?.yield / 2; }\n\nfunction validateSweepHistory(doc) {')],
  ]) {
    restore();
    change();
    write(FRAGMENT, notes);
    assert.deepEqual(readers.readersFirstProblems({ workspace: root, base }), [], what);
  }
  // A two-space `for` line is a block inside its function, never a function: a key another function's
  // loop already lists is still new where it is added.
  restore();
  edit(STATE, 'function validateSweepHistory(doc) {\n', "function validateSweepHistory(doc) {\n  for (const part of []) {\n    check(errors, ['section'].includes(part), 'an example');\n  }\n");
  write(FRAGMENT, notes);
  const loopProblems = readers.readersFirstProblems({ workspace: root, base });
  assert.equal(loopProblems.length, 1, loopProblems.join(' | '));
  assert.match(loopProblems[0], /^this branch adds the stored value or key section \(a check in validateSweepHistory, programme-state\.cjs\), which/);
  // HEAD_BOUND_UAT and DECIDED_REVIEW make a check require more: an addition asks less of older
  // copies, a removal of a value still stored is new, and a value gone from the stored values is not.
  for (const [from, to, why] of [
    ["const DECIDED_REVIEW = ['PASSED', 'NOT_PASSED'];", "const DECIDED_REVIEW = ['PASSED', 'NOT_PASSED', 'IN_REVIEW'];", null],
    ["const DECIDED_REVIEW = ['PASSED', 'NOT_PASSED'];", "const DECIDED_REVIEW = ['PASSED'];", /^this branch adds the stored value NOT_PASSED without the check DECIDED_REVIEW gave it/],
  ]) {
    restore();
    edit(STATE, from, to);
    write(FRAGMENT, notes);
    const found = readers.readersFirstProblems({ workspace: root, base });
    if (why) assert.match(found.join('\n'), why, to);
    else assert.deepEqual(found, [], to);
  }
  restore();
  edit(STATE, "const HEAD_BOUND_UAT = ['PASSED', 'UAT_RETAINED', 'UAT_PARTIAL_REQUIRED'];", "const HEAD_BOUND_UAT = ['PASSED', 'UAT_RETAINED'];");
  edit(STATE, "'UAT_RETAINED', 'UAT_PARTIAL_REQUIRED', 'UAT_FULL_REQUIRED'];", "'UAT_RETAINED', 'UAT_FULL_REQUIRED'];");
  write(FRAGMENT, notes);
  assert.deepEqual(readers.readersFirstProblems({ workspace: root, base }), [], 'a value gone from HEAD_BOUND_UAT and UAT_STATES');
  restore();
  ROWS[2].change();
  write(FRAGMENT, notes);
  const fieldProblems = readers.readersFirstProblems({ workspace: root, base });
  assert.equal(fieldProblems.length, 1, fieldProblems.join(' | '));
  assert.match(fieldProblems[0], /^this branch adds the programme record field fence\.holder_example, which/);

  // A stored value list the base does not have at all reads as empty there: its values are added.
  restore();
  edit(STATE, /\nconst CHECK_STATES = [^\n]*/.exec(read(STATE))[0], '');
  run('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-am', 'a base without the list');
  const older = run('rev-parse', 'HEAD');
  run('checkout', '-q', '-f', base);
  write(FRAGMENT, notes);
  const listProblems = readers.readersFirstProblems({ workspace: root, base: older });
  assert.equal(listProblems.length, 1, listProblems.join(' | '));
  assert.match(listProblems[0], /adds the stored value GREEN \(CHECK_STATES in programme-state\.cjs\), the stored value PENDING .*the stored value RED /);

  // A base named by a branch is read on each call, never kept for the process: the same name moved to
  // another commit gives that commit's result, even when the name looks like a full commit id.
  const atFirst = readers.readersFirstProblems({ workspace: root, base });
  assert.notDeepEqual(atFirst, listProblems, 'the two bases give different results');
  for (const name of ['moving-base', 'b'.repeat(64)]) {
    run('branch', '-f', name, base);
    assert.deepEqual(readers.readersFirstProblems({ workspace: root, base: name }), atFirst, `${name} at the first base`);
    run('branch', '-f', name, older);
    assert.deepEqual(readers.readersFirstProblems({ workspace: root, base: name }), listProblems, `a moved branch base is read again (${name})`);
  }
  // A repository replaced at the same path that no longer holds a base read before cannot read it.
  fs.rmSync(path.join(root, '.git'), { recursive: true, force: true });
  run('init', '-q', '-b', 'main');
  run('add', '-A');
  run('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'a replaced repository');
  assert.deepEqual(readers.readersFirstProblems({ workspace: root, base: older }),
    [`the readers-first check cannot read the base ${older}, as this checkout does not hold it; fetch full history`], 'a replaced repository');
});

// Setup, the bridge and the bump load this module on installed computers, which have no node_modules:
// only the CI check against a base needs the parser, and there a missing parser is a problem naming
// the fix, never a skip.
test('without its parser installed, the module loads and only the check against a base asks for it', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-readers-first-noparser-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const copied = path.join(root, 'repo', 'scripts');
  fs.mkdirSync(copied, { recursive: true });
  for (const file of ['toolkit-readers-first.cjs', 'toolkit-version-at-merge.cjs', 'toolkit-version.cjs']) fs.copyFileSync(path.join(scripts, file), path.join(copied, file));
  // toolkit-version.cjs reads the version file when it loads, as on an installed computer.
  fs.mkdirSync(path.dirname(path.join(root, ...VERSION_REL_PATH.split('/'))), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, ...VERSION_REL_PATH.split('/')), path.join(root, ...VERSION_REL_PATH.split('/')));
  const probe = path.join(root, 'probe.cjs');
  fs.writeFileSync(probe, [
    "'use strict';",
    'let resolved = null;',
    "try { resolved = require.resolve('acorn', { paths: [__dirname + '/repo/scripts'] }); } catch { resolved = null; }",
    "const readers = require('./repo/scripts/toolkit-readers-first.cjs');",
    "const changelog = '## 2.0.0\\n\\n### Older copies must update\\n\\n- **x:** `X`\\n\\n## 1.0.0\\n';",
    'process.stdout.write(JSON.stringify({',
    '  resolved,',
    "  release: readers.readersFirstRelease(changelog),",
    "  needed: readers.neededRelease('2.1.0', { changelogText: changelog }),",
    '  local: readers.readersFirstProblems({ workspace: __dirname }),',
    "  based: readers.readersFirstProblems({ workspace: __dirname, base: 'HEAD' }),",
    '}));',
  ].join('\n'));
  const env = { ...process.env, NODE_PATH: '' };
  const result = spawnSync(process.execPath, [probe], { cwd: root, env, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(out.resolved, null, 'the copy cannot reach an installed acorn, so the case is real');
  assert.equal(out.release, '2.0.0');
  assert.equal(out.needed, '2.0.0');
  assert.deepEqual(out.local, [], 'a local run without a base reads no code');
  assert.equal(out.based.length, 1, out.based.join(' | '));
  assert.match(out.based[0], /^the readers-first check needs its JavaScript parser, the acorn dev dependency, which cannot be loaded here \(MODULE_NOT_FOUND\); run npm ci$/);
});

// The parser is the vetted release only (evidence store: evidence/vet-acorn/8.19.2/REPORT.md, checklist in
// evidence/vet-acorn/REPORT.md): an exact pin
// with the vetted integrity, and the programme binding holds acorn, so Dependabot shows each new
// version in a pull request of its own that never auto-merges; it lands through the owner's merge
// after its own vet. Moving the pin means a new vet and this test's values with it.
test('acorn is pinned to its vetted release and held from auto-merge', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.devDependencies.acorn, '8.19.2', 'an exact version, never a range');
  assert.equal(manifest.dependencies?.acorn, undefined, 'a dev dependency only');
  const locked = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8')).packages['node_modules/acorn'];
  assert.equal(locked.version, '8.19.2');
  assert.equal(locked.dev, true);
  assert.equal(locked.resolved, 'https://registry.npmjs.org/acorn/-/acorn-8.19.2.tgz');
  assert.equal(locked.integrity, 'sha512-UlXz1bm+5jr58+6wbIbp2doUeFW8j+aQzLQjdP5o3jymYJ4GzQcYgqEKrMXG+4GSaQ3UB6pF6TmtxQwLmLq6gA==');
  // The programme binding holds acorn, read by the same reader every Toolkit copy uses, so the
  // dependency auto-merge workflow comments on an acorn update as held and never arms it.
  const state = require(path.join(repoRoot, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
  const binding = state.validateBinding(JSON.parse(fs.readFileSync(path.join(repoRoot, '.github', 'toolkit-programme.json'), 'utf8')));
  assert.ok((binding.dependency_updates?.hold || []).some(name => name.toLowerCase() === 'acorn'), 'the binding holds acorn');
  // The npm entry of .github/dependabot.yml no longer ignores acorn (an ignore would hide each new
  // version from its vet), and every npm group leaves acorn out, so an acorn update is a pull
  // request of its own and holding it never holds the other packages' patch and minor updates.
  const config = fs.readFileSync(path.join(repoRoot, '.github', 'dependabot.yml'), 'utf8').replace(/\r\n/g, '\n');
  const npm = config.split(/\n(?= {2}- package-ecosystem:)/).find(block => /^ {2}- package-ecosystem: "npm"$/m.test(block));
  assert.ok(npm, 'the npm entry');
  const lines = npm.split('\n').filter(line => line.trim() && !line.trim().startsWith('#'));
  assert.ok(!lines.some(line => /dependency-name: "?acorn"?\s*$/.test(line)), 'acorn is not ignored');
  const groupsAt = lines.findIndex(line => line === '    groups:');
  assert.notEqual(groupsAt, -1, 'the npm entry has groups');
  const groups = [];
  for (const line of lines.slice(groupsAt + 1)) {
    if (!/^ {6}/.test(line)) break;
    if (/^ {6}\S/.test(line)) groups.push({ name: line.trim(), keys: [] });
    else groups.at(-1).keys.push(line.trim());
  }
  // A group without applies-to covers version updates; every one leaves acorn out. GitHub's grouped
  // security updates setting would put an acorn security fix in one pull request with other packages'
  // fixes, so the first security-update group is acorn alone: with any security-update group here,
  // GitHub groups this entry's security updates by these rules instead of that setting.
  const security = groups.filter(group => group.keys.includes('applies-to: security-updates'));
  const versions = groups.filter(group => !security.includes(group));
  assert.ok(versions.length > 0, 'at least one npm version-update group');
  for (const group of versions) assert.ok(group.keys.includes('exclude-patterns: ["acorn"]'), `${group.name} leaves acorn out: ${group.keys.join(' | ')}`);
  assert.deepEqual(security[0]?.keys, ['applies-to: security-updates', 'patterns: ["acorn"]'], 'an acorn security fix comes alone, never grouped with another package');
});

// Read from where this branch left main, as CI's validate does: against its own head a readers gate the branch adds is no
// longer its own, so the check would ask for a gate-only edit each time main ships a release first. A clone of one commit
// has no such place: there the check only reads what is here, and the gate's validate compares it with the base (the test
// of validate above). A full clone that cannot tell where the branch left main is a fault, never a smaller check.
test('this repository passes its own readers-first check', () => {
  const git = (...args) => spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  const left = git('merge-base', 'HEAD', 'origin/main');
  if (left.status !== 0) assert.equal(git('rev-parse', '--is-shallow-repository').stdout.trim(), 'true', left.stderr);
  assert.deepEqual(readers.readersFirstProblems({ workspace: repoRoot, base: left.status === 0 ? left.stdout.trim() : 'HEAD' }), []);
});
