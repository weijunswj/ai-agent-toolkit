### Changed

- **A launch that holds "merge" is refused with no exceptions:** a command that starts a Claude or Codex session is refused when it holds the letters "merge" anywhere, in any letter case, as typed or as the shell joins quoted pieces and escapes. Branch upkeep (`git merge origin/main`), merge commits, merge conflicts, merge-base, tool names such as `merge_pull_request` and longer words such as "emerged" now count too. Put such a prompt in a file and pass its path, or start the session through the app; the refusal says so.

### Fixed

- **A host name that is not the program no longer counts as a launch:** a command counts as starting Claude or Codex only when the program it runs is one, read as the shell reads it: after `NAME=value` words and the wrappers `env`, `npx`, `bunx`, `pnpm dlx`, `exec`, `nohup` and `start`, the command word's last path part is exactly `claude`, `claude-code` or `codex` (with an optional `@<version>` and `.exe`, `.cmd` or `.ps1`). A host name in a variable's value (such as `C="--session claude-code-desktop-controller-8"`), a path argument, a heredoc body or a session name starts nothing, so commands such as a controller's `programme.cjs` call with a note that mentions merging are no longer refused.
- **Versioned host packages count as launches:** `npx @openai/codex@0.5.1 exec ...` and `claude@1.2.3 -p ...` are now read as starting Codex or Claude.
