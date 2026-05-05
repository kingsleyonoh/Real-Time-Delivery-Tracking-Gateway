# Modules Index

| File | Module | Summary |
|------|--------|---------|
| $(System.Collections.Hashtable.File) | Carrier Adapters | Abstract DHL/DPD/GLS APIs behind unified interface. Key files: src/adapters/*.adapter.ts. |
| $(System.Collections.Hashtable.File) | Polling Engine | Periodically fetch tracking updates for active shipments. Key files: src/polling/engine.ts, scheduler.ts. |
| $(System.Collections.Hashtable.File) | Event Processor | Deduplicate, persist, and broadcast tracking events. Key file: src/events/processor.ts. |
| $(System.Collections.Hashtable.File) | WebSocket Gateway | Push real-time tracking updates to connected clients. Key files: src/ws/handler.ts, broadcaster.ts. |
| $(System.Collections.Hashtable.File) | REST API | CRUD operations for shipments plus health and stats. Key files: src/api/shipments.routes.ts, health.routes.ts. |
| $(System.Collections.Hashtable.File) | Database Layer | Drizzle ORM schema, client, and migrations. Key files: src/db/schema.ts, client.ts. |
| $(System.Collections.Hashtable.File) | Shared Utilities | Logger, error classes, and dedup key generator under src/lib/. |
