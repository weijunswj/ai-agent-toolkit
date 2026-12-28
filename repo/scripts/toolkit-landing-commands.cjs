'use strict';

// The landing commands Toolkit names for an agent to run, from one place: the merge train's steps, the
// refresh landing check, the task auto-merge check and the merge itself. Every one runs alone (no pipe,
// redirection or second command) and names Toolkit's script by the managed checkout's absolute path,
// never a checkout's `repo/scripts/...` path, which exists only inside the Toolkit repository and which
// the owner's allow lines rightly do not cover. The two the permission blocks allow (`land` and
// `--land-refresh`) are built by toolkit-permissions.cjs allowedCommand from the very row the block
// prints its allow line from, so the two cannot drift apart.
// The failure this prevents (10 Dec 2026): a train `land` named by the checkout path, then piped, and a
// lone merge run with no eligibility check were each refused by Claude Code's auto mode before
// Toolkit's merge card could show, so the owner had to type the merge line.
// Text kept on GitHub or in the evidence store is read on other computers, so it names the script from
// the Toolkit root (`node <Toolkit>/repo/scripts/...`) instead, as programme-state's own lines do.

const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

class LandingCommands {
  #userHome;

  // `userHome` only for a test's temporary computer; the real one reads this computer's record.
  constructor({ userHome } = {}) { this.#userHome = userHome; }

  #options() { return this.#userHome ? { userHome: this.#userHome } : {}; }

  // A Toolkit script by its absolute path, forward slashes (Git Bash drops backslashes).
  script(name) { return require('./toolkit-user-state.cjs').managedScript(name, this.#options()).replace(/\\/g, '/'); }

  node(name, args = '') { return require('./toolkit-user-state.cjs').scriptCommand(name, args, this.#options()); }

  // The programme script, which sits with its skill, the same way.
  programme(args = '') {
    const { managedToolkitFile, PROGRAMME_SCRIPT } = require('./toolkit-user-state.cjs');
    return `node ${quotedPath(managedToolkitFile(PROGRAMME_SCRIPT, this.#options()).replace(/\\/g, '/'))}${args ? ` ${args}` : ''}`;
  }

  // A merge train subcommand; `land` is the allowed exact form. `find` refuses to run without the file
  // it writes its manifest to, so a find step always names one.
  train(sub, args = '') {
    if (sub === 'land') return this.land(args);
    const all = sub === 'find' && !/(?:^|\s)--out\s/.test(args) ? `${args ? `${args} ` : ''}--out <file>` : args;
    return this.node('toolkit-merge-train.cjs', `${sub}${all ? ` ${all}` : ''}`);
  }

  land(args) { return require('./toolkit-permissions.cjs').allowedCommand('train-land', args, this.#options()); }

  landRefresh(root) { return require('./toolkit-permissions.cjs').allowedCommand('refresh-land', `--repo ${quotedPath(String(root).replace(/\\/g, '/'))} --land-refresh`, this.#options()); }

  // The task auto-merge check for one exact head. `bodyFile` is the pull request body as GitHub has it
  // now, saved to a file by its own command first, so this one runs alone.
  eligibility({ base, head, bodyFile = '<file holding its body>' }) {
    return this.node('toolkit-auto-merge-eligible.cjs', `--base ${base} --head ${head} --body-file ${bodyFile}`);
  }

  // The one merge shape the merge hold lets through with Claude Code's allow (no --repo: it runs in
  // the repository's own folder, which names the repository), and the shape the auto mode rule names.
  static merge(pr, head) { return `gh pr merge ${pr} --merge --match-head-commit ${head}`; }

  // What a landing step does when the check could not read something (exit 2): that is no answer, and an
  // agent that took it for one sent a pull request that could land by itself to the owner (16 Dec 2026).
  static unread = 'on exit 2 nothing was decided: do what it names and run the check again, never straight to the merge (if it still exits 2 after that, treat it as exit 1)';

  // What a landing step does when GitHub refuses the merge (toolkit-user-state.cjs refusedMergeStep).
  refused(pr, head) { return require('./toolkit-user-state.cjs').refusedMergeStep(pr, head, this.#options()); }

  // When the owner's merge card goes up (toolkit-claude-held-merges.cjs): an open card holds the whole turn.
  static card = 'The card goes up only in a turn the owner\'s own message opened, or within 5 minutes of a message of theirs; in any other turn put the merge on the Needs you list as the refusal prints it, go on with other work and let the turn end, and put the card up first in the owner\'s next turn, for the newest green head';

  // One ready pull request landing alone: with task auto-merge on, the eligibility check for that
  // exact head comes before the merge (the owner's auto mode rule lets the merge through only after
  // that check answered ready in the session); otherwise, or when it waits, the merge hold's card asks.
  alone({ pr, head, base }) {
    const merge = LandingCommands.merge(pr, head);
    return `merge #${pr} alone at ${head.slice(0, 12)}, in this repository's folder. With task auto-merge on, first save its body to a file (gh pr view ${pr} --json body --jq .body, as its own command), then run ${this.eligibility({ base, head })}; on exit 0 run ${merge} with no ask and post one short notice after; ${LandingCommands.unread}. Otherwise (exit 1, or task auto-merge off) give the owner its effects and run ${merge}: the merge hold refuses it and shows the owner's merge card; ${this.refused(pr, head)}. ${LandingCommands.card}`;
  }

  // The landing rule the owed check names for ready pull requests left waiting: the installed find, the
  // eligibility check before a lone merge under task auto-merge, and land by its allowed form. With main
  // red at its head (`red`, its short SHA), nothing lands on it until it is green: that comes first. `apart`: some of them
  // ask the owner and some ask nobody (the always-ask list), so the two land apart.
  landingRule(red = null, apart = false) {
    const head = '<its full head>';
    return `${red ? `Main is red at ${red} (MAIN_RED): fix main first (gh run list --commit <main's head>, then gh run view <run> --log-failed; fix it or revert the change that broke it) and land nothing on it until it is green. Then land each` : 'Land each this turn'} by the landing rule: run ${this.train('find', '--pr <n> --out <file>')}, alone, and follow its next step.${apart ? ' Here some ask the owner and some ask nobody, so they land apart and find gives a step for each kind: land the ones that ask nobody without waiting for a card.' : ''} With main free one ready pull request merges alone: with task auto-merge on, first save its body to a file and run ${this.eligibility({ base: 'origin/<default branch>', head })}, and merge only on exit 0, with ${LandingCommands.merge('<n>', head)} alone; ${LandingCommands.unread}; otherwise run that merge and the merge hold shows the owner's card; ${this.refused('<n>', head)}. Two or more${apart ? ' of one kind' : ''} go as one train, landed with ${this.land(`--manifest <file> --pr <train PR> --head ${head}`)}, alone and unpiped; while a landing is in flight it joins or starts a train. ${LandingCommands.card}.`;
  }
}

module.exports = Object.freeze({ LandingCommands });
