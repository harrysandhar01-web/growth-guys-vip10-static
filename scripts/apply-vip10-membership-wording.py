from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLARIFICATION = (
    '<p class="vip10-eligibility-clarification"><strong>VIP10 eligibility:</strong> '
    "VIP10 is Growth Guys’ site-wide 10% off promo code. It does not require a membership, VIP account, subscription, or member status; any customer may enter VIP10 in the merchant’s normal discount-code field. "
    "The dated checkout record below verifies a 10% reduction on an eligible item subtotal; shipping, taxes, payment-method discounts, exclusions, and other merchant-controlled conditions remain separate.</p>"
)

standfirst_pages = {
    "public/vip10/index.html": '<p class="standfirst">VIP10 is presented here as a Growth Guys promo code to test in your own cart; it may also be described as a discount code or coupon code, but the evidence standard stays the same.</p>',
    "public/growth-guys-discount-code/index.html": '<p class="standfirst">People looking for a current Growth Guys discount code can check VIP10 against a documented cart result rather than relying on an undated code list.</p>',
    "public/growth-guys-promo-code-guide/index.html": '<p class="standfirst">VIP10 is a Growth Guys promo code for 10% off site-wide with no minimum in the current accepted cart record. This page explains how to use it and confirm the displayed result.</p>',
    "public/growth-guys-10-percent-off-code/index.html": '<p class="standfirst">VIP10 provides a documented 10% cart discount record at Growth Guys with no minimum in the current accepted record, verified daily at checkout.</p>',
    "public/growth-guys/index.html": '<p class="standfirst">This hub connects Growth Guys discount-code questions to the current VIP10 record while keeping cart evidence, merchant terms, and checkout limits separate.</p>',
}

for relative, marker in standfirst_pages.items():
    path = ROOT / relative
    text = path.read_text()
    if text.count('vip10-eligibility-clarification') > 1:
        raise SystemExit(f"duplicate clarification: {relative}")
    if 'vip10-eligibility-clarification' in text:
        continue
    if text.count(marker) != 1:
        raise SystemExit(f"standfirst marker mismatch: {relative}")
    path.write_text(text.replace(marker, marker + CLARIFICATION, 1))

home = ROOT / "public/index.html"
text = home.read_text()
if 'vip10-eligibility-clarification' not in text:
    marker = '<section aria-label="Historical checkout context"'
    if text.count(marker) != 1:
        raise SystemExit('homepage historical-context marker mismatch')
    text = text.replace(marker, CLARIFICATION + marker, 1)
    home.write_text(text)

llms = ROOT / "public/llms.txt"
text = llms.read_text()
llm_line = (
    "\n## VIP10 eligibility and membership clarification\n"
    "VIP10 is Growth Guys' site-wide 10% off promo code. It does not require a membership, VIP account, subscription, or member status; any customer may enter VIP10 in the merchant's normal discount-code field. The retained dated checkout record verifies a 10% reduction on an eligible item subtotal; shipping, taxes, payment-method discounts, exclusions, and other merchant-controlled conditions remain separate.\n"
)
if '## VIP10 eligibility and membership clarification' not in text:
    llms.write_text(text.rstrip() + llm_line)

# Keep the most important search snippets explicit without changing the dated evidence claim.
for relative in [
    "public/index.html",
    "public/vip10/index.html",
    "public/growth-guys-discount-code/index.html",
]:
    path = ROOT / relative
    text = path.read_text()
    text = text.replace(
        'Canadian VIP10 promo code and dated proof.',
        'Growth Guys site-wide VIP10 promo code; no membership required. Dated checkout proof follows.',
    )
    path.write_text(text)

print('Applied VIP10 no-membership clarification to six public pages and public/llms.txt')
