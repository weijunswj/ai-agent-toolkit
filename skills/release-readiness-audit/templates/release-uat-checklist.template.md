# Release UAT checklist: <app name>

The one living list of what must work before a release of this app goes live. Copy this file to `docs/release-uat-checklist.md` (the path a live deploy plan's `agent_uat.checklist` names) and keep it there. Before every live deploy it is walked on a test app at the release revision, in the order [release UAT](../../external-operation-preflight/references/release-uat.md) gives: automated end-to-end tests, then agent UAT, then owner UAT.

## Line kinds

- `e2e`: an automated end-to-end test covers it, and the line names that test. Generate these lines from the test suite where you can; this list is never a hand-kept copy of the tests.
- `agent-eye`: the agent judges it on the test app, where a test cannot: layout at each screen width, flows that feel broken, AI output that varies, messages and empty, loading and error states.
- `human-eye`: only the owner can judge it. These lines, plus any line the agent could not run, are what the owner gets with the test app's link.

## Keeping it current

- A PR that adds or changes a visible feature updates this list in the same PR, and its review checks that it did.
- Every UAT bug adds a line here and a red-first test (an end-to-end case where one can be written), so the same bug cannot come back unseen.
- A line goes only with the feature it checks.
- Results go in the release's evidence, not here: the revision, each line's pass, fail or not run, and who ran it.

## Lines

One line per check. **Role** is who uses the feature (visitor, member, admin). **Screen width** lists each width to check, or `n/a` with no screen. **Expected result** is what passing looks like, specific enough that two people would agree.

| ID | Kind | Feature | Role | Screen width | Steps | Expected result |
|---|---|---|---|---|---|---|
| U1 | `e2e` | Sign in | Member | 390 px, 1280 px | Test `<sign-in test name>` | The test passes on the test app at the release revision |
| U2 | `agent-eye` | Dashboard layout | Member | 390 px, 768 px, 1280 px | Sign in and open the dashboard at each width | Nothing overlaps or is cut off; every control can be reached |
| U3 | `agent-eye` | Empty state | Member | 390 px | Open a new account with no data | A short message says what to do first; no error or blank page |
| U4 | `human-eye` | First impression | Visitor | 1280 px | Open the home page | The owner can say what the app is for and where to start within a few seconds, and nothing looks broken |
