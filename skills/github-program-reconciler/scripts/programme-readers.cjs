'use strict';

// Readers first (INT-TK421-1521): the first Toolkit release whose readers accept a finding with a code
// they do not know (programme-state.cjs validateAttention) and a gate session's seen_at. A finding code
// or key added after it is written only once the binding's min_toolkit is at or above it
// (readersReady), so no Toolkit copy that may still run in the repository refuses the document. It
// names the release that carries those readers; the merge that ships them keeps it equal to the version
// it bumps to.
const NEW_READERS_SINCE = '3.229.0';

// The first release whose readers accept a FREEZE_HELD finding's stored reasons (programme-state.cjs
// validateAttention, programme-freeze.cjs HELD_REASONS). The sweep stores them only once the binding's
// min_toolkit is at or above it; the merge that ships them keeps it equal to the version it bumps to.
const FREEZE_REASONS_READERS_SINCE = '3.269.0';

// The first release whose readers accept a parent document holding a `reopen_child` intent (the sweep
// reopening a task closed as completed with unticked rows, INT-TK421-1673; programme-state.cjs
// EFFECT_KINDS). The sweep plans a reopen only once the binding's min_toolkit is at or above it; the merge
// that ships them keeps it equal to the version it bumps to.
const CHILD_REOPEN_READERS_SINCE = '3.271.0';

// True when every Toolkit copy the binding lets run here reads what `since` added: the binding's
// min_toolkit is at or above it.
function readersReady(binding, since = NEW_READERS_SINCE) {
  const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');
  return Boolean(since && typeof binding?.min_toolkit === 'string' && /^\d+\.\d+\.\d+$/.test(binding.min_toolkit) && compareVersions(binding.min_toolkit, since) >= 0);
}

module.exports = Object.freeze({ NEW_READERS_SINCE, FREEZE_REASONS_READERS_SINCE, CHILD_REOPEN_READERS_SINCE, readersReady });
