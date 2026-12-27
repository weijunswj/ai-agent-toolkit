#!/usr/bin/env node
'use strict';

// Proposes a repository's always-ask list: the few things that always wait for the owner's OK though task auto-merge
// is on (skills/github-program-reconciler/scripts/owner-ask.cjs). The owner confirms the words first; this writes them
// into the programme file in one pull request that only the owner merges, and until then nothing changes.
//
//   node repo/scripts/toolkit-governance-ask-list.cjs show
//   node repo/scripts/toolkit-governance-ask-list.cjs propose --file <list.json>
//
// The file holds the list itself: [{ "words": "<the owner's words>", "paths": ["<path pattern>", ...] }, ...].
// `propose` refuses, writing nothing, where an older Toolkit copy could still read the programme file (it would call
// the new key invalid and stop task auto-merge), where the list does not read, where an entry covers no file on the
// default branch, since such an entry would never ask, and where Dependabot auto-merge is on with a workflow that knows no
// list. It names each open pull request GitHub already merges by itself, which no list holds. Exit 0: shown or prepared.
// Exit 1: refused, with the cause.

const fs = require('node:fs');
const util = require('node:util');
const bindingCache = require('./toolkit-governance-binding.cjs');
const governance = require('./toolkit-governance-state.cjs');
const { WORKFLOW_REL } = require('./toolkit-governance-security.cjs');
const { GitFacts } = require('./toolkit-owner-ask.cjs');
const { AskList, listProblem } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { ASK_LIST_READERS_SINCE, readersReady } = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');

const USAGE = 'Usage: node repo/scripts/toolkit-governance-ask-list.cjs show | propose --file <list.json>';

class Refused extends Error {}

// The programme file's text with the list set and its layout kept, so the pull request shows only the list; written
// out whole where that layout cannot be followed.
function withList(text, parsed, list) {
  const expected = { ...parsed, task_prs: { ...parsed.task_prs, ask_owner: list } };
  const whole = `${JSON.stringify(expected, null, 2)}\n`;
  const sections = [...text.matchAll(/"task_prs"\s*:\s*\{([^{}]*)\}/g)];
  if (sections.length !== 1 || !sections[0][1].trim()) return whole;
  const [{ index, 0: section, 1: inner }] = sections;
  const indent = /\n([ \t]+)"/.exec(inner)?.[1] ?? '    ';
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const value = JSON.stringify(list, null, 2).split('\n').join(`${newline}${indent}`);
  const edited = `${text.slice(0, index)}${section.slice(0, -1 - /\s*$/.exec(inner)[0].length)},${newline}${indent}"ask_owner": ${value}${/\s*$/.exec(inner)[0]}}${text.slice(index + section.length)}`;
  try { return util.isDeepStrictEqual(JSON.parse(edited.replace(/^\uFEFF/, '')), expected) ? edited : whole; } catch { return whole; }
}

class AskListProposal {
  #cwd; #registryOptions; #transport; #git;

  constructor({ cwd, registryOptions = {}, transport, git = new GitFacts({ cwd }) }) {
    this.#cwd = cwd;
    this.#registryOptions = registryOptions;
    this.#transport = transport;
    this.#git = git;
  }

  // The merged programme file as this computer last read it: { identity, text, commit, parsed }.
  #merged() {
    const identity = governance.readIdentity(this.#cwd);
    const entry = identity.valid ? bindingCache.readBindingCache(identity, governance.userStateDirectory(this.#registryOptions)) : null;
    let parsed;
    try { parsed = JSON.parse(String(entry?.text).replace(/^\uFEFF/, '')); } catch { parsed = null; }
    if (parsed?.schema !== 'toolkit.programme-binding.v2' || parsed.governance !== 'enabled') throw new Refused('this repository has no enabled programme file this computer has read: run toolkit governance here first');
    return { identity, text: entry.text, commit: entry.commit, parsed };
  }

  show() {
    const list = AskList.of(this.#merged().parsed.task_prs?.ask_owner);
    return list.rule === 'list' ? `Always asks the owner first:\n${list.words.map(words => `- ${words}`).join('\n')}` : 'This repository has no always-ask list.';
  }

  propose(list) {
    const { identity, text, commit, parsed } = this.#merged();
    const problem = listProblem(list);
    if (problem) throw new Refused(`the list does not read: ${problem}`);
    if (!readersReady(parsed, ASK_LIST_READERS_SINCE)) throw new Refused(`the programme file's min_toolkit is ${parsed.min_toolkit ?? 'not set'}, and Toolkit copies before ${ASK_LIST_READERS_SINCE} cannot read an always-ask list: bring the programme file up to date first (refresh governance), then propose the list`);
    if (util.isDeepStrictEqual(parsed.task_prs?.ask_owner, list)) throw new Refused('the programme file already holds exactly this list');
    const files = this.#git.git(['ls-tree', '-r', '-z', '--full-tree', '--name-only', commit]).split('\0').filter(Boolean);
    const empty = AskList.of(list).empty(files);
    if (empty.length) throw new Refused(`${empty.map(words => `"${words}"`).join(' and ')} cover${empty.length === 1 ? 's' : ''} no file on the default branch, so ${empty.length === 1 ? 'it' : 'they'} would never ask: correct the paths`);
    const proposal = withList(text, parsed, list);
    const problems = governance.bindingProblems(JSON.parse(proposal.replace(/^\uFEFF/, '')), identity);
    if (problems.length) throw new Refused(`the programme file would not be valid: ${problems.join('; ')}`);
    const dependabot = parsed.dependency_updates?.auto_merge === 'patch-minor';
    const { workflow, armed } = this.#transport.selfMerges(parsed.repository);
    if (dependabot && workflow !== 'current') throw new Refused(`Dependabot auto-merge is on here and ${WORKFLOW_WHY[workflow] || WORKFLOW_WHY.unread}`);
    const unheld = MAY_MERGE[workflow] ? `${WORKFLOW_REL} on the default branch ${MAY_MERGE[workflow]} may merge updates by itself though Dependabot auto-merge is off here, and this list does not hold those` : null;
    return { ...this.#transport.publishAskList(parsed.repository, text, proposal, list.map(entry => entry.words), { dependabot, armed, unheld }), armed, unheld, later: workflow === 'outdated' };
  }
}

// Why the list waits for the Dependabot auto-merge workflow on the default branch (toolkit-governance-security.cjs
// workflowState), with the next step. The failure it prevents: an older copy knows no list, so an update of a listed file
// lands without the owner's OK and nobody is told.
const HOLDS = `only ${WORKFLOW_REL} as this Toolkit copy ships it holds an update that touches the list`;
const WORKFLOW_WHY = Object.freeze({
  outdated: `${HOLDS}, but the default branch has another version of it, mostly an older one: refresh Toolkit, then refresh governance, merge the pull request that brings that file up to date, then propose the list again`,
  missing: `${HOLDS}, but the default branch does not have it: refresh governance, merge the pull request that adds it, then propose the list again`,
  foreign: `${HOLDS}, but the file at that path is not Toolkit's: the owner replaces that file or turns Dependabot auto-merge off, then propose the list again`,
  unread: `${HOLDS}, but the default branch's copy could not be read: propose the list again in a few minutes`,
});

// Which file at that path may merge whatever the switch says, which stops only a copy as Toolkit wrote it. The failure it
// prevents: the offer said that nothing merges by itself here beside a workflow of somebody else's that does.
const MAY_MERGE = Object.freeze({ foreign: 'is not Toolkit\'s, so it', unread: 'could not be read, so it', outdated: 'is another version of Toolkit\'s: one changed by hand' });

// Why GitHub gave no pull request, in words.
const CAUSES = Object.freeze({
  SWITCH_BASE_CHANGED: 'the programme file on the default branch changed since this computer read it: run refresh governance, then propose the list again',
  SWITCH_BRANCH_EXISTS: 'a branch for exactly this list is there with no open pull request: open one from it, or have the owner delete it',
});

function main(args, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr, registryOptions = {}, transport = null, git = undefined } = {}) {
  const file = args[0] === 'propose' && args[1] === '--file' && args.length === 3 ? args[2] : null;
  if (!file && !(args[0] === 'show' && args.length === 1)) { stderr.write(`${USAGE}\n`); return 1; }
  try {
    const writer = new AskListProposal({ cwd, registryOptions, git, transport: transport || new (require('./toolkit-governance-proposal.cjs').GitHubProposalTransport)() });
    if (!file) { stdout.write(`${writer.show()}\n`); return 0; }
    let list;
    try { list = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (error) { throw new Refused(`${file} could not be read as JSON (${error.code || 'it does not parse'})`); }
    const pull = writer.propose(list);
    const armed = pull.armed.length ? ` GitHub already merges ${pull.armed.map(number => `#${number}`).join(', ')} by itself once the checks pass, and this list does not hold ${pull.armed.length === 1 ? 'it' : 'them'}: say so in that summary, or turn auto-merge off there first.` : '';
    const unheld = pull.unheld ? ` ${pull.unheld}: say so in that summary.` : '';
    const later = pull.later ? ` Dependabot auto-merge is off here, and ${WORKFLOW_REL} on the default branch is not the copy that holds a listed file: bring it up to date before that is ever turned on.` : '';
    stdout.write(`Prepared ${pull.url} at ${pull.head}. It changes nothing until the owner merges it: post its summary with each entry's words, wait for its checks, then run the merge, which asks the owner.${armed}${unheld}${later}\n`);
    return 0;
  } catch (error) {
    const why = error instanceof Refused ? error.message : CAUSES[error.code] || `the pull request could not be prepared (${error.code || error.message})`;
    stderr.write(`Nothing was written: ${why}.\n`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = Object.freeze({ AskListProposal, main, withList });
