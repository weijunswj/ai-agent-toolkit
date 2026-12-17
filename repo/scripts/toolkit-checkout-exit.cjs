'use strict';

// How a command leaves Toolkit's managed checkout, for the merge hold's folder guard (ToolkitFolders in
// toolkit-merge-hold.cjs), and the path reads both share. It only reads: no process, no GitHub, no write.

const fs = require('node:fs');
const path = require('node:path');

const { absoluteShellPath, shellPath } = require('./toolkit-shell-call.cjs');

// A `..` part in a path word.
const CLIMBS = /(?:^|[\\/=])\.\.(?:[\\/]|$)/;

// `folder` through its links (symlinks, junctions, 8.3 short names) as far as it exists, with the
// rest appended; the plain resolved path when no part of it can be read.
function realFolder(folder) {
  const full = path.resolve(folder);
  const { root } = path.parse(full);
  const names = full.slice(root.length).split(path.sep).filter(Boolean);
  const real = count => { try { return fs.realpathSync.native(path.join(root, ...names.slice(0, count))); } catch { return null; } };
  // The deepest part that exists, found by halving (a folder exists only when its parent does), so a
  // long path costs a few lookups, not one per name.
  let base = real(0);
  if (base === null) return full;
  let low = 0;
  let high = names.length;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    const value = real(middle);
    if (value === null) high = middle - 1;
    else { low = middle; base = value; }
  }
  return path.join(base, ...names.slice(low));
}

// Whether `folder` is `base` or inside it (case-insensitively on Windows, as path.relative compares).
function within(folder, base) {
  const relative = path.relative(base, folder);
  return relative === '' || !(relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative));
}

// What the folder refusal ends with: what to run instead, by where the command started.
const runInstead = inside => `Run this instead: ${inside
  ? 'first, as a call of its own, `cd <absolute path of your repository or scratch folder>`, and then the command from there'
  : 'the same command without the move, naming the folder by its absolute path, such as `git -C "<absolute path of the folder>" status` or `node "<absolute path of the script>"`'}.`;

// The one way out of the checkout. `home` is Toolkit's own folder by its real path; `realOf` is the
// caller's reader of real paths, so one command reads each path once.
class CheckoutExit {
  #home;
  #realOf;

  constructor({ home, realOf }) {
    this.#home = home;
    this.#realOf = realOf;
  }

  // A bash command that starts in the managed checkout and whose first words move it out: { folder, rest },
  // the folder it is in from then on and the rest of the command, or null. Closed: `cd`, one absolute folder
  // written out (plain or quoted, no `..`), then `&&`, `;` or a line break. The folder must be there, outside
  // Toolkit's folder and not holding it, so the move cannot fail and leave the rest in the checkout. With
  // `&&`, a later lone `&` would move in the background and run what follows in the checkout.
  leaving(text, cwd) {
    const move = /^\s*cd[ \t]+(?:"((?:[^"$`\\\r\n]|\\(?![$`"\\\r\n]))+)"|'([^'\r\n]+)'|([A-Za-z0-9_./:+@-]+))[ \t]*(&&|;|\r?\n)([\s\S]*)$/.exec(text);
    if (!move) return null;
    const target = move[1] ?? move[2] ?? move[3];
    const rest = move[5];
    // A quoted `~` is a folder of that name, not the home folder.
    if (!absoluteShellPath(target) || target.startsWith('~') || CLIMBS.test(target) || (move[4] === '&&' && /(?<![&>])&(?![&>])/.test(rest))) return null;
    // The folder it left stays in reach by these names.
    if (/OLDPWD|DIRSTACK|~[-+\d]/.test(rest)) return null;
    const start = this.#realOf(cwd || process.cwd());
    // Where setup keeps the managed checkout (source/ai-agent-toolkit).
    if (!within(start, path.join(this.#home, 'source'))) return null;
    const folder = this.#realOf(shellPath(start, target));
    if (within(folder, this.#home) || within(this.#home, folder)) return null;
    try { if (!fs.statSync(folder).isDirectory()) return null; fs.accessSync(folder, fs.constants.X_OK); } catch { return null; }
    return { folder, rest };
  }

  // Whether a word with a wildcard, a variable or a substitution cannot lead to Toolkit's folder by what it
  // spells out: no `..`, and the folder before the first unreadable part, of the word and of each piece
  // after a `=`, a comma or a brace, is neither in Toolkit's folder nor holds it. $HOME is read as `~`;
  // what another variable holds is read where the command sets it.
  staysAway(word, folder, budget) {
    if (CLIMBS.test(word)) return false;
    const spelt = word.replace(/\$(?:HOME\b|\{HOME\})/g, '~');
    return [spelt, ...spelt.split(/[=,{}]/)].every(value => {
      const spelled = value.split(/[*?[\]{}$`%]/)[0];
      const cut = Math.max(spelled.lastIndexOf('/'), spelled.lastIndexOf('\\')) + 1;
      if (!cut) return !spelled.startsWith('~');
      budget.paths -= 1;
      if (budget.paths < 0) return false;
      const base = this.#realOf(shellPath(folder, spelled.slice(0, cut)));
      return !within(this.#home, base) && !within(base, this.#home);
    });
  }
}

module.exports = { CLIMBS, CheckoutExit, realFolder, runInstead, within };
