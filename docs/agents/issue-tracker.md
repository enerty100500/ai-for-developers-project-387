# Issue tracker: GitHub

Issues and specifications for this repository live in GitHub Issues. Use the `gh` CLI.

## Conventions

- Create issues with `gh issue create --title "..." --body "..."`; read them with `gh issue view <number>`.
- List issues with `gh issue list`, using appropriate `--label` and `--state` filters.
- Apply or remove labels with `gh issue edit <number> --add-label "..."` / `--remove-label "..."`.
- Link related work with GitHub sub-issues and native issue dependencies when available. Otherwise, state `Part of #<parent>` or `Blocked by: #<number>` in the issue body.
- Comment with `gh issue comment <number> --body "..."`. When closing an issue, explain the resolution in a comment first.
- Before creating issues, verify the target repository with `gh repo view --json nameWithOwner`. File issues only in this project, not in the upstream skills repository.

## Pull requests as a request surface

**No.** Triage feature requests from GitHub Issues, not external pull requests.

## Skill workflows

- When a skill says to publish a spec or ticket, create a GitHub issue.
- A Wayfinder map is an issue labelled `wayfinder:map`; child tickets should be GitHub sub-issues where supported, otherwise use a task list and `Part of #<map>`.
- Wayfinder child labels use `wayfinder:<type>` (`research`, `prototype`, `grilling`, or `task`).
