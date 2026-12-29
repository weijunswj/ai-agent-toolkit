'use strict';

// Who writes the programme page's archive comments in this run. One writer: where the governance App's sweep archives
// the page, only that sweep posts or edits them, or the page gets every part twice (#1808 row 92). A computer's run
// then draws the page from the parts already there and leaves the rest on it.
//
// SweepApp says whether that App is set up for a repository, before it has posted anything too. Set up means all of:
// the binding is one the cloud sweep runs on (sweepStore), the sweep's workflow file is on the default branch, and the
// App's variable and secret are both listed for the repository, its own or its organisation's. The file alone proves
// nothing: setup copies it before the App is made, and its runs then end green with a warning and archive nothing.
// A read that fails says neither yes nor no.
//
// ArchiveTurn decides one run with it, and tells the controller when parts wait and nobody comes for them: the App's
// sweep has ended no run well for SWEEP_QUIET_MS, or the App is no longer set up for a page it writes (SWEEP_STUCK).

const path = require('node:path');
const governanceApp = () => require('../../../repo/scripts/toolkit-governance-app.cjs');
const sweepGate = () => require('../../../repo/scripts/toolkit-programme-sweep-gate.cjs');

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const HOUR_MS = 60 * 60 * 1000;
// The hourly gate starts a sweep at the latest 6 hours after the last one, and GitHub can start the gate hours late.
const SWEEP_QUIET_MS = 24 * HOUR_MS;
const APP_UNREAD = 'ARCHIVE_APP_UNREAD';
const said = response => (response.status ? `HTTP ${response.status}` : response.why);
const isTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

// Whether the cloud sweep runs on a binding: `enabled`, else why not. It sweeps no state kept on a public branch
// (`public_state`) and no store of another owner (`foreign_store`), whose token it cannot get.
function sweepStore(binding, repository = binding.repository) {
  if (binding.state) return 'public_state';
  const store = String(binding.store?.repository || '');
  return REPOSITORY.test(store) && store.split('/')[0].toLowerCase() === String(repository).split('/')[0].toLowerCase() ? 'enabled' : 'foreign_store';
}

class SweepApp {
  // `stops` are the error codes that end the whole pass; they are never read as "could not be read".
  constructor({ transport, binding, now, stops }) {
    Object.assign(this, { transport, binding, now, stops });
    this.repository = binding.repository;
    this.since = null;
  }

  // { state: 'set' | 'none' | 'unread', reason }, read once a pass.
  status() { return this.found ||= this.read(); }

  read() {
    if (sweepStore(this.binding) !== 'enabled') return { state: 'none', reason: 'the cloud sweep does not run for this evidence store' };
    const workflow = this.get(`contents/.github/workflows/${sweepGate().SWEEP_WORKFLOW}`);
    if (workflow.status === 404) return { state: 'none', reason: 'the sweep workflow is not on the default branch' };
    if (workflow.status !== 200) return this.unread('the sweep workflow', workflow);
    const own = this.presence('');
    if (own.state !== 'none') return own;
    const repository = this.get('');
    const type = repository.status === 200 ? repository.json?.owner?.type : null;
    if (!type) return this.unread('the repository\'s owner', repository);
    return type === 'Organization' ? this.presence('organization-') : own;
  }

  // What the App's variable and secret say: both listed, one missing, or not read. An organisation's lists hold only
  // what it does not share by the repository's own name, so a name missing from the own list may be in the other.
  presence(prefix) {
    const listed = this.listed ||= { variable: false, secret: false };
    let stopped = null;
    const reader = ([route]) => {
      try {
        const response = this.get(route.slice(`repos/${this.repository}/`.length).replace('actions/', `actions/${prefix}`));
        for (const item of response.json?.variables || response.json?.secrets || []) if (isTime(item?.created_at) && Object.values(governanceApp().APP).includes(item.name)) this.since = [this.since || '', item.created_at].sort().at(-1);
        return response.status === 200 ? { ok: true, value: response.json } : { ok: false, reason: said(response) };
      } catch (error) { stopped = error; throw error; }
    };
    const found = governanceApp().presence(this.repository, { reader });
    if (stopped) throw stopped;
    for (const key of ['variable', 'secret']) listed[key] ||= found[key] === 'found';
    if (listed.variable && listed.secret) return { state: 'set', reason: null };
    if (found.reason) return { state: 'unread', reason: `the App's Actions variable and secret could not be read (${found.reason})` };
    return { state: 'none', reason: `the App's ${listed.variable ? 'secret' : 'variable'} is not set for this repository` };
  }

  // How the App's sweep is doing: { quiet: null } when a run ended well lately or the App is that new, { quiet: words }
  // when none did for SWEEP_QUIET_MS, { unread: words } when its runs could not be read.
  health() {
    const { SWEEP_WORKFLOW, BRANCH } = sweepGate();
    const response = this.get(`actions/workflows/${SWEEP_WORKFLOW}/runs?branch=${encodeURIComponent(BRANCH)}&status=success&per_page=1`);
    const runs = response.status === 200 ? response.json?.workflow_runs : null;
    if (!Array.isArray(runs) || (runs.length && !isTime(runs[0]?.updated_at))) return { unread: this.unread('the sweep\'s last runs', response).reason };
    const ended = runs[0]?.updated_at || null;
    // An App set up again after its last run gets the same time as a new one.
    const last = [ended, this.since].filter(Boolean).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    if (!last) return { unread: 'when the App was set up could not be read' };
    if (Date.parse(this.now()) - Date.parse(last) < SWEEP_QUIET_MS) return { quiet: null };
    return { quiet: last === ended ? `the App's sweep last ended a run well at ${last}` : `the App was set up at ${last} and its sweep has ended no run well since` };
  }

  unread(what, response) { return { state: 'unread', reason: `${what} could not be read (${said(response)})` }; }

  // One read. A failed one is an answer with no status, except a stop of the whole pass.
  get(route) {
    try { return this.transport.request('GET', path.posix.join('repos', this.repository, route)); }
    catch (error) {
      if (!error.code || this.stops.has(error.code)) throw error;
      return { status: 0, json: null, why: error.code };
    }
  }
}

// Whether the page's archive is an App's already: a registered part, or any archive comment on it, was written by an App
// (a `[bot]` login, which no person's account can have). A part detached for a damaged App comment still counts.
function botPage(parent, comments) {
  const { isArchiveComment } = require('./decision-tags.cjs');
  const bot = login => typeof login === 'string' && login.endsWith('[bot]');
  return (parent?.page_archive || []).some(entry => bot(entry.login))
    || (comments || []).some(comment => bot(comment.user?.login) && isArchiveComment(comment.body));
}

// One archive writer: where the governance App is set up, only its sweep posts or edits archive comments, before its
// first one too, so a run by another account never posts a copy of a part. Such a run draws the page read-only from the
// parts already registered and verified (as a single-issue pass does): rows and marked notes that would move stay on
// the page until the next sweep run. A repository without the App archives from any run.
class ArchiveTurn {
  static of({ cloud, due, transport, binding, now, stops }) {
    return new ArchiveTurn({ cloud, due, app: new SweepApp({ transport, binding, now, stops }) });
  }

  // `cloud` is true for the App's own sweep, which always archives. `due(parent, projected)` lists the parts a drawing would
  // post or edit.
  constructor({ cloud, app, due }) {
    Object.assign(this, { cloud, app, due });
    // True once this run leaves the archive to the App; it never turns back within the run.
    this.leaves = false;
    this.judged = false;
    // What this run could not read, and why the parts that wait are waiting for nobody.
    this.unread = null;
    this.stuck = null;
  }

  // Draws the page: `draw(readOnly)` gives the drawing of a run that leaves the archive alone, or of one that archives.
  // The App is asked about only when there is something to archive.
  draw({ parent, comments, draw }) {
    if (this.cloud) return draw(false);
    const waits = drawn => !drawn.refused && this.due(parent, drawn).length > 0;
    if (!this.leaves && !botPage(parent, comments)) {
      const drawn = draw(false);
      if (!waits(drawn) || this.app.status().state === 'none') return drawn;
      this.judge();
    } else if (!this.judged && waits(draw(false))) this.judge();
    this.leaves = true;
    return draw(true);
  }

  judge() {
    this.judged = true;
    const { state, reason } = this.app.status();
    if (state === 'none') { this.stuck = `the App that archives this page is no longer set up: ${reason}`; return; }
    const { quiet = null, unread = null } = state === 'set' ? this.app.health() : { unread: reason };
    this.stuck = quiet;
    this.unread = unread;
  }

  // Adds what the run has to say, each once, however often the page is drawn. The hold stops no other part of the page.
  tell(target, holds, findings = null) {
    if (this.unread && !holds.some(hold => hold.code === APP_UNREAD)) {
      holds.push({ code: APP_UNREAD, target: `#${target}`, scope: 'archive', detail: `${this.unread}, so this run posted no archive comment; the rows stay on the page and the next run tries again` });
    }
    if (this.stuck && findings && !findings.some(finding => finding.code === 'SWEEP_STUCK')) findings.push({ code: 'SWEEP_STUCK', issue: target, detail: `rows wait on the programme page to be archived, and ${this.stuck}` });
  }
}

module.exports = { ArchiveTurn, SWEEP_QUIET_MS, SweepApp, sweepStore };
