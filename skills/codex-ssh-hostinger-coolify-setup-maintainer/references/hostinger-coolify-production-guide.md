# Codex SSH Hostinger Coolify Setup And Maintainer Workflow

This first-party workflow guides a non-DevOps owner and Codex through Hostinger VPS plus Coolify setup, deployment, evidence-based pass/fail maintenance, security checks, upgrade advisory, and incident response. Use it when Codex should help set up Hostinger for deployment or maintain a Coolify host. Treat the VPS as production-sensitive infrastructure. Codex must inspect and report before changing anything. Codex must describe setup and maintenance only through recorded evidence-based PASS/WARN/FAIL results.

For Hostinger VPS plus Coolify deployment setup/maintenance, use `codex-ssh-hostinger-coolify-setup-maintainer`. Use `n8n-environment-setup` for local n8n and for the n8n-specific Hostinger Coolify VPS deployment reference after Coolify exists. If the deployed app is n8n or the task touches live n8n workflows, credentials, import/export, activation, execution, or repo/live sync, also apply `n8n-safety-router`.

## Required Checklist Statuses

Use only these statuses in checklists and reports:

- `[ ] Pending`
- `[x] Completed`
- `[!] Needs owner approval`
- `[~] Not applicable with reason`
- `[x?] Completed but needs human verification`
- `[BLOCKED] Blocked with reason`

## Hard Safety Rules

- Do not ask the user to paste secrets into chat.
- Do not print secrets, tokens, private keys, cookies, database URLs, or env files.
- Do not ask the user to paste SSH private keys or production passwords into chat; use owner-controlled SSH/session tooling and owner-entered secrets.
- Do not disable SSH.
- Prefer SSH key-only access, such as Ed25519 or strong RSA keys. Do not disable SSH password authentication or change sshd configuration until key access is confirmed, owner recovery access is documented, the current SSH session is kept open, and a second SSH session has been tested.
- Do not enable UFW or apply restrictive firewall changes until the recovery path is documented, SSH allow rules are confirmed, the current SSH session is kept open, and a second SSH session has been tested.
- Do not expose database/cache/admin ports publicly by default.
- Do not delete Docker volumes, Coolify apps, databases, backups, or persistent data without explicit owner approval.
- Do not reboot without explicit owner approval unless the owner has pre-approved a maintenance window.
- Do not disable authentication on public services.
- Do not run destructive cleanup commands automatically.
- Do not modify DNS without explicit owner approval.
- Do not change production env vars without explicit owner approval.
- Do not resize the VPS, upgrade paid plans, add paid provider capacity, or change billing without explicit owner approval naming the provider and operation.
- Do not install random third-party scripts except official documented installers that are explicitly part of the checklist.
- For official install scripts, record the source URL and require owner approval before execution.

## Owner-Only Actions

- Buy VPS.
- Keep Hostinger account secure.
- Create first Coolify admin account.
- Add secrets manually in Coolify or the relevant provider UI.
- Approve firewall, reboot, destructive, DNS, production env var, backup, restore, deploy, rollback, billing, plan upgrade, server resize, and incident-containment actions.
- Verify backups and restores.
- Approve production DNS.

## Bootstrap Flow

1. Confirm target host, OS, domain, and intended apps.
2. Confirm owner has Hostinger dashboard access and recovery access.
3. Run read-only preflight only:
   - `whoami`
   - `hostnamectl`
   - `lsb_release -a` if available
   - `uname -a`
   - `df -h`
   - `free -h`
   - `uptime`
   - `ip addr`
   - `ss -tulpn`
   - `docker --version` if available
   - `docker ps` if available
   - `ufw status verbose` if available
   - `systemctl status ssh --no-pager` if available
   - `sshd -T` if available, only to inspect effective SSH settings without printing keys or secrets
4. Write a server evidence report under `docs/hostinger-coolify/` or the repo's documented Hostinger/Coolify docs path before any mutation.
5. Require owner approval before installing or changing anything.
6. Install Coolify using the official Coolify installation path only after approval; record the official source URL.
7. Pause immediately after installation and instruct the owner to create the first Coolify admin account before continuing.
8. Move toward SSH key-only access only after documenting recovery access, confirming key auth works, keeping the current SSH session open, and testing a second SSH session. Password-auth changes are owner-approved mutations.
9. Configure firewall only after documenting the recovery path, allowing SSH first, keeping the current SSH session open, and testing a second SSH session.
10. Verify Coolify health.
11. Write the final bootstrap report under `docs/hostinger-coolify/` or the repo's documented Hostinger/Coolify docs path.

## Coolify Deploy Flow

Confirm repository, branch, Dockerfile or buildpack path, app healthcheck endpoint, required env vars, persistent volumes, public/private exposure, custom domain, SSL, and no committed secrets. Deploy only after owner approval when the target is production, and only a revision that ran on a test app and passed owner UAT there, as [release UAT](../../external-operation-preflight/references/release-uat.md) in `external-operation-preflight` says. Run healthchecks, inspect logs without printing secrets, then record the rollback plan and deployment evidence report under `docs/hostinger-coolify/` or the repo's documented Hostinger/Coolify docs path.

## Maintenance And Incident Standard

Every setup, deploy, security check, maintenance action, and incident action must preserve an evidence report. Store repo-side evidence reports, owner approval logs, rollback plans, implementation notes, and incident notes under `docs/hostinger-coolify/` or the repo's documented Hostinger/Coolify docs path, and update those docs as the server state or deployment plan changes. Daily server-generated security reports produced by the bundled script remain on the VPS under `/data/maintenance/reports` unless the owner explicitly chooses a different server path. Use evidence-based pass/fail maintenance language: PASS means the observed check met the documented expectation, WARN means follow-up or human verification is needed, and FAIL means the observed state is unsafe, unavailable, or outside the expected boundary. Daily security checks are read-only reports only: no package changes, service restarts, Docker mutations, firewall changes, plan upgrades, billing changes, or remediation actions.

Daily security checks should include read-only intrusion signals: auth failures, recent successful logins, UID 0 account inventory, sudo/wheel membership, SSH authorized key file inventory without key material, SSH password-auth status when inspectable, cron persistence inventory, systemd timer inventory, listening ports, and Docker/Coolify state. Treat these as signals only; they do not prove the host has no intruder.

Daily security checks should also include an upgrade advisory based on read-only usage signals. Codex may suggest cleanup, optimization, workload split, backup archival, storage resize, VPS resize, or managed-provider upgrade when disk, memory, container health, healthcheck failures, database/storage stats, provider quotas, or billing alerts show sustained pressure. This is advisory only: paid upgrades, server resizing, billing changes, and provider capacity changes require explicit owner approval.

Daily notifications are required, and the owner is their reader: configure `/data/maintenance/daily-security-check.env` outside chat and keep it mode 600. Without a notifier the report's notification row is FAIL. The script exits 0 for a PASS or WARN report it delivered, 2 for an overall FAIL, and 3 when a configured notifier failed to send, so the systemd unit shows failed (`systemctl --failed`) and the owner is told instead of the result living only in a report on the VPS. A failed unit alone reaches nobody who is not looking, and exit 3 means the notifier itself is broken, so pair the host with the host-observability skill, whose hourly pulse alerts on any failed systemd unit, or add an owner-chosen `OnFailure=` unit that alerts on a different channel from the daily notification. The bundled script supports Telegram (`NOTIFY_TELEGRAM_BOT_TOKEN`, `NOTIFY_TELEGRAM_CHAT_ID`, optional `NOTIFY_TELEGRAM_THREAD_ID`) and local email (`NOTIFY_EMAIL_TO`, optional `NOTIFY_EMAIL_SUBJECT_PREFIX`). Codex must not ask the owner to paste notification tokens or email credentials into chat. Installing or changing notification delivery on the VPS still requires explicit owner approval.

When configuring backup freshness checks, set `BACKUP_PATHS` only to absolute backup directory paths. The daily report script must reject relative paths and leading-dash paths instead of passing them to filesystem tools.

See the skill checklists and templates for copy-ready execution material.
