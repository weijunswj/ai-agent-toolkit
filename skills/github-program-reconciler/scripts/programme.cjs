#!/usr/bin/env node
'use strict';

// Command line for programme state documents and the reconcile pass. Run it from a checkout of the
// governed repository; `.github/toolkit-programme.json` names the parent issue and the private store.
//
// Anyone may read:
//   reconcile [--issue <n>] [--parent-file <file>]   dry run
//   show [--parent | --issue <n>] [--include-private]; show --session <id> alone shows that session's local binding
//   status --issue <n>[,<n>...] | --open | --turn-end read-only: each task's status, rows, next step, latest owner
//                                                      record and newest comment, for any status answer to the owner;
//                                                      --turn-end rechecks the blockers of every started task
//   init-parent --catalogue <file>                     validate a catalogue
//   inventory [--deadline-ms <n>]                      classify every open issue (read-only)
//   number --check                                     the live open tasks with no queue number or a shared one;
//                                                      exit 1 while there is one
//   attention [--refresh] [--deadline-ms <n>]          the parent's attention findings; --refresh first runs
//                                                      the refresh pass below
//   trace <n>                                          the decision records on issue n (and on the parent)
//
// Any session may file a new task: it creates an issue (not programme state), so it is no read:
//   file --title <t> --file <spec> [--under <n>] [--out <f> | --dry-run]  one task in the fixed page shape
//
// Any session, executors included, may write a task's handover file in the private store (evidence,
// not programme state; programme-handover.cjs):
//   handover --issue <n> [--gate <gate>] [--plan <url>] [--evidence <url>]... [--note <text>] [--apply]
//
// Any session in a governed checkout, executors included, may bring the pages up to date:
//   refresh [--scheduled [--budget-ms <n>] [--full]]   the full reconcile --apply pass with the inventory,
//                                                      written under the parent's current holder; it takes
//                                                      no decision input. Ten minutes after a write; the
//                                                      hourly sweep passes --scheduled for up to 50
//
// An executor session the controller assigned writes only its own checkpoint journal:
//   bind --issue <n> --assignment <id> --session <id> [--model <m> --effort <e> [--route-read-back]]
//   checkpoint --session <id> [--message-file <file>]  (the turn-end hook runs the same step)
//
// Only the appointed controller writes programme state. Every write below needs --controller and
// --session <id>, and every write except creating the parent and a takeover also
// needs that session to hold the parent document (a lane controller may assign and interrupt the one
// child the catalogue delegates to its prefix):
//   reconcile --apply [--issue <n>]
//   init-parent --catalogue <file> --apply
//   init-parent --catalogue <file> --apply --setup     the one create setup runs (no controller): held by toolkit-setup
//   update-parent --patch <file>
//   number --set <task>=<number>[,...] --reason <why> [--shift]
//                                                      give or change open tasks' queue numbers, 1 first: the only way
//                                                      one is ever set; two open tasks never share one (--shift moves
//                                                      the tasks in the way to the next number free). Give a new task
//                                                      its first number yourself; change one an open task already has,
//                                                      --shift included, only after the owner agreed, and name that
//                                                      agreement in --reason
//   takeover --session <new name> --surface <text> --next <text> [--owner-stop <the owner's words>] [--live-lanes <1-9> --lanes-said <their words>] [--session-copy <folder>] [--apply]
//                                                      without --apply, a dry run anyone may make: the facts and the
//                                                      record it would post; with it, that and the claim, both read back. Only this moves a parent's epoch
//   takeover-steps [--done <ids> | --skip <ids>] [--reason <text>]
//                                                      the claim's steps, before any new plan or build: anyone may list them, the holder marks
//   claim --issue <n> --lane [--takeover]
//                                         a start by this chat is recorded with its assignment (programme-gate-starts.cjs);
//                                         --host <host> --host-session <id> names a chat given it by message
//   assign --issue <n> --role G0|G1|G2 --assignment <id> [--slice <name>] [--supersede --reason <text>] [--for-pr <n>] [--host <host> [--host-session <id>]] [--queue-full <choices>] [--queue-no-chat <tasks>] | [--queue-skip <record ID>]
//                                         --slice names a separate piece of the task that runs beside its own job
//                                         (programme-jobs.cjs); on reopen and interrupt it names which job is meant
//   reopen --issue <n> --reason <text> [--slice <name>] [--assignment <new id> [--role G0|G1|G2] [--for-pr <n>] [--queue-full <choices>] [--queue-no-chat <tasks>] | [--queue-skip <record ID>]]
//                                                      every start needs a free lane under this computer's lane
//                                                      cap first, then the queue order (QUEUE_ORDER); a new G1 build then waits while a ready PR
//                                                      of its own task waits to land (landing-route.cjs), and for
//                                                      no number of other open PRs;
//                                                      --for-pr names the open PR a G1 fix round works on
//   interrupt --issue <n> --reason <text> [--slice <name>]
//   update --issue <n> --patch <file>
//   return --issue <n> (--record <return-id> --assignment <id> [--at-head <sha>] | --consume <return-id> --verdict ACCEPT|REOPEN|WAITING_OWNER)
//   ack --finding <id> --next <step, at most 200 characters> [--due <time>]  acknowledge an attention finding: the step you will take and when
//                                                      (24 hours ahead unless given, at most 72); past due it is new again and
//                                                      waiting on the owner; never a work-queue one
//   dispose --finding <id> --reason <text>             dispose of one; the reason stays in the private part
//   mark-archive --issue <n> (--before <line> | --remove <link line> [--remove <link line> ...])
//                                                      the parent or an open task page: put one `## Archive`
//                                                      line above that line, or remove link lines nothing
//                                                      uses, after saving a copy of the page; the next
//                                                      complete sweep moves the marked notes
//   row-write --issue <n> (--add --file <rows> | --tick <words> ... | --untick <words> ... | --reword <words> --file <row>
//                          | --move <words> --to <m> | --number | --confirm <rows> --waits <kind> [--due <day>] --reason <why>) [--dry-run]
//                                                      the DONE WHEN rows of an open task page, changed only here so
//                                                      no other edit is lost; <words>: a row's number, or words only
//                                                      it holds; --number gives each row that has none its number. On a page
//                                                      near its size limit the finished rows move to a comment one line links;
//                                                      --untick <number> brings one back; --confirm writes no page, only when a row was checked
//   done-when-rows [--issue <n>] --apply                turn the plain or numbered DONE WHEN rows of the
//                                                      open task pages (or the one named) into unticked
//                                                      checkboxes; without --apply, a dry run anyone may
//                                                      make, listing those pages and the ones with no rows
//
// A controller that cannot run commands itself hands a session a holder order: the exact writes
// above (never claim, takeover, init-parent or migrate-state), for the parent at its current epoch,
// until a near expiry. That session runs only those writes, as the holder, and the parent's private
// part logs the order, its digest and each write's outcome:
//   run-order --order <file> --session <this session's own id> [--dry-run]
//
// Moving the documents to the public state branch (once per repository, before the binding gains
// `state`): anyone may run the dry run; the apply is the controller's and asks for the owner's fresh Enter
// in a terminal, in that run:
//   migrate-state --dry-run                            print the public documents, sidecars and digests
//   migrate-state --apply --plan-digest <digest>       create the branch from the dry run it names
//
// takeover, claim, assign, return --consume and an update that sets DONE or RETIRED first print the parent's
// stored attention line (to standard error; in the JSON result as `attention`). They never refuse on it.
//
// The record prefix is the binding's writer prefix unless --prefix is given. --json prints JSON.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const state = require('./programme-state.cjs');
const rowWrite = require('./programme-row-write.cjs'), rowChecks = require('./programme-row-checks.cjs');
const gateStart = require('./programme-gate-start.cjs');
const queueAnswers = require('./programme-queue-answers.cjs');
const { MAIN, withHeads } = require('./programme-jobs.cjs');
const { GateChatClose } = require('./gate-chat-close.cjs');
const { AssignedStart, controllerSessions } = require('./programme-gate-starts.cjs');
const { ContentWrites, RowPainter } = require('./programme-row-paint.cjs');
const { joinedCalls } = require('./programme-joined-reads.cjs');
const earlyReads = require('./programme-early-reads.cjs');
const { SaveTail } = require('./programme-save-tail.cjs');
const { formatAttention, formatBodyDiagnostics } = require('./programme-attention-text.cjs');
const checkpoint = require('./programme-checkpoint.cjs');
const { FAILED_RECORD } = checkpoint;
const { FailedRecords } = require('./programme-failed-records.cjs');
const attentionCache = require('./programme-attention-cache.cjs');
const ownerStepsReader = require('./programme-owner-steps.cjs');
const { PassProgress, SweepNotes } = require('./programme-sweep-notes.cjs');
const { SweepRequests, passCap } = require('./programme-sweep.cjs');
const { SweepLease, RELEASE_TRIES } = require('./programme-sweep-lease.cjs');
// Issues changed up to this long before the predecessor started (by GitHub's clock) are read again.
const SWEEP_OVERLAP_MS = 5 * 60 * 1000;
const { ReadCache } = require('./programme-read-cache.cjs');
const holderOrder = require('./programme-holder-order.cjs');
const { OrderQueue } = require('./programme-order-queue.cjs');
const takeoverRun = require('./programme-takeover.cjs');
const takeoverWork = require('./programme-takeover-work.cjs');
const takeoverSteps = require('./programme-takeover-steps.cjs');
const programmeNumber = require('./programme-number.cjs');
const { cycleText } = require('./programme-lane-cycles.cjs');
const { OwedTests, withoutOwed } = require('./programme-owed-tests.cjs');
const queueNumbers = require('./programme-queue-numbers.cjs');
const { takeLock, lockState, lockMinutes, LOCK_STALE_MS, LOCK_ABANDONED_MS } = require('./programme-lock.cjs');

const { ProgrammeError } = state;
const VERSION_FILE = path.resolve(__dirname, '..', '..', '..', 'repo', 'contracts', 'toolkit-local-bridge', 'version.json');
const COMMANDS = ['reconcile', 'refresh', 'show', 'init-parent', 'update-parent', 'number', 'takeover', 'takeover-steps', 'claim', 'assign', 'reopen', 'interrupt', 'update', 'return', 'bind', 'checkpoint',
  'inventory', 'attention', 'ack', 'dispose', 'migrate-state', 'closing-comment', 'run-order', 'mark-archive', 'gate-session', 'done-when-rows', 'status', 'file', 'rows', 'shape', 'row-write'];
const FLAGS = new Set(['--owner', '--apply', '--parent', '--include-private', '--takeover', '--route-read-back', '--json', '--controller', '--supersede', '--lane', '--refresh', '--dry-run', '--force-another', '--scheduled', '--closed', '--seen', '--replace', '--queue', '--open', '--turn-end', '--setup', '--rebuild', '--full', '--shift', '--check', '--add', '--number']);
const VALUES = new Set(['--done', '--skip', '--budget-ms', '--issue', '--parent-file', '--catalogue', '--patch', '--role', '--model', '--effort', '--record', '--consume', '--verdict', '--session',
  '--prefix', '--repo-root', '--assignment', '--title', '--file', '--out', '--under', '--reason', '--at-head', '--surface', '--owner-stop', '--live-lanes', '--lanes-said', '--session-copy', '--message-file', '--finding', '--deadline-ms', '--plan-digest', '--pr', '--body-file', '--order', '--next', '--due', '--before', '--remove', '--host', '--host-session', '--for-pr', '--queue-skip', '--queue-full', '--queue-no-chat', '--slice', '--set', '--tick', '--untick', '--reword', '--move', '--to', '--confirm', '--waits']);
const EXECUTOR_COMMANDS = ['bind', 'checkpoint'];
const LANE_COMMANDS = ['assign', 'interrupt'];
const DRY_RUN_COMMANDS = ['run-order', 'closing-comment', 'migrate-state', 'file', 'shape', 'rows', 'row-write'];

const usage = message => new ProgrammeError('USAGE', message);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!COMMANDS.includes(command)) throw usage(`Usage: programme.cjs <${[...COMMANDS, 'trace', 'handover'].join('|')}> [options]`);
  const args = { command };
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (FLAGS.has(flag)) { args[flag.slice(2)] = true; continue; }
    if (!VALUES.has(flag)) throw usage(`Unknown option: ${flag}`);
    const value = rest[index + 1];
    if (value === undefined || value.trim() === '' || value.startsWith('--')) throw usage(`${flag} needs a value`);
    const key = flag.slice(2);
    // --remove, --tick and --untick may name several lines, one per flag; any other value given twice is refused,
    // never silently replaced by the last one.
    if (['--remove', '--tick', '--untick'].includes(flag)) args[key] = [...(args[key] || []), value];
    else if (args[key] !== undefined) throw usage(`${flag} was given more than once; give it once.`);
    else args[key] = value;
    index += 1;
  }
  // status reads one task, several (comma-separated) or every open task of the parent.
  if (command === 'status' && args.issue !== undefined) {
    const list = String(args.issue).split(',');
    if (list.length > 50 || !list.every(item => /^\d+$/.test(item) && Number(item) >= 1 && Number.isSafeInteger(Number(item)))) throw usage('status --issue takes an issue number, or up to 50 of them comma-separated (1539,1546).');
    args.issues = [...new Set(list.map(Number))];
    delete args.issue;
  }
  if (args.issue !== undefined) {
    args.issue = /^\d+$/.test(args.issue) ? Number(args.issue) : NaN;
    if (!Number.isSafeInteger(args.issue) || args.issue < 1) throw usage('--issue must be an issue number (1 or more).');
  }
  if (command === 'refresh') {
    const extra = Object.keys(args).filter(key => !['command', 'json', 'repo-root', 'scheduled', 'budget-ms', 'full'].includes(key));
    if (extra.length) throw usage(`refresh takes no options but --json, --repo-root, --scheduled, --budget-ms and --full: it always runs the full pass as the parent's current holder (got --${extra[0]}).`);
    if (args['budget-ms'] !== undefined) {
      if (!args.scheduled) throw usage('--budget-ms goes with refresh --scheduled.');
      args['budget-ms'] = /^\d+$/.test(args['budget-ms']) ? Number(args['budget-ms']) : NaN;
      if (!Number.isSafeInteger(args['budget-ms'])) throw usage('--budget-ms must be a whole number of milliseconds.');
    }
    if (args.full && !args.scheduled) throw usage('--full goes with refresh --scheduled: it is the nightly audit pass.');
  }
  if (args['deadline-ms'] !== undefined) {
    args['deadline-ms'] = /^\d+$/.test(args['deadline-ms']) ? Number(args['deadline-ms']) : NaN;
    if (!Number.isSafeInteger(args['deadline-ms']) || args['deadline-ms'] < 1000) throw usage('--deadline-ms must be a whole number of milliseconds, 1000 or more.');
  }
  for (const [name, allowed] of [['inventory', ['json', 'repo-root', 'deadline-ms']], ['attention', ['json', 'repo-root', 'refresh', 'deadline-ms']]]) {
    const extra = command === name ? Object.keys(args).filter(key => key !== 'command' && !allowed.includes(key)) : [];
    if (extra.length) throw usage(`${name} takes only ${allowed.map(key => `--${key}`).join(', ')} (got --${extra[0]}).`);
  }
  if (command === 'attention' && args['deadline-ms'] !== undefined && !args.refresh) throw usage('--deadline-ms goes with attention --refresh.');
  if (command === 'run-order') {
    const extra = Object.keys(args).filter(key => !['command', 'order', 'session', 'dry-run', 'json', 'repo-root'].includes(key));
    if (extra.length) throw usage(`run-order takes only --order, --session, --dry-run, --json and --repo-root (got --${extra[0]}): the order names every write and runs it as the parent's holder.`);
    if (!args.order || !args.session) throw usage('run-order needs --order <file> and --session <this session\'s own id>.');
  } else if (args.order !== undefined) throw usage('--order goes with run-order.');
  // Only these commands preview with --dry-run. Any other would ignore it and write.
  if (args['dry-run'] && !DRY_RUN_COMMANDS.includes(command)) {
    throw usage(`--dry-run goes with ${DRY_RUN_COMMANDS.join(', ')}; ${command} has none and would write. ${['reconcile', 'init-parent', 'takeover', 'done-when-rows'].includes(command) ? `Run ${command} without --apply to preview it.` : 'Run show or reconcile (no --apply) to read the state first.'}`);
  }
  if (EXECUTOR_COMMANDS.includes(command) && args.controller) throw usage(`${command} is an executor command; the controller does not bind or checkpoint.`);
  if (isWrite(args) && !args.controller && !args.setup) {
    throw usage('Only the appointed controller writes programme state. Other sessions run reconcile (a dry run) or show and report to the controller; an executor the controller assigned records its work only in its own checkpoint journal (bind, then its turn-end hook).');
  }
  const needs = (condition, message) => { if (!condition) throw usage(message); };
  needs(!args.reason || !require('../../../repo/scripts/toolkit-own-words.cjs').isBlank(args.reason), '--reason holds the words Toolkit printed as a blank: put the reason, or the owner\'s answer, in their place.');
  if (command === 'closing-comment') {
    needs(Boolean(args.pr) !== (args.issue !== undefined), 'closing-comment needs exactly one of --pr N or --issue N.');
    needs(args['body-file'], 'closing-comment needs --body-file F.');
    needs(args.pr === undefined || /^[1-9][0-9]*$/.test(args.pr) && Number.isSafeInteger(Number(args.pr)), '--pr must be a positive PR number.');
    needs(!Object.keys(args).some(key=>!['command','pr','issue','body-file','dry-run','force-another','json','repo-root'].includes(key)), 'Unsupported closing-comment option.');
  } else needs(args.pr === undefined && args['body-file'] === undefined && !args['force-another'], 'Closing comment options belong only to closing-comment.');
  if (command === 'show') needs(!(args.parent && args.issue !== undefined), 'show takes --parent or --issue <n>, not both.');
  // The setup create is the one write with no controller: it goes only with init-parent --apply.
  if (args.setup) needs(command === 'init-parent' && args.apply && !args.controller && args.session === undefined, 'init-parent --setup is the one create setup runs: init-parent --apply --setup --catalogue <file>, with no --controller or --session.');
  else needs(!args.setup, '--setup goes with init-parent --apply.');
  needs(!args.queue || (command === 'show' && args.issue === undefined && !args['include-private'] && !args.session), 'show --queue lists the queue of the parent and takes only --parent, --json and --repo-root.');
  if (command === 'claim') {
    needs(args.role === undefined, 'Gates are not claimed: the controller runs assign --issue <n> --role <gate> --assignment <id>.');
    needs(!args.parent && args.issue !== undefined && args.lane, 'claim needs --issue <n> --lane: it takes one task for a lane controller. Controller: take the parent with takeover, and assign gates with assign.');
  } else needs(!args.takeover && !args.lane, '--takeover and --lane go with claim --issue <n> --lane.');
  if (command === 'assign') {
    needs(args.issue !== undefined && args.role && args.assignment, 'assign needs --issue <n>, --role G0|G1|G2 and --assignment <id>.');
    needs(!args.reason || args.supersede, '--reason goes with --supersede on assign.');
  }
  if (command === 'gate-session') {
    needs(args.issue !== undefined && args.assignment && [Boolean(args.host), Boolean(args.closed), Boolean(args.seen)].filter(Boolean).length === 1, 'gate-session needs --issue <n>, --assignment <id> and one of --host <host> [--host-session <id>] (after the launch), --seen (after seeing it still working) or --closed (after the close).');
  } else needs(!args.closed && !args.seen && !args.replace && (args.host !== undefined ? command === 'assign' || (command === 'reopen' && args.assignment) : args['host-session'] === undefined), '--host, --host-session, --seen, --closed and --replace go with gate-session (--host, with --host-session, also with assign, and reopen with --assignment: the chat that got the assignment by message).');
  if (command === 'reopen' || command === 'interrupt') needs(args.issue !== undefined && args.reason, `${command} needs --issue <n> and --reason <text>.`);
  needs(args.slice === undefined || ['assign', 'reopen', 'interrupt'].includes(command), '--slice goes with assign, reopen and interrupt: it names one of a task\'s parallel jobs. The other gate commands find it by their assignment or return ID.');
  if (args['for-pr'] !== undefined) {
    needs(command === 'assign' || (command === 'reopen' && args.assignment), '--for-pr goes with assign, or reopen with --assignment: it names the open PR a G1 fix round works on.');
    needs(/^[1-9][0-9]{0,9}$/.test(args['for-pr']), '--for-pr takes the number of the open PR the fix round works on.');
    args['for-pr'] = Number(args['for-pr']);
  }
  queueAnswers.checkQueueAnswer(command, args, needs, state.SECRET_SHAPES);
  if (command === 'return') {
    needs(args.issue !== undefined && Boolean(args.record) !== Boolean(args.consume), 'return needs --issue <n> and either --record <id> --assignment <id> or --consume <id> --verdict ACCEPT|REOPEN|WAITING_OWNER.');
    needs(!args.record || args.assignment, 'return --record needs --assignment <id>.');
    needs(!args.consume || args.verdict, 'return --consume needs --verdict ACCEPT|REOPEN|WAITING_OWNER.');
    needs(!args.reason || args.consume, '--reason goes with return --consume (the owner\'s answer to a return consumed WAITING_OWNER needs one).');
  }
  if (command === 'bind') {
    needs(args.issue !== undefined && args.assignment && args.session, 'bind needs --issue <n>, --assignment <id> and --session <this session\'s own id>.');
    needs(!args['route-read-back'] || (args.model && args.effort), '--route-read-back needs --model and --effort.');
  }
  if (command === 'checkpoint') needs(args.session, 'checkpoint needs --session <this session\'s own id>.');
  if (command === 'ack') needs(args.finding && args.next && !args.reason, `ack needs --finding <id> and --next <the step you will take, at most ${state.ATTENTION_NOTE_LIMIT} characters> (and no --reason; dispose takes one); --due <time> is optional.`);
  needs(command === 'ack' || ((args.due === undefined || command === 'row-write') && (args.next === undefined || command === 'takeover')), '--next and --due go with ack (--next with takeover too, --due with row-write --confirm).');
  needs(command === 'ack' || !args.owner, '--owner goes with ack (its next step is the owner\'s).');
  if (command === 'dispose') needs(args.finding && args.reason, 'dispose needs --finding <id> and --reason <text>.');
  if (command === 'migrate-state') {
    needs(Boolean(args['dry-run']) !== Boolean(args.apply), 'migrate-state needs --dry-run or --apply.');
    needs(!args.apply || /^[0-9a-f]{64}$/.test(String(args['plan-digest'] || '')), 'migrate-state --apply needs --plan-digest <the plan digest its dry run printed>.');
    needs(args.apply || args['plan-digest'] === undefined, '--plan-digest goes with migrate-state --apply.');
  }
  if (command === 'file') {
    const extra = Object.keys(args).filter(key => !['command', 'title', 'file', 'under', 'out', 'dry-run', 'json', 'repo-root'].includes(key));
    needs(!extra.length, `file takes only --title, --file, --under, --out, --dry-run, --json and --repo-root (got --${extra[0]}).`);
    needs(args.title && args.file, 'file needs --title <text> and --file <task spec>.');
    needs(!(args.out && args['dry-run']), 'file takes --out or --dry-run, not both.');
    needs(args.under === undefined || /^[1-9][0-9]*$/.test(args.under), '--under must be an issue number.');
  } else needs(args.title === undefined && (args.file === undefined || ['rows', 'shape', 'row-write'].includes(command)) && args.out === undefined && args.under === undefined, '--title, --file, --out and --under go with file (--file with rows, shape and row-write too).');
  if (command === 'shape') {
    const extra = Object.keys(args).filter(key => !['command', 'issue', 'file', 'dry-run', 'controller', 'session', 'prefix', 'json', 'repo-root'].includes(key));
    needs(!extra.length, `shape takes only --issue, --file, --dry-run, --controller, --session, --json and --repo-root (got --${extra[0]}).`);
    needs(args.issue !== undefined && args.file, 'shape needs --issue <n> and --file <the shaped hand-written text>.');
  }
  rowWrite.checkArgs(command, args, needs);
  if (command === 'rows') {
    const extra = Object.keys(args).filter(key => !['command', 'issue', 'file', 'record', 'rebuild', 'dry-run', 'controller', 'session', 'prefix', 'json', 'repo-root'].includes(key));
    needs(!extra.length, `rows takes only --issue, --file, --record, --rebuild, --dry-run, --controller, --session, --json and --repo-root (got --${extra[0]}).`);
    if (args.rebuild) needs(args.issue !== undefined && !args.file && !args.record, 'rows --rebuild needs --issue <n> and no --file or --record: it reads them from the page.');
    else needs(args.issue !== undefined && args.file && args.record, 'rows needs --issue <n>, --file <rows file> and --record <the record comment id>, or --issue <n> --rebuild.');
  } else needs(!args.rebuild, '--rebuild goes with rows.');
  if (command === 'status') {
    const extra = Object.keys(args).filter(key => !['command', 'issues', 'open', 'turn-end', 'json', 'repo-root'].includes(key));
    needs(!extra.length, `status takes only --issue, --open, --turn-end, --json and --repo-root (got --${extra[0]}); it reads and writes nothing.`);
    needs([args.issues, args.open, args['turn-end']].filter(Boolean).length === 1, 'status needs one of --issue <n>[,<n>...], --open or --turn-end.');
  } else needs(!args.open && !args['turn-end'], '--open and --turn-end go with status.');
  for (const problem of [programmeNumber.argsProblem(args), takeoverSteps.argsProblem(args)]) needs(!problem, problem);
  if (command === 'done-when-rows') {
    const extra = Object.keys(args).filter(key => !['command', 'issue', 'apply', 'json', 'repo-root', 'session', 'controller', 'prefix'].includes(key));
    needs(!extra.length, `done-when-rows takes only --issue, --apply, --json, --repo-root and, with --apply, --session and --controller (got --${extra[0]}).`);
  }
  if (args.finding !== undefined) needs(/^[0-9a-f]{12}$/.test(args.finding) || (command === 'dispose' && FAILED_RECORD.test(args.finding)), '--finding takes the 12-character finding id that programme.cjs attention lists (dispose also the name of a failed record, as the session start gives it).');
  if (args.session !== undefined) refuseSetupSession(args.session);
  return args;
}

// Commands that write programme state or GitHub. Each one is the controller's. `refresh` also writes,
// but it is not listed: it carries no decision of its own (see commands.refresh).
function isWrite(args) {
  if (['reconcile', 'init-parent', 'migrate-state', 'takeover', 'done-when-rows'].includes(args.command)) return Boolean(args.apply);
  if (['rows', 'shape', 'row-write'].includes(args.command)) return !args['dry-run'];
  if (args.command === 'number') return !args.check;
  if (args.command === 'takeover-steps') return takeoverSteps.writes(args);
  return ['update-parent', 'claim', 'assign', 'reopen', 'interrupt', 'update', 'return', 'ack', 'dispose', 'mark-archive', 'gate-session'].includes(args.command);
}

function toolkitVersion(file = VERSION_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).version || null; }
  catch { return null; }
}

// reconcile --apply refuses while the lock is held (PASS_RUNNING). refresh leaves an "again" flag and
// ends, and the owner runs one more refresh pass on the same store before it lets go, up to MAX_PASSES
// in a row. If the owner fails or reaches the limit, the flag stays for the next refresh or sweep.
const MAX_PASSES = 5;
function defaultLockFile(repository = '') {
  const key = crypto.createHash('sha256').update(String(repository).toLowerCase()).digest('hex').slice(0, 12);
  return path.join(os.homedir(), '.ai-agent-toolkit', 'user-state', 'programme-refresh', `pass-${key}.lock`);
}
const againFile = file => `${file}.again`;
const flagged = file => Boolean(file) && fs.existsSync(againFile(file));
function setAgain(file) { fs.writeFileSync(againFile(file), `${new Date().toISOString()}\n`, { mode: 0o600 }); }
function clearAgain(file) { try { fs.unlinkSync(againFile(file)); } catch { /* not set */ } }

function readJsonFile(file, what) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); }
  catch (error) { throw usage(`The ${what} file could not be read as JSON: ${error.message}`); }
}

function runGit(gitPath, cwd, args) {
  const result = spawnSync(gitPath, args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  if (result.error || result.status !== 0) throw new ProgrammeError('GIT_FAILED', `git ${args.join(' ')} failed: ${String(result.stderr || result.error?.message || '').trim()}`);
  return result.stdout.trim();
}

// Refuses unless the Toolkit governance state for the repository is ENABLED with programme records in
// force (a fresh read of the binding merged on the default branch), and returns that merged binding:
// only it names the store, parent, prefixes and required checks, never a working-tree copy an agent
// can edit. The state module ships with the plugin; without it nothing can show the repository is
// ENABLED, so the command refuses.
class MergedSweepBindingReader {
  constructor({ transport, repository, checkedOut = null, now = () => new Date() }) {
    Object.assign(this, { transport, repository, checkedOut, now }); this.binding = null;
  }
  read(identity) {
    const repo = this.transport.request('GET', `repos/${this.repository}`);
    if (repo.status !== 200 || repo.json?.full_name?.toLowerCase() !== this.repository.toLowerCase() || typeof repo.json.default_branch !== 'string') throw new ProgrammeError('GOVERNANCE_STATE_UNAVAILABLE', 'The repository default branch could not be verified.');
    const branch = repo.json.default_branch;
    const current = this.transport.request('GET', `repos/${this.repository}/branches/${encodeURIComponent(branch)}`);
    const head = current.json?.commit?.sha;
    if (current.status !== 200 || !/^[0-9a-f]{40}$/.test(head || '')) throw new ProgrammeError('GOVERNANCE_STATE_UNAVAILABLE', 'The default branch head could not be verified.');
    // The code this run checked out must be the binding's own commit.
    if (this.checkedOut !== null && head !== this.checkedOut) throw new ProgrammeError('MAIN_MOVED', 'The default branch moved while this run was starting; the next run picks it up. Nothing was written.');
    const file = this.transport.request('GET', `repos/${this.repository}/contents/.github/toolkit-programme.json?ref=${head}`);
    if (![200, 404].includes(file.status) || file.status === 200 && file.json?.encoding !== 'base64') throw new ProgrammeError('GOVERNANCE_STATE_UNAVAILABLE', 'The merged binding could not be read.');
    const text = file.status === 404 ? null : Buffer.from(file.json.content, 'base64').toString('utf8');
    if (text && Buffer.byteLength(text) > 65536) throw new ProgrammeError('BINDING_INVALID', 'The merged binding exceeds its size limit.');
    if (text) {
      try {
        const binding = state.validateBinding(JSON.parse(text));
        if (state.bindingEnabled(binding) && binding.repository.toLowerCase() === this.repository.toLowerCase()) this.binding = binding;
      } catch { /* The governance rule table receives the exact invalid bytes and refuses them. */ }
    }
    return { schema: 'toolkit.governance-binding-cache.v1', repository_id: identity.repository_id, remote: identity.remote.canonical,
      default_branch: branch, commit: head, fetched_at: this.now().toISOString(), status: text === null ? 'absent' : 'present',
      bytes_sha256: text === null ? null : crypto.createHash('sha256').update(text).digest('hex'), text, problem: null };
  }
}

// The commands that write programme state from a computer while setup is not complete
// (toolkit-governance-ready.cjs): every controller write, a computer's refresh, a run order that is
// not a dry run, an executor's bind and the handover file. Reads, dry runs and the local checkpoint
// (which queues instead) are not held.
function heldUntilReady(args) {
  if (!args) return false;
  return isWrite(args) || ['refresh', 'bind', 'handover'].includes(args.command) || (args.command === 'run-order' && !args['dry-run']);
}

function requireGitHubGovernance(repoRoot, online = null, { args = null, readiness = null } = {}) {
  let governance;
  try { governance = require('../../../repo/scripts/toolkit-governance-state.cjs'); } catch {
    throw new ProgrammeError('GOVERNANCE_STATE_UNAVAILABLE', 'The Toolkit governance state could not be read from this copy, so no programme command runs. Use a full Toolkit install.');
  }
  // A cloud runner has no binding cache: it reads the merged binding online, at the checked-out
  // commit. The state module reads a failed read as no binding, so the reader's own stop (main
  // moved, the binding unreadable) is kept and reported instead.
  let readStop = null;
  const mergedReader = identity => { try { return online.read(identity); } catch (error) { readStop = error; throw error; } };
  const current = online ? new governance.GovernanceState({ mergedReader }).evaluate(repoRoot) : governance.governanceState(repoRoot);
  if (current.state === 'ENABLED' && current.programme_records_bind) {
    const merged = online ? online.binding : governance.mergedBinding(repoRoot);
    // A computer's write waits while a part of the setup is gone (the cloud sweep runs only with the
    // App and the store, and has no computer parts). Unknown parts never hold.
    if (merged && !online && heldUntilReady(args)) {
      let held = null;
      try {
        const ready = require('../../../repo/scripts/toolkit-governance-ready.cjs');
        const found = readiness ? readiness(current) : ready.readiness(current);
        // init-parent writes the parent state the parent part waits for, so that part never holds it.
        const result = args.command === 'init-parent' ? ready.without(found, 'parent') : found;
        if (ready.holdFor('programme-write', result) === 'refuse') held = ready.heldLine(result, `programme ${args.command}`);
      } catch { held = null; }
      if (held) throw new ProgrammeError('GOVERNANCE_NOT_READY', held, { governance: current.state });
    }
    if (merged) return merged;
  }
  if (readStop?.code) throw readStop;
  throw new ProgrammeError('GITHUB_GOVERNANCE_OFF', `Toolkit's GitHub governance is ${current.state === 'ENABLED' ? (current.governed_rules_bind ? `ENABLED, but ${governance.recordsHeldText(current)} (run toolkit governance status online)` : 'ENABLED but incomplete (the binding is not merged on the default branch yet)') : current.state} for this repository, so no programme command runs. Nothing changed.`, { governance: current.state });
}

// Binds repository identity, the store and the writer. `deps` lets tests supply a transport and the
// origin URL instead of running gh and git.
function openContext(args, deps = {}) {
  let repoRoot = args['repo-root'] || deps.repoRoot;
  let originUrl = deps.originUrl;
  if (!repoRoot || !originUrl) {
    const gitPath = state.resolveExecutable('git');
    repoRoot = repoRoot || runGit(gitPath, process.cwd(), ['rev-parse', '--show-toplevel']);
    originUrl = originUrl || runGit(gitPath, repoRoot, ['remote', 'get-url', 'origin']);
  }
  // GitHub governance must be ENABLED with its materials in place; a DISABLED or undecided repository
  // never runs programme commands, whatever files it carries. Tests that supply the origin own the state.
  // Tests that supply the origin own the state and the binding.
  const environment = deps.environment || process.env;
  // The cloud sweep: refresh only, under two installation tokens, on the binding merged at the
  // exact commit this run checked out.
  const cloud = environment.GITHUB_ACTIONS === 'true' && environment.TOOLKIT_PROGRAMME_CLOUD_SWEEP === '1';
  if (cloud && args.command !== 'refresh') throw new ProgrammeError('ROLE_REFUSED', 'The cloud sweep runs refresh only.');
  // One command makes several of its reads as one call. A pass, which counts and times each request, and the sweep do not.
  const github = () => new state.GitHubTransport({ ghPath: state.resolveExecutable('gh') });
  const base = deps.transport || (cloud ? cloudTransport(environment) : deps.heartbeat ? github() : joinedCalls(github()));
  if (cloud && typeof base.verify === 'function') base.verify();
  const online = cloud ? new MergedSweepBindingReader({ transport: base, repository: state.originSlug(originUrl), checkedOut: environment.GITHUB_SHA }) : null;
  const merged = deps.originUrl ? null : requireGitHubGovernance(repoRoot, online, { args, readiness: deps.readiness || null });
  const binding = deps.binding || merged || state.loadBinding(repoRoot);
  if (cloud && binding.state) throw new ProgrammeError('CLOUD_PUBLIC_STATE', 'This repository keeps its state on a public branch; the cloud sweep does not run it yet.');
  if (cloud && environment.STORE_REPOSITORY && environment.STORE_REPOSITORY.toLowerCase() !== binding.store.repository.toLowerCase()) {
    throw new ProgrammeError('BINDING_INVALID', 'The evidence store the workflow signed in to is not the one the merged binding names.');
  }
  // A pass that holds the lock checks it still does, and renews it, before every GitHub request.
  const privateRepo = `repos/${binding.store.repository.toLowerCase()}`;
  const beating = deps.heartbeat ? Object.assign(Object.create(base), { request: (method, endpoint, body, options) => {
    deps.heartbeat();
    const send = requestOptions => base.request(method, endpoint, body, requestOptions);
    return deps.sweepNotes ? deps.sweepNotes.request(method, endpoint, privateRepo, options, send) : send(options);
  } }) : base;
  // Every content write a command sends from this computer is counted, so the painter holds its pages before
  // GitHub's hourly content limit (programme-row-paint.cjs ContentWrites).
  const contentWrites = ContentWrites.onThisComputer(cloud, deps);
  const transport = contentWrites ? contentWrites.counting(beating) : beating;
  const version = deps.toolkitVersion === undefined ? toolkitVersion() : deps.toolkitVersion;
  const store = state.openStore({ transport, binding, now: deps.now, toolkitVersion: version, localCheckpoint: localCheckpoint(binding.repository, deps), installationWrite: cloud, cloudSession: environment.CLAUDE_CODE_REMOTE === 'true' });
  earlyReads.atOpening(args, { transport, origin: state.originSlug(originUrl), binding, store, writes: isWrite(args) });
  const repository = state.bindRepository({ transport, originUrl, binding });
  store.verify();
  // The session comes from --session only; an inherited environment never makes a session a writer.
  const writer = args.session ? { session: args.session, prefix: args.prefix || binding.writer_prefix } : null;
  // The account whose pull requests this run acts on (own-account.cjs, #1934): in the cloud sweep, which
  // has no signed-in user, the repository owner the workflow names, which the graph reader takes only when
  // GitHub says that owner is a user account; elsewhere the signed-in user. The reader reads either when it
  // needs it.
  const cloudOwner = cloud ? String(environment.GITHUB_REPOSITORY_OWNER || '') : null;
  return { binding, transport, repository, writers: state.writersThrough(transport, repository), store, writer, version, repoRoot, now: deps.now, cloud, contentWrites, login: cloud ? environment.SWEEP_LOGIN : null, cloudOwner, settingsHome: settingsHomeOf(repoRoot, cloud, deps), chatSigns: require('./programme-chat-signs.cjs').chatSignsOf(binding, cloud, deps) };
}

// Where this computer keeps the controller settings for the repository (toolkit-controller-settings.cjs
// localFile): { repositoryId, registryOptions }, or null where there is none to use: the cloud sweep, a
// test that brings its own GitHub without naming a folder, or a repository Toolkit cannot identify.
function settingsHomeOf(repoRoot, cloud, deps) {
  if (deps.settingsHome !== undefined) return deps.settingsHome;
  if (cloud || deps.originUrl) return null;
  try {
    const id = require('../../../repo/scripts/toolkit-governance-state.cjs').governanceState(repoRoot).repository_id;
    return id ? { repositoryId: id, registryOptions: {} } : null;
  } catch { return null; }
}

// The two installation tokens the workflow minted, each for its own repository.
function cloudTransport(environment) {
  const { InstallationTransport } = require('./programme-installation.cjs');
  return new InstallationTransport({ governed: environment.GITHUB_REPOSITORY, store: environment.STORE_REPOSITORY, governedToken: environment.GOVERNED_TOKEN,
    storeToken: environment.STORE_TOKEN, login: environment.SWEEP_LOGIN, ghPath: state.resolveExecutable('gh'), environment });
}

// The setup holder's name and its hash are reserved: no session may act as the holder that setup gave a
// new parent. Only a refresh by the stored hash acts as it.
function refuseSetupSession(session) {
  if (state.isSetupSession(session)) throw new ProgrammeError('ROLE_REFUSED', `${state.SETUP_HOLDER} is reserved for the setup that creates a parent; name this session something else. Nothing changed.`);
}

function requireWriter(context) {
  if (!context.writer) throw new ProgrammeError('WRITER_UNKNOWN', 'This write needs --session <this session\'s own id>.');
  if (context.writer.by_hash === true) throw new ProgrammeError('ROLE_REFUSED', 'A refresh acts by the stored holder hash and carries no decision; only the controller\'s own session writes this.');
  refuseSetupSession(context.writer.session);
  return context.writer;
}

// Setup's one create (init-parent --apply --setup): the parent document held by the reserved setup holder at
// epoch 1, and only when none exists. It runs under the pass lock that a refresh takes, so a setup that finds
// the lock taken writes nothing. A document another writer created first fails the write as STATE_CONFLICT.
// No controller is named here: a takeover appoints one.
function setupParent(doc, context, deps) {
  const repository = context.binding.repository;
  const file = deps.lockFile !== undefined ? deps.lockFile : (deps.originUrl ? null : defaultLockFile(repository));
  const lock = takeLock(file, deps);
  if (!lock) throw new ProgrammeError('PASS_RUNNING', `Another programme pass for ${repository} is running on this computer (lock ${file}). Nothing changed; run setup again when it ends.`);
  try {
    const number = context.binding.parent_issue;
    if (context.store.read('parent', number).doc) throw new ProgrammeError('STATE_EXISTS', 'The parent state document already exists, so setup leaves it as it is.');
    doc.fence = { epoch: 1, holder_prefix: context.binding.writer_prefix, holder_session: state.SETUP_HOLDER };
    const result = context.store.write('parent', number, doc, { sha: null, previous: null });
    return writeResult('parent', number, result, { prefix: context.binding.writer_prefix, session: state.SETUP_HOLDER });
  } finally { lock.release(); }
}

// This computer's copy of the public state branch's checkpoint. Tests that bring their own GitHub (an
// origin URL) keep it only in a folder they name.
const CHECKPOINT_CACHE_SCHEMA = 'toolkit.programme-state-checkpoint-cache.v1';
function localCheckpoint(repository, deps = {}) {
  if (deps.originUrl && !deps.stateCheckpointDir) return null;
  const [owner, name] = String(repository || '').toLowerCase().split('/');
  if (!owner || !name) return null;
  const file = path.join(deps.stateCheckpointDir || path.join(deps.home || os.homedir(), '.ai-agent-toolkit', 'user-state', 'programme-state-checkpoint'), `${owner}--${name}.json`);
  return {
    read() {
      try {
        const value = JSON.parse(fs.readFileSync(file, 'utf8'));
        return value?.schema === CHECKPOINT_CACHE_SCHEMA && value.checkpoint ? value.checkpoint : null;
      } catch { return null; }
    },
    // A copy that cannot be written only means this computer has none; the store's checkpoint counts.
    write(checkpoint) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(temp, `${JSON.stringify({ schema: CHECKPOINT_CACHE_SCHEMA, checkpoint }, null, 2)}\n`, { mode: 0o600 });
        fs.renameSync(temp, file);
      } catch { /* the store's checkpoint stands */ }
    },
  };
}

// A writer whose prefix is not the binding's writer prefix is a lane controller.
const isLane = (context, writer) => writer.prefix !== context.binding.writer_prefix;

// Every controller write except creating the parent and a takeover needs the
// writing session to hold the parent document.
function requireParentHolder(context, parentDoc) {
  const writer = requireWriter(context);
  if (state.isHolder(parentDoc, writer)) return writer;
  if (isLane(context, writer)) {
    throw new ProgrammeError('ROLE_REFUSED', `A lane controller (${writer.prefix}) writes only the child the catalogue delegates to it, with assign and interrupt; every other write is the controller's.`);
  }
  throw new ProgrammeError('STALE_WRITER', state.parentRefusal(parentDoc));
}

// assign and interrupt: the parent's holder, or the lane controller holding a child delegated to it.
function requireGateWriter(context, parentDoc, child, outcome) {
  const writer = requireWriter(context);
  if (state.isHolder(parentDoc, writer) || state.isLaneHolder(child, writer, outcome)) return writer;
  return requireParentHolder(context, parentDoc);
}

// The one start check for a gate: a takeover's open steps with the agent UATs not started (said together where both hold it),
// the lane cap (laneCapRefusal), the queue order and the ready pull requests, in that order (programme-gate-start.cjs). Nothing is written here. `next` turns the
// task's document into the one the start would write; `replaces` marks a same-role successor of its gate still at work (ASSIGNED or ACTIVE);
// `goesFirst` says whether the start may go before a takeover's steps. It returns the start's answer to the queue (refuseOutOfOrder), or null.
function refuseStart(context, parentDoc, { issue, role, assignment, forPr = null, successor = false, replaces = false, queueSkip = null, queueFull = null, queueNoChat = null, again, next, goesFirst = () => false }, deps) {
  earlyReads.atStart(context, { issue, role, forPr, successor });
  const jobs = state.jobsOf(gateStart.startedDoc(next, context.store.read('child', issue).doc));
  // `fresh` starts no gate of a pull request already open; one that replaces a build still at work is no new work to the queue.
  const fresh = role === 'G0' || (role === 'G1' && forPr === null && !jobs.goesOnWith(assignment));
  const newWork = fresh && !(role === 'G1' && successor);
  const uat = gateStart.unstartedUatRefusal(role, ['G0', 'G1'].includes(role) ? state.unstartedAgentUats(parentDoc, number => context.store.read('child', number).doc) : []);
  takeoverSteps.refuseNewWork(parentDoc, { issue, role, newWork: fresh, commands: takeoverSteps.commandsOf(context), also: uat?.message, passes: () => Boolean(queueSkip) || queueNumbers.numberOf(parentDoc, issue) === queueNumbers.QUEUE_ZERO || goesFirst() });
  if (uat) throw uat;
  const fixRoundOf = task => gateStart.fixRoundText({ role, forPr, assignment, again, jobs: task });
  // One picture of every task for the whole check, read once: the lane cap, the queue and the ready pull requests judge the same board.
  const board = new LaneBoard(context, parentDoc, deps), first = newWork && !replaces;
  const noted = laneCapRefusal(context, parentDoc, { issue, role, assignment, lands: role === 'G2' || forPr !== null, keeps: first && !queueSkip, next, fixRoundOf, board }, deps);
  const skipped = gateStart.refuseOutOfOrder({ issue, role, newWork: first, queueSkip, queueFull, queueNoChat, again, fixRound: fixRoundOf(jobs) }, () => queueAheadRead(parentDoc, issue, board, deps));
  gateStart.refuseNewBuild({ role, forPr, successor, again }, {
    fixRoundPr: number => newBuildReader(context, deps).fixRoundPr({ issue, doc: board.docs.get(issue), number }),
    buildRefusal: () => require('./landing-route.cjs').buildRefusal({ ready: readyRead(context, parentDoc, deps, board.docs), issue, findStep: findCommand }),
  });
  return { skipped, ...(noted ? { said: { lane_note: noted } } : {}) };
}

// The board a lane question is judged on, read once: `docs` (issue -> document) and the facts of any such documents (`at`). `fresh()`
// also reads the open pull requests from GitHub (state.docsNow), for a question a lane hangs on, where a task has a finished one: only
// that read tells what is left of its landing. Where it fails the last pass's answers stand, and `unread` is its code.
class LaneBoard {
  #context; #parent; #deps; #facts; #folders = new Map(); #read = false;
  constructor(context, parentDoc, deps) {
    [this.#context, this.#parent, this.#deps] = [context, parentDoc, deps];
    this.docs = snapshotChildren(context, parentDoc);
    this.unread = null;
    this.#facts = this.#reader();
  }
  #reader(read = {}) { return new state.BoardFactsReader({ store: this.#context.store, now: nowText(this.#deps), folders: this.#folders, ...read }); }
  at(docs = this.docs) { return this.#facts.facts(this.#parent, docs); }
  fresh() {
    const facts = this.at();
    if (this.#read || ![...this.docs.values()].some(doc => doc && state.landing(doc, facts).length)) return this;
    this.#read = true;
    const read = boardVerdicts(this.#context, this.#deps);
    if (read.open) [this.docs, this.#facts] = [state.docsNow(this.docs, read, this.#context.binding), this.#reader({ verdicts: read.verdicts })];
    else this.unread = read.unread ?? 'ACCOUNT_UNREAD';
    return this;
  }
}
// The open pull requests and their G2 verdicts read live, as the sweep's board reads them.
const boardVerdicts = (context, deps) => state.readBoardVerdicts({ reader: new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository, judges: ownerStepsReader.landingJudges(context) }), binding: context.binding, now: nowText(deps) });

// The lane cap's layer of the start check (owner, 21 Dec 2026, INT-TK1808-9, -10; #1808 row 180): a start that would
// add a cycle that moves (state.liveCycles) past this computer's lane cap is refused, naming the cycles. A review, fix
// round or successor of a cycle that holds its lane adds none, so it passes at a full cap; any
// other on a pull request that stopped and waits needs a free lane (gateStart.noLaneText), the next step of a landing too. A repeated order adds none.
// New work (`keeps`) also leaves a lane for each landing that can go on and has none (INT-TK1808-34); an order the owner recorded passes that, never the cap.
// Nothing running is stopped: over a lowered cap, every running cycle goes on and only new ones wait.
// With no settings file here, a landing's step (`lands`) and new work start as the cap alone says. Where that file or the open pull
// requests cannot be read a landing goes on and what was not read is returned, since this order guards nothing.
function laneCapRefusal(context, parentDoc, { issue, role, assignment, lands, keeps, next, fixRoundOf, board }, deps) {
  const { live, cloud, kept: ruled } = laneCapOf(context);
  const count = docs => { const facts = board.at(docs); return { board: facts, cycles: state.liveCycles(parentDoc, docs, facts) }; };
  const step = () => (lands ? gateStart.landingStep({ docs: board.docs, issue, assignment, next, count, landing: state.landing }) : null);
  if ((live === null || !ruled) && step() !== null) return live === null ? LANES_NOT_READ : null;
  if (live === null) throw new ProgrammeError('LANE_CAP', `${role} not assigned: this computer's controller settings file cannot be used, so how many pull request cycles may run at once is not known. See what is wrong with toolkit-controller-settings.cjs show --here, and fix or remove the file on the owner's word. Nothing was written.`);
  const full = gateStart.pastLaneCap({ docs: board.docs, issue, next, live, count, fresh: () => board.fresh().docs, liveDocs: (docs, cycles) => jobHeads(context).cyclesNow(docs, cycles, issue),
    keeps: (docs, facts) => (keeps && ruled ? state.laneClaims(parentDoc, docs, facts).filter(row => row.landing) : []) });
  const stale = board.unread && pullsUnread(board.unread);
  const own = full && step();
  if (!full || (stale && own !== null)) return stale;
  const { docs, board: facts, cycles, then, kept } = full, unread = `${full.unread}${stale ? ` ${stale}` : ''}`;
  if (then.length <= live) {
    const briefOf = (task, number) => state.landing(docs.get(task), facts).find(({ pr, aboard }) => [pr, aboard].includes(number))?.brief;
    throw new ProgrammeError('LANE_CAP', `${role} not assigned: ${cycles.length} of ${live} lanes ${cycles.length === 1 ? 'is' : 'are'} in use${cycles.length ? ` (${cycles.map(cycleText).join(', ')})` : ''}, and what is free is kept for finished work, which lands before new work starts: ${gateStart.keptText(kept, briefOf)}. Give it its next step first: ${findCommand()} says how it lands, and one that clashes with main or failed its checks takes a fix round (--for-pr <n>). One that waits only for the owner's OK keeps no lane. Only an order the owner recorded goes before it (--queue-skip <record>).${unread} Nothing was written.`);
  }
  const claims = state.laneClaims(parentDoc, docs, facts);
  const where = cloud ? ` (no controller settings are kept where this runs, as in the cloud sweep, so it uses Toolkit's default of ${live})` : '';
  throw new ProgrammeError('LANE_CAP', `${role} not assigned: the lane cap${where} comes first, and every lane is in use (${cycles.length} of ${live}${cycles.length ? `: ${cycles.map(cycleText).join(', ')}` : ''}). A lane is held only by work that moves, whichever task it is on: a plan, build, fix round or review at work, checks that run, or a landing under way; a pull request that waits holds none${gateStart.noLaneText({ role, then: full.then, idle: state.waitingCycles(parentDoc, docs, facts) })}${gateStart.unreadText(cycles, () => require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('refresh'))}${takeoverWork.unseenNote(context, docs, { deps, now: nowText(deps) })} Nothing running is stopped: wait for one of them to end or stop, or the owner raises the cap (toolkit governance, Live lanes).${gateStart.nextLaneText(claims, [own])}${fixRoundOf(state.jobsOf(gateStart.startedDoc(next, docs.get(issue))))}${unread} Nothing was written.`);
}

// For gateStart.refuseOutOfOrder: the tasks ahead of `issue` (state.tasksAhead), its queue number, what is at work on each task and the day.
function queueAheadRead(parentDoc, issue, board, deps) {
  const { docs } = board;
  return { ahead: state.tasksAhead(parentDoc, docs, board.at(), issue), own: queueNumbers.numberOf(parentDoc, issue),
    work: new Map([...docs].map(([number, doc]) => [number, state.jobsOf(doc).atWork()])), today: nowText(deps).slice(0, 10) };
}

const pullsUnread = code => `Whether a finished pull request changed since the last pass could not be read (${code}), so what that pass read of it stands.`;
const LANES_NOT_READ = "This computer's controller settings file cannot be used, so whether a lane is free is not known; a landing goes on all the same.";

// Whether the landing of the pull requests `prs` may take a step that has its checks run again (a version, a merge train built,
// joined or caught up), for the repository at `root`: null when it may, { note } when that could not be read, or { refuse } at a full
// cap where the landing holds no lane. It keeps an order and guards nothing, so in doubt the landing goes on; a merge never asks.
function landingLane(root, prs, deps = {}) {
  try {
    const context = openContext({ command: 'show', 'repo-root': root }, deps), { live, kept } = laneCapOf(context);
    if (live === null) return { note: LANES_NOT_READ };
    if (!kept) return null;
    const parentDoc = readParent(context), board = new LaneBoard(context, parentDoc, deps).fresh();
    const count = docs => state.liveCycles(parentDoc, docs, board.at(docs));
    const note = board.unread && { note: pullsUnread(board.unread) };
    const free = docs => count(docs).length < live || state.landingHolds(parentDoc, docs, board.at(docs), prs);
    if (note || free(board.docs)) return note || null;
    const docs = jobHeads(context).cyclesNow(board.docs, count(board.docs), null);
    if (free(docs)) return null;
    const cycles = count(docs), named = `PR ${prs.map(number => `#${number}`).join(', ')}`;
    return { refuse: `every lane is in use (${cycles.length} of ${live}: ${cycles.map(cycleText).join(', ')}), and the landing of ${named} holds none, so this step, which has its checks run again, waits for one.${gateStart.nextLaneText(state.laneClaims(parentDoc, docs, board.at(docs)), prs)} Nothing running is stopped, and a merge that is approved needs no lane. Run this again when one ends. Nothing was changed.` };
  } catch (error) {
    if (!error.code) throw error;
    if (error.code === 'GITHUB_GOVERNANCE_OFF' && ['DISABLED', 'UNDECIDED'].includes(error.details?.governance)) return null;
    return { note: `Whether a lane is free could not be read (${error.code}), so this landing went on without it.` };
  }
}

// The lane cap a start is held to (toolkit-controller-settings.cjs liveLanes): { live, cloud, kept }, `live` the owner's count
// from 1 to 9, or null for a settings file that cannot be used, which holds the start with that reason. Where there is
// no place for settings (the cloud sweep running holder orders, a repository Toolkit cannot identify) the owner set no
// number here, so the start uses Toolkit's default (`cloud` true) and the refusal says so (#1808 row 30). `kept`: a settings file is kept here.
function laneCapOf(context) {
  const settings = require('../../../repo/scripts/toolkit-controller-settings.cjs');
  if (!context.settingsHome) return { live: settings.defaultSettings().live_lanes, cloud: true, kept: false };
  const { repositoryId, registryOptions } = context.settingsHome;
  return { live: settings.liveLanes({ ...context.settingsHome, repository: context.repository }), cloud: false, kept: fs.existsSync(settings.localFile(repositoryId, registryOptions)) };
}

// The merge train's find as this computer runs it, by the installed copy's absolute path.
function findCommand(args) { return new (require('../../../repo/scripts/toolkit-landing-commands.cjs').LandingCommands)().train('find', args); }

function newBuildReader(context, deps) {
  return new state.NewBuildReader({ reader: new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository }),
    binding: { ...context.binding, repository: context.repository }, now: nowText(deps) });
}

// The one live read of what a new G1 build waits on (NewBuildReader.read over every child document of
// one store snapshot): the ready pull requests. Assign and reopen refuse from it (refuseNewBuild), and
// the merge train's `ready` prints it (readyOf), so they can never disagree.
function readyRead(context, parentDoc, deps, children = snapshotChildren(context, parentDoc)) {
  return newBuildReader(context, deps).read({ parent: parentDoc, children });
}

// Every child of the parent as one store snapshot holds them.
const snapshotChildren = (context, parentDoc, snapshot = context.store.readSnapshot()) => new Map(parentDoc.outcomes.map(outcome => [outcome.issue, context.store.snapshotDoc(snapshot, 'child', outcome.issue).doc]));

// The ready pull requests of the repository at `root` and what each holds, read only: landing-route.cjs readyReport of
// readyRead, with the repository it is for. Throws GITHUB_GOVERNANCE_OFF where governance is off (nothing is held
// there) and what the reads throw.
function readyOf(root, deps = {}) {
  const context = openContext({ command: 'show', 'repo-root': root }, deps);
  return { repository: context.repository, ...require('./landing-route.cjs').readyReport({ ready: readyRead(context, readParent(context), deps), findStep: findCommand }) };
}

// A task's named slice starts only once no Toolkit copy here could refuse its document (programme-readers.cjs).
function refuseSliceTooEarly(context, slice) {
  const { readersReady, PARALLEL_JOBS_READERS_SINCE } = require('./programme-readers.cjs');
  if (slice === null || slice === MAIN || readersReady(context.binding, PARALLEL_JOBS_READERS_SINCE)) return;
  throw new ProgrammeError('READERS_NOT_READY', `A slice beside the task's own job is written only once every Toolkit copy here can read it: the binding's min_toolkit must be ${PARALLEL_JOBS_READERS_SINCE} or later (now ${context.binding.min_toolkit || 'not set'}). Nothing was written. Until then the task takes one live assignment.`);
}

// The gate session entries an assign or reopen pushed out past the list's limit.
function gateSessionDrops(before, after) {
  if (!after) return [];
  const kept = new Set((after.private?.gate_sessions || []).map(entry => entry.assignment));
  return (before?.private?.gate_sessions || []).map(entry => entry.assignment).filter(id => !kept.has(id));
}
const gateDropsResult = dropped => (dropped.length ? { dropped_gate_sessions: dropped, gate_sessions_note: `The gate session list keeps the newest ${state.GATE_SESSIONS_LIMIT}: ${dropped.join(', ')} left it, and their CLOSE_DUE findings resolve. Archive any of their sessions still open.` } : {});

function outcomeFor(parentDoc, issue) {
  const outcome = parentDoc.outcomes.find(entry => entry.issue === issue);
  if (!outcome) throw usage(`#${issue} is not in the outcome catalogue of #${parentDoc.parent_issue}.`);
  return outcome;
}

// The open issue (not a pull request) whose title is `title`, compared trimmed and without case, or null.
function openIssueTitled(request, title) {
  const wanted = title.toLowerCase();
  for (let page = 1; page <= 50; page += 1) {
    const response = request('GET', `issues?state=open&per_page=100&page=${page}`);
    if (response.status !== 200 || !Array.isArray(response.json)) throw new ProgrammeError('GH_FAILED', 'The open issues could not be read, so the task was not filed.');
    const found = response.json.find(issue => !issue.pull_request && String(issue.title || '').trim().replace(/\s+/g, ' ').toLowerCase() === wanted);
    if (found) return found.number;
    if (response.json.length < 100) return null;
  }
  throw new ProgrammeError('GH_FAILED', 'Too many open issues to check for a duplicate title, so the task was not filed.');
}

// The parent issue number GitHub reports for an issue, or null.
function parentOf(issue) {
  const match = /\/issues\/(\d+)$/.exec(String(issue?.parent_issue_url || ''));
  return match ? Number(match[1]) : null;
}

// Why each queued task sits where it does (state.explainQueue), from the parent and children's
// documents as they stand now, and the open pull requests' G2 verdicts read live, as the sweep's board
// reads them (a PASS at a task's head that lists fixes is the builder's fix, not the controller's merge).
// Read-only: nothing is written. Verdicts that could not be read leave a waiting task's merge as the
// chore, and the result says so (`verdicts_unread`). `queue` and `lanes` are programme-number.cjs queueLanes'.
function queueOf(context, deps = {}) {
  const parentDoc = readParent(context);
  const read = boardVerdicts(context, deps), children = state.docsNow(snapshotChildren(context, parentDoc), read, context.binding);
  const facts = new state.BoardFactsReader({ store: context.store, now: nowText(deps), verdicts: read.verdicts, owedMerged: owedTestsOf(context, parentDoc, children) }).facts(parentDoc, children);
  const unseen = takeoverWork.unseenNote(context, children, { deps, now: nowText(deps) }).trim();
  return { repository: context.repository, parent_issue: parentDoc.parent_issue, revision: parentDoc.revision, ...programmeNumber.queueLanes(parentDoc, children, facts, { ...laneCapOf(context), unseen }),
    ...(read.unread ? { verdicts_unread: read.unread } : {}) };
}

// What the finished tasks' merged pull requests owe, read from GitHub now (programme-owed-tests.cjs): what the page says of them.
function owedTestsOf(context, parentDoc, docs) {
  return OwedTests.now({ state, reader: new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository }), parent: parentDoc, docs });
}

// The tasks waiting on the owner (state.ownerWaits), from the children's documents as they stand
// now; nothing is stored. A child that cannot be read makes the list unknown, never short.
function ownerWaitsOf(parentDoc, docs) {
  return docs.map ? { owner_waits: state.ownerWaits(parentDoc, docs.map, docs.owed) } : { owner_waits: null, owner_waits_unknown: docs.unknown };
}

// Every child document from one snapshot, as `map` with `owed` (owedTestsOf), or `unknown` with the code of the read that failed.
function childDocsOf(context, parentDoc) {
  try {
    const map = snapshotChildren(context, parentDoc);
    return { map, owed: owedTestsOf(context, parentDoc, map), unknown: null };
  } catch (error) {
    if (!error.code) throw error;
    return { map: null, unknown: error.code };
  }
}

// Every open pull request with its owner and next step, read live and never stored: the repository's
// open list, the evidence store's, and the check results of those no task owns. An open list or a child
// document that cannot be read makes the whole list unknown, never a short one; a store or check read
// that failed is named beside it.
function openPrsOf(context, parentDoc, docs, deps) {
  if (!docs.map) return { open_prs: null, open_prs_unknown: docs.unknown };
  try {
    const reader = new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository, judges: ownerStepsReader.landingJudges(context) });
    const open = reader.graphPullRequests('open', () => {});
    const now = nowText(deps);
    const facts = state.readOpenPrFacts({ reader, binding: context.binding, parent: parentDoc, docs: docs.map, open, now });
    return { open_prs: state.openPrRows({ open, storeOpen: facts.store || [], parent: parentDoc, docs: docs.map, checks: facts.checks, now, binding: context.binding, account: reader.ownAccount() }),
      ...(facts.store_unread ? { open_prs_store_unread: facts.store_unread } : {}), ...(facts.checks_unread ? { open_prs_checks_unread: facts.checks_unread } : {}) };
  } catch (error) {
    if (!error.code) throw error;
    return { open_prs: null, open_prs_unknown: error.code };
  }
}

// The cloud sweep's copy check: CLOUD_LAYOUT_STALE (the id state documents already store) when a refresh
// from the Toolkit this sweep runs (its `.toolkit` checkout) would change any of this repository's
// Toolkit copies: the rendered ones (the sweep and its gate), the ones copied as they are (the
// personal data guard and dependency auto-merge), the vendored plain-text check, whether missing,
// edited or older, or a retired copy still there (toolkit-cloud-workflows-refresh.cjs pending, the
// same rows the refresh and the session start read). A rendered copy's path holding someone else's file raises it too, since the
// refresh stops there. The sweep never changes workflows itself (its App holds no workflow permission);
// a controller chat opens the refresh pull request (toolkit-cloud-workflows.cjs --refresh-pr). Local
// reads only; a check that fails returns null (not checked), and the Toolkit's own repository is never
// checked.
function cloudLayoutFindings(context, deps = {}) {
  if (deps.cloudLayoutFindings) return deps.cloudLayoutFindings(context);
  try {
    const toolkitRoot = path.resolve(__dirname, '..', '..', '..');
    const workflows = require(path.join(toolkitRoot, 'repo', 'scripts', 'toolkit-cloud-workflows.cjs'));
    const refresh = require(path.join(toolkitRoot, 'repo', 'scripts', 'toolkit-cloud-workflows-refresh.cjs'));
    const found = refresh.pending({ target: context.repoRoot, root: toolkitRoot, commit: workflows.toolkitHead(toolkitRoot), workflows });
    return found.rows.length || found.unmanaged ? ['CLOUD_LAYOUT_STALE'] : [];
  } catch { return null; }
}

// The backfill's plan, and with apply its writes, as one result. The caller decides who may apply.
function runDoneWhenBackfill(context, { issue = null, apply = false, pause, beforeWrite } = {}) {
  const { DoneWhenBackfill, planLines } = require('./programme-done-when-backfill.cjs');
  const backfill = new DoneWhenBackfill({ transport: context.transport, repository: context.repository, parents: state.registeredParents(context.binding), store: context.store, pause });
  const plan = backfill.plan({ issue });
  const result = { mode: apply ? 'apply' : 'dry-run', read: plan.read, pages: plan.pages.map(page => ({ issue: page.issue, title: page.title, rows: page.rows })),
    missing: plan.missing, lines: planLines(plan) };
  if (!apply) return { ...result, next_action: plan.pages.length ? 'The parent holder runs it again with --apply --controller --session <id>; the pages with no rows get DONE_WHEN_ROWS_MISSING for their controller.' : 'Nothing to convert.' };
  return { ...result, ...backfill.apply(plan, beforeWrite) };
}

// The backfill on the owner's own answer in the governance summary: the governed checkout at root,
// opened as any programme command opens it, and an apply is held like any programme write while
// setup is not complete. No parent holder is needed, because the owner's answer decides; the page
// checks are the same. `beforeWrite` is called between reading the pages and the first change: it throws where the owner said more.
function ownerDoneWhenBackfill(root, { apply = false, beforeWrite } = {}, deps = {}) {
  return runDoneWhenBackfill(openContext({ command: 'done-when-rows', 'repo-root': root, ...(apply ? { apply: true } : {}) }, deps), { apply, beforeWrite });
}

// The parent document, for governance setup, the summary's Controller row and memory tidy: { holder (the holding session's
// name, null when unheld), epoch (the fence epoch, null when absent), revision, page_held (whether an open finding says the
// last pass held the page undrawn: damaged markers, a held layout or a page too long to write; a page over its budget is still
// drawn) }; null when there is no parent document yet. Read only.
const PAGE_HOLDS = new Set(['MANAGED_BLOCK_BROKEN', 'PAGE_LAYOUT_HELD', 'BODY_TOO_LARGE']);
function ownerParentHolder(root, deps = {}) {
  const context = openContext({ command: 'show', parent: true, 'repo-root': root }, deps);
  const { doc } = context.store.read('parent', context.binding.parent_issue);
  if (!doc) return null;
  return { holder: doc.fence?.holder_session || null, epoch: Number.isSafeInteger(doc.fence?.epoch) ? doc.fence.epoch : null, revision: doc.revision,
    page_held: (doc.attention || []).some(entry => PAGE_HOLDS.has(entry.code) && entry.issue === doc.parent_issue && ['new', 'acknowledged'].includes(entry.state)) };
}

// programme-takeover.cjs ownerSettings for the governed checkout at root.
function ownerSettings(root, deps = {}) {
  return require('./programme-takeover.cjs').ownerSettings(openContext({ command: 'show', parent: true, 'repo-root': root }, deps));
}

function readParent(context) {
  const { doc } = context.store.read('parent', context.binding.parent_issue);
  if (!doc) throw new ProgrammeError('PARENT_STATE_MISSING', `No parent state document for #${context.binding.parent_issue} yet: run toolkit governance in the repository to finish setup, which writes it once for the first controller takeover.`);
  context.parentDoc = doc; // for what follows a save (programme-save-tail.cjs)
  return doc;
}

// The inventory of every open issue against the binding's registered parents and the primary
// parent's catalogue. Read-only; zero model calls.
function runInventory(context, parentDoc, deps = {}, deadlineMs = undefined) {
  return new state.ProgrammeInventory({
    transport: context.transport, repository: context.repository, writers: context.writers,
    parents: state.registeredParents(context.binding), catalogue: (parentDoc?.outcomes || []).map(outcome => outcome.issue),
    ...(deadlineMs ? { deadlineMs } : {}), ...(deps.inventoryClock ? { nowMs: deps.inventoryClock } : {}),
    ...(context.pass ? { nowMs: deps.inventoryClock || context.pass.nowMs, deadlineMs: Math.max(1, Math.min(deadlineMs || state.INVENTORY_DEADLINE_MS, context.pass.left())) } : {}),
  }).run();
}

const nowText = deps => (deps.now || (() => new Date().toISOString()))();

// The stored attention line of a parent document, with how long ago that document was written.
function storedAttention(parentDoc, deps = {}) {
  const written = parentDoc.volatile?.written_at || null;
  const age = written ? Date.parse(nowText(deps)) - Date.parse(written) : NaN;
  const line = takeoverSteps.attentionLine(parentDoc, state.attentionLine(parentDoc.attention, nowText(deps)));
  return { line, counts: state.attentionCounts(parentDoc.attention), as_of: written, takeover: takeoverSteps.takeoverOf(parentDoc),
    text: `${line} (stored on #${parentDoc.parent_issue}${Number.isFinite(age) ? `, written ${attentionCache.ageText(age)} ago` : ''})` };
}

// Gate and finality commands show the stored line before they act, from the parent they already
// read: no GitHub request of its own, and never a refusal.
function showAttention(parentDoc, args, deps) {
  const stored = storedAttention(parentDoc, deps);
  if (!args.json) (deps.stderr || process.stderr).write(`${stored.text}\n`);
  return { line: stored.line, counts: stored.counts, as_of: stored.as_of };
}

// This computer's attention cache, for the turn-end owed check: the open net findings, oldest first (past
// NET_LIMIT the most actionable and newest, state.cacheNet), IDs, codes and times only, and, when `docs` (childDocsOf) is given, every owner step, owed agent UAT,
// open pull request's builder and task waiting only on a close or a merge (prerequisiteWaits). Without `docs`
// (ack, dispose) the owner steps already cached stay. The cloud sweep writes no owner steps: no check
// there reads its cache, so its request budget is not spent on them. Tests that bring their own GitHub
// (an origin URL) write it only to a folder they name.
function cacheAttention(context, parentDoc, complete, deps = {}, docs = null) {
  if (!parentDoc || (deps.originUrl && !deps.attentionDir)) return;
  cacheTakeover(context, parentDoc, deps);
  const net = state.cacheNet(withoutOwed(parentDoc.attention || [], docs?.owed), nowText(deps), attentionCache.NET_LIMIT)
    .map(entry => ({ id: entry.id, code: entry.code, issue: entry.issue ?? null, kind: state.KIND_CODES.has(entry.code) ? entry.kind ?? null : null, state: entry.state, changed_at: entry.changed_at, due: entry.due ?? null,
      ...(entry.state === 'acknowledged' && state.ownerNext(parentDoc.private?.attention_notes?.[entry.id]) ? { owner_next: state.ownerNext(parentDoc.private.attention_notes[entry.id]) } : {}) }));
  const owner = !docs || context.lease?.host === 'cloud' ? {}
    : docs.map ? { ownerSteps: ownerStepsReader.ownerSteps({ parent: parentDoc, docs: docs.map, owed: docs.owed, ...stepReaders(context, deps) }), agentUats: state.agentUatsOwed(parentDoc, docs.map), builders: hashedBuilders(parentDoc, docs.map),
      waits: state.prerequisiteWaits(parentDoc, docs.map, { now: nowText(deps), limit: attentionCache.WAIT_ON_LIMIT }), ...laneFacts(context, parentDoc, docs, deps) }
      : { ownerSteps: null, ownerStepsUnknown: docs.unknown || 'CHILDREN_UNREADABLE', agentUats: null, agentUatsUnknown: docs.unknown || 'CHILDREN_UNREADABLE', builders: null, buildersUnknown: docs.unknown || 'CHILDREN_UNREADABLE',
        waits: null, waitsUnknown: docs.unknown || 'CHILDREN_UNREADABLE', lanes: null, lanesUnknown: docs.unknown || 'CHILDREN_UNREADABLE' };
  // Who holds the parent, as a kind only: setup's reserved holder means no controller has taken over.
  const session = parentDoc.fence?.holder_session;
  const holder = !session ? 'unheld' : state.isSetupSession(session) ? 'setup' : 'controller';
  // A ready pull request held on purpose: its LAND_DUE or TRAIN_BOARD_DUE disposed with a reason, at the
  // head it was disposed at (the turn-end live read lists it no more there).
  const heldLandings = state.heldLandings(parentDoc).slice(-attentionCache.HELD_LIMIT);
  attentionCache.writeCache(context.repository, { complete, net, ...owner, holder, heldLandings, rowWaits: rowChecks.rowWaits(parentDoc) }, deps);
}

// The live takeover's open steps for this computer's turn-end check and compaction note: false when not kept, null where this run keeps none.
const cacheTakeover = (context, parentDoc, deps) => (deps.rehearsal || (deps.originUrl && !deps.attentionDir) ? null : attentionCache.writeTakeover(context.repository, parentDoc, takeoverSteps.takeoverOf(parentDoc), nowText(deps), deps));

// The lanes in use (live pull request cycles), the next tasks a free lane takes, the controller's chores, the held tasks and the builds, for the
// turn-end check's free-lane and working-chat halves (INT-TK421-1526), and the tasks a pass freed: { freed, lanes } or { lanes: null, lanesUnknown }, which leaves the freed list as it was. The board facts read the
// live gates' checkpoint journals from the store. Accepted gap: a native blocked-by is not read here (it needs a GitHub read per
// task), so a pick blocked only that way is named; the controller's start reads the task first.
function laneFacts(context, parentDoc, { map: docs, owed }, deps) {
  try {
    const board = new state.BoardFactsReader({ store: context.store, now: nowText(deps), owedMerged: owed }).facts(parentDoc, docs);
    const builds = state.buildTasks(docs);
    const [blocked, working] = [state.blockedTasks(parentDoc, docs), [...docs].flatMap(([issue, doc]) => workingChats(doc, { parent: parentDoc, docs, board }).map(chat => ({ issue, ...chat, queue: queueNumbers.numberOf(parentDoc, issue) })))];
    return { freed: require('./programme-freed-tasks.cjs').freedTasks(parentDoc, docs, { board, taskBand: state.taskBand }), lanes: { in_use: state.lanesInUse(parentDoc, docs, board), picks: takeoverWork.lanePicks(parentDoc, docs, board), chores: state.laneChores(parentDoc, docs, board, { limit: attentionCache.CHORES_LIMIT }),
      held: state.heldTasks(parentDoc, docs, board).slice(0, attentionCache.LANES_HELD_LIMIT), builds: builds.length > attentionCache.BUILDER_LIMIT ? null : builds, blocked: blocked.length > attentionCache.BUILDER_LIMIT ? null : blocked, working: working.length > attentionCache.BUILDER_LIMIT ? null : working } };
  } catch (error) {
    if (!error.code) throw error;
    return { lanes: null, lanesUnknown: /^[A-Z][A-Z0-9_]{0,39}$/.test(String(error.code)) ? error.code : 'LANES_UNREAD' };
  }
}

// The open pull requests' builders with each host session as a hash only (the cache holds no session ID).
const hashedBuilders = (parentDoc, docs) => attentionCache.hashBuilders(state.prBuilders(parentDoc, docs));

// The GitHub readers owner steps use: the Toolkit version each owed UAT needs, read at its head (heads the
// cache already read are not read again), and whether a passed review carries to a held merge's PR head.
function stepReaders(context, deps) {
  return {
    versionAt: ownerStepsReader.versionReader({ transport: context.transport, repository: context.repository, previous: attentionCache.readCache(context.repository, deps)?.owner_steps }),
    carries: ownerStepsReader.carryReader({ transport: context.transport, repository: context.repository }),
  };
}

// After an accepted controller write on one task, that task's owner steps in the cache, from the
// document just written: a recorded decision or UAT result clears its step at once, and a new one shows
// at once. A cache with no readable list is left for the next `attention` or refresh.
// The task's owed agent UAT is patched the same way, so recording a merge with its UAT owed and no
// start stops the controller's turn end at once, and recording STARTED clears it at once.
function cacheOwnerStep(context, parentDoc, issue, result, deps = {}) {
  if (deps.rehearsal || (deps.originUrl && !deps.attentionDir) || !result?.doc) return;
  cacheGateEnds(context, issue, result.doc, deps);
  const cached = attentionCache.readCache(context.repository, deps);
  const docs = new Map([[issue, result.doc]]);
  if (cached?.agent_uats) attentionCache.patchAgentUats(context.repository, issue, state.agentUatsOwed(parentDoc, docs), deps);
  if (cached?.builders) attentionCache.patchBuilders(context.repository, issue, hashedBuilders(parentDoc, docs), deps);
  // Its prerequisite waits too, so a blocker the controller removed or rewrote is not read as cleared.
  if (cached?.waits) attentionCache.patchWaits(context.repository, issue, state.prerequisiteWaits(parentDoc, docs, { now: nowText(deps), limit: attentionCache.WAIT_ON_LIMIT }), deps);
  cacheLanes(context, Number(issue), result.doc, deps, { wants: laneWants(parentDoc, Number(issue), result.doc, deps), blocked: state.blockedTask(parentDoc, Number(issue), result.doc, number => context.store.read('child', number).doc), finished: state.TERMINAL_LIFECYCLES.includes(result.doc.lifecycle) });
  if (!cached?.owner_steps) return;
  const steps = ownerStepsReader.ownerSteps({ parent: parentDoc, docs, owed: owedTestsOf(context, parentDoc, docs), ...stepReaders(context, deps) });
  attentionCache.patchOwnerSteps(context.repository, issue, steps, deps);
}

// What task `issue` still wants a lane for (state.laneClaims), by its own document alone: { more } another slice beside its work and
// { prs } its finished pull requests. When its chats last wrote changes nothing of that, so no journal is read.
const laneWants = (parentDoc, issue, doc, deps) => {
  const own = { ...parentDoc, outcomes: parentDoc.outcomes.filter(outcome => outcome.issue === issue) }, docs = new Map([[issue, doc]]);
  const rows = state.laneClaims(own, docs, state.boardFacts(own, docs, { now: nowText(deps), journals: new Map([[issue, new Map([...state.jobsOf(doc).liveAssignments()].map(id => [id, null]))]]) }));
  return { more: rows.some(row => row.more), prs: rows.flatMap(row => row.landing?.prs ?? []).map(({ pr }) => pr) };
};
// Its build, pick and chats at work, so a gate given this turn is no pick for itself and no list asks to close a chat bound again.
const workingChats = (...read) => state.workingChats(...read).map(({ session, frees }) => ({ session: attentionCache.gateSessionHash(session), frees }));
const cacheLanes = (context, issue, doc, deps, part = {}) => attentionCache.patchLanes(context.repository, issue, { builds: state.buildTasks(new Map([[issue, doc]])), started: state.jobsOf(doc).live().length > 0, working: workingChats(doc), ...part }, deps);

// Ends the failed turn records of this computer's chats that the task documents now prove settled. `docs` are those in hand
// (issue -> document), another is read from the store; `returned` ({ issue, assignment, id, at_head }) is the return recorded just now.
function settleRecords(context, docs, deps, returned = null) {
  if (!FailedRecords.kept(deps)) return;
  new FailedRecords(deps).settleProven(context.repository, { returned, docOf: issue => docs?.get(issue) ?? context.store.read('child', issue).doc,
    mergedAt: number => context.transport.request('GET', `repos/${context.repository}/pulls/${number}`).json?.merged_at ?? null });
}

// The gate session entry an accepted gate-session, assign or reopen left, kept for the turn-end owed check as above, with its
// host: null until the launch is recorded, so the check sees an assignment never launched (#1467).
function cacheGateSession(context, args, doc, deps = {}) {
  if (deps.rehearsal || (deps.originUrl && !deps.attentionDir)) return;
  if (doc) cacheLanes(context, Number(args.issue), doc, deps);
  const entry = (doc?.private?.gate_sessions || []).find(item => item.assignment === args.assignment);
  if (entry) attentionCache.writeGateSession(context.repository, { issue: args.issue, assignment: entry.assignment, host: entry.host, session: entry.session, closed: Boolean(entry.closed_at) }, deps);
}

// This computer's open record of an assignment the task's state no longer holds, closed as it is (its host
// and sessions kept, its builder chats released): true when one was closed. Never throws.
function closeOwnGateRecord(context, args, deps = {}) {
  if (deps.rehearsal || (deps.originUrl && !deps.attentionDir)) return false;
  try {
    const record = (attentionCache.readGateSessions(context.repository, deps) || []).find(item => item.issue === Number(args.issue) && item.assignment === args.assignment);
    if (!record || record.closed) return false;
    gateChats(context, args, deps).release(record.sessions, context.store.read('child', args.issue).doc);
    return attentionCache.writeGateSession(context.repository, { issue: record.issue, assignment: record.assignment, ...(record.host !== undefined ? { host: record.host } : {}), closed: true }, deps);
  } catch { return false; }
}

// This computer's gate chats behind one task's gate records (gate-chat-close.cjs).
const gateChats = (context, args, deps = {}) => new GateChatClose({ repository: context.repository, issue: Number(args.issue), assignment: args.assignment, deps,
  gates: { working: state.workingGates, unseen: state.unseenReturns }, records: attentionCache, readChild: issue => context.store.read('child', issue).doc, gateChats: () => require('../../../repo/scripts/toolkit-gate-chats.cjs'),
  openPullAt: head => new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository }).commitPullRequests(head, { open: true }).length > 0 });

// After an accepted controller write on one task: each assignment of that task this computer keeps with no
// launch recorded that is no longer a live gate of the task's, on any slice (interrupted, a successor assigned over it,
// accepted or reopened) is closed here, so the owed check stops listing it as having no launch (#1467). A
// launched record is left as it is: its close is gate-session --closed. Never throws.
function cacheGateEnds(context, issue, doc, deps = {}) {
  const records = attentionCache.readGateSessions(context.repository, deps);
  const live = state.jobsOf(doc).liveAssignments();
  for (const record of records || []) {
    if (record.issue !== Number(issue) || record.host !== null || record.sessions.length || record.closed || live.has(record.assignment)) continue;
    attentionCache.writeGateSession(context.repository, { issue: record.issue, assignment: record.assignment, host: null, closed: true }, deps);
  }
}

const TERMINAL = ['DONE', 'RETIRED'];
const installedToolkit = (context, deps) => require('../../../repo/scripts/toolkit-claude-account-copy.cjs').installedToolkitVersion(deps.environment || process.env, context.version || '');

// What an answer is checked against, read from GitHub only when a rule asks: the owner records a dispose names and the
// facts a task's blockers name, the Toolkit version being the installed one, as at turn end.
function answerFacts(context, deps) {
  const request = (...args) => context.transport.request(...args), repository = context.repository;
  const reader = new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository });
  return new (require('./programme-blockers.cjs').BlockerFacts)({ request, repository, version: () => installedToolkit(context, deps) || null, pageRows: require('./programme-moved-rows.cjs').rowReader({ request, repository }),
    prefix: context.binding.record_prefix, history: require('./decision-history.cjs'), readComments: n => reader.comments(n) });
}

const governanceStart = (context, parent, deps) => require('./programme-governance-start.cjs').GovernanceStart.of({ transport: context.transport, binding: context.binding, parent, now: () => nowText(deps), rules: state });

// ack and dispose: only the session holding the parent document answers a finding. A dispose reason
// goes to the private part only.
function answer(args, context, deps, answerState) {
  const writer = requireWriter(context);
  const parentDoc = readParent(context);
  if (!state.isHolder(parentDoc, writer)) {
    throw new ProgrammeError('ROLE_REFUSED', `Only the session holding the parent document of #${context.binding.parent_issue} answers an attention finding; ${state.parentRefusal(parentDoc)}`);
  }
  const facts = answerFacts(context, deps), { recheck } = require('./programme-blockers.cjs'), { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');
  const result = context.store.mutate('parent', context.binding.parent_issue, { writer,
    change: doc => state.answerFinding(doc, { id: args.finding, state: answerState, reason: args.reason || null, next: args.next || null, due: args.due || null, owner: Boolean(args.owner), now: nowText(deps),
      readChild: issue => context.store.read('child', issue).doc, asked: facts, closedBeforeGovernance: issue => governanceStart(context, doc, deps).settlesTask(issue, new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository })),
      checkBlockers: child => recheck(child.blockers, facts, compareVersions, { issue: child.issue, parent: context.binding.parent_issue }).entries, facts: state.factsReady(context.binding) }) });
  if (!deps.rehearsal) cacheAttention(context, result.doc, true, deps);
  const entry = (result.doc?.attention || []).find(item => item.id === args.finding);
  const drawn = result.doc ? paint(context, deps, painter => painter.paintAttention({ parentDoc: result.doc, finding: entry })) : null;
  const kept = result.outcome === 'NOOP' && answerState === 'acknowledged' && entry?.due
    ? { note: `Already acknowledged until ${entry.due} with this next step; nothing changed.` } : {};
  return { ...writeResult('parent', context.binding.parent_issue, result, writer), finding: args.finding, state: answerState, ...(entry?.due && answerState === 'acknowledged' ? { due: entry.due } : {}), ...(entry && answerState === 'disposed' ? { comes_back: require('./programme-answers.cjs').comesBack(entry, args.reason) } : {}), ...kept,
    attention: state.attentionLine(result.doc.attention, nowText(deps)), ...painted(drawn) };
}

// Draw on write (programme-row-paint.cjs): after a controller write, the task's STATE block and its
// PROGRAMME GRAPH row, or after ack and dispose the CURRENT attention line, drawn from the stored
// documents in the same command. Not in a rehearsal, nor for a holder order run inside a pass (the pass
// draws every page). A failure never undoes the write or stops the command: it is said on standard
// error and in the result's `paint`, and the next pass draws the pages.
function paint(context, deps, run) {
  if (deps.rehearsal || context.lease) return null;
  try {
    return run(new RowPainter({ transport: context.transport, repository: context.repository, store: context.store, writer: context.writer, version: context.version, now: () => nowText(deps),
      pause: deps.pause, contentWrites: context.contentWrites, tail: context.tail }));
  } catch (error) {
    (deps.stderr || process.stderr).write(`Pages not drawn: ${error.code || 'error'}; the next pass draws them.\n`);
    return { outcome: 'FAILED', detail: error.code || 'error' };
  }
}
const paintTask = (context, deps, issue, result, parentDoc) => paint(context, deps, painter => painter.paintTask({ issue, child: result.doc, parentDoc }));
const painted = report => (report ? { paint: report } : {});

const STATE_BLOCK = Object.freeze({ kind: 'branch', branch: state.STATE_BRANCH, path: state.STATE_PATH });

// A store that runs every write's content checks and keeps the result in memory: the same fence,
// finding state, field limits and document validation as a real write, and nothing reaches GitHub.
// It does not check the store's version token, privacy or branch, and logs no order run.
function rehearsalStore(store) {
  const staged = new Map();
  const rehearsal = Object.create(store);
  rehearsal.read = (kind, number) => {
    const key = `${kind}:${number}`;
    if (staged.has(key)) return { doc: JSON.parse(JSON.stringify(staged.get(key))), sha: store.read(kind, number).sha };
    return store.read(kind, number);
  };
  rehearsal.write = (kind, number, next, { previous }) => {
    if (previous && state.sameState(previous, next)) return { outcome: 'NOOP', doc: previous };
    const doc = JSON.parse(JSON.stringify(next));
    if (kind === 'child' && doc.schema === state.SCHEMA.child) { doc.schema = state.SCHEMA.childV2; if (doc.prs === undefined) doc.prs = []; }
    doc.revision = previous ? previous.revision + (state.contentDigest(previous) === state.contentDigest(doc) ? 0 : 1) : Math.max(1, doc.revision || 0);
    state.assertValid(kind, doc);
    // The text the store would write, so a document a public branch refuses is refused here too.
    store.storedText(kind, doc);
    staged.set(`${kind}:${number}`, doc);
    return { outcome: 'WOULD_WRITE', doc };
  };
  return rehearsal;
}

// A holder order's ack or dispose of a finding that resolved before the order ran: there is nothing to
// answer, so the write is skipped and the order goes on. A direct ack or dispose of it is still refused
// (FINDING_STATE), naming what the next pass shows.
const ALREADY_RESOLVED = 'already resolved, nothing to do';
function resolvedTarget(op, context) {
  if (!['ack', 'dispose'].includes(op.command) || !op.finding) return false;
  const doc = context.store.read('parent', context.binding.parent_issue).doc;
  return (doc?.attention || []).find(entry => entry.id === op.finding)?.state === 'resolved';
}

// The dry run of a holder order: each write not yet done runs against a rehearsal store, so a write
// the apply would refuse is refused here with its code. Every write is tried; the apply stops at the first.
function rehearseOrder(order, done, planned, holder, context, deps) {
  const real = context.store;
  const quiet = { ...deps, rehearsal: true, stderr: { write() { return true; } } };
  context.store = rehearsalStore(real);
  const ops = [];
  try {
    for (const [at, op] of order.ops.entries()) {
      if (done.has(at)) { ops.push(planned[at]); continue; }
      context.writer = holder;
      if (resolvedTarget(op, context)) { ops.push({ ...planned[at], status: 'ALREADY_RESOLVED', detail: ALREADY_RESOLVED }); continue; }
      try {
        commands[op.command](holderOrder.opArgs(op, holder.session, context.binding.writer_prefix), context, quiet);
        ops.push({ ...planned[at], status: 'WOULD_RUN' });
      } catch (error) {
        if (!error.code) throw error;
        ops.push({ ...planned[at], status: 'REFUSED', code: error.code, detail: String(error.message).slice(0, 300) });
      }
    }
  } finally { context.store = real; }
  const refused = ops.filter(op => op.status === 'REFUSED');
  return { ops, outcome: refused.length ? 'WOULD_STOP' : 'READY',
    next_action: refused.length ? `The apply would stop at write ${refused[0].at} (${refused[0].code}). Ask the controller for a corrected order; nothing was written.`
      : 'Every write passed its checks; run the same order without --dry-run.' };
}

// What migrate-state would write: the parent and every catalogued child the private store holds, each
// as its public view, digest and sidecar. Any document that is not public-safe, or has an intent not
// yet settled, is a problem that stops the apply.
function migrationPlan(context, source) {
  const parentRead = source.read('parent', context.binding.parent_issue);
  if (!parentRead.doc) throw new ProgrammeError('PARENT_STATE_MISSING', `No parent state document for #${context.binding.parent_issue} in the private store, so there is nothing to move.`);
  const parentDoc = parentRead.doc;
  const reads = [['parent', parentDoc.parent_issue, parentRead],
    ...parentDoc.outcomes.map(outcome => ['child', outcome.issue, source.read('child', outcome.issue)]).filter(([, , read]) => read.doc)];
  const docs = reads.map(([kind, number, read]) => [kind, number, read.doc]);
  const privateBlobs = Object.fromEntries(reads.map(([kind, number, read]) => [state.documentName(kind, number), read.sha]));
  const sidecarDir = name => `${context.binding.store.path}private/${name}`;
  const problems = [];
  const sessions = docs.flatMap(([, , doc]) => state.sessionsOf(doc));
  const documents = docs.map(([kind, number, doc]) => {
    const name = state.documentName(kind, number);
    if (doc.pending_effects.length) problems.push(`${name} has ${doc.pending_effects.length} intent(s) not yet settled; run reconcile --apply --controller first`);
    let view = null;
    try { view = state.publicView(kind, doc, sessions); } catch (error) { problems.push(`${name}: ${error.message}`); }
    const text = view ? state.canonicalText(view) : null;
    const sha256 = text ? state.sha256(text) : null;
    return { kind, number, name, doc, view, text, sha256, revision: doc.revision, sidecar: sha256 ? `${sidecarDir(name)}/r${doc.revision}-${sha256.slice(0, 16)}.json` : null };
  });
  const digest = state.sha256(documents.map(entry => `${entry.name}:${entry.revision}:${entry.sha256 || 'invalid'}`).sort().join('\n'));
  const branch = context.transport.request('GET', `repos/${context.repository}/branches/${encodeURIComponent(state.STATE_BRANCH)}`);
  return { parentDoc, documents, problems, digest, privateBlobs, branchExists: branch.status === 200 };
}

// The owner's fresh Enter on this terminal (owner-terminal.cjs pressEnterSync). In a shell a coding
// agent started, or without a terminal (a pipe), the prompt is never shown and nothing is written; a
// pasted blank line never answers it.
function confirmOwner(effect, deps = {}, summary = '') {
  const environment = deps.environment || process.env;
  let ownerTerminal; let markers;
  try {
    ownerTerminal = require('../../../repo/scripts/owner-terminal.cjs');
    markers = require('../../../repo/scripts/agent-shell-markers.cjs').AGENT_SHELL_MARKERS;
  } catch {
    throw new ProgrammeError('NOT_CONFIRMED', 'This copy cannot tell an agent\'s shell from the owner\'s terminal, so the owner\'s Enter is not asked. Use a full Toolkit install. Nothing was written.');
  }
  const marker = markers.find(name => Boolean(environment[name]));
  if (marker) throw new ProgrammeError('NOT_CONFIRMED', `This shell was started by a coding agent (${marker}), so the owner's Enter is not asked here. The owner runs this in their own terminal. Nothing was written.`);
  if (deps.confirm) return deps.confirm(effect) === true;
  if (!process.stdin.isTTY) throw new ProgrammeError('NOT_CONFIRMED', 'This step needs the owner\'s Enter in a terminal; run it yourself there. Nothing was written.');
  if (summary) process.stderr.write(`${summary}\n`);
  return ownerTerminal.pressEnterSync(effect, { environment });
}

function redact(doc) {
  const copy = JSON.parse(JSON.stringify(doc));
  copy.private = Object.keys(copy.private || {}).length ? '(redacted; --include-private shows it)' : {};
  if (copy.fence?.holder_session) copy.fence.holder_session = '(redacted)';
  if (copy.gate?.session_id) copy.gate.session_id = '(redacted)';
  return copy;
}

// An agent UAT start the Claude desktop app refused is no start (#1430 S4). Before an agent_uat STARTED
// record for #issue, this Claude Code chat's own transcript is read: a start refused there whose brief
// carries `Agent UAT: #<issue>` and that no later start of the same title cleared refuses the write with
// WAITING_LAUNCH, so the controller starts it first at the owner's next message (#1467 S1), or waits for the owner
// where they said No to it. It only
// reads; outside a Claude Code chat, or when the transcript cannot be found or read, the write goes ahead
// and the returned note says so. The failure it prevents: a refused UAT start recorded as STARTED, so the
// landing's owed UAT silently never runs.
function refuseWaitingLaunch(issue, deps) {
  const environment = deps.environment || process.env;
  if (!environment.CLAUDE_CODE_SESSION_ID) return 'not a Claude Code chat (no CLAUDE_CODE_SESSION_ID), so refused session starts were not checked';
  const waiting = require('../../../repo/scripts/toolkit-claude-waiting-launches.cjs');
  const found = waiting.read(environment, { nowMs: deps.now ? Date.parse(deps.now()) : Date.now(), localAppData: deps.localAppData, home: deps.home });
  if (found.note) return found.note;
  const why = waiting.uatNotStarted(found, issue);
  if (why) throw new ProgrammeError('WAITING_LAUNCH', why);
  return null;
}

function writeResult(kind, number, result, writer) {
  return { document: `${kind === 'parent' ? 'parent' : 'issue'}-${number}.json`, outcome: result.outcome, revision: result.doc?.revision ?? null,
    epoch: result.doc?.fence?.epoch ?? null, acting: { prefix: writer.prefix, session: writer.session } };
}

// Marks every journal already in the store as read, so a handover never reports the previous
// assignment's earlier checkpoints as late; only a checkpoint written after this point is.
// On a task with several jobs, those of its live assignments stay unread: what another job's checkpoint says
// still reaches the next pass.
function markJournalsSeen(doc, files) {
  const jobs = state.jobsOf(doc);
  const read = jobs.named ? files.filter(file => ![...jobs.liveAssignments()].some(id => file.name.startsWith(`${id}--`))) : files;
  if (!read.length) return doc;
  doc.journals_seen = { ...(doc.journals_seen || {}), ...Object.fromEntries(read.map(file => [file.name, file.sha])) };
  return doc;
}

const FULL_SHA = /^[0-9a-f]{40}$/;

// The PR a return was made on: { number, live, checked }. A task with one PR (its tracked `pr`, else the
// PR of its candidate branch) gets that PR, as before; `heads` (JobHeads) reads the pull requests. A task that also lists other PRs in `prs` gets the
// open one whose live head is the return's `at_head`, else the open one holding a `Toolkit-G2:` verdict
// for that head (a PR that moved on after its review). When no open PR matches a named head, the task's
// merged PRs are matched the same way (a reviewed PR a train merged on its verdict before the consume);
// a PR closed without merging never counts. `live` is the PR as read, where it was. With no match the one
// open PR is used as before, else `number` is null; `checked` lists the PRs looked at. When it cannot tell
// (no `at_head` with two open PRs, or two PRs match) it refuses with PR_AMBIGUOUS before anything is
// written. The failure it prevents: a return judged by the tracked PR's verdicts when the reviewer
// reviewed the task's other PR.
function reviewedPr(context, { reader, heads }, child, atHead, what) {
  const tracked = child.pr.number || (child.candidate.branch ? reader.pullRequestForBranch(child.candidate.branch) : null);
  const named = FULL_SHA.test(String(atHead || '')) ? atHead : null;
  const listed = kind => [...new Set((child.prs || []).filter(pr => pr?.state === kind && pr.number !== tracked).map(pr => pr.number))];
  const others = listed('OPEN');
  const merged = named ? listed('MERGED') : [];
  if (!others.length && !merged.length) return { number: tracked || null, live: null, checked: tracked ? [tracked] : [] };
  const read = [...(tracked ? [tracked] : []), ...others].map(number => ({ number, live: heads.pull(number) }));
  const open = read.filter(entry => entry.number === tracked || ['OPEN', 'DRAFT'].includes(entry.live?.state));
  const mergedSince = read.filter(entry => entry.number !== tracked && entry.live?.state === 'MERGED');
  const checked = open.map(entry => entry.number);
  if (!named) {
    if (open.length > 1) {
      throw new ProgrammeError('PR_AMBIGUOUS', `#${child.issue} has more than one open PR (${checked.map(number => `#${number}`).join(', ')}) and this return names no head, so the PR it was made on is unknown. Nothing was written. Controller: consume this return as REOPEN, record the executor's next return with a new ID and --at-head <the head it was made at>, then consume that one.`);
    }
    return open.length ? { ...open[0], checked } : { number: null, live: null, checked };
  }
  if (open.length === 1 && !merged.length && !mergedSince.length) return { ...open[0], checked };
  const finder = verdictFinder(what);
  const match = entries => {
    let found = entries.filter(entry => entry.live?.head === named);
    if (!found.length) found = entries.filter(entry => finder.verdictFor(prComments(context, entry.number), named));
    if (found.length > 1) {
      throw new ProgrammeError('PR_AMBIGUOUS', `More than one PR of #${child.issue} (${found.map(entry => `#${entry.number}`).join(', ')}) matches head ${named.slice(0, 7)}, so the PR this return was made on is unknown. Nothing was written. Controller: close the duplicate PR or move its branch on, then consume again.`);
    }
    return found[0] || null;
  };
  let found = match(open);
  if (!found) {
    const late = [...mergedSince, ...merged.map(number => ({ number, live: heads.pull(number) })).filter(entry => entry.live?.state === 'MERGED')];
    checked.push(...late.map(entry => entry.number));
    found = match(late);
  }
  if (found) return { ...found, checked };
  return open.length === 1 ? { ...open[0], checked } : { number: null, live: null, checked };
}

// A return of one of several jobs (`slice`, null on a task with one) that names no head can be judged only by a pull
// request its own job holds (`child`, TaskJobs judged). With none it is refused: any other is another job's, and one
// job's PASS would accept another's failed review.
function refuseHeadless(child, atHead, slice) {
  if (slice === null || FULL_SHA.test(String(atHead || '')) || child.pr.number || child.prs.length) return;
  throw new ProgrammeError('PR_AMBIGUOUS', `This return names no head and slice ${slice} of #${child.issue} holds no pull request of its own, so the one it was made on is unknown. Nothing was written. Controller: consume this return as REOPEN, record the executor's next return with a new ID and --at-head <the head it was made at>, then consume that one.`);
}

// The pull requests a task's jobs returned on, read live where no pass has seen the head (programme-job-heads.cjs), and
// what a start needs of them: nothing, unless it takes a pull request (`forPr`) on a task with, or about to have, a slice.
// A pull request is a task's own by the sweep's rule: its body names the task and this controller's account or a bot
// opened it.
function jobHeads(context) {
  const { JobHeads, PullReads } = require('./programme-job-heads.cjs');
  const { repository } = context;
  const reader = new state.ProgrammeGraphReader({ transport: context.transport, repository, login: context.login || null, cloudOwner: context.cloudOwner ?? null });
  return new JobHeads({ reader, pullReads: new PullReads({ transport: context.transport, repository, failure: state.ghFailure }), jobsOf: state.jobsOf, trainCarried: require('./issue-closure.cjs').trainCarried, facts: raw => state.graphPr(raw, repository),
    claims: (pr, issue) => state.claimsIssue(pr.body, issue, pr.number, repository) && state.claimsFor(reader.ownAccount(), pr) });
}
const forPrHeads = (heads, doc, { slice, forPr }) => (forPr !== null && (state.jobsOf(doc).named || ![null, MAIN].includes(slice)) ? heads.seen(doc) : []);

// The live head of the PR a G1 return was made on, for a G1 acceptance check ({ number, head }); head is
// null when no PR is found.
function liveHead(context, child, returnId, { slice, heads }) {
  const reader = new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository });
  const named = child.gate.returns.find(entry => entry.return_id === returnId)?.at_head;
  refuseHeadless(child, named, slice);
  const pr = reviewedPr(context, { reader, heads }, child, named, 'a G1 return');
  return { number: pr.number, head: pr.number ? (pr.live || heads.pull(pr.number))?.head || null : null };
}

// The verdict a G2 return is judged by: the newest `Toolkit-G2:` verdict comment on the PR the return was
// made on (reviewedPr) for the head the return names (else that PR's live head), from an account that can
// write here, read with the merge train finder's own parser and trust rule. When the return names a head
// and no task PR holds a verdict for it or sits at it, the verdict may be on a merge train that carried
// one of the task's PRs (trainReview). { verdict, head, link, pr } when found, else { checked: [PR
// numbers looked at] } so the refusal names them. `child` is the document as the return's job sees it, and
// `task` the whole one: a train carries any PR of the task, whichever job holds it. `heads` reads the train's members.
function g2Review(context, child, returnId, { task, slice, heads }) {
  const finder = verdictFinder('a G2 return');
  const reader = new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository });
  const named = child.gate.returns.find(entry => entry.return_id === returnId)?.at_head;
  refuseHeadless(child, named, slice);
  const pr = reviewedPr(context, { reader, heads }, child, named, 'a G2 return');
  const full = FULL_SHA.test(String(named || '')) ? named : null;
  const head = full || (pr.number ? (pr.live || heads.pull(pr.number))?.head || null : null);
  const found = pr.number && head ? finder.verdictFor(prComments(context, pr.number), head) : null;
  if (found) return { verdict: found.verdict, head, link: found.link, pr: pr.number };
  // A task PR at the named head is the reviewed PR, verdict or not: no train is read for it.
  if (!full || (pr.number && (pr.live || heads.pull(pr.number))?.head === full)) return { checked: pr.checked };
  return trainReview(context, { reader, child: task, head: full, checked: pr.checked, finder, heads });
}

// The verdict of a merge train PR that carried one of this task's PRs, for a G2 return made at the
// train's head (a train's G2 is recorded on a member's task; the train itself is in no task's PR list).
// GitHub's commit-to-PR list for the head only finds candidates; each counts only when, read live, its
// head is the return's head, its member table lists one of the task's PRs (the tracked one, one the task lists
// not stored CLOSED, or one no pass has listed yet that is its own read live), the train really carried that PR
// (issue-closure.cjs trainCarried) and
// it holds a trusted verdict for the head. Two candidates that count refuse with PR_AMBIGUOUS; none
// gives { checked } with the candidates added. A failed read throws GH_FAILED: there is no fallback.
// The failure it prevents: a train's G2 that can never be consumed, or another task's review read here.
function trainReview(context, { reader, child, head, checked, finder, heads }) {
  const { trainCarried } = require('./issue-closure.cjs');
  const tracked = child.pr?.number ? [child.pr.number] : [];
  const closed = new Set((child.prs || []).filter(pr => pr?.state === 'CLOSED' && !tracked.includes(pr.number)).map(pr => pr.number));
  const own = new Set([...tracked, ...checked, ...(child.prs || []).filter(pr => pr?.state !== 'CLOSED').map(pr => pr.number)].filter(number => Number.isSafeInteger(number)));
  const candidates = heads.numbersAt(head).filter(number => !checked.includes(number));
  const members = new Map();
  const member = number => { if (!members.has(number)) members.set(number, reader.pullRequest(number)); return members.get(number); };
  const counted = [];
  for (const number of candidates) {
    const train = reader.pullRequest(number);
    if (train?.head !== head || !Array.isArray(train.train)) continue;
    const carried = train.train.filter(row => !closed.has(row.pr) && trainCarried(train, member(row.pr), row.head));
    if (!carried.some(row => own.has(row.pr)) && !carried.some(row => heads.claimed(row.pr, child.issue))) continue;
    const found = finder.verdictFor(prComments(context, number), head);
    if (found) counted.push({ verdict: found.verdict, head, link: found.link, pr: number });
  }
  if (counted.length > 1) {
    throw new ProgrammeError('PR_AMBIGUOUS', `More than one merge train PR (${counted.map(entry => `#${entry.pr}`).join(', ')}) carried a PR of #${child.issue} at head ${head.slice(0, 7)} and holds a G2 verdict for it, so the train this return was made on is unknown. Nothing was written. Controller: consume this return as REOPEN and have the G2 return again on the one train it reviewed.`);
  }
  return counted[0] || { checked: [...checked, ...candidates] };
}

// The merge train finder, which reads G2 verdicts and review carries; a copy without it cannot judge one.
function verdictFinder(what) {
  try { return require('../../../repo/scripts/toolkit-merge-train-finder.cjs'); } catch {
    throw new ProgrammeError('GOVERNANCE_STATE_UNAVAILABLE', `This copy cannot read G2 verdicts, so ${what} is not consumed. Use a full Toolkit install. Nothing was written.`);
  }
}

// A G1 acceptance's review when no G2 PASS is recorded at the live head: a body-only carry, read as the
// merge train finder reads it (its reviewFor): the newest verdict for the head, from an account that can
// write here, is a FAIL whose `Carry: body-only uat=<state>` line says only the description failed, and
// the PR body's UAT line is that state or stricter, with a title and body the personal-data guard passes.
// `number` is the PR the G1 return was made on (liveHead). { carried: true, head, link } or null.
function g1Carry(context, number, head) {
  if (!FULL_SHA.test(String(head || ''))) return null;
  const finder = verdictFinder('a G1 return');
  const reader = new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository });
  if (!number) return null;
  const found = finder.verdictFor(prComments(context, number), head);
  if (found?.verdict !== 'FAIL' || !found.carry) return null;
  const page = reader.issue(number);
  const carry = require('../../../repo/scripts/toolkit-review-carry.cjs');
  const { uatVerdict } = require('../../../repo/scripts/toolkit-auto-merge-eligible.cjs');
  if (!page || !carry.uatKept(found.carry, uatVerdict(page.body || '').state) || carry.textProblem(page.title, page.body)) return null;
  return { carried: true, head, link: found.link };
}

// Every comment on a pull request, as the verdict readers need them.
function prComments(context, number) {
  const comments = [];
  for (let page = 1; ; page += 1) {
    const response = context.transport.request('GET', `repos/${context.repository}/issues/${number}/comments?per_page=100&page=${page}`);
    if (response.status !== 200 || !Array.isArray(response.json)) throw new ProgrammeError('GH_FAILED', `Reading the comments of PR #${number} failed (HTTP ${response.status}); nothing was written.`);
    comments.push(...response.json);
    if (response.json.length < 100) break;
    if (page >= 50) throw new ProgrammeError('GH_FAILED', `PR #${number} has more comments than this reader pages through; nothing was written.`);
  }
  return context.writers.bind(comments);
}

function makeReconciler(context) {
  return new state.Reconciler({
    store: context.store,
    reader: new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository, login: context.login || null, cloudOwner: context.cloudOwner ?? null, writers: context.writers, judges: ownerStepsReader.landingJudges(context) }),
    mutator: new state.GitHubMutator({ transport: context.transport, repository: context.repository }),
    binding: context.binding, writer: context.writer, toolkitVersion: context.version,
    refreshFacts: context.writer?.by_hash === true, now: context.now,
    pass: context.pass, readCache: context.readCache || null, pageWriter: context.pageWriter || 'refresh',
    // Only the cloud sweep writes a bot-archived programme page's archive comments (archiveTurn).
    cloud: context.cloud === true,
    chatSigns: context.chatSigns || null,
    rowMoves: rowWrite.sweepMoves({ transport: context.transport, repository: context.repository, binding: context.binding, pause: context.pause, writers: context.writers }),
  });
}

const commands = {
  reconcile(args, context) {
    if (args.apply) {
      const parentDoc = readParent(context);
      // refresh writes as the holder by its stored hash; any other apply needs the holder's own session.
      if (context.writer?.by_hash !== true) requireParentHolder(context, parentDoc);
      else if (!state.isHolder(parentDoc, context.writer)) throw new ProgrammeError('STALE_WRITER', state.parentRefusal(parentDoc));
    }
    if (args.apply && args['parent-file']) throw usage('--parent-file is for dry runs only.');
    const reconciler = makeReconciler(context);
    const parentOverride = args['parent-file'] ? readJsonFile(args['parent-file'], 'parent') : null;
    return reconciler.run({ apply: Boolean(args.apply), issue: args.issue ?? null, parentOverride, inventory: args.inventory || null, queued: args.queued || null });
  },

  // The same full pass as `reconcile --apply`, for any session in a governed checkout. It takes no
  // session, patch or verdict: it writes under the session that holds the parent now, so it can only
  // bring the pages and documents in line with what is already recorded and observed. Every decision
  // (assign, return, update, claim) stays the controller's. After a takeover the guard stops it at its
  // next effect, as it stops the controller's own pass.
  // It also runs the inventory, so the inventory source's findings are recorded with the pass's own.
  refresh(args, context, deps = {}) {
    const parentDoc = readParent(context);
    const { holder_session: session, holder_prefix: prefix } = parentDoc.fence;
    if (!session || prefix !== context.binding.writer_prefix) {
      throw new ProgrammeError('PARENT_UNHELD', `The parent document of #${context.binding.parent_issue} has no controller holding it, so there is no one to refresh for. Nothing changed; report this to the controller.`);
    }
    // The cloud sweep first runs the holder orders queued in the evidence store, inside its lease, so
    // this same pass draws their writes. Once per run; the queue keeps what it could not finish.
    const orders = context.lease?.host === 'cloud' && !context.ordersRan ? runQueuedOrders(context, deps) : null;
    // Only the hash of the holder's session: enough to write as it, never to decide for it.
    context.writer = state.refreshWriter(orders ? readParent(context) : parentDoc);
    context.sweepNotes?.phaseAt('inventory');
    let inventory;
    // A request budget spent before the inventory finished leaves it incomplete; the pass then stops
    // in planning and records that.
    try { inventory = runInventory(context, parentDoc, deps, args['deadline-ms']); }
    catch (error) {
      if (error.code !== 'PASS_STOPPED' || !error.reason) throw error;
      inventory = { complete: false, reason: error.reason, issues: [], findings: [{ code: 'INVENTORY_INCOMPLETE', issue: null }] };
    }
    // The pass reads what changed since its predecessor started, its saved queue and its rotation
    // share; a parent without a saved queue reads every task once.
    const lease = context.lease;
    // The copy check runs on the cloud sweep alone (it compares the copies with the Toolkit that sweep
    // runs); `layoutChecked` tells the reconcile whether this pass ran it, since only such a pass raises
    // or resolves CLOUD_LAYOUT_STALE (programme-state.cjs planAttention holds it on any other).
    const layout = lease?.host === 'cloud' ? cloudLayoutFindings(context, deps) : null;
    // The page writer this pass is (pageWriteDecision): the nightly audit (--full) reads every task
    // again whatever changed, to catch drift draw on write left; the cloud sweep and a computer's refresh
    // read what changed.
    context.pageWriter = args.full ? 'audit' : lease?.host === 'cloud' ? 'sweep' : 'refresh';
    const queued = lease ? {
      since: !args.full && parentDoc.sweep && lease.record.changed_since ? new Date(Date.parse(lease.record.changed_since) - SWEEP_OVERLAP_MS).toISOString() : null,
      // Where the last pass started, also on a full pass: a task read with no other reason budgets its
      // page only when its issue moved since then (or when that start is unknown).
      movedSince: lease.record.changed_since ? new Date(Date.parse(lease.record.changed_since) - SWEEP_OVERLAP_MS).toISOString() : null,
      queue: parentDoc.sweep?.queue || [], pass: lease.record.pass, record: lease.record, findings: [...lease.findings(), ...(layout || [])], layoutChecked: Array.isArray(layout), host: lease.host,
      // The board's stuck rule, counting this pass's own reads.
      stuck: read => lease.stuck(read),
      canRead: (pages, needsPage, extra = 0) => context.requests.canStartTask(pages, needsPage, extra) && context.pass.left() > state.PAGE_RESERVE_MS + state.END_RESERVE_MS,
      // Why reading stopped once canRead says no: the time left, or the request limit that binds.
      pausedBy: () => (context.pass.left() > state.PAGE_RESERVE_MS + state.END_RESERVE_MS ? context.requests.bound() : 'time limit'),
      endTaskReads: () => context.requests.endTaskReads(),
      settle: () => { context.requests.reading = false; },
      // The lease's state commit window: it carries the progress and the renewed expiry.
      lease: { open: () => lease.openBatch(context.store), entry: snapshot => lease.batchEntry(snapshot, context.pass.snapshot()), close: outcome => lease.closeBatch(outcome) },
    } : null;
    const report = commands.reconcile({ ...args, apply: true, inventory, queued }, context);
    if (context.sweepNotes && report.reads) context.sweepNotes.reads = report.reads;
    // A whole changed list moves the next pass's start to this pass's start; a list cut short moves it
    // only to the update time it read up to, so the next pass carries on from there. A pass that saved
    // nothing keeps the old start, so the next pass reads those changes again.
    if (report.sweep) context.sweepOutcome = { changedSince: report.sweep.noWrite ? null : report.sweep.changedComplete ? context.requests?.serverStart || null : report.sweep.changedCursor || null, completeAt: report.sweep.board_time,
      complete: report.sweep.complete && !report.holds.length, noWrite: report.sweep.noWrite, reason: report.sweep.reason, read: report.sweep.read ?? 0, left: report.sweep.left ?? 0 };
    if (context.requests) report.metrics = `Sweep: requests=${context.requests.count}, cap=${context.requests.cap}, tasks read=${report.sweep?.read ?? 0}, queue left=${report.sweep?.left ?? 0}, complete=${context.sweepOutcome?.complete ? 'yes' : 'no'}`;
    const latest = context.store.read('parent', context.binding.parent_issue).doc;
    const docs = latest && context.lease?.host !== 'cloud' ? childDocsOf(context, latest) : null;
    cacheAttention(context, latest, inventory.complete, deps, docs);
    if (docs) settleRecords(context, docs.map, deps);
    if (orders) report.orders = orders;
    return report;
  },

  // Read-only: every open issue in one class. It never adopts, links, labels or comments.
  inventory(args, context, deps = {}) {
    const parentDoc = context.store.read('parent', context.binding.parent_issue).doc;
    const result = runInventory(context, parentDoc, deps, args['deadline-ms']);
    const counts = Object.fromEntries(state.INVENTORY_CLASSES.map(name => [name, result.issues.filter(entry => entry.class === name).length]));
    return { repository: context.repository, parents: state.registeredParents(context.binding), complete: result.complete, reason: result.reason, counts, issues: result.issues, findings: result.findings };
  },

  // The parent's attention findings, newest first; the local cache is written too.
  attention(args, context, deps = {}) {
    const parentDoc = readParent(context);
    const docs = childDocsOf(context, parentDoc);
    cacheAttention(context, parentDoc, true, deps, docs);
    settleRecords(context, docs.map, deps);
    // Work-queue findings lead, longest-stalled first; the rest stay newest first.
    const entries = withoutOwed(parentDoc.attention || [], docs.owed);
    const listed = [...state.workQueue(entries), ...state.openFindings(entries).filter(entry => !state.WORK_QUEUE_CODES.has(entry.code))];
    const closeDue = parentDoc.private?.close_due || {};
    const turnOn = governanceStart(context, parentDoc, deps);
    const open = listed.map(entry => ({ id: entry.id, state: entry.state, source: entry.source, code: entry.code, issue: entry.issue, head: entry.head,
      ...(entry.kind ? { kind: entry.kind } : {}),
      // A close-due finding names its gate's host session, from the parent's private part only.
      ...(entry.code === 'CLOSE_DUE' ? { host: closeDue[entry.id]?.host ?? null, session: closeDue[entry.id]?.session ?? null } : {}),
      first_seen: entry.first_seen, changed_at: entry.changed_at,
      // A FREEZE_HELD with stored reasons names them; without, its fixed next action stands. A landing
      // finding names an open MAIN_RED first, and a task closed before governance its own step.
      next_action: entry.code === 'FREEZE_HELD' && entry.diagnostics ? require('./programme-freeze.cjs').heldText(entry.diagnostics) : state.findingNextAction(entry, parentDoc.attention, turnOn.known(docs.map?.get(entry.issue)?.completed_at)) ?? state.findingText(entry),
      ...(entry.code === 'READY_TO_CLOSE' ? { fix_items: require('./programme-fix-items.cjs').pageFixItems((...call) => context.transport.request(...call), context.repository, entry.issue, require('./programme-page-layout.cjs')) } : {}),
      ...(entry.due ? { due: entry.due, overdue: state.ackOverdue(entry, Date.parse(nowText(deps))) } : {}),
      ...(entry.due && parentDoc.private?.attention_notes?.[entry.id] ? { promised: parentDoc.private.attention_notes[entry.id] } : {}),
      ...require('./programme-finding-facts.cjs').listed(entry), ...rowChecks.confirmedBefore(parentDoc, entry), ...(entry.diagnostics ? { diagnostics: entry.diagnostics } : {}) }));
    // The stale-work net's callout: net findings unanswered past their callout time (new for 4 hours, 24 for a
    // catch-all code, at once for some; or acknowledged past their due time).
    const callout = state.netCallout(entries, nowText(deps));
    // Answers kept off the list once it trimmed them (a finding raised again takes its answer back).
    const keptAnswers = Object.values(parentDoc.private?.attention_kept || {});
    const kept = { count: keptAnswers.length, disposed: keptAnswers.filter(record => record?.answer === 'disposed').length, acknowledged: keptAnswers.filter(record => record?.answer === 'acknowledged').length };
    return { repository: context.repository, parent_issue: parentDoc.parent_issue, read_at: nowText(deps), ...storedAttention(parentDoc, deps), findings: open, kept, callout: { count: callout.count, entries: callout.entries }, ...ownerWaitsOf(parentDoc, docs), ...openPrsOf(context, parentDoc, docs, deps) };
  },

  // The documents in the private store, moved to the public state branch. The dry run writes nothing;
  // the apply needs the dry run's plan digest, the parent's holder and the owner's fresh Enter in this
  // run, then writes the sidecars, one orphan commit and the checkpoint, reads every document back
  // and prints the binding change. Readers keep the private store until that change is merged.
  'migrate-state'(args, context, deps = {}) {
    const target = new state.BranchStateStore({ transport: context.transport, binding: { ...context.binding, state: STATE_BLOCK }, now: deps.now, toolkitVersion: context.version, localCheckpoint: localCheckpoint(context.repository, deps) });
    // A second move replaces the branch's documents only while nothing was written there since the
    // first: writes that reached the private store before the binding pull request merged.
    const moved = target.headSinceMove();
    const plan = migrationPlan(context, target.private);
    const names = moved ? [...new Set([...Object.keys(moved.files), ...Object.keys(plan.privateBlobs)])] : [];
    const since = moved && names.some(name => moved.files[name] !== plan.privateBlobs[name]) ? moved.head : null;
    if (context.binding.state && !since) throw new ProgrammeError('STATE_MIGRATED', `The merged binding already names the public state branch ${state.STATE_BRANCH}, and the private store has nothing newer to move (or the branch was written since the move); there is nothing to migrate.`);
    const summary = { repository: context.repository, branch: state.STATE_BRANCH, path: state.STATE_PATH, plan_digest: plan.digest, branch_exists: plan.branchExists, again: Boolean(since),
      documents: plan.documents.map(({ name, revision, sha256, sidecar, view }) => ({ name, revision, public_sha256: sha256, sidecar, ...(view ? { public: view } : {}) })),
      problems: plan.problems };
    if (!args.apply) return { mode: 'dry-run', ...summary };
    const writer = requireParentHolder(context, plan.parentDoc);
    if (args['plan-digest'] !== plan.digest) throw new ProgrammeError('MIGRATION_CHANGED', `The documents changed since the dry run (plan digest ${plan.digest}, not ${args['plan-digest']}). Nothing was written; run the dry run again.`);
    if (plan.problems.length) throw new ProgrammeError('MIGRATION_HELD', `The migration stops before anything is written: ${plan.problems[0]}${plan.problems.length > 1 ? ` (and ${plan.problems.length - 1} more; the dry run lists them)` : ''}.`);
    if (plan.branchExists && !since) throw new ProgrammeError('STATE_BRANCH_EXISTS', `The state branch ${state.STATE_BRANCH} already exists on ${context.repository} and has been written since its move; nothing was replaced.`);
    const effects = `${since ? 'Move again onto' : 'Create'} ${state.STATE_BRANCH} on ${context.repository}: ${plan.documents.length} document(s); private sidecars in ${context.binding.store.repository}.`;
    if (!confirmOwner(since ? 'move them' : 'create the branch', deps, effects)) throw new ProgrammeError('NOT_CONFIRMED', 'Not confirmed. Nothing was written.');
    target.requirePrivateStore();
    for (const entry of plan.documents) target.putSidecar(entry.name, entry.doc, entry.sha256);
    const head = target.createCommit(plan.documents.map(entry => [`${state.STATE_PATH}${entry.name}.json`, entry.text]), `programme-state: ${since ? 'migrate again' : 'migrate'} ${plan.documents.length} document(s) [skip ci]`, since ? [since] : []);
    target.checkpoint = target.readCheckpoint();
    target.recordCheckpoint(Object.fromEntries(plan.documents.map(entry => [entry.name, { revision: entry.revision, sha256: entry.sha256 }])), head,
      { replace: true, migrated: { head, files: plan.privateBlobs } });
    // Read back through the new store: every fence, epoch, hold, answer, return and finding, one to one.
    for (const entry of plan.documents) {
      const back = target.read(entry.kind, entry.number).doc;
      if (!back || state.canonicalText(back) !== state.canonicalText(entry.doc)) throw new ProgrammeError('STATE_READBACK_MISMATCH', `${entry.name} did not read back from the state branch as it is in the private store.`);
    }
    return { mode: 'apply', ...summary, documents: summary.documents.map(({ public: _public, ...rest }) => rest), head, acting: { prefix: writer.prefix, session: writer.session },
      binding_change: { state: STATE_BLOCK },
      until_merged: 'Until that pull request merges, stop the programme sweep and make no programme writes (claims, verdicts, acks, refresh): they still go to the private store. If any is made, the first read of the branch holds with STATE_MIGRATION_STALE; run migrate-state --dry-run and --apply again, which moves the newer documents while nothing has been written to the branch.',
      next_action: context.binding.state ? 'Controller: the branch holds the newer documents again; turn the programme sweep back on.'
        : 'Owner: merge a pull request that adds this state block to .github/toolkit-programme.json, with the programme sweep stopped until it merges; until then every reader keeps the private store.' };
  },

  // A holder order: the controller's own writes, named one by one, run as the parent's holder by the
  // session the controller handed it to. The dry run checks it against the parent and writes nothing.
  'run-order'(args, context, deps = {}) {
    // The cloud sweep passes an order it read from the evidence store's queue as a value.
    const clock = deps.orderClock || Date.now;
    const order = holderOrder.validateOrder(args.orderValue !== undefined ? args.orderValue : readJsonFile(args.order, 'order'), { nowMs: clock });
    // An order names the holder it runs as: never the reserved setup holder, which only a refresh by hash acts as.
    refuseSetupSession(order.holder_session);
    const digest = holderOrder.orderDigest(order);
    const prefix = context.binding.writer_prefix;
    const parentDoc = readParent(context);
    holderOrder.checkFence(order, parentDoc, prefix);
    const logged = holderOrder.logEntry(parentDoc, order.order_id);
    if (logged && logged.digest !== digest) throw new ProgrammeError('ORDER_CHANGED', `Holder order ${order.order_id} already ran with different contents (digest ${logged.digest.slice(0, 12)}). Nothing was written; a changed order needs a new order_id.`);
    const done = new Set(logged?.done || []);
    const planned = order.ops.map((op, at) => ({ at: at + 1, command: op.command, ...(op.issue ? { issue: op.issue } : {}), ...(op.finding ? { finding: op.finding } : {}), status: done.has(at) ? 'DONE_EARLIER' : 'PLANNED' }));
    const summary = { order_id: order.order_id, digest, record: order.record, parent_issue: order.parent_issue, epoch: order.epoch, expires_at: order.expires_at };
    const holder = { session: order.holder_session, prefix };
    if (args['dry-run']) return { mode: 'dry-run', ...summary, ...rehearseOrder(order, done, planned, holder, context, deps) };
    const by = checkpoint.sessionHash(args.session);
    let entry = logged || { order_id: order.order_id, digest, record: order.record, by, started_at: nowText(deps), done: [], results: [] };
    const log = next => {
      entry = next;
      context.writer = holder;
      context.store.mutate('parent', context.binding.parent_issue, { writer: holder, change: doc => holderOrder.withLog(doc, entry) });
    };
    // The expiry is read again before every write, not only at the start: a run that meets the
    // deadline makes no further write. Receipts for the writes before it are already in the log.
    const expired = () => holderOrder.isExpired(order, clock);
    if (!logged) {
      if (expired()) throw holderOrder.expiredError(order);
      log(entry);
    }
    const results = [];
    for (const [at, op] of order.ops.entries()) {
      if (done.has(at)) { results.push({ at: at + 1, command: op.command, outcome: 'DONE_EARLIER' }); continue; }
      if (expired()) {
        results.push({ at: at + 1, command: op.command, outcome: 'EXPIRED', code: 'ORDER_EXPIRED', detail: `The order expired at ${order.expires_at}, before this write.` });
        return { mode: 'apply', ...summary, outcome: 'STOPPED', results, next_action: `Stopped at write ${at + 1} (${op.command}): the order expired at ${order.expires_at}. The writes before it stand and are logged; ask the controller for a fresh order for the rest.` };
      }
      // Each write runs as the holder, exactly as the controller would type it.
      context.writer = holder;
      let result;
      if (resolvedTarget(op, context)) result = { outcome: 'ALREADY_RESOLVED', detail: ALREADY_RESOLVED };
      else try { result = holderOrder.warned(() => runCommand(holderOrder.opArgs(op, holder.session, prefix), context, deps)); }
      catch (error) {
        const failed = { at: at + 1, command: op.command, outcome: 'REFUSED', code: error.code || 'FAIL', detail: String(error.message).slice(0, 300) };
        // Whole for whoever ran the order: a row write names the lines somebody may have to add again.
        results.push({ ...failed, detail: String(error.message) });
        log({ ...entry, results: [...entry.results, failed].slice(-holderOrder.MAX_OPS), stopped_at: nowText(deps) });
        return { mode: 'apply', ...summary, outcome: 'STOPPED', results, next_action: `Stopped at write ${at + 1} (${op.command}): ${failed.code}. Report this to the controller; a run of the same order continues from this write.` };
      }
      const ran = { at: at + 1, command: op.command, outcome: result?.outcome || 'DONE', ...(['ALREADY_RESOLVED', 'WARNED'].includes(result?.outcome) ? { detail: result.detail } : {}), ...(result?.handover ? { handover: result.handover.outcome } : {}) };
      results.push(ran);
      done.add(at);
      log({ ...entry, done: [...done].sort((a, b) => a - b), results: [...entry.results, { ...ran, ...(ran.detail ? { detail: ran.detail.slice(0, 300) } : {}) }].slice(-holderOrder.MAX_OPS), by });
    }
    log({ ...entry, finished_at: nowText(deps) });
    return { mode: 'apply', ...summary, outcome: 'DONE', results, next_action: `${results.some(({ outcome }) => outcome === 'WARNED') ? 'Read what each write that WARNED says. ' : ''}Run ${require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('refresh')} so the pages show these writes, then report the digest and results to the controller.` };
  },

  // The one write to a page's hand-written text (programme-page-archive markArchive): the parent's
  // holder marks old notes for the next complete sweep to move, or removes link lines nothing uses.
  // The page as it is is saved to the private store and read back first; the write re-reads the
  // page and refuses on any change, then reads it back.
  'mark-archive'(args, context, deps = {}) {
    const parentDoc = readParent(context);
    requireParentHolder(context, parentDoc);
    if (!args.issue) throw usage('mark-archive needs --issue <n>.');
    const remove = args.remove === undefined ? undefined : [].concat(args.remove);
    const refuse = why => new ProgrammeError('ARCHIVE_MARK_REFUSED', `#${args.issue} was not marked: ${why}. Nothing was written.`);
    const reader = new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository });
    const page = reader.issue(args.issue);
    if (!page) throw new ProgrammeError('ISSUE_MISSING', `#${args.issue} could not be read. Nothing was written.`);
    const parent = args.issue === context.binding.parent_issue;
    if (page.is_pull_request) throw refuse('it is a pull request, whose description its builder keeps to the CHANGE shape');
    if (!parent && !(parentDoc.outcomes || []).some(outcome => outcome.issue === args.issue)) throw refuse('it is not a task of this programme');
    if (!parent && page.state !== 'open') throw refuse('a closed task page keeps its text');
    const next = require('./programme-page-archive.cjs').markArchive(page.body, { before: args.before, remove }, { parent });
    if (next === page.body) return { outcome: 'NOOP', issue: args.issue, detail: 'The page is already as asked.' };
    if (deps.rehearsal) return { outcome: 'WOULD_RUN', issue: args.issue };
    const copy = context.store.savePageCopy(args.issue, page.body);
    rowWrite.pageWriter(context, deps).replace(args.issue, page.body, next);
    return { outcome: 'DONE', issue: args.issue, copy: copy.path, next_action: 'The next complete sweep moves the marked notes.' };
  },

  // The clean-up pass's one write to a task page's hand-written text (the #1540 plan 5.7): --file holds
  // the page's hand-written text brought to the fixed shape, written from its own words. Refused when a
  // word is added or dropped (a heading left with nothing under it may go), a row's tick changes or a row number moves to another row (programme-task-shape.cjs wordProof), when the result lacks a part not
  // marked `Not written yet.`, for a page that is not an open task page of this programme, or when the
  // page changed since it was read. The page as it is is saved to the private store first, then written
  // with its blocks as they are, and read back. --dry-run checks everything and writes nothing.
  shape(args, context, deps = {}) {
    const text = args.pageValue !== undefined ? String(args.pageValue) : fs.readFileSync(args.file, 'utf8');
    const parentDoc = readParent(context);
    if (!args['dry-run']) requireParentHolder(context, parentDoc);
    const refuse = why => new ProgrammeError('SHAPE_REFUSED', `#${args.issue} was not shaped: ${why}. Nothing was written.`);
    if (!(parentDoc.outcomes || []).some(outcome => outcome.issue === args.issue)) throw refuse('it is not a task of this programme');
    const reader = new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository });
    const page = reader.issue(args.issue);
    if (!page || typeof page.body !== 'string') throw new ProgrammeError('ISSUE_MISSING', `#${args.issue} could not be read. Nothing was written.`);
    if (page.is_pull_request || page.state !== 'open') throw refuse('only an open task page is shaped');
    const layout = require('./programme-page-layout.cjs');
    const shape = require('./programme-task-shape.cjs');
    const proof = shape.wordProof(layout.withoutBlocks(page.body), text);
    const refused = shape.proofRefusal(proof);
    if (refused) throw refuse(refused);
    // The page's blocks as they are now, laid out around the new text.
    const generated = layout.TASK_PAGE_BLOCKS.map(name => [name, state.findStateBlock(page.body, name).block?.body]).filter(([, body]) => body);
    const rows = context.store.read('child', args.issue).doc?.private?.rows;
    // The blocks carry the Toolkit version that drew them; without it, nothing is written (as for the sweep).
    if (!context.version) throw new ProgrammeError('TOOLKIT_VERSION_UNKNOWN', `The Toolkit version could not be read, so #${args.issue} was not shaped. Nothing was written.`);
    let body;
    try { body = layout.layoutTaskPage(text, generated, context.version, { rowsTaken: rows?.taken ?? null }).body; }
    catch (error) { if (error.code !== 'PAGE_LAYOUT_HELD') throw error; throw refuse(`the text cannot be laid out: ${error.reason}`); }
    const missing = shape.shapeProblems(body);
    const open = missing.filter(problem => !/is not written yet$/.test(problem));
    if (open.length) throw refuse(`the shaped page still lacks: ${open.join('; ')} (write the part, or mark it \`${shape.NOT_WRITTEN}\`)`);
    const notWritten = [...missing.filter(problem => /is not written yet$/.test(problem)), ...(text.split(/\r?\n/).some(line => line.trim() === shape.NEAREST_NOT_WRITTEN) ? ['the Nearest child line is not written yet'] : [])];
    const said = { not_written: notWritten, ...(proof.gone.length ? { headings_gone: proof.gone } : {}) };
    if (body === page.body) return { outcome: 'NOOP', issue: args.issue, not_written: notWritten };
    if (args['dry-run'] || deps.rehearsal) return { outcome: args['dry-run'] ? 'DRY_RUN' : 'WOULD_RUN', issue: args.issue, ...said, ...(args['dry-run'] ? { body } : {}) };
    const copy = context.store.savePageCopy(args.issue, page.body);
    rowWrite.pageWriter(context, deps).replace(args.issue, page.body, body);
    return { outcome: 'DONE', issue: args.issue, copy: copy.path, ...said,
      next_action: notWritten.length ? 'Controller: ask the owner for the parts not written yet, in one list' : 'The page has the fixed shape' };
  },

  // The one way a DONE WHEN row of a task page changes (programme-row-write.cjs).
  'row-write'(args, context, deps = {}) {
    const parentDoc = readParent(context);
    const writer = args['dry-run'] ? null : requireParentHolder(context, parentDoc);
    if (args.confirm !== undefined) return rowChecks.confirmRows({ args, parentDoc, context, writer, now: nowText(deps), rehearsal: Boolean(deps.rehearsal), screen: rowWrite.screenText, state, pageRows: require('./programme-rows.cjs'),
      written: result => { cacheAttention(context, result.doc, true, deps); return writeResult('parent', parentDoc.parent_issue, result, writer); } });
    return rowWrite.runRowWrite({ args, tasks: (parentDoc.outcomes || []).map(outcome => outcome.issue), writer: rowWrite.pageWriter(context, deps), rehearsal: Boolean(deps.rehearsal), binding: context.binding });
  },

  // The DONE WHEN backfill (programme-done-when-backfill.cjs): a dry run anyone may make, listing the
  // pages it would convert and the ones with no rows to convert; --apply is the parent holder's write.
  'done-when-rows'(args, context, deps = {}) {
    if (args.apply) requireParentHolder(context, readParent(context));
    return runDoneWhenBackfill(context, { issue: args.issue || null, apply: Boolean(args.apply), pause: deps.pause });
  },

  ack(args, context, deps = {}) { return answer(args, context, deps, 'acknowledged'); },
  // A failed record's name (programme-checkpoint.cjs failedRecords) is settled on this computer alone: no programme state holds it.
  dispose(args, context, deps = {}) {
    if (!FAILED_RECORD.test(args.finding)) return answer(args, context, deps, 'disposed');
    requireParentHolder(context, readParent(context));
    const { issue, assignment } = new FailedRecords(deps).settle(context.repository, args.finding, args.reason);
    return { outcome: 'SETTLED', finding: args.finding, state: 'disposed', issue, assignment };
  },

  // Files one task in the fixed page shape (programme-task-shape.cjs): checks the spec, refuses an
  // open issue with the same title (so a lost reply never files twice), creates the issue, links it
  // under the parent natively and reads both back. Writes no programme state. --out writes the checked
  // page to a file instead (for a cloud session's connector); --dry-run prints it.
  file(args, context) {
    const shape = require('./programme-task-shape.cjs');
    const title = String(args.title).trim().replace(/\s+/g, ' ');
    if (!title || title.length > 200) throw usage('--title must be 1 to 200 characters.');
    const page = shape.taskPage(fs.readFileSync(args.file, 'utf8'), { screen: text => rowWrite.screenText(`${title}\n${text}`, 'the task') });
    if (page.refused) throw new ProgrammeError('TASK_SHAPE', `The task was not filed: ${page.refused.join('; ')}.`);
    page.body = rowWrite.firstNumbers(page.body, context.binding);
    const parent = args.under ? Number(args.under) : context.binding.parent_issue;
    if (args.out) { fs.writeFileSync(args.out, page.body); return { mode: 'out', out: args.out, title, parent }; }
    const request = (method, endpoint, body) => context.transport.request(method, `repos/${context.repository}/${endpoint}`, body);
    const same = openIssueTitled(request, title);
    if (same) throw new ProgrammeError('TASK_EXISTS', `#${same} is open with this title; it was not filed again. Extend that task, or give the new one its own title.`);
    if (args['dry-run']) return { mode: 'dry-run', title, parent, body: page.body };
    const created = request('POST', 'issues', { title, body: page.body });
    if (created.status !== 201 || !Number.isSafeInteger(created.json?.number)) throw new ProgrammeError('GH_FAILED', `GitHub did not file the task (status ${created.status}); check for it by title before filing again.`);
    const number = created.json.number;
    const linked = request('POST', `issues/${parent}/sub_issues`, { sub_issue_id: created.json.id });
    const back = request('GET', `issues/${number}`);
    const sameBody = back.status === 200 && String(back.json?.body || '').replace(/\r\n/g, '\n') === page.body;
    const under = linked.status === 201 || parentOf(back.json) === parent;
    if (!sameBody || !under) throw new ProgrammeError('READ_BACK_FAILED', `#${number} was filed, but ${!sameBody ? 'its page did not read back as written' : `it is not linked under #${parent}`}; fix that by hand, never file it again.`);
    return { mode: 'filed', issue: number, parent, url: created.json.html_url || null };
  },

  // Read-only: the stored state, each task's page and comments, and the parent's comments once.
  status(args, context, deps = {}) {
    const reader = new (require('./programme-status.cjs').TaskStatusReader)({ state, store: context.store,
      reader: new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository, judges: ownerStepsReader.landingJudges(context) }), history: require('./decision-history.cjs'),
      rows: require('./programme-child-rows.cjs'), isBot: require('./decision-trace-audit.cjs').isBot, binding: { ...context.binding, repository: context.repository }, now: () => nowText(deps) });
    if (args['turn-end']) {
      return reader.turnEnd({ installedVersion: installedToolkit(context, deps) });
    }
    return reader.read({ issues: args.issues || null });
  },

  show(args, context, deps = {}) {
    if (args.queue) return queueOf(context, deps);
    const kind = args.issue ? 'child' : 'parent';
    const { doc, sha } = context.store.read(kind, args.issue || context.binding.parent_issue);
    if (!doc) throw new ProgrammeError('STATE_MISSING', `No state document for #${args.issue || context.binding.parent_issue}.`);
    return { blob: sha, document: args['include-private'] ? doc : redact(doc) };
  },

  'init-parent'(args, context, deps = {}) {
    if (!args.catalogue) throw usage('init-parent needs --catalogue <file>.');
    const catalogue = readJsonFile(args.catalogue, 'catalogue');
    // A catalogue carries no queue numbers: the controller gives each with the number command.
    const { outcomes, refused } = queueNumbers.keepNumbers([], catalogue.outcomes || []);
    if (refused) throw usage(`The catalogue was refused: ${refused}.`);
    const doc = state.newParent({ repository: context.repository, parentIssue: context.binding.parent_issue, outcomes, releasePlan: catalogue.release_plan || null });
    if (!args.apply) {
      const errors = state.validateParent(doc);
      try { state.refuseNewLegacy(null, doc); } catch (error) { errors.push(error.message); }
      return { mode: 'dry-run', valid: !errors.length, errors, document: doc };
    }
    state.refuseNewLegacy(null, doc);
    if (args.setup) return setupParent(doc, context, deps);
    const writer = requireWriter(context);
    if (context.store.read('parent', context.binding.parent_issue).doc) throw new ProgrammeError('STATE_EXISTS', 'The parent state document already exists. Only its holder, the appointed controller, changes it.');
    doc.fence = { epoch: 1, holder_prefix: writer.prefix, holder_session: writer.session };
    const result = context.store.write('parent', context.binding.parent_issue, doc, { sha: null, previous: null });
    return writeResult('parent', context.binding.parent_issue, result, writer);
  },

  'update-parent'(args, context) {
    if (!args.patch && args.patchValue === undefined) throw usage('update-parent needs --patch <file>.');
    const writer = requireParentHolder(context, readParent(context));
    const patch = args.patchValue !== undefined ? args.patchValue : readJsonFile(args.patch, 'patch');
    const result = context.store.mutate('parent', context.binding.parent_issue, { writer, change: doc => state.applyPatch('parent', doc, patch) });
    return writeResult('parent', context.binding.parent_issue, result, writer);
  },

  // The queue numbers (programme-number.cjs): --set gives or changes them, --check reads the live task list.
  number(args, context, deps = {}) {
    return new programmeNumber.NumberCommand({ context, now: nowText(deps), holder: doc => requireParentHolder(context, doc), paint: run => painted(paint(context, deps, run)),
      written: (result, writer) => writeResult('parent', context.binding.parent_issue, result, writer) }).run(args, readParent(context));
  },

  // The takeover's steps after its claim (programme-takeover-steps.cjs): listed by anyone, marked by the parent's holder.
  'takeover-steps'(args, context, deps = {}) {
    return new takeoverSteps.TakeoverStepsCommand({ context, now: nowText(deps), holder: doc => requireParentHolder(context, doc), commands: takeoverSteps.commandsOf(context), tell: doc => cacheTakeover(context, doc, deps),
      tidied: () => attentionCache.readMemoryTidy(context.repository, deps),
      written: (result, writer) => writeResult('parent', context.binding.parent_issue, result, writer) }).run(args, readParent(context));
  },

  // One controller takeover of the parent (programme-takeover.cjs); its context is opened there too.
  takeover(args, context, deps = {}) {
    return takeoverRun.takeover(args, context, { attention: doc => showAttention(doc, args, deps), git: deps.toolkitGit, tell: doc => cacheTakeover(context, doc, deps),
      governance: deps.governanceCheck || (deps.transport ? null : takeoverRun.governanceCheck), here: takeoverWork.hereOf(context, deps),
      gateRecords: deps.originUrl && !deps.attentionDir ? [] : attentionCache.readGateSessions(context.repository, deps) });
  },

  // A lane controller's fence on the one task the catalogue delegates to it.
  claim(args, context, deps = {}) {
    const writer = requireWriter(context);
    const parentDoc = readParent(context);
    const attention = showAttention(parentDoc, args, deps);
    const outcome = outcomeFor(parentDoc, args.issue);
    const result = context.store.mutate('child', args.issue, {
      writer, authorise: false, create: () => state.newChild({ repository: context.repository, outcome }),
      change: doc => state.claimLane(doc, writer, outcome, { takeover: Boolean(args.takeover) }),
    });
    return { ...writeResult('child', args.issue, result, writer), attention, ...painted(paintTask(context, deps, args.issue, result, parentDoc)) };
  },

  assign(args, context, deps = {}) {
    const parentDoc = readParent(context);
    const outcome = outcomeFor(parentDoc, args.issue);
    const attention = showAttention(parentDoc, args, deps);
    const current = context.store.read('child', args.issue).doc;
    const writer = requireGateWriter(context, parentDoc, current, outcome);
    const start = { slice: args.slice ?? null, assignment: args.assignment, role: args.role, supersede: Boolean(args.supersede), reason: args.reason || null, now: nowText(deps), forPr: args['for-pr'] ?? null };
    refuseSliceTooEarly(context, start.slice);
    // The gate this start goes on from: none when its slice is new.
    const gate = current ? state.jobsOf(current).views().find(({ name }) => name === state.assignedJob(current, start))?.doc.gate : null;
    // An assignment already issued (a repeated order) is not a new gate start.
    let started = { skipped: null };
    if (gate?.assignment?.id !== args.assignment) {
      const successor = start.supersede && gate?.role === 'G1' && gateStart.SUCCESSOR_STATES.includes(gate.state) && !state.isFinished(outcome, current);
      const replaces = start.supersede && gate?.role === args.role && gateStart.SUCCESSOR_STATES.includes(gate.state);
      started = refuseStart(context, parentDoc, { issue: args.issue, role: args.role, assignment: args.assignment, forPr: start.forPr, successor, replaces, queueSkip: args['queue-skip'] ?? null, queueFull: args['queue-full'] ?? null, queueNoChat: args['queue-no-chat'] ?? null, again: gateStart.assignCommand({ issue: args.issue, role: args.role, assignment: args.assignment, supersede: start.supersede, slice: start.slice }),
        next: doc => state.assignGate(doc || state.newChild({ repository: context.repository, outcome }), start),
        goesFirst: () => isLane(context, writer) || takeoverSteps.underWay({ doc: current, gate, role: args.role, supersede: start.supersede, finished: state.isFinished(outcome, current), journals: () => context.store.listJournals(args.issue) }) }, deps);
    }
    earlyReads.atGateWrite(context, args.issue);
    const files = context.store.listJournals(args.issue);
    let sessionsDropped = [];
    const [heads, launch] = [jobHeads(context), new AssignedStart(context, { args, parentDoc, writer, deps, record: state.recordGateSession })];
    const result = context.store.mutate('child', args.issue, {
      writer, parentDoc, create: () => state.newChild({ repository: context.repository, outcome }),
      change: doc => {
        const next = launch.onto(doc, queueAnswers.noteQueueAnswer(state.assignGate(doc, { ...start, seen: forPrHeads(heads, doc, start) }), args.assignment, started.skipped));
        sessionsDropped = gateSessionDrops(doc, next);
        return next && markJournalsSeen(next, files);
      },
    });
    cacheGateSession(context, args, result.doc, deps);
    cacheOwnerStep(context, parentDoc, args.issue, result, deps);
    return { ...writeResult('child', args.issue, result, writer), ...gateDropsResult(sessionsDropped), ...launch.after(result.doc, gateChats(context, args, deps)), ...started.said, attention, ...painted(paintTask(context, deps, args.issue, result, parentDoc)) };
  },

  reopen(args, context, deps = {}) {
    const parentDoc = readParent(context);
    const writer = requireParentHolder(context, parentDoc);
    // Reopening an accepted gate opens a new assignment of its role, or of the role --role names; sending a
    // return back does not. The agent UAT hold and the ready pull request check read the role the new assignment will have.
    const again = { slice: args.slice ?? null, reason: args.reason, assignment: args.assignment || null, role: args.role || null, now: nowText(deps), forPr: args['for-pr'] ?? null };
    const child = context.store.read('child', args.issue).doc;
    const job = child ? state.reopenedJob(child, again) : MAIN;
    const gate = child ? state.jobsOf(child).view(job).gate : null;
    let started = { skipped: null };
    if (gate?.state === 'RETIRED') {
      started = refuseStart(context, parentDoc, { issue: args.issue, role: args.role || gate.role, assignment: args.assignment, forPr: again.forPr, queueSkip: args['queue-skip'] ?? null, queueFull: args['queue-full'] ?? null, queueNoChat: args['queue-no-chat'] ?? null,
        again: gateStart.reopenCommand({ issue: args.issue, role: args.role || gate.role, assignment: args.assignment, slice: again.slice }),
        next: doc => doc && state.reopenGate(doc, again) }, deps);
    }
    earlyReads.atGateWrite(context, args.issue);
    const files = context.store.listJournals(args.issue);
    let sessionsDropped = [];
    const [heads, launch] = [jobHeads(context), new AssignedStart(context, { args, parentDoc, writer, deps, record: state.recordGateSession })];
    const result = context.store.mutate('child', args.issue, { writer, parentDoc, change: doc => {
      const next = launch.onto(doc, queueAnswers.noteQueueAnswer(state.reopenGate(doc, { ...again, seen: forPrHeads(heads, doc, again) }), args.assignment, started.skipped));
      sessionsDropped = gateSessionDrops(doc, next);
      return markJournalsSeen(next, files);
    } });
    if (args.assignment) cacheGateSession(context, args, result.doc, deps);
    cacheOwnerStep(context, parentDoc, args.issue, result, deps);
    return { ...writeResult('child', args.issue, result, writer), ...gateDropsResult(sessionsDropped), ...launch.after(result.doc, gateChats(context, args, deps)), ...started.said, ...painted(paintTask(context, deps, args.issue, result, parentDoc)) };
  },

  // The controller records a gate's host session after the launch, or its close after archiving it.
  // Same writers as assign: the parent's holder, or the lane holding this child.
  'gate-session'(args, context, deps = {}) {
    const parentDoc = readParent(context);
    const outcome = outcomeFor(parentDoc, args.issue);
    const writer = requireGateWriter(context, parentDoc, context.store.read('child', args.issue).doc, outcome);
    let result;
    try {
      result = context.store.mutate('child', args.issue, { writer, parentDoc, change: doc => state.recordGateSession(doc, {
        assignment: args.assignment, host: args.host || null, session: args['host-session'] || null, closed: Boolean(args.closed), seen: Boolean(args.seen),
        readersReady: require('./programme-readers.cjs').readersReady(context.binding), replace: Boolean(args.replace), reason: args.reason || null, now: nowText(deps), controllerSessions: controllerSessions(parentDoc, writer, deps),
        computer: takeoverWork.launchComputer(context, args.host, deps) }) });
    } catch (error) {
      // A close the task's state can no longer take (#1467 row 73): this computer's own open record of it
      // is closed, so the owed check stops listing it, and the answer says nothing more is needed.
      const own = error?.code === 'STALE_ASSIGNMENT' && args.closed ? closeOwnGateRecord(context, args, deps) : false;
      if (own) throw new ProgrammeError('STALE_ASSIGNMENT', `${error.message} This computer's record of it is closed, so it needs nothing more.`);
      throw error;
    }
    cacheGateSession(context, args, result.doc, deps);
    if (args.closed) settleRecords(context, new Map([[args.issue, result.doc]]), deps);
    const chats = args.closed ? gateChats(context, args, deps).release((result.doc?.private?.gate_sessions || []).filter(entry => entry.assignment === args.assignment && entry.role === 'G1' && entry.closed_at && entry.session).map(entry => attentionCache.gateSessionHash(entry.session)), result.doc)
      : args.host ? gateChats(context, args, deps).reopen(result.doc) : null;
    return { ...writeResult('child', args.issue, result, writer), ...painted(paintTask(context, deps, args.issue, result, parentDoc)), ...(chats ? { gate_chats: chats.said } : {}),
      next_action: args.closed ? `Controller: the next pass resolves its CLOSE_DUE finding${chats?.next || ''}`
        : args.seen ? `Controller: the task reads IN PROGRESS for another ${state.QUIET_HOURS} hours; the next pass resolves its TASK_IDLE`
          : 'Controller: once the gate is finished and its report stored, archive its session and run gate-session --closed' };
  },

  // The controller sets a task's rows once its scope is confirmed (the #1540 plan 5.3): the file holds
  // { items: [{ id, slice, text, waits?, prs? }], plan?: { url, tier } }, and --record names the record
  // comment on the task that sets them. Refused without a SCOPE-CONFIRMED record on the task
  // (SCOPE_UNCONFIRMED), for a record comment that is not a record from an account that can write here,
  // and for rows that are not sound or a change that drops an id or has no newer record (ROWS_REFUSED).
  // The first set notes the digest of the hand-written DONE WHEN list the rows replace; the next pass
  // draws the rows under DONE WHEN and takes that list off the page while it is unchanged. --dry-run
  // checks everything, writes nothing and shows the rows it would write. Row text is screened for
  // personal data and attribution lines as `file` screens a task, since the table is on the public page.
  //
  // --rebuild sets the rows a page shows back on a task whose state has none (a lost or emptied store):
  // the ROWS block of a drawn page, or the table of a frozen page reopened, with the record comment its
  // count line links (programme-freeze.cjs rowsFromPage). The same record checks apply; a block edited
  // by hand is refused. The sweep then works out each row's state from GitHub again.
  rows(args, context, deps = {}) {
    const rebuild = Boolean(args.rebuild);
    const spec = rebuild ? null : args.rowsValue !== undefined ? args.rowsValue : readJsonFile(args.file, 'rows');
    if (!rebuild && (!spec || typeof spec !== 'object' || Array.isArray(spec) || Object.keys(spec).some(key => !['items', 'plan'].includes(key)))) throw usage('The rows file holds { "items": [...], "plan": { "url": ..., "tier": ... } } (plan is optional).');
    if (!rebuild && !/^[1-9][0-9]{0,19}$/.test(String(args.record))) throw usage('--record takes the id of the record comment on the task that sets the rows.');
    const parentDoc = readParent(context);
    const writer = args['dry-run'] ? null : requireParentHolder(context, parentDoc);
    outcomeFor(parentDoc, args.issue);
    const { doc } = context.store.read('child', args.issue);
    if (!doc) throw new ProgrammeError('STATE_MISSING', `#${args.issue} has no state document yet${rebuild ? ': run refresh first, which creates it and leaves the page as it is' : ''}. Nothing was written.`);
    if (rebuild && doc.private?.rows) throw new ProgrammeError('ROWS_REFUSED', `#${args.issue} has its rows set: there is nothing to rebuild. Nothing was written.`);
    const comments = [];
    for (let page = 1; ; page += 1) {
      const response = context.transport.request('GET', `repos/${context.repository}/issues/${args.issue}/comments?per_page=100&page=${page}`);
      if (response.status !== 200 || !Array.isArray(response.json)) throw new ProgrammeError('GH_FAILED', `Reading the comments of #${args.issue} failed (HTTP ${response.status}); nothing was written.`);
      comments.push(...response.json);
      if (response.json.length < 100) break;
      if (page >= 50) throw new ProgrammeError('GH_FAILED', `#${args.issue} has more comments than this reader pages through; nothing was written.`);
    }
    // Only comments from accounts that can write here count, asked for the two records that decide.
    const { firstCounted, writes } = require('./writer-standing.cjs');
    const said = require('./decision-history.cjs').records(args.issue, context.writers.bind(comments), { repo: context.repository, prefix: context.binding.record_prefix });
    if (!firstCounted(said.filter(({ entry }) => entry.tag === 'SCOPE-CONFIRMED').map(({ comment }) => comment))) {
      throw new ProgrammeError('SCOPE_UNCONFIRMED', `#${args.issue} has no SCOPE-CONFIRMED record: rows are set only after the owner confirms the task's scope (decision-trace playbook). Nothing was written.`);
    }
    const page = new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository }).issue(args.issue);
    if (!page || typeof page.body !== 'string') throw new ProgrammeError('GH_FAILED', `#${args.issue} could not be read; nothing was written.`);
    const shown = rebuild ? require('./programme-freeze.cjs').rowsFromPage(page.body, args.issue) : null;
    if (shown?.refused) throw new ProgrammeError('ROWS_REFUSED', `#${args.issue}'s rows cannot be rebuilt from its page: ${shown.refused}. Nothing was written.`);
    const recordId = rebuild ? shown.record : String(args.record);
    const record = said.find(({ comment, entry }) => entry.id === recordId && writes(comment))?.entry;
    if (!record) throw new ProgrammeError('ROWS_REFUSED', `Comment ${recordId} is not a record comment on #${args.issue} (a record ID with the prefix ${context.binding.record_prefix}, from an account that can write here). Nothing was written.`);
    const previous = doc.private?.rows || null;
    // A frozen page is never written while its issue is closed; reopen the task first.
    if (page.state === 'closed' && (require('./programme-freeze.cjs').markOf(page.body) || doc.private?.frozen)) {
      throw new ProgrammeError('ROWS_REFUSED', `#${args.issue} is closed and its page is frozen: reopen the task before setting its rows. Nothing was written.`);
    }
    // The list the first set replaces, read from the page as it is now.
    let taken = previous ? previous.taken : null;
    let replaces = [];
    if (!previous && !rebuild) {
      const done = require('./programme-page-layout.cjs').splitPage(page.body).specs.get('DONE WHEN');
      const list = require('./programme-rows.cjs').doneWhenList(done ? done.text : '');
      taken = list.digest;
      replaces = list.items;
    }
    // A rebuilt set is dated by its record comment, and replaces no hand-written list.
    const setAt = rebuild ? comments.find(comment => String(comment.id) === recordId)?.created_at : nowText(deps);
    const items = rebuild ? shown.items : spec.items;
    const rows = { record: recordId, set_at: rebuild ? new Date(Date.parse(setAt)).toISOString() : setAt, taken, plan: rebuild ? shown.plan : spec.plan ?? null, items };
    const { detectPrText } = require('../../secure-ci-cd/scripts/personal-data-guard.cjs');
    const personal = (Array.isArray(items) ? items : []).flatMap(item => detectPrText(typeof item?.text === 'string' ? item.text : '', true)
      .map(finding => `row ${item.id}: text holds personal data or an attribution line (${finding.rule})`));
    if (personal.length) throw new ProgrammeError('ROWS_REFUSED', `The rows were not set: ${[...new Set(personal)].join('; ')}. Nothing was written.`);
    // Ticked lines of the list the rows replace: rows tick only from facts, so each reads not done until a
    // merged claiming PR or a record line (`Rows #<task>: <ids>`) settles its row. The task stays started.
    const unticks = replaces.filter(text => /^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+\[[xX]\]/.test(text));
    const summary = { rows: Array.isArray(items) ? items.length : 0, replaces, unticks, ...(rebuild ? { rebuilt: true } : {}) };
    if (args['dry-run']) {
      state.setRows(doc, rows);
      return { mode: 'dry-run', issue: args.issue, ...summary, would_write: rows,
        next_action: unticks.length ? `Controller: ${unticks.length} ticked line(s) will read not done once the rows are set: post a record line Rows #${args.issue}: <ids> for the rows they settle, then run this again with --controller --session <id>`
          : 'Controller: run this again with --controller --session <id> to set the rows' };
    }
    const result = context.store.mutate('child', args.issue, { writer, parentDoc, change: current => state.setRows(current, rows) });
    return { ...writeResult('child', args.issue, result, writer), ...summary,
      next_action: rebuild ? 'Controller: run refresh; the sweep works out every row\'s state from GitHub again and draws the same table'
        : 'Controller: run refresh; the page then shows the rows under DONE WHEN, ticked from GitHub facts, and the list they replace leaves it while it is unchanged' };
  },

  interrupt(args, context, deps = {}) {
    const parentDoc = readParent(context);
    const outcome = outcomeFor(parentDoc, args.issue);
    const writer = requireGateWriter(context, parentDoc, context.store.read('child', args.issue).doc, outcome);
    earlyReads.atGateWrite(context, args.issue);
    const files = context.store.listJournals(args.issue);
    const result = context.store.mutate('child', args.issue, { writer, parentDoc,
      change: doc => markJournalsSeen(state.interruptGate(doc, { reason: args.reason, slice: args.slice ?? null }), files) });
    cacheOwnerStep(context, parentDoc, args.issue, result, deps);
    return { ...writeResult('child', args.issue, result, writer), ...painted(paintTask(context, deps, args.issue, result, parentDoc)) };
  },

  update(args, context, deps = {}) {
    if (!args.issue || (!args.patch && args.patchValue === undefined)) throw usage('update needs --issue <n> and --patch <file>.');
    const parentDoc = readParent(context);
    const writer = requireParentHolder(context, parentDoc);
    const patch = args.patchValue !== undefined ? args.patchValue : readJsonFile(args.patch, 'patch');
    let note = patch?.private?.agent_uat?.state === 'STARTED' ? refuseWaitingLaunch(Number(args.issue), deps) : null;
    const attention = TERMINAL.includes(patch?.lifecycle) ? showAttention(parentDoc, args, deps) : null;
    // The blockers the patch adds are checked against the pages they name; the rows it holds are counted open from now.
    const blockers = Array.isArray(patch?.blockers) ? new (require('./programme-blocker-write.cjs').BlockerWrite)({ ProgrammeError, binding: context.binding, repository: context.repository,
      request: (...call) => context.transport.request(...call) }) : null;
    const previous = blockers ? context.store.read('child', args.issue).doc?.blockers : [];
    const page = blockers?.check({ issue: Number(args.issue), previous, next: patch.blockers });
    note = [note, blockers?.constructor.note(previous, patch.blockers)].filter(Boolean).join(' ') || null;
    const result = context.store.mutate('child', args.issue, { writer, parentDoc, change: doc => {
      const next = state.applyPatch('child', doc, patch, { writer, parentDoc });
      return blockers ? state.noteOpenRows(next, page) : next;
    } });
    cacheOwnerStep(context, parentDoc, args.issue, result, deps);
    return { ...writeResult('child', args.issue, result, writer), ...(attention ? { attention } : {}), ...(note ? { note } : {}), ...painted(paintTask(context, deps, args.issue, result, parentDoc)) };
  },

  return(args, context, deps = {}) {
    const parentDoc = readParent(context);
    const writer = requireParentHolder(context, parentDoc);
    const attention = args.consume ? showAttention(parentDoc, args, deps) : null;
    let change;
    const heads = jobHeads(context);
    if (args.record) {
      const atHead = args['at-head'] || null;
      change = doc => state.recordReturn(doc, { returnId: args.record, assignment: args.assignment, atHead, seen: atHead && state.jobsOf(doc).named ? heads.seen(doc, atHead) : [] });
    } else {
      const stored = context.store.read('child', args.issue).doc;
      // The return is judged inside the job that holds it, by that job's own gate, review and pull requests. The pull
      // request its head was made on is read live first where no pass has seen that head, with several jobs also whose
      // pull request every other unseen returned head is.
      const holder = state.jobsOf(stored).ofReturn(args.consume);
      const judges = args.verdict === 'ACCEPT' || (args.verdict === 'REOPEN' && holder !== null && state.jobsOf(stored).view(holder).gate.role === 'G2');
      const atHead = holder === null ? null : state.jobsOf(stored).view(holder).gate.returns.find(entry => entry.return_id === args.consume).at_head;
      const seen = !judges || holder === null ? [] : state.jobsOf(stored).named ? heads.seen(stored, atHead) : heads.at(stored, atHead);
      const task = withHeads(stored, seen);
      const child = holder === null ? task : state.jobsOf(task).judged(holder);
      // An unknown return reads nothing (consumeReturn refuses it). A REOPEN whose PR is ambiguous still
      // sends the gate back; it only records no verdict.
      const known = holder !== null;
      const sliced = known && state.jobsOf(task).named ? holder : null;
      const built = known && args.verdict === 'ACCEPT' && child.gate.role === 'G1' ? liveHead(context, child, args.consume, { slice: sliced, heads }) : null;
      const head = built ? built.head : undefined;
      const g2 = () => {
        try { return g2Review(context, child, args.consume, { task, slice: sliced, heads }); } catch (error) { if (error.code === 'PR_AMBIGUOUS' && args.verdict === 'REOPEN') return null; throw error; }
      };
      const review = known && child.gate.role === 'G2' && ['ACCEPT', 'REOPEN'].includes(args.verdict) ? g2()
        : head && !child.review.verdicts.some(item => item.verdict === 'PASSED' && item.head === head) ? g1Carry(context, built.number, head) : undefined;
      const now = nowText(deps);
      change = doc => {
        // The PR reads above ran only for a return the first read held. One recorded since then would be
        // judged without them (a G1 ACCEPT by the stored head, not the live one), so it is consumed again.
        if (!known && state.jobsOf(doc).ofReturn(args.consume) !== null) {
          throw new ProgrammeError('STATE_CONFLICT', `Return ${args.consume} was recorded on #${args.issue} while this consume ran. Nothing was written. Consume it again.`);
        }
        return state.consumeReturn(doc, { seen, returnId: args.consume, verdict: args.verdict, writer, parentDoc, liveHead: head, review, reason: args.reason ?? null, now });
      };
    }
    const result = context.store.mutate('child', args.issue, { writer, parentDoc, change });
    cacheOwnerStep(context, parentDoc, args.issue, result, deps);
    if (args.record && result.outcome !== 'NOOP') settleRecords(context, new Map([[args.issue, result.doc]]), deps, { issue: args.issue, assignment: args.assignment, id: args.record, at_head: args['at-head'] || null });
    return { ...writeResult('child', args.issue, result, writer), ...(attention ? { attention } : {}), ...painted(paintTask(context, deps, args.issue, result, parentDoc)) };
  },

  // An executor binds its own session to the controller's current assignment and opens its journal.
  bind(args, context, deps) {
    refuseSetupSession(args.session);
    const hash = checkpoint.sessionHash(args.session);
    const child = context.store.read('child', args.issue).doc;
    if (!child) throw new ProgrammeError('STATE_MISSING', `#${args.issue} has no state document yet; the controller assigns the gate first.`);
    const jobs = state.jobsOf(child);
    const { gate } = jobs.view(jobs.ofAssignment(args.assignment) ?? MAIN);
    if (gate.assignment?.id !== args.assignment || !['ASSIGNED', 'ACTIVE'].includes(gate.state)) {
      throw new ProgrammeError('STALE_ASSIGNMENT', `Assignment ${args.assignment} is not open on #${args.issue} (current: ${gate.assignment?.id || 'none'}, ${gate.state || 'no gate'}). Report to the controller.`);
    }
    const files = context.store.listJournals(args.issue);
    const elsewhere = files.filter(file => file.assignment === args.assignment && file.session_hash !== hash);
    if (elsewhere.length || (gate.session_id && gate.session_id !== hash)) {
      throw new ProgrammeError('DUPLICATE_SESSION', `Another session is already bound to assignment ${args.assignment}. Nothing was written; report to the controller.`);
    }
    const route = args.model || args.effort ? { model: args.model || null, effort: args.effort || null, read_back: Boolean(args['route-read-back']) } : null;
    const facts = checkpoint.collectFacts(context.repoRoot, deps);
    const name = `${args.assignment}--${hash}.json`;
    const { doc: previous, sha } = context.store.readJournal(args.issue, name);
    const next = previous
      ? checkpoint.nextJournal(previous, { facts, route }).doc
      : checkpoint.newJournal({ repository: context.repository, issue: args.issue, assignment: args.assignment, hash, route, facts });
    const result = next ? context.store.writeJournal(args.issue, name, next, { sha, previous }) : { outcome: 'NOOP', doc: previous };
    checkpoint.writeLocalBinding({ session_hash: hash, repository: context.repository, issue: args.issue, assignment: args.assignment, role: gate.assignment.role,
      repo_root: path.resolve(context.repoRoot), bound_at: (deps.now || (() => new Date().toISOString()))() }, deps);
    return { journal: name, outcome: result.outcome, seq: result.doc?.seq ?? null, acting: { session_hash: hash, issue: args.issue, assignment: args.assignment } };
  },
};

// Commands that never open the repository context: a checkpoint reads only the local binding (and
// writes the journal), and `show --session` reads only local files.
const localCommands = {
  checkpoint(args, deps) {
    const message = args['message-file'] ? fs.readFileSync(args['message-file'], 'utf8') : null;
    const result = checkpoint.runCheckpoint({ sessionId: args.session, message }, deps);
    if (result.outcome === 'UNBOUND') throw new ProgrammeError('NOT_BOUND', 'This session is not bound to an assignment in a repository with the reconciler binding; nothing was written.');
    return result;
  },

  show(args, deps) {
    // A chat is named by its own id, or by the 16 characters this computer keeps of it (a failed record's name holds them).
    const hash = /^[0-9a-f]{16}$/.test(args.session) && checkpoint.readLocalBinding(args.session, deps) ? args.session : checkpoint.sessionHash(args.session);
    const binding = checkpoint.readLocalBinding(hash, deps);
    const errors = checkpoint.readErrors(hash, deps);
    const shown = kept => (args['include-private'] || !kept.repo_root ? kept : { ...kept, repo_root: '(redacted)' });
    return { session_hash: hash, ...(binding ? {} : { note: 'No chat of this name is bound on this computer, so this says nothing of its records.' }), binding: binding && shown(binding),
      errors: { ...errors, pending: errors.pending && shown(errors.pending), earlier: errors.earlier.map(shown) } };
  },
};

function formatReport(report) {
  const lines = [
    `Repository ${report.repository}, parent #${report.parent_issue}; state store ${report.store.repository} ${report.store.branch} ${report.store.path} (parent revision ${report.parent_revision ?? 'none'})`,
    `${report.mode === 'apply' ? 'Apply' : 'Dry run'}: ${report.summary}`,
  ];
  if (report.findings.length) lines.push('', 'Findings', ...report.findings.flatMap(finding => [`- ${finding.code}${state.refText(finding)}: ${finding.detail}`, ...formatBodyDiagnostics(finding.diagnostics)]));
  if (report.close_list.length) lines.push('', 'Ready to close (the controller closes each closable one as completed unless a criterion is still open; the reconciler never closes)', ...report.close_list.map(entry => `- #${entry.issue}: PR #${entry.pr}, head ${entry.head.slice(0, 7)}; ${entry.gate || 'unassigned gate'} ${entry.gate_accepted ? 'acceptance recorded' : 'not accepted'}; UAT: ${entry.uat || 'not recorded'}; review: ${entry.review || 'not recorded'}${entry.accepted ? '' : '; completion not accepted'}${entry.closable ? '; closable' : ''}`));
  if (report.mode === 'apply' && report.results.length) lines.push('', 'Effects', ...report.results.map(entry => `- ${entry.outcome}: ${entry.text}${entry.detail ? ` (${entry.detail})` : ''}`));
  else if (report.effects.length) lines.push('', 'Planned effects', ...report.effects.map((effect, index) => `${index + 1}. ${effect.text}`));
  if (report.recovered.length) lines.push('', 'Recovered from an earlier pass', ...report.recovered.map(entry => `- ${entry.outcome}: ${entry.kind} ${entry.number} intent ${entry.intent_id}`));
  if (report.holds.length) lines.push('', 'Holds', ...report.holds.map(hold => `- ${hold.code} ${hold.target}: ${hold.detail}`));
  if (report.inventory) lines.push('', `Inventory: ${report.inventory.complete ? 'complete' : `INCOMPLETE (${report.inventory.reason})`}; ${Object.entries(report.inventory.counts).map(([name, count]) => `${name} ${count}`).join(', ')}`);
  if (report.reads) lines.push('', `Reads: ${report.reads.rows} child issue(s) read from the parent's list; ${report.reads.reused} task(s) left to their turn, ${report.reads.reread} read on rotation; parent comments ${report.reads.bookmark === 'used' ? 'read from the bookmark' : report.reads.bookmark === 'full' ? 'read in full' : 'not read'}`);
  if (report.closing && !report.closing.complete) lines.push('', `Closing scan: INCOMPLETE; ${report.closing.incomplete.length} item(s) remain unread for the next pass. ${report.closing.errors.join(' ')}`.trim());
  if (report.attention) lines.push('', `${report.attention} (${require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('attention')} lists them)`);
  if (report.state_branch?.events.length) lines.push('', `State branch ${report.state_branch.branch}`, ...report.state_branch.events.map(event => `- ${event.code}: ${event.text}`));
  if (report.handover) lines.push('', `Parent handover file: ${report.handover.outcome}${report.handover.reason ? ` (${report.handover.reason})` : ''}`);
  if (report.mode === 'apply') lines.push('', `Writes: ${report.writes.state} state${report.handover?.outcome === 'WRITTEN' ? ' and the parent handover file' : ''}, ${report.writes.github} GitHub`);
  if (report.metrics) lines.push(report.metrics);
  lines.push('', `Next action: ${report.next_action}`);
  return `${lines.join('\n')}\n`;
}

// A session a Toolkit launcher started (a gate or a pinned helper) is an executor, whatever flags it
// passes: it never writes programme state.
const EXECUTOR_MARKERS = Object.freeze(['TOOLKIT_GATE_ROLE', 'TOOLKIT_NATIVE_HELPER_BINDING']);

// `trace <n>`: the decision records on issue n (and, separately, on the parent), listed by topic with
// the latest per topic live. Read-only; it runs the decision history against the checkout's origin.
// The page bodies carry only one link to the newest record, so this is how agents read decisions.
const TRACE_USAGE = 'Usage: programme.cjs trace <issue> [--full] [--edits] [--json] [--max <n>] [--repo-root <dir>]';
function traceArgs(rest) {
  const [issue, ...options] = rest;
  if (!/^\d+$/.test(String(issue || '')) || Number(issue) < 1) throw usage(TRACE_USAGE);
  const passed = [];
  let repoRoot = null;
  for (let index = 0; index < options.length; index += 1) {
    const flag = options[index];
    if (['--full', '--edits', '--json'].includes(flag)) passed.push(flag);
    else if (flag === '--max' || flag === '--repo-root') {
      const value = options[index + 1];
      if (value === undefined || value.startsWith('--') || !value.trim()) throw usage(`${flag} needs a value. ${TRACE_USAGE}`);
      if (flag === '--max') passed.push('--max', value); else repoRoot = value;
      index += 1;
    } else throw usage(`Unknown option: ${flag}. ${TRACE_USAGE}`);
  }
  return { issue: Number(issue), passed, repoRoot };
}

function traceCommand(rest, deps, out) {
  const { issue, passed, repoRoot } = traceArgs(rest);
  const originUrl = deps.originUrl || runGit(state.resolveExecutable('git'), repoRoot || deps.repoRoot || process.cwd(), ['remote', 'get-url', 'origin']);
  const origin = state.originSlug(originUrl);
  if (!origin) throw new ProgrammeError('REPO_IDENTITY_MISMATCH', 'The origin remote must name a github.com repository.');
  const history = deps.decisionHistory || require('./decision-history.cjs');
  return require('./programme-status.cjs').traced(history.main(['--repo', origin, '--child', String(issue), ...passed], out, { gh: deps.gh }),
    { issue, out, json: passed.includes('--json'), read: () => readParent(openContext({ command: 'trace', 'repo-root': repoRoot }, deps)).attention });
}

function main(argv = process.argv.slice(2), deps = {}) {
  const out = deps.stdout || process.stdout;
  if (argv[0] === 'trace') return traceCommand(argv.slice(1), deps, out);
  // The task's handover file is evidence, not programme state, so executor sessions may write it too.
  if (argv[0] === 'handover') return require('./programme-handover.cjs').command(argv.slice(1), deps, out, openContext);
  const args = parseArgs(argv);
  if (args.command === 'closing-comment') {
    const repoRoot=args['repo-root'] || deps.repoRoot || process.cwd();
    const originUrl=deps.originUrl || runGit(state.resolveExecutable('git'),repoRoot,['remote','get-url','origin']);
    const origin=state.originSlug(originUrl);
    if (!origin) throw new ProgrammeError('REPO_IDENTITY_MISMATCH','The origin remote must name a github.com repository.');
    const transport=deps.transport || new state.GitHubTransport({ghPath:state.resolveExecutable('gh')});
    const repository=state.bindRepository({transport,originUrl,binding:{repository:origin}});
    const auth=transport.request('GET','user');
    if (auth.status!==200 || !auth.json?.login) throw new ProgrammeError('GH_AUTH','Sign in with gh before posting a closing story.');
    const owner=new (require('./closing-comments.cjs').ClosingComments)({transport,repository,screenSecrets:state.screenSecrets});
    const result=owner.story({kind:args.pr ? 'pr':'issue',number:Number(args.pr || args.issue),body:fs.readFileSync(args['body-file'],'utf8'),dryRun:Boolean(args['dry-run']),force:Boolean(args['force-another'])});
    out.write(`${JSON.stringify(result,null,2)}\n`);
    return 0;
  }
  const environment = deps.environment || process.env;
  const marker = EXECUTOR_MARKERS.find(name => typeof environment[name] === 'string' && environment[name] !== '');
  if (marker && (isWrite(args) || (args.command === 'run-order' && !args['dry-run']))) {
    throw usage(`This session was started by a Toolkit launcher (${marker}), so it is an executor: it never writes programme state, even with --controller. Run reconcile (a dry run) or show and report to the controller.`);
  }
  if ((args.command === 'reconcile' && args.apply) || args.command === 'refresh') return runPasses(args, deps, out);
  if (args.command === 'attention') return attentionCommand(args, deps, out);
  return finish(args, deps, out);
}

// attention, with --refresh first running the refresh pass (its report is not printed). It never says
// "clear" from a read that failed: a GitHub that could not be read is "unknown".
function attentionCommand(args, deps, out) {
  let refreshed = null;
  try {
    if (args.refresh) {
      const sink = { text: '', write(chunk) { this.text += chunk; return true; } };
      const passArgs = { command: 'refresh', json: true, ...(args['repo-root'] ? { 'repo-root': args['repo-root'] } : {}), ...(args['deadline-ms'] ? { 'deadline-ms': args['deadline-ms'] } : {}) };
      runPasses(passArgs, deps, sink);
      // The last pass's holds are the ones still standing; they are printed and the exit code is 1, as
      // plain refresh does.
      const reports = sink.text.split(/\n(?=\{)/).map(text => { try { return JSON.parse(text); } catch { return null; } }).filter(Boolean);
      const last = reports.at(-1) || null;
      refreshed = last?.outcome === 'QUEUED' ? { outcome: 'QUEUED', reason: last.reason, holds: [] }
        : { outcome: 'DONE', inventory_complete: last?.inventory?.complete ?? null, holds: last?.holds || [] };
    }
    const code = finish({ ...args, refreshed }, deps, out);
    return refreshed?.holds?.length ? 1 : code;
  } catch (error) {
    const reason = error.code === 'GH_AUTH' ? 'gh not signed in' : `${error.code || 'FAIL'}: ${error.message}`;
    out.write(args.json ? `${JSON.stringify({ line: `Attention: unknown (${error.code === 'GH_AUTH' ? 'gh not signed in' : error.code || 'FAIL'})`, reason }, null, 2)}\n`
      : `Attention: unknown (${reason})\n`);
    return 1;
  }
}

function formatInventory(result) {
  const lines = [`Inventory of ${result.repository} (registered parents ${result.parents.map(number => `#${number}`).join(', ')}): ${result.complete ? 'complete' : `INCOMPLETE (${result.reason})`}`,
    state.INVENTORY_CLASSES.map(name => `${name} ${result.counts[name]}`).join(', ')];
  for (const name of ['NEEDS_PLACEMENT', 'OUTSIDE']) {
    const entries = result.issues.filter(entry => entry.class === name);
    if (entries.length) lines.push('', name, ...entries.map(entry => `- #${entry.number}${entry.reason ? `: ${entry.reason}` : ''}`));
  }
  if (result.findings.length) lines.push('', 'Findings (recorded by the next refresh)', ...result.findings.map(finding => `- ${finding.code}${finding.issue ? ` #${finding.issue}` : ''}`));
  return `${lines.join('\n')}\n`;
}

// The holder orders queued in the private store, each run by run-order's own rules as the holder the
// order names. The writer is left unset afterwards: the refresh sets its own.
function runQueuedOrders(context, deps) {
  context.ordersRan = true;
  const environment = deps.environment || process.env;
  const runId = /^[0-9]{1,20}$/.test(environment.GITHUB_RUN_ID || '') ? environment.GITHUB_RUN_ID : null;
  const store = typeof context.store.private === 'object' ? context.store.private : context.store;
  const queue = new OrderQueue({ store, session: `cloud-sweep-${runId || 'run'}`, runId, now: () => nowText(deps),
    runOrder: ({ orderValue, session, dryRun }) => {
      try { return commands['run-order']({ command: 'run-order', orderValue, session, ...(dryRun ? { 'dry-run': true } : {}) }, context, deps); }
      finally { context.writer = null; }
    } });
  return queue.run();
}

// reconcile --apply and refresh hold the repository's pass lock. The owner runs one more refresh pass
// for each change that came in while it ran, then lets go.
function runPasses(args, deps, out) {
  const pass = new state.RefreshBudget({ nowMs: deps.passClock || Date.now, budgetMs: deps.refreshBudgetMs ?? passBudgetMs(args) });
  const beat = { fn: () => {} };
  const notes = new SweepNotes({ clock: pass.nowMs });
  // A refresh is a sweep: its requests are serial and budgeted, and it holds the shared lease.
  const cloudEnvironment = deps.environment || process.env;
  const cloudRun = cloudEnvironment.GITHUB_ACTIONS === 'true' && cloudEnvironment.TOOLKIT_PROGRAMME_CLOUD_SWEEP === '1';
  const requests = args.command === 'refresh' ? new SweepRequests({ transport: deps.transport || (cloudRun ? cloudTransport(cloudEnvironment) : new state.GitHubTransport({ ghPath: state.resolveExecutable('gh') })), nowMs: pass.nowMs,
    cap: deps.requestCap || sweepRequestCap(args, cloudEnvironment) }) : null;
  if (requests) {
    requests.reading = false; requests.timeLeft = () => pass.left() > state.PAGE_RESERVE_MS + state.END_RESERVE_MS;
    // The limit that binds names the stop: the pass's own cap, or GitHub's hourly allowance.
    requests.onLimit = (reason = 'request cap') => { if (!pass.stopped) { pass.stopped = pass.snapshot('time_limit'); pass.stopReason = reason; } };
    // The last requests settle intents and release the lease: no more page work this process.
    requests.onExhausted = () => { requests.onLimit(requests.bound()); pass.deadline = pass.nowMs(); };
  }
  const passDeps = { ...deps, ...(requests ? { transport: requests } : {}), heartbeat: () => beat.fn(), sweepNotes: notes };
  const context = openContext(args, passDeps);
  context.pass = pass;
  context.requests = requests;
  // Tests pass a pause that does not sleep; the lease waits for real otherwise.
  context.pause = deps.pause;
  context.leasePause = typeof deps.leasePause === 'function' ? deps.leasePause : null;
  const environment = deps.environment || process.env;
  const host = environment.GITHUB_ACTIONS === 'true' && environment.TOOLKIT_PROGRAMME_CLOUD_SWEEP === '1' ? 'cloud' : 'computer';
  const file = deps.lockFile !== undefined ? deps.lockFile : (deps.originUrl ? null : defaultLockFile(context.binding.repository));
  let lock = takeLock(file, deps);
  if (!lock && args.command !== 'refresh') {
    throw new ProgrammeError('PASS_RUNNING', `Another reconcile or refresh pass for ${context.binding.repository} is running on this computer (lock ${file}). Nothing changed; run again when it ends. A lock left by a pass that was killed is taken over once its process has ended, after a restart that this computer can tell from the boot id (Linux) or a lower uptime than the lock recorded (on Windows, a shutdown with Fast Startup is not a restart), or after 6 hours.`);
  }
  if (!lock) {
    setAgain(file);
    lock = takeLock(file, deps);
    if (!lock) {
      const minutes = lockMinutes(file, deps.nowMs);
      const reason = `another pass for ${context.binding.repository} is running on this computer${minutes === null ? '' : ` (started ${minutes} min ago)`}, lock ${file}; it runs once more when it ends, so this change reaches the pages then (if that pass fails or a long burst reaches the limit, the next refresh or the hourly sweep does)`;
      out.write(args.json ? `${JSON.stringify({ outcome: 'QUEUED', reason }, null, 2)}\n` : `Refresh queued: ${reason}.\n`);
      return 0;
    }
  }
  let code = 0;
  let passes = 0;
  while (lock) {
    const held = lock;
    let progress;
    // Whether this run's note may record a stop: reconcile --apply from its start, a refresh only
    // once it holds the lease (a pass that defers did no work and leaves no note).
    let noteActive = false;
    beat.fn = () => {
      // The lease release is guarded by its own compare-and-swap on the holder, so it still goes out
      // after this computer's lock was lost: that is how such a stop is recorded.
      if (context.releasing) return;
      if (!held.owns()) throw new ProgrammeError('PASS_LOCK_LOST', `Another pass took over the lock for ${context.binding.repository} while this one ran, so this pass stopped before its next GitHub request. The next refresh or the hourly sweep finishes the work.`);
      held.beat();
      const lease = context.lease;
      if (!lease) return;
      lease.check();
      // A long scheduled pass keeps its lease; the renewal is saving work, not reading.
      if (lease.dueForRenewal()) {
        const reading = requests.reading;
        requests.reading = false;
        try { lease.renew(); } finally { requests.reading = reading; }
      }
    };
    try {
      progress = new PassProgress(file, held, state.validatePassDiagnostics);
      pass.progress = progress;
      if (!requests) { noteActive = true; progress.write(pass.snapshot()); }
      do {
        // A pass that lost its lock before its first request must not clear a flag left for the new owner.
        beat.fn();
        clearAgain(file);
        const passArgs = passes === 0 ? args : { command: 'refresh', json: args.json, 'repo-root': args['repo-root'] };
        // Later passes reuse the same store, which remembers its own writes through GitHub's read lag.
        if (passes > 0 && !args.json) out.write('\nA change came in during that pass, so the pages are refreshed once more.\n');
        const measure = Boolean(file && passArgs.command === 'refresh');
        if (passes) notes.begin();
        notes.file = file;
        notes.lock = held;
        context.sweepNotes = pass.metrics = measure ? notes : null;
        // The read copy belongs to the lock's owner, like the notes beside it.
        context.readCache = measure ? new ReadCache({ file, lock: held, repository: context.binding.repository, parent: context.binding.parent_issue }) : null;
        // A computer refresh leaves the lease to a cloud sweep that is queued or at work, so the
        // cloud's full-budget pass completes instead of losing the lease to back-to-back computer
        // passes; that pass reads this computer's change too.
        if (requests && host === 'computer') {
          const cloud = cloudSweepAtWork(context);
          if (cloud.run) {
            out.write(args.json ? `${JSON.stringify({ outcome: 'QUEUED', reason: 'the cloud sweep picks this up', cloud_run: cloud.run }, null, 2)}\n`
              : `The cloud sweep picks this up: run ${cloud.run.id} is ${cloud.run.status}, so this refresh leaves the sweep lease to it and wrote nothing.\n`);
            passes += 1;
            break;
          }
          if (cloud.unread) (deps.stderr || process.stderr).write(`Cloud sweep check: the Actions read failed (${cloud.unread}), so this refresh runs as usual.\n`);
        }
        if (requests) {
          const taken = takeLease(context, host, pass, progress);
          if (!taken) {
            const busy = context.busyLease || null;
            out.write(args.json ? `${JSON.stringify({ outcome: 'QUEUED', reason: 'another sweep is running', ...(busy ? { holder: busy } : {}) }, null, 2)}\n` : `${busySweepText(busy)}\n`);
            passes += 1;
            break;
          }
          if (!noteActive) { noteActive = true; progress.write(pass.snapshot()); }
        }
        let failed = null;
        let paused = false;
        try { code = Math.max(code, finish(passArgs, deps, out, context)); }
        catch (error) {
          // GitHub's hourly count for the App was already at the safety margin: this pass saved nothing
          // and the next run picks up where the last one stopped. That is a pause, not a failure.
          if (requests && error.code === 'PASS_STOPPED' && error.reason === 'GitHub rate limit' && !context.sweepOutcome) {
            paused = true;
            context.sweepOutcome = { changedSince: null, complete: false, reason: 'GitHub rate limit', read: 0, left: null };
          } else { failed = error; throw error; }
        }
        finally {
          if (measure) notes.saveMetrics();
          // An error stop goes to the local note when this computer's lock still owns it; otherwise
          // (the cloud, or a lock another process took) the lease release carries it.
          if (requests) releaseLease(context, pass, { error: failed, noteHolds: Boolean(file) && host === 'computer' && held.owns(), stderr: deps.stderr || process.stderr });
        }
        if (paused) {
          out.write(args.json ? `${JSON.stringify({ outcome: 'PAUSED', reason: 'GitHub rate limit' }, null, 2)}\n` : 'Paused: GitHub\'s hourly limit is at the safety margin, so this pass read nothing; the next run picks up where the last one stopped.\n');
          passes += 1;
          progress.finish();
          break;
        }
        passes += 1;
        progress.finish();
      } while (flagged(file) && passes < MAX_PASSES && !pass.stop(0) && pass.left() >= state.AGAIN_RESERVE_MS);
    } catch (error) {
      if (noteActive && held.owns()) progress?.write(pass.snapshot());
      throw error;
    } finally {
      lock.release();
    }
    // A change can be flagged between the last check and the release: take the lock back for it.
    lock = flagged(file) && passes < MAX_PASSES && !pass.stop(0) && pass.left() >= state.AGAIN_RESERVE_MS ? takeLock(file, deps) : null;
  }
  return code;
}

// The request cap of a refresh: by its host (the cloud sweep on GitHub, else a computer) and mode.
function sweepRequestCap(args, environment) {
  const cloud = environment.GITHUB_ACTIONS === 'true' && environment.TOOLKIT_PROGRAMME_CLOUD_SWEEP === '1';
  return passCap({ host: cloud ? 'cloud' : 'computer', scheduled: args.command === 'refresh' && args.scheduled === true });
}

// The scheduled sweep has the scheduled budget, or less when its caller has less time left (never
// under the after-write budget); anything else runs on the after-write budget.
function passBudgetMs(args) {
  const { scheduled, 'after-write': afterWrite } = state.PASS_BUDGETS;
  if (args.command !== 'refresh' || !args.scheduled) return afterWrite.budgetMs;
  return Math.max(afterWrite.budgetMs, Math.min(scheduled.budgetMs, args['budget-ms'] ?? scheduled.budgetMs));
}

// The line a refresh prints when another live sweep holds the lease: which host runs it, since when,
// and when its lease ends at the latest, so the caller knows it is not stuck and when to try again.
function busySweepText(busy) {
  const where = busy ? ` on ${busy.host === 'cloud' ? 'the cloud runner' : 'a computer'}${busy.started_at ? `, started ${busy.started_at}` : ''}, lease until ${busy.expires_at}` : '';
  return `Another sweep is running${where}, so this one wrote nothing. That sweep or the next one brings the board up to date; run refresh again after the lease ends if the board still looks out of date.`;
}

// The cloud Programme Sweep run that is queued, or running its refresh job, in the governed
// repository: { run: { id, status } }, else { run: null }, with `unread` naming the HTTP status (or
// "no reply") when GitHub could not say; the caller then runs as usual. No sweep workflow here (404)
// is no run. A run still in progress past its refresh job is only its follow-up waiting, so its jobs
// are read (a second request, only then) and it holds nothing back.
const SWEEP_WORKFLOW = 'toolkit-programme-sweep.yml';
const SWEEP_JOB = 'Refresh the programme';
const RUN_WAITING = new Set(['queued', 'waiting', 'pending', 'requested']);
function cloudSweepAtWork(context) {
  const repository = context.binding.repository;
  const read = route => {
    try { return context.requests.request('GET', route); } catch (error) { if (state.STOPS_PASS.has(error.code)) throw error; return null; }
  };
  const unread = response => ({ run: null, unread: response?.status ? `HTTP ${response.status}` : 'no reply' });
  const runs = read(`repos/${repository}/actions/workflows/${SWEEP_WORKFLOW}/runs?per_page=10&exclude_pull_requests=true`);
  if (runs?.status === 404) return { run: null };
  if (runs?.status !== 200 || !Array.isArray(runs.json?.workflow_runs)) return unread(runs);
  for (const run of runs.json.workflow_runs) {
    if (!Number.isSafeInteger(run?.id)) continue;
    if (RUN_WAITING.has(run.status)) return { run: { id: run.id, status: run.status } };
    if (run.status !== 'in_progress') continue;
    const jobs = read(`repos/${repository}/actions/runs/${run.id}/jobs?per_page=20`);
    if (jobs?.status !== 200 || !Array.isArray(jobs.json?.jobs)) return unread(jobs);
    if (jobs.json.jobs.some(job => job?.name === SWEEP_JOB && job.status !== 'completed')) return { run: { id: run.id, status: run.status } };
  }
  return { run: null };
}

// Takes the lease for one pass with its request budget. The predecessor's stop the state does
// not hold yet comes from the lease, unless this computer's own note already reports it.
function takeLease(context, host, pass, progress) {
  const requests = context.requests;
  // The first pass keeps the requests that opened the repository and the store, so the whole run stays
  // under the cap; a later pass in the same run starts a fresh budget.
  if (context.leaseTaken) requests.count = 0;
  context.leaseTaken = true; context.writers = state.writersThrough(context.transport, context.repository);
  requests.reading = false; requests.reason = null; requests.limited = false; requests.exhausted = false; requests.serverStart = null; requests.grace = 0; requests.extra = 0; requests.pages = 0;
  context.store.graphqlRefused = false;
  const store = typeof context.store.private === 'object' ? context.store.private : context.store;
  const lease = new SweepLease({ store, repository: context.binding.repository, host, nowMs: pass.nowMs, endsBy: pass.endsBy, ...(context.leasePause ? { pause: context.leasePause } : {}) });
  context.busyLease = null;
  if (!lease.acquire(pass.started_at)) { context.busyLease = lease.busy; return false; }
  context.lease = lease;
  context.sweepOutcome = null;
  const stop = lease.unreported();
  if (stop && (!progress.interrupted || progress.interrupted.started_at === stop.started_at)) {
    if (!progress.interrupted) progress.interrupted = stop;
    progress.onReported = () => { lease.reportedStop = true; };
  }
  requests.reading = true;
  return true;
}

// Fixed reasons for a pass that ended with an error, by its code.
function errorReason(error) {
  if (error.code === 'PASS_LOCK_LOST') return 'another pass took over';
  return /^GH_/.test(error.code || '') ? 'a GitHub request failed' : 'an error';
}

// Releases the lease with what this pass leaves for the next one: an error stop that no local note
// holds is written here, so the next pass on either host reports it. A failed release only means
// the lease expires on its own, by the pass's kill time.
function releaseLease(context, pass, { error = null, noteHolds = false, stderr = process.stderr } = {}) {
  const lease = context.lease;
  context.lease = null;
  if (!lease) return;
  context.requests.reading = false;
  const outcome = context.sweepOutcome || {};
  context.releasing = true;
  try {
    const errorStop = error && !noteHolds ? pass.snapshot('interrupted') : null;
    lease.release({ changedSince: error ? null : outcome.changedSince || null, completeAt: outcome.completeAt || null, complete: !error && Boolean(outcome.complete && outcome.completeAt),
      stop: errorStop || (outcome.noWrite && pass.stopped ? { ...pass.stopped, cause: 'time_limit' } : null), reason: error ? errorReason(error) : outcome.reason || null,
      busy: outcome.reason === 'state branch busy', graphqlRefused: Boolean(context.store.graphqlRefused || context.store.private?.graphqlRefused),
      read: outcome.read || 0, left: outcome.left ?? null, history: !error });
  } catch (releaseError) {
    // The pass's own error is the one reported; a release that fails after it leaves the lease to expire.
    if (!error && (!releaseError.code || ['STALE_WRITER', 'PASS_LOCK_LOST'].includes(releaseError.code))) throw releaseError;
    lease.unreleased = lease.unreleased || { expires_at: null, failed: true };
  } finally { context.releasing = false; }
  // A release that never landed keeps the next sweep waiting until the lease runs out: say so, in a
  // fixed line, so the run that ends here is not taken for a clean one.
  if (lease.unreleased) stderr.write(`Sweep lease: ${lease.unreleased.failed ? 'a GitHub request of the release failed' :`the release did not land after ${RELEASE_TRIES} tries`}, so the lease ends on its own at ${lease.unreleased.expires_at || 'its expiry'}; the next sweep waits for it and reports this pass as stopped.\n`);
}

// One command, and with it what follows its save: the task's pages and its handover file.
const runCommand = (args, context, deps) => SaveTail.run(args, { context, deps, now: () => nowText(deps), command: () => commands[args.command](args, context, deps) });

function finish(args, deps, out, opened = null) {
  let result;
  const local = args.command === 'checkpoint' || (args.command === 'show' && args.session && !args.parent && args.issue === undefined);
  if (local) result = localCommands[args.command](args, deps);
  else {
    const context = opened || (args.command === 'takeover' ? takeoverRun.openTakeover(args, deps, openContext) : openContext(args, deps));
    result = runCommand(args, context, deps);
    // A restore, rebuild or recompute of the public state branch is reported with any command.
    const events = typeof context.store?.stateBranch === 'function' && !result.state_branch ? context.store.stateBranch().events : [];
    if (events.length) {
      result = { ...result, state_branch: context.store.stateBranch() };
      if (!args.json) for (const event of events) (deps.stderr || process.stderr).write(`State branch: ${event.code}: ${event.text}\n`);
    }
  }
  const pass = args.command === 'reconcile' || args.command === 'refresh';
  if (args.command === 'attention') result = { ...result, ...(args.refreshed ? { refreshed: args.refreshed } : {}) };
  if (pass && !args.json) out.write(formatReport(result));
  else if (args.command === 'attention' && !args.json) out.write(formatAttention(result));
  else if (args.command === 'inventory' && !args.json) out.write(formatInventory(result));
  else if (args.command === 'show' && args.queue && !args.json) out.write(programmeNumber.formatQueue(result));
  else if ((args.command === 'takeover-steps' || (args.command === 'number' && args.check)) && !args.json) out.write(`${result.text}\n`);
  else if (args.command === 'status' && !args.json) out.write(require('./programme-status.cjs')[args['turn-end'] ? 'formatTurnEnd' : 'formatStatus'](result));
  else if (args.command === 'takeover' && !args.json) out.write(takeoverRun.formatTakeover(result));
  else out.write(`${JSON.stringify(result, null, 2)}\n`);
  if (pass) return result.holds.length ? 1 : 0;
  if (args.command === 'number' && args.check) return result.problems ? 1 : 0;
  return args.command === 'done-when-rows' && result.outcome === 'PARTIAL' ? 1 : 0;
}

if (require.main === module) {
  try { process.exitCode = main(); }
  catch (error) {
    console.error(`${error.code || 'FAIL'}: ${error.message}`);
    process.exitCode = 2;
  }
}

module.exports = Object.freeze({ queueOf, readyOf, landingLane, ownerDoneWhenBackfill, ownerParentHolder, ownerSettings, cloudLayoutFindings, parseArgs, traceArgs, passBudgetMs, sweepRequestCap, toolkitVersion, takeLock, lockState, defaultLockFile, againFile, LOCK_STALE_MS, LOCK_ABANDONED_MS, MAX_PASSES, openContext, commands, localCommands, formatReport, main, MergedSweepBindingReader });
