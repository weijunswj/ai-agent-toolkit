'use strict';

// Reads the end of a Claude Code session transcript (one JSON entry per line) for the hooks that
// need what the session did last: the model and effort it served on (the gate route check,
// toolkit-gate-route.cjs, and the agent hook's cost check) and whether a skill was loaded since
// the chat's context was last compacted (the agent hook). The transcript format is internal to
// Claude Code and changes between versions, so every reader here returns "not known" rather than
// a guess when an entry does not look as expected. Loads only node:fs and never writes.

const fs = require('node:fs');
const { readSlice } = require('./toolkit-transcript-head.cjs');

const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

const parse = line => { try { return JSON.parse(line); } catch { return null; } };

// { entries, complete } from the last `maxBytes` of `file`: the parsed entries, oldest first, and
// whether the slice reached the start of the file. null when the file cannot be read. `wholeLine` (bytes)
// also reads back to the start of the line the slice cuts, at most that far, and `maxBytes` more before
// it, so an entry longer than the slice (such as a message with a pasted image) is read whole with the
// entries before it; a line that starts further back stays unread.
function readTail(file, maxBytes, { wholeLine = 0 } = {}) {
  if (typeof file !== 'string' || !file) return null;
  let size;
  try { size = fs.statSync(file).size; } catch { return null; }
  let start = Math.max(0, size - maxBytes);
  if (start > 0 && wholeLine > 0) {
    let from;
    try { from = lineStart(file, start, wholeLine); } catch { return null; }
    if (from !== null) start = Math.max(0, from - maxBytes);
  }
  let text;
  try { text = readSlice(file, start, size - start); } catch { return null; }
  const lines = text.split('\n');
  // A slice that starts mid-file starts mid-line (or at one: a line before it is then dropped); that
  // partial line is never read.
  if (start > 0) lines.shift();
  return { entries: lines.map(parse).filter(entry => entry && typeof entry === 'object'), complete: start === 0 };
}

// The offset where the line holding byte `offset` of `file` starts, read back at most `limit` bytes, or null.
function lineStart(file, offset, limit) {
  const CHUNK = 1024 * 1024;
  const handle = fs.openSync(file, 'r');
  try {
    let end = offset;
    while (end > 0 && offset - end < limit) {
      const length = Math.min(CHUNK, end, limit - (offset - end));
      const buffer = Buffer.alloc(length);
      const read = fs.readSync(handle, buffer, 0, length, end - length);
      const at = buffer.subarray(0, read).lastIndexOf(0x0a);
      if (at >= 0) return end - length + at + 1;
      end -= length;
    }
    return end === 0 ? 0 : null;
  } finally { fs.closeSync(handle); }
}

// The entries of `file` whose line matches `wanted`, newest first, read a megabyte at a time so a reader that finds
// what it looks for stops there. It ends at the start of the file (it returns true), once `limit` bytes were read
// (false), or at `until`, on performance.now()'s clock (null: it ran out of time, after a megabyte at least). Throws
// where the file cannot be read. A line that is no whole entry (cut in half, say) is passed over, or gives `broken` where
// the reader passes one, whatever is left of it: every line is then read, since one cut early may hold the start of another
// row, and the two together look whole.
function* entriesBack(file, { wanted, limit, until = Infinity, broken = null }) {
  const CHUNK = 1024 * 1024;
  const handle = fs.openSync(file, 'r');
  try {
    let end = fs.fstatSync(handle).size;
    let left = limit;
    // The parts of the line whose start is not read yet, oldest first.
    let parts = [];
    const entryOf = line => {
      const text = line.toString('utf8').trim(), asked = wanted.test(text), entry = text && (asked || broken) ? parse(text) : null;
      if (entry && typeof entry === 'object') return asked ? entry : null;
      return text ? broken : null;
    };
    for (let first = true; end > 0 && left > 0; first = false) {
      if (!first && performance.now() >= until) return null;
      const length = Math.min(CHUNK, end, left);
      const buffer = Buffer.alloc(length);
      if (fs.readSync(handle, buffer, 0, length, end - length) !== length) throw new Error('the transcript changed while it was read');
      end -= length;
      left -= length;
      let to = length;
      for (let at = buffer.lastIndexOf(0x0a); at >= 0; at = at > 0 ? buffer.lastIndexOf(0x0a, at - 1) : -1) {
        const entry = entryOf(Buffer.concat([buffer.subarray(at + 1, to), ...parts]));
        parts = [];
        to = at;
        if (entry) yield entry;
      }
      parts.unshift(buffer.subarray(0, to));
    }
    if (end > 0) return false;
    const first = entryOf(Buffer.concat(parts));
    if (first) yield first;
    return true;
  } finally { fs.closeSync(handle); }
}

// { model, effort } the CLI wrote on the newest main-thread assistant entry; missing parts are null.
// `sidechain` reads a subagent's own transcript, whose entries are all sidechain entries.
function servedRoute(entries, { sidechain = false } = {}) {
  for (let index = (entries || []).length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type !== 'assistant' || (entry.isSidechain && !sidechain)) continue;
    const model = entry.message && entry.message.model;
    if (typeof model !== 'string' || !model || model.startsWith('<')) continue;
    return { model, effort: EFFORTS.includes(entry.effort) ? entry.effort : null };
  }
  return { model: null, effort: null };
}

// The model id the newest `model` attachment names (Claude Code writes one as a session or subagent
// starts, before its first reply), or null. A subagent's first launch runs before its first assistant
// entry reaches its transcript (seen on Claude Code 2.1.331, 3 Dec 2026), so this is all that names
// its model then.
function startedModel(entries) {
  for (let index = (entries || []).length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type !== 'attachment' || !entry.attachment || entry.attachment.type !== 'model') continue;
    const id = entry.attachment.identity && entry.attachment.identity.modelId;
    return typeof id === 'string' && id && !id.startsWith('<') ? id : null;
  }
  return null;
}

// The skill names a main-thread entry loads: a Skill tool call's `skill`, unless its answer in `entries` says that it failed, or
// a typed `/<skill>` command, which opens the app's own message.
function loadedSkills(entry, entries) {
  if (entry.isSidechain) return [];
  const content = entry.message && entry.message.content;
  if (entry.type === 'assistant' && Array.isArray(content)) {
    return content.filter(part => part && part.type === 'tool_use' && part.name === 'Skill' && part.input && typeof part.input.skill === 'string' && !entries.some(({ message }) => Array.isArray(message?.content) && message.content.some(each => each?.tool_use_id === part.id && each.is_error === true)))
      .map(part => part.input.skill.trim().replace(/^\//, ''));
  }
  if (entry.type !== 'user') return [];
  const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.filter(part => part && part.type === 'text').map(part => String(part.text)) : [];
  return texts.filter(text => /^\s*<command-/.test(text)).flatMap(text => [...text.matchAll(/<command-name>\/?([^<\s]+)<\/command-name>/g)].map(match => match[1]));
}

const isCompaction = entry => entry.type === 'system' && entry.subtype === 'compact_boundary';

// Whether `skill` (bare, or as `<plugin>:<skill>`) was loaded on the main thread after the last
// compaction boundary. A slice that did not reach the start of the file and found neither counts
// as not loaded.
function skillLoadedSinceCompaction(tail, skill) {
  if (!tail) return false;
  const wanted = name => name === skill || name.endsWith(`:${skill}`);
  for (let index = tail.entries.length - 1; index >= 0; index -= 1) {
    const entry = tail.entries[index];
    if (isCompaction(entry)) return false;
    if (loadedSkills(entry, tail.entries).some(wanted)) return true;
  }
  return false;
}

const LOG_BYTES = 4 * 1024 * 1024, BACKGROUND_MS = 60 * 60 * 1000;
// Whether the tool call `id`, sent at `at`, may still be running: false once its answer is in the log `file`, null where that cannot
// be read. An answer that never comes, as the app was closed or the log was cut, ends with the chat's next message: the
// app writes none while a call of the one before has no answer. A call in the background is answered at once, and a later
// notice names it at its end; with none it counts as over an hour after it was sent.
function callRuns(file, { id, at, background }, now) {
  const entries = readTail(file, LOG_BYTES)?.entries;
  if (!entries) return null;
  const having = (type, key) => entries.find(entry => Array.isArray(entry.message?.content) && entry.message.content.some(part => part?.type === type && part[key] === id));
  const answer = having('tool_result', 'tool_use_id'), call = having('tool_use', 'id');
  if (answer ? answer.toolUseResult?.backgroundTaskId : background) return now - Date.parse(at) < BACKGROUND_MS && !entries.some(entry => entry.type !== 'assistant' && JSON.stringify(entry).includes(`<tool-use-id>${id}</tool-use-id>`));
  return !answer && !entries.some(entry => entry.type === 'assistant' && !entry.isSidechain && entry.timestamp > (call?.timestamp ?? at) && entry.message?.id !== (call?.message?.id ?? null));
}

// Whether the log `file` holds an answer of the tool call `call` that proves that `branch` did not go out. No other answer proves anything, nor does
// none, nor one of a git that speaks another language. `unseen` is 'name' where only git's own no to that very name proves it, with nothing beside
// it that shows the name on GitHub, and 'call' where the call is one push or one new pull request, whose every no does that came before or in place
// of it: the call never ran (another check, the user, the app); git has no such name (remote.c), did not reach the host (remote-curl.c) or was
// turned down (transport.c); gh stopped before its request (create.go), found no host (cmd.go) or has GitHub's no to it (queries_pr.go).
const NEVER_RAN = /^(?:PreToolUse:\w+ hook error|The user doesn't want to proceed with this tool use|The server-side auto mode classifier gave no verdict)/;
const NOT_SENT = /^(?:error: src refspec .+ does not match any|fatal: unable to access '|ssh: Could not resolve host|\s*!\s*\[(?:remote )?rejected\]|error checking for existing pull request: |error connecting to |pull request create failed: GraphQL: .*\(createPullRequest\)\s*$)/m;
const MAY_BE_THERE = /hung up|\[new branch\]|[0-9a-f]{7,}\.{2,3}[0-9a-f]{7,}|\/pull\/\d|already exists|Something went wrong/;
function notSent(file, { call, branch, unseen }) {
  const part = readTail(file, LOG_BYTES)?.entries.flatMap(entry => entry.message?.content ?? []).find(each => each?.type === 'tool_result' && each.tool_use_id === call);
  const text = [part?.content].flat().map(each => each?.text ?? each).join('\n'), lines = text.split(/\r?\n/), rest = lines.filter(line => line !== `error: src refspec ${branch} does not match any`);
  if (unseen === 'call') return part?.is_error === true && (NEVER_RAN.test(text) || (NOT_SENT.test(text) && !MAY_BE_THERE.test(text)));
  return rest.length < lines.length && !rest.some(line => /up-to-date|\/pull\//.test(line) || line.includes(`-> ${branch}`) || line.includes(`/${branch}`));
}

module.exports = Object.freeze({ EFFORTS, callRuns, entriesBack, lineStart, notSent, readTail, servedRoute, startedModel, skillLoadedSinceCompaction });
