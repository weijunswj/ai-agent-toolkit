### Fixed

- **A board edit that lands just before a controller command's own edit is kept:** GitHub has no compare-and-swap on an issue edit, so a pass edit landing between the command's page read and its edit was dropped and the command still said it drew the page. The command now reads the page's two newest edits with its read-back, in the same request; when the edit under its own is not the page it read, it draws the page once more from that writer's text, or marks it for the next pass.
- **A page read GitHub refuses under a rate limit stops the drawing:** a 429, a 403 that asks to retry later or shows the limit spent, or a GraphQL error that names the limit, on the command's page read or read-back, now sends no more page reads or edits and marks both pages for the next pass. Before, it read each page again over REST and still sent both edits into the limit. A 403 for want of permission still reads over REST.
- **A busy controller no longer keeps the programme page from being drawn:** a pass catches up on newer stored documents up to three times in its write step, so controller writes landing in both short windows of a pass no longer leave the programme page skipped until a quiet pass. A page that keeps moving under every drawing is still skipped, never drawn over.

### Changed

- **The board painter's GitHub limits are written down:** GitHub's docs allow about 80 content-generating requests a minute and 500 an hour, web actions included, without saying which requests count. The painter takes every issue edit and store write as one, so a very busy hour can reach the limit; the pages then wait for the next pass, and a refused store write stops only its own command.
