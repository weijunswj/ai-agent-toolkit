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
- **Checking the tasks at a takeover** (the playbook's step 9g):
  1. List them with `mcp__scheduled-tasks__list_scheduled_tasks` and write one file: `{"schema": "toolkit.computer-task-read-back.v1", "tasks": [{"id", "name", "enabled", "cron", "file"}]}`, nothing else. `id` is the `taskId`, `name` the title (else the `taskId`), `cron` the `cronExpression`, else the `fireAt` time, else `none`, and `file` the `path`, or `null` where the entry says `notRead`.
  2. Run `node <Toolkit>/repo/scripts/toolkit-claude-computer-tasks.cjs plan <file>`. It prints the plan and the path where it kept it, with each changed task's text as it was (`before`).
  3. Straight after the plan, for each `outdated` task and no other, call `mcp__scheduled-tasks__update_scheduled_task` with `taskId` and `prompt` alone, the plan's `replacement` word for word. A task someone edited since the plan is planned again first. Never edit the task's file yourself, and send no schedule or `enabled`. A refused call leaves that task as it was: name it, and try no other way.
  4. List the tasks again into a second file and run the script's `verify <kept plan> <second file>`. Where a task did not come out as planned, put its `before` text back with the same tool, check again and name it.
  5. To undo a change later, send that task's `before` text from the kept plan the same way.

Other apps: Toolkit knows no such check yet, so the takeover says it was not done there.

## Closing threads

Host skills, where a host has them, say which pass does the closing. For Claude Projects, that is the `web-controller-projects` skill.
