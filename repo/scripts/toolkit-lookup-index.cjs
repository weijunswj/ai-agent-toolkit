'use strict';

// The lookup's ranking (toolkit-lookup.cjs): which existing records are closest to a text, by words.
// Standard word ranking (BM25) with three choices measured on this repository's own records: a title
// counts three times, English word endings are dropped, and a newer record is lifted by up to half,
// fading to nothing over a month. Pure: no files, network or clock (the caller passes the time).
//
// Only the searched text is split into words, with the platform's own word splitter, so any language
// works. Records are kept as plain text and scanned for those words, so nothing worked out here is saved.

// English words that say nothing about a topic. Words of other languages simply weigh little where they are
// common, because the ranking counts how many records hold a word.
const COMMON = new Set(('a about actually after again all already also am an and any are aren\'t as at basically be because been before being btw but by can can\'t cannot could did didn\'t do does '
  + 'doesn\'t doing don\'t dont done each earlier either else etc even ever every few for from genuinely get gets getting go goes going gonna got had has have having he her here hers him his how i i\'d i\'ll '
  + 'i\'m im i\'ve if in into is isn\'t it it\'s its just know let let\'s like look lot make makes making many may maybe me might more most much must my need needs no nor not now of oh ok '
  + 'okay on one ones only or other our out over please pls probably put really right said same say says see seem seems she should so some something still such sure take than that that\'s the their them then there '
  + 'these they thing things think this those though to too u up upon us use used using very want wants was way we well were what what\'s when where whether which while who whose why will with would '
  + 'wouldn\'t yes yeah yet you you\'re your yours').split(' '));
const SPLITTER = new Intl.Segmenter('en', { granularity: 'word' });
// Scripts written without spaces: a word there has no edge to look for, so it is found anywhere.
const UNSPACED = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const ENDINGS = /(?:ies|ied|ing|ers|er|ed|es|e|s|y)$/;
// More words than this add time and no meaning: the first ones of a long message are kept.
const QUERY_WORDS = 64;

const TITLE_WEIGHT = 3;
const SATURATION = 1.2;
const LENGTH_SHARE = 0.75;
const NEW_LIFT = 0.5;
const NEW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// One spelling of every letter, so a full-width or curly-quoted text matches; plain ASCII needs none of it.
const BEYOND_ASCII = /[^\x00-\x7f]/;
const plain = text => (BEYOND_ASCII.test(text) ? text.normalize('NFKC').replace(/[\u2018\u2019]/g, '\'') : text).toLowerCase();
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A word without its English ending, so `closing`, `closed` and `close` are one word.
function stem(word) {
  const bare = word.replace(/'s?$/, '');
  if (!/^[a-z]+$/.test(bare) || bare.length < 4) return bare;
  const ending = ENDINGS.exec(bare);
  let cut = ending && bare.length - ending[0].length >= 3 && !/ss$/.test(bare) ? bare.slice(0, -ending[0].length) : bare;
  if (ending && cut !== bare && /([bdfglmnprt])\1$/.test(cut) && cut.length > 3 && /^(?:ing|ed|er|ers)$/.test(ending[0])) cut = cut.slice(0, -1);
  return cut;
}

// The words of `text` that say what it is about, each once, in order.
function topicWords(text) {
  const words = new Map();
  for (const { segment, isWordLike } of SPLITTER.segment(plain(String(text ?? '')))) {
    if (!isWordLike || COMMON.has(segment)) continue;
    const word = stem(segment);
    if ((word.length < 2 && !UNSPACED.test(word)) || words.has(word)) continue;
    words.set(word, segment);
  }
  return [...words.keys()];
}

// How often a query's words stand in plain text: count(text) gives a Map of word to times.
class WordFinder {
  #ascii; #any; #words; #known = new Map();

  constructor(words) {
    this.#words = new Set(words);
    const unspaced = words.filter(word => UNSPACED.test(word)).map(escaped);
    // Any word that begins like one of the query's and goes on with at most an ending; stem() decides.
    const spaced = words.filter(word => !UNSPACED.test(word)).sort((a, b) => b.length - a.length).map(word => (/^[a-z]+$/.test(word) ? `${word}[a-z]{0,4}` : escaped(word)));
    this.#ascii = spaced.length ? new RegExp(`(?<![a-z0-9])(?:${spaced.join('|')})(?![a-z0-9])`, 'g') : null;
    this.#any = new RegExp([...(spaced.length ? [`(?<![\\p{L}\\p{N}])(?:${spaced.join('|')})(?![\\p{L}\\p{N}])`] : []), ...unspaced].join('|'), 'gu');
  }

  count(text) {
    const counts = new Map();
    if (!text) return counts;
    const pattern = BEYOND_ASCII.test(text) ? this.#any : this.#ascii;
    if (!pattern) return counts;
    for (const found of plain(text).match(pattern) || []) {
      let word = this.#known.get(found);
      if (word === undefined) { word = [found, stem(found)].find(form => this.#words.has(form)) || null; this.#known.set(found, word); }
      if (word !== null) counts.set(word, (counts.get(word) || 0) + 1);
    }
    return counts;
  }
}

// One topic's search. Each record's words are counted once, however often it is ranked.
class TopicSearch {
  #words; #finder; #counted = new WeakMap();

  constructor(topic) {
    this.#words = topicWords(topic).slice(0, QUERY_WORDS);
    this.#finder = new WordFinder(this.#words);
  }

  #counts(record) {
    let counts = this.#counted.get(record);
    if (!counts) {
      counts = this.#finder.count(record.text);
      for (const [word, count] of this.#finder.count(record.title)) counts.set(word, (counts.get(word) || 0) + TITLE_WEIGHT * count);
      this.#counted.set(record, counts);
    }
    return counts;
  }

  // `records` ([{ title, text, at }]) closest to the topic first: [{ record, score }], only those that share a
  // word. `at` (epoch ms, or null for a record with no time of its own) decides the lift for a new one.
  rank(records, { nowMs }) {
    if (!this.#words.length) return [];
    const holding = new Map(this.#words.map(word => [word, 0]));
    const hits = [];
    let total = 0;
    for (const record of records) {
      const length = TITLE_WEIGHT * record.title.length + record.text.length;
      total += length;
      const counts = this.#counts(record);
      if (!counts.size) continue;
      for (const word of counts.keys()) holding.set(word, holding.get(word) + 1);
      hits.push({ record, counts, length });
    }
    const average = total / records.length || 1;
    const weight = new Map([...holding].map(([word, holds]) => [word, Math.log(1 + (records.length - holds + 0.5) / (holds + 0.5))]));
    return hits.map(({ record, counts, length }) => {
      let score = 0;
      for (const [word, count] of counts) score += weight.get(word) * (count * (SATURATION + 1)) / (count + SATURATION * (1 - LENGTH_SHARE + LENGTH_SHARE * length / average));
      const age = Number.isFinite(record.at) ? Math.max(0, nowMs - record.at) / DAY_MS : Infinity;
      return { record, score: score * (1 + NEW_LIFT * Math.max(0, 1 - age / NEW_DAYS)) };
    }).sort((a, b) => b.score - a.score || (b.record.at || 0) - (a.record.at || 0));
  }
}

module.exports = Object.freeze({ QUERY_WORDS, TopicSearch, stem, topicWords });
