'use strict';

// "Run it again" must work. Each toolkit env command that changes something is stopped at each of its Windows steps
// in turn. Then the step its message names is taken, mostly that command again, and it must leave the key store, the key backup and the files as a run that
// nothing stopped does. In between, `backup status` may not call a backup complete that is not. A stand-in plays
// PowerShell and Credential Manager, so no row waits, no real key is touched and all run on any system.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

// Before Toolkit env loads, since it takes its own copy of spawnSync.
const straight = childProcess.spawnSync;
let computer = null;
childProcess.spawnSync = (command, args, options) => (computer && /powershell\.exe$/i.test(command) ? computer.start(options) : straight(command, args, options));
const { bodyOf, editFile, harness, save, sentinel } = require('./support/toolkit-env-harness.cjs');
const { EnvManifest, ensurePrivateDirectory } = require('../scripts/toolkit-env.cjs');
const { EnvStoreError, OUT_OF_TIME, WindowsCredentialStore, runWindowsScript } = require('../scripts/toolkit-env-store.cjs');

const [ONE, TWO, NEW] = ['X1_TEST_ONE_KEY', 'X1_TEST_TWO_KEY', 'X1_TEST_NEW_KEY'];
const [OLD, NEXT] = [sentinel(), sentinel()];
const WORDS = 'test words only';
const privateFile = (file) => Boolean(runWindowsScript('', JSON.stringify({ path: file }), { read: ({ stdout }) => (stdout === 'ok') || null, doing: 'limiting a file to your account' }).answer);
const failed = (code) => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error(`spawnSync powershell.exe ${code}`), { code }) });

// How a step can go wrong: its work is not done, is done but nobody hears of it, or is refused. A step that is slow is
// slow on both tries.
const FAULTS = { slow: { answer: failed('ETIMEDOUT') }, late: { answer: failed('ETIMEDOUT'), works: true }, refused: { answer: { status: 3, stdout: '', stderr: '' } } };

// Windows as far as toolkit env uses it: a key store, and folders and files that are made private.
class Computer {
  constructor() { this.keys = new Map(); this.steps = 0; this.last = ''; this.stop = null; }

  // Counts a second try of one step as the same step.
  start({ input }) {
    if (input !== this.last) { this.steps += 1; this.last = input; }
    const fault = this.stop && this.steps === this.stop.step ? FAULTS[this.stop.how] : null;
    if (fault && !fault.works) return fault.answer;
    const stdout = this.#work(JSON.parse(input));
    return fault ? fault.answer : { status: 0, stdout, stderr: '' };
  }

  #work({ ops }) {
    if (!ops) return 'ok';
    const { keys } = this;
    const acts = {
      list: () => ({ code: keys.size ? 0 : 1168, targets: [...keys.keys()] }),
      read: ({ target }) => (keys.has(target) ? { code: 0, value: keys.get(target) } : { code: 1168 }),
      write: ({ target, value }) => { keys.set(target, value); return { code: 0 }; },
      delete: ({ target }) => ({ code: keys.delete(target) ? 0 : 1168 }),
    };
    return JSON.stringify({ ok: true, answers: ops.map((op) => acts[op.op](op)) });
  }

  stored() { return Object.fromEntries([...this.keys].map(([target, value]) => [target.split('/').pop(), Buffer.from(value, 'base64').toString('utf8')]).sort()); }
}

const envFile = (h, text) => { fs.mkdirSync(path.dirname(h.paths.codexEnvFile), { recursive: true }); fs.writeFileSync(h.paths.codexEnvFile, text); };
const typed = (change) => async (h) => {
  await h.run('edit');
  const file = editFile(h.paths);
  save(file, change(fs.readFileSync(file, 'utf8')));
};
const lineOf = (name) => new RegExp(`^${name}=.*\\r?\\n`, 'm');
const changeAll = (text) => `${text.replace(`${ONE}=${OLD}`, `${ONE}=${NEXT}`).replace(lineOf(TWO), '')}${NEW}=${NEXT}\n`;
const KEYS = { [ONE]: OLD, [TWO]: OLD };

// [what, the command, what comes before it, the keys at its end, the keys in the backup then (null: no backup)]
const COMMANDS = [
  ['set, a changed value', ['set', ONE], null, { ...KEYS, [ONE]: NEXT }],
  ['set, a new key', ['set', NEW], null, { ...KEYS, [NEW]: NEXT }],
  ['an edit save with a changed value, a new key and a deleted line', ['apply'], typed(changeAll), { [ONE]: NEXT, [NEW]: NEXT }],
  ['import-codex-env', ['import-codex-env'], (h) => envFile(h, `${ONE}=${OLD}\n${NEW}=${NEXT}\n`), { ...KEYS, [NEW]: NEXT }],
  ['retire-codex-env', ['retire-codex-env'], (h) => envFile(h, `${ONE}=${OLD}\n`), KEYS],
  ['backup sync', ['backup', 'sync'], null, KEYS],
  ['backup reset', ['backup', 'reset'], null, KEYS],
  ['restore', ['restore'], () => computer.keys.clear(), KEYS],
  ['a save with no backup', ['set', ONE], (h) => fs.rmSync(h.paths.keyBackup), { ...KEYS, [ONE]: NEXT }, null],
  ['an edit save with no backup', ['apply'], async (h) => { fs.rmSync(h.paths.keyBackup); await typed(changeAll)(h); }, { [ONE]: NEXT, [NEW]: NEXT }, null],
  ['backup setup', ['backup', 'setup'], (h) => fs.rmSync(h.paths.keyBackup), KEYS],
];

async function onWindows(act) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  computer = new Computer();
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  try { return await act(computer); } finally { Object.defineProperty(process, 'platform', platform); computer = null; }
}

const words = ({ code, stdout, stderr }) => {
  const text = `${stdout}${stderr}`;
  for (const value of [OLD, NEXT]) assert.ok(!text.includes(value), 'a value was told');
  return `${code} ${text}`;
};
const backedUp = (h) => {
  if (!h.backup.exists()) return null;
  const opened = h.backup.unlock(WORDS);
  return Object.fromEntries(opened.names.map((name) => [name, opened.open(name)]));
};

// Runs the command once with the fault, then what it says to run, without it. Returns what each run said and how things stand.
async function stopped(t, [, argv, before], stop) {
  return onWindows(async (windows) => {
    // Every prompt is answered the same way each time it is asked.
    const always = (answer) => Object.assign([], { shift: () => answer });
    const h = harness(t, { answers: always('yes'), enters: always(true), hidden: always(NEXT), passphrases: always(WORDS), privateFile, privateDirectory: ensurePrivateDirectory });
    const store = new WindowsCredentialStore({ prefix: 'ai-agent-toolkit-test/again', environment: {} });
    for (const name of ['list', 'readAll', 'read', 'writeAll', 'removeForEditSave']) h.store[name] = (...args) => store[name](...args);
    store.writeAll(new Map(Object.entries(KEYS)));
    await h.run('backup', 'setup');
    if (before) await before(h);
    Object.assign(windows, { steps: 0, last: '', stop });
    const first = words(await h.run(...argv));
    const { steps } = windows;
    windows.stop = null;
    const between = { status: words(await h.run('backup', 'status')), backup: backedUp(h), stored: windows.stored() };
    let second = '';
    const act = async (...args) => { second = words(await h.run(...args)); };
    const said = /backup status\.$/m.test(first) ? between.status : first;
    if (/ backup sync to /.test(said)) await act('backup', 'sync');
    if (/next save of your edit file/.test(said)) { await typed((text) => `${text}# a note\n`)(h); await act('apply'); }
    if (stop && !second) await act(...argv);
    const status = words(await h.run('backup', 'status'));
    const folders = fs.existsSync(h.paths.backupsDir) ? fs.readdirSync(h.paths.backupsDir).filter((name) => name.startsWith('env-retire-')).length : 0;
    return { first, second, status, steps, between, stored: windows.stored(), backup: backedUp(h), retired: [fs.existsSync(h.paths.codexEnvFile), folders] };
  });
}

for (const row of COMMANDS) {
  const [what, , , keys, backup = keys] = row;
  test(`stopped at each step and run again: ${what}`, async (t) => {
    const clean = await stopped(t, row, null);
    assert.deepEqual([clean.stored, clean.backup], [keys, backup], `nothing stopped it: ${clean.first}`);
    assert.ok(clean.steps > 0);
    for (const how of Object.keys(FAULTS)) {
      for (let step = 1; step <= clean.steps; step += 1) {
        const again = await stopped(t, row, { step, how });
        const label = `${how} at step ${step} of ${clean.steps}\n1st: ${again.first}\n2nd: ${again.second}\nstatus: ${again.status}`;
        assert.deepEqual([again.stored, again.backup, again.retired], [keys, backup, clean.retired], label);
        if (/holds every key/.test(again.between.status)) assert.deepEqual(again.between.backup, again.between.stored, `the backup was called complete, ${label}`);
        if (backup) assert.match(again.status, /holds every key/, label);
        if (/Run it again/.test(again.first)) assert.match(again.second, /^0 /, label);
        assert.equal(/ran out of|Run it again/.test(again.first), how !== 'refused', `slow and refused are told apart, ${label}`);
      }
    }
  });
}

// Between the stopped save and the next one anything can happen. Each row starts where a save of ONE stored its new
// value and stopped, on a plain stand-in store, and says how the backup and the words must be then.
async function halfDone(t, options = {}) {
  const h = harness(t, { values: { ...KEYS }, passphrases: Array(4).fill(WORDS), hidden: [NEXT], ...options });
  await h.run('backup', 'setup');
  const { readAll } = h.store;
  let wrote = false;
  const { writeAll } = h.store;
  h.store.writeAll = (entries) => { wrote = true; writeAll.call(h.store, entries); };
  h.store.readAll = (names) => { if (wrote) throw new EnvStoreError('This computer ran out of time.', OUT_OF_TIME); return readAll.call(h.store, names); };
  const say = words(await h.run('set', ONE));
  assert.match(say, /^1 This computer ran out of time\. Run it again\./);
  Object.assign(h.store, { writeAll, readAll });
  return h;
}
const asks = async (h, ...argv) => words(await h.run(...argv));
const applied = async (h, change) => { await typed(change)(h); return asks(h, 'apply'); };
const HOLDS = /holds every key/;
const OWED = [
  ['the backup is not called complete', async (h) => asks(h, 'backup', 'status'), new RegExp(`^(?![\\s\\S]*holds every key)[\\s\\S]*may hold an older value, because a save stopped half way: ${ONE}\\. Run .* backup sync to put the stored one in\\.`), KEYS],
  ['backup sync puts it right', async (h) => { await h.run('backup', 'sync'); return asks(h, 'backup', 'status'); }, HOLDS, { ...KEYS, [ONE]: NEXT }],
  ['a save of another key puts it right', async (h) => asks(h, 'set', NEW), new RegExp(`added: ${NEW}\\n.*now also has what an earlier save stored: ${ONE}\\.`), { ...KEYS, [ONE]: NEXT, [NEW]: NEXT }, [NEXT, NEXT]],
  ['another value is saved for it', async (h) => `${await asks(h, 'set', ONE)}${await asks(h, 'backup', 'status')}`, HOLDS, { ...KEYS }, [NEXT, OLD]],
  ['Windows lost the key: the backup keeps what it has', async (h) => { h.store.dropByHand(ONE); await h.run('set', NEW); return asks(h, 'backup', 'status'); }, new RegExp(`missing from Test store: ${ONE}\\.`), { ...KEYS, [NEW]: NEXT }, [NEXT, NEXT]],
  ['the edit file opened after it lists the stored value and says nothing changed', async (h) => { await h.run('edit'); assert.ok(bodyOf(fs.readFileSync(editFile(h.paths), 'utf8')).includes(`${ONE}=${NEXT}`)); return asks(h, 'apply'); }, /No changes\./, KEYS],
];
for (const [label, act, right, backup, hidden] of OWED) {
  test(`a save that stopped half way: ${label}`, async (t) => {
    const h = await halfDone(t, hidden ? { hidden: [...hidden] } : {});
    assert.match(await act(h), right);
    assert.deepEqual(backedUp(h), backup);
  });
}

test('a deleted line whose backup entry stayed leaves with the next edit save, and never when its key is stored again', async (t) => {
  for (const again of [false, true]) {
    let refuse = false;
    const h = harness(t, { values: { ...KEYS }, passphrases: [WORDS, WORDS], hidden: [NEXT], privateFile: () => !refuse });
    await h.run('backup', 'setup');
    refuse = true;
    const first = await applied(h, (text) => text.replace(lineOf(TWO), ''));
    for (const part of [`removed: ${TWO}`, `still holds ${TWO}. Toolkit could not limit`]) assert.ok(first.includes(part), first);
    refuse = false;
    const status = await asks(h, 'backup', 'status');
    assert.match(status, new RegExp(`You deleted ${TWO}, but your backup still holds it\\. It leaves the backup with the next save of your edit file\\.`));
    assert.doesNotMatch(status, /holds every key|[Rr]estore/);
    assert.match(await asks(h, 'backup', 'sync'), new RegExp(`^0 [\\s\\S]*You deleted ${TWO}`));
    assert.deepEqual(backedUp(h), KEYS, 'a sync removes nothing');
    if (again) await h.run('set', TWO);
    await applied(h, (text) => `${text}# a note\n`);
    assert.deepEqual(backedUp(h), again ? { ...KEYS, [TWO]: NEXT } : { [ONE]: OLD });
    assert.match(await asks(h, 'backup', 'status'), HOLDS);
    assert.deepEqual(new EnvManifest({ file: h.paths.manifest }).read().backup_owed, {});
  }
});

test('a save by a command that was ended after its store write is finished by the next one', async (t) => {
  const h = harness(t, { values: { ...KEYS }, passphrases: [WORDS, WORDS], hidden: [NEXT] });
  await h.run('backup', 'setup');
  const { writeAll } = h.store;
  // What an ended command leaves: the record as it stood right after the store write.
  let record;
  h.store.writeAll = (entries) => { writeAll.call(h.store, entries); record = fs.readFileSync(h.paths.manifest); throw new Error('ended'); };
  await h.run('set', ONE);
  h.store.writeAll = writeAll;
  fs.writeFileSync(h.paths.manifest, record);
  assert.ok(!String(record).includes(NEXT), 'the record holds names only');
  assert.match(await asks(h, 'backup', 'status'), new RegExp(`older value[^\\n]*${ONE}`));
  await applied(h, (text) => `${text}# a note\n`);
  assert.deepEqual(backedUp(h), { ...KEYS, [ONE]: NEXT });
});
