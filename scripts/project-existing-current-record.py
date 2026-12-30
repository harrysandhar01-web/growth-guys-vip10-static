"""Project accepted current JSON into existing public routes; never publish evidence.

Usage: python3 scripts/project-existing-current-record.py [--public-dir PATH] [--dry-run]
Only HTML routes with existing current modules are considered. Accepted JSON, owner
blocks, dated archive routes, original evidence, rows and calendars are read-only.
"""
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from html import escape, unescape
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo
import argparse
import json
import re
import sys
import subprocess
sys.path.insert(0, str(Path(__file__).resolve().parent))
from vip10_reader_content import (IDENTITY_PAGES, PRIMARY_PAGES, HOME_HEADING,
                                 VIP_HEADING, description, reader_section, identity_section)
from vip10_current_metadata import ROUTES as METADATA_ROUTES, webpage as metadata_webpage

BASE_PAGES = (
    'index.html', 'vip10/index.html', 'growth-guys-discount-code/index.html',
    'does-vip10-work/index.html', 'how-we-verify/index.html',
    'verification-archive/index.html',
)
MODULES = {
    'current-record-refresh', 'verification-record-summary',
    'current-verification-banner', 'search-evidence-module',
    'verification-artifact', 'ledger-section', 'evidence-visual-summary',
    'verification-dashboard-grid-status', 'verification-summary',
    'system-status-grid', 'status-band', 'btc-savings-notice',
}
PROTECTED_CLASSES = {
    'historical-record-refresh', 'verification-calendar',
    'verification-calendar-card', 'verification-calendar-day',
}
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
        'link', 'meta', 'param', 'source', 'track', 'wbr'}
OWNER = re.compile(r'<!--\s*OWNER_RECORD_START\s*-->[\s\S]*?<!--\s*OWNER_RECORD_END\s*-->')
HOST = 'https://growthguysvip10.ca'
HOME_SEARCH_TITLE = 'Growth Guys VIP10 Promo & Coupon Code | 10% Off'
DESK_TITLE_SUFFIX = ' | The VIP10 Verification Desk'
SCREENSHOT_LIMITATION_REF = 'vip10-checkout-20261216052600-49727167244'
SCREENSHOT_LIMITATION_NOTE = ('Evidence note: The linked screenshot shows three MOTS-c items, CAD $360.00 subtotal, '
                              'the Coupon: vip10 line with a CAD $36.00 reduction, CAD $20.00 shipping, '
                              'the separate CAD $32.40 Interac e-Transfer reduction, and CAD $311.60 total.')
# Only remove the trailing date tokens formerly appended by this projector.
GENERATED_TITLE_DATES = re.compile(
    r'(?:\s*[·|]\s*(?:January|February|March|April|May|June|July|August|'
    r'September|October|November|December) \d{1,2}, \d{4})+\s*$'
)


class Raw(str):
    """An unchanged literal from the original HTML, not generated text."""


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


@dataclass
class Element:
    tag: str
    props: dict = field(default_factory=dict)
    key: object = None
    opening: str = None
    closing: str = None
    original_props: dict = None

    @property
    def children(self):
        value = self.props.get('children', [])
        return value if isinstance(value, list) else [value]

    @property
    def classes(self):
        return set(str(self.props.get('className', '')).split())

    def put(self, *children):
        if isinstance(self.key, str) and self.key == plain(self.children):
            self.key = plain(children)
        self.props['children'] = list(children)


def normalize_primary_current_modules(html, relative):
    """Keep one current module on all current-facing and verification-history pages."""
    if relative not in (*BASE_PAGES, 'verification-history/index.html'):
        return html
    pattern = re.compile(r'<(section|div)\b[^>]*>[\s\S]*?</\1>', re.I)
    matches = []
    for match in pattern.finditer(html):
        opening = match[0].split('>', 1)[0] + '>'
        if re.search(r'(?:current-record-refresh|verification-record-summary|current-verification-banner)', opening, re.I) or 'id="current-record"' in opening:
            matches.append(match)
    if not matches:
        raise ValueError('current_projection_missing:' + relative)
    if len(matches) > 1:
        pieces, cursor = [], 0
        for match in matches[1:]:
            start, end = match.span()
            pieces.append(html[cursor:start])
            cursor = end
        pieces.append(html[cursor:])
        html = ''.join(pieces)
    remaining = []
    for match in pattern.finditer(html):
        opening = match[0].split('>', 1)[0] + '>'
        if re.search(r'(?:current-record-refresh|verification-record-summary|current-verification-banner)', opening, re.I) or 'id="current-record"' in opening:
            remaining.append(match)
    if len(remaining) != 1 or html.count('id="current-record"') > 1:
        raise ValueError('current_projection_not_unique:' + relative)
    if re.search(r'10%\s*19%', html, re.I):
        raise ValueError('malformed_discount_wording:' + relative)
    return html


def el(tag, *children, **props):
    props['children'] = list(children)
    return Element(tag, props)


def descendants(node):
    for child in node.children:
        if isinstance(child, Element):
            yield child
            yield from descendants(child)


def plain(value):
    if isinstance(value, Element):
        return ''.join(plain(x) for x in value.children)
    if isinstance(value, (list, tuple)):
        return ''.join(plain(x) for x in value)
    return unescape(str(value)) if value is not None else ''


def decode(value):
    if isinstance(value, list):
        if len(value) == 4 and value[0] == '$' and isinstance(value[3], dict):
            return Element(value[1], {k: decode(v) for k, v in value[3].items()}, value[2])
        return [decode(x) for x in value]
    if isinstance(value, dict):
        return {k: decode(v) for k, v in value.items()}
    return value


def encode(value):
    if isinstance(value, Element):
        return ['$', value.tag, value.key, {k: encode(v) for k, v in value.props.items()}]
    if isinstance(value, list):
        return [encode(x) for x in value]
    if isinstance(value, dict):
        return {k: encode(v) for k, v in value.items()}
    return value


class Document(HTMLParser):
    """Keep original tag spelling/attributes/text; unlike a DOM serializer, no churn."""
    def __init__(self, source):
        super().__init__(convert_charrefs=False)
        self.source = source
        self.lines = [0] + [m.end() for m in re.finditer('\n', source)]
        self.root = Element('document', {'children': []})
        self.stack = [self.root]
        self.feed(source)
        self.close()

    def literal(self):
        line, col = self.getpos()
        start = self.lines[line - 1] + col
        return self.source[start:self.source.find('>', start) + 1]

    def add(self, value):
        if isinstance(value, str):
            value = Raw(value)
        self.stack[-1].props['children'].append(value)

    def handle_starttag(self, tag, attrs):
        props = {('className' if k == 'class' else k): v for k, v in attrs}
        original_props = dict(props)
        props['children'] = []
        node = Element(tag, props, opening=self.get_starttag_text(),
                       closing='', original_props=original_props)
        self.add(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.stack.pop()

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                self.stack[index].closing = self.literal()
                del self.stack[index:]
                return
        self.add(self.literal())

    def handle_data(self, text):
        self.add(text)

    def handle_entityref(self, name):
        self.add('&' + name + ';')

    def handle_charref(self, name):
        self.add('&#' + name + ';')

    def handle_comment(self, text):
        self.add('<!--' + text + '-->')

    def handle_decl(self, text):
        self.add('<!' + text + '>')


def render(value):
    if isinstance(value, list):
        return ''.join(render(x) for x in value)
    if not isinstance(value, Element):
        return str(value) if isinstance(value, Raw) else escape(str(value), quote=False) if value is not None else ''
    if value.tag == 'document':
        return render(value.children)
    props = {k: v for k, v in value.props.items() if k != 'children'}
    if value.opening is not None:
        opening = value.opening
        for key, item in props.items():
            if value.original_props.get(key) == item:
                continue
            attr = 'class' if key == 'className' else key
            replacement = attr + '="' + escape(str(item), quote=True) + '"'
            pattern = re.compile(r'\b' + re.escape(attr) + r'\s*=\s*(?:"[^"]*"|\x27[^\x27]*\x27)', re.I)
            if pattern.search(opening):
                opening = pattern.sub(lambda _: replacement, opening, count=1)
            else:
                opening = re.sub(r'(/?>)$', lambda m: ' ' + replacement + m[1], opening)
        closing = value.closing
    else:
        opening = '<' + value.tag + ''.join(
            ' ' + ('class' if k == 'className' else k) + '="' + escape(str(v), quote=True) + '"'
            for k, v in props.items()) + '>'
        closing = '' if value.tag in VOID else '</' + value.tag + '>'
    if value.tag == 'script':
        return opening + ''.join(str(x) for x in value.children) + closing
    return opening + render(value.children) + closing


class Projection:
    def __init__(self, record, state, relative):
        assert record['code'] == 'VIP10' and state['latest'] == record['record_reference']
        self.record, self.state, self.relative = record, state, relative
        self.checkout = record.get('observation_type') == 'checkout' or record['status'] == 'Verified at checkout'
        observed_utc = datetime.fromisoformat(record['observed_at'].replace('Z', '+00:00'))
        vancouver = record.get('observed_timezone') == 'America/Vancouver'
        if vancouver:
            # BC remains at UTC−07 after the March 8, 2026 transition. Older
            # system tzdata incorrectly returns PST for later winters.
            zone = (timezone(timedelta(hours=-7))
                    if observed_utc >= datetime(2026, 3, 8, 10, tzinfo=timezone.utc)
                    else ZoneInfo('America/Vancouver'))
            self.observed = observed_utc.astimezone(zone)
            date_observed = self.observed
        elif record.get('observed_timezone') == 'UTC':
            self.observed = observed_utc.astimezone(timezone.utc)
            date_observed = self.observed
        else:
            self.observed = observed_utc.astimezone(ZoneInfo('America/Toronto'))
            date_observed = observed_utc  # Preserve the historical VIP UTC date.
        self.date = f'{date_observed:%B} {date_observed.day}, {date_observed.year}'
        zone_label = f'{self.observed:%Z}'
        if vancouver:
            offset = self.observed.strftime('%z').replace('-', '−')
            zone_label = f'Vancouver (UTC{offset[:3]}:{offset[3:]})'
        self.manual = record.get('run_type') in ('manual', 'checkout') and record.get('observed_time_precision') == 'minute'
        seconds = '' if self.manual else f':{self.observed.second:02d}'
        precision = ' (approx.)' if self.manual else ''
        self.time = f"{self.date} at {self.observed.hour % 12 or 12}:{self.observed.minute:02d}{seconds} {'a.m.' if self.observed.hour < 12 else 'p.m.'} {zone_label}{precision}"
        # A UTC date and Toronto wall-clock date can differ. Never combine them.
        if not vancouver:
            local_date = f'{self.observed:%B} {self.observed.day}, {self.observed.year}'
            self.time = f"{local_date} at {self.observed.hour % 12 or 12}:{self.observed.minute:02d}{seconds} {'a.m.' if self.observed.hour < 12 else 'p.m.'} {zone_label}{precision}"
        self.product = record['product_name']
        self.subtotal = self.amount('subtotal_cad')
        self.discount = self.amount('discount_cad')
        self.total = self.amount('total_cad')
        self.method = 'Verified at checkout' if self.checkout else ('Checkout verification' if record['method'] == 'Automated laptop checkout verification' else record['method'])
        self.status = record['status']
        self.payment_label = record.get('payment_adjustment_label') or (
            'Interac e-Transfer discount' if record.get('payment_method') == 'Interac e-Transfer'
            else 'Payment discount')
        self.scope = record['scope'].replace('Automated verification stopped at the checkout/payment screen.', 'Checked before payment.')
        self.evidence_note = SCREENSHOT_LIMITATION_NOTE if record['record_reference'] == SCREENSHOT_LIMITATION_REF else None
        self.benefit = f'VIP10 saved CAD {self.discount} (10%) on {self.product}.'
        self.breakdown = f'CAD {self.subtotal} item subtotal − CAD {self.discount} VIP10 code discount'
        self.adjustment = None  # A cart alone does not establish a checkout payment discount.
        self.bitcoin = self.amount('bitcoin_adjustment_cad') if record.get('bitcoin_adjustment_cad') is not None else None
        if self.checkout:
            self.shipping = self.amount('shipping_cad') if record.get('shipping_cad') is not None else None
            self.adjustment = self.amount('currency_fee_discount_cad') if record.get('currency_fee_discount_cad') is not None else None
            self.charge = self.amount('charge_usd') if record.get('charge_usd') is not None else None
            if self.shipping is not None:
                self.breakdown += f' + CAD {self.shipping} shipping'
            if self.adjustment is not None:
                self.breakdown += f' − CAD {self.adjustment} {self.payment_label}'
            if self.bitcoin is not None and Decimal(self.bitcoin) > 0:
                self.breakdown += f' − CAD {self.bitcoin} Bitcoin discount'
            total_label = 'estimated total' if record.get('estimated_total') else 'displayed total'
            self.breakdown += f'; CAD {self.total} {total_label}.'
            self.summary = f'VIP10: 10% off {self.product}, verified at checkout {self.date}. CAD {self.total} {total_label}.'
        else:
            self.breakdown += f'; CAD {self.total} displayed total.'
            self.summary = f'VIP10: 10% off {self.product}, cart observed {self.date}. CAD {self.total} displayed total.'
        self.title = ''
        self.description = ''
        self.customer_summary = f'Verified at checkout. VIP10 applied CAD {self.discount} off {self.product}'
        if record.get('quantity') is not None:
            self.customer_summary += f", quantity {record['quantity']}"
        self.customer_summary += f', priced at CAD {self.subtotal}.'
        if self.adjustment is not None:
            self.customer_summary += f' Payment discount: {self.payment_label}, CAD {self.adjustment}.'
        if self.bitcoin is not None and Decimal(self.bitcoin) > 0:
            self.customer_summary += f' Payment discount: Bitcoin discount, CAD {self.bitcoin}.'
        if self.checkout and self.shipping is not None:
            self.customer_summary += f' Shipping: CAD {self.shipping}.'
        self.customer_summary += f' Total: CAD {self.total}. Verified {self.date}'
        self.customer_summary += ', Vancouver.' if vancouver else '.'
        self.answers = {
            'What is the Growth Guys discount code?': self.benefit + ' ' + self.summary,
            'What does verified at checkout mean here?': f'{self.method} retained the code response, item, discount and displayed checkout amounts on {self.time}. {self.scope} This is evidence for that session, not a guarantee for every product or future checkout.',
            'How should a reader use a current verification record?': self.benefit + ' Observed ' + self.time + '. ' + self.breakdown + ' Compare the retained record with the merchant’s live checkout and current terms for your own session.',
        }

    def amount(self, key, default=None):
        value = self.record.get(key, default)
        if value is None:
            raise ValueError('Accepted current record is missing ' + key)
        return format(Decimal(str(value)), '.2f')

    def clean_title(self, value):
        value = GENERATED_TITLE_DATES.sub('', value.strip().removesuffix(DESK_TITLE_SUFFIX))
        value = re.sub(r'\s*[·|—]\s*Latest .*$', '', value)
        if '10% Off Site-wide' in value or '10% Off Site-wide,…' in value:
            value = 'Growth Guys VIP10 — 10% item discount verified at checkout' if self.checkout else 'Growth Guys VIP10 — dated cart discount evidence'
        if self.checkout:
            value = value.replace('documented cart results', 'documented checkout evidence')
            value = value.replace('What a dated cart record can show', '10% item discount checkout evidence')
        return value

    def page_title(self, previous):
        if self.relative == 'index.html':
            return HOME_SEARCH_TITLE
        base = self.clean_title(previous)
        base = re.sub(r'\s*\|\s*VIP10 Verification Desk(?:\s*·\s*\d{4})?$', '', base)
        return base + DESK_TITLE_SUFFIX

    def record_link(self, href):
        if re.search(r'/(?:owner-records|observations)/|/verification-archive(?:/[^/]+/|#record-)', str(href)):
            return self.record['record_url']
        if str(href).startswith('/evidence/'):
            return self.record['evidence_url']
        return href

    def links(self, node):
        found = []
        for child in descendants(node):
            if child.props.get('href'):
                child.props['href'] = self.record_link(child.props['href'])
                found.append(child)
        if not any(x.props.get('href') == self.record['record_url'] for x in found):
            found.insert(0, el('a', 'View current VIP10 record', href=self.record['record_url'], className='text-link'))
        if not any(x.props.get('href') == self.record['evidence_url'] for x in found):
            found.append(el('a', 'View original checkout screenshot', href=self.record['evidence_url'], className='text-link'))
        for child in found:
            if child.props.get('href') in (self.record['record_url'], self.record['evidence_url']):
                style = child.props.get('style', '') or ''
                if 'min-height:' not in style:
                    style += (';' if style else '') + 'min-height:48px'
                if 'display:' not in style:
                    style += ';display:inline-flex;align-items:center'
                child.props['style'] = style
        return found

    def payment_highlight(self):
        items = []
        if self.adjustment is not None and Decimal(self.adjustment) > 0:
            items.append(self.payment_label + ': CAD ' + self.adjustment)
        if self.bitcoin is not None and Decimal(self.bitcoin) > 0:
            items.append('Bitcoin savings: CAD ' + self.bitcoin)
        if not items:
            return []
        return [el('p', el('strong', 'Payment savings'), ' · '.join(items),
                    style='margin:12px 0;padding:12px 14px;border:2px solid #12663b;border-radius:10px;background:#edf8ef;color:#123d27;font-weight:700')]

    def card(self, node):
        links = self.links(node)
        if self.relative in ('index.html', 'vip10/index.html'):
            node.props['data-owner-current-record'] = self.record['record_reference']
        heading_id = node.props.get('aria-labelledby')
        if self.relative == 'index.html' and node.props.get('id') == 'current-record':
            node.props['aria-label'] = 'Current VIP10 checkout evidence' if self.checkout else 'Current VIP10 cart evidence'
            evidence_label = 'View original checkout screenshot' if self.checkout else 'View original cart screenshot'
            evidence_note = [el('p', self.evidence_note, className='evidence-scope-note')] if self.evidence_note else []
            node.put(el('div',
                        el('h2', 'Growth Guys promo code: VIP10', **({'id': heading_id} if heading_id else {})),
                        (el('p', self.customer_summary) if self.checkout else
                         el('p', el('strong', 'Code: VIP10'), ' · Product: ', self.product, ' · Discount: CAD ', self.discount, ' (10%) · Verified: ', self.date, '.')),
                        *self.payment_highlight(),
                        *evidence_note,
                        el('div', el('a', 'View dated VIP10 record', href=self.record['record_url'], style='min-height:48px;display:inline-flex;align-items:center'),
                           ' · ', el('a', evidence_label, href=self.record['evidence_url'], style='min-height:48px;display:inline-flex;align-items:center'),
                           className='reader-notice-links'),
                        className='current-projection-card'))
            node.props['data-observed-at'] = self.record['observed_at']
            return
        heading = el('h2', 'VIP10: 10% item discount verified at checkout' if self.checkout else 'VIP10: dated cart discount evidence', **({'id': heading_id} if heading_id else {}))
        evidence_note = [el('p', self.evidence_note, className='evidence-scope-note')] if self.evidence_note else []
        node.put(el('div', heading,
                    (el('p', self.customer_summary) if self.checkout else
                     el('p', el('strong', 'Code: VIP10'), ' · Product: ', self.product, ' · Discount: CAD ', self.discount, ' (10%) · Verified: ', self.date, '.')),
                    *self.payment_highlight(),
                    *evidence_note,
                    el('div', *links, className='reader-notice-links'),
                    className='current-projection-card'))
        node.props['data-observed-at'] = self.record['observed_at']

    def structured(self, value):
        if isinstance(value, list):
            return [self.structured(x) for x in value]
        if not isinstance(value, dict):
            return value
        result = dict(value)
        if (self.relative in METADATA_ROUTES
                and result.get('@id') == metadata_webpage(self.relative)['@id']):
            if result != metadata_webpage(self.relative):
                raise ValueError('neutral_current_webpage_schema_drift:' + self.relative)
            return result  # Page identity only; never invent a verification/date event.
        kind = result.get('@type')
        if kind == 'Claim' and str(result.get('text', '')).startswith('VIP10:') and self.checkout:
            result.update(text=self.customer_summary,
                          temporalCoverage=self.observed.date().isoformat(),
                          citation=HOST + self.record['record_url'] + 'record.json')
        if kind in ('WebSite', 'Organization') and str(result.get('url', '')).rstrip('/') == HOST:
            result['name'] = re.sub(r'\s*·\s*\d{4}$', '', str(result.get('name', 'The VIP10 Verification Desk')))
        if kind in ('WebPage', 'Article', 'WebSite') and self.relative not in IDENTITY_PAGES:
            if kind != 'WebSite' or result.get('url') == HOST:
                result['description'] = self.description
                result['dateModified'] = self.state['submittedAt']
            if kind == 'WebPage' and self.relative == 'index.html' and result.get('url') == HOST + '/':
                result['name'] = HOME_SEARCH_TITLE
            if kind == 'Article' and result.get('@id') == HOST + '/' + self.relative.removesuffix('index.html') + '#article':
                result['headline'] = self.heading(result.get('headline', self.title))
                if result.get('articleSection') == 'Daily cart-evidence review' and self.checkout:
                    result['articleSection'] = 'Daily checkout-evidence review'
            for key in ('headline', 'name'):
                if isinstance(result.get(key), str) and ('VIP10' in result[key] or 'Growth Guys' in result[key]):
                    result[key] = self.clean_title(result[key])
            identity = str(result.get('@id', ''))
            if 'Current VIP10' in str(result.get('name', '')) or re.search(r'/(?:owner-records|observations)/', identity):
                result.update({'name': 'Current VIP10 checkout evidence · ' + self.date if self.checkout else 'Current VIP10 cart evidence · ' + self.date,
                               '@id': HOST + self.record['record_url'], 'url': HOST + self.record['record_url'],
                               'description': self.summary, 'dateModified': self.state['submittedAt']})
        if kind == 'Question' and result.get('name') in self.answers:
            result['acceptedAnswer'] = {'@type': 'Answer', 'text': self.answers[result['name']]}
        if kind == 'ListItem' and result.get('item') == HOST + '/' + ('' if self.relative == 'index.html' else self.relative.removesuffix('index.html')):
            result['name'] = self.title
        return {k: self.structured(v) for k, v in result.items()}

    def heading(self, previous):
        if self.relative == 'index.html' and self.checkout:
            return HOME_HEADING
        if self.relative == 'vip10/index.html' and self.checkout:
            return VIP_HEADING
        return self.clean_title(previous)

    def policy(self, node, active=False, parent_classes=None):
        parent_classes = parent_classes or set()
        classes = node.classes
        if node.tag == 'tr' or classes & PROTECTED_CLASSES or node.props.get('aria-labelledby') == 'october-10-status-heading':
            return node
        if classes & {'vip10-canada-proof', 'vip10-publisher-disclosure'}:
            return node
        if node.tag in ('span', 'p') and plain(node) == 'Independent editorial reference · Canada':
            node.put('Publisher-controlled editorial reference · Canada')
        if node.tag == 'p' and plain(node).startswith('The VIP10 Verification Desk is an independent information resource published at growthguysvip10.ca.'):
            node.put(plain(node).replace('an independent information resource', 'a publisher-controlled information resource', 1))
        if node.tag == 'p' and plain(node).startswith('Fine-print terms for an independent information site.'):
            node.put(plain(node).replace('an independent information site', 'a publisher-controlled information site', 1))
        if node.tag in ('p', 'h2') and plain(node) == 'Daily cart-evidence review':
            node.put('Daily checkout-evidence review')
        if node.tag == 'h2' and plain(node) == 'How VIP10 is independently checked':
            node.put('How the publisher checks VIP10')
        active = active or bool(classes & MODULES) or 'verified-at-checkout' in classes
        if node.props.get('href') and re.search(r'current VIP10|current record|VIP10 current', plain(node), re.I):
            node.props['href'] = self.record_link(node.props['href'])
        if active:
            for key in ('href',):
                if key in node.props:
                    node.props[key] = self.record_link(node.props[key])
            for key in ('data-observed-at', 'dateTime', 'datetime'):
                if key in node.props:
                    node.props[key] = self.record['observed_at']
        if classes & {'current-record-refresh', 'verification-record-summary', 'current-verification-banner', 'search-evidence-module'}:
            self.card(node)
            return node
        if node.tag == 'title':
            node.put(self.title)
        if node.tag == 'section' and any(isinstance(x, Element) and x.tag == 'strong' and plain(x).startswith('Latest verified checkout record —') for x in node.children):
            self.card(node)
            return node
        if node.tag in ('h1', 'strong', 'a') or (str(node.tag).startswith('$L') and node.props.get('href')):
            text = plain(node)
            if '10% Off Site-wide' in text and not any(isinstance(x, Element) for x in node.children):
                node.put(self.clean_title(text))
        if node.tag == 'meta':
            key = node.props.get('name', node.props.get('property'))
            values = {'description': self.description, 'og:description': self.description, 'twitter:description': self.description,
                      'og:title': self.title, 'twitter:title': self.title,
                      'verification:date': self.time, 'verification:publication-date': self.record['published_at'],
                      'verification:record-reference': self.record['record_reference']}
            if self.relative in IDENTITY_PAGES:
                values = {'og:title': self.title, 'twitter:title': self.title}
            if key in values:
                node.props['content'] = values[key]
        if 'verification-artifact' in classes:
            node.props['aria-label'] = 'VIP10 checkout discount evidence' if self.checkout else 'VIP10 documented cart result'
        if 'verified-at-checkout' in classes:
            node.props['href'] = self.record['record_url']
            node.put(el('strong', self.status + ' · Last verified'),
                     el('span', 'Observed: ' + self.date, className='verified-date'),
                     el('span', self.time, className='verified-timestamp'),
                     el('em', 'View record'))
            return node
        if 'promo-proof-label' in classes:
            node.put('Current checkout snapshot' if self.checkout else 'Current cart snapshot')
        if 'promo-proof-card' in classes:
            for item in descendants(node):
                if item.tag == 'div':
                    label = next((plain(x) for x in item.children if isinstance(x, Element) and x.tag == 'dt'), '')
                    for child in item.children:
                        if isinstance(child, Element) and child.tag == 'dd':
                            if label == 'Observed subtotal':
                                child.put('CAD $' + self.subtotal)
                            elif label == 'Observed discount':
                                child.put('CAD $' + self.discount)
                            elif label == 'Boundary':
                                child.put('Checkout observed before payment' if self.checkout else 'Cart observation only · before payment')
        if node.props.get('href') and re.match(r'^View the (?:[A-Za-z]+ \\d{1,2}|latest) VIP10 record', plain(node)):
            node.props['href'] = self.record['record_url']
            node.put('View the latest VIP10 record →')
        if node.tag == 'a' and plain(node) in ('Read the cart record', 'Read the checkout record', 'Open the current cart record →', 'Open the current checkout record →'):
            node.props['href'] = self.record['record_url']
            node.put('View the dated checkout record' if self.checkout else 'View the dated cart record')
        if active and self.checkout and plain(node) == 'Cart observation' and node.tag in ('span', 'small', 'p'):
            node.put('Checkout observation')
        if 'artifact-result-line' in classes:
            node.put(el('strong', self.status + ': '), self.benefit)
        if 'artifact-status' in classes:
            for child in node.children:
                if isinstance(child, Element) and child.tag == 'strong':
                    child.put(f'Save CAD {self.discount} (10%) on the CAD {self.subtotal} item subtotal')
                if isinstance(child, Element) and child.tag == 'small':
                    child.put(self.breakdown + ' ' + self.scope)
        if 'artifact-merchant-context' in classes:
            node.put('This record verifies the 10% code discount on the named item in that checkout session. Product eligibility, shipping, adjustments and future checkout conditions can differ; read the merchant’s current terms.')
        if 'artifact-evidence-link' in classes and '/evidence/' in str(node.props.get('href', '')):
            node.put('Open checkout evidence ↗' if self.checkout else 'Open cart evidence ↗')
        if classes & {'verification-dashboard-grid-status', 'system-status-grid'}:
            for card in node.children:
                if not isinstance(card, Element):
                    continue
                label = plain(card.children[0]) if card.children else ''
                values = {
                    'VIP10 code': (self.status, self.method + ' · ' + self.time),
                    'Verification method': (self.method, 'Method behind the current accepted record'),
                    'Latest recorded code event': (self.time, self.status),
                    'Latest code event': (self.time, self.status),
                }
                if label in values:
                    for child in card.children:
                        if isinstance(child, Element) and child.tag in ('strong', 'small'):
                            child.put(values[label][0 if child.tag == 'strong' else 1])
        if 'verification-summary' in classes:
            for card in node.children:
                if not isinstance(card, Element):
                    continue
                for child in card.children:
                    if isinstance(child, Element) and child.tag == 'strong':
                        child.put(self.time)
                    if isinstance(child, Element) and child.tag == 'small':
                        child.put(self.method if not child.classes else self.status)
        if 'status-band-copy' in classes:
            node.put(el('p', el('strong', self.status if self.status == self.method else self.status + ' · ' + self.method)),
                     el('p', self.benefit + ' Observed ' + self.time + '. ' + self.breakdown + ' ' + self.scope))
        if 'status-band' in classes:
            node.props['aria-label'] = 'Current VIP10 checkout observation' if self.checkout else 'Current VIP10 cart observation'
        if 'btc-savings-notice' in classes and self.checkout:
            node.put()
        if 'btc-savings-notice__label' in classes and self.checkout:
            node.put('Checkout adjustments')
        if 'ledger-copy' in classes:
            for child in node.children:
                if isinstance(child, Element) and child.tag == 'h2':
                    child.put('VIP10 saved 10% on the verified item.')
                if isinstance(child, Element) and child.tag == 'p' and 'eyebrow' not in child.classes:
                    child.put(self.benefit + ' Observed ' + self.time + '. ' + self.breakdown)
        if 'ledger-paper' in parent_classes and node.tag == 'em':
            node.put('−CAD ' + self.discount)
        if 'ledger-paper' in parent_classes and node.tag == 'i':
            node.put('VIP10 item discount')
        if 'hero-content' in parent_classes and node.tag == 'h1':
            if self.relative == 'index.html' and self.checkout:
                node.put(HOME_HEADING)
            else:
                node.put('Growth Guys VIP10 — 10% item discount verified at checkout' if self.checkout else 'Growth Guys VIP10 — dated cart discount evidence')
        if node.tag == 'h1' and self.relative != 'index.html':
            node.put(self.heading(plain(node)))
        if 'hero-proofline' in classes:
            node.put(el('strong', 'VIP10 · 10% eligible-subtotal discount · Dated Canadian checkout evidence'))
        if 'hero-deck' in classes:
            node.put(self.benefit + ' ' + self.status + ' on ' + self.date + '. See the displayed amounts below.' if self.checkout else self.benefit + ' ' + self.scope)
        if 'hero-trust' in parent_classes and plain(node) == 'Cart event logged':
            node.put(('Manual checkout observed' if self.manual else 'Checkout observed') if self.checkout else 'Cart event logged')
        if 'evidence-matrix' in classes:
            facts = {'Code': 'VIP10 · ' + self.status + ' · ' + self.date,
                     'Cart context': self.product + ' · CAD ' + self.subtotal + ' item subtotal',
                     'Discount': self.benefit,
                     'Limits': self.breakdown + ' ' + self.scope}
            for cell in node.children:
                if isinstance(cell, Element):
                    label = next((plain(x) for x in cell.children if isinstance(x, Element) and x.tag == 'strong'), '')
                    if label in facts:
                        for child in cell.children:
                            if isinstance(child, Element) and child.tag == 'p':
                                child.put(facts[label])
        if node.tag in ('details', 'section'):
            headings = [plain(x) for x in node.children if isinstance(x, Element) and x.tag in ('summary', 'h2', 'h3')]
            for heading in headings:
                if heading in self.answers:
                    for child in node.children:
                        if isinstance(child, Element) and child.tag == 'p':
                            child.put(self.answers[heading])
        # Exact current-method paragraphs only; never rewrite product cards or history.
        if self.checkout and node.tag == 'p':
            text = plain(node)
            if text.startswith('Daily cart-evidence review:') and 'The latest confirmed record observed' in text:
                node.put(self.method + ' · ' + self.time + '. ' + self.benefit + ' ' + self.breakdown + ' ' + self.scope)
            elif text.startswith('The check stays at the cart stage.'):
                node.put(self.method + ' verified the 10% discount at checkout. ' + self.breakdown + ' ' + self.scope)
            elif text.startswith('VIP10 provides a documented 10% cart discount record with no minimum'):
                node.put(self.benefit + ' The latest accepted checkout record provides the observation time, visible checkout amounts and retained evidence. This item check does not establish a universal minimum-order or site-wide eligibility policy.')
            elif text.startswith('VIP10 saved CAD ') and 'The latest accepted checkout record provides' in text:
                node.put(self.benefit + ' The latest accepted checkout record provides the original timestamp, separate order-summary fields and retained evidence. This item check does not establish a universal minimum-order or site-wide eligibility policy.')
            elif text.startswith(('Automated laptop checkout verification verified the 10% discount', 'Verified at checkout verified the 10% discount')):
                node.put(self.method + ' documented the 10% eligible-subtotal discount. ' + self.breakdown + ' ' + self.scope)
            elif text.startswith('No minimum order requirement is documented for VIP10'):
                node.put('This accepted record does not establish a universal minimum-spend policy. Check the merchant’s current terms for your own eligible cart.')
            elif text.startswith('The record is limited to the visible guest-cart response.'):
                node.put(self.method + ' records the named item, accepted code, shipping, separate adjustment and displayed final total. ' + self.scope)
            elif text.startswith('Verification records are classified as Documented cart result or Documented manual record'):
                node.put('The current result is labeled ' + self.status + ' and ' + self.method + '. Historical records keep their original labels. Incomplete records do not create a new verification date.')
            elif text.startswith('This sequence is intentionally simple. It does not require account creation, payment details, an order submission'):
                node.put('The current record uses ' + self.method + '. The retained evidence distinguishes the 10% item discount from shipping, the separate currency-fee adjustment and the final checkout total. ' + self.scope)
            elif text.startswith('How should a reader use a current verification record?'):
                node.put(self.summary)
        def visit(value):
            if isinstance(value, Element):
                return self.policy(value, active, classes)
            if isinstance(value, list):
                return [visit(x) for x in value]
            return value
        if 'children' in node.props:
            node.props['children'] = visit(node.props['children'])
        if node.tag == 'script' and node.props.get('type') == 'application/ld+json':
            raw = node.props.get('dangerouslySetInnerHTML', {}).get('__html')
            if raw is not None:
                if raw.lstrip().startswith('{'):
                    node.props['dangerouslySetInnerHTML']['__html'] = dumps(self.structured(json.loads(raw)))
            else:
                node.put(dumps(self.structured(json.loads(plain(node)))))
        return node

    def tree(self, value):
        if isinstance(value, Element):
            return self.policy(value)
        if isinstance(value, list):
            result = [self.tree(x) for x in value]
            if any(isinstance(x, Element) and x.tag == 'title' for x in result):
                for key, item in [('verification:date', self.time), ('verification:publication-date', self.date), ('verification:record-reference', self.record['record_reference'])]:
                    if not any(isinstance(x, Element) and x.tag == 'meta' and x.props.get('name') == key for x in result):
                        result.append(el('meta', name=key, content=item))
            return result
        if isinstance(value, dict):
            return {k: self.tree(v) for k, v in value.items()}
        return value

    def partial_flight(self, text):
        """Update complete elements inside an already-truncated legacy JSON row.

        A successfully decoded historical element is skipped as a whole. Never
        replace numbers, dates or product strings indiscriminately in raw JSON.
        """
        output = []
        cursor = 0
        decoder = json.JSONDecoder()
        for match in re.finditer(r'\["\$",', text):
            if match.start() < cursor:
                continue
            try:
                value, count = decoder.raw_decode(text[match.start():])
            except ValueError:
                continue
            if not (isinstance(value, list) and len(value) == 4 and value[0] == '$' and isinstance(value[3], dict)):
                continue
            changed = encode(self.tree(decode(value)))
            output.append(text[cursor:match.start()])
            output.append(dumps(changed) if changed != value else text[match.start():match.start() + count])
            cursor = match.start() + count
        output.append(text[cursor:])
        result = ''.join(output)
        if self.checkout and '"className":"btc-savings-notice"' in result:
            # The original homepage ends mid-string in this final component.
            # Correct the visible prefix, but do not invent missing React rows.
            result = result.replace('"aria-label":"VIP10 Bitcoin savings notice"', '"aria-label":"Current VIP10 checkout adjustments"')
            result = re.sub(r'("children":")Pay with Bitcoin for 20% off$',
                            lambda m: m[1] + ('Bitcoin discount in this observed checkout: CAD ' + self.bitcoin + '.' if self.bitcoin is not None else 'See the documented checkout amounts.'), result)
        return result

    def flight(self, text):
        """Respect UTF-8 byte-length T frames and JSON record boundaries."""
        raw = text.encode('utf-8')
        out = bytearray()
        pos = 0
        decoder = json.JSONDecoder()
        while pos < len(raw):
            frame = re.match(rb'([0-9a-f]+):T([0-9a-f]+),', raw[pos:])
            if frame:
                begin = pos + frame.end()
                end = begin + int(frame[2], 16)
                payload = raw[begin:end]
                try:
                    # Older snapshots have lengths left stale by Unicode edits.
                    remainder = raw[begin:].decode('utf-8')
                    obj, count = decoder.raw_decode(remainder)
                    end = begin + len(remainder[:count].encode('utf-8'))
                    payload = raw[begin:end]
                    if isinstance(obj, dict) and '@context' in obj:
                        payload = dumps(self.structured(obj)).encode('utf-8')
                except (ValueError, UnicodeDecodeError):
                    pass
                out.extend(frame[1] + b':T' + format(len(payload), 'x').encode() + b',' + payload)
                pos = end
                continue
            end = raw.find(b'\n', pos)
            if end == -1:
                end = len(raw)
            line = raw[pos:end]
            record = re.match(rb'([0-9a-f]+):(.*)', line)
            if record:
                try:
                    original = json.loads(record[2])
                    changed = encode(self.tree(decode(original)))
                    if changed != original:
                        line = record[1] + b':' + dumps(changed).encode('utf-8')
                except (ValueError, UnicodeDecodeError):
                    if record[2].startswith((b'[', b'{')):
                        line = record[1] + b':' + self.partial_flight(record[2].decode('utf-8')).encode('utf-8')
            out.extend(line)
            if end < len(raw):
                out.extend(b'\n')
            pos = end + 1
        return out.decode('utf-8')

    def html(self, original):
        title = re.search(r'<title>(.*?)</title>', original, re.S)
        self.title = self.page_title(unescape(title[1] if title else 'VIP10 verification evidence'))
        self.description = description(self.relative, self.title, self.summary)
        blocks = []
        def protect(match):
            blocks.append(match[0])
            return f'<!--VIP10_PRESERVED_OWNER_{len(blocks) - 1}-->'
        source = OWNER.sub(protect, original)
        # Transform concatenated Flight chunks so byte frames split across pushes work.
        pattern = re.compile(r'(self\.__next_f\.push\(\[1,)("(?:[^"\\]|\\.)*")(\]\))')
        matches = list(pattern.finditer(source))
        if matches:
            decoded = [json.loads(m[2]) for m in matches]
            changed = self.flight(''.join(decoded))
            if changed != ''.join(decoded):
                chunks = []
                offset = 0
                for i, chunk in enumerate(decoded):
                    end = offset + len(chunk) if i < len(decoded) - 1 else len(changed)
                    chunks.append(changed[offset:end])
                    offset = end
                for match, chunk in reversed(list(zip(matches, chunks))):
                    source = source[:match.start(2)] + json.dumps(chunk, ensure_ascii=False) + source[match.end(2):]
        # The original homepage has a truncated trailing payload; preserve that shape.
        if 'self.__next_f.push([1,' in source and not source.rstrip().endswith('</html>'):
            start = source.rfind('self.__next_f.push([1,') + len('self.__next_f.push([1,')
            tail = source[start:]
            try:
                decoded = json.loads(tail + '"')
                source = source[:start] + json.dumps(self.flight(decoded), ensure_ascii=False)[:-1]
            except (ValueError, UnicodeDecodeError):
                pass
        document = Document(source)
        self.policy(document.root)
        # Existing metadata may lack these tags, including hydration-side metadata.
        head = next((x for x in descendants(document.root) if x.tag == 'head'), None)
        if head:
            for key, value in [('verification:date', self.time), ('verification:publication-date', self.record['published_at']), ('verification:record-reference', self.record['record_reference'])]:
                if self.relative in IDENTITY_PAGES:
                    continue
                if not any(x.tag == 'meta' and x.props.get('name') == key for x in head.children if isinstance(x, Element)):
                    head.props['children'].append(el('meta', name=key, content=value))
        if self.relative in PRIMARY_PAGES and self.checkout:
            main = next((x for x in descendants(document.root) if x.tag == 'main'), None)
            if main:
                for parent in [main, *descendants(main)]:
                    parent.props['children'] = [x for x in parent.children if not (isinstance(x, Element) and 'vip10-canada-proof' in x.classes)]
                inserted = False
                # Long editorial content must be a main-level section, never
                # inside the hero's absolutely positioned verification card.
                for index, child in enumerate(main.children):
                    if isinstance(child, Element) and any('verification-artifact' in node.classes for node in [child, *descendants(child)]):
                        main.props['children'].insert(index + 1, reader_section(self, el))
                        inserted = True
                        break
                if not inserted:
                    main.props['children'].append(reader_section(self, el))
                # Primary routes are customer-facing landing pages, not the
                # internal verification dashboard. Keep the archive and all
                # historical records available on their dedicated routes, but
                # remove the calendar/status/ledger modules from the homepage.
                internal_primary_modules = {
                    'verification-calendar', 'verification-calendar-card',
                    'verification-calendar-day', 'verification-dashboard-grid-status',
                    'system-status-grid', 'ledger-section', 'evidence-visual-summary',
                    'verification-summary', 'status-band',
                }
                def remove_internal(value):
                    if not isinstance(value, Element):
                        return value
                    value.props['children'] = [
                        child for child in value.children
                        if not (isinstance(child, Element) and child.classes & internal_primary_modules)
                    ]
                    for child in list(value.children):
                        remove_internal(child)
                    return value
                remove_internal(main)
        if self.relative in IDENTITY_PAGES:
            article = next((x for x in descendants(document.root) if x.tag == 'article'), None)
            if article:
                article.props['children'] = [x for x in article.children if not (isinstance(x, Element) and 'vip10-publisher-disclosure' in x.classes)]
                article.props['children'].append(identity_section(el))
        result = render(document.root)
        # Earlier manual publication replaced the primary current module with
        # an owner banner. Convert that banner only when it refers to exactly
        # the accepted record; elsewhere owner blocks remain byte-for-byte.
        migrated = None
        try:
            result = normalize_primary_current_modules(result, self.relative)
        except ValueError as err:
            if str(err) != 'current_projection_missing:' + self.relative or len(blocks) != 1:
                raise
            reference, route = self.record['record_reference'], self.record['record_url']
            if not (f'data-owner-current-record="{reference}"' in blocks[0]
                    and f'href="{route}"' in blocks[0] and escape(self.product) in blocks[0]
                    and self.date in blocks[0]):
                raise
            current = el('section', id='current-record', className='current-record-refresh')
            self.card(current)
            result = result.replace('<!--VIP10_PRESERVED_OWNER_0-->', render(current), 1)
        if self.relative in PRIMARY_PAGES:
            result = re.sub(r'Checked before payment\.\s*No personal, contact, identity, address or payment details were entered, and no order or payment was submitted\.', '', result)
            result = result.replace('affiliate statement', 'third-party statement')
            result = normalize_primary_current_modules(result, self.relative)
            migrated = 0
        for i, block in enumerate(blocks):
            result = result.replace(f'<!--VIP10_PRESERVED_OWNER_{i}-->', block)
        if self.relative not in PRIMARY_PAGES:
            for pattern in (r'<tr\b[\s\S]*?</tr>', r'<section class="historical-record-refresh"[\s\S]*?</section>', r'<div class="verification-calendar"[\s\S]*?</div></div>'):
                assert re.findall(pattern, result) == re.findall(pattern, original), self.relative + ': historical region changed'
        assert OWNER.findall(result) == [block for i, block in enumerate(blocks) if i != migrated], self.relative + ': unexpected owner block change'
        return result


def routes(public):
    paths = set(BASE_PAGES) | IDENTITY_PAGES
    for path in public.rglob('*.html'):
        relative = path.relative_to(public)
        if any(part in {'evidence', 'owner-records', 'observations', '_next'} for part in relative.parts):
            continue
        if relative.parts[0] == 'verification-archive' and relative.as_posix() != 'verification-archive/index.html':
            continue
        source = path.read_text()
        openings = re.findall(r'<(?:section|div)\b[^>]*>', source)
        if OWNER.search(source) or any(re.search(r'class="[^"]*\b(?:' + '|'.join(sorted(MODULES)) + r')\b', tag) for tag in openings):
            paths.add(relative.as_posix())
    return sorted(paths)


def sync_current_sitemap(public, record, dry_run=False):
    """Project accepted current publication dates; dated archive URLs stay intact."""
    sitemap_path = public / 'sitemap.xml'
    source = sitemap_path.read_text()
    current = {HOST + '/' + relative.removesuffix('index.html') for relative in routes(public)}
    modified = record['published_at']
    updated_count = 0
    def current_url(match):
        nonlocal updated_count
        block = match[0]
        location = re.search(r'<loc>(.*?)</loc>', block)
        if not location or unescape(location[1]) not in current:
            return block
        if '<lastmod>' in block:
            projected = re.sub(r'<lastmod>.*?</lastmod>', '<lastmod>' + modified + '</lastmod>', block)
        else:
            projected = block.replace('</url>', '<lastmod>' + modified + '</lastmod></url>')
        if projected != block:
            updated_count += 1
        return projected
    projected = re.sub(r'<url\b[^>]*>[\s\S]*?</url>', current_url, source)
    if projected != source and not dry_run:
        sitemap_path.write_text(projected)
    print(f'{updated_count} current sitemap modification dates {"would be synchronized" if dry_run else "synchronized"}; historical URLs untouched')


def refresh_archive_coverage(public, dry_run=False):
    """Replace the stale September/October snapshot with retained-feed coverage."""
    path = public / 'verification-archive/index.html'
    feed = json.loads((public / 'verification-feed.json').read_text())
    records = feed.get('records', [])
    observed = {}
    for item in records:
        raw = item.get('checkedAt')
        if not raw:
            continue
        try:
            day = datetime.fromisoformat(raw.replace('Z', '+00:00')).astimezone(timezone(timedelta(hours=-7))).date()
        except ValueError:
            continue
        observed.setdefault(day.isoformat(), item)
    start = datetime(2026, 9, 1, tzinfo=timezone.utc).date()
    end = datetime(2026, 12, 24, tzinfo=timezone.utc).date()
    cards = []
    day = start
    while day <= end:
        item = observed.get(day.isoformat())
        label = day.strftime('%b %-d')
        if item:
            evidence = item.get('evidenceUrl') or ''
            href = f' href="{escape(evidence, quote=True)}" target="_blank" rel="noopener noreferrer"' if evidence else ''
            cards.append(f'<a class="calendar-day has-event accepted" role="listitem" aria-label="{label}: retained verification record" href="{escape(evidence, quote=True)}" target="_blank" rel="noopener noreferrer"><span>{label}</span><b>Accepted · evidence</b></a>')
        else:
            cards.append(f'<div class="calendar-day neutral" role="listitem" aria-label="{label}: site maintenance"><span>{label}</span><b>Site maintenance</b></div>')
        day += timedelta(days=1)
    replacement = ('<div class="verification-calendar" role="list" aria-label="September through December 2026 retained verification coverage">' + ''.join(cards) + '</div>')
    html = path.read_text()
    updated = re.sub(r'<div class="verification-calendar"[\s\S]*?</div></div>', replacement + '</div>', html, count=1)
    updated = updated.replace('30-day record map', 'September–December 2026 record map')
    if updated != html and not dry_run:
        path.write_text(updated)
    print(json.dumps({'archive_coverage_updated': updated != html, 'maintenance_days': sum(1 for d in (start + timedelta(days=i) for i in range((end-start).days+1)) if d.isoformat() not in observed)}))


def project_current_record_detail(public, record):
    """Project the verified screenshot note into this record's derived HTML only."""
    if record.get('record_reference') != SCREENSHOT_LIMITATION_REF:
        return None
    detail_path = public / 'owner-records' / SCREENSHOT_LIMITATION_REF / 'index.html'
    source = detail_path.read_text()
    note = '<p class="evidence-scope-note">' + escape(SCREENSHOT_LIMITATION_NOTE) + '</p>'
    existing = re.findall(r'<p class="evidence-scope-note">[\s\S]*?</p>', source)
    if len(existing) > 1:
        raise ValueError('current_record_detail_evidence_note_duplicated')
    if existing:
        source = source.replace(existing[0], note, 1)
    styled_link = '<p><a href="' + escape(record['evidence_url'], quote=True) + '" style="min-height:48px;display:inline-flex;align-items:center">View checkout evidence</a></p>'
    if note in source and styled_link in source:
        return detail_path, source
    evidence_link = '<p><a href="' + escape(record['evidence_url'], quote=True) + '">View checkout evidence</a></p>'
    if evidence_link not in source:
        raise ValueError('current_record_detail_evidence_link_missing')
    prefix = '' if note in source else note
    return detail_path, source.replace(evidence_link, prefix + styled_link, 1)


CONFIRMED_MODULES = MODULES | {'promo-proof-card', 'verified-at-checkout', 'hero-deck'}
CONFIRMED_STATUS = 'Verified at Checkout'


def current_observation_date(record):
    observed = datetime.fromisoformat(record['observed_at'].replace('Z', '+00:00'))
    if record.get('observed_timezone') == 'America/Vancouver':
        zone = (timezone(timedelta(hours=-7))
                if observed >= datetime(2026, 3, 8, 10, tzinfo=timezone.utc)
                else ZoneInfo('America/Vancouver'))
        observed = observed.astimezone(zone)
    return observed.date().isoformat()


def project_checkout_confirmation(original, confirmation, record):
    """Project a code-only date, never redate the commercial observation.

    This runs only at the final public boundary. The normal source projector and
    its pinned full-page/font baselines remain unchanged. Historical routes,
    timestamps, amounts, evidence and page-modification dates are not inputs to
    a new commercial claim.
    """
    accepted = datetime.fromisoformat(confirmation['verification_date'])
    date = f'{accepted:%B} {accepted.day}, {accepted.year}'
    observation = Projection(record, {'latest': record['record_reference']}, 'index.html')
    historical = 'Original commercial observation: '
    same_observation = observation.observed.date().isoformat() == confirmation['verification_date']

    def status_line():
        return el('p', el('strong', 'VIP10: ' + CONFIRMED_STATUS), ' · Last verified: ',
                  el('time', date, datetime=confirmation['verification_date']),
                  className='current-checkout-confirmation')

    # Keep all route-specific SEO prose; replace only the old projector's exact
    # current commercial-summary claim, separating the two independently dated events.
    old_summary = observation.summary.replace('verified at checkout', CONFIRMED_STATUS)
    new_summary = ('VIP10: ' + CONFIRMED_STATUS + ' ' + date + '. Original ' +
                   observation.date + ' observation: 10% off ' + observation.product +
                   '. CAD ' + observation.total + ' displayed total.')

    def schema(value):
        if isinstance(value, list):
            return [schema(item) for item in value]
        if isinstance(value, dict):
            if same_observation and value.get('@type') == 'Claim' and str(value.get('text', '')).startswith(('VIP10:', 'Verified at checkout.', 'Verified at Checkout.')):
                value = dict(value, temporalCoverage=confirmation['verification_date'],
                             citation=HOST + record['record_url'] + 'record.json')
            return {key: schema(item) for key, item in value.items()}
        if isinstance(value, str):
            if same_observation:
                return value
            value = value.replace(old_summary, new_summary)
            value = value.replace('Current VIP10 checkout evidence · ' + observation.date,
                                  'Original VIP10 checkout observation · ' + observation.date)
            value = value.replace(CONFIRMED_STATUS + ' retained the code response',
                                  'The original commercial observation retained the code response')
        return value

    def visit(node):
        classes = node.classes
        if node.tag == 'tr' or classes & PROTECTED_CLASSES:
            return
        # Remove only our own generated paragraph before regenerating it.
        node.props['children'] = [x for x in node.children if not (
            isinstance(x, Element) and 'current-checkout-confirmation' in x.classes)]
        if node.tag == 'meta':
            name = node.props.get('name', node.props.get('property'))
            if name == 'verification:date':
                node.props['content'] = confirmation['verification_date']
            elif name in {'description', 'og:description', 'twitter:description'}:
                node.props['content'] = schema(node.props.get('content', ''))
        if node.tag == 'script' and node.props.get('type') == 'application/ld+json':
            value = json.loads(plain(node))
            updated = schema(value)
            if updated != value:
                node.put(dumps(updated))
            return
        if classes & CONFIRMED_MODULES:
            node.props['data-verification-date'] = confirmation['verification_date']
            node.props['data-observation-date'] = record['observed_at']
        if same_observation:
            if 'verified-at-checkout' in classes:
                node.put(el('strong', CONFIRMED_STATUS),
                         el('span', 'Last verified: ' + date, className='verified-date'),
                         el('span', observation.time, className='verified-timestamp'),
                         el('em', 'View record'))
                return
            if 'hero-deck' in classes:
                node.put('VIP10: ' + CONFIRMED_STATUS + ' on ' + date + '. ' + observation.customer_summary)
                return
            node.props['children'] = [x for x in node.children if not (
                isinstance(x, Element) and 'original-commercial-date' in x.classes)]
            for child in node.children:
                if isinstance(child, Element):
                    visit(child)
            if classes & (MODULES | {'promo-proof-card'}) and not classes & {'btc-savings-notice'}:
                node.props['children'].insert(0, status_line())
            return
        if 'verified-at-checkout' in classes:
            node.put(el('strong', CONFIRMED_STATUS),
                     el('span', 'Last verified: ' + date, className='verified-date'),
                     el('span', historical + observation.time, className='verified-timestamp'),
                     el('em', 'View original record'))
            return
        if 'hero-deck' in classes:
            node.put('VIP10: ' + CONFIRMED_STATUS + ' on ' + date + '. ' + historical +
                     observation.date + ' — ' + observation.benefit + ' See the dated displayed amounts below.')
            return
        if 'status-band-copy' in classes:
            node.put(status_line(), el('p', historical + observation.benefit + ' Observed ' +
                                      observation.time + '. ' + observation.breakdown + ' ' + observation.scope))
            return
        if 'promo-proof-label' in classes:
            node.put('Original checkout snapshot · ' + observation.date)
        if 'promo-proof-card' in classes:
            node.props['aria-label'] = 'Current VIP10 code status and original commercial snapshot'
            for child in descendants(node):
                if child.tag == 'a' and 'dated checkout record' in plain(child):
                    child.props['href'] = record['record_url']
        if 'evidence-matrix' in classes:
            for cell in node.children:
                if isinstance(cell, Element) and any(isinstance(x, Element) and x.tag == 'strong'
                                                     and plain(x) == 'Code' for x in cell.children):
                    for child in cell.children:
                        if isinstance(child, Element) and child.tag == 'p':
                            child.put('VIP10 · ' + CONFIRMED_STATUS + ' · ' + date)
        if 'evidence-visual-copy' in classes:
            for child in node.children:
                if isinstance(child, Element) and child.tag == 'p' and 'latest accepted event' in plain(child):
                    child.put(plain(child).replace('latest accepted event', 'current code confirmation and original commercial observation'))
        if 'artifact-result-line' in classes:
            node.put(el('strong', historical), observation.benefit)
        if classes & {'verification-dashboard-grid-status', 'system-status-grid'}:
            for card in node.children:
                if not isinstance(card, Element):
                    continue
                label = plain(card.children[0]) if card.children else ''
                values = {
                    'VIP10 code': (CONFIRMED_STATUS, 'Last verified: ' + date),
                    'Verification method': (CONFIRMED_STATUS, 'Code-only date; original commercial evidence remains separately dated'),
                    'Latest recorded code event': (date, CONFIRMED_STATUS),
                    'Latest code event': (date, CONFIRMED_STATUS),
                }
                if label in values:
                    for child in card.children:
                        if isinstance(child, Element) and child.tag in {'strong', 'small'}:
                            child.put(values[label][0 if child.tag == 'strong' else 1])
        if 'verification-summary' in classes:
            for card in node.children:
                if isinstance(card, Element):
                    for child in card.children:
                        if isinstance(child, Element) and child.tag in {'strong', 'small'}:
                            child.put(date if child.tag == 'strong' else CONFIRMED_STATUS)
        if 'ledger-copy' in classes:
            for child in node.children:
                if isinstance(child, Element) and child.tag == 'p' and 'eyebrow' not in child.classes:
                    child.put(historical + observation.benefit + ' Observed ' + observation.time + '. ' + observation.breakdown)
        if 'current-projection-card' in classes:
            for child in node.children:
                if isinstance(child, Element) and child.tag == 'p' and CONFIRMED_STATUS in plain(child):
                    # Preserve the exact observation <time> and benefit, but no
                    # longer advertise that timestamp as the current verification.
                    text = render(child)
                    text = text.replace(CONFIRMED_STATUS, 'original checkout observation')
                    projected = Document(text).root.children[0]
                    child.props['children'] = [historical, *projected.children]
        for child in node.children:
            if isinstance(child, Element):
                visit(child)
        if classes & (MODULES | {'promo-proof-card'}) and not classes & {'btc-savings-notice'}:
            node.props['children'].insert(0, status_line())
            # Date the commercial scope explicitly even when a visual summary
            # has no original timestamp in its own text.
            note = 'original-commercial-date'
            node.props['children'] = [x for x in node.children if not (
                isinstance(x, Element) and note in x.classes)]
            node.props['children'].insert(1, el('p', historical + observation.date +
                                              '. Products, amounts and screenshots retain this date.', className=note))

    document = Document(original)
    visit(document.root)
    return render(document.root)


def project_confirmed_public_html(public, source):
    confirmation = json.loads((source / 'api/checkout-confirmation.json').read_text())
    if (set(confirmation) != {'code', 'status', 'verification_date'} or
            confirmation['code'] != 'VIP10' or confirmation['status'] != CONFIRMED_STATUS or
            not re.fullmatch(r'\d{4}-\d{2}-\d{2}', confirmation['verification_date'])):
        raise ValueError('invalid_public_checkout_confirmation')
    datetime.fromisoformat(confirmation['verification_date'])
    record = json.loads(subprocess.check_output([
        'node', str(Path(__file__).with_name('current-checkout-facts.mjs')), str(source)
    ], text=True))
    same_observation = Projection(record, {'latest': record['record_reference']}, 'index.html').observed.date().isoformat() == confirmation['verification_date']
    changed = []
    accepted_date = confirmation['verification_date']

    def sync_confirmation_metadata(text):
        # Keep both legacy and current checkout-date metadata aliases aligned.
        text = re.sub(r'(<meta\b[^>]*name="verification:(?:date|checkout-date)"[^>]*content=")[^"]*(")',
                      lambda m: m[1] + accepted_date + m[2], text)
        # A few evergreen pages carry the current status as prose rather than
        # inside a confirmation module; keep that authoritative sentence in
        # step with the same accepted date.
        text = re.sub(r'(VIP10:\s*' + re.escape(CONFIRMED_STATUS) + r'\s+on\s+)(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}',
                      lambda m: m[1] + datetime.fromisoformat(accepted_date).strftime('%B %-d, %Y'), text)
        # Only the dedicated checkout-confirmation JSON-LD block is current
        # status; unrelated Article/Claim schemas retain their own dates.
        def sync_schema(match):
            block = match.group(0)
            block = re.sub(r'("temporalCoverage"\s*:\s*")[^"]*(")',
                           lambda m: m[1] + accepted_date + m[2], block)
            if same_observation:
                block = re.sub(r'("citation"\s*:\s*")[^"]*(")',
                               lambda m: m[1] + HOST + record['record_url'] + 'record.json' + m[2], block)
            return block
        return re.sub(r'<script\b[^>]*id="checkout-confirmation-schema"[^>]*>.*?</script>',
                      sync_schema, text, flags=re.IGNORECASE | re.DOTALL)

    for path in sorted(public.rglob('*.html')):
        relative = path.relative_to(public)
        if (relative.parts[0] in {'api', 'evidence', 'owner-records', 'observations', 'records', '_next'} or
                relative.parts[0] == 'verification-archive' and relative.as_posix() != 'verification-archive/index.html'):
            continue
        original = path.read_text()
        if not re.search(r'<(?:section|div|p|a)\b[^>]*class="[^"]*\b(?:' + '|'.join(CONFIRMED_MODULES) + r')\b', original):
            # Non-current editorial pages keep their full content, while their
            # existing verification meta date follows the accepted code date.
            projected = re.sub(r'(<meta\b[^>]*name="verification:date"[^>]*content=")[^"]*(")',
                               lambda m: m[1] + confirmation['verification_date'] + m[2], original)
        else:
            projected = project_checkout_confirmation(original, confirmation, record)
        projected = sync_confirmation_metadata(projected)
        if projected != original:
            changed.append((path, projected))
    for path, projected in changed:
        path.write_text(projected)
    print(json.dumps({'confirmed_html_files': [p.relative_to(public).as_posix() for p, _ in changed],
                      'verification_date': confirmation['verification_date']}))


def validate_confirmed_public_html(public, confirmation):
    """Inspect individual current fields, not presence of a date anywhere on a page."""
    accepted = datetime.fromisoformat(confirmation['verification_date'])
    date = f'{accepted:%B} {accepted.day}, {accepted.year}'
    record = json.loads((public / 'api/current-record.json').read_text())
    same_observation = current_observation_date(record) == confirmation['verification_date']
    checked = 0
    def check_text(text, label):
        for match in re.finditer(r'(?:Last verified:\s*|' + CONFIRMED_STATUS + r'(?:\s+on|\s*·)?\s+|Current VIP10 checkout evidence\s*·\s*)((?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}|\d{4}-\d{2}-\d{2})', text):
            if match[1] not in {date, confirmation['verification_date']}:
                raise ValueError('contradictory_current_status_date:' + label)

    def check_schema(value, label):
        if isinstance(value, str):
            check_text(value, label)
        elif isinstance(value, list):
            for item in value:
                check_schema(item, label)
        elif isinstance(value, dict):
            for item in value.values():
                check_schema(item, label)

    for path in sorted(public.rglob('*.html')):
        relative = path.relative_to(public)
        if (relative.parts[0] in {'api', 'evidence', 'owner-records', 'observations', 'records', '_next'} or
                relative.parts[0] == 'verification-archive' and relative.as_posix() != 'verification-archive/index.html'):
            continue
        html = path.read_text()
        nodes = list(descendants(Document(html).root))
        for node in nodes:
            label = relative.as_posix() + ':' + (node.props.get('id') or ' '.join(sorted(node.classes)) or node.tag)
            if node.tag == 'meta' and node.props.get('name') in {'verification:date', 'verification:checkout-date'}:
                if node.props.get('content') != confirmation['verification_date']:
                    raise ValueError('current_html_verification_date_mismatch:' + label)
            if node.tag == 'script' and node.props.get('id') == 'checkout-confirmation-schema':
                if json.loads(plain(node)).get('temporalCoverage') != confirmation['verification_date']:
                    raise ValueError('current_html_confirmation_schema_mismatch:' + label)
            if node.tag == 'script' and node.props.get('type') == 'application/ld+json':
                check_schema(json.loads(plain(node)), label)
            if node.classes & CONFIRMED_MODULES:
                checked += 1
                if node.props.get('data-verification-date') != confirmation['verification_date']:
                    raise ValueError('current_html_module_date_mismatch:' + label)
                # Every current block has its own date-qualified status; a newer
                # banner elsewhere cannot mask a stale artifact/ledger/snapshot.
                if CONFIRMED_STATUS not in plain(node) or date not in plain(node):
                    raise ValueError('current_html_module_status_missing:' + label)
                if 'verified-at-checkout' in node.classes:
                    spans = {next(iter(x.classes), ''): plain(x) for x in node.children if isinstance(x, Element) and x.tag == 'span'}
                    if spans.get('verified-date') != 'Last verified: ' + date:
                        raise ValueError('current_html_badge_date_mismatch:' + label)
                    if not same_observation and not spans.get('verified-timestamp', '').startswith('Original commercial observation: '):
                        raise ValueError('current_html_badge_observation_unscoped:' + label)
                elif 'hero-deck' in node.classes:
                    if not plain(node).startswith('VIP10: ' + CONFIRMED_STATUS + ' on ' + date + '.'):
                        raise ValueError('current_html_hero_date_mismatch:' + label)
                else:
                    status = [x for x in node.children if isinstance(x, Element) and 'current-checkout-confirmation' in x.classes]
                    if len(status) != 1 or plain(status[0]) != 'VIP10: ' + CONFIRMED_STATUS + ' · Last verified: ' + date:
                        raise ValueError('current_html_status_date_mismatch:' + label)
            if not same_observation and node.classes & {'promo-proof-label'} and not plain(node).startswith('Original checkout snapshot · '):
                raise ValueError('current_html_snapshot_observation_unscoped:' + label)
            # Detect uninstrumented/new stale claims too. An original observation
            # may carry a timestamp, but never "Last verified" or a current status.
            if node.tag in {'p', 'span', 'strong', 'small', 'a', 'meta'}:
                text = node.props.get('content', '') if node.tag == 'meta' else plain(node)
                check_text(text, label)
    if checked == 0:
        raise ValueError('current_html_confirmation_modules_missing')
    print(json.dumps({'current_html_modules_checked': checked, 'verification_date': confirmation['verification_date']}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--public-dir', type=Path, default=Path(__file__).resolve().parents[1] / 'public')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--checkout-confirmation-dir', type=Path)
    parser.add_argument('--validate-public-confirmation', action='store_true')
    args = parser.parse_args()
    public = args.public_dir.resolve()
    if args.validate_public_confirmation:
        validate_confirmed_public_html(public, json.loads((public / 'api/checkout-confirmation.json').read_text()))
        return
    if args.checkout_confirmation_dir:
        if args.dry_run:
            raise ValueError('confirmed_public_projection_dry_run_not_supported')
        project_confirmed_public_html(public, args.checkout_confirmation_dir.resolve())
        return
    record = json.loads(subprocess.check_output([
        'node', str(Path(__file__).with_name('current-checkout-facts.mjs')), str(public)
    ], text=True))
    if record.get('verification_date_precision') == 'date' and not record.get('observed_at'):
        if args.dry_run:
            raise ValueError('date_only_projection_dry_run_not_supported')
        subprocess.run(['node', str(Path(__file__).with_name('project-owner-date-only.mjs')), str(public)], check=True)
        return
    state = json.loads((public / 'owner-publication-state.json').read_text())
    # Compute all pages before writing, so a malformed input fails without partial edits.
    changed = []
    for relative in routes(public):
        path = public / relative
        original = path.read_text()
        projected = Projection(record, state, relative).html(original)
        if projected != original:
            changed.append((path, projected))
    detail = project_current_record_detail(public, record)
    if detail and detail[1] != detail[0].read_text():
        changed.append(detail)
    for path, projected in changed:
        if not args.dry_run:
            path.write_text(projected)
        print(path.relative_to(public).as_posix())
    llms_path = public / 'llms.txt'
    if record.get('observation_type') == 'checkout' and llms_path.exists():
        projection = Projection(record, state, 'index.html')
        latest = ('## Latest verified checkout\n' + projection.customer_summary +
                  '\nRead: ' + HOST + record['record_url'] + '\n\n')
        original = llms_path.read_text()
        projected = re.sub(r'## Latest verified checkout\n[\s\S]*?(?=\n## |$)', latest, original)
        if projected != original and not args.dry_run:
            llms_path.write_text(projected)
    print(f'{len(changed)} existing routes {"would be updated" if args.dry_run else "updated"}; accepted JSON/evidence, owner blocks and history untouched')
    sync_current_sitemap(public, record, args.dry_run)
    refresh_archive_coverage(public, args.dry_run)
    if not args.dry_run:
        # Reapply independently retained owner confirmation and actual page-edit
        # dates after record projection; never replace observation evidence.
        subprocess.run([sys.executable, '-B', str(Path(__file__).with_name('owner_confirmation_projection.py')), str(public)], check=True)


if __name__ == '__main__':
    main()
