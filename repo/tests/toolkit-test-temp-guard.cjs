'use strict';

// Temp, Notepad and editor isolation for test files that run the Toolkit bridge or setup. Require it
// before anything else reads the temp folder or loads the bridge. It points this test process,
// and every child that inherits its environment, at a private temp folder, which it removes when
// the test file finishes. It fails
// the test file if the real Toolkit update-report folder gains files while the file runs, but for the report
// of an update this computer made of its own Toolkit folder (isOwnUpdate says by which facts). Reports written
// there are real: action-required ones open on the owner's screen. The guard never deletes
// anything in the real folder.
//
// It also loads toolkit-test-editor-preload.cjs here and, through NODE_OPTIONS, in the same
// children: the bridge's Notepad open of an action-required report gets an inert stand-in, and
// the test file fails if any other Notepad launch, or an editor open of a toolkit env edit file,
// reached the process layer (none opens).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after } = require('node:test');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { samePath } = require('../scripts/toolkit-canonical-path.cjs');
const { managedCheckoutIn } = require('../scripts/toolkit-hub-folder.cjs');
const { SEMVER, TOOLKIT_VERSION } = require('../scripts/toolkit-version.cjs');

// repo/scripts/run-tests.cjs gives each run its own temp folder (removed when the run finishes)
// and names the temp root it started with in TOOLKIT_TEST_REAL_TEMP, so the guard still watches
// the owner's real report folder.
const REAL_REPORT_DIR = path.join(process.env.TOOLKIT_TEST_REAL_TEMP || os.tmpdir(), 'ai-agent-toolkit', 'update-reports');
const EDITOR_PRELOAD = path.join(__dirname, 'toolkit-test-editor-preload.cjs');
// Read before a test changes the home folder.
const OWN_TOOLKIT = managedCheckoutIn(path.join(os.homedir(), '.ai-agent-toolkit'));
const STARTED = Math.floor(Date.now() / 1000);

function realReportNames() {
  try { return new Set(fs.readdirSync(REAL_REPORT_DIR)); }
  catch (error) {
    if (error.code === 'ENOENT') return new Set();
    throw error;
  }
}

// NODE_OPTIONS splits on spaces outside double quotes and reads a backslash inside them as an escape.
function preloadOption(file) {
  const portable = process.platform === 'win32' ? file.replace(/\\/g, '/') : file;
  return `--require="${portable.replace(/["\\]/g, '\\$&')}"`;
}

// The real user-level instruction files the global rules installer owns a block in, and the real
// retired helper preset files a refresh removes. The preload refuses writes and removals there, so a
// test that forgets to isolate its home cannot change them (on 2 Dec 2026 one removed the real presets).
if (!process.env.TOOLKIT_TEST_PROTECTED_FILES) {
  const home = os.homedir();
  const claude = process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codex = process.env.CODEX_HOME || path.join(home, '.codex');
  process.env.TOOLKIT_TEST_PROTECTED_FILES = JSON.stringify([
    path.join(claude, 'CLAUDE.md'),
    path.join(codex, 'AGENTS.md'),
    path.join(codex, 'config.toml'),
    path.join(home, '.gemini', 'GEMINI.md'),
    ...['toolkit-g0-helper', 'toolkit-g1-helper'].flatMap(name => [path.join(claude, 'agents', `${name}.md`), path.join(codex, 'agents', `${name}.toml`)]),
  ]);
}

// Whether this computer's own update wrote a report, by what the report says of itself: it moved this computer's own Toolkit folder, at a
// time within this file's, and that folder's own record of moves holds the very move as its last one by then. No other report tells of that
// move, and the Toolkit that wrote it is of another version than this checkout, as a test that runs this one on the real home would say all
// the rest too. A fact that is missing, there twice or unreadable tells nothing apart.
const factOf = (text, label) => { const said = [...text.matchAll(new RegExp(`^- ${label}: \`([^\`]*)\`$`, 'gm'))]; return said.length === 1 ? said[0][1] : ''; };
function isOwnUpdate(name) {
  try {
    const read = one => fs.readFileSync(path.join(REAL_REPORT_DIR, one), 'utf8').replaceAll('\r\n', '\n'); const text = read(name); const fact = label => factOf(text, label);
    const [from, to, version] = [fact('Previous commit'), fact('Toolkit updated to commit'), fact('Running bridge version')]; const at = Date.parse(fact('Time \\(SGT\\)').replace(/^(\S+) (\S+) SGT$/, '$1T$2+08:00')) / 1000;
    if (fact('repo update status') !== 'updated' || from === to || !SEMVER.test(version) || version === TOOLKIT_VERSION || !samePath(fact('Configured repo path'), OWN_TOOLKIT) || !(at >= STARTED && at <= Date.now() / 1000)) return false;
    const moves = fs.readFileSync(path.join(OWN_TOOLKIT, '.git', 'logs', 'HEAD'), 'utf8').split('\n').filter(Boolean).map(line => /^([0-9a-f]{40}) ([0-9a-f]{40}) .*> (\d+) [+-]\d{4}(?:\t|$)/.exec(line));
    const last = moves.every(Boolean) && moves.filter(move => Number(move[3]) <= at).at(-1); if (!last || last[1] !== from || last[2] !== to) return false;
    return [...realReportNames()].every(one => one === name || factOf(read(one), 'Toolkit updated to commit') !== to || factOf(read(one), 'Previous commit') !== from);
  } catch { return false; }
}

const before = realReportNames();
const privateTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-test-temp-'));
for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = privateTemp;

const launchRecord = path.join(privateTemp, 'editor-launches.jsonl');
process.env.TOOLKIT_TEST_EDITOR_RECORD = launchRecord;
process.env.TOOLKIT_TEST_REAL_REPORTS = REAL_REPORT_DIR;
const option = preloadOption(EDITOR_PRELOAD);
if (!String(process.env.NODE_OPTIONS || '').includes(option)) {
  process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, option].filter(Boolean).join(' ');
}
require(EDITOR_PRELOAD);

function recorded() {
  try { return fs.readFileSync(launchRecord, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

after(() => {
  const notes = recorded(); const launches = notes.filter(note => note.command); const written = new Set(notes.map(note => note.report));
  const added = [...realReportNames()].filter(name => !before.has(name) && (written.has(name) || !isOwnUpdate(name)));
  removeTempFolder(privateTemp);
  const problems = [];
  if (added.length) {
    problems.push(`${added.length} Toolkit update report(s) appeared in the real report folder ${REAL_REPORT_DIR} while this test file ran `
      + `(${added.slice(0, 3).join(', ')}${added.length > 3 ? ', ...' : ''}). ${added.some(name => written.has(name)) ? 'A test of this file wrote there: it ran the bridge or setup with the real temp folder.'
        : 'This computer may have updated its own Toolkit meanwhile, which these reports do not show for certain: run this file again. If it is red again, a test ran the bridge or setup with the real temp folder.'} Nothing was deleted.`);
  }
  if (launches.length) {
    problems.push(`${launches.length} Notepad or editor launch(es) reached the process layer while this test file ran and were refused, so no window opened `
      + `(first: ${launches[0].command.join(' ')}). Only the bridge's spawn('notepad.exe', ...) report open has a test stand-in; `
      + 'route the open through it or extend toolkit-test-editor-preload.cjs.');
  }
  if (problems.length) throw new Error(problems.join(' '));
});

module.exports = Object.freeze({ REAL_REPORT_DIR, privateTemp });
