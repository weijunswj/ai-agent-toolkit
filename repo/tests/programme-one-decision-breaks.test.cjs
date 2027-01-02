'use strict';

// Each place where the readers of the owner's decisions let through, leave out, hide or take as the same, with four inputs that
// meet it and the right answer written first (#1808 rows 421, 427, 428, 429 and 438): a plain one, a second one behind it, a second
// one open beside it, and one whose read fails. Real commands and passes over a fake GitHub; A2A_SOURCE_ROOT runs an older source.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ID, OLD, OTHER, TASK, THIRD, TOPIC, WHOLE, answered, by, frozen, handed, limitPage, link, listOf, load, lookedUp, read, rows, say, trace, waiting, waitsWhole, world } = require('./support/one-decision-fixture.cjs');

const YES = 'OWNER-DECISION: the price stays.', BAD = 'OWNER-DECISION the price stays.', RULE = '\n\n---\n\n';
const STRANGER = { association: 'NONE', login: 'passer-by' };
// The reads of who can write here fail; of the accounts that GitHub's own word settles none is asked.
const unreadable = fx => { fx.fails = (method, endpoint) => /\/permission$/.test(endpoint); return fx; };
const shown = (text, ids) => ids.map(id => { const { takes, named } = read(text, id); return takes ? 'shown' : named ? 'named' : 'absent'; }).join(', ');
// What the handover file makes of some comments on the task, each [body, extra].
const inHandover = (bodies, before = fx => fx) => { const fx = world(), ids = bodies.map(body => say(fx, ...[body].flat().slice(0, 1), TASK, [body].flat()[1])); return shown(handed(before(fx)), ids); };
const inFrozen = (bodies, before = fx => fx) => { const fx = world(), ids = bodies.map(body => say(fx, [body].flat()[0], TASK, [body].flat()[1])); return shown(frozen(before(fx)), ids); };
// Whether the wait for the owner on the task ends, and what the turn-end status says where not.
function wait(bodies, before = fx => fx) {
  const fx = waiting(), ids = bodies.map(body => say(fx, [body].flat()[0], TASK, [body].flat()[1]));
  before(fx);
  const [entry] = JSON.parse(fx.prints('status --turn-end --json')).blocked.find(task => task.issue === TASK)?.entries ?? [];
  const at = ids.findIndex(id => entry?.why?.includes(link(id)));
  return `${entry?.result}${at < 0 ? '' : `, names ${at + 1}`}`;
}
const answer = (then, named = ID, before = () => {}) => { const { fx } = waitsWhole(then); before(fx); const said = answered(fx, WHOLE, `${named}: the owner closes that task whole first`); return /^FINDING_REASON_UNCHECKED: .* is named as replaced in /.test(said) ? 'refused, replaced' : /^FINDING_REASON_UNCHECKED: .* is not read as that record/.test(said) ? 'refused, unread form' : /^FINDING_REASON_UNCHECKED: .*could not be read|^GH_FAILED: Reading comments/.test(said) ? 'refused, not read' : /^(?:stays|back), taken: .*did not answer/.test(said) ? 'taken, and says what was not searched' : said.split(':')[0]; };
const search = reply => fx => { const id = by(OTHER)(fx); fx.github.intercept(call => (/^search\/issues/.test(call.path) ? reply : undefined)); return id; };
const noted = (...list) => { const fx = world(); fx.look(); const file = path.join(os.tmpdir(), `one-breaks-${process.pid}.json`); fs.writeFileSync(file, JSON.stringify({ blockers: list })); try { return fx.ok(`update --issue ${TASK}`, '--patch', file).note ?? ''; } finally { fs.rmSync(file, { force: true }); } };

const PLACES = {
  'a list shows an owner record with no tag (decision-history.cjs decisions)': [
    ['shown', () => inHandover([`${ID} ${YES}`])],
    ['shown, shown', () => inHandover([`${ID} ${YES}`, `INT-TK421-78 ${YES}`])],
    ['absent, shown', () => inHandover([`SCOPE-CONFIRMED${RULE}INT-TK421-70 SCOPE-CONFIRMED: go.`, `#${TASK}: what it costs${RULE}${ID} ${YES}`])],
    ['named', () => inHandover([[`${ID} ${YES}`, STRANGER]], unreadable)],
  ],
  'a list names what opens as a record and is none (decision-history.cjs unheard)': [
    ['named', () => inHandover([`${ID} ${BAD}`])],
    ['shown, named', () => inHandover([`INT-TK421-76 ${YES}`, `${ID} ${BAD}`])],
    ['named, named', () => inHandover([`${ID} OWNER-DECISION NEEDED: the price`, `${TOPIC}${RULE}INT-TK421-78 ${BAD}`])],
    ['named, absent', () => inFrozen([`${ID} ${BAD}`, 'About the price.'])],
  ],
  'a stranger\'s comment is not named, and crowds nobody out (programme-handover.cjs, programme-state.cjs)': [
    ['absent', () => inHandover([[`${ID} ${BAD}`, STRANGER]])],
    ['named, absent, absent, absent', () => inHandover([`${ID} ${BAD}`, ...Array(3).fill([`${ID} ${BAD}`, STRANGER])])],
    ['named, absent', () => inFrozen([`${ID} ${BAD}`, [`${ID} ${BAD}`, STRANGER]])],
    ['absent', () => inHandover([[`${ID} ${BAD}`, STRANGER]], unreadable)],
  ],
  'the newest three are linked and the rest counted (decision-history.cjs unheardText)': [
    ['named, named, named', () => inHandover(Array(3).fill(`${ID} ${BAD}`))],
    ['absent, named, named, named', () => inHandover(Array(4).fill(`${ID} ${BAD}`))],
    ['and 2 more', () => { const fx = world(); Array(5).fill(0).forEach(() => say(fx, `${ID} ${BAD}`)); return /and \d+ more/.exec(handed(fx))?.[0]; }],
    ['absent, named, named, named, shown', () => inFrozen([...Array(4).fill(`${ID} ${BAD}`), `INT-TK421-78 ${YES}`])],
  ],
  'an untagged record that a later one replaced is not listed as live (programme-handover.cjs)': [
    ['absent, shown', () => inHandover([`${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`])],
    ['absent, absent, shown', () => inHandover([`${OLD} ${YES}`, `${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${OLD} and ${ID}. Both go.`])],
    ['shown, shown, named', () => inHandover([`INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`, `${ID} ${YES}`, [`INT-TK421-79 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`, STRANGER]])],
    ['shown, named', () => inHandover([`${ID} ${YES}`, [`INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`, STRANGER]], unreadable)],
  ],
  'one topic is shown once, and neither kind crowds the other out (programme-handover.cjs recentDecisions)': [
    ['absent, shown', () => inHandover([`${TOPIC}\n---\nINT-TK421-76 ${YES}`, `order of  work${RULE}${ID} ${YES}`])],
    ['shown, shown', () => inHandover([`${TOPIC}\n---\nINT-TK421-76 ${YES}`, `Order of works${RULE}${ID} ${YES}`])],
    [`shown, absent, ${Array(8).fill('shown').join(', ')}`, () => inHandover([`${TOPIC}\n---\nINT-TK421-60 ${YES}`, ...Array.from({ length: 9 }, (_, at) => `INT-TK421-${61 + at} ${YES}`)])],
    ['shown, named', () => inHandover([`${TOPIC}\n---\nINT-TK421-76 ${YES}`, [`${TOPIC}${RULE}${ID} ${YES}`, STRANGER]], unreadable)],
  ],
  'the trace keeps each record without a topic until one names it (decision-history.cjs analyseTrace)': [
    ['true', () => { const fx = world(); say(fx, `${ID} ${YES}`); return String(/owner records without a topic[^\n]*\n- /.test(trace(fx))); }],
    ['2', () => { const fx = world(); say(fx, `${ID} ${YES}`); say(fx, `INT-TK421-78 ${YES}`); return /(\d+) owner record\(s\) without a topic/.exec(trace(fx))?.[1]; }],
    ['1', () => { const fx = world(); say(fx, `${ID} ${YES}`); say(fx, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`); return /(\d+) owner record\(s\) without a topic/.exec(trace(fx))?.[1]; }],
    ['true', () => { const fx = world(); say(fx, `${ID} ${BAD}`); return String(!/owner record\(s\) without a topic/.test(trace(fx))); }],
  ],
  'a page links the newest decision, an owner record without a tag too (programme-state.cjs latestDecisionComment)': [
    ['1', () => onPage([`${ID} ${YES}`])],
    ['2', () => onPage([`${TOPIC}\n---\nINT-TK421-76 ${YES}`, `${TOPIC}${RULE}${ID} ${YES}`, `INT-TK421-78 ${BAD}`])],
    ['1, left out', () => onPage([`${ID} ${YES}`, [`INT-TK421-78 ${YES}`, STRANGER]])],
    ['not read yet', () => onPage([`${ID} ${YES}`, [`INT-TK421-78 ${YES}`, STRANGER]], unreadable)],
  ],
  'the trace names who wrote a record that GitHub gives no standing, and lets it replace nothing (decision-history.cjs run)': [
    ['passer-by', () => traceOf([[`${ID} ${YES}`, STRANGER]])],
    ['-, passer-by', () => traceOf([`${ID} ${YES}`, [`INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`, STRANGER]])],
    ['gone, -', () => traceOf([`${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`])],
    ['passer-by, -', () => traceOf([[`Price\n---\n${ID} ${YES}`, STRANGER], `${TOPIC}\n---\nINT-TK421-78 ${YES}`])],
    ['-, passer-by', () => traceOf([`${TOPIC}\n---\n${ID} ${YES}`, [`${TOPIC}\n---\nINT-TK421-78 ${YES}`, STRANGER]])],
    ['gone, -, passer-by', () => traceOf([`${TOPIC}\n---\n${OLD} ${YES}`, `${TOPIC}\n---\n${ID} ${YES}`, [`${TOPIC}\n---\nI think not.`, STRANGER]])],
    ['gone, passer-by', () => traceOf([[`${TOPIC}\n---\n${ID} ${YES}`, STRANGER], [`${TOPIC}\n---\nINT-TK421-78 ${YES}`, STRANGER]])],
    ['none yet, names passer-by', () => confirmation([`SCOPE-CONFIRMED\n---\n${ID}: go.`, STRANGER])],
    ['confirmed', () => confirmation(`SCOPE-CONFIRMED\n---\n${ID}: go.`, [`SCOPE-CONFIRMED\n---\nINT-TK421-78: go.`, STRANGER])],
  ],
  'a wait says which comment it did not hear (programme-blockers.cjs unheardSince)': [
    ['unmet, names 1', () => wait([`${ID} ${BAD}`])],
    ['unmet, names 1', () => wait([`${ID} ${BAD}`, [`INT-TK421-78 ${BAD}`, STRANGER]])],
    ['met', () => wait([`${ID} ${BAD}`, `INT-TK421-78 ${YES}`])],
    ['unknown', () => wait([`${ID} ${BAD}`], fx => { fx.fails = (method, endpoint) => endpoint.includes(`issues/${TASK}/comments`); })],
    ['unmet', () => wait([[`${ID} ${BAD}`, { createdAt: '2026-12-10T00:00:00Z' }]])],
    ['unmet', () => wait([[`${ID} ${BAD}`, STRANGER]])],
  ],
  'a replaced ID that opens the text is taken out, whatever follows it (decision-history.cjs REPLACES)': [
    ['met', () => wait([`${ID} OWNER-DECISION: SUPERSEDES=${OLD}; the price stays.`])],
    ['met', () => wait([`${ID} OWNER-DECISION: SUPERSEDES=${OLD}. SUPERSEDES=INT-TK421-71. The price stays.`])],
    ['unmet, names 1', () => wait([`${ID} OWNER-DECISION: SUPERSEDES=${OLD}. SUPERSEDES=INT-TK421-71? It may.`])],
    ['unmet, names 1', () => wait([`${ID} OWNER-DECISION SUPERSEDES=${OLD} NEEDED: the price.`])],
    ['met', () => wait([`${ID} OWNER-DECISION:SUPERSEDES=${OLD} the price stays.`])],
    ['unmet, names 1', () => wait([`${ID} OWNER-DECISION:SUPERSEDES=${OLD} does the price stay?`])],
  ],
  'an answer is taken where nothing replaced its record (programme-blockers.cjs namedOn)': [
    ['refused, replaced', () => answer(by(THIRD))],
    ['refused, replaced', () => answer(fx => { say(fx, `${TOPIC}\n---\nINT-TK421-79 OWNER-DECISION: SUPERSEDES=${ID}0. No.`, OTHER); return by(THIRD)(fx); })],
    ['taken, and says what was not searched', () => answer(search({ status: 200, json: { total_count: 101, incomplete_results: false, items: [] } }))],
    ['taken, and says what was not searched', () => answer(search({ status: 200, json: { total_count: 0, incomplete_results: true, items: [] } }))],
  ],
  'a refused answer names the comment that is meant (programme-blockers.cjs replacedNote)': [
    ['refused, unread form', () => answer(fx => say(fx, `INT-TK421-78 OWNER-DECISION #${OTHER} closes whole first.`, 421), 'INT-TK421-78')],
    ['refused, unread form', () => answer(fx => { say(fx, `INT-TK421-78 OWNER-DECISION #${OTHER} closes whole first.`); return say(fx, `INT-TK421-78 OWNER-DECISION? #${OTHER}`, 421, STRANGER); }, 'INT-TK421-78')],
    ['FINDING_REASON_UNCHECKED', () => answer(fx => say(fx, `INT-TK421-78 OWNER-DECISION #${OTHER} closes whole first.`, 421, STRANGER), 'INT-TK421-78')],
    ['FINDING_REASON_UNCHECKED', () => answer(fx => say(fx, `INT-TK421-780 OWNER-DECISION NEEDED: #${OTHER}`, 421), 'INT-TK421-78')],
    ['FINDING_REASON_UNCHECKED', () => answer(fx => say(fx, `INT-TK421-80 OWNER-DECISION NEEDED: may INT-TK421-78 cover #${OTHER}?`, 421), 'INT-TK421-78')],
    ['refused, not read', () => answer(() => {}, ID, fx => { fx.fails = (method, endpoint) => method === 'GET' && endpoint.includes('issues/421/comments'); })],
  ],
  'rows takes the owner\'s confirmation (programme.cjs rows)': [
    ['set', () => confirmed(`SCOPE-CONFIRMED${RULE}${ID} SCOPE-CONFIRMED: go.`)],
    ['SCOPE_UNCONFIRMED', () => confirmed(`SCOPE-CONFIRMED${RULE}${ID} SCOPE-CONFIRMED NEEDED: go`, 'It is confirmed.')],
    ['SCOPE_UNCONFIRMED', () => confirmed([`SCOPE-CONFIRMED${RULE}${ID} SCOPE-CONFIRMED: go.`, STRANGER], `${TOPIC}\n---\nINT-TK421-78 ${YES}`)],
    ['not set', () => confirmed(`SCOPE-CONFIRMED${RULE}> ${ID} SCOPE-CONFIRMED: go.`).replace('SCOPE_UNCONFIRMED', 'not set')],
  ],
  'update is silent on a note that only explains (programme-blocker-write.cjs CONDITION)': [
    ['true', () => String(/nothing in its `note:` is waited for/.test(noted(`task #${OTHER}: note: then the printer has to answer`)))],
    ['true', () => String(/"task #31", "toolkit 9\.9\.9" ends/.test(noted(`task #${OTHER}: note: once it ships`, 'toolkit 9.9.9: note: and not before the page is read, which must be first')))],
    ['true', () => String(/^"toolkit 9\.9\.9" will not end .*"task #31" ends/.test(noted(`task #${OTHER}: note: waits for the page`, 'toolkit 9.9.9: the reader')))],
    ['', () => noted(`task #${OTHER}: note: the reader it needs`)],
  ],
  'accepted known limits, P9 (programme-child-rows.cjs openLimits)': [
    ['holds', () => limit([`${TOPIC}${RULE}${ID} ${YES}`])],
    ['open, names 1', () => limit([`${ID} OWNER-DECISION NEEDED: may it stay`])],
    ['open, names 1', () => limit([`${ID} OWNER-DECISION: may it stay?`])],
    ['open, names 1', () => limit([`${ID} ${BAD}`])],
    ['open, names 2', () => limit([`${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`])],
    ['open, names 2', () => limit([`${ID} ${YES}`, [`INT-TK421-78 OWNER-DECISION: SUPERSEDES=${OLD} and ${ID}. Both go.`, {}, OTHER]])],
    ['open, names 2', () => limit([`${ID} ${YES}`, [`INT-TK421-78 OWNER-DECISION NEEDED: SUPERSEDES=${ID}?`, {}, 421]])],
    ['holds', () => limit([`${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}0. It goes.`, `SUPERSEDES=${ID} was my idea.`])],
    ['holds', () => limit([`${ID} ${YES}`, [`INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`, STRANGER]])],
    ['open, names 2', () => limit([`${ID} ${YES}`, [`INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`, STRANGER]], unreadable)],
    ['open', () => limit([[`${ID} ${YES}`, { association: 'COLLABORATOR', login: 'helper' }]])],
    ['no pass, GH_FAILED', () => limit([`${ID} ${YES}`], fx => { fx.fails = (method, endpoint) => endpoint.includes(`issues/${TASK}/comments`); })],
  ],
  'a replaced ID is passed over as a comment\'s own (decision-trace-audit.cjs recordId)': [
    [ID, () => own(`SUPERSEDES=${OLD} ${ID} ${YES}`)],
    [ID, () => own(`SUPERSEDES=${OLD} SUPERSEDES=INT-TK421-71 ${ID} ${YES} SUPERSEDES=INT-TK421-72`)],
    [ID, () => own(`${ID} ${YES} SUPERSEDES=${OLD}`)],
    ['null', () => own(`SUPERSEDES=${OLD} and ${ID.slice(0, -2)} with no number`)],
  ],
  'a shape may take a heading away whose words went into a part (programme-task-shape.cjs goneHeadings)': [
    ['gone Cost; dropped -', () => shaped('## Cost\n\nten a day\n', 'ten a day')],
    ['gone Cost, Cost; dropped -', () => shaped('## Cost\n\nten a day\n\n## Cost\n\nsix a week\n', 'ten a day\n\nsix a week')],
    ['gone Cost; dropped Cost a six week', () => shaped('## Cost\n\nten a day\n\n## Cost\n\nsix a week\n', 'ten a day')],
    ['gone -; dropped Cost', () => shaped('## Cost\n\nten a day\n', 'A thing.', '\n## Price\n\nten a day\n')],
    ['gone -; dropped Cost a day ten', () => shaped('## Cost\n\nten a day\n', '')],
  ],
  'the comments of a task are read once for all who ask (programme-blockers.cjs comments)': [
    ['unmet', () => wait(['Plain words.'])],
    ['dead', () => wait([], fx => { fx.patch(doc => { doc.blockers = ['owner #999 after 2026-12-20: the price']; }); })],
    ['unknown, unknown', () => twice(fx => { fx.fails = (method, endpoint) => endpoint.includes(`issues/${TASK}/comments`); })],
    ['met, unmet', () => twice(fx => say(fx, `${ID} ${YES}`, TASK, { createdAt: '2026-12-20T09:00:00Z' }))],
  ],
  'the lookup names a comment by the record in it (toolkit-lookup-records.cjs ownName)': [
    [ID, () => lookedUp(`${TOPIC}${RULE}**${ID}** ${YES}`)],
    [ID, () => lookedUp(`${ID} OWNER-DECISION: SUPERSEDES=${OLD}. It stays.\n\nINT-TK421-78 ${YES}`)],
    [ID, () => lookedUp(`${ID} GATE-RECORD: what was built.`)],
    ['null', () => lookedUp(`The owner said ${ID} ${YES}`)],
    ['null', () => lookedUp(`${ID} ${YES}`, STRANGER)],
  ],
};
// The same mistakes, asked of every other reader of the same comments.
const SIBLINGS = {
  'a stranger\'s record is none to the status, the parent\'s handover file, the finished page and `rows`': [
    ['1', () => statusOf([`${ID} ${YES}`, [`INT-TK421-78 ${YES}`, STRANGER]])],
    ['shown, named', () => onParent([`${ID} ${YES}`, [`INT-TK421-78 ${YES}`, STRANGER]])],
    ['shown, absent', () => inFrozen([`${ID} ${YES}`, [`INT-TK421-78 ${YES}`, STRANGER]])],
    ['SCOPE_UNCONFIRMED', () => confirmed([`${ID} SCOPE-CONFIRMED: go.`, STRANGER])],
  ],
  'a replaced record is not the newest to the status and the page, and not live on the parent': [
    ['2', () => statusOf([`${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`])],
    ['2', () => onPage([`${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`])],
    ['absent, shown', () => onParent([`${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION: SUPERSEDES=${ID}. It goes.`])],
    ['gone, gone', () => traceOf([`${ID} ${YES}`, `INT-TK421-78 OWNER-DECISION NEEDED: SUPERSEDES=${ID}. May it go?`])],
  ],
  'a comment that is no record is not the newest to the status and the page': [
    ['1', () => statusOf([`${ID} ${YES}`, `INT-TK421-78 ${BAD}`])],
    ['1', () => onPage([`${ID} ${YES}`, `INT-TK421-78 ${BAD}`])],
    ['shown, named', () => onParent([`${ID} ${YES}`, `INT-TK421-78 ${BAD}`])],
  ],
};
const own = body => load('decision-trace-audit.cjs').recordId(body, 'INT-TK421-');
// What a shape may take away of `extra`, a heading of somebody's own behind the parts, where `why` is what its part WHY has after.
function shaped(extra, why, after = '') {
  const text = (said, rest) => `# TASK\n\n## WHAT\n\nA thing.\n\n## WHY\n\n${said}\n\n## DONE WHEN\n\n- [ ] 1. x\n${rest}`;
  const { gone, dropped } = load('programme-task-shape.cjs').wordProof(text('', `\n${extra}`), text(why, after));
  return `gone ${gone.join(', ') || '-'}; dropped ${dropped.sort().join(' ') || '-'}`;
}
// What the turn-end status says of two waits for the owner on the one task, since two days.
function twice(before) {
  const fx = waiting();
  fx.patch(doc => { doc.blockers = [`owner #${TASK} after 2026-12-20: the price`, `owner #${TASK} after 2026-12-21: the name`]; });
  before(fx);
  return JSON.parse(fx.prints('status --turn-end --json')).blocked.find(task => task.issue === TASK).entries.map(({ result }) => result).join(', ');
}
// Whether a pass holds the task for an accepted known limit that stands on the first of some comments, and which one it names.
function limit(bodies, before = () => {}) {
  const fx = world(), ids = bodies.map(body => say(fx, [body].flat()[0], [body].flat()[2] ?? TASK, [body].flat()[1]));
  fx.github.issues.get(TASK).body = limitPage(ID, ids[0]);
  before(fx);
  let said;
  try { fx.later(60000); said = JSON.stringify(fx.pass().findings.filter(({ code }) => code === 'LIMIT_NOT_HOLDING')); } catch (error) { return `no pass, ${error.code}`; }
  const at = ids.findLastIndex(id => said.includes(link(id)));
  return fx.open('LIMIT_NOT_HOLDING') ? `open${at < 0 ? '' : `, names ${at + 1}`}` : 'holds';
}
// Which comment the task's status gives as the owner's newest record.
function statusOf(bodies) {
  const fx = waiting(), ids = bodies.map(body => say(fx, [body].flat()[0], TASK, [body].flat()[1]));
  fx.look();
  const status = JSON.parse(fx.prints(`status --issue ${TASK} --json`)), url = String((status.tasks || [status])[0].owner_record?.url || ''), found = ids.findIndex(id => url.endsWith(link(id)));
  return found < 0 ? 'none' : String(found + 1);
}
const onParent = bodies => { const fx = world(), ids = bodies.map(body => say(fx, [body].flat()[0], 421, [body].flat()[1])); return shown(handed(fx, 421), ids); };
// Which of some comments the task's page links as its newest decision, and whether it says that one is left out.
function onPage(bodies, before = fx => fx) {
  const fx = world(), ids = bodies.map(body => say(fx, [body].flat()[0], TASK, [body].flat()[1]));
  before(fx).look();
  const said = /· ((?:Left out|Newest: |None yet).*)$/m.exec(fx.github.issues.get(TASK).body)?.[1] ?? 'no line', at = ids.findIndex(id => said.endsWith(`${link(id)})`));
  return at < 0 ? said.replace(/^Newest: |\.$/g, '') : `${at + 1}${said.startsWith('Left out') ? ', left out' : ''}`;
}
// Per comment what the trace's two live lists say: the author it names, '-' for a line without one, 'gone' where neither holds it.
function traceOf(bodies) {
  const fx = world(), ids = bodies.map(body => say(fx, [body].flat()[0], TASK, [body].flat()[1])), text = trace(fx);
  return ids.map(id => (/live decisions|owner records without a topic/.test(listOf(text, id)) ? / by (\S+), not known to write here/.exec(text.split('\n').find(line => line.includes(`${link(id)})`)))?.[1] ?? '-' : 'gone')).join(', ');
}
// What the trace says of the owner's confirmation on the task.
function confirmation(...bodies) {
  const fx = world(); for (const body of bodies) say(fx, [body].flat()[0], TASK, [body].flat()[1]);
  const line = trace(fx).split('\n').find(text => text.startsWith(`Owner confirmation on #${TASK}: `));
  return /: none yet/.test(line) ? `none yet${/ by (\S+), not known to write here/.exec(line)?.[1] ? `, names ${/ by (\S+), not/.exec(line)[1]}` : ''}` : 'confirmed';
}
function confirmed(...bodies) {
  const fx = world(); fx.look();
  for (const body of bodies) say(fx, [body].flat()[0], TASK, [body].flat()[1]);
  return rows(fx, say(fx, 'Task 30 rows\n---\nINT-TK421-90: the rows.')).split(' ')[0];
}

for (const [place, inputs] of [...Object.entries(PLACES), ...Object.entries(SIBLINGS).map(([place, inputs]) => [`siblings: ${place}`, inputs])]) test(`break list: ${place}`, () => {
  const got = inputs.map(([, run]) => { try { return String(run()); } catch (error) { return `${error.code || error.name}: ${error.message.slice(0, 120)}`; } });
  assert.deepEqual(got, inputs.map(([right]) => right));
});
