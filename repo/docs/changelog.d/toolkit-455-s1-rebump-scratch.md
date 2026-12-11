### Fixed

- **Re-bump removes its scratch clones:** `toolkit-rebump-prs.cjs --apply` now removes the clone it makes under the checkout's `.tmp` folder once a pull request is re-bumped, unchanged or skipped, retrying a file Windows still holds. A held pull request keeps its clone for inspection and names it, as before. A clone that still cannot be removed is named in a `scratch_left` field and the result stands.
