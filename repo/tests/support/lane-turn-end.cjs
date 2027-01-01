'use strict';

// The turn end of the controller's chat of a LaneWorld (lane-world.cjs): the hook's own check, on the files the world's commands
// keep on this computer, its open pull requests and its lane cap. So one test asks a start, `show --queue` and the turn end of one
// programme. The chat is a fixture of its own (owed-check-fixture.cjs), in a repository of its own, so those files are copied there.

const fs = require('node:fs');
const path = require('node:path');
const { waitMain } = require('../../scripts/toolkit-owed-check-hook.cjs');
const waiting = require('../../scripts/toolkit-claude-waiting-launches.cjs');
const { userStateDirectory } = require('../../scripts/toolkit-user-state.cjs');
const cache = require('../../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { fixture, NOW, HOUR, SESSION, GREEN_RUN, iso, sectionOf } = require('./owed-check-fixture.cjs');
const { REPOSITORY } = require('./lane-world.cjs');
const REGISTRY = require('../../contracts/controller-kernel/stack-registry-v3.json');

const SLOTS = 'Free lanes to fill (read live from GitHub)';
const REFUSED = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";
const MODEL = (function find(node) {
  return !node || typeof node !== 'object' ? null : node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY)).routes.BUILDER.model;
const MARKS = path.join('merge-train', 'landing-steps');

class LaneChat {
  #world;
  constructor(t, world) {
    this.#world = world;
    this.fx = fixture(t).controller();
    this.#opens(3);
    this.fx.deps.liveLanes = () => world.live;
    for (const key of ['prs', 'comments', 'issues']) this.fx.github[key] = world.github[key];
    this.fx.github.mainContexts = GREEN_RUN;
    // The world's own programme file for this repository, so a finished pull request may land here as it may there.
    const file = path.join(this.fx.work, '.github', 'toolkit-programme.json'), { parent_issue: issue, record_prefix: prefix, store } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { schema, governance, required_checks: checks, min_toolkit: toolkit, task_prs: tasks } = world.binding;
    fs.writeFileSync(file, JSON.stringify({ schema, repository: this.fx.repository, governance, parents: [{ issue, record_prefix: `${prefix}-` }], store: { ...store, path: `state/${this.fx.repository}/` }, required_checks: checks, min_toolkit: toolkit, task_prs: tasks }));
  }

  // A turn the app opened, not the owner.
  #opens(hoursAgo) {
    const index = this.fx.rows.length;
    this.fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), turnPosition: { promptIndex: index, turnIndex: index }, isMeta: true, turnOrigin: 'system',
      message: { role: 'user', content: '<side-sessions-event>done</side-sessions-event>' } });
  }

  // A start the app refused, so it waits for the owner's next message. `lines` are more of its brief.
  waits(title, gate, assignment, ...lines) {
    this.fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo: 1, error: true, result: REFUSED,
      input: { initiation: 'user_asked', title, prompt: [...(gate ? [`Gate: ${gate}`, `Route: owner-claude BUILDER ${MODEL}/high`] : []), `Assignment: ${assignment}`, ...lines, 'Do it.'].join('\n') } });
    return this;
  }

  // The world's files as they stand, in this chat's own places.
  #files() {
    const copy = (from, to) => {
      const kept = fs.statSync(from);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, fs.readFileSync(from, 'utf8').replaceAll(JSON.stringify(REPOSITORY), JSON.stringify(this.fx.repository)));
      fs.utimesSync(to, kept.atime, kept.mtime);
    };
    const from = cache.cacheFile(REPOSITORY, { attentionDir: this.#world.attentionDir }), to = cache.cacheFile(this.fx.repository, { home: this.fx.home });
    if (fs.existsSync(from)) copy(from, to);
    const folders = [[from.replace(/\.json$/, '.gates'), to.replace(/\.json$/, '.gates')], [path.join(this.#world.lanesDir, MARKS), path.join(userStateDirectory({ userHome: this.fx.home, testOnly: true }), MARKS)]];
    for (const [source, target] of folders) {
      fs.rmSync(target, { recursive: true, force: true });
      if (fs.existsSync(source)) for (const name of fs.readdirSync(source)) copy(path.join(source, name), path.join(target, name));
    }
  }

  // One turn end now: { outcome, output }.
  end() {
    this.#opens(0.5);
    this.fx.writeTranscript().desktop();
    this.#files();
    this.fx.deps.nowMs = this.#world.github.clock;
    return this.fx.raw();
  }
  // What one turn end says of the free lanes, '' for nothing.
  lanes() { return sectionOf(this.end(), SLOTS).split('\n')[1]?.replace(/ \(ref [0-9a-f]+\)$/, '') ?? ''; }
  // Takes the one waiting start off, as the controller does.
  letGo() {
    const { home, localAppData } = this.fx.deps, environment = { CLAUDE_CONFIG_DIR: this.fx.dir, CLAUDE_CODE_SESSION_ID: SESSION };
    const say = args => { let said = ''; waiting.main(args, { environment, home, localAppData, nowMs: this.fx.deps.nowMs, stdout: { write: text => { said += text; } } }); return said; };
    return say(['drop', /ref ([0-9a-f]{6})\)/.exec(say(['list']))?.[1] ?? 'none', '--because', 'not needed']);
  }
  // Records a wait for every entry of the last list, as the controller does.
  wait(because = 'it starts after this landing') {
    let said = '';
    const out = { write: text => { said += text; } };
    waitMain(['all', '--because', because, '--session', SESSION], { ...this.fx.deps, stdout: out, stderr: out });
    return said;
  }
}

module.exports = { LaneChat, SLOTS };
