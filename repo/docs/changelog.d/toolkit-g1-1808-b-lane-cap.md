### Changed

- **Live lanes are 1 to 9, 9 by default:** the controller settings no longer take a no-cap value. A computer with no settings file, or with no number the owner said, gets 9 working gate chats at once instead of no cap. `toolkit-controller-settings.cjs set --live-lanes` and the governance table's Live lanes row take only 1 to 9, and the table no longer offers "no cap".
- **Out-of-range settings are rewritten:** a saved number below 1 or above 9, or the old no-cap word, reads as 1 or 9 at once. `show` says it was saved outside 1 to 9, and the next controller takeover rewrites it and says so in its done line.
- **Memory tidy:** a note that says lanes are uncapped is now listed as naming a different lane count, since no such setting exists any more.
