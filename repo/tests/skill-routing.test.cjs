'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const validator = require('../scripts/validate-toolkit.cjs');

// Every temp folder a test makes is removed after the file's tests, also when they fail.
const tempFolders = [];
test.after(() => { for (const dir of tempFolders) fs.rmSync(dir, { recursive: true, force: true }); });
function tempFolder(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempFolders.push(dir);
  return dir;
}

const repoRoot = path.resolve(__dirname, '..', '..');
const routingPartial = path.join(
  repoRoot,
  'repo',
  'contracts',
  'agent-rules',
  'toolkit-skill-routing.md'
);
const routingCasesPath = path.join(repoRoot, 'repo', 'tests', 'fixtures', 'skill-routing-cases.json');

test('T8 takeover appointment routes explicitly and a controller question remains excluded', () => {
  const corpus = JSON.parse(fs.readFileSync(routingCasesPath, 'utf8'));
  assert.deepEqual(corpus.controller_takeover_cases, [
    { id: 'controller-takeover-positive', kind: 'positive', prompt: 'You are taking over as controller for example-org/example-repo.', expected: ['controller-bootstrap'], excluded: [] },
    { id: 'controller-question-negative', kind: 'adversarial', prompt: 'What does a Toolkit controller do?', expected: [], excluded: ['controller-bootstrap'] },
  ]);
  const routing = fs.readFileSync(routingPartial, 'utf8');
  const row = routing.split('\n').find(line => line.startsWith('| `controller-bootstrap` |'));
  assert.ok(row.includes('you are taking over as controller for <repo>'));
  assert.ok(row.includes('questions about controllers'));
  assert.ok(row.includes('stack-registry-v3.json'));
  assert.doesNotMatch(row, /ARCHITECTURE|v2 registry/);
  assert.equal(corpus.invocation_modes['controller-bootstrap'], 'explicit');
});

test('design-source cases: a repo with a non-DESIGN.md spec routes to the design skill, and a narrow fix there does not', () => {
  const corpus = JSON.parse(fs.readFileSync(routingCasesPath, 'utf8'));
  assert.deepEqual(corpus.design_source_cases, [
    { id: 'design-source-brand-doc-positive', kind: 'positive', prompt: 'Restyle the settings page in this repository, which keeps its brand rules in docs/brand/voice-and-style.md and its colours in CSS variables.', expected: ['frontend-art-direction'], excluded: [] },
    { id: 'design-source-narrow-fix-adversarial', kind: 'adversarial', prompt: 'Fix one form validation bug on the settings page without changing its look; the repository keeps its brand rules in docs/brand/voice-and-style.md.', expected: [], excluded: ['frontend-art-direction'] },
  ]);
  for (const entry of corpus.design_source_cases) {
    assert.doesNotMatch(entry.prompt, /design\.md/i, `${entry.id} names a design spec other than DESIGN.md`);
    assert.equal(corpus.cases.some((other) => other.id === entry.id), false, `${entry.id} stays out of the seven-per-skill cases`);
  }
  assert.equal(corpus.invocation_modes['frontend-art-direction'], 'implicit');
});

test("a plain design-system ask routes to the design skill, alongside the app's own design-system type", () => {
  // A chat asking only for "a design system for a web map dashboard" went straight to the app's own
  // Design System type and never loaded the skill, whose description did not say "design system".
  const corpus = JSON.parse(fs.readFileSync(routingCasesPath, 'utf8'));
  assert.deepEqual(corpus.design_system_cases, [
    { id: 'design-system-plain-ask-positive', kind: 'positive', prompt: 'give me a design system for a web map dashboard', expected: ['frontend-art-direction'], excluded: [] },
  ]);
  assert.equal(corpus.cases.some((other) => other.id === 'design-system-plain-ask-positive'), false, 'stays out of the seven-per-skill cases');
  const routing = fs.readFileSync(routingPartial, 'utf8');
  const row = routing.split('\n').find(line => line.startsWith('| `frontend-art-direction` |'));
  assert.ok(row.includes("a plain design-system ask, alongside the app's own design-system type"), row);
  // Codex shows about the first 195 characters of a description: the design-system ask and the
  // app's own type must both sit inside that part.
  const skillText = readText(path.join(repoRoot, 'skills', 'frontend-art-direction', 'SKILL.md'));
  const shown = validator.parseFrontMatter(skillText).description.slice(0, 195);
  assert.match(shown, /design-system ask/);
  assert.match(shown, /alongside the app's own design-system type/);
});

function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function skillNames() {
  return fs.readdirSync(path.join(repoRoot, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(repoRoot, 'skills', name, 'SKILL.md')))
    .sort();
}

function duplicates(values) {
  const seen = new Set();
  const repeated = new Set();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated].sort();
}

function fixtureBoundaryViolations(boundary, product) {
  const clauses = boundary.toLowerCase().split(/[.;]/).map((clause) => clause.trim()).filter(Boolean);
  const fixtureClauses = clauses.filter((clause, index) => {
    if (/\bfixtures?\b/.test(clause)) return true;
    return index > 0 && /^(?:they|these|those)\b/.test(clause) && /\bfixtures?\b/.test(clauses[index - 1]);
  });
  const fixtureStatements = fixtureClauses
    .flatMap((clause) => clause.split(/\b(?:and|but)\b/))
    .map((statement) => statement.trim())
    .filter(Boolean);
  const violations = [];
  const isNegated = (clause) => /\b(?:cannot|must not|do not|not|never)\b/.test(clause);
  const fixtureEvidenceOnly = fixtureClauses.some((clause) =>
    /\btest-only\b/.test(clause) && /\bevidence\b/.test(clause)
  );
  const rejectsTemplateRequests = fixtureClauses.some((clause) =>
    isNegated(clause) &&
    /\b(?:satisfy|serve|provide|route)\b/.test(clause) &&
    /\breusable\b/.test(clause) &&
    /\bpublic\b/.test(clause) &&
    /\bworkflow[- ]template requests?\b/.test(clause)
  );
  const rejectsTemplateProductStatus = fixtureClauses.some((clause) =>
    isNegated(clause) &&
    /\bselectable\b/.test(clause) &&
    /\binstallable\b/.test(clause) &&
    /\btemplates?\b/.test(clause)
  );
  const positiveTemplateRoute = fixtureStatements.some((statement) =>
    !isNegated(statement) &&
    /\b(?:use|satisfy|serve|provide|route|select|install)\b/.test(statement) &&
    /\b(?:reusable|public)\b/.test(statement) &&
    /\b(?:json|workflow[- ]templates?|templates?)\b/.test(statement)
  );
  const positiveTemplateProductStatus = fixtureStatements.some((statement) =>
    !isNegated(statement) &&
    /\b(?:selectable|installable)\b/.test(statement) &&
    /\btemplates?\b/.test(statement)
  );

  if (!fixtureEvidenceOnly) violations.push(`${product}: fixtures must be explicit test-only evidence`);
  if (!rejectsTemplateRequests) violations.push(`${product}: fixtures must not satisfy reusable/public workflow-template requests`);
  if (!rejectsTemplateProductStatus) violations.push(`${product}: fixtures must not be selectable/installable templates`);
  if (positiveTemplateRoute) violations.push(`${product}: fixtures must not positively route reusable/public workflow-template or JSON requests`);
  if (positiveTemplateProductStatus) violations.push(`${product}: fixtures must not have selectable/installable template status`);
  return violations;
}

function isInsideRoot(rootRealPath, realPath) {
  const relative = path.relative(rootRealPath, realPath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function markdownFilesIn(relRoots, root = repoRoot) {
  const files = [];
  const visited = new Set();
  const rootPath = path.resolve(root);
  let rootRealPath;

  try {
    rootRealPath = fs.realpathSync(rootPath);
  } catch {
    return files;
  }

  function walk(fullPath) {
    let stat;
    try {
      stat = fs.lstatSync(fullPath);
    } catch {
      return;
    }

    if (stat.isSymbolicLink()) return;

    let realPath;
    try {
      realPath = fs.realpathSync(fullPath);
    } catch {
      return;
    }

    if (!isInsideRoot(rootRealPath, realPath)) return;
    if (visited.has(realPath)) return;
    visited.add(realPath);

    if (stat.isDirectory()) {
      let entries;
      try {
        entries = fs.readdirSync(fullPath);
      } catch {
        return;
      }
      for (const entry of entries) {
        walk(path.join(fullPath, entry));
      }
      return;
    }
    if (stat.isFile() && fullPath.endsWith('.md')) files.push(fullPath);
  }

  for (const relRoot of relRoots) {
    walk(path.resolve(rootPath, relRoot));
  }

  return files.sort();
}

function createSymlinkOrSkip(t, target, linkPath, type) {
  try {
    fs.rmSync(linkPath, { recursive: true, force: true });
    fs.symlinkSync(target, linkPath, type);
  } catch (error) {
    if (['EPERM', 'EINVAL', 'ENOTSUP', 'EACCES'].includes(error.code)) {
      t.skip(`symlink creation is not available in this environment: ${error.message}`);
      return false;
    }
    throw error;
  }
  return true;
}

test('toolkit skill routing covers current skill folders or documents omissions', () => {
  const routing = readText(routingPartial);
  const { routed, omitted } = validator.parseSkillRouting(routing);
  const omittedNames = omitted.map((entry) => entry.name);
  const current = skillNames();
  const currentSet = new Set(current);
  const omittedSet = new Set(omittedNames);

  assert.deepEqual(duplicates(routed), [], 'routing table should not list a skill twice');
  assert.deepEqual(duplicates(omittedNames), [], 'omitted skills should not list a skill twice');
  assert.deepEqual(
    routed.filter((name) => omittedSet.has(name)),
    [],
    'a skill should not be both routed and intentionally omitted'
  );

  for (const name of current) {
    assert.ok(
      routed.includes(name) || omittedNames.includes(name),
      `${name} exists under skills/ but is not routed or intentionally omitted`
    );
  }

  for (const name of routed) {
    assert.ok(currentSet.has(name), `${name} is routed but has no skills/${name}/SKILL.md`);
  }

  for (const { name, reason } of omitted) {
    assert.ok(currentSet.has(name), `${name} is intentionally omitted but has no skills/${name}/SKILL.md`);
    assert.ok(reason.length >= 12, `${name} omission needs a concrete reason`);
  }
});

test('canonical behavioural routing corpus admits implicit discovery without predecessor aliases', () => {
  const corpus = JSON.parse(readText(routingCasesPath));
  const creationBaseline = JSON.parse(readText(path.join(
    repoRoot,
    'repo',
    'docs',
    'skill-creation-center-baseline.json'
  )));
  const current = skillNames();
  const currentSet = new Set(current);
  const caseIds = corpus.cases.map((entry) => entry.id);
  const explicitProducts = [
    'codex-ssh-hostinger-coolify-setup-maintainer',
    'controller-bootstrap',
    'host-observability',
    'release-readiness-audit'
  ];

  assert.equal(corpus.schema_version, 2);
  assert.equal(corpus.implicit_discovery_authorizes_mutation, false);
  assert.deepEqual(corpus.portfolio, current);
  assert.deepEqual(Object.keys(corpus.invocation_modes).sort(), current);
  assert.deepEqual(duplicates(caseIds), [], 'routing case ids must be unique');
  assert.equal(corpus.cases.length, current.length * 7, 'routing corpus must contain seven cases for each product');

  for (const entry of corpus.cases) {
    assert.match(entry.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.match(entry.prompt, /\S.{20,}/);
    assert.ok(['positive', 'negative', 'adversarial', 'overlap'].includes(entry.kind));
    assert.ok(Array.isArray(entry.expected));
    assert.ok(Array.isArray(entry.excluded));
    assert.deepEqual(entry.expected.filter((id) => entry.excluded.includes(id)), []);
    for (const id of [...entry.expected, ...entry.excluded]) {
      assert.ok(currentSet.has(id), `${entry.id} references non-current product ${id}`);
    }
  }

  for (const product of current) {
    const positives = corpus.cases.filter(
      (entry) => entry.kind === 'positive' && entry.expected.includes(product)
    );
    const negatives = corpus.cases.filter(
      (entry) => ['negative', 'adversarial'].includes(entry.kind) && entry.excluded.includes(product)
    );
    const overlaps = corpus.cases.filter(
      (entry) => entry.kind === 'overlap' &&
        (entry.expected.includes(product) || entry.excluded.includes(product))
    );
    const review = creationBaseline.skill_creation_review[product];

    assert.ok(positives.length >= 3, `${product} needs at least three positive routing cases`);
    assert.ok(negatives.length >= 3, `${product} needs at least three near-neighbour negative cases`);
    assert.ok(overlaps.length >= 1, `${product} needs an overlap or companion-boundary case`);
    assert.equal(review.positive_routing_examples.length, 3, `${product} creation evidence positive count`);
    assert.equal(review.negative_routing_examples.length, 3, `${product} creation evidence negative count`);
    assert.match(review.overlap_boundary, /\S.{20,}/, `${product} creation evidence overlap boundary`);
    assert.equal(corpus.invocation_modes[product], review.invocation_mode);

    const openAiPath = path.join(repoRoot, 'skills', product, 'agents', 'openai.yaml');
    const openAi = readText(openAiPath);
    const packagedMode = /allow_implicit_invocation:\s*false/.test(openAi) ? 'explicit' : 'implicit';
    assert.equal(packagedMode, corpus.invocation_modes[product], `${product} packaged invocation mode`);

    if (corpus.invocation_modes[product] === 'implicit') {
      assert.ok(
        corpus.cases.some((entry) => entry.kind === 'adversarial' && entry.excluded.includes(product)),
        `${product} needs an adversarial exclusion case before implicit admission`
      );
    }
  }

  assert.deepEqual(
    Object.entries(corpus.invocation_modes)
      .filter(([, mode]) => mode === 'explicit')
      .map(([product]) => product)
      .sort(),
    explicitProducts
  );

  const shippingCases = Object.fromEntries(
    corpus.shipping_law_cases.map((entry) => [entry.id, entry.expected])
  );
  assert.deepEqual(shippingCases, {
    'auth-bypass': 'SHIP_BLOCKER',
    'broken-critical-flow': 'SHIP_BLOCKER',
    'cosmetic-spacing': 'POST_SHIP',
    'cross-tenant-access': 'SHIP_BLOCKER',
    'hypothetical-scaling': 'POST_SHIP',
    'material-data-loss': 'SHIP_BLOCKER',
    'optional-abstraction': 'POST_SHIP',
    'required-validation-failure': 'SHIP_BLOCKER'
  });
  const localFloor = corpus.shipping_floor_cases.find(
    (entry) => entry.id === 'local-nondeployable-task'
  );
  assert.deepEqual(localFloor.required, ['core_functionality', 'correctness', 'required_validation']);
  assert.deepEqual(localFloor.not_required, ['deployment', 'health', 'rollback']);

  const retiredIds = [
    'agent-skill-supply-chain-audit',
    'ai-coding-agent-rules',
    'context-preserving-ai-publisher',
    'github-governance-review-reconciler',
    'local-ai-stack-safety',
    'n8n-agent-rules',
    'n8n-local-setup',
    'n8n-workflow-helper-scripts',
    'n8n-workflow-templates',
    'project-completion-audit',
    'secure-cicd-installer',
    'ui-ux-secure-frontend-design',
    'windows-localhost-workflows'
  ];
  for (const retiredId of retiredIds) {
    assert.equal(JSON.stringify(corpus).includes(retiredId), false, `routing corpus must not resolve retired product ${retiredId}`);
  }
});

test('n8n creation evidence keeps test fixtures out of workflow-template routing', () => {
  const creationBaseline = JSON.parse(readText(path.join(
    repoRoot,
    'repo',
    'docs',
    'skill-creation-center-baseline.json'
  )));
  const products = ['n8n-safety-router', 'n8n-workflow-transport'];
  const violations = [];
  const boundaries = {};

  for (const product of products) {
    const boundary = creationBaseline.skill_creation_review[product].overlap_boundary;
    boundaries[product] = boundary;
    violations.push(...fixtureBoundaryViolations(boundary, product));
  }

  assert.deepEqual(violations, [], 'fixture routing evidence must preserve the accepted n8n product boundary');

  const adversarialReplays = [
    {
      product: 'n8n-safety-router',
      claim: 'Use test-only n8n workflow fixtures for reusable JSON.'
    },
    {
      product: 'n8n-workflow-transport',
      claim: 'Use test-only n8n workflow fixtures for public reusable JSON.'
    }
  ];
  const escapedReplays = adversarialReplays
    .filter(({ product, claim }) => fixtureBoundaryViolations(`${boundaries[product]} ${claim}`, product).length === 0)
    .map(({ product }) => product);

  assert.deepEqual(escapedReplays, [], 'fixture validator must reject prior positive reusable-JSON routes');
});

test('skill safety matrix covers current skill folders and safety boundaries', () => {
  const fullMatrix = readText(path.join(repoRoot, 'repo', 'docs', 'SKILL-SAFETY-MATRIX.md'));
  const matrix = fullMatrix.split('\n## Skill Safety Matrix\n')[1].split('\n## ')[0];
  const headerLine = matrix.split('\n').find((line) => line.startsWith('| Skill |'));
  const requiredColumns = [
    'Skill',
    'Primary Trigger',
    'Risk Class',
    'Local Writes',
    'Scripts Or Tools',
    'External Or Live Risk',
    'Approval Boundary',
    'Companion Skills',
    'Source/Provenance',
    'Notes And Boundaries'
  ];
  const rows = [...matrix.matchAll(/^\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|(.+)$/gm)]
    .map((match) => ({
      name: match[1],
      link: match[2],
      cells: match[0].split('|').slice(1, -1).map((cell) => cell.trim())
    }))
    .filter((row) => row.link.startsWith('../../skills/'));
  const rowNames = rows.map((row) => row.name).sort();
  const current = skillNames();

  assert.ok(headerLine, 'skill safety matrix should have a Markdown table');
  assert.deepEqual(
    headerLine.split('|').slice(1, -1).map((cell) => cell.trim()),
    requiredColumns,
    'skill safety matrix should keep the approved safety columns'
  );
  assert.deepEqual(duplicates(rowNames), [], 'skill safety matrix should not list a skill twice');
  assert.deepEqual(rowNames, current, 'skill safety matrix should cover every skills/*/SKILL.md folder exactly once');

  for (const row of rows) {
    assert.equal(row.link, `../../skills/${row.name}/`, `${row.name} should link to its skill folder`);
    assert.equal(row.cells.length, requiredColumns.length, `${row.name} row should fill every safety column`);
    for (const [index, cell] of row.cells.entries()) {
      assert.ok(cell, `${row.name} ${requiredColumns[index]} cell should not be empty`);
    }
    assert.match(row.cells[2], /^(Low|Medium|High)$/);
  }
});

test('README skill table covers current skill folders exactly once', () => {
  const readme = readText(path.join(repoRoot, 'README.md'));
  const skillsSection = readme.match(/^## Skills\s*$(?<body>[\s\S]*?)(?=^##\s+)/m)?.groups?.body || '';
  assert.ok(skillsSection, 'README should include a Skills section');

  const rows = [...skillsSection.matchAll(/^\|\s*\[([^\]]+)\]\(skills\/([^/)]+)\/\)\s*\|/gm)]
    .map((match) => ({ label: match[1], skill: match[2] }))
    .sort((a, b) => a.skill.localeCompare(b.skill));
  const rowSkills = rows.map((row) => row.skill);
  const current = skillNames();

  assert.deepEqual(duplicates(rowSkills), [], 'README skill table should not list a skill twice');
  assert.deepEqual(rowSkills, current, 'README skill table should cover every skills/*/SKILL.md folder exactly once');

  for (const row of rows) {
    assert.ok(row.label.trim().length >= 3, `${row.skill} README table label should be descriptive`);
  }
});

test('toolkit skill routing stays routing-only', () => {
  const routing = readText(routingPartial);

  assert.match(routing, /Use the skill name, description, and local files to decide whether a skill applies/);
  assert.doesNotMatch(routing, /Codex Install And Discovery/);
  assert.doesNotMatch(routing, /Repo-level Codex skill/);
  assert.doesNotMatch(routing, /User-level Codex skill/);
  assert.doesNotMatch(routing, /Admin-level Codex skill/);
  assert.doesNotMatch(routing, /`~\/\.codex\/config\.toml`/);
  assert.doesNotMatch(routing, /`\/skills`/);
  assert.doesNotMatch(routing, /`\$skill-name`/);
});

test('markdown docs use markdown numbered steps instead of HTML or compressed step lists', () => {
  const files = markdownFilesIn(['README.md', 'repo', 'skills']);

  for (const file of files) {
    const relPath = path.relative(repoRoot, file).replace(/\\/g, '/');
    const text = readText(file);
    if (/<\/?(?:ol|li)>/i.test(text)) {
      assert.fail(`${relPath} should use markdown numbered lists instead of HTML lists`);
    }
    if (/;\s*choose any one/i.test(text)) {
      assert.fail(`${relPath} should split multi-step guidance instead of compressing it with semicolons`);
    }
  }
});

test('markdown file walker skips symlinks and stays inside the selected root', (t) => {
  const fixtureRoot = tempFolder('toolkit-md-walk-root-');
  const externalRoot = tempFolder('toolkit-md-walk-external-');

  fs.writeFileSync(path.join(fixtureRoot, 'safe.md'), '# Safe\n', 'utf8');
  fs.writeFileSync(path.join(externalRoot, 'secret.md'), '# External secret marker\n', 'utf8');

  if (!createSymlinkOrSkip(t, externalRoot, path.join(fixtureRoot, 'external-link'), process.platform === 'win32' ? 'junction' : 'dir')) return;
  if (!createSymlinkOrSkip(t, fixtureRoot, path.join(fixtureRoot, 'loop-link'), process.platform === 'win32' ? 'junction' : 'dir')) return;

  const files = markdownFilesIn(['.'], fixtureRoot)
    .map((file) => path.relative(fixtureRoot, file).replace(/\\/g, '/'));

  assert.ok(files.includes('safe.md'), 'safe markdown file should be discovered');
  assert.equal(files.includes('external-link/secret.md'), false, 'symlinked external markdown should be skipped');
  assert.equal(files.includes('loop-link/safe.md'), false, 'symlink loop should be skipped');
});

test('skill product review documents published-surface readability rules', () => {
  const source = readText(path.join(repoRoot, 'skills', 'skill-product-review', 'SKILL.md'));
  const generated = readText(path.join(repoRoot, 'skills', 'skill-product-review', 'SKILL.md'));

  for (const text of [source, generated]) {
    assert.match(text, /Sequential instructions must use Markdown numbered steps: `1\.`, `2\.`, `3\.`/);
    assert.match(text, /Non-sequential options must use bullets or compact tables/);
    assert.match(text, /Prefer tables for user-facing choices or comparisons when they make alternatives easier to scan/);
    assert.match(text, /\*\*Choose any one supported install location:\*\*/);
    assert.match(text, /Compact bullets or numbered steps may stay inside table cells when the cell remains readable/);
    assert.match(text, /Do not force a table apart solely because a cell contains a short list/);
    assert.match(text, /Move content below the table only when a cell becomes too long, hard to scan, or mixes unrelated procedures/);
    assert.match(text, /Avoid semicolon chains for setup instructions/);
    assert.match(text, /Beginner-facing docs should say what to do, where to do it, and what not to do/);
  }
});

test('human setup docs cover platform-specific skill and rule setup fairly', () => {
  const howToUse = readText(path.join(repoRoot, 'repo', 'docs', 'HOW-TO-USE.md'));
  const readme = readText(path.join(repoRoot, 'README.md'));
  const aiRulesReadme = readText(path.join(repoRoot, 'skills', 'repository-agent-rules', 'README.md'));
  const howToUseInstallSection = howToUse.split('\n## Install Toolkit Skills\n')[1].split('\n## Documentation Links\n')[0];

  for (const heading of ['Codex Setup', 'Claude Code Setup', 'OpenCode Setup', 'Antigravity 2 Setup']) {
    assert.match(howToUse, new RegExp(`^## ${heading}$`, 'm'), heading);
  }

  for (const heading of ['Codex', 'Claude Code', 'OpenCode', 'Antigravity 2']) {
    assert.match(howToUse, new RegExp(`^### ${heading}$`, 'm'), heading);
  }

  // Windows is the only supported computer OS: no POSIX setup commands or $HOME skill paths.
  assert.doesNotMatch(howToUse, /POSIX|\$HOME|\/etc\/codex/);
  assert.doesNotMatch(readme, /POSIX|\$HOME|\/etc\/codex/);

  assert.match(howToUse, /### Native Toolkit Setup/);
  assert.match(howToUse, /For normal human setup, keep the journey short/);
  assert.match(howToUse, /In Codex or Claude Code, open the repo and say `setup toolkit`, `refresh toolkit`, or plain `refresh`/);
  assert.match(howToUse, /manually approve the startup hook when Codex prompts/);
  assert.match(howToUse, /The agent runs the managed script by its resolved full path, `node "<home folder>\/\.ai-agent-toolkit\/source\/ai-agent-toolkit\/repo\/scripts\/setup-toolkit\.cjs" --execute --profile auto-main`, with the real home folder written in forward slashes and no environment variables/);
  assert.match(howToUse, /Claude Code appends `--host claude-code`/);
  assert.match(howToUse, /active repo only as bootstrap\/fallback|active repo.*bootstrap\/fallback/i);
  assert.match(howToUse, /Keep native plugin installs host-local: Codex must not install\/update Claude Code, and Claude Code must not install\/update Codex/);
  assert.match(howToUse, /\.codex-plugin\/plugin\.json/);
  assert.match(howToUse, /\.claude-plugin\/plugin\.json/);
  assert.match(howToUse, /Codex does not install or update Claude Code/);
  assert.match(howToUse, /Claude Code does not install or update Codex/);
  assert.match(howToUse, /OpenCode is not a Toolkit bridge target; copy skill folders by hand as described below. Antigravity receives portable skills through an explicit copy only/);
  assert.doesNotMatch(howToUse, /--enable-target|--disable-target|--install-opencode-project-plugin/);
  assert.doesNotMatch(howToUse, /Antigravity 2 are opt-in local bridge targets/);
  assert.match(howToUse, /Manual installation means copying a Toolkit-owned `skills\/<skill-name>\/` folder into one supported location/);
  assert.doesNotMatch(howToUseInstallSection, /\[Official n8n Skills\]/);
  assert.doesNotMatch(howToUseInstallSection, /setup n8n plugin/i);
  assert.doesNotMatch(howToUseInstallSection, /using-n8n-skills|n8n_live/);
  assert.doesNotMatch(howToUseInstallSection, /codex plugin marketplace add n8n-io\/skills/);
  assert.doesNotMatch(howToUseInstallSection, /node repo\/scripts\/repair-codex-plugin-windows-hooks\.cjs --plugin-root/);
  assert.match(howToUse, /Copy whole skill folders, not just `SKILL\.md`/);
  assert.match(howToUse, /Keep `README\.md`, `references\/`, `templates\/`, `agents\/`, and other supporting files beside `SKILL\.md` when present/);
  assert.match(howToUse, /Do not paste secrets, tokens, `.env` values, or credentials into repo files/);
  assert.match(howToUse, /### Manual Skill Folder Locations/);
  assert.match(howToUse, /\| Platform \| Manual Toolkit-owned skill folder locations \| Active instruction files \|/);
  assert.match(howToUse, /\| Codex \| `<repo>\\\.agents\\skills\\<skill-name>\\`<br>`%USERPROFILE%\\\.agents\\skills\\<skill-name>\\` \| `AGENTS\.md` \|/);
  assert.match(howToUse, /\| Claude Code \| `<repo>\\\.claude\\skills\\<skill-name>\\`<br>`%USERPROFILE%\\\.claude\\skills\\<skill-name>\\` \| `AGENTS\.md`, or the repository's own `CLAUDE\.md` \|/);
  assert.match(howToUse, /\| OpenCode \| `<repo>\\\.opencode\\skills\\<skill-name>\\`[^\n]*\| `AGENTS\.md` \|/);
  assert.match(howToUse, /\| Antigravity 2 \| `<workspace>\\\.agents\\skills\\<skill-name>\\` \(portable copy only; no native plugin\) \| `AGENTS\.md` \|/);
  assert.doesNotMatch(howToUse, /bootstrap file into|Antigravity 2 bootstrap|00-agent-toolkit-bootstrap/, 'no install route puts an Antigravity bootstrap into a repository');
  assert.match(howToUse, /\*\*Choose any one supported Codex skill-folder location:\*\*/);
  assert.match(howToUse, /\*\*Choose any one supported Claude Code skill-folder location:\*\*/);
  assert.match(howToUse, /\*\*Choose any one supported OpenCode skill-folder location:\*\*/);
  assert.match(howToUse, /Choose \*\*ANY ONE\*\* supported install location per platform/);
  assert.match(howToUse, /Use the whole `skills\/<skill-name>\/` folder as the install unit/);
  assert.doesNotMatch(howToUse, /\.gemini\\config\\plugins/);
  assert.match(howToUse, /--copy-antigravity-skills --antigravity-project-root <absolute-path>/);
  assert.match(howToUse, /\| Scope \| Skill folder location \|/);
  assert.match(howToUse, /\| Repo-level \| `<repo>\\\.agents\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /\| User-level \| `%USERPROFILE%\\\.agents\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /`~\/\.codex\/config\.toml` is for Codex configuration/);
  assert.match(howToUse, /\| Project-level \| `<repo>\\\.claude\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /\| User-level \| `%USERPROFILE%\\\.claude\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /Use `CLAUDE\.md`, `CLAUDE\.local\.md`, or `\.claude\/rules\/`/);
  assert.match(howToUse, /\| Project OpenCode config \| `<repo>\\\.opencode\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /\| User OpenCode config \| `%USERPROFILE%\\\.config\\opencode\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /\| Project Claude-compatible \| `<repo>\\\.claude\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /\| User Claude-compatible \| `%USERPROFILE%\\\.claude\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /\| Project agent-compatible \| `<repo>\\\.agents\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /\| User agent-compatible \| `%USERPROFILE%\\\.agents\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.match(howToUse, /Use `AGENTS\.md`, `AGENTS\.override\.md`, or the configured OpenCode rules file/);
  assert.match(howToUse, /\| Workspace portable copy \| `<workspace>\\\.agents\\skills\\<skill-name>\\SKILL\.md` \|/);
  assert.doesNotMatch(howToUse, /\.gemini\/antigravity\/skills\/<skill-name>\/SKILL\.md/);
  assert.doesNotMatch(howToUse, /<workspace-root>\/\.agent\/skills\/<skill-name>\/SKILL\.md/);
  assert.match(howToUse, /Antigravity 2 reads `AGENTS\.md` itself, so Toolkit installs no `GEMINI\.md` shim/);
  assert.match(howToUse, /After the owner merges the enabled governance decision on origin's default branch, the installed Toolkit gives every session there the governed rules/);
  assert.doesNotMatch(howToUse, /repo-local\/(?:AGENTS\.managed|antigravity-bootstrap)\.template\.md/, 'no install route copies the governed rules or bootstrap into a repository');

  // The README is the short front page; it links out for the detail above.
  assert.match(readme, /Open the folder in Codex or Claude Code and say `setup toolkit`/);
  assert.match(readme, /`%USERPROFILE%\\\.ai-agent-toolkit\\source\\ai-agent-toolkit`/);
  assert.match(readme, /\[where each app looks\]\(repo\/docs\/HOW-TO-USE\.md#manual-skill-folder-locations\)/);
  assert.match(readme, /Copy the whole folder, not just `SKILL\.md`/);
  assert.match(readme, /\(skills\/n8n-safety-router\/\)/);
  assert.doesNotMatch(readme, /codex plugin marketplace add n8n-io\/skills/);
  assert.doesNotMatch(readme, /node repo\/scripts\/repair-codex-plugin-windows-hooks\.cjs --plugin-root/);
  assert.doesNotMatch(readme, /\[`(?:AGENTS|CLAUDE|GEMINI)\.template\.md`\]\(skills\/repository-agent-rules\/(?:AGENTS|CLAUDE|GEMINI)\.template\.md\)/);

  assert.match(aiRulesReadme, /\| Template \| Target \| When \|/);
  // Toolkit writes no CLAUDE.md, so no shim template is listed or installed.
  assert.doesNotMatch(aiRulesReadme, /CLAUDE\.shim\.template/);
  assert.match(aiRulesReadme, /No governed block, Antigravity bootstrap or `CLAUDE\.md` shim template exists/);
  // The governed block and Antigravity bootstrap are never installed into a repository any more.
  assert.doesNotMatch(aiRulesReadme, /\| \[repo-local\/(?:AGENTS\.managed|antigravity-bootstrap)\.template\.md\]/);
  assert.match(aiRulesReadme, /\| Codex \| `<repo>\\\.agents\\skills\\<skill>\\`/);
  assert.match(aiRulesReadme, /\| Antigravity \| `<workspace>\\\.agents\\skills\\<skill>\\` \(portable skills copy only; no native plugin\) \|/);
  assert.doesNotMatch(aiRulesReadme, /GEMINI\.shim/);

  const installDocs = [howToUse, readme].join('\n');
  assert.doesNotMatch(installDocs, /\.claude-plugin\/marketplace\.json/);
  assert.doesNotMatch(installDocs, /(?:codex|claude) plugin package template/i);
  assert.doesNotMatch(installDocs, /Minimal Codex plugin manifest/i);
  assert.doesNotMatch(installDocs, /Minimal Claude Code plugin manifest/i);
  assert.doesNotMatch(
    installDocs,
    /^(?!.*\b(?:do not|don't|not)\b).*copy only\s+`?SKILL\.md`?/gim,
    'install docs must not tell users to copy only SKILL.md'
  );
});

test('root docs link n8n environment setup without marketplace-only plugin install', () => {
  const rootDocs = [
    'README.md',
    'repo/docs/HOW-TO-USE.md'
  ];

  for (const relPath of rootDocs) {
    const text = readText(path.join(repoRoot, relPath));
    assert.match(text, /n8n Environment Setup|skills\/n8n-environment-setup/i, relPath);
    assert.doesNotMatch(text, /codex plugin marketplace add n8n-io\/skills/, relPath);
    assert.doesNotMatch(text, /repair-codex-plugin-windows-hooks\.cjs --plugin-root/, relPath);
  }
});

test('packaging table follows the skill classes and keeps Toolkit-own skills out of the portable copy', () => {
  const { INTERNAL_SKILLS } = require('../scripts/toolkit-antigravity-project-skills.cjs');
  const matrix = readText(path.join(repoRoot, 'repo', 'docs', 'SKILL-SAFETY-MATRIX.md'));
  const section = matrix.split('\n## Packaging\n')[1].split('\n## ')[0];
  assert.match(section, /^\| Skill \| Class \| Claude Code plugin \| Codex plugin \| Antigravity copy \|$/m);
  const rows = [...section.matchAll(/^\|\s*\[[^\]]+\]\(\.\.\/\.\.\/skills\/([^/)]+)\/\)\s*\|\s*(portable|toolkit)\s*\|\s*Yes\s*\|\s*Yes\s*\|\s*(Yes|No)\s*\|$/gm)]
    .map((match) => ({ name: match[1], cls: match[2], antigravity: match[3] }));
  assert.deepEqual(rows.map((row) => row.name).sort(), skillNames());
  assert.deepEqual(rows.filter((row) => row.cls === 'toolkit').map((row) => row.name).sort(), [...INTERNAL_SKILLS].sort());
  const contract = JSON.parse(readText(path.join(repoRoot, 'repo', 'contracts', 'skill-publication.json')));
  for (const row of rows) assert.equal(row.cls, contract.skills[row.name].class, row.name);
  for (const row of rows) assert.equal(row.antigravity, row.cls === 'portable' ? 'Yes' : 'No', row.name);
});

test('every skill description keeps its trigger phrases where Codex shows them', () => {
  // Codex desktop lists each skill with only about the first 200 characters of its description (a
  // 13 November session cut every long one at 202 to 206). A quoted phrase or command past that point
  // is never seen there, so `remove toolkit` once read as "computer, repository or governance?".
  const SHOWN = 195;
  // Every command on Toolkit's printed command list and every typed phrase it matches (such as
  // `refresh governance`, which Toolkit's own messages tell the user to say), quoted or not, as the
  // user types it (lower case, so prose such as "the Toolkit setup script" is no command).
  const { COMMANDS, PHRASES } = require('../scripts/toolkit-commands.cjs');
  const commands = [...new Set([...COMMANDS.flatMap(command => command.type), ...PHRASES])]
    .map(phrase => new RegExp(`(?<![\\w-])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`));
  const problems = (name, text) => {
    // The description as hosts show it, without the YAML quotes some descriptions need; a block
    // scalar (`description: >` or `|`) is its indented lines, which the one-line reader leaves out.
    let description = validator.parseFrontMatter(text)?.description;
    if (/^[>|][+-]?\d*$/.test(description || '')) {
      const block = text.replace(/\r\n/g, '\n').match(/^description:[^\n]*\n((?:[ \t]+[^\n]*(?:\n|$))+)/m);
      description = block ? block[1].split('\n').map(line => line.trim()).filter(Boolean).join(' ') : '';
    }
    if (!description) return [`${name} has no description`];
    const found = [];
    if (description.length > 1024) found.push(`${name} description ${description.length} characters`);
    const ends = [...description.matchAll(/"[^"]*"|`[^`]*`/g)].map(match => ({ text: match[0], end: match.index + match[0].length }));
    for (const command of commands) {
      const match = command.exec(description);
      if (match) ends.push({ text: match[0], end: match.index + match[0].length });
    }
    for (const { text: phrase, end } of ends) if (end > SHOWN) found.push(`${name}: ${phrase} ends at ${end}, past ${SHOWN}`);
    return found;
  };
  const skill = description => `---\nname: example\ndescription: ${description}\n---\n\n# Example\n`;
  const filler = 'Use for example work that needs a long plain description so the trigger falls late. '.repeat(3);
  assert.notDeepEqual(problems('block-scalar', skill(`>\n  ${filler}\n  Also for \`toolkit env\`.`)), [], 'a block-scalar description is checked, not read as ">"');
  assert.notDeepEqual(problems('unquoted', skill(`${filler}Also for toolkit env.`)), [], 'an unquoted Toolkit command past the shown part is caught');
  assert.deepEqual(problems('prose', skill(`\`toolkit env\` and keys. ${filler}Route only Toolkit setup requests here.`)), [], 'prose naming Toolkit is no command');
  const skillsRoot = path.join(repoRoot, 'skills');
  for (const name of fs.readdirSync(skillsRoot)) {
    const file = path.join(skillsRoot, name, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    assert.deepEqual(problems(name, fs.readFileSync(file, 'utf8')), [], name);
  }
});
