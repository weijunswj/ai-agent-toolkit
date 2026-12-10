'use strict';

// The opening outline (toolkit-opening-outline.cjs): the release smoke's cloud Projects G2 spawn stores
// it, so it must show every way a cloud opening differs from the one recorded shape the gate route reader
// copies, and never print the opening's text.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const outlineTool = require('../scripts/toolkit-opening-outline.cjs');
const gateRoute = require('../scripts/toolkit-gate-route.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const NONCE = 'Kq7ZpR2mXw9T';
// Words that stand for private text: none may appear in an outline.
const PRIVATE = Object.freeze(['projectsecretword', 'filesecretword', 'notesecretword', 'wakesecretword', 'chan_privateproject', 'cmsg_privatethread', 'privatesession', NONCE, 'Ab3dEf6h']);

const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Route lines from the stack registry's owner-claude pins, never a copied model id.
const registry = gateRoute.loadRegistry();
const routeLine = member => { const pin = gateRoute.pinFor(registry, 'owner-claude', member); return `Route: owner-claude ${member} ${pin.model}/${pin.effort}`; };
const G1_ROUTE = routeLine('BUILDER');

// The coordinator's note the smoke row asks for: it quotes a builder's spawn relay, a `</note>` and a
// `</session-context>`, then gives the G2's own brief.
const QUOTED = `<relay from="coordinator" session="b" reason="spawn">\n  <note>Gate: G1\n${G1_ROUTE}</note>\n</relay>\nA closing </note> and </session-context> in the text, notesecretword.`;
const G2_BRIEF = `Gate: G2\n${routeLine(registry.profiles['owner-claude'].reviewers[0].reviewer_id)}`;

// A cloud Projects spawn opening in the recorded shape (the gate route reader's cloud fixture, 15 Nov
// 2026): the nonce session context holding the project instructions and files, the spawn wake with the
// host's initiator line, then the coordinator's spawn relay. `note` is written as given (escaped or raw).
function opening({ context = `<session-context nonce="${NONCE}">`, close = `</session-context nonce="${NONCE}">`, message = 'You are a thread session, wakesecretword.', note = `${escape(QUOTED)}\n${G2_BRIEF}`, wake = true, relay = true, between = '', after = '', instructions = `Gate: G1\n${G1_ROUTE}\nprojectsecretword <example>tag</example>` } = {}) {
  return `${context}
Below is context describing the project this thread is working in.

<project-instructions nonce="Ab3dEf6h" untrusted="true">
Project-specific rules:
${instructions}
</project-instructions nonce="Ab3dEf6h">

Project files (the project's shared folder):
filesecretword.pdf
${close}
${wake ? `
<wake reason="spawn" current-time="2026-12-09T13:13:34Z">
  <project id="chan_privateproject" name="P" type="project">
    <thread ts="cmsg_privatethread">
      <message trigger="true" from="system" trust="principal" role="initiator">${message}</message>
    </thread>
  </project>
</wake>` : ''}
${between}${relay ? `<relay from="coordinator" session="privatesession" current-time="2026-12-09T13:13:34Z" reason="spawn">
  <note>${note}</note>
</relay>` : ''}${after}`;
}

const noPrivateText = (result, label) => {
  const json = JSON.stringify(result);
  for (const word of PRIVATE) assert.ok(!json.includes(word), `${label}: the outline holds ${word}`);
};

test('the recorded shape with an escaped note outlines with no differences and no text', () => {
  const result = outlineTool.outline(opening());
  assert.deepEqual(result.differences, []);
  assert.deepEqual(result.reader, { gate: 'G2', relay: true });
  assert.deepEqual(result.context, { form: 'nonce', closed: true, nonce: { length: 12, letters: 9, digits: 3, other: 0 } });
  assert.equal(result.hiddenTags, 2);
  assert.deepEqual(result.tags, [
    '<session-context nonce>',
    '<project-instructions nonce untrusted=true>',
    '</project-instructions nonce>',
    '</session-context nonce>',
    '<wake reason=spawn current-time>',
    '<project id name type=project>',
    '<thread ts>',
    '<message trigger=true from=system trust=principal role=initiator>',
    '</message>',
    '</thread>',
    '</project>',
    '</wake>',
    '<relay from=coordinator session current-time reason=spawn>',
    '<note>',
    '</note>',
    '</relay>',
  ]);
  assert.deepEqual(result.rawLessThan, { wakeMessage: 0, note: 0 });
  assert.deepEqual(result.escapes.note, { lt: 6, gt: 6 });
  assert.deepEqual(result.escapes.wake, {});
  noPrivateText(result, 'recorded shape');
});

test('each shape the smoke row names as needing a new reader rule is listed', () => {
  const cases = [
    ['a raw note quoting a relay, a </note> and a </session-context>', { note: `${QUOTED}\n${G2_BRIEF}` }, ['raw-in-note']],
    ['a bare session context', { context: '<session-context>', close: '</session-context>' }, ['bare-context']],
    ['a nonce with a hyphen', { context: '<session-context nonce="Kq7Z-pR2mXw9T">', close: '</session-context nonce="Kq7Z-pR2mXw9T">' }, ['nonce-shape', 'context-not-found']],
    ['a 7-character nonce', { context: '<session-context nonce="Ab3dEf6">', close: '</session-context nonce="Ab3dEf6">' }, ['nonce-shape', 'context-not-found']],
    ['a raw tag in the wake message', { message: 'You are a <b>thread</b> session.' }, ['raw-in-wake-message']],
    ['an unclosed context', { close: '' }, ['unclosed-context', 'no-spawn-wake', 'no-spawn-relay']],
    ['a mention thread with no relay', { relay: false }, ['no-spawn-relay']],
    ['a relay with no spawn wake', { wake: false }, ['no-spawn-wake']],
  ];
  for (const [label, options, expected] of cases) {
    const result = outlineTool.outline(opening(options));
    for (const code of expected) assert.ok(result.differences.includes(code), `${label}: ${code} missing from ${result.differences}`);
    assert.ok(result.differences.every(code => expected.includes(code) || code === 'reader-not-relay'), `${label}: ${result.differences}`);
    noPrivateText(result, label);
  }
  assert.deepEqual(outlineTool.outline('Task: plain prompt').differences, ['no-context', 'no-spawn-wake', 'no-spawn-relay']);
  assert.deepEqual(outlineTool.outline(null), { found: false, differences: ['no-context'] });
});

test('a raw note the reader no longer takes as the host relay is listed as reader-not-relay', () => {
  // A raw quoted relay inside the note ends the host's note at its first </note>; the reader still reads
  // the host's relay here, so the difference that matters is raw-in-note. A context the reader cannot
  // find (a hyphen nonce) turns the host's relay into a quoted one.
  const hyphen = outlineTool.outline(opening({ context: '<session-context nonce="Kq7Z-pR2mXw9T">', close: '</session-context nonce="Kq7Z-pR2mXw9T">' }));
  assert.ok(hyphen.differences.includes('reader-not-relay'), String(hyphen.differences));
});

test('the nonce rule matches the gate route reader: it finds the host context exactly when the rule holds', () => {
  const nonces = ['Ab3dEf6', 'Ab3dEf6h', 'A'.repeat(128), 'A'.repeat(129), 'Kq7Z-pR2mXw9T', 'Kq7Z_pR2mXw9T', '12345678'];
  for (const nonce of nonces) {
    // A mention thread: no relay, the project instructions hold a G1 brief template. The reader declares no
    // gate when it finds the host's context, and reads the template when it does not.
    const text = opening({ context: `<session-context nonce="${nonce}">`, close: `</session-context nonce="${nonce}">`, relay: false });
    const found = gateRoute.parseBrief(text).gate === null;
    assert.equal(outlineTool.NONCE_RULE.test(nonce), found, `nonce of ${nonce.length}: rule and reader disagree`);
    assert.equal(outlineTool.outline(text).differences.includes('nonce-shape'), !found, `nonce of ${nonce.length}`);
    assert.equal(outlineTool.outline(text).differences.includes('context-not-found'), !found, `nonce of ${nonce.length}: context-not-found`);
  }
});

test('a context opening tag the reader does not take is listed, whatever its attributes', () => {
  // The reader finds the host's context only from `<session-context>` or `<session-context nonce="...">`.
  // With another attribute, in either order, it no longer finds it: a mention thread reads its project
  // instructions as a brief, and a spawn thread's relay goes to the quoted path, though the quoted note
  // still reads G2 with a relay, so reader-not-relay alone never shows it.
  const template = `Gate: G1\n${G1_ROUTE}`;
  for (const context of [`<session-context nonce="${NONCE}" untrusted="true">`, `<session-context untrusted="true" nonce="${NONCE}">`, '<session-context untrusted="true">']) {
    const close = context.includes('nonce') ? `</session-context nonce="${NONCE}">` : '</session-context>';
    assert.equal(gateRoute.parseBrief(opening({ context, close, relay: false, instructions: template })).gate, 'G1', `${context}: the reader's reading`);
    const spawn = outlineTool.outline(opening({ context, close, instructions: 'Plain project rules, projectsecretword.' }));
    assert.deepEqual(spawn.reader, { gate: 'G2', relay: true }, context);
    assert.ok(spawn.differences.includes('context-not-found'), `${context}: ${spawn.differences}`);
    noPrivateText(spawn, context);
  }
  // Controls: the two openings the reader takes are not listed.
  for (const [context, close] of [[`<session-context nonce="${NONCE}">`, `</session-context nonce="${NONCE}">`], ['<session-context>', '</session-context>']]) {
    assert.equal(gateRoute.parseBrief(opening({ context, close, relay: false })).gate, null, context);
    assert.ok(!outlineTool.outline(opening({ context, close })).differences.includes('context-not-found'), context);
  }
});

test('text between the context and the relay other than one spawn wake is listed, as the reader reads it', () => {
  // A Gate line after the relay is read only when the reader takes the relay as a quoted one (its own
  // brief), never on the host relay's path, which reads the note alone: so the reader reads G1 here
  // exactly when it no longer takes the host's relay.
  const quoted = between => gateRoute.parseBrief(opening({ between, after: `\nGate: G1\n${G1_ROUTE}` })).gate === 'G1';
  const secondWake = '<wake reason="spawn" current-time="x"><project id="p"><thread ts="t"><message from="system">m</message></thread></project></wake>\n';
  const cases = [
    ['nothing', '', false],
    ['blank lines', '\n\n  \n', false],
    ['a plain host line', 'A host line.\n', true],
    ['a system-reminder block', '<system-reminder>Today is a day.</system-reminder>\n', true],
    ['a second spawn wake', secondWake, true],
    ['an unclosed second wake', '<wake reason="spawn">m\n', true],
  ];
  for (const [label, between, listed] of cases) {
    const result = outlineTool.outline(opening({ between }));
    assert.equal(quoted(between), listed, `${label}: the reader's reading`);
    assert.equal(result.differences.includes('extra-before-relay'), listed, `${label}: ${result.differences}`);
    noPrivateText(result, label);
  }
  // A closed session context block there: the reader drops it and keeps the host relay; the outline still
  // lists it, as a shape the reader was not built from.
  const block = `<session-context nonce="${NONCE}">x</session-context nonce="${NONCE}">\n`;
  assert.equal(quoted(block), false);
  assert.ok(outlineTool.outline(opening({ between: block })).differences.includes('extra-before-relay'));
  // The G2's proof: a host line with Gate and Route lines there decides the gate, and is listed, while the
  // reader still reports a relay's note was read.
  const injected = outlineTool.outline(opening({ between: `A host line.\nGate: G1\n${G1_ROUTE}\n` }));
  assert.deepEqual(injected.reader, { gate: 'G1', relay: false });
  assert.ok(injected.differences.includes('extra-before-relay'));
  const plain = outlineTool.outline(opening({ between: 'A host line.\n' }));
  assert.deepEqual(plain.reader, { gate: 'G2', relay: true });
  assert.deepEqual(plain.differences, ['extra-before-relay']);
});

// Every word an outline prints in its tags comes from the fixed host lists, whatever the text holds.
const onlyHostWords = (result, label) => {
  for (const tag of result.tags) {
    const words = tag.replace(/^<\/?|>$/g, '').split(' ');
    const [name, ...attrs] = words;
    assert.ok(name === '?' || outlineTool.HOST_TAGS.includes(name), `${label}: tag name in ${tag}`);
    if (name === '?') assert.equal(attrs.length, 0, `${label}: ${tag}`);
    for (const word of attrs) {
      const [key, value] = word.split('=');
      assert.ok(key === '?' || outlineTool.HOST_ATTRIBUTES.includes(key), `${label}: attribute in ${tag}`);
      if (value !== undefined) assert.ok(value === '?' || (outlineTool.HOST_VALUES[key] || []).includes(value), `${label}: value in ${tag}`);
    }
  }
};

test('no word of the opening is printed: unknown tag, attribute and value words show as ?', () => {
  const contextless = opening({ instructions: 'Our client is <acmecorp> and x<y means the salaryband rule.' })
    .replace(`<session-context nonce="${NONCE}">`, '<system-context>').replace(`</session-context nonce="${NONCE}">`, '</system-context>');
  const cases = [
    ['a raw note with a<b in prose', opening({ note: `${G2_BRIEF}\nCheck that a<b holds for the acmecorp invoice totals.` }), ['holds', 'acmecorp', 'invoice', 'totals']],
    ['a raw wake message with x<y in prose', opening({ message: 'Review x<y for privateclient payroll today' }), ['privateclient', 'payroll', 'today']],
    ['an opening with no session context', contextless, ['acmecorp', 'salaryband', 'means']],
    ['a project-instructions tag in owner text', opening({ instructions: 'See <project-instructions acmecorp payroll> here.' }), ['acmecorp', 'payroll']],
    ['a bare close in bare-form owner text', opening({ context: '<session-context>', close: '</session-context>', instructions: 'Quote </session-context> then <clientalpha secretword>.' }), ['clientalpha', 'secretword']],
    ['a person handle in from=', opening({ message: 'x' }).replace('from="system"', 'from="janedoe"'), ['janedoe']],
    ['a host-looking word in an unknown attribute', opening({ message: '<message acmecorp="spawn" reason="acmecorp">m</message>' }), ['acmecorp']],
  ];
  for (const [label, text, words] of cases) {
    const result = outlineTool.outline(text);
    const json = JSON.stringify(result);
    for (const word of words) assert.ok(!json.includes(word), `${label}: the outline prints "${word}"`);
    noPrivateText(result, label);
    onlyHostWords(result, label);
  }
  assert.ok(outlineTool.outline(cases[5][1]).tags.includes('<message trigger=true from=? trust=principal role=initiator>'));
  for (const shape of hostile.cases(hostile.FAMILIES)) {
    if (shape.build) continue;
    onlyHostWords(outlineTool.outline(opening({ note: shape.text, message: shape.text, instructions: shape.text })), shape.id);
    onlyHostWords(outlineTool.outline(shape.text), shape.id);
  }
});

test('tags inside the project instructions and unknown context tags are counted, not named', () => {
  const result = outlineTool.outline(opening({ instructions: '<privatetag a="projectsecretword"></privatetag><relay reason="spawn"><note>x</note></relay>' }));
  assert.ok(!result.tags.some(tag => tag.includes('privatetag')));
  assert.equal(result.hiddenTags, 6);
  assert.deepEqual(result.differences, []);
  // A host attribute value outside its fixed host words is printed as ?.
  const odd = outlineTool.outline(opening({ message: 'x' }).replace('from="system"', 'from="Private Person"'));
  assert.ok(odd.tags.includes('<message trigger=true from=? trust=principal role=initiator>'));
  noPrivateText(odd, 'odd value');
});

test('hostile text never throws and long inputs stay linear', () => {
  for (const shape of hostile.cases(hostile.FAMILIES)) {
    const text = shape.build ? shape.build(200000) : shape.text;
    assert.doesNotThrow(() => outlineTool.outline(text), shape.id);
    assert.doesNotThrow(() => outlineTool.outline(opening({ note: text })), shape.id);
  }
  for (const [label, text] of [
    ['many unclosed tags', `<session-context nonce="${NONCE}">${'<a b="c" '.repeat(120000)}`],
    ['many tags with no close', `${'<relay reason="spawn"'.repeat(60000)}`],
    ['many escapes', opening({ note: '&lt;'.repeat(250000) })],
  ]) {
    const started = process.hrtime.bigint();
    outlineTool.outline(text);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(ms < 3000, `${label}: ${Math.round(ms)} ms`);
  }
});

test('the command reads the session transcript the gate route reader reads, and prints JSON', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'opening-outline-'));
  try {
    const folder = path.join(home, 'projects', '-workspace');
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'thread-1.jsonl');
    const user = (content, extra = {}) => JSON.stringify({ type: 'user', isSidechain: false, sessionId: 'thread-1', entrypoint: 'remote_projects', message: { role: 'user', content }, ...extra });
    fs.writeFileSync(file, `${JSON.stringify({ type: 'queue-operation', operation: 'enqueue' })}\n${user(opening(), { isMeta: true })}\n${user('later wakesecretword')}\n`);
    let out = '';
    const write = text => { out += text; };
    assert.equal(outlineTool.main([], { CLAUDE_CODE_SESSION_ID: 'thread-1', CLAUDE_CONFIG_DIR: home }, write), 0);
    const printed = JSON.parse(out);
    assert.deepEqual(printed.differences, []);
    assert.deepEqual(printed.reader, { gate: 'G2', relay: true });
    for (const word of PRIVATE) assert.ok(!out.includes(word), word);
    out = '';
    assert.equal(outlineTool.main(['--transcript', file], {}, write), 0);
    assert.deepEqual(JSON.parse(out).differences, []);
    out = '';
    assert.equal(outlineTool.main([], {}, write), 2);
    assert.match(out, /No transcript found/);
    out = '';
    assert.equal(outlineTool.main(['--transcript', path.join(home, 'missing.jsonl')], {}, write), 2);
    assert.match(out, /no opening entry/);
    out = '';
    assert.equal(outlineTool.main(['--bad'], {}, write), 2);
    assert.match(out, /^Usage:/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
