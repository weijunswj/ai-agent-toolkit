'use strict';

// The `toolkit env` commands for the key backup (toolkit-env-backup.cjs holds the file and its crypto):
// backup setup, status, sync and reset, restore, and the part of every save that keeps the backup current.
// ToolkitEnv owns the store, the record and the terminal, and passes them in, so this module never
// requires toolkit-env.cjs. The one path that drops a backup entry stays in ToolkitEnv's edit-file save.
// setup, reset and restore ask for the passphrase, and only in a PowerShell window the owner opened.

const { BackupError, MIN_PASSPHRASE, passphraseProblem } = require('./toolkit-env-backup.cjs');
const { EnvStoreError, OUT_OF_TIME } = require('./toolkit-env-store.cjs');

// What the record says a name owes the backup: the value a save stored, or its leaving after a deleted line.
const OWED = Object.freeze({ VALUE: 'value', REMOVAL: 'removal' });

function listNames(names) { return names.length ? names.join(', ') : 'none'; }

class EnvBackupCommands {
  #backup; #store; #manifest; #paths; #askPassphrase; #askTerminal; #tty; #agentShell; #commandLine; #personCommand; #feederLines;

  // backup is the EnvKeyBackup (null: none on this computer). agentShell() says whether a coding agent
  // started this shell; commandLine(sub) and personCommand(sub) are the lines to show; feederLines()
  // the connected apps' lines.
  constructor({ backup, store, manifest, paths, askPassphrase, askTerminal, tty, agentShell, commandLine, personCommand, feederLines }) {
    this.#backup = backup;
    this.#store = store;
    this.#manifest = manifest;
    this.#paths = paths;
    this.#askPassphrase = askPassphrase;
    this.#askTerminal = askTerminal;
    this.#tty = tty;
    this.#agentShell = agentShell;
    this.#commandLine = commandLine;
    this.#personCommand = personCommand;
    this.#feederLines = feederLines;
  }

  // Runs the store change of one save. The names it may change are written in the record first, as owed to the
  // backup, and leave it only once the backup is right or there is none. So whatever stops a save half way, the
  // next save or sync finishes the backup, and backup status names what it lacks until then.
  owing({ saved = [], removed = [] }, change) {
    const owe = () => {
      if (!this.#backup || (!saved.length && !removed.length)) return;
      // A first save that fails makes no record, unless there is a backup to keep right.
      if (!this.#manifest.exists && !this.#backup.exists()) return;
      this.#manifest.update((record) => {
        for (const name of saved) record.backup_owed[name] = OWED.VALUE;
        for (const name of removed) record.backup_owed[name] = OWED.REMOVAL;
      });
    };
    owe();
    // Written again on a failure, since another command may have settled the names while this one was at work.
    try { return change(); } catch (error) {
      try { owe(); } catch { /* the first writing stands, and the change's own error is the one to tell */ }
      throw error;
    }
  }

  #notKept = (names) => `The store did not keep ${names}; check it with ${this.#commandLine('status')}.`;

  // Stores `values` (Map name -> value) and reads each back. `refused` words the error for names the store did not keep.
  #storeAll(values, refused) {
    this.#store.writeAll(values);
    const after = this.#store.readAll([...values.keys()]);
    const failed = [...values.keys()].filter((name) => after.get(name) !== values.get(name)).sort();
    if (failed.length) throw new BackupError(refused(failed.join(', ')), 'write-failed');
  }

  // The one way every save stores values: written, read back, noted in the record and sealed into the backup. With
  // `record: false` the caller notes them itself. Returns what keep does. With no values it still seals what is owed.
  save(values, { record = true, refused = this.#notKept } = {}) {
    return this.owing({ saved: [...values.keys()] }, () => {
      if (values.size) this.#storeAll(values, refused);
      if (values.size && record) this.#manifest.update((current, at) => this.#manifest.touch(current, [...values.keys()], at));
      return this.keep(values);
    });
  }

  #owed(kind) {
    const owed = this.#manifest.read().backup_owed;
    return Object.keys(owed).filter((name) => owed[name] === kind).sort();
  }

  // Names whose line was deleted and whose backup entry may still be there. Only the edit-file save drops one.
  owedRemovals() { return this.#owed(OWED.REMOVAL); }

  // The backup is right for these names now.
  settled(names) {
    const owed = this.#manifest.read().backup_owed;
    if (names.some((name) => Object.hasOwn(owed, name))) this.#manifest.update((record) => { for (const name of names) delete record.backup_owed[name]; });
  }

  // After a store write that read back: seals `values` (Map name -> value) with the public key, no
  // passphrase, and with them the stored value of every name an earlier save still owes. With no backup
  // there is nothing to keep. A failure never undoes the store write: { missed: [names], lines } names the
  // keys and why. Whether there is a backup is asked as the only writer, so a save made while backup setup
  // or reset makes one waits for it.
  keep(values) {
    const late = this.#backup ? this.#owed(OWED.VALUE).filter((name) => !values.has(name)) : [];
    const names = [...values.keys(), ...late].sort();
    if (!this.#backup || !names.length) return { missed: [], lines: [] };
    try {
      const added = this.#backup.asOnlyWriter(() => {
        if (!this.#backup.exists()) return [];
        const stored = this.#store.readAll(late);
        this.#backup.put(new Map([...stored, ...values]));
        return [...stored.keys()].sort();
      });
      this.settled(names);
      return { missed: [], lines: added.length ? [`Your key backup now also has what an earlier save stored: ${added.join(', ')}.`] : [] };
    } catch (error) {
      if (error instanceof EnvStoreError) throw error;
      return { missed: names, lines: [this.failure(`did not take ${names.join(', ')}`, error, error.code === OUT_OF_TIME ? `Run ${this.#commandLine('backup sync')} to add ${names.length === 1 ? 'it' : 'them'}.` : undefined)] };
    }
  }

  failure(what, error, next = `Check it with ${this.#commandLine('backup status')}.`) {
    const why = error instanceof BackupError ? error.message : `Toolkit hit an unexpected problem (${error?.name || 'Error'}).`;
    return `Your key backup ${what}. ${why} ${next}`;
  }

  // The names the backup holds, so a save never drops them from the key list: a Set (empty with no
  // backup), or null when the backup cannot be read, so no name without a stored value is dropped.
  heldNames() {
    if (!this.#backup) return new Set();
    try {
      const found = this.#backup.inspect();
      return found.state === 'unreadable' ? null : new Set(found.names);
    } catch { return null; }
  }

  // setup, reset and restore: no agent marker and a terminal on both ends, checked before anything is read.
  #ownerOnly(sub) {
    if (this.#agentShell()) {
      throw new BackupError(`toolkit env ${sub} only runs in a PowerShell window you opened yourself, because it asks for your backup passphrase. Open PowerShell and run: ${this.#personCommand(sub)}`, 'not-owner-terminal');
    }
    const tty = this.#tty();
    if (!tty.stdin || !tty.stdout) throw new BackupError(`${sub} needs a terminal you type into; it never reads a passphrase from a pipe, a file, an argument or an environment variable.`, 'not-owner-terminal');
    if (!this.#backup) throw new BackupError('There is no key backup on this computer.', 'missing');
  }

  #passphraseNotes() {
    return [
      'Use a PowerShell window you opened yourself, with no agent watching the screen. The passphrase shows while you type and is wiped from the window when you press Enter.',
      'Keep it in a password manager or on paper, not in an unsaved Notepad tab (Notepad brings unsaved tabs back). A few random words make a good passphrase.',
      'If you forget it, nobody can open this backup; backup reset then makes a new one from the keys stored now.',
    ];
  }

  // Asks for a new passphrase twice. Throws, with nothing written, when it is too short or the two differ.
  async #newPassphrase() {
    const first = await this.#askPassphrase(`New backup passphrase (at least ${MIN_PASSPHRASE} characters): `, { before: this.#passphraseNotes() });
    const problem = passphraseProblem(first);
    if (problem) throw new BackupError(`Not set up: ${problem}. Nothing was written.`, 'weak-passphrase');
    const second = await this.#askPassphrase('Type the same passphrase again: ');
    if (second !== first) throw new BackupError('The two passphrases differ, so nothing was written.', 'mismatch');
    return first;
  }

  // Opens what was just written with the typed passphrase and checks every value against `values`.
  #prove(passphrase, values) {
    const opened = this.#backup.unlock(passphrase);
    const wrong = [...values].filter(([name, value]) => opened.open(name) !== value).map(([name]) => name);
    if (wrong.length || opened.names.length !== values.size) throw new BackupError(`The new backup did not open back exactly${wrong.length ? ` for ${wrong.join(', ')}` : ''}. Run ${this.#commandLine('backup status')}.`, 'write-failed');
  }

  #unreadableLines(found) {
    return [
      `Key backup: ${found.reason}`,
      ...(found.prevReadable ? [`The previous version, ${this.#paths.show(this.#backup.prevFile)}, still reads; keep it.`] : []),
      `Start a new backup from the keys stored now, in a PowerShell window you opened yourself: ${this.#personCommand('backup reset')}`,
    ];
  }

  // The first backup: seals every stored key (the one-time copy of what is in Credential Manager now).
  async setup() {
    this.#ownerOnly('backup setup');
    if (this.#backup.exists()) throw new BackupError(`You already have a key backup. To start a new one (for example after forgetting its passphrase), run: ${this.#personCommand('backup reset')}`, 'exists');
    const passphrase = await this.#newPassphrase();
    const values = this.#backup.asOnlyWriter(() => {
      const read = this.#store.readAll(this.#store.list());
      this.#backup.create(passphrase, read);
      this.#prove(passphrase, read);
      return read;
    });
    this.settled(Object.keys(this.#manifest.read().backup_owed));
    const out = [`Backed up ${values.size} key${values.size === 1 ? '' : 's'}: ${listNames([...values.keys()].sort())}.`, `Backup file: ${this.#paths.show(this.#backup.file)}`];
    const record = this.#manifest.read();
    const unstored = Object.keys(record.names).filter((name) => record.names[name]?.placeholder !== true && !values.has(name)).sort();
    if (unstored.length) out.push(`Not in the backup, because no value is stored for them: ${unstored.join(', ')}.`);
    out.push('From now on every save keeps the backup current, with no passphrase. Values are never shown.');
    return { code: 0, out, err: [] };
  }

  // Names only, never decrypts: what the backup holds against what is stored.
  status() {
    if (!this.#backup) return { code: 0, out: ['Key backup: not available on this computer.'], err: [] };
    const found = this.#backup.inspect();
    if (found.state === 'none') return { code: 0, out: [`Key backup: none yet. Set one up in a PowerShell window you opened yourself: ${this.#personCommand('backup setup')}`], err: [] };
    if (found.state === 'unreadable') return { code: 0, out: this.#unreadableLines(found), err: [] };
    const stored = new Set(this.#store.list());
    const leaving = this.#leaving(found.names, stored);
    const missing = found.names.filter((name) => !stored.has(name) && !leaving.includes(name));
    const behind = [...stored].filter((name) => !found.names.includes(name)).sort();
    const older = this.#owed(OWED.VALUE).filter((name) => stored.has(name) && found.names.includes(name));
    const backend = this.#store.backend;
    const out = [`Key backup: ${this.#paths.show(this.#backup.file)}, made ${found.created_at}, ${found.names.length} key${found.names.length === 1 ? '' : 's'}.`];
    if (missing.length) out.push(`In your backup but missing from ${backend}: ${missing.join(', ')}. Restore them in a PowerShell window you opened yourself: ${this.#personCommand('restore')}`);
    if (behind.length) out.push(`In ${backend} but not in your backup: ${behind.join(', ')}. Run ${this.#commandLine('backup sync')} to add them.`);
    if (older.length) out.push(`Your backup may hold an older value, because a save stopped half way: ${older.join(', ')}. Run ${this.#commandLine('backup sync')} to put the stored one in.`);
    out.push(...this.#leavingLines(leaving));
    if (![missing, behind, older, leaving].some((names) => names.length)) out.push(`Your backup holds every key in ${backend}.`);
    out.push('Values are never shown.');
    return { code: 0, out, err: [] };
  }

  #leaving(held, stored) { return this.owedRemovals().filter((name) => held.includes(name) && !stored.has(name)); }

  #leavingLines(names) {
    return names.length ? [`You deleted ${names.join(', ')}, but your backup still holds ${names.length === 1 ? 'it' : 'them'}. ${names.length === 1 ? 'It leaves' : 'They leave'} the backup with the next save of your edit file.`] : [];
  }

  // Seals every stored key into the backup (adds and replaces, never removes). No passphrase.
  sync() {
    if (!this.#backup) throw new BackupError('There is no key backup on this computer.', 'missing');
    const found = this.#backup.inspect();
    if (found.state === 'none') throw new BackupError(`There is no key backup yet. Set one up in a PowerShell window you opened yourself: ${this.#personCommand('backup setup')}`, 'missing');
    if (found.state === 'unreadable') throw new BackupError(`${this.#unreadableLines(found).join(' ')} Nothing was written.`, 'unreadable');
    const values = this.#backup.asOnlyWriter(() => {
      const read = this.#store.readAll(this.#store.list());
      this.#backup.put(read);
      return read;
    });
    this.settled([...values.keys(), ...this.#owed(OWED.VALUE)]);
    const out = [`Sealed ${values.size} key${values.size === 1 ? '' : 's'} into your backup: ${listNames([...values.keys()].sort())}.`];
    const leaving = this.#leaving(found.names, values);
    out.push(...this.#leavingLines(leaving));
    const missing = found.names.filter((name) => !values.has(name) && !leaving.includes(name));
    if (missing.length) out.push(`Still missing from ${this.#store.backend} (kept in your backup): ${missing.join(', ')}. Restore them in a PowerShell window you opened yourself: ${this.#personCommand('restore')}`);
    return { code: 0, out, err: [] };
  }

  // Puts back every backup key missing from the store. Only adds: a stored value is never overwritten
  // (one that differs is named), nothing is deleted, and nothing is written until every entry it will
  // write has opened. A wrong passphrase changes nothing. Keys missing and none put back is a failure.
  async restore() {
    this.#ownerOnly('restore');
    const found = this.#backup.inspect();
    if (found.state === 'none') throw new BackupError(`You have no key backup, so there is nothing to restore. Set one up with: ${this.#personCommand('backup setup')}`, 'missing');
    if (found.state === 'unreadable') throw new BackupError(`${this.#unreadableLines(found).join(' ')} Nothing was changed.`, 'unreadable');
    if (!found.names.length) throw new BackupError('Your key backup holds no keys, so nothing was restored.', 'missing');
    const passphrase = await this.#askPassphrase('Backup passphrase: ', { before: [this.#passphraseNotes()[0]] });
    const opened = this.#backup.unlock(passphrase);
    const stored = new Set(this.#store.list());
    const good = new Map();
    const damaged = [];
    const differs = [];
    const current = this.#store.readAll(opened.names.filter((name) => stored.has(name)));
    for (const name of opened.names) {
      let value;
      try { value = opened.open(name); } catch { damaged.push(name); continue; }
      if (!stored.has(name)) good.set(name, value);
      else if (current.get(name) !== value) differs.push(name);
    }
    const out = [];
    const lost = damaged.filter((name) => !stored.has(name));
    const replaceable = damaged.filter((name) => stored.has(name));
    if (lost.length) out.push(`These backup entries are damaged and cannot be restored: ${lost.join(', ')}.`);
    if (replaceable.length) out.push(`These backup entries are damaged, but their keys are still in ${this.#store.backend}: ${replaceable.join(', ')}. Run ${this.#commandLine('backup sync')} to replace them.`);
    if (damaged.length) {
      const missingGood = [...good.keys()];
      if (missingGood.length && await this.#askTerminal(`write the ${missingGood.length} key${missingGood.length === 1 ? '' : 's'} that opened (${missingGood.join(', ')})`) !== true) {
        return { code: 1, out: [...out, 'Nothing was written.'], err: [] };
      }
    }
    // A key stored meanwhile is never overwritten.
    const now = new Set(this.#store.list());
    for (const name of [...good.keys()]) if (now.has(name)) good.delete(name);
    if (good.size) {
      this.#storeAll(good, this.#notKept);
      this.#manifest.update((record, at) => this.#manifest.touch(record, [...good.keys()], at));
      out.push(`restored: ${[...good.keys()].sort().join(', ')}`);
    } else if (lost.length) out.push('Nothing was restored.');
    else out.push(`Nothing to restore: every key in your backup is in ${this.#store.backend}.`);
    if (differs.length) out.push(`Kept the stored value, which differs from your backup: ${differs.sort().join(', ')}.`);
    const behind = [...now].filter((name) => !opened.names.includes(name)).sort();
    if (behind.length) out.push(`In ${this.#store.backend} but not in your backup: ${behind.join(', ')}. Run ${this.#commandLine('backup sync')} to add them.`);
    out.push(...this.#feederLines(), 'Values are never shown.');
    return { code: lost.length && !good.size ? 1 : 0, out, err: [] };
  }

  // A new backup with a new passphrase, for a forgotten one: seals what is stored now and moves the old
  // file aside (never deleted). When the old backup holds keys the store lacks, says so and needs an Enter.
  async reset() {
    this.#ownerOnly('backup reset');
    const found = this.#backup.inspect();
    if (found.state === 'none') throw new BackupError(`You have no key backup yet. Set one up with: ${this.#personCommand('backup setup')}`, 'missing');
    const out = [];
    if (found.state === 'unreadable') out.push(`${found.reason} It is moved aside, not deleted.`);
    const stored = this.#store.list();
    const onlyOld = found.names.filter((name) => !stored.includes(name));
    if (onlyOld.length) {
      out.push(`These keys are only in your old backup, not in ${this.#store.backend}: ${onlyOld.join(', ')}. The new backup will not hold them; the old file is kept, but needs its old passphrase.`);
      if (await this.#askTerminal(`make a new backup without ${onlyOld.length === 1 ? 'that key' : 'those keys'}`) !== true) return { code: 0, out: [...out, 'Nothing was changed.'], err: [] };
    }
    const passphrase = await this.#newPassphrase();
    const { values, aside } = this.#backup.asOnlyWriter(() => {
      const read = this.#store.readAll(this.#store.list());
      const old = this.#backup.moveAside();
      try { this.#backup.create(passphrase, read); } catch (error) {
        this.#backup.moveBack(old);
        throw error;
      }
      this.#prove(passphrase, read);
      return { values: read, aside: old };
    });
    this.settled(Object.keys(this.#manifest.read().backup_owed));
    out.push(`New backup made with ${values.size} key${values.size === 1 ? '' : 's'}: ${listNames([...values.keys()].sort())}.`, `Your old backup is kept at ${this.#paths.show(aside)}; delete it yourself once you no longer need it.`);
    return { code: 0, out, err: [] };
  }
}

module.exports = Object.freeze({ EnvBackupCommands });
