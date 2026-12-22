'use strict';

// The merge train's closing-word check (toolkit-merge-train.cjs verify, join, eject and land).
//
// GitHub closes the task a closing word names (close, fix, resolve and their forms, a colon or not, and in a
// commit message across a line break too: issue-closure.cjs closingReferences) in every commit message that
// reaches the default branch and in the title and body of a pull request it marks merged. On 18 Dec 2026 a
// member's commit subject ended "the same fix", its body began "#1808 row 132", and #1808 closed when train
// PR 2195 landed, though no member closed it. So a closing word on a task that no landing member's own
// Closes, Fixes or Resolves line names refuses, wherever the train would carry it to main.

// Every step a refusal prints is one Toolkit lets run. A pushed commit is never reworded in place (that takes a
// force push, which the push guard refuses), and an eject only reverts a member, so its messages still reach
// main: what works is a train without that member, whose change comes back on a new branch.
const closure = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { LandingCommands } = require('./toolkit-landing-commands.cjs');

const names = entries => entries.map(entry => `#${entry.pr}`).join(' and ');
// What becomes of the members a train leaves out for their commits.
const remade = entries => `${names(entries)} can board a later train from a new branch and pull request whose commit messages have no closing word before a task number, then close the old one (a pushed commit cannot be reworded: the force push is refused)`;

// The train without `held` (the landing pull requests whose heads hold the commit) of its `aboard`.
function rebuildWithout(held, aboard) {
  if (!held.length) return 'rebuild the train: run build again with this manifest, which leaves out what was ejected';
  if (held.length === aboard.length) return `land nothing from this train: no other member is left, so close its pull request if it is open. ${remade(held)}`;
  const lists = [...new Set(held.map(entry => (entry.by ? '"carried"' : '"members"')))].join(' and ');
  // What a held member carried and does not need to leave: its "by" would name a member that is gone.
  const freed = aboard.filter(entry => !held.includes(entry) && held.some(({ pr }) => pr === entry.by));
  const move = freed.length ? `, move ${names(freed)} from "carried" to "members"` : '';
  return `rebuild the train without ${names(held)}: take ${held.length > 1 ? 'their entries' : 'its entry'} out of the manifest's ${lists}${move} and run build again (for an open train it names the new branch, then the pull request to open and the one to close). ${remade(held)}`;
}

// The join without `held` of its `joiners`, the train left as it was.
function joinWithout(held, joiners) {
  const others = joiners.filter(entry => !held.some(({ pr }) => pr === entry.pr)).map(entry => entry.pr);
  return `${others.length ? `leave ${names(held)} out: run find for the others (${new LandingCommands().train('find', `--pr ${others.join(',')}`)}), then join with the manifest it writes` : `leave ${names(held)} off this train`}. ${remade(held)}`;
}

class ClosingWords {
  // `members` are the landing members; their `links` lines say which tasks the train closes on purpose.
  constructor(repository, members) {
    this.repository = String(repository || 'local/repository').toLowerCase();
    this.closed = new Set(members.flatMap(member => (member.links || []).map(line => /^(?:Closes|Fixes|Resolves) #(\d+)$/.exec(line.trim())).filter(Boolean).map(match => `${this.repository}#${match[1]}`)));
  }

  // One problem for each task `text` closes that no member closes. `where` names the text, `when` the moment it
  // closes, and `step(target)` the way out (target null for a text the reader refuses: too long, too many closing words).
  // `left` words it for an eject, where the member that leaves may be the one that closes it, and `commit` says
  // the text is a commit message.
  problems(text, { where, when, step, left = false, commit = false }) {
    let refs;
    try { refs = closure.closingReferences(text, this.repository); } catch (error) { return [`${where} could not be read for closing words (${error.message}), so the tasks it closes ${when} are not known: ${step(null)}`]; }
    const lines = text.split(/\r?\n/);
    const seen = new Set();
    return refs.filter(ref => !this.closed.has(`${ref.repository}#${ref.number}`)).flatMap(ref => {
      const target = ref.repository === this.repository ? `#${ref.number}` : `${ref.repository}#${ref.number}`;
      if (seen.has(`${target}:${ref.line}`)) return [];
      seen.add(`${target}:${ref.line}`);
      const quote = lines.slice(ref.wordLine - 1, ref.line).map(line => line.trim()).filter(Boolean).join(' / ');
      const doubt = closure.unprovedClosing(ref, commit);
      const at = ref.wordLine === ref.line ? `line ${ref.line}` : `lines ${ref.wordLine}-${ref.line}`;
      return [`${where}, ${at} ("${quote.length > 160 ? `${quote.slice(0, 157)}...` : quote}"), closes ${target} ${when} (GitHub reads a closing word before a task number${commit ? ', across a line break too' : ''}), but no member ${left ? 'left ' : ''}on the train closes ${target}: ${step(target)}${doubt && `.${doubt}`}`];
    });
  }

  // The way out for a text of `who`: a member that finishes the task says so in the one form find copies (a line
  // of its own), which works on an open train too, where find skips its members; else `otherwise`.
  #unlessFinished(who, target, again, otherwise) {
    if (!target) return otherwise;
    if (!/^#/.test(target)) return `a train closes no other repository's task (close it there by hand once its work lands), so ${otherwise}`;
    const [subject, its] = who ? [who, `${who}'s`] : ['a member', "that member's"];
    return `if ${subject} does finish ${target}, put "Closes ${target}" on a line of its own in ${its} body and in its "links" in the manifest, then ${again}; otherwise ${otherwise}`;
  }

  // The commit messages the train would carry to main (`commits`: { sha, message }), each as { pr, problem }:
  // `pr` is the first of `aboard` ({ pr, head, by, ejected }) whose head holds it (`holds(sha, head)`), or null
  // for the train's own commit. `without(held)` says how the landing ones that hold it are left out; `finished`
  // is false where they leave the train anyway, so a Closes line of theirs is no way out. `again` is the step that
  // checks such a line. Who holds a commit costs a git read per pull request, so it is asked only of a commit that
  // refuses.
  commits(commits, { aboard, holds, without, finished = true, again = 'run this again' }) {
    const when = 'when it reaches main';
    return commits.flatMap(({ sha, message }) => {
      if (!this.problems(message, { where: '', when, commit: true, step: () => '' }).length) return [];
      const held = aboard.filter(entry => holds(sha, entry.head));
      const [owner] = held;
      const whose = owner ? `#${owner.pr}${owner.ejected ? ' (ejected)' : ''}` : 'the train';
      const out = without(held.filter(entry => !entry.ejected));
      const step = target => (finished && owner && !owner.ejected ? this.#unlessFinished(`#${owner.pr}`, target, again, out) : out);
      return this.problems(message, { where: `commit ${sha.slice(0, 12)} of ${whose}`, when, commit: true, step, left: !finished }).map(problem => ({ pr: owner ? owner.pr : null, problem }));
    });
  }

  // A live title and body, which GitHub acts on once it marks that pull request merged: member `pr`'s, or the
  // train's own (no `pr`). A title or body GitHub gave none of reads as empty.
  live(pr, facts) {
    const step = target => this.#unlessFinished(pr ? `#${pr}` : null, target, 'land again', `edit it so no closing word comes right before the number${target ? ` (Refs ${target})` : ''}, then land again`);
    return [['title', facts.title], ['body', facts.body]].filter(([, text]) => typeof text === 'string')
      .flatMap(([part, text]) => this.problems(text, { where: `${pr ? `#${pr}` : 'the train pull request'}'s live ${part}`, when: 'when the train lands', step }));
  }
}

module.exports = { ClosingWords, joinWithout, rebuildWithout };
