# GitHub Actions Templates

This toolkit's workflows are intentionally safe by default.

## Rules

- Use explicit permissions.
- Default to `contents: read`.
- Use `contents: write` only for a tightly scoped generated-template workflow that commits generated outputs back to a same-repo PR branch, and in `dependency-auto-merge.yml`, which needs it to turn auto-merge on and off.
- Use `issues: write` only for issue-summary workflows.
- Do not use `pull-requests: write`, except in `dependency-auto-merge.yml`, which needs it to turn auto-merge on and off and to comment.
- Do not auto-commit except for generated template outputs on same-repo PR branches.
- Do not auto-merge, except `dependency-auto-merge.yml`: Dependabot patch and minor updates only, merge commit only, through GitHub auto-merge so every required check must pass first, and only when the repository's programme binding allows it and a ruleset requires at least one check.
- Do not print tokens.
- Upload generated artifacts only; never commit them.
- Run each required check once per commit: on `pull_request` and on `push` to the default branch only. A push to another branch or a tag reports a second run of the same check name on the same commit, which GitHub calls ambiguous. Scan those pushes in a workflow of their own under a job name no rule requires, as `personal-data-push.yml` does beside `personal-data-guard.yml`.
- `plain-text.yml` and `personal-data-guard.yml` name the default branch `main`. In a repository whose default branch has another name, they run on pull requests only; `personal-data-push.yml` then scans pushes to the default branch too, while plain-text checks only what pull requests bring.

Consumer repos should adapt workflows after reviewing their own project structure.
