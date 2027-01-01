'use strict';

// Merge trains that random edits, reverts and catch-ups made, kept as data for toolkit-train-part-of-member.test.cjs. Each is
// [the steps in words, the default branch's commit, the train's head, its members' heads, the commits]: a commit is a line of
// its parents and its files' texts in the order of FILES, "-" for none, and "boards" where it boards a member. Every number
// is the place of a commit in its own list, from 1. A text is two parts apart in the file, so git merges each by itself; P and
// Q parts are a member's, M the default branch's and O the train's own.

const FILES = Object.freeze(['a.js', 'b.js', 'c.js', 'd.js', 'note.md']);

// Trains that land part of a member. In most the merge that boards one is edited by hand.
const ASKS = [
  ['board #1 (a.js,b.js) edited in: b.js as at 1; revert 3; revert 4 and drop b.js; main moves: b.js,c.js; revert 5; revert 4; own: d.js is O2d1/O2d2', 6, 9, [2], `
- a1/a2 b1/b2 - - n
1 a1/P1a1 P1b0/P1b1 - - n
1+2 a1/P1a1 b1/b2 - - n boards
3 a1/a2 b1/b2 - - n
4 a1/P1a1 - - - n
1 a1/a2 - M3c1/M3c2 - n
5 a1/a2 b1/b2 - - n
7 a1/P1a1 b1/b2 - - n
8 a1/P1a1 b1/b2 - O2d1/O2d2 n
`],
  ['main moves: a.js,a.js; board #1 (b.js,b.js,a.js) edited in: a.js as at 2; board #2 (c.js,b.js) conflict kept ours b.js; revert 4 and drop a.js; revert 7; revert 9', 2, 10, [3, 6], `
- a1/a2 b1/b2 - - n
1 M1a1/M1a2 b1/b2 - - n
2 P2a0/M1a2 P2b0/P2b1 - - P2
2+3 M1a1/M1a2 P2b0/P2b1 - - P2 boards
2 M1a1/M1a2 - P3c1/P3c2 - n
5 M1a1/M1a2 - P3c1/P3c2 Q3d1/Q3d2 n
4+6 M1a1/M1a2 P2b0/P2b1 P3c1/P3c2 Q3d1/Q3d2 P2 boards
7 - b1/b2 P3c1/P3c2 Q3d1/Q3d2 n
8 - b1/b2 - - n
9 - b1/b2 P3c1/P3c2 Q3d1/Q3d2 n
`],
  ['board #1 (d.js) edited in: c.js as at 1; own: d.js as at 1; main moves: a.js; main moves: c.js,b.js; revert 5; board #2 (d.js) conflict kept ours d.js,note.md', 7, 10, [3, 9], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 - P1d1/P1d2 P1
2 a1/a2 b1/b2 Q1c1/Q1c2 P1d1/P1d2 P1
1+3 a1/a2 b1/b2 - P1d1/P1d2 P1 boards
4 a1/a2 b1/b2 - - P1
1 - b1/b2 - - n
6 - b1/M3b1 M3c1/M3c2 - n
5 a1/a2 b1/b2 - P1d1/P1d2 P1
7 - b1/M3b1 M3c1/M3c2 P4d1/P4d2 P4
8+9 - b1/M3b1 M3c1/M3c2 P1d1/P1d2 P1 boards
`],
  ['main moves: c.js; board #1 (b.js,c.js) edited in: c.js as at 2; main moves: c.js,d.js; catch up to 5; own: a.js is O2a0/O2a1; d.js as at 2; d.js as at 4; revert 7; main moves: d.js,d.js; catch up to 9; board #2 (a.js,c.js)', 9, 12, [3, 11], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 M1c1/M1c2 - n
2 a1/a2 P2b0/P2b1 P2c0/M1c2 - P2
2+3 a1/a2 P2b0/P2b1 M1c1/M1c2 - P2 boards
2 a1/a2 b1/b2 M3c0/M3c1 M3d1/M3d2 n
4+5 a1/a2 P2b0/P2b1 M3c0/M3c1 M3d1/M3d2 P2
6 O2a0/O2a1 P2b0/P2b1 M3c0/M3c1 - P2
7 a1/a2 P2b0/P2b1 M3c0/M3c1 M3d1/M3d2 P2
5 a1/a2 b1/b2 M3c0/M3c1 M3d1/M3d2 n
8+9 a1/a2 P2b0/P2b1 M3c0/M3c1 M3d1/M3d2 P2
9 - b1/b2 P5c0/P5c1 M3d1/M3d2 n
10+11 - P2b0/P2b1 P5c0/P5c1 M3d1/M3d2 P2 boards
`],
  ['board #1 (b.js); revert 3; main moves: d.js,d.js; main moves: b.js; revert 4 and b.js as at 1; board #2 (a.js,b.js,c.js) edited in: c.js as at 6', 6, 10, [2, 9], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/P1b1 - - n
1+2 a1/a2 b1/P1b1 - - n boards
3 a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 - - n
5 a1/a2 - - - n
4 a1/a2 b1/b2 - - n
6 P4a0/a2 P4b1/P4b2 P4c1/P4c2 - n
8 - P4b1/P4b2 P4c1/P4c2 - n
7+9 - P4b1/P4b2 - - n boards
`],
  ['board #1 (a.js,d.js); revert 4; main moves: c.js,d.js; own: d.js is O2d1/O2d2; own: b.js as a.js is; c.js as at 4', 6, 8, [3], `
- a1/a2 b1/b2 - - n
1 - b1/b2 - P1d1/P1d2 P1
2 - b1/b2 Q1c1/Q1c2 P1d1/P1d2 P1
1+3 - b1/b2 Q1c1/Q1c2 P1d1/P1d2 P1 boards
4 a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 M3c1/M3c2 M3d1/M3d2 n
5 a1/a2 b1/b2 - O2d1/O2d2 n
7 a1/a2 a1/a2 Q1c1/Q1c2 O2d1/O2d2 n
`],
  ['main moves: c.js; board #1 (a.js); board #2 (b.js) conflict kept ours a.js; revert 7; revert 4; own: c.js is O2c0/O2c1; board #3 (b.js); revert 10; board #4 (b.js,c.js) conflict kept ours b.js', 2, 15, [3, 6, 11, 14], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 M1c1/M1c2 - n
2 P2a0/P2a1 b1/b2 M1c1/M1c2 - P2
2+3 P2a0/P2a1 b1/b2 M1c1/M1c2 - P2 boards
2 a1/a2 P3b0/b2 M1c1/M1c2 - n
5 Q3a0/a2 P3b0/b2 M1c1/M1c2 - n
4+6 P2a0/P2a1 P3b0/b2 M1c1/M1c2 - P2 boards
7 P2a0/P2a1 b1/b2 M1c1/M1c2 - P2
8 a1/a2 b1/b2 M1c1/M1c2 - n
9 a1/a2 b1/b2 O2c0/O2c1 - n
1 a1/a2 P4b0/P4b1 - - n
10+11 a1/a2 P4b0/P4b1 O2c0/O2c1 - n boards
12 a1/a2 P4b0/P4b1 M1c1/M1c2 - n
2 a1/a2 P5b0/P5b1 - - n
13+14 a1/a2 P4b0/P4b1 - - n boards
`],
  ['main moves: b.js; board #1 (c.js); own: a.js is O2a0/a2; c.js is O2c0/P2c2; revert 5; board #2 (c.js,b.js,a.js) conflict kept ours c.js', 2, 8, [3, 7], `
- a1/a2 b1/b2 - - n
1 a1/a2 M1b0/b2 - - n
2 a1/a2 M1b0/b2 P2c1/P2c2 - n
2+3 a1/a2 M1b0/b2 P2c1/P2c2 - n boards
4 O2a0/a2 M1b0/b2 O2c0/P2c2 - n
5 a1/a2 M1b0/b2 P2c1/P2c2 - n
2 - - P3c1/P3c2 - n
6+7 - - P2c1/P2c2 - n boards
`],
  ['board #1 (a.js,d.js,a.js); board #2 (b.js,a.js,d.js) conflict kept ours a.js,d.js; revert 4; board #3 (c.js,c.js); main moves: d.js', 10, 9, [3, 5, 8], `
- a1/a2 b1/b2 - - n
1 P1a0/P1a1 b1/b2 - P1d1/P1d2 n
2 P1a0/P1a1 b1/b2 - P1d1/Q1d1 n
1+3 P1a0/P1a1 b1/b2 - P1d1/Q1d1 n boards
1 a1/P2a1 P2b0/b2 - P2d1/P2d2 n
4+5 P1a0/P1a1 P2b0/b2 - P1d1/Q1d1 n boards
6 a1/a2 P2b0/b2 - - n
1 a1/a2 b1/b2 P3c0/P3c2 - n
7+8 a1/a2 P2b0/b2 P3c0/P3c2 - n boards
1 a1/a2 b1/b2 - M4d1/M4d2 n
`],
  ['main moves: a.js; own: b.js as at 1; d.js as b.js is; board #1 (c.js,d.js) conflict kept ours d.js; revert 3; main moves: d.js; main moves: a.js,c.js', 8, 6, [4], `
- a1/a2 b1/b2 - - n
1 M1a0/M1a1 b1/b2 - - n
2 M1a0/M1a1 b1/b2 - b1/b2 n
2 M1a0/M1a1 b1/b2 P3c1/P3c2 P3d1/P3d2 P3
3+4 M1a0/M1a1 b1/b2 P3c1/P3c2 b1/b2 P3 boards
5 M1a0/M1a1 b1/b2 P3c1/P3c2 - P3
2 M1a0/M1a1 b1/b2 - M4d1/M4d2 n
7 a1/a2 b1/b2 - M4d1/M4d2 n
`],
  ['main moves: c.js; board #1 (b.js,b.js); board #2 (d.js,c.js,c.js); own: drop a.js; revert 7; board #3 (a.js,c.js, stacked) conflict kept ours c.js', 2, 10, [3, 5, 9], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 M1c1/M1c2 - n
2 a1/a2 P2b0/P2b1 M1c1/M1c2 - n
2+3 a1/a2 P2b0/P2b1 M1c1/M1c2 - n boards
2 a1/a2 b1/b2 P3c0/P3c1 P3d1/P3d2 P3
4+5 a1/a2 P2b0/P2b1 P3c0/P3c1 P3d1/P3d2 P3 boards
6 - P2b0/P2b1 P3c0/P3c1 P3d1/P3d2 P3
7 a1/a2 P2b0/P2b1 P3c0/P3c1 P3d1/P3d2 P3
3 a1/P4a1 P2b0/P2b1 M1c1/P4c1 - n
8+9 a1/P4a1 P2b0/P2b1 P3c0/P3c1 P3d1/P3d2 P3 boards
`],
  ['main moves: d.js; board #1 (c.js,c.js,b.js) edited in: b.js as at 2; revert 4; revert 5; main moves: b.js; own: d.js as b.js is; c.js as at 3; revert 8', 7, 9, [3], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 - M1d1/M1d2 n
2 a1/a2 P2b0/P2b1 P2c0/P2c2 M1d1/M1d2 P2
2+3 a1/a2 b1/b2 P2c0/P2c2 M1d1/M1d2 P2 boards
4 a1/a2 b1/b2 - M1d1/M1d2 n
5 a1/a2 b1/b2 P2c0/P2c2 M1d1/M1d2 P2
2 a1/a2 M5b0/M5b1 - M1d1/M1d2 n
6 a1/a2 b1/b2 P2c0/P2c2 b1/b2 P2
8 a1/a2 b1/b2 P2c0/P2c2 M1d1/M1d2 P2
`],
  ['board #1 (d.js); revert 3; own: d.js is O2d1/O2d2; d.js is O2d1/O2d1; revert 5; board #2 (d.js); board #3 (b.js); board #4 (c.js,a.js,b.js) conflict kept ours b.js', 1, 12, [2, 7, 9, 11], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 - P1d1/P1d2 P1
1+2 a1/a2 b1/b2 - P1d1/P1d2 P1 boards
3 a1/a2 b1/b2 - - n
4 a1/a2 b1/b2 - O2d1/O2d1 n
5 a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 - P2d1/P2d2 P2
6+7 a1/a2 b1/b2 - P2d1/P2d2 P2 boards
1 a1/a2 b1/P3b1 - - n
8+9 a1/a2 b1/P3b1 - P2d1/P2d2 P2 boards
1 - b1/P4b1 P4c1/P4c2 - n
10+11 - b1/P3b1 P4c1/P4c2 P2d1/P2d2 P2 boards
`],
  ['board #1 (d.js); board #2 (d.js,a.js,c.js) conflict kept ours d.js; own: a.js as at 6; b.js is O2b0/O2b1; drop c.js; revert 7; own: a.js as at 1; b.js as at 4; revert 9; main moves: d.js; revert 4', 11, 12, [3, 5], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 - P1d1/P1d2 P1
2 a1/a2 b1/b2 - Q1d0/Q1d1 P1
1+3 a1/a2 b1/b2 - Q1d0/Q1d1 P1 boards
1 - b1/b2 P2c1/P2c2 P2d1/P2d2 n
4+5 - b1/b2 P2c1/P2c2 Q1d0/Q1d1 P1 boards
6 - O2b0/O2b1 - Q1d0/Q1d1 P1
7 - b1/b2 P2c1/P2c2 Q1d0/Q1d1 P1
8 a1/a2 b1/b2 P2c1/P2c2 Q1d0/Q1d1 P1
9 - b1/b2 P2c1/P2c2 Q1d0/Q1d1 P1
1 a1/a2 b1/b2 - M3d1/M3d2 n
10 - b1/b2 P2c1/P2c2 - n
`],
  ['main moves: c.js; board #1 (b.js,b.js); board #2 (c.js,a.js,b.js) conflict kept ours b.js; revert 6; main moves: b.js; revert 7; revert 4', 8, 10, [3, 5], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 M1c1/M1c2 - n
2 a1/a2 P2b1/P2b2 M1c1/M1c2 - P2
2+3 a1/a2 P2b1/P2b2 M1c1/M1c2 - P2 boards
2 - b1/P3b1 P3c0/P3c1 - n
4+5 - P2b1/P2b2 P3c0/P3c1 - P2 boards
6 a1/a2 P2b1/P2b2 M1c1/M1c2 - P2
2 a1/a2 M6b0/b2 M1c1/M1c2 - n
7 - P2b1/P2b2 P3c0/P3c1 - P2
9 - b1/b2 P3c0/P3c1 - n
`],
  ['main moves: b.js; board #1 (b.js,c.js); board #2 (b.js,b.js,d.js) conflict kept ours b.js; revert 4; main moves: a.js; main moves: c.js; catch up to 9; main moves: c.js,c.js', 11, 10, [3, 5], `
- a1/a2 b1/b2 - - n
1 a1/a2 - - - n
2 a1/a2 P2b1/P2b2 P2c1/P2c2 - n
2+3 a1/a2 P2b1/P2b2 P2c1/P2c2 - n boards
2 a1/a2 P3b1/P3b1 - P3d1/P3d2 n
4+5 a1/a2 P2b1/P2b2 P2c1/P2c2 P3d1/P3d2 n boards
6 a1/a2 - - P3d1/P3d2 n
2 M4a0/M4a1 - - - n
8 M4a0/M4a1 - M5c1/M5c2 - n
7+9 M4a0/M4a1 - M5c1/M5c2 P3d1/P3d2 n
9 M4a0/M4a1 - M6c0/M5c2 - n
`],
  ['main moves: c.js; board #1 (d.js,d.js); main moves: d.js; revert 4; own: drop c.js; board #2 (c.js,c.js); own: c.js as at 3; board #3 (a.js,c.js,d.js) conflict kept ours note.md', 5, 12, [3, 8, 11], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 M1c1/M1c2 - n
2 a1/a2 b1/b2 M1c1/M1c2 P2d0/P2d2 P2
2+3 a1/a2 b1/b2 M1c1/M1c2 P2d0/P2d2 P2 boards
2 a1/a2 b1/b2 M1c1/M1c2 M4d1/M4d2 n
4 a1/a2 b1/b2 M1c1/M1c2 - n
6 a1/a2 b1/b2 - - n
5 a1/a2 b1/b2 - M4d1/M4d2 P5
7+8 a1/a2 b1/b2 - M4d1/M4d2 P5 boards
9 a1/a2 b1/b2 M1c1/M1c2 M4d1/M4d2 P5
5 - b1/b2 P6c0/P6c1 P6d0/P6d1 P6
10+11 - b1/b2 P6c0/P6c1 P6d0/P6d1 P5 boards
`],
];

// Trains that land each member whole or not at all.
const LANDS = [
  ['board #1 (b.js,c.js); revert 3; revert 4 and a.js as at 1; board #2 (b.js,d.js,d.js); revert 7; revert 8', 1, 9, [2, 6], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/P1b1 P1c1/P1c2 - n
1+2 a1/a2 b1/P1b1 P1c1/P1c2 - n boards
3 a1/a2 b1/b2 - - n
4 a1/a2 b1/P1b1 P1c1/P1c2 - n
1 a1/a2 P2b0/b2 - P2d0/P2d2 n
5+6 a1/a2 P2b0/P1b1 P1c1/P1c2 P2d0/P2d2 n boards
7 a1/a2 b1/P1b1 P1c1/P1c2 - n
8 a1/a2 P2b0/P1b1 P1c1/P1c2 P2d0/P2d2 n
`],
  ['board #1 (b.js); board #2 (a.js,b.js, stacked); revert 5; revert 6; revert 7; main moves: c.js; revert 6', 9, 10, [2, 4], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/P1b1 - - P1
1+2 a1/a2 b1/P1b1 - - P1 boards
2 P2a0/P2a1 P2b0/P1b1 - - P2
3+4 P2a0/P2a1 P2b0/P1b1 - - P2 boards
5 a1/a2 b1/P1b1 - - P1
6 P2a0/P2a1 P2b0/P1b1 - - P2
7 a1/a2 b1/P1b1 - - P1
1 a1/a2 b1/b2 M4c1/M4c2 - n
8 P2a0/P2a1 P2b0/P1b1 - - P2
`],
  ['board #1 (c.js,d.js,c.js); board #2 (b.js); revert 6; board #3 (a.js,b.js,b.js, stacked); revert 9; revert 10', 1, 11, [3, 5, 8], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 P1c0/P1c2 P1d1/P1d2 n
2 a1/a2 b1/b2 P1c0/P1c2 Q1d0/Q1d1 n
1+3 a1/a2 b1/b2 P1c0/P1c2 Q1d0/Q1d1 n boards
1 a1/a2 b1/P2b1 - - n
4+5 a1/a2 b1/P2b1 P1c0/P1c2 Q1d0/Q1d1 n boards
6 a1/a2 b1/b2 P1c0/P1c2 Q1d0/Q1d1 n
3 P3a0/a2 P3b1/P3b2 P1c0/P1c2 Q1d0/Q1d1 P3
7+8 P3a0/a2 P3b1/P3b2 P1c0/P1c2 Q1d0/Q1d1 P3 boards
9 a1/a2 b1/b2 P1c0/P1c2 Q1d0/Q1d1 n
10 P3a0/a2 P3b1/P3b2 P1c0/P1c2 Q1d0/Q1d1 P3
`],
  ['main moves: d.js,b.js; board #1 (a.js); board #2 (b.js,b.js, stacked); revert 6; board #3 (b.js,b.js); revert 9; own: a.js as at 2; own: drop b.js', 2, 12, [3, 5, 8], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/M1b1 - M1d1/M1d2 n
2 P2a0/P2a1 b1/M1b1 - M1d1/M1d2 n
2+3 P2a0/P2a1 b1/M1b1 - M1d1/M1d2 n boards
3 P2a0/P2a1 P3b0/P3b1 - M1d1/M1d2 P3
4+5 P2a0/P2a1 P3b0/P3b1 - M1d1/M1d2 P3 boards
6 P2a0/P2a1 b1/M1b1 - M1d1/M1d2 n
2 a1/a2 - - M1d1/M1d2 n
7+8 P2a0/P2a1 - - M1d1/M1d2 n boards
9 P2a0/P2a1 b1/M1b1 - M1d1/M1d2 n
10 a1/a2 b1/M1b1 - M1d1/M1d2 n
11 a1/a2 - - M1d1/M1d2 n
`],
  ['board #1 (d.js,d.js,c.js); board #2 (c.js,a.js, stacked); revert 5 and drop a.js; revert 6; revert 7 and b.js as at 5; revert 8', 1, 9, [2, 4], `
- a1/a2 b1/b2 - - n
1 a1/a2 b1/b2 P1c1/P1c2 P1d0/P1d1 P1
1+2 a1/a2 b1/b2 P1c1/P1c2 P1d0/P1d1 P1 boards
2 - b1/b2 P2c0/P1c2 P1d0/P1d1 P1
3+4 - b1/b2 P2c0/P1c2 P1d0/P1d1 P1 boards
5 - b1/b2 P1c1/P1c2 P1d0/P1d1 P1
6 - b1/b2 P2c0/P1c2 P1d0/P1d1 P1
7 - b1/b2 P1c1/P1c2 P1d0/P1d1 P1
8 - b1/b2 P2c0/P1c2 P1d0/P1d1 P1
`],
];

module.exports = Object.freeze({ ASKS, FILES, LANDS });
