'use strict';

// One process at a time: an exclusive lock file in a folder of its own, with an identity-safe recovery
// of a lock its owner left behind (a dead owner's lock is taken over at once, and so is one ten minutes old
// whose process number now belongs to another program; an owner that cannot be checked is respected until the
// lock is ten minutes old). The bridge's update lock, the Antigravity refresh lock and the governance read's
// refresh lock all use it. Moved here from the bridge so a
// session-start hook can take a lock without loading the bridge. A caller whose work has a known
// most it can take passes `overdueAfterMs`: a lock (or recovery record) older than that is taken
// over as if its owner had ended, without asking which program has its process number.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ProcessOwner, UNPROVED } = require('./toolkit-process-owner.cjs');

const LOCK_STALE_MS = 10 * 60 * 1000;

// What every lock, marker and record keeps about the run that wrote it.
function ownRecord() {
  return { created_at: new Date().toISOString(), pid: process.pid, process_started: owners.mark() };
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

// Waits between tries of a create or release Windows refuses, about 1.6 s in all.
const CREATE_WAITS_MS = [10, 20, 50, 100, 200, 400, 800];

// What Windows answers while another process has the file open or is still removing it; it ends by itself.
const sharingRefusal = error => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code);
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Create a file only when there is none: true, or false when there is one. While one process removes a file that
// another still has open, Windows keeps the name and refuses a create there (EPERM), although the file reads as
// gone; that ends by itself, so the create is tried again. Still refused after the waits, it is the plain refusal
// acquireLock gives (`refused`), never a bare system error. A caller that tries the lock again itself passes no
// `waits` (acquireLock's `createWaits`), so a refused create never takes it past its own time limit.
function createExclusive(filePath, record, waits = CREATE_WAITS_MS) {
  const body = `${JSON.stringify(record, null, 2)}\n`;
  for (let tries = 0; ; tries += 1) {
    try {
      fs.writeFileSync(filePath, body, { encoding: 'utf8', flag: 'wx' });
      return true;
    } catch (error) {
      if (error?.code === 'EEXIST') return false;
      if (!sharingRefusal(error)) throw error;
      if (tries === waits.length) {
        throw Object.assign(new Error(`Toolkit bridge lock file ${filePath} could not be created (${error.code}): Windows refuses it while another process is still removing the last one. Run this again in a moment; if it repeats, check that your account can write in that folder`), { refused: true });
      }
      pause(waits[tries]);
    }
  }
}

// Remove one lock file, trying again after each of `waits`. Windows also refuses to remove a file another program
// has open (a scanner reading a file just written, another session reading the marker); that ends by itself, so it
// is the same plain refusal (`refused`) a refused create is, which acquireLock's callers try again on, never a bare
// system error. Any other error, or one on another system, is thrown as it is.
function removeLockFile(filePath, waits = []) {
  for (let tries = 0; ; tries += 1) {
    try {
      fs.rmSync(filePath, { force: true });
      return;
    } catch (error) {
      if (!sharingRefusal(error)) throw error;
      if (tries === waits.length) {
        throw Object.assign(new Error(`Toolkit bridge lock file ${filePath} could not be removed (${error.code}): Windows refuses it while another program has it open. Run this again in a moment; if it repeats, check that your account can write in that folder`), { refused: true, cause: error });
      }
      pause(waits[tries]);
    }
  }
}

// Remove a reclaim record (tombstone) this run made for a generation it then could not remove, so the generation
// can be reclaimed again: only the record's maker removes it, while no one else may act on that generation.
// One Windows refuses too is kept in `unremovedRecords` and tried again on this run's next lock call and at its exit;
// one still there once this run has ended is taken over (holdRecord).
const unremovedRecords = new Set();
function dropOwnRecord(recordPath) {
  try {
    fs.rmSync(recordPath, { force: true });
    unremovedRecords.delete(recordPath);
  } catch {
    if (!unremovedRecords.size) process.once('exit', () => { for (const left of [...unremovedRecords]) dropOwnRecord(left); });
    unremovedRecords.add(recordPath);
  }
}

// The owner of a lock, marker or record (toolkit-process-owner.cjs; a time ahead of the clock is as old as it is
// ahead), never signalled for real: `dead` is proof
// that its program is gone, so it is recoverable even while fresh, and a held owner (heldBy) is respected however
// old. `indeterminate` and `unknown` prove nothing and fall back to the age rule.
const owners = new ProcessOwner();
function recordedOwner(record, age) {
  // A lock recording this process's own PID cannot belong to a concurrent
  // run of this single-threaded process; treat it as recoverable leftover.
  if (Number(record.pid) === process.pid) return 'dead';
  return owners.liveness(record, { ask: !(Math.abs(age) < LOCK_STALE_MS) });
}

// The words for an owner that must be respected, '' for any other.
function heldBy(owner, pid) {
  if (owner === 'alive') return `live process ${pid}`;
  return UNPROVED[owner] ? `process ${pid} (${UNPROVED[owner]})` : '';
}

// Age of the lock for the stale-age fallback. A malformed or partially
// written lock file (unreadable JSON, unparsable created_at) falls back to
// the file mtime so a mid-write lock from another process is not treated as
// instantly stale and recklessly removed.
function lockAgeMs(lockPath, lock) {
  const created = Date.parse(lock?.created_at || '');
  if (Number.isFinite(created)) return Date.now() - created;
  try {
    return Date.now() - fs.statSync(lockPath).mtimeMs;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const LOCK_RECOVERY_MARKER_SUFFIX = '.recovery';

// Decide whether an existing lock must be respected. A held owner
// is always respected regardless of age; a provably dead owner is
// recoverable immediately; unknown or indeterminate owners fall back to the
// age rule (created_at, or file mtime when the lock is unreadable).
function inspectLockForRecovery(lockPath, ownerOf) {
  let lock = {};
  try {
    lock = readJsonIfExists(lockPath) || {};
  } catch {
    // Malformed lock JSON: no owner can be determined; the mtime-based age
    // fallback decides freshness.
  }
  const owner = ownerOf(lockPath, lock);
  const holder = heldBy(owner, lock.pid);
  if (holder) return { respected: true, message: `Toolkit bridge lock at ${lockPath} is held by ${holder}` };
  if (owner !== 'dead') {
    const age = lockAgeMs(lockPath, lock);
    if (Number.isFinite(age) && age < LOCK_STALE_MS) {
      return { respected: true, message: `fresh Toolkit bridge lock exists at ${lockPath}` };
    }
  }
  return { respected: false, message: '' };
}

// Best-effort cleanup of long-spent claim tombstones (marker reclaim and
// displaced-evidence retirement tombstones). A generous age floor keeps
// cleanup far away from any live acquisition: a contender's
// inspect-to-claim window is one acquireLock call, and tombstones only need
// to outlive stale knowledge of a generation, not accumulate forever.
// Displaced-lock evidence files are deliberately never age-collected here:
// they are a persistent fail-closed acquisition barrier while their owner
// is alive or unverifiable, and are removed only through the identity-safe
// retirement protocol once the owner is provably dead.
const LOCK_ARTIFACT_GC_MS = 24 * 60 * 60 * 1000;
const RECOVERY_CLAIM_TOMBSTONE_PATTERN = /^update\.lock\.recovery\.claim-[0-9a-f]{16}$/;
const DISPLACED_RETIREMENT_TOMBSTONE_PATTERN = /^update\.lock\.displaced\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.retired-[0-9a-f]{16}$/;

function cleanupSpentLockArtifacts(hubRoot) {
  let entries = [];
  try {
    entries = fs.readdirSync(hubRoot);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!RECOVERY_CLAIM_TOMBSTONE_PATTERN.test(entry) && !DISPLACED_RETIREMENT_TOMBSTONE_PATTERN.test(entry)) continue;
    const fullPath = path.join(hubRoot, entry);
    try {
      const artifact = fs.lstatSync(fullPath);
      if (artifact.isFile() && Date.now() - artifact.mtimeMs > LOCK_ARTIFACT_GC_MS) {
        fs.rmSync(fullPath, { force: true });
      }
    } catch {
      // Best-effort only; a busy or vanished artifact is left alone.
    }
  }
}

// Displaced-lock evidence is a persistent acquisition barrier. A previous
// recovery that displaced a live owner's lock and could not restore it
// preserves that lock as update.lock.displaced.<token>; until the recorded
// owner is provably dead, no later acquisition may create a new main lock,
// because the displaced owner may still be running as a writer.
//
// Classification per evidence file:
// - live owner: blocked, and the evidence must never be deleted;
// - indeterminate owner (for example EPERM): fail closed, blocked;
// - unusable owner data: age fallback (fresh blocks, stale is retirable);
// - provably dead owner: retirable through the identity-safe protocol.
function inspectDisplacedEvidenceFile(fullPath, ownerOf, testHooks, phase) {
  let raw = null;
  try {
    raw = testHooks.readDisplacedEvidence
      ? testHooks.readDisplacedEvidence(fullPath, phase)
      : fs.readFileSync(fullPath, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return { gone: true };
    const code = error?.code || 'unknown I/O error';
    return {
      blocked: true,
      message: `Toolkit bridge acquisition blocked: displaced lock evidence at ${fullPath} is unreadable (${code}); failing closed because its owner state cannot be safely established`
    };
  }
  let displaced = {};
  try {
    displaced = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    // Malformed evidence: owner is unusable; the age fallback decides.
  }
  const owner = ownerOf(fullPath, displaced);
  const holder = heldBy(owner, displaced.pid);
  if (holder) {
    return {
      blocked: true,
      owner,
      pid: displaced.pid,
      raw,
      message: `Toolkit bridge acquisition blocked: displaced lock evidence at ${fullPath} belongs to ${holder}; a previous recovery could not restore it, and no new lock may be created while the displaced owner is alive`
    };
  }
  if (owner === 'indeterminate') {
    return {
      blocked: true,
      owner,
      pid: displaced.pid,
      raw,
      message: `Toolkit bridge acquisition blocked: displaced lock evidence at ${fullPath} records owner process ${displaced.pid} whose liveness cannot be verified; failing closed until the owner can be proved dead (verify the process before considering manual review of the evidence)`
    };
  }
  if (owner === 'unknown') {
    let age = Date.now() - Date.parse(displaced.created_at || '');
    if (!Number.isFinite(age)) {
      try {
        age = Date.now() - fs.statSync(fullPath).mtimeMs;
      } catch (error) {
        if (error && error.code === 'ENOENT') return { gone: true };
        const code = error?.code || 'unknown I/O error';
        return {
          blocked: true,
          owner,
          pid: displaced.pid,
          raw,
          message: `Toolkit bridge acquisition blocked: displaced lock evidence at ${fullPath} cannot be dated safely (${code}); failing closed because its owner state cannot be safely established`
        };
      }
    }
    if (age < LOCK_STALE_MS) {
      return {
        blocked: true,
        owner,
        pid: displaced.pid,
        raw,
        message: `Toolkit bridge acquisition blocked: fresh displaced lock evidence at ${fullPath} has no verifiable owner; failing closed`
      };
    }
  }
  return { blocked: false, owner, pid: displaced.pid, raw };
}

function inspectDisplacedEvidence(hubRoot, ownerOf, testHooks, phase) {
  let entries = [];
  try {
    entries = testHooks.listDisplacedEvidence
      ? testHooks.listDisplacedEvidence(hubRoot, phase)
      : fs.readdirSync(hubRoot);
  } catch (error) {
    const code = error?.code || 'unknown I/O error';
    return {
      blocked: true,
      retirable: [],
      message: `Toolkit bridge acquisition blocked: displaced lock evidence cannot be enumerated in ${hubRoot} (${code}); failing closed because absence of evidence cannot be established`
    };
  }
  const retirable = [];
  for (const entry of entries) {
    if (!/^update\.lock\.displaced\.[0-9a-f-]+$/i.test(entry)) continue;
    const fullPath = path.join(hubRoot, entry);
    const inspection = inspectDisplacedEvidenceFile(fullPath, ownerOf, testHooks, phase);
    if (inspection.gone) continue;
    if (inspection.blocked) return { blocked: true, retirable, message: inspection.message };
    retirable.push({ fullPath, raw: inspection.raw });
  }
  return { blocked: false, retirable };
}

// Retire dead-owner displaced evidence with the same atomic identity-safe
// discipline as marker reclaim: exclusively create a tombstone named after
// the hash of the exact inspected bytes (one winner per generation), then
// re-read and remove the evidence only when it is still that generation. A
// changed generation is left untouched and this contender yields.
function retireDisplacedEvidence(retirable, testHooks, hold) {
  for (const { fullPath, raw } of retirable) {
    if (testHooks.afterEvidenceInspect) testHooks.afterEvidenceInspect();
    const identity = lockGenerationIdentity(raw);
    const tombstonePath = hold(`${fullPath}.retired`, identity, { ...ownRecord(), retired_identity: identity });
    if (!tombstonePath) {
      return { retired: false, message: `Toolkit bridge displaced lock evidence at ${fullPath} is being retired by another process` };
    }
    let current = null;
    try {
      current = testHooks.readDisplacedEvidence
        ? testHooks.readDisplacedEvidence(fullPath, 'retirement-verification')
        : fs.readFileSync(fullPath, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') continue;
      const code = error?.code || 'unknown I/O error';
      // The generation is still there, so its record goes: a later try may retire it.
      dropOwnRecord(tombstonePath);
      return {
        retired: false,
        message: `Toolkit bridge displaced lock evidence at ${fullPath} became unreadable during retirement verification (${code}); failing closed without removing it`
      };
    }
    if (current !== raw) {
      return { retired: false, message: `Toolkit bridge displaced lock evidence at ${fullPath} changed while being retired` };
    }
    try {
      removeLockFile(fullPath);
    } catch (error) {
      dropOwnRecord(tombstonePath);
      throw error;
    }
  }
  return { retired: true };
}

function lockGenerationIdentity(rawBytes) {
  return crypto.createHash('sha256').update(rawBytes, 'utf8').digest('hex').slice(0, 16);
}

// Make the reclaim record (tombstone) for one generation, `<base>-<identity>`, exclusively, so one process wins it;
// returns the record this run now holds, or null when another process has it. A record left by a run that has ended
// without removing the generation (Windows refused both that removal and the record's own, for that run's whole
// life) is taken over, never removed: the taker exclusively makes the next record, `<base>-<hash of the ended
// record's exact bytes>`, so of two takers that read the same ended record exactly one wins, and the other finds the
// winner's record held by a live run. A taken over record that is in turn left by an ended run is taken over the same
// way. The winner goes ahead only while every ended record it walked is still the bytes it read: any of them can reach
// the cleanup age during the walk, and a live run can then make it again and go ahead under it. A walk that comes back
// to a record it has read (one whose bytes name itself) yields, so it always ends.
function holdRecord(base, identity, body, { create, ownerOf, testHooks }) {
  let recordPath = `${base}-${identity}`;
  const walked = [];
  const unchanged = ({ path: walkedPath, raw }) => {
    try { return fs.readFileSync(walkedPath, 'utf8') === raw; } catch { return false; /* gone: not the record this run read */ }
  };
  for (;;) {
    const ended = walked.at(-1);
    if (create(recordPath, ended ? { ...body, took_over: path.basename(ended.path) } : body)) {
      if (walked.every(unchanged)) return recordPath;
      dropOwnRecord(recordPath);
      return null;
    }
    if (walked.some(one => one.path === recordPath)) return null;
    const left = inspectOwnedFile(recordPath, ownerOf);
    if (!left.present || left.active) return null;
    if (testHooks.afterRecordInspect) testHooks.afterRecordInspect();
    walked.push({ path: recordPath, raw: left.raw });
    recordPath = `${base}-${lockGenerationIdentity(left.raw)}`;
  }
}

// Inspect the recovery marker, or a reclaim record, without mutating anything: `active` while its maker lives
// (or, when that cannot be checked, while it is under ten minutes old).
function inspectOwnedFile(markerPath, ownerOf) {
  let raw = null;
  try {
    raw = fs.readFileSync(markerPath, 'utf8');
  } catch {
    return { present: false };
  }
  let marker = {};
  try {
    marker = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    // Malformed marker content: liveness is unknown and the age fallback
    // (file mtime) decides below.
  }
  const owner = ownerOf(markerPath, marker);
  const holder = heldBy(owner, marker.pid);
  if (holder) return { present: true, active: true, raw, marker, message: `Toolkit bridge lock recovery at ${markerPath} is in progress by ${holder}` };
  if (owner !== 'dead') {
    const age = lockAgeMs(markerPath, marker);
    if (Number.isFinite(age) && age < LOCK_STALE_MS) {
      return { present: true, active: true, raw, marker, message: `fresh Toolkit bridge lock recovery marker exists at ${markerPath}` };
    }
  }
  return { present: true, active: false, raw, marker };
}

// Atomic recovery claim: only the process that exclusively created the
// recovery marker may displace a recoverable lock and write a replacement.
// The exclusive create is the atomic ownership primitive; the loser of the
// race never deletes anything.
//
// Reclaiming a marker left by a dead or stale recovery is itself atomic and
// identity-safe: the reclaimer must first exclusively create a tombstone
// whose name is derived from a hash of the exact marker bytes it inspected.
// Contenders that inspected the same marker generation compute the same
// tombstone path, so exactly one wins the exclusive create; once the
// generation is removed its tombstone is never deleted by the protocol (only
// aged out long after any contender's knowledge of that generation could
// survive), so a loser acting on stale knowledge can never reclaim that
// generation later. The winner then re-reads the marker under its tombstone
// and proceeds only when the bytes are still the inspected generation. A
// winner that cannot read or remove the generation (Windows refusing a file
// another program has open) removes its own tombstone (dropOwnRecord): the
// generation is still there, unchanged, so a later reclaim of it is as safe
// as the first, and a kept tombstone would hold it for a day.
function claimRecoveryMarker(markerPath, token, ownerOf, testHooks, create, hold) {
  const markerRecord = { ...ownRecord(), token };
  const tryCreateMarker = () => create(markerPath, markerRecord);

  if (tryCreateMarker()) return { claimed: true };

  const inspection = inspectOwnedFile(markerPath, ownerOf);
  if (!inspection.present) {
    // The marker vanished between the exclusive create and the read; one
    // bounded retry decides ownership without any deletion.
    if (tryCreateMarker()) return { claimed: true };
    return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} was re-created by another process` };
  }
  if (inspection.active) return { claimed: false, message: inspection.message };
  if (testHooks.afterMarkerInspect) testHooks.afterMarkerInspect();

  const identity = lockGenerationIdentity(inspection.raw);
  const tombstonePath = hold(`${markerPath}.claim`, identity, { ...ownRecord(), token, reclaimed_marker_identity: identity });
  if (!tombstonePath) {
    return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} was already reclaimed by another process` };
  }

  // Verify under the tombstone: only the inspected generation may be
  // removed. A different generation means another process already cycled
  // the marker; it is left untouched and this contender yields.
  let current = null;
  try {
    current = fs.readFileSync(markerPath, 'utf8');
  } catch (error) {
    // Marker gone: fall through to the exclusive create below. Any other failure (Windows refusing a file
    // another program has open) leaves the generation in place, so its record goes and a later try reclaims.
    if (error?.code !== 'ENOENT') {
      dropOwnRecord(tombstonePath);
      return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} could not be read while being reclaimed (${error?.code || 'unknown I/O error'})` };
    }
  }
  if (current !== null && current !== inspection.raw) {
    return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} changed while being reclaimed` };
  }
  if (current !== null) {
    try {
      removeLockFile(markerPath);
    } catch (error) {
      dropOwnRecord(tombstonePath);
      throw error;
    }
  }

  if (tryCreateMarker()) return { claimed: true };
  return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} was re-created by another process` };
}

// Never throws: it runs in takeLock's finally, where a throw would replace the result and lose a lock just taken.
// A marker Windows will not let go of stays, with this run's id: other runs wait while this one lives, and once it
// has ended (or on this run's own next take, where its own id reads as ended) the marker is reclaimed.
function releaseRecoveryMarker(markerPath, token) {
  let marker = null;
  try {
    marker = readJsonIfExists(markerPath);
  } catch {
    return;
  }
  if (!marker || marker.token !== token) return;
  try {
    fs.rmSync(markerPath, { force: true });
  } catch {
    // Left for a later reclaim, as above.
  }
}

// acquireLock protocol:
// 0. An initial displaced-evidence inspection may fail fast but never retires
//    evidence or authorizes creation. Every acquisition then owns the
//    recovery marker while it authoritatively re-inspects/retire evidence,
//    rechecks or recovers the main lock, and exclusively creates its lock.
//    This makes evidence validation and no-lock ownership commitment one
//    serialized protocol with no check-to-create gap.
// 1. No lock present: the recovery marker is still claimed before the
//    authoritative evidence inspection and exclusive main-lock creation.
// 2. Lock present and respected (live owner, or fresh with unknown owner):
//    hook runs skip, manual runs fail. Nothing is deleted.
// 3. Recoverable lock: claim the exclusive recovery marker (reclaiming a
//    dead or stale marker is atomic and identity-safe via a tombstone on
//    the inspected marker generation), re-inspect the lock under the marker
//    (a replacement written in the interim has a live owner and is
//    respected), displace the recoverable lock by rename and verify the
//    displaced file's owner is not alive before discarding it, then
//    exclusively create the replacement carrying a unique ownership token.
//    A displaced generation that cannot be proved safe to discard is never
//    renamed back over the main path: it remains evidence and this contender
//    yields without writing, eliminating destination-clobber races.
// A create Windows keeps refusing (createExclusive), or a lock file it will not let this run remove (removeLockFile), is a
// refusal like step 2's: hook runs skip (marked `refused`), manual runs fail.
// testHooks is a test-only seam for deterministic interleaving; production
// call sites never pass it.
function acquireLock(hubRoot, args, testHooks = {}) {
  try {
    return takeLock(hubRoot, args, testHooks);
  } catch (error) {
    if (!args.hook || !error?.refused) throw error;
    return { acquired: false, refused: true, lockPath: path.join(hubRoot, 'update.lock'), skipReason: error.message };
  }
}

function takeLock(hubRoot, args, testHooks) {
  fs.mkdirSync(hubRoot, { recursive: true });
  for (const left of [...unremovedRecords]) dropOwnRecord(left);
  cleanupSpentLockArtifacts(hubRoot);
  const lockPath = path.join(hubRoot, 'update.lock');
  const markerPath = `${lockPath}${LOCK_RECOVERY_MARKER_SUFFIX}`;
  const ownerOf = (filePath, record) => {
    const age = lockAgeMs(filePath, record);
    if (Number.isFinite(args.overdueAfterMs) && age >= args.overdueAfterMs) return 'dead';
    return testHooks.liveness ? testHooks.liveness(record.pid) : recordedOwner(record, age);
  };
  const token = crypto.randomUUID();

  const skipOrThrow = (message) => {
    // `unproved`: the words for an owner respected without proof that it still runs, for callers with words of their own.
    if (args.hook) return { acquired: false, lockPath, skipReason: message, unproved: Object.values(UNPROVED).find(words => message.includes(words)) };
    throw new Error(message);
  };

  const create = (filePath, record) => createExclusive(filePath, record, args.createWaits);
  const hold = (base, identity, body) => holdRecord(base, identity, body, { create, ownerOf, testHooks });
  const tryExclusiveCreate = () => create(lockPath, {
    ...ownRecord(),
    token,
    bridge_version: args.version || null,
    sync_source: args.syncSource
  });

  // The initial scan is fail-fast only. A contender may pause after this
  // scan while another recovery creates evidence, so no retirement or lock
  // creation is permitted until the same checks repeat under marker ownership.
  const initialEvidence = inspectDisplacedEvidence(hubRoot, ownerOf, testHooks, 'initial');
  if (initialEvidence.blocked) return skipOrThrow(initialEvidence.message);
  if (testHooks.afterInitialEvidenceInspect) testHooks.afterInitialEvidenceInspect();

  if (fs.existsSync(lockPath)) {
    const inspection = inspectLockForRecovery(lockPath, ownerOf);
    if (inspection.respected) return skipOrThrow(inspection.message);
    if (testHooks.afterInspect) testHooks.afterInspect();
  }

  const marker = claimRecoveryMarker(markerPath, token, ownerOf, testHooks, create, hold);
  if (!marker.claimed) return skipOrThrow(marker.message);

  try {
    if (testHooks.afterMarkerClaim) testHooks.afterMarkerClaim();
    // This is the authoritative barrier check. The marker remains owned
    // through retirement, main-lock recovery, and exclusive creation, so no
    // compliant recoverer can create evidence in a check-to-create gap.
    const evidence = inspectDisplacedEvidence(hubRoot, ownerOf, testHooks, 'under-marker');
    if (evidence.blocked) return skipOrThrow(evidence.message);
    if (evidence.retirable.length) {
      const retirement = retireDisplacedEvidence(evidence.retirable, testHooks, hold);
      if (!retirement.retired) return skipOrThrow(retirement.message);
    }

    if (fs.existsSync(lockPath)) {
      const recheck = inspectLockForRecovery(lockPath, ownerOf);
      if (recheck.respected) return skipOrThrow(recheck.message);
      if (testHooks.beforeDisplace) testHooks.beforeDisplace();
      // Displace by rename instead of deleting in place, then verify the
      // displaced file. A generation that cannot be proved safe to discard
      // remains at this unique evidence path and this contender yields.
      const displacedPath = `${lockPath}.displaced.${token}`;
      let displaced = false;
      try {
        fs.renameSync(lockPath, displacedPath);
        displaced = true;
      } catch {
        // The lock disappeared between the recheck and the rename; continue
        // to the exclusive create, which remains the final arbiter.
      }
      if (testHooks.afterDisplace) testHooks.afterDisplace();
      if (displaced) {
        const displacedInspection = inspectDisplacedEvidenceFile(displacedPath, ownerOf, testHooks, 'post-displacement');
        if (!displacedInspection.gone && displacedInspection.blocked) {
          if (testHooks.beforeRestorationCommit) testHooks.beforeRestorationCommit();
          if (displacedInspection.owner === 'alive') {
            return skipOrThrow(`Toolkit bridge lock recovery displaced a lock held by live process ${displacedInspection.pid}; no-clobber restoration is not guaranteed, so the displaced lock is preserved at ${displacedPath}; not acquiring`);
          }
          return skipOrThrow(`${displacedInspection.message}; no-clobber restoration is not guaranteed, so the displaced lock is preserved; not acquiring`);
        }
        // A refused removal leaves a dead owner's displaced copy, which a later take retires.
        if (!displacedInspection.gone) removeLockFile(displacedPath);
      }
    }
    if (tryExclusiveCreate()) return { acquired: true, lockPath, token, waits: args.createWaits };
    return skipOrThrow(`Toolkit bridge lock at ${lockPath} was created by another process`);
  } finally {
    releaseRecoveryMarker(markerPath, token);
  }
}

// Release only the exact lock this run created: the current lock file must
// still carry this run's ownership token. A lock replaced by another
// process is never deleted, even by the process that previously owned that
// path. The token check is stable because no other process may recover a
// lock whose recorded owner is alive, and this process is alive while
// releasing. A removal Windows refuses is tried again after the waits a take
// of this lock uses; still refused, it is reported in one plain line and not
// thrown, since the run's work is done: the lock keeps this run's id, and the
// next run takes it over once this one has ended.
function releaseLock(lock) {
  if (!lock?.acquired || !lock.lockPath) return;
  let current = null;
  try {
    current = readJsonIfExists(lock.lockPath);
  } catch {
    return;
  }
  if (!current || current.token !== lock.token) return;
  try {
    removeLockFile(lock.lockPath, lock.waits ?? CREATE_WAITS_MS);
  } catch (error) {
    if (!error?.refused) throw error;
    process.stderr.write(`Toolkit bridge lock file ${lock.lockPath} could not be removed (${error.cause.code}): Windows refuses it while another program has it open. It keeps this run's id, so the next run takes it over once this one has ended.\n`);
  }
}

module.exports = Object.freeze({ LOCK_STALE_MS, acquireLock, releaseLock, releaseRecoveryMarker });
