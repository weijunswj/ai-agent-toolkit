'use strict';

// Which CI jobs only wait for other jobs or runs (for ci-checkup.cjs, which calls no such job slow).

const path = require('node:path');

// The commands of a shell text, each a list of its words, those of a $(...) included; null when the text holds what
// this reader does not follow (backticks, a here-document, a subshell, a function, an array, an open quote).
function shellReads(text) {
  const commands = [];
  let at = 0;
  // Past the end of the ${...} or $((...)) that starts here; false when it may run a command inside.
  const pass = (close) => {
    const end = text.indexOf(close, at);
    const inside = end < 0 ? '$(' : text.slice(at, end).replace(/^\$\(\(/, '');
    at = end + close.length;
    return !/\$\(|[`'";\n]/.test(inside);
  };
  const dollar = () => {
    if (text.startsWith('$((', at)) return pass('))');
    if (text.startsWith('${', at)) return pass('}');
    if (text[at + 1] === "'") return false;
    if (text[at + 1] !== '(') { at += 1; return true; }
    at += 2;
    return read(')');
  };
  function read(closer) {
    let words = [];
    let word = null;
    let testing = false; // inside [[ ... ]], where && and < are part of the test
    const endWord = () => {
      if (word === null) return;
      if (word === '[[' && words.every((one) => LEADING.test(one))) testing = true;
      if (word === ']]') testing = false;
      words.push(word);
      word = null;
    };
    const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };
    while (at < text.length) {
      const ch = text[at];
      if (testing && word === ']]' && /[\s;&|)]/.test(ch)) endWord();
      if (ch === closer && !testing) { endCommand(); at += 1; return true; }
      if (ch === '`') return false;
      if (ch === '\\') { if (!/^\r?\n/.test(text.slice(at + 1, at + 3))) word = `${word || ''}${text[at + 1] || ''}`; at += text.startsWith('\r\n', at + 1) ? 3 : 2; continue; }
      if (ch === "'") {
        const close = text.indexOf("'", at + 1);
        if (close < 0) return false;
        word = (word || '') + text.slice(at + 1, close);
        at = close + 1;
        continue;
      }
      if (ch === '"') {
        word = word || '';
        for (at += 1; text[at] !== '"';) {
          if (at >= text.length || text[at] === '`') return false;
          if (text[at] === '$') { word += '$'; if (!dollar()) return false; continue; }
          if (text[at] === '\\') at += 1;
          word += text[at] || '';
          at += 1;
        }
        at += 1;
        continue;
      }
      if (ch === '$') { word = `${word || ''}$`; if (!dollar()) return false; continue; }
      if (ch === '#' && word === null) { while (at < text.length && text[at] !== '\n') at += 1; continue; }
      if (ch === ' ' || ch === '\t' || ch === '\r') { endWord(); at += 1; continue; }
      if (testing && ch !== '\n') { word = (word || '') + ch; at += 1; continue; }
      if (text.startsWith('((', at) && !words.length && word === null) { if (!pass('))')) return false; words.push(':'); continue; }
      if (ch === '(' || ch === ')') return false;
      if (ch === '<' || ch === '>') {
        const mark = /^(?:<(?![<(])|>(?!\())[>&|]?/.exec(text.slice(at, at + 3));
        if (!mark) return false;
        endWord();
        at += mark[0].length;
        continue;
      }
      if (ch === '\n' || ch === ';' || ch === '&' || ch === '|') { endCommand(); at += 1; continue; }
      word = (word || '') + ch;
      at += 1;
    }
    endCommand();
    return closer === undefined;
  }
  return read() ? commands : null;
}

// Words of the shell that start no work of their own.
const WAIT_WORDS = new Set([':', '[', '[[', 'break', 'continue', 'cut', 'date', 'echo', 'exit', 'export', 'false', 'for', 'grep', 'head', 'jq', 'local', 'printf', 'return', 'set', 'shift', 'sleep', 'tail', 'test', 'tr', 'true', 'wc']);
const LEADING = /^(?:if|then|else|elif|fi|while|until|do|done|!|[A-Za-z_]\w*\+?=.*)$/s;
const SCRIPT_SHELL = /^(?:ba|da)?sh$/;
const SCRIPT_NODE = /^node(?:js)?$/;
const READS_RUNS = /\bactions\/(?:runs|workflows)\b|\bcheck-(?:runs|suites)\b/;
// Node's own modules that a wait may load. Any other module, a file of the repository included, or a module named
// any other way, makes the script no wait; so does any word of NODE_WORKS, which start or build code.
const NODE_MODULES = '(?:node:)?(?:assert|buffer|console|events|fs|https?|os|path|process|querystring|timers|url|util)(?:/promises)?';
const NODE_LOADS = new RegExp(`\\brequire\\(\\s*(['"])${NODE_MODULES}\\1\\s*\\)|^import\\b[^'"\\n]{0,200}(['"])${NODE_MODULES}\\2|\\brequire\\.main\\b|\\bimport\\.meta\\b`, 'gm');
const NODE_WORKS = /\b(?:require|import|child_process|worker_threads|cluster|execa|eval|Function|vm|getBuiltinModule|createRequire|dlopen|WebAssembly|npm|npx|make)\b/;
const WAIT_ACTION = /(?:^|[/_-])wait[_-](?:on|for)[_-]/i;
const SETUP_ACTION = /^actions\/(?:checkout|setup-[a-z]+|cache)@/;

// Whether a job does nothing but wait, so its time is theirs and shards cannot shorten it.
// Default-deny: every command must be one a wait needs (WAIT_WORDS, a read of GitHub, or a script that is itself only a wait),
// and the job must both read other runs and pause. Anything else, or anything that cannot be read, leaves the job a
// job like any other, so a slow one still shows.
// `files` are the tracked paths, `read` gives the text of one, `runners` match the test programs, and `norm` and
// `unquote` are the check-up's own readers of a path and a YAML value.
class JobWaits {
  constructor({ files, read, runners, norm, unquote }) { Object.assign(this, { files, read, runners, norm, unquote }); }

  onlyWaits(job) {
    if (job.uses || !job.steps.length) return false;
    let waits = false;
    for (const step of job.steps) {
      if (step.uses) {
        const uses = this.unquote(step.uses);
        if (WAIT_ACTION.test(uses.split('@')[0])) waits = true;
        else if (!SETUP_ACTION.test(uses)) return false;
      }
      if (!step.run) continue;
      if (!/^(?:ba)?sh$/.test(this.unquote(step.shell || job.shell || 'bash'))) return false;
      const found = this.#shell(step.run, step['working-directory'] ? this.norm(this.unquote(step['working-directory'])) : job.dir);
      if (!found) return false;
      if (found.reads && found.pauses) waits = true;
    }
    return waits;
  }

  // What a shell text waits with, { reads, pauses }, when every command in it is one a wait needs; else null. A script
  // of the repository counts when it is a shell text of that kind or a node script that #node reads.
  #shell(text, dir, depth = 0) {
    const commands = shellReads(text);
    if (!commands || depth > 3) return null;
    const found = { reads: false, pauses: false };
    for (const whole of commands) {
      const words = whole.slice(whole.findIndex((word) => !LEADING.test(word)));
      if (whole.every((word) => LEADING.test(word))) continue;
      const [first, second] = words;
      const line = words.join(' ');
      if (first === 'curl' && READS_RUNS.test(line)) { found.reads = true; continue; }
      if (first === 'gh' && /^(?:api|pr|run|workflow)$/.test(second || '')) {
        if (/^gh (?:run|pr checks)\b/.test(line) || READS_RUNS.test(line)) found.reads = true;
        if (/^gh run watch\b/.test(line) || words.includes('--watch')) found.pauses = true;
        continue;
      }
      if (WAIT_WORDS.has(first)) { if (first === 'sleep') found.pauses = true; continue; }
      const shell = SCRIPT_SHELL.test(first);
      const script = this.norm(path.posix.join(dir, (shell || SCRIPT_NODE.test(first) ? second : first) || ''));
      if (!this.files.has(script)) return null;
      const source = this.read(script) || '';
      const inner = /\.(?:sh|bash)$/.test(script) && !SCRIPT_NODE.test(first) ? this.#shell(source, dir, depth + 1)
        : /\.[cm]?js$/.test(script) && SCRIPT_NODE.test(first) ? this.#node(source) : null;
      if (!inner) return null;
      found.reads = found.reads || inner.reads;
      found.pauses = found.pauses || inner.pauses;
    }
    return found;
  }

  #node(text) {
    if (NODE_WORKS.test(text.replace(NODE_LOADS, '')) || Object.values(this.runners).some((re) => re.test(text))) return null;
    return READS_RUNS.test(text) && /\bsetTimeout\b/.test(text) ? { reads: true, pauses: true } : null;
  }
}

module.exports = Object.freeze({ JobWaits });
