### Fixed

- Reading the Codex config on a busy computer: Toolkit no longer reports Python as missing when Python takes more than 10 seconds to start. The whole Python lookup now shares one 30 second limit (no longer than the old worst case of three 10 second tries), and a Python that runs out of time ends the lookup instead of starting another one.
