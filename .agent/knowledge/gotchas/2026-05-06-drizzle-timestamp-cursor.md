# Drizzle Cursor Comparisons With PostgreSQL Timestamp Columns

- **Symptom:** Cursor pagination returned the same shipment on page 2 even though the SQL condition compared `coalesce(last_event_at, created_at) < cursor.lastEventAt`.
- **Cause:** The schema uses PostgreSQL `timestamp without time zone`. Passing a JavaScript `Date` parameter through Drizzle/node-postgres can introduce timezone interpretation that does not compare the same way as the stored timestamp value.
- **Solution:** For cursor and date-range filters on these timestamp columns, format the ISO value as a PostgreSQL timestamp literal (`YYYY-MM-DD HH:mm:ss.SSS`) and cast it with `::timestamp` in the Drizzle SQL fragment.
- **Discovered in:** Real-Time Delivery Tracking Gateway, Batch 011, 2026-05-06.
- **Affects:** Drizzle queries that compare JavaScript `Date` parameters against PostgreSQL `timestamp without time zone` columns for pagination or filters.
