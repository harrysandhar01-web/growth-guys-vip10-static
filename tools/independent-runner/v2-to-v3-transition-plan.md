# V2 → V3 transition plan

## Baseline evidence

On October 11, 2026, the local V2 workspace passed **15/15 isolated tests** and syntax checks. This is a local validation result only; it does not prove deployment or production connectivity.

Validated V2 behaviors to retain:

| Behavior | Retain in V3? | Reason |
|---|---:|---|
| Explicit merchant 403 handling | Yes | Prevents a blocked page from being mistaken for an empty cart or product issue |
| Route/session variation after a failure | Yes | Avoids repeating the same failed route |
| Clean-cart confirmation | Yes | Keeps a previous basket/coupon from contaminating an observation |
| Candidate staging and durable rejection details | Yes | Preserves useful incomplete work instead of silently losing it |
| Separate observation, publication, and read-back states | Yes | Prevents a successful cart observation from being conflated with a published record |
| Code and namespace isolation | Yes | Keeps VIP10 and GROWTH10 identities separate |
| Route-variant and post-publication read-back | Yes | Detects stale or inconsistent public surfaces |

## Do not carry forward unchanged

| Pattern | V3 decision |
|---|---|
| Local-only deployment assumptions | Replace with an explicit deployment status and environment-health check |
| Screenshot intake requiring browser-captured dual evidence for every case | Replace with a distinct **owner-supplied evidence package** lane; it still requires provenance and validator acceptance |
| Any task-binding dependency that blocks a valid retained package | Make task coordination optional; acceptance and publication must use the owner-authorized control path |
| Repeated task copies for retries | Use one event/package identity, one recovery record, and one canonical workflow per site |
| Browser/provider-specific assumptions | Keep adapters site-profile specific behind a shared engine contract |

## V3 shared-engine design

```text
shared supervisor engine
├── VIP10 profile
│   ├── VIP10 code, domains, validator, records, and evidence storage
│   └── VIP10 publication/read-back routes
└── GROWTH10 profile
    ├── GROWTH10 code, domains, validator, records, and evidence storage
    └── GROWTH10 publication/read-back routes
```

The engine can share classification, recovery, evidence-package interfaces, editorial coordination, and audit standards. It must never share accepted records, screenshots, codes, event keys, publication pointers, or owner credentials.

## Owner-supplied evidence lane

This lane is designed to prevent a valid original screenshot package from being lost merely because a browser adapter did not retain a machine artifact. It does **not** bypass evidence requirements.

1. Retain original bytes unchanged and calculate a digest.
2. Capture visible product, quantity, code, discount, subtotal, tax, total, and cart boundary.
3. Record the owner-supplied observation context separately from screenshot capture metadata.
4. Record any uncertainty explicitly instead of changing timestamps.
5. Submit to the correct site’s authoritative validator.
6. Persist a complete acceptance or rejection receipt.
7. Publish only after acceptance, then perform route-variant read-back.

## Completion gates before V3 deployment

- Authoritative source for both owner sites is available and independently verified.
- Site-specific validator contracts are defined and tested.
- No old private evidence, secrets, cookies, or stale bindings are imported.
- V3 passes local behavior tests and a non-mutating environment health check.
- A staged deployment and rollback plan is approved.
- No public site migration occurs until independent no-cache read-back passes.
