# VIP10 owner manual publication

Use this page from your phone or laptop while signed in to **harrysandhar01-web**:

https://github.com/harrysandhar01-web/growth-guys-vip10-static/actions/workflows/owner-manual-publish.yml

1. Choose **Run workflow** and keep branch **main**.
2. Choose **new** and **checkout-payment-screen** for a verified checkout. Use **correction** only for a supported correction to an existing record. Cart-only observations cannot establish checkout verification.
3. Use the original UTC observation instant. If the form asks for Eastern time, convert that instant to America/Toronto and supply YYYY-MM-DD HH:MM. Preserve any available milliseconds in the package. The 21:01 America/Vancouver schedule determines when preflight starts. It does not determine the public date.
4. For **correction**, you may leave the evidence URL, product and prices empty: the current record supplies them. Enter a short reason explaining the original screenshot or record you're correcting.
5. For a new checkout, retain the original public-safe screenshot and [observation.json](operations/manual-checkout/README.md) together. Supply the repository path to the JSON in evidence_package. Compare the code, amounts and SHA-256 before submitting. The validator derives the Toronto day and rejects mismatches and replays. If the observation already exists, repair its deployment instead.
6. Select the owner-confirmation box and press **Run workflow**. Your existing GitHub login is the only authentication; no Manus approval or supervisor acceptance service is required.
7. Open the run to see success/failure. A complete success means the source was committed, GitHub Pages was deployed and the real customer-facing homepage and API both returned the new record. A failed public read-back must not be called successful.

This control is always available for owner-initiated use but cannot guarantee GitHub or internet uptime. The two sites are independent: a failure on the other site does not block this one. Source records and immutable evidence remain retained; corrections create a new superseding record with an audit trail.

**Important:** Enter only genuine observed cart results. No new successful observation means no new verification date. Date corrections may reuse existing original proof; they must accurately reflect when the original observation actually occurred.

For a failed run, check the exact step and error first. Avoid repeatedly restarting a merchant cart check when a retained accepted record is already available.

The previous private supervisor **Owner-approved site publication** workflow only prepared a prepublication bundle and stopped before writing to this site. **Use the linked workflow above** for live manual updates.
