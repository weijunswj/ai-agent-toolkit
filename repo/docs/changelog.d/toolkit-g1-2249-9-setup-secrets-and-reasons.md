### Fixed

- **Setup hides a whole password or token:** also one that a sign-in shows without a name before it, that runs over more lines, holds a quote or a bracket, or stands behind a second name after the key name. A port, a time and git's own error words stay readable. The plan, the summary and each line that passes on another program's words now go through the same rule.
- **A missing marketplace folder is named:** while the folder of another Codex marketplace is missing, Codex lists no plugins, and setup only said that it could not check them. It now names that marketplace, never its folder, and prints the command that gets setup going again.
- **An update no longer asks the setup questions twice:** when the Codex plugin update wrote Codex's settings file again with the same text, the approved helper limit counted as out of date and setup stopped.
- **The check on which files the Codex plugin helper loads** finds every spelling of a load, and fails where it cannot tell the file. It knew one spelling and left the others out.
