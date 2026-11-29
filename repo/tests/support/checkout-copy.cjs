'use strict';

// The one whole-checkout copy for tests. It leaves out Git data, installed packages, build output
// and the local scratch folders (.tmp and the n8n local folders) that other test files create and
// delete while a copy runs: a folder that disappears halfway through a copy fails it on Windows.

const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const LEFT_OUT = Object.freeze(['.git', 'node_modules', '_dist', '.tmp', '.n8n-local', '.n8n-workflow-backups']);

function checkoutCopyFilter(source) {
  const rel = path.relative(repoRoot, source).replace(/\\/g, '/');
  return !LEFT_OUT.some((name) => rel === name || rel.startsWith(`${name}/`));
}

function copyCheckout(target) {
  fs.cpSync(repoRoot, target, { recursive: true, filter: checkoutCopyFilter });
  return target;
}

module.exports = { LEFT_OUT, checkoutCopyFilter, copyCheckout };
