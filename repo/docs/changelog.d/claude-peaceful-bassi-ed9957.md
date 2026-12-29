### Fixed

- **Task pages after a cut-off row command:** when the same command runs again, it puts back what the first write of the cut-off run wrote over. Whatever else that run may have lost is not written: the command says that it is not certain, names each line in full with the time of the edits it came and went with, and says what to do. That also holds for a line somebody took off and that run put back.
- **What somebody took off stays off:** a row command that is run again never puts back a line that a page has held since that command's change came in.
- **A note taken out stays out:** a note that stood in two sections and was taken out of one no longer comes back there after a cut-off run.
- **The first drawing of a page:** a row added by hand while a page gets its first drawn blocks stays in its section, and the command ends in DONE.
- **Lines beside a block that is new, moved or there twice:** such a line is kept in its place, or the command says that it is not certain.
- **Holder orders:** a refused write shows its whole reason to whoever ran the order.
