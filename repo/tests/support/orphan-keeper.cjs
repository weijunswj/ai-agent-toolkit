'use strict';

// A fake Codex app-server that answers and then "cannot be stopped" hands its stdout and stderr to a
// detached keeper and exits. The keeper writes the answer only once the fake has exited, then holds
// the pipes for at most 10 seconds. So whenever the caller reads the answer, the fake is already gone
// and the caller's bounded process-tree stop has nothing that can free the pipes: the "answered, never
// exits" state holds however slowly the runner starts or ends either process. A fake that wrote the
// answer itself and orphaned afterwards could still be alive at the stop on a slow runner, and the
// stop then ended it with its keeper, so the pipes closed (Validate run 47773975513).
const { spawn } = require('node:child_process');

const KEEPER = [
  "setTimeout(() => process.exit(0), 10000);",
  "const parent = Number(process.env.FAKE_KEEPER_PARENT);",
  "const answer = process.env.FAKE_KEEPER_ANSWER || '';",
  "const gone = () => { try { process.kill(parent, 0); return false; } catch (error) { return error.code === 'ESRCH'; } };",
  "const log = process.env.FAKE_KEEPER_LOG;",
  "process.on('exit', () => { try { require('node:fs').appendFileSync(log, 'exit ' + process.pid + '\\n'); } catch {} });",
  "setInterval(() => { if (require('node:fs').existsSync(log + '.stop')) process.exit(0); }, 50);",
  "const poll = setInterval(() => { if (!gone()) return; clearInterval(poll); if (answer) process.stdout.write(answer + '\\n'); }, 10);",
].join('\n');

// Starts the keeper and returns its pid. `answer` is the line to write once this process has exited;
// with none, the keeper only holds the pipes. The caller exits after logging the pid. The keeper ends when
// `<log>.stop` appears (stop-fakes.cjs) and logs its exit.
function spawnKeeper({ answer = '', cwd, log }) {
  const keeper = spawn(process.execPath, ['-e', KEEPER], {
    cwd, detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true,
    env: { ...process.env, FAKE_KEEPER_PARENT: String(process.pid), FAKE_KEEPER_ANSWER: answer, FAKE_KEEPER_LOG: log },
  });
  keeper.unref();
  return keeper.pid;
}

module.exports = { spawnKeeper };
