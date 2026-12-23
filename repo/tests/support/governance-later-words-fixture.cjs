'use strict';

// What the tests of the one check in front of every governance write share (toolkit-governance-later-words.cjs): a
// repository with a settings fix to ask about, the agent sending an answer on, and how the one question reads.

const assert = require('node:assert/strict');
const path = require('node:path');

const protection = require(path.join(__dirname, '..', '..', 'scripts', 'toolkit-governance-protection.cjs'));
const gate = require(path.join(__dirname, '..', '..', 'scripts', 'toolkit-governance-gate.cjs'));
const { agentsLast, answers, fakeGitHub, governedSince, inChat, run, says, SESSION, SLUG } = require('./governance-summary-fixture.cjs');
const { removal, SESSION: REMOVING } = require('./governance-turn-off-fixture.cjs');

const QUESTION = /\*\*Question: Fix the drifted GitHub settings\?\*\*/;
const STILL = /^1\. \*\*Question: Still go ahead\?\*\*$/m;
const timedOut = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) });
const quoted = (first, then) => `You said ${first}, then: "${then}".`;

// A governed repository with a settings fix to ask about. `during` runs inside a protection read, and `busy` makes
// every one run out of time. `refuse` stops the write before GitHub has it (`gh` could not start), so the owner's yes still stands after it.
function repository(t, { refuse = false } = {}) {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const { protectionReader: read, protectionWriter: write } = ctx.cli;
  const load = { during: null, busy: false, refuse, tries: 0 };
  ctx.cli = { ...ctx.cli,
    protectionReader: slug => { load.during?.(); return load.busy ? protection.ghProtectionReader(slug, { spawn: timedOut }) : read(slug); },
    protectionWriter: (...args) => { load.tries += 1; return load.refuse ? { ok: false, reason: 'gh-unavailable', untouched: true } : write(...args); } };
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

// remove toolkit's plan for the same repository and computer. The function it gives is the owner's `message` there, put
// by the agent as `sent`; it gives what they are told. `tap` is their tap on a card in its place, and `meanwhile` what they
// say there, or do, before the agent's command runs.
function removeChat(t, ctx, names = [SLUG], { recorded = true, pointer = true, tap = false } = {}) {
  const home = path.resolve(path.dirname(ctx.registryOptions.registryPath), '..', '..');
  const r = removal(t, names.map(name => ({ repository: name, state: 'on' })), { home, transport: { canWrite: () => false }, rulesets: {} });
  assert.equal(r.main(['plan']), 0, r.errors.join('\n'));
  const code = r.code();
  return async (message, sent = message, meanwhile = null) => {
    const hold = new gate.PromptHold({ registryOptions: ctx.registryOptions, environment: {} });
    const context = tap ? hold.carded({ cwd: ctx.repo, sessionId: REMOVING, toolResponse: { answers: { 'Turn governance off first?': message } } }).context
      : pointer ? says(ctx, message, REMOVING, { recorded })
      : hold.decide({ cwd: ctx.repo, prompt: message, sessionId: REMOVING }).context;
    if (typeof meanwhile === 'function') meanwhile();
    else if (meanwhile) says(ctx, meanwhile, REMOVING);
    r.lines.length = 0;
    await r.main(['turn-off', '--confirm', code, '--answers', `${/--answers "([^:"]+): ANSWER"/.exec(context)[1]}: ${sent}`, '--ticket', /--ticket ([0-9a-f]{32})/.exec(context)[1]]);
    return r.lines.join('\n');
  };
}
// A repository whose settings fix the owner agreed to and Toolkit could not send, so that yes stands.
async function agreed(t) {
  const all = repository(t, { refuse: true });
  await run(all.ctx, ['setup']);
  assert.ok((await answers(all.ctx, '1A')).ticket);
  all.load.refuse = false;
  return all;
}

module.exports = { agreed, askedOnce, quoted, QUESTION, removeChat, repository, send, STILL, timedOut };
