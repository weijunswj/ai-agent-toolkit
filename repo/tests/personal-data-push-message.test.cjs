'use strict';

// The message of a commit in the same command as the push: it counts as read only where its text stands in the line, in a
// here-document, in a file of the commit's own folder that no earlier step may have changed, or where git keeps it for
// `--no-edit`. Everything else is
// refused with the way through, so no message goes out unread and untold.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { attributionDecision, outgoingChanges } = require('../scripts/toolkit-attribution-guard.cjs');
const { checkOutgoing } = require('../scripts/toolkit-push-check.cjs');
const { HOOK_MARKER } = require('../../skills/secure-ci-cd/scripts/install-personal-data-guard.cjs');
const { EMAIL, commit, dir, git, refusal, repository, write } = require('./support/personal-data-push-fixtures.cjs');

const READ = /not committed yet: commit message:\d+: an email address \(PDG-EMAIL\)/;
const UNREAD = /\(personal data: the message of the commit in this command could not be read before it runs, because [^;]+; nothing of the command has run yet, so run it as two: first the commit on its own, then the push\)/;
const ASKS = `Change\n\nAsk ${EMAIL}\n`;
const PUSH = 'git push origin feature';
const slashes = (folder) => folder.replace(/\\/g, '/');
const answers = (reason, expected, name) => (expected ? assert.match(reason, expected, name) : assert.equal(reason, '', name));

test('a message file is looked for in the folder the commit runs in, in each shell', () => {
  const repo = repository();
  const chat = path.join(dir, 'chat folder');
  const inside = path.basename(repo);
  for (const [name, here, there, expected] of [
    ['a clean file in the chat\'s folder, a caught one in the commit\'s', 'Change\n', ASKS, READ],
    ['a caught file in the chat\'s folder, a clean one in the commit\'s', ASKS, 'Change\n', null],
    ['a clean file in the chat\'s folder alone', 'Change\n', null, UNREAD],
    ['a clean file in the commit\'s folder alone', null, 'Change\n', null],
  ]) {
    for (const [folder, text] of [[chat, here], [repo, there]]) { fs.rmSync(path.join(folder, '.git', 'msg.txt'), { force: true }); write(folder, text === null ? { '.git/info/exclude': '' } : { '.git/msg.txt': text }); }
    const forms = [
      ['posix', `cd "${slashes(repo)}" && git commit --allow-empty -F .git/msg.txt && ${PUSH}`],
      ['posix', `cd "${slashes(dir)}" && cd ${inside} && git commit --allow-empty -F .git/msg.txt && ${PUSH}`],
      ['posix', `git -C "${slashes(repo)}" commit --allow-empty -F .git/msg.txt && git -C "${slashes(repo)}" push origin feature`],
      ['powershell', `cd '${repo}'; git commit --allow-empty -F .git/msg.txt; ${PUSH}`],
      ['powershell', `pushd '${dir}'; Set-Location ${inside}; git commit --allow-empty --file=.git/msg.txt; ${PUSH}`],
    ];
    for (const [shell, command] of forms.slice(0, here && there ? forms.length : 1)) answers(refusal(command, chat, { shell }), expected, `${name}: ${command}`);
  }
  // A folder inside the repository, and the same name above it.
  write(repo, { 'msg.txt': 'Change\n', 'sub/msg.txt': ASKS });
  commit(repo, { '.gitignore': 'msg.txt\nsub/\n' });
  assert.match(refusal(`cd sub && git commit --allow-empty -F msg.txt && ${PUSH}`, repo, { shell: 'posix' }), READ);
  assert.equal(refusal(`cd sub && git commit --allow-empty -F ../msg.txt && ${PUSH}`, repo, { shell: 'posix' }), '');
});

// What each commit of a line takes its message from: its texts and the names of its files, or why it is not read.
const messages = (command, folder, shell) => [...new Set(outgoingChanges(command, folder, { shell }).flatMap(({ preceding = [] }) => preceding.filter(({ sub }) => sub === 'commit')
  .map(({ message }) => JSON.stringify(typeof message === 'string' ? message : message.map(({ text, file, kept }) => text ?? (kept ? { kept } : path.relative(folder, file).replace(/\\/g, '/')))))))].map((entry) => JSON.parse(entry));
const document = (start, body = 'Clean.') => `${start}\n${body}\nEOF`;

test('a message counts as read only in the closed set of forms; in any other it does not', () => {
  const folder = path.join(dir, 'forms');
  const read = {
    posix: [
      ['git commit -m "One"', ['One']],
      ["git commit -am 'One' -m Two", ['One', 'Two']],
      ['git commit -q --allow-empty --message="One" -- a.md', ['One']],
      ['git commit -mOne --author "A <a@example.com>" --date now a.md', ['One']],
      ['git commit -m ""', ['']],
      ["git commit -m 'Costs $5'", ['Costs $5']],
      ['git -c user.name=A commit --amend -F msg.txt', ['msg.txt']],
      [`git add -A && git diff --cached --stat | tail -1 && git status --short && git commit -F msg.txt 2>&1 | tail -2`, ['msg.txt']],
      ['git checkout -b feature && git commit --file=msg.txt', ['msg.txt']],
      [document("git commit -F - <<'EOF'"), ['Clean.\n']],
      ['git add -A && git commit -a --amend --no-edit', [{ kept: 'HEAD' }]],
      ['git add -A && git commit --no-edit', [{ kept: 'MERGE_MSG' }]],
      [`git commit -m "$(${document("cat <<'EOF'", 'One\n\nTwo')}\n)"`, ['One\n\nTwo\n']],
      [document("cat > msg.txt <<'EOF'") + '\ngit add -A && git commit -F msg.txt', ['Clean.\n']],
      [`rm -f msg.txt; node make.js; ${document("cat <<'EOF' > ./msg.txt")}\ngit commit -F msg.txt`, ['Clean.\n']],
      [document("mkdir -p x; cat > x/msg.txt <<'EOF' && git commit -F x/msg.txt"), ['Clean.\n']],
    ],
    powershell: [
      ["git commit -m 'One'", ['One']],
      ['Set-Location sub; git commit -F msg.txt', ['sub/msg.txt']],
      ["Get-Content a.md | Select-Object -First 1; git commit -F './msg.txt'", ['msg.txt']],
      ...(process.platform === 'win32' ? [["git commit -F '.\\msg.txt'", ['msg.txt']]] : []),
    ],
  };
  const PUT = 'a program or a variable puts text in it when the command runs';
  const HANDED = 'another program or a file hands it over when the command runs';
  const WRITTEN = 'an earlier step of this command may write its file';
  const NOWHERE = 'it stands nowhere in the command';
  const OPTION = 'it has an option or a word Toolkit does not read';
  const CHANGED = 'an earlier step of this command may change the message git keeps';
  const PLACE = 'the name or the folder of its file is not certain';
  const unread = {
    posix: [
      // From another commit, a template, the editor, or git itself.
      [NOWHERE, ['git commit', 'git commit -a --allow-empty', 'git commit --amend', 'git commit --amend -- --no-edit']],
      [OPTION, ['git commit -C HEAD', 'git commit -c HEAD', 'git commit --reuse-message=HEAD', 'git commit --fixup=HEAD', 'git commit --squash HEAD -m One', 'git commit -t msg.txt', 'git commit -m One -e', 'git commit --no-edit --edit', 'git commit -sm One', 'git commit -m One --trailer a:b', 'git commit --mess=One', 'git commit "$A" -m One']],
      ['its option names no message', ['git commit -F']],
      // Put in when the line runs.
      [PUT, ['git commit -m "$(cat msg.txt)"', 'git commit -m "One $(date)"', 'M=One; git commit -m "$M"', 'M=$(cat msg.txt); git commit -m "$M"', 'git commit -m "$HOME"', 'git commit -m $M One', 'M=One; git commit -m "It\'s $M, isn\'t it"', 'git commit -m ~', `git commit -m "$(${document("cat <<'EOF' | tr a b")}\n)"`, `git commit -m "$(${document("cat <<'EOF'")}\ncat msg.txt)"`,
        `git commit -m "$(${document("cat <<'EOF'")}\ncat msg.txt\n${document("cat <<'EOF'")}\n)"`, `git commit -m "$(${document("cat msg.txt - <<'EOF'")}\n)"`]],
      // On standard input from somewhere else.
      [HANDED, ['git commit -F - < msg.txt', 'cat msg.txt | git commit -F -', 'echo One | git commit -F -', 'git commit -F -', document("git commit -F - <<'EOF' < msg.txt"), document("cat msg.txt | git commit -F - 3<<'EOF'"), `${document("cat <<'EOF'")}\ngit commit -F -`]],
      // A file whose name is not certain, or that an earlier step may have written, moved or removed.
      [PLACE, ['F=$(ls); git commit -F "$F"']],
      [WRITTEN, ['echo One > msg.txt && git commit -F msg.txt', 'printf One >> msg.txt; git commit -F msg.txt', 'cp a.txt msg.txt && git commit -F msg.txt', 'mv a.txt msg.txt && git commit -F msg.txt', 'rm msg.txt; git commit -F msg.txt', 'sed -i s/a/b/ msg.txt && git commit -F msg.txt',
        'echo One | tee msg.txt && git commit -F msg.txt', 'node make.js && git commit -F msg.txt', './make && git commit -F msg.txt', 'npm test && git commit -F msg.txt', 'X=$(node make.js); git commit -F msg.txt', 'git checkout main -- msg.txt && git commit -F msg.txt', 'git stash && git commit -F msg.txt',
        'git log --output=msg.txt && git commit -F msg.txt', 'git -C . reset --hard && git commit -F msg.txt',
        // A here-document that may not be what the file holds in the end, or is another command's.
        `${document("cat >> msg.txt <<'EOF'")}\ngit commit -F msg.txt`, `${document("test -f x && cat > msg.txt <<'EOF'")}\ngit commit -F msg.txt`, `${document("cat > msg.txt <<'EOF'")}\nnode make.js\ngit commit -F msg.txt`, `${document("cat a.txt - > msg.txt <<'EOF'")}\ngit commit -F msg.txt`, `${document("cat > other.txt <<'EOF'")}\ngit commit -F msg.txt`]],
      // What git keeps, after a step that may change it.
      [CHANGED, ['git commit -m One && git commit --amend --no-edit', 'git checkout main && git commit --amend --no-edit', 'git reset --soft HEAD~1; git commit --no-edit', 'echo One > .git/MERGE_MSG; git commit --no-edit', 'node make.js && git commit --no-edit']],
    ],
    powershell: [
      [PUT, ['$m = Get-Content msg.txt; git commit -m $m', 'git commit -m "$env:USERNAME"', "git commit -m 'a\"b'"]],
      [WRITTEN, ["'One' > msg.txt; git commit -F msg.txt", "'One' | Set-Content msg.txt; git commit -F msg.txt", 'Copy-Item a.txt msg.txt; git commit -F msg.txt']],
      [HANDED, ['Get-Content msg.txt | git commit -F -']],
    ],
  };
  for (const [shell, rows] of Object.entries(read)) for (const [line, expected] of rows) assert.deepEqual(messages(`${line}\n${PUSH}`, folder, shell), [expected], `${shell}: ${line}`);
  for (const [shell, groups] of Object.entries(unread)) for (const [why, lines] of groups) for (const line of lines) assert.equal(messages(`${line}\n${PUSH}`, folder, shell).at(-1), why, `${shell}: ${line}`);
  assert.deepEqual(messages(`cd "$D"; git commit -F msg.txt; git -C "${slashes(folder)}" push origin feature`, folder, 'posix'), [PLACE], 'a folder that is not certain');
  // Each commit is asked for itself: one that is read does not stand for one that is not.
  assert.deepEqual(messages(`git commit -m One && git commit -C HEAD && ${PUSH}`, folder, 'posix'), [['One'], OPTION]);
});

test('a message that is not read holds the push in each form an agent may use, and the two commands go', () => {
  const repo = repository();
  write(repo, { '.git/asks.txt': ASKS, '.git/plain.txt': 'Change\n' });
  for (const [steps, expected] of [
    ['git commit --allow-empty -F - < .git/asks.txt', UNREAD],
    ['cat .git/asks.txt | git commit --allow-empty -F -', UNREAD],
    ['git commit --allow-empty -m "$(cat .git/asks.txt)"', UNREAD],
    ['cp .git/asks.txt .git/plain.txt && git commit --allow-empty -F .git/plain.txt', UNREAD],
    ['git commit --allow-empty -C HEAD', UNREAD],
    ['git commit --allow-empty --fixup HEAD', UNREAD],
    ['git commit --allow-empty -m "Change" && git commit --allow-empty -C HEAD', UNREAD],
    [document("git commit --allow-empty -F - <<'EOF'", ASKS), READ],
    [document("git commit --allow-empty -F - <<'EOF'"), null],
    [`git commit --allow-empty -m "$(${document("cat <<'EOF'", ASKS)}\n)"`, READ],
    [`git commit --allow-empty -m "$(${document("cat <<'EOF'")}\n)"`, null],
    // The file the line writes is what counts, not what stood there before.
    [`${document("cat > .git/plain.txt <<'EOF'", ASKS)}\ngit commit --allow-empty -F .git/plain.txt`, READ],
    [`${document("cat > .git/asks.txt <<'EOF'")}\ngit commit --allow-empty -F .git/asks.txt`, null],
  ]) answers(refusal(`${steps}\n${PUSH}`, repo, { shell: 'posix' }), expected, steps);
  // What is not the commit's message does not count as one: a pull request's own text, a commit in another repository.
  const other = slashes(repository(''));
  assert.equal(refusal(`git -C "${other}" commit --allow-empty -C HEAD && echo "Ask ${EMAIL}" && git commit --allow-empty -m "Change" && ${PUSH}`, repo, { shell: 'posix' }), '');
});

test('a message git keeps is read: that of a merge being ended, and of the commit an amend takes the place of', () => {
  const merging = (name, text, files = { MERGE_MSG: text }) => {
    const repo = repository();
    git(repo, ['checkout', '-q', '-b', name, 'main']);
    commit(repo, { 'side.md': 'Plain.\n' });
    git(repo, ['checkout', '-q', 'feature']);
    git(repo, ['merge', '-q', '--no-ff', '--no-commit', name]);
    write(path.join(repo, '.git'), files);
    return repo;
  };
  const ends = `git add -A && git commit --no-edit && ${PUSH}`;
  assert.equal(refusal(ends, merging('plain', "Merge branch 'plain'\n")), '');
  assert.match(refusal(ends, merging('caught', `Merge branch 'caught'\n\n${ASKS}`)), READ);
  assert.match(refusal(ends, merging('squashed', '', { MERGE_MSG: 'Merge\n', SQUASH_MSG: ASKS })), READ, 'git puts a squash message in front');
  assert.match(refusal(ends, merging('long', 'Plain words.\n'.repeat(100000))), /because its file is not there, or is no text of up to 1 MB; nothing of the command has run yet/);
  const none = repository();
  assert.match(refusal(ends, none), /because git keeps no message for it; nothing of the command has run yet/);
  // An amend keeps HEAD's message, which goes out again even where the commit itself is not sent: the remote has it here.
  for (const [text, expected] of [['Change', null], [ASKS, READ]]) {
    const repo = repository();
    commit(repo, { 'a.md': 'Plain.\n' }, text);
    git(repo, ['update-ref', 'refs/remotes/origin/feature', 'HEAD']);
    write(repo, { 'a.md': 'Plain words.\n' });
    assert.equal(refusal(PUSH, repo), '', 'nothing of its own to send');
    answers(refusal(`git commit -a --amend --no-edit && ${PUSH}`, repo), expected, text);
    const other = path.join(dir, 'elsewhere');
    answers(refusal(`git -C "${slashes(repo)}" commit -a --amend --no-edit && git -C "${slashes(repo)}" push origin feature`, fs.mkdirSync(other, { recursive: true }) ?? other, { shell: 'posix' }), expected, 'from another folder');
  }
});

test('where a hook of the repository may change the message, the push goes on and the agent is told that CI judges it', () => {
  const told = (repo) => attributionDecision({ tool_name: 'Bash', cwd: repo, tool_input: { command: `git commit --allow-empty -m "Change" && ${PUSH}` } }, { host: 'claude', check: checkOutgoing });
  for (const [name, hooks, expected] of [
    ['no hook', { 'pre-commit': 'exit 0\n', 'commit-msg.sample': 'exit 0\n' }, false],
    ['a hook that writes the message', { 'prepare-commit-msg': 'exit 0\n' }, true],
    ['a hook that may only read it', { 'commit-msg': 'exit 0\n' }, true],
    ['the guard\'s own, which only reads it', { 'commit-msg': `#!/bin/sh\n# ${HOOK_MARKER} guard=2 hook=commit-msg\n` }, false],
    ['the guard\'s own, with the one it kept', { 'commit-msg': `#!/bin/sh\n# ${HOOK_MARKER} guard=2 hook=commit-msg\n`, 'commit-msg.pre-personal-data-guard': 'exit 0\n' }, true],
  ]) {
    const repo = repository();
    fs.rmSync(path.join(repo, '.git', 'hooks'), { recursive: true, force: true });
    write(path.join(repo, '.git', 'hooks'), hooks);
    git(repo, ['config', 'core.hooksPath', slashes(path.join(repo, '.git', 'hooks'))]);
    const { hookSpecificOutput, notes = [] } = told(repo);
    assert.equal(hookSpecificOutput, undefined, name);
    assert.equal(notes.some((note) => /A hook of this repository may change the message .* only the check on GitHub judges the message/.test(note)), expected, name);
  }
});
