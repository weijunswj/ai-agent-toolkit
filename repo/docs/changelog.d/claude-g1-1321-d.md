### Changed

- **The design skill writes DESIGN.md for a new app:** when material design work builds or redesigns an app with no `DESIGN.md` or `design.md`, `frontend-art-direction` makes its discovery pass, asks the user once for a brand voice, design or site to follow, then writes `DESIGN.md` from the sources found, that reference and the generator's picks, and reports it with a `DESIGN.md: written (<sources>)` line. It never overwrites or rewrites an existing one, and keeps shipped code tokens as they are. This replaces the old offer that waited for the user's yes.

### Fixed

- **Design-system generator taglines:** "we build design systems for SaaS dashboards" and similar `I` or `we` taglines are no longer read as a request for a design system, so they keep their own pattern; "we create a design system for our analytics dashboard" is still a request.
- **Design-system generator compound nouns:** a site word before `building`, `offering` or `creating` used as a noun ("school building energy dashboard", "service offering dashboard") no longer reads as a business making dashboards, so it gets the app layout; a business is read only with a plural dashboard (also "dashboard templates"), the word `selling`, or an article ("agency building a SaaS dashboard", "agency selling dashboard templates").
