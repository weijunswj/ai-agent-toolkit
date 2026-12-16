'use strict';

// Governance setup step 7's effects on GitHub, through this computer's own sign-in: the parent's programme
// state written once under setup's reserved holder (programme.cjs init-parent --apply --setup), the first
// cloud sweep started, its newest run read with GitHub's reason where it refused the App, and the parent page read back. The setup CLI calls them only after the governance
// App reads back as set up; tests pass their own.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { resolvePathExecutable } = require('./claude-process-launch.cjs');

const PROGRAMME = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts', 'programme.cjs');
const TIMEOUT_MS = 120000;
const SWEEP_WORKFLOW = 'toolkit-programme-sweep.yml';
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

// Starts the programme sweep on main; true when GitHub accepted it.
function startSweep(slug) {
  if (!SLUG.test(String(slug))) return false;
  const run = spawnSync(resolvePathExecutable('gh'), ['workflow', 'run', SWEEP_WORKFLOW, '--ref', 'main', '-R', slug], { encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true, shell: false });
  return run.status === 0;
}

// The newest programme sweep run: { status, conclusion, url, created_at }, or null when none is listed or
// it could not be read.
function lastSweepRun(slug) {
  if (!SLUG.test(String(slug))) return null;
  const run = spawnSync(resolvePathExecutable('gh'), ['run', 'list', '--workflow', SWEEP_WORKFLOW, '-R', slug, '-L', '1', '--json', 'status,conclusion,url,createdAt'], { encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true, shell: false });
  if (run.status !== 0) return null;
  let listed;
  try { listed = JSON.parse(String(run.stdout || '[]')); } catch { return null; }
  const newest = Array.isArray(listed) ? listed[0] : null;
  if (!newest || typeof newest.status !== 'string') return null;
  return { status: newest.status, conclusion: typeof newest.conclusion === 'string' ? newest.conclusion : '', url: typeof newest.url === 'string' ? newest.url : '', created_at: typeof newest.createdAt === 'string' ? newest.createdAt : '' };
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

module.exports = Object.freeze({ seedParent, startSweep, lastSweepRun, sweepRefusedPermission, parentBody });
