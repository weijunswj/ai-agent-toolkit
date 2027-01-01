'use strict';

// The merge hold's rules for what it cannot read whole. A landing (toolkit-landing-reader.cjs, #1005) is
// refused, whatever program runs the words and however the shell fills them in, and an approval line
// the reader's length limit cuts (#1807) approves nothing. Where a command's lines join, and so which command a
// merge or a push belongs to, is read as its shell reads it. Every case uses a
// temporary user-state folder and a temporary git repository, and nothing here runs a command.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const gate = require('../scripts/toolkit-governance-gate.cjs');
require('./support/broken-hold-agrees.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const claude = require('../scripts/toolkit-governance-hook.cjs');
const codex = require('../scripts/toolkit-codex-helper-hook.cjs');
const { flagged } = codex;
const landing = require('../scripts/toolkit-landing-reader.cjs');
const { HostLaunches } = require('../scripts/toolkit-host-launch.cjs');
const { scriptCommands } = require('../scripts/toolkit-shell-call.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const closureGuard = { checkPullRequest: () => ({ status: 'allowed' }) };

const SHA = '62405ebd4c27859d66036e18f13c856c645d366d';
const MERGE = `pr merge 619 --merge --match-head-commit ${SHA}`;
const PUT = 'api -X PUT repos/owner/a/pulls/619/merge';

// A clone-shaped repository on a feature branch, origin on github.com, and a temporary home.
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unread-landing-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a');
  fs.mkdirSync(repo, { recursive: true });
  for (const args of [['init', '-q', '-b', 'feature'], ['remote', 'add', 'origin', 'https://github.com/owner/a.git']]) {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin');
  fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${SHA}\n`);
  fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: path.join(root, 'home') });
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  return { repo, options: { closureGuard, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') } } };
}

// Where each kind of command is read: a bash command, and a PowerShell one, in both hosts.
const BASH = [['claude', 'Bash'], ['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash']];
const POWERSHELL = [['claude', 'PowerShell'], ['codex', 'Bash']];
const decide = (ctx, [host, tool], command) => hold.decide({ cwd: ctx.repo, tool_name: tool, tool_input: { command } }, { ...ctx.options, environment: {}, host })?.deny || '';
const passing = (ctx, readers, commands) => commands.flatMap(command => readers.filter(reader => !decide(ctx, reader, command)).map(reader => `${reader.join('/')}: ${command.slice(0, 160)}`));
const refused = (ctx, readers, commands) => commands.flatMap(command => readers.map(reader => [reader, decide(ctx, reader, command)]).filter(([, deny]) => deny).map(([reader, deny]) => `${reader.join('/')}: ${command.slice(0, 160)} => ${deny.slice(0, 90)}`));

// Pull request merges the hold cannot read whole, as bash and as PowerShell read them.
const MERGES = [
  // Behind a program the hold does not know, as words and as one quoted command.
  `find . -maxdepth 0 -exec g"h" ${MERGE} \\;`,
  `find . -maxdepth 0 -exec gh 2>/dev/null ${MERGE} \\;`,
  `watch -n 1 g"h" ${MERGE}`,
  `watch 'g"h" ${MERGE}'`,
  `setsid g\\h ${MERGE}`,
  `unknown-tool --run 'g"h" ${MERGE}'`,
  `python3 -c 'import subprocess; subprocess.run(["gh", "pr", "merge", "619"])'`,
  // A git alias, set for one command or kept.
  `git -c alias.x='!g"h" ${MERGE}' x`,
  `git config alias.x '!g"h" ${MERGE}'`,
  `git config alias.pr '!gh pr'; git pr merge 619`,
  // A shell variable, a substitution or words from elsewhere, for any of the three words.
  `G=gh; $G ${MERGE}`,
  `$G ${MERGE}`,
  `G=gh; env "\${G}" ${MERGE}`,
  `A=g; $A'h' ${MERGE}`,
  `$TOOLS/$G ${MERGE}`,
  `V=merge; gh pr $V 619 --merge`,
  'gh pr $V 619 --merge',
  `V=mer; W=ge; gh pr $V$W 619`,
  'N=pr; gh $N merge 619 --merge',
  'O="-R owner/a"; gh $O pr merge 619',
  `A="${MERGE}"; gh $A`,
  'A="gh pr"; $A merge 619',
  'G=gh; P=pr; V=merge; $G $P $V 619 --merge',
  'G=gh; P=pr; V=merge; find . -exec $G $P $V 619 \\;',
  `$(echo gh) ${MERGE}`,
  `\`echo gh\` ${MERGE}`,
  'gh pr $(echo merge) 619',
  'gh pr `echo merge` 619',
  'gh pr ${V:-merge} 619',
  'gh$IFS"pr"${IFS}merge 619',
  '{g"h",pr,merge,619}',
  'for c in merge; do gh pr $c 619; done',
  'read v <<< merge; gh pr $v 619',
  'c=(pr merge 619); gh "${c[@]}"',
  'set -- pr merge 619; gh "$@"',
  `sh -c '"$0" ${MERGE}' gh`,
  `sh -c 'gh "$@"' _ pr merge 619`,
  // Words fed by another command.
  `echo ${MERGE} | xargs gh`,
  'echo merge 619 | xargs gh pr',
  'printf "pr\\nmerge\\n619" | xargs gh',
  `xargs gh <<< '${MERGE}'`,
  'echo merge | xargs -I{} gh pr {} 619',
  // Another name for gh.
  `alias g=gh; g ${MERGE}`,
  `g() { gh "$@"; }; g ${MERGE}`,
  `ln -s /usr/bin/gh /x/hub; /x/hub ${MERGE}`,
  // A script written or fed to a shell.
  `echo 'g"h" ${MERGE}' | bash`,
  `printf 'g"h" ${MERGE}' > /x/a.sh; bash /x/a.sh`,
  `trap 'g"h" ${MERGE}' EXIT`,
];
const POWERSHELL_MERGES = [
  `$g = 'gh'; & $g ${MERGE}`,
  `& $env:TOOL ${MERGE}`,
  `& ('g'+'h') ${MERGE}`,
  `& (Get-Command gh) ${MERGE}`,
  "$a = 'pr','merge','619'; gh @a",
  "$v = 'merge'; gh pr $v 619 --merge",
  `Set-Alias g gh; g ${MERGE}`,
  `cmd /c g^^h ${MERGE}`,
  `git -c alias.x='!g"h" ${MERGE}' x`,
];
// The other landings: an API merge, a write to the default branch, a repository sync and a gh alias.
const ROUTES = [
  `g"h" ${PUT}`, `G=gh; $G ${PUT}`, `watch g\\h ${PUT}`, `gh "api" ${PUT.slice(4)}`, `gh --hostname github.com ${PUT}`,
  'A=api; gh $A -X PUT repos/owner/a/pulls/619/merge',
  'gh api -X PUT repos/owner/a/pulls/619/mer"ge"', 'gh api -X PUT repos/owner/a/pulls/"619"/merge',
  'N=619; gh api -X PUT repos/owner/a/pulls/$N/merge', 'gh api -X PUT "repos/owner/a/pulls/$(echo 619)/merge"',
  'gh api -X PUT $U', 'gh api -f note="a repos/owner/a word" -X PUT $U', 'gh api -X PUT --silent "$U" -f merge_method=merge', 'gh api -X PUT "repos/owner/a/pulls/$REST"', 'B=a/merge; gh api -X POST repos/owner/$B',
  'gh api -X PUT repositories/1/pulls/619/merge', 'gh api -X POST repos/owner/a/mer"ges" -f base=main -f head=x',
  `g"h" api graphql -f query='mutation{mergePullRequest(input:{pullRequestId:"x"}){clientMutationId}}'`,
  `gh api graphql -f query='mutation{merge'"PullRequest"'(input:{pullRequestId:"x"}){clientMutationId}}'`,
  `gh api graphql -f query="mutation{\${M}(input:{pullRequestId:\\"x\\"}){clientMutationId}}"`,
  `g"h" api -X PATCH repos/owner/a/git/refs/heads/main -f sha=${SHA}`, `gh api -X PATCH repos/owner/a/git/refs/heads/$B -f sha=${SHA}`,
  'g"h" repo sync owner/a', 'gh repo "sync" owner/a', 'G=gh; $G repo sync owner/a', 'V=sync; gh repo $V owner/a',
  `g"h" alias set lp 'pr merge'`, `gh alias set lp 'pr me'"rge"`, 'gh alias set lp "pr $V"', 'gh alias import aliases.yml',
];

// The same landings in the spellings the PR 2134 review found still passing, by the rule that reads each.
const RULES = {
  // A name the command itself defines: half a landing in an alias or a function, the rest after its name.
  defined: [
    "git -c alias.m='!gh pr' m merge 5 --merge", "git config --global alias.m '!gh pr'; git m merge 5", "git config alias.g '!gh'; git g pr merge feature-x",
    "alias p='gh pr'\np merge 5", "alias g=gh p='gh pr'; p merge 5", 'g() { gh "$@"; }; g pr merge feature-x', 'gh alias set p pr; gh p merge 5 --merge', 'gh alias set --clobber p pr && gh -R owner/a p merge 5',
    'gh alias set a api; gh a -X PUT repos/owner/a/pulls/5/merge',
  ],
  // What xargs, parallel or a cmd loop puts its input in, whatever it is called.
  fed: [
    'echo merge | xargs -I% gh pr % 5', 'echo merge | xargs -n 1 -I % gh pr % 5', 'echo merge | xargs -0I@ gh pr @ 5', 'echo merge | xargs -iX gh pr X 5', 'echo merge | xargs --replace=R gh pr R 5', 'echo pr | xargs -I% gh % merge 5',
    "echo merge | xargs -I% sh -c 'echo a; gh pr % 5'", 'echo ge | xargs -I% gh pr mer% 5', 'echo merge | xargs -I% gh api -X PUT repos/owner/a/pulls/5/%', 'parallel gh {1} {2} 5 ::: pr ::: merge',
    'cmd /c "for %i in (merge) do gh pr %i 5"', 'cmd /v:on /c "set V=merge& gh pr !V! 5"', 'cmd /c "set V=merge& call gh pr %V:~0% 5"',
  ],
  // A redirection of any form between the words.
  redirected: ['>|/dev/null', '3>&-', '<&0', '3<&-', '{fd}>/dev/null', '<<< x', '< <(true)', '2>"a b"', '&>>/dev/null'].flatMap(form => [`gh pr ${form} merge 5`, `gh ${form} pr merge 5`]),
  // Another name for gh with a branch as the target, and a program's argument list.
  renamed: ['./hub pr merge feature-x --merge', 'hub pr -R owner/a merge feature-x', 'sudo hub pr merge feature-x', 'Set-Alias g gh; g pr merge feature-x', `node -e "require('child_process').spawnSync('gh',['pr','merge','5'])"`, "mapfile -t A <<< $'pr\\nmerge\\n5'; gh \"${A[@]}\""],
  // An API write whose method or path is filled in, or written as GitHub also reads it.
  api: [
    'W=merges; gh api -X POST repos/owner/a/$W -f base=main -f head=x', 'P=repos/owner/a/merges; gh api $P -f base=main', 'M=PUT; W=merge; gh api -X $M repos/owner/a/pulls/5/$W', 'O="-X PUT"; W=merge; gh api $O repos/owner/a/pulls/5/$W', 'O="-X PUT"; W=merge; gh api repos/owner/a/pulls/5/$W $O',
    'gh api -X PUT repos/owner/a/pulls/5/${X}ge', 'gh api -X PUT "repos/owner/a/pulls/5/${W}?x=1"', 'gh api -X PUT repos/owner/a/p$X/5/merge', 'gh api -X PUT repos/owner/a/pulls/5/%6Derge', 'gh api -X PUT repos/owner/a/pulls//5/merge',
    'R=heads/main; gh api -X PATCH repos/owner/a/git/refs/$R -f sha=a', 'R=refs/heads/main; gh api -X PATCH repos/owner/a/git/$R -f sha=a', 'gh api -X PATCH repos/owner/a/git/refs/heads/ma$X -f sha=a', 'gh api -X PATCH repos/owner/a/git/refs/heads%2Fmain -f sha=a',
    'M=mergePull; gh api graphql -f query="mutation { m: ${M}Request(input:{pullRequestId:\\"x\\"}){clientMutationId}}"',
  ],
  // A gh alias whose expansion is filled in or read from stdin, or that names merge anywhere.
  alias: ['gh alias set x "$MERGE"', 'gh alias set x $(cat merge.txt)', 'gh alias set x $(echo merge)', 'gh alias set x "$(cat f)"', 'gh alias set x `cat f`', "echo 'pr merge' | gh alias set x -", "gh alias set x - <<'E'\npr merge\nE", 'cat f | gh alias set x - --clobber', 'gh alias set x < f', 'gh alias set merge-notes "issue list"'],
};
// Red before: 64 of these 71 commands passed on main. Main refused four of the aliases (the first three and
// the last), which this reader's first version let through.
test('a landing is refused whatever names it, feeds it, redirects it or fills it in', t => {
  const ctx = context(t);
  for (const [rule, commands] of Object.entries(RULES)) assert.deepEqual(passing(ctx, [BASH[0], BASH[2], POWERSHELL[0]], commands), [], rule);
});

// PR 2134's later reviews (G2d L6, and its builder's first follow-up), by the rule that reads each.
const LATER = {
  // Another name for gh with the other landings.
  renamed: ['./hub api -X PUT repos/owner/a/pulls/5/merge', './hub api -iX PUT "repos/owner/a/pulls/5/merge" -f merge_method=merge', 'sudo hub api repos/owner/a/merges -fbase=main -fhead=x', './hub api --method PATCH repos/owner/a/git/refs/heads/main -f sha=a',
    'W=merge; ./hub api -X PUT repos/owner/a/pulls/5/$W', `./hub api graphql -f query='mutation{mergePullRequest(input:{pullRequestId:"x"}){clientMutationId}}'`, './hub api -X POST repos/owner/a/merge-upstream -f branch=main', './hub repo sync owner/a', './hub repo sync', 'sudo hub repo sync owner/a --force'],
  // A git alias as git reads its key: in any letter case, and from the environment.
  gitAlias: ["git -c Alias.M='!gh pr' m merge 5 --merge", "git -c alias.M='!gh pr' m merge 5", "git config --global ALIAS.m '!gh pr'; git M merge 5", "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.m GIT_CONFIG_VALUE_0='!gh pr' git m merge 5",
    "export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.m GIT_CONFIG_VALUE_0='!gh pr'; git m merge 5", "V='!gh pr' git --config-env=alias.m=V m merge 5", "git config alias.m.command '!gh pr'; git m merge 5"],
  // A name for what xargs fills in that holds {} itself.
  fed: ["echo merge | xargs -I '{}x' gh pr {}x 5", "echo merge | xargs -I 'x{}' gh pr x{} 5", 'echo merge | xargs -i{}x gh pr {}x 5', 'V=; echo merge | xargs -I X$V gh pr X 5'],
  // An API path filled in beside joined options, or behind an owner with the repository named like an API word.
  api: ['W=merges; gh api repos/owner/a/$W -fbase=main -fhead=x', 'W=merge; gh api repos/owner/a/pulls/5/$W -iX PUT', 'W=merge; gh api -iXPUT repos/owner/a/pulls/5/$W', 'W=merge; gh api repos/owner/a/pulls/5/$W -X GET -X PUT',
    'W=merge; gh api -f note="was -X GET " -X PUT repos/owner/a/pulls/5/$W', 'W=merge; gh api -X PUT repos/$O/pages/pulls/5/$W', 'O=owner; W=merge; gh api -X PUT "repos/$O/actions/pulls/5/$W"'],
  // The fork sync endpoint, written out and filled in.
  upstream: ['gh api -X POST repos/owner/a/merge-upstream -f branch=main', 'gh api repos/owner/a/merge-upstream -f branch=main', 'gh api --method POST /repos/owner/a/merge-upstream --input sync.json', 'gh api -X POST repositories/1/merge-upstream -f branch=main',
    'gh api -X POST "repos/$R/merge-upstream" -f branch=main', 'W=merge-upstream; gh api -X POST repos/owner/a/$W -f branch=main', 'g"h" api -X POST repos/owner/a/merge-"upstream" -f branch=main'],
};
// Red before: each passed on both hosts, but for the two whose graphql mutation and merge path main read.
test('a landing is refused behind a renamed gh, a git alias git reads another way and joined options, and on the fork sync endpoint', t => {
  const ctx = context(t);
  for (const [rule, commands] of Object.entries(LATER)) assert.deepEqual(passing(ctx, [BASH[0], BASH[2], POWERSHELL[0]], commands), [], rule);
  // The fork sync is on the list no approval covers.
  new hold.MergeApprovals({ registryOptions: ctx.options.registryOptions }).add([{ repository: 'owner/a', pr: 5, sha: null, session: 'fixture' }]);
  for (const reader of [BASH[0], BASH[2]]) assert.match(decide(ctx, reader, LATER.upstream[0]), /in a way an approval cannot cover/);
});

// PR 2134 G2d L7. Red before: each was refused, since the function's name could have stood for gh.
test('a function that only prints takes any words, and one that may do more does not', t => {
  const ctx = context(t);
  assert.deepEqual(refused(ctx, BASH, [
    'log() { echo "$@"; }; log "pr merge hold: rows next"', 'log() { echo "$@"; }; log pr merge hold: rows next', 'function log() { echo "[$(date +%H:%M:%S)] $*" >&2; }\nlog "repo sync starts"',
    "say () {\n  printf '%s\\n' \"$*\"\n  echo\n}\nsay pr merge notes for today; gh pr view 5", 'log() { echo "$1: ${2}"; }; log pr "merge hold"; git merge origin/main',
  ]), []);
  assert.deepEqual(refused(ctx, POWERSHELL, ['function Log { Write-Host "$args" }; Log "pr merge hold: rows next"', "function log {\n  Write-Output $args\n}\nlog 'pr merge notes'"]), []);
  assert.deepEqual(passing(ctx, [BASH[0], BASH[2]], [
    'log() { echo "$@"; }; log() { gh "$@"; }; log pr merge 5', 'log() { echo "$@"; gh "$@"; }; log pr merge 5', 'log() { echo "$@" | xargs gh; }; log pr merge 5', 'echo() { gh "$@"; }; log() { echo "$@"; }; log pr merge 5',
    'alias echo=gh; log() { echo "$@"; }; log pr merge 5', 'log() { echo "$@"; } | xargs gh; log pr merge 5', 'log() { echo "$(gh "$@")"; }; log pr merge 5', 'log() { echo "$@"; }; alias log=gh; log pr merge 5',
    'log() { echo "$@"; }; log "pr merge 5" | xargs gh', `log() { echo "$@"; }; log 'g"h" pr merge 5' | bash`, 'function log { echo `gh "$@"`; }; log pr merge 5', 'log() { echo hi; }\nfunction log { gh "$@"; }\nlog pr merge 5',
  ]), []);
  // PowerShell ends a string at a typographic quote too.
  assert.deepEqual(passing(ctx, [POWERSHELL[0]], ['function log { Write-Host "a”; gh @args; Write-Host "b" }; log pr merge 5']), []);
});

// Red before: 84 of these 87 commands passed with no approval (the brace form and the two `sh -c` forms
// were already refused), and so did the four beside an approved merge in the next test.
test('a landing the hold cannot read whole is refused, whatever runs it: a pull request or API merge, a default-branch write, a repository sync or a gh alias', t => {
  const ctx = context(t);
  assert.deepEqual(passing(ctx, BASH, [...MERGES, ...ROUTES]), []);
  assert.deepEqual(passing(ctx, POWERSHELL, POWERSHELL_MERGES), []);
});

// #1807 rows 68 and 70 (PR 2179 G2 L2), each beside its near miss. Red before: every one of the first list was
// refused as a renamed gh, with a merge word beside it or not.
test('another program\'s own api words pass, and a renamed gh whose path or gh the text gives is refused', t => {
  const ctx = context(t);
  assert.deepEqual(refused(ctx, [...BASH, ...POWERSHELL], [
    'node server.js api -X PUT "$URL"; git merge main', 'node server.js api -X PUT "$URL"', './server api -X PUT "$URL"; echo "merge done"', 'npm run api -- -X PUT "$URL"; git merge main', 'python3 client.py api --method POST "$BASE/$ID"; echo merge',
    './server api -X PUT "$BASE/$ID" --data merge.json', 'node server.js api -X PATCH "$URL"; git show-ref --heads; ls refs', 'node server.js api -X "$M" "$URL"; git merge main', 'node server.js api -X PUT "$URL"; gh pr view 5 --json mergeable',
    // A folder named repos is no path of GitHub's (PR 2206 G2 L1). Red before: each was refused.
    'cd ~/repos/app && node server.js api -X PUT "$URL"', 'cd /home/me/repos/app && node server.js api -X PUT "$URL"; git merge main', 'cd "C:/Users/me/repositories/app"; node server.js api -X PUT "$URL"', 'node --cwd=/srv/repos/app server.js api -X PUT "$URL"', 'cd "$HOME/repos/app" && node server.js api -X PUT "$URL"', 'cd C:\\src\\repos\\app; node server.js api -X PUT "$URL"',
    // Another program's host and token, and a comparison (row 79).
    'node server.js api -X PUT "$URL" --hostname localhost', 'node server.js api -X PUT "$URL" --hostname github-mock.test', 'API_TOKEN=$T node server.js api -X PUT "$URL"', '[ "$KIND" = repos ] && node server.js api -X PUT "$URL"', '$kind = "users"; node server.js api -X PUT "$URL"', 'node x.js --host $env:GH_HOST; node server.js api -X PUT "$URL"', 'if ($env:GH_TOKEN -eq $null) { node server.js api -X PUT "$URL" }', 'cmd /c "node server.js api -X PUT %URL%"',
  ]), []);
  assert.deepEqual(passing(ctx, [BASH[0], BASH[2]], [
    'U=repos/owner/a/pulls/5/merge; ./hub api -X PUT "$U"', 'W=merge; U=repos/owner/a/pulls/5/$W; ./hub api -X PUT "$U"', 'U=repos/owner/a/pulls/5/mer"ge"; ./hub api -X PUT "$U"', 'U="repos"/owner/a/pulls/5/$W; ./hub api -X PUT "$U"', 'U=/repos/owner/a/merges; ./hub api "$U" -f base=main -f head=x',
    'U=repos/owner/a/git/refs/heads/main; ./hub api -X PATCH "$U" -f sha=x', 'B=repos/owner/a/pulls/5; W=merge; ./hub api -X PUT "$B/$W"', './hub api -X PUT "repos/owner/a/pulls/5/$W"', './hub api -X PUT "$B/pulls/5/$W"; echo merge', 'node wrapper.js api -X PUT repos/owner/a/pulls/5/merge',
    'ln -s /usr/bin/gh hub; ./hub api -X PUT "$U"', 'cp "$(command -v gh)" hub && ./hub api -X PUT "$U"', 'G=/usr/bin/gh; cp $G hub; ./hub api -X PUT "$U"', 'alias g=gh; g api -X PUT "$U"', 'Set-Alias g gh; g api -X PUT "$U"', 'H=./hub; $H api -X PUT "$U"', 'gh api -X PUT "$U"',
    // The text points at GitHub by its host, a header or a merge's own field (PR 2206 G2 L1). Red before: each passed.
    './hub api -X PUT "$U" -f merge_method=squash', 'U="https://api.github.com/$X"; ./hub api -X PUT "$U"', './hub api -X PUT "$U" -H "Accept: application/vnd.github+json"', './hub api -X PUT "$U" -H "X-GitHub-Api-Version: 2022-11-28"', 'R=repos; P=pulls; U=$R/o/a/$P/5/merge; ./hub api -X PUT "$U"',
    // gh's own option and settings, and PowerShell's spaced assignment (#1807 row 79, PR 2206 G2 L6). Red before: each passed.
    './hub api -X PUT "$U" --hostname github.com', './hub api --hostname=octo.ghe.com -X PUT "$U"', 'GH_HOST=github.com ./hub api -X PUT "$U"', 'GH_TOKEN=$T ./hub api -X PUT "$U"', 'export GH_ENTERPRISE_TOKEN=$T; ./hub api -X PUT "$U"', "$R = 'repos'; $P = 'pulls'; $U = \"$R/o/a/$P/5/merge\"; ./hub api -X PUT \"$U\"",
    // PowerShell's and cmd's own ways to set them (PR 2209 G2 L1). Red before: each passed.
    '$env:GH_HOST = "github.com"; ./hub api -X PUT "$U"', "$env:GH_HOST='github.com'; ./hub api -X PUT $U", '$env:GH_TOKEN = $T; ./hub api -X PUT "$U"', '$Env:GH_ENTERPRISE_TOKEN ??= $T; ./hub api -X PUT "$U"', "$R= 'repos'; ./hub api -X PUT \"$U\"", 'cmd /c "set GH_HOST=github.com&& hub api -X PUT %U%"', 'set GH_TOKEN=%T%&& hub api -X PUT "%U%"', 'cmd /v /c "set GH_HOST=github.com&& hub api -X PUT !U!"',
    // Beside a folder named repos, and on a server of its own.
    'cd ~/repos/app && U=repos/owner/a/pulls/5/$W; ./hub api -X PUT "$U"', 'U=https://ghe.example.com/api/v3/repos/owner/a/$K/5; ./hub api -X PUT "$U"', 'U=/repos/owner/a/$K/5; ./hub api -X PUT "$U"', 'U=$B/repos/owner/a/$K/5; ./hub api -X PUT "$U"',
  ]), []);
});

// #1807 row 75 (PR 2206 G2 L2): what the shell fills in may hold any stretch of an API path, slashes included, not the
// repository alone. Red before: 28 of the first 65 commands passed on both hosts.
test('an API landing is refused whatever stretch of its path is filled in, and other API calls pass', t => {
  const ctx = context(t);
  const readers = [BASH[0], BASH[2], POWERSHELL[0]];
  // The path with each run of its parts in a variable the command sets.
  const cut = (path, call) => path.split('/').flatMap((first, from, parts) => parts.slice(from).map((last, more) => {
    const held = parts.slice(from, from + more + 1);
    return `P=${held.join('/')}; ${call([...parts.slice(0, from), '$P', ...parts.slice(from + held.length)].join('/'))}`;
  }));
  const generated = [...cut('repos/owner/a/pulls/5/merge', path => `gh api -X PUT "${path}"`), ...cut('repos/owner/a/git/refs/heads/main', path => `gh api -X PATCH "${path}" -f sha=${SHA}`)];
  assert.equal(generated.length, 49);
  assert.deepEqual(passing(ctx, readers, [...generated,
    // With nothing in the text to say what it holds, and from a substitution.
    'gh api -X PUT "$P/5/merge"', 'gh api -X PUT "$(cat path)/5/merge"', `gh api -X PATCH "$P/heads/main" -f sha=${SHA}`, `gh api -X PATCH "$P/refs/$R" -f sha=${SHA}`, 'gh api "$P/5/merge" -X PUT -f merge_method=squash',
    // Cut inside a word, beside a host, in two places, by the repository's number, and behind a renamed gh.
    'P=repos/owner/a/pulls/; gh api -X PUT "${P}5/merge"', 'P=repos/owner/a/pu; gh api -X PUT "${P}lls/5/merge"', 'P=/repos/owner/a/pulls; gh api -X PUT "https://api.github.com$P/5/merge"', 'U=api.github.com/repos/owner/a/pulls/5/merge; gh api -X PUT "https://$U"',
    'H=https://api.github.com; W=merge; gh api -X PUT "$H/repos/owner/a/pulls/5/$W"', 'P=repos/owner/a/pulls; W=merge; gh api -X PUT "$P/5/$W"', 'P=repositories/1/pulls; gh api -X PUT "$P/5/merge"', 'P=repos/owner; gh api -X POST "$P/a/merges" -f base=main -f head=x',
    'P=repos/owner; gh api "$P/a/merge-upstream" -f branch=main', 'P=repos/owner/a/pulls; ./hub api -X PUT "$P/5/merge"', `P=repos/owner/a/git/refs; ./hub api -X PATCH "$P/heads/main" -f sha=${SHA}`,
  ]), []);
  assert.deepEqual(refused(ctx, readers, [
    'P=repos/owner/a/pulls; gh api "$P/5/merge"', 'P=repos/owner/a/pulls; gh api "$P/5" --jq .merged', 'P=repos/owner/a/git/refs; gh api "$P/heads/main" --jq .object.sha', 'P=repos/owner/a/pulls; gh api -X PATCH "$P/5" -f body="merge notes"',
    'P=repos/owner/a/pulls; gh api -X PUT "$P/5/update-branch"', 'P=repos/owner/a/pulls; gh api -X POST "$P/5/comments" -f body="merge this"', 'gh api -X PUT "$B/contents/$F" -f message="merge pulls"', 'gh api -X PUT "$B/5/labels" -f note=merge', 'gh api -X DELETE "$P/heads/main"',
    'gh api -X PATCH "$B/git/refs/tags/$T" -f sha=abc', 'P=repos/owner/a/git/refs; gh api -X PATCH "$P/heads/feature-x" -f sha=abc', 'P=repos/owner/a/git/refs; gh api -X PATCH "$P/heads/feature-$X" -f sha=abc', 'P=repos/owner/a/git/refs/heads; gh api -X PATCH "$P/feature-$X" -f sha=abc', 'P=repos/owner/a/git/refs/heads; gh api -X PATCH "$P/feature/$X" -f sha=abc', 'P=git/refs/heads; gh api -X PATCH "repos/$R/$P/feature-$X" -f sha=abc', 'gh api -X PATCH "$B/issues/$N" -f body="git/refs/heads"', 'gh api -X POST "$B/git/refs" -f ref=refs/heads/x -f sha=abc',
    'node server.js api -X PUT "$B/5/merge"', 'node server.js api -X PATCH "$B/heads/main"', 'gh api -X PUT "orgs/$O/teams/$T/repos/$R" -f permission=push; echo merge pulls',
  ]), []);
});

// #1807 row 80 (PR 2209's re-review): the options that make an API call a write may stand in a variable, and then the
// path is read as it is with the method written out. Red before: 254 of the 552 generated commands passed.
test('an API landing with its method in a variable is refused whenever the method written out is', t => {
  const ctx = context(t);
  const starts = path => [...path].flatMap((letter, at) => (at > 5 ? [[path.slice(0, at), path.slice(at)]] : []));
  const landings = { PUT: ['repos/o/a/pulls/5/merge'], PATCH: ['repos/o/a/git/refs/heads/main'], POST: ['repos/o/a/merges', 'repos/o/a/merge-upstream'] };
  const holders = [`O="-X METHOD"; gh api $O "PATH"`, `O=-XMETHOD; gh api $O "PATH" --silent`, `O="--method LOWER"; gh api "PATH" $O`, `O="-X LOWER"; gh api $O --silent "PATH"`];
  const kept = []; let written = 0;
  for (const [method, paths] of Object.entries(landings)) for (const [head, tail] of paths.flatMap(starts)) for (const [held, path] of [[head, `\${P}${tail}`], [tail, `${head}\${P}`], [head.replace(/\/$/, ''), `$P${head.endsWith('/') ? '/' : ''}${tail}`]]) {
    if (path === '$P' + tail && !tail.startsWith('/')) continue;
    if (!decide(ctx, BASH[0], `P=${held}; gh api -X ${method} "${path}" -f sha=x`)) continue;
    written += 1;
    for (const holder of holders) { const command = `P=${held}; ${holder.replace('METHOD', method).replace('LOWER', method.toLowerCase()).replace('PATH', () => path)}`; if (!decide(ctx, BASH[0], command)) kept.push(command); }
  }
  t.diagnostic(`${written} written-out forms refused, ${kept.length} of ${written * holders.length} pass with the method hidden`);
  assert.ok(written > 100,`only ${written} of the written-out forms are refused`);
  assert.deepEqual(kept, []);
  const readers = [BASH[0], BASH[2], POWERSHELL[0]];
  assert.deepEqual(passing(ctx, readers, [
    'O="-X PUT"; P=repos/o/a/pulls/; gh api $O "${P}5/merge"', 'O="-X PUT"; P=repos/o/a/pulls; gh api $O "$P/5/merge"', 'O=-X; M=PUT; gh api $O $M "${P}5/merge"', 'gh api "${P}5/merge" $O; O="-X PUT"', 'O="-X PUT"; P=repos/o/a/pulls/; gh api -i $O "${P}5/merge"',
    'O="-X PUT"; W=merge; gh api $O https://api.github.com/repos/o/a/pulls/5/$W', 'O="-X PUT"; ./hub api $O "${P}5/merge"; P=repos/o/a/pulls/', 'O=(-X PUT); gh api "${O[@]}" "${P}5/merge"', 'O="-X PATCH"; P=repos/o/a/git/refs/; gh api $O "${P}heads/main" -f sha=a',
  ]), []);
  assert.deepEqual(refused(ctx, readers, [
    'O="--paginate"; P=repos/o/a/pulls/; gh api $O "${P}5/comments"', 'gh api $O "${P}5" --jq .merged', 'gh api $URL a/b', 'P=repos/o/a/; gh api $O "${P}issues/5" ; git merge main', 'gh api "$P" --jq ".a/b"; echo merge', 'gh api $O "${P}5/files"; git merge main', 'gh api "$U" "$X/y"; git merge main', 'gh api $O "${P}heads"; git merge main', 'gh api $O "${P}feature-x" -f sha=a',
  ]), []);
});

// #1807 row 86 (PR 2215 G2 L2). Red before: an option whose value stood beside the variable hid the path behind it.
test('an API landing with its method in a variable is read past the options beside it', t => {
  const ctx = context(t);
  const readers = [BASH[0], BASH[2], POWERSHELL[0]];
  const options = ['-H "Accept: x"', '--jq .x', '-q .x', '-t x', '--template "{{.x}} y"', '--cache 1h', '-p x -H "Accept: x"', '-f sha=x', '--input body.json', '--'];
  const landings = [['PUT', '$P/5/merge'], ['PUT', '${P}5/merge'], ['PATCH', '$P/heads/main'], ['POST', '$P/merges'], ['PUT', 'repos/o/a/pulls/5/merge']];
  assert.deepEqual(passing(ctx, readers, landings.flatMap(([method, path]) => options.flatMap(option => [
    `O="-X ${method}"; gh api $O ${option} "${path}"`, ...(option === '--' ? [] : [`O="-X ${method}"; gh api ${option} $O "${path}"`, `O="-X ${method}"; gh api ${option} "${path}" $O`, `O="-X ${method}"; gh api "${path}" $O ${option}`]),
  ]))), []);
  // Reads, and writes that land nothing, beside the same options.
  assert.deepEqual(refused(ctx, readers, [
    'gh api $O -H "Accept: x" "${P}5/files"; git merge main', 'gh api -H "Accept: application/vnd.github+json" "$URL"; git merge main', 'gh api -H "Accept: $A" "$P/5/merge"', 'gh api "$P/5/merge" -H "Accept: $A"', 'gh api "$URL" --jq .merged -H "A: b/c"',
    'gh api "$URL" -X PATCH -f body="$B"; git merge main', "gh api --paginate \"$URL\" --jq '.[] | .merge_commit_sha'", 'gh api repos/o/a/issues/5/comments -f body="$B" $OPTS; git merge main',
  ]), []);
});

// #1807 row 93 (PR 2227 G2 L3): a quoted option value may hold a pipe or a semicolon, which is text to gh and never
// ends its command.
test('an API landing in a variable is refused whatever a quoted option value beside it holds', t => {
  const ctx = context(t);
  const readers = [BASH[0], BASH[2], POWERSHELL[0]];
  const values = [`--jq '.[] | .x'`, '--jq ".x; .y"', `-q '.a | .b; .c'`, `-H 'a | b'`, `--template '{{.x}} | ; y'`, `-f 'a=b | c'`, `-f "a=b; c"`, `--jq='.[] | .x'`, `-q'.a|.b'`,
    // PR 2273 G2 M1: a backslash outside quotes and inside $'...' keeps the next character, a quote or a separator, in the word.
    String.raw`--jq '.a'\''x | .b'`, String.raw`--jq '.a'\''; .b'`, String.raw`--jq $'.a\' | .b'`, String.raw`--jq .a\|.b`, String.raw`--jq .a\;.b`, String.raw`--jq ".a\" | .b"`, String.raw`-H a\'b' | 'c`];
  const landings = [['PUT', '"$P/5/merge"'], ['PUT', '"${P}5/merge"'], ['PATCH', '"$P/heads/main"'], ['POST', '"$P/merges"'], ['PUT', '$P/5/merge']];
  assert.deepEqual(passing(ctx, readers, landings.flatMap(([method, path]) => values.flatMap(value => [
    `gh api -X ${method} ${value} ${path}`, `gh api ${value} -X ${method} ${path}`, `gh api -X ${method} ${path} ${value}`, `O="-X ${method}"; gh api $O ${value} ${path}`,
  ]))), []);
  // Reads beside the same values still pass.
  assert.deepEqual(refused(ctx, readers, [
    `gh api --jq '.[] | .x' "$P/5/comments"`, `gh api --jq '.[] | .x; .y' "$P/5"`, `gh api -H 'a | b' "$URL" --jq '.x | .y'`, `gh api --template '{{.x}} | ; y' "$P/5/files"`, `gh api --paginate "$URL" -q '.[] | .sha'`,
    String.raw`gh api --jq '.a'\''x | .b' "$P/5/comments"`, String.raw`gh api --jq .a\|.b "$P/5"`, String.raw`gh api --jq $'.a\' | .b' "$URL"`,
  ]), []);
});

// #1807 row 115 (PR 2273 G2 M3): the shell takes no quote in a comment or a heredoc's body, so an apostrophe there pairs with
// none of the command's. Red before: each of the first two lists passed.
test('an API landing in a variable is refused whatever quote a comment or a heredoc before it holds', t => {
  const ctx = context(t);
  const bash = [BASH[0], BASH[2]];
  const land = `gh api -X PUT --jq '.a | .b' "$P/5/merge"`;
  const doc = (opener, body, end = 'EOF') => `cat <<${opener} > notes.md\n${body}\n${end}\n`;
  assert.deepEqual(passing(ctx, bash, [
    `# land the PR's head\n${land}`, `echo ready # it's ready\n${land}`, `echo a;# it's\n${land}`, `(# it's\n${land})`, `# say "\n${land}`, `# it's\r\n${land}`,
    // A comment's last backslash joins no line.
    `# land the PR's head \\\n${land}`, `echo a # it's \\\n${land}`,
    `${doc('EOF', "it's here")}${land}`, `${doc("'EOF'", "it's here")}${land}`, `${doc('"E F"', "it's here", 'E F')}${land}`, `${doc('\\EOF', "it's here")}${land}`, `${doc('-EOF', "\tit's here", '\tEOF')}${land}`,
    `cat <<A <<B\nit's\nA\nisn't "\nB\n${land}`, `${doc('EOF', 'say "')}${land}`,
    // The document may stand in a substitution, its own text may hold one, and it may be a script itself.
    `gh pr comment 5 --body "$(cat <<'EOF'\nit's :) here\nEOF\n)"; ${land}`, `cat <<EOF\nit's $(${land})\nEOF`, `bash <<'EOF'\n# it's\n${land}\nEOF`, `bash <<'EOF'\n${land}\nEOF`,
    `x=$(echo "it's" # isn't\n); ${land}`,
  ]), []);
  // A backtick span ends at its own backtick whatever quote stands open in it, and a marker may hold a separator (refused before, too).
  assert.deepEqual(passing(ctx, bash, [`\`'\`\n${land}`, `echo "\`'\\''\`"; ${land}`, `echo "\`$(\`"; ${land}`, `echo \`echo a # it's\`; ${land}`, `cat <<'a|b'\nit's\na|b\n${land}`, `echo \\<<<\\|; ${land}`]), []);
  // PowerShell's comments and here-strings.
  assert.deepEqual(passing(ctx, [POWERSHELL[0]], [
    `# land the PR's head\n${land}`, `<# the PR's\nhead #>\n${land}`, `$body = @"\nit's here\n"@\n${land}`, `$body = @'\nsay "\n'@\n${land}`, `# land the PR's head \`\n${land}`,
  ]), []);
  // Reads beside the same comments and documents pass, and so does a # that starts no comment.
  const read = `gh api --jq '.a | .b' "$P/5/comments"`;
  assert.deepEqual(refused(ctx, [...bash, POWERSHELL[0]], [
    `# land the PR's head\n${read}`, `# land the PR's head \\\n${read}`, `${doc("'EOF'", "it's here")}${read}`, `gh pr comment 5 --body "$(cat <<'EOF'\nit's :) merge | later\nEOF\n)"; ${read}`, `echo a#b 'c | d'; ${read}`,
  ]), []);
});

// #1807 row 117 (PR 2273 G2 L3): two backslashes are one kept backslash, so the $'...' after them is a quote of its own, and
// a backslash is plain text to PowerShell. Red before: the first three of the first list and the first of the second passed.
test('an API landing in a variable is refused whatever backslashes stand before a quote', t => {
  const ctx = context(t);
  const land = value => `gh api -X PUT --jq ${value} "$P/5/merge"`;
  assert.deepEqual(passing(ctx, [BASH[0], BASH[2]], [String.raw`\\$'.a\' | .b'`, String.raw`x\\$'.a\' | .b'`, String.raw`\\\\$'.a\' | .b'`, String.raw`$$'.a | .b'`].map(land)), []);
  assert.deepEqual(passing(ctx, [POWERSHELL[0], BASH[2]], [
    String.raw`gh api -X PUT -f "p=C:\x\" --jq ".a | .b" "$P/5/merge"`, String.raw`gh api -X PUT -f 'p=C:\x\' --jq '.a | .b' "$P/5/merge"`, 'gh api -X PUT -f "a=`"" --jq ".a | .b" "$P/5/merge"', 'gh api -X PUT -f "a="" b" --jq ".a | .b" "$P/5/merge"',
  ]), []);
  assert.deepEqual(refused(ctx, [POWERSHELL[0], BASH[0], BASH[2]], [String.raw`gh api -f "p=C:\x\" --jq ".a | .b" "$P/5/comments"`, String.raw`gh api --jq \\$'.a\' | .b' "$P/5/comments"`]), []);
});

// #1807 row 116 (PR 2273 G2 M4): the shell joins a line continuation inside a word, so the folder a merge runs in is read from the
// joined words too. Red before: each merge landed, but for the shortened options, which were refused as unread.
test('a merge that moves its folder by a word cut by a line continuation, or a shortened option, is refused', t => {
  const ctx = context(t);
  const merge = `gh pr merge 618 --merge --match-head-commit ${SHA}`;
  const approve = () => new hold.MergeApprovals({ registryOptions: ctx.options.registryOptions }).add([{ repository: 'owner/a', pr: 618, sha: null, session: 'fixture' }]);
  approve();
  const moved = ['sudo --ch\\\ndir ../x', 'sudo --chdir\\\n=../x', 'sudo -\\\nD ../x', 'env --ch\\\ndir=../x', 'env -\\\nC ../x', 'c\\\nd ../x &&', 'pu\\\nshd ../x;', 'export GH_RE\\\nPO=o/r;', 'sudo --ch\\\r\ndir ../x', 'env --ch ../x', 'env --chd=../x', 'sudo --chd ../x', 'sudo --chr /x'];
  assert.deepEqual(moved.flatMap(lead => [BASH[0], BASH[2]].filter(reader => !/changes folder or GH_REPO first/.test(decide(ctx, reader, `${lead} ${merge}`))).map(reader => `${reader.join('/')}: ${lead}`)), []);
  // A continuation or a shortened option that moves nothing keeps the merge readable (each with its own approval, which a merge uses up).
  assert.deepEqual(['sudo --us\\\ner me', 'timeout --sig KILL 5', 'sudo -u \\\n me'].filter(lead => { approve(); return decide(ctx, BASH[0], `${lead} ${merge}`); }), []);
});

// #1807 row 115: a comment ends at its line's end whatever character stands there, an escaped backslash joins no line, and a
// backtick or a caret there joins lines in another shell only, so the next line is a command of its own. Red before: the line was
// joined to the one before it, and each push in the first two lists was read as a comment's words or as words that echo prints.
test('a push on the line after one its shell does not go on from is refused', t => {
  const ctx = context(t);
  const push = 'git push origin HEAD:main';
  assert.deepEqual(passing(ctx, [BASH[0], BASH[2]], ['# land it \\\n"g"it push origin HEAD:main', 'echo ready # now \\\ngit push origin HEAD:ma"in"', `echo \`date\`\n${push}`, `echo C:\\\\x\\\\\n${push}`]), []);
  assert.deepEqual(passing(ctx, [BASH[0]], [`echo ready ^\n${push}`]), []);
  // Each shell's own mark still joins a push, and so does a script's of another shell.
  assert.deepEqual(passing(ctx, [BASH[0]], ['git push \\\norigin HEAD:main', "pwsh -c 'git push origin `\nHEAD:main'"]), []);
  assert.deepEqual(passing(ctx, [POWERSHELL[0]], ['git push origin `\nHEAD:main', "bash -c 'git push origin HEAD:ma\\\nin'"]), []);
  assert.deepEqual(refused(ctx, [BASH[0], BASH[2]], ['# land it \\\ngit status', 'echo "a # b \\\nc"', 'echo `date`\ngit status', 'x=`date`\ngit push origin feature', 'git push \\\norigin feature']), []);
  assert.deepEqual(refused(ctx, [POWERSHELL[0]], ['git push `\norigin feature', 'Set-Location C:\\x\\\ngit status']), []);
});

// #1807 row 113 (PR 2273 G2 L2): a gh command with its repository before its subcommand is as plain as one with it after, so
// its words do not make a landing of the fields an awk program prints. Red before: each read of awk's was refused.
test('a read-only gh command piped into a text tool is no landing, wherever its repository stands', t => {
  const ctx = context(t);
  const programs = [`awk -F, '{print $1" | "$2}'`, `awk -F, '{print $1 $2}'`, `awk '{print $1, $2, $3}' | sort`, `perl -lane 'print $F[0], $F[1]'`];
  assert.deepEqual(refused(ctx, [...BASH, POWERSHELL[0]], ['--repo o/r', '-R o/r', '--repo=o/r', '--hostname github.com -R o/r', '-R "$R"'].flatMap(option => programs.flatMap(program => [
    `gh ${option} pr checks 5 | ${program}; echo merge`, `git merge x; gh ${option} pr list | ${program}`, `for n in 5 6; do gh ${option} pr checks $n | ${program}; done; echo merge`,
  ]))), []);
  // A hole beside gh's own words still counts.
  assert.deepEqual(passing(ctx, BASH, ['A="gh --repo o/r pr"; $A merge 7', 'export A="gh --repo o/r pr" b; $A merge 7', 'gh --repo o/r pr $V 7', 'gh --repo o/r pr view 5; A="gh"; B="pr merge"; $A $B 7', 'A="-R o/r pr"; gh $A merge 7']), []);
});

// #1807 row 82 (PR 2209's re-review): gh fills in the name of the folder's own branch, which may be the default one. Red
// before: each of the first list passed.
test('a write to the branch gh itself fills in waits like one to a branch that may be main', t => {
  const ctx = context(t);
  const readers = [BASH[0], BASH[2], POWERSHELL[0]];
  assert.deepEqual(passing(ctx, readers, [
    'gh api -X PATCH "repos/{owner}/{repo}/git/refs/heads/{branch}" -f sha=a', 'gh api -X PATCH repos/{owner}/{repo}/git/refs/heads/{branch} -f sha=a', 'gh api -X PATCH repos/:owner/:repo/git/refs/heads/:branch -f sha=a', 'gh api --method PATCH "/repos/o/a/git/refs/heads/{branch}" -F force=true', 'P=repos/o/a/git/refs; gh api -X PATCH "$P/heads/{branch}" -f sha=a',
    './hub api -X PATCH repos/o/a/git/refs/heads/{branch} -f sha=a', 'gh api repos/o/a/git/refs/heads/{branch} -f sha=a', 'O="-X PATCH"; gh api $O "repos/{owner}/{repo}/git/refs/heads/{branch}"', 'gh api -X PATCH "repos/{owner}/{repo}/git/refs/heads%2F{branch}" -f sha=a',
  ]), []);
  assert.deepEqual(refused(ctx, readers, [
    'gh api "repos/{owner}/{repo}/git/ref/heads/{branch}" --jq .object.sha', 'gh api "repos/{owner}/{repo}/branches/{branch}"', 'gh api -X DELETE "repos/{owner}/{repo}/git/refs/heads/{branch}"', 'gh api -X PATCH "repos/{owner}/{repo}/git/refs/heads/feature-{branch}" -f sha=a', 'gh api -X PATCH "repos/{owner}/{repo}/git/refs/heads/{branch}-x" -f sha=a',
    'gh api -X PUT "repos/{owner}/{repo}/branches/{branch}/protection" --input b.json', 'gh api "repos/{owner}/{repo}/commits/{branch}/check-runs"; git merge main', 'gh api -X PUT "repos/{owner}/{repo}/contents/a.md?ref={branch}" -f message="merge pulls"', 'gh api -X POST repos/{owner}/{repo}/statuses/{branch} -f state=success', 'gh api -X PATCH "repos/{owner}/{repo}/git/refs/tags/{branch}" -f sha=a',
  ]), []);
});

// A variable's letters in a printed string are read one way only. Red before: each variable more took twice as
// long, so a string of 30 that never closes held the check far past its own time.
test('a printed string of many variables that never closes is read at once', t => {
  const ctx = context(t);
  hostile.quick(assert, command => assert.match(decide(ctx, BASH[0], command), /may merge a pull request/), `log() { echo "${'$a0'.repeat(30)}; }; log pr merge 5`, 10000);
});

// Codex's quick screen decides which calls are refused when a check stalls, and mayMerge which are when
// it fails, so neither may be narrower than the hold.
test('the screens for a stalled or failed merge check catch every landing the hold cannot read whole', () => {
  // Words a program feeds to gh stand nowhere in the text (PR 2134 G2d L9). Red before: both screens missed
  // some of these, and Codex's more.
  const fed = ['cat words | xargs gh pr', 'cat words | xargs gh pr --repo owner/a', 'cat words | xargs -I{} gh pr {} 5', 'cat words | parallel gh pr', 'xargs gh pr < words', 'cat words | xargs -IX gh pr X 5'];
  assert.deepEqual(fed.filter(command => !landing.mayHoldUnreadLanding(command)), [], 'the reader refuses each');
  const missed = [...MERGES, ...POWERSHELL_MERGES, ...ROUTES, ...Object.values(RULES).flat(), ...Object.values(LATER).flat(), ...fed].flatMap(command => {
    const call = { tool_name: 'Bash', tool_input: { command } };
    return [...(flagged(call) ? [] : [`flagged: ${command}`]), ...(hold.mayMerge(call) ? [] : [`mayMerge: ${command}`])];
  });
  assert.deepEqual(missed, []);
});

// #1807 rows 67 and 69 (PR 2179 G2 L1): with the merge hold unable to load, each hook decides with a screen of
// its own. Red before: the write passed on both hosts.
const REF_WRITES = [
  `gh api graphql -f query='mutation{updateRef(input:{refId:"x",oid:"${SHA}"}){clientMutationId}}'`, `gh api graphql -f query='mutation{updateRefs(input:{repositoryId:"x",refUpdates:[]}){clientMutationId}}'`,
  `gh api graphql -f query='mutation{update'"Ref"'(input:{refId:"x"}){clientMutationId}}'`, 'M=update; gh api graphql -f query="mutation { m: ${M}Ref(input:{refId:\\"x\\"}){clientMutationId}}"',
  `gh api graphql -f query='mutation{enqueuePullRequest(input:{pullRequestId:"x"}){clientMutationId}}'`,
  `R=heads/main; gh api -X PATCH repos/owner/a/git/refs/$R -f sha=${SHA}`, `R=refs/heads/main; gh api -X PATCH repos/owner/a/git/$R -f sha=${SHA}`, `R=main; gh api repos/owner/a/git/refs/"$R" -X PATCH -f sha=${SHA}`,
  `G=git; gh api -X PATCH repos/owner/a/$G/refs/heads/main -f sha=${SHA}`, `gh api -X PATCH "repos/owner/a/git/refs/$(cat ref)" -f sha=${SHA}`, `gh api -X PATCH repos/owner/a/git/refs/\`cat ref\` -f sha=${SHA}`,
  `gh api -X PATCH repos/owner/a/git/refs/heads%2Fmain -f sha=${SHA}`, `gh api -X PATCH repos/owner/a/gi%74/refs%2fheads/main -f sha=${SHA}`, `cmd /c "gh api -X PATCH repos/owner/a/git/refs/%R% -f sha=${SHA}"`,
  // PR 2206 G2 M1. Red before: the screen reads the call as JSON, where a line break, a return and a tab are a
  // backslash and a letter, so a word right after one was not read as that word.
  ...['\n', '\t', '\r\n', '\n\t', '\\n', '\\t'].flatMap(gap => ['updateRef', 'updateRefs', 'enqueuePullRequest', 'update\'"Ref"\''].map(field => `gh api graphql -f query='mutation {${gap}${field}(input:{refId:"x"}){clientMutationId}}'`)),
  `gh api graphql -f query='mutation {\n  a: viewer\n\tup\\\ndateRef(input:{refId:"x"}){clientMutationId}}'`, 'M=update\ngh api graphql -f query="\nmutation {\n\t${M}Ref(input:{refId:\\"x\\"}){clientMutationId}}"',
  `R=heads/main\ngh\tapi -X PATCH repos/owner/a/git/refs/$R -f sha=${SHA}`, 'gh repo\tsync owner/a', 'cat words |\nxargs gh pr', "cat words | xargs -I{} sh -c '\ngh pr {} 5'", "cat words | xargs -I{} sh -c '\n  gh -R owner/a pr {} 5'", "cat words | xargs -IX sh -c '\ngh pr X 5'",
  // Half a word that xargs completes, a gh alias or an API write it fills in, and the same under another name (PR 2209 G2 M2). Red before: each passed.
  ...['gh pr me{} 5', 'gh -R owner/a pr me{} 5', 'gh pr -R owner/a m{}e 5', 'gh alias {} 5', 'gh alias set a {}', 'gh alias import {}', 'gh pr me`cat {}` 5', 'gh api -X PUT {}', 'gh api --method=PUT repos/owner/a/pulls/5/{}', 'gh api -X PUT repos/owner/a/pulls/{} -f sha=x', 'gh api -X {} repos/owner/a/pulls/5/m{}'].flatMap(line => ["\n", 'echo a\n  '].map(start => `cat words | xargs -I{} sh -c '${start}${line}'`)),
  ...['-IX', '-I X', '-n 1 -I X', '-iX', '--replace=X'].map(name => `cat words | xargs ${name} sh -c '\n  gh pr meX 5'`), "cat words | xargs -I item sh -c '\n  gh pr meitem 5'", "cat words | xargs -I% sh -c '\n  gh -R owner/a alias % 5'",
  // An API merge xargs completes by the shell's own words, before a query, by a substitution or with the method in any letters (#1807 row 83). Red before: each passed.
  ...['gh api -X PUT "$@"', 'gh api -X PUT $(cat w)', 'gh api --method=Put "$1"', 'gh api -X post repos/owner/a/m$1 -f base=main', ...['"$@"', 'm$*', 'm"$@"', '"$1"?x=1', '"${1}?x=1"', '$(cat w)', '"$(cat w)?x=1"', '`cat w`'].map(last => `gh api -X PUT repos/owner/a/pulls/5/${last}`), 'gh api -X PUT "repos/owner/a/pulls/5/$1#x"', 'gh api -X put repos/owner/a/pulls/5/"$1"'].map(line => `cat w | xargs -n1 sh -c 'echo a\n  ${line}' _`),
  // The path filled in at two places, and with a slash doubled.
  `G=git; H=heads; gh api -X PATCH repos/owner/a/$G/refs/$H/main -f sha=${SHA}`, `G=git/refs; gh api -X PATCH repos/owner/a/$G/heads/main -f sha=${SHA}`, `gh api -X PATCH repos/owner/a/\${G:-git}/refs/h$H/main -f sha=${SHA}`,
  // Filled in by the shell's own words or by find (#1807 row 77), or at its start. Red before: the first three passed.
  `set -- git; gh api -X PATCH "repos/owner/a/$@/refs/heads/main" -f sha=${SHA}`, `set -- git; gh api -X PATCH "repos/owner/a/$*/refs/heads/main" -f sha=${SHA}`, `find heads -type f -exec gh api -X PATCH repos/owner/a/git/refs/{} -f sha=${SHA} \\;`,
  `P=repos/owner/a/git/refs; gh api -X PATCH "$P/heads/main" -f sha=${SHA}`, `P=repos/owner/a/git/refs/heads; gh api -X PATCH "$P/main" -f sha=${SHA}`,
  `R=/refs/heads/main; gh api -X PATCH repos/owner/a/git$R -f sha=${SHA}`, `gh api -X PATCH repos/owner/a/git//refs/heads/main -f sha=${SHA}`, `gh api -X PATCH repos/owner/a/$G//refs//$H/main -f sha=${SHA}`,
];
// What the hold itself does not read either, where the short check is the wider one: a half word with no landing word in
// the text, and one after an option that takes a value (PR 2209 fix round 1).
const ODD_FED = ['gh p{} 5', 'gh repo s{}c owner/a', 'gh pr --subject x me{} 5', 'gh --subject x pr me{} 5'].map(line => `cat words | xargs -I{} sh -c 'echo a\n  ${line}'`);
// Each hook keeps its own copy of that screen, since a module they share may be what failed to load: a copy changed
// alone would leave one host narrower than the other.
test('both hooks screen a merge hold that cannot load with the same lines', () => {
  const copied = file => ['^const LANDS = .*$', '^const GH_OPTIONS = .*$', '^const GH_WORD = .*$', ...['API_WORDS', 'API_METHOD', 'WORD_END', 'FED_PULL', 'FED_BRANCH', 'FED_PATH', 'FED_API', 'filled'].map(name => `^const ${name} = .*$`), '^const PLAIN_GH = .*$', '^function fedGh\\(text\\) \\{\\n[\\s\\S]*?\\n\\}$', '^const FED_NAME = .*$', '^const named = .*$', '^const API_WRITE = .*$', '^const brokenLines = .*$','^const FILLED_REF = .*$', '^const FILLED_FIELD = .*$', '^const landsIn = .*$', '^function mentionsMergeOrPush\\(input\\) \\{\\n[\\s\\S]*?\\n\\}$']
    .map(line => new RegExp(line, 'm').exec(fs.readFileSync(path.join(__dirname, '..', 'scripts', file), 'utf8').replace(/\r\n/g, '\n'))?.[0]);
  assert.ok(copied('toolkit-governance-hook.cjs').every(Boolean));
  assert.deepEqual(copied('toolkit-codex-helper-hook.cjs'), copied('toolkit-governance-hook.cjs'));
});

test('with the merge hold unable to load, a write to a branch\'s ref is refused on both hosts, and ordinary reads pass', async t => {
  const ctx = context(t);
  assert.deepEqual(passing(ctx, [BASH[0], BASH[2]], REF_WRITES), [], 'the hold itself refuses each');
  // Every way to fill in the parts of a ref's path: what the hold refuses, the screens refuse.
  const paths = ['git', '$G', 'git$X', 'g$X', '${G:-git}', '$(echo git)'].flatMap(git => ['/refs', '/$R', '$R', '/re$X', '/$X$R', '//refs', ''].flatMap(refs => ['/heads', '/$H', '/h$X', '$H', '%2Fheads', ''].flatMap(heads => ['/main', '/$B', '$B'].map(branch => `${git}${refs}${heads}${branch}`))));
  const filled = paths.map(one => `gh api -X PATCH "repos/owner/a/${one}" -f sha=x`).filter(command => decide(ctx, BASH[0], command));
  assert.ok(filled.length > 200, `the hold refuses only ${filled.length} of the generated ref writes`);
  // That screen reads the whole call, folder included, so it runs in one whose path names no landing.
  const away = os.tmpdir();
  assert.doesNotMatch(JSON.stringify(away), /merge|push/i);
  const broken = { decide() { throw new Error('boom'); }, mayMerge() { throw new Error('boom'); } };
  const held = require.resolve('../scripts/toolkit-merge-hold.cjs');
  const whole = require.cache[held].exports;
  t.after(() => { require.cache[held].exports = whole; });
  require.cache[held].exports = broken;
  const hosts = { claude: call => claude.respond('PreToolUse', call, { environment: {}, ...ctx.options, mergeHold: broken }), codex: call => codex.decide(call, {}) };
  const screened = JSON.parse(fs.readFileSync(path.join(__dirname, 'hook-pack', 'corpus', 'fault.json'), 'utf8')).rows.filter(row => /^FAULT\.hold-throws-(?:ordinary-gh|gh-read-on-a-later-line|folder-beside-api-read|ordinary-api)$/.test(row.id)).map(row => row.payload.tool_input.command);
  assert.equal(screened.length, 4);
  for (const [host, answer] of Object.entries(hosts)) {
    const stopped = async commands => {
      const found = [];
      for (const command of commands) if (/merge check failed/.test((await answer({ cwd: away, tool_name: 'Bash', tool_input: { command } }))?.hookSpecificOutput?.permissionDecisionReason || '')) found.push(command);
      return found;
    };
    for (const writes of [REF_WRITES, filled, ODD_FED]) { const found = new Set(await stopped(writes)); assert.deepEqual(writes.filter(command => !found.has(command)), [], `${host} lets through`); }
    assert.deepEqual(await stopped([
      // The lines of the hook pack rows that run with the hold unable to load.
      ...screened,
      'gh api repos/owner/a/pulls/5 --jq .state', 'gh api "repos/$O/$R/git/ref/heads/$B"', 'gh api "repos/$O/$R/git/refs/tags/$T"', 'gh api "repos/$O/$R/git/trees/$SHA?recursive=1"', 'gh api "repos/$O/$R/commits/$SHA"',
      'gh api repos/owner/a/git/refs -f ref="refs/heads/$B" -f sha=abc', 'cat "$ROOT/.git/$F"', 'cat .git/refs/$B', 'curl https://raw.githubusercontent.com/o/api/refs/heads/main/a.md', 'npm run api -- --ref "$B"',
      // A line's end is a command's end: the next line's words are its own.
      // #1807 row 78 (PR 2206 G2 L5). Red before: each of these but the one after a return was refused.
      ...['gh -R owner/a issue list', 'gh --version', '  gh pr view 5', 'x=$(gh pr view 5 --json title)', 'gh pr -R owner/a view 5', 'gh --repo "$R" pr view 5', '\r\ngh pr view 5', 'gh pr update-branch 5', 'gh alias list', 'x=`gh pr list`', 'gh alias set co "pr checkout"', 'gh repo view owner/a'].map(next => `git ls-files | xargs wc -l\n${next}`),
      // The same by the shell's own words, with a query: reads.
      ...['gh api repos/owner/a/pulls/"$1"?x=1 --jq .state', 'gh api repos/owner/a/pulls/$(cat w)'].map(line => `ls | xargs -n1 sh -c 'echo a\n  ${line}' _`),
      // What xargs fills in is no landing: a read, and the text of a write whose path is written out.
      ...['gh api repos/owner/a/pulls/{} --jq .state', 'gh api -X POST repos/owner/a/issues/5/comments -f body={}'].map(line => `ls | xargs -I{} sh -c '\n${line}'`),
      "ls | xargs -I{} sh -c '\n  gh pr view {} --json title'", "ls | xargs -I item sh -c '\n  gh pr view item\n  gh issue list'",
      'ls "$X/heads/"; gh api repos/owner/a/pulls/5', 'ls "$(dirname "$0")/heads/"; gh api repos/owner/a/pulls/5', 'ls "$X/heads/main"; gh api -X GET repos/owner/a/pulls/5 --jq .state', 'find . -name "*.json" -exec gh api repos/owner/a/contents/{} \\;',
      'git ls-files | xargs wc -l\ngh pr view 5 --json title', 'git ls-files | xargs wc -l\ngh api "repos/$O/$R/issues/5"', 'cd repo\nnpm run sync', 'echo "The `git` tool and its api"', 'gh api repos/owner/a/pulls/5\n\tgh api "repos/$O/$R/git/matching-refs/heads/$B"', `gh api graphql -f query="{ repository(owner: \\"$O\\", name: \\"$R\\") { id } }"`,
    ]), [], `${host} refuses`);
  }
});

// Calls that hide a part while the merge hold gives no answer, by where the part comes from, each beside its nearest twins, which
// run with the hold's file gone (a hold that only throws is asked for its own wider short check first). A held one names GitHub
// or git, or starts a program or a shell, with a part that nobody can read.
const HIDING = {
  'a value': [['V=$(cat w); gh pr $V 5', 'read V < w; gh pr "$V" 5 --squash', 'C="gh pr"; $C $V 5', 'G=$(cat w); $G pr $V 5', 'A=me; B=rge; gh pr $A$B 5', 'for v in $(cat w); do gh pr $v 5; done', 'set -- $(cat w); gh "$@"', 'mapfile -t A < w; gh "${A[@]}"', 'V=$(cat w); git $V origin main', 'V=$(cat w); git -C sub $V origin main', 'V=$(cat w); /usr/bin/git $V', 'V=$(cat w); env git $V origin main', 'G=git; $G $V origin main', 'git -c alias.x="$V" x', 'git `cat w` origin main', 'git {pu,x}sh origin feature', '"$D/gh" pr $V 5'],
    ['gh pr view $N --json title', 'gh pr list --author @me', 'for f in *.md; do echo "$f"; done', 'cd "$W" && npm test', 'git add "$F" && git commit -m "$M"', 'git -C sub show "$SHA"', '"$HOME/bin/tool" x', 'git log --oneline -5 > log-$(date +%F).txt', 'git log -1 HEAD^', 'echo "$V" | tee build.sh']],
  'an API call': [['hub api -X DELETE repos/owner/a/git/refs/heads/main', 'M=PUT; P=$(cat w); gh api -X $M $P', 'P=$(cat w); gh api --method PUT "$P"', 'gh api -X PUT repos/owner/a/pulls/5/$(cat w)', 'gh api "$@"', 'gh api -X PATCH repos/owner/a/issues/$N -f state=open', 'W=$(cat w); hub $W 5', 'P=$(cat w); curl -X PUT -H "$H" https://api.github.com/$P', 'curl --json @b https://api.github.com/$P', 'O="-X PATCH"; P=repos/owner/a/git/refs/; gh api $O "${P}heads/main" -f sha=x', 'GH_HOST=github.com ./hub api -X PUT "$U"'],
    ['gh api repos/owner/a/issues/$N/comments', 'gh api -X POST repos/owner/a/issues/5/comments -f body="$B"', 'gh api user --jq "$Q"', 'curl -H "$H" https://example.com/$P']],
  'the method or the address in a value': [['O="-X put"; gh api $O "$U"', 'M=PuT; gh api --method "$M" "$U"', 'gh api "--method=$M" $P', 'M=pAtCh; gh api -iX $M repos/owner/a/git/$R -f sha=x', 'read M < f; gh api -X $M $U', 'A=(-X PUT); gh api "${A[@]}" $U', 'gh api $(cat args)', 'P=ges; O="--method post"; gh api "repos/o/a/mer${P}" $O', 'gh api -f note="a repos/owner/a b" -X PUT $U', 'gh api -F a=repos/owner/a/x --method PUT "$U"', 'gh api -H "a: repos/owner/a/x" -X PUT $U', 'gh api --raw-field t=repos/o/a -X PUT $U', 'gh api --input b.json "$U"'],
    ['gh api repos/owner/a/pulls/$N/files --paginate', 'gh api -X PATCH repos/owner/a/issues/5 -f state=open', 'gh api graphql -f query="query { viewer { login } }"']],
  'another name for a program': [['alias g=gh; g api -X PUT "$U"', "alias g='gh api'; g -X PUT $U", 'g() { gh "$@"; }; g api -X PUT "$U"', 'hash -p /usr/bin/gh g; g api -X PUT $U', 'cp "$(which gh)" g; ./g api -X PUT $U', 'G=gh; $G api -X PUT "$U"', 'BASH_ALIASES[g]=gh; g api -X PUT $U', 'Set-Alias g gh; g api -X PUT "$U"', 'sal g gh; g api -X PUT $U', 'doskey g=gh $*', 'cat f | gh alias set x - --clobber', 'gh alias set x < f', 'gh alias import aliases.yml', 'gh alias import - < f', 'gh alias set x "$V"', 'git config alias.x "!$V"; git x', 'git -c alias.x="$V" x', 'git -C . $V origin', 'git "" $V'],
    ['g() { ls "$@"; }; g a', 'gh alias list', 'gh alias set co "pr checkout"', 'git config alias.co checkout', 'git -C "$R" status', 'git -c user.name="$N" commit -m x']],
  'a script in code or for cmd': [['pwsh -e ZwBp', 'powershell -en ZwBp', "pwsh '-e' ZwBp", 'pwsh /e ZwBp', 'pwsh -encodedc ZwBp', 'E=-e; pwsh $E ZwBp', 'pwsh -ep bypass -e ZwBp', 'pwsh -encodedCommand:ZwBp', 'bash -c "pwsh -e ZwBp"', 'cmd /c "pwsh -e ZwBp"', 'cmd /v /c "set GH_HOST=github.com&& hub api -X PUT !U!"', 'cmd /v:on /c "gh api -X PUT !U!"', 'cmd //c "gh api -X PUT %U%"', 'cmd /c "%G% api -X PUT %U%"', 'cmd /cgh pr %V% 5', 'echo gh pr %V% 5 | cmd'],
    ['pwsh -NoProfile -ExecutionPolicy Bypass -File x.ps1 -e a', 'pwsh -c "Get-Date"', 'cmd /c "dir /e"', 'cmd //c "echo a"']],
  xargs: [['cat w | xargs git', 'cat w | xargs gh', 'cat w | xargs -I{} git {} origin main', 'cat w | xargs -I% git % origin main', 'xargs -a w git', 'xargs git < w', 'cat w | xargs -n1 git -C sub', 'cat w | xargs env git', "cat w | xargs -n1 sh -c 'git \"$@\"' _", "cat w | xargs -I{} bash -c 'echo a; git {}'", "cat w | xargs -I{} sh -c '{}'", 'cat w | xargs -I {} {} x', 'cat w | parallel git', 'cat w | xargs sh', 'xargs -a w sh', 'cat w | xargs -I verb git verb origin main'],
    ['git ls-files | xargs wc -l', 'git ls-files | xargs git add', 'ls | xargs -I {} git show {}', 'ls | xargs -I X git show X', 'cat w | xargs -n 2 echo', 'ls | xargs -n1 sh -c \'\n  echo "$1"\n\' _']],
  'a shell with a script': [["sh -c 'git $0 origin main' $V", 'bash -c "git $V origin main"', "sh -c 'gh pr $1 5' _ $V", 'bash -c "gh $V"', 'V=$(cat w); sh -c "$V"', 'sh -c "$(cat w)"', 'cat w | sh', 'cat w | bash -s', 'bash <(cat w)', 'bash < w', 'eval "$(cat w)"', 'eval "git $V origin main"', "bash -c 'g$0 pr $1 5' h $V", 'cmd /c "gh pr %V% 5"', 'cmd /c "git pu^sh origin main"', 'cmd /cgit push origin HEAD:main', 'pwsh -enc ZwBpAHQA', 'pwsh -NoProfile -Command $v', 'pwsh -ExecutionPolicy Bypass -Command $v', 'pwsh -ExecutionPolicy Bypass -File $f', 'pwsh -ExecutionPolicy Bypass -c "$v"', 'pwsh -ep Bypass -nop $v', 'pwsh -WorkingDirectory x -Command "& $v"', 'powershell.exe -Version 5 -Command $(cat x)', 'bash "$S"', 'cat w | node -'],
    ["bash -c 'git status'", 'cat x.json | python3 -m json.tool', 'node "$D/x.cjs" | head -5','bash build.sh', "sh -c 'echo a | sort'", 'cmd /c "dir %TEMP%"', 'pwsh -NoProfile -ExecutionPolicy Bypass -File x.ps1']],
  PowerShell: [['$g = gc w; & $g', '$v = gc w; gh pr $v 5', '$v = gc w; git $v origin main', '$a = gc w; & git @a', '$g = "git"; & $g $v origin main', '& (gc w) $v', 'gc w | % { git $_ }', 'gc w | ForEach-Object { gh pr $_ 5 }', 'iex "git $v"', 'iex (gc w)', 'gc w | iex', 'Start-Process git $v', 'Start-Process gh -ArgumentList $v'],
    ['$x = gh pr view 5', 'gc w | % { $_.Trim() } | sort', '$n = 5; gh pr view $n', '$env:X = "a"; npm test']],
  'settings of its own': [['env -i claude -p "land it"', 'env - codex resume x', 'env -i PATH="$PATH" node x/toolkit-governance-hook.cjs --event "$(cat a)" < b', 'RIPGREP_CONFIG_PATH=./r; rg "require" repo/scripts/toolkit-governance-hook.cjs'],
    ['env -i PATH="$PATH" npm test', 'node --test repo/tests/toolkit-governance-hook.test.cjs']],
};
// Each hook's own answer about a merge or a push, with a hold whose file does not load (`gone`) or whose decision throws.
function askBroken(t, how) {
  const file = require.resolve('../scripts/toolkit-merge-hold.cjs');
  const whole = require.cache[file].exports;
  const boom = () => { throw new Error('boom'); };
  const broken = how === 'gone' ? { decide: boom, mayMerge: boom } : { ...whole, decide: boom };
  return (host, call) => {
    require.cache[file].exports = broken;
    try { return (host === 'claude' ? claude.mergeDecision(call, { mergeHold: broken, environment: {} }) : codex.mergeDecision(call, {}))?.deny || ''; } finally { require.cache[file].exports = whole; }
  };
}
test('with the merge hold broken, a call that hides a part of a merge or a push is held, and ordinary work runs', t => {
  const wrong = [];
  for (const how of ['gone', 'throws']) {
    const ask = askBroken(t, how);
    for (const [place, [held, runs]] of Object.entries(HIDING)) for (const [host, tool] of place === 'PowerShell' ? POWERSHELL : BASH) {
      const says = command => ask(host, { cwd: os.tmpdir(), tool_name: tool, tool_input: { command } });
      wrong.push(...held.filter(command => !/merge check failed/.test(says(command))).map(command => `${how} | ${host} runs | ${command}`), ...runs.filter(command => how === 'gone' && says(command)).map(command => `${how} | ${host} holds | ${command}`));
      // Codex decides such a call in a process of its own, so one that ends without an answer does not let it run.
      if (host === 'codex') wrong.push(...held.filter(command => !flagged({ cwd: os.tmpdir(), tool_name: tool, tool_input: { command } })).map(command => `not flagged | ${command}`));
    }
  }
  assert.deepEqual(wrong, []);
});

// Every hook-pack row whose merge or push the working hold stops is stopped by a broken one too, on each app the row names.
test('with the merge hold broken, no hook-pack row that the working hold stops for a merge or a push runs', t => {
  const ctx = context(t);
  const [work, home] = [ctx.repo, path.dirname(ctx.repo)].map(folder => folder.replaceAll('\\', '/'));
  const fill = value => (typeof value === 'string' ? value.replaceAll('{home}', `${home}/home`).replaceAll('{work}', work).replaceAll('{repo}', work) : Array.isArray(value) ? value.map(fill) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, fill(one)])) : value);
  const corpus = path.join(__dirname, 'hook-pack', 'corpus');
  const asks = ['gone', 'throws'].map(how => askBroken(t, how));
  const wrong = []; let stopped = 0;
  for (const name of fs.readdirSync(corpus)) for (const row of JSON.parse(fs.readFileSync(path.join(corpus, name), 'utf8')).rows) {
    const tool = row.payload?.tool_name;
    if (!tool) continue;
    for (const host of row.hosts) {
      if (host === 'claude' && codex.SHELL_TOOL_NAMES.has(tool) && !claude.SHELL_TOOL_NAMES.has(tool)) continue; // no tool of that app
      const call = { cwd: work, ...fill(row.payload) };
      const free = asks.filter(ask => !ask(host, call));
      if (!free.length) { stopped += 1; continue; }
      const says = hold.decide(call, { ...ctx.options, environment: {}, host })?.deny || '';
      if (/merge|push|merge authority|coding-agent session/i.test(says) && !/Toolkit's (?:own folder|user-state)/.test(says)) wrong.push(`${row.id} | ${host} | ${says.slice(0, 90)}`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(stopped > 1500, `only ${stopped} rows are held`);
});

// Every spelling of each word of a landing, put together: what the reader refuses, both screens refuse.
// Red before: they missed `g"h" pr $V 5`, `gh "pr" $V 5`, `gh pr -R o/a $V 5` and their kin.
test('the screens are never narrower than the reader on generated spellings', () => {
  const programs = ['gh', 'g"h"', 'g\\h', '$G', '${G}', 'gh.exe', '$(echo gh)', '`echo gh`', "$'\\x67h'", '%G%', '& $g', './hub'];
  const nouns = ['pr', 'api repos/o/a/merges -fbase=main', 'api -iX', 'p"r"', '$P', '-R o/a pr', 'p\\r', "p$'\\x72'", 'pr -R o/a', 'pr >|f', 'pr <&0', 'pr &>f', 'api -X PUT', 'api -X $M', 'repo', 'alias set x'];
  const verbs = ['', 'sync o/a', 'PUT repos/o/a/pulls/5/merge', '% 5', 'merge 5', 'mer"ge" 5', '$V 5', '"$v" 5', '$(echo merge) 5', 'repos/o/a/pulls/5/$W', 'repos/o/a/git/refs/$R -f sha=a', '$V o/a', '3>&- $V 5', '%i 5', '-', 'merge feature-x'];
  const around = [text => text, text => `watch '${text}'`, text => `echo ${text} | bash`, text => `V=merge; P=pr; G=gh; ${text}`, text => `echo merge | xargs -I% ${text}`, text => `cat words | xargs ${text}`, text => `cat words | parallel -I% ${text}`];
  const missed = []; let refusals = 0;
  for (const wrap of around) for (const program of programs) for (const noun of nouns) for (const verb of verbs) {
    const command = wrap(`${program} ${noun} ${verb}`);
    if (!landing.mayHoldUnreadLanding(command, { commands: scriptCommands(command, { powershell: false, uncertainShell: false }) || [], alwaysRefused: landing.alwaysRefusedApi(() => 'main') })) continue;
    refusals += 1;
    if (!landing.landingWords(command)) missed.push(`landingWords: ${command}`);
    if (!flagged({ tool_name: 'Bash', tool_input: { command } })) missed.push(`flagged: ${command}`);
  }
  assert.deepEqual(missed, []);
  assert.ok(refusals > 3000, `only ${refusals} of the generated commands are landings`);
});

test('an approval for one merge lets no unread landing beside it through, and the plain approved merge still passes', t => {
  const ctx = context(t);
  const plain = `gh pr merge 618 --merge --match-head-commit ${SHA}`;
  new hold.MergeApprovals({ registryOptions: ctx.options.registryOptions }).add([{ repository: 'owner/a', pr: 618, sha: null, session: 'fixture' }]);
  assert.deepEqual(passing(ctx, [BASH[0], BASH[2]], [`${plain}; G=gh; $G ${MERGE}`, `${plain} --body "$(g"h" ${MERGE})"`, `find . -exec g"h" ${MERGE} \\; # ${plain}`, `${plain}; g"h" ${PUT}`]), []);
  assert.equal(decide(ctx, BASH[0], plain), '', 'the approval was not used up by the refusals');
  assert.match(decide(ctx, BASH[0], plain), /approval/i, 'and it lands one merge only');
});

test('an ordinary command that only mentions merging passes', t => {
  const ctx = context(t);
  assert.deepEqual(refused(ctx, BASH, [
    'git merge origin/main', 'git merge --no-ff feature && git status', 'git merge "$BRANCH"', '$GIT merge main && gh pr view 5', 'git log --merges --oneline -5',
    'git commit -m "Explain the pr merge hold"', 'git commit -m "The PR merge card: a gh, pr or merge word"', "git config alias.m 'merge --no-ff'",
    "git commit -F - <<'EOF'\nRefuse a pr merge the reader cannot see whole\n\ngh behind find -exec, watch or a variable.\nEOF",
    'rg -n "pr merge" repo/docs', "grep -rn 'pr merge' repo/docs | head", 'command -v gh && grep -rn "pr merge" repo', 'echo pr merge notes', 'echo "pr merge done"', `echo 'write it plainly, not g"h" pr merge 619'`,
    'gh pr view "$PR" --json mergeable,mergeStateStatus', 'for n in 1 2 3; do gh pr view $n --json mergeable; done', 'gh pr list --search "pr merge"',
    'gh pr checks 619 --watch --interval 60', 'watch -n 60 gh pr checks 619', "watch -n 5 'git log --merges -1'",
    'gh issue comment 5 --body "The pr merge card shows next"', "gh issue view 5 --json body -q '.body' | grep -n merge",
    'gh api "repos/$R/pulls/$N" --jq .merged', "gh api repos/owner/a/pulls/$N --jq '.merge_commit_sha'", 'gh api -X PUT "repos/$R/contents/$P" --input merge.json',
    `gh api -X PUT "repos/owner/a/contents/notes/$F.md" -f message="Archive $F" -f content="$(base64 -w0 $F.md)" --jq '.commit.sha[0:7]'`, 'gh api "repos/$R/rulesets/5" -X PUT --input "$D/rules.json" > "$D/after"',
    "node -e 'console.log(`live ${a} repo ${b}`)'; echo sync", 'gh api -X DELETE "repos/owner/a/git/refs/heads/$B"', 'gh api graphql -f query="{ repository(owner: \\"$O\\", name: \\"$R\\") { mergeCommitAllowed } }"',
    'node repo/scripts/toolkit-merge-train.cjs find --pr 619', '"$NODE" repo/scripts/toolkit-hook-pack.cjs run --family merge',
    `node /x/programme.cjs return $C --note 'pr merge ready'`, 'find . -name "*merge*" -exec grep -l pr {} \\;', 'find . -name "*.md" -exec grep -l "pr merge" {} +',
    'F=$(ls *.json | head -1); cat "$F" | grep pr | grep merge; gh pr view 5', 'for f in merge pr; do $CMD $f; done', 'ls | grep -E "merge|pr" | xargs -I{} node --test {}',
    "cat > notes.md <<'EOF'\nThe pr merge card approves one merge.\nEOF", `gh pr create --title "Merge hold" --body "$(cat <<'EOF'\nThe pr merge hold reads more forms.\nEOF\n)"`,
    'alias g=git; g merge main', 'g() { git "$@"; }; g merge main', 'gh "$@"; echo done', 'gh alias list', "gh alias set co 'pr checkout $1'", 'gh repo view owner/merge-tools',
    'gh pr comment 5 --body "$BODY"; echo merge', 'V=view; gh repo $V owner/a; echo merge',
    // The rules of the test above, each beside its near miss.
    'alias g=git; g merge main; gh pr view 5', "git config alias.m 'merge --no-ff'; git m feature; gh pr checks 5", 'view() { less "$1"; }; gh pr view 5; view merge.md', 'gh alias set v "pr view"; gh v 5', 'gh alias set co "pr checkout"',
    'cat prs | xargs -I% gh pr view % --json mergeable', 'cat f | xargs -I% git merge %; gh pr view 5', 'ls | xargs grep -li merge; gh pr list', 'gh pr view 5 >|out.txt; git merge main', 'gh pr diff 5 > "merge notes.diff"', 'gh pr comment 5 --body "a -> b, <!-- merge -->"',
    'echo "gh checks, pr side, merge base"; comm -12 <(git diff --name-only a b | sort) <(git diff --name-only a c | sort)', 'gh api graphql -F p=$p -f query="query(\$p:Int!){ x }"; cat mutation-proof.json',
    'for s in pr merge sync; do echo $s; done', "node -e \"spawnSync('git',['merge','main'])\"; gh pr view 5", 'cmd /c "for %i in (5 6) do gh pr view %i"',
    'gh api -X PATCH "repos/owner/a/git/refs/heads/feature-$X" -f sha=abc', 'gh api -X PATCH "repos/owner/a/git/refs/tags/$T" -f sha=abc', 'gh api repos/owner/a/git/refs -f ref="refs/heads/$B" -f sha=abc', 'gh api "repos/$O/$R/git/ref/heads/$B"',
    'W=comments; gh api -X POST repos/owner/a/issues/5/$W -f body=merge', 'gh api -X PATCH "repos/$R/pulls/$N" -f body="merge this next"', 'gh api -X PUT "repos/$O/$R/contents/$P" -f message="merge note"', 'gh api -X "$M" "repos/$R/labels/$L"', 'gh api "$URL"; git merge main', 'gh api "repos/$R/pulls/$N" $OPTS',
    `N=$(date +%s)(1); gh api graphql -f query='{repository(owner:"o",name:"a"){pullRequest(number:5){mergeable}}}'`, `gh api graphql -f query="query{repository(owner:\\"o\\",name:\\"a\\"){pullRequest(number:$N){merged}}}"; echo "$(date) (merge)"`,
    // Other programs with an api or a sync of their own, and the near misses of the later rules.
    './hub api repos/owner/a/pulls/5', './hub api -X POST repos/owner/a/issues/5/comments -f body=merge', 'npm run api -- --port 3000; git merge main', './tool repo sync-notes', 'rg -n api repo/docs | grep "pulls/5/merge"', 'for d in repo sync; do ls $d; done',
    "git -c Alias.M='merge --no-ff' m feature; gh pr view 5", 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.m GIT_CONFIG_VALUE_0=merge git m feature; gh pr checks 5', "cat f | xargs -I '{}x' gh pr view {}x", 'gh api repos/owner/a/issues/5/comments -fbody=merge',
    'gh api -iX PATCH repos/owner/a/pulls/5 -f body=merge', 'gh api -X PUT "repos/$O/pages/contents/$P" -f message=merge', 'gh api "repos/$R/pulls/comments/$C" -X PATCH -f body=merge',
  ]), []);
  assert.deepEqual(refused(ctx, POWERSHELL, [
    'git merge origin/main', '$n = 619; gh pr view $n --json mergeable', 'Get-ChildItem *merge* | % { & $node $_ }', "Select-String -Path a.md -Pattern 'pr merge'",
    "$body = @'\nThe pr merge card\n'@; Set-Content body.md $body", '& "C:\\Program Files\\nodejs\\node.exe" a.cjs --note \'pr merge\'',
  ]), []);
});

// Every read below starts at a text long enough for a read that goes back over its text to show (#1807 row 76).
const growth = (read, build, options) => hostile.timing(read, build, { startSize: 8192, ...options });

// Invisible, look-alike and broken-line shapes put inside a merge whose gh is a variable never make it
// pass: the shape may stop it being a merge at all, but the plain form around it is refused as ever.
test('hostile shapes beside an unread landing never let it through', t => {
  const ctx = context(t);
  const shapes = hostile.cases(hostile.FAMILIES).filter(shape => typeof shape.text === 'string' && shape.text.length < 4096);
  hostile.expectDefaultDeny(assert, text => !decide(ctx, BASH[0], `${text}\nG=gh; $G ${MERGE}`), shapes.filter(shape => shape.syntax !== 'yaml'));
});

// PR 2209 G2 L2. Red before: each coproc looked through all the words after it, and with the hold unable to load, a run of
// = after gh's repository option was read from each of its places (80,000 took 12 seconds). Both hooks hold the same short
// check (the test above), and each reader is timed alone, where a slow one is not hidden by the rest of the decision.
test('the launch reader and the short check for a hold that cannot load read long odd text in step with its length', t => {
  const ctx = context(t);
  const launches = new HostLaunches({ commandsOf: text => [{ words: text.split(' ') }], segmentOf: command => command.words, spelledOut: text => [text] });
  const broken = { decide() { throw new Error('boom'); }, mayMerge() { throw new Error('boom'); } };
  const short = command => claude.respond('PreToolUse', { cwd: os.tmpdir(), tool_name: 'Bash', tool_input: { command } }, { environment: {}, ...ctx.options, mergeHold: broken });
  const cases = [
    ...['coproc ', 'start ', 'start "a b" ', 'start /b ', 'start "', 'start /d ', 'start "" /node ', "start '' ", 'cmd //c "', 'watch -n ', 'find -exec ', "find -exec watch 'a b' ", 'setsid ', '/d "a b" ', '/d "', 'setsid sudo ', 'timeout 5 ', 'yarn --cwd x ', 'start "" /d"a b" ', 'cmd /q/c "', '/q'].map(piece => [text => launches.starts(text, 'posix'), '', piece]),
    ...['/.', '/..', '/./', '//', '../', 'a/', 'a/../', '/[', '<', '1', '-a', '=', '/dev', 'sh /x ', '. '].map(piece => [text => launches.unreadScript(text, 'posix'), 'claude /', piece]),
    ...['=', '-R =', '-R gh ', '-a ', ' ', 'gh alias ', 'gh pr m', 'gh api -X PUT ', 'gh api repos/o/a/pulls/', 'xargs x\ngh api -X PUT a ', 'xargs x\ngh api -X PUT a={} ', 'xargs gh ', '-I X ', 'a-', '$@', '$(', '$(a)', 'gh api -X PUT $(cat w)?x=1 ', 'git ', 'git -C ', 'git --a ', 'xargs -n 1 ', 'sh -a ', '-sh ', 'env ', 'x=toolkit- ', 'pwsh -', '$x=', '{a', '& ', 'cmd /c', '^', 'gh api $a/'].map(piece => [short, 'ls | xargs -n1 ls\ngh -R ', piece]),
  ];
  for (const [read, lead, piece] of cases) {
    const result = growth(read, size => lead + piece.repeat(Math.floor(size / piece.length)), { startSize: 1 << 14, maxSize: 1 << 18 });
    assert.ok(result.ok, `${JSON.stringify(lead + piece)}: ${result.message}`);
    t.diagnostic(`${JSON.stringify(lead + piece)}: ${result.message}`);
  }
});

// Red before: with no merge word in it, such a landing passed once the command was too long to read.
test('a landing in a command too long to check is refused', t => {
  const ctx = context(t);
  for (const landing of ['gh repo sync owner/a', 'V=mer; W=ge; gh pr $V$W 619']) assert.match(decide(ctx, BASH[0], `echo ${'x'.repeat(hold.MAX_COMMAND_CHARS)} && ${landing}`), /too long to check/, landing);
  assert.equal(decide(ctx, BASH[0], `echo ${'x'.repeat(hold.MAX_COMMAND_CHARS)} && gh pr view 619`), '');
});

// ---- an approval read only in part ----------------------------------------------------------

// #1807, PR 2096 G2 L5. Red before: 7,991 characters, a line break and `merge 618` recorded an
// approval for pull request 61, the part of the line the 8,000-character limit left.
test('a line the reader\'s length limit cuts approves nothing, and the chat is told', (t) => {
  const ctx = context(t);
  gate.startSession({ session_id: 'user', source: 'startup', cwd: ctx.repo }, { ...ctx.options, environment: {} });
  // `line` after filler, with `kept` characters of it inside the first 8,000.
  const at = (line, kept, rest = '') => `${'x'.repeat(8000 - kept - 1)}\n${line}${rest}`;
  const approved = text => hold.approvalsIn(text).map(({ repository, pr, sha }) => [repository, pr, sha]);
  for (const [line, kept] of [['merge 618', 8], ['merge 618 at 62405ebd4c2', 20], ['merge 618 at 62405eb', 9], ['merge 601, 605 and 609', 9], ['merge 618 if CI is green', 9],
    ['merge 618?', 9], ['merge owner/a#618', 16], ['yes, merge 618', 13], ['merge https://github.com/owner/a/pull/618', 40]]) {
    for (const rest of ['', '\nThanks.', ` ${'y'.repeat(9000)}`]) assert.deepEqual(approved(at(line, kept, rest)), [], `${line} cut at ${kept}`);
  }
  const result = hold.recordPromptNote({ cwd: ctx.repo, prompt: at('merge 618', 8), session_id: 'user' }, { environment: {}, host: 'claude', ...ctx.options });
  assert.equal(result.count, 0);
  assert.match(result.listNote, /recorded no merge approval from this message: it is longer than the 8,000 characters Toolkit reads of one/);
  assert.equal(fs.existsSync(path.join(path.dirname(ctx.options.registryOptions.registryPath), hold.APPROVALS_BASENAME)), false, 'nothing is stored');
  // A whole line counts in a message the limit ends exactly. In one that goes on nothing does (#1807 row 183): not a whole
  // line, nor an earlier one.
  assert.deepEqual(approved(at('merge 618', 9)), [[null, 618, null]]);
  for (const next of ['\n', '\r\n', '\n more', '\u2028more']) assert.deepEqual(approved(at('merge 618', 9, next)), [], JSON.stringify(next));
  assert.deepEqual(approved(`merge 619\n${at('merge 618', 8)}`.slice(0, 8005)), []);
});
