'use strict';

// A fixture's parent document with the queue numbers its catalogue holds (`order`) recorded as the number
// command records them (private.queue_numbers), so the release update `queue-numbers` keeps them: a number
// with no record is an older Toolkit's automatic order, which that update takes away. Queue 0 (`urgent`) is recorded too.
function placed(doc, at = '2026-11-01T00:00:00Z') {
  const records = doc.outcomes.filter(outcome => outcome.order > 0 || outcome.urgent === true).map(outcome => [outcome.issue, { at, why: 'Placed by the fixture' }]);
  return { ...doc, private: { ...doc.private, queue_numbers: Object.fromEntries(records) } };
}

module.exports = { placed };
