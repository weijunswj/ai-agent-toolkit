'use strict';

// What a script can reach beyond the text and values it is given, read from its code, never by running it. The rule is what
// it may use, so a write, a program start or a network call is found by whatever name it goes: every name the script does
// not declare itself is one of JavaScript's own that touch nothing (PURE), every module it loads is named by the caller,
// and `fs` stands only in a direct call of a method the caller names. The failure this prevents: a check that listed the
// bad names let a write through `const { appendFileSync } = fs` and a program start through `process` pass.
//
// Not seen: what a function handed in from outside does, and a member name put together while the script runs.

const { PARSE_OPTIONS, codeParser } = require('../../scripts/toolkit-readers-first.cjs');

const PURE = new Set(['Array', 'Atomics', 'Boolean', 'Buffer', 'Date', 'Error', 'Infinity', 'Int32Array', 'JSON', 'Map', 'Math', 'Number', 'Object', 'RegExp', 'Set', 'SharedArrayBuffer', 'String', '__dirname', 'parseInt', 'performance', 'undefined']);
const PURE_MODULES = new Set(['node:crypto', 'node:path', 'node:util']);
// Names that lead from any value to code made of text, or that send a request: found wherever one is written whole, since a
// text that holds it can name a member as well.
const MEMBERS = new Set(['constructor', 'request']);

// The names a declaration's pattern gives.
function namesIn(pattern) {
  switch (pattern?.type) {
    case 'Identifier': return [pattern.name];
    case 'ObjectPattern': return pattern.properties.flatMap(property => namesIn(property.value ?? property.argument));
    case 'ArrayPattern': return pattern.elements.flatMap(namesIn);
    case 'AssignmentPattern': return namesIn(pattern.left);
    case 'RestElement': return namesIn(pattern.argument);
    default: return [];
  }
}

// Every node with the two around it, nearest first: { node, key, around }.
function nodesIn(node, key = '', around = [], found = []) {
  found.push({ node, key, around });
  const inside = [node, around[0]];
  for (const name of Object.keys(node)) {
    const value = node[name];
    if (typeof value !== 'object') continue;
    for (const child of Array.isArray(value) ? value : [value]) if (typeof child?.type === 'string') nodesIn(child, name, inside, found);
  }
  return found;
}
const isName = ({ node, key, around: [parent] }) => node.type === 'Identifier' && !(!parent.computed && ((parent.type === 'MemberExpression' && key === 'property') || (/^(?:Property|MethodDefinition|PropertyDefinition)$/.test(parent.type) && key === 'key' && !parent.shorthand)));
const memberName = ({ computed, property }) => (computed ? property.value : property.name);

// What `source` reaches beyond `loads` (the modules it may load, in its order) and `reads` (the fs methods it may call), as
// a list of plain sentences; empty where it keeps to them.
function beyond(source, { loads = [], reads = [] } = {}) {
  const { Parser, problem } = codeParser();
  if (problem) throw new Error(problem);
  const program = Parser.parse(source, PARSE_OPTIONS);
  const nodes = nodesIn(program);
  const found = program.body[0]?.directive === 'use strict' ? [] : ['is not in strict mode, where a plain function is given globalThis as this'];
  const loaded = [], files = new Set();
  const declared = new Set(nodes.flatMap(({ node }) => [
    ...(node.type === 'VariableDeclarator' || /Function|^Class(?:Declaration|Expression)$/.test(node.type) ? namesIn(node.id) : []),
    ...(node.params ?? []).flatMap(namesIn), ...(node.type === 'CatchClause' ? namesIn(node.param) : [])]));
  // A name of the script's own that is also a real one would hide it from the check below, unless it is a module it loads.
  const modules = new Set(nodes.filter(({ node, around }) => node.type === 'VariableDeclarator' && around[1].type === 'Program' && node.init?.callee?.name === 'require').map(({ node }) => node.id.name));
  for (const name of declared) if ((name in globalThis && !modules.has(name)) || ['require', 'module', 'exports', 'arguments'].includes(name)) found.push(`declares ${name}, which hides the real one`);
  for (const { node, key, around: [parent, above] } of nodes) {
    if (node.type !== 'CallExpression' || node.callee.name !== 'require') continue;
    const name = node.arguments[0]?.value;
    loaded.push(name);
    if (name !== 'node:fs') continue;
    if (key === 'init' && parent.id.type === 'Identifier' && above.kind === 'const') files.add(parent.id.name);
    else found.push('takes fs other than as one name');
  }
  if (loaded.join() !== loads.join()) found.push(`loads ${loaded.join(', ') || 'nothing'}`);
  for (const name of loaded) if (!PURE_MODULES.has(name) && name !== 'node:fs' && !/^\.\.?\/[\w./-]+\.cjs$/.test(name)) found.push(`loads ${name}, which is not held to text`);
  for (const entry of nodes) {
    const { node, key, around: [parent, above] } = entry;
    if (['ImportExpression', 'MetaProperty', 'WithStatement'].includes(node.type)) found.push(`has ${node.type}`);
    const written = node.type === 'TemplateElement' ? node.value.cooked : node.type === 'Literal' ? node.value : node.name;
    if (MEMBERS.has(written) && parent?.kind !== 'constructor') found.push(`names ${written}`);
    if (!isName(entry)) continue;
    const { name } = node;
    if (files.has(name)) {
      if (parent.type === 'VariableDeclarator' && key === 'id') continue;
      const method = parent.type === 'MemberExpression' && key === 'object' && above.type === 'CallExpression' && above.callee === parent && !parent.computed ? parent.property.name : null;
      if (!reads.includes(method)) found.push(`uses ${name} for ${method ?? 'something other than a direct call'}`);
      else if (method === 'openSync' && above.arguments[1]?.value !== 'r') found.push(`opens a file other than to read it`);
    } else if (name === 'require') {
      if (!(parent.type === 'CallExpression' && key === 'callee')) found.push('hands require on');
    } else if (name === 'module') {
      if (!(parent.type === 'MemberExpression' && key === 'object' && memberName(parent) === 'exports')) found.push('uses module for more than its exports');
    } else if (!declared.has(name) && !PURE.has(name)) found.push(`uses ${name}`);
  }
  return [...new Set(found)];
}

module.exports = { beyond, nodesIn };
