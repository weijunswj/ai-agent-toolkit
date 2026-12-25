'use strict';
require('./toolkit-test-temp-guard.cjs');

// The break list of the shard timing run and of the check-up's job reasons: for each place in the code
// that leaves something out, takes two things as the same or says nothing is due, inputs that come close
// to that place's condition and must still be left alone, named or shown. One row per input:
// [place, input, run, the right answer]. No row here may write anything, so no git command may run.
// shard-timing-break-list-late.test.cjs has the places that publish or close.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const checkup = require('../../skills/secure-ci-cd/scripts/ci-checkup.cjs');
const { AUTOMATION_BRANCHES } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { FILE, FakeGitHub, ME, PREFIX, commits, files, other, own, person, run, train } = require('./support/shard-timing-github.cjs');

// The run against these open pull requests: what it said, and that it wrote nothing.
const sees = (pulls, options = {}) => () => {
  const github = new FakeGitHub({ pulls, ...options });
  const { code, said, errors } = run(github);
  assert.deepEqual(github.log, [], 'nothing is written');
  return `${code} ${said}${errors}`;
};
const second = (over = {}) => own({ number: 42, headRefName: `${PREFIX}7654321`, ...over });
const later = (verb, times) => { let asked = 0; return called => (called === verb && ++asked > times ? 'HTTP 502' : null); };
const LEFT = /^0 [\s\S]*#41 left alone: /;
// It goes on to replace #41: it asks git for a branch name, which no case here lets it do.
const GOES_ON = /^2 [\s\S]*nothing may be written here: git ls-remote/;
const HEAD = 'b'.repeat(40);
// #41 beside a train that holds #7 and has these lines straight under its last row.
const beside = (...after) => sees([own(), train(50, [7], { after })]);
const UNREADABLE = /#41 left alone: the member list of merge train #50 cannot be read/;

const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const RULE = { check: 'speed.shards', path: '.github/workflows/ci.yml', job: 'CI / clock', up_to_seconds: 900, reason: 'the other tests finish later' };
const JOB = (id, extra = '') => `  ${id}:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: npm test\n`;
// The check-up of a repository with one reasoned job: which slow jobs it shows, and which entries it calls unused.
const checks = (jobs, times, rules = [RULE]) => () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkup-breaks-'));
  temps.push(dir);
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), `name: CI\non:\n  pull_request:\njobs:\n${jobs.join('')}`);
  fs.writeFileSync(path.join(dir, '.github', 'ci-checkup.json'), JSON.stringify({ schema: 'ci-checkup/v1', ignore: rules }));
  const report = checkup.checkup(dir, { github: false, ...(times ? { jobTimes: new Map(times) } : {}) });
  const shown = report.items.filter(item => item.check === 'speed.shards').map(item => item.facts.job);
  return `shown: ${shown.join(', ') || 'none'}; unused: ${report.notes.some(note => /matched nothing/.test(note)) ? 'yes' : 'no'}${report.items.filter(item => item.check === 'settings.ignore').map(item => `; ${item.level} ${item.path}: ${item.message}`).join('')}`;
};
// Both jobs at 5,000 seconds, with the first job's entry holding `keys` in place of its own ones.
const slow = [['CI / clock', 5000], ['CI / unit', 5000]];
const misspelt = (keys, times = slow) => { const { job, up_to_seconds, ...rest } = RULE; return checks([JOB('clock'), JOB('unit')], times, [{ ...rest, ...keys }]); };
const counts = branch => () => (AUTOMATION_BRANCHES.some(pattern => pattern.test(branch)) ? 'not task work' : 'task work');

const ROWS = [
  ['open: only refresh branches are looked at', 'one that targets another branch and can still merge', sees([own({ baseRefName: 'release', mergeable: 'MERGEABLE' })]), /^0 [\s\S]*already open \(#41\)/],
  ['open: only refresh branches are looked at', 'the last of 151 open pull requests', sees([...Array.from({ length: 150 }, (_, index) => other(index + 200)), own({ mergeable: 'MERGEABLE' })]), /^0 [\s\S]*already open \(#41\)/],
  ['open: only refresh branches are looked at', 'one on main and a second one on another branch', sees([own(), second({ baseRefName: 'release' })]), /^0 [\s\S]*#41, #42[\s\S]*#42 left alone: it targets release/],
  ['open: only refresh branches are looked at', 'the list comes back empty of any answer', sees([own()], { on: (verb, github) => { if (verb === 'pr list') github.pulls = { filter: () => ({ slice: () => '' }) }; } }), /^2 [\s\S]*could not run/],

  ['aboard: a train that does not hold it', 'the train is a draft', sees([own(), train(50, [41], { isDraft: true })]), LEFT],
  ['aboard: a train that does not hold it', 'it rides inside another member, on a body with Windows line ends', sees([own(), (() => { const one = train(50, [7, 41]); return { ...one, body: one.body.replace(/\| #41 (.*)none \|/, '| #41 $1none (carried by #7: its head holds #41\'s) |').replace(/\n/g, '\r\n') }; })()]), LEFT],
  ['aboard: a train that does not hold it', 'a fork copies the body of the real train', sees([own(), train(49, [41], { isCrossRepository: true }), train(50, [41])]), /#41 left alone: it is aboard merge train #50/],
  ['aboard: a train that does not hold it', 'the train\'s member table cannot be read', sees([own(), train(50, [], { after: ['| 41 | main |'] })]), /#41 left alone: the member list of merge train #50 cannot be read/],

  ['aboard: a train whose list is not read whole', 'its commit is short', beside('| #41 | `bbbbbbbbbbbb` | none |'), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'its commit is in capitals', beside(`| #41 | \`${HEAD.toUpperCase()}\` | none |`), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'its commit has no code marks', beside(`| #41 | ${HEAD} | none |`), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'its number is a link', beside(`| [#41](https://github.com/example/repo/pull/41) | \`${HEAD}\` | none |`), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'its number has no # in front', beside(`| 41 | \`${HEAD}\` | none |`), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'its cells have no spaces', beside(`|#41|\`${HEAD}\`|none|`), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'its row is indented', beside(`  | #41 | \`${HEAD}\` | none |`), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'its row starts without a bar', beside(`#41 | \`${HEAD}\` | none |`), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'a row that names no number at all', beside(`| the timing one | \`${HEAD}\` | none |`), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'the heading is in small letters', sees([own(), (() => { const one = train(50, [41]); return { ...one, body: one.body.replace('## Merge train', '## merge train') }; })()]), UNREADABLE],
  ['aboard: a train whose list is not read whole', 'the heading is gone and the table is there', sees([own(), (() => { const one = train(50, [41]); return { ...one, body: one.body.replace('## Merge train', 'Lands one.') }; })()]), UNREADABLE],
  ['aboard: a train read whole that does not hold it', 'it left after boarding, so a line under the table names it', beside('', `Ejected: #41 at \`bbbbbbbbbbbb\` (a red check); it does not land with this train.`), GOES_ON],
  ['aboard: a train read whole that does not hold it', 'an odd row under Ejected names it', beside('', '### Ejected', '', '| Pull request | Head |', '|---|---|', '| #41 | `bbbbbbbbbbbb` |'), GOES_ON],
  ['aboard: a train read whole that does not hold it', 'the body has a second table', beside('', '| Check | Result |', '|---|---|', '| tests | passed |'), GOES_ON],
  ['aboard: a train read whole that does not hold it', 'another pull request only writes about the merge train', sees([own(), other(50, { body: '## Merge train finder\n\nIt reads | Member | rows.' })]), GOES_ON],

  ['same account', 'a login that starts the same', sees([own({ author: person(`${ME}-2`) })]), LEFT],
  ['same account', 'opened by the account, but committed by the bot of that name', sees([own({ commits: commits(ME, `${ME}[bot]`) })]), LEFT],
  ['same account', 'a second one from the bot of that name', sees([own(), second({ author: { __typename: 'Bot', login: ME } })]), /#42 left alone: example-owner\[bot\] opened it/],
  ['same account', 'only the committer was not read', sees([own({ commits: { totalCount: 1, nodes: [{ commit: { author: { user: { login: ME } }, committer: null } }] } })]), LEFT],

  ['unchanged since the run opened it', 'its one file differs only in letter case', sees([own({ files: files('.github/Toolkit-Tests.json') })]), LEFT],
  ['unchanged since the run opened it', 'edited by the account first and by a person last', sees([own({ lastEditedAt: '2026-12-24T11:00:00Z', editor: person('teammate') })]), LEFT],
  ['unchanged since the run opened it', 'a second one whose title a person changed', sees([own(), second({ title: 'Refresh test shard timings (hold)' })]), /#41 unchanged: it conflicts with main[\s\S]*#42 left alone: somebody edited/],
  ['unchanged since the run opened it', 'whether it is a draft was not read', sees([own({ isDraft: undefined })]), LEFT],
  ['unchanged since the run opened it', 'its commits were not read', sees([own({ commits: null })]), LEFT],
  ['unchanged since the run opened it', 'its file list was cut to none', sees([own({ files: { totalCount: 1, nodes: [] } })]), LEFT],

  ['nobody put anything on it', 'a label', sees([own({ labels: { totalCount: 1 } })]), /#41 left alone: somebody put a label on it; it conflicts with main/],
  ['nobody put anything on it', 'a review, whatever it says', sees([own({ reviews: { totalCount: 1 } })]), /#41 left alone: somebody reviewed it/],
  ['nobody put anything on it', 'a review was asked for', sees([own({ reviewRequests: { totalCount: 1 } })]), /#41 left alone: somebody asked for a review of it/],
  ['nobody put anything on it', 'somebody is assigned to it', sees([own({ assignees: { totalCount: 2 } })]), /#41 left alone: somebody is assigned to it/],
  ['nobody put anything on it', 'a milestone', sees([own({ milestone: { number: 3 } })]), /#41 left alone: somebody put it in a milestone/],
  ['nobody put anything on it', 'it is set to merge by itself', sees([own({ autoMergeRequest: { enabledAt: '2026-12-24T11:00:00Z' } })]), /#41 left alone: somebody set it to merge by itself/],
  ['nobody put anything on it', 'its labels were not read', sees([own({ labels: null })]), /#41 left alone: GitHub did not say whether it has labels/],
  ['nobody put anything on it', 'whether it has a milestone was not read', sees([own({ milestone: undefined })]), /#41 left alone: GitHub did not say whether it has a milestone/],
  ['nobody put anything on it', 'a label on the second of two', sees([own(), second({ labels: { totalCount: 1 } })]), /#41 unchanged: it conflicts with main[\s\S]*#42 left alone: somebody put a label on it/],
  ['nobody put anything on it', 'a label while it can still merge', sees([own({ labels: { totalCount: 1 }, mergeable: 'MERGEABLE' })]), /#41 left alone: somebody put a label on it\.\n/],
  ['nobody put anything on it', 'an ordinary comment only, as most of them carry', sees([own({ comments: { totalCount: 3 } })]), GOES_ON],

  ['whether it can merge', 'an empty word', sees([own({ mergeable: '' })]), /#41 unchanged: GitHub has not said yet/],
  ['whether it can merge', 'no answer twice, then it can', sees([own()], { answers: { 41: ['UNKNOWN', 'UNKNOWN', 'MERGEABLE'] } }), /#41 unchanged: it can still merge/],
  ['whether it can merge', 'two with no answer', sees([own({ mergeable: 'UNKNOWN' }), second({ mergeable: 'UNKNOWN' })]), /#41 unchanged: GitHub has not said yet[\s\S]*#42 unchanged: GitHub has not said yet/],
  ['whether it can merge', 'no answer, then the read fails', sees([own({ mergeable: 'UNKNOWN' })], { fail: later('api graphql', 1) }), /^2 [\s\S]*could not run: gh api failed: HTTP 502/],

  ['check-up: a job with a recorded reason', 'another slow job in the same workflow', checks([JOB('clock'), JOB('unit')], [['CI / clock', 800], ['CI / unit', 800]]), /^shown: CI \/ unit;/],
  ['check-up: a job with a recorded reason', 'the job itself, slower than the reason holds for', checks([JOB('clock')], [['CI / clock', 901]]), /^shown: CI \/ clock;/],
  ['check-up: a job with a recorded reason', 'a second job whose name only starts the same', checks([JOB('clock'), JOB('clock-two')], [['CI / clock', 800], ['CI / clock-two', 800]]), /^shown: CI \/ clock-two;/],
  ['check-up: a job with a recorded reason', 'a time that was not read as a number', checks([JOB('clock')], [['CI / clock', NaN]]), /^shown: CI \/ clock;/],

  ['check-up: an entry with a key it does not know', 'the limit is misspelt', misspelt({ job: 'CI / clock', up_to_second: 900 }), /^shown: CI \/ clock, CI \/ unit; unused: no; GAP \.github\/ci-checkup\.json: ignore\[0\] has the unknown key "up_to_second", so this entry is not used and hides nothing$/],
  ['check-up: an entry with a key it does not know', 'the job is misspelt', misspelt({ jobs: 'CI / clock' }), /^shown: CI \/ clock, CI \/ unit;.*unknown key "jobs"/],
  ['check-up: an entry with a key it does not know', 'the job is in another letter case', misspelt({ Job: 'CI / clock' }), /^shown: CI \/ clock, CI \/ unit;.*unknown key "Job"/],
  ['check-up: an entry with a key it does not know', 'the limit has a space behind it', misspelt({ job: 'CI / clock', 'up_to_seconds ': 900 }), /^shown: CI \/ clock, CI \/ unit;.*unknown key "up_to_seconds "/],
  ['check-up: an entry with a key it does not know', 'the reason is misspelt', misspelt({ reason: undefined, reasons: RULE.reason }), /^shown: CI \/ clock, CI \/ unit;.*unknown key "reasons"/],
  ['check-up: an entry with a key it does not know', 'an extra note beside good keys', misspelt({ job: 'CI / clock', up_to_seconds: 9000, note: 'asked for in December' }), /^shown: CI \/ clock, CI \/ unit;.*unknown key "note"/],
  ['check-up: an entry with a key it does not know', 'two of them', misspelt({ jobs: 'CI / clock', limit: 900 }), /unknown keys "jobs", "limit"/],
  ['check-up: an entry with a key it does not know', 'a good entry beside it still hides its own job', checks([JOB('clock'), JOB('unit')], [['CI / clock', 800], ['CI / unit', 800]], [RULE, { ...RULE, job: undefined, jobs: 'CI / unit' }]), /^shown: CI \/ unit;.*ignore\[1\] has the unknown key "jobs"/],
  ['check-up: an entry with a key it does not know', 'another entry tries to hide the message', checks([JOB('clock')], slow, [{ ...RULE, jobs: 'x' }, { check: 'settings.ignore', path: '.github/', reason: 'we know about this one' }]), /^shown: CI \/ clock; unused: yes;.*unknown key "jobs"/],
  ['check-up: an entry with a key it does not know', 'every known key, so nothing is refused', misspelt({ job: 'CI / clock', up_to_seconds: 900 }, [['CI / clock', 800], ['CI / unit', 300]]), /^shown: none; unused: no$/],

  ['check-up: an entry nothing needs', 'the job was quick this time, so the entry stays', checks([JOB('clock')], [['CI / clock', 300]]), /unused: no$/],
  ['check-up: an entry nothing needs', 'the job got another name', checks([JOB('later')], [['CI / later', 300]]), /unused: yes$/],
  ['check-up: an entry nothing needs', 'the job runs in shards now, beside a second job', checks([JOB('clock', '    strategy:\n      matrix:\n        shard: [1, 2]\n'), JOB('unit')], [['CI / unit', 300]]), /unused: yes$/],
  ['check-up: an entry nothing needs', 'job times could not be read, so the entry stays', checks([JOB('clock')], null), /unused: no$/],

  ['branches that are never task work', 'a number with a zero in front', counts(`${PREFIX}a84380d-02`), /^task work$/],
  ['branches that are never task work', 'words behind the number', counts(`${PREFIX}a84380d-2-fix`), /^task work$/],
  ['branches that are never task work', 'a second line', counts(`${PREFIX}a84380d-2\nfeature/x`), /^task work$/],
  ['branches that are never task work', 'an empty number', counts(`${PREFIX}a84380d-`), /^task work$/],
];
for (const [place, input, answer, right] of ROWS) test(`${place} | ${input}`, () => assert.match(answer(), right));
test('the reason file names the file the run changes', () => assert.equal(FILE, require('../scripts/ci-test-shards.cjs').MANIFEST_REL));
