'use strict';

// Makes shell lines, by a seed, out of the pieces that toolkit-folder-screen.cjs may let go: programs, paths near Toolkit's folder,
// quotes, wildcards, steps up, links, plain moves and the signs between commands, with now and then a piece that it must hold.
// The same seed makes the same lines. `{work}` and its kin are the folders of toolkit-folder-computer.cjs. Nothing is run.

const PROGRAMS = ['cat', 'ls', 'ls -a', 'ls -R', 'ls -L', 'head -1', 'grep -r a', 'grep -R a', 'rg -L a', 'git -C', 'git diff --no-index a', 'node', 'node --check', 'python', 'npm --prefix', 'rm -r', 'sed -n 1p', 'tail -f', 'du -L', 'touch', 'mkdir -p', 'curl -K', 'echo', 'wc -l', 'diff a', 'Get-Content', 'Get-ChildItem -Path'];
const OTHERS = ['find', 'cp -r a', 'mv a', 'ln -s', 'bash', 'sh -c', 'env', 'xargs cat', 'source', '.', 'eval', 'pushd', 'popd', 'chdir', 'time cat', 'command cd', 'X=1 cat', 'tar -C', 'S=.ai*; cat', 'S=c; cat', 'read S; cat'];
const BASES = ['', '', './', '~/', '$HOME/', '${HOME}/', '{work}/', '{home}/', '{toolkit}/', '{checkout}/', '/', '/usr/', '/tmp/', 'C:/', '//', '~', '~-/', '~x/', '--file=', '-C', '-f', '-d@', 'a:', '@'];
const PARTS = ['uplink', 'inlink', 'sub', 'sub/inlink', 'to link', 'clean/again', 'sub/away', '.ai-agent-toolkit', '.ai-agent-toolkit.', '.ai-agent-toolkit ', 'env', 'user-state', 'x', 'a.md', '.', '..', '...', '.. ', '*', '?', '.*', '.?', '.ai*', 'u*', 'in?', '*.md', '[u]*', '{u,x}*', 'proc', 'proc/self/cwd', 'dev', 'dev/fd/3', 'dev/null', 'dev/stdin', 'main..HEAD', '$S', '${S}', 'pro$S', '{d,p}ev', '$(ls)', 'x; cd sub', 'a | sh', '`ls`', '{sub,x}'];
const WORDS = ['cd', "'cd'", 'cd sub', 'pushd', 'sl', 'popd', 'HOME', 'HOME=/x', 'CDPATH=x', 'alias a=b', 'eval', 'source x', 'X=1', 'x;', "'x;'", 'bash', 'sh', '/bin/zsh', 'cmd.exe', 'pwsh', 'iex', 'trap', 'x/cd', 'for', 'do', 'function', 'time', '-exec', 'wsl', 'env', 'xargs', 'sudo'];
const BETWEEN = [' && ', '; ', ';', ' | ', '|', ' || ', '\n', '\r\n', ' & ', '\r', ' # ', ' |& '];
const REDIRECTS = ['', '', '', '', ' > ', ' < ', ' 2>', ' >> ', ' 2>&1 ', ' <<< ', ' &> '];

function makerOf(seed) {
  let state = seed >>> 0;
  const random = () => { state = (state + 0x9E3779B9) >>> 0; let mixed = state; mixed = Math.imul(mixed ^ (mixed >>> 16), 0x21F0AAAD); mixed = Math.imul(mixed ^ (mixed >>> 15), 0x735A2D97); return ((mixed ^ (mixed >>> 15)) >>> 0) / 2 ** 32; };
  const pick = list => list[Math.floor(random() * list.length)];
  const quoted = text => {
    const at = Math.floor(random() * (text.length + 1));
    return pick([() => text, () => text, () => text, () => `"${text}"`, () => `'${text}'`, () => `${text.slice(0, at)}"${text.slice(at)}"`, () => `'${text.slice(0, at)}'${text.slice(at)}`, () => `${text.slice(0, at)}""${text.slice(at)}`, () => `${text.slice(0, at)}\\${text.slice(at)}`, () => `${text.slice(0, at)}^${text.slice(at)}`])();
  };
  const path = () => pick(BASES) + Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(PARTS)).join(pick(['/', '/', '/', '\\', '//']));
  const move = () => `${pick(['cd', 'cd', 'cd', 'Set-Location', 'CD', '"cd"'])} ${quoted(random() < 0.5 ? pick(['{work}/sub', '{work}', '{work}/clean', '/usr', '/tmp', '{work}/uplink', '{home}', '/', '{work}/sub/']) : path())}`;
  const sends = share => (random() < share ? ` ${pick(['>', '> ', '2>', '<', '>> '])}${quoted(pick([pick(PROGRAMS), path(), '{work}/sub', '/usr']))} ` : '');
  const command = () => sends(0.05) + (random() < 0.25 ? `${random() < 0.05 ? 'cd' : move()}${sends(0.1)}` : `${random() < 0.88 ? pick(PROGRAMS) : pick(OTHERS)} ${Array.from({ length: 1 + Math.floor(random() * 2) }, () => quoted(path())).join(' ')}${random() < 0.15 ? ` ${pick(WORDS)} ${pick(WORDS)}` : ''}${pick(REDIRECTS)}${random() < 0.15 ? quoted(path()) : ''}`);
  return { pick, line: () => Array.from({ length: 1 + Math.floor(random() * 3) }, command).reduce((line, next) => line + pick(random() < 0.85 ? BETWEEN.slice(0, 7) : BETWEEN) + next) };
}

module.exports = { makerOf };
