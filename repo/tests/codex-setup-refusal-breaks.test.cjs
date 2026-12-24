'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Inputs that meet a rule of the Codex refusals, or of what setup shows and hides, as the rule is written, and must
// still be stopped, asked or shown in full. place: the rule. main: what the code before the rule did with the same
// input, "right" where it already gave this answer, "new" where it had no such rule. The rules on the refusal line
// itself are in codex-setup-refusal-words.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { carryOnReason } = require('../scripts/codex-setup-journal.cjs');
const { CodexSetupRefusal, refusalFrom } = require('../scripts/codex-setup-refusals.cjs');
const { WorkAfterQuestions, screen } = require('../scripts/setup-after-questions.cjs');

// ---- one fresh copy, never a second ---------------------------------------------------------------

const HERE = 'C:/toolkit';
const record = (changes = {}) => ({ schema: 1, status: 'in-progress', step: 'plugin-add', requested: { marketplace_root: HERE, version: '3.0.0' }, preimage: { installed_version: '2.0.0' }, ...changes });
const carry = (pending, { version = '3.0.0', copies = 1, status = 'bound', root = HERE, leftovers = true } = {}) => carryOnReason(pending, {
  binding: { status, root }, entries: Array.from({ length: copies }, () => ({ version })), leftovers: () => leftovers,
  samePath: (left, right) => path.win32.resolve(left).toLowerCase() === path.win32.resolve(right).toLowerCase(),
});

const RECORDS = [
  { place: 'the copy is the recorded add\'s', name: 'the add was asked for from another folder', got: () => carry(record({ requested: { marketplace_root: 'C:/other', version: '3.0.0' } })), want: '', main: 'right' },
  { place: 'the copy is the recorded add\'s', name: 'the record names no folder', got: () => carry(record({ requested: { version: '3.0.0' } })), want: '', main: 'right' },
  { place: 'the copy is the recorded add\'s', name: 'the folder in the record is a number', got: () => carry(record({ requested: { marketplace_root: 7, version: '3.0.0' } })), want: '', main: 'right' },
  { place: 'the copy is the recorded add\'s', name: 'no version on either side', got: () => carry(record({ requested: { marketplace_root: HERE } }), { version: undefined }), want: '', main: 'right' },
  { place: 'the copy is the recorded add\'s', name: 'a second copy behind it', got: () => carry(record(), { copies: 2 }), want: '', main: 'right' },
  { place: 'the copy is the recorded add\'s', name: 'the fresh copy that already followed a cut-off add', got: () => carry(record({ previous_entry: { carried_on: 'add-cut-part-way' } })), want: '', main: 'right' },
  { place: 'the copy is the recorded add\'s', name: 'the same, with the folder written another way', got: () => carry(record({ previous_entry: { carried_on: 'add-cut-part-way' } }), { root: 'c:\\TOOLKIT\\' }), want: '', main: 'right' },
];

// ---- what setup hides -----------------------------------------------------------------------------

const hides = (place, name, text, main) => ({ place, name, got: () => screen(text, 'C:\\Users\\person').includes('hunter2'), want: false, main });
const shows = (place, name, text, main) => ({ place, name, got: () => screen(text, 'C:\\Users\\person'), want: text, main });

const WORDS = [
  hides('the system says it of a program', 'a password in the place of its words', 'git-askpass: hunter2', 'right'),
  hides('the system says it of a program', 'its words and then a password', 'my-token: Permission denied token=hunter2', 'right'),
  hides('the system says it of a program', 'its words, and the password on the next line', 'my-token: Permission denied\npassword: hunter2', 'right'),
  hides('the system says it of a program', 'a password that a shell took for a program', 'get-token: hunter2: command not found', 'right'),
  hides('the system says it of a program', 'a password and its words on the next line', 'password: hunter2\nPermission denied', 'right'),
  hides('the system says it of a program', 'a line of a script that sets a token', 'git-askpass: line 3: GH_TOKEN=hunter2: command not found', 'right'),
  hides('names of keys', 'a quoted name of two words', '{"API key": "hunter2 and more"}', 'shown'),
  hides('names of keys', 'two of them on one line', 'Account key=x; Storage key=hunter2', 'shown'),
  hides('names of keys', 'a name in capitals', 'ENCRYPTION KEY : hunter2', 'shown'),
  hides('names of keys', 'a longer name around it', 'prodAccountKey=hunter2', 'shown'),
  hides('names of keys', 'a sign-in behind a long option', 'curl --proxy-user="me:hunter2" https://example.com', 'shown'),
  // A sign-in in quotes runs to its end quote, whatever stands in it and wherever the quotes are.
  ...[
    ['behind the sign =', 'curl --user="me:one hunter2" https://example.com', 'shown'],
    ['behind -u', 'curl -u "me:one hunter2" https://example.com', 'shown'],
    ['behind --user and a space', 'curl --user "me:one hunter2"', 'shown'],
    ['behind --proxy-user', "curl --proxy-user 'me:one two hunter2'", 'shown'],
    ['a name of two words', 'curl -u "my name:hunter2"', 'shown'],
    ['a name and a password of two words', 'curl --user="my name:one hunter2"', 'shown'],
    ['the quotes round the option too', 'run "--user=me:one hunter2" now', 'shown'],
    ['the quotes round the option and a space', "run '-u me:one hunter2' now", 'shown'],
    ['quotes that are escaped', '{"cmd":"curl --user=\\"me:one hunter2\\" x"}', 'shown'],
    ['an escaped quote in the password', 'curl -u "me:one \\" hunter2" x', 'shown'],
    ['a list of words as node prints it', "spawnargs: [ '-u', 'me:one hunter2' ]", 'shown'],
    ['a list of words as JSON', '["--user","me:one hunter2"]', 'shown'],
    ['no space behind -u', 'curl -u"me:one hunter2"', 'shown'],
    ['no end quote', 'curl -u "me:one hunter2', 'shown'],
    ['more glued to the end quote', 'curl -u "me:one two"hunter2 x', 'shown'],
    // However long the name and the space before it are, and with the other quote in the name.
    ...[200, 201, 5000].flatMap((letters) => [
      [`a name of ${letters} letters`, `curl -u "${'n'.repeat(letters)}:hunter2" x`, 'right'],
      [`a name of ${letters} letters in single quotes, behind the sign =`, `curl --user='${'n'.repeat(letters)}:one hunter2' x`, 'shown'],
      [`a name of ${letters} letters and the quotes round the option too`, `run "--user=${'n'.repeat(letters)}:one hunter2" x`, 'shown'],
      [`${letters} spaces before the quote`, `curl -u${' '.repeat(letters)}"me:hunter2" x`, 'right'],
    ]),
    ['a long mail address as the name', `curl -u "${'n'.repeat(201)}@example.com:hunter2" x`, 'right'],
    ['a long name without quotes', `curl --user=${'n'.repeat(5000)}:hunter2 x`, 'shown'],
    ['the other quote in the name', 'curl -u "o\'brien:hunter2" x', 'shown'],
    ['an option inside another\'s value', 'curl -u=-u=me:hunter2 x', 'shown'],
    ['a second sign-in glued to the end quote of the first', 'curl --user "me: b"--user me:hunter2 x', 'right'],
    ['a name with signs = in it', 'curl --user=cn=me,dc=x:hunter2 y', 'shown'],
    ['quotes round the password alone', 'curl -u me:"one hunter2" x', 'right'],
    ['no quotes', 'curl -u me:hunter2 x', 'right'],
  ].map(([name, text, main]) => hides('a sign-in in quotes', name, text, main)),
  shows('a sign-in in quotes', 'a user without a password', 'curl --user="me" -o "a: b" https://example.com', 'right'),
  shows('a sign-in in quotes', 'a user without a password in the quotes of a longer text', '{"cmd":"curl --user=\\"me\\" -H \\"Accept: json\\""}', 'right'),
  shows('a sign-in in quotes', 'a -u that is no sign-in', 'sort -u "a file": 3 lines', 'right'),
  shows('a sign-in in quotes', 'an option that only starts the same', 'curl --user-agent "tool: one" https://example.com', 'right'),
  { ...shows('a sign-in in quotes', 'what stands behind the end quote', 'curl -u "me:<hidden>" https://example.com', 'end quote gone'), got: () => screen('curl -u "me:one two" https://example.com', 'C:\\Users\\person') },
  shows('names of keys', 'a word that only ends the same way', 'The monkey: brown. No key: press Enter. turkey=1', 'right'),
  shows('names of keys', 'a user without a password', 'curl --user=me https://example.com', 'right'),
];

// ---- what setup says a run did --------------------------------------------------------------------

const CHANGED = 'Setup may already have made changes.';
function ends(stderr, { status = 1, signal = null, kind = 'questions', stdout = '' } = {}) {
  const work = new WorkAfterQuestions({ kind, before: { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }, refused: ['BEGIN'], home: 'C:\\Users\\person' });
  work.stdout(Buffer.from(stdout));
  work.stderr(Buffer.from(stderr));
  const { failure, notes } = work.end(status, signal);
  return `${notes}${failure ? `${failure.message}\n${failure.details}` : ''}`;
}
const says = (place, name, run, { has = [], not = [] }, main) => ({
  place, name, main, want: [],
  got: () => { const text = run(); return [...has.filter((part) => !text.includes(part)).map((part) => `missing: ${part}`), ...not.filter((part) => text.includes(part)).map((part) => `shown: ${part}`)]; },
});
const COUNT = 'Codex helper count requires a non-negative integer';

const RUNS = [
  says('only the answer was refused', 'a step had started', () => ends(`FAIL: ${COUNT}\n`, { stdout: '==> git fetch\n' }), { has: [CHANGED] }, 'right'),
  says('only the answer was refused', 'another failure before it', () => ends(`FAIL: the bridge step broke\nFAIL: ${COUNT}\n`), { has: [CHANGED] }, 'right'),
  says('only the answer was refused', 'the run crashed after it', () => ends(`FAIL: ${COUNT}\n`, { status: 134 }), { has: [CHANGED] }, 'right'),
  says('only the answer was refused', 'the run was stopped after it', () => ends(`FAIL: ${COUNT}\n`, { status: null, signal: 'SIGTERM' }), { has: [CHANGED] }, 'right'),
  says('only the answer was refused', 'a run that asked nothing', () => ends(`FAIL: ${COUNT}\n`, { kind: 'refresh' }), { has: [CHANGED] }, 'right'),
  says('only the answer was refused', 'a step that quotes the words under its own reason', () => ends(`FAIL: the bridge step broke: exit 1\n${COUNT}\n`), { has: [CHANGED, COUNT] }, 'right'),
  says('a warning under a reason', 'the run ended well, so it is a warning', () => ends('FAIL: a helper broke\nWARNING: old copy\nPRIVATE\n', { status: 0 }), { has: ['WARNING: old copy\n', 'Not shown: 1 other line'], not: ['PRIVATE'] }, 'right'),
  says('a warning under a reason', 'a second reason comes after it', () => ends('FAIL: a helper broke\nWARNING: old copy\nPRIVATE\nFAIL: last\n'), { has: ['WARNING: old copy\n', 'a helper broke\nlast'], not: ['PRIVATE'] }, 'right'),
  says('a warning under a reason', 'more lines than setup shows', () => ends(`FAIL: broke\n${'more\n'.repeat(45)}WARNING: old copy\n`), { has: ['WARNING: old copy\n', 'Not shown: 5 other lines'] }, 'counted wrong'),
  says('a warning under a reason', 'the run was stopped', () => ends('FAIL: broke\nWARNING: old copy\nPRIVATE\n', { status: null, signal: 'SIGTERM' }), { has: ['WARNING: old copy\n'], not: ['PRIVATE'] }, 'right'),
  says('a warning under a reason', 'one with a key in it', () => ends('FAIL: broke\nWARNING: token=hunter2\n'), { has: ['WARNING: token=<hidden>'], not: ['hunter2'] }, 'right'),
  says('signs before the first word', 'colours in a key', () => ends('FAIL: token=\u001b[31mhunter2\u001b[0m\n'), { has: ['token=<hidden>'], not: ['hunter2'] }, 'right'),
  says('signs before the first word', 'colours in the middle of a key\'s name', () => ends('FAIL: to\u001b[31mken=hunter2\n'), { has: ['token=<hidden>'], not: ['hunter2'] }, 'right'),
  says('signs before the first word', 'a line of another program with colours', () => ends('\u001b[31mnpm FAIL: PRIVATE\u001b[0m\n'), { has: ['Setup gave no reason', 'Not shown: 1 other line'], not: ['PRIVATE'] }, 'right'),
  says('signs before the first word', 'colours alone, then a reason', () => ends('\u001b[0m\nFAIL: broke\n'), { has: ['Reason: broke'], not: ['Not shown'] }, 'counted'),
];

// ---- a fact that setup cannot show is not read out as a value -------------------------------------

const words = (reason, facts) => new CodexSetupRefusal(reason, facts).message;
const REFUSALS = [
  ...['99.0.0-beta.1', 'v99.0.0', '99.0', '99.0.0+build', 'nightly', undefined].map((version) => says('a version that is no plain x.y.z', `a newer Toolkit ${version}`,
    () => words('downgrade-refused', { installed_version: version, source_version: '3.0.0' }), { has: ['Codex already has a Toolkit whose version is not a plain x.y.z, which is newer than this Toolkit copy (3.0.0).'], not: ['unknown', 'beta', 'nightly'] }, 'Toolkit unknown')),
  says('a version that is no plain x.y.z', 'the copy an open record finds', () => words('unfinished-step', { step: 'plugin-add', status: 'in-progress', next: 'other-version', version: '2.0.0-beta.1' }), { has: ['a Toolkit plugin of a version setup cannot read,'], not: ['unknown', 'beta'] }, 'version unknown'),
  says('a version that is no plain x.y.z', 'a plain one', () => words('downgrade-refused', { installed_version: '99.0.0', source_version: '3.0.0' }), { has: ['Codex already has Toolkit 99.0.0, which is newer'] }, 'right'),
];

test('what meets a rule as it is written and must still be stopped or shown', () => {
  const rows = [...RECORDS, ...WORDS, ...RUNS, ...REFUSALS];
  assert.deepEqual(rows.map((row) => [row.place, row.name, row.got()]), rows.map((row) => [row.place, row.name, row.want]));
});

// ---- a run that only asks for the rebind leaves the record ----------------------------------------

const { bindingScenario, describeRun, repoRoot, runSetupWrite, tmpRoot, treeDigest, writeOldMarketplace, writeUnfinishedReplacement, PLUGIN_ADD_CALL } = require('./support/fake-codex-cli.cjs');
const { EXPECTED_TOOLKIT_VERSION, setupJournalPath } = require('../scripts/setup-codex-toolkit-plugin.cjs');

for (const [name, behaviour, wanted] of [
  ['asked twice', {}, /approve the switch by running/],
  ['with a marketplace list that cannot be read', { marketplaceListFails: true }, /cannot tell which source the marketplace is bound to/],
]) {
  test(`a run from another folder leaves an open record as it was, ${name}`, () => {
    const other = writeOldMarketplace(path.join(tmpRoot(), 'other toolkit'));
    const scenario = bindingScenario({ installed: true, installedVersion: '2.0.0', marketplaceRoot: other, behaviour });
    writeUnfinishedReplacement(scenario.codexHome, { from: '1.0.0', to: '2.0.0', step: 'plugin-add', requested: { marketplace_root: other }, previous_entry: { carried_on: 'add-cut-part-way' } });
    fs.rmSync(path.join(scenario.cacheBase, 'ai-agent-toolkit', '2.0.0', 'hooks'), { recursive: true, force: true });
    const before = fs.readFileSync(setupJournalPath(scenario.codexHome));
    for (let run = 0; run < 2; run += 1) assert.match(scenario.run().stderr, wanted);
    assert.deepEqual(fs.readFileSync(setupJournalPath(scenario.codexHome)), before);
    assert.deepEqual(scenario.calls().filter((call) => call === PLUGIN_ADD_CALL), []);
  });
}

// ---- a copy the recorded add left counts as finished only when it is whole --------------------------

const REPLACED_ONCE = { previous_entry: { carried_on: 'add-cut-part-way' } };
const missScript = ({ cacheBase }) => fs.rmSync(path.join(cacheBase, 'ai-agent-toolkit', EXPECTED_TOOLKIT_VERSION, 'repo', 'scripts', 'toolkit-agent-control.cjs'));
for (const [name, options, entry, wanted] of [
  ['it is whole', {}, {}, null],
  ['it is whole after a second add', {}, REPLACED_ONCE, null],
  ['it is whole, and only Codex has touched it', { plainCache: true }, {}, null],
  ['it misses a script, and a second copy is listed', { prepare: missScript, behaviour: { listsTwoCopies: true } }, {}, /Codex lists 2 Toolkit plugins/],
  ['it misses a script, and the marketplace list cannot be read', { prepare: missScript, behaviour: { marketplaceListFails: true } }, {}, /cannot tell which source the marketplace is bound to/],
  ['it misses a script, and is the second copy already', { prepare: missScript }, REPLACED_ONCE, /the one fresh copy that may follow a cut-off add was already begun/],
  ['the same, with the folder written another way', { prepare: missScript }, { ...REPLACED_ONCE, requested: { marketplace_root: path.join(repoRoot, 'repo') + path.sep + '..' } }, /the one fresh copy that may follow a cut-off add was already begun/],
]) {
  test(`the copy a recorded add left, when ${name}: ${wanted ? 'refused' : 'finished'}, and Codex is asked to change nothing`, () => {
    const scenario = bindingScenario({ installed: true, ...options });
    writeUnfinishedReplacement(scenario.codexHome, { from: '1.0.0', to: EXPECTED_TOOLKIT_VERSION, step: 'plugin-add', ...entry });
    const before = fs.readFileSync(setupJournalPath(scenario.codexHome), 'utf8');
    const result = scenario.run();
    assert.equal(result.status, wanted ? 1 : 0, describeRun(result));
    assert.deepEqual(scenario.calls(), []);
    if (!wanted) return assert.equal(scenario.journal().status, 'completed');
    assert.match(result.stderr, wanted);
    return assert.equal(fs.readFileSync(setupJournalPath(scenario.codexHome), 'utf8'), before, 'the record stays as it was');
  });
}

// ---- a refused downgrade says truly what this run did ---------------------------------------------

const NOTHING = 'No marketplace, plugin or cache changes were made.';
const NEWER = '99.0.0';
const other = () => writeOldMarketplace(path.join(tmpRoot(), 'other toolkit'));
for (const [name, make] of [
  ['nothing else is wrong', () => ({})],
  ['another folder is bound', () => ({ marketplaceRoot: other() })],
  ['another folder is bound and the switch is approved', () => { const root = other(); return { marketplaceRoot: root, args: ['--rebind-marketplace-from', root] }; }],
  ['the marketplace list cannot be read', () => ({ behaviour: { marketplaceListFails: true } })],
  ['the newer copy misses a script', () => ({ prepare: ({ cacheBase }) => fs.rmSync(path.join(cacheBase, 'ai-agent-toolkit', NEWER, 'repo', 'scripts', 'toolkit-agent-control.cjs')) })],
  ['an open record makes setup write that copy\'s start-up files again', () => ({ plainCache: true, record: true })],
  ['an open record finds that copy ready', () => ({ record: true })],
  ['its version is not a plain one', () => ({ installedVersion: '99.0.0-beta.1' })],
]) {
  test(`a newer Toolkit in Codex is kept, and setup says what it wrote, when ${name}`, () => {
    const { args = [], record: open, ...options } = make();
    const scenario = bindingScenario({ installed: true, installedVersion: NEWER, ...options });
    if (open) writeUnfinishedReplacement(scenario.codexHome, { from: '1.0.0', to: '2.0.0', step: 'plugin-add' });
    const cache = treeDigest(scenario.cacheBase);
    const result = scenario.run(args);
    assert.equal(result.status, 1, describeRun(result));
    assert.ok(result.stderr.includes(`Refusing downgrade: Codex already has ${options.installedVersion ? 'a Toolkit whose version is not a plain x.y.z' : `Toolkit ${NEWER}`}, which is newer than this Toolkit copy (${EXPECTED_TOOLKIT_VERSION}).`), describeRun(result));
    assert.deepEqual(scenario.calls(), []);
    const untouched = JSON.stringify(treeDigest(scenario.cacheBase)) === JSON.stringify(cache);
    assert.equal(result.stderr.includes(NOTHING), untouched, describeRun(result));
    assert.equal(result.stderr.includes('Setup only wrote the start-up files of the installed copy again'), !untouched, describeRun(result));
    assert.ok(result.stderr.includes(refusalFrom(result.stdout).message), 'setup is told the same');
  });
}

test('a newer copy behind a record that cannot be read is refused for the record, with no word of a downgrade', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: NEWER });
  fs.writeFileSync(setupJournalPath(scenario.codexHome), '{');
  const result = scenario.run();
  assert.equal(result.status, 1, describeRun(result));
  assert.match(result.stderr, /the record cannot be read as one this setup wrote/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /downgrade|changes were made/);
  assert.deepEqual(scenario.calls(), []);
});

test('the line for setup is printed only when setup asks for it', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: NEWER });
  const result = runSetupWrite(scenario.codexHome, scenario.fakeCodex, { json: false });
  assert.match(result.stderr, /Refusing downgrade/);
  assert.equal(result.stdout.trim(), '');
});
