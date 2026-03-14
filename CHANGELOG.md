# Changelog

All notable changes to the Klevar AI Project Template.

Format: dates are `YYYY-MM-DD`. Changes grouped by type.

---

## 2026-03-14 — Public Demo Security, Live URL Detection & Social Format Updates

### Added
- **`CODING_STANDARDS.md`** — new `## Public Demo Security` section: 8-layer security framework for deploying AI/API-backed demos (rate limiting, cost caps, UI safeguards, legal notice). Daily cap of 5 requests per IP. Projects inherit these rules via bootstrap.
- **`CODING_STANDARDS.md`** — new `## Environment Variables` section: `.env.example` is the source of truth for env structure. AI must never read `.env` directly; reads `.env.example` for shape, populates missing keys with placeholder values.
- **`security-audit.md` Step 5** (new) — "Check Deployment Security": when `docker-compose.prod.yml` exists, verifies all 8 Public Demo Security layers from CODING_STANDARDS. Failures are high severity. Renumbered existing steps 5-6 → 6-7.

### Changed
- **`bootstrap.md` Step 10** — DEMO_MODE detection: scans PRD for paid API mentions (OpenAI, Anthropic, Stripe, etc.), auto-adds `DEMO_MODE=true` to `.env.example` and wires demo guard boilerplate with rate-limit + cost-cap middleware.
- **`setup-ci.md` Step 9** — security warning: when deployment uses API keys (detected from `.env.example`), prints `[SECURITY]` banner reminding to apply Public Demo Security rules. Renumbered step 9 → 10.
- **`generate-readme.md` Step 1** — live URL detection: reads `docker-compose.prod.yml` Traefik labels to extract `PROJECT_SLUG.kingsleyonoh.com`. Step 3 template adds `🌐 Live Demo` badge before `<!-- THEATRE_LINK -->` marker when URL is detected.
- **`architect-theatre` SKILL.md Step 1** — live URL detection: reads `docker-compose.prod.yml` Traefik labels. Detected URL stored as `live_url` and woven into Foundry frontmatter, article body, and CTA sections. Pillar rules updated with "never fabricate a live URL."
- **`architect-theatre` SKILL.md X posts** — converted from multi-tweet thread format to single long-form post (1,500-2,500 chars target, 25,000 max via X Premium). Folder slug (`x-thread/`) unchanged for backward compat.
- **`architect-theatre` SKILL.md LinkedIn posts** — removed FIRST COMMENT block. Links now inline in post body. Character limit unchanged (1,300 chars).
- **`architect-theatre` SKILL.md Mono posts** — X mono updated from 280 chars to 500-1,000 chars (both project-level and standalone). LinkedIn mono FIRST COMMENT removed.
- **`architect-theatre` SKILL.md Quick Reference** — updated social format summary to reflect long-form X, inline LinkedIn links, and mono character changes.
- **`retrofit.md` Phase 0 Step 0c** — added items 14 (Public Demo Security) and 15 (Environment Variables) to universal sections checklist.
- **`retrofit.md` Phase 2 Step 6c** — added Deployment Platform, Public Demo Security, and Environment Variables to the mandatory copy list.
- **`bootstrap.md` Step 5** — added deployment platform, public demo security, and environment variables to the keep-list for customization.

---

## 2026-03-14 — DigitalOcean VPS Deployment Configs

### Added
- **`Dockerfile`** — multi-stage build template (builder → production). Bootstrap customizes base image per stack (Node.js, Python, Go).
- **`docker-compose.prod.yml`** — Traefik reverse proxy with automatic subdomain routing (`PROJECT_SLUG.kingsleyonoh.com`) and Let's Encrypt SSL. Bootstrap replaces `PROJECT_SLUG` with actual project name.
- **`.dockerignore`** — optimized Docker build context (excludes docs, .agent, tests, node_modules, .git).

### Changed
- **`CODING_STANDARDS.md`** — rewrote Deployment Platform section: DigitalOcean VPS default for portfolio projects (~$6/mo flat), Railway for client work, added "Deployment Files" subsection.
- **`bootstrap.md`** — added Step 10 (Generate Deployment Files): copies and customizes Dockerfile, docker-compose.prod.yml, .dockerignore per detected tech stack.
- **`setup-ci.md`** — updated Step 4 (Detect Deployment Target): checks for docker-compose.prod.yml → DigitalOcean VPS via SSH, updated deploy template with SSH + docker compose commands. **Added Step 6 (Auto-Set VPS Secrets):** detects GitHub remote, auto-sets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` via `gh` CLI — no manual secret setup needed.
- **`README.md`** — added deployment files to "What's Included" tree, added copy commands to Setup section.
- **`retrofit.md`** — added "Deployment Platform" to universal sections checklist (#13), added Step 0e-deploy to copy and customize deployment files during sync. **Fixed sync date logic:** changed Step 0d.3 from "AFTER" (exclusive) to "ON OR AFTER" (inclusive) so same-day template updates are not missed by sync.
- **`MAINTAINING.md`** — added "When Modifying Deployment Config Files" checklist (Dockerfile, docker-compose.prod.yml, .dockerignore propagation).

---

## 2026-03-14 — Audit-Progress Enhanced Checks

### Changed
- **`audit-progress.md`** — added 6 new audit steps (5b–5g): **Test Coverage** (every code file needs a test task), **Implied Tasks** (wiring, config validation, error format), **Phase Placement** (dev tooling in Phase 0, no deferred tests, redundancy), **Reverse Completeness** (scope creep detection — flags tasks with no PRD origin), **Success Criteria** (maps every Section 15 criterion to a verifiable task), **Cross-Cutting Concerns** (logging, validation, shutdown, seeding, env config). Removed `// turbo-all`. Report template updated with all new sections.

---

## 2026-03-14 — Bootstrap Execution Discipline

### Changed
- **`bootstrap.md`** — removed `// turbo-all` (caused uncontrolled terminal auto-execution). Replaced with scoped `// turbo` only on safe steps (git hook creation).
- **`bootstrap.md`** — added **File Operations Discipline** guardrail: bans terminal commands for file creation/editing. AI must use `view_file`/`write_to_file` only, retry on failure instead of falling back to PowerShell.
- **`bootstrap.md`** — condensed Step 6 (workflow customization) from 115 lines of prose to ~50 lines with structured tables and a clear 4-step read→identify→write→verify process.

---

## 2026-03-14 — CI/CD Workflows & Railway Deployment Default

### Added
- **`setup-ci.md`** (new workflow) — reads actual codebase at end-of-project to auto-generate `.github/workflows/ci.yml`. Detects stack, services, test runner. Deploys to Railway by default.
- **`fix-ci.md`** (new workflow) — auto-pulls CI error logs via `gh` CLI, fixes locally, verifies, pushes, monitors until green. Max 5 retries.
- **`CODING_STANDARDS.md`** — new "Deployment Platform" section: Railway default, Vercel optional for frontend, client override.

### Changed
- **`PIPELINE.md`** — `/setup-ci` added after `/validate-prd` (step 7b), `/fix-ci` added to support workflows.
- **Pipeline flow** now: `validate-prd → setup-ci → security-audit`

## 2026-03-14 — TDD Enforcement, Live Testing Policy & Dev Environment Setup

### Added
- **`CODING_STANDARDS.md`** — 3 new sections:
  - **TDD Sequence is Non-Negotiable** — tests FIRST rule in anti-cheat section
  - **Live Integration Testing (Mock Policy)** — "Don't Mock What You Own" with service fallback hierarchy (local > cloud dev > mock)
  - **Git Branching Strategy** — Two-branch model (`dev` for work, `main` for deploy only)

### Changed
- **`implement-next.md`** — Steps 5, 6, 7 rewritten with mandatory evidence gates:
  - Step 5: RED PHASE EVIDENCE — must show test files created and failure output before any implementation
  - Step 6: GREEN PHASE EVIDENCE — must show failure→pass delta
  - Step 7: REGRESSION EVIDENCE — must show new test count > 0 or blocked
- **`bootstrap.md`** — Phase 0 expanded with dev environment setup:
  - Git branching (create `dev` branch automatically)
  - Local service detection from PRD (Supabase, Postgres, Redis, MongoDB, S3, Stripe)
  - Environment configuration (`.env.local` with local service URLs)
  - New Step 3c: Dev Environment Verification gate
  - Testing infrastructure now connects to local services

## 2026-03-14 — Progress Audit Workflow

### Added
- **`audit-progress.md`** (new workflow) — Re-runnable audit that cross-checks `progress.md` against the full PRD. Three passes: completeness (missing items), granularity (vague/bundled checkboxes), dependency order (build sequence violations). Shows report before applying fixes.
- **`PIPELINE.md`** — `/audit-progress` added to Support Workflows table.

---

## 2026-03-14 — PRD Template Expansion (15 → 20 sections) & Hotfix Workflow

### Added
- **`docs/PRD_TEMPLATE.md`** — 5 new sections:
  - **Section 5b: User Journeys & Screens** — screen inventory, user flows, responsive behavior, accessibility (WCAG level, keyboard nav, screen reader, color contrast)
  - **Section 7b: Notifications Strategy** — notification inventory (event/channel/recipient/template/urgency), delivery service config, user preference management
  - **Section 8b: API Endpoints** — endpoint inventory (method/path/auth/body/response/rate limit), authentication strategy, pagination patterns, error response format
  - **Section 10b: Performance & Observability** — performance targets (LCP, API p95, TTI), caching strategy, observability stack, health checks, alerting rules, analytics & tracking (tool, key events, funnels)
  - **Section 12b: Migration Plan** — for replacement projects: legacy system description, feature parity checklist, data migration strategy, cutover plan
- **`hotfix.md`** (new workflow) — Emergency production fix that bypasses `/add-task → /implement-next`. Reads code, applies minimal fix, requires regression tests, commits with `hotfix(scope):` convention, guides post-fix sync.
- **`PIPELINE.md`** — `/hotfix` added to Support Workflows table.

### Changed
- **`PRD_TEMPLATE.md`** header — now references "20-section structure" (was 15).
- **`prepare-prd.md`** — audit table expanded from 15 to 20 rows. Added critical checks for 5b (screens + routes), 7b (notifications + channels), 8b (endpoints + auth), 10b (measurable targets). Quality checklist expanded with 4 new verification items.
- **`refine-prd.md`** — 5 new targeted questions for sections 5b, 7b, 8b, 10b, 12b. Pipeline diagram updated to "20-section format".
- **`bootstrap.md`** Step 3 — section mining list expanded to include 5b, 7b, 8b, 10b. Step 5b now populates observability context (from 10b) and notification stack (from 7b) into CODEBASE_CONTEXT.md.
- **`README.md`** — "What's Included" tree updated with `hotfix.md`. Workflows table includes `/hotfix`. All "15-section" references changed to "20-section".
- **`MAINTAINING.md`** — "When Changing the PRD Template" checklist expanded with downstream dependencies for all 20 sections.
- **`CHEATSHEET.md`** — `/hotfix` added to Debugging section. "15-section" references updated to "20-section".
- **`retrofit.md`** Phase 2 Step 4 — `hotfix.md` added to directory tree.

---

## 2026-03-11 — Context Restoration, TDD Enforcement & Full-File Reading

### Added
- **`CODEBASE_CONTEXT.md`** — New `## Shared Foundation` section: table of shared project files (DB client, middleware, error handler, shared types, etc.) that the AI MUST read in full before writing any code. Populated by `/bootstrap` and `/retrofit`, updated by `/sync-context`.
- **`CODING_STANDARDS.md` AI Discipline Rules** — New `Full Read Rule`: AI must read entire files top to bottom when any workflow instructs a read. Multiple passes if file exceeds read limit. Applies to PRD, progress.md, CODING_STANDARDS, CODEBASE_CONTEXT, Shared Foundation files, and source files.
- **`CODING_STANDARDS.md` AI Discipline Rules** — New `Read Shared Foundation Before Coding`: before writing any new utility, helper, middleware, or shared pattern, read every file listed in Shared Foundation. Never recreate what exists.
- **`resume.md` Step 3.5** (new) — Mandatory read of all Shared Foundation files during context restoration.
- **`bootstrap.md` Step 3** — Phase 0: Project Foundation added as mandatory first block in `progress.md`. Contains `[SETUP] Testing infrastructure` with sub-tasks for test runner, config, directories, scripts, and smoke test.
- **`bootstrap.md` Step 5b** — Now also populates `## Shared Foundation` from PRD architecture section (cross-cutting concerns: DB client, auth middleware, error handler, etc.).
- **`retrofit.md` Phase 2 Step 5** — Shared Foundation detection via high-fan-out file scan (imported by 3+ modules).
- **`retrofit.md` Step 7** — TDD check: if no test runner detected during Phase 1, adds Phase 0 `[SETUP] Testing infrastructure` as first backlog item.
- **`implement-next.md` Step 9.25** (new) — After completing a task, checks if any created file is a shared cross-cutting concern (middleware, DB client, error handler, etc.) and adds it to the Shared Foundation table in `CODEBASE_CONTEXT.md`. This keeps the table current as the project grows.
- **`deep-study.md` Step 7** — Shared Foundation added to the populate list. During deep study, files imported by 3+ modules are identified and added to the Shared Foundation table.
- **`sync-context.md` Step 3** — Shared Foundation added to the update list. During sync, new 3+ import files are added and removed files are cleaned up from the table.
- **`bootstrap.md` Step 3** — **Completeness Mandate** added: forces section-by-section PRD extraction, bans summarizing multiple items into one checkbox, lists specific PRD sections to mine (4, 5, 6, 7, 8, 9, 14).
- **`bootstrap.md` Step 3b** (new) — **PRD Cross-Check Gate**: after generating `progress.md`, re-reads the entire PRD and produces an item count comparison. Now also checks ordering issues. Blocks progress until zero items are missing and zero ordering issues.
- **`bootstrap.md` Step 3** — **Dependency Order Mandate**: `progress.md` items must follow logical build sequence (DB → shared modules → auth → API → UI → integrations → polish). Within phases, dependencies come before the code that uses them. If PRD order conflicts with build dependencies, the build order wins.
- **`add-task.md` Step 6** — Dependency ordering placement: when manually adding tasks, they must be inserted AFTER their dependencies. If dependencies don't exist yet, add them first.
- **`MAINTAINING.md`** — New checklist: "When Modifying the Shared Foundation or Full Read Rule."

### Changed
- **`resume.md` Step 3** — Hardened PRD reading: renamed from "Read the Spec (if it exists)" to "Read the PRD (MANDATORY — DO NOT SKIP)". Added explicit search paths (`docs/PRD.md`, `docs/prd.md`, `PRD.md`). Removed "skip if no PRD" escape clause. Added self-check gate: AI must prove it read the PRD by answering tech stack, build phases, and out-of-scope items. Also added Features & Scope (Section 4) to the attention list.
- **`resume.md` Steps 1-2** — All read instructions enforce full-file reading with multiple passes if file exceeds read limit.
- **`implement-next.md`** — Added `## Full Read Rule` header. Steps 1-3 all enforce full-file reading. Step 2 now reads entire PRD. Step 3 reads Shared Foundation files before task code.
- **`bootstrap.md` Step 6b resume** — Read priority order now includes Shared Foundation files as item 5. All items enforce full-file reading. PRD reading covers all sections, not just relevant ones.

---

## 2026-03-07b — PRD Acceptance Testing Workflow

### Added
- **`validate-prd.md`** (new workflow) — 3-layer PRD acceptance testing: browser-based success criteria (Section 15), chained user journeys (Sections 5 + 9), and progress cross-check (Section 13). Soft gate — reports results, flags failures, lets user decide. PRD-only; exits if no Section 15 exists. `// turbo-all`.
- **`PIPELINE.md`** — Added `/validate-prd` as Step 7a in Development Pipeline between `/check-modularity` and `/security-audit`. Updated flow diagram. Updated `/implement-next` suggestion to include `/validate-prd` when all items are `[x]`.
- **`implement-next.md` Step 11** — Now suggests `/validate-prd` when all progress items are complete.
- **`README.md`** — Added `validate-prd.md` to What's Included tree and Workflows table.
- **`retrofit.md` Phase 2 Step 4** — Added `validate-prd.md` to directory tree listing.
- **`bootstrap.md` Step 6k** — Added `validate-prd` to remaining workflows list. Added to Step 11 report output.
- **`CHEATSHEET.md`** — Added `/validate-prd` to Planning & Quality table.

---

## 2026-03-07 — README Generator + Theatre Integration + Gitignore Protection

### Added
- **`generate-readme.md`** (new workflow) — Generates professional README.md from codebase data. Dark-themed Mermaid diagrams using brand palette. Includes byline backlink to kingsleyonoh.com. Leaves `<!-- THEATRE_LINK -->` marker for architect-theatre. Voice follows Architect persona.
- **`bootstrap.md` Step 9** — Expanded `.gitignore` generation: mandatory entries exclude `.agent/workflows/`, `docs/progress.md`, `docs/*PRD*.md`. Keeps `.agent/rules/` public for forkers.
- **`retrofit.md` Phase 2 Step 9b** (new) — Creates/updates `.gitignore` with workflow protection during full retrofit.
- **`retrofit.md` Phase 0 Step 0e-git** (new) — Sync mode checks `.gitignore` for workflow protection. Catches projects set up before this feature.
- **`architect-theatre` SKILL.md Step 3b** (new) — Patches existing README.md by replacing `<!-- THEATRE_LINK -->` marker with case study link. Never creates READMEs.
- **`PIPELINE.md`** — Added `/generate-readme` to Support Workflows table.
- **`README.md`** — Added `/generate-readme` to What's Included tree and Workflows table.
- **`retrofit.md` Phase 2 Step 4** — Added `generate-readme.md` to directory tree listing.

---

## 2026-02-28 — Skill Enforcement

### Added
- **`CODING_STANDARDS.md` AI Discipline Rules** — New "Use Skills When Available" sub-rule: AI must scan skills for domain matches before implementing, and announce which skill is being used. **Updated to explicitly enforce that skills override pre-trained knowledge.**
- **`implement-next.md` Step 3** — Added "Check Skills" bullet: scan available skills, read matching `SKILL.md`. **Updated to state skill patterns STRICTLY OVERRIDE pre-trained knowledge.**
- **`bootstrap.md` Step 5** — Propagated: AI discipline rules retention list now includes "use skills when available".
- **`retrofit.md` Phase 0 + Phase 2** — Propagated: universal sections checklist and mandatory copy list both include the new sub-rule.

---

## 2026-02-27b — Report-Bug Guardrails

### Fixed
- **`report-bug.md`** — Added explicit "DO NOT FIX" rule: workflow now states it captures bugs only, does not modify source code.
- **`report-bug.md`** — Removed `// turbo-all` annotation to prevent auto-running past the user decision point at Step 4.
- **`report-bug.md` Step 4** — Added hard stop after investigation: "Reading source is allowed. Changing source is NOT."
- **`bootstrap.md` Step 6e** — Added mandatory guardrail instruction for generated report-bug workflows (MAINTAINING.md propagation).

---

## 2026-02-27 — Antigravity Features + Bug Fixes

### Fixed
- **`add-task.md`** — Fixed duplicate step numbering (two Step 5s → now Steps 5, 6, 7).
- **`deep-study.md`** — Fixed duplicate step numbering (two Step 8s → now Steps 8, 8.5, 9, 10).
- **`clarify.md` Step 7** — Fixed Deviations Log table format to match `progress.md` standard format (`Date | Type | Item | Original | Changed To | Reason`).

### Added
- **`implement-next.md` Step 3** — KI check: scan Knowledge Item summaries for architectural decisions before reading code.
- **`implement-next.md` Step 4** — Medium/complex tasks now use formal Implementation Plan artifacts with `file:///` links and component grouping.
- **`implement-next.md` Step 7** — Abort-and-replan branch: when regression reveals a design conflict, STOP → log conflict → revise plan → get approval.
- **`implement-next.md` Step 7b** (new) — Optional browser subagent UI verification with screenshot capture for visual tasks.
- **`implement-next.md` Step 9.5** (new) — Optional Walkthrough artifact for medium/complex tasks documenting changes, tests, and screenshots.
- **`deep-study.md` Step 8.5** (new) — Save 2-5 non-obvious architectural decisions as Knowledge Items for cross-session persistence.
- **`CODING_STANDARDS.md` AI Discipline Rules** — Added Workflow Discipline rule: max 25 workflow files, extend before creating.
- **`MAINTAINING.md`** — Added "When Approaching the Workflow Cap" section with retirement checklist.
- **`CODEBASE_CONTEXT.md`** — Added `<template_manager_warning>` block referencing `MAINTAINING.md` to prevent future missed propagations.
- **`bootstrap.md` & `retrofit.md`** — Added instructions to remove the template manager warning block during new project setup. Also propagated the new Workflow Discipline rule to their universal sections checklists.

---

## 2026-02-26 — Sync Engine & Maintenance

### Changed
- **`retrofit.md` Phase 0 Step 0d** — Replaced unreliable file-diffing approach with CHANGELOG-driven sync. AI reads CHANGELOG, identifies changes since `Template synced` date, applies only those specific changes.
- **`retrofit.md` Phase 0 Step 0d (previously)** — Added line-count comparison as initial diff signal (superseded by CHANGELOG approach above).
- **`retrofit.md` Phase 2 Step 5** — Added Deep References population and 300-line target when generating CODEBASE_CONTEXT.md from scratch.
- **`sync-context.md` Step 4** — Changed trim trigger from "when adding a pointer row" to "mandatory TRIM CHECK every sync run." Ensures bloated sections get trimmed even when pointers already exist.
- **`bootstrap.md` Step 5b** (new sub-step) — Added CODEBASE_CONTEXT.md population from PRD with aspirational Deep References pointers. New projects start lean from day one.
- **`klevar-project-setup` skill Critical Rules** — Post-sync suggestion now includes `/sync-context` before `/commit` to activate Deep References trimming.

### Added
- **`CODEBASE_CONTEXT.md` template header** — Added `Template synced: {{DATE}}` field. Tracks when the project was last synced with the template; used by CHANGELOG-driven sync.
- **`MAINTAINING.md`** (new file) — Template maintenance checklist. Documents all files that need updating for each type of template change (new workflow, new CODEBASE_CONTEXT section, etc.).

---

## 2026-02-26 — Benchmark Improvements

Audited the template against industry standards. Raised score from **8.4/10 → 9.5/10**.

### Added
- **`sync-context.md` Step 1** — Staleness detection via `git log --since` before scanning.
- **`resume.md`** — Staleness check; warns if source has drifted since last sync.
- **`implement-next.md`** — Plan deviation tracking; logs changes to AI's proposed plan in `progress.md` Deviations Log.
- **`generate-tests.md` Step 4** (new) — Coverage self-check: verifies happy path, 2+ edge cases, and error path before running tests.
- **`implement-next.md` Red Phase** — Test sufficiency checklist before moving to Green.
- **`CODING_STANDARDS.md`** — Added Domain-Specific Rules routing table section.
- **`bootstrap.md` Step 5** — Domain rules extraction: if a domain has 5+ conventions, extract to `.agent/rules/[domain]_rules.md`.
- **`check-modularity.md` Step 5** (new) — Rules file size audit: flags `CODING_STANDARDS.md` > 500 lines and `CODEBASE_CONTEXT.md` > 300 lines.
- **`commit.md` Step 5** (new) — Post-commit structural change check: prompts `/sync-context` if new module, schema change, or env vars were added.
- **`klevar-project-setup` skill** — PRD readiness gate: asks if PRD is refined before running `/bootstrap`.

---

## 2026-02-26 — Sync Skill Improvements

### Changed
- **`klevar-project-setup` skill Mode C** — Now merges missing sections into existing rules files instead of skipping them. Preserves project customizations.
- **`retrofit.md` Phase 0 Step 0e-new** — Checks for missing `## Deep References` section in existing `CODEBASE_CONTEXT.md` and adds it.

---

## 2026-02-26 — Initial Release (v1.0)

The complete AI-assisted development template. Framework-agnostic, designed for Antigravity IDE.

### Core Architecture
- **`.agent/rules/`** — Always-on rules that guide the AI on every response:
  - `CODING_STANDARDS.md` — Git conventions, testing anti-cheat rules, production-readiness checks, skill selection SOP, modularity limits
  - `CODEBASE_CONTEXT.md` — AI's source of truth for project understanding (tech stack, key modules, commands, patterns)

### Workflows (20 files)
- **PRD Pipeline:**
  - `refine-prd.md` — Collaborative PRD discussion in artifacts
  - `prepare-prd.md` — Restructure into standard 15-section format
  - `bootstrap.md` — Auto-generate progress.md, coding standards, workflows, and context from PRD
- **Development Loop:**
  - `implement-next.md` — TDD implementation with Red-Green-Refactor cycle, plan approval gate, and anti-cheat rules
  - `add-task.md` — Add bugs, features, or improvements to progress.md with full context enrichment
  - `clarify.md` — Expand high-level tasks into concrete sub-steps
  - `finalize-plan.md` — Deep-read all affected files before executing a plan
  - `generate-tests.md` — Test generation following project patterns
- **Quality & Safety:**
  - `check-modularity.md` — File size, function length, class size, import rules
  - `security-audit.md` — Security vulnerability scanning
  - `refactor-module.md` — Safe refactoring with regression protection
  - `bug-investigator.md` — Root-cause analysis with evidence gathering
  - `report-bug.md` — Structured bug reporting with full diagnostic context
- **Context & Memory:**
  - `resume.md` — Context restoration for new conversations (synthesized status report)
  - `deep-study.md` — Full codebase analysis before planning
  - `sync-context.md` — Keep CODEBASE_CONTEXT.md in sync with code changes
  - `status.md` — Quick project status check
- **Git:**
  - `commit.md` — Conventional commit generation with user approval
- **Orchestration:**
  - `PIPELINE.md` — Single source of truth for workflow routing ("what comes next")
  - `retrofit.md` — Bring existing codebases into the workflow system

### Project Docs
- `docs/PRD_TEMPLATE.md` — 15-section PRD structure
- `docs/progress.md` — Implementation tracker with context sub-items and deviations log

### External Skill
- `klevar-project-setup` — Antigravity skill that detects project state (new/existing/configured) and runs the correct setup path automatically
