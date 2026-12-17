#!/usr/bin/env bash
# Offline static/source checks only; no merchant observation or acceptance.
set -euo pipefail
cd "$(dirname "$0")/.."
run() { printf '\nCOMMAND: '; printf '%q ' "$@"; printf '\n'; "$@"; printf 'EXIT: 0\n'; }
run python3 -B scripts/test-publisher-workflows.py
run node scripts/validate-canonical-snapshot.mjs public
run node scripts/validate-current-record-projection.mjs public
run python3 -B scripts/test-search-presentation.py
run node scripts/prepare-pages-tree.mjs public .pages-deploy
run node scripts/validate-canonical-snapshot.mjs .pages-deploy
run node scripts/validate-seo-snapshot.mjs .pages-deploy
run node scripts/validate-current-record-projection.mjs .pages-deploy
run node scripts/validate-current-facing-projection.mjs public d53a1c6f8d8baa9415240a45239d6c65fccc22b7
run node scripts/validate-current-facing-projection.mjs .pages-deploy
run node scripts/test-pages-sanitizer.mjs
run node --test scripts/test-public-projection-contract.mjs
run python3 -B scripts/test-vip10-source-seo.py
run node --test scripts/test-vip10-runtime.mjs
run node scripts/test-current-record-xml.mjs
run node scripts/test-correction-integrity.mjs
run node scripts/test-checkout-publication-recovery.mjs
run node scripts/test-manual-checkout-publication.mjs
run git diff --check
