# Real-Time Delivery Tracking Gateway - Coding Standards Testing Live

> Part 4 of 6. Mock policy, component policy, and in-process backend integration.

## Live Integration Testing (Mock Policy)

### Do Not Mock What This Project Owns
- PostgreSQL should be tested against a real local test database where integration behavior matters.
- Redis Streams should be tested against real Redis for stream/subscription behavior.
- Fastify routes should be exercised through the real app instance.
- Event processing, polling scheduling, deduplication, and WebSocket subscription logic should use real project code.

### Mock Only External Services
- DHL Tracking API.
- DPD Tracking API.
- GLS Tracking API.
- BetterStack or other external monitoring callbacks.

### Cleanup
- Tests must clean up database rows and Redis keys/streams they create.
- Prefer isolated test data and deterministic timestamps.

## Backend Integration Testing
- Use Supertest or Fastify inject for HTTP route behavior.
- Assert status code, response body, database effect, and emitted event where relevant.
- Start local infrastructure through commands documented in `CODEBASE_CONTEXT.md`.

## Component Testing
- This is currently a backend-only project with no React frontend.
- If a frontend is added, use React Testing Library for component behavior and keep UI tests out of backend integration suites.
