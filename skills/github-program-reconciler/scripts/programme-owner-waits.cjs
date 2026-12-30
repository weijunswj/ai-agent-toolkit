'use strict';

// What the sweep's landing read (programme-state.cjs boardingOf) says of the owner: which ready landings wait for the
// owner's merge card, and, in a repository with an always-ask list, which pull requests and trains ask at all and whose
// landing turn runs, so it keeps the two kinds apart as the train finder does (landing-route.cjs landingPlans). It answers
// from the one listing the sweep reads, with no git and no further read, and what it cannot tell asks.

const { AskList, OwnerAsk } = require('./owner-ask.cjs');
const { landingTurn } = require('./landing-route.cjs');
const requiredChecks = require('./required-checks.cjs');
const { unlessUnread } = require('./writer-standing.cjs');

// The tier each list of changed files has under the repository's risk-tier list as the landing read holds it, or null where
// Toolkit's script is not beside this skill: { list, of(files), higher(...tiers) }, `list` null for one that cannot be read, when
// every file is RISKY, so the owner's card is never skipped.
const ORDER = ['LIGHT', 'NORMAL', 'RISKY'];
function fileTiers(read, riskTier) {
  if (!riskTier) return null;
  let list = riskTier.DEFAULT_CONFIG;
  try { if (read.risk_tiers) list = riskTier.parseConfig(read.risk_tiers, '.github/toolkit-risk-tiers.json'); } catch { list = null; }
  return { list, of: files => (list ? riskTier.classify(files.map(path => ({ path })), list).tier : 'RISKY'), higher: (...tiers) => tiers.sort((a, b) => ORDER.indexOf(b) - ORDER.indexOf(a))[0] };
}

class OwnerWaits {
  #read; #required; #account; #green; #list; #waits;

  // `read` is the boarding read (boardingFacts), `required` the merged binding's checks,
  // `green(pr)` whether a pull request of it passed them at its head, and `scripts` Toolkit's { eligible, riskTier, trainOwner },
  // each null where it is not beside this skill, and `tiers` fileTiers.
  constructor(read, required, green, scripts, tiers, { autoMerge = null, askOwner = undefined, account = null } = {}) {
    this.#read = read;
    this.#required = required;
    this.#green = green;
    this.#account = account;
    this.#list = autoMerge === 'after-gates' ? AskList.of(askOwner) : AskList.none();
    this.#waits = this.#judge(autoMerge, scripts, tiers);
  }

  // The landings ready now that wait only for the owner's merge card (owner-ask.cjs OwnerAsk):
  // a ready pull request on no train, and an open train pull request whose required checks are green, each
  // { number, head, branch, members, reasons }. The scope is read from each one's first hundred changed
  // files; a pull request's tier is the higher of its G2 verdict's and the tier the repository's risk-tier
  // list gives those files (as find reads it). A train waits for its RISKY members, each read as the merge
  // check reads it (toolkit-train-owner.cjs memberTier), never from the train's own tier line or files (its
  // version bump touches RISKY paths); a member whose tier cannot be read waits too. A train names its
  // members, so a task waiting on a member's task is found too. Task auto-merge is the merged binding's switch; the
  // merge train's land route reads the same switch through governance, which may also hold it off for a
  // missing setup part on that computer (then this names fewer owner waits, never more). Null where
  // Toolkit's scripts are not beside this skill.
  waits(trainPrs, ready) {
    if (!this.#waits) return null;
    const trains = trainPrs.filter(train => { const pr = this.#read.pulls.get(train.number); return pr && !pr.draft && this.#green(pr); });
    return [...ready, ...trains].map(entry => this.#waits(entry)).filter(Boolean).sort((a, b) => a.number - b.number);
  }

  // The Set of the numbers that ask among these (each `ready` or `lone` entry { number, head, tier? }, each train the open
  // list's), or null with no always-ask list; all of them where Toolkit's scripts are not beside this skill. A train stacked on one that asks cannot land without it, so it asks too.
  asking(trainPrs, entries) {
    if (this.#list.rule === 'none') return null;
    if (!this.#waits) return new Set([...entries, ...trainPrs].map(entry => entry.number));
    const asks = new Set([...entries, ...trainPrs].filter(entry => this.#waits(entry)).map(entry => entry.number));
    const branch = number => this.#read.pulls.get(number)?.branch;
    for (const number of asks) for (const train of trainPrs) if (branch(number) && this.#read.pulls.get(train.number)?.base === branch(number)) asks.add(train.number);
    return asks;
  }

  // The landing turn that runs at `now` among trains that ask (`asking`), as { pr, until, yes }, or null. A required check
  // that failed at the train's head ends it.
  turn(trainPrs, asking, now) {
    if (!asking) return null;
    for (const train of trainPrs.filter(entry => asking.has(entry.number))) {
      const pr = this.#read.pulls.get(train.number);
      const turn = pr && landingTurn(pr.comments, this.#account, train.number, Date.parse(now));
      if (turn && ![...requiredChecks.checkResults(pr.contexts, this.#required).values()].some(check => check.result === 'failed')) return { pr: train.number, ...turn };
    }
    return null;
  }

  // One entry's wait, { number, head, branch, members, reasons }, or null when it asks nothing; `tier` is a ready pull
  // request's G2 verdict's, `earlier` true where that is of an older head and still stands, `train` a train's rows.
  #judge(autoMerge, { eligible, trainOwner }, tiers) {
    const read = this.#read;
    const list = this.#list;
    const account = this.#account;
    if (!eligible || !tiers || !trainOwner) return null;
    const aloneRisky = entry => (tiers.higher(entry.tier, tiers.of(read.pulls.get(entry.number)?.files || [])) === 'RISKY' ? [entry.number] : []);
    const trainRisky = train => {
      const stated = trainOwner.riskyRows(train.body);
      return train.train.filter(({ pr, head }) => {
        const member = read.pulls.get(pr);
        const tier = tiers.list && member ? unlessUnread(() => trainOwner.memberTier({ files: member.files, comments: member.comments, head, lists: [tiers.list], stated: stated.has(pr) ? 'RISKY' : null })) : null;
        return tier === null || tier === 'RISKY';
      }).map(row => row.pr);
    };
    // Under an always-ask list: what the list says of one pull request, read from this listing. A member boarded only
    // after `find` proved its review, so a PASS at an earlier commit counts for it. The listing names a renamed file by its
    // new name alone and no commits, so a file renamed out of an entry, and work of another pull
    // request that one holds (merged in by hand, or built on), are seen only by the merge check, which asks. A train's own
    // words and a failed review of it count beside its members'.
    const listed = ({ pr, head }, aboard, earlier) => OwnerAsk.fromListing({ list, member: aboard ? pr : null, head, pull: read.pulls.get(pr), light: files => tiers.of(files) === 'LIGHT', account, carries: () => aboard || earlier || 'unknown' });
    const waits = ({ number, head, earlier = false }, risky, members = []) => {
      const pr = read.pulls.get(number);
      const files = pr?.files || [];
      const landed = members.length ? members : [{ pr: number, head }];
      const pulls = list.rule === 'none' ? [] : landed.map(row => listed(row, members.length > 0, earlier));
      if (pulls.length && members.length) pulls.unshift(OwnerAsk.fromListing({ list, head, pull: pr, account, train: true }));
      const ask = OwnerAsk.judge({ list, autoMerge, always: eligible.eligibility({ files, toolkit: read.toolkit === true }).reasons, risky, pulls });
      return ask.asks ? { number, head, branch: pr?.branch || null, members: members.map(row => row.pr), reasons: ask.lines } : null;
    };
    return entry => (entry.train?.length ? waits(entry, list.rule === 'none' ? trainRisky(entry) : [], entry.train)
      : waits(entry, list.rule === 'none' ? aloneRisky(entry) : []));
  }
}

module.exports = { OwnerWaits, fileTiers };
