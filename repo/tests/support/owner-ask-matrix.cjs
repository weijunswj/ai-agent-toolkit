'use strict';

// When task auto-merge asks the owner, as one table: each kind of change, alone and in a merge train, in a
// repository with no always-ask list, with one, and with one that cannot be read. Every cell is one merge judged by
// the merge hold's own final pass on Claude Code and on Codex. The failures it prevents: a RISKY pull request asked in
// a train and not alone, a listed change landing with no question, and a list nobody can read letting anything land.
// The rows run in three test files (toolkit-owner-ask-*.test.cjs) so each stays within its time budget; each says
// which rows it runs, and the last checks that every row is run.

const test = require('node:test');

const { scene, listed, commit, merge, waits, lands, at, programme, PLAIN } = require('./train-owner-scene.cjs');

const LIST = [{ words: 'Who can sign in', paths: ['auth/**'] }, { words: 'The second file', paths: ['c.txt'] }];
const UNREAD = /always-ask list \(\.github\/toolkit-programme\.json on the default branch\) could not be read: task_prs\.ask_owner is empty/;
const LANDS = null;
const WORD = 'Always ask: Who can sign in';

// The pull request alone: one commit of `files` on the default branch, reviewed there as `tier` unless null.
const alone = (files, tier, body = PLAIN) => s => {
  at(s, commit(s.f, s.f.git('rev-parse', 'main'), files), [1, 2], body);
  s.comments[50] = tier ? [s.verdict(50, tier, s.head)] : [];
};
const asBuilt = () => {};
const gone = '0123456789'.repeat(4);

// Each row: the train it uses, what makes the change so (alone, in a train; null where there is no such merge), and
// what each cell answers: LANDS, or the reason the refusal gives. `none` and `list` are [alone, train].
const ROWS = {
  'reviewed, nothing listed, NORMAL': { kind: 'normal', alone: alone({ 'b.txt': 'x\n' }, 'NORMAL'), train: asBuilt, list: [LIST[0]], none: [LANDS, LANDS], listed: [LANDS, LANDS] },
  'reviewed, nothing listed, RISKY': { kind: 'risky', alone: alone({ 'setup-tool.txt': 'x\n' }, 'RISKY'), train: asBuilt, list: LIST, none: [LANDS, /is a merge train that lands RISKY #2/], listed: [LANDS, LANDS] },
  'touches an entry by its path': { kind: 'normal', alone: alone({ 'c.txt': 'x\n' }, 'NORMAL'), train: asBuilt, list: LIST, none: [LANDS, LANDS],
    listed: [/always-ask list asks for \(it touches "The second file" on the always-ask list \(c\.txt\)/, /always-ask list: #2: it touches "The second file" on the always-ask list \(c\.txt\)/] },
  'touches an entry by its words': { kind: 'normal', alone: alone({ 'b.txt': 'x\n' }, 'NORMAL', `${PLAIN}${WORD}\n`), train: s => { s.bodies[1] = `${PLAIN}${WORD}\n`; }, list: [LIST[0]], none: [LANDS, LANDS],
    listed: [/its description or a review marks it "Always ask: Who can sign in"/, /#1: its description or a review marks it "Always ask: Who can sign in"/] },
  'an always-ask path of Toolkit\'s own': { kind: 'workflow', alone: alone({ '.github/workflows/ci.yml': 'name: ci\n' }, 'RISKY'), train: asBuilt, list: LIST,
    none: [/\.github\/workflows\/ci\.yml/, /\.github\/workflows\/ci\.yml/], listed: [/\.github\/workflows\/ci\.yml/, /\.github\/workflows\/ci\.yml/] },
  'no review at its head, not LIGHT': { kind: 'code', alone: alone({ 'b.js': 'x\n' }, null), train: s => { s.comments[1] = [{ ...s.verdict(1, 'NORMAL'), body: 'Looks fine to me.' }]; }, list: [LIST[0]],
    none: [LANDS, /no review verdict names the tier of #1/], listed: [/no review stands at its head/, /#1: no review stands at its head/] },
  'work outside its members': { kind: 'normal', alone: null, list: LIST,
    train: s => at(s, merge(s.f, commit(s.f, s.f.git('rev-parse', 'main'), { 'e.txt': 'tidy\n' }), s.heads[2]), [1]),
    none: [null, /holds changes no member's review covers/], listed: [null, /holds changes no member's review covers/] },
  'a folder behind GitHub': { kind: 'normal', alone: s => { alone({ 'b.txt': 'x\n' }, 'NORMAL')(s); s.main = gone; }, train: s => { s.main = gone; }, list: [LIST[0]],
    none: [/behind GitHub's/, /behind GitHub's/], listed: [/behind GitHub's/, /behind GitHub's/], unread: /behind GitHub's/ },
  'opened by another account': { kind: 'normal', alone: s => { alone({ 'b.txt': 'x\n' }, 'NORMAL')(s); s.user = 'teammate'; }, train: s => { s.user = 'teammate'; }, list: [LIST[0]],
    none: [/was opened by teammate/, /was opened by teammate/], listed: [/was opened by teammate/, /was opened by teammate/] },
  'no UAT: line': { kind: 'normal', alone: alone({ 'b.txt': 'x\n' }, 'NORMAL', 'Small tidy.\n'), train: s => { s.body = s.body.replace(/^UAT:.*$/m, ''); }, list: [LIST[0]],
    none: [/no UAT: line/, /no UAT: line/], listed: [/no UAT: line/, /no UAT: line/] },
  'task auto-merge off': { kind: 'normal', off: true, alone: alone({ 'b.txt': 'x\n' }, 'NORMAL'), train: asBuilt, list: [LIST[0]],
    none: [/approv/, /approv/], listed: [/approv/, /approv/], unread: /approv/ },
};

// Runs the table's rows named here, one test a row.
function rows(names) {
  for (const name of names) {
    const row = ROWS[name];
    test(`${name}: the same answer on both hosts, by list and by how it lands`, () => {
      for (const [state, value] of [['none', null], ['listed', row.list], ['unread', programme([])]]) {
        for (const [at, how] of ['alone', 'train'].entries()) {
          if (!row[how]) continue;
          const s = listed(scene(row.kind), value);
          row[how](s);
          const want = state === 'unread' ? row.unread || UNREAD : row[state][at];
          if (row.off) s.f.governed({ auto_merge: 'off' });
          try {
            const cell = `${name}, ${state}, ${how}`;
            if (want === LANDS) lands(s, cell); else waits(s, want, cell);
          } finally { if (row.off) s.f.governed({ auto_merge: 'after-gates' }); }
        }
      }
    });
  }
}

module.exports = { LIST, ROWS, rows };
