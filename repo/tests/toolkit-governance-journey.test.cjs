'use strict';

// Governance setup one step at a time (toolkit-governance-journey.cjs): each step shows
// "Step N of 7" with at most three lines, reads only its own answer, keeps it, and shows the next
// step only after it is done. Rows J1 to J13 and J35 to J37 of the setup closure matrix; steps 4
// and later are covered with their own slices.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const journey = require(path.join(scripts, 'toolkit-governance-journey.cjs'));
const finishing = require(path.join(scripts, 'toolkit-governance-finish.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const hostile = require('./support/hostile-inputs.cjs');
const { SLUG, STORE, SESSION, OWNER, fixture, fakeGitHub, run, merged, setupRun, appAnswer, appOnGitHub, ALL_PERMISSIONS } = require('./support/governance-setup-fixture.cjs');

const { STEP } = journey;
const repositoryId = ctx => governance.governanceState(ctx.repo, ctx.registryOptions).repository_id;
const kept = ctx => new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).answers(repositoryId(ctx));
const headings = text => [...text.matchAll(/^\*\*Step (\d) of 7: [^*]+\*\*$/gm)].map(match => Number(match[1]));

// A question in the owner's shape (toolkit-owner-format.cjs): the numbered bold question, then one
// nested bullet per choice with its bold letter and label and its reason.
const QUESTION_BLOCK = /^1\. \*\*Question: [^*\n]+\?\*\*(?:\n {3}- \*\*[A-C]\. [^*\n]+:\*\* [^\n]+)+$/;

// The text each step shows, cut at its Agents line and at the next step: its heading, at most one line
// on what it is, its question block (or what is running), at most one rule under it, and its done line
// once it is done. Each part but the question block is one line of at most two sentences.
function assertStep(text, number) {
  const owner = text.split('\nAgents:')[0].trim().split('\n').reduce((kept, line) => {
    if (/^ {3}- \*\*[A-C]\. /.test(line) && kept.length) kept[kept.length - 1] += `\n${line}`;
    else if (line !== '') kept.push(line);
    return kept;
  }, []);
  const at = owner.findIndex(line => line.startsWith(`**Step ${number} of 7: `));
  assert.ok(at !== -1, `step ${number} is shown:\n${text}`);
  const next = owner.findIndex((line, index) => index > at && /^\*\*Step \d of 7: /.test(line));
  const block = owner.slice(at, next === -1 ? undefined : next);
  assert.ok(block.length <= 5, `step ${number} has its heading and at most four parts:\n${block.join('\n')}`);
  for (const part of block.slice(1)) {
    if (part.startsWith('1. **Question: ')) assert.match(part, QUESTION_BLOCK);
    else assert.ok(!/^ /.test(part), `no plain indented line: ${part}`);
  }
  assert.deepEqual(journey.ownerTextProblems(text), [], 'no agent text, gh command, file list or second table');
}

// The reader table: every card step, each answer the owner may give, and what it reads as.
const READS = [
  // Step 1 (J1, J2, J3, J4).
  ['governance', 'yes', { value: 'yes' }], ['governance', 'Y', { value: 'yes' }], ['governance', '1A', { value: 'yes' }], ['governance', '1 a', { value: 'yes' }], ['governance', 'A.', { value: 'yes' }],
  ['governance', 'later', { value: 'later' }], ['governance', 'not now', { value: 'later' }], ['governance', '1B', { value: 'later' }],
  ['governance', 'no', { value: 'no' }], ['governance', 'C', { value: 'no' }],
  ['governance', '2A', /answers step 2, but this is step 1/], ['governance', '1A 2A', /not one of this step's answers/], ['governance', '2A 2A 3A', /not one of this step's answers/],
  ['governance', '3B', /answers step 3/], ['governance', 'ok', /not one of this step's answers/], ['governance', '1D', /not one of this step's answers/],
  ['governance', 'all recommended', /not one of this step's answers/], ['governance', 'yes, use it and yes', /not one of this step's answers/], ['governance', '', /empty/],
  // Step 2 (J7 to J10).
  ['store', 'use it', { value: 'use' }], ['store', '2A', { value: 'use' }], ['store', 'no store', { value: 'none' }], ['store', '2C', { value: 'none' }],
  ['store', `2B ${OWNER}/records`, { value: 'another', store: `${OWNER}/records` }], ['store', `${OWNER}/records`, { value: 'another', store: `${OWNER}/records` }],
  ['store', `another ${OWNER}/records`, { value: 'another', store: `${OWNER}/records` }], ['store', `Another ${OWNER}/records`, { value: 'another', store: `${OWNER}/records` }],
  ['store', '2B', /needs its name as owner\/name/], ['store', '2B not-a-repo', /not a repository name/], ['store', `2A ${OWNER}/records`, /not one of this step's answers/],
  ['store', 'yes', /not one of this step's answers/],
  // Each card numbers its one question 1, so its 1 is this card's own number (owner rerun 2 Dec 2026).
  ['store', '1A', { value: 'use' }], ['store', '1. A', { value: 'use' }], ['store', '1.c', { value: 'none' }], ['store', `1B ${OWNER}/records`, { value: 'another', store: `${OWNER}/records` }],
  ['store', '3A', /answers step 3, but this is step 2/], ['store', '0A', /not one of this step's answers/], ['store', '1..A', /not one of this step's answers/],
  ['store', '3. A', /"3\. A" answers step 3, but this is step 2\./], ['governance', '2. A', /"2\. A" answers step 2, but this is step 1\./], ['auto-merge', '5.b', /answers step 5, but this is step 3\./],
  // Step 3 (J12, J13).
  ['auto-merge', 'yes', { value: 'on' }], ['auto-merge', '3A', { value: 'on' }], ['auto-merge', '1A', { value: 'on' }], ['auto-merge', '1 b', { value: 'off' }], ['auto-merge', 'off', { value: 'off' }], ['auto-merge', 'B', { value: 'off' }],
  ['auto-merge', '3C', /not one of this step's answers/], ['auto-merge', '1C', /not one of this step's answers/], ['auto-merge', '2A', /answers step 2/], ['auto-merge', '4A', /answers step 4, but this is step 3/],
];

test('each step reads only its own answers: plain words, its letters, or a letter after its card\'s own number (J1 to J4, J7 to J13)', () => {
  for (const [key, said, expected] of READS) {
    if (expected instanceof RegExp) assert.throws(() => journey.parseStep(STEP[key], said), error => error instanceof journey.AnswerError && expected.test(error.message), `${key}: ${JSON.stringify(said)}`);
    else assert.deepEqual(journey.parseStep(STEP[key], said), expected, `${key}: ${JSON.stringify(said)}`);
  }
  // Governance already off: yes or no only.
  assert.deepEqual(journey.parseStep(STEP.governance, 'turn it back on', { disabled: true }), { value: 'yes' });
  assert.deepEqual(journey.parseStep(STEP.governance, '1B', { disabled: true }), { value: 'no' });
  assert.throws(() => journey.parseStep(STEP.governance, 'later', { disabled: true }), journey.AnswerError);
});

test('the readers refuse every hostile shape: look-alike letters, invisible characters, line breaks, overlong text', () => {
  const accepts = step => text => {
    try { journey.parseStep(step, text); return true; } catch (error) { if (error instanceof journey.AnswerError) return false; throw error; }
  };
  const list = hostile.cases(hostile.FAMILIES, ['text', 'shell']);
  // Each plain answer in every hostile shape: other line breaks, a byte order mark, an invisible or
  // unusual space, a look-alike letter, and text far too long to be one answer.
  const words = ['yes', '1A', 'use it', 'no store', 'later'];
  const shaped = words.flatMap(word => [
    ...hostile.variants(`${word}\nno`).map(item => ({ ...item, id: `${word}-${item.id}` })),
    { id: `${word}-zwsp`, text: `${word}${String.fromCodePoint(0x200b)}` },
    { id: `${word}-nbsp`, text: `${word}${String.fromCodePoint(0xa0)}x` },
  ]);
  const odd = [{ id: 'long', text: 'a'.repeat(201) }, { id: 'huge', text: 'A'.repeat(5000) }, { id: 'cyrillic-e', text: `y${String.fromCodePoint(0x435)}s` }];
  for (const step of [STEP.governance, STEP.store, STEP['auto-merge']]) hostile.expectDefaultDeny(assert, accepts(step), [...list, ...shaped, ...odd]);
});

test('each card shows "Step N of 7", one short line, its question in the owner\'s shape, and no agent text (J37)', () => {
  const facts = { slug: SLUG, store: { repository: STORE, folder: `state/${SLUG}/`, exists: false } };
  for (const step of [STEP.governance, STEP.store, STEP['auto-merge'], STEP['pull-request']]) {
    for (const variant of [facts, { ...facts, disabled: true }, { ...facts, publicRepo: true }]) {
      const lines = journey.cardLines(step, variant);
      const label = `${step.key} ${JSON.stringify(variant)}`;
      assert.equal(lines[0], `**Step ${step.number} of 7: ${step.title}**`);
      // Heading, at most one line on what it is and one rule that holds either way, the question block, then
      // the Next line on its own, last (INT-TK421-1738 point 8: a note there was read as the thing to do).
      const at = lines.findIndex(line => line.startsWith('1. **Question: '));
      assert.ok(at >= 1 && at <= 3, `${label}: the question comes after at most two lines`);
      assert.match(lines[at], QUESTION_BLOCK, label);
      const after = lines.slice(at + 1);
      assert.deepEqual(after, ['', `**Next: answer ${lines[at].split('\n').length === 3 ? 'A or B' : 'A, B or C'}.**`], label);
      for (const line of [...lines.slice(1, at), ...after]) assert.ok(!line.includes('\n') && (line.match(/[.!?](?=\s|$)/g) || []).length <= 2, `${label}: short line: ${line}`);
      // One bullet per choice, best first, the first marked recommended; the letters still read the same.
      const list = journey.choices(step.key, { disabled: Boolean(variant.disabled) && step.key === 'governance' });
      assert.deepEqual(lines[at].split('\n').slice(1), list.map((choice, index) => `   - **${'ABC'[index]}. ${choice.label}${index === 0 ? ' (recommended)' : ''}:** ${choice.reason}`), label);
      assert.deepEqual(journey.ownerTextProblems(lines.join('\n')), []);
      // Two sentences at most in every part and reason: the test-time rule, never a run-time refusal.
      assert.deepEqual(require(path.join(scripts, 'toolkit-owner-format.cjs')).ownerFormat.longLines(lines.join('\n')), [], label);
    }
  }
  // Step 3 as the owner asked for it: the On and Off lines are the reasons, and the rule that holds
  // either way is one short line above the question.
  assert.deepEqual(journey.cardLines(STEP['auto-merge'], facts), [
    '**Step 3 of 7: Auto-merge**',
    'Setup, hooks and CI changes always wait for you, and once setup is done you can name more that should.',
    '1. **Question: Turn on auto-merge for task pull requests, merge trains and Dependabot?**\n'
      + '   - **A. Yes (recommended):** a reviewed task pull request with green checks lands on its own in a merge train, a patch or minor Dependabot update merges once its checks pass, and you get a notice after.\n'
      + '   - **B. No:** each one waits for your approval.',
    '',
    '**Next: answer A or B.**',
  ]);
  assert.match(journey.cardLines(STEP.governance, facts)[2], /^1\. \*\*Question: Turn on GitHub governance for [^*]+\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* .+\n {3}- \*\*B\. Later:\*\* .+\n {3}- \*\*C\. No:\*\* .+$/);
  assert.ok(journey.cardLines(STEP.store, { ...facts, publicRepo: true }).includes('This repository is public: its programme file names the store, never its contents.'));
  // The check itself catches what the old setup printed.
  assert.ok(journey.ownerTextProblems('It holds: .github/a.yml, .github/b.yml, .github/c.yml.').length);
  assert.ok(journey.ownerTextProblems('Show the owner its external effects and current checks.').length);
  assert.ok(journey.ownerTextProblems('Run gh variable delete X.').length);
  assert.ok(journey.ownerTextProblems('| # | What | Description | x |\n| # | What | Description | y |').length);
  assert.deepEqual(journey.ownerTextProblems('Step text\nAgents: show the owner the lines above.'), [], 'the Agents line is not owner text');
});

test('the current step follows the answers kept; a session-start yes counts for step 1 (J6)', () => {
  assert.equal(journey.currentStep({}).key, 'governance');
  assert.equal(journey.currentStep({}, { agreed: true }).key, 'store');
  assert.equal(journey.currentStep({ governance: 'yes' }).key, 'store');
  assert.equal(journey.currentStep({ governance: 'yes' }, { storeAsked: false }).key, 'auto-merge');
  assert.equal(journey.currentStep({ governance: 'yes', store: { repository: STORE } }).key, 'auto-merge');
  assert.equal(journey.currentStep({ governance: 'yes', store: { repository: STORE }, task_auto_merge: 'off' }).key, 'pull-request');
});

test('the answers kept on this computer are read field by field; anything malformed is left out', t => {
  const ctx = fixture(t);
  const records = new journey.JourneyRecords({ registryOptions: ctx.registryOptions });
  assert.deepEqual(records.answers('repo-1'), {});
  records.keep('repo-1', { governance: 'yes' });
  records.keep('repo-1', { store: { repository: STORE, named: false } });
  assert.deepEqual(records.answers('repo-1'), { governance: 'yes', store: { repository: STORE, named: false, created: false } });
  records.keep('repo-1', { task_auto_merge: 'sometimes', store: { repository: 'not a repo' } });
  assert.deepEqual(records.answers('repo-1'), { governance: 'yes' });
  records.forget('repo-1');
  assert.deepEqual(records.answers('repo-1'), {});
});

test('in the owner\'s terminal: one step at a time, the store made at step 2, then one setup pull request (J1, J7, J12)', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const result = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.equal(result.code, 0, result.err + result.out);
  assert.deepEqual(headings(result.out), [1, 2, 3, 4], 'each step once, in order');
  const [one, two] = [result.out.split('**Step 2 of 7')[0], result.out.split('**Step 3 of 7')[0].split('**Step 2 of 7')[1]];
  assert.match(one, /^Done: yes\. It turns on when the setup pull request merges in step 4\.$/m);
  assert.match(two, /Question: Use toolkit-test-fixture\/TRANSPORT-fresh, folder state\/toolkit-test-fixture\/fresh\/ \(Toolkit creates it\), as the evidence store\?/);
  assert.match(result.out, /^Done: Toolkit created toolkit-test-fixture\/TRANSPORT-fresh\. It is private and this computer can write to it\.$/m);
  assert.match(result.out, /^Done: on\. It applies when the setup pull request merges\.$/m);
  for (const number of [1, 2, 3]) assertStep(result.out.split('\nDone: on.')[0], number);
  // I3: the store is made at step 2, the parent issue only after step 3.
  assert.deepEqual(github.calls, [['create', STORE], ['put', STORE, 'archives/README.md'], ['issue', SLUG, 'Programme: fresh']]);
  assert.equal(result.published.length, 1, 'one setup pull request');
  assert.deepEqual(result.published[0].binding.task_prs, { auto_merge: 'after-gates', merge_train: 'on' });
  assert.deepEqual(result.published[0].binding.dependency_updates, { auto_merge: 'patch-minor', github_actions: 'owner' }, 'step 3 yes covers Dependabot too');
  assert.equal(result.published[0].binding.store.repository, STORE);
});

test('"2A 2A 3A" and every other answer that does not fit step 1 is refused; nothing is written and step 1 is asked again (J4)', async t => {
  for (const said of ['2A 2A 3A', '2A', '1A 2A', '3B', 'ok', 'all recommended']) {
    const ctx = fixture(t);
    const github = fakeGitHub();
    const result = await run(ctx, ['setup'], github, { interactive: true, answers: [said, ''] });
    assert.match(result.out, /Nothing was written\. Reply again with one answer for this step\./, said);
    assert.deepEqual([github.calls, result.published, kept(ctx)], [[], [], {}], said);
    assert.deepEqual(headings(result.out), [1], said);
  }
});

test('later writes nothing; no store makes nothing and forgets the answers (J2, J10)', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const later = await run(ctx, ['setup'], github, { interactive: true, answers: ['later'] });
  assert.match(later.out, /^Later: nothing was written, and governance stays off\. Toolkit asks again next session\.$/m);
  assert.deepEqual([github.calls, later.published, kept(ctx)], [[], [], {}]);
  const none = await run(ctx, ['setup'], github, { interactive: true, answers: ['yes', 'no store'] });
  assert.match(none.out, /^No store: governance needs one, so it stays off\. Nothing was made, and Toolkit asks again next session\.$/m);
  assert.deepEqual([github.calls, none.published, kept(ctx)], [[], [], {}]);
});

test('no at step 1 keeps the no in this clone only: no pull request, store or parent issue (J3, L13)', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const no = await run(ctx, ['setup'], github, { interactive: true, answers: ['no'] });
  assert.equal(no.code, 0, no.err + no.out);
  assert.deepEqual([github.calls, no.published], [[], []]);
  assert.match(no.out, /^Governance stays off in this copy of the repository, and nothing was added to it\. Say toolkit governance any time to set it up\.$/m);
  assert.equal(governance.governanceState(ctx.repo, ctx.registryOptions).rule, 'L1');
  assert.deepEqual(kept(ctx), {});
});

test('another store that is public stops step 2 with its one fix; the answers so far stay (J9)', async t => {
  const ctx = fixture(t);
  const other = `${OWNER}/records`;
  const github = fakeGitHub({ repos: { [other]: { private: false, dirs: ['archives'] } } });
  const result = await run(ctx, ['setup'], github, { interactive: true, answers: ['yes', `2B ${other}`] });
  assert.equal(result.code, 2);
  assert.match(result.out, new RegExp(`^Stopped: ${other} was not used as the evidence store, because [^\\n]+\\.\\n\\n\\*\\*Next: name a private repository of yours that this computer can write to, or say use it\\.\\*\\*$`, 'm'));
  assert.deepEqual([github.calls, result.published], [[], []]);
  assert.deepEqual(kept(ctx), { governance: 'yes' }, 'step 1 is not asked again');
  const again = await run(ctx, ['setup'], github, { interactive: true, answers: [''] });
  assert.deepEqual(headings(again.out), [2], 'the next run starts at step 2 (J36)');
});

test('in chat: each reply comes with its own ticket and answers only the step shown; the next step is noted fresh (J1, J5, J12, J36)', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const epochs = new gate.SessionEpochs({ registryOptions: ctx.registryOptions });
  epochs.start(SESSION, 'startup', repositoryId(ctx));
  const tickets = new BankTickets({ registryOptions: ctx.registryOptions });
  const shown = await run(ctx, ['setup'], github);
  assert.deepEqual(headings(shown.out), [1]);
  assertStep(shown.out, 1);
  assert.match(shown.out, /^Agents: this line is for you alone\. Put the step above in your closing message/m);
  const reply = answer => {
    const reference = tickets.pendingFor(SESSION, epochs.get(SESSION)).bank_reference;
    return run(ctx, ['setup', '--answers', `${reference}: ${answer}`, '--ticket', tickets.issue(SESSION, epochs.get(SESSION))], github);
  };
  // J5: no live ticket, nothing written.
  const forged = await run(ctx, ['setup', '--answers', `${tickets.pendingFor(SESSION, epochs.get(SESSION)).bank_reference}: 1A`, '--ticket', 'f'.repeat(32)], github);
  assert.match(forged.err, /No live reply ticket from the owner/);
  assert.deepEqual(kept(ctx), {});
  const refused = await reply('2A 2A 3A');
  assert.match(refused.out, /answers step 2, but this is step 1|not one of this step's answers/);
  assert.deepEqual([github.calls, refused.published, kept(ctx)], [[], [], {}]);
  const one = await reply('1A');
  assert.match(one.out, /^Done: yes\./m);
  assert.deepEqual(headings(one.out), [2]);
  // J36: toolkit governance mid-journey shows the current step again, nothing repeated.
  assert.deepEqual(headings((await run(ctx, ['setup'], github)).out), [2]);
  const two = await reply('use it');
  assert.deepEqual(headings(two.out), [3]);
  assert.deepEqual(github.calls.map(call => call[0]), ['create', 'put'], 'the store is made at step 2');
  // A plain yes at step 3 is its answer, not a stray word after a used one.
  const three = await reply('yes');
  assert.equal(three.code, 0, three.err + three.out);
  assert.equal(three.published.length, 1);
  assert.match(three.out, /^Agents: this line is for you alone\. Show the owner the lines above exactly as printed, leaving out this line\. Then, in this same turn: wait for the checks of pull request #4/m);
});

// ---- owner rerun 2 Dec 2026 on 3.224.0 ---------------------------------------------------------------
// Step 2's card numbered its one question "1." (the shared owner question shape), the owner replied A,
// the agent sent "1A" as its ticket context's example said, and the reader took the 1 for step 1 and
// asked again. These run the chat route end to end: the card as shown, the form an agent sends for it,
// then the real reader behind setup --answers with the owner's ticket.

// The card a run shows last: from its last step heading on.
const lastCard = text => text.slice(text.lastIndexOf('**Step '));
// What an agent may send for the first choice of the card shown, read off the card itself: the bare
// letter, the question's own number as printed with it (so a card that numbered its question any other
// way fails here), that number with its dot, the heading's step number with it, and the choice's words.
function sentForms(text) {
  const card = lastCard(text);
  const number = /^(\d+)\. \*\*Question: /m.exec(card)[1];
  const step = /^\*\*Step (\d) of 7: /.exec(card)[1];
  const label = /^ {3}- \*\*A\. ([^*:]+?)(?: \(recommended\))?:\*\*/m.exec(card)[1];
  return { letter: 'A', number: `${number}A`, spaced: `${number} a`, dotted: `${number}. A`, step: `${step}A`, words: label.toLowerCase() };
}
// The answer form the agent is told to send (the ticket context's own example), for a plain choice.
function instructedForm() {
  const context = require(path.join(scripts, 'toolkit-governance-bank.cjs')).bankTicketContext({ repository_id: 'r', bank_reference: 'ref' }, 'f'.repeat(32));
  const example = /put it as the one answer for the step shown[^.]*?, such as ([^,\s]+),/.exec(context);
  assert.ok(example, `the ticket context names an example answer:\n${context}`);
  return example[1];
}
function chat(ctx, github) {
  const epochs = new gate.SessionEpochs({ registryOptions: ctx.registryOptions });
  epochs.start(SESSION, 'startup', repositoryId(ctx));
  const tickets = new BankTickets({ registryOptions: ctx.registryOptions });
  return answer => run(ctx, ['setup', '--answers', `${tickets.pendingFor(SESSION, epochs.get(SESSION)).bank_reference}: ${answer}`, '--ticket', tickets.issue(SESSION, epochs.get(SESSION))], github);
}

test('in chat, every card step takes what its card shows and what the agent is told to send: the letter, the card\'s own number with it, or the choice\'s words (owner rerun 2 Dec 2026)', async t => {
  for (const kind of ['letter', 'number', 'spaced', 'dotted', 'step', 'words', 'instructed']) {
    const ctx = fixture(t);
    const github = fakeGitHub();
    const reply = chat(ctx, github);
    let shown = (await run(ctx, ['setup'], github)).out;
    for (const number of [1, 2, 3]) {
      assert.deepEqual(headings(shown), [number], `${kind}: step ${number} is on screen`);
      const said = kind === 'instructed' ? instructedForm() : sentForms(shown)[kind];
      const answered = await reply(said);
      assert.equal(answered.code, 0, `${kind} at step ${number}: ${JSON.stringify(said)}\n${answered.err}${answered.out}`);
      assert.doesNotMatch(answered.out, /Nothing was written/, `${kind} at step ${number}: ${JSON.stringify(said)} is taken`);
      shown = answered.out;
    }
    assert.deepEqual(kept(ctx), { governance: 'yes', store: { repository: STORE, named: false, created: true }, task_auto_merge: 'on' }, kind);
    assert.equal(github.calls.filter(call => call[0] === 'create').length, 1, `${kind}: one store`);
  }
});

test('in chat, step 4 (shown when setup resumes there) takes what its card shows too (owner rerun 2 Dec 2026)', async t => {
  for (const kind of ['letter', 'number', 'dotted', 'step', 'words', 'instructed']) {
    const ctx = fixture(t);
    const github = fakeGitHub({ failIssue: true });
    await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3B'] });
    const retry = fakeGitHub({ repos: github.world.repos });
    const reply = chat(ctx, retry);
    const shown = await run(ctx, ['setup'], retry);
    assert.deepEqual(headings(shown.out), [4], kind);
    const said = kind === 'instructed' ? instructedForm() : sentForms(shown.out)[kind];
    const made = await reply(said);
    assert.equal(made.code, 0, `${kind}: ${JSON.stringify(said)}\n${made.err}${made.out}`);
    assert.equal(made.published.length, 1, `${kind}: ${JSON.stringify(said)} makes the setup pull request`);
  }
});

test('in chat, a number that names another step\'s card, a doubled or stale answer and every hostile shape are refused at each card step, with nothing written (owner rerun 2 Dec 2026)', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const reply = chat(ctx, github);
  let shown = (await run(ctx, ['setup'], github)).out;
  const odd = text => [
    ...hostile.variants(`${text}\nno`).map(item => item.text),
    `${text}${String.fromCodePoint(0x200b)}`, `${String.fromCodePoint(0xa0)}${text}x`,
    // A full-width digit, and a Cyrillic letter that looks like A.
    ...(/\d/.test(text) ? [text.replace(/\d/, digit => String.fromCodePoint(0xff10 + Number(digit)))] : []), text.replace('A', String.fromCodePoint(0x410)),
  ];
  for (const number of [1, 2, 3]) {
    const before = { calls: github.calls.length, kept: kept(ctx) };
    const otherSteps = [2, 3, 4, 5, 6, 7].filter(other => other !== number);
    const refused = [
      ...otherSteps.map(other => [`${other}A`, new RegExp(`"${other}A" answers step ${other}, but this is step ${number}\\.`)]),
      // Its wording is pinned in the reader table; here only that it is refused, so this test reaches the
      // card's own answer below on the old reader too (G2 round 1 L1).
      ...otherSteps.map(other => [`${other}. A`, /answers step \d, but this is step|not one of this step's answers/]),
      ...[`${number}A ${number}A`, '1A 1A', '1A 2A', '2A 2A 3A', 'A B', 'A, A', '1D', 'D', '0A', '8A', '11A', '1AA', 'A1', '1.A.A', '1..A', '1:A', '#1A', 'step 1A', 'yes please', 'all recommended']
        .map(text => [text, /not one of this step's answers|answers step \d, but this is step/]),
      ...[...odd('1A'), ...odd('A'), ...odd(`${number}A`)].map(text => [text, /not one of this step's answers|answers step|too long|empty/]),
    ];
    for (const [said, why] of refused) {
      const answered = await reply(said);
      assert.match(answered.out, /Nothing was written\./, `step ${number}: ${JSON.stringify(said)} is refused\n${answered.out}`);
      assert.match(answered.out, why, `step ${number}: ${JSON.stringify(said)}`);
      assert.deepEqual({ calls: github.calls.length, kept: kept(ctx) }, before, `step ${number}: ${JSON.stringify(said)} wrote nothing`);
    }
    // The step on screen is still the one answered: the card's own form now moves it on. On the old
    // reader this is where the test fails: step 2's "1A" was refused as step 1's answer.
    const answered = await reply(sentForms(shown).number);
    assert.doesNotMatch(answered.out, /Nothing was written/, `step ${number}: the card's own ${sentForms(shown).number} moves it on\n${answered.out}`);
    assert.notDeepEqual(kept(ctx), before.kept, `step ${number}: its answer is kept`);
    shown = answered.out;
  }
});

test('setup that resumes at step 4 asks for the owner\'s yes before it makes anything: kept answers never make a pull request on their own (J17)', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub({ failIssue: true });
  const failed = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3B'] });
  assert.equal(failed.code, 2);
  assert.deepEqual(kept(ctx).task_auto_merge, 'off', 'the answers are kept');
  const retry = fakeGitHub({ repos: github.world.repos });
  // Shown, not run: a plain setup run makes nothing.
  const shown = await run(ctx, ['setup'], retry);
  assert.deepEqual(headings(shown.out), [4]);
  assertStep(shown.out, 4);
  assert.deepEqual([retry.calls, shown.published], [[], []]);
  const notNow = await run(ctx, ['setup'], retry, { interactive: true, answers: ['not now'] });
  assert.match(notNow.out, /^Not now: nothing was made, and your answers are kept\./m);
  assert.deepEqual([retry.calls, notNow.published], [[], []]);
  assert.throws(() => journey.parseStep(STEP['pull-request'], '3A'), /answers step 3, but this is step 4/);
  const yes = await run(ctx, ['setup'], retry, { interactive: true, answers: ['4A'] });
  assert.equal(yes.code, 0, yes.err + yes.out);
  assert.deepEqual(retry.calls, [['issue', SLUG, 'Programme: fresh']], 'the store from step 2 is reused');
  assert.deepEqual(yes.published[0].binding.task_prs, { auto_merge: 'off', merge_train: 'off' });
  assert.deepEqual(yes.published[0].binding.dependency_updates, { auto_merge: 'off', github_actions: 'owner' }, 'step 3 no writes Dependabot off too');
});

test('a session-start yes leaves step 1 out (J6)', async t => {
  const ctx = fixture(t);
  const epochs = new gate.SessionEpochs({ registryOptions: ctx.registryOptions });
  epochs.start(SESSION, 'startup', repositoryId(ctx));
  new BankTickets({ registryOptions: ctx.registryOptions }).agree(SESSION, { epoch: epochs.get(SESSION), repositoryMark: epochs.repository(repositoryId(ctx)), repositoryId: repositoryId(ctx) });
  const shown = await run(ctx, ['setup'], fakeGitHub());
  assert.deepEqual(headings(shown.out), [2]);
});

test('a second setup run in this repository writes nothing while one is working here (J35)', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const lock = finishing.claim(ctx.registryOptions, repositoryId(ctx));
  t.after(() => lock?.release());
  assert.ok(lock);
  const result = await run(ctx, ['setup'], github, { interactive: true, answers: ['yes'] });
  assert.match(result.out, /^Another governance setup run is working here\. Nothing was written\.$/m);
  assert.deepEqual([github.calls, result.published, kept(ctx)], [[], [], {}]);
});

// ---- steps 4 and 5 ------------------------------------------------------------------------------

test('step 4 says what its pull request does and that it waits for its checks: no file list, no made list, no closing paragraph (J14)', async t => {
  const ctx = fixture(t);
  const result = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.equal(result.code, 0, result.err + result.out);
  assert.deepEqual(headings(result.out), [1, 2, 3, 4]);
  // Short bold-labelled points, never one paragraph (INT-TK421-1481).
  assert.match(result.out, /^- \*\*Pull request:\*\* https:\/\/github\.com\/toolkit-test-fixture\/fresh\/pull\/4 turns governance on for toolkit-test-fixture\/fresh: the programme file, parent issue #7 and Toolkit's checks[^\n]*\.\n- \*\*After the merge:\*\* step 5 turns on branch protection, a no-force-push ruleset and the free security settings, and files a task for your controller for each CI weakness it finds\. (?:It also runs one report-only personal data sweep of what is already there, and changes|It changes) no credentials or deployment\.$/m);
  assert.match(result.out, /^Running: waiting for its checks, then Toolkit's merge card asks you\.$/m);
  assertStep(result.out, 4);
  assert.doesNotMatch(result.out, /It holds:|Made on GitHub|Next: once|Toolkit copies on this computer|travel in the turn-on pull request/);
  const agents = require(path.join(scripts, 'toolkit-governance-bank.cjs')).agentsAfterTurnOn(4);
  assert.match(agents, /After it has merged, run node "[^"]+" setup and show its output as printed: it reads the merge back and runs step 5\./);
  assert.doesNotMatch(agents, /" finish/, 'the agent no longer runs the finish on its own');
});

const fs = require('node:fs');
const { recordMerged, commitFixture } = require('./toolkit-governed-fixture-support.cjs');
const freeSecurity = ctx => () => ({ ok: true, binding: { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') }, visibility: 'private', allow_auto_merge: false, delete_branch_on_merge: 'enabled', alerts: 'enabled', security_updates: 'enabled',
  secret_scanning: 'not-on-plan', push_protection: 'not-on-plan', code_scanning: 'not-on-plan', private_reporting: 'not-on-plan', advanced_codeql: null });

test('after the merge, setup reads step 4 back once and runs step 5 itself; GitHub Free is said in its done line (J14, J20)', async t => {
  const ctx = merged(t);
  const free = { rulesetReader: () => ({ ok: false, reason: 'plan-has-no-rulesets' }), protectionReader: () => ({ ok: false, reason: 'plan-has-no-protection' }), securityReader: freeSecurity(ctx) };
  const first = await setupRun(ctx, free);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, new RegExp(`^\\*\\*Step 4 of 7: Setup pull request\\*\\*\\nDone: merged at ${ctx.commit.slice(0, 7)}\\. Governance is on\\.$`, 'm'));
  assert.match(first.out, /^\*\*Step 5 of 7: Protection and security\*\*$/m);
  assert.match(first.out, /^Done: security settings on and read back\. Branch protection and rulesets are off: GitHub Free cannot enforce them on a private repository, so Toolkit's local guards stand in\.$/m);
  assert.doesNotMatch(first.out, /Done: on and read back/, 'never "on" beside a Disabled protection row');
  assertStep(first.out, 5);
  // Step 5 done, setup carries on: step 6 reads back up to date and says so on its own line, and step 7
  // checks the App. The steps never jump from 5 to 7 (owner test 30 Nov 2026).
  assert.deepEqual(headings(first.out), [4, 5, 6, 7]);
  assert.match(first.out, /^\*\*Step 6 of 7: Toolkit permissions\*\*\nDone: already up to date for Claude Code on this computer\.$/m);
  assert.equal(kept(ctx).protection, 'done');
  // Shown as step 5 here, so the next session start does not say it again as a paragraph.
  assert.deepEqual(finishing.sessionLines(governance.governanceState(ctx.repo, ctx.registryOptions), ctx.registryOptions, { startFinish: () => assert.fail('no second finish') }), []);
  // Done steps are not run or said again: the next setup run is past step 5.
  const again = await setupRun(ctx, free);
  assert.doesNotMatch(again.out, /Step 4 of 7|Step 5 of 7/);
});

test('step 5 stops at a setting only the owner can change, with where to change it, and at a write that did not read back (J22, J24)', async t => {
  const ctx = merged(t, { requiredChecks: ['validate'] });
  const unprotected = () => ({ ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: true }, rules: [], classic: null, toolkit_ruleset: null });
  const rulesets = [];
  const owner = await setupRun(ctx, { rulesetReader: () => ({ ok: true, dependabotRules: [], rulesets }), rulesetCreator: () => { rulesets.push(require(path.join(scripts, 'toolkit-governance-ruleset.cjs')).noForcePushRulesetBody()); return { ok: true, id: 1 }; }, protectionReader: unprotected, protectionWriter: () => ({ ok: true, id: 9 }), securityReader: freeSecurity(ctx) });
  assert.equal(owner.code, 2, owner.out);
  assert.match(owner.out, /^Stopped: default-branch protection\.\n\n\*\*Next: change by hand: [^\n]*Where on GitHub: the repository's Settings, then Rules, then Rulesets[^\n]* Then say toolkit governance\.\*\*$/m);
  assert.notEqual(kept(ctx).protection, 'done');
  const unread = merged(t);
  const failed = await setupRun(unread, {});
  assert.equal(failed.code, 2, failed.out);
  assert.match(failed.out, /^Stopped: a setting did not read back \([^)]+\)\.\n\n\*\*Next: say toolkit governance to try again\.\*\*$/m);
  assert.notEqual(new journey.JourneyRecords({ registryOptions: unread.registryOptions }).answers(unread.id).protection, 'done');
});

test('while a setup run works here, the session-start finish starts nothing; an old answer no longer holds it (I11)', t => {
  const ctx = merged(t);
  const state = governance.governanceState(ctx.repo, ctx.registryOptions);
  const started = [];
  assert.deepEqual(finishing.sessionLines(state, ctx.registryOptions, { startFinish: root => started.push(root) }), []);
  assert.deepEqual(started, [], 'the setup run that kept an answer just now runs the finish itself');
  const later = () => new Date(Date.now() + 20 * 60 * 1000);
  assert.match(finishing.sessionLines(state, ctx.registryOptions, { startFinish: root => started.push(root), now: later }).join(' '), /finishing its setup in the background/);
  assert.equal(started.length, 1);
});

test('a CI fix that protection waits on is marked in its task, and its key does not change', () => {
  const weakness = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  const requests = [];
  const tasks = new weakness.WeaknessTasks({ request: (method, endpoint, input) => { requests.push({ method, endpoint, input }); return method === 'GET' ? { ok: true, value: [] } : { ok: true, value: { number: 41, id: 4100 } }; } });
  const finding = { kind: 'job-missing', check: 'validate', file: '.github/workflows/ci.yml', detail: 'no workflow job is named "validate"' };
  tasks.file('example-owner/example-repo', 3, [finding]);
  tasks.file('example-owner/example-repo', 3, [{ ...finding, waits: 'default-branch protection' }]);
  const [plainBody, waitsBody] = requests.filter(item => item.method === 'POST' && item.endpoint.endsWith('/issues')).map(item => item.input.body);
  assert.doesNotMatch(plainBody, /toolkit-weakness-waits|Waits on it/);
  assert.match(waitsBody, /^\*\*Waits on it:\*\* default-branch protection is not turned on until this fix lands, so the controller gives this task the lowest queue number\.$/m);
  assert.match(waitsBody, /^<!-- toolkit-weakness-waits:default-branch-protection -->$/m);
  const mark = body => /<!-- toolkit-weakness:([0-9a-f]{12}) -->/.exec(body)[1];
  assert.equal(mark(waitsBody), mark(plainBody), 'a rerun finds the same task');
});

// ---- steps 6 and 7, done means drawn ------------------------------------------------------------

const DRAWN = 'Programme parent.\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=1.0.0 sha256=000000000000 -->\n# QUEUE\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n';
function pastStep5(t) {
  const ctx = merged(t);
  new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).keep(ctx.id, { merged: ctx.commit, protection: 'done', tasks: [{ issue: 42 }, { issue: 41 }] });
  return ctx;
}

test('step 6 shows the one permissions command, says not done yet after a done that did not read back, then reads back done (J25 to J27)', async t => {
  const ctx = pastStep5(t);
  const missing = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 3, stale: 1, update: 'node fixture-apply.cjs --apply' }), appReader: appAnswer(false) };
  const shown = await setupRun(ctx, missing);
  assert.equal(shown.code, 0, shown.out);
  assert.deepEqual(headings(shown.out), [6]);
  assert.match(shown.out, /^Lets agents run Toolkit's own commands on this computer without asking each time: 4 lines for Claude Code; your own lines stay\.$/m);
  assert.match(shown.out, /^```powershell\nnode fixture-apply\.cjs --apply\n```$/m);
  assert.deepEqual(journey.ownerTextProblems(shown.out), []);
  const again = await setupRun(ctx, missing);
  assert.match(again.out, /^Not done yet: 4 lines are still missing or old\.\n\n\*\*Next: run the command above, then say done\.\*\*$/m);
  assert.doesNotMatch(again.out, /```powershell/, 'the command is not shown twice');
  const done = await setupRun(ctx, { ...missing, permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }) });
  assert.match(done.out, /^Done: up to date for Claude Code on this computer\.$/m);
  assert.deepEqual(headings(done.out), [6, 7], 'step 7 follows once step 6 reads back');
});

test('step 7 shows the one App command, says not done yet until the App reads back, then writes the parent state with its first tasks, starts the sweep and ends drawn with one table (J23b, J29 to J33)', async t => {
  const ctx = pastStep5(t);
  const seeds = [], starts = [];
  let body = 'Programme parent.';
  const readers = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), parentHolder: () => (seeds.length ? { holder: 'toolkit-setup' } : null),
    parentSeed: (root, catalogue) => { seeds.push(catalogue); return { ok: true }; }, sweepStarter: slug => { starts.push(slug); return { ok: true }; }, sweepRunReader: () => null, parentPageReader: () => body };
  const noApp = await setupRun(ctx, { ...readers, appReader: appAnswer(false) });
  assert.deepEqual(headings(noApp.out), [6, 7], "step 6 is said as setup passes it");
  assert.match(noApp.out, /^\*\*Next: run the command above in PowerShell, press Enter, click Create and Install on GitHub, then say done\.\*\*$/m);
  assert.match(noApp.out, /^```powershell\n[^\n]*toolkit-governance-app-setup\.cjs[^\n]*\n```$/m);
  const notYet = await setupRun(ctx, { ...readers, appReader: appAnswer(false) });
  assert.match(notYet.out, /^Not done yet: the App's setup is not finished on GitHub \(its variable and its secret not found\)\.\n\n\*\*Next: run the command above, then say done\.\*\*$/m);
  assert.deepEqual([seeds, starts], [[], []], 'nothing is written before the App reads back');
  const drawing = await setupRun(ctx, { ...readers, appReader: appAnswer(true) });
  assert.equal(drawing.code, 0, drawing.out);
  // Setup gives no task a queue number: only the controller does.
  assert.deepEqual(seeds, [{ outcomes: [{ issue: 42, class: 'COMMITTED', parent: 3, order: 0 }, { issue: 41, class: 'COMMITTED', parent: 3, order: 0 }] }]);
  assert.deepEqual(starts, ['example-owner/example-repo']);
  assert.match(drawing.out, /^Running: the first sweep is drawing parent issue #3\. Toolkit waits for it, up to 15 minutes, and carries on\.$/m);
  assert.match(drawing.out, /^Agents: [^\n]*setup --wait once, in the background/m, 'the agent starts the one wait');
  assert.doesNotMatch(drawing.out.split(/^Agents:/m)[0], /Say toolkit governance again/, 'the owner is never asked to type it again');
  body = DRAWN;
  const drawn = await setupRun(ctx, { ...readers, appReader: appAnswer(true) });
  assert.equal(drawn.code, 0, drawn.out);
  assert.deepEqual([seeds.length, starts.length], [1, 1], 'written once and started once');
  assert.match(drawn.out, /^Done: the App is set up and the first sweep drew parent issue #3\.$/m);
  // This fixture merged no workflow files and no required checks, so setup never says it is finished.
  assert.match(drawn.out, /^\*\*Governance is on for example-owner\/example-repo, but setup is not finished: 4 steps left\.\*\*$/m);
  assert.equal((drawn.out.match(/^\| # \| What \| Description \| Status \| Recommended \| Other options \|$/gm) || []).length, 1, 'one table');
  assert.doesNotMatch(drawn.out, /^\| Controller \|/m, 'the controller is not a part of the setup');
  // Setup's last words before the Agents line: what the owner does next, with every note above it.
  const owner = drawn.out.slice(0, drawn.out.indexOf('\nAgents:')).trim().split('\n');
  assert.match(owner.at(-1), /^\*\*Next: tell your agent to add the missing cloud workflows and guards; then .*; then type controller takeover in a new chat\.\*\*$/);
  assert.match(drawn.out, /^A new chat in this repository says so when one goes out of date\.$/m);
  assert.deepEqual(journey.ownerTextProblems(drawn.out), []);
  assert.deepEqual(kept(ctx), {}, 'drawn: the setup answers are forgotten');
  const after = await setupRun(ctx, { ...readers, appReader: appAnswer(true) });
  assert.doesNotMatch(after.out, /Step \d of 7|Governance is set up for/, 'set up once: later runs show the summary');
});

test('a parent a controller already holds is left as it is: nothing written or started, and its controller is named (C1)', async t => {
  const ctx = pastStep5(t);
  const seeds = [], starts = [];
  const drawn = await setupRun(ctx, { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appAnswer(true), parentHolder: () => ({ holder: 'desk-controller-2' }),
    parentSeed: (root, catalogue) => { seeds.push(catalogue); return { ok: true }; }, sweepStarter: slug => { starts.push(slug); return { ok: true }; }, sweepRunReader: () => null, parentPageReader: () => DRAWN });
  assert.equal(drawn.code, 0, drawn.out);
  assert.deepEqual([seeds, starts], [[], []]);
  assert.doesNotMatch(drawn.out, /^\| Controller \|/m);
  assert.doesNotMatch(drawn.out, /type controller takeover/, 'a controller holds it: no next step');
});

test('step 7 stops when the parent state cannot be written or GitHub cannot be read, and never draws on a guess', async t => {
  const ctx = pastStep5(t);
  const base = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appAnswer(true), sweepStarter: () => ({ ok: true }), sweepRunReader: () => null, parentPageReader: () => DRAWN };
  const refused = await setupRun(ctx, { ...base, parentHolder: () => null, parentSeed: () => ({ ok: false, code: 'PASS_RUNNING' }) });
  assert.equal(refused.code, 2);
  assert.match(refused.out, /^Stopped: the parent's programme state could not be written: another programme pass is running on this computer \(PASS_RUNNING\)\.\n\n\*\*Next: say toolkit governance again in a moment\.\*\*$/m);
  const unread = await setupRun(ctx, { ...base, parentHolder: () => { throw new Error('offline'); }, parentSeed: () => ({ ok: true }) });
  assert.match(unread.out, /^Stopped: GitHub could not be read just now, so the parent state was not checked\./m);
  assert.equal(kept(ctx).protection, 'done', 'not drawn: the setup answers are kept');
});

test('a first sweep that finishes without drawing the parent stops with its run and starts again next time; one still going says running (J34)', async t => {
  const ctx = pastStep5(t);
  const starts = [];
  let run = null;
  const readers = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appAnswer(true), parentHolder: () => ({ holder: 'toolkit-setup' }),
    parentSeed: () => ({ ok: true }), sweepStarter: slug => { starts.push(slug); return { ok: true }; }, sweepRunReader: () => run, parentPageReader: () => 'Programme parent.' };
  const now = () => new Date().toISOString();
  const first = await setupRun(ctx, readers);
  assert.match(first.out, /^Running: the first sweep is drawing parent issue #3./m);
  run = { status: 'in_progress', conclusion: '', url: 'https://github.com/example-owner/example-repo/actions/runs/7', created_at: now() };
  const going = await setupRun(ctx, readers);
  assert.equal(going.code, 0);
  assert.match(going.out, /^Running: the first sweep is drawing parent issue #3./m);
  for (const conclusion of ['failure', 'success']) {
    run = { status: 'completed', conclusion, url: 'https://github.com/example-owner/example-repo/actions/runs/7', created_at: now() };
    const done = await setupRun(ctx, readers);
    assert.equal(done.code, 2, done.out);
    assert.match(done.out, new RegExp(`^Stopped: the first sweep finished \\(${conclusion}\\) without drawing parent issue #3 \\(https://github\\.com/example-owner/example-repo/actions/runs/7\\)\\.\\n\\n\\*\\*Next: open that run, fix what its warning names, then say toolkit governance to start it again\\.\\*\\*$`, 'm'));
    assert.deepEqual(journey.ownerTextProblems(done.out), []);
    assert.equal(kept(ctx).sweep_started, undefined, 'the next run starts a fresh sweep');
    const again = await setupRun(ctx, readers);
    assert.match(again.out, /^Running: the first sweep is drawing parent issue #3./m);
  }
  assert.equal(starts.length, 3, 'started once at first, then once after each finished run');
  // An older run, before this sweep started, is not this sweep's: running until the wait ends.
  run = { status: 'completed', conclusion: 'failure', url: 'https://github.com/example-owner/example-repo/actions/runs/6', created_at: new Date(Date.now() - 86400000).toISOString() };
  assert.match((await setupRun(ctx, readers)).out, /^Running: /m);
  // No run listed within the wait: stopped, and started again next time.
  new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).keep(ctx.id, { sweep_started: new Date(Date.now() - (journey.SWEEP_WAIT_MINUTES + 1) * 60000).toISOString() });
  run = null;
  const none = await setupRun(ctx, readers);
  assert.equal(none.code, 2);
  assert.match(none.out, /^Stopped: no sweep run started in 15 minutes, so parent issue #3 was not drawn\.\n\n\*\*Next: say toolkit governance to start it again\.\*\*$/m);
  assert.equal(kept(ctx).sweep_started, undefined);
  // A finished run whose drawing landed just after the first page read: drawn after all.
  await setupRun(ctx, readers);
  let reads = 0;
  run = { status: 'completed', conclusion: 'success', url: 'https://github.com/example-owner/example-repo/actions/runs/8', created_at: now() };
  const late = await setupRun(ctx, { ...readers, parentPageReader: () => (reads++ ? DRAWN : 'Programme parent.') });
  assert.equal(late.code, 0, late.out);
  assert.match(late.out, /^Done: the App is set up and the first sweep drew parent issue #3\.$/m);
});

test('answers from a setup since turned off are forgotten: setup starts again at step 1 with the turn-back-on card', async t => {
  const ctx = pastStep5(t);
  const file = path.join(ctx.repo, '.github', 'toolkit-programme.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), governance: 'disabled' }));
  recordMerged(ctx.repo, { registryPath: ctx.registryOptions.registryPath, commit: commitFixture(ctx.repo) });
  assert.equal(governance.governanceState(ctx.repo, ctx.registryOptions).state, 'DISABLED');
  assert.equal(kept(ctx).merged, ctx.commit, 'the earlier setup\'s answers are still here');
  const discoveryGh = args => (/\/issues\?|^user\/repos/.test(args[0]) ? { ok: true, value: [] } : { ok: false, reason: 'not-found' });
  const shown = await setupRun(ctx, { discoveryGh });
  assert.deepEqual(headings(shown.out), [1], shown.out);
  assert.doesNotMatch(shown.out, /your answers to steps 1 to 3/);
  assert.deepEqual(journey.parseStep(STEP.governance, 'turn it back on', { disabled: true }), { value: 'yes' });
  assert.deepEqual(kept(ctx), {});
});

test('a repository governed before setup wrote the parent state gets it from setup: steps 6 and 7 run, the state is written once, then the summary (M3)', async t => {
  const ctx = merged(t);
  new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).forget(ctx.id);
  finishing.clear(ctx.registryOptions, ctx.id);
  const seeds = [], starts = [];
  let body = 'Programme parent.';
  const readers = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appAnswer(true), parentHolder: () => (seeds.length ? { holder: 'toolkit-setup' } : null),
    parentSeed: (root, catalogue) => { seeds.push(catalogue); return { ok: true }; }, sweepStarter: slug => { starts.push(slug); return { ok: true }; }, sweepRunReader: () => null, parentPageReader: () => body };
  const first = await setupRun(ctx, readers);
  assert.equal(first.code, 0, first.out);
  assert.deepEqual(headings(first.out), [6, 7], 'its finish is done, so setup goes on at step 6, then 7');
  assert.deepEqual([seeds, starts], [[{ outcomes: [] }], ['example-owner/example-repo']]);
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  assert.deepEqual(parts.saved(ctx.registryOptions, ctx.id).parent, { state: 'present' }, 'the readiness parent part reads present once written');
  body = DRAWN;
  const drawn = await setupRun(ctx, readers);
  assert.match(drawn.out, /^Done: the App is set up and the first sweep drew parent issue #3\.$/m);
  assert.equal((drawn.out.match(/^\| # \| What \| Description \| Status \| Recommended \| Other options \|$/gm) || []).length, 1);
  const after = await setupRun(ctx, readers);
  assert.doesNotMatch(after.out, /Step \d of 7/);
  assert.doesNotMatch(after.out, /^\| Parent issue \|/m, 'a parent with programme state needs no row');
  assert.deepEqual([seeds.length, starts.length], [1, 1]);
  // The same repository with its finish still pending runs step 5 first.
  const pending = merged(t);
  new journey.JourneyRecords({ registryOptions: pending.registryOptions }).forget(pending.id);
  const fromFive = await setupRun(pending, { ...readers, parentHolder: () => null });
  assert.ok(headings(fromFive.out).includes(5), fromFive.out);
});


// ---- owner test 30 Nov 2026 and INT-TK421-1482 ------------------------------------------------------

test('step 6 is said once as setup passes it, even when it has nothing to do; later runs start at step 7', async t => {
  const ctx = pastStep5(t);
  const readers = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appAnswer(false) };
  const first = await setupRun(ctx, readers);
  assert.deepEqual(headings(first.out), [6, 7]);
  assert.match(first.out, /^\*\*Step 6 of 7: Toolkit permissions\*\*\nDone: already up to date for Claude Code on this computer\.$/m);
  assertStep(first.out.split(/^\*\*Step 7/m)[0], 6);
  const again = await setupRun(ctx, readers);
  assert.deepEqual(headings(again.out), [7], 'step 7 was shown: step 6 is not said again');
});

test('in chat, steps 5 to 7 take no answer: a card-shaped reply sent with the owner\'s ticket writes nothing and changes no step (owner rerun 2 Dec 2026)', async t => {
  const never = what => () => assert.fail(`${what} is never run on an answer`);
  const quiet = { rulesetCreator: never('a ruleset write'), protectionWriter: never('a protection write'), parentSeed: never('the parent state write'), sweepStarter: never('the sweep'),
    parentHolder: () => null, sweepRunReader: () => null, parentPageReader: () => 'Programme parent.', environment: { TOOLKIT_HOST_SESSION: SESSION } };
  const upToDate = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }) };
  const cases = [
    { step: 5, ctx: merged(t), readers: {} },
    { step: 6, ctx: pastStep5(t), readers: { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 3, stale: 1, update: 'node fixture-apply.cjs --apply' }), appReader: appAnswer(false) } },
    { step: 7, ctx: pastStep5(t), readers: { ...upToDate, appReader: appAnswer(false) }, before: true },
  ];
  for (const { step, ctx, readers, before } of cases) {
    // Step 7 is reached once step 6 reads back, as setup passes it.
    if (before) assert.deepEqual(headings((await setupRun(ctx, readers)).out), [6, 7]);
    const epochs = new gate.SessionEpochs({ registryOptions: ctx.registryOptions });
    epochs.start(SESSION, 'startup', ctx.id);
    const tickets = new BankTickets({ registryOptions: ctx.registryOptions });
    const records = () => new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).answers(ctx.id);
    const was = records();
    for (const said of ['1A', `${step}A`, 'done']) {
      tickets.shown(SESSION, { epoch: epochs.get(SESSION), repositoryId: ctx.id, root: ctx.repo, bankReference: 'shown-step' });
      const answered = await setupRun(ctx, { ...quiet, ...readers }, ['setup', '--answers', `shown-step: ${said}`, '--ticket', tickets.issue(SESSION, epochs.get(SESSION))]);
      assert.equal(answered.code, 0, `step ${step}: ${said}\n${answered.out}`);
      assert.match(answered.out, /^The answer was not used\.$/m, `step ${step}: ${said}`);
      assert.deepEqual(records(), was, `step ${step}: ${JSON.stringify(said)} wrote nothing`);
    }
    for (const card of [STEP.protection, STEP.permissions, STEP.app]) assert.throws(() => journey.parseStep(card, '1A'), /takes no answer/);
  }
});

test('step 5 and the final table read the same facts: "off" in step 5 exactly where the table says NOT AVAILABLE for GitHub Free', () => {
  const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
  const SECURITY = 'the free dependency and security settings';
  const cases = [
    ['GitHub Free, private', { result: 'done', on: [SECURITY], unavailable: ['default-branch protection', 'the "toolkit-no-force-push" ruleset'], held: [] },
      /^Done: security settings on and read back\. Branch protection and rulesets are off: GitHub Free cannot enforce them on a private repository, so Toolkit's local guards stand in\.$/, 'NOT AVAILABLE'],
    ['all on', { result: 'done', on: [SECURITY, 'default-branch protection', 'the "toolkit-no-force-push" ruleset'], unavailable: [], held: [] }, /^Done: on and read back\.$/, 'ON'],
    ['rulesets only off', { result: 'done', on: [SECURITY, 'default-branch protection'], unavailable: ['the "toolkit-no-force-push" ruleset'], held: [] },
      /^Done: on and read back, except the "toolkit-no-force-push" ruleset \(GitHub Free cannot enforce it on a private repository\)\.$/, 'OUT OF DATE'],
    // G2 round 1 M2: protection held for the controller's CI fix (no owner step), as the finish returns it.
    ['held for the controller\'s CI fix', { result: 'done', on: [SECURITY, 'the no-force-push ruleset'], unavailable: [], held: [{ name: 'default-branch protection', step: 'it waits until your controller\'s workflow fix above has landed. Then say refresh governance, and Toolkit offers its ruleset.' }] },
      /^Done: on and read back, except default-branch protection \(waits, as the table shows\)\.$/, 'OUT OF DATE'],
  ];
  for (const [name, outcome, line, status] of cases) {
    const step = journey.protectionLines(outcome);
    assert.equal(step.done, true, name);
    assert.match(step.lines[2], line, name);
    const recorded = { on: outcome.on, unavailable: outcome.unavailable, held: outcome.held.map(item => item.name) };
    const row = summary.summaryRows({ repository: 'example-owner/example-repo', finish: recorded, parents: [3], task: {} }).rows.find(item => item.key === 'protection');
    // The turn-on record alone is never shown as the state now: the row says it was not read, then what it holds.
    assert.ok(row.status.startsWith(`NOT READ - ${status} per the turn-on record`), `${name}: ${row.status}`);
    assert.equal(/are off: GitHub Free/.test(step.lines[2]), summary.finishRows(recorded).free, name);
    assert.deepEqual(journey.protectionFacts(outcome), journey.protectionFacts(recorded), `${name}: one split from either shape`);
    if (status !== 'ON') assert.doesNotMatch(step.lines[2], /^Done: on and read back\.$/, `${name}: never on beside a row that is not ON`);
  }
});

test('a step that reads Running says Toolkit waits by itself, and its Agents line names the one wait', () => {
  const step = journey.protectionLines({ result: 'not-ready' });
  assert.deepEqual([step.done, step.running], [false, true]);
  assert.equal(step.lines[2], 'Running: the setup pull request is merged, but this computer has not read it back yet. Toolkit waits for it, up to 15 minutes, and carries on.');
  assert.deepEqual(journey.sweepLines(3), ['Running: the first sweep is drawing parent issue #3. Toolkit waits for it, up to 15 minutes, and carries on.']);
  const { agentsWait } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
  assert.match(agentsWait(), /^Agents: this line is for you alone\. .*setup --wait once, in the background where your app has one, .*up to 15 minutes.*Never start a second wait for the same step/);
  assert.deepEqual(journey.ownerTextProblems([...step.lines, '', agentsWait()].join('\n')), []);
});

// A clock for setup --wait: sleeping moves it on, and each sleep is counted.
function waitClock(start = Date.now()) {
  const clock = { at: start, sleeps: [] };
  clock.now = () => clock.at;
  clock.sleep = async ms => { clock.sleeps.push(ms); clock.at += ms; };
  return clock;
}

test('setup --wait waits on a running sweep by itself, prints nothing meanwhile, then shows the drawn result once', async t => {
  const ctx = pastStep5(t);
  const clock = waitClock();
  let reads = 0, started = false;
  const run = { status: 'in_progress', conclusion: '', url: 'https://github.com/example-owner/example-repo/actions/runs/9', created_at: new Date().toISOString() };
  const readers = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appAnswer(true), parentHolder: () => ({ holder: 'toolkit-setup' }),
    parentSeed: () => ({ ok: true }), sweepStarter: () => { started = true; return { ok: true }; }, sweepRunReader: () => (started ? run : null),
    // The start read it twice (before its sweep and after) and each pass reads it once: drawn on the wait's third pass.
    parentPageReader: () => (++reads > 4 ? DRAWN : 'Programme parent.'), waitClock: clock };
  const start = await setupRun(ctx, readers);
  assert.match(start.out, /^Running: the first sweep is drawing parent issue #3\./m);
  const waited = await setupRun(ctx, readers, ['setup', '--wait']);
  assert.equal(waited.code, 0, waited.out);
  assert.equal(clock.sleeps.length, 2, 'one look a minute while it ran');
  assert.ok(clock.sleeps.every(ms => ms === 60000));
  assert.doesNotMatch(waited.out, /^Running:/m, 'nothing from the passes that were still running');
  assert.match(waited.out, /^Done: the App is set up and the first sweep drew parent issue #3\.$/m);
  assert.equal((waited.out.match(/^\| # \| What \| Description \| Status \| Recommended \| Other options \|$/gm) || []).length, 1, 'one table');
  assert.deepEqual(journey.ownerTextProblems(waited.out), []);
});

test('setup --wait ends at its limit with the stop line and the run link, never a second wait', async t => {
  const ctx = pastStep5(t);
  const clock = waitClock();
  let started = false;
  const run = { status: 'in_progress', conclusion: '', url: 'https://github.com/example-owner/example-repo/actions/runs/9', created_at: new Date().toISOString() };
  const readers = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appAnswer(true), parentHolder: () => ({ holder: 'toolkit-setup' }),
    parentSeed: () => ({ ok: true }), sweepStarter: () => { started = true; return { ok: true }; }, sweepRunReader: () => (started ? run : null), parentPageReader: () => 'Programme parent.', waitClock: clock };
  await setupRun(ctx, readers);
  const waited = await setupRun(ctx, readers, ['setup', '--wait']);
  assert.equal(waited.code, 2, waited.out);
  assert.equal(clock.sleeps.reduce((sum, ms) => sum + ms, 0), journey.SWEEP_WAIT_MINUTES * 60000, 'it waits the limit and no longer');
  assert.match(waited.out, /^\*\*Step 7 of 7: Governance App\*\*\nStopped: the first sweep was still drawing parent issue #3 after 15 minutes \(https:\/\/github\.com\/example-owner\/example-repo\/actions\/runs\/9\)\.\n\n\*\*Next: open that run, then say toolkit governance once it ends\.\*\*$/m);
  assert.doesNotMatch(waited.out, /setup --wait/, 'the stop line names no further wait');
  assert.deepEqual(journey.ownerTextProblems(waited.out), []);
});

test('setup --wait on a step that is not running shows it at once; --wait takes no other argument', async t => {
  const ctx = pastStep5(t);
  const clock = waitClock();
  const readers = { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 3, stale: 0, update: 'node fixture-apply.cjs --apply' }), appReader: appAnswer(false), waitClock: clock };
  const shown = await setupRun(ctx, readers, ['setup', '--wait']);
  assert.equal(shown.code, 0, shown.out);
  assert.deepEqual(headings(shown.out), [6]);
  assert.deepEqual(clock.sleeps, []);
  for (const argv of [['setup', '--wait', '--json'], ['refresh', '--wait'], ['setup', '--wait', 'now']]) {
    const refused = await setupRun(ctx, readers, argv);
    assert.equal(refused.code, 2, argv.join(' '));
    assert.match(refused.out, /^Usage: /, argv.join(' '));
  }
});

test('setup --wait that started on step 5 shows every step it passed: step 5 done, step 6, then step 7 (G2 round 1 M1)', async t => {
  const ctx = merged(t);
  const lock = finishing.claim(ctx.registryOptions, ctx.id);
  assert.ok(lock, 'another setup run holds the lock');
  let sleeps = 0;
  const clock = { at: Date.now(), now() { return this.at; }, async sleep(ms) { sleeps += 1; this.at += ms; if (sleeps === 1) lock.release(); } };
  const seeds = [];
  const run = { status: 'in_progress', conclusion: '', url: 'https://github.com/example-owner/example-repo/actions/runs/9', created_at: new Date().toISOString() };
  // The App already reads back (set up again after a turn-off that kept it), so the pass that finishes
  // step 5 also passes step 6 and starts the first sweep.
  const readers = { rulesetReader: () => ({ ok: false, reason: 'plan-has-no-rulesets' }), protectionReader: () => ({ ok: false, reason: 'plan-has-no-protection' }), securityReader: freeSecurity(ctx),
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appAnswer(true),
    parentHolder: () => (seeds.length ? { holder: 'toolkit-setup' } : null), parentSeed: (root, catalogue) => { seeds.push(catalogue); return { ok: true }; },
    sweepStarter: () => ({ ok: true }), sweepRunReader: () => run, parentPageReader: () => 'Programme parent.', waitClock: clock };
  const before = await setupRun(ctx, readers);
  assert.match(before.out, /^Running: another governance setup run is working here\./m, before.out);
  const waited = await setupRun(ctx, readers, ['setup', '--wait']);
  assert.equal(waited.code, 0, waited.out);
  assert.deepEqual(headings(waited.out).filter(number => number >= 5), [5, 6, 7], waited.out);
  assert.match(waited.out, /^Done: security settings on and read back\./m, "step 5's done line reaches the owner");
  assert.match(waited.out, /^Running: the first sweep is drawing parent issue #3\./m);
  assert.match(waited.out, /setup --wait once/, 'step 7 gets its own wait from its own Agents line');
  assert.equal(sleeps, 1, 'the wait ended on the pass that left step 5');
});

test('setup --wait has one limit for the whole wait, however the running step reads (G2 round 1 M1)', async t => {
  const ctx = merged(t);
  const lock = finishing.claim(ctx.registryOptions, ctx.id);
  t.after(() => lock.release());
  const clock = waitClock();
  const readers = { waitClock: clock, permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }) };
  // The owner first saw step 5 Running (step 4 read back once with it); the agent then starts the wait.
  assert.match((await setupRun(ctx, readers)).out, /^Running: another governance setup run is working here./m);
  const waited = await setupRun(ctx, readers, ['setup', '--wait']);
  assert.equal(waited.code, 2, waited.out);
  assert.equal(clock.sleeps.reduce((sum, ms) => sum + ms, 0), journey.SWEEP_WAIT_MINUTES * 60000);
  assert.match(waited.out, /^Stopped: another governance setup run was still working here after 15 minutes\.\n\n\*\*Next: say toolkit governance once it ends\.\*\*$/m);
});

test('step 4 names whatever the required checks are called, quoted, and never stops on them (G2 delta 1 DM1)', () => {
  const { ownerFormat } = require(path.join(scripts, 'toolkit-owner-format.cjs'));
  // Each check name with the exact quoted form the owner reads (a * shows escaped, never as bold).
  for (const shown of [[['validate', '"validate"']], [['Build. Test', '"Build. Test"'], ['lint! then test.', '"lint! then test."'], ['a**b', String.raw`"a\*\*b"`]]]) {
    const checks = shown.map(([name]) => name);
    const lines = journey.pullRequestLines({ url: 'https://github.com/example-owner/example-repo/pull/4', parent: 3, checks, sweep: true }, { slug: 'example-owner/example-repo' });
    const text = lines.join('\n');
    for (const [name, quoted] of shown) assert.ok(text.includes(quoted), name);
    assert.deepEqual(ownerFormat.longLines(text), [], checks.join(', '));
    assert.deepEqual(journey.ownerTextProblems(text), [], checks.join(', '));
    assert.match(text, /^Running: waiting for its checks, then Toolkit's merge card asks you\.$/m, 'the step reaches its Running line');
  }
});

// ---- step 7 against an App made before a permission joined Toolkit's list -----------------------

const { permissionText } = require(path.join(scripts, 'toolkit-governance-app.cjs'));
const ACTIONS_LESS = Object.fromEntries(Object.entries(ALL_PERMISSIONS).filter(([name]) => name !== 'actions'));
function sweepWorld(appReader) {
  const world = { starts: 0, seeds: 0, run: null, refused: false };
  world.readers = reader => ({ permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: reader || appReader, parentHolder: () => (world.seeds ? { holder: 'toolkit-setup' } : null),
    parentSeed: () => { world.seeds += 1; return { ok: true }; }, sweepStarter: () => { world.starts += 1; return { ok: true }; }, sweepRunReader: () => world.run,
    sweepRefusal: () => world.refused, parentPageReader: () => 'Programme parent.' });
  return world;
}
const failedRun = () => ({ status: 'completed', conclusion: 'failure', url: 'https://github.com/example-owner/example-repo/actions/runs/7', created_at: new Date().toISOString() });

for (const [label, own, said, steps] of [
  ['lacks a permission', ACTIONS_LESS, /Actions read-only is missing/, 2],
  ['has a permission waiting to be accepted', ALL_PERMISSIONS, /Actions read-only waits to be accepted/, 1],
]) test(`step 7 stops before the parent and the first sweep when the App ${label}, then carries on from there once it is accepted`, async t => {
  const ctx = pastStep5(t);
  const world = sweepWorld(appOnGitHub({ granted: ACTIONS_LESS, own }));
  const stopped = await setupRun(ctx, world.readers());
  assert.match(stopped.out, said);
  assert.match(stopped.out, /^\*\*Step 7 of 7: Governance App\*\*\nStopped: [^\n]+\.$/m);
  assert.equal((stopped.out.match(/^\d\. /gm) || []).length, steps, stopped.out);
  assert.match(stopped.out.split('\nAgents:')[0].trim().split('\n').at(-1), /^\*\*Next: [^\n]+, then say done\.\*\*$/);
  assert.deepEqual([world.seeds, world.starts], [0, 0], 'nothing is written or started for an App GitHub would refuse');
  assert.deepEqual(journey.ownerTextProblems(stopped.out), []);
  // Step 6 is said once, as the run passes it, not again on each run the App still stops (PR 2138 G2 L5).
  assert.deepEqual(headings(stopped.out), [6, 7]);
  assert.deepEqual(headings((await setupRun(ctx, world.readers())).out), [7]);
  const accepted = await setupRun(ctx, world.readers(appOnGitHub()));
  assert.match(accepted.out, /^Running: the first sweep is drawing parent issue #3\./m);
  assert.doesNotMatch(accepted.out, /could not be checked/);
  assert.deepEqual([world.seeds, world.starts], [1, 1]);
  assert.deepEqual(headings(accepted.out), [7], 'no earlier step runs again');
});

test('a setup whose first sweep already failed for the permission starts a fresh sweep as soon as it is accepted', async t => {
  const ctx = pastStep5(t);
  const world = sweepWorld();
  await setupRun(ctx, world.readers(appOnGitHub()));
  assert.equal(world.starts, 1);
  world.run = failedRun();
  const stopped = await setupRun(ctx, world.readers(appOnGitHub({ granted: ACTIONS_LESS })));
  assert.match(stopped.out, /Actions read-only is missing/);
  const accepted = await setupRun(ctx, world.readers(appOnGitHub()));
  assert.match(accepted.out, /^Running: the first sweep is drawing parent issue #3\./m);
  assert.equal(world.starts, 2, 'the failed run is not shown again: a fresh sweep starts at once');
  assert.equal(world.seeds, 1, 'the parent state is written once');
});

test('a personal account says its permissions were not checked, and a sweep GitHub refuses for one gives the two steps', async t => {
  const ctx = pastStep5(t);
  const world = sweepWorld(appOnGitHub({ type: 'User' }));
  const started = await setupRun(ctx, world.readers());
  assert.match(started.out, /^The App's permissions could not be checked: GitHub shows a personal account's App permissions only on its own pages\.$/m);
  assert.equal(started.out.split('\n').find(line => line.includes(' can look: ')),
    `The GitHub account example-owner can look: find the App with Client ID Iv23fixtureClientId0 (named example-repo-governance unless its name was changed), then check that its own settings (https://github.com/settings/apps) and its installation (https://github.com/settings/installations) both list ${permissionText()}.`);
  assert.equal(world.starts, 1, 'the first sweep is the proof');
  assert.deepEqual(journey.ownerTextProblems(started.out), []);
  world.run = failedRun();
  world.refused = true;
  const refused = await setupRun(ctx, world.readers());
  assert.equal(refused.code, 2);
  assert.match(refused.out, /^Stopped: GitHub refused the first sweep's sign-in, because the App's installation has not accepted every permission Toolkit asks for \(https:[^)]+\/runs\/7\)\./m);
  assert.match(refused.out, /^1\. As the GitHub account example-owner, find the App with Client ID Iv23fixtureClientId0 [^\n]* and add any that are not there [^\n]*Actions read-only[^\n]*\n2\. Accept the new permissions on the same App's installation page/m);
  assert.deepEqual(journey.ownerTextProblems(refused.out), []);
  assert.deepEqual(headings((await setupRun(ctx, world.readers())).out), [7], 'a run after the refused sweep does not repeat step 6');
  assert.equal(world.starts, 2, 'done starts a fresh sweep');
  // Another failure keeps its own line, and still says the permissions were not checked.
  world.run = failedRun();
  world.refused = false;
  const other = await setupRun(ctx, world.readers());
  assert.match(other.out, /^Stopped: the first sweep finished \(failure\) without drawing parent issue #3/m);
  assert.match(other.out, /could not be checked/);
});

test('GitHub\'s own refusal is read from the failed run\'s annotations, and nothing else counts as one', () => {
  const { sweepRefusedPermission } = require(path.join(scripts, 'toolkit-governance-steps.cjs'));
  const slug = 'example-owner/example-repo';
  const { response } = require('./fixtures/programme-sweep/refused-mint.json');
  const github = message => ([url]) => {
    if (url.startsWith(`repos/${slug}/actions/runs/7/jobs`)) return { ok: true, value: { jobs: [{ id: 5, conclusion: 'failure' }, { id: 6, conclusion: 'skipped' }] } };
    if (url.startsWith(`repos/${slug}/check-runs/5/annotations`)) return { ok: true, value: [{ message: 'Process completed with exit code 1.' }, { message }] };
    return assert.fail(url);
  };
  assert.equal(sweepRefusedPermission(slug, failedRun(), { reader: github(`${response.message} - https://docs.github.com/rest`) }), true);
  assert.equal(sweepRefusedPermission(slug, failedRun(), { reader: github('A JSON web token could not be decoded') }), false);
  assert.equal(sweepRefusedPermission(slug, failedRun(), { reader: () => ({ ok: false, reason: 'gh-request-failed' }) }), false);
  assert.equal(sweepRefusedPermission(slug, { url: 'https://example.com/x' }, { reader: () => assert.fail('no read') }), false);
});
