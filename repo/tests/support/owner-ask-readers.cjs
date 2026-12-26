'use strict';

// What each reader says of the scene's landing pull request #50 (support/train-owner-scene.cjs), from GitHub facts that
// say what the merge hold's own transport says: the merge check, the eligibility check, find and land. Each answer is
// { silent, text }, `silent` meaning the merge goes ahead with no question to the owner.

const fs = require('node:fs');
const path = require('node:path');

const { judged } = require('./train-owner-scene.cjs');
const { MEMBER_BODY, routeFacts } = require('./merge-train-fixture.cjs');
const { LOGIN } = require('./own-account-github.cjs');
const checkFacts = require('./check-facts.cjs');
const train = require('../../scripts/toolkit-merge-train.cjs');
const eligible = require('../../scripts/toolkit-auto-merge-eligible.cjs');

// The scene as a --live file: every pull request open on GitHub, its comments, files and checks (none at #50's head with
// `s.unasked`, as GitHub has it for a commit that asked for none).
function liveFile(s, name) {
  const { f, heads } = s;
  const facts = routeFacts(s.head, []);
  const main = f.git('rev-parse', 'main');
  const user = { login: LOGIN, type: 'User' };
  const body = pr => s.bodies[pr] ?? MEMBER_BODY;
  const members = Object.entries(heads);
  const pulls = members.map(([pr, sha]) => ({ number: Number(pr), title: `Change ${pr}`, draft: false, body: body(pr), user, base: { ref: 'main' }, head: { sha, ref: `work-${pr}` } }));
  const said = pr => s.comments[pr] || (heads[pr] ? [s.verdict(pr, s.tiers[pr])] : []);
  const comments = Object.fromEntries([...Object.keys(heads), '50'].map(pr => [pr, said(pr).map(node => ({ body: node.body, user: { login: node.author.login }, author_association: node.authorAssociation, created_at: node.createdAt, updated_at: node.updatedAt }))]));
  const files = Object.fromEntries([...members, ['50', s.head]].map(([pr, head]) => [pr, f.git('diff', '--name-only', `${main}...${head}`).split('\n').filter(Boolean)]));
  const LIST = '.github/toolkit-programme.json';
  const file = path.join(f.root, name);
  fs.writeFileSync(file, JSON.stringify({ default_branch: 'main', main_head: main, contents: { [`${main}:${LIST}`]: f.git('show', `main:${LIST}`) }, ...facts, viewer: LOGIN,
    pulls: [...facts.pulls.map(pull => ({ ...pull, title: 'Landing', body: s.body, user: { ...user, login: s.user } })), ...pulls], comments, files,
    ...checkFacts.live(s.head, s.unasked ? [] : checkFacts.GREEN),
    50: { state: 'OPEN', base: 'main', head: s.head, body: s.body }, ...Object.fromEntries(members.map(([pr, head]) => [pr, { state: 'OPEN', head, body: body(pr) }])) }));
  return file;
}

// What land says of the scene's train; `okFor` are the members whose manifest row records the owner's OK.
function landed(s, okFor = []) {
  const { f } = s;
  const manifest = JSON.parse(fs.readFileSync(s.out, 'utf8'));
  for (const member of manifest.members) if (okFor.includes(member.pr)) member.owner_ok = `owner typed merge ${member.pr}`;
  const file = path.join(f.root, 'agree.json');
  fs.writeFileSync(file, JSON.stringify(manifest));
  return train.run(['land', '--manifest', file, '--pr', '50', '--head', s.head, '--main', 'main', '--live', liveFile(s, 'live.json')], f.repo, f.opts);
}

function checked(s, ...extra) {
  const bodyFile = path.join(s.f.root, 'body.md');
  fs.writeFileSync(bodyFile, s.body);
  let text = '';
  const io = { write: part => { text += part; } };
  const code = eligible.main(['--base', s.f.git('rev-parse', 'main'), '--head', s.head, '--body-file', bodyFile, ...extra], { cwd: s.f.repo, stdout: io, stderr: io });
  return { silent: code === 0, text };
}

function found(s) {
  const result = train.run(['find', '--pr', '50', '--out', path.join(s.f.root, 'found.json'), '--live', liveFile(s, 'find.json')], s.f.repo, s.f.opts);
  const text = [...result.skipped, ...(result.asks || [])].join('\n');
  return { silent: result.ready.includes('#50') && !text, text };
}

const READERS = {
  'the merge check': s => { const text = judged(s); return { silent: text === null, text: text || '' }; },
  'the eligibility check': s => checked(s),
  find: found,
  land: s => { const result = landed(s); return { silent: result.ok && result.merge.route === 'auto', text: [...result.problems, ...(result.merge?.route_reasons || [])].join('\n') }; },
};

module.exports = { READERS, checked, landed };
