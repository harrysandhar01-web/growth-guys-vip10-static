# V3 shared supervisor engine

## Current operating status

This directory contains the shared VIP10 and GROWTH10 engine, GitHub-compatible diagnostic scripts, timing resolution, private evidence and acceptance adapters, publication checks, and site-owned recovery integration. It has moved beyond the isolated control-core prototype. Repository source and local tests describe its implemented behavior; this document does not assert a deployment or a successful production checkout.

The central `independent-checkout-runner.yml` workflow provides preflight, localhost rehearsal, existing-record, and catalog-only diagnostics. Its source sets `RUNNER_LIVE: 'false'` and has no scheduled central checkout lane. Scheduled checkout and guarded recovery belong to the separate site repositories. The central watchdog observes site stages and retains private incidents; its cross-repository recovery flag remains disabled.

## Actual Vancouver schedule

The intended daily business tick is **21:01 America/Vancouver**. [Official B.C. guidance](https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time) states that March 8, 2026 was the final spring-forward. There was no November fallback. Current winter ticks therefore occur at **04:01 UTC on the following calendar day**. Historical dates before that transition retain their applicable UTC−08 winter offset.

`lib/supervisor-window.mjs` is the shared timing authority. It uses `America/Vancouver`, with a disclosed official UTC−07 compatibility override for obsolete ICU data only from `2026-03-08T10:00:00Z`. Each site workflow has exactly two seasonal UTC candidates (`04:01` and `05:01`); the helper admits only the candidate matching the one local Vancouver business tick, so the seasonal pair cannot create two accepted executions for one site/date. GROWTH10 and VIP10 remain separate workflows and site profiles. They are released by the same business tick, but GitHub does not guarantee strict ordering between independent workflows; “back-to-back” therefore means same-tick independent execution, not a serialized dependency. See [the timing correction notes](docs/vancouver-official-time-20261217.md).

Authenticated GitHub run creation time and cron identity determine the nominal business date. Queue delay is telemetry, not a blanket rejection. GitHub cron is best-effort and does not guarantee execution at exactly 21:01. Observation timestamps and protected accepted records must not be rewritten to fit a schedule.

## Evidence and recovery boundaries

Site profiles stay separate through observation, original-evidence retention, validator acceptance, publication, and independent readback. A successful Actions run is not checkout acceptance. Acceptance is not publication, and publication is not confirmed live readback.

Retained merchant HTTP 403 security stops forbid repeat probes or bypass. Recovery requires the exact site, business date, source, retained state, and applicable authorization gates. Local mocked timing/watchdog tests perform no authentic merchant request, notification delivery, deployment, or public-record change.

Both site acceptance workflows invoke `execute-checkout-stage-with-recovery.mjs` for scheduled post-capture handoff and acceptance. The site workflows allow up to seven screenshot-capture attempts and six site attempts; recovery is automatic within those bounds and does not wait for owner intervention. Original run/site/date/SHA and screenshot hashes stay bound across restoration. Process-level validation failures and exact-copy staging have persisted two-call limits. Semantic rejection is terminal. Acceptance executes at most once; restoration reuses the original receipt and original acceptance timestamp.

The protected publisher workflow remains separate. Its commit/deployment/readback stages are not wrapped by this new stage adapter. Authenticated owner publication is independent of automated acceptance: `owner-checkout-publish.yml` accepts the reviewed `operations/manual-checkout/<id>/observation.json` route with one genuine evidence image and no automated timestamp requirement, while automated packages retain their stricter validator contract. If automated validation stalls or fails, the authorized recovery publication path is this existing manual GitHub lane—never an alternate publisher, fabricated evidence, or an owner-bypassing route. The manual owner workflow is not automatically dispatched by an automated validator rejection, and GitHub Actions has no direct connected-laptop/My Browser channel; those remain explicit operational limits rather than claims of completion. Merchant access configuration remains disabled pending merchant authorization.

## Local tests

Run the focused timing and watchdog regressions from the supervisor repository root:

```bash
node --test systems/v3/test/supervisor-window.test.mjs \
  systems/v3/test/vancouver-timezone.test.mjs \
  systems/v3/test/github-watchdog*.test.mjs
```

The broader suite remains available through `npm test` in `systems/v3`. Its browser-backed and owner-site integration tests have separate environment requirements.
