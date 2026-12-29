'use strict';

// A bare letter goes to the one question that is open (#1808 row 369, December 2026): a governance table that asked
// nothing, or a step of turning governance on once it is on, holds it back no more, and a line that only says how to
// reply is no choice. Through the real setup command, prompt check, turn-end check and prompt hook.
//
// `right` is the answer, written before the run; `main` is what main gave before this change (0d65b0e), where it differs.
// To run the file on another checkout: OWNER_STEPS_ROOT=<its folder>.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.OWNER_STEPS_ROOT || path.join(__dirname, '..', '..');
const HERE = !process.env.OWNER_STEPS_ROOT;
const { controller } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));
const governed = require(path.join(ROOT, 'repo/tests/support/governance-summary-fixture.cjs'));
const { BankTickets } = require(path.join(ROOT, 'repo/scripts/toolkit-governance-bank.cjs'));
const gate = require(path.join(ROOT, 'repo/scripts/toolkit-governance-gate.cjs'));
const governance = require(path.join(ROOT, 'repo/scripts/toolkit-governance-state.cjs'));

const BOARD = 'Should I build the board that way?', FORMATS = ['Your format plus three', 'Your format only'];
const asks = (question = BOARD, { number = 1, label = `Question Q${number}: `, options = FORMATS, inside = '', tail = '', below = '' } = {}) => [
  `${number}. **${label}${question}${inside}**${tail}`, ...(below ? [`   ${below}`] : []), ...options.map((option, index) => `   - **${'ABC'[index]}.** ${option}: it is ${index ? 'shorter' : 'clear'}.`)].join('\n');
const HOW = ' Reply `Q1 A` to confirm.';
// What the prompt hook makes of a reply: the question it goes to, none, or one that was shown with other choices.
const readAs = said => (/last shown with other choices/.test(said) ? 'changed' : /letter answers it\. (Q\d+)/.exec(said)?.[1] ?? (/names no question/.test(said) ? 'none' : said.slice(0, 200)));
// A controller's chat whose list holds the board question, after the replies `turns`; `text` is the owner's message.
const answers = (...turns) => t => { const fx = controller(t); fx.end(`**Needs you:**\n${asks()}`); for (const turn of turns) if (typeof turn === 'function') turn(fx); else fx.end(turn); return readAs(fx.prompt('A')); };
const board = more => `**Needs you:**\n${asks(BOARD, more)}`;

// Toolkit's own governance table or question in a real governed repository, shown by the real command, then the owner's "A"
// `minutes` later: what the prompt check makes of it goes to the hook of the chat above.
const quiet = async ctx => { assert.equal((await governed.run(ctx, ['setup'])).code, 0); };
const drifted = t => { const ctx = governed.governedSince(t); ctx.github = governed.fakeGitHub(ctx); return ctx; };
const kept = (ctx, more, at = Date.now()) => {
  const epochs = new gate.SessionEpochs({ registryOptions: ctx.registryOptions }), state = governance.governanceState(ctx.repo, ctx.registryOptions);
  assert.ok(new BankTickets({ registryOptions: ctx.registryOptions, now: () => new Date(at) }).shown(governed.SESSION, { epoch: governed.epochOf(ctx), repositoryMark: epochs.repository(state.repository_id), repositoryId: state.repository_id, root: ctx.repo, bankReference: 'ABCD-EFGH-JKMN-PQRS', ...more }));
};
const noteFile = ctx => path.join(path.dirname(ctx.registryOptions.registryPath), require(path.join(ROOT, 'repo/scripts/toolkit-governance-bank.cjs')).TICKETS_BASENAME);
function heard(ctx, { minutes = 0, stateReader = null, text = 'A' } = {}) {
  return new gate.PromptHold({ registryOptions: ctx.registryOptions, environment: {}, stateReader, now: () => new Date(Date.now() + minutes * 60000) }).decide({ cwd: ctx.repo, prompt: text, sessionId: governed.SESSION });
}
const beside = (make, steps, { turns = [], ...reply } = {}) => async t => {
  const ctx = make(t);
  for (const step of steps) await step(ctx);
  const { context: said = '', over } = heard(ctx, reply);
  assert.ok(said, 'the governance check has a line of its own');
  const fx = controller(t);
  for (const turn of [`**Needs you:**\n${asks()}`, ...turns]) fx.end(turn);
  return readAs(fx.prompt('A', { governance: said, over }));
};
// The same, for the line a compaction gives: whether a question of Toolkit's still waits.
const compacted = (make, steps) => async t => {
  const ctx = make(t);
  for (const step of steps) await step(ctx);
  return gate.waitingQuestionLine({ session_id: governed.SESSION, cwd: ctx.repo }, { registryOptions: ctx.registryOptions }) ? 'waits' : 'nothing';
};
const stateAs = value => ctx => ({ stateReader: () => ({ ...governance.governanceState(ctx.repo, ctx.registryOptions), ...value }) });
const STEP = { overWhen: 'enabled' };
const step = (more = STEP) => ctx => kept(ctx, more);
const inState = (value, more) => async t => { const ctx = governed.healthy(t); kept(ctx, STEP); const { context: said, over } = heard(ctx, stateAs(value)(ctx)); const fx = controller(t); fx.end(board()); if (more) fx.end(more); return readAs(fx.prompt('A', { governance: said, over })); };

test('red-first (row 369 a): a governance table that asked nothing holds back no letter, at once and hours later', async t => {
  assert.equal(await beside(governed.healthy, [quiet])(t), 'Q1');
  assert.equal(await beside(governed.healthy, [quiet], { minutes: 45 })(t), 'Q1');
  // The real case: an earlier message took the ticket, and the table's half hour is long past.
  assert.equal(await beside(governed.healthy, [quiet, ctx => { heard(ctx, { text: 'carry on with the docs' }); }], { minutes: 14 * 60 })(t), 'Q1');
  assert.equal(await beside(governed.healthy, [step()])(t), 'Q1', 'a step of turning governance on, once it is on');
});

test('red-first (row 369 b): a line that only says how to reply is no choice of the question', t => {
  for (const more of [{ tail: HOW }, { tail: ' Reply A to confirm.' }, { tail: ' Please answer `Q1 A` or `Q1 B`' }, { inside: HOW }, { below: 'Reply `Q1 A` to confirm.' }]) assert.equal(answers(board(more))(t), 'Q1', JSON.stringify(more));
});

test('red-first (row 369 c): the morning as it was: one question on the newest list, an old table, and "A"', async t => {
  assert.equal(await beside(governed.healthy, [quiet], { minutes: 14 * 60, turns: [board({ tail: HOW })] })(t), 'Q1');
});

test('row 369: setup marks what it shows: a step of turning governance on, a table that asks nothing, and no table that asks', { skip: !HERE }, async t => {
  const mark = ctx => governed.tickets(ctx).pendingFor(governed.SESSION, governed.epochOf(ctx)).over_when ?? 'asks';
  const [calm, asking] = [governed.healthy(t), drifted(t)];
  await quiet(calm);
  await quiet(asking);
  const fresh = require(path.join(ROOT, 'repo/tests/support/governance-setup-fixture.cjs'));
  const setup = fresh.fixture(t);
  new gate.SessionEpochs({ registryOptions: setup.registryOptions }).start(governed.SESSION, 'startup', governance.governanceState(setup.repo, setup.registryOptions).repository_id);
  await fresh.setupRun(setup, { environment: { TOOLKIT_HOST_SESSION: governed.SESSION }, discoveryGh: fresh.fakeGitHub().discoveryGh });
  assert.deepEqual([mark(calm), mark(asking), mark(setup)], ['shown', 'asks', 'enabled']);
});

const BREAKS = {
  'toolkit-governance-bank.cjs overNow: a table that asked nothing': [
    ['plain: the table asks to fix the settings', beside(drifted, [quiet]), 'none'],
    ['a second showing asks what the first did not', beside(drifted, [ctx => kept(ctx, { overWhen: 'shown' }), quiet]), 'none'],
    ['a second question of the owner\'s is open', beside(governed.healthy, [quiet], { turns: [`**Needs you:**\n${asks()}\n${asks('Do I buy the lamp?', { number: 2, label: '', options: ['Near', 'Far'] })}`] }), 'none'],
    ['its note cannot be read', beside(governed.healthy, [quiet, ctx => fs.writeFileSync(noteFile(ctx), '{')]), 'none'],
    ['a note an older Toolkit wrote says nothing of it', beside(governed.healthy, [step({})]), 'none'],
  ],
  'toolkit-governance-bank.cjs overNow: a step of turning governance on': [
    ['plain: governance is still off here', inState({ state: 'DISABLED' }), 'none'],
    ['nothing is decided yet', inState({ state: 'UNDECIDED' }), 'none'],
    ['another repository\'s step', inState({ repository_id: 'other' }), 'none'],
    ['the state cannot be read', inState({ state: 'UNAVAILABLE' }), 'none'],
    ['it is on, and a second question of the chat is open', inState({}, 'Which store, A. the old one or B. a new one?'), 'none'],
  ],
  'toolkit-governance-bank.cjs rearm: the mark stays for the same questions only': [
    ['plain: the next showing asks something else', beside(governed.healthy, [ctx => governed.tickets(ctx).rearm(governed.SESSION, { epoch: governed.epochOf(ctx), repository_id: governance.governanceState(ctx.repo, ctx.registryOptions).repository_id, bank_reference: 'ABCD-EFGH-JKMN-PQRS', over_when: 'shown' }, { bankReference: 'WXYZ-EFGH-JKMN-PQRS' })]), 'none'],
    ['whether an earlier yes still goes ahead is asked after a quiet table', beside(governed.healthy, [quiet, ctx => kept(ctx, { bankReference: 'still-0123456789' })]), 'none'],
    ['a table that asks stays one after an answer', beside(drifted, [quiet, ctx => governed.reply(ctx, 'xyz')]), 'none'],
    ['a value nobody knows is no mark', beside(governed.healthy, [step({ overWhen: 'later' })]), 'none'],
    ['right: a quiet table after a reply it could not read', beside(governed.healthy, [quiet, ctx => governed.reply(ctx, 'xyz')]), 'Q1', 'none'],
  ],
  'toolkit-governance-gate.cjs waitingQuestionLine: after a compaction': [
    ['plain: the table asks', compacted(drifted, [quiet]), 'waits'],
    ['a note with no mark', compacted(governed.healthy, [step({})]), 'waits'],
    ['a quiet table, then one that asks', compacted(drifted, [ctx => kept(ctx, { overWhen: 'shown' }), quiet]), 'waits'],
    ['a step of another repository', compacted(governed.healthy, [step({ ...STEP, repositoryId: 'other' })]), 'waits'],
    ['right: the table asked nothing', compacted(governed.healthy, [quiet]), 'nothing', 'waits'],
  ],
  'toolkit-owner-questions.cjs choicesPart: a line that only says how to reply': [
    ['plain: its letters are the choices', answers(`${board()}\n\nShall I send it? Reply A to confirm, or B to cancel.`), 'none'],
    ['a second question behind it', answers(`${board({ tail: HOW })}\n2. **Do I drop the old one?** Reply A to drop it, or B to keep it.`), 'none', 'changed'],
    ['the choices below it changed', answers(board({ tail: HOW, options: ['A page of its own', 'Your format only'] })), 'changed'],
    ['another letter means something else there', answers(board({ tail: `${HOW} Reply B to cancel.` })), 'changed'],
    ['a choice right after its letter', answers(`${board()}\n\nWhere do I put it? Reply A. Near or B. Far`), 'none'],
    ['the end of the chat cannot be read', answers(board({ tail: HOW }), fx => fs.writeFileSync(fx.transcript, '')), 'none', 'changed'],
  ],
  'toolkit-owner-questions.cjs sameAsk: the same question with how to reply behind it': [
    ['plain: other words under its label', answers(board().replace(BOARD, `Should I build the shed that way?${HOW}`)), 'none'],
    ['what follows is a choice, not how to reply', answers(board({ inside: ' Reply A to keep the lamp.' })), 'none'],
    ['the same words with other choices', answers(board({ inside: HOW, options: ['A page of its own', 'Your format only'] })), 'changed', 'none'],
    ['a second question in the bold text', answers(board({ inside: ' Or do I drop it? Reply `Q1 A` to confirm.' })), 'none'],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) {
  test(`break list, ${place}`, async t => {
    for (const [name, judge, right, main = right] of inputs) await t.test(name, async inner => assert.equal(await judge(inner), HERE ? right : main));
  });
}
