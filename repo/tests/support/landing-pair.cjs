'use strict';

// Two pull requests on real commits, for the tests of what one means for the landing of the other (toolkit-landing-together.test.cjs,
// toolkit-landing-comes-along.test.cjs): each way #60 can stand to the landing #50 (STANDS), what is said on them (SAID, LANDS, `said60`, `lands50`),
// what else is so (SETTINGS), and what the merge step, the merge hold and `find` then say (`together`, LOOKS).

const fs = require('node:fs');
const path = require('node:path');

// First: the scripts take the way to start a program as they load.
const eachRead = require('./each-read.cjs');
const finder = require('../../scripts/toolkit-merge-train-finder.cjs');
const { LoneLanding } = require('../../scripts/toolkit-lone-landing.cjs');
const { loadRegistry, pinFor } = require('../../scripts/toolkit-gate-route.cjs');
const { LOGIN } = require('./own-account-github.cjs');
const checkFacts = require('./check-facts.cjs');
const { green, pagedGh, running } = require('./landing-facts.cjs');
const { at, commit, ENTRY, judged, listed, merge, PLAIN, programme, scene } = require('./train-owner-scene.cjs');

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

// The same pull request ({ comments, body }) with its own reviews naming tier `tier`. RISKY work boards only with the route lines, so both have them then.
const stamp = member => { const { model, effort } = pinFor(loadRegistry(), 'owner-claude', member); return `Route: host-verified ${model}/${effort} pin=owner-claude/${member}`; };
const tiered = ({ comments, body }, tier) => (tier === 'NORMAL' ? { comments, body } : { body: `${body}${stamp('BUILDER')}\n`,
  comments: comments.map(comment => (comment.user.login === LOGIN ? { ...comment, body: comment.body.replace('tier=NORMAL', `tier=${tier}\n${stamp('opus')}`) } : comment)) });

const MARKED = `${PLAIN}Always ask: Who can sign in\n`;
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
const trainOf = (head, member) => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #${member} | \`${head}\` | NORMAL | x |\n\nUAT: NOT_REQUIRED (internal)\n`;
const made = new Map(), mains = new Map(), bases = new Map();
let files = 0;
// #50 and #60 (and what `more` opens beside them, as { number: { head, comments, body } }) as GitHub would give them. Gives the
// merge hold's answer for #50, the merge step's own for any number, and what `find` says. `tiers`: what the reviews call #50 and #60.
function together(stands, said, { list, train = false, mainRuns = false, tiers = [] } = {}, more = {}, change = () => {}) {
  const s = Object.assign(scene('normal'), { reviewer: LOGIN }), { f } = s;
  // Main moved on since, so none of them can merge as it is and go first.
  if (!mains.has(list)) { bases.set(list, listed(s, programme(list)).main); mains.set(list, commit(f, bases.get(list), { 'newer.txt': 'newer\n' })); }
  const base = bases.get(list), main = s.main = mains.get(list), key = `${stands} ${main}`;
  if (!made.has(key)) made.set(key, (STANDS[stands] || stands)(f, base));
  const { top, other } = made.get(key), given = SAID[said](other);
  const pulls = { 50: { head: top, comments: [review('PASS', 20, top)], body: PLAIN }, 60: { head: other, body: PLAIN, ...given }, ...(typeof more === 'function' ? more({ f, main, base, top, other }) : more) };
  for (const [number, pull] of Object.entries(pulls)) Object.assign(pull, tiered({ ...pull, body: pull.body || PLAIN }, tiers[[50, 60].indexOf(Number(number))] || process.env.TIER || 'NORMAL'));
  at(s, top, []);
  s.open.push(...Object.entries(pulls).filter(([number]) => number !== '50').map(([number, { head }]) => ({ number: Number(number), headRefOid: head })));
  s.comments = Object.fromEntries(Object.entries(pulls).map(([number, { comments }]) => [number, comments.map(node)]));
  s.bodies = Object.fromEntries(Object.entries(pulls).map(([number, { body }]) => [number, body || PLAIN]));
  s.cut = given.cut ? 60 : 0;
  const pull = (number, head, body, ref = `work-${number}`) => ({ number, title: `Change ${number}`, draft: false, body, user: { login: LOGIN, type: 'User' }, base: { ref: 'main' }, head: { sha: head, ref, repo: REPO } });
  const facts = { default_branch: 'main', main_head: main, viewer: LOGIN, permissions: {},
    pulls: [...Object.entries(pulls).map(([number, { head, body }]) => pull(Number(number), head, body || PLAIN)), ...(train ? [pull(70, main, trainOf(main, 61), 'toolkit-train/one')] : [])],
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
    read.comments = number => { if ((given.cut && number === 60) || number === facts.unread) throw new Error(`could not read the comments of #${number}`); return comments(number); };
    return read;
  };
  const step = (repository, number, deadline) => new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: reads, deadline }).merge(repository, number);
  return { f, top, other, step: (number, deadline) => step('example/repo', number, deadline),
    // Gives the facts file `more`: what GitHub answers from here on.
    answers: more => { fs.writeFileSync(live, JSON.stringify(Object.assign(facts, more))); gh = pagedGh(live); },
    hold: () => judged(s, { options: { loneLanding: asked => step(asked.repository, asked.pr) } }),
    find: prs => finder.find(f.repo, { live, registryOptions: f.opts.registryOptions, out: path.join(f.root, 'manifest.json'), ...(prs ? { prs } : {}) }, 9) };
}

// What the tests say on them, and how they look at the answers.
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
const third = comments => ({ f, base }) => { const head = commit(f, base, { 'side.js': 'side\n' }); return { 61: { head, comments: comments(head) } }; };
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

module.exports = { both, edit, fail, FAIL, FAILED, github, GOES, lands50, LATER, LANDS, LOOKS, mains, MARKED, mateFail, NAMED, node, of60, older, ourFail, ourPass, asked, PASS, draft60, READY, review, said60, SAID, SAYS, SETTINGS, STANDS, third, tiered, together, trainOf };
