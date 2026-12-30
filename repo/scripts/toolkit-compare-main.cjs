#!/usr/bin/env node
'use strict';

// Shows what main stops and this checkout lets through, so a safety check that became looser is seen before its first review.
// It takes the cases of the checks' own tests, main's and this checkout's, joins them into new texts too, asks main's check and
// this checkout's about each, and shortens every text whose answer was lost. The texts are read, never run:
//   node repo/scripts/toolkit-compare-main.cjs [--base <commit>] [--seed <n>] [--texts <n>] [--workers <n>] [--minutes <n>]
// Without --base, main is DIFF_BASE, else where HEAD left origin/main. The tables are repo/tests/decisions/*.cjs, main's own read
// too. The cases are always read; --texts bounds what is joined beside them. The same seed and number print the same lines. A line
// is settled by a fix, or by a `meant` entry { texts, where, why } of the table that names the shortened texts and each check and
// setting that loses them. Exit 0: nothing is left open. 1: a line is. 2: not compared, with the reason.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { CaseJoiner, hasX, readCases, shrink } = require('./toolkit-compare-texts.cjs');
const { diffBase } = require('./toolkit-diff-base.cjs');
const { removeHeld } = require('./toolkit-held-remove.cjs');
const { checkoutAt, installedPaths } = require('./toolkit-plugin-checkout.cjs');

const TABLES = 'repo/tests/decisions';
const OPTIONS = Object.freeze({ '--seed': 1, '--texts': Infinity, '--workers': 2, '--minutes': 30 });
const CHUNK = 20; // texts handed to a worker at a time

// In a worker: one reader of a table, main's and this checkout's side by side.
class TwoReaders {
  #main; #head;
  // `mayLack`: the check is not in main's tables, so main may have no file for it. Then there is nothing to compare, and it is said.
  constructor({ table, reader, roots, mayLack }) {
    const before = new Set(Object.keys(require.cache));
    try { this.#main = this.#open('main', roots.main, table, reader); this.#main('X'); } catch (error) { if (!mayLack || error.cause?.code !== 'MODULE_NOT_FOUND') throw error; this.#open('this checkout', roots.head, table, reader); return; }
    // A table that loads its reader from a fixed path would ask this checkout twice, and nothing would ever be lost.
    const real = file => fs.realpathSync.native(file); const strange = Object.keys(require.cache).find(file => !before.has(file) && real(file).startsWith(real(roots.head) + path.sep));
    if (strange) throw new Error(`main's side of ${table} loads ${strange} of this checkout, so it would be compared with itself`);
    this.#head = this.#open('this checkout', roots.head, table, reader);
  }
  // Asks one side for its answers: an `r` (refused) or `p` (passed) for each setting. Anything else is no answer.
  #open(side, root, table, at) {
    const { name, settings, open } = require(path.join(root, table)).readers[at]; let ask;
    try { ask = open(); } catch (error) { throw new Error(`the ${name} of ${side} could not be loaded: ${error.message}`, { cause: error }); }
    return text => {
      let said; try { said = ask(text); } catch (error) { throw new Error(`the ${name} of ${side} broke off on ${JSON.stringify(text)}: ${error.message}`); }
      if (typeof said !== 'string' || said.length !== settings.length || /[^rp]/.test(said)) throw new Error(`the ${name} of ${side} gave no answer on ${JSON.stringify(text)}: ${said}`);
      return said;
    };
  }
  // Main's answers and this checkout's; where main stops nothing, nothing can be lost, so only main is asked.
  answers(text) { if (!this.#main) return null; const main = this.#main(text); return [main, main.includes('r') ? this.#head(text) : main]; }
  // Lost in every setting the text itself is, or a second fault in another setting would go unseen behind the first.
  shorten({ text, settings }) {
    const isLost = shorter => { const lost = lostIn(this.answers(shorter)); return settings.every(at => lost.includes(at)); };
    if (!isLost(text)) throw new Error(`the answers on ${JSON.stringify(text)} were not the same when asked again`);
    const short = shrink(text, isLost); return isLost(short) ? short : text; // the ends are trimmed unasked
  }
}

// The settings in which main stops a text and this checkout does not.
function lostIn([main, head]) { return [...main].flatMap((said, at) => (said === 'r' && head[at] === 'p' ? [at] : [])); }

if (!isMainThread && workerData?.compares) {
  const readers = new TwoReaders(workerData);
  parentPort.on('message', ({ job, items }) => parentPort.postMessage(items.map(item => readers[job](item))));
}

class Comparison {
  #root; #options; #out; #until; #git; #compared = 0; #running = new Set();
  constructor({ root, options, out, environment = process.env }) {
    this.#root = root; this.#options = options; this.#out = out; this.#until = Date.now() + options['--minutes'] * 60000; this.#git = args => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
    this.base = diffBase({ git: this.#git, environment: options['--base'] ? { DIFF_BASE: options['--base'] } : environment });
  }
  // The number of lines left open. The scratch folder holds main's copy and all that the workers write, and goes also after a failure.
  async run() {
    const paths = installedPaths(this.#root); const here = tablesOf(this.#root, ''); if (!here.length) throw new Error(`${TABLES} holds no table to compare`); here.forEach(checkOwn); this.#mustDiffer(paths);
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-compare-')); const main = path.join(scratch, 'main');
    // What could not be removed is said beside the result, never in its place.
    const clear = () => { try { removeHeld(scratch, { what: 'the scratch copy of main' }); } catch (error) { this.#out.write(`Left behind, to be removed by hand: ${error.message}\n`); } }; process.once('exit', clear);
    try {
      const get = files => checkoutAt({ root: this.#root, commit: this.base, dest: main, paths: files }); get([...paths, TABLES, ...here.flatMap(({ cases }) => Object.keys(cases))]);
      let there = tablesOf(main, "main's "); const more = there.flatMap(({ cases }) => Object.keys(cases)).filter(file => !fs.existsSync(path.join(main, file))); if (more.length) get(more);
      if (there.length) there = there.map(one => ({ ...one, lists: listsOf(main, one.cases, "main's ") }));
      else { this.#out.write(`Main has no table in ${TABLES} yet, so its cases are those it has of the lists named here.\n`); there = here.map(one => ({ ...one, lists: listsOf(main, one.cases, "main's ", { mayLack: true }) })); }
      this.#nameApart(there, here); let open = 0; for (const table of here) open += await this.#compare(table, there, main, scratch);
      if (!this.#compared) throw new Error('main has none of the checks named here'); return open;
    } finally { await Promise.all([...this.#running].map(worker => worker.terminate())); clear(); process.off('exit', clear); }
  }
  // Two sides with the same files answer alike whatever was lost before: a base that already holds this branch, say.
  #mustDiffer(paths) {
    const { status, stderr } = this.#git(['diff', '--quiet', this.base, '--', ...paths]); if (status > 1 || status === null) throw new Error(`the files could not be compared with main: ${stderr}`);
    if (status === 0 && !this.#git(['ls-files', '--others', '--exclude-standard', '--', ...paths]).stdout) throw new Error(`the checks' files here are the same as in main ${this.base.slice(0, 7)}; name an older commit with --base if this branch is in it already`);
  }
  // Names what one side alone has. A list, file or table gone from here loses nothing, as main's cases are still read; a check does.
  #nameApart(there, here) {
    const [main, own] = [there, here].map(tables => new Set(tables.flatMap(({ rel, lists, places }) => [rel, ...lists.map(({ name }) => name), ...places])));
    for (const [side, names, others] of [['on main', main, own], ['here', own, main]]) { const apart = [...names].filter(name => !others.has(name)); if (apart.length) this.#out.write(`Only ${side}: ${apart.join(', ')}\n`); }
    const gone = there.flatMap(({ places }) => places).filter(place => !own.has(place)); if (gone.length) throw new Error(`main asks what no table here asks: ${gone.join(', ')}`);
  }
  async #compare({ rel, name, asks, readers, lists, meant }, there, main, scratch) {
    for (const one of [rel, ...asks]) fs.cpSync(path.join(this.#root, one), path.join(main, one), { recursive: true });
    const isOnMain = reader => there.some(one => one.readers.some(other => other.name === reader.name)); const seed = this.#options['--seed'];
    const known = new Set(there.filter(one => one.readers.some(other => readers.some(reader => reader.name === other.name))).flatMap(one => one.lists).flatMap(({ texts }) => texts)); const own = new Set(lists.flatMap(({ texts }) => texts));
    const all = [...new Set([...own, ...known])]; const cases = all.filter(hasX); const added = cases.filter(text => !known.has(text)); const joiner = new CaseJoiner({ cases, added, seed });
    const first = [...new Set([...added, ...all, ...meant.flatMap(({ texts }) => texts), ...joiner.plain()])];
    this.#out.write(`${name}: main ${this.base.slice(0, 7)}, seed ${seed}, ${[...known].filter(hasX).length} cases on main, ${[...own].filter(hasX).length} here (${added.length} new), and ${all.length - cases.length} texts without an X, read as they stand\n`);
    const lost = []; for (const [at, reader] of readers.entries()) lost.push(...await this.#reader(reader, joiner, first, { table: rel, reader: at, roots: { main, head: this.#root }, mayLack: !isOnMain(reader), compares: true }, scratch));
    return this.#report(lost, meant);
  }
  async #reader({ name, texts: most, settings }, joiner, first, data, scratch) {
    const texts = joiner.draw(Math.min(most, this.#options['--texts']), first);
    const workers = Array.from({ length: this.#options['--workers'] }, () => { const worker = new Worker(__filename, { workerData: data, env: { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch } }); this.#running.add(worker); return worker; });
    const said = await this.#ask(workers, 'answers', texts, name); if (said[0] === null) { this.#out.write(`  ${name}: NOT COMPARED, as main has no such check\n`); return []; }
    const stopped = said.filter(([main]) => main.includes('r')).length; this.#compared += 1;
    const unread = settings.filter((setting, at) => !said.some(([main]) => main[at] === 'r')); if (unread.length) throw new Error(`main's ${name} stops none of the ${texts.length} texts in ${unread.join(', ')}, so nothing was compared there`);
    const lost = texts.map((text, at) => ({ text, settings: lostIn(said[at]) })).filter(item => item.settings.length);
    const short = await this.#ask(workers, 'shorten', lost, name, 1);
    await Promise.all(workers.map(worker => { this.#running.delete(worker); return worker.terminate(); }));
    this.#out.write(`  ${name} (${settings.join(', ')}): ${texts.length} texts read, main stops ${stopped}, ${lost.length} of them pass here\n`);
    return lost.map((item, at) => ({ text: item.text, short: short[at], where: item.settings.map(one => placeOf(name, settings[one])) }));
  }
  // The answers come back in the items' own order, whichever worker gave them.
  async #ask(workers, job, items, name, chunk = CHUNK) {
    const answers = []; let next = 0; let timer;
    const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`time ran out after ${this.#options['--minutes']} minutes with ${answers.filter(answer => answer !== undefined).length} of ${items.length} texts done by the ${name}; run it again, or give it longer with --minutes`)), Math.max(0, this.#until - Date.now())); });
    const work = async worker => {
      const broken = new Promise((resolve, reject) => { worker.once('error', reject); worker.once('exit', () => reject(new Error(`a worker of the ${name} ended early`))); }); broken.catch(() => {});
      while (next < items.length) {
        const from = next; next += chunk;
        const given = await Promise.race([broken, new Promise(resolve => { worker.once('message', resolve); worker.postMessage({ job, items: items.slice(from, from + chunk) }); })]);
        given.forEach((answer, at) => { answers[from + at] = answer; });
      }
    };
    try { await Promise.race([Promise.all(workers.map(work)), late]); } finally { clearTimeout(timer); }
    return answers;
  }
  // A meant entry settles each text it names in each place it names, and nothing else. One that settles nothing is a line too,
  // or it would stand there until a later loss fits it.
  #report(lost, meant) {
    const settled = new Set(); let lines = 0; const mark = ({ short }, place) => JSON.stringify([short, place]);
    for (const { texts, where, why } of meant) for (const short of texts) for (const place of where) {
      const count = lost.filter(item => item.short === short && item.where.includes(place)).length; if (count) settled.add(mark({ short }, place)); else lines += 1;
      this.#out.write(count ? `  meant, ${count} settled (${place}): ${JSON.stringify(short)}: ${why}\n` : `  MEANT, but not lost (${place}): ${JSON.stringify(short)}: take it out\n`);
    }
    let open = lost.map(item => ({ ...item, where: item.where.filter(place => !settled.has(mark(item, place))) })).filter(({ where }) => where.length);
    for (; ; lines += 1) {
      if (!open.length) return lines;
      const count = new Map(); for (const { short } of open) for (const word of wordsOf(short)) count.set(word, (count.get(word) || 0) + 1);
      const word = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0]; const group = open.filter(({ short }) => wordsOf(short).has(word));
      const texts = [...new Set(group.map(({ short }) => short))].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)); const [{ text }] = group.filter(({ short }) => short === texts[0]).sort((a, b) => a.text.length - b.text.length);
      this.#out.write(`  LOST ${group.length} with ${word} (${checksOf(group)}): ${JSON.stringify(texts)}, the first from ${JSON.stringify(text)}\n`);
      open = open.filter(item => !group.includes(item));
    }
  }
}
const placeOf = (check, setting) => `${check}: ${setting}`;
// The tables of one side, read from its own files, with every check and setting they ask.
function tablesOf(root, side) {
  const folder = path.join(root, TABLES); return (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : []).map(file => {
    const rel = `${TABLES}/${file}`; let table; try { table = require(path.join(root, rel)); } catch (error) { throw new Error(`${side}${rel} is no table: ${error.message}`); }
    if (!table.readers?.length || !table.cases) throw new Error(`${side}${rel} has no reader or no cases`); const mute = table.readers.find(({ settings }) => !settings?.length); if (mute) throw new Error(`${side}${rel}: the ${mute.name} has no setting to ask`);
    return { ...table, rel, lists: side ? [] : listsOf(root, table.cases, side), places: table.readers.flatMap(({ name, settings }) => settings.map(setting => placeOf(name, setting))) };
  });
}
// The named lists of cases. `mayLack`, for a main without any table: a file or list it does not have either is left out, and named.
const listsOf = (root, cases, side, { mayLack = false } = {}) => Object.entries(cases).flatMap(([file, names]) => { const at = path.join(root, file); return mayLack && !fs.existsSync(at) ? [] : readCases(fs.readFileSync(at, 'utf8'), `${side}${file}`, names, { mayLack }).map(({ list, texts }) => ({ name: `${file} ${list}`, texts })); });
function checkOwn({ rel, asks, meant }) {
  for (const { texts, where, why } of meant) if (![texts, where].every(list => Array.isArray(list) && list.length) || !/\p{L}/u.test(why || '')) throw new Error(`a meant entry of ${rel} needs its texts, where they are lost and a reason: ${JSON.stringify({ texts, where, why })}`);
  const wrong = asks.find(one => !path.posix.normalize(one).startsWith('repo/tests/')); if (wrong) throw new Error(`${rel} may take only files of repo/tests to main, never ${wrong}, or main would be asked by this checkout's own code`);
}
const checksOf = items => [...new Set(items.flatMap(({ where }) => where))].join(', ');
// The words and arrows of a shortened text; one that is X alone counts as X.
const wordsOf = text => { const words = (text.match(/[<>]+|[^\s;|&(){}<>'"]+/g) || []).filter(word => word !== 'X'); return new Set(words.length ? words : ['X']); };

async function main(argv, { root = path.resolve(__dirname, '..', '..'), out = process.stdout, environment } = {}) {
  try {
    const options = { ...OPTIONS }; for (let at = 0; at < argv.length; at += 2) {
      const [name, value = ''] = argv.slice(at, at + 2); const isNumber = Object.hasOwn(OPTIONS, name) && /^\d+(?:\.\d+)?$/.test(value) && Number(value) > 0 && (name === '--minutes' || Number.isInteger(Number(value)));
      if (!isNumber && !(name === '--base' && value)) throw new Error(`${name} ${value} is no option of this command; see the top of repo/scripts/toolkit-compare-main.cjs`);
      options[name] = isNumber ? Number(value) : value;
    }
    const lines = await new Comparison({ root, options, out, environment }).run();
    out.write(lines ? `${lines} line(s) open: fix each, or name its texts and where they are lost in a meant entry with the reason.\n` : 'Nothing that main stops in the texts read is let through here, but for what is meant.\n');
    return lines ? 1 : 0;
  } catch (error) { out.write(`Not compared: ${error.message}\n`); return 2; }
}

if (isMainThread && require.main === module) {
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(2));
  main(process.argv.slice(2)).then(code => { process.exitCode = code; });
}

module.exports = Object.freeze({ Comparison, main });
