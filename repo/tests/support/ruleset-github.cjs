'use strict';

// One GitHub repository's branch rulesets behind a `gh api` stand-in, so Toolkit's own reader and
// writers run as they do live and a write shows in the next read. `rulesets` is what GitHub holds,
// `writes` every write in order ([method, endpoint, body]), and `refuse` a { method: stderr } table of
// answers GitHub refuses with. `onWrite(ruleset)` may change what GitHub stored, for a read-back that
// does not match. GitHub's own update keeps every field the request leaves out.

const path = require('node:path');

const ruleset = require(path.join(__dirname, '..', '..', 'scripts', 'toolkit-governance-ruleset.cjs'));

// As GitHub returns a ruleset Toolkit added before it left Dependabot's branches out.
function oldShape({ id = 5, name = ruleset.RULESET_NAME, ...overrides } = {}) {
  return {
    id, name, target: 'branch', source_type: 'Repository', source: 'example-owner/example-repo', enforcement: 'active',
    conditions: { ref_name: { exclude: [], include: ['~ALL'] } }, rules: [{ type: 'non_fast_forward' }], bypass_actors: [], current_user_can_bypass: 'never', ...overrides,
  };
}

function rulesetGitHub(rulesets = [], { refuse = {}, onWrite = () => {} } = {}) {
  const github = { rulesets: structuredClone(rulesets), writes: [], refuse };
  const answer = value => ({ status: 0, stdout: JSON.stringify(value), stderr: '' });
  const notFound = { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
  github.spawn = (command, args, options = {}) => {
    const write = args[1] === '-X';
    const method = write ? args[2] : 'GET', endpoint = write ? args[3] : args[1];
    if (github.refuse[method]) return { status: 1, stdout: '', stderr: github.refuse[method] };
    const id = Number(/\/rulesets\/(\d+)$/.exec(endpoint)?.[1]);
    const found = github.rulesets.find(entry => entry.id === id);
    if (!write) return id ? (found ? answer(found) : notFound) : answer(github.rulesets.map(entry => ({ id: entry.id, name: entry.name })));
    const body = JSON.parse(options.input);
    github.writes.push([method, endpoint, body]);
    if (method === 'POST') {
      const created = { id: 100 + github.rulesets.length, source_type: 'Repository', ...body };
      github.rulesets.push(created);
      return answer(created);
    }
    if (!found) return notFound;
    Object.assign(found, body);
    onWrite(found);
    return answer(found);
  };
  github.reader = slug => ruleset.ghRulesetReader(slug, { spawn: github.spawn });
  github.creator = slug => ruleset.ghRulesetCreator(slug, { spawn: github.spawn });
  github.exclusionWriter = (slug, entry) => ruleset.ghDependabotExclusionWriter(slug, entry, { spawn: github.spawn });
  return github;
}

module.exports = { oldShape, rulesetGitHub };
