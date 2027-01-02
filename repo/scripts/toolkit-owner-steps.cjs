'use strict';

// The owner's own steps that are not done yet, one list per repository (#1808 row 308): what a controller's
// **Needs you:** list asks the owner to do, such as a sign-in or a setting only they can change. The failure it
// prevents: a step named once in a reply was kept nowhere, so it scrolled away and was gone after the next turn, a
// compaction or a takeover, with nobody told it was never done.
//
// It works as the list of open questions does (toolkit-owner-questions.cjs), beside it on this computer and in the
// same kind of files (toolkit-numbered-files.cjs), under labels of its own: N3. Every item of a controller's Needs you
// list joins it (toolkit-needs-you-list.cjs), unless it is a question (the question list keeps those, or says it did
// not), one that only points at the app's question box, a start the reply check sends back (toolkit-owner-format.cjs
// asksToStart), or a step programme state holds (toolkit-owner-held-steps.cjs). What is unsure is kept: a step too many is closed by hand,
// one too few is lost.
//
// Two rules hold it together. A step is all of its item, code block and later paragraphs included, on one line with
// each line of code in backticks; an item is a step already kept only when all of that is the same, letter case
// included, or when it carries that step's own label, title and code: then the newest words stand. And a step programme
// state holds lives there alone: a copy kept before that is not shown meanwhile, and ends once programme state holds
// it no more. Where only its words say that it is that step ('worded', toolkit-owner-held-steps.cjs), a copy is kept
// aside and named to the controller once, with all its words: until a stop has said so (`unsaid`) it is not closed, and
// `step ready N3` makes it a step of its own (`apart`). So is one kept before programme state held it that says more than
// its title (saysMore), since what it says more goes with it. New words are judged again.
//
// A step without `own_words` was kept by Toolkit 3.348, with the words that stood after the list and, where programme
// state held it, no word on how. One rule for it (isOld): a stop names it once (`named`); its label alone gives it its new
// words, whatever the old ones held; and it closes with programme state's record only after it was named. The failure it
// prevents: old words with code in them came back as a second copy that no answer to the stop could settle, and a step
// taken for a held one closed with nobody told (PR 2360 review, December 2026). isOld and what asks it go once `step list`
// on every computer that ran Toolkit 3.348 holds no step kept before its next update.
//
// How it leaves: `step close N3`, with the owner's words, what the controller read, or why it is not needed, which
// stay in the chat. One that comes to wait on something else is put aside with `step wait N3 --on "<what>"`: it leaves
// the owner's list, every stop still names it to the controller, and after a day it is owed a look (waitedItems), so
// it is never forgotten there. It comes back with `step ready N3`, or by being on a Needs you list again.
//
// Accepted gaps: one numbered item is one step or one question, so a step written behind a question, or behind a step
// named by programme state's own title, goes with that one; and a step outside the numbered items is no step.

const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { NumberedFiles } = require('./toolkit-numbered-files.cjs');
const { closingQuestions, needsYouLists, otherLists, partsOf, unreadHeadings } = require('./toolkit-needs-you-list.cjs');
const merges = require('./toolkit-needs-you-merge.cjs');
const { isBlank, isOwnWords, tellsOnly } = require('./toolkit-own-words.cjs');
const { ownerFormat } = require('./toolkit-owner-format.cjs');
const { heldAs, saysMore } = require('./toolkit-owner-held-steps.cjs');
const { questionsIn } = require('./toolkit-owner-questions.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const SCHEMA = 'toolkit.owner-step.v1';
const DAY_MS = 24 * 60 * 60 * 1000;
// A step is kept and shown whole, never cut. The room is that of a merge waiting for the owner with its whole summary
// (toolkit-needs-you-merge.cjs), its gaps among it. The failure this prevents: such a step was over
// 1,000 characters, so the turn went back and the summary was cut to fit (#1808 row 324).
const TEXT_MAX = 3000;
// What a stop shows of the open steps in full; past it a step is named by its label and title, and `step list` shows it.
const STOP_BYTES = 6000;
const ON_MAX = 200;
// What the prompt line shows of one, and how many it names.
const NAME_MAX = 200;
const NAMED_MAX = 12;
const oneLine = text => String(text ?? '').replace(/[\s\x85]+/g, ' ').trim();
const cut = (text, max) => { const line = oneLine(text); return line.length > max ? `${line.slice(0, max - 3).trimEnd()}...` : line; };
const nameOf = number => `N${number}`;
const command = args => `node ${quotedPath(path.join(__dirname, 'toolkit-owed-check-hook.cjs'))} step ${args}`;
const CLOSE_ANY = `${command('close N<n> --answer "<the owner\'s words>"')} (or --read "<what you read>", or --because "<why it is not needed>")`;

// ---- a step's words ----

// Words in backticks.
const SPAN = /(?<!`)(`+)(?!`)(.*?[^`])\1(?!`)/g;
// Bold marks around words; the "**" of "releases/**" and the "__" of a name are no marks.
const BOLD = /(^|[\s(])(\*\*|__)(?=\S)(.+?)(?<=\S)\2(?=$|[\s).,:;!?])/g;
// Text on one line without its bold, what stands in backticks as it is. One far too long to keep is only put on one line.
function plain(text) {
  if (text.length > 2 * TEXT_MAX) return oneLine(text);
  const spans = [];
  const held = text.replace(/[\0\t\v\f\r\n\x85\u2028\u2029]/g, ' ').replace(SPAN, span => { spans.push(span); return `\0${spans.length - 1}\0`; });
  return oneLine(held).replace(BOLD, '$1$3').replace(/\0(\d+)\0/g, (mark, at) => spans[at]);
}
// A line of code in backticks, one more than it holds in a row.
function inTicks(code) {
  const ticks = '`'.repeat(1 + Math.max(0, ...(code.match(/`+/g) || []).map(run => run.length)));
  return ticks.length > 1 ? `${ticks} ${code} ${ticks}` : `\`${code}\``;
}
const codeOf = step => (step.match(SPAN) || []).join('\n');
const LABEL = /^N([1-9]\d{0,6})[ \t]*:[ \t]*/i;
// The parts of an item ({ text, code }) as { label, title, step, bare }: `step` is all of it on one line, without its label
// and bold, the place it stood under in brackets behind it and `bare` without that, and `title` its bold lead, or its
// words up to the first colon, or all of them.
function shapedStep(parts) {
  const words = parts.map(({ text, code }) => (code ? inTicks(text) : text));
  const all = plain(words.join(' '));
  const lead = /^\s*(\*\*|__)(.+?)\1/.exec(words[0] ?? '');
  const bare = all.replace(LABEL, '');
  const place = parts[0]?.place;
  const step = place && !bare.endsWith(`(${place})`) ? `${bare} (${place})` : bare;
  const bold = lead ? plain(lead[2]).replace(LABEL, '').replace(/[\s:.]+$/, '') : '';
  return { label: Number(LABEL.exec(all)?.[1]) || null, title: bold || bare.split(/:(?:\s|$)/)[0], step, bare };
}
const wholeStep = value => typeof value.step === 'string' && typeof value.title === 'string'
  && (value.waits === undefined || (typeof value.waits?.on === 'string' && Number.isFinite(Date.parse(value.waits.since))));
const isOld = entry => !entry.own_words;
// Whether no stop has named a step that must be: an old one, or one held for its words alone (`unsaid`).
const isUnnamed = entry => Boolean(entry.unsaid) || (isOld(entry) && !entry.named);
const isSame = (one, other) => one.normalize('NFC') === other.normalize('NFC');
// The words an old step holds behind `step`, or null when it is not that step with more behind it.
const closingWords = (entry, step) => (isOld(entry) && entry.step.startsWith(`${step} `) ? entry.step.slice(step.length + 1) : null);
const isOnlyOwnWords = words => !codeOf(words) && isOwnWords(words);
// Which of `entries` an item is, or null: the one with all its words, or with all but its place, else the one whose label, title and code it
// carries, or an old one by its label alone, else an old one that holds only the controller's own words behind it, but
// for one the reply has named already (`named`) or names in full (`said`), or the merge of the same pull request under the
// same title, which may come without its label where Toolkit printed its item anew.
function keptAs(entries, item, named, said) {
  const free = entries.filter(entry => !named.has(entry.number));
  return entries.find(entry => isSame(entry.step, item.step)) ?? free.find(entry => item.bare && isSame(entry.step, item.bare))
    ?? free.find(entry => item.label === entry.number && (isOld(entry) || (entry.title === item.title && codeOf(entry.step) === codeOf(item.step))))
    ?? free.find(entry => { const more = closingWords(entry, item.step); return more !== null && !said.includes(entry.step) && isOnlyOwnWords(more); })
    ?? free.find(entry => !item.label && !said.includes(entry.step) && isSame(entry.title, item.title) && merges.mergeIn(item) !== null && merges.mergeIn(entry) === merges.mergeIn(item)) ?? null;
}
// Whether an item says a step again in fewer words, whichever they are, or a merge's set layout without one of its
// sections, or with less said of its gaps and of the owner's testing; what is no word of a merge's own is not counted
// (toolkit-needs-you-merge.cjs written). As many or more words for the same step are the controller's to choose.
const inWords = text => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const fewer = (now, before) => inWords(now).length < inWords(before).length;
const isThinner = (entry, item) => merges.isShorter(entry, item) || fewer(merges.written(item.step), merges.written(entry.step))
  || merges.owedIn(entry.step).some((part, at) => fewer(merges.owedIn(item.step)[at], part)) || dropsAsk(entry.step, item.step);
// Whether an older section of a merge's step held a sentence that is no plain statement, and the newer words do not say it.
// Those sections went from the layout for what they tell of the merge, never for something the owner has to do.
const dropsAsk = (step, now) => merges.olderIn(step).flatMap(says => says.split(/(?<=[.!?])\s+/)).some(sentence => !tellsOnly(sentence) && !` ${inWords(now).join(' ')} `.includes(` ${inWords(sentence).join(' ')} `));
// Whether `step` says all of `words` again, in their order.
function saysAgain(step, words) {
  const now = inWords(step);
  let at = 0;
  return inWords(words).every(word => { at = now.indexOf(word, at) + 1; return at > 0; });
}
// The words a step gives up for an item's: all it said where the item is thinner, and an old one's when the controller
// has not seen them named or they were another step's; null for none.
function lostWords(entry, item) {
  if (isSame(entry.step, item.step)) return null;
  if (!isOld(entry)) return isThinner(entry, item) ? entry.step : null;
  const more = closingWords(entry, item.step);
  if (more === null) return isSame(entry.title, item.title) && entry.named ? null : entry.step;
  return entry.named || isOnlyOwnWords(more) ? null : more;
}
const lineOf = entry => `${nameOf(entry.number)}: ${entry.step}`;

// ---- items that are no step of this list ----

// An item that only points at the app's question box ("tap a button below"): the box holds the question, or the reply does.
const POINTS_AT_BOX = /^(?:please )?(?:tap|click|press|pick|choose|select|use|answer|reply)\b[^.;:,`]{0,60}\b(?:buttons?|box|choices?|options?|question|card)\b[^.;:,`]{0,20}\b(?:below|underneath|at the (?:end|bottom)(?: of this (?:turn|message|reply))?)[.!]?$/i;
// Whether another check keeps an item or sends it back: a question, or one of the reply's asks to start a gate
// (`starts`, ownerFormat.startAsks).
function keptElsewhere({ parts, title, bare }, starts) {
  const list = `**Needs you:**\n1. ${parts.filter(part => !part.code).map(part => part.text).join('\n')}`;
  return pointsAtBox({ title, bare }) || questionsIn(list).some(ask => ask.whole || ask.choose) || starts.has(parts);
}
const pointsAtBox = ({ title, bare }) => POINTS_AT_BOX.test(bare.slice(title.length).replace(/^[\s:.]+/, ''));

// What of a reply asks the owner something that no list holds: `asks`, a plain question behind the steps about something else
// than each of them, and `boxless`, an item that points at the app's box where neither the box nor the reply asks
// anything. `box` is the question in that box, or null. A question is about a step when it shares a word with it, or only
// points back ("Is that ok?"). The failures this prevents: "Shall I restart the shop server now?" behind a sign-in, and
// "Pick the colour: tap a button below" with no button, were on no list and named by nobody (#1808 rows 321 and 322).
const POINTS_BACK = new Set(`${'a an the to of for in on at by with from up out as if so and or but not no yes now then here there is are was were be been it its this that these those them they i me my we us our you your do does did done can could may might shall should will would want need have has had get got go going goes'}
  ${'what which how when where who why else any anything something everything all both each one first last next again already still yet just also ok okay fine good right ready sure clear work works thing step steps item list way time start try help know like think question please ahead look looks seem seems'}`.split(/\s+/));
const topicsOf = text => inWords(text.replace(/https?:\/\/\S+/g, ' ')).filter(word => !POINTS_BACK.has(word)).map(word => word.replace(/(?:ing|ed|es|s)$/, '').slice(0, 5));
function unheard(reply, box, lists) {
  const items = lists.flatMap(list => list.items);
  const closing = closingQuestions(reply, lists), asked = questionsIn(reply).filter(ask => ask.whole || ask.lettered);
  const known = new Set(topicsOf([...items.flat().map(part => part.text), box?.question ?? ''].join(' ')));
  const held = asked.map(ask => ` ${inWords(ask.question).join(' ')} `).join('|');
  return {
    asks: closing.filter(question => { const topics = topicsOf(question); return topics.length > 0 && !topics.some(word => known.has(word)) && !held.includes(` ${inWords(question.replace(/^\W*question(?: q?\d+)?\s*:/i, '')).join(' ')} `); }),
    boxless: box || asked.length || closing.length ? [] : items.map(shapedStep).filter(pointsAtBox).map(item => item.bare),
  };
}

// What an item says when nothing is asked ("Nothing right now.").
const NO_STEP = /^\W*(?:nothing|none|nobody|no (?:steps?|actions?|one))\b(?!.*\b(?:but|except|besides|other than|else|more)\b)[^.;:]*\W*$/i;

// The items of a reply's Needs you list that no other check keeps, each with `as`, how it is one of `held`, the owner
// steps programme state holds for `repository` (heldAs); and the steps among them.
function itemsIn(reply, held, repository) {
  const starts = ownerFormat.startAsks(reply);
  return needsYouLists(reply).flatMap(list => list.items).map(parts => ({ parts, ...shapedStep(parts) }))
    .filter(item => item.step && !keptElsewhere(item, starts)).map(item => ({ ...item, as: heldAs(item, held, repository) }));
}
const stepsIn = (reply, held = [], repository = '') => itemsIn(reply, held, repository).filter(item => !item.as);

class OwnerSteps {
  #files;
  #nowMs;
  #repository;
  constructor({ folder, repository = '', nowMs = Date.now() }) {
    this.#nowMs = nowMs;
    this.#repository = repository;
    this.#files = new NumberedFiles({ folder, letter: 'N', schema: SCHEMA, whole: wholeStep, nowMs });
  }
  static of(repository, deps = {}) { return new OwnerSteps({ folder: NumberedFiles.folderOf(repository, 'steps', deps.home), repository, nowMs: deps.nowMs }); }

  get folder() { return this.#files.folder; }

  // { open, waiting, elsewhere, unread }: the steps the owner can do now, the ones put aside and the copies of a step
  // programme state holds, oldest first, and the labels of those that could not be read, each of which may be open.
  read() {
    const { open, unread } = this.#files.read();
    const own = open.filter(entry => !entry.held);
    return { open: own.filter(entry => !entry.waits), waiting: own.filter(entry => entry.waits), elsewhere: open.filter(entry => entry.held), unread };
  }

  // Marks each kept step that programme state holds now, but for one made a step of its own, and closes one it held and
  // holds no more, once the controller knows of it. With what it holds not known (no list), nothing changes. Returns those
  // that could not be written ({ step, why }), which stay as they were until the next turn end.
  settle(held) {
    const failed = [];
    if (!Array.isArray(held)) return failed;
    const { open, waiting, elsewhere } = this.read();
    const each = (entries, change) => { for (const entry of entries) try { change(entry); } catch (error) { failed.push({ step: entry.step, why: error.code || 'error' }); } };
    each([...open, ...waiting].filter(entry => !entry.apart), entry => {
      const as = heldAs(entry, held, this.#repository);
      if (as) this.#files.save({ ...entry, held: true, ...(as === 'worded' || (saysMore(entry) && !merges.isMerge(entry)) ? { unsaid: true } : {}) });
    });
    each(elsewhere.filter(entry => !isUnnamed(entry) && !entry.lost && !heldAs(entry, held, this.#repository)), entry => this.close(entry.number));
    return failed;
  }

  // A stop has named `entries` to the controller, as they were read. Each is read again and marked only when it is still
  // the same: another chat may have closed it or given it new words since. Any other is named again.
  told(entries) {
    for (const read of entries) try {
      if (!isDeepStrictEqual(this.#files.load(read.number), read)) continue;
      const { unsaid, lost, ...entry } = read;
      this.#files.save(isOld(entry) ? { ...entry, named: true } : entry);
    } catch { /* named again at the next stop */ }
  }

  // The kept step an item is, or null.
  find(item, named = new Set(), said = []) {
    const { open, waiting, elsewhere } = this.read();
    return keptAs([...open, ...waiting, ...elsewhere], item, named, said);
  }

  // Keeps a step and returns it with its number; one already kept (`kept`) is back on the list, with its newest words.
  // `held` is how programme state holds it (heldAs), or null when that is not known: then the mark goes with new words alone.
  // `gone` are the words it gives up ([{ number, words }], with the number they stood under): it holds them as `lost` until a
  // stop has named them (told) or it says them again. The failure this prevents: a turn end that could not stop lost them unsaid.
  add({ label = null, title, step }, { kept = this.find({ label, title, step }), held = null, gone = [] } = {}) {
    if (step.length > TEXT_MAX) throw Object.assign(new Error('too long'), { code: 'TOO_LONG' });
    const same = kept?.step === step;
    const mark = Boolean(held ?? (same && kept.held));
    if (same && !gone.length && !kept.waits && kept.own_words && mark === Boolean(kept.held)) return kept;
    const said = same && kept.held && !isUnnamed(kept);
    const marks = { own_words: true, ...(mark ? { held: true } : {}), ...(mark && !said && (held === 'worded' || (same && kept.unsaid)) ? { unsaid: true } : {}) };
    if (!kept) return this.#files.add(() => ({ title, step, ...marks }));
    const { waits, held: marked, unsaid, named, lost: before = [], ...entry } = kept;
    const lost = [...before, ...gone].filter(({ words }) => !saysAgain(step, words));
    return this.#files.save({ ...entry, title, step, ...marks, ...(lost.length ? { lost } : {}) });
  }

  // Closes a step; false when none has that number. The words that closed it stay in the chat.
  close(number) { return this.#files.close(number, { kept: ({ title, step }) => ({ title, step }), blank: { title: '', step: '' } }); }

  // Puts a step aside until `on` is there, or back on the list with none; false when none has that number. A copy of a
  // step programme state holds is a step of its own from then on.
  wait(number, on = null) {
    const entry = this.#files.load(number);
    if (!entry || entry.closed_at) return false;
    const { waits, held, unsaid, ...rest } = entry;
    this.#files.save({ ...rest, ...(held ? { apart: true } : {}), ...(on ? { waits: { on, since: this.#files.now } } : {}) });
    return true;
  }

  // What a turn end does with the list: settles it with what programme state holds, keeps the steps its reply names, then
  // gives { open, waiting, unread, missing, dropped, added, relabelled, failed }: `missing`, those the owner does not see
  // in this reply; `dropped`, those open before it that a Needs you list in it left out; `added`, the ones it is the first
  // to name; `relabelled`, those it named under another one's label ({ entry, label }); `failed`, those that could not
  // be kept ({ step, why }); `taken`, those held aside that no stop has named yet, `summed`, those that are a merge
  // with its summary, and `aged`, the old ones on the list that none has; `replaced`, words that went for new or fewer
  // ones and that no stop has named yet ({ number, words }); `untold`, the steps all these are of (told); `thinner`, merges it shows with less than was kept; `blanks`, a merge's item that still has some ({ title, blanks });
  // and what of the reply may be the owner's and is in no step: `aside`, lines after a list, `headings`, those over a list
  // that is not read, and what it asks that no list holds (unheard). `box` is the question in the app's end-of-turn box.
  atTurnEnd({ reply, held = [], needsYou = false, box = null }) {
    const failed = this.settle(held);
    // With what programme state holds not known, a copy of it is the owner's to see.
    const now = () => { const { elsewhere, ...list } = this.read(); return Array.isArray(held) ? list : { ...list, open: [...list.open, ...elsewhere] }; };
    const before = now();
    const known = new Set([...before.open, ...before.waiting].map(entry => entry.number));
    const named = new Set(), added = [], relabelled = [], thinner = [];
    const items = itemsIn(reply, held, this.#repository);
    const said = items.map(item => item.step);
    for (const item of items) {
      try {
        const summed = this.#summedOf(item, held, named);
        // A copy with less of a merge's summary never takes its place, and each such wording is named once.
        if (item.as === 'sure' && summed && merges.isShorter(summed, item)) {
          named.add(summed.number);
          if (summed.thin !== item.step) thinner.push(this.#files.save({ ...summed, thin: item.step }));
          continue;
        }
        const kept = this.find(item, named, said) ?? summed;
        const twin = this.#twinOf(item, kept, named);
        const gone = [];
        for (const old of [kept, twin].filter(entry => entry && !named.has(entry.number))) {
          const words = lostWords(old, item);
          if (words !== null) gone.push({ number: old.number, words });
        }
        const keep = as => { const entry = this.add(item, { kept, held: as, gone }); if (twin) this.close(twin.number); return entry; };
        if (item.as && !kept?.apart) {
          // Nothing new is kept of one that is surely the held step; one that only reads so is, to be named only once.
          // But for a merge in its set layout: programme state holds its number alone, not what the owner reads there.
          if (item.as === 'sure' && !kept && !merges.isMerge(item)) continue;
          named.add(keep(item.as).number);
          continue;
        }
        const entry = keep(Array.isArray(held) ? false : null);
        if (!known.has(entry.number) && !named.has(entry.number)) added.push(entry);
        if (item.label && item.label !== entry.number) relabelled.push({ entry, label: item.label });
        named.add(entry.number);
      } catch (error) { failed.push({ step: item.step, why: error.code === 'TOO_LONG' ? `over ${TEXT_MAX} characters` : error.code || 'error' }); }
    }
    const list = now(), all = this.read(), lists = needsYouLists(reply);
    const taken = all.elsewhere.filter(isUnnamed), aged = list.open.filter(entry => !entry.held && isUnnamed(entry));
    const reworded = [...all.open, ...all.waiting, ...all.elsewhere].filter(entry => entry.lost);
    const missing = list.open.filter(entry => !named.has(entry.number));
    return {
      ...list, missing, added, relabelled, taken, aged, thinner, failed,
      replaced: reworded.flatMap(entry => entry.lost), untold: [...new Map([...taken, ...aged, ...reworded].map(entry => [entry.number, entry])).values()],
      blanks: items.map(({ title, step }) => ({ title, blanks: merges.blanksIn(step) })).filter(item => item.blanks.length),
      dropped: needsYou ? missing.filter(entry => known.has(entry.number)) : [],
      summed: all.elsewhere.filter(merges.isMerge),
      ...unheard(reply, box, lists),
      aside: lists.flatMap(found => found.aside),
      headings: [...new Set([...unreadHeadings(reply), ...otherLists(reply, lists).filter(({ list }) => itemsIn(list, null, this.#repository).some(item => !NO_STEP.test(item.bare))).map(({ heading }) => heading)])],
    };
  }

  // The merge with its summary that programme state holds as the step an item is too, by whatever title, or null: an item
  // that says less of it is named as thinner, never taken for all there was.
  #summedOf(item, held, named) {
    if (!item.as) return null;
    const same = entry => held.some(step => [item, entry].every(one => heldAs(one, [step], this.#repository)));
    return this.read().elsewhere.find(entry => merges.isMerge(entry) && !named.has(entry.number) && same(entry)) ?? null;
  }

  // Old copies that differ only in their closing words come out the same. The second one, named by its own label with the
  // words the first (`kept`) has now, is given back here to close: the first stands for both.
  #twinOf(item, kept, named) {
    if (!kept || !item.label || item.label === kept.number || !isSame(kept.step, item.step)) return null;
    const { open, waiting, elsewhere } = this.read();
    return [...open, ...waiting, ...elsewhere].find(entry => entry.number === item.label && !named.has(entry.number) && closingWords(entry, item.step) !== null) ?? null;
  }

  // The steps put aside a day ago or more, as items of the owed check's list: each is owed a look at what it waits on.
  waitedItems(waiting) {
    return waiting.filter(entry => this.#nowMs - Date.parse(entry.waits.since) >= DAY_MS)
      .map(entry => ({ key: `ownerstep:${entry.number}:${entry.waits.since}`, section: 'stepwait', daily: true, text: `${lineOf(entry)} (waits on ${entry.waits.on})` }));
  }

  // `step add --text "<title>: <what they do>" | close N<n> --answer|--read|--because "<words>" | wait N<n> --on "<what>" |
  // ready N<n> | list`. Returns the exit code.
  static command(args, { steps, stdout, stderr }) {
    const usage = 'Usage: toolkit-owed-check-hook.cjs step add --text "<title>: <what they do>" | step close N<n> --answer "<the owner\'s words>" | step close N<n> --read "<what you read>" | step close N<n> --because "<why it is not needed>" | step wait N<n> --on "<what it waits on>" | step ready N<n> | step list';
    const fail = text => { stderr.write(`${text}\n`); return 1; };
    const say = text => { stdout.write(`${text}\n`); return 0; };
    const FLAGS = { add: ['--text'], close: ['--answer', '--read', '--because'], wait: ['--on'], ready: [], list: [] };
    const [verb, ...rest] = args;
    if (!Object.hasOwn(FLAGS, verb ?? '')) return fail(usage);
    const number = ['close', 'wait', 'ready'].includes(verb) ? Number(/^N([1-9]\d{0,6})$/i.exec(String(rest.shift()))?.[1]) : null;
    const words = oneLine(rest[1]);
    if (Number.isNaN(number) || rest.length !== (FLAGS[verb].length ? 2 : 0) || (rest.length && (!FLAGS[verb].includes(rest[0]) || !words))) return fail(usage);
    const none = `Not saved: no open step ${nameOf(number)}.`;
    try {
      if (verb === 'list') {
        const { open, waiting, elsewhere, unread } = steps.read();
        if (unread.length) stderr.write(`Could not be read: ${unread.join(', ')} in ${steps.folder}.\n`);
        say([...open.map(lineOf), ...waiting.map(entry => `${lineOf(entry)} (waits on ${entry.waits.on})`), ...elsewhere.map(entry => `${lineOf(entry)} (programme state holds it)`)].join('\n') || (unread.length ? 'No other open steps.' : 'No open steps.'));
        return unread.length ? 1 : 0;
      }
      if (verb === 'add') {
        const kept = steps.add({ ...shapedStep(partsOf(rest[1])), label: null });
        return say(`Saved as ${nameOf(kept.number)}. Name it with that label: **${nameOf(kept.number)}: ${kept.title}:**`);
      }
      if (verb === 'close' && isBlank(words)) return fail(`Not closed: those are the words this command prints as a blank. Put the owner's answer, what you read, or why it is not needed, in their place.\n${usage}`);
      if (verb === 'close') return steps.close(number) ? say(`Closed ${nameOf(number)}.`) : fail(none);
      if (words.length > ON_MAX) return fail(`Not saved: say what it waits on in ${ON_MAX} characters.`);
      if (!steps.wait(number, words || null)) return fail(none);
      return say(verb === 'wait' ? `${nameOf(number)} is off the owner's list until step ready ${nameOf(number)}.` : `${nameOf(number)} is on the owner's list again.`);
    } catch (error) {
      if (error.code === 'TOO_LONG') return fail(`Not saved: a step is at most ${TEXT_MAX} characters.`);
      return fail(`Not saved: the owner's steps in ${steps.folder} could not be read or written (${error.code || 'error'}). Check that folder, then run the command again.`);
    }
  }
}

// What a stop tells the controller of the steps, or ''. `lines` are the exact titles of the steps programme state holds that the owner can do now (toolkit-owner-held-steps.cjs heldTitle).
function stopText({ open = [], waiting = [], summed = [] }, lines = []) {
  const all = [...summed, ...open, ...waiting];
  let room = STOP_BYTES;
  // The newest first: the older ones are what the controller has seen most.
  const whole = new Set([...all].reverse().filter(entry => { const size = Buffer.byteLength(entry.step); if (size > room) return false; room -= size; return true; }));
  const shown = entry => (whole.has(entry) ? lineOf(entry) : `${nameOf(entry.number)}: ${cut(entry.title, NAME_MAX)} (too long to show here: ${command('list')} shows all of it)`);
  return [
    ...(lines.length ? [`Steps programme state holds for the owner (${lines.length}): put each on the Needs you list by exactly this title, then what it needs, and it is not kept twice:`, ...lines.map(title => `- **${title}:** <what they do>`)] : []),
    ...(summed.length ? [`Merges among them, as the owner saw each (${summed.length}): keep all the words of each under its title.`, ...summed.map(entry => `- ${shown(entry)}`)] : []),
    ...(open.length ? [`Steps of the owner's that are not done (${open.length}):`, ...open.map(entry => `- ${shown(entry)}`),
      `Each stays on the Needs you list, as "**N<n>: <title>:** <what they do>", until it is closed. Keep all its words. Once one is done, by the owner's words or by what you read yourself, run ${CLOSE_ANY}. One that now waits on something else leaves the list with ${command('wait N<n> --on "<what it waits on>"')}.`] : []),
    ...(waiting.length ? [`Owner steps put aside, not for the Needs you list (${waiting.length}):`, ...waiting.map(entry => `- ${shown(entry)} (waits on ${entry.waits.on})`),
      `Once one can be done, run ${command('ready N<n>')} and put it on the Needs you list.`] : []),
  ].join('\n');
}

// The faults of a reply against the list (atTurnEnd), as toolkit-owner-questions.cjs listFault gives its own, or null.
function listFault({ dropped = [], added = [], relabelled = [], replaced = [], taken = [], aged = [], aside = [], headings = [], asks = [], boxless = [], blanks = [], thinner = [] }) {
  const names = entries => entries.map(entry => `${nameOf(entry.number)} ("${cut(entry.title, NAME_MAX)}")`).join(', ');
  const quoted = lines => `${lines.slice(0, NAMED_MAX).map(line => `"${cut(line, NAME_MAX)}"`).join(', ')}${lines.length > NAMED_MAX ? ` and ${lines.length - NAMED_MAX} more` : ''}`;
  const said = [
    ...(headings.length ? [`${quoted(headings)} is not read as the heading of a Needs you list, so nothing under it is kept: write it as **Needs you:**.`] : []),
    ...(aside.length ? [`these words after the last step may be for the owner, and no step holds them: ${quoted(aside)}. Put what belongs to a step under it, indented by three spaces, give a step of its own the next number, and leave out what is not the owner's.`] : []),
    ...(asks.length ? [`no list holds what you ask behind the last step: ${quoted(asks)}. Ask it as a numbered bold question with lettered choices on the list, or leave it out if the owner need not answer.`] : []),
    ...(boxless.length ? [`${quoted(boxless)} points at a button or a card, and this turn shows none and asks no question: put the question itself on the list, with lettered choices.`] : []),
    ...(taken.length ? [`${taken.map(entry => `"${lineOf(entry)}"`).join(', ')} ${taken.length === 1 ? 'reads as a step' : 'read as steps'} programme state holds, so the owner sees that record alone, and the copy closes with it. If one asks for anything else, run ${command('ready N<n>')} and it is a step of its own.`] : []),
    ...(aged.length ? [`${names(aged)} ${aged.length === 1 ? 'was' : 'were'} kept by an older Toolkit, which kept words that stood after the list too. Name each by its label and title with only what the owner does: those words replace the old, and two that come out the same become one.`] : []),
    ...(replaced.length ? [`${replaced.map(({ number, words }) => `${nameOf(number)} took its new words in place of "${words}"`).join(', ')}. If the owner still needs any of that, put it back in the step.`] : []),
    ...(thinner.length ? [`your list shows less of a merge than the owner saw. Put all of it back: ${thinner.map(entry => `"${entry.step}"`).join(', ')}.`] : []),
    ...(blanks.length ? [`${blanks.map(item => `"${cut(item.title, NAME_MAX)}" still has blanks to fill in: ${item.blanks.join('; ')}`).join('. ')}. Read each and write it in, or say it is not known: the owner cannot fill it in.`] : []),
    ...relabelled.map(({ entry, label }) => `your step "${cut(entry.title, NAME_MAX)}" carries the label ${nameOf(label)}, which is not its own: ${nameOf(label)} is closed, or stands for other words. It is kept as ${nameOf(entry.number)}: name it by that label.`),
    ...(dropped.length ? [`your Needs you list left out ${names(dropped)}, which ${dropped.length === 1 ? 'is' : 'are'} not recorded as done.${added.length ? ` New on it: ${names(added)}; if one is a second copy, close that copy with --because.` : ''} Close one that is done or not needed with ${CLOSE_ANY}, or put one that waits on something else aside with ${command('wait N<n> --on "<what>"')}.`] : []),
  ];
  return said.length ? { outcome: dropped.length ? 'STEP_DROPPED' : 'STEP_UNCLEAR', note: `Toolkit owed check: ${said.join(' Also, ')} Then reply with only the whole **Needs you:** list, with every step on it as "**N<n>: <title>:** <what they do>".` } : null;
}

// What the controller is told of the open steps when a message arrives in its chat, or ''.
function replyContext({ open = [], unread = [] }) {
  if (!open.length && !unread.length) return '';
  const named = open.slice(-NAMED_MAX).map(entry => `${nameOf(entry.number)} ("${cut(entry.step, NAME_MAX)}")`);
  return `Toolkit owner steps: ${[...(open.length ? [`not done yet: ${named.join('; ')}${open.length > NAMED_MAX ? ` and ${open.length - NAMED_MAX} older (${command('list')} lists them)` : ''}. If the owner sent this message and says one is done, record it and run ${CLOSE_ANY}.`] : []), ...(unread.length ? [`${unread.join(', ')} could not be read and may be open too.`] : [])].join(' ')}`;
}

module.exports = Object.freeze({ OwnerSteps, lineOf, listFault, replyContext, shapedStep, stepsIn, stopText });
