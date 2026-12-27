'use strict';

// Readers before writers, per release (owner, 4 December 2026). A change that adds something older
// Toolkit copies cannot read (a finding code, a record field, a programme schema property or value, a
// stored value, a format or governance rule they would refuse or get wrong) says so in an
// "### Older copies must update" section of its changelog fragment, naming what it adds. The bump
// folds the section under the new release, so every installed copy's CHANGELOG names the releases
// older copies must update to. Two readers here:
//
// - neededRelease: the newest such release at or below the running one, the release a governed
//   repository's min_toolkit is raised to. While no release carries the section, or the CHANGELOG
//   cannot be read, it is the running release, as before the section existed.
// - readersFirstProblems: the CI check (validate-toolkit.cjs, against the pull request base). A branch
//   that adds a finding code, record field, programme schema property or value, or stored value
//   without the section naming it fails, and so does a readers gate (a `<NAME>_READERS_SINCE`
//   release) above the newest such release, which governed repositories would never reach, or one this
//   branch adds or changes to any release but the one this branch becomes.
//
// The failure this prevents: every release, patches included, opened a programme file pull request in
// every governed repository, though min_toolkit only has to move for readers before writers; and once
// raises stop at flagged releases, a change older copies cannot read must never ship unflagged.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  CHANGELOG_REL_PATH, LEVELS, OLDER_COPIES_HEADING, fragmentFiles, git, headingOf, nextVersion, parseFragment, takeUnreleased,
} = require('./toolkit-version-at-merge.cjs');
const { SEMVER, VERSION_REL_PATH, compareVersions, readToolkitVersion } = require('./toolkit-version.cjs');

const CHANGELOG_FILE = path.join(__dirname, '..', 'docs', 'CHANGELOG.md');
const RELEASE = /^## (\d+\.\d+\.\d+)(?:\s.*)?$/;

// What older copies read, checked here from text so a base commit is judged without running it.
const STATE_REL_PATH = 'skills/github-program-reconciler/scripts/programme-state.cjs';
const ARCHIVE_REL_PATH = 'skills/github-program-reconciler/scripts/programme-page-archive.cjs';
const FREEZE_REL_PATH = 'skills/github-program-reconciler/scripts/programme-freeze.cjs';
const SCHEMA_DIR_REL_PATH = 'repo/contracts/programme-state';
const SCHEMA_SUFFIX = '.schema.json';
// The stored value lists the programme state reader checks documents against, by file: each is every
// value a stored field or key may hold (or a subset a check treats apart), so an older copy refuses a
// document holding a value it lacks. Inline lists in the state module's own checks are read as well
// (inlineSurface), and a check there that tests a capitalised list not named here is a problem.
const STORED_VALUE_LISTS = Object.freeze({
  [STATE_REL_PATH]: Object.freeze([
    'CLASSES', 'LEGACY_CLASSES', 'LIFECYCLES', 'GATE_ROLES', 'GATE_STATES', 'VERDICTS',
    'RETURN_MODES', 'REQUESTED_VERDICTS', 'PR_STATES', 'CHECK_STATES', 'UAT_STATES', 'REVIEW_STATES', 'REVIEW_VERDICTS',
    'EFFECT_KINDS', 'EFFECT_STATES', 'FINDING_STATES', 'AGENT_UAT_STATES', 'GATE_SESSION_HOSTS', 'SWEEP_STOP_REASONS',
    'PASS_PHASES', 'BODY_SECTION_KINDS', 'BINDING_V2_KEYS', 'HEAD_BOUND_UAT', 'DECIDED_REVIEW', 'KEPT_FIELDS',
    'HEAD_BOUND_CODES', 'ISSUELESS_CODES', 'KEPT_FACT_CODES',
  ]),
  [ARCHIVE_REL_PATH]: Object.freeze(['NOTE_REASONS', 'GROUPS', 'LEGACY_GROUPS']),
  [FREEZE_REL_PATH]: Object.freeze(['HELD_REASONS']),
});
// Two of those lists work the other way round: a value in them makes a check require more of a
// document (HEAD_BOUND_UAT an at_head, DECIDED_REVIEW a verdict). Adding one asks less of older
// copies; removing one that the stored value list beside it still holds is what they refuse, as they
// keep requiring the extra the head may then leave out. Each names that stored value list.
const REQUIRING_LISTS = Object.freeze({ HEAD_BOUND_UAT: 'UAT_STATES', DECIDED_REVIEW: 'REVIEW_STATES' });
// Readers gates: a writer that waits until min_toolkit reaches a release holds it in a
// `const <NAME>_READERS_SINCE = '<x.y.z>';` line in one of these folders' scripts.
const GATE = /^const ([A-Z][A-Z0-9_]*_READERS_SINCE) = '(\d+\.\d+\.\d+)';\s*(?:\/\/.*)?$/;
// Any other line that declares or sets one is a problem: a declaration, an assignment with any
// operator (`=`, `??=`, `||=` ...; an export, a quoted key such as an exports[...] one), an object
// property, quoted or not, whatever its value, a getter, setter or method of that name, a property
// anywhere on its line whose value starts with a quote or digit (after a block comment too), and any
// quoted gate name (a computed key, Object.defineProperty or Reflect.set by name).
const GATE_NAME = '[A-Z][A-Z0-9_]*_READERS_SINCE';
const QUOTE = `['"${'`'}]`;
const GATE_DECLARED = new RegExp([
  String.raw`^\s*(?:const|let|var)\s+${GATE_NAME}\b`,
  String.raw`\b${GATE_NAME}${QUOTE}?\s*\]?\s*=(?![=>])`,
  String.raw`(?:^|[{,])\s*${QUOTE}?${GATE_NAME}${QUOTE}?\s*:`,
  String.raw`\b${GATE_NAME}\s*:\s*(?:${QUOTE}|\d)`,
  String.raw`${QUOTE}${GATE_NAME}${QUOTE}`,
  String.raw`\b${GATE_NAME}${QUOTE}?\s*\]?\s*(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)=(?![=>])`,
  String.raw`\b(?:get|set|static|async)\s+\*?\s*${QUOTE}?${GATE_NAME}\b`,
  String.raw`(?:^|[{,])\s*\*?\s*${GATE_NAME}\s*\(`,
].join('|'));
// A line is also tested with its block comments taken out, and as code (readCode, so a comment
// opened on an earlier line is left out too): `/* note */ X_READERS_SINCE: NAME` is read as the
// property it is.
const gateDeclared = (line, code = line) => GATE_DECLARED.test(line) || GATE_DECLARED.test(line.replace(/\/\*.*?\*\//g, ' ')) || GATE_DECLARED.test(code);
// Lists a check may test that are read another way: FINDING_SOURCES is built from the finding codes'
// sources, read with the codes.
const DERIVED_LISTS = Object.freeze(['FINDING_SOURCES']);
const READ_LISTS = new Set([...Object.values(STORED_VALUE_LISTS).flat(), ...DERIVED_LISTS]);
const LISTED = 20;

// Each "## " entry of a CHANGELOG (or the text before the first, release null) with the lines of its
// "### Older copies must update" sections. Lines end at LF or CRLF only; a section heading counts only
// as the exact line, trailing spaces aside, as the fold (mergeSections) reads it.
function* entries(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  let entry = { release: null, flag: [] };
  let inSection = false;
  for (const line of lines) {
    const heading = headingOf(line);
    if (heading) {
      yield entry;
      entry = { release: RELEASE.exec(heading)?.[1] || null, flag: [] };
      inSection = false;
    } else if (line.startsWith('### ')) inSection = line.trimEnd() === OLDER_COPIES_HEADING;
    else if (inSection) entry.flag.push(line);
  }
  yield entry;
}
const flagText = entry => entry.flag.join('\n').trim();

// The newest release (at or below `atOrBelow`, when given) whose entry holds the section with
// something in it, or null. Releases are listed newest first, so reading stops at the first one.
function readersFirstRelease(text, atOrBelow = null) {
  for (const entry of entries(text)) {
    if (entry.release && flagText(entry) && (!atOrBelow || compareVersions(entry.release, atOrBelow) <= 0)) return entry.release;
  }
  return null;
}

// The release a governed repository's min_toolkit is raised to when this copy runs `running`: the
// newest release older copies must update to, never past `running`. No such release, or a CHANGELOG
// that cannot be read, gives `running` (the rule before the section existed): a raise is never
// skipped for want of a read.
function neededRelease(running, { changelogText, changelogFile = CHANGELOG_FILE } = {}) {
  if (!SEMVER.test(String(running ?? ''))) return running;
  let text = changelogText;
  if (text === undefined) {
    try { text = fs.readFileSync(changelogFile, 'utf8'); } catch { text = null; }
  }
  if (typeof text !== 'string') return running;
  return readersFirstRelease(text, running) || running;
}

const firstRelease = text => {
  for (const entry of entries(text)) if (entry.release) return entry;
  return null;
};

// Finding codes, record fields and the inline lists of its checks in programme-state.cjs text, as a
// map of key to { label, name }; `problems` names any block the check cannot read, so nothing is
// skipped unseen.
function stateSurface(text, where, read, { atBase = false } = {}) {
  const normalised = String(text).replace(/\r\n/g, '\n');
  const lines = normalised.split('\n');
  const items = new Map();
  const problems = [];
  // A block of one-line entries; `read` turns a line into [key, label, name] items, or null.
  const block = (name, start, end, read) => {
    const from = lines.indexOf(start);
    const to = from === -1 ? -1 : lines.findIndex((line, index) => index > from && line === end);
    if (to === -1) return problems.push(`${where} has no "${start}" ... "${end}" block`);
    for (const [offset, line] of lines.slice(from + 1, to).entries()) {
      if (!line.trim() || /^\s*\/\//.test(line)) continue;
      const found = read(line);
      if (!found) problems.push(`${where} line ${from + offset + 2} in ${name} is not one entry on one line, so the readers-first check cannot read it`);
      else for (const [key, label, itemName] of found) items.set(key, { label, name: itemName });
    }
  };
  block('SHAPES', 'const SHAPES = {', '};', line => {
    const match = /^ {2}(\w+): \{ all: \[([^\]]*)\](?:, optional: \[[^\]]*\])? \},$/.exec(line);
    return match && [...match[2].matchAll(/'([^'\\]+)'/g)].map(([, field]) => [`field:${match[1]}.${field}`, `the programme record field ${match[1]}.${field}`, field]);
  });
  block('FINDING_CODES', 'const FINDING_CODES = Object.freeze({', '});', line => {
    const match = /^ {2}([A-Z][A-Z0-9_]*): \{.*\},$/.exec(line);
    const source = match && /\bsource: '([^'\\]+)'/.exec(line)?.[1];
    return match && [[`code:${match[1]}`, `the finding code ${match[1]}`, match[1]],
      ...(source ? [[`value:programme-state.cjs:FINDING_SOURCES:${source}`, `the stored value ${source} (FINDING_SOURCES in programme-state.cjs)`, source]] : [])];
  });
  // The state branch's public view of each document; its parent and child shapes are SHAPES' without
  // the private key, read there.
  block('PUBLIC_SHAPES', 'const PUBLIC_SHAPES = Object.freeze({', '});', line => {
    if (/^ {2}(\w+): \{ all: SHAPES\.\1\.all\.filter\(key => key !== '\w+'\), optional: SHAPES\.\1\.optional \},$/.test(line)) return [];
    const match = /^ {2}(\w+): \{ all: \[([^\]]*)\](?:, optional: \[[^\]]*\])? \},$/.exec(line);
    return match && [...match[2].matchAll(/'([^'\\]+)'/g)].map(([, field]) => [`public:${match[1]}.${field}`, `the public record field ${match[1]}.${field}`, field]);
  });
  const code = read(normalised);
  if (code.error) {
    problems.push(`${where} is not JavaScript the readers-first check can read (${code.error})`);
    return { items, problems, bodies: new Map() };
  }
  const inline = inlineSurface(lines, where, code, { atBase });
  for (const [key, item] of inline.items) items.set(key, item);
  problems.push(...inline.problems);
  return { items, problems, bodies: inline.bodies };
}

// The values of named lists in one module's text (STORED_VALUE_LISTS). A list is
// `const NAME = [...];`, `const NAME = Object.freeze([...]);` or `const NAME = new Set([...]);` holding only quoted values, on one or
// more lines. A list the base does not have at all reads as empty there, so a new list can be named.
function listSurface(text, rel, where, { atBase = false } = {}) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const items = new Map();
  const problems = [];
  const file = rel.split('/').pop();
  for (const name of STORED_VALUE_LISTS[rel]) {
    const from = lines.findIndex(line => line.startsWith(`const ${name} = `));
    if (from === -1 && atBase) continue;
    const to = from === -1 ? -1 : lines.findIndex((line, index) => index >= from && /\];$|\]\);$/.test(line));
    const joined = to === -1 || to - from > 20 ? null : lines.slice(from, to + 1).join(' ');
    const match = joined && new RegExp(`^const ${name} = (?:Object\\.freeze\\(\\[(.*)\\]\\)|new Set\\(\\[(.*)\\]\\)|\\[(.*)\\]);$`).exec(joined);
    const inner = match ? (match[1] ?? match[2] ?? match[3]) : null;
    if (inner === null || inner.replace(/'[^'\\]*'/g, '').replace(/[\s,]/g, '')) {
      problems.push(`${where} has no "const ${name} = [...]" list of quoted values the readers-first check can read`);
      continue;
    }
    for (const [, value] of inner.matchAll(/'([^'\\]*)'/g)) {
      const stored = REQUIRING_LISTS[name];
      items.set(`value:${file}:${name}:${value}`, stored
        ? { label: `the stored value ${value || '""'} without the check ${name} gave it at the base (${file})`, name: value, requires: `value:${file}:${stored}:${value}` }
        : { label: `the stored value ${value || '""'} (${name} in ${file})`, name: value });
    }
  }
  return { items, problems };
}

// The arguments of the call whose "(" is at `open` in `text`, split at its own commas (quotes and
// brackets skipped), or null when it does not close in `text`.
function callArguments(text, open) {
  const found = [];
  let depth = 0;
  let quote = null;
  let from = open + 1;
  for (let at = open + 1; at < text.length; at += 1) {
    const char = text[at];
    if (quote) {
      if (char === '\\') at += 1;
      else if (char === quote) quote = null;
    } else if (`'"\``.includes(char)) quote = char;
    else if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char) && depth) depth -= 1;
    else if (char === ')' || (char === ',' && !depth)) {
      found.push(text.slice(from, at).trim());
      if (char === ')') return found;
      from = at + 1;
    }
  }
  return null;
}

// Code is read with acorn, an exactly pinned dev dependency vetted for these checks only: parsing the
// repository's own scripts, never running them. It is loaded on each call that needs it, only by the
// check against a base, so setup, the bridge and the bump, which load this module on installed
// computers without node_modules, never need it. A parser that cannot be loaded is a problem naming
// the fix, never a skip. `ecmaVersion` is always given (acorn warns on the console without it).
const PARSE_OPTIONS = Object.freeze({ ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, allowReturnOutsideFunction: true });
// The parser, built once per process on the first check that loads it: a parser class built afresh
// for every check made each read about three times slower (220 ms more on the state module).
let loadedParser = null;
// The last texts read as code and what readCode made of them (read only), newest last, kept across
// checks: the base and the branch usually hold the same state module, which also holds readers gates,
// and a run that checks many changes against one base (the readers-first test) reads it again and
// again. Without this each check parsed the state module afresh.
const codeRead = new Map();
const CODE_READ_KEPT = 4;
// { tokTypes, Parser }, loaded on first use, or { problem }. The one JavaScript parser of Toolkit's checks: the test that
// holds the approval readers to what they may reach (repo/tests/support/module-reach.cjs) reads code with it too.
function codeParser() {
  if (!loadedParser) {
    let acorn;
    try {
      acorn = require('acorn');
    } catch (error) {
      return { problem: `the readers-first check needs its JavaScript parser, the acorn dev dependency, which cannot be loaded here (${error && error.code ? error.code : 'unknown error'}); run npm ci` };
    }
    // acorn reads a word after `.` as a property name (`counts.new / 2` is a division) but not after
    // `?.`, where a keyword, or `of` or `yield` (in a generator), lets a regular expression follow, so
    // `counts?.new / 2` fails as an unterminated regular expression and a `?.of` division split over
    // two lines hides the code after it. This extension, through acorn's own plugin interface, reads
    // every word after `?.` as a name too. acorn's own rule still runs first: `class` and `function`
    // open a context there that acorn's parser closes again once it reads them as a property name,
    // so skipping it would close another one.
    loadedParser = Object.freeze({
      tokTypes: acorn.tokTypes,
      Parser: acorn.Parser.extend(Base => class extends Base {
        updateContext(prevType) {
          super.updateContext(prevType);
          if (prevType === acorn.tokTypes.questionDot && (this.type.keyword || this.type === acorn.tokTypes.name)) this.exprAllowed = false;
        }
      }),
    });
  }
  return loadedParser;
}

// The code reader: readCode through the parser.
function loadParser() {
  const parser = codeParser();
  if (parser.problem) return parser;
  return {
    read: text => {
      let code = codeRead.get(text);
      if (code) codeRead.delete(text);
      else code = readCode(parser, text);
      codeRead.set(text, code);
      if (codeRead.size > CODE_READ_KEPT) codeRead.delete(codeRead.keys().next().value);
      return code;
    },
  };
}

// `text` (LF line ends) as code: { lines, tree, lineOf } or { error }. Each line holds code only:
// comments removed (a block comment leaves one space where it closes; a hashbang line stays as it
// is), quoted text and regular expressions blanked to their delimiters (a regular expression keeps
// its flags), a template's text blanked while each ${...} expression stays (`${ ` where it opens, a
// space where it closes), so a change written inside a template is still read. Every line break is
// kept, so line numbers match the text. The parser decides what is a regular expression, a division
// or quoted text, so no rule here guesses it from the text before it. `error` names the line and
// column of code the parser cannot read.
function readCode(parser, text) {
  const tt = parser.tokTypes;
  const spans = [];
  // The line breaks between two offsets, as text (most spans hold none).
  const lineBreaks = (start, end) => {
    let breaks = '';
    for (let index = text.indexOf('\n', start); index !== -1 && index < end; index = text.indexOf('\n', index + 1)) breaks += '\n';
    return breaks;
  };
  let tree;
  try {
    tree = parser.Parser.parse(text, {
      ...PARSE_OPTIONS,
      onComment: (block, _body, start, end) => {
        if (start === 0 && text.startsWith('#!')) return;
        spans.push({ start, end, with: block ? `${lineBreaks(start, end)} ` : '' });
      },
      onToken: (() => {
        const braces = [];
        return token => {
          if (token.type === tt.string) spans.push({ start: token.start, end: token.end, with: `${text[token.start]}${lineBreaks(token.start, token.end)}${text[token.start]}` });
          else if (token.type === tt.regexp) spans.push({ start: token.start, end: token.end, with: `/ /${token.value.flags}` });
          else if (token.type === tt.template || token.type === tt.invalidTemplate) spans.push({ start: token.start, end: token.end, with: lineBreaks(token.start, token.end) });
          else if (token.type === tt.dollarBraceL) {
            braces.push(true);
            spans.push({ start: token.start, end: token.end, with: '${ ' });
          } else if (token.type === tt.braceL) braces.push(false);
          else if (token.type === tt.braceR && braces.pop()) spans.push({ start: token.start, end: token.end, with: ' ' });
        };
      })(),
    });
  } catch (error) {
    const at = error && error.loc ? `line ${error.loc.line}, column ${error.loc.column + 1}: ` : '';
    return { error: `${at}${String(error && error.message).replace(/\s*\(\d+:\d+\)$/, '')}` };
  }
  spans.sort((left, right) => left.start - right.start);
  let code = '';
  let at = 0;
  for (const span of spans) {
    code += text.slice(at, span.start) + span.with;
    at = span.end;
  }
  code += text.slice(at);
  const starts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  const lineOf = offset => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  return { lines: Object.freeze(code.split('\n')), tree, lineOf };
}

// The lists set by index or length, by the line index where the set's target starts, read from the
// syntax tree wherever it stands, in parentheses or not, however many lines it spans: a `name[...]`
// or `name.length` target of an assignment with any operator, of `++` or `--`, or of `delete`, and
// each one inside an array or object pattern that is assigned to (`[keys[3]] = ...`,
// `({ a: keys[3] } = ...)`) or inside a for...in or for...of target (`for (keys[3] of ...)`).
function treeListSets(tree, lineOf) {
  const found = new Map();
  // `name[...]` or `name.length` on a plain name, which sets the list `name` when it is a target.
  const listSet = node => node.type === 'MemberExpression' && node.object.type === 'Identifier'
    && (node.computed || (node.property.type === 'Identifier' && node.property.name === 'length'));
  const record = node => {
    const line = lineOf(node.start);
    found.set(line, [...(found.get(line) || []), node.object.name]);
  };
  // Each node's child nodes, pushed onto `into` (a loop, not array copies: the state module's tree is large).
  const children = (node, into) => {
    for (const key in node) {
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) if (item && typeof item.type === 'string') into.push(item);
      } else if (value && typeof value.type === 'string') into.push(value);
    }
  };
  const inTarget = target => {
    const pending = [target];
    while (pending.length) {
      const node = pending.pop();
      if (listSet(node)) record(node);
      children(node, pending);
    }
  };
  const pending = [tree];
  while (pending.length) {
    const node = pending.pop();
    if (node.type === 'AssignmentExpression' && (node.left.type === 'ArrayPattern' || node.left.type === 'ObjectPattern')) inTarget(node.left);
    else if ((node.type === 'ForOfStatement' || node.type === 'ForInStatement') && node.left.type !== 'VariableDeclaration') inTarget(node.left);
    else if (node.type === 'AssignmentExpression' && listSet(node.left)) record(node.left);
    else if (node.type === 'UpdateExpression' && listSet(node.argument)) record(node.argument);
    else if (node.type === 'UnaryExpression' && node.operator === 'delete' && listSet(node.argument)) record(node.argument);
    children(node, pending);
  }
  return found;
}

// The inline lists in the state module's own checks, keyed by the function that holds the check, so a
// value or key added to one is new even when another check already lists it. Inside a
// `check(errors, ...)` or `checkShape(errors, ...)` statement (it runs to the first line ending in
// ";") it reads:
// - every array of quoted values (inline shapes such as the sweep lease's keys, accepted values such as
//   its holder host), including a spread of a local `const name = [...];` list of the same function
//   that the function never changes;
// - every key set compared as one joined string (`Object.keys(x).sort().join(',') === 'a,b'`).
// Anything else there that could hold a key or value is a problem, never a skip: an array of quoted
// values that does not close on its line, a spread of anything but a read list (or of a local list the
// function changes or hands to other code or another name), a shape whose `all` or `optional` is not
// an array, a shape given to checkShape other than as a quoted SHAPES name, a SHAPES or PUBLIC_SHAPES entry or an inline object, another
// joined-string comparison (a loose `==` included), and a capitalised list tested with `includes` or
// `has` that is not in STORED_VALUE_LISTS. A list only the base tests (`atBase`) is one this branch took away:
// it adds nothing, so it is passed over, and were it still here the branch's own read would name it.
function inlineSurface(lines, where, code, { atBase = false } = {}) {
  const items = new Map();
  const problems = [];
  // Local lists each function changes (push, unshift, splice, fill, copyWithin; an index or length
  // set with any assignment operator, ++, -- or delete, also through a destructuring or loop target,
  // from the syntax tree: treeListSets), anywhere in it, so a spread reads only a list that holds
  // what its declaration says. A list the function uses in any way but a spread, a read (READ_USE)
  // or its own declaration counts as changed too: given to other code (Object.assign, a call) or to
  // another name (an alias), it may be changed there. The use scan reads code only (readCode:
  // comments out, quoted text blanked, template ${...} kept). A change in a function declared inside
  // another counts for the outer one too.
  // A class method is a two-space `name(...) {` line; a two-space `if`, `for`, `while`, `switch`,
  // `catch` or `with` line is a block inside the function, never a function of its own.
  const METHOD = /^ {2}(?!(?:if|for|while|switch|catch|with)\b)(?:static\s+)?(?:get\s+)?#?(\w+)\s*\([^)]*\)\s*\{\s*$/;
  const functionOf = line => (/^\s*(?:async\s+)?function\s*\*?\s*(\w+)\s*\(/.exec(line) || METHOD.exec(line))?.[1];
  const outerOf = line => (/^(?:async\s+)?function\s*\*?\s*(\w+)\s*\(/.exec(line) || METHOD.exec(line))?.[1];
  const SET = String.raw`(?:(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=(?![=>])|\+\+|--)`;
  const READ_USE = new RegExp(String.raw`^\s*(?:\.(?:includes|indexOf|lastIndexOf|join|every|some|find|findIndex|filter|map|slice|at)\s*\(|\.length\b(?!\s*${SET})|\[[^\]]*\](?!\s*${SET}))`);
  const CHANGE = /\b([a-z_$][\w$]*)\s*\.(?:push|unshift|splice|fill|copyWithin)\(/g;
  // A local list: a one-line `const name = [...];` in a function, holding only quoted values (QUOTED).
  const LOCAL_LIST = /^\s+const ([a-z_$][\w$]*) = (\[.*\]);\s*$/;
  const QUOTED = new RegExp(String.raw`^\[\s*'[^'\\]*'(?:\s*,\s*'[^'\\]*')*\s*,?\s*\]$`);
  const changed = new Set();
  // Only a local list (LOCAL_LIST) is ever looked up in `changed`, so only those names are tracked,
  // and a line is scanned only when it holds one of them: testing every name on every line made a
  // large module slow to read.
  const localLists = new Set();
  for (const line of lines) {
    const local = LOCAL_LIST.exec(line);
    if (local && QUOTED.test(local[2])) localLists.add(local[1]);
  }
  const localNames = [...localLists];
  const holdsLocalList = text => localNames.some(name => text.includes(name));
  const treeSets = localNames.length ? treeListSets(code.tree, code.lineOf) : new Map();
  // Bodies of each function as code, so a check moved into a helper can be matched to the function
  // calling it, never to a comment or message naming it.
  const bodies = new Map();
  let owner = '(top level)';
  let outer = '(top level)';
  for (const [index, line] of lines.entries()) {
    owner = functionOf(line) || owner;
    outer = outerOf(line) || outer;
    bodies.set(owner, `${bodies.get(owner) || ''}${code.lines[index]}\n`);
    const change = name => {
      if (!localLists.has(name)) return;
      changed.add(`${owner}\0${name}`);
      changed.add(`${outer}\0${name}`);
    };
    if (holdsLocalList(line)) for (const [, name] of line.matchAll(CHANGE)) change(name);
    for (const name of treeSets.get(index) || []) change(name);
    const text = code.lines[index];
    if (!holdsLocalList(text)) continue;
    for (const [, name] of text.matchAll(CHANGE)) change(name);
    for (const use of text.matchAll(/(?<![\w$.])([a-z_$][\w$]*)(?![\w$])/g)) {
      if (!localLists.has(use[1])) continue;
      const before = text.slice(0, use.index);
      const after = text.slice(use.index + use[0].length);
      const declared = /\b(?:const|let|var)\s+$/.test(before) && /^\s*=(?![=>])/.test(after);
      const key = /(?:^|[{,])\s*$/.test(before) && /^\s*:(?!:)/.test(after);
      const iterated = /\bof\s+$/.test(before);
      if (!declared && !key && !iterated && !READ_USE.test(after)) change(use[1]);
    }
  }
  // A shape checkShape can be given that the check reads: a quoted SHAPES name (or a choice of two),
  // an entry of SHAPES or PUBLIC_SHAPES (both read), or an inline object (its keys are read here).
  const SHAPE_ARGUMENT = /^(?:'[^'\\]+'|[^'?]*\?\s*'[^'\\]+'\s*:\s*'[^'\\]+'|\{[\s\S]*\}|(?:PUBLIC_)?SHAPES(?:\.\w+|\[\w+\]))$/;
  // Items are quoted values, a spread of a named list (`...keys`, `...archiveTools().GROUPS`), or one
  // conditional spread of quoted values (`...(note ? ['copy'] : [])`).
  const SPREAD = String.raw`\.\.\.[A-Za-z_$][\w$]*(?:\(\))?(?:\.[A-Za-z_$][\w$]*(?:\(\))?)*`;
  const ITEM = String.raw`(?:'[^'\\]*'|${SPREAD}|\.\.\.\([^()]*\?\s*\[\s*'[^'\\]*'(?:\s*,\s*'[^'\\]*')*\s*\]\s*:\s*\[\s*\]\s*\))`;
  const ARRAY = new RegExp(String.raw`\[\s*${ITEM}(?:\s*,\s*${ITEM})*\s*,?\s*\]`, 'g');
  const JOINED = /\.join\(\s*'([^'\\]*)'\s*\)\s*[!=]==\s*'([^'\\]*)'/g;
  let fn = '(top level)';
  let locals = new Map();
  const add = (value, at) => items.set(`inline:${fn}:${value}`, { label: `the stored value or key ${value || '""'} (${at}, programme-state.cjs)`, name: value, fn });
  for (let index = 0; index < lines.length; index += 1) {
    const named = functionOf(lines[index]);
    if (named) {
      fn = named;
      locals = new Map();
    }
    const local = LOCAL_LIST.exec(lines[index]);
    if (local && QUOTED.test(local[2])) locals.set(local[1], [...local[2].matchAll(/'([^'\\]*)'/g)].map(([, value]) => value));
    // The check helpers' own definitions are no checks.
    const start = lines[index].search(/(?<!function\s+)\bcheck(?:Shape)?\(errors,/);
    if (start === -1) continue;
    let end = index;
    while (!/;\s*(?:\/\/.*)?$/.test(lines[end]) && end < index + 12 && end + 1 < lines.length) end += 1;
    const statement = [lines[index].slice(start), ...lines.slice(index + 1, end + 1)].join('\n');
    const cannot = (offset, what) => problems.push(`${where} line ${index + offset + 1} ${what}, so the readers-first check cannot read it`);
    for (const [offset, line] of statement.split('\n').entries()) {
      const rest = line.replace(ARRAY, '').replace(JOINED, '');
      if (/\[\s*'/.test(rest)) cannot(offset, 'opens a list of quoted values in a check that does not close on that line');
      if (/\.join\([^)]*\)\s*[!=]=|[!=]=\s*[\w$.()]+\.join\(/.test(rest)) cannot(offset, 'compares a joined key set in a check other than as `.join(\'<separator>\') === \'<keys>\'`');
      if (/\b(?:all|optional)\s*:(?!\s*\[)/.test(line)) cannot(offset, 'gives a shape in a check whose keys are not an array of quoted values');
      for (const [, list] of line.matchAll(/\b([A-Z][A-Z0-9_]*)\.(?:includes|has)\(/g)) {
        if (!atBase && !READ_LISTS.has(list)) cannot(offset, `tests ${list} in a check, a list not in STORED_VALUE_LISTS (toolkit-readers-first.cjs)`);
      }
      for (const [spread] of line.matchAll(new RegExp(SPREAD, 'g'))) {
        const list = spread.split('.').pop().replace(/\(\)$/, '');
        if (locals.has(list) && changed.has(`${fn}\0${list}`)) cannot(offset, `spreads ${list} in a check, a list ${fn} changes, or hands to other code or another name, after declaring it`);
        else if (locals.has(list)) for (const value of locals.get(list)) add(value, `a check in ${fn}, through ${list}`);
        else if (!READ_LISTS.has(list)) cannot(offset, `spreads ${list} in a check, which is neither a list in STORED_VALUE_LISTS nor a list of quoted values in ${fn}`);
      }
    }
    for (const call of statement.matchAll(/(?<!function\s+)\bcheckShape\(errors,/g)) {
      const offset = statement.slice(0, call.index).split('\n').length - 1;
      const shape = callArguments(statement, call.index + 'checkShape'.length)?.[2];
      if (shape === undefined) cannot(offset, 'calls checkShape with no shape the check can find in that statement');
      else if (!SHAPE_ARGUMENT.test(shape)) cannot(offset, `passes checkShape the shape ${shape.split('\n')[0].slice(0, 60)}, not a quoted SHAPES name, a SHAPES or PUBLIC_SHAPES entry or an inline { all: [...] }`);
    }
    for (const [array] of statement.matchAll(ARRAY)) {
      for (const [, value] of array.matchAll(/'([^'\\]*)'/g)) add(value, `a check in ${fn}`);
    }
    for (const [, separator, joined] of statement.matchAll(JOINED)) {
      for (const value of separator ? joined.split(separator) : [joined]) add(value, `a key set in a check in ${fn}`);
    }
    index = end;
  }
  return { items, problems, bodies };
}

// Schema keywords whose contents are no accepted field or value: conditions (`if`, `not`) only test a
// document, and the rest are notes.
const NOT_SHAPES = Object.freeze(['if', 'not', 'required', 'default', 'examples', 'description', 'title', '$comment']);

// Property names and enum or const values in one programme schema, by JSON pointer.
function schemaSurface(file, schema, items) {
  const stem = file.slice(0, -SCHEMA_SUFFIX.length);
  const pointer = parts => `/${parts.map(part => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`;
  const walk = (node, parts) => {
    if (Array.isArray(node)) return node.forEach((item, index) => walk(item, [...parts, index]));
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [name, child] of Object.entries(value)) {
          const at = pointer([...parts, key, name]);
          items.set(`schema:${stem}:property:${at}`, { label: `the ${file} property ${name} (at ${at})`, name });
          walk(child, [...parts, key, name]);
        }
      } else if (key === 'enum' && Array.isArray(value)) {
        for (const item of value) {
          const shown = typeof item === 'string' ? item : JSON.stringify(item);
          items.set(`schema:${stem}:value:${pointer(parts)}:${JSON.stringify(item)}`, { label: `the ${file} value ${shown} (at ${pointer(parts)})`, name: shown });
        }
      } else if (key === 'const') {
        const shown = typeof value === 'string' ? value : JSON.stringify(value);
        items.set(`schema:${stem}:value:${pointer(parts)}:${JSON.stringify(value)}`, { label: `the ${file} value ${shown} (at ${pointer(parts)})`, name: shown });
      } else if (!NOT_SHAPES.includes(key)) walk(value, [...parts, key]);
    }
  };
  walk(schema, []);
  return stem;
}

// The files the check reads, from the work tree or from the base. Null when the base cannot be read.
// A base named by its full commit id holds the same files for good, so this process reads them from
// git once per id and, on each later call, only confirms with one git run that the name still
// resolves to that id here; a base named any other way (a branch, HEAD) is read each time. Each read
// is two git runs, and a run that checks many changes against one base (the readers-first test) would
// otherwise spend most of its time re-reading it.
const FULL_COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const basesRead = new Map();
// What older copies read at a base, parsed once for each set of base files filesAt keeps (read only),
// and the readers gates the base holds, read once for each (a git run per check put the readers-first
// test over its time budget on Windows, PR 1940 G2 L2).
const baseSurfaces = new WeakMap();
const gatesAtBase = new WeakMap();
function filesAt(workspace, base) {
  const fromTree = rel => { try { return fs.readFileSync(path.join(workspace, ...rel.split('/')), 'utf8'); } catch { return null; } };
  if (!base) {
    let schemas = [];
    try { schemas = fs.readdirSync(path.join(workspace, ...SCHEMA_DIR_REL_PATH.split('/'))); } catch { schemas = []; }
    return { read: fromTree, schemas: schemas.filter(name => name.endsWith(SCHEMA_SUFFIX)).sort() };
  }
  const key = FULL_COMMIT_ID.test(base) ? `${path.resolve(workspace)}\0${base}` : null;
  if (key && basesRead.has(key)) {
    // Kept files count only while this repository still resolves the name to that same commit id: a
    // branch named like an id may have moved, and a repository replaced at this path may not hold it.
    const held = git(workspace, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
    if (held.status === 0 && String(held.stdout).trim() === base) return basesRead.get(key);
    basesRead.delete(key);
  }
  const files = baseFiles(workspace, base);
  if (key && files) basesRead.set(key, files);
  return files;
}

// The base's files: one `git cat-file --batch` read after one `git ls-tree`, so a read costs two git
// runs, not one per file.
function baseFiles(workspace, base) {
  const listed = git(workspace, ['ls-tree', '--name-only', `${base}^{commit}`, '--', `${SCHEMA_DIR_REL_PATH}/`]);
  if (listed.status !== 0) return null;
  const schemas = listed.stdout.split('\n').map(line => line.trim().split('/').pop()).filter(name => name.endsWith(SCHEMA_SUFFIX)).sort();
  const rels = [VERSION_REL_PATH, ...new Set([STATE_REL_PATH, ...Object.keys(STORED_VALUE_LISTS)]), ...schemas.map(name => `${SCHEMA_DIR_REL_PATH}/${name}`)];
  const batch = spawnSync('git', ['cat-file', '--batch'], { cwd: workspace, input: rels.map(rel => `${base}:${rel}\n`).join(''), maxBuffer: 1 << 28, windowsHide: true });
  if (batch.status !== 0) return null;
  const texts = new Map();
  const out = batch.stdout;
  let at = 0;
  for (const rel of rels) {
    const newline = out.indexOf(10, at);
    if (newline === -1) return null;
    const header = out.subarray(at, newline).toString('utf8');
    const blob = /^[0-9a-f]+ blob ([0-9]+)$/.exec(header);
    if (!blob) {
      if (!/ missing$/.test(header)) return null;
      texts.set(rel, null);
      at = newline + 1;
      continue;
    }
    const size = Number(blob[1]);
    texts.set(rel, out.subarray(newline + 1, newline + 1 + size).toString('utf8'));
    at = newline + 1 + size + 1;
  }
  return { read: rel => (texts.has(rel) ? texts.get(rel) : null), schemas };
}

// Everything older copies read in `files` (from filesAt): { items, problems, bodies } (bodies: the state
// module's function texts, by name). A state module missing
// at the base reads as empty; missing from the work tree, the check cannot run.
function surface(files, base, read) {
  const where = base ? ` at the base ${base}` : '';
  const items = new Map();
  const problems = [];
  let bodies = new Map();
  const state = files.read(STATE_REL_PATH);
  if (state === null && !base) problems.push(`${STATE_REL_PATH} cannot be read, so the readers-first check cannot run; if it moved, update toolkit-readers-first.cjs`);
  if (state !== null) {
    const parsed = stateSurface(state, `${STATE_REL_PATH}${where}`, read, { atBase: Boolean(base) });
    for (const [key, item] of parsed.items) items.set(key, item);
    problems.push(...parsed.problems);
    bodies = parsed.bodies;
  }
  for (const rel of Object.keys(STORED_VALUE_LISTS)) {
    const source = rel === STATE_REL_PATH ? state : files.read(rel);
    if (source === null) {
      if (!base && rel !== STATE_REL_PATH) problems.push(`${rel} cannot be read, so the readers-first check cannot run; if it moved, update toolkit-readers-first.cjs`);
      continue;
    }
    const parsed = listSurface(source, rel, `${rel}${where}`, { atBase: Boolean(base) });
    for (const [key, item] of parsed.items) items.set(key, item);
    problems.push(...parsed.problems);
  }
  for (const file of files.schemas) {
    const rel = `${SCHEMA_DIR_REL_PATH}/${file}`;
    let schema;
    try { schema = JSON.parse(files.read(rel)); } catch {
      problems.push(`${rel}${where} is not readable JSON, so the readers-first check cannot run`);
      continue;
    }
    const stem = schemaSurface(file, schema, items);
    items.set(`schema-file:${stem}`, { label: `the new programme schema ${stem}`, name: stem });
  }
  return { items, problems, bodies };
}

// Every .cjs file under a folder, nested folders included, as repository paths, sorted.
function scriptsUnder(workspace, dir) {
  let entries = [];
  try { entries = fs.readdirSync(path.join(workspace, ...dir.split('/')), { withFileTypes: true }); } catch { return []; }
  return entries.sort((left, right) => left.name.localeCompare(right.name)).flatMap(entry => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : scriptsUnder(workspace, rel);
    return entry.isFile() && entry.name.endsWith('.cjs') ? [rel] : [];
  });
}

// Every readers gate in the work tree, in repo/scripts and each skill's scripts folder, nested folders
// included: [{ rel, name, version }]; `problems` names one it cannot read.
function readersGates(workspace, read) {
  const gates = [];
  const problems = [];
  const dirs = ['repo/scripts'];
  try {
    for (const skill of fs.readdirSync(path.join(workspace, 'skills')).sort()) dirs.push(`skills/${skill}/scripts`);
  } catch { /* no skills folder */ }
  for (const dir of dirs) {
    for (const rel of scriptsUnder(workspace, dir)) {
      const text = fs.readFileSync(path.join(workspace, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
      // Every form gateDeclared finds holds the gate name, and code (readCode) only drops or blanks text
      // between delimiters that are no part of a name, so a file or line without "_READERS_SINCE" holds
      // no gate and is never read as code.
      if (!text.includes('_READERS_SINCE')) continue;
      const code = read(text);
      if (code.error) {
        problems.push(`${rel} is not JavaScript the readers-first check can read (${code.error})`);
        continue;
      }
      for (const [index, line] of text.split('\n').entries()) {
        if (!line.includes('_READERS_SINCE') || !gateDeclared(line, code.lines[index])) continue;
        const match = GATE.exec(line);
        if (match) gates.push({ rel, name: match[1], version: match[2] });
        else problems.push(`${rel} line ${index + 1} declares or sets a readers gate the readers-first check cannot read; write it as "const <NAME>_READERS_SINCE = '<x.y.z>';"`);
      }
    }
  }
  return { gates, problems };
}

// The readers gates the base holds, as `<name>@<version>` (one git run), or null when git cannot read
// them. A gate the base already holds at that version is one this branch left as it was.
function baseGates(workspace, base) {
  const found = git(workspace, ['grep', '-h', '-E', "^const [A-Z][A-Z0-9_]*_READERS_SINCE = '", `${base}^{commit}`, '--',
    ':(glob)repo/scripts/**/*.cjs', ':(glob)skills/*/scripts/**/*.cjs']);
  if (found.status !== 0 && found.status !== 1) return null;
  const held = new Set();
  for (const line of String(found.stdout).split('\n')) {
    const match = GATE.exec(line.replace(/\r$/, ''));
    if (match) held.add(`${match[1]}@${match[2]}`);
  }
  return held;
}

// The readers gates this branch adds or changes (its `<name>@<version>` is not held at the base), each
// set to `version`, the release the merge bump picks: [{ rel, name, from }]. A gate written at review
// time names a next version of the base it saw; once main ships that release first, or a merge train
// bumps above the branch's own level, only the bump knows the release the branch becomes, and a merge
// train's verify reruns this same bump. Reads the plain gate lines only, with no parser: what the
// readers-first check cannot read it still fails. Throws when git cannot read the base's gates.
function setBranchGates(workspace, base, version) {
  const held = baseGates(workspace, base);
  if (!held) throw new Error(`cannot read the readers gates at the base ${base}; fetch full history`);
  const dirs = ['repo/scripts'];
  try {
    for (const skill of fs.readdirSync(path.join(workspace, 'skills')).sort()) dirs.push(`skills/${skill}/scripts`);
  } catch { /* no skills folder */ }
  const set = [];
  for (const rel of dirs.flatMap(dir => scriptsUnder(workspace, dir))) {
    const file = path.join(workspace, ...rel.split('/'));
    const text = fs.readFileSync(file, 'utf8');
    if (!text.includes('_READERS_SINCE')) continue;
    const lines = text.split('\n');
    let changed = false;
    for (const [index, line] of lines.entries()) {
      const match = GATE.exec(line.replace(/\r$/, ''));
      if (!match || match[2] === version || held.has(`${match[1]}@${match[2]}`)) continue;
      lines[index] = line.replace(`'${match[2]}'`, `'${version}'`);
      set.push({ rel, name: match[1], from: match[2] });
      changed = true;
    }
    if (changed) fs.writeFileSync(file, lines.join('\n'));
  }
  return set;
}

const listed = labels => (labels.length > LISTED ? `${labels.slice(0, LISTED).join(', ')} and ${labels.length - LISTED} more` : labels.join(', '));
// A name counts only in backticks, exactly: a common value (`PENDING`, `open`) is never named by an
// unrelated use of the word, and an empty value is named only as ``.
const names = (text, name) => text.includes(`\`${name}\``);

// The CI check against the pull request base. Without a base (a local run) nothing is checked here;
// CI always passes one, and a base this checkout does not hold is a problem, never a skip.
function readersFirstProblems({ workspace, base }) {
  if (!base) return [];
  const parser = loadParser();
  if (parser.problem) return [parser.problem];
  const atBase = filesAt(workspace, base);
  if (!atBase) return [`the readers-first check cannot read the base ${base}, as this checkout does not hold it; fetch full history`];
  let baseVersion = '';
  try { baseVersion = JSON.parse(atBase.read(VERSION_REL_PATH)).version; } catch { baseVersion = ''; }
  if (!SEMVER.test(String(baseVersion || ''))) baseVersion = '';
  let headVersion = '';
  let headChangelog = null;
  try { headVersion = readToolkitVersion(path.join(workspace, ...VERSION_REL_PATH.split('/'))); } catch { headVersion = ''; }
  try { headChangelog = fs.readFileSync(path.join(workspace, ...CHANGELOG_REL_PATH.split('/')), 'utf8'); } catch { headChangelog = null; }
  if (!baseVersion || !headVersion || headChangelog === null) {
    return [`the readers-first check cannot read ${VERSION_REL_PATH} or ${CHANGELOG_REL_PATH} at the base ${base} and on this branch; fetch full history`];
  }
  // Bumped only to one of the base's next versions: a tree behind the base (a local run against a newer
  // main) is not bumped, so the gate advice never names a release that already shipped.
  const nextVersions = LEVELS.map(level => nextVersion(baseVersion, level));
  const bumped = nextVersions.includes(headVersion);

  // This branch's own notes: its fragments, any "## Unreleased" notes and, once bumped, its release entry.
  const notes = fragmentFiles(workspace).map(rel => parseFragment(fs.readFileSync(path.join(workspace, ...rel.split('/')), 'utf8')).body);
  const unreleased = takeUnreleased(headChangelog).notes;
  if (unreleased) notes.push(unreleased);
  if (bumped) {
    const top = firstRelease(headChangelog);
    if (top && top.release === headVersion) notes.push(`${OLDER_COPIES_HEADING}\n${flagText(top)}`);
  }
  const section = notes.map(text => [...entries(text)].map(flagText).filter(Boolean).join('\n')).filter(Boolean).join('\n');

  if (!baseSurfaces.has(atBase)) baseSurfaces.set(atBase, surface(atBase, base, parser.read));
  const was = baseSurfaces.get(atBase);
  const now = surface(filesAt(workspace, null), '', parser.read);
  const problems = [...was.problems, ...now.problems];
  // A check in a function the base does not have (one renamed or new) adds only values that moved
  // there from the same check: a value counts as moved when a base function listed it and no longer
  // does, and that function either still exists and calls or names the new one in its code (bodies
  // hold code only, so a comment or message naming it never counts; a check moved into a helper), or
  // is gone and the new one is the only new function holding any of its values (a rename).
  // A key copied from another check, or moved out of one document's check into a new function the
  // other check never calls, is new.
  const baseChecks = [...was.items].filter(([, item]) => item.fn);
  const baseFns = new Set(baseChecks.map(([, item]) => item.fn));
  const newFnsHolding = new Map();
  for (const item of now.items.values()) {
    if (item.fn && !baseFns.has(item.fn)) newFnsHolding.set(item.name, new Set([...(newFnsHolding.get(item.name) || []), item.fn]));
  }
  const leftFrom = new Map();
  for (const [key, item] of baseChecks) {
    if (!now.items.has(key)) leftFrom.set(item.fn, new Set([...(leftFrom.get(item.fn) || []), item.name]));
  }
  const code = body => body.split('\n').filter(line => !/^\s*(?:\/\/|\/\*|\*)/.test(line)).join('\n');
  const mentions = (body, fn) => new RegExp(`(?<![\\w$.])${fn.replace(/[^\w]/g, '\\$&')}(?![\\w$])`).test(code(body));
  const renamedTo = values => {
    const holders = new Set([...values].flatMap(value => [...(newFnsHolding.get(value) || [])]));
    return holders.size === 1 ? [...holders][0] : null;
  };
  const movedTo = (fn, name) => [...leftFrom].some(([from, values]) => values.has(name)
    && (now.bodies.has(from) ? mentions(now.bodies.get(from), fn) : renamedTo(values) === fn));
  const added = [
    ...[...now.items].filter(([key, item]) => !was.items.has(key) && !item.requires
      && !(key.startsWith('schema:') && !was.items.has(`schema-file:${key.split(':')[1]}`))
      && !(item.fn && !baseFns.has(item.fn) && movedTo(item.fn, item.name))),
    // A value gone from a list that requires more (REQUIRING_LISTS) while still a stored value.
    ...[...was.items].filter(([key, item]) => item.requires && !now.items.has(key) && now.items.has(item.requires)),
  ];
  const labels = added.map(([, item]) => item.label);
  if (added.length && !section) {
    problems.push(`this branch adds ${listed(labels)}, which older Toolkit copies cannot read; add a "${OLDER_COPIES_HEADING}" section to its changelog fragment naming ${added.length === 1 ? 'it' : 'each'} in backticks, so governed repositories raise min_toolkit to its release before anything writes ${added.length === 1 ? 'it' : 'them'}`);
  } else if (added.length) {
    const unnamed = added.filter(([, item]) => !names(section, item.name)).map(([, item]) => item.label);
    if (unnamed.length) problems.push(`the "${OLDER_COPIES_HEADING}" section does not name ${listed(unnamed)}, which this branch adds; name ${unnamed.length === 1 ? 'it' : 'each'} by its exact name in backticks, so a common word elsewhere in the section never counts`);
  }

  // Readers gates: governed repositories reach only releases older copies must update to (while none
  // is flagged, every release), so a gate above the newest one never switches on. A gate this branch adds
  // or changes waits for readers this branch brings, so it must name the release this branch becomes.
  // Before the bump only the bump knows that release (main may ship first, or a merge train bump above
  // the branch's level), and `bump-version.cjs --next` sets every such gate to it (setBranchGates), so
  // before the bump such a gate needs only the section, whatever it names (#1808, PR 1891 G2 L5: the
  // exact check made gate-only commits each time main shipped first). The bumped head's run checks it
  // exactly: a release that already shipped lacks those readers, and its copies would refuse what the
  // gate lets through.
  const newest = readersFirstRelease(headChangelog) || firstRelease(headChangelog)?.release || headVersion;
  const gates = readersGates(workspace, parser.read);
  problems.push(...gates.problems);
  // Kept with the base's files, which filesAt keeps only while the base still names that commit.
  if (gates.gates.length && !gatesAtBase.has(atBase)) {
    const found = baseGates(workspace, base);
    if (found) gatesAtBase.set(atBase, found);
  }
  const held = gates.gates.length ? gatesAtBase.get(atBase) || null : new Set();
  if (!held) problems.push(`the readers-first check cannot read the readers gates at the base ${base}; fetch full history`);
  for (const gate of gates.gates) {
    const own = Boolean(held) && !held.has(`${gate.name}@${gate.version}`);
    if (own && !bumped) {
      if (!section) problems.push(`${gate.rel} sets ${gate.name}, which waits for readers this branch brings; add a "${OLDER_COPIES_HEADING}" section to this branch's changelog fragment naming what waits on it (the merge bump sets the gate to the release this branch becomes)`);
      continue;
    }
    if (own && gate.version !== headVersion) {
      problems.push(`${gate.rel} sets ${gate.name} to ${gate.version}, which this branch sets but is not the release this branch becomes, so copies of releases that lack its readers would refuse what it lets through; set it to ${headVersion} (bump-version.cjs --next sets it)`);
      continue;
    }
    if (compareVersions(gate.version, newest) <= 0) continue;
    const reachable = !bumped && nextVersions.includes(gate.version);
    if (reachable && section) continue;
    problems.push(`${gate.rel} sets ${gate.name} to ${gate.version}, above ${newest}, the newest release older copies must update to, so governed repositories never raise min_toolkit to it and what waits on it never switches on; ${reachable
      ? `add a "${OLDER_COPIES_HEADING}" section to this branch's changelog fragment naming what waits on it`
      : `set it to a release that carries a "${OLDER_COPIES_HEADING}" section, or to the release this branch becomes with that section`}`);
  }
  return problems;
}

module.exports = Object.freeze({
  GATE, PARSE_OPTIONS, STORED_VALUE_LISTS, codeParser, neededRelease, readersFirstProblems, readersFirstRelease, setBranchGates,
});
