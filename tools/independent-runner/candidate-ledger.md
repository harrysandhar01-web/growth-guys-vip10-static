# V3 candidate ledger

The candidate ledger is an **in-memory, local-only** state machine for behavior testing. It has no connection to a production database, owner route, browser, scheduler, site, or public page.

A candidate remains private through these transitions:

```text
staged → accepted → published_pending_readback → readback_confirmed
   └── rejected
```

The ledger enforces one site profile plus one event key plus one immutable evidence hash. The same package stages idempotently; a changed package cannot overwrite that event key. An owner-supplied screenshot candidate requires an explicit matching acceptance receipt before publication can even be represented. Read-back confirmation must match the same profile and event key.

This component provides the foundation for a durable recovery path without relaxing evidence or publication requirements.
