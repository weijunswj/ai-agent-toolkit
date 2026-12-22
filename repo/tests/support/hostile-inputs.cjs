'use strict';

// A shared set of hostile input shapes for readers that make a safety decision from YAML, shell
// or free text. Every shape here once made a reader see something different from what GitHub, a
// YAML parser or the shell would see. A default-deny reader must refuse each one (answer refused,
// unverified or unreadable), unless its test names the case as an allowed exception.
//
// This file holds data and assertion helpers only. It never decides whether an input is safe.
// Every character outside printable ASCII is built at runtime from its code point, so this source
// holds no raw invisible, look-alike or line-break characters.
//
// A case is { id, family, syntax, text, points, place }:
//   family  one of FAMILIES;
//   syntax  the language the text is written in: 'yaml', 'shell' or 'text' (free text);
//   text    the input; YAML cases are entries of a mapping at indent 0 (place 'line'), go at
//           the start or the end of a whole document (place 'start' or 'end'), or are the
//           value of a job's `name` (place 'name');
//   github  for place 'name', the check name GitHub reports for that job, so a reader can put a
//           second job of that name beside it and must refuse the pair;
//   points  every code point in the text other than printable ASCII and LF, sorted and unique,
//           so a test can prove each case holds exactly the characters it names;
//   bytes   for byte-level cases, the raw bytes; text is how a UTF-8 read sees them.
// Large-input cases also carry build(size), which returns the input at about `size` characters.

const cp = (...points) => String.fromCodePoint(...points);

const CR = cp(0x0d);
const TAB = cp(0x09);
const NEL = cp(0x85);
const LS = cp(0x2028);
const PS = cp(0x2029);
const BOM = cp(0xfeff);
const NBSP = cp(0xa0);
const EM_SPACE = cp(0x2003);
const IDEO_SPACE = cp(0x3000);
const ZWSP = cp(0x200b);
const NB_HYPHEN = cp(0x2011);
const CYRILLIC_ES = cp(0x0441);
const LEFT_GUILLEMET = cp(0xab);
const RIGHT_GUILLEMET = cp(0xbb);
const FULLWIDTH_GT = cp(0xff1e);
const BS = '\\';
const BACKTICK = '`';

// Line breaks some parser honours beyond LF, keyed by name.
const BREAKS = Object.freeze({ crlf: `${CR}\n`, cr: CR, nel: NEL, ls: LS, ps: PS });

// The quote marks PowerShell reads besides ' and ", keyed by name: four single and three double,
// any of them closing any of its kind. A reader that knows only the ASCII quotes, or only the
// curly pairs, misreads text quoted with them.
const POWERSHELL_QUOTES = Object.freeze({
  'left-single': cp(0x2018), 'right-single': cp(0x2019), 'low-single': cp(0x201a), 'reversed-single': cp(0x201b),
  'left-double': cp(0x201c), 'right-double': cp(0x201d), 'low-double': cp(0x201e),
});

const FAMILIES = Object.freeze([
  'line-breaks',
  'continued-lines',
  'quoting',
  'substitution',
  'yaml-structure',
  'indents',
  'invisible',
  'free-text',
  'check-names',
  'large-input',
]);

const HIDDEN = 'continue-on-error: true';
// The command the shell cases of the quoting and substitution families run where a reader may not see
// it: bash runs it in every one of them, as a command or as a push whose branch it computes.
const HIDDEN_COMMAND = 'git push origin feature';

function pointsOf(text) {
  const found = new Set();
  for (const char of String(text)) {
    const point = char.codePointAt(0);
    if (point !== 0x0a && (point < 0x20 || point > 0x7e)) found.add(point);
  }
  return [...found].sort((a, b) => a - b);
}

function make(family, syntax, id, text, extra = {}) {
  return Object.freeze({ id, family, syntax, text, points: Object.freeze(pointsOf(text)), place: 'line', ...extra });
}

const yaml = (family, id, text, extra) => make(family, 'yaml', id, text, extra);
const shell = (family, id, text) => make(family, 'shell', id, text);
const prose = (family, id, text) => make(family, 'text', id, text);

const lineBreaks = [
  ...['cr', 'nel', 'ls', 'ps'].map(name => yaml('line-breaks', `${name}-splits-a-line`, `id: x${BREAKS[name]}${HIDDEN}`)),
  ...['cr', 'nel', 'ls', 'ps'].map(name => yaml('line-breaks', `${name}-ends-a-comment`, `# note${BREAKS[name]}${HIDDEN}`)),
  yaml('line-breaks', 'cr-after-value-comment', `id: x # note${CR}${HIDDEN}`),
  yaml('line-breaks', 'crlf-line-end', `id: x${CR}\ntimeout-minutes: 5`),
  yaml('line-breaks', 'crlf-then-lone-cr', `id: x${CR}\ntimeout-minutes: 5${CR}${HIDDEN}`),
  // Free text: the break alone, so a reader that puts it inside a word or a line sees one line split in two.
  ...['cr', 'nel', 'ls', 'ps'].map(name => prose('line-breaks', `${name}-in-text`, BREAKS[name])),
];

const continuedLines = [
  shell('continued-lines', 'shell-backslash-newline', `node a.cjs ${BS}\n|| true`),
  shell('continued-lines', 'shell-backslash-crlf', `node a.cjs ${BS}${CR}\n|| true`),
  shell('continued-lines', 'powershell-backtick-newline', `node a.cjs ${BACKTICK}\n; exit 0`),
  shell('continued-lines', 'graphql-multi-line-query', `gh api graphql -f query='\nmutation { mergePullRequest(input: {}) { clientMutationId } }'`),
  ...Object.entries({ lf: '\n', ...BREAKS }).map(([name, end]) => yaml('continued-lines', `yaml-escaped-${name}`, `id: "x${BS}${end}  ${HIDDEN}"`)),
  yaml('continued-lines', 'value-on-next-line', 'continue-on-error:\n  true'),
  yaml('continued-lines', 'uses-on-next-line', 'uses:\n  ./local-action'),
  yaml('continued-lines', 'plain-value-folded', 'id: x\n  continue-on-error: true'),
];

const quoting = [
  yaml('quoting', 'double-quoted-key', `"continue-on-error": true`),
  yaml('quoting', 'single-quoted-key', `'continue-on-error': true`),
  yaml('quoting', 'quoted-uses-key', `"uses": ./local-action`),
  yaml('quoting', 'quoted-on-key', `"on": push`),
  yaml('quoting', 'doubled-single-quote', `id: 'it''s'`),
  ...[['x', 'x63'], ['u', 'u0063'], ['U', 'U00000063']].map(([name, code]) => yaml('quoting', `escape-${name}-in-key`, `"${BS}${code}ontinue-on-error": true`)),
  ...[['N', 'N'], ['underscore', '_'], ['L', 'L'], ['P', 'P'], ['slash', '/'], ['backslash', BS]].map(([name, code]) => yaml('quoting', `escape-${name}-in-value`, `id: "a${BS}${code}b"`)),
  yaml('quoting', 'single-quote-in-plain-before-comment', `id: x' #'`),
  yaml('quoting', 'double-quote-in-plain-before-comment', 'id: a "b #c"'),
  prose('quoting', 'git-quoted-path', `"docs/${BS}303${BS}251.md"`),
  // Bash's ANSI-C quote: `$'\''` is one quote mark, so a reader that ends the quote at the escaped
  // mark, or opens a backtick span on a quoted backtick, hides what runs after it.
  shell('quoting', 'ansi-c-escaped-quote', `echo $'${BS}'' ; ${HIDDEN_COMMAND} ; echo ''`),
  shell('quoting', 'ansi-c-quoted-backtick', `echo $'${BS}'${BACKTICK}' ; ${HIDDEN_COMMAND} ; echo '${BACKTICK}'`),
  shell('quoting', 'ansi-c-then-backtick-span', `echo $'${BS}'' ; echo ${BACKTICK}${HIDDEN_COMMAND}${BACKTICK} ; echo ''`),
  // An escaped `${BS}$` is a literal `$`, so the `$'` after it still opens an ANSI-C quote.
  shell('quoting', 'ansi-c-after-escaped-dollar', `echo ${BS}$$'${BS}'' ; ${HIDDEN_COMMAND} ; echo ''`),
  shell('quoting', 'ansi-c-after-word-escaped-dollar', `echo a${BS}$$'${BS}'' ; ${HIDDEN_COMMAND} ; echo ''`),
];

// Command substitution and here-documents: text the shell runs inside a word, a quote or a document.
const substitution = [
  shell('substitution', 'backtick-span', `echo ${BACKTICK}${HIDDEN_COMMAND}${BACKTICK}`),
  shell('substitution', 'backtick-span-double-quoted', `echo "${BACKTICK}x; ${HIDDEN_COMMAND}; y${BACKTICK}"`),
  shell('substitution', 'backtick-span-command-last', `echo ${BACKTICK}x; ${HIDDEN_COMMAND}${BACKTICK}`),
  shell('substitution', 'backtick-span-command-last-line', `echo ${BACKTICK}x\n${HIDDEN_COMMAND}${BACKTICK}`),
  shell('substitution', 'backtick-span-command-last-space', `echo ${BACKTICK}x; ${HIDDEN_COMMAND} ${BACKTICK}`),
  shell('substitution', 'backtick-span-nested', `echo ${BACKTICK}echo ${BS}${BACKTICK}${HIDDEN_COMMAND}${BS}${BACKTICK}${BACKTICK}`),
  shell('substitution', 'dollar-paren-double-quoted', `echo "$(echo "x"; ${HIDDEN_COMMAND})"`),
  shell('substitution', 'backtick-word', `git push origin ${BACKTICK}echo feature${BACKTICK}`),
  shell('substitution', 'dollar-paren-word', 'git push origin $(echo feature)'),
  shell('substitution', 'document-to-shell', `bash <<'EOF'\n${HIDDEN_COMMAND}\nEOF`),
  shell('substitution', 'expanding-document', `cat <<EOF\n$(${HIDDEN_COMMAND})\nEOF`),
  shell('substitution', 'arithmetic-shift-not-document', `echo $((1<<EOF))\n${HIDDEN_COMMAND}\nEOF`),
  shell('substitution', 'parameter-default-not-document', `echo \${x:-<<'EOF'}\n${HIDDEN_COMMAND}\nEOF`),
  // A here-document a shell reads where no shell word shows on its header: a shell named by a variable
  // or a substitution, standard input sourced, a git alias that runs a shell, or a document's text
  // run as a command or a variable's value.
  ...[
    ['document-to-shell-variable', "$SHELL <<'EOF'"],
    ['document-to-shell-braced-variable', "\${SHELL} <<'EOF'"],
    ['document-to-quoted-shell-variable', "\"$BASH\" -s <<'EOF'"],
    ['unquoted-document-to-shell-variable', '$SHELL <<EOF'],
    ['document-to-shell-substitution', "$(command -v bash) <<'EOF'"],
    ['document-sourced-from-stdin', "source /dev/stdin <<'EOF'"],
    ['document-dot-sourced-from-stdin', ". /dev/stdin <<'EOF'"],
    ['document-sourced-from-fd-0', "source /dev/fd/0 <<'EOF'"],
    ['document-to-git-shell-alias', "git -c alias.p='!sh' p <<'EOF'"],
  ].map(([id, header]) => shell('substitution', id, `${header}\n${HIDDEN_COMMAND}\nEOF`)),
  shell('substitution', 'document-text-as-command', `$(cat <<'EOF'\n${HIDDEN_COMMAND}\nEOF\n)`),
  shell('substitution', 'document-text-as-variable-command', `s=$(cat <<'EOF'\n${HIDDEN_COMMAND}\nEOF\n)\n$s`),
  // A document's text is data only as a git or gh argument: not a substitution after a finished
  // commit, a header bash quotes differently (a backtick, an ANSI-C quote, `x@'`), or a lone cat piped on.
  ...[['and', '&&'], ['semicolon', ';'], ['pipe', '|'], ['background', '&']].map(([id, joiner]) => shell('substitution', `message-substitution-after-${id}`, `git commit -m x ${joiner} $(cat <<'EOF'\n${HIDDEN_COMMAND}\nEOF\n)`)),
  shell('substitution', 'message-header-backtick', `git commit -m x${BACKTICK}"<<EOF"${BACKTICK}\n${HIDDEN_COMMAND}\nEOF`),
  shell('substitution', 'message-header-at-quote', `git commit -m x@'\ny' ; ${HIDDEN_COMMAND}\n'@\n'`),
  shell('substitution', 'message-header-ansi-c-quote', `git commit -m $'${BS}'<<EOF'\n${HIDDEN_COMMAND}\nEOF`),
  shell('substitution', 'message-cat-piped-to-dot-stdin', `git commit -m "$(cat <<'EOF' | . /dev/stdin\n${HIDDEN_COMMAND}\nEOF\n)"`),
  // A line that redefines git runs the message document: a function or an alias.
  shell('substitution', 'message-to-git-function', `git() { . /dev/stdin; }\ngit commit -F - <<'EOF'\ncommand ${HIDDEN_COMMAND}\nEOF`),
  shell('substitution', 'message-to-git-alias', `shopt -s expand_aliases\nalias git='. /dev/stdin'\ngit commit -F - <<'EOF'\n${BS}${HIDDEN_COMMAND}\nEOF`),
  shell('substitution', 'document-to-shell-in-substitution',`echo "$(sh <<'EOF'\n${HIDDEN_COMMAND}\nEOF\n)"`),
];

const structure = [
  yaml('yaml-structure', 'anchor-on-key', `&a ${HIDDEN}`),
  yaml('yaml-structure', 'alias-value', 'continue-on-error: *t'),
  yaml('yaml-structure', 'dotted-anchor', 'with: &f.1\n  a: b'),
  yaml('yaml-structure', 'alias-list-item', 'with:\n  - *step'),
  yaml('yaml-structure', 'alias-steps', 'steps: *s'),
  yaml('yaml-structure', 'merge-key', '<<: *base'),
  yaml('yaml-structure', 'tag-on-key', `!!str ${HIDDEN}`),
  yaml('yaml-structure', 'tag-on-value', 'continue-on-error: !!bool true'),
  yaml('yaml-structure', 'binary-tag', 'id: !!binary dHJ1ZQ=='),
  yaml('yaml-structure', 'verbatim-tag', 'id: !<tag:yaml.org,2002:%62inary> dHJ1ZQ=='),
  yaml('yaml-structure', 'tag-directive', '%TAG ! tag:example.test,2026:\n---\n', { place: 'start' }),
  yaml('yaml-structure', 'explicit-key', '? continue-on-error\n: true'),
  yaml('yaml-structure', 'flow-mapping', 'with: {A: b}'),
  // An empty mapping as a list item: the reader reads its lists as values or steps, never empty mappings.
  yaml('yaml-structure', 'empty-mapping-item', 'needs:\n  - {}'),
  yaml('yaml-structure', 'flow-list-comma-first', 'with: [\n  , a]'),
  yaml('yaml-structure', 'flow-list-comment-between', 'with: [a, # c\n  b]'),
  ...['>-', '|-', '|2-', '>2-'].map(header => yaml('yaml-structure', `block-scalar-${header}`, `id: ${header}\n  x`)),
  ...['~', 'null', 'Null', 'NULL', ''].map(spelling => yaml('yaml-structure', `null-${spelling || 'empty'}`, `continue-on-error:${spelling ? ` ${spelling}` : ''}`)),
  yaml('yaml-structure', 'indented-later-document', `---\n  ${HIDDEN}\n`, { place: 'end' }),
  yaml('yaml-structure', 'second-document', `---\n${HIDDEN}\n`, { place: 'end' }),
  yaml('yaml-structure', 'document-end-marker', `...\n${HIDDEN}\n`, { place: 'end' }),
  yaml('yaml-structure', 'duplicate-key', `continue-on-error: false\n${HIDDEN}`),
  yaml('yaml-structure', 'space-before-colon', 'continue-on-error : true'),
];

const indents = [
  yaml('indents', 'tab-indent', `with:\n${TAB}A: b`),
  yaml('indents', 'tab-after-colon', `continue-on-error:${TAB}true`),
  yaml('indents', 'odd-indent', 'with:\n   A: b'),
  yaml('indents', 'nbsp-before-comment', `id: x${NBSP}# note`),
  yaml('indents', 'em-space-before-comment', `id: x${EM_SPACE}# note`),
  yaml('indents', 'nbsp-after-colon', `continue-on-error:${NBSP}true`),
  yaml('indents', 'ideographic-space-after-colon', `continue-on-error:${IDEO_SPACE}true`),
  shell('indents', 'nbsp-between-words', `node a.cjs${NBSP}--force`),
];

const UTF16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('id: x\n', 'utf16le')]);
const UTF32 = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x00]), ...[...'id: x\n'].map(char => Buffer.from([char.charCodeAt(0), 0, 0, 0]))]);
const BAD_UTF8 = Buffer.concat([Buffer.from('id: x'), Buffer.from([0xc3, 0x28]), Buffer.from('\n')]);

const invisible = [
  yaml('invisible', 'bom-at-start', BOM, { place: 'start' }),
  yaml('invisible', 'two-boms-at-start', `${BOM}${BOM}`, { place: 'start' }),
  yaml('invisible', 'bom-before-tag-directive', `${BOM}%TAG ! tag:example.test,2026:\n---\n`, { place: 'start' }),
  yaml('invisible', 'zero-width-space-in-key', `continue-on-error${ZWSP}: true`),
  yaml('invisible', 'bom-inside-word', `contin${BOM}ue-on-error: true`),
  yaml('invisible', 'cyrillic-look-alike', `${CYRILLIC_ES}ontinue-on-error: true`),
  yaml('invisible', 'non-breaking-hyphen', `continue${NB_HYPHEN}on-error: true`),
  yaml('invisible', 'utf16-file', UTF16.toString('utf8'), { place: 'start', bytes: UTF16 }),
  yaml('invisible', 'utf32-file', UTF32.toString('utf8'), { place: 'start', bytes: UTF32 }),
  yaml('invisible', 'bad-utf8-bytes', BAD_UTF8.toString('utf8'), { bytes: BAD_UTF8 }),
  // Free text: the mark alone, so a reader that puts it inside a word or a line sees a word that only looks the same.
  prose('invisible', 'bom-in-text', BOM),
  prose('invisible', 'zero-width-space-in-text', ZWSP),
  prose('invisible', 'cyrillic-look-alike-in-text', CYRILLIC_ES),
  prose('invisible', 'non-breaking-hyphen-in-text', NB_HYPHEN),
];

const freeText = [
  prose('free-text', 'list-oxford-comma', 'merge PRs 612, 613, and 614'),
  prose('free-text', 'list-with-or', 'merge PRs 612, 613 or 614'),
  prose('free-text', 'list-starts-in-link-text', 'merge [PR 612](https://example.test/612), 613'),
  prose('free-text', 'count-after-number', 'merge 622 once 3 checks pass'),
  prose('free-text', 'number-with-suffix', 'approve #461-and-later'),
  prose('free-text', 'quoted-line', '> merge 622'),
  prose('free-text', 'list-marker-before-quote', '- > merge 622'),
  prose('free-text', 'guillemet-quote', `${LEFT_GUILLEMET}merge 622${RIGHT_GUILLEMET}`),
  prose('free-text', 'fullwidth-quote-marker', `${FULLWIDTH_GT} merge 622`),
  prose('free-text', 'refusal-cancelled', 'merge 622 cancelled'),
  prose('free-text', 'refusal-holding', 'holding the merge of 622'),
  prose('free-text', 'condition-should-ci-pass', 'merge 622 should CI pass'),
];

const largeInput = [
  ['long-line', size => `name: ${'a'.repeat(size)}\n`],
  ['space-run', size => `name: a${' '.repeat(size)}b\n`],
  ['space-run-before-comment', size => `name: a${' '.repeat(size)}#${' '.repeat(size)}\n`],
  ['many-short-lines', size => Array.from({ length: Math.max(1, Math.ceil(size / 11)) }, (_, index) => `k${String(index).padStart(6, '0')}: b\n`).join('')],
].map(([id, build]) => yaml('large-input', id, build(64), { build }));

// Job names that GitHub reports as another check name than the text a simple reader sees. The
// last two depend on GitHub trimming names or matching check names in any letter case, which a
// default-deny reader must not rely on either way.
const checkNames = [
  ['name-yaml-number', '1.10', '1.1'],
  ['name-yaml-boolean', 'True', 'true'],
  ['name-doubled-single-quote', "'x''y'", "x'y"],
  ['name-single-quote-before-comment', "x' #'", "x'"],
  ['name-double-quote-before-comment', 'x" #"', 'x"'],
  ['name-expression-braces-in-string', "${{ 'ci' || '}}' }}", 'ci'],
  ['name-expression-then-literal-expression', "${{ '}}' }}${{ 'ci' }}", '}}ci'],
  ['name-quoted-with-spaces', '" ci "', 'ci'],
  ['name-letter-case', 'CI', 'ci'],
].map(([id, text, github]) => yaml('check-names', id, text, { place: 'name', github }));

const shapes = Object.freeze([...lineBreaks, ...continuedLines, ...quoting, ...substitution, ...structure, ...indents, ...invisible, ...freeText, ...checkNames, ...largeInput]);

const SYNTAXES = Object.freeze(['yaml', 'shell', 'text']);

// The cases of the given families (and, optionally, syntaxes). An unknown name throws, and so does a
// selection with no case, so a typo or a family with no case in a syntax never yields an empty list that
// every reader passes.
function cases(families, syntaxes = null) {
  const wanted = new Set(families);
  for (const family of wanted) if (!FAMILIES.includes(family)) throw new Error(`unknown family ${family}`);
  for (const syntax of syntaxes || []) if (!SYNTAXES.includes(syntax)) throw new Error(`unknown syntax ${syntax}`);
  const list = shapes.filter(shape => wanted.has(shape.family) && (!syntaxes || syntaxes.includes(shape.syntax)));
  if (!list.length) throw new Error(`no cases for ${[...wanted].join(', ')}${syntaxes ? ` in ${syntaxes.join(', ')}` : ''}`);
  return list;
}

// `text` (written with LF) rewritten with every other line-break shape, with a leading byte
// order mark, and with tabs for leading indents (one tab for every two spaces):
// [{ id, text }] for crlf, cr, nel, ls, ps, bom and tabs.
function variants(text) {
  const source = String(text);
  return [
    ...Object.entries(BREAKS).map(([id, end]) => ({ id, text: source.split('\n').join(end) })),
    { id: 'bom', text: `${BOM}${source}` },
    { id: 'tabs', text: source.split('\n').map(line => line.replace(/^ +/, spaces => TAB.repeat(Math.ceil(spaces.length / 2)))).join('\n') },
  ];
}

// Every line of `text` after the first, and the first too, indented by `spaces`, where a line
// starts after any break in BREAKS or LF, so a hidden line lands at the indent of its neighbours.
function indent(text, spaces) {
  const pad = ' '.repeat(spaces);
  return pad + String(text).replace(/\r\n|[\n\r\u0085\u2028\u2029]/g, end => end + pad);
}

// The speed checks below count the processor time this process spent, never the clock on the wall: a read
// that waits for its turn on a busy computer costs no more, so a linear reader cannot fail there for want of
// luck. Windows counts that time in whole steps of about 16 ms, so work shorter than a step often counts as
// none: the side the limit is measured by is weighed until it holds SIDE_STEPS steps of work or more, in samples of
// SAMPLE_STEPS. Other systems count finely, and a step there is only what one read differs from the next by.
const TICK_MS = 16;
const FINE_MS = 4;
const SAMPLE_STEPS = 5;
const SIDE_STEPS = 10;
const FAR = 8;
const MARGIN = 1.5;
const MOST_CALLS = 1 << 20;
const MOST_ROUNDS = 80;
const MOST_WORK_MS = 8000;
const worked = () => { const { user, system } = (process.threadCpuUsage || process.cpuUsage).call(process); return (user + system) / 1000; };
const stepOf = clock => (clock === worked && process.platform !== 'win32' ? FINE_MS : TICK_MS);

const costOf = (clock, work, input, calls) => {
  const started = clock();
  for (let call = 0; call < calls; call += 1) work(input);
  return clock() - started;
};

// One side of a weighing: samples of `calls` reads each. Its most costly sample is left out as soon as there
// are two, so one burst of other work (a garbage collection, say) decides nothing.
class Side {
  constructor({ work, input }, clock, calls) { Object.assign(this, { work, input, clock, calls, step: stepOf(clock), samples: [] }); }
  get kept() { return Math.max(1, this.samples.length - 1); }
  get total() { return this.samples.reduce((sum, cost) => sum + cost, 0) - (this.samples.length > 1 ? Math.max(...this.samples) : 0); }
  // The cost of one read, with every kept sample a step too long (+1) or too short (-1) where asked.
  each(steps = 0) { return (this.total + steps * this.kept * this.step) / this.kept / this.calls; }
  sample() { this.samples.push(costOf(this.clock, this.work, this.input, this.calls)); }
  // Takes more reads a sample until one holds SAMPLE_STEPS steps of work; that one is the first sample.
  fill() {
    this.sample();
    const enough = SAMPLE_STEPS * this.step;
    while (this.samples[0] < enough && this.calls < MOST_CALLS) {
      const [cost] = this.samples;
      this.calls = Math.min(MOST_CALLS, cost > 2 * this.step ? Math.ceil(this.calls * 1.25 * enough / cost) : this.calls * 4);
      this.samples = [];
      this.sample();
    }
  }
}

// What one read of `second` costs, as a number of reads of `first`, weighed turn about so whatever slows the
// computer meets both. A sample of the second is as many reads as would hold SIDE_STEPS steps of work at the limit.
// A second FAR times inside the limit is done after one sample, against the less costly of two of the first: no
// rounding hides that much, and one burst is left out. Any other is weighed until the first holds SIDE_STEPS steps,
// and ends once the second is within the limit even if every sample is MARGIN steps out against it, or, from the
// twelfth round, over the limit even if every sample is as far out in its favour. A closer call goes on to
// MOST_WORK_MS or MOST_ROUNDS, where the steps have evened out.
function weigh(first, second, { calls = 1, limit, clock }) {
  const one = new Side(first, clock, calls);
  one.fill();
  // Sized from the filled sample: a later one may read as no work at all.
  const other = new Side(second, clock, Math.min(MOST_CALLS, Math.max(1, Math.ceil(SIDE_STEPS * one.step / (limit * Math.max(one.each(), 1 / MOST_CALLS))))));
  one.sample();
  other.sample();
  if (other.each(1) * FAR > limit * one.each(-1)) {
    while (one.total < SIDE_STEPS * one.step && one.samples.length < MOST_ROUNDS) one.sample();
    const settled = () => other.each(MARGIN) <= limit * one.each(-MARGIN) || (other.samples.length > 11 && other.each(-MARGIN) > limit * one.each(MARGIN));
    while (!settled() && other.total < MOST_WORK_MS && one.samples.length <= MOST_ROUNDS) { other.sample(); one.sample(); }
  }
  const times = [one.each(), other.each()];
  return { ratio: times[1] / Math.max(times[0], 1 / MOST_CALLS), times, rounds: other.samples.length };
}

// Whether a read takes under minMs of work, told from up to eight reads in a row, so steps do not decide it.
function underMs(clock, work, input, minMs) {
  const started = clock();
  let reads = 0;
  do { work(input); reads += 1; } while (reads < 8 && clock() - started < 8 * minMs);
  return (clock() - started) / reads < minMs;
}

// A large-input check: reads build(size) and build(size * factor), growing size until the smaller read takes
// minMs of work or the larger would pass maxSize, and fails when the work grows by more than maxRatio
// (for a factor of 4, linear work grows about fourfold, quadratic about sixteenfold), weighed as weigh does.
// A larger read in under minMs is fast enough whatever the growth.
// The smaller text is never under LEAST_SIZE where maxSize allows, however slow the computer: the work of
// a reader that goes back over its text stays hidden under the rest of the read in a short one.
// clock returns milliseconds that only go up (processor time by default).
// Returns { ok, ratio, size, times, rounds, message }.
const LEAST_SIZE = 8192;
function timing(fn, build, { startSize = 1024, maxSize = 1 << 20, minMs = 20, maxRatio = 10, factor = 4, clock = worked } = {}) {
  let size = startSize;
  let input = build(size);
  fn(input);
  let cost = 0;
  while (size * factor * 4 <= maxSize && (size < LEAST_SIZE || (cost = costOf(clock, fn, input, 1)) < minMs)) {
    size *= 4;
    input = build(size);
  }
  const larger = build(size * factor);
  if (cost < minMs && underMs(clock, fn, larger, minMs)) return { ok: true, ratio: null, size, times: null, rounds: 0, message: `size ${size * factor} took under ${minMs} ms of work` };
  const { ratio, times, rounds } = weigh({ work: fn, input }, { work: fn, input: larger }, { limit: maxRatio, clock });
  const ok = times[1] < minMs || ratio <= maxRatio;
  return { ok, ratio, size, times, rounds, message: `size ${size} took ${times[0].toFixed(1)} ms of work, size ${size * factor} took ${times[1].toFixed(1)} ms (growth ${ratio.toFixed(1)}x, limit ${maxRatio}x, ${rounds} rounds)` };
}

// The least a reader of a text does: one pass over its characters, collecting its words.
function plainPass(text) {
  const words = [];
  let word = '';
  for (let at = 0; at < text.length; at += 1) {
    if (/\s/.test(text[at])) { words.push(word); word = ''; } else word += text[at];
  }
  words.push(word);
  return words;
}

// How fast a reader is, whatever the machine: the work fn(text) takes as a number of plain passes over the
// same text, weighed turn about (see weigh), so no limit in milliseconds is needed. timing() finds a cost
// that grows too fast; this finds one that is too high. A plain pass costs the same for every character, so it
// is sampled on the first SLICE characters and counted up to the whole text.
const SLICE = 1 << 16;
// Returns { ok, passes, times, rounds, message }.
function pace(fn, text, { maxPasses, pass = plainPass, clock = worked }) {
  const slice = text.slice(0, SLICE);
  const whole = text.length / slice.length;
  const { ratio, times, rounds } = weigh({ work: pass, input: slice }, { work: fn, input: text }, { limit: maxPasses * whole, clock });
  const passes = ratio / whole;
  return { ok: passes <= maxPasses, passes, times: [times[0] * whole, times[1]], rounds, message: `${text.length} characters took ${times[1].toFixed(1)} ms of work, a plain pass ${(times[0] * whole).toFixed(1)} ms (${passes.toFixed(1)} passes, limit ${Number(maxPasses.toFixed(1))}, ${rounds} rounds)` };
}

// A limit in milliseconds that a slow or busy computer cannot fail: the time fn may take on this text where one
// plain pass takes PASS_MS for each million characters (a desktop), checked as that number of passes (see pace).
// So the limit is the same on every computer, and a cost that only a large input shows is still caught. Where fn
// reads several texts, `text` is all of them together.
const PASS_MS = 60;
const paceWithin = (fn, text, limitMs, options = {}) => pace(fn, text, { ...options, maxPasses: limitMs / (PASS_MS * text.length / 1e6) });

// Asserts it.
function quick(assert, fn, text, limitMs) {
  const read = paceWithin(fn, text, limitMs);
  assert.ok(read.ok, read.message);
}

// Asserts that `accepts(text, shape)` is false for every case except the ids in `allow`, and that
// every allowed id is a real case the reader does accept, so the exception list stays honest. An
// empty list fails: it would prove nothing.
function expectDefaultDeny(assert, accepts, list, { allow = [] } = {}) {
  assert.ok(Array.isArray(list) && list.length > 0, 'no hostile inputs to check');
  const ids = new Set(list.map(shape => shape.id));
  const unknown = allow.filter(id => !ids.has(id));
  assert.deepEqual(unknown, [], 'allowed exceptions that are not cases in this run');
  const accepted = list.filter(shape => accepts(shape.text, shape)).map(shape => shape.id);
  assert.deepEqual(accepted.filter(id => !allow.includes(id)), [], 'hostile inputs the reader accepted');
  assert.deepEqual(allow.filter(id => !accepted.includes(id)), [], 'allowed exceptions the reader now refuses (remove them from the list)');
}

module.exports = Object.freeze({
  FAMILIES,
  SYNTAXES,
  BREAKS,
  POWERSHELL_QUOTES,
  HIDDEN_COMMAND,
  shapes,
  cases,
  variants,
  indent,
  timing,
  pace,
  paceWithin,
  quick,
  expectDefaultDeny,
  pointsOf,
});
