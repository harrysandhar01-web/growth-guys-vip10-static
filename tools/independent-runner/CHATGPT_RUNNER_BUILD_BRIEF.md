# ChatGPT build brief — independent cart-observation runner adapters

Use this document as the implementation brief for a separate ChatGPT-built runner project. The objective is **not** to replace the current VIP10/GROWTH10 systems immediately. It is to create an independent, testable runner path that can later be connected only after parity and security review.

## Goal

Build multiple **separate runner adapters** that can perform a bounded anonymous guest-cart observation, retain original private evidence, and submit only through the existing site-specific owner validator.

Each adapter is an alternative implementation path—not a parallel bot and not a way to bypass merchant security.

## Planned adapter types

| Adapter | Intended environment | Variation | Current use |
|---|---|---|---|
| A | GitHub Actions + Playwright Chromium | Fresh anonymous browser context | Preflight/model only |
| B | GitHub Actions + Playwright Firefox | Fresh anonymous browser context | Preflight/model only |
| C | GitHub Actions + Playwright WebKit or isolated Chromium | Different reviewed browser/session implementation | Preflight/model only |
| D | Connected owner browser helper | Owner-visible cart-only recovery with private original retention | Separate fallback path |
| E | Read-only status monitor | Checks owner publication/feed/readback after acceptance; never performs a cart action | Separate audit path |

Adapters A–C may be expanded only after each one is reviewed independently. Different browser engines or session contexts do not guarantee a merchant will accept the request and must never be positioned as an evasion method.

## Non-negotiable boundaries

1. **Anonymous guest cart only.** No account login, identity, address, payment entry, checkout submission, order, or purchase.
2. **One site, one code, one evidence stream.** VIP10 and GROWTH10 must stay isolated in configuration, event keys, storage, receipts, publication paths, and logs.
3. **One shared daily ledger per site/date.** Adapters are sequential fallbacks. Never run them concurrently for the same site/date.
4. **Bounded, materially distinct attempts.** Do not repeat the same route/session pair after a merchant 403, transport failure, or browser-session failure. Stop if there is no new approved variation.
5. **Evidence before cleanup.** Retain the original final cart screenshot and a private manifest before removing a coupon or clearing the cart. Hash the original file.
6. **Final cart only.** Capture evidence only after the code and visible monetary discount appear together in the final cart state.
7. **No direct record creation.** Never write a public date, database record, feed entry, or page update from a runner. Send evidence only to the existing site-specific validator.
8. **Acceptance and publication gate.** A public update requires an explicit matching validator acceptance receipt, publication receipt, and live readback.
9. **Stop after success.** Once an accepted/published record exists for the site/date, every remaining adapter stops.
10. **Respect merchant controls.** Classify a 403 or block, retain diagnostics privately, and move only to a materially different approved path within the shared daily limit. Do not try to circumvent access controls.

## Common runner contract

```ts
type RunnerAttempt = {
  profileId: "vip10" | "growth10";
  code: "VIP10" | "GROWTH10";
  dateKey: string; // Toronto calendar date: YYYY-MM-DD
  ledgerKey: string; // profileId:dateKey:github-runner-portfolio
  adapterId: string;
  executionOrder: "sequential";
  anonymousGuestCartOnly: true;
  noCheckoutSubmission: true;
  retainOriginalEvidenceBeforeCleanup: true;
  validatorAcceptanceRequired: true;
  publicationReceiptAndLiveReadbackRequired: true;
};
```

## Required outcomes

```ts
type RunnerOutcome =
  | "cart_evidence_candidate_retained"
  | "merchant_route_blocked"
  | "merchant_403"
  | "transport_failure"
  | "browser_session_failure"
  | "evidence_retention_failed"
  | "owner_service_unavailable"
  | "validator_rejected"
  | "accepted_and_published";
```

## Delivery stages

### Stage 1 — safe local or GitHub preflight

- Build a plan only; do not navigate to a merchant.
- Validate profile/code isolation and daily ledger keys.
- Confirm at most one active attempt and material route/session variation.
- Add unit tests for success stop, evidence retention stop, blocked-route variation, and site isolation.

### Stage 2 — private browser adapter

- Use Playwright in a dedicated fresh context.
- Allow only approved product/cart URLs supplied by configuration.
- Enforce the cart-only boundary in code.
- Capture an original final-cart screenshot only after visible coupon code and visible monetary discount match.
- Hash and store original evidence privately.
- No evidence or record may be public at this stage.

### Stage 3 — validator integration

- Submit the private evidence package to the existing correct owner validator for the matching profile.
- Preserve the validator’s exact accepted/rejected outcome.
- Do not convert a rejection into a published record.

### Stage 4 — post-publication audit

- Only after an explicit publication receipt, read back homepage/current record/history/archive/feed/metadata/sitemap/canonical and slash variants.
- Do not claim crawler/indexing success; report only live readback facts.

## Acceptance tests

- VIP10 evidence can never be routed to GROWTH10, and vice versa.
- A coupon mention without a visible matching monetary discount is rejected.
- A screenshot is retained before coupon/cart cleanup.
- A 403 cannot be reclassified as stock failure or a successful observation.
- The same route/session pair is never repeated after a block.
- A complete accepted record stops all remaining same-day adapters.
- No code path reaches checkout submission, payment, identity, address, order, or purchase.
- A validator rejection changes no public data.

## Explicit non-goals

- Do not build an unlimited retry loop.
- Do not evade merchant access controls or anti-bot systems.
- Do not scrape private/account-only information.
- Do not enable GitHub Pages, DNS changes, or production cutover.
- Do not fabricate timestamps, screenshots, discounts, acceptance, publication, or search-indexing results.
