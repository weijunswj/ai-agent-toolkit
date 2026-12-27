# Toolkit Env: Your Keys And Tokens

`toolkit env` keeps the API keys and tokens your coding apps use in this computer's own credential store, and feeds them to Claude Code and Codex when they need them. There is no plain-text key file, and no value ever goes through a chat, a log or a report.

You can ask any agent in your own words ("show env", "let me see my keys", "I need to update my OpenAI key", "is my GitHub token set?"); the `toolkit-env` skill works out what you want and turns it into the commands below. The commands run from the managed Toolkit checkout. To run one yourself in PowerShell:

```powershell
node "$env:USERPROFILE\.ai-agent-toolkit\source\ai-agent-toolkit\repo\scripts\toolkit-env.cjs" status
```

## Where the values live

| Computer | Store | Where you can see the entries |
|---|---|---|
| Windows | Credential Manager, generic credentials named `ai-agent-toolkit/env/<NAME>`, kept on this PC only | Control Panel > Credential Manager > Windows Credentials |

Toolkit supports Windows computers only and uses only tools that come with Windows; on any other computer `toolkit env` stops with a message, and there is no fallback file. One value can be up to 2560 bytes.

Key names look like `PROVIDER_SOLUTION_PURPOSE`, for example `COOLIFY_SWOOSHZ_MCP_TOKEN`: upper case letters, digits and underscores, at least three parts. Names starting with `CODEX_` are refused because Codex reserves them.

## Everyday use

| You want to | Command | What happens |
|---|---|---|
| See your keys | `status` | Names, which app entries use each, present or missing. Never a value, length or prefix. |
| See, change, add or remove keys | `edit`, then `apply` | A private file with your keys as `NAME=value` lines, like a `.env` file, opens in the app your computer uses for `.env` files. Each save is applied exactly within a few seconds: changed values replaced, new lines added, and a deleted line's key removed. See [Your keys in your editor](#your-keys-in-your-editor). When you are finished, close the tab and tell your agent "done", or run the `apply` line `edit` shows when the file opens. It lists what was changed, added and removed, by name, and deletes the file. |
| Set one key | `set NAME` | Asks for the value with hidden input. Run it yourself in PowerShell, as shown above. |
| See one value | `show NAME` or `show NAME --copy` | Shows the value once, or copies it to the clipboard, in a PowerShell window you opened yourself. See [Seeing a value](#seeing-a-value). |
| Remove a key | `edit` | Delete the key's line and save: the key is removed on that save. The edit file is the only way Toolkit removes a key; no command does, and nothing else in Toolkit (setup, refresh, `remove toolkit`) ever deletes one. You can still delete a key by hand in Windows Credential Manager (entries named `ai-agent-toolkit/env/NAME`). |
| Back up your keys | `backup setup`, once | Makes an encrypted backup of every stored key, locked with a passphrase you choose. Run it yourself in PowerShell. From then on every save keeps it current. See [Your key backup](#your-key-backup). |
| Put keys back after Windows cleared them | `restore` | Asks for your backup passphrase and writes back every key missing from Credential Manager. Run it yourself in PowerShell. |
| Run a command-line tool with a key | `run --names NAME -- <tool> <args>` | Starts the tool with only those keys added to its environment. It refuses unknown names and the usual commands that print the whole environment (such as `env`, `printenv`, `set` or `Get-ChildItem env:`); it cannot catch every way a program can print a variable. Programs start directly, without a shell; on Windows, npm-installed tools run through the program their command script wraps, and other `.cmd` or `.bat` scripts are refused. |

## Your keys in your editor

`edit` writes a fresh private file from the store (or, while an edit is open, opens that same tab again), in your saved order with your own comment lines, and opens it in the app Windows uses for `.env` files (your choice in Settings > Apps > Default apps, or "Open with"). It opens through the Windows shell by full path, never through `cmd` or a bare program name; if no app is set, Windows asks which one to use. When that app is VS Code, VS Code Insiders, VSCodium or Cursor, Toolkit starts it by its own path with `--new-window`, so the file opens in a window with no folder, where workspace extensions and IDE links to agents do not attach. The app starts with system, folder and display variables only, so an agent's markers, session tokens and keys never reach a freshly started editor, its terminals or its extensions.

- Change a value or add a `NAME=value` line. Type values without quotes; spaces at either end are dropped.
- Save. A small helper started with the file applies changes and additions once the file has stopped changing for about a second and a half. It watches only that file, prints nothing and writes no log.
- Delete a line to remove that key. The helper removes it on that save, with no question, and the `# Status:` line says "Removed: NAME". Type the line back and save to add the key again.
- Leave a line empty (`NAME=`) to keep a place for a key you will fill in later. It is skipped: nothing is stored, a stored value stays as it is, the other lines are applied, and the next tab shows `NAME=` again. Delete the line when you no longer want the place kept.
- A key whose value is gone from the store without a save (Windows cleared Credential Manager, or you deleted it there by hand) is not listed in the tab. Your next applied save drops its name from your key list, and "done" names it; when the 30-minute close applies that save, the command that closed the edit names it instead. An app entry that uses such a key still shows it as missing in `status`.
- When you are finished, close the tab and say "done" (or run `apply`). It applies a save not applied yet, deletes the file and lists what changed, added and removed, by name only, with any app entry that used a removed key.

The file opens with only its status between two lines of `#`, then one blank line and your keys; how to save and the privacy note are said in chat when it opens. The status says what happened to a save that was refused or skipped a line: the `# Status:` line, then one `#  > line N: ...` note under it for each line it is about (key names and line numbers only, never a value; line numbers count the file as it is now). An ordinary save leaves the tab alone. If you delete the status block, Toolkit writes it back at the top the next time a save has a status to show. A line of `#` of your own is kept as your comment, except at the very top of the file or with no blank line between it and a status line.

A save is applied whole or not at all. Nothing is saved, and the status block at the top of the file says why, when:

- a line is not `NAME=value`, uses a key name twice, has a value in quotes or is too long, or a comment looks like a key;
- the file was saved as UTF-16 (save it as UTF-8);
- the save would remove every key (keep at least one key line; delete the last keys by hand in Windows Credential Manager);
- a key changed elsewhere (`set`, an import, or straight in Credential Manager) while the tab was open. Ask for your keys again for a fresh tab, and copy your changes across: the refused tab is kept as an older tab, with your typed lines and a note naming the lines that differ, until your next "done".

When Toolkit writes the status line, your editor may reload the file or say it changed; reload to see why. The edit's state keeps a hash of each listed value next to the file, never the value itself, so a change made outside Toolkit is caught too.

A key added elsewhere while the tab is open is never removed by it. A value that one line cannot show exactly (a line break, spaces at either end, or wrapping quotes) appears as `<kept: change it with toolkit env set NAME>` and stays as it is.

There is one edit tab at a time. Asking for your keys again while an edit is open opens that same tab again: a save not applied yet is applied first, and nothing you typed is replaced. A new file, showing what is stored now, is made only when no edit is open.

Any other edit file, such as an ended tab your editor brought back, is an older tab, and a save in it is never applied. If its lines all match what is stored it is deleted. Otherwise Toolkit keeps it, with its editor copies, writes a `NOT SAVED` status block into it naming the lines that differ, and `status`, `edit` and "done" name those keys. Copy those lines into your current tab and save there. The older tab is deleted at the first "done" after one of those commands has shown it to you.

The open edit's file is overwritten with zeros, then deleted, at "done" or 30 minutes after its last save. That 30-minute close applies a save not applied yet first; a tab whose last save was refused is kept as an older tab instead, so your typing is not lost.

Editors can keep their own copies of what you type, so every "done" (and the 30-minute end) says to close the tab without saving, in words for the app the file opened in:

- **VS Code, VS Code Insiders, VSCodium and Cursor** keep a Local History copy on each save and a backup of unsaved changes. When an edit ends (and when an older tab is wiped), Toolkit finds the copies of its own edit files in those apps' user data folders (`%APPDATA%\Code` and the like), overwrites each with zeros and deletes it, and says how many. It matches only the exact edit folder, touches nothing else and never changes the apps' settings. A running editor can write a new backup while the tab still has unsaved changes, so close it without saving. Extensions, including AI assistants, can read an open tab and may send its text elsewhere; Toolkit cannot clean that up, which is why the file opens in its own window and `edit` says so when it opens.
- **Notepad** can keep its own copy of an open tab and bring it back after the file is deleted. Toolkit cannot reliably see Notepad's tab-restore data from an app's shell, so the note says how to stop it for good: Notepad > Settings > When Notepad starts > "Start new session". Toolkit never reads or changes Notepad's own files.
- **Any other app** gets a plain note that it may keep its own copies.

The Mac and Linux open commands (`open` and `xdg-open`) are written, but `toolkit env` stops before them because there is no key store there yet.

## Seeing a value

`show NAME` is for you, in a PowerShell window you open yourself. Run it as shown above, with `show NAME` at the end. It asks you to press Enter (Ctrl+C stops; a pasted blank line never answers it), then prints the value on its own line. Clear the window afterwards (`Clear-Host`) and never paste the value into a chat.

`show NAME --copy` puts the value on the clipboard instead and prints nothing. Toolkit marks the copy so Windows clipboard history (Win+V) and clipboard sync across devices skip it where Windows honours that mark. It may still be kept, so clear it in Settings > System > Clipboard > Clear when you are done.

`show` takes exactly one name; there is no way to show every value. Before it reads the store, it stops when:

- it runs in a shell an agent started, a Terminal panel tab Claude opened in the desktop app included, because those carry the agent's environment (Claude Code, Codex or a tool that sets `AI_AGENT`) or the app's own mark of such a tab. The message gives you the line to run in your own PowerShell window. A Terminal panel tab you opened yourself is not refused, but an agent can read what a panel tab shows, so use your own PowerShell window;
- it is not reading from and printing to a terminal (a pipe, or output sent to a file);
- you do not press Enter at its prompt (Ctrl+C, or the input ends). It then prints "Not shown." and reads nothing.

Nothing about `show` is written to the record, a log or a backup.

## Your key backup

Windows can clear Credential Manager (an update did on one computer), and Toolkit then has nothing to feed your apps. The key backup is a second copy that survives that: one encrypted file, `~/.ai-agent-toolkit/env/key-backup.json`, limited to your account. It uses no Windows encryption, so it still reads after the credential vault is cleared, and `remove toolkit` and cleanup keep it. Credential Manager stays the copy your apps read, with no prompt.

| Command | Who runs it | What it does |
|---|---|---|
| `backup setup` | You, in a PowerShell window you opened yourself | Asks for a new passphrase twice, then seals every key stored now into a new backup, opens it again with your passphrase to prove it, and lists the keys by name. It never replaces a backup you already have. |
| `backup status` | You or your agent | Names only: when the backup was made, how many keys it holds, keys it holds that Credential Manager is missing, keys stored that it lacks, and keys whose save stopped half way, so it may hold an older value or a key you deleted. It never asks for the passphrase or opens a value. |
| `backup sync` | You or your agent | Seals every stored key into the backup (adds and replaces, never removes). Use it when `backup status` says the backup lacks some keys. No passphrase. |
| `restore` | You, in a PowerShell window you opened yourself | Asks for your passphrase once, opens every entry it will write, then writes back each key Credential Manager is missing and reads it back. It only adds: a stored value is never overwritten (one that differs from the backup is named) and nothing is deleted. Damaged backup entries are named, apart from those whose key is still stored, which `backup sync` replaces. When keys are missing and none could be put back, it says nothing was restored and exits 1. |
| `backup reset` | You, in a PowerShell window you opened yourself | For a forgotten passphrase: makes a new backup with a new passphrase from the keys stored now. The old file is moved aside as `key-backup.replaced-<time>.json`, never deleted. If the old backup holds keys Credential Manager lacks, it names them first and waits for Enter. |

- **No save asks for the passphrase.** The backup has a public key: `set`, every edit save, "done" and `import-codex-env` seal the new values with it, and a deleted line in a saved edit file removes that key from the backup too. Only `restore` and `backup reset` unlock it. If the backup cannot be written, the key is still saved in Credential Manager and the command names the keys the backup missed.
- **One writer at a time:** a save made while another command writes the backup waits for it. A running command keeps its turn however long it takes; one that ended without finishing never blocks the next.
- **A wiped key stays listed.** A key your backup holds stays in your key list after Windows clears it, so `restore` can put it back; a save drops only names that neither Credential Manager nor the backup holds.
- **The passphrase:** at least 10 characters. It shows while you type, as chosen, and is wiped from the window when you press Enter or stop with Ctrl+C, also after a paste you edited. It is read only in a PowerShell window you opened yourself, never through an agent, a pipe, a file, an argument or an environment variable, and Toolkit never stores or logs it. Have no agent watching the screen while you type it. Keep it in a password manager or on paper, not in an unsaved Notepad tab. If you forget it, nobody can open that backup; `backup reset` makes a new one.
- **A wrong passphrase changes nothing,** and says so. One try per run.
- **How it is locked:** a Curve25519 key pair whose private key is encrypted with AES-256-GCM under a key derived from your passphrase with scrypt (N=2^17, r=8, p=1, a random 16-byte salt). Each value is sealed on its own to the public key with AES-256-GCM, bound to its key name. Key names are in the clear, as they already are in `manifest.json`; no value is.
- **Same disk:** the backup sits on the same disk as Windows. A failed disk or a lost user profile loses it with everything else. Because it is encrypted, you can copy the file to a USB drive or a cloud folder yourself.

## Connecting an app

`connect SERVER --name NAME` points an MCP server entry at a key, in each app that has an entry with that name (or only the app named with `--harness claude-code` or `--harness codex`). It shows what it will change and asks for a yes first, and it keeps a backup under `~/.ai-agent-toolkit/backups/env-feeders/`.

- **Claude Code:** the user MCP entry's `headersHelper` becomes `"<node>" "<Toolkit checkout>/repo/scripts/toolkit-env.cjs" header NAME`, changed through the `claude mcp` command. Claude reads the value at each connection, so a changed value applies on the next connection.
- **Codex:** `[mcp_servers.SERVER]` in `~/.codex/config.toml` gets `http_headers_helper` with the same command, and `bearer_token_env_var` (or the matching `env_http_headers` entry) is removed, because Codex prefers it over the helper. The edit is made by Codex's own config editor on a copy, checked key by key, backed up, then saved. Restart Codex once after connecting; after that a changed value applies on the next connection or when the server rejects the old one. Codex 0.148.0 or later is needed.
- **OpenCode:** not supported yet; it will use the same connector contract.

Only HTTP entries without fixed headers or tokens are connected; local (stdio) servers use `run`. `revoke --feeders` puts every connected entry back as it was, from the backup.

`header NAME` prints `{"Authorization":"Bearer <value>"}` for the apps. You never need to run it yourself.

## Moving from `~/.codex/.env`

1. `import-codex-env` copies every `NAME=value` line into the store, reads each one back, and prints the imported names and the line numbers it could not read. The file is not changed. A key already stored with a different value keeps the stored value.
2. `connect` each MCP entry that used one of those keys, and restart Codex once.
3. When everything connects, you run `retire-codex-env` yourself. It checks that every key in the file is stored with the same value and that no Codex MCP entry still reads one from the environment, asks a yes/no, then moves the file to `~/.ai-agent-toolkit/backups/env-retire-<time>/codex.env` (a folder only you can open). It never deletes it. Delete that backup yourself once you are happy; until then, moving it back undoes the change.

## Checks

The install check (run by `setup toolkit` and at each Claude Code session start, once `toolkit env` is in use) reports the store, keys a connected entry needs but the store lacks, entries that changed or point at a Node.js or Toolkit copy that moved, and any Claude Code entry still using the old helper that read `~/.codex/.env`. It reports names only.

## What it protects, and what it does not

`edit` keeps accepted `#` comment and section lines, their order, and single blank lines for the next edit. The layout in `manifest.json` contains key names without assignment values, plus accepted comments verbatim. `apply` refuses suspicious comments by line number only; import and retire omit those comments from the layout and report their line numbers. The duplicate-key and value-too-long `apply` messages also report line numbers without naming the key.

Comments over 200 characters are refused before screening. The screen refuses a `NAME=value` assignment (including inside prose) with a non-empty value other than `<unchanged>`, common token prefixes, opaque runs of at least 24 characters containing letters or digits (including alphabetic base64 and hex), and hidden controls. NFKC normalisation catches look-alikes it maps to `=`, such as fullwidth equals; it does not catch every look-alike or assignment syntax. Runs of two or more `=` are treated as decoration. Headings decorated with `=`, `-` or `#`, and commented-out `#NAME=<unchanged>` or `# NAME=` lines can be kept. URLs beginning with `http://` or `https://`, and slash-separated or backslash-separated file paths ending in a file extension, are screened component by component for opaque runs. Common token prefixes and assignments are still screened throughout. Ordinary Unicode headings can be kept; zero-width joiners are allowed only between emoji pictographs, with optional variation selectors or skin-tone modifiers before the joiner. Other hidden controls are refused.

Existing layouts are checked again before use or writes. An unsafe record identifies each layout entry N (counting from 1) in the "layout" list of `~/.ai-agent-toolkit/env/manifest.json`, so you can remove or reword that list entry locally. N is not a JSON file line number.

This screen cannot recognise every secret. A short password or a multi-word passphrase can look exactly like a heading and be saved as comment text. Never put a password, key or token in a comment. Retaining arbitrary comment text cannot guarantee that the layout is secret-free. The private edit file (while it is open, and any copy your editor keeps of its tab) and a retired `.env` backup intentionally contain real values and must be treated as sensitive. Agents are told never to open, read or search the edit folder.

In Claude Code, a Toolkit hook also refuses an agent's file reads, writes, searches and listings, and shell commands, that name the edit folder (`~/.ai-agent-toolkit/env/edit/`), an edit file (`env-edit-<id>.env`) or the env folder as a whole. Reading `~/.ai-agent-toolkit/env/manifest.json` (names only) and running `toolkit-env.cjs` still work, and so does editing a document that mentions the folder. It stops an agent's slip, not a determined program: a relative path after a folder change, a path built in a variable, a search started above the env folder, an editor's saved copies elsewhere and other tools that take a file path or a command (an MCP file tool or the desktop app's terminal tool, for example) are not caught. A shell command that only mentions the folder as text, such as a `grep` for it, is refused too; use the Grep tool for that. Codex has no such hook.

Values are protected at rest by your operating-system login, and no single plain file holds them all. The key backup holds every value, sealed: anyone with the file still needs your passphrase, so its strength decides how long a stolen copy holds out. Any program running as you, including an agent's shell command, can still ask the store for a value, so this is not isolation from the agent or other programs. The skill rules, `run`'s name list and the tests that check no value reaches output reduce that risk but do not remove it. The same holds for `show`: its checks stop an agent reading a value through Toolkit by accident or on a casual request, not a determined program running as you. An agent that runs commands in a pseudo-terminal could pass the terminal check; the agent-shell check and the fresh Enter are what stop it.
