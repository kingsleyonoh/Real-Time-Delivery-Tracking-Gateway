# Patterns Index

| File | Pattern | Summary |
|------|---------|---------|
| $(System.Collections.Hashtable.File) | Kebab-case files | Use kebab-case for TypeScript source files such as dhl.adapter.ts and shipments.routes.ts. |
| $(System.Collections.Hashtable.File) | Downward module imports | Modules import only down the dependency hierarchy to avoid circular coupling. |
| $(System.Collections.Hashtable.File) | Centralized error handling | Custom errors live in src/lib/errors.ts and route errors flow through centralized middleware. |
| $(System.Collections.Hashtable.File) | Event-first architecture | Tracking events are the source of truth; shipment status is a projection. |
| $(System.Collections.Hashtable.File) | Deterministic deduplication | Every carrier event has a deterministic dedup_key for idempotent processing. |
| $(System.Collections.Hashtable.File) | Normalize at boundary | Carrier-specific payloads are normalized in adapters before crossing module boundaries. |
