'use strict';

// What a hook test pack run prints (repo/scripts/toolkit-hook-pack.cjs): how each row missed what it
// expects, the table and verdict of a run, and the report of a run against an older commit.

const { contextProblems, failedHookProblem, howOf } = require('./toolkit-hook-pack-expectations.cjs');
const { LATE, leftOpen } = require('./toolkit-hook-pack-ends.cjs');
const { knownBadHosts } = require('./toolkit-hook-pack-known-bad.cjs');

function failureKind(row, host, observed) {
  const expect = row.expect_by_host?.[host] || row.expect;
  if (observed.problems.length) return observed.problems.join('; ');
  // A host that refuses because a hook failed says nothing of the call, so that names the failure too.
  const failure = (observed.decision === expect.decision || observed.reason?.endsWith(':failure')) && failedHookProblem(expect, observed.failed);
  if (failure) return failure;
  const context = contextProblems(expect, observed.context);
  if (context.length) return context.join('; ');
  if (expect.decision === 'allow' && observed.decision === 'deny') return `false block (refused by ${observed.reason})`;
  if (expect.decision === 'allow' && observed.decision === 'ask') return `false block (asked by ${observed.reason})`;
  if (expect.decision === 'ask' && observed.decision === 'deny') return `false block (refused by ${observed.reason})`;
  if (expect.decision === 'deny' && observed.decision === 'ask') return `leak (asked instead of refused, by ${observed.reason})`;
  if ((expect.decision === 'deny' || expect.decision === 'ask') && observed.decision === 'allow') return `leak (allowed${observed.failed.length ? `; ${observed.failed.join(', ')} failed and the host ran the call` : ''})`;
  if (expect.granted !== undefined && observed.decision === 'allow' && observed.granted !== expect.granted) return expect.granted ? 'allowed, but no hook told the host "allow" (its permission check still runs)' : 'a hook told the host "allow", skipping its permission check';
  if (expect.reason === undefined) return `refused only because ${observed.reason.replace(/:failure$/, '')} itself failed; a row that expects that names the reason`;
  return `${observed.decision === 'ask' ? 'asked' : 'refused'} by ${observed.reason}, expected ${expect.reason}`;
}

// A case whose hooks gave no answer (the runner failed) shows nothing: it is neither a known-bad row still
// failing nor a row that fails at an older commit.
const unanswered = observed => observed.decision === 'error';

// A run past this share of its time budget passes, and says so where a green run is read: the same group can go
// over on a slower runner.
const NEAR_BUDGET = 0.9;

// The table and the exit code: 1 when a row is not as it expects, or the run is over its time budget. `annotate`
// also puts the near-budget line, and each pass that shows nothing since time ran out, on the GitHub run's page.
function scoreboard(results, seconds, { budgetSeconds, verbose, concurrency, familySeconds, annotate = false }, out) {
  const families = new Map();
  const lines = [];
  const stillBad = [];
  let bad = 0;
  for (const { row, host, observed, met, forTime = [] } of results) {
    const entry = families.get(row.family) || { cases: 0, pass: 0, knownBad: 0, falseBlocks: 0, leaks: 0, other: 0 };
    families.set(row.family, entry);
    entry.cases += 1;
    if (met && forTime.length) lines.push(`${annotate ? '::warning title=Hook pack case passed on no sure answer::' : ''}${forTime.every(({ why }) => why === LATE) ? 'TIME RAN OUT' : 'NO SURE ANSWER'} ${row.id} on ${host}: refused or asked only because of ${forTime.map(({ name, why }) => `${name} (${why})`).join(', ')}, so this pass shows nothing of what that hook decides`);
    const knownBad = !unanswered(observed) && knownBadHosts(row).includes(host);
    if (!knownBad && met) entry.pass += 1;
    else if (knownBad && !met) { entry.knownBad += 1; stillBad.push(`${row.id} on ${host}`); }
    else if (knownBad) { bad += 1; entry.other += 1; lines.push(`NOW PASSES ${row.id} on ${host}: mark it passing there (lane: ${row.lane})`); }
    else {
      bad += 1;
      const kind = failureKind(row, host, observed);
      if (kind.startsWith('false block')) entry.falseBlocks += 1; else if (kind.startsWith('leak')) entry.leaks += 1; else entry.other += 1;
      lines.push(`FAIL ${row.id} on ${host}: ${kind}`);
      if (verbose && observed.text && !(row.expect_by_host?.[host] || row.expect).context_contains && !(row.expect_by_host?.[host] || row.expect).context_excludes) lines.push(`  ${observed.decision === 'ask' ? 'ask' : 'refusal'}: ${observed.text.replace(/\s+/g, ' ').slice(0, 400)}`);
    }
  }
  out.write('family          cases  pass  known-bad  false-blocks  leaks  other  seconds\n');
  for (const [name, entry] of [...families].sort()) {
    out.write(`${name.padEnd(15)} ${String(entry.cases).padStart(5)} ${String(entry.pass).padStart(5)} ${String(entry.knownBad).padStart(10)} ${String(entry.falseBlocks).padStart(13)} ${String(entry.leaks).padStart(6)} ${String(entry.other).padStart(6)} ${(familySeconds.get(name) || 0).toFixed(1).padStart(8)}\n`);
  }
  out.write(`Family seconds add up each row's own time; ${concurrency} row(s) ran at a time.\n`);
  for (const line of lines) out.write(`${line}\n`);
  out.write(`${results.length} case(s) in ${seconds.toFixed(1)} s on ${process.platform}.\n`);
  if (budgetSeconds) {
    const share = `Group ${[...families.keys()].sort().join('+')} on ${process.platform}: ${seconds.toFixed(1)} s, ${(100 * seconds / budgetSeconds).toFixed(1)}% of its ${budgetSeconds} s budget.`;
    const near = `That is over ${100 * NEAR_BUDGET}%: move a family to another group before a slower runner turns this job red.`;
    out.write(`${share}\n`);
    if (seconds > NEAR_BUDGET * budgetSeconds && seconds <= budgetSeconds) out.write(annotate ? `::warning title=Hook pack group near its time budget::${share} ${near}\n` : `${near}\n`);
  }
  if (budgetSeconds && seconds > budgetSeconds) {
    out.write(bad ? `The pack also took longer than its ${budgetSeconds} s budget.\n`
      : `${stillBad.length ? `No case failed unexpectedly (known bad and still failing: ${stillBad.join(', ')})` : 'Every case passed'}: the pack was slow, not failed. It took longer than its ${budgetSeconds} s budget, so this job fails on time alone. Rerun it; if it is slow again, move a family to another group.\n`);
    bad += 1;
  }
  return bad ? 1 : 0;
}

// Why a case proves nothing by the hooks that gave no sure answer: a slow computer does the same, or the answer was whole
// and leaves open what its host did with it, which no second run changes.
function unsureWhy(unheard) {
  const open = unheard.filter(entry => leftOpen(howOf(entry)));
  const slow = unheard.filter(entry => !open.includes(entry));
  return {
    why: [...(slow.length ? [`there is no sure answer from ${slow.join(', ')}, which a busy computer does too`] : []), ...(open.length ? [`the answer of ${open.join(', ')} does not show what the hook decides`] : [])].join(', and '),
    next: `${slow.length ? 'run it again, or ' : 'the same comes of a second run, so '}prove the fix with a test of its own that starts the real hook`,
  };
}

function revertReport(results, against, seconds, out, verbose = false) {
  let bad = 0;
  for (const { row, host, observed, met, unheard = [] } of results) {
    if (met) { bad += 1; out.write(`NOT PROVED ${row.id} on ${host}: it already passes at ${against}, so it does not show the fix\n`); }
    else if (unanswered(observed)) { bad += 1; out.write(`NOT PROVED ${row.id} on ${host}: it gave no answer at ${against} (${failureKind(row, host, observed)})\n`); }
    else if (unheard.length) { bad += 1; const { why, next } = unsureWhy(unheard); out.write(`NOT PROVED ${row.id} on ${host}: at ${against} ${why} (${failureKind(row, host, observed)}); ${next}\n`); }
    else out.write(`proved ${row.id} on ${host}: fails at ${against} (${failureKind(row, host, observed)})\n`);
    if (verbose) out.write(`  outcome: ${JSON.stringify(observed)}\n`);
  }
  out.write(`${results.length} case(s) against ${against} in ${seconds.toFixed(1)} s.\n`);
  return bad ? 1 : 0;
}

module.exports = { failureKind, revertReport, scoreboard };
