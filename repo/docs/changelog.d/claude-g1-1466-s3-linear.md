### Fixed

- **Gate route check reads session context in linear time:** the session-context remover in `toolkit-gate-route.cjs` is now an index scan, so an opening message with many session-context tags that never close parses at once (it took 14 to 34 seconds on about 1.4 to 2.4 MB of such tags) and gives the same text as before.
- **A spawn relay inside the session context is not the opening's relay:** a literal spawn relay written in project instructions or a shared file no longer decides the gate when the host's own relay follows the session context the message opens with; that relay's note alone decides. Only those leading context blocks count, so a context tag later in the message never hides the host's relay. A message whose only spawn relays are inside the context reads as before.
