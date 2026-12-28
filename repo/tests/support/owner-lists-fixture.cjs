'use strict';

// A controller's chat for the tests of the lists of what waits on the owner (toolkit-owner-questions.test.cjs,
// toolkit-owner-steps.test.cjs): the turn-end check, its commands and the prompt hook over one temp home, checkout and
// transcript (owed-check-fixture.cjs).

const path = require('node:path');

const hook = require('../../scripts/toolkit-owed-check-hook.cjs');
const gate = require('../../scripts/toolkit-governance-gate.cjs');
const promptHook = require('../../scripts/toolkit-governance-hook.cjs');
const { OwnerQuestions } = require('../../scripts/toolkit-owner-questions.cjs');
const { SESSION, NOW, iso, fixture } = require('./owed-check-fixture.cjs');

// A controller's chat the owner started, with nothing else owed. Rows are written in the app's order: the agent's
// before the turn-end check, the owner's message only after the prompt hook ran (toolkit-message-sender.cjs).
function controller(t) {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  const says = rows => { fx.rows.push(...rows); fx.writeTranscript(); };
  return Object.assign(fx, {
    folder: OwnerQuestions.of(fx.repository, fx.deps).folder,
    file: name => path.join(fx.folder, name),
    // The agent's text, with the app's box before it when the turn has one; `end` also runs the turn-end check.
    says(reply, asked = null) { says([...(asked ? [asked] : []), { type: 'assistant', sessionId: SESSION, timestamp: iso(fx.deps.nowMs ?? NOW), message: { role: 'assistant', content: [{ type: 'text', text: reply }] } }]); },
    end(reply = '.', input = {}, asked = null) { fx.says(reply, asked); return fx.run({ last_assistant_message: reply, ...input }); },
    // `question` and `step`, as the controller runs them.
    question: (args, cwd) => fx.command(hook.questionMain, args, cwd),
    step: (args, cwd) => fx.command(hook.stepMain, args, cwd),
    command(main, args, cwd = fx.work) {
      const out = { code: 0, text: '' };
      const write = text => { out.text += text; };
      out.code = main(args, { ...fx.deps, cwd, stdout: { write }, stderr: { write } });
      return out;
    },
    list: () => fx.question(['list']).text,
    // A message to this chat. A `governance` ticket is what Toolkit's own question made of it first, `over` that it asks nothing now; `rowFirst` is
    // the rare order, the message's row written before the hook ran.
    prompt(text, { session = SESSION, governance = '', over = false, deadline, rowFirst = false } = {}) {
      const index = fx.rows.length;
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      const row = { type: 'user', sessionId: session, promptId: id, timestamp: iso(fx.deps.nowMs ?? NOW), turnPosition: { promptIndex: index, turnIndex: index }, origin: { kind: 'human' }, turnOrigin: 'human', message: { role: 'user', content: text } };
      if (rowFirst) says([row]);
      const stubGate = { ...gate, PromptHold: class { decide() { return { action: 'pass', ...(governance ? { context: governance, ...(over ? { over } : {}) } : {}) }; } }, sessionIdOf: () => session };
      const out = promptHook.respond('UserPromptSubmit', { cwd: fx.work, prompt: text, session_id: session, transcript_path: fx.transcript, hook_event_name: 'UserPromptSubmit', prompt_id: id },
        { gate: stubGate, mergeHold: { recordPromptNote: () => ({ count: 0, note: '' }) }, sessionRules: { given: () => null }, environment: {}, nowMs: NOW, deadline, home: fx.home, localAppData: fx.deps.localAppData, governanceState: fx.deps.governanceState });
      if (!rowFirst) says([row]);
      return out.hookSpecificOutput?.additionalContext || '';
    },
  });
}
// The owner's lines a turn end shows.
const shown = result => (result.output?.systemMessage || '').split('\n').filter(Boolean);

module.exports = Object.freeze({ controller, shown });
