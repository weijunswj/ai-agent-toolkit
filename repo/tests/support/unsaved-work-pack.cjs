'use strict';

// The hook pack's `fixture.unsaved_work` (repo/tests/hook-pack/README.md): a gate chat bound to the working folder, whose
// newest commit is `minutes` old and on no remote, or on one (`saved`).

const path = require('node:path');

const checkpoint = () => require(path.join(__dirname, '..', '..', '..', 'skills', 'github-program-reconciler', 'scripts', 'programme-checkpoint.cjs'));

function packErrors(fixture) {
  const given = fixture.unsaved_work;
  if (given === undefined) return [];
  const fits = fixture.repo?.governance === 'enabled' && ['G0', 'G1', 'G2'].includes(given?.role) && Number.isInteger(given.minutes) && given.minutes > 0 && given.minutes <= 7200
    && Object.keys(given).every(key => ['role', 'minutes', 'saved', 'folder', 'chat'].includes(key)) && [undefined, true].includes(given.saved)
    && [undefined, 'gone'].includes(given.folder) && [undefined, 'another'].includes(given.chat);
  return fits ? [] : ['fixture.unsaved_work needs an enabled repository and { role: G0|G1|G2, minutes (1 to 7200), saved?: true, folder?: gone, chat?: another }'];
}

// `git(args, env)` runs git in the working folder `work`; `now(ago)` is the row's clock that many milliseconds back.
function write(given, { work, home, repository, session, git, now }) {
  if (!given) return;
  const at = now(given.minutes * 60000).toISOString();
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  git(['commit', '--quiet', '--allow-empty', '-m', 'Work in progress'], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
  if (given.saved) git(['update-ref', 'refs/remotes/origin/saved', 'HEAD']);
  checkpoint().writeLocalBinding({ session_hash: checkpoint().sessionHash(given.chat ? 'another-chat' : session), repository, issue: 9, assignment: `${given.role.toLowerCase()}-9-a1`, role: given.role,
    repo_root: given.folder ? path.join(work, 'gone') : work, bound_at: at }, { home });
}

module.exports = Object.freeze({ packErrors, write });
