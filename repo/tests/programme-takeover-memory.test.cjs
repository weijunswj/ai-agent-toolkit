'use strict';

// The memory step of a takeover (#1546 row 277, #2070 row 13), through the two real commands: `takeover-steps` and
// `toolkit-memory-tidy.cjs`, on one repository with real notes in a temporary home. Two takeovers of 27 December 2026 ran
// only `find`, which counts the notes, and ticked the step.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { fixture, wroteNothing, NEW, PREFIX, REPO } = require('./programme-takeover-fixture.cjs');
const tidy = require('./support/memory-tidy-fixture.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { originSlug } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { STEPS } = require('../../skills/github-program-reconciler/scripts/programme-takeover-steps.cjs');
const { takeoverCommands } = require('../../skills/github-program-reconciler/scripts/programme-takeover-asks.cjs');

const HOUR = 60;
const THIRD = 'desk-controller-3';
const NO_LIST = /no list of this repository's judged notes was made/;
const RELEASE = path.resolve(__dirname, '..', '..');

// A repository with memory notes, its programme, and the two commands. `claim()` takes the programme over.
function scene(t, options) {
  const w = tidy.world(t, options);
  const address = url => tidy.runGit(w.main, 'remote', 'set-url', 'origin', url);
  const origin = repository => address(`https://github.com/${repository}.git`);
  origin(REPO);
  const fx = fixture();
  const deps = { home: w.home, repoRoot: w.main };
  const memory = (...argv) => tidy.cli(w, argv, { now: () => new Date(fx.now()) });
  const s = {
    t, w, fx, address, origin, memory, holder: NEW,
    steps: (...argv) => fx.run(['takeover-steps', ...argv, '--controller', '--session', s.holder], deps),
    claim: (session = NEW) => { const run = fx.takeover([], { session, deps }); assert.equal(run.error, null, run.error?.message); s.holder = session; fx.wait(1); },
    judge: change => { tidy.filled(w, change); return memory('verify', '--worksheet', tidy.sheetFile(w)); },
    listed: () => { const run = s.judge(); assert.equal(run.code, 0, run.err); return run; },
    // A run of check that found nothing to judge, and does not say so.
    nothing: () => { const run = memory('check', '--out', tidy.sheetFile(w)); assert.doesNotMatch(run.out, /nothing to judge/); },
    mark: () => fx.parentDoc().private.takeovers.at(-1).steps.memory,
  };
  return s;
}
// A folder of this repository's notes whose chats name only a folder that is gone.
const unresolved = s => { const folder = s.w.project(`${path.basename(path.dirname(s.w.memory))}-gone`, path.join(s.w.main, 'gone')); tidy.writeNotes(folder); return folder; };
// Every read of `folder` fails, as while another program holds it.
function unreadable(s, folder, code) {
  const { readdirSync } = fs;
  fs.readdirSync = (dir, ...rest) => { if (dir === folder) throw Object.assign(new Error('held'), { code }); return readdirSync(dir, ...rest); };
  s.t.after(() => { fs.readdirSync = readdirSync; });
}

function refused(s, words) {
  const run = s.steps('--done', 'memory');
  assert.equal(run.error?.code, 'STEP_NOT_DONE', run.error?.message ?? run.result);
  assert.match(run.error.message, words);
  assert.match(run.error.message, /toolkit-memory-tidy\.cjs" check --out .*every note.*toolkit-memory-tidy\.cjs" verify --worksheet .*--skip memory --reason/);
  wroteNothing(s.fx, run, 'a refused memory step');
  assert.equal(s.mark(), undefined);
}
function passes(s, note) {
  const run = s.steps('--done', 'memory');
  assert.equal(run.error, null, run.error?.message);
  assert.equal(s.mark().state, 'done');
  assert.match(s.mark().note, note);
}

test('red-first (#1546 row 277): a takeover that ran only find has not done the memory step; one that judged every note has', t => {
  const s = scene(t);
  s.claim();
  assert.equal(s.memory('find').code, 0);
  refused(s, /no list of this repository's judged notes was made on this computer after the claim/);
  const among = s.steps('--done', 'gates,memory,land');
  assert.equal(among.error?.code, 'STEP_NOT_DONE', 'nor among other steps, and then none of them is marked');
  wroteNothing(s.fx, among, 'a refused list of steps');
  tidy.filled(s.w);
  refused(s, NO_LIST);
  assert.equal(s.memory('verify', '--worksheet', tidy.sheetFile(s.w)).code, 0);
  passes(s, /^every note judged: 6 in the list made \d{4}-/);
});

test('the memory step passes where this computer holds no note of the repository, and is skipped with a reason in an app without them', t => {
  const none = scene(t, { notes: false });
  none.claim();
  assert.match(none.memory('check', '--out', tidy.sheetFile(none.w)).out, /No memory notes for this repository on this computer: there is nothing to judge/);
  passes(none, /^no memory notes for this repository on this computer, looked \d{4}-/);
  const app = scene(t);
  app.claim();
  assert.equal(app.steps('--skip', 'memory', '--reason', 'this app uses no such notes').error, null);
  assert.equal(app.mark().note, 'this app uses no such notes');
});

// What must still be refused though it looks like a list, like no notes, or like a claim to compare with.
const STILL_OPEN = [
  ['the list was made before the claim', s => { s.listed(); s.fx.wait(HOUR); s.claim(); }, /the last one is from/],
  ['a second takeover came after the list', s => { s.claim(); s.listed(); s.fx.wait(HOUR); s.claim(THIRD); }, /the last one is from/],
  ['verify refused the worksheet, one note has no verdict', s => { s.claim(); assert.equal(s.judge(sheet => { sheet.notes[0].verdict = null; }).code, 1); }, NO_LIST],
  ['the worksheet leaves the folder out', s => { s.claim(); const run = s.judge(sheet => Object.assign(sheet, { folders: [], notes: [], index: [] })); assert.equal(run.code, 1); assert.match(run.err, /leaves out .*memory/); }, NO_LIST],
  ['the list is another repository\'s', s => { s.claim(); s.origin('acme/other'); s.listed(); s.origin(REPO); }, NO_LIST],
  ['the kept list is damaged', s => { s.claim(); s.listed(); const dir = cache.cacheDir({ home: s.w.home }); const [file] = fs.readdirSync(dir).filter(name => name.endsWith('.memory-tidy')); fs.writeFileSync(path.join(dir, file), '{"at":'); }, NO_LIST],
  ['the kept list is from a later time than now', s => { s.claim(); s.fx.wait(HOUR); s.listed(); s.fx.wait(-HOUR); }, NO_LIST],
  ['only a folder whose chats are gone holds notes', s => { fs.rmSync(s.w.memory, { recursive: true }); unresolved(s); s.claim(); s.nothing(); }, NO_LIST],
  ['the folder of all projects cannot be read', s => { s.claim(); unreadable(s, path.join(s.w.config, 'projects'), 'EBUSY'); s.nothing(); }, NO_LIST],
  ['the notes\' own folder cannot be read', s => { s.claim(); unreadable(s, s.w.memory, 'EPERM'); s.nothing(); }, NO_LIST],
];
for (const [name, set, words] of STILL_OPEN) {
  test(`red-first (#1546 row 277): the memory step stays open: ${name}`, t => {
    const s = scene(t);
    set(s);
    refused(s, words);
  });
}

test('verify names a folder it left out, and says when its list could not be kept', t => {
  const s = scene(t);
  const gone = unresolved(s);
  s.claim();
  const { out } = s.listed();
  assert.ok(out.includes(`1 unresolved folder left out, no chat in it names a folder that still exists: ${gone}. To judge its notes too, run check with --include and its path.`), out);
  passes(s, /; unresolved folders left out: 1$/);
  const blocked = scene(t);
  const dir = cache.cacheDir({ home: blocked.w.home });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.writeFileSync(dir, 'a file where the folder goes');
  assert.match(blocked.judge().out, /could not be kept on this computer, so a takeover's memory step will not see it: run it again/);
});

// Every address the programme reads as this repository (PR 2431's first review, M1).
const ADDRESSES = [
  ['SSH over port 443', `ssh://git@ssh.github.com:443/${REPO}.git`],
  ['an SSH alias', `git@github-work:${REPO}.git`],
  ['HTTPS with its port', `https://github.com:443/${REPO}.git`],
  ['a short form Git writes out', `gh:${REPO}`, 'https://github.com/'],
  ['a short form for an SSH alias', `gh:${REPO}`, 'git@github-work:'],
  ['in capitals', `https://GitHub.com/${REPO.toUpperCase()}`],
  ['SSH, a slash last', 'ssh://git@github.com/' + REPO + '/'],
];
for (const [name, url, short] of ADDRESSES) {
  test(`red-first (PR 2431 G2 M1): the memory step passes after the whole tidy, notes or none, where origin is ${name}`, t => {
    for (const notes of [true, false]) {
      const s = scene(t, { notes });
      if (short) tidy.runGit(s.w.main, 'config', `url.${short}.insteadOf`, 'gh:');
      s.address(url);
      assert.equal(originSlug(tidy.runGit(s.w.main, 'remote', 'get-url', 'origin')).toLowerCase(), REPO.toLowerCase(), 'the programme knows this repository');
      s.claim();
      if (notes) assert.match(s.listed().out, new RegExp(REPO, 'i')); else assert.doesNotMatch(s.memory('check', '--out', tidy.sheetFile(s.w)).out, /was kept/);
      passes(s, notes ? /^every note judged: 6 / : /^no memory notes for this repository/);
    }
  });
}

test('red-first (PR 2431 G2 M1): a run that keeps nothing says so and why, and the list is still printed', t => {
  for (const [notes, act] of [[true, s => s.judge()], [false, s => s.memory('check', '--out', tidy.sheetFile(s.w))]]) {
    for (const set of [s => s.address('https://git.example.test/acme/app.git'), s => s.address('https://github.com.example.test/acme/app.git'), s => tidy.runGit(s.w.main, 'remote', 'remove', 'origin')]) {
      const s = scene(t, { notes });
      set(s);
      const { code, out } = act(s);
      assert.equal(code, 0);
      assert.match(out, /This repository's origin is no github\.com address, so nothing was kept for a takeover's memory step/);
      assert.match(out, notes ? /Store summary written/ : /there is nothing to judge/);
    }
  }
});

test('red-first (PR 2431 G2 M1): notes of a second clone are found whichever way each names the repository', t => {
  const s = scene(t, { extras: true });
  s.address(`ssh://git@ssh.github.com:443/${REPO}.git`);
  tidy.runGit(s.w.clone, 'remote', 'set-url', 'origin', `https://github.com/${REPO}.git`);
  const folder = s.w.project('second-clone', s.w.clone);
  tidy.writeNotes(folder);
  assert.ok(s.memory('find').out.includes(folder), s.memory('find').out);
});

test('red-first (PR 2431 G2 L1): a takeover claimed before the time was kept says only a skip with a reason ends the step', t => {
  const s = scene(t);
  s.claim();
  s.listed();
  s.fx.aside(() => s.fx.other().mutate('parent', 421, { writer: { session: NEW, prefix: PREFIX }, change: doc => { const next = structuredClone(doc); delete next.private.takeovers.at(-1).at; return next; } }));
  refused(s, /claimed before Toolkit kept the time of a claim, so no list can be shown to be newer and this refuses every time.*; only this ends the step: .*--skip memory --reason/);
  assert.equal(s.steps('--skip', 'memory', '--reason', 'the whole tidy ran, its list is in the report').error, null);
  assert.equal(s.mark().state, 'skipped');
});

test('red-first (#1546 row 277): each step names every command its done rests on', () => {
  const commands = takeoverCommands({ input: { session: NEW }, repoRoot: RELEASE });
  const how = Object.fromEntries(STEPS.map(step => [step.id, step.how(commands, 421)]));
  const parts = {
    numbers: ['number --check'], gates: ['status --open', 'show --issue <n> --include-private'], orientation: ['trace 421', 'show --parent', 'step 8'],
    findings: ['attention --refresh'], sweep: ['toolkit-governance.cjs" check', 'gh run list --workflow toolkit-programme-sweep.yml'], shards: ['ci-checkup.cjs" --repo '],
    memory: ['toolkit-memory-tidy.cjs" check --out ', 'every note', 'toolkit-memory-tidy.cjs" verify --worksheet '], table: ['takeover-check'], scheduled: ['step 9g'], land: ['toolkit-merge-train.cjs" find --out ', 'show --parent --queue'],
  };
  assert.deepEqual(Object.keys(how), Object.keys(parts));
  for (const [id, named] of Object.entries(parts)) for (const part of named) assert.ok(how[id].includes(part), `${id} names ${part}: ${how[id]}`);
  assert.doesNotMatch(how.memory, /memory-tidy\.cjs" find/, 'find only counts the notes');
  assert.ok(fs.existsSync(path.join(RELEASE, '.github', 'workflows', 'toolkit-programme-sweep.yml')));
});
