'use strict';

// A stand-in for `gh` and the GitHub behind it, so a test runs the real calls of programme-side-calls.cjs GhThread, each a
// real program start, without GitHub or a sign-in: this file, preloaded into the Node.js program started in `gh`'s place,
// passes `gh api` on to a server (in a thread of its own, since the code under test waits in place) and prints the answer
// as `gh api -i` does.
//
// The server answers by the first word of the path and keeps a log of every request that reached it:
//   ok/<any>          200 { path }
//   status/<n>        that status with { message }
//   slow/<any>        200 { path } after a moment (SLOW_MS), so that several are open at once
//   stuck/<any>       200 { path } after a minute
//   cut/<any>         takes the request, then closes the connection without an answer
//   words             200 with text that is no JSON
//   large             200 { text } with three million letters
//   signed-out        `gh` says it is not signed in, and nothing reaches the server
// With `board`, it is GitHub for one drawn programme board instead (programme-paint-board.cjs), each answer after
// `board.wait` milliseconds (a number, or one per kind of call: see `waitOf`).

const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const KIND = 'gh-standin';
const SLOW_MS = 300;
const JSON_TYPE = { 'Content-Type': 'application/json' };

if (isMainThread && process.env.GH_STANDIN && path.basename(process.argv[1] || '') === 'api') {
  const [, , , , method, endpoint, ...rest] = process.argv;
  if (endpoint === 'signed-out') { process.stderr.write('To get started with GitHub CLI, please run:  gh auth login\n'); process.exit(4); }
  const request = http.request(new URL(endpoint, process.env.GH_STANDIN), { method }, response => {
    const chunks = [];
    response.on('data', chunk => chunks.push(chunk));
    response.on('end', () => {
      process.exitCode = response.statusCode < 400 ? 0 : 1;
      const headers = Object.entries(response.headers).map(([name, value]) => `${name}: ${value}`).join('\r\n');
      process.stdout.write(Buffer.concat([Buffer.from(`HTTP/2.0 ${response.statusCode}\r\n${headers}\r\n\r\n`), ...chunks]));
    });
  });
  request.on('error', error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
  if (rest.includes('--input')) process.stdin.pipe(request); else request.end();
  // The path is no script: the program ends here, with the request's answer.
  require('node:module')._load = () => {};
}

function told(request, response) {
  const [, word, value] = request.url.split(/[/?]/);
  const say = (status, json) => { response.writeHead(status, JSON_TYPE); response.end(typeof json === 'string' ? json : JSON.stringify(json)); };
  const answer = { path: request.url };
  if (word === 'status') say(Number(value), { message: `status ${value}` });
  else if (word === 'slow') setTimeout(() => say(200, answer), SLOW_MS);
  else if (word === 'stuck') setTimeout(() => say(200, answer), 60 * 1000);
  else if (word === 'cut') request.socket.destroy();
  else if (word === 'words') say(200, 'Bad gateway, in words');
  else if (word === 'large') say(200, { text: 'x'.repeat(3e6) });
  else say(200, answer);
}

// How long GitHub takes over one call of a board: { read, parent, joined, board, write } in milliseconds, or one number for all.
function waitOf(wait, method, url, body) {
  if (typeof wait === 'number') return wait;
  if (method === 'PUT' || method === 'PATCH') return wait.write;
  const query = String(body?.query || '');
  if (query.includes('stateSnapshot')) return wait.board;
  if (query.startsWith('query joinedReads')) return wait.joined;
  return /\/parent-\d+\.json/.test(url) ? wait.parent : wait.read;
}

if (!isMainThread && workerData?.kind === KIND) {
  const { board, port } = workerData;
  const boards = board && require('./programme-paint-board.cjs');
  const github = boards?.fixture(board).github;
  // The end of the test: the board's own temporary folders go with it.
  parentPort.once('message', () => { boards?.removeTemps(); process.exit(); });
  const log = [];
  let open = 0; let most = 0;
  const server = http.createServer((request, response) => {
    if (request.url === '/log') { response.writeHead(200, JSON_TYPE); response.end(JSON.stringify({ calls: log, most })); return; }
    open += 1; most = Math.max(most, open);
    response.on('close', () => { open -= 1; });
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      log.push(`${request.method} ${request.url}`);
      if (!github) { told(request, response); return; }
      const input = body ? JSON.parse(body) : undefined;
      const { status, json } = github.request(request.method, request.url.slice(1), input);
      setTimeout(() => { response.writeHead(status, JSON_TYPE); response.end(JSON.stringify(json)); }, waitOf(board.wait || 0, request.method, request.url, input));
    });
  });
  server.listen(0, '127.0.0.1', () => { port[0] = server.address().port; Atomics.notify(port, 0); });
}

// { gh, log() }: the program to start in `gh`'s place until the test ends, and { calls, most }: the requests the server
// got and the most it had open at once.
function ghStandin(t, { board = null } = {}) {
  const port = new Int32Array(new SharedArrayBuffer(4));
  const server = new Worker(__filename, { workerData: { kind: KIND, port, board } });
  server.unref();
  Atomics.wait(port, 0, 0, 60 * 1000);
  const api = `http://127.0.0.1:${port[0]}/`;
  const before = { GH_STANDIN: process.env.GH_STANDIN, NODE_OPTIONS: process.env.NODE_OPTIONS };
  process.env.GH_STANDIN = api;
  process.env.NODE_OPTIONS = `${before.NODE_OPTIONS || ''} --require "${__filename.replaceAll('\\', '/')}"`.trim();
  t.after(async () => {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    server.ref();
    server.postMessage('end');
    await once(server, 'exit');
  });
  return { gh: process.execPath, log: async () => (await fetch(`${api}log`)).json() };
}

module.exports = Object.freeze({ ghStandin });
