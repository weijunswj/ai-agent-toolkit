'use strict';

// Toolkit's scripts stay plain ASCII: a character outside it (a byte-order mark, a curly quote, a dash)
// is written as an escape such as \uFEFF. The failure it prevents: a fix that pastes a literal
// invisible character into a script, which an editor, a copy or a line-ending change can drop or alter
// without anyone seeing it (it happened twice in one month, each time to a byte-order mark in a regex).
//
// KNOWN lists the scripts that already held such characters when this check came in, with how many.
// It only shrinks: a count may not grow, and a script that drops some lowers or removes its entry.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPTS = 'repo/scripts';
const KNOWN = Object.freeze({
  'repo/scripts/check-controller-enforcement-map.cjs': 1,
  'repo/scripts/setup-toolkit-core.cjs': 1,
  'repo/scripts/sync-agent-instruction-shims.cjs': 1,
  'repo/scripts/sync-controller-pages.cjs': 1,
  'repo/scripts/sync-repo-doc-contract.cjs': 1,
  'repo/scripts/toolkit-auto-merge-eligible.cjs': 1,
  'repo/scripts/toolkit-claude-plugin-registry.cjs': 1,
  'repo/scripts/toolkit-claude-subagent-depth.cjs': 1,
  'repo/scripts/toolkit-claude-user-settings.cjs': 4,
  'repo/scripts/toolkit-cleanup.cjs': 1,
  'repo/scripts/toolkit-codex-install-state.cjs': 1,
  'repo/scripts/toolkit-controller-check.cjs': 1,
  'repo/scripts/toolkit-env-feeders.cjs': 1,
  'repo/scripts/toolkit-env.cjs': 1,
  'repo/scripts/toolkit-governance-bank.cjs': 4,
  'repo/scripts/toolkit-governance-gate.cjs': 8,
  'repo/scripts/toolkit-governance-state.cjs': 5,
  'repo/scripts/toolkit-governance-summary.cjs': 2,
  'repo/scripts/toolkit-governance.cjs': 3,
  'repo/scripts/toolkit-install-health.cjs': 1,
  'repo/scripts/toolkit-keep-this.cjs': 1,
  'repo/scripts/toolkit-managed-block.cjs': 1,
  'repo/scripts/toolkit-merge-hold.cjs': 23,
  'repo/scripts/toolkit-merge-train-regen.cjs': 1,
  'repo/scripts/toolkit-merge-train.cjs': 1,
  'repo/scripts/toolkit-owed-check-hook.cjs': 2,
  'repo/scripts/toolkit-permissions-apply.cjs': 5,
  'repo/scripts/toolkit-permissions-review.cjs': 15,
  'repo/scripts/toolkit-permissions.cjs': 1,
  'repo/scripts/toolkit-programme-sweep-gate.cjs': 4,
  'repo/scripts/toolkit-projects-run-missed.cjs': 1,
  'repo/scripts/toolkit-projects-skill-card.cjs': 1,
  'repo/scripts/toolkit-projects-stuck.cjs': 1,
  'repo/scripts/toolkit-projects-tasks.cjs': 1,
  'repo/scripts/toolkit-release-identity.cjs': 1,
  'repo/scripts/toolkit-remove-parts.cjs': 1,
  'repo/scripts/toolkit-repo-catchup.cjs': 1,
});

// Each character outside printable ASCII, tab, line feed and carriage return: { line, code }.
function outsideAscii(text) {
  const found = [];
  let line = 1;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (code === 10) line += 1;
    else if (code > 0x7e || (code < 0x20 && code !== 9 && code !== 13)) found.push({ line, code });
  }
  return found;
}

const hex = code => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;

function scriptFiles(dir = path.join(ROOT, SCRIPTS)) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return scriptFiles(full);
    return entry.isFile() ? [path.relative(ROOT, full).split(path.sep).join('/')] : [];
  });
}

test('the reader counts every character outside plain ASCII, and nothing else', () => {
  assert.deepEqual(outsideAscii('a\tb\r\nc d~'), []);
  assert.deepEqual(outsideAscii('\uFEFFx').map(item => [item.line, hex(item.code)]), [[1, 'U+FEFF']]);
  assert.deepEqual(outsideAscii('ok\n\u2014\n\u0001\u007f').map(item => [item.line, hex(item.code)]), [[2, 'U+2014'], [3, 'U+0001'], [3, 'U+007F']]);
  // A character beyond the basic plane counts once, not once per half.
  assert.equal(outsideAscii('\u{1F535}').length, 1);
});

test('scripts hold no new character outside plain ASCII', () => {
  const problems = [];
  for (const file of scriptFiles()) {
    const found = outsideAscii(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    const allowed = KNOWN[file] || 0;
    if (found.length > allowed) {
      const where = found.slice(0, 5).map(item => `line ${item.line} ${hex(item.code)}`).join(', ');
      problems.push(`${file}: ${found.length} character(s) outside plain ASCII, ${allowed} allowed (${where}); write each as an escape such as \\uFEFF`);
    }
  }
  assert.deepEqual(problems, []);
});

test('the list of older scripts with such characters only shrinks', () => {
  const problems = [];
  for (const [file, allowed] of Object.entries(KNOWN)) {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) { problems.push(`${file} is gone: remove its entry`); continue; }
    const count = outsideAscii(fs.readFileSync(full, 'utf8')).length;
    if (count < allowed) problems.push(`${file} now has ${count}: lower its entry to ${count}${count ? '' : ' (remove it)'}`);
  }
  assert.deepEqual(problems, []);
});
