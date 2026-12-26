### Added

- **A limit on how much code one pull request adds:** the codebase census now holds the total as well as each file. A pull request that adds more than 300 code lines, tests left out, fails and names the files that grew most, unless its description gives a reason under WHAT (`Over the size limit`) and its reviewer confirms it in the verdict. Code taken out earns room. The number comes from the 507 pull requests that landed between 26 November and 26 December 2026: 412 fit, and the other 95 brought 61 per cent of the growth.
- **A pull request says what it is built on:** its `Built on` bullet names the shared part, and why that part could not hold each new file, class and reminder kind. The description check asks for it before the pull request is opened, CI asks again, and a passing verdict confirms it.
- **What the limit leaves alone:** a pull request opened before it landed, or within a week of that for work already begun, is only told. A merge train answers for its members' lines once, on their own pull requests, and for nothing but what it adds beside them. Version bumps, shard timings and the other automatic updates add no code, so they need no reason.
- **Your own numbers:** the limit, what it leaves out and the kinds of new part it asks about sit in `repo/contracts/census-ratchets.json`, and loosening any of them needs a decision.

### Changed

- **"OOP by default" is now "OOP x DRY by default":** find the shared part first and build on it, plug into it and never inherit from it, make no second copy of code or of a value, and share what is the same rule, not what only looks alike. The always-on rules are no longer than before. The OOP design playbook holds the detail with a worked example, and its planning, building and review checks ask for the shared part.
