'use strict';

// What the tests of turning governance off share (toolkit-governance-turnoff.cjs, toolkit-remove.cjs): a governed
// repository, a fake GitHub that records every write, one run of the governance command, and `remove toolkit` in a
// session Toolkit's session-start hook marked. No network.

const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const scripts = path.join(__dirname, '..', '..', 'scripts');
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const governanceApp = require(path.join(scripts, 'toolkit-governance-app.cjs'));
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const { recordMerged, commitFixture } = require('../toolkit-governed-fixture-support.cjs');
const { quietGit } = require('./quiet-git.cjs');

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
  quietGit(repo);
  childProcess.execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://github.com/${SLUG}.git`], { windowsHide: true });
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), JSON.stringify({
    schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled', parents: [{ issue: 3, record_prefix: 'INT-A-' }],
    store: { kind: 'github', repository: 'example-owner/example-store', branch: 'main', path: 'state/' }, required_checks: [],
  }));
  // Where Toolkit keeps its records for this scratch home, so `removal` with the same home reads the same ones.
  const registryOptions = { registryPath: path.join(governance.userStateDirectory({ userHome: root, testOnly: true }), 'repository-governance.v1.json'), testOnly: true };
  recordMerged(repo, { registryPath: registryOptions.registryPath, commit: commitFixture(repo) });
  const id = governance.governanceState(repo, registryOptions).repository_id;
  return { root, repo, registryOptions, id };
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
    list: () => ({ ok: true, dependabotRules: [], rulesets: w.rulesets.map(entry => ({ ...entry })) }),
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

// What tells a command which chat runs it.
const inChat = session => ({ environment: { TOOLKIT_HOST_SESSION: session } });

async function cli(ctx, w, argv, extra = {}) {
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  let out = '', err = '';
  const app = new ToolkitGovernanceCli({
    stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } }, cwd: ctx.repo, interactive: false,
    registryOptions: ctx.registryOptions, refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null, ...inChat(SESSION),
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: w.appReader, appRemover: w.appRemover,
    rulesetReader: () => ({ ok: false, reason: 'plan-has-no-rulesets' }), rulesetCreator: () => ({ ok: true, id: 1 }), stateRulesetCreator: () => ({ ok: false, reason: 'not expected' }),
    protectionReader: () => ({ ok: false, reason: 'plan-has-no-protection' }), securityReader: () => ({ ok: false, reason: 'gh-unavailable' }),
    proposalTransport: w.transport, offRulesets: w.rulesetHelpers, ...extra,
  });
  const code = await app.main(argv);
  return { code, out, err };
}

// `remove toolkit` in a session Toolkit's session-start hook marked. `reply(answer)` is the owner's own
// reply to the plan's Turn governance off first?, sent with the one-use ticket the hook gives it.
function removal(t, governedList, { states = {}, transport = null, rulesets = null, records = null, home = null } = {}) {
  if (!home) {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-remove-off-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  }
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

module.exports = { SESSION, SLUG, cli, governed, inChat, removal, world, worlds };
