#!/usr/bin/env node
'use strict';

// Opening outline: the shape of a thread's opening transcript entry, with none of its text. The release
// real-host smoke runs it inside its one cloud Projects G2 spawn (hook design playbook) and stores the
// output in the evidence store. The failure it prevents: no raw capture of a cloud thread's opening is on
// record, so the gate route reader (toolkit-gate-route.cjs) copies one recorded shape (a nonce session
// context, escaped wake text). If the cloud host sends another shape, the reader can take project
// instructions or a quoted relay as the thread's brief, and nobody sees it; a hand-made capture could also
// copy private text (project instructions, file names, ids) into the store.
//
// It reads the entry the gate route reader reads (readTranscript) and prints JSON: the tags in order (names,
// attribute names and the values of a few host attributes that hold fixed words), with tags inside the
// project instructions only counted; the session context's form and its nonce's length and character
// classes, never the nonce; HTML escape counts per part (context, wake, note); `<` counts inside the wake's
// message and the coordinator's note; and the reader's own reading (gate and whether a host relay decided).
// `differences` lists each way the opening is not the recorded shape:
//   bare-context        a `<session-context>` with no nonce;
//   nonce-shape         a nonce that is not 8 to 128 letters and digits (the reader would not find the
//                       host's context);
//   unclosed-context    the context's close is missing;
//   no-context          the entry does not open with a session context;
//   no-spawn-wake       no spawn wake between the context and the relay;
//   no-spawn-relay      no spawn relay after the context;
//   raw-in-wake-message a raw `<` in the wake's message text (the host escaped it in the recorded shape);
//   raw-in-note         a raw `<` in the coordinator's note (not yet recorded either way);
//   reader-not-relay    the reader did not take the host's relay as the brief.
// Any difference means the reader needs a new rule; the smoke's G2 row still passes on its own checks.
// Read-only: it loads only node built-ins and the gate route reader, and never writes.

const gateRoute = require('./toolkit-gate-route.cjs');

// The host attributes whose values are fixed words, printed when the value is one short lowercase word.
const WORD_ATTRIBUTES = Object.freeze(['reason', 'type', 'from', 'trust', 'role', 'trigger', 'untrusted']);
// Tags the host writes inside its session context; any other tag there is counted, not named.
const CONTEXT_TAGS = Object.freeze(['session-context', 'project-instructions']);
const NONCE_RULE = /^[A-Za-z0-9]{8,128}$/;
const MAX_TAGS = 200;
const MAX_TAG_CHARS = 4096;
const MAX_ATTRS = 16;
const ENTITY = /&(lt|gt|amp|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g;
const NAMED_CODES = Object.freeze({ '#34': '#34', '#39': '#39', '#38': '#38', '#60': '#60', '#62': '#62' });

// Each tag that starts in `text` from `from` to before `to`: { at, end, close, name, attrs: [{ name,
// value }] }. A `<` not followed by a letter or `/letter` is not a tag. A tag with no `>` runs to the end;
// its attributes are read only up to the next `<` and MAX_TAG_CHARS, and at most MAX_ATTRS of them, so
// many unclosed tags stay linear.
function tagsIn(text, from = 0, to = text.length) {
  const out = [];
  let gt = -2;
  for (let at = text.indexOf('<', from), next; at >= 0 && at < to; at = next) {
    next = text.indexOf('<', at + 1);
    const head = /^<(\/?)([A-Za-z][A-Za-z0-9_.:-]*)/.exec(text.slice(at, at + 64));
    if (!head) continue;
    // The next `>` is searched forward only (none left stays none), so the scan is read once.
    if (gt !== -1 && gt < at) gt = text.indexOf('>', at);
    const end = gt < 0 ? text.length : gt + 1;
    const body = text.slice(at + head[0].length, Math.min(end, next < 0 ? text.length : next, at + MAX_TAG_CHARS));
    const attrs = [];
    for (const match of body.matchAll(/([A-Za-z_:][A-Za-z0-9_.:-]*)(?:="([^"]*)")?/g)) {
      if (attrs.length === MAX_ATTRS) break;
      attrs.push({ name: match[1], value: match[2] });
    }
    out.push({ at, end, close: head[1] === '/', name: head[2], attrs });
  }
  return out;
}

const safeName = name => /^[a-z][a-z0-9-]{0,39}$/.test(name) ? name : '?';

// One tag's outline: `<name attr attr=word>`, values only for WORD_ATTRIBUTES holding one short word.
function outlineTag(tag) {
  const attrs = tag.attrs.map(({ name, value }) => {
    const key = safeName(name);
    return WORD_ATTRIBUTES.includes(key) && typeof value === 'string' && /^[a-z][a-z_-]{0,23}$/.test(value) ? `${key}=${value}` : key;
  });
  return `<${tag.close ? '/' : ''}${safeName(tag.name)}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
}

const attr = (tag, name) => (tag.attrs.find(entry => entry.name === name) || {}).value;

function escapesIn(text) {
  const counts = {};
  for (const match of text.matchAll(ENTITY)) {
    const name = match[1].toLowerCase();
    const key = name.startsWith('#') ? (NAMED_CODES[name] || '#other') : name;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

const countLt = text => text.split('<').length - 1;

function nonceShape(nonce) {
  const out = { length: nonce.length, letters: 0, digits: 0, other: 0 };
  for (const char of nonce) {
    if (/[A-Za-z]/.test(char)) out.letters++;
    else if (/[0-9]/.test(char)) out.digits++;
    else out.other++;
  }
  return out;
}

// The leading session context: { form, nonce, start, end, closed } or null. The nonce form ends at the
// first close that repeats its nonce, the bare form at the first bare close.
function leadingContext(text) {
  const start = text.search(/\S/);
  if (start < 0 || !text.startsWith('<session-context', start)) return null;
  const tag = tagsIn(text, start, start + 1)[0];
  if (!tag || tag.close || tag.name !== 'session-context') return null;
  const nonce = attr(tag, 'nonce');
  const form = typeof nonce === 'string' ? 'nonce' : 'bare';
  const closeTag = form === 'nonce' ? `</session-context nonce="${nonce}">` : '</session-context>';
  const close = text.indexOf(closeTag, tag.end);
  return { form, nonce: form === 'nonce' ? nonce : null, start, open: tag.end, end: close < 0 ? text.length : close + closeTag.length, closed: close >= 0 };
}

// The outline of an opening text. Never returns any of the text itself.
function outline(text) {
  if (typeof text !== 'string') return { found: false, differences: ['no-context'] };
  const differences = [];
  const context = leadingContext(text);
  const after = context ? context.end : 0;
  const tags = tagsIn(text);
  // Tags inside the project instructions (owner text) are counted only, and so are tags in the context
  // that the host does not write.
  let hidden = 0;
  let depth = 0;
  const listed = [];
  for (const tag of tags) {
    const inContext = context && tag.at >= context.start && tag.at < context.end;
    if (inContext && tag.name === 'project-instructions') { depth += tag.close ? -1 : 1; listed.push(tag); continue; }
    if (inContext && (depth > 0 || !CONTEXT_TAGS.includes(tag.name))) { hidden++; continue; }
    listed.push(tag);
  }
  const spawn = tag => !tag.close && attr(tag, 'reason') === 'spawn';
  const relay = tags.find(tag => tag.at >= after && tag.name === 'relay' && spawn(tag)) || null;
  const wake = tags.find(tag => tag.at >= after && (!relay || tag.at < relay.at) && tag.name === 'wake' && spawn(tag)) || null;
  const regionEnd = (from, to, closeTag) => { const at = text.lastIndexOf(closeTag, to); return at >= from ? at : -1; };

  let wakeText = '';
  let wakeMessage = null;
  if (wake) {
    const wakeClose = regionEnd(wake.end, relay ? relay.at : text.length, '</wake>');
    const end = wakeClose < 0 ? (relay ? relay.at : text.length) : wakeClose + '</wake>'.length;
    wakeText = text.slice(wake.at, end);
    const message = tagsIn(text, wake.end, end).find(tag => !tag.close && tag.name === 'message');
    const messageClose = message ? regionEnd(message.end, end, '</message>') : -1;
    if (messageClose >= 0) wakeMessage = countLt(text.slice(message.end, messageClose));
  }
  let noteText = '';
  let note = null;
  if (relay) {
    const open = text.indexOf('<note>', relay.end);
    const close = open < 0 ? -1 : text.lastIndexOf('</note>');
    if (close > open) { noteText = text.slice(open + '<note>'.length, close); note = countLt(noteText); }
  }

  if (!context) differences.push('no-context');
  else {
    if (context.form === 'bare') differences.push('bare-context');
    else if (!NONCE_RULE.test(context.nonce)) differences.push('nonce-shape');
    if (!context.closed) differences.push('unclosed-context');
  }
  if (!wake) differences.push('no-spawn-wake');
  if (!relay) differences.push('no-spawn-relay');
  if (wakeMessage) differences.push('raw-in-wake-message');
  if (note) differences.push('raw-in-note');
  const reading = gateRoute.parseBrief(text);
  if (relay && !reading.relay) differences.push('reader-not-relay');

  const gate = typeof reading.gate === 'string' ? reading.gate : reading.gate === null ? null : 'unknown';
  return {
    found: true,
    entry: { chars: text.length, lines: text.split('\n').length },
    context: context ? { form: context.form, closed: context.closed, nonce: context.nonce === null ? null : nonceShape(context.nonce), hiddenTags: hidden } : null,
    tags: listed.slice(0, MAX_TAGS).map(outlineTag),
    moreTags: Math.max(0, listed.length - MAX_TAGS),
    escapes: {
      context: context ? escapesIn(text.slice(context.start, context.end)) : {},
      wake: escapesIn(wakeText),
      note: escapesIn(noteText),
    },
    rawLessThan: { wakeMessage, note },
    reader: { gate, relay: reading.relay === true },
    differences,
  };
}

// `[--transcript <file>]`: prints this session's opening outline as JSON. Exit 0 when read (whatever the
// differences), 2 when there is no transcript or no opening entry.
function main(argv = process.argv.slice(2), environment = process.env, write = text => process.stdout.write(text)) {
  const at = argv.indexOf('--transcript');
  if (argv.length && (at !== 0 || argv.length !== 2)) { write('Usage: node repo/scripts/toolkit-opening-outline.cjs [--transcript <file>]\n'); return 2; }
  const file = at >= 0 ? argv[at + 1] : gateRoute.transcriptFor(environment);
  if (!file) { write('No transcript found for this session: pass --transcript <file>.\n'); return 2; }
  const { brief } = gateRoute.readTranscript(file, { brief: true, served: false });
  if (brief === null) { write('The transcript has no opening entry to outline.\n'); return 2; }
  write(`${JSON.stringify(outline(brief), null, 2)}\n`);
  return 0;
}

module.exports = Object.freeze({ NONCE_RULE, main, outline });
if (require.main === module) process.exitCode = main();
