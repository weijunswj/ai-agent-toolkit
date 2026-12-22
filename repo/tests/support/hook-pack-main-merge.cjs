'use strict';

// The hook pack's landings (toolkit-hook-pack.cjs #landingFixture) where #2 moved past its G2 PASS only by a
// merge of main, or by one commit on its own changelog note (NOTES, at the end). For a merge, each case gives every file's lines at the merge base, the reviewed head, main and the merge.
// In these the PASS does not carry, and a review of the fix is owed:
// - moved_guard_fix: main adds a guard, changes the call after it and drops the next line, and the hand fix
//   puts the effect #2 inserts before that guard (PR 2101 G2 M2, probe E);
// - moved_guard_swap: main swaps a line for a guard, and the effect #2 adds goes just before it (PR 2142 G2 L1);
// - moved_guard_removed: main removes the guard above the effect #2 adds (the same finding).
// In these it carries:
// - moved_large_patch: main alone changed a large file, which GitHub lists with no patch (LEFT_OUT);
// - moved_long_file: both sides changed a file as long as programme.cjs from end to end, and the fix keeps both.

const BASE = '9'.repeat(40);
const MAIN = 'c'.repeat(40);
const FILE = 'src/change.js';
const GUARD = 'if (!ok) return;';
const COUNT = 2600;
const numbered = changes => Array.from({ length: COUNT }, (_, index) => `step(${index + 1}, ${changes[index + 1] || 'before'});`);
const [reviewedEdits, mainEdits] = [{ 5: 'reviewed', 2300: 'reviewed' }, { 2301: 'main', 2590: 'main' }];
const CASES = {
  moved_guard_fix: { [FILE]: [['prepare();', 'doThing();', 'log();', 'done();'], ['prepare();', 'sendEmail();', 'doThing();', 'log();', 'done();'], ['prepare();', GUARD, 'doThing(ctx);', 'done();'], ['prepare();', 'sendEmail();', GUARD, 'doThing(ctx);', 'done();']] },
  moved_guard_swap: { [FILE]: [['prepare();', 'log();', 'done();'], ['prepare();', 'sendEmail();', 'log();', 'done();'], ['prepare();', GUARD, 'done();'], ['prepare();', 'sendEmail();', GUARD, 'done();']] },
  moved_guard_removed: { [FILE]: [['prepare();', GUARD, 'done();'], ['prepare();', GUARD, 'sendEmail();', 'done();'], ['prepare();', 'done();'], ['prepare();', 'sendEmail();', 'done();']] },
  moved_large_patch: { [FILE]: [['one();', 'two();'], ['one(1);', 'two();'], ['one();', 'two();'], ['one(1);', 'two();']], 'data/timings.json': [['a 1'], ['a 1'], ['a 2'], ['a 2']] },
  moved_long_file: { [FILE]: [numbered({}), numbered(reviewedEdits), numbered(mainEdits), numbered({ ...reviewedEdits, ...mainEdits })] },
};
const LEFT_OUT = { 'data/timings.json': 1914 };

// A patch from one text to another, without context lines: one hunk a changed line where both are as long,
// else the one run that differs.
function patch(from, to) {
  if (from.length === to.length) return from.flatMap((line, index) => (line === to[index] ? [] : [`@@ -${index + 1} +${index + 1} @@`, `-${line}`, `+${to[index]}`])).join('\n');
  let head = 0, tail = 0;
  while (from[head] === to[head]) head += 1;
  while (tail < Math.min(from.length, to.length) - head && from.at(-1 - tail) === to.at(-1 - tail)) tail += 1;
  const [removed, added] = [from, to].map(lines => lines.slice(head, lines.length - tail));
  const side = lines => `${lines.length ? head + 1 : head},${lines.length}`;
  return [`@@ -${side(removed)} +${side(added)} @@`, ...removed.map(line => `-${line}`), ...added.map(line => `+${line}`)].join('\n');
}

// A text's git blob id, as GitHub gives each changed file's `sha` (the text as the contents answers below send it).
const blob = lines => {
  const bytes = Buffer.from(`${lines.join('\n')}\n`);
  return require('node:crypto').createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
};

// `answers`: the landing fixture's fake GitHub answers for `repository`. For a landing above, the commits from
// `reviewed` to `head` are that merge, with each comparison and text the carry reader asks for; otherwise the
// answers come back unchanged.
function withMainMerge(landing, repository, { reviewed, head }, answers) {
  if (NOTES[landing]) return withNoteEdit(NOTES[landing], repository, { reviewed, head }, answers);
  const files = CASES[landing];
  if (!files) return answers;
  const order = [BASE, reviewed, MAIN, head];
  const changed = (from, to) => Object.entries(files).map(([filename, texts]) => [filename, texts[order.indexOf(from)], texts[order.indexOf(to)]])
    .filter(([, a, b]) => a.join('\n') !== b.join('\n'))
    .map(([filename, a, b]) => ({ filename, status: 'modified', sha: blob(b), ...(LEFT_OUT[filename] ? { changes: LEFT_OUT[filename] } : { changes: patch(a, b).split('\n').filter(line => !line.startsWith('@@')).length, patch: patch(a, b) }) }));
  const compare = (from, to, since, rest = { status: 'diverged', total_commits: 1, commits: [] }) => ({ [`repos/${repository}/compare/${from}...${to}`]: { ...rest, merge_base_commit: { sha: since }, files: changed(since, to) } });
  const merge = { status: 'ahead', total_commits: 2, commits: [{ sha: MAIN, parents: [{ sha: BASE }] }, { sha: head, parents: [{ sha: reviewed }, { sha: MAIN }] }] };
  return {
    ...answers,
    [`repos/${repository}`]: { default_branch: 'main' },
    [`repos/${repository}/compare/${MAIN}...main?per_page=1`]: { status: 'identical' },
    ...compare(reviewed, head, reviewed, merge), ...compare(MAIN, head, MAIN, merge),
    ...compare(MAIN, reviewed, BASE), ...compare(reviewed, MAIN, BASE),
    ...Object.fromEntries(Object.entries(files).flatMap(([file, texts]) => texts.map((lines, index) => [`repos/${repository}/contents/${file}?ref=${order[index]}`, { encoding: 'base64', content: Buffer.from(`${lines.join('\n')}\n`).toString('base64') }]))),
  };
}

// One commit on #2's own changelog note, as [the note at the reviewed head, the note at the head]:
// - moved_note_wording: only a bullet's words change (PR 2203 at 4d0cc74), so the PASS carries;
// - moved_note_heading: its heading changes too, which moves the release level, so a review is owed.
const NOTE = 'repo/docs/changelog.d/fixture-change.md';
const NOTES = {
  moved_note_wording: [['### Fixed', '', '- **A fix:** it writes the file once.'], ['### Fixed', '', '- **A fix:** it writes the file only once every check passes.']],
  moved_note_heading: [['### Fixed', '', '- **A fix:** it writes the file once.'], ['### Added', '', '- **A fix:** it writes the file only once every check passes.']],
};
function withNoteEdit([before, after], repository, { reviewed, head }, answers) {
  const text = lines => ({ encoding: 'base64', content: Buffer.from(`${lines.join('\n')}\n`).toString('base64') });
  return {
    ...answers,
    [`repos/${repository}`]: { default_branch: 'main' },
    [`repos/${repository}/commits/${head}`]: { sha: head, files: [{ filename: NOTE, status: 'modified', sha: blob(after), patch: patch(before, after) }] },
    [`repos/${repository}/compare/main...${head}`]: { status: 'ahead', total_commits: 2, commits: [], files: [{ filename: FILE, status: 'modified', patch: patch(['one();'], ['two();']) }, { filename: NOTE, status: 'added', sha: blob(after), patch: patch([], after) }] },
    [`repos/${repository}/contents/${NOTE}?ref=${reviewed}`]: text(before),
    [`repos/${repository}/contents/${NOTE}?ref=${head}`]: text(after),
    // #2 added the note, at the reviewed head, and no other pull request holds that commit.
    [`repos/${repository}/commits?sha=${head}&path=${encodeURIComponent(NOTE)}&per_page=100`]: [{ sha: head }, { sha: reviewed }],
    [`repos/${repository}/commits/${reviewed}/pulls?per_page=100`]: [{ number: 2, state: 'open', head: { sha: head } }],
  };
}

module.exports = Object.freeze({ withMainMerge });
