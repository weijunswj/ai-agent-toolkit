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
// It reads the entry the gate route reader reads (readTranscript) and prints JSON: the tags in order, each
// word taken from fixed host lists (HOST_TAGS, HOST_ATTRIBUTES, HOST_VALUES) and any other word printed as
// `?` (an unknown tag as a bare `<?>`, since what follows a stray `<` in prose is prose), so no word of the
// opening's text is ever printed; tags inside the project instructions and the session context (owner
// text) are only counted (hiddenTags); the session context's form and its nonce's length and character
// classes, never the nonce; HTML escape counts per part (context, wake, note); `<` counts inside the wake's
// message and the coordinator's note; and the reader's own reading: its gate, and whether it read a relay's
// note (the host's relay or one it took as quoted; extra-before-relay tells them apart).
// `differences` lists each way the opening is not the recorded shape:
//   bare-context        a `<session-context>` with no nonce;
//   nonce-shape         a nonce that is not 8 to 128 letters and digits (the reader would not find the
//                       host's context);
//   unclosed-context    the context's close is missing;
//   context-not-found   the reader does not take the closed context as the host's (an opening tag other
//                       than `<session-context>` or `<session-context nonce="...">`, such as an added
//                       attribute in any order, or a nonce it rejects), so it reads the context as text;
//   no-context          the entry does not open with a session context;
//   no-spawn-wake       no spawn wake between the context and the relay;
//   no-spawn-relay      no spawn relay after the context;
//   extra-before-relay  text between the context and the relay other than one closed spawn wake (the
//                       reader then reads the relay as a quoted one, and Gate and Route lines in that text
//                       or after the relay can decide the gate);
//   raw-in-wake-message a raw `<` in the wake's message text (the host escaped it in the recorded shape);
//   raw-in-note         a raw `<` in the coordinator's note (not yet recorded either way);
//   reader-not-relay    the reader read no relay's note though a spawn relay is there.
// Any difference means the reader needs a new rule; the smoke's G2 row still passes on its own checks.
// Read-only: it loads only node built-ins and the gate route reader, and never writes.

const gateRoute = require('./toolkit-gate-route.cjs');

// The only words an outline prints: host tag names, host attribute names, and for a few host attributes
// the fixed words their values hold. Any other name or value prints as `?`.
const HOST_TAGS = Object.freeze(['session-context', 'project-instructions', 'wake', 'project', 'thread', 'message', 'relay', 'note', 'system-reminder']);
const HOST_ATTRIBUTES = Object.freeze(['nonce', 'untrusted', 'reason', 'current-time', 'id', 'name', 'type', 'ts', 'trigger', 'from', 'trust', 'role', 'session']);
const HOST_VALUES = Object.freeze({
  reason: Object.freeze(['spawn', 'mention', 'reply']),
  type: Object.freeze(['project', 'channel', 'thread']),
  from: Object.freeze(['system', 'coordinator', 'user']),
  trust: Object.freeze(['principal', 'member', 'guest']),
  role: Object.freeze(['initiator', 'participant']),
  trigger: Object.freeze(['true', 'false']),
  untrusted: Object.freeze(['true', 'false']),
});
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

// One tag's outline: `<name attr attr=word>` in host words only. A tag that is not a host tag is `<?>`
// with nothing after it; on a host tag an unknown attribute name is `?`, and a host attribute in
// HOST_VALUES shows its value when it is one of that attribute's words, else `?`.
function outlineTag(tag) {
  const slash = tag.close ? '/' : '';
  if (!HOST_TAGS.includes(tag.name)) return `<${slash}?>`;
  const attrs = tag.attrs.map(({ name, value }) => {
    if (!HOST_ATTRIBUTES.includes(name)) return '?';
    const words = HOST_VALUES[name];
    if (!words || typeof value !== 'string') return name;
    return `${name}=${words.includes(value) ? value : '?'}`;
  });
  return `<${slash}${tag.name}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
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

// The leading session context: { form, nonce, start, open, closeAt, end, closed } or null (closeAt is
// where its close starts, or the text's end). The nonce form ends at the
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
  return { form, nonce: form === 'nonce' ? nonce : null, start, open: tag.end, closeAt: close < 0 ? text.length : close, end: close < 0 ? text.length : close + closeTag.length, closed: close >= 0 };
}

// The project instructions: from the first `<project-instructions>` opening tag to its close, the one
// repeating its nonce, or in the bare form the last bare close inside the session context (the first
// after it with no context). { open, close } (close: where the closing tag starts) or null. Everything
// between is owner text, so no tag in it is named, whatever it looks like.
function instructionsSpan(text, tags, context) {
  const tag = tags.find(entry => !entry.close && entry.name === 'project-instructions');
  if (!tag) return null;
  const inside = context && tag.at > context.start && tag.at < context.closeAt;
  const nonce = attr(tag, 'nonce');
  let close;
  if (typeof nonce === 'string') close = text.indexOf(`</project-instructions nonce="${nonce}">`, tag.end);
  else if (inside) { close = text.lastIndexOf('</project-instructions>', context.closeAt - '</project-instructions>'.length); if (close < tag.end) close = -1; }
  else close = text.indexOf('</project-instructions>', tag.end);
  if (inside && close > context.closeAt) close = -1;
  return { open: tag.at, close: close >= 0 ? close : inside ? context.closeAt : text.length };
}

// The host's own spawn wake as the gate route reader takes it (its isSpawnWake): one closed block with
// the spawn reason, the only text left between the session context and the relay.
function isSpawnWake(text) {
  const open = /^<wake\b([^>]*)>/.exec(text);
  if (!open || !/(?:^|\s)reason="spawn"(?=\s|\/|$)/.test(open[1])) return false;
  const close = text.indexOf('</wake>', open[0].length);
  return close >= 0 && text.slice(close + '</wake>'.length).trim() === '';
}

// The outline of an opening text. Never returns any of the text itself.
function outline(text) {
  if (typeof text !== 'string') return { found: false, differences: ['no-context'] };
  const differences = [];
  const context = leadingContext(text);
  const after = context ? context.end : 0;
  const tags = tagsIn(text);
  // Tags inside the project instructions are counted only, and inside the session context only the
  // context's own tags and the instructions' opening and closing tags are listed.
  const instructions = instructionsSpan(text, tags, context);
  let hidden = 0;
  const listed = [];
  for (const tag of tags) {
    const inInstructions = instructions && tag.at > instructions.open && tag.at < instructions.close;
    const inContext = context && tag.at > context.start && tag.at < context.closeAt;
    const instructionTag = instructions && (tag.at === instructions.open || tag.at === instructions.close);
    if (inInstructions || (inContext && !instructionTag)) { hidden++; continue; }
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
    // The reader's own rule, not a copy: it takes only its exact opening tags, so another attribute or
    // order leaves the context to be read as text.
    else if ((gateRoute.hostContexts(text)[0] || [])[0] !== context.start) differences.push('context-not-found');
  }
  if (!wake) differences.push('no-spawn-wake');
  if (!relay) differences.push('no-spawn-relay');
  // The reader takes the relay as the host's only when nothing but one spawn wake (or nothing) sits
  // between the session context and it; anything else there is a shape it was not built from.
  else if (context && context.closed) {
    const between = text.slice(context.end, relay.at).trim();
    if (between && !isSpawnWake(between)) differences.push('extra-before-relay');
  }
  if (wakeMessage) differences.push('raw-in-wake-message');
  if (note) differences.push('raw-in-note');
  const reading = gateRoute.parseBrief(text);
  if (relay && !reading.relay) differences.push('reader-not-relay');

  const gate = typeof reading.gate === 'string' ? reading.gate : reading.gate === null ? null : 'unknown';
  return {
    found: true,
    entry: { chars: text.length, lines: text.split('\n').length },
    context: context ? { form: context.form, closed: context.closed, nonce: context.nonce === null ? null : nonceShape(context.nonce) } : null,
    hiddenTags: hidden,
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

module.exports = Object.freeze({ HOST_ATTRIBUTES, HOST_TAGS, HOST_VALUES, NONCE_RULE, main, outline });
if (require.main === module) process.exitCode = main();
