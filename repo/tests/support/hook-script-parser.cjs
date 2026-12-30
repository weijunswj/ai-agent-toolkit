'use strict';

// Whether the hook load graph (toolkit-hook-graph.cjs) reads a script as a real parser does. The graph finds loads with a small
// reader of its own that knows only part of the language, so a form it misreads could hide a load. Here acorn reads the same
// script, and each place where the two disagree is a finding: { rel, line, problem, fix }. A hidden file can only be hidden by a
// script the graph does reach, so comparing every reached script leaves none unseen, whatever the form.
//
// Not seen: a place both read wrongly in the same way, a path the graph works out wrongly from a name, and a path that
// names a script the graph does not start (ordinary code compares and prints such paths).

const path = require('node:path');
const PINNED = require('../../../package.json').devDependencies.acorn;
const { PARSE_OPTIONS, codeParser } = require('../../scripts/toolkit-readers-first.cjs');
const { SCRIPT_EXTENSIONS, dataPathsOf, edgesOf, ownerReach, tokenize } = require('../../scripts/toolkit-hook-graph.cjs');
const { nodesIn } = require('./module-reach.cjs');

const FIX = Object.freeze({
  unread: 'correct that line, or write it plainer: a semicolon at its end, and a name of its own for what stands before a slash',
  pattern: 'put the pattern in a name of its own on the line before (const PATTERN = /.../;) and use that name here; if the slash divides, do so with what stands before it',
  division: 'put what stands before the slash in a name of its own on the line before (const whole = ...;) and divide that name',
  comment: 'write the comment with //',
  escape: 'write it without the escape',
  line: 'write it on a line of its own that ends with a semicolon, and end the line before it with one too',
  setting: 'set it with = on a line of its own that ends with a semicolon, and end the line before it with one too',
  folder: 'name the file itself (./index.js)',
  resolve: 'name the file with path.join(__dirname, ...) in its place',
  ending: 'end the last line with a semicolon',
  letters: 'end the line before it with a semicolon, or give it a name of its own',
});
const QUOTED = new Set(['string', 'template', 'regex']);
const ESCAPE = /\\(?:x([\da-fA-F]{2})|u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|([0-7]{1,3})|([^]))/g;
// A character of a word or a path, which nobody needs to escape.
const PLAIN = /^[\w.\/:@-]$/;
// A text spelt like a mark that the graph looks for beside a start.
const MARK = /^(?:\.(?:\.\.)?|[^\w\s.\/\\-]{1,4})$/;

const textOf = node => (node?.type === 'Literal' && typeof node.value === 'string' ? node.value
  : node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null);
const PRELOAD = /^(?:execArgv|[Nn][Oo][Dd][Ee]_[Oo][Pp][Tt][Ii][Oo][Nn][Ss])$/;
// The word a call is written with: `import`, a name, or the last member (`module.require`); `x.import(...)` is none, and a computed
// name (`module['require']`) the graph flags as a value.
const calledName = ({ callee }) => {
  if (!callee) return 'import';
  const name = callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' && !callee.computed ? callee.property.name : null;
  return name === 'import' ? null : name;
};

// The script as acorn reads it: { nodes, tokens, comments }, or { error }. Node reads a .js file as CommonJS first and as a
// module where that fails. Versions of the parser read some forms differently, and a checkout without node_modules of its own finds
// whatever copy lies in a folder above it, so only the pinned one may answer.
function parsed(rel, text) {
  const { Parser, problem } = codeParser();
  if (problem) throw new Error(problem);
  const { version } = require('acorn');
  if (version !== PINNED) throw new Error(`the JavaScript parser found here is acorn ${version}, not the pinned ${PINNED}, so its answer does not count; run npm ci in this checkout`);
  let error;
  for (const sourceType of { '.cjs': ['commonjs'], '.mjs': ['module'] }[path.extname(rel)] ?? ['commonjs', 'module']) {
    const [tokens, comments] = [[], []];
    try { return { nodes: nodesIn(Parser.parse(text, { ...PARSE_OPTIONS, sourceType, onToken: tokens, onComment: comments })), tokens, comments }; }
    catch (caught) { error ??= caught; }
  }
  return { error };
}

// Where acorn and the graph disagree about one script. Only the first kind of difference is told, as a list: a misread slash
// makes everything behind it differ too.
function differencesOf(reader, rel, text) {
  const { nodes, tokens, comments, error } = parsed(rel, text);
  const finding = (at, problem, fix) => ({ rel, line: text.slice(0, at).split(/\r\n?|[\n\u2028\u2029]/).length, problem, fix });
  if (error) return [finding(error.pos ?? 0, `the parser cannot read this script (${error.message})`, FIX.unread)];
  const read = tokenize(text);
  const walk = (source, words, isFile = file => reader.isFile(file)) => edgesOf({ root: reader.root, isFile }, rel, source, words);
  const edges = walk(text, read);
  const called = nodes.filter(({ node }) => node.type === 'CallExpression' || node.type === 'ImportExpression').map(({ node }) => ({ node, name: calledName(node) }));
  const calls = (...names) => called.filter(({ name }) => names.includes(name)).map(({ node }) => node);
  const firstOf = node => node.source ?? node.arguments[0];
  const unseen = node => `the hook graph does not see ${shown(node)}, which Node runs`;
  const shown = node => text.slice(node.start, Math.min(node.end, node.start + 60));

  // Each quoted text, template and pattern starts at the same place, so what stands between them is read alike too.
  function quoted() {
    const mine = read.filter(token => QUOTED.has(token.type)).map(({ at, type }) => ({ at, type })).sort((a, b) => a.at - b.at);
    const real = [...tokens.filter(({ type }) => type.label === 'string' || type.label === 'regexp').map(({ start, type }) => ({ at: start, type: type.label === 'string' ? 'string' : 'regex' })),
      ...nodes.filter(({ node }) => node.type === 'TemplateLiteral').map(({ node }) => ({ at: node.start, type: 'template' }))].sort((a, b) => a.at - b.at);
    const k = [...mine, null].findIndex((token, n) => token?.at !== real[n]?.at);
    // The one place both read wrongly alike: the parser too takes a variable named of, on the line behind a value, for the word of a loop.
    const loop = tokens.find(({ value, start }, n) => value === 'of' && tokens[n + 1]?.type.label === 'regexp' && nodes.some(({ node }) => node.type === 'Identifier' && node.start === start));
    if (!mine[k] && !real[k]) return loop ? [finding(loop.start, 'a variable named of stands before a slash, where neither the parser nor the hook graph can tell a division from a pattern', FIX.division)] : [];
    const at = Math.min(mine[k]?.at ?? Infinity, real[k]?.at ?? Infinity);
    const said = token => (token?.at !== at ? 'no text or pattern' : { regex: 'a pattern', string: 'a quoted text', template: 'a template' }[token.type]);
    const fix = comments.some(({ start, end }) => start <= at && at < end) ? FIX.comment : said(real[k]) === 'a pattern' ? FIX.pattern : FIX.division;
    return [finding(at, `the parser reads ${said(real[k])} here (${text.slice(at, at + 30).split(/[\r\n]/)[0]}), the hook graph reads ${said(mine[k])}`, fix)];
  }
  // A word, or a plain character of a text, written with an escape: the graph reads its letters as they stand.
  function escapes() {
    const written = nodes.filter(({ node, around: [, above] }) => (node.type === 'Literal' && typeof node.value === 'string') || (node.type === 'TemplateElement' && above.type !== 'TaggedTemplateExpression'))
      .filter(({ node }) => [...text.slice(node.start, node.end).matchAll(ESCAPE)].some(([, hex, point, unit, octal, other]) => (other === undefined ? PLAIN.test(String.fromCodePoint(parseInt(hex ?? point ?? unit ?? octal, octal ? 8 : 16)))
        : node.type === 'TemplateElement' && PLAIN.test(other) && !/[bfnrtv]/.test(other)))).map(({ node }) => node);
    return [...tokens.filter(({ type, start, end }) => ['name', 'privateId'].includes(type.label) && text.slice(start, end).includes('\\')), ...written]
      .map(node => finding(node.start, `${shown(node)} spells a plain character with an escape, which the hook graph does not read`, FIX.escape));
  }
  // Each literal load is one the graph follows, or one it flags.
  function loads() {
    const known = [...edges.loads, ...edges.data];
    const lines = nodes.map(({ node }) => node).filter(node => /^(?:Import|Export\w+)Declaration$/.test(node.type) && node.source);
    return [...lines, ...calls('require', 'import'), ...calls('resolve').filter(({ callee }) => callee.object?.name === 'require')].filter(node => {
      const spec = textOf(firstOf(node));
      if (spec === null || !(/^\.\.?(?:\/|$)/.test(spec) || path.isAbsolute(spec))) return false;
      const target = path.relative(reader.root, path.resolve(reader.root, path.dirname(rel), spec)).split(path.sep).join('/');
      return !known.some(file => file === target || SCRIPT_EXTENSIONS.some(ext => file === target + ext)) && !edges.unresolved.some(problem => problem.includes(`('${spec}') `));
    }).map(node => finding(node.start, unseen(node), calledName(node) === 'resolve' ? FIX.resolve : /^\.\.?$/.test(textOf(firstOf(node))) ? FIX.folder : FIX.line));
  }
  // Each load, fork and preload setting whose path is not a plain text is seen: with a path of its own put in that place, the
  // graph follows it.
  function workedOut() {
    const settings = nodes.filter(({ node, around: [parent] }) => (node.type === 'Property' && parent.type === 'ObjectExpression' && !node.shorthand && !node.method && PRELOAD.test(node.computed ? textOf(node.key) : node.key.name ?? node.key.value))
      || (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && PRELOAD.test(node.left.computed ? textOf(node.left.property) : node.left.property.name)))
      .map(({ node }) => ({ node, place: node.value ?? node.right, given: file => (/execArgv/.test(text.slice(node.start, (node.value ?? node.right).start)) ? ['--require', file] : `--require "${file}"`) }));
    const missed = [];
    for (let left = [...settings, ...calls('require', 'import', 'fork').map(node => ({ node, place: firstOf(node), given: file => file })).filter(({ node, place }) => place && (textOf(place) === null || calledName(node) === 'fork'))]; left.length;) {
      const [asked, inner] = [[], []];
      let [source, at] = ['', 0];
      for (const each of left.sort((a, b) => a.place.start - b.place.start)) {
        if (each.place.start < at) { inner.push(each); continue; }
        source += text.slice(at, each.place.start) + JSON.stringify(each.given(path.join(reader.root, `given-${asked.length}.cjs`).split(path.sep).join('/')));
        at = each.place.end;
        asked.push(each);
      }
      const { loads: found, spawned } = walk(source + text.slice(at), undefined, file => /^given-\d+\.cjs$/.test(file) || reader.isFile(file));
      missed.push(...asked.filter((_, n) => ![...found, ...spawned].includes(`given-${n}.cjs`)));
      left = inner;
    }
    const makers = calls('createRequire');
    if (makers.length > edges.unresolved.filter(problem => problem.startsWith('createRequire(')).length) missed.push(...makers.map(node => ({ node })));
    return missed.map(({ node }) => finding(node.start, unseen(node), /^(?:Property|Assign)/.test(node.type) ? FIX.setting : FIX.line));
  }
  // Each path from the script's own folder that names a data file is one the graph names.
  function dataFiles() {
    const known = dataPathsOf(reader, rel, text, read);
    return calls('join', 'resolve').filter(node => {
      if (!(node.callee.type === 'Identifier' || node.callee.object.name === 'path') || node.arguments[0]?.name !== '__dirname') return false;
      const parts = node.arguments.slice(1).map(textOf);
      if (parts.includes(null)) return false;
      const target = path.relative(reader.root, path.resolve(reader.root, path.dirname(rel), ...parts)).split(path.sep).join('/');
      return !SCRIPT_EXTENSIONS.includes(path.extname(target)) && reader.isFile(target) && !known.includes(target);
    }).map(node => finding(node.start, unseen(node), FIX.line));
  }
  // The graph's answer does not hang on how the script ends, or on a text that is spelt like a mark: with a semicolon behind the
  // last word, and with a space behind such a text, it gives the same.
  function letters() {
    const respelt = token => ((token.type === 'string' || token.type === 'template') && MARK.test(token.value) ? { ...token, value: token.value === '.' ? './' : `${token.value} ` } : token);
    const said = ({ loads: found, data, spawned, unresolved, unresolvedSpawns }) => JSON.stringify([found, data, spawned, unresolved.length, unresolvedSpawns.length]);
    const answer = words => said(walk(text, words));
    let last = said(edges);
    if (answer([...read, { type: 'punct', value: ';', at: text.length }]) !== last) return [finding(read.at(-1).at, `the hook graph does not see the last word of the script (${shown({ start: read.at(-1).at, end: text.length })})`, FIX.ending)];
    if (answer(read.map(respelt)) === last) return [];
    // Respelt one after the other, so a text that counts only together with another is named too.
    const words = [...read];
    return read.filter((token, k) => {
      words[k] = respelt(token);
      if (words[k] === token) return false;
      const before = last;
      last = answer(words);
      return last !== before;
    }).map(token => finding(token.at, `the hook graph takes the letters of ${text.slice(token.at, token.at + 20).split(/[\r\n]/)[0]} for a mark`, FIX.letters));
  }
  for (const check of [quoted, escapes, loads, workedOut, dataFiles, letters]) {
    const found = check();
    if (found.length) return found;
  }
  return [];
}

// Every script a hook reaches, by the graph itself, compared: { files, findings }.
function compareReached(reader) {
  const files = [...(ownerReach(reader)?.nodes.keys() ?? [])];
  if (!files.length) throw new Error('no script to compare: the hook graph reaches none');
  const texts = reader.readMany(files);
  return { files, findings: files.flatMap(rel => (typeof texts.get(rel) === 'string' ? differencesOf(reader, rel, texts.get(rel)) : [{ rel, line: 1, problem: 'the script cannot be read', fix: 'make it readable' }])) };
}

const worded = ({ rel, line, problem, fix }) => `${rel}:${line}: ${problem}; ${fix}`;

module.exports = { compareReached, differencesOf, worded };
