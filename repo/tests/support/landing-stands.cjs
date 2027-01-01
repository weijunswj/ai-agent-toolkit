'use strict';

// Two pull requests on real commits, for the tests of what one means for the landing of the other (toolkit-landing-together.test.cjs,
// toolkit-landing-comes-along.test.cjs): each way #60 can stand to the landing, and the reviews on them as GitHub gives them.

const { loadRegistry, pinFor } = require('../../scripts/toolkit-gate-route.cjs');
const { LOGIN } = require('./own-account-github.cjs');
const { commit, merge } = require('./train-owner-scene.cjs');

const GONE = 'f'.repeat(40);
const day = n => `2026-12-${n}T00:00:00Z`;
const review = (state, on, head, by = LOGIN, edited = on) => ({ body: `Toolkit-G2: ${state} ${head} tier=NORMAL\nLows: 0\nMediums: 0`, user: { login: by, type: 'User' }, author_association: by === LOGIN ? 'OWNER' : 'COLLABORATOR', created_at: day(on), updated_at: day(edited) });
const node = ({ body, user, author_association: authorAssociation, created_at: createdAt, updated_at: updatedAt }) => ({ body, author: { login: user.login, __typename: 'User' }, authorAssociation, createdAt, updatedAt });

// { top, other }: the heads of #50 and #60, from the default branch at `main`.
const STANDS = {
  'at the same commit': (f, main) => { const top = commit(f, main, { 'own.js': 'own\n' }); return { top, other: top }; },
  'built on it': (f, main) => { const other = commit(f, main, { 'low.js': 'low\n' }); return { top: commit(f, other, { 'own.js': 'own\n' }), other }; },
  'merged in by hand': (f, main) => { const other = commit(f, main, { 'low.js': 'low\n' }); return { top: merge(f, commit(f, main, { 'own.js': 'own\n' }), other), other }; },
  'built on it before it moved on': (f, main) => { const lower = commit(f, main, { 'low.js': 'low\n' }); return { top: commit(f, lower, { 'own.js': 'own\n' }), other: commit(f, lower, { 'more.js': 'more\n' }) }; },
  'squashed since': (f, main) => { const lower = commit(f, commit(f, main, { 'low.js': 'low\n' }), { 'more.js': 'more\n' }); return { top: commit(f, lower, { 'own.js': 'own\n' }), other: commit(f, main, { 'low.js': 'low\n', 'more.js': 'more\n' }) }; },
  'squashed since, all in one file': (f, main) => { const lower = commit(f, commit(f, main, { 'low.js': 'low\n' }), { 'low.js': 'low\nmore\n' }); return { top: commit(f, lower, { 'low.js': 'low\nmore\nown\n' }), other: commit(f, main, { 'low.js': 'low\nmore\n' }) }; },
  'built further on the landing': (f, main) => { const top = commit(f, main, { 'own.js': 'own\n' }); return { top, other: commit(f, top, { 'more.js': 'more\n' }) }; },
  'beside it': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: commit(f, main, { 'low.js': 'low\n' }) }),
  'beside it, in one file': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: commit(f, main, { 'own.js': 'another\n' }) }),
  'commit not in this folder': (f, main) => ({ top: commit(f, main, { 'own.js': 'own\n' }), other: GONE }),
};

// The same pull request ({ comments, body }) with its own reviews naming tier `tier`. RISKY work boards only with the route lines, so both have them then.
const stamp = member => { const { model, effort } = pinFor(loadRegistry(), 'owner-claude', member); return `Route: host-verified ${model}/${effort} pin=owner-claude/${member}`; };
const tiered = ({ comments, body }, tier) => (tier === 'NORMAL' ? { comments, body } : { body: `${body}${stamp('BUILDER')}\n`,
  comments: comments.map(comment => (comment.user.login === LOGIN ? { ...comment, body: comment.body.replace('tier=NORMAL', `tier=${tier}\n${stamp('opus')}`) } : comment)) });

module.exports = { GONE, node, review, STANDS, tiered };
