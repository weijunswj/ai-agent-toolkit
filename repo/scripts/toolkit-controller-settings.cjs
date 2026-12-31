#!/usr/bin/env node
'use strict';

// Controller settings: the number of live lanes and the stack profile, as one small file per repository
// on the controller's computer. The project lines and the GATE ROUTE memory line rendered from it only
// point to the file and hold none of its values (INT-TK421-1513), so no copy can drift (a Projects
// instructions file once carried a stack line, a lanes line and a "gates on my computer" line that each
// said something different from the others and from the controller's memory).
//
//   node repo/scripts/toolkit-controller-settings.cjs show   --here|--file <settings.json> [--json]
//   node repo/scripts/toolkit-controller-settings.cjs render --here|--file <settings.json> [--json]
//   node repo/scripts/toolkit-controller-settings.cjs set    --here|--file <settings.json> --owner-said "<the owner's words>"
//          [--repository <owner/name>] [--live-lanes <1-9>] [--stack-profile <id> [--app <name>]]
//          [--device <name> | --device none] [--folder <path> | --folder none] [--json]
//
// The stack profile follows the app the controller runs in (profileFor): one saved for that app wins,
// else Claude Code reads owner-claude and Codex owner-gpt, else there is none yet and the takeover asks
// the owner once and saves the answer for that app (--app names an app Toolkit cannot tell by its
// markers). One app's saved answer never changes another's. Where gates run is not a setting
// (INT-TK421-1512): they prefer Remote Control, then cloud; --device and --folder only name where a
// Remote Control gate opens. A file an older Toolkit wrote with one stack_profile or a placement choice
// still reads; neither is used, and the next set writes the file without them.
//
// Who may do what (the controller flow model): only a controller session writes, and only on the
// owner's word, which it passes as --owner-said and which is kept with the change (the last 20
// changes) and with the setting itself (`said`). A session a Toolkit launcher marked (a gate or a
// launcher-bound helper) and a session whose brief declares a gate, as the gate route check reads it,
// are refused; a helper inside a controller's own session cannot be told apart from it, so there it
// is a written rule. `show` and `render` only read. Every write goes through a temporary file and a
// rename, only over the bytes that were read, and is read back.
//
// The file lives only on this computer (INT-TK421-1515), in Toolkit's user-state folder at
// controller-settings/<repository id>.json, one per repository, with governance on or off (localFile;
// `--here` names the one for the repository the command runs in). Only the controller takeover makes a
// missing file (localSettings): once from the copy an older Toolkit kept in the evidence store, which it
// then removes, else from Toolkit's default file (repo/contracts/controller-kernel/
// controller-settings-default.json: 9 live lanes). `show` and `render --here` with no file say so and
// write nothing. `set --here` refuses with no file, so nothing here can make a default file that would keep
// the store copy from being moved; the owner's change in the governance table makes the file the way the
// takeover does (programme.cjs ownerSettings), then sets it. A damaged file is refused, never replaced.
// Nothing here pushes. The reader
// is default-deny: any key, type or character outside the stated forms, or a file not in the exact form
// `set` writes, makes the whole file unreadable, and nothing is rendered from it.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');

const SCHEMA = 'toolkit.controller-settings.v1';
const REGISTRY_REL = 'repo/contracts/controller-kernel/stack-registry-v3.json';
const PLACES = Object.freeze(['remote_control', 'cloud', 'any']);
const GATES = Object.freeze(['G0', 'G1', 'G2']);
// The live lane cap: the most live lanes at once, a live lane being work that moves: a plan, build, fix
// round or review at work, checks that run, or a landing under way, whichever task it is on; every reader counts
// them with programme-state.cjs lanesInUse. It is 1 to MAX_LANES,
// MAX_LANES by default, and a settings file has no no-cap value: a stored number below 1 reads as 1 and one
// above MAX_LANES as MAX_LANES (clampLanes), and the controller takeover, or any change of another setting
// before it, rewrites such a number to the one it reads as and says so (ControllerSettings.fixDrift, set).
const MAX_LANES = 9;
// The no-cap word. In a settings file it is a one-time cleanup of what an older install left on a computer: it
// reads as MAX_LANES and the takeover rewrites it; that reading goes once every computer's settings file has
// been through a takeover on a release with this reader (the owner confirms it). Nothing yields it.
const UNCAPPED = 'uncapped';
const inRange = value => Number.isInteger(value) && value >= 1 && value <= MAX_LANES;
const storedLanes = value => value === UNCAPPED || Number.isSafeInteger(value);
const clampLanes = value => (value === UNCAPPED ? MAX_LANES : Math.min(MAX_LANES, Math.max(1, value)));
// The words kept with the takeover's rewrite of a number outside 1 to MAX_LANES: the owner's rule, not words
// they said that day.
const DRIFT_SAID = `Toolkit's rule (the owner's): live lanes outside 1 to ${MAX_LANES} are rewritten to 1 or ${MAX_LANES}`;
const driftChange = at => ({ at, keys: ['live_lanes'], owner_said: DRIFT_SAID });
const LANES_REFUSED = `--live-lanes is a whole number from 1 to ${MAX_LANES}; there is no no-cap value.`;
const MAX_CHANGES = 20;
const MAX_BYTES = 64 * 1024;
const KEYS = Object.freeze(['schema', 'repository', 'stack_profiles', 'stack_profile', 'live_lanes', 'placement', 'said', 'changes', 'guidance']);
const DEFAULT_REL = 'repo/contracts/controller-kernel/controller-settings-default.json';
const DEFAULT_SCHEMA = 'toolkit.controller-settings-default.v1';
const LOCAL_DIR = 'controller-settings';
// The repository id Toolkit's user state is keyed by (toolkit-repository-identity.cjs).
const REPOSITORY_ID = /^[A-Za-z0-9._-]{1,128}$/;
// Toolkit's own explanation kept in the file: plain text, read and never acted on.
const GUIDANCE = /^[\x20-\x7e]{1,1000}$/;
// Settings the owner's words are kept for. `stack_profile` (one profile for every app) and the placement
// choice are retired: an old file's record of them still reads.
const SETTINGS = Object.freeze(['stack_profiles', 'live_lanes', 'placement', 'stack_profile']);
const PLACEMENT_KEYS = Object.freeze(['default', 'gates', 'device', 'folder']);
const SAID_KEYS = Object.freeze(['at', 'owner_said']);
const CHANGE_KEYS = Object.freeze(['at', 'keys', 'owner_said']);
// Plain ASCII forms only, so a line break, an invisible or look-alike character never reaches a
// rendered line. The owner's words are kept as they were said and never rendered, so they may hold
// any text but control characters (line breaks and tabs are text), bidirectional overrides and
// broken characters.
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)(?!.*\.git$)[A-Za-z0-9._-]{1,100}$/i;
const PROFILE = /^[a-z0-9][a-z0-9-]{0,62}$/;
// An app a stack profile is saved for: a host id such as claude-code or codex, never "unknown".
const APP = /^(?!unknown$)[a-z0-9][a-z0-9-]{0,30}$/;
// The profile each app Toolkit can tell by its markers follows when none is saved for it (INT-TK421-1513).
const APP_PROFILES = Object.freeze({ 'claude-code': 'owner-claude', codex: 'owner-gpt' });
const DEVICE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const FOLDER = /^[A-Za-z0-9._:\\/~-][A-Za-z0-9 ._:\\/~-]{0,198}[A-Za-z0-9._:\\/~-]$/;
const SAID = /^(?:[^\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]|[\n\r\t]){1,500}$/u;
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

class SettingsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const plainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const onlyKeys = (value, allowed) => Object.keys(value).every(key => allowed.includes(key));
const isDate = at => typeof at === 'string' && AT.test(at) && !Number.isNaN(Date.parse(at)) && new Date(at).toISOString() === at;
const isSaid = words => typeof words === 'string' && words.trim() !== '' && SAID.test(words);
const toText = value => `${JSON.stringify(value, null, 2)}\n`;

// ---- Who may write, and how (shared with the owner-line lint) ----

// What kind of session this is when it may not write (a gate, or a launcher-bound helper), or null.
function refusedSession(environment) {
  const role = environment.TOOLKIT_GATE_ROLE;
  if (role) return GATES.includes(role) ? `A ${role} session` : 'A gate session';
  if (LAUNCHER_MARKERS.some(name => environment[name])) return 'A session a Toolkit launcher started as a helper';
  const gateRoute = require('./toolkit-gate-route.cjs');
  let gate;
  // This module's own pin reader, passed in: run as a command, this module is still loading, and Node
  // cannot hand its frozen exports to a require back from the check.
  try { ({ gate } = gateRoute.evaluate({ input: { transcript_path: gateRoute.transcriptFor(environment) || '' }, environment, settings: { gatePin } })); } catch { return 'A session whose gate route check could not run'; }
  if (!gate) return null;
  return gate === 'DESIGN_CHALLENGE' ? 'A design challenge session' : `A ${gate} session`;
}

// Puts `next` in place of `before` (bytes, or null for no file yet): a temporary file beside it, then
// a rename, only while the file still holds `before`, then a read back. A link is followed, so the
// file it names is the one replaced. A failure says what the file really holds now.
function replaceFile(file, before, next) {
  let target = file;
  try { target = fs.realpathSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const now = () => { try { return fs.readFileSync(target); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
  const same = (a, b) => (a === null || b === null ? a === b : a.equals(b));
  const temp = `${target}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const changed = 'It changed while this ran, so nothing was written. Run it again.';
  try {
    if (before === null) fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(temp, next, { flag: 'wx', ...(before === null ? {} : { mode: fs.statSync(target).mode }) });
    if (!same(now(), before)) throw new SettingsError('FILE_CHANGED', changed);
    fs.renameSync(temp, target);
  } catch (error) {
    if (error.code === 'FILE_CHANGED') throw error;
    let state = 'could not be read afterwards, so check it before using it';
    try { const held = now(); state = same(held, before) ? 'is unchanged (read back)' : same(held, next) ? 'holds the new text (read back)' : 'holds other text than before or after: check it before using it'; } catch { /* said above */ }
    throw new SettingsError('FILE_WRITE', `The write failed (${error.code || error.name}). The file ${state}.`);
  } finally {
    try { fs.rmSync(temp, { force: true }); } catch { /* a leftover temporary file never hides the result */ }
  }
  let back = null;
  try { back = now(); } catch { /* not the same */ }
  if (!same(back, next)) throw new SettingsError('FILE_READBACK', 'The file was written but did not read back the same; check it before using it.');
}

// ---- The settings file ----

// The settings as stored, checked key by key; throws SettingsError SETTINGS_INVALID on anything else.
// `profiles` are the stack registry's profile ids, or null to leave the profile unchecked (a `set`
// that replaces a profile the registry has dropped).
function readSettings(bytes, profiles) {
  const bad = what => { throw new SettingsError('SETTINGS_INVALID', `The controller settings file has ${what}.`); };
  const raw = Buffer.from(bytes);
  if (raw.length > MAX_BYTES) bad('more than 64 KB');
  let value;
  let text;
  try { text = STRICT_UTF8.decode(raw).replace(/\r\n/g, '\n'); value = JSON.parse(text); } catch { throw new SettingsError('SETTINGS_INVALID', 'The controller settings file is not JSON.'); }
  if (!plainObject(value) || !onlyKeys(value, KEYS)) bad('a key Toolkit does not know');
  // Only the exact form `set` writes: a repeated key or a comment never reads as its last value.
  if (text !== toText(value)) bad('another form than the one set writes (a repeated key, or a hand edit)');
  if (value.schema !== SCHEMA) bad('another schema');
  if (typeof value.repository !== 'string' || !REPOSITORY.test(value.repository)) bad('no readable repository');
  // No stack profile saved for an app: it follows that app. The retired single profile still reads.
  const knownProfile = profile => typeof profile === 'string' && PROFILE.test(profile) && (!profiles || profiles.includes(profile));
  if (value.stack_profile !== undefined && !knownProfile(value.stack_profile)) bad('a stack profile the stack registry does not have');
  if (value.stack_profiles !== undefined && (!plainObject(value.stack_profiles) || !Object.keys(value.stack_profiles).length
    || !Object.entries(value.stack_profiles).every(([app, profile]) => APP.test(app) && knownProfile(profile)))) bad('a stack profile the stack registry does not have, or for an app Toolkit cannot name');
  if (value.guidance !== undefined && (typeof value.guidance !== 'string' || !GUIDANCE.test(value.guidance))) bad('unreadable guidance text');
  if (!storedLanes(value.live_lanes)) bad('a live lanes value that is not a whole number');
  // Placement holds the device and folder a Remote Control gate opens on; the retired choice (default,
  // gates) still reads from an older file and is never used.
  const placement = value.placement === undefined ? {} : value.placement;
  if (!plainObject(placement) || !onlyKeys(placement, PLACEMENT_KEYS) || (placement.default !== undefined && !PLACES.includes(placement.default))) bad('no readable placement');
  if (placement.gates !== undefined && (!plainObject(placement.gates) || !Object.entries(placement.gates).every(([gate, place]) => GATES.includes(gate) && PLACES.includes(place)))) bad('a per-gate placement Toolkit does not know');
  if (placement.device !== undefined && (typeof placement.device !== 'string' || !DEVICE.test(placement.device))) bad('an unreadable device name');
  if (placement.folder !== undefined && (typeof placement.folder !== 'string' || !FOLDER.test(placement.folder))) bad('an unreadable folder');
  const saidEntry = entry => plainObject(entry) && onlyKeys(entry, SAID_KEYS) && isDate(entry.at) && isSaid(entry.owner_said);
  if (!plainObject(value.said) || !onlyKeys(value.said, SETTINGS) || !Object.values(value.said).every(saidEntry)) bad('an unreadable record of what the owner said');
  // A file made from the default has no change yet, and then nothing was said; any other file has one.
  if (!Array.isArray(value.changes) || (!value.changes.length && Object.keys(value.said).length) || value.changes.length > MAX_CHANGES || !value.changes.every(change => plainObject(change) && onlyKeys(change, CHANGE_KEYS)
    && isDate(change.at) && Array.isArray(change.keys) && change.keys.length > 0 && change.keys.every(key => [...SETTINGS, 'repository'].includes(key))
    && isSaid(change.owner_said))) bad('an unreadable change record');
  return value;
}

// ---- The stack profile and the lines rendered from the settings ----

const APP_LABELS = Object.freeze({ 'claude-code': 'Claude Code', codex: 'Codex' });
const appLabel = app => APP_LABELS[app] || (APP.test(String(app)) ? app : 'an app Toolkit cannot name by its markers');

// The stack profile for `app` (a detectAgentHost id, or a name the owner gave with --app): { profile,
// source } where source is 'saved' (the file holds one for this app), 'app' (Claude Code or Codex, by
// INT-TK421-1513) or null (no single answer yet: the takeover asks the owner once). The retired single
// stack_profile is never used: a file written before profiles were kept per app follows the app.
function profileFor({ settings = null, app }) {
  const saved = settings && settings.stack_profiles && Object.hasOwn(settings.stack_profiles, app) ? settings.stack_profiles[app] : null;
  if (saved) return { profile: saved, source: 'saved' };
  if (Object.hasOwn(APP_PROFILES, app)) return { profile: APP_PROFILES[app], source: 'app' };
  return { profile: null, source: null };
}

// The step that saves the owner's answer where an app has no single profile: the takeover's one question.
const askProfile = app => `ask the owner once which stack profile the controller uses in ${appLabel(app)}, then save their answer with toolkit-controller-settings.cjs set --here --stack-profile <id>${Object.hasOwn(APP_LABELS, app) ? '' : ' --app <this app\'s name>'} --owner-said "<their words>"`;

// The lane cap `settings` (null for no file) give, 1 to MAX_LANES: the owner's value as it reads (clampLanes),
// else Toolkit's default. Only a value the owner said counts: a file an older Toolkit made holds its old
// default of 1 or the retired no-cap word with no words of the owner's beside it, and neither was the owner's cap.
function lanesFrom(settings, root) { return settings?.said.live_lanes ? clampLanes(settings.live_lanes) : defaultSettings(root).live_lanes; }

// The stored number the takeover rewrites (fixDrift), { from, to }, or null: a live lanes value outside 1 to
// MAX_LANES, rewritten to the number it reads as (lanesFrom).
function laneDrift(settings, root) {
  return settings && !inRange(settings.live_lanes) ? { from: settings.live_lanes, to: lanesFrom(settings, root) } : null;
}

// The values this computer's settings give, stated in one line for the takeover and `show`: the live
// lanes and the stack profile with where each comes from. `settings` is null where there is no file
// yet (then Toolkit's default lanes and the app's profile, as the takeover would make them).
function stated({ settings = null, app, root } = {}) {
  const lanes = lanesFrom(settings, root);
  const lanesSource = settings?.said.live_lanes ? 'the owner' : 'Toolkit\'s default';
  const { profile, source } = profileFor({ settings, app });
  const profileText = source === 'saved' ? `stack profile ${profile} (saved for ${appLabel(app)})`
    : source === 'app' ? `stack profile ${profile} (from ${appLabel(app)})` : `no stack profile yet for ${appLabel(app)}`;
  // `text` holds the values; `ask` the one step left where this app has no profile, else null.
  const drift = laneDrift(settings, root);
  const driftText = drift ? `; saved as ${drift.from}, outside 1 to ${MAX_LANES}, so the next controller takeover rewrites it to ${drift.to}` : '';
  return { live_lanes: lanes, stack_profile: profile, source, text: `${lanes} live lane${lanes === 1 ? '' : 's'} (${lanesSource}${driftText}), ${profileText}`, ask: source ? null : askProfile(app) };
}

// The lines rendered from the settings: the project instructions' lines and the GATE ROUTE memory line.
// They say where the values are and never what they are (INT-TK421-1513), so no copy of them drifts; the
// gates line is the owner's rule (INT-TK421-1512) with the device and folder a Remote Control gate opens on.
const POINTER = 'Live lanes and stack profile: read them from this computer\'s controller settings file with toolkit-controller-settings.cjs show --here, never from memory';
function renderLines(settings) {
  const placement = settings.placement || {};
  const on = placement.device || placement.folder ? ` (${[placement.device, placement.folder].filter(Boolean).join(', ')})` : '';
  return {
    project_lines: [`- ${POINTER}.`, `- Gates run on this device by Remote Control, else in cloud threads${on}.`],
    gate_route: `GATE ROUTE: live lanes and stack profile in this computer's controller settings file (toolkit-controller-settings.cjs show --here); gates by Remote Control, else cloud${placement.folder ? `; folder ${placement.folder}` : ''}`,
  };
}

// The pinned route of one member of a stack profile, { model, effort, reviewer, retired } or null: the one
// place the gate route check and the launch check read a gate's pin (INT-TK421-1515: the registry profiles
// are defaults and the settings decide). Today it is the registry's pin unchanged; when the owner
// decides per-gate overrides, only this reader and the settings schema change. Local reads only.
// `retired` lists the member's earlier pins the registry keeps for gates started before it changed, each
// { model, effort, until } with `until` in milliseconds (the route check says when they count).
function gatePin({ registry, profile, member }) {
  const stack = registry && registry.profiles && Object.hasOwn(registry.profiles, profile) ? registry.profiles[profile] : null;
  if (!stack) return null;
  const retired = (Array.isArray(registry.retired) ? registry.retired : [])
    .filter(entry => entry && entry.profile === profile && entry.member === member)
    .map(entry => ({ model: entry.model, effort: entry.reasoning, until: Date.parse(entry.until) }));
  if (Object.hasOwn(stack.routes || {}, member)) return { model: stack.routes[member].model, effort: stack.routes[member].reasoning, reviewer: false, retired };
  const reviewer = (stack.reviewers || []).find(entry => entry.reviewer_id === member);
  return reviewer ? { model: reviewer.model, effort: reviewer.reasoning, reviewer: true, retired } : null;
}

// The path in the evidence store an older Toolkit saved this repository's settings at: read once, by
// the takeover's move to this computer, and never written.
function storePath(repository) {
  const [owner, name] = repository.split('/');
  return `state/${owner}/${name}/controller-settings.json`;
}

// This computer's settings file for the repository with id `repositoryId`.
function localFile(repositoryId, registryOptions = {}) {
  if (typeof repositoryId !== 'string' || !REPOSITORY_ID.test(repositoryId)) throw new SettingsError('SETTINGS_ARGUMENTS', 'This repository has no readable identity, so its controller settings have no place on this computer.');
  return path.join(require('./toolkit-user-state.cjs').userStateDirectory(registryOptions), LOCAL_DIR, `${repositoryId}.json`);
}

// Toolkit's default settings: { live_lanes, guidance }, live_lanes being MAX_LANES.
function defaultSettings(root = path.resolve(__dirname, '..', '..')) {
  const value = JSON.parse(fs.readFileSync(path.join(root, DEFAULT_REL), 'utf8'));
  if (value.schema !== DEFAULT_SCHEMA || !inRange(value.live_lanes) || !GUIDANCE.test(String(value.guidance || ''))) {
    throw new SettingsError('SETTINGS_INVALID', 'Toolkit\'s default controller settings file is not readable.');
  }
  return { live_lanes: value.live_lanes, guidance: value.guidance };
}

// This computer's settings for `repository` (owner/name, id `repositoryId`): { file, settings, made },
// where `made` is null when the file was there, 'store' when it was just made from `storeText` (the
// copy an older Toolkit kept in the evidence store, its values and history kept), else 'default'. A
// file that exists is never replaced, even by the store copy; one that cannot be read is refused.
// The failure this prevents: lanes, the profile and the owner's words living in a store copy that each
// computer, the cloud sweep and memory notes read differently.
function localSettings({ repositoryId, repository, registryOptions = {}, storeText = null, root, profiles = null }) {
  if (typeof repository !== 'string' || !REPOSITORY.test(repository)) throw new SettingsError('SETTINGS_ARGUMENTS', 'Name the repository as owner/name.');
  const file = localFile(repositoryId, registryOptions);
  const check = bytes => {
    const value = readSettings(bytes, profiles);
    if (value.repository.toLowerCase() !== repository.toLowerCase()) throw new SettingsError('SETTINGS_INVALID', `The controller settings file names ${value.repository}, not ${repository}.`);
    return value;
  };
  let bytes = null;
  try { bytes = fs.readFileSync(file); } catch (error) {
    if (error.code !== 'ENOENT') throw new SettingsError('SETTINGS_UNREADABLE', 'The controller settings file could not be read.');
  }
  if (bytes) return { file, settings: check(bytes), made: null };
  let next = null;
  let made = 'default';
  if (storeText !== null) {
    const stored = check(Buffer.from(storeText, 'utf8'));
    next = { ...stored, guidance: defaultSettings(root).guidance };
    made = 'store';
  } else {
    const base = defaultSettings(root);
    next = { schema: SCHEMA, repository, live_lanes: base.live_lanes, said: {}, changes: [], guidance: base.guidance };
  }
  const text = Buffer.from(toText(next));
  check(text);
  replaceFile(file, null, text);
  return { file, settings: next, made };
}

// The lane cap this computer's settings give `repository`, for a local check that must never write: 1 to
// MAX_LANES, the owner's count as it reads (lanesFrom) or Toolkit's default with no file or no number the owner
// said, or null for one that cannot be read or used: damaged, another repository's, or a file of Toolkit's own gone. Never
// throws.
function liveLanes({ repositoryId, repository, registryOptions = {} }) {
  try {
    const file = localFile(repositoryId, registryOptions);
    let bytes = null;
    try { bytes = fs.readFileSync(file); } catch (error) { if (error.code !== 'ENOENT') return null; }
    if (bytes === null) return defaultSettings().live_lanes;
    const value = readSettings(bytes, null);
    return value.repository.toLowerCase() === String(repository || '').toLowerCase() ? lanesFrom(value) : null;
  } catch { return null; }
}

// The name the owner gave this computer (--device), or null when there is none to read. Never throws.
function deviceName({ repositoryId, repository, registryOptions = {} }) {
  try {
    const value = readSettings(fs.readFileSync(localFile(repositoryId, registryOptions)), null);
    return value.repository.toLowerCase() === String(repository || '').toLowerCase() ? value.placement?.device || null : null;
  } catch { return null; }
}

class ControllerSettings {
  #file; #now; #environment; #profiles;

  constructor({ file, root = path.resolve(__dirname, '..', '..'), now = () => new Date(), environment = process.env, profiles = null } = {}) {
    if (typeof file !== 'string' || !file) throw new SettingsError('SETTINGS_ARGUMENTS', 'Name the settings file with --file.');
    this.#file = path.resolve(file);
    this.#now = now;
    this.#environment = environment;
    this.#profiles = profiles || Object.keys(JSON.parse(fs.readFileSync(path.join(root, REGISTRY_REL), 'utf8')).profiles || {});
  }

  // The file's bytes, or null when it does not exist yet.
  #bytes() {
    try { return fs.readFileSync(this.#file); } catch (error) {
      if (error && error.code === 'ENOENT') return null;
      throw new SettingsError('SETTINGS_UNREADABLE', 'The controller settings file could not be read.');
    }
  }

  // The stored settings, or null when the file does not exist yet.
  read() {
    const bytes = this.#bytes();
    return bytes && readSettings(bytes, this.#profiles);
  }

  render() {
    const settings = this.read();
    if (!settings) throw new SettingsError('SETTINGS_MISSING', 'There are no controller settings yet: set them on the owner\'s word first.');
    return { settings, ...renderLines(settings) };
  }

  // The app this session runs in, as detectAgentHost names it ('unknown' when it cannot tell).
  app() { return require('./agent-host-markers.cjs').detectAgentHost(this.#environment); }

  // Applies the owner's changes ({ repository?, stack_profile?, app?, live_lanes?, device?, folder? },
  // device or folder null to remove) with their words, writes once and reads back. A stack profile is
  // saved for `app`, else for the app this session runs in. The retired single stack_profile and
  // placement choice an older file holds are left out of what is written. Live lanes are only ever written as 1 to
  // MAX_LANES. A stored number outside that is rewritten by any write to the number it reads as: with none given by
  // the owner here, that is a change of its own (DRIFT_SAID, as fixDrift records it), returned as `drift` { from, to }
  // for the caller to say; null otherwise.
  set(changes, { ownerSaid }) {
    const refused = refusedSession(this.#environment);
    if (refused) throw new SettingsError('SETTINGS_ROLE', `${refused} cannot change controller settings: only the controller does, on the owner's word.`);
    if (!isSaid(ownerSaid)) throw new SettingsError('SETTINGS_ARGUMENTS', 'Pass the owner\'s own words with --owner-said (text, up to 500 characters): settings change only on the owner\'s word.');
    if (require('./toolkit-own-words.cjs').isBlank(ownerSaid)) throw new SettingsError('SETTINGS_ARGUMENTS', 'Those are the words Toolkit printed as a blank, not the owner\'s: put what they said in their place.');
    if (changes.live_lanes !== undefined && !inRange(changes.live_lanes)) throw new SettingsError('SETTINGS_ARGUMENTS', LANES_REFUSED);
    const app = changes.app || this.app();
    if (changes.stack_profile !== undefined && !APP.test(app)) throw new SettingsError('SETTINGS_ARGUMENTS', 'Toolkit cannot tell which app this session runs in, so name the app the stack profile is for with --app <name>.');
    const said = { at: this.#now().toISOString(), owner_said: ownerSaid.trim() };
    const bytes = this.#bytes();
    const before = bytes && readSettings(bytes, changes.stack_profile === undefined ? this.#profiles : null);
    if (!before && !changes.repository) throw new SettingsError('SETTINGS_ARGUMENTS', 'There are no controller settings yet: the first set needs --repository.');
    const next = before ? JSON.parse(JSON.stringify(before)) : { schema: SCHEMA, repository: null, live_lanes: null, said: {}, changes: [] };
    // A number the owner never said is only a default, so this write leaves today's default in its place.
    next.live_lanes = lanesFrom(before);
    // Retired values leave with this write (readers before writers: an older file still reads).
    delete next.stack_profile;
    delete next.said.stack_profile;
    if (next.placement) {
      delete next.placement.default;
      delete next.placement.gates;
      if (!Object.keys(next.placement).length) { delete next.placement; delete next.said.placement; }
    }
    const drifted = laneDrift(before);
    const changed = [];
    // A value the owner gives is recorded even where it equals the default they had not set, or the number a stored
    // one outside 1 to MAX_LANES reads as.
    const take = (key, value) => {
      if (JSON.stringify(next[key]) === JSON.stringify(value) && (key === 'repository' || next.said[key]) && !(key === 'live_lanes' && drifted)) return;
      if (value === undefined) delete next[key]; else next[key] = value;
      if (key !== 'repository') next.said[key] = said;
      changed.push(key);
    };
    if (changes.repository !== undefined) take('repository', changes.repository);
    if (changes.stack_profile !== undefined) {
      const held = next.stack_profiles || {};
      if (held[app] !== changes.stack_profile || !next.said.stack_profiles) take('stack_profiles', { ...held, [app]: changes.stack_profile });
    }
    if (changes.live_lanes !== undefined) take('live_lanes', changes.live_lanes);
    if (changes.device !== undefined || changes.folder !== undefined) {
      const held = next.placement || {};
      const placement = {};
      for (const key of ['device', 'folder']) {
        const value = changes[key] === undefined ? held[key] : changes[key];
        if (value !== null && value !== undefined) placement[key] = value;
      }
      take('placement', Object.keys(placement).length ? placement : undefined);
    }
    if (!changed.length) return { changed: [], drift: null, settings: before, ...renderLines(before) };
    const drift = changes.live_lanes === undefined ? drifted : null;
    next.changes = [...next.changes, ...(drift ? [driftChange(said.at)] : []), { at: said.at, keys: changed, owner_said: said.owner_said }].slice(-MAX_CHANGES);
    const text = Buffer.from(toText(next));
    // The same checks as a read, before anything is written.
    readSettings(text, this.#profiles);
    replaceFile(this.#file, bytes, text);
    return { changed, drift, settings: next, ...renderLines(next) };
  }

  // Rewrites a live lanes value outside 1 to MAX_LANES to the number it reads as (laneDrift), on the owner's
  // decision (DRIFT_SAID, kept as the change's words), writes once and reads back. Returns { from, to }, or
  // null when the file is missing or already in range. Only the controller writes (refusedSession).
  fixDrift() {
    const refused = refusedSession(this.#environment);
    if (refused) throw new SettingsError('SETTINGS_ROLE', `${refused} cannot change controller settings: only the controller does, on the owner's word.`);
    const bytes = this.#bytes();
    const before = bytes && readSettings(bytes, this.#profiles);
    const drift = laneDrift(before);
    if (!drift) return null;
    const next = { ...JSON.parse(JSON.stringify(before)), live_lanes: drift.to };
    next.changes = [...next.changes, driftChange(this.#now().toISOString())].slice(-MAX_CHANGES);
    const text = Buffer.from(toText(next));
    readSettings(text, this.#profiles);
    replaceFile(this.#file, bytes, text);
    return drift;
  }
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!['show', 'render', 'set'].includes(command)) throw new SettingsError('SETTINGS_ARGUMENTS', USAGE);
  const options = { command, json: false, changes: {} };
  const value = (flag, index) => {
    const next = rest[index + 1];
    if (next === undefined || next.startsWith('--')) throw new SettingsError('SETTINGS_ARGUMENTS', `${flag} needs a value.`);
    return next;
  };
  const once = new Set();
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === '--json') { options.json = true; continue; }
    if (flag === '--here') { options.here = true; continue; }
    if (once.has(flag)) throw new SettingsError('SETTINGS_ARGUMENTS', `${flag} is given twice.`);
    once.add(flag);
    const text = value(flag, index);
    index += 1;
    if (flag === '--file') options.file = text;
    else if (command !== 'set') throw new SettingsError('SETTINGS_ARGUMENTS', `${command} takes only --file and --json.`);
    else if (flag === '--owner-said') options.ownerSaid = text;
    else if (flag === '--repository') {
      if (!REPOSITORY.test(text)) throw new SettingsError('SETTINGS_ARGUMENTS', '--repository is owner/name.');
      options.changes.repository = text;
    } else if (flag === '--stack-profile') options.changes.stack_profile = text;
    else if (flag === '--app') {
      if (!APP.test(text)) throw new SettingsError('SETTINGS_ARGUMENTS', '--app is the app\'s name in lowercase letters, digits and hyphens, such as claude-code or codex.');
      options.changes.app = text;
    } else if (flag === '--live-lanes') {
      if (!/^[1-9]$/.test(text)) throw new SettingsError('SETTINGS_ARGUMENTS', LANES_REFUSED);
      options.changes.live_lanes = Number(text);
    } else if (flag === '--placement') throw new SettingsError('SETTINGS_ARGUMENTS', '--placement is retired: where gates run is not a setting, they prefer Remote Control, then cloud (the owner\'s rule). --device and --folder still name where a Remote Control gate opens.');
    else if (flag === '--device') options.changes.device = text === 'none' ? null : text;
    else if (flag === '--folder') options.changes.folder = text === 'none' ? null : text;
    else throw new SettingsError('SETTINGS_ARGUMENTS', `Unknown flag ${flag}.`);
  }
  if (Boolean(options.file) === Boolean(options.here)) throw new SettingsError('SETTINGS_ARGUMENTS', 'Name the settings file with --here (this computer\'s file for the repository you are in) or --file.');
  if (options.changes.app && options.changes.stack_profile === undefined) throw new SettingsError('SETTINGS_ARGUMENTS', '--app only names the app a --stack-profile is for.');
  if (command === 'set' && !Object.keys(options.changes).length) throw new SettingsError('SETTINGS_ARGUMENTS', 'set needs at least one setting to change.');
  return options;
}

// What a --here run with no file on this computer says: who makes it, and from what.
const HERE_NONE = 'the next controller takeover makes them, moving the evidence store\'s copy where there is one, else from Toolkit\'s default';
// The same where GitHub governance is not on (DISABLED, UNDECIDED): the takeover refuses there until it is turned on.
const HERE_OFF = 'GitHub governance is not on for this repository, and the first controller takeover after it is turned on makes them';
// Where Toolkit could not read governance here (ERROR, UNAVAILABLE) it does not know it is off: say why and the step.
function hereUnread(state) {
  if (state.reason === 'toolkit-too-old') return 'Toolkit could not read this repository\'s governance here because it needs a newer Toolkit than this computer has: update this computer\'s Toolkit (setup toolkit), then the next controller takeover makes them';
  if (state.state === 'UNAVAILABLE') return 'Toolkit could not read this repository\'s governance here because GitHub could not be checked: the next controller takeover once it can be checked makes them';
  return 'Toolkit could not read this repository\'s governance here because its programme file on the default branch is not valid: the next controller takeover after it is fixed makes them';
}
const USAGE = 'Usage: toolkit-controller-settings.cjs show|render|set --here|--file <settings.json> [set: --owner-said "<words>" and --repository, --live-lanes <1-9>, --stack-profile [--app], --device or --folder] [--json]';

function main(argv = process.argv.slice(2), { stdout = process.stdout, stderr = process.stderr, environment = process.env, now, cwd = process.cwd(), registryOptions = {} } = {}) {
  let options;
  try { options = parseArgs(argv); } catch (error) { stderr.write(`${error.message}\n`); return 2; }
  try {
    let off = null;
    if (options.here) {
      const state = require('./toolkit-governance-state.cjs').governanceState(cwd, registryOptions);
      if (!state.repository_id || !state.repository) throw new SettingsError('SETTINGS_ARGUMENTS', 'This folder is not a GitHub repository Toolkit can identify, so it has no controller settings here. Run it in the repository.');
      options.file = localFile(state.repository_id, registryOptions);
      if (state.state !== 'ENABLED') off = ['DISABLED', 'UNDECIDED'].includes(state.state) ? HERE_OFF : hereUnread(state);
    }
    const settings = new ControllerSettings({ file: options.file, environment, ...(now ? { now } : {}) });
    // With --here and no file on this computer, only the takeover makes one (it moves the store copy). Where
    // governance is not ENABLED the takeover refuses, so the words say why and name the step instead.
    const none = options.here && !settings.read();
    const who = off || HERE_NONE;
    if (none && options.command !== 'show') throw new SettingsError('SETTINGS_MISSING', options.command === 'set' ? (off ? `There are no controller settings on this computer yet, so nothing was changed: ${off}.` : `There are no controller settings on this computer yet, so nothing was changed: run the controller takeover first (${HERE_NONE}), then set them.`) : `There are no controller settings on this computer yet: ${who}.`);
    if (options.command === 'show') {
      // The values stated in one line, the takeover's words, with or without a file (governed or not).
      const value = settings.read();
      const said = stated({ settings: value, app: settings.app() });
      stdout.write(options.json ? `${JSON.stringify({ settings: value, stated: said })}\n`
        : `${[`Controller settings: ${said.text}${said.ask ? `; ${said.ask}` : ''}.`, value ? JSON.stringify(value, null, 2) : options.here ? `No controller settings file on this computer yet: ${who}.` : 'No controller settings file yet.'].join('\n')}\n`);
      return 0;
    }
    if (options.command === 'render') {
      const rendered = settings.render();
      stdout.write(options.json ? `${JSON.stringify({ project_lines: rendered.project_lines, gate_route: rendered.gate_route })}\n`
        : `${['Project lines:', ...rendered.project_lines, '', 'Project memory line:', rendered.gate_route].join('\n')}\n`);
      return 0;
    }
    const result = settings.set(options.changes, { ownerSaid: options.ownerSaid });
    if (options.json) { stdout.write(`${JSON.stringify({ changed: result.changed, drift: result.drift, project_lines: result.project_lines, gate_route: result.gate_route })}\n`); return 0; }
    stdout.write(`${[result.changed.length ? `Changed and read back: ${result.changed.join(', ')}.` : 'Nothing changed: the settings already say that.',
      ...(result.drift ? [`Live lanes was saved as ${result.drift.from}, outside 1 to ${MAX_LANES}, so it was rewritten to ${result.drift.to} too.`] : []),
      '', 'Project lines:', ...result.project_lines, '', 'Project memory line:', result.gate_route,
      ...(result.changed.length ? ['', 'Saved on this computer only, which is where every controller check reads it; no other copy is kept.'] : [])].join('\n')}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof SettingsError)) { stderr.write(`Controller settings stopped on an unexpected problem (${error?.code || error?.name || 'Error'}). Nothing was changed that did not read back.\n`); return 2; }
    stderr.write(`${error.message}\n`);
    return error.code === 'SETTINGS_ARGUMENTS' ? 2 : 1;
  }
}

module.exports = Object.freeze({ APP_PROFILES, MAX_LANES, ControllerSettings, DEFAULT_REL, clampLanes, defaultSettings, deviceName, gatePin, laneDrift, lanesFrom, liveLanes, localFile, localSettings, profileFor, readSettings, refusedSession, renderLines, replaceFile, stated, storePath, main });
if (require.main === module) process.exitCode = main();
