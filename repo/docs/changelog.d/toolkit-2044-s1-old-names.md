### Fixed

- **`toolkit env` stops listing old key names:** an applied edit save now drops every name from the key list that has no saved value, such as keys Windows cleared from Credential Manager or keys deleted there by hand. Empty `NAME=` placeholder lines stay, connected app entries still show a missing key, and "done" names what it dropped. `set` and `import-codex-env` never drop a name, and dropping a name never touches the store.
