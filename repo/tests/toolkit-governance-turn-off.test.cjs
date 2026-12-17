'use strict';

// Turning governance off (toolkit-governance-turnoff.cjs): one Turn off / Keep on card, Toolkit's own
// rulesets removed first, one pull request that deletes every Toolkit file still Toolkit's own text,
// this clone's own no once it merged, then the Governance App card; and the same turn-off from
// `remove toolkit` by repository name. Rows T1 to T12, L10, L11, L13 and R1 to R5, L12 of the setup
// closure matrix. Fixtures only: fake GitHub, scratch repositories, no network.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const turnoff = require(path.join(scripts, 'toolkit-governance-turnoff.cjs'));
const journey = require(path.join(scripts, 'toolkit-governance-journey.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const governanceApp = require(path.join(scripts, 'toolkit-governance-app.cjs'));
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const hostile = require('./support/hostile-inputs.cjs');
const { recordMerged, recordAbsent, commitFixture } = require('./toolkit-governed-fixture-support.cjs');

const SLUG = 'example-owner/example-repo';
const SESSION = 'session-turn-off';
const RULESETS = () => [{ id: 1, name: 'Toolkit: protected default branch' }, { id: 2, name: 'Toolkit: no force pushes' }, { id: 3, name: 'Toolkit: keep programme state' }, { id: 4, name: 'Owner: release branches' }];

// A governed repository, its programme file merged on the default branch and read back here.
function governed(t, name = 'example-repo') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-turn-off-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, name);
  fs.mkdirSync(path.join(repo, '.github'), { recursive: true });
  childProcess.execFileSync('git', ['init', '--quiet', repo], { windowsHide: true });
  childProcess.execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://github.com/${SLUG}.git`], { windowsHide: true });
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), JSON.stringify({
    schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled', parents: [{ issue: 3, record_prefix: 'INT-A-' }],
    store: { kind: 'github', repository: 'example-owner/example-store', branch: 'main', path: 'state/' }, required_checks: [],
  }));
  const registryOptions = { registryPath: path.join(root, 'state', 'repository-governance.v1.json'), testOnly: true };
  recordMerged(repo, { registryPath: registryOptions.registryPath, commit: commitFixture(repo) });
  const id = governance.governanceState(repo, registryOptions).repository_id;
  return { root, repo, registryOptions, id };
}

// The turn-off pull request merged: the default branch has no programme file now, read back fresh.
function mergedOff(ctx) {
  fs.rmSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'));
  commitFixture(ctx.repo);
  recordAbsent(ctx.repo, { registryPath: ctx.registryOptions.registryPath });
}

// GitHub as the turn-off reads and changes it; `events` keeps the order of every write.
function world({ app = true, kept = [] } = {}) {
  const w = { events: [], rulesets: RULESETS(), open: [], outcome: 'open', app, kept };
  w.transport = {
    canWrite: () => true,
    list: () => w.open,
    publishOff: slug => {
      w.events.push(['publishOff', slug]);
      w.open = [{ repository: slug, number: 9, head: 'd'.repeat(40), url: `https://github.com/${slug}/pull/9`, state: 'open', answer: 'no' }];
      return { number: 9, head: 'd'.repeat(40), kept: w.kept };
    },
    publish: () => { throw new Error('no turn-on here'); },
    read: () => w.open[0],
    outcome: () => w.outcome,
  };
  w.rulesetHelpers = {
    list: () => ({ ok: true, rulesets: w.rulesets.map(entry => ({ ...entry })) }),
    remove: (slug, id) => { w.events.push(['removeRuleset', w.rulesets.find(entry => entry.id === id)?.name]); w.rulesets = w.rulesets.filter(entry => entry.id !== id); return { ok: true }; },
  };
  w.appReader = args => {
    const kind = /\/actions\/(variables|secrets)\?/.exec(args[0])?.[1];
    if (!kind) return { ok: true, value: { owner: { type: 'User' } } };
    const name = kind === 'variables' ? governanceApp.APP.variable : governanceApp.APP.secret;
    return { ok: true, value: { total_count: w.app ? 1 : 0, [kind]: w.app ? [{ name }] : [] } };
  };
  w.appRemover = slug => { w.events.push(['removeApp', slug]); w.app = false; return { ok: true, installation: w.installation || 'removed' }; };
  return w;
}

async function cli(ctx, w, argv, extra = {}) {
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  let out = '', err = '';
  const app = new ToolkitGovernanceCli({
    stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, cwd: ctx.repo, interactive: false,
    registryOptions: ctx.registryOptions, refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null, environment: { TOOLKIT_HOST_SESSION: SESSION },
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: w.appReader, appRemover: w.appRemover,
    rulesetReader: () => ({ ok: false, reason: 'plan-has-no-rulesets' }), rulesetCreator: () => ({ ok: true, id: 1 }), stateRulesetCreator: () => ({ ok: false, reason: 'not expected' }),
    protectionReader: () => ({ ok: false, reason: 'plan-has-no-protection' }), securityReader: () => ({ ok: false, reason: 'gh-unavailable' }),
    proposalTransport: w.transport, offRulesets: w.rulesetHelpers, ...extra,
  });
  const code = await app.main(argv);
  return { code, out, err };
}

// The owner's reply to the card shown last in this session, with its one-use ticket.
function replier(ctx, w) {
  const epochs = new gate.SessionEpochs({ registryOptions: ctx.registryOptions });
  epochs.start(SESSION, 'startup', ctx.id);
  const tickets = new BankTickets({ registryOptions: ctx.registryOptions });
  return (answer, extra) => {
    const reference = tickets.pendingFor(SESSION, epochs.get(SESSION)).bank_reference;
    return cli(ctx, w, ['setup', '--answers', `${reference}: ${answer}`, '--ticket', tickets.issue(SESSION, epochs.get(SESSION))], extra);
  };
}
// GitHub Free's security settings, as the finish reads them back.
const freeSecurity = ctx => () => ({ ok: true, binding: { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') }, visibility: 'private', allow_auto_merge: false, delete_branch_on_merge: 'enabled', alerts: 'enabled', security_updates: 'enabled',
  secret_scanning: 'not-on-plan', push_protection: 'not-on-plan', code_scanning: 'not-on-plan', private_reporting: 'not-on-plan', advanced_codeql: null });
const ownerText = out => out.split('\nAgents:')[0];
const localNo = ctx => fs.existsSync(governance.localNoPath(ctx.repo));

test('off shows the Turn off / Keep on card and writes nothing; Keep on writes nothing (T1, T1c, T8)', async t => {
  const ctx = governed(t);
  const w = world();
  const reply = replier(ctx, w);
  const shown = await cli(ctx, w, ['off']);
  assert.equal(shown.code, 0, shown.err + shown.out);
  assert.match(shown.out, /^\*\*Turn off governance, step 1 of 2: Pull request\*\*$/m);
  assert.match(shown.out, /^1\. \*\*Question: Turn off governance for [^*\n]+\?\*\*\n {3}- \*\*A\. Turn off \(recommended\):\*\* [^\n]+\n {3}- \*\*B\. Keep on:\*\* [^\n]+$/m);
  assert.deepEqual(journey.ownerTextProblems(ownerText(shown.out)), []);
  assert.deepEqual(w.events, [], 'no pull request and no ruleset change yet');
  const kept = await reply('Keep on');
  assert.match(kept.out, /^Kept on\. Nothing changed\.$/m);
  assert.deepEqual(w.events, []);
  assert.equal(new turnoff.TurnOffRecords({ registryOptions: ctx.registryOptions }).get(ctx.id), null);
});

test('each turn-off card asks in the owner\'s question shape: numbered bold question, one bold-lettered bullet per choice with its reason', () => {
  const slug = 'example-owner/example-repo';
  const expected = {
    pr: [`1. **Question: Turn off governance for ${slug}?**`, 'Turn off (recommended)', 'Keep on'],
    closed: ['1. **Question: Put Toolkit\'s rulesets back?**', 'Keep on (put them back) (recommended)', 'Turn off (a new pull request)'],
    app: [`1. **Question: Keep the Governance App on ${slug}?**`, 'Keep it (recommended)', 'Remove it'],
  };
  for (const [name, [question, ...labels]] of Object.entries(expected)) {
    const lines = turnoff.cardLines(turnoff.STEPS[name], { slug, url: `https://github.com/${slug}/pull/7` });
    const block = lines.find(line => line.startsWith('1. **Question: ')).split('\n');
    assert.equal(block[0], question, name);
    assert.deepEqual(block.slice(1).map(line => /^ {3}- \*\*[AB]\. (.+?):\*\* \S/.exec(line)?.[1]), labels, name);
    assert.deepEqual(journey.ownerTextProblems(lines.join('\n')), [], name);
    assert.deepEqual(require(path.join(__dirname, '..', 'scripts', 'toolkit-owner-format.cjs')).ownerFormat.longLines(lines.join('\n')), [], name);
  }
  // The rule that holds either way stays one short line above the question; what to do next is last.
  const card = turnoff.cardLines(turnoff.STEPS.pr, { slug });
  assert.equal(card[card.findIndex(line => line.startsWith('1. **Question: ')) - 1], 'The store, parent issue and its tasks stay.');
  assert.deepEqual(card.slice(-2), ['', '**Next: answer A or B.**']);
});

test('Turn off removes only Toolkit\'s three rulesets, reads them back gone, then opens the one pull request (T1b, T11)', async t => {
  const ctx = governed(t);
  const w = world();
  const reply = replier(ctx, w);
  await cli(ctx, w, ['off']);
  const off = await reply('A');
  assert.equal(off.code, 0, off.err + off.out);
  assert.deepEqual(w.events, [['removeRuleset', 'Toolkit: protected default branch'], ['removeRuleset', 'Toolkit: no force pushes'], ['removeRuleset', 'Toolkit: keep programme state'], ['publishOff', SLUG]]);
  assert.deepEqual(w.rulesets.map(entry => entry.name), ['Owner: release branches'], 'the owner\'s own ruleset stays');
  assert.match(off.out, /^Running: https:\/\/github\.com\/example-owner\/example-repo\/pull\/9 is waiting for its checks, then Toolkit's merge card asks you\.$/m);
  assert.match(off.out, /^Agents: this line is for you alone\. .*pull request #9 .*run node "[^"]+toolkit-governance\.cjs" off/m);
  assert.deepEqual(journey.ownerTextProblems(ownerText(off.out)), []);
  assert.doesNotMatch(ownerText(off.out), /gh |other repositor|Show the owner/i, 'T8: no command, other repository or agent wording for the owner');
  // While it is open, off says so again and writes nothing.
  const again = await cli(ctx, w, ['off']);
  assert.match(again.out, /^Running: https:\/\/github\.com\/example-owner\/example-repo\/pull\/9 is waiting/m);
  assert.equal(w.events.length, 4);
});

test('a ruleset that will not go stops the turn-off before any pull request (T11)', async t => {
  const ctx = governed(t);
  const w = world();
  w.rulesetHelpers.remove = () => ({ ok: false, reason: 'forbidden' });
  const reply = replier(ctx, w);
  await cli(ctx, w, ['off']);
  const stopped = await reply('Turn off');
  assert.equal(stopped.code, 2);
  assert.match(stopped.out, /^Stopped: Toolkit's rulesets could not be removed \(forbidden\)\.\n\n\*\*Next: /m);
  assert.deepEqual(w.events.filter(event => event[0] === 'publishOff'), []);
});

test('a reply with no live ticket, or one for another step, is refused and the card asked again (T1d)', async t => {
  const ctx = governed(t);
  const w = world();
  const reply = replier(ctx, w);
  await cli(ctx, w, ['off']);
  const forged = await cli(ctx, w, ['setup', '--answers', 'x: Turn off', '--ticket', 'f'.repeat(32)]);
  assert.match(forged.err, /No live reply ticket from the owner/);
  const other = await reply('2A');
  assert.match(other.out, /answers step 2, but this is step 1/);
  for (const text of ['yes', 'Turn off and keep on', 'C', '']) assert.throws(() => journey.parseStep(turnoff.STEPS.pr, text), journey.AnswerError, text);
  hostile.expectDefaultDeny(assert, text => { try { journey.parseStep(turnoff.STEPS.pr, text); return true; } catch { return false; } }, hostile.cases(hostile.FAMILIES));
  assert.deepEqual(w.events, []);
});

test('already off, or nothing decided: off writes nothing (T2, T3)', async t => {
  const off = governed(t);
  const file = path.join(off.repo, '.github', 'toolkit-programme.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' }));
  recordMerged(off.repo, { registryPath: off.registryOptions.registryPath, commit: commitFixture(off.repo) });
  const w = world();
  const already = await cli(off, w, ['off']);
  assert.match(already.out, /^Governance is already off for example-owner\/example-repo\. Nothing changed\.$/m);
  const undecided = governed(t, 'undecided-repo');
  fs.rmSync(path.join(undecided.repo, '.github', 'toolkit-programme.json'));
  commitFixture(undecided.repo);
  recordAbsent(undecided.repo, { registryPath: undecided.registryOptions.registryPath });
  // Nothing decided: off shows what setup shows there (its step 1, or its one line while GitHub is unread).
  const step1 = await cli(undecided, w, ['off']);
  const viaSetup = await cli(undecided, w, ['setup']);
  assert.equal(step1.out, viaSetup.out);
  assert.doesNotMatch(step1.out, /Turn off governance/);
  assert.equal(new turnoff.TurnOffRecords({ registryOptions: undecided.registryOptions }).get(undecided.id), null);
  assert.deepEqual(w.events, []);
});

test('once merged, this clone keeps its own no and the App card follows; Keep it changes nothing; another clone still asks (T5, L10)', async t => {
  const ctx = governed(t);
  const w = world();
  const reply = replier(ctx, w);
  await cli(ctx, w, ['off']);
  await reply('Turn off');
  w.outcome = 'merged';
  mergedOff(ctx);
  const after = await cli(ctx, w, ['off']);
  assert.equal(after.code, 0, after.err + after.out);
  assert.match(after.out, /^Done: merged\. Governance is off, and this copy of the repository keeps your no\.$/m);
  assert.match(after.out, /^\*\*Turn off governance, step 2 of 2: Governance App\*\*$/m);
  assert.ok(localNo(ctx), 'this clone keeps its no');
  assert.equal(governance.governanceState(ctx.repo, ctx.registryOptions).rule, 'L1');
  // A second clone of the same repository has no no of its own.
  const other = governed(t, 'second-clone');
  fs.rmSync(path.join(other.repo, '.github', 'toolkit-programme.json'));
  commitFixture(other.repo);
  recordAbsent(other.repo, { registryPath: other.registryOptions.registryPath });
  assert.equal(governance.governanceState(other.repo, other.registryOptions).state, 'UNDECIDED');
  const keep = await reply('Keep it');
  assert.match(keep.out, /^Done: kept\.$/m);
  assert.deepEqual(w.events.filter(event => event[0] === 'removeApp'), []);
  assert.equal(new turnoff.TurnOffRecords({ registryOptions: ctx.registryOptions }).get(ctx.id), null);
});

// Owner rerun 2 Dec 2026: each card numbers its one question 1, so the App card (step 2 of 2) takes 1A,
// the form its card shows; a number naming another card is still refused.
test('in chat, the App card takes what it shows: 1A (its question\'s own number) keeps the App; 3A is refused (owner rerun 2 Dec 2026)', async t => {
  const ctx = governed(t);
  const w = world();
  const reply = replier(ctx, w);
  await cli(ctx, w, ['off']);
  await reply('1A');
  w.outcome = 'merged';
  mergedOff(ctx);
  const card = await cli(ctx, w, ['off']);
  assert.match(card.out, /^\*\*Turn off governance, step 2 of 2: Governance App\*\*$/m);
  assert.match(card.out, /^1\. \*\*Question: Keep the Governance App on /m);
  const other = await reply('3A');
  assert.match(other.out, /"3A" answers step 3, but this is step 2\. .*Nothing was written\./);
  const keep = await reply('1A');
  assert.match(keep.out, /^Done: kept\.$/m);
  assert.deepEqual(w.events.filter(event => event[0] === 'removeApp'), []);
});

test('Remove it takes the repository off the App\'s installation and deletes its variable and secret; only GitHub\'s refusal links the installations page; no App: done without asking (T6, T7, M3)', async t => {
  const ctx = governed(t);
  const w = world();
  const reply = replier(ctx, w);
  await cli(ctx, w, ['off']);
  await reply('Turn off');
  w.outcome = 'merged';
  mergedOff(ctx);
  await cli(ctx, w, ['off']);
  const removed = await reply('Remove it');
  assert.equal(removed.code, 0, removed.err + removed.out);
  assert.deepEqual(w.events.at(-1), ['removeApp', SLUG]);
  assert.match(removed.out, /^Done: took example-owner\/example-repo off the Governance App's installation and removed the App's variable and secret from it\. The App itself stays, with its other repositories\.$/m);
  assert.doesNotMatch(removed.out, /settings\/installations/, 'no step for the owner when Toolkit took it off');
  // The App's last repository: GitHub refuses, so the owner uninstalls it.
  const last = governed(t, 'last-repository');
  const w3 = world();
  w3.installation = 'last';
  const reply3 = replier(last, w3);
  await cli(last, w3, ['off']);
  await reply3('Turn off');
  w3.outcome = 'merged';
  mergedOff(last);
  await cli(last, w3, ['off']);
  const refused = await reply3('Remove it');
  assert.match(refused.out, /^Done: removed the App's variable and secret from this repository\. It was the App's last repository, which GitHub does not let Toolkit take off: to finish, open https:\/\/github\.com\/settings\/installations and click Configure, then Uninstall, next to the App\.$/m);
  assert.deepEqual(journey.ownerTextProblems(ownerText(removed.out)), []);
  // No App on the repository: step 2 is done without a card.
  const bare = governed(t, 'no-app');
  const w2 = world({ app: false });
  const reply2 = replier(bare, w2);
  await cli(bare, w2, ['off']);
  await reply2('Turn off');
  w2.outcome = 'merged';
  mergedOff(bare);
  const none = await cli(bare, w2, ['off']);
  assert.match(none.out, /^Done: no App on example-owner\/example-repo\.$/m);
  assert.doesNotMatch(none.out, /Keep it or remove it/);
});

test('a turn-off pull request closed unmerged says protection is off: Keep on puts the rulesets back, Turn off opens a new one (T12)', async t => {
  const ctx = governed(t);
  const w = world();
  const reply = replier(ctx, w);
  await cli(ctx, w, ['off']);
  await reply('Turn off');
  w.outcome = 'closed';
  w.open = [];
  const closed = await cli(ctx, w, ['off']);
  assert.match(closed.out, /^The turn-off pull request https:\/\/github\.com\/example-owner\/example-repo\/pull\/9 was closed without merging, so governance is still on for example-owner\/example-repo but Toolkit's rulesets are off\.$/m);
  assert.match(closed.out, /^1\. \*\*Question: Put Toolkit's rulesets back\?\*\*\n {3}- \*\*A\. Keep on \(put them back\) \(recommended\):\*\* [^\n]+\n {3}- \*\*B\. Turn off \(a new pull request\):\*\* [^\n]+$/m);
  const back = await reply('Keep on', { securityReader: freeSecurity(ctx) });
  assert.match(back.out, /^Done: Toolkit's rulesets are back on\. Governance stays on\.$/m, back.out + back.err);
  assert.equal(new turnoff.TurnOffRecords({ registryOptions: ctx.registryOptions }).get(ctx.id), null);
  // The other answer opens a new pull request.
  await cli(ctx, w, ['off']);
  await reply('Turn off');
  w.outcome = 'closed';
  w.open = [];
  await cli(ctx, w, ['off']);
  const before = w.events.filter(event => event[0] === 'publishOff').length;
  await reply('B');
  assert.equal(w.events.filter(event => event[0] === 'publishOff').length, before + 1);
});

test('a no with no programme file keeps the no in this clone only: no pull request, nothing added (L13)', async t => {
  const ctx = governed(t, 'never-governed');
  fs.rmSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'));
  commitFixture(ctx.repo);
  recordAbsent(ctx.repo, { registryPath: ctx.registryOptions.registryPath });
  const w = world();
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  let out = '';
  const app = new ToolkitGovernanceCli({ stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { out += text; return true; } }, cwd: ctx.repo, interactive: true, ask: async () => '',
    registryOptions: ctx.registryOptions, refresh: () => ({ refreshed: true }), environment: {}, proposalTransport: w.transport, offRulesets: w.rulesetHelpers });
  const code = await app.main(['disable']);
  assert.equal(code, 0, out);
  assert.match(out, /^Governance stays off in this copy of the repository, and nothing was added to it\. Say toolkit governance any time to set it up\.$/m);
  assert.ok(localNo(ctx));
  assert.deepEqual(w.events, []);
  assert.equal(childProcess.execFileSync('git', ['-C', ctx.repo, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }), '', 'nothing to commit');
  assert.equal(governance.governanceState(ctx.repo, ctx.registryOptions).rule, 'L1');
});

test('a turn-on merge read back drops this clone\'s earlier no (L11)', async t => {
  const ctx = governed(t);
  // An earlier no, then the setup pull request merged with the setup answers kept here.
  governance.writeLocalNo(ctx.repo);
  new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).keep(ctx.id, { governance: 'yes', task_auto_merge: 'off', protection: 'done' });
  const w = world({ app: false });
  await cli(ctx, w, ['setup'], { permissionsChecker: () => ({ checked: true, host: 'claude', missing: 1, stale: 0, update: 'node fixture.cjs' }) });
  assert.equal(localNo(ctx), false);
  assert.equal(governance.governanceState(ctx.repo, ctx.registryOptions).rule, 'M1');
});

test('the turn-off deletes only files still Toolkit\'s own text; one the owner changed stays and is named (T9, T10)', () => {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const plain = require('../../skills/secure-ci-cd/scripts/install-plain-text-check.cjs');
  const guard = require('../../skills/secure-ci-cd/scripts/install-personal-data-guard.cjs');
  const template = name => fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'secure-ci-cd', 'templates', 'github-actions', name), 'utf8');
  const files = {
    '.github/toolkit-programme.json': '{}',
    '.github/plain-text.json': `${JSON.stringify(plain.STARTING_CONFIG, null, 2)}\n`,
    '.github/plain-text-baseline.json': '{"entries":[]}\n',
    '.github/scripts/plain-text-check.cjs': plain.vendoredText(),
    '.github/workflows/plain-text.yml': template('plain-text.yml'),
    '.github/workflows/personal-data-guard.yml': guard.workflowText('personal-data-guard', template('personal-data-guard.yml')),
    '.github/personal-data-guard.json': guard.configText('personal-data'),
    '.github/dependabot.yml': security.renderDependabotConfig([['npm', ['/']], ['github-actions', ['/']]]),
  };
  const all = turnoff.offFiles(name => (Object.hasOwn(files, name) ? files[name] : null));
  assert.deepEqual(all.kept, []);
  assert.deepEqual([...all.remove].sort(), Object.keys(files).sort());
  // T10: the owner's own plain-text settings stay with their baseline; an extra Dependabot line keeps that file.
  const edited = { ...files, '.github/plain-text.json': files['.github/plain-text.json'].replace('"banned_terms": []', '"banned_terms": ["XYZ"]'), '.github/dependabot.yml': `${files['.github/dependabot.yml']}# mine\n` };
  const some = turnoff.offFiles(name => (Object.hasOwn(edited, name) ? edited[name] : null));
  assert.deepEqual([...some.kept].sort(), ['.github/dependabot.yml', '.github/plain-text.json']);
  assert.ok(!some.remove.includes('.github/plain-text-baseline.json') && !some.kept.includes('.github/plain-text-baseline.json'), 'the baseline stays with the owner\'s settings, unnamed');
  assert.ok(some.remove.includes('.github/toolkit-programme.json') && some.remove.includes('.github/scripts/plain-text-check.cjs'));
  // An unreadable file stays and is named, never guessed.
  const unread = turnoff.offFiles(name => (name === '.github/workflows/plain-text.yml' ? turnoff.UNREADABLE : Object.hasOwn(files, name) ? files[name] : null));
  assert.deepEqual(unread.kept, ['.github/workflows/plain-text.yml']);
  assert.deepEqual(turnoff.keptLines(['.github/plain-text.json']), ['Kept: .github/plain-text.json, which differs from Toolkit\'s own copy.']);
});

// GitHub's API as the proposal transport calls it through gh, for the real publishOff and read.
function fakeApi(files, { listing = [] } = {}) {
  const calls = [];
  const base = 'b'.repeat(40);
  let tree = null, pr = null;
  const run = args => {
    if (args[0] === 'auth') return '';
    const endpoint = args[1];
    const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET';
    calls.push([method, endpoint]);
    const json = value => JSON.stringify(value);
    if (endpoint === 'user') return json({ login: 'example-owner' });
    if (endpoint === `repos/${SLUG}`) return json({ default_branch: 'main' });
    if (endpoint === `repos/${SLUG}/git/ref/heads/main`) return json({ object: { sha: base } });
    const content = /^repos\/[^/]+\/[^/]+\/contents\/(.+)\?ref=/.exec(endpoint)?.[1];
    if (content === '.github/workflows') return json(listing.map(name => ({ type: 'file', name: name.split('/').pop() })));
    if (content) {
      if (!Object.hasOwn(files, content)) throw Object.assign(new Error('missing'), { code: 'PROPOSAL_NOT_FOUND' });
      return json({ type: 'file', encoding: 'base64', content: Buffer.from(files[content]).toString('base64') });
    }
    if (/\/git\/ref\/heads\/toolkit\/governance-off-/.test(endpoint)) throw Object.assign(new Error('missing'), { code: 'PROPOSAL_NOT_FOUND' });
    if (endpoint === `repos/${SLUG}/git/commits/${base}`) return json({ tree: { sha: 'c'.repeat(40) } });
    if (endpoint === `repos/${SLUG}/git/trees`) { tree = args; return json({ sha: 'e'.repeat(40) }); }
    if (endpoint === `repos/${SLUG}/git/commits`) return json({ sha: 'd'.repeat(40) });
    if (endpoint === `repos/${SLUG}/git/refs`) return json({});
    if (endpoint === `repos/${SLUG}/pulls`) { pr = { number: 9, html_url: `https://github.com/${SLUG}/pull/9` }; return json(pr); }
    throw new Error(`unexpected ${endpoint}`);
  };
  const runner = (args, input) => { const out = run(args); if (args[1] === `repos/${SLUG}/git/trees`) calls.push(['TREE', input]); return out; };
  return { calls, run: runner, tree: () => calls.find(call => call[0] === 'TREE')?.[1] };
}

test('the off pull request deletes the programme file and each unchanged Toolkit file, and names the rest (T9, T10)', () => {
  const { GitHubProposalTransport } = require(path.join(scripts, 'toolkit-governance-proposal.cjs'));
  const plain = require('../../skills/secure-ci-cd/scripts/install-plain-text-check.cjs');
  const files = {
    '.github/toolkit-programme.json': '{"governance":"enabled"}',
    '.github/plain-text.json': `${JSON.stringify({ ...plain.STARTING_CONFIG, banned_terms: ['XYZ'] }, null, 2)}\n`,
    '.github/scripts/plain-text-check.cjs': plain.vendoredText(),
  };
  const api = fakeApi(files);
  const result = new GitHubProposalTransport({ run: api.run }).publishOff(SLUG);
  assert.equal(result.number, 9);
  assert.deepEqual(result.kept, ['.github/plain-text.json']);
  assert.deepEqual(api.tree().tree.map(entry => [entry.path, entry.sha]), [['.github/toolkit-programme.json', null], ['.github/scripts/plain-text-check.cjs', null]]);
  assert.ok(!api.calls.some(([method, endpoint]) => method === 'PUT' && endpoint.includes('toolkit-programme.json')), 'no disabled programme file is written');
});

test('remove toolkit and off make the same turn-off for one repository: same rulesets, same pull request (R5)', async t => {
  const ctx = governed(t);
  const viaOff = world();
  const reply = replier(ctx, viaOff);
  await cli(ctx, viaOff, ['off']);
  await reply('Turn off');
  const viaRemove = world();
  const result = turnoff.turnOffByName(SLUG, { transport: viaRemove.transport, rulesets: viaRemove.rulesetHelpers });
  assert.equal(result.ok, true);
  assert.deepEqual(viaRemove.events, viaOff.events);
});

// ---- remove toolkit (R1 to R4, L12) ---------------------------------------------------------------

// `remove toolkit` in a session Toolkit's session-start hook marked. `reply(answer)` is the owner's own
// reply to the plan's Turn governance off first?, sent with the one-use ticket the hook gives it.
function removal(t, governedList, { states = {}, transport = null, rulesets = null, records = null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-remove-off-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const remove = require(path.join(scripts, 'toolkit-remove.cjs'));
  const registryOptions = { userHome: home, testOnly: true };
  const epochs = new gate.SessionEpochs({ registryOptions });
  epochs.start(SESSION, 'startup');
  const lines = [], errors = [];
  const list = typeof governedList === 'function' ? governedList : () => governedList;
  const main = argv => remove.main([...argv, '--app', 'all'], {
    home, platform: 'linux', environment: { TOOLKIT_HOST_SESSION: SESSION }, scheduler: null, rules: null, parts: [], plugins: () => ({}),
    governed: list, programmeFileState: name => states[name] || 'on',
    ...(transport ? { transport } : {}), ...(rulesets ? { rulesets } : {}), ...(records ? { records } : {}), log: line => lines.push(line), error: line => errors.push(line),
  });
  const tickets = new BankTickets({ registryOptions });
  const code = () => /--confirm ([a-f0-9]{64})/.exec(lines.join('\n'))[1];
  const reply = answer => {
    const epoch = epochs.get(SESSION);
    const reference = tickets.pendingFor(SESSION, epoch).bank_reference;
    return main(['turn-off', '--confirm', code(), '--answers', `${reference}: ${answer}`, '--ticket', tickets.issue(SESSION, epoch)]);
  };
  return { main, lines, errors, home, registryOptions, reply, code, tickets };
}

test('the remove plan lists governed repositories and those not checked, with the one question; nothing is written (R1)', async t => {
  const w = world();
  const r = removal(t, [{ repository: 'example-owner/one', state: 'on' }, { repository: 'example-owner/two', state: 'on' }, { repository: 'example-owner/three', state: 'not-checked' }], { transport: w.transport, rulesets: w.rulesetHelpers });
  assert.equal(r.main(['plan']), 0, r.errors.join('\n'));
  const text = r.lines.join('\n');
  assert.match(text, /^- \*\*On:\*\* example-owner\/one and example-owner\/two\. Removing Toolkit leaves each as it is, unless you turn governance off first: one pull request each for you to merge$/m);
  assert.match(text, /^- \*\*Not checked:\*\* example-owner\/three \(GitHub could not be read just now\)$/m);
  // The question in the owner's shape: numbered and bold, one reasoned choice per bullet, none marked.
  assert.match(text, /^\n1\. \*\*Question: Turn governance off first\?\*\*\n {3}- \*\*A\. Turn off all:\*\* one turn-off pull request for each of the 2 repositories above, for you to merge\.\n {3}- \*\*B\. Choose which:\*\* name the ones to turn off \(owner\/name\); the rest stay on\.\n {3}- \*\*C\. Keep all on:\*\* governance stays as it is, and the repositories are left alone\.$/m);
  assert.doesNotMatch(text, /recommended/);
  assert.deepEqual(w.events, []);
});

// A fake GitHub per repository, for turn-offs of several at once.
function worlds(names) {
  const each = Object.fromEntries(names.map(name => [name, world()]));
  const of = slug => each[slug];
  return {
    each,
    transport: { canWrite: slug => of(slug).transport.canWrite(slug), list: slug => of(slug).transport.list(slug), publishOff: slug => of(slug).transport.publishOff(slug), read: (slug, n) => of(slug).transport.read(slug, n) },
    rulesets: { list: slug => of(slug).rulesetHelpers.list(slug), remove: (slug, id) => of(slug).rulesetHelpers.remove(slug, id) },
    events: () => names.flatMap(name => each[name].events.map(event => [name, ...event])),
  };
}

test('turn-off runs only on the owner\'s own reply with its ticket, for the list they saw; then apply holds until each reads off (R2, R4, M1)', async t => {
  const names = ['example-owner/one', 'example-owner/two'];
  const w = worlds(names);
  const states = { 'example-owner/one': 'on', 'example-owner/two': 'on' };
  const r = removal(t, names.map(repository => ({ repository, state: 'on' })), { states, transport: w.transport, rulesets: w.rulesets });
  assert.equal(r.main(['plan']), 0, r.errors.join('\n'));
  assert.match(r.lines.join('\n'), /Their own reply comes with a one-use ticket and the exact turn-off command/);
  const code = r.code();
  // An agent's own turn-off: no ticket, or a made-up one.
  assert.equal(r.main(['turn-off', '--confirm', code, '--answers', 'x: A']), 1);
  assert.equal(r.main(['turn-off', '--confirm', code, '--answers', 'x: A', '--ticket', 'f'.repeat(32)]), 1);
  assert.match(r.errors.at(-1), /^turn-off runs only with the owner's own reply to Turn governance off first\? and the one-use ticket/);
  assert.deepEqual(w.events(), [], 'M1: nothing removed and no pull request on an agent\'s command');
  // The owner's reply naming a repository not on the list turns nothing off, and their next reply answers.
  assert.equal(r.reply('B example-owner/other'), 1);
  assert.match(r.errors.at(-1), /^The answer is not A \(turn off all\), B with repositories from the list, or C \(keep all on\)/);
  assert.deepEqual(w.events(), []);
  // A ticket answers the plan it was given for: another plan code is refused.
  const epoch = new gate.SessionEpochs({ registryOptions: r.registryOptions }).get(SESSION);
  const reference = r.tickets.pendingFor(SESSION, epoch).bank_reference;
  assert.equal(r.main(['turn-off', '--confirm', 'a'.repeat(64), '--answers', `${reference}: A`, '--ticket', r.tickets.issue(SESSION, epoch)]), 1);
  assert.match(r.errors.at(-1), /^The list is not the one the owner answered/);
  assert.deepEqual(w.events(), []);
  r.lines.length = 0;
  r.main(['plan']);
  assert.equal(r.reply('Turn off all'), 0, r.errors.join('\n'));
  assert.deepEqual(w.events().filter(event => event[1] === 'publishOff').map(event => event[0]), names);
  assert.match(r.lines.join('\n'), /^Running: https:\/\/github\.com\/example-owner\/two\/pull\/9 is waiting for its checks/m);
  assert.match(r.lines.join('\n'), /^- Wait for the checks of .*\(no checks reported counts as passing\)/m);
  assert.match(r.lines.join('\n'), new RegExp(`^- Once each has merged, run apply --app all --confirm ${code} --turn-off example-owner/one,example-owner/two;`, 'm'));
  const held = r.main(['apply', '--confirm', code, '--turn-off', 'example-owner/one,example-owner/two']);
  assert.equal(held, 1);
  assert.match(r.lines.at(-1), /^Held: governance still reads on for example-owner\/one and example-owner\/two, so nothing was removed\./);
  states['example-owner/one'] = 'off'; states['example-owner/two'] = 'off';
  r.lines.length = 0;
  assert.equal(r.main(['apply', '--confirm', code, '--turn-off', 'example-owner/one,example-owner/two']), 0, r.errors.join('\n'));
  assert.match(r.lines.join('\n'), /^- \*\*Governance:\*\* example-owner\/one: turned off, its turn-off pull request merged$/m);
});

test('the remove plan\'s question takes what it shows: 1B with a name and 1. A answer it, other numbers do not (owner rerun 2 Dec 2026)', async t => {
  const names = ['example-owner/one', 'example-owner/two'];
  const w = worlds(names);
  const r = removal(t, names.map(repository => ({ repository, state: 'on' })), { transport: w.transport, rulesets: w.rulesets });
  assert.equal(r.main(['plan']), 0, r.errors.join('\n'));
  assert.match(r.lines.join('\n'), /^1\. \*\*Question: Turn governance off first\?\*\*$/m);
  // Another number, a doubled answer or a change of mind in one message, and every hostile shape: refused,
  // nothing turned off (G2 round 1 M1: after the card's 1, A and C were read as a prefix).
  const odd = text => [
    ...hostile.variants(`${text}\nC`).map(item => item.text),
    `${text}${String.fromCodePoint(0x200b)}`, `${text}${String.fromCodePoint(0x200b)} C`, `${text}${String.fromCodePoint(0xa0)}C`, text.replace(/[ABC]/, letter => String.fromCodePoint(0x410 + 'ABC'.indexOf(letter))),
    ...(/\d/.test(text) ? [text.replace(/\d/, digit => String.fromCodePoint(0xff10 + Number(digit)))] : []),
  ];
  const refused = [
    '2A', '2. A', '0A', '11A', '1A1', '1.. A', '1B', 'B', '1A 2A', '1A 1C', '1A, 1C', '1A or 1C', '1A, actually 1C', '1 A, no: 1 C', '1. A 1. C', '1A 1A', '1A please',
    '1C 1A', '1C A', 'A C', 'A, no wait, C', 'C A', 'A A', 'all of them, no keep all', 'turn off all and keep all on', 'A (keep all on)', 'B example-owner/two, actually A', '1B example-owner/two 2A',
    ...['A', '1A', '1. A', 'C', 'B example-owner/two'].flatMap(odd),
    ...hostile.cases(hostile.FAMILIES, ['text', 'shell']).map(item => item.text), 'A'.repeat(5000),
  ];
  for (const said of refused) {
    assert.equal(r.reply(said), 1, JSON.stringify(said));
    assert.match(r.errors.at(-1), /^The answer is not A \(turn off all\), B with repositories from the list, or C \(keep all on\)/, JSON.stringify(said));
  }
  assert.deepEqual(w.events(), [], 'nothing turned off');
  // The whole answer, as the card shows it: C keeps all on in each of its forms.
  for (const said of ['1C', '1 c', '1. C', 'C (keep all on)', 'keep all on.']) {
    r.lines.length = 0;
    r.main(['plan']);
    assert.equal(r.reply(said), 0, `${said}: ${r.errors.join('\n')}`);
    assert.match(r.lines.join('\n'), /^Kept on: example-owner\/one and example-owner\/two\. Nothing was turned off\.$/m, said);
  }
  assert.deepEqual(w.events(), []);
  r.lines.length = 0;
  r.main(['plan']);
  assert.equal(r.reply('1B example-owner/two'), 0, r.errors.join('\n'));
  assert.deepEqual(w.events().filter(event => event[1] === 'publishOff').map(event => event[0]), ['example-owner/two']);
  r.lines.length = 0;
  r.main(['plan']);
  assert.equal(r.reply('1. A'), 0, r.errors.join('\n'));
  // Turn off all: one is turned off now; two's open turn-off pull request is reused, never a second one.
  assert.deepEqual(w.events().filter(event => event[1] === 'publishOff').map(event => event[0]), names);
});

// G2 round 1 M1 (the reviewer's proof, kept): each answer on its own fresh plan, so none is read after
// an earlier refusal.
test('a doubled or other-number answer to Turn governance off first? removes no ruleset and opens no pull request (G2 round 1 M1)', async t => {
  const names = ['example-owner/one', 'example-owner/two'];
  for (const said of ['1A 2A', '1A 1C', '1A, actually 1C', '1. A 1. C', 'A, no wait, C']) {
    const w = worlds(names);
    const r = removal(t, names.map(repository => ({ repository, state: 'on' })), { transport: w.transport, rulesets: w.rulesets });
    assert.equal(r.main(['plan']), 0, r.errors.join('\n'));
    const code = r.reply(said);
    assert.deepEqual({ said, code, events: w.events() }, { said, code: 1, events: [] }, `${said}: refused, nothing turned off`);
  }
});

test('Keep all on writes nothing to GitHub, removal goes on, and each repository gets its one line; a clone\'s own no is untouched (R3, L12)', async t => {
  const w = world();
  const ctx = governed(t);
  governance.writeLocalNo(ctx.repo);
  const r = removal(t, [{ repository: 'example-owner/one', state: 'on' }], { transport: w.transport, rulesets: w.rulesetHelpers });
  r.main(['plan']);
  const code = /--confirm ([a-f0-9]{64})/.exec(r.lines.join('\n'))[1];
  r.lines.length = 0;
  assert.equal(r.main(['apply', '--confirm', code]), 0, r.errors.join('\n'));
  assert.match(r.lines.join('\n'), /^- \*\*Governance:\*\* example-owner\/one: stays on; its files and checks stay, only this computer's Toolkit went$/m);
  assert.deepEqual(w.events, []);
  assert.ok(localNo(ctx), 'the clone\'s own no stays');
});

const branchChanged = () => { throw Object.assign(new Error('branch changed'), { code: 'PROPOSAL_BRANCH_CHANGED' }); };
// GitHub's answer to the programme file read: on.
const onFile = () => ({ status: 0, stdout: JSON.stringify({ type: 'file', encoding: 'base64', content: Buffer.from('{"governance":"enabled"}').toString('base64') }) });

test('a by-name turn-off whose pull request fails after the rulesets came off is recorded, and a clone offers to put them back (M2)', async t => {
  const ctx = governed(t);
  assert.equal(turnoff.repositoryIdOf(SLUG), ctx.id, 'a record made by name is the one a clone reads');
  const w = world();
  w.transport.publishOff = branchChanged;
  const records = new turnoff.TurnOffRecords({ registryOptions: ctx.registryOptions });
  const result = turnoff.turnOffByName(SLUG, { transport: w.transport, rulesets: w.rulesetHelpers, records });
  assert.deepEqual(result, { ok: false, unprotected: true, reason: 'the turn-off pull request could not be opened (PROPOSAL_BRANCH_CHANGED)' });
  assert.deepEqual(records.get(ctx.id), { stage: 'unprotected' });
  const shown = await cli(ctx, w, ['off']);
  assert.match(shown.out, /^The turn-off did not finish, so governance is still on for example-owner\/example-repo but Toolkit's rulesets are off\.$/m);
  assert.match(shown.out, /^1\. \*\*Question: Put Toolkit's rulesets back\?\*\*$/m);
});

test('remove toolkit says a repository\'s protection is off: Stopped, then Protection off in the plan and Failed in the result, never Kept (M2)', async t => {
  const w = world();
  w.transport.publishOff = branchChanged;
  let r = null;
  r = removal(t, () => turnoff.governedRepositories({ known: [SLUG], run: onFile, records: new turnoff.TurnOffRecords({ registryOptions: r.registryOptions }) }), { transport: w.transport, rulesets: w.rulesetHelpers });
  r.main(['plan']);
  assert.equal(r.reply('A'), 1);
  assert.match(r.lines.join('\n'), /^Stopped: example-owner\/example-repo: the turn-off pull request could not be opened \(PROPOSAL_BRANCH_CHANGED\)\. Toolkit's rulesets on example-owner\/example-repo are off, so its default branch has no Toolkit protection until this turn-off finishes or they are put back\.$/m);
  assert.match(r.lines.join('\n'), /^- Tell the owner each Stopped line in plain words\. To finish example-owner\/example-repo, run plan again and ask again: an open turn-off pull request is reused, never a second one\. To keep one on instead, say toolkit governance in a copy of it/m);
  r.lines.length = 0;
  r.main(['plan']);
  assert.match(r.lines.join('\n'), /^- \*\*Protection off:\*\* example-owner\/example-repo: Toolkit's rulesets came off for a turn-off that did not finish\./m);
  const code = r.code();
  r.lines.length = 0;
  assert.equal(r.main(['apply', '--confirm', code]), 0, r.errors.join('\n'));
  const text = r.lines.join('\n');
  assert.match(text, /\*\*Failed\*\*\n- \*\*Governance:\*\* example-owner\/example-repo: still on, but Toolkit's rulesets are off, so its default branch has no Toolkit protection\./);
  assert.doesNotMatch(text, /example-owner\/example-repo: stays on/);
});

test('a by-name turn-off reuses its open pull request, never a second; an open turn-on stops it before any ruleset comes off (M2)', () => {
  const w = world();
  assert.equal(turnoff.turnOffByName(SLUG, { transport: w.transport, rulesets: w.rulesetHelpers }).ok, true);
  assert.deepEqual(turnoff.turnOffByName(SLUG, { transport: w.transport, rulesets: w.rulesetHelpers }), { ok: true, pr: { number: 9, url: `https://github.com/${SLUG}/pull/9` }, kept: [], reused: true });
  assert.equal(w.events.filter(event => event[0] === 'publishOff').length, 1);
  const other = world();
  other.open = [{ repository: SLUG, number: 4, head: 'e'.repeat(40), url: `https://github.com/${SLUG}/pull/4`, state: 'open', answer: 'yes' }];
  assert.deepEqual(turnoff.turnOffByName(SLUG, { transport: other.transport, rulesets: other.rulesetHelpers }), { ok: false, unprotected: false, reason: 'another governance pull request is open on it' });
  const readOnly = world();
  readOnly.transport.canWrite = () => false;
  assert.equal(turnoff.turnOffByName(SLUG, { transport: readOnly.transport, rulesets: readOnly.rulesetHelpers }).reason, 'this account cannot write to it');
  assert.deepEqual([...other.events, ...readOnly.events], [], 'nothing changed on GitHub');
});

test('the tool gate refuses an agent\'s remove toolkit turn-off; only the exact command with the owner\'s live ticket runs (M1)', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-remove-gate-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const registryOptions = { userHome: home, testOnly: true };
  const bank = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
  const epochs = new gate.SessionEpochs({ registryOptions });
  epochs.start(SESSION, 'startup');
  const tickets = new BankTickets({ registryOptions });
  const tools = new gate.ToolGate({ registryOptions });
  const run = command => tools.decide({ tool_name: 'Bash', session_id: SESSION, cwd: home, tool_input: { command } });
  const script = path.join(scripts, 'toolkit-remove.cjs');
  const code = 'c'.repeat(64);
  const reference = bank.removeReference(code, [SLUG]);
  const exact = ticket => `node "${script}" turn-off --app all --confirm ${code} --answers "${reference}: A" --ticket ${ticket}`;
  const refused = /^Toolkit: a remove toolkit turn-off runs only as the exact command Toolkit gave this session/;
  assert.match(run(exact('f'.repeat(32)))?.deny || '', refused, 'no ticket was given');
  assert.match(run(`node toolkit-remove.cjs turn-off --repo ${SLUG} --confirm ${code} --app all`)?.deny || '', refused);
  tickets.shown(SESSION, { epoch: epochs.get(SESSION), repositoryMark: null, repositoryId: bank.REMOVE_QUESTION, root: null, bankReference: reference });
  const ticket = tickets.issue(SESSION, epochs.get(SESSION));
  assert.equal(run(exact(ticket)), null, 'the owner\'s reply with its live ticket');
  for (const command of [`${exact(ticket)} && echo done`, exact(ticket).replace(script, path.join(home, 'toolkit-remove.cjs')), exact(ticket).replace('--app all', '--app all --json')]) {
    assert.match(run(command)?.deny || '', refused, command);
  }
  assert.equal(tools.decide({ tool_name: 'Bash', session_id: 'another-session', cwd: home, tool_input: { command: exact(ticket) } })?.deny?.match(refused)?.length, 1, 'another session cannot spend it');
  assert.equal(run(`node "${script}" apply --confirm ${code} --app all --turn-off ${SLUG}`), null, 'apply with --turn-off is not a turn-off');
  // The owner's own typed reply after the plan noted its question gets the ticket and the exact command.
  tickets.shown(SESSION, { epoch: epochs.get(SESSION), repositoryMark: null, repositoryId: bank.REMOVE_QUESTION, root: null, bankReference: reference });
  const context = new gate.PromptHold({ registryOptions, environment: {} }).decide({ cwd: home, prompt: 'Turn off all', sessionId: SESSION })?.context || '';
  assert.match(context, /^Toolkit removal: the user's message above is their own reply\./);
  const given = new RegExp(`turn-off --app <app> --confirm <plan code> --answers "${reference}: ANSWER" --ticket ([0-9a-f]{32})$`, 'm').exec(context)?.[1];
  assert.ok(given, context);
  assert.equal(run(exact(given)), null);
});

// GitHub as removeApp reads and changes it through gh: the App's variable holds its Client ID, its
// installation (found among this account's) holds `repositories`. `events` keeps every write.
function appGitHub({ repositories = [42, 77], selection = 'selected', installations = 'listed', refuseLast = true } = {}) {
  const g = { events: [], repositories: [...repositories], app: true };
  const ok = value => ({ status: 0, stdout: JSON.stringify(value), stderr: '' });
  g.run = args => {
    const [verb, method] = args[1] === '-X' ? [args[2], args[3]] : ['GET', args[1]];
    if (verb === 'DELETE' && /^user\/installations\/7\/repositories\/42$/.test(method)) {
      if (refuseLast && g.repositories.length === 1) return { status: 1, stdout: '', stderr: 'gh: Validation Failed (HTTP 422)' };
      g.events.push(['leave', 42]); g.repositories = g.repositories.filter(id => id !== 42); return ok({});
    }
    if (verb === 'DELETE' && /\/actions\/(variables|secrets)\//.test(method)) { g.events.push(['delete', method.split('/').slice(-2).join('/')]); g.app = false; return ok({}); }
    if (method === `repos/${SLUG}/actions/variables/${governanceApp.APP.variable}`) return ok({ name: governanceApp.APP.variable, value: 'Iv23-example-client' });
    if (method === `repos/${SLUG}`) return ok({ id: 42, full_name: SLUG });
    if (method === 'user/installations?per_page=100') return installations === 'listed' ? ok({ total_count: 2, installations: [{ id: 3, client_id: 'Iv23-another-app', repository_selection: 'selected' }, { id: 7, client_id: 'Iv23-example-client', repository_selection: selection }] }) : { status: 1, stdout: '', stderr: 'gh: Forbidden (HTTP 403)' };
    if (method === 'user/installations/7/repositories?per_page=100') return ok({ total_count: g.repositories.length, repositories: g.repositories.map(id => ({ id })) });
    return { status: 1, stdout: '', stderr: `unexpected ${args.join(' ')}` };
  };
  g.reader = args => {
    const kind = /\/actions\/(variables|secrets)\?/.exec(args[0])?.[1];
    if (!kind) return { ok: true, value: { owner: { type: 'User' } } };
    const name = kind === 'variables' ? governanceApp.APP.variable : governanceApp.APP.secret;
    return { ok: true, value: { total_count: g.app ? 1 : 0, [kind]: g.app ? [{ name }] : [] } };
  };
  return g;
}

test('Remove it takes the repository off the App\'s installation (found by its Client ID) before the variable and secret go; GitHub\'s refusals leave the App installed (M3)', () => {
  const g = appGitHub();
  assert.deepEqual(turnoff.removeApp(SLUG, { run: g.run, reader: g.reader }), { ok: true, installation: 'removed' });
  assert.deepEqual(g.events, [['leave', 42], ['delete', `variables/${governanceApp.APP.variable}`], ['delete', `secrets/${governanceApp.APP.secret}`]]);
  assert.deepEqual(g.repositories, [77], 'the evidence store stays on the installation; the App is not uninstalled');
  for (const [options, installation] of [[{ repositories: [42] }, 'last'], [{ selection: 'all' }, 'all'], [{ installations: 'refused' }, 'unread']]) {
    const other = appGitHub(options);
    assert.deepEqual(turnoff.removeApp(SLUG, { run: other.run, reader: other.reader }), { ok: true, installation }, installation);
    assert.ok(!other.events.some(event => event[0] === 'leave'), installation);
    assert.equal(other.events.filter(event => event[0] === 'delete').length, 2, `${installation}: the variable and secret still go`);
  }
  // Already off the installation (a run before): nothing to take off, and it reads as done.
  const again = appGitHub({ repositories: [77] });
  assert.equal(turnoff.removeApp(SLUG, { run: again.run, reader: again.reader }).installation, 'removed');
  assert.ok(!again.events.some(event => event[0] === 'leave'));
  assert.match(turnoff.removedAppLine('all', 'https://github.com/settings/installations', SLUG), /^Done: removed the App's variable and secret from this repository\. Toolkit could not take it off the App's installation \(the App is installed on every repository of the account\): open https:\/\/github\.com\/settings\/installations, click Configure next to the App and remove example-owner\/example-repo under Repository access\.$/);
});

test('remove toolkit lists every repository the account administers that reads governed, one read each, with this computer\'s own; an unread listing is not checked (M4)', () => {
  const reads = [];
  const listing = 'example-owner/one\nexample-org/two\nexample-owner/three\nExample-Owner/One\n';
  const run = (answer) => args => {
    if (args[1] === '--paginate') return answer === 'listed' ? { status: 0, stdout: listing, stderr: '' } : { status: 1, stdout: '', stderr: 'gh: HTTP 502' };
    reads.push(args[1]);
    return /example-org\/two/.test(args[1]) ? { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' } : onFile();
  };
  const found = turnoff.governedRepositories({ known: ['example-owner/seen-here'], run: run('listed'), account: true });
  assert.deepEqual(found, [{ repository: 'example-owner/one', state: 'on' }, { repository: 'example-owner/seen-here', state: 'on' }, { repository: 'example-owner/three', state: 'on' }]);
  assert.equal(reads.length, 4, 'one programme file read per repository, a differently spelt one counted once');
  reads.length = 0;
  const unread = turnoff.governedRepositories({ known: ['example-owner/seen-here'], run: run('failed'), account: true });
  assert.deepEqual(unread, [{ repository: 'example-owner/seen-here', state: 'on' }, { repository: turnoff.ACCOUNT_UNREAD, state: 'not-checked' }]);
});
