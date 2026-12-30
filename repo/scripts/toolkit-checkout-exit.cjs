'use strict';

// How a command leaves Toolkit's managed checkout, for the merge hold's folder guard (ToolkitFolders in
// toolkit-merge-hold.cjs), and the path reads both share. It only reads: no process, no GitHub, no write.

const fs = require('node:fs');
const path = require('node:path');

const { absoluteShellPath, shellPath } = require('./toolkit-shell-call.cjs');

// What holds a `&` that does not run anything in the background: an escaped character, `&&` and the
// redirections `>&`, `<&` and `&>`.
const JOINING = /\\[\s\S]|&&|[<>]&|&>/g;

// A `..` part in a path word.
const CLIMBS = /(?:^|[\\/=])\.\.(?:[\\/]|$)/;

// `folder` through its links (symlinks, junctions, 8.3 short names) as far as it exists, with the
// rest appended; the plain resolved path when no part of it can be read. `seen` keeps what each part led to, so paths
// in the same folders share their lookups.
function realFolder(folder, seen = new Map()) {
  const full = path.resolve(folder);
  const { root } = path.parse(full);
  const names = full.slice(root.length).split(path.sep).filter(Boolean);
  const real = count => {
    const part = path.join(root, ...names.slice(0, count));
    if (!seen.has(part)) try { seen.set(part, fs.realpathSync.native(part)); } catch { seen.set(part, null); }
    return seen.get(part);
  };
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

// The paths a word may hold as PowerShell reads it: the word, each part of a list, and the value in `-Name:value` or `name=value`.
const pathsIn = word => [word, ...word.split(/[,=]/)].map(part => part.replace(/^-\w+:/, '').replace(/^[\w.\\]*::/, ''));

// Whether a wildcard, as PowerShell reads one inside quotes too, matches a file name: `*`, `?`, a set (taken to
// match any character) and a backtick in front of a plain character. A wildcard longer than any name counts as
// matching.
function globs(wildcard, name) {
  if (wildcard.length > 255) return true;
  let ends = new Set([0]);
  for (const [token, plain] of wildcard.toLowerCase().matchAll(/`([\s\S])|\*+|\?|\[\]?(?:`[\s\S]|[^\]`])*\]|[\s\S]/g)) {
    const next = new Set();
    for (const at of ends) {
      if (token[0] === '*') for (let to = at; to <= name.length; to += 1) next.add(to);
      else if (at < name.length && (plain ?? token) === name[at].toLowerCase()) next.add(at + 1);
      else if (at < name.length && !plain && (token === '?' || token.length > 2)) next.add(at + 1);
    }
    ends = next;
  }
  return ends.has(name.length);
}
const HOLDS_WILDCARD = /[*?[`]/;
// A network path to a disk of a computer, which can be this one.
const NETWORK_DISK = /^[\\/]{2}(?:[?.][\\/](?:[A-Za-z]:|UNC[\\/])|[^\\/]+[\\/][A-Za-z]\$)/i;

// The one way out of the checkout. `home` is Toolkit's own folder by its real path; `realOf` is the
// caller's reader of real paths, so one command reads each path once.
class CheckoutExit {
  #home;
  #realOf;

  constructor({ home, realOf }) {
    this.#home = home;
    this.#realOf = realOf;
  }

  // Where setup keeps the managed checkout (source/ai-agent-toolkit).
  #inCheckout(folder) { return within(folder, path.join(this.#home, 'source')); }

  // What the folder refusal ends with: what to run instead, by the folder the command started in. The move
  // and the command are one call, since Claude Code puts its folder back after a lone `cd` out of the
  // session's folders (seen 17 Dec 2026), so the next call would start in the checkout again.
  instead(cwd) {
    const start = this.#realOf(cwd || process.cwd());
    if (this.#inCheckout(start)) {
      return 'Run this instead, in one Bash call: `cd "<absolute path of your repository or scratch folder>" && <command>`, with nothing in the background and every later folder written out too (no `cd -`, no variable). Where a call has a `workdir`, set that to the folder instead.';
    }
    if (within(start, this.#home)) {
      return 'Run this instead: the command in a call that starts in your repository: set its `workdir` where it has one, or use a chat opened there.';
    }
    return 'Run this instead: the same command without the move, naming the folder by its absolute path, such as `git -C "<absolute path of the folder>" status` or `node "<absolute path of the script>"`.';
  }

  // A bash command that starts in the managed checkout and whose first words move it out: { folder, rest },
  // the folder it is in from then on and the rest of the command, or null. Closed: `cd`, one absolute folder
  // written out (plain or quoted, no `..`), then `&&`, `;` or a line break (not CRLF: a strict shell reads the
  // CR as part of the folder's name). The folder must be there, outside Toolkit's folder and not holding it,
  // so the move cannot fail and leave the rest in the checkout. With `&&`, a later lone `&` would move in
  // the background and run what follows in the checkout.
  leaving(text, cwd) {
    const move = /^\s*cd[ \t]+(?:"((?:[^"$`\\\r\n]|\\(?![$`"\\\r\n]))+)"|'([^'\r\n]+)'|([A-Za-z0-9_./:+@-]+))[ \t]*(&&|;|\n)([\s\S]*)$/.exec(text);
    if (!move) return null;
    const target = move[1] ?? move[2] ?? move[3];
    const rest = move[5];
    // A quoted `~` is a folder of that name, not the home folder.
    if (!absoluteShellPath(target) || target.startsWith('~') || CLIMBS.test(target) || (move[4] === '&&' && rest.replace(JOINING, '').includes('&'))) return null;
    // The folder it left stays in reach by these names, and another user's home (`~name`) is not read.
    if (/OLDPWD|DIRSTACK|~[-+\w]/.test(rest)) return null;
    const start = this.#realOf(cwd || process.cwd());
    if (!this.#inCheckout(start)) return null;
    const folder = this.#realOf(shellPath(start, target));
    if (within(folder, this.#home) || within(this.#home, folder)) return null;
    try { if (!fs.statSync(folder).isDirectory()) return null; fs.accessSync(folder, fs.constants.X_OK); } catch { return null; }
    return { folder, rest };
  }

  // Whether a wildcard in a word may lead to Toolkit's saved user files. Quotes do not stop PowerShell from
  // opening one, so a quoted word counts too. Followed folder by folder from `folder`, by the names on the way to those
  // files, so a search text such as `\s*x` leads nowhere. `deep` says the command walks into folders, and then a folder that holds Toolkit's counts.
  wildcardLeads(word, folder, budget, deep) {
    if (!HOLDS_WILDCARD.test(word)) return false;
    return pathsIn(word).some(value => HOLDS_WILDCARD.test(value) && this.#wildcardReaches(value, folder, budget, deep));
  }

  #wildcardReaches(value, folder, budget, deep) {
    if (NETWORK_DISK.test(value)) return true;
    const state = path.join(this.#home, 'user-state');
    // A backtick in front of a dot or a slash changes nothing, and `C:name` is a name in the folder it stands in.
    const names = value.replace(/`([\\/.])/g, '$1').replace(/^([A-Za-z]:)(?![\\/])/, '$1./').split(/[\\/]/);
    const first = names.findIndex(name => HOLDS_WILDCARD.test(name));
    // Every place it may stand in: a folder known by name, and how many folders below it that nobody names.
    let places = [{ at: this.#realOf(shellPath(folder, first ? `${names.slice(0, first).join('/')}/` : '.')), below: 0 }];
    for (const name of names.slice(first)) {
      if (!name || name === '.') continue;
      const next = new Map();
      for (const { at, below } of places) {
        budget.paths -= 1;
        if (budget.paths < 0) return true;
        const add = (to, steps) => next.set(`${steps}\0${to}`, { at: to, below: steps });
        if (name === '..') add(below ? at : path.dirname(at), Math.max(0, below - 1));
        else if (below) add(at, below + 1);
        else if (!HOLDS_WILDCARD.test(name)) add(this.#realOf(path.join(at, name)), 0);
        else {
          add(at, 1);
          const onward = within(state, at) ? path.relative(at, state).split(path.sep)[0] : '';
          if (onward && globs(name, onward)) add(path.join(at, onward), 0);
        }
      }
      places = [...next.values()];
    }
    return places.some(({ at, below }) => within(at, state) || (!below && within(state, at) && (deep || within(at, this.#home))));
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

// The `..` steps a move target takes (a target from the root or home takes none: it lands at a
// folder judged on its own).
function climbs(target) {
  if (absoluteShellPath(target) || target.startsWith('~')) return 0;
  return target.split(/[\\/]+/).filter(name => name === '..').length;
}

// Whether `folder` is in `base`, or could get there with at most `steps` steps up (and any steps down).
function mayLead(folder, base, steps) {
  if (within(folder, base)) return true;
  const relative = path.relative(folder, base);
  if (path.isAbsolute(relative)) return false;
  return relative.split(path.sep).filter(name => name === '..').length <= steps;
}

module.exports = { CLIMBS, CheckoutExit, climbs, globs, mayLead, pathsIn, realFolder, within };
