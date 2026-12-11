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
  'skills/codex-ssh-hostinger-coolify-setup-maintainer/SKILL.md',
  'skills/self-hosted-service-safety/SKILL.md',
  'skills/release-readiness-audit/templates/release-uat-checklist.template.md'
];
const CHECKLIST_TEMPLATE = 'skills/release-readiness-audit/templates/release-uat-checklist.template.md';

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

// PR 2013 G2 L4: the Coolify skill's approval step for production deploys names release UAT.
test('the Coolify skill asks approval for a production deploy only after release UAT', () => {
  const step = read('skills/codex-ssh-hostinger-coolify-setup-maintainer/SKILL.md').split('\n').find((line) => /^4\. Ask for explicit owner approval/.test(line));
  assert.ok(step, 'step 4 of the default workflow');
  assert.match(step, /production deploys \(only a revision that passed owner UAT on a test app, as \[release UAT\]\(\.\.\/external-operation-preflight\/references\/release-uat\.md\) says\)/);
});

// PR 2013 G2 L5: the one living release UAT list, which `agent_uat.checklist` names.
test('the release UAT checklist template has the three line kinds, the fields per line and the update rule', () => {
  const text = read(CHECKLIST_TEMPLATE);
  for (const kind of ['e2e', 'agent-eye', 'human-eye']) {
    assert.match(text, new RegExp('^- `' + kind + '`:', 'm'), `explains the ${kind} line kind`);
    assert.match(text, new RegExp('^\\| [A-Z]\\d+ \\| `' + kind + '` \\|', 'm'), `has an example ${kind} line`);
  }
  assert.match(text, /^\| ID \| Kind \| Feature \| Role \| Screen width \| Steps \| Expected result \|$/m);
  assert.match(text, /A PR that adds or changes a visible feature updates this list in the same PR/);
  assert.match(text, /Every UAT bug adds a line here and a red-first test/);
  assert.match(text, /never a hand-kept copy of the tests/);
  const plan = JSON.parse(read('skills/external-operation-preflight/templates/live-deploy-plan.example.json'));
  const named = plan.operation.release_uat.agent_uat.checklist;
  assert.ok(text.includes('`' + named + '`'), `the template says to copy it to ${named}, the path the live deploy example names`);
  assert.match(text, /^[\x09\x0a\x20-\x7e]*$/, 'plain ASCII');
});

test('release UAT step 5 and the readiness audit point to the checklist template', () => {
  const template = path.join(repoRoot, CHECKLIST_TEMPLATE);
  const step5 = read('skills/external-operation-preflight/references/release-uat.md').split('\n').find((line) => /^5\. \*\*Agent UAT:\*\*/.test(line));
  assert.ok(step5 && /\]\(\.\.\/\.\.\/release-readiness-audit\/templates\/release-uat-checklist\.template\.md\)/.test(step5), 'step 5 links the template');
  assert.ok(linkTargets('skills/external-operation-preflight/references/release-uat.md').includes(template));
  const skill = read('skills/release-readiness-audit/SKILL.md');
  assert.ok(linkTargets('skills/release-readiness-audit/SKILL.md').includes(template), 'the audit skill links the template');
  assert.match(skill, /release UAT checklist as its click-through list/);
  assert.match(skill, /offer to create one from \[the template\]/);
});
