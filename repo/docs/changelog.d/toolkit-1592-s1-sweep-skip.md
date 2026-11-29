### Fixed

- The programme sweep gate no longer treats a skipped sweep (no governance App yet, governance off, public state) as the last sweep, so a new repository's first real sweep starts as soon as there is activity after the App is added, instead of waiting an hour. Skipped runs still count toward the owner's skip streak.
