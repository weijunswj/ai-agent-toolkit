'use strict';

// Review notices (the source-watch workflow's): a bot's pull request that only reports upstream moves to review. It
// never merges, and its workflow closes it once every review is recorded.

// A bot's login: GitHub Apps and Actions.
const BOT_ACCOUNT = /(?:\[bot\]$|^app\/)/i;
const isBot = pr => BOT_ACCOUNT.test(String(pr?.author || ''));
// Read from the body's opening only: release notes a bot quotes may carry the line further down (PR 2225 G2 L3).
// The open pull request list joins the title and the body into `body`, so a first line that is the title is skipped.
// It is read as written, not as the page shows it: only a bot's own fixed text counts.
const opening = pr => {
  const lines = String(pr?.body || '').split('\n');
  return pr?.title && lines[0].trim() === pr.title ? lines.slice(1).join('\n') : lines.join('\n');
};
const reviewNotice = pr => isBot(pr) && /^This PR is a review notification only\./.test(opening(pr));

// Which open task tracks each review notice among the pull requests `open`: one with an open row on its page that names
// the pull request. Gives the issue number, null where none does, and no entry where a page that could hold the row was
// not read for certain. `finished(outcome)` says whether a task is done; `rowsOf(body)` gives a page's open rows
// (programme-rows.cjs closureRows.open).
function noticeTasks({ open, outcomes, issues, finished, rowsOf }) {
  const out = new Map();
  const notices = open.filter(reviewNotice);
  if (!notices.length) return out;
  const pages = outcomes.filter(outcome => issues.get(outcome.issue)?.state !== 'closed' && !finished(outcome))
    .map(({ issue }) => ({ issue, page: typeof issues.get(issue)?.body === 'string' ? rowsOf(issues.get(issue).body) : { unreadable: 'not read' } }));
  for (const { number } of notices) {
    const names = new RegExp(`(?:\\bPRs? #?|/pull/|(?<![\\w/])#)${number}\\b`);
    const found = pages.find(({ page }) => (page.rows || []).some(row => names.test(row.text)));
    if (found) out.set(number, found.issue);
    else if (!pages.some(({ page }) => page.unreadable)) out.set(number, null);
  }
  return out;
}

module.exports = Object.freeze({ isBot, noticeTasks, reviewNotice });
