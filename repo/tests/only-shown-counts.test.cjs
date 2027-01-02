'use strict';

// Only what a page shows counts: a line of a description that a script takes for an answer, an order or a fact is taken where GitHub draws it as a
// line of the page (skills/github-program-reconciler/scripts/github-page.cjs). Every reader gives the same line in the same place the same answer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const closure = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { readPage } = require('../../skills/github-program-reconciler/scripts/github-page.cjs');
const rows = require('../../skills/github-program-reconciler/scripts/programme-rows.cjs');
const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');
const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const gateRoute = require('../scripts/toolkit-gate-route.cjs');
const { packLines } = require('../scripts/toolkit-hook-pack-expectations.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');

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
  '$$\n<b>x</b>\nX\n$$', '$$\n[x](y)\nX\n$$', '<div>\n$$\nX\n$$\n</div>', 'a $$5 and\nX\n$$6 b', '$\nX\n$', '$$\n<!-- x -->\nX\n$$', '~~ a\nX\nb~~',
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
];
const LEFT = [
  '- $$\n  X\n  $$', '1. $$\n   X\n   $$',
];
// GitHub draws these two as text. In a list with no blank line between its items it makes no formula, which the page reader does not tell apart from one that has some: they count for nothing.

const STAMP = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER', REVIEW = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
const registry = gateRoute.loadRegistry();
const section = body => `## Pack changes\n\n${body}`;
const taken = { true: 'counts', false: '-' };
// Each reader with a line it takes, as [the line, whether it counts in a body].
const READERS = {
  'a closing line, by the train finder': ['Refs #7', body => finder.memberLines(body).links.includes('Refs #7')],
  'a pack line, by the train finder': ['row-7: why', body => finder.memberLines(section(body)).pack.some(line => line.replace(/^> /, '') === 'row-7: why')],
  'a pack line, by the pack check': ['row-7: why', body => packLines(section(body)).some(({ under, text }) => under && text === 'row-7: why')],
  'a route stamp': [STAMP, body => gateRoute.routeProblem({ route: REVIEW }, body, 'RISKY', registry) === null],
  'a rows line': ['Rows #7: 1', body => rows.rowsLines(body).includes('Rows #7: 1')],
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
