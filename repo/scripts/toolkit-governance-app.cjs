'use strict';

// The governance GitHub App: each governed repository has its own App, which every Toolkit governance
// workflow of that repository mints its short-lived tokens from. GitHub counts its hourly allowance
// per App installation, so one App per repository gives each repository its own allowance and a busy
// repository never slows another. Turning governance on shows the owner how to set it up, and the
// governance check (toolkit-governance.cjs check) keeps reporting it. Both read, and never write: whether
// the repository's variable and secret exist, the App's Client ID from that variable, and what its
// installation may do, compared with the permission list below (access); never the key, and never whether
// two repositories share one App. Toolkit prints the owner's setup steps; it never creates or installs an
// App or a key. The one change is the turn-off's step 2, on the owner's
// Remove it (toolkit-governance-turnoff.cjs): this repository taken off the App's installation, and its
// variable and secret deleted. The App itself is never uninstalled or deleted by Toolkit.
const childProcess = require('node:child_process');
const path = require('node:path');
const { resolvePathExecutable } = require('./claude-process-launch.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

// The App's one permission list, with its display names and levels. Every workflow narrows its own
// token to a part of it (a test holds the workflows to it), and the cloud jobs contract names only
// which of these each token takes. Actions (read) lets a token read the workflow runs at a head, which
// the required-check readers need on a private repository (required-checks.cjs); the sweep's governed
// token asks for it. A permission added here reaches an App made earlier only after its owner adds it in
// the App's own settings and accepts it on the installation; until then GitHub refuses the sweep's
// sign-in, so setup and the governance check compare an existing App with this list (access).
const APP = Object.freeze({
  variable: 'TOOLKIT_GOVERNANCE_APP_CLIENT_ID',
  secret: 'TOOLKIT_GOVERNANCE_APP_PRIVATE_KEY',
  permissions: Object.freeze({ contents: 'write', issues: 'write', pull_requests: 'write', checks: 'read', statuses: 'read', actions: 'read' }),
});
const LABELS = Object.freeze({ contents: 'Contents', issues: 'Issues', pull_requests: 'Pull requests', checks: 'Checks', statuses: 'Commit statuses', actions: 'Actions' });
const LEVELS = Object.freeze({ read: 'read-only', write: 'read and write' });
const PAGE = 100;
// The owner's setup and save command (it refuses under an agent).
const SETUP_SCRIPT = path.join(__dirname, 'toolkit-governance-app-setup.cjs');

// GitHub App names are unique across GitHub and at most 34 characters long.
const NAME_LIMIT = 34;
// The repository's own App name: owner, repository and "governance" when that fits, else the
// repository name alone, cut to fit. The owner can change it on GitHub's page if it is taken.
function appName(slug) {
  const [owner, repo] = slug.split('/');
  const suffix = '-governance';
  for (const name of [`${owner}-${repo}${suffix}`, `${repo}${suffix}`]) if (name.length <= NAME_LIMIT) return name;
  return `${repo.slice(0, NAME_LIMIT - suffix.length).replace(/[-_.]+$/, '')}${suffix}`;
}

// Who owns the repository: 'Organization', 'User', or null when it cannot be read. One read-only
// `repos/<slug>` call, which works wherever the repository's variables can be listed.
function ownerType(slug, { reader = ghReader, offline = false } = {}) {
  if (offline) return null;
  let read;
  try { read = reader([`repos/${slug}`]); } catch { return null; }
  const type = read && read.ok === true ? read.value?.owner?.type : null;
  return type === 'Organization' || type === 'User' ? type : null;
}

const sentence = text => `${text[0].toUpperCase()}${text.slice(1)}.`;

// How a permission reads in GitHub's App settings: "Issues read and write".
const permissionLabel = (name, level) => `${LABELS[name]} ${LEVELS[level]}`;

function permissionText() {
  return Object.entries(APP.permissions).map(([name, level]) => permissionLabel(name, level)).join(', ');
}

// Whether GitHub's words on a 403 say that this sign-in may not read what was asked. A rate limit or a sign-in rule of
// the organisation says nothing about that.
const refusesReader = text => !/SAML|OAuth App access restrictions|rate limit/i.test(text);

// One read-only `gh api` call; `spawn` is for tests.
function ghReader(args, { spawn = childProcess.spawnSync } = {}) {
  let result;
  try {
    result = spawn(resolvePathExecutable('gh'), ['api', ...args], { encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true, shell: false });
  } catch { return { ok: false, reason: 'gh-unavailable' }; }
  if (!result || result.error) return { ok: false, reason: 'gh-unavailable' };
  if (result.status !== 0) {
    const text = String(result.stderr || '');
    if (/HTTP 404/.test(text)) return { ok: false, reason: 'repository-not-visible' };
    return { ok: false, reason: /HTTP 403/.test(text) && refusesReader(text) ? 'forbidden' : 'gh-request-failed' };
  }
  try { return { ok: true, value: JSON.parse(result.stdout) }; } catch { return { ok: false, reason: 'gh-output-invalid' }; }
}

// { variable, secret }: found | missing | unverified, plus the reason when any is unverified. Lists
// names on one page; anything unreadable or longer than a page is unverified, never missing.
function presence(slug, { reader = ghReader, offline = false } = {}) {
  if (offline) return { variable: 'unverified', secret: 'unverified', reason: 'offline' };
  const result = {};
  let reason = null;
  for (const [key, kind, name] of [['variable', 'variables', APP.variable], ['secret', 'secrets', APP.secret]]) {
    let read;
    try { read = reader([`repos/${slug}/actions/${kind}?per_page=${PAGE}`]); } catch { read = { ok: false, reason: 'reader-failed' }; }
    const list = read && read.ok === true && read.value && Array.isArray(read.value[kind]) ? read.value[kind] : null;
    if (!list || read.value.total_count > list.length) {
      result[key] = 'unverified';
      reason = reason || (read && read.ok === false && read.reason) || 'too-many-or-unreadable';
      continue;
    }
    result[key] = list.some(item => item && item.name === name) ? 'found' : 'missing';
  }
  return reason ? { ...result, reason } : result;
}

// Where an account's Apps and App installations are listed on GitHub.
function accountPages(slug, type) {
  const base = `https://github.com/${type === 'Organization' ? `organizations/${String(slug).split('/')[0]}/` : ''}settings`;
  return { settingsPage: `${base}/apps`, installationPage: `${base}/installations` };
}

const RANK = Object.freeze({ read: 1, write: 2 });
// The names on the App's one list that `granted` does not hold at the listed level.
const lacking = granted => Object.entries(APP.permissions).filter(([name, level]) => !(RANK[granted?.[name]] >= RANK[level])).map(([name]) => name);

// An account or App name as GitHub writes it in its page addresses.
const isName = value => typeof value === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(value);

// What an existing App may do for `slug`, compared with the one permission list, so a permission the
// list gained after the App was made is caught before a sweep needs it. Read only. { state, ... }:
//   complete       the installation holds every permission
//   missing        `add` is not in the App's own settings yet; `accept` is there but not accepted
//   waiting        everything in `accept` only waits to be accepted on the installation
//   unsettled      `add` is not accepted, and the App's own settings could not be read
//   suspended      the installation is suspended, so GitHub refuses every sign-in
//   not-installed  the organisation has no installation of this App
//   unread         `reason`: personal-account, not-shown, too-many (LASTING: a rerun reads the same), or
//                  client-id, list-unread, unread-owner or offline
// with `settingsPage` and `installationPage`, the two GitHub pages the owner's steps are on, and `account`,
// `type` and `app` ({ id, name }), which say who can do them and for which App. Only an
// organisation's owner can read its installations (orgs/<org>/installations). For a personal account
// GitHub gives them only to the App itself or a token made for it, never to the gh sign-in, so there the
// first sweep is the proof (toolkit-governance-steps.cjs sweepRefusedPermission).
function access(slug, { reader = ghReader, offline = false } = {}) {
  if (offline) return { state: 'unread', reason: 'offline' };
  let refused = null;
  const ask = url => { try { const got = reader([url]); refused = got?.reason; return got && got.ok === true && got.value ? got.value : null; } catch { refused = null; return null; } };
  const type = ownerType(slug, { reader });
  if (!type) return { state: 'unread', reason: 'unread-owner' };
  const org = slug.split('/')[0];
  const clientId = ask(`repos/${slug}/actions/variables/${APP.variable}`)?.value;
  const id = /^[\w.-]{1,64}$/.test(String(clientId || '').trim()) ? String(clientId).trim() : null;
  const pages = { ...accountPages(slug, type), account: org, type, app: { id, name: appName(slug) } };
  const unread = reason => ({ state: 'unread', reason, ...pages });
  if (type === 'User') return unread('personal-account');
  if (typeof clientId !== 'string' || !clientId.trim()) return unread('client-id');
  const list = ask(`orgs/${org}/installations?per_page=${PAGE}`);
  if (!Array.isArray(list?.installations)) return unread(['forbidden', 'repository-not-visible'].includes(refused) ? 'not-shown' : 'list-unread');
  // GitHub signs an App in by its Client ID or its App ID, so either may be saved.
  const found = list.installations.find(item => item && [item.client_id, String(item.app_id)].includes(clientId.trim()));
  if (!found) return list.total_count > list.installations.length ? unread('too-many') : { state: 'not-installed', ...pages };
  const at = { ...pages, ...(Number.isSafeInteger(found.id) ? { installationPage: `${pages.installationPage}/${found.id}` } : {}) };
  if (found.suspended_at) return { state: 'suspended', ...at };
  const lacks = lacking(found.permissions);
  if (!lacks.length) return { state: 'complete', ...at };
  // The App's own settings tell a permission nobody added from one that waits to be accepted.
  const appSlug = isName(found.app_slug) ? found.app_slug : null;
  const own = appSlug ? ask(`apps/${appSlug}`) : null;
  // An App can belong to another account than the one it is installed on: its settings are there.
  const madeBy = isName(own?.owner?.login) ? own.owner : { login: org, type };
  if (appSlug) at.settingsPage = `${accountPages(madeBy.login, madeBy.type).settingsPage}/${appSlug}`;
  if (!own?.permissions || typeof own.permissions !== 'object') return { state: 'unsettled', add: lacks, accept: [], ...at };
  const add = lacking(own.permissions).filter(name => lacks.includes(name));
  return { state: add.length ? 'missing' : 'waiting', add, accept: lacks.filter(name => !add.includes(name)), ...at };
}

// presence, plus what the App may do (access) once both its names are there.
function appState(slug, options = {}) {
  const state = presence(slug, options);
  return set(state) ? { ...state, access: access(slug, options) } : state;
}

const named = names => names.map(name => permissionLabel(name, APP.permissions[name])).join(', ');
const pageOf = page => (page ? ` (${page})` : '');

// The two owner steps for permissions, as phrases: add in the App's own settings, then accept.
const addStep = (what, names, page) => `${what} in the App's own settings${pageOf(page)}: open Permissions & events, set ${names}, then select Save changes`;
const acceptStep = page => `accept the new permissions on the App's installation page${pageOf(page)}`;

// What stops an App from signing in, and the owner's steps on GitHub's pages in order, as phrases with no
// full stop: { problem, steps }, or null when nothing is known to stop it (complete, unread or not read).
function accessProblem(state) {
  if (!state || state.state === 'complete' || state.state === 'unread') return null;
  if (state.state === 'suspended') return { problem: 'the App\'s installation is suspended, so GitHub refuses its sign-in', steps: [`unsuspend it on the App's installation page${pageOf(state.installationPage)}`] };
  if (state.state === 'not-installed') return { problem: 'the App saved here is not installed on this organisation', steps: [`install it from its own settings${pageOf(state.settingsPage)}: open ${whichApp(state)}, then Install App, and pick this repository and its evidence store`] };
  const waiting = state.accept.length ? `${named(state.accept)} ${state.accept.length === 1 ? 'waits' : 'wait'} to be accepted` : '';
  if (state.state === 'waiting') return { problem: `the App cannot use every permission Toolkit asks for: ${waiting}`, steps: [acceptStep(state.installationPage)] };
  const missing = `${named(state.add)} ${state.add.length === 1 ? 'is' : 'are'} missing`;
  return { problem: `the App cannot use every permission Toolkit asks for: ${[missing, waiting].filter(Boolean).join('; ')}`,
    steps: [addStep(`${state.state === 'unsettled' ? 'unless already there, ' : ''}add ${state.add.length === 1 ? 'it' : 'them'}`, named(state.add), state.settingsPage), acceptStep(state.installationPage)] };
}

// Who can open the App's pages on GitHub, and which App it is: the pages list every App of the account, so
// the saved ID and the name Toolkit gives it say which one. Only an ID shaped like one is ever printed.
const ownerOf = state => (state?.type === 'Organization' ? `an owner of the ${state.account} organisation` : state?.type === 'User' ? `the GitHub account ${state.account}` : 'the GitHub account the App is on');
function whichApp(state) {
  const named = state?.app?.name ? ` (named ${state.app.name} unless its name was changed)` : '';
  const id = state?.app?.id;
  return id ? `the App with ${/^\d+$/.test(id) ? 'App' : 'Client'} ID ${id}${named}` : `this repository's App${named}`;
}

// The steps after GitHub refused a sign-in for a permission it did not name: every one on the list.
const refusedSteps = state => [addStep(`as ${ownerOf(state)}, find ${whichApp(state)} and add any that are not there`, permissionText(), state?.settingsPage),
  `accept the new permissions on the same App's installation page${pageOf(state?.installationPage)}`];

// Reasons that stay as they are however often this sign-in reads: the first sweep is the proof there.
const LASTING = Object.freeze(['personal-account', 'not-shown', 'too-many']);

// Why an App's permissions could not be read, and where the owner sees them: [why, look], or null when
// they were read (or this run reads nothing from GitHub).
function accessUnread(state) {
  if (state?.state !== 'unread' || state.reason === 'offline') return null;
  const why = { 'personal-account': 'GitHub shows a personal account\'s App permissions only on its own pages',
    'not-shown': 'GitHub did not show this organisation\'s Apps to this sign-in, and only an organisation owner can read them',
    'too-many': `the organisation has more than ${PAGE} Apps installed`,
    'client-id': `the ${APP.variable} variable could not be read` }[state.reason] || 'GitHub could not be read just now';
  return [`The App's permissions could not be checked: ${why}`,
    `${ownerOf(state)[0].toUpperCase()}${ownerOf(state).slice(1)} can look: find ${whichApp(state)}, then check that its own settings${pageOf(state.settingsPage)} and its installation${pageOf(state.installationPage)} both list ${permissionText()}`];
}

const set = state => state.variable === 'found' && state.secret === 'found';
const none = state => state.variable === 'missing' && state.secret === 'missing';
const unknown = state => state.variable === 'unverified' || state.secret === 'unverified';

// The owner's save command for `which` ('both', 'variable' or 'secret'): the setup script's --save
// step, run in the owner's own terminal. It reads the repository's variable and secret names first,
// stops when it cannot, and keeps an App already there unless the command carries --replace, which
// only the replace route prints. It then asks for a fresh Enter, pipes the key into the secret on
// stdin and reads both names back. The names never change, so every repository is found and cleaned
// the same way.
function saveCommands(slug, which = 'both', { replace = false } = {}) {
  const parts = [`node ${quotedPath(SETUP_SCRIPT)} --repo ${slug} --save ${which}`];
  if (which !== 'secret') parts.push('--client-id "<Client ID>"');
  if (which !== 'variable') parts.push('--key-file "<key file>.pem"');
  if (replace) parts.push('--replace');
  return [`   ${parts.join(' ')}`];
}

const found = state => state.variable === 'found' || state.secret === 'found';

// The repository's Actions settings page for variables or secrets (Settings, Secrets and variables,
// Actions). Repository level for personal and organisation repositories alike.
const settingsPage = (slug, kind) => `https://github.com/${slug}/settings/${kind}/actions`;

// The owner's by-hand steps on GitHub's website for `which` ('both', 'variable' or 'secret'): the
// lead way to save the App's values. Each step first has the owner look for the name and stop when
// it is already listed, so a by-hand save never overwrites another App either.
function manualSteps(slug, which = 'both') {
  const steps = {
    variable: `Variables tab (${settingsPage(slug, 'variables')}): if ${APP.variable} is already listed, stop and reuse that App. Otherwise select New repository variable, Name ${APP.variable}, Value the Client ID, then Add variable.`,
    secret: `Secrets tab (${settingsPage(slug, 'secrets')}): if ${APP.secret} is already listed, stop and reuse that App. Otherwise select New repository secret, Name ${APP.secret}. For Secret, open the .pem file in a text editor (Notepad works) and paste all of it, the BEGIN and END lines included, then Add secret.`,
  };
  const keys = which === 'both' ? ['variable', 'secret'] : [which];
  return [
    `   By hand on GitHub: open ${slug}, Settings, Secrets and variables, Actions.`,
    ...keys.map((key, index) => `   ${String.fromCharCode(97 + index)}. ${steps[key]}`),
  ];
}

// The owner's one setup line (owner decision of 24 Nov: one line to paste into PowerShell, nothing to
// choose): the setup script with this repository and its evidence store filled in. It runs only in
// the owner's own terminal, so the App's private key never passes through an agent.
function setupCommand(slug, store = null) {
  return `node ${quotedPath(SETUP_SCRIPT)} --repo ${slug}${store ? ` --store ${store}` : ''}`;
}
// What the owner does after pasting it, as the setup script asks for it.
const SETUP_STEPS = 'It asks for Enter before it opens GitHub and again before it checks the installation; on GitHub you click Create, then Install. It runs only outside an agent, so the App\'s private key never passes through one.';

function setupLines(slug, store, state) {
  if (set(state)) {
    const reuse = `Governance GitHub App: the variable and the secret are set on ${slug}. Reuse that App: do not set it up again.`;
    const stopped = accessProblem(state.access);
    if (stopped) return [`${reuse} The governance jobs on GitHub cannot sign in: ${stopped.problem}. The owner does this on GitHub:`, ...stopped.steps.map((step, index) => `${index + 1}. ${sentence(step)}`)];
    if (state.access?.state === 'complete') return [`${reuse} Its installation has every permission Toolkit asks for.`];
    return [`${reuse} The first governance job run proves the App is installed.`, ...(accessUnread(state.access) || []).map(sentence)];
  }
  if (found(state)) return [
    `Governance GitHub App: ${slug} already has part of an App setup (variable ${state.variable}, secret ${state.secret}). Reuse that App: set only what is missing, from the same App (the same Client ID and a private key generated for it). Toolkit never overwrites it for you.`,
    ...(state.variable === 'found' && state.secret === 'found' ? [] : state.variable === 'found'
      ? [`To set only the missing secret, from the App whose Client ID is already saved here:`, ...manualSteps(slug, 'secret'), '   Or in your own terminal, with gh signed in:', ...saveCommands(slug, 'secret'), '   Then delete the .pem file.']
      : state.secret === 'found'
        ? [`To set only the missing variable, the Client ID of the App whose key is already saved here:`, ...manualSteps(slug, 'variable'), '   Or in your own terminal, with gh signed in:', ...saveCommands(slug, 'variable')]
        : []),
    `To replace it with a different App instead, on the same Variables and Secrets tabs edit each saved value to the new App's Client ID and whole key. Or, once you have seen in chat what would be replaced, run this in your own terminal with gh signed in; it asks for Enter before it overwrites anything:`,
    ...saveCommands(slug, 'both', { replace: true }),
    'Then remove this repository from the old App\'s installation (Installed GitHub Apps, Configure, Repository access).',
  ];
  return [
    `Governance GitHub App: the governance jobs on GitHub do nothing until the App is set up (${unknown(state) ? `could not be checked (${state.reason})` : `variable ${state.variable}, secret ${state.secret}`}). Toolkit never creates it for you. After you merge the governance pull request, paste this one line into PowerShell and press Enter:`,
    `   ${setupCommand(slug, store)}`,
    SETUP_STEPS,
  ];
}

function removalLines(slug, state, others) {
  const installation = 'Installed GitHub Apps, Configure, Repository access';
  if (none(state)) return [`Governance GitHub App: no App variable or secret is left on ${slug}. If the App's installation still lists ${slug}, remove it there (${installation}).`];
  return [
    `Governance GitHub App: the pull request that turns governance off also removes the cloud sweep copies (.github/workflows/toolkit-programme-sweep.yml and its gate). After you merge it, remove the App's variable and secret from ${slug} yourself. Toolkit never deletes them for you:`,
    `1. By hand on GitHub: open ${slug}, Settings, Secrets and variables, Actions. Delete ${APP.variable} on the Variables tab (${settingsPage(slug, 'variables')}) and ${APP.secret} on the Secrets tab (${settingsPage(slug, 'secrets')}).`,
    '   Or from the command line, with gh signed in:',
    `   gh variable delete ${APP.variable} --repo ${slug}`,
    `   gh secret delete ${APP.secret} --repo ${slug}`,
    `2. Remove ${slug} from the App's installation: GitHub Settings, Applications, ${installation}.`,
    '3. If no other repository uses the App (with one App per repository, none does), also remove the evidence store from the installation, uninstall the App and delete it (the App\'s settings, Advanced, Delete GitHub App); its private keys stop working.',
    `4. Check both halves are gone: ask your agent to check governance in ${slug}. It should report no App variable or secret left over and no cloud sweep copies.`,
    others.length
      ? `This computer knows these repositories still use governance: ${others.join(', ')}. Other computers may know more.`
      : 'This computer knows no other repository that still uses governance. Other computers may know more, so check before deleting the App.',
  ];
}

// The governance check's finding, or null when there is nothing to say.
function appFinding(stateName, slug, store, state, others) {
  const finding = (id, severity, lines) => Object.freeze({ id, severity, message: lines.join('\n  ') });
  if (stateName === 'ENABLED') {
    if (set(state)) {
      const lines = setupLines(slug, store, state);
      if (accessProblem(state.access)) return finding('GOVERNANCE_APP_BLOCKED', 'drift', lines);
      // What this sign-in can never read is said, with who can look, but never asks for a rerun.
      if (accessUnread(state.access) && !LASTING.includes(state.access.reason)) return finding('GOVERNANCE_APP_UNVERIFIED', 'unverified', lines);
      return finding('GOVERNANCE_APP_SET', 'info', lines);
    }
    return finding(unknown(state) ? 'GOVERNANCE_APP_UNVERIFIED' : 'GOVERNANCE_APP_NOT_SET_UP', unknown(state) ? 'unverified' : 'info', setupLines(slug, store, state));
  }
  if (state.variable === 'found' || state.secret === 'found') return finding('GOVERNANCE_APP_LEFT_OVER', 'info', removalLines(slug, state, others));
  return null;
}

module.exports = Object.freeze({ APP, NAME_LIMIT, appName, permissionLabel, permissionText, ownerType, manualSteps, saveCommands, setupCommand, SETUP_STEPS, refusesReader, ghReader, presence, access, accessProblem, accessUnread, accountPages, appState, refusedSteps, sentence, setupLines, removalLines, appFinding });
