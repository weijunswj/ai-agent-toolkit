'use strict';

// What the item of a merge on a Needs you list (repo/scripts/toolkit-needs-you-merge.cjs) says of its checks under Known
// gaps, for the tests that read it: 'failed: "a", "b" (cancelled)', 'not finished', both, 'none', or 'not read'.
function gapsIn(item) {
  const [, line] = /\*\*Known gaps:\*\* (.*)/.exec(item);
  if (/the checks could not be read/.test(line)) return 'not read';
  const failed = /Failed, but not required: (.*?)\.(?= Not finished,| \[fill in: )/.exec(line)?.[1];
  return [...(failed ? [`failed: ${failed}`] : []), ...(/Not finished, and not required: "/.test(line) ? ['not finished'] : [])].join('; ') || 'none';
}

module.exports = Object.freeze({ gapsIn });
