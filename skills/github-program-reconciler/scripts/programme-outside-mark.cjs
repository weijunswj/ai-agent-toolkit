'use strict';

// The comment that puts an open issue outside the programme: `OUTSIDE-PROGRAMME` alone on its first line, its reason
// after it, by an account that can write here (writer-standing.cjs).

const { firstCounted } = require('./writer-standing.cjs');

const MARKER = 'OUTSIDE-PROGRAMME';
const REASON_LIMIT = 200;
const lines = comment => String(comment?.body || '').split(/\r?\n/);

// The reason of the first mark that counts, or null. `readPage(page)` answers one page of a hundred comments. With no
// mark that counts and one whose author could not be read, it throws, so the issue is never said to need a place.
function outsideReason(writers, readPage) {
  let unread = null;
  for (let page = 1; page < 100; page += 1) {
    const comments = writers.bind(readPage(page));
    let mark = null;
    try { mark = firstCounted(comments.filter(comment => lines(comment)[0].trim() === MARKER)); }
    catch (error) { if (error.code !== 'WRITER_UNREAD') throw error; unread ||= error; }
    if (mark) return lines(mark).slice(1).join(' ').trim().slice(0, REASON_LIMIT) || `marked ${MARKER}`;
    if (comments.length < 100) break;
  }
  if (unread) throw unread;
  return null;
}

module.exports = Object.freeze({ outsideReason });
