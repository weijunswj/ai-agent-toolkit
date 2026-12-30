'use strict';

// What a pull request owes the hook pack, second part: which branches are merge trains.
// The first part is toolkit-hook-pack-changes.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const {
  BASE, CHANGELOG, FIX, HOOK, NOTES, READER, VERSION, WORDS, at, base, commit, git, json, root, run, tip, words,
} = require('./support/hook-pack-small-repo.cjs');

// A branch is a train only where it holds nothing but its members and what the train tool makes, whatever its commits call
// themselves. The break list of that answer: each thing it lets go, met by one that only looks like it.
test('red-first: a branch with work of its own is asked, whatever train its description lists', async t => {
  const checkout = (name, from) => git('checkout', '-q', '-f', '-B', name, from);
  const table = (members, tail = '') => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${members.map(([pr, head]) => `| #${pr} | \`${head}\` | RISKY | x |\n`).join('')}${tail}`;
  const merge = (head, message, edit) => {
    git('merge', '-q', '--no-ff', '--no-commit', head);
    if (edit) { fs.mkdirSync(path.dirname(at(edit[0])), { recursive: true }); fs.writeFileSync(at(edit[0]), edit[1]); git('add', '-f', edit[0]); }
    git('commit', '-q', '--allow-empty', '-m', message);
    return tip();
  };
  const board = ([pr, head], edit) => merge(head, `Merge train: board #${pr} at ${head.slice(0, 12)}`, edit);
  const member = (pr, files) => { checkout(`member-${pr}`, base); return [pr, commit(files, `member ${pr}`)]; };
  const five = member(5, { [WORDS]: words(['alpha', 'beta']), [NOTES]: FIX });
  const six = member(6, { 'repo/scripts/small-six.cjs': "'use strict';\n", 'repo/scripts/small-list.cjs': words([]) });
  const bumped = { [VERSION]: json({ version: '1.0.1' }), '.claude-plugin/plugin.json': json({ name: 'small', version: '1.0.1' }), [CHANGELOG]: `# Changelog\n\n## 1.0.1\n\n${FIX}\n${BASE[CHANGELOG].slice('# Changelog\n\n'.length)}`, [NOTES]: null };
  const bump = more => commit({ ...bumped, ...more }, 'Merge train: bump patch for #5');
  checkout('later', base);
  const later = commit({ 'repo/docs/later.md': 'x\n' }, 'main moves on');
  checkout('train', base);
  const boards = [five, six].map(one => board(one));
  const open = boards[1];
  const more = `${BASE[READER]}// by hand\n`;
  let six2, tail;
  // A commit of `files` over the tree of `from`, made without a checkout: Windows can write no file with a quote
  // or a tab in its name. `as` gives a file another mode in place of a text: a link, a script that may run, a submodule.
  const as = (mode, rel = READER) => ({ entry: `${mode} ${rel === '' ? base : git('rev-parse', `${base}:${rel}`)}` });
  const unseen = (files, parents, message, from = parents[0]) => {
    const index = (args, input) => {
      const ran = spawnSync('git', ['-C', root, '-c', 'core.protectNTFS=false', ...args], { encoding: 'utf8', input, windowsHide: true, env: { ...process.env, GIT_INDEX_FILE: at('.git/unseen') } });
      assert.equal(ran.status, 0, ran.stderr);
      return ran.stdout.trim();
    };
    index(['read-tree', from]);
    index(['update-index', '-z', '--index-info'], Object.entries(files).map(([rel, text]) => (text === null ? `0 ${'0'.repeat(40)}\t${rel}\0`
      : `${text.entry || `100644 ${index(['hash-object', '-w', '--stdin'], text)}`}\t${rel}\0`)).join(''));
    const id = git('commit-tree', index(['write-tree']), ...parents.flatMap(parent => ['-p', parent]), '-m', message);
    git('update-ref', 'HEAD', id);
    return id;
  };
  const odd = ['gr\u00f6sse', 'a"b', 'a\tb', 'a b'].map(name => `repo/docs/changelog.d/${name}.md`);
  const every = value => Object.fromEntries(odd.map(rel => [rel, value]));
  const noted = [9, unseen(every(FIX), [base], 'member 9')];
  // A train of #5 and of a member whose notes have those names, then its bump, which folds them all, with `more` in it.
  const oddBump = more => {
    const boarded = unseen(every(FIX), [boards[0], noted[1]], `Merge train: board #9 at ${noted[1].slice(0, 12)}`);
    checkout('stamped', boards[0]);
    const stamped = commit({ ...bumped });
    git('symbolic-ref', 'HEAD', 'refs/heads/train');
    unseen({ ...every(null), ...more }, [boarded], 'Merge train: bump patch for #5, #9', stamped);
  };
  const nine = { listed: [five, noted], start: boards[0] };
  const lost = (make, part = `:${READER}`) => {
    const id = make();
    const object = git('rev-parse', `${id}${part}`);
    commit({ [READER]: more });
    const file = at(`.git/objects/${object.slice(0, 2)}/${object.slice(2)}`);
    fs.chmodSync(file, 0o666);
    fs.rmSync(file);
  };
  for (const [why, make, answer, { listed = [five, six], from = base, start = open } = {}] of [
    // What the train tool makes.
    ['its boardings alone', () => {}, 'train'],
    ['its version bump', () => bump(), 'train'],
    ['a bump taken back', () => { bump(); git('revert', '--no-edit', 'HEAD'); }, 'train'],
    ['a member that left', () => git('revert', '--no-edit', '-m', '1', boards[1]), 'train', { listed: [five] }],
    ['a member that left once main was caught up', () => { merge(later, 'Merge train: catch up with main'); git('revert', '--no-edit', '-m', '1', boards[1]); bump(); }, 'train', { listed: [five], from: later }],
    ['a member that left and had made a link of a file', () => {
      const linked = unseen({ [HOOK]: as('120000') }, [base], 'member 9');
      git('checkout', '-q', '-f', '-B', 'train', boards[0]);
      const boarded = unseen({ [HOOK]: as('120000') }, [boards[0], linked], `Merge train: board #9 at ${linked.slice(0, 12)}`);
      unseen({}, [boarded], 'Revert "Merge train: board #9"', boards[0]);
    }, 'train', { listed: [five] }],
    ['a member that boarded again with more', () => { checkout('member-6', six[1]); six2 = [6, commit({ 'repo/scripts/small-six.cjs': '// more\n' }, 'more')]; checkout('train', open); board(six2); }, 'train', { listed: () => [five, six2] }],
    ['a file the train rebuilds', () => board(six, ['README.md', 'rebuilt\n']), 'train', { start: boards[0] }],
    ['the merge that GitHub builds for CI', () => { checkout('ci', later); merge(open, 'Merge it'); }, 'train', { from: later }],
    ['an empty commit', () => commit({}, 'run CI again'), 'train'],
    ['a bump that folds notes with a letter beyond ASCII, a quote, a tab and a space in their names', () => oddBump(), 'train', nine],
    // A commit of its own: plain, behind a bump, under the words of one, before the boardings, brought in by a merge, and one
    // whose files cannot be read.
    ['a fix on top of an open train', () => commit({ [READER]: more }), /commit [0-9a-f]{7} is no member's/],
    ['a fix behind the bump', () => { bump(); commit({ [READER]: more }); }, /is no member's/],
    ['a fix called a bump', () => commit({ [READER]: more }, 'Merge train: bump patch for #5'), /is no member's/],
    ['a fix called a boarding', () => commit({ [READER]: more }, `Merge train: board #7 at ${five[1].slice(0, 12)}`), /is no member's/],
    ['a fix before the boardings', () => { commit({ [READER]: more }); board(five); board(six); }, /is no member's/, { start: base }],
    ['a branch merged by hand', () => { const [, head] = member(8, { [READER]: more }); checkout('train', open); merge(head, 'Merge branch x'); }, /is no member's/],
    ['a commit whose files cannot be read', () => lost(() => commit({ [READER]: `${BASE[READER]}// lost\n` }, 'Merge train: bump patch for #5')), /commit [0-9a-f]{7} could not be read/],
    ['a fix behind an empty commit', () => { commit({}); commit({ [READER]: more }); }, /is no member's/],
    ['a commit whose files cannot be read behind an empty one', () => { commit({}); lost(() => commit({ [READER]: `${BASE[READER]}// lost again\n` })); }, /could not be read/],
    // One that changes no line: a script that may run now, the same behind an empty commit, and a submodule.
    ['a commit that only changes the mode of a script', () => unseen({ [READER]: as('100755') }, [open], 'run CI again'), /is no member's/],
    ['the same behind an empty commit', () => unseen({ [READER]: as('100755') }, [commit({})], 'run CI again'), /is no member's/],
    ['a commit that only adds a submodule', () => unseen({ 'repo/more': as('160000', '') }, [open], 'run CI again'), /is no member's/],
    // A bump with more in it: a file, a line in a stamped file, a new script, and a note that is only changed.
    ['a bump with a fix in it', () => bump({ [READER]: more }), /is no member's/],
    ['a bump with one more line', () => bump({ [VERSION]: json({ version: '1.0.1', more: true }) }), /is no member's/],
    ['a bump with a new file', () => bump({ 'repo/scripts/small-new.cjs': '\n' }), /is no member's/],
    ['a bump that changes a note', () => bump({ [NOTES]: `${FIX}- **More:** x.\n` }), /is no member's/],
    // The same behind names that git writes in quotes: one note only changed, a fix beside them, a fix behind a line that
    // reads like the next file's header, and a note that becomes a link.
    ['a bump that only changes a note with such a name', () => oddBump({ [odd[0]]: `${FIX}- **More:** x.\n` }), /is no member's/, nine],
    ['a bump with a fix beside such notes', () => oddBump({ 'repo/scripts/gr\u00f6sse.cjs': '\n' }), /is no member's/, nine],
    ['a bump with a fix behind a line like a file header', () => bump({ [VERSION]: `{\n  "version": "1.0.1"\rdiff --git a/${CHANGELOG} b/${CHANGELOG}\n  , "fix": true\n}\n` }), /is no member's/],
    ['a bump that makes a link of a note', () => { const id = bump(); unseen({ [NOTES]: as('120000') }, [open], 'Merge train: bump patch for #5', id); }, /is no member's/],
    // A merge that changes a file by itself: a boarding, one beside a rebuilt file, a catch-up, and the second of two.
    ['a boarding with a fix in it', () => board(six, [READER, more]), /a merge in it changes repo\/scripts\/small-reader\.cjs by itself/, { start: boards[0] }],
    ['a boarding with a new file', () => board(six, ['repo/scripts/README.md', 'x\n']), /changes repo\/scripts\/README\.md by itself/, { start: boards[0] }],
    ['a boarding whose files cannot be read', () => lost(() => board(six, [READER, `${BASE[READER]}// lost too\n`]), '^{tree}'), /its history could not be read/, { start: boards[0] }],
    ['a boarding with a file whose name only starts like a rebuilt one', () => unseen({ 'README.md ': 'x\n' }, [boards[0], six[1]], `Merge train: board #6 at ${six[1].slice(0, 12)}`, open), /a merge in it changes README\.md {2}by itself/, { start: boards[0] }],
    ['a boarding with one whose name only ends like it', () => unseen({ ' README.md': 'x\n' }, [boards[0], six[1]], `Merge train: board #6 at ${six[1].slice(0, 12)}`, open), /a merge in it changes {2}README\.md by itself/, { start: boards[0] }],
    ['a boarding with such a file beside the rebuilt one', () => unseen({ 'README.md': 'rebuilt\n', 'README.md ': 'x\n' }, [boards[0], six[1]], `Merge train: board #6 at ${six[1].slice(0, 12)}`, open), /a merge in it changes README\.md {2}by itself/, { start: boards[0] }],
    ['a catch-up with a fix in it', () => merge(later, 'Merge train: catch up with main', [READER, more]), /changes repo\/scripts\/small-reader\.cjs by itself/, { from: later }],
    ['a fix in the first of two merges', () => { board(six, [READER, more]); merge(later, 'Merge train: catch up with main'); }, /by itself/, { start: boards[0], from: later }],
    // A boarding the description does not list: one more, one in a member's place, and one beside a member that left.
    ['a boarding that is not listed', () => { const seven = member(7, { [READER]: more }); checkout('train', open); board(seven); }, /it does not list #7, which this branch boards/],
    ['a boarding listed only as one that never boarded', () => { const seven = member(7, { [READER]: more }); checkout('train', open); board(seven); tail = `\n### Ejected\n\n| #7 | \`${seven[1]}\` | RISKY | x |\n`; }, /it does not list #7, which/],
    ['a member listed at another head', () => { const again = member(6, { [READER]: more }); checkout('train', open); board(again); }, /it does not list #6, which/],
    ['a boarding that is not listed beside a member that left', () => { const seven = member(7, { [READER]: more }); checkout('train', open); git('revert', '--no-edit', '-m', '1', boards[1]); board(seven); }, /it does not list #7, which/, { listed: [five] }],
    // A member taken out with more: a file, a part only, a commit inside it, and one put back.
    ['a member that left with a fix', () => { git('revert', '--no-commit', '-m', '1', boards[1]); commit({ [READER]: more }, 'Revert "Merge train: board #6"'); }, /is no member's/, { listed: [five] }],
    ['a part of a member taken out', () => commit({ 'repo/scripts/small-six.cjs': null }, 'Revert "Merge train: board #6"'), /is no member's/],
    ['a member put back by hand', () => { git('revert', '--no-edit', '-m', '1', boards[0]); git('revert', '--no-edit', 'HEAD'); }, /is no member's/],
    ['a member of main taken out', () => { merge(later, 'Merge train: catch up with main'); commit({ 'repo/docs/later.md': null }, 'Revert "main moves on"'); }, /is no member's/, { from: later }],
  ]) await t.test(why, async () => {
    checkout('train', start);
    tail = '';
    make();
    const { code, text } = await run('check-expectations', table(typeof listed === 'function' ? listed() : listed, tail), from);
    if (answer === 'train') { assert.equal(code, 0, text); assert.match(text, /A merge train: each member answered/); return; }
    assert.match(text, new RegExp(`The description lists a merge train, but [^\\n]*${answer.source}[^\\n]*, so this is asked like any other pull request\\.`), text);
    assert.doesNotMatch(text, /A merge train: each member/);
    assert.equal(code, 1, text);
    assert.match(text, /NO PROOF repo\/scripts\/small-(?:words|reader)\.cjs/);
  });
  checkout('train', open);
  commit({ [READER]: more });
  assert.match((await run('check-new-rows', table([five, six]))).text, /asked like any other pull request\.\nHook pack: no new row to run/, 'the other command asks the same');
});
