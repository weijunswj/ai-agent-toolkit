#!/usr/bin/env node
'use strict';

// Gate post writer. The failure it prevents: a review or build chat types its verdict comment or its pull
// request body's route stamp by hand, and the checks refuse each slip (179 refusals on one computer in the
// week to 15 December 2026), so the chat spends turns on format.
//
//   verdict --pr <n> [--repo <owner/name>] --report <saved report> --out <file> [--always-ask "<entry's words>"]...
//       writes a G2 verdict comment from the report's one `## Verdict comment` section. --always-ask marks the pull
//       request as touching an entry of the repository's always-ask list its files do not show (owner-ask.cjs); the
//       ones its own description names are copied in, so a later edit of the description takes none back. A PASS needs a
//       line confirming each `Built on` and `Over the size limit` bullet its description holds (review-cap.cjs);
//   body --body-file <draft> --title <title> --out <file> [--pr <n>] [--repo <owner/name>]
//       puts this G1 chat's own route stamp into a pull request body, then runs toolkit-pr-body.cjs on it;
//       a chat that is no declared gate leaves the body's stamp lines as they are.
// --out must name a new file: the command never writes over or removes a file it did not write.
//
// Each prints the one command that posts the file. It posts nothing itself: a post from inside a script would
// pass the review hook unseen. It holds no copy of the format and loosens no check: the fields are read by the
// readers the landing uses (g2-verdict.cjs, review-cap.cjs, programme-rows.cjs), and before the command is
// printed the hook's own check (toolkit-gate-route.cjs, preToolUse) is asked about that exact command and file.
// The reading is default-deny: a line above the section's first blank line that is not a field, or a field
// below it, is refused, so no finding is left out of the counts. Every slip is named in one run.
//
// Exit 0: written, command printed. Exit 1: refused with the cause; a missing --out folder, or one this run cannot write
// to, is refused before the hook and the body's pre-flight run. Exit 2: bad arguments, a body the pre-flight could not
// check, or a passing body that could not be written to --out (as when the folder's permissions refuse the file only
// once it is made, which Windows can), told in the pre-flight's words. On 1 and 2 no file of this run is left at
// --out, so the same command runs again once the cause is fixed.
// --out is made only as it is filled, so a run stopped part way leaves no file, save in that instant an empty one, which
// the next run's refusal names.

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { spawnSync } = require('node:child_process');
const route = require('./toolkit-gate-route.cjs');
const prBody = require('./toolkit-pr-body.cjs');
const { descriptionGrowth } = require('./toolkit-census.cjs');
const { githubSlug } = require('./toolkit-permissions.cjs');
const { cloudSession } = require('./toolkit-governance-binding.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };
const RECONCILER = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
const g2 = require(path.join(RECONCILER, 'g2-verdict.cjs'));
const { WRITERS } = require(path.join(RECONCILER, 'writer-standing.cjs'));
const cap = require(path.join(RECONCILER, 'review-cap.cjs'));
const { askLine, askedWords, wordsProblem } = require(path.join(RECONCILER, 'owner-ask.cjs'));
const rows = require(path.join(RECONCILER, 'programme-rows.cjs'));
const { markdownLines } = require(path.join(RECONCILER, 'programme-page-layout.cjs'));
const { ProgrammeError, resolveExecutable } = require(path.join(RECONCILER, 'resolve-executable.cjs'));

class Refused extends Error {}

// Long enough for a computer at full load; past it the answer is to run the command again.
const GIT_LIMIT_MS = 60000;
const HEAD_LIMIT_MS = 30000;
const SECTION = '## Verdict comment';
const FORM = `${SECTION}

Verdict: <PASS|FAIL> <full head SHA> tier=<LIGHT|NORMAL|RISKY>
Rows #<task>: <row ids the pull request settles>   (or Rows: none)
Finding: <id> kind=<kind> family=<family> then=<mark>
Proof: <id> <input|trace|guard|data|secret|people> <where, or what is at risk>   (each rare-untested then=row Low; data is work or data)
Accepted: <id> kind=rare-untested family=<family> file=<path> not=guard,data,secret,people why=<reason>

<the comment's text, up to the next heading>
`;
const FORM_HELP = `Put this section in the report, save the report, then run the command. Write ${cap.FINDING_FORMAT}. A rare-untested Low is a row only with proof: ${cap.PROOF_FORMAT}. Without it, write ${cap.ACCEPTED_FORMAT}: it stays here, needs no row and holds nothing. Look first with \`toolkit-lookup.cjs --accepted <file or family>\`: leave out one already accepted, unless you saw it happen. Where the repository limits what one pull request may add, a PASS confirms each of the description's two bullets once you checked it: \`Built on: confirmed\`, \`Over the size limit: confirmed\`. Optional fields: \`Review class: merge-resolution from=<PASS head>\` and \`Carry: body-only uat=<state>\`. The stamp, the counts and the report link are written for you.\n\n${FORM}`;
const FIELD = /^(Verdict|Rows|Lows|Mediums|Finding|Proof|Accepted Lows|Accepted|Review class|Carry|Built on|Over the size limit)\b/;
// A field written below the fields, where no reader would count it.
const STRAY = /^(?:\s*(?:Verdict|Toolkit-G2|Rows(?: #\d+)?|Lows|Mediums|Accepted Lows|Review class|Carry)|[\s>*_`-]*Finding|[^A-Za-z]*(?:Finding|Accepted|Proof)(?=:[\s*_`]*[LM]\d)):/i;
// The two that confirm a bullet, which are fields only where the repository limits what one pull request may add.
const CONFIRM = /^(?:Built on|Over the size limit)\b/;
const CONFIRM_STRAY = /^\s*(?:Built on|Over the size limit):/i;
// Characters a double-quoted path cannot hold in every shell.
const UNSAFE_PATH = /[\p{Quotation_Mark}\p{C}`$\\]/u;
const clip = line => `"${line.slice(0, 80)}"`;

// A G2 verdict comment built from a report's text.
class VerdictPost {
  #stamp; #link; #readRows;

  constructor({ stamp, link, readRows = rows.newestVerdict }) { this.#stamp = stamp; this.#link = link; this.#readRows = readRows; }

  // The section's fields (up to its first blank line) and its text.
  static section(report) {
    const { lines, unfinished } = markdownLines(report.replace(/\r\n/g, '\n'));
    const starts = lines.flatMap((line, at) => (line.top && line.text === SECTION ? [at] : []));
    if (starts.length !== 1) throw new Refused(`the report needs exactly one \`${SECTION}\` heading (it has ${starts.length}). ${FORM_HELP}`);
    if (unfinished) throw new Refused('a code block, HTML block or details section in the report never closes, so where the comment ends is not known.');
    const rest = lines.slice(starts[0] + 1);
    const next = rest.findIndex(line => line.top && /^ {0,3}#{1,2}(?:\s|$)/.test(line.text));
    const own = next < 0 ? rest : rest.slice(0, next);
    while (own.length && !own[0].text.trim()) own.shift();
    const blank = own.findIndex(line => !line.text.trim());
    return blank < 0 ? { fields: own.map(line => line.text), below: [] } : { fields: own.slice(0, blank).map(line => line.text), below: own.slice(blank) };
  }

  // `asked` are the always-ask words the reviewer and the pull request's description give. Words a header cannot hold
  // are written as a line that names no entry, which asks too. `limited` is whether the repository sets a size limit (null:
  // not known here) and `said` what its two bullets say there (review-cap.cjs setsLimit, bodyClaims).
  build(report, { asked = [], limited = null, said = { built: null, over: null } } = {}) {
    const marks = [...new Set(asked.map(words => askLine(wordsProblem(words) ? 'an entry the description names' : words)))];
    const { fields, below } = VerdictPost.section(report);
    const problems = fields.filter(line => !FIELD.test(line) || (limited === false && CONFIRM.test(line))).map(line => `${clip(line)} is not a field`);
    const by = name => fields.filter(line => FIELD.exec(line)?.[1] === name);
    const one = name => { const found = by(name); if (found.length > 1) problems.push(`the section has ${found.length} "${name}" lines`); return found[0] ?? null; };
    const first = (one('Verdict') || '').replace(/^Verdict: /, 'Toolkit-G2: ');
    const head = g2.VERDICT.exec(first)?.[2];
    if (!head) problems.push('it needs one line `Verdict: <PASS|FAIL> <full head SHA> tier=<LIGHT|NORMAL|RISKY>`');
    const findings = by('Finding');
    const seen = new Set();
    const read = [];
    for (const line of findings) {
      // Each line alone through the landing's reader, so every slip is named.
      const medium = /^Finding: M/.test(line);
      const block = cap.readBlock([`Lows: ${medium ? 0 : 1}`, `Mediums: ${medium ? 1 : 0}`, line]);
      // Its id still counts for its Proof line, so that one is not called a stranger.
      if (!block.ok) { problems.push(block.problem); read.push({ id: /^Finding: ([LM]\d+)/.exec(line)?.[1] || '' }); continue; }
      const [{ id, then }] = block.findings;
      if (seen.has(id)) problems.push(`Finding ${id} is listed twice`);
      if (id[0] === 'L' && !then) problems.push(`${id} is a Low with no \`then=\` (row, fix or text)`);
      seen.add(id);
      read.push(block.findings[0]);
    }
    const proofs = by('Proof');
    problems.push(...cap.proofProblems({ findings: read, proofs }));
    const accepted = by('Accepted');
    for (const line of accepted) {
      const block = cap.readBlock(['Lows: 0', 'Mediums: 0', 'Accepted Lows: 1', line]);
      if (!block.ok) { problems.push(block.problem); continue; }
      const [{ id }] = block.accepted;
      if (seen.has(id)) problems.push(`${id} is listed twice (a Low is a Finding or accepted, once)`);
      seen.add(id);
    }
    for (const line of [...proofs, ...accepted]) if (g2.resolutionFrom([line]) !== null) problems.push(`${clip(line)} names a merge-resolution review or a \`from=<commit>\`, which makes the verdict unusable at landing: reword it`);
    const counts = [['Lows', 'L'], ['Mediums', 'M']].map(([name, letter]) => {
      const count = findings.filter(line => line.startsWith(`Finding: ${letter}`)).length;
      const line = one(name);
      if (line !== null && line !== `${name}: ${count}`) problems.push(`the report says ${clip(line)} but lists ${count}`);
      return `${name}: ${count}`;
    });
    const acceptedCount = one('Accepted Lows');
    if (acceptedCount !== null && acceptedCount !== `Accepted Lows: ${accepted.length}`) problems.push(`the report says ${clip(acceptedCount)} but lists ${accepted.length}`);
    const claims = by('Rows').map(line => { const read = rows.parseRowsLine(line); if (!read) problems.push(`${clip(line)} does not read as a rows line (\`Rows: 5, 6 (part)\`, \`Rows #<task>: 5\` or \`Rows: none\`)`); return read; });
    if (!claims.length) problems.push('it needs a Rows line (`Rows: none` when the pull request settles none)');
    if (claims.length > 1 && claims.every(Boolean) && (claims.some(claim => claim.task === null) || new Set(claims.map(claim => claim.task)).size < claims.length)) problems.push('with several Rows lines, each names its own task (`Rows #<task>: ...`)');
    const review = one('Review class');
    const from = review && g2.resolutionFrom([review]);
    if (review && !/^[0-9a-f]{40}$/.test(from)) problems.push(`${clip(review)} does not read as \`Review class: merge-resolution from=<full PASS head>\``);
    const carry = one('Carry');
    if (carry && !g2.CARRY.test(carry)) problems.push(`${clip(carry)} does not read as \`Carry: body-only uat=<state>\``);
    const confirms = limited === false ? [] : Object.values(cap.CONFIRMS).map(one).filter(Boolean);
    for (const line of confirms) if (!Object.values(cap.CONFIRMS).map(cap.confirmLine).includes(line.trimEnd())) problems.push(`${clip(line)} does not read: a bullet that holds is confirmed as \`${cap.confirmLine('<Built on or Over the size limit>')}\`, and one that does not is a finding`);
    // A FAIL whose Carry line says only the description failed lands once that is fixed, so it owes the line the landing asks.
    const passes = first.startsWith('Toolkit-G2: PASS');
    const owes = passes ? cap.unconfirmed(confirms, said) : carry ? cap.unconfirmed(confirms, { ...said, built: null }) : [];
    for (const line of owes) problems.push(`the pull request's description holds a bullet ${passes ? 'a PASS' : 'a FAIL with a Carry line, which can land,'} confirms: check that it is true, then add \`${line}\` (one that is not is a finding, and no ${passes ? 'PASS' : 'Carry line'})`);
    for (const { text, top } of below) {
      if (top && (STRAY.test(text) || (limited && CONFIRM_STRAY.test(text)))) problems.push(`${clip(text)} stands below the fields' first blank line, where it would not count: move it up, or reword it`);
      else if (g2.resolutionFrom([text]) !== null) problems.push(`${clip(text)} names a merge-resolution review or a \`from=<commit>\` in the text, which makes the verdict unusable at landing: reword it`);
    }
    if (problems.length) throw new Refused(`the report's \`${SECTION}\` section does not hold:\n${problems.map(problem => `- ${problem}`).join('\n')}`);
    const text = below.map(line => line.text).join('\n').trim();
    const body = [first, this.#stamp, ...by('Rows'), ...[review, carry].filter(Boolean), ...confirms, ...marks, ...counts, ...findings, ...proofs, ...(accepted.length ? [`Accepted Lows: ${accepted.length}`, ...accepted] : []), '', '---', '', ...(text ? [text, ''] : []), `Report: ${this.#link}`, ''].join('\n');
    this.#readBack(body, { head, findings, proofs, accepted, claims, from, carry: carry && g2.CARRY.exec(carry)[1] });
    return { body, head };
  }

  // The finished comment, read as the landing and the row ticking read it: each Rows line by its own task,
  // and a bare one as the only task the pull request names.
  #readBack(body, { head, findings, proofs, accepted, claims, from, carry }) {
    const comments = [{ body, author_association: WRITERS[0], created_at: new Date(0).toISOString() }];
    const read = g2.verdictFor(comments, head, g2);
    const block = cap.readBlock(read ? read.header : []);
    const ticked = claims.map(claim => this.#readRows(comments, { carryFloor: g2.carryFloor, task: claim.task, alone: true }));
    const same = read && block.ok && block.findings.length === findings.length && block.accepted.length === accepted.length && block.proofs.length === proofs.length
      && isDeepStrictEqual([read.route, read.resolution, read.carry, ...ticked.flatMap(one => [one.carry, one.rows])], [this.#stamp, from, carry, ...claims.flatMap(claim => [carry, claim])]);
    if (!same) throw new Refused(`the finished comment would not be read back as written: ${block.problem || 'its Rows, Carry, Review class, Proof or Accepted line would not be read as it stands'}.`);
  }
}

// A G1 pull request body with exactly one route stamp, its own chat's.
class BodyPost {
  #stamp;

  constructor({ stamp }) { this.#stamp = stamp; }

  build(text) {
    const lines = text.split('\n');
    const old = lines.flatMap((line, at) => (route.stampLines(line).length ? [at] : []));
    const mixed = old.find(at => route.stampStatus(lines[at], 'BUILDER').stamp !== lines[at].trim());
    if (mixed !== undefined) throw new Refused(`line ${mixed + 1} holds a route stamp and other words, so it is not removed for you: put the stamp on a line of its own or take it out.`);
    const kept = lines.filter((_, at) => !old.includes(at));
    const uat = markdownLines(kept.join('\n')).lines.findIndex(line => line.top && /^UAT: /.test(line.text));
    const end = kept.at(-1) === '' ? kept.length - 1 : kept.length;
    const at = old.length ? old[0] : uat >= 0 ? uat : end;
    // At the end of a text with no last line break, the line above needs the break the stamp leaves off.
    const eol = text.includes('\r\n') ? '\r' : '';
    if (at === kept.length && at > 0 && eol && !kept[at - 1].endsWith('\r')) kept[at - 1] += eol;
    kept.splice(at, 0, at === kept.length ? this.#stamp : this.#stamp + eol);
    return kept.join('\n');
  }
}

// Reads a report as its evidence store's remote branch holds it, with local git reads only.
class StoredReport {
  #run; #environment; #cwd;

  constructor({ run = spawnSync, environment = process.env, cwd = process.cwd() } = {}) { this.#run = run; this.#environment = environment; this.#cwd = cwd; }

  #git(folder, args) {
    const environment = Object.fromEntries(Object.entries(this.#environment).filter(([name]) => !/^GIT_/i.test(name)));
    const result = this.#run(resolveExecutable('git', { environment: this.#environment, cwd: this.#cwd }), ['--literal-pathspecs', '-C', folder, ...args], { encoding: 'utf8', env: environment, timeout: GIT_LIMIT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    if (result.error?.code === 'ETIMEDOUT') throw new Refused('git ran out of time on this computer, so nothing was written. Run it again.');
    if (result.error) throw new Refused(`git could not run: ${result.error.message}`);
    return { status: result.status, out: String(result.stdout) };
  }

  // owner/name of a checkout's origin on github.com, or null.
  origin(folder) { return githubSlug(this.#git(folder, ['remote', 'get-url', 'origin']).out); }

  read(file) {
    const full = path.resolve(this.#cwd, file);
    const [folder, name] = [path.dirname(full), path.basename(full)];
    const refuse = why => { throw new Refused(`the report ${file} ${why}. Save it to the evidence store with \`toolkit-store.cjs save\`, then run this again.`); };
    const tracked = this.#git(folder, ['ls-files', '--full-name', '-z', '--error-unmatch', '--', name]);
    if (tracked.status !== 0) refuse('is not saved in an evidence store checkout');
    const changed = this.#git(folder, ['diff', '--quiet', 'HEAD', '--', name]).status;
    if (changed !== 0) refuse(changed === 1 ? 'changed since it was saved' : 'could not be compared with its saved copy');
    const place = tracked.out.split('\0')[0];
    const commit = this.#git(folder, ['log', '-1', '--format=%H', 'HEAD', '--', name]).out.trim();
    const branch = this.#git(folder, ['rev-parse', '--abbrev-ref', 'HEAD']).out.trim();
    if (!commit || this.#git(folder, ['merge-base', '--is-ancestor', commit, `refs/remotes/origin/${branch}`]).status !== 0) refuse('is not on the store\'s remote branch');
    const store = this.origin(folder);
    const text = this.#git(folder, ['cat-file', 'blob', `${commit}:${place}`]);
    const short = this.#git(folder, ['rev-parse', '--short=7', commit]).out.trim();
    if (!store || text.status !== 0 || !short) refuse('is in a checkout whose GitHub address or saved text could not be read');
    return { text: text.out, link: `https://github.com/${store}/blob/${short}/${place.split('/').map(encodeURIComponent).join('/')}` };
  }
}

// The pull request's current head and its description's always-ask words and claims, read once. The head is for a note only: a
// verdict on the reviewed head counts as a round whatever came after.
class PullRequestHead {
  #run; #environment; #cwd;

  constructor({ run = spawnSync, environment = process.env, cwd = process.cwd() } = {}) { this.#run = run; this.#environment = environment; this.#cwd = cwd; }

  #get(endpoint) {
    const { GitHubTransport } = require(path.join(RECONCILER, 'programme-state.cjs'));
    return new GitHubTransport({ ghPath: resolveExecutable('gh', { environment: this.#environment, cwd: this.#cwd }), timeoutMs: HEAD_LIMIT_MS, run: this.#run, env: this.#environment }).request('GET', endpoint);
  }

  // Whether the repository sets a size limit on its default branch (review-cap.cjs setsLimit).
  #limited(repository) {
    return cap.setsLimit(file => {
      const { status, json } = this.#get(`repos/${repository}/contents/${file}`);
      if (status !== 200 && status !== 404) throw new Error(`GitHub answered ${status}`);
      return status === 404 ? null : Buffer.from(String(json?.content ?? ''), 'base64').toString('utf8');
    });
  }

  // Where the open pull request stands on GitHub, as { head, base }, or null when that was not read.
  at(repository, number) {
    try {
      const { status, json } = this.#get(`repos/${repository}/pulls/${number}`);
      return status === 200 && json?.head?.sha && json.base?.ref ? { head: json.head.sha, base: json.base.ref } : null;
    } catch { return null; }
  }

  // { note, asked, limited, claims }, the claims only where a size limit asks for them.
  read(repository, number, head) {
    let now = null, why, asked = [], claims, limited = null;
    try {
      const answer = this.#get(`repos/${repository}/pulls/${number}`);
      now = answer.status === 200 ? answer.json?.head?.sha : null;
      if (now) [asked, claims, limited] = [askedWords(answer.json.body), cap.bodyClaims(answer.json.body), this.#limited(repository)];
      why = `GitHub answered ${answer.status}`;
    } catch (error) { why = error.details?.timed_out ? 'the read ran out of time' : error.message; }
    if (!now) return { asked, note: `Note: the pull request's head was not read (${why}), so check yourself that it is still ${head}, give any "Always ask:" line of its description with --always-ask, and confirm its "${Object.values(cap.CONFIRMS).join('" and "')}" bullets where the repository limits what one pull request may add.` };
    const unsure = limited === null && Object.values(claims).some(text => text !== null) ? `Note: whether this repository limits what one pull request may add was not read, so confirm the description's "${Object.values(cap.CONFIRMS).join('" and "')}" bullets yourself if it does.` : null;
    const moved = now === head ? null : `Note: the pull request's head is now ${now}, not the reviewed ${head}. This verdict still counts as a round; the commits after it are not reviewed.`;
    return { asked, limited, claims: limited ? claims : undefined, note: [moved, unsure].filter(Boolean).join('\n') || null };
  }
}

// The review hook's own decision for this chat and its answer on the command to be printed. The one-chat record
// is a stand-in, so nothing is recorded before the real post.
class HookCheck {
  #environment; #cwd; #file;

  constructor({ environment = process.env, cwd = process.cwd() } = {}) { this.#environment = environment; this.#cwd = cwd; this.#file = route.transcriptFor(environment) || ''; }

  decision() {
    const decision = route.evaluate({ input: { transcript_path: this.#file }, environment: this.#environment });
    if (decision.deny) throw new Refused(decision.deny);
    return decision;
  }

  refusal(command) {
    return route.preToolUse({ tool_name: 'Bash', tool_input: { command }, cwd: this.#cwd, transcript_path: this.#file }, { environment: this.#environment, gateChats: { judge: () => ({}) } });
  }
}

const FLAGS = { verdict: { needs: ['--pr', '--report', '--out'], takes: ['--repo', '--always-ask'] }, body: { needs: ['--body-file', '--title', '--out'], takes: ['--pr', '--repo'] } };
const USAGE = 'Usage: node repo/scripts/toolkit-gate-post.cjs verdict --pr <n> [--repo <owner/name>] --report <saved report> --out <file> [--always-ask "<words of the entry>"]...\n'
  + '       node repo/scripts/toolkit-gate-post.cjs body --body-file <draft> --title <title> --out <file> [--pr <n>] [--repo <owner/name>]\n';

function parse([command, ...rest]) {
  const flags = Object.hasOwn(FLAGS, command ?? '') ? FLAGS[command] : null;
  const options = {};
  for (let at = 0; flags && at < rest.length; at += 2) {
    if (![...flags.needs, ...flags.takes].includes(rest[at]) || rest[at + 1] === undefined) return null;
    if (rest[at] === '--always-ask') { (options[rest[at]] ??= []).push(rest[at + 1]); continue; }
    if (Object.hasOwn(options, rest[at])) return null;
    options[rest[at]] = rest[at + 1];
  }
  const valid = flags && flags.needs.every(name => options[name]) && /^[1-9]\d{0,8}$/.test(options['--pr'] ?? '1') && /^[\w.-]+\/[\w.-]+$/.test(options['--repo'] ?? 'o/r');
  return valid ? { command, options } : null;
}

function main(argv = process.argv.slice(2), { cwd = process.cwd(), environment = process.env, stdout = process.stdout, stderr = process.stderr, run = spawnSync,
  report = new StoredReport({ run, environment, cwd }), head = new PullRequestHead({ environment, cwd }), hook = new HookCheck({ environment, cwd }) } = {}) {
  const asked = parse(argv);
  if (!asked) { stderr.write(`${USAGE}\n${FORM_HELP}`); return 2; }
  const { command, options } = asked;
  const full = path.resolve(cwd, options['--out']);
  const shown = full.split(path.sep).join('/');
  const repository = () => options['--repo'] || report.origin(cwd) || (() => { throw new Refused('this folder has no github.com origin: name the pull request\'s repository with --repo <owner/name>.'); })();
  // Asks the hook about the file now at --out.
  const checked = line => { const refusal = hook.refusal(line); if (refusal) throw new Refused(refusal); };
  // Whether the file at --out is this run's own: then a refusal removes it, so it is not posted by mistake or in a retry's way.
  let wrote = false;
  // Makes --out, empty and exclusively, and fills it at once, so a file another program made there since the check stops
  // the run and is left as it was, and a run stopped part way (the body's pre-flight takes most of a run) leaves no file.
  const fill = text => {
    try { fs.closeSync(fs.openSync(full, 'wx')); } catch (error) {
      if (error.code === 'EEXIST') throw new Refused(`--out ${shown} appeared while this ran (another program made it), so it is left as it was. Name a new file.`);
      throw error;
    }
    wrote = true;
    fs.writeFileSync(full, text);
  };
  // Removes this run's file; when that fails, says so in words beside the cause instead of a stack trace.
  const removed = () => {
    try { fs.rmSync(full, { force: true }); return ''; } catch (error) { return `${shown} could not be removed (${error.code || error.message}): delete it before you run this again.`; }
  };
  try {
    if (UNSAFE_PATH.test(shown)) throw new Refused(`the --out path ${shown} cannot be read in a command (it holds a quote, $, backtick, backslash or control character). Name another.`);
    // A folder the file cannot be made in is refused here, before the body's pre-flight, which takes most of a run.
    // A file in a folder's place reads as ENOTDIR on Linux and as missing on Windows.
    const folder = path.dirname(full);
    const isFolder = (() => { try { return fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory(); } catch (error) { if (error.code === 'ENOTDIR') return false; throw error; } })();
    if (!isFolder) throw new Refused(`--out ${shown} is in a folder that does not exist. Make the folder, or name a file in one that does.`);
    // The saved report, the draft or any other file there is never written over, nor removed after a refusal.
    // An empty file is what a run stopped between its create and its write leaves, so the refusal names it.
    const there = fs.lstatSync(full, { throwIfNoEntry: false });
    if (there) throw new Refused(there.isFile() && !there.size ? `--out ${shown} already exists and is empty, as a run of this command stopped part way leaves it: delete it if that is what it is, or name a new file. This command writes only a file of its own.` : `--out ${shown} already exists. Name a new file: this command writes only a file of its own.`);
    try { fs.accessSync(folder, fs.constants.W_OK); } catch (error) { throw new Refused(`--out ${shown} is in a folder this run cannot write to (${error.code || error.message}). Name a file in another folder.`); }
    const decision = hook.decision();
    const lines = [];
    if (command === 'verdict') {
      const { text, link } = report.read(options['--report']);
      const slug = repository();
      const post = `gh pr comment ${options['--pr']} --repo ${slug} --body-file ${quotedPath(shown)}`;
      const named = options['--always-ask'] ?? [];
      const wrong = named.map(wordsProblem).find(Boolean);
      if (wrong) throw new Refused(`--always-ask takes an entry's words as the always-ask list has them: ${wrong}.`);
      // The report's own slips are told before GitHub is read.
      const verdict = new VerdictPost({ stamp: decision.stamp, link });
      const pull = head.read(slug, options['--pr'], verdict.build(text).head);
      const built = verdict.build(text, { asked: [...pull.asked, ...named], limited: pull.limited, said: pull.claims });
      fill(built.body);
      checked(post);
      lines.push(`Verdict written: ${shown}`, pull.note, 'Run this line alone, as its own call:', post);
    } else {
      if (!['G1', null].includes(decision.gate)) throw new Refused(`a ${decision.gate} chat writes no pull request body with its stamp; the G1 chat that builds it does.`);
      const raw = fs.readFileSync(path.resolve(cwd, options['--body-file']));
      const draft = raw.toString('utf8');
      if (!Buffer.from(draft, 'utf8').equals(raw)) throw new Refused('the body file is not UTF-8 text. Save it as UTF-8.');
      // A chat that is no declared gate has only `Route: UNVERIFIED` to give, so a builder's stamp stays as it is.
      const stamped = decision.gate ? new BodyPost({ stamp: decision.stamp }).build(draft) : draft;
      const post = options['--pr'] ? `gh pr edit ${options['--pr']} --repo ${repository()} --body-file ${quotedPath(shown)}` : `gh pr create --body-file ${quotedPath(shown)}`;
      // The pre-flight makes the file only once the body passes; a refused body (1) leaves none, a failed write (2) its part.
      const code = prBody.main(['--body-file', '-', '--title', options['--title'], '--out', full], { cwd, stdout, stderr, stdin: stamped, write: (_, text) => fill(text),
        growth: (root, text) => descriptionGrowth(root, text, { environment, pull: options['--pr'] ? () => head.at(repository(), options['--pr']) : null }) });
      if (code !== 0) { const left = wrote ? removed() : ''; if (left) stderr.write(`${left}\n`); return code; }
      checked(post);
      lines.push(...(options['--pr'] ? ['Run this line alone, as its own call:', post] : ['Give this part to `gh pr create`, in a call of its own:', `--body-file ${quotedPath(shown)}`]));
    }
    if (cloudSession(environment)) lines.splice(-1, 0, `In a cloud session, post the text of ${shown} with the GitHub connector instead of:`);
    stdout.write(`${lines.filter(Boolean).join('\n')}\n`);
    return 0;
  } catch (error) {
    const left = wrote ? removed() : '';
    if (!(error instanceof Refused || error instanceof ProgrammeError || error.syscall)) { if (left) stderr.write(`${left}\n`); throw error; }
    stderr.write(`Not written: ${error.message}${left ? ` ${left}` : ''}\n`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ BodyPost, HookCheck, PullRequestHead, Refused, StoredReport, VerdictPost, main });
