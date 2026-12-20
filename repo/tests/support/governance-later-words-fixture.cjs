'use strict';

// What the tests of the one check in front of every governance write share (toolkit-governance-later-words.cjs): a
// repository with a settings fix to ask about, the agent sending an answer on, and how the one question reads.

const assert = require('node:assert/strict');
const path = require('node:path');

const protection = require(path.join(__dirname, '..', '..', 'scripts', 'toolkit-governance-protection.cjs'));
const { agentsLast, fakeGitHub, governedSince, inChat, run, SESSION } = require('./governance-summary-fixture.cjs');

const QUESTION = /\*\*Question: Fix the drifted GitHub settings\?\*\*/;
const STILL = /^1\. \*\*Question: Still go ahead\?\*\*$/m;
const timedOut = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) });
const quoted = (first, then) => `You said ${first}, then: "${then}".`;

// A governed repository with a settings fix to ask about. `during` runs inside a protection read, and `busy` makes
// every one run out of time. `refuse` makes GitHub refuse the write, so the owner's yes still stands after it.
function repository(t, { refuse = false } = {}) {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const { protectionReader: read, protectionWriter: write } = ctx.cli;
  const load = { during: null, busy: false, refuse, tries: 0 };
  ctx.cli = { ...ctx.cli,
    protectionReader: slug => { load.during?.(); return load.busy ? protection.ghProtectionReader(slug, { spawn: timedOut }) : read(slug); },
    protectionWriter: (...args) => { load.tries += 1; return load.refuse ? { ok: false, reason: 'server-error' } : write(...args); } };
  return { ctx, github, load };
}
// The agent sends `answer` with the ticket the owner's message came with.
const send = (ctx, context, answer, session = SESSION) => run(inChat(ctx, session), ['setup', '--answers', `${/--answers "([^:"]+): ANSWER"/.exec(context)[1]}: ${answer}`, '--ticket', /--ticket ([0-9a-f]{32})/.exec(context)[1]]);
// Asked once, quoting both, with one Agents line.
function askedOnce(result, first, then) {
  assert.equal(result.out.split('**Question: Still go ahead?**').length - 1, 1, result.out);
  assert.ok(result.out.includes(quoted(first, then)), result.out);
  assert.doesNotMatch(result.out, QUESTION, 'never the whole table again');
  assert.equal(result.out.match(/^Agents: /gm).length, 1);
  agentsLast(result.out);
}

module.exports = { askedOnce, quoted, QUESTION, repository, send, STILL, timedOut };
