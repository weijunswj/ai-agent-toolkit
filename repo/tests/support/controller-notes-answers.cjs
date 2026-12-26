'use strict';

// GitHub's answers to the turn-end check's read of the controller's notes (toolkit-owed-live-reads.cjs notesRead), in the shape
// GitHub gave on 27 December 2026, for the owed-check tests and the hook pack (`fixture.controller_notes`).

const HOUR = 60 * 60 * 1000;
const stamped = at => `# Notes\n\nSaved by desk-controller-1 at epoch 1, ${new Date(at).toISOString()}.\n`;

// The answer to `query`, or null for any other read. `text`: the file, null for none. `landed`: the times pull requests merged
// into main, or whole nodes.
function answer(query, { text, landed = [], errors = null }) {
  const [, asked] = /^query (controllerNotes|landedPulls)\(/.exec(query || '') || [];
  if (!asked) return null;
  const nodes = landed.map(at => (typeof at === 'object' ? at : { mergedAt: new Date(at).toISOString(), baseRefName: 'main' }));
  const repository = asked === 'controllerNotes' ? { notes: text === null ? null : { text } } : { defaultBranchRef: { name: 'main' }, pullRequests: { nodes } };
  return { data: { repository }, ...(errors ? { errors } : {}) };
}

// The hook pack's `fixture.controller_notes`: { saved_hours_ago: a number or null for no file, landed_hours_ago?: [number] }; without
// it they were saved just now.
function packErrors({ controller_notes: given, attention_net: net }) {
  if (given === undefined) return [];
  const hours = value => typeof value === 'number' && value >= 0;
  const fits = Array.isArray(net) && given && Object.keys(given).every(key => ['saved_hours_ago', 'landed_hours_ago'].includes(key))
    && (given.saved_hours_ago === null || hours(given.saved_hours_ago)) && (given.landed_hours_ago === undefined || (Array.isArray(given.landed_hours_ago) && given.landed_hours_ago.every(hours)));
  return fits ? [] : ['fixture.controller_notes needs attention_net and { saved_hours_ago: hours or null, landed_hours_ago?: [hours] }: the saved notes the live read finds'];
}
const packNotes = (given, now) => ({ text: given?.saved_hours_ago === null ? null : stamped(now - (given?.saved_hours_ago ?? 0) * HOUR), landed: (given?.landed_hours_ago || []).map(hours => now - hours * HOUR) });

module.exports = Object.freeze({ answer, packErrors, packNotes, stamped });
