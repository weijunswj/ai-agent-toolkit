### Fixed

- The programme sweep gate passes over a sweep that skipped only because the governance App was not set up, once the App is set up (the gate reads the App's variable), so a new repository's first real sweep starts as soon as there is activity after the App is added, instead of waiting an hour. A skip that lasts (the App still missing, or any other skip reason) still holds activity back for an hour, so a repository waiting for its App never starts a run per event. Skipped runs still count toward the owner's skip streak.
