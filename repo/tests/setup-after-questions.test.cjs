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

// Setup's own end, by its real code: the words go out as setup prints them.
const saysSetup = (message) => `process.exitCode = require(${JSON.stringify(require.resolve('../scripts/setup-after-questions.cjs'))}).reportSetupError(new Error('${message}')); return;`;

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
    return { ...result, folder, home, done: fs.existsSync(path.join(folder, 'done')), acknowledged: fs.existsSync(path.join(folder, 'acknowledged')), waited: fs.existsSync(path.join(folder, 'left-ended')) };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

const READS_ANSWER = "let size = 0; for await (const chunk of process.stdin) size += chunk.length; if (size > 65536) { err('FAIL: the answer is too long\\n'); process.exit(1); } done();";
// What setup says of an answer it cannot take: exit 23 asks for it, exit 1 refuses it.
const asks = (words, end = '\\n') => `err("SETUP PAUSED: ${words}${end}Question bank pause is intentional. Ask the user for the missing setup answers.\\n");`;
const refuses = (words) => `err("FAIL: ${words}\\n");`;
const REFUSAL = 'Setup did not accept the answer, and had not started any step. Ask the user for a new answer.';
const NOT_READ = 'Setup did not read that change: reply with the bank reference and a change such as 3.5=off.';
// A program the run left at work, which holds its output: for 20 seconds, then it says so with a file.
const LEAVES = `require('node:child_process').spawn(process.execPath, ['-e', "setTimeout(() => { try { require('node:fs').writeFileSync(process.argv[1], ''); } catch {} }, 20000)", require('node:path').join(__dirname, 'left-ended')], { cwd: require('node:os').tmpdir(), detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }).unref();`;
const REBIND = "err('FAIL: The plugin is registered to a different Toolkit copy (' + home + '\\\\old copy).\\nTo use this copy instead, approve the switch by running:\\n  node \"' + home + '\\\\new\\\\setup.cjs\" --write\\nthen run setup again.\\n');";

const ROWS = [
  // No size of the output stops the work, and all of it is shown.
  { place: 'size', name: '300 KB of error output', work: "err('noise\\n'.repeat(50000)); done();", status: 0, done: true, err: ['Not shown: 50000 other lines'], main: 'stopped' },
  { place: 'size', name: '1.5 MB of normal output', work: "out('x'.repeat(1500000) + 'THE END'); done();", status: 0, done: true, out: ['THE END'], main: 'stopped' },
  { place: 'size', name: '300 KB of error output, then a failed step', work: "err('noise\\n'.repeat(50000)); err('FAIL: the bridge step broke\\n');", exit: 1, status: 1, err: [CHANGED, 'Reason: the bridge step broke'], main: 'stopped' },
  { place: 'size', name: 'both outputs too big in a refresh', kind: 'refresh', work: "out('x'.repeat(1400000)); err('noise\\n'.repeat(50000)); out('THE END'); done();", status: 0, done: true, out: ['THE END'], main: 'stopped' },

  // Setup is done when its work is, whatever still runs behind it.
  { place: 'a program left at work', name: 'a run that ends well', work: `${LEAVES} out('x'.repeat(300000) + 'THE END'); done();`, status: 0, done: true, waited: false, out: ['THE END'], main: 'waited for it' },
  { place: 'a program left at work', name: 'a failed step', work: `${LEAVES} err('FAIL: the bridge step broke\\n');`, exit: 1, status: 1, waited: false, err: [CHANGED, 'Reason: the bridge step broke'], main: 'waited for it' },
  { place: 'a program left at work', name: 'a refresh', kind: 'refresh', work: `${LEAVES} done();`, status: 0, done: true, waited: false, main: 'waited for it' },
  { place: 'a program left at work', name: 'a wait for an answer', work: `${LEAVES} err('${PAUSE}');`, exit: 23, status: 23, waited: false, err: [PAUSE_LINE], main: 'waited for it' },
  { place: 'a program left at work', name: 'a run that ends with an error code and no word', work: `${LEAVES} out('Toolkit is ready.\\n');`, exit: 5, status: 1, waited: false, err: [CHANGED], main: 'waited for it' },
  // A run that is only quiet is still at work: nothing is closed before it has ended.
  { place: 'a program left at work', name: 'a run quiet for longer than that wait, then a failed step', work: `${LEAVES} await new Promise((resolve) => setTimeout(resolve, 5000)); err('FAIL: the bridge step broke\\n');`, exit: 1, status: 1, waited: false, err: [CHANGED, 'Reason: the bridge step broke'], main: 'waited for it' },
  { place: 'a program left at work', name: 'a quiet run that then ends well', work: "await new Promise((resolve) => setTimeout(resolve, 5000)); out('THE END'); done();", status: 0, done: true, out: ['THE END'], main: 'right' },
  // Node.js would wait for its own background work at the end (toolkit-run-to-end.test.cjs shows that wait).
  { place: 'a program left at work', name: 'no background work of Node.js', work: "out(process.execArgv.join(' ')); done();", status: 0, done: true, out: ['--single-threaded'], main: 'has it' },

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
  { place: 'waits for an answer', name: 'it does', work: `err('${PAUSE}');`, exit: 23, status: 23, err: [PAUSE_LINE, 'Reason: Setup question bank requires an answer: reply yes or no.'], not: [CHANGED], main: 'no reason' },
  { place: 'waits for an answer', name: 'the helper setting was not applied', work: "err('SETUP PAUSED: Selected helper setting remains unapplied. The file changed.\\nQuestion bank pause is intentional. Ask the user for the missing setup answers.\\n');", exit: 23, status: 23, err: [CHANGED, 'Reason: Selected helper setting remains unapplied. The file changed.'], not: [PAUSE_LINE, 'missing setup answers'], main: 'asked for answers' },
  { place: 'waits for an answer', name: 'a refresh, which showed no questions', kind: 'refresh', work: `err('${PAUSE}');`, exit: 23, status: 1, err: ['after the refresh kept your current answers', CHANGED, 'Reason: '], not: [PAUSE_LINE, 'missing setup answers'], main: 'no reason' },
  { place: 'waits for an answer', name: 'a failed step before it', work: `err('FAIL: the bridge step broke\\n${PAUSE}');`, exit: 23, status: 23, err: [CHANGED, 'the bridge step broke'], not: [PAUSE_LINE], main: 'asked for answers' },
  { place: 'waits for an answer', name: 'exit 23 with no words', work: '', exit: 23, status: 23, err: [CHANGED, 'Setup gave no reason (exit code 23).'], not: [PAUSE_LINE], main: 'asked for answers' },
  { place: 'waits for an answer', name: 'two waits', work: `err('${PAUSE}SETUP PAUSED: Selected helper setting remains unapplied. The file changed.\\n');`, exit: 23, status: 23, err: ['The file changed.'], not: [PAUSE_LINE], main: 'asked for answers' },
  { place: 'waits for an answer', name: 'nothing to change, helper setting not applied', kind: 'nothing', work: "err('SETUP PAUSED: Selected helper setting remains unapplied. The file changed.\\n');", exit: 23, status: 1, err: ['after setup found no setting to change', 'The file changed.'], not: [PAUSE_LINE], main: 'no reason' },

  // An answer setup cannot take is asked for again, with what was wrong with it. Nothing else reads as that.
  ...[
    ['a choice it does not know', '1.2 Update source must be one of: main, custom'],
    ['no path', 'Managed checkout custom path requires a path answer'],
    ['no helper count', 'Custom Codex helper capacity requires a helper-count answer'],
    ['no exact approval', 'Custom helper counts above one require the exact approval answer `approve`'],
  ].map(([name, words]) => ({ place: 'answer it cannot take', name: `${name}, exit 23`, work: asks(words), exit: 23, status: 23, err: [PAUSE_LINE, `Reason: ${words}`], not: [CHANGED], main: 'no reason' })),
  ...[
    ['a change it cannot read', NOT_READ],
    ['an old bank reference', 'Setup question bank reference is stale or belongs to a different rendered bank; review the current bank and answer with its displayed reference.'],
    ['no bank reference', 'Setup answers require the displayed bank reference. Reply with 0123-4567: followed by yes, no or the changes.'],
    ['a word it cannot read', 'Setup question bank answer has a part it cannot read: maybe. Reply yes, no, or changes such as 3.5=B.'],
    ['a row a flag has set', 'Setup question bank row 3.5 is already set by a setup flag; leave it out of the reply.'],
    ['two lines', 'Setup question bank received unexpected extra non-empty input.'],
    ['a choice that needs a value', 'That choice needs a value: run setup again with --repo-root.'],
    ['a helper count with no Enter', 'Custom helper counts above one need your Enter at the RAM prompt, or --approve-high-helper-capacity after your OK in chat'],
    ['no number of days', 'Choose another report-retention duration requires a positive day-count answer'],
    ['a helper count that is no number', 'Custom Codex helper count requires a non-negative integer'],
    ['a day count that is no number', 'Report retention day count requires a positive integer'],
    ['a count of zero', 'Codex cannot limit helpers to zero; choose one helper or a custom number of at least 1. Setup wrote nothing.'],
    ['a too long answer', 'Managed setup input exceeded the bounded transport limit.'],
    ['an update source it cannot keep', 'The current Toolkit update source cannot be preserved safely. Choose the dedicated clean update copy or another location.'],
  ].map(([name, words]) => ({ place: 'answer it cannot take', name: `${name}, exit 1`, work: refuses(words), exit: 1, status: 1, err: [`FAIL: ${REFUSAL}\nReason: ${words}`], not: [CHANGED], main: 'no reason' })),
  { place: 'answer it cannot take', name: 'the same words after a step, exit 23', work: `out('==> sync the skills\\n'); ${asks('--scope must be one of user, project')}`, exit: 23, status: 23, err: [CHANGED, 'Last step started: sync the skills', 'Reason: --scope must be'], not: [PAUSE_LINE], main: 'asked for answers' },
  { place: 'answer it cannot take', name: 'the same words after a step, exit 1', work: `out('==> sync the skills\\n'); ${refuses(NOT_READ)}`, exit: 1, status: 1, err: [CHANGED, 'Last step started: sync the skills', 'Reason: Setup did not read'], not: [REFUSAL], main: 'no reason' },
  { place: 'answer it cannot take', name: 'quoted from a failed command', work: refuses(`bridge check failed with exit code 1: ${NOT_READ}`), exit: 1, status: 1, err: [CHANGED, 'Reason: bridge check failed'], not: [REFUSAL], main: 'no reason' },
  { place: 'answer it cannot take', name: 'a wait quoted from a failed command', work: asks('bridge check failed with exit code 1: --scope must be one of user, project'), exit: 23, status: 23, err: [CHANGED, 'Reason: bridge check failed'], not: [PAUSE_LINE], main: 'asked for answers' },
  { place: 'answer it cannot take', name: 'a failed step before it', work: `err('FAIL: the bridge step broke\\n'); ${refuses(NOT_READ)}`, exit: 1, status: 1, err: [CHANGED, 'the bridge step broke'], not: [REFUSAL], main: 'no reason' },
  { place: 'answer it cannot take', name: 'in a refresh, which took none', kind: 'refresh', work: refuses(NOT_READ), exit: 1, status: 1, err: [CHANGED, 'Reason: Setup did not read'], not: [REFUSAL], main: 'no reason' },
  { place: 'answer it cannot take', name: 'then a crash', work: refuses(NOT_READ), exit: 134, status: 1, err: [CHANGED, 'Setup gave no reason (exit code 134).'], not: [REFUSAL], main: 'no reason' },
  { place: 'answer it cannot take', name: 'one with a key in it', work: refuses('Setup question bank answer has a part it cannot read: token=abc,def. Reply yes, no, or changes such as 3.5=B.'), exit: 1, status: 1, err: [REFUSAL, 'token=<hidden> Reply yes'], not: ['abc', 'def'], main: 'no reason' },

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

  // Setup's own report is found behind what another program wrote before it on the line, since setup starts a line of its
  // own for it. A label that stands inside another program's line is that program's.
  ...[
    ['colour codes', '\\u001b[31m', ''],
    ['a byte order mark', '\\ufeff', ''],
    ['an unfinished line', 'PRIVATE 50%', 'Not shown: 1 other line '],
    ['an unfinished line that quotes a failure', 'the log says FAIL: PRIVATE', 'Not shown: 1 other line '],
  ].flatMap(([name, before, unshown]) => [
    { place: 'text before the label', name, work: `err('${before}'); ${saysSetup('one\\ntwo\\n  three\\nfour')}`, status: 1, err: ['Reason: one\ntwo\n  three\nfour\n', unshown], not: ['PRIVATE'], main: 'no reason' },
    { place: 'text before the label', name: `${name}, before a wait for an answer`, work: `err('${before}'); ${saysSetup('Setup question bank requires an answer')}`, status: 23, err: [PAUSE_LINE, 'Setup question bank requires an answer', unshown], not: ['PRIVATE'], main: 'no reason' },
  ]),
  { place: 'text before the label', name: 'colour codes around the label itself', work: "err('\\u001b[31mFAIL:\\u001b[0m the bridge step broke\\n');", exit: 1, status: 1, err: ['Reason: the bridge step broke\n'], main: 'no reason' },
  { place: 'text before the label', name: 'a byte order mark on the line itself', work: "err('\\ufeffFAIL: the bridge step broke\\n');", exit: 1, status: 1, err: ['Reason: the bridge step broke\n'], main: 'no reason' },
  ...[1, 134].map((exit) => (
    { place: 'text before the label', name: `the label inside another program's line, exit ${exit}`, work: "err('npm FAIL: PRIVATE\\nthe log says \"FAIL: PRIVATE\"\\n');", exit, status: 1, err: [`Setup gave no reason (exit code ${exit}).`, 'Not shown: 2 other lines '], not: ['PRIVATE'], main: 'right' })),
  { place: 'text before the label', name: 'the label inside another program\'s line, in a run that ends well', work: "err('npm FAIL: PRIVATE\\n'); done();", status: 0, err: ['Not shown: 1 other line '], not: ['PRIVATE', 'went on to its end'], main: 'right' },

  // A warning that setup's reason quotes stays in the reason. One of an earlier step is still a warning.
  { place: 'a quoted warning', name: 'inside the reason', work: "err('FAIL: bridge check failed with exit code 1: first\\nWARNING: old copy\\nlast\\n');", exit: 1, status: 1, err: ['Reason: bridge check failed with exit code 1: first\nWARNING: old copy\nlast\n'], main: 'cut' },
  { place: 'a quoted warning', name: 'between two failures', work: "err('FAIL: a helper broke\\nWARNING: old copy\\nPRIVATE LOG\\nFAIL: the bridge step broke\\n');", exit: 1, status: 1, err: ['WARNING: old copy\n', 'Reason: a helper broke\nthe bridge step broke\n', 'Not shown: 1 other line '], not: ['PRIVATE'], main: 'right' },
  { place: 'a quoted warning', name: 'after a failure setup went on from', work: "err('FAIL: a helper broke\\nWARNING: old copy\\nPRIVATE LOG\\n'); done();", status: 0, err: ['WARNING: old copy\n', 'after a step reported:\na helper broke\n', 'Not shown: 1 other line '], not: ['PRIVATE'], main: 'right' },
  { place: 'a quoted warning', name: 'before a crash', work: "err('FAIL: a helper broke\\nWARNING: old copy\\nPRIVATE LOG\\n');", exit: 134, status: 1, err: ['WARNING: old copy\n', 'Failures printed before it ended:\na helper broke\n', 'Not shown: 1 other line '], not: ['PRIVATE'], main: 'right' },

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
    for (const fact of ['done', 'acknowledged', 'waited']) if (fact in row) assert.equal(result[fact], row[fact], `${fact}\n${shown}`);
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
  const escaped = (value) => value.replaceAll('"', '\\"');
  const cases = [
    // A value that its name calls secret leaves whole, whatever signs, quotes or spaces it holds.
    ...['ab,cd', 'ab;cd', 'ab&cd', 'ab)cd', 'ab"cd', "ab'cd", 'ab}cd', '"ab"cd', "'ab'cd", '"ab cd', '"ab cd"', "'ab cd'", '"a\\"b cd"', 'ab,cd;ef&gh)ij'].map((value) => [`password=${value} next`, value === '"ab cd' ? 'password=<hidden>' : 'password=<hidden> next']),
    ['curl --password ab,cd;ef next', 'curl --password <hidden> next'],
    ['{"token":"a\\"b","name":"x"} ("token": "a, b")', '{"token":<hidden>,"name":"x"} ("token": <hidden>)'],
    [escaped('{"token":"a b","name":"x"} next'), escaped('{"token":') + '<hidden>' + escaped(',"name":"x"} next')],
    // More names, and more places, that say so.
    ...['pass', 'PASS', 'DB_PASS', 'db-pass', 'dbPass', 'dbpass', 'pass1', 'ssh-key', '//registry.example.com/:_auth', 'AUTH'].map((name) => [`${name}=ab,cd next`, `${name}=<hidden> next`]),
    ['pass: ab,cd next', 'pass: <hidden> next'],
    ['passphrase=correct horse\nnext', 'passphrase=<hidden>\nnext'],
    ['SSH_PASSPHRASE: "correct horse"', 'SSH_PASSPHRASE: <hidden>'],
    ['gh --github-token ab,cd --passphrase "a b" next', 'gh --github-token <hidden> --passphrase <hidden> next'],
    ['curl -u me:ab,cd -x and --user "me:ab,cd" -x', 'curl -u me:<hidden> -x and --user "me:<hidden>" -x'],
    ['https://example.com/x?sv=1&sig=a%2Fb&code=c;d#key=e next', 'https://example.com/x?sv=1&sig=<hidden>&code=<hidden>#key=<hidden> next'],
    ['file:///C:/Users/Some%20One/x and /cygdrive/c/Users/Some One/x', 'file:///$HOME/x and $HOME/x'],
    ['C:\\Users\\SOMEON~1\\x and c:/users/someon~2', 'C:\\Users\\<hidden>\\x and c:/users/<hidden>'],
    // Names of two words, of one more word, and names that end in a word with a capital.
    ...['API key', 'api key', 'Access key', 'Encryption key', 'account key', 'passcode', 'encryptionKey', 'AccountKey', 'signingKey', 'fooKey'].flatMap((name) => [[`${name}: ab,cd next`, `${name}: <hidden> next`], [`${name}=ab,cd next`, `${name}=<hidden> next`]]),
    ['curl --user=me:ab,cd next and --proxy-user=me:ab,cd next', 'curl --user=me:<hidden> next and --proxy-user=me:<hidden> next'],
    // What the system says of a program stays, and only that: a value after such a name still leaves.
    ...['error: cannot spawn C:/gone/git-askpass: No such file or directory', 'sh: ssh-askpass: not found', 'sh: get-token: Permission denied\nnext', "cannot start 'my-auth': Access is denied."].map((text) => [text, text]),
    ['git-askpass=ab,cd next', 'git-askpass=<hidden> next'],
    ['git-askpass: abcd next', 'git-askpass: <hidden> next'],
    ['pass: Permission denied hunter2', 'pass: <hidden> denied hunter2'],
    ['pass=not found', 'pass=<hidden> found'],
    ['pass:not found', 'pass:<hidden> found'],
    ['pass: line 3: hunter2', 'pass: <hidden> 3: hunter2'],
    ['git-askpass: line 3: token=abcd: command not found', 'git-askpass: <hidden> 3: token=<hidden> command not found'],
    // What only looks like one stays.
    ...['bypass=true and compass: north', 'author: someone, authenticated: yes', 'the first pass took 5 s', 'monkey: brown, turkey=1', 'the keyboard: a key is missing', 'git reset HEAD~1, C:\\work\\SOMEON~1\\x', 'Enter passphrase for key /srv/id:', 'npm:left@1.2.3 and image:tag@sha256', 'https://example.com/x?page=2&state=1', 'sort -u names.txt', 'Password for https://example.com asked', "fatal: could not read Username for 'https://example.com': terminal prompts disabled"].map((text) => [text, text]),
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
  ];
  assert.deepEqual(cases.map(([text, , home = windows]) => [text, screen(text, home)]), cases.map(([text, want]) => [text, want]));
});

// Measured in processor time, which a busy computer does not add to.
test('a long line takes no longer than its length asks for', () => {
  const seconds = (run) => { const from = process.cpuUsage(); run(); const { user, system } = process.cpuUsage(from); return (user + system) / 1e6; };
  const cut = () => {
    const work = new WorkAfterQuestions({ kind: 'questions', before: { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }, refused: [BEGIN], home: '/home/person' });
    // The last space stands just before the cut, so nearly all of the line is one word before it.
    work.stdout(Buffer.from(`${'x'.repeat(7980)} ${'y'.repeat(1500)}\n`.repeat(200)));
    work.stderr(Buffer.from(`FAIL: ${'x'.repeat(7980)} ${'y'.repeat(1500)}\n`.repeat(100)));
    return work.end(1, null).failure.details;
  };
  assert.match(cut(), /^Reason: x{7980} \[cut\]\n/);
  const slow = [['300 lines with a word of 7,980 letters, cut', cut]];
  for (const part of ['a://', 'http://a:b@', 'b@', 'token-', 'pass-', 'bypass_', 'token ', 'token=', 'token="', 'token\\"', '--token-', '-u a', '-u=', '-u="', '"-u  ', '-u a:', '-u "a:', '"-u a:', '-u "a:\\"', '?sig=', 'passphrase', '-----BEGIN A PRIVATE ' + 'KEY', 'eyJaaaaaaaa.', 'aKey', 'api key', '--user=a', 'pass: line 1: ', 'pass: not found', ': ', 'C:\\Users\\', 'bearer ', '\\', '"', ' ',
    "'", "token='", 'token={', 'token={"', 'token: |\n', 'token:\n- a\n', 'token:\n  ', 'a: ', '--a ', '-u\\\n', '-u a\\\n', 'token=\\\n', 'https://a\\\n', '-u "a:b"', '-u:', '-u :', "'-u ", 'token="""', 'token=@"\n', 'token="a"b"', 'authorization: ']) {
    slow.push([`"${part}" over and over`, () => screen(`token${part.repeat(8000 / part.length)}\n`.repeat(20), 'C:\\Users\\Some One')]);
  }
  const over = slow.map(([name, run]) => [name, seconds(run)]).filter(([, took]) => took > 3);
  assert.deepEqual(over, []);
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
    [new Error('bridge check failed\n--scope must be one of user, project'), 1, 'FAIL: bridge check', asks],
    [new Error(NOT_READ), 1, `FAIL: ${NOT_READ}`, asks],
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
