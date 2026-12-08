# OOP Design

Use this playbook when writing or changing code in any repository, and when planning, validating or reviewing a code change. It holds the full design policy.

## Why

Code organised around objects that own their state keeps each rule in one place and makes every dependency visible, so a change has one owner and a test can swap any dependency for a fake. Plug-ins written as adapters behind an interface slot in without touching shared code; plug-ins written as branches inside shared code spread through every file and make each new host, store or transport a rewrite.

## Design policy

OOP by default.

- **Owner objects:** Give stateful or effectful behaviour (application, runtime, resource, persistence, workflow) a cohesive owner object with explicit constructor dependencies and methods that enforce its invariants and effect order, composed through narrow interfaces. Organise code around domain objects that own their state and rules (for example a task page, a row, a merge train, a setup step, an evidence store, a hook, a finding, a review verdict).
- **Interfaces for plug-ins:** an interface for each kind of plug-in the code supports (in Toolkit: host, store, GitHub transport and model route). Callers depend on the interface, never on one implementation.
- **Dependencies come in:** pass every dependency through the constructor (a file reader, a clock, a process runner, a store, a transport), so tests pass fakes that implement the same interface.
- **Value objects:** use small immutable value objects for SHAs, versions, issue references and rows, checked once where they are made.
- **Composition over inheritance:** build behaviour by holding collaborators, not by extending classes.
- **Avoid:** no anemic objects, static-only classes, deep inheritance or hidden global state. No mutable state in module globals and no classes that only forward.
- **Functions where they fit:** Pure transformations, data definitions, predicates and stateless adapters may stay functions. Pure helpers stay plain functions as the objects' internals, inside or beside the object that uses them.
- **Thin shells:** CLI scripts are thin shells: they parse arguments, build the objects with their real dependencies, call one method and print the result.
- **Plug-in code stays in its adapter:** detection, paths, settings and wording for one plug-in live in that plug-in's adapter, never in a branch inside shared code. In Toolkit, the generic core never names a harness; each harness is one adapter behind the host interface.
- **Refactors:** Refactors keep public behaviour, approvals, independent readback, concurrency controls and recovery semantics.
- **Exceptions:** Record the boundary and reason for a consequential exception, and have planning, validation and every review check the actual state and effect owners and their dependency contracts, not class counts.
- **Other people's code:** Never refactor generated or third-party code as canonical source; keep its licences and provenance.

## Not covered, and why

- **Small pure calculations:** stay functions inside or beside their object, because they have no state to protect and are easiest to test as plain input and output.
- **Plain data:** JSON configs, schemas, contracts, fixtures and saved state stay data, turned into value objects at the edge, because other tools and people read it.
- **Generated and third-party code:** never refactored as source; change the generator instead, and keep the licence and pin of third-party code.
- **CLI entry scripts:** stay thin shells, because the logic lives in objects that are tested without a command line.
- **Tests:** stay step by step, with fakes that implement the real interfaces, because a test is easiest to read top to bottom.
- **Docs, skills, playbooks and hook config:** their text is not code, so the design policy does not apply to it; scripts a skill ships are code and follow the policy.

## Checks

- **Planning:** name the owner object for each new piece of state or effect, its constructor dependencies and the interface each plug-in sits behind.
- **Building:** new plug-in code goes into that plug-in's adapter; when no adapter exists yet, add one rather than a branch in shared code.
- **Review:** check the actual state and effect owners, their dependency contracts and where plug-in code sits, not how many classes the diff adds.
