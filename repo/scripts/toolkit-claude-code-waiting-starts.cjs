'use strict';

// The session starts a Claude Code chat was refused and that wait, for the controller's notes (toolkit-controller-notes.cjs finds
// this file by the app's id): { entries, note } as toolkit-claude-waiting-launches.cjs gives them.
function read(environment, deps) {
  const { entries, note, cut } = require('./toolkit-claude-waiting-launches.cjs').read(environment, deps);
  return { entries, note: note || (cut ? 'only the newest part of this long chat was read, so an older one may be missing' : null) };
}

module.exports = Object.freeze({ read });
