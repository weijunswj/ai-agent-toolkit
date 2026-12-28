'use strict';

// Every script takes a function of this file in the same one line, where it makes the text and never at its top, and puts
// plain double quotes round the path itself while this file cannot be loaded. So damage to it stops no script and loses no
// answer; only a path that READ_IN_DOUBLE finds can then reach a shell as another one. The line is in each script because a
// shared file for it could be damaged too, and would then stop them all. It also hides a wrong folder in the line itself:
// toolkit-printed-commands.test.cjs asks each one from the folder of its script.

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

module.exports = Object.freeze({ quotedPath, quotedWord });
