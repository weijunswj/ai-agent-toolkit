'use strict';

// The hook pack's `fixture.repo.remote_main` and `fixture.repo.remotes` (toolkit-hook-pack.cjs): origin's
// default branch as fetched at the fixture's commit, and more remotes beside it, each fetched there too,
// with remote groups (`remotes.<name>`). A name with both a repo and a group is a remote and a group at
// once, which git before 2.55 pushes to as the remote and later git as the group (#1983, PR 2178 G2 L3).

const plainName = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
const ENTRY_KEYS = ['name', 'repo', 'group'];
const badEntry = entry => !entry || !plainName(entry.name) || entry.name === 'origin'
  || (entry.repo === undefined && entry.group === undefined) || (entry.repo !== undefined && !plainName(entry.repo))
  || (entry.group !== undefined && (!Array.isArray(entry.group) || !entry.group.length || !entry.group.every(plainName)));

// What is wrong with these keys of a fixture's `repo`, as messages.
function remoteProblems(repo) {
  const errors = [];
  if (repo.remote_main !== undefined && repo.remote_main !== true) errors.push('remote_main is true or left out');
  if (repo.remotes !== undefined && (repo.remote_main !== true || !Array.isArray(repo.remotes) || repo.remotes.some(badEntry))) errors.push('fixture.repo.remotes needs remote_main and lists { name, repo?, group? } objects other than origin');
  // A key the entry does not know (a stray `url`, a misspelt `groups`) would build some other remote and
  // still pass, so it is refused by name (#1983 row 28, PR 2178 G2 L5).
  for (const [index, entry] of (Array.isArray(repo.remotes) ? repo.remotes : []).entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const label = plainName(entry.name) ? entry.name : String(index + 1);
    for (const key of Object.keys(entry)) if (!ENTRY_KEYS.includes(key)) errors.push(`fixture.repo.remotes entry ${label} has unknown key ${key}`);
  }
  // A group member must be a remote the row sets up (origin, or an entry with a repo): a misspelt member
  // builds a group git cannot push to, so a hostile row stays green while proving nothing (#1983 row 31).
  const entries = Array.isArray(repo.remotes) ? repo.remotes.filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry)) : [];
  const remoteNames = new Set(['origin', ...entries.filter(entry => entry.repo !== undefined).map(entry => entry.name)]);
  for (const entry of entries) {
    if (!plainName(entry.name) || !Array.isArray(entry.group)) continue;
    for (const member of entry.group) if (plainName(member) && !remoteNames.has(member)) errors.push(`fixture.repo.remotes entry ${entry.name} has group member ${member}, which names no remote in the row`);
  }
  return errors;
}

// Sets the remotes up in the fixture's folder: `git(args)` runs git there, `name` is the fixture's
// repository name and `head` the commit each remote's `main` is fetched at.
function addRemotes(spec, { name, head, git }) {
  if (!git(['remote']).trim()) git(['remote', 'add', 'origin', `https://github.com/toolkit-test-fixture/${name}.git`]);
  git(['update-ref', 'refs/remotes/origin/main', head]);
  git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  for (const entry of spec.remotes || []) {
    if (entry.repo) {
      git(['remote', 'add', entry.name, `https://github.com/toolkit-test-fixture/${entry.repo}.git`]);
      git(['update-ref', `refs/remotes/${entry.name}/main`, head]);
    }
    for (const member of entry.group || []) git(['config', '--add', `remotes.${entry.name}`, member]);
  }
}

module.exports = { addRemotes, remoteProblems };
