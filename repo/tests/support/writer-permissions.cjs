'use strict';

// Comments bound to a reader that answers each account's repository permission from `permissions` (login: admin,
// write, read or none, else 'read'), for a test that hands comments straight to a reader of records. One with no
// author gets a passer-by.
const path = require('node:path');
const { WriterStanding } = require(path.join(process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../../..'), 'skills/github-program-reconciler/scripts/writer-standing.cjs'));

const asked = (comments, permissions = {}) => new WriterStanding({ ask: login => ({ status: 200, json: { permission: permissions[login] || 'read', user: { login } } }) })
  .bind(comments.map(comment => (comment.user === undefined && comment.author === undefined ? { ...comment, user: { login: 'passer-by', type: 'User' } } : comment)));

module.exports = { asked };
