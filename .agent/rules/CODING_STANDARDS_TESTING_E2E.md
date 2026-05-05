# Real-Time Delivery Tracking Gateway - Coding Standards E2E

> Part 5 of 6. Real endpoint testing and production-like environment checks.

## E2E Testing (Real Endpoints)
- E2E tests must hit a running HTTP server, not only in-process route injection.
- Use real PostgreSQL and Redis services.
- Exercise complete user paths: create shipment, poll/process event, read shipment state, receive WebSocket update, delete/unsubscribe.
- E2E commands should be documented in `CODEBASE_CONTEXT.md` once implemented.

## Test Environment Approximates Production
- Environment variable names must match production names.
- Docker service versions should match supported production versions: PostgreSQL 16 and Redis 7.
- Do not rely on in-memory replacements for DB/Redis in E2E tests.

## E2E Failure Handling
- If infra is unavailable, report the missing service clearly.
- Do not mark E2E green when the test suite skipped core paths.
