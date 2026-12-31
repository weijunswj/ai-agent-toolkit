'use strict';

// The governance summary tests' fixture: a governed repository with its programme file merged and this
// session's epoch started (fixture), the quiet host readers (QUIET), one CLI run (run), the owner's reply
// (reply), and a long-governed repository with its GitHub settings (governedSince, fakeGitHub).

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeGoverned, recordMerged } = require('../toolkit-governed-fixture-support.cjs');

const scripts = path.join(__dirname, '..', '..', 'scripts');
const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const { protectionRulesetBody } = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const governanceApp = require(path.join(scripts, 'toolkit-governance-app.cjs'));
const { ownerPrompt } = require(path.join(scripts, 'toolkit-claude-owner-prompt.cjs'));
const SESSION = 'session-card-1';
const SLUG = 'toolkit-test-fixture/card';

const RUNNING = require(path.join(scripts, 'toolkit-version.cjs')).readToolkitVersion();
// The release an update raises min_toolkit to: the newest release this copy's CHANGELOG says older copies
// must update to (toolkit-readers-first.cjs neededRelease), at or below RUNNING.
const NEEDED = require(path.join(scripts, 'toolkit-readers-first.cjs')).neededRelease(RUNNING);
const { quietGit } = require('./quiet-git.cjs');
// `minToolkit` defaults to none for the full summary (an older programme file) and to the running
// release where every part is in place; `commitFiles` makes the merged commit a real one holding them.
function fixture(t, { quiet = false, taskPrs = null, dependencyUpdates = null, minToolkit = quiet ? RUNNING : null, requiredChecks = ['validate'], commitFiles = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-summary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const repo = makeGoverned(path.join(root, 'card'), 'card', { home });
  const registryPath = path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const text = `${JSON.stringify({
    schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }],
    store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' },
    required_checks: requiredChecks,
    ...(taskPrs ? { task_prs: taskPrs } : {}),
    ...(dependencyUpdates ? { dependency_updates: dependencyUpdates } : {}),
    ...(minToolkit ? { min_toolkit: minToolkit } : {}),
  }, null, 2)}\n`;
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), text);
  let commit;
  if (commitFiles) {
    const git = args => require('node:child_process').execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true }).trim();
    git(['init', '--quiet']);
    quietGit(repo);
    for (const [file, body] of Object.entries(commitFiles)) {
      fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      fs.writeFileSync(path.join(repo, file), body);
    }
    git(['add', '--', ...Object.keys(commitFiles), '.github/toolkit-programme.json']);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'merged']);
    commit = git(['rev-parse', 'HEAD']);
  }
  recordMerged(repo, { registryPath, text, ...(commit ? { commit } : {}) });
  const registryOptions = { registryPath, testOnly: true };
  new gate.SessionEpochs({ registryOptions }).start(SESSION, 'startup', governance.governanceState(repo, registryOptions).repository_id);
  if (!quiet) return { repo, registryOptions };
  // Nothing left to do: no instruction copies, permissions current, the App set up.
  const copy = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
  fs.rmSync(path.join(repo, 'AGENTS.md'));
  return { repo, registryOptions, cli: QUIET, copy };
}
const appFound = args => {
  // The evidence store: private, and this computer can write to it.
  if (args[0] === 'repos/toolkit-test-fixture/store') return { ok: true, value: { private: true, permissions: { push: true } } };
  const kind = /\/actions\/(variables|secrets)\?/.exec(args[0])[1];
  return { ok: true, value: { total_count: 1, [kind]: [{ name: kind === 'variables' ? governanceApp.APP.variable : governanceApp.APP.secret }] } };
};
// GitHub runs every Toolkit workflow, and the newest cloud sweep signed in as the App and succeeded.
const { WORKFLOW_FILES, GUARD_FILES } = require(path.join(scripts, 'toolkit-governance-workflows.cjs'));
const ALL_RUN = () => ({ ok: true, actions: true, workflows: [...WORKFLOW_FILES, ...GUARD_FILES].map(entry => ({ path: entry.file, state: 'active' })) });
const SWEPT = Object.freeze({ status: 'completed', conclusion: 'success', created_at: new Date().toISOString(), url: 'https://example.com/run' });
const QUIET = Object.freeze({ permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appFound, workflowReader: ALL_RUN, finishedSweepReader: () => ({ ok: true, run: SWEPT }) });
const NO_APP = args => ({ ok: true, value: { total_count: 0, [/\/actions\/(variables|secrets)\?/.exec(args[0])[1]]: [] } });

async function run(ctx, argv, { interactive = false, answers = [] } = {}) {
  let out = ''; let err = '';
  const cli = new ToolkitGovernanceCli({
    stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } },
    cwd: ctx.repo, interactive, registryOptions: ctx.registryOptions, ask: async () => answers.shift() ?? '',
    refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null,
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 2, stale: 1, other: 12, review: 'Your lines:\n- `node "C:/own/thing.cjs" --go`', update: 'node fixture-apply.cjs --apply', remove: 'node fixture-apply.cjs --remove' }),
    environment: { TOOLKIT_HOST_SESSION: SESSION }, ...(ctx.cli || {}),
  });
  const code = await cli.main(argv);
  return { code, out, err };
}

// The owner's reply in words to the summary this session was shown, sent with its ticket.
const tickets = ctx => new BankTickets({ registryOptions: ctx.registryOptions });
const epochOf = ctx => new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION);
// The owner typing toolkit governance again: the prompt hook drops what this chat was shown, so the next
// run shows the table in full rather than its one line for a table already shown unchanged.
const askAgain = ctx => tickets(ctx).ask(SESSION, epochOf(ctx));
// The owner's message `prompt` in chat `session`, through the real prompt check: what the agent is told with it. As in
// the app, the message's own record comes after the check, in the chat's transcript; `recorded` false leaves it out.
function says(ctx, prompt, session = SESSION, { recorded = true } = {}) {
  const transcript = path.join(path.dirname(ctx.repo), 'transcripts', `${session}.jsonl`), promptId = crypto.randomUUID();
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  const { author, sender, prompt: words } = ownerPrompt({ prompt, session_id: session, transcript_path: transcript, prompt_id: promptId });
  const said = new gate.PromptHold({ registryOptions: ctx.registryOptions, environment: {} }).decide({ cwd: ctx.repo, prompt: words, sessionId: session, author, sender }).context || '';
  if (recorded) fs.appendFileSync(transcript, `${JSON.stringify({ type: 'user', sessionId: session, promptId, turnPosition: { promptIndex: 0, turnIndex: 1 }, turnOrigin: 'human', origin: { kind: 'human' }, message: { role: 'user', content: prompt } })}\n${JSON.stringify({ type: 'assistant', sessionId: session, message: { role: 'assistant', content: [] } })}\n`);
  return said;
}
// The same, sent on by the agent as an answer where it came with a ticket: { ticket, context, code, out, err }.
async function answers(ctx, prompt, session = SESSION) {
  const context = says(ctx, prompt, session);
  const ticket = /--ticket ([0-9a-f]{32})/.exec(context)?.[1] || null;
  return { ticket, context, ...(ticket ? await run(inChat(ctx, session), ['setup', '--answers', `${/--answers "([^:"]+): ANSWER"/.exec(context)[1]}: ${prompt}`, '--ticket', ticket]) : {}) };
}
// `ctx` as another chat of this repository runs it.
const inChat = (ctx, session) => ({ ...ctx, cli: { ...(ctx.cli || {}), environment: { TOOLKIT_HOST_SESSION: session } } });
// The same, once the session-start hook marked that chat.
function otherChat(ctx, session) {
  new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).start(session, 'startup', governance.governanceState(ctx.repo, ctx.registryOptions).repository_id);
  return inChat(ctx, session);
}
async function reply(ctx, answer) {
  const shown = tickets(ctx).pendingFor(SESSION, epochOf(ctx));
  assert.ok(shown, 'the summary waits for a change in words');
  const ticket = tickets(ctx).issue(SESSION, epochOf(ctx));
  return run(ctx, ['setup', '--answers', `${shown.bank_reference}: ${answer}`, '--ticket', ticket]);
}

// ---- an already-governed repository and its GitHub settings ----

// A governed repository with every Toolkit copy merged (their text is not read here, only that they are
// there), so its Cloud workflows and Guards rows are on.
const COPIES_MERGED = (() => {
  const copied = require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs'));
  const files = ['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml', copied.SWEEP_WORKFLOW,
    require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL, copied.COPIED_FILES['personal-data-guard'][0]];
  return Object.fromEntries(files.map(file => [file, 'name: Toolkit copy\n']));
})();
const PLAIN_TEXT = 'name: plain-text\non: [pull_request]\njobs:\n  plain-text:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
// A required job that a failed one it waits for skips, and the line that says so.
const CI_SKIPPABLE = 'name: CI\non: [pull_request]\njobs:\n  secret-scan:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n  validate:\n    needs: [secret-scan]\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
const CI_LINE = '"validate" (.github/workflows/ci.yml) waits for secret-scan without `if: always()`, so a failed one skips it and a skipped job reports success';
const NO_FORCE_PUSH = Object.freeze({ id: 5, name: 'protect all branches', target: 'branch', enforcement: 'active', bypass_actors: [], conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/heads/dependabot/**/*'] } }, rules: [{ type: 'non_fast_forward' }] });
const DEPENDABOT = 'version: 2\nupdates:\n  - package-ecosystem: "github-actions"\n    directory: "/"\n    schedule:\n      interval: "weekly"\n';
const SETTINGS_ON = Object.freeze({ visibility: 'public', allow_auto_merge: true, delete_branch_on_merge: 'enabled', alerts: 'enabled', security_updates: 'enabled', secret_scanning: 'enabled', push_protection: 'enabled', code_scanning: 'enabled', private_reporting: 'enabled', advanced_codeql: null });

const OWN_SQAG_RULES = () => [
  { type: 'pull_request', parameters: { required_approving_review_count: 0, allowed_merge_methods: ['merge', 'squash', 'rebase'] } },
  { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: 'validate', integration_id: 15368 }] } },
];

// One GitHub repository the readers and writers share, so a write shows in the next read. `checks` are
// the checks protect-main requires.
function fakeGitHub(ctx, { squash = true, alerts = 'enabled', unreadable = null, noForcePush = true, checks = ['plain-text'] } = {}) {
  const github = { merge: { allow_merge_commit: true, allow_squash_merge: squash, allow_rebase_merge: squash }, own: null, rulesets: noForcePush ? [NO_FORCE_PUSH] : [], alerts, writes: [] };
  const binding = { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') };
  // protect-main: pull requests and the check, pinned and up to date; it says nothing on merge methods.
  const rules = () => [
    { type: 'pull_request', ruleset_id: 7, parameters: { required_approving_review_count: 0 } },
    { type: 'required_status_checks', ruleset_id: 7, parameters: { strict_required_status_checks_policy: true, required_status_checks: checks.map(context => ({ context, integration_id: 15368 })) } },
    ...(github.own ? github.own.rules.map(rule => ({ ...rule, ruleset_id: 99 })) : []),
  ];
  const failed = () => ({ ok: false, reason: unreadable });
  ctx.cli = {
    ...QUIET,
    rulesetReader: () => (unreadable ? failed() : { ok: true, dependabotRules: [], rulesets: github.rulesets }),
    protectionReader: () => (unreadable ? failed() : { ok: true, default_branch: 'main', repository: github.merge, rules: rules(), classic: null, toolkit_ruleset: github.own ? { id: 99 } : null }),
    securityReader: () => (unreadable ? failed() : { ok: true, ...SETTINGS_ON, alerts: github.alerts, binding }),
    rulesetCreator: slug => { github.writes.push(['no-force-push ruleset', slug]); return { ok: false, reason: 'not-expected' }; },
    protectionWriter: (slug, checks, existing) => { github.writes.push(['protection ruleset', slug, checks, existing]); github.own = protectionRulesetBody(checks); return { ok: true, id: 99 }; },
    securityWriter: (slug, plan) => {
      github.writes.push(['security', slug, Object.keys(plan).filter(key => plan[key])]);
      if (plan.alerts) github.alerts = 'enabled';
      return Object.keys(plan).filter(key => plan[key]).map(setting => ({ setting, ok: true, reason: null }));
    },
    securityFileWriter: (root, files) => { github.writes.push(['files', files]); return []; },
  };
  return github;
}
// The branch's rules require `contexts`, RULESET_CHECK being one of the repository's own.
const RULESET_CHECK = 'Quote Basis click budget';
const protectedBy = (...contexts) => () => ({ ok: true, default_branch: 'main', repository: {}, rules: [{ type: 'required_status_checks', parameters: { required_status_checks: contexts.map(context => ({ context, integration_id: 15368 })) } }], classic: null, toolkit_ruleset: null });
const governedSince = (t, more = {}) => fixture(t, { ...more, quiet: true, requiredChecks: ['plain-text'], commitFiles: { ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT } });

// The controller takeover's read of the table (toolkit-governance-takeover.cjs).
const takeoverCheck = async (ctx, ...flags) => {
  const done = await run(ctx, ['takeover-check', ...flags]);
  assert.equal(done.code, 0, done.err);
  assert.equal(done.out.trim().split('\n').length, 1, 'one line of JSON');
  return JSON.parse(done.out);
};
// A long-governed repository with every setting in order and every choice on.
const DEPENDENCIES = fs.readFileSync(path.join(__dirname, '..', '..', '..', require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_TEMPLATE_REL), 'utf8');
function healthy(t, workflow = DEPENDENCIES) {
  const ctx = fixture(t, { quiet: true, requiredChecks: ['plain-text'], taskPrs: { auto_merge: 'after-gates' }, dependencyUpdates: { auto_merge: 'patch-minor' },
    commitFiles: { ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT, [require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL]: workflow } });
  fakeGitHub(ctx, { squash: false });
  return ctx;
}

// ---- reading what was printed ----

// What the agent is told sits in one last line that starts with "Agents"; nothing for the agent sits elsewhere.
function agentsLast(out) {
  const paragraphs = out.trim().split(/\n\s*\n/);
  assert.match(paragraphs.at(-1), /^Agents: [^\n]+$/, 'the last paragraph is the one Agents line');
  for (const paragraph of paragraphs.slice(0, -1)) assert.doesNotMatch(paragraph, /^Agents:|AskUserQuestion|\{"questions"/m, 'no agent instruction outside it');
}
const tableOf = out => out.split('\n').filter(line => /^\| \d/.test(line));
// A table line's cells without its number: [what, description, status, recommended, other].
const cellsOf = line => line.slice(2, -2).split(' | ').slice(1);
const rowOf = (out, name) => tableOf(out).find(line => cellsOf(line)[0] === name);
// What the owner reads: everything above the Agents line.
const ownerText = out => out.split('\nAgents:')[0].trimEnd();
const lastLine = out => ownerText(out).split('\n').at(-1);
// GitHub runs every one of `files` (toolkit-governance-workflows.cjs workflowState).
const running = files => ({ actions: true, active: new Set(files), off: [] });

// ---- a repository with everything set up, as facts ----

// A settings branch is a read in the shape protectionOffer and settingsRows take (P1 to P6).
const ALL_FILES = new Set([
  '.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml',
  require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs')).SWEEP_WORKFLOW, require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL,
  '.github/workflows/plain-text.yml', require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs')).COPIED_FILES['personal-data-guard'][0],
]);
const CHECKS_OK = () => ({ P1: { status: 'ok', details: [], missing: [], extra: [] }, P2: { status: 'ok', details: [] }, P3: { status: 'ok', details: [], missing: [] }, P4: { status: 'ok', details: [] }, P5: { status: 'ok', details: [] }, P6: { status: 'ok', details: [] } });
const CONFORMANT_BRANCH = { status: 'conformant', reason: null, toolkit_ruleset: null, checks: CHECKS_OK() };
const CONFORMANT_SECURITY = { status: 'conformant', fixes: {}, settings: { allow_auto_merge: true }, checks: { S7: { status: 'ok', details: [] } } };
const settingsOf = branch => summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult: branch, securityResult: CONFORMANT_SECURITY, workflows: running(ALL_FILES) });

const CI = 'name: CI\non: [pull_request]\njobs:\n  validate:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
// One GitHub repository with the repository's own ruleset "protect-main" (on the default branch), read
// and written through Toolkit's own ruleset writer, and Toolkit's ruleset once written.
// `ci` is the repository's own workflow file; `noForcePush` false starts with no no-force-push
// ruleset, which the yes then adds.
function ownRulesetGitHub(t, { requiredChecks, ci = CI, noForcePush = true, dependencyUpdates = null, files = {}, ownRules = OWN_SQAG_RULES() }) {
  const commitFiles = Object.fromEntries(Object.entries({ ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/workflows/ci.yml': ci, '.github/dependabot.yml': DEPENDABOT, ...files }).filter(([, text]) => text !== null));
  const ctx = fixture(t, { quiet: true, requiredChecks, dependencyUpdates, commitFiles });
  const binding = { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') };
  const own = { id: 7, name: 'protect-main', target: 'branch', source_type: 'Repository', enforcement: 'active', bypass_actors: [], conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, rules: ownRules };
  const github = { toolkit: null, writes: [], noForcePush };
  const spawn = (command, args, options) => {
    if (args.includes('PUT')) { github.writes.push(['own ruleset', args[3], JSON.parse(options.input)]); own.rules = JSON.parse(options.input).rules; }
    return { status: 0, stdout: JSON.stringify(own) };
  };
  const { ghOwnRulesetWriter } = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
  ctx.cli = {
    ...QUIET,
    rulesetReader: () => ({ ok: true, dependabotRules: [], rulesets: github.noForcePush ? [NO_FORCE_PUSH] : [] }),
    protectionReader: () => ({ ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: true },
      rules: [...own.rules.map(rule => ({ ...rule, ruleset_id: 7 })), ...(github.toolkit ? github.toolkit.rules.map(rule => ({ ...rule, ruleset_id: 99 })) : [])],
      classic: null, toolkit_ruleset: github.toolkit ? { id: 99 } : null,
      rulesets: [...(github.noForcePush ? [{ id: 5, name: NO_FORCE_PUSH.name, source_type: 'Repository' }] : []), { id: 7, name: 'protect-main', source_type: 'Repository', branches: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, ...(github.toolkit ? [{ id: 99, name: protectionRulesetBody([]).name, source_type: 'Repository' }] : [])] }),
    securityReader: () => ({ ok: true, ...SETTINGS_ON, binding }),
    rulesetCreator: () => { if (github.noForcePush) throw new Error('not expected'); github.writes.push(['no-force-push ruleset']); github.noForcePush = true; return { ok: true }; },
    protectionWriter: (slug, checks, existing) => { github.writes.push(['toolkit ruleset', checks, existing]); github.toolkit = protectionRulesetBody(checks); return { ok: true, id: 99 }; },
    ownRulesetWriter: (slug, entry) => ghOwnRulesetWriter(slug, entry, { spawn }),
    securityWriter: () => { throw new Error('not expected'); },
    securityFileWriter: () => [],
  };
  return { ctx, own, github };
}

module.exports = { answers, inChat, otherChat, says, CI, ownRulesetGitHub, CI_SKIPPABLE, CI_LINE, RULESET_CHECK, protectedBy, healthy, takeoverCheck, ALL_FILES, CHECKS_OK, CONFORMANT_BRANCH, CONFORMANT_SECURITY, settingsOf, agentsLast, tableOf, cellsOf, rowOf, ownerText, lastLine, running, SESSION, SLUG, RUNNING, NEEDED, fixture, ALL_RUN, QUIET, NO_APP, run, COPIES_MERGED, PLAIN_TEXT, NO_FORCE_PUSH, DEPENDABOT, SETTINGS_ON, OWN_SQAG_RULES, tickets, epochOf, reply, askAgain, fakeGitHub, governedSince };
