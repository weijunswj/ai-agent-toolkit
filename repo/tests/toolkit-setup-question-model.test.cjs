'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../scripts/setup-toolkit-core.cjs');
const setupQuestionDocs = require('../scripts/generate-setup-question-docs.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const expectedCodexRows = [
  ['update-source', 'Update source'],
  ['update-reports', 'Update reports'],
  ['report-retention', 'Report retention'],
  ['codex-instruction-limit', "Raise Codex's instruction limit"],
  ['codex-helper-capacity', 'Codex helper capacity'],
  ['codex-toolkit-maintenance', 'Codex Toolkit maintenance'],
  ['codex-toolkit-plugin', 'Keep Toolkit available in Codex?'],
  ['antigravity-skills', "Copy Toolkit's skills into Antigravity?"],
  // A report-only row closes its section as an unnumbered status line.
  ['codex-toolkit-hooks', 'Toolkit hooks in Codex'],
];
// The rows that take an answer; the Codex hooks row only reports.
const answerable = (rows) => rows.filter((row) => !row.report_only);

function assertGeneratedDocumentationEqual(actual, expected) {
  assert.equal(
    setupQuestionDocs.normalizeTextForComparison(actual),
    setupQuestionDocs.normalizeTextForComparison(expected),
  );
}

function allRows() {
  return core.setupQuestionDocumentationSpecs();
}

for (const host of ['codex', 'claude-code']) {
  test(`${host}: the bank has no task merge row; the switch lives in each repository's governance`, () => {
    const rows = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', host]), core.documentationFixtureState());
    assert.equal(rows.some(row => /task-auto-merge|merge finished task/i.test(`${row.id} ${row.title}`)), false);
    assert.throws(() => core.parseArgs(['--task-auto-merge=after-gates']), /Unknown|Unsupported/i);
  });
}

function managedState(overrides = {}) {
  const standardPath = path.resolve(path.parse(repoRoot).root, 'toolkit-fixture', 'tk013-standard-source');
  const customPath = path.resolve(path.parse(repoRoot).root, 'toolkit-fixture', 'tk013-custom-source');
  return {
    currentPath: customPath,
    selectedPath: customPath,
    defaultPath: standardPath,
    exists: true,
    git: true,
    dirty: false,
    branch: core.DEFAULT_REPO_BRANCH,
    remote: core.DEFAULT_REPO_REMOTE,
    ...overrides,
  };
}

function stateWithManaged(managed) {
  return {
    managed,
    audit: { repo_auto_update: {}, targets: {} },
    runtime: { runtime: 'unknown' },
    delegation: { status: 'unsupported', helper_count: null },
    nativePlugin: { status: 'unknown' },
  };
}

function updateSourceRow(managed, argv = ['--plan', '--host', 'codex']) {
  const args = core.parseArgs(argv);
  return core.setupQuestionSpecs(args, stateWithManaged(managed)).find((row) => row.id === 'update-source');
}

function injectedState() {
  const current = stateWithManaged(managedState());
  current.audit.update_report_enabled = true;
  current.audit.update_report_retention_days = 7;
  current.audit.codex_plugin_auto_refresh_enabled = false;
  return current;
}

async function runInjectedTTY(responses, configure = () => {}) {
  const args = core.parseArgs(['--execute', '--host', 'codex']);
  const current = injectedState();
  configure({ args, current });
  const prompts = [];
  let bank = '';
  const answers = [...responses];
  const result = await core.answerSetupQuestionBank(args, current, {
    isTTY: true,
    write(text) { bank += text; return true; },
    createReadlineInterface() {
      return {
        async question(prompt) {
          prompts.push(prompt);
          if (!answers.length) throw new Error(`TTY fixture exhausted at prompt: ${prompt}`);
          return answers.shift();
        },
        close() {},
      };
    },
  });
  return { args, current, prompts, bank, result, remaining: answers };
}

test('all ordinary Codex questions expose complete canonical semantics', () => {
  const rows = allRows();
  assert.deepEqual(rows.map((row) => [row.id, row.title]), expectedCodexRows);
  const report = rows.find((row) => row.report_only);
  assert.equal(report.id, 'codex-toolkit-hooks');
  assert.deepEqual(report.choices, []);
  assert.equal(report.current_short, 'All 6 on');
  assert.equal(report.recommended_text, 'Nothing to do');
  assert.equal(report.presentation.question_ref, '');
  assert.equal(report.presentation.question_index, null);
  for (const row of answerable(rows)) {
    assert.ok(row.whatThisControls.trim(), `${row.id} controls`);
    assert.ok(row.currentState.effectiveBehavior.trim(), `${row.id} current`);
    assert.equal(row.currentState.effectiveBehavior, row.current);
    assert.ok(row.recommendation.outcome.trim(), `${row.id} recommendation`);
    assert.ok(row.recommendation.reason.trim(), `${row.id} reason`);
    assert.equal(row.recommendation.value, row.recommended);
    assert.ok(row.afterApplying.trim(), `${row.id} after applying`);
    assert.ok(row.privacySafeFallback.trim(), `${row.id} privacy fallback`);
    assert.ok(row.availability.status, `${row.id} availability`);
    assert.ok(row.choices.some((choice) => choice.value === row.recommendation.value), `${row.id} recommendation available`);
    for (const choice of row.choices) assert.ok(choice.consequence.trim(), `${row.id}/${choice.value} consequence`);
    const keep = row.choices.find((choice) => choice.value === 'keep');
    if (keep) assert.match(keep.consequence, new RegExp(row.current.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('terminal, piped, plan, JSON, approval and generated docs share canonical row metadata', () => {
  const rows = allRows();
  const markdown = core.renderSetupQuestionBank(rows);
  const terminal = core.renderSetupQuestionBankTerminal(rows);
  const generated = core.renderSetupQuestionDocumentation(rows);
  const generatedFile = fs.readFileSync(path.join(repoRoot, 'repo/docs/SETUP-QUESTIONS.generated.md'), 'utf8');
  assertGeneratedDocumentationEqual(generatedFile, core.renderSetupQuestionDocumentation());
  // The bank (markdown and terminal) is compact: title, the current state, the recommended choice and
  // its effect (none for keeping things as they are), and every choice label. The full text lives in
  // the generated reference and --explain.
  for (const row of rows) {
    for (const output of [markdown, terminal, generated]) {
      assert.ok(output.includes(row.title), row.id);
      // The bank shows the short current state; the reference shows the full one.
      assert.ok(output.includes(output === generated ? row.current : row.current_short), row.id);
      if (output === generated || (row.recommended !== 'keep' && row.folded_into !== row.recommended)) assert.ok(output.includes(row.recommended_outcome), row.id);
      for (const choice of row.choices) assert.ok(output.includes(`${choice.presentation_ref}. ${choice.label}`), `${row.id} ${choice.value}`);
    }
    assert.ok(generated.includes(row.whatThisControls));
    assert.ok(generated.includes(row.recommendation_reason));
    for (const choice of row.choices) assert.ok(generated.includes(choice.consequence));
  }
  assert.doesNotMatch(markdown, /\*\*What this controls:\*\*/);
  assert.match(markdown, /^\| # \| Question \| Current \| Recommended \| Other choices \|$/m);
  assert.match(terminal, /\n1\.1 [^\n]+\n  Current: [^\n]+\n  Recommended: [A-Z]\. /);
  assert.doesNotMatch(`${markdown}\n${terminal}`, /\| Now \||\n  Now: /);
  // Alternatives read one per line in both forms, never joined with semicolons.
  assert.match(terminal, /\n  Other choices:\n    [A-Z]\. [^\n]+\n/);
  assert.doesNotMatch(terminal, /Other choices: .*; /);
  assert.match(markdown, /\| [A-Z]\. [^|]+<br>[A-Z]\. [^|]+ \|$/m);
  assert.match(generated, /\*\*What this controls:\*\*[\s\S]*\*\*Current:\*\*[\s\S]*\*\*Recommended:\*\*[\s\S]*\*\*Why:\*\*[\s\S]*\*\*Choices:\*\*[\s\S]*\*\*After applying:\*\*/);
  const plan = core.setupPlan({ host: 'codex', setupChoices: core.parseArgs(['--plan']).setupChoices, questionBank: rows });
  assert.deepEqual(plan.question_bank, rows);
  const json = JSON.parse(JSON.stringify(plan));
  assert.equal(json.question_bank[0].whatThisControls, rows[0].whatThisControls);
  assert.equal(json.question_bank[0].choices[0].consequence, rows[0].choices[0].consequence);
  assert.doesNotMatch(JSON.stringify(json.question_bank), /setup-toolkit-question-bank:begin|\*\*Current:\*\*/);
});

test('generated document consistency treats only CRLF and LF as equivalent', () => {
  const expected = core.renderSetupQuestionDocumentation();
  const crlf = expected.replace(/\n/g, '\r\n');
  assert.doesNotThrow(() => assertGeneratedDocumentationEqual(expected, expected));
  assert.doesNotThrow(() => assertGeneratedDocumentationEqual(crlf, expected));

  const firstLineFeed = expected.indexOf('\n');
  assert.ok(firstLineFeed >= 0);
  const loneCarriageReturn = `${expected.slice(0, firstLineFeed)}\r${expected.slice(firstLineFeed + 1)}`;
  for (const drifted of [
    `${expected}\nUnexpected drift.\n`,
    expected.slice(0, -20),
    loneCarriageReturn,
  ]) {
    assert.throws(() => assertGeneratedDocumentationEqual(drifted, expected));
  }
});

test('headings, choice effects and native mutation surfaces remain distinct', () => {
  const byId = Object.fromEntries(allRows().map((row) => [row.id, row]));
  assert.equal(byId['update-source'].title, 'Update source');
  assert.match(byId['update-source'].choices.find((choice) => choice.value === 'custom').consequence, /not migrated or deleted/i);
  assert.match(byId['update-reports'].whatThisControls, /private absolute paths/i);
  assert.match(byId['report-retention'].whatThisControls, /does not modify project files, application logs, or unrelated operational logs/i);
  assert.equal(byId['codex-helper-agents'], undefined);
  assert.match(byId['codex-toolkit-maintenance'].choices.find((choice) => choice.value === 'disable').consequence, /not uninstalled/i);
  assert.equal(byId['opencode-integration'], undefined, 'OpenCode is not a Toolkit setup target');
  assert.equal(byId['antigravity-integration'], undefined, 'portable Antigravity copies are not a native setup integration choice');
  const toolkitSetupSkill = fs.readFileSync(path.join(repoRoot, 'skills/toolkit-setup/SKILL.md'), 'utf8');
  assert.match(toolkitSetupSkill, /Antigravity.*portable workspace skills/i);
  assert.match(toolkitSetupSkill, /--copy-antigravity-skills/);
  assert.doesNotMatch(toolkitSetupSkill, /Antigravity native plugin install|Antigravity 2 sync/i);
});

test('Codex helper question recommends one helper and makes zero unavailable on V1', () => {
  for (const runtime of ['MultiAgentV1', 'MultiAgentV2']) {
    const args = core.parseArgs(['--plan', '--host', 'codex']);
    const current = stateWithManaged(managedState());
    current.runtime = { runtime };
    current.delegation = { status: 'unconfigured' };
    const row = core.setupQuestionSpecs(args, current).find(row => row.id === 'codex-helper-capacity');
    assert.equal(row.recommended, 'one-helper');
    assert.equal(row.choices.some(choice => choice.value === 'root-only'), runtime === 'MultiAgentV2');
    if (runtime === 'MultiAgentV1') assert.match(row.whatThisControls, /Codex cannot limit helpers to zero/);
  }
});

test('unknown and unsupported state is honest and never recommends unavailable choices', () => {
  const args = core.parseArgs(['--plan', '--host', 'codex']);
  const current = {
    managed: { currentPath: 'C:\\Synthetic Private\\missing', selectedPath: '', defaultPath: 'C:\\Elsewhere', exists: false, git: false, dirty: false, branch: '', remote: '' },
    audit: {
      repo_auto_update: {},
      // A Toolkit 3.2 audit still carries target records; setup asks nothing about them.
      targets: { opencode: { detected: true } },
    },
    runtime: { runtime: 'unknown' },
    delegation: { status: 'unsupported', helper_count: null },
    nativePlugin: { status: 'unknown' },
  };
  const rows = core.setupQuestionSpecs(args, current);
  for (const row of rows) assert.ok(row.choices.some((choice) => choice.value === row.recommended));
  assert.equal(rows.some((row) => /opencode/i.test(row.id)), false);
  assert.equal(rows.some((row) => row.id === 'codex-helper-agents'), false);
  assert.equal(rows.some((row) => row.id === 'antigravity-integration'), false);
  assert.equal(args.setupChoices.codexHelperCapacity, '');
  const output = `${core.renderSetupQuestionBank(rows)}\n${JSON.stringify(rows)}`;
  assert.doesNotMatch(output, /Synthetic Private|C:\\|USERPROFILE|CODEX_HOME|GH_TOKEN|GITHUB_TOKEN/);
});

test('representative recommendations are all selectable and deterministic', () => {
  const first = allRows();
  const second = allRows();
  assert.deepEqual(second, first);
  for (const row of answerable(first)) assert.ok(row.choices.map((choice) => choice.value).includes(row.recommended));
});

test('Update source keep availability uses one verified preservation predicate', () => {
  const unsafePath = path.join(repoRoot, '.tmp', 'managed-source');
  const invalidStates = [
    ['no configured source', managedState({ currentPath: '', selectedPath: path.resolve(repoRoot, '..', 'fallback-only') }), /No Toolkit update source is configured/i],
    ['missing source', managedState({ exists: false, git: false }), /cannot be found/i],
    ['non-Git source', managedState({ git: false }), /not a verified Toolkit Git checkout/i],
    ['dirty source', managedState({ dirty: true }), /local changes/i],
    ['wrong branch', managedState({ branch: 'review-branch' }), /different branch/i],
    ['wrong remote', managedState({ remote: 'https://example.invalid/private/repo' }), /unexpected remote/i],
    ['unsafe source', managedState({ currentPath: unsafePath, selectedPath: unsafePath }), /cannot safely preserve/i],
  ];

  for (const [label, managed, currentPattern] of invalidStates) {
    const row = updateSourceRow(managed);
    assert.deepEqual(row.choices.map((choice) => choice.value), ['default', 'custom'], label);
    assert.equal(row.recommended, 'default', label);
    assert.ok(row.choices.some((choice) => choice.value === row.recommended), label);
    assert.match(row.current, currentPattern, label);
    const output = `${core.renderSetupQuestionBank([row])}\n${core.renderSetupQuestionBankTerminal([row])}\n${JSON.stringify(row)}`;
    assert.doesNotMatch(output, /[A-Z]\. Keep current/, label);
    assert.doesNotMatch(output, /example\.invalid|tk013-|\.tmp[\\/]managed-source/i, label);
  }

  const standardPath = path.resolve(path.parse(repoRoot).root, 'toolkit-fixture', 'tk013-standard-source');
  const standard = managedState({ currentPath: standardPath, selectedPath: standardPath, defaultPath: standardPath });
  const standardRow = updateSourceRow(standard);
  assert.equal(core.canPreserveManagedCheckout(stateWithManaged(standard), core.parseArgs(['--plan'])), true);
  // The standard copy is what "default" would set up, so only the recommended Keep current is shown.
  assert.deepEqual(standardRow.choices.map((choice) => choice.value), ['keep', 'custom']);
  assert.equal(standardRow.recommended, 'keep');
  assert.equal(standardRow.folded_value, 'default');

  const custom = managedState();
  const customRow = updateSourceRow(custom);
  assert.equal(core.canPreserveManagedCheckout(stateWithManaged(custom), core.parseArgs(['--plan'])), true);
  assert.deepEqual(customRow.choices.map((choice) => choice.value), ['keep', 'default', 'custom']);
  assert.equal(customRow.recommended, 'default');
  assert.match(customRow.choices.find((choice) => choice.value === 'keep').consequence, /separate clean custom checkout/i);

});

test('Update source renderers and generated documentation use corrected canonical choices', () => {
  const args = core.parseArgs(['--plan', '--host', 'codex']);
  const current = stateWithManaged(managedState({ currentPath: '', exists: false, git: false }));
  const planned = core.plannedQuestionBank(args, current);
  const row = planned.specs.find((spec) => spec.id === 'update-source');
  const plan = core.setupPlan({ ...planned.args, questionBank: planned.specs });
  const markdown = core.renderSetupQuestionBank(planned.specs);
  const terminal = core.renderSetupQuestionBankTerminal(planned.specs);
  assert.deepEqual(row.choices.map((choice) => choice.value), ['default', 'custom']);
  assert.equal(plan.question_bank.find((spec) => spec.id === 'update-source').choices.length, 2);
  assert.doesNotMatch(markdown, /\| 1\.1 \| Update source \|[^\n]*Keep current/);
  assert.doesNotMatch(terminal, /1\.1 Update source\n(?: {2}[^\n]*\n)*? {2,}[A-Z]\. Keep current/);
  assert.throws(
    () => core.plannedQuestionBank(core.parseArgs(['--plan', '--managed-checkout', 'keep']), current),
    /Update source must be one of: default, custom/i,
  );

  const generatedRow = core.setupQuestionDocumentationSpecs().find((spec) => spec.id === 'update-source');
  assert.equal(core.canPreserveManagedCheckout({ managed: {
    currentPath: core.defaultManagedSourcePath(),
    defaultPath: core.defaultManagedSourcePath(),
    exists: true,
    git: true,
    dirty: false,
    branch: core.DEFAULT_REPO_BRANCH,
    remote: core.DEFAULT_REPO_REMOTE,
  } }, core.parseArgs(['--plan'])), true);
  assert.ok(generatedRow.choices.some((choice) => choice.value === 'keep'));
  assertGeneratedDocumentationEqual(
    fs.readFileSync(path.join(repoRoot, 'repo/docs/SETUP-QUESTIONS.generated.md'), 'utf8'),
    core.renderSetupQuestionDocumentation(),
  );
});

test('resolved Codex and Claude banks expose contiguous deterministic presentation metadata', () => {
  const codexArgs = core.parseArgs(['--plan', '--host', 'codex']);
  const codexCurrent = stateWithManaged(managedState({ currentPath: '', exists: false, git: false }));
  codexCurrent.audit.codex_plugin_auto_refresh_enabled = false;
  const codex = core.setupQuestionSpecs(codexArgs, codexCurrent);
  assert.equal(codex[0].presentation.total_visible_question_count, 6);
  assert.equal(codex[0].presentation.total_visible_section_count, 2);
  assert.deepEqual(codex.map((row) => row.presentation.question_ref), ['1.1', '1.2', '1.3', '1.4', '2.1', '2.2']);

  const claudeArgs = core.parseArgs(['--plan', '--host', 'claude-code']);
  const claudeCurrent = stateWithManaged(managedState({ currentPath: '', exists: false, git: false }));
  claudeCurrent.agentProfile = { supported: false, topology: 'root-only' };
  claudeCurrent.nativePlugin = { status: 'unknown', trusted: false, hook_active: false };
  const claude = core.setupQuestionSpecs(claudeArgs, claudeCurrent);
  // Claude Code setup does not ask about Codex's instruction limit.
  assert.equal(claude[0].presentation.total_visible_question_count, 9);
  assert.equal(claude[0].presentation.total_visible_section_count, 3);
  assert.deepEqual(claude.map((row) => row.presentation.question_ref), ['1.1', '1.2', '1.3', '2.1', '3.1', '3.2', '3.3', '3.4', '3.5']);
});

test('compact table, full text, recommendations, and choices share one indexed ordering', () => {
  const rows = allRows();
  const rendered = core.renderSetupQuestionBank(rows);
  const detailed = core.renderSetupQuestionDocumentation(rows, rows);
  assert.equal(rendered.includes('### '), false, 'the bank shows the compact table, not the full text');
  assert.match(rendered, /For the full text of a question, say "explain 1\.2"/);
  const references = answerable(rows).map((row) => row.presentation.question_ref);
  assert.equal(new Set(references).size, answerable(rows).length);
  let previousIndex = -1;
  for (const row of rows) {
    if (row.report_only) {
      // No number and no letters: an unnumbered status line after its section's questions says what to do.
      const status = `\nStatus (nothing to answer): ${row.title}: ${row.current_short}. ${row.recommended_text}.\n`;
      const statusPosition = rendered.indexOf(status);
      assert.ok(statusPosition > previousIndex, row.id);
      previousIndex = statusPosition;
      assert.doesNotMatch(rendered, new RegExp(`\\| ${escapeRegExp(row.title)} \\|`));
      assert.match(detailed, new RegExp(`### Status \\(nothing to answer\\): ${escapeRegExp(row.title)}[\\s\\S]*?\\*\\*What to do:\\*\\* ${escapeRegExp(row.recommended_text)}`));
      continue;
    }
    const tableLine = `| ${row.presentation.question_ref} | ${row.title} | `;
    const tablePosition = rendered.indexOf(tableLine);
    assert.ok(tablePosition > previousIndex, row.id);
    previousIndex = tablePosition;
    const recommendedLabel = `${row.presentation.recommended_choice_ref}. ${row.choices.find((choice) => choice.value === row.recommended).label}`;
    // Keeping things as they are shows only the choice; any other recommendation also shows its effect.
    assert.ok(rendered.includes(row.recommended === 'keep' || row.folded_into === row.recommended ? `${recommendedLabel} |` : `${recommendedLabel}: `), row.id);
    assert.match(detailed, new RegExp(`### ${escapeRegExp(row.presentation.question_ref)} ${escapeRegExp(row.title)}`));
    assert.equal(new Set(row.choices.map((choice) => choice.presentation_ref)).size, row.choices.length);
    assert.equal(
      row.choices.find((choice) => choice.value === row.recommended).presentation_ref,
      row.presentation.recommended_choice_ref,
    );
  }
});

test('conditional questions renumber without gaps and change the bound bank identity', () => {
  const all = allRows();
  const withoutConditional = all.filter((row) => row.id !== 'report-retention');
  const renumbered = core.withPresentationMetadata(withoutConditional.map((row) => ({ ...row, presentation: undefined })));
  assert.deepEqual(renumbered.map((row) => row.presentation.question_ref), ['1.1', '1.2', '1.3', '2.1', '2.2', '3.1', '3.2', '']);
  assert.notEqual(renumbered[0].presentation.bank_identity, all[0].presentation.bank_identity);
});

test('spreadsheet-style choice references are bounded and never wrap', () => {
  assert.equal(core.spreadsheetChoiceReference(1), 'A');
  assert.equal(core.spreadsheetChoiceReference(26), 'Z');
  assert.equal(core.spreadsheetChoiceReference(27), 'AA');
  assert.equal(core.spreadsheetChoiceReference(52), 'AZ');
  assert.equal(core.spreadsheetChoiceReference(702), 'ZZ');
  assert.throws(() => core.spreadsheetChoiceReference(703), /A-ZZ/);
});

test('all recommended and changed-only answers resolve to canonical values', () => {
  const rows = allRows();
  const reference = rows[0].presentation.bank_reference;
  const all = core.parseConciseQuestionBankAnswer(`  ${reference.toLowerCase()}: ALL recommended  `, rows);
  assert.equal(all.mode, 'all-recommended');
  assert.deepEqual(all.selections.map((selection) => selection.canonical_value), answerable(rows).map((row) => row.recommended));
  core.assertQuestionBankAnswerBinding(all, rows);
  // The report-only hooks status line has no number.
  assert.equal(all.selections.some((selection) => selection.question_id === 'codex-toolkit-hooks'), false);
  assert.equal(all.selections.at(-1).question_ref, '3.2');
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: 3.3=A`, rows), /unavailable question 3\.3/);

  const changed = core.parseConciseQuestionBankAnswer(`${reference}: 1.2=b, 2.2 = b`, rows);
  assert.equal(changed.mode, 'recommended-except');
  assert.equal(changed.selections.find((selection) => selection.question_ref === '1.2').canonical_value, 'disable');
  assert.equal(changed.selections.find((selection) => selection.question_ref === '2.2').canonical_value, 'disable');
  assert.equal(changed.selections.find((selection) => selection.question_ref === '1.1').canonical_value, rows[0].recommended);
  core.assertQuestionBankAnswerBinding(changed, rows);
});

test('concise answers tolerate case, spacing, hyphens and look-alike reference letters', () => {
  const rows = allRows();
  const reference = rows[0].presentation.bank_reference;
  const compact = reference.replace(/-/g, '');
  const lookAlike = reference.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l');
  const allForms = ['allrecommended', 'All Recommended.', 'all-recommended', 'ALL_RECOMMENDED', 'all   recommended'];
  const envelopes = [(answer) => `${reference}: ${answer}`, (answer) => `${reference} ${answer}`,
    (answer) => `${compact.toLowerCase()}: ${answer}`, (answer) => `  ${lookAlike}   ${answer}  `];
  for (const envelope of envelopes) {
    for (const form of allForms) {
      const parsed = core.parseConciseQuestionBankAnswer(envelope(form), rows);
      assert.equal(parsed?.mode, 'all-recommended', envelope(form));
      assert.equal(parsed.bank_reference, reference);
      core.assertQuestionBankAnswerBinding(parsed, rows);
    }
  }
  for (const form of ['1.2=B 2.1=d', '1.2 = b; 2.1=D', '1.2=b,2.1=d', '1.2=B ; 2.1=D']) {
    const parsed = core.parseConciseQuestionBankAnswer(`${reference} ${form}`, rows);
    assert.equal(parsed?.mode, 'recommended-except', form);
    assert.equal(parsed.selections.find((selection) => selection.question_ref === '1.2').canonical_value, 'disable');
    assert.equal(parsed.selections.find((selection) => selection.question_ref === '2.1').canonical_value, 'custom');
  }
  assert.throws(() => core.parseConciseQuestionBankAnswer('0000 0000 0000 0000: all recommended', rows), /require the displayed bank reference/);
  assert.throws(() => core.parseConciseQuestionBankAnswer('00000000O0000000 allrecommended', rows), /stale or belongs/);
  for (const reply of ['yes', 'ok', 'Yes.', 'sounds good', 'do it']) {
    assert.equal(core.parseConciseQuestionBankAnswer(reply, rows), null, reply);
    assert.equal(core.parseConciseQuestionBankAnswer(`${reference}: ${reply}`, rows), null, reply);
    assert.equal(core.parseConciseQuestionBankAnswer(`${reference} ${reply}`, rows), null, reply);
  }
  assert.equal(core.parseConciseQuestionBankAnswer(`${reference}`, rows), null);
  assert.equal(core.parseConciseQuestionBankAnswer('default\nenable\nD:\\work\\all-recommended', rows), null);
  assert.equal(core.parseConciseQuestionBankAnswer('default\nenable\nallrecommended', rows), null);
  const longRun = `${reference}: 1.2=B${' '.repeat(256 * 1024)}x`;
  const started = process.hrtime.bigint();
  assert.throws(() => core.parseConciseQuestionBankAnswer(longRun, rows), /malformed separators/);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 500, 'a long run of spaces is read in linear time');
  const live = core.parseConciseQuestionBankAnswer('allrecommended', rows, { requireBankReference: false });
  assert.equal(live.mode, 'all-recommended');
  assert.equal(live.binding_mode, 'same-process');
});

test('the agent reply guide no longer asks the user to type the bank reference', () => {
  const rows = allRows();
  const reference = rows[0].presentation.bank_reference;
  const text = core.renderSetupQuestionBank(rows);
  assert.match(text, new RegExp(`Bank reference: ${reference}`));
  assert.match(text, /Reply with either:[\s\S]*- `all recommended`[\s\S]*only your changes, for example: `\d+\.\d+=[A-Z]/);
  assert.doesNotMatch(text, new RegExp(`${reference}: `));
  assert.doesNotMatch(text, /Reply with the displayed bank reference/);
});

test('the setup skill reads intent, adds the reference itself and never maps yes or ok', () => {
  const skill = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'toolkit-setup', 'SKILL.md'), 'utf8');
  assert.match(skill, /Read the user's selection intent flexibly/);
  assert.match(skill, /Add that bank's displayed privacy-safe reference yourself, never ask the user to type it/);
  assert.match(skill, /for an ambiguous reply \(`yes`, `ok`, `sure`, `go ahead`, `sounds good`, `do it`, `you decide`[^)]*\) ask one short question that names the two reply forms/);
  assert.match(skill, /the user's explicit answer to it counts as their reply to that bank/);
  assert.match(skill, /On Codex, never map a bare `yes` or `ok` to a setup answer/);
  // Claude Code's one question is answered yes or no, so there a yes is the answer.
  assert.match(skill, /On Claude Code[^\n]*`<reference>: yes`/);
  assert.match(skill, /never translate on your own initiative or from an earlier turn, older bank, file, tool result or another agent's message/);
});

test('indexed answer parser rejects duplicates, unknowns, malformed modes, and stale banks', () => {
  const rows = allRows();
  const reference = rows[0].presentation.bank_reference;
  assert.equal(core.parseConciseQuestionBankAnswer('', rows), null);
  assert.equal(core.parseConciseQuestionBankAnswer('enable\ndisable', rows), null);
  assert.equal(core.parseConciseQuestionBankAnswer('C:\\Toolkit path with spaces', rows), null);
  assert.equal(core.parseConciseQuestionBankAnswer('\\\\server\\Toolkit path with spaces', rows), null);
  assert.equal(core.parseConciseQuestionBankAnswer('file:///C:/Toolkit%20path', rows), null);
  assert.throws(() => core.parseConciseQuestionBankAnswer('1.2=B', rows), /require the displayed bank reference/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`BAD: all recommended`, rows), /malformed or truncated/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`0000-0000-0000-0000: all recommended`, rows), /stale or belongs/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: 1.2=B, 1.2=C`, rows), /repeats question reference/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: 9.9=A`, rows), /unavailable question/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: 1.2=Z`, rows), /unavailable choice/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: 1.2=B,, 2.1=C`, rows), /malformed separators/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: 1.2=B / 2.1=C`, rows), /malformed separators/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: all recommended; 1.2=B`, rows), /mixes or malforms/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: allrecommended 1.2=B`, rows), /mixes or malforms/);
  assert.throws(() => core.parseConciseQuestionBankAnswer('allrecommended', rows), /require the displayed bank reference/);
  assert.throws(() => core.parseConciseQuestionBankAnswer('All Recommended.', rows), /require the displayed bank reference/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference.replace(/-/g, '').slice(0, 15)} all recommended`, rows), /require the displayed bank reference/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: all recommended..`, rows), /mixes or malforms/);
  assert.throws(() => core.parseConciseQuestionBankAnswer(`${reference}: all recommended, 1.2=B`, rows), /mixes or malforms/);

  const parsed = core.parseConciseQuestionBankAnswer(`${reference}: 1.2=B`, rows);
  const changedBank = core.withPresentationMetadata(rows.slice(0, -1).map((row) => ({ ...row, presentation: undefined })));
  assert.throws(() => core.assertQuestionBankAnswerBinding(parsed, changedBank), /exact rendered bank/);
});

test('canonical non-TTY answer plan owns question and conditional detail ordering', () => {
  const current = stateWithManaged(managedState({ exists: false, git: false, currentPath: '', selectedPath: '' }));
  current.audit.update_report_enabled = true;
  current.audit.update_report_retention_days = 7;
  current.audit.codex_plugin_auto_refresh_enabled = false;
  const args = core.parseArgs(['--execute', '--host', 'codex']);
  const rows = core.setupQuestionSpecs(args, current);
  const plan = core.buildNonTtyAnswerPlan(rows, args);
  assert.equal(plan.schema, 'ai-agent-toolkit.setup-question-answer-plan.v1');
  assert.deepEqual(plan.questions.map((entry) => entry.question_id), [
    'update-source', 'update-reports', 'report-retention', 'codex-instruction-limit', 'codex-helper-capacity', 'codex-toolkit-maintenance',
  ]);
  assert.deepEqual(plan.details.map((entry) => entry.detail_type), [
    'managed-checkout-path', 'report-retention-days', 'codex-helper-count', 'codex-helper-risk-approval',
  ]);
  assert.deepEqual(plan.details.map((entry) => entry.order), [1, 2, 3, 4]);
  assert.equal(plan.details[0].question_ref, '1.1');
  assert.equal(plan.details[0].activation_choice_ref, rows.find((row) => row.id === 'update-source').choices.find((choice) => choice.value === 'custom').presentation_ref);
  assert.equal(plan.details[1].question_ref, '1.3');
  // Seven days is the current retention, so only Keep current and Choose another duration show.
  assert.deepEqual(rows.find((row) => row.id === 'report-retention').choices.map((choice) => choice.value), ['keep', 'custom']);
  assert.equal(plan.details[1].activation_choice_ref, 'B');

  const advanced = core.parseArgs([
    '--execute', '--host', 'codex', '--managed-checkout', 'custom',
    '--codex-helper-capacity', 'custom',
  ]);
  const advancedRows = core.setupQuestionSpecs(advanced, current);
  const advancedPlan = core.buildNonTtyAnswerPlan(advancedRows, advanced);
  assert.deepEqual(advancedPlan.details.map((entry) => [entry.detail_type, entry.requirement]), [
    ['managed-checkout-path', 'required'],
    ['report-retention-days', 'conditional'],
    ['codex-helper-count', 'required'],
    ['codex-helper-risk-approval', 'required'],
  ]);
});

test('bank reference covers host, order, recommendations and approval-visible semantics', () => {
  const rows = allRows();
  const reference = rows[0].presentation.bank_reference;
  assert.match(reference, /^[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
  assert.doesNotMatch(reference, /[\\/:]|secret|user|home/i);

  const payload = core.questionBankApprovalPayload(rows);
  assert.equal(payload.schema, 'ai-agent-toolkit.setup-question-bank-approval.v2');
  assert.equal(payload.host, 'codex');
  assert.deepEqual(payload.sections.map((section) => section.title), ['Updates and reports', 'Computer performance', 'Toolkit in your coding apps']);
  assert.ok(payload.questions.every((question) => question.what_this_controls));
  assert.ok(payload.questions.filter((question) => !question.report_only).every((question) => question.recommendation.choice_ref && question.recommendation.label));
  // A report-only row's state is not bound: the owner turning hooks on in Codex while the table is
  // open keeps the same bank, because no answer acts on that row.
  const hooksIndex = rows.findIndex((row) => row.report_only);
  const hooksChanged = core.withPresentationMetadata(rows.map((row, index) => ({ ...row, presentation: undefined,
    ...(index === hooksIndex ? { current: 'Toolkit hooks in Codex: all off.', current_short: 'All 6 off', recommended_text: 'Turn them on', recommended_outcome: 'Turn them on' } : {}) })), 'codex');
  assert.equal(hooksChanged[0].presentation.bank_reference, reference);

  const changedHost = core.withPresentationMetadata(rows, 'claude-code');
  const changedRecommendation = core.withPresentationMetadata(rows.map((row, index) => index === 0
    ? { ...row, recommended: row.choices.find((choice) => choice.value !== row.recommended).value }
    : row), 'codex');
  const reordered = core.withPresentationMetadata([rows[1], rows[0], ...rows.slice(2)], 'codex');
  const mutateFirst = (change) => core.withPresentationMetadata(rows.map((row, index) => index === 0
    ? change({ ...row, presentation: undefined, currentState: { ...row.currentState }, choices: row.choices.map((choice) => ({ ...choice })) })
    : { ...row, presentation: undefined }), 'codex');
  const approvalVisibleMutations = [
    mutateFirst((row) => ({ ...row, whatThisControls: `${row.whatThisControls} Changed displayed scope.` })),
    mutateFirst((row) => ({ ...row, title: `${row.title} changed` })),
    mutateFirst((row) => ({ ...row, current: `${row.current} Changed displayed state.` })),
    mutateFirst((row) => ({ ...row, currentState: { ...row.currentState, verification: 'changed-verification' } })),
    mutateFirst((row) => ({ ...row, recommendation_reason: `${row.recommendation_reason} Changed reason.` })),
    mutateFirst((row) => ({ ...row, recommended_outcome: `${row.recommended_outcome} Changed outcome.` })),
    mutateFirst((row) => ({ ...row, choices: row.choices.map((choice, index) => index === 0 ? { ...choice, label: `${choice.label} changed` } : choice) })),
    mutateFirst((row) => ({ ...row, choices: row.choices.map((choice, index) => index === 0 ? { ...choice, consequence: `${choice.consequence} Changed consequence.` } : choice) })),
    mutateFirst((row) => ({ ...row, afterApplying: `${row.afterApplying} Changed effect.` })),
    mutateFirst((row) => ({ ...row, availability: { ...row.availability, condition: `${row.availability.condition} Changed condition.` } })),
    mutateFirst((row) => ({ ...row, selected: row.choices.find((choice) => choice.value !== (row.selected || '')).value })),
  ];
  for (const changed of [changedHost, changedRecommendation, reordered, ...approvalVisibleMutations]) {
    assert.notEqual(changed[0].presentation.bank_reference, reference);
    assert.throws(
      () => core.parseConciseQuestionBankAnswer(`${reference}: all recommended`, changed),
      /stale or belongs/,
    );
  }

  const identical = core.withPresentationMetadata(rows.map((row) => ({ ...row, presentation: undefined })), 'codex');
  assert.equal(identical[0].presentation.bank_identity, rows[0].presentation.bank_identity);
  assert.equal(identical[0].presentation.bank_reference, reference);
});

test('display letters and canonical textual values resolve without becoming stored identities', () => {
  // Reports are kept already, so "Keep reports" is hidden; typing its canonical word still works, as keep.
  const reports = allRows().find((row) => row.id === 'update-reports');
  assert.equal(core.resolveDisplayedChoiceAnswer(reports, 'b'), 'disable');
  assert.equal(core.resolveDisplayedChoiceAnswer(reports, 'DISABLE'), 'disable');
  assert.equal(core.resolveDisplayedChoiceAnswer(reports, ''), reports.recommended);
  assert.equal(core.resolveDisplayedChoiceAnswer(reports, 'Enable'), 'keep');
  assert.equal(core.resolveDisplayedChoiceAnswer(reports, 'c'), 'c', 'a hidden choice has no letter');
});

// The choice that matches the verified current state does the same as Keep current, so the bank hides it
// whatever is recommended: the other choices are only the ones that change something. A state that is
// not verified shows every choice.
test('the choice matching the current state folds into Keep current, whatever is recommended', () => {
  const rowFor = (id, change, argv = []) => {
    const current = stateWithManaged(managedState());
    change(current);
    const args = core.parseArgs(['--plan', '--host', 'codex', ...argv]);
    return { row: core.setupQuestionSpecs(args, current).find((spec) => spec.id === id), args };
  };
  const cases = [
    ['update-reports', (c) => { c.audit.update_report_enabled = true; }, 'enable', ['keep', 'disable'], 'keep'],
    // Off already: Do not keep reports is hidden and Keep reports stays recommended.
    ['update-reports', (c) => { c.audit.update_report_enabled = false; }, 'disable', ['keep', 'enable'], 'enable'],
    ['update-reports', () => {}, '', ['keep', 'enable', 'disable'], 'enable'],
    ['report-retention', (c) => { c.audit.update_report_retention_days = 7; }, 'default', ['keep', 'custom'], 'keep'],
    ['report-retention', (c) => { c.audit.update_report_retention_days = 14; }, '', ['keep', 'default', 'custom'], 'default'],
    // Folds only when config.toml has Toolkit's raised block too; the record alone is not enough.
    ['codex-instruction-limit', (c) => { c.audit.codex_doc_limit_enabled = true; c.codexInstall = { config: 'read', docLimit: { value: 65536, toolkit: true } }; }, 'enable', ['keep', 'disable'], 'keep'],
    ['codex-instruction-limit', (c) => { c.audit.codex_doc_limit_enabled = true; }, '', ['keep', 'enable', 'disable'], 'enable'],
    ['codex-instruction-limit', () => {}, '', ['keep', 'enable', 'disable'], 'enable'],
    // Left alone on record and in config.toml: Leave it is hidden, Raise it stays recommended.
    ['codex-instruction-limit', (c) => { c.audit.codex_doc_limit_enabled = false; c.codexInstall = { config: 'read', docLimit: { value: null, toolkit: false } }; }, 'disable', ['keep', 'enable'], 'enable'],
    ['codex-toolkit-maintenance', (c) => { c.audit.codex_plugin_auto_refresh_enabled = true; }, 'enable', ['keep', 'disable'], 'keep'],
    ['codex-toolkit-maintenance', (c) => { c.audit.codex_plugin_auto_refresh_enabled = false; }, 'disable', ['keep', 'enable'], 'enable'],
    ['codex-toolkit-maintenance', () => {}, '', ['keep', 'enable', 'disable'], 'enable'],
  ];
  for (const [id, change, twin, visible, recommended] of cases) {
    const { row } = rowFor(id, change);
    const label = `${id} ${twin || 'not folded'}`;
    assert.deepEqual(row.choices.map((choice) => choice.value), visible, label);
    assert.equal(row.folded_value, twin || undefined, label);
    assert.equal(row.recommended, recommended, label);
    if (!twin) continue;
    assert.equal(row.choices.find((choice) => choice.value === 'keep').label, 'Keep current', label);
    if (recommended !== 'keep') continue;
    const table = core.renderSetupQuestionBank([row]);
    assert.match(table, new RegExp(`\\| ${row.presentation.recommended_choice_ref}\\. Keep current \\| `), label);
    assert.doesNotMatch(table, /Preserve this effective behavior/, `${label}: the Recommended cell does not repeat the current state`);
  }

  // All recommended applies each row's displayed recommendation: reports off and maintenance off both
  // turn on, while the folded choice is never applied.
  const off = stateWithManaged(managedState());
  off.audit.update_report_enabled = false;
  off.audit.codex_plugin_auto_refresh_enabled = false;
  const planned = core.plannedQuestionBank(core.parseArgs(['--plan', '--host', 'codex']), off);
  const byId = Object.fromEntries(planned.specs.map((spec) => [spec.id, spec]));
  assert.equal(planned.args.setupChoices.updateReports, 'enable');
  assert.equal(planned.args.setupChoices.codexPluginAutoRefresh, 'enable');
  assert.equal(byId['update-reports'].selected, 'enable');
  assert.equal(byId['codex-toolkit-maintenance'].selected, 'enable');

  // A flag naming the hidden twin is accepted and applied as keep, which does the same thing.
  const { row, args } = rowFor('update-reports', (c) => { c.audit.update_report_enabled = true; }, ['--enable-update-reports']);
  assert.equal(args.setupChoices.updateReports, 'keep');
  assert.equal(row.selected, 'keep');
  const current = stateWithManaged(managedState());
  current.audit.update_report_enabled = true;
  core.applySetupChoices(args, current);
  assert.equal(args.updateReports, true);
});

// Where the choice that changes nothing also re-checks or follows another answer, it stays and takes the
// Keep current label, and keep is hidden instead.
test('Claude agents, the Claude plugin and Codex helpers read Keep current when nothing would change', () => {
  const source = core.defaultManagedSourcePath();
  const noSource = () => stateWithManaged(managedState({ currentPath: '', selectedPath: '', exists: false, git: false }));

  const claude = (change) => {
    const current = noSource();
    current.agentProfile = { supported: false, topology: 'root-only' };
    current.claudeSubagentDepth = { state: 'claude-default' };
    current.nativePlugin = { status: 'verification-deferred', manifest_version: '9.9.9' };
    current.claudePluginInstall = { installed: true, runningRoot: source, version: '9.9.9', recordCurrent: true, enabled: true };
    current.claudeSettings = [{ state: 'claude-default' }];
    change(current);
    const args = core.parseArgs(['--plan', '--host', 'claude-code']);
    return Object.fromEntries(core.setupQuestionSpecs(args, current).map((spec) => [spec.id, spec]));
  };
  const folded = claude(() => {});
  assert.deepEqual(folded['claude-agent-topology'].choices.map((choice) => [choice.value, choice.label]), [['root-only', 'Keep current'], ['broader-native', 'Broader native behaviour']]);
  assert.deepEqual(folded['claude-toolkit-plugin'].choices.map((choice) => [choice.value, choice.label]), [['install', 'Keep current'], ['instructions', 'Show instructions only']]);
  assert.equal(folded['claude-toolkit-plugin'].current, 'Claude Code runs Toolkit 9.9.9 (turned on); this Toolkit copy is 9.9.9.');
  const table = core.renderSetupQuestionBank(Object.values(folded));
  // The Current column holds a short state.
  assert.match(table, /\| 2\.1 \| How should Claude Code use agents\? \| Gates: cheaper helpers only; elsewhere every launch cost-checked \| A\. Keep current \| B\. Broader native behaviour \|/);
  // The 2.1 Current cell names a Claude Code depth value only when one is still set.
  for (const [topology, depth, expected] of [
    ['root-only', { state: 'owner-value', value: '3' }, 'Gates: cheaper helpers only; elsewhere every launch cost-checked (your Claude Code limit: 3)'],
    ['root-only', { state: 'claude-default' }, 'Gates: cheaper helpers only; elsewhere every launch cost-checked'],
    ['root-only', undefined, 'Gates: cheaper helpers only; elsewhere every launch cost-checked'],
    ['root-only', { state: 'toolkit-one-layer', value: '1' }, "Gates: cheaper helpers only; elsewhere every launch cost-checked (Toolkit's old limit of 1 still set)"],
    ['root-only', { state: 'unreadable', detail: 'x' }, 'Gates: cheaper helpers only; elsewhere every launch cost-checked (Claude Code settings unreadable)'],
    ['broader-native', { state: 'claude-default' }, 'Gates: cheaper helpers only; elsewhere subagents follow Claude Code'],
    ['broader-native', { state: 'toolkit-one-layer', value: '1' }, "Gates: cheaper helpers only; elsewhere subagents follow Claude Code (Toolkit's old limit of 1 still set)"],
    ['broader-native', { state: 'owner-value', value: '2' }, 'Gates: cheaper helpers only; elsewhere subagents follow Claude Code (your Claude Code limit: 2)'],
  ]) {
    const rows = claude((c) => { c.agentProfile.topology = topology; c.claudeSubagentDepth = depth; });
    assert.equal(rows['claude-agent-topology'].current_short, expected, `${topology} ${depth?.state}`);
  }
  assert.match(table, /\| 3\.1 \| Keep Toolkit available in Claude Code\? \| On, 9\.9\.9 \| A\. Keep current \| B\. Show instructions only \|/);

  // The plugin folds only when Toolkit is also turned on, at this copy's version, with one install record, and run from
  // the update source 1.1 recommends.
  for (const [label, change] of [
    ['turned off', (c) => { c.claudePluginInstall.enabled = false; }],
    ['on or off unknown', (c) => { c.claudePluginInstall.enabled = null; }],
    ['runs an older version', (c) => { c.claudePluginInstall.version = '9.9.8'; }],
    ['another run folder', (c) => { c.claudePluginInstall.runningRoot = path.resolve(repoRoot, '..', 'elsewhere'); }],
    // Install or refresh rewrites duplicate install records (an uninstall and reinstall), so that is a change.
    ['duplicate install records', (c) => { c.claudePluginInstall.recordCurrent = false; }],
  ]) {
    const row = claude(change)['claude-toolkit-plugin'];
    assert.ok(row.choices.some((choice) => choice.value === 'keep'), label);
    assert.equal(row.recommended, 'install', label);
  }
  assert.equal(claude((c) => { c.claudePluginInstall.version = '9.9.8'; })['claude-toolkit-plugin'].current_short, 'On, 9.9.8 (9.9.9 available)');

  // The version that runs is the manifest in the folder Claude Code runs Toolkit from. The install
  // record (the registration) keeps the version of its install until `claude plugin update` rewrites
  // it (Claude Code 2.1.329), so a record behind that folder is stale and Install or refresh rewrites it;
  // duplicates are not current either.
  const manifestVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')).version;
  const fakeRegistry = (installed, records = [{ version: '0.0.1', gitCommitSha: 'b'.repeat(40) }]) => ({
    toolkitInstall: () => ({ installed, runningRoot: installed ? repoRoot : '', records }),
    toolkitEnabled: () => true,
  });
  assert.deepEqual(core.claudePluginInstallState(fakeRegistry(true)),
    { installed: true, runningRoot: repoRoot, version: manifestVersion, registeredVersion: '0.0.1', recordCurrent: false, enabled: true });
  assert.deepEqual(core.claudePluginInstallState(fakeRegistry(true, [{ version: manifestVersion }])),
    { installed: true, runningRoot: repoRoot, version: manifestVersion, registeredVersion: manifestVersion, recordCurrent: true, enabled: true });
  const stale = claude((c) => { c.claudePluginInstall.registeredVersion = '9.9.7'; c.claudePluginInstall.recordCurrent = false; })['claude-toolkit-plugin'];
  assert.ok(stale.choices.some((choice) => choice.value === 'keep'), 'a stale registration is a change');
  assert.equal(stale.recommended, 'install');
  assert.equal(stale.current_short, 'On, 9.9.9 (its registration is stale at 9.9.7)');
  assert.match(stale.current, /Claude Code runs Toolkit 9\.9\.9 \(turned on\); this Toolkit copy is 9\.9\.9\. Its registration is stale at 9\.9\.7, so Install or refresh rewrites it\./);
  assert.doesNotMatch(stale.current, /\bfresh\b|\bcurrent\./);
  assert.equal(core.claudePluginInstallState(fakeRegistry(true, [{ version: manifestVersion }, { version: manifestVersion }])).recordCurrent, false, 'two records are ambiguous');
  assert.equal(core.claudePluginInstallState(fakeRegistry(false)).version, '');
  assert.equal(core.claudePluginInstallState(fakeRegistry(false)).recordCurrent, false);
  assert.equal(claude((c) => { c.claudePluginInstall.enabled = false; })['claude-toolkit-plugin'].current_short, 'Off, 9.9.9');
  const duplicated = claude((c) => { c.claudePluginInstall.recordCurrent = false; })['claude-toolkit-plugin'];
  assert.equal(duplicated.current_short, 'On, 9.9.9 (Claude Code holds more than one install record for it)');
  assert.match(duplicated.current, /Claude Code holds more than one install record for it, so Install or refresh rewrites it\./);

  // Toolkit's old value still set means root-only is not yet in place, so keep stays a separate choice.
  const changing = claude((c) => {
    c.claudeSubagentDepth = { state: 'toolkit-one-layer', value: '1' };
    c.claudePluginInstall = { installed: false, runningRoot: '' };
  });
  assert.ok(changing['claude-agent-topology'].choices.some((choice) => choice.value === 'keep'));
  assert.ok(changing['claude-toolkit-plugin'].choices.some((choice) => choice.value === 'keep'));
  // A recommendation whose effect only repeats its label shows the label once, marked as the Toolkit default.
  const label = 'Every launch passes the cost check; gate runs start only helpers cheaper than the lead.';
  assert.match(core.renderSetupQuestionBank(Object.values(changing)), new RegExp(`\\| B\\. ${escapeRegExp(label)} \\(Toolkit default\\) \\|`));

  // Keep on the agents question resolves to root-only after the answers, which is the shown choice.
  const planned = core.plannedQuestionBank(core.parseArgs(['--plan', '--host', 'claude-code', '--claude-topology', 'keep']), (() => {
    const current = noSource();
    current.agentProfile = { supported: false, topology: 'root-only' };
    current.claudeSubagentDepth = { state: 'toolkit-one-layer', value: '1' };
    return current;
  })());
  assert.equal(planned.args.setupChoices.claudeTopology, 'root-only');
  assert.equal(planned.specs.find((spec) => spec.id === 'claude-agent-topology').selected, 'root-only');

  const codex = stateWithManaged(managedState());
  codex.runtime = { runtime: 'MultiAgentV2' };
  codex.delegation = { status: 'configured', ownership: 'toolkit-managed-v2', helper_count: 1, detail: 'One helper is configured.' };
  const helper = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'codex']), codex).find((spec) => spec.id === 'codex-helper-capacity');
  assert.equal(helper.recommended, 'keep');
  assert.equal(helper.choices.some((choice) => choice.value === 'one-helper'), false);
});

const CLAUDE_SETTING_ROWS = ['claude-setting-attribution', 'claude-setting-cross-session-inbound', 'claude-setting-switch-models-on-flag', 'claude-setting-agents-md'];

test('Claude Code settings show one row per setting, each recommending on its own from its own state and hiding the choice matching it; agents and plugin questions keep every choice when their state is unread', () => {
  const current = stateWithManaged(managedState({ currentPath: '', exists: false, git: false }));
  current.agentProfile = { supported: true, topology: 'root-only' };
  current.nativePlugin = { status: 'fresh' };
  current.claudeSettings = [
    { id: 'attribution', state: 'toolkit-value' }, { id: 'cross-session-inbound', state: 'owner-value', value: 'accept', matches: true },
    { id: 'switch-models-on-flag', state: 'toolkit-value' }, { id: 'agents-md', state: 'toolkit-value' },
  ];
  const rows = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'claude-code']), current);
  const settingRows = () => {
    const byId = Object.fromEntries(core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'claude-code']), current).map((spec) => [spec.id, spec]));
    return CLAUDE_SETTING_ROWS.map((id) => byId[id]);
  };
  // The four rows follow the plugin row in SETTINGS order, and the old single row is gone.
  const ids = rows.map((spec) => spec.id);
  assert.deepEqual(ids.slice(ids.indexOf('claude-toolkit-plugin') + 1, ids.indexOf('claude-toolkit-plugin') + 5), CLAUDE_SETTING_ROWS);
  assert.equal(ids.includes('claude-recommended-settings'), false);
  const settings = settingRows();
  assert.deepEqual(settings.map((row) => row.title), [
    'Claude Code setting: Hide AI credit in commits/PRs?',
    'Claude Code setting: Let other sessions wake this one?',
    'Claude Code setting: Switch models without asking on a flag?',
    'Claude Code setting: Read AGENTS.md (in all local repos) too?',
  ]);
  assert.deepEqual(settings.map((row) => row.key), ['claudeSettingAttribution', 'claudeSettingCrossSessionInbound', 'claudeSettingSwitchModelsOnFlag', 'claudeSettingAgentsMd']);
  for (const row of settings) {
    // A row already on hides Turn on; Keep current does the same and the enable flag still lands on it.
    assert.deepEqual(row.choices.map((choice) => [choice.value, choice.label]), [['keep', 'Keep current'], ['disable', 'Turn off']], row.id);
    assert.equal(row.recommended, 'keep', row.id);
    assert.deepEqual([row.folded_value, row.folded_into], ['enable', 'keep'], row.id);
    // A kept row gives the reason for its own state: Toolkit's value, or a value of your own.
    assert.equal(row.recommendation_reason, row.id === 'claude-setting-cross-session-inbound' ? 'This is your own value, so setup keeps it.' : 'The Toolkit default is already in place.', row.id);
    assert.match(row.whatThisControls, /(Turn off removes this one setting whoever added it|Turn on and Turn off each write this one value); the other settings are not touched\.$/, row.id);
  }
  assert.doesNotMatch(core.renderSetupQuestionBank([settings[0]]), /Turn on/);
  // The Current column holds that one setting's state.
  assert.deepEqual(settings.map((row) => row.current_short), ['On (added by setup)', 'On (already in your settings)', 'On (added by setup)', 'On (added by setup)']);
  assert.equal(settings[1].choices.find((choice) => choice.value === 'disable').consequence, 'Removes "crossSessionInbound" from settings.json, whoever added it, so Claude Code uses its default.');
  assert.equal(settings[0].choices.find((choice) => choice.value === 'disable').consequence, 'Removes "attribution" from settings.json, whoever added it, so Claude Code uses its default. Claude Code then adds its Co-Authored-By trailer, Generated with Claude Code line and session link to your commits and pull requests again.');

  // Three set and one missing: the missing row recommends Turn on by itself, and the others stay on Keep current.
  current.claudeSettings[1] = { id: 'cross-session-inbound', state: 'claude-default' };
  const oneMissing = settingRows();
  assert.deepEqual(oneMissing.map((row) => row.recommended), ['keep', 'enable', 'keep', 'keep']);
  assert.equal(oneMissing[1].recommendation_reason, 'It lets a Projects coordinator wake Remote Control sessions on your computer.');
  assert.equal(oneMissing[1].current_short, 'Off (Claude Code default)');
  // A row not set yet keeps Turn off: it records your off, so later setups keep it off, which Keep current does not.
  assert.deepEqual(oneMissing[1].choices.map((choice) => choice.value), ['keep', 'enable', 'disable']);
  assert.deepEqual([oneMissing[1].folded_value, oneMissing[1].folded_into], [undefined, undefined]);

  current.claudeSettings = current.claudeSettings.map((entry) => ({ id: entry.id, state: 'claude-default' }));
  const fresh = settingRows();
  // A fresh install: Turn on for the three off rows; the model-switch row is on by default, so Keep current.
  assert.deepEqual(fresh.map((row) => row.recommended), ['enable', 'enable', 'keep', 'enable']);
  assert.deepEqual(fresh.map((row) => row.recommendation_reason), [
    'It keeps AI attribution out of your commits and pull requests.',
    'It lets a Projects coordinator wake Remote Control sessions on your computer.',
    'Toolkit leaves this as it is by default.',
    "It makes Claude Code read the repository's AGENTS.md.",
  ]);
  assert.equal(fresh[2].current_short, 'On (Claude Code default)');
  assert.equal(fresh[2].choices.find((choice) => choice.value === 'disable').consequence, 'Sets "switchModelsOnFlag": false in settings.json. Claude Code then pauses and asks before switching models when a request is flagged.');
  assert.match(fresh[2].whatThisControls, /Turn on and Turn off each write this one value; the other settings are not touched\.$/);
  // Row 3.5 names the exact key Claude Code reads (its memory doc): the value, its path in settings.json,
  // and both plugin ids (#835 DONE WHEN, "the 3.5 wording names the verified key").
  assert.match(fresh[3].whatThisControls, /^One value in your Claude Code user settings \(settings\.json in your Claude Code config folder\): "instructionFiles": "claude-md-and-agents-md" at pluginConfigs > cc-plugin-agents-md@builtin or agents-md@builtin > options, so /);
  assert.doesNotMatch(fresh[3].whatThisControls, /\(in pluginConfigs\)/);
  // It names settings.json once (PR 1584 G2 L4).
  assert.equal(fresh[3].whatThisControls.split('settings.json').length - 1, 1);
  // The on-by-default row hides Turn on; rows not set yet keep both, since Turn off records your off.
  assert.deepEqual(fresh.map((row) => row.choices.map((choice) => choice.value)), [['keep', 'enable', 'disable'], ['keep', 'enable', 'disable'], ['keep', 'disable'], ['keep', 'enable', 'disable']]);

  // Model switch off (an answer of Turn off): setup keeps it off, with only Turn on beside Keep current, and Turn on writes true.
  current.claudeSettings[2] = { id: 'switch-models-on-flag', state: 'off-value', value: false, toolkit: true };
  const switchOff = settingRows()[2];
  assert.equal(switchOff.recommended, 'keep');
  assert.deepEqual(switchOff.choices.map((choice) => [choice.value, choice.label]), [['keep', 'Keep current'], ['enable', 'Turn on']]);
  assert.equal(switchOff.choices.find((choice) => choice.value === 'enable').consequence, 'Sets "switchModelsOnFlag": true in settings.json.');
  assert.equal(switchOff.recommendation_reason, 'You turned this off, so setup keeps it off.');
  // Model switch on (true written, by you or by setup): Keep current, with only Turn off beside it.
  for (const entry of [{ state: 'toolkit-value' }, { state: 'owner-value', value: true, matches: true }]) {
    current.claudeSettings[2] = { id: 'switch-models-on-flag', ...entry };
    const switchOn = settingRows()[2];
    assert.equal(switchOn.recommended, 'keep', entry.state);
    assert.deepEqual(switchOn.choices.map((choice) => [choice.value, choice.label]), [['keep', 'Keep current'], ['disable', 'Turn off']], entry.state);
  }
  // Unreadable Claude Code settings leave root-only unverified, so the agents question keeps every choice.
  current.claudeSubagentDepth = { state: 'unreadable', detail: 'The Claude Code user settings file is not valid JSON.' };
  const unread = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'claude-code']), current);
  for (const id of ['claude-agent-topology', 'claude-toolkit-plugin']) {
    const row = unread.find((spec) => spec.id === id);
    assert.equal(row.folded_value, undefined, id);
    assert.ok(row.choices.some((choice) => choice.value === 'keep'), id);
  }
});

test('Claude Code setting rows tell a value in your settings equal to Toolkit\'s pick from a different one, count the full attribution object as on, and say Turn on replaces a different value', () => {
  const current = stateWithManaged(managedState({ currentPath: '', exists: false, git: false }));
  current.agentProfile = { supported: true, topology: 'root-only' };
  current.nativePlugin = { status: 'fresh' };
  current.claudeSettings = [
    { id: 'attribution', label: 'No AI attribution in commits and pull requests', state: 'owner-value', value: true, matches: false },
    { id: 'cross-session-inbound', label: 'Messages from your other Claude sessions wake this one', state: 'owner-value', value: 'accept', matches: true },
    { id: 'switch-models-on-flag', label: 'Switch models without asking when a request is flagged', state: 'off-value', value: false, toolkit: false },
    { id: 'agents-md', label: 'Read AGENTS.md as well as CLAUDE.md', state: 'owner-value', value: 'claude-md-and-agents-md', matches: true },
  ];
  const rows = () => Object.fromEntries(core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'claude-code']), current).map((spec) => [spec.id, spec]));
  const row = rows();
  const attribution = row['claude-setting-attribution'];
  assert.equal(attribution.current_short, 'Different value in your settings: true');
  assert.equal(attribution.current, 'No AI attribution in commits and pull requests: different value in your settings: true (Turn on sets false).');
  assert.equal(attribution.choices.find((choice) => choice.value === 'enable').consequence, 'Replaces your true with false.');
  // A different value is neither on nor off, so all three choices stay.
  assert.deepEqual(attribution.choices.map((choice) => choice.value), ['keep', 'enable', 'disable']);
  assert.match(attribution.whatThisControls, /\{"commit": "", "pr": "", "sessionUrl": false\} yourself, that hides the same and counts as on\./);
  // A false you wrote is off: Turn off is hidden and Turn on writes true.
  const switchRow = row['claude-setting-switch-models-on-flag'];
  assert.equal(switchRow.current_short, 'Off (in your settings)');
  assert.deepEqual(switchRow.choices.map((choice) => [choice.value, choice.consequence]), [
    ['keep', 'Preserve this effective behavior: Switch models without asking when a request is flagged: off (in your settings).'],
    ['enable', 'Sets "switchModelsOnFlag": true in settings.json.'],
  ]);
  // A false you wrote is your off, and a different value is your own: setup keeps both unless you choose Turn on.
  assert.equal(switchRow.recommended, 'keep');
  assert.equal(attribution.recommended, 'keep');
  current.claudeSettings[2] = { ...current.claudeSettings[2], toolkit: true };
  assert.equal(rows()['claude-setting-switch-models-on-flag'].current_short, 'Off (set by setup)');

  // The reader reports the full object form as matching, so the row shows it as on, whole.
  current.claudeSettings[0] = { id: 'attribution', label: 'No AI attribution in commits and pull requests', state: 'owner-value', value: { commit: '', pr: '', sessionUrl: false }, matches: true };
  assert.equal(rows()['claude-setting-attribution'].current_short, 'On (already in your settings)');
  assert.deepEqual(rows()['claude-setting-attribution'].choices.map((choice) => choice.value), ['keep', 'disable']);
  current.claudeSettings[0] = { ...current.claudeSettings[0], value: { commit: '', pr: '' }, matches: false };
  assert.equal(rows()['claude-setting-attribution'].current_short, 'Different value in your settings: {"commit":"","pr":""}');

  // A parent entry that is not an object holds the row on both choices.
  current.claudeSettings[3] = { id: 'agents-md', label: 'Read AGENTS.md as well as CLAUDE.md', state: 'owner-value', value: null, matches: false, blocked: true, detail: 'a parent entry is not an object' };
  const blocked = rows()['claude-setting-agents-md'];
  assert.equal(blocked.current_short, 'Cannot change: a parent entry is not an object');
  assert.deepEqual(blocked.choices.map((choice) => choice.value), ['keep', 'enable', 'disable']);
  for (const choice of blocked.choices.filter((choice) => choice.value !== 'keep')) assert.equal(choice.consequence, 'Nothing changes: setup cannot change this setting because a parent entry is not an object in settings.json.');
  assert.equal(blocked.recommended, 'keep');
  assert.equal(blocked.recommendation_reason, 'Setup could not read this setting, so it writes nothing.');

  // An unreadable file shows on every row and nothing is verified.
  current.claudeSettings = current.claudeSettings.map((entry) => ({ id: entry.id, label: entry.label, state: 'unreadable', detail: 'The Claude Code user settings file is not valid JSON.' }));
  for (const id of CLAUDE_SETTING_ROWS) {
    assert.equal(rows()[id].current_short, 'Could not read', id);
    assert.equal(rows()[id].currentState.verification, 'unverified', id);
    assert.equal(rows()[id].recommended, 'keep', id);
    assert.deepEqual(rows()[id].choices.map((choice) => choice.value), ['keep', 'enable', 'disable'], id);
  }
});

test('each bank talks only about its own app: the Claude Code bank never names Codex and the Codex bank never names Claude', () => {
  for (const [host, specs, other] of [
    ['claude-code', core.setupQuestionClaudeDocumentationSpecs(), /codex/i],
    ['codex', core.setupQuestionDocumentationSpecs(), /claude/i],
  ]) {
    const text = [core.renderSetupQuestionBank(specs), core.renderSetupQuestionBankTerminal(specs), JSON.stringify(specs)].join('\n');
    assert.doesNotMatch(text, other, host);
  }
});

test('Keep Toolkit available in Codex? keeps verification under Keep current when Codex already runs the current Toolkit', () => {
  // The documentation state: the standard update copy, which Codex runs Toolkit from at the same version.
  const plugin = (change = () => {}) => {
    const state = core.documentationFixtureState();
    change(state);
    return core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'codex']), state).find((spec) => spec.id === 'codex-toolkit-plugin');
  };
  const unchanged = plugin();
  assert.equal(unchanged.recommended, 'install');
  assert.deepEqual(unchanged.choices.map((choice) => choice.value), ['install', 'instructions']);
  assert.deepEqual([unchanged.folded_value, unchanged.folded_into], ['keep', 'install']);
  // Keep current retains verification against the source chosen after the bank is shown.
  assert.equal(core.resolveDisplayedChoiceAnswer(unchanged, 'keep'), 'install');
  assert.equal(core.resolveDisplayedChoiceAnswer(unchanged, 'install'), 'install');
  assert.match(unchanged.choices[0].consequence, /checks it against the update source chosen above after you answer/);
  const older = plugin((state) => { state.codexInstall = { ...state.codexInstall, version: '0.9.0', versions: ['0.9.0'], older: true }; });
  assert.equal(older.recommended, 'install');
  assert.deepEqual(older.choices.map((choice) => choice.value), ['keep', 'install', 'instructions']);
});

test('--claude-settings answers all four Claude Code setting rows and --claude-setting answers one', () => {
  const choices = (argv) => {
    const { setupChoices } = core.parseArgs(['--plan', '--host', 'claude-code', ...argv]);
    return ['claudeSettingAttribution', 'claudeSettingCrossSessionInbound', 'claudeSettingSwitchModelsOnFlag', 'claudeSettingAgentsMd'].map((key) => setupChoices[key]);
  };
  assert.deepEqual(choices([]), ['', '', '', '']);
  assert.deepEqual(choices(['--claude-settings', 'enable']), ['enable', 'enable', 'enable', 'enable']);
  // The single-row flag wins whichever comes first.
  assert.deepEqual(choices(['--claude-setting', 'agents-md=keep', '--claude-settings', 'enable']), ['enable', 'enable', 'enable', 'keep']);
  assert.deepEqual(choices(['--claude-setting=attribution=disable', '--claude-setting', 'switch-models-on-flag=enable']), ['disable', '', 'enable', '']);
  assert.throws(() => core.parseArgs(['--plan', '--claude-setting', 'theme=enable']), /Unsupported --claude-setting name: theme/);
  assert.throws(() => core.parseArgs(['--plan', '--claude-setting', 'attribution=maybe']), /Unsupported --claude-setting choice: maybe/);
  assert.throws(() => core.parseArgs(['--plan', '--claude-setting', 'attribution']), /Unsupported --claude-setting choice/);
  assert.throws(() => core.parseArgs(['--plan', '--claude-setting', 'attribution=keep=x']), /Unsupported --claude-setting value/);

  // Applying hands each row's answer to its own setting; an unanswered row is kept.
  let received;
  const args = core.parseArgs(['--plan', '--host', 'claude-code', '--claude-setting', 'agents-md=enable']);
  core.applyClaudeUserSettings(args, { apply: (map) => { received = map; return []; } });
  assert.deepEqual(received, { attribution: 'keep', 'cross-session-inbound': 'keep', 'switch-models-on-flag': 'keep', 'agents-md': 'enable' });
});

// Closure matrix: source-dependent rows must retain the action that follows the final source.
// Cover an unchanged source, an explicit custom source and a source chosen after the bank is shown.
test('source-dependent Keep current rows retain verification and source-following actions', async () => {
  for (const host of ['codex', 'claude-code']) {
    for (const sourceMode of ['explicit-custom', 'unchanged', 'answered-custom']) {
      const current = core.documentationFixtureState();
      const source = current.managed.currentPath;
      const custom = path.resolve(repoRoot, '..', 'approved-other-update-copy');
      current.claudePluginInstall = { installed: true, enabled: true, recordCurrent: true, version: '9.9.9', runningRoot: source };
      current.nativePlugin = { status: 'verification-deferred', manifest_version: '9.9.9' };
      const pluginKey = host === 'codex' ? 'codexPluginBehavior' : 'claudePluginBehavior';
      const pluginId = host === 'codex' ? 'codex-toolkit-plugin' : 'claude-toolkit-plugin';
      const args = core.parseArgs(['--execute', '--host', host,
        ...(sourceMode === 'explicit-custom' ? ['--repo-root', custom, `--${host === 'codex' ? 'codex' : 'claude'}-plugin-behavior`, 'install'] : [])]);
      const rows = core.setupQuestionSpecs(args, current);
      if (sourceMode === 'explicit-custom') assert.equal(args.setupChoices[pluginKey], 'install', 'an explicit source selection must not drop plugin checks');
      for (const [id, action] of [[pluginId, 'install']]) {
        const row = rows.find((row) => row.id === id);
        const label = `${host}/${sourceMode}/${id}`;
        assert.deepEqual([row.folded_value, row.folded_into], ['keep', action], label);
        assert.equal(row.choices[0].label, 'Keep current', label);
        for (const answer of ['A', 'keep', action]) assert.equal(core.resolveDisplayedChoiceAnswer(row, answer), action, `${label}/${answer}`);
      }
      const reference = rows[0].presentation.bank_reference;
      const updateSource = rows.find((row) => row.id === 'update-source');
      const customChoice = updateSource.choices.find((choice) => choice.value === 'custom');
      const answers = sourceMode === 'answered-custom'
        ? [`${reference}: ${updateSource.presentation.question_ref}=${customChoice.presentation_ref}`, custom]
        : [host === 'codex' ? 'all recommended' : 'yes'];
      const ask = () => core.answerSetupQuestionBank(args, current, {
        isTTY: true,
        createReadlineInterface: () => ({
          question: async () => sourceMode === 'explicit-custom' && host === 'codex' ? '' : answers.shift(),
          close() {},
        }),
        write: () => true,
      });
      // Claude Code asks one question, so a custom location chosen in it needs its path from the flag.
      if (host === 'claude-code' && sourceMode === 'answered-custom') {
        await assert.rejects(ask(), /That choice needs a value: run setup again with --repo-root <path>/);
        continue;
      }
      const result = await ask();
      assert.equal(result.stopped_for_answers, false);
      core.setupQuestionSpecs(args, current);
      core.applySetupChoices(args, current);
      assert.equal(args.setupChoices[pluginKey], 'install', `${host}/${sourceMode}: plugin verification retained`);
      assert.equal(args.repoRoot, sourceMode === 'unchanged' ? source : custom);
    }
  }
});

test('both banks put Keep current first and keep the other choices in their original relative order', () => {
  const originalOrder = {
    managedCheckout: ['default', 'keep', 'custom'],
    updateReports: ['enable', 'disable', 'keep'],
    updateReportRetention: ['default', 'custom', 'keep'],
    codexDocLimit: ['enable', 'disable', 'keep'],
    codexHelperCapacity: ['one-helper', 'root-only', 'custom', 'keep', 'migrate', 'remove'],
    codexPluginAutoRefresh: ['enable', 'disable', 'keep'],
    codexPluginBehavior: ['install', 'instructions', 'keep'],
    claudeTopology: ['root-only', 'broader-native', 'keep'],
    claudePluginBehavior: ['install', 'instructions', 'keep'],
    antigravitySkills: ['copy', 'remove', 'keep'],
  };
  for (const specs of [core.setupQuestionDocumentationSpecs(), core.setupQuestionClaudeDocumentationSpecs()]) {
    for (const row of answerable(specs)) {
      const keep = row.choices.find((choice) => choice.label === 'Keep current');
      if (!keep) continue;
      assert.equal(row.choices[0], keep, row.id);
      assert.equal(keep.presentation_ref, 'A', row.id);
      assert.equal(core.resolveDisplayedChoiceAnswer(row, 'a'), keep.value, row.id);
      const others = row.choices.slice(1).map((choice) => choice.value);
      const original = row.key.startsWith('claudeSetting') ? ['enable', 'disable', 'keep'] : originalOrder[row.key];
      assert.deepEqual(others, original.filter((value) => others.includes(value)), row.id);
      for (const choice of row.choices) {
        assert.equal(core.resolveDisplayedChoiceAnswer(row, choice.presentation_ref), choice.value, row.id);
        assert.equal(core.resolveDisplayedChoiceAnswer(row, choice.value), choice.value, row.id);
      }
      assert.equal(core.resolveDisplayedChoiceAnswer(row, ''), row.recommended, row.id);
    }
    // Both apps offer the Antigravity copy when Antigravity is on this computer.
    assert.ok(specs.some((row) => row.id === 'antigravity-skills'), specs[0].presentation.host);
    assert.ok(specs.filter((row) => /toolkit-plugin|claude-setting|antigravity-skills/.test(row.id)).every((row) => row.section === 'Toolkit in your coding apps'));
  }
});

test('Codex helper Skip remains a Keep current alias with migration and removal limited to matching blocks', () => {
  for (const argv of [['--codex-helper-capacity', 'skip'], ['--codex-helper-capacity=skip'], ['--codex-delegation-control', 'skip']]) {
    assert.equal(core.parseArgs(argv).setupChoices.codexHelperCapacity, 'keep', argv.join(' '));
  }
  for (const [ownership, status, migrate, remove] of [
    ['', 'unconfigured', false, false],
    ['user-owned', 'configured', false, false],
    ['toolkit-managed-v2', 'configured', false, true],
    ['toolkit-managed-v1', 'migration-required', true, true],
  ]) {
    const current = core.documentationFixtureState();
    current.delegation = { ownership, status, helper_count: 1, detail: 'Fixture helper capacity.' };
    const row = core.setupQuestionSpecs(core.parseArgs(['--plan']), current).find((row) => row.id === 'codex-helper-capacity');
    assert.equal(row.choices.some((choice) => choice.value === 'skip'), false);
    assert.equal(core.resolveDisplayedChoiceAnswer(row, 'SKIP'), 'keep');
    assert.equal(row.choices.some((choice) => choice.value === 'migrate'), migrate, ownership);
    assert.equal(row.choices.some((choice) => choice.value === 'remove'), remove, ownership);
  }
});

test('TTY all recommended and changed-only commands execute after exactly one complete bank', async () => {
  const all = await runInjectedTTY(['all recommended']);
  assert.equal(all.result.answer_source, 'interactive all recommended');
  assert.equal((all.bank.match(/setup-toolkit-question-bank:begin/g) || []).length, 1);
  assert.equal((all.bank.match(/setup-toolkit-question-bank:complete/g) || []).length, 1);
  assert.match(all.bank, /enter either:[\s\S]*all recommended[\s\S]*press Enter to answer questions one at a time/i);

  const specs = core.setupQuestionSpecs(core.parseArgs(['--execute', '--host', 'codex']), injectedState());
  const reports = specs.find((row) => row.id === 'update-reports');
  const off = reports.choices.find((choice) => choice.value === 'disable');
  const changed = await runInjectedTTY([`${reports.presentation.question_ref}=${off.presentation_ref}`]);
  assert.equal(changed.result.answer_source, 'interactive recommended except listed changes');
  assert.equal(changed.args.setupChoices.updateReports, 'disable');
});

test('TTY blank enters one-at-a-time mode and invalid answers are re-prompted', async () => {
  // Keep current is A when available; use the recommendation's displayed letter.
  const updateSource = core.setupQuestionSpecs(core.parseArgs(['--execute', '--host', 'codex']), injectedState()).find((row) => row.id === 'update-source');
  const recommendedLetter = updateSource.presentation.recommended_choice_ref;
  const journey = await runInjectedTTY(['', 'Z', recommendedLetter, 'disable', 'default', 'enable', 'keep', 'enable']);
  assert.equal(journey.result.answer_source, 'interactive');
  assert.match(journey.prompts[0], /all recommended/);
  assert.match(journey.prompts[1], /1\.1 Update source/);
  assert.ok(journey.prompts[1].includes(`Enter=${recommendedLetter}`));
  assert.match(journey.prompts[2], /1\.1 Update source/);
  assert.match(journey.prompts[3], /1\.2 Update reports/);
  assert.equal(journey.args.setupChoices.managedCheckout, 'default');
  assert.equal(journey.args.setupChoices.updateReports, 'disable');
  assert.equal(journey.remaining.length, 0);
});

test('TTY one-at-a-time "all recommended" applies the recommendation to that question and the rest', async () => {
  const enters = await runInjectedTTY(['', ...Array(20).fill('')]);
  const updateSource = core.setupQuestionSpecs(core.parseArgs(['--execute', '--host', 'codex']), injectedState()).find((row) => row.id === 'update-source');
  const rest = await runInjectedTTY(['', updateSource.presentation.recommended_choice_ref, 'disable', 'allrecommended.']);
  assert.equal(rest.remaining.length, 0);
  assert.match(rest.prompts[1], /1\.1 Update source .*"all recommended" for the rest/);
  assert.equal(rest.prompts.length, 4, 'no question is asked after "all recommended"');
  assert.equal(rest.args.setupChoices.updateReports, 'disable');
  for (const [key, value] of Object.entries(enters.args.setupChoices)) {
    if (key !== 'updateReports') assert.equal(rest.args.setupChoices[key], value, key);
  }
});

test('TTY malformed concise input can be corrected and secondary details are collected', async () => {
  const corrected = await runInjectedTTY(['1.2=B, 1.2=C', '9.9=A', '1.2=B,, 2.1=A', '1.2=B']);
  assert.equal(corrected.args.setupChoices.updateReports, 'disable');
  assert.equal(corrected.prompts.filter((prompt) => /all recommended/.test(prompt)).length, 4);

  const rows = core.setupQuestionSpecs(core.parseArgs(['--execute', '--host', 'codex']), injectedState());
  const updateSource = rows.find((row) => row.id === 'update-source');
  const customSource = updateSource.choices.find((choice) => choice.value === 'custom');
  const customPath = path.resolve(repoRoot, '..', 'tty-approved-custom-source');
  const sourceJourney = await runInjectedTTY([
    `${updateSource.presentation.question_ref}=${customSource.presentation_ref}`,
    customPath,
  ]);
  assert.equal(sourceJourney.args.repoRoot, customPath);

  const retention = rows.find((row) => row.id === 'report-retention');
  const customRetention = retention.choices.find((choice) => choice.value === 'custom');
  const retentionJourney = await runInjectedTTY([
    `${retention.presentation.question_ref}=${customRetention.presentation_ref}`,
    'not-a-day-count',
    '14',
  ]);
  assert.equal(retentionJourney.args.updateReportRetentionDays, 14);
  assert.equal(retentionJourney.args.updateReportRetentionDaysExplicit, true);
  assert.equal(retentionJourney.prompts.filter((prompt) => /Report retention duration in days/.test(prompt)).length, 2);
});

test('the removed rule-refresh PR merge question and its flags are gone', () => {
  const current = stateWithManaged(managedState());
  const rows = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'codex']), current);
  assert.equal(rows.some((spec) => spec.id === 'refresh-pr-auto-merge' || /rule-refresh/i.test(spec.title)), false);
  for (const flag of ['--enable-refresh-pr-auto-merge', '--disable-refresh-pr-auto-merge', '--keep-refresh-pr-auto-merge']) {
    assert.throws(() => core.parseArgs(['--plan', flag]), /Unknown|unsupported|argument/i, flag);
  }
});

test('the Codex instruction limit question is recommended on, explains the edit and passes the bridge flag', () => {
  const current = stateWithManaged(managedState());
  const row = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', 'codex']), current).find((spec) => spec.id === 'codex-instruction-limit');
  assert.equal(row.section, 'Updates and reports');
  assert.equal(row.recommended, 'enable');
  assert.deepEqual(row.choices.map((choice) => choice.label), ['Keep current', 'Raise it', 'Leave it']);
  assert.match(row.whatThisControls, /never changes 0 \(project docs off\) or a value of 65536 or more/);
  assert.match(row.whatThisControls, /--remove` puts the previous value back/);
  assert.equal(row.currentState.verification, 'state-derived');
  assert.match(row.current, /No choice is recorded, so Toolkit leaves Codex's instruction limit alone/);
  // Claude Code setup does not ask; its plan keeps the stored choice.
  const claudeArgs = core.parseArgs(['--plan', '--host', 'claude-code']);
  assert.equal(core.setupQuestionSpecs(claudeArgs, current).some((spec) => spec.id === 'codex-instruction-limit'), false);
  assert.equal(core.setupPlan({ host: 'claude-code', setupChoices: claudeArgs.setupChoices }).preferences.raise_codex_instruction_limit, 'keep');
  for (const flag of ['--enable-codex-doc-limit', '--disable-codex-doc-limit']) {
    const args = core.parseArgs(['--plan', flag]);
    assert.ok(JSON.stringify(core.setupPlan({ host: 'codex', setupChoices: args.setupChoices })).includes(flag), flag);
  }
  const kept = core.parseArgs(['--plan', '--keep-codex-doc-limit']);
  assert.equal(JSON.stringify(core.setupPlan({ host: 'codex', setupChoices: kept.setupChoices })).includes('codex-doc-limit'), false);
});

test('explain shows the full text of one question, numbered as in the whole bank', () => {
  const rows = allRows();
  const text = core.renderQuestionRows(rows, '1.2');
  assert.match(text, /^## 1\. Updates and reports\n\n### 1\.2 Update reports\n/);
  assert.match(text, /\*\*What this controls:\*\*/);
  assert.equal((text.match(/^### /gm) || []).length, 1);
  assert.equal(core.renderQuestionRows(rows, '9.9'), '');
  assert.equal(core.parseArgs(['--explain', '1.2']).explain, '1.2');
  assert.equal(core.parseArgs(['--explain=1.2']).plan, true);
});

test('an empty --explain is refused', () => {
  assert.throws(() => core.parseArgs(['--explain']), /--explain needs a question number/);
  assert.throws(() => core.parseArgs(['--explain=']), /--explain needs a question number/);
});

// Automatic updates are always on, so setup asks nothing about them and the old switches are unknown.
test('automatic updates have no setup question, and the removed switches are unknown arguments', () => {
  for (const host of ['codex', 'claude-code']) {
    const rows = core.setupQuestionSpecs(core.parseArgs(['--plan', '--host', host]), core.documentationFixtureState());
    assert.equal(rows.some((row) => row.id === 'automatic-updates' || row.key === 'repoAutoUpdate'), false, host);
  }
  for (const flag of ['--enable-repo-auto-update', '--disable-repo-auto-update', '--skip-repo-auto-update', '--keep-repo-auto-update', '--write-repo-auto-update']) {
    assert.throws(() => core.parseArgs(['--plan', flag]), /Unknown argument/, flag);
  }
});

test('setup records the managed checkout as the update source with the bridge, never with the removed bridge switches', () => {
  const args = core.parseArgs(['--plan', '--host', 'codex']);
  const plan = core.setupPlan({
    host: 'codex',
    repoRoot: path.resolve(repoRoot, '..', 'managed-copy'),
    repoBranch: args.repoBranch,
    repoRemote: args.repoRemote,
    setupChoices: args.setupChoices,
  });
  const bridge = plan.steps.find((step) => step.id === 'bridge_preferences');
  const command = bridge.commands.find((line) => /toolkit-local-bridge\.cjs --repo-path /.test(line));
  assert.ok(command, bridge.commands.join('\n'));
  assert.match(command, /--repo-branch main --repo-remote \S+ --enable-auto-sync --write$/);
  assert.doesNotMatch(bridge.commands.join('\n'), /--enable-repo-auto-update|--disable-repo-auto-update/);
});
