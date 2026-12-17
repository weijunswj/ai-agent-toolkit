'use strict';

// GitHub's answers for the landing route tests: ready pull requests (G2 PASS at their head, green), lone
// landings (open, carrying version.json, their checks as given) and open train pull requests (an extra body
// tail for ejections). `facts` writes them in find's --live format; `pagedGh` gives the same answers as gh's
// own output, and `ghPreload` puts them behind gh in a child process, so a command or a hook is tested
// through its own GitHub reads.
const fs = require('node:fs');
const path = require('node:path');
const checkFacts = require('./check-facts.cjs');

const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';
const OWNER = require('../../contracts/controller-kernel/stack-registry-v3.json').profiles['owner-claude'];
const stamp = ({ model, reasoning }, member) => `Route: host-verified ${model}/${reasoning} pin=owner-claude/${member}`;
const G2_STAMP = stamp(OWNER.reviewers[0], OWNER.reviewers[0].reviewer_id);
const G1_STAMP = stamp(OWNER.routes.BUILDER, 'BUILDER');
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const running = [{ id: 9, name: 'validate', status: 'in_progress', conclusion: null }];
const sha = n => n.toString(16).padStart(40, 'a');
let files = 0;

// `heads` gives a pull request a real commit as its head, `waiting` names ready ones with no verdict yet,
// `changed` the files a pull request changes where the default one will not do, and `below` the text under
// a ready one's verdict header.
function facts(f, { repository = 'example/repo', ready = [], lone = [], trains = [], main = green, heads = {}, waiting = [], changed = {}, below = {} }) {
  const headOf = number => heads[number] || sha(number);
  const pull = (number, body, base = 'main', branch = `pr-${number}`) => ({ number, draft: false, user: { login: 'example-builder' }, base: { ref: base },
    head: { ref: branch, sha: headOf(number), repo: { full_name: repository } }, body });
  const pulls = [
    ...[...ready, ...waiting].map(number => pull(number, `Change ${number}.\n\n${G1_STAMP}\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}`)),
    ...lone.map(([number]) => pull(number, `Landing ${number} alone.\n\nUAT: NOT_REQUIRED (internal)`)),
    ...trains.map(entry => pull(entry.pr, `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${entry.members.map(pr => `| #${pr} | \`${headOf(pr)}\` | NORMAL | x |`).join('\n')}\n\n${entry.tail || ''}\n`, entry.base, entry.branch)),
  ];
  const file = path.join(f.root, `facts-${files += 1}.json`);
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main', viewer: 'example-builder', pulls, ...checkFacts.live(null, main),
    comments: Object.fromEntries(ready.map(number => [number, [{ body: `Toolkit-G2: PASS ${headOf(number)} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0${below[number] ? `\n\n${below[number]}` : ''}`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-11-30T00:01:00Z' }]])),
    ...checkFacts.liveAll([...[...ready, ...waiting].map(number => [headOf(number), green]), ...lone.map(([number, checks]) => [headOf(number), checks])]),
    files: { ...Object.fromEntries([...[...ready, ...waiting].map(number => [number, [`f${number}.txt`]]), ...lone.map(([number]) => [number, [VERSION_FILE, `f${number}.txt`]])]), ...changed },
  }));
  return file;
}

// What `gh api` prints for a read of `repository`, from the facts file `live`: a function from gh's arguments
// to its output, or null for a read the facts do not hold.
function pagedGh(live, repository = 'example/repo') {
  const given = JSON.parse(fs.readFileSync(live, 'utf8'));
  const main = sha(0);
  const at = (key, commit) => (commit === main ? given[`main_${key}`] : (given[key] || {})[commit]) || [];
  const answers = [
    [/^pulls\?/, () => given.pulls],
    [/^issues\/(\d+)\/comments/, number => (given.comments || {})[number] || []],
    [/^pulls\/(\d+)\/files/, number => ((given.files || {})[number] || []).map(filename => ({ filename }))],
    [/^commits\/main$/, () => [`${main}\t2026-11-30T00:00:00Z`]],
    [/^commits\/([0-9a-f]{40})\/check-runs/, commit => at('checks', commit)],
    [/^actions\/runs\?head_sha=([0-9a-f]{40})/, commit => at('workflow_runs', commit)],
    [/^commits\/([0-9a-f]{40})\/status/, commit => at('statuses', commit)],
  ];
  const read = arg => {
    if (arg === 'user') return [given.viewer];
    if (arg === `repos/${repository}`) return [given.default_branch];
    if (!arg.startsWith(`repos/${repository}/`)) return null;
    for (const [shape, items] of answers) {
      const match = shape.exec(arg.slice(repository.length + 7));
      if (match) return items(match[1]);
    }
    return null;
  };
  return args => {
    const items = args.slice(1).map(read).find(Boolean);
    return items ? items.map(item => (typeof item === 'string' ? item : JSON.stringify(item))).join('\n') : null;
  };
}

// NODE_OPTIONS for a child process in which `gh api` answers from the facts file `live` as GitHub would,
// and every other gh call fails as a signed-out one does. Nothing reaches the network.
function ghPreload(f, live) {
  const file = path.join(f.root, `gh-${files += 1}.cjs`);
  fs.writeFileSync(file, `'use strict';
const cp = require('node:child_process');
const gh = require(${JSON.stringify(__filename)}).pagedGh(${JSON.stringify(live)});
const real = cp.spawnSync;
cp.spawnSync = (file, args, options) => {
  if (!/^gh(?:\\.exe)?$/i.test(require('node:path').basename(String(file)))) return real(file, args, options);
  const stdout = gh(args);
  return stdout === null ? { status: 4, stdout: '', stderr: 'gh is signed out in this test' } : { status: 0, stdout, stderr: '' };
};
`);
  return `--require "${file.replace(/\\/g, '/')}"`;
}

// What is wrong with a pack row's landing keys: `landing` (one of `landings`, what the live landing read
// finds), `ready_pulls` (the open, ready pull requests packGh answers with) and `misplaced_class` (those of
// them whose PASS has its merge-resolution class line below the header).
function packErrors(fixture, landings) {
  const enabled = fixture.repo?.governance === 'enabled';
  const errors = [];
  if (fixture.landing !== undefined && (!landings.includes(fixture.landing) || !enabled || fixture.evidence_merge !== undefined)) errors.push(`fixture.landing is one of ${landings.join(', ')}, in an enabled repository: what the live landing read finds on GitHub`);
  const ready = fixture.ready_pulls;
  if (ready !== undefined && (!enabled || !Array.isArray(ready) || !ready.length || !ready.every(number => Number.isInteger(number) && number > 0))) errors.push('fixture.ready_pulls is a list of open pull request numbers, in an enabled repository');
  const misplaced = fixture.misplaced_class;
  if (misplaced !== undefined && (!Array.isArray(ready) || !Array.isArray(misplaced) || !misplaced.length || !misplaced.every(number => ready.includes(number)))) errors.push('fixture.misplaced_class is a list of pull request numbers from fixture.ready_pulls');
  return errors;
}

// The hook pack's landing reads (toolkit-hook-pack.cjs #githubFixture), as the source of a function that
// gives gh's result for pagedGh's answer, or null: with `ready_pulls` those pull requests are open and ready, the first at the working folder's
// `head`, and the merged binding is read at the folder's first commit, which holds the required check's
// workflow file; without it no pull request is open and only that list is answered.
function packGh(root, { repo, ready_pulls: ready, misplaced_class: misplaced = [] }, { work, home, head }) {
  const repository = `toolkit-test-fixture/hook-pack-${repo?.name || 'fixture'}`;
  if (ready) {
    const first = require('node:child_process').execFileSync('git', ['-C', work, 'rev-list', '--max-parents=0', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
    require('../toolkit-governed-fixture-support.cjs').recordMerged(work, { home, commit: first });
  }
  const live = facts({ root }, { repository, ready, heads: ready ? { [ready[0]]: head } : {},
    below: Object.fromEntries(misplaced.map(number => [number, `Review class: merge-resolution from=${sha(1)}`])) });
  return `args => { const page = ${ready ? "args[1] !== '-i'" : "args[1] === '--paginate'"} ? require(${JSON.stringify(__filename)}).pagedGh(${JSON.stringify(live)}, ${JSON.stringify(repository)})(args) : null; return page === null ? null : { status: 0, stdout: page, stderr: '' }; }`;
}

module.exports = Object.freeze({ facts, pagedGh, packErrors, packGh, ghPreload, green, running, sha, VERSION_FILE });
