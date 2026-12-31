'use strict';

// What another open pull request means for a landing: one table on real commits, through the merge hold with the lone landing check and
// through `find`. #50 lands; #60 is the other one. The columns: how #60 stands to #50 (STANDS), what was said on it (SAID), what was
// said on #50 itself (LANDS), and what else is so (SETTINGS). The failures it prevents: a landing sent to a train with one that no
// train takes, or let through because whether another is ready was not read; and, with a list, failed or marked work landing with nobody told.
// With TOGETHER=all every cell is printed as one line of JSON instead of the tests below, those in the file DONE names left out
// (some 800 cells, an hour or more on a full computer).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

// First: the scripts take the way to start a program as they load.
const eachRead = require('./support/each-read.cjs');
const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { green, pagedGh, running } = require('./support/landing-facts.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');
const { at, clean, commit, ENTRY, judged, listed, merge, programme, PLAIN, scene } = require('./support/train-owner-scene.cjs');

test.after(clean);

const MARKED = `${PLAIN}Always ask: Who can sign in\n`;
const GONE = 'f'.repeat(40);
const day = n => `2026-12-${n}T00:00:00Z`;
const review = (state, on, head, by = LOGIN, edited = on) => ({ body: `Toolkit-G2: ${state} ${head} tier=NORMAL\nLows: 0\nMediums: 0`, user: { login: by, type: 'User' }, author_association: by === LOGIN ? 'OWNER' : 'COLLABORATOR', created_at: day(on), updated_at: day(edited) });
const node = ({ body, user, author_association: authorAssociation, created_at: createdAt, updated_at: updatedAt }) => ({ body, author: { login: user.login, __typename: 'User' }, authorAssociation, createdAt, updatedAt });

// { top, other }: the heads of #50 and #60, from the default branch at `main`.
const STANDS = {
  'at the same commit': (f, main) => { const top = commit(f, main, { 'own.js': 'own\n' }); return { top, other: top }; },
  'built on it': (f, main) => { const other = commit(f, main, { 'low.js': 'low\n' }); return { top: commit(f, other, { 'own.js': 'own\n' }), other }; },
  'merged in by hand': (f, main) => { const other = commit(f, main, { 'low.js': 'low\n' }); return { top: merge(f, commit(f, main, { 'own.js': 'own\n' }), other), other }; },
  'built on it before it moved on': (f, main) => { const lower = commit(f, main, { 'low.js': 'low\n' }); return { top: commit(f, lower, { 'own.js': 'own\n' }), other: commit(f, lower, { 'more.js': 'more\n' }) }; },
  'squashed since': (f, main) => { const lower = commit(f, commit(f, main, { 'low.js': 'low\n' }), { 'more.js': 'more\n' }); return { top: commit(f, lower, { 'own.js': 'own\n' }), other: commit(f, main, { 'low.js': 'low\n', 'more.js': 'more\n' }) }; },
  'squashed since, all in one file': (f, main) => { const lower = commit(f, commit(f, main, { 'low.js': 'low\n' }), { 'low.js': 'low\nmore\n' }); return { top: commit(f, lower, { 'low.js': 'low\nmore\nown\n' }), other: commit(f, main, { 'low.js': 'low\nmore\n' }) }; },
  'built further on the landing': (f, main) => { const top = commit(f, main, { 'own.js': 'own\n' }); return { top, other: commit(f, top, { 'more.js': 'more\n' }) }; },
  'beside it': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: commit(f, main, { 'low.js': 'low\n' }) }),
  'beside it, in one file': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: commit(f, main, { 'own.js': 'another\n' }) }),
  'commit not in this folder': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: GONE }),
};
// The comments on #60 at `head`, and its description where that says something.
const SAID = {
  nothing: head => ({ comments: [review('PASS', 10, head)] }),
  marked: head => ({ comments: [review('PASS', 10, head)], body: MARKED }),
  'failed by a teammate': head => ({ comments: [review('PASS', 10, head), review('FAIL', 11, head, 'teammate')] }),
  'answered, then the failed review edited': head => ({ comments: [review('PASS', 10, head), review('FAIL', 11, head, 'teammate', 13), review('PASS', 12, head)] }),
  'not readable': head => ({ comments: [review('PASS', 10, head), review('FAIL', 11, head, 'teammate')], cut: true }),
};
// The comments on #50 at `head`.
const LANDS = {
  nothing: head => [review('PASS', 20, head)],
  'failed by a teammate': head => [review('PASS', 20, head), review('FAIL', 21, head, 'teammate')],
  answered: head => [review('PASS', 20, head), review('FAIL', 21, head, 'teammate'), review('PASS', 22, head)],
  'answered, then the failed review edited': head => [review('PASS', 20, head), review('FAIL', 21, head, 'teammate', 23), review('PASS', 22, head)],
};
const SETTINGS = { 'no list': {}, 'a list': { list: ENTRY }, 'no list, a train open': { train: true }, 'no list, main\'s checks running': { mainRuns: true } };

const REPO = { full_name: 'example/repo' };
const made = new Map(), mains = new Map();
let files = 0;
// #50 and #60 (and what `more` opens beside them, as { number: { head, comments, body } }) as GitHub would give them. Gives the
// merge hold's answer for #50, the merge step's own for any number, and what `find` says.
function together(stands, said, { list, train = false, mainRuns = false } = {}, more = {}, change = () => {}) {
  const s = Object.assign(scene('normal'), { reviewer: LOGIN }), { f } = s;
  if (!mains.has(list)) mains.set(list, listed(s, programme(list)).main);
  const main = s.main = mains.get(list), key = `${stands} ${main}`;
  if (!made.has(key)) made.set(key, STANDS[stands](f, main));
  const { top, other } = made.get(key), given = SAID[said](other);
  const pulls = { 50: { head: top, comments: [review('PASS', 20, top)], body: PLAIN }, 60: { head: other, body: PLAIN, ...given }, ...(typeof more === 'function' ? more({ f, main, top, other }) : more) };
  at(s, top, []);
  s.open.push(...Object.entries(pulls).filter(([number]) => number !== '50').map(([number, { head }]) => ({ number: Number(number), headRefOid: head })));
  s.comments = Object.fromEntries(Object.entries(pulls).map(([number, { comments }]) => [number, comments.map(node)]));
  s.bodies = Object.fromEntries(Object.entries(pulls).map(([number, { body }]) => [number, body || PLAIN]));
  s.cut = given.cut ? 60 : 0;
  const pull = (number, head, body, ref = `work-${number}`) => ({ number, title: `Change ${number}`, draft: false, body, user: { login: LOGIN, type: 'User' }, base: { ref: 'main' }, head: { sha: head, ref, repo: REPO } });
  const TRAIN = `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #61 | \`${main}\` | NORMAL | x |\n\nUAT: NOT_REQUIRED (internal)\n`;
  const facts = { default_branch: 'main', main_head: main, viewer: LOGIN, permissions: {},
    pulls: [...Object.entries(pulls).map(([number, { head, body }]) => pull(Number(number), head, body || PLAIN)), ...(train ? [pull(70, main, TRAIN, 'toolkit-train/one')] : [])],
    contents: { [`${main}:.github/toolkit-programme.json`]: programme(list) },
    comments: Object.fromEntries(Object.entries(pulls).map(([number, { comments }]) => [number, comments])),
    files: Object.fromEntries([...Object.keys(pulls), 70].map(number => [number, ['own.js']])),
    ...checkFacts.live(null, mainRuns ? running : green), ...checkFacts.liveAll([...Object.values(pulls).map(({ head }) => [head, green]), [main, green]]) };
  change(facts);
  // The hold asks GitHub for the right of an author by itself, and is told as little.
  if (facts.through_gh && !Object.keys(facts.permissions).length) s.permission = { status: 502 };
  const live = path.join(f.root, `together-${files += 1}.json`);
  fs.writeFileSync(live, JSON.stringify(facts));
  // `through_gh` (change): GitHub is read by the finder's own gh reader, which each-read.cjs can fail one read at a time.
  let gh = facts.through_gh ? pagedGh(live) : null;
  const answers = args => {
    const asked = args.find(arg => /\/collaborators\//.test(String(arg))), login = asked && asked.split('/')[4], at = args.map(arg => /[/]contents[/](.+)[?]ref=([0-9a-f]{40})$/.exec(String(arg))).find(Boolean);
    // An account the facts give no permission for is one GitHub does not answer about.
    return asked ? facts.permissions[login] ? JSON.stringify({ permission: facts.permissions[login], user: { login } }) : null : at ? facts.contents[`${at[2]}:${decodeURIComponent(at[1])}`] ?? null : gh(args);
  };
  const reads = repository => {
    if (gh) return new finder.GitHubFacts(repository, { spawn: eachRead.spawnGh(answers), batch: true });
    const read = new finder.LiveFacts(live, repository), comments = read.comments.bind(read);
    read.comments = number => { if (given.cut && number === 60) throw new Error(`could not read the comments of #${number}`); return comments(number); };
    return read;
  };
  const step = (repository, number, deadline) => new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: reads, deadline }).merge(repository, number);
  return { f, top, other, step: (number, deadline) => step('example/repo', number, deadline),
    // Gives the facts file `more`: what GitHub answers from here on.
    answers: more => { fs.writeFileSync(live, JSON.stringify(Object.assign(facts, more))); gh = pagedGh(live); },
    hold: () => judged(s, { options: { loneLanding: asked => step(asked.repository, asked.pr) } }),
    find: prs => finder.find(f.repo, { live, registryOptions: f.opts.registryOptions, out: path.join(f.root, 'manifest.json'), ...(prs ? { prs } : {}) }, 9) };
}

if (process.env.TOGETHER === 'all') {
  const done = new Set((process.env.DONE ? fs.readFileSync(process.env.DONE, 'utf8') : '').split('\n').filter(line => line.startsWith('CELL ')).map(line => JSON.parse(line.slice(5))).map(({ stands, said, lands, setting }) => [stands, said, lands, setting].join()));
  const cells = Object.keys(STANDS).flatMap(stands => Object.keys(SAID).flatMap(said => Object.keys(LANDS).flatMap(lands => Object.keys(SETTINGS).map(setting => [stands, said, lands, setting]))));
  for (const [stands, said, lands, setting] of cells.filter(cell => !done.has(cell.join()))) {
    test(`${stands}, ${said}, ${lands}, ${setting}`, () => {
      const cell = together(stands, said, SETTINGS[setting], ({ top }) => ({ 50: { head: top, comments: LANDS[lands](top) } })), text = cell.hold();
      let find;
      try { const { skipped, next } = cell.find(); find = { skipped, next }; } catch (error) { find = { threw: error.message }; }
      console.log(`CELL ${JSON.stringify({ stands, said, lands, setting, goes: text === null, text, find })}`);
    });
  }
} else {
  const FAILED = 'failed by a teammate';
  const PASS = head => [review('PASS', 10, head)], FAIL = head => [...PASS(head), review('FAIL', 11, head, 'teammate')];
  const LATER = 'd'.repeat(40);
  const edit = (number, change) => facts => change(facts.pulls.find(pull => pull.number === number), facts);
  // `who` is an account whose right to write here GitHub is asked for, and gives only where `rights` names it.
  const asked = (on, head, who = 'newcomer', edited = on) => ({ ...review('FAIL', on, head, who, edited), author_association: 'NONE' });
  const github = (rights = {}, change = () => {}) => facts => { Object.assign(facts, { through_gh: true, permissions: rights }); change(facts); };
  const lands50 = (...more) => ({ top, main }) => ({ 50: { head: top, comments: [...PASS(top), ...more.map(make => make(top, main))] } });
  const said60 = (...more) => ({ other, main }) => ({ 60: { head: other, comments: [...PASS(other), ...more.map(make => make(other, main))] } });
  const both = (...each) => given => Object.assign({}, ...each.map(make => make(given)));
  const third = comments => ({ f, main }) => { const head = commit(f, main, { 'side.js': 'side\n' }); return { 61: { head, comments: comments(head) } }; };
  const draft60 = edit(60, pull => { pull.draft = true; });
  const fail = head => asked(11, head), mateFail = head => review('FAIL', 11, head, 'teammate'), ourFail = head => review('FAIL', 12, head), ourPass = head => review('PASS', 12, head);
  const older = [(head, main) => review('FAIL', 11, main, 'teammate'), () => review('PASS', 12, LATER)];
  // What `find` says of #60: why it is left out, 'ready', or why it could not tell.
  const of60 = cell => {
    try { const { ready, skipped } = cell.find(); return skipped.find(line => line.startsWith('#60: ')) || (ready.includes('#60') ? 'ready' : 'said nowhere'); } catch (error) { return error.message; }
  };
  const LOOKS = { step: cell => cell.step(50) ?? 'it goes', hold: cell => cell.hold() ?? 'it goes', find: of60 };
  const GOES = /^it goes$/, READY = number => new RegExp(`^#${number} is ready too, so #50 lands with a merge train`), SAYS = /teammate failed it at [0-9a-f]{7}, and no later review answers that/;
  const NAMED = new RegExp(`^#60: ${SAYS.source}, so get that answered first$`);
  const UNREAD = /whether #60 is ready too is not known: Whether .* could not be read .*Run it again.* A PASS of [0-9a-f]{7} by \S+, written after the failed review, answers it as well/;
  const TRAIN = /train #70 is open, so #50 lands with a merge train/, RUNNING = /main's required checks are still running/;
  const ASKS = new RegExp(`#50: no review stands at its head: ${SAYS.source}|no review stands at its head: ${SAYS.source}`);

  // Whether another one is ready is one answer. The failure it prevents: a merge sent to a train that find leaves the other one out of.
  for (const setting of ['no list', 'a list']) {
    test(`with ${setting}, one beside the landing that a teammate failed is not ready, for the merge step and for find alike`, () => {
      const cell = together('beside it', FAILED, SETTINGS[setting]);
      assert.equal(cell.hold(), null);
      assert.match(of60(cell), NAMED);
      assert.match(cell.find().next.join('\n'), /merge #50/);
      const answered = together('beside it', 'nothing', SETTINGS[setting], said60(mateFail, ourPass));
      assert.match(answered.step(50), READY(60));
      assert.equal(of60(answered), 'ready');
      const outsider = together('beside it', 'nothing', SETTINGS[setting], said60(fail), github({ newcomer: 'read' }));
      assert.match(outsider.step(50), READY(60));
      // Where nobody can tell, the merge is refused, whatever else is open that is not ready itself.
      for (const [what, more] of Object.entries({ 'nothing else': {}, 'a third one that waits for its review': third(() => []), 'a third one our own review failed': third(head => [...PASS(head), ourFail(head)]) })) {
        for (const [why, comments] of Object.entries({ 'its author': [fail], 'which commit is newer': older })) {
          const text = together('beside it', 'nothing', SETTINGS[setting], given => ({ ...said60(...comments)(given), ...(typeof more === 'function' ? more(given) : more) }), github()).step(50) ?? 'it goes';
          assert.match(text, UNREAD, `${why} not read, ${what} open`);
          assert.match(text, /so this merge is refused\. Retry it/, `${why} not read, ${what} open`);
        }
      }
    });
  }

  // Each place that lets a landing through, passes something over or says what to do next, and what must still be stopped, asked or named
  // there. In the two last places main is the measure: this step says of the landing's own work what it said before.
  const PLACES = {
    'a failed review that is answered, or an outsider\'s, leaves it ready': [
      ['a second one failed it behind an answered one', 'find', NAMED, 'no list', said60(head => review('FAIL', 11, head, 'second-mate'), head => review('PASS', 12, head, 'second-mate'), head => review('FAIL', 13, head, 'teammate'))],
      ['the failed review was edited since', 'find', NAMED, 'a list', said60(head => review('FAIL', 11, head, 'teammate', 13), ourPass)],
      ['a teammate failed it behind an outsider', 'find', NAMED, 'no list', said60(fail, head => review('FAIL', 12, head, 'teammate')), github({ newcomer: 'read' })],
      ['an outsider failed it, and GitHub does not say so', 'find', UNREAD, 'a list', said60(fail), github()],
      ['an answered one, and a third one is ready', 'step', READY(60), 'a list', both(said60(mateFail, ourPass), third(PASS))],
    ],
    'one that is failed holds no landing': [
      ['plain, and a third one is ready', 'step', READY(61), 'no list', both(said60(mateFail), third(PASS))],
      ['the same with a list', 'step', READY(61), 'a list', both(said60(mateFail), third(PASS))],
      ['a train is open', 'step', TRAIN, 'no list, a train open', said60(mateFail)],
      ['main\'s checks run', 'step', RUNNING, 'no list, main\'s checks running', said60(mateFail)],
      ['a third one, and nobody could tell of that', 'step', /whether #61 is ready too is not known: Whether the author of/, 'a list', both(said60(mateFail), third(head => [...PASS(head), asked(12, head)])), github()],
    ],
    'one that is not ready anyway is not asked about': [
      ['a draft, and a third one is ready', 'step', READY(61), 'a list', both(said60(fail), third(PASS)), github({}, draft60)],
      ['a draft, and nobody could tell of a third one', 'step', /whether #61 is ready too is not known: Whether the author of/, 'no list', both(said60(fail), third(head => [...PASS(head), asked(12, head)])), github({}, draft60)],
      ['our own review failed it too, and main\'s checks run', 'step', RUNNING, 'no list, main\'s checks running', said60(fail, ourFail), github()],
      ['it is no draft, and its reviews could not be read', 'step', /could not be read \(could not read the comments of #60\).* make #60 a draft or close it, then retry;/, 'no list', null],
    ],
    'the way on where nobody could tell is a PASS of ours of that commit, written later': [
      ['ours is older', 'step', UNREAD, 'no list', said60(head => review('PASS', 11, head), head => asked(12, head)), github()],
      ['a teammate wrote it', 'step', UNREAD, 'a list', said60(fail, head => review('PASS', 12, head, 'teammate')), github()],
      ['ours is of another commit', 'step', UNREAD, 'no list', said60(fail, () => review('PASS', 12, LATER)), github()],
      ['the failed review was edited since', 'step', UNREAD, 'a list', said60(head => asked(11, head, 'newcomer', 13), ourPass), github()],
    ],
    'the way on where one is failed is a review that answers it': [
      ['ours is older', 'find', NAMED, 'a list', said60(mateFail)],
      ['a third account passed it', 'find', NAMED, 'no list', said60(mateFail, head => review('PASS', 12, head, 'second-mate'))],
      ['ours is of another commit', 'find', NAMED, 'a list', said60(mateFail, () => review('PASS', 12, LATER))],
      ['one of two is answered', 'find', NAMED, 'no list', said60(mateFail, head => review('FAIL', 11, head, 'second-mate'), head => review('PASS', 12, head, 'second-mate'))],
    ],
    'the landing\'s own failed review is the hold\'s to ask about': [
      ['with a list it asks', 'hold', ASKS, 'a list', lands50(mateFail)],
      ['the other one is ready', 'step', READY(60), 'no list', lands50(mateFail)],
      ['a train is open', 'step', TRAIN, 'no list, a train open', lands50(mateFail)],
      ['main\'s checks run', 'step', RUNNING, 'no list, main\'s checks running', lands50(mateFail)],
      ['with a list, and nobody could tell', 'hold', /could not be read|could not tell/, 'a list', lands50(fail), github({}, draft60)],
    ],
    'failed work that comes along is the hold\'s to ask about': [
      ['with a list it asks', 'hold', /#60: no review stands at its head: teammate failed it/, 'a list', said60(mateFail), undefined, 'built on it'],
      ['with a list, and its commit is not here', 'hold', /git fetch origin pull\/60\/head/, 'a list', said60(mateFail), undefined, 'commit not in this folder'],
      ['a third one is ready', 'step', READY(61), 'no list', both(said60(mateFail), third(PASS)), undefined, 'built on it'],
      ['a train is open', 'step', TRAIN, 'no list, a train open', said60(mateFail), undefined, 'built on it'],
      ['main\'s checks run', 'step', RUNNING, 'no list, main\'s checks running', said60(mateFail), undefined, 'built on it'],
    ],
  };
  for (const [place, inputs] of Object.entries(PLACES)) {
    test(`${place}, and these are still stopped, asked or named`, () => {
      const wrong = [];
      for (const [name, look, expected, setting, more, change, stands = 'beside it'] of inputs) {
        const text = LOOKS[look](together(stands, more ? 'nothing' : 'not readable', SETTINGS[setting], more || {}, change));
        if (!expected.test(text)) wrong.push(`${name} (${setting}): ${text.slice(0, 300)}`);
      }
      assert.deepEqual(wrong, []);
    });
  }

  // What cannot be read of one that is not ready anyway holds nobody, with a list and without.
  test('one that is not ready for another reason holds no landing, whatever could not be read of its failed review', () => {
    const kinds = { 'a draft': draft60, 'another account\'s': edit(60, pull => { pull.user.login = 'second-mate'; }), 'onto another branch': edit(60, pull => { pull.base.ref = 'release'; }) };
    for (const setting of ['no list', 'a list']) {
      for (const [what, change] of Object.entries(kinds)) assert.match(LOOKS.step(together('beside it', 'nothing', SETTINGS[setting], said60(fail), github({}, change))), GOES, `${what}, ${setting}`);
      assert.match(LOOKS.step(together('beside it', 'nothing', SETTINGS[setting], said60(fail, ourFail), github())), GOES, `our own review failed it too, ${setting}`);
    }
  });

  // The rule for every read the merge step makes, whoever adds one: where it fails, no answer it could have had may stop a landing that now goes.
  // Red before: with a list and a third one open, a right to write here that GitHub did not give went by in silence.
  test('no read of GitHub or git that fails makes the merge step\'s answer softer than any answer it could have had', () => {
    const draft = pull => { pull.draft = true; }, mate = pull => { pull.user.login = 'second-mate'; }, ours = () => {};
    const others = { 'nothing said': [ours, PASS], 'failed by a teammate': [ours, FAIL], 'failed, its author asked for': [ours, head => [...PASS(head), fail(head)]], 'failed at an older commit, passed since': [ours, (head, main) => [...PASS(head), ...older.map(make => make(head, main))]],
      'answered': [ours, head => [...PASS(head), fail(head), ourPass(head)]], 'a draft, failed, its author asked for': [draft, head => [...PASS(head), fail(head)]], 'another account\'s, failed, its author asked for': [mate, head => [...PASS(head), fail(head)]] };
    const thirds = { none: null, 'waits for its review': [ours, () => []], 'a draft': [draft, PASS], 'our own review failed it': [ours, head => [...PASS(head), ourFail(head)]], 'failed, its author asked for': [ours, head => [...PASS(head), asked(11, head, 'second-newcomer')]] };
    // What GitHub may answer to the reads that decide who counts: the right of each account, and the order of the two commits.
    const RIGHTS = /\/collaborators\/([^/ ]+)\/permission/, ORDER = /\/compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40}/;
    const worlds = ['write', 'read'].flatMap(newcomer => ['write', 'read'].flatMap(second => ['newer', 'older'].map(order => ({ newcomer, 'second-newcomer': second, order }))));
    const name = world => Object.values(world).join();
    const NOT_READ = /could not (?:be )?(?:read|compare|tell)|did not answer|ran out of its own time/, WAY_ON = /\bretry\b|Run it again|Run (?:git fetch|node)/i;
    const count = { states: 0, reads: 0, failed: 0, same: 0, refused: 0, stricter: 0, left_to_the_list: 0 }, softer = [];
    let list = null;
    for (const setting of ['no list', 'a list']) for (const [other, [change, comments]] of Object.entries(others)) for (const [side, extra] of Object.entries(thirds)) {
      let cell = null;
      // The state is made once, and each world is only what the stand-in answers.
      const facts = {}, whole = new Map(), distinct = new Map();
      cell = together('beside it', 'nothing', SETTINGS[setting], given => ({ 60: { head: given.other, comments: comments(given.other, given.main) }, ...(extra ? third(extra[1])(given) : {}) }), value => {
        edit(60, change)(value);
        if (extra) edit(61, extra[0])(value);
        Object.assign(value, { through_gh: true, api: {} });
        facts.at = value;
      });
      const main = facts.at.main_head;
      if (list !== setting) cell.f.git('update-ref', 'refs/remotes/origin/main', mains.get(SETTINGS[list = setting].list));
      const enter = world => cell.answers({ permissions: { newcomer: world.newcomer, 'second-newcomer': world['second-newcomer'] },
        api: { [`repos/example/repo/compare/${LATER}...${main}`]: { status: world.order === 'newer' ? 'behind' : 'ahead' }, [`repos/example/repo/compare/${main}...${LATER}`]: { status: world.order === 'newer' ? 'ahead' : 'behind' } } });
      count.states += 1;
      for (const world of worlds) {
        enter(world);
        const answer = eachRead.during(() => cell.step(50));
        whole.set(name(world), answer);
        // Two worlds the step reads alike are one.
        const key = JSON.stringify([answer.value, answer.reads.filter(({ key: read }) => RIGHTS.test(read)).map(({ key: read }) => world[RIGHTS.exec(read)[1]]), answer.reads.some(({ key: read }) => ORDER.test(read)) && world.order]);
        if (!distinct.has(key)) distinct.set(key, world);
      }
      for (const world of distinct.values()) {
        enter(world);
        const { reads } = whole.get(name(world));
        count.reads += reads.length;
        reads.forEach(({ kind, key }, at) => {
          const login = RIGHTS.exec(key)?.[1], fact = login || (ORDER.test(key) ? 'order' : null);
          const could = worlds.filter(one => Object.keys(world).every(each => each === fact || one[each] === world[each])).map(one => whole.get(name(one)).value);
          for (const way of Object.keys(eachRead.WAYS[kind])) {
            const { value } = eachRead.during(() => cell.step(50), { at, key, way });
            count.failed += 1;
            if (could.every(one => one === value)) count.same += 1;
            else if (value !== null && NOT_READ.test(value) && WAY_ON.test(value)) count.refused += 1;
            else if (value !== null) count.stricter += 1;
            // With a list, one git cannot read here asks the owner, so it is of another kind than #50 and no train of both is named; the list's rule asks for each by itself.
            else if (setting === 'a list' && kind === 'git' && could.every(one => one === null || / is ready too, so #50 lands with a merge train/.test(one))) count.left_to_the_list += 1;
            else softer.push(`#60 ${other} | #61 ${side} | ${setting} | ${way}: ${key.replace(/query=[\s\S]*/, 'query').slice(0, 150)}\n    it could have been: ${could.map(one => (one ?? 'it goes').slice(0, 160)).join('\n                        ')}`);
          }
        });
      }
    }
    console.log(`EACH READ ${JSON.stringify({ ...count, softer: softer.length })}`);
    assert.ok(count.states === 70 && count.refused > 0, 'the states and reads this test is for');
    assert.equal(softer.length, 0, `${softer.length} answers are softer than one the read could have had:\n${softer.slice(0, 40).join('\n')}`);
  });

  // The other one at the commit that lands is no pull request built further on the landing: what was said on it was said of what lands.
  test('with a list, an open one at the very commit that lands asks for what was said on it, and one built further does not', () => {
    const asks = (name, expected, ...given) => assert.match(together(...given).hold() || 'the merge went through', expected, name);
    const list = SETTINGS['a list'], marks = /#6\d: its description or a review marks it "Always ask: Who can sign in"/;
    asks('marked', marks, 'at the same commit', 'marked', list);
    asks('failed by a teammate', /#60: no review stands at its head: teammate failed it/, 'at the same commit', FAILED, list);
    asks('its reviews could not be read', /could not be read .*comments of #60/, 'at the same commit', 'not readable', list);
    asks('a second one, the first built further', /#61: its description or a review marks it/, 'built further on the landing', 'nothing', list, ({ top }) => ({ 61: { head: top, comments: PASS(top), body: MARKED } }));
    // Marked work of the other kind, so the lone landing check has no word on it either.
    assert.equal(together('built further on the landing', 'marked', list).hold(), null, 'built further on it, and marked');
  });
}
