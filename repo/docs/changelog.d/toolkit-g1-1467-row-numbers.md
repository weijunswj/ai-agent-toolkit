### Fixed

- **Row numbers stay on their rows when a write puts another edit back:** a row command or sweep settles a page's numbers by its edit list, so the row that held a number first keeps it, and a reworded row keeps its own.
- **A row number taken off for a moment is not given again:** a new row never takes a number the page's edit list shows on another row, and a row a command puts back has its own number again unless another row holds it by then.
- **The sweep's put-back keeps finished changes:** it takes back only what its own write changed and puts on again every edit it replaced. When one of those was made from a page that may be older than another edit, it keeps the reading that takes the fewest rows off, says it is not certain and names the rows it kept. An untick or a removed row that only newer pages can explain stays off, also when a row command writes over a drawing made from an older page.
- **Row commands work under an underlined DONE WHEN heading:** a heading written as words over a line of dashes or equals signs takes row commands and first numbers like a `#` heading.
- **A row command's error names the right row:** the "both are on it now" error and the newer-wording error name only a row that reads like the command's own, never another command's row that took the same number.
- **`shape` refuses moved row numbers:** a reshaped page that moves a row's `**n.**` number onto another row is refused, naming the numbers that moved.
- **`ack --next` says its length limit:** the help line and the refusal for a missing step say the step holds at most 200 characters.
