### Fixed

- Taking over a chain of reclaim records left by ended runs now re-reads every record it walked before going ahead, not only the last one. A record of the chain that reached the 24 hour cleanup age during the walk could be made again by a live run, and both runs then went ahead with the lock recovery marker.
