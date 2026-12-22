'use strict';

// Governance setup step 7's effects on GitHub, through this computer's own sign-in: the parent's programme
// state written once under setup's reserved holder (programme.cjs init-parent --apply --setup), the first
// cloud sweep started, its newest run read with GitHub's reason where it refused the App, and the parent page
// read back. The setup CLI calls them only after the governance App reads back as set up; tests pass their own.
// The newest finished sweep is also the governance table's proof that the App signs in.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { resolvePathExecutable } = require('./claude-process-launch.cjs');

const PROGRAMME = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts', 'programme.cjs');
const TIMEOUT_MS = 120000;
const SWEEP_WORKFLOW = 'toolkit-programme-sweep.yml';
const SWEEP_PATH = `.github/workflows/${SWEEP_WORKFLOW}`;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

// { ok: true } once written, else { ok: false, code, message } from the command's error line, `CODE: text`
// (STATE_EXISTS when a parent document is already there; code null when it gave none, such as a timeout).
function seedParent(root, catalogue, { spawn = spawnSync } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-setup-parent-'));
  try {
    const file = path.join(dir, 'catalogue.json');
    fs.writeFileSync(file, `${JSON.stringify(catalogue)}\n`, { mode: 0o600 });
    const run = spawn(process.execPath, [PROGRAMME, 'init-parent', '--catalogue', file, '--apply', '--setup', '--repo-root', root], { cwd: root, encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true });
    if (run.status === 0) return { ok: true };
    const [, code = null, message = ''] = /^([A-Z][A-Z_]{2,40}): (.*)$/m.exec(String(run.stderr || '')) || [];
    return { ok: false, code, message };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Why GitHub did not do what `gh api` asked: { why, fix }, with the first sentence of GitHub's own reason when
// it is plain words. `asked` names the request: `what` it refused, `thing` a 404 did not find with
// `where` to look, and what the account must be able to do (`can`). Only an answer that can pass by itself
// (no answer, a server error or GitHub's rate limit, named anywhere in its text) says to try again.
function ghRefusal(run, asked) {
  const text = String(run?.stderr || '');
  const status = Number(/\(HTTP (\d{3})\)/.exec(text)?.[1]) || null;
  const said = (/^gh: (.+?) \(HTTP \d{3}\)$/m.exec(text)?.[1] || '').split(/\.(?:\s|$)/)[0];
  const reason = said.length <= 200 && /^[A-Za-z0-9 ,:;'"()_./-]+$/.test(said) ? `: ${said}` : '';
  const later = 'say toolkit governance again in a moment';
  if (!status) return { why: 'GitHub could not be reached', fix: later };
  if (status >= 500 || /rate limit/i.test(text)) return { why: `GitHub answered ${status}${reason}`, fix: later };
  if (status === 401) return { why: `GitHub did not accept the sign-in on this computer (${status})`, fix: 'sign in to GitHub\'s command line tool again, then say toolkit governance' };
  if (status === 404) return { why: `GitHub did not find ${asked.thing}, or this account cannot see it (${status}${reason})`, fix: `check that ${asked.where} and that this account can ${asked.can}, then say toolkit governance` };
  return { why: `GitHub refused ${asked.what} (${status}${reason})`, fix: reason ? 'fix what GitHub names, then say toolkit governance' : `check on GitHub that this account can ${asked.can}, then say toolkit governance` };
}

// Starts the programme sweep on the repository's default branch: { ok: true } once GitHub accepted it, else
// { ok: false, why, fix } (ghRefusal), naming the read of the default branch or the start that GitHub refused.
function startSweep(slug, { spawn = spawnSync } = {}) {
  if (!SLUG.test(String(slug))) return { ok: false, why: 'the repository\'s name could not be read', fix: 'say toolkit governance in the repository\'s own folder' };
  const gh = args => spawn(resolvePathExecutable('gh'), ['api', ...args], { encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true, shell: false });
  const repository = gh([`repos/${slug}`, '--jq', '.default_branch']);
  const branch = repository.status === 0 ? String(repository.stdout || '').trim() : '';
  if (repository.status !== 0) return { ok: false, ...ghRefusal(repository, { what: 'the read of the repository\'s default branch', thing: 'the repository when reading its default branch', where: 'this computer\'s GitHub sign-in (gh auth status) is the account you set governance up with', can: 'see the repository' }) };
  if (!branch) return { ok: false, why: 'GitHub did not name the repository\'s default branch', fix: 'say toolkit governance again in a moment' };
  const run = gh(['--method', 'POST', `repos/${slug}/actions/workflows/${SWEEP_WORKFLOW}/dispatches`, '-f', `ref=${branch}`]);
  return run.status === 0 ? { ok: true } : { ok: false, ...ghRefusal(run, { what: 'the start', thing: 'the programme sweep workflow', where: `${SWEEP_PATH} is on the default branch`, can: 'run its workflows' }) };
}

// The programme sweep's runs, newest first, each { status, conclusion, url, created_at }; null when they could
// not be read.
function sweepRuns(slug, args, spawn) {
  if (!SLUG.test(String(slug))) return null;
  const run = spawn(resolvePathExecutable('gh'), ['run', 'list', '--workflow', SWEEP_WORKFLOW, '-R', slug, ...args, '--json', 'status,conclusion,url,createdAt'], { encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true, shell: false });
  if (run.status !== 0) return null;
  let listed;
  try { listed = JSON.parse(String(run.stdout)); } catch { return null; }
  if (!Array.isArray(listed) || listed.some(entry => typeof entry?.status !== 'string')) return null;
  const text = value => (typeof value === 'string' ? value : '');
  return listed.map(entry => ({ status: entry.status, conclusion: text(entry.conclusion), url: text(entry.url), created_at: text(entry.createdAt) }));
}

// The newest programme sweep run, one still going included, or null when none is listed or it could not be read.
function lastSweepRun(slug, { spawn = spawnSync } = {}) {
  return sweepRuns(slug, ['-L', '1'], spawn)?.[0] || null;
}

// The newest programme sweep that ran to its end: { ok: true, run } (run null when there is none), or
// { ok: false } when the list could not be read. One cancelled or skipped before it signed in shows nothing.
const NEVER_RAN = ['cancelled', 'skipped'];
function lastFinishedSweep(slug, { spawn = spawnSync } = {}) {
  const runs = sweepRuns(slug, ['--status', 'completed', '-L', '20'], spawn);
  if (!runs) return { ok: false };
  const run = runs.find(entry => entry.status === 'completed' && !NEVER_RAN.includes(entry.conclusion)) || null;
  return run && Number.isNaN(Date.parse(run.created_at)) ? { ok: false } : { ok: true, run };
}

// Whether GitHub refused that finished sweep's sign-in because the App's installation lacks a permission,
// in GitHub's own words: the token step's error is an annotation on the run's job. False when it gave
// another reason or could not be read.
const PERMISSION_REFUSED = /The permissions requested are not granted to this installation/;
function sweepRefusedPermission(slug, run, { reader = require('./toolkit-governance-app.cjs').ghReader } = {}) {
  const id = /^https:\/\/github\.com\/[^/]+\/[^/]+\/actions\/runs\/(\d{1,20})$/.exec(String(run?.url || ''))?.[1];
  if (!id || !SLUG.test(String(slug))) return false;
  const jobs = reader([`repos/${slug}/actions/runs/${id}/jobs?per_page=20`]);
  for (const job of jobs?.ok === true && Array.isArray(jobs.value?.jobs) ? jobs.value.jobs : []) {
    if (job?.conclusion !== 'failure' || !Number.isSafeInteger(job.id)) continue;
    const notes = reader([`repos/${slug}/check-runs/${job.id}/annotations?per_page=50`]);
    if (notes?.ok === true && Array.isArray(notes.value) && notes.value.some(note => PERMISSION_REFUSED.test(String(note?.message)))) return true;
  }
  return false;
}

// The parent issue's body, or null when it could not be read.
function parentBody(slug, issue) {
  if (!SLUG.test(String(slug)) || !Number.isSafeInteger(issue) || issue < 1) return null;
  const run = spawnSync(resolvePathExecutable('gh'), ['api', `repos/${slug}/issues/${issue}`, '--jq', '.body'], { encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true, shell: false });
  return run.status === 0 ? String(run.stdout || '') : null;
}

module.exports = Object.freeze({ seedParent, startSweep, lastSweepRun, lastFinishedSweep, sweepRefusedPermission, parentBody });
