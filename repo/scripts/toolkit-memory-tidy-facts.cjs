'use strict';

// What memory tidy reads from a note's own text, and the programme facts it compares notes with.
// Pure readers, plus the two default fact readers the tidy owner object takes by injection.
//
// - tiesOf: every `Works around:` tie in a note, anywhere in a line (outside inline code and fenced
//   blocks), in one exact ASCII form; any other `Works around` mention is counted as unread. The
//   failure it prevents: a tie written mid-line (the shape agents write) read as no tie, so a note
//   that works around a fixed bug is never flagged.
// - bodyNew and readProblem: whether a note's body says more than its description, and whether an
//   agent's `read` quote comes from the body. The failure it prevents: verdicts written from the
//   index descriptions alone, with no note opened.
// - controllerNamed, lanesNamed, missingPaths: the earlier controller writers and epochs, lane counts
//   and missing Toolkit paths a note names. The failure it prevents: a note that contradicts the
//   current holder, lane setting or release keeps steering later chats.
// - notesLinked: the notes a MEMORY.md line links in any form but a plain one. The failure it prevents:
//   such a line reported as pointing at no note, or left behind when its note goes.
// - repeatedNotes and lineRepeats: the notes whose words are largely in another note, and what a
//   MEMORY.md line's words are largely in. The failure it prevents: the same facts kept twice, one
//   copy going stale unnoticed. They are hints for the agent, never a reason to remove by themselves.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Control and format characters (zero-width, direction and byte-order marks), line and paragraph
// separators, surrogates and private-use characters.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}]/u;
const TIES_PER_NOTE = 5;
const NAMED_PER_FLAG = 10;
const QUOTE_WORDS = 6;
const QUOTE_MAX = 240;
// One tie at a `Works around` mention: optional bold close, one space, an optional owner/repo, the
// issue, an optional short parenthetical, an optional Toolkit version, then the end of the tie (a
// space, punctuation, a closing bracket or the line end).
const TIE_AT = /Works around:(?:\*\*)? (?:([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100}))?#([1-9][0-9]{0,6})(?: \([\x20-\x27\x2a-\x7e]{1,120}\))?(?:, Toolkit [0-9]{1,4}\.[0-9]{1,5}\.[0-9]{1,6})?(?=[ \t.;,)]|$)/y;
// A further issue on a tie's clause ("#12 and #13", "#12; #13", "#12 (and #13)", "#12 and 13"): a tie
// reads one issue, so the rest counts as unread instead of being dropped without a word. The clause
// is the tie itself and the line after it, up to a sentence end (a full stop before a space or the
// line end) or the next `Works around` mention.
const ISSUE_REF = /#[0-9]/;
const JOINED_NUMBER = /^[ \t]*[,;]?[ \t]*(?:and|or|plus|&|\+|\/)[ \t]*[0-9]/i;
const CLAUSE_END = /\.(?=\s|$)|Works around\b/;
const TIE_BEFORE = /[ \t*(>-]/;
const FENCE = /^ {0,3}(?:```|~~~)/;
const EPOCH = /\bepoch ([0-9]{1,6})\b/gi;
const HOLDER = /^[A-Za-z0-9._-]{1,100}$/;
// Two notes are close when at least 3 spans of 4 words, and 4 in 10 of the smaller's spans, are in both;
// a line repeats a text that holds 3 in 4 of its telling words (3 letters or more, or a number), of at
// least 4.
const SPAN_WORDS = 4;
const SPANS_SHARED = 3;
const SPAN_SHARE = 0.4;
const LINE_WORDS = 4;
const LINE_SHARE = 0.75;
// Lane phrases and the value each names: "2 lanes", "5 live lanes", "5-lane cap", "live_lanes ... 9",
// "lanes ... uncapped". Bounded gaps, one sentence and one line at most.
const LANE_PHRASES = Object.freeze([
  [/\b([0-9]{1,3})(?: live)? lanes?\b/gi, match => Number(match[1])],
  [/\b([0-9]{1,3})-lane cap\b/gi, match => Number(match[1])],
  [/\blive_lanes\b[^.\n]{0,40}?\b([0-9]{1,3}|uncapped)\b/gi, match => (match[1].toLowerCase() === 'uncapped' ? 'uncapped' : Number(match[1]))],
  [/\blanes?\b[^.\n]{0,40}?\buncapped\b/gi, () => 'uncapped'],
]);

const fold = text => String(text).replace(/\s+/g, ' ').trim();
// Words as a reader counts them (runs of non-space), for the 6-word minimum.
const words = text => (fold(text).match(/\S+/g) || []);
// Words compared without case: each run of letters (any script, with their marks) and digits, so a
// word edge is wherever a letter or digit meets anything else (a space, punctuation, a dash or a
// slash). Padded so a match is whole words.
const plainWords = text => String(text).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
const padded = list => ` ${list.join(' ')} `;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unique = list => [...new Set(list)].slice(0, NAMED_PER_FLAG);

// The note's body: its text after the frontmatter (the whole text when it has none).
function bodyOf(text) {
  return String(text).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
}

// Every tie in a note: { ties: [{ repository: 'owner/repo' or null, issue }], unread }. Up to 5
// distinct ties; a `Works around` mention in any other form, on a line holding an invisible
// character, or past the fifth tie, and a further issue on a tie's clause, count as unread.
function tiesOf(text) {
  const ties = [];
  const seen = new Set();
  let unread = 0;
  let fenced = false;
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (FENCE.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const open = line.replace(/`[^`]*`/g, span => ' '.repeat(span.length));
    const clean = !INVISIBLE.test(line);
    for (const mention of open.matchAll(/Works around\b/g)) {
      const at = mention.index;
      TIE_AT.lastIndex = at;
      const found = clean && (at === 0 || TIE_BEFORE.test(open[at - 1])) ? TIE_AT.exec(open) : null;
      if (!found) { unread += 1; continue; }
      const after = open.slice(at + found[0].length);
      const end = CLAUSE_END.exec(after);
      const clause = `${found[0].slice(found[0].indexOf(`#${found[3]}`) + found[3].length + 1)}${end ? after.slice(0, end.index) : after}`;
      if (ISSUE_REF.test(clause) || JOINED_NUMBER.test(after)) unread += 1;
      const tie = { repository: found[1] ? `${found[1]}/${found[2]}` : null, issue: Number(found[3]) };
      const key = `${tie.repository || ''}#${tie.issue}`;
      if (seen.has(key)) continue;
      if (ties.length >= TIES_PER_NOTE) { unread += 1; continue; }
      seen.add(key);
      ties.push(tie);
    }
  }
  return { ties, unread };
}

// The texts a quote must not come from, as padded plain words: the note's description and name, and
// its MEMORY.md lines (link markup read as its text), which load in every chat without the note.
const knownTexts = (front, indexLines = []) => [front && front.description, front && front.name, ...indexLines.map(line => String(line).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'))]
  .filter(Boolean).map(item => padded(plainWords(item)));

// Whether the body holds any 6-word span that is not in the description, name or index lines (each
// such span is itself a quote readProblem accepts).
function bodyNew(text, front, indexLines = []) {
  const list = words(bodyOf(text));
  const known = knownTexts(front, indexLines);
  for (let at = 0; at + QUOTE_WORDS <= list.length; at += 1) {
    const span = padded(plainWords(list.slice(at, at + QUOTE_WORDS).join(' ')));
    if (span.trim() && !known.some(item => item.includes(span))) return true;
  }
  return false;
}

// Why an agent's `read` quote does not show the note was opened: 'description-only' (the body says
// nothing beyond its description, so read is null), 'missing' (no usable quote of 6 words or more),
// 'not-in-body' (not word for word in the body), 'mid-word' (in the body, but starting or ending
// inside a word), 'known' (inside the description, name or index lines), or null when it stands.
function readProblem(read, text, front, isNew, indexLines = []) {
  if (!isNew) return read === null ? null : 'description-only';
  if (typeof read !== 'string' || read.length > QUOTE_MAX || /[\r\n\t]/.test(read) || INVISIBLE.test(read) || words(read).length < QUOTE_WORDS) return 'missing';
  const own = padded(plainWords(read));
  const body = bodyOf(text);
  if (!fold(body).includes(fold(read))) return 'not-in-body';
  if (!padded(plainWords(body)).includes(own)) return 'mid-word';
  if (knownTexts(front, indexLines).some(item => item.includes(own))) return 'known';
  return null;
}

// The earlier writers and epochs a text names, given the parent's holder and epoch. A text that names
// the current holder names none (a takeover pointer may name its predecessor). Writers are the
// holder's form with another trailing number.
function controllerNamed(text, { holder, epoch }) {
  if (typeof holder !== 'string' || !HOLDER.test(holder)) return [];
  const value = String(text);
  if (new RegExp(`(?<![A-Za-z0-9_.-])${escape(holder)}(?![A-Za-z0-9_])`).test(value)) return [];
  const stem = /^(.+)-([0-9]{1,6})$/.exec(holder);
  const writers = stem
    ? [...value.matchAll(new RegExp(`(?<![A-Za-z0-9_.-])${escape(stem[1])}-([0-9]{1,6})(?![A-Za-z0-9_])`, 'g'))].filter(match => Number(match[1]) !== Number(stem[2])).map(match => match[0])
    : [];
  const epochs = Number.isSafeInteger(epoch) ? [...value.matchAll(EPOCH)].filter(match => Number(match[1]) !== epoch).map(match => `epoch ${Number(match[1])}`) : [];
  return unique([...unique(writers), ...unique(epochs)]);
}

// The lane phrases a text names whose value differs from `lanes` (a count; a note naming the retired 'uncapped'
// always differs), in text order.
function lanesNamed(text, lanes) {
  const value = String(text);
  const found = [];
  for (const [pattern, valueOf] of LANE_PHRASES) {
    for (const match of value.matchAll(pattern)) if (valueOf(match) !== lanes) found.push({ at: match.index, text: fold(match[0].replace(/`/g, '')) });
  }
  return unique(found.sort((a, b) => a.at - b.at).map(item => item.text));
}

// The Toolkit paths a text names that the release at `root` lacks. `pattern` is the anchored Toolkit
// path pattern; wildcards and placeholders (a path followed by /<, /*, /{ and the like, or ending in a
// one-letter name such as repo/tests/x) are skipped.
function missingPaths(text, root, pattern) {
  const scan = new RegExp(`(?<![A-Za-z0-9._/-])${pattern.source.replace(/^\^/, '').replace(/\$$/, '')}`, 'g');
  const value = String(text);
  const out = [];
  for (const match of value.matchAll(scan)) {
    const next = value[match.index + match[0].length];
    if (next && /[/<*{[$%]/.test(next)) continue;
    const named = match[0].replace(/\.+$/, '');
    const parts = named.split('/');
    if (!pattern.test(named) || parts.includes('..') || parts[parts.length - 1].length < 2) continue;
    if (!fs.existsSync(path.join(root, ...parts))) out.push(named);
  }
  return unique(out);
}

// The notes among `notes` ({ file, link_name }) that a MEMORY.md line links in a form other than a plain
// `](name.md)`: a leading ./, a #section, a title, or an encoded or spaced name; and by [[name]] where the
// line holds no other link (beside one, a [[name]] is only a mention, unless `mentions` asks for those).
function notesLinked(line, notes, { mentions = false } = {}) {
  const names = new Map();
  for (const note of notes) for (const name of [note.file, note.link_name, note.file.replace(/\.md$/, '')]) if (name) names.set(name.toLowerCase(), note.file);
  const targets = [...String(line).matchAll(/\]\(([^)]*)\)/g)].map(match => {
    const target = match[1].trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, '').replace(/^<(.*)>$/, '$1').replace(/[?#].*$/, '').replace(/^(?:\.\/)+/, '');
    try { return decodeURIComponent(target); } catch { return target; }
  }).filter(target => /\.md$/i.test(target));
  const wiki = mentions || !/\]\(|:\/\//.test(line) ? [...String(line).matchAll(/\[\[([^\]\n]{1,120})\]\]/g)].map(match => match[1].trim()) : [];
  return [...new Set([...targets, ...wiki].map(name => names.get(name.toLowerCase())).filter(Boolean))];
}

// The notes whose words are largely in another note of the same folder: a Map of file to the other
// files, closest first. `notes` is [{ file, text, front }]; the description and body are read, a path or
// address as one word (two notes that name the same file are not close for that alone).
function repeatedNotes(notes) {
  const spans = notes.map(note => {
    const out = new Set();
    for (const part of [(note.front && note.front.description) || '', bodyOf(note.text)]) {
      const list = plainWords(part.replace(/\S*\/\S*/g, item => item.replace(/[^\p{L}\p{N}]+/gu, '')));
      for (let at = 0; at + SPAN_WORDS <= list.length; at += 1) out.add(list.slice(at, at + SPAN_WORDS).join(' '));
    }
    return out;
  });
  const holders = new Map();
  spans.forEach((set, at) => { for (const span of set) { if (!holders.has(span)) holders.set(span, []); holders.get(span).push(at); } });
  const out = new Map();
  spans.forEach((set, at) => {
    const shared = new Map();
    for (const span of set) for (const other of holders.get(span)) if (other !== at) shared.set(other, (shared.get(other) || 0) + 1);
    const close = [...shared].filter(([other, count]) => count >= SPANS_SHARED && count >= SPAN_SHARE * Math.min(set.size, spans[other].size)).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (close.length) out.set(notes[at].file, unique(close.map(([other]) => notes[other].file)));
  });
  return out;
}

// The words of a text or line that tell it apart: 3 letters or more, or a number; links left out.
const tellingWords = text => new Set(plainWords(String(text).replace(/\]\([^)]*\)/g, ']').replace(/\bhttps?:\S+/g, ' ')).filter(word => word.length >= 3 || /\p{N}/u.test(word)));

// What holds most of a MEMORY.md line's telling words: the names of `sources` ([{ name, words }], the
// words as tellingWords gives them), in their order.
function lineRepeats(line, sources) {
  const own = [...tellingWords(line)];
  if (own.length < LINE_WORDS) return [];
  return unique(sources.filter(source => own.filter(word => source.words.has(word)).length >= LINE_SHARE * own.length).map(source => source.name));
}

// The default reader of the parent's holder and epoch for the repository at `main`
// (programme.cjs ownerParentHolder): { holder, epoch }, null with no parent document; throws when
// the programme cannot be read (governance off included).
function readProgramme(main) {
  return require('../../skills/github-program-reconciler/scripts/programme.cjs').ownerParentHolder(main);
}

// The default reader of this computer's live lanes for the repository at `main`
// (toolkit-controller-settings.cjs liveLanes): a count from 1 to 9 (Toolkit's default 9, with no settings file or
// no number the owner said), null for a settings file that cannot be used, or undefined where the checkout has
// no remote, so no settings belong to it.
function readLiveLanes(main) {
  const result = spawnSync('git', ['-C', main, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8', windowsHide: true });
  const url = result.status === 0 ? result.stdout.trim() : '';
  if (!url) return undefined;
  const repositoryId = require('./toolkit-repository-identity.cjs').repositoryIdForCanonicalRemote(url);
  const named = /([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(url.replace(/:/g, '/'));
  return require('./toolkit-controller-settings.cjs').liveLanes({ repositoryId, repository: named ? `${named[1]}/${named[2]}`.toLowerCase() : '' });
}

module.exports = Object.freeze({ INVISIBLE, TIES_PER_NOTE, bodyOf, tiesOf, bodyNew, readProblem, controllerNamed, lanesNamed, missingPaths, notesLinked, repeatedNotes, tellingWords, lineRepeats, readProgramme, readLiveLanes });
