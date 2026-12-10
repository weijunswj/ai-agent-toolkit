'use strict';

// toolkit permissions --review and --apply --drop: every permission line in scope is listed as risky,
// dead or the owner's own; nothing that is not Toolkit's goes without the owner's pick, a matching
// preview code and their Enter; one backup folder comes first and every written file is put back on a
// failure. Real files in temporary folders through main(), in the shapes found on a real computer
// (support/permission-fixture.cjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const permissions = require('../scripts/toolkit-permissions.cjs');
// --review, --apply and --remove run in toolkit-permissions-cli.cjs (its own process when typed); the
// tests call it in this process so they can hand it a temporary computer.
const cli = require('../scripts/toolkit-permissions-cli.cjs');
const review = require('../scripts/toolkit-permissions-review.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const fixture = require('./support/permission-fixture.cjs');

async function run(fix, args) {
  fix.out.length = 0;
  fix.err.length = 0;
  const code = await cli.main(args, fix.deps);
  return { code, out: fix.out.join(''), err: fix.err.join('') };
}
const reviewJson = async (fix, extra = []) => JSON.parse((await run(fix, ['--review', '--repo-root', fix.root, '--json', ...extra])).out);
const bytes = fix => Object.fromEntries([fix.files.computer, fix.files.repo, fix.files.shared, ...fix.files.copies].map(file => [file, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null]));
const backupRoot = fix => path.join(fix.home, '.ai-agent-toolkit', 'backups', 'permissions');
const lines = (fix, file, key = 'allow') => fix.read(file).permissions[key] || [];

test('review lists every line in scope by class, folds each line across files and writes nothing', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  const before = bytes(fix);
  const listed = await reviewJson(fix);
  assert.deepEqual(listed.counts, { risky: 4, dead: 8, own: 11, other: 23 });
  assert.deepEqual(listed.toolkit, { missing: 6, old: 0, status: '6 missing' }, 'five lines and the auto mode rule');
  const byLine = Object.fromEntries(listed.items.map(item => [item.line, item]));
  assert.deepEqual(byLine['Bash(gh api *)'], { id: 'R2', class: 'risky', list: 'allow', line: 'Bash(gh api *)', where: ['automation'] }, 'one id for the line in the main file and its three worktree copies');
  assert.equal(listed.items.find(item => item.line === 'WebFetch').id, 'R1');
  assert.deepEqual(listed.items.filter(item => item.line === 'WebFetch').map(item => item.where), [['computer'], ['automation in Git']], 'a line in Git keeps its own id');
  assert.equal(byLine['Bash(python -I /work/scratch/scan-old.py)'].class, 'dead');
  assert.equal(byLine['Bash(python -I /work/automation/tools/report.py *)'].class, 'own', 'a path that exists is not dead');
  assert.equal(byLine['Read(//work/automation/docs/**)'].class, 'own', 'a folder before a wildcard that exists is not dead');
  assert.equal(byLine.WebSearch.class, 'own', 'bare web search is the owner\'s own');
  assert.equal(byLine['mcp__scheduled-tasks__list_scheduled_tasks'].class, 'own', 'an MCP tool is not risky by name');
  assert.deepEqual(listed.items.map(item => item.id).slice(0, 6), ['R1', 'R2', 'R3', 'R4', 'D1', 'D2'], 'ids by class, then first file, then line');
  assert.ok(!listed.items.some(item => /node "\/opt\/toolkit/.test(item.line)), 'Toolkit\'s current lines are never listed');
  assert.deepEqual(bytes(fix), before, 'review writes nothing');
  assert.equal(fs.existsSync(backupRoot(fix)), false);
});

test('the chat list is in the house format: one heading, groups by colour, short plain lines, only the command in a code block', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  const { code, out } = await run(fix, ['--review', '--repo-root', fix.root]);
  assert.equal(code, 0);
  const text = out.trimEnd();
  assert.match(text.split('\n')[0], /^\*\*Toolkit permissions \(Claude Code\):\*\* Toolkit lines 6 missing · Other lines 23 to review$/);
  for (const group of ['🔵 **Toolkit: 4 to add (6 lines)**', '🔴 **Risky (4)**', '🟡 **Dead (8)**', '🟢 **Yours (11)**']) assert.ok(text.includes(`\n${group}\n`), group);
  assert.equal((text.match(/```/g) || []).length, 2, 'one code block');
  assert.match(text, /```powershell\nnode "\/opt\/toolkit\/repo\/scripts\/toolkit-permissions\.cjs" --apply --host claude --repo-root "\/work\/automation"\n```$/);
  const list = text.slice(0, text.indexOf('```'));
  assert.doesNotMatch(list, /`/, 'no code marks in the list');
  assert.match(list, /\n- \*\*R2\*\* Any GitHub call, merges and deletes included · automation\n/);
  assert.match(list, /\n- \*\*D6 to D8:\*\* 3 more, all automation\. Say show all to list them\.\n/);
  assert.match(list, /\*\*Reply\*\* keep all, or name what goes, such as remove D1-D8\. Nothing changes until you press Enter in your own terminal\./);
  const all = (await run(fix, ['--review', '--repo-root', fix.root, '--all'])).out;
  assert.match(all, /\n- \*\*D8\*\* .* · automation\. Line: `Bash\(python \/work\/scratch\/check\.py\)`\n/, 'show all unfolds and gives the raw line');
});

test('golden screens: the chat list, the picks and the owner\'s terminal match the approved look', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  // The preview code covers each file's full path, which is a new temporary folder each run.
  const steady = text => text.replace(/\r\n/g, '\n').replace(/--preview [0-9a-f]{24}/g, '--preview <code>');
  const golden = name => steady(fs.readFileSync(path.join(__dirname, 'fixtures', 'permission-review', name), 'utf8'));
  assert.equal((await run(fix, ['--review', '--repo-root', fix.root])).out, golden('chat-list.md'));
  assert.equal(steady((await run(fix, ['--review', '--repo-root', fix.root, '--drop', 'D1-D8,R2'])).out), golden('chat-picks.md'));
  const { preview } = await reviewJson(fix, ['--drop', 'R2 D1-D8']);
  const applied = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root, '--drop', 'D1-D8,R2', '--preview', preview]);
  assert.equal(applied.code, 0, applied.err);
  assert.equal(applied.out, golden('terminal.txt'));
});

test('risky rules and their plain reasons; the path reader reads only plain absolute paths', () => {
  const rules = review.riskyRules(permissions.NEVER);
  const reason = line => review.riskyReason(line, rules);
  for (const [line, want] of [
    ['Bash', 'Any command at all'], ['Bash(*)', 'Any command at all'], ['PowerShell', 'Any command at all'], ['Edit', 'Any file edit'], ['Write(**)', 'Any file edit'],
    ['WebFetch', 'Any web address'], ['Bash(gh pr merge *)', 'Can merge pull requests'], ['mcp__github__merge_pull_request', 'Can merge pull requests'],
    ['Bash(gh issue close *)', 'Can close issues or pull requests'], ['Bash(rm -rf *)', 'Can delete files or branches'], ['Bash(git branch -D *)', 'Can delete files or branches'],
    ['Bash(git push origin --delete old)', 'Can delete files or branches'], ['Bash(git reset --hard *)', 'Can rewrite Git history'], ['Bash(git push *)', 'Can push to any branch, force included'],
    ['Bash(gh auth token)', 'Can read or change secrets and keys'], ['Edit(//c/Users/me/.claude/settings.json)', 'Can change settings or rules files'],
    ['Bash(gh *)', 'Any GitHub call, merges and deletes included'], ['Bash(gh api *)', 'Any GitHub call, merges and deletes included'], ['Bash(gh repo:*)', 'Any GitHub call, merges and deletes included'],
    ['Bash(node *)', 'Runs any code'], ["Bash(python -c ' *)", 'Runs any code'], ['Bash(bash -c *)', 'Runs any code'], ['PowerShell(pwsh -NoProfile -Command *)', 'Runs any code'], ['Bash(node -e *)', 'Runs any code'], ['Bash(python -)', 'Runs any code'],
    ['Bash(* --version)', 'Any command that ends this way'],
    ['WebSearch', null], ['mcp__scheduled-tasks__list_scheduled_tasks', null], ['Bash(gh pr view *)', null], ['Bash(git fetch *)', null], ['Read(//c/Users/me/.claude/settings.json)', null], ['WebFetch(domain:example.com)', null],
  ]) assert.equal(reason(line), want, line);

  const read = (line, platform = 'linux') => review.readPaths(line, { platform, home: platform === 'win32' ? 'C:/Users/me' : '/home/me' }).map(found => found.real);
  assert.deepEqual(read('Bash(python /work/a.py)'), ['/work/a.py']);
  assert.deepEqual(read('Bash(python "/work/my dir/a.py" *)'), ['/work/my dir/a.py']);
  assert.deepEqual(read('Bash(cat ~/notes.txt)'), [path.join('/home/me', 'notes.txt')]);
  assert.deepEqual(read('Read(//work/docs/**)'), ['/work/docs'], 'a wildcard at the end checks the folder before it');
  assert.deepEqual(read('Read(/docs/**)'), [], 'a file rule\'s /path is relative to the settings file: not checked');
  assert.deepEqual(read('Bash(cat /work/*/a)'), [], 'a wildcard inside is not checked');
  assert.deepEqual(read('Bash(cat /work/../etc/passwd)'), [], 'a .. part is not checked');
  assert.deepEqual(read('Bash(cat C:/x/a.txt)'), [], 'a drive path on Linux is not checked');
  assert.deepEqual(read('Bash(cat C:/x/a.txt)', 'win32'), ['C:/x/a.txt']);
  assert.deepEqual(read('Bash(cat C:\\x\\a.txt)', 'win32'), ['C:\\x\\a.txt']);
  assert.deepEqual(read('Bash(cat /c/x/a.txt)', 'win32'), ['C:/x/a.txt'], 'Git Bash form');
  assert.deepEqual(read('Read(//c/x/**)', 'win32'), ['C:/x'], 'Claude Code\'s absolute form');
  assert.deepEqual(read('Bash(cat /usr/a.txt)', 'win32'), [], 'a POSIX root path on Windows is not checked');
  assert.deepEqual(read('Bash(cat $HOME/a.txt)'), [], 'a variable is not read');
  assert.deepEqual(read('mcp__x__y'), []);
});

test('hostile inputs: the --drop reader refuses every shape; the path reader never reads a line with a break or invisible character', () => {
  hostile.expectDefaultDeny(assert, text => review.readDrop(text).ok, hostile.cases(hostile.FAMILIES));
  for (const text of ['D0', 'D9-D2', 'X1', 'D1-R5', 'D1;D2', 'D1\nD2', 'd1', 'D01', ' ', '', 'D1--D2', 'D12345', `D1-D${review.MAX_DROP + 1}`]) assert.equal(review.readDrop(text).ok, false, JSON.stringify(text));
  assert.deepEqual(review.readDrop('D1-D3, R1 Y2,D2').ids, ['D1', 'D2', 'D3', 'R1', 'Y2']);
  assert.deepEqual(review.readDrop('D1-3').ids, ['D1', 'D2', 'D3']);
  assert.equal(review.readDrop(`D1-D${review.MAX_DROP}`).ids.length, review.MAX_DROP);
  // A look-alike letter is a real letter: the path is read as written and simply does not exist.
  hostile.expectDefaultDeny(assert, text => review.readPaths(`Bash(cat /work/gone${text})`, { platform: 'linux', home: '/h' }).length > 0, hostile.cases(['line-breaks', 'continued-lines', 'invisible']), { allow: ['cyrillic-look-alike', 'cyrillic-look-alike-in-text'] });
  hostile.expectDefaultDeny(assert, text => review.readPaths(`Bash(${text})`, { platform: 'linux', home: '/h' }).length > 0, hostile.cases(hostile.FAMILIES));
});

test('masking hides tokens in chat and terminal; the id still removes the real line', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  assert.equal(review.mask('Bash(GH_TOKEN=abc123 gh api x)'), 'Bash(GH_TOKEN=<hidden> gh api x)');
  assert.equal(review.mask(`Bash(curl -H ${'a'.repeat(40)})`), 'Bash(curl -H <hidden>)');
  const listed = await reviewJson(fix, ['--all']);
  const secret = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
  assert.ok(!JSON.stringify(listed).includes(secret), 'the token never reaches the chat output');
  const item = listed.items.find(entry => /DEPLOY_TOKEN/.test(entry.line));
  const { preview } = await reviewJson(fix, ['--drop', item.id]);
  const applied = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root, '--drop', item.id, '--preview', preview]);
  assert.equal(applied.code, 0, applied.err);
  assert.ok(!applied.out.includes(secret), 'the terminal screen hides it too');
  assert.ok(!lines(fix, fix.files.repo).some(line => line.includes(secret)), 'the real line is gone');
});

test('--review --drop gives the picks and the one command; an unknown id or a line in Git stops', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  const picks = await run(fix, ['--review', '--repo-root', fix.root, '--drop', 'D1-D8,R2']);
  assert.equal(picks.code, 0);
  assert.match(picks.out, /^\*\*Toolkit permissions \(Claude Code\): your picks\*\*\n\n- \*\*Remove:\*\* 9 lines: R2 and D1 to D8\n- \*\*From:\*\* computer \(1\), automation \(8\), 3 worktree copies \(8 each\)\n- \*\*Keep:\*\* 14 other lines, and every other setting\n/);
  assert.match(picks.out, /--drop R2,D1-D8 --preview [0-9a-f]{24}\n```\n$/);
  for (const [drop, why] of [['D9', /D9 is not in the list/], ['R4', /shared settings file in Git/], ['D1;rm', /something other than ids/]]) {
    const stopped = await run(fix, ['--review', '--repo-root', fix.root, '--drop', drop]);
    assert.equal(stopped.code, 1, drop);
    assert.match(stopped.err, why);
  }
});

test('--apply --drop: one backup folder first, picked lines gone everywhere, everything else kept, Toolkit lines current', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  const before = bytes(fix);
  const { preview } = await reviewJson(fix, ['--drop', 'D1-D8,R2']);
  const applied = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root, '--drop', 'D1-D8,R2', '--preview', preview]);
  assert.equal(applied.code, 0, applied.err);
  assert.deepEqual(fix.asked, ['back up and write 5 files']);
  const folder = path.join(backupRoot(fix), '20261126T101500Z');
  const list = fs.readFileSync(path.join(folder, 'list.txt'), 'utf8').trim().split('\n');
  assert.equal(list.length, 5);
  for (const entry of list) {
    const [name, target] = entry.split('  ->  ');
    const virtual = fixture.slashed(target).replace(/^[A-Za-z]:(?=\/)/, '');
    const original = Object.entries(before).find(([file]) => path.resolve(file) === path.resolve(virtual.startsWith(`${fixture.VROOT}/`) ? path.join(fix.real, virtual.slice(fixture.VROOT.length)) : target));
    assert.ok(original, target);
    assert.equal(fs.readFileSync(path.join(folder, name), 'utf8'), original[1], `${name} holds the exact old bytes`);
  }
  const gone = ['Bash(gh api *)', 'Bash(python -I /work/scratch/scan-old.py)', ...fixture.REPO_OTHER.filter(line => /\/work\/scratch\//.test(line))];
  for (const file of [fix.files.computer, fix.files.repo, ...fix.files.copies]) {
    assert.ok(!lines(fix, file).some(line => gone.includes(line)), `${file}: picked lines gone`);
  }
  for (const file of [fix.files.repo, ...fix.files.copies]) for (const line of fixture.REPO_OTHER.filter(entry => !gone.includes(entry))) assert.ok(lines(fix, file).includes(line), `${file} keeps ${line}`);
  const computer = fs.readFileSync(fix.files.computer, 'utf8');
  assert.ok(computer.startsWith('\uFEFF{\r\n    "model"'), 'the byte order mark, CRLF and 4-space indent are kept');
  const settings = fix.read(fix.files.computer);
  assert.deepEqual(settings.autoMode, { allow: ['keep this', ...permissions.AUTO_MODE_ALLOW] }, 'the owner\'s auto mode rules stay; Toolkit\'s rule is added after them, with no $defaults added to a list the owner made');
  assert.deepEqual(settings.permissions.deny, ['Bash(rm -rf /)']);
  assert.equal(settings.permissions.defaultMode, 'default');
  assert.deepEqual(settings.env, { A: '1' });
  for (const line of ['WebFetch', 'WebSearch', 'mcp__scheduled-tasks__list_scheduled_tasks']) assert.ok(settings.permissions.allow.includes(line), `keeps ${line}`);
  assert.equal(fs.readFileSync(fix.files.shared, 'utf8'), before[fix.files.shared], 'the shared file in Git is never written');
  assert.equal(cli.main(['--check', fix.files.computer, '--scope', 'computer'], { ...fix.deps, stdout: () => {} }), 0, 'Toolkit lines current on the computer');
  assert.equal(cli.main(['--check', fix.files.repo, '--scope', 'repo', '--repo-root', fix.root], { ...fix.deps, stdout: () => {} }), 0, 'and in the repository');
  for (const copy of fix.files.copies) assert.ok(!lines(fix, copy).some(line => /gh pr comment/.test(line)), 'nothing is added to a worktree copy');
  const again = await reviewJson(fix);
  assert.deepEqual(again.counts, { risky: 3, dead: 0, own: 11, other: 14 });
  assert.equal(again.toolkit.status, 'up to date');
});

// A stale preview stops with nothing written and no backup folder, and the stop names the part of the
// code that differs (files, then Toolkit's own lines, then the picks), so a miss says what changed.
const NEXT = ' Next: ask for the list again. Nothing was written.';
const STALE = Object.freeze([
  // [change, what the stop says after "Stopped: "]
  ['edit', code => new RegExp(`^Stopped: a settings file changed after the list you saw \\(preview ${code}\\): /work/automation/\\.claude/settings\\.local\\.json \\(changed 2030-01-02 03:04 UTC\\), (?:[^,]+ \\(changed \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC\\), ){4}and 1 more\\.${NEXT}\n$`)],
  ['worktree', code => new RegExp(`^Stopped: a settings file changed after the list you saw \\(preview ${code}\\): (?:[A-Z]:)?/work/automation/\\.claude/worktrees/wt-new/\\.claude/settings\\.local\\.json \\(changed 2030-01-02 03:04 UTC\\), .* and 2 more\\.${NEXT}\n$`)],
  ['toolkit', code => new RegExp(`^Stopped: Toolkit's own lines differ from the list you saw \\(preview ${code}\\): Toolkit was updated, or this shell reads another Toolkit folder \\(/opt/toolkit-next\\)\\.${NEXT}\n$`)],
  ['pick', code => new RegExp(`^Stopped: the picked ids do not name the same lines as in the list you saw \\(preview ${code}\\): other ids were typed, or this shell sees other files than the shell that made the list\\. D2 now names bash \\.\\.\\./probe-a\\.sh\\.${NEXT}\n$`)],
]);

test('a stale preview stops with nothing written and no backup folder, naming what changed: a file edited, a worktree added, Toolkit updated, a pick changed', async t => {
  for (const [change, says] of STALE) {
    const fix = fixture.setup(t);
    fixture.populate(fix, { permissions });
    const { preview } = await reviewJson(fix, ['--drop', 'D1']);
    assert.match(preview, /^[0-9a-f]{24}$/, 'a 24-character code: files, Toolkit lines and picks');
    let drop = 'D1';
    let deps = fix.deps;
    const later = new Date('2030-01-02T03:04:00Z');
    if (change === 'edit') {
      fix.write(fix.files.repo, { permissions: { allow: [...fixture.REPO_OTHER, 'Bash(echo new)'] } });
      fs.utimesSync(fix.files.repo, later, later);
    }
    if (change === 'worktree') {
      const extra = path.join(fix.real, '.claude', 'worktrees', 'wt-new', '.claude', 'settings.local.json');
      fix.write(extra, { permissions: { allow: ['Bash(cat /work/scratch/run-1.log)'] } });
      fs.utimesSync(extra, later, later);
    }
    if (change === 'toolkit') {
      // Toolkit moved to another folder: its lines name the new folder, the settings files are the same.
      fs.writeFileSync(path.join(fix.home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: '/opt/toolkit-next' }));
      const next = arg => (typeof arg === 'string' && fixture.slashed(arg).startsWith('/opt/toolkit-next/') ? `${fixture.TK}/${fixture.slashed(arg).slice('/opt/toolkit-next/'.length)}` : arg);
      deps = { ...fix.deps, fs: new Proxy(fix.deps.fs, { get: (target, name) => (typeof target[name] === 'function' ? (...args) => target[name](...args.map(next)) : target[name]) }) };
    }
    if (change === 'pick') drop = 'D2';
    const before = bytes(fix);
    fix.out.length = 0; fix.err.length = 0;
    const code = await cli.main(['--apply', '--host', 'claude', '--repo-root', fix.root, '--drop', drop, '--preview', preview], deps);
    assert.equal(code, 1, change);
    assert.match(fix.err.join(''), says(preview), change);
    assert.deepEqual(fix.asked, [], change);
    assert.deepEqual(bytes(fix), before, change);
    assert.equal(fs.existsSync(backupRoot(fix)), false, change);
  }
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  const { preview } = await reviewJson(fix, ['--drop', 'D1']);
  for (const [args, says] of [
    [['--drop', 'D1'], /--drop and --preview go together/], [['--preview', preview], /--drop and --preview go together/],
    [['--drop', 'D1', '--preview', preview.slice(0, 8)], /^Stopped: this preview code is from an older list\. Next: ask for the list again and run the command it prints\. Nothing was written\.\n$/],
    [['--drop', 'D1', '--preview', 'nothex!!nope'.repeat(2)], /^Stopped: --preview takes the 24-character code the review printed\./],
    [['--drop', 'D1', '--preview', preview.slice(0, 12)], /^Stopped: --preview takes the 24-character code the review printed\./],
    [['--drop', 'D1', '--preview', preview.toUpperCase()], /^Stopped: --preview takes the 24-character code the review printed\./],
    [['--drop', 'D1', '--preview', `${preview}0`], /^Stopped: --preview takes the 24-character code the review printed\./],
  ]) {
    const stopped = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root, ...args]);
    assert.equal(stopped.code, 2, args.join(' '));
    assert.match(stopped.err, says, args.join(' '));
  }
  assert.deepEqual(fix.asked, []);
});

test('keep everything: --apply without --drop removes no other line; Ctrl+C on a --drop run writes nothing and makes no folder', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  const kept = await reviewJson(fix);
  const applied = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root]);
  assert.equal(applied.code, 0, applied.err);
  const after = await reviewJson(fix);
  assert.deepEqual(after.items.map(item => item.line), kept.items.map(item => item.line), 'every other line stays');
  assert.equal(after.toolkit.status, 'up to date');
  for (const copy of fix.files.copies) assert.deepEqual(lines(fix, copy), [...fixture.REPO_OTHER], 'copies are not touched without picks');

  const stop = fixture.setup(t, { answer: false });
  fixture.populate(stop, { permissions });
  const before = bytes(stop);
  const { preview } = await reviewJson(stop, ['--drop', 'D1']);
  const stopped = await run(stop, ['--apply', '--host', 'claude', '--repo-root', stop.root, '--drop', 'D1', '--preview', preview]);
  assert.equal(stopped.code, 1);
  assert.match(stopped.out, /Stopped\. Nothing was written\./);
  assert.deepEqual(bytes(stop), before);
  assert.equal(fs.existsSync(backupRoot(stop)), false);
});

test('a write that fails on the third of five files puts the first two back byte for byte and names the folder', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  const before = bytes(fix);
  const { preview } = await reviewJson(fix, ['--drop', 'D1-D8,R2']);
  let renames = 0;
  const failing = new Proxy(fix.deps.fs, { get: (target, name) => (name === 'renameSync' ? (...args) => { renames += 1; if (renames === 3) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); return target.renameSync(...args); } : target[name]) });
  fix.out.length = 0; fix.err.length = 0;
  const code = await cli.main(['--apply', '--host', 'claude', '--repo-root', fix.root, '--drop', 'D1-D8,R2', '--preview', preview], { ...fix.deps, fs: failing });
  assert.equal(code, 1);
  const message = fix.err.join('');
  assert.match(message, /could not be written \(ENOSPC\)\. Every file Toolkit wrote is back as it was\. Backup folder: .*20261126T101500Z/);
  assert.deepEqual(bytes(fix), before, 'every file is as it was');
  assert.ok(!fs.readdirSync(path.dirname(fix.files.copies[0])).some(name => /toolkit-tmp-/.test(name)), 'no temp file left');
});

test('the review covers worktree folders git lists and ones left over', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  const model = new review.PermissionReview({ blocks: new permissions.PermissionBlocks(fix.deps), rows: permissions.ROWS, never: permissions.NEVER, safePath: permissions.safePath, ...fix.deps }).collect({ repoRoot: fix.root });
  assert.deepEqual(model.files.map(file => file.kind), ['computer', 'repo', 'shared', 'copy', 'copy', 'copy'], 'the unregistered third copy is found too');
  fix.setRegistered([]);
  const leftOnly = new review.PermissionReview({ blocks: new permissions.PermissionBlocks(fix.deps), rows: permissions.ROWS, never: permissions.NEVER, safePath: permissions.safePath, ...fix.deps }).collect({ repoRoot: fix.root });
  assert.equal(leftOnly.files.filter(file => file.kind === 'copy').length, 3, 'folders under .claude/worktrees are read without git');
});

// A repository whose merged programme file this computer never read (or cannot read back) is not
// called ungoverned: the note says how to read it, and Toolkit adds no line there for now.
test('a repository whose programme file this computer has not read gets the read step, not "not governed"', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  fix.setMerged(null, 'unknown');
  const listed = await run(fix, ['--review', '--repo-root', fix.root]);
  assert.equal(listed.code, 0, listed.err);
  assert.ok(listed.out.includes("\nthis computer has not read automation's programme file yet, so Toolkit adds no lines there for now; its lines are listed for you to keep or pick, and saying toolkit governance there reads it.\n"), listed.out);
  assert.doesNotMatch(listed.out, /is not governed by Toolkit/);
});

test('a repository Toolkit does not govern is reviewed and cleaned too, and gets no Toolkit line', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  fix.setMerged(null);
  const listed = await run(fix, ['--review', '--repo-root', fix.root]);
  assert.equal(listed.code, 0, listed.err);
  assert.match(listed.out, /^\*\*Toolkit permissions \(Claude Code\):\*\* Toolkit lines 2 missing · Other lines 23 to review\n/, 'only the computer misses Toolkit lines');
  assert.match(listed.out, /\nautomation is not governed by Toolkit, so Toolkit adds no lines there; its lines are listed for you to keep or pick\.\n/);
  assert.match(listed.out, /--apply --host claude --repo-root "\/work\/automation"\n```\n$/);
  const { preview } = await reviewJson(fix, ['--drop', 'R2']);
  const applied = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root, '--drop', 'R2', '--preview', preview]);
  assert.equal(applied.code, 0, applied.err);
  for (const file of [fix.files.repo, ...fix.files.copies]) {
    assert.ok(!lines(fix, file).includes('Bash(gh api *)'), `${file}: the pick is gone`);
    assert.ok(!lines(fix, file).some(line => /gh pr comment/.test(line)), `${file}: no Toolkit line added`);
  }
  const outside = await run(fix, ['--review', '--repo-root', '/not/a/repo']);
  assert.equal(outside.code, 1);
  assert.match(outside.err, /that folder is not inside a Git repository/);
});

test('a broken worktree copy is listed as not read and never stops or changes anything', async t => {
  const fix = fixture.setup(t);
  fixture.populate(fix, { permissions });
  fs.writeFileSync(fix.files.copies[0], '{ broken');
  const listed = await run(fix, ['--review', '--repo-root', fix.root]);
  assert.equal(listed.code, 0, listed.err);
  assert.match(listed.out, /\nNot read, and never changed here \(not valid settings files\): automation worktree copy wt-a\.\n/);
  const { preview } = await reviewJson(fix, ['--drop', 'D2']);
  const applied = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root, '--drop', 'D2', '--preview', preview]);
  assert.equal(applied.code, 0, applied.err);
  assert.equal(fs.readFileSync(fix.files.copies[0], 'utf8'), '{ broken');
  assert.ok(!lines(fix, fix.files.copies[1]).includes('Bash(bash /work/scratch/probe-a.sh)'), 'the readable copies lose the picked line');
  fs.writeFileSync(fix.files.repo, '{ broken');
  const stopped = await run(fix, ['--review', '--repo-root', fix.root]);
  assert.equal(stopped.code, 1, 'a main file Toolkit writes must read cleanly');
  assert.match(stopped.err, /not a settings file Toolkit can merge into safely/);
});

// G2 round 1, M2: a repository file that already held Toolkit's current lines was never written, so
// it was never recorded, and remove toolkit (run from another folder) left its lines behind.
test('a governed repository file already current at apply is recorded, listed by remove toolkit and cleaned from any folder', async t => {
  const fix = fixture.setup(t, { copies: 0, shared: false });
  const built = fixture.populate(fix, { permissions });
  fix.write(fix.files.repo, { permissions: { allow: ['Bash(npm test)', ...built.repo.allow], ask: built.repo.ask } });
  const applied = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root]);
  assert.equal(applied.code, 0, applied.err);
  assert.doesNotMatch(applied.out, /automation settings/, 'the repository file needed no change');
  const record = JSON.parse(fs.readFileSync(path.join(fix.home, '.ai-agent-toolkit', 'user-state', 'permission-lines.json'), 'utf8'));
  const repoKey = Object.keys(record.files).find(key => fixture.slashed(key).endsWith('/work/automation/.claude/settings.local.json'));
  assert.ok(repoKey, 'the current repository file is recorded');
  assert.deepEqual(record.files[repoKey].allow, built.repo.allow);
  const elsewhere = { ...fix.deps, cwd: '/home/owner' };
  const listed = require('../scripts/toolkit-permissions-apply.cjs').removalPreview(elsewhere);
  assert.ok(listed.some(item => fixture.slashed(item.target).endsWith('/work/automation/.claude/settings.local.json') && item.toolkit === built.repo.allow.length + built.repo.ask.length && item.other === 1), JSON.stringify(listed));
  fix.out.length = 0; fix.err.length = 0;
  assert.equal(await cli.main(['--remove', '--host', 'claude'], elsewhere), 0, fix.err.join(''));
  assert.deepEqual(fix.read(fix.files.repo).permissions, { allow: ['Bash(npm test)'], ask: [] }, 'only the owner\'s line is left');
  assert.deepEqual(require('../scripts/toolkit-permissions-apply.cjs').removalPreview(elsewhere), [], 'nothing left, so the Toolkit folder may go');
});

// G2 round 1, M3: the common key shapes (base64url keys in headers, Bearer tokens, -u user:pass,
// -p<password>) reached the chat and the terminal. Fake values only.
const FAKE = Object.freeze({
  anthropic: `sk-ant-api03-${'Ab3dE-f9hIj_k2L'.repeat(4)}`,
  jwt: `eyJhbGciOiJIUzI1NiJ9.${'eyJzdWIiOiIxMjM0NTY3ODkwIn0'}.${'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'}`,
  github: `ghp_${'A1b2C3d4E5f6G7h8'.repeat(2)}`,
  run: `Zq9-${'xY7_wV5-uT3'.repeat(3)}`,
  password: 'hunter2-Sekrit',
});
const SHAPES = Object.freeze([
  [`Bash(curl -H "x-api-key: ${FAKE.anthropic}" https://api.example.com)`, FAKE.anthropic],
  [`Bash(curl -H "Authorization: Bearer ${FAKE.jwt}" https://api.example.com)`, FAKE.jwt],
  [`Bash(curl -H "Authorization: token ${FAKE.password}" https://api.example.com)`, FAKE.password],
  [`Bash(curl -u admin:${FAKE.password} https://example.com)`, FAKE.password],
  [`Bash(mysql -h db -uroot -p${FAKE.password} shop)`, FAKE.password],
  [`Bash(tool --password ${FAKE.password} run)`, FAKE.password],
  [`Bash(tool --api-key=${FAKE.password} run)`, FAKE.password],
  [`Bash(export OPENAI_API_KEY=${FAKE.password})`, FAKE.password],
  [`Bash(git clone https://x:${FAKE.github}@github.com/o/r)`, FAKE.github],
  [`Bash(node send.js ${FAKE.run})`, FAKE.run],
]);

test('masking hides the common key shapes in the chat and the terminal; plain names stay readable', async t => {
  for (const [line, secret] of SHAPES) {
    for (const shown of [review.mask(line), review.plainWords(line), review.shortRaw(line)]) assert.ok(!shown.includes(secret), `${shown} shows its key`);
  }
  for (const plain of ['Bash(cat /work/scratch/report-2026-11-26-final-version.md)', 'Bash(ls ~/AppData/Local/Temp/claude/C--Users-owner-GitHub-automation/ae79a503-b2bd-43c3-a233-0123456789ab)', 'Bash(mkdir -pv build-output)', 'Bash(git log -p)', 'Bash(node repo/scripts/toolkit-update-scheduled-task.cjs)']) {
    assert.equal(review.mask(plain), plain, 'a plain line is shown as it is');
  }
  const fix = fixture.setup(t, { copies: 0, shared: false });
  fixture.populate(fix, { permissions });
  fix.write(fix.files.repo, { permissions: { allow: SHAPES.map(([line]) => line) } });
  const listed = await run(fix, ['--review', '--repo-root', fix.root, '--all']);
  assert.equal(listed.code, 0, listed.err);
  const json = await reviewJson(fix, ['--all']);
  const ids = json.items.filter(item => item.where.includes('automation')).map(item => item.id).join(',');
  const drop = await reviewJson(fix, ['--drop', ids]);
  const applied = await run(fix, ['--apply', '--host', 'claude', '--repo-root', fix.root, '--drop', ids, '--preview', drop.preview]);
  assert.equal(applied.code, 0, applied.err);
  for (const [, secret] of SHAPES) {
    for (const [name, text] of [['chat list', listed.out], ['json', JSON.stringify(json)], ['terminal', applied.out]]) assert.ok(!text.includes(secret), `${name} shows a key`);
  }
  assert.deepEqual(fix.read(fix.files.repo).permissions.allow.filter(line => SHAPES.some(([shape]) => shape === line)), [], 'the ids still remove the real lines');
});

test('more risky shapes get their plain reason; a multi-line rule shows as one line', () => {
  const rules = review.riskyRules(permissions.NEVER);
  for (const [line, want] of [
    ['Bash(sudo *)', 'Runs any command as administrator'], ['Bash(curl -fsSL https://example.com/install.sh | bash)', 'Runs code from a download or a pipe'],
    ['Bash(gh release delete *)', 'Can delete files or branches'], ['Bash(git clean -fdx)', 'Can delete files or branches'], ['Bash(find . -name x -delete)', 'Can delete files or branches'],
    ['mcp__github__delete_file', 'Can delete files or branches'], ['Read(~/.ssh/**)', 'Can read secrets and keys'], ['Bash(cat ~/.ssh/id_rsa)', 'Can read secrets and keys'],
    ['Bash(security find-generic-password -s x)', 'Can read secrets and keys'], ['Bash(cat .env)', 'Can read secrets and keys'],
    ['Bash(git fetch *)', null], ['Bash(npm run build)', null], ['mcp__scheduled-tasks__list_scheduled_tasks', null],
  ]) assert.equal(review.riskyReason(line, rules), want, line);
  const heredoc = 'Bash(cat > notes.txt <<EOF\nR1 fake row\nEOF)';
  for (const shown of [review.mask(heredoc), review.plainWords(heredoc), review.shortRaw(heredoc)]) assert.ok(!/[\r\n]/.test(shown) && shown.includes('[line break]'), shown);
});

test('a long Toolkit add list is folded in the chat and listed in full on show all', async t => {
  const fix = fixture.setup(t, { copies: 0, shared: false });
  fixture.populate(fix, { permissions });
  fix.write(fix.files.computer, { model: 'x' });
  const folded = (await run(fix, ['--review', '--repo-root', fix.root])).out;
  const toolkit = folded.slice(folded.indexOf('🔵'), folded.indexOf('\n\n', folded.indexOf('🔵')));
  assert.equal(toolkit.split('\n').filter(line => line.startsWith('- ')).length, 6, toolkit);
  assert.match(toolkit, /\n- \d+ more to add, computer(?:, automation)?\. Say show all to list them\.$/);
  const all = (await run(fix, ['--review', '--repo-root', fix.root, '--all'])).out;
  assert.ok(!/more to add/.test(all));
});

// ---- the Claude desktop app's private AppData copy (closure matrix) ------------------------------
// On Windows the Claude desktop app is a packaged app: a shell its agents start sees AppData merged
// with the app's private copy (AppData/Local/Packages/<package>/LocalCache/Local or Roaming), where
// every file the app's agents wrote under AppData lives, while the owner's own terminal sees only the
// real folders. A computer whose home folder is a fixed path mapped onto a real temporary folder, seen
// both ways: `app` (agent markers set, the app's copy merged in) and `owner` (the real folders).
const ROOT = path.resolve(__dirname, '..', '..');
const APP = 'Claude_tk0test';
const OTHER_APP = 'Other.App_tk1test';

function appCopyComputer(t, { platform = 'win32', environment } = {}) {
  const win = platform === 'win32';
  const home = win ? 'C:/Users/tk-owner' : '/home/tk-owner';
  const tk = win ? 'C:/opt/toolkit' : '/opt/toolkit';
  const local = `${home}/AppData/Local`;
  const roaming = `${home}/AppData/Roaming`;
  const lowLocal = `${home}/AppData/LocalLow`;
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-perm-app-'));
  t.after(() => fs.rmSync(real, { recursive: true, force: true }));
  const lower = text => text.toLowerCase();
  const under = (text, folder) => lower(text) === lower(folder) || lower(text).startsWith(`${lower(folder)}/`);
  const toReal = arg => {
    if (typeof arg !== 'string') return arg;
    const text = fixture.slashed(arg);
    if (under(text, home)) return path.join(real, text.slice(home.length));
    if (under(text, tk)) return path.join(ROOT, text.slice(tk.length + 1));
    return arg;
  };
  // The app's view: a path under AppData (Packages aside) reads the app's own copy when it holds it.
  const appSees = arg => {
    if (!win || typeof arg !== 'string') return toReal(arg);
    const text = fixture.slashed(arg);
    for (const [folder, part] of [[local, 'Local'], [lowLocal, 'LocalLow'], [roaming, 'Roaming']]) {
      if (!under(text, folder) || text.length === folder.length || under(text, `${local}/Packages`)) continue;
      const copy = toReal(`${local}/Packages/${APP}/LocalCache/${part}${text.slice(folder.length)}`);
      if (fs.existsSync(copy)) return copy;
    }
    return toReal(arg);
  };
  const viewFs = map => new Proxy(fs, { get: (target, name) => (typeof target[name] === 'function' ? (...args) => target[name](...args.map(map)) : target[name]) });
  const put = (logical, text = '') => {
    const file = toReal(logical);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  put(`${home}/.ai-agent-toolkit/current/state.json`, JSON.stringify({ repo_path: tk }));
  const env = environment !== undefined ? environment : win ? { LOCALAPPDATA: local.replace(/\//g, '\\'), APPDATA: roaming.replace(/\//g, '\\') } : { LOCALAPPDATA: local, APPDATA: roaming };
  const out = [];
  const err = [];
  const asked = [];
  const base = { home, platform, cwd: home, run: () => ({ status: 1, stdout: '' }), now: () => new Date('2026-12-02T09:00:00Z'),
    tty: () => ({ stdin: true, stdout: true }), confirm: effect => { asked.push(effect); return true; }, stdout: text => out.push(text), stderr: text => err.push(text) };
  const views = { app: { ...base, fs: viewFs(appSees), environment: { ...env, CLAUDECODE: '1' } }, owner: { ...base, fs: viewFs(toReal), environment: { ...env } } };
  const settings = `${home}/.claude/settings.json`;
  const block = new permissions.PermissionBlocks(views.owner).build({ host: 'claude', scope: 'computer' }).blocks[0];
  return {
    home, local, roaming, lowLocal, views, asked, toReal,
    put,
    write: other => put(settings, JSON.stringify({ permissions: { allow: [...block.allow, ...other], ask: block.ask }, autoMode: { allow: ['$defaults', ...permissions.AUTO_MODE_ALLOW] } }, null, 2)),
    read: () => JSON.parse(fs.readFileSync(toReal(settings), 'utf8')),
    cli: async (args, view) => { out.length = 0; err.length = 0; const code = await cli.main(args, views[view]); return { code, out: out.join(''), err: err.join('') }; },
    collect: (view, extra = {}) => new review.PermissionReview({ blocks: new permissions.PermissionBlocks(views[view]), rows: permissions.ROWS, never: permissions.NEVER, safePath: permissions.safePath, ...views[view], ...extra }).collect({}),
  };
}
const node = file => `Bash(node ${file})`;

// the review in the app's agent shell and the apply in the owner's own terminal give the
// same ids and the same preview code, so the command the review prints goes ahead.
test('a line naming a file only the Claude app can see keeps its id in the owner\'s terminal, so the printed command applies (Local, LocalLow and Roaming)', async t => {
  for (const part of ['Local', 'LocalLow', 'Roaming']) {
    const pc = appCopyComputer(t);
    const folder = { Local: pc.local, LocalLow: pc.lowLocal, Roaming: pc.roaming }[part];
    pc.put(`${pc.local}/Packages/${APP}/LocalCache/${part}/tools/edit-cc.cjs`);
    const appOnly = node(`${folder}/tools/edit-cc.cjs`);
    const gone = node(`${pc.home}/scratch/gone.cjs`);
    pc.write([appOnly, gone, 'Bash(npm test)']);
    const listed = await pc.cli(['--review', '--json', '--drop', 'D1'], 'app');
    assert.equal(listed.code, 0, listed.err);
    const { preview } = JSON.parse(listed.out);
    const applied = await pc.cli(['--apply', '--host', 'claude', '--drop', 'D1', '--preview', preview], 'owner');
    assert.equal(applied.code, 0, `${part}: ${applied.err}`);
    assert.match(applied.out, /remove {2}D1 node \.\.\.\/gone\.cjs/, part);
    const after = pc.read().permissions.allow;
    assert.ok(!after.includes(gone), `${part}: the picked line went`);
    assert.ok(after.includes(appOnly) && after.includes('Bash(npm test)'), `${part}: the app-only line and the owner's line stay`);
  }
});

// the class of a line by where its file is and which shell reads it. Every row gives the
// same class in the app's shell and in the owner's terminal.
const PLACES = Object.freeze([
  // [where the file is, the file the line names, the file written (null: none), class]
  ['the real folder only', pc => `${pc.local}/tools/real.cjs`, pc => `${pc.local}/tools/real.cjs`, 'own'],
  ['the app\'s own copy only (Local)', pc => `${pc.local}/tools/mine.cjs`, pc => `${pc.local}/Packages/${APP}/LocalCache/Local/tools/mine.cjs`, 'own'],
  ['the app\'s own copy only (Roaming)', pc => `${pc.roaming}/tools/mine.cjs`, pc => `${pc.local}/Packages/${APP}/LocalCache/Roaming/tools/mine.cjs`, 'own'],
  ['the app\'s own copy only (LocalLow)', pc => `${pc.lowLocal}/tools/low.cjs`, pc => `${pc.local}/Packages/${APP}/LocalCache/LocalLow/tools/low.cjs`, 'own'],
  ['LocalLow is not Local', pc => `${pc.lowLocal}/tools/split.cjs`, pc => `${pc.local}/Packages/${APP}/LocalCache/Local/tools/split.cjs`, 'dead'],
  ['another app\'s copy only', pc => `${pc.roaming}/tools/theirs.cjs`, pc => `${pc.local}/Packages/${OTHER_APP}/LocalCache/Roaming/tools/theirs.cjs`, 'own'],
  ['nowhere', pc => `${pc.local}/tools/nowhere.cjs`, () => null, 'dead'],
  ['a package folder with no LocalCache', pc => `${pc.local}/tools/plain.cjs`, pc => `${pc.local}/Packages/Plain_tk2test/Local/tools/plain.cjs`, 'dead'],
  ['outside AppData, though a copy holds the same name', pc => `${pc.home}/work/z.cjs`, pc => `${pc.local}/Packages/${APP}/LocalCache/Local/work/z.cjs`, 'dead'],
  ['a folder whose name only starts like Local', pc => `${pc.home}/AppData/Localx/z.cjs`, pc => `${pc.local}/Packages/${APP}/LocalCache/Local/x/z.cjs`, 'dead'],
]);
// Elsewhere only the path as written counts: an app copy is a Windows thing.
const POSIX_PLACES = Object.freeze([
  ['the path as written', pc => `${pc.local}/tools/real.cjs`, pc => `${pc.local}/tools/real.cjs`, 'own'],
  ['a folder shaped like an app copy', pc => `${pc.local}/tools/mine.cjs`, pc => `${pc.local}/Packages/${APP}/LocalCache/Local/tools/mine.cjs`, 'dead'],
  ['nowhere', pc => `${pc.local}/tools/nowhere.cjs`, () => null, 'dead'],
]);

test('closure matrix: a line\'s class is the same in the app\'s shell and the owner\'s terminal, on Windows and elsewhere', async t => {
  for (const [platform, environment, rows] of [
    ['win32', undefined, PLACES],
    ['win32', {}, PLACES], // no LOCALAPPDATA or APPDATA: the home folder's AppData
    ['linux', undefined, POSIX_PLACES],
  ]) {
    const pc = appCopyComputer(t, { platform, environment });
    for (const [, , written] of rows) if (written(pc)) pc.put(written(pc));
    pc.write(rows.map(([, named]) => node(named(pc))));
    for (const view of ['app', 'owner']) {
      const listed = await pc.cli(['--review', '--json', '--all'], view);
      assert.equal(listed.code, 0, listed.err);
      const classOf = Object.fromEntries(JSON.parse(listed.out).items.map(item => [item.line, item.class]));
      for (const [where, named, , want] of rows) assert.equal(classOf[node(named(pc))], want, `${platform} ${JSON.stringify(environment)} ${view}: ${where}`);
    }
  }
});

// hostile LOCALAPPDATA and APPDATA values never throw and never make a missing file
// present; hostile file names never gain presence from an app copy.
test('hostile inputs: AppData folder values and line paths never throw and never mark a missing path present', t => {
  const pc = appCopyComputer(t);
  pc.put(`${pc.local}/Packages/${APP}/LocalCache/Local/tools/edit.cjs`);
  const appOnly = node(`${pc.local}/tools/edit.cjs`);
  const gone = node(`${pc.local}/tools/gone.cjs`);
  pc.write([appOnly, gone]);
  for (const shape of hostile.cases(hostile.FAMILIES)) {
    const model = pc.collect('owner', { environment: { LOCALAPPDATA: shape.text, APPDATA: shape.text } });
    const classOf = line => model.items.find(item => item.line === line).cls;
    assert.equal(classOf(gone), 'dead', `${shape.id}: a missing file stays dead`);
    assert.equal(classOf(appOnly), 'own', `${shape.id}: an unreadable folder value falls back to the home folder's AppData`);
  }
  pc.write(hostile.cases(hostile.FAMILIES).map(shape => node(`${pc.local}/tools/edit${shape.text}.cjs`)));
  const classes = model => Object.fromEntries(model.items.map(item => [item.line, item.cls]));
  const withCopy = classes(pc.collect('owner'));
  fs.rmSync(pc.toReal(`${pc.local}/Packages/${APP}`), { recursive: true });
  assert.deepEqual(withCopy, classes(pc.collect('owner')), 'an app copy never makes a hostile name present');
});
