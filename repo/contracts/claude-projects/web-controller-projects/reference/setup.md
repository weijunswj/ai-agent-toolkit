# Web Controller for Claude Projects: setup extras

Reference for the `web-controller-projects` skill. The skill's precedence, style and approvals apply; where they differ, the skill wins.

## Generic journey first

Open the library's `takeover.md` first, copied from the [canonical takeover playbook](https://github.com/weijunswj/ai-agent-toolkit/blob/main/repo/docs/agent-playbooks/controller-takeover.md). Run its generic steps 1-10 in order, then P1-P6 below, in every mode: new controller, takeover or no repo. Do not duplicate the generic checklist here; preserve every `stopped by owner` entry. Save evidence and progress to memory after each step; resume verified progress after interruption. Never stop after the generic journey without these Projects steps.

Before the claim, no controller actions (records, gates or GitHub writes) except a setup step's own brief: generic step 7's record and claim. After it, only what the playbook's one order lets go on (reviews, fix rounds, landings); new plans and builds wait for the last step, extras included. These exceptions never allow general controller work or transfer identity to a thread. Evidence before done; unknown is incomplete. Show the combined checklist once, with evidence, applicability reasons or the exact dependent hold. Run independent work while owner-dependent effects wait. Do not guess UI locations or treat silence as verification.

## Projects notes on the generic steps

- Mode and repo: attach the exact named repo and its verified transport store, asking the owner only when settings are unreachable; read the default branch and a file. With no repo, keep coding gates and evidence-store state, no programme records.
- Toolkit current: check guidebook VERSION against a fresh Toolkit main copy using the guidebook reference; refresh under its safeguards. Check the actual device Toolkit before effects there. A failed refresh preserves the last usable copy, progress and every `stopped by owner` entry.
- Binding: save BINDING and GATE ROUTE from the exact bound Controller/stack and the owner's rule on where gates run. Keep the folder in step with it. No gate launch until that line and launch-route proof are present.
- Custody and orientation: use the first proven route for read-only state checks. The takeover command proves that the outgoing controller stopped (generic step 7); where it cannot run, the owner's own direct confirmation does. Never run two controllers that both write. Preserve every named file in the verified evidence store before sessions are archived; push and one fetch is Git custody read-back. Generic step 7, not a second Projects record, carries the takeover.
- Governance and tasks: use the first proven route on the actual device. All graph, sharding and cloud sweep checks require fresh merged ENABLED. With governance off, all other generic steps run. No pending proposal or memory line grants effects.

## Projects extras

P1. **Project memory on.** Have the owner turn it on only if the coordinator cannot. Verify by saving one entry and reading it back. Setup never asks the user to choose models or effort in the project's settings. Thread effort is never a project setting: every launch pins its own route under the skill; scheduled tasks start their home thread on the tier and effort in their prompt's params, which carry any recorded raise, preserving `stopped by owner`.

P2. **Device folder and keep-awake** (only when work runs locally).
- Use the named device and repo folder, else ask once. Have a read-only local Remote Control thread verify the checkout and default branch.
- Gates run on this device by Remote Control first, so write the folder into the `GATE ROUTE:` line, which generic step 5 saved before the device was named: set it in the controller settings (`toolkit-controller-settings.cjs set --folder`) and save the line their `render` gives.
- Verify Toolkit is installed and current there through the supported read-only check. Installation or refresh remains subject to existing approvals and native permissions; preserve every `stopped by owner` entry.
- Have the owner enable the desktop app's keep-awake for Remote Control if that setting is unreachable (Settings > Claude Code). Closing the lid still sleeps it. Save device and folder to memory.

P3. **Project instructions, project lines and lanes.**
- A local rc thread renders `node repo/scripts/toolkit-projects-instructions.cjs --render` from bound Toolkit main, saves the block to the shared folder and reads it back.
- Draft only project facts: repos, transport, device/folder, work placement, owner-granted approvals and project-specific roles. Never copy base rules into those lines.
- The settings lines come from the controller settings (`toolkit-projects-instructions.cjs --render --settings <file>` prints them after the block): one points to the settings file for the live lanes and stack profile, holding no values, and one says gates run by Remote Control, else in cloud threads. Set lanes only when the owner gives a number. Otherwise tell them once that the project runs 1 lane at a time, and that "lanes 3" changes it.
- Lint the project lines (`toolkit-owner-lines.cjs check --file <file> --block projects --settings <file> --repository <owner/name>`), offer its fixes to the owner in one question with each line's text, and apply only the ones they tap, all at once.
- Block first, one blank line, project lines after; preserve and deduplicate existing owner text below it. Follow `reference/instructions-sync.md`: saved and read-back copy first, markers verified, conflicts held, final saved instructions read back. Record the block's Toolkit version.

P4. **Daily check-in and hourly nudge.**
- The goal comes from generic step 10. Pick a morning check-in time in the owner's time zone and tell them. Set up Daily check-in and Hourly nudge exactly through `reference/recurring-tasks.md`, as rendered Toolkit pings with project lines in `<report_dir>/project-additions.md`, and save/read back SCHEDULED TASKS. Preserve every `stopped by owner` entry in every mode. On a takeover, first upgrade the tasks already there (**Upgrade at a takeover** in `reference/recurring-tasks.md`).
- With governance ENABLED, the repository's Programme Sweep workflow keeps the programme pages current (**Programme sweep in the cloud** in `reference/recurring-tasks.md`); set up no sweep on the device.

P5. **Confirm it works.** Read a thread result and relay it to project chat with its title link; get one owner question answered; work the check-in's and the nudge's checklists once now (`tasks/ping-run.md`) and read both results, with the owner's confirmation in the Scheduled tasks panel; the first scheduled ping of each, never a manual fire, proves the task itself. Do not wait for the next wake for the rest. With governance ENABLED, read the latest Programme Sweep workflow run on the default branch and report its result; otherwise mark that check not applicable. Missing proof holds only the dependent extra.

P6. **Done and first post.** One completion line: skill version, bound Toolkit commit and Controller blob, device/folder, guidebook VERSION, check-in time, nudge state, latest cloud sweep result when ENABLED, recurring-task home and next work item. Include any supplied-by-user evidence and dependent holds. Then post the board in the skill's current house format. Only after the generic journey and these extras are complete may normal controller work start.

## Repository governance
After the owner merges a governance decision, read it fresh from origin's default branch. The same pull request added or removed the cloud sweep copies, so no device step follows. A pending proposal never triggers anything.
- Read the programme file from origin's default branch. It decides on or off on every device; project memory only mirrors that read. Historical local answers and unmerged files decide nothing.
- A confirmed undecided github.com repository counts as off, and Toolkit asks the owner yes, no or later once per session; no message or tool waits on the answer. Yes and no prepare one decision pull request through the shared proposal service; a matching open proposal is pending in every chat, not another yes/no question. Show its effects and checks, then ask the owner to merge it immediately. Missing adoption settings are owner choices, never invented.
- Governance decision pull requests always require the owner's typed `merge N`, even when task auto-merge is On. Proposals grant no authority.
- Later records no repository decision, and Toolkit asks again next session. If GitHub cannot be checked, ordinary work continues with a plain "couldn't check governance" note. No governance effects or standing task auto-merge until it can be checked. Direct eligible owner deliveries, replay receipts and local typed merge/native permission rules still apply.
