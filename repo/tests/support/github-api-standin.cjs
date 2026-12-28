'use strict';

// Stand-ins for what the calls of programme-side-calls.cjs GitHubThread reach, so a test runs the real thread and real
// connections without GitHub: `gh auth token` (this file, preloaded into the Node.js program started in `gh`'s place) and
// GitHub's API (a server in a thread of its own, since the code under test waits in place). No real sign-in is read.
//
// The server answers by the first word of the path and keeps a log of every request that reached it:
//   ok/<any>          200 { path, method, body, signedIn }
//   status/<n>        that status with { message }
//   slow/<ms>/<any>   200 after that time
//   cut/<any>         takes the request, then closes the connection without an answer
//   half/<any>        sends half an answer, then closes the connection
//   words             200 with text that is no JSON
//   large/<n>         200 { text } with n letters, packed
//   away              302 to another address
// With `board`, it is GitHub for one drawn programme board instead (programme-paint-board.cjs), each answer after
// `board.wait` milliseconds (a number, or one per kind of call: see `waitOf`).

const path = require('node:path');
const { Worker, isMainThread, workerData } = require('node:worker_threads');

const TOKEN = 'stand-in-sign-in-0000000000';
const KIND = 'github-api-standin';

if (isMainThread && path.basename(process.argv[1] || '') === 'auth' && process.env.STANDIN_SIGN_IN) {
  const said = process.env.STANDIN_SIGN_IN;
  if (said === 'none') { process.stderr.write('no oauth token found for github.com\n'); process.exit(1); }
  process.stdout.write(said === 'words' ? 'Run gh auth login first\n' : `${TOKEN}\n`);
  process.exit(0);
}

function answer(server, log, request, response) {
  const chunks = [];
  request.on('data', chunk => chunks.push(chunk));
  request.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    const [, word, value] = request.url.split(/[/?]/);
    if (word === 'log') { response.end(JSON.stringify(log)); return; }
    log.push(`${request.method} ${request.url}`);
    const say = (status, json, headers = {}) => { response.writeHead(status, { 'Content-Type': 'application/json', 'X-RateLimit-Remaining': '4999', ...headers }); response.end(typeof json === 'string' ? json : JSON.stringify(json)); };
    const told = { path: request.url, method: request.method, body: body ? JSON.parse(body) : null, signedIn: request.headers.authorization === `token ${TOKEN}` };
    if (word === 'status') say(Number(value), { message: `status ${value}` });
    else if (word === 'slow') setTimeout(() => say(200, told), Number(value));
    else if (word === 'cut') request.socket.destroy();
    else if (word === 'half') { response.writeHead(200, { 'Content-Length': 1000 }); response.write('{"half":'); setTimeout(() => request.socket.destroy(), 50); }
    else if (word === 'words') say(200, 'Bad gateway, in words');
    else if (word === 'large') { response.writeHead(200, { 'Content-Encoding': 'gzip' }); response.end(require('node:zlib').gzipSync(JSON.stringify({ text: 'x'.repeat(Number(value)) }))); }
    else if (word === 'away') say(302, '', { Location: '/ok/elsewhere' });
    else say(200, told);
  });
}

// How long GitHub takes over one call of a board: { read, parent, board, write } in milliseconds, or one number for all.
function waitOf(wait, method, url, body) {
  if (typeof wait === 'number') return wait;
  if (method === 'PUT' || method === 'PATCH') return wait.write;
  if (/\/parent-\d+\.json/.test(url)) return wait.parent;
  return /stateSnapshot/.test(String(body?.query || '')) ? wait.board : wait.read;
}

function boardAnswer(board, log, { github }) {
  return (request, response) => {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const body = text ? JSON.parse(text) : undefined;
      if (request.url === '/log') { response.end(JSON.stringify(log)); return; }
      log.push(`${request.method} ${request.url}`);
      const { status, json } = github.request(request.method, request.url.slice(1), body);
      setTimeout(() => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(json)); }, waitOf(board.wait || 0, request.method, request.url, body));
    });
  };
}

if (!isMainThread && workerData?.kind === KIND) {
  const log = [];
  const server = require('node:http').createServer(workerData.board ? boardAnswer(workerData.board, log, require('./programme-paint-board.cjs').fixture(workerData.board))
    : (request, response) => answer(server, log, request, response));
  server.listen(0, '127.0.0.1', () => {
    workerData.port[0] = server.address().port;
    Atomics.notify(workerData.port, 0);
  });
}

// { api, log() }: the server's address and the requests it got so far. `signIn` is what the stand-in for `gh auth token`
// says until the test ends: 'given', 'none' (not signed in) or 'words' (text that is no token).
function githubApi(t, { signIn = 'given', board = null } = {}) {
  const port = new Int32Array(new SharedArrayBuffer(4));
  const server = new Worker(__filename, { workerData: { kind: KIND, port, board } });
  server.unref();
  Atomics.wait(port, 0, 0, 60 * 1000);
  const before = { STANDIN_SIGN_IN: process.env.STANDIN_SIGN_IN, NODE_OPTIONS: process.env.NODE_OPTIONS };
  process.env.STANDIN_SIGN_IN = signIn;
  process.env.NODE_OPTIONS = `${before.NODE_OPTIONS || ''} --require "${__filename.replaceAll('\\', '/')}"`.trim();
  t.after(() => {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    return server.terminate();
  });
  const api = `http://127.0.0.1:${port[0]}/`;
  return { api, log: async () => (await fetch(`${api}log`)).json() };
}

module.exports = Object.freeze({ githubApi, GH: process.execPath });
