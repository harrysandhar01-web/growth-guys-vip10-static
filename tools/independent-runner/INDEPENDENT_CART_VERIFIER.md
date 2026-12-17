# Independent cart-only verifier — feature branch

This is a real, manual GitHub Actions browser runner, not a preflight simulation. It is **not production-ready or validated against a merchant** until configuration, execution and review succeed. The existing V3 planning runner remains unchanged.

Workflow: `.github/workflows/independent-cart-verification.yml`. Choose **one** profile per invocation. GitHub Actions concurrency serializes runs for that profile. There is no schedule, retry loop, checkout submission, database, Manus integration, OpenAI API, publication, or deployment.

## Required configuration

Provide these seven repository Actions secrets for **each** prefix `VIP10_` and `GROWTH10_`:

- `PRODUCT_URL` — approved product URL on merchant origin
- `CART_URL` — approved cart URL on same origin
- `ADD_TO_CART_SELECTOR` — add-to-cart control selector
- `COUPON_SELECTOR` — coupon field selector
- `APPLY_SELECTOR` — apply-coupon control selector
- `CLEAR_CART_SELECTOR` — clear-cart control selector
- `EMPTY_CART_SELECTOR` — selector visible only when the cart is empty

Do not guess URLs or selectors. These may be configured as repository secrets even if they are not confidential. Never put passwords, addresses or payment details in these inputs.

The runner must be manually dispatched from a branch on which GitHub recognizes the workflow. GitHub may require a workflow file to be present on the default branch before manual dispatch is available. Do not merge or enable schedules without review.

## Evidence

A private artifact named `private-cart-<profile>-<run-id>` retains `private-results/<profile>/result.json` and `cart-state.html` for 14 days. Artifacts may contain merchant page text; keep repository and artifact access restricted. The JSON records a fresh timestamp, product heading, observed cart text, parsed monetary values, outcome, and cleanup state. HTML is hashed. No screenshot or public verification record is produced.

Acceptance requires matching visible code, an explicit visible coupon success notice, a matching product heading, a positive 10% discount, and matching subtotal-minus-discount arithmetic. Ambiguous or unsupported cart formats fail closed. Tax, shipping, multi-item carts and unusual checkout layouts may require additional reviewed parsing; no successful status should be published from this first implementation without manual review.

**Limitations:** cleanup requires the configured empty-cart selector to become visible; merchant-specific selector accuracy remains unverified. Likewise, the route guard blocks known checkout/payment paths and external navigations but cannot guarantee coverage of every merchant-specific payment endpoint; merchant-specific review is still required. Review the actual merchant navigation and strengthen allowlisting before running.

VIP10 and GROWTH10 use separate profile configuration and output paths. This feature does not write either static repository. No record publication is implemented. The static snapshots remain staging-only.

## Independent publication prerequisites

After a successful and reviewed merchant observation, add: verified cart-empty readback, hardened navigation/action allowlist, merchant-specific parsing, a private retained evidence integrity review, site-specific publication approval, static snapshot update and route parity checks, plus independent hosting and rollback. Do not alter DNS or live sites until separately authorized.
