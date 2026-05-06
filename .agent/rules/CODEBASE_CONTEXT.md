# Real-Time Delivery Tracking Gateway - Codebase Context

> Last updated: 2026-05-05
> Template synced: 2026-05-05

## Tech Stack

| Layer | Technology |
|-------|------------|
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

```text
delivery-tracking-gateway/
  src/
    server.ts
    config.ts
    adapters/
      types.ts
      dhl.adapter.ts
      dpd.adapter.ts
      gls.adapter.ts
      status-maps/
    polling/
    events/
    ws/
    api/
    db/
    lib/
  tests/
    unit/
    integration/
  docker-compose.yml
  Dockerfile
  drizzle.config.ts
  package.json
  tsconfig.json
  vitest.config.ts
  .env.example
  docs/
```

## Key Modules

See `.agent/knowledge/modules/_index.md` for one file per module.

## Database Schema

| Table | Purpose | Key Fields |
|-------|---------|------------|
| shipments | Active shipments being tracked | id (UUID), tracking_number, carrier, current_status, last_event_at |
| tracking_events | Immutable event log, source of truth | id (UUID), shipment_id FK, dedup_key UNIQUE, normalized_status, carrier_timestamp |
| carrier_configs | Per-carrier polling configuration | carrier UNIQUE, poll_interval_ms, max_retries, enabled |

## External Integrations

| Service | Purpose | Auth Method |
|---------|---------|-------------|
| DHL Tracking API | Fetch parcel tracking events | API key (`DHL-API-Key` header) |
| DPD Tracking API | Fetch parcel tracking events | None (public endpoint) |
| GLS Tracking API | Fetch parcel tracking events | None (public endpoint) |
| BetterStack | Uptime monitoring for `/api/health` | Free tier, external |

## Environment Variables

| Variable | Purpose | Source |
|----------|---------|--------|
| PORT | Server port (default 3000) | `.env` |
| DATABASE_URL | PostgreSQL connection string | `.env` |
| POSTGRES_PASSWORD | PostgreSQL password for production Docker Compose | VPS environment / `.env` |
| REDIS_URL | Redis connection string | `.env` |
| API_KEYS | Comma-separated valid API keys | `.env` |
| DHL_API_KEY | DHL Tracking API key | DHL Developer Portal |
| DHL_API_BASE_URL | DHL API endpoint | `.env` |
| DPD_API_BASE_URL | DPD tracking endpoint | `.env` |
| GLS_API_BASE_URL | GLS tracking endpoint | `.env` |
| POLL_INTERVAL_*_MS | Per-carrier poll frequency | `.env` |
| WS_MAX_CONNECTIONS | Max WebSocket connections | `.env` |
| DEMO_MODE | Enable demo rate limits and caps | `.env` |

## Commands

| Action | Command |
|--------|---------|
| Dev server | `npm run dev` |
| Run tests | `npx vitest run` |
| Run tests (unit only) | `npx vitest run tests/unit` |
| Run tests (integration only) | `npx vitest run tests/integration` |
| E2E tests | `N/A - not configured yet` |
| Lint/check | `npx tsc --noEmit` |
| Build | `npm run build` |
| Start infra | `docker compose up -d` |
| Stop infra | `docker compose down` |
| Check infra | `docker compose ps` |
| Migrate DB | `npx drizzle-kit migrate` |
| Generate migration | `npx drizzle-kit generate` |

## Key Patterns & Conventions

See `.agent/knowledge/patterns/_index.md` for one file per pattern.

## Shared Foundation (MUST READ before any implementation)

See `.agent/knowledge/foundation/_index.md` for one file per shared foundation primitive. Read the relevant foundation files before writing new implementation code.

## Deep References

For detailed implementation patterns, read the source directly. Do not embed long source summaries here.

| Topic | Where to look |
|-------|---------------|
| Carrier adapters | `src/adapters/` |
| Status mappings | `src/adapters/status-maps/` |
| Event processing | `src/events/` |
| Polling engine | `src/polling/` |
| WebSocket gateway | `src/ws/` |
| REST API routes | `src/api/` |
| Database schema | `src/db/schema.ts` |
| Test patterns | `tests/` |
