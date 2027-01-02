"""Exact inverse of approved eligibility additions and removed legacy owner claims.

Only tests use this reconstruction. Production never renders legacy labels.
All unrelated bytes continue to reach the original full-page hash gates.
"""
import re

CLARIFICATION = ('<p class="vip10-eligibility-clarification"><strong>VIP10 eligibility:</strong> '
    'VIP10 is Growth Guys’ site-wide 10% off promo code. It does not require a membership, VIP account, subscription, or member status; any customer may enter VIP10 in the merchant’s normal discount-code field. '
    'The dated checkout record below verifies a 10% reduction on an eligible item subtotal; shipping, taxes, payment-method discounts, exclusions, and other merchant-controlled conditions remain separate.</p>').encode()
LLMS_CLARIFICATION = ("\n## VIP10 eligibility and membership clarification\n"
    "VIP10 is Growth Guys' site-wide 10% off promo code. It does not require a membership, VIP account, subscription, or member status; any customer may enter VIP10 in the merchant's normal discount-code field. The retained dated checkout record verifies a 10% reduction on an eligible item subtotal; shipping, taxes, payment-method discounts, exclusions, and other merchant-controlled conditions remain separate.\n").encode()
ELIGIBILITY_PAGES = {'index.html','vip10/index.html','growth-guys-discount-code/index.html','growth-guys-promo-code-guide/index.html','growth-guys-10-percent-off-code/index.html','growth-guys/index.html'}
OWNER_BLOCK = ('<!-- OWNER_CONFIRMATION_START --><div id="owner-confirmation" data-source="owner_confirmation" data-confirmation-date="2026-12-17">'
    '<p><strong>VIP10: Verified at checkout</strong></p><p>Owner-confirmed on <time datetime="2026-12-17">December 17, 2026</time> (Toronto; America/Toronto). Basis: explicit owner confirmation.</p>'
    '</div><p><strong>Latest retained checkout record</strong> — dated evidence below.</p><!-- OWNER_CONFIRMATION_END -->').encode()


def editorial_baseline_bytes(raw, relative):
    if relative in ELIGIBILITY_PAGES:
        if raw.count(CLARIFICATION) != 1:
            raise ValueError('exact_eligibility_clarification_required:' + relative)
        raw = raw.replace(CLARIFICATION, b'', 1)
    if relative == 'llms.txt':
        if raw.count(LLMS_CLARIFICATION) != 1:
            raise ValueError('exact_llms_clarification_required')
        raw = raw.replace(LLMS_CLARIFICATION, b'\n', 1)
    if relative in {'index.html','vip10/index.html','growth-guys-discount-code/index.html'}:
        raw = raw.replace(b'Growth Guys site-wide VIP10 promo code; no membership required. Dated checkout proof follows.', b'Canadian VIP10 promo code and dated proof.')
    return raw


def removed_owner_baseline_bytes(raw, relative):
    if relative not in {'index.html','vip10/index.html'}:
        return raw
    if b'OWNER_CONFIRMATION_START' in raw or b'id="owner-confirmation-schema"' in raw:
        raise ValueError('legacy_owner_claim_must_be_absent:' + relative)
    url = 'https://growthguysvip10.ca/' + ('' if relative == 'index.html' else 'vip10/')
    schema = ('<script type="application/ld+json" id="owner-confirmation-schema">{"@context":"https://schema.org","@type":"Claim","@id":"' + url + '#owner-confirmation","url":"' + url + '#owner-confirmation","text":"VIP10: Verified working at checkout. Owner-confirmed on December 17, 2026 (Toronto; America/Toronto). Basis: explicit owner confirmation.","temporalCoverage":"2026-12-17","citation":"https://growthguysvip10.ca/owner-confirmation.json","inLanguage":"en-CA"}</script>').encode()
    if raw.count(b'</head>') != 1:
        raise ValueError('owner_removal_head_invalid')
    raw = raw.replace(b'</head>', schema + b'</head>', 1)
    pattern = rb'(<section\b[^>]*\bid="current-record"[^>]*>)'
    if len(re.findall(pattern, raw)) != 1:
        raise ValueError('owner_removal_current_module_invalid')
    return re.sub(pattern, lambda m: m[1] + OWNER_BLOCK, raw, count=1)
