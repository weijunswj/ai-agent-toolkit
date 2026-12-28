'use strict';

// What Codex setup says when it refuses to go on. setup-codex-toolkit-plugin.cjs (the helper) throws a
// CodexSetupRefusal and prints its words. A full `setup toolkit` hides the helper's output, so the helper also prints
// the refusal's facts as one JSON line, and refusalFrom() writes the same words again from those facts. A fact that is
// not of its listed shape hides the whole refusal: no text of Codex, of a record or of another program goes through.
const path = require('node:path');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const MARKETPLACE = 'ai-agent-toolkit-local';
const PLUGIN = `ai-agent-toolkit@${MARKETPLACE}`;
const UNKNOWN = 'unknown';
const FOLDER_MAX = 1000;

const STEPS = ['marketplace-remove', 'marketplace-add', 'marketplace-added', 'marketplace-rebound', 'rollback-add', 'plugin-replacement', 'plugin-add', UNKNOWN];
const STATUSES = ['in-progress', 'failed-unverified', 'unreadable', UNKNOWN];

// Why setup cannot tell which folder Toolkit's marketplace is bound to (evaluateMarketplaceBinding names one).
const PROBLEMS = Object.freeze({
  'list-failed': 'Codex could not print its marketplace list',
  'list-unexpected': "Codex's marketplace list has a form setup does not know",
  ambiguous: "Codex names Toolkit's marketplace more than once",
  'not-listed': "Codex's config has Toolkit's marketplace, but its list does not",
  'not-in-config': "Codex's list has Toolkit's marketplace, but its config does not",
  'entry-unexpected': "Codex lists Toolkit's marketplace in a form setup does not know",
  'source-type': "Codex's config says Toolkit's marketplace is not a local folder",
  'config-keys': "Codex's config has settings for Toolkit's marketplace that setup does not know",
  'sources-differ': "Codex's config and its list name different folders for Toolkit's marketplace",
  'plugin-source': 'the installed plugin names another folder than the marketplace',
  [UNKNOWN]: 'the reason is not one setup can name',
});

// ---- the facts -----------------------------------------------------------------------------------

// A folder or file as a command can carry it in double quotes, in PowerShell and in Bash, or ''. PowerShell also ends
// a string at a curly quote. Signs that cannot be seen would make the command name another folder than it shows.
function commandPath(value) {
  if (typeof value !== 'string' || value.length > FOLDER_MAX) return '';
  const plain = value.replace(/^\\\\\?\\(?=[a-z]:\\)/i, '');
  if (!path.win32.isAbsolute(plain) || /["`$!<>|\u0000-\u001f\u007f-\u009f\u200b-\u200f\u201c-\u201f\u2028-\u202e\u2060-\u2069\ufeff]|\\$/.test(plain)) return '';
  return plain;
}

const versionFact = (value) => (typeof value === 'string' && value.length <= 40 && /^\d+\.\d+\.\d+$/.test(value) ? value : UNKNOWN);
const oneOf = (values) => (value) => (values.includes(value) ? value : UNKNOWN);
const countFact = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
// The Codex command line setup was given: '' for none, a plain name or a full path. Any other is not shown.
const commandLineFact = (value) => (value === '' || (typeof value === 'string' && /^[\w.-]{1,60}$/.test(value)) ? value : commandPath(value) || UNKNOWN);
const yesFact = (value) => value === true;
// The names Codex allows for a marketplace, which every command can carry.
const namesFact = (value) => (Array.isArray(value) ? value.filter((name) => typeof name === 'string' && /^[\w-]{1,100}$/.test(name)) : []);

// What is left of the folder the marketplace is bound to (codex-previous-folder.cjs), and what a last look at Codex saw.
const PREVIOUS = ['usable', 'gone', 'unreachable', 'unusable', UNKNOWN];
const SEEN = ['config-saved', 'other-folder', 'unclear', UNKNOWN];
const NEXT = ['record-not-ours', 'list-unreadable', 'rebind-unnamed', 'restore-previous', 'put-back', 'binding-unclear', 'second-copy',
  'other-source', 'many-plugins', 'other-version', UNKNOWN];

// Every refusal with its facts. Each fact has one reader, which gives back a value of its shape whatever it is handed:
// the helper writes facts through it, and setup takes only facts that it leaves as they are.
const FACTS = Object.freeze({
  'unfinished-step': { step: oneOf(STEPS), status: oneOf(STATUSES), next: oneOf(NEXT), problem: oneOf(Object.keys(PROBLEMS)), version: versionFact, count: countFact, journal: commandPath, aside: commandPath, named_folder: commandPath, this_folder: commandPath },
  'record-held': { journal: commandPath },
  'leftover-state': { this_folder: commandPath, copy_repaired: yesFact },
  'rebind-required': { current_source: commandPath, previous: oneOf(PREVIOUS), this_folder: commandPath, codex_cli: commandLineFact, copy_repaired: yesFact },
  'binding-unclear': { problem: oneOf(Object.keys(PROBLEMS)), copy_repaired: yesFact },
  'binding-changed': { seen: oneOf(SEEN), problem: oneOf(Object.keys(PROBLEMS)) },
  'downgrade-refused': { installed_version: versionFact, source_version: versionFact, copy_repaired: yesFact },
  'marketplace-folder-missing': { local: namesFact, fetched: namesFact, copy_repaired: yesFact },
  'codex-not-found': {},
});

function readFacts(reason, given) {
  return { reason_code: reason, ...Object.fromEntries(Object.entries(FACTS[reason]).map(([name, read]) => [name, read(given[name])])) };
}

// ---- the words -----------------------------------------------------------------------------------

const addCommand = (folder) => `codex plugin marketplace add ${quotedPath(folder)} --json`;
const NO_COMMAND = 'has a sign in its name that a command cannot carry safely';
const samePath = (left, right) => path.win32.resolve(left).toLowerCase() === path.win32.resolve(right).toLowerCase();

// Puts the marketplace back from the folder the record names, and from this Toolkit folder should that one be gone.
function putBack(facts, named, then) {
  const own = facts.this_folder ? `\`${addCommand(facts.this_folder)}\`` : '';
  if (facts.named_folder && (!own || samePath(facts.named_folder, facts.this_folder))) return `${named} with \`${addCommand(facts.named_folder)}\` and ${then}.`;
  if (facts.named_folder) return `${named} with \`${addCommand(facts.named_folder)}\` and ${then}. If that folder is gone, add this Toolkit folder instead with ${own} and run setup again.`;
  if (own) return `The record names no folder that a command can carry safely, so add this Toolkit folder with ${own} and run setup again.`;
  return `This Toolkit folder ${NO_COMMAND}. Move Toolkit to a folder with a plain name and run setup from there.`;
}

// `mv "a" "b"` works in PowerShell and in Bash.
function moveAside(facts) {
  const how = facts.journal && facts.aside ? `\`mv "${facts.journal}" "${facts.aside}"\`` : 'a rename of `ai-agent-toolkit-setup-journal.json` in the Codex home';
  return `keep the record under another name with ${how} and run setup again`;
}

const UNACCOUNTED = (facts) => `which the record does not account for. Check the two lists below, ${moveAside(facts)}; it then decides from what Codex reports.`;
const NEXT_WORDS = {
  'record-not-ours': (facts) => `the record cannot be read as one this setup wrote, so it cannot say what was there before. Check the two lists below, ${moveAside(facts)}; it then decides from what Codex reports.`,
  'list-unreadable': () => 'the Codex plugin list could not be read. Once `codex plugin list --json` prints it, run setup again.',
  'rebind-unnamed': (facts) => `the marketplace is missing, and the record is at a rebind that had not bound the new source yet, but it does not name the previous one. Check the two lists below and ${moveAside(facts)}; it then decides from what Codex reports.`,
  'restore-previous': (facts) => `the marketplace is missing, and the record is at a rebind that had not bound the new source yet. ${putBack(facts, 'Restore the previous source', 'run setup again; it then says how to approve the rebind')}`,
  'put-back': (facts) => `the marketplace is missing, but leftover Toolkit state is still in the Codex home. ${putBack(facts, 'Put the marketplace back', 'run setup again')}`,
  'binding-unclear': (facts) => `setup cannot tell which source the marketplace is bound to: ${PROBLEMS[facts.problem]}. Put that right, check it with \`codex plugin marketplace list --json\` and run setup again.`,
  'second-copy': () => `the one fresh copy that may follow a cut-off add was already begun, and the copy listed now does not verify. Remove it with \`codex plugin remove ${PLUGIN} --json\` and run setup again; it then installs from the start.`,
  'other-source': (facts) => `the marketplace is bound to ${facts.named_folder || 'another folder'}, ${UNACCOUNTED(facts)}`,
  'many-plugins': (facts) => `Codex lists ${facts.count} Toolkit plugins, ${UNACCOUNTED(facts)}`,
  'other-version': (facts) => `Codex lists a Toolkit plugin of ${facts.version === UNKNOWN ? 'a version setup cannot read' : `version ${facts.version}`}, ${UNACCOUNTED(facts)}`,
  [UNKNOWN]: () => 'check the two lists below and run setup again.',
};

// What this run did to Codex before it refused. Its own repair of the installed copy is the one thing it may have done.
const untouched = (facts) => (facts.copy_repaired
  ? 'Setup only wrote the start-up files of the installed copy again; it added, removed and replaced no marketplace and no plugin.'
  : 'No marketplace, plugin or cache changes were made.');
const SEEN_WORDS = {
  'config-saved': () => 'Codex or another program saved a setting in the Codex config while setup ran. Run setup again.',
  'other-folder': () => "Toolkit's marketplace is no longer bound to this folder. Check it with `codex plugin marketplace list --json` and run setup again.",
  unclear: (facts) => `${PROBLEMS[facts.problem]}. Put that right, check it with \`codex plugin marketplace list --json\` and run setup again.`,
  [UNKNOWN]: () => 'check it with `codex plugin marketplace list --json` and run setup again.',
};
const LISTS = '`codex plugin marketplace list --json`, `codex plugin list --json`';

// The switch in Codex's own commands, for when setup cannot make it. Codex keeps the plugin and its settings.
const switchByHand = (facts) => `run these two commands in this order:
  codex plugin marketplace remove ${MARKETPLACE} --json
  ${addCommand(facts.this_folder)}`;
const SWITCHED = '  then run setup again. It then installs this Toolkit copy. Where `codex` is not found, use the full path of the Codex command line instead.';

// The first line holds no folder: setup reads its own first line to tell a question from a failure.
const WORDS = {
  'unfinished-step': (facts) => [
    `A previous Toolkit Codex setup step (${facts.step}, status ${facts.status}) did not finish with verified readback. Not retrying any native marketplace or plugin operation.`,
    `  Next: ${NEXT_WORDS[facts.next](facts)}`,
    `  Review ${LISTS} and the Toolkit plugin cache. The journal${facts.journal ? ` at ${facts.journal}` : ''} records what was attempted; keep it as recovery evidence.`,
    '  Deleting or moving the journal does not authorise replaying the step: a later --write rechecks everything and still refuses a missing marketplace with leftover Toolkit state.',
  ],
  'record-held': (facts) => [
    'An earlier Codex setup record cannot be read and could not be moved aside. It stays as it was, and setup made no native marketplace or plugin change.',
    `  Next: close whatever holds the file${facts.journal ? ` ${facts.journal}` : ' `ai-agent-toolkit-setup-journal.json` in the Codex home'} and run setup again.`,
  ],
  'leftover-state': (facts) => [
    `Marketplace ${MARKETPLACE} is not configured, but this Codex home still holds Toolkit state from an earlier install.`,
    `  This is not a fresh install, so setup will not add the marketplace, remove the plugin or replace its cache. ${untouched(facts)}`,
    facts.this_folder
      ? `  Next: put the marketplace back with \`${addCommand(facts.this_folder)}\` and run setup again. It then installs this Toolkit copy.`
      : `  Next: this Toolkit folder ${NO_COMMAND}. Move Toolkit to a folder with a plain name and run setup from there.`,
    '  To keep another Toolkit copy instead, add that folder and run setup from it. Deleting leftover Toolkit plugin config or cache by hand is a separate owner decision for this Codex home; setup never does it from this state.',
  ],
  'rebind-required': (facts) => {
    const start = [
      `Codex's marketplace ${MARKETPLACE} is already bound to a different source. ${untouched(facts)}`,
      `  Bound now: ${facts.current_source || 'a folder that is not shown'}`,
      `  This copy: ${facts.this_folder || 'a folder that is not shown'}`,
    ];
    if (!facts.this_folder) return [...start, `  Next: this Toolkit folder ${NO_COMMAND}. Move Toolkit to a folder with a plain name and run setup from there.`];
    if (!facts.current_source) return [...start, `  Next: the folder bound now ${NO_COMMAND}. To use this copy instead, ${switchByHand(facts)}`, SWITCHED];
    if (facts.previous === 'unreachable') return [...start,
      '  The folder bound now cannot be reached: its drive is not connected, or this account may not read it.',
      `  Next: connect the drive or make the folder readable and run setup again. If you no longer need that copy, ${switchByHand(facts)}`, SWITCHED];
    if (facts.previous === 'unusable') return [...start,
      '  The folder bound now is there, but it holds no Toolkit copy that setup could go back to.',
      `  Next: to use this copy instead, ${switchByHand(facts)}`, SWITCHED];
    const cli = facts.codex_cli === UNKNOWN ? '' : facts.codex_cli && ` --codex-cli ${quotedPath(facts.codex_cli)}`;
    const script = facts.this_folder.includes('\\') ? path.win32 : path.posix;
    return [...start, ...(facts.previous === 'gone' ? ['  The folder bound now is not there any more, so there is nothing to go back to after the switch.', '  Is it on a disk that is not connected now? Then connect that disk and run setup again.'] : []),
      '  Next: to use this copy instead, approve the switch by running:',
      `  node ${quotedPath(script.join(facts.this_folder, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'))} --write --repo-root ${quotedPath(facts.this_folder)}${cli} --rebind-marketplace-from ${quotedPath(facts.current_source)}`,
      `  then run setup again.${facts.codex_cli === UNKNOWN ? ' Add --codex-cli with the Codex command line you gave setup.' : ''}`,
    ];
  },
  'binding-unclear': (facts) => [
    `The marketplace-source binding cannot be verified. ${untouched(facts)}`,
    `  Next: ${PROBLEMS[facts.problem]}. Put that right, check it with \`codex plugin marketplace list --json\` and run setup again.`,
  ],
  'binding-changed': (facts) => [
    'Setup looked at Codex again right before it replaced the plugin, and something was not as before. The plugin was not removed or replaced.',
    `  Next: ${SEEN_WORDS[facts.seen](facts)}`,
  ],
  'downgrade-refused': (facts) => [
    `Refusing downgrade: Codex already has ${facts.installed_version === UNKNOWN ? 'a Toolkit whose version is not a plain x.y.z' : `Toolkit ${facts.installed_version}`}, which is newer than this Toolkit copy (${facts.source_version}). ${untouched(facts)}`,
    '  Next: run setup from a Toolkit copy at that version or newer, or keep the newer version as it is.',
    `  To go back to this older copy, remove the newer one with \`codex plugin remove ${PLUGIN} --json\` and run setup again.`,
  ],
  'marketplace-folder-missing': (facts) => [
    `Codex cannot list its plugins, because the folder of another marketplace in its config is missing or holds no marketplace: ${[...facts.local, ...facts.fetched].map((name) => `\`${name}\``).join(', ') || 'one that is not named here'}. ${untouched(facts)}`,
    ...(facts.local.length ? [
      '  Next: put the folder back, or connect the disk it is on, and run setup again. If you no longer need that marketplace, take it out of Codex with:',
      ...facts.local.map((name) => `  codex plugin marketplace remove ${name} --json`),
    ] : []),
    ...(facts.fetched.length ? [
      `  ${facts.local.length ? 'Also have' : 'Next: have'} Codex fetch its own copy again with this, or put \`remove\` for \`upgrade\` if you no longer need that marketplace:`,
      ...facts.fetched.map((name) => `  codex plugin marketplace upgrade ${name} --json`),
    ] : []),
    '  then run setup again. Where `codex` is not found, use the full path of the Codex command line instead.',
  ],
  'codex-not-found': () => [
    'No usable Codex CLI with plugin marketplace commands was found. Nothing was changed in Codex.',
    '  Next: install or update Codex and run setup again, or run setup with --codex-cli and the full path of the Codex command line.',
  ],
};

// detail: what Codex or the computer said, for the helper's own output only.
class CodexSetupRefusal extends Error {
  constructor(reason, given = {}, detail = '') {
    const facts = readFacts(reason, given);
    super([...WORDS[reason](facts), detail && `  Read: ${detail}`].filter(Boolean).join('\n'));
    this.name = 'CodexSetupRefusal';
    this.facts = facts;
  }

  // The one line setup reads.
  get line() { return JSON.stringify({ ok: false, ...this.facts }); }
}

// The refusal in the helper's whole normal output, or null when that is not exactly one refusal line.
function refusalFrom(output) {
  let given;
  try { given = JSON.parse(output); } catch { return null; }
  if (!given || typeof given !== 'object' || !Object.hasOwn(FACTS, given.reason_code)) return null;
  const refusal = new CodexSetupRefusal(given.reason_code, given);
  return refusal.line === JSON.stringify(given) ? refusal : null;
}

module.exports = { CodexSetupRefusal, addCommand, refusalFrom };
