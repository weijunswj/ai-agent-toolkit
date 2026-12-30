# Host model and effort settings

Model and effort settings for each app. The ladder and the rules are in [SKILL.md](../SKILL.md).

| Host | Small / Mid / Top | Model | Effort |
| --- | --- | --- | --- |
| Claude (Projects threads and tasks, Claude Code, routines) | Haiku / Sonnet / Opus | The thread or session model; a routine's model selector; a subagent file's `model` field | `/effort` or the session effort; a subagent file's `effort` field (levels depend on the model) |
| Codex | the account's small, standard and top models | `model` in config, or the automation's model menu | `model_reasoning_effort` (levels depend on the model) |
| OpenCode and other multi-vendor harnesses | the vendor's small, mid and top models | the agent's `model` (`provider/model`) | the model variant where the vendor offers one (`provider/model#variant`) |

## Scheduled tasks on a computer

Claude desktop app, checked 30 December 2026:

- **Messaging another chat:** a chat that a scheduled task started uses `mcp__ccd_session_mgmt__send_message` (`session_id` is the other chat's `local_` ID; load it with `ToolSearch` when it is deferred). The app refuses `SendMessage` to another chat from a chat nobody opened; there it reaches only the chat's own agents. A chat a person opened, and a side chat another chat started, use `SendMessage`.
- **Checking the tasks at a takeover** (the playbook's step 9g). The script is `<Toolkit>/repo/scripts/toolkit-claude-computer-tasks.cjs`, run with `node`; it changes no task. Keep its input and output files in a scratch folder: they hold the owner's own texts.
  1. List the tasks with `mcp__scheduled-tasks__list_scheduled_tasks` and write one file: `{"schema": "toolkit.computer-task-read-back.v1", "tasks": [{"id", "name", "enabled", "cron", "file"}]}`. `id` is the `taskId`, `name` the title (else the `taskId`), `cron` the `cronExpression`, else the `fireAt` time, else `none`, and `file` the `path`, or `null` where the entry says `notRead`.
  2. Run `plan <file>` and keep what it prints as the plan file. It names each task that is on and holds the outdated name, with each line it stands in, why it is outdated and the right form. It does not say that a sentence is wrong. A task it could not read is `unread`, with why.
  3. Read each named line in the task's whole `text` and decide as step 9g says.
  4. For each task to correct, one at a time: run `keep <plan file> <task id>`. It reads the text again and keeps a copy; where it answers that the text changed or cannot be read, leave that task and name it. Then, straight after it, call `mcp__scheduled-tasks__update_scheduled_task` with `taskId` and `prompt` alone: the plan's `text` with only that sentence corrected, every other character as it is, and no line added, split or joined. Never edit the task's file yourself. A refused call leaves the task as it was: name it, and try no other way.
  5. List the tasks again into a second file and run `verify <plan file> <second file>`. It passes where only named lines differ, and prints each changed line before and after: read them. For a task you corrected that it calls `changed` for its text, send the kept copy's `text` back the same way, check again and name it. Any other change is not yours: name it and leave it.
  6. To undo a correction later, send the `text` of its kept copy (`~/.ai-agent-toolkit/backups/scheduled-tasks/`) the same way.
  - **Not checked:** the model, effort, folder, permission mode and description of a task. The list does not give them all, so say so in the report.

Other apps: Toolkit knows no such check yet, so the takeover says it was not done there.

## Closing threads

Host skills, where a host has them, say which pass does the closing. For Claude Projects, that is the `web-controller-projects` skill.
