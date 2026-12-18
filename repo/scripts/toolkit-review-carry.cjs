'use strict';

// Scripted review carry: the few pull request classes the merge train finder lets board without a
// fresh G2 PASS at their head, each proved by an exact check instead of a reviewer. The failure it
// prevents: a fix that changes nothing a reviewer judged (a body line, a bot's timing numbers, a
// regenerated output) waiting hours for a full review queue. Anything outside a class's exact file
// list, or any doubt, falls back to the normal G2.
//
//   body-only        the newest verdict for the head is a FAIL whose `Carry: body-only uat=<state>`
//                    line says only the description failed; the head is the reviewed commit, and the
//                    body's UAT state is the one the reviewer named or stricter (OWNER_TEST_NEEDED).
//   shard-timings    a bot's refresh branch (toolkit/shard-timings-*) that changes only the shard
//                    manifest, and only its measured times and the files each named shard lists:
//                    every other key, every budget and every shard stay as they were. The rest
//                    shard runs any file no named shard lists, and CI's `--verify-ci` proves each
//                    file ran once, so moving files between shards changes only where a file runs.
//   generated-sync   only files a sync script writes (PROJECTED_OUTPUTS of the two syncs): whole
//                    projected files, or managed blocks with the hand-written rest unchanged, and
//                    only where the Validate workflow runs both syncs' `--check` (the Toolkit
//                    repository) and the sync code is this Toolkit's own, which proves the generated
//                    text matches its sources.
//
// The finder still asks for green required checks, an accepted `UAT:` line and no
// footer or other personal data in the title or body (attribution rules on). A RISKY member keeps
// the owner's merge card: the finder never fills the owner's OK.
//
// Wording-only docs: a pull request whose every file is a LIGHT `.md` file may take one G2 at high
// instead of the reviewer pin's effort (wordingOnly); the finder accepts that stamp only then.

const fs = require('node:fs');
const path = require('node:path');
const { findBlocks } = require('./toolkit-managed-block.cjs');
const riskTier = require('./toolkit-risk-tier.cjs');
const shards = require('./ci-test-shards.cjs');
const instructionSync = require('./sync-agent-instruction-shims.cjs');
const docContractSync = require('./sync-repo-doc-contract.cjs');
const { detectPrText } = require('../../skills/secure-ci-cd/scripts/personal-data-guard.cjs');

// The carry line and its reader live with the verdict reader, which the programme sweep also loads.
const { CARRY, carryFloor } = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const SHARD_BRANCH = 'toolkit/shard-timings-';
const OUTPUTS = Object.freeze(new Map([...instructionSync.PROJECTED_OUTPUTS, ...docContractSync.PROJECTED_OUTPUTS].map(entry => [entry.path, entry.blocks])));
const { WORDING_EFFORT } = require('./toolkit-gate-route.cjs');
// Where CI proves the generated text: the Validate workflow running each sync's `--check`.
const SYNC_WORKFLOW = '.github/workflows/validate.yml';
const SYNC_SCRIPTS = Object.freeze(['repo/scripts/sync-repo-doc-contract.cjs', 'repo/scripts/sync-agent-instruction-shims.cjs']);
// The code that decides which files the syncs write and check. OUTPUTS is this Toolkit's list, so CI at a
// commit proves it only when this code there is this Toolkit's own: a sync there that stopped writing a
// listed file would let a hand edit of it pass every check.
const SYNC_CODE = Object.freeze([...SYNC_SCRIPTS, 'repo/scripts/toolkit-managed-block.cjs']);
const plainText = text => String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
let ownSyncCode = null;
const ownSync = file => (ownSyncCode ??= new Map(SYNC_CODE.map(name => [name, plainText(fs.readFileSync(path.join(__dirname, '..', '..', name), 'utf8'))]))).get(file);


// Whether a fixed body's UAT state keeps the reviewer's: the same state, or OWNER_TEST_NEEDED, the
// strictest. Anything else (NOT_REQUIRED or PASSED in place of a needed test) needs a G2.
function uatKept(floor, state) {
  return state === floor || state === 'OWNER_TEST_NEEDED';
}

// Why the title or body carries text the personal-data guard reports (a footer, session link,
// attribution marker or home path), or null.
function textProblem(title, body) {
  const rules = [...new Set([...detectPrText(String(title || ''), true), ...detectPrText(String(body || ''), true)].map(finding => finding.rule))];
  return rules.length ? `its title or body has text the personal-data guard reports (${rules.join(', ')})` : null;
}

// A shard manifest with the parts a refresh may change taken out: measured times, and the files
// each named shard lists (a refresh's rebalance moves files between named shards and the rest shard).
function shardSkeleton(text) {
  const manifest = JSON.parse(text);
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('not an object');
  const copy = JSON.parse(JSON.stringify(manifest));
  delete copy.durations_seconds;
  for (const entry of Object.values(copy.systems || {})) {
    const list = Array.isArray(entry) ? entry : (entry && entry.shards) || [];
    for (const shard of list) if (shard && Array.isArray(shard.files)) shard.files = [];
  }
  return JSON.stringify(copy);
}

// Why a pull request is not a shard-timing refresh the finder can carry, or null. `read(ref, path)`
// gives a file's text at a commit, or null.
function shardRefreshProblem(pull, files, read, base) {
  const login = pull.user && pull.user.login;
  if (!(pull.user && pull.user.type === 'Bot' && /\[bot\]$/.test(String(login)))) return 'not opened by a bot account';
  if (!String(pull.head && pull.head.ref).startsWith(SHARD_BRANCH)) return `not on a ${SHARD_BRANCH}* branch`;
  const own = pull.base && pull.base.repo && pull.head && pull.head.repo && pull.head.repo.full_name === pull.base.repo.full_name;
  if (!own) return 'its branch is not in this repository';
  if (files.length !== 1 || files[0] !== shards.MANIFEST_REL) return `it changes more than the shard manifest (${files.join(', ')})`;
  const before = read(base, files[0]);
  const after = read(pull.head.sha, files[0]);
  if (before === null || after === null) return 'the shard manifest is missing at the merge base or the head';
  try {
    if (shardSkeleton(before) !== shardSkeleton(after)) return 'it changes more than measured times and which shard runs which file';
  } catch (error) {
    return `the shard manifest does not read as JSON (${error.message})`;
  }
  return null;
}

// The text of a file with the named managed blocks taken out, or null when its markers are broken
// or a named block is missing.
function outsideBlocks(text, names) {
  const { blocks, errors } = findBlocks(String(text).replace(/\r\n/g, '\n'));
  if (errors.length) return null;
  if (!names.every(name => blocks.some(block => block.name === name))) return null;
  let rest = String(text).replace(/\r\n/g, '\n');
  for (const block of [...blocks].reverse()) if (names.includes(block.name)) rest = rest.slice(0, block.start) + rest.slice(block.end);
  return rest;
}

// Why CI at a commit does not prove the generated text, or null: each sync script and the Validate
// workflow line that runs its `--check` must be there, and the sync code must be this Toolkit's own (line
// endings and a byte-order mark aside).
function syncCheckProblem(read, ref) {
  const workflow = read(ref, SYNC_WORKFLOW);
  const lines = workflow === null ? [] : String(workflow).split(/\r?\n/).map(line => line.trim());
  const missing = SYNC_SCRIPTS.filter(script => read(ref, script) === null || !lines.includes(`node ${script} --check`));
  if (missing.length) return `CI here does not run ${missing.map(script => `${script} --check`).join(' and ')}, so nothing proves the generated text`;
  const changed = SYNC_CODE.filter(file => { const text = read(ref, file); return text === null || plainText(text) !== ownSync(file); });
  return changed.length ? `the sync code here is not this Toolkit's own (${changed.join(', ')}), so its checks may not cover the files this Toolkit lists as generated` : null;
}

// Why a pull request is not a generated-sync change the finder can carry, or null.
function generatedSyncProblem(pull, files, read, base) {
  if (!files.length) return 'it changes no file';
  const other = files.filter(file => !OUTPUTS.has(file));
  if (other.length) return `it changes files no sync writes (${other.join(', ')})`;
  const unproved = syncCheckProblem(read, base) || syncCheckProblem(read, pull.head.sha);
  if (unproved) return unproved;
  for (const file of files) {
    const names = OUTPUTS.get(file);
    if (names === null) continue; // the sync check compares the whole file
    const before = read(base, file);
    const after = read(pull.head.sha, file);
    if (before === null || after === null) return `${file} is missing at the merge base or the head`;
    const restBefore = outsideBlocks(before, names);
    const restAfter = outsideBlocks(after, names);
    if (restBefore === null || restAfter === null) return `${file} has broken or missing managed blocks`;
    if (restBefore !== restAfter) return `${file} changes outside its managed blocks`;
  }
  return null;
}

// A sync output's text as lines, with each named managed block (markers included) one placeholder line,
// so only the hand-written rest is compared; a whole projected file is one placeholder. Null when the
// file is no sync output, or its markers are broken or a named block is missing.
const PLACEHOLDER = '\u0000generated ';
function maskGenerated(file, text) {
  if (!OUTPUTS.has(file)) return null;
  const names = OUTPUTS.get(file);
  if (names === null) return [`${PLACEHOLDER}${file}`];
  const unix = String(text).replace(/\r\n/g, '\n');
  const { blocks, errors } = findBlocks(unix);
  if (errors.length || !names.every(name => blocks.some(block => block.name === name))) return null;
  let rest = unix;
  for (const block of [...blocks].reverse()) if (names.includes(block.name)) rest = `${rest.slice(0, block.start)}${PLACEHOLDER}${block.name}${rest.slice(block.end)}`;
  return rest.split('\n');
}

// The runs of lines that turn `from` into `to`, over `from`'s lines: [{ start, end, lines }], from a
// longest common subsequence after the common start and end are taken off. Null when the part that
// differs is too large to compare here. The table is one bit a pair of lines (which side to step over where
// they differ) beside two rows of lengths, so two edits far apart in the largest file here cost a few
// megabytes; MAX_LINE_PAIRS (about 14,000 lines against 14,000) only bounds the time.
const MAX_LINE_PAIRS = 200_000_000;
function lineHunks(from, to) {
  let head = 0;
  while (head < from.length && head < to.length && from[head] === to[head]) head += 1;
  let tail = 0;
  while (tail < from.length - head && tail < to.length - head && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail += 1;
  const numbers = new Map();
  const numbered = lines => Int32Array.from(lines, line => { if (!numbers.has(line)) numbers.set(line, numbers.size); return numbers.get(line); });
  const added = to.slice(head, to.length - tail);
  const a = numbered(from.slice(head, from.length - tail)), b = numbered(added);
  if (a.length * b.length > MAX_LINE_PAIRS) return null;
  const width = b.length;
  const overB = new Uint8Array(Math.ceil((a.length * width) / 8));
  let below = new Uint32Array(width + 1), row = new Uint32Array(width + 1);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = width - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) row[j] = below[j + 1] + 1;
      else if (row[j + 1] >= below[j]) { row[j] = row[j + 1]; overB[(i * width + j) >> 3] |= 1 << ((i * width + j) & 7); }
      else row[j] = below[j];
    }
    [below, row] = [row, below];
  }
  const stepB = (i, j) => (overB[(i * width + j) >> 3] >> ((i * width + j) & 7)) & 1;
  const hunks = [];
  let open = null;
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { open = null; i += 1; j += 1; continue; }
    if (!open) { open = { start: head + i, end: head + i, lines: [] }; hunks.push(open); }
    if (j < b.length && (i === a.length || stepB(i, j))) { open.lines.push(added[j]); j += 1; }
    else { i += 1; open.end = head + i; }
  }
  return hunks;
}

// What a line calls: each name right before a bracket (`log(`, `app.use(`), and each word that guards what
// follows it (`if (`), sorted.
const CALL = /(?<![\p{L}\p{N}_$#.])(?:(?:if|while|for|switch|catch|unless|until)(?= *\()|[\p{L}_$#][\p{L}\p{N}_$#]*(?:\??\.[\p{L}_$#][\p{L}\p{N}_$#]*)*(?=(?:\?\.)?\())/gu;
const callsOf = line => (line.match(CALL) || []).map(name => name.replaceAll('?.', '.')).sort().join('\n');

// Whether a hunk changes one line for mostly the same line: both call the same things, and at least half of the
// longer one's words are in both. Any other change that holds a line holds a new one, however many lines it
// replaces: `authorize(user);` in place of `log(user);` is a guard nobody read beside the other side's line.
function sameLineChanged(base, hunk) {
  if (hunk.lines.length !== 1 || hunk.end - hunk.start !== 1) return false;
  const lines = [base[hunk.start], hunk.lines[0]];
  if (callsOf(lines[0]) !== callsOf(lines[1])) return false;
  const [was, now] = lines.map(line => line.match(/[\p{L}\p{N}_]+/gu) || []);
  const left = [...was];
  const shared = now.filter(word => { const at = left.indexOf(word); if (at >= 0) left.splice(at, 1); return at >= 0; }).length;
  return shared > 0 && shared * 2 >= Math.max(was.length, now.length);
}

// Both sides' line changes against their merge base applied together, as git merges a file: lines, null
// when a change on one side overlaps or touches a different change on the other (a conflict), or undefined
// when a side is too large to compare. With `inPlace`, changes that only touch are applied too, each at its
// own place (the merge a conflict fix keeping both sides' lines as they were gives), when one of them only
// changes a line for mostly the same line, or when both only remove lines. Otherwise one side holds a new line
// right where the other changed the code it stands beside (a guard added, swapped in for another line, or removed, beside an
// effect the other side adds), so they stay a conflict: nobody wrote or reviewed the two together.
function mergeLines(base, ours, theirs, { inPlace = false } = {}) {
  const mine = lineHunks(base, ours), other = lineHunks(base, theirs);
  if (!mine || !other) return undefined;
  const same = (x, y) => x.start === y.start && x.end === y.end && x.lines.join('\n') === y.lines.join('\n');
  const apart = (x, y) => sameLineChanged(base, x) || sameLineChanged(base, y) || !(x.lines.length || y.lines.length);
  const meet = inPlace ? (x, y) => (x.start < y.end && y.start < x.end) || ((x.end === y.start || y.end === x.start) && !apart(x, y))
    : (x, y) => x.start <= y.end && y.start <= x.end;
  const hunks = [...mine];
  for (const y of other) {
    if (mine.some(x => same(x, y))) continue;
    if (mine.some(x => meet(x, y))) return null;
    hunks.push(y);
  }
  const merged = [];
  let at = 0;
  for (const hunk of hunks.sort((x, y) => x.start - y.start || x.end - y.end)) {
    merged.push(...base.slice(at, hunk.start), ...hunk.lines);
    at = hunk.end;
  }
  return [...merged, ...base.slice(at)];
}

// Whether every changed file is a `.md` file the risk-tier list makes LIGHT.
function wordingOnly(files, tiers) {
  return files.length > 0 && files.every(file => /\.md$/i.test(file) && riskTier.classify([{ path: file }], tiers).tier === 'LIGHT');
}

module.exports = Object.freeze({ CARRY, OUTPUTS, SHARD_BRANCH, WORDING_EFFORT, carryFloor, generatedSyncProblem, lineHunks, maskGenerated, mergeLines, outsideBlocks, shardRefreshProblem, syncCheckProblem, textProblem, uatKept, wordingOnly });
