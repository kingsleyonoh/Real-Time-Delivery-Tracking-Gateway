# Real-Time Delivery Tracking Gateway - Coding Standards

> Part 1 of 6. Also load: `CODING_STANDARDS_META.md`, `CODING_STANDARDS_TESTING.md`, `CODING_STANDARDS_TESTING_LIVE.md`, `CODING_STANDARDS_TESTING_E2E.md`, and `CODING_STANDARDS_DOMAIN.md`.

These rules are ALWAYS ACTIVE. Follow them on every response without being asked.

## Workflow Pipeline Awareness

- After completing any workflow, read `.agent/workflows/PIPELINE.md` and suggest the next logical workflow.
- `PIPELINE.md` is the source of truth for workflow ordering.
- When creating, deleting, or renaming a workflow, update `PIPELINE.md` and `.agent/workflows/_index.md`.

## Workflow Approval Gates

When a workflow says "present to user", "wait for approval", or "approve before proceeding":

1. Present the content in the conversation.
2. End with a clear approval question.
3. Wait for the user's response before proceeding.
4. Do not use platform plan-mode tools for workflow approval gates.

## Domain-Specific Rules

| When working on... | Also read |
|--------------------|-----------|
| Carrier adapters / polling / status maps | `.agent/rules/carrier_rules.md` if it exists |
| Database / migrations / queries | `.agent/rules/db_rules.md` if it exists |
| WebSocket / subscriptions / broadcasting | `.agent/rules/ws_rules.md` if it exists |
| API endpoints / middleware / validation | `.agent/rules/api_rules.md` if it exists |

When creating a new domain rules file, add it to `.agent/rules/_index.md`.

## Git Commit Convention

Format: `type(scope): descriptive message`.

Types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `style`.
Scopes should match the affected module: `adapters`, `polling`, `events`, `ws`, `api`, `db`, `lib`, `config`, `docker`, `workflows`.

Rules:

- Subject line max 72 characters.
- Use imperative mood.
- Reference the relevant `docs/progress.md` item when applicable.
- One commit per completed item.

## AI Discipline Rules

### No Scope Creep

- Only implement what is requested or next in `docs/progress.md`.
- Ask before adding helpers, features, abstractions, or nice-to-haves outside scope.

### No Phantom Dependencies

- Never import a package absent from `package.json`.
- Verify library APIs against installed versions or official docs before using them.

### No Placeholder Code

- Do not leave `TODO`, `Not implemented`, empty bodies, or placeholder returns as final code.

### No Silent Failures

- Every `catch` must rethrow, log with context, or return a meaningful error.
- `catch {}` is banned.

### No Silent Workarounds

- Never hardcode values that should come from config, schema, env, DB, or API response.
- If a spec/schema/template token is missing, stop and surface the gap instead of faking it.
- Never shrink or delete rule/context content just to satisfy a size gate; split it.

### Full Read Rule

- When a workflow says to read a file, read it from first line to last line.
- If the file is long, read sequential chunks until complete.

### Read Shared Foundation Before Coding

- Before writing utilities, middleware, handlers, shared types, or infrastructure, read the relevant files listed in `.agent/knowledge/foundation/_index.md` and `CODEBASE_CONTEXT.md`.
- Reuse existing foundation primitives instead of recreating them.

### Search Before Creating

- Before creating a file, function, class, route, or utility, search for the existing name and relevant module exports.
- If an equivalent exists, use or extend it.

### Use Skills When Available

- Before implementation, scan available skills for domain matches.
- Read the relevant `SKILL.md` and follow it when a skill applies.

## Production-Readiness Rules

- External calls must handle timeout, retry/backoff where appropriate, and structured logging.
- Polling jobs must be idempotent; use dedup keys and upsert/check-before-insert patterns.
- Validate all external input from clients and carrier APIs.
- Log operations with tracking number, carrier, shipment id, and request context where available.
- Never delete `tracking_events`; the event log is append-only.
- Use soft-delete semantics for user-facing deletions where the schema supports it.

## File Size Limits

- Source files: max 300 lines; plan a split around 250.
- Functions/methods: max 50 lines.
- Classes: max 200 lines.
- Auto-loaded rules/context files: target under 10,000 characters. Split by concern when needed.

## Append-Only Knowledge Files Banned

- Do not grow unbounded tables/lists in a single rules or context file.
- New pattern: create one file in `.agent/knowledge/patterns/`.
- New gotcha: create one file in `.agent/knowledge/gotchas/`.
- New module note: create one file in `.agent/knowledge/modules/`.
- New foundation primitive: create one file in `.agent/knowledge/foundation/`.
- New local enforcement check: create one file in `.agent/knowledge/checks/`.
- New build-journal batch: create one file in `docs/build-journal/`.
- Keep each directory's `_index.md` updated.
