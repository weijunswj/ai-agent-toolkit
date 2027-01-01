'use strict';

// A controller's chat and its turn ends, for the tests of the turn-end owed check (toolkit-owed-check-turn-end.test.cjs,
// toolkit-owed-read-waits.test.cjs).

const hook = require('../../scripts/toolkit-owed-check-hook.cjs');
const { SESSION, NOW, HOUR, iso, fixture, finished } = require('./owed-check-fixture.cjs');

// One controller chat moved along a clock: the rows the host writes, and the turn ends between them.
class Chat {
  constructor(fx, at) { this.fx = fx; this.ms = at; fx.deps.nowMs = at; }
  static make(t, at = NOW) { const chat = new Chat(fixture(t).controller().writeTranscript().desktop(), at); return chat.net([]); }
  wait(ms) { this.ms += ms; this.fx.deps.nowMs = this.ms; return this; }
  row(row) { this.fx.rows.push({ sessionId: SESSION, timestamp: iso(this.ms), ...row }); this.fx.writeTranscript(); return this.wait(1000); }
  // A turn opening, the owner's own or the app's, as Claude Code writes it.
  open({ owner = true } = {}) {
    const index = this.fx.rows.length;
    return this.row({ type: 'user', turnPosition: { promptIndex: index, turnIndex: index }, ...(owner ? { origin: { kind: 'human' }, turnOrigin: 'human' } : { isMeta: true, turnOrigin: 'system' }), message: { role: 'user', content: 'x' } });
  }
  call(name, input = {}, { error = false, sidechain = false } = {}) {
    const id = `t${this.fx.rows.length}`;
    const side = sidechain ? { isSidechain: true } : {};
    this.row({ type: 'assistant', ...side, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    return this.row({ type: 'user', ...side, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...(error ? { is_error: true } : {}) }] } });
  }
  // The row the host writes when it ends a hook on its time limit (the shape of 16 Dec 2026).
  cutOff({ ms = 31146, event = 'Stop', timedOut = true } = {}) {
    return this.row({ type: 'attachment', attachment: { type: 'hook_cancelled', hookName: event, toolUseID: 'x', hookEvent: event, command: 'command hook 2', durationMs: ms, timedOut, timeoutMs: 30000 } });
  }
  stopped() { return this.row({ type: 'attachment', attachment: { type: 'hook_blocking_error', hookName: 'Stop', hookEvent: 'Stop', toolUseID: `stop-${this.fx.rows.length}` } }); }
  // A turn end; a stop leaves the host's own row.
  end(reply = '.', { after = false } = {}) {
    const result = this.fx.raw({ last_assistant_message: reply, stop_hook_active: after });
    this.wait(1000);
    if (result.output?.decision === 'block') this.stopped();
    return result;
  }
  after(reply) { return this.end(reply, { after: true }); }
  record(args) {
    const out = { code: 0, text: '' };
    const write = text => { out.text += text; };
    out.code = hook.waitMain(args, { ...this.fx.deps, env: { CLAUDE_CODE_SESSION_ID: SESSION }, stdout: { write }, stderr: { write } });
    return out;
  }
  net(entries) { this.fx.net(entries, [], { asOf: this.ms }); return this; }
  desktop(children) { this.fx.desktop({}, children); return this; }
  // `count` finished side sessions of this clock.
  sides(count) { return this.desktop(Array.from({ length: count }, () => this.side())); }
  side() { return finished({ lastTurnEdgeAt: this.ms - HOUR, latestUserFrameAt: this.ms - 2 * HOUR }); }
}

// The refs a stop gives its entries.
const refs = result => [...(result.output?.reason || '').matchAll(/\(ref ([0-9a-f]{6})\)$/gm)].map(match => match[1]);

const timedOut = () => { throw Object.assign(new Error('x'), { code: 'GH_FAILED', details: { timed_out: true } }); };
// Counts the requests a chat's live reads make, each answered by `answer`, or by the fake GitHub.
function counted(chat, answer = null) {
  const count = { calls: 0 };
  const real = chat.fx.github;
  chat.fx.deps.landingTransport = { request: (...args) => { count.calls += 1; return answer ? answer() : real.request(...args); } };
  return count;
}

module.exports = { Chat, counted, refs, timedOut };
