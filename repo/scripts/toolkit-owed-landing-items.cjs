'use strict';

// Items the turn-end owed check (toolkit-owed-check-hook.cjs) lists from its live landing read: the round
// cap's holds and pull requests whose head moved past their G2 PASS with no review running. It reads only
// its arguments.

const oneLine = (text, max = 80) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// The pull requests an Assignment id names: its `pr<N>` parts (g2-1808-pr1974).
function assignmentPrs(assignment) {
  return [...String(assignment || '').matchAll(/(?:^|[-_.])pr(\d+)(?=$|[-_.])/gi)].map(match => Number(match[1]));
}

// The moved-head line (#1808, INT-TK421-1703): each pull request the live landing read found with its head
// moved past its last passing review, needing a delta review (`landing.moved`), while no review of that head
// is assigned or running. A review counts when it started after that PASS was written: a G2 this chat
// launched whose brief names the pull request (launchPrs; held ones too, archived ones not), or an open G2
// assignment recorded on this computer (an id starting g2) whose id names pr<N> or whose task is the one the
// attention cache's builders give for it. `covered` holds the `<pr>:<head>` pairs a ready line already
// names, so one pull request is never named twice.
function movedHeads({ landing, transcript, recorded, cache, covered }) {
  const items = [];
  for (const entry of landing.moved || []) {
    if (covered.has(`${entry.number}:${entry.head}`)) continue;
    const since = Date.parse(entry.at);
    const after = at => !Number.isFinite(since) || at > since;
    const task = (cache?.builders || []).find(builder => builder.pr === entry.number)?.issue ?? null;
    const launched = transcript.launches.some(launch => launch.gate === 'G2' && launch.prs.includes(entry.number) && !transcript.archived.includes(launch.session) && after(launch.at));
    const assigned = (recorded || []).some(record => !record.closed && /^g2/i.test(record.assignment) && (assignmentPrs(record.assignment).includes(entry.number) || (task !== null && record.issue === task)) && after(Date.parse(record.at)));
    if (launched || assigned) continue;
    const why = entry.carried === false ? 'more than a clean main merge or a version-only bump' : 'the commits since could not be read in full';
    items.push({ key: `moved:${entry.number}:${entry.head}`, section: 'moved',
      text: `PR #${entry.number}${task ? ` (#${task})` : ''} moved from its G2 PASS at ${String(entry.from).slice(0, 7)} to ${String(entry.head).slice(0, 7)} (${why}), and no review of that head is assigned or running` });
  }
  return items;
}

// The round cap's holds (#1467 S2, #1030 S3, review-cap.cjs), from the live landing read: an open pull
// request whose G2 PASS at its head lists findings that land as rows with no row, or a `then=text` Low
// whose row is not ticked (rows owed), or whose count lines or findings block do not read (invalid), is
// the controller's step this turn, never a builder's fix round. Each stops the turn once per head and set
// of findings. A task page the read could not get is a note.
function reviewCapItems(landing) {
  const out = { items: [], notes: [] };
  for (const entry of landing.verdicts || []) {
    if (entry.verdict !== 'PASS') continue;
    const at = `PR #${entry.number} at ${String(entry.head).slice(0, 7)}`;
    if (entry.state === 'rows') {
      const unticked = entry.unticked || [];
      const on = entry.tasks.map(task => `#${task}`).join(' or ');
      const missing = entry.unrowed.filter(id => !unticked.includes(id));
      const earlier = entry.unrowed.filter(id => (entry.carried || []).includes(id));
      const parts = [missing.length ? `lists ${missing.join(', ')} with no row on ${on}: add \`- [ ] **PR ${entry.number} G2 <id> (<kind>):** ...\` DONE WHEN rows` : null,
        unticked.length ? `lists ${unticked.join(', ')} (then=text) with ${unticked.length === 1 ? 'its row' : 'their rows'} not ticked on ${on}: fix the pull request body or wording, then tick ${unticked.length === 1 ? 'it' : 'them'}` : null].filter(Boolean);
      out.items.push({ key: `reviewcap:${entry.number}:${entry.head}:rows:${entry.unrowed.join(',')}${unticked.length ? `:unticked:${unticked.join(',')}` : ''}`, section: 'reviewcap',
        text: `${at}: its round-${entry.round} G2 PASS ${parts.join('; it ')}${earlier.length ? ` (${earlier.join(', ')} from an earlier round's verdict)` : ''}` });
    } else if (entry.state === 'invalid') {
      out.items.push({ key: `reviewcap:${entry.number}:${entry.head}:invalid`, section: 'reviewcap', text: `${at}: its G2 PASS cannot land: ${oneLine(entry.reason, 200)}` });
    } else if (entry.state === 'unread') {
      out.notes.push(`${at}: ${oneLine(entry.reason, 200)}, so whether its G2 findings have rows was not checked`);
    }
  }
  return out;
}

module.exports = Object.freeze({ assignmentPrs, movedHeads, oneLine, reviewCapItems });
