'use strict';

// The G2 verdicts on the open pull requests, as a programme pass (programme-state.cjs) reads them.

const { verdictFor } = require('./g2-verdict.cjs');
const { OwnAccount, openerOf } = require('./own-account.cjs');

class OpenVerdicts {
  #reviewCap;
  // `reviewCap`: review-cap.cjs, passed in since it reads the programme state module itself.
  constructor({ reviewCap }) { this.#reviewCap = reviewCap; Object.freeze(this); }

  // Each pull request's newest verdict at its current head, lowest number first, from `pulls` (number -> facts whose
  // comments are only those that may count), with what the round cap makes of it (review-cap.cjs landingReview, the rule
  // `find` applies): `state` ready, fix (round 1 with a finding that owes it: the builder's fix), rows (round-1 Lows
  // marked row or text, and every finding from round 2: the controller rows the `unrowed` findings and ticks the
  // `unticked` rows once their body or wording fix is in, `carried` naming the row and text Lows an earlier
  // round listed, which a later round still holds for), invalid (`reason`), unread (a task page was not
  // read), or fail for a FAIL; and its `round`. `read` holds the task pages the round cap needs and whether the repository sets a size limit
  // (boardingFacts).
  at(pulls, read, repository) {
    const issueBody = number => (read.issues instanceof Map && read.issues.has(number) ? read.issues.get(number) : null);
    return [...pulls].map(([number, pr]) => {
      const found = verdictFor(pr.comments, pr.head);
      if (!found) return null;
      const review = found.verdict === 'PASS' ? this.#reviewCap.landingReview({ comments: pr.comments, verdict: found, number, body: pr.body || '', repository, issueBody, limited: () => read.size_limit ?? null })
        : { state: 'fail', round: this.#reviewCap.roundOf(pr.comments, found.line), unrowed: [], unticked: [], carried: [], tasks: [], reason: null };
      return { number, head: pr.head, verdict: found.verdict, lows: review.lows ?? found.lows, mediums: review.mediums ?? found.mediums, at: found.at,
        state: review.state, round: review.round, unrowed: review.unrowed, unticked: review.unticked, carried: review.carried, tasks: review.tasks, reason: review.reason };
    }).filter(Boolean).sort((a, b) => a.number - b.number);
  }

  // The verdicts for the board's cells where nothing says whose the programme's pull requests are (#1808 row 259): the cloud sweep of
  // an organisation's repository acts for no user account. Each pull request's own author is then the account whose
  // verdict counts, as on the controller's own computer, where the same account opens it and posts its verdict. It decides a cell's words
  // only: the landing and review findings stay held, and a verdict any other account wrote still counts for nothing.
  // A bot's pull request has no such author, so its verdict is `unjudged`. The failure it prevents: SQAG's board said
  // "Merge or fix due (ACCOUNT_UNREAD)" on every reviewed pull request, hour after hour.
  byAuthor(reader, binding, open) {
    const ready = open.filter(pr => !pr.draft);
    if (!ready.length) return [];
    const read = reader.boardingFacts(ready.map(pr => pr.number), { required: binding.required_checks || [], whole: false });
    return ready.flatMap(pr => {
      const facts = read.pulls.get(pr.number);
      const author = OwnAccount.of(openerOf(pr));
      if (!facts || !author.known) return [{ number: pr.number, head: facts?.head ?? pr.head?.sha ?? null, verdict: 'PASS', state: 'unjudged' }];
      return this.at(new Map([[pr.number, { ...facts, comments: author.ownComments(facts.comments) }]]), read, binding.repository);
    });
  }
}

module.exports = Object.freeze({ OpenVerdicts });
