'use strict';

// The merge train's closing-word check (toolkit-merge-train.cjs verify and land).
//
// GitHub closes the task a closing word names (close, fix, resolve and their forms, a colon or not, across
// any white space, a line break included: issue-closure.cjs closingReferences) in every commit message that
// reaches the default branch and in the title and body of a pull request it marks merged. On 18 Dec 2026 a
// member's commit subject ended "the same fix", its body began "#1808 row 132", and #1808 closed when train
// PR 2195 landed, though no member closed it. So a closing word on a task that no landing member's own
// Closes, Fixes or Resolves line names refuses, wherever the train would carry it to main.

const closure = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');

class ClosingWords {
  // `members` are the landing members; their `links` lines say which tasks the train closes on purpose.
  constructor(repository, members) {
    this.repository = String(repository || 'local/repository').toLowerCase();
    this.closed = new Set(members.flatMap(member => (member.links || []).map(line => /^(?:Closes|Fixes|Resolves) #(\d+)$/.exec(line.trim())).filter(Boolean).map(match => `${this.repository}#${match[1]}`)));
  }

  // One problem for each task `text` closes that no member closes. `where` names the text, `when` the moment it
  // closes, and `fix` the remedy; a text the reader refuses (too long, too many closing words) refuses too.
  problems(text, { where, when, fix }) {
    let refs;
    try { refs = closure.closingReferences(text, this.repository); } catch (error) { return [`${where} could not be read for closing words (${error.message}), so the tasks it closes ${when} are not known: ${fix('#<n>')}`]; }
    const lines = text.split(/\r?\n/);
    const seen = new Set();
    return refs.filter(ref => !this.closed.has(`${ref.repository}#${ref.number}`)).flatMap(ref => {
      const target = ref.repository === this.repository ? `#${ref.number}` : `${ref.repository}#${ref.number}`;
      if (seen.has(`${target}:${ref.line}`)) return [];
      seen.add(`${target}:${ref.line}`);
      const quote = lines.slice(ref.wordLine - 1, ref.line).map(line => line.trim()).filter(Boolean).join(' / ');
      const at = ref.wordLine === ref.line ? `line ${ref.line}` : `lines ${ref.wordLine}-${ref.line}`;
      return [`${where}, ${at} ("${quote.length > 160 ? `${quote.slice(0, 157)}...` : quote}"), closes ${target} ${when} (GitHub reads a closing word before a task number, across a line break too), but no member's Closes line names ${target}: ${fix(target)}`];
    });
  }

  // The commit messages the train would carry to main (`commits`: { sha, message }), each named by the pull
  // request `ownerOf(sha)` gives ({ pr, ejected }, or none for the train's own commit). Whose commit it is
  // costs a git read per pull request, so it is asked only of a commit that refuses.
  commits(commits, ownerOf) {
    const when = 'when it reaches main';
    return commits.flatMap(({ sha, message }) => {
      if (!this.problems(message, { where: '', when, fix: () => '' }).length) return [];
      const owner = ownerOf(sha);
      const whose = owner ? `#${owner.pr}${owner.ejected ? ' (ejected)' : ''}` : 'the train';
      const fix = target => (owner
        ? `reword that commit on ${whose}'s branch so no closing word comes right before the number (Refs ${target}), then board its new head once its review passes, or ${owner.ejected ? 'rebuild the train without it' : `eject #${owner.pr}`}`
        : 'rebuild the train');
      return this.problems(message, { where: `commit ${sha.slice(0, 12)} of ${whose}`, when, fix });
    });
  }

  // A pull request's live title and body, which GitHub acts on once it marks that pull request merged. A title
  // or body GitHub gave none of reads as empty.
  live(who, facts) {
    const fix = target => `edit it so no closing word comes right before the number (Refs ${target}), then land again`;
    return [['title', facts.title], ['body', facts.body]].filter(([, text]) => typeof text === 'string')
      .flatMap(([part, text]) => this.problems(text, { where: `${who}'s live ${part}`, when: 'when the train lands', fix }));
  }
}

module.exports = { ClosingWords };
