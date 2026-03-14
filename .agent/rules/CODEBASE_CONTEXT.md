# Real-Time Delivery Tracking Gateway — Codebase Context

> Last updated: 2026-03-14
> Template synced: 2026-03-14

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Language | TypeScript 5.x (strict mode) |
| Runtime | Node.js 22 LTS |
| Framework | Fastify 5.x (HTTP + WebSocket via @fastify/websocket) |
| Database | PostgreSQL 16 |
| Event Store | Redis 7 Streams |
| ORM | Drizzle ORM |
| Testing | Vitest + Supertest |
| Containerization | Docker + Docker Compose |
| Hosting | Hetzner VPS (Docker + Traefik) |
| Package Manager | npm |

## Project Structure

```
delivery-tracking-gateway/
├── src/
│   ├── server.ts                    # Fastify app initialization + plugin registration
│   ├── config.ts                    # Environment config loader with validation
│   ├── adapters/                    # Carrier-specific API adapters
│   │   ├── types.ts                 # CarrierAdapter interface, RawCarrierEvent, NormalizedEvent
│   │   ├── dhl.adapter.ts           # DHL Tracking API adapter
│   │   ├── dpd.adapter.ts           # DPD Tracking API adapter
│   │   ├── gls.adapter.ts           # GLS Tracking API adapter
│   │   └── status-maps/             # Carrier status → canonical status mappings
│   │       ├── dhl.map.ts
│   │       ├── dpd.map.ts
│   │       └── gls.map.ts
│   ├── polling/                     # Polling engine
│   │   ├── engine.ts                # Main polling loop orchestrator
│   │   └── scheduler.ts             # Interval management, skip-if-running logic
│   ├── events/                      # Event processing pipeline
│   │   ├── processor.ts             # Dedup, persist, publish
│   │   └── stream.ts                # Redis Streams read/write helpers
│   ├── ws/                          # WebSocket gateway
│   │   ├── handler.ts               # Connection, subscribe, unsubscribe, cleanup
│   │   ├── broadcaster.ts           # Redis Stream consumer → WebSocket push
│   │   └── subscriptions.ts         # Redis-backed subscription registry
│   ├── api/                         # REST API routes
│   │   ├── shipments.routes.ts      # CRUD routes for shipments
│   │   ├── health.routes.ts         # Health + stats endpoints
│   │   └── middleware/
│   │       ├── auth.ts              # API key validation
│   │       ├── rate-limit.ts        # Per-endpoint rate limiting
│   │       └── error-handler.ts     # Centralized error response formatting
│   ├── db/                          # Database layer
│   │   ├── client.ts                # Drizzle client initialization
│   │   ├── schema.ts                # Drizzle schema definitions
│   │   └── migrations/              # SQL migration files
│   └── lib/                         # Shared utilities
│       ├── errors.ts                # Custom error classes
│       ├── logger.ts                # Structured JSON logger (pino)
│       └── dedup.ts                 # Deduplication key generator
├── tests/
│   ├── unit/
│   │   ├── adapters/                # Adapter unit tests with mocked HTTP
│   │   ├── events/                  # Event processor tests
│   │   └── lib/                     # Utility tests
│   └── integration/
│       ├── api/                     # REST API integration tests
│       ├── ws/                      # WebSocket integration tests
│       └── polling/                 # Polling engine integration tests
├── docker-compose.yml               # PostgreSQL + Redis for local dev
├── Dockerfile                       # Production container
├── drizzle.config.ts                # Drizzle ORM config
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── .env.example
└── docs/
```

## Key Modules

| Module | Purpose | Key Files |
|--------|---------|-----------|
| Carrier Adapters | Abstract DHL/DPD/GLS APIs behind unified interface | `src/adapters/*.adapter.ts` |
| Polling Engine | Periodically fetch tracking updates for active shipments | `src/polling/engine.ts`, `scheduler.ts` |
| Event Processor | Deduplicate, persist, and broadcast tracking events | `src/events/processor.ts` |
| WebSocket Gateway | Push real-time tracking updates to connected clients | `src/ws/handler.ts`, `broadcaster.ts` |
| REST API | CRUD operations for shipments + health/stats | `src/api/shipments.routes.ts`, `health.routes.ts` |
| Database Layer | Drizzle ORM schema and migrations | `src/db/schema.ts`, `client.ts` |
| Shared Utilities | Logger, error classes, dedup key generator | `src/lib/` |

## Database Schema

| Table | Purpose | Key Fields |
|-------|---------|-----------|
| shipments | Active shipments being tracked | id (UUID), tracking_number, carrier, current_status, last_event_at |
| tracking_events | Immutable event log — source of truth | id (UUID), shipment_id FK, dedup_key UNIQUE, normalized_status, carrier_timestamp |
| carrier_configs | Per-carrier polling configuration | carrier UNIQUE, poll_interval_ms, max_retries, enabled |

## External Integrations

| Service | Purpose | Auth Method |
|---------|---------|------------|
| DHL Tracking API | Fetch parcel tracking events | API key (`DHL-API-Key` header) |
| DPD Tracking API | Fetch parcel tracking events | None (public endpoint) |
| GLS Tracking API | Fetch parcel tracking events | None (public endpoint) |
| BetterStack | Uptime monitoring for `/api/health` | Free tier, external |

## Environment Variables

| Variable | Purpose | Source |
|----------|---------|--------|
| PORT | Server port (default 3000) | `.env` |
| DATABASE_URL | PostgreSQL connection string | `.env` |
| REDIS_URL | Redis connection string | `.env` |
| API_KEYS | Comma-separated valid API keys | `.env` |
| DHL_API_KEY | DHL Tracking API key | DHL Developer Portal |
| DHL_API_BASE_URL | DHL API endpoint | `.env` |
| DPD_API_BASE_URL | DPD tracking endpoint | `.env` |
| GLS_API_BASE_URL | GLS tracking endpoint | `.env` |
| POLL_INTERVAL_*_MS | Per-carrier poll frequency | `.env` |
| WS_MAX_CONNECTIONS | Max WebSocket connections | `.env` |
| DEMO_MODE | Enable demo rate limits + caps | `.env` |

## Commands

| Action | Command |
|--------|---------|
| Dev server | `npm run dev` |
| Run tests | `npx vitest run` |
| Run tests (watch) | `npx vitest` |
| Lint/check | `npx tsc --noEmit` |
| Build | `npm run build` |
| Migrate DB | `npx drizzle-kit migrate` |
| Generate migration | `npx drizzle-kit generate` |

## Key Patterns & Conventions

- File naming: `kebab-case` (e.g., `dhl.adapter.ts`, `shipments.routes.ts`)
- Modules import DOWN only: `lib/` → nothing, `db/` → `lib/`, `adapters/` → `lib/`, `events/` → `lib/`, `db/`, `api/` → `db/`, `lib/`
- Error handling: Custom error classes in `src/lib/errors.ts`, centralized error handler middleware
- Event-first architecture: Event log is source of truth; shipment state is a projection
- Idempotent by default: Every event carries a deterministic dedup_key
- Normalize at boundary: Carrier-specific data never leaks past adapter layer

## Shared Foundation (MUST READ before any implementation)

> These files define the project's shared patterns, configuration, and utilities.
> The AI MUST read these **in full** before writing ANY new code. Never recreate what exists here.

| Category | File(s) | What it establishes |
|----------|---------|-------------------|
| Config | `src/config.ts` | Environment variable loading and validation |
| Error handling | `src/lib/errors.ts` | Centralized error types (ValidationError, NotFoundError, CarrierError, RateLimitError) |
| Logging | `src/lib/logger.ts` | Structured JSON logging via Pino |
| Deduplication | `src/lib/dedup.ts` | Deterministic dedup key generation for tracking events |
| DB client | `src/db/client.ts` | Drizzle ORM client initialization |
| DB schema | `src/db/schema.ts` | All table definitions (shipments, tracking_events, carrier_configs) |
| Adapter types | `src/adapters/types.ts` | CarrierAdapter interface, RawCarrierEvent, NormalizedEvent types |
| Auth middleware | `src/api/middleware/auth.ts` | API key validation for protected endpoints |
| Error middleware | `src/api/middleware/error-handler.ts` | Centralized error response formatting |
| Rate limiter | `src/api/middleware/rate-limit.ts` | Per-endpoint rate limiting |

## Deep References

> For detailed implementation patterns, read the source directly — don't embed here.

| Topic | Where to look |
|-------|--------------|
| Carrier adapters | `src/adapters/` |
| Status mappings | `src/adapters/status-maps/` |
| Event processing | `src/events/` |
| Polling engine | `src/polling/` |
| WebSocket gateway | `src/ws/` |
| REST API routes | `src/api/` |
| Database schema | `src/db/schema.ts` |
| Test patterns | `tests/` |
