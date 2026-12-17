'use strict';

// What a controller takeover says about governance (INT-TK421-1739, INT-TK421-1740), printed as one line of
// JSON by `toolkit-governance.cjs takeover-check`: { schema, state, in_order, text, ... }.
//
//   on        every table row was read live: one line where nothing is outdated, else the table with its own
//             questions, and which rows are the controller's
//   off       off is real: no programme file that says on, and nothing of governance still running
//   conflict  something here says off and something on GitHub says on: one question, and nothing is changed
//   undecided no programme file and no answer in this clone
//   not-read  GitHub did not answer: neither off nor a conflict, and never shown as fine
//
// The failure it prevents (16 December 2026): GitHub did not allow auto-merge, and the takeover said nothing.
// With governance off no other row is read and no setup is offered.

const { ownerFormat } = require('./toolkit-owner-format.cjs');
const turnoff = require('./toolkit-governance-turnoff.cjs');
const { ghJson } = require('./toolkit-governance-ruleset.cjs');
const { WORKFLOW_FILES, GUARD_FILES, workflowState } = require('./toolkit-governance-workflows.cjs');
const { listed } = require('./toolkit-governance-finish.cjs');

const SCHEMA = 'toolkit.takeover-governance.v1';
const result = (state, text, extra = {}) => ({ schema: SCHEMA, state, in_order: state === 'off' || extra.in_order === true, text, controller: [], ...extra });

// ---- governance on ----------------------------------------------------------------------------------

const inOrder = standing => !standing.unread.length && !standing.outdated.length && !standing.owner;
const fine = () => result('on', 'Governance table: every row was read live just now, and nothing is outdated.', { in_order: true });
const notRead = why => result('not-read', `Governance table: not read, because ${why}. Nothing here says it is in order: read it again.`);
const unfinished = () => result('on', `Governance setup is not finished here.\n\n${ownerFormat.nextLine('type toolkit governance, which carries it on')}`);
const behind = (standing, { text, agents, answer = null }) => result('on', text, { agents, unread: standing.unread, outdated: standing.outdated.map(item => `${item.label}: ${item.who.join('; ')}`), controller: standing.controller.map(item => `${item.label}: ${item.who}`), ...(answer ? { answer } : {}) });

// ---- governance off ---------------------------------------------------------------------------------

// A file's text on the default branch: { ok: true, text } or { ok: false }.
function ghText(slug, file) {
  const read = ghJson([`repos/${slug}/contents/${file}`], require('node:child_process').spawnSync);
  return read.ok && read.value?.encoding === 'base64' && typeof read.value.content === 'string' ? { ok: true, text: Buffer.from(read.value.content, 'base64').toString('utf8') } : { ok: false };
}

// The programme workflows are Toolkit's by name. Any other may be the repository's own, or a copy its owner
// changed, which a turn-off leaves in place: it counts only while its text is Toolkit's.
const OURS_BY_NAME = /\/toolkit-programme-[a-z-]+\.yml$/;

// Toolkit workflows GitHub still runs: { names, unread }.
function running(slug, { workflowReader, textReader = ghText }) {
  const read = workflowState(slug, workflowReader ? { reader: workflowReader } : { ghJson });
  if (read.unread) return { names: [], unread: true };
  const names = [];
  for (const [kind, entries] of [['cloud workflow', WORKFLOW_FILES], ['guard', GUARD_FILES]]) {
    for (const entry of entries) {
      const { file } = entry;
      if (!read.actions || !read.active.has(file)) continue;
      if (!OURS_BY_NAME.test(file)) {
        const got = textReader(slug, file);
        if (!got.ok) return { names, unread: true };
        if (!turnoff.toolkitText(file, got.text)) continue;
      }
      names.push(`${entry.name} ${kind}`);
    }
  }
  return { names, unread: false };
}

// Whether off is real, from `state` (toolkit-governance-state.cjs) and GitHub as it stands now. Reads only.
function offCheck(state, { unread = false, fileState = turnoff.programmeFileState, rulesets = turnoff.ghRulesets, workflowReader, textReader } = {}) {
  const slug = state.repository;
  if (['R1', 'R8', 'S1', 'R1s'].includes(state.rule)) return result('off', `Governance is off here, and nothing has to run for that: ${state.rule === 'R1' ? 'this folder is in no Git repository' : state.rule === 'R8' ? 'this repository is not on github.com' : state.rule === 'S1' ? 'this repository is an evidence store' : 'this is a scratch clone'}.`);
  if (state.state === 'ERROR' || !slug) return notRead(state.rule === 'M0' ? 'the programme file on the default branch cannot be used' : 'this copy of the repository could not be read');
  const file = fileState(slug);
  const flows = running(slug, { workflowReader, textReader });
  const rules = rulesets.list(slug);
  const names = turnoff.rulesetNames();
  const kept = rules.ok ? rules.rulesets.filter(entry => names.includes(entry.name)).map(entry => `"${entry.name}"`) : [];
  const against = [
    ...(file === 'on' ? ['the programme file on its default branch says on'] : []),
    ...(flows.names.length ? [`GitHub still runs the ${listed(flows.names)}`] : []),
    ...(kept.length ? [`GitHub still holds the ${listed(kept)} ${kept.length === 1 ? 'ruleset' : 'rulesets'}`] : []),
  ];
  const missed = [...(unread ? ['the settings merged for it'] : []), ...(file === 'not-checked' ? ['its programme file'] : []), ...(flows.unread ? ['its workflows'] : []),
    ...(!rules.ok && rules.reason !== 'plan-has-no-rulesets' ? ['its rulesets'] : [])];
  // Nothing merged could be read at all: what is on GitHub then disagrees with nothing said here.
  if (state.state === 'UNAVAILABLE') return notRead(`GitHub could not be read for ${slug}`);
  const here = state.rule === 'L1' ? `this copy of ${slug} says no to it` : state.rule === 'M2' ? `the programme file of ${slug} says off` : `this copy of ${slug} has no answer about it`;
  const notice = missed.length ? ` Not read just now: ${listed(missed)}.` : '';
  if (against.length) {
    return result('conflict', [`**Governance is not clearly on or off for ${slug}.** Here, ${here}; but ${listed(against)}.${notice} Nothing was changed.`, '',
      ...ownerFormat.questionLines({ number: 1, text: `Is governance meant to be on or off for ${slug}?`, choices: [
        { label: 'Off', recommended: true, reason: 'what is still there goes, each piece named to you first.' },
        { label: 'On', reason: 'you type toolkit governance here, and setup carries on from what is there.' },
      ] }), '', ownerFormat.nextLine('answer question 1 above with 1A or 1B')].join('\n'), { against, unread: missed });
  }
  if (missed.length) return result('not-read', `Governance for ${slug}: ${here}, but GitHub could not be read for ${listed(missed)}, so this is neither shown as off nor as a conflict. Read it again.`, { unread: missed });
  if (state.rule === 'R7') return result('undecided', `Governance is not decided for ${slug}: there is no programme file on its default branch, and ${here}. Nothing of it runs on GitHub.`);
  return result('off', `Governance is off for ${slug}, and off is real: ${here}${state.rule === 'L1' ? ', there is no programme file on its default branch that says on' : ''}, and none of Toolkit's cloud workflows, guards or rulesets is left on GitHub.`);
}

module.exports = Object.freeze({ SCHEMA, inOrder, fine, notRead, unfinished, behind, offCheck });
