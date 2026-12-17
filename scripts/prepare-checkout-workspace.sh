#!/usr/bin/env bash
# The owner's historical receipt is tracked at the same relative path the
# acceptance artifact requires. Keep it in Git and the original checkout.
set -euo pipefail
: "${GITHUB_SHA:?}" "${RUNNER_TEMP:?}" "${GITHUB_OUTPUT:?}"
test "$(git rev-parse --verify HEAD)" = "$GITHUB_SHA"
root=$(mktemp -d -- "$RUNNER_TEMP/checkout-acceptance.XXXXXXXX")
git archive --format=tar "$GITHUB_SHA" -- . ':(exclude)operations/accepted-checkout.json' |
  tar -xf - -C "$root"
test -s "$root/public/api/current-record.json"
test -s "$root/scripts/accept-checkout-evidence.mjs"
# No existing receipt or private payload may become this run's artifact.
for item in operations/accepted-checkout.json operations/automated-checkout; do
  test ! -e "$root/$item" && test ! -L "$root/$item" || exit 1
done
printf 'root=%s\n' "$root" >> "$GITHUB_OUTPUT"
