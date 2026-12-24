"""Reader-facing VIP10 source helpers; accepted JSON and evidence are read-only."""
from decimal import Decimal
IDENTITY_PAGES = {'about-the-desk/index.html', 'editorial-policy/index.html', 'disclaimer/index.html'}
PRIMARY_PAGES = {'index.html', 'vip10/index.html'}
HOME_HEADING = 'Growth Guys VIP10 Promo & Coupon Code — 10% Off'
VIP_HEADING = 'VIP10 Canada Coupon Code: 10% Off Eligible Items'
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
    savings = [el('div', el('dt', label), el('dd', value)) for label, value in rows]
    return el('section',
        el('h2', 'Save with VIP10', id='vip10-canada-proof-heading'),
        el('p', 'Use VIP10 at checkout to save 10% on the eligible item subtotal.'),
        el('div',
            el('article', el('h3', 'Your current savings'),
                el('dl', *savings, **{'aria-label': 'Current VIP10 savings in Canadian dollars'}),
                className='customer-card customer-card--savings'),
            el('article', el('h3', 'How to use VIP10'),
                el('ol', el('li', 'Add eligible items to your cart.'),
                   el('li', 'Enter VIP10 at checkout.'),
                   el('li', 'Confirm the discount before completing payment.')),
                className='customer-card'),
            className='customer-card-grid'),
        el('p', el('a', 'View the dated checkout record', href=r['record_url']), ' · ',
           el('a', 'View the original checkout screenshot', href=r['evidence_url']), ' · ',
           el('a', 'Browse past records', href='/verification-archive/')),
        el('p', DISCLOSURE, className='customer-boundary'),
        className='reader-notice vip10-canada-proof', **{'aria-labelledby': 'vip10-canada-proof-heading'})


def identity_section(el):
    return el('section', el('h2', 'Publisher ownership and commercial disclosure'), el('p', DISCLOSURE),
              el('p', 'The dated record and original evidence remain available for review.'),
              el('p', el('a', 'Read the primary VIP10 evidence', href='/vip10/'), ' · ',
                 el('a', 'Methodology', href='/how-we-verify/'), ' · ',
                 el('a', 'Corrections', href='/corrections-log/')),
              className='article-section vip10-publisher-disclosure')
