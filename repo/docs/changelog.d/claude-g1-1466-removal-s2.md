Title: helper routes leave the stack

### Changed

- **Stack registry:** the stack pins gate leads (planning, build, design challenge) and reviewers only. The helper routes `DISCOVERY_HELPER` and `BUILDER_HELPER` are gone from the registry and its schemas, in place in the current versions; a registry or decision captured with them is now refused. The gate rules and the controller say helpers run under the cost rule, strictly cheaper than their lead.
- **Delegation plan:** a planned helper carries no stack route; it runs under the cost rule, one layer deep, and never delegates.
- **Qualification task session:** the profile binds the parent on its lead route and defines no helper agent; a parent launch passes the precheck only when the gate-run cost check shows it strictly cheaper. A launch that resumes or forks a session, or names a session id, is refused before the cost check with the same reason as in a gate run, since that agent keeps its old route.

### Removed

- The launcher-bound helper route binding: the route guard, the native adapter's binding and helper rendering (`--print-helper-definition` on both hooks), the Claude helper specification and both native helper qualification runners. The Codex spawn names, hook matcher and registration check stay.
