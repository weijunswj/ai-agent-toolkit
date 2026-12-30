### Fixed

- **Task pages after a cut-off row command:** when the same command runs again, it puts back what the first write of the cut-off run wrote over. Any other line that the page's edit list shows as perhaps lost with that write is not written: the command says that it is not certain, and names the line in full with the time of the edits it came and went with. That includes a line that another cut-off command, a drawing or an older page saved by hand took along. Two rare cases still pass in silence: a numbered page where somebody has added a row without a number, and two older pages saved within a second where the same change had been made and undone before.
- **What to do with a named line:** the command says to add it again, or to take it off again. Where the line is on the page in another state, such as ticked or reworded, it shows that one too and says to keep one of the two.
- **What somebody took off stays off:** a row command that is run again never puts back a line that a page has held since that command's change came in.
- **A note taken out stays out:** a note that stood in two sections and was taken out of one no longer comes back there after a cut-off run.
- **The first drawing of a page:** a row added by hand while a page gets its first drawn blocks stays in its section, and the command ends in DONE.
- **Lines beside a block that is new, moved or there twice:** such a line is kept in its place, or the command says that it is not certain.
- **Holder orders:** a refused write shows its whole reason to whoever ran the order.
