### Added

- **The design skill checks its own pages in a browser:** after building or changing pages, `frontend-art-direction` screenshots each changed page at desktop and mobile width in the host's own browser or screenshot tool, compares it with `DESIGN.md` (or the design sources found) and any confirmed mockup, fixes what looks off, and reports a `Design self-check:` line with what it checked and changed. It opens only the app's own local or preview address, with no sign-in, other sites or real user data, and reports `Design self-check: skipped (no browser tool)` when the host has none. This replaces the screenshot loop that ran only after a confirmed mockup.

### Changed

- **A DESIGN.md anywhere counts:** a `DESIGN.md` in any letter case anywhere the design-source pass looks, such as `docs/design/`, means the app already has one, so the skill reads it and writes no second one at the root.
- **One ask before writing DESIGN.md:** the generator rule that asks for approval now names only writes to the generator's `output/` folder, so writing `DESIGN.md` from the generator's picks needs no second ask.
- **Design generator:** a plural dashboard followed by a single design word ("agency building SaaS dashboards UI") is read as a business again, and a first-person tagline with `can`, `could` or `will` ("we can build design systems for SaaS dashboards") is no longer read as a request. The generator README names one more known limit: a site word before `selling` names the business even when the words name a kind of selling ("multi-channel selling dashboard").
