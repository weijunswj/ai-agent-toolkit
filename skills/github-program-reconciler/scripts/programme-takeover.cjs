'use strict';

// One controller takeover, as one command: `programme.cjs takeover`. The dry run reads and reports;
// `--apply` posts the takeover record on the parent, checks it, claims the parent with it and reads
// both back. After the parent is created (`init-parent --apply`) this is the only way its epoch moves.
//
// The stop proof has one anchor: the old controller's last own write. It is the newest of
// - a commit in the programme's store path by any account but a bot, except lease, pass history,
//   journal, handover, page copy and controller settings commits and commits a refresh made
//   (REFRESH_MARK). A commit it does not know counts as the controller's, so an older copy fails
//   towards holding;
// - a comment by this account on the parent, except generated ones and other sessions' takeover records;
// - a merge to the default branch by this account.
// It is proven when the record's own GitHub time is at least QUIET_MS after that write and the same
// three reads after the record show nothing newer. The owner's own words that the old controller
// stopped replace the wait, never the second read.
//
// Comments and merges are read for this account only, so it must be the account the old controller's
// state commits and takeover record came from.
//
// A record is only ever marked NOT USED, and "No claim was made" only ever said after a record, when the
// claim cannot have landed: SentClaim knows what this run sent, and `stopped` is the one place that
// decides. What an earlier run sent is never known, so a record this run resumed is marked only when a
// read shows that another claim left its epoch, or after a later claim of this name is confirmed.
//
// A claim is not the end of a takeover: its steps (programme-takeover-steps.cjs) come next, each open until it is marked,
// and no new plan or build starts before the last mark.
//
// What it inherits (the open gate chats and the free lanes) comes from programme-takeover-work.cjs, and
// what only the owner can answer is put as questions (programme-takeover-asks.cjs), so the dry run asks before
// it waits.
//
// The number of requests is fixed however many tasks there are: the state folder is read as one snapshot,
// never one task document at a time.
const fs = require('node:fs');
const path = require('node:path');
const state = require('./programme-state.cjs');
const { storedFile } = require('./programme-reads.cjs');
const { isArchiveComment } = require('./decision-tags.cjs');
const { INDEX_COMMENT_MARKER } = require('./decision-trace-audit.cjs');
const { FACTS } = require('./closing-comments.cjs');
const { ACCOUNT_UNREAD, LANES_UNSAID, OWNER_CODES, takeoverAsks, takeoverCommands, formatAsks } = require('./programme-takeover-asks.cjs');
const takeoverWork = require('./programme-takeover-work.cjs');
const { LandingMarks } = require('./programme-landing-marks.cjs');
const takeoverSteps = require('./programme-takeover-steps.cjs');
const { readersReady } = require('./programme-readers.cjs');
const { WriterStanding, firstCounted, lastCounted, writes } = require('./writer-standing.cjs');
const quotedPath = at => { try { return require('../../../repo/scripts/toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const { ProgrammeError } = state;
const escapeRegExp = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SCHEMA = 'toolkit.takeover.v1';
const QUIET_MS = 10 * 60 * 1000;
const CHECK_TIMEOUT_MS = 5 * 60 * 1000;
const PAGE = 100;
// Pages read back to find a source's last own write, and to find the record numbers in use.
const OWN_PAGES = 3;
const NUMBER_PAGES = 10;
// The last page GitHub serves of any list, however long the list is. It names no next page there, as at a real
// end, so what page 300 holds never shows that every row was read.
const ALL_PAGES = 300;
const CLAIM_TRIES = 8;
const RENUMBER_TRIES = 5;
const TEXT_LIMIT = 300;
const LOG_LIMIT = 20;
// The cloud sweep runs every hour, so a good run older than this says one is missing.
const SWEEP_FRESH_MS = 6 * 60 * 60 * 1000;
const WRITER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/;
const UNUSED = 'NOT USED: ';
// Comments Toolkit writes, as it writes them: a comment that only quotes one of these is a person's.
const GENERATED_COMMENTS = [new RegExp(`^(?:[^\\r\\n]+\\r?\\n---\\r?\\n)?${escapeRegExp(INDEX_COMMENT_MARKER)}\\r?\\n`),
  new RegExp(`\\n\\r?\\n${escapeRegExp(FACTS)}\\s*$`), /^<!-- toolkit-parent-repair:\d+:\d+ -->\r?\n/];
// A commit of the programme's store path that is not the controller's own write.
const REFRESH_COMMIT = new RegExp(`^programme[ -]state: .*${escapeRegExp(state.REFRESH_MARK)}$`);
const STATE_COMMIT = /^programme[ -]state: /;
const OTHER_COMMITS = [/^programme sweep: /, /^programme journal: /, /^programme handover: /, /^programme page copy: /,
  /^programme state: checkpoint$/, /^programme state: \S+ r\d+ sidecar$/, /^programme state: prune \S+ sidecar$/];
// What a public record may not hold, each with no word boundary to hide behind (an underscore is a word
// character). First the hosts' session IDs: a UUID (Claude Code, its desktop app's `local_` form, Codex),
// with any dash or none, and the prefixed IDs of Claude's cloud sessions and Projects.
const SESSION_ID = new RegExp([/[0-9a-f]{8}(?:[-_\u2010-\u2015][0-9a-f]{4}){3}[-_\u2010-\u2015][0-9a-f]{12}/, /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/,
  /[a-z]{2,12}_0\d[a-z0-9]{4,}/, /(?:session|cse)_(?=[a-z]*\d)[a-z0-9]{16,}/].map(shape => shape.source).join('|'), 'i');
// IPv4, IPv6 (and a MAC address), a dotted host name, a one-name local host, localhost, a host with a port.
const ADDRESS = new RegExp([/\d{1,3}(?:\.\d{1,3}){3}/, /::|(?:[0-9a-f]{1,4}:){4,}[0-9a-f]{1,4}/, /[\w-]+\.[\w-]+\.[a-z]{2,}/,
  /[\w-]+\.(?:local|localdomain|lan|home|internal|intranet|corp|private)(?!\w)/, /localhost/,
  /(?<![\w.-])(?!\d{4}-\d{2}-\d{2}T)[\w.-]*[a-z][\w.-]*:\d{2,5}(?!\d)/].map(shape => shape.source).join('|'), 'i');
// A backslash, a slash that starts a path (a drive's too), a home (~ and the variables that name one, as any variable).
const PATH = /\\|(?<![\p{L}\p{N}])\.{0,2}\/|(?<![\p{L}\p{N}])~(?!\d)|\$\{?[a-z_]|%[a-z_][\w()]*%/iu;
const FENCE_LOST = 'EPOCH_MOVED';
// Refusals after the record that mean it can never carry a claim, when none was sent that may have
// landed: the record is marked NOT USED. One with `keep` set only says that something was not read.
const VOIDS_RECORD = new Set(['OLD_WRITER_ACTIVE', FENCE_LOST, 'ACCOUNT_MISMATCH', 'TAKEOVER_UNVERIFIED', 'STORE_UNREACHABLE']);
// Why governance does not let a takeover write here; a dry run still reports and prints the record line.
const GOVERNANCE_CODES = new Set(['GITHUB_GOVERNANCE_OFF', 'GOVERNANCE_STATE_UNAVAILABLE', 'BINDING_DISABLED', 'BINDING_MISSING', 'BINDING_INVALID']);
const STORE_CODES = new Set(['STATE_STORE_UNVERIFIED', 'STORE_NOT_PRIVATE']);
const STORE_HANDOFF = 'This session cannot use the evidence store, so it reads no programme state and claims nothing: run controller takeover in a session that can, such as one on the owner\'s computer, and continue there.';

const usage = message => new ProgrammeError('USAGE', message);
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase() && String(a || '') !== '';
const ms = text => Date.parse(text || '');
// Whether a page of a list is its last. GitHub's Link header says so; a page may hold fewer rows than asked for
// with more to come. Without that header, a page that is not full is the last.
const lastPage = ({ headers, json }) => (headers?.link ? !/;\s*rel="?next"?/i.test(headers.link) : json.length < PAGE);
const iso = value => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');
const short = sha => String(sha || '').slice(0, 7);
const isGenerated = body => isArchiveComment(body) || GENERATED_COMMENTS.some(pattern => pattern.test(String(body || '')));
const isBot = user => user?.type === 'Bot' || /\[bot\]$/.test(user?.login || '');
const firstLine = text => String(text || '').split(/\r?\n/)[0];

// ---- the caller's words ---------------------------------------------------------------------

// What text for a public record holds that it may not, or null.
function privateText(text) {
  if (SESSION_ID.test(text)) return 'a session ID';
  if (text.includes('://') || text.includes('@') || ADDRESS.test(text)) return 'an address or a mention';
  return PATH.test(text) || require('./programme-handover.cjs').DEVICE_PATH.test(text) ? 'a path' : null;
}

// Text that goes into a public record: one line, no secret, path, address, host or session ID.
function recordText(flag, value) {
  const text = String(value).replace(/\s+/g, ' ').trim();
  const refuse = why => new ProgrammeError('RECORD_TEXT_REFUSED', `${flag} goes into a public record, so it may not hold ${why}. Nothing was read or written.`);
  if (!/\p{L}/u.test(text)) throw usage(`${flag} needs words.`);
  if (text.length > TEXT_LIMIT) throw usage(`${flag} is at most ${TEXT_LIMIT} characters.`);
  const errors = [];
  state.screenSecrets(errors, text, flag);
  if (errors.length) throw refuse('text shaped like a secret');
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}<>]/u.test(text)) throw refuse('control or markup characters');
  const held = privateText(text);
  if (held) throw refuse(held);
  return text;
}

// The owner's words on a flag, never the blank Toolkit printed for them.
function ownerWords(flag, text) {
  if (require('../../../repo/scripts/toolkit-own-words.cjs').isBlank(text)) throw usage(`${flag} holds the words Toolkit printed as a blank, not the owner's: put what they said in their place. Nothing was read or written.`);
  return text;
}

// The command's own words, checked before anything is read.
function takeoverInput(args) {
  for (const flag of ['session', 'surface', 'next']) {
    if (typeof args[flag] !== 'string') throw usage('takeover needs --session <the new controller\'s stable writer name>, --surface "<harness and host evidence>" and --next "<next action>".');
  }
  if (!WRITER_NAME.test(args.session) || privateText(args.session)) {
    throw usage('--session takes the new controller\'s stable writer name (3 to 80 letters, digits, dots, hyphens or underscores), not a host session id, host name or address: the record names it.');
  }
  const surface = recordText('--surface', args.surface);
  if (surface.includes(';')) throw usage('--surface may not hold a semicolon: the record separates its parts with them.');
  const ownerStop = args['owner-stop'] === undefined ? null : ownerWords('--owner-stop', recordText('--owner-stop', args['owner-stop'])).replace(/"/g, '\'');
  const ownerAccount = args['owner-account'] === undefined ? null : ownerWords('--owner-account', recordText('--owner-account', args['owner-account'])).replace(/"/g, '\'');
  if (ownerAccount && !ownerStop) throw usage('--owner-account goes with --owner-stop: the owner says that the old controller stopped, and that this account may take over. Nothing was read or written.');
  return { session: args.session, surface, next: recordText('--next', args.next).replace(/(?<![.;])[.;]+$/, ''), ownerStop, ownerAccount, lanes: lanesGiven(args), chat: chatCopy(args['session-copy']), copy: args['session-copy'] ?? null, prefix: args.prefix ?? null };
}

// The owner's answer about lanes: { count, said }, or null when the line names none. The number never goes without their
// words, and neither reaches the record.
function lanesGiven(args) {
  const [count, said] = [args['live-lanes'], args['lanes-said']];
  if (count === undefined && said === undefined) return null;
  if (!/^[1-9]$/.test(String(count)) || typeof said !== 'string' || !said.trim()) throw usage('--live-lanes takes the owner\'s number, 1 to 9, and goes with --lanes-said "<their words>".');
  // A bare number is an answer. A bracket is what is left of a printed blank, and marks alone are no words.
  if (/[<>]/.test(said) || !/[\p{L}\p{N}]/u.test(said)) throw usage('--lanes-said takes what the owner said about lanes, with no < or > in it: put their words in place of the blank Toolkit printed. Nothing was read or written.');
  return { count: Number(count), said: ownerWords('--lanes-said', said.trim()) };
}

// The version of the Toolkit copy this chat loaded, read from its folder; null when the chat does not
// know it, so it is never guessed from the copy that runs.
function chatCopy(folder) {
  if (folder === undefined) return null;
  const { SEMVER, VERSION_REL_PATH } = require('../../../repo/scripts/toolkit-version.cjs');
  const json = file => { try { return JSON.parse(fs.readFileSync(path.join(folder, ...file.split('/')), 'utf8')); } catch { return null; } };
  const version = json(VERSION_REL_PATH)?.version;
  const named = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json'].some(file => json(file)?.name === 'ai-agent-toolkit');
  if (!named || !SEMVER.test(version || '')) throw usage('--session-copy takes the folder of the Toolkit copy this chat loaded (the one that holds its skills folder), and this is not one. Leave it out when the chat does not show it. Nothing was read or written.');
  return { version };
}

// ---- the record line ------------------------------------------------------------------------

function recordLine({ id = null, input, toolkit, epoch = null, appointment = false, old }) {
  return `${id ? `${id} ` : ''}TAKEOVER: controller ${input.session} on ${input.surface}; Toolkit main ${toolkit.main}; CONTROLLER.md blob ${toolkit.controller_blob};`
    + `${epoch === null ? '' : ` epoch ${epoch} to ${epoch + 1}${appointment ? ', appointment' : ''};`} ${old}; next: ${input.next}.`;
}

// A record line as this command posts it, or null: { id, controller, from, to, unused }.
function parseRecord(body, prefix) {
  const line = firstLine(body);
  const match = new RegExp(`^(${escapeRegExp(UNUSED)})?(${escapeRegExp(prefix)}\\d+) TAKEOVER: controller (\\S+) on [^;]+; Toolkit main [0-9a-f]{40}; CONTROLLER\\.md blob [0-9a-f]{40}; epoch (\\d+) to (\\d+)(?:, appointment)?; `).exec(line);
  return match ? { unused: Boolean(match[1]), id: match[2], controller: match[3], from: Number(match[4]), to: Number(match[5]) } : null;
}

// The next writer name in a series: `desk-controller-3` gives `desk-controller-4`.
function nextName(name, taken) {
  const [, stem, digits] = /^(.*?)(?:-(\d{1,4}))?$/.exec(name);
  for (let n = digits ? Number(digits) + 1 : 2; ; n += 1) if (!taken.includes(`${stem}-${n}`)) return `${stem}-${n}`;
}

// ---- what a sent claim may have done ----------------------------------------------------------

const takeoversOf = doc => (Array.isArray(doc.private?.takeovers) ? doc.private.takeovers : []);

// Where a parent document stands against one record's claim of epoch N to N + 1 (`fence` is the one
// the record names):
//   held       this claim landed and stands
//   followed   this claim landed, and another takeover followed it
//   unclaimed  the fence is still the one the record names
//   taken      another claim left epoch N, so this one never did
//   unknown    none of these shows
function claimStanding(doc, { fence, writer, recordId }) {
  const takeovers = takeoversOf(doc);
  const now = doc.fence;
  if (takeovers.some(entry => entry?.comment_id === recordId && entry.from_epoch === fence.epoch)) {
    return now.epoch === fence.epoch + 1 && state.isHolder(doc, writer) ? 'held' : 'followed';
  }
  if (now.epoch === fence.epoch && now.holder_session === fence.holder_session && now.holder_prefix === fence.holder_prefix) return 'unclaimed';
  if (now.epoch === fence.epoch + 1 || takeovers.some(entry => entry?.from_epoch === fence.epoch)) return 'taken';
  return 'unknown';
}

// The claims one run sent, and whether any of them landed or may have. `open` holds each that may have:
// sent, not refused, not read back. Only a read of the parent closes one.
class SentClaim {
  // `resumed`: the record is an earlier run's, which may have sent a claim of its own.
  constructor(resumed) {
    this.resumed = resumed;
    this.landed = null;
    this.open = [];
    this.replaced = new Set();
    this.failures = 0;
    this.why = null;
  }

  // One write over `read` that did not return. `put` is what putVerified recorded about it.
  failed(read, put, error) {
    this.why = error.message;
    if (put.verified) { this.landed = { commit: put.commit }; return; }
    if (put.refused || error.code === 'STATE_CONFLICT') return;
    this.failures += 1;
    if (!put.sent) return;
    this.replaced.add(read.sha);
    this.open.push({ revision: read.doc.revision, commit: put.commit || null, why: error.message });
  }

  // The commit GitHub answered a claim with, when that claim is not read back yet.
  accepted() { return this.open.find(entry => entry.commit)?.commit || null; }

  // The parent was read unclaimed at `revision`. A claim sent over an older one lost to that write and
  // can no longer land; over the same one, the read may be older than the claim. One GitHub accepted
  // is never closed by a read that does not show it.
  unclaimedAt(revision) { this.open = this.open.filter(entry => entry.commit || !(revision > entry.revision)); }

  // Another claim left the epoch this one names.
  beaten() { this.open = this.open.filter(entry => entry.commit); }

  describe() { return this.accepted() ? `GitHub accepted it as commit ${short(this.accepted())}` : `GitHub gave no answer that says whether it landed (${this.open.at(-1).why})`; }
}

// ---- the Toolkit versions -------------------------------------------------------------------

const TOOLKIT_ROOT = path.resolve(__dirname, '..', '..', '..');
const PLAIN_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

// What was read of one GitHub file or variable: { status, json }, where 0 means no answer.
function readOnce(get, path) {
  try {
    const { status, json } = get(path);
    return { status, json };
  } catch (error) {
    if (!error.code) throw error;
    return { status: 0, json: null };
  }
}
// A gh call that ran out of time, as a takeover says it. The shared transport keeps its own words: a hook tells a time-out by them.
const lateWords = text => text.replace(/gh could not run: .*?ETIMEDOUT/g, 'gh ran out of time before an answer came (a busy computer or a slow network)');
// A read that failed, where the words name no next step. One refused for what it asks (401, 404, a 403 that says why) fails again; a 403 may be GitHub's limit.
const FAILED_READ = /^(?:Reading|Listing) .* failed \(|could not be read \(|gh returned no HTTP status|gh ran out of time/;
function saidPlainly(run) {
  try { return run(); } catch (error) {
    const said = lateWords(String(error.message));
    const again = FAILED_READ.test(said) && !/\bagain\b|\bChoose a\b/.test(said) && !/(?:failed|be read) \((?:HTTP )?(?:40[14]\)|403\): (?!.*rate limit))/i.test(said);
    error.message = again ? `${said.replace(/\.$/, '')}. Run the same command again.` : said;
    throw error;
  }
}
const NO_BRANCH = 'not read (no default branch was read)';
const unread = status => (status === 200 ? 'an incomplete answer' : status ? `HTTP ${status}` : 'no answer');
const fileText = answer => (answer.status === 200 && answer.json?.encoding === 'base64' ? Buffer.from(String(answer.json.content), 'base64').toString('utf8') : null);

// What this repository's cloud sweep runs: its copy of the sweep workflow on the default branch, judged as
// the governance check judges it, and the variable that can pin it. { state, text, pin, unread }: `pin` is
// a pin to ask the owner about, `unread` what could not be read. A fact, never a hold.
function sweepOf(get, repository, branch, main) {
  const workflows = require('../../../repo/scripts/toolkit-cloud-workflows.cjs');
  if (same(repository, workflows.TOOLKIT_REPOSITORY)) return { state: 'own', text: 'runs this repository\'s own commit' };
  if (!branch) return { state: 'unread', text: NO_BRANCH, unread: 'the sweep' };
  const { id, file, source: template } = workflows.DEFAULT_CLOUD_WORKFLOWS.find(row => row.id === 'programme-sweep');
  const answer = readOnce(get, `repos/${repository}/contents/${file}?ref=${encodeURIComponent(branch)}`);
  const text = fileText(answer);
  if (text === null && answer.status !== 404) return { state: 'unread', text: `not read (${unread(answer.status)})`, unread: 'the sweep' };
  // The copy that runs holds the same workflow file, so no checkout is needed to judge the repository's
  // one; a copy that does not hold it, or cannot render it, says so.
  let copy;
  try {
    const source = fs.readFileSync(path.join(TOOLKIT_ROOT, ...template.split('/')), 'utf8').replace(/\r\n/g, '\n');
    copy = workflows.copyState(text, workflows.render(id, source, '0'.repeat(40), null));
  } catch (error) {
    if (!error.code && !(error instanceof workflows.InstallError)) throw error;
    return { state: 'unread', text: 'not compared (this copy cannot judge it)', unread: 'the sweep' };
  }
  if (copy.state === 'missing') return { state: 'missing', text: 'none in this repository' };
  if (copy.state === 'unmanaged') return { state: 'unmanaged', text: 'not a Toolkit copy' };
  if (copy.state === 'edited') return { state: 'edited', text: 'a copy edited by hand' };
  if (copy.state === 'outdated') return { state: 'outdated', text: `an outdated copy (Toolkit ${short(copy.toolkit)})` };
  const variable = readOnce(get, `repos/${repository}/actions/variables/TOOLKIT_REF`);
  if (variable.status !== 404 && typeof variable.json?.value !== 'string') return { state: 'current', text: `follows main unless a TOOLKIT_REF variable pins it (not read: ${unread(variable.status)})`, unread: 'the sweep\'s pin' };
  const pin = variable.status === 200 ? String(variable.json?.value ?? '') : '';
  if (pin === '' || pin === 'main') return { state: 'current', text: 'follows main' };
  if (!PLAIN_REF.test(pin)) return { state: 'pinned', text: 'pinned by the TOOLKIT_REF variable at a value that is not a plain ref', pin: 'a value that is not a plain ref' };
  return { state: 'pinned', text: `pinned at ${/^[0-9a-f]{40}$/.test(pin) ? short(pin) : pin} by the TOOLKIT_REF variable`, ...(pin === main ? {} : { pin }) };
}

// The Toolkit copies behind a takeover and the one refresh to do, in one line: the copy this chat loaded
// (`chat`, null when not given), the copy that runs this, Toolkit main at commit `main`, and the sweep.
// `repository` is null where governance keeps it shut.
function versionsOf({ get, main, chat = null, repository = null, branch = 'main', git = undefined }) {
  const { TOOLKIT_VERSION, SEMVER, VERSION_REL_PATH, compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');
  const { TOOLKIT_REPOSITORY } = require('../../../repo/scripts/toolkit-cloud-workflows-render.cjs');
  let mainVersion = null;
  if (main) {
    try { mainVersion = JSON.parse(fileText(readOnce(get, `repos/${TOOLKIT_REPOSITORY}/contents/${VERSION_REL_PATH}?ref=${main}`))).version; } catch { /* not read */ }
    if (!SEMVER.test(mainVersion || '')) mainVersion = null;
  }
  const byVersion = version => (mainVersion === null ? 'not compared' : compareVersions(version, mainVersion) < 0 ? 'behind' : 'current');
  const checkout = main ? require('../../../repo/scripts/toolkit-controller-check.cjs').toolkitCheckout(TOOLKIT_ROOT, main, git) : null;
  const ran = { version: TOOLKIT_VERSION, commit: checkout?.commit ?? null, state: !main ? 'not compared' : checkout ? (checkout.atMain ? 'current' : 'not at main') : byVersion(TOOLKIT_VERSION) };
  const loaded = chat ? { version: chat.version, state: byVersion(chat.version) } : null;
  const { pin, unread: sweepUnread, ...sweep } = repository ? sweepOf(get, repository, branch, main) : { state: 'unread', text: 'not read here' };
  const script = name => require('../../../repo/scripts/toolkit-user-state.cjs').managedScript(name).replace(/\\/g, '/');
  const notCompared = [...(ran.state === 'not compared' ? ['the copy that ran'] : []), ...(loaded?.state === 'not compared' ? ['this chat\'s copy'] : []), ...(sweepUnread ? [sweepUnread] : [])];
  const refresh = ['behind', 'not at main'].includes(ran.state) ? `run ${checkout?.command || `node ${quotedPath(script('toolkit-local-bridge.cjs'))} --repo-update-now --write`}, then reread CONTROLLER.md and the global rules`
    : loaded?.state === 'behind' ? 'say `refresh toolkit`, then go on in a fresh chat'
      : sweep.state === 'outdated' ? `run node ${quotedPath(script('toolkit-cloud-workflows.cjs'))} --repo <target checkout> --refresh-pr`
        : ['edited', 'unmanaged', 'missing'].includes(sweep.state) ? 'refresh the repository rules (say `refresh governance`)'
          : pin ? `ask the owner whether the TOOLKIT_REF variable still pins ${repository} at ${pin}`
            : notCompared.length ? `none (not compared: ${notCompared.join(', ')})` : 'none';
  const at = commit => (commit ? ` (${short(commit)})` : '');
  return { line: `versions: this chat ${loaded ? loaded.version : 'not given'}, ran ${ran.version}${at(ran.commit)}, Toolkit main ${mainVersion || 'not read'}${at(main)}, sweep ${sweep.text}; refresh: ${refresh}`,
    refresh, chat: loaded, ran, main: { version: mainVersion, commit: main }, sweep };
}

// ---- the controller settings ----------------------------------------------------------------

// The controller settings for this repository on this computer (INT-TK421-1515,
// toolkit-controller-settings.cjs localFile), read without writing: { state, text, store } where
// `store` is the copy an older Toolkit kept in the evidence store ({ text, sha }), read only while this
// computer has no file. `local` is { repositoryId, registryOptions }, or null where this run names no
// folder for them (a test that brings its own GitHub). `unused` names a copy there that is of no use, and why. A fact the controller acts on, never a hold. The
// text names no device or folder. It holds the owner's lane number, so the done line leaves it out.
function settingsOf(get, binding, local) {
  const settings = require('../../../repo/scripts/toolkit-controller-settings.cjs');
  if (!local) return { state: 'unread', text: 'not read (this run names no folder for them), so starts here use Toolkit\'s default lane number, not one of the owner\'s', store: null, lanes: settings.lanesFrom(null) };
  const profiles = Object.keys(JSON.parse(fs.readFileSync(path.join(TOOLKIT_ROOT, 'repo', 'contracts', 'controller-kernel', 'stack-registry-v3.json'), 'utf8')).profiles || {});
  // The values with where each comes from; the stack profile follows the app this takeover runs in.
  const describe = value => settings.stated({ settings: value, app: appOf(local) }).text;
  const ask = value => settings.stated({ settings: value, app: appOf(local) }).ask;
  const then = value => (ask(value) ? `; ${ask(value)}` : '');
  let file;
  let bytes = null;
  try {
    file = settings.localFile(local.repositoryId, local.registryOptions);
    bytes = fs.readFileSync(file);
  } catch (error) {
    if (error.code === 'SETTINGS_ARGUMENTS') return { state: 'unread', text: `not read (${error.message.replace(/\.$/, '')})`, store: null };
    if (error.code !== 'ENOENT') return { state: 'unreadable', text: 'not readable on this computer; it is never replaced: fix or remove it on the owner\'s word', store: null };
  }
  if (bytes) {
    let value;
    try { value = settings.readSettings(bytes, profiles); } catch (error) {
      if (error.code !== 'SETTINGS_INVALID') throw error;
      return { state: 'unreadable', text: `not readable: ${error.message.replace(/\.$/, '')}; it is never replaced: fix or remove it on the owner's word`, store: null };
    }
    if (!same(value.repository, binding.repository)) return { state: 'unreadable', text: `saved for ${value.repository}, not this repository, so not used`, store: null };
    return { state: 'set', text: `${describe(value)} (this computer)${then(value)}`, store: null, lanes: settings.lanesFrom(value), said: Boolean(value.said.live_lanes) };
  }
  // None on this computer yet: the takeover makes it, from the store's copy where an older Toolkit kept one.
  const store = binding.store || {};
  let copy = null;
  let useless = null;
  if (store.kind === 'github' && store.repository) {
    let stored;
    // A read that failed says nothing of a copy: a file made from the default now would be kept from then on (#2366 row 152).
    try { stored = storedFile(() => get(`repos/${store.repository}/contents/${settings.storePath(binding.repository)}?ref=${encodeURIComponent(store.branch || 'main')}`), 'the controller settings in the evidence store'); } catch (error) {
      if (!error.code) throw error;
      const why = lateWords(error.message).replace(/\.$/, '');
      return { state: 'copy-unread', text: `there are none on this computer yet, and whether the evidence store holds the owner's own could not be read, so none are made here. ${why}${why.endsWith(' again') ? '' : '; run the same command again'}`, store: null };
    }
    if (stored.text) {
      try {
        const value = settings.readSettings(Buffer.from(stored.text, 'utf8'), profiles);
        if (same(value.repository, binding.repository)) copy = { text: stored.text, sha: stored.sha, value };
        else useless = `it is for ${value.repository}, not this repository`;
      } catch (error) {
        if (error.code !== 'SETTINGS_INVALID') throw error;
        useless = error.message.replace(/^The controller settings file/, 'it').replace(/\.$/, '');
      }
    } else if (stored.status === 200) useless = stored.text === null ? 'it is over 1 MB, so GitHub gave no text of it' : 'it is empty';
  }
  const unused = useless && `the evidence store holds a copy of them at ${settings.storePath(binding.repository)} that was not used: ${useless}; it was left as it is`;
  return { state: 'none', text: copy ? `none on this computer yet; the takeover moves the evidence store's copy here (${describe(copy.value)})`
    : `none on this computer yet; the takeover makes them from Toolkit's default (${describe(null)})${unused ? `; ${unused}` : ''}`, store: copy, ...(unused ? { unused } : {}) };
}

// The app this takeover runs in, which the stack profile follows (INT-TK421-1513): the one the settings
// home names (a test), else the one its markers show.
const appOf = local => (local && local.app) || require('../../../repo/scripts/agent-host-markers.cjs').detectAgentHost(process.env);

// Makes this computer's settings file where settingsOf found none: from the store's copy (its values and
// history kept), which is then removed from the store once the file here reads back equal, else from
// Toolkit's default. A file that is there with live lanes outside 1 to 9 is rewritten to the number it reads as,
// and the done line says so. Returns the settings fact for the done line. Never a hold: a failure is said.
function settleSettings(fact, { local, binding, transport, environment = process.env }) {
  if (fact?.state === 'set' && local) return fixLaneDrift(fact, local, environment);
  if (!fact || fact.state !== 'none' || !local) return fact;
  const settings = require('../../../repo/scripts/toolkit-controller-settings.cjs');
  let made;
  try { made = settings.localSettings({ repositoryId: local.repositoryId, repository: binding.repository, registryOptions: local.registryOptions, storeText: fact.store ? fact.store.text : null }); }
  catch (error) {
    if (!error.code) throw error;
    return { state: 'unread', text: `not made on this computer (${error.message.replace(/\.$/, '')}); the next takeover tries again`, store: null };
  }
  const said = settings.stated({ settings: made.settings, app: appOf(local) });
  const describe = said.text;
  const unused = fact.unused ? { unused: fact.unused } : {};
  const then = `${fact.unused ? `; ${fact.unused}` : ''}${said.ask ? `; ${said.ask}` : ''}`;
  const lanes = settings.lanesFrom(made.settings);
  // A file that appeared since the dry run (made is null) is used as it is; the store copy stays.
  if (made.made === null) return { lanes, state: 'set', text: `${describe} (this computer, already there${fact.store ? `; the evidence store's copy at ${settings.storePath(binding.repository)} was left in place` : ''})${then}`, store: null, ...unused };
  if (made.made !== 'store') return { lanes, state: 'set', text: `${describe} (this computer, made from Toolkit's default)${then}`, store: null, ...unused };
  // The store copy goes only now that this computer's file holds its values, so it is never the sole copy.
  const store = binding.store;
  const where = `repos/${store.repository}/contents/${settings.storePath(binding.repository).split('/').map(encodeURIComponent).join('/')}`;
  let removed = false;
  try {
    const answer = transport.request('DELETE', where, { message: 'controller settings: moved to the controller\'s computer', sha: fact.store.sha, branch: store.branch || 'main' });
    removed = answer.status === 200 && transport.request('GET', `${where}?ref=${encodeURIComponent(store.branch || 'main')}`).status === 404;
  } catch (error) { if (!error.code) throw error; }
  return { lanes, state: 'set', text: `${describe} (this computer, moved from the evidence store${removed ? ', whose copy was removed' : `; nothing shows that its copy at ${settings.storePath(binding.repository)} is gone: if it is still there, remove it with toolkit-store.cjs`})${then}`, store: null };
}

// The owner's lane number, saved with their words on this computer before anything is claimed: the settings fact with it, or
// a refusal, so no controller starts work past a number nobody kept.
function saveLanes(fact, { local, binding, transport, environment, lanes }) {
  const settings = require('../../../repo/scripts/toolkit-controller-settings.cjs');
  const refuse = why => { throw new ProgrammeError('LANES_UNSAVED', `The owner's lane number was not saved on this computer (${why.replace(/\.$/, '')}), so nothing was claimed and no record was posted.`); };
  const made = settleSettings(fact, { local, binding, transport, environment });
  if (made?.state !== 'set') refuse(made?.text || 'no settings were read');
  try { new settings.ControllerSettings({ file: settings.localFile(local.repositoryId, local.registryOptions), environment }).set({ live_lanes: lanes.count }, { ownerSaid: lanes.said }); }
  catch (error) { if (!error.code) throw error; refuse(error.message); }
  const now = settingsOf(where => transport.request('GET', where), binding, local);
  // How the file got here stays said, a store copy left behind included.
  const text = now.text.replace('(this computer)', () => /\(this computer[^()]*\)/.exec(made.text)?.[0] ?? '(this computer)');
  return { ...now, text: made.unused ? `${text}; ${made.unused}` : text, ...(made.unused ? { unused: made.unused } : {}) };
}

// The settings fact once a live lanes value outside 1 to 9 is rewritten (ControllerSettings.fixDrift), with the
// rewrite said, or as it was when nothing needed it. A failed rewrite is said too; the start check still reads
// the number as it reads (1 or 9).
function fixLaneDrift(fact, local, environment) {
  const settings = require('../../../repo/scripts/toolkit-controller-settings.cjs');
  let drift;
  try { drift = new settings.ControllerSettings({ file: settings.localFile(local.repositoryId, local.registryOptions), environment }).fixDrift(); }
  catch (error) {
    if (!error.code) throw error;
    return { ...fact, text: `${fact.text}; live lanes outside 1 to ${settings.MAX_LANES} not rewritten (${error.message.replace(/\.$/, '')})` };
  }
  if (!drift) return fact;
  const before = fact.text.split(`; saved as ${drift.from}, outside 1 to ${settings.MAX_LANES}, so the next controller takeover rewrites it to ${drift.to}`).join('');
  return { ...fact, lanes: drift.to, text: `${before}; live lanes was saved as ${drift.from}, outside 1 to ${settings.MAX_LANES}, so it was rewritten to ${drift.to}` };
}

// This computer's settings file for the owner's own change in the governance table: the one there, or made as
// a takeover makes it, so the change never strands a copy an older Toolkit kept in the evidence store.
// The same fact as settleSettings gives.
function ownerSettings({ transport, binding, settingsHome }) {
  return settleSettings(settingsOf(path => transport.request('GET', path), binding, settingsHome), { local: settingsHome, binding, transport });
}

// ---- one takeover ---------------------------------------------------------------------------

class TakeoverRun {
  // `git` reads the copy this runs from (the host's own git when not given). `attention` is called with
  // the parent document and returns the attention line to report; `tell(doc)` tells this computer's turn-end check of the
  // claim's steps and answers false when it could not.
  constructor({ store, transport, binding, repository, writer, input, now = () => new Date().toISOString(), git = undefined, attention = () => null, settingsHome = null, here = { id: null, home: null, environment: {} }, gateRecords = [], chats = null, repoRoot = null, governance = null, tell = () => null }) {
    Object.assign(this, { store, transport, binding, repository, writer, input, now, git, attention, settingsHome, here, gateRecords, chats, repoRoot, governance, tell });
    this.parent = binding.parent_issue;
    this.prefix = binding.writer_prefix;
    this.githubMs = null;
    this.comments = [];
    // Only comments of accounts that can write here hold record numbers.
    this.writers = WriterStanding.through(transport, repository, ['GH_AUTH']);
  }

  get(path) {
    const response = this.transport.request('GET', path);
    const date = ms(response.headers?.date);
    if (Number.isFinite(date)) this.githubMs = date;
    return response;
  }

  // GitHub's clock, from its newest answer.
  clock() { return this.githubMs ?? ms(this.now()); }

  // ---- reads --------------------------------------------------------------------------------

  // A list of rows, newest first, page by page until `enough(rows)` or the pages run out.
  // { rows, floor }: floor is the oldest row's time when older rows may be left unread, else null. With no row to
  // take that time from, the list was not read.
  list(path, { pages, at, enough }) {
    const rows = [];
    for (let page = 1; page <= pages; page += 1) {
      const response = this.get(`${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${page}`);
      if (response.status !== 200 || !Array.isArray(response.json)) throw new ProgrammeError('GH_FAILED', `Reading ${path.split('?')[0]} failed (${unread(response.status)}). Run the same command again.`, { status: response.status });
      rows.push(...response.json);
      if (page < ALL_PAGES && lastPage(response)) return { rows, floor: null };
      if (enough(rows)) break;
    }
    const floor = at(rows.at(-1));
    if (!floor) throw new ProgrammeError('GH_FAILED', `Reading ${path.split('?')[0]} failed: GitHub names more pages, and no row read says how far back the list goes.`);
    return { rows, floor };
  }

  // One source of the stop proof: { name, read, newest: { key, at, what, url } | null, floor }.
  source(name, reader) {
    try { return { name, read: true, ...reader() }; }
    catch (error) {
      if (!error.code) throw error;
      return { name, read: false, newest: null, floor: null, reason: error.details?.timed_out ? 'it ran out of time' : error.details?.status ? unread(error.details.status) : error.code };
    }
  }

  stateCommits() {
    let newest = null;
    let floor = null;
    let holder;
    const accounts = [];
    let head = null;
    for (const place of this.store.historyPlaces()) {
      const path = file => `repos/${place.repository}/commits?sha=${encodeURIComponent(place.branch)}&path=${encodeURIComponent(file)}`;
      // Files beside the state documents that a successor (its settings) or any gate (a handover file)
      // also saves with the evidence store command, under a message of its own.
      const excluded = new Set();
      const beside = same(place.repository, this.binding.store.repository) ? [`state/${this.binding.repository}/controller-settings.json`, `${place.path}/handover`] : [];
      for (const file of beside) {
        for (const row of this.list(path(file), { pages: 1, at: row => row?.commit?.committer?.date, enough: () => true }).rows) excluded.add(row.sha);
      }
      const own = row => !isBot(row?.author) && !excluded.has(row.sha) && !REFRESH_COMMIT.test(firstLine(row.commit?.message))
        && !OTHER_COMMITS.some(pattern => pattern.test(firstLine(row.commit?.message)));
      const { rows, floor: at } = this.list(path(place.path), { pages: OWN_PAGES, at: row => row?.commit?.committer?.date, enough: found => found.some(own) });
      // The parent document was just read from here, so a list with no commit at all was not read.
      if (!rows.length) throw new ProgrammeError('GH_FAILED', `${place.repository} lists no commit under ${place.path}.`);
      // The documents' own place comes first: its newest commit shows them as they stand.
      head = head || rows[0].sha;
      const row = rows.find(own);
      if (row) {
        const entry = { key: row.sha, at: row.commit.committer.date, what: `state commit ${short(row.sha)}`, url: `https://github.com/${place.repository}/commit/${row.sha}` };
        if (!newest || ms(entry.at) > ms(newest.at)) newest = entry;
      } else if (at && (!floor || ms(at) > ms(floor))) floor = at;
      const states = rows.filter(entry => own(entry) && STATE_COMMIT.test(firstLine(entry.commit?.message)));
      // Only the holder writes state documents, so the last one's account is the last holder's, and so is the newest one named since its record: facts() tells that by the time.
      if (holder === undefined && states.length) holder = states[0].author?.login || null;
      accounts.push(...states.map(entry => ({ login: entry.author?.login, at: entry.commit.committer?.date })));
    }
    return { newest, floor, holder: holder ?? null, accounts, head };
  }

  // The repository's comments, newest first. The same read shows the numbers in use.
  newestComments({ pages, enough }) {
    const listed = this.list(`repos/${this.repository}/issues/comments?sort=created&direction=desc`, { pages, at: row => row?.created_at, enough: found => enough(this.writers.bind(found)) });
    this.writers.bind(listed.rows);
    this.comments = listed.rows;
    return listed;
  }

  onParent(row) { return new RegExp(`/repos/${escapeRegExp(this.repository)}/issues/${this.parent}$`, 'i').test(String(row?.issue_url || '')); }

  // A comment by this account on the parent that the old controller could have written: not a generated
  // one, and not a successor's takeover record for this same epoch.
  ownComment(row, fence, login) {
    if (!this.onParent(row) || !same(row.user?.login, login)) return false;
    const body = String(row.body || '');
    if (isGenerated(body)) return false;
    const record = parseRecord(body, this.prefix);
    return !(record && record.from === fence.epoch && record.controller !== fence.holder_session);
  }

  parentComments(fence, login) {
    const own = row => this.ownComment(row, fence, login);
    const { rows, floor } = this.newestComments({ pages: OWN_PAGES, enough: found => found.some(own) });
    const row = rows.find(own);
    return row ? { newest: { key: String(row.id), at: row.created_at, what: `comment ${row.id}`, url: this.commentUrl(row) }, floor: null } : { newest: null, floor };
  }

  merges(branch, login) {
    const ref = `refs/heads/${branch}`;
    const own = row => row?.activity_type === 'pr_merge' && row.ref === ref && same(row.actor?.login, login);
    const { rows, floor } = this.list(`repos/${this.repository}/activity?activity_type=pr_merge&ref=${encodeURIComponent(ref)}&actor=${encodeURIComponent(login)}`,
      { pages: 1, at: row => row?.timestamp, enough: () => true });
    const row = rows.find(own);
    return row ? { newest: { key: String(row.id ?? row.after), at: row.timestamp, what: `merge ${short(row.after)}`, url: `https://github.com/${this.repository}/commit/${row.after}` }, floor: null } : { newest: null, floor };
  }

  // The old controller's last own write, from the three sources.
  readStop({ fence, login, branch }) {
    const sources = [this.source('state commits', () => this.stateCommits()), this.source('parent comments', () => this.parentComments(fence, login)), this.source('merges', () => this.merges(branch, login))];
    const last = sources.filter(entry => entry.newest).sort((a, b) => ms(b.newest.at) - ms(a.newest.at))[0] || null;
    // With no own write found, nothing is newer than the point each source was read back to.
    const floor = sources.map(entry => entry.floor).filter(Boolean).sort((a, b) => ms(b) - ms(a))[0] || null;
    const since = last && (!floor || ms(last.newest.at) >= ms(floor)) ? last.newest.at : floor;
    return { sources, last: last ? { source: last.name, ...last.newest } : null, since, unread: sources.filter(entry => !entry.read).map(entry => `${entry.name} (${entry.reason})`) };
  }

  // Whether the stop stands at `at` (GitHub's time of the record, or now before there is one).
  stopHold(stop, at) {
    if (stop.nameless && !this.input.ownerAccount) {
      return new ProgrammeError(ACCOUNT_UNREAD, `Nothing says which account the old controller writes as: ${stop.nameless}. Its comments and merges are read only for the account this runs as, ${stop.login}, so nothing shows that it stopped. Nothing was claimed. ${stop.failed ? 'Run the same command again first: a read that failed often works then. If it stays so, ' : 'A second run finds no more: '}ask the owner whether it stopped and ${stop.login} may take over, and pass their own words with --owner-stop and --owner-account.`);
    }
    if (this.input.ownerStop) return null;
    if (stop.unread.length) {
      return new ProgrammeError('STOP_UNREADABLE', `The old controller's last write could not be read from: ${stop.unread.join(', ')}. That is no proof that it stopped. Run takeover again first; if it stays so, pass the owner's own words that it stopped with --owner-stop.`);
    }
    if (stop.since && !(at - ms(stop.since) >= QUIET_MS)) {
      const what = stop.last && stop.last.at === stop.since ? `the old controller's last own write is ${stop.last.what} at ${stop.last.at} (${stop.last.url})` : `its writes could be read back only to ${stop.since}`;
      return new ProgrammeError('OLD_WRITER_ACTIVE', `The old controller has not been quiet for ${QUIET_MS / 60000} minutes: ${what}. It will be at ${iso(ms(stop.since) + QUIET_MS)}. Run takeover again then, or pass the owner's own words that it stopped with --owner-stop.`);
    }
    return null;
  }

  // The three reads again, after the record: `refused` when they show anything newer than the first
  // reads did. `head` is the newest state commit, whoever made it: it may be this claim's own.
  stopAgain(facts, record) {
    const again = this.readStop(facts);
    const head = again.sources[0].head || null;
    for (const entry of again.sources) {
      const before = facts.stop.sources.find(source => source.name === entry.name);
      if (!entry.read) {
        // Unread both times is what the owner's words carry; a source that was read must be read again.
        if (this.input.ownerStop && !before.read) continue;
        return { head, refused: new ProgrammeError('STOP_UNREADABLE', `${entry.name} could not be read again after the record (${entry.reason}), so nothing shows the old controller stopped. Controller: run takeover --apply again; it claims with this record when the stop still stands.`) };
      }
      const newest = entry.newest;
      if (newest && newest.key !== before.newest?.key && (before.read || ms(newest.at) >= ms(record.created_at))) {
        return { head, refused: new ProgrammeError('OLD_WRITER_ACTIVE', `The old controller wrote again: ${newest.what} at ${newest.at} (${newest.url}).`) };
      }
    }
    return { head, refused: null };
  }

  commentUrl(row) { return row.html_url || `https://github.com/${this.repository}/issues/${this.parent}#issuecomment-${row.id}`; }

  // The old holder's own takeover record: who posted it, and its name, only when that record already
  // names it in public. `why` says why it names no account, `unread` that it was not read, `failed` that a second read may be.
  heldRecord(parentDoc) {
    const taken = Array.isArray(parentDoc.private?.takeovers) ? parentDoc.private.takeovers.at(-1) : null;
    const holder = parentDoc.fence.holder_session;
    if (!taken?.comment_id || !holder) return { name: null, author: null, why: 'it left no takeover record' };
    const comment = this.get(`repos/${this.repository}/issues/comments/${taken.comment_id}`);
    const record = `its takeover record (comment ${taken.comment_id})`;
    if (comment.status !== 200 || !comment.json?.id) {
      const why = `${record} was not read (${comment.status === 404 ? 'it is gone' : unread(comment.status)})`;
      return { name: null, author: null, why, unread: why, failed: comment.status !== 404 };
    }
    const named = new RegExp(`(?<![A-Za-z0-9._-])${escapeRegExp(holder)}(?![A-Za-z0-9_-])`).test(String(comment.json?.body || ''));
    return { name: named && !privateText(holder) ? holder : null, author: comment.json.user?.login || null, at: comment.json.created_at, why: `${record} names no account` };
  }

  // The latest cloud sweep run on the default branch: a fact to report, never a hold.
  sweep(branch) {
    if (!branch) return { status: NO_BRANCH };
    try {
      const response = this.get(`repos/${this.repository}/actions/workflows/toolkit-programme-sweep.yml/runs?branch=${encodeURIComponent(branch)}&per_page=1`);
      if (response.status === 404) return { status: 'no cloud sweep here' };
      if (response.status !== 200 || !Array.isArray(response.json?.workflow_runs)) return { status: `not read (${unread(response.status)})` };
      const run = response.json.workflow_runs[0];
      return run ? { status: run.conclusion || run.status, at: run.created_at || null, url: run.html_url || null } : { status: 'no run yet' };
    } catch (error) {
      if (!error.code) throw error;
      return { status: `not read (${error.code})` };
    }
  }

  // The hold while the owner has never told this computer how many lanes may run: Toolkit's default is the most allowed,
  // and a new controller took it unasked. Settings that could not be read are said in the settings line instead, and a
  // damaged file refuses every start itself. The evidence store's copy may hold the owner's number, so a failed read of it holds.
  laneHold({ state: found, said, text }) {
    if (found === 'copy-unread') return [new ProgrammeError('SETTINGS_UNREAD', `Controller settings: ${text}. Nothing was claimed.`)];
    if (this.input.lanes) return ['unread', 'unreadable'].includes(found) ? [new ProgrammeError('LANES_UNSAVED', `The owner's lane number cannot be saved here: controller settings ${text}. Nothing was claimed. Without --live-lanes the takeover goes on as that line says.`)] : [];
    if (said || !['none', 'set'].includes(found)) return [];
    return [new ProgrammeError(LANES_UNSAID, 'The owner has never told this computer how many lanes may run at once, and Toolkit never picks the most by itself. Ask them once, then run the printed line with --live-lanes <1-9> --lanes-said "<their words>". The number stays on this computer.')];
  }

  // Everything the takeover is decided from, and every reason it may not go on.
  facts() {
    const holds = [];
    const hold = (code, message) => holds.push(new ProgrammeError(code, message));
    const user = this.get('user');
    const login = user.status === 200 ? String(user.json?.login || '') : '';
    const repo = this.get(`repos/${this.repository}`);
    const access = repo.json?.permissions || {};
    // An answer that leaves out the default branch is not a whole one: no other branch is taken in its place.
    const branch = (repo.status === 200 && typeof repo.json?.default_branch === 'string' && repo.json.default_branch.trim()) || null;
    const known = branch !== null && ['admin', 'maintain', 'push'].some(right => typeof access[right] === 'boolean');
    const permission = !known ? 'not read' : access.admin ? 'admin' : access.maintain ? 'maintain' : access.push ? 'push' : 'read';
    const get = path => this.get(path);
    const toolkit = readToolkit(get);
    const facts = { login, permission, branch, holds, stop: null, oldName: null, oldUnread: null, fence: null, attention: null, appointment: false, toolkit, sweep: this.sweep(branch), settings: settingsOf(get, this.binding, this.settingsHome),
      versions: versionsOf({ get, main: toolkit.main, chat: this.input.chat, repository: this.repository, branch, git: this.git }) };
    if (this.writer.prefix !== this.prefix) hold('ROLE_REFUSED', `A lane controller (${this.writer.prefix}) never holds the parent document.`);
    if (!login) hold('ACCOUNT_MISMATCH', `The signed-in GitHub account could not be read (${unread(user.status)}). Run the same command again; if it stays so, look at gh auth status.`);
    else if (permission === 'read') hold('ACCOUNT_MISMATCH', `The signed-in account ${login} cannot write to ${this.repository}, so it cannot take over as controller. Sign in with the repository's own account.`);
    if (!known) hold('RIGHTS_UNREAD', `Whether the signed-in account can write to ${this.repository} was not read (${unread(repo.status)}). That says nothing of its rights: run the same command again.`);
    if (!facts.toolkit.main || !facts.toolkit.controller_blob) hold('TOOLKIT_UNREADABLE', `Toolkit main or its CONTROLLER.md could not be read (${facts.toolkit.reason}), so the record cannot name what this controller is bound to. Run the same command again.`);
    const { doc } = this.store.read('parent', this.parent);
    if (!doc) {
      hold('STATE_MISSING', `No parent state for #${this.parent} yet: run toolkit governance in the repository to finish setup.`);
      return facts;
    }
    facts.attention = this.attention(doc);
    facts.doc = doc;
    facts.fence = { ...doc.fence };
    // A parent nobody holds, or only setup holds, is appointed without a stop proof.
    facts.appointment = !doc.fence.holder_session || doc.fence.holder_session === state.SETUP_HOLDER;
    if (!facts.appointment) facts.oldUnread = 'its takeover record was not looked up';
    const retired = Array.isArray(doc.private?.retired_holders) ? doc.private.retired_holders : [];
    if (state.isHolder(doc, this.writer)) {
      const taken = Array.isArray(doc.private?.takeovers) ? doc.private.takeovers.at(-1) : null;
      hold('ALREADY_HOLDER', `This name already holds #${this.parent} at epoch ${doc.fence.epoch}${taken ? ` (record comment ${taken.comment_id})` : ''}. If this session itself just took over, its claim stands and its steps may be open: list them with ${takeoverCommands(this).read('takeover-steps')}, and where the claim's answer was cut off run this command again without --apply, which writes nothing and lists them, what is owed now and the governance table. Another controller session never shares a name; it takes a new one, for example ${nextName(this.writer.session, [...retired, doc.fence.holder_session])}.`);
      return facts;
    }
    if (retired.includes(this.writer.session)) { hold('STALE_WRITER', state.parentRefusal(doc)); return facts; }
    if (holds.length) return facts;
    if (facts.appointment) { holds.push(...this.laneHold(facts.settings)); return facts; }
    const held = this.heldRecord(doc);
    Object.assign(facts, { oldName: held.name, oldUnread: held.unread || null });
    facts.stop = this.readStop(facts);
    const [commits] = facts.stop.sources;
    // The newest account that wrote since the record counts; without a time on both sides, or in the same second, it holds and names nobody.
    const since = (commits.accounts || []).find(({ login: name, at }) => name && !(ms(at) < ms(held.at)));
    const other = [held.author, commits.holder || since?.login].find(account => account && !same(account, login));
    if (other) {
      hold('ACCOUNT_MISMATCH', `The controller that holds #${this.parent} writes as ${other}, and this command runs as ${login}. Its comments and merges are read only for the account it runs as, so nothing would show that controller stopped. Sign in as ${other}.${held.at || commits.holder ? '' : ` But ${held.why}, so ${other} may be of the controller before it${held.failed ? ': run the same command again first' : ''}.`}`);
      return facts;
    }
    if (!held.author && !commits.holder && !(ms(since?.at) > ms(held.at))) Object.assign(facts.stop, { login, failed: held.failed || !commits.read, nameless: `${held.why}, and ${commits.read ? 'the state commits read do not name it' : `the state commits were not read (${commits.reason})`}` });
    const refused = this.stopHold(facts.stop, this.clock());
    holds.push(...(refused ? [refused] : []), ...this.laneHold(facts.settings));
    return facts;
  }

  // What the record says of a last holder whose account nothing named: that, and the owner's words.
  accountWords({ stop }) { return stop?.nameless ? `its account was not read, and the owner said "${this.input.ownerAccount}"; ` : ''; }

  // The stop proof as the record says it.
  oldWriter(facts) {
    if (facts.appointment) return facts.fence.holder_session === state.SETUP_HOLDER ? 'setup held the parent; no controller had' : 'no previous writer holds the parent';
    const { last, since, unread } = facts.stop;
    const name = facts.oldName ? `old writer ${facts.oldName}` : 'old writer';
    const seen = last && last.at === since ? `its last own write is ${last.what} at ${last.at}` : since ? `no own write of it since ${since}` : 'no own write of it found';
    const said = this.input.ownerStop ? `the owner said "${this.input.ownerStop}"; ${this.accountWords(facts)}` : '';
    return `${name} stopped: ${said}${seen}${this.input.ownerStop ? '' : `, ${QUIET_MS / 60000} minutes or more before this record`}${facts.oldUnread ? `; ${facts.oldUnread}` : ''}${unread.length ? `; not read: ${unread.map(entry => entry.replace(/ \(.*$/, '')).join(', ')}` : ''}`;
  }

  // ---- the record ---------------------------------------------------------------------------

  // The record numbers a comment names.
  numbersIn(row) {
    const pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(this.prefix)}(\\d{1,9})(?!\\d)`, 'g');
    return [...String(row.body || '').matchAll(pattern)].map(match => Number(match[1]));
  }

  // The next free record number: one more than the highest the newest comments mention. Only accounts
  // that can write here count, so a stranger's comment never picks it; a lower number than theirs is not asked about.
  nextNumber(rows, exceptId = null) {
    const used = rows.filter(row => row.id !== exceptId && this.numbersIn(row).length).map(row => ({ comment: row, top: Math.max(...this.numbersIn(row)) }));
    const last = lastCounted(used.sort((a, b) => a.top - b.top));
    return last ? last.top + 1 : null;
  }

  recordId(number) { return `${this.prefix}${String(number).padStart(3, '0')}`; }

  // Whether the parent's own state shows that no controller ever held it: setup still holds it at the epoch
  // it gave it, with no takeover and no retired holder noted.
  neverHeld(doc) {
    return doc.fence.holder_session === state.SETUP_HOLDER && doc.fence.epoch === 1 && !takeoversOf(doc).length && !(doc.private?.retired_holders || []).length;
  }

  // Whether a comment is the answer a refusal below asks for: on the parent, by an account that can write here, on
  // its first line.
  settlesNumber(row) {
    return this.onParent(row) && new RegExp(`^(?:Newest record|No record yet): ${escapeRegExp(this.prefix)}\\d{1,9}\\.?\\s*$`).test(firstLine(row.body)) && writes(row);
  }

  // Read straight before posting: one more than the highest number the newest comments name, all ten pages of them,
  // since a newer comment may quote an older record. A parent a controller has held goes on from there. One that
  // none ever held may still have records further back, from before the programme file or from an earlier time with
  // governance on, so every comment is read, and a number at or above the one to be used stops the takeover whoever
  // named it: the account that wrote it may have lost its access since. The answer to that stop (settlesNumber)
  // stands for every comment before it.
  freeNumber({ doc }) {
    const fresh = this.neverHeld(doc);
    const near = NUMBER_PAGES * PAGE;
    const answer = found => found.findIndex(row => this.settlesNumber(row));
    // Each page's own rows are looked at once: a first takeover may read 30,000.
    let seen = 0;
    let settled = false;
    const enough = found => {
      settled = settled || answer(found.slice(seen)) !== -1;
      seen = found.length;
      return settled && seen >= near;
    };
    const { rows, floor } = this.newestComments({ pages: fresh ? ALL_PAGES : NUMBER_PAGES, enough });
    const answered = fresh ? answer(rows) : -1;
    const number = this.nextNumber(rows.slice(0, Math.max(near, answered + 1)));
    if (!fresh && number !== null) return number;
    const open = fresh ? rows.slice(0, answered === -1 ? rows.length : answered) : [];
    const top = open.flatMap(row => this.numbersIn(row).map(used => ({ used, row }))).filter(({ used }) => used >= (number ?? 0)).reduce((best, entry) => (!best || entry.used > best.used ? entry : best), null);
    if (!top && (!floor || answered !== -1)) return number ?? 1;
    const trace = require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand(`trace ${this.parent}`);
    const none = `comment "No record yet: ${this.prefix}000" there instead`;
    const exact = ` That comment is taken as the answer only when its whole first line is exactly the text between the quotes, with nothing before or after it on that line and no line above it, from an account that can write to ${this.repository}.`;
    if (top) {
      const id = this.recordId(top.used);
      throw new ProgrammeError('RECORD_NUMBER_UNREADABLE', `No controller has held #${this.parent}, but a comment by ${top.row.user?.login || 'an account GitHub no longer names'} already names record ${id}${top.row.html_url ? ` (${top.row.html_url})` : ''}, so ${this.recordId(number ?? 1)} could be a number used before. Nothing was written. `
        + `Controller: read that comment and ${trace}. If it is a record, comment "Newest record: ${id}" on #${this.parent}, then run takeover again. If it is not, name the newest real one there the same way, or, if no comment holds a real record, ${none}.${exact}`);
    }
    throw new ProgrammeError('RECORD_NUMBER_UNREADABLE', `${number === null ? `No ${this.prefix} record is` : `${this.recordId(number - 1)} is the highest record`} among the newest ${rows.length} comments of ${this.repository}, and ${number === null ? 'one' : 'a higher one'} may be further back, so the next record number is not known. Nothing was written. `
      + `Controller: find the newest one with ${trace} and a search of the repository's comments for ${this.prefix}, comment "Newest record: ${this.prefix}<number>" on #${this.parent}, then run takeover again. `
      + `If there is none, ${fresh ? none : 'stop and report that to the owner'}.${fresh ? exact : ''}`);
  }

  lineFor(facts, number) {
    const line = recordLine({ id: this.recordId(number), input: this.input, toolkit: facts.toolkit, epoch: facts.fence.epoch, appointment: facts.appointment, old: this.oldWriter(facts) });
    const errors = [];
    state.screenSecrets(errors, line, 'The record');
    if (errors.length) throw new ProgrammeError('RECORD_TEXT_REFUSED', 'The record would hold text shaped like a secret, so nothing was posted.');
    return line;
  }

  // This run's own record from a run that stopped before its claim: same account, name and epoch.
  // Fresh when the stop stood at its own time; { record, stale } with the others, which are marked once a
  // record stands.
  unusedRecord(facts) {
    const mine = (this.comments || []).filter(row => this.onParent(row) && same(row.user?.login, facts.login)).filter(row => {
      const record = parseRecord(row.body, this.prefix);
      return record && !record.unused && record.controller === this.writer.session && record.from === facts.fence.epoch && record.to === record.from + 1;
    });
    const fresh = row => facts.appointment || (this.input.ownerStop
      ? firstLine(row.body).includes(`the owner said "${this.input.ownerStop}"; ${this.accountWords(facts)}`) && !(facts.stop.last && ms(facts.stop.last.at) >= ms(row.created_at))
      : this.stopHold(facts.stop, ms(row.created_at)) === null);
    // One with other text in it can never be verified, so it is an older record from here on.
    const found = mine.find(row => String(row.body).trim() === firstLine(row.body).trim() && fresh(row)) || null;
    return { record: found ? { id: found.id, line: firstLine(found.body), resumed: true } : null, stale: mine.filter(row => row !== found) };
  }

  post(facts) {
    const line = this.lineFor(facts, this.freeNumber(facts));
    const known = new Set(this.comments.map(row => row.id));
    let answer;
    try { answer = this.transport.request('POST', `repos/${this.repository}/issues/${this.parent}/comments`, { body: line }); }
    catch (error) { if (!error.code) throw error; answer = { status: 0, json: null }; }
    if (answer.status === 201 && answer.json?.id) return { id: answer.json.id, line, resumed: false };
    if (answer.status >= 400 && answer.status < 500) throw new ProgrammeError('GH_FAILED', `The takeover record could not be posted on #${this.parent} (HTTP ${answer.status}). Nothing was written.`, { status: answer.status });
    // A lost answer: the comment may be there. Never posted twice.
    this.newestComments({ pages: 1, enough: () => true });
    const landed = this.comments.find(row => !known.has(row.id) && this.onParent(row) && same(row.user?.login, facts.login) && firstLine(row.body) === line);
    if (landed) return { id: landed.id, line, resumed: false };
    throw new ProgrammeError('RECORD_UNCERTAIN', `GitHub gave no answer to the takeover record on #${this.parent}, and it is not listed yet. No claim was made. Controller: run takeover --apply again; it uses the record if it did land.`);
  }

  // The record as GitHub holds it: on the parent, by this account, exactly as posted.
  verify(facts, record) {
    const comment = this.get(`repos/${this.repository}/issues/comments/${record.id}`);
    const refuse = why => new ProgrammeError('TAKEOVER_UNVERIFIED', `The takeover record (comment ${record.id}) was not verified: ${why}.`);
    if (comment.status !== 200 || !comment.json?.id) throw Object.assign(refuse(`it could not be read (${unread(comment.status)})`), { keep: true });
    if (!this.onParent(comment.json)) throw refuse(`it is not on #${this.parent}`);
    if (!same(comment.json.user?.login, facts.login)) throw new ProgrammeError('ACCOUNT_MISMATCH', `The takeover record (comment ${record.id}) was not posted by ${facts.login}, the account that claims.`);
    if (String(comment.json.body || '').trim() !== record.line) throw refuse('it does not read back as posted');
    if (!Number.isFinite(ms(comment.json.created_at))) throw refuse('it has no time');
    return { ...record, record_id: parseRecord(record.line, this.prefix)?.id, created_at: comment.json.created_at, login: comment.json.user.login, url: this.commentUrl(comment.json) };
  }

  edit(id, body) {
    try { return this.transport.request('PATCH', `repos/${this.repository}/issues/comments/${id}`, { body }).status; }
    catch (error) { if (!error.code) throw error; return 0; }
  }

  // An earlier comment with the same number keeps it: this record moves to the next free one.
  settleNumber(facts, record) {
    let current = record;
    for (let attempt = 0; attempt < RENUMBER_TRIES; attempt += 1) {
      // GitHub's list can lag the comment just posted: it is read once more when ours is not there yet.
      for (let read = 0; read < 2; read += 1) {
        this.newestComments({ pages: 1, enough: () => true });
        if (this.comments.some(row => row.id === current.id)) break;
      }
      const taken = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(current.record_id)}(?!\\d)`);
      // A generated comment index lists a record; it never takes its number.
      if (!firstCounted(this.comments.filter(row => row.id < current.id && !isGenerated(row.body) && taken.test(String(row.body || ''))))) return current;
      const line = current.line.replace(current.record_id, this.recordId(this.nextNumber(this.comments, current.id)));
      const status = this.edit(current.id, line);
      if (status !== 200) throw new ProgrammeError('TAKEOVER_UNVERIFIED', `The takeover record's number ${current.record_id} is already in use and could not be changed (HTTP ${status}).`);
      current = { ...this.verify(facts, { ...current, line }), renumbered_from: record.record_id };
    }
    throw new ProgrammeError('TAKEOVER_UNVERIFIED', `The takeover record's number kept clashing after ${RENUMBER_TRIES} tries.`);
  }

  // The whole comment stays under the mark.
  markUnused(id) {
    try {
      const comment = this.get(`repos/${this.repository}/issues/comments/${id}`);
      const body = String(comment.json?.body || '');
      if (comment.status !== 200 || !body) return false;
      return body.startsWith(UNUSED) || this.edit(id, `${UNUSED}${body}`) === 200;
    } catch (error) {
      if (!error.code) throw error;
      return false;
    }
  }

  // ---- the claim ----------------------------------------------------------------------------

  claimed(doc, facts, record) {
    const next = state.claimDocument(doc, this.writer, { takeover: true });
    const list = key => (Array.isArray(next.private[key]) ? next.private[key] : []);
    // Setup's reserved holder never becomes a retired controller name.
    const retiring = facts.fence.holder_session && facts.fence.holder_session !== state.SETUP_HOLDER;
    next.private = { ...next.private, ...(retiring ? { retired_holders: [...list('retired_holders'), facts.fence.holder_session].slice(-LOG_LIMIT) } : {}),
      takeovers: takeoverSteps.claimList(list('takeovers'), { comment_id: record.id, from_epoch: facts.fence.epoch, at: this.now() }).slice(-LOG_LIMIT) };
    return next;
  }

  standing(doc, facts, record) { return claimStanding(doc, { fence: facts.fence, writer: this.writer, recordId: record.id }); }

  // The parent now; a claim GitHub accepted is read at its own commit, which no older version hides.
  readParent(sent) {
    const read = this.parentAt(sent.accepted()) || this.store.read('parent', this.parent);
    if (!read.doc) throw new ProgrammeError('STATE_MISSING', `The parent state document of #${this.parent} is gone.`);
    return read;
  }

  // The parent as one commit holds it, or null when that cannot be read.
  parentAt(commit) {
    if (!commit) return null;
    try {
      const read = this.store.readAt('parent', this.parent, commit);
      return read.doc ? { ...read, commit } : null;
    } catch (error) {
      if (!error.code) throw error;
      return null;
    }
  }

  // What one read of the parent settles: true when the claim landed and stands; EPOCH_MOVED when the
  // fence is no longer the one the record names.
  settle(read, facts, record, sent) {
    const standing = this.standing(read.doc, facts, record);
    if (standing === 'held' || standing === 'followed') sent.landed = { commit: read.commit || null, doc: read.doc };
    if (standing === 'held') return true;
    if (standing === 'followed') throw this.followed(read.doc);
    if (standing === 'unclaimed') { sent.unclaimedAt(read.doc.revision); return false; }
    if (standing === 'taken') sent.beaten();
    throw Object.assign(new ProgrammeError(FENCE_LOST, `#${this.parent} moved to epoch ${read.doc.fence.epoch} while this takeover ran (it named epoch ${facts.fence.epoch}). ${state.parentRefusal(read.doc)}`),
      { keep: standing === 'unknown' && sent.resumed, carriers: takeoversOf(read.doc).map(entry => entry?.comment_id) });
  }

  followed(doc) { return new ProgrammeError(FENCE_LOST, `#${this.parent} is now at epoch ${doc.fence.epoch}: another takeover followed this one. Stop and report to the owner.`); }

  // One compare-and-swap that moves the epoch. Each try reads the parent, then the old controller's
  // writes again, then writes over exactly the version read, so a write in between is a conflict: a
  // sweep's is merged by reading again, the old controller's refuses. An answer that did not come, or
  // a claim GitHub accepted that did not read back, is settled by reading before anything is sent again.
  claim(facts, record, sent) {
    for (let attempt = 0; attempt < CLAIM_TRIES; attempt += 1) {
      const read = this.readParent(sent);
      if (this.settle(read, facts, record, sent)) return;
      if (sent.failures > 1) throw new ProgrammeError('GH_FAILED', `The claim of #${this.parent} failed twice (${sent.why}). Controller: run takeover --apply again; it uses this same record (comment ${record.id}).`);
      const { refused, head } = facts.appointment ? { refused: null } : this.stopAgain(facts, record);
      if (refused) {
        // The newer write may be this claim, landed while the branch read still serves the version before it.
        const newest = this.parentAt(head);
        if (newest && this.settle(newest, facts, record, sent)) return;
        throw refused;
      }
      if (sent.accepted()) continue;
      this.send(read, facts, record, sent);
      if (sent.landed) return;
    }
    throw new ProgrammeError('STATE_CONFLICT', `#${this.parent} kept moving while this takeover claimed it (a sweep is writing). Controller: run takeover --apply again; it uses this same record (comment ${record.id}).`);
  }

  // Sends the claim once. It returns when the next read decides, and throws when no read can help.
  send(read, facts, record, sent) {
    const put = {};
    try {
      this.store.write('parent', this.parent, this.claimed(read.doc, facts, record), { sha: read.sha, previous: read.doc, writer: this.writer, put });
      sent.landed = { commit: this.store.lastCommit || null };
    } catch (error) {
      sent.failed(read, put, error);
      if (!error.code || sent.landed) throw error;
      if (error.code === 'STATE_CONFLICT' || (put.sent && !put.refused)) return;
      const refused = STORE_CODES.has(error.code) || (error.details?.status >= 400 && error.details.status < 500);
      // Only the store's answer to the claim itself, or a store that is not private, is final.
      const keep = !put.refused && error.code !== 'STORE_NOT_PRIVATE';
      if (refused) throw Object.assign(new ProgrammeError('STORE_UNREACHABLE', `The store ${keep ? 'could not be used for' : 'refused'} the claim of #${this.parent}: ${error.message}${keep ? ` Controller: run takeover --apply again; it uses this same record (comment ${record.id}).` : ''}`), { keep });
      if (!['GH_FAILED', 'STATE_READBACK_MISMATCH'].includes(error.code)) throw error;
    }
  }

  // The last read: the claim stands and nothing followed it.
  confirm(facts, record, sent) {
    const back = this.store.read('parent', this.parent);
    // GitHub can still serve the version the claim replaced; the claim was read at a commit that holds it.
    const doc = sent.landed.doc && sent.replaced.has(back.sha) ? sent.landed.doc : back.doc;
    const standing = doc ? this.standing(doc, facts, record) : 'unknown';
    if (standing === 'held') return doc;
    if (standing === 'followed') throw this.followed(doc);
    throw new ProgrammeError('STATE_READBACK_MISMATCH', `The last read of #${this.parent} (epoch ${doc?.fence?.epoch ?? 'unknown'}) does not show it.`);
  }

  // The one place that decides what a takeover that stopped after its record says and leaves:
  //
  //   the claim         says                                      the record
  //   landed            that it landed, and what stopped after    stands
  //   may have landed   CLAIM_UNCERTAIN, and what stopped it      stands
  //   cannot have       the refusal, and that no claim was made   NOT USED when it can never carry one; a
  //                                                               resumed one only for another's claim
  stopped(error, { facts, record, sent, stale }) {
    const { epoch } = facts.fence;
    // What stopped it, without the next step it would have named had nothing been sent.
    const cause = String(error.message).split(' Controller: ')[0];
    if (sent.landed) {
      const landed = `The claim of #${this.parent} landed: ${this.writer.session} took epoch ${epoch + 1} with this record (comment ${record.id}${sent.landed.commit ? `, commit ${short(sent.landed.commit)}` : ''}).`;
      if (error.code === FENCE_LOST) return new ProgrammeError(FENCE_LOST, `${landed} ${error.message}`);
      return Object.assign(new ProgrammeError('CLAIM_LANDED', `${landed} What came after it failed: ${cause} Controller: do not claim again. The takeover is not done: list its open steps with ${takeoverCommands(this).read('takeover-steps')}, run this command without --apply for what is owed now and the governance table, and settle each step.`), { cause: error });
    }
    if (sent.open.length) {
      return Object.assign(new ProgrammeError('CLAIM_UNCERTAIN', `The claim of #${this.parent} may have landed: ${sent.describe()}, and no read settled it. It stopped on: ${cause} Controller: read show --parent; if ${this.writer.session} does not hold it at epoch ${epoch + 1}, run takeover --apply again, which uses this same record (comment ${record.id}) while it is fresh.`), { cause: error });
    }
    if (!error.code) return error;
    error.message += sent.resumed || stale.length ? ' This run made no claim.' : ' No claim was made.';
    if (VOIDS_RECORD.has(error.code) && !error.keep && (!sent.resumed || error.code === FENCE_LOST)) {
      error.message += this.markUnused(record.id) ? ` The record (comment ${record.id}) is marked NOT USED.`
        : ` The record (comment ${record.id}) could not be marked NOT USED${error.code === FENCE_LOST ? '; mark it by hand.' : '. Controller: run takeover --apply again; mark it by hand only if you will not.'}`;
      // Another claim left this epoch, so no older record of this name carried one either.
      if (error.code === FENCE_LOST) for (const row of stale) if (!error.carriers?.includes(row.id)) this.markUnused(row.id);
    }
    return error;
  }

  // ---- what it inherits, and what only the owner can answer ----------------------------------

  // The open gate chats and the free lanes as the store holds them now, under the parent document `doc`, for the epoch
  // this controller holds or is about to.
  inherited(doc, facts) {
    const epoch = state.isHolder(doc, this.writer) ? doc.fence.epoch : doc.fence.epoch + 1;
    return new takeoverWork.TakeoverWork({ store: this.store, transport: this.transport, repository: this.repository, binding: this.binding, now: this.now(), here: this.here, records: this.gateRecords, chats: this.chats,
      marks: this.settingsHome ? new LandingMarks(this.settingsHome.registryOptions, this.repository, () => Date.parse(this.now())) : null })
      .read(doc, { lanes: this.input.lanes?.count ?? facts.settings?.lanes ?? null, epoch });
  }

  // Whether this app lets a session archive another chat unasked: true or false from the app's own adapter
  // (repo/scripts/toolkit-<app>-archive-allow.cjs), null where the app has none or this run names no home.
  archiveAllowed() {
    const app = this.here.home ? appOf(this.settingsHome) : '';
    const file = path.join(TOOLKIT_ROOT, 'repo', 'scripts', `toolkit-${app}-archive-allow.cjs`);
    if (!/^[a-z][a-z0-9-]*$/.test(app) || !fs.existsSync(file)) return null;
    return require(file).archiveAllowed({ home: this.here.home, root: this.repoRoot, environment: this.here.environment });
  }

  asks(facts, work) {
    return takeoverAsks({ holds: facts.holds.map(error => error.code), stop: facts.stop, oldName: facts.oldName, quietAt: facts.stop?.since ? iso(ms(facts.stop.since) + QUIET_MS) : null,
      input: this.input, parent: this.parent, gates: work.gates, archiveAllowed: this.archiveAllowed(), commands: takeoverCommands(this) });
  }

  // ---- the two modes ------------------------------------------------------------------------

  report(mode, facts) {
    const { fence, stop } = facts;
    return {
      schema: SCHEMA, mode, ready: !facts.holds.length, repository: { name: this.repository, default_branch: facts.branch },
      governance: { state: 'ENABLED' }, account: { login: facts.login || null, permission: facts.permission },
      toolkit: { main: facts.toolkit.main, controller_blob: facts.toolkit.controller_blob }, versions: facts.versions, sweep: facts.sweep, settings: facts.settings ? { state: facts.settings.state, text: facts.settings.text } : null, attention: facts.attention,
      notes: new (require('../../../repo/scripts/toolkit-controller-notes-file.cjs').ControllerNotes)(this.binding.store).line(this.transport, ms(this.now())),
      parent: { issue: this.parent, epoch: fence?.epoch ?? null, held: Boolean(fence?.holder_session), holder_prefix: fence?.holder_prefix ?? null, holder: facts.oldName, holder_unread: facts.oldUnread,
        next_epoch: fence ? fence.epoch + 1 : null },
      stop: !fence || facts.appointment ? null : { proven: Boolean(stop) && !this.stopHold(stop, this.clock()), by: this.input.ownerStop ? 'owner' : 'quiet',
        last_write: stop?.last || null, quiet_at: stop?.since ? iso(ms(stop.since) + QUIET_MS) : null, sources: stop?.sources.map(({ name, read, reason }) => ({ name, read, ...(reason ? { reason } : {}) })) || [] },
      record: null, holds: facts.holds.map(error => ({ code: error.code, detail: error.message })), work: null, asks: [], done_line: null,
    };
  }

  // What the old controller left and every row of the governance table, for the parent as it is now held. Only a
  // run that claims files a CI weakness the table shows (`claimed`): any other says nothing was written.
  owe(result, doc, facts, { claimed = false } = {}) {
    result.work = this.inherited(doc, facts);
    result.table = this.governance ? this.governance(this.repoRoot, { fileTasks: claimed }) : null;
    const commands = takeoverCommands(this);
    result.owed = takeoverWork.owedLines(result.work, { controller: this.writer.session, commands, seen: readersReady(this.binding), table: result.table?.controller || [] });
    result.steps = { ...takeoverSteps.takeoverOf(doc), lines: takeoverSteps.openLines(doc, commands) };
    const empty = this.emptySteps(result, doc).filter(id => result.steps.open.includes(id));
    result.steps.ready_made = empty.length ? commands.write(`takeover-steps --done ${empty.join(',')}`) : null;
  }

  // The steps this run has just read as empty, in order: never one it could not read, and never one the controller reads
  // itself (orientation, the CI check-up, the memory tidy) or one no hand marks (the queue numbers).
  emptySteps({ work, table, sweep }, doc) {
    const swept = sweep?.status === 'success' && ms(this.now()) - ms(sweep.at) < SWEEP_FRESH_MS;
    const empty = [...takeoverWork.emptySteps(work), ...(swept ? ['sweep'] : []), ...(swept && Array.isArray(doc.attention) && !state.openFindings(doc.attention).length ? ['findings'] : []),
      ...(table?.in_order === true && !table.controller?.length ? ['table'] : [])];
    return takeoverSteps.IDS.filter(id => empty.includes(id));
  }

  dryRun() {
    const facts = this.facts();
    const result = this.report('dry-run', facts);
    // The holder's own dry run says again what the claim's answer said after it, so a run cut off there (a
    // shell's time limit during the table check) loses nothing. Red before: the retry only said ALREADY_HOLDER.
    if (facts.holds.some(error => error.code === 'ALREADY_HOLDER')) this.owe(result, facts.doc, facts);
    if (facts.doc && facts.holds.every(error => OWNER_CODES.has(error.code))) {
      const work = this.inherited(facts.doc, facts);
      result.work = work;
      result.asks = this.asks(facts, work);
    }
    if (facts.holds.every(error => ['OLD_WRITER_ACTIVE', LANES_UNSAID].includes(error.code))) {
      try { result.record = { line: this.lineFor(facts, this.freeNumber(facts)), ready: result.ready, carrier: `comment on #${this.parent}` }; }
      catch (error) {
        if (!error.code) throw error;
        result.ready = false;
        result.holds.push({ code: error.code, detail: lateWords(error.message) });
      }
      if (result.record && !facts.appointment) {
        const unused = this.comments.find(row => { const record = this.onParent(row) && parseRecord(row.body, this.prefix); return record && !record.unused && record.controller === this.writer.session && record.from === facts.fence.epoch; });
        if (unused) result.record.unused = { comment_id: unused.id, url: this.commentUrl(unused) };
      }
    }
    return result;
  }

  apply() {
    const facts = this.facts();
    if (facts.holds.length) throw facts.holds[0];
    if (this.input.lanes) facts.settings = saveLanes(facts.settings, { local: this.settingsHome, binding: this.binding, transport: this.transport, environment: this.here.environment || process.env, lanes: this.input.lanes });
    if (facts.appointment) this.newestComments({ pages: 1, enough: () => true });
    const unused = this.unusedRecord(facts);
    let record = unused.record || this.post(facts);
    const sent = new SentClaim(record.resumed);
    try {
      record = this.verify(facts, record);
      // The record's own GitHub time is what the quiet time is measured to.
      const refused = facts.appointment ? null : this.stopHold(facts.stop, ms(record.created_at));
      if (refused) throw refused;
      record = this.settleNumber(facts, record);
      this.claim(facts, record, sent);
      const back = this.confirm(facts, record, sent);
      // First of all, so a run the host cuts off after this still has its steps named at the next turn end.
      const told = this.tell(back);
      // Only now is it known that no earlier record of this name carried a claim from this epoch.
      for (const row of unused.stale) this.markUnused(row.id);
      return this.done(facts, record, back, sent, told);
    } catch (error) {
      throw this.stopped(error, { facts, record, sent, stale: unused.stale });
    }
  }

  done(facts, record, back, sent, told) {
    const result = this.report('apply', facts);
    result.parent = { ...result.parent, epoch: back.fence.epoch, next_epoch: null, taken_from: facts.fence.epoch };
    result.record = { record_id: record.record_id, line: record.line, comment_id: record.id, url: record.url, created_at: record.created_at, author: record.login, resumed: record.resumed, ...(record.renumbered_from ? { renumbered_from: record.renumbered_from } : {}) };
    result.claim = { commit: sent.landed.commit, acting: { prefix: this.writer.prefix, session: this.writer.session } };
    facts.settings = settleSettings(facts.settings, { local: this.settingsHome, binding: this.binding, transport: this.transport, environment: this.here.environment || process.env });
    result.settings = { state: facts.settings.state, text: facts.settings.text, ...(facts.settings.unused ? { unused: facts.settings.unused } : {}) };
    // Read after the claim, so a gate the old controller assigned in its last minutes is listed too.
    this.owe(result, back, facts, { claimed: true });
    result.steps.left = takeoverSteps.leftText(facts.doc);
    result.steps.told = told !== false;
    result.next_action = `Controller: settle the steps in this order, then mark them: ${takeoverSteps.markCommands(takeoverCommands(this), result.steps.open)}. New plans and builds start only after the last mark says "Takeover done". Run reconcile (a dry run) too: it settles earlier intents by readback.`;
    result.done_line = this.doneLine(facts, result);
    return result;
  }

  // Never "Takeover done": only the last mark of its steps says that (programme-takeover-steps.cjs). It may be posted, so the
  // owner's lane number is not in it; the report's own settings line has every value.
  doneLine(facts, result) {
    const handover = require('./programme-handover.cjs').handoverUrl(this.binding.store, this.parent);
    const sources = (result.stop?.sources || []).filter(entry => !entry.read).map(entry => entry.name);
    return [`Takeover claimed, not done yet: ${this.writer.session} holds #${this.parent} at epoch ${result.parent.epoch} (was ${facts.fence.epoch}${facts.oldName ? `, ${facts.oldName}` : ''}${facts.oldUnread ? `; ${facts.oldUnread}` : ''}${sources.length ? `; not read: ${sources.join(', ')}` : ''})`,
      `record ${result.record.record_id} ${result.record.url}`, `Toolkit main ${short(facts.toolkit.main)}, Controller blob ${short(facts.toolkit.controller_blob)}`,
      facts.versions.line, `latest sweep run: ${facts.sweep.status}`, `controller settings: ${['unread', 'unreadable'].includes(facts.settings.state) ? facts.settings.text : 'kept on this computer only'}`,
      takeoverWork.gatesLine(result.work), takeoverWork.slotsLine(result.work, { lanes: false }), takeoverWork.numbersLine(result.work), `open steps: ${result.steps.open.join(', ')}`, `handover file ${handover}`, `next: ${this.input.next}`].join('; ') + '.';
  }
}

// The commit of Toolkit's default branch and the Controller's blob there, which the record names.
function readToolkit(get) {
  const { TOOLKIT_REPOSITORY } = require('../../../repo/scripts/toolkit-cloud-workflows-render.cjs');
  try {
    const head = get(`repos/${TOOLKIT_REPOSITORY}/commits/main`);
    const main = /^[0-9a-f]{40}$/.test(head.json?.sha || '') && head.status === 200 ? head.json.sha : null;
    if (!main) return { main: null, controller_blob: null, reason: unread(head.status) };
    const file = get(`repos/${TOOLKIT_REPOSITORY}/contents/repo/CONTROLLER.md?ref=${main}`);
    const blob = /^[0-9a-f]{40}$/.test(file.json?.sha || '') && file.status === 200 ? file.json.sha : null;
    return { main, controller_blob: blob, ...(blob ? {} : { reason: unread(file.status) }) };
  } catch (error) {
    if (!error.code) throw error;
    return { main: null, controller_blob: null, reason: error.code };
  }
}

// ---- the command ----------------------------------------------------------------------------

// The programme a takeover acts on, or, for a dry run where governance or the store keeps it shut, why.
function openTakeover(args, deps, openContext) {
  const input = takeoverInput(args);
  try { return { ...saidPlainly(() => openContext(args, deps)), input }; }
  catch (error) {
    // A session that cannot reach the store (a cloud one, often) claims nothing and says where to go on.
    const unreachable = /is not reachable from this cloud session|it could not be read \((?:401|403|404)\)/.test(error.message);
    const closed = STORE_CODES.has(error.code) ? new ProgrammeError('STORE_UNREACHABLE', unreachable ? `${error.message} ${STORE_HANDOFF}` : error.message) : GOVERNANCE_CODES.has(error.code) ? error : null;
    if (!closed) throw error;
    if (args.apply) throw closed;
    return { closed, input, root: args['repo-root'] || deps.repoRoot || process.cwd(), transport: deps.transport || new state.GitHubTransport({ ghPath: state.resolveExecutable('gh') }) };
  }
}

// A dry run without a programme to read: what can still be said, and the line for the evidence store.
// Where governance is off, whether off is real (`governance`) and nothing else of it.
function closedReport({ closed, input, transport, root }, git, governance) {
  const store = closed.code === 'STORE_UNREACHABLE';
  const get = path => transport.request('GET', path);
  const toolkit = readToolkit(get);
  const old = input.ownerStop ? `old writer stopped: the owner said "${input.ownerStop}"` : 'old writer: not read (no programme state)';
  const line = toolkit.controller_blob ? recordLine({ input, toolkit, old }) : null;
  const holds = [{ code: closed.code, detail: closed.message }, ...(line ? [] : [{ code: 'TOOLKIT_UNREADABLE', detail: `Toolkit main or its CONTROLLER.md could not be read (${toolkit.reason}).` }])];
  return { schema: SCHEMA, mode: 'dry-run', ready: false, repository: null, governance: { state: store ? 'ENABLED' : closed.details?.governance || 'UNREADABLE' }, account: null,
    toolkit: { main: toolkit.main, controller_blob: toolkit.controller_blob }, versions: versionsOf({ get, main: toolkit.main, chat: input.chat, git }), sweep: null, settings: null, attention: null, parent: null, stop: null, work: null, asks: [], table: closed.code === 'GITHUB_GOVERNANCE_OFF' && governance ? governance(root) : null,
    record: line && !store ? { line, ready: false, carrier: 'evidence store' } : null, holds, done_line: null };
}

function takeover(args, context, { attention, git, here, gateRecords, governance, tell } = {}) {
  if (context.closed) return closedReport(context, git, governance);
  const run = new TakeoverRun({ store: context.store, transport: context.transport, binding: context.binding, repository: context.repository, writer: context.writer, input: context.input, now: context.now, git, attention,
    settingsHome: context.settingsHome || null, here, gateRecords, chats: context.chatSigns || null, repoRoot: context.repoRoot || null, governance, tell });
  return saidPlainly(() => (args.apply ? run.apply() : run.dryRun()));
}

// The open gate chats, free lanes, queue numbers and unchecked rows of a dry run.
function workLines(work) {
  if (!work) return [];
  const { unread, unreadable, gates } = work;
  return [...(unread.gates ? [`Open gate chats: not read (${unread.gates}): run this dry run again before you ask the owner or apply`]
    : [`Open gate chats the old controller leaves: ${gates.length || (unreadable.length ? 'none in the documents read' : 'none')}`, ...gates.map(gate => `- ${gate.line()}`),
      ...(unreadable.length ? [`Task documents that could not be read, so their gates are not listed: ${unreadable.map(issue => `#${issue}`).join(', ')}`] : [])]),
    takeoverWork.slotsLine(work).replace(/^f/, 'F'), takeoverWork.numbersLine(work).replace(/^q/, 'Q'), ...(unread.gates ? [] : takeoverWork.looseLines(work)), `${takeoverWork.MERGE_OKS}.`, ...work.rows];
}

// What a takeover says about governance, from its own read (repo/scripts/toolkit-governance-takeover.cjs): one
// line where everything is in order, else Toolkit's own text for the owner, with nothing changed by it.
function tableLines(table) {
  if (!table) return [];
  if (table.in_order || table.state === 'not-read' || table.state === 'undecided') return [table.text];
  return ['', 'For the owner, at the very end of your takeover message, exactly as printed between the two rules. It is Toolkit\'s own question: nothing changes without the owner\'s reply, and you never answer it.', '---', table.text, '---',
    ...(table.agents ? [table.agents] : []), ...(table.answer ? [table.answer] : [])];
}

// The governance check as its own process, the same read `toolkit governance` makes: a read that did not
// finish is said as not read, never as fine.
function governanceCheck(root, { fileTasks = false } = {}) {
  const script = path.join(TOOLKIT_ROOT, 'repo', 'scripts', 'toolkit-governance.cjs');
  const done = require('node:child_process').spawnSync(process.execPath, [script, 'takeover-check', ...(fileTasks ? ['--file-tasks'] : [])], { cwd: root || process.cwd(), encoding: 'utf8', timeout: CHECK_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true, shell: false });
  try {
    const value = JSON.parse(String(done.stdout || '').trim().split(/\r?\n/).at(-1));
    if (typeof value.text === 'string' && typeof value.state === 'string') return value;
  } catch { /* said as not read below */ }
  return { state: 'not-read', in_order: false, controller: [], text: 'Governance table: not read, because its check did not finish. Nothing here says it is in order: read it again with toolkit governance.' };
}

// The takeover's steps, as the claim and the holder's dry run print them.
function stepText(steps) {
  if (!steps) return '';
  const said = steps.kept === 'older' ? [`Steps: ${takeoverSteps.OLDER}.`] : steps.kept === 'none' ? [] : steps.open.length ? ['Steps still open, in this order:', ...steps.lines] : ['Takeover done: every step is settled.'];
  return [...(steps.left ? [`${steps.left}.`] : []), ...said, ...(steps.told === false ? ['The turn-end check on this computer could not be told of these steps, so it may not name them: this list is the one that counts.'] : [])].map(line => `${line}\n`).join('');
}

function formatTakeover(result) {
  const { parent, stop, record } = result;
  const owed = `${result.notes ? `${result.notes}\n` : ''}${stepText(result.steps)}${result.owed?.length ? `Owed now, in the same order:\n${result.owed.map(line => `- ${line}`).join('\n')}\n` : ''}${result.work ? `${result.work.rows.join('\n')}\n` : ''}${result.steps?.ready_made ? `Read as empty just now, so mark them: ${result.steps.ready_made}\n` : ''}`;
  const table = tableLines(result.table).map(line => `${line}\n`).join('');
  // Not in the done line, which may be posted: a copy may name another repository.
  if (result.done_line) return `${result.done_line}\n${result.settings?.unused ? `Controller settings: ${result.settings.text.includes('made from Toolkit\'s default') ? 'made from Toolkit\'s default; ' : ''}${result.settings.unused}.\n` : ''}${owed}${result.next_action}\n${table}`;
  if (result.owed) return `${result.holds.map(entry => `${entry.code}: ${entry.detail}`).join('\n')}\nNothing was written. Parent #${parent.issue} is at epoch ${parent.epoch}; ${takeoverWork.gatesLine(result.work)}; ${takeoverWork.slotsLine(result.work)}.\n${owed}${table}`;
  const missed = (stop?.sources || []).filter(entry => !entry.read).map(entry => `${entry.name} (${entry.reason})`);
  const lines = [`Takeover dry run${result.repository ? ` of ${result.repository.name} (default branch ${result.repository.default_branch ?? 'not read'})` : ''}: ${result.ready ? 'ready' : 'not ready'}. Nothing was written.`,
    `Governance: ${result.governance.state}`, ...tableLines(result.table),
    ...(result.account ? [`Account: ${result.account.login || 'not read'} (${result.account.permission})`] : []),
    `Toolkit main ${result.toolkit.main || 'not read'}; CONTROLLER.md blob ${result.toolkit.controller_blob || 'not read'}`,
    `Versions: ${result.versions.line.slice('versions: '.length)}`,
    ...(result.notes ? [result.notes] : []),
    ...(result.settings ? [`Controller settings: ${result.settings.text}`] : []),
    ...(result.sweep ? [`Latest sweep run: ${result.sweep.status}${result.sweep.url ? ` (${result.sweep.url})` : ''}`] : []),
    ...(parent?.epoch === null || !parent ? [] : [`Parent #${parent.issue}: epoch ${parent.epoch}, ${parent.held ? `held by ${parent.holder || `a ${parent.holder_prefix} controller${parent.holder_unread ? `; ${parent.holder_unread}` : ' no earlier record names'}`}` : 'held by nobody'}; a takeover makes it epoch ${parent.next_epoch}`]),
    ...(stop?.last_write ? [`Old controller's last own write: ${stop.last_write.what} at ${stop.last_write.at} (${stop.last_write.url})`] : []),
    ...(stop ? [`Stop: ${stop.proven ? `proven (${stop.by === 'owner' ? 'the owner\'s words' : 'quiet for 10 minutes'})` : `not proven yet${stop.quiet_at ? `; quiet for 10 minutes at ${stop.quiet_at}` : ''}`}${missed.length ? `; not read: ${missed.join(', ')}` : ''}`] : []),
    ...workLines(result.work),
    ...result.holds.map(entry => `Hold ${entry.code}: ${entry.detail}`),
    ...formatAsks(result.asks, Boolean(result.work?.unread.gates)),
    ...(record ? ['', `Record (${record.carrier}${record.unused ? `; an unused one is already there: ${record.unused.url}` : ''}):`, record.line] : [])];
  return `${lines.join('\n')}\n`;
}

module.exports = Object.freeze({ SCHEMA, QUIET_MS, TakeoverRun, takeoverInput, versionsOf, recordLine, parseRecord, claimStanding, nextName, openTakeover, takeover, formatTakeover, settleSettings, ownerSettings, governanceCheck });
