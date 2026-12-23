'use strict';

// Text from the repository's own files, made safe for an issue or a comment Toolkit posts (a weakness task, a
// landing story): one line, no mention that notifies or comment that opens inside it and hides the rest of the page.
const plain = (text, max = 200) => String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/@/g, '(at)').replace(/<!--/g, '< !--').trim().slice(0, max);

module.exports = Object.freeze({ plain });
