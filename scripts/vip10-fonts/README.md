# Current-route font assets

`self-host-current-fonts.py` changes only the exact observed five font link tags on `/`, `/vip10/`, `/how-we-verify/`, and `/about-the-desk/`. It removes two duplicate Google CSS preloads and two preconnects per route, replacing the original Google stylesheet in place with one `/assets/fonts/vip10/fonts.css` link. All other route bytes remain unchanged. Archives, evidence, accepted records, content, navigation and runtime files are not rewritten.

`manifest.json` records the URL derived from original source, Chromium-like request user agent, original response headers/hash/size, every unique original `fonts.gstatic.com` URL and binary hash/size, and three official Google Fonts family OFL licenses. Each unique font URL was downloaded once. `google-original.css` is the unmodified response. The served CSS changes only those URLs to local paths: all 26 face declarations, subset unicode ranges, order, weights, normal styles and `swap` displays are unchanged. Eight unique WOFF2 binaries total 160,308 bytes; they are not subsetted, converted or recompressed.

## Exact upstream coverage caveat

The existing URL requests DM Sans `opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700`, JetBrains Mono `wght@500;600;700`, and Playfair Display `opsz,wght@5..120,600;5..120,700;5..120,800`. Its actual response returns DM Sans and JetBrains Mono only. Official Playfair Display metadata lists `wght` but not `opsz`. No replacement API URL or absent Playfair face was invented: adding one would change the existing design. The Playfair fallback remains unchanged; its official OFL is included for completeness. Do not claim that Playfair binaries were returned or self-hosted. `manifest.json.coverage` records this limitation. The pinned DM Sans binaries report the internal platform family `DM Sans 9pt` while their CSS family is `DM Sans`.

## Offline and Pages checks

From the repository root:

```sh
python3 -B scripts/self-host-current-fonts.py --public-dir public --check
python3 -B scripts/test-current-fonts.py
node scripts/prepare-pages-tree.mjs public .pages-deploy
python3 -B scripts/self-host-current-fonts.py --public-dir .pages-deploy --check
```

Preparation preflights all source fonts and current routes before deleting/copying output; missing, symlinked, corrupt or unexpected font state fails closed before any route write. Preparation changes only its copied current routes. `--dry-run` validates without writing; a second normal helper run is byte-idempotent. `--check` requires the single-local-link state. Original tags, provenance and CSS are hash-pinned in the helper. `route-preservation.json` records current-route original/current hashes plus a non-font byte hash; `source-preservation.json` pins all pre-existing tracked public files outside these four routes and all tracked evidence/operations files.

## Isolated Chromium checks

Use the locked `tools/independent-runner` Playwright 1.56.1 dependency and installed Chromium. The following finite commands serve only loopback and block all external requests and WebSockets. They do not activate merchant/navigation links, submit forms, or contact production:

```sh
FONT_BROWSER_OUTPUT=/absolute/fresh/results/fonts \
  node scripts/test-current-fonts-browser.mjs .pages-deploy
node scripts/test-production-browser-isolated.mjs --self-test
SITE_CODE=VIP10 ISOLATED_BROWSER_OUTPUT=/absolute/fresh/results/controls \
  node scripts/test-production-browser-isolated.mjs .pages-deploy
```

The font proof runs four routes at two viewports, waits for `document.fonts.ready`, records all face statuses (unused subsets may remain unloaded), verifies genuine loaded/actually rendered custom fonts through CDP, verifies bytes/hashes of served CSS and font responses, and requires zero Google Fonts attempts. A third argument pointing at an original prepared tree additionally compares every heading/paragraph/link/button rectangle, text, links and metadata against the original response. Original Google CSS and fonts are then fulfilled from pinned local bytes, never from an external network.

The existing public browser checker also records additive per-check FontFaceSet and local resource-timing evidence after readiness; existing legacy and extended acceptance rules and 14 detector fixtures remain unchanged. Static and deployment workflows gate helper tests and current/prepared asset checks. This change is not a deployment, whole-site audit, CWV/LCP measurement or Google/ranking outcome claim.
