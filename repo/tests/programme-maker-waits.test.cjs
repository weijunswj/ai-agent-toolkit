'use strict';

// A job and the pull request it works on are one piece whichever page lists that, and after a write the turn end's file says the right number or that it does not know (#1808 rows 476, 479, 490 and 493). Asked of the worlds of programme-maker-moments.test.cjs
// with what those leave out: a task that waits for a task or for a pull request, a landing that a wait ends, and a job on a pull request that its own page does not list, as no pass has put it there yet or as one took it off again; a landing on the one that both tasks have; and one that has landed by its own task's page while the other page, read earlier, still shows it open. Each at the same
// moments, and after a note, a wait lifted and a task ended; after a write that puts the one both tasks have to do with on either one's page or takes it off; and after two writes in a row, two of those, or one of those before and after a job's own. A seventh of them here; `MAKER_WAITS=<1 to 6>` asks another seventh.
// The failures it prevents: a pull request counted beside the job that fixes it, so a start below the limit was refused; and a number worked out from guesses about other tasks, which offered a lane that the start refused.

const assert = require('node:assert/strict');
const test = require('node:test');
const { ITS, KINDS, WAITS, waiting } = require('./support/maker-worlds.cjs');
const { wrongIn } = require('./support/maker-moments.cjs');

test('rows 476, 479, 490 and 493: with waits, and with jobs on a pull request that their page does not list, each place says as many lanes as pieces move, or the turn end that it does not know', () => {
  const worlds = [...[...waiting()].entries()].filter(([at]) => at % 7 === Number(process.env.MAKER_WAITS ?? 0)), { found, writes, text, silent } = wrongIn(worlds);
  console.log(text);
  assert.deepEqual(found, []);
  // Each kind of job, of wait, of second task and of write stands in the seventh, and the silence too.
  const seen = pick => new Set(worlds.map(([, world]) => pick(world)));
  assert.deepEqual(new Set(worlds.flatMap(([, world]) => world.kinds)), new Set(Object.keys(KINDS)));
  assert.deepEqual(seen(({ second }) => second), new Set(['tracks', 'works since before', ...Object.keys(ITS)]));
  assert.deepEqual(seen(({ wait }) => (wait ? `${wait.first} ${wait.on}` : 'none')), new Set(['none', ...[true, false].flatMap(first => Object.keys(WAITS).map(on => `${first} ${on}`))]));
  for (const write of ['a next step is noted on #n', 'the wait is lifted', '#n ends', 'fix of bn returns on n', 'fix of bn is stopped', 'checked of bn returns on n', 'a fix round of returned of bn starts on n', 'work of n returns on n', ...['#n', '#n, then a pass takes it off the page of #n', '#n, then fix of bn returns on n'].map(then => `a pass puts it on the page of ${then}`), 'a pass takes it off the page of #n, then a pass puts it on the page of #n', 'fix of bn is stopped, then a pass puts it on the page of #n']) assert.ok(writes.has(write), write);
  assert.ok(silent > 0);
});
