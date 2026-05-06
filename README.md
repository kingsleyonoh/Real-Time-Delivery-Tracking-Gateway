# Real-Time Delivery Tracking Gateway — Multi-carrier parcel tracking over REST and WebSocket

Built by [Kingsley Onoh](https://kingsleyonoh.com) · Systems Architect

## The Problem

Operations teams should not have to check DHL, DPD, and GLS portals one parcel at a time. This gateway gives client systems one API for registering shipments, reading the current state, replaying the event history, and receiving live status changes over WebSocket.

The build targets 3 carriers, 100 active shipments, 500 events per minute, and sub-200ms WebSocket delivery after a status change enters the event pipeline. The remaining unproven item is the 24-hour simulated-load soak; the shorter local and production-like checks are in place.

## Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#3B82F6','primaryTextColor':'#F0F0F5','primaryBorderColor':'#3B82F6','lineColor':'#3B82F6','secondaryColor':'#141418','tertiaryColor':'#0D0D0F','background':'#0D0D0F','mainBkg':'#141418','nodeBorder':'#3B82F6','clusterBkg':'#0D0D0F','clusterBorder':'#33333F','titleColor':'#F0F0F5','edgeLabelBackground':'#141418'}}}%%
graph TB
    Clients[Client Apps]

    subgraph Ingress
        REST[REST API]
        WS[WebSocket Gateway]
    end

    subgraph Core
        Poller[Polling Engine]
        Adapters[Carrier Adapters]
        Processor[Event Processor]
        Jobs[Maintenance Jobs]
    end

    subgraph Storage
        PG[(PostgreSQL)]
        Redis[(Redis Streams)]
    end

    subgraph Carriers
        DHL[DHL API]
        DPD[DPD API]
        GLS[GLS API]
    end

    Clients --> REST
    Clients --> WS
    REST --> PG
    Poller --> PG
    Poller --> Adapters
    Adapters --> DHL
    Adapters --> DPD
    Adapters --> GLS
    Poller --> Processor
    Processor --> PG
    Processor --> Redis
    Redis --> WS
    Jobs --> PG
    Jobs --> Redis
```

## Key Decisions

- I chose an event-first model over direct shipment-state mutation because duplicate and out-of-order carrier updates need a durable audit trail.
- I chose carrier-specific adapters over shared parsing because DHL, DPD, and GLS differ in authentication, payload shape, status codes, and timestamp handling.
- I chose Redis Streams with consumer groups over in-process broadcasting because WebSocket delivery needs recoverable fan-out and stuck-message reclaiming.
- I chose API keys over user accounts and JWT because this is a backend gateway for trusted client systems, not a user platform.
- I chose compiled JavaScript with alias rewriting over runtime TypeScript loaders because production containers should start with plain Node.js.

## Setup

### Prerequisites

- Node.js 22 or newer
- npm
- Docker and Docker Compose
- PostgreSQL 16 and Redis 7, normally started through `docker compose up -d`

### Installation

```bash
git clone https://github.com/kingsleyonoh/Real-Time-Delivery-Tracking-Gateway
cd Real-Time-Delivery-Tracking-Gateway
npm install
```

### Environment

```bash
cp .env.example .env
```

| Variable | Description |
|----------|-------------|
| `PORT` | HTTP server port. Default: `3000`. |
| `HOST` | Bind address. Default: `0.0.0.0`. |
| `NODE_ENV` | `development`, `test`, or `production`. |
| `API_KEYS` | Comma-separated REST API keys for `X-API-Key`. |
| `DATABASE_URL` | PostgreSQL connection string. |
| `POSTGRES_PASSWORD` | PostgreSQL password used by Docker Compose. |
| `REDIS_URL` | Redis connection string. |
| `DHL_API_KEY` | DHL Tracking API key. Required by config validation. |
| `DHL_API_BASE_URL` | DHL tracking endpoint. |
| `DPD_API_BASE_URL` | DPD tracking endpoint. |
| `GLS_API_BASE_URL` | GLS tracking endpoint. |
| `POLL_INTERVAL_DHL_MS` | DHL polling interval in milliseconds. |
| `POLL_INTERVAL_DPD_MS` | DPD polling interval in milliseconds. |
| `POLL_INTERVAL_GLS_MS` | GLS polling interval in milliseconds. |
| `POLL_BATCH_SIZE` | Number of active shipments processed per batch. |
| `WS_MAX_CONNECTIONS` | Maximum active WebSocket connections. |
| `WS_HEARTBEAT_INTERVAL_MS` | WebSocket ping/pong heartbeat interval. |
| `STALE_SHIPMENT_DAYS` | Days before delivered or returned shipments are archived. |
| `STREAM_MAX_LENGTH` | Target maximum length for the Redis `tracking:events` stream. |
| `LOG_LEVEL` | Pino log level. |
| `DEMO_MODE` | Enables demo security defaults such as rate limits and caps. |

### Run

```bash
docker compose up -d
npx drizzle-kit migrate
npm run dev
```

For a production-like local container run, set the production environment variables first, then start the compose stack:

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

## How It Works

1. A client registers a DHL, DPD, or GLS tracking number through `POST /api/shipments`.
2. The polling engine loads enabled carrier configs and queries active shipments by carrier.
3. Each carrier adapter fetches tracking data and normalizes carrier-specific events into the project schema.
4. The event processor drops duplicate `dedup_key` values, stores new events in PostgreSQL, and updates the shipment projection only when the event is newer.
5. The processor publishes each new event to the Redis `tracking:events` stream.
6. The WebSocket broadcaster reads the stream, finds subscribed connections, and pushes JSON updates to clients.
7. Maintenance jobs archive stale delivered or returned shipments and trim the Redis stream.

## Usage

Use `http://localhost:3000` unless you deploy the service yourself. REST endpoints except `/api/health` require `X-API-Key`. WebSocket auth uses `?apiKey=`.

Quick proof with mock carriers:

```bash
npm run demo:mock
```

That script runs migrations, starts the Fastify server on a random local port, registers DHL/DPD/GLS mock shipments, subscribes over WebSocket, processes mock carrier events through the real event processor, verifies duplicate suppression, and confirms REST reads show the in-transit shipments.

Health check:

```bash
curl http://localhost:3000/api/health
```

Register a shipment:

```bash
curl -X POST http://localhost:3000/api/shipments \
  -H "X-API-Key: dev-key-1" \
  -H "Content-Type: application/json" \
  -d '{"tracking_number":"JD014600006209000000","carrier":"dhl","metadata":{"source":"demo"}}'
```

Response shape:

```json
{
  "id": "uuid",
  "tracking_number": "JD014600006209000000",
  "carrier": "dhl",
  "current_status": "registered",
  "metadata": { "source": "demo" },
  "created_at": "2026-05-06T12:00:00.000Z"
}
```

List active DHL shipments:

```bash
curl "http://localhost:3000/api/shipments?carrier=dhl&page_size=25" \
  -H "X-API-Key: dev-key-1"
```

Read a shipment timeline:

```bash
curl http://localhost:3000/api/shipments/{shipment_id}/events \
  -H "X-API-Key: dev-key-1"
```

Subscribe to live updates:

```bash
wscat -c "ws://localhost:3000/ws/track?apiKey=dev-key-1"
```

Then send:

```json
{ "action": "subscribe", "tracking_numbers": ["JD014600006209000000"] }
```

What the gateway handles:

| Concern | Behavior |
|---------|----------|
| Carrier differences | DHL, DPD, and GLS adapters normalize statuses and timestamps before core code sees events. |
| Duplicate events | `tracking_events.dedup_key` is unique and duplicate processing returns without publishing. |
| Out-of-order events | Older events are persisted but do not regress `shipments.current_status`. |
| WebSocket fan-out | Redis subscription maps route stream events to subscribed connections. |
| Poll failures | Carrier calls retry with exponential backoff and log structured errors without crashing the polling loop. |

Endpoint reference:

| Surface | Auth | Purpose |
|---------|------|---------|
| `GET /api/health` | Public | Dependency health for PostgreSQL and Redis. |
| `POST /api/shipments` | `X-API-Key` | Register a shipment for tracking. |
| `GET /api/shipments` | `X-API-Key` | List shipments with cursor pagination and filters. |
| `GET /api/shipments/:id` | `X-API-Key` | Read current shipment state plus events. |
| `GET /api/shipments/:id/events` | `X-API-Key` | Read the oldest-first event timeline. |
| `DELETE /api/shipments/:id` | `X-API-Key` | Soft-delete a shipment so polling ignores it. |
| `GET /api/stats` | `X-API-Key` | Read active shipment and event counts by carrier. |
| `GET /ws/track?apiKey=...` | Query API key | Subscribe and unsubscribe to tracking numbers over WebSocket. |

## Tests

```bash
npm test
npm run test:coverage
npm run demo:mock
npm run check:production-start
```

Latest local validation covered 134 Vitest tests, 83.32% statement/line coverage for unit and integration tests, the mock-carrier WebSocket journey, TypeScript checking, and a production-compose smoke test. The 24-hour soak test remains deferred because it requires wall-clock runtime.

## AI Integration

This project includes machine-readable context for AI tools:

| File | What it does |
|------|-------------|
| [`llms.txt`](llms.txt) | Project summary for LLMs ([llmstxt.org](https://llmstxt.org)) |
| [`AGENTS.md`](AGENTS.md) | Full codebase instructions for AI coding agents |
| [`openapi.yaml`](openapi.yaml) | OpenAPI 3.1 discovery spec for the core REST API |
| [`mcp.json`](mcp.json) | MCP discovery metadata for AI IDEs |

### Cursor / Other AI IDEs

Point your AI agent at `AGENTS.md` for full codebase context.

## Deployment

This project is not live-deployed. `docker-compose.prod.yml` includes a Traefik host label for `tracking.kingsleyonoh.com`, but the URL was not reachable during README generation, and deployment is intentionally out of scope for this project.

### Production Stack

| Component | Role |
|-----------|------|
| `app` | Fastify API, WebSocket gateway, event processor wiring, and maintenance jobs. |
| `postgres` | PostgreSQL 16 storage for shipments, tracking events, and carrier configs. |
| `redis` | Redis 7 storage for event streams and WebSocket subscription maps. |
| `traefik-public` | External reverse-proxy network expected by the compose file. |

### Self-Host

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

Set the environment variables listed in **Setup > Environment** before starting.

---

Full case study, architectural breakdown, and engineering deep-dive at [kingsleyonoh.com/projects/delivery-tracking-gateway](https://www.kingsleyonoh.com/projects/delivery-tracking-gateway)
