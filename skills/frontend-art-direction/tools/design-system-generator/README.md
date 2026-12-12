<!--
Maintained inside the UI/UX frontend design skill as local helper tooling.
Project: design.ui-ux-pro-max
Canonical source material: skills/frontend-art-direction/
Third-party source: nextlevelbuilder/ui-ux-pro-max-skill
-->
# Design System Generator

Local-only tooling for design-system search and recommendation generation.

This tool searches bundled CSV data under [data/](data/) and returns design-system recommendations from local files only. It is packaged with the skill so the copied folder keeps its helper data and runtime context together.

Agents may use this tool proactively when creating or revising design systems, page designs, component plans, or generator-backed recommendations. The user does not need to ask for the generator by name.

## Safety Model

- Local CSV reads only.
- No network clients.
- No shell execution.
- No subprocess usage.
- No browser automation.
- No dependency setup logic.
- No file writes by default.
- Read-only local execution is allowed for design creation and revision only when the script path resolves under the trusted installed skill directory that provided the active `SKILL.md`.
- Do not run a same-named generator discovered under an arbitrary active workspace. A consumer workspace can contain attacker-controlled files at matching relative paths.
- If the trusted installed skill directory cannot be proven, require explicit current-turn approval before execution and name the exact resolved script path.
- If persistence is added later, writes must be restricted to `<TRUSTED_UI_UX_SKILL_DIR>/tools/design-system-generator/output/` and require explicit user intent.

This tool is not permission to add executable code to instruction-only skills.

## Usage

Run from the trusted installed skill copy, not from an arbitrary consumer repo root. `<TRUSTED_UI_UX_SKILL_DIR>` must be the resolved directory for the active installed skill, for example:

- `.agents/skills/frontend-art-direction/` when that is the trusted Codex-installed copy.
- `.claude/skills/frontend-art-direction/` when that is the trusted Claude project skill copy.
- `~/.claude/skills/frontend-art-direction/` when that is the trusted Claude personal skill copy.

PowerShell example:

```powershell
python "<TRUSTED_UI_UX_SKILL_DIR>\tools\design-system-generator\scripts\design_system.py" "SaaS dashboard" --project-name "Example"
```

Bash example:

```bash
python3 "<TRUSTED_UI_UX_SKILL_DIR>/tools/design-system-generator/scripts/design_system.py" "SaaS dashboard" --project-name "Example"
```

From the trusted generator folder itself:

```powershell
python .\scripts\design_system.py "SaaS dashboard" --project-name "Example" --format markdown
```

Or import directly from Python after adding this folder's local script directory to `sys.path`:

```python
from design_system import generate_design_system

result = generate_design_system("SaaS dashboard", "Example")
```

## Data

The bundled CSV data is a safe subset adapted from `nextlevelbuilder/ui-ux-pro-max-skill`:

- `styles.csv`
- `colors.csv`
- `charts.csv`
- `landing.csv`
- `products.csv`
- `ux-guidelines.csv`
- `typography.csv`
- `icons.csv`
- `react-performance.csv`
- `app-interface.csv`
- `google-fonts.csv`
- `ui-reasoning.csv`
- `stacks/*.csv`

Upstream marks style and stack rows `active`, `supplemental` or `deprecated` in a `Status` column. Only active rows rank, so a retired or supplemental style never leads a recommendation. A stack query that names a legacy or deprecated generation, such as `legacy slots` for Svelte, also searches that stack's deprecated rows. Each recommended style carries upstream's `rtl_level` (`full`, `partial` or `caveats`) for right-to-left interfaces.

A colour search for one exact `#rrggbb` code returns the palettes that use it in any colour column, in file order, with `match` set to `exact-color` (or `no-exact-color` when none does); any hex code in a query points auto-detection at colours.

A product whose `ui-reasoning.csv` row names a geographic map (a constraint with a whole `map` part, such as `map-attribution`, `tracking-map` or `map-integration`, or the whole word `map` in the row's own text, such as a map colour or a map/list toggle; a seat map is a seating chart and a heat map a chart style, so neither counts) carries every `Maps` row of `ux-guidelines.csv` as `map_rules` (rule, do, avoid and severity), and the markdown lists them under `Map rules:`. So a web map dashboard gets keyboard pan, visible attribution and colour-blind ramps as rules, not only constraint names. The rules follow the product type found, not the word `map` in the query: "store locator map page" finds no map product and carries none.

A query that names an internal tool gets an app-shell pattern (sidebar, filters, status strip, data table, detail panel) instead of whatever page structure the search found, and no glass or blur-heavy style: glass and blur styles are dropped before the top style results are taken, and stay only when every ranked style is one. Tool words also name products, trades and publications, so the generator reads what the query names: the last word before a comma, `for`, `about`, `of`, `with` and similar (the query's first word, or one inside a hyphenated word, never ends it, so "on-call admin panel", "an in-house admin dashboard" and "clock-in app for drivers assigned to Dispatch" count), after dropping trailing design words such as `UI`, `design`, `template`, `dark mode` or `page` (whole words, plurals included). `internal tool` and `back office` always count. A query that names `admin`, an `ERP` or a `workbench` counts ("ERP for a shoe shop", "claims workbench"). One that names an `operations`, `dispatch` or `console` counts with a second tool word (`operations`, `dispatch`, `console`, `admin`, `ERP`, `workbench` or `control panel`) or a staff or workplace word such as `staff`, `employee`, `managers`, `drivers`, `warehouse` or `developer` ("shop console for managers", "warehouse dispatch"). One that names a tool noun (`dashboard`, `panel`, `system`, `software`, `tool`, `module`, `suite` and similar) counts beside any tool word. A `dashboard` that heads the whole phrase counts on its own, whoever it is for ("web map dashboard", "SaaS dashboard" and "energy usage dashboard for homeowners" get the app shell); read from inside a longer phrase it still needs a tool word ("SaaS dashboard blog posts" and "dashboard cleaning kit" keep their own pattern), and a site or business word followed by a making or selling word such as `building`, `selling`, `designing`, `making`, `creating` or `teaching` before it names the business when the dashboard or a design word after it is plural (so "dashboard templates" and "dashboards UI" count), the word is `selling`, or an article follows the making word ("agency building SaaS dashboards", "agency building SaaS dashboards UI", "agency selling dashboard templates", "Etsy shop selling a Notion dashboard template" and "agency building a SaaS dashboard" keep their own pattern; "charity fundraising dashboards" and "school building energy dashboard" get the app shell). A request for a design system is read from what it is for: when only request words such as `please`, `give me`, `I need`, `create`, `a` or `our` stand before `design system for` (also `design-system` or `design systems`), they and a following `a`, `an`, `the`, `my` or `our` are dropped first, so "give me a design system for a web map dashboard" gets the app shell and keeps its map category. `I` or `we`, optionally followed by `can`, `could` or `will`, then `design systems`, or a making word such as `build` or `create` and then `design systems`, is a tagline, not a request ("we build design systems for SaaS dashboards" and "we can build design systems for SaaS dashboards" keep their own pattern; "we create a design system for our analytics dashboard" gets the app shell). Any other word before it is what the query names ("admin dashboard design system for a SaaS product" gets the app shell; "blog about design systems for dashboards" keeps its own pattern). `board`, `screen`, `center`, `platform`, `hub` and `area` need a tool word right before them ("dispatch board", "ERP platform", not "admin jobs board"), and `app` and `portal` need one right before them or a tool word and a staff word ("IT admin web app", "dispatch app for field technicians", not "game console shop app"); `status`, `control`, `web`, `mobile` and similar may sit in between. For an app or portal, who it is for decides, and how a word is written (its case) is never read. The audience is the phrase after the first `for` that is not a purpose such as "for managing ...", up to a word such as `to`, `that`, `who`, `with`, `using` or another `for`; `and` and `or` split it into groups of people, and each group is read by its last listed person word, so a public word that describes the staff takes nothing away ("dispatch app for customer support staff" and "dispatch app for patient transport drivers" get the app shell); once a group names someone, a word ending in `ing` or `of`, `at`, `in`, `on` or `from` starts what they do or where they are ("operations app for agents handling customer calls" and "dispatch app for technicians at customer homes" get the app shell), except a place word in any part of a hyphenated word ("operations app for staff check-in and guests" and "operations app for staff on-site and visitors" keep their own pattern). A single public word followed by more words of its group describes the role and names no one, unless a people noun such as `members`, `users`, `relatives`, `groups`, `riders`, `carers`, `volunteers` or `households` follows it ("operations portal for family members and care staff" keeps its own pattern), so the `ing` word after it is part of the role ("dispatch app for patient scheduling staff" and "dispatch app for customer-facing engineers" get the app shell), and a group that only describes a role shares the people another group names ("operations app for customer support and billing staff" gets the app shell). When the phrase names no listed person, the word right before `app` or `portal` decides ("Driver App for Dispatch"). A public audience such as `customers`, `clients`, `guests`, `readers`, `fans`, `players`, `kids` or `passengers` makes it a consumer app, also with an `operations`, `dispatch` or `console` right before the app, and any public group wins over a staff group ("loyalty app for Dispatch customers and drivers", "The Dispatch app for readers", "console app for kids" and "booking app for Operations guests and staff" keep their own pattern). An `admin`, `ERP` or `workbench` right before the app names a tool for any audience, as it does before a dashboard ("admin portal for clients" and "ERP portal for suppliers and customers" get the app shell). A staff audience such as `staff`, `drivers`, `managers`, `engineers`, `technicians`, `crew` or `team` counts as the staff word and makes the query's tool words count wherever they sit, also inside a company or publication name ("rota app for drivers on the Dispatch floor", "Fault Log App For Operations Engineers" and "courier app for drivers at Dispatch Records" get the app shell). With neither, tool words inside the `for` phrase name what the app is for and do not count ("courier tracking app for the Dispatch newspaper" keeps its own pattern). A tool word is still needed ("parking app for drivers" keeps its own pattern). A `console` also names a game console: right before an app or portal, past `web`, `mobile` and similar, it counts unless a gaming word such as `game`, `gaming`, `handheld`, `Xbox`, `PlayStation`, `Wii`, `Sega`, `Steam Deck`, `SNES` or `esports` is in the query, or `PSP` or `3DS` right before `console` or `consoles` (they also name payment terms: "PSP routing console app" gets the app shell), or `retro` or `arcade` right before `console`, `game` or `gaming` (they also describe a look: "management console app with retro styling" and "retro management console app" get the app shell), and then only with another tool word or a staff or workplace word such as `ops` ("management console app" and "SRE console app" get the app shell; "game console app" and "game console mobile app" keep their own pattern, as do "Black Ops console app" and "Spec Ops console app" (also written "black-ops" or "BlackOps"), since those game titles count as gaming words and their `ops` is no staff word), and away from the tool noun it counts only with a staff or workplace word and never for an app ("console warranty lookup tool" and "esports team console gaming app" keep their own pattern, "console log viewer tool for developers" gets the app shell). Other words after a tool phrase (a tool noun that counts, or an `operations`, `dispatch` or `console` with a second tool word before it), such as a framework, part, screen or version name, are read as part of the tool ("admin dashboard sidebar", "admin panel Bootstrap", "operations dashboard v2", "admin console navigation"), with three exceptions. A site or business word such as `company`, `blog`, `website` or `marketplace` after the phrase names a site wherever it stands ("admin panel plugin store website"), unless the query ends in records a tool keeps, such as `posts`, `comments`, `subscribers`, `attendees`, `orders`, `invoices` or `tickets` ("admin panel blog posts" and "admin dashboard newsletter campaigns" get the app shell). A site word that can also be what a tool manages, such as `shop`, `store`, `product`, `job`, `service`, `review` or `course`, names a site only as the last word ("admin dashboard theme shop"; "admin panel product catalog" and "admin panel job queue" get the app shell). Plurals count for both lists. A single content or sale piece such as `guide`, `comparison`, `article`, `video`, `sale`, `bundle` or `freelancer` names the query only as its last word ("admin dashboard buying guide"); plural, or followed by other words, it is what a tool manages ("admin panel guides", "admin dashboard sales", "admin panel article editor"). So "store operations dashboard", "admin dashboard UI" and "machine shop dispatch board" get the app shell, while "game console retailer", "Columbus Dispatch news app", "woodworking workbench store" and "ERP consulting firm" keep their own pattern. A query that also asks for a landing, marketing or home page keeps its landing pattern.

Known limits of this reading:

- A bare word with nothing else ("console", "dispatch view", "restaurant operations") does not count, and a bare product such as "woodworking workbench" does.
- A tool word followed only by words that are not tool nouns keeps its own pattern ("admin settings page", "admin user management page").
- After a tool phrase, a content word missing from the list, or a plural one, is read as part of the tool, so the query gets the app shell ("admin dashboard infographic", "admin dashboard tips and tricks").
- A site word that can also be what a tool manages reads as a site when it ends the query ("admin panel products", "admin dashboard jobs" keep their own pattern) and as part of the tool before other words, even when the query is a site ("control panel shop app", "admin dashboard product demo" get the app shell). A site word that names a site wherever it stands also does so when the query ends in records missing from the list ("admin dashboard blog highlights" keeps its own pattern, even for a tool), and a site word that can also be what a tool manages reads as part of the tool before other words even when they name a site ("admin dashboard theme shop checkout" gets the app shell). A site word before listed records reads as what a tool manages even when the query is a portfolio or showcase site ("admin dashboard design studio projects", "admin dashboard showcase images" get the app shell).
- A console app with no gaming word in the query and no public audience gets the app shell even when it is a consumer app ("next gen console app", "console app for streaming", "VR console app", "home console app", "Switch console app" and "Genesis console app", since `switch`, `genesis`, `vita` and `nes` also name network switches, companies and products and are not listed); one with a gaming word loses the app shell without another tool word or a staff or workplace word, even when it is a tool ("game moderation console app" keeps its own pattern); and only the game titles "Black Ops" and "Spec Ops" are listed, so `ops` in another game's name still reads as staff ("Ops game console app", "Rainbow Six ops console app" get the app shell).
- Who an app is for is read only from listed people words. A role on neither list, or an audience that names no one, falls back to a tool word plus a staff or workplace word anywhere in the query ("Rota App for Operations" and "handover app for Operations shift leads" keep their own pattern). Only the word right before `app` stands in for a missing audience, so "Driver Check-In App for Dispatch Logistics" keeps its own pattern. A `for` followed by a word ending in `ing` reads as a purpose, so a place name such as Reading there is skipped. A mixed audience reads as public ("dispatch app for drivers and customers" keeps its own pattern).
- A listed word with two meanings is read by its list: job titles that hold a public word read as public ("dispatch app for meter readers" and "operations app for medical residents" keep their own pattern), and `team` reads as staff, so "fan app for the Dispatch hockey team" gets the app shell. `readers`, `buyers`, `residents`, `visitors` and `team` stay listed because most queries mean the listed meaning.
- A public word that names a department or task with no person word in its group reads as public, so these staff apps keep their own pattern ("dispatch app for customer service", "operations app for customer support", "operations portal for guest relations"); reading them as staff would take the consumer pattern from apps such as "Dispatch app for reader polls". A single public word followed by an `ing` word reads as describing a role, so "dispatch app for a patient contacting nurses" gets the app shell.
- Once a group stops at an `ing` word or a place word, the rest of the phrase is not read, so a public group after it does not win ("dispatch app for drivers in Leeds and their passengers" gets the app shell).
- A staff audience makes tool words count even inside a company or publication name, so a consumer app for a job group that names one gets the app shell ("news app for drivers reading the Dispatch Herald", "courier app for the Dispatch newspaper"). With no audience, a tool word in a name still counts beside a staff or workplace word ("courier game app based on the Dispatch novel" gets the app shell), and a name right before the app is never checked ("Columbus Dispatch app" gets the app shell).
- A single content or sale piece a tool shows, as the last word, keeps the ordinary page ("ERP dashboard balance sheet", "admin panel flash sale").
- `of` ends the phrase, so "workbench of the month blog" and "best admin templates of 2026" get the app shell. `PSP` or `3DS` away from `console` is no gaming word, so "PSP emulator console app" and "PSP Go console app" get the app shell.
- A query with no tool word at all keeps its own pattern ("warehouse management system").
- A `dashboard` heading the query counts even when it names a car part or a product for sale, as design words such as `kit` and `templates` are dropped first ("car dashboard", "dashboard UI kit" and "dashboard templates" get the app shell), and `of` ends the phrase there too ("dashboard of the month blog" and "best dashboards of 2026" get the app shell). A dashboard query that holds `marketing` keeps its landing pattern ("marketing analytics dashboard for agencies").
- A business making or selling dashboards is read only with a listed making or selling word right after a listed site or business word: other wordings get the app shell ("agency builds SaaS dashboards", "agency producing SaaS dashboards", "freelance developer building SaaS dashboards"), and so does a tool word before the dashboard ("agency building admin dashboards") or a single dashboard with no article ("agency building SaaS dashboard"); a plural compound reads as a business, also with a plural design word after it ("brand building dashboards", "school building energy dashboards" and "school building dashboard templates" keep their own pattern). A listed site or business word before `selling` names the business even when the words name a kind of selling ("multi-channel selling dashboard" and "partner selling performance dashboard" keep their own pattern). A tagline with a single "design system" reads as a request ("we build a design system for SaaS dashboards" gets the app shell). A request lead-in with an unlisted word keeps the whole query ("hey, give me a design system for a web map dashboard" keeps its landing pattern).

See [third-party notes](LICENSE-THIRD-PARTY-NOTES.md) for attribution.
