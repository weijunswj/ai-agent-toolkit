### Fixed

- **The rehearsal map checker's name compare is bounded for the whole map:** every name compare in one map shares a limit of 5,000,000 steps, and each name is compared with the live names once. A map past it, such as 200 resources with long many-part naming rules, now fails `MAP_INVALID` (exit 2) in about half a second instead of running for about 80 seconds; the names it could not compare count as live, so none of them passes as a rehearsal bucket. An ordinary map of 300 resources uses about a tenth of the limit.
