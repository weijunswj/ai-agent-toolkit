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
  w.appRemover = slug => { w.events.push(['removeApp', slug]); w.app = false; return { ok: true }; };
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
  assert.match(shown.out, /^Turn it off\? A\. Turn off, B\. Keep on\.$/m);
  assert.deepEqual(journey.ownerTextProblems(ownerText(shown.out)), []);
  assert.deepEqual(w.events, [], 'no pull request and no ruleset change yet');
  const kept = await reply('Keep on');
  assert.match(kept.out, /^Kept on\. Nothing changed\.$/m);
  assert.deepEqual(w.events, []);
  assert.equal(new turnoff.TurnOffRecords({ registryOptions: ctx.registryOptions }).get(ctx.id), null);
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
  assert.match(stopped.out, /^Stopped: Toolkit's rulesets could not be removed \(forbidden\)\. Fix: /m);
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

test('Remove it deletes the App\'s variable and secret and links where the owner uninstalls it; no App: done without asking (T6, T7)', async t => {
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
  assert.match(removed.out, /^Done: removed the App's variable and secret from this repository\. To uninstall the App itself, open https:\/\/github\.com\/settings\/installations and click Configure, then Uninstall, next to it\.$/m);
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
  assert.match(closed.out, /^Put them back\? A\. Keep on \(put them back\), B\. Turn off \(a new pull request\)\.$/m);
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

function removal(t, governedList, { states = {}, transport = null, rulesets = null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-remove-off-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const remove = require(path.join(scripts, 'toolkit-remove.cjs'));
  const lines = [], errors = [];
  const main = argv => remove.main([...argv, '--app', 'all'], {
    home, platform: 'linux', environment: {}, scheduler: null, rules: null, parts: [], plugins: () => ({}),
    governed: () => governedList, programmeFileState: name => states[name] || 'on',
    ...(transport ? { transport } : {}), ...(rulesets ? { rulesets } : {}), log: line => lines.push(line), error: line => errors.push(line),
  });
  return { main, lines, errors, home };
}

test('the remove plan lists governed repositories and those not checked, with the one question; nothing is written (R1)', async t => {
  const w = world();
  const r = removal(t, [{ repository: 'example-owner/one', state: 'on' }, { repository: 'example-owner/two', state: 'on' }, { repository: 'example-owner/three', state: 'not-checked' }], { transport: w.transport, rulesets: w.rulesetHelpers });
  assert.equal(r.main(['plan']), 0, r.errors.join('\n'));
  const text = r.lines.join('\n');
  assert.match(text, /^- \*\*On:\*\* example-owner\/one and example-owner\/two\. Removing Toolkit leaves each as it is, unless you turn governance off first: one pull request each for you to merge$/m);
  assert.match(text, /^- \*\*Not checked:\*\* example-owner\/three \(GitHub could not be read just now\)$/m);
  assert.match(text, /^Turn governance off first\? A\. Turn off all, B\. Choose which, C\. Keep all on\.$/m);
  assert.deepEqual(w.events, []);
});

test('turn-off needs the plan code and a listed repository; then apply holds until each chosen turn-off reads off (R2, R4)', async t => {
  const w = world();
  const states = { 'example-owner/one': 'on', 'example-owner/two': 'on' };
  const r = removal(t, [{ repository: 'example-owner/one', state: 'on' }, { repository: 'example-owner/two', state: 'on' }], { states, transport: w.transport, rulesets: w.rulesetHelpers });
  r.main(['plan']);
  const code = /--confirm ([a-f0-9]{64})/.exec(r.lines.join('\n'))[1];
  assert.equal(r.main(['turn-off', '--repo', 'example-owner/one', '--confirm', 'a'.repeat(64)]), 1);
  assert.equal(r.main(['turn-off', '--repo', 'example-owner/other', '--confirm', code]), 1);
  assert.deepEqual(w.events, []);
  for (const name of ['example-owner/one', 'example-owner/two']) { w.rulesets = RULESETS(); assert.equal(r.main(['turn-off', '--repo', name, '--confirm', code]), 0, r.errors.join('\n')); }
  assert.deepEqual(w.events.filter(event => event[0] === 'publishOff').map(event => event[1]), ['example-owner/one', 'example-owner/two']);
  assert.match(r.lines.join('\n'), /^Running: https:\/\/github\.com\/example-owner\/two\/pull\/9 is waiting for its checks/m);
  const held = r.main(['apply', '--confirm', code, '--turn-off', 'example-owner/one,example-owner/two']);
  assert.equal(held, 1);
  assert.match(r.lines.at(-1), /^Held: governance still reads on for example-owner\/one and example-owner\/two, so nothing was removed\./);
  states['example-owner/one'] = 'off'; states['example-owner/two'] = 'off';
  r.lines.length = 0;
  assert.equal(r.main(['apply', '--confirm', code, '--turn-off', 'example-owner/one,example-owner/two']), 0, r.errors.join('\n'));
  assert.match(r.lines.join('\n'), /^- \*\*Governance:\*\* example-owner\/one: turned off, its turn-off pull request merged$/m);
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
