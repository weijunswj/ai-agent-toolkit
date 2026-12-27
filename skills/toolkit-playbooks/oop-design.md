# OOP Design

Use this playbook when writing or changing code in any repository, and when planning, validating or reviewing a code change. It holds the full design policy. The global rules' OOP x DRY principle and the gate rules' design policy point here.

## Why

Code organised around objects that own their state keeps each rule in one place and makes every dependency visible, so a change has one owner and a test can swap any dependency for a fake. Plug-ins written as adapters behind an interface slot in without touching shared code; plug-ins written as branches inside shared code spread through every file and make each new host, store or transport a rewrite. New work that brings its own copy of a part that is already there does the same harm more slowly: each copy is fixed, tested and read again, and one of them is always missed.

## Design policy

OOP x DRY by default.

- **Shared part first:** before writing a file, a class or a helper, look for the part that already does this kind of work (search for the verb, the file it reads and the message it prints) and build on it. When it almost fits, widen it for every caller rather than write a second one beside it.
- **Plug in, never inherit:** new work joins a shared part as a thing it is handed or a row in its table, never as a subclass of it.
- **No second copy:** code that does the same thing lives once, and so does each value. A value with an owner (a model name, a limit, a path) is asked for; a truly fixed one is written once as a named constant that every user imports.
- **The same rule, not a lookalike:** share two pieces when one change of the rule must change both. Two that only look alike today, and change for different reasons, stay apart; joining them makes every later change a flag.
- **Owner objects:** Give stateful or effectful behaviour (application, runtime, resource, persistence, workflow) a cohesive owner object with explicit constructor dependencies and methods that enforce its invariants and effect order, composed through narrow interfaces. Organise code around domain objects that own their state and rules (for example a task page, a row, a merge train, a setup step, an evidence store, a hook, a finding, a review verdict).
- **Interfaces for plug-ins:** an interface for each kind of plug-in the code supports (in Toolkit: host, store, GitHub transport and model route). Callers depend on the interface, never on one implementation.
- **Dependencies come in:** pass every dependency through the constructor (a file reader, a clock, a process runner, a store, a transport), so tests pass fakes that implement the same interface.
- **Value objects:** use small immutable value objects for SHAs, versions, issue references and rows, checked once where they are made.
- **Composition over inheritance:** build behaviour by holding collaborators, not by extending classes (an error type may extend the language's own).
- **Avoid:** no anemic objects, static-only classes, deep inheritance or hidden global state. No mutable state in module globals and no classes that only forward.
- **Functions where they fit:** Pure transformations, data definitions, predicates and stateless adapters may stay functions. Pure helpers stay plain functions as the objects' internals, inside or beside the object that uses them.
- **Thin shells:** CLI scripts are thin shells: they parse arguments, build the objects with their real dependencies, call one method and print the result.
- **Plug-in code stays in its adapter:** detection, paths, settings and wording for one plug-in live in that plug-in's adapter, never in a branch inside shared code. In Toolkit, the generic core never names a harness; each harness is one adapter behind the host interface.
- **Refactors:** Refactors keep public behaviour, approvals, independent readback, concurrency controls and recovery semantics.
- **Exceptions:** Record the boundary and reason for a consequential exception, and have planning, validation and every review check the actual state and effect owners and their dependency contracts, not class counts.
- **Other people's code:** Never refactor generated or third-party code as canonical source; keep its licences and provenance.

## Worked example

The job: stop a pull request from adding too much code in all. In Toolkit, a census already counted each file's lines and failed a file over its own limit.

- **Look first:** a search for "lines" finds the census, which lists the code files, counts them and reads its numbers from one contract file. A search for "verdict" finds the one reader each landing asks.
- **Build on it:** the new rule is one class, `GrowthCheck`, in the census's file. It is handed the census and the git reader through its constructor and counts nothing itself. The census runs it beside its other checks, and the landing's reader learns one more header line. A second script with its own line counter would have disagreed with the first one the day either changed.
- **One value, one place:** the 300 lines sit in the contract file, because a repository sets its own. The words `Over the size limit` never vary, so they are one named constant which the description check, the verdict writer and the landing all import.
- **What stays apart:** the limit per file and the limit per pull request both compare lines with a number, but they answer different questions and change for different reasons, so they are two checks over one count, not one check with a switch.
- **What the pull request says:** its `Built on` bullet names the census as the shared part, and says why `GrowthCheck` is new: the census reads one tree, and a pull request is the difference between two.

## Not covered, and why

- **Small pure calculations:** stay functions inside or beside their object, because they have no state to protect and are easiest to test as plain input and output.
- **Plain data:** JSON configs, schemas, contracts, fixtures and saved state stay data, turned into value objects at the edge, because other tools and people read it.
- **Generated and third-party code:** never refactored as source; change the generator instead, and keep the licence and pin of third-party code.
- **CLI entry scripts:** stay thin shells, because the logic lives in objects that are tested without a command line.
- **Tests:** stay step by step, with fakes that implement the real interfaces, because a test is easiest to read top to bottom.
- **Docs, skills, playbooks and hook config:** their text is not code, so the design policy does not apply to it; scripts a skill ships are code and follow the policy.

## Harness fence

In Toolkit, a CI check (`repo/scripts/check-harness-fence.cjs`, with its list in `repo/contracts/harness-fence.json`) keeps harness code out of generic files.

- **What fails:** a generic file that names a harness in code: in a name, string, template or regular expression, or on a code line of a PowerShell, shell or Python script. The output names the file, line and term. Comments and model ids do not count; a line inside a multi-line string (a here-string, heredoc or triple-quoted string) is text, so a `#` there is not a comment.
- **Moves:** a generic file that held harness code at the base fails when it moves to a test, third-party or other skipped path, or to a file the check does not read. Moved to an adapter path, it passes with a note, and the reviewer checks it holds only that harness's code. To move such a file into a skipped path, take its harness code out in an earlier change; the move fails in the same change.
- **What moves it cannot see:** it sees only the moves git pairs as a rename. A copy (the original kept or trimmed), a merge into an existing file, or a move with about half the file rewritten or added is not seen as a move. A deleted file that held harness code gets a note, and the reviewer checks where its code went; a copy whose original stays gets none.
- **What is not generic:** a harness's adapter (a file whose path names that harness, or a hook entry the hook scope file lists under one harness only), tests and third-party code.
- **The fix:** move the code into that harness's adapter, behind the host interface; when no adapter exists yet, add one.
- **The allowlist:** files that held harness code when the fence landed, each with its exact count, its reason and the issue that clears it. A count only goes down: when a change moves harness code out, it lowers the count to the number the check gives, and removes the entry at zero. A split or rename moves an allowance with `from`, never grows it.
- **Data, not harness code:** a literal that names a harness only as data (a detection list, a repository name) goes in `not_harness` with its exact text and reason, and the reviewer checks each new one.
- **Settings only narrow:** a new skip glob, a changed model id pattern or a new `not_harness` term fails when it stops counting a term the base counted in a file the base holds; on new text or a new file it leaves a note for the reviewer.

## Checks

- **Planning:** name the shared part the work builds on, and for each new file, class or kind why that part could not hold it. Name the owner object for each new piece of state or effect, its constructor dependencies and the interface each plug-in sits behind.
- **Building:** search for the shared part again before each new file, class or helper, since the plan may have missed one, and say what the change builds on in the pull request's `Built on` bullet. New plug-in code goes into that plug-in's adapter; when no adapter exists yet, add one rather than a branch in shared code.
- **Review:** search for the shared part yourself, and confirm the `Built on` bullet only when it is true: a second copy of code or of a value is a finding. Check the actual state and effect owners, their dependency contracts and where plug-in code sits, not how many classes the diff adds.
