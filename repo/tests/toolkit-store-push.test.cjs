'use strict';

// What each failed fetch or push of the evidence store means (toolkit-store-push.cjs), and the time a store
// command may take. The first tables use Git's and GitHub's own
// words; BREAKS holds inputs made to be taken for something they are not. One test reads real Git's
// words, so a Git that words a lost race another way fails here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { StoreBudget, readFailure } = require('../scripts/toolkit-store-push.cjs');
const { PLANTED, git, commitIn, pushes, world, settled, done, stopped } = require('./support/toolkit-store-world.cjs');

const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);

const rejected = (why, err = '') => ({ out: `To https://github.com/owner/store.git\n!\tabc:refs/heads/main\t[remote rejected] (${why})\nDone\n`, err });
const local = why => ({ out: `To https://github.com/owner/store.git\n!\tabc:refs/heads/main\t[rejected] (${why})\nDone\n`, err: 'error: failed to push some refs to \'https://github.com/owner/store.git\'\n' });
const http = (code, said = '') => ({ err: `${said}fatal: unable to access 'https://github.com/owner/store.git/': The requested URL returned error: ${code}\n` });

const web = why => ({ err: `fatal: unable to access 'https://github.com/owner/store.git/': ${why}\n` });

test('each failure is a lost race, an unreachable store, a fault of the store\'s own, a refusal or unsure', () => {
  const rows = [
    [local('fetch first'), 'moved'],
    [local('non-fast-forward'), 'moved'],
    [rejected('incorrect old value provided'), 'moved'],
    [rejected('cannot lock ref \'refs/heads/main\': is at 1111111111111111111111111111111111111111 but expected 2222222222222222222222222222222222222222'), 'moved'],
    [{ timedOut: true }, 'unreachable'],
    [{ err: 'fatal: unable to access \'https://github.com/owner/store.git/\': Could not resolve host: github.com\n' }, 'unreachable'],
    [{ err: 'error: RPC failed; curl 56 Recv failure: Connection was reset\nfatal: the remote end hung up unexpectedly\n' }, 'unreachable'],
    [http(429), 'unreachable'], [http(503), 'unreachable'],
    [rejected('push declined due to repository rule violations'), 'refused'],
    [rejected('protected branch hook declined'), 'refused'],
    [rejected('pre-receive hook declined'), 'refused'],
    [http(401), 'refused'], [http(403), 'refused'], [http(404), 'refused'],
    [{ err: 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n' }, 'refused'],
    [{ err: 'Host key verification failed.\nfatal: Could not read from remote repository.\n' }, 'refused'],
    [rejected('failed to update ref'), 'faulty'],
    [rejected('Internal Server Error'), 'faulty'],
    [{ err: 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled\n' }, 'refused'],
    [{ err: 'git@github.com: Permission denied, please try again.\nfatal: Could not read from remote repository.\n' }, 'refused'],
    [{ err: 'fatal: unable to access \'https://github.com/owner/store.git/\': schannel: AcquireCredentialsHandle failed: SEC_E_NO_CREDENTIALS (0x8009030e)\n' }, 'refused'],
    [{ err: 'error: RPC failed; HTTP 401 curl 22 The requested URL returned error: 401\nfatal: the remote end hung up unexpectedly\n' }, 'refused'],
    [{ err: 'fatal: something new\n' }, 'unsure'],
    [{}, 'unsure'],
  ];
  for (const [failure, kind] of rows) assert.equal(readFailure(failure).kind, kind, JSON.stringify(failure));
  // Only an answer about the push itself proves it did not land.
  for (const [failure, kind] of rows) assert.equal(readFailure(failure).doubt, ['unreachable', 'faulty', 'unsure'].includes(kind), JSON.stringify(failure));
});

// Each place that lets a failure through as something, with inputs that meet its first look and must
// still be read as the right kind: plain, a second reason behind it, a second one beside it, a read
// that failed.
const NO_NAME = 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled\n';
const BREAKS = {
  'taken for a failed sign-in': [
    ['the sign-in helper could not reach the network', { err: `fatal: unable to connect: connection timed out\n${NO_NAME}` }, 'unreachable'],
    ['the sign-in helper had no memory to start', { err: `error: cannot spawn git-credential-manager: Not enough memory resources\n${NO_NAME}` }, 'strained'],
    ['a file on this computer that is locked', { err: 'error: unable to open .git/config: Permission denied\n' }, 'unsure'],
    ['the account is known and has no permission', { err: `remote: Permission to owner/store.git denied to someone.\nfatal: unable to access: The requested URL returned error: 403\n` }, 'refused'],
    ['the step ran out of time after the words', { err: NO_NAME, timedOut: true }, 'unreachable'],
    // The words of Git Credential Manager, of gh and of the shell that starts them.
    ...[
      'fatal: No such host is known. (github.com:443)', 'fatal: The remote name could not be resolved: \'github.com\'', 'fatal: An error occurred while sending the request.',
      'fatal: A connection attempt failed because the connected party did not properly respond after a period of time', 'fatal: A socket operation was attempted to an unreachable network. (github.com:443)',
      'fatal: The request was canceled due to the configured HttpClient.Timeout of 100 seconds elapsing.', 'fatal: A task was canceled.', 'fatal: The SSL connection could not be established, see inner exception.',
      'fatal: No connection could be made because the target machine actively refused it. (github.com:443)', 'fatal: An existing connection was forcibly closed by the remote host.',
      'fatal: Response status code does not indicate success: 503 (Service Unavailable).', 'error connecting to api.github.com\ndial tcp: lookup api.github.com: i/o timeout', 'dial tcp: lookup github.com: no such host',
      'net/http: TLS handshake timeout', 'Post "https://api.github.com/graphql": unexpected EOF', 'HTTP 502: Bad Gateway (https://api.github.com/)',
    ].map(line => [`the sign-in helper could not reach the network: ${line.slice(0, 60)}`, { err: `${line}\n${NO_NAME}` }, 'unreachable']),
    ...[
      'Failed to create CoreCLR, HRESULT: 0x8007000E', 'Out of memory.', 'System.OutOfMemoryException: Insufficient memory to continue the execution of the program.', 'error: git-credential-manager died of signal 15',
      'sh: fork: retry: Resource temporarily unavailable', '0 [main] sh 1234 dofork: child -1 - forked process 5678 died unexpectedly, retry 0, exit code 0xC0000142, errno 11',
    ].map(line => [`the sign-in helper had no room to run: ${line.slice(0, 60)}`, { err: `${line}\n${NO_NAME}` }, 'strained']),
  ],
  'taken for a lost race': [
    ['a rule that starts with the same words', rejected('non-fast-forward updates are blocked by rule 12'), 'refused'],
    ['a refusal behind a lost race', { out: `${local('fetch first').out}${rejected('push declined due to repository rule violations').out}` }, 'refused'],
    ['another branch in the way, not a moved one', rejected('cannot lock ref \'refs/heads/main\': \'refs/heads/main/x\' exists; cannot create \'refs/heads/main\''), 'refused'],
    ['a time-out after the words were printed', { ...local('fetch first'), timedOut: true }, 'unreachable'],
  ],
  'taken for a passing fault': [
    ['a policy, not an internal error', rejected('internal policy forbids this push'), 'refused'],
    ['a rule behind a passing fault', { out: `${rejected('failed to update ref').out}${rejected('protected branch hook declined').out}` }, 'refused'],
    ['a lost race beside a passing fault', { out: `${local('fetch first').out}${rejected('failed to update ref').out}` }, 'faulty'],
    ['no words at all', { out: '', err: '\n\n' }, 'unsure'],
    ['a branch of a clashing name, however it is worded', rejected('cannot lock ref \'refs/heads/main\': there is a branch in the way: \'refs/heads/main/x\' exists; cannot create \'refs/heads/main\''), 'refused'],
    ['a rule that speaks of a failure', rejected('failure to sign commits is not allowed'), 'refused'],
    ['a rule that speaks of an error', rejected('internal error reports may not be pushed here'), 'refused'],
    ['a rule that speaks of a lock', rejected('failed to lock down secrets: push blocked'), 'refused'],
  ],
  'a passing fault taken for a refusal': [
    ['GitHub\'s own bare failure', rejected('failure'), 'faulty'],
    ['GitHub could not write the branch', rejected('fatal error in commit_refs'), 'faulty'],
    ['a branch lock with no reason', rejected('cannot lock ref'), 'faulty'],
    ['a named branch lock with no reason', rejected('cannot lock ref \'refs/heads/main\''), 'faulty'],
    ['a lock another push holds', rejected('cannot lock ref \'refs/heads/main\': Unable to create \'/data/x.git/refs/heads/main.lock\': File exists.'), 'faulty'],
    ['a server too busy', rejected('server is busy'), 'faulty'],
    ['a server\'s own time limit', rejected('context deadline exceeded'), 'faulty'],
    ['an unpacking fault', rejected('object unpacking failed'), 'faulty'],
    ['a fault with a rule beside it', { out: `${rejected('failure').out}${rejected('push declined due to repository rule violations').out}` }, 'refused'],
  ],
  'a network fault taken for an unknown one': [
    ['a Windows handshake cut off', web('schannel: failed to receive handshake, SSL/TLS connection failed'), 'unreachable'],
    ['a Windows line closed early', web('schannel: server closed abruptly (missing close_notify)'), 'unreachable'],
    ['no answer at all', web('Empty reply from server'), 'unreachable'],
    ['a broken HTTP/2 line', web('Error in the HTTP2 framing layer'), 'unreachable'],
    ['an OpenSSL line closed early', web('OpenSSL SSL_read: error:0A000126:SSL routines::unexpected eof while reading, errno 0'), 'unreachable'],
    ['a GnuTLS line closed early', web('GnuTLS recv error (-110): The TLS connection was non-properly terminated.'), 'unreachable'],
    ['a line that is too slow', web('Operation too slow. Less than 1000 bytes/sec transferred the last 30 seconds'), 'unreachable'],
    ['a line cut in the middle of the answer', web('transfer closed with outstanding read data remaining'), 'unreachable'],
    ['a hang-up at the first word', { err: 'fatal: the remote end hung up upon initial contact\n' }, 'unreachable'],
    ['no route', { err: 'ssh: connect to host github.com port 22: No route to host\nfatal: Could not read from remote repository.\n' }, 'unreachable'],
    ['a push whose end the store never told', { out: 'To x\n!\tabc:refs/heads/main\t[remote failure] (remote failed to report status)\nDone\n', err: 'error: failed to push some refs to \'https://github.com/owner/store.git\'\n' }, 'unreachable'],
    ['a certificate that is not trusted, on Windows', web('schannel: SEC_E_UNTRUSTED_ROOT (0x80090325) - The certificate chain was issued by an authority that is not trusted.'), 'unsure'],
    ['a refused key before the line closes', { err: 'git@github.com: Permission denied (publickey).\nConnection closed by remote host\n' }, 'refused'],
  ],
  'a computer that is full taken for the network or a refusal': [
    ['no memory', { err: 'fatal: Out of memory, malloc failed (tried to allocate 1048576 bytes)\n' }, 'strained'],
    ['no room for one more program', { err: 'error: cannot spawn git-remote-https: Resource temporarily unavailable\n' }, 'strained'],
    ['no room to fork', { err: 'error: cannot fork() for git-remote-https: Resource temporarily unavailable\n' }, 'strained'],
    ['Git itself could not start', { err: 'error: Git could not be run (EAGAIN)\n' }, 'strained'],
    ['the store\'s own computer out of memory', { err: 'remote: fatal: Out of memory, malloc failed\nerror: RPC failed; curl 56\n' }, 'unreachable'],
    ['Git is not there', { err: 'error: Git could not be run (ENOENT)\n' }, 'unsure'],
  ],
  'taken for a refusal': [
    ['too many requests, answered with 403', http(403, 'remote: You have exceeded a secondary rate limit.\n'), 'unreachable'],
    ['a server fault', http(500, 'remote: Internal Server Error\n'), 'unreachable'],
    ['a request to come back later', http(408), 'unreachable'],
    ['a time-out while a refusal was read', { ...http(403), timedOut: true }, 'unreachable'],
  ],
  'taken for a network fault': [
    ['a sign-in that failed, and a network fault behind it', { err: `fatal: Authentication failed for 'https://github.com/owner/store.git/'\ndial tcp: i/o timeout\n` }, 'refused'],
    ['the store\'s own network fault before a failed sign-in', { err: `remote: dial tcp: i/o timeout\n${NO_NAME}` }, 'refused'],
    ['the owner closed the sign-in window', { err: `fatal: User cancelled dialog.\n${NO_NAME}` }, 'refused'],
    ['a certificate the sign-in helper does not trust', { err: `fatal: The SSL connection could not be established: the remote certificate is invalid.\n${NO_NAME}` }, 'refused'],
    ['the sign-in helper was answered with no permission', { err: `fatal: Response status code does not indicate success: 401 (Unauthorized).\n${NO_NAME}` }, 'refused'],
    ['low memory, and then a refusal', { err: 'fatal: Out of memory, malloc failed (tried to allocate 1 bytes)\nfatal: The requested URL returned error: 403\n' }, 'refused'],
    ['a push over the size limit', { err: 'error: RPC failed; HTTP 413 curl 22 The requested URL returned error: 413\nfatal: the remote end hung up unexpectedly\n' }, 'refused'],
    ['a key that may only read', { err: 'ERROR: The key you are authenticating with has been marked as read only.\nfatal: Could not read from remote repository.\n' }, 'refused'],
    ['a refused key before the line hangs up', { err: 'ERROR: Permission to owner/store.git denied to someone.\nfatal: the remote end hung up unexpectedly\n' }, 'refused'],
    ['a request the store turns down', { err: 'error: RPC failed; HTTP 422 curl 22 The requested URL returned error: 422\n' }, 'refused'],
    ['a certificate Git does not trust', { err: 'fatal: unable to access \'https://github.com/owner/store.git/\': SSL certificate problem: self-signed certificate\n' }, 'unsure'],
  ],
};

test('BREAKS: a failure made to look like another is still read as itself', () => {
  for (const [place, inputs] of Object.entries(BREAKS)) {
    for (const [label, failure, kind] of inputs) assert.equal(readFailure(failure).kind, kind, `${place}: ${label}`);
  }
});

test('BREAKS: a printed reason never holds an address, a secret or a line break, and always says something', () => {
  const secret = 'hunter2-not-real';
  const rows = [
    ['an address with a sign-in', `fatal: bad answer from https://someone:${secret}@github.com/owner/store.git/`, 'fatal: bad answer from <address>'],
    ['an address with no scheme', `fatal: bad answer from someone:${secret}@github.com/owner`, 'fatal: bad answer from <address>'],
    ['a token on its own', `fatal: bad token ${PLANTED}`, 'its words are left out: they may hold a secret'],
    ['a token across the cut', `fatal: ${'x'.repeat(180)} ${PLANTED}`, 'its words are left out: they may hold a secret'],
    ['terminal codes', 'fatal: \x1b[31mred\x07 words', 'fatal: [31mred words'],
    ['no words', '', 'Git gave no reason'],
  ];
  for (const [label, err, said] of rows) assert.equal(readFailure({ err }).reason, said, label);
  const rule = readFailure(rejected('push declined due to repository rule violations', `remote: error: GH013: Repository rule violations found.\nremote: Review all repository rules at https://github.com/owner/store/rules\nremote: - Cannot push ${PLANTED}\n`));
  assert.equal(rule.reason, 'push declined due to repository rule violations; error: GH013: Repository rule violations found.; its words are left out: they may hold a secret');
});

test('the time limit: random growing waits that never pass it, and network calls that end near it', () => {
  let now = 1000;
  const waits = [];
  const budget = (random, limitMs = 300000) => new StoreBudget({ limitMs, clock: () => now, sleep: ms => { waits.push(ms); now += ms; }, random });
  const low = budget(() => 0);
  const high = budget(() => 0.999);
  for (let tries = 1; tries <= 6; tries += 1) assert.ok(low.wait(tries) && high.wait(tries));
  assert.deepEqual(waits.filter((_, index) => index % 2 === 0), Array(6).fill(200), 'never less than 200 ms');
  assert.deepEqual(waits.filter((_, index) => index % 2 === 1), [1199, 2198, 4196, 8192, 8192, 8192], 'doubling, at most about 8 seconds');
  now = 0;
  const last = budget(() => 0.5);
  now = 299500;
  waits.length = 0;
  assert.equal(last.wait(1), false, 'a wait that would pass the limit is not begun');
  assert.deepEqual(waits, []);
  assert.equal(last.network(180000), 60000, 'a call that starts late still gets a minute');
  now = 0;
  assert.equal(last.network(180000), 180000);
  now = 200000;
  assert.equal(last.network(180000), 100000, 'a call never outlives the limit by more than a minute');
});

test('real Git\'s words: a moved branch, a branch that moves during the push, and a hook that declines', { skip: process.platform === 'win32' && !fs.existsSync('C:/Program Files/Git/bin/sh.exe') && 'needs the shell Git runs hooks with' }, t => {
  const w = world(t);
  const push = () => {
    const run = spawnSync('git', ['-C', w.dir, 'push', '--quiet', '--porcelain', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
    assert.notEqual(run.status, 0);
    return readFailure({ out: run.stdout, err: run.stderr });
  };
  commitIn(w.dir, 'archives/mine.md', 'mine\n', 'mine');
  w.raceIn('archives/theirs.md')();
  assert.equal(push().kind, 'moved', 'not fetched yet');
  git(w.dir, 'fetch', '--quiet', 'origin');
  assert.equal(push().kind, 'moved', 'fetched, not merged');
  git(w.dir, 'merge', '--quiet', '--no-edit', 'origin/main');
  commitIn(w.other, 'archives/late.md', 'late\n', 'late');
  git(w.other, 'push', '--quiet', 'origin', 'HEAD:refs/heads/side');
  const hook = body => fs.writeFileSync(path.join(w.remote, 'hooks', 'pre-receive'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // The branch moves after the push was accepted and before it is written.
  hook('unset GIT_QUARANTINE_PATH; git update-ref refs/heads/main refs/heads/side');
  const during = push();
  assert.ok(['moved', 'faulty'].includes(during.kind), JSON.stringify(during));
  assert.ok(w.remoteHas('archives/late.md'), 'the other writer won');
  git(w.dir, 'fetch', '--quiet', 'origin');
  git(w.dir, 'merge', '--quiet', '--no-edit', 'origin/main');
  hook('echo "error: rule 7 says no" >&2; exit 1');
  assert.deepEqual(push(), { kind: 'refused', reason: 'pre-receive hook declined; error: rule 7 says no', doubt: false });
});

test('a network fault that lasts longer than four tries still lands, and a full computer is named as that', t => {
  const w = world(t);
  let left = 5;
  w.hooks.onCall = ([step]) => (step === 'push' && (left -= 1) >= 0 ? { status: 128, stdout: '', stderr: 'fatal: unable to access \'https://github.com/owner/store.git/\': Empty reply from server\n' } : undefined);
  w.write('archives/n.md', 'n\n');
  done(save(w, 'archives/n.md'), 'five dropped lines');
  // Each push takes a minute and a half, so a few of them fill the time.
  w.hooks.onCall = ([step]) => { if (step !== 'push') return undefined; w.time.now += 90000; return { status: 128, stdout: '', stderr: 'error: cannot spawn git-remote-https: Resource temporarily unavailable\n' }; };
  w.write('archives/m.md', 'm\n');
  stopped(save(w, 'archives/m.md'), /^ran out of time after \d min and \d+ tries \(this computer was out of memory or processes: \d+\); your commit is kept/, 'full computer');
  // GitHub's own fault: tried again as often as it takes, and named when the time runs out.
  let faults = 5;
  w.hooks.onCall = ([step]) => { if (step !== 'push' || (faults -= 1) < 0) return undefined; return { status: 1, stdout: '!\tabc:refs/heads/main\t[remote rejected] (fatal error in commit_refs)\n', stderr: '' }; };
  done(save(w, 'archives/m.md'), 'five faults of GitHub\'s own');
  // A push that may have landed, and a store that cannot be read after it, is not called unpushed.
  let pushed = 0;
  w.hooks.onCall = ([step]) => {
    if (step === 'push') { pushed += 1; return { status: 1, stdout: '!\tabc:refs/heads/main\t[remote rejected] (failure)\n', stderr: '' }; }
    if (step !== 'fetch' || !pushed) return undefined;
    w.time.now += 90000;
    return { status: 128, stdout: '', stderr: 'fatal: early EOF\n' };
  };
  w.write('archives/k.md', 'k\n');
  stopped(save(w, 'archives/k.md'), /^ran out of time .* the store named a fault of its own, "failure": 1\); .*whether the last push landed could not be read\.$/, 'unread');
  assert.equal(pushed, 1);
  settled(w);
});
