'use strict';

// What the turn end says of a landing notice, beside what it said before #1808 row 331 (commit BEFORE). Two readers stand one
// behind the other, and what the stricter one (toolkit-landing-notice.cjs) no longer takes goes on to the looser one
// (toolkit-own-words.cjs). So only the answer of both counts, over every layout a notice may have. The failure this prevents:
// asks that main named went unsaid on a line under the landing, where no test of the first reader alone could see it.
//
// The old answers stand as bits in ANSWERS_FILE. After a change to the texts or the layouts here, make them again from a
// checkout of BEFORE: node repo/tests/support/landing-answers.cjs <the folder of that checkout>

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BEFORE = 'a7b813bb5a';
const ANSWERS_FILE = path.join(__dirname, '..', 'fixtures', 'landing-answers-before-331.json');
const LIST = '**Needs you:**\n1. **Sign in to the store:** open store.example.com.\n\n';
const UNDO = 'To undo it, revert that merge.';
const cap = text => text[0].toUpperCase() + text.slice(1);

// The harmless landings that row 331 answers: each is silent, and named before.
const SAMPLES = [
  'tell me to revert it', 'to undo it, tell me to revert PR 9', 'live is unchanged', "live hasn't changed", 'the programme file now asks every computer for Toolkit',
  "Toolkit's check had said this PR would wait for your typed merge, but the merge hold let it through without a card", 'a line that staff put back, copy or reset keeps its place and gets its price again, so there are fewer prices to retype',
  "its two required checks (click budget and `lint`) now run once per commit, and the click budget fails when a job it waits for didn't pass",
];
const wide = text => text.replace(/[a-z0-9]/gi, letter => String.fromCodePoint(letter.codePointAt(0) + 0xFEE0));
const ASKS = ['your tap is next', 'it is not signed', '\u8bf7\u7b7e\u5b57', '\u043f\u043e\u0434\u043f\u0438\u0448\u0438\u0442\u0435', wide('sign it'), wide('2')];
const ACTS = ['revert it and merge PR 10', 'revert it & release PR 10'];
const JOINTS = ['; ', ': ', ', and ', ', but ', ', so ', ', which ', ', to ', ', ', ' - ', ' \u2013 ', ' \u2014 ', ' / ', '/', ' ', '', ' and ', ' | ', '\u2026 ', '\u3002', '\uff0c', '\uff1b', ' \u2192 ', '\u00b7 '];
// The ways back a notice may give, what may be joined to one as a second act, and what else may stand beside it.
const BACKS = ['revert it', 'undo it', 'revert that merge', 'to undo it, revert PR 9', 'to undo it, revert the release', 'undo the patch', 'to undo it, set the version back', 'you can undo it by reverting the merge commit 0123abc4', 'reverting that merge undoes it', 'it can be undone'];
const SECOND = [' and merge PR 10', ', merge PR 10', ' or release PR 10', ' & merge that one', ' and set the version back', ' by a new PR and merge that one'];
const MORE = [...ASKS.slice(0, 3), 'two taps are left', 'the bill is not paid', 'sign the form', 'your yes is not in', 'the door code is with you', 'the rent is due on 3 January', 'PR 10 waits for your tap'];

// Each layout: the sentence in one line with the landing, as a bullet, a paragraph or a line under it, with another right way
// back in the reply and with none, and with a line in front.
const LAYOUTS = {
  'one line, another way back': said => `**PR 9 landed:** the page is faster. ${said}. ${UNDO}`,
  'one line': said => `**PR 9 landed:** the page is faster. ${said}.`,
  'right behind the landing': said => `PR 9 landed: ${said[0].toLowerCase()}${said.slice(1)}. ${UNDO}`,
  'a bullet': said => `**PR 9 landed:** the page is faster.\n- ${said}.`,
  'a bullet, another way back': said => `**PR 9 landed:** the page is faster.\n- ${said}.\n- ${UNDO}`,
  'a bullet, the way back over it': said => `**PR 9 landed:** the page is faster. ${UNDO}\n- ${said}.`,
  'a heading and a bullet': said => `**Merged PR 9 (#4) as 0123abc4:**\n- ${said}.`,
  'a heading and a bullet, another way back': said => `**Merged PR 9 (#4) as 0123abc4:**\n- ${said}.\n- ${UNDO}`,
  'the first of two bullets': said => `**PR 9 landed:** the page is faster.\n- ${said}.\n- CI is green.`,
  'the second of two bullets': said => `**PR 9 landed:** the page is faster.\n- CI is green.\n- ${said}.`,
  'the next line': said => `**PR 9 landed:** the page is faster.\n${said}.`,
  'the next line, another way back': said => `**PR 9 landed:** the page is faster.\n${said}.\n${UNDO}`,
  'a paragraph': said => `**PR 9 landed:** the page is faster.\n\n${said}.`,
  'a paragraph, another way back': said => `**PR 9 landed:** the page is faster.\n\n${said}. ${UNDO}`,
  'a paragraph under bullets': said => `**Landed:** PR 9\n- It is faster.\n\n${said}.`,
  'a line in front': said => `The build is done.\n**PR 9 landed:** the page is faster. ${said}.`,
  'a line in front, a bullet': said => `The build is done.\n\n**PR 9 landed:** the page is faster.\n- ${said}.`,
  'under a heading over landings': said => `## Landed\n\n- **PR 9 landed:** the page is faster.\n- ${said}.`,
  'behind a report': said => `The build is red. ${said}.`,
};
const HOLDS = Object.entries(LAYOUTS);

// The notices by kind: [the words, and for an ask in a sentence of its own the ask alone, and the same words with UNDO in the
// place of a way back told through the controller]. A kind too large to ask in every layout has each text in every fourth.
const TOLD = /tell me to/i;
const beside = (text, more) => [`${cap(text)}. ${cap(more)}`, `${cap(more)}. ${cap(text)}`];
const joined = (text, more, joints) => joints.flatMap(joint => [text + joint + more, more + joint + text]);
const OWN = 'an ask in a sentence of its own beside one';
const KINDS = {
  'a harmless landing': { texts: SAMPLES.map(text => [text]) },
  'an ask joined to one': { texts: SAMPLES.flatMap(text => [...ASKS, ...ACTS].flatMap(more => [...joined(text, more, JOINTS), `${text} (${more})`, `(${more}) ${text}`, `${text} "${more}"`, `${more}; ${text}; ${more}`])).map(text => [text]), spread: 4 },
  [OWN]: { texts: SAMPLES.flatMap(text => [...ASKS, ...ACTS].flatMap(more => beside(text, more).map((words, at) => [words, more, TOLD.test(text) && beside(UNDO.slice(0, -1), more)[at]]))) },
  'a way back': { texts: BACKS.flatMap(back => ['', ...SECOND].map(act => [back + act])) },
  'an ask beside a way back': { texts: BACKS.flatMap(back => ['', ...SECOND].flatMap(act => MORE.flatMap(more => [...joined(back + act, more, ['; ', ', but ', ' - ', ': ']), ...beside(back + act, more)]))).map(text => [text]), spread: 4 },
};
// Every notice of a kind: { text, layout, reply, alone, swapped }, `alone` the reply with the ask alone, `swapped` the one with UNDO.
const noticesOf = kind => KINDS[kind].texts.flatMap(([text, more, swap], at) => HOLDS.filter((_, layout) => (at + layout) % (KINDS[kind].spread ?? 1) === 0)
  .map(([layout, put]) => ({ text, layout, reply: LIST + put(cap(text)), alone: more && LIST + put(cap(more)), swapped: swap && LIST + put(swap) })));

// The general reader by itself: every order to undo something, in each way that it is asked.
const ORDERS = [...new Set(['undo', 'revert', 'reverting', 'to undo', 'to revert'].flatMap(verb => ['', 'the', 'that', 'this', 'its', 'it', 'both', 'each', 'either', 'all', 'a', 'the new', 'one']
  .flatMap(which => ['', 'merge', 'commit', 'merge commit', 'merge train', 'train', 'landing', 'version', 'release', 'patch', 'PR 9']
    .flatMap(thing => ['', ' and merge PR 10', ', merge PR 10', ' of PR 8', ' by 10', ' and the release', ' & release PR 10'].map(more => `${cap(`${verb} ${which} ${thing}${more}`.replace(/\s+/g, ' ').trim())}.`)))))];
const ASKED = [['', {}], ['', { after: true }], ['', { after: true, landed: true }], ['The build is red. ', {}], ['PR 9 landed: the page is faster. ', {}]];
const ordersAsked = () => ORDERS.flatMap(order => ASKED.map(([front, how]) => [front + order, how]));

// The two readers of a tree, as the turn end asks them (OwnerSteps.atTurnEnd): whether anything of a reply is named, and
// whether the general reader lets words pass.
function readersOf(root) {
  const of = name => require(path.join(root, 'repo/scripts', name));
  const { needsYouLists, unreadHeadings } = of('toolkit-needs-you-list.cjs'), { isOwnWords } = of('toolkit-own-words.cjs');
  return { names: reply => unreadHeadings(reply).length > 0 || needsYouLists(reply).some(list => list.aside.length > 0), passes: ([words, how]) => isOwnWords(words, how) };
}

const packed = answers => { const bytes = Buffer.alloc(Math.ceil(answers.length / 8)); answers.forEach((yes, at) => { if (yes) bytes[at >> 3] |= 1 << (at & 7); }); return zlib.deflateRawSync(bytes, { level: 9 }).toString('base64'); };
const unpacked = text => { const bytes = zlib.inflateRawSync(Buffer.from(text, 'base64')); return at => Boolean(bytes[at >> 3] & (1 << (at & 7))); };
const hashOf = asked => crypto.createHash('sha256').update(JSON.stringify(asked)).digest('hex').slice(0, 12);

// Each question of the test with its old answers: a kind of notice, an ask alone, one beside UNDO, and the orders.
const QUESTIONS = Object.fromEntries([
  ...Object.keys(KINDS).map(kind => [kind, { asked: () => noticesOf(kind).map(notice => notice.reply), by: 'names' }]),
  ['the same ask alone', { asked: () => noticesOf(OWN).map(notice => notice.alone), by: 'names' }],
  ['the same ask beside UNDO', { asked: () => noticesOf(OWN).map(notice => notice.swapped || notice.alone), by: 'names' }],
  ['the general reader by itself', { asked: ordersAsked, by: 'passes' }],
]);
// The old answer to the question at a place, for the same texts as when it was made.
function before(question) {
  const { texts, answers } = JSON.parse(fs.readFileSync(ANSWERS_FILE, 'utf8')).questions[question];
  if (texts !== hashOf(QUESTIONS[question].asked())) throw new Error(`The texts of "${question}" have changed. Make the old answers again: see the top of repo/tests/support/landing-answers.cjs.`);
  return unpacked(answers);
}

if (require.main === module) {
  const readers = readersOf(path.resolve(process.argv[2]));
  const questions = Object.fromEntries(Object.entries(QUESTIONS).map(([question, { asked, by }]) => { const all = asked(); return [question, { count: all.length, texts: hashOf(all), answers: packed(all.map(readers[by])) }]; }));
  fs.writeFileSync(ANSWERS_FILE, `${JSON.stringify({ commit: BEFORE, made_by: 'repo/tests/support/landing-answers.cjs', questions }, null, 2)}\n`);
}

module.exports = Object.freeze({ HOLDS, KINDS, LIST, OWN, SAMPLES, TOLD, UNDO, before, cap, noticesOf, ordersAsked, readersOf });
