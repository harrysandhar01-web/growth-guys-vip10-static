# Manual checkout publication

An authenticated owner can publish a new checkout observation with a single public-safe phone screenshot. Keep the original privately if it contains personal or payment information. A redacted copy of the same capture is suitable for public publication.

Commit the image and an `observation.json` transcription to `operations/manual-checkout/<event>/` in this repository. Record the phone notification minute with its time zone offset. Use a notification tied to the checkout observation, and keep minute precision. No separate timestamp image, validator receipt, or second acceptance step is needed.

```json
{
  "code": "VIP10",
  "checkout_code_applied": true,
  "public_safe_image": true,
  "notification_minute": "2026-11-25T21:03-08:00",
  "image": "checkout.png",
  "product": "Example item",
  "quantity": 1,
  "subtotal": "100.00",
  "discount": "10.00",
  "payment_method": "Interac e-Transfer",
  "payment_discount": "9.00",
  "total": "81.00",
  "estimated_total": true
}
```

Only transcribe observed fields. Shipping, payment method, and payment discount are optional. Mark the checkout flag only when the retained evidence supports the coupon applying on the checkout screen. This route advances verified checkout records.

Use **Owner approved automated checkout publication** on the main branch with the observation JSON path as `evidence_package`, or submit that path through the existing authenticated `operations/owner-checkout-request.json` trigger. The existing Pages deployment and live read-back steps produce the publication result.
