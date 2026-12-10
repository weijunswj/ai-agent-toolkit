'use strict';

// The generic runner piece of the test-split engine (repo/scripts/test-split/engine.cjs), for a test
// runner Toolkit has no piece for. A repository declares it:
//
//   { "id": "shell-tests",
//     "pattern": "tests/**/*_test.sh",
//     "command": ["bats", "{file}"],
//     "count": { "regex": "^(?<tests>\\d+) tests, (?<failures>\\d+) failures(, (?<skipped>\\d+) skipped)?$" } }
//
// - id: 2 to 40 lower-case letters, digits and dashes.
// - pattern: a glob over the repository's tracked files (git ls-files): parts split by `/`, each
//   `**` (any number of folders) or plain letters, digits, dots, dashes, underscores and `*` (any
//   characters within one part); the last part names files, so it is more than `*`.
// - command: the per-unit command as an argv list (never a shell string, never a shell program), run
//   from the repository root with no shell. `{file}` stands for the unit's repo-relative path and is
//   the only placeholder; nothing else is substituted. The shell check refuses a command whose
//   program is a known shell or env by name. It guards against mistakes, not against the
//   repository: the declaration is the repository's own reviewed file, so a wrapper in front of a
//   shell (`timeout 60 bash -c ...`, `nice sh -c ...`) or an interpreter one-liner (`python -c`,
//   `node -e`) is not refused.
// - count: exactly one rule. `junit`: a repo-relative .xml path holding `{file}` once, where the
//   command writes a JUnit XML report; a report already there before the unit runs is never counted,
//   and the report is removed once read. `regex`: a pattern with the named groups tests and failures,
//   and optionally skipped, that exactly one line of the command's output (stdout or stderr) matches.
//   A regex count names no skipped test, so a skip it counts fails the CI check; use JUnit to name them.
//
// Each unit runs as its own command through generic-runner.cjs, which reads its counts with the
// default-deny readers below. These are stateless: the engine's TestRun owns the run folder and the
// child process.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readResults } = require('./node-test.cjs');

const RUNNER = path.join(__dirname, 'generic-runner.cjs');
const KEYS = 'command,count,id,pattern';
const ID = /^[a-z][a-z0-9-]{1,39}$/;
const PLACEHOLDER = '{file}';
const PATTERN_PART = /^(\*\*|[A-Za-z0-9._*-]+)$/;
const ARG = /^[^\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]{1,1000}$/;
const PATH_PART = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const REGEX_MAX = 300;
const COUNT_GROUPS = ['failures', 'skipped', 'tests'];
// Programs that would read an argument as shell code: a declaration names its test program itself.
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'cmd', 'powershell', 'pwsh', 'wsl', 'env']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function patternErrors(pattern) {
  if (typeof pattern !== 'string' || pattern.length > 200) return ['pattern must be a repo-relative glob of at most 200 characters'];
  const parts = pattern.split('/');
  if (parts.some((part) => !PATTERN_PART.test(part) || part === '.' || part === '..' || (part !== '**' && part.includes('**')))) {
    return ['pattern must be a repo-relative glob: parts of letters, digits, dots, dashes, underscores and *, or ** alone'];
  }
  if (!/[^*]/.test(parts[parts.length - 1])) return ["pattern's last part must name files, such as *_test.sh"];
  return [];
}

function commandErrors(command) {
  if (typeof command === 'string') return ['command must be an argv list, not a shell string'];
  if (!Array.isArray(command) || command.length < 1 || command.length > 64) return ['command must be an argv list of 1 to 64 arguments'];
  const errors = [];
  command.forEach((arg, index) => {
    const label = `command ${index + 1}`;
    if (typeof arg !== 'string' || !ARG.test(arg)) errors.push(`${label} must be 1 to 1000 characters with no control character`);
    else if (/[{}]/.test(arg.split(PLACEHOLDER).join(''))) errors.push(`${label} holds a placeholder other than {file}`);
  });
  if (errors.length) return errors;
  if (command[0].includes(PLACEHOLDER)) return ['command 1 (the program) cannot be {file}'];
  const program = path.posix.basename(command[0].replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');
  if (SHELLS.has(program)) return [`command runs a shell (${program}); name the test program itself`];
  if (!command.some((arg) => arg.includes(PLACEHOLDER))) return ['command must name the unit with {file}'];
  return [];
}

function junitPathErrors(junit) {
  const bad = ['count junit must be a repo-relative .xml path holding {file} once'];
  if (typeof junit !== 'string' || junit.length > 300 || junit.split(PLACEHOLDER).length !== 2 || !junit.endsWith('.xml')) return bad;
  // With {file} as one plain part, every part is a plain name: no `..`, no drive, no root.
  const parts = junit.split(PLACEHOLDER).join('unit').split('/');
  return parts.every((part) => PATH_PART.test(part)) ? [] : bad;
}

function regexErrors(source) {
  if (typeof source !== 'string' || source.length < 1 || source.length > REGEX_MAX) return [`count regex must be 1 to ${REGEX_MAX} characters`];
  try { new RegExp(source); }
  catch { return ['count regex does not compile']; }
  const groups = [...source.matchAll(/\(\?<([A-Za-z_][A-Za-z0-9_]*)>/g)].map((match) => match[1]);
  if (!groups.includes('tests') || !groups.includes('failures')) return ['count regex needs the named groups tests and failures'];
  if (groups.some((name) => !COUNT_GROUPS.includes(name))) return ['count regex names only tests, failures and skipped'];
  return [];
}

// Every problem with a declaration; empty when it is usable. Default-deny: exactly the four keys,
// each in the shape above.
function declarationErrors(declaration) {
  if (!isObject(declaration)) return ['the declaration must be an object'];
  if (Object.keys(declaration).sort().join(',') !== KEYS) return ['the declaration needs exactly id, pattern, command and count'];
  const errors = [];
  if (typeof declaration.id !== 'string' || !ID.test(declaration.id)) errors.push('id must be 2 to 40 lower-case letters, digits and dashes, starting with a letter');
  errors.push(...patternErrors(declaration.pattern), ...commandErrors(declaration.command));
  const count = declaration.count;
  if (!isObject(count) || Object.keys(count).length !== 1 || !['junit', 'regex'].includes(Object.keys(count)[0])) errors.push('count must be exactly one of junit or regex');
  else if (count.junit !== undefined) errors.push(...junitPathErrors(count.junit));
  else errors.push(...regexErrors(count.regex));
  return errors;
}

function assertDeclaration(declaration) {
  const errors = declarationErrors(declaration);
  if (errors.length) throw new Error(`The generic runner piece declaration is not usable:\n- ${errors.join('\n- ')}`);
}

function patternRegex(pattern) {
  const parts = pattern.split('/');
  const last = parts.length - 1;
  const body = parts.map((part, index) => {
    if (part === '**') return '(?:[^/]+/)*';
    const text = part.split('*').map((piece) => piece.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('[^/]*');
    return index === last ? text : `${text}/`;
  }).join('');
  return new RegExp(`^${body}$`);
}

const NUMBER = /^(0|[1-9][0-9]{0,8})$/;

// Counts from exactly one line of a unit's output that the regex matches: { tests, passed, failed,
// skipped, skippedTests: [] }, or null when no line or more than one matches, a count is not a plain
// number, or the counts do not add up. texts: the output streams; CRLF line ends are read as LF.
function readRegexCount(texts, source) {
  const regex = new RegExp(source);
  const hits = texts.flatMap((text) => String(text).replace(/\r\n/g, '\n').split('\n')).map((line) => regex.exec(line)).filter(Boolean);
  if (hits.length !== 1) return null;
  const groups = hits[0].groups || {};
  if (groups.tests === undefined || groups.failures === undefined) return null;
  const value = (name) => (groups[name] === undefined ? 0 : NUMBER.test(groups[name]) ? Number(groups[name]) : null);
  const [tests, failed, skipped] = ['tests', 'failures', 'skipped'].map(value);
  if (tests === null || failed === null || skipped === null || failed > tests || skipped > tests - failed) return null;
  return { tests, passed: tests - failed - skipped, failed, skipped, skippedTests: [] };
}

// The JUnit XML subset the reader knows: each element and the elements it may hold. Anything else
// (another element, a document type, an entity it does not know, text where none belongs) refuses.
const JUNIT_CHILDREN = Object.freeze({
  testsuites: ['testsuite'],
  testsuite: ['testsuite', 'testcase', 'properties', 'system-out', 'system-err'],
  testcase: ['failure', 'error', 'skipped', 'system-out', 'system-err', 'properties'],
  properties: ['property'],
  property: [],
  failure: [],
  error: [],
  skipped: [],
  'system-out': [],
  'system-err': [],
});
// Elements whose text is a message the reader skips; text anywhere else must be XML white space.
const JUNIT_TEXT = new Set(['failure', 'error', 'skipped', 'system-out', 'system-err']);
const OUTCOMES = ['failure', 'error', 'skipped'];
const XML_SPACE = /^[ \t\r\n]*$/;
const OPEN_TAG = /<([a-z][a-z-]*)((?:[ \t\r\n]+[A-Za-z_][A-Za-z0-9_.:-]*[ \t\r\n]*=[ \t\r\n]*(?:"[^"<]*"|'[^'<]*'))*)[ \t\r\n]*(\/?)>/y;
const CLOSE_TAG = /<\/([a-z][a-z-]*)[ \t\r\n]*>/y;
const ATTRIBUTE = /[ \t\r\n]+([A-Za-z_][A-Za-z0-9_.:-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/y;
const ENTITY = /&(?:(lt|gt|amp|quot|apos)|#([0-9]{1,7})|#x([0-9A-Fa-f]{1,6}));/y;
const NAMED = Object.freeze({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" });

function decode(text) {
  let out = '';
  let index = 0;
  while (index < text.length) {
    const amp = text.indexOf('&', index);
    if (amp < 0) return out + text.slice(index);
    out += text.slice(index, amp);
    ENTITY.lastIndex = amp;
    const match = ENTITY.exec(text);
    if (!match) return null;
    if (match[1]) out += NAMED[match[1]];
    else {
      const point = match[2] ? Number(match[2]) : parseInt(match[3], 16);
      if (point < 1 || point > 0x10ffff) return null;
      out += String.fromCodePoint(point);
    }
    index = ENTITY.lastIndex;
  }
  return out;
}

function readAttributes(text) {
  const attributes = Object.create(null);
  ATTRIBUTE.lastIndex = 0;
  while (ATTRIBUTE.lastIndex < text.length) {
    const match = ATTRIBUTE.exec(text);
    if (!match || Object.hasOwn(attributes, match[1])) return null;
    const value = decode(match[2] === undefined ? match[3] : match[2]);
    if (value === null) return null;
    attributes[match[1]] = value;
  }
  return attributes;
}

// Every suite count the element states equals what its testcases hold.
function countsAgree(node) {
  const stated = { tests: node.tests, failures: node.failures, errors: node.errors, skipped: node.skipped };
  for (const [key, actual] of Object.entries(stated)) {
    const value = node.attributes[key];
    if (value === undefined) continue;
    if (!NUMBER.test(value) || Number(value) !== actual) return false;
  }
  return true;
}

// One unit's results from a JUnit XML report: { tests, passed, failed, skipped, skippedTests: [{ name,
// kind: 'skip', suite: [classname] }] }, or null when the report is not the subset above exactly.
// Counts come from the testcases (a testcase with a failure or error child failed; with a skipped
// child, skipped), and every count a suite states must agree with them.
function readJunit(text) {
  if (typeof text !== 'string') return null;
  let index = text.startsWith('\ufeff') ? 1 : 0;
  const prolog = /[ \t\r\n]*<\?xml[ \t\r\n][^<>?]*\?>/y;
  prolog.lastIndex = index;
  if (prolog.exec(text)) index = prolog.lastIndex;
  const stack = [];
  let root = null;
  const cases = [];
  const open = (name, attributes) => {
    const parent = stack[stack.length - 1];
    if (parent ? !JUNIT_CHILDREN[parent.name].includes(name) : (root || !['testsuites', 'testsuite'].includes(name))) return null;
    if (!parent) root = name;
    if (parent && parent.name === 'testcase' && OUTCOMES.includes(name)) {
      if (parent.outcomes.has(name) || (name === 'skipped' ? parent.outcomes.size > 0 : parent.outcomes.has('skipped'))) return null;
      parent.outcomes.add(name);
    }
    return { name, attributes, outcomes: new Set(), tests: 0, failures: 0, errors: 0, skipped: 0 };
  };
  const close = (node) => {
    if (node.name === 'testcase') {
      if (typeof node.attributes.name !== 'string' || !node.attributes.name) return false;
      const failed = node.outcomes.has('failure') || node.outcomes.has('error');
      cases.push({ node, failed, skipped: node.outcomes.has('skipped') });
      for (const suite of stack) {
        if (suite.name !== 'testsuite' && suite.name !== 'testsuites') continue;
        suite.tests += 1;
        if (node.outcomes.has('failure')) suite.failures += 1;
        if (node.outcomes.has('error')) suite.errors += 1;
        if (node.outcomes.has('skipped')) suite.skipped += 1;
      }
    }
    return node.name === 'testsuite' || node.name === 'testsuites' ? countsAgree(node) : true;
  };
  while (index < text.length) {
    if (text.startsWith('<!--', index)) {
      const end = text.indexOf('-->', index + 4);
      if (end < 0) return null;
      index = end + 3;
    } else if (text.startsWith('<![CDATA[', index)) {
      const end = text.indexOf(']]>', index + 9);
      if (end < 0 || !stack.length || !JUNIT_TEXT.has(stack[stack.length - 1].name)) return null;
      index = end + 3;
    } else if (text.startsWith('</', index)) {
      CLOSE_TAG.lastIndex = index;
      const match = CLOSE_TAG.exec(text);
      const node = stack.pop();
      if (!match || !node || node.name !== match[1] || !close(node)) return null;
      index = CLOSE_TAG.lastIndex;
    } else if (text[index] === '<') {
      OPEN_TAG.lastIndex = index;
      const match = OPEN_TAG.exec(text);
      if (!match) return null;
      const attributes = readAttributes(match[2]);
      const node = attributes && open(match[1], attributes);
      if (!node) return null;
      if (match[3]) { stack.push(node); if (!close(stack.pop())) return null; }
      else stack.push(node);
      index = OPEN_TAG.lastIndex;
    } else {
      const next = text.indexOf('<', index);
      const chunk = text.slice(index, next < 0 ? text.length : next);
      const holder = stack[stack.length - 1];
      if (holder && JUNIT_TEXT.has(holder.name) ? decode(chunk) === null : !XML_SPACE.test(chunk)) return null;
      index += chunk.length;
    }
  }
  if (stack.length || !root) return null;
  const failed = cases.filter((item) => item.failed).length;
  const skipped = cases.filter((item) => item.skipped).length;
  const skippedTests = cases.filter((item) => item.skipped).map(({ node }) => ({ name: node.attributes.name, kind: 'skip', suite: node.attributes.classname ? [node.attributes.classname] : [] }));
  return { tests: cases.length, passed: cases.length - failed - skipped, failed, skipped, skippedTests };
}

function genericPiece(declaration) {
  assertDeclaration(declaration);
  const spec = Object.freeze({ ...declaration, command: Object.freeze([...declaration.command]), count: Object.freeze({ ...declaration.count }) });
  const matches = patternRegex(spec.pattern);

  // The tracked files the pattern matches, repo-relative with forward slashes, sorted.
  const tracked = (root) => {
    const result = spawnSync('git', ['ls-files', '-z', '--cached'], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
    if (result.error || result.status !== 0) throw new Error(`The generic runner piece ${spec.id} lists tracked files with git ls-files, which failed in ${root}: ${String(result.error ? result.error.message : result.stderr).trim()}`);
    return [...new Set(result.stdout.split('\0').filter((file) => file && matches.test(file)))].sort();
  };
  const isFile = (root, file) => {
    try { return fs.lstatSync(path.join(root, ...file.split('/'))).isFile(); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  };

  return Object.freeze({
    id: spec.id,
    declaration: spec,
    // Every tracked file the pattern matches that is a regular file.
    discover(root) {
      return tracked(root).filter((file) => isFile(root, file));
    },
    // Matching tracked entries that would not run as one unit: not a regular file (missing, a link
    // or a folder), or a path its command would read as an option. Every runner mode refuses to run
    // while one exists.
    unitErrors(root) {
      const problems = [];
      for (const file of tracked(root)) {
        if (!isFile(root, file)) {
          let exists = true;
          try { fs.lstatSync(path.join(root, ...file.split('/'))); }
          catch { exists = false; }
          problems.push(exists ? `${file} is not a regular file, so it would never run` : `${file} is tracked but missing, so it would never run`);
        } else if (file.startsWith('-')) problems.push(`${file} starts with a dash, so its command would read it as an option; rename it`);
      }
      return problems.sort();
    },
    command({ files, concurrency, resultsFile }) {
      return { command: process.execPath, args: [RUNNER, '--results', resultsFile, '--jobs', String(concurrency), '--declaration', JSON.stringify(spec), ...files] };
    },
    // No clockEnv: a generic command cannot move the test clock.
    readResults,
    summaryFields() {
      return { [spec.id]: spec.command.join(' ') };
    },
  });
}

module.exports = Object.freeze({ RUNNER, assertDeclaration, declarationErrors, genericPiece, readJunit, readRegexCount });
