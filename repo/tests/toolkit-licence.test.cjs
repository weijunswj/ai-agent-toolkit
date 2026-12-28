'use strict';

// What a reader of the repository or of either plugin is told about the licence: one text, word for word,
// and the same licence name wherever a package file names one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const LICENCE = 'PolyForm-Noncommercial-1.0.0';
// SHA-256 of PolyForm-Noncommercial-1.0.0.md in polyformproject/polyform-licenses at a2316cf.
const UPSTREAM_SHA256 = 'c0ea4a896d2c8c394b29f9427589996db826cd501c512279ff0ed3ef48fabbe5';
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('LICENSE.md is one notice line, then the published licence text unchanged', () => {
  const [notice, blank, ...rest] = read('LICENSE.md').split('\n');
  assert.equal(notice, 'Required Notice: Copyright (c) 2026 weijunswj (https://github.com/weijunswj/ai-agent-toolkit)');
  assert.equal(blank, '');
  assert.equal(crypto.createHash('sha256').update(rest.join('\n')).digest('hex'), UPSTREAM_SHA256);
});

test('every package file names that licence', () => {
  for (const rel of ['package.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json',
    'repo/contracts/toolkit-local-bridge/claude-plugin/plugin.json', 'repo/contracts/toolkit-local-bridge/codex-plugin/plugin.json']) {
    assert.equal(JSON.parse(read(rel)).license, LICENCE, rel);
  }
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].license, LICENCE);
});
