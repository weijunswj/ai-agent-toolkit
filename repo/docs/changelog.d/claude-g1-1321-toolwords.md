### Fixed

- **Design-system generator: ordinary sites no longer get the internal-tool layout from one word:** the generator now reads what a query names (its last word before "for", "about" and similar) instead of single words, so "game console retailer", "Columbus Dispatch newspaper", "woodworking workbench store" and "ERP consulting firm" keep their own pattern.
- **Design-system generator: internal tools for a shop or newsroom get the app shell again:** a dashboard, panel, board or tool beside an operations, dispatch, admin or ERP word gets the sidebar and data-table layout even when the query also says store, shop or news ("store operations dashboard", "machine shop dispatch board").
