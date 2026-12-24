'use strict';

// Setup's "Copy Toolkit's skills into Antigravity?" question and the global copy it manages.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { AntigravityGlobalSkills, INTERNAL_SKILLS } = require('../scripts/toolkit-antigravity-project-skills.cjs');
const core = require('../scripts/setup-toolkit-core.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-antigravity-global-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the global copy takes the portable skills only and keeps hand copies', (t) => {
  const dir = home(t);
  const owner = new AntigravityGlobalSkills({ toolkitRoot: repoRoot, homeDir: dir });
  assert.equal(owner.installed(), false);
  const names = owner.skillNames();
  assert.ok(names.length > 5);
  for (const internal of INTERNAL_SKILLS) assert.equal(names.includes(internal), false, internal);
  const target = path.join(dir, '.gemini', 'config', 'skills');
  fs.mkdirSync(path.join(target, names[0]), { recursive: true });
  fs.writeFileSync(path.join(target, names[0], 'SKILL.md'), 'mine\n');
  const result = owner.install();
  assert.equal(result.copied.length, names.length - 1);
  assert.deepEqual(result.handCopies.map((row) => row.skill), [names[0]]);
  assert.equal(owner.hasCopies(), true);
  assert.equal(owner.installed(), true);
  assert.equal(owner.remove().length, names.length - 1);
  assert.equal(fs.readFileSync(path.join(target, names[0], 'SKILL.md'), 'utf8'), 'mine\n');
  assert.equal(owner.hasCopies(), false);
});

test('the setup answer copies, removes or changes nothing', (t) => {
  const dir = home(t);
  const owner = new AntigravityGlobalSkills({ toolkitRoot: repoRoot, homeDir: dir });
  const { OfficialN8nSkills } = require('../scripts/toolkit-n8n-official-skills.cjs');
  const n8n = new OfficialN8nSkills({ toolkitRoot: repoRoot, host: 'codex', homeDir: dir, antigravity: true });
  n8n.install();
  const { SetupRefreshLock: Lock, refreshLock: bridgeRefreshLock } = require('../scripts/toolkit-antigravity-project-skills.cjs');
  const lock = new Lock({ homeDir: dir, lock: bridgeRefreshLock(() => require('../scripts/toolkit-local-bridge.cjs')) });
  const answer = (choice) => core.applyAntigravitySkills({ setupChoices: { antigravitySkills: choice } }, owner, n8n, null, { set() {} }, lock);
  assert.equal(answer(''), '');
  assert.equal(answer('keep'), '');
  assert.equal(owner.hasCopies(), false);
  assert.match(answer('copy'), /^\d+ folder copies updated\.$/);
  assert.match(answer('copy'), /^\d+ already current\.$/);
  assert.match(answer('remove'), /^removed \d+ Toolkit skill folders\.$/);
  assert.equal(owner.hasCopies(), false);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.gemini', 'config', 'skills')), [], 'the n8n copies in Antigravity go too');
  assert.ok(fs.existsSync(path.join(dir, '.agents', 'skills', 'using-n8n-skills-official')), 'the app folder copies stay');
});

test('the question shows only when Antigravity is installed or Toolkit copies exist, and is opt-in', () => {
  const ids = (antigravity) => core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'codex']), {
    ...core.documentationFixtureState(), antigravity,
  }).map((spec) => spec.id);
  assert.equal(ids({ installed: false, copies: false }).includes('antigravity-skills'), false);
  const spec = (antigravity) => core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'codex']), {
    ...core.documentationFixtureState(), antigravity,
  }).find((row) => row.id === 'antigravity-skills');
  const fresh = spec({ installed: true, copies: false });
  assert.equal(fresh.recommended, 'keep');
  assert.deepEqual(fresh.choices.map((choice) => choice.value), ['keep', 'copy']);
  // Copies already there are the owner's saved "Copy and keep updated" answer: Keep current keeps copying
  // (and refreshes anything out of date), whatever their state; the other choice is Remove.
  for (const [outOfDate, short] of [[0, 'Copied, kept updated'], [3, 'Copied, kept updated, 3 to refresh'], [null, 'Copied, kept updated, could not check']]) {
    const row = spec({ installed: true, copies: true, outOfDate });
    assert.equal(row.recommended, 'copy', short);
    assert.equal(row.current_short, short);
    assert.deepEqual(row.choices.map((choice) => [choice.value, choice.label]), [['copy', 'Keep current'], ['remove', "Remove Toolkit's copies"]]);
    assert.match(row.choices[0].consequence, /session start does the same/);
    assert.equal(row.folded_value, 'keep', 'a typed keep applies as Keep current');
  }
  // A typed keep with copies there refreshes them (setup applies it as copy); without copies it changes nothing.
  const answered = (antigravity) => {
    const args = core.parseArgs(['--plan', '--host', 'codex', '--antigravity-skills', 'keep']);
    core.setupQuestionSpecs(args, { ...core.documentationFixtureState(), antigravity });
    return args.setupChoices.antigravitySkills;
  };
  assert.equal(answered({ installed: true, copies: true, outOfDate: 3 }), 'copy');
  assert.equal(answered({ installed: true, copies: false }), 'keep');
  assert.throws(() => core.parseArgs(['--antigravity-skills', 'everything']), /Unsupported --antigravity-skills choice/);
  assert.equal(core.parseArgs(['--antigravity-skills', 'copy']).setupChoices.antigravitySkills, 'copy');
});

test('setup counts Toolkit copies in Antigravity that a copy run would change', (t) => {
  const dir = home(t);
  const owner = new AntigravityGlobalSkills({ toolkitRoot: repoRoot, homeDir: dir });
  assert.deepEqual(core.antigravityState({ repoRoot }, owner), { installed: owner.installed(), copies: false, outOfDate: 0 });
  const target = path.join(dir, '.gemini', 'config', 'skills');
  const names = owner.skillNames();
  // A folder the owner copied by hand is never Toolkit's, whatever its content.
  fs.mkdirSync(path.join(target, names[0]), { recursive: true });
  fs.writeFileSync(path.join(target, names[0], 'SKILL.md'), 'mine\n');
  owner.install();
  assert.equal(core.antigravityState({ repoRoot }, owner).outOfDate, 0, 'a hand copy is not out of date');
  // An edited copy is stale.
  fs.appendFileSync(path.join(target, names[1], 'SKILL.md'), '\nolder copy\n');
  assert.equal(core.antigravityState({ repoRoot }, owner).outOfDate, 1);
  // A deleted copy is missing.
  fs.rmSync(path.join(target, names[2]), { recursive: true, force: true });
  assert.equal(core.antigravityState({ repoRoot }, owner).outOfDate, 2);
  // A copy of a skill the source no longer has is removed by a copy run, so it counts too.
  const ledgerPath = path.join(dir, '.ai-agent-toolkit', 'antigravity-toolkit-skills.json');
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  ledger.targets[target] = [...ledger.targets[target], 'retired-skill'].sort();
  fs.writeFileSync(ledgerPath, JSON.stringify(ledger));
  fs.mkdirSync(path.join(target, 'retired-skill'), { recursive: true });
  fs.writeFileSync(path.join(target, 'retired-skill', 'SKILL.md'), 'old\n');
  assert.equal(core.antigravityState({ repoRoot }, owner).outOfDate, 3);
});

test('a copy setup cannot read never hides the copies', (t) => {
  // The copies stay "copied" (so the question shows and Toolkit's n8n copies there are kept), with an
  // honest "could not check" and a refresh recommended, never "up to date".
  const failing = {
    installed: () => true, hasCopies: () => true,
    outOfDate: () => { throw new Error('The skills copy found a symbolic link and stopped: a/link'); },
  };
  const state = core.antigravityState({ repoRoot }, failing);
  assert.deepEqual(state, { installed: true, copies: true, outOfDate: null });
  const row = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'codex']), {
    ...core.documentationFixtureState(), antigravity: state,
  }).find((spec) => spec.id === 'antigravity-skills');
  assert.equal(row.current_short, 'Copied, kept updated, could not check');
  assert.equal(row.recommended, 'copy');
  if (process.platform === 'win32') return;
  // The same with a real link inside a recorded copy.
  const dir = home(t);
  const owner = new AntigravityGlobalSkills({ toolkitRoot: repoRoot, homeDir: dir });
  owner.install();
  const [first] = owner.recorded();
  fs.symlinkSync(path.join(first.target, first.skill, 'SKILL.md'), path.join(first.target, first.skill, 'link.md'));
  assert.deepEqual(core.antigravityState({ repoRoot }, owner), { installed: true, copies: true, outOfDate: null });
});

// Session start keeps Toolkit's copies in Antigravity current from the managed checkout, once the owner
// chose them in setup. A source stamp makes most session starts do nothing.
const { spawnSync } = require('node:child_process');
const { ManagedSkillCopies } = require('../scripts/toolkit-skill-copies.cjs');
const { OfficialN8nSkills } = require('../scripts/toolkit-n8n-official-skills.cjs');
const { AntigravitySessionRefresh, refreshLock, sessionRefreshCheck, sessionRefreshLooked } = require('../scripts/toolkit-antigravity-project-skills.cjs');

const N8N_REL = ['repo', 'contracts', 'third-party', 'n8n-io-skills', 'skills'];

function gitIn(cwd, args) {
  const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function writeIn(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }

// A managed checkout with two portable skills, one Toolkit-only skill and one official n8n skill; a home
// where setup already copied them into Antigravity (the owner's "Copy and keep updated" answer).
function opted(t, { copy = true } = {}) {
  const dir = home(t);
  const checkout = path.join(dir, 'checkout');
  const homeDir = path.join(dir, 'home');
  writeIn(path.join(checkout, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), '{"version":"1.0.0"}\n');
  for (const name of ['alpha', 'beta', 'toolkit-setup']) writeIn(path.join(checkout, 'skills', name, 'SKILL.md'), `${name} v1\n`);
  writeIn(path.join(checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v1\n');
  gitIn(checkout, ['init', '-q', '-b', 'main']);
  const commit = (message) => { gitIn(checkout, ['add', '-A']); gitIn(checkout, ['commit', '-q', '-m', message]); return gitIn(checkout, ['rev-parse', 'HEAD']); };
  commit('one');
  fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
  const portable = new AntigravityGlobalSkills({ toolkitRoot: checkout, homeDir });
  const n8n = new OfficialN8nSkills({ toolkitRoot: checkout, host: 'codex', homeDir, antigravity: true });
  if (copy) { portable.install(); n8n.install(); }
  const target = path.join(homeDir, '.gemini', 'config', 'skills');
  const stampPath = path.join(homeDir, '.ai-agent-toolkit', 'antigravity-refresh', 'source.json');
  const refresh = (options = {}) => new AntigravitySessionRefresh({ checkout, homeDir, lock: refreshLock(() => require('../scripts/toolkit-local-bridge.cjs')), ...options }).run();
  const read = (...parts) => fs.readFileSync(path.join(target, ...parts), 'utf8');
  return { dir, checkout, homeDir, target, stampPath, portable, n8n, commit, refresh, read };
}

// Every file under a folder with its bytes, to prove a run wrote nothing there.
function snapshot(dir) {
  if (!fs.existsSync(dir)) return null;
  const out = {};
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full); else out[path.relative(dir, full)] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(dir);
  return out;
}

test('session start refreshes only Toolkit\'s recorded Antigravity copies, from the managed checkout', async (t) => {
  const rows = [
    ['M1 no ledger: nothing is written and no Antigravity folder is created', (f) => {
      fs.rmSync(path.join(f.homeDir, '.gemini'), { recursive: true });
      assert.equal(f.refresh().status, 'not-opted-in');
      assert.equal(fs.existsSync(path.join(f.homeDir, '.gemini')), false);
      fs.mkdirSync(path.join(f.homeDir, '.gemini'));
      writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n'); f.commit('two');
      assert.equal(f.refresh().status, 'not-opted-in');
      assert.deepEqual(snapshot(path.join(f.homeDir, '.gemini')), {});
      assert.equal(fs.existsSync(f.stampPath), false);
    }, { copy: false }],
    ['M2 a changed source skill is refreshed and reported', (f) => {
      writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n'); f.commit('two');
      const result = f.refresh();
      assert.equal(result.status, 'updated');
      assert.equal(result.copied, 1);
      assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v2\n');
      assert.equal(f.read('beta', 'SKILL.md'), 'beta v1\n');
      assert.equal(fs.existsSync(path.join(f.target, 'toolkit-setup')), false, 'Toolkit-only skills stay out');
    }],
    ['M3 a skill Toolkit added is copied and recorded', (f) => {
      writeIn(path.join(f.checkout, 'skills', 'gamma', 'SKILL.md'), 'gamma v1\n'); f.commit('two');
      assert.equal(f.refresh().status, 'updated');
      assert.equal(f.read('gamma', 'SKILL.md'), 'gamma v1\n');
      assert.ok(f.portable.recorded().some((row) => row.skill === 'gamma'));
    }],
    ['M4 a retired skill\'s copy and ledger entry are pruned', (f) => {
      fs.rmSync(path.join(f.checkout, 'skills', 'beta'), { recursive: true }); f.commit('two');
      const result = f.refresh();
      assert.equal(result.status, 'updated');
      assert.equal(result.pruned, 1);
      assert.equal(fs.existsSync(path.join(f.target, 'beta')), false);
      assert.equal(f.portable.recorded().some((row) => row.skill === 'beta'), false);
    }],
    ['M5 a hand copy with a Toolkit skill\'s name is never changed or recorded', (f) => {
      writeIn(path.join(f.target, 'gamma', 'SKILL.md'), 'mine\n');
      writeIn(path.join(f.checkout, 'skills', 'gamma', 'SKILL.md'), 'gamma v1\n'); f.commit('two');
      const result = f.refresh();
      assert.equal(result.status, 'current', 'a hand copy alone is nothing to refresh');
      assert.equal(f.read('gamma', 'SKILL.md'), 'mine\n');
      assert.equal(f.portable.recorded().some((row) => row.skill === 'gamma'), false);
    }],
    ['M6 Antigravity gone: nothing is written', (f) => {
      fs.rmSync(path.join(f.homeDir, '.gemini'), { recursive: true });
      writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n'); f.commit('two');
      assert.equal(f.refresh().status, 'not-installed');
      assert.equal(fs.existsSync(path.join(f.homeDir, '.gemini')), false);
      assert.equal(fs.existsSync(f.stampPath), false);
    }],
    ['M7 and S3 another refresh holds the lock: nothing is written, no stamp, and the next start refreshes', (f) => {
      writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n'); f.commit('two');
      assert.equal(f.refresh({ lock: () => ({ acquired: false, release() {} }) }).status, 'busy');
      assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v1\n');
      assert.equal(fs.existsSync(f.stampPath), false);
      assert.equal(f.refresh().status, 'updated');
      assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v2\n');
    }],
    ['M8 and S3 a copy that fails (a file held open) is reported by its code only, keeps its ledger entry and heals next start', (f) => {
      writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n'); f.commit('two');
      const original = fs.copyFileSync;
      fs.copyFileSync = () => { throw Object.assign(new Error(`EBUSY: resource busy or locked, copyfile '${f.target}'`), { code: 'EBUSY' }); };
      let result;
      try { result = f.refresh(); } finally { fs.copyFileSync = original; }
      assert.equal(result.status, 'failed');
      assert.equal(result.error, 'EBUSY');
      const check = sessionRefreshCheck(result);
      assert.equal(check.status, 'action-required');
      assert.match(check.summary, /file error EBUSY/);
      assert.equal(`${check.summary} ${check.action}`.includes(f.homeDir), false, 'no private path');
      assert.ok(f.portable.recorded().some((row) => row.skill === 'alpha'), 'the interrupted copy is still Toolkit\'s');
      assert.equal(fs.existsSync(f.stampPath), false);
      assert.equal(f.refresh().status, 'updated');
      assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v2\n');
    }],
    ['M10 a ledger path outside Antigravity\'s skills folder is never touched', (f) => {
      const elsewhere = path.join(f.homeDir, 'elsewhere', 'skills');
      writeIn(path.join(elsewhere, 'alpha', 'SKILL.md'), 'not Toolkit\'s\n');
      const ledgerPath = path.join(f.homeDir, '.ai-agent-toolkit', 'antigravity-toolkit-skills.json');
      const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
      ledger.targets[elsewhere] = ['alpha', 'retired'];
      fs.writeFileSync(ledgerPath, JSON.stringify(ledger));
      writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n'); f.commit('two');
      assert.equal(f.refresh().status, 'updated');
      assert.equal(fs.readFileSync(path.join(elsewhere, 'alpha', 'SKILL.md'), 'utf8'), 'not Toolkit\'s\n');
      assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v2\n');
    }],
    ['M12 and S2 a new commit with nothing to copy compares once, copies nothing, stamps, and stays silent', (f) => {
      writeIn(path.join(f.checkout, 'README.md'), 'docs only\n');
      const head = f.commit('two');
      const before = snapshot(f.target);
      const result = f.refresh();
      assert.equal(result.status, 'current');
      assert.equal(sessionRefreshCheck(result), null);
      assert.deepEqual(snapshot(f.target), before);
      assert.equal(JSON.parse(fs.readFileSync(f.stampPath, 'utf8')).source_commit, head);
    }],
    ['N1 a changed official n8n skill is refreshed in Antigravity in the same run', (f) => {
      writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v2\n'); f.commit('two');
      const result = f.refresh();
      assert.equal(result.status, 'updated');
      assert.equal(f.read('n8n-one-official', 'SKILL.md'), 'n8n v2\n');
    }],
    ['N2 without the Antigravity ledger, n8n copies recorded there are never refreshed at session start', (f) => {
      f.portable.remove();
      writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v2\n'); f.commit('two');
      const before = snapshot(f.target);
      assert.equal(f.refresh().status, 'not-opted-in');
      assert.deepEqual(snapshot(f.target), before);
    }],
    ['N3 the n8n copies in the apps\' own skills folders stay setup-only, and their ledger entries stay', (f) => {
      const appFolder = path.join(f.homeDir, '.agents', 'skills');
      writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v2\n'); f.commit('two');
      const ledgerPath = path.join(f.homeDir, '.ai-agent-toolkit', 'n8n-official-skills.json');
      assert.equal(f.refresh().status, 'updated');
      assert.equal(fs.readFileSync(path.join(appFolder, 'n8n-one-official', 'SKILL.md'), 'utf8'), 'n8n v1\n');
      assert.deepEqual(JSON.parse(fs.readFileSync(ledgerPath, 'utf8')).targets[appFolder], ['n8n-one-official']);
    }],
    ['N4 a hand copy with an n8n skill\'s name in Antigravity is never changed', (f) => {
      f.n8n.remove(f.n8n.antigravityTarget());
      writeIn(path.join(f.target, 'n8n-one-official', 'SKILL.md'), 'mine\n');
      writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v2\n'); f.commit('two');
      f.refresh();
      assert.equal(f.read('n8n-one-official', 'SKILL.md'), 'mine\n');
    }],
    ['S1 a stamp that matches the checkout costs no lock, no compare and no read of Antigravity\'s folder', (f) => {
      assert.equal(f.refresh().status, 'current', 'the first start compares once and stamps');
      fs.appendFileSync(path.join(f.target, 'alpha', 'SKILL.md'), 'edited by hand\n');
      let locks = 0;
      let compares = 0;
      const inspect = ManagedSkillCopies.prototype.inspect;
      ManagedSkillCopies.prototype.inspect = function counted() { compares += 1; return inspect.call(this); };
      let result;
      try { result = f.refresh({ lock: () => { locks += 1; return { acquired: true, release() {} }; } }); }
      finally { ManagedSkillCopies.prototype.inspect = inspect; }
      assert.deepEqual([result.status, locks, compares], ['current', 0, 0]);
      assert.equal(sessionRefreshCheck(result), null);
      assert.match(f.read('alpha', 'SKILL.md'), /edited by hand/, 'known limit: a hand edit waits for the next Toolkit update or setup');
    }],
    ['S4 a missing, unreadable or foreign stamp counts as changed: one full compare', (f) => {
      writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n');
      const head = f.commit('two');
      for (const stamp of [null, 'not json', '[]', JSON.stringify({ schema: 'other', source_commit: head }), JSON.stringify({ schema: 'ai-agent-toolkit.antigravity-refresh.v1', source_commit: 42 })]) {
        fs.rmSync(f.stampPath, { force: true });
        if (stamp !== null) writeIn(f.stampPath, stamp);
        fs.appendFileSync(path.join(f.target, 'alpha', 'SKILL.md'), 'stale\n');
        assert.equal(f.refresh().status, 'updated', String(stamp));
        assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v2\n');
      }
    }],
  ];
  for (const [name, check, options] of rows) await t.test(name, (st) => check(opted(st, options)));
});

// A record that cannot be read counted as "no copies", so the start said it had looked and closed an open problem.
const DAMAGES = [
  ['a folder in its place', (file) => { fs.rmSync(file); fs.mkdirSync(file); }],
  ['cut off half way', (file) => { const bytes = fs.readFileSync(file); fs.writeFileSync(file, bytes.subarray(0, bytes.length >> 1)); }],
  ['another format', (file) => fs.writeFileSync(file, '{"schema":"other","targets":{}}\n')],
];
for (const [how, damage] of DAMAGES) {
  test(`a record of Toolkit's Antigravity copies that cannot be read is not "no record": ${how}`, (t) => {
    const f = opted(t);
    writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n');
    writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v2\n');
    f.commit('two');
    const [portable, n8n] = ['antigravity-toolkit-skills.json', 'n8n-official-skills.json'].map((name) => path.join(f.homeDir, '.ai-agent-toolkit', name));
    const [portableBytes, n8nBytes] = [portable, n8n].map((file) => fs.readFileSync(file));
    const restore = (file, bytes) => { fs.rmSync(file, { recursive: true }); fs.writeFileSync(file, bytes); };

    damage(portable);
    const before = snapshot(f.target);
    const unread = f.refresh();
    assert.equal(unread.status, 'unread');
    assert.equal(sessionRefreshLooked(unread), false);
    assert.equal(sessionRefreshCheck(unread), null);
    assert.deepEqual(snapshot(f.target), before, 'nothing written');
    assert.equal(fs.existsSync(f.stampPath), false);
    restore(portable, portableBytes);

    // The record of the n8n copies beside it: what can be read is refreshed, and the rest stays open.
    damage(n8n);
    const damaged = fs.statSync(n8n).isFile() && fs.readFileSync(n8n, 'utf8');
    const half = f.refresh();
    assert.equal(half.status, 'updated');
    assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v2\n');
    assert.equal(f.read('n8n-one-official', 'SKILL.md'), 'n8n v1\n');
    assert.equal(sessionRefreshLooked(half), false, 'half a look proves nothing');
    assert.equal(sessionRefreshCheck(half).updated, true, 'and what it did is still told');
    assert.equal(f.refresh().status, 'unread', 'with nothing left to do but the record it cannot read');
    assert.equal(fs.existsSync(f.stampPath), false, 'no stamp, so the next start looks again');
    assert.equal(fs.statSync(n8n).isFile() && fs.readFileSync(n8n, 'utf8'), damaged, 'the damaged record is not written over');
    restore(n8n, n8nBytes);
    const whole = f.refresh();
    assert.deepEqual([whole.status, sessionRefreshLooked(whole)], ['updated', true]);
    assert.equal(f.read('n8n-one-official', 'SKILL.md'), 'n8n v2\n');
  });
}

test('the session-start check reports only a change or a failure', () => {
  assert.equal(sessionRefreshCheck({ status: 'not-opted-in' }), null);
  for (const status of ['current', 'not-installed', 'busy', 'no-source', 'unread']) assert.equal(sessionRefreshCheck({ status }), null, status);
  // Silence is not the same as a look: a busy refresh, or one with nothing to compare with, settles nothing.
  for (const status of ['not-opted-in', 'current', 'not-installed', 'updated', 'failed']) assert.equal(sessionRefreshLooked({ status }), true, status);
  for (const status of ['busy', 'no-source', 'unread']) assert.equal(sessionRefreshLooked({ status }), false, status);
  const updated = sessionRefreshCheck({ status: 'updated', copied: 2, pruned: 1, source: 'abc1234def567' });
  assert.equal(updated.status, 'passed');
  assert.equal(updated.updated, true);
  assert.equal(updated.run, 'abc1234def567', 'a later refresh on another commit gets its own update report');
  assert.equal(updated.summary, "refreshed 2 of Toolkit's copies and removed 1 retired skill. Start a new Antigravity session to load the changed skills.");
  assert.equal(`${updated.label}: ${updated.summary}`.split('Antigravity').length - 1, 2, 'the report line names Antigravity in its label and its next step only');
  const summary = (copied, pruned) => sessionRefreshCheck({ status: 'updated', copied, pruned }).summary.split('. ')[0];
  assert.equal(summary(1, 0), "refreshed 1 of Toolkit's copies");
  assert.equal(summary(0, 2), 'removed 2 retired skills');
});

test('the checkout commit is read from git files alone: loose or packed branch, detached, linked worktree', (t) => {
  const { checkoutCommit } = require('../scripts/toolkit-antigravity-project-skills.cjs');
  const f = opted(t, { copy: false });
  const head = gitIn(f.checkout, ['rev-parse', 'HEAD']);
  assert.equal(checkoutCommit(f.checkout), head, 'loose ref');
  gitIn(f.checkout, ['pack-refs', '--all']);
  assert.equal(fs.existsSync(path.join(f.checkout, '.git', 'refs', 'heads', 'main')), false);
  assert.equal(checkoutCommit(f.checkout), head, 'packed ref');
  const worktree = path.join(f.dir, 'worktree');
  gitIn(f.checkout, ['worktree', 'add', '-q', '-b', 'side', worktree]);
  writeIn(path.join(worktree, 'README.md'), 'side\n');
  gitIn(worktree, ['add', '-A']); gitIn(worktree, ['commit', '-q', '-m', 'side']);
  assert.equal(checkoutCommit(worktree), gitIn(worktree, ['rev-parse', 'HEAD']), 'linked worktree');
  gitIn(f.checkout, ['checkout', '-q', '--detach']);
  assert.equal(checkoutCommit(f.checkout), head, 'detached');
  assert.equal(checkoutCommit(path.join(f.dir, 'missing')), '', 'unreadable counts as changed');
});

// Setup's two Antigravity writes take the refresh lock a session-start refresh takes: setup waits for a
// refresh to finish, reports a lock that stays held and then writes nothing, and writes only while it holds
// the lock. The holder is another process, as another Toolkit run (a session start or a setup) is.
const { spawn } = require('node:child_process');
const { SetupRefreshLock } = require('../scripts/toolkit-antigravity-project-skills.cjs');
const BRIDGE = path.join(repoRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs');
const bridgeLock = () => refreshLock(() => require(BRIDGE));
const lockFile = (homeDir) => path.join(homeDir, '.ai-agent-toolkit', 'antigravity-refresh', 'update.lock');
const HOLDER = `
const fs = require('node:fs');
const [bridgePath, folder, release, linger] = process.argv.slice(1);
const bridge = require(bridgePath);
const lock = bridge.acquireLock(folder, { hook: true, syncSource: 'antigravity-refresh' });
if (!lock.acquired) { process.stdout.write('not acquired\\n'); process.exit(1); }
process.stdout.write('held\\n');
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
while (!fs.existsSync(release)) wait(20);
wait(Number(linger));
bridge.releaseLock(lock);
`;

// Another process holds the refresh lock until release() is called, then for lingerMs more.
async function holdRefreshLock(t, homeDir, lingerMs) {
  const release = path.join(homeDir, 'release-refresh-lock');
  const child = spawn(process.execPath, ['-e', HOLDER, BRIDGE, path.dirname(lockFile(homeDir)), release, String(lingerMs)], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const done = new Promise((resolve) => child.on('exit', resolve));
  // The temp home may already be gone when this runs, so the child is stopped rather than released.
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await done; });
  const first = await new Promise((resolve) => { let out = ''; child.stdout.on('data', (chunk) => { out += chunk; if (out.includes('\n')) resolve(out.trim()); }); child.on('exit', () => resolve(out.trim())); });
  assert.equal(first, 'held', 'the other process holds the refresh lock');
  return { release: () => fs.writeFileSync(release, ''), done };
}

// The owner's install, recording which process held the refresh lock at the moment it wrote.
function watched(owner, homeDir, seen) {
  return { install: () => { seen.push(JSON.parse(fs.readFileSync(lockFile(homeDir), 'utf8')).pid); return owner.install(); },
    rebuildRecord: () => owner.rebuildRecord(), remove: (...args) => owner.remove(...args), antigravityTarget: () => owner.antigravityTarget() };
}

test("setup's Antigravity writes name the real reason when the lock's program may not be a Toolkit run", (t) => {
  const f = opted(t);
  const unproved = 'which is running; the reason, and what to do';
  const lock = () => new SetupRefreshLock({ homeDir: f.homeDir, waitMs: 0, lock: () => ({ acquired: false, unproved, release() {} }) });
  const why = "setup wrote nothing: the lock on Toolkit's copies names a program which is running; the reason, and what to do";
  assert.equal(core.installOfficialN8nSkills({ host: 'codex' }, f.n8n, null, lock()), `not copied (${why}).`);
  assert.equal(core.applyAntigravitySkills({ setupChoices: { antigravitySkills: 'copy' } }, f.portable, f.n8n, null, { set() {} }, lock()), `not changed (${why}).`);
});

test("setup's Antigravity writes wait for a session start's refresh lock, report one that stays held, and never write alongside it", async (t) => {
  const f = opted(t);
  writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n');
  writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v2\n');
  f.commit('two');
  const offRecord = { calls: 0, set() { this.calls += 1; } };
  const holder = await holdRefreshLock(t, f.homeDir, 500);
  // Held for the whole wait: each write reports it and changes nothing, the owner's choice included.
  const short = new SetupRefreshLock({ homeDir: f.homeDir, lock: bridgeLock(), waitMs: 300 });
  const copy = (lock, owner = f.portable) => core.applyAntigravitySkills({ setupChoices: { antigravitySkills: 'copy' } }, owner, f.n8n, null, offRecord, lock);
  const heldLine = /^not changed \(another Toolkit run was updating Toolkit's copies for over 1 s, so setup wrote nothing; run setup again\)\.$/;
  assert.match(copy(short), heldLine);
  assert.match(core.applyAntigravitySkills({ setupChoices: { antigravitySkills: 'remove' } }, f.portable, f.n8n, null, offRecord, short), heldLine);
  assert.equal(core.installOfficialN8nSkills({ host: 'codex' }, f.n8n, null, short),
    "not copied (another Toolkit run was updating Toolkit's copies for over 1 s, so setup wrote nothing; run setup again).");
  assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v1\n');
  assert.equal(f.read('n8n-one-official', 'SKILL.md'), 'n8n v1\n');
  assert.ok(f.portable.hasCopies(), 'the remove answer removed nothing');
  assert.equal(offRecord.calls, 0, 'the answer is not recorded while it was not applied');
  // Released while setup waits: setup takes the lock once the refresh lets go, and writes only while it holds it.
  const long = new SetupRefreshLock({ homeDir: f.homeDir, lock: bridgeLock() });
  const seen = [];
  holder.release();
  const started = Date.now();
  assert.match(copy(long, watched(f.portable, f.homeDir, seen)), /^1 folder copies updated/);
  assert.ok(Date.now() - started >= 300, 'setup waited for the refresh to finish');
  assert.match(core.installOfficialN8nSkills({ host: 'codex' }, watched(f.n8n, f.homeDir, seen), null, long), /updated/);
  assert.deepEqual(seen, [process.pid, process.pid], 'setup wrote only while it held the refresh lock');
  assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v2\n');
  assert.equal(f.read('n8n-one-official', 'SKILL.md'), 'n8n v2\n');
  assert.equal(offRecord.calls, 1);
  assert.equal(fs.existsSync(lockFile(f.homeDir)), false, 'setup released the lock');
  await holder.done;
});

test('setup and a session-start refresh, one after the other, leave both skill records complete', (t) => {
  const f = opted(t);
  const lock = new SetupRefreshLock({ homeDir: f.homeDir, lock: bridgeLock() });
  const record = (name) => JSON.parse(fs.readFileSync(path.join(f.homeDir, '.ai-agent-toolkit', name), 'utf8')).targets;
  const claude = new OfficialN8nSkills({ toolkitRoot: f.checkout, host: 'claude-code', homeDir: f.homeDir, antigravity: true });
  const appFolders = [path.join(f.homeDir, '.agents', 'skills'), path.join(f.homeDir, '.claude', 'skills')];
  const complete = (label) => {
    const n8n = record('n8n-official-skills.json');
    for (const folder of [...appFolders, f.target]) assert.deepEqual(n8n[folder], ['n8n-one-official'], `${label}: ${folder}`);
    assert.deepEqual(record('antigravity-toolkit-skills.json')[f.target], ['alpha', 'beta'], label);
  };
  // Setup first (Claude Code adds its own folder's copies), then a session start after the update.
  writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n');
  writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v2\n');
  f.commit('two');
  assert.match(core.installOfficialN8nSkills({ host: 'claude-code' }, claude, null, lock), /updated/);
  assert.equal(f.refresh().status, 'updated');
  complete('setup, then the refresh');
  // A session start first, then setup.
  writeIn(path.join(f.checkout, 'skills', 'beta', 'SKILL.md'), 'beta v2\n');
  writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v3\n');
  f.commit('three');
  assert.equal(f.refresh().status, 'updated');
  assert.match(core.applyAntigravitySkills({ setupChoices: { antigravitySkills: 'copy' } }, f.portable, f.n8n, null, { set() {} }, lock), /current|updated/);
  assert.match(core.installOfficialN8nSkills({ host: 'claude-code' }, claude, null, lock), /updated/);
  complete('the refresh, then setup');
  assert.equal(fs.readFileSync(path.join(f.homeDir, '.claude', 'skills', 'n8n-one-official', 'SKILL.md'), 'utf8'), 'n8n v3\n');
});

// A record of Toolkit's copies that does not read: nothing acts on it as if it were empty, every start names it
// and setup rebuilds it.
const { InstallChecks } = require('../scripts/toolkit-update-report-causes.cjs');
const recordFile = (f, name) => path.join(f.homeDir, '.ai-agent-toolkit', name);
const PORTABLE_RECORD = 'antigravity-toolkit-skills.json';
const N8N_RECORD = 'n8n-official-skills.json';
const fsError = (code) => Object.assign(new Error(`${code}: held by the test`), { code });
// Makes fs[method] throw for one path, for the calls `fails(count)` picks.
function failing(t, method, file, code, fails = () => true) {
  const real = fs[method];
  let count = 0;
  fs[method] = (target, ...rest) => {
    if (typeof target === 'string' && path.resolve(target) === path.resolve(file) && fails(count += 1)) throw fsError(code);
    return real(target, ...rest);
  };
  const restore = () => { fs[method] = real; };
  t.after(restore);
  return restore;
}
const bytesOf = (file) => (fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : 'a folder');
const freeLock = (f) => new SetupRefreshLock({ homeDir: f.homeDir, lock: () => ({ acquired: true, release() {} }) });
function setupAnswer(f, choice, offRecord = { set() {} }) {
  return core.applyAntigravitySkills({ setupChoices: { antigravitySkills: choice } }, f.portable, f.n8n, null, offRecord, freeLock(f));
}
const keptRecords = (f) => { try { return fs.readdirSync(path.join(f.homeDir, '.ai-agent-toolkit', 'backups', 'damaged-records')).sort(); } catch { return []; } };
function v2(f) {
  writeIn(path.join(f.checkout, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n');
  writeIn(path.join(f.checkout, ...N8N_REL, 'n8n-one-official', 'SKILL.md'), 'n8n v2\n');
  f.commit('two');
}

for (const [how, damage] of [...DAMAGES, ['held by another program', null]]) {
  test(`a record that does not read stops the look, the copy and the removal, and stays as it is: ${how}`, (t) => {
    const f = opted(t);
    v2(f);
    const file = recordFile(f, PORTABLE_RECORD);
    if (damage) damage(file);
    const [copies, record] = [snapshot(f.target), bytesOf(file)];
    const restore = damage ? () => {} : failing(t, 'readFileSync', file, 'EACCES');
    for (const run of ['hasCopies', 'install', 'remove', 'recorded', 'outOfDate']) {
      assert.throws(() => f.portable[run](), damage ? /^Error: Toolkit's record of these copies is damaged$/ : /cannot be read \(file error EACCES\)$/, run);
    }
    restore();
    assert.deepEqual(snapshot(f.target), copies);
    assert.equal(bytesOf(file), record);
  });
}

test('a record another program holds for a moment is read again before it counts as one that cannot be read', (t) => {
  const f = opted(t);
  failing(t, 'readFileSync', recordFile(f, PORTABLE_RECORD), 'EBUSY', (count) => count === 1);
  assert.equal(f.portable.hasCopies(), true);
});

for (const [name, first] of [[PORTABLE_RECORD, 'alpha'], [N8N_RECORD, 'n8n-one-official']]) {
  test(`a later read of the record that fails in the same refresh closes nothing and writes nothing over it: ${name}`, (t) => {
    const f = opted(t);
    v2(f);
    const file = recordFile(f, name);
    const before = fs.readFileSync(file, 'utf8');
    const old = f.read(first, 'SKILL.md');
    const restore = failing(t, 'readFileSync', file, 'EBUSY', (count) => count > 1);
    const result = f.refresh();
    restore();
    assert.equal(sessionRefreshLooked(result), false, 'an open problem stays open');
    assert.match(result.records.join(), /cannot be read \(file error EBUSY\)/, 'and the start says why');
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.equal(f.read(first, 'SKILL.md'), old);
    assert.equal(fs.existsSync(f.stampPath), false, 'the next start tries again');
    assert.equal(f.refresh().status, 'updated');
    assert.equal(sessionRefreshLooked(f.refresh()), true);
  });
}

for (const [name, says] of [[PORTABLE_RECORD, 'Toolkit skills in Antigravity'], [N8N_RECORD, 'official n8n skills']]) {
  test(`a damaged record is named at each start until setup rebuilds it: ${name}`, (t) => {
    const { addSessionRefreshChecks } = require('../scripts/toolkit-antigravity-project-skills.cjs');
    const f = opted(t);
    const named = () => {
      const found = new InstallChecks();
      addSessionRefreshChecks(found, f.refresh());
      const result = found.result();
      assert.ok(result.looked.includes('copy-records'));
      return result.checks.find((entry) => entry.id === 'copy-records');
    };
    assert.equal(named(), undefined);
    DAMAGES[1][1](recordFile(f, name));
    for (const start of ['first', 'second', 'third']) {
      const entry = named();
      assert.equal(entry?.status, 'action-required', start);
      assert.match(entry.summary, new RegExp(`^${says}: Toolkit's record of these copies is damaged\\.`));
      assert.match(entry.action, /`setup toolkit`/);
    }
    setupAnswer(f, 'copy');
    core.installOfficialN8nSkills({ host: 'codex' }, f.n8n, null, freeLock(f));
    assert.equal(named(), undefined);
  });
}

for (const [how, damage] of DAMAGES) {
  test(`setup rebuilds a damaged record: Toolkit's copies are current again, the user's own stay, the damaged one is kept: ${how}`, (t) => {
    const f = opted(t);
    // The user's own folder under a name Toolkit adds later.
    writeIn(path.join(f.target, 'gamma', 'SKILL.md'), 'my own gamma\n');
    writeIn(path.join(f.checkout, 'skills', 'gamma', 'SKILL.md'), 'gamma v1\n');
    f.commit('gamma');
    const [portable, n8n] = [recordFile(f, PORTABLE_RECORD), recordFile(f, N8N_RECORD)];
    const good = [portable, n8n].map((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
    damage(portable); damage(n8n);

    assert.match(setupAnswer(f, 'copy'), /^rebuilt the damaged record of these copies .*kept your own copies of gamma/);
    assert.match(core.installOfficialN8nSkills({ host: 'codex' }, f.n8n, null, freeLock(f)), /^rebuilt the damaged record of these copies /);
    assert.deepEqual([portable, n8n].map((file) => JSON.parse(fs.readFileSync(file, 'utf8'))), good, 'the other app\'s folder is in the n8n record too');
    assert.equal(f.read('gamma', 'SKILL.md'), 'my own gamma\n');
    assert.equal(keptRecords(f).length, 2);

    v2(f);
    assert.equal(f.refresh().status, 'updated');
    assert.deepEqual([f.read('alpha', 'SKILL.md'), f.read('n8n-one-official', 'SKILL.md')], ['alpha v2\n', 'n8n v2\n']);
    assert.doesNotMatch(setupAnswer(f, 'copy'), /rebuilt/, 'once');
  });
}

test('setup takes the copies a cut-off record still names as its own, and an older copy it cannot prove as the user\'s', (t) => {
  const f = opted(t);
  v2(f); // the copies are older than the checkout now, so none is an exact copy
  writeIn(path.join(f.checkout, 'skills', 'beta', 'SKILL.md'), 'beta v2\n');
  f.commit('beta');
  const file = recordFile(f, PORTABLE_RECORD);
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.slice(0, text.indexOf('"beta"') + 3));
  assert.match(setupAnswer(f, 'copy'), /1 folder copies updated; kept your own copies of beta/);
  assert.deepEqual([f.read('alpha', 'SKILL.md'), f.read('beta', 'SKILL.md')], ['alpha v2\n', 'beta v1\n']);
  assert.deepEqual(f.portable.recorded().map((row) => row.skill), ['alpha']);
});

test('the copy answer keeps the n8n copies in Antigravity when the rebuilt record can claim no other folder there', (t) => {
  const f = opted(t);
  for (const name of ['alpha', 'beta']) writeIn(path.join(f.checkout, 'skills', name, 'SKILL.md'), `${name} v2\n`);
  f.commit('two');
  DAMAGES[0][1](recordFile(f, PORTABLE_RECORD));
  assert.match(setupAnswer(f, 'copy'), /kept your own copies of alpha, beta/);
  assert.equal(f.portable.hasCopies(), false);
  const real = os.homedir;
  t.after(() => { os.homedir = real; });
  os.homedir = () => f.homeDir;
  const said = core.installOfficialN8nSkills({ host: 'codex', repoRoot: f.checkout, setupChoices: { antigravitySkills: 'copy' } }, undefined, null, freeLock(f));
  os.homedir = real;
  assert.doesNotMatch(said, /removed/);
  assert.equal(f.read('n8n-one-official', 'SKILL.md'), 'n8n v1\n');
});

test('with a damaged record, the remove answer takes Toolkit\'s copies and leaves the user\'s own', (t) => {
  const f = opted(t);
  writeIn(path.join(f.target, 'mine', 'SKILL.md'), 'mine\n');
  for (const name of [PORTABLE_RECORD, N8N_RECORD]) DAMAGES[1][1](recordFile(f, name));
  assert.match(setupAnswer(f, 'remove'), /removed 3 Toolkit skill folders\.$/);
  assert.deepEqual(fs.readdirSync(f.target), ['mine']);
  assert.deepEqual(f.n8n.recorded().map((row) => row.target), [path.join(f.homeDir, '.agents', 'skills')], 'the app folder\'s copies stay recorded');
});

// PR 2312 G2 L2. Red before: setup said only how many folders it removed, so the older copies stayed with no word.
test('after a rebuild, the remove answer names the folders it left and says how many it took because they match', (t) => {
  const f = opted(t);
  v2(f); // alpha and the n8n copies are older than the checkout now; beta still matches it
  for (const name of [PORTABLE_RECORD, N8N_RECORD]) DAMAGES[0][1](recordFile(f, name));
  assert.equal(setupAnswer(f, 'remove'), 'rebuilt the damaged record of these copies (the damaged one is kept in ~/.ai-agent-toolkit/backups/damaged-records), '
    + "counting 1 folder as Toolkit's because it matches this Toolkit version exactly; removed 1 Toolkit skill folders; "
    + 'left alpha, n8n-one-official, which Toolkit cannot prove are its own: delete them yourself if you do not want them.');
  assert.deepEqual(fs.readdirSync(f.target).sort(), ['alpha', 'n8n-one-official']);
  assert.equal(setupAnswer(f, 'remove'), 'removed 0 Toolkit skill folders.', 'with a good record the user\'s own folders are not listed');
});

test('a rebuild counts only the folders the damaged record no longer names', (t) => {
  const f = opted(t);
  const file = recordFile(f, PORTABLE_RECORD);
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.slice(0, text.indexOf('"beta"') + 3));
  assert.match(setupAnswer(f, 'copy'), /counting 1 folder as Toolkit's because it matches this Toolkit version exactly; 2 already current\.$/);
  fs.writeFileSync(file, text.slice(0, text.indexOf('"beta"') + 6));
  const named = setupAnswer(f, 'copy');
  assert.match(named, /^rebuilt /);
  assert.doesNotMatch(named, /counting/);
  // The n8n record covers every app's folder, so its count does too.
  DAMAGES[0][1](recordFile(f, N8N_RECORD));
  assert.match(core.installOfficialN8nSkills({ host: 'codex' }, f.n8n, null, freeLock(f)), /counting 2 folders as Toolkit's because they match this Toolkit version exactly; /);
});

// PR 2312 G2 L5. Red before: the start copied every folder back, though the user had just chosen Remove.
test('copies that setup removes between a start\'s two reads stay gone', (t) => {
  const f = opted(t);
  v2(f);
  const result = f.refresh({ lock: (folder) => { assert.match(setupAnswer(f, 'remove'), /removed 3 Toolkit skill folders\.$/); return bridgeLock()(folder); } });
  assert.deepEqual([result.status, result.copied], ['not-opted-in', 0]);
  assert.equal(fs.existsSync(lockFile(f.homeDir)), false, 'the lock is free again');
  assert.deepEqual(fs.readdirSync(f.target), []);
  assert.equal(f.portable.hasCopies(), false);
  assert.equal(fs.existsSync(f.stampPath), false);
});

test('setup changes nothing and saves no answer while another program holds the record', (t) => {
  const f = opted(t);
  v2(f);
  const restore = failing(t, 'readFileSync', recordFile(f, PORTABLE_RECORD), 'EPERM');
  const saved = [];
  for (const choice of ['copy', 'remove']) {
    assert.equal(setupAnswer(f, choice, { set: (...answer) => saved.push(answer) }), "not changed (Toolkit's record of these copies cannot be read (file error EPERM)).");
  }
  restore();
  assert.deepEqual(saved, []);
  assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v1\n');
  assert.deepEqual(keptRecords(f), [], 'a good record is never set aside');
});

test('setup shows copies whose record is damaged as there, so its n8n copies beside them stay', (t) => {
  const f = opted(t);
  DAMAGES[1][1](recordFile(f, PORTABLE_RECORD));
  const state = core.antigravityState({ repoRoot: f.checkout }, f.portable);
  assert.deepEqual(state, { installed: true, copies: true, outOfDate: null, record: 'damaged' });
  const row = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'codex']), { ...core.documentationFixtureState(), antigravity: state })
    .find((spec) => spec.id === 'antigravity-skills');
  assert.equal(row.recommended, 'copy');
  assert.match(JSON.stringify(row), /Toolkit's record of them is damaged, so setup rebuilds it and refreshes them/);
});

test('a ~/.gemini folder that cannot be looked at is a failed refresh, and never hides the copies from setup', (t) => {
  const f = opted(t);
  v2(f);
  failing(t, 'statSync', path.join(f.homeDir, '.gemini'), 'EACCES');
  const result = f.refresh();
  assert.deepEqual([result.status, result.error], ['failed', 'EACCES']);
  assert.match(sessionRefreshCheck(result).summary, /file error EACCES/);
  assert.equal(f.read('alpha', 'SKILL.md'), 'alpha v1\n');
  assert.deepEqual(core.antigravityState({ repoRoot: f.checkout }, f.portable), { installed: false, copies: true, outOfDate: 1 });
});
