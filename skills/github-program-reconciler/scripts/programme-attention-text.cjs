'use strict';

// How `programme.cjs attention` reads on screen: the findings with their next actions, the owner waits and the open
// pull requests. Text only: it reads no state and writes nothing.
const state = require('./programme-state.cjs');
const { plainLine: titleLine } = require('../../../repo/scripts/toolkit-needs-you-merge.cjs');
const raised = entry => (entry.raised_for ? [`  Raised for: ${entry.raised_for}.`] : []);

function formatBodyDiagnostics(d) {
  if (!d) return [];
  if (d.cause) return [`  ${d.cause}: stopped at ${d.phase.replace(/_/g, ' ')} (${d.done} of ${d.total} done); started ${d.started_at}. Run refresh again.`];
  if (d.reason) return [`  Archive comment: ${d.reason.replace(/_/g, ' ')}.`];
  // Only body-size data is printed as such: other diagnostics (FREEZE_HELD reasons, already in the
  // finding's text, or SETUP_TASK_FILED waits) add no line here, never a failed list.
  if (!Array.isArray(d.largest_sections)) return [];
  const labels = { CURRENT: 'Generated CURRENT', STATE: 'Generated status or graph', CONTEXT: 'Generated agent context', TRACE: 'Generated DECISIONS or AGENT CONTEXT block', NAV: 'Generated navigation' };
  return [`  UTF-16 units: projected ${d.projected_total}; threshold ${d.threshold}; reduce by ${d.required_reduction}.`,
    ...d.largest_sections.map(part => `  ${part.kind === 'hand_written' ? `Hand-written section ${part.section}` : labels[part.kind]}: ${part.size}`),
    `  Other sections and formatting remainder: ${d.remainder}`];
}

// Outside text (a title, a job name, a stored next step) as one plain line of at most `limit` characters.
function plainLine(text, limit) {
  const line = String(text ?? '').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit - 3)}...` : line;
}

function formatOpenPrs(result) {
  if (!result.open_prs) return result.open_prs_unknown ? [`Open PRs: unknown (${result.open_prs_unknown})`, ''] : [];
  const now = Date.parse(result.read_at);
  const lines = result.open_prs.map(row => {
    const hours = Math.floor((now - Date.parse(row.opened_at)) / (60 * 60 * 1000));
    const age = !Number.isFinite(hours) ? 'open time unread' : `open ${hours < 48 ? `${Math.max(0, hours)} h` : `${Math.floor(hours / 24)} d`}`;
    return `- ${[`${row.where === 'store' ? `store PR ${row.number}` : `PR #${row.number}`} "${plainLine(titleLine(row.title), 60)}"`, row.draft ? 'draft' : null, age,
      `owner ${row.owner}${row.due ? ` until ${row.due}` : ''}`, row.owner === 'none' ? row.next : `next: ${plainLine(row.next || 'not recorded', 120)}`,
      row.failing.length ? `failing: ${row.failing.map(name => plainLine(name, 60)).join(', ')}` : null].filter(Boolean).join(', ')}`;
  });
  return [`Open PRs (${result.open_prs.length})`, ...lines,
    ...(result.open_prs_store_unread ? [`store pull requests not read (${result.open_prs_store_unread})`] : []),
    ...(result.open_prs_checks_unread ? [`check results not read (${result.open_prs_checks_unread})`] : []), ''];
}

function formatAttention(result) {
  const lines = [result.text];
  if (result.takeover?.kept === 'older') lines.push(`Takeover: ${require('./programme-takeover-steps.cjs').OLDER}.`);
  if (result.refreshed?.outcome === 'QUEUED') lines.push(`Refresh queued: ${result.refreshed.reason}.`);
  if (result.refreshed?.inventory_complete === false) lines.push('The inventory could not read every open issue this time (INVENTORY_INCOMPLETE).');
  if (result.refreshed?.holds?.length) lines.push('', 'The refresh pass held', ...result.refreshed.holds.map(hold => `- ${hold.code} ${hold.target}: ${hold.detail}`), '');
  // Stale-work net findings nobody answered past their callout time lead (4 hours, 24 for a catch-all code,
  // at once for some, or past an acknowledgement's due time): answer each this turn.
  if (result.callout?.count) lines.push('', `Unanswered past their callout time (${result.callout.count}): answer each this turn`,
    ...result.callout.entries.map(entry => `- ${entry.id} ${entry.code} ${entry.ref}: ${entry.state === 'overdue' ? `promise overdue ${entry.hours} h` : `new for ${entry.hours} h`}`), '');
  // Work-queue findings first: each is a task on the graph that needs the controller's next step now.
  const queue = result.findings.filter(entry => state.WORK_QUEUE_CODES.has(entry.code));
  if (queue.length) lines.push('', 'Work queue (act on each now: a lane, a state change or a close; never ack)', ...queue.flatMap(entry => [`- ${entry.id}${entry.state === 'acknowledged' ? ' acknowledged' : ''} ${entry.code} #${entry.issue}: ${entry.next_action}`, ...raised(entry)]), '');
  // Each task whose board cell asks something of the owner; the coordinator keeps each one in front of the owner until done.
  if (result.owner_waits) lines.push(...(queue.length ? [] : ['']), `Owner waits (${result.owner_waits.length})`, ...result.owner_waits.map(wait => `- ${[`#${wait.issue} ${wait.ask}${wait.after ? ` after ${wait.after}` : ''}`,
    wait.pr ? `PR #${wait.pr}` : null, wait.head ? wait.head.slice(0, 7) : null].filter(Boolean).join(' · ')}`), '');
  else if (result.owner_waits_unknown) lines.push(...(queue.length ? [] : ['']), `Owner waits: unknown (${result.owner_waits_unknown})`, '');
  lines.push(...formatOpenPrs(result));
  for (const entry of result.findings.filter(item => !state.WORK_QUEUE_CODES.has(item.code))) {
    lines.push(`- ${entry.id} ${entry.state} ${entry.code}${state.refText(entry)}${entry.head ? ` at ${entry.head.slice(0, 7)}` : ''}: ${entry.next_action}`);
    lines.push(...raised(entry));
    if (entry.code === 'CLOSE_DUE') lines.push(`  Session: ${entry.session ? `${entry.host} ${entry.session}` : `${entry.host || 'host not recorded'}, no session ID recorded: find it by the assignment ID or title`}`);
    if (entry.due) lines.push(`  ${entry.overdue ? 'OVERDUE: the step promised by' : 'Promised by'} ${entry.due}${entry.promised ? `: ${entry.promised}` : ''}`);
    if (entry.fix_items?.length) lines.push('  FIX items to check against the rows:', ...entry.fix_items.map(text => `  - ${text}`));
    else if (entry.fix_items === null) lines.push('  Its FIX part could not be read here: read it on the page and check each item against the rows.');
    lines.push(...formatBodyDiagnostics(entry.diagnostics));
  }
  if (result.kept?.count) lines.push('', `Kept answers: ${result.kept.count} (${result.kept.disposed} disposed, ${result.kept.acknowledged} acknowledged), off the list; a finding raised again takes its answer back.`);
  if (result.findings.length) lines.push('', 'The controller answers each new finding in this turn: fix it, or ack --finding <id> --next <step> [--due <time>], or dispose --finding <id> --reason <text>. One that only its work answers refuses both and names that work. An overdue promise goes to the owner once, with the exact step.');
  return `${lines.join('\n')}\n`;
}

module.exports = Object.freeze({ formatAttention, formatBodyDiagnostics });
