'use strict';

// toolkit store, a kept copy whose whole name is too long for a checkout without long paths: it gets a shorter name that
// still ends as the file does, or the step stops before anything is sent. Windows has the limit for real; elsewhere the
// store command is told that it runs there. Real Git against a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const store = require('../scripts/toolkit-store.cjs');
const { git, pushes, world, done, stopped } = require('./support/toolkit-store-world.cjs');

const WINDOWS = process.platform === 'win32';
const gitPath = () => (process.env.PATH || '').split(path.delimiter).map(dir => path.join(dir, 'git')).find(file => fs.existsSync(file));
const HERE = WINDOWS ? {} : { platform: 'win32', findGit: gitPath };
const save = file => ['save', '--path', file, '--message', 'm'];
const SHORT = /^evidence\/store-conflicts\/\d{8}T\d{6}Z-[0-9a-f]{7}\/[0-9a-f]{10}\/(.+)$/;
const WHOLE = /^evidence\/store-conflicts\/\d{8}T\d{6}Z-[0-9a-f]{7}\/(archives\/.+)$/;

// A store path that has this many letters on the disk, below `dir`, in folders of words.
function longFile(dir, letters, name) {
  const room = letters - dir.length - 1 - 'archives/'.length - name.length - 1;
  return `archives/${'folder-of-reports/'.repeat(Math.ceil(room / 18)).slice(0, room).replace(/[/-]$/, 'x')}/${name}`;
}

test('BREAKS: a copy too long for this checkout gets a shorter name, and the next steps go on', t => {
  const w = world(t);
  const lose = file => { w.write(file, `ours ${file.length}\n`); w.hooks.racePushes = [w.raceIn(file, 'theirs\n')]; return done(w.act(save(file), HERE), `${file.length} letters`); };
  // [letters on the disk, the file's own name, whether its whole name fits beside the store's]
  for (const [letters, name, whole] of [[w.dir.length + 60, 'REPORT.md', true], [250, 'REPORT.md', false], [255, 'G2-REPORT.md', false], [252, `${'x'.repeat(70)}.md`, false]]) {
    const file = longFile(w.dir, letters, name);
    const run = lose(file);
    assert.deepEqual(run.conflicts, [file]);
    const [copy] = run.kept_ours;
    assert.match(copy, whole ? WHOLE : SHORT, `${letters}`);
    assert.ok(file.endsWith((whole ? WHOLE : SHORT).exec(copy)[1]), `${copy} ends as ${file} does`);
    assert.ok(path.join(w.dir, copy).length <= 259, copy);
    assert.equal(w.remoteFile(copy), `ours ${file.length}\n`, 'our text');
    assert.equal(w.remoteFile(file), 'theirs\n', 'the store keeps its own');
    assert.equal(run.checkout_behind, undefined, 'the checkout follows');
    // Later steps here, and another writer's checkout.
    w.write('archives/next.md', `${letters} ${name}\n`);
    done(w.act(save('archives/next.md'), HERE), 'the next save');
    done(w.act(['sync'], HERE), 'sync');
    git(w.other, 'pull', '--quiet', '--ff-only', 'origin', 'main');
  }
  // Two long files that end the same way each keep a copy of their own, and a step stopped after its push says both.
  const twins = ['a', 'b'].map(letter => longFile(w.dir, 250, 'REPORT.md').replace('archives/f', `archives/${letter}`));
  for (const file of twins) w.write(file, `ours ${file}\n`);
  w.hooks.racePushes = [() => { for (const file of twins) w.raceIn(file, 'theirs\n')(); }];
  let pushed = 0;
  w.hooks.onCall = ([step]) => { if (step === 'push') pushed += 1; return pushed > 1 && step === 'ls-remote' ? { status: 128, stdout: '', stderr: 'offline' } : undefined; };
  stopped(w.act(['save', ...twins.flatMap(file => ['--path', file]), '--message', 'm'], HERE), /only the check afterwards did not finish/, 'stopped late');
  w.hooks.onCall = null;
  const again = done(w.act(['sync'], HERE), 'sync afterwards');
  assert.deepEqual([...again.conflicts].sort(), [...twins].sort());
  assert.equal(new Set(again.kept_ours).size, 2);
  for (const [index, file] of again.conflicts.entries()) { assert.match(again.kept_ours[index], SHORT); assert.equal(w.remoteFile(again.kept_ours[index]), `ours ${file}\n`); }
});

test('with long paths on a copy keeps its whole name, and where no name fits the step stops before it sends anything', t => {
  const w = world(t);
  const deep = path.join(w.base, 'd'.repeat(Math.max(20, 175 - w.base.length)));
  git(w.base, 'clone', '--quiet', w.remote, deep);
  git(deep, 'config', 'user.name', 'Test'); git(deep, 'config', 'user.email', 'test@example.invalid');
  const act = argv => { const out = []; const code = store.main([...argv, '--store', deep, '--json'], { ...w.deps, ...HERE, stdout: text => out.push(text), stderr: () => {} }); return { code, result: JSON.parse(out.join('')) }; };
  const file = longFile(deep, 250, 'a-name-of-forty-letters-for-one-report.md');
  fs.mkdirSync(path.dirname(path.join(deep, file)), { recursive: true });
  fs.writeFileSync(path.join(deep, file), 'ours\n');
  w.hooks.racePushes = [w.raceIn(file, 'theirs\n')];
  const run = act(save(file));
  stopped(run, /conflicts with the store, and the path of our copy would be too long for Git in this checkout; your commits are kept, nothing was pushed\.$/, 'no name fits');
  assert.match(run.result.next, /^set core\.longpaths to true in the store checkout, then run the same store command again/);
  assert.equal(w.remoteFile(file), 'theirs\n');
  assert.equal(pushes(w.calls).length, 1, 'only the push that lost the race');
  // The step the line names, done.
  spawnSync('git', ['-C', deep, 'config', 'core.longpaths', 'true']);
  const then = act(save(file));
  done(then, 'long paths on');
  assert.match(then.result.kept_ours[0], WHOLE);
  assert.equal(w.remoteFile(then.result.kept_ours[0]), 'ours\n');
});
