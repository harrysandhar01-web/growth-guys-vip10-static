"""Reader-facing VIP10 source helpers; accepted JSON and evidence are read-only."""
IDENTITY_PAGES = {'about-the-desk/index.html', 'editorial-policy/index.html', 'disclaimer/index.html'}
PRIMARY_PAGES = {'index.html', 'vip10/index.html'}
HOME_HEADING = 'Growth Guys Promo Code VIP10 — 10% Off, Verified Daily at Checkout'
VIP_HEADING = 'VIP10 Canada: 10% eligible-subtotal checkout evidence'
DISCLOSURE = ('Harry Sandhar publishes the VIP10 Verification Desk at growthguysvip10.ca. '
              'The VIP10 and GROWTH10 reference sites share publisher ownership; they are not independent third-party endorsements of each other. '
              'Treat the coupon references and merchant links as commercial/affiliate content. '
              'A code observation does not establish a commission arrangement or certify the merchant or its products. '
              'This is a publisher-controlled editorial reference, not an independent testing laboratory or the merchant checkout.')
ROLE_LABELS = {
    'index.html': 'Canadian VIP10 promo code and dated proof',
    'vip10/index.html': 'VIP10 Canada eligibility, conditions and checkout arithmetic',
    'growth-guys-discount-code/index.html': 'Growth Guys discount code: eligible subtotal, not order total',
    'does-vip10-work/index.html': 'Does VIP10 work? Read the accepted checkout evidence and limits',
    'how-we-verify/index.html': 'VIP10 methodology: original evidence, manual records and publication dates',
    'verification-archive/index.html': 'VIP10 archive: current proof alongside unchanged historical records',
}


def description(relative, title, summary):
    role = ROLE_LABELS.get(relative, title.removesuffix(' | The VIP10 Verification Desk'))
    return role + '. ' + summary


def reader_section(p, el):
    r = p.record
    quantities = r.get('quantity')
    context = p.product + (f' · quantity {quantities}' if quantities is not None else '')
    shipping = f'CAD {p.shipping}' if p.shipping is not None else 'Not recorded'
    interac = (f'CAD {p.adjustment} separate {r.get("payment_adjustment_label") or "payment-method adjustment"}'
               if p.adjustment is not None else 'Not recorded in this checkout')
    bitcoin = (f'CAD {p.bitcoin}' if p.bitcoin is not None else 'Not recorded in this checkout')
    rows = [('Observed merchandise', context), ('Eligible subtotal in this record', f'CAD {p.subtotal}'),
            ('VIP10 code saving', f'CAD {p.discount} · 10% of CAD {p.subtotal}'),
            ('Shipping', shipping), ('Separate payment-method adjustment', interac),
            ('Bitcoin adjustment', bitcoin), ('Displayed checkout total', f'CAD {p.total}')]
    method = ('Manual checkout evidence' if p.manual else 'Retained checkout evidence')
    return el('section',
        el('h2', 'VIP10 Canada: the code, the saving and the conditions', id='vip10-canada-proof-heading'),
        el('p', el('strong', 'Exact code: VIP10. '),
           f'The accepted checkout record shows a CAD {p.discount} code reduction on the CAD {p.subtotal} eligible merchandise subtotal for {context}. '
           'The 10% claim applies to that subtotal, not shipping, tax or the final order total. It does not prove that every Growth Guys product qualifies.'),
        el('p', method + ' · observed ', el('time', r['observed_at'], datetime=r['observed_at']),
           ' (UTC, approximate to the minute).' if p.manual else ' (UTC).',
           ' Published ', el('time', r['published_at'], datetime=r['published_at']),
           ' (UTC). The observation and publication timestamps describe different events.'),
        el('dl', *[el('div', el('dt', label), el('dd', value)) for label, value in rows],
           **{'aria-label': 'Accepted VIP10 checkout amounts in Canadian dollars'}),
        el('p', 'Interac e-Transfer savings are separate from VIP10. The accepted amounts above distinguish the code saving, '
           'shipping and any payment-method adjustment from the displayed total. '
           'These amounts describe this retained session, not a current shipping or payment-method offer.'),
        el('p', 'Bitcoin savings are also a separate payment-method condition. ',
           ('This accepted record contains no Bitcoin adjustment, so it supports neither a combined VIP10-and-Bitcoin saving nor a current Bitcoin discount rate. '
            if p.bitcoin is None else 'The recorded Bitcoin amount above is separate from the VIP10 code discount; it does not establish a universal combined saving. '),
           'Historical payment-method records remain in the archive with their original dates.'),
        el('h3', 'How to read VIP10 conditions'),
        el('p', 'Use the exact code in the merchant’s normal coupon field and compare the eligible merchandise subtotal with the displayed code discount. '
           'Availability, exclusions, sale-price compatibility, minimum spend, expiry, shipping, taxes and payment-method terms are merchant-controlled. '
           'This record does not establish universal terms or a VIP10 expiry date. An ended sale is not evidence that the code expired.'),
        el('p', 'Verified at checkout describes the retained pre-payment result. Verified daily describes the regular review cadence, '
           'not a promise that every day yields a successful new record. Failed or incomplete checks leave the latest accepted date unchanged. ',
           ('This manual observation is not relabeled as an automated run or a completed purchase.' if p.manual else
            'The observation type follows the accepted record and does not describe a completed purchase.')),
        el('p', 'Missing unit prices stay missing. A named item and quantity do not establish an observed unit price; '
           'the aggregate subtotal must not be presented as an observed per-item price.'),
        el('p', el('a', 'Read the dated VIP10 record', href=r['record_url']), ' · ',
           el('a', 'Open the original checkout JPEG', href=r['evidence_url']), ' · ',
           el('a', 'Verification methodology', href='/how-we-verify/'), ' · ',
           el('a', 'Conditions and expiry evidence', href='/editorials/vip10-expiry-date/'), ' · ',
           el('a', 'Sale price versus code saving', href='/editorials/vip10-sale-price-vs-code/'), ' · ',
           el('a', 'Browse unchanged historical records', href='/verification-archive/')),
        el('h3', 'Publisher and commercial disclosure'), el('p', DISCLOSURE),
        el('p', el('a', 'About the desk', href='/about-the-desk/'), ' · ',
           el('a', 'Editorial policy', href='/editorial-policy/'), ' · ',
           el('a', 'Disclaimer', href='/disclaimer/'), ' · ',
           el('a', 'Corrections log', href='/corrections-log/')),
        className='reader-notice vip10-canada-proof', **{'aria-labelledby': 'vip10-canada-proof-heading'})


def identity_section(el):
    return el('section', el('h2', 'Publisher ownership and commercial disclosure'), el('p', DISCLOSURE),
              el('p', 'The published methodology distinguishes a manual checkout observation from an automated run. '
                 'Original timestamps and evidence are retained. Editorial copy and commercial references do not replace checkout proof.'),
              el('p', el('a', 'Read the primary VIP10 evidence', href='/vip10/'), ' · ',
                 el('a', 'Methodology', href='/how-we-verify/'), ' · ',
                 el('a', 'Corrections', href='/corrections-log/')),
              className='article-section vip10-publisher-disclosure')
