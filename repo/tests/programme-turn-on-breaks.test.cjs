'use strict';

// The break list of #1808 rows 91, 92, 389 and 390: every place in the change that calls a closed task older than governance or
// newer, lets its finding be settled for good or offers that, says the governance App is not set up, leaves rows to it, or clears
// SWEEP_STUCK, each with inputs that meet its condition as coded and must still be reopened, refused, left alone or said.
// `expected` was written before the run. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const test = require('node:test');
const { HOUR, NOW, ON, at, closedTasks, newPage, replacePage, state, unticked } = require('./support/programme-turn-on-fixture.cjs');

const MINUTE = 1 / 60;
const said = (report, code) => (report?.holds || []).filter(hold => hold.code === code).length;
// What became of a closed task: reopened, or closed with or without its finding, and how often the pass said it could not read.
const fate = (fx, report, issue = 380) => [fx.stateOf(issue) === 'open' ? `reopened, ${fx.notices(issue)} notice` : `closed, ${fx.listed(issue) ? 'listed' : 'not listed'}`,
  ...(said(report, 'GOVERNANCE_START_UNREAD') ? [`unread said ${said(report, 'GOVERNANCE_START_UNREAD')}`] : [])].join(', ');
const once = (close, versions) => { const fx = closedTasks({ 380: close }, versions); return fate(fx, fx.pass()); };
const history = answer => fx => fx.github.intercept(call => (call.path === 'graphql' && call.body.query.includes('programmeFileHistory') && fx.failing !== false ? answer : undefined));
const secondPage = (fx, answer) => fx.github.intercept(call => (call.path === 'graphql' && call.body.query.includes('programmeFileHistory') && call.body.variables.after ? answer : undefined));
const refused = history({ status: 502, json: { message: 'Bad gateway' } });
const OFF_ON = [{ pr: 300, at: at(ON, -48) }, { pr: 301, at: at(ON, -24), on: false }, { pr: 302, at: ON }];
const FIRST_OFF = { root: true, on: false, at: at(ON, -999) };
const LANE = { base: 'batch/lanes' };
// A turn-off made in a branch before the first turn-on, which reached the default branch through another branch after it.
const LANE_OFF = [{ pr: 300, at: at(ON, -9) }, { pr: 301, at: at(ON, -5), on: false, committed: at(ON, -12), landed: at(ON, -4), ...LANE }, { pr: 302, at: ON }];
// A turn-off made late and a turn-on made early, both through other branches: by their dates governance is off now.
const LANES_CROSSED = [{ pr: 300, at: at(ON, -9) }, { pr: 301, at: at(ON, -5), on: false, committed: at(ON, -5), ...LANE }, { pr: 302, at: ON, committed: at(ON, -7), ...LANE }];
// Ten versions an hour apart, the first eleven hours before ON, and a turn-off that landed between the sixth and the seventh.
const REWRITTEN = [...Array.from({ length: 10 }, (_, i) => ({ pr: 310 + i, at: at(ON, i - 11) })), { pr: 330, at: at(ON, -20), on: false, landed: at(ON, -5.5), ...LANE }];
const compared = answer => fx => fx.github.intercept(call => (call.path.includes('/compare/') ? answer : undefined));
// Closes the task an hour after the time the last pass kept, and reads it two hours after that time.
const closedAfterKept = (fx, issue) => { const kept = Date.parse(fx.kept().at); close(fx, issue, new Date(kept + HOUR).toISOString()); fx.github.clock = Math.max(fx.github.clock, kept + 2 * HOUR); return fate(fx, fx.pass(), issue); };
const PUSHED = [{ root: true, on: false, at: at(ON, -999) }, { at: ON }];
const close = (fx, issue, closed) => Object.assign(fx.github.issues.get(issue), { state: 'closed', state_reason: 'completed', closed_at: closed, updated_at: fx.github.tick() });
const answer = (fx, issue = 316, reason = 'closed long before; its rows were never ticked') => {
  const { error } = fx.run(['dispose', '--finding', fx.listed(issue).id, '--reason', reason]);
  return error ? error.code : fx.listed(issue) ? 'still listed' : 'settled';
};
// The next step the controller is shown for a closed task's finding, and what comes of the dispose it offers.
const offered = (fx, issue) => {
  const found = fx.run(['attention'], { writer: false }).result.findings.find(entry => entry.code === 'CLOSED_ROWS_UNTICKED' && entry.issue === issue);
  if (!found) return 'not listed';
  return found.next_action.includes(`dispose --finding ${found.id} `) ? `offered, ${answer(fx, issue)}` : /\bdispose/.test(found.next_action) ? 'offered with no command' : 'not offered';
};
const old = (extra = {}, versions) => { const fx = closedTasks({ 316: at(ON, -99), ...extra }, versions); fx.pass(); return fx; };

// What a computer's run did with the archive: how many comments it posted, and what it says.
const archive = (f, report) => [`${f.archives().length} posted`, ...(said(report, 'ARCHIVE_APP_UNREAD') ? [`unread said ${said(report, 'ARCHIVE_APP_UNREAD')}`] : []), ...(report.archive_unread ? ['told, not held'] : []), ...(f.stuck() ? ['stuck said'] : []),
  ...(f.archives().length ? [] : [f.finished().every(issue => f.shows(issue)) ? 'rows on the page' : 'rows lost'])].join(', ');
const local = (app, change = () => {}) => { const f = newPage({ app }); change(f); return archive(f, f.local()); };
const failing = (route, status = 403) => f => f.github.intercept(call => (call.method === 'GET' && call.path.includes(route) && f.failing !== false ? { status, json: { message: 'Refused' } } : undefined));
const limited = f => f.github.intercept(call => (call.method === 'GET' && call.path.includes('actions/secrets') ? { status: 403, json: { message: 'API rate limit exceeded for user ID 1.' } } : undefined));
const both = (...changes) => f => { for (const change of changes) change(f); };
const SET = { at: at(NOW, -1), last: at(NOW, -1) };
const app = { variables: [{ name: 'TOOLKIT_GOVERNANCE_APP_CLIENT_ID', created_at: at(NOW, -1) }], secrets: [{ name: 'TOOLKIT_GOVERNANCE_APP_PRIVATE_KEY', created_at: at(NOW, -1) }] };
const organisation = (own, shared) => f => { f.github.repos.get('example.test/app').owner.type = 'Organization'; Object.assign(f.github.sweepApp, { file: true, variables: [], secrets: [], ...own, organization: { variables: [], secrets: [], ...shared } }); };
// A page the App has archived, one of whose open tasks finishes afterwards.
const written = (set = {}) => { const f = newPage({ app: SET }); f.cloud(); f.retire(); f.github.setUpSweepApp({ ...SET, ...set }); return f; };
// What a reader makes of an answer from gh, as the product's own transport reads it: `body` after HTTP 200.
const graphql = (body, read) => { try { return `read as ${JSON.stringify(read(new state.GitHubTransport({ ghPath: 'gh', run: () => ({ status: 0, stdout: `HTTP/2.0 200 OK\r\nDate: x\r\n\r\n${body}`, stderr: '' }) })))}`; } catch (error) { return error.code || error.name; } };
const ask = transport => transport.graphql('query { x }', { owner: 'a', name: 'b' });
const queued = { pass: 1, since: null, queue: [], canRead: () => true, record: null };

const TABLE = {
  'a task is called older than governance': [
    ['closed a minute after the turn-on', () => once(at(ON, MINUTE)), 'reopened, 1 notice'],
    ['closed after the turn-on and before the file was rewritten twice', () => once(at(ON, 1), [{ pr: 300, at: ON }, { pr: 301, at: at(ON, 5) }, { pr: 302, at: at(ON, 9) }]), 'reopened, 1 notice'],
    ['closed before a version nobody can parse and its repair', () => once(at(ON, 1), [{ pr: 300, at: ON }, { pr: 301, at: at(ON, 5), text: '{ "governance":' }, { pr: 302, at: at(ON, 9) }]), 'reopened, 1 notice'],
    ['governance on from the first commit', () => once(at(ON, 1), [{ root: true, at: ON }]), 'reopened, 1 notice'],
    ['a second, older one listed in the same pass', () => { const fx = closedTasks({ 316: at(ON, -99), 380: at(ON, 1) }); return fate(fx, fx.pass()); }, 'reopened, 1 notice'],
    ['closed after a pass kept the time', () => { const fx = old({ 380: at(ON, -1) }); close(fx, 380, at(ON, 3)); return fate(fx, fx.pass()); }, 'reopened, 1 notice'],
    ['closed an hour after a pass kept the time of a direct push, read two hours after it', () => closedAfterKept(old({ 380: at(ON, -1) }, PUSHED), 380), 'reopened, 1 notice'],
    ['closed between the turn-on and two rewrites, one version a page', () => { const fx = closedTasks({ 380: at(ON, 1) }, [{ pr: 300, at: ON }, { pr: 301, at: at(ON, 5) }, { pr: 302, at: at(ON, 9) }]); fx.github.programmePage = 1; return fate(fx, fx.pass()); }, 'reopened, 1 notice'],
    ['turned on through another branch, rewritten by a pull request, closed after that', () => once(at(ON, 6), [FIRST_OFF, { pr: 300, at: ON, landed: at(ON, 1), ...LANE }, { pr: 301, at: at(ON, 5) }]), 'reopened, 1 notice'],
    ['turned on before the default branch was renamed, rewritten since, closed after that', () => once(at(ON, 6), [FIRST_OFF, { pr: 300, at: ON, base: 'master' }, { pr: 301, at: at(ON, 5) }]), 'reopened, 1 notice'],
    ['turned on through another branch, closed after a pass kept the time', () => closedAfterKept(old({ 380: at(ON, -1) }, [FIRST_OFF, { pr: 300, at: ON, ...LANE }]), 380), 'reopened, 1 notice'],
    ['off and on through two branches in crossed order, closed after a pass kept the time', () => closedAfterKept(old({ 380: at(ON, -1) }, LANES_CROSSED), 380), 'reopened, 1 notice'],
    ['a turn-off pushed long before the pull request that turned it on', () => once(at(ON, 1), [FIRST_OFF, { at: at(ON, -500), on: false }, { pr: 300, at: ON }]), 'reopened, 1 notice'],
    ['rewritten ten times, a turn-off through another branch among them, closed after the next one', () => once(at(ON, -4.5), REWRITTEN), 'reopened, 1 notice'],
    ['a kept time nobody can read', () => { const fx = closedTasks({ 380: at(ON, 1) }); fx.keep({ at: 'soon', commit: 'x' }); return fate(fx, fx.pass()); }, 'reopened, 1 notice'],
  ],
  'a task is called newer than governance': [
    ['closed in the same minute', () => once(at(ON, MINUTE / 6)), 'closed, listed'],
    ['closed after the commit was made and before it was merged', () => once(at(ON, -MINUTE * 10)), 'closed, listed'],
    ['closed while governance was off in between', () => once(at(ON, -5), OFF_ON), 'closed, listed'],
    ['the same, after an earlier pass kept the first turn-on', () => {
      const fx = closedTasks({ 316: at(ON, -99) }, OFF_ON.slice(0, 1)); fx.pass(); for (const version of OFF_ON.slice(1)) fx.github.addProgrammeVersion(version);
      close(fx, 316, at(ON, -5)); return fate(fx, fx.pass(), 316);
    }, 'closed, listed'],
    ['turned off by an old branch that merged late', () => once(at(ON, -5), [{ pr: 301, at: at(ON, -24), on: false, committed: at(ON, -99) }, { pr: 300, at: at(ON, -48) }, { pr: 302, at: ON }]), 'closed, listed'],
    ['the file deleted and put back', () => once(at(ON, -5), [{ pr: 300, at: at(ON, -48) }, { pr: 301, at: at(ON, -24), text: null }, { pr: 302, at: ON }]), 'closed, listed'],
    ['turned off through another branch by a commit older than the first turn-on', () => once(at(ON, -2), LANE_OFF), 'closed, listed'],
    ['the same, after an earlier pass kept the first turn-on', () => {
      const fx = closedTasks({ 316: at(ON, -99) }, LANE_OFF.slice(0, 1)); fx.pass(); for (const version of LANE_OFF.slice(1)) fx.github.addProgrammeVersion(version);
      close(fx, 316, at(ON, -2)); return fate(fx, fx.pass(), 316);
    }, 'closed, listed'],
    ['turned off by a push whose commit is older than the first turn-on', () => once(at(ON, -2), [{ pr: 300, at: at(ON, -9) }, { at: at(ON, -4), on: false, committed: at(ON, -12) }, { pr: 302, at: ON }]), 'closed, listed'],
    ['off and on again by pushes with old commits, after a pass kept the time of a push', () => {
      const fx = old({ 380: at(ON, -1) }, PUSHED), kept = Date.parse(fx.kept().at), later = hours => new Date(kept + hours * HOUR).toISOString();
      fx.github.addProgrammeVersion({ at: later(1), on: false, committed: at(ON, -3) }); fx.github.addProgrammeVersion({ at: later(3), committed: at(ON, -2) });
      close(fx, 380, later(2)); fx.github.clock = kept + 4 * HOUR; return fate(fx, fx.pass());
    }, 'closed, listed'],
    ['rewritten ten times, a turn-off through another branch among them, closed before the next one', () => once(at(ON, -5.2), REWRITTEN), 'closed, listed'],
    ['a kept commit GitHub no longer has, with a turn-off that has no time', () => {
      const fx = closedTasks({ 380: at(ON, 2) }, [FIRST_OFF, { at: at(ON, -500), on: false }, { at: ON }]); fx.keep({ at: at(ON, 1), commit: 'e'.repeat(40) });
      compared({ status: 404, json: { message: 'Not Found' } })(fx); return fate(fx, fx.pass());
    }, 'closed, listed'],
    ['turned on through another branch, closed between its merge and the first pass', () => once(at(ON, 1), [FIRST_OFF, { pr: 300, at: ON, ...LANE }]), 'closed, listed'],
    ['off and on through two branches in crossed order', () => once(at(ON, 1), LANES_CROSSED), 'closed, listed'],
    ['turned off by a merge whose own branch had it on', () => once(at(ON, -5), [{ pr: 300, at: at(ON, -48) }, { pr: 301, at: at(ON, -24), merged: false }, { pr: 302, at: ON }]), 'closed, listed'],
    ['on from a first commit older than the repository', () => { const fx = closedTasks({ 380: at(ON, 1) }, [{ root: true, at: ON }]); fx.github.programmeCreatedAt = at(ON, 5); return fate(fx, fx.pass()); }, 'closed, listed'],
    ['turned on by a push with no pull request', () => once(at(ON, 1), PUSHED), 'closed, listed'],
    ['turned on by a pull request into another branch', () => once(at(ON, 1), [{ root: true, on: false, at: at(ON, -999) }, { pr: 300, at: ON, base: 'next' }]), 'closed, listed'],
  ],
  'a pass that could not read the history reopens nothing': [
    ['refused', () => { const fx = closedTasks({ 380: at(ON, 1) }); refused(fx); return fate(fx, fx.pass()); }, 'closed, listed, unread said 1'],
    ['refused, and a second newer task beside it', () => { const fx = closedTasks({ 380: at(ON, 1), 381: at(ON, 2) }); refused(fx); const report = fx.pass(); return [fate(fx, report), fate(fx, report, 381)].join('; '); }, 'closed, listed, unread said 1; closed, listed, unread said 1'],
    ['refused, then read by the next pass', () => { const fx = closedTasks({ 380: at(ON, 1) }); refused(fx); fx.pass(); fx.failing = false; return fate(fx, fx.pass()); }, 'reopened, 1 notice'],
    ['refused after the time was kept', () => { const fx = old({ 380: at(ON, -1) }); close(fx, 380, at(ON, 3)); refused(fx); return fate(fx, fx.pass()); }, 'closed, listed, unread said 1'],
    ['an answer with no history', () => { const fx = closedTasks({ 380: at(ON, 1) }); history({ status: 200, json: { data: { repository: null } } })(fx); return fate(fx, fx.pass()); }, 'closed, listed, unread said 1'],
    ['an empty answer', () => { const fx = closedTasks({ 380: at(ON, 1) }); history({ status: 200, json: null })(fx); return fate(fx, fx.pass()); }, 'closed, listed, unread said 1'],
    ['an empty answer, then read by the next pass', () => { const fx = closedTasks({ 380: at(ON, 1) }); history({ status: 200, json: null })(fx); fx.pass(); fx.failing = false; return fate(fx, fx.pass()); }, 'reopened, 1 notice'],
    ['the order of two versions refused', () => { const fx = closedTasks({ 380: at(ON, -2) }, LANE_OFF); compared({ status: 502, json: {} })(fx); return fate(fx, fx.pass()); }, 'closed, listed, unread said 1'],
    ['the order of two versions answered empty', () => { const fx = closedTasks({ 380: at(ON, -2) }, LANE_OFF); compared({ status: 200, json: null })(fx); return fate(fx, fx.pass()); }, 'closed, listed, unread said 1'],
    ['the order of two versions not found', () => { const fx = closedTasks({ 380: at(ON, -2) }, LANE_OFF); compared({ status: 404, json: {} })(fx); return fate(fx, fx.pass()); }, 'closed, listed, unread said 1'],
    ['off now through another branch, by a commit older than the turn-on', () => once(at(ON, 1), [{ pr: 300, at: ON }, { pr: 301, at: at(ON, 2), on: false, committed: at(ON, -8), ...LANE }]), 'closed, listed, unread said 1'],
    ['a file on the default branch nobody can parse now', () => once(at(ON, 1), [{ pr: 300, at: ON }, { pr: 301, at: at(ON, 5), text: '{ "governance":' }]), 'closed, listed, unread said 1'],
    ['a second page with no history', () => { const fx = closedTasks({ 380: at(ON, 1) }, [{ pr: 300, at: ON }, { pr: 301, at: at(ON, 5) }]); fx.github.programmePage = 1; secondPage(fx, { status: 200, json: { data: { repository: null } } }); return fate(fx, fx.pass()); }, 'closed, listed, unread said 1'],
    ['a default branch that says off', () => once(at(ON, 1), [{ pr: 300, at: ON }, { pr: 301, at: at(ON, 5), on: false }]), 'closed, listed, unread said 1'],
    ['no version at all', () => once(at(ON, 1), []), 'closed, listed, unread said 1'],
  ],
  'a closed task is offered a dispose': [
    ['closed after the turn-on, its history refused', () => { const fx = closedTasks({ 380: at(ON, 1) }); refused(fx); fx.pass(); return offered(fx, 380); }, 'not offered'],
    ['closed after the turn-on, beside an older one', () => { const fx = old({ 380: at(ON, -1) }); close(fx, 380, at(ON, 3)); refused(fx); fx.pass(); return `${offered(fx, 380)}; ${offered(fx, 316)}`; }, 'not offered; offered, settled'],
    ['no kept time to go by', () => { const fx = old(); fx.keep(null); return offered(fx, 316); }, 'not offered'],
    ['the task reopened by hand', () => { const fx = old(); Object.assign(fx.github.issues.get(316), { state: 'open', state_reason: 'reopened', closed_at: null, updated_at: fx.github.tick() }); fx.pass(); return offered(fx, 316); }, 'not listed'],
    ['the refusal for a newer close', () => { const fx = old({ 380: at(ON, -1) }); close(fx, 380, at(ON, 3)); refused(fx); fx.pass(); return /\bdispose and a reason/.test(fx.run(['dispose', '--finding', fx.listed(380).id, '--reason', 'old']).error.message) ? 'offered' : 'not offered'; }, 'not offered'],
    ['closed before the turn-on', () => offered(old(), 316), 'offered, settled'],
  ],
  'a finding of an old close is settled for good': [
    ['the old one itself', () => answer(old()), 'settled'],
    ['one closed after the turn-on', () => { const fx = old({ 380: at(ON, 1) }); close(fx, 380, at(ON, 2)); fx.github.issues.get(380).body = unticked; fx.binding.min_toolkit = '3.200.0'; fx.pass(); return answer(fx, 380); }, 'FINDING_NO_DISPOSE'],
    ['the history not read', () => { const fx = old(); fx.keep(null); refused(fx); return answer(fx); }, 'GH_GRAPHQL_FAILED'],
    ['the task not read', () => { const fx = old(); fx.github.intercept(call => (/issues\/316$/.test(call.path) ? { status: 404, json: {} } : undefined)); return answer(fx); }, 'ISSUE_MISSING'],
    ['the task reopened by hand since', () => { const fx = old(); fx.github.issues.get(316).state = 'open'; return answer(fx); }, 'FINDING_NO_DISPOSE'],
    ['with no reason', () => answer(old(), 316, ' '), 'USAGE'],
    ['closed after a direct push whose time no pass has kept', () => { const fx = old({ 380: at(ON, 1) }, PUSHED); fx.keep(null); return answer(fx, 380); }, 'GOVERNANCE_START_UNREAD'],
    ['closed before the commit of such a push', () => { const fx = old({}, PUSHED); fx.keep(null); return answer(fx); }, 'settled'],
    ['closed while a turn-off may still have been on its way', () => { const fx = closedTasks({ 316: at(ON, -2) }, LANE_OFF); fx.pass(); fx.keep(null); return answer(fx); }, 'GOVERNANCE_START_UNREAD'],
    ['settled, then closed again after the turn-on', () => { const fx = old(); answer(fx); close(fx, 316, at(ON, 4)); return fate(fx, fx.pass(), 316); }, 'reopened, 1 notice'],
    ['settled, and the next pass', () => { const fx = old(); answer(fx); fx.pass(); return fx.listed(316) ? 'listed again' : fx.stateOf(316); }, 'closed'],
  ],
  'the App is said not to be set up, so a computer archives': [
    ['its variable and secret shared by the organisation', () => local(null, organisation({}, app)), '0 posted, rows on the page'],
    ['its variable here, its secret shared', () => local(null, organisation({ variables: app.variables }, { secrets: app.secrets })), '0 posted, rows on the page'],
    ['its secrets not for this sign-in to list', () => local(SET, failing('actions/secrets')), '0 posted, told, not held, rows on the page'],
    ['neither list for this sign-in to read, and no App', () => local({ ...SET, variable: false, secret: false }, both(failing('actions/secrets'), failing('actions/variables'))), '0 posted, told, not held, rows on the page'],
    ['its variable shared by the organisation, no secret for this sign-in to list', () => local(null, both(organisation({}, app), failing('-secrets'), failing('actions/secrets'))), '0 posted, told, not held, rows on the page'],
    ['no variable here, the shared ones not for this sign-in to list', () => local(null, both(organisation({}, app), failing('organization-variables'))), '0 posted, told, not held, rows on the page'],
    ['its secrets not read once', () => local(SET, failing('actions/secrets', 502)), '0 posted, unread said 1, rows on the page'],
    ['its secrets refused by the rate limit', () => local(SET, limited), '0 posted, unread said 1, rows on the page'],
    ['its variables not read, no secret for this sign-in to list', () => local(SET, both(failing('actions/variables', 502), failing('actions/secrets'))), '0 posted, unread said 1, rows on the page'],
    ['its secrets refused, its variables not read', () => local(SET, both(failing('actions/variables'), failing('actions/secrets', 502))), '0 posted, unread said 1, rows on the page'],
    ['its workflow file not readable', () => local(SET, failing('contents/.github/workflows/', 502)), '0 posted, unread said 1, rows on the page'],
    ['more variables than one page shows', () => local({ ...SET, variable: false }, f => f.github.intercept(call => (call.path.includes('actions/variables') ? { status: 200, json: { total_count: 101, variables: [] } } : undefined))), '0 posted, unread said 1, rows on the page'],
    ['the owner of the repository not readable', () => local(null, f => { f.github.setUpSweepApp({ ...SET, secret: false }); f.github.intercept(call => (call.path === 'repos/example.test/app' ? { status: 500, json: {} } : undefined)); }), '0 posted, unread said 1, rows on the page'],
    ['set up after an earlier local run archived', () => { const f = newPage({ app: null }); f.local(); f.retire(); f.github.setUpSweepApp(SET); const report = f.local(); return `${archive(f, report)}, ${f.edits().length} edited`; }, '1 posted, 0 edited'],
    ['not read once, then read by the next run', () => { const f = newPage({ app: SET }); failing('actions/variables')(f); f.local(); f.failing = false; return archive(f, f.local()); }, '0 posted, rows on the page'],
    // Really not set up: a computer archives, as before.
    ['the workflow file alone', () => local({ ...SET, variable: false, secret: false }), '1 posted'],
    ['no variable, and no secret for this sign-in to list', () => local({ ...SET, variable: false, secret: false }, failing('actions/secrets')), '1 posted'],
    ['no variable here or shared, and no secret for this sign-in to list', () => local(null, both(organisation({}, {}), failing('actions/secrets'), failing('-secrets'))), '1 posted'],
    ['a variable with no secret', () => local({ ...SET, secret: false }), '1 posted'],
    ['a variable and secret with no workflow file', () => local({ ...SET, file: false }), '1 posted'],
    ['an evidence store of another owner', () => local(SET, f => { f.binding.store = { ...f.binding.store, repository: 'other.test/store' }; }), '1 posted'],
  ],
  'a failed read is said and the pass goes on, though the whole pass was stopped': [
    ['while the turn-on time is read', () => { const fx = closedTasks({ 380: at(ON, 1) }); return stopped(fx, 'programmeFileHistory', () => fx.pass(), () => fx.stateOf(380)); }, 'PASS_LOCK_LOST, closed'],
    ['on a second question about it', () => { const fx = old({ 380: at(ON, -1) }); close(fx, 380, at(ON, 3)); return stopped(fx, 'programmeFileHistory', () => fx.pass(), () => fx.stateOf(380)); }, 'PASS_LOCK_LOST, closed'],
    ['while the App\'s variable is read', () => { const f = newPage({ app: SET }); return stopped(f, 'actions/variables', f.local, () => `${f.archives().length} posted`); }, 'PASS_LOCK_LOST, 0 posted'],
    ['while its last runs are read', () => { const f = newPage({ app: SET }); return stopped(f, 'actions/workflows/', f.local, () => `${f.archives().length} posted`); }, 'PASS_LOCK_LOST, 0 posted'],
  ],
  'an answer with no data is read as an answer': [
    ['an empty answer', () => graphql('', ask), 'GH_GRAPHQL_FAILED'],
    ['an answer cut off', () => graphql('{"data":{"repo', ask), 'GH_GRAPHQL_FAILED'],
    ['an answer whose data is null, with no error', () => graphql('{"data":null}', ask), 'GH_GRAPHQL_FAILED'],
    ['an empty answer to the read of one pull request', () => graphql('', transport => new state.ProgrammeGraphReader({ transport, repository: 'a/b' }).pullRequest(7)), 'GH_GRAPHQL_FAILED'],
    ['an empty answer to the read of a page before it is drawn', () => graphql('', transport => replacePage({ transport, repository: 'a/b', issue: 7, before: 'a', next: 'b', stops: new Set() }).outcome), 'read as "NOT_DONE"'],
    ['an answer with data', () => graphql('{"data":{"x":1}}', ask), 'read as {"x":1}'],
  ],
  'rows wait for the App with nothing said': [
    ['its sweep last ended well over a day ago', () => local({ at: at(NOW, -200), last: at(NOW, -25) }), '0 posted, stuck said, rows on the page'],
    ['it was set up over a day ago and no sweep ended well', () => local({ at: at(NOW, -25), last: null }), '0 posted, stuck said, rows on the page'],
    ['its only good run was on another branch', () => local({ at: at(NOW, -25), last: at(NOW, -1) }, f => { f.github.sweepApp.runs[0].head_branch = 'try'; }), '0 posted, stuck said, rows on the page'],
    ['its last good run over a day ago, and a red one since', () => local({ at: at(NOW, -200), last: at(NOW, -25) }, f => { f.github.sweepApp.runs.unshift({ id: 2, conclusion: 'failure', updated_at: at(NOW, -1) }); }), '0 posted, stuck said, rows on the page'],
    ['its runs not for this sign-in to list', () => local(SET, failing('actions/workflows/')), '0 posted, told, not held, rows on the page'],
    ['its runs not read once', () => local(SET, failing('actions/workflows/', 502)), '0 posted, unread said 1, rows on the page'],
    ['a page it wrote, and it is gone since', () => { const f = written({ variable: false, secret: false }); return archive(f, f.local()); }, '1 posted, stuck said'],
    ['a page it wrote, and its state not readable', () => { const f = written(); failing('actions/secrets')(f); return archive(f, f.local()); }, '1 posted, told, not held'],
    ['a page it wrote, its sweep quiet for two days', () => { const f = written({ at: at(NOW, -200), last: at(NOW, -48) }); return archive(f, f.local()); }, '1 posted, stuck said'],
    // New or at work: nothing to say yet.
    ['set up an hour ago, no run yet', () => local({ at: at(NOW, -1), last: null }), '0 posted, rows on the page'],
  ],
  'SWEEP_STUCK is cleared': [
    ['a sweep that could not read the App\'s runs', () => { const f = quiet(); failing('actions/workflows/')(f); f.local({ queued }); return f.stuck() ? 'open' : 'cleared'; }, 'open'],
    ['a sweep that could not read the App\'s secrets', () => { const f = quiet(); failing('actions/secrets')(f); f.local({ queued }); return f.stuck() ? 'open' : 'cleared'; }, 'open'],
    ['a sweep while the App is still quiet', () => { const f = quiet(); f.local({ queued }); return f.stuck() ? 'open' : 'cleared'; }, 'open'],
    ['a run that is no sweep, once the App is back', () => { const f = quiet(); f.github.setUpSweepApp(SET); f.local(); return f.stuck() ? 'open' : 'cleared'; }, 'open'],
    ['a sweep once the App is back', () => { const f = quiet(); f.github.setUpSweepApp(SET); f.local({ queued }); return f.stuck() ? 'open' : 'cleared'; }, 'cleared'],
  ],
};
function stopped(f, read, run, then) {
  f.github.intercept(call => { if (`${call.path} ${call.body?.query || ''}`.includes(read)) throw Object.assign(new Error('Another pass took over'), { code: 'PASS_LOCK_LOST' }); });
  try { run(); return `went on, ${then()}`; } catch (error) { return `${error.code}, ${then()}`; }
}
function quiet() { const f = newPage({ app: { at: at(NOW, -200), last: at(NOW, -25) } }); f.local(); return f; }

for (const [place, inputs] of Object.entries(TABLE)) for (const [input, run, expected] of inputs) test(`${place}: ${input}`, () => { assert.equal(run(), expected); });
test('every place has at least four inputs', () => { for (const inputs of Object.values(TABLE)) assert.ok(inputs.length >= 4); });
