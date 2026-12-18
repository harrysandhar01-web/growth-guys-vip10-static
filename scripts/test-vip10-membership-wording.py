from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = [
    'public/index.html',
    'public/vip10/index.html',
    'public/growth-guys-discount-code/index.html',
    'public/growth-guys-promo-code-guide/index.html',
    'public/growth-guys-10-percent-off-code/index.html',
    'public/growth-guys/index.html',
]
REQUIRED = [
    'VIP10',
    'site-wide 10% off promo code',
    'does not require a membership',
    'VIP account',
    'subscription',
    'member status',
    'any customer may enter VIP10',
    'discount-code field',
    'eligible item subtotal',
]

for relative in PAGES:
    text = (ROOT / relative).read_text()
    assert text.count('vip10-eligibility-clarification') == 1, relative
    for value in REQUIRED:
        assert value in text, f'{value!r} missing from {relative}'

llms = (ROOT / 'public/llms.txt').read_text()
assert '## VIP10 eligibility and membership clarification' in llms
for value in [
    "VIP10 is Growth Guys' site-wide 10% off promo code",
    'does not require a membership',
    'any customer may enter VIP10',
    'eligible item subtotal',
]:
    assert value in llms, value

# Historical evidence must remain untouched by this editorial clarification.
for relative in [
    'public/api/current-record.json',
    'public/owner-records/vip10-checkout-20261216052600-49727167244/record.json',
]:
    text = (ROOT / relative).read_text()
    assert 'vip10-eligibility-clarification' not in text, relative

print(f'VIP10 membership clarification present on {len(PAGES)} primary pages and llms.txt; evidence records untouched.')
