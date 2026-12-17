# Same-observation runner-to-site handoff

The existing runner retains checkout facts and one original browser screenshot. Checkout completeness now requires an explicit visible shipping amount and payment-adjustment reduction. Credit/Visa also requires a distinct visible USD charge. Unknown, hidden or ambiguous money stays `null` and makes checkout incomplete. No totals are derived by the runner.

## Original product-page provenance

Before add-to-cart, the runner reads the exact selected URL, the visible `.product_title`, and a single exact canonical URL. It retains unmodified `page.content()` as `product-<attempt>.html` with its SHA-256 and observation timestamp. The `productSourceHtml` entry binds `path`, `sha256`, `url`, `capturedAt`, `productName` and `addStartedAt`. The add timestamp is persisted before cart mutation.

Each exact-site validator accepts this source instead of requiring a product link in ordinary checkout HTML. It checks the original file/hash, exact permitted product URL, original canonical URL, product title against the checkout item, clean-cart/source/add/code/capture chronology and fifteen-minute continuity. A supplied but invalid product source cannot fall back to a checkout link. Older evidence with an original checkout product link retains its original validation path. Checkout HTML is never modified to add a link.

The private site handoff copies the product HTML with the original screenshot, checkout HTML and structured observation. Durable handoff resume checks its hash and preserves the original observation timestamp. It does not revisit the merchant. Original checkout/screenshot timestamps are never reassigned.

## Genuine localhost browser rehearsal

The browser fixture serves representative WooCommerce product/cart/checkout pages, separate anonymous sessions, exact coupon Ajax, explicit shipping and payment-discount rows, card USD charge, blank personal/card fields, and deliberately attempted order/payment requests. Runner request guards block those requests. The test uses actual Playwright screenshots, not generated PNG substitutes.

Local fixtures explicitly retain `fixture: true`, the `LOCALHOST CONTROLLED MERCHANT FIXTURE — NOT PRODUCTION` context, `githubActions: false` and null GitHub repository/workflow/run/revision fields. The site validator permits a local origin only when both `CHECKOUT_REHEARSAL=isolated-fixture-only` and an `ISOLATED_CHECKOUT_REHEARSAL.json` file are present in an isolated site copy. The marker must identify the exact localhost origin, `fixtureOnly: true`, `merchantVerification: false`, `ownerAcceptance: false` and `publicDeployment: false`.

Local candidates and receipts carry `isolated_fixture_observation` / `validated_isolated_fixture_candidate`, not successful merchant status. The supervisor handoff returns `isolated_fixture_only` and never creates an owner-acceptance request for them. Existing owner acceptance rejects their candidate status. No GitHub provenance is fabricated. Production still requires the substantive original GitHub provenance, exact merchant URL and existing safety, coupon, money, tax/Bitcoin, continuity and source-integrity checks.

## Reproduce against the isolated site branches

From the supervisor repository root:

```bash
export RUNNER_TEST_PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs
export VIP10_SOURCE_ROOT=/absolute/path/to/vip10-source
export GROWTH10_SOURCE_ROOT=/absolute/path/to/growth10-source
node --test systems/v3/test/checkout-runner-site-handoff.test.mjs
node --test systems/v3/test/*.test.mjs
```

Site sources must include the matching `remediation/vip10-engine-handoff-20261216` and `remediation/growth10-engine-handoff-20261216` validator changes. Playwright must have its compatible browser installed. Without a browser/site source the relevant tests report explicit skips; skips do not prove end-to-end coverage.

Optional `ENGINE_HANDOFF_RECEIPT` and `ENGINE_HANDOFF_EVIDENCE_DIR` retain a fixture-only summary and original runner/handoff files. Those files are private test material and must not enter production evidence records.

The dedicated suite exercises Interac and Credit/Visa for both VIP10 and GROWTH10. Negative cases cover missing/unknown/hidden/occluded fields, missing USD charge, blank-field safety, code reapplication after observed gateway change, hash/time/URL/name/canonical mismatch, duplicate coupon, wrong percentage, false total reconciliation, private-source values, tax and Bitcoin, corrupted candidates/private files and durable resume. Bitcoin remains unsupported and blocked.

## Real gaps

Authorized live merchant access remains blocked by the retained HTTP 403 result described in the prior core report. No real merchant request is part of these changes. Actual theme selectors and product canonical/title/variant support must be demonstrated with an authorized genuine observation. Missing shipping or adjustment amounts still block handoff. Parent integration, fresh authorized hosted checks, owner acceptance, deployment and independent public readback remain separate gates.
