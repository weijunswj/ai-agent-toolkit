# AI Agent Toolkit

Skills and working rules for AI coding agents. Toolkit installs them into Codex and Claude Code as a native plugin, keeps them current from this repository's `main` branch, and adds a short set of global rules every session follows. Antigravity gets a portable copy of the skills only.

**Supported OS:** Windows 10 and 11. macOS and Linux computers are not supported. (Linux is still used for CI, cloud agent sessions and the remote servers some skills manage.)

**Programme reconciler:** the reconciler, its state documents, managed blocks and sub-issue links act only where the owner adds `.github/toolkit-programme.json` and the user has turned Toolkit's GitHub governance on; programme state commands refuse without it or while governance is off. The separate `closing-comment` command lets any agent post a story in any GitHub repository, even while governance is off, without programme state writes. It supports github.com only, with `kind: github` as its only state store backend. Toolkit-governed rules and their issue records apply where that file, merged on the default branch, turns governance on (ENABLED); the rules come from the installed Toolkit, never from a block in `AGENTS.md`. Plain folders, repositories not on github.com and repositories where it is not ENABLED get no governed issue writes, only the coding gates, subagents and portable skills; global rules still apply, including PRs after requested edits and task issues when the user asks to add one. A governed repository holds only its programme file, its CI checks and its dependency-update files; the global rules, the governed rules and the playbooks (the `toolkit-playbooks` skill) come from the installed Toolkit.

**Evidence custody:** the private evidence (transport) store can be any backend. It is separate from the reconciler's state store.

## Install

You need [Git for Windows](https://git-scm.com/install/windows) (it brings Bash), Node.js and Codex or Claude Code on a Windows computer. Setup checks for Bash and offers to install Git for Windows when it is missing.

1. Clone this repository: `git clone https://github.com/weijunswj/ai-agent-toolkit`.
2. Open the folder in Codex or Claude Code and say `setup toolkit`.
3. Answer the setup questions. Reply `all recommended` to take every recommended choice.
4. Start a new session when setup says so. In the Codex app, open `/hooks` and trust the updated Toolkit hook.

Setup keeps its own clean copy of this repository at `%USERPROFILE%\.ai-agent-toolkit\source\ai-agent-toolkit` and installs from there. Details: [How To Use](repo/docs/HOW-TO-USE.md#install-toolkit-skills).

## Update

Toolkit checks for a newer `main` at each Codex or Claude Code session start and updates itself; `remove toolkit` is the only way to stop it. To update now, say `refresh toolkit`: it keeps your current answers and asks nothing unless a question is new or different. Start a new session afterwards so the new version loads.

## Remove

Say `remove toolkit` in Claude Code or Codex. It asks whether to remove Toolkit from only that app or from every app, lists what Toolkit put there, removes it after your OK, and uninstalls the plugin with the app's command line. The Toolkit folder stays while another app still has the plugin. It touches no Task Scheduler entry: old Toolkit tasks are deleted by hand in Task Scheduler. Details: [Remove Toolkit from this computer](repo/docs/TOOLKIT-LOCAL-BRIDGE.md#remove-toolkit-from-this-computer).

- **Left for you:** If an app's command line is not available, uninstall the plugin in that app (Claude Code: `/plugin`; Codex: Plugins), then say `remove toolkit` again to finish.
- **Kept on purpose:** Your keys, the list of them in `~/.ai-agent-toolkit/env`, the recovery records in `~/.ai-agent-toolkit/recovery-identities`, the backups Toolkit keeps for you (your old Codex `.env`, the MCP settings `toolkit env` changed, and memory tidy's notes), and the backup of the last removal in `~/.ai-agent-toolkit/backups/remove-toolkit`. Everything else Toolkit made in that folder goes, its own older backups included. Delete what is left yourself once you no longer need it.
- **Coming back:** `setup toolkit` puts your helper agents back. Scheduled tasks do not come back: the cloud runs that work now. An MCP server whose key helper ran from the Toolkit folder keeps its settings and key; the closing lines say how to connect it again.

## Skills

Each skill is a folder under [skills/](skills/). Portable skills work in any project and agent app. Copy the whole folder, not just `SKILL.md`, if you install one by hand ([where each app looks](repo/docs/HOW-TO-USE.md#manual-skill-folder-locations)). Toolkit's own skills run Toolkit itself, so they ship in the plugin and are not for copying on their own.

| Portable skill | Use |
|---|---|
| [n8n Safety Router](skills/n8n-safety-router/) | The safety rules to load before any n8n work. |
| [n8n Environment Setup](skills/n8n-environment-setup/) | Set up n8n locally or on a server, with backups and the official n8n skills. |
| [Secure CI/CD](skills/secure-ci-cd/) | Plan security-first CI/CD and GitHub Actions; block personal data in commits and pull requests; scan a repository for committed credentials. |
| [Skill Product Review](skills/skill-product-review/) | Review third-party agent skills before using or adapting them. |
| [Local AI Safety](skills/local-ai-safety/) | Review local AI runtimes, model downloads and exposed endpoints. |
| [Managed App Foundation Review](skills/managed-app-foundation-review/) | Compare managed services before building auth, databases or other foundations yourself. |
| [Release Readiness Audit](skills/release-readiness-audit/) | Run a guarded release-readiness audit and fix batches. |
| [Codex SSH Hostinger Coolify Setup Maintainer](skills/codex-ssh-hostinger-coolify-setup-maintainer/) | Set up and maintain a Hostinger VPS with Coolify, with owner approval gates. |
| [Agent Cost Control](skills/agent-cost-control/) | Pick the cheapest model and effort for scheduled tasks, automations, non-gate helpers and spawned threads, and keep long-running threads short. |
| [External Operation Preflight](skills/external-operation-preflight/) | Check a live change on an outside service (deploys, auto-deploying merges, new resources, restores) before approval, and prove backups by evidence level. |
| [Host Observability](skills/host-observability/) | Watch one Linux server: hourly health pulse, off-host heartbeat and alerts where you choose. |
| [Self-Hosted Service Safety](skills/self-hosted-service-safety/) | Review Docker, VPS, tunnel and public-port safety for self-hosted services. |
| [Frontend Art Direction](skills/frontend-art-direction/) | Give a frontend a deliberate visual direction, or review one against an approved design. |
| [Windows Local Dev Services](skills/windows-local-dev-services/) | Start, check and troubleshoot local dev servers on Windows. |

| Toolkit's own skill | Use |
|---|---|
| [Repository Agent Rules](skills/repository-agent-rules/) | Put a repository under Toolkit's rules, or check and repair them. |
| [Toolkit Playbooks](skills/toolkit-playbooks/) | Pick the working playbook that applies (safety gates, git completion, decision traces, tests and more) before planning or editing. |
| [Controller Bootstrap](skills/controller-bootstrap/) | Take over or recover an explicitly assigned Toolkit controller. |
| [Toolkit Setup](skills/toolkit-setup/) | Set up, update, check or troubleshoot Toolkit itself. |
| [Toolkit Env](skills/toolkit-env/) | Manage your API keys and tokens in Windows Credential Manager, kept out of chat. |
| [GitHub Program Reconciler](skills/github-program-reconciler/) | Keep programme pages, task and review state in step, with verified graph archives across logins, recovery for changed comments and visible redraw warnings. Toolkit never moves hand-written sections. If the page nears its size limit, shorten them by hand. |

How risky each skill is and what it may touch: [Skill Safety Matrix](repo/docs/SKILL-SAFETY-MATRIX.md).

## Where the docs live

| Doc | What it covers |
|---|---|
| [How To Use](repo/docs/HOW-TO-USE.md) | Setup steps, manual skill copies, each app's details. |
| [Toolkit Local Bridge](repo/docs/TOOLKIT-LOCAL-BRIDGE.md) | How updates, plugin installs and session-start checks work. |
| [Toolkit Env](repo/docs/TOOLKIT-ENV.md) | Where API keys are kept and how apps reach them. |
| [For AI Agents](repo/docs/FOR_AI_AGENTS.md) | What an agent working in this repository reads first. |
| [Validation Strategy](repo/docs/VALIDATION-STRATEGY.md) | Which checks to run before a pull request. |
| [repo/docs/](repo/docs/) | Everything else: policy, safety, architecture and the changelog. |

Maintainers start with [AGENTS.md](AGENTS.md). There is no repo-wide MCP server; n8n work uses the [official n8n Skills](https://github.com/n8n-io/skills) and the n8n API.
**Licence:** Toolkit is free to use for non-commercial purposes only ([PolyForm Noncommercial License 1.0.0](LICENSE.md)); parts from other projects keep their own licences.

## Appendix: Source-of-Truth Contract

<!-- AI-AGENT-TOOLKIT:repo/contracts/source-of-truth-contract.md:BEGIN SOURCE-OF-TRUTH-CONTRACT v2 toolkit=3.357.12 sha256=12ed37d8adc2 -->
## Source-of-Truth Contract

- `skills/**` is the canonical product surface; each skill folder is the install unit and is edited directly. Portable skills may be copied into other agents; Toolkit's own skills ship in the plugin and are not for copying. `skills/controller-bootstrap/` is an explicit-only re-entry procedure for an assigned Toolkit controller; it depends on the live `repo/CONTROLLER.md` and `repo/contracts/controller-kernel/stack-registry-v3.json` and is not a policy copy, role assignment or permission.
- `repo/contracts/**` holds the machine contracts (schemas, policies, fixtures, templates, agent-rule sources); `repo/scripts/**` the runtime and maintenance code; `repo/tests/**` the focused tests. `repo/contracts/agent-rules/toolkit-skill-routing.md` routes the current skill set and records omitted skills.
- One direct canonical tree: new skills go under `skills/**` after Skill Creation Center review, everything else under `repo/**`. No secondary ownership, publication, packaging or generic sync layers. Only two synchronizers exist: `repo/scripts/sync-repo-doc-contract.cjs` (this block) and `repo/scripts/sync-agent-instruction-shims.cjs` (the two n8n safety derivatives of `repo/contracts/agent-rules/n8n-safety-rules.md` in `skills/n8n-safety-router/` and `skills/n8n-environment-setup/references/`). Repair with those exact commands; there is no generic `run sync`.
- `repo/source-watch/provenance/**/SOURCE-LOCK.json` holds only active third-party pins (upstream repo, ref, commit, update policy, attribution, allowlist, blob pins). Scheduled source-watch only opens or refreshes a review PR: it never copies upstream files, edits locks, runs upstream code, merges, pushes to main or runs live n8n, and a notification is not approval.
- `.codex-plugin/` and `.claude-plugin/` hold each host's native plugin metadata and never update the other host. There is no repo-wide MCP surface; n8n work uses the official n8n Skills and API, with setup guidance in `skills/n8n-environment-setup/`. Skill and runtime context stays local and traceable; external links may support provenance but are never required to run.
- Coordinated decisions use controller-decision v2, the captured registry v3 revision and raw digest, nested IR v3, Codex adapter v2 and CURRENT v2, and no other versions. The canonical profiles are owner-gpt and owner-claude; their independent full-scope reviewer sets are defined only by the pinned registry and currently contain one member each, with no additional peer. Source progress does not establish native or installed qualification.

### Version bumps

For version bumps, plugin-packaged content means files read or copied by an installed plugin, installed skill, setup or Bridge, including their dependencies. Files used only from a development or CI checkout do not require a bump merely because the package physically contains them. Check the actual consumers rather than deciding by path alone.

The bump also writes `repo/contracts/toolkit-local-bridge/installed-files.json`, the list of files Toolkit setup compares an installed copy by. It comes from what the code loads, starts and reads, so nobody edits it, and a pull request that holds `main`'s version leaves it alone. A load the bump cannot follow stops it with the file's name: write the load plainly, or declare it in `repo/contracts/hooks/hook-scope.json`.

For example, the test config `.github/toolkit-tests.json` is read from the target development or CI checkout. The scheduled refresh uses that checkout's refresh script, which prepares its candidate from fetched main. A change of only its measured times or of which leg runs which file does not require a Toolkit bump; changes to the Bridge or installed skill guidance do.
<!-- AI-AGENT-TOOLKIT:repo/contracts/source-of-truth-contract.md:END SOURCE-OF-TRUTH-CONTRACT -->
