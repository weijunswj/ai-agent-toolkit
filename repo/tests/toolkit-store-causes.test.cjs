'use strict';

// toolkit store, a step that Git could not do: the line gives Git's own words and no guess, hides what may be
// secret in them, and leaves nothing half done; and a folder Git cannot open stops a save by name. Real Git against
// a local bare repository. Tests named BREAKS hold failures made to be taken for something they are not.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { gitSaid } = require('../scripts/toolkit-store-push.cjs');
const { PLANTED, git, commitIn, pushes, world, settled, merging, done, stopped } = require('./support/toolkit-store-world.cjs');

const save = (w, ...named) => w.act(['save', ...named.flatMap(name => ['--path', name]), '--message', 'm']);
const move = (w, from, to) => w.act(['move', '--from', from, '--to', to, '--message', 'm']);
const merge = (w, branch) => w.act(['merge-branch', '--branch', branch, '--message', 'm']);
const AGAIN = 'fix what Git names, then run the same store command again.';
// Git's own answer for one step, as the store command reads it.
const answers = (step, stderr, extra = {}) => ([name]) => (name === step ? { status: 128, stdout: '', stderr, ...extra } : undefined);

function branchWith(w, name) {
  git(w.other, 'fetch', '--quiet', 'origin');
  git(w.other, 'checkout', '--quiet', '-B', name, 'origin/main');
  commitIn(w.other, `archives/${name}.md`, `${name}\n`, name);
  git(w.other, 'push', '--quiet', 'origin', name);
  git(w.other, 'checkout', '--quiet', 'main');
}

test('a commit that cannot be signed says so, leaves no half-done merge, and the same command lands once it can', t => {
  const w = world(t);
  branchWith(w, 'side');
  const config = path.join(w.home, '.gitconfig');
  w.write('archives/a.md', 'a\n');
  const steps = [['save', () => save(w, 'archives/a.md'), 'archives/a.md'], ['move', () => move(w, 'archives/old', 'archives/older'), 'archives/older/kept.md'], ['merge-branch', () => merge(w, 'side'), 'archives/side.md']];
  for (const [label, act, file] of steps) {
    fs.writeFileSync(config, '[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = no-such-program-here\n');
    const run = act();
    stopped(run, /^the commit failed, so nothing was pushed: Git said: error: .*no-such-program-here.*; error: gpg failed to sign the data(?:; fatal: failed to write commit object)?\.$/, label);
    assert.equal(run.result.next, AGAIN, label);
    assert.ok(!merging(w), `${label}: no half-done merge is left`);
    assert.ok(!w.remoteHas(file), label);
    fs.rmSync(config);
    done(act(), `${label}, once nothing is in the way`);
    assert.ok(w.remoteHas(file), label);
  }
  settled(w);
});

test('BREAKS: a branch merge that stops before its commit leaves the checkout as it was', t => {
  const w = world(t);
  branchWith(w, 'side');
  const head = git(w.dir, 'rev-parse', 'HEAD');
  const late = { status: null, error: { code: 'ETIMEDOUT' } };
  const rows = [
    ['a commit that ran out of time', answers('commit-tree', '', late), /^the commit failed, so nothing was pushed: Git ran out of time on this computer\.$/, /^run the same store command again/],
    ['a commit Git gives no reason for', answers('commit-tree', ''), /^the commit failed, so nothing was pushed: Git gave no reason \(exit code 128\)\.$/, /^fix what Git names/],
    ['the branch\'s own change that cannot be read', answers('diff-tree', 'broken'), /^merging side failed, and nothing was merged: Git said: broken\.$/, /^run the same store command again\.$/],
    ['a merged change that cannot be read', args => (args.includes('-M100%') && args[0] === 'diff-tree' ? { status: 128, stdout: '', stderr: 'broken' } : undefined), /^the merged change could not be read: Git said: broken\.$/, /^run the same store command again\.$/],
    ['another Git program at work', args => (args.includes('--ff-only') ? { status: 128, stdout: '', stderr: 'fatal: Unable to create \'/x/.git/index.lock\': File exists.\n' } : undefined), /^another Git program is working in the store checkout/, /index\.lock there first\.$/],
    ['a Git that is too old', answers('merge-tree', 'usage: git merge-tree\n', { status: 129 }), /^merging side failed, and nothing was merged: this Git is too old for it\.$/, /^install Git 2\.38 or newer, then run the same store command again\.$/],
  ];
  for (const [label, answer, said, next] of rows) {
    w.hooks.onCall = answer;
    const run = merge(w, 'side');
    w.hooks.onCall = null;
    stopped(run, said, label);
    assert.match(run.result.next, next, label);
    assert.ok(!merging(w), `${label}: no half-done merge is left`);
    assert.equal(git(w.dir, 'rev-parse', 'HEAD'), head, label);
    assert.equal(git(w.dir, 'status', '--porcelain'), '', label);
  }
  done(merge(w, 'side'), 'with nothing in the way');
  assert.ok(w.remoteHas('archives/side.md'));
  settled(w);
});

test('BREAKS: a move Git refused gives Git\'s own reason, and is sent to save first only when that is the way', t => {
  const w = world(t);
  const rows = [
    ['a file another program holds open', answers('mv', 'fatal: renaming \'archives/old\' failed: Permission denied\n'), 'archives/old', /^git mv could not move archives\/old: Git said: fatal: renaming 'archives\/old' failed: Permission denied\.$/, AGAIN],
    ['a full disk', answers('mv', 'error: could not write index\nfatal: Unable to write new index file\n'), 'archives/old', /: Git said: error: could not write index; fatal: Unable to write new index file\.$/, AGAIN],
    ['a file with the words of another reason in its name', answers('mv', 'fatal: renaming \'archives/source directory is empty\' failed: Permission denied\n'), 'archives/old', /Permission denied\.$/, AGAIN],
    ['no reason', answers('mv', ''), 'archives/old', /^git mv could not move archives\/old: Git gave no reason \(exit code 128\)\.$/, AGAIN],
    ['a file Git does not track', null, 'archives/new.md', /^archives\/new\.md is not in the store, so there is nothing to move there\.$/, 'commit it with save first, then move it.'],
    ['a folder with nothing Git tracks', null, 'archives/fresh', /^archives\/fresh is not in the store, so there is nothing to move there\.$/, 'commit it with save first, then move it.'],
  ];
  w.write('archives/new.md', 'new\n');
  w.write('archives/fresh/a.md', 'a\n');
  for (const [label, answer, from, said, next] of rows) {
    w.hooks.onCall = answer;
    const run = move(w, from, 'archives/target');
    w.hooks.onCall = null;
    stopped(run, said, label);
    assert.equal(run.result.next, next, label);
    assert.ok(fs.existsSync(path.join(w.dir, from)), label);
  }
  done(move(w, 'archives/old', 'archives/target'), 'the same move lands');
  // The step the line names works: saved first, the file moves.
  done(save(w, 'archives/new.md'), 'saved first');
  done(move(w, 'archives/new.md', 'archives/moved.md'), 'then moved');
  assert.ok(w.remoteHas('archives/moved.md'));
  settled(w);
});

test('a local file in the way of the store\'s newer copy is named, and the command lands once it is moved aside', t => {
  const w = world(t);
  git(w.other, 'fetch', '--quiet', 'origin');
  git(w.other, 'merge', '--quiet', '--ff-only', 'origin/main');
  commitIn(w.other, 'archives/taken.md', 'theirs\n', 'taken');
  git(w.other, 'push', '--quiet', 'origin', 'main');
  w.write('archives/taken.md', 'mine\n');
  for (const [label, act] of [['sync', () => w.act(['sync'])], ['move', () => move(w, 'archives/old', 'archives/older')]]) {
    const run = act();
    stopped(run, /^the store checkout could not fast-forward to the remote: Git said: error: .*would be overwritten by merge: archives\/taken\.md.*\.$/, label);
    assert.match(run.result.next, /^move any local files that Git says are in the way aside/, label);
    assert.equal(fs.readFileSync(path.join(w.dir, 'archives', 'taken.md'), 'utf8'), 'mine\n', label);
  }
  fs.renameSync(path.join(w.dir, 'archives', 'taken.md'), path.join(w.base, 'aside.md'));
  done(move(w, 'archives/old', 'archives/older'), 'once it is out of the way');
  settled(w);
});

test('BREAKS: Git\'s words are shown without a secret, an address or the checkout\'s own path', () => {
  const said = (err, hidden) => gitSaid(err, hidden, 3);
  const HIDDEN = [['C:\\work\\store', '<checkout>']];
  // Built here, so that this file holds no password line of its own.
  const word = ['correct', 'horse'].join('-');
  const rows = [
    ['a key the scan knows', `fatal: bad line 'x ${PLANTED}'\n`, PLANTED],
    ['a password under its name', `error: helper said ${'pass'}word=${word}\nfatal: failed\n`, word],
    ['a password in the second reason only', `error: one\nerror: ${'to'}ken: ${word}\nfatal: three\n`, word],
    ['a sign-in inside an address', `fatal: unable to access 'https://me:${word}@example.test/x'\n`, word],
    ['a mail address', 'fatal: unable to auto-detect email address (got \'someone@desk.example\')\n', 'someone@'],
    ['a mail address with no full host', 'fatal: unable to auto-detect email address (got \'someone@desk.(none)\')\n', 'someone@'],
    ['the signer\'s mail address', 'error: gpg failed to sign the data:\ngpg: skipped "A Person <someone@desk.example>": No secret key\nfatal: failed to write commit object\n', 'someone@'],
    ['the checkout\'s own path', 'fatal: C:/work/store/a is broken\n', 'C:/work'],
    // Any address, whatever its letters and digits are and wherever Git puts it.
    ...['someone@24mail.example', 'someone@192.0.2.7', 'someone@[192.0.2.7]', 'someone@p\u00f6st.example', 'someone@\u4f8b\u3048.example', 's\u00f6meone@desk.example', 'some.one+tag@24mail.example', 'someone@laptop', 'someone%40desk.example',
      'some_one@xn--pst-sna.example', '"some one"@desk.example', 'someone@2x.example', 'someone@18.2.example', 'mailto:someone@24mail.example', 'SOMEONE@24MAIL.EXAMPLE', 'someone@24mail.example:22']
      .flatMap(address => [`fatal: no name was given (got '${address}')\n`, `error: gpg failed:\ngpg: skipped "A Person <${address}>": No secret key\nfatal: failed\n`, `fatal: ${address}: Permission denied (publickey).\n`]
        .map(err => ['an address', err, /some|s\u00f6me/i])),
    // At the end of a path, with a host that starts as a size or a version does.
    ...['someone@163.example', 'someone@1.example', 'someone@v1.example', 'someone@2x.example', 'someone@4x.example', 'someone@1.2.example', 'someone@v1.2.3.example', 'someone@163.test', 'someone@2x.invalid', 'someone@v2.example.com', 'someone@163.example,', 'someone@1.2.3.example.',
      // An ending that mail hosts have too: nothing tells such a file from an address, so it is hidden.
      'someone@2x.md', 'someone@2x.zip', 'someone@3x.zip', 'someone@18.2.0.md', 'someone@1.2.zip', 'SOMEONE@2X.ZIP', 'someone@2x.zip,']
      .flatMap(address => [`fatal: evidence/mail/${address}: broken\n`, `error: open("evidence/mail/${address}"): Permission denied\n`, `fatal: could not open 'evidence\\mail/${address}' for reading\n`].map(err => ['an address at the end of a path', err, /some/i])),
  ];
  for (const [label, err, hidden] of rows) assert.equal(said(err, HIDDEN).search(hidden), -1, `${label}: ${said(err, HIDDEN)}`);
  // What is no secret stays: the reason itself, a file name with an @ in it, and each reason once.
  assert.equal(said('fatal: renaming \'archives/@scope/logo@2x.png\' failed: Permission denied\n'), 'fatal: renaming \'archives/@scope/logo@2x.png\' failed: Permission denied');
  for (const kept of ['a/logo@2x.png', 'a/@scope/x.md', '@scope/x.md', 'a/react@18.2.0.json', 'a/node@18/out.md', 'a/logo@2x/out.zip', 'a/icon@3x.webp', 'a/icon@4x.json', 'a/tool@v1.2/x.json', 'a/notes@3/x.txt', 'HEAD@{1}', 'main@{upstream}', '@{u}', 'a @ b']) assert.equal(said(`fatal: '${kept}' is broken\n`), `fatal: '${kept}' is broken`);
  // A long path loses its middle, never the cause, which Git gives in front of it or behind it.
  const long = `archives/${'a-long-name/'.repeat(30)}x.md`;
  const causes = [
    [`error: open("${long}"): Filename too long\n`, /^error: open\("archives.* \.\.\. .*x\.md"\): Filename too long$/],
    [`fatal: renaming '${long}' failed: Permission denied\n`, /: Permission denied$|failed: Permission denied$/],
    [`fatal: could not rename '${long}' to '${long}': Filename too long\n`, /^fatal: could not rename .*: Filename too long$/],
    [`fatal: destination exists, source=${long}, destination=${long}\n`, /^fatal: destination exists, source=/],
    [`error: The following untracked working tree files would be overwritten by merge:\n\t${long}\n\t${long}\nAborting\n`, /^error: The following untracked working tree files would be overwritten by merge: archives/],
    [`error: open("${long}"): Filename too long\nerror: unable to index file '${long}'\nfatal: adding files failed\n`, /: Filename too long; error: unable to index file .*; fatal: adding files failed$/],
  ];
  for (const [err, cause] of causes) { assert.match(said(err), cause); for (const reason of said(err).split('; ')) assert.ok(reason.length <= 205, reason); }
  assert.equal(said(`fatal: ${'x'.repeat(193)}\n`), `fatal: ${'x'.repeat(193)}`, 'a reason that just fits is whole');
  assert.ok(!said(`fatal: ${long} ${PLANTED} ${long}\n`).includes(PLANTED.slice(0, 8)), 'the scan reads the whole line');
  assert.equal(said('error: a:\nerror: a:\nhint: words\nfatal: b.\n'), 'error: a; fatal: b');
  assert.equal(said('error: 1\nerror: 2\nerror: 3\nfatal: 4\n'), 'error: 1; error: 3; fatal: 4', 'the first is the cause of the others');
  assert.equal(gitSaid('error: 1\nfatal: 2\n'), 'fatal: 2');
  assert.equal(said('error: in the way:\n\ta.md\n\tb c.md\nPlease move them.\nAborting\n'), 'error: in the way: a.md, b c.md');
  assert.ok(!said(`error: in the way:\n\ta.md\n\t${PLANTED}.md\nAborting\n`).includes(PLANTED));
});

// A folder Git cannot open: on Windows its path is too long for Git, elsewhere this account may not read it.
function shutFolder(w, folder) {
  if (process.platform === 'win32') {
    const deep = [folder, ...Array(9).fill('long-folder-name-for-a-report')].join('/');
    w.write(`${deep}/out.md`, 'deep\n');
    return { file: `${deep}/out.md`, open: () => git(w.dir, 'config', 'core.longpaths', 'true') };
  }
  w.write(`${folder}/out.md`, 'deep\n');
  fs.chmodSync(path.join(w.dir, folder), 0);
  return { file: `${folder}/out.md`, open: () => fs.chmodSync(path.join(w.dir, folder), 0o755) };
}

test('a folder Git cannot open stops the save and is named, and the save lands once Git can open it', t => {
  const w = world(t);
  const tip = w.remoteTip();
  w.write('archives/job/REPORT.md', 'report\n');
  const shut = shutFolder(w, 'archives/job/deep');
  t.after(() => { if (fs.existsSync(w.dir)) shut.open(); });
  for (const label of ['first', 'again']) {
    const run = save(w, 'archives/job');
    stopped(run, /^Git could not open a folder under the named paths, so what is in it would not be saved: archives\/job\/deep[^ ]* \([^)]+\)\. Nothing was saved\.$/, label);
    assert.match(run.result.next, /shorter folder names, or set core\.longpaths to true/, label);
  }
  assert.equal(w.remoteTip(), tip);
  assert.equal(git(w.dir, 'diff', '--cached', '--name-only'), '', 'nothing is left staged');
  // Beside it, and not under a named path, it is nobody's file.
  w.write('archives/other/a.md', 'a\n');
  done(save(w, 'archives/other'), 'a save of another folder');
  shut.open();
  done(save(w, 'archives/job'), 'once it can be opened');
  assert.ok(w.remoteHas(shut.file) && w.remoteHas('archives/job/REPORT.md'));
});

test('BREAKS: a folder Git could not open is never taken for an empty one', t => {
  const w = world(t);
  const tip = w.remoteTip();
  w.write('archives/job/REPORT.md', 'report\n');
  const listed = (err, status = 0, stdout = '') => args => (args[0] === 'ls-files' && args.includes('--others') && !args.includes('--ignored') ? { status, stdout, stderr: err } : undefined);
  const rows = [
    ['one folder', 'warning: could not open directory \'archives/job/x/\': Permission denied\n', /: archives\/job\/x \(Permission denied\)\. Nothing was saved\.$/],
    ['a second one behind it', 'warning: could not open directory \'archives/job/x/\': Permission denied\nwarning: could not open directory \'archives/job/it\'s/\': Filename too long\n', /: archives\/job\/x \(Permission denied\), archives\/job\/it's \(Filename too long\)\. Nothing was saved\.$/],
    ['a name over two lines', 'warning: could not open directory \'archives/job/a\nb/\': Permission denied\n', /^Git could not open a folder under the named paths/],
    ['more than ten', Array.from({ length: 12 }, (_, n) => `warning: could not open directory 'archives/job/${n}/': Permission denied\n`).join(''), /archives\/job\/9 \(Permission denied\) and 2 more\. Nothing was saved\.$/],
    ['the list itself failed', 'fatal: index file corrupt\n', /^the files under the named paths could not be listed: Git said: fatal: index file corrupt\. Nothing was saved\.$/, 128],
  ];
  for (const [label, err, said, status] of rows) {
    w.hooks.onCall = listed(err, status);
    stopped(save(w, 'archives/job'), said, label);
    w.hooks.onCall = null;
  }
  assert.equal(w.remoteTip(), tip);
  assert.deepEqual(pushes(w.calls), []);
  // Another warning is no reason to stop.
  w.hooks.onCall = listed('warning: something else\n', 0, 'archives/job/REPORT.md\0');
  done(save(w, 'archives/job'), 'another warning');
  w.hooks.onCall = null;
  settled(w);
});
