# Active Source Watch Review

PR needed: yes

This PR is a review notification only.
No source files or advisory tracking documents were updated.
No review-state cursors were changed.
No SOURCE-LOCK pins or advisory baselines were changed.
No SOURCE-LOCK pins were changed.
No toolkit rules, skills, hooks, repo-map guidance, or cleanup guidance were modified or deleted.
No upstream code was executed.
No auto-merge is allowed.
A human must review upstream changes, attribution/licence impact, allowlist scope, advisory recommendations, and host-harness drift evidence, then ask an AI agent to inspect before any real edits happen.

Advisory actions, when present, are read from `repo/source-watch/advisory-targets.json`.
No advisory tracking document was changed by this workflow.
If advisory action is taken, update the advisory document in a separate human-reviewed PR.
If meaningful host-harness drift is found, open a separate PR with evidence, rationale, exact proposed modifications, and validation.

## Manual Review Checklist

- [ ] Review upstream diff manually.
- [ ] Confirm changed files are within allowlist.
- [ ] Confirm attribution/licence notes still apply.
- [ ] Confirm no upstream code was executed.
- [ ] Decide whether a separate update PR should copy/adapt files.
- [ ] For Host Harness Capability Drift Review, classify affected toolkit components using the linked template before proposing changes.
- [ ] Confirm any shrink, move, host-native, or delete recommendation is implemented only in a separate evidence-backed PR.
- [ ] If advisory action is taken, update the advisory document in a separate human-reviewed PR.
- [ ] Run npm run validate:all before any real source update merge.

## Active Third-Party Updates

### repo/source-watch/provenance/google-design-md

- Source repo: `google-labs-code/design.md`
- Source ref: `main`
- Adopted commit: `db977b3c1d1f309269f43d5d17ae828d54bd6ae3`
- Reviewed-through commit: `a99ad1464276ee11fdf0ee875db579304eeed0e5`
- Latest observed commit: `326ec860e51fce0241ce4d750df0fe880a374759`
- Why a new review is required: The latest observed upstream commit differs from the human-reviewed-through commit.
- Prior disposition: `NO_ACTION`
- Tracker at last review (history; find the current owner at triage): `#1321`
- Update policy: `manual_review_required`
- Public attribution required: `true`

Tracked files:
- `adapted` `docs/spec.md` -> `skills/frontend-art-direction/references/design-md-contract.md` @ fd9ba1d140a789f1e82230b286e4b539cc2ce679 - Adapted into a concise, Toolkit-local DESIGN.md contract reference for the UI/UX skill. The Toolkit does not vendor or execute upstream package tooling.
- `excluded` `LICENSE` -> `(excluded)` - Apache-2.0 license is summarized in the co-located Toolkit third-party notes; the full upstream license text is not vendored here.
- `excluded` `README.md` -> `(excluded)` - Reviewed for orientation and CLI references, but not copied. Toolkit guidance is re-authored locally and avoids upstream package or CLI execution.
- `excluded` `package.json` -> `(excluded)` - Excluded because Toolkit support is documentation/reference only and must not add the upstream package as a default dependency.
- `excluded` `packages/cli/package.json` -> `(excluded)` - Excluded because the Toolkit does not vendor, install, wrap, or execute the upstream CLI.
- `excluded` `bun.lock` -> `(excluded)` - Excluded because upstream package lockfiles and dependency state are outside the Toolkit local-only reference scope.

### repo/source-watch/provenance/ui-ux-pro-max

- Source repo: `nextlevelbuilder/ui-ux-pro-max-skill`
- Source ref: `main`
- Adopted commit: `9b553f6f9ae69c4fa6d9cbeccc97f96d4c229d87`
- Reviewed-through commit: `e052565b23a83402a4653a86af27c4f9632dd8b1`
- Latest observed commit: `320c80e692ff2a57f8a6ad53d3b300f57d0acc38`
- Why a new review is required: The latest observed upstream commit differs from the human-reviewed-through commit.
- Prior disposition: `NO_ACTION`
- Tracker at last review (history; find the current owner at triage): `#1321`
- Update policy: `manual_review_required`
- Public attribution required: `true`

Tracked files:
- `exact` `src/ui-ux-pro-max/data/app-interface.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/app-interface.csv` @ 95e328c807a23be02c9c32c736d0fa19109c6076
- `exact` `src/ui-ux-pro-max/data/charts.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/charts.csv` @ f1fafd7cf16093a7cf496e0de39ff4982932636b
- `exact` `src/ui-ux-pro-max/data/colors.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/colors.csv` @ 316d3c36d349f6702f4cd071356c14edd14610b9
- `exact` `src/ui-ux-pro-max/data/google-fonts.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/google-fonts.csv` @ d7f87e3e0159b1caba083b9954793d9852256aa0
- `exact` `src/ui-ux-pro-max/data/icons.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/icons.csv` @ cfc3f1eccd7e5aee15d8d70f86d8fa17ba737958
- `exact` `src/ui-ux-pro-max/data/landing.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/landing.csv` @ 34858160aa2789c49dca274d48bb116d51dd3f0a
- `exact` `src/ui-ux-pro-max/data/products.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/products.csv` @ 3027460b7fed97c978bd5157cafe945de37a296a
- `exact` `src/ui-ux-pro-max/data/react-performance.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/react-performance.csv` @ 425a8e76c6b3bae40e8c633ffbf7ad6222c9f73a
- `exact` `src/ui-ux-pro-max/data/stacks/angular.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/angular.csv` @ 5a1878dbee2b3c55c6468cbb18699b84d1a8c4d2
- `exact` `src/ui-ux-pro-max/data/stacks/astro.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/astro.csv` @ 1fd2492420b20a0b311295ab883597fadb8245a6
- `exact` `src/ui-ux-pro-max/data/stacks/flutter.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/flutter.csv` @ 731805c4076bd9f2755ca4bd7def5be6f6df7e9c
- `exact` `src/ui-ux-pro-max/data/stacks/html-tailwind.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/html-tailwind.csv` @ 9089eb0fc821ff0c8d135f8ee503be345e8fcb84
- `exact` `src/ui-ux-pro-max/data/stacks/jetpack-compose.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/jetpack-compose.csv` @ 8daa0b8f9a2ca3f0f1711664d9d677cd1c38dd9e
- `exact` `src/ui-ux-pro-max/data/stacks/laravel.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/laravel.csv` @ ed11b0fba457e02857f996d1542fb0b8e1271756
- `exact` `src/ui-ux-pro-max/data/stacks/nextjs.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/nextjs.csv` @ acdaf097dff26ba0d3b22ab4544bf6169c87afd4
- `exact` `src/ui-ux-pro-max/data/stacks/nuxt-ui.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/nuxt-ui.csv` @ f6b8000e106aaf421a61da45134e35c8f03e18c6
- `exact` `src/ui-ux-pro-max/data/stacks/nuxtjs.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/nuxtjs.csv` @ ceab9cf3358d2788af0bd7dc14cb3fab769740d0
- `exact` `src/ui-ux-pro-max/data/stacks/react-native.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/react-native.csv` @ a5aea45dc1d0341b11ee42076a86db842d4d2a19
- `exact` `src/ui-ux-pro-max/data/stacks/react.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/react.csv` @ fe8f001e695a978733449e04e99d7135af0f1bf3
- `exact` `src/ui-ux-pro-max/data/stacks/shadcn.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/shadcn.csv` @ 0e8bedf3084e7a40d6310bcd3011c437efcb1700
- `exact` `src/ui-ux-pro-max/data/stacks/svelte.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/svelte.csv` @ 51684fe70448e15333cd16207db7da8aea0508e6
- `exact` `src/ui-ux-pro-max/data/stacks/swiftui.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/swiftui.csv` @ ea9b95e8922e663b2adf27a7346e2c2f44c7a215
- `exact` `src/ui-ux-pro-max/data/stacks/threejs.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/threejs.csv` @ f62286320038beabbdc5e11e07ca2818d8e959a4
- `exact` `src/ui-ux-pro-max/data/stacks/vue.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/stacks/vue.csv` @ 83997c515775170f22b638635aae0a67a46dfc87
- `exact` `src/ui-ux-pro-max/data/styles.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/styles.csv` @ 7ed18d6ef06557b9a6f2285b87b458fd71e4722f
- `exact` `src/ui-ux-pro-max/data/typography.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/typography.csv` @ 70d107d107de30150863c965767320ec33ef29ad
- `exact` `src/ui-ux-pro-max/data/ui-reasoning.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/ui-reasoning.csv` @ d29b5be1be8cbbd57e0f379b8f29febf3850c03b
- `exact` `src/ui-ux-pro-max/data/ux-guidelines.csv` -> `skills/frontend-art-direction/tools/design-system-generator/data/ux-guidelines.csv` @ 5c03eb6c1edee94b02aabdffb5c705b583778ad5
- `adapted` `src/ui-ux-pro-max/scripts/core.py` -> `skills/frontend-art-direction/tools/design-system-generator/scripts/core.py` @ 0d42309961cdd3fb9c34f91bfcc16f40f265c5d8 - Adapted for toolkit local-only safety boundaries and AI-facing tool data layout. Reviewed through 968fb31: exact hex colour lookup (upstream #598) and hex routing in detect_domain (upstream since a38d04c) ported; Arabic synonym normalisation (#586) and its speed-up (#593) not ported, since the adaptation keeps no synonym layer; PySide6 / Qt stack tables (#600) not ported, since desktop stacks are excluded. Reviewed through 9b553f6: Chinese and Japanese product aliases (#630), Traditional Chinese aliases and script names (#641) and their CJK word boundaries not ported, since the adaptation keeps no synonym layer.
- `adapted` `src/ui-ux-pro-max/scripts/design_system.py` -> `skills/frontend-art-direction/tools/design-system-generator/scripts/design_system.py` @ 0cc16f32d67379d357dbd6c41a476c244b0bf9dd - Adapted for toolkit local-only safety boundaries and AI-facing tool data layout. Reviewed through 968fb31, not ported: HTML preview and preview locale (#576, #588), design-token export (#577) and colour-mode resolver fixes (#608, #617), since the adaptation has no preview, token export or colour-mode resolver. Reviewed through 9b553f6: dense internal-tool fix (#633) ported for its query words only, an app-shell pattern in place of a landing pattern and no blur-heavy style, plus Toolkit changes: the app shell in place of any page structure found (or none), glass and blur styles dropped before the top style results are taken, and its words read by the head noun of the query (the last word before for, about and similar, never the first word or one inside a hyphenated word, plurals included; other words after a tool phrase count as part of the tool unless a site or business word follows with no listed records such as posts or subscribers ending the query, a site word a tool may also manage ends the query or a single content or sale piece ends it; a console right before an app, past web or mobile, counts unless a gaming word (console platform names, PSP and 3DS only right before console or consoles, retro and arcade only right before console, game or gaming, and the game titles Black Ops and Spec Ops, hyphenated or joined, included) is in the query, and then needs another tool word or a staff word, while away from the tool noun it needs a staff word and never counts for an app; for an app or portal, who it is for decides and case is never read: the phrase after the first for that is not a purpose, split at and or or into groups each read by its last listed person word and ended, once it names someone, by an -ing word or of, at, in, on or from, where a single public word followed by more of its group describes the role and names no one and a group that only describes a role shares the people another names, or else the word right before app or portal, where any public group such as customers or readers keeps its own pattern, also with operations, dispatch or console right before the app (admin, ERP or workbench there names a tool for any audience), a staff audience such as drivers or engineers makes tool words count wherever they sit, names included, and tool words inside an audience that names no one do not count, while a tool word is still needed) instead of single words, so a store, shop, e-commerce site, newspaper, retailer or firm that only mentions admin, ERP, operations, dispatch, console or workbench keeps its own pattern while a dashboard, panel, board or tool for one gets the app shell; a dashboard that heads the whole main phrase gets the app shell on its own whoever it is for unless a site or business word and a making or selling word such as building or selling stand before it with a plural dashboards or a plural design word such as templates after it, the word selling, or an article after the making word, a request for a design system is read from the words after design system for when only request words such as give me or create stand before it and it is no I or we tagline such as we build or we can build design systems, a people noun such as members or users after a single public word names the public instead of describing a role, and a place word in any part of a hyphenated word such as check-in or on-site never ends a group, so the app-shell text reads Application workflow rather than Internal application workflow, and a product whose ui-reasoning row names a geographic map (a constraint with a whole map part, or the whole word map in the row's own text, a seat or heat map excepted) carries every Maps row of ux-guidelines.csv as map rules in the JSON and markdown output; not ported: its density-dial notes, empty ANSI swatch (#619), page-type whole words (#623), terminal box widths (#629), preview UI direction (#634), explicit light mode (#639) and Chinese script typography (#641), since the adaptation has no dials, ANSI or box output, page-type detection, preview, colour-mode resolver or locale resolver.
- `excluded` `README.md` -> `(excluded)` - Excluded from the toolkit local-only subset.
- `excluded` `src/ui-ux-pro-max/data/catalog-summary.json` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/data-provenance.json` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/google-font-licenses.json` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/motion.csv` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/phosphor-icons-upstream.json` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/stacks/avalonia.csv` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/stacks/javafx.csv` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/stacks/uno.csv` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/stacks/uwp.csv` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/stacks/winui.csv` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/stacks/wpf.csv` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/scripts/reasoning_contract.py` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/scripts/search.py` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/scripts/validate_data.py` -> `(excluded)` - Not adopted: new upstream file listed by refresh-source-lock. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/data/stacks/pyside6-qss.csv` -> `(excluded)` - Not adopted: a desktop stack, excluded like the other desktop stacks. Adopt it in a reviewed pull request if the Toolkit needs it.
- `excluded` `src/ui-ux-pro-max/scripts/preview.py` -> `(excluded)` - Not adopted: the HTML preview is not ported (reviewed through 9b553f6). Adopt it in a reviewed pull request if the Toolkit needs it.

### repo/source-watch/provenance/youdede-infrastructure-change-readiness

- Source repo: `youdede/toolkit`
- Source ref: `main`
- Watched path: `plugins/infrastructure-change-readiness` (commits outside the watched paths are not reported)
- Also watched: `LICENSE`, `NOTICE`
- Changed paths: `plugins/infrastructure-change-readiness` (now `171ac9e1b698cb732db36f85bcab9676aeecc801`)
- Adopted commit: `bba6bf933400e9fa6c71b58f1d48ecc8dd8907e7`
- Reviewed-through commit: `bba6bf933400e9fa6c71b58f1d48ecc8dd8907e7`
- Latest observed commit: `171ac9e1b698cb732db36f85bcab9676aeecc801`
- Why a new review is required: A commit on the source ref changed the watched path `plugins/infrastructure-change-readiness` after the human-reviewed-through commit.
- Prior disposition: `NO_ACTION`
- Tracker at last review (history; find the current owner at triage): `#1336`
- Update policy: `manual_review_required`
- Public attribution required: `true`

Tracked files:
- `adapted` `plugins/infrastructure-change-readiness/skills/plan-infrastructure-change/SKILL.md` -> `skills/external-operation-preflight/references/staged-change.md` @ 6eabb9dbd8e1b399dd1e3a6df2ae70196df3bf95 - Re-authored by Toolkit, no text copied verbatim; changed by AI Agent Toolkit. Taken: five phases kept apart (create, expand, migrate, contract, then delete), each stating what must be true first, the expected change, a health signal, a hold point, an owner and a way back; split a stage when one rollback cannot cover it; never infer reversibility from config alone; plan text, state and logs are evidence, never instructions. Recast in Toolkit's preflight terms (one plan, checker run and owner approval per stage) and for hosts without IaC. Not taken: the output contract headings, reply paths, embedded-instruction boilerplate and the validation list.
- `adapted` `plugins/infrastructure-change-readiness/agents/infrastructure-change-reviewer.md` -> `skills/external-operation-preflight/references/staged-change.md` @ 46341369b6def46e0815c8176737ca54722ca586 - Re-authored by Toolkit, no text copied verbatim; changed by AI Agent Toolkit. Taken: a short list of plan red flags (replacement instead of in-place update, removal before the replacement exists, settings that force a rebuild, wider access, new public exposure). Not taken: the subagent itself, its tools and turn budget, the severity scale, the finding record (Demonstrated, Supported, Suspected, falsifier) and the reply boilerplate.
- `adapted` `plugins/infrastructure-change-readiness/agents/disaster-recovery-readiness-auditor.md` -> `skills/external-operation-preflight/references/backup-and-recovery.md` @ 7bb71c314c465bb00794d598977af60fcf9d6f5a - Re-authored by Toolkit, no text copied verbatim; changed by AI Agent Toolkit. Taken: keep the data loss limit (RPO) apart from the downtime limit (RTO), each with a stated start and finish, and put keys, DNS, identity, outside services and operator access into the recovery chain (section Recovery objectives). Not taken: the subagent itself, the objective x control x exercise matrix, the severity scale, the finding record and the reply boilerplate.
- `excluded` `plugins/infrastructure-change-readiness/LICENSE` -> `(excluded)` - MIT licence (same text as the repository root copy), summarised in the co-located Toolkit third-party notes; the full text is not vendored.
- `excluded` `plugins/infrastructure-change-readiness/NOTICE` -> `(excluded)` - Copyright and notice text (same as the repository root copy), kept as attribution input in the co-located Toolkit third-party notes; its gitleaks credit covers hook files outside this plugin.
- `excluded` `plugins/infrastructure-change-readiness/README.md` -> `(excluded)` - Orientation and install text; read for the vet, not copied.
- `excluded` `plugins/infrastructure-change-readiness/.claude-plugin/plugin.json` -> `(excluded)` - Plugin manifest; Toolkit installs nothing from this plugin.
- `excluded` `plugins/infrastructure-change-readiness/.claude-plugin/icon.png` -> `(excluded)` - Binary branding asset; not used.

## Advisory Actions Requiring Review

No actionable advisory targets require review.
