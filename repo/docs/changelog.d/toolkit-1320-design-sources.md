### Changed

- The frontend design skill now reads a repository's existing design sources before visual changes, not only a file named `DESIGN.md`: written specs (brand, style-guide, voice and design docs), code tokens (CSS variables, themes, token exports) and component libraries. The new reference `references/existing-design-sources.md` holds the discovery list, when to stop looking and which source wins when they disagree. Tiny, well-specified fixes skip the pass.
- The skill's report names the sources it used in one `Design sources used:` line, and a conflict between shipped code and a written spec is reported rather than silently fixed.
- The skill never proposes a new `DESIGN.md` when any design source exists. When none exists, it may offer one once, at the end of material design work, and writes it only after the user says yes. The rules against overwriting `DESIGN.md` and running `npx @google/design.md` are unchanged.
