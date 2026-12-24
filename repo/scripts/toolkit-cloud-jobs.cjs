'use strict';

// The scheduled jobs that run on GitHub instead of on a computer. Each job row names its workflow,
// its schedule, the computer job it replaces and the installation tokens it mints from the
// governance GitHub App, one per repository. A token names only which of the App's permissions it
// takes; each gets the App's level unless the row marks it read-only. The App's permission list, its
// display names, levels, variable and secret live once, in toolkit-governance-app.cjs. Reading the
// contract is offline.
const fs = require('node:fs');
const path = require('node:path');
const governanceApp = require('./toolkit-governance-app.cjs');

const TOOLKIT_ROOT = path.resolve(__dirname, '..', '..');
const CONTRACT_PATH = Object.freeze(['repo', 'contracts', 'cloud-jobs.json']);
const CONTRACT_SCHEMA = 'toolkit.cloud-jobs.v1';
const NEVER_GRANTED = Object.freeze(['administration', 'secrets', 'workflows', 'account']);
const REPOSITORY_ROLES = Object.freeze(['governed_repository', 'evidence_store']);
const MAX_CONTRACT_BYTES = 128 * 1024;
const CRON = /^[0-9*/,-]+(?: [0-9*/,-]+){4}$/;

class CloudJobsContractError extends Error {}

function fail(reason) { throw new CloudJobsContractError(`Cloud jobs contract is invalid: ${reason}.`); }
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hasExactKeys = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const validText = (value, pattern, maxLength = 180) => typeof value === 'string' && value.length > 0 && value.length <= maxLength && pattern.test(value);
const uniqueList = value => Array.isArray(value) && value.length > 0 && new Set(value).size === value.length;

function validateToken(token, jobId, names) {
  const keys = ['name', 'repository', 'takes'];
  if (!hasExactKeys(token, keys) && !hasExactKeys(token, [...keys, 'read_only'])) fail(`job ${jobId} token fields`);
  if (!validText(token.name, /^[a-z][a-z0-9-]{0,31}$/) || names.has(token.name)) fail(`job ${jobId} duplicate or invalid token name`);
  names.add(token.name);
  if (!REPOSITORY_ROLES.includes(token.repository)) fail(`job ${jobId} token ${token.name} repository`);
  if (!uniqueList(token.takes)) fail(`job ${jobId} token ${token.name} permissions`);
  for (const permission of token.takes) {
    if (!Object.hasOwn(governanceApp.APP.permissions, permission)) fail(`job ${jobId} token ${token.name} asks for a permission the governance App does not have`);
  }
  if (!Object.hasOwn(token, 'read_only')) return;
  if (!uniqueList(token.read_only)) fail(`job ${jobId} token ${token.name} read-only permissions`);
  for (const permission of token.read_only) {
    if (!token.takes.includes(permission) || governanceApp.APP.permissions[permission] !== 'write') fail(`job ${jobId} token ${token.name} read-only ${permission} narrows nothing`);
  }
}

function validateCloudJobsContract(contract) {
  if (!hasExactKeys(contract, ['schema', 'never_granted', 'jobs'])) fail('top-level fields');
  if (contract.schema !== CONTRACT_SCHEMA) fail('schema');
  if (!Array.isArray(contract.never_granted) || contract.never_granted.length !== NEVER_GRANTED.length
    || contract.never_granted.some((value, index) => value !== NEVER_GRANTED[index])) fail('never-granted permissions');
  if (!Array.isArray(contract.jobs) || contract.jobs.length < 1 || contract.jobs.length > 64) fail('job rows');
  const ids = new Set();
  for (const job of contract.jobs) {
    if (!hasExactKeys(job, ['id', 'workflow', 'schedule', 'replaces_computer_job', 'tokens'])) fail('job row fields');
    if (!validText(job.id, /^[a-z][a-z0-9-]{0,63}$/) || ids.has(job.id)) fail('duplicate or invalid job id');
    ids.add(job.id);
    if (!validText(job.workflow, /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/)) fail(`job ${job.id} workflow path`);
    // `schedule.workflow` names the workflow that holds the cron when it is not the job's own (a gate
    // that starts the job only when there is work). `schedule.also` is a second run on the job's own
    // workflow cron, with what that run does (the programme sweep's nightly full drift audit).
    const scheduleKeys = ['cadence', 'cron', ...['workflow', 'also'].filter(key => job.schedule && Object.hasOwn(job.schedule, key))];
    if (!hasExactKeys(job.schedule, scheduleKeys) || !validText(job.schedule.cadence, /^[a-z][a-z0-9-]{0,31}$/)
      || !validText(job.schedule.cron, CRON, 64)) fail(`job ${job.id} schedule`);
    if (scheduleKeys.includes('workflow') && (!validText(job.schedule.workflow, /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/) || job.schedule.workflow === job.workflow)) fail(`job ${job.id} schedule workflow`);
    const also = job.schedule.also;
    if (scheduleKeys.includes('also') && (!hasExactKeys(also, ['cadence', 'cron', 'runs']) || !validText(also.cadence, /^[a-z][a-z0-9-]{0,31}$/)
      || !validText(also.cron, CRON, 64) || also.cron === job.schedule.cron || !validText(also.runs, /^[a-z][a-z0-9 -]{0,79}$/))) fail(`job ${job.id} second schedule`);
    if (!validText(job.replaces_computer_job, /^[A-Za-z0-9_-]{1,100}$/)) fail(`job ${job.id} replacement`);
    if (!Array.isArray(job.tokens) || job.tokens.length < 1 || job.tokens.length > REPOSITORY_ROLES.length) fail(`job ${job.id} tokens`);
    const names = new Set();
    for (const token of job.tokens) validateToken(token, job.id, names);
    if (new Set(job.tokens.map(token => token.repository)).size !== job.tokens.length) fail(`job ${job.id} has two tokens for one repository`);
  }
  return contract.jobs;
}

// The contract is Toolkit's own file, read from this module's Toolkit folder unless a root is given.
function readCloudJobsContract({ root = TOOLKIT_ROOT, readFile = fs.readFileSync } = {}) {
  let bytes;
  try { bytes = readFile(path.join(root, ...CONTRACT_PATH)); }
  catch { throw new CloudJobsContractError('Cloud jobs contract could not be read.'); }
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes), 'utf8');
  if (buffer.length > MAX_CONTRACT_BYTES) fail('file size');
  let contract;
  try { contract = JSON.parse(buffer.toString('utf8')); } catch { fail('JSON'); }
  validateCloudJobsContract(contract);
  return contract;
}

// A validated token's permissions with their levels, read from the App: { issues: 'write', ... }.
function tokenPermissions(token) {
  return Object.fromEntries(token.takes.map(name => [name, (token.read_only || []).includes(name) ? 'read' : governanceApp.APP.permissions[name]]));
}

function buildCloudJobsGuide({ root = TOOLKIT_ROOT, contract = null } = {}) {
  const source = contract || readCloudJobsContract({ root });
  const jobs = validateCloudJobsContract(source);
  return { jobs: jobs.map(job => structuredClone(job)), never_granted: [...source.never_granted] };
}

// The guide as lines for the governance check (`toolkit-governance.cjs check`); the App's own setup steps print beside it.
// Only a job whose workflow files are all in the repository (`held`) gets a line. `findings` are the check's own: they name a
// missing, retired or unexpected copy above these lines, and a job whose file one of them names says so.
function guideLines(guide, findings) {
  const roles = { governed_repository: 'Governed repository', evidence_store: 'Evidence store' };
  const lines = [`Cloud jobs: one governance GitHub App, variable ${governanceApp.APP.variable} and secret ${governanceApp.APP.secret}`];
  if (guide.held === null) return [...lines, 'Which of its workflow files this repository holds could not be read, so no job is listed as running here; run toolkit-governance.cjs status online, then check again.'];
  const files = job => [job.workflow, ...(job.schedule.workflow ? [job.schedule.workflow] : [])];
  const here = guide.jobs.filter(job => files(job).every(file => guide.held.includes(file)));
  // A job with only part of its files here does not run, and is named: a broken copy never reads as none.
  const partly = guide.jobs.filter(job => !here.includes(job) && files(job).some(file => guide.held.includes(file)))
    .map(job => `- ${job.id}: does not run here, because ${files(job).filter(file => !guide.held.includes(file)).join(' and ')} is not on the default branch`);
  if (!here.length) return partly.length ? [...lines, ...partly] : [...lines, "None of Toolkit's scheduled jobs has its workflow files on the default branch, so none runs here."];
  for (const job of here) {
    const named = files(job).filter(file => findings.some(entry => entry.message.startsWith(`${file} `)));
    const runs = job.schedule.workflow ? `${job.workflow}, started by ${job.schedule.workflow}` : job.workflow;
    const also = job.schedule.also ? ` and ${job.schedule.also.cadence} on its own schedule (${job.schedule.also.runs})` : '';
    lines.push(`- ${job.id}: ${job.schedule.cadence} (${runs})${also}, replaces the computer's ${job.replaces_computer_job}${named.length ? `; first see what is said above of ${named.join(' and ')}` : ''}`);
    for (const token of job.tokens) {
      lines.push(`  ${roles[token.repository]} token: ${Object.entries(tokenPermissions(token)).map(([name, level]) => governanceApp.permissionLabel(name, level)).join(', ')}`);
    }
  }
  lines.push(...partly, 'Each job narrows its tokens to these; the App itself has the permissions its setup steps list.', `Never grant: ${guide.never_granted.join(', ')}.`);
  return lines;
}

module.exports = Object.freeze({
  CloudJobsContractError, validateCloudJobsContract, readCloudJobsContract, tokenPermissions, buildCloudJobsGuide, guideLines,
});
