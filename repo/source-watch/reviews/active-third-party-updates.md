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

### repo/source-watch/provenance/ui-ux-pro-max

- Source repo: `nextlevelbuilder/ui-ux-pro-max-skill`
- Source ref: `main`
- Adopted commit: `968fb3156775cd86f2b2be8652fa25971b9ecacd`
- Reviewed-through commit: `968fb3156775cd86f2b2be8652fa25971b9ecacd`
- Latest observed commit: `81926e821c58e2fd2072db285ff21ae68c19d01f`
- Why a new review is required: The latest observed upstream commit differs from the human-reviewed-through commit.
- Prior disposition: `NO_ACTION`
- Tracker at last review (history; find the current owner at triage): `#473`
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
- `adapted` `src/ui-ux-pro-max/scripts/core.py` -> `skills/frontend-art-direction/tools/design-system-generator/scripts/core.py` @ 1b3f1b019a24431ff1222f4d82ef362d6415078d - Adapted for toolkit local-only safety boundaries and AI-facing tool data layout. Reviewed through 968fb31: exact hex colour lookup (upstream #598) and hex routing in detect_domain (upstream since a38d04c) ported; Arabic synonym normalisation (#586) and its speed-up (#593) not ported, since the adaptation keeps no synonym layer; PySide6 / Qt stack tables (#600) not ported, since desktop stacks are excluded.
- `adapted` `src/ui-ux-pro-max/scripts/design_system.py` -> `skills/frontend-art-direction/tools/design-system-generator/scripts/design_system.py` @ f9ab78836ec65a0aa11d26777f17d26ff8bdf759 - Adapted for toolkit local-only safety boundaries and AI-facing tool data layout. Reviewed through 968fb31, not ported: HTML preview and preview locale (#576, #588), design-token export (#577) and colour-mode resolver fixes (#608, #617), since the adaptation has no preview, token export or colour-mode resolver.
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
- `excluded` `src/ui-ux-pro-max/scripts/preview.py` -> `(excluded)` - Not adopted: the HTML preview is not ported (reviewed through 968fb31). Adopt it in a reviewed pull request if the Toolkit needs it.

## Advisory Actions Requiring Review

No actionable advisory targets require review.
