# Real-Time Delivery Tracking Gateway - Coding Standards Meta

> Part 2 of 6. Skills, environment, branching, and agent coordination.

## Skill Selection & Orchestration
- Use specialized skills proactively when the task matches their domain.
- Read the skill instructions before acting; skill guidance overrides generic memory.
- Announce the skill briefly and then execute.
- Prefer the most specific applicable skill.

## PowerShell Environment
- The local shell is PowerShell.
- Use PowerShell-native commands and quoting.
- Prefer `rg` for search when available.
- Use `;` for simple command sequencing in PowerShell.
- For complex filesystem work, keep the operation in one shell and verify paths before recursive delete/move.

## Git Branching Strategy
- `main` is production only.
- `dev` is active development.
- `/implement-next` work should happen on `dev` unless a workflow says otherwise.
- Do not rewrite history or revert unrelated user changes.

## Workflow Discipline
- Keep workflows and guides synchronized with `.agent/workflows/_index.md` and `.agent/guides/`.
- Preserve project-specific commands and paths when syncing guide files.
- Workflow stubs are process-only; guide files may contain project customization.

## Multi-Agent Platform Context
- `CLAUDE.md`, `AGENTS.md`, and `.cursorrules` are thin pointers.
- They should reference `.agent/rules/_index.md` and `.agent/workflows/_index.md` instead of duplicating rules.
- There is no `.claude/rules/` or `.claude/knowledge/` mirror.
