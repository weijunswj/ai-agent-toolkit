'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const commands = require('../scripts/toolkit-commands.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const claudeHook = require('../scripts/toolkit-governance-hook.cjs');

const SCRIPT = require.resolve('../scripts/toolkit-commands.cjs');

test('exactly these typed commands are recognised', () => {
  assert.deepEqual([...commands.PHRASES].sort(), ['controller takeover', 'governance setup', 'refresh governance', 'setup governance', 'toolkit cmd', 'toolkit command', 'toolkit env', 'toolkit governance',
    'toolkit governance off', 'toolkit memory tidy', 'toolkit refresh', 'toolkit refresh governance', 'toolkit setup', 'toolkit setup governance', 'toolkit show env', 'turn off governance']);
});

test('the governance tools are no longer typed commands: agents, setup and CI run them', () => {
  for (const subcommand of ['status', 'check', 'discover', 'security', 'migrate']) {
    assert.equal(commands.typedCommand(`toolkit governance ${subcommand}`), null, subcommand);
    assert.equal(commands.phraseContext(`toolkit governance ${subcommand}`), '', subcommand);
  }
});

test('setup governance and refresh governance, which Toolkit tells the user to say, open the governance guide', () => {
  for (const phrase of ['setup governance', 'toolkit setup governance', 'refresh governance', 'toolkit refresh governance']) {
    assert.deepEqual(commands.typedCommand(` ${phrase.toUpperCase()}. `), { phrase, action: 'guide' });
    assert.equal(commands.phraseContext(phrase).replace(`\`${phrase}\``, ''), commands.phraseContext('toolkit governance').replace('`toolkit governance`', ''), phrase);
  }
  assert.equal(commands.typedCommand('toolkit setup').action, 'setup', 'plain toolkit setup is still machine setup');
  assert.deepEqual(commands.typedCommand('please refresh governance'), { phrase: 'refresh governance', action: 'guide', typed: 'please refresh governance' }, 'a filler word changes nothing');
});

test('the governance guide runs setup, then offers the next step without answering for the user', t => {
  const script = path.join(__dirname, '..', 'scripts', 'toolkit-governance.cjs');
  // The guide names the managed Toolkit checkout when this computer records one (toolkit-governance-summary
  // covers that). Here no checkout is recorded, so it names this copy: an empty home folder for the test.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-commands-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home; process.env.USERPROFILE = home;
  t.after(() => { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  for (const phrase of ['toolkit governance', 'governance setup']) {
    assert.deepEqual(commands.typedCommand(` ${phrase.toUpperCase()}. `), { phrase, action: 'guide' });
    const context = commands.phraseContext(phrase);
    assert.ok(/'setup'/.test(fs.readFileSync(script, 'utf8').match(/const COMMANDS = Object\.freeze\(\[[^\]]*\]\)/)[0]));
    assert.ok(context.includes(`Run exactly \`node "${script}" setup\``), phrase);
    assert.match(context, /Each step asks one question, answered in the user's own words or with its letter, such as `1A`; how it shows \(text, a card or the end-of-turn box\) is the app's choice\./);
    assert.match(context, /Each step is shown once: after their reply, show only what Toolkit prints \(the next step included\), and never show a step again unless they type toolkit governance\./);
    assert.match(context, /one-use ticket/);
    // The bank's Agents line is for the agent alone; every app shows the owner the typed bank. A guide
    // that said "show its output in full" put the Agents line on the owner's screen.
    assert.match(context, /do what its paragraph that starts with `Agents` says\. That paragraph is for you alone: never show the user any of it\./);
    assert.match(context, /Show them the rest of the output once, as printed, never in a code block of your own/);
    assert.doesNotMatch(context, /AskUserQuestion|card input|wait/, 'no card is forced and no wait step');
    assert.doesNotMatch(context, /in full and as printed|every permission block/, 'never asks for the whole output, Agents paragraph included');
    assert.doesNotMatch(context, /--set|own terminal|toolkit governance enable/, 'no terminal hop and no switch flag');
    assert.match(context, /Never answer for the user\.$/);
    for (const other of ['status', 'check', 'discover', 'security', 'migrate', 'enable']) assert.ok(!context.includes(`toolkit-governance.cjs" ${other}`), `${phrase} runs ${other}`);
  }
  // The gate's answer phrases stay the gate's.
  assert.equal(commands.typedCommand('toolkit governance enable'), null);
});

test('governance answers and other governance wording stay with the gate or plain text', () => {
  const plain = ['toolkit governance enable', 'toolkit governance disable', 'toolkit governance decline', 'toolkit governance check --offline',
    'toolkit governance check --json', 'toolkit governance check please', 'run toolkit governance check', 'toolkit governance reopen', 'toolkit governance publish', 'governance check'];
  for (const text of plain) assert.equal(commands.phraseContext(text), '', text);
});

// Nothing routes `toolkit governance check` as a typed command (agents run toolkit-governance.cjs check
// themselves), so no Toolkit text may tell the owner, a coordinator or a workflow reader to type it.
// The changelog keeps its history; tests may name the phrase to prove it stays plain words.
test('no Toolkit text tells anyone to type toolkit governance check', () => {
  const root = path.join(__dirname, '..', '..');
  const skip = new Set([path.join(root, 'repo', 'docs', 'CHANGELOG.md'), path.join(root, 'repo', 'docs', 'changelog.d'), path.join(root, 'repo', 'tests')]);
  const hits = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (skip.has(file) || entry.name === 'node_modules') continue;
      if (entry.isDirectory()) { walk(file); continue; }
      if (!/\.(md|cjs|js|json|ya?ml|ps1|toml)$/.test(entry.name)) continue;
      fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, index) => { if (/toolkit governance check/i.test(line)) hits.push(`${path.relative(root, file)}:${index + 1}`); });
    }
  };
  for (const top of ['skills', 'repo', '.github', '.claude-plugin', '.codex-plugin']) if (fs.existsSync(path.join(root, top))) walk(path.join(root, top));
  for (const file of ['README.md', 'AGENTS.md']) if (fs.readFileSync(path.join(root, file), 'utf8').match(/toolkit governance check/i)) hits.push(file);
  assert.deepEqual(hits, []);
});

test('each typed command maps to its own action, whatever the letter case, spacing or closing full stop', () => {
  const cases = [
    ['toolkit cmd', 'list'], ['toolkit command', 'list'], ['toolkit refresh', 'refresh'], ['toolkit setup', 'setup'], ['toolkit show env', 'env'],
    ['  TOOLKIT   Show\tEnv.  ', 'env'], ['Toolkit Cmd', 'list'], ['toolkit env', 'env'], ['Toolkit Env.', 'env'], ['toolkit governance', 'guide'], ['Governance Setup', 'guide'],
  ];
  for (const [text, action] of cases) assert.equal(commands.typedCommand(text)?.action, action, text);
});

test('a message with words that are no command words, more lines or more length is plain text', () => {
  const plain = ['toolkit set env', 'toolkit cmd\ntoolkit setup', 'toolkit show env OPENAI_API_KEY', '<b>toolkit cmd</b>', 'what is toolkit governance', 'toolkit is broken',
    'please refresh the page', 'refresh', 'update', 'setup', 'takeover controller', 'controller', '', ' ', `toolkit cmd${' '.repeat(80)}`, null, undefined, 7, {}, ['toolkit cmd']];
  for (const text of plain) {
    assert.equal(commands.typedCommand(text), null, String(text));
    assert.equal(commands.phraseContext(text), '', String(text));
  }
});

// INT-TK421-1538 (owner, 4 Dec 2026): `governance refresh`, typed in a new chat, ran a copies refresh
// instead of the governance setup, because only exact phrases were commands. A message that means a
// command runs it, whatever the word order, a synonym or one small typo; one close to commands but on
// none has the agent ask once. Red on 0c10ffc: each of these read as plain text.
test('red-first (#1467): a typed command is read by intent: word order, synonyms, fillers, punctuation and one small typo', () => {
  const cases = [
    ['governance refresh', 'refresh governance', 'guide'], ['Governace refresh.', 'refresh governance', 'guide'], ['set up governance', 'governance setup', 'guide'],
    ['refresh toolkit', 'toolkit refresh', 'refresh'], ['update toolkit', 'toolkit refresh', 'refresh'], ['toolkit cmd please', 'toolkit cmd', 'list'],
    ['please toolkit cmd', 'toolkit cmd', 'list'], ['toolkit cmd!', 'toolkit cmd', 'list'], ['toolkit-cmd', 'toolkit cmd', 'list'], ['`toolkit cmd`', 'toolkit cmd', 'list'],
    ['toolkti cmd', 'toolkit cmd', 'list'], ['toolkit help', 'toolkit cmd', 'list'], ['toolkit keys', 'toolkit env', 'env'], ['governance off', 'turn off governance', 'off'],
    ['turn governance off', 'turn off governance', 'off'], ['tidy toolkit memory', 'toolkit memory tidy', 'memory'],
  ];
  for (const [text, phrase, action] of cases) {
    assert.deepEqual(commands.typedCommand(text), { phrase, action, typed: text.trim().replace(/\.$/, '').toLowerCase() }, text);
    assert.match(commands.phraseContext(text), new RegExp(`^Toolkit command: the user typed \`[^\`]+\`, which is the Toolkit command \`${phrase}\`\\. Do what it asks, and nothing else in its place\\. `), text);
  }
  // The exact phrase reads as before, and `controller takeover` is never read by intent.
  assert.deepEqual(commands.typedCommand('refresh governance'), { phrase: 'refresh governance', action: 'guide' });
  assert.equal(commands.commandIntent('takeover controller'), null);
});

test('red-first (#1467): a message close to commands but on none asks the user once, and runs nothing', () => {
  for (const [text, named] of [['governance refresh off', ['turn off governance', 'refresh governance']], ['toolkit setup env', ['toolkit setup', 'toolkit env']]]) {
    assert.equal(commands.typedCommand(text), null, text);
    const line = commands.phraseContext(text);
    assert.match(line, new RegExp(`^Toolkit command: the user's message \`${text}\` is close to more than one Toolkit command: \`${named[0]}\` or \`${named[1]}\`\\. Ask them once which one to run, and run nothing until they answer\\.$`), text);
  }
  assert.equal(commands.phraseContext('toolkit show'), "Toolkit command: the user's message `toolkit show` is close to the Toolkit command `toolkit show env` but is not it. Ask them once whether to run `toolkit show env`, and run nothing until they answer.");
  assert.match(commands.phraseContext('toolkit'), /is close to more than one Toolkit command: `toolkit cmd`, .* Ask them once which one to run/);
});

test('the context line names the phrase and the one action to take', () => {
  assert.match(commands.phraseContext('toolkit cmd'), /^Toolkit command: the user typed `toolkit cmd`\. Show the user this list exactly as written, then end your turn\. Run nothing\.\nToolkit commands/);
  assert.match(commands.phraseContext('toolkit setup'), /Treat it exactly as `setup toolkit`: follow the toolkit-setup skill\.$/);
  assert.match(commands.phraseContext('toolkit refresh'), /Treat it exactly as `refresh toolkit`: follow the toolkit-setup skill\.$/);
  const env = commands.phraseContext('toolkit show env');
  assert.match(env, /follow the toolkit-env skill and run its `edit` route/);
  assert.match(env, /Never run the one-key `set` prompt/);
});

test('the list shows only the commands a user types, and is what the script prints', () => {
  const list = commands.listText();
  const rows = commands.COMMANDS.flatMap(command => command.type);
  assert.deepEqual(rows, ['toolkit cmd', 'toolkit command', 'setup toolkit', 'toolkit setup', 'refresh toolkit', 'toolkit refresh', 'remove toolkit', 'toolkit memory tidy', 'toolkit env', 'toolkit show env',
    'toolkit governance', 'governance setup', 'turn off governance', 'toolkit governance off', 'controller takeover', 'merge N']);
  for (const phrase of rows) assert.ok(list.includes(`\`${phrase}\``), phrase);
  // Other governance phrases and older commands still work when typed, but the list leaves them out.
  for (const hidden of ['toolkit permissions', 'toolkit update scheduled task', 'setup governance', 'refresh governance', 'toolkit governance enable', 'toolkit governance disable']) assert.ok(!list.includes(`\`${hidden}\``), hidden);
  for (const subcommand of ['status', 'check', 'discover', 'security', 'migrate']) assert.ok(!list.includes(`toolkit governance ${subcommand}`), subcommand);
  // Every typed phrase is listed, or opens the same action as a listed one.
  const listedActions = new Set(rows.map(phrase => commands.typedCommand(phrase)?.action).filter(Boolean));
  for (const phrase of commands.PHRASES) assert.ok(rows.includes(phrase) || listedActions.has(commands.typedCommand(phrase).action), phrase);
  const run = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(run.status, 0);
  assert.equal(run.stdout, `${list}\n`);
});

test('the list is one two-column table per group, in group order, with every command in exactly one row', () => {
  const list = commands.listText();
  const lines = list.split('\n');
  assert.equal(lines[0], 'Toolkit commands (type one as your whole message):');
  assert.equal(lines.at(-1), 'Anything else: ask in your own words.');
  const headings = lines.filter(line => /^\*\*[^*]+\*\*$/.test(line)).map(line => line.slice(2, -2));
  assert.deepEqual(headings, [...commands.GROUPS]);
  assert.deepEqual(commands.GROUPS, ['Setup', 'Keys', 'Governance', 'Controller', 'Merge']);
  assert.equal(lines.filter(line => line === '| Type this | What it does |').length, commands.GROUPS.length);
  for (const command of commands.COMMANDS) {
    assert.ok(commands.GROUPS.includes(command.group), `${command.type[0]} has no known group`);
    assert.ok(!`${command.type.join('')}${command.does}`.includes('|'), `${command.type[0]} would break the table`);
    const row = `| ${command.type.map(text => `\`${text}\``).join(' or ')} | ${command.does} |`;
    assert.equal(lines.filter(line => line === row).length, 1, row);
    const section = lines.slice(0, lines.indexOf(row)).filter(line => /^\*\*[^*]+\*\*$/.test(line)).at(-1);
    assert.equal(section, `**${command.group}**`, command.type[0]);
  }
  assert.equal(lines.filter(line => line.startsWith('| `')).length, commands.COMMANDS.length);
});

// The skill sends every typed command to the script too, which prints the hooks' own line, so a chat
// with no hook line (hooks off or timed out) gets the same route. Read on its own, `toolkit governance`
// once became a status summary instead of the bank (#1373).
test('the toolkit-setup skill gets the line for any typed command from the script', () => {
  const skill = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'toolkit-setup', 'SKILL.md'), 'utf8');
  assert.match(skill.match(/^description: .*$/m)[0], /`setup toolkit`, `refresh toolkit`, [^\n]*`toolkit cmd`, `toolkit governance`, `refresh governance` and toolkit permissions/);
  assert.match(skill, /If the whole message looks like a typed Toolkit command \(such as `toolkit cmd`, `toolkit governance` or `refresh governance`\), run `node <Toolkit>\/repo\/scripts\/toolkit-commands\.cjs "<the message>"` from the managed Toolkit checkout and do exactly what the line it prints says\. For `toolkit governance` that is the guided governance setup \(its summary table where governance is on\), never a status or check summary\./);
  assert.doesNotMatch(skill, /hook line|as if the hook/, 'the skill waits for no hook');
  for (const phrase of commands.PHRASES) {
    const run = spawnSync(process.execPath, [SCRIPT, ` ${phrase.toUpperCase()}. `], { encoding: 'utf8' });
    assert.equal(run.status, 0, phrase);
    assert.equal(run.stdout, `${commands.phraseContext(phrase)}\n`, phrase);
  }
  for (const text of ['toolkit governance check', 'what is toolkit governance', '']) {
    const run = spawnSync(process.execPath, [SCRIPT, text], { encoding: 'utf8' });
    assert.equal(run.status, 1, text);
    assert.equal(run.stdout, '', text);
    assert.match(run.stderr, /^Not a typed Toolkit command: read the message as plain language\.$/m);
  }
  assert.equal(spawnSync(process.execPath, [SCRIPT, 'toolkit', 'cmd'], { encoding: 'utf8' }).status, 1, 'the message is one argument');
});

test('the how-to guide shows the same commands', () => {
  const guide = fs.readFileSync(path.join(__dirname, '..', 'docs', 'HOW-TO-USE.md'), 'utf8');
  for (const command of commands.COMMANDS) for (const text of command.type) assert.ok(guide.includes(`\`${text}\``), `${text} is missing from HOW-TO-USE.md`);
});

// INT-TK421-1538 (superseding the no-line rule of INT-TK421-1323): the prompt hooks add the one line for a
// typed command, read by intent, so routing never rests on the model loading the toolkit-setup skill. The
// Codex prompt hook is held to the same by the hook pack (CMD.typed-command-by-intent).
function prompt(decision, text, environment = {}) {
  const stubGate = { ...gate, PromptHold: class { decide() { return decision; } }, sessionIdOf: () => 'session' };
  const mergeHold = { recordPromptNote: () => ({ count: 0, note: '' }) };
  // In no repository, so the message carries nothing but the command's line, and no governed rules.
  return claudeHook.respond('UserPromptSubmit', { cwd: os.tmpdir(), prompt: text }, { gate: stubGate, mergeHold, environment });
}
const added = result => result.hookSpecificOutput?.additionalContext || '';

test('red-first (#1467): Claude Code prompt hook adds the typed command\'s line, read by intent, on a computer or in the cloud', () => {
  for (const environment of [{}, { CLAUDE_CODE_REMOTE: 'true' }]) {
    for (const phrase of commands.PHRASES) assert.equal(added(prompt({ action: 'pass' }, phrase, environment)), commands.phraseContext(phrase), phrase);
    assert.match(added(prompt({ action: 'pass' }, 'governance refresh', environment)), /^Toolkit command: the user typed `governance refresh`, which is the Toolkit command `refresh governance`\. Do what it asks, and nothing else in its place\. Show the user Toolkit's governance setup/);
    assert.match(added(prompt({ action: 'pass' }, 'refresh governance', environment)), /^Toolkit command: the user typed `refresh governance`\. .*Run exactly `node "[^"]*toolkit-governance\.cjs" setup`/);
    assert.match(added(prompt({ action: 'pass' }, 'governance refresh off', environment)), /close to more than one Toolkit command: `turn off governance` or `refresh governance`\. Ask them once which one to run/);
    for (const text of ['please refresh the page', 'what is toolkit governance', 'merge 12']) assert.deepEqual(prompt({ action: 'pass' }, text, environment), {}, text);
  }
  // Only the user's own typed text: a relayed Projects message is none.
  const wake = `<wake reason="mention" current-time="2026-11-11T05:00:00Z"><project id="chan_example" type="project"><thread ts="cmsg_thread"><message trigger="true" from="agent" trust="relay" id="cmsg_one" sent-at="2026-11-11T05:00:00Z">governance refresh</message></thread></project></wake>`;
  assert.deepEqual(prompt({ action: 'pass' }, wake), {});
});

// The command line is advice only: if toolkit-commands.cjs cannot load, both real hook files still pass
// the message in a governed repository, where a hook failure would hold it.
test('red-first (#1467): a prompt hook whose command reader cannot load still passes the message, adding no line', () => {
  const fixtures = require('./toolkit-governed-fixture-support.cjs');
  const home = fixtures.governedHome();
  const repo = fixtures.makeGoverned(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-commands-broken-')), 'commands-broken');
  try {
    const env = { ...process.env, TOOLKIT_GOVERNANCE_OFFLINE: '1', HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
      CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex') };
    for (const key of Object.keys(env)) if (/^(TOOLKIT_GATE_|TOOLKIT_NATIVE_HELPER_|CLAUDE_CODE_REMOTE)/.test(key)) delete env[key];
    const preload = path.join(__dirname, 'toolkit-test-module-blocker-preload.cjs');
    const scripts = path.join(__dirname, '..', 'scripts');
    const hooks = [[path.join(scripts, 'toolkit-governance-hook.cjs'), '--event', 'UserPromptSubmit'], [path.join(scripts, 'toolkit-codex-helper-hook.cjs')]];
    for (const [hook, ...args] of hooks) {
      const send = blocked => spawnSync(process.execPath, ['--require', preload, hook, ...args], { cwd: repo, encoding: 'utf8', timeout: 20000, windowsHide: true,
        input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: repo, prompt: 'governance refresh', session_id: 'commands-broken' }), env: { ...env, TOOLKIT_TEST_BLOCKED_MODULES: blocked } });
      const intact = send('');
      assert.equal(intact.status, 0, `${hook}: ${intact.stderr}`);
      assert.match(intact.stdout, /the Toolkit command `refresh governance`/, hook);
      const broken = send('toolkit-commands.cjs');
      assert.equal(broken.status, 0, `${hook}: ${broken.stderr}`);
      assert.doesNotMatch(`${broken.stdout}${broken.stderr}`, /Toolkit command|"block"|"deny"|governance check failed/, hook);
    }
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('Claude Code prompt hook: a refusal, the governance question and other governance context are returned unchanged', () => {
  assert.deepEqual(prompt({ action: 'block', reason: 'refused' }, 'toolkit cmd'), { decision: 'block', reason: 'refused' });
  const shown = prompt({ action: 'pass', context: 'governance question' }, 'toolkit cmd');
  assert.equal(shown.hookSpecificOutput.additionalContext, 'governance question');
  assert.equal(shown.systemMessage, undefined, 'no card notice: how a question shows is the app\'s choice');
  assert.equal(prompt({ action: 'pass', context: 'a reply ticket' }, 'toolkit cmd').hookSpecificOutput.additionalContext, 'a reply ticket');
});
