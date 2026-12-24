'use strict';

// Reads single sections of Codex's config.toml as text, for the few Toolkit settings setup looks at. No TOML parser:
// a value it does not know stays as it is written.

function findTomlSection(text, sectionPattern) {
  const lines = String(text || '').split(/\r?\n/);
  let matched = false;
  const body = [];
  for (const line of lines) {
    const section = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
    if (section) {
      if (matched) break;
      matched = sectionPattern.test(section[1].trim());
      continue;
    }
    if (matched) body.push(line);
  }
  return matched ? body.join('\n') : null;
}

function parseTomlStringValue(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) return '';
  const jsonString = raw.match(/^"((?:\\.|[^"\\])*)"\s*(?:#.*)?$/);
  if (jsonString) return JSON.parse(`"${jsonString[1]}"`);
  const literalString = raw.match(/^'([^']*)'\s*(?:#.*)?$/);
  if (literalString) return literalString[1];
  return raw.replace(/\s+#.*$/, '').trim();
}

function parseTomlSectionValues(sectionText) {
  const values = {};
  for (const line of String(sectionText || '').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*(.+?)\s*$/);
    if (!match) continue;
    values[match[1]] = parseTomlStringValue(match[2]);
  }
  return values;
}

// Codex's own hook approval records for the Toolkit plugin's hooks: one
// `[hooks.state."ai-agent-toolkit@ai-agent-toolkit-local:<hooks file>:<event>:<group>:<hook>"]` table
// each. `codex plugin remove` leaves them behind. Returns their keys and the text without them; a
// table runs from its header to the line before the next table header.
const TOOLKIT_HOOK_STATE_HEADER = /^\s*\[\s*hooks\.state\.(["'])(ai-agent-toolkit@ai-agent-toolkit-local:[^"'\]]*)\1\s*\]\s*(?:#.*)?$/;
function toolkitHookStateTables(configText) {
  const keys = [];
  const kept = [];
  let skipping = false;
  for (const line of String(configText || '').split(/(?<=\n)/)) {
    const header = /^\s*\[/.test(line);
    if (header) {
      const match = line.replace(/\r?\n$/, '').match(TOOLKIT_HOOK_STATE_HEADER);
      skipping = Boolean(match);
      if (match) { keys.push(match[2]); continue; }
    }
    if (!skipping) kept.push(line);
  }
  return { keys, text: kept.join('') };
}

module.exports = { findTomlSection, parseTomlSectionValues, toolkitHookStateTables };
