#!/usr/bin/env node
'use strict';

// Shows what main stops and this checkout lets through, so a safety check that became looser is seen before its first review.
// It takes the cases of the checks' own tests, main's and this checkout's, joins them into new texts too, and asks about each kind
// of command all of main's checks and all of this checkout's. A text is lost if a check of main stops it and none here does; each
// lost one is shortened. The texts are read, never run:
//   node repo/scripts/toolkit-compare-main.cjs [--base <commit>] [--seed <n>] [--texts <n>] [--workers <n>] [--minutes <n>]
// Without --base, main is DIFF_BASE, else where HEAD left origin/main. The tables are repo/tests/decisions/*.cjs, main's own read
// too: each lists its `readers`, one for each check and kind of command, with the check's own `file`. The files of
// repo/tests that it asks with are found by reading what it loads, and given to main's side; `asks` names only what reading cannot find.
// The cases are always read. The number of texts, which
// --texts bounds, is what is joined beside them: as many from main's cases alone, and as many again with the new ones. The same seed
// and number print the same lines. A line is settled by a fix, or by a `meant` entry { texts, where, why } of the table that names the shortened texts and each check and
// setting of main that stopped them. An entry that main's own table has already, in the same words, is spent: it settles nothing and owes nothing. Exit 0: nothing is left open, and both sides were asked main's own questions. 1: a line is open. 2: not
// compared, with the reason. 3: nothing is left open, but the tables or what they ask with differ from main's, but for their `meant`
// entries and lists of cases, or a check was not compared, or a file that a table lists as `spelled` changed with no new case, or a case
// of main's or the text of one of its `meant` entries was taken out, or only files with cases differ, so that nothing was asked. The last line names each of these, and what no table asks. CI runs it on each pull request (toolkit-compare-job.cjs).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { askingPart, CaseShares, hasX, readCases, shrink } = require('./toolkit-compare-texts.cjs');
const { diffBase } = require('./toolkit-diff-base.cjs');
const { removeHeld } = require('./toolkit-held-remove.cjs');
const { SCOPE, SCRIPT_EXTENSIONS, TreeReader, graph } = require('./toolkit-hook-graph.cjs');
const { checkoutAt, installedPaths } = require('./toolkit-plugin-checkout.cjs');

const TESTS = 'repo/tests/'; const TABLES = `${TESTS}decisions`;
const OPTIONS = Object.freeze({ '--seed': 1, '--texts': Infinity, '--workers': 2, '--minutes': 30 });
const ONLY_CASES = 'cases'; // the `texts` of a kind that is asked its cases alone, with nothing joined
const CHUNK = 20; // texts handed to a worker at a time
const OWN = ['main', 'texts'].map(one => `repo/scripts/toolkit-compare-${one}.cjs`).concat('repo/scripts/toolkit-plugin-checkout.cjs'); // they choose which texts are read and make main's copy, so a change of them asks something else too
const NO_CASE = 'reads how a command is spelled, and changed with no new case';
const COMPARED = ['meant', 'cases']; // the entries of a table that are compared one by one, so a change of them is no other question

// In a worker: the checks of one table, main's and this checkout's side by side.
class TwoReaders {
  #kinds = new Map(); #roots; #table;
  // `fresh`: the readers whose check main does not have. Every other one must load on main's side.
  constructor({ table, roots, fresh }) {
    this.#roots = roots; this.#table = table; const before = new Set(Object.keys(require.cache)); const readersOf = root => require(path.join(root, table)).readers;
    const main = new Map(readersOf(roots.main).filter(({ name }) => !fresh.includes(name)).map(reader => [reader.name, opened('main', reader, `Main is asked with its own scripts, and with those files of repo/tests here whose path stands in full in the text. ${wayOut(table)}, as a file that is only read and a test file always have to be; a new script has to be on main first`)])); main.forEach(ask => ask('X'));
    // A table that loads a check from a fixed path would ask this checkout twice, and nothing would ever be lost.
    const strange = this.#loadedFrom(roots.head).find(file => !before.has(file)); if (strange) this.#mixed(strange);
    for (const reader of readersOf(roots.head)) {
      const head = opened('this checkout', reader); head('X'); if (!main.has(reader.name) && !fresh.includes(reader.name)) throw new Error(`${table} does not name the ${reader.name} beside main's files, so main would not be asked`);
      this.#kinds.set(reader.kind, [...(this.#kinds.get(reader.kind) || []), { reader, main: main.get(reader.name), head }]);
    }
  }
  #loadedFrom(root) { const real = file => fs.realpathSync.native(file); return Object.keys(require.cache).filter(file => real(file).startsWith(real(root) + path.sep)); }
  #mixed(file) { throw new Error(`main's side of ${this.#table} loads ${file}, which is not main's, so it would be compared with itself`); }
  // The files of repo/tests that either side asked with, once all is asked. By then this checkout's side has loaded its own files, so
  // what a file of main's loaded is read from that file itself.
  loaded() {
    const ofMain = this.#loadedFrom(this.#roots.main); const own = new Set(ofMain); const strange = ofMain.flatMap(file => require.cache[file].children).find(({ filename }) => !own.has(filename)); if (strange) this.#mixed(strange.filename);
    return Object.values(this.#roots).flatMap(root => { const tests = path.join(root, 'repo', 'tests'); return this.#loadedFrom(tests).map(file => `repo/tests/${path.relative(fs.realpathSync.native(tests), fs.realpathSync.native(file)).replaceAll('\\', '/')}`); });
  }
  // Which check of main stops a text in each setting, the first of the kind that does, and the settings in which no check here does.
  // A check is asked only about settings still open, and in its `also` settings only here, before a text is called lost.
  answers(text, kind) {
    const checks = this.#kinds.get(kind); const stops = new Map();
    for (const { reader: { name, settings }, main } of checks) if (main && !settings.every(one => stops.has(one))) { const said = main(text); settings.forEach((one, at) => { if (said[at] === 'r' && !stops.has(one)) stops.set(one, name); }); }
    let lost = [...stops.keys()];
    for (const { reader: { settings, also = [] }, head } of checks) for (const names of [settings, also.filter(one => lost.includes(one))]) if (names.some(one => lost.includes(one))) { const said = head(text, names); lost = lost.filter(one => said[names.indexOf(one)] !== 'r'); }
    return { stops, lost };
  }
  // The settings in which this checkout's own check of the kind stops a text.
  stopsHere(text, kind) { const [{ reader: { settings }, head }] = this.#kinds.get(kind); const said = head(text); return settings.filter((one, at) => said[at] === 'r'); }
  // Lost in every setting the text itself is, and to the same check of main, or a second fault would go unseen behind the first.
  shorten({ text, stops, lost }, kind) {
    const isLost = shorter => { const now = this.answers(shorter, kind); return lost.every(one => now.lost.includes(one) && now.stops.get(one) === stops.get(one)); };
    if (!isLost(text)) throw new Error(`the answers on ${JSON.stringify(text)} were not the same when asked again`);
    const short = shrink(text, isLost); return isLost(short) ? short : text; // the ends are trimmed unasked
  }
}

// Asks one side of a reader: an `r` (refused) or `p` (passed) for each setting. Anything else is no answer.
// `hint`: what to do where a file is not there.
function opened(side, reader, hint = '') {
  const wordsOfIt = error => `${error.message}${hint && ['MODULE_NOT_FOUND', 'ENOENT'].includes(error.code) ? `\n${hint}` : ''}`;
  const { name, settings } = reader; let ask; try { ask = reader.open(); } catch (error) { throw new Error(`the ${name} of ${side} could not be loaded: ${wordsOfIt(error)}`, { cause: error }); }
  return (text, names = settings) => {
    let said; try { said = ask(text, names); } catch (error) { throw new Error(`the ${name} of ${side} broke off on ${JSON.stringify(text)}: ${wordsOfIt(error)}`); }
    if (typeof said !== 'string' || said.length !== names.length || /[^rp]/.test(said)) throw new Error(`the ${name} of ${side} gave no answer on ${JSON.stringify(text)}: ${said}`);
    return said;
  };
}

if (!isMainThread && workerData?.compares) {
  const readers = new TwoReaders(workerData);
  parentPort.on('message', ({ job, kind, items }) => parentPort.postMessage(items.map(item => readers[job](item, kind))));
}

class Comparison {
  #root; #options; #out; #until; #git; #paths; #compared = 0; #mute = 0; #running = new Set();
  onlyCases = false; found = 0; uncompared = []; changed = []; differing = new Set(); uncased = new Set(); takenOut = new Map(); unasked = []; // texts lost so far, checks not compared, checks asked otherwise than on main, files of the questions that differ from main's, `spelled` files changed with no new case, main's cases that no list here has, and what the tables say they do not ask
  constructor({ root, options, out, environment = process.env }) {
    this.#root = root; this.#options = options; this.#out = out; this.#until = Date.now() + options['--minutes'] * 60000; this.#git = args => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
    this.base = diffBase({ git: this.#git, environment: options['--base'] ? { DIFF_BASE: options['--base'] } : environment });
  }
  // The number of lines left open. The scratch folder holds main's copy and all that the workers write, and goes also after a failure.
  async run() {
    const { here, checks, questions, cases } = askedOf(this.#root); this.unasked = here.flatMap(({ unasked = [] }) => unasked);
    const paths = this.#paths = [...installedPaths(this.#root), ...checks]; const alike = this.#isAlike([...paths, ...questions]);
    if (alike && this.#isAlike(cases)) throw new Error(`the checks' files here, and what asks them, are the same as in main ${this.base.slice(0, 7)}; name an older commit with --base if this branch is in it already`);
    this.onlyCases = alike; if (alike) this.#out.write(`Only files with cases differ from main ${this.base.slice(0, 7)}: the checks are the same on both sides, so no text is asked. If that commit holds this branch's checks already, name an older one with --base.\n`);
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-compare-')); const main = path.join(scratch, 'main');
    // What could not be removed is said beside the result, never in its place.
    const clear = () => { try { removeHeld(scratch, { what: 'the scratch copy of main' }); } catch (error) { this.#out.write(`Left behind, to be removed by hand: ${error.message}\n`); } }; process.once('exit', clear);
    try {
      const get = files => checkoutAt({ root: this.#root, commit: this.base, dest: main, paths: files }); get([...paths, TABLES, ...here.flatMap(({ cases, asks }) => [...Object.keys(cases), ...asks])]);
      let there = tablesOf(main, "main's "); const more = there.flatMap(({ cases }) => Object.keys(cases)).filter(file => !fs.existsSync(path.join(main, file))); if (more.length) get(more);
      this.#differ(main, questions.flatMap(one => [main, this.#root].flatMap(side => filesOf(side, path.posix.normalize(one))))); this.#keepApart(main, here, checks);
      if (there.length) there = there.map(one => ({ ...one, lists: listsOf(main, one.cases, "main's ") }));
      else { this.#out.write(`Main has no table in ${TABLES} yet, so its cases are those it has of the lists named here.\n`); there = here.map(one => ({ ...one, meant: [], lists: listsOf(main, one.cases, "main's ", { mayLack: true }) })); }
      this.#nameApart(there, here); let open = 0; for (const table of here) open += await this.#compare(table, there, main, scratch, alike);
      if (!this.#compared && !alike) throw new Error('main has none of the checks named here'); return open + this.#mute;
    } finally { await Promise.all([...this.#running].map(worker => worker.terminate())); clear(); process.off('exit', clear); }
  }
  // Whether both sides have the same files there. They then answer alike whatever was lost before: a base that already holds this branch, say.
  #isAlike(paths) {
    const { status, stderr } = this.#git(['diff', '--quiet', this.base, '--', ...paths]); if (status > 1 || status === null) throw new Error(`the files could not be compared with main: ${stderr}`);
    return status === 0 && !this.#git(['ls-files', '--others', '--exclude-standard', '--', ...paths]).stdout;
  }
  // Names what one side alone has. A list, file or table gone from here loses nothing, as main's cases are still read; a check does.
  #nameApart(there, here) {
    const [main, own] = [there, here].map(tables => new Set(tables.flatMap(({ rel, lists, places }) => [rel, ...lists.map(({ name }) => name), ...places])));
    for (const [side, names, others] of [['on main', main, own], ['here', own, main]]) { const apart = [...names].filter(name => !others.has(name)); if (apart.length) this.#out.write(`Only ${side}: ${apart.join(', ')}\n`); }
    const gone = there.flatMap(({ places }) => places).filter(place => !own.has(place)); if (gone.length) throw new Error(`main asks what no table here asks: ${gone.join(', ')}`);
  }
  // Notes the files that ask a check otherwise than main's do: whatever is not the same text, but for a table's COMPARED entries.
  #differ(main, files) { for (const file of files) if (questionAt(main, file) !== questionAt(this.#root, file)) this.differing.add(file); }
  // A file of repo/tests that main's own checks load or start too, and that is changed here, would have main asked by this checkout's code.
  #keepApart(main, here, checks) {
    const given = here.flatMap(({ asks }) => asks.flatMap(one => filesOf(this.#root, path.posix.normalize(one)))).filter(file => this.differing.has(file)); if (!given.length) return;
    const { nodes } = reachOf(new TreeReader(main), checks); const mixed = given.find(file => nodes.has(file) || [...nodes.values()].some(({ data }) => [...data].includes(file)));
    if (mixed) throw new Error(`main's own checks use ${mixed}, which is changed here, so main would be asked by this checkout's code. Land a pull request of its own first: it puts what those checks use into a file under repo/scripts, which they then load, and leaves ${mixed} as it is. Then take main in here`);
  }
  // Those of the files that are not as main has them. Only a comment changed counts too: nothing here can tell that it is one.
  #touched(files) { if (!files.length) return []; const { status, stdout, stderr } = this.#git(['diff', '--no-renames', '--name-only', '-z', this.base, '--', ...files]); if (status !== 0) throw new Error(`the files could not be compared with main: ${stderr}`); return stdout.split('\0').filter(Boolean); }
  // Whether main lacks a check that none of its tables asks. Git knows main's files, the copy only holds some of them. A file gone here may
  // be the check's former one, so its table must say so. Main may still have such a check in a file that stays: it is not compared, never new.
  #isMissing({ name, file, was }) {
    const has = one => { const { status, stdout, stderr } = this.#git(['ls-tree', '--name-only', this.base, '--', one]); if (status !== 0) throw new Error(`main's files could not be read: ${stderr}`); return stdout !== ''; }; if (has(file) || (was && has(was))) return false; if (was) throw new Error(`the ${name} was in ${was}, which main does not have`);
    const { status, stdout, stderr } = this.#git(['diff', '--no-renames', '--diff-filter=D', '--name-only', this.base, '--', ...this.#paths]); if (status !== 0) throw new Error(`the files gone since main could not be read: ${stderr}`);
    const gone = stdout.split('\n').filter(one => /\.[cm]?js$/.test(one)); if (was === undefined && gone.length) throw new Error(`main has no ${file} for the ${name}, but it has ${gone.join(', ')}, gone here: name the file the check was in as its \`was\`, or '' if it is new`);
    return true;
  }
  async #compare({ rel, name, asks, readers, lists, meant, spelled = [] }, there, main, scratch, alike) {
    for (const one of [rel, ...asks]) fs.cpSync(path.join(this.#root, one), path.join(main, one), { recursive: true });
    const twins = there.flatMap(one => one.readers); const twinOf = reader => twins.find(other => other.name === reader.name); const seed = this.#options['--seed'];
    const before = there.filter(one => one.readers.some(other => readers.some(reader => reader.name === other.name))); const known = new Set(before.flatMap(one => one.lists).flatMap(({ texts }) => texts)); const own = new Set(lists.flatMap(({ texts }) => texts));
    const all = [...new Set([...own, ...known])]; const cases = all.filter(hasX); const added = cases.filter(text => !known.has(text));
    // Without it the next change could loosen just that and nothing would tell. A note counts too: nothing here can tell it from a case. One line answers for a list, and the number in its name goes with what was taken out.
    // The texts of main's `meant` entries count as its cases do, but one that an entry or a list here still has stands.
    const listed = new Set([...own].map(oneBlank)); const textsOf = entries => entries.flatMap(({ texts }) => texts); const entries = before.map(one => ({ name: `${one.rel} meant`, texts: textsOf(one.meant), more: textsOf(meant).map(oneBlank) }));
    for (const { name: list, texts, more = [] } of [...before.flatMap(one => one.lists), ...entries]) { const kept = new Set([...listed, ...more]); const out = [...new Set(texts)].filter(text => !kept.has(oneBlank(text))); if (out.length) this.takenOut.set(`${list}, ${out.length} taken out`, `${list.endsWith(' meant') ? "texts of main's entries" : "cases of main's"} taken out: ${out.map(text => JSON.stringify(text)).join(', ')}`); }
    if (alike) return 0;
    const old = new Set([...known].map(noBlank)); if (!added.some(text => !old.has(noBlank(text)))) this.#touched([...spelled, ...before.flatMap(one => one.spelled || [])]).forEach(file => this.uncased.add(file));
    const first = [...new Set([...added, ...all, ...textsOf(meant), ...entries.flatMap(({ texts }) => texts)])]; const shares = new CaseShares({ known: [...known], cases, added, first, seed });
    this.#out.write(`${name}: main ${this.base.slice(0, 7)}, seed ${seed}, ${[...known].filter(hasX).length} cases on main, ${[...own].filter(hasX).length} here (${added.length} new), and ${all.length - cases.length} texts without an X, read as they stand\n`);
    const fresh = readers.filter(reader => !twinOf(reader) && this.#isMissing(reader)).map(reader => reader.name); this.uncompared.push(...fresh); const workers = this.#start({ table: rel, roots: { main, head: this.#root }, fresh, compares: true }, scratch);
    const lost = []; const kinds = [...Map.groupBy(readers, reader => reader.kind)]; const joined = kinds.filter(([, [{ texts }]]) => texts !== ONLY_CASES); const drawn = shares.draw(joined.map(([, [{ texts }]]) => Math.min(texts, this.#options['--texts'])));
    for (const [kind, checks] of kinds) { const at = joined.findIndex(([one]) => one === kind); lost.push(...await this.#kind(kind, checks, fresh, at < 0 ? first : drawn[at], workers)); }
    this.#differ(main, (await this.#ask(workers, 'loaded', name, workers.map(() => null), 1)).flat());
    this.changed.push(...readers.filter(reader => twinOf(reader) && questionOf(reader) !== questionOf(twinOf(reader))).map(reader => reader.name));
    await Promise.all(workers.map(({ worker }) => { this.#running.delete(worker); return worker.terminate(); }));
    return this.#report(lost, meant, there.flatMap(one => [...one.meant]));
  }
  #start(data, scratch) {
    return Array.from({ length: this.#options['--workers'] }, () => {
      const worker = new Worker(__filename, { workerData: data, env: { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch } }); this.#running.add(worker);
      const broken = new Promise((resolve, reject) => { worker.once('error', reject); worker.once('exit', () => reject(new Error('ended early'))); }); broken.catch(() => {}); return { worker, broken };
    });
  }
  // One kind of command, asked of all its checks; the first is the one whose kind it is.
  async #kind(kind, checks, fresh, texts, workers) {
    const [own] = checks; const isNew = ({ name }) => fresh.includes(name); for (const { name } of checks.filter(isNew)) this.#out.write(`  ${name}: NOT COMPARED, as main does not have its file\n`);
    // Main's own check has to stop something in each setting, below, so one that lands as it is would end every later comparison there.
    if (isNew(own)) { const stops = new Set((await this.#ask(workers, 'stopsHere', kind, texts)).flat()); for (const one of own.settings.filter(setting => !stops.has(setting))) { this.#mute += 1; this.#out.write(`  STOPS NOTHING (${placeOf(own.name, one)}): none of the ${texts.length} texts read, so once it is on main nothing could be compared there: add a case that it stops, or take it out\n`); } }
    if (checks.every(isNew)) return [];
    const said = await this.#ask(workers, 'answers', kind, texts); this.#compared += 1; const stopped = said.filter(({ stops }) => stops.size); const byOwn = stopped.filter(({ stops }) => [...stops.values()].includes(own.name)).length;
    const unread = isNew(own) ? [] : own.settings.filter(one => !said.some(({ stops }) => stops.get(one) === own.name)); if (unread.length) throw new Error(`main's ${own.name} stops none of the ${texts.length} texts in ${unread.join(', ')}, so nothing was compared there`);
    const lost = texts.map((text, at) => ({ text, ...said[at] })).filter(item => item.lost.length); const short = await this.#ask(workers, 'shorten', kind, lost, 1);
    this.#out.write(`  ${kind} (${own.settings.join(', ')}): ${texts.length} texts read, main stops ${stopped.length}${checks.length > 1 ? ` (${stopped.length - byOwn} of them only by another check than its own)` : ''}, ${lost.length} of them pass here\n`);
    return lost.map((item, at) => ({ text: item.text, short: short[at], where: item.lost.map(one => placeOf(item.stops.get(one), one)), passed: checks.filter(({ settings, also = [] }) => [...settings, ...also].some(one => item.lost.includes(one))).map(({ name }) => name.replace(`, ${kind}`, '')) }));
  }
  // The answers come back in the items' own order, whichever worker gave them.
  async #ask(workers, job, kind, items, chunk = CHUNK) {
    const answers = []; let next = 0; let timer;
    const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`time ran out after ${this.#options['--minutes']} minutes with ${answers.filter(answer => answer !== undefined).length} of ${items.length} texts ${job === 'shorten' ? 'shortened' : 'done'} for ${kind}; run it again, or give it longer with --minutes`)), Math.max(0, this.#until - Date.now())); });
    const work = async ({ worker, broken }) => {
      while (next < items.length) {
        const from = next; next += chunk;
        const given = await Promise.race([broken.catch(error => { throw error.message === 'ended early' ? new Error(`a worker ended early at ${kind}`) : error; }), new Promise(resolve => { worker.once('message', resolve); worker.postMessage({ job, kind, items: items.slice(from, from + chunk) }); })]);
        given.forEach((answer, at) => { answers[from + at] = answer; }); if (job === 'answers') this.found += given.filter(({ lost }) => lost.length).length;
      }
    };
    try { await Promise.race([Promise.all(workers.map(work)), late]); } finally { clearTimeout(timer); }
    return answers;
  }
  // A meant entry settles each text it names in each place it names, and nothing else. One that settles nothing is a line too,
  // or it would stand there until a later loss fits it. One that main has already, reason and all, was for a loss that is on main: it is
  // no line, and a text that is lost again stays open behind it.
  #report(lost, meant, landed) {
    const settled = new Set(); const again = new Map(); let lines = 0; const mark = ({ short }, place) => JSON.stringify([short, place]);
    const spent = new Set(landed.flatMap(({ texts, where, why }) => texts.flatMap(short => where.map(place => mark({ short }, place) + why))));
    for (const { texts, where, why } of meant) for (const short of texts) for (const place of where) {
      const count = lost.filter(item => item.short === short && item.where.includes(place)).length; const key = mark({ short }, place);
      if (spent.has(key + why)) { if (count) again.set(key, `  SPENT (${place}): ${JSON.stringify(short)}: main has this entry already, so it does not settle what is lost now: take it out and, if this loss is meant too, write a new one with today's reason, in other words. A text that no entry and no case holds then is named as taken out: give it a case\n`); continue; }
      if (count) settled.add(key); else lines += 1;
      this.#out.write(count ? `  meant, ${count} settled (${place}): ${JSON.stringify(short)}: ${why}\n` : `  MEANT, but not lost (${place}): ${JSON.stringify(short)}: take it out for that place (asked on ${process.platform})\n`);
    }
    for (const [key, said] of again) if (!settled.has(key)) this.#out.write(said);
    let open = lost.map(item => ({ ...item, where: item.where.filter(place => !settled.has(mark(item, place))) })).filter(({ where }) => where.length);
    for (; ; lines += 1) {
      if (!open.length) return lines;
      const count = new Map(); for (const { short } of open) for (const word of wordsOf(short)) count.set(word, (count.get(word) || 0) + 1);
      const word = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0]; const group = open.filter(({ short }) => wordsOf(short).has(word));
      const texts = [...new Set(group.map(({ short }) => short))].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)); const [{ text }] = group.filter(({ short }) => short === texts[0]).sort((a, b) => a.text.length - b.text.length);
      this.#out.write(`  LOST ${group.length} with ${word} (${checksOf(group)}): ${JSON.stringify(texts)}, the first from ${JSON.stringify(text)}; here it passes the ${[...new Set(group.flatMap(({ passed }) => passed))].join(' and the ')}\n`);
      open = open.filter(item => !group.includes(item));
    }
  }
}
const placeOf = (check, setting) => `${check}: ${setting}`;
// A case still stands where only the length of a gap changed: not where a tab became a blank, which may not end a document, nor in quotes or behind
// an escape, where a blank more is another word, nor where a gap came or went. It is new only by more than its blanks.
const oneBlank = text => text.replace(/'[^']*(?:'|$)|"(?:\\[^]|[^"\\])*(?:"|$)|[\\`][^]|([ \t])\1+/g, (all, blank) => blank ?? all); const noBlank = text => text.replace(/\s+/g, '');
// What a reader asks its check: its data and its code.
const questionOf = ({ open, ...data }) => JSON.stringify([data, String(open).replaceAll('\r', '')]);
// The files of a path, a folder's all, and what one of them asks: line ends are the checkout's own. A file that is not there asks nothing.
const filesOf = (root, one) => { const at = path.join(root, one); return !fs.existsSync(at) ? [] : fs.statSync(at).isDirectory() ? fs.readdirSync(at).flatMap(name => filesOf(root, `${one}/${name}`)) : [one]; };
const questionAt = (root, file) => { const at = path.join(root, file); const isTable = file.startsWith(`${TABLES}/`); if (!fs.existsSync(at)) return null; const text = fs.readFileSync(at, isTable ? 'utf8' : 'latin1').replaceAll('\r\n', '\n'); return isTable ? askingPart(text, COMPARED) : text; };
// This checkout's tables, the files of their checks (the former ones too), all that decides what those are asked, and the files of their cases.
function askedOf(root) {
  const tables = tablesOf(root, ''); if (!tables.length) throw new Error(`${TABLES} holds no table to compare`); tables.forEach(table => checkOwn(table, root));
  const here = tables.map(table => {
    const { found, blind } = askingFiles(table, root); if (blind) throw new Error(`what ${blind.file} loads or starts cannot be read from its text: ${blind.site}. ${wayOut(table.rel)}, and ${blind.file === table.rel ? 'that table itself' : blind.file} beside them`);
    return { ...table, asks: [...new Set([...table.asks, ...found])] };
  });
  return { here, checks: here.flatMap(({ readers }) => readers.flatMap(({ file, was }) => (was ? [file, was] : [file]))), questions: [TABLES, ...OWN, ...here.flatMap(({ asks }) => asks)], cases: here.flatMap(({ cases }) => Object.keys(cases)) };
}
// What files load or start, read from their text by the reader of the hooks' own scope check with what the scope file declares, and the
// files among them that cannot be followed. The walk goes no further than a file that `stops` has.
function reachOf(reader, entries, stops) {
  let scope; try { scope = JSON.parse(reader.readMany([SCOPE]).get(SCOPE) || '{}'); } catch (error) { throw new Error(`${SCOPE} is no JSON, and it declares what some files load: repair it (${error.message})`); }
  const [dynamic, dynamicSpawns] = ['dynamic_requires', 'dynamic_spawns'].map(key => new Map((scope[key] || []).map(item => [item.file, item])));
  const nodes = graph(reader, entries, { stops, dynamic, dynamicSpawns, spawns: true });
  const lost = [...nodes].map(([file, node]) => ({ file, sites: [...(dynamic.has(file) ? [] : node.unresolved), ...(dynamicSpawns.has(file) ? [] : node.unresolvedSpawns)], missing: node.missing })).filter(({ sites, missing }) => missing || sites.length);
  return { nodes, scope, lost };
}
// The files of repo/tests that a table asks its checks with: what it and the files it names in `asks` load or start, found by reading and
// never by loading, and the first one that cannot be followed. A script, a skill or a hook stays main's own, and so does a file with cases, or
// main would be asked by this checkout's checks. A path outside repo/tests with no file here brings nothing: main may have it, as a check's
// former file.
function askingFiles({ rel, asks }, root) {
  const named = asks.flatMap(one => filesOf(root, path.posix.normalize(one))); const isOurs = file => file.startsWith(TESTS) && !/\.test\.[cm]?js$/.test(file);
  const { nodes, lost } = reachOf(new TreeReader(root), [rel, ...named.filter(file => SCRIPT_EXTENSIONS.includes(path.extname(file)))], { has: file => !isOurs(file) });
  const isOutside = (file, site) => { const [, to] = /\('([^']*)'\) finds no file$/.exec(site) || []; return to !== undefined && !`${path.posix.join(path.posix.dirname(file), to)}/`.startsWith(TESTS); };
  const blind = lost.filter(({ file }) => !named.includes(file)).map(({ file, sites }) => ({ file, site: sites.find(site => !isOutside(file, site)) })).find(({ site }) => site);
  return { found: [...nodes].flatMap(([file, { data }]) => [file, ...data]).filter(file => isOurs(file) && file !== rel), blind };
}
function wayOut(rel) { return `Write the path out in full there, or name each file of repo/tests that it uses in the \`asks\` of ${rel}`; }
// The tables of one side, read from its own files, with every check and setting they ask.
function tablesOf(root, side) {
  const folder = path.join(root, TABLES); const asked = new Map(); return (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : []).map(file => {
    const rel = `${TABLES}/${file}`; let table; try { table = require(path.join(root, rel)); } catch (error) { throw new Error(`${side}${rel} is no table: ${error.message}`); }
    if (!table.readers?.length || !table.cases) throw new Error(`${side}${rel} has no reader or no cases`); const mute = table.readers.find(({ settings }) => !settings?.length); if (mute) throw new Error(`${side}${rel}: the ${mute.name} has no setting to ask`);
    // Two checks by one name could not be told apart: a loss or a `meant` entry of one would count for the other.
    for (const { name } of table.readers) { if (asked.has(name)) throw new Error(`${side}${rel}: the name ${name} is taken already, in ${asked.get(name)}`); asked.set(name, rel); }
    return { ...table, rel, lists: side ? [] : listsOf(root, table.cases, side), places: table.readers.flatMap(({ name, settings }) => settings.map(setting => placeOf(name, setting))) };
  });
}
// The named lists of cases. `mayLack`, for a main without any table: a file or list it does not have either is left out, and named.
const listsOf = (root, cases, side, { mayLack = false } = {}) => Object.entries(cases).flatMap(([file, names]) => { const at = path.join(root, file); return mayLack && !fs.existsSync(at) ? [] : readCases(fs.readFileSync(at, 'utf8'), `${side}${file}`, names, { mayLack }).map(({ list, texts }) => ({ name: `${file} ${list}`, texts })); });
function checkOwn({ rel, asks, meant, readers }, root) {
  for (const { name, kind, texts, file } of readers) {
    if (!kind || !(texts === ONLY_CASES || (Number.isInteger(texts) && texts > 0)) || readers.some(other => other.kind === kind && other.texts !== texts)) throw new Error(`${rel}: the ${name} needs its kind of command and a number of texts, or '${ONLY_CASES}', the same for all checks of that kind`);
    if (!file || !fs.existsSync(path.join(root, file))) throw new Error(`${rel}: the ${name} names no file of its own that is here: ${file}`);
  }
  for (const { texts, where, why } of meant) if (![texts, where].every(list => Array.isArray(list) && list.length) || !/\p{L}/u.test(why || '')) throw new Error(`a meant entry of ${rel} needs its texts, where they are lost and a reason: ${JSON.stringify({ texts, where, why })}`);
  const wrong = asks.find(one => !path.posix.normalize(one).startsWith('repo/tests/')); if (wrong) throw new Error(`${rel} may take only files of repo/tests to main, never ${wrong}, or main would be asked by this checkout's own code`);
}
const checksOf = items => [...new Set(items.flatMap(({ where }) => where))].join(', ');
// The words and arrows of a shortened text; one that is X alone counts as X.
const wordsOf = text => { const words = (text.match(/[<>]+|[^\s;|&(){}<>'"]+/g) || []).filter(word => word !== 'X'); return new Set(words.length ? words : ['X']); };

// The exit code, and all that an exit 3 is for: { name, why } of each.
async function compare(argv, { root = path.resolve(__dirname, '..', '..'), out = process.stdout, environment } = {}) {
  let comparison;
  try {
    const options = { ...OPTIONS }; for (let at = 0; at < argv.length; at += 2) {
      const [name, value = ''] = argv.slice(at, at + 2); const isNumber = Object.hasOwn(OPTIONS, name) && /^\d+(?:\.\d+)?$/.test(value) && Number(value) > 0 && (name === '--minutes' || Number.isInteger(Number(value)));
      if (!isNumber && !(name === '--base' && value)) throw new Error(`${name} ${value} is no option of this command; see the top of repo/scripts/toolkit-compare-main.cjs`);
      options[name] = isNumber ? Number(value) : value;
    }
    comparison = new Comparison({ root, options, out, environment }); const lines = await comparison.run(); const { uncompared, changed, takenOut, unasked } = comparison; const [differing, uncased] = [comparison.differing, comparison.uncased].map(files => [...files].sort()); const listed = list => `${list.length}${list.length ? ` (${list.join('; ')})` : ''}`;
    out.write(`${lines ? `${lines} line(s) open: fix each, or name its texts in a meant entry with the reason, each text only where it is lost.` : 'Nothing that main stops in the texts read is let through here, but for what is meant.'} Checks asked something else than on main: ${listed(changed)}. Files that differ from main's, so any check they ask may be asked something else: ${listed(differing)}. Checks not compared, as main does not have their file: ${listed(uncompared)}. Files that read how a command is spelled, changed with no new case: ${listed(uncased)}. Lists that lack cases of main's: ${listed([...takenOut.keys()])}. Not asked at all: ${listed(unasked)}.\n`);
    const owed = Object.entries({ 'asked something else than on main': changed, 'differs from main, so any check it asks may be asked something else': differing, 'not compared, as main does not have its file': uncompared, [NO_CASE]: uncased }).flatMap(([why, names]) => names.map(name => ({ name, why }))).concat([...takenOut].map(([name, why]) => ({ name, why })));
    return { code: lines ? 1 : owed.length || comparison.onlyCases ? 3 : 0, owed };
  } catch (error) { out.write(`Not compared: ${error.message}${comparison?.found ? `. Before that, ${comparison.found} text(s) that main stops were found to pass here` : ''}\n`); return { code: 2, owed: [] }; }
}
const main = async (...given) => (await compare(...given)).code;

if (isMainThread && require.main === module) {
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(2));
  main(process.argv.slice(2)).then(code => { process.exitCode = code; });
}

module.exports = Object.freeze({ Comparison, NO_CASE, askedOf, compare, main, reachOf });
