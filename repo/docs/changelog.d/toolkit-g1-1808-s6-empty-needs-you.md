### Fixed

- **An empty "Needs you" heading stops the controller's turn once:** the turn-end owed check now reads the controller's reply, and one that prints a **Needs you:** heading with no numbered item under it (over a ".", alone, or with a word such as "none") stops the turn once with a note: with no owner step the reply is a bare ".", with no heading. A real Needs-you list, a bare "." and an answer to the owner pass, and a chat that is not the controller is never stopped for it. Before, only a "." after other text was caught, and the heading alone or with "none" passed silently.
