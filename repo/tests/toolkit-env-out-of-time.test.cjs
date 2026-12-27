'use strict';

// A computer at full load: Windows PowerShell answers late or not at all. Toolkit env gives it one more, longer try,
// then says that time ran out, which is not a refusal. Each row is one place that tries again, stops or lets
// something through, with what must happen there. A stand-in plays PowerShell, so no row waits and all run on any system.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

// Before Toolkit env loads, since it takes its own copy of spawnSync.
const straight = childProcess.spawnSync;
let play = null;
childProcess.spawnSync = (command, args, options) => (play && /powershell\.exe$/i.test(command) ? play(args, options) : straight(command, args, options));
const { harness, sentinel, tempHome } = require('./support/toolkit-env-harness.cjs');
const { EnvManifest, copyToClipboard, ensurePrivateDirectory } = require('../scripts/toolkit-env.cjs');
const { WindowsCredentialStore } = require('../scripts/toolkit-env-store.cjs');

const VALUE = sentinel();
const KEY = 'X1_TEST_SLOW_KEY';
const failed = (code) => Object.assign(new Error(`spawnSync powershell.exe ${code}`), { code });
const slow = (stdout = '') => ({ status: null, signal: 'SIGTERM', stdout, stderr: '', error: failed('ETIMEDOUT') });
const said = (stdout, status = 0) => ({ status, stdout, stderr: '' });
const [OK, NO, GONE] = [said('ok'), said('', 3), { status: null, stdout: null, stderr: null, error: failed('ENOENT') }];
const answers = (...list) => said(JSON.stringify({ ok: true, answers: list }));

// Runs `act` on a Windows computer whose PowerShell gives these answers in order; one more start than that, or one
// fewer, is told. What it threw, returned or printed comes back as text, which must never hold the value.
async function on(results, act) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const left = [...results];
  const limits = [];
  let text;
  play = (args, options) => {
    limits.push(options.timeout);
    assert.ok(!args.join(' ').includes(VALUE), 'a value is never an argument');
    const next = left.shift();
    return (typeof next === 'function' ? next(options) : next) || said('one start too many', 9);
  };
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  try { text = String(await act()); } catch (error) { text = `${error.name}: ${error.message}`; } finally {
    Object.defineProperty(process, 'platform', platform);
    play = null;
  }
  for (const form of [VALUE, Buffer.from(VALUE).toString('base64'), Buffer.from(VALUE).toString('hex')]) assert.ok(!text.includes(form), 'a value was told');
  assert.ok(limits.reduce((sum, limit) => sum + limit, 0) >= limits.length * 30000, 'each start has its time');
  return `${text}\n${limits.length} starts${left.length ? `, ${left.length} answers unused` : ''}`;
}

const folder = (...results) => async (t) => {
  const home = tempHome(t);
  const say = await on(results.map((one) => (typeof one === 'function' ? (options) => one(options, home) : one)), () => { ensurePrivateDirectory(path.join(home, 'env', 'edit')); return 'made'; });
  return `${say}\nleft: ${fs.readdirSync(path.join(home, 'env')).join(', ') || 'nothing'}`;
};
const twice = (first, second) => async (t) => {
  const home = tempHome(t);
  const make = () => { ensurePrivateDirectory(path.join(home, 'edit')); return 'made'; };
  await on(first, make);
  return on(second, make);
};
const store = (act, ...results) => () => on(results, () => JSON.stringify(act(new WindowsCredentialStore({ prefix: 'ai-agent-toolkit-test/slow' }))));
const list = (it) => it.list();
const read = (it) => (it.read(KEY) === VALUE ? 'the value' : 'another');
const clipboard = (...results) => () => on(results, () => copyToClipboard(VALUE, { environment: {} }));
const command = (argv, options, ...results) => async (t) => {
  const h = harness(t, { values: { [KEY]: VALUE }, enters: [true], answers: ['yes'], ...options });
  return on(results, async () => { const { code, stdout, stderr } = await h.run(...argv); return `${code} ${stdout}${stderr}`; });
};
const show = (...results) => command(['show', KEY, '--copy'], { clipboard: (text) => copyToClipboard(text, { environment: {} }) }, ...results);
// Retires ~/.codex/.env and says where the file is then.
const retire = (...rounds) => async (t) => {
  const h = harness(t, { values: { [KEY]: VALUE }, answers: rounds.map(() => 'yes') });
  fs.mkdirSync(path.dirname(h.paths.codexEnvFile), { recursive: true });
  fs.writeFileSync(h.paths.codexEnvFile, `${KEY}=${VALUE}\n`);
  let say;
  for (const results of rounds) say = await on(results, async () => { const { code, stdout, stderr } = await h.run('retire-codex-env'); return `${code} ${stdout}${stderr}`; });
  const folders = fs.existsSync(h.paths.backupsDir) ? fs.readdirSync(h.paths.backupsDir) : [];
  return `${say}\n${fs.existsSync(h.paths.codexEnvFile) ? 'still there' : 'moved'}; backups: ${folders.length}`;
};
const target = (options) => Buffer.from(JSON.parse(options.input).path, 'base64').toString('utf8');

const TIME = 'ran out of time';
const ROWS = [
  ['a second try', 'a slow first folder', folder(slow(), OK), /^made\n2 starts\nleft: edit$/],
  ['a second try', 'a slow first clipboard', clipboard(slow(), OK), /^true\n2 starts$/],
  ['a second try', 'a slow first store answer', store(list, slow(), answers({ code: 0, targets: [`ai-agent-toolkit-test/slow/${KEY}`] })), new RegExp(`^\\["${KEY}"\\]\\n2 starts$`)],
  ['a second try', 'a slow first file of a retire', retire([OK, slow(), OK, OK]), /^0 [\s\S]*4 starts\nmoved; backups: 1$/],

  ['out of time, not refused', 'the folder', folder(slow(), slow()), new RegExp(`${TIME} making a private folder, so nothing was written in it\\.\\n2 starts\\nleft: nothing$`)],
  ['out of time, not refused', 'the clipboard, with the command around it', show(slow(), slow()), new RegExp(`^1 This computer ${TIME} copying the value, so it may not be on the clipboard\\. Run it again\\. \\(ENV-`)],
  ['out of time, not refused', 'the store', store(read, slow(), slow()), new RegExp(`${TIME} waiting for Windows Credential Manager\\.\\n2 starts$`)],
  ['out of time, not refused', 'the store, with half an answer the second time', store(read, slow(), slow('{"ok":true,"answers":[{"co')), new RegExp(TIME)],

  ['a refusal is not a slow computer', 'the folder', folder(NO), /^(?![\s\S]*time)[\s\S]*could not make a private folder[\s\S]*1 starts\nleft: nothing$/],
  ['a refusal is not a slow computer', 'the folder, after a slow first try', folder(slow(), NO), /^(?![\s\S]*time)[\s\S]*could not make a private folder[\s\S]*2 starts\nleft: nothing$/],
  ['a refusal is not a slow computer', 'the clipboard', show(NO), /^1 (?![\s\S]*(?:time|again))[\s\S]*could not be put on the clipboard[\s\S]*1 starts$/],
  ['a refusal is not a slow computer', 'the store', store(list, said('{"ok":false}', 1)), /did not answer\.\n1 starts$/],
  ['a refusal is not a slow computer', 'the store names an error of Windows', store(list, answers({ code: 5 })), /could not list keys \(error 5\)\.\n1 starts$/],
  ['a refusal is not a slow computer', 'PowerShell is not there', store(list, GONE), /PowerShell was not found[\s\S]*1 starts$/],

  ['an answer that counts', 'ok, and then the program failed', folder(said('ok', 3)), /could not make a private folder[\s\S]*left: nothing$/],
  ['an answer that counts', 'ok, and time ran out before its end', folder(slow('ok'), slow('ok')), new RegExp(`${TIME}[\\s\\S]*left: nothing$`)],
  ['an answer that counts', 'more words than ok', folder(said('ok then')), /could not make a private folder[\s\S]*left: nothing$/],
  ['an answer that counts', 'the store answers for one key too few', store((it) => it.writeAll(new Map([[KEY, VALUE], ['X1_TEST_OTHER_KEY', VALUE]])), answers({ code: 0 })), /did not answer\.\n1 starts$/],

  ['a folder of the right name is private', 'refused, and asked again', twice([NO], [NO]), /could not make a private folder[\s\S]*1 starts$/],
  ['a folder of the right name is private', 'out of time, and asked again', twice([slow(), slow()], [OK]), /^made\n1 starts$/],
  ['a folder of the right name is private', 'refused while another program keeps a file in it', twice([(options) => { fs.writeFileSync(path.join(target(options), 'in-use'), ''); return NO; }], [NO]), /could not make a private folder[\s\S]*1 starts$/],
  ['a folder of the right name is private', 'the folder went away before it got its name', folder((options) => { fs.rmdirSync(target(options)); return OK; }), /^Error: ENOENT[\s\S]*left: nothing$/],
  ['a folder of the right name is private', 'another command made it in the meantime', folder((options, home) => { fs.mkdirSync(path.join(home, 'env', 'edit'), { recursive: true }); return OK; }), /^made\n1 starts\nleft: edit$/],

  ['a retire that moves nothing', 'out of time at the backups folder', retire([slow(), slow()]), new RegExp(`^1 [\\s\\S]*${TIME}[\\s\\S]*Run it again\\.[\\s\\S]*still there; backups: 0$`)],
  ['a retire that moves nothing', 'out of time at the file', retire([OK, slow(), slow()]), new RegExp(`^1 [\\s\\S]*${TIME} limiting the file to your account, so nothing was moved\\. Run it again\\.[\\s\\S]*still there; backups: 0$`)],
  ['a retire that moves nothing', 'out of time at its own folder', retire([OK, OK, slow(), slow()]), new RegExp(`^1 [\\s\\S]*${TIME}[\\s\\S]*still there; backups: 0$`)],
  ['a retire that moves nothing', 'the file is refused', retire([OK, NO]), /^1 (?![\s\S]*(?:time|again))[\s\S]*so nothing was moved[\s\S]*still there; backups: 0$/],
  ['a retire that moves nothing', 'out of time at the file, then run again', retire([OK, slow(), slow()], [OK, OK]), /^0 [\s\S]*2 starts\nmoved; backups: 1$/],
];

for (const [place, label, act, right] of ROWS) test(`${place}: ${label}`, async (t) => assert.match(await act(t), right));

test('the second try is longer, and the install check makes only one', async () => {
  const limits = [];
  const spawn = (_, __, { timeout }) => { limits.push(timeout); return slow(); };
  const it = new WindowsCredentialStore({ prefix: 'ai-agent-toolkit-test/slow', spawn });
  assert.throws(() => it.list(), new RegExp(TIME));
  assert.throws(() => it.list({ once: true }), new RegExp(TIME));
  assert.deepEqual(limits, [30000, 60000, 30000]);
});

test('a save whose backup ran out of time says how to add the key, and leaves the old backup as it was', async (t) => {
  const outOfTime = Object.assign(new Error('This computer ran out of time limiting a file to your account.'), { code: 'out-of-time' });
  let late = false;
  const h = harness(t, { passphrases: ['test words only', 'test words only'], hidden: [VALUE], privateFile: () => { if (late) throw outOfTime; return true; } });
  const made = await h.run('backup', 'setup');
  assert.equal(made.code, 0, made.stderr);
  const before = fs.readFileSync(h.paths.keyBackup, 'utf8');
  late = true;
  const saved = await h.run('set', KEY);
  const text = saved.stdout + saved.stderr;
  assert.match(text, new RegExp(`did not take ${KEY}\\. This computer ran out of time limiting a file to your account, so the key backup was not written\\. Run .*backup sync.* to add it\\.`));
  assert.ok(!text.includes(VALUE));
  assert.equal(h.store.peek(KEY), VALUE);
  assert.equal(fs.readFileSync(h.paths.keyBackup, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.dirname(h.paths.keyBackup)).filter((name) => name.endsWith('.tmp')), []);
  late = false;
  const synced = await h.run('backup', 'sync');
  assert.match(synced.stdout + synced.stderr, new RegExp(KEY));
  assert.notEqual(fs.readFileSync(h.paths.keyBackup, 'utf8'), before);
});

test('the install check tries once and says that time ran out, not that the store could not be reached', async (t) => {
  const h = harness(t);
  new EnvManifest({ file: h.paths.manifest }).update((record) => { record.bindings.push({ harness: 'claude', server: 'app', name: KEY }); });
  const it = new WindowsCredentialStore({ prefix: 'ai-agent-toolkit-test/slow' });
  h.store.list = (options) => it.list(options);
  const late = await on([slow()], () => JSON.stringify(h.env.health()));
  assert.match(late, /"state":"action","summary":"Test store was not read: this computer ran out of time\."[\s\S]*toolkit-env[\s\S]*status to check your keys[\s\S]*\n1 starts$/);
  assert.match(await on([said('', 1)], () => JSON.stringify(h.env.health())), /could not be reached/);
});
