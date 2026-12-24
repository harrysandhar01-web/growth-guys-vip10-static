"""Reader-facing VIP10 source helpers; accepted JSON and evidence are read-only."""
from decimal import Decimal
IDENTITY_PAGES = {'about-the-desk/index.html', 'editorial-policy/index.html', 'disclaimer/index.html'}
PRIMARY_PAGES = {'index.html', 'vip10/index.html'}
HOME_HEADING = 'Growth Guys Promo Code VIP10 — 10% Off, Verified at Checkout'
VIP_HEADING = 'VIP10 Canada: 10% eligible-subtotal checkout evidence'
DISCLOSURE = ('The VIP10 Verification Desk publishes dated VIP10 checkout records at growthguysvip10.ca. '
              'It is not the Growth Guys merchant and does not handle orders or payments.')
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
    rows = [('Product', context), ('VIP10 discount', f'CAD {p.discount} (10%)')]
    if p.adjustment is not None and Decimal(p.adjustment) > 0:
        rows.append(('Interac e-Transfer savings', f'CAD {p.adjustment}'))
    if p.bitcoin is not None and Decimal(p.bitcoin) > 0:
        rows.append(('Bitcoin savings', f'CAD {p.bitcoin}'))
    return el('section',
        el('h2', 'VIP10', id='vip10-canada-proof-heading'),
        el('p', el('strong', 'Code: VIP10'), ' · Product: ', context, ' · Discount: CAD ', p.discount, ' (10%).'),
        el('dl', *[el('div', el('dt', label), el('dd', value)) for label, value in rows],
           **{'aria-label': 'Accepted VIP10 checkout amounts in Canadian dollars'}),
        el('p', el('a', 'View dated record', href=r['record_url']), ' · ',
           el('a', 'View original checkout evidence', href=r['evidence_url']), ' · ',
           el('a', 'Browse archives', href='/verification-archive/')),
        el('h3', 'Publisher'), el('p', DISCLOSURE),
        className='reader-notice vip10-canada-proof', **{'aria-labelledby': 'vip10-canada-proof-heading'})


def identity_section(el):
    return el('section', el('h2', 'Publisher ownership and commercial disclosure'), el('p', DISCLOSURE),
              el('p', 'The dated record and original evidence remain available for review.'),
              el('p', el('a', 'Read the primary VIP10 evidence', href='/vip10/'), ' · ',
                 el('a', 'Methodology', href='/how-we-verify/'), ' · ',
                 el('a', 'Corrections', href='/corrections-log/')),
              className='article-section vip10-publisher-disclosure')
