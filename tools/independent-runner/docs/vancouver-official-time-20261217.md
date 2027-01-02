# Actual Vancouver 21:01 scheduling

The owner requested 9:01 PM **Vancouver local time**, including applicable daylight-saving changes. On December 17, 2026, official British Columbia guidance states that the March 8, 2026 spring-forward transition was the final clock change. Vancouver did not fall back on November 1, 2026. Pacific time is UTC−07 year-round after that transition.

Source checked December 17, 2026: https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time

Therefore the current 21:01 Vancouver nominal tick is **04:01 UTC on the following calendar day**, not 05:01 UTC. The existing dual UTC cron candidates remain usable, but eligibility must follow actual Vancouver time. The 05:01 candidate is inactive for current dates. Before the March 2026 change, historical Vancouver winter dates correctly use UTC−08.

The earlier development branch used an explicit seasonal America/Los_Angeles fallback. That was caught before any deployment and must not govern production timing. Its retained local receipts are intermediate test evidence for that superseded branch, not acceptance of a correct current Vancouver schedule.

Use America/Vancouver directly when the runtime's IANA database reflects the official change. If an older hosted runtime still falls back in November 2026, use the documented official UTC−07 rule after the March 8 transition and disclose that authoritative compatibility override in timing receipts. Never label America/Los_Angeles as actual Vancouver time.

Observation dates, historical screenshots, accepted records and publication times remain unchanged. New schedule eligibility is derived from the authenticated run's nominal cron tick; queue delay is recorded rather than used as a blanket rejection. GitHub cron is best-effort and does not guarantee wall-clock execution at 21:01.
