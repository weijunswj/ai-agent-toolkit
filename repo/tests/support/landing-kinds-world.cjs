'use strict';

// A scratch repository whose default branch holds an always-ask list for `auth/**`, for the tests of landings kept
// apart by kind (toolkit-landing-kinds*.test.cjs): four pull requests with real commits, #2 and #4 that ask nobody and
// #3 and #5 that touch the list, and trains of them built by the train tool itself. GitHub answers from a facts file,
// as the finder reads it with --live, so nothing here reads GitHub.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const train = require('../../scripts/toolkit-merge-train.cjs');
const { LoneLanding } = require('../../scripts/toolkit-lone-landing.cjs');
const { LiveFacts } = require('../../scripts/toolkit-merge-train-finder.cjs');
const { DEFAULT_CONFIG } = require('../../scripts/toolkit-risk-tier.cjs');
const { fixture } = require('./merge-train-fixture.cjs');
const checkFacts = require('./check-facts.cjs');
const { facts, green, movedOn } = require('./landing-facts.cjs');

const LIST = [{ words: 'Who can sign in', paths: ['auth/**'] }];
const PROGRAMME = '.github/toolkit-programme.json';
const VIEWER = 'example-builder';
const FILES = { 2: 'b.txt', 3: 'auth/login.ts', 4: 'c.txt', 5: 'auth/roles.ts' };

// `list` null leaves the default branch with no list, which is every repository today.
function world(t, { list = LIST } = {}) {
  const f = fixture(t);
  const task = { auto_merge: 'after-gates', ...(list === null ? {} : { ask_owner: list }) };
  f.governed(task);
  // The files the fixture's own bump writes are LIGHT here, as in a repository with version files of its own.
  f.write('.github/toolkit-risk-tiers.json', JSON.stringify({ ...DEFAULT_CONFIG, schema: 'toolkit-risk-tiers/v1', light: [...DEFAULT_CONFIG.light, 'VERSION', 'BUMP-BASE'] }));
  f.write(PROGRAMME, `${JSON.stringify({ task_prs: task }, null, 2)}\n`);
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'programme');
  const start = f.git('rev-parse', 'HEAD');
  f.git('update-ref', 'refs/remotes/origin/main', start);
  const heads = Object.fromEntries(Object.entries(FILES).map(([pr, file]) => [pr, f.commitOn(`pr-${pr}`, start, { [file]: `change ${pr}\n` })]));
  const trains = new Map();
  let made = 0;

  // GitHub now: `ready` and `lone` as landing-facts.cjs takes them, `open` the open trains by number, `comments` more
  // comments by number, `checks` the runs at an open train's head by number, `moved` true where main has moved on, so none can
  // merge as it is, `edit` a last change to the facts.
  const live = ({ ready = [], open = [], comments = {}, checks = {}, main, lone = [], moved = false, edit = () => {} } = {}) => {
    // A member stays open, and keeps its review, while its train is.
    const aboard = open.flatMap(number => trains.get(number).members).filter(pr => !ready.includes(pr));
    const file = facts(f, { ready, lone, main, waiting: aboard, heads: { ...heads, ...Object.fromEntries([...trains].map(([pr, entry]) => [pr, entry.head])) },
      trains: open.map(pr => ({ pr, tail: 'UAT: NOT_REQUIRED (internal)', ...trains.get(pr) })), changed: Object.fromEntries([...ready, ...aboard].map(pr => [pr, [FILES[pr]]])) });
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    value.main_head = f.git('rev-parse', 'main');
    if (moved) value.main_head = movedOn(f.repo, value.main_head);
    value.contents = { [`${value.main_head}:${PROGRAMME}`]: f.git('show', `${value.main_head}:${PROGRAMME}`) };
    for (const pr of aboard) value.comments[pr] = verdict(heads[pr]);
    for (const [pr, more] of Object.entries(comments)) value.comments[pr] = [...(value.comments[pr] || []), ...more];
    for (const [key, more] of Object.entries(checkFacts.liveAll(Object.entries(checks).map(([pr, runs]) => [trains.get(Number(pr)).head, runs])))) Object.assign(value[key], more);
    edit(value);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const verdict = (head, word = 'PASS') => [{ body: `Toolkit-G2: ${word} ${head} tier=NORMAL\nMediums: 0\nLows: 0`, user: { login: VIEWER }, author_association: 'OWNER', created_at: '2026-11-30T00:00:00Z' }];
  const run = (...args) => train.run(args, f.repo, f.opts);
  const file = () => path.join(f.root, `manifest-${made += 1}.json`);
  const manifest = (prs, extra = {}) => f.manifestFile({ members: prs.map(pr => f.member(pr, heads[pr], extra.member)), ...extra.top }, path.basename(file()));
  // Each command reads GitHub as `state` has it, its own pull requests open and reviewed there.
  const holding = (state, prs) => live({ ...state, ready: [...new Set([...(state.ready || []), ...prs])].sort((a, b) => a - b) });
  const build = (branch, from, state = {}, ...more) => run('build', '--manifest', from, '--branch', branch, '--main', 'main', '--live', holding(state, read(from).members.map(member => member.pr)), '--out', from, ...more);
  const join = (pr, prs, state = {}) => {
    const { branch, head, manifest: from } = trains.get(pr);
    return run('join', '--manifest', from, '--add', manifest(prs, { top: { join: { pr, branch, head } } }), '--main', 'main', '--live', holding({ open: [pr], ...state }, prs));
  };
  // Train `pr` of `prs`, built by the train tool and open from then on where `live` lists it; with `replaces`, rebuilt from
  // that train's own manifest while it is open.
  const board = (pr, prs, { replaces = null } = {}) => {
    const from = manifest(prs);
    if (replaces) fs.copyFileSync(trains.get(replaces).manifest, from);
    const result = build(`toolkit-train/t${pr}`, from, ...(replaces ? [{ open: [replaces] }, '--replaces', String(replaces)] : []));
    assert.equal(result.ok, true, JSON.stringify(result));
    trains.set(pr, { branch: `toolkit-train/t${pr}`, base: 'main', head: result.head, members: prs, manifest: from });
    return trains.get(pr);
  };
  // What land says of open train `pr`, green at its head; `ok` are the members whose manifest row records the owner's OK, as typed for train `as`.
  const land = (pr, { ok = [], as = pr, open = [pr], ...state } = {}) => {
    const { head, members, manifest: from } = trains.get(pr);
    const value = read(from);
    for (const member of value.members) if (ok.includes(member.pr)) member.owner_ok = `the owner typed merge ${as}`;
    const agreed = file();
    fs.writeFileSync(agreed, JSON.stringify(value));
    const body = number => `Change ${number}.\n\nUAT: NOT_REQUIRED (internal)\n`;
    const given = live({ open, checks: { [pr]: green }, ...state, edit: facts_ => Object.assign(facts_, { merge_states: { [pr]: 'clean' }, [pr]: { state: 'OPEN', base: 'main', head, body: facts_.pulls.find(pull => pull.number === pr).body },
      ...Object.fromEntries(members.map(number => [number, { state: 'OPEN', head: heads[number], body: body(number) }])) }) });
    return run('land', '--manifest', agreed, '--pr', String(pr), '--head', head, '--main', 'main', '--live', given);
  };
  // Something else lands on the default branch.
  const moveMain = () => {
    const moved = f.commitOn('other-work', f.git('rev-parse', 'main'), { 'other.txt': 'something else landed\n' });
    f.git('switch', '--quiet', 'main');
    f.git('merge', '--quiet', '--ff-only', moved);
    f.git('update-ref', 'refs/remotes/origin/main', moved);
  };
  return { f, heads, live, verdict, run, file, manifest, build, join, board, land, moveMain };
}

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
// What `find` answers for `state` of world `w`, with the manifest it wrote.
function find(w, state) {
  const out = w.file();
  const result = w.run('find', '--out', out, '--live', w.live(state));
  return { result, out, manifest: result.written && fs.existsSync(out) ? read(out) : null };
}
// Why the merge step refuses pull request `pr` alone, or null.
function merge(w, state, pr) {
  const live = w.live(state);
  return new LoneLanding({ cwd: w.f.repo, registryOptions: w.f.opts.registryOptions, facts: repository => new LiveFacts(live, repository) }).merge('example/repo', pr);
}

module.exports = { VIEWER, find, merge, read, world };
