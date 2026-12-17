#!/usr/bin/env python3
"""Self-host the exact observed Google CSS on four current VIP10 routes only.

Offline, standard library, byte preserving, idempotent. Assets are pinned to the
original trusted response; no inferred faces or performance/ranking claims.
"""
import argparse
from collections import Counter
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re

REPO = Path(__file__).resolve().parent.parent
PROVENANCE = REPO / 'scripts/vip10-fonts'
MANIFEST_SHA256 = '4a7772fc95a8cd1ff633a16b0373fd30eba21292625223f752abb1f3958ceff1'
TAGS_SHA256 = '50d345ad14ca018f93dc7090615885f6110f39f897e19728c0dfb568569d99f0'
CURRENT_ROUTES = ('index.html', 'vip10/index.html', 'how-we-verify/index.html', 'about-the-desk/index.html')
LOCAL_LINK = b'<link rel="stylesheet" href="/assets/fonts/vip10/fonts.css"/>'
LOCAL_URL = '/assets/fonts/vip10/fonts.css'


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def real_file(root, relative):
    p = root / relative
    if p.resolve(strict=True) != p or not p.is_file():
        raise ValueError('missing or symlink/non-file target: ' + str(p))
    return p


def real_directory(value):
    p = Path(value).absolute()
    if p.resolve(strict=True) != p or not p.is_dir():
        raise ValueError('real local directory required: ' + str(p))
    return p


def provenance():
    raw = real_file(PROVENANCE, 'manifest.json').read_bytes()
    if digest(raw) != MANIFEST_SHA256:
        raise ValueError('font provenance manifest hash mismatch')
    manifest = json.loads(raw)
    original = real_file(PROVENANCE, 'google-original.css').read_bytes()
    if digest(original) != manifest['source']['sha256'] or len(original) != manifest['source']['bytes']:
        raise ValueError('original Google CSS hash/bytes mismatch')
    tag_bytes = real_file(PROVENANCE, 'original-tags.json').read_bytes()
    if digest(tag_bytes) != TAGS_SHA256:
        raise ValueError('original font tag allowlist hash mismatch')
    tags = json.loads(tag_bytes)
    if tuple(tags) != CURRENT_ROUTES:
        raise ValueError('exact route allowlist mismatch')
    for relative, row in tags.items():
        if len(row) != 5 or len(set(row)) != 5:
            raise ValueError('original tag allowlist mismatch: ' + relative)
        for tag in row:
            if manifest['source']['source_url'].replace('&', '&amp;') not in tag and tag not in (
                '<link rel="preconnect" href="https://fonts.googleapis.com"/>',
                '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous"/>',
            ):
                raise ValueError('unexpected original font tag')
    return manifest, original, tags


def validate_assets(public):
    manifest, original, _ = provenance()
    expected = original
    for row in manifest['binaries']:
        if not row['url'].startswith('https://fonts.gstatic.com/s/'):
            raise ValueError('untrusted binary source')
        expected = expected.replace(row['url'].encode(), ('/' + row['path']).encode())
    assets = [manifest['css'], *manifest['binaries'], *manifest['licenses']]
    for row in assets:
        raw = real_file(public, row['path']).read_bytes()
        if digest(raw) != row['sha256'] or len(raw) != row['bytes']:
            raise ValueError('asset hash/bytes mismatch: ' + row['path'])
        if row in manifest['binaries'] and not raw.startswith(b'wOF2'):
            raise ValueError('invalid WOFF2: ' + row['path'])
    if real_file(public, manifest['css']['path']).read_bytes() != expected:
        raise ValueError('local CSS must equal original except exact URL substitution')
    return manifest


class FontLinks(HTMLParser):
    """Locate real font link tags; never match script strings or comments."""
    def __init__(self, raw):
        super().__init__(convert_charrefs=False)
        self.text = raw.decode('latin-1')
        self.lines = [0] + [m.end() for m in re.finditer('\n', self.text)]
        self.matches = []

    def handle_starttag(self, tag, attrs):
        if tag != 'link':
            return
        hrefs = [v for k, v in attrs if k == 'href']
        relevant = [v for v in hrefs if v == LOCAL_URL or 'fonts.googleapis.com' in (v or '') or 'fonts.gstatic.com' in (v or '')]
        if relevant:
            if len(hrefs) != 1:
                raise ValueError('ambiguous font link attributes')
            line, col = self.getpos()
            start = self.lines[line - 1] + col
            self.matches.append((start, start + len(self.get_starttag_text()), self.get_starttag_text().encode('latin-1')))

    handle_startendtag = handle_starttag


def project(raw, relative):
    _, _, tags = provenance()
    parser = FontLinks(raw)
    parser.feed(parser.text)
    parser.close()
    observed = [tag for _, _, tag in parser.matches]
    expected = [t.encode('latin-1') for t in tags[relative]]
    if observed == [LOCAL_LINK]:
        if b'fonts.googleapis.com' in raw or b'fonts.gstatic.com' in raw:
            raise ValueError('unremoved Google Fonts reference')
        return raw, []
    if observed != expected:
        raise ValueError('font tags do not match exact original or single local state: ' + relative)
    result = raw
    # Replace the original stylesheet in situ to retain cascade order. Only the
    # four other observed preconnect/preload tags are deleted, no whitespace.
    for start, end, tag in reversed(parser.matches):
        replacement = LOCAL_LINK if b'rel="stylesheet"' in tag else b''
        result = result[:start] + replacement + result[end:]
    if b'fonts.googleapis.com' in result or b'fonts.gstatic.com' in result:
        raise ValueError('unremoved Google Fonts reference')
    return result, expected


def integrate(public_dir, dry_run=False, check=False):
    public = real_directory(public_dir)
    manifest = validate_assets(public)
    plans = []
    for relative in CURRENT_ROUTES:
        p = real_file(public, relative)
        before = p.read_bytes()
        after, tags = project(before, relative)
        if check and after != before:
            raise ValueError('current route still uses Google Fonts: ' + relative)
        plans.append((relative, p, before, after, tags))
    rows = []
    for relative, p, before, after, tags in plans:
        if before != after and not dry_run:
            p.write_bytes(after)
        rows.append({'path': relative, 'status': 'would_change' if dry_run and tags else 'changed' if tags else 'not_changed',
                     'before_sha256': digest(before), 'after_sha256': digest(after), 'before_bytes': len(before), 'after_bytes': len(after),
                     'external_tags_before': len(tags), 'external_tags_after': 0, 'local_stylesheets_after': 1,
                     'removed_preloads': sum(b'rel="preload"' in t for t in tags), 'removed_preconnects': sum(b'rel="preconnect"' in t for t in tags),
                     'non_font_bytes_preserved': True})
    return {'schema_version': 1, 'scope': 'four_current_VIP10_routes_only', 'dry_run': dry_run, 'check': check,
            'external_tags_before': sum(r['external_tags_before'] for r in rows), 'external_tags_after': 0,
            'files': rows, 'font_faces': manifest['faces'], 'unique_font_binaries': len(manifest['binaries']),
            'font_binary_bytes': sum(r['bytes'] for r in manifest['binaries']), 'assets': [manifest['css'], *manifest['binaries'], *manifest['licenses']],
            'claims': 'dependency/tag/bytes correction only; not LCP/CWV/ranking or deployment acceptance'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--public-dir', type=Path, default=Path('public'))
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    try:
        receipt = integrate(args.public_dir, args.dry_run, args.check)
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f'font integration refused: {error}\n')
    print(json.dumps(receipt, indent=2))


if __name__ == '__main__':
    main()
