### Changed

- The programme reconciler can now work out a DONE WHEN row's state from GitHub facts alone: the pull requests whose `Rows:` lines claim it, their newest trusted G2 verdict (a PASS, or a body-only FAIL, whose own `Rows:` line agrees), reverts and `(undo)` claims, and record comments (done, dropped, moved; an owner test row only by an owner record). The sweep uses it to tick rows in the next release.
