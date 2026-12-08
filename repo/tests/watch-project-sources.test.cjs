'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const watchScript = path.join(repoRoot, 'repo', 'scripts', 'watch-project-sources.cjs');

// SAFE-UPDATES states each third-party source's allowlist as "For `<repo>`, ... allowlist is:" followed by bullets.
function documentedAllowlists() {
  const text = fs.readFileSync(path.join(repoRoot, 'repo', 'docs', 'SAFE-UPDATES.md'), 'utf8').replace(/\r\n/g, '\n');
  const lists = {};
  for (const match of text.matchAll(/^For `([^`]+)`,[^\n]*allowlist is:\n\n((?:- `[^`]+`\n)+)/gm)) {
    lists[match[1]] = [...match[2].matchAll(/^- `([^`]+)`$/gm)].map(item => item[1]);
  }
  return lists;
}

test('the source-watch plan lists the allowlist SAFE-UPDATES documents for each source', () => {
  const run = spawnSync(process.execPath, [watchScript, '--json'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const plan = JSON.parse(run.stdout);
  const documented = Object.entries(documentedAllowlists());
  assert.ok(documented.length >= 3, 'expected SAFE-UPDATES to document the third-party allowlists');
  for (const [source, paths] of documented) {
    const entry = plan.active_update_candidates.find(candidate => candidate.source_repo === source);
    assert.ok(entry, `the plan has no entry for ${source}`);
    assert.deepEqual([...entry.allowlist].sort(), [...paths].sort(), `allowlist for ${source}`);
  }
});
