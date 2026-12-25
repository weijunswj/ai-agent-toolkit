'use strict';

// How the owner approves a waiting merge in Claude Code and in Claude Projects, for its item on the Needs you list
// (toolkit-needs-you-merge-print.cjs finds this file by the app's id).
function approve({ typed, merge: { repository, pr, sha } }, environment = {}) {
  if (environment.CLAUDE_CODE_REMOTE === 'true') return `Tap Merge on the project's own card, "${require('./toolkit-projects-cloud.cjs').mergeCardQuestion(repository, pr, sha)}".`;
  return `${typed}, or send anything and I'll put the card up.`;
}

module.exports = Object.freeze({ approve });
