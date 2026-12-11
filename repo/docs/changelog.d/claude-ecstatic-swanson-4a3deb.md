### Changed

- **Every deploy guide points to release UAT:** the secure CI/CD guide no longer says "staging first where possible". Every live deploy now runs on a test app first and passes end-to-end tests, agent UAT and owner UAT there at the same revision, and the production approval comes after that. The guide says how the owner gets the test app's link. The secure CI/CD skill, the Hostinger + Coolify deploy checklist, rollback template and production guide, and the self-hosted service safety skill each link the one release UAT page instead of restating it.
- **Last-live moves ask for the exact build:** a rollback or traffic move to the last live revision whose artefact is a version tag or build number (no digest or full commit SHA) now gets a notice and a read-back of the build by digest or commit. A traffic move reads it back before the move too and stops if it differs, since a moved tag still matches by name.

### Fixed

- **Rehearsal checkers print fewer pasted values:** a key name is printed only when it is upper-case snake case with words of at most 12 characters, so an upper-case value with a word over 12 characters pasted into a name list, such as a one-time-password seed, is reported by its place. A value shaped like a name can still print, so values stay out of name lists. Both checkers share that one rule.
- **Naming rules cannot hide a live name:** a rehearsal naming rule equal to a live name once its `{...}` parts are taken out, such as `app{run}` beside live `app`, fails as a live name, and an empty `{}` part is refused.
- **Clearer name refusals:** a refused address form is told the bare-name rule (no address, path or prefixed id) instead of "must be a plain ASCII name".
