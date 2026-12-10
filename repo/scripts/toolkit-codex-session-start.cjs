#!/usr/bin/env node
'use strict';

const path = require('node:path');
const util = require('node:util');

const HOOK_ARGS = ['--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'];
const WARNING = 'Toolkit SessionStart skipped optional maintenance safely. Run `setup toolkit` in Codex to repair the installed hook.';
const MAX_CAPTURE_BYTES = 1024 * 1024;

class BridgeOutputCapture {
  #run; #writes=[]; #bytes=0; #overflow=false;
  #stdout; #stderr; #console={};
  constructor(run) {this.#run=run;this.#stdout=process.stdout.write;this.#stderr=process.stderr.write;}
  #append(stream,chunk,encoding) {
    const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(String(chunk),typeof encoding==='string'?encoding:'utf8');
    this.#bytes+=bytes.length;
    if(this.#bytes<=MAX_CAPTURE_BYTES)this.#writes.push({stream,bytes});else this.#overflow=true;
  }
  #writer(stream) {
    return (chunk,encoding,callback)=>{
      this.#append(stream,chunk,encoding);
      const done=typeof encoding==='function'?encoding:callback;if(typeof done==='function')done();return true;
    };
  }
  capture() {
    process.stdout.write=this.#writer('stdout');process.stderr.write=this.#writer('stderr');
    for(const [method,stream] of [['log','stdout'],['info','stdout'],['error','stderr'],['warn','stderr'],['debug','stderr']]) {
      this.#console[method]=console[method];console[method]=(...args)=>this.#append(stream,util.format(...args)+'\n','utf8');
    }
    try {
      const result=this.#run();if(this.#overflow)throw new Error('bridge output exceeded the safe capture limit');
      return {result,writes:this.#writes};
    }finally{
      process.stdout.write=this.#stdout;process.stderr.write=this.#stderr;
      for(const [method,original] of Object.entries(this.#console))console[method]=original;
    }
  }
}
function captureBridgeOutput(run) {return new BridgeOutputCapture(run).capture();}

function replayBridgeOutput(writes) {
  for (const write of writes) {
    const stream = write.stream === 'stdout' ? process.stdout : process.stderr;
    stream.write(write.bytes);
  }
}

// The hook input Codex pipes in; {} when there is none (a manual run at a terminal). Read only after
// the bridge has run, so the bridge still receives stdin untouched.
function readHookInput() {
  if (process.stdin.isTTY) return {};
  try {
    const parsed = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

// Records the run's session mark (so a later process that resumes the session cannot answer the
// governance question) and returns the session's lines: the local default-branch catch-up's line
// when it moved or could not move (toolkit-repo-catchup.cjs, from this start's fresh read), then
// one line stating this repository's governance state; nothing outside a repository.
// SessionStart cannot block. A failed catch-up only drops its line; a failed governance check gives
// one line naming the governed rules file inside a repository (toolkit-governance-unavailable.cjs),
// since the governed rules arrive only through it.
function sessionLines(input, dependencies) {
  try {
    const gate = dependencies.gate || require('./toolkit-governance-gate.cjs');
    let fresh = null;
    gate.startSession(input, { host: 'codex', onRefresh: read => { fresh = read; } });
    let caughtUp = null;
    try { caughtUp = (dependencies.catchUp || require('./toolkit-repo-catchup.cjs')).catchUp(fresh); } catch { caughtUp = null; }
    // Codex always sends the session's cwd; without one there is no repository to describe. The
    // catch-up line leads the governance text, or joins its held block when the setup is not complete.
    if (!(input && typeof input.cwd === 'string' && input.cwd)) return [caughtUp].filter(Boolean);
    let governance = null;
    try { governance = gate.sessionLine(input.cwd, { sessionId: gate.sessionIdOf(input), host: 'codex', localCopy: caughtUp }); } catch (error) { return [caughtUp, unavailableLine(input, error)].filter(Boolean); }
    return [governance || caughtUp, slowCiLine(input, dependencies)].filter(Boolean);
  } catch (error) { return [unavailableLine(input, error)].filter(Boolean); }
}

// The whole session-start output Codex is given, in characters: its default limit on one hook message is
// roughly 2,500 tokens, past which it keeps only a preview, so about 2,000 tokens of plain text stay whole.
const CODEX_TEXT_LIMIT = 8000;

// The "kept through compaction" block (toolkit-keep-this.cjs) for a session start that follows a
// compaction (source `compact`), in the room `printed` bytes leave, or ''. Codex's side: its own session
// id finds a gate record the controller wrote with that id (`gate-session --host codex-exec
// --host-session <the run's session id>`; a Codex app gate has no readable session id), and the
// controller part goes only to a chat the owner started: no Toolkit launcher marked it and the prompt it
// opened with declares no gate (openingGate). Any failure adds nothing.
function keptThroughCompaction(input, dependencies, printed) {
  if (!input || input.source !== 'compact') return '';
  try {
    const environment = dependencies.environment || process.env;
    const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');
    const keep = dependencies.keepThis || require('./toolkit-keep-this.cjs').KeepThis.local();
    return keep.text({ cwd: input.cwd, hostSession: typeof input.session_id === 'string' ? input.session_id : null, limit: CODEX_TEXT_LIMIT - printed,
      ownerStarted: () => !LAUNCHER_MARKERS.some(name => String(environment[name] || '').trim()) && openingGate(input.transcript_path) === null });
  } catch { return ''; }
}

// A part of a user message that Codex itself writes, never the person: the AGENTS.md text, or a fragment it
// wraps in its own tag (<environment_context>, <skill>, <user_shell_command>, <codex_internal_context ...>
// and the rest of openai/codex's contextual user fragments). Without it, an AGENTS.md quoting a brief made
// every owner chat in that folder a gate chat.
const HOST_CONTEXT = /^\s*(?:# AGENTS\.md instructions|<[a-z][a-z0-9_]*[\s>])/;

// Codex's create_thread delivery: a chat another chat opened with the `create_thread` tool (how a Codex
// controller starts a gate chat, HOST-CONTRACT) gets its prompt as a tool output, not a user message, with
// no call before it: name create_thread, namespace codex_app (Desktop) or codex_tui (CLI), the output
// exactly Codex's delegation text with &, < and > escaped (openai/codex codex-rs/tui/src/dynamic_tools.rs,
// delegated_prompt and parse_delegated_prompt). Any other tool output is not a delivery.
const DELEGATION = /^<codex_delegation>\n {2}<source_thread_id>[^<]*<\/source_thread_id>\n {2}<input>([^<]*)<\/input>\n<\/codex_delegation>$/;

// The prompt a create_thread delivery `item` holds, unescaped as Codex does, or null for any other item.
function createdThreadPrompt(item) {
  if (item.type !== 'function_call_output' || item.name !== 'create_thread' || !['codex_app', 'codex_tui'].includes(item.namespace)) return null;
  const match = typeof item.output === 'string' ? DELEGATION.exec(item.output) : null;
  return match ? match[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : null;
}

// The gate (G0, G1, G2 or DESIGN_CHALLENGE) the prompt a Codex chat opened with declares, or null. The
// failure it prevents: a Codex gate chat no one marked or recorded got the controller's lanes, owner steps
// and held landings after a compaction, since Codex gate launches set no launcher variable and a Codex app
// chat cannot read its own session id. Every gate brief opens with its Gate and Route lines, read as the
// gate route check reads a brief (toolkit-gate-brief.cjs: a Gate line naming no gate, or one with no
// Route line, declares nothing). Read from the hook input's transcript_path, Codex's session log: the
// opening prompt before the chat's first reply, tool call or reasoning, within the log's head
// (toolkit-transcript-head.cjs). The opening prompt is each user message, or, in a chat another chat
// opened with Codex's `create_thread` tool, the prompt it delivered (createdThreadPrompt). The host's own
// items declare nothing and end nothing: its tool list (`additional_tools`, which Codex Desktop writes
// first), its developer messages, and the context it puts in user messages (HOST_CONTEXT). A log that is
// missing, unreadable or holds no such prompt gives null, so the chat keeps the lists as before.
function openingGate(file) {
  if (typeof file !== 'string' || !file) return null;
  const { briefFields, declaredGate } = require('./toolkit-gate-brief.cjs');
  const declared = text => declaredGate(briefFields(text.split(/\r?\n/)));
  // 'end' for the item that ends the opening, the declared gate for a prompt that declares one, else null.
  const read = entry => {
    const item = entry.type === 'response_item' && entry.payload && typeof entry.payload === 'object' ? entry.payload : null;
    if (!item) return null;
    if (item.type === 'additional_tools') return null;
    const delegated = createdThreadPrompt(item);
    // A delegated prompt is the whole opening: one that declares no gate ends it.
    if (delegated !== null) return declared(delegated) || 'end';
    if (item.type !== 'message' || item.role === 'assistant') return 'end';
    if (item.role !== 'user' || !Array.isArray(item.content)) return null;
    return declared(item.content.filter(part => part && part.type === 'input_text' && typeof part.text === 'string' && !HOST_CONTEXT.test(part.text))
      .map(part => part.text).join('\n'));
  };
  const found = require('./toolkit-transcript-head.cjs').firstEntry(file, entry => read(entry) !== null);
  const gate = found ? read(found) : null;
  return gate === 'end' ? null : gate;
}

// The daily slow-CI line (toolkit-slow-ci.cjs), given once per new result, or null. Codex shows no
// hook message at turn end, so session start is the one place a Codex chat gets it. Never in a
// session a Toolkit launcher started.
function slowCiLine(input, dependencies) {
  try {
    const environment = dependencies.environment || process.env;
    const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');
    if (LAUNCHER_MARKERS.some(name => String(environment[name] || '').trim())) return null;
    const slowCi = require('./toolkit-slow-ci.cjs');
    const record = dependencies.slowCi || new slowCi.SlowCiRecord({ environment });
    return slowCi.sessionStartLine(record.note(input.cwd));
  } catch { return null; }
}

function unavailableLine(input, error) {
  try { return require('./toolkit-governance-unavailable.cjs').sessionStartLine(input && input.cwd, error); } catch { return ''; }
}

function main(argv = process.argv.slice(2), dependencies = {}) {
  // SessionStart is the only canonical Codex hook event.
  // The bytes printed to stdout so far, which share Codex's limit with the lines below.
  let printed = 0;
  try {
    if (JSON.stringify(argv) !== JSON.stringify(HOOK_ARGS)) throw new Error('unexpected hook arguments');
    const pluginRoot = path.resolve(__dirname, '..', '..');
    process.env.PLUGIN_ROOT = pluginRoot;
    const captured = captureBridgeOutput(() => {
      const bridge = dependencies.bridge || require('./toolkit-local-bridge.cjs');
      return bridge.run(HOOK_ARGS);
    });
    const result = captured.result;
    if (!result || result.status !== 0) throw new Error('bridge returned a non-zero status');
    replayBridgeOutput(captured.writes);
    printed = captured.writes.filter(write => write.stream === 'stdout').reduce((sum, write) => sum + write.bytes.length, 0);
  } catch {
    console.log(WARNING);
    printed = Buffer.byteLength(`${WARNING}\n`, 'utf8');
  }
  let input = {};
  try { input = dependencies.input || (dependencies.readInput ? dependencies.readInput() : {}); } catch { input = {}; }
  const lines = sessionLines(input, dependencies);
  // After a compaction, in every chat, the facts this computer's records keep for it, in the room left.
  const kept = keptThroughCompaction(input, dependencies, printed + lines.reduce((sum, line) => sum + Buffer.byteLength(`${line}\n`, 'utf8'), 0) + 1);
  for (const line of [...lines, kept].filter(Boolean)) console.log(line);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2), { readInput: readHookInput });

module.exports = { CODEX_TEXT_LIMIT, HOOK_ARGS, MAX_CAPTURE_BYTES, WARNING, main };
