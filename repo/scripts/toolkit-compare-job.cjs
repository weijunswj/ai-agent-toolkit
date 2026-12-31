#!/usr/bin/env node
'use strict';

// The CI job that compares a pull request's checks with main's (toolkit-compare-main.cjs), so a check that became looser is red
// before its first review. It starts a comparison only where the pull request changes a file those checks load or start, a data file one
// of them reads (but one that hook-scope.json calls ordinary), or what asks them; where it cannot tell, it compares. It passes with
// nothing to compare and for a push to main. It fails on a loss, and on a comparison that could not be made, with the reason.
// Where nothing is lost but the two sides were not asked quite the same (exit 3 there), it names each difference in the job's summary,
// and the description owes one line for each, under the heading "Compare with main":
//     <the name as printed>: <why this is right, in a sentence of at least five different words>
// Two files that read how a command is spelled need a sentence each, not the same one twice. A merge train is compared too, since two
// members can lose something only together: a loss there is red, and each difference is only named, as its members answer for it.
//   node repo/scripts/toolkit-compare-job.cjs    (GITHUB_EVENT_NAME, DIFF_BASE and PR_BODY as validate.yml sets them)

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { NO_CASE, askedOf, compare } = require('./toolkit-compare-main.cjs');
const { diffBase } = require('./toolkit-diff-base.cjs');
const { CommitReader, GitBlobs, SCOPE, graph } = require('./toolkit-hook-graph.cjs');
const { PackChanges } = require('./toolkit-hook-pack-changes.cjs');
const { packLines } = require('./toolkit-hook-pack-expectations.cjs');

const HEADING = 'Compare with main';
const MINUTES = 12; // the step has 15, so a comparison that is late still says so itself
const WORDS = 5; // different words that make a sentence of a reason

class CompareJob {
  #root; #out; #environment;
  constructor({ root, out, environment }) { this.#root = root; this.#out = out; this.#environment = environment; }
  #git = args => spawnSync('git', ['-C', this.#root, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });

  // The exit code of the job.
  async run() {
    const { GITHUB_EVENT_NAME: event, PR_BODY: body = '' } = this.#environment;
    if (event === 'push') { this.#out.write('A push to main: each pull request was compared before it came here.\n'); return 0; }
    if (event !== 'pull_request') throw new Error(`this runs for a pull request, and the event is ${event || 'not named'}`);
    const base = diffBase({ git: this.#git, environment: this.#environment });
    const why = this.#whyCompare(base);
    if (!why) { this.#out.write(`Nothing to compare: since ${base.slice(0, 7)} no file changed that the checks load, start or read, and nothing that asks them.\n`); return 0; }
    this.#out.write(`Compared with main, as ${why}.\n`);
    const { code, owed } = await compare(['--base', base, '--minutes', String(MINUTES)], { root: this.#root, out: this.#out });
    return code === 3 ? this.#answered(owed, body, new PackChanges(this.#root, {}).isTrain(body, base, this.#out)) : code && 1;
  }

  // Why a comparison is needed, in words, or '' where nothing changed that could change an answer.
  #whyCompare(base) {
    const { status, stdout, stderr } = this.#git(['diff', '--no-renames', '--name-only', '-z', base, 'HEAD']);
    if (status !== 0) throw new Error(`the changed files could not be read: ${stderr}`);
    const { checks, questions, cases } = askedOf(this.#root);
    const changed = stdout.split('\0').filter(Boolean);
    const asking = changed.find(file => [...questions, ...cases].some(one => file === one || file.startsWith(`${one}/`)));
    if (asking) return `${asking} changed, which decides what is asked`;
    const entries = [...checks, ...questions.filter(file => file.startsWith('repo/tests/'))]; const blobs = new GitBlobs({ cwd: this.#root });
    for (const commit of ['HEAD', base]) {
      let loaded; try { loaded = loadedAt(new CommitReader({ blobs, commit: this.#git(['rev-parse', commit]).stdout.trim() }), entries); } catch (error) { return `what the checks load at ${commit.slice(0, 7)} cannot be followed (${error.message})`; }
      const file = changed.find(one => loaded.has(one)); if (file) return `${file} changed, which the checks load, start or read`;
    }
    return '';
  }

  // Names each difference with its line of the description, and what is wrong with a line that does not count. A train owes no line.
  // Nothing is owed where only cases are new: the base is main here, so its checks are what they were.
  #answered(owed, body, isTrain) {
    if (!owed.length) return 0;
    const lines = packLines(body, HEADING).map(line => ({ ...line, text: line.text.replaceAll('`', '') })); const given = new Map();
    const read = owed.map(({ name, why }) => {
      if (isTrain) return { name, why, reason: 'not asked of a merge train, whose members answer for it in their own descriptions' };
      const written = lines.filter(({ text }) => text.startsWith(`${name}:`)); const mine = written.filter(({ seen }) => seen); const reasons = mine.filter(({ under }) => under).map(({ text }) => text.slice(name.length + 1).trim());
      const reason = reasons.find(one => wordsOf(one, name).size >= WORDS); const same = reason && why === NO_CASE ? [...wordsOf(reason, name)].sort().join(' ') : '';
      const fault = !written.length ? 'no line names it' : !mine.length ? 'its line is not shown on the page as text, such as one in a comment or a code block' : !reasons.length ? `its line does not stand under the first "## ${HEADING}" heading` : !reason ? `its reason is no sentence of at least ${WORDS} different words` : same && given.has(same) ? `its reason is the one of ${given.get(same)}, and each such file needs its own` : '';
      if (same && !fault) given.set(same, name); return { name, why, reason, fault };
    });
    const said = read.map(({ name, why, reason, fault }) => `- ${name} (${why}): ${fault ? `NOT ANSWERED, ${fault}` : reason}\n`).join(''); this.#out.write(`Nothing is lost, but this differs from main:\n${said}`);
    if (this.#environment.GITHUB_STEP_SUMMARY) fs.appendFileSync(this.#environment.GITHUB_STEP_SUMMARY, `### Not asked quite as on main\n\nNothing that main stops was found to pass here, but this differs:\n\n${said}`);
    const open = read.filter(({ fault }) => fault); if (!open.length) return 0;
    this.#out.write(`Add a line for each under a "## ${HEADING}" heading in the pull request's description:\n${open.map(({ name }) => `  ${name}: <why this is right, in a sentence>\n`).join('')}`); return 1;
  }
}

// The different words of a reason, in small letters, without the `<blank>` this job prints and the name it is given for.
const wordsOf = (reason, name) => new Set([name, path.posix.basename(name)].reduce((text, own) => text.replaceAll(own, ' '), reason.replace(/<[^<>]*>/g, ' ')).toLowerCase().match(/\p{L}[\p{L}\p{N}'-]*/gu) || []);

// Every file that the checks, and what asks them, load or start at one commit, and the data files that the scope file
// says one of those reads (check-hook-scope.cjs, in the gate, keeps that list whole). Throws where one cannot be followed.
function loadedAt(reader, entries) {
  const scope = JSON.parse(reader.readMany([SCOPE]).get(SCOPE) || '{}'); const [dynamic, dynamicSpawns] = ['dynamic_requires', 'dynamic_spawns'].map(key => new Map((scope[key] || []).map(item => [item.file, item])));
  const nodes = graph(reader, entries.filter(file => reader.isFile(file)), { dynamic, dynamicSpawns, spawns: true });
  for (const [file, node] of nodes) if (node.missing || (node.unresolved.length && !dynamic.has(file)) || (node.unresolvedSpawns.length && !dynamicSpawns.has(file))) throw new Error(`${file} ${node.missing ? 'is missing' : 'loads or starts what cannot be read from its text'}`);
  return new Set([...nodes.keys(), ...[...nodes.values()].flatMap(({ data }) => [...data]), ...(scope.data_reads || []).filter(({ ordinary, readers = [] }) => ordinary !== true && readers.some(file => nodes.has(file))).map(({ file }) => file)]);
}

async function main({ root = path.resolve(__dirname, '..', '..'), out = process.stdout, environment = process.env } = {}) {
  try { return await new CompareJob({ root, out, environment }).run(); } catch (error) { out.write(`The checks could not be compared with main: ${error.message}\n`); return 1; }
}

// A run that ends before its own answer is never a pass, also where something it loads ends it with 0, and one that breaks behind its answer is none either.
if (require.main === module) { let code = 1; process.once('exit', ended => { process.exitCode = code || ended; }); main().then(said => { code = said; }); }

module.exports = Object.freeze({ main });
