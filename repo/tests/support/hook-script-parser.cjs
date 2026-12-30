'use strict';

// Whether the hook load graph (toolkit-hook-graph.cjs) reads a script as a real parser does. The graph finds loads with a small
// reader of its own that knows only part of the language, so a form it misreads could hide a load. Here acorn reads the same
// script, and each place where the two disagree is a finding: { rel, line, problem, fix }. Every script the graph reaches is
// compared. That finds the forms below, not every form: what is known to stay unseen is listed in the hook design playbook
// (repo/docs/agent-playbooks/hook-design.md, "Not covered").

const path = require('node:path');
const { SCRIPT_EXTENSIONS, dataPathsOf, edgesOf, ownerReach, tokenize } = require('../../scripts/toolkit-hook-graph.cjs');
const { nodesIn } = require('./module-reach.cjs');
const { UnreadScript, lineAt, parseScript } = require('./pinned-parser.cjs');

const FIX = Object.freeze({
  pattern: 'put the pattern in a name of its own on the line before (const PATTERN = /.../;) and use that name here; if the slash divides, give what stands before it a name of its own',
  division: 'put what stands before the slash in a name of its own on the line before (const whole = ...;) and divide that name',
  comment: 'write the comment with //',
  escape: 'write it without the escape',
  line: 'write it on a line of its own that ends with a semicolon, and end the line before it with one too',
  bare: 'call it by its name alone, without ?. or brackets around it (cp.fork(file);), on a line of its own that ends with a semicolon, and end the line before it with one too',
  setting: 'set it with = on the object it belongs to (options.execArgv = ...;), on a line of its own that ends with a semicolon, and end the line before it with one too',
  folder: 'name the file itself (./index.js)',
  resolve: 'name the file with path.join(__dirname, ...) in its place',
  ending: 'end the last line with a semicolon',
  whole: 'write the whole name of the file, with its ending',
  script: 'give that file the ending .cjs, .js or .mjs',
  worker: 'give the module a name of its own on the line before (const threads = ...;) and start it with new threads.Worker(...)',
  value: 'call it by its name where it starts the file (cp.fork(file); or new threads.Worker(file);), behind an if where a condition picks it',
  maker: 'call createRequire by that name where it is used (createRequire(__filename))',
  letters: 'end the line before it with a semicolon, or give it a name of its own',
});
const QUOTED = new Set(['string', 'template', 'regex']);
const ESCAPE = /\\(?:x([\da-fA-F]{2})|u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|([0-7]{1,3})|([^]))/g;
// A character of a word or a path, which nobody needs to escape.
const PLAIN = /^[\w.\/:@-]$/;
// A text spelt like a mark that the graph looks for beside a start.
const MARK = /^(?:\.(?:\.\.)?|\?\.|[^\w\s.\/\\-]{1,4})$/;

const textOf = node => (node?.type === 'Literal' && typeof node.value === 'string' ? node.value
  : node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null);
const PRELOAD = /^(?:execArgv|[Nn][Oo][Dd][Ee]_[Oo][Pp][Tt][Ii][Oo][Nn][Ss])$/;
const MAKER = 'createRequire';
// The endings of a loaded file that Node does not run as a script.
const NO_SCRIPT = ['.json', '.node'];
// The name of a key or a member, where it is written out. A private one (#execArgv) is none: only its own class reads it.
const keyName = ({ computed, key, property = key }) => (computed ? textOf(property) : property.type === 'PrivateIdentifier' ? null : property.name ?? property.value);
// The word a call is written with: `import`, a name, or the last member (`module.require`); `x.import(...)` is none, and a computed
// name (`module['require']`) the graph flags as a value, but not behind `new`. A private name counts: it can hold the real one.
const calledName = ({ type, callee }) => {
  if (!callee) return 'import';
  const name = callee.type === 'Identifier' ? callee.name : callee.property?.type === 'PrivateIdentifier' ? callee.property.name
    : callee.type === 'MemberExpression' && (!callee.computed || type === 'NewExpression') ? keyName(callee) : null;
  return name === 'import' ? null : name;
};

// The script as acorn reads it: { nodes, tokens, comments }, or { error } where it cannot.
function parsed(rel, text) {
  try { const { tree, tokens, comments } = parseScript(rel, text); return { nodes: nodesIn(tree), tokens, comments }; }
  catch (error) { if (error instanceof UnreadScript) return { error }; throw error; }
}

// Where acorn and the graph disagree about one script. Only the first kind of difference is told, as a list: a misread slash
// makes everything behind it differ too.
function differencesOf(reader, rel, text) {
  const { nodes, tokens, comments, error } = parsed(rel, text);
  const finding = (at, problem, fix) => ({ rel, line: lineAt(text, at), problem, fix });
  if (error) return [finding(error.at, error.problem, error.fix)];
  const read = tokenize(text);
  const walk = (source, words, isFile = file => reader.isFile(file)) => edgesOf({ root: reader.root, isFile }, rel, source, words);
  const edges = walk(text, read);
  const called = nodes.filter(({ node }) => node.type === 'CallExpression' || node.type === 'ImportExpression').map(({ node }) => ({ node, name: calledName(node) }));
  const calls = (...names) => called.filter(({ name }) => names.includes(name)).map(({ node }) => node);
  const firstOf = node => node.source ?? node.arguments[0];
  const unseen = node => `the hook graph does not see ${shown(node)}, which Node runs`;
  const shown = node => text.slice(node.start, Math.min(node.end, node.start + 60));
  // The graph knows a call by the bracket right behind its name, so one behind `?.`, or with its name in brackets, stays unseen
  // on a line of its own too.
  const plainer = ({ optional, callee }) => (callee && (optional || callee.optional || tokens.find(({ start }) => start >= callee.end).type.label === ')') ? FIX.bare : FIX.line);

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
    }).map(node => finding(node.start, unseen(node), calledName(node) === 'resolve' ? FIX.resolve : /^\.\.?$/.test(textOf(firstOf(node))) ? FIX.folder : plainer(node)));
  }
  // Each load, fork, Worker and preload setting whose path is not a plain text is seen: with a path of its own put in that place, the
  // graph follows it.
  function workedOut() {
    const settings = nodes.map(({ node, around: [parent] }) => ({ node, name: (node.type === 'Property' && parent.type === 'ObjectExpression' && !node.method) || (node.type === 'PropertyDefinition' && node.value) ? keyName(node)
      : node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' ? keyName(node.left) : null })).filter(({ name }) => PRELOAD.test(name))
      .map(({ node, name }) => ({ node, place: node.value ?? node.right, given: file => `${node.shorthand ? `${name}: ` : ''}${JSON.stringify(name === 'execArgv' ? ['--require', file] : `--require "${file}"`)}` }));
    const workers = nodes.map(({ node }) => node).filter(node => node.type === 'NewExpression' && calledName(node) === 'Worker');
    const missed = [];
    for (let left = [...settings, ...[...calls('require', 'import', 'fork'), ...workers].map(node => ({ node, place: firstOf(node), given: JSON.stringify })).filter(({ node, place }) => place && (textOf(place) === null || ['fork', 'Worker'].includes(calledName(node))))]; left.length;) {
      const [asked, inner] = [[], []];
      let [source, at] = ['', 0];
      for (const each of left.sort((a, b) => a.place.start - b.place.start)) {
        if (each.place.start < at) { inner.push(each); continue; }
        source += text.slice(at, each.place.start) + each.given(path.join(reader.root, `given-${asked.length}.cjs`).split(path.sep).join('/'));
        at = each.place.end;
        asked.push(each);
      }
      const { loads: found, spawned } = walk(source + text.slice(at), undefined, file => /^given-\d+\.cjs$/.test(file) || reader.isFile(file));
      missed.push(...asked.filter((_, n) => ![...found, ...spawned].includes(`given-${n}.cjs`)));
      left = inner;
    }
    const made = calls(MAKER);
    if (made.length > edges.unresolved.filter(problem => problem.startsWith(`${MAKER}(`)).length) missed.push(...made.map(node => ({ node })));
    return missed.map(({ node }) => finding(node.start, unseen(node), /^(?:Property|Assign)/.test(node.type) ? FIX.setting : node.type === 'NewExpression' ? FIX.worker : plainer(node)));
  }
  // fork or Worker as a value: the graph takes a name between commas, or before a colon or a brace, for one that a key or a pattern
  // gives. With || 0 behind each branch of a condition and each later argument or item of a list, it finds no more of them.
  function values() {
    const places = new Map();
    for (const { node, key, around: [parent] } of nodes) {
      const place = /^(?:consequent|alternate)$/.test(key) ? parent.type === 'ConditionalExpression' : (key === 'arguments' || (key === 'elements' && parent.type === 'ArrayExpression')) && parent[key][0] !== node;
      if (place) places.set(node.end, parent);
    }
    const usedIn = ({ unresolvedSpawns }) => unresolvedSpawns.filter(problem => /^(?:fork|Worker) used as a value/.test(problem)).length;
    const known = usedIn(edges);
    const spelt = ends => [0, ...ends].map((at, n) => text.slice(at, ends[n])).join(' || 0');
    // Halved until the one place is left.
    const more = ends => {
      if (!ends.length || usedIn(walk(spelt(ends))) <= known) return [];
      const half = ends.length >> 1;
      const found = half ? [...more(ends.slice(0, half)), ...more(ends.slice(half))] : [];
      return found.length ? found : [ends[0]];
    };
    return more([...places.keys()].sort((a, b) => a - b)).map(at => finding(places.get(at).start, `the hook graph does not see that ${shown(places.get(at))} hands on fork or Worker`, FIX.value));
  }
  // A private name behind `new`, which the graph reads only without what stands before it: it finds no more starts then. Any
  // other call or name gives the same answer both ways, so none is asked: each takes a walk.
  function privates() {
    const startsIn = ({ spawned, unresolvedSpawns }) => spawned.length + unresolvedSpawns.length;
    return nodes.filter(({ node: { type, callee, arguments: given } }) => type === 'NewExpression' && callee.property?.type === 'PrivateIdentifier' && given.length)
      .filter(({ node: { callee } }) => startsIn(walk(text.slice(0, callee.start) + callee.property.name + text.slice(callee.end))) > startsIn(edges)).map(({ node }) => finding(node.start, unseen(node), FIX.worker));
  }
  // createRequire is called by that name, or bound to it: held under another name or handed on, what it makes loads files that the
  // graph does not see. Every other place that writes the name counts, also a quoted key.
  function makers() {
    const KEYS = ['property', 'key', 'imported', 'local'];
    return nodes.filter(({ node, key, around: [parent, above] }) => {
      if ((node.type === 'Identifier' ? node.name : KEYS.includes(key) ? textOf(node) : null) !== MAKER || key === 'callee') return false;
      if (key === 'property') return parent.computed || !((above.type === 'CallExpression' && above.callee === parent) || (above.type === 'VariableDeclarator' && above.id.name === MAKER));
      if (key === 'imported') return parent.local.name !== MAKER;
      if (key === 'local') return parent.type === 'ExportSpecifier';
      if (key === 'key') return above.type === 'ObjectPattern' && (parent.value.left ?? parent.value).name !== MAKER;
      if (key === 'value') return above.type !== 'ObjectPattern';
      // A place that only gives the name to something.
      return !(['id', 'params', 'exported'].includes(key) || (key === 'left' && !/^(?:Binary|Logical)/.test(parent.type)) || /^(?:ArrayPattern|RestElement|CatchClause|LabeledStatement|BreakStatement|ContinueStatement)$/.test(parent.type));
    }).map(({ around: [parent] }) => finding(parent.start, `the hook graph does not follow what ${shown(parent)} gives, which makes loads`, FIX.maker));
  }
  // Each file is loaded by its whole name, as Node looks for a missing ending in another order than the graph, and has an ending
  // that the graph knows for a script where Node runs it as one.
  function endings() {
    const [asked, guessed] = [new Set(), []];
    walk(text, read, file => {
      const there = reader.isFile(file);
      const stem = file.slice(0, -path.extname(file).length);
      if (there && SCRIPT_EXTENSIONS.includes(path.extname(file)) && asked.has(stem)) guessed.push([stem, `the hook graph takes ${file} for ${stem}, where Node may find another file`, FIX.whole]);
      asked.add(file);
      return there;
    });
    const unread = edges.data.filter(file => !NO_SCRIPT.includes(path.extname(file))).map(file => [file, `the hook graph does not read ${file}, which Node runs as a script`, FIX.script]);
    return [...guessed, ...unread].map(([file, problem, fix]) => finding(nodes.find(({ node }) => path.basename(textOf(node) ?? '') === path.basename(file))?.node.start ?? 0, problem, fix));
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
    }).map(node => finding(node.start, unseen(node), plainer(node)));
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
  for (const check of [quoted, escapes, loads, endings, makers, workedOut, values, privates, dataFiles, letters]) {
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
