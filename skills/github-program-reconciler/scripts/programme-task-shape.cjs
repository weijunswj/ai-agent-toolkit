'use strict';

// One shape for every task page (the #1540 plan, section 5.4): under `# TASK`, `## WHY` with `###
// PROBLEM`, `### FIX` and `### IF WE SKIP`, then `## DONE WHEN` with at least one list row, and a
// top-level `Nearest child:` line naming the closest open task and why it does not fit. A page has no
// PLAN part: a plan lives in the evidence store and its link goes in one line under DONE WHEN once rows
// are set; until then that line reads `Not planned yet.`. A part nobody has written says `Not written
// yet.`, which the page check reports until it is written.
//
// Pure text functions over programme-page-layout.cjs's reader: `shapeProblems` names what a page lacks
// (the sweep's PAGE_SHAPE finding), and `taskPage` turns a task spec into the page `programme.cjs file`
// files, refusing a spec that lacks a part, holds a PLAN part, a secret, personal data or closing words.

const layout = require('./programme-page-layout.cjs');

const REQUIRED = Object.freeze(['PROBLEM', 'FIX', 'IF WE SKIP', 'DONE WHEN']);
const NOT_WRITTEN = 'Not written yet.';
const NOT_PLANNED = 'Not planned yet.';
const NEAREST = /^Nearest child:[ \t]*\S/;
const LIST_ROW = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/m;
// GitHub's closing words before an issue reference. A task page closes nothing; only a PR does.
const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)[ \t]*:?[ \t]+(?:[\w.-]+\/[\w.-]+)?#\d+/i;

// What a task page lacks, one plain line each (empty when it has the shape). `body` is the whole page;
// generated blocks are read past. A page that cannot be split names why.
function shapeProblems(body) {
  let split;
  try { split = layout.splitPage(String(body || '')); } catch (error) {
    if (error.code === 'PAGE_LAYOUT_HELD') return [`the page cannot be read in parts: ${error.reason}`];
    throw error;
  }
  const { specs } = split;
  const problems = [];
  // A ROWS block (the task's rows, set by the rows command) is its DONE WHEN rows.
  for (const part of REQUIRED) {
    if (part === 'DONE WHEN' && split.rows) continue;
    const text = specs.get(part)?.text || '';
    if (!text.trim()) problems.push(`no ${part} part`);
    else if (text.includes(NOT_WRITTEN)) problems.push(`${part} is not written yet`);
  }
  const doneWhen = specs.get('DONE WHEN')?.text || '';
  if (!split.rows && doneWhen.trim() && !doneWhen.includes(NOT_WRITTEN) && !LIST_ROW.test(doneWhen)) problems.push('DONE WHEN has no rows');
  if (!hasNearest(body)) problems.push('no `Nearest child:` line');
  return problems;
}

// True when the page has a top-level `Nearest child:` line with words after it.
function hasNearest(body) {
  return layout.markdownLines(String(body || '')).lines.some(line => line.top && NEAREST.test(line.text.replace(/\r$/, '')));
}

// The page `programme.cjs file` files for a task spec (Markdown with the parts as headings or bold
// labels, as people write them), or { refused: [reasons] }. The page is the spec laid out in the
// fixed order with `Not planned yet.` closing DONE WHEN; laying it out again gives the same bytes.
// `screen(text)` returns the secret and personal-data problems of a text (state.screenSecrets and the
// personal-data guard, supplied by the caller).
function taskPage(spec, { screen = () => [] } = {}) {
  const source = String(spec || '').replace(/\r\n?/g, '\n');
  const refused = [];
  let split;
  try { split = layout.splitPage(source); } catch (error) {
    if (error.code === 'PAGE_LAYOUT_HELD') return { refused: [`the spec cannot be read in parts: ${error.reason}`] };
    throw error;
  }
  if (split.specs.has('PLAN')) refused.push('the spec has a PLAN part: a task page has none; put the plan in the evidence store');
  if (split.specs.has('WHAT')) refused.push('the spec has a WHAT part: the problem and the fix say what the task is');
  if (CLOSING.test(source)) refused.push('the spec uses closing words on an issue (closes, fixes or resolves #n): only a pull request closes an issue');
  refused.push(...screen(source));
  const doneWhen = split.specs.get('DONE WHEN');
  // The plan line goes right under the rows: before a `Nearest child:` line written in DONE WHEN, else last.
  if (doneWhen && !doneWhen.text.includes(NOT_PLANNED)) {
    const text = doneWhen.text.replace(/(?:\n[ \t]*)+$/, '');
    const at = text.search(/^Nearest child:/m);
    split.specs.set('DONE WHEN', { text: at < 0 ? `${text}\n\n${NOT_PLANNED}\n` : `${text.slice(0, at).replace(/(?:\n[ \t]*)+$/, '')}\n\n${NOT_PLANNED}\n\n${text.slice(at)}\n` });
  }
  const body = layout.buildPage(split, [], null);
  refused.push(...shapeProblems(body));
  if (refused.length) return { refused };
  const again = layout.buildPage(layout.splitPage(body), [], null);
  if (again !== body) return { refused: ['the page did not lay out to the same text twice'] };
  return { body };
}

module.exports = Object.freeze({ REQUIRED, NOT_WRITTEN, NOT_PLANNED, shapeProblems, hasNearest, taskPage });
