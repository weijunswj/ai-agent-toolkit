'use strict';

// What a setup run says and does once its questions are answered or not needed. Each row runs a stand-in
// for the managed copy through the real hand-off, in a program of its own that ends as setup does.
// place: the rule the row tries to get past. main: what the code before this rule did with the same input,
// "right" where it already gave this answer.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const core = require('../scripts/setup-toolkit-core.cjs');
const { WorkAfterQuestions, SetupStepError, reportSetupError, screen } = require('../scripts/setup-after-questions.cjs');
const { tmpRoot, isolatedHomeEnv, noHostMarkers, createFakeManagedSetupScript } = require('./toolkit-setup-test-support.cjs');

const BEGIN = core.QUESTION_BANK_BEGIN;
const COMPLETE = core.QUESTION_BANK_COMPLETE;
const PAUSE = 'SETUP PAUSED: Setup question bank requires an answer: reply yes or no.\\nQuestion bank pause is intentional. Ask the user for the missing setup answers.\\n';
const PAUSE_LINE = 'displayed the complete question bank and requires additional approved answers';
const CHANGED = 'Setup may already have made changes.';
const NO_WRITE = 'No approval shortcut or setup write is allowed';

const KINDS = {
  questions: { argv: ['--execute'], acknowledgement: 'question-bank-visible' },
  refresh: { argv: ['--execute', '--refresh'], event: 'refresh-kept-current', acknowledgement: 'refresh-kept-current-visible' },
  nothing: { argv: ['--execute'], event: 'setup-nothing-to-change', acknowledgement: 'setup-nothing-to-change-visible' },
};

// The stand-in: its words before the questions, the questions (or that there are none), then its work.
// In its lines, out() and err() write at once, later() waits so that the next write is a chunk of its own.
function childSource({ kind = 'questions', before = '', work = '', exit = 0, extraReceipt = '' }, folder) {
  const { event, acknowledgement } = KINDS[kind];
  return `'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const all = (fd, text) => { const bytes = Buffer.from(text); let at = 0; while (at < bytes.length) { try { at += fs.writeSync(fd, bytes, at); } catch (error) { if (error.code !== 'EAGAIN') throw error; } } };
const out = (text) => all(1, text);
const err = (text) => all(2, text);
const later = () => new Promise((resolve) => setTimeout(resolve, 60));
const done = () => fs.writeFileSync(${JSON.stringify(path.join(folder, 'done'))}, '');
const home = require('node:os').homedir();
(async () => {
  ${before}
  const bank = ${JSON.stringify(`${BEGIN}\n# Toolkit setup choices\n${COMPLETE}\n`)};
  const receipt = { protocol: ${JSON.stringify(core.MANAGED_QUESTION_BANK_PROTOCOL)}, stream: 'stdout', question_count: 1 };
  ${extraReceipt}
  ${event ? `all(3, JSON.stringify({ ...receipt, event: ${JSON.stringify(event)} }) + '\\n');`
    : `out(bank);
  all(3, JSON.stringify({ ...receipt, event: 'question-bank-complete', begin_markers: 1, complete_markers: 1, bank_byte_length: Buffer.byteLength(bank), bank_sha256: crypto.createHash('sha256').update(bank).digest('hex') }) + '\\n');`}
  if (fs.readFileSync(4, 'utf8').trim() !== ${JSON.stringify(acknowledgement)}) process.exit(91);
  fs.writeFileSync(${JSON.stringify(path.join(folder, 'acknowledged'))}, '');
  ${work}
  process.exit(${exit});
})();
`;
}

// The parent: the real hand-off and the real words at its end, in its own program.
const PARENT = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const [coreFile, folder, argv, input] = [process.argv[2], process.argv[3], JSON.parse(process.argv[4]), process.argv[5]];
const core = require(coreFile);
const options = { timeoutMs: input === 'late-parent' ? 1 : 60000 };
if (input === 'too-long-at-start') options.stdinInput = Buffer.alloc(70000, 'x');
if (['too-long', 'breaks'].includes(input)) {
  options.stdinSource = new PassThrough();
  const wait = setInterval(() => {
    if (!fs.existsSync(path.join(folder, 'acknowledged'))) return;
    clearInterval(wait);
    if (input === 'breaks') { options.stdinSource.write('yes'); setTimeout(() => options.stdinSource.destroy(new Error('the pipe broke')), 100); }
    else options.stdinSource.end(Buffer.alloc(70000, 'x'));
  }, 20);
}
core.runManagedQuestionBankChild(path.join(folder, 'child.cjs'), folder, argv, options)
  .then((status) => { process.exitCode = status; }, (error) => { process.exitCode = core.reportSetupError(error); });
if (input === 'late-parent') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
`;

const ENV = { ...process.env, ...noHostMarkers() };
function start(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const [out, err] = [[], []];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
  });
}

async function handOff(row) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-after-'));
  try {
    fs.writeFileSync(path.join(folder, 'child.cjs'), childSource(row, folder));
    fs.writeFileSync(path.join(folder, 'parent.cjs'), PARENT);
    const home = path.join(folder, 'Home Folder');
    const result = await start([path.join(folder, 'parent.cjs'), require.resolve('../scripts/setup-toolkit-core.cjs'), folder, JSON.stringify(KINDS[row.kind || 'questions'].argv), row.input || ''],
      { ...ENV, HOME: home, USERPROFILE: home });
    return { ...result, folder, home, done: fs.existsSync(path.join(folder, 'done')), acknowledged: fs.existsSync(path.join(folder, 'acknowledged')) };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

const READS_ANSWER = "let size = 0; for await (const chunk of process.stdin) size += chunk.length; if (size > 65536) { err('FAIL: the answer is too long\\n'); process.exit(1); } done();";
const REBIND = "err('FAIL: The plugin is registered to a different Toolkit copy (' + home + '\\\\old copy).\\nTo use this copy instead, approve the switch by running:\\n  node \"' + home + '\\\\new\\\\setup.cjs\" --write\\nthen run setup again.\\n');";

const ROWS = [
  // No size of the output stops the work, and all of it is shown.
  { place: 'size', name: '300 KB of error output', work: "err('noise\\n'.repeat(50000)); done();", status: 0, done: true, err: ['Not shown: 50000 other lines'], main: 'stopped' },
  { place: 'size', name: '1.5 MB of normal output', work: "out('x'.repeat(1500000) + 'THE END'); done();", status: 0, done: true, out: ['THE END'], main: 'stopped' },
  { place: 'size', name: '300 KB of error output, then a failed step', work: "err('noise\\n'.repeat(50000)); err('FAIL: the bridge step broke\\n');", exit: 1, status: 1, err: [CHANGED, 'Reason: the bridge step broke'], main: 'stopped' },
  { place: 'size', name: 'both outputs too big in a refresh', kind: 'refresh', work: "out('x'.repeat(1400000)); err('noise\\n'.repeat(50000)); out('THE END'); done();", status: 0, done: true, out: ['THE END'], main: 'stopped' },

  // After the questions were shown, a marker in the output says nothing about how the run went.
  { place: 'marker after the questions', name: 'a run that ends well', work: `out('see ${BEGIN}\\n'); done();`, status: 0, done: true, not: [NO_WRITE], main: 'called failed' },
  { place: 'marker after the questions', name: 'then a failed step', work: `out('see ${BEGIN}\\n'); err('FAIL: the bridge step broke\\n');`, exit: 1, status: 1, err: ['Reason: the bridge step broke'], main: 'no reason' },
  { place: 'marker after the questions', name: 'then a wait for an answer', work: `out('see ${COMPLETE}\\n'); err('${PAUSE}');`, exit: 23, status: 23, err: [PAUSE_LINE], main: 'called failed' },
  { place: 'marker after the questions', name: 'on the error output', work: `err('see ${BEGIN}\\n'); done();`, status: 0, done: true, err: ['Not shown: 1 other line '], main: 'called failed' },

  // A run that said it has no questions may not print any.
  { place: 'questions after none', name: 'a marker in two chunks after 200 KB', kind: 'refresh', work: `out('x'.repeat(200000)); await later(); out(${JSON.stringify(BEGIN.slice(0, 20))}); await later(); out(${JSON.stringify(BEGIN.slice(20))});`, status: 1, err: ['control receipt', CHANGED], not: [NO_WRITE], main: 'said nothing was written' },
  { place: 'questions after none', name: 'a marker, then a failed step', kind: 'refresh', work: `out(${JSON.stringify(BEGIN)}); err('FAIL: the bridge step broke\\n');`, exit: 1, status: 1, err: ['control receipt', 'Reason: the bridge step broke'], main: 'no reason' },
  { place: 'questions after none', name: 'a marker on the error output', kind: 'nothing', work: `err(${JSON.stringify(`${BEGIN}\n`)});`, status: 1, err: ['control receipt', CHANGED], main: 'called done' },
  { place: 'questions after none', name: 'the end marker, letter by letter, and exit 24', kind: 'nothing', work: `for (const letter of ${JSON.stringify(COMPLETE)}) { out(letter); await new Promise((resolve) => setTimeout(resolve, 2)); }`, exit: 24, status: 1, err: ['control receipt', CHANGED], main: 'said nothing was written' },
  { place: 'questions after none', name: 'a marker that starts before the go-ahead', kind: 'refresh', before: `out(${JSON.stringify(BEGIN.slice(0, 20))}); await later();`, work: `out(${JSON.stringify(BEGIN.slice(20))});`, status: 1, err: ['control receipt', CHANGED], main: 'said nothing was written' },

  // The answers sent to setup never stop a run that may be writing, and half an answer is never taken.
  { place: 'input', name: 'too long, and not read', input: 'too-long', work: 'await later(); await later(); done();', status: 0, done: true, main: 'stopped' },
  { place: 'input', name: 'too long, and read', input: 'too-long', work: READS_ANSWER, status: 1, done: false, err: ['Reason: the answer is too long'], main: 'no reason' },
  { place: 'input', name: 'broke off after "yes"', input: 'breaks', work: READS_ANSWER, status: 1, done: false, err: ['broke off before their end', 'the answer is too long'], main: 'no reason' },
  { place: 'input', name: 'broke off, and not read', input: 'breaks', work: 'await later(); await later(); await later(); done();', status: 0, done: true, main: 'stopped' },

  // A run that is being stopped gets no go-ahead.
  { place: 'no go-ahead', name: 'its time ran out with the questions waiting', input: 'late-parent', work: 'done();', status: 1, acknowledged: false, err: ['timed out before the question-bank protocol completed', NO_WRITE], main: 'right' },
  { place: 'no go-ahead', name: 'its input was too long at the start', input: 'too-long-at-start', work: 'done();', status: 1, acknowledged: false, err: ['input exceeded the bounded transport limit', NO_WRITE], main: 'right' },
  { place: 'no go-ahead', name: 'a good receipt behind a bad one', extraReceipt: "all(3, 'not a receipt\\n'); await later();", work: 'done();', status: 1, acknowledged: false, err: [NO_WRITE], main: 'right' },
  { place: 'no go-ahead', name: 'questions on the error output too', before: `err(${JSON.stringify(`${BEGIN}\n`)}); await later();`, work: 'done();', status: 1, acknowledged: false, err: ['on stderr instead of documented stdout', NO_WRITE], main: 'right' },

  // The control channel has done its part.
  { place: 'control channel', name: '5 KB more on it', work: "all(3, 'x'.repeat(5000)); await later(); done();", status: 0, done: true, main: 'stopped' },
  { place: 'control channel', name: 'a second receipt', work: "all(3, '{}\\n'); done();", status: 0, done: true, main: 'called failed' },
  { place: 'control channel', name: 'a second receipt, then a failed step', work: "all(3, '{}\\n'); err('FAIL: the bridge step broke\\n');", exit: 1, status: 1, err: ['Reason: the bridge step broke'], main: 'no reason' },
  { place: 'control channel', name: 'closed', work: 'fs.closeSync(3); done();', status: 0, done: true, main: 'right' },

  // A run that ended well still shows what went wrong on the way.
  { place: 'ended well', name: 'a failure setup went on from', work: "err('FAIL: an optional step broke\\n'); done();", status: 0, err: ['Setup went on to its end after a step reported:\nan optional step broke'], main: 'hidden' },
  { place: 'ended well', name: 'a warning and a failure, exit 24', work: "err('WARNING: old copy\\nFAIL: an optional step broke\\n');", exit: 24, status: 24, err: ['WARNING: old copy', 'an optional step broke'], main: 'hidden' },
  { place: 'ended well', name: 'a line with no label', work: "err('PRIVATE RAW LOG\\n');", status: 0, err: ['Not shown: 1 other line '], not: ['PRIVATE RAW LOG'], main: 'hidden' },
  { place: 'ended well', name: 'the error output closed', work: 'fs.closeSync(2);', exit: 24, status: 24, silent: true, main: 'right' },

  // Only a run that waits for an answer says so.
  { place: 'waits for an answer', name: 'it does', work: `err('${PAUSE}');`, exit: 23, status: 23, err: [PAUSE_LINE], not: [CHANGED], main: 'right' },
  { place: 'waits for an answer', name: 'the helper setting was not applied', work: "err('SETUP PAUSED: Selected helper setting remains unapplied. The file changed.\\nQuestion bank pause is intentional. Ask the user for the missing setup answers.\\n');", exit: 23, status: 23, err: [CHANGED, 'Reason: Selected helper setting remains unapplied. The file changed.'], not: [PAUSE_LINE, 'missing setup answers'], main: 'asked for answers' },
  { place: 'waits for an answer', name: 'a refresh, which showed no questions', kind: 'refresh', work: `err('${PAUSE}');`, exit: 23, status: 1, err: ['after the refresh kept your current answers', CHANGED, 'Reason: '], not: [PAUSE_LINE, 'missing setup answers'], main: 'no reason' },
  { place: 'waits for an answer', name: 'a failed step before it', work: `err('FAIL: the bridge step broke\\n${PAUSE}');`, exit: 23, status: 23, err: [CHANGED, 'the bridge step broke'], not: [PAUSE_LINE], main: 'asked for answers' },
  { place: 'waits for an answer', name: 'exit 23 with no words', work: '', exit: 23, status: 23, err: [CHANGED, 'Setup gave no reason (exit code 23).'], not: [PAUSE_LINE], main: 'asked for answers' },
  { place: 'waits for an answer', name: 'two waits', work: `err('${PAUSE}SETUP PAUSED: Selected helper setting remains unapplied. The file changed.\\n');`, exit: 23, status: 23, err: ['The file changed.'], not: [PAUSE_LINE], main: 'asked for answers' },
  { place: 'waits for an answer', name: 'nothing to change, helper setting not applied', kind: 'nothing', work: "err('SETUP PAUSED: Selected helper setting remains unapplied. The file changed.\\n');", exit: 23, status: 1, err: ['after setup found no setting to change', 'The file changed.'], not: [PAUSE_LINE], main: 'no reason' },

  // A reason is only what setup said itself, and its absence is said.
  { place: 'no reason', name: 'raw text only', work: "err('PRIVATE RAW LOG\\n');", exit: 9, status: 1, err: ['Setup gave no reason (exit code 9).', 'Not shown: 1 other line '], not: ['PRIVATE RAW LOG', NO_WRITE], main: 'said nothing was written' },
  { place: 'no reason', name: 'a crash after a helper failed', work: "err('FAIL: a helper broke\\nPRIVATE STACK\\n');", exit: 134, status: 1, err: ['Setup gave no reason (exit code 134).', 'Failures printed before it ended:\na helper broke'], not: ['PRIVATE STACK'], main: 'no reason' },
  { place: 'no reason', name: 'silence after a named step', work: "out('\\n==> sync the skills\\n');", exit: 1, status: 1, err: ['Last step started: sync the skills', 'Setup gave no reason (exit code 1).'], main: 'said nothing was written' },
  { place: 'no reason', name: 'the error output closed', work: 'fs.closeSync(2);', exit: 1, status: 1, err: [CHANGED, 'Setup gave no reason (exit code 1).'], main: 'said nothing was written' },

  // The step's own name and every line of its reason stay.
  { place: 'the step and its reason', name: 'a failure inside the output it quotes', work: "err('FAIL: bridge check failed with exit code 1: a warning\\nFAIL: inner reason\\n');", exit: 1, status: 1, err: ['bridge check failed with exit code 1: a warning', 'inner reason'], main: 'no reason' },
  { place: 'the step and its reason', name: 'four lines with a command', work: REBIND, exit: 1, status: 1, err: ['different Toolkit copy ($HOME\\old copy).\nTo use', '  node "$HOME\\new\\setup.cjs" --write\nthen run setup again.'], main: 'no reason' },
  { place: 'the step and its reason', name: 'Windows line ends in a refresh', kind: 'refresh', work: "err('FAIL: first\\r\\nsecond\\r\\n');", exit: 1, status: 1, err: ['Reason: first\nsecond\n'], main: 'no reason' },
  { place: 'the step and its reason', name: 'cut in chunks inside the label and a letter, no line end', work: "err('noise\\nFA'); await later(); err('IL: caf'); fs.writeSync(2, Buffer.from([0xc3])); await later(); fs.writeSync(2, Buffer.from([0xa9]));", exit: 1, status: 1, err: ['Reason: caf\u00e9', 'Not shown: 1 other line '], main: 'no reason' },

  // What is left out is counted.
  { place: 'too many', name: '60 failures of a helper before the step\'s own', work: "for (let n = 0; n < 60; n += 1) err('FAIL: helper ' + n + '\\n'); err('FAIL: the bridge step broke\\n');", exit: 1, status: 1, err: ['helper 0\n', '[21 more failure lines not shown]', 'helper 59\nthe bridge step broke'], main: 'no reason' },
  { place: 'too many', name: '60 lines under the reason', work: "err('FAIL: the bridge step broke\\n' + 'more\\n'.repeat(60));", exit: 1, status: 1, err: ['Reason: the bridge step broke\nmore', 'Not shown: 20 other lines'], main: 'no reason' },
  { place: 'too many', name: '50 warnings', work: "err('WARNING: old copy\\n'.repeat(50)); done();", status: 0, err: ['WARNING: old copy', 'Not shown: 10 other lines'], main: 'hidden' },
  { place: 'too many', name: 'a line of 9,000 characters that ends in a key', work: "err('FAIL: ' + 'word '.repeat(1597) + 'key ghp_' + 'A1b2'.repeat(300) + '\\n');", exit: 1, status: 1, err: ['Reason: word', '[cut]'], not: ['ghp_'], main: 'no reason' },

  // Warnings of the managed copy reach the person.
  { place: 'warnings', name: 'a run that ends well', work: "err('WARNING: old copy\\n'); done();", status: 0, err: ['WARNING: old copy'], main: 'hidden' },
  { place: 'warnings', name: 'a run that fails', work: "err('WARN: old copy\\nFAIL: the bridge step broke\\n');", exit: 1, status: 1, err: ['WARN: old copy', 'Reason: the bridge step broke'], main: 'hidden' },
  { place: 'warnings', name: 'one before the questions', before: "err('WARNING: old copy\\n');", work: 'done();', status: 0, err: ['WARNING: old copy'], main: 'hidden' },
  { place: 'warnings', name: 'one with a sign-in in it, in a refresh', kind: 'refresh', work: "err('WARNING: no answer from https://user:secret@example.com/x.git\\n'); done();", status: 0, err: ['https://<hidden>@example.com/x.git'], not: ['secret'], main: 'hidden' },

  // What came before the questions is not why a later step failed.
  { place: 'before the questions', name: 'a failure, then a good run', before: "err('FAIL: old news\\n');", work: 'done();', status: 0, err: ['Not shown: 1 other line '], not: ['old news'], main: 'hidden' },
  { place: 'before the questions', name: 'a failure, then another', before: "err('FAIL: old news\\n');", work: "err('FAIL: the bridge step broke\\n');", exit: 1, status: 1, err: ['Reason: the bridge step broke'], not: ['old news'], main: 'no reason' },
  { place: 'before the questions', name: 'a step, then a failure with no step', kind: 'refresh', before: "out('==> old step\\n');", work: "err('FAIL: the file is locked\\n');", exit: 1, status: 1, err: ['Reason: the file is locked'], not: ['Last step started'], main: 'no reason' },
  { place: 'before the questions', name: 'half a warning', before: "err('WARN'); await later();", work: "err('ING: old copy\\n'); done();", status: 0, err: ['WARNING: old copy'], main: 'hidden' },
];

test('after the questions, setup finishes its work or says which step failed and why', { concurrency: 6 }, async (t) => {
  await Promise.all(ROWS.map((row) => t.test(`${row.place}: ${row.name}`, async () => {
    const result = await handOff(row);
    const shown = `exit ${result.status}\n${result.stdout.slice(-800)}\n--\n${result.stderr.slice(0, 3000)}`;
    assert.equal(result.status, row.status, shown);
    for (const text of row.out || []) assert.ok(result.stdout.includes(text), `missing on the output: ${text}\n${shown}`);
    for (const text of row.err || []) assert.ok(result.stderr.includes(text), `missing: ${text}\n${shown}`);
    for (const text of [...(row.not || []), result.folder]) assert.ok(!`${result.stdout}\n${result.stderr}`.includes(text), `shown: ${text}\n${shown}`);
    for (const fact of ['done', 'acknowledged']) if (fact in row) assert.equal(result[fact], row[fact], `${fact}\n${shown}`);
    if (row.silent) assert.equal(result.stderr, '', shown);
    if (row.status === 1 && row.acknowledged !== false) assert.ok(!result.stderr.includes(NO_WRITE), shown);
  })));
});

test('a run that a signal ended says so, and shows no raw text as its reason', () => {
  const end = (kind, stderr) => {
    const work = new WorkAfterQuestions({ kind, before: { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }, refused: [BEGIN], home: '/home/person' });
    work.stdout(Buffer.from('==> install the plugin\n'));
    work.stderr(Buffer.from(stderr));
    return work.end(null, 'SIGTERM');
  };
  for (const [kind, words] of [['questions', 'after the questions'], ['refresh', 'after the refresh kept your current answers'], ['nothing-to-change', 'after setup found no setting to change']]) {
    assert.equal(end(kind, '').failure.message, `Setup was stopped ${words}, before it finished. ${CHANGED}`);
  }
  const { failure, notes } = end('questions', 'FAIL: a helper broke\nPRIVATE STACK\n');
  assert.equal(failure.details, 'Last step started: install the plugin\nSetup gave no reason.\nFailures printed before it ended:\na helper broke');
  assert.match(notes, /^Not shown: 1 other line /);
});

test('keys, passwords and the home folder leave the text, and the rest stays', () => {
  const windows = 'C:\\Users\\Some One';
  const commit = '0b949cc364f1a2b3c4d5e6f708192a3b4c5d6e7f';
  for (const [text, want, home = windows] of [
    ['fetch https://user:secret@example.com/x.git failed', 'fetch https://<hidden>@example.com/x.git failed'],
    ['https://a:b@example.com and ssh://me:p@ss/w0rd@example.com/x', 'https://<hidden>@example.com and ssh://<hidden>@example.com/x'],
    ['https://token@example.com/x', 'https://<hidden>@example.com/x'],
    ['http://localhost:8080/a@b and https://example.com/x.git', 'http://localhost:8080/a@b and https://example.com/x.git'],
    ['password="two words', 'password=<hidden>'],
    ['{"api_key": "two words", "name": "x"}', '{"api_key": <hidden>, "name": "x"}'],
    ['curl --token abc --verbose', 'curl --token <hidden> --verbose'],
    ['Authorization: Basic abc def\nnext line', 'Authorization: <hidden>\nnext line'],
    ['sent Bearer abcdefgh12 twice', 'sent Bearer <hidden> twice'],
    [`key ghp_${'A1b2'.repeat(9)} and sk-ant-${'x1'.repeat(8)}`, 'key <hidden> and <hidden>'],
    [`-----BEGIN ${'PRIVATE'} KEY-----\nabc\ndef`, '<hidden>'],
    ['\u001b[31mred\u001b[0m', 'red'],
    [`cannot fast-forward from ${commit} to ${commit}`, `cannot fast-forward from ${commit} to ${commit}`],
    ['node "C:\\Users\\Some One\\new\\setup.cjs" --write', 'node "$HOME\\new\\setup.cjs" --write'],
    ["node 'c:/users/some one/new/setup.cjs' --write", 'node "$HOME/new/setup.cjs" --write'],
    ['/c/Users/Some One/x and C:\\\\Users\\\\Some One\\\\x', '$HOME/x and $HOME\\\\x'],
    ['C:\\Users\\Some Oneness\\x and in C:\\Users\\Some One.', 'C:\\Users\\Some Oneness\\x and in $HOME.'],
    ['/home/me/x /mnt/home/me/x /home/me2/x', '$HOME/x /mnt/home/me/x /home/me2/x', '/home/me'],
    ['C:\\work and /srv/x', 'C:\\work and /srv/x', '/'],
    ['C:\\work', 'C:\\work', ''],
  ]) assert.equal(screen(text, home), want);
});

test('the words a step used never choose how setup ends', () => {
  const end = (error) => { const lines = []; return [reportSetupError(error, (line) => lines.push(line)), lines.join('\n')]; };
  const asks = 'Ask the user for the missing setup answers';
  for (const [error, status, has, not] of [
    [new Error('Setup question bank requires an answer for Update source'), 23, asks],
    [new Error('1.2 Update source must be one of: main, custom'), 23, asks],
    [new Error('Selected helper setting remains unapplied. git failed with exit code 1: locked'), 23, 'SETUP PAUSED: Selected helper', asks],
    [new Error('bridge check failed with exit code 1: --scope must be one of user, project'), 1, 'FAIL: bridge check', asks],
    [new SetupStepError('A setup step failed.', 'Reason: Setup question bank requires an answer'), 1, 'FAIL: A setup step failed.\nReason: Setup question bank requires', asks],
    [new Error('the file is locked'), 1, 'FAIL: the file is locked', asks],
  ]) {
    const [code, text] = end(error);
    assert.equal(code, status, text);
    assert.ok(text.includes(has), text);
    if (not) assert.ok(!text.includes(not), text);
  }
});

test('both files setup starts from show the reason, and a failure that quotes a pause stays a failure', async () => {
  const lines = ["console.log('\\n==> bridge check');", "console.error('FAIL: bridge check failed with exit code 1: Setup question bank requires an answer');"];
  const root = tmpRoot();
  createFakeManagedSetupScript(root, { exitCode: 1, extraLines: lines });
  const args = ['--execute', '--profile', 'auto-main', '--host', 'claude-code'];
  const ended = await Promise.all(['setup-toolkit.cjs', 'setup-toolkit-core.cjs'].map((file) => start([path.resolve(__dirname, '../scripts', file), ...args], { ...ENV, ...isolatedHomeEnv(root) })));
  for (const { status, stderr } of ended) {
    assert.equal(status, 1, stderr);
    assert.equal(stderr.replaceAll('\r\n', '\n'), `FAIL: A setup step failed after the questions. ${CHANGED}\nLast step started: bridge check\nReason: bridge check failed with exit code 1: Setup question bank requires an answer\n`);
  }
});
