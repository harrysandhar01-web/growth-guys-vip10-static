# VIP10 publication and public projection remediation

## Safe integration and dependencies

The owner-authorized publication chain is retained in `harrysandhar01-web/growth-guys-vip10-static`. GitHub Actions, GitHub Pages, Node.js 22 and Python 3 are the publication dependencies. The browser runner's dependency manifest remains in `tools/independent-runner`; this remediation does not create another runner or change that copied source. No ordinary publication step needs Manus, Manus credits, a personal laptop or an interactive browser extension. No new paid service was purchased or configured. Existing GitHub service quotas still apply.

The first isolated safety commit is `c5e278ee4e8e25478b9f92eae72f628e8ebd2ca5`. The follow-up implementation is `de5a24ae542adc1c0d23226442b5599383dc5ec9`. Both are **TESTED — NOT DEPLOYED**. Branch pushes run read-only fixture/static tests; they do not authorize publication. Production main and domains are unchanged.

## Source and deployment gates

The automated publisher consumes only the exact successful same-site owner-authorized acceptance artifact. It authenticates the original source and revalidates retained evidence. It does not navigate the merchant or invent a new observation. A current record reused during recovery does not generate another publication record.

Manual fallback remains explicitly owner-authorized. Main/owner gates protect manual and static deployment. Publisher jobs have site-scoped write permissions; global permissions are read-only. All publisher lanes share `pages` concurrency with `cancel-in-progress:false`, retaining the existing separation between repositories. Before generation, source must still equal the fetched main head. Non-fast-forward pushes remain rejected. A conflicting newer source requires publication-only recovery, not repeating checkout.

Canonical, current-record and SEO validation now run on the sanitized tree before source commits and deployment. Required index generation and read-back failures cannot be suppressed into success. Original accepted JSON, screenshots and historical facts are never replaced to fix a presentation defect.

## Deployment and rollback

Only the owner/integrator may merge the tested branch and authorize production deployment. Do not dispatch production workflows from a remediation branch. Use the existing workflow's main/owner gates and GitHub Pages environment policy. Build with `node scripts/sanitize-automated-checkout-tree.mjs public .pages-deploy`; validate with `validate-canonical-snapshot.mjs`, `validate-seo-snapshot.mjs` and `validate-current-record-projection.mjs` against `.pages-deploy` before deploying.

After deployment, the existing `confirm-live-publication.mjs` performs ordinary and uncached canonical read-back of public pages, slash variants, JSON/XML and evidence. A deployment API success is not acceptance. Retain the resulting read-back and execution artifacts. The projector generates `llms.txt` and compact identity content from the accepted record without changing its observation or publication timestamps.

Rollback should revert only these implementation changes via a new owner-reviewed commit. Do not reset main or restore an old `public/` tree over newer genuine observations. Retain the original main history and latest accepted records. Previous known-good public baseline: accepted record `vip10-checkout-20261216052600-49727167244`, observed `2026-12-16T05:26:00.000Z`, original JPEG SHA-256 `4f81b9254f2702dc4e0f5f3dedf59855e85a110a289dd147326e53bf0a10ee78`. No destructive rollback or production restoration was performed.

## Four independent acceptance gates

1. **Observation:** genuine correct-code checkout evidence with product, actual amounts and original time. The known GitHub merchant HTTP403 security restriction blocks a new unattended observation; do not bypass or repeat it.
2. **Validation:** substantive acceptance and exact artifact binding. Fixtures prove validators and safety paths only, not genuine new merchant acceptance.
3. **Publication:** correct repository/source, deployment and durable publication receipt. A requested or failed publication is not confirmed publication.
4. **Public read-back:** actual supported content consistently served on the canonical site. The last successful accepted observation remains current on failure.

The new private execution receipt always records job status, exact commit, deployment URL when available, and whether a genuine existing read-back receipt was present. It never claims daily checkout acceptance, even when a workflow succeeds. Artifact uploads run after failure as well as success. A failed validation or deployment cannot create a successful daily verification claim.

## Public presentation and privacy

The current API aliases are regenerated from sanitized accepted JSON. Public pages and `llms.txt` identify VIP10 as the exact documented code and `growthguysvip10.ca` as the independent VIP10 Verification Desk website, not the merchant website. No official affiliation, exclusive-code ownership, Google endorsement, invented reviews, fake `sameAs` links or special AI markup is added. Existing Organization, WebSite, WebPage/AboutPage and exact-code Thing IDs link factual content; article dates remain unchanged.

Unsupported global “Verified daily” social/navigation defaults are replaced with dated evidence language. The summary no longer calls a December 10 cart observation newer than the December 16 checkout record. Operational `audit.json`, checkout packages, validator receipts and publication state are excluded from the Pages output, while all original source records remain in GitHub. **The repository is currently public:** source-level confidentiality is therefore not solved by removing files from the public domain. Owner review of repository privacy/access is needed; no access settings were changed.

## Known limitations and escalation

- Real merchant catalog run `49898646532` received HTTP403 “Just a moment…” at `2026-12-16T20:36:17.147Z`. No merchant request was made in this remediation. Owner/merchant-supported authorization is required before unattended checkout can be accepted.
- GitHub Pages `https_enforced:false` remains an owner-permission blocker. The previous session/site token received nonretryable 403. The workflow now reads the setting but does not repeat the PUT or mutate Pages enablement.
- GitHub Pages deployment/cache refresh is not evidence of a global CDN purge. Ordinary and no-cache read-back are required; no cache, DNS or legacy-host setting was changed here.
- Search Console metrics and Google-selected canonical/ranking/AI outcomes are not available. Technical changes do not establish improved ranking or AI citations. No duplicate Google research was undertaken.
- Scheduled production acceptance and actual timely notifications are not proved by fixture/manual GitHub runs.

## Targeted tests

Run `python3 -B scripts/test-publisher-workflows.py`, `node scripts/test-public-presentation.mjs`, `node scripts/test-pages-sanitizer.mjs`, `node scripts/test-checkout-publication-recovery.mjs` and `node scripts/test-manual-checkout-publication.mjs`. These tests use private temporary copies and do not mutate accepted source or contact the merchant. Seven publisher contracts cover failure handling, exact-source/no-op guards, permissions, main gates and sanitized validation before commit. Presentation tests cover original source immutability, screenshot bytes, historical dates/amounts/products/evidence URLs, API equality, schema syntax, snippet controls and Vancouver/legacy date preservation.
