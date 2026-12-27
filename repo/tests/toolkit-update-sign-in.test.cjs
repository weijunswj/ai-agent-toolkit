'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Setup and the session start's updater try a fetch again with the saved sign-in when Git could not sign in, whatever
// language Git speaks. Git is a stand-in here: it speaks French or German unless it is started in plain English. One
// row per input, for both: [what Git says in English, in the user's language, which helper holds the sign-in, the
// tries, whether it was fetched]. Until Git was started in plain English, all but the last stopped after one try.

const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { loadWithCommands } = require('./support/toolkit-fetch-race-fixture.cjs');

const PLAIN = '';
const FIRST = 'credential.helper=manager';
const SECOND = 'credential.helper=manager-core';
const ROWS = [
  ["fatal: could not read Username for 'https://example.com': terminal prompts disabled", "fatal : impossible de lire le nom pour 'https://example.com'", FIRST, [PLAIN, FIRST], true],
  ["fatal: Authentication failed for 'https://example.com/x.git/'", "Schwerwiegend: Anmeldung fehlgeschlagen bei 'https://example.com/x.git/'", SECOND, [PLAIN, FIRST, SECOND], true],
  ['fatal: unable to access: The requested URL returned error: 401', 'fatal : lecture impossible : 401', FIRST, [PLAIN, FIRST], true],
  ["fatal: could not read Username for 'https://example.com': No such device or address", 'fatal : impossible de lire le nom', null, [PLAIN, FIRST, SECOND], false],
  ['fatal: unable to access: Could not resolve host: example.com', 'fatal : adresse inconnue', FIRST, [PLAIN], false],
];

const PLACES = {
  'setup-toolkit-core.cjs': (fetch) => { try { fetch('folder', 'main'); return { ok: true }; } catch (error) { return { ok: false, words: error.message }; } },
  'toolkit-local-bridge.cjs': (fetch) => { const result = fetch('folder', 'main', 'refs/toolkit/fetch/1'); return { ok: result.ok, words: result.stderr }; },
};

for (const [script, start] of Object.entries(PLACES)) {
  for (const [english, theirs, holder, tries, fetched] of ROWS) {
    test(`${script} | ${theirs}`, () => {
      const tried = [];
      const git = (program, args, options) => {
        assert.match(path.basename(program), /^git(?:\.exe)?$/i);
        const helper = args[0] === '-c' ? args[1] : PLAIN;
        tried.push(helper);
        if (helper && helper === holder) return { status: 0, stdout: '', stderr: '' };
        return { status: 128, stdout: '', stderr: options.env?.LC_ALL === 'C' ? english : theirs };
      };
      const { fetchWithCredentialFallback } = loadWithCommands(script, ['fetchWithCredentialFallback'], git, os.tmpdir());
      const { log } = console;
      console.log = () => {};
      let answer;
      try { answer = start(fetchWithCredentialFallback); } finally { console.log = log; }
      assert.deepEqual([tried, answer.ok], [tries, fetched], answer.words);
      if (!fetched) assert.ok(answer.words.includes(english), answer.words);
    });
  }
}
