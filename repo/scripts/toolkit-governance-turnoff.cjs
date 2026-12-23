'use strict';

// Turning Toolkit governance off for one repository, the same way for `toolkit governance off`, the
// summary's "turn off governance" and `remove toolkit`: two cards, each answered by the owner.
//
//   1. Pull request: Turn off or Keep on. Turn off removes Toolkit's own three rulesets first and reads
//      them back gone (an off pull request that deletes the workflows behind a required check could
//      otherwise never merge), then opens one pull request that deletes every file Toolkit wrote that is
//      still Toolkit's own text (offFiles below), the programme file always. A file that differs from
//      Toolkit's copy stays and is named once. No disabled programme file is written: the repository is
//      left with no Toolkit governance file. After the merge reads back, the clone it ran in keeps its own
//      "no" (toolkit-governance-state.cjs writeLocalNo). A pull request closed without merging asks
//      again: Keep on puts the rulesets back, Turn off makes a new one.
//   2. Governance App: Keep it or Remove it. Remove takes the repository off the App's installation
//      (the App stays, installed on the evidence store too), then deletes the App's variable and secret
//      from it, each read back gone. Only where GitHub will not take the repository off (it is the
//      installation's last repository, the App is on every repository, or the installation cannot be
//      read) does the done line send the owner to GitHub's installations page.
//
// What is in progress is kept per repository on this computer (TurnOffRecords), so a later run carries
// on at the right card. GitHub is read and written only through the injected helpers.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { userStateDirectory } = require('./toolkit-user-state.cjs');

const TOTAL = 2;
const STEPS = Object.freeze({
  pr: Object.freeze({ number: 1, key: 'off-pr', title: 'Pull request' }),
  closed: Object.freeze({ number: 1, key: 'off-closed', title: 'Pull request' }),
  app: Object.freeze({ number: 2, key: 'off-app', title: 'Governance App' }),
});
function heading(step) { return `**Turn off governance, step ${step.number} of ${TOTAL}: ${step.title}**`; }

// ---- the rulesets ---------------------------------------------------------------------------------

// Toolkit's own rulesets, by the names its writers give them; no other ruleset is ever removed.
function rulesetNames() {
  const ruleset = require('./toolkit-governance-ruleset.cjs');
  return Object.freeze([require('./toolkit-governance-protection.cjs').RULESET_NAME, ruleset.RULESET_NAME, ruleset.KEEP_STATE_RULESET_NAME]);
}

// Toolkit's own rulesets on `slug` through `gh` (repository rulesets only): { list(slug) -> { ok,
// rulesets: [{ id, name }] } | { ok: false, reason }, remove(slug, id) -> { ok } }.
const ghRulesets = Object.freeze({
  list(slug) {
    const { ghJson } = require('./toolkit-governance-ruleset.cjs');
    const read = ghJson([`repos/${slug}/rulesets?includes_parents=false&per_page=100`], require('node:child_process').spawnSync);
    if (!read.ok) return read;
    if (!Array.isArray(read.value) || read.value.length === 100) return { ok: false, reason: 'gh-output-invalid' };
    return { ok: true, rulesets: read.value.filter(entry => entry && Number.isInteger(entry.id) && typeof entry.name === 'string' && entry.source_type !== 'Organization').map(entry => ({ id: entry.id, name: entry.name })) };
  },
  remove(slug, id) {
    const { ghJson } = require('./toolkit-governance-ruleset.cjs');
    const done = ghJson(['-X', 'DELETE', `repos/${slug}/rulesets/${id}`], (command, args, options) => {
      // A 204 has no body: read it as an empty object.
      const result = require('node:child_process').spawnSync(command, args, options);
      return result && result.status === 0 && !String(result.stdout || '').trim() ? { ...result, stdout: '{}' } : result;
    });
    return { ok: done.ok, reason: done.reason };
  },
});

// Removes Toolkit's own rulesets and reads them back gone: { ok: true, removed: [names] } or
// { ok: false, reason, removed, unsure }, `unsure` the ruleset whose removal got no clear answer from GitHub and is not
// read back gone. A ruleset with another name is never touched. `beforeWrite` is called once they
// are listed, just before the first is removed, and what it throws ends the turn-off
// (toolkit-governance-later-words.cjs).
function removeRulesets(slug, rulesets = ghRulesets, beforeWrite = () => {}) {
  const names = rulesetNames();
  const list = () => { try { return rulesets.list(slug); } catch { return { ok: false, reason: 'unread' }; } };
  const before = list();
  if (!before.ok) return { ok: false, reason: before.reason || 'unread', removed: [] };
  const ours = before.rulesets.filter(entry => names.includes(entry.name));
  const removed = [];
  if (ours.length) beforeWrite();
  for (const entry of ours) {
    let done;
    try { done = rulesets.remove(slug, entry.id); } catch { done = { ok: false, reason: 'unread' }; }
    if (!done.ok) {
      const refused = { ok: false, reason: done.reason || 'refused', removed };
      if (require('./toolkit-governance-ruleset.cjs').untouched(done)) return refused;
      const now = list();
      if (!now.ok || now.rulesets.some(({ id }) => id === entry.id)) return { ...refused, unsure: entry.name };
    }
    removed.push(entry.name);
  }
  const after = list();
  if (!after.ok) return { ok: false, reason: after.reason || 'unread', removed };
  if (after.rulesets.some(entry => names.includes(entry.name))) return { ok: false, reason: 'still-there', removed };
  return { ok: true, removed };
}

// Why a turn-off stopped at that, and what it tried on `slug` that GitHub gave no clear answer to, as its note names it
// (toolkit-governance-written.cjs WROTE.off).
const notRemoved = ({ reason, unsure }) => (unsure ? `Toolkit cannot tell whether its ruleset "${unsure}" came off (${reason})` : `Toolkit's rulesets could not be removed (${reason})`);
const unsureOf = (slug, { unsure }) => (unsure ? [`the removal of the ruleset "${unsure}" on ${slug}`] : []);
// The same for its pull request, where making it threw `error`: nothing where that is one given before anything is made
// (toolkit-governance-proposal.cjs publishOff).
const NOT_MADE = new Set(['PROPOSAL_BRANCH_CHANGED', 'PROPOSAL_BASE_INVALID', 'PROPOSAL_BINDING_INVALID']);
const pullOf = (slug, error = null) => (NOT_MADE.has(error?.code) ? [] : [`the turn-off pull request on ${slug}`]);

// ---- the files ------------------------------------------------------------------------------------

const BINDING = '.github/toolkit-programme.json';
const PLAIN_TEXT = Object.freeze({ config: '.github/plain-text.json', baseline: '.github/plain-text-baseline.json', check: '.github/scripts/plain-text-check.cjs', workflow: '.github/workflows/plain-text.yml' });
const UNREADABLE = Symbol('unreadable');
const lf = text => String(text).replace(/\r\n/g, '\n');

// Every path a turn-off may delete, besides the rendered cloud workflow copies (found by their marker).
function candidateFiles() {
  const copied = require('./toolkit-cloud-workflows-copied.cjs').COPIED_FILES;
  return Object.freeze([BINDING, ...Object.values(PLAIN_TEXT), ...Object.values(copied).flat(), ...require('./toolkit-governance-security.cjs').DEPENDABOT_NAMES]);
}

// The ecosystems and directories a dependabot file Toolkit rendered lists, in its order, or null.
function dependabotEntries(text) {
  const entries = [];
  const blocks = lf(text).split(/^ {2}- package-ecosystem: /m).slice(1);
  for (const block of blocks) {
    const ecosystem = /^"([^"\n]+)"/.exec(block)?.[1];
    const one = /^ {4}directory: "([^"\n]+)"$/m.exec(block)?.[1];
    const many = /^ {4}directories:\n((?: {6}- "[^"\n]+"\n)+)/m.exec(block)?.[1];
    const directories = one ? [one] : many ? [...many.matchAll(/"([^"\n]+)"/g)].map(match => match[1]) : null;
    if (!ecosystem || !directories) return null;
    entries.push([ecosystem, directories]);
  }
  return entries.length ? entries : null;
}

// Whether a file's text is still Toolkit's own (so the turn-off deletes it). `config` is the plain-text
// settings' verdict, which its baseline follows.
function toolkitText(file, text, { config = false } = {}) {
  const copied = require('./toolkit-cloud-workflows-copied.cjs');
  const security = require('./toolkit-governance-security.cjs');
  if (file === BINDING) return true;
  if (file === PLAIN_TEXT.config) {
    const { STARTING_CONFIG } = require('../../skills/secure-ci-cd/scripts/install-plain-text-check.cjs');
    return lf(text) === `${JSON.stringify(STARTING_CONFIG, null, 2)}\n`;
  }
  // The baseline lists this repository's own existing findings and is read only by the check, so it
  // goes with Toolkit's settings and stays with settings the owner changed.
  if (file === PLAIN_TEXT.baseline) return config;
  if (file === PLAIN_TEXT.check) return ['current', 'outdated'].includes(require('../../skills/secure-ci-cd/scripts/install-plain-text-check.cjs').vendoredState(text).state);
  if (file === PLAIN_TEXT.workflow) return lf(text) === lf(fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'secure-ci-cd', 'templates', 'github-actions', 'plain-text.yml'), 'utf8'));
  if (file === copied.GUARD_CONFIG) {
    const guard = require('../../skills/secure-ci-cd/scripts/install-personal-data-guard.cjs');
    try {
      const current = lf(guard.currentConfigText(text));
      return current === guard.configText(JSON.parse(current).required_check);
    } catch { return false; }
  }
  if (security.DEPENDABOT_NAMES.includes(file)) {
    const entries = dependabotEntries(text);
    return Boolean(entries) && lf(text) === security.renderDependabotConfig(entries);
  }
  if (Object.values(copied.COPIED_FILES).flat().includes(file)) return ['current', 'outdated'].includes(copied.copiedState(file, text));
  return false;
}

// Which candidate files the turn-off deletes, from `textOf(file)`: the text on the default branch,
// null when nothing is there, or UNREADABLE. { remove: [files], kept: [files] }: a kept file is one
// Toolkit wrote a copy of that now differs from it, or one that could not be read.
function offFiles(textOf) {
  const remove = [], kept = [];
  const configText = textOf(PLAIN_TEXT.config);
  const config = typeof configText === 'string' && toolkitText(PLAIN_TEXT.config, configText);
  for (const file of candidateFiles()) {
    const text = textOf(file);
    if (text === null) continue;
    if (text !== UNREADABLE && typeof text === 'string' && toolkitText(file, text, { config })) remove.push(file);
    // The baseline stays with the owner's own settings without being named on its own.
    else if (file !== PLAIN_TEXT.baseline) kept.push(file);
  }
  return { remove, kept };
}

// ---- the Governance App ---------------------------------------------------------------------------

// `gh api` read as JSON: { ok: true, value } or { ok: false, stderr }.
function ghJsonOf(gh, args) {
  const result = gh(args);
  if (!result || result.status !== 0) return { ok: false, stderr: String(result?.stderr || '') };
  try { return { ok: true, value: JSON.parse(String(result.stdout || '')) }; } catch { return { ok: false, stderr: '' }; }
}

// Takes `slug` off the Governance App's installation, which Toolkit finds among this account's by the
// App's Client ID (the repository variable), and reads it back gone: 'removed' (or already off it),
// 'last' (GitHub refuses an installation's last repository: the owner uninstalls the App), 'all' (the App
// is installed on every repository, so none can be taken off on its own), 'refused' (GitHub did not take
// it off) or 'unread' (the installation could not be found or read).
function leaveInstallation(slug, clientId, gh) {
  if (typeof clientId !== 'string' || !clientId.trim()) return 'unread';
  const repo = ghJsonOf(gh, ['api', `repos/${slug}`]);
  const repositoryId = repo.ok && Number.isSafeInteger(repo.value?.id) ? repo.value.id : null;
  const list = ghJsonOf(gh, ['api', 'user/installations?per_page=100']);
  const installations = list.ok && Array.isArray(list.value?.installations) && list.value.installations.length < 100 ? list.value.installations : null;
  const installation = installations?.find(item => item && item.client_id === clientId.trim() && Number.isSafeInteger(item.id)) || null;
  if (!repositoryId || !installation) return 'unread';
  if (installation.repository_selection === 'all') return 'all';
  const holds = () => {
    const read = ghJsonOf(gh, ['api', `user/installations/${installation.id}/repositories?per_page=100`]);
    const repositories = read.ok && Array.isArray(read.value?.repositories) && read.value.repositories.length < 100 ? read.value.repositories : null;
    return repositories ? repositories.some(item => item?.id === repositoryId) : null;
  };
  const before = holds();
  if (before === null) return 'unread';
  if (before === false) return 'removed';
  const done = gh(['api', '-X', 'DELETE', `user/installations/${installation.id}/repositories/${repositoryId}`]);
  if (!done || done.status !== 0) return /HTTP 422/.test(String(done?.stderr || '')) ? 'last' : 'refused';
  return holds() === false ? 'removed' : 'refused';
}

// The repository taken off the App's installation (leaveInstallation; the App itself stays), then the
// App's variable and secret deleted from `slug` through `gh` and read back. { ok, installation } or
// { ok: false, reason }.
function removeApp(slug, { run = null, reader = null } = {}) {
  const app = require('./toolkit-governance-app.cjs');
  const gh = run || (args => require('node:child_process').spawnSync(require('./claude-process-launch.cjs').resolvePathExecutable('gh'), args, { encoding: 'utf8', timeout: 15000, windowsHide: true, shell: false }));
  const before = app.presence(slug, reader ? { reader } : {});
  // The Client ID is read before its variable goes: it is how the installation is found.
  const variable = before.variable === 'found' ? ghJsonOf(gh, ['api', `repos/${slug}/actions/variables/${app.APP.variable}`]) : null;
  const installation = leaveInstallation(slug, variable?.ok ? variable.value?.value : null, gh);
  for (const [key, kind, name] of [['variable', 'variables', app.APP.variable], ['secret', 'secrets', app.APP.secret]]) {
    if (before[key] !== 'found') continue;
    const done = gh(['api', '-X', 'DELETE', `repos/${slug}/actions/${kind}/${name}`]);
    if (!done || done.status !== 0) return { ok: false, reason: `the App's ${key} could not be deleted` };
  }
  const after = app.presence(slug, reader ? { reader } : {});
  if (after.variable !== 'missing' || after.secret !== 'missing') return { ok: false, reason: 'the App\'s variable or secret still reads as there' };
  return { ok: true, installation };
}

// Where the owner uninstalls the App: their own installations page, or the organisation's.
function installationsUrl(slug, ownerType) {
  return require('./toolkit-governance-app.cjs').accountPages(slug, ownerType).installationPage;
}

// ---- by repository name, with no clone (remove toolkit) -------------------------------------------

const SLUG = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const ghRun = (args, timeout = 15000) => require('node:child_process').spawnSync(require('./claude-process-launch.cjs').resolvePathExecutable('gh'), args, { encoding: 'utf8', timeout, windowsHide: true, shell: false, maxBuffer: 4 * 1024 * 1024 });

// The repositories this account administers (its own, its organisations' and those it is an admin
// collaborator on), archived ones left out, from one paginated listing: [owner/name], or null when GitHub
// did not answer.
function administeredRepositories({ run = ghRun } = {}) {
  let result;
  try { result = run(['api', '--paginate', 'user/repos?per_page=100&affiliation=owner,collaborator,organization_member', '--jq', '.[] | select(.permissions.admin == true and .archived != true) | .full_name'], 120000); } catch { return null; }
  if (!result || result.status !== 0) return null;
  return String(result.stdout || '').split(/\r?\n/).map(line => line.trim()).filter(line => SLUG.test(line));
}
// The list entry when that listing could not be read.
const ACCOUNT_UNREAD = 'the other repositories this account administers';

// 'on', 'off' or 'not-checked' for the programme file on `slug`'s default branch: on only when it reads
// enabled; no file (or a disabled one) is off; anything GitHub did not answer is not checked.
function programmeFileState(slug, { run = ghRun } = {}) {
  if (!SLUG.test(String(slug))) return 'not-checked';
  let result;
  try { result = run(['api', `repos/${slug}/contents/${BINDING}`]); } catch { return 'not-checked'; }
  if (!result) return 'not-checked';
  if (result.status !== 0) return /HTTP 404/.test(String(result.stderr || '')) ? 'off' : 'not-checked';
  try {
    const file = JSON.parse(String(result.stdout || ''));
    if (file?.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string') return 'not-checked';
    const binding = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
    return binding?.governance === 'enabled' || binding?.schema === 'toolkit.programme-binding.v1' ? 'on' : 'off';
  } catch { return 'not-checked'; }
}

// The id a clone of `slug` has (toolkit-repository-identity.cjs), so what a turn-off by name records is
// what `toolkit governance` reads in any clone of it.
function repositoryIdOf(slug) {
  return require('./toolkit-repository-identity.cjs').repositoryIdForCanonicalRemote(`https://github.com/${slug}`);
}

// The repositories that read governed on GitHub, one programme file read each: those this computer has
// read as governed (its merged-binding cache) and, with `account`, every repository the account
// administers (administeredRepositories). [{ repository, state, unprotected?, url? }], sorted; one that reads
// off is left out, and an account listing that could not be read is one not-checked entry, last.
// `unprotected` is true where a turn-off here took Toolkit's rulesets off and none finished since, and `url` is the
// turn-off pull request opened here.
function governedRepositories({ registryOptions = {}, run = ghRun, known = null, records = null, account = false } = {}) {
  let names = known;
  if (!names) { try { names = require('./toolkit-governance-state.cjs').enabledRepositories(registryOptions); } catch { names = []; } }
  const administered = account ? administeredRepositories({ run }) : [];
  const offHere = repository => {
    let record = null;
    try { record = records?.get(repositoryIdOf(repository)); } catch { /* nothing known in progress */ }
    return { ...(rulesetsOff(record) ? { unprotected: true } : {}), ...(record?.url ? { url: record.url } : {}) };
  };
  // GitHub names are case-insensitive: one read per repository however it was spelt.
  const unique = new Map();
  for (const name of [...names, ...(administered || [])].filter(item => SLUG.test(String(item)))) if (!unique.has(name.toLowerCase())) unique.set(name.toLowerCase(), name);
  const entries = [...unique.values()].sort()
    .map(repository => ({ repository, state: programmeFileState(repository, { run }) }))
    .filter(entry => entry.state !== 'off')
    .map(entry => ({ ...entry, ...offHere(entry.repository) }));
  return administered === null ? [...entries, { repository: ACCOUNT_UNREAD, state: 'not-checked' }] : entries;
}

// The same turn-off as `toolkit governance off` for one repository by name: what would stop the pull
// request stops it first, while nothing changed on GitHub (preflightOff's reads); Toolkit's rulesets
// removed and read back gone; then the one turn-off pull request (publishOff), or the one a run before
// opened, read back. No local no is written, since there may be no clone. With `records`
// (TurnOffRecords), rulesets that came off with no pull request after them are noted `unprotected`, and
// an opened one `pr`, so `toolkit governance` in a clone carries on from there. { ok, pr: { number, url },
// kept, reused, unprotected? } or { ok: false, reason, unprotected, unsure }: `unprotected` when Toolkit's rulesets are off,
// and `unsure` what was tried there with no clear answer.
// `beforeWrite` is called just before the first change on GitHub, as in removeRulesets.
function turnOffByName(slug, { transport, rulesets = ghRulesets, records = null, beforeWrite = () => {} } = {}) {
  if (!SLUG.test(String(slug))) return { ok: false, reason: 'not a repository name' };
  const id = records ? repositoryIdOf(slug) : null;
  const note = value => { if (records) { try { records.set(id, value); } catch { /* the result still says it */ } } };
  const before = () => { try { return Boolean(records) && rulesetsOff(records.get(id)); } catch { return false; } };
  let open;
  try {
    if (transport.canWrite && transport.canWrite(slug) === false) return { ok: false, unprotected: before(), reason: 'this account cannot write to it' };
    open = transport.list(slug);
  } catch (error) { return { ok: false, unprotected: before(), reason: `GitHub could not be read (${error.code || 'unavailable'})` }; }
  if (!Array.isArray(open) || open.length > 1 || open.some(item => item.answer !== 'no')) return { ok: false, unprotected: before(), reason: 'another governance pull request is open on it' };
  const removed = removeRulesets(slug, rulesets, beforeWrite);
  if (removed.removed?.length) note({ stage: 'unprotected' });
  const unprotected = Boolean(removed.removed?.length) || before();
  if (!removed.ok && removed.reason !== 'plan-has-no-rulesets') return { ok: false, unprotected, unsure: unsureOf(slug, removed), reason: notRemoved(removed) };
  const unsure = pullOf(slug);
  // A turn-off pull request a run before opened is the one, never a second.
  let published = open[0] ? { number: open[0].number, head: open[0].head, kept: [] } : null;
  if (!published) {
    beforeWrite();
    try { published = transport.publishOff(slug); } catch (error) { return { ok: false, unprotected, unsure: pullOf(slug, error), reason: `the turn-off pull request could not be opened (${error.code || 'unavailable'})` }; }
  }
  let read;
  try { read = transport.read(slug, published.number); } catch (error) { return { ok: false, unprotected, unsure, reason: `the turn-off pull request could not be read back (${error.code || 'unavailable'})` }; }
  if (read.answer !== 'no' || read.head !== published.head) return { ok: false, unprotected, unsure, reason: 'the turn-off pull request did not read back as opened' };
  note({ stage: 'pr', pr: read.number, url: read.url });
  return { ok: true, pr: { number: read.number, url: read.url }, kept: published.kept || [], reused: Boolean(open[0]), ...(unprotected ? { unprotected } : {}) };
}

// ---- the cards ------------------------------------------------------------------------------------

// The lines one turn-off card shows, in the setup cards' shape (journey.cardParts): heading, what it
// is, its question block, then any rule that holds either way.
function cardLines(step, { slug, url = null } = {}) {
  const journey = require('./toolkit-governance-journey.cjs');
  const card = (intro, question, rule = null) => journey.cardParts(heading(step), intro, question, journey.choices(step.key), rule);
  if (step.key === 'off-pr') {
    return card(`One pull request turns governance off for ${slug} on every computer.`, `Turn off governance for ${slug}?`, 'The store, parent issue and its tasks stay.');
  }
  if (step.key === 'off-closed') {
    return card(url ? `The turn-off pull request ${url} was closed without merging, so governance is still on for ${slug} but Toolkit's rulesets are off.` : `The turn-off did not finish, so governance is still on for ${slug} but Toolkit's rulesets are off.`, 'Put Toolkit\'s rulesets back?');
  }
  if (step.key === 'off-app') {
    return card(`The Governance App can still reach ${slug}.`, `Keep the Governance App on ${slug}?`);
  }
  throw new Error(`No turn-off card ${step.key}.`);
}

// What binds an answer to the card it answers: the repository, the card and the exact text shown.
function stepReference(repositoryId, step, lines) {
  const digest = crypto.createHash('sha256').update(JSON.stringify(['turn-off', String(repositoryId || ''), step.key, lines])).digest('hex');
  return require('./toolkit-question-bank.cjs').bankReferenceFromIdentity(digest);
}

const runningLine = url => `Running: ${url} is waiting for its checks, then Toolkit's merge card asks you.`;
const mergedLine = sha => `Done: merged${sha ? ` at ${String(sha).slice(0, 7)}` : ''}. Governance is off, and this copy of the repository keeps your no.`;
const keptLines = files => files.map(file => `Kept: ${file}, which differs from Toolkit's own copy.`);
// The App step's done line, from removeApp's `installation`: only where GitHub would not let Toolkit take
// the repository off the installation does the owner open their installations page.
function removedAppLine(installation, url, slug) {
  const deleted = 'Done: removed the App\'s variable and secret from this repository';
  if (installation === 'removed') return `Done: took ${slug} off the Governance App's installation and removed the App's variable and secret from it. The App itself stays, with its other repositories.`;
  if (installation === 'last') return `${deleted}. It was the App's last repository, which GitHub does not let Toolkit take off: to finish, open ${url} and click Configure, then Uninstall, next to the App.`;
  const why = installation === 'all' ? 'the App is installed on every repository of the account' : installation === 'refused' ? 'GitHub did not take it off' : 'GitHub did not show Toolkit the App\'s installation';
  return `${deleted}. Toolkit could not take it off the App's installation (${why}): open ${url}, click Configure next to the App and remove ${slug} under Repository access.`;
}

// ---- what is in progress, per repository ----------------------------------------------------------

const RECORDS_BASENAME = 'governance-turnoff.v1.json';
const RECORDS_SCHEMA = 'toolkit.governance-turnoff.v1';
const MAX_RECORDS = 32;
const STAGES = Object.freeze(['asked', 'pr', 'unprotected', 'app']);

// One record per repository id: { stage: 'asked' | 'pr' | 'unprotected' (Toolkit's rulesets came off but
// no turn-off pull request followed) | 'app', pr (number), url, unprotected (a 'pr' whose turn-off took Toolkit's
// rulesets off), at }. Never a token or anything else GitHub returned. An unreadable file reads as nothing in progress.
const rulesetsOff = record => record?.stage === 'unprotected' || record?.unprotected === true;
class TurnOffRecords {
  #file; #now;

  constructor({ registryOptions = {}, now = () => new Date() } = {}) {
    this.#file = path.join(userStateDirectory(registryOptions), RECORDS_BASENAME);
    this.#now = now;
  }

  #read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      if (parsed && parsed.schema === RECORDS_SCHEMA && parsed.repositories && typeof parsed.repositories === 'object' && !Array.isArray(parsed.repositories)) return parsed;
    } catch { /* none yet, or unreadable */ }
    return { schema: RECORDS_SCHEMA, repositories: {} };
  }

  #write(data) {
    const entries = Object.entries(data.repositories).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, MAX_RECORDS);
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try { fs.writeFileSync(temp, `${JSON.stringify({ schema: RECORDS_SCHEMA, repositories: Object.fromEntries(entries) }, null, 2)}\n`, { mode: 0o600 }); fs.renameSync(temp, this.#file); }
    finally { fs.rmSync(temp, { force: true }); }
  }

  get(repositoryId) {
    if (typeof repositoryId !== 'string' || !repositoryId) return null;
    const entry = this.#read().repositories[repositoryId];
    if (!entry || typeof entry !== 'object' || !STAGES.includes(entry.stage)) return null;
    const out = { stage: entry.stage };
    if (Number.isSafeInteger(entry.pr) && entry.pr > 0) out.pr = entry.pr;
    if (typeof entry.url === 'string' && /^https:\/\/github\.com\/[^\s]+$/.test(entry.url)) out.url = entry.url;
    if (entry.stage === 'pr' && entry.unprotected === true) out.unprotected = true;
    return out;
  }

  // A pull request that follows rulesets taken off keeps that they are off.
  set(repositoryId, value) {
    if (typeof repositoryId !== 'string' || !repositoryId || !STAGES.includes(value?.stage)) return false;
    const unprotected = value.stage === 'pr' && rulesetsOff(this.get(repositoryId)), data = this.#read();
    data.repositories[repositoryId] = { ...value, ...(unprotected ? { unprotected } : {}), at: this.#now().toISOString() };
    this.#write(data);
    return true;
  }

  forget(repositoryId) {
    const data = this.#read();
    if (!Object.hasOwn(data.repositories, repositoryId)) return;
    delete data.repositories[repositoryId];
    this.#write(data);
  }
}

module.exports = Object.freeze({
  ACCOUNT_UNREAD, BINDING, PLAIN_TEXT, RECORDS_BASENAME, administeredRepositories, leaveInstallation, STEPS, TOTAL, UNREADABLE, TurnOffRecords, candidateFiles, cardLines, dependabotEntries, ghRulesets, heading,
  governedRepositories, installationsUrl, keptLines, mergedLine, notRemoved, offFiles, pullOf, unsureOf, programmeFileState, removeApp, repositoryIdOf, removeRulesets, removedAppLine, rulesetNames, runningLine, stepReference, toolkitText, turnOffByName,
});
