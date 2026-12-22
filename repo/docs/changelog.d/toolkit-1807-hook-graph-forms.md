### Changed

- **The hook graph check reads node in any shell command:** a shell command line in hook code now counts as starting node wherever node is named in it, whatever program runs it (`cross-env A=1 node t.cjs`, `ssh host node t.cjs`, `stdbuf -oL node t.cjs`), so a change that such a line hides waits for the owner. Before, only runners on a short list counted. Programs that never run their arguments (`echo`, `git log`, `git commit`) may still name node, unless their output goes to a command that could run it (`echo node t.cjs | sh`, `$(which node) t.cjs`). A quoted node command given to them (`git commit -m "node t.cjs now says why"`) no longer counts where the whole line is quiet; it still counts where anything else on the line could run it: another program, a file, a setting such as `GIT_EDITOR`, or a substitution.

### Fixed

- **Hook graph check, node beside a shell character:** `@node t.cjs`, node in a PowerShell block (`where { node t.cjs }`) and a command a `for /f` loop reads (`in ('where node')`) are flagged instead of passing unseen.
- **Hook graph check, command lines built from parts:** `'cd ' + dir + ' && node ' + script`, the same through a const or a template, a list joined into such a line by any text (`['cd x', 'node t.cjs'].join(' && ')`), and a program given a list that names node or holds a command line starting it (`spawn('ssh', ['host', 'cd x && node t.cjs'])`) are flagged instead of passing unseen.
- **Hook graph check, child_process handed on:** child_process exported straight from its require, returned by an arrow, spread, chosen by a conditional, passed to a call, put in a list or in a group, exported as it is declared (`export const run = cp.fork`), or read through `.then` of its import is flagged.
- **A hook file nested too deep to check is named:** the merge refusal and the hook scope check now say which file is nested too deep to check. Before, the refusal said only that the walk failed unexpectedly.
- **The hook graph check is faster:** it asks once whether a path is a file and skips names that cannot hold a path, about an eighth less work on the real hooks, and its speed test prints the cost it measured when it passes.
