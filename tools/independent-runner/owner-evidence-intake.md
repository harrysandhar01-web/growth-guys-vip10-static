# Owner evidence intake

Place one site-separated package under `owner-evidence/vip10/` or `owner-evidence/growth10/` on a private review branch. The package must include a `manifest.json` and original evidence files referenced by HTTPS URLs and SHA-256 hashes.

The manifest must include:

- `profileId`: exactly `vip10` or `growth10`.
- `code`: exactly `VIP10` for `vip10`, or `GROWTH10` for `growth10`.
- `source`: `owner-supplied` and `ownerAttestation: true`.
- `observation.date`, `observation.timezone`, and a truthful context. Use `observation.observedAt` when the exact observation time is known; otherwise the package is held for timestamp review.
- At least one unaltered `original-screenshot` with a valid SHA-256 hash, HTTPS URL, and capture timestamp.
- `visibleFacts.lineItems` and `visibleFacts.totals`, including currency, subtotal, discount, and total. The validator requires `total = subtotal - discount` to cents and a positive discount.

The GitHub Actions review workflow retains the review bundle as a private artifact. It does not merge a branch, deploy a site, create a public record, or publish an event. Publication requires a separate explicit owner approval workflow after site-specific validation.
