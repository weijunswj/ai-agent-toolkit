'use strict';

// Every live deploy runs on a test app and passes owner UAT there first. The rule lives once, in
// external-operation-preflight's release UAT page and its checker. Each deploy guide points to that
// page instead of restating it, and none still makes the test app optional.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const releaseUat = path.join(repoRoot, 'skills', 'external-operation-preflight', 'references', 'release-uat.md');

const GUIDES = [
  'skills/secure-ci-cd/SKILL.md',
  'skills/secure-ci-cd/templates/cicd/secure-cicd-prompt.md',
  'skills/codex-ssh-hostinger-coolify-setup-maintainer/checklists/deploy-checklist.md',
  'skills/codex-ssh-hostinger-coolify-setup-maintainer/templates/rollback-plan.template.md',
  'skills/codex-ssh-hostinger-coolify-setup-maintainer/references/hostinger-coolify-production-guide.md',
  'skills/self-hosted-service-safety/SKILL.md'
];

function read(rel) {
  return fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');
}

// Markdown link targets in a file, resolved from that file's folder.
function linkTargets(rel) {
  return [...read(rel).matchAll(/\]\(([^)\s]+)\)/g)].map((match) => path.resolve(path.dirname(path.join(repoRoot, rel)), match[1].split('#')[0]));
}

for (const rel of GUIDES) {
  test(`${rel}: links the release UAT page, and the link resolves`, () => {
    assert.ok(fs.existsSync(releaseUat));
    assert.ok(linkTargets(rel).includes(releaseUat), `${rel} must link references/release-uat.md`);
  });

  test(`${rel}: points to the rule instead of restating it`, () => {
    const text = read(rel);
    // The release UAT page's verb list and its closed access and data lists stay on that page.
    for (const word of ['platform_auth', 'ip_allowlist', 'private_network', 'schema_only', 'live_copy', 'last_live', 'uat_waiver']) {
      assert.ok(!text.includes(word), `${rel} restates ${word}`);
    }
    assert.doesNotMatch(text, /`deploy`, `promote`, `release`/, `${rel} restates the verb list`);
  });
}

test('the secure CI/CD prompt no longer makes the test app optional', () => {
  const prompt = read('skills/secure-ci-cd/templates/cicd/secure-cicd-prompt.md');
  assert.doesNotMatch(prompt, /staging[^\n]*where (?:possible|practical)/i);
  assert.match(prompt, /production job runs only after owner UAT passed on the test app at the same revision/);
  assert.match(prompt, /Require approval before production deploy, given after owner UAT passed at the revision going live/);
});

test('the generic rules say how the owner gets the test app link', () => {
  assert.match(read('skills/external-operation-preflight/references/release-uat.md'),
    /\*\*Owner UAT:\*\* read the test app's address back from the provider and send the owner one message/);
  assert.match(read('skills/secure-ci-cd/templates/cicd/secure-cicd-prompt.md'),
    /The owner gets the test app's link from the agent, read back from the provider and sent to the owner directly/);
  assert.match(read('skills/secure-ci-cd/SKILL.md'), /which also says how the owner gets the test app's link/);
});

test('the Coolify deploy checklist puts the test app step before the deploy', () => {
  const lines = read('skills/codex-ssh-hostinger-coolify-setup-maintainer/checklists/deploy-checklist.md').split('\n');
  const step = lines.findIndex((line) => /owner UAT passed there/.test(line) && /release-uat\.md/.test(line));
  const deploy = lines.findIndex((line) => /Deploy after approval/.test(line));
  assert.ok(step >= 0 && deploy > step, 'the release UAT step comes before "Deploy after approval"');
});
