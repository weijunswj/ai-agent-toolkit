### Fixed

- The Projects run checker labels each missed fire on its own: only the fire the trigger last fired reads "fired, no stamp"; a later one reads "not fired" and an older one "no stamp", since the trigger keeps only its newest fire time.
- In a time zone with daylight saving, the run checker expects one run in the hour the clocks go back over, and none in the hour they skip.
- The controller check counts owner waits apart from findings, counts an unanswered finding once, and reads a clear attention line that says where it was stored as clear.
- The reconciler skill names the request cost of `attention` where GitHub refuses GraphQL.
