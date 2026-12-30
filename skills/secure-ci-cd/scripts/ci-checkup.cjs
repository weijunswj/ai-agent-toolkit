#!/usr/bin/env node
'use strict';

// CI check-up: compares what a repository contains with what its CI actually runs, and lists
// facts and candidate gaps for an agent to judge. Read-only and zero-dependency (Node, plus git
// and a read-only `gh` run listing when they are available). It never edits a file, never runs
// repository code and never fails a build by itself: the exit code is 0 for any report and 2
// only when it cannot run (bad arguments or a refused settings file).
//
// Usage: node ci-checkup.cjs [--repo <dir>] [--base <ref>] [--runs <n>] [--no-github] [--json]
//   --repo       repository folder (default: current folder)
//   --base       only report items touching paths changed since this ref (for change planning)
//   --runs       how many recent green default-branch runs of each workflow to read job times from (default 5)
//   --no-github  skip the GitHub run listing; speed rows say "not checked"
//   --json       machine-readable report
// Tests may pass `jobTimes` (a Map of "workflow / job" to seconds), `runJobs` (a Map of workflow
// name to the most jobs one run started) and `requiredChecks` (a list, or null for unknown) to
// checkup() instead of reading them through gh, and `now` (milliseconds) as the time.
// git and gh run by full path from PATH entries outside the target repository, from a working
// folder outside it, so nothing the repository holds can run.
// Settings: <repo>/.github/ci-checkup.json (optional), schema ci-checkup/v1:
//   { "schema": "ci-checkup/v1",
//     "status_doc": "docs/ci-cd/CURRENT_CICD_STATUS.md",
//     "budgets": { "job_seconds": 600, "unsharded_test_job_seconds": 600 },
//     "concurrent_jobs": 40, "concurrent_jobs_until": "2026-12-31",
//     "ignore": [ { "check": "scripts.untested", "path": "tools/once.sh", "reason": "..." } ] }
// `concurrent_jobs_until` is the last day (UTC) `concurrent_jobs` holds, for a plan that ends; after it the default counts.
// Every ignore entry needs a reason; a path ending in "/" covers the whole folder. "says" is optional: words of
// the finding it answers, so another finding of that check in the same file still shows. For speed.shards an
// entry may name one "job" ("<workflow> / <job>", as the report prints it) and "up_to_seconds", the longest
// measured time its reason holds for: a slower job shows again. An entry with any other key is not used, and
// the report names the key.

const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JobWaits } = require('./ci-waits.cjs');

const SETTINGS_REL = '.github/ci-checkup.json';
const SETTINGS_SCHEMA = 'ci-checkup/v1';
const REPORT_SCHEMA = 'ci-checkup-report/v1';
const DEFAULT_STATUS_DOC = 'docs/ci-cd/CURRENT_CICD_STATUS.md';
const TOOLKIT_SHARDS_REL = '.github/toolkit-tests.json';
const TOOLKIT_SHARDS_SCHEMA = 'toolkit-tests/v1';
// Starting values, not measurements: a repository sets its own in the settings file.
const DEFAULTS = Object.freeze({ job_seconds: null, unsharded_test_job_seconds: 600, runs: 5 });
// Shard findings: at most this many suggested shards, and matrix legs are lopsided when the
// slowest takes at least this ratio of the fastest and at least this many seconds longer.
const MAX_SHARDS = 8;
const LOPSIDED_RATIO = 1.5;
const LOPSIDED_SECONDS = 120;
// Test files with no measured time are raised over this share of all, where Toolkit's timing refresh
// (repo/scripts/refresh-shard-timings.cjs, which asks untimedOverShare too) writes their times.
const UNTIMED_SHARE = 0.1;
// A matrix key that names a split of one suite (legs are only compared across such a key).
const SPLIT_KEY = /^(shards?|groups?|chunks?|parts?|index|indices|splits?|slices?|buckets?|partitions?|ci[-_]?node[-_]?index)$/i;
const SHARD_PLAYBOOK = 'fast-tests-and-sharding playbook, section Arrange Shards In This Repository\'s CI';
// Test file names counted for a shard finding (display only), by the common pattern each matches.
const TEST_PATTERNS = Object.freeze([
  ['test_*.py', /^test_[^/]*\.py$/],
  ['*_test.py', /_test\.py$/],
  ['*_test.go', /_test\.go$/],
  ['*.test.*', /\.test\.[A-Za-z0-9]+$/],
  ['*.spec.*', /\.spec\.[A-Za-z0-9]+$/],
  ['*Test.java', /Test\.java$/],
  ['*_spec.rb', /_spec\.rb$/],
]);
// GitHub-hosted runners run at most 20 jobs at once per account on the Free plan (Pro 40, Team 60,
// Enterprise 500); `concurrent_jobs` in the settings file sets the account's own cap.
const DEFAULT_CONCURRENT_JOBS = 20;
const MIN_REASON = 12;
const IGNORE_KEYS = ['check', 'path', 'reason', 'says', 'job', 'up_to_seconds'];

const SKIP_DIRS = new Set(['.git', 'node_modules', '.tmp', 'dist', 'build', 'vendor', '.venv', 'venv', '__pycache__', 'target', 'coverage', '.next', '.cache']);
const SCRIPT_EXT = /\.(cjs|js|mjs|ts|py|sh|ps1)$/;
const CODE_EXT = /\.(cjs|js|mjs|ts|tsx|jsx|py|go|rs|sh|ps1|rb|java|kt|php|cs)$/;
const TEST_NAME = /(\.(test|spec)\.[A-Za-z0-9]+$)|(^test_[^/]*\.(py|[cm]?js|ts)$)|(_test\.(py|go|[cm]?js|ts)$)/;
// Vendored, example and fixture code is not the repository's own to test.
const NOT_OWN_CODE = /(^|\/)(third[-_]party|examples?|fixtures?|__fixtures__|\.devcontainer)\//;
const TEST_DIR_NAMES = new Set(['test', 'tests', '__tests__', 'spec']);
const CONFIG_NAME = /(^|\/)([^/]*\.config\.[cm]?[jt]s|\.eslintrc\.[cm]?js|\.prettierrc\.[cm]?js|\.?babel\.config\.[cm]?js|[^/]*\.d\.ts)$/;
const RUNNERS = Object.freeze({
  js: /\b(jest|vitest|mocha|ava|tap|node\s+(?:[^\n]*\s)?--test|playwright\s+test|cypress\s+run)\b/,
  py: /\b(pytest|py\.test|unittest|tox|nox)\b/,
  go: /\bgo\s+test\b/,
  rs: /\bcargo\s+(test|nextest)\b/,
});
const MANIFEST_TOOLS = Object.freeze({
  'go.mod': { label: 'Go module', tool: /\bgo\s+(test|build|vet)\b/ },
  'Cargo.toml': { label: 'Rust crate', tool: /\bcargo\s+(test|build|check|clippy|nextest)\b/ },
  'pom.xml': { label: 'Maven project', tool: /\bmvnw?\b/ },
  'build.gradle': { label: 'Gradle project', tool: /\bgradlew?\b/ },
  'build.gradle.kts': { label: 'Gradle project', tool: /\bgradlew?\b/ },
  'pyproject.toml': { label: 'Python project', tool: /\b(python3?|pip3?|pytest|uv|poetry|tox|nox|ruff|mypy|hatch|pdm)\b/ },
  'setup.py': { label: 'Python project', tool: /\b(python3?|pip3?|pytest|uv|poetry|tox|nox|ruff|mypy|hatch|pdm)\b/ },
});
const PACKAGE_SCRIPTS = Object.freeze(['test', 'lint', 'build', 'typecheck']);
const PM_BUILTINS = new Set(['install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'exec', 'dlx', 'x', 'npx', 'audit', 'publish', 'pack', 'link', 'init', 'create', 'outdated', 'update', 'up', 'upgrade', 'config', 'set', 'cache', 'why', 'list', 'ls', 'version', 'help', 'login', 'whoami', 'prune', 'dedupe', 'rebuild', 'fetch', 'store', 'import', 'workspace', 'workspaces', 'env', 'setup', 'self-update']);
const CHECKS = Object.freeze({
  'parts.no-ci': 'a repository with code or tests and no CI workflow',
  'parts.package-script': 'a package test, lint, build or typecheck script no CI step runs',
  'parts.manifest': 'a package manifest no CI step builds or tests',
  'parts.docker': 'a Dockerfile or compose build no CI step builds',
  'tests.unreached': 'a test file or test folder no CI step reaches',
  'scripts.untested': 'a script no test names or imports',
  'speed.budget': 'no declared time budget, or a budget not checked in CI',
  'speed.durations': 'more than a tenth of the test files with no measured time',
  'speed.jobs': 'a CI job over its budget',
  'speed.shards': 'a test job with no matrix whose measured time is at or over the unsharded limit, so shards would pay',
  'speed.shards-lopsided': 'matrix legs of one job whose measured times are far apart, so the split needs rebalancing',
  'speed.edits': 'a title, body or label edit that reruns heavy jobs',
  'speed.concurrency': 'a concurrency setting that lets stale runs hold job slots or cancels useful runs',
  'speed.slots': 'one run that starts more than half of the account\'s concurrent jobs',
  'hygiene.unpinned': 'an action not pinned to a full commit SHA',
  'hygiene.permissions': 'a workflow with no permissions block',
  'hygiene.masked': 'a test step whose failure is masked',
  'hygiene.paths': 'a pull request trigger with path filters',
  'hygiene.dependabot': 'no Dependabot entry to keep action pins current',
  'status.doc': 'a CI status document that is missing or does not match the workflows',
  'settings.ignore': 'an ignore entry with a key this check-up does not know, so it is not used',
});

// The checks whose findings come from the job times of finished runs.
const MEASURED_CHECKS = ['speed.jobs', 'speed.shards', 'speed.shards-lopsided', 'speed.slots'];

class UsageError extends Error {}

function toPosix(rel) { return rel.split(path.sep).join('/'); }
function norm(rel) {
  const out = path.posix.normalize(rel.replace(/\\/g, '/')).replace(/^\.\//, '').replace(/\/$/, '');
  return out === '.' ? '' : out;
}
function under(file, dir) { return dir === '' || file === dir || file.startsWith(`${dir}/`); }
// A path counts only when its real location stays inside the repository's real location, so a
// link that leads out of the repository is never read.
const realRoots = new Map();
function realRoot(root) {
  if (!realRoots.has(root)) { try { realRoots.set(root, fs.realpathSync(root)); } catch { realRoots.set(root, path.resolve(root)); } }
  return realRoots.get(root);
}
function inside(root, rel) {
  try {
    const real = fs.realpathSync(path.join(root, rel));
    const base = realRoot(root);
    return real === base || real.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  } catch { return false; }
}
function readText(root, rel) {
  if (!inside(root, rel)) return null;
  try { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); } catch { return null; }
}

// A program's full path from absolute PATH entries outside the target repository (on Windows only
// `.exe`). A bare name would be looked up in the working folder first on Windows, so a git.exe or
// gh.exe planted in the repository could run. Null when none is found.
function resolveExecutable(name, root, { environment = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const api = platform === 'win32' ? path.win32 : path.posix;
  const fold = (value) => (platform === 'win32' ? value.toLowerCase() : value);
  const roots = [api.resolve(root), platform === process.platform ? realRoot(root) : api.resolve(root)].map(fold);
  const inRoot = (dir) => { const d = fold(api.resolve(dir)); return roots.some((r) => d === r || d.startsWith(r.endsWith(api.sep) ? r : r + api.sep)); };
  if (api.isAbsolute(name)) return exists(name) && !inRoot(api.dirname(name)) ? name : null;
  const file = platform === 'win32' ? `${name}.exe` : name;
  const key = Object.keys(environment).find((k) => k.toLowerCase() === 'path');
  for (const entry of String(key ? environment[key] : '').split(platform === 'win32' ? ';' : ':')) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!dir || !api.isAbsolute(dir) || inRoot(dir)) continue;
    const candidate = api.join(dir, file);
    if (exists(candidate)) return candidate;
  }
  return null;
}

// Runs a resolved program outside the repository, with no prompts and no optional git locks.
function run(cmd, args, cwd = os.tmpdir()) {
  if (!cmd) return { ok: false, out: '' };
  try {
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' };
    const result = childProcess.spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout: 60000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return result.error ? { ok: false, out: '' } : { ok: result.status === 0, out: result.stdout || '' };
  } catch { return { ok: false, out: '' }; }
}
// git against the repository by -C, with the file-system monitor hook off so no configured program runs.
function git(tools, root, args) { return run(tools.git, ['-C', root, '-c', 'core.fsmonitor=false', ...args], tools.cwd); }

// ---------------------------------------------------------------------------------------------
// Repository files.

function listFiles(root, tools) {
  const listed = git(tools, root, ['ls-files', '-co', '--exclude-standard', '-z']);
  if (listed.ok && listed.out) {
    return listed.out.split('\0').filter(Boolean).map(norm)
      .filter((rel) => !rel.split('/').some((part) => SKIP_DIRS.has(part)))
      .filter((rel) => { try { return fs.lstatSync(path.join(root, rel)).isFile() && inside(root, rel); } catch { return false; } })
      .sort();
  }
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(rel); }
      else if (entry.isFile()) out.push(rel);
    }
  };
  try { walk(''); } catch (error) { throw new UsageError(`cannot list the files of ${root}: ${error.code || error.message}`); }
  return out.sort();
}

// Whether `value` is a real day written YYYY-MM-DD.
function isDay(value) {
  const at = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(value);
}

function loadSettings(root, now) {
  const text = readText(root, SETTINGS_REL);
  if (text === null) return { present: false, status_doc: null, budgets: {}, concurrent_jobs: DEFAULT_CONCURRENT_JOBS, ignore: [], refused: [] };
  let data;
  try { data = JSON.parse(text); } catch (error) { throw new UsageError(`${SETTINGS_REL} is not valid JSON: ${error.message}`); }
  const errors = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new UsageError(`${SETTINGS_REL} must be a JSON object`);
  if (data.schema !== SETTINGS_SCHEMA) errors.push(`schema must be ${SETTINGS_SCHEMA}`);
  for (const key of Object.keys(data)) if (!['schema', 'status_doc', 'budgets', 'concurrent_jobs', 'concurrent_jobs_until', 'ignore'].includes(key)) errors.push(`unknown key ${key}`);
  if (data.status_doc !== undefined && (typeof data.status_doc !== 'string' || !data.status_doc.trim())) errors.push('status_doc must be a repository path');
  const budgets = data.budgets === undefined ? {} : data.budgets;
  if (!budgets || typeof budgets !== 'object' || Array.isArray(budgets)) errors.push('budgets must be an object');
  else for (const [key, value] of Object.entries(budgets)) {
    if (!['job_seconds', 'unsharded_test_job_seconds'].includes(key)) errors.push(`budgets.${key} is not a known budget`);
    else if (!Number.isFinite(value) || value <= 0) errors.push(`budgets.${key} must be a positive number of seconds`);
  }
  if (data.concurrent_jobs !== undefined && (!Number.isInteger(data.concurrent_jobs) || data.concurrent_jobs <= 0)) errors.push('concurrent_jobs must be a positive whole number');
  const until = data.concurrent_jobs_until;
  if (until !== undefined && !isDay(until)) errors.push('concurrent_jobs_until must be a day written YYYY-MM-DD');
  if (until !== undefined && data.concurrent_jobs === undefined) errors.push('concurrent_jobs_until goes with concurrent_jobs');
  const ignore = data.ignore === undefined ? [] : data.ignore;
  // A key misspelt would widen what an entry hides. Such an entry is set aside and named in the report, and
  // the rest still runs: refusing the whole file would end every check over one word.
  const refused = [];
  if (!Array.isArray(ignore)) errors.push('ignore must be a list');
  else ignore.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') { errors.push(`ignore[${index}] must be an object`); return; }
    const unknown = Object.keys(entry).filter((key) => !IGNORE_KEYS.includes(key));
    if (unknown.length) { refused.push({ entry, index, unknown }); return; }
    if (!CHECKS[entry.check]) errors.push(`ignore[${index}].check must be one of ${Object.keys(CHECKS).join(', ')}`);
    if (typeof entry.path !== 'string' || !entry.path.trim()) errors.push(`ignore[${index}].path must be a repository path`);
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < MIN_REASON) errors.push(`ignore[${index}] needs a reason of at least ${MIN_REASON} characters`);
    if (entry.says !== undefined && (typeof entry.says !== 'string' || !entry.says.trim())) errors.push(`ignore[${index}].says must be words of the finding as the report prints it`);
    if ((entry.job !== undefined || entry.up_to_seconds !== undefined) && entry.check !== 'speed.shards') errors.push(`ignore[${index}].job and up_to_seconds go with speed.shards only`);
    if (entry.job !== undefined && (typeof entry.job !== 'string' || !entry.job.trim())) errors.push(`ignore[${index}].job must be a job name as the report prints it`);
    if (entry.up_to_seconds !== undefined && (!Number.isFinite(entry.up_to_seconds) || entry.up_to_seconds <= 0)) errors.push(`ignore[${index}].up_to_seconds must be a positive number of seconds`);
  });
  if (errors.length) throw new UsageError(`${SETTINGS_REL} refused: ${errors.join('; ')}`);
  const ended = until !== undefined && now >= Date.parse(until) + 86400000 ? until : null;
  return { present: true, status_doc: data.status_doc ? norm(data.status_doc) : null, budgets: budgets || {}, concurrent_jobs: (!ended && data.concurrent_jobs) || DEFAULT_CONCURRENT_JOBS, ended, ignore: ignore.filter((entry) => !refused.some((one) => one.entry === entry)), refused };
}

// ---------------------------------------------------------------------------------------------
// Workflows: a line reader for the parts of GitHub Actions YAML this check needs.

function indentOf(line) { return line.length - line.trimStart().length; }
function unquote(value) { return value.trim().replace(/^(['"])(.*)\1$/, '$2'); }

function blockValue(lines, index, keyIndent, inline) {
  const value = inline.replace(/\s+#.*$/, '').trim();
  if (!/^[|>][-+0-9]*$/.test(value)) return { text: unquote(inline), end: index };
  const body = [];
  let end = index;
  for (let i = index + 1; i < lines.length; i++) {
    if (lines[i].trim() && indentOf(lines[i]) <= keyIndent) break;
    body.push(lines[i]);
    end = i;
  }
  const strip = Math.min(...body.filter((line) => line.trim()).map(indentOf), Infinity);
  return { text: body.map((line) => line.slice(Number.isFinite(strip) ? strip : 0)).join('\n'), end };
}

// Keys of a mapping block that starts at `start` with keys at `indent`.
function mapKeys(lines, start, end, indent) {
  const keys = [];
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith('#') || indentOf(line) !== indent) continue;
    const match = line.trim().match(/^(?:-\s+)?("?[\w-]+"?)\s*:\s*(.*)$/);
    if (match) keys.push({ key: match[1].replace(/"/g, ''), value: match[2], line: i });
  }
  return keys;
}

function blockEnd(lines, start, indent) {
  for (let i = start + 1; i < lines.length; i++) if (lines[i].trim() && !lines[i].trimStart().startsWith('#') && indentOf(lines[i]) <= indent) return i;
  return lines.length;
}

function parseSteps(lines, start, end) {
  const steps = [];
  let itemIndent = null;
  const starts = [];
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (itemIndent === null && /^\s*-\s/.test(line)) itemIndent = indentOf(line);
    if (itemIndent !== null && indentOf(line) === itemIndent && /^\s*-\s/.test(line)) starts.push(i);
  }
  starts.forEach((first, n) => {
    const last = n + 1 < starts.length ? starts[n + 1] : end;
    const block = lines.slice(first, last);
    block[0] = block[0].replace(/^(\s*)-\s/, '$1  ');
    const keyIndent = itemIndent + 2;
    const step = { line: first + 1 };
    for (let i = 0; i < block.length; i++) {
      if (indentOf(block[i]) !== keyIndent) continue;
      const match = block[i].trim().match(/^([\w-]+)\s*:\s*(.*)$/);
      if (!match) continue;
      const { text, end: stop } = blockValue(block, i, keyIndent, match[2]);
      step[match[1]] = text;
      if (match[1] === 'with' || match[1] === 'env') step[match[1]] = block.slice(i + 1, stop + 1 > i + 1 ? stop + 1 : blockEnd(block, i, keyIndent)).join('\n');
      i = Math.max(i, stop);
    }
    steps.push(step);
  });
  return steps;
}

function defaultsShell(lines, start, end, indent) {
  const defaults = mapKeys(lines, start, end, indent).find((entry) => entry.key === 'defaults');
  if (!defaults) return '';
  const match = lines.slice(defaults.line, blockEnd(lines, defaults.line, indent)).join('\n').match(/shell:\s*(.+)/);
  return match ? unquote(match[1].trim()) : '';
}

function defaultsDir(lines, start, end, indent) {
  const defaults = mapKeys(lines, start, end, indent).find((entry) => entry.key === 'defaults');
  if (!defaults) return '';
  const match = lines.slice(defaults.line, blockEnd(lines, defaults.line, indent)).join('\n').match(/working-directory:\s*(.+)/);
  return match ? norm(unquote(match[1])) : '';
}

// Resolve only literal labels and a directly referenced matrix axis. Other expressions stay
// unknown (null); words in step names, scripts or unrelated matrix axes say nothing about runners.
function windowsRunner(lines, keys, end, indent) {
  const runner = keys.find((entry) => entry.key === 'runs-on');
  if (!runner) return null;
  const withoutComment = (value) => value.replace(/(?:^|\s+)#.*$/, '').trim();
  const labels = (value) => {
    const clean = unquote(withoutComment(value));
    if (!clean || /\$\{\{|[{}]/.test(clean)) return null;
    return clean.replace(/^\[|\]$/g, '').split(',').map((label) => unquote(label.trim()));
  };
  const readLabels = (entry, stop) => withoutComment(entry.value) ? labels(entry.value) : lines.slice(entry.line + 1, stop)
    .filter((line) => line.trim() && !line.trimStart().startsWith('#'))
    .flatMap((line) => /^\s*-\s+/.test(line) ? labels(line.replace(/^\s*-\s+/, '')) || [null] : [null]);
  const value = unquote(withoutComment(runner.value));
  let values;
  const reference = value.match(/^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/);
  if (reference) {
    const strategy = keys.find((entry) => entry.key === 'strategy');
    const strategyKeys = strategy ? mapKeys(lines, strategy.line + 1, blockEnd(lines, strategy.line, indent), indent + 2) : [];
    const matrix = strategyKeys.find((entry) => entry.key === 'matrix');
    if (!matrix || matrix.value.trim()) return null;
    const matrixEnd = blockEnd(lines, matrix.line, indent + 2);
    const matrixKeys = mapKeys(lines, matrix.line + 1, matrixEnd, indent + 4);
    const axis = matrixKeys.find((entry) => entry.key === reference[1]);
    // Include entries can add another runner. Leave that combination for judgement.
    if (!axis || matrixKeys.some((entry) => entry.key === 'include')) return null;
    values = readLabels(axis, blockEnd(lines, axis.line, indent + 4));
  } else {
    values = readLabels(runner, Math.min(end, blockEnd(lines, runner.line, indent)));
  }
  if (!values || !values.length || values.some((label) => !label)) return null;
  return values.some((label) => /windows/i.test(label));
}

// The top-level entries of a YAML flow value (`[a, b]` or `{a: x, b: {c: [d]}}`), each with its key
// (or the bare item) and its own value text, cut at the matching bracket; a plain scalar is one entry.
// The axes of a job's `strategy.matrix`: { key, values } with values a list of plain strings, or
// null when they are not literal (an expression, a map or an include-only matrix).
function matrixAxes(lines, keys, indent) {
  const strategy = keys.find((entry) => entry.key === 'strategy');
  if (!strategy) return [];
  const strategyKeys = mapKeys(lines, strategy.line + 1, blockEnd(lines, strategy.line, indent), indent + 2);
  const matrix = strategyKeys.find((entry) => entry.key === 'matrix');
  if (!matrix || matrix.value.trim()) return [];
  const end = blockEnd(lines, matrix.line, indent + 2);
  const axisIndent = (lines.slice(matrix.line + 1, end).find((line) => line.trim() && !line.trimStart().startsWith('#')) || '').length - (lines.slice(matrix.line + 1, end).find((line) => line.trim() && !line.trimStart().startsWith('#')) || '').trimStart().length;
  const plain = (value) => (/^[\w.+-]+$/.test(value) ? value : null);
  return mapKeys(lines, matrix.line + 1, end, axisIndent).filter((axis) => !['include', 'exclude'].includes(axis.key)).map((axis) => {
    const inline = axis.value.replace(/\s+#.*$/, '').trim();
    let raw;
    if (inline) raw = /^\[.*\]$/.test(inline) ? inline.slice(1, -1).split(',').map((value) => unquote(value.trim())).filter(Boolean) : null;
    else raw = lines.slice(axis.line + 1, blockEnd(lines, axis.line, axisIndent)).filter((line) => line.trim() && !line.trimStart().startsWith('#')).map((line) => (/^\s*-\s+/.test(line) ? unquote(line.replace(/^\s*-\s+/, '').replace(/\s+#.*$/, '')) : null));
    return { key: axis.key, values: raw && raw.length && raw.every((value) => value && plain(value)) ? raw : null };
  });
}
function flowEntries(text) {
  const t = text.replace(/\s+#.*$/, '').trim();
  if (!/^[[{]/.test(t)) return t ? [{ key: unquote(t), value: '' }] : [];
  const out = [];
  const push = (part) => { const m = part.match(/^\s*['"]?([\w-]+)['"]?\s*(?::\s*([\s\S]*))?$/); if (m) out.push({ key: m[1], value: (m[2] || '').trim() }); };
  let depth = 0;
  let start = 1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) { push(t.slice(start, i)); break; } }
    else if (c === ',' && depth === 1) { push(t.slice(start, i)); start = i + 1; }
  }
  return out;
}

// Events named under `on:`: inline (`on: push`, `on: [push, pull_request]`, a flow map) or as a block.
function triggerEvents(lines, onKey) {
  if (!onKey) return [];
  const inline = onKey.value.replace(/\s+#.*$/, '').trim();
  if (inline) return flowEntries(inline).map((entry) => entry.key);
  const end = blockEnd(lines, onKey.line, 0);
  const first = lines.slice(onKey.line + 1, end).find((line) => line.trim() && !line.trimStart().startsWith('#'));
  if (!first) return [];
  const indent = indentOf(first);
  const events = mapKeys(lines, onKey.line + 1, end, indent).map((entry) => entry.key);
  for (let i = onKey.line + 1; i < end; i++) if (indentOf(lines[i]) === indent && /^\s*-\s+['"]?\w+['"]?\s*$/.test(lines[i])) events.push(unquote(lines[i].trim().slice(1)));
  return events;
}

// A key's inline value plus its nested block, as one text (for `concurrency:` and `if:`).
function keyText(lines, entry, indent) {
  if (!entry) return null;
  return [entry.value, ...lines.slice(entry.line + 1, blockEnd(lines, entry.line, indent))].join('\n');
}

// `needs:` as a list of job ids: one name, a flow list or a block list.
function needsOf(text) {
  if (text === null) return [];
  const [inline, ...block] = text.split('\n');
  if (inline.replace(/\s+#.*$/, '').trim()) return flowEntries(inline).map((entry) => entry.key);
  return block.map((line) => line.replace(/\s+#.*$/, '').trim()).filter((line) => line.startsWith('-')).map((line) => unquote(line.slice(1)));
}

// `concurrency:` as its text and whether cancel-in-progress is a plain `true` (an expression such as
// `${{ github.event_name == 'pull_request' }}` is a choice the author made, so it is not judged).
function concurrencyOf(text) {
  if (text === null) return null;
  const cancel = (text.match(/cancel-in-progress['"]?\s*:\s*['"]?([^,}\s'"]+)/) || [])[1];
  return { text, cancels: cancel === 'true' };
}

function parseWorkflow(rel, text) {
  const lines = text.split('\n');
  const top = mapKeys(lines, 0, lines.length, 0);
  const onKey = top.find((entry) => ['on', 'true'].includes(entry.key));
  const onLines = onKey ? lines.slice(onKey.line, blockEnd(lines, onKey.line, 0)) : [];
  // Path filters under a pull_request trigger: in its own block (any indentation) or flow style.
  let prPathFilters = onLines.length > 0 && /pull_request(?:_target)?['"]?\s*:\s*\{[^}]*\bpaths(-ignore)?\b/.test(onLines[0]);
  onLines.forEach((line, i) => {
    const match = line.match(/^(\s*)(?:-\s+)?['"]?pull_request(?:_target)?['"]?\s*:(.*)$/);
    if (!match) return;
    if (/\bpaths(-ignore)?\b/.test(match[2])) prPathFilters = true;
    for (let j = i + 1; j < onLines.length; j++) {
      if (!onLines[j].trim() || onLines[j].trim().startsWith('#')) continue;
      if (indentOf(onLines[j]) <= match[1].length) break;
      if (/^\s*['"]?paths(-ignore)?['"]?\s*:/.test(onLines[j])) prPathFilters = true;
    }
  });
  // `edited` in the types of a pull request trigger: a title, body or base edit starts a new run.
  let prEdited = false;
  const editedTypes = (text) => /\btypes\b[\s\S]*\bedited\b/.test(text);
  if (onKey && flowEntries(onKey.value).some((entry) => /^pull_request(_target)?$/.test(entry.key) && editedTypes(entry.value))) prEdited = true;
  onLines.forEach((line, i) => {
    const match = i === 0 ? null : line.match(/^(\s*)(?:-\s+)?['"]?pull_request(?:_target)?['"]?\s*:(.*)$/);
    if (!match) return;
    const block = [match[2]];
    for (let j = i + 1; j < onLines.length && (!onLines[j].trim() || indentOf(onLines[j]) > match[1].length); j++) block.push(onLines[j].replace(/\s+#.*$/, ''));
    if (editedTypes(block.join('\n'))) prEdited = true;
  });
  const workflow = {
    rel,
    text,
    name: unquote((top.find((entry) => entry.key === 'name') || { value: '' }).value),
    events: triggerEvents(lines, onKey),
    prEdited,
    concurrency: concurrencyOf(keyText(lines, top.find((entry) => entry.key === 'concurrency'), 0)),
    permissions: top.some((entry) => entry.key === 'permissions'),
    prPathFilters,
    dir: defaultsDir(lines, 0, lines.length, 0),
    shell: defaultsShell(lines, 0, lines.length, 0),
    jobs: [],
  };
  const jobsKey = top.find((entry) => entry.key === 'jobs');
  if (!jobsKey) return workflow;
  const jobsEnd = blockEnd(lines, jobsKey.line, 0);
  const jobIndent = (lines.slice(jobsKey.line + 1, jobsEnd).find((line) => line.trim() && !line.trimStart().startsWith('#')) || '  ').length - (lines.slice(jobsKey.line + 1, jobsEnd).find((line) => line.trim() && !line.trimStart().startsWith('#')) || '  ').trimStart().length;
  for (const job of mapKeys(lines, jobsKey.line + 1, jobsEnd, jobIndent)) {
    const end = blockEnd(lines, job.line, jobIndent);
    const keys = mapKeys(lines, job.line + 1, end, jobIndent + 2);
    const stepsKey = keys.find((entry) => entry.key === 'steps');
    const body = lines.slice(job.line, end).join('\n');
    workflow.jobs.push({
      id: job.key,
      name: unquote((keys.find((entry) => entry.key === 'name') || { value: '' }).value),
      line: job.line + 1,
      permissions: keys.some((entry) => entry.key === 'permissions'),
      if: keyText(lines, keys.find((entry) => entry.key === 'if'), jobIndent + 2) || '',
      needs: needsOf(keyText(lines, keys.find((entry) => entry.key === 'needs'), jobIndent + 2)),
      concurrency: concurrencyOf(keyText(lines, keys.find((entry) => entry.key === 'concurrency'), jobIndent + 2)),
      continueOnError: keys.some((entry) => entry.key === 'continue-on-error' && !/^false$/i.test(unquote(entry.value))),
      matrix: /\bmatrix:/.test(body),
      axes: matrixAxes(lines, keys, jobIndent + 2),
      uses: (keys.find((entry) => entry.key === 'uses') || {}).value,
      dir: defaultsDir(lines, job.line + 1, end, jobIndent + 2) || workflow.dir,
      shell: defaultsShell(lines, job.line + 1, end, jobIndent + 2) || workflow.shell,
      windows: windowsRunner(lines, keys, end, jobIndent + 2),
      steps: stepsKey ? parseSteps(lines, stepsKey.line + 1, blockEnd(lines, stepsKey.line, jobIndent + 2)) : [],
    });
  }
  return workflow;
}

// ---------------------------------------------------------------------------------------------
// What CI reaches: commands, the package scripts they call, the files they name, and the
// require/import closure of those files.

function tokens(text) {
  return (text.match(/[A-Za-z0-9_@.\/\\-]+/g) || []).map((token) => token.replace(/^['"]|['"]$/g, ''));
}

function packageInvocations(command) {
  const calls = [];
  const words = command.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const pm = words[i].replace(/^.*\//, '');
    if (!['npm', 'pnpm', 'yarn', 'bun'].includes(pm)) continue;
    let dir = null;
    let all = false;
    let name = null;
    for (let j = i + 1; j < words.length; j++) {
      const word = words[j];
      if (/^(&&|\|\||;|\|)$/.test(word)) break;
      if (['--prefix', '-C', '--cwd', '--dir'].includes(word)) { dir = words[++j]; continue; }
      if (['--workspaces', '-ws', '-r', '--recursive'].includes(word)) { all = true; continue; }
      if (['--filter', '-w', '--workspace', '-F'].includes(word)) { all = true; j++; continue; }
      if (word.startsWith('-')) continue;
      if (word === 'run' || word === 'run-script') continue;
      if (pm === 'npm' && ['t', 'tst'].includes(word)) name = 'test';
      else if (PM_BUILTINS.has(word)) name = null;
      else name = word;
      break;
    }
    if (name) calls.push({ name, dir: dir ? norm(dir) : null, all });
  }
  return calls;
}

// Splits a shell line into commands at `&&` and `;`, and cuts it at the first `#` that starts a
// word, all outside quotes; a backslash outside single quotes escapes the next character. A line
// that ends inside an open quote falls back to a plain cut and split.
function shellParts(line) {
  const parts = [];
  let quote = null;
  let start = 0;
  let i = 0;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && quote !== "'") { i++; continue; }
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
    else if (ch === ';' || (ch === '&' && line[i + 1] === '&')) { parts.push(line.slice(start, i)); if (ch === '&') i++; start = i + 1; }
  }
  if (quote) return line.replace(/(^|\s)#.*$/, '').split(/&&|;/);
  parts.push(line.slice(start, i));
  return parts;
}

function commandLines(text, baseDir) {
  // Split on newlines and `&&`, following `cd <dir>` so later commands use that folder.
  const out = [];
  let dir = baseDir;
  for (const raw of text.split('\n')) {
    // A comment names a file without running it.
    for (const part of shellParts(raw)) {
      const cmd = part.trim();
      if (!cmd || cmd.startsWith('#')) continue;
      const cd = cmd.match(/^cd\s+(\S+)$/);
      if (cd) { dir = norm(path.posix.join(dir, unquote(cd[1]))); continue; }
      out.push({ cmd, dir });
    }
  }
  return out;
}

function resolveImport(files, fromRel, spec) {
  const base = norm(path.posix.join(path.posix.dirname(fromRel), spec));
  for (const suffix of ['', '.js', '.cjs', '.mjs', '.ts', '.tsx', '.json', '/index.js', '/index.cjs', '/index.ts']) if (files.has(base + suffix)) return base + suffix;
  return null;
}

function importsOf(files, rel, text) {
  const out = [];
  if (/\.(cjs|js|mjs|ts|tsx|jsx)$/.test(rel)) {
    const re = /(?:require\(\s*|import\s*\(\s*|from\s+|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
    let match;
    while ((match = re.exec(text))) { const hit = resolveImport(files, rel, match[1]); if (hit) out.push(hit); }
  }
  if (rel.endsWith('.py')) {
    // Plain imports and importlib.import_module("name"); a test that puts a sibling folder such
    // as ../scripts or ../src on sys.path is covered by looking there too.
    const re = /^\s*(?:from\s+(\.*[\w.]*)\s+import\s+\(?([\w ,]+)|import\s+([\w.]+))|import_module\(\s*['"]([\w.]+)['"]/gm;
    const here = path.posix.dirname(rel);
    const parent = norm(path.posix.dirname(here));
    let match;
    while ((match = re.exec(text))) {
      const mod = (match[1] !== undefined ? match[1] : match[3] || match[4]).replace(/^\.+/, '').replace(/\./g, '/');
      // `from pkg import a, b` may name modules pkg/a.py and pkg/b.py as well as names in pkg.
      const names = match[1] !== undefined ? match[2].split(',').map((n) => n.trim().split(/\s+/)[0]).filter(Boolean) : [];
      const mods = [mod, ...names.map((n) => (mod ? `${mod}/${n}` : n))].filter(Boolean);
      for (const dir of [here, parent, path.posix.join(parent, 'src'), path.posix.join(parent, 'scripts'), path.posix.join(parent, 'lib'), '', 'src']) {
        for (const m of mods) for (const cand of [`${m}.py`, `${m}/__init__.py`]) { const full = norm(path.posix.join(dir, cand)); if (files.has(full)) out.push(full); }
      }
      // A bare top-level name (a test that puts a script folder on sys.path) matches that file
      // anywhere, when only one file has the name.
      if (mod && !mod.includes('/')) {
        const hits = [...files].filter((file) => file.endsWith(`/${mod}.py`) || file === `${mod}.py`);
        if (hits.length === 1) out.push(hits[0]);
      }
    }
  }
  return out;
}

// `python -m pkg.mod` runs pkg/mod/__main__.py or pkg/mod.py, wherever the package sits.
function moduleRuns(files, text) {
  const out = [];
  const re = /(?:-m\s+|['"]-m['"]\s*,\s*['"])([A-Za-z_][\w.]*)/g;
  let match;
  while ((match = re.exec(text))) {
    const mod = match[1].replace(/\./g, '/');
    for (const file of files) if (file === `${mod}.py` || file.endsWith(`/${mod}.py`) || file === `${mod}/__main__.py` || file.endsWith(`/${mod}/__main__.py`)) out.push(file);
  }
  return out;
}

// Files a command starts: its first word, or a word after an interpreter (and that
// interpreter's own options). A file a command only names (`py_compile x.py`, `ruff check x.py`)
// or only syntax-checks (`bash -n`, `node --check`) is not started.
const INTERPRETER = /^(node|nodejs|python[0-9.]*|py|bash|sh|zsh|pwsh|powershell|deno|bun|tsx|ts-node|ruby|perl|-file)$/i;
const SYNTAX_ONLY = { node: /^(--check|-c)$/, nodejs: /^(--check|-c)$/, bash: /^-[a-z]*n[a-z]*$/, sh: /^-[a-z]*n[a-z]*$/, zsh: /^-[a-z]*n[a-z]*$/ };
function startedFiles(files, cmd, dirs) {
  const out = new Set();
  const words = cmd.split(/\s+/).filter(Boolean);
  // Words inside a quoted string that spans several words (`echo "run bash x.sh"`) are text, not
  // a program or a file; a single quoted word (`bash "x.sh"`) is still an argument.
  const quoted = [];
  let open = null;
  for (const word of words) {
    const startsOpen = open !== null;
    for (let k = 0; k < word.length; k++) {
      const ch = word[k];
      if (ch === '\\' && open !== "'") { k++; continue; }
      if (open) { if (ch === open) open = null; } else if (ch === '"' || ch === "'") open = ch;
    }
    quoted.push(startsOpen || open !== null);
  }
  const program = (word) => unquote(word).replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
  words.forEach((raw, i) => {
    if (quoted[i]) return;
    const word = unquote(raw);
    let j = i - 1;
    while (j >= 0 && words[j].startsWith('-') && !INTERPRETER.test(words[j])) j--;
    const interpreter = j >= 0 && !quoted[j] && INTERPRETER.test(program(words[j])) ? program(words[j]) : null;
    if (interpreter && SYNTAX_ONLY[interpreter] && words.slice(j + 1, i).some((option) => SYNTAX_ONLY[interpreter].test(option))) return;
    // `-m pkg.mod` counts only straight after python.
    if (word === '-m' && interpreter && /^(python[0-9.]*|py)$/.test(interpreter) && words[i + 1]) {
      for (const rel of moduleRuns(files, `-m ${unquote(words[i + 1])}`)) out.add(rel);
      return;
    }
    if (i !== 0 && !interpreter) return;
    for (const dir of dirs) { const rel = norm(path.posix.join(dir, word.replace(/\\/g, '/'))); if (rel && files.has(rel)) out.add(rel); }
  });
  return out;
}

// The last part of every file's path, once per file list: a word that ends in none of them names no file, and most
// words of a large repository's scripts are such words.
const lastParts = new WeakMap();
function lastPartsOf(files) {
  if (!lastParts.has(files)) lastParts.set(files, new Set([...files].map((rel) => path.posix.basename(rel))));
  return lastParts.get(files);
}

function fileTokens(files, text, dirs) {
  const out = new Set();
  const known = lastPartsOf(files);
  for (const token of new Set(tokens(text))) {
    const clean = token.replace(/\\/g, '/');
    // A word that ends in a slash or a dot part (`a/`, `a/..`) ends in another part once it is read as a path.
    const last = clean.slice(clean.lastIndexOf('/') + 1);
    if (last && last !== '.' && last !== '..' && !known.has(last)) continue;
    for (const dir of dirs) {
      const rel = norm(path.posix.join(dir, clean));
      if (rel && files.has(rel)) out.add(rel);
    }
  }
  return out;
}

function packageScripts(root, files) {
  const out = new Map();
  for (const rel of files) {
    if (path.posix.basename(rel) !== 'package.json') continue;
    try { out.set(norm(path.posix.dirname(rel)), JSON.parse(readText(root, rel)).scripts || {}); } catch { out.set(norm(path.posix.dirname(rel)), {}); }
  }
  return out;
}

function reachAnalysis(root, fileList, workflows) {
  const files = new Set(fileList);
  const packages = packageScripts(root, fileList);
  const texts = []; // { text, dir } reached texts, used for folder and runner matches
  const invoked = new Set(); // `${pkgDir}\0${script}`
  const reached = new Set();
  const started = new Set(); // files a CI command or invoked package script starts
  const queue = [];
  const addFile = (rel) => { if (!reached.has(rel)) { reached.add(rel); queue.push(rel); } };
  const pkgFor = (dir) => { for (let d = dir; ; d = norm(path.posix.dirname(d))) { if (packages.has(d)) return d; if (!d) return null; } };

  const visitCommand = (cmd, dir, depth) => {
    texts.push({ text: cmd, dir, command: true });
    for (const rel of [...fileTokens(files, cmd, [dir, '']), ...moduleRuns(files, cmd)]) addFile(rel);
    for (const rel of startedFiles(files, cmd, [dir, ''])) started.add(rel);
    if (depth > 6) return;
    for (const call of packageInvocations(cmd)) {
      const targets = call.all ? [...packages.keys()] : [call.dir !== null ? norm(path.posix.join(dir, call.dir)) : pkgFor(dir)].filter((d) => d !== null && packages.has(d));
      for (const pkgDir of targets) {
        for (const name of [`pre${call.name}`, call.name, `post${call.name}`]) {
          const script = packages.get(pkgDir)[name];
          if (typeof script !== 'string' || invoked.has(`${pkgDir}\0${name}`)) continue;
          invoked.add(`${pkgDir}\0${name}`);
          for (const line of commandLines(script, pkgDir)) visitCommand(line.cmd, line.dir, depth + 1);
        }
      }
    }
  };

  for (const workflow of workflows) {
    for (const job of workflow.jobs) {
      if (job.uses) for (const rel of fileTokens(files, job.uses.split('@')[0], [''])) addFile(rel);
      for (const step of job.steps) {
        const dir = step['working-directory'] ? norm(unquote(step['working-directory'])) : job.dir;
        if (step.run) for (const line of commandLines(step.run, dir)) visitCommand(line.cmd, line.dir, 0);
        if (step.with) { texts.push({ text: step.with, dir: '' }); for (const rel of fileTokens(files, step.with, [''])) addFile(rel); }
        if (step.uses && step.uses.startsWith('./')) for (const rel of fileTokens(files, step.uses, [''])) addFile(rel);
      }
    }
  }
  while (queue.length) {
    const rel = queue.shift();
    if (!CODE_EXT.test(rel) && !/\.(json|ya?ml|toml)$/.test(rel)) continue;
    const text = readText(root, rel) || '';
    const dir = norm(path.posix.dirname(rel));
    texts.push({ text, dir: '' });
    if (!CODE_EXT.test(rel)) continue;
    for (const hit of importsOf(files, rel, text)) addFile(hit);
    for (const hit of fileTokens(files, text, ['', dir])) if (CODE_EXT.test(hit)) addFile(hit);
  }
  return { files, packages, texts, invoked, reached, started };
}

// ---------------------------------------------------------------------------------------------
// Checks.

function item(level, check, rel, message, fix, facts) { return { level, check, path: rel || '', message, fix: fix || '', ...(facts ? { facts } : {}) }; }
// Values that read as shard indexes: two or more whole numbers that count up by one from 0 or 1.
function shardIndexes(values) {
  if (!values || values.length < 2 || !values.every((value) => /^\d+$/.test(value))) return false;
  const numbers = values.map(Number).sort((a, b) => a - b);
  return numbers[0] <= 1 && numbers.every((number, i) => number === numbers[0] + i);
}

function isTestFile(rel) { return TEST_NAME.test(path.posix.basename(rel)) && CODE_EXT.test(rel); }
function testDirOf(rel) {
  const parts = rel.split('/');
  for (let i = parts.length - 2; i >= 0; i--) if (TEST_DIR_NAMES.has(parts[i])) return parts.slice(0, i + 1).join('/');
  return null;
}
function langOf(rel) {
  if (/\.(cjs|js|mjs|ts|tsx|jsx)$/.test(rel)) return 'js';
  if (rel.endsWith('.py')) return 'py';
  if (rel.endsWith('.go')) return 'go';
  if (rel.endsWith('.rs')) return 'rs';
  return null;
}

// A path is reached when a reached text names it or one of its folders (relative to the repo or
// to the folder the text runs in), or when a test runner for its language runs from a folder
// above it.
// The folders a test runner command covers: its targets (paths, `discover -s <dir>`, or dotted
// module names) when it names any that exist, else the folder it runs in.
function runnerDirs(files, cmd, dir) {
  const dirs = new Set();
  for (const file of files) for (let d = norm(path.posix.dirname(file)); d && !dirs.has(d); d = norm(path.posix.dirname(d))) dirs.add(d);
  const targets = [];
  const words = cmd.split(/\s+/).map(unquote).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word.startsWith('-')) { if (['-s', '--start-directory', '-t', '--top-level-directory', '--rootdir'].includes(word) && words[i + 1]) targets.push(words[++i]); continue; }
    for (const cand of [word, word.replace(/\./g, '/'), `${word.replace(/\./g, '/')}.py`]) {
      const rel = norm(path.posix.join(dir, cand.replace(/\\/g, '/')));
      if (rel && (files.has(rel) || dirs.has(rel))) { targets.push(cand); break; }
    }
  }
  return targets.length ? targets.map((t) => norm(path.posix.join(dir, t.replace(/\\/g, '/')))) : [dir];
}

function makeReachTest(analysis) {
  const named = new Set();
  const runnersAt = { js: [], py: [], go: [], rs: [] };
  for (const { text, dir, command } of analysis.texts) {
    for (const token of new Set(tokens(text))) {
      const clean = token.replace(/\\/g, '/').replace(/\/\*\*?.*$/, '');
      named.add(norm(clean));
      named.add(norm(path.posix.join(dir, clean)));
    }
    // A runner covers a whole folder only as a command (a workflow step or package script) with no
    // explicit targets; a runner named inside a script file, or given targets, covers only what the
    // targets and named paths reach.
    if (command) for (const [lang, re] of Object.entries(RUNNERS)) if (re.test(text)) runnersAt[lang].push(...runnerDirs(analysis.files, text, dir));
  }
  named.delete('');
  return (rel) => {
    if (analysis.reached.has(rel) || named.has(rel)) return true;
    for (let dir = norm(path.posix.dirname(rel)); dir; dir = norm(path.posix.dirname(dir))) if (named.has(dir)) return true;
    const lang = langOf(rel);
    return Boolean(lang && runnersAt[lang].some((dir) => under(rel, dir)));
  };
}

function checkParts(root, fileList, workflows, analysis, reachable) {
  const items = [];
  const ciText = workflows.map((w) => w.text).join('\n');
  for (const [pkgDir, scripts] of analysis.packages) {
    const manifest = pkgDir ? `${pkgDir}/package.json` : 'package.json';
    for (const name of PACKAGE_SCRIPTS) {
      const script = scripts[name];
      if (typeof script !== 'string' || /no test specified/.test(script)) continue;
      if (analysis.invoked.has(`${pkgDir}\0${name}`)) continue;
      const targets = commandLines(script, pkgDir).flatMap((line) => [...startedFiles(analysis.files, line.cmd, [line.dir, ''])]);
      if (targets.length && targets.every((rel) => analysis.started.has(rel))) continue;
      if (ciText.includes(script.trim())) continue;
      items.push(item('GAP', 'parts.package-script', manifest, `the "${name}" script (${script.trim()}) is not run by any CI step`, `add a step that runs it (npm run ${name}${pkgDir ? ` with working-directory: ${pkgDir}` : ''}), or remove the script if it is dead`));
    }
  }
  for (const rel of fileList) {
    const spec = MANIFEST_TOOLS[path.posix.basename(rel)];
    if (!spec) continue;
    const dir = norm(path.posix.dirname(rel));
    const hit = analysis.texts.some(({ text, dir: at }) => spec.tool.test(text) && (under(dir, at) || tokens(text).some((t) => norm(t) === dir && dir)));
    if (!hit) items.push(item('GAP', 'parts.manifest', rel, `no CI step builds or tests this ${spec.label}`, 'add a CI job that installs, lints and tests it, following the secure-ci-cd plan'));
  }
  const dockerfiles = fileList.filter((rel) => /(^|\/)(Dockerfile(\.[\w-]+)?|[\w.-]+\.Dockerfile)$/.test(rel) && !NOT_OWN_CODE.test(rel));
  const dockerBuild = /\bdocker\s+(buildx\s+)?build\b|\bdocker[\s-]compose\s+(build|up)\b|docker\/build-push-action/.test(ciText);
  for (const rel of dockerfiles) {
    if (!dockerBuild) items.push(item('GAP', 'parts.docker', rel, 'no CI step builds this Dockerfile', 'add a build step (docker build or docker/build-push-action) so a broken image fails the PR'));
    else if (dockerfiles.length > 1 && !reachable(rel) && !ciText.includes(path.posix.dirname(rel))) items.push(item('CHECK', 'parts.docker', rel, 'CI builds images, but no step names this Dockerfile or its folder', 'confirm a build step covers it, or add one'));
  }
  for (const rel of fileList.filter((f) => /(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(f))) {
    if (/^\s+build:/m.test(readText(root, rel) || '') && !/\bdocker[\s-]compose\b/.test(ciText)) items.push(item('CHECK', 'parts.docker', rel, 'this compose file builds images and no CI step runs docker compose', 'add a docker compose build or config step if the images ship from this repository'));
  }
  return items;
}

function checkTests(fileList, reachable) {
  const items = [];
  const testFiles = fileList.filter(isTestFile);
  const reportedDirs = new Set();
  for (const rel of testFiles) {
    if (reachable(rel)) continue;
    items.push(item('GAP', 'tests.unreached', rel, 'no CI step runs this test file', 'add its folder or runner to a CI test step, or delete it if it is dead'));
  }
  for (const rel of fileList.filter((f) => CODE_EXT.test(f) && !isTestFile(f))) {
    const dir = testDirOf(rel);
    if (!dir || reportedDirs.has(dir)) continue;
    const inDir = fileList.filter((f) => under(f, dir) && CODE_EXT.test(f));
    if (inDir.some(reachable) || inDir.some(isTestFile)) continue;
    reportedDirs.add(dir);
    items.push(item('CHECK', 'tests.unreached', `${dir}/`, `no CI step reaches the test folder ${dir}/`, 'if it holds tests, run them in CI; if it holds helpers or manual checks, add an ignore with the reason'));
  }
  return items;
}

// Files a script loads: require/import, plus sibling or repository paths it names as strings
// (a reporter or helper passed to a child process, for example).
function loadsOf(files, rel, text) {
  return [...importsOf(files, rel, text), ...[...fileTokens(files, text, [norm(path.posix.dirname(rel)), ''])].filter((hit) => SCRIPT_EXT.test(hit))];
}

function checkScripts(root, fileList, analysis) {
  const files = analysis.files;
  const scripts = fileList.filter((rel) => SCRIPT_EXT.test(rel) && !isTestFile(rel) && !testDirOf(rel) && !CONFIG_NAME.test(rel) && !NOT_OWN_CODE.test(rel));
  const tests = fileList.filter((rel) => isTestFile(rel) || (testDirOf(rel) && CODE_EXT.test(rel)));
  const testText = tests.map((rel) => readText(root, rel) || '').join('\n');
  const covered = new Set();
  const stemOf = (rel) => path.posix.basename(rel).replace(/\.[^.]+$/, '').toLowerCase().replace(/[-.]/g, '_');
  const stems = new Map(scripts.map((rel) => [rel, stemOf(rel).replace(/^(verify|validate|check|run)_/, '')]));
  // A test named after a script (test_auth.py for auth.py, auth_test.go, or test_x_verifier.py
  // for verify_x.py) covers it, matched on whole name parts; when several scripts match one test,
  // only the longest name counts, so test_deploy_template.py covers deploy_template.py, not deploy.py.
  for (const test of tests) {
    const name = stemOf(test);
    const matches = [...stems].filter(([, stem]) => stem.length >= 4 && stem !== 'main'
      && (name === `test_${stem}` || name.startsWith(`test_${stem}_`) || name === `${stem}_test` || name.endsWith(`_${stem}_test`) || name === `${stem}_spec` || name === `${stem}_test_` ));
    const longest = Math.max(0, ...matches.map(([, stem]) => stem.length));
    for (const [rel, stem] of matches) if (stem.length === longest) covered.add(rel);
  }
  for (const rel of scripts) {
    const base = path.posix.basename(rel);
    if (testText.includes(rel) || testText.includes(base)) covered.add(rel);
    // A script a CI command starts is a check or entry point in its own right; a script CI only
    // names (compiles or lints) is not.
    if (analysis.started.has(rel)) covered.add(rel);
    // A thin `python -m` entry point is covered through the package it calls.
    if (base === '__main__.py' && (readText(root, rel) || '').split('\n').filter((line) => line.trim() && !line.trim().startsWith('#')).length <= 30) covered.add(rel);
  }
  // A package script that starts a file makes it a named entry point.
  for (const [pkgDir, pkgScripts] of analysis.packages) for (const script of Object.values(pkgScripts)) if (typeof script === 'string') for (const line of commandLines(script, pkgDir)) for (const rel of startedFiles(files, line.cmd, [line.dir, ''])) covered.add(rel);
  for (const rel of moduleRuns(files, testText)) covered.add(rel);
  // Package scripts that tests call by name cover the files they run.
  for (const [pkgDir, pkgScripts] of analysis.packages) {
    for (const [name, script] of Object.entries(pkgScripts)) {
      if (typeof script !== 'string') continue;
      const named = new RegExp(`(?:run(?:-script)?\\s+|['"\`])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:['"\`\\s]|$)`).test(testText);
      if (named) for (const line of commandLines(script, pkgDir)) for (const rel of startedFiles(files, line.cmd, [line.dir, ''])) covered.add(rel);
    }
  }
  // Tests import scripts, and covered scripts cover what they import.
  const queue = [...covered];
  for (const rel of tests) for (const hit of importsOf(files, rel, readText(root, rel) || '')) if (!covered.has(hit)) { covered.add(hit); queue.push(hit); }
  queue.push(...covered);
  while (queue.length) {
    const rel = queue.shift();
    for (const hit of loadsOf(files, rel, readText(root, rel) || '')) if (!covered.has(hit)) { covered.add(hit); queue.push(hit); }
  }
  return scripts.filter((rel) => !covered.has(rel)).map((rel) => item('CHECK', 'scripts.untested', rel, 'no test names or imports this script', 'add a test if it holds logic worth keeping working; if it is a thin wrapper or one-off, add an ignore with the reason'));
}

function ghJson(tools, args) {
  const result = run(tools.gh, args, tools.cwd);
  if (!result.ok) return null;
  try { return JSON.parse(result.out); } catch { return null; }
}

// The repository's GitHub name from its origin remote, and its default branch, read through gh.
// Null without gh, a login or a github.com origin; `tools.offGithub` says that git answered and no such address was read (an SSH alias may still lead there).
function githubRepo(root, tools) {
  if (tools.githubRepo !== undefined) return tools.githubRepo;
  tools.githubRepo = null;
  const remotes = git(tools, root, ['remote', '-v']);
  const match = remotes.out.match(/^origin\t.*[Gg]it[Hh]ub\.com(?::\d+)?[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/? \(fetch\)/m);
  tools.offGithub = remotes.ok && !match;
  if (!match || !tools.gh || !run(tools.gh, ['auth', 'status'], tools.cwd).ok) return null;
  const view = ghJson(tools, ['repo', 'view', match[1], '--json', 'nameWithOwner,defaultBranchRef']);
  if (!view || !view.defaultBranchRef) return null;
  tools.githubRepo = { slug: view.nameWithOwner, branch: view.defaultBranchRef.name };
  return tools.githubRepo;
}

// Recent green default-branch runs of each workflow file, read with `readGh` (gh arguments to
// parsed JSON, or null): their job times (jobStats). Listed per workflow, so frequent scheduled
// runs never crowd out the CI runs; a workflow GitHub does not know yet (a new file) has no runs.
// Null when no listing could be read at all, so a gh failure says "not checked", never "no runs";
// `unread` names each workflow file whose listing could not be read, so its gap is never silent;
// `unmeasured` those and each one with a run whose jobs could not be read; `unrun` each one that was read and has no
// finished run.
function recentRuns(repo, runs, workflows, readGh) {
  const listed = workflows.map((workflow) => readGh(['run', 'list', '-R', repo.slug, '--workflow', path.posix.basename(workflow.rel), '--branch', repo.branch, '--status', 'success', '--limit', String(runs), '--json', 'databaseId,workflowName']));
  if (listed.length && listed.every((list) => !Array.isArray(list))) return null;
  const read = listed.map((list) => (list || []).map((entry) => ({ workflowName: entry.workflowName, jobs: (readGh(['run', 'view', String(entry.databaseId), '-R', repo.slug, '--json', 'jobs']) || {}).jobs })));
  const where = (test) => workflows.filter((workflow, i) => test(i)).map((workflow) => workflow.rel);
  return { ...jobStats(read.flat()), unread: where((i) => !Array.isArray(listed[i])), unmeasured: where((i) => !Array.isArray(listed[i]) || read[i].some((entry) => !Array.isArray(entry.jobs))), unrun: where((i) => Array.isArray(listed[i]) && !listed[i].length) };
}

// From runs of { workflowName, jobs }: each "workflow / job" key's longest time and median time,
// and the most jobs one run of each workflow started (skipped jobs take no slot).
function jobStats(runs) {
  const times = new Map();
  const samples = new Map();
  const runJobs = new Map();
  for (const entry of runs) {
    let started = 0;
    for (const job of entry.jobs || []) {
      if (!job.startedAt || !job.completedAt) continue;
      if (job.conclusion !== 'skipped') started++;
      const seconds = (Date.parse(job.completedAt) - Date.parse(job.startedAt)) / 1000;
      const key = `${entry.workflowName} / ${job.name}`;
      times.set(key, Math.max(times.get(key) || 0, seconds));
      samples.set(key, [...(samples.get(key) || []), seconds]);
    }
    runJobs.set(entry.workflowName, Math.max(runJobs.get(entry.workflowName) || 0, started));
  }
  const median = (values) => { const sorted = [...values].sort((a, b) => a - b); const mid = sorted.length >> 1; return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2; };
  return { times, medians: new Map([...samples].map(([key, values]) => [key, median(values)])), runJobs };
}

// Tracked test files only (`git ls-files --cached`), so untracked and ignored folders such as
// `.claude/` or `.tmp/` never count; null outside a git work tree. It never walks folders.
function trackedTests(root, tools) {
  const listed = git(tools, root, ['ls-files', '-z', '--cached']);
  if (!listed.ok) return null;
  const files = listed.out.split('\0').filter(Boolean).map(norm)
    .filter((rel) => !rel.split('/').some((part) => SKIP_DIRS.has(part)) && !NOT_OWN_CODE.test(rel));
  const byPattern = [];
  const all = [];
  for (const rel of files) {
    const hit = TEST_PATTERNS.find(([, re]) => re.test(path.posix.basename(rel)));
    if (!hit) continue;
    all.push(rel);
    const row = byPattern.find((entry) => entry.pattern === hit[0]);
    if (row) row.count++; else byPattern.push({ pattern: hit[0], count: 1 });
  }
  return { count: all.length, byPattern, samples: all.slice(0, 3) };
}

function testCountText(tracked) {
  if (!tracked) return 'tracked test files not counted (not a git checkout)';
  if (!tracked.count) return 'no tracked test files with a common test name';
  const patterns = tracked.byPattern.length > 1 ? `: ${tracked.byPattern.map((entry) => `${entry.count} ${entry.pattern}`).join(', ')}` : '';
  return `${tracked.count} tracked test files${patterns}, such as ${tracked.samples.join(', ')}`;
}

function minutes(seconds) { return seconds >= 120 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds)} s`; }

// Whether a title or body edit reruns heavy jobs. A job is light on an edit when its `if` reads
// github.event.action, or when it reads an output of a job it needs (a route job that reads the event
// and says whether the run is light). With route-gated jobs, the jobs still running on an edit are
// the ungated ones other than the route jobs and the aggregates (jobs anywhere after a
// gated job that run on `!cancelled()` or `always()`) and the jobs skipped with them. The workflow is raised when one of those has a
// matrix or they outnumber the gated jobs. GitHub passes a skip down the whole needs chain, so a job
// with the default condition anywhere after a gated job is raised because it is skipped too (as is a job
// that needs a route-gated job directly without `!cancelled()` or `always()`): GitHub counts a skipped
// required check as passed, and a check that needs the skipped job fails. A later job that reads the
// event or runs on `failure()` is skipped on purpose.
function checkEdits(workflow) {
  const routeGated = (job) => job.needs.some((id) => new RegExp(`\\bneeds\\.${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.outputs\\.`).test(job.if));
  const gated = (job) => /github\.event\.action/.test(job.if) || routeGated(job);
  const heavy = workflow.jobs.filter((job) => !gated(job));
  const advice = 'move the checks that read the title or body into a light workflow of their own and leave edited out of this one, or skip the heavy jobs when github.event.action is edited, or when a route job they need says the run is light';
  const reruns = (jobs) => item('CHECK', 'speed.edits', workflow.rel, `an edit to the pull request title or body reruns ${jobs.length} jobs here${jobs.some((job) => job.matrix) ? ' (more with matrix legs)' : ''}, because edited is in the pull request types`, advice);
  const routed = workflow.jobs.filter(routeGated);
  const skipIds = new Set(workflow.jobs.filter(gated).map((job) => job.id));
  const after = new Set(skipIds);
  for (let grew = true; grew;) {
    grew = false;
    for (const job of workflow.jobs) if (!after.has(job.id) && job.needs.some((id) => after.has(id))) { after.add(job.id); grew = true; }
  }
  const defaultCondition = (job) => !/\b(?:always|cancelled|failure)\(\)|\bgithub\./.test(job.if);
  const skippedAfter = heavy.filter((job) => after.has(job.id) && defaultCondition(job));
  const raiseSkipped = (jobs) => jobs.map((job) => item('CHECK', 'speed.edits', `${workflow.rel}:${job.line}`, `job ${job.id} comes after a job that an edit skips and has no condition of its own that still runs it, so it is skipped too: a required check on it counts as passed, and a check that needs it fails`, workflow.jobs.some((other) => other.needs.includes(job.id))
    ? `give it if: \${{ !cancelled() && ${job.needs.map((id) => `needs.${id}.result == 'success'`).join(' && ')} }}, so that only a cancelled run or a job it needs stops it`
    : 'give it if: ${{ always() }}, so that no skipped job and no cancelled run can skip it, and have it only check the results of the jobs it needs, because cancelling a run does not stop it'));
  if (!routed.length) {
    const left = heavy.filter((job) => !skippedAfter.includes(job));
    return (left.length >= 2 ? [reruns(left)] : []).concat(raiseSkipped(skippedAfter));
  }
  const runsAfterSkip = (job) => /!\s*cancelled\(\)|\balways\(\)/.test(job.if);
  const routes = new Set(routed.flatMap((job) => job.needs.filter((id) => new RegExp(`\\bneeds\\.${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.outputs\\.`).test(job.if))));
  const aggregates = new Set(heavy.filter((job) => after.has(job.id) && runsAfterSkip(job)).map((job) => job.id));
  const skipped = heavy.filter((job) => skippedAfter.includes(job) || (job.needs.some((id) => skipIds.has(id)) && !runsAfterSkip(job)));
  const running = heavy.filter((job) => !routes.has(job.id) && !aggregates.has(job.id) && !skipped.includes(job));
  const out = running.some((job) => job.matrix) || running.length > skipIds.size ? [reruns(running)] : [];
  return out.concat(raiseSkipped(skipped));
}

// Delivery speed read from the workflow files alone: edits that rerun heavy jobs, and concurrency
// that keeps stale runs or cancels useful ones. Every item is a CHECK: the agent judges the fix.
const CANCEL_PR_COMMITS = "${{ startsWith(github.event_name, 'pull_request') && github.event.action != 'edited' }}";
function checkDelivery(workflows) {
  const items = [];
  for (const workflow of workflows) {
    const pr = workflow.events.some((event) => /^pull_request(_target)?$/.test(event));
    if (pr && workflow.prEdited) items.push(...checkEdits(workflow));
    const grouped = workflow.concurrency || workflow.jobs.find((job) => job.concurrency);
    if (pr && !grouped) items.push(item('CHECK', 'speed.concurrency', workflow.rel, 'no concurrency group, so a run for an older commit keeps its job slots after a new push', `add concurrency with group \${{ github.workflow }}-\${{ github.event.pull_request.number || github.run_id }} and cancel-in-progress: ${CANCEL_PR_COMMITS}`));
    const top = workflow.concurrency;
    if (!top) continue;
    // Every commit has its own SHA, so a pull request group keyed on it never cancels a stale run.
    // `github.sha` only as a guarded choice (`... && github.sha || ...` or a `|| github.sha` fallback)
    // is taken as keying pushes, not pull requests.
    const perCommit = /\bhead\.sha\b/.test(top.text) || (/\bgithub\.sha\b/.test(top.text) && !/&&\s*github\.sha\s*\|\||\|\|\s*github\.sha\b/.test(top.text));
    if (pr && perCommit) items.push(item('CHECK', 'speed.concurrency', workflow.rel, 'the concurrency group is keyed on the commit SHA, so a new push never cancels the run for the older commit and stale runs keep their job slots', `key the group on the pull request number (github.run_id for pushes) and use cancel-in-progress: ${CANCEL_PR_COMMITS}`));
    if (top.cancels && pr && workflow.prEdited) items.push(item('CHECK', 'speed.concurrency', workflow.rel, 'cancel-in-progress with edited in the types: a title or body edit cancels the full run on the same commit and starts it again', `cancel only for new commits: cancel-in-progress: ${CANCEL_PR_COMMITS}, or split the edit checks into a light workflow`));
    // Pushes need a group of their own (run id or commit): in a shared group a newer pending run
    // replaces the waiting one whatever the cancel setting, so a burst of merges loses a run. Only
    // check workflows (pull request and push) are judged: a push-only job such as a refresh may mean
    // to keep just the newest run.
    if (pr && workflow.events.includes('push') && !/\bgithub\.(run_id|sha)\b/.test(top.text)) items.push(item('CHECK', 'speed.concurrency', workflow.rel, top.cancels ? 'cancel-in-progress is always on and pushes share one group, so pushes to the default branch cancel each other and a merged commit may never finish its run' : 'pushes share one concurrency group, so a burst of merges replaces the waiting run for a merged commit and pushes run one at a time', 'key push runs on the run id, for example group ${{ github.workflow }}-${{ github.event.pull_request.number || github.run_id }}'));
  }
  return items;
}

// Required status checks on the default branch, read-only. `api(args)` returns the parsed answer
// of `gh api <args>` or null. Null means unknown: any read that fails, including the classic
// protection read on a protected branch (it needs admin), never reads as "nothing required".
function requiredCheckNames(api, slug, branch) {
  const info = api([`repos/${slug}/branches/${branch}`]);
  if (!info || typeof info.protected !== 'boolean') return null;
  const rules = api([`repos/${slug}/rules/branches/${branch}`]);
  if (!Array.isArray(rules)) return null;
  const names = [];
  for (const rule of rules) if (rule && rule.type === 'required_status_checks') for (const check of (rule.parameters && rule.parameters.required_status_checks) || []) names.push(check.context);
  if (info.protected) {
    const protection = api([`repos/${slug}/branches/${branch}/protection/required_status_checks`]);
    if (!protection) return null;
    names.push(...(protection.contexts || []), ...(protection.checks || []).map((check) => check.context));
  }
  return names;
}

function requiredChecksFor(root, tools) {
  const repo = githubRepo(root, tools);
  return repo ? requiredCheckNames((args) => ghJson(tools, ['api', ...args]), repo.slug, repo.branch) : null;
}

// The files with no time in this table when they are more than UNTIMED_SHARE of all, else none.
function untimedOverShare(files, times) {
  const untimed = files.filter((file) => typeof (times || {})[file] !== 'number');
  return untimed.length > files.length * UNTIMED_SHARE ? untimed : [];
}

// The test files the config's runner pieces find: the Node ones, and test*.py in the folders of a Python one.
function configuredTests(manifest, fileList) {
  const python = [].concat(manifest.pieces).filter((piece) => piece && piece.runner === 'unittest').flatMap((piece) => piece.dirs);
  return fileList.filter((rel) => /^repo\/tests\/[^/]+\.test\.cjs$/.test(rel) || (python.includes(path.posix.dirname(rel)) && /^test.*\.py$/.test(path.posix.basename(rel))));
}

// The findings, and in `unread` the { check, path } of each one that could not show because its numbers were not read;
// `unrun` marks one whose workflow has no finished run to measure.
function checkSpeed(root, fileList, workflows, analysis, settings, options) {
  const items = [];
  const unread = [];
  const ciText = analysis.texts.map((t) => t.text).join('\n');
  const budgets = { ...DEFAULTS, ...settings.budgets };
  const manifestText = fileList.includes(TOOLKIT_SHARDS_REL) ? readText(root, TOOLKIT_SHARDS_REL) : null;
  let manifest = null;
  try { manifest = manifestText && JSON.parse(manifestText); } catch { /* not the known schema either */ }
  const known = Boolean(manifest) && manifest.schema === TOOLKIT_SHARDS_SCHEMA;
  if (!known && fileList.includes(TOOLKIT_SHARDS_REL)) unread.push({ check: 'speed.budget', path: TOOLKIT_SHARDS_REL }, { check: 'speed.durations', path: TOOLKIT_SHARDS_REL });
  if (known) {
    if (manifest.budgets === undefined) items.push(item('GAP', 'speed.budget', TOOLKIT_SHARDS_REL, 'the test config declares no per-file time budget, so the duration check only reports', 'measure, then add budgets.seconds_per_file per system to the test config'));
    if (!/check-test-durations/.test(workflows.map((w) => w.text).join('\n'))) items.push(item('GAP', 'speed.budget', TOOLKIT_SHARDS_REL, 'no CI step runs the per-file duration check, so a slow file never fails anything', 'add the duration check to the CI job that reads the leg summaries'));
    const tests = configuredTests(manifest, fileList);
    for (const system of Object.keys(manifest.systems || {})) {
      const missing = untimedOverShare(tests, (manifest.durations_seconds || {})[system]);
      if (missing.length) items.push(item('CHECK', 'speed.durations', TOOLKIT_SHARDS_REL, `${missing.length} of ${tests.length} test files have no measured ${system} time, so shard balance is a guess for them`, 'run node repo/scripts/refresh-shard-timings.cjs --write; for test files only a branch has, name its Toolkit Tests run with --run <id>'));
    }
  } else if (!budgets.job_seconds) {
    items.push(item('CHECK', 'speed.budget', SETTINGS_REL, 'no CI job-time budget is declared', `measure the job times, then set budgets.job_seconds in ${SETTINGS_REL}`));
  }
  items.push(...checkDelivery(workflows));
  let measured = null;
  if (options.jobTimes) measured = { times: options.jobTimes, medians: options.jobTimes, runJobs: options.runJobs || new Map() };
  else {
    // With --no-github there is no gh to ask, so this reads the origin remote only.
    const repo = githubRepo(root, options.tools);
    if (repo) measured = recentRuns(repo, options.runs, workflows, (args) => ghJson(options.tools, args));
  }
  // A job over its budget is raised for the repository, the others for their workflow file.
  const unmeasured = measured ? measured.unmeasured || [] : workflows.map((workflow) => workflow.rel);
  unread.push(...unmeasured.flatMap((rel) => MEASURED_CHECKS.map((check) => ({ check, path: check === 'speed.jobs' ? '' : rel }))));
  if (measured && measured.unrun) unread.push(...measured.unrun.flatMap((rel) => MEASURED_CHECKS.filter((check) => check !== 'speed.jobs').map((check) => ({ check, path: rel, unrun: true }))));
  if (!measured) {
    items.push(options.tools.offGithub
      ? item('CHECK', 'speed.jobs', '', 'job times not checked (origin has no github.com address this check-up can read)', 'if this repository has no runs on github.com, end this with an ignore entry and a reason; else give origin its github.com address')
      : item('CHECK', 'speed.jobs', '', 'job times not checked (no GitHub access)', 'run again with a working gh login to compare job times with budgets'));
    return { items, unread };
  }
  if (measured.unread && measured.unread.length) items.push(item('CHECK', 'speed.jobs', '', `job times not read for ${measured.unread.join(', ')} (gh could not list their runs; a workflow GitHub does not know yet looks the same), so their speed rows are missing`, 'run again with a working gh login; a new workflow is measured once it has run on the default branch'));
  const times = measured.times;
  // A run that takes more than half the account's job slots makes the next pull request queue,
  // and queue time, not run time, is usually most of the wait.
  const cap = settings.concurrent_jobs || DEFAULT_CONCURRENT_JOBS;
  for (const [workflowName, count] of measured.runJobs) {
    if (count * 2 <= cap) continue;
    const workflow = workflows.find((w) => (w.name || path.posix.basename(w.rel)) === workflowName || w.rel === workflowName);
    items.push(item('CHECK', 'speed.slots', workflow ? workflow.rel : '', `one ${workflowName} run started ${count} jobs and the account runs at most ${cap} at once, so ${count >= cap ? 'one run can fill every slot and the next one queues' : 'two runs cannot run side by side'} (jobs that wait on other jobs start later, so the peak at once can be lower)`, `group small jobs and short matrix legs into fewer jobs (each one queues and repeats its setup), and skip jobs a change cannot affect; set concurrent_jobs in ${SETTINGS_REL} when the plan's cap is not ${DEFAULT_CONCURRENT_JOBS} (Free 20, Pro 40, Team 60)`));
  }
  for (const [name, seconds] of times) {
    if (budgets.job_seconds && seconds > budgets.job_seconds) items.push(item('GAP', 'speed.jobs', '', `${name} took ${Math.round(seconds)} s, over the ${budgets.job_seconds} s budget`, 'make the slow files fast or shard the job (fast-tests-and-sharding playbook)'));
  }
  // Long test jobs come from the measured times, whatever command they run; a job counts as a test
  // job when its name, a step name or a command says tests, a suite, a regression or a runner.
  const testJob = (job) => [job.id, job.name, ...job.steps.flatMap((s) => [s.name, s.run])].some((text) => text && (/\btests?\b|regression|suite|\bspec\b|unittest|run[-_]tests/i.test(text) || Object.values(RUNNERS).some((re) => re.test(text))));
  // A measured key is "<workflow> / <job>", or "<workflow> / <caller job> / <called job>" for a job
  // a reusable workflow runs; with no job of the full name, the caller job in this workflow answers.
  const jobOf = (name) => {
    const [workflowName, ...rest] = name.split(' / ');
    const bare = (jobName) => jobName.replace(/\s+\(.*\)$/, '');
    const find = (workflow, jobName) => workflow.jobs.find((j) => j.id === bare(jobName) || j.name === bare(jobName));
    return workflows.filter((w) => (w.name || path.posix.basename(w.rel)) === workflowName || w.rel === workflowName)
      .map((workflow) => ({ workflow, job: find(workflow, rest.join(' / ')) || (rest.length > 1 ? find(workflow, rest[0]) : undefined) }))
      .filter((hit) => hit.job);
  };
  // A long test job with no matrix: shards would pay, unless all it does is wait for other jobs. One shard
  // per budget of time, at most MAX_SHARDS; the tracked test count is shown only, it never decides the finding.
  let tracked;
  const waits = new JobWaits({ files: analysis.files, read: (rel) => readText(root, rel), runners: RUNNERS, norm, unquote });
  const target = budgets.unsharded_test_job_seconds;
  for (const [name, seconds] of times) {
    if (seconds < target) continue;
    for (const { workflow, job } of jobOf(name)) {
      if (job.matrix || !testJob(job) || waits.onlyWaits(job)) continue;
      if (tracked === undefined) tracked = trackedTests(root, options.tools);
      const shards = Math.min(MAX_SHARDS, Math.max(2, Math.ceil(seconds / target)));
      items.push(item('GAP', 'speed.shards', workflow.rel, `${name} took up to ${minutes(seconds)} with no sharding; about ${shards} shards would bring it near ${minutes(seconds / shards)} (${testCountText(tracked)})`, `arrange shards for this job in this repository's own CI (${SHARD_PLAYBOOK}), or record why not with an ignore entry and a reason`, { job: name, seconds: Math.round(seconds), shards, tests: tracked ? tracked.count : null }));
    }
  }
  // Lopsided shards: legs of one matrix job that differ only in a split axis (a key such as shard,
  // group, chunk, part or index, or shard indexes: whole numbers counting up from 0 or 1, never other
  // whole numbers such as Node 18, 20, 22), compared by their median time, so legs for different
  // runner images, systems or versions are never compared.
  const groups = new Map();
  for (const [name, seconds] of measured.medians) {
    const suffix = name.match(/^(.*) \((.*)\)$/);
    if (!suffix) continue;
    for (const { workflow, job } of jobOf(name)) {
      const split = job.axes.filter((axis) => SPLIT_KEY.test(axis.key) || shardIndexes(axis.values));
      if (!split.length) continue;
      const isSplitValue = (value) => split.some((axis) => (axis.values ? axis.values.includes(value) : /\d/.test(value)));
      const key = `${workflow.rel}\n${suffix[1]} (${suffix[2].split(', ').map((value) => (isSplitValue(value) ? '#' : value)).join(', ')})`;
      groups.set(key, [...(groups.get(key) || []), { name, seconds, workflow }]);
    }
  }
  for (const legs of groups.values()) {
    if (legs.length < 2) continue;
    const slow = legs.reduce((a, b) => (b.seconds > a.seconds ? b : a));
    const fast = legs.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    if (slow.seconds < fast.seconds * LOPSIDED_RATIO || slow.seconds - fast.seconds < LOPSIDED_SECONDS) continue;
    items.push(item('GAP', 'speed.shards-lopsided', slow.workflow.rel, `${slow.name} took ${minutes(slow.seconds)} and ${fast.name} ${minutes(fast.seconds)} (median of recent green runs), so the shards are lopsided`, `look again with --runs 15 before the split is changed, since slow computers alone can make even legs look lopsided; if it stays, rebalance the split from fresh per-file times (${SHARD_PLAYBOOK})`, { slow: slow.name, slow_seconds: Math.round(slow.seconds), fast: fast.name, fast_seconds: Math.round(fast.seconds) }));
  }
  return { items, unread };
}

// A required check names a job by its id or name, with a matrix suffix ` (a, b)`, or as
// `<caller job> / <job>` when the job calls a reusable workflow.
function namesJob(job, name) {
  const bare = name.replace(/\s+\(.*\)$/, '');
  return [job.id, job.name].filter(Boolean).some((jobName) => bare === jobName || name.startsWith(`${jobName} / `));
}

function bareExitZero(run, shell) {
  const cmd = /^\s*cmd\b/i.test(shell);
  const exitLine = cmd ? /^\s*@?exit[ \t]+(?:\/b[ \t]+)?0[ \t]*;?[ \t]*$/i : /^\s*exit[ \t]+0[ \t]*;?[ \t]*(?:#.*)?$/i;
  let quote = null;
  let here = null;
  let comment = false;
  let continued = false;
  let depth = 0;
  let failureHandled = false;
  let level = null;
  for (const line of run.split(/\r?\n/)) {
    if (here) { if (line.startsWith(`${here}@`)) here = null; continue; }
    if (!quote && !comment && !continued && exitLine.test(line)) {
      if (!depth && !failureHandled) return 'GAP';
      level = 'CHECK';
    }
    continued = false;
    if (cmd) {
      // A continued echo line is still text, not a new command.
      continued = /(?:^|[^\^])(?:\^\^)*\^\r?$/.test(line);
      if (/^\s*(?:@?rem\b|::)/i.test(line)) continue;
      const code = line.replace(/\^.|"[^"]*"/g, '');
      if (/^\s*@?if\s+(?:not\s+)?(?:errorlevel\b|%errorlevel%)/i.test(code)) failureHandled = true;
      for (const ch of code) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
      }
      continue;
    }
    let code = '';
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (comment) { if (line.slice(i, i + 2) === '#>') { comment = false; i++; } continue; }
      if (ch === '`' && quote !== "'") { if (i === line.length - 1) continued = true; i++; continue; }
      if (quote) {
        if (ch === quote) { if (line[i + 1] === quote) i++; else quote = null; }
      } else if (line.slice(i, i + 2) === '<#') { comment = true; i++; }
      else if (ch === '#') break;
      else if (ch === '@' && /["']/.test(line[i + 1] || '') && !line.slice(i + 2).trim()) { here = line[i + 1]; break; }
      else if (ch === '"' || ch === "'") quote = ch;
      else {
        code += ch;
        if (ch === '{') depth++;
        else if (ch === '}') depth = Math.max(0, depth - 1);
      }
    }
    if (/\bif\s*\(\s*\$LASTEXITCODE\b/i.test(code) || /\$PSNativeCommandUseErrorActionPreference\s*=\s*\$true\b/i.test(code)) failureHandled = true;
  }
  return level;
}

function checkHygiene(fileList, workflows, root, requiredChecks = null) {
  // A job name built from an expression (`Node ${{ matrix.node }}`) reports under a name the file
  // does not hold; when a required check then matches no job, whether this workflow holds it is unknown.
  const unmatched = (requiredChecks || []).filter((name) => !workflows.some((w) => w.jobs.some((job) => namesJob(job, name))));
  const unsureNames = (workflow) => unmatched.length > 0 && workflow.jobs.some((job) => /\$\{\{/.test(job.name || '') || job.uses);
  const items = [];
  for (const workflow of workflows) {
    const lines = workflow.text.split('\n');
    lines.forEach((line, index) => {
      const match = line.match(/^\s*(?:-\s+)?uses:\s*['"]?([^\s'"#]+)/);
      if (!match) return;
      const ref = match[1];
      if (ref.startsWith('./') || ref.startsWith('docker://')) return;
      const at = ref.split('@')[1] || '';
      if (!/^[0-9a-f]{40}$/.test(at)) items.push(item('GAP', 'hygiene.unpinned', `${workflow.rel}:${index + 1}`, `${ref} is not pinned to a full commit SHA`, 'pin it to the full SHA of the release, with the version in a comment'));
    });
    if (!workflow.permissions && workflow.jobs.some((job) => !job.permissions)) items.push(item('GAP', 'hygiene.permissions', workflow.rel, 'no top-level permissions block, so jobs get the repository default token scope', 'add permissions: contents: read at the top and widen per job only where needed'));
    for (const job of workflow.jobs) {
      // A step runs tests when its command starts a runner or a package test script, or its name
      // says so; the shell `test` builtin alone does not count.
      const testy = (run, name = '') => Object.values(RUNNERS).some((re) => re.test(run)) || /\b(npm|pnpm|yarn|bun)\s+(run\s+)?t(est)?\b|run[-_]tests|unittest/i.test(run) || /\btests?\b/i.test(name);
      if (job.continueOnError) items.push(item(job.steps.some((s) => testy(s.run || '', s.name)) || testy('', job.name || job.id) ? 'GAP' : 'CHECK', 'hygiene.masked', `${workflow.rel}:${job.line}`, `job ${job.id} has continue-on-error, so its failure never fails the run`, 'remove continue-on-error, or move the job out of the required set with a recorded reason'));
      for (const step of job.steps) {
        // PowerShell and cmd go on after a failing command, including on a later exit 0 line.
        // Bash and sh run with -e and stop first. An unresolved default shell needs judgement.
        const shell = step.shell || job.shell || (job.windows === null ? '' : job.windows ? 'pwsh' : 'bash');
        const bareExit = bareExitZero(step.run || '', shell);
        const inlineExit = /;\s*exit\s+0\b|&\s*exit\s+0\b/i.test(step.run || '');
        const exitZero = inlineExit || bareExit;
        const masked = (step['continue-on-error'] && !/^false$/i.test(unquote(step['continue-on-error'])))
          || /\|\|\s*(true|:|exit\s+0|echo\b)|\bset\s+\+e\b/.test(step.run || '')
          || (/^\s*(pwsh|powershell|cmd)\b/i.test(shell) && (inlineExit || bareExit === 'GAP'))
          // `shell: bash` and `sh` get -e from GitHub; only a custom template such as `bash {0}`
          // without -e drops it.
          || (step.shell && /\{0\}/.test(step.shell) && /^\s*(ba)?sh\b/.test(step.shell) && !/\s-[a-z]*e/.test(step.shell));
        if (masked) items.push(item(testy(step.run || '', step.name) ? 'GAP' : 'CHECK', 'hygiene.masked', `${workflow.rel}:${step.line}`, `step "${(step.name || step.run || '').split('\n')[0].trim()}" can hide a failing command (continue-on-error, || true, set +e, exit 0 or a shell without -e)`, 'let the command fail the step; handle an expected failure explicitly instead'));
        else if (/^\s*(pwsh|powershell|cmd)\b/i.test(shell) && bareExit === 'CHECK') items.push(item('CHECK', 'hygiene.masked', `${workflow.rel}:${step.line}`, 'exit 0 is inside a block or follows failure handling, so whether it hides a failing command needs judgement', 'check the control flow and failure handling before changing exit 0'));
        else if (!shell && exitZero) items.push(item('CHECK', 'hygiene.masked', `${workflow.rel}:${step.line}`, 'the runner is unresolved, so whether exit 0 hides a failing command depends on its default shell', 'resolve the runner labels or set an explicit shell, then check failure handling'));
      }
    }
    const required = requiredChecks === null || unsureNames(workflow) ? null : workflow.jobs.some((job) => requiredChecks.some((name) => namesJob(job, name)));
    if (workflow.prPathFilters && required !== false) items.push(item('CHECK', 'hygiene.paths', workflow.rel, 'the pull request trigger has path filters; if any job here is a required check, PRs that skip it wait on "Pending" forever', 'drop the path filter from required workflows, or keep it only on workflows that are not required'));
  }
  if (workflows.some((w) => /^\s*(?:-\s+)?uses:\s*['"]?[\w.-]+\//m.test(w.text))) {
    const dependabot = fileList.find((rel) => /^\.github\/dependabot\.ya?ml$/.test(rel));
    if (!dependabot || !/package-ecosystem:\s*['"]?github-actions/.test(readText(root, dependabot) || '')) items.push(item('CHECK', 'hygiene.dependabot', dependabot || '.github/dependabot.yml', 'no Dependabot github-actions entry keeps action pins current', 'add a github-actions update entry so pinned actions get update PRs'));
  }
  return items;
}

function checkStatusDoc(root, fileList, workflows, settings) {
  if (!workflows.length) return [];
  // Without a setting, use the default path, else the one docs file named like a CI/CD status
  // document; a template (`*.template.md` or under a templates folder) is never the document.
  const found = fileList.filter((file) => /(^|\/)[^/]*ci[-_]?cd[-_]?status[^/]*\.md$/i.test(file) && !/\.template\.md$/i.test(file) && !/(^|\/)templates\//i.test(file));
  const rel = settings.status_doc || (fileList.includes(DEFAULT_STATUS_DOC) || found.length !== 1 ? DEFAULT_STATUS_DOC : found[0]);
  const text = readText(root, rel);
  if (text === null) return [item('GAP', 'status.doc', rel, 'no CI status document', `create it from the secure-ci-cd status template, or name the existing one as status_doc in ${SETTINGS_REL}`)];
  const items = [];
  for (const workflow of workflows) {
    const base = path.posix.basename(workflow.rel);
    if (!text.includes(base)) items.push(item('GAP', 'status.doc', rel, `does not list ${workflow.rel}`, 'add the workflow and what it checks to the status document'));
  }
  const listed = new Set((text.match(/[\w.-]+\.ya?ml/g) || []).filter((name) => /workflows\//.test(text.slice(Math.max(0, text.indexOf(name) - 40), text.indexOf(name)))));
  for (const name of listed) if (!fileList.includes(`.github/workflows/${name}`)) items.push(item('GAP', 'status.doc', rel, `lists .github/workflows/${name}, which does not exist`, 'remove it or correct the name'));
  return items;
}

// ---------------------------------------------------------------------------------------------

// Paths changed since base: commits since the merge base, the working tree against HEAD, and new
// files. Plumbing commands only, so the index is never refreshed or rewritten.
function changedPaths(root, base, tools) {
  if (!tools.git) throw new UsageError('--base needs git, and no git was found on PATH outside the repository');
  const commit = git(tools, root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`]);
  if (!commit.ok) throw new UsageError(`cannot diff against ${base} (is it a ref in this repository?)`);
  const mergeBase = git(tools, root, ['merge-base', commit.out.trim(), 'HEAD']);
  if (!mergeBase.ok) throw new UsageError(`${base} shares no history with HEAD`);
  const committed = git(tools, root, ['diff-tree', '-r', '--name-only', '--no-commit-id', mergeBase.out.trim(), 'HEAD']);
  const local = git(tools, root, ['diff-index', '--name-only', 'HEAD']);
  const untracked = git(tools, root, ['ls-files', '--others', '--exclude-standard']);
  return [...new Set([committed.out, local.out, untracked.out].join('\n').split('\n').map(norm).filter(Boolean))];
}

function relevant(entry, changed) {
  const rel = norm(entry.path.replace(/:\d+$/, ''));
  if (!rel) return false;
  // A refused entry changes what every report shows, whatever the diff touches.
  if (entry.check === 'settings.ignore') return true;
  return changed.some((file) => under(file, rel) || under(rel, file) || (entry.check === 'status.doc' && file.startsWith('.github/workflows/')));
}

// Whether an ignore entry's path covers `rel`: that file, or a folder it is in.
function covers(rule, rel) { return rule.path.endsWith('/') ? `${rel}/`.startsWith(rule.path) : rule.path === rel; }

function ignoredBy(entry, ignore) {
  const rel = entry.path.replace(/:\d+$/, '');
  return ignore.find((rule) => rule.check === entry.check && covers(rule, rel)
    && (rule.says === undefined || entry.message.includes(rule.says)) && (rule.job === undefined || rule.job === entry.facts.job) && (rule.up_to_seconds === undefined || entry.facts.seconds <= rule.up_to_seconds));
}

function checkup(root, options = {}) {
  root = path.resolve(root);
  const opts = { github: true, gh: 'gh', runs: DEFAULTS.runs, base: null, ...options };
  // The working folder for git and gh: the temp folder, or the folder above the repository when
  // the temp folder sits inside it.
  const temp = path.relative(realRoot(root), (() => { try { return fs.realpathSync(os.tmpdir()); } catch { return os.tmpdir(); } })());
  const insideRoot = temp !== '..' && !temp.startsWith(`..${path.sep}`) && !path.isAbsolute(temp);
  const above = path.dirname(realRoot(root));
  const cwd = insideRoot && above !== realRoot(root) ? above : os.tmpdir();
  const tools = { cwd, git: resolveExecutable(opts.git || 'git', root), gh: opts.github ? resolveExecutable(opts.gh, root) : null };
  opts.tools = tools;
  if (opts.base !== null && opts.base !== undefined && (typeof opts.base !== 'string' || !opts.base || opts.base.startsWith('-'))) throw new UsageError('--base must be a ref that does not start with -');
  const settings = loadSettings(root, opts.now ?? Date.now());
  const fileList = listFiles(root, tools);
  const workflows = fileList.filter((rel) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel)).map((rel) => parseWorkflow(rel, readText(root, rel)));
  const analysis = reachAnalysis(root, fileList, workflows);
  const reachable = makeReachTest(analysis);
  // With no workflow at all every part, test and script would be listed one by one; one item
  // says so instead, with the counts.
  let coverage = [...checkParts(root, fileList, workflows, analysis, reachable), ...checkTests(fileList, reachable), ...checkScripts(root, fileList, analysis)];
  if (!workflows.length && coverage.length) {
    const count = (area) => coverage.filter((entry) => entry.check.startsWith(`${area}.`)).length;
    coverage = [item('GAP', 'parts.no-ci', '.github/workflows', `there is no CI workflow, so nothing here runs in CI (${count('parts')} parts, ${count('tests')} test files or folders and ${count('scripts')} scripts would be listed)`, 'add a workflow that builds and tests the repository, or ignore parts.no-ci with a reason if it needs no CI')];
  }
  const speed = checkSpeed(root, fileList, workflows, analysis, settings, opts);
  let items = [
    ...coverage,
    ...speed.items,
    ...checkHygiene(fileList, workflows, root, opts.requiredChecks !== undefined ? opts.requiredChecks : (opts.github ? requiredChecksFor(root, tools) : null)),
    ...checkStatusDoc(root, fileList, workflows, settings),
  ];
  const ignored = items.filter((entry) => ignoredBy(entry, settings.ignore));
  items = items.filter((entry) => !ignoredBy(entry, settings.ignore));
  // An entry for one job is still needed while that job runs unsharded, in a week it was quick or its times were not read.
  const jobStays = (rule) => workflows.some((workflow) => covers(rule, workflow.rel)
    && workflow.jobs.some((job) => !job.matrix && [job.id, job.name].some((name) => name && `${rule.job} / `.startsWith(`${workflow.name || path.posix.basename(workflow.rel)} / ${name} / `))));
  // Any other entry may still be needed while the numbers of its finding were not read. A workflow that never runs on the
  // default branch has none for good, so it speaks only for an entry that names its file, never for a whole folder.
  const maybeNeeded = (rule) => (rule.job !== undefined ? jobStays(rule) : speed.unread.some((entry) => entry.check === rule.check && (entry.unrun ? rule.path === entry.path : covers(rule, entry.path))));
  // Added after the ignores, so no entry can hide it.
  for (const { index, unknown } of settings.refused) items.push(item('GAP', 'settings.ignore', SETTINGS_REL, `ignore[${index}] has the unknown key${unknown.length > 1 ? 's' : ''} ${unknown.map((key) => JSON.stringify(key)).join(', ')}, so this entry is not used and hides nothing`, `use only ${IGNORE_KEYS.join(', ')}`));
  const unusedIgnores = settings.ignore.filter((rule) => !maybeNeeded(rule) && !ignored.some((entry) => ignoredBy(entry, [rule])));
  let changed = null;
  if (opts.base) {
    changed = changedPaths(root, opts.base, tools);
    items = items.filter((entry) => relevant(entry, changed));
  }
  const notes = [];
  if (!settings.present) notes.push(`no ${SETTINGS_REL}; defaults used (status document ${DEFAULT_STATUS_DOC}, no job budget)`);
  if (!workflows.length) notes.push('no workflow files under .github/workflows');
  if (settings.ended) notes.push(`concurrent_jobs held until ${settings.ended}, so the default of ${DEFAULT_CONCURRENT_JOBS} counts now; remove both from ${SETTINGS_REL}, or set them for today's plan`);
  for (const rule of unusedIgnores) notes.push(`ignore for ${rule.check} ${rule.path} matched nothing; remove it`);
  return { schema: REPORT_SCHEMA, repo: root, base: opts.base, changed: changed ? changed.length : null, workflows: workflows.map((w) => w.rel), items, ignored: ignored.length, notes };
}

function formatReport(report) {
  const lines = [`CI check-up of ${report.repo}${report.base ? ` (changes since ${report.base}: ${report.changed} paths)` : ''}`];
  for (const note of report.notes) lines.push(`NOTE  ${note}`);
  for (const area of ['parts', 'tests', 'scripts', 'speed', 'hygiene', 'status', 'settings']) {
    const hits = report.items.filter((entry) => entry.check.startsWith(`${area}.`));
    if (!hits.length) { lines.push(`OK    ${area}`); continue; }
    for (const entry of hits) lines.push(`${entry.level.padEnd(5)} ${entry.check}  ${entry.path ? `${entry.path}: ` : ''}${entry.message}.${entry.fix ? ` Fix: ${entry.fix}.` : ''}`);
  }
  const gaps = report.items.filter((entry) => entry.level === 'GAP').length;
  lines.push(`${gaps} GAP, ${report.items.length - gaps} CHECK, ${report.ignored} ignored with a reason. GAP is clear and fixable; CHECK needs judgement. To end one that rightly stays after its fix, add an ignore entry to ${SETTINGS_REL} with a reason and its path without the line number ("/" for a finding with no file). This report changes nothing.`);
  return lines.join('\n');
}

function parseArgs(argv) {
  const options = { repo: process.cwd(), json: false, github: true, runs: DEFAULTS.runs, base: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => { if (i + 1 >= argv.length) throw new UsageError(`${arg} needs a value`); return argv[++i]; };
    if (arg === '--repo') options.repo = path.resolve(value());
    else if (arg === '--base') options.base = value();
    else if (arg === '--runs') { options.runs = Number(value()); if (!Number.isInteger(options.runs) || options.runs < 1 || options.runs > 50) throw new UsageError('--runs must be a whole number from 1 to 50'); }
    else if (arg === '--no-github') options.github = false;
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new UsageError(`unknown argument ${arg}`);
  }
  return options;
}

function main(argv) {
  try {
    const options = parseArgs(argv);
    if (options.help) { process.stdout.write(`${fs.readFileSync(__filename, 'utf8').split('\n').slice(3, 24).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')}\n`); return 0; }
    if (!fs.existsSync(options.repo) || !fs.statSync(options.repo).isDirectory()) throw new UsageError(`--repo ${options.repo} is not a folder`);
    const report = checkup(options.repo, options);
    process.stdout.write(options.json ? `${JSON.stringify(report, null, 2)}\n` : `${formatReport(report)}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`ci-checkup: ${error.message}\n`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = Object.freeze({ CHECKS, SETTINGS_REL, checkHygiene, checkup, formatReport, jobStats, main, packageInvocations, parseWorkflow, recentRuns, requiredCheckNames, resolveExecutable, untimedOverShare });
