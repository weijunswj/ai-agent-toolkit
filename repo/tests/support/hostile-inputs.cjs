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

// A large-input check: times fn(build(size)) and fn(build(size * 4)), growing size until the
// smaller run takes at least minMs or the larger would pass maxSize, and fails when the time grows
// by more than maxRatio (linear work grows about fourfold, quadratic about sixteenfold).
// The two sizes are then timed in turn, a pair per run: four back-to-back smaller runs as one
// sample (its time per run is what counts), then one larger run. Linear work makes both samples
// about the same length, so a busy machine that preempts long samples slows both alike; a short
// smaller sample alone could dodge the preemption the larger one cannot, and read as growth.
// Each size keeps its best sample over at least two pairs, so one pause of the machine, which
// slows at most one sample, can neither fail linear work nor pass quadratic work. After two pairs
// they stop once the larger run is within the limit, so a linear reader is timed twice there.
// clock returns monotonic bigint nanoseconds (real time by default).
// Returns { ok, ratio, size, times, message }.
function timing(fn, build, { startSize = 1024, maxSize = 1 << 20, minMs = 20, maxRatio = 10, runs = 3, clock = () => process.hrtime.bigint() } = {}) {
  const sample = (input, calls) => {
    const started = clock();
    for (let call = 0; call < calls; call += 1) fn(input);
    return Number(clock() - started) / 1e6 / calls;
  };
  const best = (input, count) => {
    let fastest = Infinity;
    for (let run = 0; run < count; run += 1) fastest = Math.min(fastest, sample(input, 1));
    return fastest;
  };
  sample(build(startSize), 1);
  let size = startSize;
  let input = build(size);
  let calibration = best(input, runs);
  while (calibration < minMs && size * 16 <= maxSize) {
    size *= 4;
    input = build(size);
    calibration = best(input, runs);
  }
  const larger = build(size * 4);
  let small = Infinity;
  let large = Infinity;
  let pairs = 0;
  do {
    small = Math.min(small, sample(input, 4));
    large = Math.min(large, sample(larger, 1));
    pairs += 1;
  } while (pairs < runs && (pairs < 2 || large > Math.max(small, 0.5) * maxRatio));
  const ratio = large / Math.max(small, 0.5);
  const ok = large < minMs || ratio <= maxRatio;
  return { ok, ratio, size, times: [small, large], message: `size ${size} took ${small.toFixed(1)} ms, size ${size * 4} took ${large.toFixed(1)} ms (growth ${ratio.toFixed(1)}x, limit ${maxRatio}x)` };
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

// How fast a reader is, whatever the machine: the time fn(text) takes as a number of plain passes over
// the same text, timed in turn in the same run, so a slow or busy machine slows both alike and no limit
// in milliseconds is needed. timing() finds a cost that grows too fast; this finds one that is too high.
// Each sample of plain passes lasts about as long as the reader's (see timing), each side keeps its
// best sample, and after two pairs it stops once the reader is within the limit.
// Returns { ok, passes, times, message }.
function pace(fn, text, { maxPasses, runs = 5, pass = plainPass, clock = () => process.hrtime.bigint() }) {
  const sample = (work, calls) => {
    const started = clock();
    for (let call = 0; call < calls; call += 1) work(text);
    return Number(clock() - started) / 1e6 / calls;
  };
  let plain = sample(pass, 1);
  let reader = sample(fn, 1);
  const calls = Math.max(1, Math.min(32, Math.round(reader / Math.max(plain, 0.5))));
  plain = Infinity;
  for (let run = 0; run < runs && (run < 2 || reader > plain * maxPasses); run += 1) {
    plain = Math.min(plain, sample(pass, calls));
    reader = Math.min(reader, sample(fn, 1));
  }
  const passes = reader / plain;
  return { ok: passes <= maxPasses, passes, times: [plain, reader], message: `${text.length} characters took ${reader.toFixed(1)} ms, a plain pass ${plain.toFixed(1)} ms (${passes.toFixed(1)} passes, limit ${maxPasses})` };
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
  expectDefaultDeny,
  pointsOf,
});
