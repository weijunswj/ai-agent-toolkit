'use strict';

// Default-branch protection for a Toolkit-governed (ENABLED) github.com repository. The reconciler
// treats "CI green" as every check named in the programme binding (`required_checks` in
// .github/toolkit-programme.json) passing at the head, so the default branch must require exactly
// those checks, and a passing check must never hide a failing or pending one:
//
//   P1 required checks match: the required status checks on the default branch (every active
//      ruleset rule plus classic branch protection) are exactly the binding's `required_checks`.
//   P2 pinned source: each required check is pinned to GitHub Actions (app 15368, ruleset
//      `integration_id` or classic `app_id`), so a job of the same name in another app (or a commit
//      status) cannot satisfy it. A pin to another app is drift: Toolkit's readers count a pass only
//      from GitHub Actions, and only that job is checked by P3 and P4.
//   P3 one producer: exactly one job across .github/workflows yields each required name. A job
//      named by an expression that could produce the name leaves P3 unverified.
//   P4 no masking: that job's workflow runs on every pull request to the default branch (no path
//      filters, no branch filter that leaves the default branch out), and its `if:` is absent or
//      exactly `always()` or `!cancelled()` (GitHub reports a skipped job as success, so any other
//      condition can pass the check without running it). A job with `needs` must run `always()` or
//      `!cancelled()` and have a step whose exit code is the declared aggregate command's: no step
//      `if`, `continue-on-error`, custom shell or working directory, `TEST_LEGS: ${{ toJSON(needs) }}`,
//      and a script of plain `node <file>.cjs` lines ending with `node repo/scripts/run-tests.cjs
//      --verify-ci` or `--verify-jobs <set>`, each of which fails unless every needed job succeeded
//      (see aggregateProblem). A governed copy of Toolkit's test workflow runs the same command from
//      the Toolkit it checks out at a pinned commit (`node .toolkit/repo/scripts/run-tests.cjs`); that
//      form counts only beside the job's own checkout of the Toolkit repository at a full commit SHA
//      into .toolkit, before the step, with no `if`, continue-on-error or other inputs, every step's
//      path readable, and no other step writing into .toolkit or, after it, the workspace root or a
//      path pattern (see toolkitCheckoutProblem). The repository's own
//      `repo/scripts/run-tests.cjs` counts in any repository: P4 proves the wiring, and that script is
//      the repository's own code under its own review, like the tests it checks. Without one, P4 is
//      unverified, never conformant.
//   P7 one run per commit: that job's workflow runs only on pull requests (`pull_request` or
//      `pull_request_target`, not both), the merge queue (`merge_group`) and pushes to exactly one
//      branch, the default branch or `main` (the form Toolkit's templates ship, accepted where the
//      default branch is another one; there a branch named main would also get push runs). Both pull
//      request events together, or any other trigger (a push to every or another branch, a tag push,
//      `workflow_dispatch`, `schedule`, `workflow_run` or any other event), can give a pull request's
//      commit a second run of the same check, and one run can hide the other; it is drift. A push
//      filter this check does not read, an empty branch list, or a branch other than main while the
//      default branch is unknown is unverified. Like P3 and P4 it is a workflow problem for the
//      repository's controller, and it never holds back Toolkit's ruleset.
//
// The job P3 places is also the only one whose pass Toolkit's merge readers count: requiredCheckProducers
// gives each required name its one producing workflow file (producersOf, the loop P3 uses), and the
// required-checks reader passes a name only when that file's run exists and passed.
//
// The workflow reader is default-deny: it follows only a plain subset of YAML (see
// strictSubsetProblem), and a workflow with any line outside it makes P3, P4 and P7 unverified.
//   P5 merge commits only: the default branch allows only merge commits (ruleset
//      `allowed_merge_methods`, the most restrictive across rulesets, else the repository settings).
//   P6 up to date: a required status checks rule (any active ruleset, or classic protection)
//      requires the head to contain the default branch's tip before merging, so what was checked
//      at the head is what lands; without it a merge onto a moved branch can bring back or drop
//      changes no check saw (a merge train's eject revert can delete work that reached the branch).
//
// P1, P2, P5 and P6 ask GitHub through the signed-in `gh` CLI (GET /repos/{slug}, the active rules for
// the default branch, classic branch protection, which needs admin, and the repository's rulesets,
// to find the one Toolkit names); P3 and P4 read the workflow files at the merged default-branch
// commit the binding was read from (readMergedWorkflows), as does P7. `--offline` checks P3, P4 and P7 only. Nothing here writes, except
// `ghProtectionRulesetWriter`, which only `toolkit governance migrate` calls after the owner's typed
// yes; it creates or updates the one ruleset Toolkit names and never touches any other.
//
// Within that subset, a job named by an expression, a matrix job and a reusable workflow call
// produce names the reader does not try to predict: any of them whose name could come out as a
// required check (GitHub adds " (values)" to a matrix job and " / <called job>" to a reusable
// call, and a skipped one reports under its bare name) leaves P3 unverified. So does a job whose
// name differs from a required check only in letter case, or a quoted name with spaces at either
// end, since this check does not rely on how GitHub compares or trims names.
//
// Known limits: P3 counts the jobs in workflow files only. Checks that GitHub-managed workflows
// report without a file (CodeQL default setup's `Analyze (<language>)`), and check runs or
// statuses a step posts with a token that can write them, are not counted.

const childProcess = require('node:child_process');

const { resolvePathExecutable } = require('./claude-process-launch.cjs');
const { TOOLKIT_REPOSITORY, TOOLKIT_PATH } = require('./toolkit-cloud-workflows-render.cjs');
const governance = require('./toolkit-governance-state.cjs');
const { ghFailure, untouched } = require('./toolkit-governance-ruleset.cjs');

const GH_TIMEOUT_MS = 15000;
const MAX_OUTPUT = 1024 * 1024;
const MAX_WORKFLOW_BYTES = 512 * 1024;
const GITHUB_ACTIONS_APP_ID = 15368;
const RULESET_NAME = 'Toolkit: protected default branch';
// The checks read from GitHub's settings; P3, P4 and P7 read the workflow files.
const SETTINGS_CHECKS = Object.freeze(['P1', 'P2', 'P5', 'P6']);
const PR_EVENTS = Object.freeze(['pull_request', 'pull_request_target']);
// P7: the events that give a commit no second run of a check (a pull request's runs, and the merge
// queue's own commit), the push filters it reads, and the branch Toolkit's templates push-trigger on.
const ONE_RUN_EVENTS = Object.freeze([...PR_EVENTS, 'merge_group']);
const PUSH_FILTERS = Object.freeze(['branches', 'branches-ignore', 'tags', 'tags-ignore', 'paths', 'paths-ignore']);
const TEMPLATE_BRANCH = 'main';
// The declared aggregate commands: this repository's own checks that fail unless every needed job
// succeeded, reading the needs results from TEST_LEGS: `--verify-ci` (the leg summaries too) and
// `--verify-jobs <set>` (every job in needs succeeded and the set's jobs are there; a set the runner
// does not know exits 2, so the step still fails). The script is the repository's own, or the pinned
// Toolkit's under .toolkit/ (group 1), which needs the job's Toolkit checkout (toolkitCheckoutProblem).
const AGGREGATE_LINE = /^node\s+(\.toolkit\/)?repo\/scripts\/run-tests\.cjs\s+(?:--verify-ci(?:\s+(?:[A-Za-z0-9_./:@%+,=-]+|"[A-Za-z0-9_./:@%+,=$ -]*"))?|--verify-jobs\s+[a-z][a-z0-9-]*)$/;
const AGGREGATE_ENV = 'TEST_LEGS';
const PASSES_NEEDS = /^\$\{\{\s*toJSON\(\s*needs\s*\)\s*\}\}$/;
// A plain command line: `node <file>.cjs` and literal arguments, nothing a shell would treat
// specially (no operators, redirections, substitutions, expressions or unquoted variables).
const ARGUMENT = '(?:--?[A-Za-z0-9][A-Za-z0-9-]*(?:=[A-Za-z0-9_./:@%+,-]*)?|[A-Za-z0-9_./:@%+,=][A-Za-z0-9_./:@%+,=-]*|"[A-Za-z0-9_./:@%+,=$ -]*")';
const PLAIN_LINE = new RegExp(`^node\\s+(?:\\.toolkit/)?[A-Za-z0-9_][A-Za-z0-9_./-]*\\.c?js(?:\\s+${ARGUMENT})*$`);
// The Toolkit checkout the .toolkit/ aggregate needs: actions/checkout pinned to a full commit SHA,
// checking out the Toolkit repository at a full commit SHA.
const PINNED_CHECKOUT = /^actions\/checkout@[0-9a-f]{40}$/;
const FULL_SHA = /^[0-9a-f]{40}$/;
// Any version of actions/checkout or actions/download-artifact (GitHub names ignore letter case): with
// no path each writes the workspace root. Another action with no path is outside the wiring model,
// like a `run` step. The only inputs the Toolkit checkout may set.
const ROOT_DEFAULT_ACTION = /^actions\/(?:checkout|download-artifact)@/i;
// A path pattern (actions/cache and others take globs) can match .toolkit whatever the folder its text
// names: `*`, `?` or `[`; a backslash, the pattern's escape on Linux (`.\toolkit` reads `.toolkit`);
// or a second leading `!`, spaces between them included, since each further leading `!` flips the one
// before it, so `!!.toolkit` includes `.toolkit` again. A single leading `!` before a plain path only
// leaves files out, so it writes nothing.
const PATH_PATTERN = /[*?[\\]|^!\s*!/;
const TOOLKIT_CHECKOUT_INPUTS = Object.freeze(['repository', 'ref', 'path', 'persist-credentials']);
// Shells under which the script's last command decides the step's result.
const PLAIN_SHELLS = Object.freeze(['bash', 'pwsh', 'sh']);
// Environment that changes how node or the shell starts.
const STARTUP_ENV = /^(?:PATH|BASH_ENV|ENV|NODE_[A-Z_]*)$/i;
// The only job conditions that cannot skip the job on a pull request while its run goes on. Toolkit's own
// aggregates use always(), which a cancelled run cannot skip either. !cancelled() stays accepted: a job
// GitHub cancels under it reports cancelled, which does not pass a required check.
const SAFE_IF = /^(?:\$\{\{\s*)?(?:always\(\)|!\s*cancelled\(\))(?:\s*\}\})?$/;

// ---- workflow files (P3, P4) ------------------------------------------------------------------

function unquote(value) {
  const text = String(value).trim();
  if (text.length >= 2 && ((text[0] === '"' && text.at(-1) === '"') || (text[0] === "'" && text.at(-1) === "'"))) return text.slice(1, -1);
  return text;
}

function stripComment(line) {
  let quote = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) { if (char === quote) quote = null; continue; }
    if (char === '"' || char === "'") quote = char;
    else if (char === '#' && (index === 0 || line[index - 1] === ' ' || line[index - 1] === '\t')) return line.slice(0, index);
  }
  return line;
}

function inlineList(value) {
  const text = String(value).trim();
  if (!text.startsWith('[') || !text.endsWith(']')) return null;
  return text.slice(1, -1).split(',').map(unquote).filter(Boolean);
}

// The lines of `text` as { indent, text, raw }, blank and comment-only lines dropped.
function significantLines(text) {
  return String(text).replace(/\r\n/g, '\n').split('\n').map(raw => {
    const clean = stripComment(raw).trimEnd();
    return { indent: clean.length - clean.trimStart().length, text: clean.trim(), raw };
  }).filter(line => line.text.length > 0);
}

// The direct children of the mapping that starts after line `start` (exclusive) at a deeper indent:
// [{ key, value, index, end }], where value is the scalar after the colon and end is exclusive.
function children(lines, start, end) {
  const first = lines.slice(start, end).find(Boolean);
  if (!first) return [];
  const indent = first.indent;
  const out = [];
  for (let index = start; index < end; index += 1) {
    const line = lines[index];
    if (line.indent < indent) break;
    if (line.indent !== indent || line.text.startsWith('- ')) continue;
    const match = KEY_LINE.exec(line.text);
    if (!match) continue;
    // An empty flow mapping (`{}`) holds nothing: the strict subset lets it through only where the
    // reader reads a mapping or never reads the value, so it reads as a field with no children.
    const written = match[4] === undefined ? '' : match[4];
    const value = EMPTY_FLOW_MAPPING.test(written.trim()) ? '' : written;
    let stop = index + 1;
    while (stop < end && lines[stop].indent > indent) stop += 1;
    // An indentless list after `key:`: its items sit at the key's own indent and belong to the key.
    if (!written.trim() && stop === index + 1) {
      while (stop < end && (lines[stop].indent > indent || (lines[stop].indent === indent && lines[stop].text.startsWith('- ')))) stop += 1;
    }
    out.push({ key: match[1] || match[2] || match[3], value, index, end: stop });
  }
  return out;
}

// An empty flow mapping, `{}` or `{ }`.
const EMPTY_FLOW_MAPPING = /^\{ *\}$/;

function blockList(lines, entry) {
  const inline = inlineList(entry.value);
  if (inline) return inline;
  if (entry.value && !['|', '>'].includes(entry.value.trim())) return [unquote(entry.value)];
  // Nested and indentless items alike sit inside the key's range (see children).
  return lines.slice(entry.index + 1, entry.end).filter(line => line.text.startsWith('- ')).map(line => unquote(line.text.slice(2)));
}

// A scalar field's value; a block scalar (`|` or `>`) is its lines joined by `joiner`. A plain or
// quoted scalar that continues on the next lines (YAML folds them into one) is null: unreadable.
function scalarValue(lines, entry, joiner = ' ') {
  if (/^[|>][+-]?$/.test(entry.value.trim())) return lines.slice(entry.index + 1, entry.end).map(line => line.text).join(joiner).trim();
  if (entry.end > entry.index + 1) return null;
  return unquote(entry.value);
}

// A mapping field's entries as { key: value } (values may be null), or null for a flow mapping.
function mapping(lines, entry) {
  if (!entry) return {};
  if (entry.value.trim()) return null;
  return Object.fromEntries(children(lines, entry.index + 1, entry.end).map(item => [item.key, scalarValue(lines, item)]));
}

// A step's `with` inputs as { key: value } with each key lowercased, as the runner reads them (it
// sets INPUT_<KEY> case-insensitively), or null for a flow mapping or for two keys that differ only
// in letter case (which one the action gets cannot be told). The strict subset skips a block scalar
// there unread, so such an input's value is null: unreadable, never its text.
function stepInputs(lines, entry) {
  if (!entry) return {};
  if (entry.value.trim()) return null;
  const values = {};
  for (const item of children(lines, entry.index + 1, entry.end)) {
    const key = item.key.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(values, key)) return null;
    values[key] = /^[|>]/.test(item.value.trim()) ? null : scalarValue(lines, item);
  }
  return values;
}

// The steps of a job as [{ run, run_style, env, if, continue_on_error, shell, working_directory, uses,
// action, with }] (comments stripped; action is the uses value, with its inputs as { key: value }, or
// null when unreadable), or [] when it has none.
function readSteps(lines, stepsEntry) {
  if (!stepsEntry) return [];
  if (stepsEntry.value.trim()) return null;
  const body = lines.slice(stepsEntry.index + 1, stepsEntry.end);
  if (!body.length) return [];
  const itemIndent = body[0].indent;
  const steps = [];
  for (let index = 0; index < body.length; index += 1) {
    const line = body[index];
    if (line.indent !== itemIndent || !line.text.startsWith('- ')) continue;
    let stop = index + 1;
    while (stop < body.length && !(body[stop].indent <= itemIndent)) stop += 1;
    // Re-indent the item's first line so its keys line up with the rest of the item.
    const item = [{ indent: itemIndent + 2, text: line.text.slice(2).trim(), raw: line.raw }, ...body.slice(index + 1, stop)];
    const fields = children(item, 0, item.length);
    const field = key => fields.find(entry => entry.key === key);
    const run = field('run');
    steps.push({
      run: run ? scalarValue(item, run, '\n') : null,
      run_style: run ? (/^\|[+-]?$/.test(run.value.trim()) ? 'literal' : /^[|>]/.test(run.value.trim()) ? 'other' : 'plain') : null,
      env: mapping(item, field('env')),
      if: field('if') ? field('if').value : null,
      continue_on_error: field('continue-on-error') ? continueOnError(field('continue-on-error')) : undefined,
      shell: field('shell') ? scalarValue(item, field('shell')) : undefined,
      working_directory: Boolean(field('working-directory')),
      uses: Boolean(field('uses')),
      action: field('uses') ? scalarValue(item, field('uses')) : null,
      with: stepInputs(item, field('with')),
    });
    index = stop - 1;
  }
  return steps;
}

// `defaults.run` of a workflow or job: { shell, working_directory }, or null when unreadable.
function runDefaults(lines, entry) {
  if (!entry) return { shell: undefined, working_directory: false };
  const defaults = children(lines, entry.index + 1, entry.end);
  if (entry.value.trim()) return null;
  const run = defaults.find(item => item.key === 'run');
  if (!run) return { shell: undefined, working_directory: false };
  const values = mapping(lines, run);
  if (!values) return null;
  // A shell that is present but unreadable is not "no shell".
  if ('shell' in values && values.shell === null) return null;
  return { shell: values.shell, working_directory: 'working-directory' in values };
}

// `continue-on-error` is off only when written as the plain `false`; a quoted or block `false` is a
// string, so it counts as set, like any other value.
function continueOnError(entry) {
  return entry.value.trim() === 'false' && entry.end === entry.index + 1 ? 'false' : 'set';
}

// Absent is undefined; present but unreadable is null, and counts as set.
const notFalse = value => value !== undefined && value !== 'false';

// The folder a step input `path` puts files in, relative to the workspace and lowercased ('' for the
// workspace root), or null when it cannot be told from the text: an expression, an absolute or home
// path, a YAML null spelling, surrounding spaces, or a path that climbs out of the workspace.
function workspaceFolder(value) {
  const text = value.replace(/\\/g, '/');
  if (text !== text.trim() || YAML_NULL.test(text) || text.includes('${{') || /^(?:\/|~|[A-Za-z]:)/.test(text)) return null;
  const parts = [];
  for (const part of text.split('/')) {
    if (part === '..') { if (!parts.length) return null; parts.pop(); }
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/').toLowerCase();
}

// Why the step at `index` of `steps`, ending with the pinned Toolkit's aggregate command, may not run
// the Toolkit's own code, or null when it does. Every action step's `path` must be readable, and
// where it resolves to (see workspaceFolder) is where that step writes; actions/checkout or
// actions/download-artifact with no path writes the workspace root, which can replace or write into
// .toolkit too. Exactly one step writes into .toolkit or a folder below it, before the aggregate
// step, and it is actions/checkout pinned to a full commit SHA, with no `if` or continue-on-error,
// checking out the Toolkit repository at a full commit SHA into exactly .toolkit with no inputs but
// TOOLKIT_CHECKOUT_INPUTS (so no other server, token or sparse checkout); no step after it writes
// the workspace root or has a path pattern (PATH_PATTERN). A pattern before it is replaced by it.
function toolkitCheckoutProblem(steps, index) {
  const actions = steps.map((step, at) => ({ step, at })).filter(({ step }) => step.uses);
  if (actions.some(({ step }) => step.with === null || step.with.path === null || typeof step.action !== 'string')) return 'a step\'s `uses` or `with` could not be read, so the Toolkit checkout cannot be confirmed';
  const placed = actions.map(({ step, at }) => ({ step, at, pattern: 'path' in step.with && PATH_PATTERN.test(step.with.path),
    folder: 'path' in step.with ? workspaceFolder(step.with.path) : ROOT_DEFAULT_ACTION.test(step.action) ? '' : undefined }));
  if (placed.some(({ folder }) => folder === null)) return 'a step\'s path cannot be placed (an expression, an absolute path, a null or a path outside the workspace), so the Toolkit checkout cannot be confirmed';
  const into = placed.filter(({ folder }) => typeof folder === 'string' && (folder === TOOLKIT_PATH || folder.startsWith(`${TOOLKIT_PATH}/`)));
  if (!into.length) return `no step checks out the Toolkit (${TOOLKIT_REPOSITORY} at a full commit SHA into ${TOOLKIT_PATH}) for the aggregate step's ${TOOLKIT_PATH}/ command`;
  if (into.length > 1) return `${into.length} steps check out into ${TOOLKIT_PATH}, so the Toolkit checkout the aggregate step runs cannot be confirmed`;
  const [{ step, at }] = into;
  if (at > index) return `the Toolkit checkout into ${TOOLKIT_PATH} comes after the aggregate step`;
  if (!PINNED_CHECKOUT.test(step.action)) return `the step that checks out into ${TOOLKIT_PATH} is not actions/checkout pinned to a full commit SHA, so it is no Toolkit checkout`;
  if (step.if !== null || notFalse(step.continue_on_error)) return 'the Toolkit checkout has its own `if` or continue-on-error, so it may not run';
  if (typeof step.with.repository !== 'string' || step.with.repository.toLowerCase() !== TOOLKIT_REPOSITORY) return `the checkout into ${TOOLKIT_PATH} is not of ${TOOLKIT_REPOSITORY}, so it is no Toolkit checkout`;
  if (typeof step.with.ref !== 'string' || !FULL_SHA.test(step.with.ref)) return `the Toolkit checkout into ${TOOLKIT_PATH} is not at a full commit SHA`;
  if (step.with.path !== TOOLKIT_PATH) return `the Toolkit checkout's path is not exactly ${TOOLKIT_PATH}`;
  const extra = Object.keys(step.with).find(key => !TOOLKIT_CHECKOUT_INPUTS.includes(key));
  if (extra) return `the Toolkit checkout sets ${extra}, an input P4 does not allow there (only ${TOOLKIT_CHECKOUT_INPUTS.join(', ')})`;
  if (placed.some(({ folder, at: after }) => after > at && folder === '')) return `a step after the Toolkit checkout writes the workspace root, which can replace or write into ${TOOLKIT_PATH}`;
  if (placed.some(({ pattern, at: after }) => after > at && pattern)) return `a step after the Toolkit checkout has a path pattern (*, ?, [, a backslash or a leading !!), which can match ${TOOLKIT_PATH}, so the Toolkit checkout cannot be confirmed`;
  return null;
}

// Why `job` does not prove that it fails when a needed job did not succeed, or null when a step
// does: that step has no `if`, `continue-on-error`, `uses` or `working-directory`, runs under a
// plain shell, gets TEST_LEGS exactly `${{ toJSON(needs) }}`, and its script is plain command
// lines ending with the aggregate command, so that command's exit code is the step's. Nothing in
// the job or workflow may change how node or the shell starts.
function aggregateProblem(job, workflowContext) {
  if (notFalse(job.continue_on_error)) return 'the job has continue-on-error';
  if (!workflowContext.defaults || !job.defaults) return 'its defaults could not be read';
  if (workflowContext.defaults.working_directory || job.defaults.working_directory) return 'a working-directory default moves the command';
  if (!workflowContext.env || !job.env) return 'its environment could not be read';
  const startup = [...Object.keys(workflowContext.env), ...Object.keys(job.env), ...job.steps.flatMap(step => Object.keys(step.env || {}))].find(key => STARTUP_ENV.test(key));
  if (startup) return `${startup} is set, which changes how node or the shell starts`;
  if (job.steps.some(step => step.run === null ? false : /GITHUB_(?:ENV|PATH)/.test(step.run))) return 'a step writes GITHUB_ENV or GITHUB_PATH';
  const reasons = [];
  for (const [index, step] of job.steps.entries()) {
    if (step.run === null || step.uses) continue;
    const aggregate = AGGREGATE_LINE.exec(step.run.split('\n').filter(Boolean).at(-1) || '');
    if (!aggregate) continue;
    const checkout = aggregate[1] ? toolkitCheckoutProblem(job.steps, index) : null;
    const shell = step.shell !== undefined ? step.shell : job.defaults.shell !== undefined ? job.defaults.shell : workflowContext.defaults.shell;
    const legs = step.env && Object.prototype.hasOwnProperty.call(step.env, AGGREGATE_ENV) ? step.env[AGGREGATE_ENV] : job.env[AGGREGATE_ENV];
    if (step.if !== null) reasons.push('the aggregate step has its own `if`');
    else if (notFalse(step.continue_on_error)) reasons.push('the aggregate step has continue-on-error');
    else if (step.working_directory) reasons.push('the aggregate step sets working-directory');
    else if (!step.env) reasons.push('the aggregate step\'s env could not be read');
    else if (shell !== undefined && !PLAIN_SHELLS.includes(shell)) reasons.push(`the aggregate step runs under shell "${shell === null ? 'unreadable' : shell}"`);
    else if (step.run_style === 'other') reasons.push('the aggregate step\'s script is a folded block');
    else if (!step.run.split('\n').filter(Boolean).every(line => PLAIN_LINE.test(line))) reasons.push('the aggregate step\'s script has a line that is not a plain node command');
    else if (typeof legs !== 'string' || !PASSES_NEEDS.test(legs.trim())) reasons.push(`the aggregate step does not get ${AGGREGATE_ENV}: \${{ toJSON(needs) }}`);
    else if (checkout) reasons.push(checkout);
    else return null;
  }
  return reasons[0] || `no step ends with a declared aggregate command (node repo/scripts/run-tests.cjs, or node ${TOOLKIT_PATH}/repo/scripts/run-tests.cjs beside a Toolkit checkout, with --verify-ci or --verify-jobs <set>, and ${AGGREGATE_ENV}: \${{ toJSON(needs) }})`;
}

// ---- the strict subset (default deny) ------------------------------------------------------------
//
// The reader follows only a small, plain subset of YAML, and any line outside it makes the whole
// workflow unverified, so YAML it cannot follow can never hide a condition, a shell or a producer:
//
//   - printable ASCII with LF or CRLF line ends on every line, comments included (so no tab, lone
//     CR, control character, Unicode line break, non-ASCII space, zero-width or look-alike
//     character can change how a line splits); a single leading byte order mark is removed before
//     both checking and reading;
//   - one document (a single leading `---` is allowed; no later `---` or `...`, no `%` directives);
//   - every line outside a block scalar is `key:`, `key: value`, `- key:`, `- key: value` or
//     `- value`, with exactly one space after `-`, a plain or simply quoted key, and no duplicate
//     key in a mapping;
//   - a value is a plain scalar that starts with no YAML indicator (no tag, anchor, alias, flow
//     mapping, explicit key or reserved character) and holds no `: ` or ` #` (a quote inside a
//     plain value must never stop a comment from starting), a quoted scalar closed on the same
//     line with no escape or doubled quote (so it reads as its plain text), a one-line flow list
//     of such scalars, an empty flow mapping (`{}`) where the reader reads a mapping or nothing
//     (see emptyMappingReadable), or a block scalar header (`|`, `>`, optionally `-` or `+`) for `run`, `if`,
//     `shell` and `continue-on-error` (read as text) or for a key whose value the reader never reads
//     (see readsValue: a service's `options`, a step's `with`), whose text is then skipped;
//   - every key sits at the indent of the mapping it belongs to, and every list item at the
//     indent of its list;
//   - a value never continues on the next line: after `key: value` the next line is not deeper,
//     and after `key:` the next line is deeper, an indentless `- ` item, or the field is null.
// A key line: a plain or simply quoted key, spaces, a colon, then nothing or spaces and the value.
// Each part's characters exclude the next part's, so matching stays linear in the line length.
const KEY_LINE = /^(?:([A-Za-z0-9_][A-Za-z0-9_.-]*)|"([A-Za-z0-9_.-][A-Za-z0-9_ .-]*)"|'([A-Za-z0-9_.-][A-Za-z0-9_ .-]*)') *:(?: +(.*))?$/;
const FLOW_ITEM = /^(?!(?:~|null|Null|NULL|-)$)(?:(?:[A-Za-z0-9_./$+=~]|-(?! ))[^,\[\]{}"'#:]*|"[^"\\]*"|'[^']*')$/;
// The YAML spellings of null: a field written this way is empty, not a value.
const YAML_NULL = /^(?:~|null|Null|NULL)$/;
// The plain spellings YAML's core schema reads as a boolean or a number, not as the text written:
// a job name written this way is not the name GitHub shows (`1.10` is 1.1, `True` is true).
const YAML_NOT_TEXT = /^(?:true|True|TRUE|false|False|FALSE|[-+]?[0-9]+|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const BLOCK_KEYS = Object.freeze(['run', 'if', 'shell', 'continue-on-error']);
// The job and step fields readWorkflow reads (by value, by children or by presence).
const READ_JOB_FIELDS = Object.freeze(['name', 'needs', 'strategy', 'if', 'steps', 'uses', 'continue-on-error', 'defaults', 'env']);
const READ_STEP_FIELDS = Object.freeze(['run', 'env', 'if', 'continue-on-error', 'shell', 'working-directory', 'uses']);

// Whether readWorkflow reads the value at `path` (keys from the root; null marks a list item). A block
// scalar anywhere it reads stays outside the subset (other than BLOCK_KEYS), so block text is never
// read as structure, a name or a filter; one where it never reads (a service's `options`, a step's
// `with`, `runs-on`, `permissions`) is skipped. Block text sits deeper than its key, so the
// reader, which reads only the direct children of what it reads, never meets it.
function readsValue(path) {
  const [top, , field, , stepField] = path;
  if (['on', 'defaults', 'env'].includes(top)) return true;
  if (top !== 'jobs') return false;
  if (path.length <= 2) return true;
  if (!READ_JOB_FIELDS.includes(field)) return false;
  if (field !== 'steps' || path.length < 5) return true;
  return READ_STEP_FIELDS.includes(stepField);
}

// The trigger filters readWorkflow reads as lists.
const TRIGGER_FILTERS = Object.freeze(['paths', 'paths-ignore', 'branches', 'branches-ignore', 'tags', 'tags-ignore', 'types']);

// Whether an empty flow mapping (`{}`) at `path` reads as nothing: true where readWorkflow never reads
// the value, or reads it as a mapping (on and its events, env, defaults and defaults.run, jobs, a job,
// a job's env, defaults and strategy, a step's env). Where it reads a list or a value (needs, steps,
// name, if, run, shell, a filter, an env value), `{}` is another type, so it stays outside, as it does as a list item.
function emptyMappingReadable(path) {
  if (!readsValue(path)) return true;
  const [top, , field, , stepField] = path;
  if (top === 'on') return !(path.length === 3 && TRIGGER_FILTERS.includes(field));
  if (top === 'env') return path.length === 1;
  if (top === 'defaults') return path.length === 1 || (path.length === 2 && path[1] === 'run');
  // jobs: readsValue reads nothing else.
  if (path.length <= 2) return true;
  if (path.length === 3) return ['env', 'defaults', 'strategy'].includes(field);
  if (field === 'defaults') return path.length === 4 && path[3] === 'run';
  return field === 'steps' && path.length === 5 && stepField === 'env';
}

function plainValueProblem(value) {
  if (/^[|>][+-]?$/.test(value)) return null;
  if (value.startsWith('"')) return /^"[^"\\]*"$/.test(value) ? null : 'a double-quoted value that does not close on its line or uses escapes';
  if (value.startsWith("'")) return /^'[^']*'$/.test(value) ? null : 'a single-quoted value that does not close on its line or doubles a quote';
  if (value.startsWith('[')) {
    if (!value.endsWith(']')) return 'a flow list that does not close on its line';
    const inner = value.slice(1, -1).trim();
    if (!inner) return null;
    return inner.split(',').map(item => item.trim()).filter((item, index, all) => item || index !== all.length - 1).every(item => FLOW_ITEM.test(item)) ? null : 'a flow list holding something other than plain or quoted scalars';
  }
  if (EMPTY_FLOW_MAPPING.test(value)) return null;
  // Any comment left in a plain value was kept by a quote inside it, which YAML ignores there.
  if (/ #/.test(value)) return 'a plain value holding " #"';
  if (/^[!&*{}\]?|>%@`,#-]/.test(value) && !/^-[^\s]/.test(value)) return `a value starting with "${value[0]}" (a YAML indicator)`;
  if (/: |:$/.test(value)) return 'a plain value holding ": "';
  return null;
}

function withoutBom(text) {
  const source = String(text);
  return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
}

// Why `text` (without a leading byte order mark) is outside the strict subset, or null when the
// reader can follow all of it.
function strictSubsetProblem(source) {
  if (/\r(?!\n)/.test(source)) return 'it has a lone carriage return';
  const raw = source.replace(/\r\n/g, '\n').split('\n');
  let block = null; // the content indent of the key that opened a block scalar
  let blockContent = null; // the indent of that block's first content line
  let blankIndent = 0; // the deepest whitespace-only line before that first content line
  let rootOpened = false; // a new root mapping may open only before the first key
  let expectDeeper = null; // the content indent after `key:`, until the next line
  let expectPath = null; // the path of that `key:`
  let noDeeper = null; // the content indent after a scalar value
  let seenContent = false;
  const containers = []; // [{ type: 'map' | 'list', indent, keys, path }]
  for (let index = 0; index < raw.length; index += 1) {
    const line = raw[index];
    const number = index + 1;
    // Only printable ASCII on every line, comments included: some YAML parsers end a comment at
    // NEL, LS or PS, so no character outside the plain set is safe anywhere.
    if (/[^\x20-\x7e]/.test(line)) return `line ${number} has a character other than printable ASCII (a tab, a control character, a non-ASCII space, a Unicode line break or another character)`;
    const indent = line.length - line.replace(/^ +/, '').length;
    const trimmed = line.trim();
    if (block !== null) {
      if (!trimmed) {
        // A blank line before the first content line still sets the indent some parsers use.
        if (blockContent === null) blankIndent = Math.max(blankIndent, indent);
        continue;
      }
      if (indent > block) {
        if (blockContent === null && indent < blankIndent) return `line ${number} sits shallower than a blank line that opens its block scalar`;
        // The first content line sets the block's indent; a later line may not sit shallower.
        if (blockContent === null) blockContent = indent;
        else if (indent < blockContent) return `line ${number} sits shallower than the first line of its block scalar`;
        continue;
      }
      block = null;
    }
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed === '---' && !seenContent && indent === 0) { seenContent = true; continue; }
    seenContent = true;
    if (/^(?:---|\.\.\.)(?: |$)/.test(trimmed) || trimmed.startsWith('%')) return `line ${number} starts another document or a directive`;
    if (noDeeper !== null && indent > noDeeper) return `line ${number} continues the value above it`;
    const pending = expectDeeper;
    const pendingPath = expectPath;
    expectDeeper = null;
    expectPath = null;
    noDeeper = null;
    let body = stripComment(line).trimEnd().slice(indent);
    if (body === '-') return `line ${number} is a list item with no value`;
    const item = body.startsWith('- ');
    if (item) {
      if (body.startsWith('-  ')) return `line ${number} has more than one space after "-"`;
      body = body.slice(2);
      // A list item: a sibling in the open list at this indent, or a new list right after `key:`.
      while (containers.length && containers.at(-1).indent > indent) containers.pop();
      const top = containers.at(-1);
      if (!(top && top.type === 'list' && top.indent === indent)) {
        if (pending === null || indent < pending) return `line ${number} is a list item at an indent that belongs to no list`;
        containers.push({ type: 'list', indent, path: pendingPath });
      }
    }
    const contentIndent = item ? indent + 2 : indent;
    const keyMatch = KEY_LINE.exec(body);
    if (!keyMatch) {
      if (!item) return `line ${number} is not a plain "key: value" or "- " item`;
      if (/^[|>]/.test(body)) return `line ${number} is a block scalar list item`;
      const problem = plainValueProblem(body);
      if (problem) return `line ${number} has ${problem}`;
      if (EMPTY_FLOW_MAPPING.test(body)) return `line ${number} gives a list item an empty mapping ({}), which this check never reads as a list item`;
      noDeeper = indent;
      continue;
    }
    const key = keyMatch[1] || keyMatch[2] || keyMatch[3];
    const value = keyMatch[4] === undefined ? '' : keyMatch[4].trim();
    let path;
    if (item) {
      const list = containers.at(-1);
      containers.push({ type: 'map', indent: contentIndent, keys: new Set([key]), path: [...list.path, null] });
      path = [...list.path, null, key];
    } else {
      while (containers.length && (containers.at(-1).indent > indent || (containers.at(-1).type === 'list' && containers.at(-1).indent >= indent))) containers.pop();
      const top = containers.at(-1);
      if (top && top.type === 'map' && top.indent === indent) {
        if (top.keys.has(key)) return `line ${number} repeats the key "${key}"`;
        top.keys.add(key);
        path = [...top.path, key];
      } else if ((pending !== null && indent > pending) || (containers.length === 0 && !rootOpened)) {
        const parent = pending !== null && indent > pending ? pendingPath : [];
        rootOpened = true;
        containers.push({ type: 'map', indent, keys: new Set([key]), path: parent });
        path = [...parent, key];
      }
      else return `line ${number} has a key at an indent that belongs to no mapping`;
    }
    if (value === '') { expectDeeper = contentIndent; expectPath = path; continue; }
    const problem = plainValueProblem(value);
    if (problem) return `line ${number} has ${problem}`;
    if (EMPTY_FLOW_MAPPING.test(value) && !emptyMappingReadable(path)) return `line ${number} gives "${key}" an empty mapping ({}) where this check reads a list or a value`;
    if (/^[|>][+-]?$/.test(value)) {
      if (!BLOCK_KEYS.includes(key) && readsValue(path)) return `line ${number} gives "${key}" a block scalar where this check reads its value, which it reads as a block only for ${BLOCK_KEYS.join(', ')}`;
      block = contentIndent;
      blockContent = null;
      blankIndent = 0;
      continue;
    }
    noDeeper = contentIndent;
  }
  return null;
}

// { triggers: Map(event -> { filters: { paths, paths-ignore, branches, branches-ignore } }), jobs: [...] }
function readWorkflow(input) {
  const text = withoutBom(input);
  const outside = strictSubsetProblem(text);
  if (outside) return { triggers: new Map(), jobs: [], problems: [`it is outside the YAML subset this check follows (${outside})`] };
  // A leading `---` is dropped so the document's own indent is its root's, even when indented.
  const lines = significantLines(text).filter((line, index) => !(index === 0 && line.indent === 0 && line.text === '---'));
  const top = children(lines, 0, lines.length);
  const triggers = new Map();
  // Plain or quoted `on`; a `true` key (YAML 1.1's reading of a plain on) is not the trigger.
  const on = top.find(entry => entry.key === 'on');
  if (on) {
    const scalar = on.value.trim();
    const listed = inlineList(scalar);
    if (listed) for (const event of listed) triggers.set(event, { filters: {} });
    else if (scalar) triggers.set(unquote(scalar), { filters: {} });
    else {
      const childIndent = on.end > on.index + 1 ? lines[on.index + 1].indent : -1;
      const blockEvents = lines.slice(on.index + 1, on.end).filter(line => line.indent === childIndent && line.text.startsWith('- '));
      for (const line of blockEvents) triggers.set(unquote(line.text.slice(2)), { filters: {} });
      for (const event of children(lines, on.index + 1, on.end)) {
        const filters = {};
        // Every key under the event, read or not, and any value written on the event's own line, so
        // P7 can refuse what it does not read.
        const keys = [];
        for (const filter of children(lines, event.index + 1, event.end)) {
          keys.push(filter.key);
          if (['paths', 'paths-ignore', 'branches', 'branches-ignore', 'tags', 'tags-ignore', 'types'].includes(filter.key)) filters[filter.key] = blockList(lines, filter);
        }
        triggers.set(event.key, { filters, keys, scalar: event.value.trim() });
      }
    }
  }
  const jobs = [];
  const problems = [];
  const workflowContext = { defaults: runDefaults(lines, top.find(entry => entry.key === 'defaults')), env: mapping(lines, top.find(entry => entry.key === 'env')) };
  const jobsEntry = top.find(entry => entry.key === 'jobs');
  if (jobsEntry && jobsEntry.value.trim()) problems.push('its jobs are written as a flow mapping');
  if (jobsEntry) {
    for (const job of children(lines, jobsEntry.index + 1, jobsEntry.end)) {
      if (job.value.trim()) problems.push(`job ${job.key} is written on one line (a flow mapping)`);
      const fields = children(lines, job.index + 1, job.end);
      const field = key => fields.find(entry => entry.key === key);
      const nameField = field('name');
      const nameValue = nameField ? scalarValue(lines, nameField) : job.key;
      // An empty name, every plain YAML null spelling and a plain boolean or number (as a name or
      // as the job key it falls back to) are unreadable: never a guess.
      const plainName = nameField ? nameField.value.trim() : job.key;
      const notText = YAML_NULL.test(plainName) || YAML_NOT_TEXT.test(plainName);
      // A quoted name with spaces at either end is unreadable: GitHub may trim it.
      const name = typeof nameValue === 'string' && !notText && nameValue === nameValue.trim() ? nameValue : '';
      const needsField = field('needs');
      const strategy = field('strategy');
      // A strategy written as an expression can still expand into a matrix; one that only sets
      // fail-fast or max-parallel is not one.
      const matrix = Boolean(strategy) && (Boolean(strategy.value.trim()) || children(lines, strategy.index + 1, strategy.end).some(entry => entry.key === 'matrix'));
      const ifField = field('if');
      const needs = needsField ? blockList(lines, needsField) : [];
      const unreadable = [];
      if (job.value.trim()) unreadable.push('the job is a flow mapping');
      // `needs: []` is no needs; `needs:` with nothing under it is unreadable.
      if (needsField && needs.length === 0 && !/^\[ *\]$/.test(needsField.value.trim())) unreadable.push('its needs could not be read');
      const ifValue = ifField ? scalarValue(lines, ifField) : null;
      if (ifField && ifValue === null) unreadable.push('its if could not be read');
      const steps = readSteps(lines, field('steps'));
      if (steps === null) unreadable.push('its steps are not a list');
      const entry = {
        key: job.key,
        name,
        dynamic_name: name.includes('${{'),
        matrix,
        reusable: Boolean(field('uses')),
        needs,
        if: ifValue,
        unreadable,
        continue_on_error: field('continue-on-error') ? continueOnError(field('continue-on-error')) : undefined,
        defaults: runDefaults(lines, field('defaults')),
        env: mapping(lines, field('env')),
        steps: steps || [],
        name_unreadable: !name.trim(),
      };
      entry.aggregate_problem = needs.length ? aggregateProblem(entry, workflowContext) : null;
      jobs.push(entry);
    }
  }
  return { triggers, jobs, problems };
}

// The texts of blobs, read in one `git cat-file --batch` run: a Map of id to text, without each one git
// did not give. One git start for each workflow was half of all the git starts of a settings check, which
// on Windows is most of its time.
function blobTexts(git, ids) {
  const texts = new Map();
  if (!ids.length) return texts;
  const read = git(['cat-file', '--batch'], { input: `${ids.join('\n')}\n`, maxBuffer: ids.length * (MAX_WORKFLOW_BYTES + 256) });
  const out = read && read.status === 0 ? Buffer.from(read.stdout) : Buffer.alloc(0);
  for (let at = 0, end = out.indexOf(10); end !== -1; end = out.indexOf(10, at)) {
    const line = out.toString('utf8', at, end);
    const header = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(line);
    at = end + 1;
    if (!header) { if (/ missing$/.test(line)) continue; break; }
    const size = Number(header[2]);
    if (at + size >= out.length) break;
    texts.set(header[1], out.toString('utf8', at, at + size));
    at += size + 1;
  }
  return texts;
}

// Every workflow under .github/workflows at `commit`, the default-branch head the merged binding was
// read from: [{ file, workflow }] or [{ file, error }]. Never the working tree: governance pull
// requests merge on GitHub and leave the checkout as it was, so the working tree can lack a workflow
// the default branch has: right after the turn-on merge, the finish said plain-text and personal-data
// had no producing job (owner UAT, 28 November 2026). The refresh fetched that commit, so this reads
// locally, with the binding reader's git runner (its PATH git, never one in the repository). null when
// the commit cannot be read here.
function readMergedWorkflows(root, commit, { runGit = require('./toolkit-governance-binding.cjs').defaultRunGit } = {}) {
  if (typeof root !== 'string' || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(String(commit || ''))) return null;
  const git = (args, more) => { try { return runGit(args, { cwd: root, timeout: GH_TIMEOUT_MS, ...more }); } catch { return null; } };
  const listed = git(['-c', 'core.quotePath=false', 'ls-tree', '-l', '-z', commit, '--', '.github/workflows/']);
  if (!listed || listed.status !== 0) return null;
  const found = [];
  for (const record of String(listed.stdout).split('\0').filter(Boolean)) {
    const entry = /^(\d{6}) (\w+) ([0-9a-f]{40,64}) +(-|\d+)\t\.github\/workflows\/([^/]+)$/.exec(record);
    if (!entry) return null;
    const [, mode, type, object, size, name] = entry;
    if (!/\.ya?ml$/i.test(name)) continue;
    const file = `.github/workflows/${name}`;
    if (type !== 'blob' || !/^1006(?:44|55)$/.test(mode) || Number(size) > MAX_WORKFLOW_BYTES) { found.push({ file, error: 'unreadable' }); continue; }
    found.push({ file, object });
  }
  const texts = blobTexts(git, found.flatMap(entry => entry.object || []));
  const read = ({ file, object, error }) => (error || !texts.has(object) ? { file, error: 'unreadable' } : { file, workflow: readWorkflow(texts.get(object)) });
  return found.map(read).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

function globMatches(pattern, value) {
  const expression = String(pattern).split('**').map(part => part.split('*').map(piece => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
  return new RegExp(`^${expression}$`).test(value);
}

// A `types:` list runs on every push to a pull request only when it keeps all three default
// activity types; extra types (such as edited) add runs and never skip one. Any item that is not a
// plain activity name (an expression, an odd spelling) leaves the list unverified.
const DEFAULT_PR_TYPES = Object.freeze(['opened', 'synchronize', 'reopened']);
function coversDefaultTypes(types) {
  if (!Array.isArray(types) || !types.every(type => typeof type === 'string' && /^[a-z_]+$/.test(type))) return false;
  return DEFAULT_PR_TYPES.every(type => types.includes(type));
}

// Why this workflow can skip a pull request to `defaultBranch` (null when unknown), or null when it
// cannot; { unverified } when that depends on the unknown default branch.
function maskingTrigger(workflow, defaultBranch) {
  const events = PR_EVENTS.filter(event => workflow.triggers.has(event));
  if (events.length === 0) return 'the workflow does not run on pull requests';
  for (const event of events) {
    const filters = workflow.triggers.get(event).filters;
    if (filters.paths || filters['paths-ignore']) return `its ${event} trigger has a path filter, which leaves the check pending`;
    if (filters.types && !coversDefaultTypes(filters.types)) return { unverified: `its ${event} trigger lists activity types that this check cannot confirm include ${DEFAULT_PR_TYPES.join(', ')}` };
    if ([...(filters.branches || []), ...(filters['branches-ignore'] || [])].some(pattern => String(pattern).startsWith('!'))) return { unverified: `its ${event} branch filter has a "!" pattern, which this check does not evaluate` };
    if ((filters.branches || filters['branches-ignore']) && defaultBranch === null) return { unverified: `its ${event} trigger has a branch filter and the default branch is unknown (no GitHub read and no origin/HEAD)` };
    if (filters.branches && !filters.branches.some(pattern => globMatches(pattern, defaultBranch))) return `its ${event} branch filter leaves out ${defaultBranch}`;
    if (filters['branches-ignore'] && filters['branches-ignore'].some(pattern => globMatches(pattern, defaultBranch))) return `its ${event} trigger ignores ${defaultBranch}`;
  }
  return null;
}

// P7: why this workflow can give a commit a second run of its checks, as { drift: [...], unverified:
// [...] } (both empty when it cannot). Default-deny: only ONE_RUN_EVENTS and a push to exactly one
// branch, the default branch or TEMPLATE_BRANCH, pass; `defaultBranch` is null when unknown.
function extraRuns(workflow, defaultBranch) {
  const drift = [];
  const unverified = [];
  if (PR_EVENTS.every(event => workflow.triggers.has(event))) drift.push(`its ${PR_EVENTS.join(' and ')} triggers each start a run for the same pull request commit`);
  for (const [event, trigger] of workflow.triggers) {
    if (ONE_RUN_EVENTS.includes(event)) continue;
    if (event !== 'push') { drift.push(`its ${event} trigger starts runs outside pull requests, the merge queue and pushes to the default branch`); continue; }
    const keys = trigger.keys || [];
    const filters = trigger.filters || {};
    if (trigger.scalar) { unverified.push('its push trigger could not be read'); continue; }
    const unknown = keys.filter(key => !PUSH_FILTERS.includes(key));
    if (unknown.length) { unverified.push(`its push trigger has a filter this check does not read (${unknown.join(', ')})`); continue; }
    const listed = key => (Array.isArray(filters[key]) ? filters[key].join(', ') : '');
    const tags = keys.includes('tags') || keys.includes('tags-ignore');
    if (tags) drift.push('its push trigger runs on tag pushes');
    if (keys.includes('branches-ignore')) drift.push(`its push trigger runs on pushes to every branch except ${listed('branches-ignore') || 'none'}`);
    else if (!keys.includes('branches')) { if (!tags) drift.push('its push trigger runs on pushes to every branch'); }
    else {
      const branches = filters.branches;
      const one = Array.isArray(branches) && branches.length === 1 ? branches[0] : null;
      if (!Array.isArray(branches) || branches.length === 0) unverified.push('its push branch filter could not be read');
      else if (one === TEMPLATE_BRANCH || (defaultBranch !== null && one === defaultBranch)) { /* one push run, on the default branch */ }
      else if (defaultBranch === null) unverified.push(`its push trigger runs on pushes to ${listed('branches')} and the default branch is unknown (no GitHub read and no origin/HEAD)`);
      else drift.push(`its push trigger runs on pushes to ${listed('branches')}, not only ${defaultBranch}`);
    }
  }
  return { drift, unverified };
}

// The literal parts of a name around its `${{ }}` expressions, read in one pass as GitHub reads
// them: a `}}` inside a single-quoted string does not end an expression. null when an expression
// never closes, so the name could be anything.
function literalParts(name) {
  const text = String(name);
  const parts = [];
  let start = 0;
  let index = text.indexOf('${{');
  while (index !== -1) {
    parts.push(text.slice(start, index));
    let quote = false;
    let end = -1;
    for (let at = index + 3; at < text.length; at += 1) {
      if (text[at] === "'") quote = !quote;
      else if (!quote && text[at] === '}' && text[at + 1] === '}') { end = at + 2; break; }
    }
    if (end === -1) return null;
    start = end;
    index = text.indexOf('${{', start);
  }
  parts.push(text.slice(start));
  return parts;
}

// Whether an expression-named job's name could come out as `check`, in any letter case.
function couldProduce(name, check) {
  const parts = literalParts(name);
  if (!parts) return true;
  // Each expression may produce any text, so the literal parts must appear in order: the first at
  // the start, the last at the end. Finding each middle part at its earliest place is enough.
  const target = String(check).toLowerCase();
  const pieces = parts.map(part => part.toLowerCase());
  if (pieces.length === 1) return target === pieces[0];
  const first = pieces[0];
  const last = pieces.at(-1);
  if (!target.startsWith(first) || target.length < first.length + last.length) return false;
  let at = first.length;
  for (const piece of pieces.slice(1, -1)) {
    const found = target.indexOf(piece, at);
    if (found === -1) return false;
    at = found + piece.length;
  }
  return target.length - last.length >= at && target.endsWith(last);
}

// Why `job` could report as `check` without being its one plain producer, or null: an expression
// name, a matrix job (GitHub adds " (values)", and a skipped one reports its bare name) or a
// reusable call (GitHub adds " / <called job>").
// The matrix form is an open prefix, so a reusable call with a matrix (`a (x) / b`) matches too.
function derivedNameProblem(job, check) {
  const forms = [{ form: job.name, says: job.dynamic_name ? 'is named by an expression that' : 'reports under its bare name when skipped, so it' }];
  if (job.matrix) forms.push({ form: `${job.name} (\${{ matrix }}`, says: `is a matrix job, which GitHub names "${job.name} (<values>)", so it` });
  if (job.reusable) forms.push({ form: `${job.name} / \${{ called job }}`, says: `calls a reusable workflow, whose jobs GitHub names "${job.name} / <job>", so it` });
  const match = forms.find(item => couldProduce(item.form, check));
  return match ? `${match.says} could produce "${check}"` : null;
}

// The jobs across read `workflows` that yield `check`: { producers: [{ file, workflow, job }], unclear:
// [{ detail, file }] }, where `unclear` lists each job whose name could come out as `check` without being
// a plain producer (P3 unverified). P3 and the required-checks reader both read producers through this.
function producersOf(check, workflows) {
  const producers = [];
  const unclear = [];
  for (const entry of workflows) {
    if (!entry.workflow) continue;
    for (const job of entry.workflow.jobs) {
      if (job.name_unreadable) unclear.push({ detail: `${entry.file} ${job.key} has an empty or unreadable name, so it could produce "${check}"`, file: entry.file });
      else if (job.dynamic_name || job.matrix || job.reusable) {
        const problem = derivedNameProblem(job, check);
        if (problem) unclear.push({ detail: `${entry.file} ${job.key} ${problem}`, file: entry.file });
      } else if (job.name === check) producers.push({ file: entry.file, workflow: entry.workflow, job });
      else if (job.name.toLowerCase() === check.toLowerCase()) unclear.push({ detail: `${entry.file} ${job.key} is named "${job.name}", which differs from "${check}" only in letter case`, file: entry.file });
    }
  }
  return { producers, unclear };
}

// The workflow file each required name may pass from: Map<name, file> for each name P3 places at exactly
// one plain producer with no other job that could report it. A name left out (no producer, several, or an
// expression, matrix or reusable name that could report it) is one P3 already flags, and the reader reads
// it as before. A workflow this check cannot read never names a producer: a pass from it is not from the
// job P3, P4 and P7 checked.
function requiredCheckProducers(requiredChecks, workflows) {
  const placed = new Map();
  for (const check of requiredChecks) {
    const { producers, unclear } = producersOf(check, workflows);
    if (producers.length === 1 && unclear.length === 0) placed.set(check, producers[0].file);
  }
  return placed;
}

// The same at `commit` of the clone at `root` (readMergedWorkflows: the merged default-branch commit the
// binding was read from, never the working tree), or null when the workflows there cannot be read.
function defaultBranchProducers(root, commit, requiredChecks, options = {}) {
  const workflows = readMergedWorkflows(root, commit, options);
  return workflows ? requiredCheckProducers(requiredChecks, workflows) : null;
}

// The same for the clone holding `cwd`, at the default-branch commit this computer's merged binding was
// read from (toolkit-governance-state.cjs mergedBindingRead), so the merge paths read the workflows P3
// checked: null when no binding is merged or git cannot read that commit here.
function mergedProducers(cwd, requiredChecks, registryOptions = {}) {
  const read = governance.mergedBindingRead(cwd, registryOptions);
  const root = read.binding ? governance.findGitRoot(cwd) : null;
  return root ? defaultBranchProducers(root, read.commit, requiredChecks) : null;
}

// The workflows of a GitHub GraphQL read of the default branch's `.github/workflows` folder
// (`object(expression: "HEAD:.github/workflows")` with WORKFLOW_TREE_FIELDS), in readMergedWorkflows's
// shape: [] when the folder is not there (GitHub answers null), null when the answer is not a folder
// listing. Each file reads as readMergedWorkflows reads it: only a plain blob within the size limit whose
// whole text came back is read; any other `.yml` or `.yaml` entry is unreadable.
const WORKFLOW_TREE_FIELDS = '__typename ... on Tree { entries { name type mode object { ... on Blob { byteSize isBinary isTruncated text } } } }';
const BLOB_MODES = Object.freeze([0o100644, 0o100755]);
function workflowsFromTree(tree) {
  if (tree === null) return [];
  if (!tree || tree.__typename !== 'Tree' || !Array.isArray(tree.entries)) return null;
  const found = [];
  for (const entry of tree.entries) {
    const name = typeof entry?.name === 'string' ? entry.name : null;
    if (!name || name.includes('/')) return null;
    if (!/\.ya?ml$/i.test(name)) continue;
    const file = `.github/workflows/${name}`;
    const blob = entry.object;
    const plain = entry.type === 'blob' && BLOB_MODES.includes(entry.mode) && blob && blob.isBinary === false && blob.isTruncated === false
      && Number.isSafeInteger(blob.byteSize) && blob.byteSize <= MAX_WORKFLOW_BYTES && typeof blob.text === 'string';
    found.push(plain ? { file, workflow: readWorkflow(blob.text) } : { file, error: 'unreadable' });
  }
  return found.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

// P3, P4 and P7 for each required name over read workflows.
function producerVerdict(requiredChecks, workflows, defaultBranch) {
  const p3 = [];
  const p3Unverified = [];
  const missing = [];
  const p4 = [];
  const p4Unverified = [];
  const p7 = [];
  const p7Unverified = [];
  // Each detail line with what it is about ({ kind, check, file }), so a weakness can be filed for the
  // repository's controller (toolkit-governance-weakness.cjs) without reading the words back.
  const about = new Map();
  // A line in an unverified list (or about an unreadable workflow) is one Toolkit could not confirm.
  const say = (list, detail, kind, check, file, extra = {}) => { list.push(detail); if (!about.has(detail)) about.set(detail, { kind, check, file, unverified: list !== p3 && list !== p4 && list !== p7, ...extra }); };
  const unreadable = [];
  // A file git could not read is a failed read, not something in the file (workflowCause).
  for (const entry of workflows.filter(item => item.error)) say(unreadable, `${entry.file} could not be read`, 'workflow-unreadable', null, entry.file, { read_failed: true });
  for (const entry of workflows.filter(item => item.workflow && item.workflow.problems && item.workflow.problems.length)) say(unreadable, `${entry.file}: ${entry.workflow.problems.join('; ')}`, 'workflow-unreadable', null, entry.file);
  const neverReports = [];
  for (const check of requiredChecks) {
    const { producers, unclear } = producersOf(check, workflows);
    for (const item of unclear) say(p3Unverified, item.detail, 'name-unclear', check, item.file);
    if (producers.length === 0) missing.push(check);
    // No producer among the workflows read is drift only when every workflow could be read.
    if (producers.length === 0 && unreadable.length) { say(p3Unverified, `no readable workflow job is named "${check}"`, 'no-producer', check, null); continue; }
    if (producers.length !== 1) {
      if (producers.length === 0) say(p3, `no workflow job is named "${check}"`, 'no-producer', check, null);
      else say(p3, `"${check}" is produced by ${producers.length} jobs (${producers.map(item => `${item.file} ${item.job.key}`).join(', ')})`, 'many-producers', check, producers[0].file);
      continue;
    }
    const [{ file, workflow, job }] = producers;
    const runs = extraRuns(workflow, defaultBranch);
    for (const reason of runs.drift) say(p7, `"${check}" (${file}): ${reason}, so one commit can get two runs of this required check, and a passing one can hide the other`, 'second-run', check, file);
    for (const reason of runs.unverified) say(p7Unverified, `"${check}" (${file}): ${reason}, so this check cannot confirm each commit gets one run of it`, 'second-run', check, file);
    const trigger = maskingTrigger(workflow, defaultBranch);
    if (trigger && trigger.unverified) say(p4Unverified, `"${check}" (${file}): ${trigger.unverified}`, 'trigger', check, file);
    else if (trigger) { say(p4, `"${check}" (${file}): ${trigger}`, 'trigger', check, file); neverReports.push(check); }
    if (job.unreadable && job.unreadable.length) { say(p4Unverified, `"${check}" (${file}): ${job.unreadable.join('; ')}`, 'job-unclear', check, file); continue; }
    const safeIf = job.if !== null && SAFE_IF.test(job.if.trim());
    if (job.if !== null && !safeIf) say(p4, `"${check}" (${file}) has a job condition other than \`always()\` or \`!cancelled()\`, so it can be skipped, and a skipped job reports success`, 'skippable', check, file);
    else if (job.needs.length > 0) {
      if (!safeIf) say(p4, `"${check}" (${file}) waits for ${job.needs.join(', ')} without \`if: always()\`, so a failed one skips it and a skipped job reports success`, 'skippable', check, file);
      else if (job.aggregate_problem) say(p4Unverified, `"${check}" (${file}) runs after ${job.needs.join(', ')}, but nothing proves it fails when one of them did not succeed: ${job.aggregate_problem}`, 'job-unclear', check, file);
    }
  }
  const p3Status = p3.length ? 'drift' : (p3Unverified.length || unreadable.length) ? 'unverified' : 'ok';
  const p4Status = p4.length ? 'drift' : (p4Unverified.length || unreadable.length) ? 'unverified' : 'ok';
  const p7Status = p7.length ? 'drift' : (p7Unverified.length || unreadable.length) ? 'unverified' : 'ok';
  const p3Details = p3.length ? p3 : [...p3Unverified, ...unreadable];
  const p4Details = p4.length ? p4 : [...p4Unverified, ...unreadable];
  const p7Details = p7.length ? p7 : [...p7Unverified, ...unreadable];
  const findings = details => details.map(detail => ({ ...about.get(detail), detail }));
  return {
    P3: { status: p3Status, details: p3Details, findings: findings(p3Details), missing },
    P4: { status: p4Status, details: p4Details, findings: findings(p4Details), never_reports: neverReports },
    P7: { status: p7Status, details: p7Details, findings: findings(p7Details) },
  };
}

// ---- GitHub settings (P1, P2, P5, P6) ---------------------------------------------------------------

function ghJson(args, spawn, input = null) {
  let result;
  try {
    result = spawn(resolvePathExecutable('gh'), ['api', ...args], {
      encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true, shell: false,
      ...(input === null ? {} : { input }),
    });
  } catch {
    return ghFailure(args, 'gh-unavailable');
  }
  if (!result || result.error) return ghFailure(args, 'gh-unavailable', result || { error: {} });
  if (result.status !== 0) {
    const stderr = String(result.stderr || '') + String(result.stdout || '');
    if (/Branch not protected/i.test(stderr)) return { ok: false, reason: 'branch-not-protected' };
    if (/HTTP 403/.test(stderr) && /upgrade to github pro|make this repository public/i.test(stderr)) return { ok: false, reason: 'plan-has-no-protection' };
    // A 403 that is not a rate limit is a refusal for this account (for example not an admin).
    if (/HTTP 403/.test(stderr) && !/rate limit/i.test(stderr)) return ghFailure(args, 'forbidden', result);
    return ghFailure(args, /HTTP 404/.test(stderr) ? 'not-visible' : 'gh-request-failed', result);
  }
  try { return { ok: true, value: JSON.parse(result.stdout) }; } catch { return { ok: false, reason: 'gh-output-invalid' }; }
}

// What GitHub says protects the default branch of `slug`:
// { ok, default_branch, repository: { allow_merge_commit, allow_squash_merge, allow_rebase_merge },
//   rules: [active rules for the branch], classic: { checks: [{ context, app_id }] } | null,
//   toolkit_ruleset: { id, body } | null } or { ok: false, reason }.
function ghProtectionReader(slug, { spawn = childProcess.spawnSync } = {}) {
  const repository = ghJson([`repos/${slug}`], spawn);
  if (!repository.ok) return repository;
  const value = repository.value || {};
  const branch = typeof value.default_branch === 'string' && value.default_branch ? value.default_branch : null;
  if (!branch) return { ok: false, reason: 'gh-output-invalid' };
  const rules = ghJson([`repos/${slug}/rules/branches/${encodeURIComponent(branch)}?per_page=100`], spawn);
  if (!rules.ok) return rules;
  if (!Array.isArray(rules.value)) return { ok: false, reason: 'gh-output-invalid' };
  const classicRead = ghJson([`repos/${slug}/branches/${encodeURIComponent(branch)}/protection`], spawn);
  let classic = null;
  if (classicRead.ok) {
    const checks = classicRead.value && classicRead.value.required_status_checks;
    classic = { checks: checks && Array.isArray(checks.checks) ? checks.checks.map(item => ({ context: item.context, app_id: item.app_id === undefined ? null : item.app_id })) : [], strict: Boolean(checks && checks.strict === true) };
  } else if (classicRead.reason !== 'branch-not-protected') {
    return { ok: false, reason: classicRead.reason === 'plan-has-no-protection' ? 'plan-has-no-protection' : 'classic-protection-not-visible' };
  }
  const list = ghJson([`repos/${slug}/rulesets?targets=branch&per_page=100`], spawn);
  if (!list.ok) return list;
  const listed = Array.isArray(list.value) ? list.value : [];
  const own = listed.find(entry => entry && entry.name === RULESET_NAME && entry.source_type !== 'Organization');
  // The branches each of the repository's own rulesets on this branch covers, so a change to it can
  // say where it applies; null when that ruleset could not be read (then it is not offered).
  const onBranch = new Set(rules.value.map(rule => rule && rule.ruleset_id));
  const branchesOf = entry => {
    if (entry.source_type !== 'Repository' || entry.name === RULESET_NAME || !onBranch.has(entry.id)) return undefined;
    const ruleset = ghJson([`repos/${slug}/rulesets/${entry.id}`], spawn);
    return ruleset.ok ? ownBranches(ruleset.value) : null;
  };
  return {
    ok: true,
    default_branch: branch,
    repository: { allow_merge_commit: value.allow_merge_commit, allow_squash_merge: value.allow_squash_merge, allow_rebase_merge: value.allow_rebase_merge },
    rules: rules.value,
    classic,
    toolkit_ruleset: own && Number.isInteger(own.id) ? { id: own.id } : null,
    rulesets: listed.filter(entry => entry && Number.isInteger(entry.id) && typeof entry.name === 'string').map(entry => {
      const branches = branchesOf(entry);
      return { id: entry.id, name: entry.name, source_type: entry.source_type, ...(branches === undefined ? {} : { branches }) };
    }),
  };
}

// The ruleset Toolkit adds or updates: the default branch, no bypass, the binding's checks pinned to
// GitHub Actions and required at a head that contains the branch's tip, and a pull request with
// merge commits only.
function protectionRulesetBody(requiredChecks) {
  return {
    name: RULESET_NAME,
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules: [
      {
        type: 'pull_request',
        parameters: {
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: false,
          allowed_merge_methods: ['merge'],
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [...requiredChecks].sort().map(context => ({ context, integration_id: GITHUB_ACTIONS_APP_ID })),
        },
      },
    ],
  };
}

// ---- the repository's own rulesets (owner decision INT-TK421-1398) ------------------------------
// Refresh governance may change a governed repository's own rulesets on the default branch to what
// governance needs, only after the owner's yes to the exact change shown, and reads each one back:
// merge commits only where a ruleset lists other merge methods, branches up to date where its
// required status checks rule does not ask for it, and the binding's checks it requires pinned to
// GitHub Actions where every one has exactly one workflow job producing it (`pin`). It never adds or
// removes a required check there (one no job produces would block every merge), and never touches an
// organization ruleset or one of Toolkit's own. The failure this prevents: SQAG's own ruleset allowed
// squash and rebase and did not require up-to-date branches, and Toolkit could only say to change it
// by hand (28 November 2026).

// A ruleset's branch conditions as { include, exclude } (lists of patterns), or null when unreadable.
function ownBranches(ruleset) {
  const refs = ruleset && ruleset.conditions && ruleset.conditions.ref_name;
  if (!refs || !Array.isArray(refs.include) || !refs.include.every(item => typeof item === 'string')) return null;
  const exclude = Array.isArray(refs.exclude) ? refs.exclude.filter(item => typeof item === 'string') : [];
  return { include: [...refs.include], exclude };
}

const OWN_SETTINGS = Object.freeze({
  allowed_merge_methods: { rule: 'pull_request', parameter: 'allowed_merge_methods' },
  strict_required_status_checks_policy: { rule: 'required_status_checks', parameter: 'strict_required_status_checks_policy' },
  pinned_checks: { rule: 'required_status_checks', parameter: 'required_status_checks' },
});

// [{ id, name, branches, changes: [{ setting, before, after }] }] for the repository's own rulesets on
// the default branch, from a protection read (ghProtectionReader); [] when the read failed. A ruleset
// whose branches could not be read is not offered: the owner must see where a change applies.
function ownRulesetChanges(read, requiredChecks, { pin = false } = {}) {
  if (!read || read.ok !== true || !Array.isArray(read.rules)) return [];
  const toolkitId = read.toolkit_ruleset ? read.toolkit_ruleset.id : null;
  const names = new Map((read.rulesets || []).filter(entry => entry.source_type === 'Repository' && !/^Toolkit: /.test(entry.name) && entry.branches).map(entry => [entry.id, entry]));
  const found = new Map();
  for (const rule of read.rules) {
    if (!rule || !rule.parameters || !Number.isInteger(rule.ruleset_id) || rule.ruleset_id === toolkitId || !names.has(rule.ruleset_id)) continue;
    const listedRuleset = names.get(rule.ruleset_id);
    const entry = found.get(rule.ruleset_id) || { id: rule.ruleset_id, name: listedRuleset.name, branches: listedRuleset.branches, changes: [] };
    found.set(rule.ruleset_id, entry);
    const methods = rule.parameters.allowed_merge_methods;
    if (rule.type === 'pull_request' && Array.isArray(methods) && !(methods.length === 1 && methods[0] === 'merge')) entry.changes.push({ setting: 'allowed_merge_methods', before: [...methods], after: ['merge'] });
    if (rule.type === 'required_status_checks') {
      if (rule.parameters.strict_required_status_checks_policy !== true) entry.changes.push({ setting: 'strict_required_status_checks_policy', before: rule.parameters.strict_required_status_checks_policy === undefined ? false : rule.parameters.strict_required_status_checks_policy, after: true });
      const unpinned = (rule.parameters.required_status_checks || []).filter(item => item && requiredChecks.includes(item.context) && !Number.isInteger(item.integration_id)).map(item => item.context);
      if (pin && unpinned.length) entry.changes.push({ setting: 'pinned_checks', before: unpinned, after: unpinned.map(context => ({ context, integration_id: GITHUB_ACTIONS_APP_ID })) });
    }
  }
  return [...found.values()].filter(entry => entry.changes.length);
}

// The rules of a ruleset with `changes` applied, or null when any value differs from the one shown
// (`before`): the yes covers only the exact change it saw.
function applyOwnChanges(rules, changes) {
  const next = JSON.parse(JSON.stringify(Array.isArray(rules) ? rules : []));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const change of changes) {
    const where = OWN_SETTINGS[change.setting];
    const matching = where ? next.filter(rule => rule && rule.type === where.rule && rule.parameters) : [];
    if (matching.length !== 1) return null;
    const parameters = matching[0].parameters;
    if (change.setting === 'pinned_checks') {
      const unpinned = (parameters.required_status_checks || []).filter(item => item && change.before.includes(item.context) && !Number.isInteger(item.integration_id)).map(item => item.context);
      if (!same(unpinned, change.before)) return null;
      parameters.required_status_checks = parameters.required_status_checks.map(item => (change.before.includes(item.context) ? { ...item, integration_id: GITHUB_ACTIONS_APP_ID } : item));
    } else {
      const current = parameters[where.parameter] === undefined && change.setting === 'strict_required_status_checks_policy' ? false : parameters[where.parameter];
      if (!same(current, change.before)) return null;
      parameters[where.parameter] = change.after;
    }
  }
  return next;
}

// Writes the shown `entry` ({ id, name, branches, changes }) to the repository's own ruleset: reads it,
// refuses when it is not that repository ruleset, its branches or a value differ from the ones shown
// (ruleset-changed), sends only its rules, then reads it back: each change holds, and its name,
// target, enforcement, branches and bypass list are as they were. { ok: true } or { ok: false, reason }.
function ghOwnRulesetWriter(slug, entry, { spawn = childProcess.spawnSync } = {}) {
  const endpoint = `repos/${slug}/rulesets/${entry.id}`;
  const before = ghJson([endpoint], spawn);
  if (!before.ok) return { ...before, untouched: true };
  const ruleset = before.value || {};
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (ruleset.id !== entry.id || ruleset.name !== entry.name || ruleset.source_type !== 'Repository' || !same(ownBranches(ruleset), entry.branches)) return { ok: false, reason: 'ruleset-changed' };
  const rules = applyOwnChanges(ruleset.rules, entry.changes);
  if (!rules) return { ok: false, reason: 'ruleset-changed' };
  const written = ghJson(['-X', 'PUT', endpoint, '--input', '-'], spawn, JSON.stringify({ rules }));
  if (untouched(written)) return written;
  const after = ghJson([endpoint], spawn), unread = written.ok ? { ok: false, reason: 'not-read-back' } : written;
  if (!after.ok) return unread;
  const kept = ['name', 'target', 'enforcement', 'conditions', 'bypass_actors'];
  if (!after.value || kept.some(key => !same(after.value[key], ruleset[key]))) return unread;
  const back = after.value.rules || [];
  const holds = entry.changes.every(change => {
    const rule = back.find(item => item && item.type === OWN_SETTINGS[change.setting].rule && item.parameters);
    if (!rule) return false;
    if (change.setting === 'pinned_checks') return change.before.every(context => (rule.parameters.required_status_checks || []).some(item => item.context === context && item.integration_id === GITHUB_ACTIONS_APP_ID));
    return JSON.stringify(rule.parameters[OWN_SETTINGS[change.setting].parameter]) === JSON.stringify(change.after);
  });
  return holds ? { ok: true } : unread;
}

// One plain line for a shown change: the ruleset, then each setting from before to after.
function ownRulesetWords(entry) {
  const words = change => (change.setting === 'allowed_merge_methods' ? `merge methods from ${change.before.join(', ') || 'none'} to merge commits only`
    : change.setting === 'strict_required_status_checks_policy' ? 'branches up to date before merging from not required to required'
      : `${change.before.map(context => `"${context}"`).join(', ')} from any source to pinned to GitHub Actions`);
  const branch = pattern => (pattern === '~DEFAULT_BRANCH' ? 'the default branch' : pattern === '~ALL' ? 'every branch' : String(pattern).replace(/^refs\/heads\//, ''));
  const list = items => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] || 'no branch');
  const covers = `it covers ${list(entry.branches.include.map(branch))}${entry.branches.exclude.length ? `, except ${list(entry.branches.exclude.map(branch))}` : ''}`;
  return `changes the repository's own ruleset "${entry.name}" (${covers}): ${entry.changes.map(words).join('; ')}`;
}

// Creates the Toolkit ruleset, or updates it when `existingId` names it. { ok, id } or { ok: false, reason }.
function ghProtectionRulesetWriter(slug, requiredChecks, existingId = null, { spawn = childProcess.spawnSync } = {}) {
  const args = existingId ? ['-X', 'PUT', `repos/${slug}/rulesets/${existingId}`] : ['-X', 'POST', `repos/${slug}/rulesets`];
  const written = ghJson([...args, '--input', '-'], spawn, JSON.stringify(protectionRulesetBody(requiredChecks)));
  if (!written.ok) return written;
  return written.value && Number.isInteger(written.value.id) ? { ok: true, id: written.value.id } : { ok: false, reason: 'gh-output-invalid' };
}

// The app a required check is pinned to (a ruleset's `integration_id`, classic protection's `app_id`),
// or null when any source can satisfy it (no pin, classic's null or -1, or a value that is not a number).
const pinnedApp = value => (Number.isInteger(value) && value !== -1 ? value : null);

function settingsVerdict(requiredChecks, read) {
  const required = new Map();
  // Each source that requires a check not pinned to GitHub Actions, with its pin, and the rulesets
  // they are in (P2's `rulesets`, so the offer can tell Toolkit's ruleset from another's).
  const wrongRulesets = new Set();
  const add = (context, app, source, rulesetId = null) => {
    if (typeof context !== 'string' || !context) return;
    const entry = required.get(context) || { wrong: [] };
    if (app !== GITHUB_ACTIONS_APP_ID) {
      entry.wrong.push(app === null ? source : `${source}, pinned to app ${app}`);
      if (Number.isInteger(rulesetId)) wrongRulesets.add(rulesetId);
    }
    required.set(context, entry);
  };
  let rulesetMethods = null;
  let upToDate = Boolean(read.classic && read.classic.strict);
  for (const rule of read.rules) {
    if (!rule || !rule.parameters) continue;
    const source = rule.ruleset_id ? `ruleset ${rule.ruleset_id}` : 'a ruleset';
    if (rule.type === 'required_status_checks' && Array.isArray(rule.parameters.required_status_checks)) {
      for (const item of rule.parameters.required_status_checks) add(item && item.context, pinnedApp(item && item.integration_id), source, rule.ruleset_id);
      if (rule.parameters.strict_required_status_checks_policy === true) upToDate = true;
    }
    if (rule.type === 'pull_request' && Array.isArray(rule.parameters.allowed_merge_methods)) {
      const methods = rule.parameters.allowed_merge_methods;
      rulesetMethods = rulesetMethods === null ? [...methods] : rulesetMethods.filter(method => methods.includes(method));
    }
  }
  if (read.classic) for (const item of read.classic.checks) add(item.context, pinnedApp(item.app_id), 'classic branch protection');
  const wanted = new Set(requiredChecks);
  const missing = requiredChecks.filter(check => !required.has(check));
  const extra = [...required.keys()].filter(check => !wanted.has(check));
  const unpinned = [...required.entries()].filter(([, entry]) => entry.wrong.length).map(([context, entry]) => `"${context}" (${entry.wrong.join('; ')})`);
  const settings = read.repository || {};
  const methods = rulesetMethods !== null ? rulesetMethods : [
    settings.allow_merge_commit === true ? 'merge' : null,
    settings.allow_squash_merge === true ? 'squash' : null,
    settings.allow_rebase_merge === true ? 'rebase' : null,
  ].filter(Boolean);
  const mergeOnly = methods.length === 1 && methods[0] === 'merge';
  return {
    P1: { status: missing.length || extra.length ? 'drift' : 'ok', details: [...missing.map(check => `"${check}" is in the binding but not required`), ...extra.map(check => `"${check}" is required but not in the binding`)], missing, extra },
    P2: { status: unpinned.length ? 'drift' : 'ok', details: unpinned.map(item => `${item} is not pinned to GitHub Actions`), rulesets: [...wrongRulesets].sort((a, b) => a - b) },
    P5: { status: mergeOnly ? 'ok' : 'drift', details: mergeOnly ? [] : [`${read.default_branch} allows ${methods.length ? methods.join(', ') : 'no merge method'} (${rulesetMethods !== null ? 'rulesets' : 'repository settings'}); only merge commits are allowed`] },
    P6: { status: upToDate ? 'ok' : 'drift', details: upToDate ? [] : [`${read.default_branch} does not require branches to be up to date before merging`] },
  };
}

// ---- the verdict --------------------------------------------------------------------------------

function verdict(status, reason, checks = {}, extra = {}) {
  return Object.freeze({ status, reason, checks: Object.freeze(checks), ...extra });
}

// The default branch as the local clone last saw it (origin/HEAD), or null when unknown.
function localDefaultBranch(root) {
  const result = childProcess.spawnSync('git', ['--no-optional-locks', '-C', root, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { encoding: 'utf8', timeout: GH_TIMEOUT_MS, windowsHide: true, shell: false });
  const ref = !result.error && result.status === 0 ? String(result.stdout).trim() : '';
  return ref.startsWith('origin/') && ref.length > 'origin/'.length ? ref.slice('origin/'.length) : null;
}

// The binding checks Toolkit's own ruleset does not require pinned to GitHub Actions, from a protection
// read: [] when it requires every one, null when there is no Toolkit ruleset on the branch. The
// read-back after Toolkit writes that ruleset confirms it only at []: the branch as a whole can still
// look right when another ruleset requires a check Toolkit's ruleset dropped.
function toolkitRulesetLeft(read, requiredChecks) {
  const id = read && read.toolkit_ruleset ? read.toolkit_ruleset.id : null;
  if (!Number.isInteger(id)) return null;
  const pinned = new Set();
  for (const rule of read.rules || []) {
    if (!rule || rule.ruleset_id !== id || rule.type !== 'required_status_checks' || !rule.parameters || !Array.isArray(rule.parameters.required_status_checks)) continue;
    for (const item of rule.parameters.required_status_checks) if (item && pinnedApp(item.integration_id) === GITHUB_ACTIONS_APP_ID) pinned.add(item.context);
  }
  return requiredChecks.filter(check => !pinned.has(check));
}

// { status: conformant | drift | unverified | not-enforceable | not-applicable, reason, checks: { P1..P7 } }
// for the repository at `root`. Options: `requiredChecks` (from the binding), `commit` (the merged
// default-branch head the binding was read from: the workflows are read there), `offline`,
// `reader(slug)` and `runGit` (tests).
function defaultBranchProtection(root, { requiredChecks = [], commit = null, offline = false, reader = ghProtectionReader, runGit } = {}) {
  let identity;
  try { identity = governance.readIdentity(root); } catch { return verdict('unverified', 'identity-unreadable'); }
  if (governance.UNREADABLE_REPOSITORY.includes(identity.reason)) return verdict('unverified', 'identity-unreadable');
  const slug = identity.valid ? governance.remoteSlug(identity.remote) : null;
  if (!identity.valid || identity.remote.host !== 'github.com' || !slug) return verdict('not-applicable', 'not-a-github-repository');
  if (!Array.isArray(requiredChecks) || requiredChecks.length === 0) return verdict('unverified', 'binding-has-no-required-checks');
  let read = null;
  if (!offline) {
    try { read = reader(slug); } catch { read = { ok: false, reason: 'reader-failed' }; }
  }
  const defaultBranch = read && read.ok ? read.default_branch : localDefaultBranch(root);
  const merged = readMergedWorkflows(root, commit, runGit ? { runGit } : {});
  const workflows = merged || [{ file: `the default branch's workflows${/^[0-9a-f]{7}/i.test(String(commit || '')) ? ` at ${String(commit).slice(0, 7)}` : ''}`, error: 'unreadable' }];
  const checks = { ...producerVerdict(requiredChecks, workflows, defaultBranch) };
  if (offline) {
    for (const id of SETTINGS_CHECKS) checks[id] = { status: 'not-checked', details: ['offline'] };
  } else if (!read || read.ok !== true) {
    const reason = (read && read.reason) || 'reader-failed';
    for (const id of SETTINGS_CHECKS) checks[id] = { status: reason === 'plan-has-no-protection' ? 'not-enforceable' : 'unverified', details: [reason] };
    if (reason === 'plan-has-no-protection') return verdict('not-enforceable', reason, checks);
  } else {
    Object.assign(checks, settingsVerdict(requiredChecks, read));
  }
  const statuses = Object.values(checks).map(entry => entry.status);
  const status = statuses.includes('drift') ? 'drift' : statuses.every(item => item === 'ok') ? 'conformant' : 'unverified';
  if (!read || !read.ok) return verdict(status, null, checks, { slug });
  // The repository's own ruleset changes governance needs, and the settings checks as they would read
  // after them (what is still left for Toolkit's ruleset or the owner).
  const own = ownRulesetChanges(read, requiredChecks, { pin: checks.P3.status === 'ok' });
  let ownAfter = null;
  if (own.length) {
    let rules = read.rules;
    for (const entry of own) {
      const applied = applyOwnChanges(rules.filter(rule => rule && rule.ruleset_id === entry.id), entry.changes);
      if (applied) rules = [...rules.filter(rule => !rule || rule.ruleset_id !== entry.id), ...applied];
    }
    ownAfter = settingsVerdict(requiredChecks, { ...read, rules });
  }
  return verdict(status, null, checks, { toolkit_ruleset: read.toolkit_ruleset, toolkit_ruleset_left: toolkitRulesetLeft(read, requiredChecks), slug, own_rulesets: own, own_after: ownAfter, required_checks: [...requiredChecks] });
}

// Why unverified protection (a defaultBranchProtection result) is not confirmed, when the only cause is
// what the repository's own workflow files say: each such line (it names its file, and the line where
// the file is outside the reader's subset), or null when anything else is unconfirmed too, such as a
// GitHub read or a workflow file git could not read. The failure this prevents: S7 then said only "the
// repository settings or default-branch protection could not be read", and every session start sent
// agents to check the sign-in and the network (SQAG takeover review A1, 18 December 2026).
function workflowCause(result) {
  if (!result || result.status !== 'unverified' || !result.checks) return null;
  if (SETTINGS_CHECKS.some(id => !result.checks[id] || result.checks[id].status !== 'ok')) return null;
  const lines = new Set();
  for (const id of ['P3', 'P4', 'P7']) {
    const check = result.checks[id];
    if (!check || check.status === 'ok') continue;
    if (check.status !== 'unverified' || !Array.isArray(check.findings)) return null;
    for (const finding of check.findings) {
      if (!finding || finding.unverified !== true || finding.read_failed) return null;
      if (finding.file) lines.add(finding.detail);
    }
  }
  return lines.size ? [...lines] : null;
}

module.exports = Object.freeze({
  RULESET_NAME,
  workflowCause,
  SETTINGS_CHECKS,
  GITHUB_ACTIONS_APP_ID,
  WORKFLOW_TREE_FIELDS,
  readWorkflow,
  producerVerdict,
  requiredCheckProducers,
  defaultBranchProducers,
  mergedProducers,
  workflowsFromTree,
  settingsVerdict,
  protectionRulesetBody,
  ghProtectionReader,
  ghProtectionRulesetWriter,
  ownRulesetChanges,
  applyOwnChanges,
  ghOwnRulesetWriter,
  ownRulesetWords,
  defaultBranchProtection,
});
