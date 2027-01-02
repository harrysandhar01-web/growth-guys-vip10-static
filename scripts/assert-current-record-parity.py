"""Check source and generated current cards against the accepted owner record."""
import datetime
from html.parser import HTMLParser
import json
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

class CurrentHomepage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.canonicals, self.modified, self.dates = [], [], []
        self.cards = []
        self.depth = 0
        self.in_time = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'link' and 'canonical' in a.get('rel', '').split():
            self.canonicals.append(a.get('href'))
        if tag == 'meta' and a.get('property') == 'article:modified_time':
            self.modified.append(('article:modified_time', a.get('content')))
        if tag == 'meta' and a.get('name') == 'verification:publication-date':
            self.modified.append(('verification:publication-date', a.get('content')))
        if tag == 'meta' and a.get('name') == 'verification:date':
            self.dates.append(a.get('content'))
        if tag == 'section':
            if 'current-record-refresh' in a.get('class', '').split() or a.get('id') == 'current-record':
                if self.depth:
                    raise ValueError('nested homepage current cards')
                self.cards.append(dict(attrs=a, links=[], stamps=[], visible=[]))
                self.depth = 1
            elif self.depth:
                self.depth += 1
        if self.depth and tag == 'a':
            self.cards[-1]['links'].append(a.get('href'))
        if self.depth and tag == 'time':
            self.in_time = True
            self.cards[-1]['stamps'].append(a.get('datetime'))

    def handle_endtag(self, tag):
        if tag == 'section' and self.depth:
            self.depth -= 1
        if tag == 'time':
            self.in_time = False

    def handle_data(self, data):
        if self.depth and self.in_time:
            self.cards[-1]['visible'].append(data)


def compare_homepage(data, current, origin, date):
    page = CurrentHomepage()
    page.feed(data.decode('utf-8'))
    page.close()
    display = datetime.date.fromisoformat(date).strftime('%B %-d, %Y')
    vip = current['code'] == 'VIP10'
    publication = 'verification:publication-date' if vip else 'article:modified_time'
    if (current['record_reference'].encode() not in data or
            page.canonicals != [origin + '/'] or page.modified != [(publication, current['published_at'])]
            or len(page.dates) != 1 or len(page.cards) != 1 or page.depth):
        raise ValueError('homepage identity or modification time mismatch')
    expected_date = date if vip else display
    if (page.dates[0] or '').split(' at ')[0] != expected_date:
        raise ValueError('homepage verification date mismatch')
    card, = page.cards
    attrs = card['attrs']
    observed = current['observed_at']
    if (card['stamps'] != [date if vip else observed]
            or ''.join(card['visible']).strip().split(' at ')[0] != display
            or attrs.get('data-observed-at', observed) != observed
            or attrs.get('data-verification-date', date) != date
            or attrs.get('data-owner-current-record', current['record_reference']) != current['record_reference']
            or current['evidence_url'] not in card['links'] or current['record_url'] not in card['links']):
        raise ValueError('homepage current checkout mismatch')



def check(source, destination):
    def load(root):
        return json.loads((root / 'api/current-record.json').read_text(encoding='utf-8'))

    current = load(source)
    if current['code'] != 'VIP10':
        raise ValueError('wrong owner site')
    observed = current['observed_at']
    instant = datetime.datetime.fromisoformat(observed.replace('Z', '+00:00'))
    if instant.utcoffset() != datetime.timedelta(0) or instant > datetime.datetime.now(datetime.timezone.utc):
        raise ValueError('invalid UTC observation')
    date = instant.astimezone(ZoneInfo('America/Toronto')).date().isoformat()
    origin = 'https://growthguys' + current['code'].lower() + '.ca'
    projected = load(destination)
    for field in ('code', 'record_reference', 'observed_at', 'published_at', 'record_url', 'evidence_url',
                  'quantity', 'product_name', 'subtotal_cad', 'discount_cad', 'shipping_cad', 'payment_method',
                  'currency_fee_discount_cad', 'payment_adjustment_label', 'tax_cad', 'currency', 'total_cad'):
        if ((field in projected) != (field in current) or
                json.dumps(projected.get(field), sort_keys=True) != json.dumps(current.get(field), sort_keys=True)):
            raise ValueError('source mismatch: ' + field)
    for root in (source, destination):
        manifest = json.loads((root / 'deployment-manifest.json').read_text(encoding='utf-8'))
        if manifest.get('code') != current['code'] or manifest.get('eventKey') != current['record_reference']:
            raise ValueError('deployment manifest identity mismatch')
        alias = root / 'api/current-record'
        if alias.is_dir():
            alias = alias / 'index.html'
        if json.dumps(json.loads(alias.read_text(encoding='utf-8')), sort_keys=True) != json.dumps(load(root), sort_keys=True):
            raise ValueError('current API alias mismatch')
        compare_homepage((root / 'index.html').read_bytes(), current, origin, date)


if __name__ == '__main__':
    check(Path(sys.argv[1]), Path(sys.argv[2]))
