'use strict';

// The lines of the closed test (toolkit-shell-closed.test.cjs), made by program: a text that a shell is handed, from each place it may come from, and
// beside it one or two harmless texts from each of those places again, in front of it and behind it. They are only ever read, never run.
const { RUNNERS } = require('../scripts/toolkit-shell-wrappers.cjs'); const { SHELLS } = require('../scripts/toolkit-shell-piped.cjs');

// Each shell of the shared list, by how it takes a script as a word, with no word, and as a word or a block that runs what it reads. `T` is the text.
const POSIX = { word: "-c 'T'", plain: ['', '-s'], reads: ["-c 'sh'", "-c 'cat | sh'", "-c 'eval \"$(cat)\"'"] };
const POWERSHELL = { word: "-Command 'T'", plain: ['', '-'], reads: ["-Command '$input | iex'", "-c '$input | bash'", "-Command 'bash'"], block: ['-Command { $input | iex }'] };
const OTHERS = {
  pwsh: POWERSHELL, powershell: POWERSHELL, cmd: { word: "/c 'T'", plain: ['', '/q'], reads: ['/c sh', '/c "sh"'] },
  eval: { word: "'T'", plain: [], reads: ["'sh'", '"$(cat)"'] }, iex: { word: "'T'", plain: [''], reads: ["'sh'", "'$input | iex'"] }, 'invoke-expression': { word: "'T'", plain: [''], reads: ["'sh'"] },
  '.': { word: null, plain: ['/dev/stdin'], reads: [] }, source: { word: null, plain: ['/dev/stdin'], reads: [] },
};
// The names come from the shared list itself, so a shell that is added there is asked here too, as a POSIX one until it is given words of its own.
const LISTED = /\(\?:(\w[^()]*\|[^()]*)\)/.exec(SHELLS.source)[1].split('|').flatMap(name => (name.includes('?') ? [name.replace(/.\?/, ''), name.replace('?', '')] : [name]));
const KINDS = Object.fromEntries([...new Set([...LISTED, ...Object.keys(OTHERS)])].map(name => [name, OTHERS[name] || POSIX]));
// The words that start another program, each with what it needs to do so.
const NEEDS = { timeout: 'timeout 5', nice: 'nice -n 5', env: 'env A=1' };
const STARTS = ['', ...Object.keys(RUNNERS).map(name => NEEDS[name] || name), 'env -S', 'docker exec -i c', 'tool'];

// Each place a text may come from: what stands before the line (`before`), in its pipe, at its signs and in its documents. `at` keeps two of one kind apart.
const PLACES = {
  document: (text, at) => ({ sign: `<<'B${at}'`, body: `${text}\nB${at}` }),
  'document on another number': (text, at) => ({ sign: `${at + 3}<<'B${at}'`, body: `${text}\nB${at}` }),
  'here-string': text => ({ sign: `<<< '${text}'` }),
  'here-string on another number': (text, at) => ({ sign: `${at + 3}<<< '${text}'` }),
  pipe: text => ({ pipe: `echo '${text}'` }),
  file: (text, at) => ({ before: `echo '${text}' > f${at}; `, sign: `< f${at}` }),
  'copied input': (text, at) => ({ before: `exec ${at + 3}<<< '${text}'; `, sign: `<&${at + 3}` }),
  'saved value': (text, at) => ({ before: `v${at}='${text}'; ` }),
};
// Those that may be added, or nothing where a shell has no such words. `is` says what a word is to its shell: a harmless script, one that runs its
// input, the text itself, a file, or a word that leaves it reading its input.
const ADDED = {
  ...PLACES,
  word: (text, at, shell) => shell.word && { arg: shell.word.replace('T', text), is: 'says' },
  'word that runs its input': (text, at, shell) => shell.reads[0] && { arg: shell.reads[0], is: 'reads' },
  block: (text, at, shell) => shell.block && { arg: `-Command { ${text} }`, is: 'says' },
  'nothing readable, piped': () => ({ pipe: 'cat g' }), 'nothing readable, a here-string': () => ({ sign: '<<< "$z"' }), 'nothing readable, a file': () => ({ sign: '< g' }), 'an output': () => ({ sign: '> log' }),
};
// Where the text that is refused alone comes from, by shell: pieces as above, `arg` the words of the shell.
function* sources(shell) {
  const given = { ...PLACES, 'nothing readable': () => ({ before: "echo 'T' > a.md; ", pipe: 'cat g' }), 'saved value': () => ({ before: "v='T'; ", pipe: 'echo "$v"' }) };
  const inputs = ['document', 'here-string', 'pipe', 'file', 'copied input', 'nothing readable', 'saved value'];
  if (shell.word) { yield ['word', { arg: shell.word, is: 'text' }]; yield ['word, a saved value', { before: "v='T'; ", arg: shell.word.replace("'T'", '"$v"'), is: 'text' }]; }
  if (shell.block) yield ['block', { arg: '-Command { T }', is: 'text' }];
  for (const [how, is, args] of [['plain', 'input', shell.plain], ['a word that runs its input', 'reads', shell.reads], ['a block that runs its input', 'reads', shell.block || []]]) {
    for (const arg of args) for (const place of inputs) yield [`${place}, ${how}`, { ...given[place]('T', 9), arg, is: arg && is }];
  }
  if (shell.plain.length && shell.word) yield ['a file by its name', { before: "echo 'T' > f9; ", arg: 'f9', is: 'file' }];
  if (shell === POSIX) yield ['a document by its number', { ...PLACES['document on another number']('T', 9), arg: '/dev/fd/12', is: 'file' }];
}
// The pieces of a line in their order: each of `added` is [pieces, whether it stands in front of `source`].
const inOrder = (source, added) => [...added.filter(([, front]) => front).map(([one]) => one), source, ...added.filter(([, front]) => !front).map(([one]) => one)];
function line(start, program, source, added = []) {
  const order = inOrder(source, added); const all = (key, list = order) => list.map(one => one[key]).filter(Boolean); const at = order.indexOf(source);
  const piped = all('pipe'); const pipe = piped.length > 1 ? `{ ${piped.join('; ')}; } | ` : piped.length ? `${piped[0]} | ` : '';
  const words = [...all('sign', order.slice(0, at)), start, program, ...all('arg'), ...all('sign', order.slice(at))].filter(Boolean).join(' ');
  return [`${all('before').join('')}${pipe}${words}`, ...all('body')].join('\n');
}
// The only way out of the rule: a fact about the shell, by which it never runs the text there. Each was seen with a harmless text in place of T
// (`echo MARK`), which the lines beside it do not print. Where nobody knows, or two shells differ, there is no fact. Gives those of the four readers it
// holds for, as `r`.
function fact(program, source, added) {
  const shell = KINDS[program]; const order = inOrder(source, added); const words = order.filter(({ is }) => is);
  const at = words.findIndex(({ is }) => is !== 'input'); const first = words[at] || {}; const rest = words.slice(at + 1);
  // What bash on Windows makes of cmd's words here leaves cmd no script, so it runs its input in the three readers that may be bash.
  const never = program === 'cmd' && !['text', 'file'].includes(source.is) ? 'pppr' : 'rrrr';
  // A script word that reads nothing is the whole script, and what stands behind it is only given to it:
  //   echo 'echo MARK' | bash -c 'echo a' -s     echo 'echo MARK' | pwsh -Command 'echo a' -Command 'bash'
  // but a - in front of it in PowerShell, or a pipe behind it where the words are put together, has the input run all the same.
  const reads = shell === POWERSHELL && words.slice(0, at).some(({ arg }) => arg === '-') || shell !== POSIX && rest.some(({ arg }) => arg.includes('|'));
  if (first.is === 'says' && !reads) return never;
  // Where the words are put together, the next one is a file to the shell that the first one starts:
  //   echo 'echo MARK' | eval 'bash' 'bash'
  if (shell !== POSIX && shell !== POWERSHELL && first.is === 'reads' && !/[|$]/.test(first.arg) && rest.length) return never;
  // cmd runs no file by its name alone, and PowerShell none behind a script word:
  //   echo 'echo MARK' > f9.cmd; echo 'echo a' | cmd f9.cmd     echo 'echo MARK' > f9.ps1; pwsh -Command '$input | iex' f9.ps1
  if (source.is === 'file' && (program === 'cmd' || shell === POWERSHELL && first !== source)) return 'rrrr';
  // PowerShell has no such sign, and so runs nothing of its line: pwsh -File a.ps1, which holds <&3 bash -c 'echo MARK'
  const noSign = order.slice(0, order.indexOf(source)).some(({ sign = '' }) => sign.startsWith('<&'));
  // and bash has no iex: bash -c "echo 'echo MARK' | iex"
  return `${/^i/.test(program) ? 'r' : 'p'}pp${noSign ? 'r' : 'p'}`;
}
// Each cell: what it is made of, the line with the text alone, the line with the harmless ones beside it, and what a fact says of it. `most` is how many
// are added at once.
function* cells({ programs = Object.keys(KINDS), starts = STARTS, most = 2 } = {}) {
  const setsOf = shell => {
    const one = Object.keys(ADDED).filter(name => ADDED[name]('echo a', 0, shell)).flatMap(name => [[name, true], [name, false]]);
    return [...one.map(each => [each]), ...(most > 1 ? one.flatMap((first, at) => one.slice(at).map(second => [first, second])) : [])];
  };
  for (const program of programs) for (const start of starts) for (const [source, pieces] of sources(KINDS[program])) {
    const alone = line(start, program, pieces);
    for (const added of setsOf(KINDS[program])) {
      const beside = added.map(([name, front], at) => [ADDED[name]('echo a', at, KINDS[program]), front]);
      yield { program, start, source, added, alone, beside: line(start, program, pieces, beside), never: fact(program, pieces, beside) };
    }
  }
}
module.exports = { ADDED, KINDS, STARTS, cells };
