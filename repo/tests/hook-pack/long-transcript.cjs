'use strict';

// A hook-pack fixture's transcript (toolkit-hook-pack.cjs, fixture.transcript), with `olderMb` older rows
// first when a row asks for a long chat (fixture.transcript_older_mb): each a tool-result-sized progress row
// of about 1 MB dated `olderAt`, so the transcript passes the owed check's read window with the row's own
// entries at its newest end. Written row by row, never held whole in memory.

const fs = require('node:fs');
const path = require('node:path');

const OLDER_MB_MAX = 300;

// `olderMb` undefined writes no older rows; given, it must be a whole number from 1 to OLDER_MB_MAX with
// `lines` given too, else the fixture is refused here, before anything is written.
function writeTranscript(file, lines, { olderMb, olderAt = new Date(0) } = {}) {
  if (olderMb !== undefined && (!Array.isArray(lines) || !Number.isInteger(olderMb) || olderMb < 1 || olderMb > OLDER_MB_MAX)) {
    throw new Error(`fixture.transcript_older_mb needs a transcript and a whole number of megabytes from 1 to ${OLDER_MB_MAX}`);
  }
  if (!Array.isArray(lines)) return;
  const handle = fs.openSync(file, 'w');
  try {
    const older = `${JSON.stringify({ type: 'progress', timestamp: olderAt.toISOString(), data: 'x'.repeat(1024 * 1024 - 100) })}\n`;
    for (let count = 0; count < (olderMb || 0); count += 1) fs.writeSync(handle, older);
    fs.writeSync(handle, `${lines.join('\n')}\n`);
  } finally {
    fs.closeSync(handle);
  }
}

// An entry with each top-level field written "{minutes_ago:N}" as that time, an ISO timestamp. `ago` gives the
// date that many milliseconds back.
function dated(entry, ago) {
  return Object.fromEntries(Object.entries(entry).map(([key, value]) => {
    const minutes = typeof value === 'string' && /^\{minutes_ago:(\d{1,5})\}$/.exec(value);
    return [key, minutes ? ago(Number(minutes[1]) * 60000).toISOString() : value];
  }));
}

// Lines added at the end, as the app adds its records; the file is made when it is not there.
function appendLines(file, lines) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, lines.map(line => `${line}\n`).join(''));
}

module.exports = Object.freeze({ OLDER_MB_MAX, appendLines, dated, writeTranscript });
