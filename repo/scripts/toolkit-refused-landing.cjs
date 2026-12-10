'use strict';

// Landing steps Claude Code's auto mode refused before they ran, and the answer when the agent tries
// the same call again. Claude Code runs no PostToolUseFailure hook for such a refusal; it runs
// PermissionDenied, whose only output the agent sees is "you may retry" (`retry`: proved on the
// desktop app's own engine, Claude Code 2.1.341, 10 Dec 2026: its additionalContext and systemMessage
// never reached the agent). So the PermissionDenied hook notes the refused call here and asks for the
// retry, and the PreToolUse hook answers that retry, before auto mode sees it again:
//   - a merge: the merge card (toolkit-merge-hold.cjs refusedMergeAnswer), so the owner taps instead of
//     typing the merge line;
//   - a merge train `land` or a refresh `--land-refresh`: the exact command the owner's allow line
//     holds (toolkit-landing-commands.cjs), alone, which auto mode never judges. Its merge step then
//     names the merge; a merge refused after it gets the card above.
// It only refuses, never allows, so a broken note store only loses the answer (fail open, as before),
// and the governance hook asks it only for a call nothing else refused or allowed: a merge the hold has
// since checked in full (the owner typed or tapped in between) runs as before.
// The failure this prevents (10 Dec 2026): train PR 1988 was refused three times this way and PRs 1984
// and 1989 once each, and every time the owner had to type the merge line.
//
// A note is for one session and the call's exact text, lives 5 minutes (the retry is the agent's next
// call) and is used once.

const fs = require('node:fs');
const path = require('node:path');

const FILE = 'refused-landings.json';
const SCHEMA = 1;
const TTL_MS = 5 * 60 * 1000;
const MOST = 20;
const MOST_CHARS = 4000;
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const TRAIN_LAND = /toolkit-merge-train\.cjs"?\s+land\b([^\r\n]*)/;
const REFRESH_LAND = /toolkit-cloud-workflows\.cjs"?\s[^\r\n]*--land-refresh\b/;
const REPO_FOLDER = /--repo\s+(?:"([^"]+)"|(\S+))/;
const GH_MERGE = /\bgh(?:\.exe)?"?\s+pr\s+merge\b/;
// Where a pasted step's own words end: a pipe, a redirection or a second command.
const STEP_END = /\s*(?:\|\|?|&&|;|[0-9]?>|<|`|\$\()/;

class RefusedLandings {
  #file; #now;

  constructor({ registryOptions = {}, now } = {}) {
    this.#file = path.join(require('./toolkit-user-state.cjs').userStateDirectory(registryOptions), FILE);
    this.#now = typeof now === 'function' ? now : () => (now === undefined ? Date.now() : new Date(now).getTime());
  }

  // The kind of landing step a shell call is: 'merge', 'land', 'refresh' or null.
  static kindOf(input) {
    if (!SHELL_TOOLS.has(String(input?.tool_name || ''))) return null;
    const command = input?.tool_input?.command;
    if (typeof command !== 'string' || !command || command.length > MOST_CHARS) return null;
    if (TRAIN_LAND.test(command)) return 'land';
    if (REFRESH_LAND.test(command)) return 'refresh';
    if (GH_MERGE.test(command)) return 'merge';
    return null;
  }

  #read() {
    try {
      const data = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      if (data?.schema !== SCHEMA || !Array.isArray(data.entries)) return [];
      const now = this.#now();
      return data.entries.filter(entry => entry && typeof entry.session === 'string' && typeof entry.command === 'string' && Number.isFinite(entry.at) && now - entry.at < TTL_MS && entry.at <= now);
    } catch { return []; }
  }

  #write(entries) {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temporary = `${this.#file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify({ schema: SCHEMA, entries: entries.slice(-MOST) })}\n`);
    fs.renameSync(temporary, this.#file);
  }

  // PermissionDenied: notes a refused landing step; true when it did, so the hook asks for the retry.
  note(input) {
    const kind = RefusedLandings.kindOf(input);
    const session = typeof input?.session_id === 'string' && input.session_id ? input.session_id : null;
    if (!kind || !session) return false;
    const command = input.tool_input.command;
    const entries = this.#read().filter(entry => !(entry.session === session && entry.command === command));
    this.#write([...entries, { session, command, kind, at: this.#now() }]);
    return true;
  }

  // PreToolUse: the note for this exact call in this session, removed as it is read, or null.
  take(input) {
    const kind = RefusedLandings.kindOf(input);
    const session = typeof input?.session_id === 'string' && input.session_id ? input.session_id : null;
    if (!kind || !session) return null;
    const entries = this.#read();
    const found = entries.find(entry => entry.session === session && entry.command === input.tool_input.command);
    if (!found) return null;
    this.#write(entries.filter(entry => entry !== found));
    return found;
  }
}

// The answer to a refused `land` or `--land-refresh` tried again: its exact allowed command, built from
// the refused call's own words where they fit the allow line, else with placeholders. Where the refused
// call already was that command, the owner's allow line is missing on this computer, and naming the
// same command would loop: the answer says so and names `toolkit permissions` instead.
function landAnswer(kind, command, { userHome } = {}) {
  const commands = new (require('./toolkit-landing-commands.cjs').LandingCommands)(userHome ? { userHome } : {});
  let exact = null;
  if (kind === 'land') {
    const words = (TRAIN_LAND.exec(command)?.[1] || '').split(STEP_END)[0].trim();
    try { exact = commands.land(words || '--manifest <file> --pr <train PR> --head <full SHA>'); } catch { exact = commands.land('--manifest <file> --pr <train PR> --head <full SHA>'); }
  } else {
    const folder = REPO_FOLDER.exec(command);
    const root = folder ? (folder[1] || folder[2]) : '<this repository\'s folder>';
    try { exact = commands.landRefresh(root); } catch { exact = commands.landRefresh('<this repository\'s folder>'); }
  }
  const what = kind === 'land' ? 'merge train land check' : 'refresh land check';
  const plain = text => String(text).trim().replace(/\\/g, '/').replace(/\s+/g, ' ');
  if (plain(command) === plain(exact)) {
    return { deny: `Toolkit: auto mode refused this ${what} before it ran, though it already is the exact command the owner's allow line covers, so the allow line for it is missing on this computer. Ask the user to add Toolkit's permission lines with \`toolkit permissions\`, and do not run this call again until they say it is added; a merge auto mode refuses after that gets Toolkit's merge card.` };
  }
  return { deny: `Toolkit: auto mode refused this ${what} before it ran, and it would refuse the same call again: the owner's allow line holds only the installed Toolkit copy's command, run alone with no pipe or redirection. Run exactly this instead, as its own call: ${exact} Then follow the merge step it prints; a merge auto mode refuses after that gets Toolkit's merge card.` };
}

// The PreToolUse answer for a call auto mode refused earlier in this session, or null. `mergeHold` is
// toolkit-merge-hold.cjs (its card is the merge's answer); `host` is the calling hook's host, for that card.
function refusedAnswer(input, { registryOptions = {}, now, environment = process.env, continuation = null, mergeHold, host } = {}) {
  const found = new RefusedLandings({ registryOptions, now }).take(input);
  if (!found) return null;
  if (found.kind === 'merge') return (mergeHold || require('./toolkit-merge-hold.cjs')).refusedMergeAnswer(input, { environment, registryOptions, now, host, continuation });
  return landAnswer(found.kind, found.command, registryOptions.testOnly === true && registryOptions.userHome ? { userHome: registryOptions.userHome } : {});
}

module.exports = Object.freeze({ FILE, TTL_MS, RefusedLandings, landAnswer, refusedAnswer });
