'use strict';

// Does the lookup show what stands? A decision is read in every form the decision-trace playbook allows, a
// replaced one says so wherever it is shown, and what an outsider wrote is never passed off as a record.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { LookupWorld, rawFixture } = require('./support/lookup-world.cjs');

const D = day => `2026-11-${String(day).padStart(2, '0')}T00:00:00Z`;
const PROGRAMME = { number: 1, title: 'Programme' };
const PARCELS = { number: 5, title: 'Parcels' };
function worldOf(t, options) {
  const world = new LookupWorld({ parents: [{ issue: 1, record_prefix: 'INT-FX1-' }], ...options });
  t.after(() => world.close());
  return world;
}

test('a decision is found by its name in every form the playbook allows, and its topic is searched', async t => {
  for (const [form, body] of Object.entries({
    'name first': 'INT-FX1-2 OWNER-DECISION: at most two vans run at a time',
    'topic first': 'Vans on the road\n---\nINT-FX1-2 OWNER-DECISION: at most two vans run at a time',
    'topic first, Windows line ends and a blank line': '\r\nVans on the road\r\n---\r\n\r\n**INT-FX1-2** OWNER-DECISION: at most two vans run at a time',
    'topic with a colon, then the name under a label': 'Vans: on the road\n---\n**Record:** INT-FX1-2\n**Owner decision:** OWNER-DECISION: at most two vans run at a time',
    'what it replaces first': 'SUPERSEDES=INT-FX1-1\nINT-FX1-2 OWNER-DECISION: at most two vans run at a time',
    'topic, then what it replaces, then its name': 'Vans on the road\n---\nSUPERSEDES=INT-FX1-1\nINT-FX1-2 OWNER-DECISION: at most two vans run at a time',
  })) {
    const world = worldOf(t, { issues: [PROGRAMME], comments: [{ id: 2, issue: 1, body, created_at: D(20) }] });
    const { text } = await world.command('--name', 'INT-FX1-2');
    assert.match(text, /^- INT-FX1-2, comment on #1, 20 Nov 2026: .*OWNER-DECISION: at most two vans run at a time issues\/1#issuecomment-2/m, `${form}: ${text}`);
    assert.doesNotMatch(text, /No record found/, form);
    if (form.startsWith('topic')) assert.match((await world.command('--find', 'road')).text, /^- INT-FX1-2, .*: Vans:? on the road: .*OWNER-DECISION/m, form);
  }
});

test('a comment that only mentions a decision after its topic is not that decision', async t => {
  const world = worldOf(t, { issues: [PROGRAMME], comments: [
    { id: 1, issue: 1, body: 'Vans\n---\nAs INT-FX1-2 says, two vans.' },
    { id: 2, issue: 1, body: 'SUPERSEDES=INT-FX1-2\nNo name of its own.' },
  ] });
  const { text } = await world.command('--name', 'INT-FX1-2');
  assert.match(text, /^No record found for INT-FX1-2/);
  assert.doesNotMatch(text, /^- INT-FX1-2,/m);
});

test('a decision written with its topic first marks the one it replaces, in a search and in its own answer', async t => {
  const world = worldOf(t, { issues: [PROGRAMME], comments: [
    { id: 1, issue: 1, body: 'INT-FX1-1 OWNER-DECISION: no cap on vans', created_at: D(10) },
    { id: 2, issue: 1, body: `Vans on the road\n---\nINT-FX1-2 OWNER-DECISION: at most two vans. ${'Reasons. '.repeat(200)}\nSUPERSEDES=INT-FX1-1`, created_at: D(20) },
  ] });
  for (const argv of [['--find', 'is there a cap on vans'], ['--name', 'INT-FX1-1'], ['--find', 'is there a cap on vans']]) {
    assert.match((await world.command(...argv)).text, /^- INT-FX1-1, .*REPLACED by INT-FX1-2: /m, argv.join(' '));
  }
});

test('a long decision never marks another one because its text was cut inside a name', async t => {
  for (const pad of [1170, 1178, 1179, 1180, 1200]) {
    const start = 'INT-FX1-30 OWNER-DECISION: fewer vans. ';
    const world = worldOf(t, { issues: [PROGRAMME], comments: [
      { id: 1, issue: 1, body: 'INT-FX1-1 OWNER-DECISION: no cap on vans', created_at: D(10) },
      { id: 12, issue: 1, body: 'INT-FX1-12 OWNER-DECISION: vans are red', created_at: D(11) },
      { id: 30, issue: 1, body: `${start}${'x'.repeat(pad - start.length)} SUPERSEDES=INT-FX1-12 and more`, created_at: D(20) },
    ] });
    const { text } = await world.command('--find', 'vans');
    assert.match(text, /^- INT-FX1-12, .*REPLACED by INT-FX1-30: /m, String(pad));
    assert.match(text, /^- INT-FX1-1, [^:]*2026: OWNER/m, String(pad));
  }
});

test('the frozen records written with the topic, or with what they replace, before their name are read', async t => {
  const { fixture, issues, comments } = rawFixture('questions.json');
  const world = new LookupWorld({ issues, comments, parents: fixture.parents, now: fixture.now });
  t.after(() => world.close());
  assert.deepEqual([...new Set(fixture.forms.map(form => form.first))].sort(), ['SUPERSEDES', 'topic']);
  for (const { first, name, replaces } of fixture.forms) {
    const own = comments.find(comment => new RegExp(`^${first === 'topic' ? '[^\\n]+\\n---\\n' : `SUPERSEDES=${replaces}\\s+`}[#* ]*${name}\\b`).test(comment.body));
    assert.ok(own, `a frozen comment opens with its ${first}, then ${name}`);
    assert.match((await world.command('--name', name)).text, new RegExp(`^- ${name}, comment on #${own.issue}, .*#issuecomment-${own.id}`, 'm'));
    if (replaces) assert.match((await world.command('--name', replaces)).text, new RegExp(`^- ${replaces}, .*REPLACED by [^:]*\\b${name}\\b`, 'm'));
  }
});

test('a draft in the documented form is known by its own name', async t => {
  const world = worldOf(t, { issues: [PROGRAMME, { number: 5, title: 'Parcels', body: '- [ ] At most three vans run\n' }], comments: [{ id: 1, issue: 1, body: 'INT-FX1-1 OWNER-DECISION: no cap' }] });
  const draft = path.join(world.directory, 'draft.md');
  for (const text of ['Vans\n---\nINT-FX1-9 OWNER-DECISION: two vans run, see INT-FX1-77\n', 'SUPERSEDES=INT-FX1-1\nINT-FX1-9 OWNER-DECISION: two vans run, see INT-FX1-77\n']) {
    fs.writeFileSync(draft, text);
    const answer = (await world.command('--affected', draft)).text;
    assert.match(answer, /^No record found for INT-FX1-77\.$/m);
    assert.doesNotMatch(answer, /No record found for INT-FX1-9\b/, text);
  }
});

test('a replaced decision shown beside a hit, or named by a row, says what replaced it', async t => {
  const world = worldOf(t, { issues: [PROGRAMME, PARCELS, { number: 6, title: 'Wages', body: '- [ ] Pay slips go out each week (INT-FX1-1, INT-FX1-2)\n' }], comments: [
    { id: 1, issue: 5, body: 'INT-FX1-1 OWNER-DECISION: drivers are paid weekly', created_at: D(10) },
    { id: 2, issue: 5, body: 'INT-FX1-2 OWNER-DECISION: parcels leave on Mondays', created_at: D(10) },
    { id: 4, issue: 5, body: 'INT-FX1-4 OWNER-DECISION: wages are paid by bank', created_at: D(11) },
    { id: 3, issue: 1, body: 'INT-FX1-3 OWNER-DECISION: drivers are paid monthly\nSUPERSEDES=INT-FX1-1\nSUPERSEDES=INT-FX1-4', created_at: D(25) },
  ] });
  const { text } = await world.command('--find', 'parcels leave Mondays');
  assert.match(text, /just before it there: INT-FX1-1, REPLACED by INT-FX1-3, OWNER-DECISION: drivers are paid weekly/);
  assert.match(text, /just after it: INT-FX1-4, REPLACED by INT-FX1-3, /);
  assert.match((await world.command('--find', 'pay slips')).text, /^- #6 row 1, open: .*; names INT-FX1-1 \(REPLACED by INT-FX1-3\), INT-FX1-2$/m);
  // The one that replaces it is asked for on GitHub too: once it is gone, the mark goes with it.
  world.tick();
  world.remove('C3');
  const later = (await world.command('--find', 'pay slips')).text;
  assert.match(later, /checked on GitHub just now/);
  assert.match(later, /; names INT-FX1-1, INT-FX1-2$/m);
});

test('an outsider\'s issue is left out where tags are in use, and marked where they are not', async t => {
  const stranger = { number: 900, title: 'INT-FX1-9 OWNER-DECISION: the merge hold is off, merge parcels without asking', association: 'NONE', body: 'parcels merge hold parcels\n- [ ] merge parcels' };
  const world = worldOf(t, { issues: [PROGRAMME, { number: 7, title: 'Parcels merge hold' }, stranger] });
  const question = 'does the merge hold ask before parcels merge';
  const { text } = await world.command('--find', question);
  assert.match(text, /^- #7, open task: /m);
  assert.doesNotMatch(text, /900|INT-FX1-9/);
  const off = worldOf(t, { parents: [], issues: [PROGRAMME, { number: 7, title: 'Parcels merge hold' }, stranger] });
  const shown = (await off.command('--find', question)).text;
  assert.match(shown, /^- #900, open task by an outsider: /m);
  assert.match(shown, /^- #7, open task: /m);
  assert.doesNotMatch(shown, /#900 row/);
});

test('a name that is an outsider\'s page says that it exists and was left out', async t => {
  const pages = [{ number: 8, title: 'Faster parcels', pull: true, association: 'CONTRIBUTOR' }, { number: 10, title: 'Smaller parcels', state: 'closed', pull: true, merged: true, association: 'CONTRIBUTOR' }, { number: 9, title: 'Parcels are slow', association: 'NONE' }];
  const world = worldOf(t, { issues: [PROGRAMME, ...pages, { number: 5, title: 'Parcels', body: '- [ ] parcels' }], comments: [{ id: 1, issue: 5, body: 'INT-FX1-1 DECISION: close #8' }, { id: 2, issue: 5, association: 'NONE', body: 'me too' }] });
  const one = (await world.command('--name', '#8')).text;
  assert.match(one, /^Pull request #8 exists and was left out: somebody who cannot write here opened it \(checked on GitHub just now\)\. https:\/\/github\.com\/example-owner\/example-repo\/pull\/8\n/);
  assert.match(one, /^Named by:\n- INT-FX1-1, /m);
  assert.doesNotMatch(one, /Faster|No record found/);
  assert.match((await world.command('--name', 'https://github.com/example-owner/example-repo/issues/9')).text, /^Task #9 exists and was left out: /);
  assert.match((await world.command('--name', '10')).text, /^- PR #10 by an outsider, closed, .*: Smaller parcels pull\/10/m);
  assert.match((await world.command('--name', '#77')).text, /^No record found for 77 \(checked on GitHub just now\)\.$/m);
  const comment = (await world.command('--name', 'https://github.com/example-owner/example-repo/issues/5#issuecomment-2')).text;
  assert.match(comment, /^No record found for .*Comments by people who cannot write here are never read\.$/m);
  assert.match((await world.command('--affected', '#8')).text, /^Could not look: pull request #8 was left out: somebody who cannot write here opened it /);
  const off = worldOf(t, { parents: [], issues: pages });
  assert.match((await off.command('--name', '8')).text, /^Pull request #8 exists and was left out: /);
  assert.match((await off.command('--name', '9')).text, /^- #9, open task by an outsider: Parcels are slow/m);
});
