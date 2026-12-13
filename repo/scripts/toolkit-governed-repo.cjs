'use strict';

// One answer, shared by the Claude and Codex helper hooks, to "does Toolkit V3 govern
// helper launches in this working directory?". Ordinary and ungoverned work gets no
// restriction, so both hooks return no decision there.
//
// Governed when either holds:
//   - a launcher marker is present in the hook environment (a Toolkit launcher started
//     this session for a gate, a pinned task profile or a pinned helper binding, which
//     must hold wherever it is supplied);
//   - the repository's governance state (toolkit-governance-state.cjs, the single authority)
//     is ENABLED with its materials complete: a valid programme binding merged on the default
//     branch (no governed rules block is needed; the installed Toolkit delivers the rules), and
//     the user has not disabled it. A DISABLED, UNDECIDED or incomplete repository is not
//     governed here; an UNDECIDED one is held by the governance gate before any helper launch
//     is reached.
// The walk stops at the first `.git` (a directory, or the file a worktree uses). Node built-ins
// only, no subprocess. Without a launcher marker, an error is ungoverned.

const fs = require('node:fs');
const path = require('node:path');

// The environment variables a Toolkit launcher sets on a session it starts: the shared list. The Claude
// agent and Codex helper hooks and the governance gate keep their own copy so that this module failing
// to load never breaks them too (a test checks the copies match), and programme.cjs keeps its own (a
// skill script, and a narrower rule for who writes programme state).
const LAUNCHER_MARKERS = Object.freeze(['TOOLKIT_GATE_ROLE', 'TOOLKIT_NATIVE_HELPER_BINDING', 'TOOLKIT_CLAUDE_TASK_PROFILE_SHA256']);
// The variable Toolkit's Claude Code session start exports to the session's shell (its own session
// id): the shared name. The governance gate keeps its own copy for the same reason as above, and the
// session shell check (toolkit-session-shell-check.cjs) keeps its own copy because it runs with zero
// imports (a test checks each matches).
const HOST_SESSION_VARIABLE = 'TOOLKIT_HOST_SESSION';
const GATE_ROLES = Object.freeze(['G0', 'G1', 'G2']);

class GovernedRepoPredicate {
  #environment; #registryOptions;
  constructor(environment = process.env, { registryOptions = {} } = {}) {
    this.#environment = environment || {};
    this.#registryOptions = registryOptions;
  }

  // The gate role a Toolkit launcher declared for this session, if any.
  gateRole() {
    const role = this.#environment.TOOLKIT_GATE_ROLE;
    return GATE_ROLES.includes(role) ? role : null;
  }

  launcherMarker() {
    return LAUNCHER_MARKERS.find(name => typeof this.#environment[name] === 'string' && this.#environment[name] !== '') || null;
  }

  static gitRoot(start) {
    let current = path.resolve(start);
    for (;;) {
      if (fs.existsSync(path.join(current, '.git'))) return current;
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }

  // { governed, reason, root, marker, gate_role, state }
  evaluate(cwd) {
    const marker = this.launcherMarker();
    const gate_role = this.gateRole();
    const result = (governed, reason, root = null, state = null) => Object.freeze({ governed, reason, root, marker, gate_role, state });
    let root;
    try {
      root = GovernedRepoPredicate.gitRoot(typeof cwd === 'string' && cwd ? cwd : process.cwd());
      if (marker) return result(true, 'launcher-marker', root);
      if (!root) return result(false, 'no-git-root');
      const state = require('./toolkit-governance-state.cjs').governanceState(root, this.#registryOptions);
      if (state.state !== 'ENABLED' || !state.governed_rules_bind) return result(false, `governance-${state.state === 'ENABLED' ? 'incomplete' : state.state.toLowerCase().replace(/_/g, '-')}`, root, state.state);
      return result(true, 'governance-enabled', root, state.state);
    } catch {
      return marker ? result(true, 'launcher-marker', root || null) : result(false, 'predicate-error');
    }
  }
}

function governedRepo(cwd, environment = process.env, options = {}) { return new GovernedRepoPredicate(environment, options).evaluate(cwd); }

module.exports = Object.freeze({ GovernedRepoPredicate, governedRepo, HOST_SESSION_VARIABLE, LAUNCHER_MARKERS });
