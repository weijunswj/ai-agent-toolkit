---
name: agent-cost-control
description: Use before starting any subagent, helper agent or spawned thread, and when setting up or reviewing any scheduled task, routine, loop, automation, helper agent, subagent, spawned thread or workflow step that calls a model, when choosing its model or effort, or when agent usage costs too much. Picks the cheapest model tier and effort that can do the job, records every raise with its reason, and keeps long-running threads short by rotating them with handoff files. Planning, build and review sessions keep the routes their own workflow rules pin; the helpers they start follow the cost rule here.
---

# Agent Cost Control

Every automation and every non-gate worker starts on the cheapest model and effort that can do its job, set on purpose, never inherited from a default. Going higher needs a written reason. Works in any harness and with any model vendor.

## Ladder

| Step | Tier | Effort | Fits |
| --- | --- | --- | --- |
| 1 | Small | medium | Checks, sweeps, reminders, status reads, record keeping, anything someone verifies before acting on it |
| 2 | Mid | medium | Summaries across many sources, triage, drafting, routine non-gate helper work, tasks that drive automatic changes elsewhere |
| 3 | Top | high | Verdicts people act on without rechecking: vets, reviews, licence or security calls, decisions of the coordinating session |

- **Medium is the floor.** Never pick the lowest effort a host offers; it skips checks on multi-step work. Where "medium" does not exist, use the closest setting above the lowest.
- **Set both, every time:** the model tier and the effort, in the place the host reads them (table below). A host with no effort setting gets the model alone and a note in the task saying "effort: not settable here", which the agent setting it up also lists in its report (Output) as a host limit, not a gap.
- **Planning, build and review sessions are outside the ladder.** Those sessions and their reviewers keep the models, effort and routes that the repository's own workflow rules pin. The helpers a planning or build lead launches are on it: they follow the default helper ladder and the cost rule below.
- **A batch-merge lane is on the ladder.** Building, verifying and landing a batch merge is mechanical and needs no planning or build session: step 1 (small, medium). It never resolves a conflict or edits code; it ejects the member and that member's builder fixes it.
- **A gatekeeper is on the ladder.** A session that only starts gate runs, waits and relays their reports is no gate: it runs at step 2 (mid, medium), never the small tier, and a raise needs its written reason.

## Before you start a subagent

Read this before starting any subagent, helper agent or spawned thread: once per chat, and again after the chat's context is compacted.

- **Worth it?** Start one only for separable work that saves wall time (it runs while you do something else) or keeps a large read out of your own context. A handful of tool calls, or a lookup whose target you already know, you do yourself.
- **Cheapest route:** pick the cheapest tier and effort on the ladder that can do the job and set both on the launch. A launch that sets neither inherits your own route.
- **Default helper ladder:** the Small tier for lookups, inventories and "where is X used"; the Mid tier for bounded code or tests and for summarising long reads; never the Top tier as a helper: work that needs it, you do yourself.
- **Full brief:** fetch the data it needs first and put it in the brief, with the files, the scope and what done looks like, so it does not repeat your reads.
- **Cheaper, or approved:** cheaper means a lower tier at any effort short of the maximum, or the same tier at a lower effort. Anything else (the same route, a higher tier or effort, any maximum effort, or a launch that inherits your route) needs approval first, from the person or session that assigned your work, or the user. Say why it is worth the cost.
- **Nesting:** a subagent that starts another applies the same test against its own route, so work only gets cheaper going down. A helper given no launch tool stays a leaf.
- **Helpers do not publish:** a helper never writes records, issues, pull requests or evidence, and never pushes; the session that started it does those.
- **Host checks:** a host may require this section to be read before a launch, and may ask before any launch that is not cheaper, or refuse it where nobody is there to answer; follow the fix its message names.
- **In a gate run nothing is asked:** a planning or build session, one a launcher marked or, where the host's launch check reads briefs, one whose first message declares a gate (a `Gate:` line naming one, with a `Route:` line outside a spawn relay), has a launch that is not cheaper refused, so do that work yourself. Review sessions start no helpers.

## Raising and lowering

- A step up needs one written reason, kept where the setting lives (the task prompt, the brief, the agent file or the workflow notes): it missed a check or got a fact wrong at the lower step (name the run); its output is a verdict people act on without rechecking; it carries security, licence, money or irreversible effects; or its input is too large or ambiguous for the smaller model (say what).
- **Raise straight away when output falls short.** When the coordinating session sees a missed check, a wrong fact or a shallow review, it proposes the next step up at once, naming the task or thread, the run that fell short and the new model or effort. A task changes at its next rebuild; a non-gate thread is restarted on the new step.
- **Raises survive rebuilds.** Record each raise beside the task's record (`raised <tier>/<effort> <YYYY-MM-DD>: <reason>`). A rebuild or template update uses the higher of the template and the recorded raise, for model and effort separately, and never lowers it; only the owner or the coordinating session removes a raise.
- **Step down** after about a week of clean runs at a raised step with no reason left: try one step lower.

## Where the setting lives

Model names change often: confirm the current names in the host before using them.

| Host | Small / Mid / Top | Model | Effort |
| --- | --- | --- | --- |
| n8n nodes, CI steps and other workflow model calls | the vendor's small, mid and top models | the node or step setting | the node or step setting; the reason for a raise goes in its notes or a comment beside it |

Host-specific model and effort settings, scheduled tasks on a computer and closing notes: [references/host-models.md](references/host-models.md).

A task that fires into a thread or session it is bound to runs on that thread's model and effort, not on what a task panel shows as its default. Start that thread on the task's tier, and check the served model in the run's own record.

## Threads and sessions

These apply to non-gate work. Planning, build and review sessions (including reviewers) follow the repository's own workflow rules for fresh context and recoverable work instead; the helpers they start do one task each and are not rotated.

- **One job per thread or session.** A finished thread is never reused for new work, even on the same topic: start a new one and link the old one.
- **Rotate long-lived workers automatically** (integrators, review runners, record keepers): after each milestone (a merge, a release, a finished review round). A compaction alone never rotates a thread: it carries on with its summary. The old thread writes a short handoff file (state, open items, ids, next step, under about 2 KB) where the next one can read it, the coordinating session starts a fresh thread on the same tier with a brief that points to that file, and the old one closes once its output is saved and relayed.
- **A scheduled run that messages another chat** uses the tool its host lets such a run use, which can differ from the one an opened chat uses. Name that tool in the task's own text, since every run starts fresh and would learn it from a refusal: [host-models.md](references/host-models.md#scheduled-tasks-on-a-computer).
- **Task home threads** are rebuilt with their task, never closed while the task fires into them: start the new home thread and task first, then delete the old task.
- **Never rotate the coordinating session's own thread.** In plain chats the user starts a fresh chat now and then.
- **Briefs point to files.** Link plans, handoffs and reports by path; never paste history or earlier thread text.
- **Closing:** a work thread closes as soon as its output is saved and relayed and nothing is open for it. A chat reply thread closes after 6 hours with no new messages, unless it holds an owner question or decision with no answer. A task's home thread is never closed while its task fires into it. Host skills, where a host has them, say which pass does the closing.

## Output

When setting up or reviewing an automation, report per item: its step and tier, model and effort as set, the raise reason when it sits above the step its job fits, and any gap (unset model, inherited default, effort below medium, raise without a reason). The agent that reported a gap fixes it the same turn, or hands it to the session that runs the gates (the owner where there is none) as an owed item with a due date.
