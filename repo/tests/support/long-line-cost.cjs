'use strict';
// Temporary, taken out again with the repair of #2366 row 67: where the folder check spends the time of a long line of open braces.
const { computer } = require('./toolkit-folder-computer.cjs');
const after = [];
const c = computer({ after: one => after.push(one) });
const line = (piece, size) => 'H=([a]=b); cat "' + piece.repeat(size / piece.length) + '" ${H[a]}';
const ask = text => c.run(['', 'bash', 'work', text]);
const cost = text => {
  const from = process.cpuUsage(); const wall = performance.now(); ask(text);
  const { user, system } = process.cpuUsage(from);
  return Math.round((user + system) / 1000) + '/' + Math.round(performance.now() - wall);
};
const best = (map, most) => [...map].sort((one, two) => two[1] - one[1]).slice(0, most).map(([key, value]) => Math.round(value) + ' ' + key).join(' | ');
async function top(piece, size, reads) {
  const inspector = require('node:inspector/promises');
  const session = new inspector.Session(); session.connect();
  const text = line(piece, size);
  await session.post('Profiler.enable'); await session.post('Profiler.setSamplingInterval', { interval: 500 }); await session.post('Profiler.start');
  for (let at = 0; at < reads; at += 1) ask(text);
  const { profile } = await session.post('Profiler.stop'); session.disconnect();
  const by = new Map(profile.nodes.map(node => [node.id, node])); const self = new Map(); const lines = new Map();
  const file = url => url.split(/[\\/]/).at(-1);
  profile.samples.forEach((id, at) => {
    const { callFrame: one } = by.get(id); const key = one.functionName.slice(0, 60) + ' ' + file(one.url) + ':' + (one.lineNumber + 1);
    self.set(key, (self.get(key) || 0) + profile.timeDeltas[at] / 1000);
  });
  for (const { callFrame: one, positionTicks = [] } of profile.nodes) for (const { line: at, ticks } of positionTicks) lines.set(file(one.url) + ':' + at, (lines.get(file(one.url) + ':' + at) || 0) + ticks);
  console.log('TOP ' + piece + ' ' + size + ' x' + reads + ': ' + best(self, 10)); console.log('LINES ' + size + ': ' + best(lines, 10));
}
(async () => {
  console.log('== ' + (process.execArgv.join(' ') || 'plain') + ' ' + process.version + ' v8 ' + process.versions.v8);
  for (const [piece, size, reads] of [['${', 8192, 12], ['${', 32768, 8], ['${', 131072, 3], ['${a[', 8192, 8], ['${a[', 32768, 6], ['{a', 32768, 4]]) {
    const text = line(piece, size); console.log(piece + ' ' + size + ' cpu/wall ' + Array.from({ length: reads }, () => cost(text)).join(' '));
  }
  if (process.argv[2] === 'top') { await top('${', 8192, 16); await top('${', 32768, 4); await top('${', 131072, 1); }
  for (const one of after) one();
})();
