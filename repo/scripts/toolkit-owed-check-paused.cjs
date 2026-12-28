'use strict';

// Lanes a controller paused so governance work could start first (#1546; owner decision INT-TK421-1768), each with
// its reason, kept on this computer with the repository's readiness parts (toolkit-governance-parts.cjs). The
// turn-end owed check (toolkit-owed-check-hook.cjs) names each until it is resumed. The failure this prevents: a
// lane stopped for a governance task was never started again, since nothing remembered it (PR 2186 G2 L3).
//
//   node repo/scripts/toolkit-owed-check-hook.cjs pause <issue> --for <governance task> --because "<reason>"
//   node repo/scripts/toolkit-owed-check-hook.cjs resume <issue>

const path = require('node:path');
const records = require('./toolkit-governance-parts.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const ISSUE = /^#?([1-9]\d{0,8})$/;
const USAGE = 'Usage: toolkit-owed-check-hook.cjs pause <issue> --for <governance task> --because "<reason>", or resume <issue>';
const command = args => `node ${quotedPath(path.join(__dirname, 'toolkit-owed-check-hook.cjs'))} ${args}`;

class PausedLanes {
  #registryOptions; #id; #repository;

  constructor({ registryOptions, repositoryId, repository }) {
    this.#registryOptions = registryOptions;
    this.#id = repositoryId;
    this.#repository = repository;
  }

  // The paused lanes of the governed repository at `root`; null where governance is not on there.
  static at(root, deps = {}) {
    const registryOptions = deps.home ? { userHome: deps.home, testOnly: true } : {};
    const state = root ? (deps.pausedState || require('./toolkit-governance-state.cjs').governanceState)(root, registryOptions) : null;
    return state?.state === 'ENABLED' && state.repository_id && state.repository ? new PausedLanes({ registryOptions, repositoryId: state.repository_id, repository: state.repository }) : null;
  }

  // Each paused lane: { issue, for, because, at }, the oldest first.
  list() { return records.pausedOf(this.#registryOptions, this.#repository); }

  pause(issue, { forTask, because, now }) {
    const others = this.list().filter(entry => entry.issue !== issue);
    this.#save([...others, { issue, for: forTask, because, at: now.toISOString() }]);
    return this.list().some(entry => entry.issue === issue && entry.for === forTask);
  }

  // True when a pause was on record and is gone now.
  resume(issue) {
    const before = this.list();
    if (!before.some(entry => entry.issue === issue)) return false;
    this.#save(before.filter(entry => entry.issue !== issue));
    return !this.list().some(entry => entry.issue === issue);
  }

  #save(list) { records.recordPaused(this.#registryOptions, this.#id, list, { repository: this.#repository }); }

  // `pause` or `resume` as the controller types it. Returns the exit code: 0 saved, 1 nothing saved.
  static command(name, args, { lanes, nowMs, stdout, stderr }) {
    const fail = text => { stderr.write(`${text}\n`); return 1; };
    const issue = Number(ISSUE.exec(String(args[0] || ''))?.[1]);
    const flag = flagName => (args.filter(word => word === flagName).length === 1 ? String(args[args.indexOf(flagName) + 1] || '').trim() : '');
    const forTask = Number(ISSUE.exec(flag('--for'))?.[1]);
    const because = flag('--because').replace(/\s+/g, ' ');
    if (!issue || (name === 'resume' ? args.length !== 1 : args.length !== 5 || !forTask || forTask === issue || !because || because.startsWith('--'))) return fail(USAGE);
    if (!lanes) return fail('Not saved: run this in a checkout of the governed repository whose lane it is.');
    if (name === 'resume') {
      if (!lanes.resume(issue)) return fail(`Not saved: no pause of #${issue} is on record here.`);
      stdout.write(`Saved: #${issue} is resumed.\n`);
      return 0;
    }
    if (!lanes.pause(issue, { forTask, because, now: new Date(nowMs) })) return fail('Not saved: this computer\'s Toolkit state folder could not be written.');
    stdout.write(`Saved: #${issue} is paused for #${forTask} (${because}). Each turn end names it until ${command(`resume ${issue}`)} is run.\n`);
    return 0;
  }
}

// One owed entry for each paused lane: named again each day while its governance task is open, and as a new
// entry once that task is closed or governance no longer waits on it (`waitsOn`, every task it waits on now).
function pausedItems(paused, waitsOn) {
  return paused.map(entry => {
    const due = !waitsOn.includes(entry.for);
    return { key: `paused:${entry.issue}:${entry.for}${due ? ':due' : ''}`, section: 'paused', daily: true,
      text: `#${entry.issue} has been paused since ${entry.at.slice(0, 16)}Z for #${entry.for} (${entry.because})${due ? `: governance no longer waits on #${entry.for}, so resume #${entry.issue} now` : ''}` };
  });
}

const pausedStep = () => `Once its governance task's gate is done, assign each paused task's interrupted gate again under a new assignment, record it with the same chat, send each paused chat a message to carry on, then take it off this list: ${command('resume <issue>')}. Until then it stays named here.`;

module.exports = Object.freeze({ PausedLanes, pausedItems, pausedStep, pauseCommand: () => command('pause <issue> --for <governance task> --because "<reason>"') });
