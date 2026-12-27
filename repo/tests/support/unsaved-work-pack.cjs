'use strict';

// The hook pack's `fixture.unsaved_work` (repo/tests/hook-pack/README.md): a gate chat bound to the working folder, whose
// newest commit is `minutes` old and on no remote, or on one (`saved`). `seen` is what the last look at it found
// (`damaged`: its memory cannot be read), and `loose` takes the commit off its branch after that (`anew`: amended).
// `failed` is how many minutes ago the record of its last turn failed.

const fs = require('node:fs');
const path = require('node:path');

const checkpoint = () => require(path.join(__dirname, '..', '..', '..', 'skills', 'github-program-reconciler', 'scripts', 'programme-checkpoint.cjs'));

function packErrors(fixture) {
  const given = fixture.unsaved_work;
  if (given === undefined) return [];
  const fits = fixture.repo?.governance === 'enabled' && ['G0', 'G1', 'G2'].includes(given?.role) && Number.isInteger(given.minutes) && given.minutes > 0 && given.minutes <= 7200
    && Object.keys(given).every(key => ['role', 'minutes', 'saved', 'folder', 'chat', 'seen', 'loose', 'failed'].includes(key)) && (given.failed === undefined || (Number.isInteger(given.failed) && given.failed > 0 && given.failed <= 7200)) && [undefined, true].includes(given.saved)
    && [undefined, 'gone', 'away'].includes(given.folder) && [undefined, 'unsaved', 'clean', 'damaged'].includes(given.seen) && [undefined, true, 'anew'].includes(given.loose) && [undefined, 'another'].includes(given.chat);
  return fits ? [] : ['fixture.unsaved_work needs an enabled repository and { role: G0|G1|G2, minutes (1 to 7200), saved?: true, folder?: gone|away, chat?: another, seen?: unsaved|clean|damaged, loose?: true|anew, failed?: 1 to 7200 }'];
}

// `git(args, env)` runs git in the working folder `work`; `now(ago)` is the row's clock that many milliseconds back.
function write(given, { work, home, repository, session, git, now }) {
  if (!given) return;
  const at = now(given.minutes * 60000).toISOString();
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  git(['commit', '--quiet', '--allow-empty', '-m', 'Work in progress'], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
  if (given.saved) git(['update-ref', 'refs/remotes/origin/saved', 'HEAD']);
  const hash = checkpoint().sessionHash(given.chat ? 'another-chat' : session);
  if (given.seen === 'damaged') {
    const folder = checkpoint().sessionsDir({ home });
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${hash}.unsaved.json`), '{');
  }
  if (['unsaved', 'clean'].includes(given.seen)) {
    const [sha, branch] = [['rev-parse', 'HEAD'], ['branch', '--show-current']].map(args => String(git(args)).trim());
    const found = given.seen === 'unsaved' ? { commits: 1, files: 0, since: Date.parse(at) } : { commits: 0, files: 0, since: null };
    require('../../scripts/toolkit-unsaved-work.cjs').memoryOf(hash, { home }).write({ branches: [branch], look: { at: now(60000).getTime(), ...found, last: found.commits ? [sha] : [], asks: { ...found, branch, base: 'main', away: false } } });
  }
  if (given.loose === 'anew') git(['commit', '--quiet', '--allow-empty', '--amend', '-m', 'Work, reworded'], { GIT_COMMITTER_DATE: now(0).toISOString() });
  else if (given.loose) git(['reset', '--quiet', '--hard', 'HEAD~1']);
  // As a drive that was taken out: a link on the way leads nowhere.
  if (given.folder === 'away') fs.symlinkSync(path.join(home, 'nowhere'), path.join(home, 'drive'), 'junction');
  checkpoint().writeLocalBinding({ session_hash: hash, repository, issue: 9, assignment: `${given.role.toLowerCase()}-9-a1`, role: given.role,
    repo_root: { gone: path.join(work, 'gone'), away: path.join(home, 'drive', 'work') }[given.folder] ?? work, bound_at: at }, { home });
  if (given.failed) checkpoint().recordError(hash, 'RETURN_BLOCK_INVALID', 'a blank line in the block', { home, now: () => now(given.failed * 60000).toISOString() });
}

module.exports = Object.freeze({ packErrors, write });
