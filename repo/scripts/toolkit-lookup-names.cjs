'use strict';

// Which tags link records in one repository, for the lookup (toolkit-lookup.cjs). No tag format is
// written here: the prefix comes from the repository's own merged programme file at each run
// (`parents[].record_prefix`), and with no programme file, or governance off, there are no tags and
// records link by GitHub's own links only.
//
// Two forms, both from that one prefix:
// - the parent's tag: the prefix and a number, on any task;
// - a task's tag: only when the prefix ends in the parent's issue number and a dash, the same prefix with
//   another task's number in that place. Agents type these by hand, always on the task the tag names, so
//   a comment opens with one only there; on any other task it is ordinary words. A prefix without the
//   parent's number has no task form, and none is guessed.
//
// A tag links a record to the ones it names and sorts records first. It never hides anything.
// Pure: no files, network or clock.

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A tag stands alone: no letter, digit or joining mark on either side (`XABC-1` and `ABC-12a` are words).
const BEFORE = '(?<![\\p{L}\\p{N}_-])';
const AFTER = '(?![\\p{L}\\p{N}_])';
// What a record may open with before its tag: Markdown (a heading, bold, a link) and the label `Record:`.
const LEAD = /^(?:[\s#*_[`]|Record:)+/u;

class RecordNames {
  #forms; #reason;

  // `parents`: the programme file's [{ issue, record_prefix }]. `reason`: why no tags are used, when the
  // programme file could not be read; null where there simply are none.
  constructor({ parents = [], reason = null } = {}) {
    this.#reason = reason;
    this.#forms = parents.filter(parent => typeof parent?.record_prefix === 'string' && parent.record_prefix)
      .map(({ issue, record_prefix: prefix }) => {
        const tail = `${issue}-`;
        const base = prefix.endsWith(tail) && !/\d$/.test(prefix.slice(0, -tail.length)) ? prefix.slice(0, -tail.length) : null;
        return {
          parent: new RegExp(`${BEFORE}${escaped(prefix)}\\d+${AFTER}`, 'gu'),
          task: base === null ? null : new RegExp(`${BEFORE}${escaped(base)}(\\d+)-\\d+${AFTER}`, 'gu'),
          issue: Number(issue), prefix,
        };
      });
  }

  get inUse() { return this.#forms.length > 0; }
  get reason() { return this.#reason; }
  get prefixes() { return this.#forms.map(form => form.prefix); }
  // The programme's parent tasks, whose records are about many tasks at once.
  get parents() { return this.#forms.map(form => form.issue); }

  // Every tag `text` names, each once, in order.
  named(text) {
    const found = new Map();
    for (const form of this.#forms) {
      for (const match of String(text ?? '').matchAll(form.parent)) found.set(match[0], match.index);
      if (form.task) for (const match of String(text ?? '').matchAll(form.task)) if (!found.has(match[0])) found.set(match[0], match.index);
    }
    return [...found].sort((a, b) => a[1] - b[1]).map(([tag]) => tag);
  }

  // The tag a comment on task `issue` opens with, or null: the record's own name. A draft has no task yet.
  opening(text, issue = null) {
    const start = String(text ?? '').replace(LEAD, '');
    for (const form of this.#forms) {
      for (const pattern of [form.parent, form.task]) {
        if (!pattern) continue;
        pattern.lastIndex = 0;
        const match = pattern.exec(start);
        pattern.lastIndex = 0;
        if (match?.index !== 0) continue;
        if (pattern === form.task && issue !== null && Number(match[1]) !== Number(issue)) continue;
        return match[0];
      }
    }
    return null;
  }

  // The tags a record says it replaces (`SUPERSEDES=<tag>`, the decision-trace playbook's line).
  replaced(text) {
    if (!this.inUse) return [];
    return [...new Set([...String(text ?? '').matchAll(/SUPERSEDES=([^\s,;]+)/g)].flatMap(match => this.named(match[1])))];
  }
}

module.exports = Object.freeze({ RecordNames });
