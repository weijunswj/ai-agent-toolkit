'use strict';

// The key backup behind `toolkit env`: one encrypted file, ~/.ai-agent-toolkit/env/key-backup.json, that
// survives Windows clearing Credential Manager. Credential Manager stays the unlocked copy apps read; this
// file is the copy that survives. It uses no Windows encryption, so a cleared credential vault leaves it
// readable.
//
// Public-key design, so no save needs the passphrase: setup makes an X25519 key pair and locks the private
// key with AES-256-GCM under a key derived from the passphrase (scrypt N=2^17, r=8, p=1). Each value is
// sealed on its own to the public key (a fresh X25519 key pair per entry, ECDH, HKDF-SHA256, AES-256-GCM),
// with the backup id and the key name bound in as authenticated data, so an entry cannot be moved to
// another name. Any save adds or replaces entries with the public key alone; only restore and reset need
// the passphrase. Key names are in the clear, as they already are in manifest.json; values never are.
//
// The passphrase is read only by PassphraseReader, in a terminal the owner opened, never from an argument,
// an environment variable, a pipe or a file, and is never stored or logged.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { MAX_VALUE_BYTES, nameProblem, testRun } = require('./toolkit-env-store.cjs');
const { AGENT_SHELL_MARKERS } = require('./agent-shell-markers.cjs');

const FORMAT = 'ai-agent-toolkit.env-backup.v1';
const BACKUP_FILE = 'key-backup.json';
const PREV_FILE = 'key-backup.prev.json';
const LOCK_FILE = 'key-backup.lock';
// scrypt cost: N=2^17 needs about 128 MiB; the reader accepts N from the configured cost up to 2^20.
const KDF = Object.freeze({ N: 2 ** 17, r: 8, p: 1, keylen: 32 });
const MAX_N = 2 ** 20;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
// DER sizes of an X25519 public key (SubjectPublicKeyInfo) and private key (PKCS #8).
const PUBLIC_KEY_BYTES = 44;
const PRIVATE_KEY_BYTES = 48;
const MAX_ENTRIES = 500;
const MAX_FILE_BYTES = 1024 * 1024;
const MIN_PASSPHRASE = 10;
const LOCK_STALE_MS = 60 * 1000;
const ENTRY_INFO = Buffer.from(`${FORMAT} entry`, 'utf8');
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const TOP_FIELDS = ['created_at', 'entries', 'format', 'id', 'kdf', 'locked_private_key', 'public_key'];
const KDF_FIELDS = ['N', 'keylen', 'name', 'p', 'r', 'salt'];
const LOCKED_FIELDS = ['ct', 'nonce', 'tag'];
const ENTRY_FIELDS = ['ct', 'eph', 'nonce', 'tag', 'updated_at'];

class BackupError extends Error {
  constructor(message, code = 'backup-failed') {
    super(message);
    this.code = code;
  }
}

// Under 10 characters (Unicode code points after NFC) is too short; otherwise used exactly as typed.
function passphraseProblem(text) {
  if (typeof text !== 'string') return 'no passphrase was typed';
  if ([...text.normalize('NFC')].length < MIN_PASSPHRASE) return `a passphrase needs at least ${MIN_PASSPHRASE} characters`;
  return '';
}

// Default-deny reader of the backup file. Every refusal names the field, never its content.
function unreadable(why) { return new BackupError(`Your key backup cannot be read: ${why}.`, 'unreadable'); }

function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }

function exactFields(value, fields, where) {
  if (!plainObject(value)) throw unreadable(`${where} is not an object`);
  const keys = Object.keys(value).sort();
  if (keys.length !== fields.length || keys.some((key, index) => key !== fields[index])) throw unreadable(`${where} does not hold exactly the expected fields`);
}

// Canonical base64 only, of exactly `size` bytes (or between min and max).
function bytesOf(text, where, { size, min = size, max = size }) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw unreadable(`${where} is not base64`);
  const bytes = Buffer.from(text, 'base64');
  if (bytes.toString('base64') !== text) throw unreadable(`${where} is not canonical base64`);
  if (bytes.length < min || bytes.length > max) throw unreadable(`${where} has the wrong length`);
  return bytes;
}

function x25519Public(text, where) {
  const der = bytesOf(text, where, { size: PUBLIC_KEY_BYTES });
  let key;
  try { key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' }); } catch { throw unreadable(`${where} is not a public key`); }
  if (key.asymmetricKeyType !== 'x25519') throw unreadable(`${where} is not an X25519 public key`);
  return key;
}

function isoTime(text, where) {
  if (typeof text !== 'string' || !ISO_TIME.test(text) || Number.isNaN(Date.parse(text))) throw unreadable(`${where} is not a time`);
}

// Returns the parsed document; `minN` is the lowest scrypt cost accepted.
function parseBackup(bytes, { minN = KDF.N } = {}) {
  if (!Buffer.isBuffer(bytes)) throw unreadable('the file could not be read');
  if (bytes.length > MAX_FILE_BYTES) throw unreadable('the file is larger than 1 MiB');
  let doc;
  try { doc = JSON.parse(bytes.toString('utf8')); } catch { throw unreadable('the file is not JSON'); }
  exactFields(doc, TOP_FIELDS, 'the file');
  if (doc.format !== FORMAT) throw unreadable('format is not a key backup format this Toolkit knows');
  if (typeof doc.id !== 'string' || !/^[0-9a-f]{32}$/.test(doc.id)) throw unreadable('id is not 32 hex digits');
  isoTime(doc.created_at, 'created_at');
  exactFields(doc.kdf, KDF_FIELDS, 'kdf');
  const { name, N, r, p, keylen, salt } = doc.kdf;
  if (name !== 'scrypt') throw unreadable('kdf.name is not scrypt');
  if (!Number.isSafeInteger(N) || N < minN || N > MAX_N || (N & (N - 1)) !== 0) throw unreadable('kdf.N is out of bounds');
  if (r !== KDF.r) throw unreadable('kdf.r is out of bounds');
  if (p !== KDF.p) throw unreadable('kdf.p is out of bounds');
  if (keylen !== KDF.keylen) throw unreadable('kdf.keylen is out of bounds');
  bytesOf(salt, 'kdf.salt', { size: SALT_BYTES });
  x25519Public(doc.public_key, 'public_key');
  exactFields(doc.locked_private_key, LOCKED_FIELDS, 'locked_private_key');
  bytesOf(doc.locked_private_key.nonce, 'locked_private_key.nonce', { size: NONCE_BYTES });
  bytesOf(doc.locked_private_key.ct, 'locked_private_key.ct', { size: PRIVATE_KEY_BYTES });
  bytesOf(doc.locked_private_key.tag, 'locked_private_key.tag', { size: TAG_BYTES });
  if (!plainObject(doc.entries)) throw unreadable('entries is not an object');
  const names = Object.keys(doc.entries);
  if (names.length > MAX_ENTRIES) throw unreadable(`entries holds more than ${MAX_ENTRIES} keys`);
  names.forEach((entryName, index) => {
    const where = `entry ${index + 1}`;
    // A name that is not a valid key name may be a value, so it is never repeated.
    if (nameProblem(entryName)) throw unreadable(`${where} has an invalid key name`);
    const entry = doc.entries[entryName];
    exactFields(entry, ENTRY_FIELDS, where);
    x25519Public(entry.eph, `${where} eph`);
    bytesOf(entry.nonce, `${where} nonce`, { size: NONCE_BYTES });
    bytesOf(entry.ct, `${where} ct`, { min: 1, max: MAX_VALUE_BYTES });
    bytesOf(entry.tag, `${where} tag`, { size: TAG_BYTES });
    isoTime(entry.updated_at, `${where} updated_at`);
  });
  return doc;
}

// What the locked private key's encryption authenticates: the whole header.
function headerData(doc) {
  const { name, N, r, p, keylen, salt } = doc.kdf;
  return Buffer.from(JSON.stringify([doc.format, doc.id, name, N, r, p, keylen, salt, doc.public_key]), 'utf8');
}

function entryData(id, name) { return Buffer.from(JSON.stringify([FORMAT, id, name]), 'utf8'); }

function deriveKey(passphrase, kdf) {
  try {
    return crypto.scryptSync(Buffer.from(passphrase, 'utf8'), Buffer.from(kdf.salt, 'base64'), kdf.keylen, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: SCRYPT_MAXMEM });
  } catch {
    throw new BackupError('Toolkit could not unlock the backup: not enough free memory for its passphrase check. Close some apps and try again; nothing was changed.', 'out-of-memory');
  }
}

function encrypt(key, plain, aad) {
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { nonce: nonce.toString('base64'), ct: ct.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}

// Null when authentication fails.
function decrypt(key, sealed, aad) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.nonce, 'base64'), { authTagLength: TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(sealed.ct, 'base64')), decipher.final()]);
  } catch { return null; }
}

function entryKey(privateKey, publicKey, ephDer, recipientDer) {
  const shared = crypto.diffieHellman({ privateKey, publicKey });
  const key = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.concat([ephDer, recipientDer]), ENTRY_INFO, 32));
  shared.fill(0);
  return key;
}

function seal(doc, name, value, at) {
  const recipient = crypto.createPublicKey({ key: Buffer.from(doc.public_key, 'base64'), format: 'der', type: 'spki' });
  const eph = crypto.generateKeyPairSync('x25519');
  const ephDer = eph.publicKey.export({ type: 'spki', format: 'der' });
  const key = entryKey(eph.privateKey, recipient, ephDer, Buffer.from(doc.public_key, 'base64'));
  const sealed = encrypt(key, Buffer.from(value, 'utf8'), entryData(doc.id, name));
  key.fill(0);
  return { eph: ephDer.toString('base64'), ...sealed, updated_at: at };
}

function sortedEntries(entries) { return Object.fromEntries(Object.keys(entries).sort().map((name) => [name, entries[name]])); }

function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// The real home folder from the account, not from USERPROFILE or HOME, which a test may point elsewhere.
function accountHome() {
  try { return os.userInfo().homedir; } catch { return os.homedir(); }
}

function inside(child, parent, platform) {
  const relative = path.relative(parent, child);
  const same = platform === 'win32' ? relative.toLowerCase() : relative;
  return same === '' || (!same.startsWith('..') && !path.isAbsolute(same));
}

// The backup file and every change to it. One writer at a time (a lock file next to it); every write is
// atomic (a private temp file renamed into place), keeps the previous version as key-backup.prev.json and
// is read back. Nothing here deletes the backup or an entry, except drop() for the one delete path.
class EnvKeyBackup {
  #file; #now; #privateFile; #kdf; #environment; #home; #platform; #alive; #lockWaitMs;

  // privateFile(path) limits a file to the current user and returns false when it could not.
  constructor({
    file, now = () => new Date(), privateFile = () => true, kdf = KDF, environment = process.env, home = accountHome(), platform = process.platform, alive = processAlive, lockWaitMs = 30000,
  }) {
    this.#file = path.resolve(file);
    this.#now = now;
    this.#privateFile = privateFile;
    this.#kdf = Object.freeze({ ...kdf });
    this.#environment = environment;
    this.#home = home;
    this.#platform = platform;
    this.#alive = alive;
    this.#lockWaitMs = lockWaitMs;
  }

  get file() { return this.#file; }
  get prevFile() { return path.join(path.dirname(this.#file), PREV_FILE); }

  // Tests never touch the real backup: during a test run, any file under the account's own Toolkit folder is refused.
  #guard() {
    if (testRun(process.env, this.#environment) && inside(this.#file, path.join(this.#home, '.ai-agent-toolkit'), this.#platform)) {
      throw new BackupError('Toolkit env does not use your real key backup during a test run; tests give the backup their own folder.', 'test-run');
    }
  }

  exists() { this.#guard(); return fs.existsSync(this.#file); }

  // The parsed backup, or null when there is none. Throws BackupError ('unreadable') when it cannot be read.
  read(file = this.#file) {
    this.#guard();
    let bytes;
    try { bytes = fs.readFileSync(file); } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw unreadable('the file could not be opened');
    }
    return parseBackup(bytes, { minN: this.#kdf.N });
  }

  // { state: 'none' | 'unreadable' | 'present', reason, created_at, names, prevReadable }. Names only; never decrypts.
  inspect() {
    let doc;
    try { doc = this.read(); } catch (error) {
      if (error.code !== 'unreadable') throw error;
      let prevReadable = false;
      try { prevReadable = Boolean(this.read(this.prevFile)); } catch {}
      return { state: 'unreadable', reason: error.message, names: [], prevReadable };
    }
    if (!doc) return { state: 'none', names: [] };
    return { state: 'present', created_at: doc.created_at, names: Object.keys(doc.entries).sort() };
  }

  // A new backup sealing `values` (Map name -> value). Never replaces an existing one.
  create(passphrase, values) {
    const problem = passphraseProblem(passphrase);
    if (problem) throw new BackupError(`${problem}; nothing was written.`, 'weak-passphrase');
    return this.#withLock(() => {
      if (fs.existsSync(this.#file)) throw new BackupError('A key backup already exists, so nothing was written.', 'exists');
      const at = this.#now().toISOString();
      const pair = crypto.generateKeyPairSync('x25519');
      const doc = {
        format: FORMAT,
        id: crypto.randomBytes(16).toString('hex'),
        created_at: at,
        kdf: { name: 'scrypt', N: this.#kdf.N, r: this.#kdf.r, p: this.#kdf.p, keylen: this.#kdf.keylen, salt: crypto.randomBytes(SALT_BYTES).toString('base64') },
        public_key: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
      };
      const key = deriveKey(passphrase, doc.kdf);
      const secret = pair.privateKey.export({ type: 'pkcs8', format: 'der' });
      doc.locked_private_key = encrypt(key, secret, headerData(doc));
      key.fill(0);
      secret.fill(0);
      const entries = {};
      for (const [name, value] of values) entries[name] = seal(doc, name, value, at);
      doc.entries = sortedEntries(entries);
      this.#write(doc);
      return Object.keys(doc.entries);
    });
  }

  // Adds or replaces the entries for `values` (Map name -> value) with the public key alone. Never removes one.
  put(values) {
    if (!values.size) return [];
    return this.#withLock(() => {
      const doc = this.read();
      if (!doc) throw new BackupError('There is no key backup to add to.', 'missing');
      const at = this.#now().toISOString();
      for (const [name, value] of values) {
        if (nameProblem(name)) throw new BackupError('That is not a valid key name.', 'bad-name');
        doc.entries[name] = seal(doc, name, value, at);
      }
      if (Object.keys(doc.entries).length > MAX_ENTRIES) throw new BackupError(`The key backup holds at most ${MAX_ENTRIES} keys.`, 'too-many');
      doc.entries = sortedEntries(doc.entries);
      this.#write(doc);
      return [...values.keys()].sort();
    });
  }

  // Removes the entries for `names`. Called only by the edit-file save, for keys whose line was deleted,
  // after the store delete was read back.
  dropForEditSave(names) {
    if (!names.length) return [];
    return this.#withLock(() => {
      const doc = this.read();
      if (!doc) return [];
      const dropped = names.filter((name) => Object.hasOwn(doc.entries, name)).sort();
      if (!dropped.length) return [];
      for (const name of dropped) delete doc.entries[name];
      this.#write(doc);
      return dropped;
    });
  }

  // Opens the backup with the passphrase: { id, names, open(name) -> value }. open throws BackupError
  // ('damaged') for an entry that does not authenticate. A wrong passphrase changes nothing.
  unlock(passphrase) {
    const doc = this.read();
    if (!doc) throw new BackupError('There is no key backup.', 'missing');
    const key = deriveKey(String(passphrase ?? ''), doc.kdf);
    const secret = decrypt(key, doc.locked_private_key, headerData(doc));
    key.fill(0);
    if (!secret) throw new BackupError('That passphrase does not open this backup. Nothing was changed.', 'wrong-passphrase');
    const privateKey = crypto.createPrivateKey({ key: secret, format: 'der', type: 'pkcs8' });
    secret.fill(0);
    const recipientDer = Buffer.from(doc.public_key, 'base64');
    return {
      id: doc.id,
      names: Object.keys(doc.entries).sort(),
      open: (name) => {
        const entry = Object.hasOwn(doc.entries, name) ? doc.entries[name] : null;
        if (!entry) throw new BackupError(`${name} is not in the backup.`, 'damaged');
        const ephDer = Buffer.from(entry.eph, 'base64');
        const entryKeyBytes = entryKey(privateKey, crypto.createPublicKey({ key: ephDer, format: 'der', type: 'spki' }), ephDer, recipientDer);
        const plain = decrypt(entryKeyBytes, entry, entryData(doc.id, name));
        entryKeyBytes.fill(0);
        if (!plain) throw new BackupError(`The backup entry for ${name} is damaged.`, 'damaged');
        const value = plain.toString('utf8');
        plain.fill(0);
        return value;
      },
    };
  }

  // Moves the backup aside as key-backup.replaced-<time>.json (never deleted) and returns that path.
  moveAside() {
    this.#guard();
    return this.#withLock(() => {
      const target = path.join(path.dirname(this.#file), `key-backup.replaced-${this.#now().toISOString().replace(/[:.]/g, '-')}.json`);
      if (fs.existsSync(target)) throw new BackupError('A moved-aside backup with that time already exists; try again in a moment.', 'exists');
      fs.renameSync(this.#file, target);
      return target;
    });
  }

  // Puts a moved-aside file back when making its replacement failed.
  moveBack(from) {
    this.#guard();
    if (!fs.existsSync(this.#file) && fs.existsSync(from)) fs.renameSync(from, this.#file);
  }

  #withLock(work) {
    this.#guard();
    const directory = path.dirname(this.#file);
    fs.mkdirSync(directory, { recursive: true });
    const lock = path.join(directory, LOCK_FILE);
    const until = Date.now() + this.#lockWaitMs;
    let handle;
    for (;;) {
      try { handle = fs.openSync(lock, 'wx'); break; } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let holder = null;
        let age = 0;
        // The holder's own start time, on the same clock as Date.now(); the file time only when it has none.
        try { holder = JSON.parse(fs.readFileSync(lock, 'utf8')); } catch {}
        const started = Date.parse(holder?.started_at);
        try { age = Number.isFinite(started) ? Date.now() - started : Date.now() - fs.statSync(lock).mtimeMs; } catch {}
        if ((Number.isInteger(holder?.pid) && !this.#alive(holder.pid)) || age > LOCK_STALE_MS) { fs.rmSync(lock, { force: true }); continue; }
        if (Date.now() > until) throw new BackupError('Another toolkit env command is writing your key backup right now. Try again in a moment.', 'busy');
        sleepSync(50);
      }
    }
    fs.writeSync(handle, JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
    try { return work(); } finally { fs.closeSync(handle); fs.rmSync(lock, { force: true }); }
  }

  // Inside the lock: a private temp file renamed into place, the old version kept as .prev, then read back.
  #write(doc) {
    const text = `${JSON.stringify(doc, null, 2)}\n`;
    if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) throw new BackupError('The key backup would be larger than 1 MiB.', 'too-large');
    const directory = path.dirname(this.#file);
    const tag = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    const temp = path.join(directory, `.key-backup.${tag}.tmp`);
    const prevTemp = path.join(directory, `.key-backup.prev.${tag}.tmp`);
    try {
      fs.writeFileSync(temp, text, { mode: 0o600, flag: 'wx' });
      if (!this.#privateFile(temp)) throw new BackupError('Toolkit could not limit the key backup to your account, so it was not written.', 'write-failed');
      if (fs.existsSync(this.#file)) {
        fs.copyFileSync(this.#file, prevTemp);
        if (!this.#privateFile(prevTemp)) throw new BackupError('Toolkit could not limit the previous key backup to your account, so nothing was written.', 'write-failed');
        fs.renameSync(prevTemp, this.prevFile);
      }
      fs.renameSync(temp, this.#file);
    } finally {
      fs.rmSync(temp, { force: true });
      fs.rmSync(prevTemp, { force: true });
    }
    let back = '';
    try { back = fs.readFileSync(this.#file, 'utf8'); } catch {}
    if (back !== text) throw new BackupError('The key backup did not read back as written.', 'write-failed');
  }
}

// Reads a passphrase in the owner's own terminal: visible while typing (owner decision), then wiped from
// the window right after Enter. Refuses, before reading anything, in a shell a coding agent started or when
// either end is not a terminal; it never reads a pipe, a file, an argument or an environment variable.
class PassphraseReader {
  #input; #output; #environment;

  constructor({ input = process.stdin, output = process.stderr, environment = process.env } = {}) {
    this.#input = input;
    this.#output = output;
    this.#environment = environment;
  }

  // '' when this is the owner's own terminal, else why not.
  problem() {
    if (AGENT_SHELL_MARKERS.some((name) => Boolean(this.#environment[name]))) return 'agent';
    if (!this.#input.isTTY || !this.#output.isTTY) return 'not-a-terminal';
    return '';
  }

  // `before` lines are shown first and stay; the prompt line and what was typed are wiped after Enter.
  read(prompt, { before = [] } = {}) {
    if (this.problem()) return Promise.reject(new BackupError('A passphrase is read only in a PowerShell window you opened yourself, never through an agent, a pipe or a file.', 'not-owner-terminal'));
    for (const line of before) this.#output.write(`${line}\n`);
    return new Promise((resolve, reject) => {
      const rl = readline.createInterface({ input: this.#input, output: this.#output, terminal: true, historySize: 0 });
      let answered = false;
      let rows = 1;
      // Runs before readline's own key handler. At Enter readline moves to the end of the line, then to a
      // fresh row, so the rows used are readline's display rows at the end of the line, plus one. Readline
      // counts display width (wide characters take 2 columns), and text that exactly fills the window ends
      // on a fresh row.
      const measure = (_text, key) => {
        if (!key || (key.name !== 'return' && key.name !== 'enter')) return;
        const cursor = rl.cursor;
        rl.cursor = rl.line.length;
        rows = rl.getCursorPos().rows + 1;
        rl.cursor = cursor;
      };
      this.#input.prependListener('keypress', measure);
      rl.on('SIGINT', () => { rl.close(); });
      rl.on('close', () => {
        this.#input.removeListener('keypress', measure);
        if (!answered) reject(new BackupError('Stopped; nothing was changed.', 'stopped'));
      });
      rl.question(prompt, (answer) => {
        answered = true;
        rl.close();
        // Up one row and clear it, for each row the prompt and the typed text took.
        this.#output.write(`${'\u001b[1A\u001b[2K'.repeat(rows)}\r`);
        this.#output.write('Passphrase received (wiped from the window).\n');
        resolve(answer);
      });
    });
  }
}

module.exports = Object.freeze({
  BACKUP_FILE,
  BackupError,
  EnvKeyBackup,
  FORMAT,
  KDF,
  MIN_PASSPHRASE,
  PREV_FILE,
  PassphraseReader,
  parseBackup,
  passphraseProblem,
});
