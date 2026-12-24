# Toolkit delivery contract

This is the current delivery contract for the Toolkit programme. It states the law that applies now; the dated decisions, launch reconciliation and one-off evaluations that produced it are in git history (section 20). The [global rules](../contracts/agent-rules/global-rules.md) hold the risk tiers and the safety floor, the [gate rules](../contracts/agent-rules/gate-rules.md) hold gate mechanics, and [CONTROLLER.md](../CONTROLLER.md) holds controller duties. Publishing this document does not establish implementation, installation, UAT, review or programme completion.

## 1. The product and the finish line

Toolkit is a portable delivery framework. A user gives a controller an outcome; executors discover the real environment, agree the scope, build a usable version, obtain acceptance, get it reviewed and finish the authorised delivery. Source, decisions, evidence and the next action survive any change of chat, model, harness, environment or controller.

The normal coding workflow is **G0 Discuss/Discovery → G1 Builder, including UAT → G2 Review**. It is the default Shipping Law unless the user specifies another workflow. Every new task, repository or environment starts with G0; only LIGHT edits and fixes inside an already-discovered task skip it. Otherwise the risk tier of the changed paths (RISKY, NORMAL or LIGHT, from the risk-tier script in the global rules) sets only the depth of UAT and review. Routine, already-authorised work proceeds without repeated permission questions. Track builder readiness, UAT, review, custody, integration, publication, installation, Core release and parent completion separately.

| Completion | Required result |
|---|---|
| A milestone | Its agreed observable outcome, with evidence. A checkpoint is not completion. |
| A Core release | The approved Core works in the agreed environment, is accepted, passes the review its tier requires, and is integrated and installed with custody and recovery working. |
| The programme parent | Every committed obligation, in flight or queued, is done or disposed of by the user. |

Neither record neatness nor an optional idea is a hidden prerequisite for shipping, and no paper contract, synthetic replay or green CI substitutes for the usable result.

## 2. Authority and adoption

This contract replaces conflicting user-owned Toolkit process requirements for this programme, preserving higher-priority instructions, native permissions, secret handling and controls on consequential effects. A repository document never manufactures an owner approval a host recognises. Other repositories keep their own bindings. Old gate names describe historical work; never relabel an old review as the final G2, reset exhausted unsafe operations or erase a denial.

## 3. In flight and the queue

Every open outcome is committed or optional, with one stable child issue per coherent outcome. Do not create container issues for the groups. Where an outcome sits is worked out from its progress, never set by hand:

| Group | Meaning | Admission |
|---|---|---|
| In flight | Started work, as `WORKING · IN PROGRESS` while it has live work: a session at work on it (a checkpoint, a launch or a sign of its chat in the last 3 hours, a return still being handed off, or an agent UAT started in the last day), a live gate assignment (assigned or active with its session not recorded closed, a quiet one included), its own pull request open in checks, review or landing, or its sign-off due (every row done and only the owner's UAT, a release, an owner step or the close left, with 0 lanes), `BLOCKED` while a readable prerequisite is unmet or the owner owes a decision, `ON HOLD` while it is on hold or set back to planned, else `NEXT UP` with its reason (rows still open and nothing running: it waits only for a free slot or its next step). A free slot never takes a task on hold. A started task never goes back to the queue. The complete usable release currently approved, with its necessary security, privacy, integrity and recovery floor. | The user agrees the outcome; routine means are delegated. |
| Queued | Every open outcome not started yet (no gate ran, no PR open, no row ticked), in one queue by queue number; the lowest number that can start is taken next. A planned release has a name, not a version number; the version is taken when it merges, and it does not change the group. | The user agrees new material capabilities and the order rules below. |

Optional work the user keeps has a queue number like any other task. Committed work is not optional: anything uncommitted is closed with its reason or kept as optional by the user. A clarification may join the current release; a material addition is proposed with its effect on the finish line.

### One queue in work order

Every open task has one fixed queue number, a plain whole number with the lowest first. The queue number is the only order work is taken in: no priority, size or status goes ahead of it, only a task an earlier start had to skip (Out of order, below).

- **Who sets it:** only the controller gives or changes a number, with one command that records why: `programme.cjs number --set <task>=<number>[,...] --reason <why>` (`--shift` moves the tasks in the way to the next number free). No sweep, refresh, setup or takeover ever does.
- **When the owner agrees first:** the controller gives a new task its first number by itself. It changes a number an open task already has, those `--shift` moves included, only after the owner agreed, and names that agreement in `--reason`.
- **How long it lasts:** a task keeps its number until it closes, whether it is at work, on hold, blocked or waiting.
- **Never shared:** two open tasks never have the same number of 1 or more; the command refuses it.
- **Queue 0:** urgent work, such as CI speed work and dependency updates, holds queue 0 (`number --set <task>=0`). Several tasks may hold it, ahead of every other number, the oldest filed first. Any other number takes a task off it. Older Toolkit copies cannot read it, so the command refuses 0 until the binding's `min_toolkit` reaches the release that reads it: raise `min_toolkit` first, then set the number.
- **New tasks:** a task the sweep finds has no number. It shows none, is never picked, and waits for the controller to place it.
- **What is taken next:** every free lane takes the lowest number that can start, after any task an earlier start skipped because no chat could open for it; of two tasks sharing a number, the lower issue number goes first. A task already at work keeps its place and takes another conflict-free slice beside its running one, as many as it has, before the next number. A task that cannot start (a listed blocker, an unfinished task its `after` names, its own pull request waiting, or a next step that is the controller's own) is skipped and keeps its number. A gate already running is never stopped for a lower number, and no lane belongs to a task: after each pull request the next free lane goes to the top of the queue again.
- **Out of order:** `programme.cjs assign` refuses a new plan or build (`QUEUE_ORDER`) while any task with a lower number has open rows and is not blocked, on hold or waiting on the owner (an owner's test as its only open row is such a wait), at work or not, and names every such task at once with the command to run again. So lanes fill the first task, then the second, and a lane that frees goes back to the first one that can take more. Start the next build of the first task named, record a readable blocker on it or put it on hold (a task with no number is told to get one with `number --set`). Where it can take no more lanes now, say what holds its open rows with `--queue-full "<task>=<choice>, <choice>; <task>=<choice>"`. The choices, which the refusal lists with an example, are the files of a build or pull request, a pull request to land, a build at work there, a release, day or number of pushes, and the owner's answer; together they cover every open row. A build or pull request named must be at work or open. The gate log keeps the answer and `show --queue` shows it. Only the controller knows which builds a task still has, so Toolkit asks and keeps no list of them. That a task has no chat open yet is none of the choices: open its chat first. Where none can open before the lane would stand empty, `--queue-no-chat "<task>,<task>"` lets the start through, and each task named is owed the next free lane, ahead of every number but 0, until its own next plan or build starts and gets a chat. Where the owner ordered the start ahead of it, `--queue-skip <the owner's decision record ID>` lets it through and the gate log keeps that ID. Reviews, fix rounds, urgent work (queue 0) and a successor of a same-role gate still at work are never asked; a plan or build after a returned gate, or over another role's gate, is new work and is.
- **The page:** the programme graph lists every open task in one list by queue number, lowest first, whatever its status, then the latest finished ones. Every open task shows its number, blocked ones too. Native sub-issues follow the same order.
- **Missing or shared numbers:** `QUEUE_NUMBER_DUE` names every open task with no number or a shared one, with the command that sets it. The sweep raises it; the once-a-day controller check and the controller takeover each read the live task list themselves (`programme.cjs number --check`), so a missed sweep hides nothing. The controller settles it, asking the owner only where an open task's number must change, and a takeover is not done while it is open.
- **Dependencies:** tasks whose `after` lists wait for each other in a loop raise `DEPENDENCY_CYCLE`, and those entries are set aside until the controller removes the wrong one.
- **Explain:** `programme.cjs show --queue` prints, read-only, every open task by its number, with its status and whether it can start.

**Lanes.** A free lane starts the lowest queue number that can start, after any task owed the next one (Out of order, above).

- A live lane is one pull request's cycle, whichever task it is on: a G0 plan until it returns, or a build from its G1 assignment through CI, its reviews and fix rounds and the owner's merge until its pull request merges or closes. Each open pull request is one lane, on the task whose build or review worked on it, though two tasks may track it. A review, fix round or successor inside a cycle takes no lane, and the controller takes none. The cap is the owner's setting, 1 to 9 and 9 by default; at the cap a new plan or build waits, and nothing running is stopped: over a lowered cap every running cycle goes on and no new one starts until fewer run.
- Only a prerequisite on another task sets a started task aside, recorded on the task as a readable blocker. Its lane goes to the next task in queue order; once that prerequisite clears, it takes a free lane by its queue number like any other task. At the lane cap the refusal names where the next free lane goes.
- On a task, first fix a red CI result or a failed G2, then run the G2 or recheck of a built PR, then take the task's next step.
- A new ask from the user takes the queue number the controller gives it: number 1 when the owner says it must start first, which is the agreement for the numbers that shift. A small fix joins the lane's next slice.
- A ready PR holds its own task's next build until it lands, and at 9 open task PRs (counting builds with no PR yet, and leaving out the work of a task that another open task blocks) new builds wait; builds on other tasks, G0 planning, G2 reviews and fix rounds carry on. `programme.cjs assign` enforces both, with no override. Each free build slot below that cap is owed work: the turn-end owed check says to fill the free slots from the lowest queue number that can start, a task already at work first for another conflict-free slice, leaving out a task whose own ready PR waits to land. A merge train takes at most 9 members.
- Rechecks of failed PRs come before new builds on the same task. From a PR's second G2 round only a proved High or a known material shipping-floor defect holds it; other open Mediums and Lows are sorted as Follow-ups below says (gate rules' round cap). The merge train keeps its own lane and never waits.

**Lean children.** Reuse first is hard: a task or finding goes on its area's open child, and a new child needs a `Nearest child:` line naming the closest open child and why it does not fit. Every task page has one shape: under `# TASK`, `## WHY` with PROBLEM, FIX and IF WE SKIP, then `## DONE WHEN` with its rows, `Not planned yet.` until rows and a plan are set, and the `Nearest child:` line; no PLAN part, since the plan lives in the evidence store. `programme.cjs file` files a task in that shape (it refuses a missing part, a PLAN part, closing words, a secret, personal data and an open task of the same title) and links it under the parent, and the sweep raises `PAGE_SHAPE` for an open page that lacks a part. The one rolling polish child (title starts `Polish`, at most 8 rows) takes only leftovers from closed tasks; it ships as one batched PR when full and closes, and a fresh one opens. Where governance is on, the sweep raises the stale-work net as findings the controller answers: merged children to judge against their DONE WHEN (`TASK_MERGED_OPEN`; it closes the ones it judges done itself), closes that need the owner's OK after agent UAT (`OWNER_OK_CLOSE`), pages that lack a fixed part or a `Nearest child:` line (`PAGE_SHAPE`), closed parents holding open work (`CLOSED_PARENT_OPEN_CHILD`), children kept open on purpose that nothing has worked for six hours (`TASK_MERGED_OPEN`), unticked rows (`ROWS_UNTICKED`, `CLOSED_ROWS_UNTICKED`) and a full or over-cap polish child (`POLISH_CAP`). The controller asks the owner only for a close that needs their OK (a duplicate, an obsolete child or an owner-OK close), in its next ask. Finished children leave the parent's native sub-issues on their own wherever governance is on, with a back link kept on the graph.

**Follow-ups stay on their task.** Sort every review finding and UAT nit once:

- **Fix now:** real, likely and small: fixed in the PR before merge, with a short recheck.
- **Row:** real, likely and bigger, with the same goal: a new row on the same task, taken by its next slice. At most 3 rows are added after the plan is confirmed; a 4th goes to the owner to decide, else it is accepted.
- **Accept:** rare or theoretical: one line of accepted risk in the review record, with no row and no task. An accepted risk never reopens the task. A row the owner chooses to park instead of fix moves to the task page's `## ACCEPTED KNOWN LIMITS` section, right after DONE WHEN, only with the owner's answer: each entry there names the owner's record comment on that task (`Approved: <record ID> (<link>)`) and the doc line that writes the limit down (`Doc: <path>.md#<anchor>`). An entry that holds never blocks closing the task and is never a DONE WHEN row; one that does not, or whose record is not the owner's, counts as an open row, and the programme sweep holds the close for it.
- **New task:** a different area or files, its own design, a blocker outside the task, or a task already closed.

A G2 marks each Low it lists: `then=fix` for a real defect in new code (fixed in round 1 by the builder), `then=text` for a pull request body or wording Low (fixed by the controller, ticked as a row) and `then=row` for the rest (a row). Round 1 Mediums are fixed now; from round 2 the round cap rows every finding except a proved High or a known material shipping-floor defect, which still blocks. Row and text Lows hold the merge until rowed, whichever round lands it (gate rules, G2 review and Round cap).

A finding is likely only with a concrete trigger: seen in practice, or on a normal everyday path. A task closes when its rows, the few added ones included, are met.

**What enforces it.** In a repository with an enabled programme, the reconciler draws every open task in one list by queue number on every pass, and orders the native sub-issues the same way. Work-queue findings flag a started task that nothing moves (`TASK_IDLE`, `TASK_MERGED_OPEN`), until the controller records what it waits on, or an owed agent UAT that has not started; each is answered by acting or disposed with a reason, never acknowledged. Which number a task gets stays the controller's judgement.

## 4. Where the plan and milestones live

The programme parent is the current index: the Core outcome, children, milestone order, acceptance, position, decisions and the sorted catalogue. Each child holds its acceptance, checklist, evidence, checkpoint, blockers and next action. Roles, milestones, commits and sessions create no issues; the default milestone is one coherent outcome child. After a material change, regenerate the parent with the tasks in flight, then the queue, each by queue number, preserving concurrent edits or reporting a precise conflict.

The programme reconciler owns state, hierarchy, projections and CURRENT. Its acceptance: native relations match canonical state; dependencies never reparent; reclassification keeps identity and scope; graph and roadmap share one revision; child and PR data agree; stale projections are detected; history stays accurate; and G1 continuation creates no gate, duplicate child or false finality.

Parent completion means every native child and descendant is closed, including optional and uncatalogued children. Catalogue status alone cannot complete the parent. Governance being on in the merged binding lets the fenced refresh reopen an incomplete parent and complete an open parent whose non-empty native tree is entirely closed. Unknown reads hold the change; an empty tree stays open. Completion or repair happens on the next successful refresh or sweep, with no immediate or overnight guarantee. Child acceptance and user testing stay unchanged.

## 5. G0 Discuss, Discovery and planning

**G0.Discuss: mandatory consideration, conditional discussion.** Before discovery, the same G0 main agent considers the proposed goal and approach. If it identifies a material alternative, disagreement or question that needs resolution, it returns it to the accountable controller for discussion and agreement before proceeding with the affected work. If it agrees and the scope is clear, it proceeds directly with discovery without a forced extra turn. Routine technical decisions remain with the strong lead. It must not choose an unresolved direction autonomously or manufacture a debate. This is a step within G0, using the same main agent and exact stack-selected model/effort binding as G0.Discovery; it creates no separate gate, standing peer agent or additional model route.

After discovery, G0 records the evidence and recommended direction in the current release brief. Resolve material deviations from the agreed goal or approach before G1, through discussion and agreement within existing authority. When the direction remains within approved scope and current authority, continue already-authorised G1 without renewed semantic approval. Preserve the actual G0-to-G1 role/context handoff. Genuine owner boundaries, including material scope, trust, security, risk, spend, consent or acceptance changes, remain owner decisions.

G0 is a strong reasoning lead. It walks the real happy path and checks the actual stack, environments, installed instructions, dependencies, credentials **by reference** and existing work; a repository-only guess is not enough when the outcome depends on a deployed app or native harness. The release brief holds the outcome, commitments, milestones, host matrix, acceptance and UAT path, risk tier, unknowns, evidence store, authorised effects, selected stack and next builder action. G0 asks the user only about an unresolved material choice, missing access or a scope change. It splits the work into small slices, one reviewable PR each, and writes each slice's acceptance tests (action, expected result, test file) so G1 builds against them.

**Frozen supported profile.** Before final review, that existing release brief binds, for each approved host: supported OS, runtime, provider, model and effort; executable and install locations and their protection assumptions; native trust, hook and plugin loading; authoritative entrypoints and alternate invocation paths; credential references; data and effect targets; principals and permissions; threat boundaries; acceptance criteria; available positive and negative evidence; explicitly unsupported states; and rollback. This is part of existing G0/G1 work, not a new gate. Actual source, UAT and installed state must match it. It records the approved host matrix as approved; only the owner can reduce supported hosts.

## 6. G1 Builder, integration and UAT

G1 receives the whole approved scope, builds and integrates it, runs meaningful tests, demonstrates it and resolves ordinary UAT feedback and defects without another admission. The user owns the outcome, material scope and acceptance; the builder owns the plan within them and never silently changes scope, trust boundaries, paid services, destructive effects or acceptance. Design follows the gate rules' building policy, every change follows the global change-local hygiene law, and work finishes before stopping as the global Shipping section says. Before asking for review, the builder self-checks its diff against the gate rules' G2 review section in the same session, fixes what it finds and notes the result in the PR; this is not a review and replaces none.

G1 reaches the actual consumer boundary: mocks never prove an installation or operation they did not exercise, and it reports what ran, failed and was not exercised. UAT depth follows the tier and the gate rules' UAT section: at every tier that needs UAT, agent UAT runs first on the real installed hosts, through every step a tool reaches (the Chrome plugin, computer use or Remote Control on the owner's computer), and owner UAT gets only the remaining final-product steps, once every agent step is green at that build, each with why no tool reaches it and a link to the agent UAT. A pull request that asks the owner (`UAT: OWNER_TEST_NEEDED`) carries one `Agent UAT: PASSED (<evidence>)` line, which `toolkit-pr-body.cjs` checks; owner UAT otherwise runs when the user's surface changes. User acceptance covers only the final product: features the user runs and sees, such as hook setup in Codex or Claude Code, a quote run or a design run. Internals (governance, programme state, gate plumbing) and everything CI (Windows runners included), automated tests, G2 review and agent UAT prove are accepted objectively and listed beside the owner steps with the passing check that covers it; when no final-product step changed, UAT is recorded as not required. Silence is not approval. Owner UAT runs after the merge, on the installed build, and never holds it; the task stays open until the owner passes it (gate rules).

## 7. Context and fresh sessions

There is no handover packet: state lives in the pushed branch, the PR or brief, the programme comments and the evidence store, so a controller or executor can be switched at any time (section 16). G0.Discuss and G0.Discovery may reuse the same G0 session because discussion depends on the goal and discovery findings. This does not remove the fresh-context boundary between G0 and G1 or any independent final-review requirement. Fresh executor contexts are mandatory between G0 and G1, for initial G2 and at the other renewal boundaries in the gate rules, which also hold checkpoints and successor launch.

## 8. G2 Review and finding disposition

G2 starts after G1's working version is accepted; user UAT follows the merge. Review depth follows the risk tier: RISKY work gets the full G2, NORMAL one independent review and LIGHT the builder's diff read. G2 uses fresh independent reviewer contexts, the actual candidate, the complete approved scope and its evidence. G2 does not spawn subagents. Every assigned reviewer independently reviews the complete approved scope and implementation, with execution, evidence, installation, authority, security, privacy and recovery; reviewers never split scope from execution. The selected stack fixes the set (section 10), and the gate rules hold launch ownership, delta reviews and rechecks. Rechecks after a FAIL are scope-locked to the fix, and from a PR's second round only a proved High or a known material shipping-floor defect blocks (the gate rules' round cap).

| Disposition | Required explanation and action |
|---|---|
| Current ship blocker (High or Medium) | The criterion or safety invariant broken, the failing test or trace proving it (an unproven Medium is a follow-up; an unproven High goes to the owner), and the smallest fix. |
| Follow-up (Low) | The added protection and why acceptance still holds: fixed now in the PR, a row on the same task, an accepted risk or a new task (section 3, Follow-ups stay on their task). |
| Optional (Low) | The new optional outcome and its place in the queue; never silently added to the Core. |
| Unsupported or duplicate | The evidence problem or the existing finding. |

**Bounded adversarial security review.** G2 reviews against the section 5 frozen supported profile and the agreed invariants, and stays adversarial on every reachable path inside it. A security finding blocks Core when a plausible supported-path trace violates an existing acceptance or safety invariant, or proves critical required evidence absent; record the concrete setup, attacker capability, reproduction or trace, consequence and minimum correction. An unsupported arbitrary layout or extra execution surface does not by itself create Core scope, and a newly proposed environment, feature or threat goes to the owner for classification before adoption. A genuinely serious reachable issue found late still blocks, even when an earlier review missed it. When a finding demonstrates a family of related reachable bypasses, G1 inventories every material entrypoint for that invariant inside the frozen profile and fixes the family once, with positive and negative controls, rather than one bypass per cycle. The fresh recheck covers the fix commits, the corrected families and findings they close, dependent invariants and new real host evidence, and widens to the cumulative diff only where a fix changes code beyond those findings. It does not restart discovery, rescan the whole product by default, add reviewers or open unbounded follow-up work, and it preserves any genuinely new security finding without manufacturing an extra gate.

## 9. Consequential boundaries

Live permission-controlling instructions, destructive migration, privileged production changes and irreversible publication need authority, exact scope, recovery and a narrow pre-effect check before their real effects. Build and test candidates in isolation with host controls intact, activate only the reviewed candidate and read back installed files, hooks, versions and entry points. A design challenge is exceptional, never a routine fourth role. Merge, installation and activation authority are recorded separately; one never implies another.

## 10. Model and subagent bindings

The central named stack registry is the sole source of model and effort choices. Every consumer resolves an explicitly selected stack and role against its pinned registry revision, with no competing choice, default or silent fallback, and a new revision is adopted deliberately. When selection is missing, the controller asks once **and holds dependent execution**, and launch admission enforces the hold without the hook. Launch ownership and route proof are in the gate rules.

| Selected stack | G0 lead | G1 lead | Design challenge | Final G2 set |
|---|---|---|---|---|
| `owner-gpt` | Astra 6.3 XHigh | Sol 6.2 High | Sol 6.2 XHigh | One Sol 6.2 XHigh review |
| `owner-claude` | Opus 5.6 XHigh | Opus 5.6 High | Opus 5.6 XHigh | One Opus 5.6 XHigh review |

This table projects the registry. A G0 starts at its controller's effort and is raised to XHigh after a READY-only first turn, as a G2 is. When the registry moves a pin, it keeps the old one in its `retired` list with an end time: until then a gate whose brief names the old pin and that runs on it passes its route check and its stamp boards, so gates already running finish on it, while every new launch takes the new pin. G0.Discuss resolves to the same selected lead binding as G0.Discovery, with no separate registry role or hardcoded provider/model. Helpers are not in the registry: a lead sets each one's model and effort under the cost rule (`agent-cost-control`), strictly cheaper than itself. Helpers are leaves: no recursive delegation, scope approval, gate dispatch or final acceptance. An absent exact route is reported, never substituted. A gatekeeper is no registry role: it is a launcher session on the mid tier at medium effort under the cost-control ladder, and the controller rules say what it may do.

## 11. Controller and executor responsibilities

The controller owns the user relationship, material scope decisions, release order, assignment, review routing, conflicting authority and writers, finding disputes and confirming completion. The executor owns investigation, implementation, leaf delegation, tests, UAT-ready delivery, ordinary corrections, publishing its own progress and evidence, and keeping the PR or brief current. Do not route mechanical edits or uploads through the controller.

## 12. Approval provenance and diagnosis

Before editing policy, find the layer that denied an operation: instructions, hooks, launch settings, host approval policy, connector scope, sandbox, network or delegation. Standing authority names owner, destination, purpose, operations, data boundaries and cleanup, and reaches the host through its supported mechanism, never through an emphatic assistant-written claim. When a platform needs a direct owner action, explain it once, keep the operation pending and do independent work; never weaken native controls or switch routes to evade a denial.

## 13. Private evidence and cleanup

Work in the assigned environment, secret-scan and upload the needed evidence to the **already-selected private store**, read it back, delete eligible scratch once its report and kept evidence are stored and read back, and keep the PR, brief or programme comment current. When no store has been selected, discuss the choice once and recommend a private `TRANSPORT-*` Git repository by default. The user's selection of another supported private backend takes precedence over that recommendation, and a capability that backend lacks is a backend-specific HOLD, not a reason to switch.

In a Git store the commit is the manifest, and a successful push plus one fetch is the read-back. Archive once, at gate end; keep run streams only for a FAIL or a disputed verdict. There is no expiry clock, pin or cleanup ledger. If transfer fails, report custody pending and keep the local material. Never delete the only copy, user data, active or UAT resources or unresolved evidence. Git cleanup is an ordinary non-force commit and never removes history; another backend uses its own supported capability or holds the cleanup.

## 14. Installation and supported surfaces

Native plugins target Codex and Claude Code; Antigravity gets a portable skills copy only. The registry ships no mixed stack and does not supply automated cross-host gate launches: each shipped stack keeps one provider for discovery, building and review. A decision that names a removed mixed stack is refused. The gatekeeper may launch the other harness through its CLI with model and effort pinned and route proof from that CLI's own launch record; launcher and hook enforcement are not supplied here. Existing selections keep their captured revision until explicit adoption.

Before inference by an automation-launched agent or helper, deterministically enforce the requested-helper permission, the selected profile and pinned revision, the effective provider, model and effort, and native inheritance and overrides; leaves and G2 cannot delegate. These checks never lock a human's manually selected first-layer model or effort (section 10). Use the host's blocking parent PreToolUse path; a child hook or SubagentStart alone is insufficient.

Per host path, qualify the correct route and each wrong-route, guard-failure, missing-hook, malformed-config, post-check-change, resume, alternate-entry and delegation negative; a request that escapes the guard fails even when something downstream stops it. Installed proof checks effective instructions, hooks, route and caches, and a new session must receive the current instructions.

A fail-open host requires an enforceable launcher or a disabled uncontrolled helper path. An unenforceable exact helper path is UNQUALIFIED and cannot be used uncontrolled; direct strong-lead work is the allowed exception. Host PASS requires correct-route execution, wrong-route prevention and failure-resilience proof; documentation, a copied plugin or unit tests alone do not qualify a host. Remove stale Toolkit-owned plugin, cache or staging copies only after the new active version is proved.

## 15. Security and operational commitments

Parent completion rechecks every native descendant with full planning and final walks before the fenced close. Hooks and CI may trust zero child summaries; stale summaries remain a known gap there. Local closure checks use a default-deny command reader: guarded writes hidden in assignments, unknown wrappers or unreadable Start-Process arguments refuse by name, including a brace or equals sign attached to gh and command words taken from variables, while quoted examples and listed data commands stay data. The reader skips PowerShell's stop-parsing word and block comments; it reads words, not all shell syntax. The Projects skill lists the accepted shell gaps. Unmatched merge commands refuse before approval consumption and keep their approval. Local closure checks refuse unreadable gh state; cloud unknowns are advisory and required CI remains the backstop. Update every computer together when a binding enables parent lifecycle: older readers reject that binding and pending lifecycle intents, holding governed work until updated. Codex code-mode nested shell calls reach the hook as Bash. In one earlier Codex test the outer JavaScript cell reached no hook; the capture planned to re-measure that on Codex 0.166 did not run, so it stays an accepted delivery gap and a fixed row of the controller's release-batch real-host smoke until it runs. Codex gates hold until the installed hook-state check passes, including after plugin updates that revoke approval.

Every Core includes the security, privacy, integrity and recovery its effects need, checked locally with evidence-backed findings. Security scanning, secret references, external-operation authority, backup and restore, deployment and rollback, and host-service capabilities remain programme outcomes in the parent catalogue.

## 16. Switching controllers and executors

Every explicitly appointed controller runs the [takeover journey](agent-playbooks/controller-takeover.md): probe capabilities, follow the generic steps, then applicable harness extras. It covers binding, custody and governance-gated checks; one command proves that the old controller stopped, posts the record and claims, and names the Toolkit versions and one refresh action. The claim leaves open steps, and new plans and builds start after the last one is settled. A new executor continues from durable state and its brief. Reconcile uncertain effects and active writers first.

## 17. Canonical implementation surfaces

The controller procedure and repo map, the agent rules, the stack registry and resolver, the control plane and reconciler, setup and hooks, and tests with generated payloads each own their part, as the repo map lists. Never hand-edit a generated block; edit its source and run its sync.

## 18. Core acceptance matrix

The release brief binds each row to exact sources, environments and evidence.

| Criterion | Demonstration required |
|---|---|
| Complete scoped outcome | One usable governed workflow with its approved host coverage, from real discovery of the actual stack. |
| G0 consideration and discussion | Section 5's discussion and continuation rules hold in a real run: a material question returns to the controller, a clear scope proceeds without an extra turn, and approved direction continues into a fresh G1. |
| Strong roles | Pinned launcher routes from the selected stack, leaf helpers, G2 with no subagents, no silent fallback, and a missing selection that asks once and holds dependent launch. |
| Continuous delivery | Planned G1 segment completion alone checkpoints and continues the approved whole-phase Core in the same session; actual required renewal and fresh independent review remain binding, and a genuine HOLD blocks only its dependent steps. |
| Portable recovery and programme truth | A fresh consumer recovers source, state, evidence and next action from durable state alone; the parent stays sorted and section 4's cases pass with real readback. |
| Standing authority and custody | Routine writes run without repeated approval; upload, read-back and cleanup protect the only copy, active and UAT resources, tested on disposable fixtures for drift, races, interrupted deletion and a producer crash. |
| Source and installed authority | The isolated, reviewed candidate is promoted deliberately, and a fresh session shows matching instructions, hooks and version. |
| Independent assurance | Every member of the selected set reviews the complete scope with exact candidate and route identity. Missing, duplicate, stale or wrong-route automated returns cannot complete the set; an owner's manually selected reviewer model and effort are recorded as actual and are not wrong-route solely for differing from the stack. |
| Security review boundary | The release brief freezes the supported profile for each approved host before final review, and G2 is adversarial on every reachable path within it. Ship status keeps source-green, owner UAT, the native qualified host matrix, merge/install/activation authority and installed proof separate. A genuine host-unavailable HOLD is neither product-red nor success; only the owner may choose a reduced supported release, with residual hosts tracked in the release brief's host matrix, which the controller carries to the next release. |

Test the actual supported controller/launcher continuation path when section 7 requires renewal, with a harmless segment and consumer readback:

| Case | Required observation and expected result |
|---|---|
| 1. Required renewal at a completed segment | An actual section 7 renewal trigger, verified checkpoint, stopped old writer, satisfied dependencies and an already-authorised next segment cause exactly one successor, with no owner prompt. |
| 2. Successor already active or launch ambiguous | Reuse the matching successor; reconcile ambiguity before any retry. |
| 3. Lost controller session | Recover durable state and resume without replaying effects. |
| 4. Valid failing checkpoint | Renew only when section 7 requires it, into authorised repair/validation when safe. |
| 5. Genuine permission hold | No dependent effect until permitted; independent work continues. |

## 19. Running a delivery

1. Read the brief, this contract and the parent plan; resolve only changed evidence.
2. Establish a single writer, run G0 against the actual environment and name the risk tier.
3. Launch one G1 for the complete scope through a launcher that enforces the exact pinned-stack route for the role, not a prompt that merely names it.
4. Get the agent UAT and review the tier requires, return genuine blockers as one correction, then complete the authorised merge, the release batch's real-host round, the owner's UAT on the installed build, activation and installed proof.

## 20. History

The dated owner decisions, launch reconciliation, the bounded evidence-integrity evaluation and the earlier retention clocks behind this contract are in git history at commit `1a64367`, with a copy in the Toolkit evidence store. History is evidence, never a competing current instruction.
