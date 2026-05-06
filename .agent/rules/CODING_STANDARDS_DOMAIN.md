# Real-Time Delivery Tracking Gateway - Coding Standards Domain

> Part 6 of 6. Delivery-tracking architecture, deployment, public demo security, and environment policy.

## Architecture Rules

### Module Dependency Hierarchy
`lib/` depends on nothing. `db/` may use `lib/`. `adapters/` may use `lib/` and shared types. `events/` may use `lib/`, `db/`, and adapter types. `polling/` may use `adapters/` and `events/`. `ws/` may use `events/` and `lib/`. `api/` may use `db/` and `lib/`. `server.ts` wires modules together.

Modules import downward only. `adapters/` never imports from `polling/`; `api/` never imports from `ws/`.

### Import Conventions
- Use `@/` path aliases for internal imports.
- Prefer explicit module exports.
- Avoid circular dependencies; use build checks or dependency analysis when structure changes.

### Database Conventions
- Primary keys are UUIDs.
- Tables use `created_at` and `updated_at` timestamps.
- Enum-like fields use text columns plus TypeScript unions unless a migration explicitly creates DB enums.
- Foreign keys specify delete behavior deliberately.
- Index foreign keys and frequently queried columns.
- Enforce uniqueness at the database level.

### Event-First Architecture
- Every carrier status change is persisted as an immutable event before projection updates.
- `tracking_events` is the source of truth; `shipments.current_status` is a projection.
- Out-of-order events are persisted but do not regress projected state.
- Event processing is idempotent through deterministic `dedup_key` values.

### Carrier Adapter Conventions
- Each adapter implements `CarrierAdapter` from `src/adapters/types.ts`.
- Carrier-specific payloads do not leak beyond the adapter boundary.
- Status mappings live in `src/adapters/status-maps/{carrier}.map.ts`.
- Normalize all carrier timestamps to UTC.
- Handle 429 with backoff, 404 as unknown/not found, and 5xx with log-and-skip or retry policy.

### TypeScript Conventions
- Strict mode stays enabled.
- Avoid `any`; use `unknown` plus type guards for uncertain external data.
- Public functions have explicit return types.
- Prefer immutable data structures for normalized events.

## Server-Side Performance Rules
- Polling must skip if the previous run is still active.
- Redis stream consumers must acknowledge or track offsets deliberately.
- Avoid N+1 database access in shipment/event listing endpoints.
- Backpressure and max-connection limits must protect WebSocket broadcasting.

## Deployment Platform
- Target deployment is Docker on a Hetzner VPS behind Traefik.
- Keep `Dockerfile`, `docker-compose.prod.yml`, and `.dockerignore` production-ready.
- Production containers should run compiled JS, not TypeScript dev servers.

## Public Demo Security
- Apply per-IP and per-key rate limits.
- Do not expose carrier API keys to clients.
- Validate input length and shape at every endpoint.
- Sanitize production error responses.
- Lock CORS to the demo domain in production.
- Disable source maps for public production builds unless explicitly needed.

## Environment Variables
- `.env.example` documents variable names and expected shape.
- `.env`, `.env.local`, and real secrets are never read or committed.
- Add new environment variables to `.env.example` and `CODEBASE_CONTEXT.md` before using them.

## Multi-Tenant Config-Driven Surfaces
- This project is currently API-key scoped, not fully multi-tenant.
- If tenant/account scoping is introduced, carrier configuration, rate limits, subscriptions, and shipments must be scoped by tenant/account id.
- Do not hardcode tenant/customer identity in code, tests, templates, or seed data.
