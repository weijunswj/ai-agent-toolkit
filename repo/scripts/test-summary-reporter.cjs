'use strict';

// node --test reporter for run-tests.cjs: one JSON line per test file summary (counts and time),
// plus one line for the whole run. A file that fails to load gets no file line, which is how
// run-tests.cjs and the CI verify step tell a load failure from a file with failing tests.
// Each skipped or todo test (or suite) also gets a line naming it and the suites and parent tests
// it sits in (`suite`, outermost first), so the CI check can hold every skip to the list in
// repo/contracts/ci/test-skips.json and a re-measure can tell two same-named tests apart.
// node --test reports each file's test:start events in the order the tests are defined, each
// before its own result, so a per-file stack by nesting level gives the parents of a result.

module.exports = async function* testSummaryReporter(source) {
  const parents = new Map();
  for await (const event of source) {
    if (event.type === 'test:start') {
      const { file, name, nesting = 0 } = event.data || {};
      const stack = parents.get(file) || [];
      stack.length = nesting;
      stack.push(String(name));
      parents.set(file, stack);
      continue;
    }
    if (event.type === 'test:pass' || event.type === 'test:fail') {
      const { file, name, nesting = 0, skip, todo } = event.data || {};
      const kind = todo !== undefined && todo !== false ? 'todo' : skip !== undefined && skip !== false ? 'skip' : '';
      const suite = (parents.get(file) || []).slice(0, nesting);
      if (kind) yield `${JSON.stringify({ skipped_test: { file: file || null, name: String(name), kind, suite } })}\n`;
      continue;
    }
    if (event.type !== 'test:summary') continue;
    const { counts = {}, duration_ms: durationMs, file, success } = event.data || {};
    yield `${JSON.stringify({ file: file || null, counts, duration_ms: durationMs, success: success === true })}\n`;
  }
};
