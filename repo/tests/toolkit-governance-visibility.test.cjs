'use strict';

// `toolkit governance visibility`: the controller's step for the sweep's VISIBILITY_CHANGED finding.
// It reads the visibility again and runs the post-merge finish's own writes, each read back, with no
// question, writing only what GitHub offers at that visibility. Fake readers and writers stand in for
// GitHub; nothing here reaches it.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { recordMerged, commitFixture } = require('./toolkit-governed-fixture-support.cjs');

const scripts = path.resolve(__dirname, '..', 'scripts');
const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
const ruleset = require(path.join(scripts, 'toolkit-governance-ruleset.cjs'));
const managedBlock = require(path.join(scripts, 'toolkit-managed-block.cjs'));
const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
const guard = require(path.join(scripts, 'toolkit-attribution-guard.cjs'));

function governedRepo(t, { governance = 'enabled', merged = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-visibility-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'example-repo');
  fs.mkdirSync(path.join(repo, '.github'), { recursive: true });
  childProcess.execFileSync('git', ['init', '--quiet', repo], { windowsHide: true });
  childProcess.execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/example-owner/example-repo.git'], { windowsHide: true });
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), `${managedBlock.renderBlock({ source: 'repo/contracts/agent-rules/toolkit-governed-rules.md', name: 'TOOLKIT-GOVERNED-RULES', version: '1.0.0', body: '# Rules' })}\n`);
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), JSON.stringify({
    schema: 'toolkit.programme-binding.v2', repository: 'example-owner/example-repo', governance, parents: [{ issue: 3, record_prefix: 'INT-A-' }],
    store: { kind: 'github', repository: 'example-owner/example-store', branch: 'main', path: 'state/' }, required_checks: [],
  }));
  const registryOptions = { registryPath: path.join(root, 'state', 'repository-governance.v1.json'), testOnly: true };
  if (merged) recordMerged(repo, { registryPath: registryOptions.registryPath, commit: commitFixture(repo) });
  return { repo, registryOptions };
}

const unprotected = () => ({ ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: true }, rules: [], classic: null, toolkit_ruleset: null });
const FREE_ON_PUBLIC = ['secret_scanning', 'push_protection', 'code_scanning', 'private_reporting'];

// GitHub as the fakes show it: `visibility`, and the public-only security settings off until written
// (`on` lists any already on). With `gh`, Toolkit's own writer runs and the fake reads the request body
// it sends, so a setting turns on only when the body asks for it; `written.bodies` keeps each body.
function github(ctx, visibility, { on = [], gh = false } = {}) {
  const written = { security: [], rulesets: [], protection: [], bodies: [] };
  const rulesets = [];
  const settings = Object.fromEntries(FREE_ON_PUBLIC.map(key => [key, on.includes(key) ? 'enabled' : visibility === 'public' ? 'disabled' : 'not-on-plan']));
  const spawn = (command, args, options) => {
    const body = options?.input ? JSON.parse(options.input) : null;
    if (body) written.bodies.push(body);
    const analysis = body?.security_and_analysis || {};
    if (analysis.secret_scanning?.status === 'enabled') settings.secret_scanning = 'enabled';
    if (analysis.secret_scanning_push_protection?.status === 'enabled') settings.push_protection = 'enabled';
    if (/code-scanning\/default-setup$/.test(args.find(arg => String(arg).startsWith('repos/')) || '')) settings.code_scanning = 'enabled';
    if (/private-vulnerability-reporting$/.test(args.find(arg => String(arg).startsWith('repos/')) || '')) settings.private_reporting = 'enabled';
    return { status: 0, stdout: '', stderr: '' };
  };
  const binding = { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') };
  const free = visibility === 'public';
  return {
    written,
    options: {
      securityReader: () => ({ ok: true, binding, visibility, allow_auto_merge: false, delete_branch_on_merge: 'enabled', alerts: 'enabled', security_updates: 'enabled', advanced_codeql: null, ...settings }),
      securityWriter: (slug, plan) => {
        written.security.push(plan);
        if (gh) return security.ghSecurityWriter(slug, plan, { spawn });
        return Object.entries(plan).filter(([, wanted]) => wanted).map(([setting]) => {
          for (const key of setting === 'secret_scanning' ? ['secret_scanning', 'push_protection'] : [setting]) settings[key] = 'enabled';
          return { setting, ok: true, reason: null };
        });
      },
      rulesetReader: () => (free ? { ok: true, dependabotRules: [], rulesets } : { ok: false, reason: 'plan-has-no-rulesets' }),
      rulesetCreator: () => { written.rulesets.push('no-force-push'); rulesets.push(ruleset.noForcePushRulesetBody()); return { ok: true, id: 1 }; },
      stateRulesetCreator: () => { written.rulesets.push('keep-state'); return { ok: false, reason: 'not expected' }; },
      protectionReader: () => (free ? unprotected() : { ok: false, reason: 'plan-has-no-protection' }),
      protectionWriter: () => { written.protection.push(1); return { ok: false, reason: 'not expected' }; },
      securityFileWriter: () => [],
    },
  };
}

async function run(ctx, argv, options) {
  const out = [];
  const asked = [];
  const cli = new ToolkitGovernanceCli({
    stdout: { write: text => { out.push(String(text)); return true; } }, stderr: { write: text => { out.push(String(text)); return true; } }, interactive: true, cwd: ctx.repo,
    ask: async question => { asked.push(question); throw Error(`visibility asked: ${question}`); },
    registryOptions: ctx.registryOptions, ...options,
  });
  const code = await cli.main(['visibility', ...argv]);
  return { code, out: out.join(''), asked };
}

test('made public: the free security settings and the no-force-push ruleset are written with no question, each read back', async t => {
  const ctx = governedRepo(t);
  const gh = github(ctx, 'public');
  const result = await run(ctx, ['--expect', 'public'], gh.options);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(result.asked, []);
  const plan = gh.written.security[0];
  assert.deepEqual(FREE_ON_PUBLIC.filter(key => key !== 'push_protection').map(key => plan[key]), [true, true, true]);
  assert.deepEqual(gh.written.rulesets, ['no-force-push']);
  assert.match(result.out, /^example-owner\/example-repo is public on GitHub\./);
  assert.match(result.out, /\*\*Changed and read back:\*\*/);
  // Run again: everything is on, so nothing more is written.
  const again = await run(ctx, [], gh.options);
  assert.equal(again.code, 0, again.out);
  assert.equal(gh.written.security.length, 1);
  assert.deepEqual(gh.written.rulesets, ['no-force-push']);
});

// Row 13 (#1546): push protection is part of what a public repository gets, sent in Toolkit's own
// request and read back on, also when secret scanning alone was on already. Red on a writer that leaves
// push protection out of its request body.
test('made public: push protection is written with secret scanning in Toolkit\'s own request and read back on', async t => {
  for (const on of [[], ['secret_scanning']]) {
    const ctx = governedRepo(t);
    const gh = github(ctx, 'public', { on, gh: true });
    const result = await run(ctx, ['--expect', 'public'], gh.options);
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(result.asked, []);
    assert.equal(gh.written.security[0].secret_scanning, true, `${on}: secret scanning and push protection are in the plan`);
    const sent = gh.written.bodies.find(body => body.security_and_analysis);
    assert.deepEqual(sent?.security_and_analysis?.secret_scanning_push_protection, { status: 'enabled' }, `${on}: push protection is in the request`);
    assert.equal(gh.options.securityReader().push_protection, 'enabled', `${on}: push protection reads back on`);
    assert.match(result.out, /\*\*Changed and read back:\*\*/);
    const again = await run(ctx, [], gh.options);
    assert.equal(again.code, 0, again.out);
    assert.equal(gh.written.security.length, 1, `${on}: nothing more to write once it is on`);
  }
});

test('made private on GitHub Free: nothing is written, and what GitHub cannot enforce is named', async t => {
  const ctx = governedRepo(t);
  const gh = github(ctx, 'private');
  // Row 13 (#1546): the local force-push guard is the fallback where GitHub cannot enforce the ruleset,
  // so the visibility step leaves what it reads in place: the governed programme file, unchanged.
  const bindingFile = path.join(ctx.repo, '.github', 'toolkit-programme.json');
  const bindingBefore = fs.readFileSync(bindingFile, 'utf8');
  const force = 'git push --force origin main';
  assert.equal(guard.forceRefusal(force, ctx.repo, { registryOptions: ctx.registryOptions }), guard.FORCE_MESSAGE, 'the guard refuses a force push before');
  const result = await run(ctx, ['--expect', 'private'], gh.options);
  assert.equal(fs.readFileSync(bindingFile, 'utf8'), bindingBefore, 'the programme file is left as it was');
  assert.equal(guard.forceRefusal(force, ctx.repo, { registryOptions: ctx.registryOptions }), guard.FORCE_MESSAGE, 'the local force-push guard still refuses a force push');
  assert.equal(result.code, 0, result.out);
  assert.deepEqual([...gh.written.security, ...gh.written.rulesets, ...gh.written.protection], []);
  assert.match(result.out, /is private on GitHub\./);
  assert.match(result.out, /Not available on GitHub Free, so nothing was written for them: the no-force-push ruleset and default-branch protection\./);
  assert.match(result.out, /\*\*Nothing was changed on GitHub\.\*\*/);
  assert.doesNotMatch(result.out, /Changed and read back/);
});

test('a visibility read now that is not the one the finding named writes nothing', async t => {
  const ctx = governedRepo(t);
  const gh = github(ctx, 'private');
  const result = await run(ctx, ['--expect', 'public'], gh.options);
  assert.equal(result.code, 1);
  assert.match(result.out, /is private on GitHub now, not public\. Nothing was written/);
  assert.deepEqual([...gh.written.security, ...gh.written.rulesets, ...gh.written.protection], []);
});

test('GitHub not saying the visibility writes nothing and exits 2', async t => {
  const ctx = governedRepo(t);
  const gh = github(ctx, 'public');
  const result = await run(ctx, [], { ...gh.options, securityReader: () => ({ ok: false, reason: 'gh-unavailable' }) });
  assert.equal(result.code, 2);
  assert.match(result.out, /did not say this repository's visibility/);
  assert.deepEqual([...gh.written.security, ...gh.written.rulesets, ...gh.written.protection], []);
});

test('governance off is refused, and nothing is read or written', async t => {
  const ctx = governedRepo(t, { governance: 'disabled' });
  const gh = github(ctx, 'public');
  let reads = 0;
  const result = await run(ctx, [], { ...gh.options, securityReader: () => { reads += 1; return gh.options.securityReader(); } });
  assert.equal(result.code, 1);
  assert.match(result.out, /Nothing changed\. Toolkit applies settings for a visibility change only in a governed repository/);
  assert.equal(reads, 0);
  assert.deepEqual([...gh.written.security, ...gh.written.rulesets, ...gh.written.protection], []);
});

test('an unknown --expect value is a usage error', async t => {
  const ctx = governedRepo(t);
  const result = await run(ctx, ['--expect', 'secret'], github(ctx, 'public').options);
  assert.equal(result.code, 2);
  assert.match(result.out, /visibility \[--expect public\|private\|internal\]/);
});
