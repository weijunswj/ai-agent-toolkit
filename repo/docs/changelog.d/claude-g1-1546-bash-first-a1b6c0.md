Title: Simplest tool first, then Bash

### Added

- **Setup needs Bash and offers to install it:** `setup toolkit` looks for Bash, which comes with Git for Windows, before anything else. When it is missing, setup asks one question and, on the owner's yes, installs Git for Windows with Windows' own installer (`--install-git-bash`); then the owner restarts the app and says `setup toolkit` again. It does not finish without Bash, and never says it installed something it cannot find. It looks beside every Git on PATH, in the usual folders, where the app's own setting points, and in Git's own records, so a portable, per-user, Scoop or MSYS2 copy counts; the files that only start WSL do not.
- **A session start says when Bash is missing:** one line asks the owner to say `setup toolkit`. With Git still there the usual update runs; without it only the update is left out, and edited global rules are still put right. The safety checks do not need Bash and stay on.

### Changed

- **Simplest tool first:** the global rules now tell agents to use the app's own file tools or one plain command, then a small script in a language the repository already uses, then Bash, run directly. They never add a language or runtime for a script. PowerShell is only for a Windows job Bash cannot do and for commands the owner types, never a fallback.
- **Commands in the docs and skills are written for Bash.** PowerShell stays where a person types the command, and for the few Windows jobs Bash cannot do. The Windows command playbook gives Bash file reads, a port check with `netstat`, and `taskkill` options written with a dash, because Git Bash turns `/PID` into a file path. A test keeps new PowerShell blocks out.
