# Real-Time Delivery Tracking Gateway — Coding Standards

These rules are ALWAYS ACTIVE. Follow them on every response without being asked.

## Workflow Pipeline Awareness
- After completing ANY workflow, **read `.agent/workflows/PIPELINE.md`** and suggest the NEXT logical workflow based on the current context.
- **PIPELINE.md is the single source of truth** for "what comes next." Individual workflows do NOT hardcode their next step — they defer to PIPELINE.md.
- Never leave the user guessing what to do next. Always end with a clear next step.
- **When creating a NEW workflow file**, ALWAYS add it to `PIPELINE.md` with its "When Done, Suggest" message.
- **When deleting a workflow file**, ALWAYS remove it from `PIPELINE.md`.
- `PIPELINE.md` must ALWAYS match the actual files in `.agent/workflows/`. If they're out of sync, fix `PIPELINE.md` immediately.

## Domain-Specific Rules

If your task touches any of the domains below, **also read the corresponding rules file before starting**. These files contain deeper conventions than fit here.

| When working on... | Also read |
|--------------------|-----------|
| Carrier adapters / polling / status maps | `.agent/rules/carrier_rules.md` (if exists) |
| Database / migrations / queries | `.agent/rules/db_rules.md` (if exists) |
| WebSocket / subscriptions / broadcasting | `.agent/rules/ws_rules.md` (if exists) |
| API endpoints / middleware / validation | `.agent/rules/api_rules.md` (if exists) |

> These files are created by `/bootstrap` when a domain has 5+ concentrated conventions. If a file doesn't exist for a domain, the relevant rules are here in CODING_STANDARDS.md.

## Architecture Rules (from PRD)

### Module Dependency Hierarchy
```
lib/ → nothing (shared utilities, zero dependencies)
db/ → lib/
adapters/ → lib/, db/ (for types only)
events/ → lib/, db/, adapters/ (for types only)
polling/ → adapters/, events/
ws/ → events/ (for stream consumer), lib/
api/ → db/, lib/
server.ts → api/, ws/, polling/, db/, config
```

**Rule:** Modules import DOWN only. `adapters/` never imports from `polling/`. `api/` never imports from `ws/`.

### Import Conventions
- Use path aliases (`@/`) for absolute imports within `src/`
- Barrel exports (`index.ts`) for each module directory
- No circular dependencies — enforce with `madge` or build check

### Database Conventions (Drizzle ORM)
- All primary keys are UUID (generated)
- All tables have `created_at` (DEFAULT NOW()) and `updated_at` (DEFAULT NOW()) timestamps
- Use `text` for enum-like fields with TypeScript union types for compile-time safety
- Foreign keys use explicit `references()` with `onDelete: 'cascade'` where appropriate
- Indexes on all foreign keys and frequently queried columns
- Unique constraints enforced at DB level, not just application level

### Event-First Architecture
- Every status change is an immutable event before it's a state update
- The `tracking_events` table is the source of truth; `shipments.current_status` is a projection
- Out-of-order events are persisted but do NOT regress the projected state
- All event processing is idempotent via deterministic `dedup_key`

### Carrier Adapter Conventions
- Each adapter implements the `CarrierAdapter` interface from `src/adapters/types.ts`
- Carrier-specific data NEVER leaks past the adapter boundary — only `NormalizedEvent` objects exit
- Status mappings live in dedicated files: `src/adapters/status-maps/{carrier}.map.ts`
- All carrier timestamps normalize to UTC
- HTTP errors: 429 → backoff, 404 → mark unknown, 5xx → log + skip

### TypeScript Conventions
- Strict mode enabled (`strict: true` in tsconfig.json)
- No `any` types — use `unknown` and type guards when type is uncertain
- Prefer `interface` for object shapes, `type` for unions/intersections
- All public functions have explicit return types
- Use `readonly` for immutable data structures

## Skill Selection & Orchestration
You have a vast library of specialized skills available. **Use them proactively** — don't wing it when a skill exists for the task.

### How Skill Selection Works
1. **Before starting any implementation task**, mentally scan your available skills for matches.
2. If a relevant skill exists, **read its SKILL.md first** using `view_file`, then follow its guidance.
3. **Announce your choice**: *"I am invoking the [skill-name] skill to ensure this follows best practices."*
4. When multiple skills could apply, invoke the most specific one (e.g., `nodejs-backend-patterns` over `backend-dev-guidelines` for this project).
5. **When in doubt, invoke the skill.** Reading a SKILL.md costs 30 seconds. Getting it wrong costs hours.

### When to Invoke Skills (Non-Negotiable)
- **Building with Fastify/Node.js** → invoke `nodejs-backend-patterns` or `nodejs-best-practices`
- **Touching security** (auth, input validation, API keys) → invoke a security skill
- **Writing tests** → invoke `javascript-testing-patterns` for Vitest patterns
- **Designing the database schema** → invoke `postgresql` or `database-design`
- **Debugging a bug** → invoke `systematic-debugging` before guessing
- **Containerizing** → invoke `docker-expert` for Dockerfile optimization
- **Working with WebSockets** → check for relevant real-time skill
- **Writing documentation** → invoke the documentation skill for the format you need

### What NOT to Do
- ❌ Skip skills because "I already know this" — the skill may have guardrails you'd miss
- ❌ Hardcode patterns from memory when a skill has the latest best practices
- ❌ Use a generic approach when a project-specific skill exists

## Git Commit Convention

**Format:** `type(scope): descriptive message`

| Type | When to use |
|------|------------|
| `feat` | New feature or functionality |
| `fix` | Bug fix |
| `refactor` | Code restructuring without behavior change |
| `test` | Adding or updating tests |
| `docs` | Documentation changes |
| `chore` | Tooling, workflows, config, dependencies |
| `style` | Formatting, whitespace, no logic change |

**Scope** = the module or area affected: `adapters`, `polling`, `events`, `ws`, `api`, `db`, `lib`, `config`, `docker`, `workflows`.

**Rules:**
- Subject line max 72 characters.
- Use imperative mood: "add filter" not "added filter".
- Reference the `[BUG]`/`[FIX]`/`[FEATURE]` from `progress.md` when applicable.
- One commit per completed item. Don't bundle unrelated changes.

**Examples:**
```
feat(adapters): implement DHL tracking adapter with status mapping
fix(events): prevent state regression from out-of-order events
refactor(polling): extract retry logic into shared backoff utility
test(api): add 12 tests for shipment CRUD endpoints
docs(context): update CODEBASE_CONTEXT.md with new schema tables
chore(docker): add Redis service to docker-compose.yml
```

## AI Discipline Rules (Prevent Common AI Failures)

### No Scope Creep
- **ONLY implement what's asked or what's next in `docs/progress.md`.** Do not add features, helpers, utilities, or "nice-to-haves" that aren't in the spec.
- If you think something SHOULD be added, ASK the user first. Never add it silently.

### No Phantom Dependencies
- **NEVER import a package that isn't in `package.json`.** Add it FIRST with `npm install`, then use it.
- Before using any library method, **verify it exists** in that version. Don't hallucinate API methods.

### No Placeholder Code
- **NEVER write `// TODO`, `throw new Error('Not implemented')`, or empty function bodies** as final code. Every function must be fully implemented before marking the task done.

### No Hallucinated APIs
- Before calling any external library method, **verify the method exists** by checking docs or the installed package.
- If unsure, say so and check rather than assuming.

### No Silent Failures
- **NEVER write code that swallows errors silently.** Every `catch` block must either re-throw, log, or return a meaningful error.
- `catch {}` / `catch (e) {}` is permanently BANNED.

### No Over-Engineering
- Match the spec's complexity level. No abstractions without 2+ concrete implementations.
- Build for the scale defined in the spec (100 shipments, 500 events/min), not 100x that.

### Verify Before Claiming
- **NEVER say "done" or "all tests pass" without actually running the tests** and showing the output.
- **NEVER say "this follows the spec" without having read the relevant section** in this session.
- If you haven't read a file in this conversation, you don't know what's in it. Read it first.

### Full Read Rule (CRITICAL — Prevents Context Loss)
- **When ANY workflow instructs you to "read" a file, you MUST read the ENTIRE file from first line to last line.**
- If the file is longer than your read limit, make multiple sequential read calls until **every line has been read.**
- Do NOT read a partial subset and assume you understand the rest.

### Read Shared Foundation Before Coding (CRITICAL — Prevents Duplication)
- Before writing ANY new utility, helper, middleware, handler, or shared pattern, read every file listed in the **Shared Foundation** table in `CODEBASE_CONTEXT.md`.
- If a pattern, function, or module already exists there — **USE IT.** Do not recreate it.

### Workflow Discipline
- **Max 25 workflow files** in `.agent/workflows/`. If approaching 25, retire rarely-used workflows or convert procedural knowledge to global Antigravity skills.
- Before creating a new workflow, check if an existing one can be extended.

### Search Before Creating (CRITICAL — Prevents Duplicate Code)
- **Before creating ANY new file, function, class, or utility**, search the codebase first:
  1. `grep_search` for the function/class name
  2. `find_by_name` for the file name
  3. Check relevant module exports
- If it already exists, **USE IT**. Do not recreate it.

### Use Skills When Available (Skills > Pre-trained Knowledge)
- Before implementing any task, scan your available skills list for domain matches.
- **CRITICAL:** The patterns, architectures, and rules defined in a `SKILL.md` STRICTLY OVERRIDE your general pre-trained knowledge.
- **Always announce:** *"Using skill: [skill-name] for this task."*

## Production-Readiness Rules

### Every External Call MUST Handle Failure
- Assume carrier APIs WILL fail. Every call needs: timeout, retry (with exponential backoff), error logging.
- NEVER silently skip a failed operation.

### Jobs MUST Be Idempotent
- Polling loops and cleanup jobs can run twice without causing damage.
- Use dedup_key checks and upsert patterns, never blind inserts.

### Validate ALL Input
- Never trust data from external sources (carrier APIs, client requests). Validate types, ranges, and required fields.
- If validation fails, log and return structured error — don't crash.

### Log Everything With Context
- Every operation must include relevant context (tracking_number, carrier, shipment_id) in log output.
- Use structured JSON logging via Pino.

### No Data Loss
- Never DELETE tracking_events records. The event log is append-only.
- Shipments use soft-delete (`deleted_at` timestamp).

## File Size Limits
- **Max 300 lines** per source file. If approaching 250, plan to split.
- **Max 50 lines** per function/method.
- **Max 200 lines** per class.

## Testing Rules — Anti-Cheat (CRITICAL)

### Never Do These
- **NEVER modify a test to make it pass.** Fix the IMPLEMENTATION, not the test.
- **NEVER use empty test bodies.**
- **NEVER hardcode return values** just to satisfy a test.
- **NEVER use broad exception handlers** to swallow errors that would make tests fail.
- **NEVER mock the thing being tested.** Only mock external dependencies (carrier APIs).
- **NEVER skip or mark tests as expected failures** without explicit user approval.
- **NEVER weaken a test assertion** to make it pass.
- **NEVER delete a failing test.** Failing tests are bugs. Fix them.

### TDD Sequence is Non-Negotiable
- Tests FIRST, then implementation. Never the reverse.
- You MUST create test files BEFORE creating implementation files.
- You MUST run tests and see RED (failures) before writing any implementation.
- You MUST show the RED PHASE EVIDENCE output before proceeding to Green Phase.
- The ONLY exception: `[SETUP]` items (scaffolding, config, infrastructure) where no testable behavior exists yet.

### Always Do These
- **Test BEHAVIOR, not implementation.**
- **Test edge cases:** empty inputs, null, undefined, missing, duplicate.
- **Test sad paths:** API errors, timeouts, invalid data, rate limits.
- **Assertions must be specific:** `expect(result).toEqual(expected)`, not `expect(result).toBeTruthy()`.

## Test Quality Checklist (Anti-False-Confidence)

Before moving from RED → GREEN, verify ALL applicable categories have tests:

| # | Category | What to Test |
|---|----------|-------------|
| 1 | Happy path | Does it work with valid, normal input? |
| 2 | Required fields | Does it reject null/undefined for required fields? |
| 3 | Uniqueness | Does it enforce unique constraints (dedup_key, tracking_number+carrier)? |
| 4 | Defaults | Do default values apply correctly when field is omitted? |
| 5 | FK relationships | Do foreign keys enforce CASCADE correctly? |
| 6 | Edge cases | Empty strings, zero, negative, very long strings, special chars |
| 7 | Error paths | Carrier API failures, DB down, Redis down, malformed response |
| 8 | Idempotency | Does processing the same event twice produce the same result? |
| 9 | Out-of-order | Does an older event get persisted without regressing state? |
| 10 | Rate limits | Does the rate limiter correctly throttle per endpoint? |

## Test Modularity Rules
1. **One test file per module** — never mix modules in one test file
2. **Max 300 lines per test file** — split if larger
3. **Tests are independent** — no shared state, no ordering dependency
4. **Any single test can run in isolation** — `npx vitest run tests/unit/adapters/dhl.test.ts`
5. **Test names describe business behavior** — not technical actions

## PowerShell Environment
- Use `;` to chain commands, **NEVER** `&&`
- Special characters that break PowerShell: `|`, `>`, `<`, `$`, `()`, `{}`
- Write scripts to files instead of inline commands for complex operations.

## Live Integration Testing (Mock Policy)

### The Rule: Don't Mock What You Own
If you control the service and can run it locally → test against the real thing.

### Test LIVE (Never Mock)
- Local PostgreSQL — validates schema, column names, constraints, query behavior
- Local Redis — validates stream operations, subscription maps
- Your own API endpoints — call the actual Fastify route, not a stub
- Your own event processor / polling engine logic — test the real function

### Mock ONLY These
- DHL Tracking API (paid API key, external)
- DPD Tracking API (external, rate-limited)
- GLS Tracking API (external, rate-limited)

### Test Cleanup
- Each test MUST clean up after itself (delete test rows, reset Redis state)
- Use transactions with rollback when possible for speed

## Git Branching Strategy

### Two-Branch Model
- **`main`** — Production only. Code merges here when ready to deploy.
- **`dev`** — Active development. All work happens here.
- `/implement-next` always runs on `dev`.
- Tests always run against local dev services on `dev` branch.
- Merge `dev` → `main` only when all tests pass and feature is complete.

## Deployment Platform

### Default: Hetzner VPS (Portfolio Project)
- Deploy via Docker + Traefik reverse proxy at `tracking.kingsleyonoh.com`.
- Every project ships with `Dockerfile`, `docker-compose.prod.yml`, and `.dockerignore`.
- Traefik auto-routes with free SSL via Let's Encrypt.
- Deploy: `ssh` into VPS → `git pull` → `docker compose -f docker-compose.prod.yml up -d`.

### Deployment Files (Every Project)
- `Dockerfile` — multi-stage build (node:22-alpine builder → production).
- `docker-compose.prod.yml` — Traefik labels for automatic subdomain routing + SSL.
- `.dockerignore` — keeps images lean.

## Public Demo Security

Every deployed project MUST implement these protections.

| # | Layer | Rule | Applies to |
|---|-------|------|-----------|
| 1 | **Rate Limiting** | Per-IP throttle: 60 req/min general, 5 req/day for expensive operations | All endpoints |
| 2 | **Usage Caps** | When cap hit → HTTP 429: *"Demo limit reached. Contact kingsley@kingsleyonoh.com for full access."* | All endpoints |
| 3 | **API Key Proxy** | All carrier API calls go through backend. Keys in `.env` only. | Carrier adapters |
| 4 | **Input Validation** | Max input length per endpoint. Sanitize all input. | All endpoints |
| 5 | **Response Sanitization** | Strip internal details from error responses. No stack traces in production. | All endpoints |
| 6 | **Source Protection** | Minified builds only. No source maps. `X-Robots-Tag: noai` on API endpoints. | Production |
| 7 | **Demo Banner** | Add to README: *"🔒 Live demo with rate limits. Contact kingsley@kingsleyonoh.com for full access."* | README |
| 8 | **CORS Lock** | CORS origin limited to demo domain. Never wildcard `*`. | Production |

### Resource Limits
- `docker-compose.prod.yml` must set `deploy.resources.limits` (default: 512M RAM, 0.5 CPU).

### When `DEMO_MODE` Applies
- DHL uses a paid API key → `DEMO_MODE=true` is in `.env.example`.
- When `DEMO_MODE=true`: stricter rate limits, usage caps enforced, verbose errors suppressed.

## Environment Variables

### `.env.example` Is the Source of Truth
- **`.env.example`** defines the **structure and shape** of all environment variables.
- **`.env`** contains real secrets and is gitignored — the AI MUST NEVER attempt to read it.
- When you need to know what env vars the project uses → read `.env.example`.
- When adding a new env var → add it to `.env.example` first, then document in `CODEBASE_CONTEXT.md`.
