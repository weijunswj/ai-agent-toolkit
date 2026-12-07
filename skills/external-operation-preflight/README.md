# External Operation Preflight Skill

Copy the whole [external-operation-preflight](./) skill folder when an agent needs to check a live change on an outside system before the owner approves it: deploys and their release UAT on a test app, merges into auto-deploying branches, new or renamed resources, migrations, restores and trigger pauses.

This README is only an install and identity note. Runtime guidance lives in `SKILL.md`. The offline checker is `scripts/preflight-check.cjs` (Node, no packages), the plan format is `templates/operation-plan.example.json`, the release UAT step (a new production revision passes owner UAT on a test app first) is `references/release-uat.md` with its two example plans `templates/test-app-plan.example.json` and `templates/live-deploy-plan.example.json`, the rules for trigger pauses, host resizes and SSH are in `references/live-change-rules.md`, the backup and restore evidence rules are in `references/backup-and-recovery.md`, and `scripts/recovery-identity.cjs` with `references/recovery-identity.md` keeps the exact identity of a temporary resource that later sessions depend on.

Neither script calls a provider or reads credentials. Plans carry key names and references only; the recovery identity script writes only its own record files, in `~/.ai-agent-toolkit/recovery-identities` or the folder it is given.
