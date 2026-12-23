#!/usr/bin/env node
'use strict';

// Remove Toolkit from this computer: its global rules, the app settings it set, its helper agent files
// and skill copies (the n8n skills it copied included), its Codex setup record and update reports, and
// its own folder, keeping only the key list, the recovery records and this removal's backup there.
//
// The plan prints the owner's screen (Removed, Kept, Never touched; long lists folded, --full unfolds
// them) and, after the AGENT_LINE, the agent's own steps: the plugin uninstall lines and the apply line
// with the plan code. Every line is one this removal found and that is true for it.
//
// It makes no Task Scheduler call: scheduled tasks an earlier Toolkit put into Windows Task Scheduler
// are not its to remove, and the owner deletes any that are left by hand there.
//
//   plan      read-only. Prints the list and a plan code that stands for exactly that list, and the
//             repositories that read governed on GitHub (every one the account administers, and those this computer has seen governed; one read each), with the
//             owner's question whether to turn governance off there first, noted for this session so
//             the owner's own reply gets a one-use ticket (toolkit-governance-bank.cjs).
//   turn-off  --confirm <plan code> --answers "<reference>: <answer>" --ticket <ticket>: the owner's
//             reply to that question with its ticket, which only they can give: the same turn-off as
//             `toolkit governance off` (toolkit-governance-turnoff.cjs) for each repository they chose;
//             each pull request merges only through Toolkit's merge card.
//   apply     needs --confirm <plan code> from the plan the owner was shown. A list that changed since
//             then gives a different code, and nothing is removed. --turn-off names the repositories
//             the owner chose; apply holds while any of them still reads on.
//
// It never touches a repository except a turn-off the owner chose, nor the env store or any key, nor
// anything the owner made (a clone's own governance "no" in its git folder included). App settings
// change only where Toolkit recorded its own value: Codex's project_doc_max_bytes line and helper
// limit block in config.toml, and Claude Code's subagent limit in settings.json (backups first). Claude
// Code's own settings that setup turned on (attribution, session messages, model switching, reading
// AGENTS.md) stay as they are, and so does every plugin Toolkit did not install. The other parts are in toolkit-remove-parts.cjs. The managed checkout and the rest of Toolkit's folder go
// last, and only once no Toolkit plugin or Toolkit permission line is left; the plan lists the plugin uninstall lines, which
// the agent runs after the owner's OK.
//
// --app is required: the agent first asks the owner whether to remove Toolkit from only the app it
// runs in or from every app, and never picks for them. With one app, that app's plugin, global rules, settings, helper files and skill copies go. What every app
// shares (Antigravity's rules and skill copies, the update reports and the Toolkit folder) goes only
// once no other app still has the Toolkit plugin; the plan names the shared parts found on the
// computer, whether they go or stay. --app all removes Toolkit from every app.
// The Claude desktop app's Toolkit copy from the claude.ai account is listed with the owner's own
// removal steps and never changed.
//
// Usage: node repo/scripts/toolkit-remove.cjs plan --app codex|claude-code|all [--full] [--json]
//        node repo/scripts/toolkit-remove.cjs apply --confirm <plan code> --app ... [--json]

const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const util = require('node:util');
const parts = require('./toolkit-remove-parts.cjs');
const { HOST_LABELS } = require('./agent-host-markers.cjs');
const { SECRET_SHAPES } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');

const SCHEMA = 'toolkit.remove-plan.v1';
const USAGE = 'Usage: node repo/scripts/toolkit-remove.cjs plan --app codex|claude-code|all [--full] [--json]\n'
  + '       node repo/scripts/toolkit-remove.cjs turn-off --app codex|claude-code|all --confirm <plan code> --answers "<reference>: <answer>" --ticket <ticket>\n'
  + '       node repo/scripts/toolkit-remove.cjs apply --confirm <plan code> --app codex|claude-code|all [--turn-off <owner/name>,...] [--json]';
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const TURN_OFF_OWNER = 'turn-off runs only with the owner\'s own reply to Turn governance off first? and the one-use ticket Toolkit gave this session with it, so nothing was turned off. An agent cannot answer for the owner: run plan again and ask them.';
const NEEDS_APP = 'remove needs --app: ask the owner first whether to remove Toolkit from only this app (--app codex or --app claude-code) or from every app (--app all). Nothing was planned or removed.';
const APPS = Object.freeze(['codex', 'claude-code', 'all']);
// The global rules file each app reads; Antigravity's is shared.
const RULE_HARNESS = Object.freeze({ codex: 'codex', 'claude-code': 'claude-code' });
const RULE_STATES_WITH_BLOCK = Object.freeze(['current', 'stale', 'tampered']);
const RULE_STATES_HELD = Object.freeze(['broken', 'not-utf8']);
// The Codex settings actions that write config.toml.
const CODEX_WRITES = Object.freeze(['restore', 'delete-file']);

class RemovalError extends Error {
  constructor(message, exitCode = 1) { super(message); this.name = 'RemovalError'; this.exitCode = exitCode; }
}

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
  return value;
}
const sha = value => crypto.createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');

// One plain line for the owner's screen, cut to the limit, with anything shaped like a secret (the
// reconciler's own screen) replaced, so a part's error never repeats a token.
function safeText(value, limit = 300) {
  const line = String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, limit);
  return SECRET_SHAPES.some(([, pattern]) => pattern.test(line)) ? '[removed: looked like a secret]' : line;
}

// Owns the read of what Toolkit left on this computer and the removal of exactly that. Every
// effect goes through an injected boundary: the global rules and the other removal parts.
class ToolkitRemoval {
  #rules; #parts; #plugins; #app;
  // rules: (harnesses) => a GlobalRules-shaped object with check() and remove() for those harnesses
  //   (null for every harness setup manages), or null to leave rules out.
  // parts: the other removal parts (toolkit-remove-parts.cjs), in the order apply runs them.
  // plugins: () => { 'claude-code': bool, codex: bool }, whether the Toolkit plugin is installed.
  // app: 'codex' or 'claude-code' removes Toolkit from that app; 'all' from every app.
  constructor({ rules = null, parts: extra = [], plugins = () => ({}), app = 'all' } = {}) {
    if (!APPS.includes(app)) throw new RemovalError(`--app takes ${APPS.join(', ')}; ${JSON.stringify(app)} is not one`);
    this.#app = app;
    this.#rules = rules; this.#parts = extra; this.#plugins = plugins;
  }

  // Read-only. The list of what would go and what stays, with the code that stands for it.
  plan() { return this.#read(); }

  // Whether the plugin is installed in each app, read once per plan or apply.
  #installed() {
    try { return this.#plugins() || {}; } catch { return {}; }
  }

  // The apps other than the one being removed that still have the Toolkit plugin: while there is one,
  // what every app shares stays.
  #othersKeeping(installed) {
    if (this.#app === 'all') return [];
    return Object.keys(parts.PLUGIN_STEPS).filter(host => host !== this.#app && installed[host] === true);
  }

  // Whether an item of `app` is in this removal.
  #inScope(app, sharedGoes) {
    if (this.#app === 'all' || app === 'any' || app === this.#app) return true;
    return app === 'shared' && sharedGoes;
  }

  #read() {
    const installedBefore = this.#installed();
    const othersKeeping = this.#othersKeeping(installedBefore);
    const sharedGoes = othersKeeping.length === 0;
    const owner = this.#rulesOwner(sharedGoes);
    const rules = owner ? owner.check().files.map(file => ({ harness: file.harness, file: file.display || file.file, state: file.state,
      action: RULE_STATES_WITH_BLOCK.includes(file.state) ? 'remove' : RULE_STATES_HELD.includes(file.state) ? 'held' : 'none', ...(file.detail ? { detail: file.detail } : {}) })) : [];
    // Codex's config.toml: Toolkit's raised project_doc_max_bytes line, when there is one. It is in
    // the plan code, so a line that appears or changes after the plan removes nothing.
    const limit = owner && typeof owner.docLimitOnRemove === 'function' ? owner.docLimitOnRemove() : null;
    const codexSettings = limit && limit.action !== 'none' ? { file: limit.file, action: limit.action,
      ...(limit.previous !== undefined ? { previous: limit.previous } : {}), ...(limit.detail ? { detail: limit.detail } : {}) } : null;
    // The shared parts found on this computer, named in the scope line whether they go or stay.
    const sharedFound = [];
    if (sharedGoes ? rules.some(file => file.harness === 'antigravity' && file.action === 'remove') : this.#antigravityRulesKept()) sharedFound.push("Antigravity's global rules");
    // A part that cannot be read is held, so the rest of the plan still shows.
    // Only the items of the app being removed, and the shared ones once no other app keeps Toolkit.
    // Each part learns whether an earlier step saves a backup: the Toolkit folder keeps the last
    // removal's backup only when this removal saves none of its own.
    let savesBackup = rules.some(file => file.action === 'remove') || CODEX_WRITES.includes(codexSettings?.action);
    const others = this.#parts.map(part => {
      let items;
      try { items = part.plan({ savesBackup }); } catch (error) { items = [{ what: part.title, action: 'held', detail: `could not be read (${safeText(error.message)})`, app: part.app }]; }
      const scoped = items.map(item => ({ item, app: item.app || part.app || 'shared' }));
      if (scoped.some(({ item, app }) => app === 'shared' && item.action === 'remove')) sharedFound.push(part.shared || part.title);
      items = scoped.filter(({ app }) => this.#inScope(app, sharedGoes)).map(({ item: { app: ignored, ...item } }) => item);
      if (items.some(item => item.action === 'save' || (item.action === 'remove' && item.backup === true))) savesBackup = true;
      const removing = items.filter(item => item.action === 'remove');
      return { key: part.key, title: part.title, label: part.label || part.title, ...(part.unit ? { unit: part.unit } : {}), items,
        ...(typeof part.summary === 'function' && removing.length ? { summary: part.summary(removing) } : {}) };
    });
    const body = { app: this.#app, rules, codex_settings: codexSettings, parts: others, kept_for: othersKeeping, shared_parts: sharedFound };
    // Not in the plan code: the agent uninstalls the plugins between the plan and apply.
    const plugins = Object.keys(parts.PLUGIN_STEPS).filter(host => installedBefore[host] === true && (this.#app === 'all' || host === this.#app));
    const nothing = !rules.some(file => file.action === 'remove') && !CODEX_WRITES.includes(codexSettings?.action)
      && !others.some(part => part.items.some(item => item.action === 'remove'));
    return { schema: SCHEMA, ...body, plugins, nothing, code: sha(body) };
  }

  // Whether Antigravity's global rules file holds the Toolkit block while another app keeps it there.
  #antigravityRulesKept() {
    if (!this.#rules || this.#app === 'all') return false;
    return this.#rules(['antigravity']).check().files.some(file => file.harness === 'antigravity' && RULE_STATES_WITH_BLOCK.includes(file.state));
  }

  // The global rules owner for this removal: the app's own file, and Antigravity's once shared items go.
  #rulesOwner(sharedGoes) {
    if (!this.#rules) return null;
    if (this.#app === 'all') return this.#rules(null);
    return this.#rules([RULE_HARNESS[this.#app], ...(sharedGoes ? ['antigravity'] : [])]);
  }

  // Removes exactly the confirmed list. A list that no longer matches the code removes nothing.
  apply(confirm) {
    const plan = this.#read();
    const sharedGoes = plan.kept_for.length === 0;
    if (typeof confirm !== 'string' || confirm !== plan.code) throw new RemovalError('The list is not the one that was confirmed (it changed, or no plan code was given), so nothing was removed. Run plan again and show the owner the new list.');
    let rules = [];
    let codex = null;
    // The rules remover also puts Codex's limit back, so it runs when either is in the plan.
    if (this.#rules && (plan.rules.some(file => file.action === 'remove') || CODEX_WRITES.includes(plan.codex_settings?.action))) {
      try {
        const removed = this.#rulesOwner(sharedGoes).remove();
        rules = removed.files.map(file => ({ harness: file.harness, file: file.display || file.file, result: file.action, ...(file.backup ? { backup: 'saved' } : {}) }));
        const limit = removed.doc_limit;
        // A held line the plan already showed as left alone is the planned outcome, printed once below.
        const plannedHold = limit?.action === 'held' && plan.codex_settings?.action === 'held';
        if (limit && !plannedHold && !['reported', 'unchanged'].includes(limit.action)) {
          codex = { file: limit.display || plan.codex_settings?.file || null, result: limit.action === 'held' ? 'failed' : limit.action,
            ...(limit.action === 'held' ? { reason: safeText(limit.detail || 'left alone') } : {}), ...(limit.backup ? { backup: 'saved' } : {}),
            ...(limit.load_check?.status ? { load_check: limit.load_check.status } : {}) };
        }
      } catch (error) { rules = [{ result: 'failed', reason: safeText(error.message) }]; }
    }
    // The other parts, in order; the Toolkit folder checks the plugins itself, and only the MCP report
    // runs after it. Each result carries the label its planned item had.
    const others = this.#parts.map(part => {
      const planned = plan.parts.find(item => item.key === part.key) || { items: [] };
      let done;
      try { done = part.apply(planned.items); } catch (error) { done = [{ what: part.title, result: 'failed', reason: safeText(error.message) }]; }
      const labelled = done.map(item => ({ label: planned.items.find(entry => entry.what === item.what)?.label || planned.label || part.title, ...item }));
      return { key: part.key, title: part.title, label: planned.label || part.title, ...(planned.unit ? { unit: planned.unit } : {}), results: labelled,
        held: planned.items.filter(item => !['remove', 'save'].includes(item.action) && !done.some(entry => entry.what === item.what)) };
    });
    // Whether the Toolkit folder stayed, and what it waits for, in the folder part's own words: a
    // plugin, the permission lines, or permission settings it could not read. A kept result with no
    // wait still keeps the folder (its next step is the general one).
    const folderKept = others.find(part => part.key === 'toolkit_folder')?.results.find(item => item.result === 'kept') || null;
    const folderWait = folderKept?.wait || null;
    const installed = this.#installed();
    const plugins = Object.keys(parts.PLUGIN_STEPS).filter(host => installed[host] === true && (this.#app === 'all' || host === this.#app));
    const ok = !rules.some(item => item.result === 'failed') && codex?.result !== 'failed'
      && !others.some(part => part.results.some(item => item.result === 'failed'));
    return { schema: 'toolkit.remove-result.v1', ok, app: plan.app, kept_for: plan.kept_for, shared_parts: plan.shared_parts, rules, codex_settings: codex,
      held_rules: plan.rules.filter(file => file.action === 'held'), held_codex_settings: plan.codex_settings?.action === 'held' ? plan.codex_settings : null, parts: others, plugins,
      folder_kept: Boolean(folderKept), ...(folderWait ? { folder_wait: folderWait } : {}) };
  }
}

// What removal never touches. Always true, whatever the removal finds.
const NEVER_TOUCHED = '- Your repositories, your keys (in the credential store), other plugins, and every setting, agent, skill and file you made yourself.';
// The line that starts what only the agent reads. The skill says to show the owner everything above it.
const AGENT_LINE = "Agent steps (not for the owner's screen):";
const FOLD_AT = parts.FOLD_AT;

const listOf = names => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
const bullet = (label, text) => `- **${label}:** ${text}`;
const parentOf = what => { const at = String(what).lastIndexOf('/'); return at > 0 ? String(what).slice(0, at) : null; };
const appsOf = hosts => listOf(hosts.map(host => parts.PLUGIN_STEPS[host]?.app || HOST_LABELS[host] || host));

// One group's lines for a list of [{ what, detail?, text?, label? }] under a label: each `text` item on
// its own line; the rest folded into counts per folder when longer than FOLD_AT (unless full, or
// noted with `onRequest` false for a result), else one line when they share a detail.
// `brief` shows an item's `short` line in place of its `text`: every screen after the first plan.
function groupLines(label, items, { unit = 'items', full = false, separator = ' (', onRequest = true, fold, brief = false } = {}) {
  const out = [];
  const byLabel = new Map();
  for (const item of items) { const name = item.label || label; (byLabel.get(name) || byLabel.set(name, []).get(name)).push(item); }
  let folded = false;
  for (const [name, list] of byLabel) {
    for (const item of list.filter(entry => entry.text)) out.push(bullet(name, brief && item.short ? item.short : item.text));
    const plain = list.filter(entry => !entry.text);
    if (!plain.length) continue;
    const said = item => `${item.what}${item.detail ? (separator === ' (' ? ` (${item.detail})` : `${separator}${item.detail}`) : ''}`;
    if (fold && name === label && !full) { out.push(bullet(name, fold)); folded = folded || plain.length > FOLD_AT; continue; }
    if (plain.length > FOLD_AT && !full) {
      folded = true;
      for (const parent of [...new Set(plain.map(item => parentOf(item.what)))]) {
        const count = plain.filter(item => parentOf(item.what) === parent).length;
        out.push(bullet(name, `${count} ${unit}${parent ? ` in ${parent}` : ''}${onRequest ? ' (full list on request)' : ''}`));
      }
      continue;
    }
    if (plain.length > FOLD_AT) { out.push(`- **${name}:**`, ...plain.map(item => `  - ${said(item)}`)); continue; }
    const details = [...new Set(plain.map(item => item.detail || ''))];
    if (details.length === 1) out.push(bullet(name, said({ what: listOf(plain.map(item => item.what)), detail: details[0] })));
    else for (const item of plain) out.push(bullet(name, said(item)));
  }
  return { lines: out, folded };
}

// Who the removal is for. The shared parts kept for another app are a Kept line.
function fromLine(app, keptFor = [], shared = []) {
  if (app === 'all') return '**From:** every app on this computer.';
  const alone = !keptFor.length && shared.length ? '; no other app has the Toolkit plugin, so the shared parts below go too' : '';
  return `**From:** ${HOST_LABELS[app]} only${alone}.`;
}

function sharedKeptLine(app, keptFor = [], shared = []) {
  if (app === 'all' || !keptFor.length || !shared.length) return [];
  return [bullet('Shared parts', `${listOf(shared)} ${shared.length === 1 ? 'stays' : 'stay'}, because ${appsOf(keptFor)} still ${keptFor.length === 1 ? 'has' : 'have'} the Toolkit plugin`)];
}

// What the plan says about Codex's config.toml.
function codexPlanText(codex) {
  if (codex.action === 'held') return `${codex.file}: left alone, ${codex.detail || 'its Toolkit lines are damaged'}; fix or remove the Toolkit lines by hand`;
  if (codex.action === 'delete-file') return `${codex.file}, which Toolkit created for its project_doc_max_bytes line alone`;
  return `project_doc_max_bytes in ${codex.file} goes back to ${codex.previous === 'none' ? "Codex's own default (Toolkit added the line)" : codex.previous}`;
}

// The owner's screen for a plan: Removed, Kept and Never touched, then the agent's own steps.
function describePlan(plan, { full = false } = {}) {
  const removed = [], kept = [];
  let folded = false;
  const add = (target, result) => { target.push(...result.lines); folded = folded || result.folded; };
  if (plan.plugins?.length) removed.push(bullet('Plugin', `AI Agent Toolkit in ${appsOf(plan.plugins)}, uninstalled after your yes`));
  const rules = plan.rules.filter(file => file.action === 'remove');
  if (rules.length) removed.push(bullet('Global rules', `the Toolkit block in ${listOf(rules.map(file => file.file))} (the rest of ${rules.length === 1 ? 'the file' : 'each file'} stays)`));
  const codex = plan.codex_settings;
  if (codex && codex.action !== 'held') removed.push(bullet('Codex instruction limit', codexPlanText(codex)));
  for (const part of plan.parts || []) {
    add(removed, groupLines(part.label || part.title, part.items.filter(item => item.action === 'remove'), { unit: part.unit, full, fold: part.summary }));
  }
  for (const file of plan.rules.filter(entry => entry.action === 'held')) kept.push(bullet('Global rules', `${file.file}: left alone, ${file.detail || file.state}; fix or remove the Toolkit lines by hand`));
  if (codex?.action === 'held') kept.push(bullet('Codex instruction limit', codexPlanText(codex)));
  for (const part of plan.parts || []) {
    const label = part.label || part.title;
    add(kept, groupLines(label, part.items.filter(item => item.action === 'save' || item.action === 'keep'), { unit: part.unit, full, separator: ': ', brief: full }));
    for (const item of part.items.filter(entry => entry.action === 'held')) kept.push(bullet(item.label || label, `${item.what}: left alone, ${item.detail || 'it could not be read'}`));
  }
  kept.push(...sharedKeptLine(plan.app, plan.kept_for, plan.shared_parts));
  const lines = ['**Remove Toolkit from this computer**', '', fromLine(plan.app, plan.kept_for, plan.shared_parts), ''];
  if (plan.nothing) lines.push("Nothing of Toolkit's is left to remove.", '');
  if (removed.length) lines.push('**Removed**', ...removed, '');
  if (kept.length) lines.push('**Kept**', ...kept, '');
  const governed = (plan.governance || []).filter(entry => entry.state === 'on').map(entry => entry.repository);
  const unchecked = (plan.governance || []).filter(entry => entry.state !== 'on').map(entry => entry.repository);
  if (governed.length || unchecked.length) {
    lines.push('**Governance**');
    if (governed.length) lines.push(bullet('On', `${listOf(governed)}. Removing Toolkit leaves ${governed.length === 1 ? 'it' : 'each'} as it is, unless you turn governance off first: one pull request each for you to merge`));
    const bare = (plan.governance || []).filter(entry => entry.state === 'on' && entry.unprotected), one = bare.length === 1, opened = bare.some(entry => entry.url);
    if (bare.length) lines.push(bullet('Protection off', `${listOf(bare.map(entry => `${entry.repository}${entry.url ? ` (turn-off pull request ${entry.url})` : ''}`))}: Toolkit's rulesets came off for a turn-off that did not finish. Turning ${one ? 'it' : 'them'} off finishes it; to keep ${one ? 'it' : 'them'} on, ${opened ? `close ${one ? 'that pull request' : 'each pull request'} and ` : ''}say toolkit governance in a copy of ${one ? 'it' : 'each'} first, which puts them back`));
    if (unchecked.length) lines.push(bullet('Not checked', `${listOf(unchecked)} (GitHub could not be read just now)`));
    // In the owner's question shape (toolkit-owner-format.cjs); chosenRepositories reads the reply. No
    // choice is marked: whether each repository stays governed is the owner's call alone.
    if (governed.length) {
      lines.push('', ...require('./toolkit-owner-format.cjs').ownerFormat.questionLines({ text: 'Turn governance off first?', choices: [
        { label: 'Turn off all', reason: `one turn-off pull request for each of the ${governed.length === 1 ? 'one repository' : `${governed.length} repositories`} above, for you to merge.` },
        { label: 'Choose which', reason: 'name the ones to turn off (owner/name); the rest stay on.' },
        { label: 'Keep all on', reason: 'governance stays as it is, and the repositories are left alone.' },
      ] }));
    }
    lines.push('');
  }
  lines.push('**Never touched**', governed.length ? NEVER_TOUCHED.replace('Your repositories,', 'Your repositories (unless you turn governance off above),') : NEVER_TOUCHED);
  lines.push(...ownerCommands(plan));
  if (!plan.nothing) lines.push('', 'Nothing changes until you say yes.');
  lines.push('', AGENT_LINE, ...agentPlanSteps(plan, { folded }));
  return lines;
}

// The owner's own commands the parts list (an item's `command`), each once, after the lists and in its
// own PowerShell block, so a list line never carries a command.
function ownerCommands(plan) {
  const commands = [...new Set((plan.parts || []).flatMap(part => part.items.map(item => item.command).filter(Boolean)))];
  if (!commands.length) return [];
  return ['', `**Your command${commands.length > 1 ? 's' : ''} first:** run ${commands.length > 1 ? 'each' : 'it'} in your own PowerShell, outside any agent. It shows Toolkit's permission lines, backs up the settings and waits for your Enter, then takes out only Toolkit's lines.`,
    ...commands.flatMap(command => ['', '```powershell', command, '```'])];
}

// The plugin uninstall lines for each app that still has the Toolkit plugin, and the app screen to
// give the owner when that app's command line is not available.
function uninstallSteps(hosts) {
  return hosts.map(host => {
    const step = parts.PLUGIN_STEPS[host];
    return `- Uninstall the ${step.app} plugin: ${step.lines.map(line => `\`${line}\``).join(', then ')}. Without its command line, ask the owner to ${step.ui}.`;
  });
}

function agentPlanSteps(plan, { folded }) {
  const app = `--app ${plan.app}`;
  const steps = [];
  const governed = (plan.governance || []).filter(entry => entry.state === 'on');
  if (governed.length) {
    steps.push(plan.question_noted
      ? `- Governance: ask the owner the Turn governance off first? question as its own question, with its three answers. Their own reply comes with a one-use ticket and the exact turn-off command (${app} --confirm ${plan.code}); only that turns anything off. Follow its agent steps, then add --turn-off with the repositories it turned off (comma-separated) to apply below. For Keep all on, turn nothing off.`
      : '- Governance: Toolkit could not note the Turn governance off first? question for this session, so the owner\'s reply to it cannot be used here and nothing can be turned off. Tell them so in one line; to turn governance off first, they start a new session and say remove toolkit there.');
  }
  if (plan.plugins?.length) steps.push("- After the owner's yes, first:", ...uninstallSteps(plan.plugins).map(line => `  ${line}`));
  if (!plan.nothing) steps.push(`- Then run apply ${app} --confirm ${plan.code}. A list that changed gets a new code and removes nothing: run plan again and ask again.`);
  if (folded) steps.push(`- The full lists, when the owner asks: run plan ${app} --full.`);
  if (!steps.length) steps.push('- None.');
  return steps;
}

// The rules remover's result codes, in plain words.
const RESULT_WORDS = Object.freeze({ removed: 'removed', 'deleted-file': 'put back; the file Toolkit created for it is deleted', 'restored-previous': 'put back to the earlier value',
  absent: 'nothing to remove', held: 'left alone', failed: 'failed', unchanged: 'unchanged', skipped: 'left alone', 'opted-out': 'already removed by you' });
const words = code => RESULT_WORDS[code] || String(code).replace(/-/g, ' ');

// The agent's step for a kept folder, by the folder part's own reason.
const FOLDER_WAITS = Object.freeze({
  plugin: 'the Toolkit plugin named on the folder line under Kept is uninstalled and the owner says `remove toolkit` again',
  lines: 'the owner has run their toolkit permissions --remove command and says `remove toolkit` again',
  unreadable: 'the owner has fixed the permission settings file that could not be read (see the folder line under Kept) and says `remove toolkit` again',
  other: 'the reason on the folder line under Kept is resolved and the owner says `remove toolkit` again',
});

// The closing lines after apply, in the same groups, then what is left to do.
function describeResult(result) {
  const removed = [], kept = [], failed = [], next = [];
  const fail = (label, what, reason) => failed.push(bullet(label, `${what}${reason ? ` (${reason})` : ''}`));
  const rulesGone = result.rules.filter(item => item.result === 'removed');
  if (rulesGone.length) removed.push(bullet('Global rules', `the Toolkit block in ${listOf(rulesGone.map(item => item.file))}`));
  for (const item of result.rules.filter(entry => !['removed', 'absent', 'failed'].includes(entry.result))) kept.push(bullet('Global rules', `${item.file || 'the rules files'}: ${words(item.result)}`));
  for (const item of result.rules.filter(entry => entry.result === 'failed')) fail('Global rules', item.file || 'the rules files', item.reason);
  for (const item of result.held_rules) kept.push(bullet('Global rules', `${item.file}: left alone, ${item.detail || item.state}`));
  const codex = result.codex_settings;
  if (codex) (codex.result === 'failed' ? failed : removed).push(bullet('Codex instruction limit', `${codex.file || "Codex's config.toml"}: ${words(codex.result)}${codex.reason ? ` (${codex.reason})` : ''}${codex.load_check ? `; Codex load check: ${codex.load_check}` : ''}`));
  if (result.held_codex_settings) kept.push(bullet('Codex instruction limit', `${result.held_codex_settings.file}: left alone, ${result.held_codex_settings.detail || 'its Toolkit lines are damaged'}`));
  const reconnect = [];
  for (const part of result.parts || []) {
    const label = part.label || part.title;
    const done = part.results.filter(item => item.result === 'removed');
    removed.push(...groupLines(label, done.map(({ reason, ...item }) => ({ ...item, ...(reason ? { detail: reason } : {}) })), { unit: part.unit, onRequest: false }).lines);
    const saved = part.results.filter(item => item.result === 'saved');
    kept.push(...groupLines(label, saved.map(({ text, ...item }) => item), { separator: ': ' }).lines);
    for (const item of part.results.filter(entry => entry.result === 'kept')) kept.push(bullet(item.label || label, `${item.what}${item.reason ? `: ${item.reason}` : ''}`));
    for (const item of part.results.filter(entry => entry.result === 'failed')) fail(item.label || label, item.what, item.reason);
    reconnect.push(...part.results.filter(entry => entry.reconnect).map(entry => entry.what));
    kept.push(...groupLines(label, part.held.filter(item => item.action !== 'held'), { separator: ': ', brief: true }).lines);
    for (const item of part.held.filter(entry => entry.action === 'held')) kept.push(bullet(item.label || label, `${item.what}: left alone, ${item.detail || 'it could not be read'}`));
  }
  if (reconnect.length) next.push(bullet('Reconnect MCP servers', `${listOf(reconnect)} ${reconnect.length === 1 ? 'keeps its' : 'keep their'} settings and ${reconnect.length === 1 ? 'key' : 'keys'}, but lost the key helper with the Toolkit folder. To use ${reconnect.length === 1 ? 'it' : 'one'} again, give it its key another way (in its own settings or the service's sign-in), or say \`setup toolkit\` and then \`toolkit env\``));
  if (result.plugins?.length) next.push(bullet('Still to do', `the Toolkit plugin is still installed in ${appsOf(result.plugins)}${result.folder_kept ? ', so the Toolkit folder stays' : ''}. Once it is uninstalled, say \`remove toolkit\` again${result.folder_kept ? ' to remove the folder' : ''}`));
  // The folder can also wait for Toolkit's permission lines; its reason is the Kept line.
  else if (result.folder_kept) next.push(bullet('Still to do', 'the Toolkit folder stays for the reason under Kept. Once that is done, say `remove toolkit` again to remove the folder'));
  const account = (result.parts || []).some(part => part.key === 'claude_account_copy' && part.held.length);
  if (account) next.push(bullet('The Claude app', 'it still runs Toolkit from your claude.ai account until you remove it there (the step is above)'));
  if (!result.plugins?.length && !result.folder_kept) next.push(bullet('New session', 'start a new session in each app so nothing of Toolkit stays loaded'));
  if (!result.ok) next.push(bullet('Some steps failed', 'nothing else was changed; say `remove toolkit` again to see what is left'));
  for (const name of result.turned_off || []) removed.push(bullet('Governance', `${name}: turned off, its turn-off pull request merged`));
  kept.push(...sharedKeptLine(result.app, result.kept_for, result.shared_parts));
  // One line per governed repository left on as it is (those turned off are under Removed). One whose
  // turn-off took Toolkit's rulesets off and never finished is not kept as it was: it is under Failed.
  for (const entry of (result.governance || []).filter(item => item.state === 'on')) {
    if (entry.unprotected) failed.push(bullet('Governance', `${entry.repository}: still on, but Toolkit's rulesets are off, so its default branch has no Toolkit protection. To put them back, ${entry.url ? `close its turn-off pull request (${entry.url}), then ` : ''}say setup toolkit, then toolkit governance in a copy of it`));
    else kept.push(bullet('Governance', `${entry.repository}: stays on; its files and checks stay, only this computer's Toolkit went`));
  }
  // A folder that waits for a plugin is still to remove, so nothing-left is not true then.
  const nothing = !removed.length && !failed.length && !result.folder_kept;
  const title = !result.ok ? '**Toolkit removal: some steps failed**' : result.folder_kept ? '**Toolkit removal: the Toolkit folder stays for now**' : '**Toolkit removal done**';
  const lines = [title, '', fromLine(result.app, result.kept_for, result.shared_parts), ''];
  if (nothing) lines.push("Nothing of Toolkit's was left to remove.", '');
  if (removed.length) lines.push('**Removed**', ...removed, '');
  if (failed.length) lines.push('**Failed**', ...failed, '');
  if (kept.length) lines.push('**Kept**', ...kept, '');
  lines.push('**Never touched**', NEVER_TOUCHED, '', '**Next**', ...next);
  const agent = [];
  if (result.plugins?.length) agent.push(...uninstallSteps(result.plugins));
  // After the plugin goes, the remove toolkit skill may be gone too, so the exact line is given.
  // The step names what the folder itself waits for (its reason under Kept), not a guess from the plugins.
  const once = result.plugins?.length ? 'the plugin is uninstalled and the owner says `remove toolkit` again, and the skill is gone' : (FOLDER_WAITS[result.folder_wait] || FOLDER_WAITS.other);
  if (result.folder_kept) agent.push(`- Once ${once}, run: node "${path.resolve(__filename)}" plan --app ${result.app || 'all'}`);
  if (agent.length) lines.push('', AGENT_LINE, ...agent);
  return lines;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!['plan', 'apply', 'turn-off'].includes(command)) throw new RemovalError(USAGE);
  const args = { command, confirm: null, json: false, full: false, app: null, answers: null, ticket: null, turnOff: [] };
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '--json') args.json = true;
    else if (rest[i] === '--full' && command === 'plan') args.full = true;
    else if (rest[i] === '--app' && rest[i + 1] && APPS.includes(rest[i + 1]) && !args.app) args.app = rest[++i];
    else if (rest[i] === '--confirm' && rest[i + 1] && command !== 'plan') args.confirm = rest[++i];
    else if (rest[i] === '--answers' && rest[i + 1] && command === 'turn-off' && args.answers === null) args.answers = rest[++i];
    else if (rest[i] === '--ticket' && rest[i + 1] && command === 'turn-off' && !args.ticket) args.ticket = rest[++i];
    else if (rest[i] === '--turn-off' && rest[i + 1] && command === 'apply') args.turnOff.push(...rest[++i].split(',').filter(Boolean));
    else throw new RemovalError(USAGE);
  }
  if (command !== 'plan' && !/^[a-f0-9]{64}$/.test(args.confirm || '')) throw new RemovalError(`${command} needs --confirm <plan code> from the plan the owner was shown.`);
  if (command === 'turn-off' && (typeof args.answers !== 'string' || !/^[0-9a-f]{32}$/.test(args.ticket || ''))) throw new RemovalError(TURN_OFF_OWNER);
  if (args.turnOff.some(name => !REPOSITORY.test(name))) throw new RemovalError('--turn-off takes owner/name repositories from the plan.');
  if (!args.app) throw new RemovalError(NEEDS_APP);
  return args;
}

// This run's host session (the one Toolkit's session-start hook marked), or null.
function hostSession(environment) {
  const id = environment.TOOLKIT_HOST_SESSION || environment.CODEX_THREAD_ID;
  return typeof id === 'string' && id !== '' && environment.CLAUDE_CODE_REMOTE !== 'true' ? id : null;
}

// Notes the plan's Turn governance off first? question for this session, bound to the plan code and
// the governed repositories listed, so the owner's next own reply gets a one-use ticket (the UserPromptSubmit
// hook, toolkit-governance-gate.cjs). false when there is nothing to ask or it could not be noted.
function noteQuestion(plan, governance, { environment, registryOptions }) {
  const listed = governance.filter(entry => entry.state === 'on').map(entry => entry.repository);
  const sessionId = hostSession(environment);
  if (!listed.length || !sessionId) return false;
  try {
    const bank = require('./toolkit-governance-bank.cjs');
    const epoch = new (require('./toolkit-governance-gate.cjs').SessionEpochs)({ registryOptions }).get(sessionId);
    return Boolean(epoch) && new bank.BankTickets({ registryOptions }).shown(sessionId, { epoch, repositoryMark: null, repositoryId: bank.REMOVE_QUESTION, root: null, bankReference: bank.removeReference(plan.code, listed) });
  } catch { return false; }
}

// The repositories an answer to Turn governance off first? chooses from `listed`: all for A, none for C,
// the ones named for B (owner/name, or a name only one listed repository has); null for anything else.
// Default deny: A and C count only as the whole answer, and B only with names that are all on the list,
// so a second answer or a change of mind in one message ("1A 2A", "A, no wait, C") turns nothing off
// (G2 round 1 M1). The question is printed numbered 1 (toolkit-owner-format.cjs), so a letter after that
// 1 (1A, 1 B, 1. C) is the same answer; any other number is not.
const ANSWER_MAX = 2000;
function chosenRepositories(answer, listed) {
  const said = String(answer ?? '');
  if (said.length > ANSWER_MAX) return null;
  const trimmed = said.trim().replace(/[.!]+$/, '').trim();
  // Plain characters only: a look-alike letter, an invisible character or a line break is not an answer.
  if (!/^[\x20-\x7e]+$/.test(trimmed)) return null;
  const text = trimmed.replace(/ +/g, ' ');
  const lower = text.toLowerCase();
  const card = '(?:1(?: ?\\. ?| )?)?';
  if (new RegExp(`^(?:${card}a(?: \\(turn off all\\))?|turn off all|all)$`).test(lower)) return [...listed];
  if (new RegExp(`^(?:${card}c(?: \\(keep all on\\))?|keep all on|keep all|none)$`).test(lower)) return [];
  const lettered = new RegExp(`^(?:${card}b(?: \\(choose which\\))?|choose which)(?:[ .,:;]+|$)`).exec(lower);
  const words = text.slice(lettered ? lettered[0].length : 0).split(/[\s,;]+/).map(word => word.replace(/[.:!)]+$/, '')).filter(word => word && !/^and$/i.test(word));
  if (!words.length) return null;
  const chosen = [];
  for (const word of words) {
    const named = listed.filter(name => name.toLowerCase() === word.toLowerCase() || name.split('/')[1].toLowerCase() === word.toLowerCase());
    if (named.length !== 1) return null;
    if (!chosen.includes(named[0])) chosen.push(named[0]);
  }
  return chosen;
}

// `turn-off`: the owner's own reply to the plan's Turn governance off first?, with the one-use ticket
// Toolkit gave this session with it. Each repository chosen is turned off the same way `toolkit
// governance off` does (toolkit-governance-turnoff.cjs turnOffByName), its own merge card next. Without
// that ticket, or for a list that changed since, nothing is turned off. What the owner said after the answer is
// checked as in front of every governance write (toolkit-governance-later-words.cjs): for each repository, and again
// just before its first change. `governed` is read by the caller.
const bareLine = (name, url = null) => `Toolkit's rulesets on ${name} are off, so its default branch has no Toolkit protection until ${url ? `its turn-off pull request (${url}) is merged` : 'this turn-off finishes'} or they are put back.`;
async function turnOffChosen(removal, args, governed, { log, deps, turnoff, environment, registryOptions }) {
  const bank = require('./toolkit-governance-bank.cjs');
  const { ChatReplies, REFERENCE_PREFIX } = require('./toolkit-governance-replies.cjs');
  const { AnswerCheck, noLine } = require('./toolkit-governance-later-words.cjs');
  const { WROTE } = require('./toolkit-governance-written.cjs');
  const { AnswerError } = require('./toolkit-governance-journey.cjs');
  const question = { repository_id: bank.REMOVE_QUESTION };
  const show = lines => { for (const line of lines) log(check.say(line)); };
  const replies = new ChatReplies({ registryOptions, session: hostSession(environment), cloud: false });
  const check = new AnswerCheck({ replies, print: show });
  const refuse = text => new RemovalError(check.say(text));
  let ticket;
  // Spent first, so an answer is used once whatever follows.
  try { ticket = replies.take(args.ticket, bank.REMOVE_QUESTION); } catch (error) { throw new RemovalError(error.message); }
  if (!ticket) throw new RemovalError(TURN_OFF_OWNER);
  const plan = removal.plan();
  const listed = governed.filter(item => item.state === 'on').map(item => item.repository);
  const reference = bank.removeReference(plan.code, listed);
  const asked = replies.asked(ticket);
  if (args.confirm !== plan.code || (asked || ticket).bank_reference !== reference || !args.answers.startsWith(`${ticket.bank_reference}:`)) {
    check.tell(question, asked || ticket);
    throw refuse('The list is not the one the owner answered (it changed since, or another plan code was given), so nothing was turned off. Run plan again and show the owner the new list.');
  }
  const app = `--app ${args.app}`;
  // The repositories a turn-off already took Toolkit's rulesets off, and its pull requests by repository: whatever is
  // answered, the first are said (bareLines) and no such merge is run on its own (startedLines).
  const off = new Set(governed.filter(item => item.state === 'on' && item.unprotected).map(item => item.repository));
  const pulls = new Map(governed.filter(item => item.state === 'on' && item.url).map(item => [item.repository, item.url]));
  const bareLines = (names = [...off]) => names.map(name => bareLine(name, pulls.get(name)));
  const startedLines = () => (pulls.size ? [`- The turn-off of ${listOf([...pulls.keys()])} had already started: run no merge of ${listOf([...pulls.values()])} before the owner says so. To keep governance on there instead, close the pull request and say toolkit governance in a copy of it, which offers to put Toolkit's rulesets back.`] : []);
  const keepLines = () => [AGENT_LINE, `- After the owner's yes to the removal, run apply ${app} --confirm ${plan.code} with no --turn-off.`, ...startedLines()];
  const parse = text => {
    const names = chosenRepositories(text, listed);
    if (names === null) throw new AnswerError('The answer is not A (turn off all), B with repositories from the list, or C (keep all on)');
    return { turnOff: names.length ? [...names].sort().join(' ') : 'keep' };
  };
  // The repositories the owner's message (`sender`) kept on. Where `only(text)` says it is nothing but that answer, an
  // earlier answer that turned one off ends and no other does; with more in it, it counts as any words about them.
  const keep = (names, sender, only) => replies.keptOn(sender ?? null, names.map(turnoff.repositoryIdOf), only);
  const chooses = names => text => util.isDeepStrictEqual(chosenRepositories(text, listed)?.sort(), [...names].sort());
  let { entry, answers, instead, only } = check.replied(question, ticket, args.answers);
  const answer = (text = answers) => text.replace(REFERENCE_PREFIX, '').trim();
  if (entry) check.tell(question, entry);
  if (entry === false) { keep(listed, ticket.sender, only); show([...bareLines(), '', ...keepLines()]); return 0; }
  // No new answer in the reply, or a yes to Still go ahead? that other words came before: the earlier answer is asked
  // about again, with those words.
  if (!entry || (instead && chosenRepositories(answer(), listed) === null)) {
    entry = replies.claim(bank.REMOVE_QUESTION);
    if (!entry) throw refuse('The earlier answer could not be read back, so nothing was turned off. Run plan again and ask again.');
    answers = entry.answer;
  } else if (instead) replies.drop();
  const chosen = chosenRepositories(answer(), listed);
  if (chosen === null) {
    replies.rearm(entry, { bankReference: reference });
    throw refuse('The answer is not A (turn off all), B with repositories from the list, or C (keep all on), so nothing was turned off. Ask the owner again in one line; their next own reply comes with a new ticket.');
  }
  if (!chosen.length) {
    keep(listed, entry.sender, chooses([]));
    show(['**Turn governance off first**', `Kept on: ${listOf(listed)}. ${off.size ? 'Nothing more' : 'Nothing'} was turned off.`, ...bareLines(), '', ...keepLines()]);
    return 0;
  }
  const transport = deps.transport || new (require('./toolkit-governance-proposal.cjs').GitHubProposalTransport)();
  const records = deps.records || new turnoff.TurnOffRecords({ registryOptions });
  const lines = ['**Turn governance off first**'], opened = [], stopped = [];
  const under = { mark: entry.words ?? null, chosen: parse(answer()), parse, first: answer(), to: [reference, entry.question], asked: entry.question, confirmed: entry.confirmed, sender: entry.sender };
  const bare = [], done = [];
  let more = null;
  for (const name of chosen) {
    let result;
    ({ result, more = null } = await check.under({ ...question, off: { repository_id: turnoff.repositoryIdOf(name), repository: name } }, under, () => {
      const off = turnoff.turnOffByName(name, { transport, rulesets: deps.rulesets || turnoff.ghRulesets, records, beforeWrite: () => check.beforeWrite() });
      check.wrote(WROTE.off({ name, bare: off.unprotected, url: off.pr?.url, unsure: off.unsure }));
      return off;
    }));
    if (more) break;
    if (result.unprotected) off.add(name);
    if (result.ok) {
      pulls.set(name, result.pr.url);
      opened.push({ name, url: result.pr.url });
      done.push(name);
      lines.push(turnoff.runningLine(result.pr.url), ...turnoff.keptLines(result.kept).map(line => line.replace(/^Kept: /, `Kept in ${name}: `)));
      continue;
    }
    stopped.push(name);
    if (result.unprotected) bare.push(name);
    if (result.unprotected || result.unsure?.length) done.push(name);
    lines.push(`Stopped: ${name}: ${result.reason}. ${[result.unprotected ? bareLine(name) : null, result.unsure?.length ? `Toolkit cannot tell whether ${result.unsure.join(' and ')} went through.` : null].filter(Boolean).join(' ') || `Nothing changed on ${name}.`}`);
  }
  // Words since the last repository's first change stop its merge too.
  if (!more) ({ more = null } = await check.under(question, under, () => null));
  if (more) {
    // The owner said more since: no further repository is turned off, and what was already done is said.
    const left = { ...more, part: done.length > 0 };
    show([...(lines.length > 1 ? lines : []), ...bareLines([...off].filter(name => !bare.includes(name))), ...(more.no ? [noLine(left)] : [])]);
    if (more.no) keep(chosen.filter(name => !done.includes(name)), more.from.sender, () => true);
    else check.ask(left, { entry: { ...entry, bank_reference: reference, part: left.part }, answer: answer() }, under.chosen, 'Say remove toolkit to be asked again.');
    show(['', ...(more.no ? keepLines() : [AGENT_LINE, ...(check.asking ? ['- Put the line and the question above in your closing message as printed and end your turn. The owner\'s own reply comes with a one-use ticket and the exact turn-off command: send it as that says. Never answer for them.'] : ['- Show the owner the line above and end your turn.']), ...startedLines()])]);
    return 0;
  }
  keep(listed.filter(name => !chosen.includes(name)), entry.sender, chooses(chosen));
  lines.push(...bareLines([...off].filter(name => !chosen.includes(name))));
  lines.push('', AGENT_LINE);
  if (opened.length) {
    lines.push(`- Wait for the checks of ${listOf(opened.map(item => item.url))} in one background wait (no checks reported counts as passing), then run each merge and do what Toolkit's merge hold says: the owner approves each merge there, never you. Ask nothing else meanwhile.`,
      `- Once each has merged, run apply ${app} --confirm ${plan.code} --turn-off ${opened.map(item => item.name).join(',')}; it holds while any still reads on.`);
  }
  if (stopped.length) lines.push(`- Tell the owner each Stopped line in plain words. To finish ${listOf(stopped)}, run plan again and ask again: an open turn-off pull request is reused, never a second one.${bare.length ? ' To keep one on instead, say toolkit governance in a copy of it, which offers to put Toolkit\'s rulesets back.' : ''}`);
  show(lines);
  return stopped.length ? 1 : 0;
}

// The rules owner for the given harnesses, kept to the ones setup manages; null means all of those.
function defaultRules(environment = process.env) {
  const { GlobalRules } = require('./toolkit-global-rules.cjs');
  return (only = null) => {
    const managed = GlobalRules.setupHarnesses({ environment });
    return new GlobalRules({ environment, harnesses: only ? managed.filter(harness => only.includes(harness)) : managed });
  };
}

// Returns the exit code; turn-off, which waits for its check, a promise of it.
function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log || console.log;
  const failed = error => {
    (deps.error || console.error)(error instanceof RemovalError ? error.message : 'Toolkit removal could not be planned; nothing was removed.');
    return error?.exitCode || 1;
  };
  try {
    const args = parseArgs(argv);
    const home = deps.home || os.homedir();
    const environment = deps.environment || process.env;
    const removal = new ToolkitRemoval({ app: args.app,
      rules: deps.rules !== undefined ? deps.rules : defaultRules(environment),
      parts: deps.parts !== undefined ? deps.parts : parts.defaultParts({ environment, home }),
      plugins: deps.plugins !== undefined ? deps.plugins : () => parts.pluginState({ environment, home }) });
    // The repositories whose governance reads on, on GitHub (turnoff.governedRepositories). They are
    // not in the plan code: a turn-off between plan and apply changes them, and each step reads them live.
    const turnoff = require('./toolkit-governance-turnoff.cjs');
    // Read from the same home this removal removes from (another home only in an isolated test fixture).
    const registryOptions = home === os.homedir() ? {} : { userHome: home, testOnly: true };
    const governed = () => (deps.governed ? deps.governed() : turnoff.governedRepositories({ registryOptions, records: new turnoff.TurnOffRecords({ registryOptions }), account: home === os.homedir() }));
    if (args.command === 'turn-off') return turnOffChosen(removal, args, governed(), { log, deps, turnoff, environment, registryOptions }).catch(failed);
    if (args.command === 'plan') {
      const plan = { ...removal.plan(), governance: governed() };
      plan.question_noted = noteQuestion(plan, plan.governance, { environment, registryOptions });
      for (const line of args.json ? [JSON.stringify(plan, null, 2)] : describePlan(plan, { full: args.full })) log(line);
      return 0;
    }
    // Read before the removal, which takes this computer's turn-off records with it.
    const before = governed();
    // A chosen turn-off holds the removal until its pull request merged and the repository reads off.
    const still = args.turnOff.filter(name => (deps.programmeFileState || turnoff.programmeFileState)(name) !== 'off');
    if (still.length) {
      removal.plan();
      const held = { ok: false, held: still };
      for (const line of args.json ? [JSON.stringify(held, null, 2)] : [`Held: governance still reads on for ${listOf(still)}, so nothing was removed. Merge ${still.length === 1 ? 'its' : 'each'} turn-off pull request first, then run apply again.`]) log(line);
      return 1;
    }
    const output = { ...removal.apply(args.confirm), governance: before.filter(entry => !args.turnOff.includes(entry.repository)), turned_off: args.turnOff };
    for (const line of args.json ? [JSON.stringify(output, null, 2)] : describeResult(output)) log(line);
    return output.ok ? 0 : 1;
  } catch (error) { return failed(error); }
}

module.exports = { ToolkitRemoval, RemovalError, SCHEMA, AGENT_LINE, NEVER_TOUCHED, describePlan, describeResult, parseArgs, main };

if (require.main === module) Promise.resolve(main()).then(code => { process.exitCode = code; });
