### Fixed

- **Far fewer hook scripts can hide a load:** a required test reads every script that a hook reaches with a real JavaScript parser too. Where the hook scope check would miss a load, a start or a data file, the test fails and names the script, the line and a plainer way to write it. Still unseen: a preload setting in short form (`{ execArgv }`), `createRequire` under another name, and a loaded file without a script ending.
