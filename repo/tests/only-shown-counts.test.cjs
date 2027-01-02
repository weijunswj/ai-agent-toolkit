'use strict';

// Only what a page shows counts: a line of a description that a script takes for an answer, an order or a fact is taken where GitHub draws it as a
// line of the page (skills/github-program-reconciler/scripts/github-page.cjs). Every reader gives the same line in the same place the same answer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const closure = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { readPage, shownLines } = require('../../skills/github-program-reconciler/scripts/github-page.cjs');
const rows = require('../../skills/github-program-reconciler/scripts/programme-rows.cjs');
const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');
const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const gateRoute = require('../scripts/toolkit-gate-route.cjs');
const { pinFor } = gateRoute;
const { packLines } = require('../scripts/toolkit-hook-pack-expectations.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const { FORMS, LINE } = require('./support/page-forms.cjs');

// X is the line asked about. GitHub's own answers, asked of its Markdown API: it draws X as a line of the page in the first list, and as
// code, struck out, a formula, words of a quote, or not at all in the second.
const SHOWN = [
  '[a]\n\n[a]: b\n"c d"\nX', '[a]\n\n[a]: b\n"c\nX\nd" e', '[a]\n\n[a]: b\n"c\nX\nd', '![a [x\nX\nb](c)', '<template>\n\nX\n\n</template>\n\nafter',
  '<template>\nX\n</template>\n\nafter', 'a <template>\nX\n</template> b', '<style>\nX\n</style>\n\nafter', '<script>\nX\n</script>\n\nafter',
  '<textarea>\nX\n</textarea>\n\nafter', '<title>\nX\n</title>\n\nafter', '<title>\n\nX\n\nafter', 'a <style>\nX\n</style> b', '<script>\nX\n\nafter',
  '<iframe>\n\nX\n\n</iframe>\n\nafter', '<noscript>\n\nX\n\n</noscript>\n\nafter', '<xmp>\n\nX\n\n</xmp>\n\nafter',
  '<object>\n\nX\n\n</object>\n\nafter', '<canvas>\n\nX\n\n</canvas>\n\nafter', '<audio>\n\nX\n\n</audio>\n\nafter',
  '<dialog>\n\nX\n\n</dialog>\n\nafter', '<datalist>\n\nX\n\n</datalist>\n\nafter', '<head>\n\nX\n\n</head>\n\nafter', '~~a\n\nX\n\nb~~', '$a\nX\nb$',
  '$$\n\nX\n\n$$', 'costs $5\nX\nand $6', '<p hidden>\nX\n</p>\n\nafter', '<div hidden>\n\nX\n\n</div>\n\nafter',
  '<div hidden="until-found">\n\nX\n\n</div>', '<div style="display:none">\n\nX\n\n</div>', '<div aria-hidden="true">\n\nX\n\n</div>',
  'a <span hidden>\nX\n</span> b', '<div data-hidden title="hidden">\n\nX\n\n</div>', '<DIV HIDDEN>\n\nX\n\n</DIV>',
  '<details><summary>a</summary>\n\nX\n\n</details>', '\\[a\\](b "c\nX\nd")', '\\[a](b "c\nX\nd")', '[a\\](b "c\nX\nd")', "\\[a\\](b 'c\nX\nd')",
  '\\[a\\](b (c\nX\nd))', 'a](b "c\nX\nd")', '[a\nX\nb](c)', 'a $$b\nX\nc$$ d', '$$\nX\n`$$`', '$$\nX\nb', '$$a$$\nX\n$$b$$', 'a$$\nX\n$$b',
  '$$\n[x](y)\nX\n$$', '<div>\n$$\nX\n$$\n</div>', 'a $$5 and\nX\n$$6 b', '$\nX\n$', '$$\n<!-- x -->\nX\n$$', '~~ a\nX\nb~~',
  '~~a\nX\nb ~~', '~~a\nX\nb~', '\\~~a\nX\nb~~', '\\~\\~a\nX\nb~~', '**a ~~b**\nX\nc~~', '~~a\nX\n`b~~`', '[a ~~b](c)\nX\nd~~', '~~a~~\nX\n~~b~~',
  '~~\nX\n~~', 'see ~/a and\nX\n~/b too', '~5 files\nX\n~6 more', '~~a.\nX\nb.~~c', '~~a\nX\n[b](c~~)', '[a]\n\n[a]: b\n"c\nd"\nX',
  '[a]\n\n[a]: b "t"\n"c\nX\nd"', '[a]: b\n"c\nX\nd" e', '[a]: b\n(c (x)\nX\nd)', '[a]: b\n""\nX', '![a\nX\nb](c d)', '![a\nX\nb][nope]',
  '![a\nX\nb] c', '[a [x](y) b](c "t\nX\nd")', '[a] b](c "t\nX\nd")', '[a `](b "c`\nX\nd")', '`[`a](b "c\nX\nd")', '!\\[a](b "c\nX\nd")', '`a\nX\nb``',
  '\\`a\nX\nb`', 'words\n$$\nX\n$$', '$$\nX\n$$\nwords', '$$\nX\n$$ words', 'words $$\nX\n$$', '$$a\nX\nb$$ c', '$$a\nX\nb$$.', '($$a\nX\nb$$)',
  '$$ and\nX\nmore', '$$\na\n$$\nX\n$$\nb\n$$', '$$\na\n$$\nX\n$$', '$$\n`x`\nX\n$$', '$$\nhttps://example.com\nX\n$$', '$ $\nX\n$ $', '$$$$\nX\n$$$$',
  '~~a ~b\nX\nc~~', '~~a **b~~\nX\nc**', 'a ~~~b\nX\nc~~~', 'a ~~\nX\nb~~', '~~a [b~~\nX\nc](d)', '~~a~~b~~\nX\nc~~', '*a ~~b*\nX\nc~~',
  '[a [x][n] b](c "t\nX\nd")\n\n[n]: y', '[a [n] b](c "t\nX\nd")\n\n[n]: y', '[a] (b "c\nX\nd")', '[a]("c\nX\nd")', '[a](b "c "x"\nX\nd")',
  '[a](b "c\nX\nd" e)', '[a](b"c\nX\nd")', '![a\nX\nb][nope]\n\n[a X b]: d', '[a]: b\n"c\nX\n***\nd"', '[a]: b\n"c"\n"d\nX\ne"',
  '[a]: b\n"c" x\nX\n"d"', '<del>\na</del> b\nX', '<var>\nX\n</var>',
  'a <del>b\n\nX', '<del><del>\n\na\n\n</del>\n\nX', '<!-- <del> -->\n\nX', '`<del>`\n\nX', '```\n<del>\n```\n\nX', '<a title="<del>">b</a>\n\nX',
  '<del>a</del>\nX', '<delta>\n\nX\n\n</delta>', '- <del>a\n\nX', '> <del>a\n\nX', '| a |\n|---|\n| <s>b |\n\nX', '<div><del>\n\na\n\n</div>\n\nX',
  '</del>\n\nX', '~~a\n\nb~~\nX', '$$\na\n$$\n\nX', '`a\n\nb`\nX', '![a\n\nb](c)\nX', '[a](b "c\n\nd")\nX', '$$\na\n$$\nX', '`a`\nX\n`b`',
  '`~~a`\nX\nb~~', '[a]: b\n\n"c\nX\nd"', 'words\n[a]: b\n"c\nX\nd"', '[a]: b\n[c]: d\nX', '[a]: b\nX\n"c"', '[a]: b\n"c\n\nX\n\nd"', 'a $$ b\nX',
  'a\nX\n$$', '$$\nwww.example.com\nX\n$$', '$$\na@example.com\nX\n$$', '$$\n[a]\nX\n$$\n\n[a]: b', '> a\n\nX', '- a\nX', '> ```\n> a\nX',
  '<blockquote>a</blockquote>\n\nX', '- a <del>b\n\nX', '| a |\n|---|\n| <del>b |\n\nX', 'a <del>b\n\nc</del>\n\nX',
  '<blockquote><del>a</blockquote>\n\nX', 'a <s>b\n\nc</s>\n\nX', '| a |\n|---|\n| <strike>b |\n\nX', 'a <strike>b\n\nc</strike>\n\nX',
  '| a |\n|---|\n| <code>b |\n\nX', 'a <code>b\n\nc</code>\n\nX', '| a |\n|---|\n| <tt>b |\n\nX', 'a <tt>b\n\nc</tt>\n\nX', '- a <kbd>b\n\nX',
  'a <kbd>b\n\nX', '| a |\n|---|\n| <kbd>b |\n\nX', 'a <kbd>b\n\nc</kbd>\n\nX', '<blockquote><kbd>a</blockquote>\n\nX', '- a <samp>b\n\nX',
  'a <samp>b\n\nX', '| a |\n|---|\n| <samp>b |\n\nX', 'a <samp>b\n\nc</samp>\n\nX', '<blockquote><samp>a</blockquote>\n\nX', '- a <pre>b\n\nX',
  '| a |\n|---|\n| <pre>b |\n\nX', 'a <pre>b\n\nc</pre>\n\nX', '<blockquote><pre>a</blockquote>\n\nX', 'a <b><del>b\n\nX', 'a <span><del>b\n\nX',
  'a <p><del>b\n\nX', '<s><s><s><s>a\n\nb</s></s></s>\n\nX', '$$\nwww.\nX\n$$', '$$\nhttps://localhost\nX\n$$', '$$\na@b.c\nX\n$$',
  '$$\nwww.a\nX\n$$', '$$\n(https://example.com)\nX\n$$', '$$\na:https://example.com\nX\n$$', '$$\nHTTPS://EXAMPLE.COM\nX\n$$',
  '$$ https://example.com\nX\n$$', '$$\nmailto:a@b.com\nX\n$$', 'a <del><div>b\n\nX', '- <s>a\n\nb\n\nc</s> d\n\nX', '- <s>a\n\nb</s>\nX',
  '$$\nx a@b.com y\nX\n$$', '$$\na@b.com.\nX\n$$', '$$\nwww.example.com.\nX\n$$', '$$\nhttps://example.com/a_b\nX\n$$',
  '$$\nhttps://example.com\u00e9\nX\n$$', '$$\nhttps://a$b\nX\n$$', '$$\nhttps://a&lt;\nX\n$$', '$$\n[a@b.com]\nX\n$$', '$$\na\twww.b.c\nX\n$$',
  '$$\n*www.b.c*\nX\n$$', '$$\na@b@c.com\nX\n$$', '$$\nhttps://a\\.com\nX\n$$', '$$\n1https://a.com\nX\n$$', '$$\n/a@b.com\nX\n$$',
  '$$\na@b.com/c\nX\n$$', '$$\nwww..com\nX\n$$', '$$\nhttps://a..com\nX\n$$', '<del>\n\nc <div></div></del>\n\nX',
  '<details><summary>a</summary>\n\nb <del>c\n\n</details>\n\nX', 'a <del>b</del>\nX', '**a <del>b**\n\nX', '<s>\n\nc</s>\n\nX',
  '<s>\n\nc\n\n</s> d\n\nX', '<s>\n\n- c</s>\n\nX', '<s>\n\nc <div></div></s>\n\nX', '<s>\n\n- c\n\n  </s>\n\nX', 'a <s>b</s>\nX',
  '<strike>\n\nc</strike>\n\nX', '<strike>\n\nc\n\n</strike> d\n\nX', '<strike>\n\n- c</strike>\n\nX', '<strike>\n\nc <div></div></strike>\n\nX',
  '<strike>\n\n- c\n\n  </strike>\n\nX', 'a <strike>b</strike>\nX', '<code>\n\nc</code>\n\nX', '<code>\n\nc\n\n</code> d\n\nX',
  '<code>\n\n- c</code>\n\nX', '<code>\n\nc <div></div></code>\n\nX', '<code>\n\n- c\n\n  </code>\n\nX', 'a <code>b</code>\nX',
  '<tt>\n\nc</tt>\n\nX', '<tt>\n\nc\n\n</tt> d\n\nX', '<tt>\n\n- c</tt>\n\nX', '<tt>\n\nc <div></div></tt>\n\nX', '<tt>\n\n- c\n\n  </tt>\n\nX',
  'a <tt>b</tt>\nX', '<kbd>\n\nc <div></div></kbd>\n\nX', '<details><summary>a</summary>\n\nb <kbd>c\n\n</details>\n\nX', 'a <kbd>b</kbd>\nX',
  '**a <kbd>b**\n\nX', '<samp>\n\nc <div></div></samp>\n\nX', '<details><summary>a</summary>\n\nb <samp>c\n\n</details>\n\nX',
  'a <samp>b</samp>\nX', '**a <samp>b**\n\nX', '<pre>\n\nc</pre>\n\nX', '<pre>\n\nc\n\n</pre> d\n\nX', '<pre>\n\n- c</pre>\n\nX',
  '<pre>\n\nc <div></div></pre>\n\nX', '<pre>\n\n- c\n\n  </pre>\n\nX', '<details><summary>a</summary>\n\nb <pre>c\n\n</details>\n\nX',
  'a <pre>b</pre>\nX', '<del>\n<div>a</div>\n</del>\n\nX', '<del>\n\n<details>\n\na\n\n</details>\n\n</del>\n\nX',
  '> <del>\n>\n> a\n>\n> </del>\n>\n> b\n\nX', 'a <del><b>c</del>\n\nX', '<del>\n\na <b>c\n\n</del>\n\nX', '<del><span>\n\na\n\n</del>\n\nX',
  '<del>\n\n<s>a</s>\n\n</del>\n\nX', '<s>\n<div>\n</s>\n\nX', '<s>\n<div>a</div>\n</s>\n\nX', '<s>\n\n<details>\n\na\n\n</details>\n\n</s>\n\nX',
  '<s>\n\n<details>\n\na\n\n</s>\n\nX', '> <s>\n>\n> a\n>\n> </s>\n>\n> b\n\nX', 'a <s><b>c</s>\n\nX', '<s>\n\na <b>c\n\n</s>\n\nX',
  '<s><span>\n\na\n\n</s>\n\nX', '<s>\n\n<s>a</s>\n\n</s>\n\nX', '<code>\n<div>\n</code>\n\nX', '<code>\n<div>a</div>\n</code>\n\nX',
  '<code>\n\n<details>\n\na\n\n</details>\n\n</code>\n\nX', '<code>\n\n<details>\n\na\n\n</code>\n\nX',
  '> <code>\n>\n> a\n>\n> </code>\n>\n> b\n\nX', 'a <code><b>c</code>\n\nX', '<code>\n\na <b>c\n\n</code>\n\nX',
  '<code><span>\n\na\n\n</code>\n\nX', '<code>\n\n<s>a</s>\n\n</code>\n\nX', '<kbd>\n<div>a</div>\n</kbd>\n\nX',
  '<kbd>\n\n<details>\n\na\n\n</details>\n\n</kbd>\n\nX', '> <kbd>\n>\n> a\n>\n> </kbd>\n>\n> b\n\nX', 'a <kbd><b>c</kbd>\n\nX',
  '<kbd>\n\na <b>c\n\n</kbd>\n\nX', '<kbd><span>\n\na\n\n</kbd>\n\nX', '<kbd>\n\n<s>a</s>\n\n</kbd>\n\nX', '<pre>\n<div>\n</pre>\n\nX',
  '<pre>\n<div>a</div>\n</pre>\n\nX', '<pre>\n\n<details>\n\na\n\n</details>\n\n</pre>\n\nX', '<pre>\n\n<details>\n\na\n\n</pre>\n\nX',
  '> <pre>\n>\n> a\n>\n> </pre>\n>\n> b\n\nX', 'a <pre><b>c</pre>\n\nX', '<pre>\n\na <b>c\n\n</pre>\n\nX', '<pre><span>\n\na\n\n</pre>\n\nX',
  '<pre>\n\n<s>a</s>\n\n</pre>\n\nX',
];
const ASIDE = [
  '`a\nX\nb`', '[a]\n\n[a]: b\n"c\nX\nd"\n\nafter', '![a [x]\nX\nb](c)', '![a [x](y)\nX\nb](c)', '![a \\[x\nX\nb](c)', '![a ![x](y)\nX\nb](c)',
  '> a\nX', '~~a\nX\nb~~', '<del>\n\nX\n\n</del>', '<s>\n\nX\n\n</s>', '$$\nX\n$$', '```math\nX\n```', '$`a\nX\nb`$', '\\\\[a](b "c\nX\nd")',
  '[a](b "c\nX\nd")', '$$ a\nX\nb $$', '\\$$\nX\n$$', '$$\n**b** x\nX\n$$', '$$$\nX\n$$$', '$$\nX\n\\$$', '~~~~a\nX\nb~~~~', 'a~~b\nX\nc~~d',
  '~~a <b>\nX\n</b> b~~', 'a ~~(b\nX\nc)~~ d', '~~a ~b~\nX\nc~~', "[a]\n\n[a]: b\n'c\nX\nd'", '[a]\n\n[a]: b\n(c\nX\nd)', '[a]\n\n[a]: b\n   "c\nX\nd"',
  '[a]\n\n[a]: b\n"c\nd"\n[e]: f\n"g\nX\nh"', '[a]: b\n"c\nX\nd"', '[a]: b\n"c\nX\nd"   \nafter', '[a]: <b c>\n"c\nX\nd"', '- [a]: b\n  "c\n  X\n  d"',
  '- [a]: b\n  "c\nX\nd"', '![a `]`\nX\nb](c)', '![a <b title="]">\nX\nb](c)', '![a [x]\nX\nb][c]\n\n[c]: d', '![a\nX\nb]\n\n[a X b]: d',
  '![a `\nX\nb](c)`', '![a [x]\nX\nb](c "t")', '\\![a](b "c\nX\nd")', '[a [x] b](c "t\nX\nd")', '``a\nX\nb``', '$$a\nX\nb$$', '  $$\n  X\n  $$',
  '- a\n\n  $$\n  X\n  $$', '> $$\n> X\n> $$', '$$\na $ b\nX\n$$', '$$\n~~x~~\nX\n$$', '$$\n![a](b)\nX\n$$', '$$\n#5\nX\n$$', '$$\n@octocat\nX\n$$',
  '*$$\nX\n$$*', '<details>\n\n$$\nX\n$$\n\n</details>', '$$a$$ $$\nX\n$$', '$$  \nX\n$$', '$$\\\nX\n$$', '$$\n:x:\nX\n$$', '&#36;$\nX\n$$',
  '~~a ~~b\nX\nc~~', '~~a\nX\nb~~ c~~', '~~a~~ ~~b\nX\nc~~', '~~"a"\nX\n"b"~~', '~~a **b**\nX\nc~~', '**a ~~b\nX\nc~~ d**', '\u201c~~a\nX\nb~~\u201d',
  '~~a\nX\nb~~c', '~~a [b](c)\nX\nd~~', 'about ~5s\nX\nor 6~ more', '2 * 3 ~~b\nX\nc~~ 4 * 5', '- ~~a\n  X\n  b~~', '[a ![x](y) b](c "t\nX\nd")',
  '![a [x](y) b](c "t\nX\nd")', '[a](b(c(d)) "t\nX\nd")', '[](b "c\nX\nd")', '[a](<> "c\nX\nd")', '- [ ] [a](b "c\n  X\n  d")', '[^a](b "c\nX\nd")',
  '[a](b "c \\"\nX\nd")', '[a](b "`c\nX\nd`")', '[a](b "c `x\nX\nd") e`', '[a](b "c <b>\nX\nd")', '[a](b "c <b\nX\nd")', '![a\nX\nb][]\n\n[a X b]: d',
  '![a\nX\nb][C]\n\n[c]: d', '![a ![n]\nX\nb](c)\n\n[n]: y', '![a [n]\nX\nb](c)\n\n[n]: y', '[a]: b\n"c\nX\nd"\n===', '> [a]: b\n> "c\nX\nd"',
  '<pre>\nX\n</pre>', '<code>\nX\n</code>', '<strike>\nX\n</strike>', '<samp>\nX\n</samp>', '<kbd>\nX\n</kbd>', '<tt>\nX\n</tt>', '<s>a\nX\nb</s>',
  '<del>\n\nX', 'a <s>b\n\nX', 'a <code>b\n\nX', '<pre>a\n\nX', '<pre>\na\n\nX\n</pre>', '<del>\n\na </s>\n\nX\n\n</del>', '<del/>\n\nX',
  '<DEL>\n\nX\n\n</DEL>', '- <s>a\n\nX', '> <s>a\n\nX', '<kbd>\n\nX\n\n</kbd>', '<code>\n\nX\n\n</code>', '<samp>\n\nX\n\n</samp>',
  '<tt>\n\nX\n\n</tt>', '<strike>\n\nX\n\n</strike>', '<del>\n<details>\n\nX\n\n</details>\n</del>', '`a` `b\nX\nc`', '![a](b) ![c\nX\nd](e)',
  '[a](b "c") [d](e "f\nX\ng")', '``a `b\nX\nc``', '~~a `b~~\nX\nc`', '~~[a\nX\nb](c)~~', '![a `[`\nX\nb](c)', '\\\\`a\nX\nb`', '~~a `~~`\nX\nb~~',
  '[a\nb]: c\n"d\nX\ne"', '[^1]: b\nX', '[a]: <>\n"c\nX\nd"', '[a]:\nb\n"c\nX\nd"', '**$$\nX\n$$**', '$$\n&lt;\nX\n$$', '$$\n[a]\nX\n$$',
  '$$\na * b\nX\n$$', '- > a\nX', '<blockquote>\n\nX\n\n</blockquote>', '- a <s>b\n\nX', '<blockquote><s>a</blockquote>\n\nX',
  '- a <strike>b\n\nX', 'a <strike>b\n\nX', '<blockquote><strike>a</blockquote>\n\nX', '- a <code>b\n\nX', '<blockquote><code>a</blockquote>\n\nX',
  '- a <tt>b\n\nX', 'a <tt>b\n\nX', '<blockquote><tt>a</blockquote>\n\nX', 'a <pre>b\n\nX', 'a <div><del>b\n\nX', 'a <details><del>b\n\nX',
  'a <b><s>b</b>\n\nX', '<del>\n\na <del>b\n\nc</del>\n\nX', '<del>\n\n- a <del>b\n\nX\n\n</del>', '$$\nhttps://\nX\n$$',
  '$$\nahttps://example.com\nX\n$$', '$$\nawww.example.com\nX\n$$', '$$\na@b\nX\n$$', '$$\na@b.c1\nX\n$$', '$$\na@b.c-\nX\n$$',
  '$$\nftp://example.com\nX\n$$', '$$\nhttps://a_b.example_c.com\nX\n$$', '$$\n{www.example.com\nX\n$$', '$$\nhttps:\\//example.com\nX\n$$',
  '$$\n@octocat\nX\n$$', '$$\n[^1]\nX\n$$', '<del>\n\na\n\nX\n\n</del>', 'a\n\n<del>\n\nb\n\nX\n\n</del>', 'a <hr><del>b\n\nX',
  'a <div></div><del>b\n\nX', 'a </p><del>b\n\nX', '<s><s>a\n\n<s><s>b\n\nc</s></s></s>\n\nX', '<del><s>a</del>\n\nX', '<div><s>a</div>\n\nX',
  '<pre><code>a</pre>\n\nX', '<details>\n<s>a\n\n</details>\n\nX', '<s>a\n\n```\nb\n```\n\nX', '<s>a\n\n| b |\n|---|\n| c</s> |\n\nX',
  '$$\na@b.com_\nX\n$$', '$$\nhttps://example.com_\nX\n$$', '$$\nhttps://-a\nX\n$$', '$$\n[www.example.com]\nX\n$$', '$$\n[https://a.com]\nX\n$$',
  '$$\na@b..com\nX\n$$', '<del>\n\nc</del>\n\nX', '<del>\n\nc\n\n</del> d\n\nX', '<del>\n\n- c</del>\n\nX', '<del>\n\n- c\n\n  </del>\n\nX',
  '<details><summary>a</summary>\n\nb <s>c\n\n</details>\n\nX', '**a <s>b**\n\nX',
  '<details><summary>a</summary>\n\nb <strike>c\n\n</details>\n\nX', '**a <strike>b**\n\nX',
  '<details><summary>a</summary>\n\nb <code>c\n\n</details>\n\nX', '**a <code>b**\n\nX',
  '<details><summary>a</summary>\n\nb <tt>c\n\n</details>\n\nX', '**a <tt>b**\n\nX', '<kbd>\n\nc</kbd>\n\nX', '<kbd>\n\nc\n\n</kbd> d\n\nX',
  '<kbd>\n\n- c</kbd>\n\nX', '<kbd>\n\n- c\n\n  </kbd>\n\nX', '<samp>\n\nc</samp>\n\nX', '<samp>\n\nc\n\n</samp> d\n\nX',
  '<samp>\n\n- c</samp>\n\nX', '<samp>\n\n- c\n\n  </samp>\n\nX', '**a <pre>b**\n\nX', '<del>\n<div>\n</del>\n\nX',
  '<del>\n\n<details>\n\na\n\n</del>\n\nX', '<kbd>\n<div>\n</kbd>\n\nX', '<kbd>\n\n<details>\n\na\n\n</kbd>\n\nX',
  '[a](b(c "d\nX\ne")', '![a](b(c "d\nX\ne")', '[a](b(c(d \'e\nX\nf\')', 'x\n>\n[a]: b "c\nX\nd"', 'x\n>\n    X', 'x\n>\na\n> b\nX',
];
const LEFT = [
  '- $$\n  X\n  $$', '1. $$\n   X\n   $$', '$$\n<b>x</b>\nX\n$$',
];
// GitHub draws these as text. Whether it makes a formula with a tag in it hangs on the tag, which the page reader calls in doubt. In a list with no blank line between its items it makes no formula, which the page reader does not tell apart from one that has some: they count for nothing.

const registry = gateRoute.loadRegistry();
const stampOf = member => { const { model, effort } = pinFor(registry, 'owner-claude', member); return `Route: host-verified ${model}/${effort} pin=owner-claude/${member}`; };
const STAMP = stampOf('BUILDER'), REVIEW = stampOf('opus');
const section = body => `## Pack changes\n\n${body}`;
const settled = body => rows.countedLines(body).filter(({ parsed }) => parsed?.items.some(item => item.kind === 'done')).map(({ line }) => line);
const taken = { true: 'counts', false: '-' };
// Each reader with a line it takes, as [the line, whether it counts in a body].
const READERS = {
  'a closing line, by the train finder': ['Refs #7', body => finder.memberLines(body).links.includes('Refs #7')],
  'a pack line, by the train finder': ['row-7: why', body => finder.memberLines(section(body)).pack.some(line => line.replace(/^> /, '') === 'row-7: why')],
  'a pack line, by the pack check': ['row-7: why', body => packLines(section(body)).some(({ under, text }) => under && text === 'row-7: why')],
  'a route stamp': [STAMP, body => gateRoute.routeProblem({ route: REVIEW }, body, 'RISKY', registry) === null],
  'a rows line': ['Rows #7: 1', body => settled(body).includes('Rows #7: 1')],
  'a UAT line': ['UAT: NOT_REQUIRED (x)', body => eligible.uatVerdict(body).state === 'NOT_REQUIRED'],
  'an agent UAT line': ['Agent UAT: PASSED (x)', body => eligible.agentUatVerdict(body).passed],
};
// A title in round brackets holds no bracket of its own, so a line with one ends it.
const asked = (forms, [line, counts]) => forms.filter(form => !(form.includes(']: b\n(c') && line.includes('('))).map(form => [form, taken[counts(form.replaceAll('X', line))]]);

for (const [name, reader] of Object.entries(READERS)) test(`only a line the page shows counts: ${name}`, () => {
  assert.deepEqual(asked([...ASIDE, ...LEFT], reader).filter(([, said]) => said !== '-'), []);
  // A rows line counts at the top of a page alone, so in no raw tag; the two UAT lines ask for the plain form in some places GitHub shows.
  const told = body => eligible.uatVerdict(body).state === 'invalid' || !['none', undefined].includes(eligible.agentUatVerdict(body).has);
  const strict = name === 'a rows line' ? form => form.includes('<') : /UAT/.test(name) ? form => !/^\\?\[a\\?\]\(b/.test(form) && told(form.replaceAll('X', reader[0])) : () => false;
  assert.deepEqual(asked(SHOWN, reader).filter(([form, said]) => said === '-' && !strict(form)), []);
});

test('where the page reader is not certain no line counts, and none before it is lost', () => {
  const unsure = '[a\n]: b', body = `Refs #7\n\n${unsure}\n\nRefs #8\n`;
  assert.equal(readPage(body).unsure.line, 2);
  assert.deepEqual(finder.memberLines(body), { links: ['Refs #7'], pack: [], unseen: [{ line: 6, text: 'Refs #8' }] });
  assert.deepEqual(packLines(`## Pack changes\n\nrow-1: why\n\n${unsure}\n\nrow-2: why`).filter(({ under }) => under).map(({ text }) => text).filter(Boolean), ['row-1: why']);
});

// ---- The train finder, through its own command ----

const ME = 'example-builder';
const sha = n => String(n).repeat(40).slice(0, 40);
const member = (number, words) => ({ number, body: `Change ${number}.\n\n${STAMP}\nUAT: NOT_REQUIRED (internal)\n\n${words}` });
function find(t, members) {
  const f = fixture(t), live = path.join(f.root, 'facts.json'), out = path.join(f.root, 'found.json');
  fs.writeFileSync(live, JSON.stringify({
    default_branch: 'main', viewer: ME, permissions: { [ME]: 'read' }, queue: {},
    pulls: members.map(({ number, body }) => ({ number, draft: false, user: { login: ME }, base: { ref: 'main' }, head: { sha: sha(number) }, body })),
    comments: Object.fromEntries(members.map(({ number }) => [number, [{ body: `Toolkit-G2: PASS ${sha(number)} tier=NORMAL\n${REVIEW}\nLows: 0\nMediums: 0\n---\nReport: x`, user: { login: ME }, author_association: 'OWNER', created_at: '2026-11-15T00:01:00Z', html_url: 'https://example.test/c' }]])),
    ...checkFacts.liveAll(members.map(({ number }) => [sha(number), [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }]])),
    files: Object.fromEntries(members.map(({ number }) => [number, ['b.txt']])),
  }));
  const said = train.run(['find', '--out', out, '--live', live], f.repo, f.opts);
  return { said, members: JSON.parse(fs.readFileSync(out, 'utf8')).members };
}

test('the finder takes a member\'s lines where its page shows them, and names each one it does not take', t => {
  const { said, members } = find(t, [
    member(1, 'Refs #101\n\n## Pack changes\n\n- row-1: why'),
    member(2, 'Refs #102\n\n<!--\nCloses #902\n-->\n\n## Pack changes\n\n- row-2: why\n\n<!-- a note -->\n\n- row-3: why\n\n```\n- row-9: why\n```'),
    member(3, '$$\nCloses #903\n$$\n\n`a\n## Pack changes`\n\n- row-9: why'),
  ]);
  assert.deepEqual(said.ready, ['#1', '#2', '#3']);
  assert.deepEqual(members.map(({ links, pack_changes: pack = [] }) => [links, pack]), [[['Refs #101'], ['- row-1: why']], [['Refs #102'], ['- row-2: why', '- row-3: why']], [[], []]]);
  const told = said.next.filter(line => line.includes('does not show'));
  const plain = 'as text, so the train takes nothing from there. If it should count, write it on a line of its own, outside comments, code, quotes and links, then run find again';
  assert.deepEqual(told, [`#2's page does not show line 9 of its description ("Closes #902"), line 21 of its description ("- row-9: why") ${plain}`, `#3's page does not show line 7 of its description ("Closes #903") ${plain}`]);
});

// ---- Each place that hides, drops, ends or refuses something, with four inputs ----

// In the page reader, as GitHub's own answer says: plain, a second line behind it, a second one open, and a page whose end the reader is not certain of, where
// nothing counts from there on. Each asks which of its closing lines the train finder takes.
const PLACES = {
  'a link\'s title over lines': [
    ['[a](b "c\nRefs #7\nd")', ''], ['[a](b "c\nRefs #7\nd")\nRefs #8', '8'], ['[a](b "c\nRefs #7\nd") [e](f "g\nRefs #8\nh")', ''], ['[a](b "c\nRefs #7\nd")\n\n<video>\n\nRefs #8', '']],
  'a picture\'s words': [
    ['![a\nRefs #7\nb](c)', ''], ['![a\nRefs #7\nb](c)\nRefs #8', '8'], ['![a ![d\nRefs #7\ne](f)\nRefs #8\nb](c)', ''], ['![a\nRefs #7\nb][c]\n\n<svg>\n\nRefs #8', '7']],
  'struck-out text': [
    ['~~a\nRefs #7\nb~~', ''], ['~~a\nRefs #7\nb~~\nRefs #8', '8'], ['~~a ~b\nRefs #7\nc~~\nRefs #8\nd~', '7 8'], ['~~a\nRefs #7\nb~~\n\n<select>\n\nRefs #8', '']],
  'code over lines': [
    ['`a\nRefs #7\nb`', ''], ['`a\nRefs #7\nb`\nRefs #8', '8'], ['`a ``b\nRefs #7\nc` d\nRefs #8\ne``', '8'], ['`a\nRefs #7\nb`\n\n<math>\n\nRefs #8', '']],
  'a formula': [
    ['$$\nRefs #7\n$$', ''], ['$$\nRefs #7\n$$\n\nRefs #8', '8'], ['$$\nRefs #7\n$$\n$$\nRefs #8\n$$', ''], ['$$\nRefs #7\n$$\n\n<video>\n\nRefs #8', '']],
  'an address in a formula': [
    ['$$\nhttps://example.com/a\nRefs #7\n$$', '7'], ['$$\nc@example.com\nRefs #7\n$$\n\nRefs #8', '7 8'], ['$$\n`https://` a\nRefs #7\n$$\n\n$$\nhttps://\nRefs #8\n$$', '7'], ['$$\nwww.example.com\nRefs #7\n$$\n\n<svg>\n\nRefs #8', '7']],
  'the rows of a link definition': [
    ['[a]: b\n"c\nRefs #7\nd"', ''], ['[a]: b\n"c\nRefs #7\nd"\nRefs #8', '8'], ['[a]: b\n"c\nRefs #7\nd"\n[e]: f\n(g\nRefs #8\nh)', ''], ['[a]: b\n"c\nRefs #7\nd"\n\n<select>\n\nRefs #8', '']],
  'a tag that strikes out or draws as code': [
    ['<del>\n\nRefs #7\n\n</del>', ''], ['<kbd>\n\nRefs #7\n\n</kbd>\n\nRefs #8', '8'], ['<s>\n\n<code>\n\nRefs #7\n\n</s>\n\nRefs #8', ''], ['<pre>\nRefs #7\n</pre>\n\n<math>\n\nRefs #8', '']],
  'a tag that ends with its paragraph': [
    ['a <del>b\n\nRefs #7', '7'], ['a <div><kbd>b\n\nRefs #7\n\n</kbd></div>\n\nRefs #8', '8'], ['a <del>b <samp>c\n\nRefs #7\n\nd <div></div><del>e\n\nRefs #8', '7'], ['a <del>b\n\nRefs #7\n\n<video>\n\nRefs #8', '7']],
  'a tag that goes on behind its block': [
    ['- a <s>b\n\nRefs #7', ''], ['> a <code>b\n\nRefs #7\n\nc</code>\n\nRefs #8', '8'], ['- <s>a <strike>b\n\nc</s>\n\nRefs #7\n\nd</strike>\n\nRefs #8', '8'], ['- a <tt>b\n\nRefs #7\n\n<svg>\n\nRefs #8', '']],
  'a fourth tag of a name': [
    ['<s><s><s><s>a\n\nb</s></s></s>\n\nRefs #7', '7'], ['<s><s><s>a\n\nb</s></s>\n\nRefs #7\n\nc</s>\n\nRefs #8', '8'], ['<s>a\n\n<s><s><s>b\n\nc</s></s></s>\n\nRefs #7\n\nd</s>\n\nRefs #8', ''], ['<s><s><s><s>a\n\nb</s></s></s>\n\nRefs #7\n\n<math>\n\nRefs #8', '7']],
  'an end tag in a cell': [
    ['<s>a\n\n| b |\n|---|\n| c</s> |\n\nRefs #7', ''], ['<del>\n\n| b |\n|---|\n| c</del> |\n\nRefs #7\n\n</del>\n\nRefs #8', '8'], ['| a | b |\n|---|---|\n| <s>c | </s>d <code>e |\n\nRefs #7', '7'], ['<s>a\n\n| b |\n|---|\n| c</s> |\n\nRefs #7\n\n<video>\n\nRefs #8', '']],
  'an end tag in another paragraph': [
    ['<del>\n\na</del>\n\nRefs #7', ''], ['<del>\n\na</del>\n\nRefs #7\n\n</del>\n\nRefs #8', '8'], ['<del>\n\na <del>b</del></del>\n\nRefs #7\n\n- c\n\n  </del>\n\nRefs #8', ''], ['<samp>\n\na</samp>\n\nRefs #7\n\n<select>\n\nRefs #8', '']],
  'a comment': [
    ['<!-- a\nRefs #7\n-->', ''], ['<!-- a\nRefs #7\n-->\nRefs #8', '8'], ['<!-- a\nRefs #7\n<!-- b -->\nRefs #8\n-->', '8'], ['a\n<!-- b\nRefs #7\n\nRefs #8', '']],
  'a fenced block': [
    ['```\nRefs #7\n```', ''], ['```\nRefs #7\n```\nRefs #8', '8'], ['~~~\n```\nRefs #7\n~~~\nRefs #8\n```', '8'], ['```\nRefs #7\n```\n\n<math>\n\nRefs #8', '']],
  'words of a quote above': [
    ['> a\nRefs #7', ''], ['> a\nRefs #7\n\nRefs #8', '8'], ['> a\nRefs #7\n> b\nRefs #8', ''], ['> a\nRefs #7\n\n<svg>\n\nRefs #8', '']],
  'an address with a bracket that stays open': [
    ['[a](b(c "d\nRefs #7\ne")', ''], ['[a](b(c "d\nRefs #7\ne")\nRefs #8', '8'], ['![a](b(c(d \'e\nRefs #7\nf\')\n[g](h "i\nRefs #8\nj")', ''], ['[a](b(c "d\nRefs #7\ne")\n\n<video>\n\nRefs #8', '']],
  'a quote line with no words': [
    ['x\n>\n[a]: b "c\nRefs #7\nd"', ''], ['x\n>\n    Refs #7\n\nRefs #8', '8'], ['x\n>\na\n> b\nRefs #7\n\nRefs #8', '8'], ['x\n>\n[a]: b "c\nRefs #7\nd"\n\n<svg>\n\nRefs #8', '']],
  'where an address and its title end': [
    ['[a](b "c\\"\nRefs #7\nd")', ''], ['[a](b "c" d\nRefs #7\ne")\nRefs #8', '7 8'], ['[a](<b\\>c> "d\nRefs #7\ne")\n[f](<g h "i\nRefs #8\nj")', '8'], ['[a](b\n"c\nRefs #7\nd")\n\n<math>\n\nRefs #8', '']],
  'a tag in a link': [
    ['[a](b "c <del>")\n\nRefs #7', ''], ['[a](b c <del>d\nRefs #7\ne</del>)\nRefs #8', ''], ['[a](b "c <del>\nRefs #7\n</del>")\nRefs #8', ''], ['Refs #7\n\n[a](b "<s>")\n\n<video>\n\nRefs #8', '7']],
  'an end tag that ends no block': [
    ['a <kbd>b\n</pre>\nRefs #7', ''], ['a <kbd>b</kbd> c\n</pre>\nRefs #7\nRefs #8', '7 8'], ['a <del>b\n</div>\nRefs #7\n\nRefs #8', '7 8'], ['a </pre> b\nRefs #7\n\n<select>\n\nRefs #8', '7']],
  'a fifth tag of a name': [
    ['<s><s><s><s><s>a\n\nb</s></s></s>\n\nRefs #7', '7'], ['<s><s><s><s><s>a\n\nb</s></s>\n\nRefs #7\n\nc</s>\n\nRefs #8', '8'], ['<s>a\n\n<s>b\n\n<s>c\n\n<s>d\n\nRefs #7\n\ne</s></s></s>\n\nRefs #8', ''], ['<s><s><s><s>a</s></s></s>\n\nRefs #7\n\n<math>\n\nRefs #8', '7']],
  'marks with blanks beside them': [
    ['a ~~ b\nRefs #7\nc~~', '7'], ['a\n|-|   \nb\n\nRefs #7\n\n# c   #   \nRefs #8', '7 8'], ['~~a\nRefs #7\nb ~~ c~~\nRefs #8', '8'], ['a ~~b\nRefs #7\nc ~~ d~~\n\n<video>\n\nRefs #8', '']],
  'the title of a definition that holds its own sign': [
    ['[a]: b "c\\"\nRefs #7\nd"', ''], ['Refs #8\n\n[a]: b "c\nRefs #7\nd\\" e"', '8'], ['[a]: b "c\\\\"\nRefs #7', ''], ['Refs #7\n\n[a]: b "c\\"\nRefs #8\n\n<svg>\n\nRefs #9', '7']],
  'the most brackets that an address opens': [
    [`[a](b${'('.repeat(32)}c "d\nRefs #7\ne")`, ''], [`[a](b${'('.repeat(33)}c "d\nRefs #7\ne")\nRefs #8`, '7 8'], [`[a](b${'('.repeat(32)}c${')'.repeat(32)} "d\nRefs #7\ne")\n[f](g${'('.repeat(33)}h${')'.repeat(33)} "i\nRefs #8\nj")`, '8'], [`[a](b${'('.repeat(33)}c "d\nRefs #7\ne")\n\n<video>\n\nRefs #8`, '7']],
  'a table\'s line that is only its sign': [
    ['| a |\n|---|\n| b |\n|\n~~c\nRefs #7\nd~~', ''], ['| a |\n|---|\n|\n`c\nRefs #7\nd`\n\nRefs #8', '8'], ['| a |\n|---|\n| b |\n | \nc <strike>\n\nRefs #7\n\nd</strike>\n\nRefs #8', '8'], ['| a |\n|---|\n||\n~~c\nRefs #7\nd~~\n\nRefs #8\n\n<video>\n\nRefs #9', '7 8']],
  'a block left open in a tag that ends': [
    ['<tt><pre>a\n\n</tt>\n\nRefs #7', ''], ['<b><pre>a\n\n</b>\n\nRefs #7\n\n</pre>\n\nRefs #8', '8'], ['a <s><blockquote>b\n\n</s>\n\nRefs #7\n\n</blockquote>\n\n<u><pre>c\n\n</u>\n\nRefs #8', ''], ['<s><div>a\n\n</s>\n\nRefs #7\n\n</div>\n\n<svg>\n\nRefs #8', '7']],
  'a definition with a bracket too many': [
    ['[a]: b)<tt>\nRefs #7', ''], ['[a]: b(c))d<s>\nRefs #7', ''], ['[a]: b(c)<s>\nRefs #7', '7'], ['[a]: b\\)<s>\nRefs #7\n\n[c]: d(e <s>\nRefs #8', '7']],
  'a block opened in a heading': [
    ['# <blockquote>\nRefs #7', '7'], ['a <pre>\n===\n# <b>c\n- <kbd>d</b>e\nRefs #7', '7'], ['# <s><pre>a\nRefs #7', ''], ['# <b><blockquote></b>\n\nRefs #7\n\n<blockquote>\n\n# a\n\nRefs #8', '7']],
  'a tag opened behind an end tag that ends no block': [
    ['a</pre><kbd>b\n\nRefs #7', ''], ['Refs #7\n\na</div>b <kbd>c\n\nRefs #8', '7'], ['a</div> <kbd>b</kbd>\n\nRefs #7', '7'], ['a</div>\n\nb <kbd>c\n\nRefs #7', '7']],
  'a formula with a tag': [
    ['$$</b>\nRefs #7\n$$ <blockquote>a\nb', ''], ['Refs #7\n\n$$ a</div>\nRefs #8\n$$ <b title="$$>">', '7'], ['$$ a<img>b$$\nRefs #7\n$$c$$', '7'], ['$$\n</div>\nRefs #7\n$$\n\n$$ a<span>\nRefs #8\n$$', '7']],
};
for (const [place, inputs] of Object.entries(PLACES)) test(`what hides or shows a line, four times each: ${place}`, () => {
  assert.deepEqual(inputs.map(([body]) => [body, finder.memberLines(body).links.map(line => line.slice('Refs #'.length)).join(' ')]), inputs);
});

const FENCE = '```', UNSURE = '<video>', H = '## Pack changes', BLOCK = '<!-- AI-AGENT-TOOLKIT:x -->', TAB = '| Member | Reviewed head |\n|---|---|', TRAIN = `## Merge train\n\n${TAB}`, row = n => `| #${n} | \`${sha(n)}\` |`;
const pack = body => finder.memberLines(body).pack, unseen = body => finder.memberLines(body).unseen.map(({ line, text }) => `${line} ${text}`);
const routed = body => gateRoute.routeProblem({ route: REVIEW }, body, 'RISKY', registry)?.replace(/:.*/, '') ?? null;
// In the scripts that take a line: [what is asked, the four inputs, each with its right answer].
const TAKES = {
  'a line under the heading, and the heading itself': [pack, [
    [`<!--\n${H}\n\nrow-1: a\n-->\n\nrow-2: b`, []], [`${FENCE}\n${H}\n${FENCE}\n\nrow-1: a\n\n${H}\n\nrow-2: b`, ['row-2: b']], [`${H}\n\nrow-1: a\n\n## Other\n\nrow-2: b\n\n${H}\n\nrow-3: c`, ['row-1: a']], [`${H}\n\nrow-1: a\n\n${UNSURE}\n\nrow-2: b`, ['row-1: a']]]],
  'the line that ends the section': [pack, [
    [`${H}\n\nrow-1: a\n\nRefs #7\n\nrow-2: b`, ['row-1: a']], [`${H}\n\nrow-1: a\n\n<!--\nRefs #7\n-->\n\nrow-2: b`, ['row-1: a', 'row-2: b']], [`${H}\n\n${FENCE}\nRefs #7\n## Other\n${FENCE}\n\nrow-1: a\n\nUAT: PASSED\n\nrow-2: b`, ['row-1: a']], [`${H}\n\nrow-1: a\n\n${UNSURE}\n\nRefs #7\n\nrow-2: b`, ['row-1: a']]]],
  'the page\'s own block that ends it': [pack, [
    [`${H}\n\nrow-1: a\n\n${BLOCK}\n\nrow-2: b`, ['row-1: a']], [`${H}\n\n${FENCE}\nAI-AGENT-TOOLKIT:x\n${FENCE}\n\nrow-1: a`, ['row-1: a']], [`${H}\n\n<!-- a note on\nAI-AGENT-TOOLKIT:x\n-->\n\nrow-1: a\n\n${BLOCK}\n\nrow-2: b`, ['row-1: a']], [`${H}\n\n${FENCE}\n${BLOCK}\n${FENCE}\n\nrow-1: a\n\n${UNSURE}\n\nrow-2: b`, ['row-1: a']]]],
  'what is said of a line that is not taken': [unseen, [
    ['<!--\nRefs #7\n-->', ['2 Refs #7']], ['<!--\nRefs #7\n-->\n\nRefs #7', []], [`${H}\n\n<!--\nrow-1: a\n-->\n\n${FENCE}\nrow-2: b\n${FENCE}\n\nrow-2: b`, ['4 row-1: a']], [`${UNSURE}\n\nRefs #7\n\n${H}\n\nrow-1: a`, ['3 Refs #7', `5 ${H}`]]]],
  'the route stamp of a risky change': [routed, [
    [`${FENCE}\n${STAMP}\n${FENCE}`, 'its page does not show its G1 route stamp as text'], [`<!--\nRefs #7\n-->\n\n${STAMP}`, null], [`~~a\n${STAMP}\nb~~\n\n$$\n${STAMP}\n$$`, "its body has 2 route stamp lines; the G1 builder's one stays"], [`${UNSURE}\n\n${STAMP}`, 'its page does not show its G1 route stamp as text']]],
  'a rows line': [settled, [
    ['~~a\nRows #7: 1\nb~~', []], ['~~a\nRows #7: 1\nb~~\n\nRows #7: 2', ['Rows #7: 2']], ['~~a\nRows #7: 1\nb~~\n\n$$\nRows #7: 2\n$$', []], [`Rows #7: 1\n\n${UNSURE}\n\nRows #7: 2`, ['Rows #7: 1']]]],
  'the members a train\'s page lists': [closure.mergeTrainMembers, [
    [`<!--\n${TRAIN}\n${row(7)}\n-->`, null], [`${TRAIN}\n${row(7)}\n\n### Ejected\n\n${TAB}\n${row(8)}`, [7]], [`${FENCE}\n### Ejected\n${row(9)}\n${FENCE}\n\n${TRAIN}\n${row(7)}\n${row(8)}`, [7, 8]], [`${UNSURE}\n\n${TRAIN}\n${row(7)}`, null]]],
};
// Behind a place where the reader is not certain: a line that claims settles nothing there, one that takes back still takes back, and a rows line is told
// with its number. Each asks a record comment, a description or a member of a train.
const said = claim => claim && (claim.none ? 'none' : claim.items.map(({ id, kind }) => `${id} ${kind}`).join(', '));
const TAG = { recorded: 'its PR #9 is in.', at: n => `2027-01-0${n}T00:00:00Z` };
const stateOf = texts => rows.rowState(1, { records: rows.rowRecords(texts.map((text, at) => ({ record: `INT-${at}`, text, created_at: TAG.at(at + 1) })), 7).get(1) ?? [] }).state;
const described = body => {
  const { claims, problems } = rows.prClaims(body);
  return [said(claims.get(7)) ?? '-', ...problems.map(problem => /^the page does not surely show (line \d+)/.exec(problem)?.[1] ?? (/ has \d rows lines/.test(problem) ? 'two lines' : 'no line'))].join('; ');
};
const recordOf = body => said(rows.recordClaim(`${TAG.recorded}\n\n${body}`, { task: 7, pr: 9 }));
const settledByMerges = bodies => [...rows.mergedSettled(bodies.map((body, at) => ({ merged_at: TAG.at(at + 1), claim: rows.prClaims(`Refs #7\n\n${body}`).claims.get(7) })))].join(' ');
const links = body => finder.memberLines(body).links;
const checked = body => packLines(body).filter(({ seen, under, text }) => seen && under && text.startsWith('row-')).map(({ text }) => text);
const DOUBT = `${UNSURE}\n\n`;
Object.assign(TAKES, {
  'a line under the heading, by the pack check': [checked, [
    [`${H}\n\nrow-1: a\n\n${DOUBT}row-2: b`, ['row-1: a']], [`${DOUBT}${H}\n\nrow-1: a`, []], [`${H}\n\n- row-1: a\n\n~~b\nrow-2: b\nc~~\n\nrow-3: c`, ['row-1: a', 'row-3: c']], [`${H}\n\n[a](b(c "d\nrow-1: a\ne")\n\nrow-2: b\n\n## Other\n\nrow-3: c`, ['row-2: b']]]],
  'the route stamp behind a doubt or in an address': [routed, [
    [`[a](b(c "d\n${STAMP}\ne")`, 'its page does not show its G1 route stamp as text'], [`${STAMP}\n\n${DOUBT}Refs #7`, null], [`${DOUBT}a\n\n${STAMP}`, 'its page does not show its G1 route stamp as text'], [`${STAMP}\n\n${DOUBT}${STAMP}`, "its body has 2 route stamp lines; the G1 builder's one stays"]]],
  'an undo in a record comment': [stateOf, [
    [['Rows: 1', `${DOUBT}Rows: 1 (undo)`], 'not started'], [['Rows: 1', `Rows: 2\n\n${DOUBT}Rows #7: 1 (undo)`], 'not started'],
    [['Rows: 1', `${DOUBT}Rows: 1 (undo)`, 'Rows: 1'], 'done'], [['Rows: 1', '~~a\nRows: 1 (undo)\nb~~'], 'not started']]],
  'a claim in a record comment': [stateOf, [
    [[`${DOUBT}Rows: 1`], 'not started'], [[`${DOUBT}Rows: 1 (dropped)`], 'not started'], [[`${DOUBT}Rows: 1 (moved #8)`, 'Rows: 1 (undo)'], 'not started'], [['Rows: 1 (dropped)'], 'dropped']]],
  'the record that stands in for a description': [recordOf, [
    [`${DOUBT}Rows: 1, 2 (undo), 3 (moved #8)`, '1 part, 2 undo, 3 part'], [`${DOUBT}Rows: none`, 'none'], [`Rows #8: 1\n\n${DOUBT}Rows #7: 2`, '2 part'], ['$$\nRows: 1\n$$', '1 part']]],
  'the rows line of a description, and what is told of it': [described, [
    [`Refs #7\n\n${DOUBT}Rows: 1`, '1 part; line 5'], [`Refs #7\n\nRows: 1\n\n${DOUBT}Rows: 1, 2`, '-; two lines; line 7'],
    ['Refs #7\n\n~~a\nRows: 1\nb~~', '1 part; line 4'], ['Refs #7\n\n~~a\nRows: 1\nb~~\n\nRows: 2', '-; two lines; line 4'],
    [`Refs #7\n\n${DOUBT}Rows: 1 (undo)\nRows: 2 (undo)`, '-; two lines; line 5; line 6'], [`Refs #7\n\nRows: none\n\n${DOUBT}Rows 1`, 'none; no line; line 7']]],
  'the undo of a merge after another': [settledByMerges, [
    [['Rows: 1, 2', `${DOUBT}Rows: 1 (undo)`], '2'], [['Rows: 1, 2', `${DOUBT}Rows: 1 (undo), 3`], '2'], [['Rows: 1', `${DOUBT}Rows: 1 (undo)`, 'Rows: 1'], '1'], [[`${DOUBT}Rows: 1`, 'Rows: 2'], '2']]],
  'a `Refs` beside a closing line': [links, [
    [`Closes #7\n\n${DOUBT}Refs #7`, ['Closes #7', 'Refs #7']], [`Closes #7\nCloses #8\n\n${DOUBT}Refs #8\nRefs #9`, ['Closes #7', 'Closes #8', 'Refs #8']],
    [`Refs #7\n\n${DOUBT}Closes #7`, ['Refs #7']], ['Fixes #7\n\n~~a\nRefs #7\nb~~', ['Fixes #7', 'Refs #7']]]],
  'a rows line that a train leaves': [unseen, [
    [`Refs #7\n\n${DOUBT}Rows: 1`, ['5 Rows: 1']], ['Refs #7\n\n~~a\nRows: 1\nb~~\n\nRows: 1', []], [`Closes #7\n\n${DOUBT}Refs #7\n\nRows: 1`, ['7 Rows: 1']], ['Refs #7\n\nRows: 1', []]]],
});
// What the page reader says of a line that does not count: "hidden" where it has seen what hides the line, a comment over it or a block of code that is surely one, and
// "unsure" in every other place, where a line that takes something back does so as the plain one does, and is told. GitHub's own answers, asked of its
// Markdown API. It draws some lines of the second list as plain words and some not, which the reader does not tell apart.
const NOT_COUNTED = {
  hidden: {
    'a comment': ['<!--\nX\n-->', '<!-- a\n\nX\nb -->', 'a <!-- b\nX\n--> c', '- a <!-- b\nX\n-->'],
    'a block of code': ['```\nX\n```', '~~~\nX\n~~~', '> a\n\n```\nX\n```', '```a\nb\nX'],
    'code by its indent': ['    X', 'a\n\n    X', '- a\n\n      X', 'a\n\n    b\n    X'],
    'a comment beside what puts others in doubt': ['<s>a\n\n<!--\nX\n-->', '[^f]: a\n\n<!--\nX\n-->', '# <b>a\n\n<!--\nX\n-->', '$5\n\n<!--\nX\n-->\n\n$5'],
  },
  unsure: {
    'place 1': ['> a\nX', '> - a\nX', '> [!NOTE]\n> a\nX', '> a\n> b\nX\nc'], // a line that goes on a quote above it
    'place 2': ['<blockquote>\n\nX\n\n</blockquote>', '<blockquote>\n\na\n\nX\n\n</blockquote>', '<div><blockquote>\n\nX\n\n</blockquote></div>', '<blockquote><p>a</p>\n\nX\n\n</blockquote>'], // a raw quote
    'place 3': ['- $$\nX\n$$', '1. $$\nX\n  $$', '- a\n- $$\nX\n$$', '- a\n\n- $$\nX\n$$'], // a formula in a list
    'place 4': ['<b>\n\n$$\nX\n$$\n\n</b>', 'a <b>b\n\n$$\nX\n$$', '# <b>a\n\n$$\nX\n$$', '- a <em>b\n\n$$\nX\n$$'], // a formula behind a raw tag
    'place 5': ['~~a </p>\nX\nb~~', '~~a <div>\nX\nb~~', '~~a <hr>\nX\nb~~', '~~a <li>\nX\nb~~'], // waves round a tag that ends the paragraph
    'place 6': ['<p><del>a\n\nX', '<p>\n<del>\n\nX\n\n</del>', '<dl><dt><del>a<dd>\n\nX', '<ul><li><del>a<li>b\n\nX'], // a struck tag in one that the next block ends
    'place 7': ['![a <s>b](c)\n\nX', '![a <pre>b](c)\n\nX', '![a <code>b](c)\n\nX', '[a <del>b](c)\nX'], // a struck tag in the words of a picture or a link
    'place 8': ['- <s>b\n\n  c\nX\n\n  $d$', '- a &#36;d$\n\n- <s>b\n\n  c\nX', '- a &dollar;d$\n\n- <strike>b\n\n  c\nX', '- a $b$\n- <s>c\n\nX'], // a struck tag on a page with a formula
    'place 9': ['![~~a\nX\nb~~](c)', '![a `b\nX\nc` d](e)', '![a <b title="\nX\n"> b](c)', '![a ![b](c "d\nX\ne") f](g)'], // marks in a picture's words
    'place 10': ['![a\nX\nb](c)', 'a ![b\nX\nc](d "e") f', '![a\nX\nb][c]\n\n[c]: d', '[![a\nX\nb](c)](d)'], // a picture's words
    'place 11': ['![a\nX\nb][c]\n\n[c]:\nhttps://a.example', '![a\nX\nb][d]\n\n[c]:\nhttps://a.example', '![a\nX\nb]\n\n[c]:\nhttps://a.example', '![a][\nX\n]\n\n[c]:\nhttps://a.example'], // a picture whose name the reader cannot find
    'place 12': ['a <kbd>b\nX\nc</kbd>', '<kbd>\n\nX\n\n</kbd>', 'a <samp>b\nX\nc</samp>', '<samp>\n\nX\n\n</samp>'], // a key or a program's words
    'place 13': ['[a]: b\n"c\nX\nd"', "[a]: b\n'c\nX\nd'", '[a]: <b>\n"c\nX\nd"', '[a]\n\n[a]: b\n"c\nX\nd"'], // a definition and its title
    'place 14': ['`a\nX\nb`', 'a ``b\nX\nc`` d', 'a <code>b\nX\nc</code>', '<tt>\n\nX\n\n</tt>'], // code over lines
    'place 15': ['<del>\n\nX\n\n</del>', 'a <del>b\nX\nc</del>', 'a <s>b\n\nX\n\n</s>', 'a <strike>b\nX\nc</strike>'], // a raw tag that strikes out or draws as code
    'place 16': ['~~a\nX\nb~~', '~a\nX\nb~', 'a ~~b\nX\nc~~ d', '~~![a](b)\nX\nb~~'], // waves that strike out
    'place 17': ['[a](b "c\nX\nd")', "[a](b 'c\nX\nd')", '![a](b "c\nX\nd")', '![a\nb](c "d\nX\ne")'], // a link's address and title
    'place 18': ['[a][\nX\n]\n\n[X]: b', '[a][b\nX\nc]\n\n[b X c]: d', '![a][\nX\n]\n\n[X]: b', '[a **b**][\nX\n]\n\n[X]: <b>'], // a link's name
    'place 19': ['$$\nX\n$$', '$$ a\nX\nb $$', 'a\n\n**$$\nX\n$$**\n\nb', '$$\n$a$\nX\n$$'], // a formula
    'place 20': ['**$$\nX\n$$', '$$\nX\n$$*', '_$$\nX\n$$', '$$\nX\n$$__'], // a formula beside a mark with no partner
    'place 21': ['$$\na[^1]\nX\n$$\n\n[^1]: n', '$$\na@b_c.de\nX\n$$', '$$\n&dollar;&dollar;\nX\n$$', '$$\n[^1]\nX\n$$\n\n[^1]: n'], // a formula that holds a note's mark, an address or its own sign
    'place 22': ['w[^f]\n\n[^f]: <s>a\n\nX', 'w[^f]\n\n[^f]: <strike>a\n\nX', 'w[^f]\n\n[^f]: <code>a\n\nX', 'w[^f]\n\n[^f]: <tt>a\n\nX'], // a raw tag left open in a footnote
    'place 23': ['[^f]: a <s>\n\nw[^f]\n\nX', '[^f]: <s>a\n\nX', 'w[^f]\n\n[^f]: n\n\n    <code>\n\nX', 'w[^f]\n\n[^f]: a <s>b\n\n<div>\n\nX\n\n</div>'], // the same, in other forms of the note
    'place 24': ['<a href="x">\n\n~~a\n[b](c)\nX\nd~~', 'a <a href="x">b\n\n~~a\n[b](c)\nX\nd~~', '<a href="x">\n\n~~a\nhttps://e.example\nX\nd~~', '<a href="x">\n\n~~a[^1]\nX\nd~~\n\n[^1]: n'], // waves round a link, behind a raw link left open
    'place 25': ['[a [x] b](c "t\nX\nd")\n\n[x]:\nhttps://a.example', '[a [b][x] d](c "t\nX\nd")\n\n[x]:\nhttps://a.example', '[a [z] b][\nX\n]\n\n[X]: b\n\n[z]:\nhttps://a.example', '[a [x][] b](c "t\nX\nd")\n\n[x]:\nhttps://a.example'], // a link round a name whose definition the reader cannot read
    'place 26': ['[ ]: b\n"c\nX\nd"', '[a]: <b\\>\n"c\nX\nd"', '[ ]: <b>\n"c\nX\nd"', '[a]: <b c\\>\n\'d\nX\ne\''], // what looks like a definition
    'place 27': ['w[^f]\n\n[^f]: <!-- a\n\nX\n\n<!-- b -->', 'w[^f]\n\n[^f]: n\n\n    <!-- a\n\nX\n\n<!-- b -->\n\nc', '[^f]: <!-- a\n\nX\n\n<!-- b -->', 'w[^f]\n\n[^f]: <!-- a\n\nX\n\n- <!-- b -->'], // a comment left open in a footnote
    'place 28': ['<div><pre>\n\nX\n\n</pre></div>', 'a <pre>b\n\nX', 'a <pre>b\nX\nc</pre>', '<span><pre>\n\nX\n\n</pre></span>'], // a raw tag that draws a block of code
    'place 29': [81, 85, 90, 100].map(size => `a ${'`'.repeat(size)}b\nX\nc${'`'.repeat(size)}`), // runs of more signs than GitHub reads code between
    'place 30': ['a <?b\nX\n?>', 'a <?b\nX\n???>', 'a <![CDATA[\nX\n]]>', 'a <!A b\nX\nc>'], // an instruction or a declaration
    'place 31': ['<a title="\nX\n">b</a>', 'a <b title="\nX\n">b</b>', '<p title="\nX\n">b</p>', 'a <img alt="\nX\n">'], // a tag's value
  },
};
for (const [word, places] of Object.entries(NOT_COUNTED)) for (const [place, forms] of Object.entries(places)) test(`a line that does not count is ${word}, and takes back ${word === 'unsure' ? 'as a plain one does' : 'nothing'}: ${place}`, () => {
  const unsure = word === 'unsure';
  for (const form of forms) {
    const put = line => form.replaceAll('X', line), at = put('Refs #7').split('\n').findIndex(line => line.trim() === 'Refs #7');
    assert.equal(shownLines(put('Refs #7'))[at].seen, word, form);
    assert.deepEqual(settled(`Rows #7: 2\n\n${put('Rows #7: 1')}`), ['Rows #7: 2'], `${form}: a claim, and the plain one above it`);
    assert.equal(stateOf(['Rows: 1', put('Rows: 1 (undo)')]), unsure ? 'not started' : 'done', `${form}: an undo in a record comment`);
    assert.equal(described(`Refs #7\n\nRows: 2\n\n${put('Rows: 2')}`), unsure ? `-; two lines; line ${at + 5}` : '2 done', `${form}: a second rows line`);
    assert.deepEqual(links(`Closes #7\n\n${put('Refs #7')}`), unsure ? ['Closes #7', 'Refs #7'] : ['Closes #7'], `${form}: a Refs beside a closing line`);
    assert.deepEqual(unseen(`Closes #7\n\n${put('Refs #7')}`), unsure ? [] : [`${at + 3} Refs #7`], `${form}: what is told`);
  }
});
test('a line in a raw block of code is in doubt, and a `Refs` there still keeps its task open', () => {
  for (const form of ['<pre>\nX\n</pre>', '<pre>\n\nX\n\n</pre>', '<pre>a\nX\nb</pre>', '<PRE>\nX\n</PRE>']) {
    const body = `Closes #7\n\n${form.replace('X', 'Refs #7')}`;
    assert.equal(shownLines(body).find(one => one.line === 'Refs #7').seen, 'unsure', form);
    assert.deepEqual(links(body), ['Closes #7', 'Refs #7'], form);
  }
});
test('a tag left open in a footnote leaves each kind of line behind it in doubt', () => {
  for (const tag of ['s', 'strike', 'code', 'tt']) for (const line of ['- X', '> X', '## X', '| X |\n|---|']) {
    const body = `w[^f]\n\n[^f]: a <${tag}>\n\n${line}`.replace('X', 'Refs #7');
    assert.equal(shownLines(body).find(one => one.line.includes('Refs #7')).seen, 'unsure', body);
  }
});
test('the line that is told is counted in the description as written, its own blocks with it', () => {
  const block = '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN NAV v2 toolkit=3.0.0 sha256=000000000000 -->\na\nb\n<!-- AI-AGENT-TOOLKIT:programme-state:END NAV -->\n';
  for (const [body, line] of [[`Refs #7\n\n${DOUBT}Rows: 1`, 5], [`${block}Refs #7\n\n${DOUBT}Rows: 1`, 9], [`Refs #7\n\n${DOUBT}Rows: 1\n\n${block}`, 5], [`${block}Refs #7\r\n\r\n${DOUBT}Rows: 1\n\nRows: 2`, 9]]) {
    assert.equal(body.split(/\r?\n/)[line - 1], 'Rows: 1');
    assert.match(rows.prClaims(body).problems.find(problem => problem.includes('surely')), new RegExp(`^the page does not surely show line ${line} .*on a line of its own outside comments, code, quotes and links$`));
  }
});
// Where a page looks as if a comment, a tag's value or a block of code took the line, and where it does: what the reader says of each, four times a place. GitHub draws the
// line in each that is "shown". A line there takes back as anywhere else, by the train finder; the forms of probes 14 and 15 by the `Rows` reader too.
const AS_DRAWN = {
  'probe 14, place 1': [['a <?b\nX\n??> c', 'shown'], ['a <?b\nX\n?> c', 'unsure'], ['a <?b\nX\n???> c', 'unsure'], ['a <?b ??>\nX\nc ?> d', 'shown']],
  'probe 14, place 2': [['a <![CDATA[b\nX\n]]]> c', 'shown'], ['a <![CDATA[b\nX\n]]>', 'unsure'], ['a <![CDATA[b\nX\n]]]]> c', 'shown'], ['a <![cdata[b\nX\n]]> c', 'unsure']],
  'probe 14, place 3': [['a <!doctype html\nX\nb> c', 'shown'], ['a <!A1 b\nX\nc> d', 'shown'], ['a <!A b\nX\nc> d', 'unsure'], ['a <!A\nX\nb> c', 'unsure']],
  'probe 15': [['<search title="a" "\nX\n">', 'shown'], ['w\n<search a="b" "\nX\n">', 'shown'], ['w <search>\nX\n</search>', 'shown'], ['w <search a="\nX\n">b</search>', 'unsure']],
  'probe 16': [['<div a=b"c=">\nX\n">', 'shown'], ['<div a=b=">\n<b title=" d><!--">\nX\n-->', 'shown'], ['<div =">\nX\n">', 'shown'], ['<div><a href=https://a.example/?q=">b</a>\nX\n<a href="c">d</a></div>', 'shown']],
  'probe 17, place 1': [['a | b\n    -|-\n    X', 'shown'], ['a | b <!--\n    -|-\nX\n-->', 'hidden'], ['a | b\n   -|-\nX', 'shown'], ['- a | b\n      -|-\n      X', 'shown']],
  'probe 17, place 2': [['a\n-|-\nb | c\n-|-\n    X', 'shown'], ['a\n-|-\nb | c <!--\n-|-\nX\n-->', 'hidden'], ['a\n-|-\n\nb | c\n-|-\nX', 'shown'], ['a\n|-|-|\nb | c\n|-|-|\nd `\nX\n`', 'unsure']],
  'probe 17, place 3': [['a \\\\| b\n-|-\n    X', 'shown'], ['a \\\\| b <!--\n|-|\nX\n-->', 'shown'], ['a | \u00a0\n-|-\n    X', 'unsure'], ['a ||\n-|-\n~~b\nX\nc~~', 'shown']],
  'probe 17, place 4': [['<!a>\n    X', 'shown'], ['<!a\n\n~~~\n>\n~~~\n\nX\n\n~~~', 'shown'], ['<!A b>\n\n    X', 'hidden'], ['<!A b\nX\n>', 'unsure']],
  'place 32': [['x\n>\n    X', 'unsure'], ['# a\n    X', 'unsure'], ['<!A b>\n    X', 'unsure'], ['---\n\n    a\n    X', 'hidden']], // code by its indent right behind another line, or behind a blank one
  'place 33': [['<![cdata[a\n>\n~~~\nX\n]]>', 'shown'], ['<![cdata[a]]>\nX', 'shown'], ['<![cdata[a\n\nX\n]]>', 'unsure'], ['<![cdata[a]]>\n\n    X', 'hidden']], // a block that opens in small letters
  'place 34': [['a <?b <i title="??> <!--"> c\nX\n--> d', 'shown'], ['a <![CDATA[b <i title="]]]> <!--"> c\nX\n--> d', 'shown'], ['a <!b <i title="> <!--"> c\nX\n--> d', 'shown'], ['a <!A <i title="> <!-- c\nX\n--> d', 'hidden']], // a comment behind a mark
  'place 35': [['<!a\n\n~~~\n>\n~~~\nX\n~~~', 'shown'], ['<search a b\n~~~\nc\n\n~~~\nX\n~~~', 'shown'], ['a | b\n    -|-\n    >\n    X', 'shown'], ['<!a\n~~~\nX\n>', 'hidden']], // a block of code behind one
  'place 36': [['<?a\nX\n?>', 'unsure'], ['~~a <!-- b\nX\nc --> d~~', 'unsure'], ['<![CDATA[\nX\n]]>', 'unsure'], ['<!-- <?a\nX\n?> -->', 'hidden']], // such a mark as a block, a comment within waves, and a comment
  'place 37': [['w [^a b\nX\nc] d', 'unsure'], ['w ![^a b\nX\nc] d', 'unsure'], ['w [^a <?a\nX\n??> b]', 'unsure'], ['w [^a <?a\nX\n??> b\n\nc]', 'shown']], // a note's brackets that name no note
};
for (const [place, forms] of Object.entries(AS_DRAWN)) test(`a line is hidden by what hides it alone: ${place}`, () => {
  for (const [form, word] of forms) {
    const body = form.replace('X', LINE), at = body.split('\n').findIndex(line => line.trim() === LINE), both = `Closes #7\n\n${body}`;
    assert.equal(shownLines(body)[at].seen, word, form);
    assert.deepEqual(links(body), word === 'shown' ? [LINE] : [], `${form}: a claim`);
    assert.deepEqual([links(both), unseen(both)], word === 'hidden' ? [['Closes #7'], [`${at + 3} ${LINE}`]] : [['Closes #7', LINE], []], `${form}: a Refs beside a closing line`);
    if (/^probe 1[45]/.test(place)) assert.match(described(`Refs #7\n\nRows: 2\n\n${form.replace('X', 'Rows: 2 (undo)')}`), /^-; two lines/, `${form}: a second rows line`);
  }
});
test('no line that GitHub draws is called hidden, none is without a comment or a block of code to hide it, and none that GitHub does not draw counts', () => {
  const DRAWN = fs.readFileSync(path.join(__dirname, 'fixtures', 'page-forms-drawn.txt'), 'utf8').replace(/\s/g, '');
  assert.equal(DRAWN.length, FORMS.length);
  const read = FORMS.map((entry, number) => ({ ...entry, number, drawn: DRAWN[number] === '1', seen: shownLines(entry.form)[entry.form.split('\n').findIndex(line => line.includes(LINE))].seen }));
  const hidden = read.filter(({ seen }) => seen === 'hidden');
  assert.deepEqual(read.filter(({ drawn, seen }) => seen === 'shown' && !drawn).map(({ number, form }) => [number, form]), []);
  assert.deepEqual(hidden.filter(({ drawn, comment, code }) => drawn || !comment && !code).map(({ number, form }) => [number, form]), []);
  assert.ok(hidden.some(({ comment }) => comment) && hidden.some(({ code }) => code));
});
for (const [place, [ask, inputs]] of Object.entries(TAKES)) test(`what a script takes or leaves, four times each: ${place}`, () => {
  assert.deepEqual(inputs.map(([body]) => [body, ask(body)]), inputs);
});
