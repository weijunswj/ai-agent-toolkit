'use strict';

// Stub engine: the API shape only, so the completeness table can be shown failing first.
const ShardRemeasure = class { constructor() {} apply(summary, exitCode) { return exitCode; } };
module.exports = Object.freeze({
  MANIFEST_SCHEMA: 'toolkit-test-shards/v1',
  SUMMARY_SCHEMA: 'toolkit-test-summary/v1',
  SKIPS_SCHEMA: 'toolkit-test-skips/v1',
  REMEASURE_MAX_FILES: 0,
  ShardRemeasure,
  claimUnits: () => ({ units: [], errors: [] }),
  manifestErrors: () => [],
  resolveShard: () => [],
  verifyCiSummaries: () => ({ errors: [], totals: {} }),
});
