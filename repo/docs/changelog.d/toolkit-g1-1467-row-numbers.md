### Fixed

- **Row numbers stay on their rows when a write puts another edit back:** a row command or sweep that puts back an edit it replaced now keeps the numbers the page already gave, a reworded row's included, so a row added while a page gets its first numbers is not numbered anew.
- **A row number taken off for a moment is not given again:** a row command reads the page's edit list for the highest number given, so two commands around a sweep no longer get the same number, and a row a command puts back keeps its own.
- **The sweep's put-back keeps a later edit:** an edit made between the sweep's write and its put-back, or during the put-back, stays on the page instead of being written over, and only what the sweep's write took off goes back.
- **Row commands work under an underlined DONE WHEN heading:** a heading written as words over a line of dashes or equals signs takes row commands and first numbers like a `#` heading.
- **A row command's error names the right row:** the "both are on it now" error and the newer-wording error name only a row that reads like the command's own, never another command's row that took the same number.
- **`shape` refuses moved row numbers:** a reshaped page that moves a row's `**n.**` number onto another row is refused, naming the numbers that moved.
- **`ack --next` says its length limit:** the help line and the refusal for a missing step say the step holds at most 200 characters.
