'use strict';

// Skill frontmatter and skill metadata must load in strict YAML hosts. Antigravity 2 refused two
// Toolkit skills whose plain description held ": " ("mapping values are not allowed in this context"),
// and Toolkit's own line readers accepted them, so nothing caught it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const validator = require('../scripts/validate-toolkit.cjs');
const surfaceAudit = require('../scripts/audit-published-surfaces.cjs');
const { copyRepo } = require('./validate-toolkit-test-support.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const { yamlScalarText } = surfaceAudit;

// Characters JavaScript's trimStart() strips that YAML reads as text, never as indentation. Built from
// their code points so this file holds no raw invisible characters.
const UNICODE_SPACES = [0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x202f, 0x205f, 0x3000, 0xfeff];
const codeName = (point) => `U+${point.toString(16).toUpperCase().padStart(4, '0')}`;

const repoRoot = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');

// The five lines Antigravity (or any strict parser) refused, by file and key.
const FIXED = [
  ['skills/external-operation-preflight/SKILL.md', 'description'],
  ['skills/n8n-workflow-transport/SKILL.md', 'description'],
  ['skills/github-program-reconciler/SKILL.md', 'description'],
  ['skills/toolkit-setup/SKILL.md', 'description'],
  ['skills/github-program-reconciler/agents/openai.yaml', 'default_prompt']
];

function keyLine(text, key) {
  const line = text.split('\n').find((entry) => entry.replace(/^ +/, '').startsWith(`${key}: `));
  assert.ok(line, `${key} line exists`);
  const indent = line.length - line.trimStart().length;
  return { indent: ' '.repeat(indent), value: line.slice(indent + key.length + 2) };
}

test('every skill frontmatter and skill metadata file in the repository passes the strict YAML check', () => {
  const errors = [];
  validator.validateStrictSkillYaml(errors);
  assert.deepEqual(errors, []);
});

test('each fixed line fails again as the plain value it once was, and passes quoted', () => {
  for (const [rel, key] of FIXED) {
    const { indent, value } = keyLine(read(rel), key);
    const text = yamlScalarText(value);
    assert.ok(value.startsWith('"') && value.endsWith('"'), `${rel} ${key} is double-quoted`);
    // The toolkit-setup description lost its ": " when it was shortened for Codex's listing, but still opens with a backtick.
    assert.ok(text.includes(': ') || text.startsWith('`'), `${rel} ${key} still holds a ": " or an opening backtick that strict YAML refuses unquoted`);
    const plain = validator.strictYamlFindings(`name: x\n${indent ? 'interface:\n' : ''}${indent}${key}: ${text}`);
    assert.equal(plain.length, 1, `${rel} ${key} unquoted: ${plain.join('; ')}`);
    // A value that opens with a command in backticks is refused for that first character, before its ": " is reached.
    assert.match(plain[0], text.startsWith('`') ? /value starts with the YAML character `; quote the value with double quotes/
      : /value holds ": ", which strict YAML reads as a nested key; quote the value with double quotes/);
    assert.deepEqual(validator.strictYamlFindings(`name: x\n${indent ? 'interface:\n' : ''}${indent}${key}: ${value}`), [], `${rel} ${key} quoted`);
  }
});

test('the strict check accepts the YAML shapes skill files use', () => {
  const ok = [
    'name: plain-name\ndescription: Use when a thing happens. Triggers on "quoted words" and `code`.',
    'name: "quoted"\ndescription: \'it\'\'s single-quoted\'',
    'description: "a: b, \\"escaped\\", tab\\t, \\u00e9, \\x41, \\U0010FFFF"',
    'interface:\n  display_name: Name\n  primary_color: \'#1D4ED8\'\n\n# a whole-line comment\npolicy:\n  products:\n    - codex\n    - chatgpt\n  allow_implicit_invocation: true',
    'url: https://example.com/a#b',
    'description: Caf\u00e9 \u{1F600} na\u00efve\u00a0text \ufeff\u2027\u202a\ud7ff\ue000\ufffd\u{10FFFF}',
    'description: "\\uD7FF \\uE000 \\U0000D7FF \\U0000E000 \\U0001F680 \\U0010FFFF \\x85 \\N \\t"',
    // Boundaries: only a value that is exactly = or << is refused; a YAML 1.1 date needs two-digit
    // months and days or a time; a binary or hex number with a digit is a number; a key may be 1,024
    // characters long.
    'description: = b',
    'description: <<x',
    'description: 2026-1-1',
    'description: 2026-01-01x',
    'description: 0b',
    'description: 0b_1',
    'description: 0x_1F',
    'description: 0_',
    // Only trailing spaces are trimmed: YAML reads a trailing no-break space as part of the value.
    `description: =${String.fromCodePoint(0xa0)}`,
    `${'k'.repeat(1024)}: v`,
    // Keys that only look like a date or an empty number are names.
    'k2026-01-01: v\nx0b_: v\n0b_1: v\n2026-1-1: v',
    `interface:\n  ${'k'.repeat(1024)}: v`
  ];
  for (const text of ok) assert.deepEqual(validator.strictYamlFindings(text), [], text);
});

test('the strict check refuses what strict YAML parsers refuse or read differently, naming the line', () => {
  const cases = [
    ['description: Prepare files safely offline: remove secrets', /^line 1: value holds ": "/],
    ['name: x\ndescription: ends with a colon:', /^line 2: value ends with ":"/],
    ['description: text # trailing comment', /^line 1: value holds " #"/],
    ['description: > folded', /^line 1: value starts with the YAML character >/],
    ['description: | literal', /^line 1: value starts with the YAML character \|/],
    ['description: *alias', /^line 1: value starts with the YAML character \*/],
    ['description: [a, b]', /^line 1: value starts with the YAML character \[/],
    ['description: "unknown \\q escape"', /^line 1: value is not one double-quoted string/],
    ['description: "\\U00110000 past Unicode"', /^line 1: value is not one double-quoted string/],
    ['description: "closed" then more', /^line 1: value is not one double-quoted string/],
    ['description: \'lone \' quote\'', /^line 1: value is not one single-quoted string/],
    ['name: a\nname: b', /^line 2: repeats the key name/],
    ['  name: a', /^line 1: is indented, but nothing above it opens a block/],
    ['interface:\n  a: 1\n   b: 2', /^line 3: is indented to a depth no earlier line uses/],
    ['policy:\n  - a\n  b: c', /^line 3: mixes list items and keys at one depth/],
    ['policy:\n  products:\n    -', /^line 3: is an empty list item/],
    ['interface:\nname: x', /^line 1: has no value and no indented block under it/],
    ['name: x\ndescription:', /^line 2: has no value and no indented block under it/],
    ['just text', /^line 1: is not a `key: value` line or a `- value` list item/],
    ['key:value', /^line 1: is not a `key: value` line/],
    ['description: ?x', /^line 1: value starts with the YAML character \?/],
    ['description: %x', /^line 1: value starts with the YAML character %/],
    ['description: =', /^line 1: value is "=", which YAML 1\.1 reads as a special tag/],
    ['description: <<', /^line 1: value is "<<", which YAML 1\.1 reads as a special tag/],
    // Tabs: strict parsers read a tab after a colon or before an indicator as YAML syntax, and refuse
    // one in indentation, a comment line included.
    ['name: x\ndescription: Prepare files offline:\tremove secrets', /^line 2: holds a tab \(U\+0009\)/],
    ['interface:\n  display_name: X\n\t# keep this short\n  short_description: Y', /^line 3: holds a tab \(U\+0009\)/],
    ['name: x\ndescription: \t- starts like a list', /^line 2: holds a tab \(U\+0009\)/],
    ['policy:\n\tproducts: x', /^line 2: holds a tab \(U\+0009\)/],
    ['name: x\n\t\ndescription: y', /^line 2: holds a tab \(U\+0009\)/],
    ['description: "a\tb"', /^line 1: holds a tab \(U\+0009\)/],
    ['description: text\t# comment', /^line 1: holds a tab \(U\+0009\)/],
    // Control characters, anywhere and quoted too, and characters YAML 1.1 reads as a line break.
    ['description: Don\u0092t run live changes.', /^line 1: holds the character U\+0092/],
    ['description: Shows \x1b[1mbold\x1b[0m text.', /^line 1: holds the character U\+001B/],
    ['description: "Form\x0cfeed"', /^line 1: holds the character U\+000C/],
    ["description: 'nul\x00'", /^line 1: holds the character U\+0000/],
    ['description: del\x7f', /^line 1: holds the character U\+007F/],
    ['description: a\rb', /^line 1: holds the character U\+000D/],
    ['description: a\ufffeb', /^line 1: holds the character U\+FFFE/],
    ['description: a\uffffb', /^line 1: holds the character U\+FFFF/],
    ['# comment \x01', /^line 1: holds the character U\+0001/],
    ['description: First.\u0085Second.', /^line 1: holds the character U\+0085/],
    ['description: "First.\u0085Second."', /^line 1: holds the character U\+0085/],
    ['description: First.\u2028Second.', /^line 1: holds the character U\+2028/],
    ['description: "First.\u2029Second."', /^line 1: holds the character U\+2029/],
    ['description: lone \ud800 half', /^line 1: holds the character U\+D800/],
    // Surrogate escapes, as Python's json.dumps writes an emoji.
    ['description: "Ship it \\ud83d\\ude80 now"', /^line 1: value is not one double-quoted string/],
    ['description: "\\uD800"', /^line 1: value is not one double-quoted string/],
    ['description: "\\uDFFF"', /^line 1: value is not one double-quoted string/],
    ['description: "\\U0000D800"', /^line 1: value is not one double-quoted string/],
    ['description: "\\U0000DFFF"', /^line 1: value is not one double-quoted string/],
    // Boundaries: lowercase surrogate escapes, a one-digit \x escape, the last control characters
    // below space and below U+00A0, and " #" with no space after it.
    ['description: "\\udc00"', /^line 1: value is not one double-quoted string/],
    ['description: "\\udbff\\udfff"', /^line 1: value is not one double-quoted string/],
    ['description: "\\U0000dc00"', /^line 1: value is not one double-quoted string/],
    ['description: "\\x4"', /^line 1: value is not one double-quoted string/],
    ['description: a\x1fb', /^line 1: holds the character U\+001F/],
    ['description: a\x9fb', /^line 1: holds the character U\+009F/],
    ['description: text #x', /^line 1: value holds " #"/],
    // Trailing spaces are not part of a plain value.
    ['description: =   ', /^line 1: value is "=", which YAML 1\.1 reads as a special tag/],
    // Keys past 1,024 characters, which strict parsers refuse.
    [`${'k'.repeat(1025)}: v`, /^line 1: has a key of 1025 characters; strict YAML allows at most 1024 in a key, so shorten it/],
    [`interface:\n  ${'k'.repeat(1025)}:\n    a: b`, /^line 2: has a key of 1025 characters/],
    // Plain values YAML 1.1 reads as a date (PyYAML refuses an impossible one) or as a binary or hex
    // number with no digits (PyYAML refuses it).
    ['description: 2026-13-01', /^line 1: value looks like a date, which YAML 1\.1 reads as a timestamp/],
    ['description: 2026-02-30', /^line 1: value looks like a date/],
    ['description: 2026-01-01', /^line 1: value looks like a date/],
    ['description: 2026-01-01T25:00:00', /^line 1: value looks like a date/],
    ['description: 2026-1-1 10:00:00', /^line 1: value looks like a date/],
    ['description: 2026-01-01 10:00:00.5 +25', /^line 1: value looks like a date/],
    ['policy:\n  - 2026-13-01', /^line 2: value looks like a date/],
    ['description: 0b_', /^line 1: value is a YAML 1\.1 binary or hex number with no digits/],
    ['description: 0x_', /^line 1: value is a YAML 1\.1 binary or hex number with no digits/],
    ['description: +0b__', /^line 1: value is a YAML 1\.1 binary or hex number with no digits/],
    ['policy:\n  - +0x_', /^line 2: value is a YAML 1\.1 binary or hex number with no digits/],
    // Date boundaries: a lowercase t, more than one space before the time, a Z zone and zone minutes.
    ['description: 2026-01-01t10:00:00', /^line 1: value looks like a date/],
    ['description: 2026-01-01  10:00:00', /^line 1: value looks like a date/],
    ['description: 2026-01-01 10:00:00Z', /^line 1: value looks like a date/],
    ['description: 2026-01-01 10:00:00 +08:30', /^line 1: value looks like a date/],
    // A key is resolved like a plain value: PyYAML refuses an impossible date or an empty number there too.
    ['2026-13-01: x', /^line 1: has the key 2026-13-01, which YAML 1\.1 reads as a date and PyYAML refuses when the date is impossible; rename the key$/],
    ['interface:\n  2026-01-01: x', /^line 2: has the key 2026-01-01, which YAML 1\.1 reads as a date/],
    ['0b_: x', /^line 1: has the key 0b_, which YAML 1\.1 reads as a binary or hex number with no digits and PyYAML refuses; rename the key$/],
    ['interface:\n  0x__: x', /^line 2: has the key 0x__, which YAML 1\.1 reads as a binary or hex number/]
  ];
  for (const [text, expected] of cases) {
    const findings = validator.strictYamlFindings(text);
    assert.equal(findings.length, 1, `${JSON.stringify(text)}: ${findings.join('; ')}`);
    assert.match(findings[0], expected, text);
  }
  assert.deepEqual(validator.strictYamlFindings('description: a: b', 5), ['line 5: value holds ": ", which strict YAML reads as a nested key; quote the value with double quotes']);
});

test('the strict check counts only spaces as indentation and names any other leading space character', () => {
  for (const point of UNICODE_SPACES) {
    const space = String.fromCodePoint(point);
    const reason = `is indented with ${codeName(point)}, which YAML reads as text, not indentation; indent with spaces only`;
    // Each line, then the same text with the character replaced by spaces (or removed), which passes.
    for (const [text, line, spaces] of [
      [`interface:\n  a: 1\n${space} b: 2\n  c: 3`, 3, ' '],
      [`interface:\n${space} display_name: X`, 2, ' '],
      [`interface:\n  a: 1\n  ${space}b: 2`, 3, ''],
      [`policy:\n  products:\n  ${space}- codex`, 3, ' '],
      [`${space}name: x`, 1, ''],
      [`name: x\n${space}\ndescription: y`, 2, ''],
      [`name: x\n${space}# note\ndescription: y`, 2, '']
    ]) {
      assert.deepEqual(validator.strictYamlFindings(text), [`line ${line}: ${reason}`], JSON.stringify(text));
      assert.deepEqual(validator.strictYamlFindings(text.split(space).join(spaces)), [], `${JSON.stringify(text)} indented with spaces`);
    }
  }
});

test('the strict check refuses the shared hostile YAML shapes, except those every strict parser loads as written', () => {
  const placed = (shape) => (shape.place === 'start' ? `${shape.text}name: x`
    : shape.place === 'end' ? `name: x\n${shape.text}`
      : shape.place === 'name' ? `name: ${shape.text}` : shape.text);
  const accepts = (text, shape) => (shape.bytes
    ? validator.strictSkillYamlFileFindings('skills/x/agents/openai.yaml', shape.bytes)
    : validator.strictYamlFindings(placed(shape))).length === 0;
  hostile.expectDefaultDeny(assert, accepts, hostile.cases(hostile.FAMILIES, ['yaml']), {
    // Each loads in strict parsers with the meaning written: quoted strings and their escapes, nulls,
    // a deeper indent, a Unicode space before # (YAML reads it as text, so there is no comment), plain
    // numbers, booleans and long or many lines. The check is that a file loads, not what type a value has.
    allow: [
      'doubled-single-quote', 'escape-N-in-value', 'escape-underscore-in-value', 'escape-L-in-value', 'escape-P-in-value', 'escape-backslash-in-value',
      'null-~', 'null-null', 'null-Null', 'null-NULL', 'odd-indent', 'nbsp-before-comment', 'em-space-before-comment',
      'name-yaml-number', 'name-yaml-boolean', 'name-doubled-single-quote', 'name-expression-braces-in-string',
      'name-expression-then-literal-expression', 'name-quoted-with-spaces', 'name-letter-case', 'long-line', 'space-run', 'many-short-lines'
    ]
  });
  // A real metadata file in every line-break shape, with a byte order mark and with tab indents: a
  // file read turns CRLF into LF and drops a leading byte order mark, as YAML does; the rest are refused.
  const real = read('skills/toolkit-env/agents/openai.yaml');
  hostile.expectDefaultDeny(assert, (text) => validator.strictSkillYamlFileFindings('skills/toolkit-env/agents/openai.yaml', Buffer.from(text, 'utf8')).length === 0,
    hostile.variants(real), { allow: ['crlf', 'bom'] });
  assert.notDeepEqual(validator.strictYamlFindings(hostile.indent(real, 2)), [], 'a whole file indented is refused');
});

test('the strict check takes linear time on large inputs', () => {
  for (const shape of hostile.cases(['large-input'])) {
    const result = hostile.timing((text) => validator.strictYamlFindings(text), shape.build);
    assert.ok(result.ok, `${shape.id}: ${result.message}`);
  }
});

test('Toolkit frontmatter readers see the text inside the quotes', () => {
  const frontMatter = '---\nname: "quoted-name"\ndescription: \'it\'\'s "fine": \\\\ <b>\'\n---\n# Body\n';
  assert.deepEqual(validator.parseFrontMatter(frontMatter), { name: 'quoted-name', description: 'it\'s "fine": \\\\ <b>' });
  assert.equal(yamlScalarText('"tab\\there \\"q\\" \\\\ \\u00e9 \\x41 \\U0001F600 \\e"'), 'tab\there "q" \\ é A \u{1F600} \x1b');
  assert.equal(yamlScalarText('plain: "kept"'), 'plain: "kept"');
  assert.equal(yamlScalarText('"'), '"');
  assert.deepEqual(surfaceAudit.parseFrontMatter('---\nname: "quoted-name"\ndescription: \'a: b\'\n---\n'), { name: 'quoted-name', description: 'a: b' });
});

test('the validator command checks every skill file set, naming each file and line', () => {
  const cwd = copyRepo();
  const edit = (rel, change) => {
    const file = path.join(cwd, rel);
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const changed = change(text);
    assert.notEqual(changed, text, `${rel} changed`);
    fs.writeFileSync(file, changed);
  };
  const setDescription = (value) => (text) => text.replace(/^description: .*$/m, `description: ${value}`);
  edit('skills/toolkit-setup/SKILL.md', setDescription('Set up the Toolkit offline:\tthen check it.'));
  edit('skills/github-program-reconciler/agents/openai.yaml', (text) => text.replace(/^interface:\n/, 'interface:\n\t# a tab-indented comment\n'));
  edit('repo/contracts/third-party/n8n-io-skills/skills/n8n-loops-official/SKILL.md', setDescription('Use for loops: batches and pages.'));
  edit('repo/contracts/claude-projects/web-controller-projects/SKILL.md', (text) => text.replace(/^---\n[\s\S]*?\n---\n/, ''));
  edit('skills/toolkit-env/agents/openai.yaml', (text) => text.replace(/^  display_name:/m, `${String.fromCodePoint(0xa0)} display_name:`));
  // A byte that is not UTF-8 (0xC3 0x28), which strict parsers refuse and a UTF-8 read turns into U+FFFD.
  const skill = path.join(cwd, 'skills/toolkit-env/SKILL.md');
  const bytes = fs.readFileSync(skill);
  const at = bytes.indexOf('description: ') + 'description: '.length;
  assert.ok(at > 'description: '.length, 'toolkit-env SKILL.md has a description line');
  fs.writeFileSync(skill, Buffer.concat([bytes.subarray(0, at), Buffer.from([0xc3, 0x28]), bytes.subarray(at)]));
  const result = spawnSync(process.execPath, [path.join(cwd, 'repo/scripts/validate-toolkit.cjs'), '--workspace', cwd], { cwd, encoding: 'utf8', timeout: 60000 });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  for (const expected of [
    /skills\/toolkit-setup\/SKILL\.md line 3: holds a tab \(U\+0009\)/,
    /skills\/github-program-reconciler\/agents\/openai\.yaml line 2: holds a tab \(U\+0009\)/,
    /repo\/contracts\/third-party\/n8n-io-skills\/skills\/n8n-loops-official\/SKILL\.md line 3: value holds ": "/,
    /repo\/contracts\/claude-projects\/web-controller-projects\/SKILL\.md has no frontmatter block between --- lines/,
    /skills\/toolkit-env\/agents\/openai\.yaml line 2: is indented with U\+00A0, which YAML reads as text, not indentation; indent with spaces only/,
    /skills\/toolkit-env\/SKILL\.md is not valid UTF-8 text; save it as UTF-8/
  ]) assert.match(result.stderr, expected);
});

// Setup and the bridge run this check on user computers, and Node before 18.14 has no buffer.isUtf8.
// The child process takes it away before the validator loads, as such a Node would have it.
test('the UTF-8 check works on a Node without buffer.isUtf8', () => {
  const script = [
    "delete require('node:buffer').isUtf8;",
    `const { strictSkillYamlFileFindings } = require(${JSON.stringify(path.join(__dirname, '..', 'scripts', 'validate-toolkit.cjs'))});`,
    "const frontmatter = (bytes) => Buffer.concat([Buffer.from('---\\nname: x\\ndescription: '), bytes, Buffer.from('\\n---\\n')]);",
    'console.log(JSON.stringify([',
    "  strictSkillYamlFileFindings('a/SKILL.md', frontmatter(Buffer.from([0xc3, 0x28]))),",
    "  strictSkillYamlFileFindings('a/SKILL.md', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), frontmatter(Buffer.from('Caf\\u00e9'))])),",
    "  strictSkillYamlFileFindings('a/openai.yaml', Buffer.from([0xed, 0xa0, 0x80])),",
    ']));',
  ].join('\n');
  const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 60000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [
    ['is not valid UTF-8 text; save it as UTF-8'],
    [],
    // An encoded surrogate half is not UTF-8.
    ['is not valid UTF-8 text; save it as UTF-8'],
  ]);
});
