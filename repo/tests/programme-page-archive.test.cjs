'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { pageFixture } = require('./support/programme-page-fixture.cjs');

// Active groups only: the page always moves RETIRED and older COMPLETED rows into archive comments,
// so tests about archiving for size use rows that move only when the page is too large.
const SIZE_GROUPS = ['OPTIONAL', 'QUEUED', 'NOW'];
// Hand-written text that needs all five comment slots: one per graph group (RETIRED, COMPLETED,
// QUEUED, NOW) and one for the marked notes.
const FIVE_PARTS = '# Programme\n\nKept.\n\n## Archive\n\n' + 'Notes. '.repeat(1000) + '\n\n## Live\n\n' + 'Live. '.repeat(7300);

// Wide escaped graph rows leave a whole-row margin for trace and finding growth.
// These recovery tests exercise comment custody, not a prefix boundary changing mid-pass.
function archiveFixture() {
  const f = pageFixture(state, { count: 20, groups: ['RETIRED'], hand: '# Programme\n\n' + 'Notes. '.repeat(4900) });
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => {
    for (const outcome of doc.outcomes) outcome.name = `${outcome.name.split(' ').slice(0, 2).join(' ')} ${'&'.repeat(190)}`; return doc;
  } });
  return f;
}

test('an explicitly excluded registered part reposts unchanged content and settles within budget', () => {
  const f = archiveFixture();
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const entry = f.parent().page_archive[0], id = entry.comment_id;
  const body = f.github.comments.get(id).body, posts = f.posts().length, edits = f.edits().length;
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => {
    doc.page_archive[0].untrusted_ids = [id]; return doc;
  } });
  assert.deepEqual(f.make().run({ apply: true }).holds, [], 'exclusion must not cause EFFECT_UNKNOWN');
  const next = f.parent().page_archive[0];
  assert.notEqual(next.comment_id, id);
  assert.equal(next.state, 'moved');
  assert.equal(f.posts().length, posts + 1);
  assert.ok(f.posts().length - posts <= 5);
  assert.equal(f.edits().length, edits);
  assert.equal(f.github.comments.get(id).body, body);
  assert.ok(next.untrusted_ids.includes(id));
  const writes = f.github.mutations();
  assert.equal(f.make().run({ apply: true }).summary, 'No changes');
  assert.equal(f.github.mutations(), writes);
});

test('archive trust guidance covers duplicates and keeps findings open until disposed', () => {
  const text = state.FINDING_CODES.ARCHIVE_COMMENT_UNTRUSTED.next_action;
  assert.doesNotMatch(text, /detached/);
  assert.match(text, /inspect the archive comments on the page this finding names/);
  assert.match(text, /archived notes are in the saved page copies in the private store under page-copies\/issue-<n>\/ and are restored by putting them back on the page under `## Archive`/);
  assert.match(state.findingText({ code: 'ARCHIVE_COMMENT_UNTRUSTED', issue: 12, diagnostics: { reason: 'missing' } }), /page-copies\/issue-12\/ and are restored by putting them back/);
  assert.match(text, /finding stays open until disposed/);
});

// One archive writer: where the governance App's sweep runs, only it posts or edits archive comments.
// A cloud pass signs in as the App (a `[bot]` login) and carries the explicit cloud flag; a local pass
// is a computer's run under the owner's login.
const BOT = 'toolkit-bot[bot]';
const ARCHIVE_PREFIX = '<!-- programme-page-archive key=';
const cloudPass = (f, options = { apply: true }) => { f.github.login = BOT; return f.make({ cloud: true }).run(options); };
const localPass = (f, options = { apply: true }) => { f.github.login = 'owner'; return f.make().run(options); };
const archiveComments = f => [...f.github.comments.values()].filter(comment => comment.issue === 12 && comment.body.startsWith(ARCHIVE_PREFIX));
const keyOf = comment => comment.body.slice(ARCHIVE_PREFIX.length, comment.body.indexOf(' -->'));
const untrustedFindings = f => (f.parent().attention || []).filter(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED');
// A small page whose RETIRED rows the first cloud pass archives in one bot-written part.
function botPage(hand = '# Programme\n\nKept.\n') {
  const f = pageFixture(state, { count: 6, groups: ['RETIRED', 'QUEUED'], hand });
  assert.deepEqual(cloudPass(f).holds, []);
  assert.deepEqual(f.parent().page_archive.map(entry => [entry.key, entry.login, entry.state]), [['graph-retired-1', BOT, 'moved']]);
  return f;
}

for (const route of ['apply', 'recovery']) test(`D3: six changing graph parts across alternating cloud and local passes leave one bot comment per part, ${route}`, () => {
  const f = archiveFixture();
  assert.deepEqual(cloudPass(f).holds, []);
  assert.equal(f.parent().page_archive.length, 1);
  const first = f.parent().page_archive[0];
  assert.equal(first.login, BOT);
  const issue = Number(/\|[^|\n]*\|#(\d+)\|/.exec(f.github.comments.get(first.comment_id).body)[1]);
  for (let pass = 0; pass < 6; pass++) {
    const cloud = pass % 2 === 1;
    f.store.mutate('parent', 12, { writer: f.writer, change: doc => {
      doc.outcomes.find(outcome => outcome.issue === issue).name = `Revision ${pass}`; return doc;
    } });
    const posts = f.posts().length, edits = f.edits().length;
    if (route === 'recovery' && cloud) {
      // The edit lands but its reply is lost: the next cloud pass reads it back, never writing twice.
      let lost = false;
      f.github.intercept(call => {
        if (!lost && call.method === 'PATCH' && /issues\/comments\//.test(call.path)) {
          lost = true; f.github.route(call.method, call.path, call.body);
          throw Object.assign(new Error('Lost edit reply'), { code: 'PASS_LOCK_LOST' });
        }
      });
      f.github.login = BOT;
      assert.throws(() => f.make({ cloud: true }).run({ apply: true }), { code: 'PASS_LOCK_LOST' });
      f.github.hooks = [];
    }
    assert.deepEqual((cloud ? cloudPass(f) : localPass(f)).holds, []);
    const current = f.parent().page_archive[0];
    assert.equal(f.posts().length, posts, 'no pass posts a second copy of the part');
    assert.equal(f.edits().length, edits + (cloud ? 1 : 0), cloud ? 'the cloud pass edits its own part in place' : 'a local pass edits no archive comment');
    assert.equal(current.comment_id, first.comment_id);
    assert.equal(current.login, BOT);
    assert.deepEqual(archiveComments(f).map(comment => comment.id), [first.comment_id], 'one comment per part');
    assert.equal(current.untrusted_ids, undefined);
    assert.deepEqual(untrustedFindings(f), []);
    // The renamed row stays on the page until the next cloud pass archives it; nothing links a placeholder.
    assert.equal(f.page().includes(`Revision ${pass}`), !cloud);
    assert.doesNotMatch(f.page(), /issuecomment-9{15}/);
    assert.ok(f.page().includes(`#issuecomment-${first.comment_id}`));
  }
});

test('A7: with no sweep App, alternating owner accounts keep posting a fresh copy and retire prior ids quietly', () => {
  const f = archiveFixture();
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.parent().page_archive.length, 1);
  const issue = Number(/\|[^|\n]*\|#(\d+)\|/.exec(f.github.comments.get(f.parent().page_archive[0].comment_id).body)[1]);
  const replaced = [];
  for (let pass = 0; pass < 4; pass++) {
    f.github.login = pass % 2 ? 'owner' : 'second-login';
    const previous = f.parent().page_archive[0], oldBody = f.github.comments.get(previous.comment_id).body;
    f.store.mutate('parent', 12, { writer: f.writer, change: doc => {
      doc.outcomes.find(outcome => outcome.issue === issue).name = `Revision ${pass}`; return doc;
    } });
    const posts = f.posts().length, edits = f.edits().length;
    assert.deepEqual(f.make().run({ apply: true }).holds, []);
    const current = f.parent().page_archive[0];
    assert.equal(f.posts().length, posts + 1, 'exactly one post per content change');
    assert.equal(f.edits().length, edits, 'the other account is never edited');
    assert.equal(f.github.comments.get(previous.comment_id).body, oldBody);
    assert.equal(current.login, f.github.login);
    assert.notEqual(current.comment_id, previous.comment_id);
    replaced.push(previous.comment_id);
    assert.ok((current.untrusted_ids || []).length <= 32);
    assert.equal(f.parent().page_archive.length, 1);
    assert.equal((f.parent().attention || []).some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED'), false);
  }
  assert.ok(replaced.every(id => f.parent().page_archive[0].untrusted_ids.includes(id)));
});

test('A1/A4: an unchanged bot page is left alone by cloud and local passes, and keeps its links', () => {
  const f = botPage();
  const [entry] = f.parent().page_archive;
  for (const pass of [cloudPass, localPass, localPass, cloudPass]) {
    const posts = f.posts().length, edits = f.edits().length;
    assert.deepEqual(pass(f).holds, []);
    assert.equal(f.posts().length, posts);
    assert.equal(f.edits().length, edits);
    assert.deepEqual(f.parent().page_archive, [entry]);
    assert.ok(f.page().includes(`#issuecomment-${entry.comment_id}`));
    assert.doesNotMatch(f.page(), /\|#100\|/, 'the archived row stays archived');
  }
});

test('A5: a task retired between bot runs stays on the page under a local pass; the next cloud pass edits it into the part', () => {
  const f = botPage();
  const [entry] = f.parent().page_archive;
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.outcomes.find(outcome => outcome.issue === 101).class = 'RETIRED'; return doc; } });
  Object.assign(f.github.issues.get(101), { state: 'closed', state_reason: 'not_planned', closed_at: f.NOW });
  const posts = f.posts().length, edits = f.edits().length;
  assert.deepEqual(localPass(f).holds, []);
  assert.equal(f.posts().length, posts, 'a local pass posts no archive comment');
  assert.equal(f.edits().length, edits, 'a local pass edits no archive comment');
  assert.match(f.page(), /\|#101\|/, 'the retired row stays on the page');
  assert.doesNotMatch(f.page(), /issuecomment-9{15}/);
  assert.deepEqual(untrustedFindings(f), []);
  assert.deepEqual(f.parent().page_archive, [entry]);
  assert.deepEqual(cloudPass(f).holds, []);
  assert.equal(f.posts().length, posts);
  assert.equal(f.edits().length, edits + 1);
  assert.doesNotMatch(f.page(), /\|#101\|/);
  assert.match(f.github.comments.get(entry.comment_id).body, /\|#101\|/);
  assert.deepEqual(archiveComments(f).map(comment => comment.id), [entry.comment_id]);
});

test('A3: the cloud pass takes over a part another login wrote with one copy, then edits in place; local passes then post nothing', () => {
  const f = pageFixture(state, { count: 6, groups: ['RETIRED', 'QUEUED'], hand: '# Programme\n\nKept.\n' });
  assert.deepEqual(localPass(f).holds, []);
  const [owned] = f.parent().page_archive;
  assert.equal(owned.login, 'owner', 'before any bot run the owner archives as today');
  const rename = text => f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.outcomes.find(outcome => outcome.issue === 100).name = text; return doc; } });
  rename('Taken over');
  const posts = f.posts().length;
  assert.deepEqual(cloudPass(f).holds, []);
  const [taken] = f.parent().page_archive;
  assert.equal(f.posts().length, posts + 1, 'one bot copy');
  assert.equal(taken.login, BOT);
  assert.ok(taken.untrusted_ids.includes(owned.comment_id));
  assert.deepEqual(untrustedFindings(f), []);
  rename('Local change');
  const edits = f.edits().length;
  assert.deepEqual(localPass(f).holds, []);
  assert.equal(f.posts().length, posts + 1);
  assert.equal(f.edits().length, edits);
  rename('Cloud change');
  assert.deepEqual(cloudPass(f).holds, []);
  assert.equal(f.posts().length, posts + 1);
  assert.equal(f.edits().length, edits + 1);
  assert.equal(f.parent().page_archive[0].comment_id, taken.comment_id);
});

test('A9: a local pass detaches an edited bot part without posting, and keeps posting nothing until the bot reposts it', () => {
  const f = botPage();
  const [entry] = f.parent().page_archive;
  f.github.comments.get(entry.comment_id).body += '\nOwner edit.';
  const posts = f.posts().length, edits = f.edits().length;
  for (let pass = 0; pass < 2; pass++) {
    assert.deepEqual(localPass(f).holds, []);
    assert.equal(f.posts().length, posts, 'the detached part waits for the bot');
    assert.equal(f.edits().length, edits);
    assert.equal(f.parent().page_archive[0].comment_id, null);
    assert.ok(f.parent().page_archive[0].untrusted_ids.includes(entry.comment_id));
    assert.match(f.page(), /\|#100\|/, 'its rows are back on the page');
  }
  assert.equal(untrustedFindings(f).length, 1);
  assert.deepEqual(cloudPass(f).holds, []);
  assert.equal(f.posts().length, posts + 1);
  assert.equal(f.edits().length, edits, 'the edited comment is never edited back');
  const [fresh] = f.parent().page_archive;
  assert.equal(fresh.login, BOT);
  assert.notEqual(fresh.comment_id, entry.comment_id);
  assert.doesNotMatch(f.page(), /\|#100\|/);
});

test('the refresh command tells the reconciler whether it is the cloud sweep: a local refresh on a bot page posts nothing', t => {
  const os = require('node:os');
  const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
  const f = pageFixture(state, { count: 6, groups: ['RETIRED', 'QUEUED'], hand: '# Programme\n\nKept.\n' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-archive-writer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const refresh = cloud => {
    f.github.login = cloud ? BOT : 'owner';
    let output = '';
    const code = cli.main(['refresh', '--json'], { transport: f.github, binding: f.binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: '.',
      toolkitVersion: '3.57.0', now: () => f.NOW, lockFile: cloud ? null : path.join(dir, 'pass.lock'),
      environment: cloud ? { GITHUB_ACTIONS: 'true', TOOLKIT_PROGRAMME_CLOUD_SWEEP: '1', SWEEP_LOGIN: BOT } : {}, stdout: { write: text => { output += text; } } });
    return { code, report: JSON.parse(output) };
  };
  assert.deepEqual(refresh(true).report.holds, []);
  const [entry] = f.parent().page_archive;
  assert.equal(entry.login, BOT, 'the cloud sweep archives under the App');
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.outcomes.find(outcome => outcome.issue === 100).name = 'Renamed locally'; return doc; } });
  const posts = f.posts().length, edits = f.edits().length;
  assert.deepEqual(refresh(false).report.holds, []);
  assert.equal(f.posts().length, posts, 'a local refresh posts no archive comment');
  assert.equal(f.edits().length, edits, 'a local refresh edits no archive comment');
  assert.match(f.page(), /Renamed locally/);
  assert.deepEqual(refresh(true).report.holds, []);
  assert.equal(f.posts().length, posts);
  assert.equal(f.edits().length, edits + 1, 'the next cloud sweep edits its part in place');
  assert.deepEqual(archiveComments(f).map(comment => comment.id), [entry.comment_id]);
});

test('A8: a local pass whose waiting rows would fill the page holds only its body with a plain detail; the next cloud pass draws it', () => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  assert.deepEqual(cloudPass(f).holds, []);
  const archived = f.parent().page_archive.filter(entry => entry.kind === 'graph');
  assert.ok(archived.length && archived.every(entry => entry.login === BOT));
  // Every archived row changes, so none of them is still in a verified part.
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { for (const outcome of doc.outcomes) outcome.name = `Renamed ${outcome.issue} ${'y'.repeat(200)}`; return doc; } });
  const page = f.page(), posts = f.posts().length, edits = f.edits().length;
  const result = localPass(f);
  assert.deepEqual(result.holds.map(hold => [hold.code, hold.target]), [['ARCHIVE_WAITS', '#12']]);
  assert.match(result.holds[0].detail, /archive moves wait for the next sweep run/);
  // No sweep may ever come (the App or its workflow removed), so the detail names where to look.
  assert.match(result.holds[0].detail, /if no sweep has run for an hour, check the last run of the Toolkit Programme Sweep workflow/);
  assert.doesNotMatch(result.holds[0].detail, /shorten/);
  assert.equal(f.page(), page);
  assert.equal(f.posts().length, posts);
  assert.equal(f.edits().length, edits);
  assert.equal((f.parent().attention || []).some(entry => entry.code === 'BODY_TOO_LARGE'), false, 'not an ask to shorten the page');
  assert.deepEqual(cloudPass(f).holds, []);
  assert.notEqual(f.page(), page);
  assert.match(f.page(), /Renamed/);
});

const nearLimit = f => (f.parent().attention || []).filter(entry => entry.code === 'BODY_NEAR_LIMIT').map(entry => entry.state);

test('A10: a local pass on a bot page keeps the sweep\'s BODY_NEAR_LIMIT open while a full pass would still be near the limit', () => {
  const f = pageFixture(state, { count: 30, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(7900) });
  assert.deepEqual(cloudPass(f).holds, []);
  assert.ok(f.parent().page_archive.every(entry => entry.login === BOT));
  assert.deepEqual(nearLimit(f), ['new'], 'the sweep raises it');
  const length = f.page().length;
  assert.ok(length >= 55000 && length < 60000, `the page sits between the safe and the hard limit (${length})`);
  assert.deepEqual(localPass(f).holds, []);
  assert.equal(f.page().length, length);
  assert.deepEqual(nearLimit(f), ['new'], 'a local pass drawing the same near-limit page leaves the finding open');
  assert.deepEqual(cloudPass(f).holds, []);
  assert.deepEqual(nearLimit(f), ['new']);
});

test('A10: rows waiting for the sweep that take the local page past the safe limit raise no BODY_NEAR_LIMIT when a full pass fits', () => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  assert.deepEqual(cloudPass(f).holds, []);
  assert.ok(f.page().length < 55000);
  // Eight archived rows change, so they wait on the page for the sweep to archive them again.
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { for (const outcome of doc.outcomes.slice(0, 8)) outcome.name = `Renamed ${outcome.issue} ${'y'.repeat(150)}`; return doc; } });
  assert.deepEqual(localPass(f).holds, []);
  assert.ok(f.page().length >= 55000 && f.page().length < 60000, `the waiting rows take the page past the safe limit (${f.page().length})`);
  assert.deepEqual(nearLimit(f), [], 'the sweep restores the headroom, so there is nothing for the controller to reduce');
  assert.deepEqual(cloudPass(f).holds, []);
  assert.ok(f.page().length < 55000);
  assert.deepEqual(nearLimit(f), []);
});

test('A11: once the only bot archive comment is deleted, the registry still keeps the next local pass from posting', () => {
  const f = botPage();
  const [entry] = f.parent().page_archive;
  f.github.comments.delete(entry.comment_id);
  assert.deepEqual(archiveComments(f), [], 'no bot comment is left on the page');
  const posts = f.posts().length, edits = f.edits().length;
  localPass(f);
  assert.equal(f.posts().length, posts, 'the local pass posts no copy under the owner');
  assert.equal(f.edits().length, edits);
  assert.deepEqual(f.parent().page_archive.map(part => [part.key, part.comment_id, part.login]), [['graph-retired-1', null, null]], 'the missing part is detached');
  assert.deepEqual(cloudPass(f).holds, []);
  assert.equal(f.posts().length, posts + 1, 'the sweep reposts the part once');
  assert.deepEqual(archiveComments(f).map(comment => comment.login), [BOT]);
});

test('a marked Archive area is inert on issue-scoped redraws, and ambiguous Markdown never moves on any redraw', () => {
  // The plain marked area moves on a full pass (the note sweep tests cover that); the second page
  // hides its marker inside a code block that a list item ended, so nothing may ever leave it.
  const plain = '## Archive\n### Notes\nKeep every byte.  \n\n## Current plan\nKeep this too.\n';
  const hidden = '- step\n  ```\n  code\nText.\n```\n\n## Archive\n### Hidden\nKeep.\n```\n- x\n  ```\n\nTail paragraph the owner never marked.\n\n## Risks\n<details><!-- folded -->\nKeep this too.\n';
  for (const [hand, only] of [[plain, true], [hidden, true], [hidden, false]]) {
    const f = pageFixture(state, { count: 1, groups: SIZE_GROUPS, hand: '# Programme\n\n' + hand });
    assert.deepEqual(f.make().run({ apply: true, ...(only ? { issue: 100 } : {}) }).holds, []);
    assert.ok(f.page().includes(hand));
    assert.equal(f.posts().length + f.edits().length, 0);
    assert.equal(f.parent().page_archive, undefined);
    // Only a full pass reads the marker, and then it reports the doubt instead of moving anything.
    assert.deepEqual((f.parent().attention || []).filter(entry => entry.code === 'ARCHIVE_SECTION_UNSAFE').map(entry => entry.diagnostics), only ? [] : [{ reason: 'marker_nested' }]);
    assert.ok(state.findStateBlock(f.page()).block);
    assert.doesNotMatch(state.findStateBlock(f.page(), 'CONTEXT').block.body, /Archived notes|Notes: /);
  }
});

test('an interrupted graph body readback keeps verified parts reachable and settles their registry', () => {
  const f = archiveFixture();
  let landed = false, stopped = false;
  f.github.intercept(call => {
    if (call.method === 'PATCH' && /issues\/12$/.test(call.path)) landed = true;
    if (landed && !stopped && call.method === 'GET' && /issues\/12$/.test(call.path)) {
      stopped = true; throw Object.assign(new Error('Interrupted readback'), { code: 'PASS_LOCK_LOST' });
    }
  });
  assert.throws(() => f.make().run({ apply: true }), { code: 'PASS_LOCK_LOST' });
  const id = f.parent().page_archive[0].comment_id;
  assert.equal(f.parent().page_archive[0].state, 'pending');
  f.github.hooks = [];
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.posts().length, 1);
  assert.equal(f.parent().page_archive[0].state, 'moved');
  assert.ok(f.page().includes(`#issuecomment-${id}`));
});

test('a graph comment changed during body-intent bookkeeping cannot hide its rows', () => {
  const f = archiveFixture(), hand = f.page();
  let changed = false;
  f.github.intercept(call => {
    if (!changed && call.method === 'PUT' && call.body?.content) {
      const doc = JSON.parse(Buffer.from(call.body.content, 'base64').toString());
      if (doc.pending_effects?.some(effect => effect.kind === 'replace_block') && doc.page_archive?.[0]?.comment_id) {
        changed = true; f.github.comments.get(doc.page_archive[0].comment_id).body += 'Concurrent change.';
      }
    }
  });
  const report = f.make().run({ apply: true });
  assert.ok(report.holds.some(entry => entry.code === 'EFFECT_UNKNOWN'));
  assert.equal(f.page(), hand);
  assert.equal(f.parent().page_archive[0].state, 'pending');
  assert.equal(f.github.calls.some(call => call.method === 'PATCH' && /issues\/12$/.test(call.path)), false);
});

test('graph archive parts stay below the hard limit and preserve graph row order', () => {
  const archive = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-archive.cjs'));
  const rows = Array.from({ length: 1000 }, (_, i) => ({ group: 'RETIRED', text: `|Task ${i}|${'x'.repeat(140)}|#${1000 + i}|-|-|RETIRED|-|` }));
  const header = ['| Task | Child # | Status | Waiting on | Last Updated (SGT) |', '|---|---|---|---|---|'];
  const parts = archive.graphComments(rows, header);
  assert.ok(parts.every(part => part.body.includes(`\n\n${header.join('\n')}\n|Task `)), 'each part carries the graph header');
  assert.ok(parts.length > 1);
  assert.ok(parts.every(part => part.body.length < 60000));
  assert.deepEqual(parts.flatMap(part => part.body.split('\n').filter(line => /^\|Task /.test(line))), rows.map(row => row.text));
});

test('the shared post budget goes to graph archives; no trace pages are posted', () => {
  const f = pageFixture(state, { count: 180, hand: FIVE_PARTS });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.posts().length, 5);
  assert.ok(f.posts().every(post => post.body.body.startsWith('<!-- programme-page-archive key=')));
  const before = f.posts().length;
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.ok(f.posts().length - before <= 5);
  assert.equal(f.posts().some(post => post.body.body.includes('decision-trace-index')), false);
});

test('a repair notice waits with its intent when archives spend all five comment slots', () => {
  const f = pageFixture(state, { count: 180, hand: FIVE_PARTS });
  Object.assign(f.binding, { schema: state.SCHEMA.bindingV2, governance: 'enabled' });
  const parent = f.github.issues.get(12);
  parent.state = 'closed'; parent.closed_at = f.NOW;
  parent.events = [{ id: 9, event: 'closed', actor: { login: 'owner' }, created_at: f.NOW }];
  const first = f.make().run({ apply: true });
  assert.equal(f.posts().length, 5);
  assert.equal(parent.state, 'open');
  assert.ok(first.holds.length);
  assert.ok(f.parent().pending_effects.some(effect => effect.kind === 'post_parent_repair'));
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.posts().length, 6, 'four graph parts and the notes, then the owed repair notice');
  assert.match(f.posts().at(-1).body.body, /toolkit-parent-repair:12:9/);
  assert.deepEqual(f.parent().pending_effects, []);
});

test('missing graph archives repost only under a new verified id', () => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const first = f.parent().page_archive[0];
  const previousEdits = f.edits().length;
  f.github.comments.delete(first.comment_id);
  const report = f.make().run({ apply: true });
  assert.deepEqual(report.holds, []);
  const current = f.parent().page_archive.find(entry => entry.key === first.key);
  assert.notEqual(current.comment_id, first.comment_id);
  assert.equal(current.state, 'moved');
  assert.match(f.page(), new RegExp(`#issuecomment-${current.comment_id}`));
  assert.ok(f.edits().slice(previousEdits).every(call => !call.path.endsWith(`/${first.comment_id}`)), 'the missing id is never edited');
});

test('archive registry, effect targets and new diagnostics are closed in runtime and schema', () => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const Ajv = require('ajv/dist/2020');
  const validate = new Ajv({ strict: false }).compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state/parent-state-v1.schema.json'))));
  const doc = f.parent(), digest = state.contentDigest(doc);
  const without = structuredClone(doc); delete without.page_archive;
  assert.equal(state.contentDigest(without), digest);
  assert.equal(state.sameState(without, doc), false);
  assert.deepEqual(state.publicView('parent', doc).page_archive, doc.page_archive);
  assert.equal(validate(doc), true, JSON.stringify(validate.errors));
  const target = { issue: 12, key: doc.page_archive[0].key, comment_id: doc.page_archive[0].comment_id, login: 'owner', before: 'a'.repeat(64), digest: 'b'.repeat(64) };
  for (const kind of ['post_archive_comment', 'edit_archive_comment']) {
    const valid = structuredClone(doc);
    valid.pending_effects = [{ intent_id: 'archive-intent', kind, state: 'IN_FLIGHT', target: { ...target, ...(kind === 'post_archive_comment' ? { before: null, comment_id: null } : {}) } }];
    assert.deepEqual(state.validateParent(valid), []); assert.equal(validate(valid), true, JSON.stringify(validate.errors));
    for (const change of [value => { value.pending_effects[0].target.extra = 'text'; }, value => { value.pending_effects[0].target.digest = 'wrong'; }, value => { value.pending_effects[0].target.key = `section-${'a'.repeat(16)}-1`; }]) {
      const bad = structuredClone(valid); change(bad);
      assert.ok(state.validateParent(bad).length); assert.equal(validate(bad), false);
    }
  }
  for (const change of [value => { value.page_archive[0].extra = true; }, value => { value.page_archive[0].digest = 'bad'; }, value => { value.page_archive[0].state = 'done'; }, value => { value.page_archive[0].kind = 'other'; },
    value => { value.page_archive[0].kind = 'section'; value.page_archive[0].key = `section-${'a'.repeat(16)}-1`; value.page_archive[0].group = null; },
    value => { value.page_archive[0].source_digest = null; }, value => { value.page_archive[0].missing = false; },
    value => { value.page_archive[0].group = 'NOW'; }]) {
    const bad = structuredClone(doc); change(bad);
    assert.ok(state.validateParent(bad).length); assert.equal(validate(bad), false);
  }
});

test('B-T12: archive comments remain untagged and every decision stays reachable', () => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  const decisionId = f.github.addComment(12, { body: 'Delivery\n---\nTEST-1\nA decision.' });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.parent().page_archive.length, 1, 'the graph part is archived');
  assert.equal(state.findStateBlock(f.page(), 'TRACE').block, null, 'the parent has no DECISIONS block');
  const block = state.findStateBlock(f.page(), 'CONTEXT').block.body;
  const archived = f.github.commentsOf(12).find(entry => entry.body.startsWith('<!-- programme-page-archive'));
  assert.ok(archived, 'the archive comment exists');
  assert.doesNotMatch(block, /\[index/, 'an archive comment is never linked as a decision index');
  assert.equal(block.includes(String(decisionId)), false, 'no single decision is linked as the newest');
});

test('archived quotations cannot introduce decision records, supersession or trace indexes', () => {
  const auditModule = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/decision-trace-audit.cjs'));
  const quoted = `<!-- programme-page-archive key=graph-retired-1 -->\n# Programme graph: RETIRED\n\nTEST-2\nSUPERSEDES=TEST-1\nSUPERSEDES=TEST-999\n`;
  const direct = auditModule.auditDecisionTraces({ body: '[one](#issuecomment-1) [two](#issuecomment-2)', comments: [
    { id: 1, body: 'Delivery\n---\nTEST-1\nDecision.', user: { login: 'owner' } },
    { id: 2, body: quoted, user: { login: 'owner' } },
  ], recordPrefix: 'TEST-', repository: 'example.test/app', issue: 12 });
  assert.deepEqual(direct.unknown_supersedes, [], 'quoted text must not create a new supersession instruction');
  assert.deepEqual(direct.superseded_unmarked, []);
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  f.github.addComment(12, { body: quoted + '<!-- decision-trace-index -->\n' });
  const original = f.github.addComment(12, { body: 'Delivery\n---\nTEST-1\nA real decision.' });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.parent().page_archive.length, 1);
  const comments = f.github.commentsOf(12);
  const audit = auditModule.auditDecisionTraces({ body: f.page(), comments, recordPrefix: 'TEST-', repository: f.github.repository, issue: 12 });
  // Only the real record waits for an index entry: the archived quotation is no decision record.
  assert.deepEqual(audit.unlinked_decisions.map(entry => entry.id), [String(original)]);
  assert.deepEqual(audit.unknown_supersedes, []);
  assert.deepEqual(audit.superseded_unmarked, []);
  assert.doesNotMatch(state.findStateBlock(f.page(), 'CONTEXT').block.body, /replaced by|\[index/);
  const history = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/decision-history.cjs')).entriesFromComments(12, comments, { repo: f.github.repository, prefix: 'TEST-' });
  const moved = history.entries.find(entry => entry.id !== String(original));
  assert.equal(moved.tag, null); assert.equal(moved.record, null); assert.deepEqual(moved.supersedes, []);
  // Plain user comments remain decisions; only the complete generated quote header is exempt.
  const plain = auditModule.auditDecisionTraces({ body: '', comments: [{ id: 1, body: 'TEST-3\nA real unlinked record.', user: { login: 'owner' } }], recordPrefix: 'TEST-', repository: f.github.repository, issue: 12 });
  assert.equal(plain.unlinked_decisions.length, 1);
});

test('B-T4: graph archives re-sort on reopen, empty parts stay registered and are reused', t => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const first = f.parent().page_archive.find(entry => entry.kind === 'graph');
  assert.ok(first);
  const id = first.comment_id;
  const beforePosts = f.posts().length;
  assert.ok(f.page().length < 55000);
  for (const outcome of f.parent().outcomes) {
    const saved = f.store.read('child', outcome.issue).doc;
    const rowCount = [...f.github.comments.values()].filter(comment => comment.issue === 12).reduce((count, comment) => count + Number(new RegExp(`^\\|[^|\\n]*\\|#${outcome.issue}\\|`, 'm').test(comment.body)), 0)
      + Number(new RegExp(`^\\|[^|\\n]*\\|#${outcome.issue}\\|`, 'm').test(f.page()));
    assert.equal(rowCount, 1, `one location for ${outcome.issue}, ${saved.lifecycle}`);
  }
  assert.equal(f.make().run({ apply: true }).summary, 'No changes');
  // Remove the unmarked padding as an owner edit. Every row returns; the empty comment remains.
  f.github.issues.get(12).body = f.page().replace('Notes. '.repeat(5700), 'Short notes.');
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.parent().page_archive.find(entry => entry.key === first.key).comment_id, id);
  assert.match(f.github.comments.get(id).body, /No rows are archived/);
  assert.doesNotMatch(f.page(), /^\[OPTIONAL \(/m);
  f.github.issues.get(12).body = f.page().replace('Short notes.', 'Notes. '.repeat(5700));
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.posts().length, beforePosts);
  assert.ok(f.github.comments.get(id).body.includes('|#'));
  const archivedIssue = Number(/^\|[^|\n]*\|#(\d+)\|/m.exec(f.github.comments.get(id).body)[1]);
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.outcomes.find(outcome => outcome.issue === archivedIssue).class = 'COMMITTED'; return doc; } });
  f.store.mutate('child', archivedIssue, { writer: f.writer, parentDoc: f.parent(), change: doc => { doc.lifecycle = 'ACTIVE'; delete doc.completed_at; return doc; } });
  f.github.issues.get(archivedIssue).state = 'open'; f.github.issues.get(archivedIssue).closed_at = null;
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.match(f.page(), new RegExp(`^\\|[^|\\n]*\\|#${archivedIssue}\\|`, 'm'));
  assert.doesNotMatch(f.github.comments.get(id).body, new RegExp(`^\\|[^|\\n]*\\|#${archivedIssue}\\|`, 'm'));
  t.diagnostic(JSON.stringify({ fixture: '84 rows applied', body: f.page().length, posts: f.posts().length, edits: f.edits().length }));
});

test('large overflow respects graph group order, five posts and reaches a stable redraw', t => {
  const f = pageFixture(state, { count: 180, width: 100, hand: '# Programme\n\n' + 'Notes. '.repeat(6600) });
  const start = f.github.calls.length;
  const r = f.make(), plan = r.plan();
  const planning = f.github.calls.length - start, applyAt = f.github.calls.length;
  const report = r.apply(plan);
  const applyRequests = f.github.calls.length - applyAt;
  assert.deepEqual(report.holds, []);
  assert.ok(f.page().length < 55000);
  assert.ok(f.posts().length <= 5);
  const archive = f.parent().page_archive;
  const moved = archive.map(entry => [entry.group, (f.github.comments.get(entry.comment_id).body.match(/^\|[^|\n]*\|#\d+\|/gm) || []).length]);
  assert.deepEqual(moved.map(([group]) => group), ['RETIRED', 'COMPLETED', 'QUEUED', 'NOW'].slice(0, moved.length));
  assert.equal(moved.reduce((sum, [, count]) => sum + count, 0) + (f.page().match(/^\|[^|\n]*\|#\d+\|/gm) || []).length, 180);
  for (const entry of archive) {
    const ids = [...f.github.comments.get(entry.comment_id).body.matchAll(/^\|[^|\n]*\|#(\d+)\|/gm)].map(match => Number(match[1]));
    const eligible = f.parent().outcomes.filter(outcome => ['RETIRED', 'COMPLETED', 'QUEUED', 'QUEUED', 'NOW'][(outcome.issue - 100) % 5] === entry.group).map(outcome => outcome.issue).sort((a, b) => a - b);
    assert.deepEqual([...ids].sort((a, b) => a - b), eligible.slice(0, ids.length), `${entry.group}: oldest eligible rows move first`);
    const graphOrder = [...state.renderParentBlockBody(f.parent(), f.children, f.issues, new Map(), f.facts()).matchAll(/^\|[^|\n]*\|#(\d+)\|/gm)].map(match => Number(match[1]));
    assert.deepEqual(ids, graphOrder.filter(id => ids.includes(id)), `${entry.group}: archive keeps graph sort`);
  }
  t.diagnostic(JSON.stringify({ fixture: 'large overflow', moved, posts: f.posts().length, body: f.page().length, planning_requests: planning, apply_requests: applyRequests }));
  // The first pass used all five posts on graph groups. The next pass can page their new trace
  // links, returning the now-unnecessary row prefix to the body; then it must settle completely.
  const posts = f.posts().length;
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.ok(f.posts().length - posts <= 5);
  assert.equal(f.make().run({ apply: true }).summary, 'No changes');
});

test('archive post recovery finds a lost successful response without a second post', () => {
  const f = archiveFixture();
  let lost = false;
  f.github.intercept(call => {
    if (!lost && call.method === 'POST' && /issues\/12\/comments$/.test(call.path)) {
      lost = true; f.github.route(call.method, call.path, call.body);
      throw Object.assign(new Error('Lost response'), { code: 'PASS_LOCK_LOST' });
    }
  });
  assert.throws(() => f.make().run({ apply: true }), { code: 'PASS_LOCK_LOST' });
  assert.equal(f.parent().pending_effects[0].kind, 'post_archive_comment');
  assert.equal(state.findStateBlock(f.page()).block, null);
  f.github.hooks = [];
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.posts().length, 1);
  assert.equal(f.parent().page_archive[0].state, 'moved');
  assert.deepEqual(f.parent().pending_effects, []);
});

test('archive edit recovery distinguishes exact DONE, NOT_DONE and detached owner edits', () => {
  for (const outcome of ['DONE', 'NOT_DONE', 'UNKNOWN']) {
    const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
    f.github.intercept(call => call.method === 'PATCH' && /issues\/12$/.test(call.path) ? { status: 409, json: {} } : undefined);
    assert.ok(f.make().run({ apply: true }).holds.length);
    assert.equal(f.parent().page_archive[0].state, 'pending');
    f.github.hooks = [];
    f.github.issues.get(12).body = f.page().replace('Notes. '.repeat(5700), 'Short notes.');
    let stopped = false;
    f.github.intercept(call => {
      if (!stopped && call.method === 'PATCH' && /issues\/comments\//.test(call.path)) {
        stopped = true;
        if (outcome === 'DONE') f.github.route(call.method, call.path, call.body);
        if (outcome === 'UNKNOWN') f.github.comments.get(f.parent().page_archive[0].comment_id).body += 'Unexpected edit.';
        throw Object.assign(new Error('Interrupted edit'), { code: 'PASS_LOCK_LOST' });
      }
    });
    assert.throws(() => f.make().run({ apply: true }), { code: 'PASS_LOCK_LOST' });
    f.github.hooks = [];
    const plan = f.make().plan();
    assert.equal(plan.resolutions.find(entry => entry.archive || entry.untrusted || entry.outcome === outcome)?.outcome, outcome === 'UNKNOWN' ? 'NOT_DONE' : outcome);
    if (outcome === 'UNKNOWN') {
      assert.deepEqual(f.make().apply(plan).holds, []);
      assert.equal(f.posts().length, 2, 'unlinked pending source gets a fresh verified comment');
      assert.ok(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED'));
      assert.ok(state.findStateBlock(f.page()).block);
    } else {
      assert.deepEqual(f.make().apply(plan).holds, []);
      assert.equal(f.posts().length, 1);
    }
  }
});

test('single-issue passes never post or edit archive comments and keep hand-written text', () => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  assert.deepEqual(f.make().run({ apply: true, issue: 100 }).holds, []);
  assert.equal(f.posts().length + f.edits().length, 0);
  assert.ok(f.page().includes('Notes. '.repeat(5700)));
  assert.equal(state.findStateBlock(f.page(), 'CONTEXT').block.body.includes('Archived notes:'), false);
});

for (const mode of ['checkbox', 'typo', 'edit', 'missing', 'viewer', 'foreign']) {
  test(`H2: ${mode} graph comment detaches and redraws with a fresh verified part`, () => {
    const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
    assert.deepEqual(f.make().run({ apply: true }).holds, []);
    const first = f.parent().page_archive.find(entry => entry.kind === 'graph'), id = first.comment_id;
    if (mode === 'missing') f.github.comments.delete(id);
    else if (mode === 'viewer') f.github.login = 'another-user';
    else if (mode === 'foreign') f.github.comments.get(id).login = 'another-user';
    else f.github.comments.get(id).body += mode === 'checkbox' ? '\n- [x] Checked by owner.' : mode === 'typo' ? '\nTypo fixed.' : '\nOwner comment edit.';
    const old = f.github.comments.get(id)?.body, before = f.posts().length, edits = f.edits().length;
    assert.deepEqual(f.make().run({ apply: true }).holds, []);
    const next = f.parent().page_archive.find(entry => entry.key === first.key);
    if (mode === 'viewer') {
      assert.equal(next.comment_id, id);
      assert.equal(f.posts().length, before);
      assert.equal(f.edits().length, edits);
      assert.equal(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED'), false);
      assert.equal(f.make().run({ apply: true }).summary, 'No changes');
      return;
    }
    assert.notEqual(next.comment_id, id);
    assert.ok(next.untrusted_ids?.includes(id));
    assert.ok(f.posts().length > before && f.posts().length - before <= 5);
    assert.ok(f.edits().slice(edits).every(call => !call.path.endsWith(`/${id}`)));
    assert.equal(f.github.comments.get(id)?.body, old);
    assert.ok(f.page().includes(`#issuecomment-${next.comment_id}`));
    assert.ok(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED' && entry.state === 'new'));
    assert.deepEqual(f.make().run({ apply: true }).holds, []);
    assert.ok(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED' && entry.state === 'new'));
  });
}

test('H2/L10: lost-reply duplicate markers select the lowest exact verified id', () => {
  const f = archiveFixture();
  let lost = false;
  f.github.intercept(call => {
    if (!lost && call.method === 'POST' && /issues\/12\/comments$/.test(call.path)) {
      lost = true; f.github.route(call.method, call.path, call.body);
      f.github.addComment(12, { body: call.body.body });
      f.github.addComment(12, { body: call.body.body + 'Different content.' });
      throw Object.assign(new Error('Lost reply, duplicate already visible'), { code: 'PASS_LOCK_LOST' });
    }
  });
  assert.throws(() => f.make().run({ apply: true }), { code: 'PASS_LOCK_LOST' });
  f.github.hooks = [];
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.parent().page_archive[0].comment_id, Math.min(...f.github.comments.keys()));
  assert.equal(f.posts().length, 1);
  assert.equal(f.edits().length, 0);
  assert.ok(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED'));
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
});

test('H2: detached registry and attention diagnostics fail closed in runtime and schema', () => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const id = f.parent().page_archive[0].comment_id;
  f.github.comments.delete(id);
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const doc = f.parent();
  assert.notEqual(doc.page_archive[0].comment_id, id);
  assert.ok(doc.page_archive[0].untrusted_ids.includes(id));
  const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
  const formatted = cli.formatReport({ store: f.binding.store, repository: f.binding.repository, parent_issue: 12, mode: 'preview', summary: 'Archive recovery', effects: [], recovered: [], holds: [], close_list: [], findings: [{ code: 'ARCHIVE_COMMENT_UNTRUSTED', issue: 12, detail: 'Inspect the missing comment', diagnostics: { reason: 'missing' } }] });
  assert.match(formatted, /Archive comment: missing/);
  assert.doesNotMatch(formatted, /Archive markup: missing/);
  const Ajv = require('ajv/dist/2020');
  const validate = new Ajv({ strict: false }).compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state/parent-state-v1.schema.json'))));
  assert.deepEqual(state.validateParent(doc), []);
  assert.equal(validate(doc), true, JSON.stringify(validate.errors));
  for (const change of [value => { value.page_archive[0].untrusted_ids = [null]; }, value => { value.page_archive[0].untrusted_ids = [id, id]; }, value => { value.page_archive[0].missing = 'yes'; },
    value => { value.attention.find(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED').diagnostics.reason = 'owner text'; },
    value => { value.attention.find(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED').diagnostics.extra = 'text'; }]) {
    const bad = structuredClone(doc); change(bad);
    assert.ok(state.validateParent(bad).length);
    assert.equal(validate(bad), false);
  }
});

test('H2: lost-reply comments edited or transferred before registration cannot hold the page', () => {
  for (const mode of ['changed', 'foreign']) {
    // Sized clear of the 19-digit placeholder link id used to size unposted archive comments, so the pass needs no same-run edit.
    const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5747) });
    let lost = false;
    f.github.intercept(call => {
      if (!lost && call.method === 'POST' && /issues\/12\/comments$/.test(call.path)) {
        lost = true; f.github.route(call.method, call.path, call.body);
        throw Object.assign(new Error('Lost reply'), { code: 'PASS_LOCK_LOST' });
      }
    });
    assert.throws(() => f.make().run({ apply: true }), { code: 'PASS_LOCK_LOST' });
    f.github.hooks = [];
    const id = [...f.github.comments.keys()][0];
    if (mode === 'changed') f.github.comments.get(id).body += 'Owner edit.';
    else f.github.comments.get(id).login = 'another-user';
    const retained = f.github.comments.get(id).body;
    assert.deepEqual(f.make().run({ apply: true }).holds, []);
    assert.equal(f.edits().length, 0);
    assert.equal(f.posts().length, 2);
    assert.equal(f.github.comments.get(id).body, retained);
    assert.ok(f.parent().page_archive[0].untrusted_ids?.includes(id));
    assert.notEqual(f.parent().page_archive[0].comment_id, id);
    assert.ok(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED'));
  }
});

test('H2: graph replacements share five posts with the owed repair notice', () => {
  const f = pageFixture(state, { count: 180, hand: FIVE_PARTS });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.posts().length, 5);
  const graphs = f.parent().page_archive.filter(entry => entry.kind === 'graph');
  assert.equal(graphs.length, 4);
  for (const entry of graphs) f.github.comments.get(entry.comment_id).body += '\nOwner edit.';
  Object.assign(f.binding, { schema: state.SCHEMA.bindingV2, governance: 'enabled' });
  const issue = f.github.issues.get(12);
  issue.state = 'closed'; issue.closed_at = f.NOW;
  issue.events = [{ id: 9, event: 'closed', actor: { login: 'owner' }, created_at: f.NOW }];
  const before = f.posts().length;
  f.make().run({ apply: true });
  // Four replacements and the notice fill the five slots in one pass; nothing is left owed.
  assert.equal(f.posts().length - before, 5);
  assert.ok(f.posts().some(call => call.body.body.includes('toolkit-parent-repair:12:9')));
  assert.equal(f.parent().pending_effects.some(effect => effect.kind === 'post_parent_repair'), false);
  assert.ok(state.findStateBlock(f.page()).block);
  const second = f.posts().length;
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.posts().length, second, 'a settled page posts nothing more');
});


for (const [group, row] of [['OPTIONAL', 'OPTIONAL · QUEUED'], ['LATER', 'LATER']]) test(`a parent that still lists a legacy ${group} graph part stays valid, and a pass redraws that part empty`, () => {
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + 'Notes. '.repeat(5700) });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const tools = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-archive.cjs'));
  const key = `graph-${group.toLowerCase()}-1`;
  const body = `${tools.marker(key)}\n# Programme graph: ${group}\n\n| Task | PRs | Status | Waiting on | Updated (SGT) |\n|---|---|---|---|---|\n|#100 Task 0|-|${row}|-|-|\n`;
  const id = f.github.addComment(12, { body });
  const read = f.store.read('parent', 12);
  const doc = structuredClone(read.doc);
  doc.page_archive.push({ comment_id: id, digest: tools.digest(body), group, key, kind: 'graph', login: f.github.login, state: 'moved', title: group });
  assert.deepEqual(state.validateParent(doc), [], 'the legacy group still reads');
  f.store.write('parent', 12, doc, { sha: read.sha, previous: read.doc });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const entry = f.parent().page_archive.find(item => item.key === key);
  assert.ok(entry, 'the part stays registered');
  assert.match(f.github.comments.get(entry.comment_id).body, /No rows are archived in this part\./, 'its rows now show, or archive, as QUEUED');
  assert.doesNotMatch(f.page(), new RegExp(`${group}|WORKING · QUEUED`));
  assert.deepEqual(state.validateParent(f.parent()), []);
});

for (const several of [false, true]) test(`N1: six alternating local and cloud passes retain verified bot parts, several=${several}`, () => {
  const padding = 'Notes. '.repeat(several ? 6560 : 5700);
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + padding });
  assert.deepEqual(cloudPass(f).holds, []);
  const initial = f.parent().page_archive;
  assert.equal(initial.filter(entry => entry.kind === 'graph').length, several ? 2 : 1);
  assert.ok(initial.every(entry => entry.login === BOT));
  assert.ok(f.posts().length <= 5);
  const count = f.github.comments.size, posts = f.posts().length, edits = f.edits().length;
  for (let pass = 0; pass < 6; pass++) {
    const cloud = pass % 2 === 1;
    const start = f.github.calls.length;
    const plan = cloud ? cloudPass(f, {}) : localPass(f, {});
    assert.equal(plan.effects.some(effect => effect.kind === 'replace_block' && effect.target.issue === 12), false);
    assert.deepEqual((cloud ? cloudPass(f) : localPass(f)).holds, []);
    assert.equal(f.github.comments.size, count);
    assert.equal(f.posts().length, posts);
    assert.equal(f.edits().length, edits);
    assert.deepEqual(f.parent().page_archive, initial);
    assert.ok(initial.every(entry => f.page().includes(`#issuecomment-${entry.comment_id}`)));
    assert.equal(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED'), false);
    assert.ok(f.parent().page_archive.every(entry => (entry.untrusted_ids || []).length <= 32));
    assert.equal(f.github.calls.slice(start).filter(call => call.method === 'POST' && /issues\/12\/comments$/.test(call.path)).length, 0);
  }
  // A genuine graph change (the page shrinks, so fewer rows need archiving) under a local login
  // posts and edits nothing: the verified bot parts stay linked. The next cloud pass edits them in place.
  f.github.issues.get(12).body = f.page().replace(padding, 'Short notes.');
  assert.deepEqual(localPass(f).holds, []);
  assert.equal(f.posts().length, posts);
  assert.equal(f.edits().length, edits);
  assert.deepEqual(f.parent().page_archive, initial);
  assert.ok(initial.every(entry => f.page().includes(`#issuecomment-${entry.comment_id}`)));
  assert.equal(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED'), false, 'a legitimate content change is not a trust failure');
  assert.deepEqual(cloudPass(f).holds, []);
  assert.equal(f.posts().length, posts, 'the bot edits its own parts, never posts a copy');
  assert.ok(f.edits().length > edits && f.edits().length - edits <= initial.length);
  assert.ok(f.parent().page_archive.every(entry => entry.login === BOT && initial.some(old => old.comment_id === entry.comment_id)));
  assert.equal(f.parent().attention.some(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED'), false);
});


function lostGraph() {
  const f = archiveFixture();
  let lost = false;
  f.github.intercept(call => {
    if (!lost && call.method === 'POST' && /issues\/12\/comments$/.test(call.path)) {
      lost = true; f.github.route(call.method, call.path, call.body);
      throw Object.assign(new Error('Lost successful reply'), { code: 'PASS_LOCK_LOST' });
    }
  });
  assert.throws(() => f.make().run({ apply: true }), { code: 'PASS_LOCK_LOST' });
  f.github.hooks = [];
  return f;
}

for (const route of ['apply', 'recovery']) test(`L3: ${route} never adopts an exact but previously rejected id`, () => {
  const f = lostGraph(), id = [...f.github.comments.keys()][0];
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => {
    doc.page_archive[0].untrusted_ids = [id];
    if (route === 'apply') doc.pending_effects = [];
    return doc;
  } });
  const r = f.make(), plan = r.plan();
  if (route === 'recovery') {
    const resolution = plan.resolutions.find(entry => entry.intent_id === f.parent().pending_effects[0].intent_id);
    assert.equal(resolution.outcome, 'NOT_DONE');
    assert.equal(resolution.archive, undefined);
  }
  assert.deepEqual(r.apply(plan).holds, []);
  assert.notEqual(f.parent().page_archive[0].comment_id, id);
  assert.equal(f.posts().length, 2);
  assert.equal(f.edits().length, 0);
});

test('L3: apply adoption picks the lowest exact duplicate without pending-intent recovery', () => {
  const f = lostGraph(), id = [...f.github.comments.keys()][0];
  const higher = f.github.addComment(12, { body: f.github.comments.get(id).body, type: 'Bot' });
  assert.ok(higher > id);
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.pending_effects = []; return doc; } });
  const r = f.make(), plan = r.plan();
  assert.deepEqual(plan.resolutions, []);
  assert.deepEqual(r.apply(plan).holds, []);
  assert.equal(f.parent().page_archive[0].comment_id, id);
  assert.ok(f.parent().page_archive[0].untrusted_ids.includes(higher));
  assert.equal(f.posts().length, 1);
  assert.equal(f.edits().length, 0);
});

test('L3: trust cannot edit a rejected id even after its exact bytes are restored', () => {
  const padding = 'Notes. '.repeat(5700);
  const f = pageFixture(state, { count: 84, groups: SIZE_GROUPS, hand: '# Programme\n\n' + padding });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  const graph = f.parent().page_archive.find(entry => entry.kind === 'graph'), id = graph.comment_id;
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.page_archive.find(entry => entry.key === graph.key).untrusted_ids = [id]; return doc; } });
  const retained = f.github.comments.get(id).body, before = f.posts().length, edits = f.edits().length;
  f.github.issues.get(12).body = f.page().replace(padding, 'Short notes.');
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.notEqual(f.parent().page_archive.find(entry => entry.key === graph.key).comment_id, id);
  assert.equal(f.posts().length, before + 1);
  assert.equal(f.edits().length, edits);
  assert.equal(f.github.comments.get(id).body, retained);
});

test('N1: rejection compaction bounds ids and permanently excludes dropped restored candidates', () => {
  const f = archiveFixture();
  const text = f.project().archive[0].body;
  const ids = Array.from({ length: 40 }, () => f.github.addComment(12, { body: text + 'Untrusted change.', type: 'Bot' }));
  f.github.intercept(call => call.method === 'PATCH' && /issues\/12$/.test(call.path) ? { status: 409, json: {} } : undefined);
  assert.ok(f.make().run({ apply: true }).holds.length);
  const entry = f.parent().page_archive[0], id = entry.comment_id;
  assert.equal(entry.untrusted_ids.length, 32);
  assert.equal(entry.untrusted_before, ids[7]);
  assert.equal(entry.untrusted_ids.includes(ids[0]), false);
  f.github.comments.get(ids[0]).body = text;
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.page_archive[0].comment_id = null; doc.page_archive[0].login = null; return doc; } });
  f.github.hooks = [];
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.parent().page_archive[0].comment_id, id, 'a dropped id is still forbidden after exact bytes return');
  assert.equal(f.posts().length, 1);
  assert.equal(f.edits().length, 0);
  const Ajv = require('ajv/dist/2020');
  const validate = new Ajv({ strict: false }).compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state/parent-state-v1.schema.json'))));
  for (const floor of [0, -1, 1.5, '1', null]) {
    const bad = f.parent(); bad.page_archive[0].untrusted_before = floor;
    assert.ok(state.validateParent(bad).length);
    assert.equal(validate(bad), false);
  }
  assert.deepEqual(state.validateParent(f.parent()), []);
  assert.equal(validate(f.parent()), true);
});


test('N1: compaction preserves an exact registered duplicate below the floor and pins it on rejection', () => {
  const f = lostGraph(), id = [...f.github.comments.keys()][0], body = f.github.comments.get(id).body;
  for (let i = 0; i < 40; i++) f.github.addComment(12, { body, type: 'Bot' });
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.pending_effects = []; return doc; } });
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  let entry = f.parent().page_archive[0];
  assert.equal(entry.comment_id, id);
  assert.ok(entry.untrusted_before > id);
  assert.equal(entry.untrusted_ids.length, 32);
  assert.equal(entry.untrusted_ids.includes(id), false);
  assert.equal(f.posts().length, 1);
  f.github.login = 'second-login';
  const before = f.posts().length;
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  assert.equal(f.posts().length, before);
  assert.equal(f.parent().page_archive[0].comment_id, id);
  f.github.comments.get(id).body += 'Owner edit.';
  assert.deepEqual(f.make().run({ apply: true }).holds, []);
  entry = f.parent().page_archive[0];
  assert.equal(entry.untrusted_ids.length, 32);
  assert.ok(entry.untrusted_ids.includes(id), 'a rejected registered id cannot use the verified-id exception');
  assert.equal(f.posts().length, before + 1);
  assert.equal(f.edits().length, 0);
});

// DONE WHEN progress: an archived row keeps its count on a single-issue pass, which reads only its
// own task's page, so the row still matches its archive comment and stays archived.
for (const groups of [['COMPLETED', 'QUEUED'], ['RETIRED', 'QUEUED']]) {
  test(`DONE WHEN progress: archived ${groups[0]} rows keep their count and stay archived on a single-issue pass`, () => {
    const f = pageFixture(state, { count: 30, groups, width: 10 });
    for (const issue of f.github.issues.values()) if (issue.number >= 100) issue.body = 'Goal.\n\n## DONE WHEN\n\n- [x] Row 1\n- [x] Row 2\n';
    assert.deepEqual(f.make().run({ apply: true }).holds, []);
    const rows = body => (state.findStateBlock(body).block?.body || '').split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line));
    const archived = f.parent().page_archive.filter(entry => entry.kind === 'graph' && entry.state === 'moved')
      .flatMap(entry => f.github.comments.get(entry.comment_id).body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)));
    assert.ok(archived.length >= 5 && archived.every(line => /\|Progress: 2\/2\|/.test(line)), `archived rows carry the count: ${archived[0]}`);
    const before = rows(f.page());
    const queued = f.parent().outcomes.find((outcome, i) => groups[i % groups.length] === 'QUEUED').issue;
    const posts = f.posts().length, edits = f.edits().length;
    assert.deepEqual(f.make().run({ apply: true, issue: queued }).holds, []);
    assert.deepEqual(rows(f.page()), before, 'no archived row comes back onto the page');
    assert.deepEqual([f.posts().length - posts, f.edits().length - edits], [0, 0], 'no archive comment is posted or edited');
  });
}

// #1808 row 53 (PR 2046 G2 L1): a local pass leaves the bot's archive alone and hides a row only when a
// registered archive comment holds it. Archive parts written before the Queue # column hold each row in the
// older five-column form, so the first local pass after the update put every archived row back on the page
// until the next cloud sweep edited the parts. Red on main 34a8e10: the RETIRED rows came back.
test('row 53: a local pass hides rows a bot archive part holds in the older five-column form', () => {
  const f = botPage();
  const rows = () => f.page().split('\n').filter(line => /^\|[^|\n]*\|#\d+\|/.test(line)).map(line => line.split('|')[2]);
  const shown = rows();
  const [part] = archiveComments(f);
  const fiveColumns = part.body.split('\n').map(line => (line.startsWith('|---') ? '|---|---|---|---|---|'
    : line.startsWith('| Task |') ? '| Task | Child # | Status | Waiting on | Last Updated (SGT) |'
      : /^\|[^|\n]*\|#\d+\|/.test(line) ? line.replace(/\|-\|$/, '|') : line)).join('\n');
  assert.notEqual(fiveColumns, part.body, 'the part held six-column rows');
  part.body = fiveColumns;
  // The registry records the part as the bot wrote it then.
  const { digest } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-archive.cjs'));
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => {
    doc.page_archive = doc.page_archive.map(entry => (entry.comment_id === part.id ? { ...entry, digest: digest(fiveColumns) } : entry)); return doc;
  } });
  const posts = f.posts().length, edits = f.edits().length;
  assert.deepEqual(localPass(f).holds, []);
  assert.deepEqual(rows(), shown, 'no archived row comes back');
  assert.equal(f.posts().length - posts + f.edits().length - edits, 0, 'the local pass leaves the bot\'s archive alone');
  assert.equal(untrustedFindings(f).length, 0);
  // A row the part does not hold, in either form, is still drawn.
  f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.outcomes[0].name = 'Renamed task'; return doc; } });
  assert.deepEqual(localPass(f).holds, []);
  assert.ok(rows().length > shown.length, 'a changed archived row is drawn again');
});
