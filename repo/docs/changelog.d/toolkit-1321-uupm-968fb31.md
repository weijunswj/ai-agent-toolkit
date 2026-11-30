### Changed

- The design-system generator's data now comes from upstream ui-ux-pro-max at its latest commit. It gives map guidance (GIS / web map dashboard and Earth-observation product types, a Maps UX category covering attribution, keyboard pan, colour-blind ramps and safe popups, and corrected choropleth advice) and form and error-handling guidance (clear errors once fixed, no early validation, keep input after a failed submit, never block paste, errors that stay and say how to fix them, undo, modal focus).
- A colour search for one exact `#rrggbb` code now returns the palettes that use it, in file order, and says whether any did; a hex code in a query points auto-detection at colours.
- The source lock lists each other upstream script change since the last review as not ported, with its reason, and lists the new upstream preview script and PySide6 stack as excluded.
