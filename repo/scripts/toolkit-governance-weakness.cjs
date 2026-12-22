'use strict';

// Weaknesses Toolkit's governance finds in a repository's own workflow files (a required check no
// job produces, one that can be skipped, one that does not report on every pull request) are the
// repository's controller's work, never the owner's by hand (owner decision of 28 November 2026):
// each one is filed once as a native child task under the programme parent, with the file, the check,
// why it matters and the fix, so it is fixed after setup. An open task for the same weakness is named
// again, never filed twice; when it cannot be filed, the result says why and the controller files it.
//
// The failure this prevents: SQAG's required job "Quote Basis click budget" could be skipped when a
// job it waits for failed; the result told the owner to change it by hand three times, and nothing
// tracked the fix.

const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const { resolvePathExecutable } = require('./claude-process-launch.cjs');

const GH_TIMEOUT_MS = 15000;
const MAX_OUTPUT = 8 * 1024 * 1024;
const OPEN_PAGES = 10;

// Why each kind of weakness matters and how it is fixed, in plain words, the same in every repository.
const WORDS = Object.freeze({
  skippable: {
    title: 'can be skipped and still count as passed',
    why: 'GitHub reports a skipped job as a success, so a pull request can merge while a job this check waits for failed.',
    fix: 'Run the job with `if: always()`, make it fail when any job it needs did not succeed, and keep long work out of it, because cancelling a run does not stop it.',
  },
  trigger: {
    title: 'does not report on every pull request',
    why: 'A required check that does not run on a pull request to the default branch blocks that merge, or leaves it unchecked.',
    fix: 'Run its workflow on every pull request to the default branch (opened, synchronize and reopened), with no filter that leaves some out.',
  },
  'second-run': {
    title: 'can run twice on the same commit',
    why: 'A trigger other than pull requests, the merge queue and pushes to the default branch, or both `pull_request` and `pull_request_target` in one workflow, can start a second run of the check on a pull request\'s commit, and a passing run can hide a failing one.',
    fix: 'Run its workflow only on pull requests (keep `pull_request` or `pull_request_target`, not both) and on pushes to the default branch (`push: branches: [<default branch>]`), and scan other pushes or schedules in a job with another name. Where the file is a workflow Toolkit copied (such as plain-text.yml or personal-data-guard.yml), say refresh governance: its refresh pull request brings the current copy, unless the copy was edited by hand.',
  },
  'no-producer': {
    title: 'has no job that produces it',
    why: 'A required check that no job produces never reports, so requiring it blocks every merge.',
    fix: 'Add a job with exactly this name, or take the check out of the programme file\'s required checks in a pull request.',
  },
  'many-producers': {
    title: 'is produced by more than one job',
    why: 'Two jobs report under the same name, so one can pass for the other.',
    fix: 'Leave one job with this name and give the others their own names.',
  },
  'name-unclear': {
    title: 'is not clearly produced by one job',
    why: 'A job\'s name is not plain, so Toolkit cannot tell which job reports this check.',
    fix: 'Give the job that runs it a plain, fixed name equal to the check.',
  },
  'job-unclear': {
    title: 'cannot be confirmed to fail when it should',
    why: 'Toolkit cannot read enough of the job to confirm it runs and fails when a job it needs did not succeed.',
    fix: 'Keep the job\'s needs and condition in plain YAML, and make it fail when any job it needs did not succeed.',
  },
  'workflow-unreadable': {
    title: 'workflow could not be checked',
    why: 'Toolkit cannot read this workflow, so it cannot confirm the required checks run and fail as they should.',
    fix: 'Keep the workflow in plain YAML Toolkit can read (no anchors or block values where it reads triggers, needs and conditions).',
  },
  'dependabot-ecosystem': {
    subject: 'Dependabot file',
    title: 'misses a package ecosystem',
    why: 'Dependabot neither updates nor flags the dependencies it is not told about, so known vulnerable versions can stay.',
    fix: 'Add an updates entry for each ecosystem and folder named, in a pull request.',
  },
  'auto-merge-workflow': {
    subject: 'Workflow',
    title: 'is not Toolkit\'s dependency auto-merge workflow',
    why: 'The programme file asks for patch and minor dependency updates to merge on their own, and Toolkit cannot confirm this file only merges them after the required checks pass.',
    fix: 'Move the file aside in a pull request, then say refresh governance so Toolkit writes its own copy (Toolkit never edits a file it did not write).',
  },
});
const wordsOf = kind => WORDS[kind] || WORDS['job-unclear'];

// A finding Toolkit could not confirm (a workflow it could not read in full) is said as one to check,
// never as fact.
function wordsFor(finding) {
  const words = wordsOf(finding.kind);
  if (!finding.unverified) return words;
  return {
    ...words,
    title: 'cannot be confirmed to report and fail as it should',
    why: 'Toolkit could not confirm this from the workflow as written, so a pull request may merge without this check doing its job.',
    fix: `Check the finding; if it holds: ${words.fix} Otherwise keep the job's name, trigger, needs and condition in plain YAML so Toolkit can confirm it.`,
  };
}

// Text from the repository's own files, made safe for an issue: one line, no mention that notifies
// or comment that opens inside it and hides the rest of the page.
const plain = (text, max = 200) => String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/@/g, '(at)').replace(/<!--/g, '< !--').trim().slice(0, max);

// One key per weakness: what kind, which check, which file. The words may change between Toolkit
// releases; the key does not, so a rerun finds the task it filed.
function keyOf(finding) {
  return crypto.createHash('sha256').update(`${finding.kind}\n${finding.check || ''}\n${finding.file || ''}`).digest('hex').slice(0, 12);
}
const markOf = key => `<!-- toolkit-weakness:${key} -->`;
// A setting that waits for this fix (only default-branch protection today), for the programme sweep to read.
const waitsMarkOf = setting => `<!-- toolkit-weakness-waits:${String(setting).toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 60)} -->`;

// The task for one weakness; `details` are every line found for its key (one check's weakness can be
// said more than once, such as two missing Dependabot ecosystems). The page has the fixed parts every task page
// has (programme-task-shape.cjs), so the programme sweep has nothing to ask of it.
function taskFor(finding, details = [finding.detail]) {
  const words = wordsFor(finding);
  const what = finding.check ? `Required check "${plain(finding.check, 100)}"` : `${words.subject || 'Workflow'} ${plain(finding.file, 100)}`;
  const title = `CI: ${what} ${words.title}${finding.check && finding.file ? ` (${plain(finding.file, 100)})` : ''}`;
  const body = [
    '# TASK', '', '## WHY', '', '### PROBLEM', '',
    'Toolkit\'s governance refresh found this weakness in the repository\'s own CI or files. It is the controller\'s to fix in a pull request.',
    '',
    `**File:** ${finding.file ? `\`${plain(finding.file, 150)}\`` : 'none found'}`,
    `**Job (required check):** ${finding.check ? `\`${plain(finding.check, 150)}\`` : words.subject === 'Dependabot file' ? 'none (a configuration file)' : 'the workflow as a whole'}`,
    `**Found:** ${[...new Set(details)].map(detail => plain(detail, 600)).join('; ').slice(0, 2000)}.`,
    ...(finding.waits ? [`**Waits on it:** ${plain(finding.waits, 60)} is not turned on until this fix lands, so the controller gives this task the lowest queue number.`] : []),
    '', '### FIX', '',
    words.fix,
    '', '### IF WE SKIP', '',
    words.why,
    '',
    '## DONE WHEN',
    '',
    '- [ ] The fix is merged in a pull request, and refresh governance no longer lists this weakness.',
    '',
    'Not planned yet.',
    '',
    'Keep this task open until the fix is merged: while refresh governance still finds this weakness, a closed task is filed again.',
    '',
    'Nearest child: none checked; Toolkit files one task per CI weakness it finds.',
    '',
    markOf(keyOf(finding)),
    ...(finding.waits ? [waitsMarkOf(finding.waits)] : []),
    '',
  ].join('\n');
  return { title: title.slice(0, 240), body };
}

// GitHub through the signed-in gh CLI: { ok, value } or { ok: false, reason }.
function ghRequest(method, endpoint, input = null, { spawn = childProcess.spawnSync } = {}) {
  let result;
  try {
    result = spawn(resolvePathExecutable('gh'), ['api', endpoint, '--method', method, ...(input === null ? [] : ['--input', '-'])], {
      input: input === null ? undefined : JSON.stringify(input), encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true, shell: false,
    });
  } catch { return { ok: false, reason: 'gh-unavailable' }; }
  if (!result || result.error) return { ok: false, reason: 'gh-unavailable' };
  if (result.status !== 0) {
    const text = `${result.stderr || ''}${result.stdout || ''}`;
    if (/HTTP 403/.test(text) && !/rate limit/i.test(text)) return { ok: false, reason: 'forbidden' };
    if (/HTTP 410/.test(text)) return { ok: false, reason: 'issues-off' };
    return { ok: false, reason: /HTTP 404/.test(text) ? 'not-visible' : 'gh-request-failed' };
  }
  try { return { ok: true, value: JSON.parse(result.stdout) }; } catch { return { ok: false, reason: 'gh-output-invalid' }; }
}

// Why a task could not be filed, in plain words, by reason code.
const WHY = Object.freeze({
  'no-parent': 'the programme file names no parent issue',
  'no-github': 'this run does not write to GitHub',
  'reads-only': 'this check files nothing',
  forbidden: 'GitHub refused this computer\'s sign-in',
  'issues-off': 'issues are turned off in this repository',
  'not-visible': 'GitHub does not show the repository or its parent issue to this computer\'s sign-in',
  'gh-unavailable': 'the GitHub CLI could not run',
  'gh-request-failed': 'the GitHub request failed',
  'gh-output-invalid': 'GitHub gave an answer Toolkit could not read',
  'list-incomplete': 'the open issues could not all be read, so a task already filed could not be ruled out',
});
const whyOf = reason => WHY[reason] || String(reason || 'no answer');

// Files the weaknesses for one repository. `request(method, endpoint, input)` is the GitHub route.
class WeaknessTasks {
  #request;
  constructor({ request = ghRequest } = {}) { this.#request = request; }

  // The open issues that carry a weakness mark: Map(key -> issue number), or { reason } when the list
  // could not be read in full. Pull requests are left out.
  #open(repository) {
    const found = new Map();
    for (let page = 1; page <= OPEN_PAGES; page += 1) {
      const read = this.#request('GET', `repos/${repository}/issues?state=open&per_page=100&page=${page}`);
      if (!read.ok || !Array.isArray(read.value)) return { reason: read.ok ? 'gh-output-invalid' : read.reason };
      for (const issue of read.value) {
        if (!issue || issue.pull_request || !Number.isSafeInteger(issue.number)) continue;
        const mark = /<!-- toolkit-weakness:([0-9a-f]{12}) -->/.exec(String(issue.body || ''));
        if (mark && !found.has(mark[1])) found.set(mark[1], { number: issue.number, id: issue.id });
      }
      if (read.value.length < 100) return { found };
    }
    return { reason: 'list-incomplete' };
  }

  // A task filed before and still open: named again, and linked under the parent when it has no parent
  // at all (an earlier link failed). One under another parent stays there, as `under` that issue: the
  // controller moved it, so setup's parent record leaves it out and the first sweep never moves it back.
  #relink(repository, parent, task) {
    const open = { state: 'open', number: task.number };
    if (!Number.isSafeInteger(task.id)) return open;
    const current = this.#request('GET', `repos/${repository}/issues/${task.number}/parent`);
    if (current.ok) return Number.isSafeInteger(current.value?.number) && current.value.number !== parent ? { ...open, under: current.value.number } : open;
    if (current.reason !== 'not-visible') return open;
    const linked = this.#request('POST', `repos/${repository}/issues/${parent}/sub_issues`, { sub_issue_id: task.id });
    return linked.ok ? { state: 'relinked', number: task.number } : { state: 'unlinked', number: task.number, why: whyOf(linked.reason) };
  }

  // The same answer with nothing filed, linked or changed: the task already open for each finding, else that
  // this run files nothing.
  find(repository, findings) {
    const open = this.#open(repository);
    return findings.map(finding => {
      const task = open.reason ? null : open.found.get(keyOf(finding));
      return { finding, ...(task ? { state: 'open', number: task.number } : { state: 'not-filed', why: whyOf(open.reason || 'reads-only') }) };
    });
  }

  // Each finding ({ kind, check, file, detail }) once: { finding, state, number?, parent, why? } with
  // state 'filed' (new child under the parent), 'open' (filed before, still open; `under` the issue the
  // controller moved it to, where that is not the parent), 'relinked' (open,
  // and now linked under the parent), 'unlinked' (filed, but not linked under the parent) or
  // 'not-filed'. Nothing is written when the open list cannot be read.
  // Findings with the same key (one check's weakness said twice) share one task.
  file(repository, parent, findings) {
    const all = Array.isArray(findings) ? findings : [];
    if (!all.length) return [];
    const each = outcome => all.map(finding => ({ finding, parent, ...outcome(keyOf(finding)) }));
    if (!Number.isSafeInteger(parent) || parent <= 0) return each(() => ({ state: 'not-filed', why: whyOf('no-parent') }));
    const open = this.#open(repository);
    if (open.reason) return each(() => ({ state: 'not-filed', why: whyOf(open.reason) }));
    const outcomes = new Map();
    const detailsOf = key => all.filter(item => keyOf(item) === key).map(item => item.detail);
    for (const finding of all) {
      const key = keyOf(finding);
      if (outcomes.has(key)) continue;
      if (open.found.has(key)) { outcomes.set(key, this.#relink(repository, parent, open.found.get(key))); continue; }
      const created = this.#request('POST', `repos/${repository}/issues`, taskFor(finding, detailsOf(key)));
      if (!created.ok || !Number.isSafeInteger(created.value?.number) || !Number.isSafeInteger(created.value?.id)) {
        outcomes.set(key, { state: 'not-filed', why: whyOf(created.ok ? 'gh-output-invalid' : created.reason) });
        continue;
      }
      const linked = this.#request('POST', `repos/${repository}/issues/${parent}/sub_issues`, { sub_issue_id: created.value.id });
      outcomes.set(key, linked.ok ? { state: 'filed', number: created.value.number } : { state: 'unlinked', number: created.value.number, why: whyOf(linked.reason) });
    }
    return each(key => outcomes.get(key));
  }
}

// What the owner reads about each result (filedWords) lives with the result lines the session-start
// hooks already load (toolkit-governance-finish.cjs), so the hooks load nothing more.
module.exports = Object.freeze({ WORDS, WeaknessTasks, ghRequest, keyOf, taskFor });
