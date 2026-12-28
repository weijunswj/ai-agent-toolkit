'use strict';

// The one JSON line that the Codex setup helper prints for a refusal, and what a full setup run shows of it: the words
// Toolkit wrote, from facts of a listed shape. Anything else in that line hides the refusal, so no text of Codex, of a
// record or of another program reaches the person this way. The real helper in a real setup run:
// codex-setup-refusals-full-run.test.cjs and its -words file.
// main: what setup did with the row before ("withheld" where the answer was right already).
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { CodexSetupRefusal, refusalFrom } = require('../scripts/codex-setup-refusals.cjs');
const { shownRefusal } = require('../scripts/setup-core-codex.cjs');

const REBIND = { current_source: 'C:/old toolkit', previous: 'usable', this_folder: 'C:/new toolkit', codex_cli: '', copy_repaired: false };
const line = (reason, facts = {}) => new CodexSetupRefusal(reason, facts).line;
const withFacts = (reason, facts, changes) => JSON.stringify({ ...JSON.parse(line(reason, facts)), ...changes });
const rebind = (changes) => withFacts('rebind-required', REBIND, changes);
const downgrade = (changes) => withFacts('downgrade-refused', { installed_version: '9.9.1', source_version: '9.9.0' }, changes);
const step = (changes) => withFacts('unfinished-step', { step: 'plugin-add', status: 'in-progress', next: 'put-back', named_folder: 'C:/old', this_folder: 'C:/new', journal: 'C:/x/j.json' }, changes);

const HIDDEN = [
  // The line itself.
  ['nothing', '', 'withheld'],
  ['a line cut short', rebind().slice(0, -4), 'withheld'],
  ['plain words', 'FAIL: something private', 'withheld'],
  ['words before it', `private\n${rebind()}`, 'withheld'],
  ['words behind it', `${rebind()}\nprivate`, 'withheld'],
  ['a second refusal behind it', `${rebind()}\n${downgrade()}`, 'withheld'],
  ['a list of refusals', `[${rebind()}]`, 'withheld'],
  ['a result that is no refusal', '{"ok":true,"cache_root":"C:/private"}', 'withheld'],
  ['a refusal that says all is well', rebind({ ok: true }), 'withheld'],
  ['a reason setup does not know', rebind({ reason_code: 'private-reason' }), 'withheld'],
  ['a reason that every object has', rebind({ reason_code: 'constructor' }), 'withheld'],
  ['one fact too many', rebind({ note: 'private' }), 'withheld'],
  ['one fact too few', rebind({ this_folder: undefined }), 'withheld'],
  // A version, a step, a count.
  ['a version with a command in it', downgrade({ installed_version: '9.9.1; private' }), 'withheld'],
  ['a version of two lines', downgrade({ installed_version: '9.9.1\n9.9.2' }), 'withheld'],
  ['a version that is a list', downgrade({ installed_version: ['9.9.1'] }), 'withheld'],
  ['a repair that is no yes or no', downgrade({ copy_repaired: 'private' }), 'withheld'],
  ['a step setup never writes', step({ step: 'private step' }), 'withheld'],
  ['a status setup never writes', step({ status: 'private' }), 'withheld'],
  ['a next step setup does not know', step({ next: 'private' }), 'withheld'],
  ['a problem in the words of Codex', withFacts('binding-unclear', {}, { problem: 'token=private' }), 'withheld'],
  ['a state of the old folder in other words', rebind({ previous: 'private' }), 'withheld'],
  ['a last look in other words', withFacts('binding-changed', { seen: 'config-saved' }, { seen: 'private' }), 'withheld'],
  ['a count that is text', step({ count: '2 private' }), 'withheld'],
  // A folder that would end or change the printed command.
  ...['C:/a" ; private "', 'C:/a$(private)', 'C:/a`private`', 'C:/a\nprivate', 'private/folder', 'C:\\private\\', 'C:/a\u201d; private', 'C:/a\u200bprivate', 'C:/a\u202eprivate', `C:/${'private'.repeat(200)}`, 'C:/a!private', 'C:/<hidden>', 7, null]
    .map((folder) => [`the folder ${JSON.stringify(folder).slice(0, 40)}`, rebind({ current_source: folder }), 'withheld']),
  ['a command line with a second command', rebind({ codex_cli: 'codex; private' }), 'withheld'],
];

test('a line that is not exactly one refusal with facts of the listed shape shows nothing', () => {
  assert.deepEqual(HIDDEN.map(([name, output]) => [name, shownRefusal(output)?.message]), HIDDEN.map(([name]) => [name, undefined]));
});

test('every refusal comes back from its line with the same words', () => {
  const folders = { this_folder: 'C:/new toolkit', named_folder: 'C:/old toolkit', journal: 'C:/x/journal.json', aside: 'C:/x/aside.json' };
  const nexts = ['record-not-ours', 'list-unreadable', 'rebind-unnamed', 'restore-previous', 'put-back', 'binding-unclear', 'second-copy', 'other-source', 'many-plugins', 'other-version', 'unknown'];
  const refusals = [
    ...nexts.map((next) => ['unfinished-step', { ...folders, next, step: 'plugin-add', status: 'in-progress', count: 2, version: '1.2.3', problem: 'ambiguous' }]),
    ...nexts.map((next) => ['unfinished-step', { next }]),
    ['record-held', folders], ['record-held', {}], ['leftover-state', folders], ['leftover-state', {}], ['rebind-required', REBIND], ['rebind-required', { ...REBIND, copy_repaired: true }],
    ...['gone', 'unreachable', 'unusable'].map((previous) => ['rebind-required', { ...REBIND, previous }]), ['rebind-required', {}], ['rebind-required', { ...REBIND, codex_cli: 'C:/apps/codex.exe' }], ['rebind-required', { ...REBIND, codex_cli: './codex' }],
    ['binding-unclear', { problem: 'list-failed' }], ['binding-unclear', {}], ['binding-changed', {}], ...['config-saved', 'other-folder', 'unclear'].map((seen) => ['binding-changed', { seen, problem: 'list-failed' }]), ['downgrade-refused', { installed_version: '9.9.1', source_version: '9.9.0' }],
    ['downgrade-refused', { installed_version: 'nightly', source_version: '9.9.0' }], ['codex-not-found', {}],
  ];
  for (const [reason, facts] of refusals) {
    const refusal = new CodexSetupRefusal(reason, facts, 'private words of Codex');
    const back = refusalFrom(`${refusal.line}\n`);
    assert.equal(`${back.message}\n  Read: private words of Codex`, refusal.message);
    assert.doesNotMatch(back.message, /undefined|null|private|""|\bNaN\b/, back.message);
    assert.match(back.message, /Next: /);
    assert.doesNotMatch(back.message.split('\n')[0], /[A-Za-z]:[\\/]/, 'the first line names no folder');
  }
});

test('a folder that a command cannot carry safely is not put in one, and setup says so', () => {
  const words = (reason, facts) => new CodexSetupRefusal(reason, facts).message;
  const odd = 'C:/a$(b)';
  assert.match(words('leftover-state', { this_folder: odd }), /This Toolkit folder has a sign|this Toolkit folder has a sign in its name that a command cannot carry safely\. Move Toolkit to a folder with a plain name/);
  const boundOdd = words('rebind-required', { ...REBIND, current_source: odd });
  assert.match(boundOdd, /Bound now: a folder that is not shown[^]*the folder bound now has a sign in its name that a command cannot carry safely/);
  assert.match(boundOdd, /in this order:\n {2}codex plugin marketplace remove ai-agent-toolkit-local --json\n {2}codex plugin marketplace add "C:\/new toolkit" --json\n {2}then run setup again/);
  assert.match(words('rebind-required', { ...REBIND, this_folder: odd }), /this Toolkit folder has a sign in its name [^]*Move Toolkit to a folder with a plain name and run setup from there/);
  assert.match(words('unfinished-step', { next: 'restore-previous', named_folder: odd, this_folder: 'C:/new' }), /The record names no folder that a command can carry safely, so add this Toolkit folder with `codex plugin marketplace add "C:\/new" --json`/);
  for (const reason of ['leftover-state', 'rebind-required', 'unfinished-step']) assert.ok(!words(reason, { next: 'put-back', named_folder: odd, this_folder: odd, current_source: odd, journal: odd, aside: odd }).includes('$('), reason);
});

test('one command is enough when the record names this very folder', () => {
  const words = new CodexSetupRefusal('unfinished-step', { next: 'put-back', named_folder: 'C:\\Toolkit', this_folder: 'c:/toolkit/' }).message;
  assert.equal(words.match(/marketplace add/g).length, 1);
  assert.doesNotMatch(words, /If that folder is gone/);
  // Folders that only look alike get both commands.
  for (const named of ['C:\\Toolkit2', 'D:\\Toolkit', 'C:\\Toolkit\\repo', 'C:\\Tool kit', '\\\\server\\Toolkit']) {
    const both = new CodexSetupRefusal('unfinished-step', { next: 'put-back', named_folder: named, this_folder: 'c:/toolkit/' }).message;
    // In double quotes Bash would take one of the two backslashes away.
    const shown = named.startsWith('\\\\') ? `'${named}'` : `"${named}"`;
    assert.ok(both.includes(`add ${shown} --json`) && both.includes('If that folder is gone, add this Toolkit folder instead with `codex plugin marketplace add "c:/toolkit/" --json`'), both);
  }
});

test('only a repair setup did itself changes the claim that nothing was changed', () => {
  for (const reason of ['leftover-state', 'rebind-required', 'binding-unclear', 'downgrade-refused']) {
    assert.match(new CodexSetupRefusal(reason, {}).message, /No marketplace, plugin or cache changes were made\./, reason);
    const repaired = new CodexSetupRefusal(reason, { copy_repaired: true }).message;
    assert.doesNotMatch(repaired, /changes were made/, reason);
    assert.match(repaired, /Setup only wrote the start-up files of the installed copy again/, reason);
  }
});

test('the home folder and a key in a folder name are hidden, and setup says what to put there', () => {
  const home = path.join(os.homedir(), 'old toolkit');
  const shown = shownRefusal(rebind({ current_source: home, this_folder: 'C:/token=abcdef/toolkit' })).message;
  assert.ok(!shown.includes(os.homedir()) && !shown.includes('abcdef'), shown);
  assert.ok(shown.includes(path.join('$HOME', 'old toolkit')), shown);
  assert.match(shown, /Put its real name where <hidden> stands\.$/);
  assert.doesNotMatch(shownRefusal(rebind()).message, /<hidden>/);
});
