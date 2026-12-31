### Added

- **CI compares a pull request's shell checks with `main`'s.** The new `compare-checks` job of Validate asks both sides the same commands and is red when one that `main` stops passes in the pull request, or when it could not compare. It starts only where the pull request changes a file those checks load, start or read, or what asks them. A merge train is compared too: what it lost is red, and other differences are only named, as its members answer for them. Where nothing is lost but the two sides were not asked quite the same, the description owes one line for each difference under `## Compare with main`. A changed file that reads how a command is spelled owes a new case, or a line with the reason why none is needed, and a case of `main`'s that is taken out owes one too.

### Fixed

- **New cases no longer thin out what `toolkit-compare-main.cjs` searches.** `main`'s own cases are joined as if no case were new, and the new ones get a share of their own beside them. A table's number now counts the joined commands alone.
- **The compare command notices more ways in which the two sides differ:** a test file that only the pull request has, and a change of the script that lays out `main`'s copy. An issue closed by its state through GraphQL is now asked too.
- **A line under `## Pack changes` that the page does not show as text no longer counts.** One in an HTML comment or a code block answered for a changed row or file though nobody could read it there as an answer; the checks now say so.
