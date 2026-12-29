#!/usr/bin/env node
'use strict';

// The Toolkit Tests workflow: one template (repo/contracts/ci/toolkit-tests.yml) rendered with a
// repository's test config (.github/toolkit-tests.json) into .github/workflows/toolkit-tests.yml.
// The Toolkit carries its own rendered copy and runs its tests only through it.
//
//   node repo/scripts/toolkit-tests-workflow.cjs --check   the drift guard: the copy equals its render
//   node repo/scripts/toolkit-tests-workflow.cjs --write   writes the render to the copy
//
// The render changes only:
//   - a managed header line, as every Toolkit workflow copy carries (toolkit-cloud-workflows-render.cjs
//     MARKER, id `tests`): the Toolkit commit it was rendered at, the hash of the body with its action
//     pins left out, and the layout;
//   - the placeholder lines: `#toolkit-tests:services` (the config's service containers, Linux legs),
//     `#toolkit-tests:setup` (the repository's setup action, when `setup` is true) and
//     `#toolkit-tests:secrets` (the config's secret names, as the test step's environment);
//   - for a governed repository, which runs the Toolkit's engine at a pinned commit (owner decision
//     INT-TK421-1627: a pinned commit that moves with the rules refresh pull request), a Toolkit
//     checkout at that commit into .toolkit/ after each checkout, and `node repo/scripts/` paths,
//     which become `node .toolkit/repo/scripts/`. The Toolkit's own copy runs its own checkout (self),
//     so a pull request's engine change is what its own run uses.
// The legs are not written here: the route job reads them from the config (fromJSON), so a change of
// legs or of their files needs no new render. The drift guard compares the whole file with its
// render, so a narrowed command, a condition, a masked exit code, a matrix edit or a leg that ignores
// its shard is a difference; only a Dependabot update of an action pin (same action, full commit SHA
// and version comment) passes, and the marker's commit may be any commit. A template that no longer
// has the shape the render expects stops it instead of producing a wrong copy.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { MARKER, TOOLKIT_REPOSITORY, TOOLKIT_PATH, bodyHash, checkoutPin, normalise } = require('./toolkit-cloud-workflows-render.cjs');
const { CONFIG_REL, SETUP_ACTION, configErrors } = require('./test-split/config.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ID = 'tests';
const LAYOUT = 1;
const TEMPLATE_REL = 'repo/contracts/ci/toolkit-tests.yml';
const WORKFLOW_REL = '.github/workflows/toolkit-tests.yml';
const SETUP_ACTION_REL = `${SETUP_ACTION}/action.yml`;
const SHA = /^[0-9a-f]{40}$/;
const NOTE_SELF = `# Rendered from the Toolkit's template (${TEMPLATE_REL}) and this repository's ${CONFIG_REL}. Do not edit it here: change the template or the config, then run node repo/scripts/toolkit-tests-workflow.cjs --write.`;
const NOTE_PINNED = '# A copy of the Toolkit\'s test workflow, rendered at the Toolkit commit above for this repository\'s .github/toolkit-tests.json. It runs the Toolkit\'s test engine at that commit. Do not edit it here: refresh the repository rules to update it.';
const PLACEHOLDERS = Object.freeze({ services: 1, history: 2, setup: 2, secrets: 2 });
const USAGE = 'Usage: node repo/scripts/toolkit-tests-workflow.cjs --check | --write';

// Ways to make a test step pass without running the tests; none may appear in a test workflow.
const FORBIDDEN = Object.freeze([
  [/continue-on-error/, 'continue-on-error'],
  [/\|\|\s*(true|exit|:|echo\b)/, 'a command that hides a failure with ||'],
  [/\bset\s+\+e\b/, 'set +e'],
  [/shell["']?\s*:/, 'a shell: setting (a custom shell can drop bash -e)'],
  [/(^|[;&|]\s*|\s)exit\s+0\b/m, 'exit 0'],
  [/--test-(name|skip)-pattern|--test-only|--test-shard/, 'a node --test filter'],
  [/^\s*if:\s*(false|\$\{\{\s*false\s*\}\})\s*$/m, 'if: false'],
  [/^\s*(include|exclude):/m, 'a matrix include or exclude'],
  [/node --test\b/, 'node --test outside the runner'],
]);

class RenderError extends Error {}

// Two things keep a short job alive when GitHub sends slowly, and neither does the other's part.
// This limit, at the end of every checkout step, is for a fetch that brings nothing: it does not end by
// itself, and actions/checkout tries again only after an error, so Git ends one that brings under 1000
// bytes a second for 60 seconds. Three such tries and the two waits (20 seconds at most) take 220 seconds,
// or about 240 when each stops half way, which fit in a job of 5 minutes. The lines sit on the step, not
// on the job, so no test and no push gets them. A fetch that is slow but brings something is never ended: it fits in its job
// because a job that reads no history fetches one commit (ONE_COMMIT_JOBS), a fifth of the whole history. A
// higher speed here would end fetches that finish, and the next try can be as slow. All commits without their
// old files (filter: blob:none) are no way out: the files then come after the fetch, in a step the action
// never tries again, and an old one when a command reads it, by then without the sign-in.
const FETCH_LIMIT = Object.freeze(['        env:', '          GIT_HTTP_LOW_SPEED_LIMIT: 1000', '          GIT_HTTP_LOW_SPEED_TIME: 60']);
// The jobs of the template that fetch only the commit they run: their commands read no history (the light or
// full choice and the legs come from GitHub, and tests-gate only lists the files of the commit). The jobs that
// run a repository's tests get the whole history, depth 0, since a test may read it, unless its config says that none
// does (`history`, test-split/config.cjs).
const ONE_COMMIT_JOBS = Object.freeze(['route', 'tests-gate', 'tests']);
// In another repository those jobs download two commits, its own and the Toolkit's. At the slowest speed seen, 70 KB a
// second, 20 minutes hold a repository of 50 MB beside the Toolkit's 12.
const TWO_DOWNLOADS = '    timeout-minutes: 20\n';
const checkoutStep = (checkout, depth) => ['      - name: Checkout', `        uses: ${checkout}`, '        with:', `          fetch-depth: ${depth}`, '          persist-credentials: false', ...FETCH_LIMIT];

// One pinned action line of a job step: the action, a full commit SHA and its version comment.
const PINNED_USES = /^( {8}uses: [A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@)[0-9a-f]{40} # v\d+\.\d+\.\d+$/;

// The workflow text with each action pin update put back to its expected line, so a Dependabot update
// that changes only the commit SHA and version comment of the same action passes. A different action,
// a tag or short ref, a missing version comment or any other edit stays a difference.
function withPinUpdatesAccepted(text, expected) {
  const lines = text.split('\n');
  const pinned = expected.split('\n');
  if (lines.length !== pinned.length) return text;
  return lines.map((line, index) => {
    const found = line.match(PINNED_USES);
    const want = pinned[index].match(PINNED_USES);
    return found && want && found[1] === want[1] ? pinned[index] : line;
  }).join('\n');
}

function forbiddenErrors(text, label, rules = FORBIDDEN) {
  return rules.filter(([pattern]) => pattern.test(text)).map(([, what]) => `${label} must not contain ${what}`);
}

const quote = (value) => `'${value}'`;

function servicesText(services) {
  const names = Object.keys(services);
  if (!names.length) return '';
  const lines = ['    services:'];
  for (const name of names) {
    const service = services[name];
    lines.push(`      ${name}:`, `        image: ${service.image}`);
    if (service.ports) lines.push('        ports:', ...service.ports.map((port) => `          - ${quote(port)}`));
    if (service.env) lines.push('        env:', ...Object.entries(service.env).map(([key, value]) => `          ${key}: ${quote(value)}`));
    if (service.options) lines.push(`        options: ${quote(service.options)}`);
  }
  return `${lines.join('\n')}\n`;
}

function secretsText(secrets) {
  if (!secrets.length) return '';
  return `        env:\n${secrets.map((name) => `          ${name}: \${{ secrets.${name} }}`).join('\n')}\n`;
}

function replacePlaceholder(text, name, value) {
  const line = `#toolkit-tests:${name}\n`;
  const count = text.split(line).length - 1;
  if (count !== PLACEHOLDERS[name]) throw new RenderError(`the template has ${count} ${name} placeholder line(s), not ${PLACEHOLDERS[name]}; the render needs an update.`);
  return text.split(line).join(value);
}

// The rendered body (everything after the managed header line). toolkit: null for a repository that
// runs its own engine (the Toolkit), or the 40-character Toolkit commit a governed copy pins.
function renderBody(template, config, toolkit = null) {
  const errors = configErrors(config);
  if (errors.length) throw new RenderError(`${CONFIG_REL} is not usable:\n- ${errors.join('\n- ')}`);
  if (toolkit !== null && !SHA.test(toolkit)) throw new RenderError('a pinned Toolkit commit must be a full 40-character SHA.');
  let text = normalise(template);
  const testDepth = config.history === 'one-commit' ? 1 : 0;
  text = replacePlaceholder(text, 'services', servicesText(config.services));
  text = replacePlaceholder(text, 'history', `          fetch-depth: ${testDepth}\n`);
  text = replacePlaceholder(text, 'setup', config.setup ? `      - name: Set up the repository\n        uses: ./${SETUP_ACTION}\n\n` : '');
  text = replacePlaceholder(text, 'secrets', secretsText(config.secrets));
  if (toolkit !== null) {
    const checkout = checkoutPin(text);
    const start = text.indexOf('\njobs:\n') + 1;
    const [head, ...jobs] = text.slice(start).split(/^(?= {2}[A-Za-z0-9_-]+:\n)/m);
    // A job whose name is written in any other way would be read as a part of the job before it.
    const lines = text.slice(start).split('\n').slice(1).filter((line) => !/^\s*(?:#|$)/.test(line));
    const named = (line) => /^ {2}[A-Za-z0-9_-]+:$/.test(line);
    const allNamed = named(lines[0]) && lines.every((line) => named(line) || line.startsWith('   '));
    const oneCommit = jobs.map((job) => ONE_COMMIT_JOBS.includes(/[^ :]+/.exec(job)[0]));
    const steps = jobs.map((job, index) => `${checkoutStep(checkout, oneCommit[index] ? 1 : testDepth).join('\n')}\n`);
    const limit = /^ {4}timeout-minutes: \d+\n/gm;
    if (!checkout || !start || !allNamed || jobs.some((job, index) => job.split(steps[index]).length !== 2 || job.split('actions/checkout').length !== 2 || job.match(limit)?.length !== 1)) throw new RenderError('the template\'s checkout steps changed shape; the render needs an update.');
    const toolkitCheckout = `      - name: Check out the Toolkit\n        uses: ${checkout}\n        with:\n          repository: ${TOOLKIT_REPOSITORY}\n          ref: ${toolkit}\n          path: ${TOOLKIT_PATH}\n          persist-credentials: false\n${FETCH_LIMIT.join('\n')}\n`;
    text = text.slice(0, start) + head + jobs.map((job, index) => (oneCommit[index] ? job.replace(limit, TWO_DOWNLOADS) : job).replace(steps[index], () => `${steps[index]}\n${toolkitCheckout}`)).join('');
    text = text.replace(/node repo\/scripts\//g, `node ${TOOLKIT_PATH}/repo/scripts/`);
  }
  if (/#toolkit-tests:/.test(text)) throw new RenderError('the template has a placeholder the render does not know.');
  return `${toolkit === null ? NOTE_SELF : NOTE_PINNED}\n${text}`;
}

// The whole rendered file. commit: the Toolkit commit the header names (for the Toolkit's own copy,
// any commit; for a governed copy, the pinned one). pinned: whether the copy runs that commit.
function render(template, config, { commit, pinned = false }) {
  if (!SHA.test(commit || '')) throw new RenderError('the Toolkit commit must be a full 40-character SHA.');
  const body = renderBody(template, config, pinned ? commit : null);
  return `# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED ${ID} toolkit=${commit} sha256=${bodyHash(body)} layout=${LAYOUT}\n${body}`;
}

// The drift guard for the Toolkit's own copy: every problem, empty when the file is its render.
function workflowErrors(text, template, config) {
  const raw = normalise(text);
  const errors = forbiddenErrors(raw, 'toolkit-tests.yml');
  const marker = MARKER.exec(raw);
  if (!marker || raw.indexOf(marker[0]) !== 0 || marker[1] !== ID || Number(marker[4]) !== LAYOUT) {
    return [...errors, `toolkit-tests.yml must start with its managed header line (id ${ID}, layout ${LAYOUT}); run node repo/scripts/toolkit-tests-workflow.cjs --write`];
  }
  let expected;
  try { expected = render(template, config, { commit: marker[2] }); }
  catch (error) { if (error instanceof RenderError) return [...errors, error.message]; throw error; }
  const found = withPinUpdatesAccepted(raw, expected);
  if (found !== expected) {
    const have = found.split('\n');
    const want = expected.split('\n');
    const at = have.findIndex((line, index) => line !== want[index]);
    errors.push(`toolkit-tests.yml differs from its render of ${TEMPLATE_REL} and ${CONFIG_REL} from line ${(at === -1 ? want.length : at) + 1}; only the commit SHA and version comment of a pinned action may change. Change the template or the config, then run node repo/scripts/toolkit-tests-workflow.cjs --write`);
  }
  return errors;
}

// The repository's setup action runs before the tests on every leg: no failure may be hidden there
// either. A composite action's run step must name its shell, so the one shell it may name is bash.
function setupActionErrors(text) {
  const raw = normalise(text);
  const errors = forbiddenErrors(raw, SETUP_ACTION_REL, FORBIDDEN.filter(([, what]) => !what.startsWith('a shell:')));
  for (const line of raw.split('\n')) if (/shell["']?\s*:/.test(line) && line.trim() !== 'shell: bash') errors.push(`${SETUP_ACTION_REL} may only use shell: bash (found ${line.trim()})`);
  return errors;
}

const readText = (root, rel) => {
  try { return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
};

// Every drift problem of the Toolkit's own copy and setup action in a checkout.
function checkoutErrors(root = ROOT) {
  const text = readText(root, WORKFLOW_REL);
  if (text === null) return [`${WORKFLOW_REL} is missing; run node repo/scripts/toolkit-tests-workflow.cjs --write`];
  let config;
  try { config = JSON.parse(readText(root, CONFIG_REL)); }
  catch (error) { return [`${CONFIG_REL} could not be read (${error.message})`]; }
  const errors = workflowErrors(text, readText(root, TEMPLATE_REL), config);
  if (config && config.setup === true) {
    const action = readText(root, SETUP_ACTION_REL);
    if (action === null) errors.push(`${SETUP_ACTION_REL} is missing, and ${CONFIG_REL} asks for it`);
    else errors.push(...setupActionErrors(action));
  }
  return errors;
}

function headCommit(root) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true });
  const head = String(result.stdout || '').trim();
  if (result.status !== 0 || !SHA.test(head)) throw new RenderError('the checkout has no readable commit.');
  return head;
}

function main(argv = process.argv.slice(2), { root = ROOT, out = process.stdout, err = process.stderr } = {}) {
  if (argv.length !== 1 || !['--check', '--write'].includes(argv[0])) { err.write(`${USAGE}\n`); return 2; }
  if (argv[0] === '--check') {
    const errors = checkoutErrors(root);
    if (errors.length) { err.write(`The Toolkit Tests workflow is not its render:\n- ${errors.join('\n- ')}\n`); return 1; }
    out.write(`${WORKFLOW_REL} is the render of ${TEMPLATE_REL} and ${CONFIG_REL}.\n`);
    return 0;
  }
  try {
    const config = JSON.parse(readText(root, CONFIG_REL));
    const current = readText(root, WORKFLOW_REL);
    // A copy that is already its render keeps its header's commit, so a rerun changes nothing.
    const kept = current && MARKER.exec(normalise(current));
    const commit = kept && kept[1] === ID && !workflowErrors(current, readText(root, TEMPLATE_REL), config).length ? kept[2] : headCommit(root);
    const text = render(readText(root, TEMPLATE_REL), config, { commit });
    fs.mkdirSync(path.dirname(path.join(root, ...WORKFLOW_REL.split('/'))), { recursive: true });
    fs.writeFileSync(path.join(root, ...WORKFLOW_REL.split('/')), text);
    out.write(`Wrote ${WORKFLOW_REL}.\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof RenderError)) throw error;
    err.write(`Not written: ${error.message}\n`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ FETCH_LIMIT, FORBIDDEN, ID, LAYOUT, RenderError, SETUP_ACTION_REL, TEMPLATE_REL, WORKFLOW_REL, checkoutErrors, checkoutStep, forbiddenErrors, main, render, renderBody, setupActionErrors, withPinUpdatesAccepted, workflowErrors });
