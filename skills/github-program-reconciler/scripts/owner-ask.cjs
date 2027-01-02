'use strict';

// When auto-merge asks the owner: the one rule, used by the merge hold, the merge train's land and find, the
// eligibility check, the merge card and the programme sweep, so none of them says "lands by itself" where another
// asks. The failures it prevents: a train asked for every RISKY member though its review passed, a RISKY pull
// request that landed alone was said to wait for a card it never got, and a change the owner always wants to see
// could land with no question.
//
// A repository names what always asks in its programme file, `task_prs.ask_owner`: a list of { words, paths }, the
// words the owner chose and the path patterns they cover. AskList reads it, in one of three ways:
//   none    the file has no such key: the rule from before the list (a RISKY member of a train waits);
//   list    a reviewed pull request asks only when it touches an entry, by path or by word, or an always-ask path
//           (toolkit-auto-merge-eligible.cjs), whatever its tier, alone and in a train alike;
//   unread  anything else (an empty list, a wrong shape, a file that cannot be read): everything asks.
// Under a list no tier asks by itself, so a review must stand at the head that lands: without that, RISKY work
// nobody reviewed would land unseen, since only its tier asked before.
//
// A word is a line `Always ask: <the entry's words>` in the pull request's description or in a review verdict
// comment. It can only add an ask: words that name no entry ask too, and no line takes an ask away. A line that misses
// that shape but holds "always ask" and an entry's own words asks for that entry (AskList.said).
//
// This file reads nothing: its callers bring the facts (repo/scripts/toolkit-owner-ask.cjs for git and GitHub).

const { VERDICT, carryFloor, movedPast, newestVerdict, verdictFor } = require('./g2-verdict.cjs');
const { asDrawn, withoutComments } = require('./github-page.cjs');
const { commentAuthor } = require('./own-account.cjs');
const { standing, counted, writes } = require('./writer-standing.cjs');

const LIST_FILE = '.github/toolkit-programme.json';
const LIST_KEY = 'task_prs.ask_owner';
const MAX_ENTRIES = 12;
const MAX_PATHS = 40;
const MAX_WORDS = 100;
const MAX_PATTERN = 200;
// More wildcards than this in one pattern could take minutes to match a long path.
const MAX_STARS = 4;
const MAX_DEEP = 2;
// Paths and pull requests named in one reason.
const MOST_NAMED = 5;

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
// `text` without the characters of `marks` at its end, or at both. A pattern that ends in `+$` takes four times as long
// each time a long run in the middle doubles, and anybody can write a comment that holds one.
function trimmed(text, marks, { start = false } = {}) {
  let from = 0, to = text.length;
  while (to > from && marks.includes(text[to - 1])) to -= 1;
  while (start && from < to && marks.includes(text[from])) from += 1;
  return text.slice(from, to);
}
// Words as they are compared: letter case, spacing, markup and an end mark aside.
const fold = words => trimmed(String(words).normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/[*_`"]/g, '').replace(/\s+/g, ' ').trim(), ' .;,').toLowerCase();
// The same as single words, whatever signs stand between them.
const plainWords = text => ` ${fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
// A path as a reason names it: whoever opens a pull request picks its file names, so an odd one is not repeated.
const shown = file => (/^[\w.@+/-]{1,160}$/.test(file) ? file : 'a file with an unusual name');
const several = (names, most = MOST_NAMED) => `${names.slice(0, most).join(', ')}${names.length > most ? ` and ${names.length - most} more` : ''}`;

// Whether parsed JSON text names a member twice in one object, at any depth. Only called on text that
// parsed, so every string is closed.
function repeatsMember(text) {
  const objects = [];
  let wantKey = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      const keys = objects.at(-1);
      if (wantKey && keys) {
        const name = JSON.parse(text.slice(index, end + 1));
        if (keys.has(name)) return true;
        keys.add(name);
        wantKey = false;
      }
      index = end;
    } else if (char === '{') { objects.push(new Set()); wantKey = true; }
    else if (char === '[') { objects.push(null); wantKey = false; }
    else if (char === '}' || char === ']') { objects.pop(); wantKey = false; }
    else if (char === ',') wantKey = Boolean(objects.at(-1));
  }
  return false;
}

// Whether JSON text that parsed names a member like `ask_owner`, at any depth, however it is spelt. Names alone are read,
// so a note or a label that holds those words says nothing of a list; a member JSON.parse drops as a repeat counts.
const LIST_NAME = /^(?:always)?ask(?:the)?owners?(?:list)?$/;
const namesList = text => [...text.matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?/g)].some(([, name, colon]) => colon && LIST_NAME.test(JSON.parse(`"${name}"`).normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '')));
// The same of text that is no JSON, where names and values cannot be told apart, so any mention of it counts.
const mentionsList = text => /(?<![a-z])(?:always[\s_-]*)?ask[\s_-]*(?:the[\s_-]*)?owner/i.test(text.replace(/\\u([0-9a-f]{4})/gi, (whole, code) => String.fromCharCode(parseInt(code, 16))));

function wordsProblem(words) {
  if (typeof words !== 'string' || !words || words !== words.trim()) return 'its "words" must be one plain line of text';
  if (words.length > MAX_WORDS) return `its "words" are ${words.length} characters, over ${MAX_WORDS}`;
  // The line goes into a review verdict's header, which takes printable ASCII alone, and onto the owner's card.
  if (!/^[\x20-\x7e]+$/.test(words) || / {2}/.test(words) || /[`*<>[\]|"\\@_#]/.test(words) || !/[A-Za-z]/.test(words)) return 'its "words" must be plain words on one line, with no markup, quotes or @';
  return /[.;,]$/.test(words) ? 'its "words" must not end in a full stop, comma or semicolon' : null;
}

function patternProblem(pattern) {
  if (typeof pattern !== 'string' || !pattern || pattern !== pattern.trim() || /[\p{C}\p{Zl}\p{Zp}]/u.test(pattern)) return 'each path must be a line of text';
  const name = `path ${JSON.stringify(pattern.slice(0, 80))}`;
  if (pattern.length > MAX_PATTERN) return `${name} is over ${MAX_PATTERN} characters`;
  if (pattern.startsWith('!')) return `${name} starts with "!": the list takes no exceptions`;
  if (/[\\{}]/.test(pattern)) return `${name} holds a backslash or a brace: write each path out with forward slashes`;
  if (pattern.startsWith('/') || pattern.endsWith('/') || pattern.split('/').some(part => part === '' || part === '.' || part === '..')) return `${name} must be a path inside the repository (a folder's files are folder/**)`;
  const stars = pattern.match(/\*+/g) || [];
  if (stars.length > MAX_STARS || stars.filter(run => run.length > 1).length > MAX_DEEP) return `${name} has more than ${MAX_STARS} wildcards, or more than ${MAX_DEEP} "**"`;
  return null;
}

// Why `value` is no list, or null. An entry is named by its place and never by its text, which may be anything.
function listProblem(value) {
  if (!Array.isArray(value)) return `${LIST_KEY} must be a list`;
  if (!value.length) return `${LIST_KEY} is empty: name at least one entry, or take the key out`;
  if (value.length > MAX_ENTRIES) return `${LIST_KEY} has ${value.length} entries, over ${MAX_ENTRIES}`;
  const seen = new Set();
  for (const [at, entry] of value.entries()) {
    const which = `${LIST_KEY} entry ${at + 1}`;
    if (!only(entry, ['words', 'paths'])) return `${which} must hold "words" and "paths" and nothing else`;
    const words = wordsProblem(entry.words);
    if (words) return `${which}: ${words}`;
    if (seen.has(fold(entry.words))) return `${which}: another entry has the same words`;
    seen.add(fold(entry.words));
    if (!Array.isArray(entry.paths) || !entry.paths.length) return `${which} must name at least one path`;
    if (entry.paths.length > MAX_PATHS) return `${which} names ${entry.paths.length} paths, over ${MAX_PATHS}`;
    for (const pattern of entry.paths) {
      const problem = patternProblem(pattern);
      if (problem) return `${which}: ${problem}`;
    }
    if (new Set(entry.paths).size !== entry.paths.length) return `${which} names a path twice`;
  }
  return null;
}

// A repository's always-ask list, as its programme file has it.
class AskList {
  #rule; #problem; #entries;

  constructor({ rule, problem = null, entries = [] }) {
    this.#rule = rule;
    this.#problem = problem;
    // The matcher is the risk-tier list's, so one pattern means one thing in both.
    const matcher = entries.length ? require('../../../repo/scripts/toolkit-risk-tier.cjs') : null;
    this.#entries = Object.freeze(entries.map(entry => Object.freeze({ words: entry.words, paths: Object.freeze([...entry.paths]), key: fold(entry.words), plain: plainWords(entry.words),
      patterns: Object.freeze(entry.paths.map(pattern => matcher.globToRegExp(pattern, { ignoreCase: true }))) })));
  }

  static none() { return new AskList({ rule: 'none' }); }
  static unread(problem) { return new AskList({ rule: 'unread', problem }); }

  // The list a programme file's `task_prs.ask_owner` value makes; undefined is a file without the key.
  static of(value) {
    if (value === undefined) return AskList.none();
    const problem = listProblem(value);
    if (problem) return AskList.unread(problem);
    try { return new AskList({ rule: 'list', entries: value }); } catch { return AskList.unread('its path patterns could not be read'); }
  }

  // The list in the programme file's text; null is a repository with no such file.
  static read(text) {
    if (text === null) return AskList.none();
    if (typeof text !== 'string') return AskList.unread('its text could not be read');
    const body = text.replace(/^\uFEFF/, '');
    let file;
    try { file = JSON.parse(body); } catch { return mentionsList(body) ? AskList.unread('it is not valid JSON') : AskList.none(); }
    // Only a file that names a list is held to its shape: every other answers as it did before there were lists. One under a name spelt another way or in another place is a list
    // nobody can read, never none.
    if (!namesList(body)) return AskList.none();
    if (!isObject(file)) return AskList.unread('it is not a JSON object');
    if (repeatsMember(body)) return AskList.unread('it names one member twice');
    if (!isObject(file.task_prs) || file.task_prs.ask_owner === undefined) return AskList.unread(`it names an always-ask list somewhere other than ${LIST_KEY}`);
    return AskList.of(file.task_prs.ask_owner);
  }

  get rule() { return this.#rule; }
  get problem() { return this.#problem; }
  // Each entry's words, in the list's order.
  get words() { return this.#entries.map(entry => entry.words); }

  // The words of every entry a path is under. A name Windows reads as another one (a dot or space at its end) counts
  // as both.
  covering(file) {
    const clean = this.#entries.length ? require('../../../repo/scripts/toolkit-risk-tier.cjs').normalizePath(file) : file;
    return this.#entries.filter(({ patterns }) => patterns.some(pattern => pattern.test(file) || pattern.test(clean))).map(entry => entry.words);
  }

  // The entry an `Always ask:` line names, by its words, or null.
  named(words) { return this.#entries.find(entry => entry.key === fold(words))?.words ?? null; }

  // The words a text asks for: what its `Always ask:` lines give, and each entry a near miss of one names. That is a line
  // that holds both "always ask" and the entry's words, or one below a line that says "always ask" and names no entry (a
  // heading, "Always ask for these"), up to the next heading of its level. The entry's words may run on from one line of a
  // paragraph into the next, or stand on the line above one that says "always ask" and nothing else (over a blank line where
  // they are a heading). Unsure, it asks. The adjective in a sentence ("the always-ask list") is no ask, so a review may name
  // the entries, but where that sentence says that the change touches one, and not the list or the code that reads it.
  said(text) {
    const near = new Set();
    for (const plain of this.#entries.length ? readings(text) : []) {
      let below = 0, above = NO_LINE;
      for (const line of linesOf(plain)) {
        if (!line.trim()) { if (!above.level) above = NO_LINE; continue; }
        const words = plainWords(line);
        const found = [...line.matchAll(NEAR)], touched = found.some(match => match[1] && this.#touchesOne(line, match));
        const asks = found.some(match => !match[1] || startsThere(line, match.index));
        const level = /^\s*(#{1,6})\s/.exec(line)?.[1].length ?? 0;
        if (level && level <= below) below = 0;
        const here = asks || touched || below > 0, bare = asks && BARE.test(words), both = here || above.asks ? plainWords(`${above.line} ${line}`) : ' ';
        const named = this.#entries.filter(({ plain: entry }) => (here && words.includes(entry)) || (above.words.includes(entry) ? bare : both.includes(entry)));
        for (const entry of named) near.add(entry.words);
        // A bare one may ask for the line above and for a list below it.
        if (bare || ((asks || (touched && line.trimEnd().endsWith(':'))) && !named.length)) below = Math.min(below || 6, level || 6);
        above = { line, words, level, asks: asks || touched };
      }
    }
    return [...askedWords(text), ...near];
  }

  // Whether the adjective of `match` (NEAR) describes an entry that `line` says the change touches (TOUCHES).
  #touchesOne(line, match) {
    const from = Math.max(0, match.index - MAX_TOUCHES), said = TOUCHES.exec(line.slice(from, match.index));
    if (!said || !startsThere(line, from + said.index) || !(said[1].toLowerCase() === 'touche' ? TOUCHED : CHANGED).test(match[1])) return false;
    const next = match.index + match[0].length, after = line.slice(next, next + 2 * MAX_WORDS);
    // An entry may be called "Tests".
    return !READS_IT.test(after) || this.#entries.some(({ plain }) => plainWords(after).startsWith(plain));
  }

  // The entries under which none of `files` is.
  empty(files) {
    const met = new Set();
    for (const file of files) { if (met.size === this.#entries.length) break; for (const words of this.covering(file)) met.add(words); }
    return this.words.filter(words => !met.has(words));
  }
}

// The words each `Always ask:` line of a text gives. Read wide, since a line can only add an ask: `Always ask me:` and
// `Always ask the owner:` too, in any letter case, after any kind of line break, inside code or a comment, and after
// whatever signs, list number, tick box, HTML or label (`Note:`) come before it. In a sentence of its own ("We always
// ask: is it safe?") the words follow another word, and that is no such line.
//
// The text is read as GitHub draws it, without its comments and tags, and once more with the comments in it, so a line
// counts whether a reader sees it or not. Every step takes time in step with the text's length.
const TAG = /<(?:[/?]?|!(?!--))[a-z[][^<>]{0,200}>/gi;
// The tags that start a new line on the page.
const BREAK = /<[/]?(?:br|hr|p|div|details|summary|blockquote|pre|[uod]l|li|d[td]|table|t(?:head|body|foot|r|d|h)|h[1-6])(?![a-z0-9])[^<>]{0,200}>/gi;
// Each way a browser ends a comment, which Markdown alone would read on past (`--!>`, `--->`); `<!-->` is whole.
const COMMENT_END = /(?<!<!-?)--!?>/g;
const LETTER = /[\p{L}\p{N}]/u;
// "Always ask" however it goes on; group 1 where it is the adjective, by its hyphen and the thing it describes.
const NEAR = /(?<!\p{L})always[\s*_`-]*(?:(?:,\s*)?please[\s*_`,-]*)?asks?(?!\p{L})((?<=-asks?)[\s*_`]+(?:lists?|entr(?:y|ies)|paths?|rules?|lines?|words?|files?|changes?|work|pull|merge|train|kind|check|reader|question)(?!\p{L}))?/giu;
const ASKS = /always[\s*_-]*asks?(?:[\s*_()-]+(?:me|us|the|owner|user|for|about|first))*[\s*_`()]*:/giu;
// What stands right before that adjective where a sentence starts by saying that the change touches such an entry, and how
// much of the line before it is looked at. "Nothing here touches one" and "It never touches one" start otherwise.
const TOUCHES = /(?<!\p{L})(?:(?:this|it|the)\s+(?:(?:change|commit|branch|work|pr|pull request)\s+)?(?:also\s+)?)?(touche|change)[sd][\s*_`]+(?:an?|the|one|two|three|\d{1,2})[\s*_`]+$/iu;
const MAX_TOUCHES = 60;
// The things that say so when they are touched, or changed: who changes the always-ask list, its files or its rules works on
// Toolkit's own code. And what makes even an entry or a path that code ("an always-ask path check").
const TOUCHED = /(?:entr(?:y|ies)|paths?|rules?|lines?|words?|files?|changes?|work)$/iu;
const CHANGED = /(?:entr(?:y|ies)|paths?)$/iu;
const READS_IT = /^[\s*_`]+(?:lists?|read(?:ers?|ing)|check(?:s|ers?|ing)?|tests?|match(?:ers?|ing)|code)(?!\p{L})/iu;
const NO_LINE = Object.freeze({ line: '', words: ' ', level: 0, asks: false });
// A line, as plainWords gives it, that says "always ask" and nothing else.
const BARE = /^ (?:please )?always (?:please )?asks? (?:(?:please|first|me|us|the|owner|user) )*$/;
// Whether what stands before `at` in a line is no word of the same sentence.
function startsThere(line, at) {
  for (let index = at - 1; index >= 0; index -= 1) {
    if (':;.!?|)]>-\u2013\u2014'.includes(line[index])) return true;
    if (LETTER.test(line[index])) return false;
  }
  return true;
}
const linesOf = text => asDrawn(text).normalize('NFKC').replace(/\p{Cf}/gu, '').split(/\r\n|[\n\r\u0085\u2028\u2029\v\f]/);
function wordsIn(text) {
  return linesOf(text).flatMap(line => {
    const asks = [...line.matchAll(ASKS)].filter(match => startsThere(line, match.index));
    // An entry's words hold no "|", which ends a table's cell.
    return asks.map((match, at) => line.slice(match.index + match[0].length, asks[at + 1]?.index).split('|', 1)[0]);
  });
}
// The ways it is read: as drawn with a tag as a space and as nothing, and with the comments in it.
function readings(text) {
  const written = String(text ?? '').replace(BREAK, '\n'), seen = withoutComments(written.replace(COMMENT_END, ' -->'));
  return [seen.replace(TAG, ' '), seen.replace(TAG, ''), written.replace(TAG, ' ')];
}
// Read as written as well as with its comments out, so not as the page shows it: one more word read here only asks more.
function askedWords(text) {
  const [spaced, joined, whole] = readings(text);
  const found = new Map();
  for (const words of [...wordsIn(spaced), ...wordsIn(joined), ...wordsIn(whole).map(words => withoutComments(words).split(/--!?>/, 1)[0])]) {
    const said = trimmed(words.replace(/\s+/g, ' '), ' *_`', { start: true });
    // One line read two ways is one line.
    const key = fold(said).replace(/ /g, '');
    if (!found.has(key)) found.set(key, said);
  }
  return [...found.values()];
}

const verdictOf = comment => VERDICT.exec(String(comment?.body || '').split(/\r?\n/)[0]);

// The words the review verdicts of a pull request's writers name, whichever head they were for and whatever came
// after: a later verdict or description never takes one back.
function verdictWords(list, comments) {
  const said = comment => (verdictOf(comment) ? list.said(comment.body) : []);
  return counted(comments, comment => said(comment).length > 0).flatMap(said);
}
// Whether the newest verdict of `comments` is a FAIL that still counts, `verdict` being the one at the head (verdictFor), or null.
const failedLast = (comments, verdict) => (verdict ? verdict.verdict !== 'PASS' && !verdict.carry : newestVerdict(comments)?.verdict === 'FAIL');
// Why a review by another account that can write here holds the landing of `head`, or null: it failed the pull request,
// and nothing answered it since. Only a PASS written after it does, by that writer or by `account` (own-account.cjs): one of
// `head` itself, or, where the FAIL is of another commit, one of that commit, of a later one, or of one of `head`'s line where
// that line was written anew without the failed one. `older(one, other)` says whether the first commit is an older one of the
// second's line, and one it cannot tell leaves the FAIL standing. Two of one moment, or with no time to read, are not told apart.
// Another account's PASS still never stands as a review (toolkit-owner-ask.cjs PullAsk). The failure it prevents: a change a
// teammate failed after our own review passed it landing with nobody told.
function failedByOther(comments, head, account, older) {
  const verdicts = (Array.isArray(comments) ? comments : []).map(comment => ({ comment, by: commentAuthor(comment)?.toLowerCase(), match: verdictOf(comment) })).filter(({ match }) => match);
  const later = (passed, failed) => passed === failed || (older(passed, failed) === false && (older(failed, passed) === true || older(passed, head) === true));
  const answered = fail => {
    const since = verdicts.filter(({ comment, by, match }) => match[1] === 'PASS' && (account.wrote(comment) || by === fail.by)
      && Date.parse(comment.created_at) > Date.parse(fail.comment.updated_at || fail.comment.created_at)).map(({ match }) => match[2]);
    // One of `head` settles it whatever else was reviewed, so it comes before any question of which commit is older.
    return since.includes(head) || (fail.match[2] !== head && since.some(passed => later(passed, fail.match[2])));
  };
  const left = verdicts.filter(entry => entry.match[1] === 'FAIL' && !account.wrote(entry.comment) && !answered(entry));
  // One who can write here for certain comes before one nobody could read, which stops the reader.
  const open = left.find(({ comment }) => standing(comment) === 'writer') || left.find(({ comment }) => writes(comment));
  return open ? `${commentAuthor(open.comment)} failed it at ${open.match[2].slice(0, 7)}, and no later review answers that` : null;
}
const askLine = words => `Always ask: ${words}`;

// One reason a merge asks: what kind, the entry's words, the path, the member pull request it comes from (null for the
// pull request itself), why in words, and the step that comes before asking the owner (or null).
const reason = ({ kind, entry = null, path = null, member = null, why, first = null, late }) => Object.freeze({ kind, entry, path, member, why, first, ...(late && { late }) });

// What the list's paths give for one pull request: `hits` are { entry, path, moved, empty }, `moved` the name a listed
// file got that no entry covers and `empty` whether the entry covers no file once this lands.
function pathReasons(hits, member = null) {
  const entries = [...new Set(hits.map(hit => hit.entry))];
  return entries.map(entry => {
    const own = hits.filter(hit => hit.entry === entry);
    const moved = own.filter(hit => hit.moved).map(hit => `${shown(hit.path)} is now ${shown(hit.moved)}`);
    const notes = [...(moved.length ? [`${several(moved)}, which no entry covers: update the list next`] : []), ...(own.some(hit => hit.empty) ? ['the entry covers no file any more once this lands: update the list next'] : [])];
    return reason({ kind: 'list', entry, path: own[0].path, member, why: `it touches "${entry}" on the always-ask list (${several([...new Set(own.map(hit => shown(hit.path)))])})${notes.length ? `; ${notes.join('; ')}` : ''}` });
  });
}

function wordReasons(list, words, member = null) {
  const found = new Map();
  for (const said of words) {
    const entry = list.named(said);
    if (entry) found.set(entry, reason({ kind: 'word', entry, member, why: `its description or a review marks it "Always ask: ${entry}"` }));
    else if (!found.has(null)) found.set(null, reason({ kind: 'word', member, why: 'its description or a review has an "Always ask:" line that names no entry of the always-ask list' }));
  }
  return [...found.values()];
}

// Whether one landing asks the owner, and every reason why.
class OwnerAsk {
  #rule; #reasons;

  constructor(rule, reasons) {
    this.#rule = rule;
    this.#reasons = Object.freeze([...reasons]);
  }

  // The answer for one landing at one head, from facts already read:
  //   list             its repository's AskList;
  //   autoMerge        the repository's task auto-merge switch, `autoMergeReason` why it is off;
  //   always           the always-ask paths it changes, [{ path, why }] (toolkit-auto-merge-eligible.cjs);
  //   risky            the members the rule without a list waits for;
  //   pulls            each pull request in it, [{ member, hits, always, words, review }]: `member` its number, null
  //                    for the landing itself; `review` why no review stands at its head, { why, first }, or null;
  //                    `unread` what of it could not be read, where that is all there is to say, and `first` the step for it;
  //   unread           what could not be read, [{ why, first, member }].
  static judge({ list, autoMerge = 'after-gates', autoMergeReason = null, always = [], risky = [], pulls = [], unread = [] }) {
    const found = [];
    if (autoMerge !== 'after-gates') found.push(reason({ kind: 'off', why: `task auto-merge is off here${autoMergeReason ? ` (${autoMergeReason})` : ''}` }));
    for (const hit of always) found.push(reason({ kind: 'always', path: hit.path, why: `${hit.path}: ${hit.why}` }));
    if (list.rule === 'none') {
      if (risky.length) found.push(reason({ kind: 'risky', why: `RISKY members wait for the owner's merge card: ${risky.map(number => `#${number}`).join(', ')}` }));
      return new OwnerAsk('none', found);
    }
    if (list.rule === 'unread') {
      const members = pulls.map(pull => pull.member).filter(member => member !== null && member !== undefined);
      const said = { kind: 'unread', why: `the always-ask list (${LIST_FILE} on the default branch) could not be read: ${list.problem}`, first: 'run it again; where the list itself is wrong, correct it in a pull request of its own' };
      found.push(...(members.length ? members : [null]).map(member => reason({ ...said, member })));
      return new OwnerAsk('unread', found);
    }
    for (const { member = null, hits = [], always: paths = [], words = [], review = null, unread: missing = null, first = null } of pulls) {
      if (missing) found.push(reason({ kind: 'unread', member, why: missing, first }));
      found.push(...paths.map(hit => reason({ kind: 'always', path: hit.path, member, why: `it changes ${hit.path}: ${hit.why}` })));
      found.push(...pathReasons(hits, member), ...wordReasons(list, words, member));
      if (review) found.push(reason({ kind: 'review', member, why: `no review stands at its head: ${review.why}`, first: review.first || null }));
    }
    found.push(...unread.map(entry => reason({ kind: 'unread', ...entry })));
    return new OwnerAsk('list', found);
  }

  // One entry of `pulls` for a pull request read from a listing: `pull` is { files, files_whole, comments, body }, `light` whether
  // files are all LIGHT ones, `account` the signed-in account, whose reviews alone stand (own-account.cjs; none given
  // counts every writer's), and `carries(from, head)` whether a PASS at an earlier commit stands (g2-verdict.cjs movedPast).
  // This read has no commits, so it cannot tell which of two reviewed ones is the older.
  // `train` is given for a train's own pull request: its members' reviews cover its files, so only its words and a failed
  // review of it are left to say.
  static fromListing({ list, member = null, head, pull, light, account = null, carries, train = false }) {
    const entry = { member };
    if (!pull) return { ...entry, unread: 'the pull request could not be read' };
    if (!train && pull.files_whole !== true) return { ...entry, unread: `it changes more than the ${pull.files.length} files this read lists` };
    try {
      const own = account ? account.ownComments(pull.comments) : pull.comments;
      const verdict = verdictFor(own, head, { carryFloor });
      const words = [...list.said(pull.body), ...verdictWords(list, pull.comments)];
      const other = account && failedByOther(pull.comments, head, account, () => 'unknown');
      if (train) return { ...entry, words, review: failedLast(own, verdict) ? { why: 'its newest review failed' } : other && { why: other } };
      const moved = verdict ? null : movedPast(own, head, carries);
      const stands = verdict ? verdict.verdict === 'PASS' || verdict.carry !== null : moved ? moved.carried === true : light(pull.files);
      return { ...entry, hits: pull.files.flatMap(path => list.covering(path).map(words => ({ entry: words, path }))), words,
        review: stands ? other && { why: other } : { why: verdict ? `its newest review at ${head.slice(0, 7)} failed` : moved ? `its last review was at ${moved.from.slice(0, 7)}` : `no review names ${head.slice(0, 7)}` } };
    } catch (error) {
      if (error.code !== 'WRITER_UNREAD') throw error;
      return { ...entry, unread: error.message };
    }
  }

  get rule() { return this.#rule; }
  get asks() { return this.#reasons.length > 0; }
  get reasons() { return this.#reasons; }
  // The member pull requests that ask by themselves, lowest first.
  get members() { return [...new Set(this.#reasons.map(entry => entry.member).filter(member => member !== null))].sort((a, b) => a - b); }
  // Each reason in words, a member's under its number.
  get lines() { return this.#reasons.map(({ member, why }) => (member === null ? why : `#${member}: ${why}`)); }
  toJSON() { return { rule: this.#rule, asks: this.asks, reasons: this.#reasons }; }
}

module.exports = Object.freeze({ AskList, LIST_FILE, LIST_KEY, OwnerAsk, askLine, askedWords, failedByOther, failedLast, listProblem, repeatsMember, several, shown, verdictWords, wordsProblem });
