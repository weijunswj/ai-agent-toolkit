'use strict';

// One path identity for records and copies Toolkit compares: the real path of the
// nearest existing ancestor plus the not-yet-existing remainder, case-folded on Windows.
// Two spellings of one folder (case, slashes, 8.3 short names, links) compare equal. And the one way a printed command
// quotes a path (quotedPath).

const fs = require('node:fs');
const path = require('node:path');

function fold(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function canonicalPath(value) {
  let current = path.resolve(String(value));
  const remainder = [];
  for (;;) {
    try {
      return fold(path.join(fs.realpathSync.native(current), ...remainder));
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return fold(path.join(current, ...remainder));
      remainder.unshift(path.basename(current));
      current = parent;
    }
  }
}

function samePath(left, right) {
  return Boolean(left) && Boolean(right) && canonicalPath(left) === canonicalPath(right);
}

// A path as one argument of a command that Toolkit prints, which Bash and PowerShell both pass on as it is written. Both read
// $ and a backtick inside double quotes, and nothing inside single ones. But they have no common way to write a single quote
// inside those, and PowerShell takes the curly ones for it too, so such a character stands in double quotes between the rest.
// The first character has none: after a quote PowerShell would take the pieces for several arguments.
const READ_IN_DOUBLE = /[$`"!\u201c-\u201e]|\\(?:\\|$)/;
const ENDS_SINGLE = /(['\u2018-\u201b]+)/;
function quotedPath(value) {
  const text = String(value);
  if (!READ_IN_DOUBLE.test(text)) return `"${text}"`;
  if (!ENDS_SINGLE.test(text)) return `'${text}'`;
  return text[0] + text.slice(1).split(ENDS_SINGLE).filter(Boolean).map(part => (ENDS_SINGLE.test(part) ? `"${part}"` : `'${part}'`)).join('');
}

// The same for a word that may need no quotes: a plain one, or a <placeholder> to fill in, stays as it is. PowerShell parts
// -a.b into two.
const PLAIN_WORD = /^(?:(?!-[^-])[\w./:=-]+|<[^<>]*>)$/;
const quotedWord = value => (PLAIN_WORD.test(value) ? String(value) : quotedPath(value));

module.exports = Object.freeze({ canonicalPath, samePath, quotedPath, quotedWord });
