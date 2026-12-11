### Fixed

- **Source-lock audit ignores letter case in repository names:** a retired internal repository written in another letter case can no longer come back as an active upstream, on a `skills/` path or any other, and Toolkit's own repository in another case can no longer pass as an outside upstream whose `skills/` files are copied exactly under `repo/contracts/third-party/`.
- **Frontend art direction reduced-motion line:** the skill's performance gate now says that when reduced motion is requested, motion is turned off but work indicators keep a slow fade, matching the Responsiveness guidance.
