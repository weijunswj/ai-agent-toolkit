'use strict';

// The one reading of the Toolkit-governed rules, and what is said when it gives none: for the governance gate, the hooks
// that give a chat its rules through it, and `toolkit governance status`. The gate loads this file where it needs the
// rules, never as it starts, so damage to it costs a chat the rules, which the gate then says, and never the whole check.
// The line for a gate that cannot load at all is toolkit-governance-unavailable.cjs, which nothing here is part of.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CONTRACTS = path.resolve(__dirname, '..', 'contracts');
const RULES_FILE = path.join(CONTRACTS, 'agent-rules', 'toolkit-governed-rules.md');
const VERSION_FILE = path.join(CONTRACTS, 'toolkit-local-bridge', 'version.json');
// The errors that say there is no such file. Any other, such as Windows' refusal while another program holds the file,
// says nothing about what is in it.
const NO_FILE = ['ENOENT', 'ENOTDIR', 'EISDIR'];
const HOLD = 'hold programme records, gate admission and finality';

// The governed rules in `file` (this copy's by default): { text } with plain line ends, or { wrong }. 'damaged' is known:
// no such file, an empty one, or one with a zero byte in it, as a power cut leaves in place of all of a file or its end
// (the rules are plain text, so a good file never has one). 'not opened' says no more than that. A file cut short with
// nothing in place of the rest reads as whole: only its text could tell, and a check of that could refuse a good file.
function readRules(file = RULES_FILE) {
  let text;
  try { text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim(); } catch (error) { return { wrong: NO_FILE.includes(error.code) ? 'damaged' : 'not opened' }; }
  return text && !text.includes('\0') ? { text } : { wrong: 'damaged' };
}

// This copy's rules to give a chat, as one read: { version, key, text }, or null when there are none to give.
function rulesCopy() {
  const { text } = readRules();
  if (!text) return null;
  const { version } = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
  const key = `${version}:${crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12)}`;
  return { version, key, text: `Toolkit-governed rules (Toolkit ${version}; these replace any TOOLKIT-GOVERNED-RULES block in AGENTS.md):\n\n${text}` };
}

// What a chat that is owed the rules and did not get them does. It is sent to the file only where the file reads whole
// now. `fault` is false where nothing is broken: no room in the message, or an update still writing Toolkit's files.
function stepWithoutRules(fault = true) {
  const { wrong } = readRules();
  if (!wrong) return `Read ${RULES_FILE} now and follow it.${fault ? ` If you cannot read it either, ${HOLD}. Run \`setup toolkit\` to repair the plugin.` : ''}`;
  if (wrong === 'not opened') return `Their file could not be opened just now, as when another program is using it. Until you have them, ${HOLD}; \`toolkit governance status\` tries again and names the file once it can be read.`;
  if (!fault) return `Their file is not whole yet. Until you have them, ${HOLD}; the next message tries again.`;
  return `Run \`setup toolkit\` to repair the plugin (their file is missing, empty or damaged); until then ${HOLD}.`;
}

// The line of `toolkit governance status` on the rules in `file`: { line, wrong }, `wrong` as readRules gives it.
function statusLine(file) {
  const { wrong } = readRules(file);
  if (!wrong) return { line: `Governed rules: ${file}. Toolkit's hooks give them to each new chat, at its start or with its first message; where no hook ran, read this file.` };
  if (wrong === 'not opened') return { wrong, line: `Governed rules: the governed rules file of this Toolkit copy could not be opened just now, as when another program is using it. Try again in a moment, and ${HOLD} until it can be read. If it stays so, run \`setup toolkit\`.` };
  return { wrong, line: `Governed rules: the governed rules file of this Toolkit copy cannot be read (it is missing, empty or damaged). Run \`setup toolkit\` to repair the plugin; until then ${HOLD}.` };
}

module.exports = Object.freeze({ RULES_FILE, readRules, rulesCopy, statusLine, stepWithoutRules });
