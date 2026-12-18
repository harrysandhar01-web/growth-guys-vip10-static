"""Head-only metadata for five current VIP10 pages; no evidence or event claims."""
import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path

ORIGIN = 'https://growthguysvip10.ca'
IMAGE_PATH = 'media/vip10-hero-lab-archive_18e0bcdd.jpg'
IMAGE = ORIGIN + '/' + IMAGE_PATH
SITE_NAME = 'The VIP10 Verification Desk'
ROUTES = {
    'vip10/index.html': 'VIP10 promo code guide',
    'how-we-verify/index.html': 'VIP10 verification methodology',
    'verification-history/index.html': 'VIP10 verification history',
    'verification-archive/index.html': 'VIP10 verification archive',
    'owner-records/vip10-checkout-20261216052600-49727167244/index.html': 'Retained VIP10 checkout record',
}


class Head(HTMLParser):
    def __init__(self, raw):
        super().__init__()
        self.in_head = False
        self.heads = self.ends = 0
        self.canonicals = []
        self.meta = {}
        self.ids = []
        self.feed(raw.decode('utf-8'))
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'head':
            self.heads += 1
            self.in_head = True
        if not self.in_head:
            return
        if tag == 'link' and attrs.get('rel') == 'canonical':
            self.canonicals.append(attrs.get('href'))
        if tag == 'meta':
            key = attrs.get('property', attrs.get('name'))
            self.meta.setdefault(key, []).append(attrs.get('content'))
        if tag == 'script':
            self.ids.append(attrs.get('id'))

    def handle_endtag(self, tag):
        if tag == 'head':
            self.ends += 1
            self.in_head = False


def webpage(relative):
    url = ORIGIN + '/' + relative.removesuffix('index.html')
    return {'@context': 'https://schema.org', '@type': 'WebPage',
            '@id': url + '#webpage', 'url': url, 'name': ROUTES[relative],
            'inLanguage': 'en-CA'}


def bundle(relative):
    detail = relative == 'owner-records/vip10-checkout-20261216052600-49727167244/index.html'
    description = 'Dated VIP10 checkout evidence: MOTS-c, CAD 36.00 code savings, separate shipping and Interac adjustment, CAD 311.60 displayed total and original screenshot.'
    extra = ('<meta name="description" content="' + description + '"/>'
             '<meta property="og:url" content="' + ORIGIN + '/' + relative.removesuffix('index.html') + '"/>'
             '<meta property="og:title" content="VIP10 checkout verification — December 16, 2026"/>'
             '<meta property="og:description" content="' + description + '"/>'
             '<meta property="og:type" content="article"/>') if detail else ''
    return (extra + '<meta property="og:image" content="' + IMAGE + '"/>'
            '<meta property="og:site_name" content="' + SITE_NAME + '"/>'
            '<script type="application/ld+json" id="vip10-current-webpage-schema">' +
            json.dumps(webpage(relative), ensure_ascii=False, separators=(',', ':')) + '</script>').encode('utf-8')


def validate_identity(raw, relative):
    page = Head(raw)
    url = ORIGIN + '/' + relative.removesuffix('index.html')
    if page.heads != 1 or page.ends != 1 or raw.count(b'</head>') != 1 or page.canonicals != [url]:
        raise ValueError('current_metadata_head_or_canonical_drift:' + relative)
    return page


def insertion_tail(raw, relative):
    if relative == 'vip10/index.html':
        marker = b'<script type="application/ld+json" id="owner-confirmation-schema">'
        if raw.count(marker) == 0:
            return b'</head>'
        if raw.count(marker) != 1:
            raise ValueError('current_metadata_owner_schema_missing_or_duplicate:' + relative)
        tail = raw[raw.index(marker):raw.index(b'</head>')]
        if not tail.endswith(b'</script>') or tail.count(b'</script>') != 1:
            raise ValueError('current_metadata_owner_schema_not_head_suffix:' + relative)
        return tail + b'</head>'
    return b'</head>'


def font_baseline_bytes(raw, relative):
    """Remove only the exact authorized suffix, never arbitrary tags or scripts."""
    if relative not in ROUTES:
        return raw
    page = validate_identity(raw, relative)
    addition = bundle(relative)
    tail = insertion_tail(raw, relative)
    if (raw.count(addition) != 1 or addition + tail not in raw
            or page.meta.get('og:image') != [IMAGE]
            or page.meta.get('og:site_name') != [SITE_NAME]
            or page.ids.count('vip10-current-webpage-schema') != 1):
        raise ValueError('current_metadata_missing_duplicate_or_drift:' + relative)
    return raw.replace(addition + tail, tail, 1)


def project(raw, relative):
    page = validate_identity(raw, relative)
    if 'og:image' in page.meta or 'og:site_name' in page.meta or 'vip10-current-webpage-schema' in page.ids:
        font_baseline_bytes(raw, relative)
        return raw
    tail = insertion_tail(raw, relative)
    return raw.replace(tail, bundle(relative) + tail, 1)


def integrate(public, dry_run=False, check=False):
    root = Path(public).absolute()
    if root.resolve(strict=True) != root or not root.is_dir():
        raise ValueError('current_metadata_real_public_directory_required')
    image = root / IMAGE_PATH
    if image.resolve(strict=True) != image or not image.is_file():
        raise ValueError('current_metadata_existing_image_required')
    magic = image.read_bytes()[:12]
    # The existing public .jpg path contains WebP; preserve its original bytes.
    if magic[:4] != b'RIFF' or magic[8:12] != b'WEBP':
        raise ValueError('current_metadata_existing_webp_required')
    pending = []
    rows = []
    for relative in ROUTES:
        path = root / relative
        if path.resolve(strict=True) != path or not path.is_file():
            raise ValueError('current_metadata_regular_page_required:' + relative)
        before = path.read_bytes()
        after = project(before, relative)
        if check and before != after:
            raise ValueError('current_metadata_missing:' + relative)
        if after != before:
            pending.append((path, after))
        rows.append({'path': relative, 'changed': before != after,
                     'before_sha256': sha256(before).hexdigest(), 'after_sha256': sha256(after).hexdigest()})
    if not dry_run:
        for path, raw in pending:
            path.write_bytes(raw)
    return {'scope': 'five_existing_current_VIP10_heads_only', 'dry_run': dry_run, 'check': check,
            'image': IMAGE, 'changed_files': [p.relative_to(root).as_posix() for p, _ in pending], 'files': rows}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--public-dir', type=Path, default=Path(__file__).resolve().parents[1] / 'public')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    print(json.dumps(integrate(args.public_dir, args.dry_run, args.check), indent=2))
