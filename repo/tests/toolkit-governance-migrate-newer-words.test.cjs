'use strict';

// #1546 row 179: `toolkit governance migrate` asks once in the owner's own terminal and then works through several
// repositories. What the owner says in a chat while it works is checked in front of each repository's writes, by the
// same check every governance answer goes through (toolkit-governance-later-words.cjs). Real prompt check, real
// command, a fixture GitHub that records every write.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { makeGoverned } = require('./toolkit-governed-fixture-support.cjs');
const { says } = require('./support/governance-summary-fixture.cjs');
const { removal, SESSION: REMOVING } = require('./support/governance-turn-off-fixture.cjs');
const scripts = path.join(__dirname, '..', 'scripts');
const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
const ruleset = require(path.join(scripts, 'toolkit-governance-ruleset.cjs'));

const SLUGS = ['toolkit-test-fixture/one', 'toolkit-test-fixture/two', 'toolkit-test-fixture/zed'];
const MORE = /^You said yes to these changes, then: "([^\n]+)"\. Nothing more was written\.$/m;

// Three governed repositories under one projects folder, on a scratch home. `during(slug)` runs inside each ruleset
// write, and `answers` are the owner's presses of Enter (true) or not, in order.
function projects(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-migrate-words-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), folder = path.join(root, 'projects');
  for (const slug of SLUGS) makeGoverned(path.join(folder, slug.split('/')[1]), slug.split('/')[1], { home });
  const ctx = { repo: path.join(folder, 'one'), registryOptions: { userHome: home, testOnly: true } };
  const written = [], secured = [], rulesets = {};
  const migrate = async (answers, { during = () => {}, asking = () => {}, drift = false } = {}) => {
    let out = '';
    const asked = [];
    const cli = new ToolkitGovernanceCli({
      stdout: { write: text => { out += text; return true; } }, stderr: { write: () => true }, interactive: true, cwd: folder, environment: {}, registryOptions: ctx.registryOptions,
      confirm: async effect => { asked.push(effect); asking(asked.length); return answers.shift() ?? false; },
      rulesetReader: slug => ({ ok: true, dependabotRules: [], rulesets: rulesets[slug] || [] }),
      rulesetCreator: slug => { written.push(slug); during(slug); rulesets[slug] = [ruleset.noForcePushRulesetBody()]; return { ok: true, id: 1 }; },
      protectionReader: () => ({ ok: false, reason: 'gh-unavailable' }),
      securityReader: () => (drift ? { ok: true, visibility: 'public', alerts: 'disabled', binding: { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') } } : { ok: false, reason: 'gh-unavailable' }),
      securityWriter: (slug, plan) => { secured.push(slug); return Object.keys(plan).filter(key => plan[key]).map(setting => ({ setting, ok: true, reason: null })); },
    });
    const code = await cli.main(['migrate', '--root', folder]);
    return { code, out, asked };
  };
  return { ctx, home, migrate, written, secured };
}

test('red-first: a no typed in a chat while migrate writes the first repository stops the others, after one question', async t => {
  for (const words of ['stop, leave the rulesets alone', 'do not touch branch rules']) {
    const { ctx, migrate, written } = projects(t);
    const { out, asked } = await migrate([true, false], { during: slug => { if (slug === SLUGS[0]) says(ctx, words, 'session-chat'); } });
    assert.deepEqual(written, [SLUGS[0]], words);
    assert.equal(MORE.exec(out)?.[1], words, out);
    assert.equal(asked.length, 2, 'the list once, and once whether the rest still goes ahead');
    assert.match(asked[1], /the rest/);
    assert.match(out, /^Stopped: nothing was written on toolkit-test-fixture\/two and toolkit-test-fixture\/zed\. Run toolkit governance migrate again to go on there\.$/m);
  }
});

test('red-first: Enter at that question goes on with the rest, and newer words are asked about again', async t => {
  const { ctx, migrate, written } = projects(t);
  const { out, asked } = await migrate([true, true, false], { during: slug => { if (slug !== SLUGS[2]) says(ctx, slug === SLUGS[0] ? 'wait with the rulesets' : 'no, stop the ruleset changes', 'session-chat'); } });
  assert.deepEqual(written, SLUGS.slice(0, 2));
  assert.equal(asked.length, 3);
  assert.match(out, /then: "no, stop the ruleset changes"\. Nothing more was written\./);
});

test('red-first: the free security settings stop on newer words too', async t => {
  const { ctx, migrate, secured } = projects(t);
  await migrate([true, false], { drift: true, during: slug => { if (slug === SLUGS[2]) says(ctx, 'leave the GitHub settings alone', 'session-chat'); } });
  assert.deepEqual(secured, []);
});

test('control: words said before the owner pressed Enter, and about other work, stop nothing', async t => {
  const { ctx, migrate, written, secured } = projects(t);
  const { out, asked } = await migrate([true], { drift: true, asking: () => says(ctx, 'hold on with the rulesets', 'session-chat'), during: () => says(ctx, 'run the tests and do not push', 'session-chat') });
  assert.deepEqual(written, SLUGS);
  assert.deepEqual(secured, SLUGS);
  assert.equal(asked.length, 1);
  assert.doesNotMatch(out, /Nothing (?:more )?was written/);
});

// PR 2218 G2 H1: the message is an answer to another question and says no to this too.
test('red-first: a Keep all on for remove toolkit that also says no to the settings stops the rest; a plain one does not', async t => {
  for (const [message, writes] of [['C, and do not touch my GitHub settings either', 1], ['leave them all as they are now, C', 1], ['C', 3]]) {
    const { ctx, home, migrate, written } = projects(t);
    const r = removal(t, SLUGS.map(repository => ({ repository, state: 'on' })), { home, transport: {}, rulesets: {} });
    assert.equal(r.main(['plan']), 0, r.errors.join('\n'));
    const code = r.code();
    const during = slug => {
      if (slug !== SLUGS[0]) return;
      const context = says(ctx, message, REMOVING);
      r.main(['turn-off', '--confirm', code, '--answers', `${/--answers "([^:"]+): ANSWER"/.exec(context)[1]}: C`, '--ticket', /--ticket ([0-9a-f]{32})/.exec(context)[1]]);
      assert.match(r.lines.join('\n'), /^Kept on: /m, r.errors.join('\n'));
    };
    const { out } = await migrate([true, false], { during });
    assert.deepEqual(written, SLUGS.slice(0, writes), message);
    if (writes === 1) assert.equal(MORE.exec(out)?.[1], message, out);
  }
});
