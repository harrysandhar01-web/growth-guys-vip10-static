#!/usr/bin/env python3
"""Repair two known guide hrefs on two current pages; never rewrite page copy.

Offline and byte-preserving. Target canonical/H1/indexability validation and all
plans complete before writes. Missing unrelated fixture pages are not created.
"""
import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re

ORIGIN = 'https://growthguysvip10.ca'
ROUTES = ('index.html', 'vip10/index.html')
LINKS = (
    ('vip10-expiry-date', 'Conditions and expiry evidence',
     'Does VIP10 expire? How to read the dates before checkout'),
    ('vip10-sale-price-vs-code', 'Sale price versus code saving',
     'Sale price or VIP10 discount? How to read the cart before checkout'),
)


def pairs():
    for slug, label, heading in LINKS:
        old = f'<a href="/editorials/{slug}/">{label}</a>'.encode()
        new = f'<a href="/guides/{slug}/">{label}</a>'.encode()
        yield slug, heading, old, new


def font_baseline_bytes(raw, relative):
    """Reconstruct the immutable pre-link-repair font receipt, without repinning it.

    Only the exact four full anchor signatures are reversible. New link tests
    independently require the corrected state and verify all other bytes.
    """
    if relative in ROUTES:
        for _, _, old, new in pairs():
            raw = raw.replace(new, old)
    return raw


class Page(HTMLParser):
    def __init__(self, raw):
        super().__init__(convert_charrefs=True)
        self.canonicals, self.robots, self.headings, self.anchors = [], [], [], []
        self.heading = None
        self.feed(raw.decode('utf-8'))
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'link' and 'canonical' in attrs.get('rel', '').split():
            self.canonicals.append(attrs.get('href'))
        if tag == 'meta' and attrs.get('name', '').lower() in {'robots', 'googlebot', 'bingbot'}:
            self.robots.append(attrs.get('content', ''))
        if tag == 'h1':
            self.heading = []
        if tag == 'a':
            self.anchors.append(attrs.get('href', ''))

    def handle_data(self, data):
        if self.heading is not None:
            self.heading.append(data)

    def handle_endtag(self, tag):
        if tag == 'h1' and self.heading is not None:
            self.headings.append(' '.join(''.join(self.heading).split()))
            self.heading = None


def real_file(root, relative):
    p = root / relative
    if p.resolve(strict=True) != p or not p.is_file():
        raise ValueError('missing or symlink/non-file target: ' + relative)
    return p


def integrate(public_dir, dry_run=False, check=False):
    root = Path(public_dir).absolute()
    if root.resolve(strict=True) != root or not root.is_dir():
        raise ValueError('real local directory required')
    plans = []
    targets = set()
    for relative in ROUTES:
        p = root / relative
        if not p.exists() and not p.is_symlink():
            continue  # Isolated non-current publication fixtures may omit it.
        p = real_file(root, relative)
        raw = p.read_bytes()
        page = Page(raw)
        after, changes = raw, 0
        for slug, _, old, new in pairs():
            old_href = f'/editorials/{slug}/'
            new_href = f'/guides/{slug}/'
            old_observed = page.anchors.count(old_href)
            new_observed = page.anchors.count(new_href)
            exact = raw.count(old) + raw.count(new)
            if not old_observed and not exact:
                continue
            if exact != 1 or old_observed != raw.count(old) or (raw.count(new) and not new_observed):
                raise ValueError('known guide anchor duplicate or markup drift: ' + relative + ':' + slug)
            targets.add(slug)
            changes += raw.count(old)
            after = after.replace(old, new)
        if check and after != raw:
            raise ValueError('current page retains broken editorial guide href: ' + relative)
        plans.append((p, relative, raw, after, changes))
    for slug, heading, _, _ in pairs():
        if slug not in targets:
            continue
        target = real_file(root, f'guides/{slug}/index.html')
        page = Page(target.read_bytes())
        if page.canonicals != [f'{ORIGIN}/guides/{slug}/'] or page.headings != [heading]:
            raise ValueError('guide target canonical/H1 mismatch: ' + slug)
        if not page.robots or any(re.search(r'\b(?:noindex|nofollow|none)\b', r, re.I) for r in page.robots):
            raise ValueError('guide target not indexable/followable: ' + slug)
    for p, _, before, after, _ in plans:
        if before != after and not dry_run:
            p.write_bytes(after)
    return {'scope': 'two_existing_guide_hrefs_on_two_current_VIP10_pages',
            'dry_run': dry_run, 'check': check,
            'href_occurrences_changed': sum(row[4] for row in plans),
            'files': [{'path': relative, 'before_sha256': sha256(before).hexdigest(),
                       'after_sha256': sha256(after).hexdigest(), 'before_bytes': len(before),
                       'after_bytes': len(after), 'href_occurrences_changed': changes}
                      for _, relative, before, after, changes in plans]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--public-dir', type=Path, default=Path('public'))
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    try:
        receipt = integrate(args.public_dir, args.dry_run, args.check)
    except (OSError, ValueError) as error:
        parser.exit(1, f'guide link repair refused: {error}\n')
    print(json.dumps(receipt, indent=2))


if __name__ == '__main__':
    main()
