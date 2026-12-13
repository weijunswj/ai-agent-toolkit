'use strict';

// The toolkit env key backup: the encrypted file that survives Windows clearing Credential Manager, its
// commands (backup setup, status, sync, reset and restore), every store write keeping it current with no
// passphrase, and the owner-terminal passphrase reader. One test per row of the key-backup plan's closure
// matrix (command x state x role), on a stand-in store in a temp home; nothing here reaches the real key
// store or the real backup file.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const {
  TEST_KDF, Capture, bodyOf, clockAt, editFile, harness, save, sentinel, tempHome,
} = require('./support/toolkit-env-harness.cjs');
const { AGENT_MARKERS, EnvManifest, ToolkitEnv } = require('../scripts/toolkit-env.cjs');
const {
  BackupError, EnvKeyBackup, FORMAT, KDF, PassphraseReader, parseBackup, passphraseProblem,
} = require('../scripts/toolkit-env-backup.cjs');
const { cases, expectDefaultDeny } = require('./support/hostile-inputs.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPTS = path.join(ROOT, 'repo', 'scripts');
// Test passphrases only (never a real one).
const PASS = 'test passphrase one';
const NEW_PASS = 'test passphrase two';

const KEYS = () => ({ X1_TEST_ALPHA_KEY: sentinel(), X1_TEST_BETA_KEY: sentinel(), X1_TEST_GAMMA_KEY: sentinel() });

function fileBytes(file) { try { return fs.readFileSync(file).toString('base64'); } catch { return null; } }
function storeValues(h) { return Object.fromEntries(h.store.list().map((name) => [name, h.store.peek(name)])); }
function backupValues(h, passphrase = PASS) {
  const opened = h.backup.unlock(passphrase);
  return Object.fromEntries(opened.names.map((name) => [name, opened.open(name)]));
}
function recordBytes(h) { return fileBytes(h.paths.manifest); }

// A harness with a backup set up from `values` (state B0).
async function backedUp(t, { values = KEYS(), passphrases = [], ...options } = {}) {
  const queue = [PASS, PASS, ...passphrases];
  const h = harness(t, { values, passphrases: queue, ...options });
  const made = await h.run('backup', 'setup');
  assert.equal(made.code, 0, made.stderr);
  h.asked.length = 0;
  return { ...h, queue };
}

// A backup file that no longer reads (state BX), with the bytes kept for comparison.
function breakBackup(h, change = (doc) => { doc.kdf.N = 3; }) {
  const doc = JSON.parse(fs.readFileSync(h.backup.file, 'utf8'));
  change(doc);
  fs.writeFileSync(h.backup.file, `${JSON.stringify(doc, null, 2)}\n`);
  return fileBytes(h.backup.file);
}

// --- The file -------------------------------------------------------------------------------------

test('the backup file sits in the Toolkit env folder, is made private, and holds no value in any encoding', async (t) => {
  const values = KEYS();
  const h = await backedUp(t, { values });
  assert.equal(h.backup.file, path.join(h.home, '.ai-agent-toolkit', 'env', 'key-backup.json'));
  assert.ok(h.privateFiles.length >= 1 && h.privateFiles.every((file) => path.dirname(file) === path.dirname(h.backup.file)), 'each written file was made private before it was moved into place');
  const text = fs.readFileSync(h.backup.file, 'utf8');
  for (const value of Object.values(values)) {
    for (const encoded of [value, Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64url'), Buffer.from(value).toString('hex'), PASS]) {
      assert.ok(!text.includes(encoded), 'no value, passphrase or encoding of one in the file');
    }
  }
  const doc = parseBackup(Buffer.from(text), { minN: TEST_KDF.N });
  assert.equal(doc.format, FORMAT);
  assert.deepEqual(Object.keys(doc.entries), Object.keys(values).sort(), 'names only in the clear');
  assert.deepEqual(fs.readdirSync(path.dirname(h.backup.file)).filter((name) => name.endsWith('.tmp') || name.endsWith('.lock')), [], 'no temp or lock file left');
});

test('the real cost: scrypt N=2^17, r=8, p=1, a 32-byte key and a 16-byte salt, and the round trip works at that cost', (t) => {
  assert.deepEqual({ ...KDF }, { N: 2 ** 17, r: 8, p: 1, keylen: 32 });
  const file = path.join(tempHome(t), 'key-backup.json');
  const backup = new EnvKeyBackup({ file, environment: {} });
  const value = sentinel();
  backup.create(PASS, new Map([['X1_TEST_ALPHA_KEY', value]]));
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(doc.kdf.name, 'scrypt');
  assert.deepEqual([doc.kdf.N, doc.kdf.r, doc.kdf.p, doc.kdf.keylen, Buffer.from(doc.kdf.salt, 'base64').length], [2 ** 17, 8, 1, 32, 16]);
  assert.equal(Buffer.from(doc.locked_private_key.nonce, 'base64').length, 12);
  assert.equal(Buffer.from(doc.locked_private_key.tag, 'base64').length, 16);
  assert.equal(backup.unlock(PASS).open('X1_TEST_ALPHA_KEY'), value);
  // A reader at the real cost refuses a file below it.
  const weak = { ...doc, kdf: { ...doc.kdf, N: 2 ** 16 } };
  assert.throws(() => parseBackup(Buffer.from(JSON.stringify(weak))), /kdf\.N is out of bounds/);
});

test('authentication: a wrong passphrase, a moved entry, a flipped bit and changed cost parameters all fail; a cut file does not parse', async (t) => {
  const h = await backedUp(t);
  assert.throws(() => h.backup.unlock(NEW_PASS), (error) => error.code === 'wrong-passphrase');
  const original = fs.readFileSync(h.backup.file, 'utf8');
  // Each change, and the entry that must then fail to open.
  const variants = {
    'an entry moved to another name': [(doc) => { doc.entries.X1_TEST_BETA_KEY = doc.entries.X1_TEST_ALPHA_KEY; }, 'X1_TEST_BETA_KEY'],
    'one flipped ciphertext bit': [(doc) => { const ct = Buffer.from(doc.entries.X1_TEST_ALPHA_KEY.ct, 'base64'); ct[0] ^= 1; doc.entries.X1_TEST_ALPHA_KEY.ct = ct.toString('base64'); }, 'X1_TEST_ALPHA_KEY'],
    'one flipped tag bit': [(doc) => { const tag = Buffer.from(doc.entries.X1_TEST_ALPHA_KEY.tag, 'base64'); tag[0] ^= 1; doc.entries.X1_TEST_ALPHA_KEY.tag = tag.toString('base64'); }, 'X1_TEST_ALPHA_KEY'],
  };
  for (const [label, [change, name]] of Object.entries(variants)) {
    fs.writeFileSync(h.backup.file, original);
    breakBackup(h, change);
    assert.throws(() => h.backup.unlock(PASS).open(name), (error) => error.code === 'damaged', label);
  }
  for (const [label, change] of Object.entries({
    'a higher N': (doc) => { doc.kdf.N *= 2; },
    'another salt': (doc) => { doc.kdf.salt = crypto.randomBytes(16).toString('base64'); },
    'another public key': (doc) => { doc.public_key = crypto.generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64'); },
    'another id': (doc) => { doc.id = crypto.randomBytes(16).toString('hex'); },
  })) {
    fs.writeFileSync(h.backup.file, original);
    breakBackup(h, change);
    assert.throws(() => h.backup.unlock(PASS), (error) => error.code === 'wrong-passphrase', label);
  }
  fs.writeFileSync(h.backup.file, original.slice(0, original.length / 2));
  assert.throws(() => h.backup.read(), (error) => error.code === 'unreadable');
});

test('the reader is default-deny: hostile text in any field, and every malformed shape, is refused by field without repeating it', async (t) => {
  const h = await backedUp(t);
  const good = JSON.parse(fs.readFileSync(h.backup.file, 'utf8'));
  const read = (doc) => parseBackup(Buffer.from(typeof doc === 'string' ? doc : JSON.stringify(doc)), { minN: TEST_KDF.N });
  assert.ok(read(good), 'the good file reads');
  const copy = () => JSON.parse(JSON.stringify(good));
  const place = {
    format: (doc, text) => { doc.format = text; },
    id: (doc, text) => { doc.id = text; },
    'kdf name': (doc, text) => { doc.kdf.name = text; },
    'a key name': (doc, text) => { doc.entries[text] = doc.entries.X1_TEST_ALPHA_KEY; },
    'a base64 field': (doc, text) => { doc.entries.X1_TEST_ALPHA_KEY.nonce = text; },
    'a time': (doc, text) => { doc.created_at = text; },
  };
  for (const [where, put] of Object.entries(place)) {
    const accepts = (text) => { const doc = copy(); put(doc, text); try { read(doc); return true; } catch (error) { assert.ok(error instanceof BackupError && !error.message.includes(text.trim() || '\u0000'), `${where}: a plain refusal that never repeats the text`); return false; } };
    expectDefaultDeny(assert, accepts, cases(['line-breaks', 'quoting', 'invisible', 'free-text'], ['text']));
  }
  const shapes = {
    'an unknown top-level field': (doc) => { doc.extra = 1; },
    'a missing field': (doc) => { delete doc.public_key; },
    'an array for entries': (doc) => { doc.entries = []; },
    'N not a power of two': (doc) => { doc.kdf.N = 3 * 2 ** 10; },
    'N over 2^20': (doc) => { doc.kdf.N = 2 ** 21; },
    'N under the configured cost': (doc) => { doc.kdf.N = 2 ** 9; },
    'r of 16': (doc) => { doc.kdf.r = 16; },
    'p of 2': (doc) => { doc.kdf.p = 2; },
    'keylen of 16': (doc) => { doc.kdf.keylen = 16; },
    'a short salt': (doc) => { doc.kdf.salt = crypto.randomBytes(8).toString('base64'); },
    'non-canonical base64': (doc) => { doc.kdf.salt = `${doc.kdf.salt.slice(0, -2)}=`; },
    'a short nonce': (doc) => { doc.locked_private_key.nonce = crypto.randomBytes(8).toString('base64'); },
    'a long tag': (doc) => { doc.entries.X1_TEST_ALPHA_KEY.tag = crypto.randomBytes(17).toString('base64'); },
    'an empty ciphertext': (doc) => { doc.entries.X1_TEST_ALPHA_KEY.ct = ''; },
    'a ciphertext longer than a value can be': (doc) => { doc.entries.X1_TEST_ALPHA_KEY.ct = crypto.randomBytes(2561).toString('base64'); },
    'an entry with an extra field': (doc) => { doc.entries.X1_TEST_ALPHA_KEY.value = 'x'; },
    'an eph that is not a key': (doc) => { doc.entries.X1_TEST_ALPHA_KEY.eph = crypto.randomBytes(44).toString('base64'); },
    'a non-X25519 public key': (doc) => { doc.public_key = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64'); },
    'a key name that breaks the rule': (doc) => { doc.entries.lower_case_name = doc.entries.X1_TEST_ALPHA_KEY; },
    'a __proto__ key name': (doc) => JSON.stringify(doc).replace('"X1_TEST_ALPHA_KEY":', '"__proto__":'),
    'over 500 entries': (doc) => { for (let index = 0; index < 501; index += 1) doc.entries[`X1_TEST_K${index}_KEY`] = doc.entries.X1_TEST_ALPHA_KEY; },
    'a file over 1 MiB': (doc) => `${JSON.stringify(doc)}${' '.repeat(1024 * 1024)}`,
    'a JSON array': () => '[]',
    'not JSON': () => 'not json',
  };
  for (const [label, change] of Object.entries(shapes)) {
    const doc = copy();
    const result = change(doc);
    assert.throws(() => read(result ?? doc), (error) => error instanceof BackupError && error.code === 'unreadable', label);
  }
});

test('passphrases: at least 10 characters, counted after NFC, otherwise used exactly as typed', () => {
  assert.match(passphraseProblem('123456789'), /at least 10 characters/);
  assert.equal(passphraseProblem('1234567890'), '');
  assert.match(passphraseProblem('e\u0301'.repeat(5)), /at least 10/, 'five letters typed as ten code points are five characters');
  assert.match(passphraseProblem(undefined), /no passphrase/);
});

test('put adds and replaces without removing, keeps the previous version, and a write that does not read back says so', async (t) => {
  const values = KEYS();
  const h = await backedUp(t, { values });
  const before = fileBytes(h.backup.file);
  const fresh = sentinel();
  h.backup.put(new Map([['X1_TEST_ALPHA_KEY', fresh], ['X1_TEST_DELTA_KEY', fresh]]));
  assert.deepEqual(backupValues(h), { ...values, X1_TEST_ALPHA_KEY: fresh, X1_TEST_DELTA_KEY: fresh });
  assert.equal(fileBytes(h.backup.prevFile), before, 'the previous version is kept');
  assert.equal(h.backup.dropForEditSave(['X1_TEST_DELTA_KEY', 'X1_TEST_NOT_THERE_KEY']).join(), 'X1_TEST_DELTA_KEY');
  assert.deepEqual(Object.keys(backupValues(h)).sort(), Object.keys(values).sort());
  // A file that cannot be made private is never written.
  const refused = new EnvKeyBackup({ file: h.backup.file, kdf: TEST_KDF, environment: {}, privateFile: () => false });
  const now = fileBytes(h.backup.file);
  assert.throws(() => refused.put(new Map([['X1_TEST_ALPHA_KEY', sentinel()]])), (error) => error.code === 'write-failed');
  assert.equal(fileBytes(h.backup.file), now);
});

test('one writer at a time: a lock from an ended process is taken over, a live one waits and then says busy', async (t) => {
  const h = await backedUp(t);
  const lock = path.join(path.dirname(h.backup.file), 'key-backup.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, started_at: new Date().toISOString() }));
  const ended = new EnvKeyBackup({ file: h.backup.file, kdf: TEST_KDF, environment: {}, alive: () => false });
  ended.put(new Map([['X1_TEST_DELTA_KEY', sentinel()]]));
  assert.equal(fs.existsSync(lock), false);
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, started_at: new Date().toISOString() }));
  const live = new EnvKeyBackup({ file: h.backup.file, kdf: TEST_KDF, environment: {}, alive: () => true, lockWaitMs: 100 });
  assert.throws(() => live.put(new Map([['X1_TEST_DELTA_KEY', sentinel()]])), (error) => error.code === 'busy');
  fs.rmSync(lock);
});

// --- Rows 1-4: backup setup ---------------------------------------------------------------------

test('row 1: backup setup in the owner terminal seals every stored key, proves it, and names recorded keys with no value', async (t) => {
  const values = KEYS();
  const h = harness(t, { values, passphrases: [PASS, PASS] });
  new EnvManifest({ file: h.paths.manifest }).update((record, at) => { record.names.X1_TEST_GONE_KEY = { added_at: at, updated_at: at }; });
  const made = await h.run('backup', 'setup');
  assert.equal(made.code, 0, made.stderr);
  assert.equal(h.asked.length, 2, 'asked twice');
  assert.match(made.stdout, /^Backed up 3 keys: X1_TEST_ALPHA_KEY, X1_TEST_BETA_KEY, X1_TEST_GAMMA_KEY\.$/m);
  assert.match(made.stdout, /^Not in the backup, because no value is stored for them: X1_TEST_GONE_KEY\.$/m);
  assert.deepEqual(backupValues(h), values, 'the one-time copy holds every stored key exactly');
  for (const value of Object.values(values)) assert.ok(!(made.stdout + made.stderr).includes(value));
});

test('row 2: backup setup never replaces an existing backup, readable or not', async (t) => {
  for (const broken of [false, true]) {
    const h = await backedUp(t, { passphrases: [NEW_PASS, NEW_PASS] });
    const bytes = broken ? breakBackup(h) : fileBytes(h.backup.file);
    const again = await h.run('backup', 'setup');
    assert.equal(again.code, 1);
    assert.match(again.stderr, /You already have a key backup\. To start a new one .*backup reset/);
    assert.deepEqual(h.asked, [], 'no passphrase asked');
    assert.equal(fileBytes(h.backup.file), bytes);
  }
});

test('rows 3, 16 and 19: setup, restore and reset refuse in an agent shell or without a terminal, before reading anything', async (t) => {
  const roles = [
    ...AGENT_MARKERS.map((marker) => [`agent marker ${marker}`, { environment: { [marker]: '1' } }]),
    ['stdin is a pipe', { tty: { stdin: false, stdout: true } }],
    ['stdout is a file', { tty: { stdin: true, stdout: false } }],
  ];
  for (const command of [['backup', 'setup'], ['restore'], ['backup', 'reset']]) {
    for (const [label, role] of roles) {
      const h = harness(t, { values: KEYS(), passphrases: [PASS, PASS], ...role });
      const result = await h.run(...command);
      assert.equal(result.code, 1, `${command.join(' ')}, ${label}`);
      assert.match(result.stderr, role.environment ? /only runs in a PowerShell window you opened yourself.*Open PowerShell and run: node ".*toolkit-env\.cjs" (backup setup|restore|backup reset)/ : /needs a terminal you type into; it never reads a passphrase from a pipe/, label);
      assert.deepEqual(h.asked, [], `${label}: no passphrase asked`);
      assert.equal(h.store.reads, 0, `${label}: no value read`);
      assert.equal(fs.existsSync(h.backup.file), false);
    }
  }
});

test('row 4: a passphrase under 10 characters, or two that differ, writes nothing', async (t) => {
  for (const [label, answers, why] of [
    ['too short', ['short one', 'short one'], /at least 10 characters/],
    ['differ', [PASS, NEW_PASS], /The two passphrases differ/],
  ]) {
    const h = harness(t, { values: KEYS(), passphrases: answers });
    const result = await h.run('backup', 'setup');
    assert.equal(result.code, 1, label);
    assert.match(result.stderr, why);
    assert.equal(fs.existsSync(h.backup.file), false, label);
    assert.equal(h.store.reads, 0, `${label}: nothing read`);
  }
});

test('a passphrase is never taken from the command line', async (t) => {
  const h = harness(t, { values: KEYS(), passphrases: [PASS, PASS] });
  for (const command of [['backup', 'setup', PASS], ['restore', PASS], ['backup', 'reset', PASS]]) {
    const result = await h.run(...command);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /argument too many\. Never type a value on the command line/);
    assert.ok(!result.stderr.includes(PASS));
  }
  assert.deepEqual(h.asked, []);
});

// --- Row 5: backup status -----------------------------------------------------------------------

test('row 5: backup status reports names and counts in every state, never decrypting', async (t) => {
  const none = harness(t, { values: KEYS() });
  assert.match((await none.run('backup', 'status')).stdout, /^Key backup: none yet\. Set one up in a PowerShell window you opened yourself: node ".*" backup setup$/m);
  const h = await backedUp(t);
  const current = await h.run('backup', 'status');
  assert.match(current.stdout, /^Key backup: ~\/\.ai-agent-toolkit\/env\/key-backup\.json, made .*, 3 keys\.$/m);
  assert.match(current.stdout, /^Your backup holds every key in Test store\.$/m);
  h.store.dropByHand('X1_TEST_ALPHA_KEY');
  h.store.writeAll(new Map([['X1_TEST_DELTA_KEY', sentinel()]]));
  const both = (await h.run('backup', 'status')).stdout;
  assert.match(both, /^In your backup but missing from Test store: X1_TEST_ALPHA_KEY\. Restore them in a PowerShell window you opened yourself: node ".*" restore$/m);
  assert.match(both, /^In Test store but not in your backup: X1_TEST_DELTA_KEY\. Run node ".*" backup sync to add them\.$/m);
  assert.equal(h.store.reads, 1, 'no value read by status (one read is from setup)');
  // A second write keeps the first version as key-backup.prev.json, which still reads after the break.
  h.backup.put(new Map([['X1_TEST_DELTA_KEY', h.store.peek('X1_TEST_DELTA_KEY')]]));
  breakBackup(h);
  const broken = (await h.run('backup', 'status')).stdout;
  assert.match(broken, /^Key backup: Your key backup cannot be read: kdf\.N is out of bounds\.$/m);
  assert.match(broken, /^The previous version, ~\/\.ai-agent-toolkit\/env\/key-backup\.prev\.json, still reads; keep it\.$/m);
  assert.deepEqual(h.asked, []);
});

// --- Rows 6-9: backup sync ----------------------------------------------------------------------

test('rows 6-9: backup sync adds and replaces from the store, keeps missing keys, and refuses with no or an unreadable backup', async (t) => {
  const values = KEYS();
  const h = await backedUp(t, { values });
  const fresh = sentinel();
  h.store.writeAll(new Map([['X1_TEST_ALPHA_KEY', fresh], ['X1_TEST_DELTA_KEY', fresh]]));
  h.store.dropByHand('X1_TEST_GAMMA_KEY');
  const synced = await h.run('backup', 'sync');
  assert.equal(synced.code, 0, synced.stderr);
  assert.match(synced.stdout, /^Sealed 3 keys into your backup: X1_TEST_ALPHA_KEY, X1_TEST_BETA_KEY, X1_TEST_DELTA_KEY\.$/m);
  assert.match(synced.stdout, /^Still missing from Test store \(kept in your backup\): X1_TEST_GAMMA_KEY\. Restore them/m);
  assert.deepEqual(backupValues(h), { ...values, X1_TEST_ALPHA_KEY: fresh, X1_TEST_DELTA_KEY: fresh }, 'row 7: the missing key keeps its entry');
  assert.deepEqual(h.asked, [], 'no passphrase');
  const none = harness(t, { values: KEYS() });
  const refused = await none.run('backup', 'sync');
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /There is no key backup yet\. Set one up/);
  assert.equal(fs.existsSync(none.backup.file), false);
  const bytes = breakBackup(h);
  const unreadable = await h.run('backup', 'sync');
  assert.equal(unreadable.code, 1);
  assert.match(unreadable.stderr, /cannot be read: kdf\.N is out of bounds.*Nothing was written\./);
  assert.equal(fileBytes(h.backup.file), bytes);
});

// --- Rows 10-16: restore ------------------------------------------------------------------------

test('DONE WHEN: after a simulated wipe, one restore with the passphrase puts every key back exactly and the app header works again', async (t) => {
  const values = KEYS();
  const h = await backedUp(t, { values, passphrases: [PASS] });
  for (const name of Object.keys(values)) h.store.dropByHand(name);
  assert.equal((await h.run('header', 'X1_TEST_ALPHA_KEY')).code, 1, 'apps fail while the store is empty');
  const restored = await h.run('restore');
  assert.equal(restored.code, 0, restored.stderr);
  assert.match(restored.stdout, /^restored: X1_TEST_ALPHA_KEY, X1_TEST_BETA_KEY, X1_TEST_GAMMA_KEY$/m);
  assert.deepEqual(storeValues(h), values, 'every value back exactly');
  assert.equal((await h.run('header', 'X1_TEST_ALPHA_KEY')).stdout, JSON.stringify({ Authorization: `Bearer ${values.X1_TEST_ALPHA_KEY}` }));
  assert.equal(h.asked.length, 1, 'one passphrase prompt');
  for (const value of Object.values(values)) assert.ok(!(restored.stdout + restored.stderr).includes(value));
  assert.equal(h.store.removes, 0);
});

test('rows 10 and 11: restore only adds; a differing stored value is kept and named; nothing missing is a no-op', async (t) => {
  const values = KEYS();
  const h = await backedUp(t, { values, passphrases: [PASS, PASS] });
  const changed = sentinel();
  h.store.writeAll(new Map([['X1_TEST_BETA_KEY', changed], ['X1_TEST_DELTA_KEY', sentinel()]]));
  h.store.dropByHand('X1_TEST_ALPHA_KEY');
  const restored = await h.run('restore');
  assert.equal(restored.code, 0, restored.stderr);
  assert.match(restored.stdout, /^restored: X1_TEST_ALPHA_KEY$/m);
  assert.match(restored.stdout, /^Kept the stored value, which differs from your backup: X1_TEST_BETA_KEY\.$/m);
  assert.match(restored.stdout, /^In Test store but not in your backup: X1_TEST_DELTA_KEY\. Run .* backup sync/m);
  assert.equal(h.store.peek('X1_TEST_BETA_KEY'), changed, 'never overwritten');
  assert.equal(h.store.peek('X1_TEST_ALPHA_KEY'), values.X1_TEST_ALPHA_KEY);
  assert.ok(JSON.parse(fs.readFileSync(h.paths.manifest, 'utf8')).names.X1_TEST_ALPHA_KEY, 'the restored name is recorded');
  const again = await h.run('restore');
  assert.match(again.stdout, /^Nothing to restore: every key in your backup is in Test store\.$/m);
  assert.equal(h.store.removes, 0);
});

test('row 12: a wrong passphrase changes nothing and says so', async (t) => {
  const h = await backedUp(t, { passphrases: [NEW_PASS] });
  h.store.dropByHand('X1_TEST_ALPHA_KEY');
  const before = [JSON.stringify(storeValues(h)), recordBytes(h), fileBytes(h.backup.file), fileBytes(h.backup.prevFile)];
  const result = await h.run('restore');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^That passphrase does not open this backup\. Nothing was changed\. \(ENV-[0-9A-F]{8}\)$/m);
  assert.deepEqual([JSON.stringify(storeValues(h)), recordBytes(h), fileBytes(h.backup.file), fileBytes(h.backup.prevFile)], before);
});

test('row 13: damaged entries are named; the good missing ones are written only after a fresh Enter', async (t) => {
  for (const enter of [false, true]) {
    const values = KEYS();
    const h = await backedUp(t, { values, passphrases: [PASS], enters: [enter] });
    h.store.dropByHand('X1_TEST_ALPHA_KEY');
    h.store.dropByHand('X1_TEST_BETA_KEY');
    breakBackup(h, (doc) => { const ct = Buffer.from(doc.entries.X1_TEST_BETA_KEY.ct, 'base64'); ct[0] ^= 1; doc.entries.X1_TEST_BETA_KEY.ct = ct.toString('base64'); });
    const result = await h.run('restore');
    assert.match(result.stdout, /^These backup entries are damaged and cannot be restored: X1_TEST_BETA_KEY\.$/m);
    if (enter) {
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /^restored: X1_TEST_ALPHA_KEY$/m);
      assert.equal(h.store.peek('X1_TEST_ALPHA_KEY'), values.X1_TEST_ALPHA_KEY);
    } else {
      assert.equal(result.code, 1);
      assert.match(result.stdout, /^Nothing was written\.$/m);
      assert.equal(h.store.peek('X1_TEST_ALPHA_KEY'), undefined);
    }
  }
});

test('rows 14 and 15: restore refuses before the prompt with an unreadable backup (naming a readable previous version) or none', async (t) => {
  const h = await backedUp(t, { passphrases: [PASS] });
  h.backup.put(new Map([['X1_TEST_DELTA_KEY', sentinel()]]));
  breakBackup(h);
  const result = await h.run('restore');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /cannot be read: kdf\.N is out of bounds\. The previous version, ~\/\.ai-agent-toolkit\/env\/key-backup\.prev\.json, still reads; keep it\./);
  assert.match(result.stderr, /Nothing was changed\./);
  assert.deepEqual(h.asked, [], 'no prompt');
  const none = harness(t, { values: KEYS(), passphrases: [PASS] });
  const empty = await none.run('restore');
  assert.equal(empty.code, 1);
  assert.match(empty.stderr, /You have no key backup, so there is nothing to restore/);
  assert.deepEqual(none.asked, []);
});

// --- Rows 17-19: backup reset -------------------------------------------------------------------

test('row 17: backup reset makes a new pair from the store and moves the old file aside, never deleting it', async (t) => {
  for (const broken of [false, true]) {
    const values = KEYS();
    const h = await backedUp(t, { values, passphrases: [NEW_PASS, NEW_PASS] });
    const oldId = JSON.parse(fs.readFileSync(h.backup.file, 'utf8')).id;
    const oldBytes = broken ? breakBackup(h) : fileBytes(h.backup.file);
    const result = await h.run('backup', 'reset');
    assert.equal(result.code, 0, result.stderr);
    if (broken) assert.match(result.stdout, /cannot be read: kdf\.N is out of bounds\. It is moved aside, not deleted\./);
    const aside = /^Your old backup is kept at (~\/\.ai-agent-toolkit\/env\/key-backup\.replaced-[0-9TZ-]+\.json); delete it yourself/m.exec(result.stdout);
    assert.ok(aside, result.stdout);
    const asideFile = path.join(h.home, aside[1].slice(2));
    assert.equal(fileBytes(asideFile), oldBytes, 'the old file is kept as it was');
    assert.notEqual(JSON.parse(fs.readFileSync(h.backup.file, 'utf8')).id, oldId);
    assert.deepEqual(backupValues(h, NEW_PASS), values);
    assert.throws(() => h.backup.unlock(PASS), (error) => error.code === 'wrong-passphrase');
  }
});

test('row 18: reset with keys only in the old backup names them and needs a fresh Enter; without it nothing changes', async (t) => {
  for (const enter of [false, true]) {
    const h = await backedUp(t, { passphrases: [NEW_PASS, NEW_PASS], enters: [enter] });
    h.store.dropByHand('X1_TEST_ALPHA_KEY');
    const bytes = fileBytes(h.backup.file);
    const result = await h.run('backup', 'reset');
    assert.match(result.stdout, /^These keys are only in your old backup, not in Test store: X1_TEST_ALPHA_KEY\./m);
    if (!enter) {
      assert.match(result.stdout, /^Nothing was changed\.$/m);
      assert.equal(fileBytes(h.backup.file), bytes);
      assert.deepEqual(h.asked, ['make a new backup without that key'], 'only the Enter question; no passphrase asked');
      assert.deepEqual(fs.readdirSync(path.dirname(h.backup.file)).filter((name) => name.includes('replaced')), []);
    } else {
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(Object.keys(backupValues(h, NEW_PASS)).sort(), ['X1_TEST_BETA_KEY', 'X1_TEST_GAMMA_KEY']);
    }
  }
});

test('reset with no backup points to setup', async (t) => {
  const h = harness(t, { values: KEYS(), passphrases: [PASS, PASS] });
  const result = await h.run('backup', 'reset');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /You have no key backup yet\. Set one up with/);
  assert.deepEqual(h.asked, []);
});

// --- Rows 20-33: every store write keeps the backup current ---------------------------------------

test('DONE WHEN: every save that changes keys keeps the backup current, with no passphrase asked', async (t) => {
  const writes = {
    set: async (h) => { await h.run('set', 'X1_TEST_ALPHA_KEY'); },
    'edit save by the helper': async (h, clock) => {
      await h.run('edit');
      const file = editFile(h.paths);
      const watcher = h.env.editWatcher(file, { pid: 821, alive: () => true });
      assert.equal(watcher.start(), true);
      save(file, `${fs.readFileSync(file, 'utf8').replace(/^X1_TEST_ALPHA_KEY=.*$/m, `X1_TEST_ALPHA_KEY=${sentinel()}`)}X1_TEST_DELTA_KEY=${sentinel()}\n`);
      watcher.tick();
      clock.ms += 2000;
      watcher.tick();
      await h.run('apply');
    },
    'edit save at done': async (h) => {
      await h.run('edit');
      const file = editFile(h.paths);
      save(file, `${fs.readFileSync(file, 'utf8').replace(/^X1_TEST_ALPHA_KEY=.*$/m, `X1_TEST_ALPHA_KEY=${sentinel()}`)}X1_TEST_DELTA_KEY=${sentinel()}\n`);
      assert.equal((await h.run('apply')).code, 0);
    },
    'import-codex-env': async (h) => {
      fs.mkdirSync(path.dirname(h.paths.codexEnvFile), { recursive: true });
      fs.writeFileSync(h.paths.codexEnvFile, `X1_TEST_DELTA_KEY=${sentinel()}\n`);
      assert.equal((await h.run('import-codex-env')).code, 0);
    },
  };
  for (const [label, write] of Object.entries(writes)) {
    await t.test(label, async (t) => {
      const clock = clockAt();
      const h = await backedUp(t, { clock, hidden: [sentinel()] });
      clock.ms += 1000;
      await write(h, clock);
      assert.deepEqual(backupValues(h), storeValues(h), `${label}: the backup equals the store`);
      assert.deepEqual(h.asked.filter((prompt) => /passphrase/i.test(prompt)), [], `${label}: no passphrase`);
    });
  }
});

test('rows 21 and 22: with no backup a write stays store-only; with an unreadable one the store write lands and the backup failure is named', async (t) => {
  const none = harness(t, { hidden: [sentinel()] });
  assert.equal((await none.run('set', 'X1_TEST_ALPHA_KEY')).code, 0);
  assert.equal(fs.existsSync(none.backup.file), false, 'no backup is made by a save');
  const h = await backedUp(t, { hidden: [sentinel()] });
  const bytes = breakBackup(h);
  const result = await h.run('set', 'X1_TEST_DELTA_KEY');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^added: X1_TEST_DELTA_KEY$/m);
  assert.match(result.stdout, /^Your key backup did not take X1_TEST_DELTA_KEY\. Your key backup cannot be read: kdf\.N is out of bounds\. Check it with .*backup status\.$/m);
  assert.ok(h.store.peek('X1_TEST_DELTA_KEY'), 'the store write stays');
  assert.equal(fileBytes(h.backup.file), bytes);
});

test('rows 26, 27 and 32: a deleted line of a stored key drops its backup entry after the store delete; a vanished key\'s line does not', async (t) => {
  const clock = clockAt();
  const values = KEYS();
  const h = await backedUp(t, { clock, values });
  clock.ms += 1000;
  await h.run('edit');
  const file = editFile(h.paths);
  // Row 32: the tab was opened before a wipe of GAMMA; deleting GAMMA's line is not a removal.
  h.store.dropByHand('X1_TEST_GAMMA_KEY');
  save(file, fs.readFileSync(file, 'utf8').replace(/^X1_TEST_BETA_KEY=.*\r?\n/m, '').replace(/^X1_TEST_GAMMA_KEY=.*\r?\n/m, ''));
  const done = await h.run('apply');
  assert.equal(done.code, 0, done.stderr);
  assert.match(done.stdout, /^removed: X1_TEST_BETA_KEY$/m);
  assert.deepEqual(Object.keys(backupValues(h)).sort(), ['X1_TEST_ALPHA_KEY', 'X1_TEST_GAMMA_KEY'], 'row 27: BETA dropped; row 32: GAMMA kept for restore');
  assert.equal(h.store.removes, 1);
});

test('row 29: a save never drops a name the backup holds; with an unreadable backup it drops no missing name', async (t) => {
  const clock = clockAt();
  const h = await backedUp(t, { clock, hidden: [sentinel()] });
  new EnvManifest({ file: h.paths.manifest, now: () => new Date(clock.ms) }).update((record, at) => {
    for (const name of ['X1_TEST_ALPHA_KEY', 'X1_TEST_BETA_KEY', 'X1_TEST_GAMMA_KEY', 'X1_TEST_OLD_KEY']) record.names[name] = { added_at: at, updated_at: at };
  });
  clock.ms += 1000;
  h.store.dropByHand('X1_TEST_ALPHA_KEY');
  await h.run('edit');
  let file = editFile(h.paths);
  save(file, `${fs.readFileSync(file, 'utf8')}# a note\n`);
  let done = await h.run('apply');
  assert.equal(done.code, 0, done.stderr);
  let names = Object.keys(JSON.parse(fs.readFileSync(h.paths.manifest, 'utf8')).names);
  assert.ok(names.includes('X1_TEST_ALPHA_KEY'), 'a wiped key the backup holds stays listed for restore');
  assert.ok(!names.includes('X1_TEST_OLD_KEY'), 'an old name the backup lacks still goes');
  assert.match(done.stdout, /^Dropped from your key list, because no value is saved for them: X1_TEST_OLD_KEY\.$/m);
  // Unreadable backup: no name without a stored value is dropped.
  new EnvManifest({ file: h.paths.manifest, now: () => new Date(clock.ms) }).update((record, at) => { record.names.X1_TEST_OLD_KEY = { added_at: at, updated_at: at }; });
  clock.ms += 1000;
  breakBackup(h);
  await h.run('edit');
  file = editFile(h.paths);
  save(file, `${fs.readFileSync(file, 'utf8')}# another note\n`);
  done = await h.run('apply');
  assert.equal(done.code, 0, done.stderr);
  names = Object.keys(JSON.parse(fs.readFileSync(h.paths.manifest, 'utf8')).names);
  assert.ok(names.includes('X1_TEST_ALPHA_KEY') && names.includes('X1_TEST_OLD_KEY'));
});

test('row 31: an edit save with an unreadable backup applies the store change and says so in the tab and at done', async (t) => {
  const clock = clockAt();
  const h = await backedUp(t, { clock });
  clock.ms += 1000;
  await h.run('edit');
  const file = editFile(h.paths);
  const watcher = h.env.editWatcher(file, { pid: 822, alive: () => true });
  assert.equal(watcher.start(), true);
  breakBackup(h);
  const fresh = sentinel();
  save(file, `${fs.readFileSync(file, 'utf8')}X1_TEST_DELTA_KEY=${fresh}\n`);
  watcher.tick();
  clock.ms += 2000;
  watcher.tick();
  assert.equal(h.store.peek('X1_TEST_DELTA_KEY'), fresh, 'the store change is applied');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^# Status: saved \(\d\d:\d\d UTC\)\. Your key backup was not updated; "done" says why\.\r?$/m);
  assert.ok(!text.includes(fresh.slice(6)) || bodyOf(text).some((line) => line.endsWith(fresh)), 'the value is only on its own key line');
  const done = await h.run('apply');
  assert.match(done.stdout, /^Your key backup did not take X1_TEST_DELTA_KEY\. Your key backup cannot be read: kdf\.N is out of bounds\./m);
});

// --- Rows 34, 35, 43, 44 ------------------------------------------------------------------------

test('row 34: header and run read the store only, in every backup state', async (t) => {
  const values = KEYS();
  const h = await backedUp(t, { values });
  for (const state of ['current', 'unreadable']) {
    if (state === 'unreadable') breakBackup(h);
    const bytes = fileBytes(h.backup.file);
    const header = await h.run('header', 'X1_TEST_ALPHA_KEY');
    assert.equal(header.stdout, JSON.stringify({ Authorization: `Bearer ${values.X1_TEST_ALPHA_KEY}` }), state);
    assert.equal(await h.env.run(['X1_TEST_ALPHA_KEY'], process.execPath, ['-e', 'process.exit(process.env.X1_TEST_ALPHA_KEY ? 0 : 3)'], { stdio: 'ignore' }), 0, state);
    assert.equal(fileBytes(h.backup.file), bytes, `${state}: the backup is untouched`);
  }
});

test('row 43: remove toolkit and cleanup keep the env folder, so the backup survives them', () => {
  const removeParts = fs.readFileSync(path.join(SCRIPTS, 'toolkit-remove-parts.cjs'), 'utf8');
  assert.match(removeParts, /const KEPT_ENTRIES = Object\.freeze\(\[[^\]]*'env'[^\]]*\]\);/);
  for (const script of ['toolkit-cleanup.cjs', 'toolkit-remove.cjs', 'toolkit-remove-parts.cjs']) {
    assert.doesNotMatch(fs.readFileSync(path.join(SCRIPTS, script), 'utf8'), /key-backup/, `${script} never names the backup file`);
  }
});

test('row 44: in a test run the backup refuses the real backup file before touching it, and a test folder still works', async (t) => {
  const home = os.userInfo().homedir;
  const real = new EnvKeyBackup({ file: path.join(home, '.ai-agent-toolkit', 'env', 'key-backup.json'), kdf: TEST_KDF, environment: {}, privateFile: () => { throw new Error('never reached'); } });
  const refused = (error) => error.code === 'test-run' && /does not use your real key backup during a test run/.test(error.message);
  assert.throws(() => real.exists(), refused);
  assert.throws(() => real.read(), refused);
  assert.throws(() => real.inspect(), refused);
  assert.throws(() => real.create(PASS, new Map()), refused);
  assert.throws(() => real.put(new Map([['X1_TEST_ALPHA_KEY', 'x']])), refused);
  assert.throws(() => real.dropForEditSave(['X1_TEST_ALPHA_KEY']), refused);
  assert.throws(() => real.unlock(PASS), refused);
  assert.throws(() => real.moveAside(), refused);
  // The whole command on the real home folder stops the same way.
  const env = ToolkitEnv.forUser({ homeDir: home, environment: { ...process.env } });
  assert.throws(() => env.backupStatus(), refused);
  // A test folder is fine.
  const mine = new EnvKeyBackup({ file: path.join(tempHome(t), 'key-backup.json'), kdf: TEST_KDF, environment: {} });
  assert.equal(mine.exists(), false);
});

// --- The passphrase reader ----------------------------------------------------------------------

function terminal({ input = true, output = true } = {}) {
  const stdin = new PassThrough();
  stdin.isTTY = input;
  stdin.setRawMode = () => stdin;
  const stdout = new Capture();
  stdout.isTTY = output;
  stdout.columns = 40;
  stdout.on = () => stdout;
  stdout.once = () => stdout;
  stdout.removeListener = () => stdout;
  return { stdin, stdout };
}

test('the passphrase reader refuses an agent shell and any non-terminal end before reading', async () => {
  for (const [label, options, environment] of [
    ...AGENT_MARKERS.map((marker) => [marker, {}, { [marker]: '1' }]),
    ['stdin is a pipe', { input: false }, {}],
    ['stderr is a file', { output: false }, {}],
  ]) {
    const { stdin, stdout } = terminal(options);
    stdin.write(`${PASS}\r`);
    const reader = new PassphraseReader({ input: stdin, output: stdout, environment });
    await assert.rejects(reader.read('Backup passphrase: '), (error) => error.code === 'not-owner-terminal', label);
    assert.equal(stdout.text, '', `${label}: nothing written`);
    assert.equal(stdin.read().toString(), `${PASS}\r`, `${label}: nothing read`);
  }
});

test('the passphrase reader shows the typed text, then wipes it from the window at Enter', async () => {
  const { stdin, stdout } = terminal();
  const reader = new PassphraseReader({ input: stdin, output: stdout, environment: {} });
  const answer = reader.read('Backup passphrase: ', { before: ['A note that stays.'] });
  stdin.write(`${PASS}\r`);
  assert.equal(await answer, PASS);
  const text = stdout.text;
  assert.ok(text.startsWith('A note that stays.\n'));
  const typed = text.lastIndexOf(PASS);
  assert.ok(typed > 0, 'the typed text was shown');
  const wipe = text.indexOf('\u001b[1A\u001b[2K', typed);
  assert.ok(wipe > typed, 'the wipe follows the typed text');
  assert.ok(text.endsWith('\rPassphrase received (wiped from the window).\n'));
  // The prompt and the text take 38 of 40 columns: one row is wiped.
  assert.equal(text.slice(wipe).split('\u001b[1A\u001b[2K').length - 1, 1);
  // Ctrl+C stops with nothing changed.
  const stopped = new PassphraseReader({ input: stdin, output: stdout, environment: {} }).read('Backup passphrase: ');
  stdin.write('\u0003');
  await assert.rejects(stopped, (error) => error.code === 'stopped');
});

test('the passphrase reader wipes every row the prompt and the typed text took, by display width', async () => {
  // 'Backup passphrase: ' takes 19 columns. The terminal uses floor(width / columns) + 1 rows before the
  // Enter line: text that exactly fills the window moves to a fresh row, and wide characters take 2 columns.
  const LEFT = '\u001b[D';
  const wrong = [];
  for (const [label, keys, answer, columns, rows] of [
    ['short', 'a'.repeat(18), 'a'.repeat(18), 40, 1],
    ['one short of the width', 'a'.repeat(20), 'a'.repeat(20), 40, 1],
    ['exactly the width', 'a'.repeat(21), 'a'.repeat(21), 40, 2],
    ['one over the width', 'a'.repeat(22), 'a'.repeat(22), 40, 2],
    ['exactly two rows', 'a'.repeat(61), 'a'.repeat(61), 40, 3],
    ['exactly the width at 80 columns', 'a'.repeat(61), 'a'.repeat(61), 80, 2],
    ['wide characters (CJK)', '密'.repeat(11), '密'.repeat(11), 40, 2],
    ['emoji', '\u{1f511}'.repeat(11), '\u{1f511}'.repeat(11), 40, 2],
    ['cursor moved back before Enter', `${'a'.repeat(21)}${LEFT.repeat(5)}`, 'a'.repeat(21), 40, 2],
  ]) {
    const { stdin, stdout } = terminal();
    stdout.columns = columns;
    const reader = new PassphraseReader({ input: stdin, output: stdout, environment: {} });
    const read = reader.read('Backup passphrase: ', { before: ['A note that stays.'] });
    stdin.write(`${keys}\r`);
    assert.equal(await read, answer, label);
    const text = stdout.text;
    const wiped = text.split('\u001b[1A\u001b[2K').length - 1;
    if (wiped !== rows) wrong.push(`${label}: wiped ${wiped} of ${rows} rows`);
    assert.ok(text.endsWith('\rPassphrase received (wiped from the window).\n'), label);
  }
  assert.deepEqual(wrong, []);
});
