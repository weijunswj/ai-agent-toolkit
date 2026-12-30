'use strict';

// A train that lands only part of a reviewed member, under an always-ask list (toolkit-train-owner.cjs OwnWork): it asks,
// and a train whose members are each there whole or gone whole does not. The failure this prevents: half of a reviewed
// change landing with nobody told, since a review speaks for the whole of it. The trains are those random trains found
// (support/part-of-member-trains.cjs), written into one real repository in a single call, so each is judged by real merges.
// Red before: thirteen of the review's seventeen landed unasked, and three of the trains under PLACES.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { AskList } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { TrainOwner } = require('../scripts/toolkit-train-owner.cjs');
const { ASKS, FILES, LANDS } = require('./support/part-of-member-trains.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

// Every train of `trains` in one new repository, as [{ steps, main, head, members }] with real commit ids.
function written(trains) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'part-of-member-'));
  test.after(() => removeTempFolder(dir));
  const git = (args, input) => { const done = spawnSync('git', args, { cwd: dir, input, encoding: 'utf8' }); assert.equal(done.status, 0, done.stderr); return done.stdout; };
  git(['init', '--quiet']);
  const data = text => `data ${Buffer.byteLength(text)}\n${text}\n`, mark = (train, place) => train * 100 + place;
  // Two parts of a file lie far enough apart for git to merge each by itself.
  const text = parts => parts.split('/').map(part => `${part}\n`).join('...\n'.repeat(4));
  // Written twice: a boarding commit names its member's commit, whose id the first time gives.
  let ids = new Map();
  for (const force of [[], ['--force']]) {
    const stream = trains.map(([, , , members, rows], train) => rows.trim().split('\n').map((row, at) => {
      const [parents, ...files] = row.split(' '), [before, merged] = parents.split('+'), pr = members.indexOf(Number(merged)) + 1;
      return [`commit refs/heads/train-${train}\nmark :${mark(train, at + 1)}\ncommitter fixture <fixture@example.test> ${1800000000 + at} +0000\n`,
        data(files.length > FILES.length ? `Merge train: board #${pr} at ${(ids.get(mark(train, Number(merged))) || '').slice(0, 12)}` : 'work'),
        before === '-' ? '' : `from :${mark(train, Number(before))}\n`, merged ? `merge :${mark(train, Number(merged))}\n` : '', 'deleteall\n',
        ...FILES.map((name, i) => (files[i] === '-' ? '' : `M 100644 inline ${name}\n${data(text(files[i]))}`))].join('');
    }).join('')).join('');
    git(['fast-import', '--quiet', ...force, '--export-marks=marks'], stream);
    ids = new Map(fs.readFileSync(path.join(dir, 'marks'), 'utf8').trim().split('\n').map(line => line.slice(1).split(' ')).map(([at, id]) => [Number(at), id]));
  }
  return trains.map(([steps, main, head, members], train) => ({ dir, steps, main: ids.get(mark(train, main)), head: ids.get(mark(train, head)), members: members.map(place => ids.get(mark(train, place))) }));
}

// Each place where the rule takes a file as put back, with trains that meet its condition as written and must still ask: a
// plain one, more of the train's own behind it, and a second member open beside it. #1 changes a.js and b.js.
const ONE = '- a1/a2 b1/b2 - - n\n1 P/a2 P/b2 - - n\n1+2 P/a2 P/b2 - - n boards\n', NOTED = ONE.replaceAll('P/b2 - - n', 'P/b2 - - P');
const PLACES = {
  'some place in the train gives the text': [
    ['put back whole, then one file taken off', 1, 6, [2], `${ONE}3 a1/a2 b1/b2 - - n\n4 P/a2 P/b2 - - n\n5 a1/a2 P/b2 - - n`],
    ['put back whole beside its own work', 1, 5, [2], `${ONE}3 a1/a2 b1/b2 - - n\n4 P/a2 P/b2 - O n`],
    ['put back whole, then half of a second member', 1, 8, [2, 6], `${ONE}3 a1/a2 b1/b2 - - n\n4 P/a2 P/b2 - - n\n1 a1/Q b1/b2 Q - n\n5+6 P/Q P/b2 Q - n boards\n7 P/Q P/b2 - - n`],
  ],
  'a LIGHT file is left apart': [
    ['its note and one file taken off', 1, 4, [2], `${NOTED}3 P/a2 b1/b2 - - n`],
    ['its note taken off, then one file', 1, 5, [2], `${NOTED}3 P/a2 P/b2 - - n\n4 P/a2 b1/b2 - - n`],
    ['its note taken off, then half of a second member', 1, 7, [2, 5], `${NOTED}3 P/a2 P/b2 - - n\n1 a1/a2 b1/b2 Q Q n\n4+5 P/a2 P/b2 Q Q n boards\n6 P/a2 P/b2 Q - n`],
  ],
  'a file has the text its merge gave it': [
    ['the default branch changed it since', 4, 6, [2], `${ONE}1 a1/M b1/b2 - - n\n3+4 P/M P/b2 - - n\n5 P/a2 P/b2 - - n`],
    ['put back so and set right again beside its own work', 4, 7, [2], `${ONE}1 a1/M b1/b2 - - n\n3+4 P/M P/b2 - - n\n5 P/a2 P/b2 - - n\n6 P/M P/b2 - O n`],
    ['a second member changed it since', 1, 6, [2, 4], `${ONE}1 a1/Q b1/b2 Q - n\n3+4 P/Q P/b2 Q - n boards\n5 P/a2 P/b2 Q - n`],
  ],
  'a file has the text of an earlier place, where a member was whole': [
    ['one file was taken off before the next member built on the other', 1, 8, [2, 5], `${ONE}3 P/a2 b1/b2 - - n\n1 a1/Q b1/b2 - - n\n4+5 P/Q b1/b2 - - n boards\n6 O/Q b1/b2 - - n\n7 P/Q b1/b2 - - n`],
    ['the text put back is an edit of its own', 1, 6, [2], `${ONE}3 P/a2 O/b2 - - n\n4 P/a2 P/b2 - - n\n5 P/a2 O/b2 - - n`],
    ['a second member was half off by then', 1, 8, [2, 4], `${ONE}1 a1/a2 b1/b2 Q Q n\n3+4 P/a2 P/b2 Q Q n boards\n5 P/a2 P/b2 Q - n\n6 O/a2 P/b2 Q - n\n7 P/a2 P/b2 Q - n`],
  ],
  'a member was taken off whole': [
    ['one of its files brought back beside the next member', 1, 7, [2, 5], `${ONE}3 a1/a2 b1/b2 - - n\n1 a1/Q b1/b2 - - n\n4+5 a1/Q b1/b2 - - n boards\n6 a1/Q P/b2 - - n`],
    ['its own work in the commit that takes it off', 1, 4, [2], `${ONE}3 a1/a2 b1/b2 O - n`],
    ['the next member is half off', 1, 7, [2, 5], `${ONE}3 a1/a2 b1/b2 - - n\n1 a1/Q b1/b2 Q - n\n4+5 a1/Q b1/b2 Q - n boards\n6 a1/a2 b1/b2 Q - n`],
  ],
  'the train had a member\'s change the same way already': [
    ['that file alone taken off', 1, 6, [2, 4], `${ONE}1 P/a2 b1/b2 Q - n\n3+4 P/a2 P/b2 Q - n boards\n5 a1/a2 b1/b2 Q - n`],
    ['the same, then its own work', 1, 7, [2, 4], `${ONE}1 P/a2 b1/b2 Q - n\n3+4 P/a2 P/b2 Q - n boards\n5 a1/a2 b1/b2 Q - n\n6 a1/a2 b1/b2 Q O n`],
    ['the train took a file out itself, a member does too, and it is put back', 1, 5, [2], '- a1/a2 b1/b2 - - n\n1 - b1/b2 Q - n\n1 - b1/b2 - - n\n3+2 - b1/b2 Q - n boards\n4 a1/a2 b1/b2 Q - n'],
  ],
};

const placed = Object.entries(PLACES).flatMap(([place, rows]) => rows.map(([name, ...row]) => [`${place}: ${name}`, ...row]));
const BUILT_ON = ['taken off, put back and built on', 1, 7, [2, 6], `${ONE}3 a1/a2 b1/b2 - - n\n4 P/a2 P/b2 - - n\n1 a1/Q b1/b2 Q - n\n5+6 P/Q P/b2 Q - n boards`];
const TRAINS = written([...ASKS, ...LANDS, ...placed, BUILT_ON]);
const trainsOf = rows => TRAINS.slice(...(from => [from, from + rows.length])([...ASKS, ...LANDS, ...placed, BUILT_ON].indexOf(rows[0])));

// Why the train asks for its own work, or '' where it does not. No review of the train itself stands, so its own work asks.
// `run` starts git: `reader` keeps its answers, since trains here share commits.
function own({ dir, main, head, members }, run = reader()) {
  const pull = (number, sha) => ({ number, title: 'A change', body: '', head: { sha } });
  const pulls = new Map([...members.map((sha, i) => [i + 1, pull(i + 1, sha)]), [50, pull(50, head)]]);
  const none = numbers => new Map(numbers.map(number => [number, []]));
  const facts = { pull: number => pulls.get(number), comments: none, read: numbers => ({ main, open: [...pulls.values()].map(({ number, head: at }) => ({ number, head: at.sha })), comments: none(numbers) }), carries: () => false, resolution: () => null, issueBody: () => '' };
  const listed = { list: AskList.of([{ words: 'Who can sign in', paths: ['auth/**'] }]), account: () => ({ known: true, ownComments: comments => comments }), always: [],
    reviews: () => ({ standingProblem: ({ number }) => (number === 50 ? 'no review of it stands' : null), verdictFor: () => null }), listedAt: () => [] };
  return new TrainOwner({ run, cwd: dir, base: main, repository: 'example/repo', transport: () => { throw new Error('no GitHub here'); }, facts, listed }).asks(pulls.get(50), head).lines.join('; ');
}

// Git that is asked each question once in this file; `fail` is the place of the one that fails, of those `asked` lists.
const kept = new Map();
function reader(asked = [], fail = -1) {
  return (command, args, options) => {
    const key = args.join('\0');
    if (!kept.has(key)) kept.set(key, spawnSync(command, args, options));
    return asked.push(args) - 1 === fail ? { status: 128, stdout: '', stderr: 'fatal: made to fail' } : kept.get(key);
  };
}

test('the review\'s seventeen trains that land part of a member all ask', () => {
  assert.equal(ASKS.length, 17);
  // In one of them a merge met a conflict and kept what git kept: git names it with no file, which reads as unreadable.
  const unread = /drop c\.js; board #2 \(c\.js,c\.js\)/;
  assert.deepEqual(trainsOf(ASKS).map(train => [train.steps, own(train)]).filter(([steps, said]) => !(unread.test(steps) ? /could not tell all of what it asks for \(its commits could not be read in order\)$/ : /no review of it stands, and it changes [a-d]\.js.* outside its members$/).test(said)), []);
});

test('a train that lands each member whole, or not at all, does not ask, however often one was taken off and put back', () => {
  assert.deepEqual(trainsOf(LANDS).map(train => [train.steps, own(train)]).filter(([, said]) => said !== ''), []);
});

test('each place that takes a file as put back still asks for what is not', () => {
  assert.deepEqual(trainsOf(placed).map(train => [train.steps, own(train)]).filter(([, said]) => !/no review of it stands, and it changes /.test(said)), []);
});

test('a read of git that fails is never a member that is whole', () => {
  const [train] = trainsOf([BUILT_ON]), asked = [];
  assert.equal(own(train, reader(asked)), '');
  assert.ok(asked.length > 10, String(asked.length));
  assert.deepEqual(asked.filter((args, at) => own(train, reader([], at)) === '').map(args => args.join(' ')), []);
});
