'use strict';

// Small pages made by program, each with a line "Refs #7" in, beside or behind something that may hide it, and GitHub's own answer for each, asked of its
// Markdown API: does its page draw the line as plain words? only-shown-counts.test.cjs holds the page reader to them: no line that GitHub draws is called hidden.
const LINE = 'Refs #7', LONG = ' and so on and so on and so on and so on and so on', FENCE = '```';

// Marks over three lines that take the line out of a paragraph, or look as if they did: how each opens and the ways it may end. The first alone is a comment.
const MARKS = [
  ['<!-- a', ['-->', 'b -->', '--->', '---->', '--!> -->']], ['<?a', ['?>', 'b ?>', '??>', '???>']], ['<![CDATA[a', [']]>', 'b]]>', ']]]>', ']]]]>']],
  ['<!A b', ['c>', 'c >']], ['<!a b', ['c>']], ['<!A', ['c>']], ['<!A1 b', ['c>']],
  ['<i title="a', ['">c</i>', 'b">c</i>', '"/>', '" d>c</i>']], ["<i title='a", ["'>c</i>"]], ['<i a', ['b>c</i>']],
];
// What stands before such a mark, and behind its end.
const ROUND = [
  ['w ', ''], ['', ''], ['w [^a ', ' b]'], ['w [^a ', `${LONG}]`], ['w [^', `${LONG}]`], ['w [^a ', `${LONG}]\n\n[^a]: n`], ['w ![^a ', `${LONG}]`], ['~~w [^a ', `${LONG}]~~`],
  ['w [a ', `${LONG}]`], ['w [a ', ' b](c)'], ['w ![a ', ' b](c)'], ['w ![a ', ' b][zz]'], ['w [a ', ' b][n]\n\n[n]: u'], ['w $a ', ' b$ w'], ['$$\na ', ' b\n$$'], ['w $`a` ', ' `b`$'],
  ['~~w ', ' b~~'], ['**w ', ' b**'], ['*w ', ' b*'], [':x: ', ' :x:'], ['https://a.example/', ''], ['www.a.example/', ' b'], ['a@example.com ', ' b'], ['`a` ', ' `b`'], ['` ', ' b'], ['\\', ''],
  ['w \\[^a ', `${LONG}]`], ['&lt;', '&gt;'], ['<a href="x">w ', ' b</a>'], ['<s>w ', ' b</s>'], ['<sub>w ', ' b</sub>'], ['<search>w ', ' b</search>'], ['w ', '\n==='], ['- [ ] w ', ''],
  ['- ', ''], ['> [!NOTE]\n> w ', ''], ['<a href="x">\n\nw ', ''], ['| a |\n|---|\n\nw ', ''], ['[w]: u\nw ', ''], ['w  \nw ', '  \nw'],
];
// Blocks of code, and what may stand before one, with a blank line between them or none.
const CODES = [`${FENCE}\nX\n${FENCE}`, '~~~\na\nX', '    X', '\tX', `- a\n\n  ${FENCE}\n  X\n  ${FENCE}`, `> ${FENCE}\n> X\n> ${FENCE}`, '>     X'];
const BESIDE = [
  'a | b\n    -|-', 'a\n-|-\nb | c\n-|-', 'a \\\\| b\n-|-', 'a | b\n-|-\nc | d', '<!a>', '<!A b>', '<?a?>', '<![CDATA[a]]>', '<!-- a -->', '$$\na\n$$', '$$', 'w[^1]\n\n[^1]: n', '- [ ] a', '![a', '[n]: u',
  '[n]: u "t', 'a ` b', 'a ~~b', '# a', 'a\n===', '---', 'a b', '- a', '1. a', '> a', '>', '-', '<a href="x">', '<p>', '<s>a', '<del>', '<pre>a', '<div>', '<table><tr><td>', '<details><summary>a</summary>',
  '</pre>', '</div>', '<br>', '<foo>', '<search>', '<blockquote>', '<span title="a\nb">',
];
const FORMS = [
  ...MARKS.flatMap(([opens, ends], mark) => ends.flatMap(end => ROUND.map(([before, behind]) => ({ comment: mark === 0, form: `${before}${opens}\n${LINE}\n${end}${behind}` })))),
  ...BESIDE.flatMap(beside => CODES.flatMap(code => [`${beside}\n\n${code}`, `${beside}\n${code}`]).map(form => ({ code: true, form: form.replace('X', LINE) }))),
];

module.exports = { FORMS, LINE };
