#!/usr/bin/env node
'use strict';

// Shows what main stops and this checkout lets through, so a safety check that became looser is seen before its first review.
// It takes the cases of a reader's own tests, main's and this checkout's, joins them into new texts too, asks main's reader and
// this checkout's about each, and shortens every text whose answer was lost. The texts are read, never run:
//   node repo/scripts/toolkit-compare-main.cjs [--base <commit>] [--seed <n>] [--texts <n>] [--workers <n>] [--minutes <n>]
// Without --base, main is DIFF_BASE, else where HEAD left origin/main. The tables are repo/tests/decisions/*.cjs. The same seed
// and number of texts print the same lines. A line is settled by a fix, or by a `meant` entry of its table that names the
// shortened texts and says why. Exit 0: nothing is left open. 1: a line is. 2: not compared, with the reason.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { CaseJoiner, readCases, shrink } = require('./toolkit-compare-texts.cjs');
const { diffBase } = require('./toolkit-diff-base.cjs');
const { removeHeld } = require('./toolkit-held-remove.cjs');
const { checkoutAt } = require('./toolkit-plugin-checkout.cjs');

const TABLES = 'repo/tests/decisions';
const INSTALLED = Object.freeze([':(glob).*-plugin/**', 'repo/scripts', 'repo/contracts', 'repo/docs/CHANGELOG.md', 'skills', 'package.json']); // what a check can reach
const OPTIONS = Object.freeze({ '--seed': 1, '--texts': Infinity, '--workers': 2, '--minutes': 30 });
const CHUNK = 20; // texts handed to a worker at a time

// In a worker: one reader of a table, main's and this checkout's side by side.
class TwoReaders {
  #main; #head;
  constructor({ table, reader, roots }) {
    const before = new Set(Object.keys(require.cache)); this.#main = this.#open('main', roots.main, table, reader); this.#main('X');
    // A table that loads its reader from a fixed path would ask this checkout twice, and nothing would ever be lost.
    const real = file => fs.realpathSync.native(file); const strange = Object.keys(require.cache).find(file => !before.has(file) && real(file).startsWith(real(roots.head) + path.sep));
    if (strange) throw new Error(`main's side of ${table} loads ${strange} of this checkout, so it would be compared with itself`);
    this.#head = this.#open('this checkout', roots.head, table, reader);
  }
  // Asks one side for its answers: an `r` (refused) or `p` (passed) for each setting. Anything else is no answer.
  #open(side, root, table, at) {
    const { name, settings, open } = require(path.join(root, table)).readers[at]; let ask;
    try { ask = open(); } catch (error) { throw new Error(`the ${name} of ${side} could not be loaded: ${error.message}`); }
    return text => {
      let said; try { said = ask(text); } catch (error) { throw new Error(`the ${name} of ${side} broke off on ${JSON.stringify(text)}: ${error.message}`); }
      if (typeof said !== 'string' || said.length !== settings.length || /[^rp]/.test(said)) throw new Error(`the ${name} of ${side} gave no answer on ${JSON.stringify(text)}: ${said}`);
      return said;
    };
  }
  // Main's answers and this checkout's; where main stops nothing, nothing can be lost, so only main is asked.
  answers(text) { const main = this.#main(text); return [main, main.includes('r') ? this.#head(text) : main]; }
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
  #root; #options; #out; #until; #running = new Set();
  constructor({ root, options, out, environment = process.env }) {
    this.#root = root; this.#options = options; this.#out = out; this.#until = Date.now() + options['--minutes'] * 60000;
    this.base = diffBase({ git: args => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }), environment: options['--base'] ? { DIFF_BASE: options['--base'] } : environment });
  }
  // The number of lines left open. The scratch folder holds main's copy and all that the workers write, and goes also after a failure.
  async run() {
    const folder = path.join(this.#root, TABLES); const tables = fs.existsSync(folder) ? fs.readdirSync(folder).sort().map(name => this.#table(`${TABLES}/${name}`)) : [];
    if (!tables.length) throw new Error(`${TABLES} holds no table to compare`);
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-compare-')); const clear = () => removeHeld(scratch, { what: 'the scratch copy of main' }); process.once('exit', clear);
    try {
      const main = path.join(scratch, 'main'); checkoutAt({ root: this.#root, commit: this.base, dest: main, paths: [...INSTALLED, ...tables.flatMap(({ table }) => Object.keys(table.cases))] });
      const known = tables.map(({ table }) => casesOf(main, table, { mayLack: true })); // read before the tables' own files go over them
      let open = 0; for (const [at, given] of tables.entries()) open += await this.#compare(given, known[at], main, scratch);
      return open;
    } finally { await Promise.all([...this.#running].map(worker => worker.terminate())); clear(); process.off('exit', clear); }
  }
  #table(rel) {
    let table; try { table = require(path.join(this.#root, rel)); } catch (error) { throw new Error(`${rel} is no table: ${error.message}`); }
    if (!table.readers?.length) throw new Error(`${rel} has no reader`);
    for (const { texts, why } of table.meant) if (!Array.isArray(texts) || !texts.length || !/\p{L}/u.test(why || '')) throw new Error(`a meant entry of ${rel} needs its texts and a reason: ${JSON.stringify({ texts, why })}`);
    const wrong = table.asks.find(one => !path.posix.normalize(one).startsWith('repo/tests/')); if (wrong) throw new Error(`${rel} may take only files of repo/tests to main, never ${wrong}, or main would be asked by this checkout's own code`);
    return { rel, table, cases: casesOf(this.#root, table) };
  }
  async #compare({ rel, table, cases }, before, main, scratch) {
    for (const one of [rel, ...table.asks]) fs.cpSync(path.join(this.#root, one), path.join(main, one), { recursive: true });
    const known = new Set(before); const added = cases.filter(text => !known.has(text)); const asTheyStand = [...new Set([...added, ...known, ...cases])]; const seed = this.#options['--seed'];
    this.#out.write(`${table.name}: main ${this.base.slice(0, 7)}, seed ${seed}, ${known.size} cases on main, ${cases.length} here (${added.length} new)\n`);
    const lost = []; for (const [at, reader] of table.readers.entries()) lost.push(...await this.#reader(reader, new CaseJoiner({ cases, added, seed }), asTheyStand, { table: rel, reader: at, roots: { main, head: this.#root }, compares: true }, scratch));
    return this.#report(lost, table.meant);
  }
  async #reader({ name, texts: most, settings }, joiner, asTheyStand, data, scratch) {
    const texts = joiner.draw(Math.min(most, this.#options['--texts']), asTheyStand);
    const workers = Array.from({ length: this.#options['--workers'] }, () => { const worker = new Worker(__filename, { workerData: data, env: { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch } }); this.#running.add(worker); return worker; });
    const said = await this.#ask(workers, 'answers', texts, name); const stopped = said.filter(([main]) => main.includes('r')).length;
    const unread = settings.filter((setting, at) => !said.some(([main]) => main[at] === 'r')); if (unread.length) throw new Error(`main's ${name} stops none of the ${texts.length} texts in ${unread.join(', ')}, so nothing was compared there`);
    const lost = texts.map((text, at) => ({ text, settings: lostIn(said[at]) })).filter(item => item.settings.length);
    const short = await this.#ask(workers, 'shorten', lost, name, 1);
    await Promise.all(workers.map(worker => { this.#running.delete(worker); return worker.terminate(); }));
    this.#out.write(`  ${name}: ${texts.length} texts read, main stops ${stopped}, ${lost.length} of them pass here\n`);
    return lost.map((item, at) => ({ text: item.text, short: short[at], where: item.settings.map(one => `${name} ${settings[one]}`) }));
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
  #report(lost, meant) {
    let open = lost;
    for (const { texts, why } of meant) {
      const settled = open.filter(item => texts.includes(item.short)); open = open.filter(item => !settled.includes(item));
      this.#out.write(`  meant, ${settled.length} settled (${settled.length ? checksOf(settled) : 'take this entry out'}): ${JSON.stringify(texts)}: ${why}\n`);
    }
    for (let lines = 0; ; lines += 1) {
      if (!open.length) return lines;
      const count = new Map(); for (const { short } of open) for (const word of wordsOf(short)) count.set(word, (count.get(word) || 0) + 1);
      const word = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0]; const group = open.filter(({ short }) => wordsOf(short).has(word));
      const texts = [...new Set(group.map(({ short }) => short))].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)); const [{ text }] = group.filter(({ short }) => short === texts[0]).sort((a, b) => a.text.length - b.text.length);
      this.#out.write(`  LOST ${group.length} with ${word} (${checksOf(group)}): ${JSON.stringify(texts)}, the first from ${JSON.stringify(text)}\n`);
      open = open.filter(item => !group.includes(item));
    }
  }
}
// Each case once. A file that main does not have yet gives none; here a missing one is an error.
const casesOf = (root, { cases }, given = {}) => [...new Set(Object.entries(cases).flatMap(([file, names]) => { const at = path.join(root, file); return given.mayLack && !fs.existsSync(at) ? [] : readCases(fs.readFileSync(at, 'utf8'), `${given.mayLack ? "main's " : ''}${file}`, names, given); }))];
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
    out.write(lines ? `${lines} line(s) open: fix each, or name its texts in a meant entry with the reason.\n` : 'Nothing main stops in these texts is let through here, but for what is meant.\n');
    return lines ? 1 : 0;
  } catch (error) { out.write(`Not compared: ${error.message}\n`); return 2; }
}

if (isMainThread && require.main === module) {
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(2));
  main(process.argv.slice(2)).then(code => { process.exitCode = code; });
}

module.exports = Object.freeze({ Comparison, main });
