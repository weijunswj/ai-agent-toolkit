'use strict';

// The work a task's FIX part names, one item each, for the close (#1808 row 146). Live switch-ons stood in a FIX
// part and in no DONE WHEN row, so ticking the rows made the task read ready to close with that work undone. Whether a
// row covers an item is a judgement, so nothing here guesses: the items are quoted, and whoever closes checks each one.
// Text functions: no GitHub call but pageFixItems' one read. `layout` is programme-page-layout.cjs, which knows the
// page's parts (passed in, not required back).

// What programme-task-shape.cjs writes for a part nobody gave.
const NOT_WRITTEN = /^Not written yet\.?$/i;
const BULLET = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/;
// A heading or bold label that starts with FIX. Outside the part the page layout reads as FIX it is one written in
// another way (`### FIX (owner, 3 Dec)`), so what stands under it would be missed.
const FIX_HEADING = /^ {0,3}(?:#{1,6}[ \t]+|\*\*)(?:the[ \t]+)?fix\b/i;
// The same heading inside a code block, for a page with no other FIX part (a shell comment has one hash).
const FIX_IN_CODE = /^\s*#{2,6}[ \t]+(?:the[ \t]+)?fix\b/i;
const ITEM_TEXT = 300;
const ITEMS_SHOWN = 20;
// The line a closing story says it with, as `Plan in short:` is said (programme-freeze.cjs).
const FIX_CHECKED = /^FIX checked:[ \t]*\S/m;

// The items of a task page's FIX part, in page order: each list line (a nested one too) and table row is one, and so
// is each sentence, or part of one after a semicolon, of a paragraph. [] when the page has no FIX part to check, null
// when it has one that cannot be read: a page that does not split, a comment left open, a FIX heading written in another
// way, or items only inside a code block.
function fixItems(page, layout) {
  const source = String(page || '');
  if (!new RegExp(`^# ${layout.TASK_HEADING}[ \\t]*\\r?$`, 'm').test(source)) return [];
  let text, others;
  try {
    const { specs, extra } = layout.splitPage(source);
    text = specs.get('FIX')?.text;
    others = [...specs].filter(([name]) => name !== 'FIX').map(([, part]) => part.text).concat(extra.map(part => part.text));
  } catch (error) { if (error.code !== 'PAGE_LAYOUT_HELD') throw error; return /\bFIX\b/i.test(source) ? null : []; }
  const missed = line => (line.top ? FIX_HEADING.test(line.text) : text === undefined && FIX_IN_CODE.test(line.text));
  if (others.some(part => layout.markdownLines(part).lines.some(missed))) return null;
  // A comment left open hides what follows on the page or not, by where it stands: not guessed.
  if (/<!--(?![\s\S]*?-->)/.test(text || '')) return null;
  const items = [];
  let open = null;
  // The last sentence of the paragraph just read, when it only leads into what follows (`Two parts:`).
  let lead = false;
  const end = () => {
    const words = (open?.text || '').replace(/\s+/g, ' ').trim();
    const list = open?.list;
    open = null;
    if (!words) return;
    lead = !list && /:$/.test(words);
    if (NOT_WRITTEN.test(words)) return;
    items.push(...(list ? [words] : words.split(/(?<=[.!?])\s+(?=[^a-z\s])|;\s+/).filter(Boolean)));
  };
  let fenced = false, code = false;
  for (const raw of String(text || '').replace(/<!--[\s\S]*?(?:--!?>|$)/g, '').split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (fenced) { code = code || Boolean(raw.trim()); continue; }
    if (!raw.trim() || /^\s*#{1,6}\s/.test(raw) || /^\s*\|[\s|:-]*$/.test(raw)) { end(); continue; }
    if (BULLET.test(raw) || /^\s*\|/.test(raw)) {
      end();
      if (lead) items.pop();
      lead = false;
      open = { list: true, text: raw.replace(BULLET, '') };
    } else open = { list: open?.list || false, text: `${open ? `${open.text} ` : ''}${raw}` };
  }
  end();
  return !items.length && code ? null : items;
}

const shorten = text => (text.length > ITEM_TEXT ? `${text.slice(0, ITEM_TEXT - 3).trimEnd()}...` : text);
// The items to show, long ones cut and a long list ended with how many more the page has.
function shownItems(items) {
  return [...items.slice(0, ITEMS_SHOWN).map(shorten), ...(items.length > ITEMS_SHOWN ? [`and ${items.length - ITEMS_SHOWN} more: read the FIX part on the page`] : [])];
}
// The same on one line: `FIX items: 1. ...; 2. ...`, '' for a page with none.
function fixLine(items) {
  if (items === null) return 'its FIX part could not be read here: read it on the page';
  return items.length ? `FIX items: ${shownItems(items).map((text, i) => (i < ITEMS_SHOWN ? `${i + 1}. ${text}` : text)).join('; ')}` : '';
}

// What a ready close says of the page's FIX part: its items, to check against the rows first. '' for a page with none.
function fixNote(page, layout) {
  const line = fixLine(fixItems(page, layout));
  return line ? `; check each against the rows before the close, ${line}` : '';
}

// The items of task `issue`'s page as GitHub has it now, for the attention list: null when it could not be read.
function pageFixItems(request, repository, issue, layout) {
  let page = null;
  try { page = request('GET', `repos/${repository}/issues/${issue}`); } catch { /* said as not read */ }
  const items = page?.status === 200 ? fixItems(page.json?.body, layout) : null;
  return items && shownItems(items);
}

// Why a closing story for the task on this page is refused, or null: its FIX part names work, and the story has no
// `FIX checked:` line.
function storyRefusal(number, page, story, layout) {
  const items = fixItems(page, layout);
  if (items?.length === 0 || FIX_CHECKED.test(story)) return null;
  return `The story has no \`FIX checked:\` line. Check each FIX item of #${number} against its DONE WHEN rows and the work merged, then add one line that starts \`FIX checked:\` and says so; for an item that no row covers and is not done, reopen #${number} and add a row for it instead. ${items ? fixLine(items) : `#${number}: ${fixLine(items)}`}`;
}

module.exports = Object.freeze({ fixItems, shownItems, fixNote, pageFixItems, storyRefusal });
