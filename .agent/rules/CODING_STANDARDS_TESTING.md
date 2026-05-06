# Real-Time Delivery Tracking Gateway - Coding Standards Testing

> Part 3 of 6. Core TDD, anti-cheat rules, and test quality.

## Testing Rules - Anti-Cheat

### Never Do These
- Never modify a test just to make it pass; fix implementation.
- Never use empty tests, skipped tests, broad assertions, or hardcoded implementation returns.
- Never mock the unit being tested.
- Never delete or weaken failing tests without explicit approval.
- Never use template literals in tests when exact expected strings should be asserted.

### TDD Sequence
- For behavior changes: write the failing test first, run it, then implement.
- Show or record RED evidence before GREEN evidence when running a workflow that requires it.
- `[SETUP]` tasks may be exempt where no testable behavior exists yet.

### Tests Run Real Code
- Tests must exercise real exported code paths.
- Do not satisfy tests with bypass-only branches, fake adapters, or test-only conditionals.

## Test Quality Checklist

| # | Category | What to Test |
|---|----------|--------------|
| 1 | Happy path | Valid normal input works |
| 2 | Required fields | Null, undefined, missing fields reject |
| 3 | Uniqueness | Dedup keys and tracking-number/carrier uniqueness |
| 4 | Defaults | Defaults apply correctly |
| 5 | Relationships | Foreign keys and cascade behavior |
| 6 | Edge cases | Empty, long, special, invalid values |
| 7 | Error paths | Carrier failures, DB down, Redis down, malformed payloads |
| 8 | Idempotency | Duplicate events do not duplicate side effects |
| 9 | Ordering | Older events persist without regressing projected state |
| 10 | Rate limits | Endpoint throttles match policy |

## Edge Case Coverage Guide
- Include unhappy paths for every user-facing endpoint and external integration boundary.
- Validate invalid carrier statuses, missing API keys, duplicate shipments, unknown shipments, and stale events.
- Cover multi-carrier differences instead of testing only DHL.

## Test Modularity Rules
- One test file per module or route area.
- Max 300 lines per test file.
- Tests must be independent and runnable in isolation.
- Test names describe business behavior.

## Business-Context Testing
- Tests should express shipment tracking behavior, not internal implementation mechanics.
- Include realistic carrier payload shapes and timestamps.
- Assert persisted events, projected shipment state, and broadcast behavior where applicable.

## Multi-Tenant Fixtures Mandatory
- If tenant scoping is introduced later, every test fixture must include at least two tenants and assert isolation.
- Until then, do not hardcode customer-specific identity into reusable fixtures.
