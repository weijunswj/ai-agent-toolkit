'use strict';

// repo/CONTROLLER.md is a small core plus the pages under repo/controller/. These tests keep the
// set whole: every page is listed, a page change changes the core (so one bound blob still covers
// every rule), no rule has two homes and every link resolves.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const pages = require('../scripts/sync-controller-pages.cjs');
const { controllerFiles, controllerText } = require('./support/controller-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'repo', 'scripts', 'sync-controller-pages.cjs');
const PAGE_FILES = ['evidence-and-finish.md', 'gates.md', 'principles.md', 'roles-and-routes.md'];
const GATE_RULES = 'repo/contracts/agent-rules/gate-rules.md';
const HARNESS_NAMES = /projects|claude|codex|remote control|opencode|antigravity/i;

// A throwaway copy of the core, its pages and the files they link to.
function copyOfControllerSet(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'controller-pages-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const copy = rel => {
    const target = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(ROOT, ...rel.split('/')), target);
  };
  for (const rel of controllerFiles()) {
    copy(rel);
    const text = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
    for (const [, link] of text.matchAll(/\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue;
      copy(path.posix.join(path.posix.dirname(rel), link));
    }
  }
  return root;
}
// Edits see LF text whatever the checkout's line endings are, so the same edit works on Windows.
const edit = (root, rel, change) => {
  const file = path.join(root, ...rel.split('/'));
  fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')));
};
const run = (root, ...flags) => spawnSync(process.execPath, [SCRIPT, '--root', root, ...flags], { encoding: 'utf8' });

test('the core lists exactly the pages that exist, and their hashes are current', () => {
  assert.deepEqual(pages.check(ROOT), []);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'repo', 'controller')).sort(), PAGE_FILES);
  assert.deepEqual(controllerFiles(), ['repo/CONTROLLER.md', 'repo/controller/principles.md', 'repo/controller/roles-and-routes.md',
    'repo/controller/gates.md', 'repo/controller/evidence-and-finish.md']);
});

test('the core tells a controller that the pages bind and when to read each one', () => {
  const core = fs.readFileSync(path.join(ROOT, 'repo', 'CONTROLLER.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(core.includes('These pages are part of this file: their rules bind like the rules above and were moved here word for word.'));
  assert.ok(core.includes('Read every page on adoption, and the matching page again before its step.'));
  assert.ok(core.includes("so a page change changes this file's blob."));
  for (const file of PAGE_FILES) {
    const text = fs.readFileSync(path.join(ROOT, 'repo', 'controller', file), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(text.split('\n')[1], pages.BACK_POINTER, file);
  }
});

test('a page edit without the sync fails the check and names the page; --write repairs only the hash', t => {
  const root = copyOfControllerSet(t);
  assert.equal(run(root).status, 0);
  const coreBefore = fs.readFileSync(path.join(root, 'repo', 'CONTROLLER.md'), 'utf8');
  edit(root, 'repo/controller/gates.md', text => text.replace('Gate states: ACTIVE', 'Gate states: BUSY'));
  const stale = run(root);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /repo\/controller\/gates\.md changed/);
  assert.doesNotMatch(stale.stderr, /roles-and-routes\.md changed|evidence-and-finish\.md changed/);
  assert.equal(fs.readFileSync(path.join(root, 'repo', 'CONTROLLER.md'), 'utf8'), coreBefore, 'the check writes nothing');

  const written = run(root, '--write');
  assert.equal(written.status, 0, written.stderr);
  const coreAfter = fs.readFileSync(path.join(root, 'repo', 'CONTROLLER.md'), 'utf8');
  assert.notEqual(coreAfter, coreBefore, 'a page change changes the core, so the bound blob moves');
  const differing = coreBefore.split('\n').filter((line, index) => line !== coreAfter.split('\n')[index]);
  assert.equal(differing.length, 1);
  assert.match(differing[0], /^- \[Gates\]\(controller\/gates\.md\)/);
  assert.equal(run(root).status, 0);
});

test('a line-ending change alone does not move a page hash, and --write keeps a Windows checkout on CRLF', t => {
  assert.equal(pages.pageHash('a\r\nb\r\n'), pages.pageHash('a\nb\n'));
  assert.notEqual(pages.pageHash('a\nb\n'), pages.pageHash('a\nc\n'));
  const root = copyOfControllerSet(t);
  for (const rel of controllerFiles()) edit(root, rel, text => text.replace(/\r?\n/g, '\r\n'));
  assert.equal(run(root).status, 0, 'a CRLF checkout of the same text is in step');
  edit(root, 'repo/controller/gates.md', text => text.replace('Gate states: ACTIVE', 'Gate states: BUSY'));
  assert.equal(run(root, '--write').status, 0);
  const core = fs.readFileSync(path.join(root, 'repo', 'CONTROLLER.md'), 'utf8');
  assert.equal(core.split('\r\n').length, core.split('\n').length, 'every line still ends in CRLF');
});

test('an unlisted page, a missing page and a malformed entry each fail', t => {
  const extra = copyOfControllerSet(t);
  fs.writeFileSync(path.join(extra, 'repo', 'controller', 'side-rules.md'), `# Side rules\n${pages.BACK_POINTER}\n- A rule nobody listed.\n`);
  assert.match(pages.check(extra).join('\n'), /repo\/controller\/side-rules\.md is not listed under "## Pages"/);

  const missing = copyOfControllerSet(t);
  fs.rmSync(path.join(missing, 'repo', 'controller', 'gates.md'));
  assert.match(pages.check(missing).join('\n'), /lists repo\/controller\/gates\.md, which does not exist/);
  assert.equal(run(missing, '--write').status, 1, '--write never hides a missing page');

  const malformed = copyOfControllerSet(t);
  edit(malformed, 'repo/CONTROLLER.md', text => text.replace(/(\(controller\/gates\.md\)) `[0-9a-f]{12}`/, '$1'));
  assert.match(pages.check(malformed).join('\n'), /a Pages entry must read/);

  const unlisted = copyOfControllerSet(t);
  edit(unlisted, 'repo/CONTROLLER.md', text => text.split('\n').filter(line => !line.includes('(controller/gates.md)')).join('\n'));
  assert.match(pages.check(unlisted).join('\n'), /repo\/controller\/gates\.md is not listed/);

  const noSection = copyOfControllerSet(t);
  edit(noSection, 'repo/CONTROLLER.md', text => text.replace('## Pages\n', ''));
  assert.match(pages.check(noSection).join('\n'), /needs exactly one "## Pages" section/);
});

test('a rule copied into a second controller file fails: each rule has one home', t => {
  const root = copyOfControllerSet(t);
  const rule = fs.readFileSync(path.join(root, 'repo', 'controller', 'gates.md'), 'utf8').split('\n').find(line => line.startsWith('- **Scope confirmation:**'));
  assert.ok(rule);
  edit(root, 'repo/controller/roles-and-routes.md', text => `${text}${rule}\n`);
  assert.equal(run(root, '--write').status, 1);
  assert.match(pages.check(root).join('\n'), /repo\/controller\/gates\.md line \d+ repeats repo\/controller\/roles-and-routes\.md line \d+: each rule has one home/);

  const inCore = copyOfControllerSet(t);
  edit(inCore, 'repo/CONTROLLER.md', text => text.replace('## Pages\n', `${rule}\n## Pages\n`));
  assert.match(pages.check(inCore).join('\n'), /each rule has one home/);
});

test('a page without its title or its pointer back to the core fails', t => {
  const root = copyOfControllerSet(t);
  edit(root, 'repo/controller/gates.md', text => text.replace(`${pages.BACK_POINTER}\n`, ''));
  assert.match(pages.check(root).join('\n'), /repo\/controller\/gates\.md must start with a "# " title, then the line/);
});

test('every relative link in the core and the pages resolves, and a broken one fails', t => {
  for (const rel of controllerFiles()) {
    const text = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
    for (const [, link] of text.matchAll(/\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, path.posix.join(path.posix.dirname(rel), link))), `${rel} -> ${link}`);
    }
  }
  const root = copyOfControllerSet(t);
  edit(root, 'repo/controller/roles-and-routes.md', text => text.replace('](../docs/HOST-CONTRACT.md)', '](docs/HOST-CONTRACT.md)'));
  run(root, '--write');
  assert.match(pages.check(root).join('\n'), /repo\/controller\/roles-and-routes\.md links to docs\/HOST-CONTRACT\.md, which does not exist/);
});

test('the whole rule set is the core plus every page, each section in exactly one file', () => {
  const homes = {
    'repo/CONTROLLER.md': ['## Scope, fence and revisions', '## Takeover', '## Instructions and returns', '## Authority and effects', '## Pages'],
    'repo/controller/principles.md': ['## Design principles'],
    'repo/controller/roles-and-routes.md': ['## Roles and routes'],
    'repo/controller/gates.md': ['## Gate lifecycle and acceptance', '### Human-readable product and operational text'],
    'repo/controller/evidence-and-finish.md': ['## Evidence, progress and finish'],
  };
  for (const [rel, headings] of Object.entries(homes)) {
    const text = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
    assert.deepEqual(text.split('\n').filter(line => /^##+ /.test(line)), headings, rel);
  }
  const all = controllerText();
  for (const heading of Object.values(homes).flat()) assert.equal(all.split('\n').filter(line => line === heading).length, 1, heading);
});

test('the design principles page binds above every skill, project line and brief', () => {
  const core = fs.readFileSync(path.join(ROOT, 'repo', 'CONTROLLER.md'), 'utf8').replace(/\r\n/g, '\n');
  const page = fs.readFileSync(path.join(ROOT, 'repo', 'controller', 'principles.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(core, /The \[design principles\]\(controller\/principles\.md\) bind above every skill, project line and brief: they add, never relax\./);
  assert.match(core.split('\n## Pages\n')[1], /^These pages[^\n]*\n- \[Design principles\]\(controller\/principles\.md\) `[0-9a-f]{12}`: /);
  assert.match(page, /^- \*\*Binding:\*\* [^\n]*never relax them;[^\n]*A clash goes to the owner as a decision; a new principle needs an owner record/m);
  for (const label of ['Development base', 'Owner-only acts', 'Git hygiene', "Work starts on the owner's computer"]) assert.match(page, new RegExp(`^- \\*\\*${label}:\\*\\* `, 'm'), label);
});

test('controllers close every thread or session they spawned once it is fully done, through the host contract', () => {
  const page = fs.readFileSync(path.join(ROOT, 'repo', 'controller', 'principles.md'), 'utf8').replace(/\r\n/g, '\n');
  const line = page.split('\n').find(text => text.startsWith('- **Close what you spawn:** ')) || '';
  for (const phrase of [
    'on relay, close each thread or session you started (gate, gatekeeper, lane) once it is fully done',
    'its output is recorded', 'its PRs are merged or closed', 'its final message was read in full and every item acted on',
    'its result was relayed and no owner test, card, question, decision or promised work is still owed',
    "Use your host's close action ([host contract](../docs/HOST-CONTRACT.md)); with none, record it retired (gates page)",
    'Appointment authorises it (roles page)',
    "For a gate, record its session after the launch and its close after closing it: the sweep raises a finished gate's open session as due",
    "Never a scheduled task's home thread; idleness alone never counts",
    'With no timers, re-check open ones at session start and each owner turn',
  ]) assert.ok(line.includes(phrase), phrase);
  // The principles bind every harness, so they name none; each host's mechanics live in the host contract.
  assert.doesNotMatch(page, /projects|claude|codex|remote control|opencode|antigravity/i);
  const contract = fs.readFileSync(path.join(ROOT, 'repo', 'docs', 'HOST-CONTRACT.md'), 'utf8').replace(/\r\n/g, '\n');
  const section = contract.split('\n## 10. Closing finished sessions\n')[1] || '';
  for (const route of ['- **Claude Projects:** resolve the work thread', '- **Claude Code in the cloud:** archive the session (`archive_session`)',
    '- **Claude Code on a computer:** end the session', '- **Codex:** archive the thread', '- **Remote Control:** end the remote session',
    "never a scheduled task's home thread"]) assert.ok(section.includes(route), route);
});

test('the controller core, every page and the gate rules name no harness; the host mechanics they point to live in the host contract', () => {
  // A harness change once meant editing core controller rules: harness names sat in the core's Takeover and
  // precedence lines, the roles page's launch and depth lines and the evidence page's Promises line, and in
  // the gate rules' recoverable-work, workspace, hook smoke, route proof and task auto-merge lines.
  const read = rel => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
  for (const rel of [...controllerFiles(), GATE_RULES]) {
    const named = read(rel).split('\n').map((line, index) => ({ line, at: `${rel}:${index + 1}` }))
      .filter(({ line }) => HARNESS_NAMES.test(line)).map(({ at }) => at);
    assert.deepEqual(named, [], `lines naming a harness: ${named.join(', ')}`);
  }
  const contract = read('repo/docs/HOST-CONTRACT.md');
  // Section 11 only: a controller mechanic that slipped into section 12 must not pass here.
  const section = (contract.split('\n## 11. Controller rules: host mechanics\n')[1] || '').split('\n## 12. ')[0];
  for (const moved of [
    'in Claude Projects only the host-assigned coordinator takes over; a Projects thread or worker given the takeover relays the entry and stops',
    "the owner-accepted Projects controller skill ranks with the owner's custom instructions, above `CONTROLLER.md`",
    'a Projects controller also passes `toolkit-controller-check.cjs` the Projects inputs it names',
    "the controller's harness means a Projects thread or Remote Control session, or a same-tool Claude Code or Codex session",
    'Before every Codex gate launch the Codex hold (section 4) runs',
    'Claude Code keeps its own nesting limit (Toolkit no longer sets `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`) and gate helpers never launch; Codex sets `agents.max_depth = 1`, accepted by Codex 0.164',
    'Codex `multi_agent_v2` has no depth setting, so policy plus the hook hold it',
    "in Claude Projects the train's merge ask goes up in the train thread (the Projects skill's `reference/cloud-hook-parity.md`)",
    'a Projects controller keeps its promises as a plain list in project memory instead (Projects skill), read by its hourly nudge',
    'Codex and Claude Code on real selected paths; Antigravity gets portable skills only',
  ]) assert.ok(section.includes(moved), moved);
  // Each page that lost a host mechanic points to the host contract in its place.
  assert.ok(read('repo/CONTROLLER.md').includes("then that harness's extras ([host contract](docs/HOST-CONTRACT.md))"));
  assert.ok(read('repo/CONTROLLER.md').includes('owner custom instructions and a harness controller skill (host contract) > CONTROLLER.md > AGENTS.md'));
  const roles = read('repo/controller/roles-and-routes.md');
  assert.ok(roles.includes("fresh in the controller's harness, by that host's launch route and hold ([host contract](../docs/HOST-CONTRACT.md))"));
  assert.ok(roles.includes('in gates helpers never launch; elsewhere a subagent may start a cheaper one (cost rule)'));
  assert.doesNotMatch(roles, /spawn depth stays 1/);
  // A parked reviewer is raised to its pinned effort right after its first reply: the roles page points
  // to the host contract, which says how the Claude desktop app does it (start_session caps effort at the starter's).
  // One gate chat per job (owner, 4 Dec 2026): a parked chat is a spare for exactly one review round, tied to it by
  // the go-ahead's Job line and done after its verdict; on 4 Dec one parked reviewer per lane reviewed four or more
  // pull requests because the old text tied it to the builder and the lane.
  assert.ok(roles.includes('A parked G2 is a spare for one review round (host contract); it and its builder are one lane.'));
  assert.doesNotMatch(roles, /G1 starts its G2 parked|the pair is one lane/);
  assert.ok(section.includes('a parked reviewer is a spare G2 chat for exactly one review round'));
  assert.ok(section.includes("Each spare's brief has a `Job: review next` line."));
  // Spares are parked before they are needed (owner, 2 Dec 2026): a G2 started only after the builder's READY
  // waited for the owner's next message, since the app refuses start_session in a turn a session's event started.
  // Every pull request now gets a fresh builder, so its first-round spare starts in the same owner turn.
  assert.ok(section.includes("the first round's spare in the turn that starts the builder, titled for that pull request's first round"));
  assert.ok(section.includes("while a round is in review, the next round's spare, titled for that next round"));
  assert.doesNotMatch(section, /parks a spare in an owner turn while a pull request of that lane is in review/);
  assert.ok(section.includes('The go-ahead carries `Job: PR <n> at <full head SHA>`, which ties the spare to that round; after its verdict it is done and takes no more work, so a recheck or the next pull request gets a fresh spare.'));
  assert.ok(section.includes("the spare starts at the controller's effort with its first turn held to `READY`"));
  // The exact held line, the one the route check and the owed check read (9-13 Dec: 70 refusals told parked
  // reviewers to ask for a fresh launch instead of replying READY).
  const { FIRST_TURN_LINE, briefFields } = require('../scripts/toolkit-gate-brief.cjs');
  assert.ok(briefFields([FIRST_TURN_LINE]).held);
  assert.ok(section.includes(`(the brief line \`${FIRST_TURN_LINE}\`, which also makes its route check tell it to reply READY and wait, not to ask for a fresh launch, until its go-ahead)`));
  assert.ok(roles.includes('Its brief holds its first turn to READY (host contract).'));
  assert.doesNotMatch(section, /a builder's reviewer starts/);
  assert.ok(section.includes("right after that first reply the controller raises it to its pinned effort (`set_session_effort`, read back with `get_session`)"));
  // r3 L5: the gate launch hook's printed steps still say to assign the G2 at once, so the contract names the
  // controller, not the hook, as the one who follows them.
  assert.ok(section.includes('The controller follows these steps itself.'));
  assert.doesNotMatch(section, /gate launch hook prints these steps/);
  assert.ok(read('repo/controller/evidence-and-finish.md').includes('A host may keep its own list instead ([host contract](../docs/HOST-CONTRACT.md))'));
  // The host contract names every host it covers, the Codex CLI beside the app.
  assert.ok(contract.includes('(Claude Code on a computer and in the cloud, Claude Projects, Remote Control, and Codex as the app and the CLI; Antigravity gets portable skills only)'));
  assert.ok(contract.includes("- **Codex:** archive the thread in the Codex app, or with the Codex CLI's archive command."));
  // The gate rules' host mechanics moved to their own section, and each gate rule points there in its place.
  const gateSection = contract.split('\n## 12. Gate rules: host mechanics\n')[1] || '';
  for (const moved of [
    'a Projects controller may mirror the branch, PR and programme records in project memory, never only there',
    'Codex follows section 7: a chat writes only in its own folders, so a writing gate is never told to escalate into another',
    "the release batch's real-host smoke runs in fresh Claude Code and Codex chats on the installed build",
    'Claude Code records the route it ran in the Claude init event or session metadata; Codex in its run record',
    'the Projects controller reads the same `task_prs.auto_merge` switch as every app',
    'Only after the switch is merged and read back does the controller remove any Projects `- Task auto-merge:` line',
    "Projects' one named merge thread stands in for a session the owner started; no other host has a stand-in",
    'whose Approvals section the auto-merge check exits 1 for is the Projects controller skill (section 11)',
  ]) assert.ok(gateSection.includes(moved), moved);
  const gate = read(GATE_RULES);
  for (const pointer of [
    'Never rely on chat or host memory: a host may mirror them in its own memory, never only there (host contract).',
    "never told to escalate into another (each host's way: host contract).",
    "Where the host records the route it ran (each host's record: host contract), read that record once",
    'read alike by every app and controller: `after-gates` is On',
    'the controller remove any old host line holding it (host contract).',
    'Only one host has a stand-in for an owner-started session (host contract).',
    "a host controller skill's Approvals section (host contract)",
  ]) assert.ok(gate.includes(pointer), pointer);
  // What the release smoke is has its home in the hook design playbook, which the hook change rule follows.
  assert.ok(gate.includes('A hook change follows `repo/docs/agent-playbooks/hook-design.md`') && gate.includes('its release batch passes the real-host smoke after merge'));
  assert.ok(read('repo/docs/agent-playbooks/hook-design.md').includes('about 20 fixed rows and one update mid-chat, in fresh chats on each host the hooks ship to (host contract), on the installed build'));
});

test('every controller starts work on the owner\'s computer, cloud only by the owner, and scheduled tasks keep the cloud', () => {
  const page = fs.readFileSync(path.join(ROOT, 'repo', 'controller', 'principles.md'), 'utf8').replace(/\r\n/g, '\n');
  const line = page.split('\n').find(text => text.startsWith("- **Work starts on the owner's computer:** ")) || '';
  for (const phrase of [
    "every controller, wherever it runs, starts its sessions, lanes, gate runs and threads on the owner's computer",
    'A cloud start needs the owner: they start it themselves or agree in chat to that named start',
    'When the computer is busy or away the work waits and one owner line says so; it never falls back to the cloud',
    'Scheduled tasks prefer the cloud; new scheduled work joins an existing task first and stays a short prod',
  ]) assert.ok(line.includes(phrase), phrase);
  // Cloud controllers used to start their work in the cloud (owner, 24 November: cloud costs too much usage).
  assert.doesNotMatch(page, /Work runs where the controller runs|a cloud controller runs work in the cloud|no computer scheduled tasks|\*\*Cloud first:\*\*/);
});

test('lean children: one capped polish child for closed tasks\' leftovers, the stale-work net and automate-first in the global principles', () => {
  const page = fs.readFileSync(path.join(ROOT, 'repo', 'controller', 'principles.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(page, /^- \*\*Polish child:\*\* Lows and UAT nits left by closed tasks are rows on one rolling polish child \(title starts `Polish`[^\n]*at most 8 rows; when full it ships as one batched PR and closes, and a fresh one opens\.$/m);
  // The stale-work net reaches the controller at turn end, never as a session-start check; the controller closes what is finished and asks the owner only for a close that needs their OK.
  assert.ok(page.split('\n').includes("- **Stale-work net:** the sweep raises stale children, and open pull requests no task in progress owns (red ones at once, others after 24 hours), as net findings; the turn-end owed check, where it runs, stops the controller's turn once per new one due, and every turn while one stays unanswered for 24 hours. Every controller catch joins this net in the same PR; when the net catches what another check missed, file a row to fix that check. Route each flagged pull request the same day: land it, hand it to a task, ask the owner or close it on their OK; rerun every job of a red one, never failed-only. The controller closes finished children itself and asks the owner only for a close that needs their OK (a duplicate, an obsolete child or an owner-OK close), in its next ask."));
  assert.doesNotMatch(page, /Stale check|session-start hook runs/);
  assert.doesNotMatch(page, /Daily stale sweep/);
  const global = fs.readFileSync(path.join(ROOT, 'repo', 'contracts', 'agent-rules', 'global-rules.md'), 'utf8').replace(/\r\n/g, '\n');
  // Clear-cut rules go into code first; judgement stays with controllers (owner, 20 November).
  assert.match(global, /^- \*\*Automate first:\*\* enforce clear-cut rules in code \(hooks, scripts, CI\), else in writing, memory last; controllers still decide judgement calls; checks prove results, not self-grading\.$/m);
  assert.doesNotMatch(global, /\*\*Checks over judgement:\*\*/);
  assert.match(global, /^- \*\*Written, not remembered:\*\* progress and decisions live in the branch, PR and records\.$/m);
});

test('the owner-post rule has one home: the principles page, read before every owner post', () => {
  const read = rel => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
  const page = read('repo/controller/principles.md');
  const line = page.split('\n').find(text => text.startsWith('- **Plain owner posts:** ')) || '';
  for (const phrase of [
    'owner posts carry what the owner needs, not the working detail',
    'Beyond answering the owner, tell them their steps (tap, approve, test, typed OK, decide), real problems and outcomes worth knowing (landed, merged, failed, blocked, a decision or scope change)',
    'one point per task, or one line for a single task, each led by a bold task label, never a line saying nothing needs them',
    'Leave out the working detail of gates, helpers and other spawned work (probes, test counts, round-by-round findings, file lists) unless asked: it stays in their full reports and the evidence store',
    "This binds the controller's own posts to the owner, relays included",
    // A one-line status cannot lead with three lines, so only asks, plans and explanations do.
    'Asks, plans and explanations lead with problem, fix and skip',
    // A Toolkit pull request was once one bullet in a long status and the owner missed it (owner record 1397).
    "A pull request changing Toolkit's own files in a governed repository (a refresh too) that the controller opens, holds or lands gets its own bold line ending the post, never just a bullet: which, what it brings, what next (lands on its own once green, notice after; held until the owner resumes; or needs their merge).",
    // A runnable owner step sat unseen until the owner asked (owner record 1423): named until it is recorded.
    "Name each step only once it can run, and where the turn-end line cannot show, until its decision is recorded; then act.",
    // 106 of 116 owed-check stop replies reached the owner as status paragraphs (owner record 1525); an
    // owner step's own text and a task auto-merge notice stay (owner record 1528).
    'After a turn-end owed-check stop, reply with only a **Needs you:** list of the owner\'s steps (bold-title items), or "." when none is theirs; a step\'s needed text (the merge summary a merge OK needs, an exact line) stays in its item as given, and a landing under task auto-merge adds its one-line notice.',
    // An unanswered question scrolled away, and a bare letter was taken for the wrong one (owner record 1747).
    'A question keeps its label (`Q12`) and choices on that list until its answer is recorded and it is closed; with more than one open a bare letter answers none: ask in one line which.',
  ]) assert.ok(line.includes(phrase), phrase);
  // A merge held for the owner is a recorded owner wait, so the turn-end check reminds them of it.
  const finish = read('repo/controller/evidence-and-finish.md').split('\n').find(text => text.startsWith('- **Merge trains:** ')) || '';
  assert.ok(finish.includes("A merge held for the owner's OK sets its task WAITING_OWNER."));
  // How a question is asked is the harness's own method (global rules), not a rule on this page (INT-TK421-1322).
  assert.doesNotMatch(line, /\bcards?\b|closing message/i);
  // Every controller type binds the core, which re-reads the page before it posts to the owner.
  assert.ok(read('repo/CONTROLLER.md').includes('before every plan, review, merge decision or owner post'));

  const projectsDir = path.join(ROOT, 'repo', 'contracts', 'claude-projects');
  const projects = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.md')) projects.push(path.relative(ROOT, full).split(path.sep).join('/'));
    }
  };
  walk(projectsDir);
  assert.ok(projects.length > 5, 'the Projects files are found');
  // No other controller file or Projects file restates when to message the owner.
  for (const rel of [...controllerFiles(), ...projects]) {
    assert.doesNotMatch(read(rel), /only when (?:the owner must act|it needs the owner)|unless the owner must act|one line when nothing needs the owner|\*\*Notify only when/i, rel);
  }
  // Information-only Projects notices fold into the next status instead of their own owner message.
  for (const rel of projects) {
    assert.doesNotMatch(read(rel), /tell the owner in one line what changed|tell the owner once which|and tell the owner; never|tell the owner once what waits|line, and tell the owner once\./i, rel);
  }
  // An ask that names its scope or its native change says so in words that fit any question method, never as text a card holds.
  for (const rel of [...projects, 'repo/docs/agent-playbooks/safety-gates.md', 'skills/toolkit-playbooks/safety-gates.md']) {
    assert.doesNotMatch(read(rel), /a decision card and a reply|opening with its problem, fix and skip lines|posts one decision card: just this once[^.]*, with what is checked first|question card, with its problem, fix and skip|One plain-English card, one screen|three lines below|(?<!above )the card names|native change the card named|copy of the card and (?:the owner's )?answer/i, rel);
  }
});
