# Windows Command Hygiene

Use this when working on Windows, reading large or live files, inspecting logs, restarting localhost dev servers, or recovering from a command that appears stuck.

## File Inspection

- Use the app's own read and search tools first, or `rg` and `rg --files` where they are installed, and search before reading whole files.
- In Bash, use bounded reads for normal file inspection:

```bash
head -n 200 "file.md"
```

- Use bounded tails for logs and recent output:

```bash
tail -n 120 "log.txt"
```

- Avoid an unbounded `cat` on huge files, logs, generated files, binary-like files, locked files, or live outputs.
- Avoid `tail -f` unless the human explicitly asked for a live tail.
- For agent command execution, use short timeouts for file reads, usually 5-10 seconds: `timeout 10 <command>`.
- Write Windows paths with forward slashes inside double quotes, such as `"C:/Users/Jo Smith/log.txt"`.

## Log Reading

- Read logs with `tail -n`, not `tail -f`, unless a human explicitly wants a live tail.
- Do not stream logs indefinitely in an agent command expected to complete.
- Prefer bounded excerpts and targeted searches over full log dumps.

## Localhost Servers

- Before restarting a localhost server, inspect the port; the last column is the owning PID:

```bash
netstat -ano | awk '$2 ~ /:3000$/ && $3 ~ /:0$/'
tasklist -FI "PID eq <PID>"
```

- Stop only the known owning PID and its children when needed. Write the options with a dash: Git Bash turns `/PID` into a file path.

```bash
taskkill -PID <PID> -T -F
```

- Do not kill broad process names blindly.
- Start long-running dev servers in a controlled background process and write logs to a file.
- Do not leave foreground dev servers running in commands that the agent expects to complete.
- Avoid restart loops caused by duplicate watchers or occupied ports.

## Timeout Recovery

- Use short timeouts for file reads.
- Use bounded waits for server startup checks.
- If a command appears stuck, stop, inspect process, port, and log state, then choose a targeted recovery.
- Do not keep retrying the same long-running command blindly.
