# GitHub runner paths

Owner directive 2026-12-30 supersedes conflicting instructions. Schedule 21:01 America/Vancouver for next calendar day's America/Toronto business key. Target 00:15 Toronto (21:15 Vancouver when aligned). BC UTC−07 winter means 21:01 is 23:01 Toronto. Preflight then, resume at Toronto midnight before capturing. VIP10 first then immediately GROWTH10. Manual and automated verification require genuine checkout screenshots and actual untouched UTC observation converted to America/Toronto matching target. Never credit prior-day evidence or date-only confirmations. Preserve originals, history, retry limits, fallback and access stops. Recover missing sites and verify all public projections including PeptideIndex.ca.


## Source-level operating status

The repository contains more than the original planning preflight: shared checkout execution code, localhost capture rehearsals, evidence and acceptance checks, timing receipts, stage monitoring, and site-owned recovery adapters are present. This is a description of source capabilities, not a receipt for deployment, merchant access, accepted evidence, publication, or owner notification.

The central `independent-checkout-runner.yml` workflow keeps `RUNNER_LIVE: 'false'`. It offers four diagnostic modes:

| Mode | Source behavior |
| --- | --- |
| `preflight` | No-network runner checks and site-isolated planning |
| `rehearsal` | Original screenshot rehearsal against localhost fixtures, not merchant verification |
| `existing-record` | Existing accepted-record preservation/readback checks without merchant contact |
| `catalog-only` | Retains the known merchant security stop and fails without another merchant request |

There is no central scheduled checkout lane. Separate site repositories own scheduled verification and guarded local recovery. The central watchdog collects stage status and private incidents; cross-repository recovery remains disabled in its workflow source. Local tests mock external APIs and do not demonstrate live execution.

## 21:01 actual Vancouver timing

The shared helper `lib/supervisor-window.mjs` resolves the intended **21:01 America/Vancouver** business tick. [Official B.C. guidance](https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time) identifies March 8, 2026 as the final spring-forward. Vancouver did not turn clocks back on November 1, 2026.

Run preflight at 21:01 Vancouver. Only the candidate at 00:01 Toronto can capture, at 04:01 UTC in summer or 05:01 UTC in winter. Publication is due at 00:15 Toronto. GitHub cron may be delayed.

The helper uses native `America/Vancouver` rules. From `2026-03-08T10:00:00Z`, obsolete ICU rules may be corrected to official UTC−07 with a disclosed `timezoneRuleSource` and official source URL. No Los Angeles fallback is used. See [the official timing notes](docs/vancouver-official-time-20261217.md).

Authenticated run metadata binds cron eligibility and business date. Queue delay stays in the timing receipt, including execution across UTC or local midnight. Neither delay nor the timezone correction may replace an original observation, screenshot, accepted-record timestamp, or publication timestamp.

## Recovery and evidence safeguards

Recovery is site-isolated and bound to exact original source and retained state. Applicable authorization, one-shot reservations, current-run checks, acceptance, publication, and readback gates remain distinct. A retained merchant HTTP 403 security stop forbids repeat probes and security bypass. Any approved capture must remain anonymous and cart-only, with original private evidence and validator-gated acceptance.

Both site acceptance workflows call `execute-checkout-stage-with-recovery.mjs handoff` and `acceptance`. Successful scheduled captures reuse the exact durable original package. Conversion executes once, validation process-infrastructure calls and exact-copy staging are bounded to two, and actual acceptance executes at most once. Persisted markers live in the original attempt's checkout-state artifact. Reentry restores unchanged receipt bytes instead of recreating an acceptance timestamp.

The protected publisher's projection/commit/deployment/readback stages have no new bounded adapter. Manual-live checkout dispatch is blocked before restore/capture because its independent reservation identity is unfinished. Existing manual evidence publication remains separate and authorized. Do not label these remaining internal boundaries as merchant credential problems.

Run the local timing/watchdog suite from the repository root:

```bash
node --test systems/v3/test/supervisor-window.test.mjs \
  systems/v3/test/vancouver-timezone.test.mjs \
  systems/v3/test/github-watchdog*.test.mjs
```

Passing mocked tests establishes regression behavior only; genuine operational receipts must establish deployment and each production outcome separately.
