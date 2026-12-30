'use strict';

// How long the reader of places that nobody can know (toolkit-unknown-places.cjs, toolkit-line-order.cjs) takes to read a long
// line. A check that outlasts its hook lets the line through, so no shape may take more than in step with its length. What it
// answers is in toolkit-unknown-places-breaks.test.cjs. No line is run.

const assert = require('node:assert/strict');
const { execFile, spawnSync } = require('node:child_process');
const test = require('node:test');
const { promisify } = require('node:util');

const { computer } = require('./support/toolkit-folder-computer.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const many = (length, item) => Array.from({ length }, (_, at) => item(at)).join(' ');

// Red before (PR 2447): each took 16 times as long for four times the text, or more, so 154,000 characters outlasted the hook.
// By what read the line again and again: [front, what is repeated, back, the size to start at, where a smaller one hides it].
const LONG = {
  'the folder a copying command stands in': [['echo ', '$(pwd) ', ''], ['echo ', '`', '']],
  'the blocks around a command': [['', '$(', ''], ['', '( a; ', '']],
  'the script a command stands in': [["echo a ; sh -c '", '$9', "'"], ['', 'bash -c a;', '']],
  'where a list ends': [['', 'a=(', ''], ['', 'read a <<< (', '']],
  'whether the line has functions': [['H=([a]=b); cat ', 'abcdefghijklmnopqrstuvwxyz; ', ' ${H[a]}', 1 << 14]],
  'the front of a list': [['H=([a]=b); cat ', 'a[', ' ${H[a]}']],
  'output beside a value': [['H=([a]=b); cat "', ')', ' $x" ${H[a]}']],
  'a value that is changed': [['H=([a]=b); cat "', '${a[', '" ${H[a]}']],
  'the words that a value gives to a command': [['P="', 'a ', '"; $P'], ['P="cd a"; ', '$P; ', ''], ['P="cd a"; ', '$P && ', 'ls'], ['P="a', ' ', '"; $P']],
  // Red before (#2366 row 69): the rest of the line was read for a `]` from each `S[`, whether one stood there or not.
  'a name with a key that never ends': [['S=sub; cd $S; echo ', 'S[', ''], ['S=sub; cd $S; echo ', 'S[', ']']],
  // Red before (#2366 row 68): the same for a `]` or a `}` behind each list item or cut value, and at each name of a path all in front of it
  // were copied.
  'a list item or a cut value that never ends': [['export ', 'a[', ''], ['export ', 'a[', ']'], ['', 'a=${a%', ''], ['', 'a=${a[', ']x}'], ['', 'a=${a[', '}]%']],
  'the names of a path on its way to a link': [['ls /v', '/a', ''], ['a="', '/$(', '"']],
  // Red before (#2366 row 67), the first on Node 22 only: the text was read back at every character for the front of an item. And
  // on any Node: all earlier values of a name were copied for each new one, which shows from 32,768 characters on, and the rest
  // of the line was read for each name that is counted up.
  'a value in braces that never ends': [['H=([a]=b); cat "', '${', '" ${H[a]}'], ['echo "', '${a ', '"']],
  'a name that is set again': [['', 'a=b; ', '', 1 << 15], ['', 'a=(', '', 1 << 15], ['', 'for a in b; ', '', 1 << 15]],
  'a name that is counted up': [['a=../..; cd $a; echo ', '++a ', '', 1 << 15]],
  'values beside a keyed list': [['H=([a]=b); echo ', '"$n/$m" ', '; cat ${H[a]}'], ['H=([a]=b); echo ', '$x"', '; cat ${H[a]}'], ['H=([a]=b); echo ', '$x\\', '; cat ${H[a]}'], ['H=([a]=b); ', 'x=1; ', 'cat "$x/$y" ${H[a]}']],
  'the parts of a word between its spaces': [['H=([a]=b); echo "', 'a ', '${H[a]}"'], ['H=([a]=b); echo "', ' ', '${H[a]} ${H[a]}"'], ['H=([a]=b); echo "', 'a ${H[a]} ', '"']],
  'an input that a loop or a shell reads': [['', 'read S; ', "x <<< 'a'"], ['read S', " <<< 'a'", ''], ['read S <', ' ', '<'], ['', '. ./x; ', "x <<< 'a'"], ['', "sh <<< 'ls'; ", '']],
  // Red before (PR 2453), 13 times for four times the text, and at 60,000 characters the hook ran out of memory: each input was listed
  // anew for each `read` and each name. Two things grow here: the first is repeated, then what stands last, half of the line each.
  'many reads together with many inputs': [['{ read ', 'S ', '; ls', 8192, ' <<<a', '; }'], ['', 'read S; ', 'ls', 8192, "} <<< 'a'; "], ['', "exec <<< 'a'; read S; ", ''], ['{ ', 'read S; ', '; ls', 8192, ' <<<a', '}']],
  'many names, shells or values together with many commands': [['{ read ', 'S ', "} <<< 'x*'", 8192, 'ls; ', '; '], ['{ ', 'sh; ', '', 8192, " <<< 'ls'", '}'], ['H=([a]=b); P=ls; P=cat; ', '$P x; ', 'cat ${H[a]}'], ['H=([a]=b); n=S; ', 'read $n; ', 'echo "$x/$y"; cat ${H[a]}']],
  // Red before (PR 2453), 11 times for four times the text: each name was looked for in every word of every command that sets one.
  // A `#` stands for the number of the piece, so each name is another one.
  'many different names beside one long command': [['H=([a]=b); printf %s ', '$a# ', '; cat ${H[a]}'], ['H=([a]=b); echo ', '$a# ', '; cat ${H[a]}', 8192, '$b ', '; printf %s '], ['H=([a]=b); echo ', '$a# ', '; cat ${H[a]}', 8192, '$b ', '; printf -v S %s '], ['H=([a]=b); echo ', '$a# ', '; cat ${H[a]}', 8192, 'compgen ', '; echo '], ['H=([a]=b); echo ', '$a# ', '; cat ${H[a]}', 8192, 'export Z=1; ', '; ']],
  'what printf and set give': [["printf -v S '", '%', "'; cat $S"], ["printf -v S '%", '1', "'; cat $S"], ["printf -v S '", '\\u0', "'; cat $S"], ["printf -v S '\\", '0', "'; cat $S"], ['set -- ', "'", '; cat $1'], ['set -- ', "$'", '; cat $1'], ['', 'set -- a; ', 'cat $1']],
  'the braces and options of a copy': [['cp -a ', '{a', ', .'], ['cp -a {', 'a.', '} .'], ['cp -', 'b', ' x .']],
  'the braces of a path': [['cat {', ',', '']],
  'the folders of a path': [['H=([a]=b); cat ', '/a', ' ${H[a]}'], ['H=([a]=', 'a/', 'b); cat ${H[a]}'], ['cp -r sub/. .; cat ', 'a/', 'x']],
};

// A value of a thousand words that a thousand commands read is more than is followed, not a check that never ends.
test('a long value that gives many commands their words is refused in time', t => {
  const c = computer(t);
  const began = performance.now();
  // Fewer commands than are followed, so only the limit on a value's words stops it.
  assert.ok(c.run(['', 'bash', 'work', `P="${'a/b '.repeat(2000)}"; ${'$P; '.repeat(1900)}`]).includes('more loops, commands or moved names than Toolkit follows'));
  assert.ok(performance.now() - began < 20000);
  // One that only goes on to other names gives no command its words.
  assert.equal(c.run(['', 'bash', 'work', `P="${'a/b '.repeat(2000)}"; A=$P; B=$P; C=$P; ls`]), '');
});

const longLine = ([front, piece, back, , second = '', middle = ''], size) => { const half = size / (second ? 2 : 1); return front + Array.from({ length: Math.floor(half / piece.length) }, (_, at) => piece.replace('#', at)).join('') + middle + (second && second.repeat(Math.floor(half / second.length))) + back; };
// Asks for the time of every line of LONG in a Node with these options. Three processes share the lines, since one took a minute.
async function timesOfLong(t, options) {
  const lines = Object.entries(LONG).flatMap(([what, rows]) => rows.map(row => ({ what, row })));
  const asks = share => `const hostile = require(${JSON.stringify(require.resolve('./support/hostile-inputs.cjs'))}), { computer } = require(${JSON.stringify(require.resolve('./support/toolkit-folder-computer.cjs'))});
    const after = [], c = computer({ after: one => after.push(one) }), longLine = ${longLine};
    const reads = ${JSON.stringify(share)}.map(({ what, row }) => ({ what, row, ...hostile.timing(text => c.run(['', 'bash', 'work', text]), size => longLine(row, size), { startSize: row[3] ?? 8192, maxSize: 1 << 17 }) }));
    for (const one of after.reverse()) one();
    console.log(JSON.stringify(reads.map(({ ok, what, row: [front, piece, , , second = ''], message }) => ({ ok, message: \`\${what}: \${JSON.stringify(front + piece + second)}: \${message}\` }))));`;
  const reads = (await Promise.all([0, 1, 2].map(async third => {
    const ran = await promisify(execFile)(process.execPath, [...options, '-e', asks(lines.filter((line, at) => at % 3 === third))], { encoding: 'utf8', windowsHide: true, timeout: 240000 }).catch(error => ({ stderr: error.message }));
    return JSON.parse(ran.stdout || JSON.stringify([{ ok: false, message: ran.stderr }]));
  }))).flat();
  for (const { message } of reads) t.diagnostic(message);
  assert.deepEqual(reads.filter(({ ok }) => !ok).map(({ message }) => message), []);
  assert.equal(reads.length, lines.length);
}
test('a long line is read in step with its length', t => timesOfLong(t, []));

// Red before on any Node (#2366 row 67), 13 times for four times the text: Node 24 looks for the ] of an expression first and hides
// that the text in front of it is read again at every character. Without that shortcut each Node shows it.
test('a long line is read in step with its length where Node takes no shortcut in its expressions', t => timesOfLong(t, ['--no-regexp-optimization']));

// Red before (#2366 row 83): what one command reads was read anew for each of the 484 ways that two loops fill it. These are counts of plain
// passes over the line, some 14,000, 1,700, 310 and 10,000 before, and 2,100, 260, 85 and 500 since. A value took 2,500 where each way judged
// it anew, and takes 250; the name that is counted took 530, and takes 95.
test('a long command in two loops takes few passes over the line for each way', t => {
  const c = computer(t);
  const inLoops = (front, body, back = '') => `${front}for a in ${many(22, at => `a${at}`)}; do for b in ${many(22, at => `b${at}`)}; do ${body}; done; done${back}`;
  for (const [what, line, maxPasses] of [
    ['equal words that name files', inLoops('', `cat ${'$a/$b '.repeat(1365)}`), 5000],
    ['equal words that are printed', inLoops('', `echo ${`${'$a$b'.repeat(40)} `.repeat(50)}`), 700],
    ['the names that a command reads', inLoops("W='x*'; ", `cat $a/$b ${"''".repeat(1 << 15)}`), 140],
    ['a value with many signs that hold no wildcard', inLoops('', `export S="$a$b ${'$?'.repeat(1 << 13)}"`, '; cat $S'), 1100],
    // Some 200 to 300. PR 2464 took it from some 500 to 700 to 850 (row 89).
    ['a value of many words', inLoops('', `export S="$a$b ${'w '.repeat(1 << 14)}"`, '; cat $S'), 500],
    ['a name that is counted', inLoops('S=sub; ', `echo $a$b ${'S['.repeat(1 << 13)}]`, '; cd $S'), 240],
    ['the inputs of a block', inLoops('', `{ read S; } <<<$a$b ${'<<<a '.repeat(1500)}`, '; cat $S/x'), 850],
  ]) {
    const read = hostile.pace(text => c.run(['', 'bash', 'work', text]), line, { maxPasses });
    assert.ok(read.ok, `${what}: ${read.message}`);
    t.diagnostic(`${what}: ${read.message}`);
  }
});

// Red before (#2366 row 79): the values were joined whatever their length, so some hundred characters filled the memory, and the hook
// ended with no answer. Now the length is counted before anything is joined. By each way that a line makes a value longer:
// one name again and again, a chain of names, `export`, a sign that adds, braces, a keyed list, `printf -v`, a loop and one word.
const doubled = (links, behind) => `A0=a; ${many(links, at => `A${at + 1}=$A${at}$A${at};`)} ${behind}`;
const LONGER = {
  'one name of four reads': `a=aaaaaaaa; ${'a=$a$a$a$a; '.repeat(12)}cat /proc/self/cwd/x`,
  'one name, and nothing else behind it': `a=aaaaaaaa; ${'a=$a$a$a$a; '.repeat(12)}ls`,
  'one name of five reads': `a=aaaaaaaa; ${'a=$a$a$a$a$a; '.repeat(10)}cat /proc/self/cwd/x`,
  'a chain of names': doubled(29, 'read S$A29; ls'),
  'a chain of 200 names': doubled(200, 'ls'),
  'the first link past the limit': doubled(21, 'ls'),
  export: `export A=aaaaaaaa; ${'export A=$A$A$A$A; '.repeat(12)}ls`,
  'a sign that adds': `a=aaaaaaaa; ${'a+=$a$a$a$a; '.repeat(12)}ls`,
  braces: `a=aaaaaaaa; ${'a=${a}${a}${a}${a}; '.repeat(12)}ls`,
  'an item of a list': doubled(18, 'H=([k]="$A18$A18$A18$A18$A18"); cat ${H[k]}'),
  // Without the count: 1.3 seconds and 600 MB, and some reads more end the process.
  'many reads of an item of a list': doubled(18, `H=([k]="$A18"); cat ${'x${H[k]}'.repeat(9)}`),
  'printf -v': doubled(29, 'printf -v S %s "$A29"; cat $S'),
  'a loop around it': doubled(29, 'for i in 1 2; do cd sub; ls $A29; done'),
  'the list of a loop': doubled(29, 'for i in $A29; do ls $i; done'),
  'many reads in one value': `a=${'x'.repeat(30000)}; b=${'$a'.repeat(30000)}; ls`,
};
test('red-first (#2366 row 79): a value that grows past the longest line is refused before it is joined, in under a second', t => {
  const c = computer(t);
  for (const tool of ['bash', 'codex']) for (const [what, line] of Object.entries(LONGER)) {
    // The best of three, so that a computer busy with something else for a moment does not count.
    const times = [1, 2, 3].map(() => { const began = performance.now(); assert.match(c.run(['', tool, 'work', line]), /This line is too long for Toolkit to follow once its values are put in/, `${what}, ${tool}`); return performance.now() - began; });
    assert.ok(Math.min(...times) < 1000, `${what}, ${tool}: ${times.map(Math.round)} ms`);
    t.diagnostic(`${what}, ${tool}: ${Math.round(Math.min(...times))} ms`);
  }
  // The reader of spelled moves counts on its own: without that, this took it 15 seconds and 1 GB.
  const loop = `S={work}; cd "$S/sub"; for i in ${'x'.repeat(4500)}; do cat ${'$i'.repeat(2400)}; done`;
  const times = [1, 2, 3].map(() => { const began = performance.now(); assert.notEqual(c.run(['', 'bash', 'work', loop]), ''); return performance.now() - began; });
  assert.ok(Math.min(...times) < 1000, `a loop word read often: ${times.map(Math.round)} ms`);
  // Below the limit a line is answered as before: this value has 524,288 characters.
  assert.equal(c.run(['', 'bash', 'work', doubled(19, 'ls')]), '');
  assert.match(c.run(['', 'bash', 'work', doubled(19, 'cat /proc/self/cwd/x')]), /goes through a system path/);
});

// The place of a closing sign, and that nothing stands behind it, are kept for all starts in front of it (#2366 rows 68 and 69). These are
// some 45, 20 and 20 plain passes, and 1,100, 190 and 200 where one of them is looked up anew.
test('a closing sign that many starts share, or that is not there, is looked up once', t => {
  const c = computer(t);
  for (const [what, line, maxPasses] of [
    ['one with spaces behind it', `S=sub; cd $S; echo ${'S['.repeat(1 << 14)}]${' '.repeat(1 << 15)}`, 240],
    ['one at the end', `export ${'a['.repeat(1 << 18)}]`, 80],
    ['none', `export ${'a['.repeat(1 << 18)}`, 80],
  ]) {
    const read = hostile.pace(text => c.run(['', 'bash', 'work', text]), line, { maxPasses });
    assert.ok(read.ok, `${what}: ${read.message}`);
    t.diagnostic(`${what}: ${read.message}`);
  }
});

// Red before (PR 2453): the value was followed once for each time that it is named, so every link of such a chain made the check twice as
// long, and one of 24 links, some 400 characters, outlasted the hook.
test('values that each name the one before twice are read in step with their number', t => {
  const c = computer(t);
  for (const [list, uses] of [['H=([a]=b); ', 'read S$A; echo "$x/$y"; cat ${H[a]}'], ['H=([a]=b); ', '$A x; echo "$x/$y"; cat ${H[a]}'], ['', 'read S$A; cat $S/x']]) {
    const read = hostile.timing(text => c.run(['', 'bash', 'work', text]), links => `${list}A0=; ${Array.from({ length: links }, (_, at) => `A${at + 1}=$A${at}$A${at}; `).join('')}${uses.replace('$A', () => `$A${links}`)}`, { startSize: 6, maxSize: 24, minMs: 200 });
    assert.ok(read.ok, `${list}${uses}: ${read.message}`);
  }
});

// Red before on any Node (#2366 row 67): some 80 to 90 plain passes over the text, and 10 to 13 since, as 200 characters are no longer
// read again for each `${` with no end. That took time in step with the length. Node may run an expression compiled or interpreted,
// so the slower of the two is asked for here.
test('a value in braces that never ends costs few passes over the text where Node interprets its expressions', () => {
  const asks = `const hostile = require(${JSON.stringify(require.resolve('./support/hostile-inputs.cjs'))}), { mayHoldUnreadLanding } = require(${JSON.stringify(require.resolve('../scripts/toolkit-landing-reader.cjs'))});
    console.log(JSON.stringify(hostile.pace(text => mayHoldUnreadLanding(text), 'cat "' + '\${'.repeat(1 << 16) + '" \${H[a]}', { maxPasses: 30 })));`;
  const ran = spawnSync(process.execPath, ['--regexp-interpret-all', '-e', asks], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const read = JSON.parse(ran.stdout || JSON.stringify({ ok: false, message: ran.error?.message || ran.stderr }));
  assert.ok(read.ok, read.message);
});

// Red before (PR 2447): the `^` of `[^a]` could be read in two ways, so each made the read twice as long: 40 of them, not 200
// characters, outlasted the hook, and Codex then ran the line.
test('a pattern of sed or awk is read in step with its length, whatever stands in its brackets', t => {
  const c = computer(t);
  for (const [front, back] of [["sed -n '/..", "/w x' f"], ["sed -n '/a/,/..", "/{p;w x' f"], ["awk '/..", "/ {print > x}' f"], ["awk '/a/ && !/..", "/ || x' f"]]) {
    for (const piece of ['[^a]', '[^^]', '[[:a:]]', '\\/']) {
      const read = sizes => { const { ok, message } = hostile.timing(text => c.run(['', 'bash', 'work', text]), pieces => front + piece.repeat(pieces) + back, sizes); assert.ok(ok, `${front + piece}: ${message}`); };
      read({ startSize: 6, maxSize: 24, minMs: 200 });
      // A long one too, once a few are known to be quick.
      if (piece === '[^a]') read({ startSize: 2048, maxSize: 1 << 13 });
    }
  }
});

// Red before (PR 2447): `$abcd` could end after each of its letters, so every such name in the quotes of one item made the read
// four times as long: 20 of them, some hundred characters, took hours.
test('a list item that reads many names is read in step with their number', t => {
  const c = computer(t);
  const read = hostile.timing(text => c.run(['', 'bash', 'work', text]), names => `H=([k]="${'$abcd'.repeat(names)}"*); cat \${H[k]}`, { startSize: 3, maxSize: 12, minMs: 200 });
  assert.ok(read.ok, read.message);
});
