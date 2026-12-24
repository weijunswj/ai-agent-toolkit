'use strict';

// How Claude Code reads what a hook printed, for the hook test pack (repo/scripts/toolkit-hook-pack-ends.cjs, which
// holds what every host reads the same way): the text it takes as the answer, and the answers it refuses though it
// knows each of their fields.

// Blanks around an answer are dropped, a byte-order mark among them.
const trimmed = stdout => stdout.trim();

// None: it acts on every field it knows.
const refuses = () => false;

module.exports = Object.freeze({ refuses, trimmed });
